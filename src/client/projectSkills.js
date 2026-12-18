/**
 * Project skills（by 项目技能）：真身在 <proj>/.aimux/skills/<name>/，
 * 一键镜像到各端的项目级技能目录，端侧改动可拉回，端侧新增可回收——
 * 多宿主对同一项目看到同一套技能。
 *
 * 落点：claude-code 的 .claude/skills 与 zcode 的 .zcode/skills 是确定的项目级机制；
 * cursor/trae 按 CC 派生惯例（.cursor/skills、.trae/skills），verified=false
 * 标注待实测。无项目级机制的端（kimi 等）不走这里——用共通库的全局逐端安装。
 *
 * 部署副本带 .aimux-managed 标记：aimux 只覆盖/删除自己部署的副本；端侧
 * 手写的同名目录（无标记且内容不同）算 foreign，不碰、提示先回收。
 * 与共通库互转：promote（项目→库）/ bring（库→项目副本）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { copySkillDir, deploySkillDir, bakePlaceholders, unbakePlaceholders, skillLibDir } from './skills.js';
import { readSkillMeta } from './foreign.js';
import { normalizeSkillFrontmatterName } from '../shared/skillFrontmatter.js';

export const MARKER = '.aimux-managed';

export const PROJ_TARGETS = [
  { host: 'claude-code', label: 'Claude Code', verified: true, dir: (p) => path.join(p, '.claude', 'skills') },
  { host: 'zcode', label: 'Z Code', verified: true, dir: (p) => path.join(p, '.zcode', 'skills') },
  { host: 'cursor', label: 'Cursor', verified: false, dir: (p) => path.join(p, '.cursor', 'skills') },
  { host: 'trae', label: 'Trae', verified: false, dir: (p) => path.join(p, '.trae', 'skills') },
];
export const findProjTarget = (host) => PROJ_TARGETS.find((t) => t.host === host) || null;

export function projSkillsDir(projectDir) { return path.join(projectDir, '.aimux', 'skills'); }

const SKIP_DIRS = new Set(['.git', '.svn', '.hg', 'node_modules']);
const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;
export const validName = (n) => NAME_RE.test(String(n || '').trim());

function isSkillDir(dir) { return fs.existsSync(path.join(dir, 'SKILL.md')); }

/** rel-path -> content map（marker 排除；bake 时同时烘焙占位符并把根 SKILL.md 的 name 对齐目录名）。 */
function fileMap(dir, { bake = false, name = path.basename(dir) } = {}) {
  const out = new Map();
  const walk = (d, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === MARKER) continue;
      const rel2 = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(d, e.name), rel2); continue; }
      if (!e.isFile()) continue;
      let text = null;
      try { text = fs.readFileSync(path.join(d, e.name), 'utf8'); } catch { continue; }
      if (bake && /\.md$/i.test(e.name)) {
        text = bakePlaceholders(text);
        if (rel2 === 'SKILL.md') text = normalizeSkillFrontmatterName(text, name);
      }
      out.set(rel2, text);
    }
  };
  walk(dir, '');
  return out;
}

function mapsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/** Canonical skills of the project. */
export function listCanonical(projectDir) {
  const base = projSkillsDir(projectDir);
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isDirectory() && isSkillDir(path.join(base, e.name)))
    .map((e) => {
      const dir = path.join(base, e.name);
      const meta = readSkillMeta(dir);
      let title = meta.name && meta.name !== e.name ? meta.name : '';
      if (!title) {
        try { title = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').replace(/^﻿/, '').match(/^#\s+(.+?)\s*$/m)?.[1]?.trim() || ''; } catch { /* unreadable */ }
      }
      return { name: e.name, title: title || e.name, description: meta.description || '', dir };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One skill at one target: synced | drift | none | foreign（端侧手写同名）。 */
export function targetSkillState(projectDir, target, name, canonMap = null) {
  const dir = path.join(target.dir(projectDir), name);
  if (!isSkillDir(dir)) return { state: 'none', dir };
  const managed = fs.existsSync(path.join(dir, MARKER));
  const canon = canonMap ?? fileMap(path.join(projSkillsDir(projectDir), name), { bake: true, name });
  if (mapsEqual(canon, fileMap(dir))) return { state: 'synced', dir };
  return { state: managed ? 'drift' : 'foreign', dir };
}

/** Full status for the dashboard block（含每个技能的 SKILL.md 原文，供在线编辑）。 */
export function statusProjectSkills(projectDir) {
  const skills = listCanonical(projectDir).map((s) => {
    const canonMap = fileMap(s.dir, { bake: true, name: s.name });
    let content = '';
    try { content = fs.readFileSync(path.join(s.dir, 'SKILL.md'), 'utf8'); } catch { /* unreadable */ }
    const targets = {};
    for (const t of PROJ_TARGETS) targets[t.host] = targetSkillState(projectDir, t, s.name, canonMap).state;
    return { name: s.name, title: s.title, description: s.description, content, targets };
  });
  const canonNames = new Set(skills.map((s) => s.name));
  const hostOnly = [];
  for (const t of PROJ_TARGETS) {
    const base = t.dir(projectDir);
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || canonNames.has(e.name) || !isSkillDir(path.join(base, e.name))) continue;
      const meta = readSkillMeta(path.join(base, e.name));
      hostOnly.push({ host: t.host, label: t.label, name: e.name, description: meta.description || '' });
    }
  }
  return {
    project: projectDir,
    targets: PROJ_TARGETS.map((t) => ({ host: t.host, label: t.label, verified: t.verified })),
    skills,
    hostOnly,
  };
}

/**
 * Mirror the canonical set to one target (or all): overwrite only managed
 * copies; remove managed copies whose canonical skill is gone; never touch
 * foreign dirs. Backup-free because copies are regenerable from canonical.
 */
export function deployProjectSkills(projectDir, { host = null } = {}) {
  const targets = host ? [findProjTarget(host)].filter(Boolean) : PROJ_TARGETS;
  if (!targets.length) return { ok: false, error: `未知宿主: ${host}` };
  const canonical = listCanonical(projectDir);
  const canonNames = new Set(canonical.map((s) => s.name));
  const results = [];
  for (const t of targets) {
    const base = t.dir(projectDir);
    for (const s of canonical) {
      const dest = path.join(base, s.name);
      const st = targetSkillState(projectDir, t, s.name);
      if (st.state === 'synced') { results.push({ host: t.host, name: s.name, ok: true, unchanged: true }); continue; }
      if (st.state === 'foreign') {
        results.push({ host: t.host, name: s.name, ok: false, error: '端侧存在非 aimux 管理的同名技能——先「回收」或手动处理' });
        continue;
      }
      try {
        fs.rmSync(dest, { recursive: true, force: true });
        deploySkillDir(s.dir, dest, s.name);
        fs.writeFileSync(path.join(dest, MARKER), 'aimux 项目技能同步副本，勿手改（手改会在面板显示漂移，可用「拉回」收进项目）\n');
        results.push({ host: t.host, name: s.name, ok: true });
      } catch (err) {
        results.push({ host: t.host, name: s.name, ok: false, error: err?.message || String(err) });
      }
    }
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { entries = []; }
    for (const e of entries) {
      if (!e.isDirectory() || canonNames.has(e.name)) continue;
      const dir = path.join(base, e.name);
      if (!fs.existsSync(path.join(dir, MARKER))) continue;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        results.push({ host: t.host, name: e.name, ok: true, removed: true });
      } catch { /* best-effort */ }
    }
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed };
}

/** Pull one skill from a target back into canonical（端侧改动/新增 → 项目真身；反烘焙占位符）。 */
export function pullProjectSkill(projectDir, host, name) {
  const t = findProjTarget(host);
  if (!t) return { ok: false, error: `未知宿主: ${host}` };
  if (!validName(name)) {
    return { ok: false, error: `「${name}」不是合法调用 id（宿主只认小写字母数字连字符）——先在端侧把目录改成 kebab-case（如 wx-page-refactor）再回收；中文名保留在描述里即可` };
  }
  const src = path.join(t.dir(projectDir), name);
  if (!isSkillDir(src)) return { ok: false, error: `端侧没有该技能: ${name}` };
  const dest = path.join(projSkillsDir(projectDir), name);
  try {
    if (isSkillDir(dest)) {
      fs.cpSync(dest, `${dest}.aimux-bak-${Date.now()}`, { recursive: true });
      fs.rmSync(dest, { recursive: true, force: true });
    }
    copySkillDir(src, dest);
    try { fs.rmSync(path.join(dest, MARKER), { force: true }); } catch { /* */ }
    // 部署副本里的 .md 已被烘焙（占位符替换成了本机路径）——拉回时反烘焙，
    // 保持 canonical 与机器无关。
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); continue; }
        if (e.isFile() && /\.md$/i.test(e.name)) fs.writeFileSync(p, unbakePlaceholders(fs.readFileSync(p, 'utf8')));
      }
    };
    walk(dest);
    // 回收即纳入管理：端侧副本内容与 canonical 一致，打上 managed 标记——
    // 之后 canonical 删除时，部署的镜像清理才能带走这个副本。
    try {
      fs.writeFileSync(path.join(src, MARKER), 'aimux 项目技能同步副本，勿手改（手改会在面板显示漂移，可用「拉回」收进项目）\n');
    } catch { /* 标记写不进不致命 */ }
    return { ok: true, name, host: t.host };
  } catch (err) {
    return { ok: false, error: `拉回失败: ${err?.message || err}` };
  }
}

/** Create or update a canonical skill's SKILL.md（备份后写）。 */
export function saveProjectSkill(projectDir, name, content) {
  name = String(name || '').trim().toLowerCase();
  if (!validName(name)) return { ok: false, error: '名称是技能的调用 id（会话里 /名称 调用），宿主只支持小写字母数字连字符（如 pdf-tools）；中文名请写进描述与正文标题' };
  if (!String(content || '').trim()) return { ok: false, error: '内容不能为空' };
  const dir = path.join(projSkillsDir(projectDir), name);
  const file = path.join(dir, 'SKILL.md');
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
    fs.writeFileSync(file, normalizeSkillFrontmatterName(String(content), name));
    return { ok: true, name };
  } catch (err) {
    return { ok: false, error: `保存失败: ${err?.message || err}` };
  }
}

/** Remove a canonical skill（部署副本随下次部署的镜像清理移除；返回提示）。 */
export function removeProjectSkill(projectDir, name) {
  if (!validName(name)) return { ok: false, error: '非法技能名' };
  const dir = path.join(projSkillsDir(projectDir), name);
  if (!isSkillDir(dir)) return { ok: false, error: `项目里没有该技能: ${name}` };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true, name, note: '已删除项目真身；各端部署副本将在下次「全部部署」时清理' };
  } catch (err) {
    return { ok: false, error: `删除失败: ${err?.message || err}` };
  }
}

/** 项目 → 共通库（提升到全局，所有项目可用）。 */
export function promoteProjectSkill(home, projectDir, name) {
  const src = path.join(projSkillsDir(projectDir), name);
  if (!isSkillDir(src)) return { ok: false, error: `项目里没有该技能: ${name}` };
  const dest = path.join(skillLibDir(home), name);
  if (fs.existsSync(dest)) return { ok: false, error: `共通库已有同名技能「${name}」——先改名或删除库里的再提升` };
  try {
    copySkillDir(src, dest);
    return { ok: true, name };
  } catch (err) {
    return { ok: false, error: `提升失败: ${err?.message || err}` };
  }
}

/** 共通库 → 项目（带入副本，之后按项目定制，与库互不影响）。 */
export function bringLibrarySkill(home, projectDir, name) {
  const src = path.join(skillLibDir(home), name);
  if (!isSkillDir(src)) return { ok: false, error: `共通库里没有: ${name}` };
  const dest = path.join(projSkillsDir(projectDir), name);
  if (fs.existsSync(dest)) return { ok: false, error: `项目里已有同名技能「${name}」` };
  try {
    copySkillDir(src, dest);
    return { ok: true, name };
  } catch (err) {
    return { ok: false, error: `带入失败: ${err?.message || err}` };
  }
}
