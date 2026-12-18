/**
 * SKILL.md frontmatter helpers (pure string transforms, zero deps).
 *
 * Hosts index skills by the frontmatter `name` field — NOT the directory name
 * (Z Code: `name` / `<plugin>:<name>`; Claude Code: rejects non-kebab `name`).
 * Authors often write a Chinese display title in `name:` (e.g. `name: 动态内容生成`),
 * which makes `/dynamic-content-generation` / `$dynamic-content-generation`
 * miss. The canonical call id is the kebab-case directory name; display titles
 * belong in the body H1 (`# 动态内容生成`).
 */

export const KEBAB_SKILL_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Rewrite (or insert) the top-level `name:` inside the leading `---` block to
 * `id`. Preserves BOM, CRLF/LF line endings, and all other frontmatter keys.
 * Text without a leading frontmatter block is returned unchanged.
 */
export function normalizeSkillFrontmatterName(text, id) {
  const src = String(text ?? '');
  const skillId = String(id || '').trim();
  if (!skillId) return src;
  const hasBom = src.charCodeAt(0) === 0xfeff;
  const body = hasBom ? src.slice(1) : src;
  const m = body.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/);
  if (!m) return src;
  const nl = m[0].includes('\r\n') ? '\r\n' : '\n';
  const lines = m[1].split(/\r?\n/);
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^name\s*:/.test(lines[i])) {
      if (!found) {
        lines[i] = `name: ${skillId}`;
        found = true;
      } else {
        lines.splice(i, 1);
        i--;
      }
    }
  }
  if (!found) lines.unshift(`name: ${skillId}`);
  const rest = body.slice(m[0].length);
  return `${hasBom ? '﻿' : ''}---${nl}${lines.join(nl)}${nl}---${rest}`;
}
