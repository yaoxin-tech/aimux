/**
 * AtlasBuddy host adapter: applies/removes `atlas-hook` effects as per-plugin
 * hook files in the client's hooks directory.
 *
 * Verified against the installed build's official user guide (hooks chapter):
 *   - hook files: user ~/.atlas/hooks/*.json (always trusted), project
 *     <root>/.atlas/hooks/*.json (trust-gated by the client) — one JSON file
 *     per source, format {hooks: {Event: [{matcher, hooks: [{type:"command",
 *     command, timeout}]}]}}
 *   - matchers map Claude-style tool names to the client's own (Bash matches
 *     its terminal tool), so migrated matchers fire correctly
 *   - stdin envelope is camelCase (sessionId / toolName / toolInput /
 *     toolResult) plus a Claude-compatible hook_event_name; PreToolUse honors
 *     permissionDecision / updatedInput / additionalContext, PostToolUse
 *     honors additionalContext / updatedToolOutput
 *   - UserPromptSubmit can only block — an allowing hook's stdout is
 *     discarded, and SessionStart stdout is ignored: prompt-injection plugins
 *     must use skill-steer effects on this host instead
 *
 * Layout choice: one file per plugin (aimux-<pluginId>.json), holding every
 * event group that plugin registered. The file is wholly ours — install
 * merges into it, uninstall deletes it once empty — so other tools' hook
 * files in the same directory are never touched and no backup dance is
 * needed. A file that exists but is not valid JSON is reported, not clobbered.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function atlasHooksDir(scope, projectDir = process.cwd()) {
  return scope === 'project'
    ? path.join(projectDir, '.atlas', 'hooks')
    : path.join(os.homedir(), '.atlas', 'hooks');
}

/** The one hook file a plugin gets on this host. */
export function atlasHookFile(pluginId, scope, projectDir = process.cwd()) {
  return path.join(atlasHooksDir(scope, projectDir), `aimux-${pluginId}.json`);
}

function readHookFile(file) {
  try {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return { config: null, ok: false, error: 'top-level is not an object' };
    }
    return { config, existed: true, ok: true };
  } catch (err) {
    if (err.code === 'ENOENT') return { config: {}, existed: false, ok: true };
    return { config: null, ok: false, error: err.message };
  }
}

function hasCommand(entries, command) {
  return (entries || []).some((g) => (g.hooks || []).some((h) => h.command === command));
}

function writeConfig(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** effect: {type:'atlas-hook', event, matcher, command, timeout, scope, pluginId} */
export function applyAtlasHookEffect(effect, { projectDir } = {}) {
  if (!effect.pluginId) return { ok: false, error: 'atlas-hook effect 缺少 pluginId（无法定位 hook 文件）' };
  const file = atlasHookFile(effect.pluginId, effect.scope || 'user', projectDir);
  const { config, ok, error } = readHookFile(file);
  if (!ok) return { ok: false, error: `AtlasBuddy hook 文件不是合法 JSON（${error}）；请先修复或移开: ${file}` };
  config.hooks = config.hooks || {};
  config.hooks[effect.event] = config.hooks[effect.event] || [];
  if (hasCommand(config.hooks[effect.event], effect.command)) {
    return { ok: true, file, note: 'already present' };
  }
  config.hooks[effect.event].push({
    matcher: effect.matcher ?? '',
    hooks: [{ type: 'command', command: effect.command, timeout: effect.timeout ?? 15 }],
  });
  try { writeConfig(file, config); } catch (err) {
    return { ok: false, error: `write AtlasBuddy hook file failed: ${err?.message || err}` };
  }
  return { ok: true, file };
}

export function removeAtlasHookEffect(effect, { projectDir } = {}) {
  if (!effect.pluginId) return { ok: true, removed: 0 };
  const file = atlasHookFile(effect.pluginId, effect.scope || 'user', projectDir);
  const { config, ok } = readHookFile(file);
  if (!ok || !config?.hooks) return { ok: true, file, removed: 0 };
  let removed = 0;
  for (const event of Object.keys(config.hooks)) {
    const groups = config.hooks[event]
      .map((g) => ({
        ...g,
        hooks: (g.hooks || []).filter((h) => (h.command === effect.command ? (removed++, false) : true)),
      }))
      .filter((g) => (g.hooks || []).length > 0);
    if (groups.length) config.hooks[event] = groups;
    else delete config.hooks[event];
  }
  if (!removed) return { ok: true, file, removed: 0 };
  if (!Object.keys(config.hooks).length) {
    // Only our entries were in the file — remove it rather than leave {hooks:{}}.
    try { fs.rmSync(file, { force: true }); } catch { /* keep */ }
    return { ok: true, file, removed };
  }
  try { writeConfig(file, config); } catch (err) {
    return { ok: false, error: `write AtlasBuddy hook file failed: ${err?.message || err}` };
  }
  return { ok: true, file, removed };
}

export function atlasHookEffectPresent(effect, { projectDir } = {}) {
  if (!effect.pluginId) return false;
  const file = atlasHookFile(effect.pluginId, effect.scope || 'user', projectDir);
  const { config, ok } = readHookFile(file);
  return ok && hasCommand(config?.hooks?.[effect.event], effect.command);
}
