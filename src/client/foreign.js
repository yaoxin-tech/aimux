/**
 * Foreign-plugin detection: inventory things installed on this machine that
 * affect AI coding hosts but are NOT managed by this client — and offer
 * removal where we can do it safely (with backup).
 *
 * Scanners return items:
 *   { id, kind, name, detail, location, owned, removable, remove? }
 * `owned` = installed by this client (shown for reference, not removable here).
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { readSettings } from './hosts/claudeCode.js';
import { shimDir } from './hosts/shims.js';

function idFor(parts) {
  return `fh_${crypto.createHash('sha1').update(parts.join('')).digest('hex').slice(0, 10)}`;
}

/** Commands this client installed (from the installed db). */
function ownedCommands(db) {
  const set = new Set();
  for (const p of db.list()) {
    for (const e of p.effects || []) {
      if (e.type === 'claude-hook' && e.command) set.add(e.command);
    }
  }
  return set;
}

/** Claude Code hook entries in user + project settings. */
function scanClaudeHooks(db, projectDir) {
  const items = [];
  const owned = ownedCommands(db);
  const files = [
    ['user', path.join(os.homedir(), '.claude', 'settings.json')],
    ['project', path.join(projectDir, '.claude', 'settings.json')],
    ['project-local', path.join(projectDir, '.claude', 'settings.local.json')],
  ];
  for (const [scope, file] of files) {
    const { settings, ok } = readSettings(file);
    if (!ok || !settings?.hooks) continue;
    for (const [event, groups] of Object.entries(settings.hooks)) {
      for (const group of groups || []) {
        for (const h of group.hooks || []) {
          // Own-hook command match (aimux.js today, aimw.js before the rename).
          const isOwned = owned.has(h.command) || /aim(?:w|ux)\.js"?\s+run\s/.test(h.command || '');
          // Adoption re-applies/removes via the claude-hook effect, which
          // addresses settings by (scope): project-local settings.local.json
          // has no effect scope, so those stay removable-only.
          const adoptScope = scope === 'user' ? 'user' : scope === 'project' ? 'project' : null;
          items.push({
            id: idFor([file, event, h.command || '']),
            kind: 'claude-hook',
            name: `${event} hook (${scope})`,
            detail: h.command || '',
            location: file,
            owned: isOwned,
            removable: !isOwned,
            _remove: !isOwned ? { file, event, command: h.command } : null,
            _adopt: !isOwned && adoptScope ? {
              event, matcher: group.matcher ?? '', command: h.command, timeout: h.timeout ?? 15, scope: adoptScope,
            } : null,
          });
        }
      }
    }
  }
  return items;
}

/** Claude Code plugin marketplaces / installed plugins directory (list-only). */
function scanClaudePlugins() {
  const items = [];
  const dir = path.join(os.homedir(), '.claude', 'plugins');
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return items; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    let children = [];
    try { children = fs.readdirSync(sub).filter((c) => !c.startsWith('.')); } catch { children = []; }
    if (e.name === 'marketplaces' || e.name === 'repos') {
      for (const c of children) {
        items.push({
          id: idFor([sub, c]), kind: 'claude-plugin-source', name: c,
          detail: `Claude Code plugin source (${e.name})`,
          location: path.join(sub, c), owned: false,
          removable: false, // manage via `claude plugin` — we only report
        });
      }
    }
  }
  return items;
}

/** Leftover aimux shims not owned by any installed plugin record. */
function scanOrphanShims(db, home) {
  const items = [];
  const dir = shimDir(home);
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return items; }
  const ownedShims = new Set();
  for (const p of db.list()) {
    for (const e of p.effects || []) {
      if (e.type === 'shim') for (const c of e.commands || []) { ownedShims.add(c); ownedShims.add(`${c}.cmd`); }
    }
  }
  for (const f of files) {
    if (ownedShims.has(f)) continue;
    items.push({
      id: idFor([dir, f]), kind: 'orphan-shim', name: f,
      detail: 'shim script in $AIMUX_HOME/shims not owned by any installed plugin',
      location: path.join(dir, f), owned: false, removable: true,
      _remove: { shimFile: path.join(dir, f) },
    });
  }
  return items;
}

/** Read name/description from a SKILL.md's YAML frontmatter (best-effort). */
export function readSkillMeta(dir) {
  try {
    // Strip BOM — Windows editors commonly write UTF-8 with BOM.
    const head = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^\uFEFF/, '').slice(0, 4096);
    const fm = head.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) return {};
    const name = fm[1].match(/^name:\s*(.+)$/m);
    const desc = fm[1].match(/^description:\s*(.+)$/m);
    return {
      name: name ? name[1].trim().replace(/^['"]|['"]$/g, '') : null,
      description: desc ? desc[1].trim().replace(/^['"]|['"]$/g, '').slice(0, 80) : null,
    };
  } catch { return {}; }
}

/** Kimi skill roots: default dir + extra_skill_dirs from config.toml. */
function kimiSkillRoots() {
  const roots = [path.join(os.homedir(), '.kimi-code', 'skills')];
  try {
    const toml = fs.readFileSync(path.join(os.homedir(), '.kimi-code', 'config.toml'), 'utf8');
    const m = toml.match(/^extra_skill_dirs\s*=\s*\[(.*)\]\s*$/m);
    if (m) for (const q of m[1].matchAll(/'([^']+)'|"([^"]+)"/g)) roots.push(q[1] || q[2]);
  } catch { /* no kimi config */ }
  return roots;
}

/** Z Code plugin roots (each may contain skills/<name>/SKILL.md). */
function zcodePluginRoots() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.zcode', 'cli', 'config.json'), 'utf8'));
    return Array.isArray(cfg?.plugins?.dirs) ? cfg.plugins.dirs : [];
  } catch { return []; }
}

/** Skills under aimux management: inside $AIMUX_HOME, or aimux-named dirs. */
function isAimuxSkill(home, dir) {
  const resolved = path.resolve(dir).toLowerCase();
  return resolved.startsWith(path.resolve(home).toLowerCase() + path.sep)
    || path.basename(dir).toLowerCase().startsWith('aimux');
}

/** Local skills across hosts (dirs containing SKILL.md). */
export function scanSkills(home, projectDir) {
  const items = [];
  const seen = new Set();
  const pushSkill = (hostLabel, dir) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const meta = readSkillMeta(dir);
    const owned = isAimuxSkill(home, dir);
    items.push({
      id: idFor(['skill', dir]),
      kind: 'skill',
      name: `${meta.name || path.basename(dir)} (${hostLabel})`,
      detail: meta.description || 'SKILL.md',
      location: dir,
      owned,
      removable: !owned,
      _remove: !owned ? { skillDir: dir } : null,
    });
  };
  const scanRoot = (hostLabel, root) => {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.includes('aimux-bak')) continue;
      const dir = path.join(root, e.name);
      if (fs.existsSync(path.join(dir, 'SKILL.md'))) pushSkill(hostLabel, dir);
    }
  };
  scanRoot('claude-code', path.join(os.homedir(), '.claude', 'skills'));
  scanRoot('claude-code/项目', path.join(projectDir, '.claude', 'skills'));
  scanRoot('cursor', path.join(os.homedir(), '.cursor', 'skills'));
  scanRoot('atlasbuddy', path.join(os.homedir(), '.atlas', 'skills'));
  for (const root of kimiSkillRoots()) scanRoot('kimi', root);
  scanRoot('zcode', path.join(os.homedir(), '.zcode', 'skills'));
  for (const pdir of zcodePluginRoots()) scanRoot('zcode 插件', path.join(pdir, 'skills'));
  return items;
}

export function scanForeign({ db, home, projectDir = process.cwd() }) {
  return [
    ...scanClaudeHooks(db, projectDir),
    ...scanClaudePlugins(),
    ...scanOrphanShims(db, home),
    ...scanSkills(home, projectDir),
  ];
}

/**
 * Adopt a foreign item into management: record its EXISTING placement as the
 * record's effects (no writes — the entry is already live in the host).
 * From then on disable/uninstall reverse it precisely and enable re-applies,
 * exactly like a plugin aimux installed itself.
 */
export function adoptForeign({ db, item }) {
  if (!item?._adopt) {
    return { ok: false, error: '该项暂不支持接管（目前支持 Claude Code 的用户级/项目级 hook）' };
  }
  const id = `adopted-${item.id}`;
  if (db.get(id).length) return { ok: true, unchanged: true, note: '已在管理中' };
  db.put({
    id, name: item.name, origin: 'adopted', kind: item.kind,
    host: 'claude-code', level: 1, scope: item._adopt.scope,
    enabled: true, effects: [{ type: 'claude-hook', ...item._adopt }],
    ts: new Date().toISOString(),
  });
  return { ok: true, id };
}

/**
 * Undo an adoption WITHOUT touching host config files: removes only the
 * `adopted-*` bookkeeping record, leaving the original third-party hook live.
 * Refuses to remove records that were installed normally by aimux.
 */
export function unadoptForeign({ db, id }) {
  const raw = String(id || '').trim();
  if (!raw) return { ok: false, error: '缺少要撤销的接管项 id' };
  const recordId = raw.startsWith('adopted-') ? raw : `adopted-${raw}`;
  const records = db.get(recordId).filter((r) => r.origin === 'adopted');
  if (!records.length) return { ok: false, error: '未找到对应的接管记录（或该插件并非接管而来）' };
  for (const record of records) db.remove(record);
  return { ok: true, id: recordId, removed: records.length };
}

/** Remove a foreign item. Always backs up settings files first. */
export function removeForeign(item) {
  if (!item.removable || !item._remove) {
    return { ok: false, error: 'item is not removable by aimux (use the host\'s own tooling)' };
  }
  if (item._remove.file) {
    const { file, event, command } = item._remove;
    const { settings, ok, error } = readSettings(file);
    if (!ok) return { ok: false, error };
    let removed = 0;
    if (settings.hooks?.[event]) {
      const groups = settings.hooks[event]
        .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => (h.command === command ? (removed++, false) : true)) }))
        .filter((g) => (g.hooks || []).length > 0);
      if (groups.length) settings.hooks[event] = groups;
      else delete settings.hooks[event];
    }
    if (removed === 0) return { ok: false, error: 'entry already gone' };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(file, `${file}.aimux-bak-${stamp}`);
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
    return { ok: true, removed };
  }
  if (item._remove.shimFile) {
    fs.rmSync(item._remove.shimFile, { force: true });
    return { ok: true, removed: 1 };
  }
  if (item._remove.skillDir) {
    // Rename-as-backup: instant, same volume, restorable by renaming back;
    // the scanner skips *.aimux-bak-* dirs so it won't resurface.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const bak = `${item._remove.skillDir}.aimux-bak-${stamp}`;
    fs.renameSync(item._remove.skillDir, bak);
    return { ok: true, removed: 1, backup: bak };
  }
  return { ok: false, error: 'nothing to remove' };
}
