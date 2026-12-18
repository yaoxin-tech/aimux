/**
 * Skill library — CC Switch 风格的技能管理。
 *
 *   $AIMUX_HOME/skills/<name>/   技能库（文件系统即存储，无 DB）
 *
 * 收录来源三种：发现（插件自带 / 内置模板）、ZIP 导入、本机已有技能导入。
 * 库内技能可逐宿主安装为目录副本：
 *   claude-code  ~/.claude/skills/<name>/
 *   cursor       ~/.cursor/skills/<name>/
 *   kimi         $AIMUX_HOME/kimi/skills/<name>/（并注册 extra_skill_dirs）
 *   zcode        ~/.zcode/skills/<name>/（Z Code 原生用户技能目录，默认扫描无需注册）
 *   atlasbuddy   ~/.atlas/skills/<name>/（该端默认扫描，无需注册）
 *   trae         ~/.trae-cn/skills/<name>/（Trae CN 用户技能目录，本机核实）
 *
 * 内置模板技能（aimux-token-saver 等）含 __AIMUX_WRAP__ 占位符，安装时按
 * 当前运行环境烘焙，库里保存的是未渲染原文 —— 库本身与机器无关。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractZip } from '../shared/zip.js';
import { gitSync, normalizeGh, isGitish } from '../shared/git.js';
import { copySkillTree, deploySkillTree } from '../shared/skillFiles.js';
import { KEBAB_SKILL_ID_RE } from '../shared/skillFrontmatter.js';
import { readSkillMeta, scanSkills } from './foreign.js';
import { kimiSkillsBase, kimiConfigAdd, kimiConfigRemove } from './hosts/skills.js';
import { zcodeUserSkillsDir, removeLegacySharedSkill } from './hosts/zcode.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE_SKILLS_DIR = path.join(PACKAGE_ROOT, 'src', 'client', 'hosts', 'zcode', 'plugin-template', 'skills');
const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export const SKILL_HOSTS = ['claude-code', 'cursor', 'kimi', 'zcode', 'atlasbuddy', 'trae'];

export function skillLibDir(home) { return path.join(home, 'skills'); }

/** Bake __AIMUX_WRAP__/__AIMUX__ placeholders into .md files (install time). */
export function bakePlaceholders(text) {
  const base = `"${process.execPath}" "${path.join(PACKAGE_ROOT, 'bin', 'aimux.js')}"`;
  return text.split('__AIMUX_WRAP__').join(`${base} wrap`).split('__AIMUX__').join(base);
}

/** Inverse of bakePlaceholders (pull-back path): restore machine-agnostic text. */
export function unbakePlaceholders(text) {
  const base = `"${process.execPath}" "${path.join(PACKAGE_ROOT, 'bin', 'aimux.js')}"`;
  return String(text).split(`${base} wrap`).join('__AIMUX_WRAP__').split(base).join('__AIMUX__');
}

export function copySkillDir(src, dst, { bake = false } = {}) {
  copySkillTree(src, dst, { transform: bake ? bakePlaceholders : null });
}

/** Copy + bake + pin frontmatter `name:` to the skill's call id (hosts index by `name`). */
export function deploySkillDir(src, dst, name) {
  deploySkillTree(src, dst, name, bakePlaceholders);
}

/**
 * Panel display title: keep a non-id frontmatter `name` when present (legacy
 * library entries); once `name` is normalized to the call id, fall back to
 * the body H1 (`# 动态内容生成`) so Chinese titles don't disappear.
 */
function displaySkillTitle(dir, metaName, id) {
  if (metaName && metaName !== id) return metaName;
  try {
    const h1 = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^﻿/, '').match(/^#\s+(.+?)\s*$/m);
    if (h1) return h1[1].trim();
  } catch { /* unreadable */ }
  return metaName || id;
}

export function sanitizeName(raw) {
  const name = String(raw || '').trim().toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  return NAME_RE.test(name) ? name : null;
}

function isSkillDir(dir) {
  return fs.existsSync(path.join(dir, 'SKILL.md'));
}

/** Names of skills shipped as aimux built-in templates. */
function builtinSkillNames() {
  const names = new Set();
  let entries = [];
  try { entries = fs.readdirSync(TEMPLATE_SKILLS_DIR, { withFileTypes: true }); } catch { return names; }
  for (const e of entries) {
    if (e.isDirectory() && isSkillDir(path.join(TEMPLATE_SKILLS_DIR, e.name))) names.add(e.name);
  }
  return names;
}

/** Skills shipped by registered plugins: [{ name, pluginId, dir }]. */
function pluginSkillEntries(registry) {
  const out = [];
  if (!registry || typeof registry.list !== 'function') return out;
  for (const p of registry.list()) {
    const sdir = path.join(p.dir, 'skills');
    let children = [];
    try { children = fs.readdirSync(sdir, { withFileTypes: true }); } catch { continue; }
    for (const c of children) {
      if (c.isDirectory() && isSkillDir(path.join(sdir, c.name))) {
        out.push({ name: c.name, pluginId: p.id, dir: path.join(sdir, c.name) });
      }
    }
  }
  return out;
}

/** Map of skill name -> plugin id for skills shipped by registered plugins. */
function pluginSkillSources(registry) {
  const sources = new Map();
  for (const item of pluginSkillEntries(registry)) {
    if (!sources.has(item.name)) sources.set(item.name, item.pluginId);
  }
  return sources;
}

/** All skills in the library, with origin ('builtin' | 'plugin' | 'custom') and per-host install state. */
export function listLibrary(home, { registry } = {}) {
  const base = skillLibDir(home);
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  const builtin = builtinSkillNames();
  const pluginSources = pluginSkillSources(registry);
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const dir = path.join(base, e.name);
    if (!isSkillDir(dir)) continue;
    const meta = readSkillMeta(dir);
    const hosts = {};
    for (const h of SKILL_HOSTS) hosts[h] = skillInstalledAt(home, e.name, h);
    const origin = builtin.has(e.name) ? 'builtin' : pluginSources.has(e.name) ? 'plugin' : 'custom';
    out.push({
      name: e.name,
      title: displaySkillTitle(dir, meta.name, e.name),
      description: meta.description || '',
      dir,
      hosts,
      origin,
      ...(origin === 'plugin' ? { sourcePlugin: pluginSources.get(e.name) } : {}),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * Discoverable skills not yet in the library: the built-in template skills,
 * plus a `skills/` directory shipped by any registered plugin.
 */
export function discoverSkills({ home, registry }) {
  const inLib = new Set(listLibrary(home, { registry }).map((s) => s.name));
  const found = [];
  const push = (source, origin, dir, sourcePlugin) => {
    const name = path.basename(dir);
    if (inLib.has(name)) return;
    const meta = readSkillMeta(dir);
    found.push({
      name,
      title: displaySkillTitle(dir, meta.name, name),
      description: meta.description || '',
      source,
      origin,
      ...(sourcePlugin ? { sourcePlugin } : {}),
      dir,
    });
  };
  for (const name of builtinSkillNames()) {
    push('内置', 'builtin', path.join(TEMPLATE_SKILLS_DIR, name));
  }
  for (const item of pluginSkillEntries(registry)) {
    push(`插件 ${item.pluginId}`, 'plugin', item.dir, item.pluginId);
  }
  return found;
}

/** Add a discovered skill to the library (verbatim — placeholders stay raw). */
export function addDiscoveredSkill({ home, registry, name }) {
  const hit = discoverSkills({ home, registry }).find((s) => s.name === name);
  if (!hit) return { ok: false, error: `发现列表中没有该技能（可能已在库中）: ${name}` };
  const dest = path.join(skillLibDir(home), name);
  try {
    copySkillDir(hit.dir, dest);
  } catch (err) {
    return { ok: false, error: `复制失败: ${err?.message || err}` };
  }
  return { ok: true, name, dir: dest };
}

/** Import a skill directory already on this machine into the library. */
export function importLocalSkill({ home, dir }) {
  if (!dir) return { ok: false, error: '缺少目录参数' };
  const src = path.resolve(String(dir));
  if (!fs.existsSync(src)) return { ok: false, error: `路径不存在: ${src}` };
  if (!isSkillDir(src)) return { ok: false, error: `目录中没有 SKILL.md: ${src}` };
  const fmId = String(readSkillMeta(src).name || '').trim().toLowerCase();
  const name = (KEBAB_SKILL_ID_RE.test(fmId) ? fmId : null) || sanitizeName(path.basename(src));
  if (!name) return { ok: false, error: `无法确定合法的技能名（目录: ${path.basename(src)}）` };
  const dest = path.join(skillLibDir(home), name);
  if (path.resolve(dest) === src) return { ok: true, name, note: '已在技能库中' };
  let overwritten = false;
  try {
    if (fs.existsSync(dest)) { fs.rmSync(dest, { recursive: true, force: true }); overwritten = true; }
    copySkillDir(src, dest);
  } catch (err) {
    return { ok: false, error: `复制到技能库失败: ${err?.message || err}` };
  }
  return { ok: true, name, dir: dest, overwritten };
}

/**
 * Import skills from a .zip: a single skill at the root, one wrapping dir,
 * or several sibling skill dirs — mirroring importMany for plugins.
 */
export function importSkillZip({ home, buf }) {
  let staging = null;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-skillzip-'));
    extractZip(buf, staging);
    const imported = [];
    const failed = [];
    const one = (dir) => {
      const r = importLocalSkill({ home, dir });
      if (r.ok) imported.push(r);
      else failed.push({ path: path.basename(dir), error: r.error });
    };
    if (isSkillDir(staging)) one(staging);
    else {
      const children = fs.readdirSync(staging, { withFileTypes: true })
        .filter((e) => e.isDirectory() && isSkillDir(path.join(staging, e.name)));
      if (!children.length) {
        return { ok: false, error: 'ZIP 中未找到 SKILL.md（根目录或一级子目录）', imported, failed };
      }
      for (const c of children) one(path.join(staging, c.name));
    }
    return { ok: imported.length > 0, imported, failed };
  } catch (err) {
    return { ok: false, error: `ZIP 解压失败: ${err?.message || err}`, imported: [], failed: [] };
  } finally {
    if (staging) try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* temp best-effort */ }
  }
}

/**
 * skills.sh 风格直装：`aimux skills import gh:owner/repo` / GitHub 地址 / 任意
 * git 地址 / 本地 .git 路径。浅克隆到临时目录（剥掉 .git），根目录有 SKILL.md
 * 收单个，否则收全部一级技能目录。返回与 importSkillZip 一致的 {ok, imported, failed}。
 */
export function importSkillGit({ home, url }) {
  if (!url) return { ok: false, error: '缺少 git 地址参数', imported: [], failed: [] };
  if (!isGitish(url)) return { ok: false, error: `不是可识别的 git 地址（支持 gh:owner/repo / GitHub 地址 / .git 结尾）: ${url}`, imported: [], failed: [] };
  const cloneUrl = normalizeGh(url);
  let staging = null;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-skillgit-'));
    const dest = path.join(staging, 'repo');
    gitSync(['clone', '--depth', '1', cloneUrl, dest], os.tmpdir());
    try { fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true }); } catch { /* best-effort */ }
    const imported = [];
    const failed = [];
    const one = (dir) => {
      const r = importLocalSkill({ home, dir });
      if (r.ok) imported.push(r);
      else failed.push({ path: path.basename(dir), error: r.error });
    };
    if (isSkillDir(dest)) one(dest);
    else {
      const children = fs.readdirSync(dest, { withFileTypes: true })
        .filter((e) => e.isDirectory() && isSkillDir(path.join(dest, e.name)));
      if (!children.length) {
        return { ok: false, error: 'git 仓库中未找到 SKILL.md（根目录或一级子目录）', imported, failed };
      }
      for (const c of children) one(path.join(dest, c.name));
    }
    return { ok: imported.length > 0, imported, failed };
  } catch (err) {
    return { ok: false, error: `git 导入失败: ${err?.message || err}`, imported: [], failed: [] };
  } finally {
    if (staging) try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* temp best-effort */ }
  }
}

/** Local (non-aimux) skills detected on this machine, not yet in the library. */
export function importableLocalSkills(home, projectDir) {
  const inLib = new Set(listLibrary(home).map((s) => s.name));
  return scanSkills(home, projectDir)
    .filter((i) => !i.owned)
    .map((i) => {
      const dir = i._remove?.skillDir || i.location;
      const name = sanitizeName(readSkillMeta(dir).name || path.basename(dir));
      return { dir, name, host: i.name.match(/\(([^)]+)\)$/)?.[1] || '', detail: i.detail, inLib: name ? inLib.has(name) : false };
    })
    .filter((i) => i.name && !i.inLib);
}

/** Where a library skill lands for a host. */
export function hostTargetDir(home, host, name) {
  if (host === 'claude-code') return path.join(os.homedir(), '.claude', 'skills', name);
  if (host === 'cursor') return path.join(os.homedir(), '.cursor', 'skills', name);
  if (host === 'kimi') return path.join(kimiSkillsBase(home), name);
  if (host === 'zcode') return path.join(zcodeUserSkillsDir(), name);
  if (host === 'atlasbuddy') return path.join(os.homedir(), '.atlas', 'skills', name);
  if (host === 'trae') return path.join(os.homedir(), '.trae-cn', 'skills', name);
  return null;
}

export function skillInstalledAt(home, name, host) {
  const dir = hostTargetDir(home, host, name);
  return Boolean(dir) && fs.existsSync(path.join(dir, 'SKILL.md'));
}

/* ---------- skill-dir effect（声明式插件的技能安装；与库安装同语义，源是插件目录） ---------- */

export function applySkillDirEffect(e, { home, db, registry } = {}) {
  const dest = hostTargetDir(home, e.host, e.name);
  if (!dest) return { ok: false, error: `未知宿主: ${e.host}` };
  try {
    deploySkillDir(e.srcDir, dest, e.name);
    if (e.host === 'zcode') removeLegacySharedSkill(home, e.name, { db, registry });
    if (e.host === 'kimi') {
      const r = kimiConfigAdd(kimiSkillsBase(home));
      if (!r.ok) return r;
    }
  } catch (err) {
    return { ok: false, error: `技能复制失败: ${err?.message || err}` };
  }
  return { ok: true, note: `技能 ${e.name} → ${e.host}` };
}

export function removeSkillDirEffect(e, { home, db, registry } = {}) {
  const dest = hostTargetDir(home, e.host, e.name);
  let removed = 0;
  try {
    if (dest && fs.existsSync(dest)) { fs.rmSync(dest, { recursive: true, force: true }); removed = 1; }
    if (e.host === 'zcode' && removeLegacySharedSkill(home, e.name, { db, registry })) removed = 1;
    if (e.host === 'kimi') {
      const base = kimiSkillsBase(home);
      let rest = [];
      try { rest = fs.readdirSync(base).filter((f) => isSkillDir(path.join(base, f))); } catch { rest = []; }
      if (!rest.length) {
        kimiConfigRemove(base);
        fs.rmSync(path.join(home, 'kimi'), { recursive: true, force: true });
      }
    }
  } catch (err) {
    return { ok: false, error: `技能移除失败: ${err?.message || err}` };
  }
  return { ok: true, removed };
}

export function skillDirEffectPresent(e, { home } = {}) {
  return skillInstalledAt(home, e.name, e.host);
}

/** A skill-steer plugin effect owns its host copy — never touch that one. */
function steerOwned(db, host, name) {
  if (!db) return false;
  return db.list().some((r) => r.enabled !== false
    && (r.effects || []).some((e) => e.type === 'skill-steer' && e.host === host
      && (e.skill || 'aimux-token-saver') === name));
}

export function installSkill({ home, name, host, db, registry }) {
  const src = path.join(skillLibDir(home), name);
  if (!isSkillDir(src)) return { ok: false, error: `技能库中没有: ${name}` };
  if (!SKILL_HOSTS.includes(host)) return { ok: false, error: `未知宿主: ${host}` };
  if (steerOwned(db, host, name)) {
    return { ok: false, error: `「${name}」在 ${host} 由 token-saver 插件的技能效果管理，无需手动安装` };
  }
  const dest = hostTargetDir(home, host, name);
  try {
    deploySkillDir(src, dest, name);
    if (host === 'zcode') removeLegacySharedSkill(home, name, { db, registry });
    if (host === 'kimi') {
      const r = kimiConfigAdd(kimiSkillsBase(home));
      if (!r.ok) return r;
    }
  } catch (err) {
    return { ok: false, error: `安装失败: ${err?.message || err}` };
  }
  const restart = { 'claude-code': '重启 Claude Code 后生效', cursor: '重启 Cursor 后生效', kimi: '重启 Kimi 后生效', zcode: '重启 Z Code 后生效', atlasbuddy: '新会话生效', trae: '重启 Trae 后生效' }[host];
  return { ok: true, name, host, note: restart };
}

export function uninstallSkill({ home, name, host, db, registry }) {
  if (!SKILL_HOSTS.includes(host)) return { ok: false, error: `未知宿主: ${host}` };
  if (steerOwned(db, host, name)) {
    return { ok: false, error: `「${name}」在 ${host} 由 token-saver 插件的技能效果管理，请在插件管理中卸载` };
  }
  const dest = hostTargetDir(home, host, name);
  try {
    fs.rmSync(dest, { recursive: true, force: true });
    if (host === 'zcode') removeLegacySharedSkill(home, name, { db, registry });
    if (host === 'kimi') {
      // Keep the extra_skill_dirs registration while the kimi base still
      // holds skills (the plugin skill-steer effect shares this base).
      const base = kimiSkillsBase(home);
      let rest = [];
      try { rest = fs.readdirSync(base).filter((f) => isSkillDir(path.join(base, f))); } catch { rest = []; }
      if (!rest.length) {
        kimiConfigRemove(base);
        fs.rmSync(path.join(home, 'kimi'), { recursive: true, force: true });
      }
    }
  } catch (err) {
    return { ok: false, error: `移除失败: ${err?.message || err}` };
  }
  return { ok: true, name, host };
}

/** Remove from the library; host copies are uninstalled first where possible. */
export function removeLibrarySkill({ home, name, db, registry }) {
  const src = path.join(skillLibDir(home), name);
  if (!isSkillDir(src)) return { ok: false, error: `技能库中没有: ${name}` };
  const skipped = [];
  for (const host of SKILL_HOSTS) {
    if (!skillInstalledAt(home, name, host)) continue;
    const r = uninstallSkill({ home, name, host, db, registry });
    if (!r.ok) skipped.push(`${host}: ${r.error}`);
  }
  if (skipped.length) return { ok: false, error: `部分宿主副本未能移除（${skipped.join('；')}），库目录未删除` };
  try { fs.rmSync(src, { recursive: true, force: true }); }
  catch (err) { return { ok: false, error: `删除库目录失败: ${err?.message || err}` }; }
  return { ok: true, name };
}
