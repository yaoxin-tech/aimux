/**
 * model-switch plugin module (see src/client/sdk.js for the contract).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compressTranscript } from './src/preswitch.js';
import { buildCard } from './src/statecard.js';
import { processPreModelSwitch, buildInjectionText, processUserPromptSubmit } from './src/claudeHooks.js';
import { estimateTokens } from '../../src/client/lib/tokens.js';
import { canonDir } from '../../src/client/lib/projectNames.js';
import { renderSwitchPage } from './src/page.js';
import { logEvent } from '../../src/client/log.js';

const PLUGIN_ID = 'model-switch';
const META_ID = 'model-switch-meta';
/** Rollout files above this size are skipped in the SessionStart hook. */
const ROLLOUT_MAX_BYTES = 96 * 1024 * 1024;

/**
 * Shared SessionStart injection core (Z Code + Cursor): flag a model change
 * against the stored one and inject the work state card. Returns the context
 * text to inject, or null when there is nothing to say.
 */
async function sessionStartInjection({ project, model, host, store, config }) {
  const meta = store.loadState(META_ID, project) || {};
  const parts = [];
  if (model && meta.model && meta.model !== model) {
    parts.push(`[aimux] 检测到模型变更：上次会话使用 ${meta.model}，当前 ${model}。`);
  }
  const state = store.loadState(PLUGIN_ID, project);
  if (state) {
    const recent = await store.readAll();
    parts.push(buildCard({ state, recentRecords: recent.slice(-25), project, config }));
  }
  if (model) store.saveState(META_ID, project, { model, host });
  if (!parts.length) {
    // Fired but nothing to inject — say so in the 触发 log, else this looks
    // exactly like "the hook never ran" in the dashboard.
    logEvent(store?.home, 'hook', PLUGIN_ID, 'hook 透传：无模型变更且无状态卡片，无内容可注入', { project, host });
    return null;
  }
  const context = parts.join('\n\n');
  // No card state → this was a change notice only; record honest zeros
  // instead of the old fictional 40× "avoided" estimate.
  const avoidedTokens = state ? estimateTokens('x'.repeat(state.briefingChars || 0), config.tokenRatio) : 0;
  const cardTokens = estimateTokens(context, config.tokenRatio);
  store.append({
    plugin: PLUGIN_ID, host, project, trigger: 'post-switch',
    tool: 'state-card', type: 'state-card',
    originalChars: state?.briefingChars || 0, compressedChars: context.length,
    measure: 'estimated', originalTokens: avoidedTokens, compressedTokens: cardTokens,
    savedTokens: Math.max(0, avoidedTokens - cardTokens),
    ratio: avoidedTokens > 0 ? +(Math.max(0, avoidedTokens - cardTokens) / avoidedTokens).toFixed(4) : 0,
  });
  return context;
}

const defaults = {
  enabled: true,
  keepRecentTurns: 4,
  cardMaxLines: 8,
  contextWarnChars: 120000,
  toolFoldMinChars: 300,
  tokenRatio: { latin: 4.0, cjk: 1.5, other: 4.0 },
};

async function collectSwitchEvents(store, limit = 100) {
  const records = await store.readAll();
  return records
    .filter((r) => r.plugin === PLUGIN_ID && (r.trigger === 'pre-switch' || r.trigger === 'post-switch'))
    .slice(-limit)
    .reverse();
}

function collectStates(store) {
  const dir = store.stateDir(PLUGIN_ID);
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try { out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* skip */ }
    }
  } catch { /* no states yet */ }
  out.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return out;
}

/**
 * Last few non-empty JSONL lines, scanned from the end without splitting the
 * whole file (rollout lines can be tens of MB each).
 */
function tailLines(text, maxLines = 4) {
  const out = [];
  let end = text.length;
  while (out.length < maxLines && end > 0) {
    const i = text.lastIndexOf('\n', end - 1);
    const line = text.slice(i + 1, end).trim();
    if (line) out.push(line);
    end = i < 0 ? 0 : i;
  }
  return out;
}

/**
 * Z Code auto-brief: a model switch was detected at SessionStart but no
 * state card exists (Z Code has no UserPromptSubmit hook, so `switch pre`
 * never ran). Rebuild the card from the PREVIOUS session's rollout log
 * (~/.zcode/cli/rollout/model-io-<sessionId>.jsonl) — its last request line
 * carries the full accumulated message list, which is exactly what
 * compressTranscript consumes. Session ids come from session-log records, so
 * we never guess at files belonging to other projects.
 */
async function autoBriefFromRollout({ project, currentSessionId, store, config, rolloutDir = path.join(os.homedir(), '.zcode', 'cli', 'rollout') }) {
  const records = await store.readAll();
  const prev = records
    .filter((r) => r.plugin === 'session-log' && r.host === 'zcode' && r.sessionId
      && r.sessionId !== currentSessionId && canonDir(r.cwd) === canonDir(project))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  for (const s of prev.slice(0, 5)) {
    const file = path.join(rolloutDir, `model-io-${s.sessionId}.jsonl`);
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > ROLLOUT_MAX_BYTES) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const line of tailLines(text)) {
        let j = null;
        try { j = JSON.parse(line); } catch { continue; }
        const msgs = j?.request?.messages ?? j?.request?.body?.messages;
        if (!Array.isArray(msgs) || msgs.length === 0) continue;
        const { briefing, stats, extracted } = compressTranscript(JSON.stringify(msgs), config);
        store.saveState(PLUGIN_ID, project, { project, kind: 'switch-briefing', extracted, briefingChars: stats.originalChars });
        const originalTokens = estimateTokens('x'.repeat(stats.originalChars), config.tokenRatio);
        const compressedTokens = estimateTokens('x'.repeat(stats.compressedChars), config.tokenRatio);
        store.append({
          plugin: PLUGIN_ID, host: 'zcode-hook', project, trigger: 'pre-switch',
          tool: 'transcript', type: 'transcript',
          originalChars: stats.originalChars, compressedChars: stats.compressedChars,
          measure: 'estimated', originalTokens, compressedTokens,
          savedTokens: Math.max(0, originalTokens - compressedTokens),
          ratio: originalTokens > 0 ? +(Math.max(0, originalTokens - compressedTokens) / originalTokens).toFixed(4) : 0,
        });
        logEvent(store?.home, 'hook', PLUGIN_ID,
          `检测到模型变更，已从上一会话 rollout 自动补建状态卡片（${stats.originalChars} → ${stats.compressedChars} 字符）`,
          { project, sessionId: s.sessionId });
        return true;
      }
    } catch (err) { logEvent(store?.home, 'hook', PLUGIN_ID, `rollout 读取失败（${s.sessionId}）：${err?.message || err}`, { project }); }
  }
  logEvent(store?.home, 'hook', PLUGIN_ID,
    '检测到模型变更，但找不到上一会话的 rollout 记录，无法补建状态卡片（可手动 aimux switch pre）', { project });
  return false;
}

export default {
  defaults,

  async planInstall({ host, level, scope, config = {} }) {
    if (level === 1 && host === 'claude-code') {
      // Claude Code has no model-switch event (verified on the installed
      // binary): the UserPromptSubmit hook detects a switch from the
      // transcript's last assistant model and injects the card with the next
      // prompt (one turn late — /model fires no event). SessionStart(compact)
      // re-injects the card after compaction.
      return {
        effects: [
          { type: 'claude-hook', event: 'UserPromptSubmit', matcher: '', timeout: 20, scope, pluginCommand: 'hook:user-prompt' },
          { type: 'claude-hook', event: 'SessionStart', matcher: 'compact', timeout: 10, scope, pluginCommand: 'hook:session-start' },
        ],
      };
    }
    if (host === 'zcode') {
      // Z Code has no model-switch hooks, but its local-plugin support gives
      // visibility + the bundled skill steers the agent through the manual
      // pre/post flow (shared aimux@inline plugin, also used by token-saver).
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: '已注册 Z Code 本地插件 aimux@inline（重启 Z Code 后在插件面板可见，内含 model-switch 技能）。SessionStart 时检测模型变更并注入工作状态卡片；若变更时还没有卡片，自动从上一会话的 rollout 日志补建（也可手动 `aimux switch pre`）。' },
        ],
      };
    }
    if (host === 'cursor') {
      // Cursor SessionStart carries the current model and honors
      // additionalContext (verified in the binary), so the state card and the
      // model-change note can be injected automatically (cursorAuto mode).
      const effects = [];
      if (config.cursorAuto) {
        effects.push({ type: 'cursor-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:cursor-session' });
      }
      effects.push(
        { type: 'skill-steer', host, skill: 'aimux-model-switch' },
        { type: 'instructions', text: config.cursorAuto
          ? '已安装 model-switch 技能并注册 Cursor SessionStart hook（hooks.json，新对话生效）：每次会话自动注入工作状态卡片，模型变更自动提醒。'
          : '已安装 model-switch 技能（重启后生效）。未开启全自动：切换前由技能引导执行 `aimux switch pre`，切换后 `aimux switch post` 注入工作状态卡片。' },
      );
      return { effects };
    }
    if (host === 'kimi') {
      // Kimi hooks are deny-only — the steering skill is the only path.
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-model-switch' },
          { type: 'instructions', text: '已安装 model-switch 技能（重启后生效）。该宿主无可用注入 hook：切换前由技能引导执行 `aimux switch pre`，切换后 `aimux switch post` 注入工作状态卡片。' },
        ],
      };
    }
    if (host === 'trae') {
      // Trae 无 hook 层（仅用户技能目录可用）——与 Kimi 同形态，技能引导承载手动 pre/post 流程。
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-model-switch' },
          { type: 'instructions', text: '已安装 model-switch 技能（~/.trae-cn/skills/，重启 Trae 后生效）。该宿主无可用注入 hook：切换前由技能引导执行 `aimux switch pre`，切换后 `aimux switch post` 注入工作状态卡片。' },
        ],
      };
    }
    if (host === 'atlasbuddy') {
      // SessionStart stdout is ignored on this host (verified in its official
      // user guide), so the state card cannot be auto-injected — the steering
      // skill carries the manual pre/post flow, same as Kimi.
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-model-switch' },
          { type: 'instructions', text: '已安装 model-switch 技能（~/.atlas/skills/，新会话生效）。该端 SessionStart 不能注入上下文（官方文档明确）：切换前由技能引导执行 `aimux switch pre`，切换后 `aimux switch post` 注入工作状态卡片。' },
        ],
      };
    }
    return {
      effects: [
        { type: 'instructions', text: 'This host has no switch hooks. Run manually around switches:\n  before: aimux run model-switch pre --transcript <file>\n  after:  aimux run model-switch post' },
      ],
    };
  },

  commands: {
    /** CLI alias: `aimux switch pre|post` (the shortcut HELP advertises). */
    async switch({ argv, stderr, ...rest }) {
      const sub = argv[0];
      if (sub !== 'pre' && sub !== 'post') {
        stderr.write('usage: aimux switch <pre|post> [--transcript <file>] [--project <dir>]\n');
        return 2;
      }
      return this[sub]({ argv: argv.slice(1), stderr, ...rest });
    },

    /** Decision-level compression of a transcript; saves state. */
    async pre({ flags, readStdin, store, config, stdout, stderr }) {
      const project = flags.project || process.cwd();
      // Skill-triggered invocations must always leave a record — a silent
      // failure reads as "the plugin never fired" in the dashboard.
      try {
        const transcript = flags.transcript
          ? fs.readFileSync(flags.transcript, 'utf8')
          : await readStdin({ timeoutMs: 1000 });
        const { briefing, stats, extracted } = compressTranscript(transcript, config);
        store.saveState(PLUGIN_ID, project, { project, kind: 'switch-briefing', extracted, briefingChars: stats.originalChars });
        const originalTokens = estimateTokens('x'.repeat(stats.originalChars), config.tokenRatio);
        const compressedTokens = estimateTokens('x'.repeat(stats.compressedChars), config.tokenRatio);
        store.append({
          plugin: PLUGIN_ID, host: flags.host || 'cli', project, trigger: 'pre-switch',
          tool: 'transcript', type: 'transcript',
          originalChars: stats.originalChars, compressedChars: stats.compressedChars,
          measure: 'estimated', originalTokens, compressedTokens,
          savedTokens: Math.max(0, originalTokens - compressedTokens),
          ratio: originalTokens > 0 ? +(Math.max(0, originalTokens - compressedTokens) / originalTokens).toFixed(4) : 0,
        });
        stdout.write(briefing);
        return 0;
      } catch (err) {
        const msg = String(err?.message || err);
        logEvent(store?.home, 'error', 'model-switch', `switch pre failed: ${msg}`, { project });
        store.append({
          plugin: PLUGIN_ID, host: flags.host || 'cli', project, trigger: 'pre-switch',
          tool: 'transcript', type: 'transcript',
          originalChars: 0, compressedChars: 0, measure: 'estimated',
          originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0, error: msg,
        });
        if (stderr) stderr.write(`switch pre failed: ${msg}\n`);
        return 1;
      }
    },

    /**
     * Z Code SessionStart hook (zcodeAuto mode): inject the work state card,
     * and flag model changes. The hook payload carries the current model, so
     * a switch made outside aimux is still caught at the next session start.
     * Always exit 0; empty stdout = nothing to inject.
     */
    async 'hook:zcode-session'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      const project = payload?.cwd || process.cwd();
      // Model changed but no card exists → rebuild it from the previous
      // session's rollout BEFORE the injection core looks for state.
      const meta = store.loadState(META_ID, project) || {};
      if (payload?.model && meta.model && meta.model !== payload.model && !store.loadState(PLUGIN_ID, project)) {
        try {
          await autoBriefFromRollout({
            project, currentSessionId: payload?.session_id || null, store, config,
            rolloutDir: config.zcodeRolloutDir || undefined, // default: ~/.zcode/cli/rollout
          });
        } catch (err) {
          logEvent(store?.home, 'error', PLUGIN_ID, `zcode 自动补建状态卡片失败：${err?.message || err}`, { project });
        }
      }
      const context = await sessionStartInjection({
        project,
        model: payload?.model || null,
        host: 'zcode-hook', store, config,
      });
      if (context) {
        stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
        }));
      }
      return 0;
    },

    /**
     * Cursor SessionStart hook (cursorAuto mode): same injection as the
     * Z Code variant. Cursor's payload carries `model` but no `cwd` — the
     * project comes from workspace_roots (verified in the binary). Always 0.
     */
    async 'hook:cursor-session'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      const root = Array.isArray(payload?.workspace_roots) ? payload.workspace_roots[0] : null;
      const context = await sessionStartInjection({
        project: payload?.cwd || root || process.cwd(),
        model: payload?.model || null,
        host: 'cursor-hook', store, config,
      });
      if (context) {
        stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
        }));
      }
      return 0;
    },

    /** Print the work state card for the current project. */
    async post({ flags, store, config, stdout, stderr }) {
      const project = flags.project || process.cwd();
      try {
        const state = store.loadState(PLUGIN_ID, project);
        const recent = await store.readAll();
        const card = buildCard({ state: state || {}, recentRecords: recent.slice(-25), project, config });
        const cardTokens = estimateTokens(card, config.tokenRatio);
        const avoidedTokens = estimateTokens('x'.repeat(state?.briefingChars || card.length * 40), config.tokenRatio);
        store.append({
          plugin: PLUGIN_ID, host: flags.host || 'cli', project, trigger: 'post-switch',
          tool: 'state-card', type: 'state-card',
          originalChars: state?.briefingChars || 0, compressedChars: card.length,
          measure: 'estimated', originalTokens: avoidedTokens, compressedTokens: cardTokens,
          savedTokens: Math.max(0, avoidedTokens - cardTokens),
          ratio: avoidedTokens > 0 ? +(Math.max(0, avoidedTokens - cardTokens) / avoidedTokens).toFixed(4) : 0,
        });
        stdout.write(`${card}\n`);
        return 0;
      } catch (err) {
        const msg = String(err?.message || err);
        logEvent(store?.home, 'error', 'model-switch', `switch post failed: ${msg}`, { project });
        store.append({
          plugin: PLUGIN_ID, host: flags.host || 'cli', project, trigger: 'post-switch',
          tool: 'state-card', type: 'state-card',
          originalChars: 0, compressedChars: 0, measure: 'estimated',
          originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0, error: msg,
        });
        if (stderr) stderr.write(`switch post failed: ${msg}\n`);
        return 1;
      }
    },

    /**
     * Claude Code UserPromptSubmit hook: detect a model change from the
     * transcript tail; on change, compress the transcript into a briefing and
     * return the state card (+ change note) as additionalContext. Runs on
     * every prompt — the no-change path is a tail-read + one compare. Always
     * exit 0; empty stdout = nothing to inject.
     */
    async 'hook:user-prompt'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      try {
        const context = await processUserPromptSubmit(payload, { config, store });
        if (context) {
          stdout.write(JSON.stringify({
            hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context },
          }));
        }
      } catch (err) {
        logEvent(store?.home, 'error', 'model-switch', `hook:user-prompt failed: ${err?.message || err}`, { cwd: payload?.cwd });
      }
      return 0;
    },

    // Legacy: PreModelSwitch/PostModelSwitch do not exist in Claude Code, so
    // these two hooks never fired. Kept so stale settings entries written by
    // 0.2.x installs keep parsing until `aimux upgrade` removes them.
    async 'hook:pre-switch'({ readStdin, store, config }) {
      const raw = await readStdin();
      let payload = {};
      try { payload = JSON.parse(raw); } catch { /* no-op */ }
      await processPreModelSwitch(payload, { config, store });
      return 0;
    },

    async 'hook:post-switch'({ readStdin, store, config, stdout }) {
      const raw = await readStdin();
      let payload = {};
      try { payload = JSON.parse(raw); } catch { /* no-op */ }
      const text = await buildInjectionText(payload, { config, store });
      if (text) stdout.write(text);
      return 0;
    },

    async 'hook:session-start'({ readStdin, store, config, stdout }) {
      const raw = await readStdin();
      let payload = {};
      try { payload = JSON.parse(raw); } catch { /* no-op */ }
      if (payload.source && payload.source !== 'compact') return 0;
      const text = await buildInjectionText(payload, { config, store });
      if (text) stdout.write(text);
      return 0;
    },
  },

  async api(route, { store }) {
    if (route === 'events') {
      return { status: 200, body: JSON.stringify({ events: await collectSwitchEvents(store) }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  },

  page: {
    title: 'Model Switch 切换记录',
    async html({ store }) {
      return renderSwitchPage({ events: await collectSwitchEvents(store), states: collectStates(store) });
    },
  },
};
