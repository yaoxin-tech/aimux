import fs from 'node:fs';
import path from 'node:path';
import { canonKey, readIgnores, readPskProjects, resolveRoot } from '../projects.js';
import { disambiguateNames } from '../lib/projectNames.js';
import { statusProjectSkills } from '../projectSkills.js';

const COMMAND_LEVEL = new Set(['token-saver']);
const looksLikePath = (v) => typeof v === 'string' && (v.includes('/') || v.includes('\\')) && v.length > 2;

/**
 * Read-only project list for project skills. Merges manual/history entries and
 * session/record project roots under one identity + ignore policy, without
 * depending on the memory-sync plugin being installed.
 */
export async function buildProjectSkillProjects({ store, projectDir }) {
  const ignored = readIgnores(store.home);
  const byKey = new Map();
  const add = (rawDir, source) => {
    if (!looksLikePath(rawDir)) return;
    const root = resolveRoot(rawDir) || (source === '技能/手动' && fs.existsSync(rawDir) ? path.resolve(rawDir) : null);
    if (!root || ignored.has(canonKey(root))) return;
    const key = canonKey(root);
    if (!byKey.has(key)) byKey.set(key, { dir: root, sources: [] });
    const item = byKey.get(key);
    if (!item.sources.includes(source)) item.sources.push(source);
  };

  if (projectDir) add(projectDir, '启动目录');
  for (const dir of readPskProjects(store.home)) {
    if (fs.existsSync(dir)) add(dir, '技能/手动');
  }
  const records = await store.readAll();
  for (const record of records) {
    if (COMMAND_LEVEL.has(record?.plugin)) continue;
    add(record?.cwd, '会话/记录');
    add(record?.project, '会话/记录');
    add(record?.dir, '会话/记录');
  }

  const items = [...byKey.values()].sort((a, b) => a.dir.length - b.dir.length || a.dir.localeCompare(b.dir));
  const labels = disambiguateNames(items.map((item) => item.dir));
  return {
    ok: true,
    current: projectDir || process.cwd(),
    projects: items.map((item) => ({
      dir: item.dir,
      label: labels.get(item.dir) || item.dir,
      sources: item.sources,
      isChild: items.some((other) => other.dir !== item.dir && canonKey(item.dir).startsWith(`${canonKey(other.dir)}/`)),
    })),
  };
}

/** Pure read-only status of one project's canonical skills and host copies. */
export function buildProjectSkillStatus({ project }) {
  const root = path.resolve(String(project || process.cwd()));
  return { ok: true, ...statusProjectSkills(root) };
}
