/**
 * 声明式插件契约（零代码插件）——plugin.json 不写 entry，直接声明要装的内容，
 * 客户端内置解释器转成 effects（见 src/client/declarative.js）。会写 JSON /
 * Markdown 就能做插件；JS 保留为进阶逃生舱（动态逻辑、自定义 effect 类型）。
 *
 * 借鉴 Claude Code 插件（plugin.json + 目录约定）与 VS Code extension pack（纯
 * JSON 声明）。本文件是生产侧（publisher/build.js 打包校验）与消费侧（registry
 * 扫描、installer 解释）共用的同一份规则。
 *
 * plugin.json 声明式字段（至少一项，entry 才可省略）：
 *   hooks:        [{ host, event, command, matcher?, timeout? }]
 *                 host ∈ claude-code / cursor / atlasbuddy；command 是 shell 命令，
 *                 可用 __PLUGIN_DIR__ 占位插件目录（装到别人机器上路径才对）
 *   skills:       ["skills/foo"]          相对插件根的 SKILL.md 目录（随包分发）
 *   skillHosts:   ["claude-code", ...]    技能装到哪些端（默认 = 安装时的宿主）；
 *                 ∈ claude-code / cursor / kimi / atlasbuddy / trae（zcode 走聚合插件，暂不支持）
 *   prompts:      [{ name, kind, file, description? }]   kind ∈ rule / command；
 *                 file 相对插件根的 .md（frontmatter 可省，正文即提示词）
 *   instructions: "安装后给用户看的一句话"
 */

import fs from 'node:fs';
import path from 'node:path';

export const DECLARATIVE_HOOK_HOSTS = { 'claude-code': 'claude-hook', cursor: 'cursor-hook', atlasbuddy: 'atlas-hook' };
export const DECLARATIVE_SKILL_HOSTS = ['claude-code', 'cursor', 'kimi', 'atlasbuddy', 'trae'];
export const DECLARATIVE_PROMPT_KINDS = ['rule', 'command'];
export const PLUGIN_DIR_TOKEN = '__PLUGIN_DIR__';

export function hasDeclarative(m) {
  return Boolean(m && (m.hooks !== undefined || m.skills !== undefined || m.prompts !== undefined || m.instructions !== undefined));
}

const isRel = (p) => typeof p === 'string' && p.trim() && !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..');

export function validateDeclarative(m, dir) {
  const problems = [];
  if (m.hooks !== undefined) {
    if (!Array.isArray(m.hooks)) problems.push('hooks must be an array');
    else m.hooks.forEach((h, i) => {
      const at = `hooks[${i}]`;
      if (!h || typeof h !== 'object') { problems.push(`${at} must be an object`); return; }
      if (!DECLARATIVE_HOOK_HOSTS[h.host]) problems.push(`${at}: host must be one of ${Object.keys(DECLARATIVE_HOOK_HOSTS).join(' / ')}`);
      if (!h.event || typeof h.event !== 'string') problems.push(`${at}: event missing（如 UserPromptSubmit / PreToolUse / SessionStart）`);
      if (!h.command || typeof h.command !== 'string') problems.push(`${at}: command missing（触发时执行的 shell 命令）`);
      if (h.matcher !== undefined && typeof h.matcher !== 'string') problems.push(`${at}: matcher must be a string`);
      if (h.timeout !== undefined && !(Number(h.timeout) >= 1 && Number(h.timeout) <= 120)) problems.push(`${at}: timeout must be 1-120 秒`);
    });
  }
  if (m.skills !== undefined) {
    if (!Array.isArray(m.skills) || m.skills.some((s) => !isRel(s))) problems.push('skills must be an array of 相对插件根的目录');
    else if (dir) {
      for (const s of m.skills) {
        if (!fs.existsSync(path.join(dir, s, 'SKILL.md'))) problems.push(`skills: ${s} 下没有 SKILL.md`);
      }
    }
  }
  if (m.skillHosts !== undefined) {
    if (!Array.isArray(m.skillHosts) || m.skillHosts.some((h) => !DECLARATIVE_SKILL_HOSTS.includes(h))) {
      problems.push(`skillHosts must be an array，元素 ∈ ${DECLARATIVE_SKILL_HOSTS.join(' / ')}`);
    }
  }
  if (m.prompts !== undefined) {
    if (!Array.isArray(m.prompts)) problems.push('prompts must be an array');
    else m.prompts.forEach((p, i) => {
      const at = `prompts[${i}]`;
      if (!p || typeof p !== 'object') { problems.push(`${at} must be an object`); return; }
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(p.name || '')) problems.push(`${at}: name must be kebab-case`);
      if (!DECLARATIVE_PROMPT_KINDS.includes(p.kind)) problems.push(`${at}: kind must be rule / command`);
      if (!isRel(p.file)) problems.push(`${at}: file must be 相对插件根的 .md 路径`);
      else if (dir && !fs.existsSync(path.join(dir, p.file))) problems.push(`${at}: file 不存在: ${p.file}`);
    });
  }
  if (m.instructions !== undefined && typeof m.instructions !== 'string') problems.push('instructions must be a string');
  return problems;
}
