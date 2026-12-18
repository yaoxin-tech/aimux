import type { SkillFormFields } from '@/api/types';

export const SKILL_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const EMPTY_SKILL_FORM: SkillFormFields = {
  title: '',
  description: '',
  when: '',
  steps: '',
  notes: '',
  example: '',
};

export function validateSkillId(raw: string): string {
  const name = String(raw || '').trim();
  if (!name) return '请输入技能调用 ID';
  if (!SKILL_ID_RE.test(name)) {
    return '调用 ID 需为小写 kebab-case：仅含小写字母、数字与单个连字符，且不能以连字符开头或结尾（如 pdf-tools）';
  }
  return '';
}

/** Derive a kebab-case id from an ASCII-ish title (returns '' when nothing usable). */
export function slugifySkillId(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

/** Client-side mirror of scaffold.generateSkill so mode switches are lossless. */
export function generateSkillMarkdown(rawName: string, form: SkillFormFields): string {
  const name = String(rawName || '').trim().toLowerCase();
  const ttl = String(form.title || '').replace(/\s+/g, ' ').trim();
  const desc = String(form.description || '').replace(/\s+/g, ' ').trim()
    || (ttl ? `${ttl}——一句话说明何时使用（Agent 据此判断是否加载，务必写清触发场景）` : '一句话说明何时使用该技能（Agent 据此判断是否加载，务必写清触发场景）');
  const bullets = (s: string, ph: string) => {
    const l = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
    return l.length ? l.map((x) => `- ${x.replace(/^[-*]\s+/, '')}`).join('\n') : ph;
  };
  const numbered = (s: string, ph: string) => {
    const l = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
    return l.length ? l.map((x, i) => `${i + 1}. ${x.replace(/^\d+[.、]\s*/, '')}`).join('\n') : ph;
  };
  return `---
name: ${name}
description: ${desc}
---

# ${ttl || name}

## 何时使用
${bullets(form.when, '- 例：当用户要求 …… 时（写清触发条件，越具体越好）')}

## 执行步骤
${numbered(form.steps, '1. …')}

## 注意事项
${bullets(form.notes, '- …（边界情况、禁止事项、失败时怎么办）')}

## 示例
${String(form.example || '').trim() || '输入：…\n预期行为：…'}
`;
}

function unquoteYamlScalar(raw: string): string {
  const v = String(raw || '').trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v.replace(/\s+#.*$/, '').trim();
}

export type SkillMarkdownParseResult =
  | {
      ok: true;
      frontmatterName: string;
      form: SkillFormFields;
      pure: boolean;
      extraSections: string[];
      hasCustomPreamble: boolean;
    }
  | { ok: false; error: string };

/**
 * Parse SKILL.md (frontmatter + standard sections) back into form fields.
 * Returns ok:false on malformed YAML/frontmatter so callers can block a mode
 * switch instead of silently wiping the user's source text.
 */
export function parseSkillMarkdown(rawContent: string, fallbackName = ''): SkillMarkdownParseResult {
  const src = String(rawContent || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return { ok: false, error: 'SKILL.md 内容为空，无法解析为表单' };

  const lines = src.split('\n');
  let bodyStart = 0;
  let frontmatterName = String(fallbackName || '').trim();
  let description = '';

  if (lines[0].trim() === '---') {
    let end = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].trim() === '---') { end = i; break; }
    }
    if (end === -1) {
      return { ok: false, error: 'frontmatter 未闭合：缺少结束的 --- 分隔行，请先在源码中补全' };
    }
    bodyStart = end + 1;
    for (let i = 1; i < end; i += 1) {
      const line = lines[i];
      if (!line.trim() || line.trimStart().startsWith('#')) continue;
      if (line.includes('\t')) {
        return { ok: false, error: `frontmatter 第 ${i + 1} 行包含 Tab 字符，YAML 仅允许空格缩进` };
      }
      const kv = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/);
      if (kv) {
        const key = kv[1];
        const rawVal = kv[2] || '';
        if (rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-') {
          const buf: string[] = [];
          while (i + 1 < end && /^\s+\S/.test(lines[i + 1])) {
            i += 1;
            buf.push(lines[i].trim());
          }
          if (key === 'name') frontmatterName = buf.join(' ').trim();
          if (key === 'description') description = buf.join(rawVal.startsWith('|') ? '\n' : ' ').trim();
        } else {
          if ((rawVal.startsWith('"') && !rawVal.endsWith('"')) || (rawVal.startsWith("'") && !rawVal.endsWith("'"))) {
            return { ok: false, error: `frontmatter 第 ${i + 1} 行（${key}）的引号未闭合` };
          }
          const val = unquoteYamlScalar(rawVal);
          if (key === 'name') frontmatterName = val;
          if (key === 'description') description = val.replace(/\s*\n\s*/g, ' ');
        }
        continue;
      }
      if (/^\s+\S/.test(line)) continue;
      return { ok: false, error: `frontmatter 第 ${i + 1} 行无法解析（应为 key: value）：${line.slice(0, 40)}` };
    }
  }

  const body = lines.slice(bodyStart).join('\n');
  const form: SkillFormFields = { title: '', description, when: '', steps: '', notes: '', example: '' };
  const extraSections: string[] = [];
  let hasCustomPreamble = false;
  let currentSection = '';
  let seenH1 = false;
  const sectionBuf: Record<string, string[]> = {};

  for (const line of body.split('\n')) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      currentSection = h2[1];
      if (!sectionBuf[currentSection]) sectionBuf[currentSection] = [];
      continue;
    }
    const h1 = line.match(/^#\s+(.+?)\s*$/);
    if (h1 && !currentSection) {
      form.title = h1[1].trim();
      seenH1 = true;
      continue;
    }
    if (currentSection) {
      sectionBuf[currentSection].push(line);
    } else if (seenH1 && line.trim()) {
      hasCustomPreamble = true;
    }
  }

  const unbullets = (s: string) => s.split('\n').map((x) => x.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean).join('\n');
  const unnumber = (s: string) => s.split('\n').map((x) => x.replace(/^\s*\d+[.、]\s*/, '').trim()).filter(Boolean).join('\n');
  const KNOWN = new Set(['何时使用', '执行步骤', '注意事项', '示例']);
  for (const [title, buf] of Object.entries(sectionBuf)) {
    const text = buf.join('\n').trim();
    if (title === '何时使用') form.when = unbullets(text);
    else if (title === '执行步骤') form.steps = unnumber(text);
    else if (title === '注意事项') form.notes = unbullets(text);
    else if (title === '示例') form.example = text;
    else if (!KNOWN.has(title)) extraSections.push(title);
  }

  const effectiveName = (frontmatterName || fallbackName || 'skill').trim().toLowerCase();
  const regenerated = generateSkillMarkdown(effectiveName, form);
  const pure = extraSections.length === 0 && !hasCustomPreamble && regenerated.trimEnd() === src.trimEnd();

  return { ok: true, frontmatterName, form, pure, extraSections, hasCustomPreamble };
}

/** Pin frontmatter `name:` to the skill id without touching the rest of the file. */
export function syncFrontmatterName(rawContent: string, name: string): string {
  const src = String(rawContent || '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].trim() === '---') {
        lines.splice(i, 0, `name: ${name}`);
        return lines.join('\n');
      }
      if (/^name\s*:/.test(lines[i])) {
        lines[i] = `name: ${name}`;
        return lines.join('\n');
      }
    }
  }
  return `---\nname: ${name}\n---\n\n${src.replace(/^\s+/, '')}`;
}

export function readFrontmatterName(rawContent: string): { hasFrontmatter: boolean; name: string } {
  const src = String(rawContent || '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  if (lines[0]?.trim() !== '---') return { hasFrontmatter: false, name: '' };
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') break;
    const m = lines[i].match(/^name\s*:\s*(.*)$/);
    if (m) return { hasFrontmatter: true, name: unquoteYamlScalar(m[1]) };
  }
  return { hasFrontmatter: true, name: '' };
}
