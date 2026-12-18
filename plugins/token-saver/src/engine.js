/**
 * The compression engine — host-agnostic core of the token-saver plugin.
 * compressOutput() never throws for content reasons: any uncertainty or
 * failure falls back to the original output (optionally cached on disk).
 */

import { detectType } from './detect.js';
import { checkCommand, shouldSkipEnv } from './safety.js';
import { truncateHeadTail } from './truncate.js';
import { tokenStats } from '../../../src/client/lib/tokens.js';
import { applyJsonRule } from './rules/jsonRule.js';
import { applyDiffRule } from './rules/diffRule.js';
import { applyTestRule } from './rules/testRule.js';
import { applyLogRule } from './rules/logRule.js';
import { applyTextRule } from './rules/textRule.js';
import { stripAnsi } from './rules/base.js';
import { logEvent } from '../../../src/client/log.js';

const PLUGIN_ID = 'token-saver';

const RULE_IMPLS = {
  json: applyJsonRule,
  diff: applyDiffRule,
  test: applyTestRule,
  log: applyLogRule,
  text: applyTextRule,
};

function applyCustomRules(text, command, type, customRules) {
  let out = text;
  for (const rule of customRules || []) {
    try {
      if (rule.commandPattern && !(command && new RegExp(rule.commandPattern).test(command))) continue;
      if (rule.type && rule.type !== type) continue;
      if (rule.keepLinesMatching) {
        const re = new RegExp(rule.keepLinesMatching, 'm');
        const kept = out.split('\n').filter((l) => re.test(l));
        out = kept.length ? kept.join('\n') : out;
      }
      if (rule.dropLinesMatching) {
        const re = new RegExp(rule.dropLinesMatching, 'm');
        out = out.split('\n').filter((l) => !re.test(l)).join('\n');
      }
      for (const rep of rule.replace || []) {
        out = out.replace(new RegExp(rep.pattern, 'gm'), rep.with ?? '');
      }
    } catch { /* a broken custom rule is ignored, never fatal */ }
  }
  return out;
}

function ruleFor(type, config) {
  const entry = config.rules.find((r) => r.type === type && r.enabled !== false);
  if (!entry) return null;
  const impl = RULE_IMPLS[entry.type];
  return impl ? { impl, options: entry.options || {} } : null;
}

function compressText({ output, command, config }) {
  const type = detectType(output, config);
  let compressed = output;
  const rule = ruleFor(type, config);
  if (rule) compressed = rule.impl(output, rule.options);
  if (config.customRules?.length) {
    compressed = applyCustomRules(compressed, command, type, config.customRules);
  }
  compressed = stripAnsi(compressed);
  const trunc = truncateHeadTail(compressed, config);
  return { compressed: trunc.text, type, truncated: trunc.truncated };
}

export async function compressOutput({
  output, command = null, toolName = null, host = 'unknown', project = null,
  trigger = 'output', config, store = null, env = process.env, usage = null,
  inputCapped = false, outputOnly = false,
}) {
  const originalChars = output?.length ?? 0;
  const base = {
    plugin: PLUGIN_ID, host, project, tool: toolName, command: commandSummary(command),
    trigger, originalChars, ...(inputCapped ? { inputCapped: true } : {}),
  };

  // Passthroughs are recorded too (with real estimated token counts) so the
  // dashboard can show "traffic reached the engine but wasn't compressed,
  // because <reason>" — otherwise a working install looks indistinguishable
  // from a broken one. Deliberate off-states (disabled/skip-env/empty) are
  // not recorded: the user asked for silence, or nothing flowed at all.
  const passthrough = (reason, { record = true, type = 'none', error = null, cachePath = null } = {}) => {
    const result = {
      ...base, output, compressedChars: originalChars, type,
      skipped: reason, ratio: 0,
      ...tokenStats(output || '', output || '', config.tokenRatio, null),
      ...(error ? { error } : {}), ...(cachePath ? { cachePath } : {}),
    };
    if (store && record) {
      const { output: _o, ...row } = result;
      store.append(row); // async, non-blocking
    }
    return result;
  };

  if (!config.enabled) return passthrough('disabled', { record: false });
  if (shouldSkipEnv(env, config)) return passthrough('skip-env', { record: false });
  if (!output || originalChars === 0) return passthrough('empty', { record: false });
  if (toolName && config.exclude?.toolNames?.includes(toolName)) return passthrough('excluded-tool');

  if (command) {
    const verdict = checkCommand(command, config, { outputOnly });
    if (!verdict.safe) return passthrough(verdict.reason);
  }

  let result;
  try {
    const { compressed, type, truncated } = compressText({ output, command, config });
    const savings = originalChars - compressed.length;
    if (savings < (config.minSavingsChars ?? 64) && !truncated) {
      return passthrough('no-gain', { type });
    }
    result = { ...base, output: compressed, compressedChars: compressed.length, type, truncated };
  } catch (err) {
    logEvent(store?.home, 'error', 'engine', `compress failed: ${String(err?.message || err)}`, { command: commandSummary(command), host });
    const cachePath = config.cacheFullOutput !== false
      ? store?.cacheOriginal(PLUGIN_ID, output, 'fallback') : null;
    return passthrough('engine-error', {
      error: String(err?.message || err), ...(cachePath ? { cachePath } : {}),
    });
  }

  if (result.truncated && config.cacheFullOutput !== false && store) {
    const cachePath = store.cacheOriginal(PLUGIN_ID, output, inputCapped ? 'tail' : 'full');
    if (cachePath) {
      result.cachePath = cachePath;
      const saved = inputCapped
        ? `\n[aimux] input exceeded capture cap; saved tail: ${cachePath}`
        : `\n[aimux] full output saved: ${cachePath}`;
      // Make the handle actionable: the agent can page the full text back in
      // slices instead of re-running the command or reading the file whole.
      result.output += `${saved} — 分页取回：aimux run token-saver read "${cachePath}" --offset 0 --limit 4000`;
      result.compressedChars = result.output.length;
    }
  }

  const tk = tokenStats(output, result.output, config.tokenRatio, usage);
  Object.assign(result, tk);
  result.ratio = result.originalTokens > 0
    ? +(result.savedTokens / result.originalTokens).toFixed(4) : 0;

  if (store) {
    const { output: _o, ...record } = result;
    store.append(record); // async, non-blocking
  }
  return result;
}

export function commandSummary(command, max = 120) {
  if (!command) return null;
  const oneLine = command.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}
