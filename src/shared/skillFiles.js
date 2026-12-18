/**
 * Skill directory copy/deploy helpers shared by the library, project skills,
 * and host adapters (kept in shared/ so hosts never import back into client/).
 */

import fs from 'node:fs';
import path from 'node:path';
import { normalizeSkillFrontmatterName } from './skillFrontmatter.js';

const SKIP_DIRS = new Set(['.git', '.svn', '.hg', 'node_modules']);

/** Recursive skill copy; optional text transform applied to .md files only. */
export function copySkillTree(src, dst, { transform = null } = {}) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copySkillTree(s, d, { transform });
    else if (e.isFile()) {
      if (transform && /\.md$/i.test(e.name)) fs.writeFileSync(d, transform(fs.readFileSync(s, 'utf8')));
      else fs.copyFileSync(s, d);
    }
  }
}

/**
 * Deploy a skill into a host directory: copy + bake .md placeholders + pin the
 * root SKILL.md frontmatter `name:` to the skill's call id (directory name).
 */
export function deploySkillTree(src, dst, name, bakeFn = (t) => t) {
  copySkillTree(src, dst, { transform: bakeFn });
  const file = path.join(dst, 'SKILL.md');
  const raw = fs.readFileSync(file, 'utf8');
  const next = normalizeSkillFrontmatterName(raw, name);
  if (next !== raw) fs.writeFileSync(file, next);
}
