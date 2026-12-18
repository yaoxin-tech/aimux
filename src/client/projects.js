/**
 * 项目身份与清单治理（memory-sync 与 pskills 共用）：
 *
 * 身份 = 项目根：候选目录（会话 cwd / 记录字段 / 手动输入）向上解析最近的
 * .git / .aimux 标记，根目录即项目；realpath 归一（大小写/斜杠/junction
 * 差异同一身份）。解析不到标记的候选不进自动清单——会话路过的杂散目录
 * （某层 src、已摘标记的旧目录）就此出局。手动加载的目录不受标记限制
 * （用户明确确认过）。
 *
 * 忽略清单 $AIMUX_HOME/project-ignores.json：用户「移除」的条目不再被任何
 * 自动来源复活；手动清单（pskills-projects.json）条目直接删记录。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aimuxHome } from './config.js';

const ROOT_MARKERS = ['.git', '.aimux'];
const PSK_PROJECTS_CAP = 30;

/** 永不作为项目根的目录：用户主目录（~/.aimux 是 AIMUX_HOME 不是项目标记）、AIMUX_HOME 自身。 */
function neverRoot(dir) {
  try {
    if (canonKey(dir) === canonKey(os.homedir())) return true;
    if (canonKey(dir) === canonKey(aimuxHome())) return true;
  } catch { /* 保守不误伤 */ }
  return false;
}

/** 身份键：realpath（存在时）+ 正斜杠 + 去尾斜杠 + 小写。 */
export function canonKey(dir) {
  let p = path.resolve(String(dir || ''));
  try { p = fs.realpathSync(p); } catch { /* 不存在也给出稳定键 */ }
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/**
 * 向上解析项目根：最近的含 .git/.aimux 的祖先（含自身）。目录不存在或一路
 * 到文件系统根都没有标记 → null（不进自动清单）。
 */
export function resolveRoot(dir) {
  let cur;
  try { cur = fs.realpathSync(path.resolve(String(dir || ''))); } catch { return null; }
  for (;;) {
    if (neverRoot(cur)) return null; // 到主目录还没根 = 没有根（~/.aimux 不是项目标记）
    for (const m of ROOT_MARKERS) {
      try { if (fs.existsSync(path.join(cur, m))) return cur; } catch { /* 继续 */ }
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** 展示名：末两级目录（14.skills/1.sourceCode 风格）。 */
export function projectLabel(dir) {
  return String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).slice(-2).join('/') || String(dir);
}

/* ---------- 忽略清单 ---------- */
const ignoresFile = (home) => path.join(home, 'project-ignores.json');

export function readIgnores(home) {
  try {
    const j = JSON.parse(fs.readFileSync(ignoresFile(home), 'utf8'));
    return new Set((Array.isArray(j?.ignores) ? j.ignores : []).map((d) => canonKey(d)));
  } catch { return new Set(); }
}

/** 忽略一个目录（按身份键）。返回更新后的键集合。 */
export function addIgnore(home, dir) {
  const set = readIgnores(home);
  set.add(canonKey(dir));
  try {
    fs.writeFileSync(ignoresFile(home), JSON.stringify({ ignores: [...set] }, null, 2));
  } catch { /* best-effort */ }
  return set;
}

/* ---------- 手动/历史项目清单（pskills） ---------- */
const pskFile = (home) => path.join(home, 'pskills-projects.json');

export function readPskProjects(home) {
  try {
    const j = JSON.parse(fs.readFileSync(pskFile(home), 'utf8'));
    return Array.isArray(j?.projects) ? j.projects.filter((d) => typeof d === 'string' && d.trim()) : [];
  } catch { return []; }
}

function writePskProjects(home, dirs) {
  try { fs.writeFileSync(pskFile(home), JSON.stringify({ projects: dirs }, null, 2)); } catch { /* best-effort */ }
}

/**
 * 记录一个用过的项目（最近使用在前，按身份键去重，上限 30）。
 * 能解析出项目根就记根（会话深处目录归并到根）；解析不出（无标记）但目录
 * 存在也记——这是用户手动加载的确认目录。不存在的目录不记。
 */
export function touchPskProject(home, dir) {
  if (!dir) return;
  let target = null;
  try {
    const root = resolveRoot(dir);
    target = root || (fs.existsSync(dir) ? path.resolve(String(dir)) : null);
  } catch { target = null; }
  if (!target) return;
  const key = canonKey(target);
  const rest = readPskProjects(home).filter((d) => canonKey(d) !== key);
  rest.unshift(target);
  writePskProjects(home, rest.slice(0, PSK_PROJECTS_CAP));
}

/** 从手动清单移除（用户「移除」手动条目时调用；忽略清单由 addIgnore 管）。 */
export function removePskProject(home, dir) {
  const key = canonKey(dir);
  writePskProjects(home, readPskProjects(home).filter((d) => canonKey(d) !== key));
}
