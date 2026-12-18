/**
 * Effect-type registry. The installer no longer hardcodes per-type switches:
 * every effect type registers { apply, remove, present, describe } here, and
 * plugins may add custom types at load time (see docs/plugin-sdk.md).
 *
 *   apply(effect, ctx)    -> { ok, note?, ... }      (idempotent)
 *   remove(effect, ctx)   -> { ok, removed? }        (exact reversal)
 *   present(effect, ctx)  -> boolean                 (doctor)
 *   describe(effect, ctx) -> human line for the install preview
 *
 * ctx: { home, projectDir, db, registry }.
 */

import {
  applyHookEffect, removeHookEffect, hookEffectPresent, settingsPathFor,
} from './hosts/claudeCode.js';
import {
  applyCursorHookEffect, removeCursorHookEffect, cursorHookEffectPresent, cursorHooksPath,
} from './hosts/cursor.js';
import {
  applyAtlasHookEffect, removeAtlasHookEffect, atlasHookEffectPresent, atlasHookFile,
} from './hosts/atlasBuddy.js';
import { applyShimEffect, removeShimEffect, shimEffectPresent } from './hosts/shims.js';
import { applyZcodePluginEffect, removeZcodePluginEffect, zcodePluginEffectPresent } from './hosts/zcode.js';
import { applySkillSteerEffect, removeSkillSteerEffect, skillSteerEffectPresent } from './hosts/skills.js';
import { applySkillDirEffect, removeSkillDirEffect, skillDirEffectPresent } from './skills.js';
import { applyPromptLibEffect, removePromptLibEffect, promptLibEffectPresent } from './prompts.js';

const HANDLERS = new Map();

/** Register (or replace) an effect type. Throws on a malformed handler. */
export function registerEffectType(type, handler) {
  if (!type || typeof type !== 'string') throw new Error('effect type must be a string');
  for (const k of ['apply', 'remove', 'present']) {
    if (typeof handler?.[k] !== 'function') throw new Error(`effect "${type}": missing ${k}()`);
  }
  HANDLERS.set(type, handler);
}

registerEffectType('claude-hook', {
  apply: applyHookEffect,
  remove: removeHookEffect,
  present: hookEffectPresent,
  describe: (e, ctx) => `Claude Code hook ${e.event}${e.matcher ? `（matcher: ${e.matcher}）` : ''} → ${settingsPathFor(e.scope || 'user', ctx?.projectDir)}`,
});

registerEffectType('cursor-hook', {
  apply: applyCursorHookEffect,
  remove: removeCursorHookEffect,
  present: cursorHookEffectPresent,
  describe: (e, ctx) => `Cursor hook ${e.event}${e.matcher ? `（matcher: ${e.matcher}）` : ''} → ${cursorHooksPath(e.scope || 'user', ctx?.projectDir)}`,
});

registerEffectType('atlas-hook', {
  apply: applyAtlasHookEffect,
  remove: removeAtlasHookEffect,
  present: atlasHookEffectPresent,
  describe: (e, ctx) => `AtlasBuddy hook ${e.event}${e.matcher ? `（matcher: ${e.matcher}）` : ''} → ${atlasHookFile(e.pluginId || '<插件>', e.scope || 'user', ctx?.projectDir)}`,
});

registerEffectType('shim', {
  apply: applyShimEffect,
  remove: removeShimEffect,
  present: shimEffectPresent,
  describe: (e) => `PATH shim：${(e.commands || []).join(', ')}（$AIMUX_HOME/shims，默认写入用户 PATH）`,
});

registerEffectType('zcode-plugin', {
  apply: applyZcodePluginEffect,
  remove: removeZcodePluginEffect,
  present: zcodePluginEffectPresent,
  describe: () => 'Z Code 本地插件 aimux@inline（聚合各插件技能与 hook）→ ~/.zcode/cli/config.json',
});

registerEffectType('skill-steer', {
  apply: applySkillSteerEffect,
  remove: removeSkillSteerEffect,
  present: skillSteerEffectPresent,
  describe: (e) => `引导技能 ${e.skill || 'aimux-token-saver'} → ${e.host === 'cursor' ? '~/.cursor/skills/' : e.host === 'kimi' ? 'Kimi extra_skill_dirs' : e.host === 'trae' ? '~/.trae-cn/skills/' : e.host}`,
});

registerEffectType('instructions', {
  apply: (e) => ({ ok: true, note: e.text }),
  remove: () => ({ ok: true }),
  present: () => true,
  describe: () => '仅展示安装指引（无文件改动）',
});

// 声明式插件（零代码）专用：技能目录随包分发，逐端复制（与库安装同语义）
registerEffectType('skill-dir', {
  apply: applySkillDirEffect,
  remove: removeSkillDirEffect,
  present: skillDirEffectPresent,
  describe: (e) => `技能 ${e.name}（随插件分发）→ ${e.host}`,
});

// 声明式插件（零代码）专用：提示词随包入库并部署到端
registerEffectType('prompt-lib', {
  apply: applyPromptLibEffect,
  remove: removePromptLibEffect,
  present: promptLibEffectPresent,
  describe: (e) => `提示词 ${e.name}（${e.kind}）→ ${e.host}/${e.scope || 'user'}`,
});

export function effectHandler(type) {
  return HANDLERS.get(type) || null;
}

export function applyEffect(effect, ctx) {
  const h = effectHandler(effect.type);
  if (!h) return { ok: false, error: `unknown effect type: ${effect.type}` };
  return h.apply(effect, ctx);
}

export function removeEffect(effect, ctx) {
  const h = effectHandler(effect.type);
  if (!h) return { ok: false, error: `unknown effect type: ${effect.type}` };
  return h.remove(effect, ctx);
}

export function effectPresent(effect, ctx) {
  const h = effectHandler(effect.type);
  if (!h) return false;
  return h.present(effect, ctx);
}

/** One human-readable line per effect for the install preview. */
export function describeEffect(effect, ctx) {
  const h = effectHandler(effect.type);
  if (!h) return `${effect.type}（未知类型）`;
  try {
    return h.describe ? h.describe(effect, ctx) : effect.type;
  } catch {
    return effect.type;
  }
}
