/**
 * Shim effects (host-agnostic, level 3): tiny wrapper scripts in
 * $AIMUX_HOME/shims that exec `aimux run <plugin> wrap -- <cmd> "$@"`.
 *
 * 用户电脑环境是禁区：aimux **绝不自动把这些 shim 注册进全局 PATH**
 * （那会影响该机器所有终端——曾经的设计缺陷，已废弃）。shim 文件是惰性的，
 * 只有用户自己在某个终端把 shim 目录前置到 PATH（`aimux wrap env` 给出的
 * 会话级命令）才会生效，作用范围仅限那个终端进程树。`wrap off` 用于清理
 * 历史版本留下的全局注册。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function shimDir(home) { return path.join(home, 'shims'); }

/**
 * Find the real binary for a command name on PATH, skipping the aimux shim
 * dir (which shadows the real command by design — it sits first on PATH).
 * Returns null when nothing but the shim exists; callers must not spawn the
 * bare name then, or the shim re-enters the wrapper in an endless fork loop.
 */
export function resolveRealCommand(cmd, { home, env = process.env } = {}) {
  if (!cmd || cmd.includes('/') || cmd.includes('\\') || cmd.includes(':')) return null;
  const skip = home ? path.resolve(shimDir(home)).toLowerCase() : null;
  const isWin = process.platform === 'win32';
  const exts = isWin ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const hasExt = isWin && exts.some((e) => cmd.toLowerCase().endsWith(e.toLowerCase()));
  const names = hasExt ? [cmd]
    : [...new Set([cmd, ...exts.flatMap((e) => [cmd + e, cmd + e.toLowerCase()])])];
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    if (skip && path.resolve(dir).toLowerCase() === skip) continue;
    for (const n of names) {
      const p = path.join(dir, n);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
    }
  }
  return null;
}

const PATH_MARKER = '# aimux shims';

/**
 * 只读检测：shim 目录是否已被（历史版本或用户手工）放进全局 PATH。
 * 不写任何东西。Windows 查注册表用户 PATH；POSIX 查 shell profile。
 */
export function shimPathRegistered(home) {
  const dir = shimDir(home);
  if (process.platform !== 'win32') {
    for (const profile of posixProfiles()) {
      try {
        const text = fs.readFileSync(profile, 'utf8');
        if (text.includes(dir)) return true;
      } catch { /* absent */ }
    }
    return false;
  }
  try {
    const read = spawnSync('powershell', ['-NoProfile', '-Command',
      '[Environment]::GetEnvironmentVariable("Path","User")'], { encoding: 'utf8' });
    if (read.status !== 0) return false;
    return (read.stdout || '').trim().split(';').map((s) => s.trim().toLowerCase()).includes(dir.toLowerCase());
  } catch { return false; }
}

/**
 * The aimux CLI itself as a shim: the shim dir sits first on PATH after
 * registerShimPath, but without this the bare `aimux` command exists nowhere
 * (only wrapped commands do) — agents on L3 hosts then report "aimux 不在环境
 * 里". Carries the 'aimux shim' marker so it is only ever removed by us.
 */
export function ensureAimuxShim(home) {
  const dir = shimDir(home);
  const script = path.join(PACKAGE_ROOT, 'bin', 'aimux.js');
  fs.mkdirSync(dir, { recursive: true });
  const sh = path.join(dir, 'aimux');
  /* node 刻意按 PATH 在运行时解析：安装期的绝对路径在 nvm 切换版本后会
   * 整批静默失效（shim 还存在、一跑就报找不到路径，排查极费劲）。 */
  const shText = `#!/bin/sh\n# aimux shim (self)\nexec node "${script}" "$@"\n`;
  const cmd = path.join(dir, 'aimux.cmd');
  const cmdText = `@echo off\r\nrem aimux shim (self)\r\nnode "${script}" %*\r\n`;
  try { if (fs.readFileSync(sh, 'utf8') !== shText) fs.writeFileSync(sh, shText); }
  catch { fs.writeFileSync(sh, shText); }
  try { if (fs.readFileSync(cmd, 'utf8') !== cmdText) fs.writeFileSync(cmd, cmdText); }
  catch { fs.writeFileSync(cmd, cmdText); }
  try { fs.chmodSync(sh, 0o755); } catch { /* windows */ }
  return { ok: true, dir };
}

/** Remove the aimux self-shim (called when the shim PATH registration is undone). */
export function removeAimuxShim(home) {
  const dir = shimDir(home);
  for (const name of ['aimux', 'aimux.cmd']) {
    const p = path.join(dir, name);
    try {
      const content = fs.readFileSync(p, 'utf8');
      if (content.includes('aimux shim')) fs.rmSync(p, { force: true });
    } catch { /* absent */ }
  }
}

/** Shell profile files to manage on POSIX (first existing ones, else .profile). */
function posixProfiles() {
  const home = os.homedir();
  const existing = ['.zshrc', '.bashrc', '.profile']
    .map((n) => path.join(home, n))
    .filter((f) => fs.existsSync(f));
  return existing.length ? existing : [path.join(home, '.profile')];
}

/** effect: {type:'shim', pluginId, wrapCommand, commands:[...]} */
export function applyShimEffect(effect, { home }) {
  const dir = shimDir(home);
  fs.mkdirSync(dir, { recursive: true });
  ensureAimuxShim(home);
  const script = path.join(PACKAGE_ROOT, 'bin', 'aimux.js');
  const created = [];
  const missing = [];
  for (const cmd of effect.commands || []) {
    const sh = path.join(dir, cmd);
    fs.writeFileSync(sh, `#!/bin/sh\n# aimux shim (plugin: ${effect.pluginId})\nexec node "${script}" run ${effect.pluginId} ${effect.wrapCommand} -- ${cmd} "$@"\n`);
    try { fs.chmodSync(sh, 0o755); } catch { /* windows */ }
    created.push(sh);
    if (process.platform === 'win32') {
      const cmdFile = path.join(dir, `${cmd}.cmd`);
      fs.writeFileSync(cmdFile, `@echo off\r\nrem aimux shim (plugin: ${effect.pluginId})\r\nnode "${script}" run ${effect.pluginId} ${effect.wrapCommand} -- ${cmd} %*\r\n`);
      created.push(cmdFile);
    }
    if (!resolveRealCommand(cmd, { home })) missing.push(cmd);
  }
  const note = missing.length
    ? `以下命令在 PATH 中找不到真实二进制（shim 会拒绝运行以免自递归），请把真实程序加入 PATH 或删除对应 shim: ${missing.join(', ')}`
    : null;
  return { ok: true, dir, created, ...(note ? { note } : {}) };
}

export function removeShimEffect(effect, { home }) {
  const dir = shimDir(home);
  let removed = 0;
  for (const cmd of effect.commands || []) {
    for (const name of [cmd, `${cmd}.cmd`]) {
      const p = path.join(dir, name);
      // Only remove files that are ours (marker comment inside; 'aimw shim'
      // matches shims written before the rename).
      try {
        const content = fs.readFileSync(p, 'utf8');
        if (content.includes('aimux shim') || content.includes('aimw shim')) {
          fs.rmSync(p, { force: true });
          removed++;
        }
      } catch { /* absent */ }
    }
  }
  try { if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir); } catch { /* keep dir */ }
  return { ok: true, dir, removed };
}

export function shimEffectPresent(effect, { home }) {
  const dir = shimDir(home);
  return (effect.commands || []).every((cmd) => fs.existsSync(path.join(dir, cmd))
    || fs.existsSync(path.join(dir, `${cmd}.cmd`)));
}

/**
 * Remove the shim dir from the user PATH — 仅用于清理历史版本遗留的全局注册
 * （`aimux wrap off`），安装/升级/卸载都不会主动调用。POSIX 同时移除带标记的
 * profile 行；两边都先备份再写。
 */
export function unregisterShimPath(home) {
  const dir = shimDir(home);
  removeAimuxShim(home);
  if (process.platform !== 'win32') {
    const touched = [];
    for (const profile of posixProfiles()) {
      const text = fs.readFileSync(profile, 'utf8');
      if (!text.includes(PATH_MARKER)) continue;
      const lines = text.split('\n');
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        // Drop the marker line together with the export line that follows it.
        if (lines[i].includes(PATH_MARKER) && (lines[i + 1] || '').includes(dir)) { i++; continue; }
        out.push(lines[i]);
      }
      fs.copyFileSync(profile, `${profile}.aimux-bak-${Date.now()}`);
      fs.writeFileSync(profile, out.join('\n'));
      touched.push(profile);
    }
    return {
      ok: true,
      note: touched.length ? `shim dir removed from ${touched.join(', ')}` : 'shim dir was not in shell profiles',
    };
  }
  try {
    const read = spawnSync('powershell', ['-NoProfile', '-Command',
      '[Environment]::GetEnvironmentVariable("Path","User")'], { encoding: 'utf8' });
    if (read.status !== 0) return { ok: false, error: `read user PATH failed: ${read.stderr}` };
    const current = (read.stdout || '').trim();
    const parts = current.split(';').filter((s) => s.trim().toLowerCase() !== dir.toLowerCase());
    if (parts.join(';') === current) return { ok: true, note: 'shim dir was not on user PATH' };
    spawnSync('powershell', ['-NoProfile', '-Command',
      '[Environment]::SetEnvironmentVariable("Path", $env:AIMUX_NEW_PATH, "User")'],
      { encoding: 'utf8', env: { ...process.env, AIMUX_NEW_PATH: parts.join(';') } });
    return { ok: true, note: 'shim dir removed from user PATH' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
