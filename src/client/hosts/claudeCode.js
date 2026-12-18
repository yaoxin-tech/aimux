/**
 * Claude Code host adapter: applies/removes `claude-hook` effects in
 * settings.json. Never clobbers: timestamped backup before every write,
 * and removal matches exact command strings recorded at install time.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function runCommand(pluginId, command) {
  const script = path.join(PACKAGE_ROOT, 'bin', 'aimux.js');
  return `"${process.execPath}" "${script}" run ${pluginId} ${command}`;
}

export function settingsPathFor(scope, projectDir = process.cwd()) {
  return scope === 'project'
    ? path.join(projectDir, '.claude', 'settings.json')
    : path.join(os.homedir(), '.claude', 'settings.json');
}

export function readSettings(file) {
  try {
    return { settings: JSON.parse(fs.readFileSync(file, 'utf8')), ok: true };
  } catch (err) {
    if (err.code === 'ENOENT') return { settings: {}, ok: true };
    return { settings: null, ok: false, error: err.message };
  }
}

function backup(file) {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(file, `${file}.aimux-bak-${stamp}`);
  } catch { /* nothing to back up */ }
}

function hasCommand(hooksArray, command) {
  return (hooksArray || []).some((g) => (g.hooks || []).some((h) => h.command === command));
}

/** effect: {type:'claude-hook', event, matcher, command, timeout, scope} */
export function applyHookEffect(effect, { projectDir } = {}) {
  const file = settingsPathFor(effect.scope || 'user', projectDir);
  const { settings, ok, error } = readSettings(file);
  if (!ok) return { ok: false, error: `settings file is not valid JSON (${error}); fix or move it aside first` };
  settings.hooks = settings.hooks || {};
  settings.hooks[effect.event] = settings.hooks[effect.event] || [];
  if (hasCommand(settings.hooks[effect.event], effect.command)) {
    return { ok: true, file, note: 'already present' };
  }
  backup(file);
  settings.hooks[effect.event].push({
    matcher: effect.matcher ?? '',
    hooks: [{ type: 'command', command: effect.command, timeout: effect.timeout ?? 15 }],
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  return { ok: true, file };
}

export function removeHookEffect(effect, { projectDir } = {}) {
  const file = settingsPathFor(effect.scope || 'user', projectDir);
  const { settings, ok } = readSettings(file);
  if (!ok || !settings?.hooks) return { ok: true, file, removed: 0 };
  let removed = 0;
  for (const event of Object.keys(settings.hooks)) {
    const groups = settings.hooks[event]
      .map((g) => ({
        ...g,
        hooks: (g.hooks || []).filter((h) => (h.command === effect.command ? (removed++, false) : true)),
      }))
      .filter((g) => (g.hooks || []).length > 0);
    if (groups.length) settings.hooks[event] = groups;
    else delete settings.hooks[event];
  }
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
  if (removed > 0) {
    backup(file);
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }
  return { ok: true, file, removed };
}

export function hookEffectPresent(effect, { projectDir } = {}) {
  const file = settingsPathFor(effect.scope || 'user', projectDir);
  const { settings, ok } = readSettings(file);
  return ok && hasCommand(settings?.hooks?.[effect.event], effect.command);
}
