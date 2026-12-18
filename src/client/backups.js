/**
 * Host config backup timeline & Safe Mode.
 *
 * Backups are discovered by scanning the shallow host config directories
 * (plus directories referenced by installed hook records) for the
 * `*.aimux-bak-*` convention written before every aimux-managed host write.
 * Restore is addressed by an opaque hash ID resolved against a fresh scan —
 * never by a client-supplied filesystem path — and snapshots the current
 * file once more before overwriting it, so restoring is itself reversible.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { settingsPathFor } from './hosts/claudeCode.js';
import { cursorHooksPath } from './hosts/cursor.js';
import { atlasHooksDir } from './hosts/atlasBuddy.js';
import { setPluginEnabled } from './installer.js';
import { logEvent } from './log.js';

const MAX_BACKUPS = 100;
const MAX_RESTORE_BYTES = 10 * 1024 * 1024;

function parseBackupDate(name, fallbackMs) {
  const epoch = /\.aimux-bak-(\d{13})$/.exec(name);
  if (epoch) return new Date(Number(epoch[1]));
  const iso = /\.aimux-bak-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d+))?Z?$/.exec(name);
  if (iso) {
    const ms = iso[5] ? Number(`0.${iso[5]}`) * 1000 : 0;
    const parsed = new Date(`${iso[1]}T${iso[2]}:${iso[3]}:${iso[4]}.${String(Math.round(ms)).padStart(3, '0')}Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(fallbackMs);
}

function hostLabelFor(file) {
  const norm = file.replace(/\\/g, '/');
  if (norm.includes('/.claude')) return 'Claude Code';
  if (norm.includes('/.cursor')) return 'Cursor';
  if (norm.includes('/.atlas')) return 'AtlasBuddy';
  if (norm.includes('/.zcode')) return 'Z Code';
  if (norm.includes('/.kimi')) return 'Kimi';
  if (norm.includes('/.trae')) return 'Trae';
  return '宿主配置';
}

function candidateDirs({ projectDir = process.cwd(), db } = {}) {
  // Project-local and installed-effect directories take precedence so a busy
  // home directory (~/.claude.json backups etc.) never evicts a project's
  // only recoverable snapshot from the 100-entry timeline cap.
  const priority = new Set([
    path.dirname(settingsPathFor('project', projectDir)),
    path.dirname(cursorHooksPath('project', projectDir)),
    atlasHooksDir('project', projectDir),
    projectDir,
  ]);
  try {
    for (const rec of db?.list?.() || []) {
      for (const fx of rec.effects || []) {
        if (fx.type === 'claude-hook') priority.add(path.dirname(settingsPathFor(fx.scope || rec.scope || 'user', projectDir)));
        else if (fx.type === 'cursor-hook') priority.add(path.dirname(cursorHooksPath(fx.scope || rec.scope || 'user', projectDir)));
        else if (fx.type === 'atlas-hook') priority.add(atlasHooksDir(fx.scope || rec.scope || 'user', projectDir));
      }
    }
  } catch { /* best-effort */ }
  const others = [
    path.dirname(settingsPathFor('user')),
    path.dirname(cursorHooksPath('user')),
    atlasHooksDir('user'),
    path.join(os.homedir(), '.zcode', 'cli'),
    path.join(os.homedir(), '.kimi'),
    path.join(os.homedir(), '.trae-cn'),
    os.homedir(),
  ].filter((dir) => !priority.has(dir));
  return { priority: [...priority], others };
}

function scanDirs(dirs, limit) {
  const out = [];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const idx = name.lastIndexOf('.aimux-bak-');
      if (idx <= 0) continue;
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
        if (!stat.isFile()) continue;
      } catch { continue; }
      const file = full.slice(0, full.length - (name.length - idx));
      out.push({
        id: crypto.createHash('sha256').update(full).digest('hex').slice(0, 24),
        file,
        backupName: name,
        host: hostLabelFor(file),
        createdAt: parseBackupDate(name, stat.mtimeMs).toISOString(),
        size: stat.size,
        exists: fs.existsSync(file),
      });
    }
  }
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return out.slice(0, limit);
}

export function listHostBackups({ home, projectDir = process.cwd(), db } = {}) {
  const { priority, others } = candidateDirs({ projectDir, db });
  const seen = new Set();
  const out = [];
  for (const item of [...scanDirs(priority, 50), ...scanDirs(others, MAX_BACKUPS)]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return out.slice(0, MAX_BACKUPS);
}

export function restoreHostBackup(id, { home, projectDir = process.cwd(), db } = {}) {
  const key = String(id || '').trim();
  if (!/^[a-f0-9]{24}$/.test(key)) return { ok: false, error: '非法的备份标识' };
  const entry = listHostBackups({ home, projectDir, db }).find((item) => item.id === key);
  if (!entry) return { ok: false, error: '备份不存在或已被清理' };
  if (entry.size > MAX_RESTORE_BYTES) return { ok: false, error: '备份文件超过 10MB，拒绝恢复' };
  if (entry.file.endsWith('.json')) {
    try {
      const parsed = JSON.parse(fs.readFileSync(entry.backupName ? path.join(path.dirname(entry.file), entry.backupName) : entry.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('顶层不是对象');
    } catch (err) {
      return { ok: false, error: `备份不是合法 JSON，已拒绝恢复：${err?.message || err}` };
    }
  }
  try {
    if (fs.existsSync(entry.file)) {
      fs.copyFileSync(entry.file, `${entry.file}.aimux-bak-${Date.now()}`);
    } else {
      fs.mkdirSync(path.dirname(entry.file), { recursive: true });
    }
    fs.copyFileSync(path.join(path.dirname(entry.file), entry.backupName), entry.file);
  } catch (err) {
    return { ok: false, error: `恢复失败：${err?.message || err}` };
  }
  logEvent(home, 'info', 'backups', `已从备份恢复宿主配置：${entry.file}（${entry.backupName}）`);
  return { ok: true, file: entry.file };
}

function safeModeSnapshotPath(home) {
  return path.join(home, 'safe-mode-snapshot.json');
}

export function getSafeModeSnapshot(home) {
  try {
    const file = safeModeSnapshotPath(home);
    if (!fs.existsSync(file)) return { ok: true, active: false, count: 0, records: [] };
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const records = Array.isArray(data?.records) ? data.records : [];
    return { ok: true, active: records.length > 0, savedAt: data.savedAt || '', count: records.length, records };
  } catch {
    return { ok: true, active: false, count: 0, records: [] };
  }
}

/** Safe Mode: disable every enabled host integration via the normal reversible uninstall-effect path. */
export async function enableSafeMode({ registry, db, home, projectDir = process.cwd() } = {}) {
  const enabled = db.list().filter((row) => row.enabled !== false);
  // Snapshot exactly which records were enabled so Safe Mode can be reversed
  // without turning on records the user had intentionally disabled earlier.
  if (enabled.length) {
    const snapshot = {
      savedAt: new Date().toISOString(),
      records: enabled.map((row) => ({ id: row.id, host: row.host, scope: row.scope })),
    };
    try {
      fs.mkdirSync(home, { recursive: true });
      const target = safeModeSnapshotPath(home);
      fs.writeFileSync(`${target}.tmp`, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(`${target}.tmp`, target);
    } catch { /* snapshot write failure should not block safe mode */ }
  }
  let disabled = 0;
  const failed = [];
  for (const row of enabled) {
    try {
      const result = await setPluginEnabled(registry, db, row.id, false, { host: row.host, scope: row.scope, home, projectDir });
      if (result.ok) disabled += 1;
      else failed.push({ id: row.id, host: row.host, scope: row.scope, error: result.error || '禁用失败' });
    } catch (err) {
      failed.push({ id: row.id, host: row.host, scope: row.scope, error: String(err?.message || err) });
    }
  }
  logEvent(home, disabled ? 'warn' : 'info', 'installer', `安全模式：已停用 ${disabled}/${enabled.length} 条宿主接入记录${failed.length ? `，${failed.length} 条失败` : ''}`);
  return { ok: failed.length === 0, disabled, total: enabled.length, failed };
}

/** Restore exactly the host integrations that were enabled before Safe Mode. */
export async function restoreSafeMode({ registry, db, home, projectDir = process.cwd() } = {}) {
  const snap = getSafeModeSnapshot(home);
  if (!snap.active) return { ok: false, error: '没有可恢复的安全模式快照' };
  let restored = 0;
  const failed = [];
  for (const row of snap.records) {
    const current = db.get(row.id, { host: row.host, scope: row.scope });
    if (!current.length) {
      failed.push({ ...row, error: '安装记录已不存在' });
      continue;
    }
    if (current.every((r) => r.enabled !== false)) {
      restored += 1;
      continue;
    }
    try {
      const result = await setPluginEnabled(registry, db, row.id, true, { host: row.host, scope: row.scope, home, projectDir });
      if (result.ok) restored += 1;
      else failed.push({ ...row, error: result.error || '恢复失败' });
    } catch (err) {
      failed.push({ ...row, error: String(err?.message || err) });
    }
  }
  if (failed.length === 0) {
    try { fs.unlinkSync(safeModeSnapshotPath(home)); } catch { /* already removed */ }
  }
  logEvent(home, failed.length ? 'warn' : 'info', 'installer', `退出安全模式：已恢复 ${restored}/${snap.records.length} 条宿主接入记录${failed.length ? `，${failed.length} 条失败` : ''}`);
  return { ok: failed.length === 0, restored, total: snap.records.length, failed };
}
