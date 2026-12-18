/**
 * Memory core: one canonical markdown file per project (<proj>/.aimux/memory.md)
 * rendered into each host's always-loaded file. Marker-block targets
 * (CLAUDE.md / AGENTS.md / GEMINI.md) get a delimited, replace-in-place block;
 * Cursor gets a standalone .mdc rule file. Rendered output is deterministic
 * (no timestamps), so drift detection is a plain string compare.
 *
 * The steering footer ships inside the block, i.e. inside the model's context
 * every session — it is what redirects the agent's memory WRITES back to the
 * canonical file instead of a host-private store.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { claudeProjectDir } from '../../../src/client/lib/projectNames.js';

export function memoryFile(projectDir) {
  return path.join(projectDir, '.aimux', 'memory.md');
}

const STEER = '本项目记忆由 aimux 统一维护：新增/修改记忆只改 .aimux/memory.md（或在 aimux 面板「记忆同步」页编辑），改完执行 `aimux run memory-sync deploy` 同步到各端；不要使用客户端私有的记忆位置（如自动记忆目录），避免各端不一致。';

/** Deploy targets: which file each host family loads every session. */
export const TARGETS = [
  { host: 'claude-code', label: 'Claude Code', type: 'marker', file: (p) => path.join(p, 'CLAUDE.md') },
  // Z Code loads project AGENTS.md (verified in its CLI runtime: candidate
  // list is ["AGENTS.md"]; CLAUDE.md appears only in onboarding migration
  // text). Kimi / Codex / OpenCode / AtlasBuddy follow the same AGENTS.md
  // standard, so one target file serves the whole family — the block content
  // is identical.
  { host: 'zcode', aliases: ['kimi', 'codex', 'opencode', 'atlasbuddy'], label: 'Z Code / Kimi / Codex / OpenCode / AtlasBuddy 等（AGENTS.md 标准）', type: 'marker', file: (p) => path.join(p, 'AGENTS.md') },
  { host: 'cursor', label: 'Cursor', type: 'mdc', file: (p) => path.join(p, '.cursor', 'rules', 'aimux-memory.mdc') },
  { host: 'gemini-cli', label: 'Gemini CLI', type: 'marker', file: (p) => path.join(p, 'GEMINI.md') },
  { host: 'trae', label: 'Trae', type: 'marker', file: (p) => path.join(p, '.trae', 'rules', 'project_rules.md') },
];

/** Resolve a deploy target by host key or alias (zcode/kimi → AGENTS.md). */
export function findTarget(host) {
  return TARGETS.find((x) => x.host === host || (x.aliases || []).includes(host)) || null;
}

/** All selectable host keys, aliases included (for CLI error messages). */
export function hostKeys() {
  return TARGETS.flatMap((x) => [x.host, ...(x.aliases || [])]);
}

const OPEN = '<!-- aimux:memory -->';
const CLOSE = '<!-- /aimux:memory -->';

/**
 * Progressive disclosure: canonical memory above this size deploys as a
 * topic index + pointer to .aimux/memory.md instead of the full text, so a
 * big memory stops taxing every session's context. A pure function of
 * content (fixed threshold), so drift detection and deploy always agree.
 */
export const INDEX_THRESHOLD_CHARS = 4000;

/** One-line hint for an index entry: first non-empty body line, capped. */
function firstLineHint(body) {
  const line = String(body || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}

/** The payload that actually lands in host files: full text, or topic index. */
export function renderForTarget(content) {
  const text = String(content || '').trim();
  if (text.length <= INDEX_THRESHOLD_CHARS) return text;
  const { preamble, sections } = parseSections(text);
  if (!sections.length) return text; // no ## topics to index — deploy as-is
  const lines = [
    `> 索引模式：项目记忆共 ${sections.length} 个主题 / ${text.length} 字符，完整内容在 .aimux/memory.md，请勿一次性全文读入。`,
  ];
  if (preamble) lines.push('', preamble.length > 200 ? `${preamble.slice(0, 200)}…` : preamble);
  for (const s of sections) {
    lines.push(`- **${s.title}**（${s.body.length} 字符）— ${firstLineHint(s.body) || '（无摘要）'}`);
  }
  lines.push('', '需要某个主题的全文时：Read 读取 .aimux/memory.md 中对应小节，或执行 `aimux run memory-sync read` 后自行定位。');
  return lines.join('\n');
}

/** Full delimited block for marker targets. */
export function renderBlock(content) {
  return `${OPEN}\n## 项目记忆\n\n${renderForTarget(content)}\n\n> ${STEER}\n${CLOSE}`;
}

/** Full file content for the Cursor .mdc target. */
export function renderMdc(content) {
  return `---\ndescription: 项目记忆（aimux 统一维护，各端一致）\nalwaysApply: true\n---\n\n${renderForTarget(content)}\n\n---\n\n${STEER}\n`;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Insert or replace the memory block in a rules file. */
function applyMarker(file, content) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { /* new file */ }
  const block = renderBlock(content);
  const re = new RegExp(`${escRe(OPEN)}[\\s\\S]*?${escRe(CLOSE)}\\r?\\n?`);
  // Function replacement: memory text may contain $-patterns ($&, $1…).
  const next = re.test(text)
    ? text.replace(re, () => `${block}\n`)
    : `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
  if (next === text) return { changed: false };
  return { changed: true, next };
}

function removeMarker(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { changed: false }; }
  const re = new RegExp(`\\n?${escRe(OPEN)}[\\s\\S]*?${escRe(CLOSE)}\\r?\\n?`);
  if (!re.test(text)) return { changed: false };
  return { changed: true, next: text.replace(re, '\n').replace(/\n{3,}/g, '\n\n') };
}

export function readCanonical(projectDir) {
  try {
    return { exists: true, content: fs.readFileSync(memoryFile(projectDir), 'utf8') };
  } catch {
    return { exists: false, content: '' };
  }
}

/* ---------- section model (## 主题) + harvest merge ---------- */

/** Split canonical content into a preamble plus ##-headed sections. */
export function parseSections(content) {
  const preamble = [];
  const sections = [];
  let cur = null;
  for (const line of String(content || '').split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      cur = { title: m[1], body: '' };
      sections.push(cur);
    } else if (cur) {
      cur.body += `${line}\n`;
    } else {
      preamble.push(line);
    }
  }
  for (const s of sections) s.body = s.body.trim();
  return { preamble: preamble.join('\n').trim(), sections };
}

/** Inverse of parseSections (preamble kept verbatim, sections normalized). */
export function serializeSections(preamble, sections) {
  const parts = [];
  if (preamble && preamble.trim()) parts.push(preamble.trim());
  for (const s of sections) {
    if (!String(s.title || '').trim()) continue;
    parts.push(`## ${s.title.trim()}\n\n${String(s.body || '').trim()}`);
  }
  return `${parts.join('\n\n')}\n`;
}

/**
 * Claude Code's per-project auto-memory store, under the shared
 * claudeProjectDir layout (see src/client/lib/projectNames.js).
 */
export function claudeMemoryDir(projectDir) {
  return path.join(claudeProjectDir(projectDir), 'memory');
}

/**
 * Z Code's per-project auto-memory store:
 * ~/.zcode/cli/memories/projects/<lowercase-basename>-<hash>/memory where
 * hash = sha256(lowercase absolute path, backslash separators).hex[:16]
 * (verified against a live install).
 */
export function zcodeMemoryDir(projectDir) {
  const abs = path.resolve(String(projectDir || '')).toLowerCase();
  const hash = crypto.createHash('sha256').update(abs).digest('hex').slice(0, 16);
  const base = path.basename(abs) || 'project';
  return path.join(os.homedir(), '.zcode', 'cli', 'memories', 'projects', `${base}-${hash}`, 'memory');
}

/** Every host-private auto-memory store this project might have. */
function privateStores(projectDir) {
  return [
    { origin: 'claude-auto', dir: claudeMemoryDir(projectDir) },
    { origin: 'zcode-auto', dir: zcodeMemoryDir(projectDir) },
  ];
}

/**
 * Read one host's auto-memory topic files as merge entries. Read-only by
 * design — the private store is a staging area, we never write back into it.
 * MEMORY.md is just an index of pointers, so it is skipped.
 */
function harvestStore(dir, origin) {
  const entries = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md'); } catch { return { dir, origin, entries }; }
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    const title = (fm && fm[1].match(/^name:\s*(.+)$/m)?.[1]?.trim()) || f.replace(/\.md$/, '');
    const body = (fm ? fm[2] : text).trim();
    if (body) entries.push({ title, body, origin, file: path.join(dir, f) });
  }
  return { dir, origin, entries };
}

/** Back-compat wrapper: Claude's store only. */
export function harvestClaude(projectDir) {
  return harvestStore(claudeMemoryDir(projectDir), 'claude-auto');
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Merge harvested entries into canonical content by topic heading:
 * new topic → appended as a section; same topic, content already contained →
 * skipped (idempotent re-harvest); same topic, different content → both sides
 * kept, the incoming copy lands under "## 待整理（冲突）" for a human to
 * resolve. Never silently rewrites an existing section.
 */
export function mergeEntries(content, entries) {
  const { preamble, sections } = parseSections(content);
  let merged = 0, conflicts = 0, skipped = 0;
  let changed = false;
  const allNorm = () => norm(serializeSections(preamble, sections));
  for (const e of entries || []) {
    if (!e || !String(e.body || '').trim()) { skipped++; continue; }
    const eNorm = norm(e.body);
    const existing = sections.find((s) => s.title === e.title);
    if (!existing) {
      sections.push({ title: e.title, body: e.body.trim() });
      merged++; changed = true;
      continue;
    }
    if (norm(existing.body).includes(eNorm)) { skipped++; continue; }
    // conflict: keep both; dedupe against anything already staged
    let bucket = sections.find((s) => s.title === '待整理（冲突）');
    if (!bucket) {
      bucket = { title: '待整理（冲突）', body: '' };
      sections.push(bucket);
    }
    const piece = `### ${e.title}（来自 ${e.origin || '私有库'}，与同主题不一致）\n\n${e.body.trim()}`;
    if (allNorm().includes(eNorm)) { skipped++; continue; }
    bucket.body = `${bucket.body.trim()}\n\n${piece}`.trim();
    conflicts++; changed = true;
  }
  return { content: changed ? serializeSections(preamble, sections) : content, changed, merged, conflicts, skipped };
}

/** Harvest every known private store for the project into the canonical file. */
export function harvestProject(projectDir) {
  const sources = privateStores(projectDir).map((s) => harvestStore(s.dir, s.origin));
  const entries = sources.flatMap((s) => s.entries);
  const { content } = readCanonical(projectDir);
  const r = mergeEntries(content, entries);
  if (r.changed) writeCanonical(projectDir, r.content);
  const byOrigin = {};
  for (const s of sources) byOrigin[s.origin] = s.entries.length;
  return { ok: true, total: entries.length, byOrigin, merged: r.merged, conflicts: r.conflicts, skipped: r.skipped, changed: r.changed };
}

/** Entries sitting in private stores that the canonical file does not contain. */
export function pendingHarvest(projectDir) {
  const sources = privateStores(projectDir).map((s) => harvestStore(s.dir, s.origin));
  const { content } = readCanonical(projectDir);
  const all = norm(content);
  let pending = 0;
  for (const s of sources) {
    for (const e of s.entries) if (!all.includes(norm(e.body))) pending++;
  }
  return pending;
}

/* ---------- adopt: hand-written content already living in target files ---------- */

/**
 * Content a target file carries OUTSIDE the aimux block (or a whole foreign
 * .mdc sitting at our path). '' means nothing to adopt; null = file missing.
 */
export function outsideContent(projectDir, target) {
  const file = target.file(projectDir);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  if (target.type === 'mdc') {
    return text.includes('aimux 统一维护') ? '' : text.trim();
  }
  const re = new RegExp(`${escRe(OPEN)}[\\s\\S]*?${escRe(CLOSE)}`);
  return text.replace(re, '').trim();
}

/**
 * Merge every target's outside-block content into the canonical file (one new
 * topic per source, conflict-safe via mergeEntries), then rewrite each adopted
 * file to a pure render so the canonical file becomes its single source from
 * then on. Every write is backed up first. Deliberately NOT part of the Stop
 * hook's auto-harvest: rewriting host files is a human's call.
 */
export function adoptTargets(projectDir) {
  const adopted = [];
  const entries = [];
  for (const t of TARGETS) {
    const outside = outsideContent(projectDir, t);
    if (!outside) continue;
    adopted.push(t);
    entries.push({ title: `既有内容（${path.basename(t.file(projectDir))}）`, body: outside, origin: path.basename(t.file(projectDir)) });
  }
  if (!adopted.length) return { ok: true, adopted: [], merged: 0, conflicts: 0, skipped: 0, changed: false };
  const { content } = readCanonical(projectDir);
  const r = mergeEntries(content, entries);
  const finalContent = r.changed ? r.content : content;
  if (r.changed) writeCanonical(projectDir, finalContent);
  for (const t of adopted) {
    const file = t.file(projectDir);
    backup(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, t.type === 'marker' ? `${renderBlock(finalContent)}\n` : renderMdc(finalContent));
  }
  return { ok: true, adopted: adopted.map((t) => t.label), merged: r.merged, conflicts: r.conflicts, skipped: r.skipped, changed: true };
}

export function writeCanonical(projectDir, content) {
  const file = memoryFile(projectDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backup(file);
  const text = `${String(content || '').trim()}\n`;
  fs.writeFileSync(file, text);
  return { ok: true, file, bytes: Buffer.byteLength(text) };
}

/** Topic count (## sections) for the dashboard tiles. */
export function topicCount(content) {
  return (String(content || '').match(/^##\s/gm) || []).length;
}

function backup(file) {
  try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* nothing to back up */ }
}

/** Per-target sync state against the current canonical content. */
export function targetStatus(projectDir, target, content) {
  const file = target.file(projectDir);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { state: 'none', file, adoptable: false }; }
  if (target.type === 'mdc') {
    const foreign = !text.includes('aimux 统一维护');
    return { state: !foreign && text === renderMdc(content) ? 'synced' : 'drift', file, adoptable: foreign && Boolean(text.trim()) };
  }
  const re = new RegExp(`${escRe(OPEN)}[\\s\\S]*?${escRe(CLOSE)}`);
  const m = text.match(re);
  // Hand-written content outside the block is adoptable even when no block exists yet.
  const adoptable = Boolean(text.replace(re, '').trim());
  if (!m) return { state: 'none', file, adoptable };
  return { state: m[0] === renderBlock(content) ? 'synced' : 'drift', file, adoptable };
}

export function statusAll(projectDir) {
  const { exists, content } = readCanonical(projectDir);
  return {
    exists,
    content,
    topics: topicCount(content),
    targets: TARGETS.map((t) => ({ host: t.host, label: t.label, ...targetStatus(projectDir, t, content) })),
  };
}

/** Deploy the canonical memory to one target (backup before any write). */
export function deployTarget(projectDir, target, content) {
  const file = target.file(projectDir);
  if (target.type === 'marker') {
    const r = applyMarker(file, content);
    if (!r.changed) return { ok: true, unchanged: true, file };
    if (fs.existsSync(file)) backup(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, r.next);
    return { ok: true, file };
  }
  const next = renderMdc(content);
  let cur = null;
  try { cur = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (cur === next) return { ok: true, unchanged: true, file };
  if (cur !== null && !cur.includes('aimux 统一维护')) {
    return { ok: false, error: `${file} 已存在且不是 aimux 生成的记忆文件，未覆盖——请先手动处理`, file };
  }
  if (cur !== null) backup(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  return { ok: true, file };
}

/** Remove our footprint from one target (never touches hand-written content). */
export function undeployTarget(projectDir, target) {
  const file = target.file(projectDir);
  if (target.type === 'marker') {
    const r = removeMarker(file);
    if (!r.changed) return { ok: true, unchanged: true, file };
    backup(file);
    fs.writeFileSync(file, r.next);
    return { ok: true, file };
  }
  let cur = null;
  try { cur = fs.readFileSync(file, 'utf8'); } catch { return { ok: true, unchanged: true, file }; }
  if (!cur.includes('aimux 统一维护')) {
    return { ok: false, error: `${file} 不是 aimux 生成的记忆文件，未动它`, file };
  }
  backup(file);
  fs.rmSync(file, { force: true });
  return { ok: true, file };
}
