/**
 * Profile export/import: bundle everything aimux manages into one JSON file
 * for machine migration or backup.
 *
 *   {
 *     aimux: <cli version>, exportedAt,
 *     config,                       // client config (dashboard prefs etc.)
 *     repos: [url...],
 *     plugins: [installed records], // host/scope/configChoice per install
 *     skills:  [{name, files: {relpath: utf8 content}}],
 *     prompts: [{name, kind, description, body}],
 *     mcp:     [server defs],
 *   }
 *
 * Import restores libraries + repos. Plugin installs are re-applied
 * per record ONLY with { apply: true } and only for plugins present in the
 * registry (builtin, previously imported, or downloadable from a restored
 * repo) — everything else is reported, never silently skipped. `config` is
 * exported for reference but NOT imported (dashboard prefs are machine-local).
 */

import fs from 'node:fs';
import path from 'node:path';
import { skillLibDir } from './skills.js';
import { listPrompts, savePrompt } from './prompts.js';
import { listMcpLibrary, saveMcp } from './mcp.js';
import { listRepos, addRepo } from './repos.js';
import { logEvent } from './log.js';

const TEXT_EXT = new Set(['.md', '.txt', '.json', '.js', '.mjs', '.sh', '.cmd', '.toml', '.yaml', '.yml']);
const MAX_SKILL_FILE = 512 * 1024;

function readSkillFiles(dir) {
  const files = {};
  const walk = (sub) => {
    for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      if (e.name.endsWith('.aimux-bak') || e.name.includes('.aimux-bak-')) continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(rel); continue; }
      if (!e.isFile()) continue;
      const full = path.join(dir, rel);
      if (!TEXT_EXT.has(path.extname(e.name).toLowerCase())) continue; // binaries skipped (documented)
      if (fs.statSync(full).size > MAX_SKILL_FILE) continue;
      files[rel] = fs.readFileSync(full, 'utf8');
    }
  };
  walk('');
  return files;
}

export function exportProfile({ home, clientConfig, db, version = '0' }) {
  const skills = [];
  const base = skillLibDir(home);
  try {
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      if (!fs.existsSync(path.join(base, e.name, 'SKILL.md'))) continue;
      skills.push({ name: e.name, files: readSkillFiles(path.join(base, e.name)) });
    }
  } catch { /* no library yet */ }
  return {
    aimux: version,
    exportedAt: new Date().toISOString(),
    config: clientConfig,
    repos: listRepos(home).map((r) => r.url),
    plugins: db.list(),
    skills,
    prompts: listPrompts(home).map(({ name, kind, description, body }) => ({ name, kind, description, body })),
    mcp: listMcpLibrary(home).map(({ name, type, command, args, env, url, headers, note }) => (
      { name, type, command, args, env, headers, note, url: url || undefined }
    )),
  };
}

const PROFILE_ARRAY_KEYS = ['repos', 'plugins', 'skills', 'prompts', 'mcp'];

/**
 * Validate the top-level profile schema before touching disk or DB.
 * Returns { ok: true, warnings: string[] } or { ok: false, error: string }.
 */
export function validateProfileShape(data, currentVersion = '') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '档案格式错误：根节点必须是 JSON 对象' };
  }
  for (const key of PROFILE_ARRAY_KEYS) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      return { ok: false, error: `档案格式错误：字段 "${key}" 必须是数组` };
    }
  }
  if (data.config !== undefined && (!data.config || typeof data.config !== 'object' || Array.isArray(data.config))) {
    return { ok: false, error: '档案格式错误：字段 "config" 必须是对象' };
  }
  for (const key of ['skills', 'prompts', 'mcp', 'plugins']) {
    for (const item of data[key] || []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, error: `档案格式错误："${key}" 中存在非对象条目` };
      }
      if (key !== 'plugins' && (typeof item.name !== 'string' || !item.name.trim())) {
        return { ok: false, error: `档案格式错误："${key}" 中存在缺少 name 的条目` };
      }
    }
  }
  for (const url of data.repos || []) {
    if (typeof url !== 'string' || !url.trim()) {
      return { ok: false, error: '档案格式错误："repos" 中存在非法仓库地址' };
    }
  }
  for (const s of data.skills || []) {
    if (!s.files || typeof s.files !== 'object' || Array.isArray(s.files)) {
      return { ok: false, error: `档案格式错误：技能 "${s.name}" 的 files 必须是对象` };
    }
  }
  const warnings = [];
  if (data.aimux !== undefined && typeof data.aimux !== 'string') {
    warnings.push('档案缺少有效的 aimux 版本号');
  } else if (currentVersion && data.aimux) {
    const [aMajor, aMinor] = String(data.aimux).split('.').map((n) => Number(n) || 0);
    const [bMajor, bMinor] = String(currentVersion).split('.').map((n) => Number(n) || 0);
    // Semver treats 0.x minor bumps as breaking; >=1.x compares major only.
    const incompatible = aMajor !== bMajor || (aMajor === 0 && aMinor !== bMinor);
    if (incompatible) warnings.push(`档案导出于 aimux ${data.aimux}，当前为 ${currentVersion}，版本跨度较大请核对字段兼容性`);
  }
  if (data.config && Object.keys(data.config).length) {
    warnings.push('档案包含源机器的本机偏好（config），导入时不会覆盖当前客户端偏好');
  }
  return { ok: true, warnings };
}

/**
 * Dry-run diff of what an import would add or overwrite. Never writes to disk.
 */
export function previewProfile({ home, db, registry, data, currentVersion = '' }) {
  const check = validateProfileShape(data, currentVersion);
  if (!check.ok) return { ok: false, error: check.error };

  let currentSkills = new Set();
  try {
    currentSkills = new Set(
      fs.readdirSync(skillLibDir(home), { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name),
    );
  } catch { /* no library yet */ }
  const currentPrompts = new Map(listPrompts(home).map((p) => [p.name, p]));
  const currentMcp = new Map(listMcpLibrary(home).map((m) => [m.name, m]));
  const currentRepos = new Set(listRepos(home).map((r) => r.url));
  const installed = new Set(db.list().map((r) => `${r.id}@${r.host}/${r.scope}`));

  const skills = (data.skills || []).map((s) => ({ name: s.name, action: currentSkills.has(s.name) ? 'overwrite' : 'create' }));
  const prompts = (data.prompts || []).map((p) => {
    const existing = currentPrompts.get(p.name);
    return {
      name: p.name,
      kind: p.kind || 'rule',
      action: existing ? 'overwrite' : 'create',
      ...(existing && existing.kind !== (p.kind || 'rule') ? { kindChanged: `rule/command 类型将由 ${existing.kind} 变为 ${p.kind || 'rule'}` } : {}),
    };
  });
  const mcp = (data.mcp || []).map((m) => ({ name: m.name, action: currentMcp.has(m.name) ? 'overwrite' : 'create' }));
  const repos = (data.repos || []).map((url) => ({ url, action: currentRepos.has(url) ? 'unchanged' : 'create' }));
  const plugins = (data.plugins || []).map((r) => {
    if (!r?.id) return { id: '(缺失 id)', host: r?.host, scope: r?.scope, action: 'invalid' };
    if (r.origin === 'adopted') return { id: r.id, host: r.host, scope: r.scope, action: 'skipped' };
    if (installed.has(`${r.id}@${r.host}/${r.scope}`)) return { id: r.id, host: r.host, scope: r.scope, action: 'unchanged' };
    if (!registry?.get?.(r.id)) return { id: r.id, host: r.host, scope: r.scope, action: 'missing-in-registry' };
    return { id: r.id, host: r.host, scope: r.scope, action: 'install' };
  });

  const summarize = (list) => ({
    create: list.filter((x) => x.action === 'create').length,
    overwrite: list.filter((x) => x.action === 'overwrite').length,
    unchanged: list.filter((x) => x.action === 'unchanged').length,
  });

  return {
    ok: true,
    warnings: check.warnings,
    summary: {
      skills: summarize(skills),
      prompts: summarize(prompts),
      mcp: summarize(mcp),
      repos: summarize(repos),
      plugins: {
        install: plugins.filter((x) => x.action === 'install').length,
        unchanged: plugins.filter((x) => x.action === 'unchanged').length,
        blocked: plugins.filter((x) => x.action === 'missing-in-registry' || x.action === 'invalid').length,
      },
    },
    changes: { skills, prompts, mcp, repos, plugins },
  };
}

/**
 * Restore a profile. `apply: false` (default) only restores libraries/repos/
 * config and REPORTS the plugin installs; `apply: true` also re-installs each
 * record whose plugin id is present in the registry.
 */
export async function importProfile({ home, db, registry, data, apply = false, registerPath = false, installPluginFn }) {
  const check = validateProfileShape(data);
  if (!check.ok) return check;
  const report = { ok: true, skills: 0, prompts: 0, mcp: 0, repos: 0, pluginsInstalled: [], pluginsPending: [], warnings: check.warnings };
  if (apply && (data.plugins || []).some((r) => r?.id && r.origin !== 'adopted') && typeof installPluginFn !== 'function') {
    return { ok: false, error: '缺少插件安装执行器（installPluginFn）' };
  }

  for (const s of data.skills || []) {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(s.name || ''))) continue;
    const dir = path.join(skillLibDir(home), s.name);
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, content] of Object.entries(s.files || {})) {
      const target = path.join(dir, rel);
      // Path confinement: profile data is user-supplied JSON.
      if (!path.resolve(target).startsWith(path.resolve(dir) + path.sep)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(content));
    }
    report.skills += 1;
  }
  for (const p of data.prompts || []) {
    if (savePrompt(home, p).ok) report.prompts += 1;
  }
  for (const m of data.mcp || []) {
    if (saveMcp(home, m).ok) report.mcp += 1;
  }
  for (const url of data.repos || []) {
    if (addRepo(home, url).ok) report.repos += 1;
  }

  for (const record of data.plugins || []) {
    if (!record?.id || record.origin === 'adopted') continue; // adopted entries belong to the source machine
    if (!apply || !registry.get(record.id)) {
      report.pluginsPending.push({ id: record.id, host: record.host, scope: record.scope, reason: !apply ? '未加 --apply' : '注册表中没有该插件' });
      continue;
    }
    const r = await installPluginFn(registry, db, record.id, {
      home, host: record.host, level: record.level || 'auto', scope: record.scope || 'user',
      configOverrides: record.configChoice, registerPath: registerPath === true,
    });
    if (r.ok) report.pluginsInstalled.push(`${record.id}@${record.host}/${record.scope}`);
    else report.pluginsPending.push({ id: record.id, host: record.host, scope: record.scope, reason: r.error });
  }
  logEvent(home, 'info', 'profile', `import: skills=${report.skills} prompts=${report.prompts} mcp=${report.mcp} repos=${report.repos} installed=${report.pluginsInstalled.length} pending=${report.pluginsPending.length}`);
  return report;
}

/* ---------------- 命名档案（装机 profiles，借鉴 MCPM） ----------------
 * $AIMUX_HOME/profiles/<name>.json —— 与 exportProfile 同构的快照，存本机。
 * 团队 onboarding：一人 save 出档案（可拷走/进 git），新人 apply 一键装机。
 */

export function profilesDir(home) { return path.join(home, 'profiles'); }

const PROFILE_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

export function sanitizeProfileName(raw) {
  const name = String(raw || '').trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  if (!name || name.length > 64 || name.includes('..') || /[/\\]/.test(name) || /[\x00-\x1f]/.test(name)) return null;
  return PROFILE_NAME_RE.test(name) ? name : null;
}

/** Snapshot current state as a named profile. Returns {ok, name, file, counts}. */
export function saveNamedProfile({ home, name, clientConfig, db, version = '0' }) {
  const clean = sanitizeProfileName(name);
  if (!clean) return { ok: false, error: `档案名不合法（字母/数字/._-）: ${name}` };
  const data = exportProfile({ home, clientConfig, db, version });
  const file = path.join(profilesDir(home), `${clean}.json`);
  try {
    fs.mkdirSync(profilesDir(home), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...data, profileName: clean }, null, 2)}\n`);
  } catch (err) {
    return { ok: false, error: `写入失败: ${err?.message || err}` };
  }
  logEvent(home, 'info', 'profile', `named profile saved: ${clean}`);
  return {
    ok: true, name: clean, file,
    counts: { plugins: data.plugins.length, skills: data.skills.length, prompts: data.prompts.length, mcp: data.mcp.length, repos: data.repos.length },
  };
}

/** List named profiles (newest first), with content counts for the picker UI. */
export function listNamedProfiles(home) {
  let entries = [];
  try { entries = fs.readdirSync(profilesDir(home), { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json')) continue;
    const name = e.name.slice(0, -5);
    if (!PROFILE_NAME_RE.test(name)) continue;
    let meta = { savedAt: null, counts: null };
    try {
      const data = JSON.parse(fs.readFileSync(path.join(profilesDir(home), e.name), 'utf8'));
      meta = {
        savedAt: data.exportedAt || null,
        counts: {
          plugins: (data.plugins || []).length, skills: (data.skills || []).length,
          prompts: (data.prompts || []).length, mcp: (data.mcp || []).length, repos: (data.repos || []).length,
        },
      };
    } catch { /* unreadable profile still listed by name */ }
    out.push({ name, ...meta });
  }
  out.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
  return out;
}

export function readNamedProfile(home, name) {
  const clean = sanitizeProfileName(name);
  if (!clean) return { ok: false, error: `档案名不合法: ${name}` };
  const file = path.join(profilesDir(home), `${clean}.json`);
  if (!fs.existsSync(file)) return { ok: false, error: `没有名为「${clean}」的档案（aimux profile list 查看）` };
  try {
    return { ok: true, name: clean, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { ok: false, error: `档案解析失败: ${err?.message || err}` };
  }
}

export function deleteNamedProfile(home, name) {
  const clean = sanitizeProfileName(name);
  if (!clean) return { ok: false, error: `档案名不合法: ${name}` };
  const file = path.join(profilesDir(home), `${clean}.json`);
  if (!fs.existsSync(file)) return { ok: false, error: `没有名为「${clean}」的档案` };
  try { fs.rmSync(file); } catch (err) { return { ok: false, error: `删除失败: ${err?.message || err}` }; }
  logEvent(home, 'info', 'profile', `named profile deleted: ${clean}`);
  return { ok: true, name: clean };
}
