/**
 * Cursor host adapter: applies/removes `cursor-hook` effects in hooks.json.
 *
 * Verified against the installed Cursor build (workbench.desktop.main.js):
 *   - config files: user ~/.cursor/hooks.json, project <root>/.cursor/hooks.json
 *     (enterprise C:\ProgramData\Cursor\hooks.json is intentionally untouched);
 *     top-level `hooks` key is REQUIRED by Cursor's validator
 *   - format is Claude-Code style: {hooks: {Event: [{matcher, hooks:
 *     [{type:"command", command, timeout}]}]}}; matchers accept Claude tool
 *     names (Bash is normalized to Shell; Glob is unsupported)
 *   - PreToolUse stdin carries tool_name/tool_input/cwd/conversation_id and
 *     honors hookSpecificOutput.{permissionDecision, updatedInput}
 *   - SessionStart (matchers startup/resume/clear/compact) carries `model`
 *     and `workspace_roots`, and honors additionalContext
 *   - project hooks require workspace trust; user hooks always apply
 *
 * Never clobbers: timestamped backup before every write, removal matches the
 * exact command strings recorded at install time, and a file we emptied is
 * deleted again (unless it carries other top-level keys).
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function cursorHooksPath(scope, projectDir = process.cwd()) {
  return scope === 'project'
    ? path.join(projectDir, '.cursor', 'hooks.json')
    : path.join(os.homedir(), '.cursor', 'hooks.json');
}

function readHooksFile(file) {
  try {
    return { config: JSON.parse(fs.readFileSync(file, 'utf8')), existed: true, ok: true };
  } catch (err) {
    if (err.code === 'ENOENT') return { config: {}, existed: false, ok: true };
    return { config: null, ok: false, error: err.message };
  }
}

function backup(file) {
  try {
    fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
  } catch { /* nothing to back up */ }
}

function hasCommand(entries, command) {
  return (entries || []).some((g) => (g.hooks || []).some((h) => h.command === command));
}

function writeConfig(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** effect: {type:'cursor-hook', event, matcher, command, timeout, scope} */
export function applyCursorHookEffect(effect, { projectDir } = {}) {
  const file = cursorHooksPath(effect.scope || 'user', projectDir);
  const { config, existed, ok, error } = readHooksFile(file);
  if (!ok) return { ok: false, error: `Cursor hooks 文件不是合法 JSON（${error}）；请先修复或移开: ${file}` };
  config.hooks = config.hooks || {};
  config.hooks[effect.event] = config.hooks[effect.event] || [];
  if (hasCommand(config.hooks[effect.event], effect.command)) {
    return { ok: true, file, note: 'already present' };
  }
  if (existed) backup(file);
  config.hooks[effect.event].push({
    matcher: effect.matcher ?? '',
    hooks: [{ type: 'command', command: effect.command, timeout: effect.timeout ?? 15 }],
  });
  try { writeConfig(file, config); } catch (err) {
    return { ok: false, error: `write Cursor hooks failed: ${err?.message || err}` };
  }
  return { ok: true, file };
}

export function removeCursorHookEffect(effect, { projectDir } = {}) {
  const file = cursorHooksPath(effect.scope || 'user', projectDir);
  const { config, ok } = readHooksFile(file);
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
  backup(file);
  const rest = Object.keys(config).filter((k) => k !== 'hooks');
  if (!Object.keys(config.hooks).length && !rest.length) {
    // Nothing left but our entries and the file carries no other settings —
    // remove it rather than leave an empty {hooks:{}} behind.
    try { fs.rmSync(file, { force: true }); } catch { /* keep */ }
    return { ok: true, file, removed };
  }
  try { writeConfig(file, config); } catch (err) {
    return { ok: false, error: `write Cursor hooks failed: ${err?.message || err}` };
  }
  return { ok: true, file, removed };
}

export function cursorHookEffectPresent(effect, { projectDir } = {}) {
  const file = cursorHooksPath(effect.scope || 'user', projectDir);
  const { config, ok } = readHooksFile(file);
  return ok && hasCommand(config?.hooks?.[effect.event], effect.command);
}
