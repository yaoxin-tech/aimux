/**
 * prompt-polish plugin module (see src/client/sdk.js for the contract).
 *
 * 澄清式提示词润色：用户用大白话描述需求时，发送前注入一条简短的
 * 「先复述理解、歧义先反问」提醒，让模型自澄清——不改写原文
 * （UserPromptSubmit 在 Claude Code 与 Z Code 都只支持 additionalContext /
 * 拦截，不支持替换提示词），零 LLM 调用、零延迟、零额外成本。
 *
 * 分端接入（与其他内置插件同一套效果类型）：
 *   claude-code  UserPromptSubmit hook → hook:user-prompt（逐条评估注入）
 *   zcode        zcode-plugin + zcode-hooks.json 片段（zcodeAuto 时合并
 *                UserPromptSubmit → hook:zcode-prompt，同 Claude 逐条注入）
 *   cursor       UserPromptSubmit 只支持拦截（continue:false）不能注入上下文
 *                （已在二进制核实）→ SessionStart hook 注入会话级澄清约定
 *                （cursorAuto）+ 用户级技能强化
 *   kimi         hook 仅拦截 → 技能引导（aimux-prompt-polish，纯行为约定）
 *   其它宿主      安装说明（澄清约定可借 memory-sync 写进 AGENTS.md 等指令文件）
 *
 * 每次评估（含跳过与原因）都写入记录层，面板 /p/prompt-polish 可见。
 */

import { evaluatePrompt, buildSessionSteer, SKIP_REASONS } from './src/evaluate.js';
import { renderPolishPage } from './src/page.js';
import { disambiguateNames, repsFor } from '../../src/client/lib/projectNames.js';
import { logEvent } from '../../src/client/log.js';

const PLUGIN_ID = 'prompt-polish';

const defaults = {
  enabled: true,
  minChars: 16, // 短于此不打扰：随口一句的提示不需要澄清
  maxQuestions: 3, // 提醒里允许的反问上限
  bypassPrefixes: ['*', '/', '#', '!'], // 斜杠命令 / 记忆写入 / shell 直通 / 显式绕过
  previewChars: 60, // 「最近评估」保留的提示词前缀长度（仅存本机）
};

/**
 * 记录一次评估。跳过也记（带原因），否则面板在「全部跳过」时看起来像没生效。
 * token 字段恒为 0：注入只加约百字符上下文，省的是返工，不做虚构的节省估算。
 */
function recordEval(store, payload, host, trigger, decision, promptChars, preview) {
  try {
    store?.append({
      plugin: PLUGIN_ID, host, project: payload?.cwd || process.cwd(),
      trigger, type: 'prompt',
      action: decision.action, reason: decision.reason || '', detail: decision.detail || '',
      context: decision.context || '', // 实际注入的提醒原文（注入行才有）
      promptChars, preview,
      originalChars: 0, compressedChars: 0, measure: 'estimated',
      originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0,
    });
  } catch { /* 记录不能拖垮 hook */ }
}

/**
 * 逐条提示词 hook（Claude Code / Z Code，UserPromptSubmit）。
 * stdin 是宿主的 hook payload（prompt 字段），stdout 回写 additionalContext。
 * 永远 exit 0；任何异常只记日志，绝不阻断会话。
 */
function makePromptHook(host) {
  return async ({ readStdin, store, config, stdout }) => {
    const raw = await readStdin({ timeoutMs: 2000 });
    let payload = null;
    try { payload = JSON.parse(raw); } catch { return 0; }
    try {
      const prompt = String(payload?.prompt ?? '').trim();
      const decision = evaluatePrompt(prompt, config);
      const limit = Number.isFinite(config.previewChars) ? config.previewChars : 60;
      const preview = prompt.replace(/\s+/g, ' ').slice(0, limit);
      recordEval(store, payload, host, 'prompt-eval', decision, prompt.length, preview);
      if (decision.action === 'inject') {
        stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: decision.context },
        }));
        logEvent(store?.home, 'hook', PLUGIN_ID, '注入澄清提醒', { host, cwd: payload?.cwd });
      }
    } catch (err) {
      logEvent(store?.home, 'error', PLUGIN_ID, `hook(${host}) 失败：${err?.message || err}`, { cwd: payload?.cwd });
    }
    return 0;
  };
}

export default {
  defaults,

  /** Declarative install plan; the client applies + records + reverses it. */
  async planInstall({ host, level, scope, config = {} }) {
    if (level === 1 && host === 'claude-code') {
      return {
        effects: [
          { type: 'claude-hook', event: 'UserPromptSubmit', matcher: '', timeout: 10, scope, pluginCommand: 'hook:user-prompt' },
        ],
      };
    }
    if (host === 'zcode') {
      // 原生插件常装（面板可见 + 技能）；UserPromptSubmit 片段由安装记录的
      // zcodeAuto 决定是否合并进共享插件的 hooks.json。
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: config.zcodeAuto === false
            ? '已注册 Z Code 本地插件 aimux@inline（重启 Z Code 后插件面板可见，内含提示词澄清技能）。未开启「Z Code 全自动」：澄清由技能引导（Agent 自行判断）；重装时勾选后，每次发送前会自动注入澄清提醒。'
            : '已注册 Z Code 本地插件 aimux@inline（重启 Z Code 后插件面板可见），并合并 UserPromptSubmit hook：每条提示词发送前自动评估，需要时注入澄清提醒（意图明确时 Agent 会按要求自动忽略）；空提示 / 斜杠命令 / 过短 / 已结构化的提示自动跳过，面板可见原因。' },
        ],
      };
    }
    if (host === 'cursor') {
      // Cursor 的 beforeSubmitPrompt（UserPromptSubmit）只消费 continue:false /
      // user_message —— 能拦截不能注入（已在二进制核实）。注入走 SessionStart
      // （已核实支持 additionalContext）：会话开始时放入一次澄清约定，整会话生效。
      const effects = [];
      if (config.cursorAuto) {
        effects.push({ type: 'cursor-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:cursor-session' });
      }
      effects.push(
        { type: 'skill-steer', host, skill: 'aimux-prompt-polish' },
        { type: 'instructions', text: config.cursorAuto
          ? '已注册 Cursor SessionStart hook（hooks.json，新对话生效）：每个新会话自动注入澄清约定（含糊需求先复述理解+反问，明确需求直接执行）；用户级技能 ~/.cursor/skills/aimux-prompt-polish 同步强化。说明：Cursor 的提示词 hook 只支持拦截、不支持注入（已在二进制核实），故采用会话级约定而非逐条注入。'
          : '已安装用户级技能 aimux-prompt-polish（重启 Cursor 后生效）：引导 Agent 对含糊需求先复述理解再反问。未开启「Cursor 全自动」，不会在会话开始自动注入约定；重装时勾选可开启。' },
      );
      return { effects };
    }
    if (host === 'kimi') {
      // Kimi hook 只有拦截能力 —— 技能引导是唯一路径（纯行为约定，无需命令）。
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-prompt-polish' },
          { type: 'instructions', text: '已安装 aimux-prompt-polish 技能（config.toml → extra_skill_dirs，重启 Kimi 后生效）：引导 Agent 对含糊需求先复述理解（目标/约束/验收标准）并反问（≤3 个）再动手，意图明确时直接执行。Kimi 无提示词注入 hook，本端没有逐条评估记录。' },
        ],
      };
    }
    if (host === 'atlasbuddy') {
      // 官方文档明确：UserPromptSubmit 只能拦截（放行时 stdout 被丢弃），
      // SessionStart stdout 也被忽略 —— 该端没有任何注入点，技能引导是
      // 唯一路径（与 Kimi 同形态）。
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-prompt-polish' },
          { type: 'instructions', text: '已安装 aimux-prompt-polish 技能（~/.atlas/skills/，新会话生效）：引导 Agent 对含糊需求先复述理解（目标/约束/验收标准）并反问（≤3 个）再动手，意图明确时直接执行。说明：该端的提示词 hook 只能拦截、不能注入（官方文档明确），本端没有逐条评估记录。' },
        ],
      };
    }
    if (host === 'acp') {
      // ACP 桥：中间件链由桥进程启动时按安装记录装配，不落任何宿主文件。
      return {
        effects: [
          { type: 'instructions', text: '已注册进 ACP 桥中间件链：任何经 aimux acp-bridge 驱动的 ACP agent（Gemini CLI / Kimi CLI / Qwen Code / OpenCode 原生，Claude Code 经适配器），其提示词在转发给 agent 前按同一套评估逻辑追加澄清提醒块（原文不动，跳过原因同样全记录）。桥还没接进客户端的话：aimux acp-setup --client zed --agent "gemini --acp"。' },
        ],
      };
    }
    if (host === 'trae') {
      // Trae 无 hook 层（仅用户技能目录可用）——技能引导是唯一路径（与 Kimi 同形态）。
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-prompt-polish' },
          { type: 'instructions', text: '已安装 aimux-prompt-polish 技能（~/.trae-cn/skills/，重启 Trae 后生效）：引导 Agent 对含糊需求先复述理解（目标/约束/验收标准）并反问（≤3 个）再动手，意图明确时直接执行。Trae 无提示词注入 hook，本端没有逐条评估记录。' },
        ],
      };
    }
    return {
      // 无提示词 hook 也无技能机制：本插件在该宿主没有任何生效点位，
      // 声明 blocked（装上只是空转记录）；等效做法写进原因展示给用户。
      blocked: 'prompt-polish 在该宿主没有生效点位（无提示词 hook、无技能机制）——等效做法：用 memory-sync 插件把澄清约定写进项目指令文件（AGENTS.md / 各端规则文件），每会话自动加载，效果与会话级约定相同',
      effects: [
        { type: 'instructions', text: '该宿主没有提示词 hook 与技能机制。等效做法：用 memory-sync 插件把澄清约定写进项目指令文件（AGENTS.md / 各端规则文件），每会话自动加载，效果与会话级约定相同。' },
      ],
    };
  },

  commands: {
    /** Claude Code UserPromptSubmit hook（stdin JSON 协议）。 */
    'hook:user-prompt': makePromptHook('claude-code'),

    /**
     * Z Code UserPromptSubmit hook（共享 aimux@inline 插件，zcodeAuto 模式）。
     * 若用户之后在配置里关了 zcodeAuto 而未重装，片段仍在 hooks.json 里 ——
     * 此时按停用评估（记录原因，不再注入），面板看得见。
     */
    async 'hook:zcode-prompt'(ctx) {
      if (ctx.config?.zcodeAuto === false) {
        return makePromptHook('zcode')({ ...ctx, config: { ...ctx.config, enabled: false } });
      }
      return makePromptHook('zcode')(ctx);
    },

    /**
     * Cursor SessionStart hook（cursorAuto 模式）：注入一次会话级澄清约定。
     * Cursor 的 UserPromptSubmit 只能拦截不能注入（二进制核实），SessionStart
     * 的 additionalContext 是已核实的注入路径。永远 exit 0。
     */
    async 'hook:cursor-session'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      try {
        const context = buildSessionSteer(config);
        recordEval(store, payload, 'cursor', 'session-steer',
          { action: 'inject', detail: 'SessionStart 注入会话级澄清约定', context }, 0, '');
        stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
        }));
        logEvent(store?.home, 'hook', PLUGIN_ID, 'SessionStart 注入澄清约定', { host: 'cursor', cwd: payload?.cwd });
      } catch (err) {
        logEvent(store?.home, 'error', PLUGIN_ID, `hook:cursor-session 失败：${err?.message || err}`, { cwd: payload?.cwd });
      }
      return 0;
    },

    /**
     * 试判一条提示词（不记录）：aimux run prompt-polish check <提示词…>
     * 用来理解「这条为什么会/不会注入提醒」。
     */
    async check({ argv, flags, config, stdout }) {
      const text = argv.join(' ') || String(flags.text || '');
      if (!text.trim()) {
        stdout.write('用法：aimux run prompt-polish check <提示词…>\n');
        return 2;
      }
      const d = evaluatePrompt(text, config);
      if (d.action === 'inject') {
        stdout.write(`判定：注入澄清提醒\n\n${d.context}\n`);
      } else {
        stdout.write(`判定：跳过（${SKIP_REASONS[d.reason] || d.reason}——${d.detail}）\n`);
      }
      return 0;
    },
  },

  /**
   * ACP 桥中间件（装到 acp 宿主时生效）：与 hook 共用同一套 evaluatePrompt
   * 判定与文案；注入方式是往 prompt 内容块尾部追加一个提醒块——用户原文
   * 一个字符不动。评估记录 host 记作 acp:<agent名>。
   */
  acp: {
    async onPrompt({ params, cwd, ctx }) {
      const blocks = Array.isArray(params?.prompt) ? params.prompt : [];
      const text = blocks
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text).join('\n').trim();
      const decision = evaluatePrompt(text, ctx.config);
      const limit = Number.isFinite(ctx.config.previewChars) ? ctx.config.previewChars : 60;
      const preview = text.replace(/\s+/g, ' ').slice(0, limit);
      recordEval(ctx.store, { cwd }, `acp:${ctx.agent || 'agent'}`, 'prompt-eval', decision, text.length, preview);
      if (decision.action !== 'inject') return null;
      logEvent(ctx.home, 'hook', PLUGIN_ID, 'ACP 注入澄清提醒', { agent: ctx.agent, cwd });
      return { ...params, prompt: [...blocks, { type: 'text', text: decision.context }] };
    },
  },

  /** Dashboard API routes: /api/p/prompt-polish/<route> */
  async api(route, { query, store }) {
    if (route === 'summary') {
      const period = query.get('period') || 'all';
      const start = periodStart(period);
      const scoped = (await store.readAll())
        .filter((r) => r.plugin === PLUGIN_ID)
        .filter((r) => !start || new Date(r.ts) >= start);
      const rep = repsFor(scoped.map((r) => r.project).filter(Boolean));
      const byReason = {};
      const byHost = {};
      const byProject = {};
      let injected = 0;
      for (const r of scoped) {
        const isInject = r.action === 'inject';
        if (isInject) injected += 1;
        else byReason[r.reason || 'unknown'] = (byReason[r.reason || 'unknown'] || 0) + 1;
        const h = r.host || 'unknown';
        if (!byHost[h]) byHost[h] = { total: 0, injected: 0 };
        byHost[h].total += 1; if (isInject) byHost[h].injected += 1;
        const p = (r.project && rep(r.project)) || '(unknown)';
        if (!byProject[p]) byProject[p] = { total: 0, injected: 0 };
        byProject[p].total += 1; if (isInject) byProject[p].injected += 1;
      }
      return {
        status: 200,
        body: JSON.stringify({
          period,
          total: scoped.length,
          injected,
          skipped: scoped.length - injected,
          injectRate: scoped.length ? +(injected / scoped.length).toFixed(4) : 0,
          byReason,
          reasonLabels: SKIP_REASONS,
          byHost,
          byProject,
          projectLabels: Object.fromEntries(disambiguateNames(Object.keys(byProject))),
        }),
      };
    }
    if (route === 'recent') {
      const limit = Math.min(Number(query.get('limit')) || 100, 500);
      const ops = (await store.readAll())
        .filter((r) => r.plugin === PLUGIN_ID)
        .slice(-limit)
        .reverse()
        .map((r) => ({
          ts: r.ts, host: r.host, project: r.project, trigger: r.trigger,
          action: r.action, reason: r.reason || '', detail: r.detail || '',
          context: r.context || '',
          promptChars: r.promptChars || 0, preview: r.preview || '',
        }));
      const rep = repsFor(ops.map((o) => o.project).filter(Boolean));
      for (const o of ops) if (o.project) o.project = rep(o.project);
      const projectLabels = Object.fromEntries(
        disambiguateNames([...new Set(ops.map((o) => o.project).filter(Boolean))]),
      );
      return { status: 200, body: JSON.stringify({ ops, projectLabels }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  },

  page: {
    title: '提示词澄清',
    async html({ config } = {}) { return renderPolishPage({ config }); },
  },
};

/** 与 token-saver 同一口径：today=本地零点，week=本周一，month=本月一号。 */
function periodStart(period, now = new Date()) {
  const d = new Date(now);
  switch (period) {
    case 'today':
      d.setHours(0, 0, 0, 0);
      return d;
    case 'week': {
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return d;
    }
    case 'month':
      d.setHours(0, 0, 0, 0);
      d.setDate(1);
      return d;
    default:
      return null;
  }
}
