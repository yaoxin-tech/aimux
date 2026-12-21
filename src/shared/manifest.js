/**
 * plugin.json 契约校验 —— 生产侧（publisher/build.js 打包前校验）与消费侧
 * （registry 扫描、importer 导入）共用同一份规则，避免两侧判定漂移。
 */
import fs from 'node:fs';
import path from 'node:path';
import { hasDeclarative, validateDeclarative } from './declarative.js';

/**
 * tags 契约（plugin.json 与 index 条目共用）：≤8 个、每个 1-24 字符的字符串。
 * 返回问题列表（空 = 通过）；owner 用于报错定位（如 "plugins[2] (foo)"）。
 */
export function validateTags(owner, tags) {
  if (tags === undefined) return [];
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string' || !t.trim() || t.length > 24)) {
    return [`${owner}: tags must be an array of strings (1-24 chars each)`];
  }
  return tags.length > 8 ? [`${owner}: tags too many (max 8)`] : [];
}

export function validateManifest(m, dir) {
  const problems = [];
  if (!m || typeof m !== 'object') problems.push('plugin.json is not an object');
  else {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id || '')) problems.push('id must be kebab-case');
    if (!m.name) problems.push('name missing');
    // 第三方插件必填；内置插件由 registry 在校验前注入 CLIENT_VERSION，无需在 plugin.json 维护
    if (!m.version) problems.push('version missing');
    // entry 在声明式插件（hooks/skills/prompts/instructions）下可省略——零代码插件
    if (!m.entry) {
      if (!hasDeclarative(m)) problems.push('entry missing（声明式插件可省略 entry，但至少声明 hooks / skills / prompts / instructions 之一）');
      // 声明式字段只在零代码插件下生效；代码插件（entry 存在）的 skills
      // 是模板技能名（见 docs/plugin-sdk.md），不做随包目录校验
      else problems.push(...validateDeclarative(m, dir));
    } else if (!fs.existsSync(path.join(dir, m.entry))) problems.push(`entry not found: ${m.entry}`);
    problems.push(...validateTags('plugin.json', m.tags));
  }
  return problems;
}
