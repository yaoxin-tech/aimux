/**
 * 澄清式提示词评估核心：判断一条提示词是否需要注入「澄清提醒」。
 *
 * 设计取舍（调研自 severity1/claude-code-prompt-improver 等开源实践）：
 *   - 不改写原文：UserPromptSubmit 在 Claude Code 与 Z Code 都只支持
 *     additionalContext / 拦截，不支持替换提示词；改由注入提醒让模型自澄清，
 *     零 LLM 调用、零延迟、零额外成本。
 *   - 条件式自取消：提醒文案明确要求「意图明确则直接执行并忽略提醒」，
 *     避免对每条提示词都机械复述。
 *   - 误报代价不对称：对清楚的提示词多一句提醒 ≈ 无害；对含糊的提示词
 *     少一句澄清 = 返工。所以跳过条件只覆盖明显不需要的场景。
 * 纯函数、零依赖；hook 处理器、CLI check 与面板共用同一份判定与文案。
 */

export const SKIP_REASONS = {
  disabled: '插件已停用',
  empty: '空提示',
  'bypass-prefix': '绕过前缀',
  'too-short': '提示过短',
  structured: '已含结构化表达',
};

const STRUCTURE_KEYWORDS = ['目标', '约束', '验收', '背景', '步骤', '需求：', '要求：'];

/** 启发式：提示词本身已经足够结构化，不再需要澄清提醒。 */
export function looksStructured(prompt) {
  if (prompt.includes('```')) return true; // 带了代码块
  if (/^#{1,6}\s/m.test(prompt)) return true; // markdown 标题分节
  const hits = STRUCTURE_KEYWORDS.filter((k) => prompt.includes(k)).length;
  if (hits >= 2) return true; // 目标/约束/验收…已成套出现
  // 多行且带分点列表
  if (prompt.split('\n').length >= 3 && /^\s*(?:[-*•]|\d+[.、)])/m.test(prompt)) return true;
  return false;
}

function questionCap(config) {
  const n = Number(config.maxQuestions);
  return Number.isFinite(n) ? Math.max(1, Math.min(9, n)) : 3;
}

/** 逐条注入的澄清提醒（Claude Code / Z Code，UserPromptSubmit additionalContext）。 */
export function buildInjection(config = {}) {
  return '[aimux 澄清提醒] 动手前先用 1-3 句话复述你对这条需求的理解（目标 / 约束 / 验收标准）。'
    + '若有歧义或缺少关键信息，先向我提出最关键的澄清问题（最多 ' + questionCap(config) + ' 个）再执行；'
    + '若意图明确、信息足够，直接执行并忽略本提醒，不要提及它。';
}

/**
 * 会话级澄清约定（Cursor：其 UserPromptSubmit 只支持拦截、不支持注入，
 * 已在二进制核实 —— 改为 SessionStart 注入一次，整会话生效）。
 */
export function buildSessionSteer(config = {}) {
  return '[aimux 澄清约定] 本会话中：当我的需求描述含糊、有歧义或缺少关键信息时，'
    + '先用 1-3 句话复述你的理解（目标 / 约束 / 验收标准），并向我提出最关键的澄清问题（最多 '
    + questionCap(config) + ' 个）再动手；意图明确时直接执行，不要提及本约定。';
}

/**
 * 评估一条提示词。返回：
 *   { action: 'inject', context }            需要注入澄清提醒
 *   { action: 'skip', reason, detail }       跳过；reason ∈ SKIP_REASONS
 * 所有分支都会被调用方记录，面板据此回答「这条为什么没有提醒」。
 */
export function evaluatePrompt(raw, config = {}) {
  if (config.enabled === false) {
    return { action: 'skip', reason: 'disabled', detail: 'plugins.prompt-polish.enabled=false' };
  }
  const prompt = String(raw || '').trim();
  if (!prompt) return { action: 'skip', reason: 'empty', detail: 'payload 无 prompt 或全为空白' };
  const first = prompt[0];
  const prefixes = Array.isArray(config.bypassPrefixes) ? config.bypassPrefixes : ['*', '/', '#', '!'];
  if (prefixes.includes(first)) {
    return { action: 'skip', reason: 'bypass-prefix', detail: `以 "${first}" 开头（斜杠命令 / 记忆写入 / shell 直通 / 显式绕过）` };
  }
  const minChars = Number.isFinite(config.minChars) ? config.minChars : 16;
  if (prompt.length < minChars) {
    return { action: 'skip', reason: 'too-short', detail: `${prompt.length} 字符 < 阈值 ${minChars}` };
  }
  if (looksStructured(prompt)) {
    return { action: 'skip', reason: 'structured', detail: '含代码块 / 标题 / 分点列表 / 目标约束验收等结构化表达' };
  }
  return { action: 'inject', context: buildInjection(config) };
}
