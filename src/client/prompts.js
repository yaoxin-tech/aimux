/**
 * Prompt library: one canonical markdown file per prompt in
 * $AIMUX_HOME/prompts/<name>.md (YAML-ish frontmatter + body), materialized
 * per host. Two kinds:
 *
 *   rule     persistent instruction text, injected into the host's rules file
 *            as a delimited block `<!-- aimux:prompt:<name> --> ... <!-- /aimux:prompt:<name> -->`:
 *              claude-code user    ~/.claude/CLAUDE.md
 *              claude-code project <proj>/CLAUDE.md
 *              kimi/generic project <proj>/AGENTS.md
 *            cursor project gets a standalone .cursor/rules/<name>.mdc instead.
 *   command  a slash command file:
 *              claude-code user    ~/.claude/commands/<name>.md
 *              claude-code project <proj>/.claude/commands/<name>.md
 *
 * Placements (what aimux wrote where) live in prompts-placements.json.
 * Marker blocks are bounded by our comments, so deploy = replace-in-place;
 * file-type targets are fully ours, and undeploy refuses if the file drifted.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { logEvent } from './log.js';

export function promptsDir(home) { return path.join(home, 'prompts'); }
function placementsFile(home) { return path.join(home, 'prompts-placements.json'); }

const RULE_TARGETS = [
  { host: 'claude-code', scope: 'user', label: 'Claude 用户', type: 'marker', file: () => path.join(os.homedir(), '.claude', 'CLAUDE.md') },
  { host: 'claude-code', scope: 'project', label: 'Claude 项目', type: 'marker', file: (proj) => path.join(proj, 'CLAUDE.md') },
  { host: 'cursor', scope: 'project', label: 'Cursor 项目', type: 'mdc', file: (proj, name) => path.join(proj, '.cursor', 'rules', `${name}.mdc`) },
  { host: 'kimi', scope: 'project', label: 'Kimi/通用 项目', type: 'marker', file: (proj) => path.join(proj, 'AGENTS.md') },
];
const COMMAND_TARGETS = [
  { host: 'claude-code', scope: 'user', label: 'Claude 用户', type: 'file', file: (proj, name) => path.join(os.homedir(), '.claude', 'commands', `${name}.md`) },
  { host: 'claude-code', scope: 'project', label: 'Claude 项目', type: 'file', file: (proj, name) => path.join(proj, '.claude', 'commands', `${name}.md`) },
];

/** Targets available for a prompt kind, with cell labels for the UI matrix. */
export function promptTargets(kind) { return kind === 'command' ? COMMAND_TARGETS : RULE_TARGETS; }

function readPlacements(home) {
  try {
    const d = JSON.parse(fs.readFileSync(placementsFile(home), 'utf8'));
    if (Array.isArray(d.placements)) return d.placements;
  } catch { /* fresh */ }
  return [];
}

function writePlacements(home, placements) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(placementsFile(home), `${JSON.stringify({ placements }, null, 2)}\n`);
}

const placementKey = (p) => `${p.name}@${p.host}@${p.scope}@${p.projectDir || ''}`;

function backup(file) {
  try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* nothing */ }
}

/* ---------- canonical store ---------- */

function serialize({ name, kind, description, body }) {
  const fm = ['---', `name: ${name}`, `kind: ${kind}`];
  if (description) fm.push(`description: ${description.replace(/\r?\n/g, ' ')}`);
  fm.push('---', '');
  return `${fm.join('\n')}${String(body || '').trim()}\n`;
}

function parse(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const get = (k) => m[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim() || '';
  const kind = get('kind') === 'command' ? 'command' : 'rule';
  return { name: get('name') || path.basename(file, '.md'), kind, description: get('description'), body: m[2].trim() };
}

export function listPrompts(home) {
  const dir = promptsDir(home);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')); } catch { return []; }
  const placements = readPlacements(home);
  const out = [];
  for (const f of files) {
    const p = parse(path.join(dir, f));
    if (!p) continue;
    out.push({ ...p, placements: placements.filter((pl) => pl.name === p.name) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export function savePrompt(home, { name, kind = 'rule', description = '', body = '' }) {
  name = String(name || '').trim();
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(name)) return { ok: false, error: 'name 需为字母数字/连字符' };
  if (kind !== 'rule' && kind !== 'command') return { ok: false, error: 'kind 需为 rule 或 command' };
  if (!String(body).trim()) return { ok: false, error: '内容不能为空' };
  fs.mkdirSync(promptsDir(home), { recursive: true });
  const file = path.join(promptsDir(home), `${name}.md`);
  const existed = fs.existsSync(file);
  fs.writeFileSync(file, serialize({ name, kind, description, body }));
  return { ok: true, name, overwritten: existed };
}

export function removePrompt(home, name) {
  const placements = readPlacements(home).filter((p) => p.name === name);
  if (placements.length) {
    return { ok: false, error: `仍部署在 ${placements.length} 端（${placements.map((p) => `${p.host}/${p.scope}`).join('、')}），请先逐端移除` };
  }
  try { fs.rmSync(path.join(promptsDir(home), `${name}.md`), { force: true }); } catch { /* ok */ }
  return { ok: true };
}

/* ---------- materialization ---------- */

const markerOpen = (name) => `<!-- aimux:prompt:${name} -->`;
const markerClose = (name) => `<!-- /aimux:prompt:${name} -->`;

/** What a file-type target's full content should be. */
function fileContent(target, prompt) {
  if (target.type === 'mdc') {
    return `---\ndescription: ${prompt.description || prompt.name}\nalwaysApply: true\n---\n\n${prompt.body}\n`;
  }
  return `${prompt.body}\n`;
}

/** Insert or replace our delimited block in a rules file. */
function applyMarker(file, name, body) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* new file */ }
  const open = markerOpen(name);
  const close = markerClose(name);
  const block = `${open}\n${body}\n${close}`;
  const re = new RegExp(`${open.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${close.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`);
  // Function replacement: prompt bodies may contain $-patterns ($&, $1…)
  // which String.replace would otherwise interpret.
  const next = re.test(text)
    ? text.replace(re, () => `${block}\n`)
    : `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
  if (next === text) return { changed: false };
  return { changed: true, next };
}

function removeMarker(file, name) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { changed: false }; }
  const open = markerOpen(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const close = markerClose(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\n?${open}[\\s\\S]*?${close}\\r?\\n?`);
  if (!re.test(text)) return { changed: false };
  return { changed: true, next: text.replace(re, '\n').replace(/\n{3,}/g, '\n\n') };
}

function loadPrompt(home, name) {
  try {
    const p = parse(path.join(promptsDir(home), `${name}.md`));
    if (p) return { prompt: p };
  } catch { /* fall through */ }
  return { error: `库中没有: ${name}` };
}

export function deployPrompt({ home, name, host, scope, projectDir = process.cwd() }) {
  const { prompt, error } = loadPrompt(home, name);
  if (error) return { ok: false, error };
  const target = promptTargets(prompt.kind).find((t) => t.host === host && t.scope === scope);
  if (!target) return { ok: false, error: `${prompt.kind} 不支持部署到 ${host}/${scope}` };
  const file = target.file(projectDir, name);

  if (target.type === 'marker') {
    const r = applyMarker(file, name, prompt.body);
    if (!r.changed) return { ok: true, unchanged: true };
    if (fs.existsSync(file)) backup(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, r.next);
  } else {
    const content = fileContent(target, prompt);
    let existing = null;
    try { existing = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
    if (existing === content) return { ok: true, unchanged: true };
    if (existing !== null) {
      // A file we never placed (no placement record) with different content is
      // someone's own work — never overwrite silently.
      const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
      if (!readPlacements(home).some((p) => placementKey(p) === key)) {
        return { ok: false, error: `${file} 已存在且内容不同，未覆盖——请先手动处理` };
      }
      backup(file);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const placements = readPlacements(home);
  const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
  if (!placements.some((p) => placementKey(p) === key)) {
    placements.push({ name, host, scope, projectDir: scope === 'project' ? projectDir : '', ts: new Date().toISOString() });
    writePlacements(home, placements);
  }
  logEvent(home, 'info', 'prompts', `deployed ${name} -> ${host}/${scope}`);
  return { ok: true };
}

export function undeployPrompt({ home, name, host, scope, projectDir = process.cwd() }) {
  const { prompt } = loadPrompt(home, name);
  const targets = prompt ? promptTargets(prompt.kind) : [...RULE_TARGETS, ...COMMAND_TARGETS];
  const target = targets.find((t) => t.host === host && t.scope === scope);
  if (!target) return { ok: false, error: `不支持的目标: ${host}/${scope}` };
  const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
  const placements = readPlacements(home);
  if (!placements.some((p) => placementKey(p) === key)) {
    return { ok: false, error: '该端部署不是 aimux 管理的（未登记），未改动' };
  }
  const file = target.file(projectDir, name);
  if (target.type === 'marker') {
    const r = removeMarker(file, name);
    if (r.changed) {
      backup(file);
      fs.writeFileSync(file, r.next);
    }
  } else if (fs.existsSync(file)) {
    if (prompt) {
      const existing = fs.readFileSync(file, 'utf8');
      if (existing !== fileContent(target, prompt)) {
        return { ok: false, error: `${file} 内容与库中定义不一致（可能被手改过），未动它` };
      }
    }
    fs.rmSync(file, { force: true });
  }
  writePlacements(home, placements.filter((p) => placementKey(p) !== key));
  logEvent(home, 'info', 'prompts', `undeployed ${name} from ${host}/${scope}`);
  return { ok: true };
}

/** Is the prompt currently materialized at (host, scope)? For UI cell state. */
export function promptPresent({ home, name, host, scope, projectDir = process.cwd() }) {
  return readPlacements(home).some((p) => p.name === name && p.host === host && p.scope === scope
    && (scope === 'user' || p.projectDir === projectDir));
}

/* ---------- prompt-lib effect（声明式插件的提示词安装：随包 .md → 库 → 部署到端） ---------- */

/** apply：入库（同名不同内容拒绝覆盖——那是别人的东西）→ 部署到 host/scope。 */
export function applyPromptLibEffect(e, { home, projectDir } = {}) {
  const cur = listPrompts(home).find((p) => p.name === e.name);
  if (cur && (cur.body !== e.body || cur.kind !== e.kind)) {
    return { ok: false, error: `提示词库已有同名「${e.name}」且内容不同，未覆盖——请改名或先处理库中条目` };
  }
  if (!cur) {
    const s = savePrompt(home, { name: e.name, kind: e.kind, description: e.description || '', body: e.body });
    if (!s.ok) return s;
  }
  return deployPrompt({ home, name: e.name, host: e.host, scope: e.scope || 'user', projectDir });
}

/** remove：只回退部署；库条目是用户的资产存储（与技能库同语义），卸载不动它。 */
export function removePromptLibEffect(e, { home, projectDir } = {}) {
  const u = undeployPrompt({ home, name: e.name, host: e.host, scope: e.scope || 'user', projectDir });
  if (!u.ok && !/未登记|不支持/.test(u.error || '')) return u;
  return { ok: true, removed: 1 };
}

export function promptLibEffectPresent(e, { home, projectDir } = {}) {
  return promptPresent({ home, name: e.name, host: e.host, scope: e.scope || 'user', projectDir });
}
