/**
 * flow-runner plugin module (see src/client/sdk.js for the contract).
 *
 * 任务级流程机：引擎是机制（内核），流程模板是数据（src/flows.js 内置 +
 * $AIMUX_HOME/flows/ 自定义，同名覆盖）。启动后每条提示词注入当前步骤
 * 面包屑（Claude Code UserPromptSubmit hook / Z Code 共享插件 / ACP 桥
 * onPrompt 三处同一逻辑）；验证步推进时自动跑测试门，失败 fail-closed，
 * --force 人工放行留痕。流转事件落 records.jsonl（自动进工作日志），
 * 完成时报告写入 <项目>/.aimux/flow/。
 *
 * 分端接入（与 prompt-polish 同一套效果类型）：
 *   claude-code  UserPromptSubmit hook → hook:user-prompt
 *   zcode        zcode-plugin + zcode-hooks.json 片段（zcodeAuto 时合并）
 *   cursor/kimi  技能引导（aimux-flow-runner：流程纪律 + CLI 用法）
 *   acp          中间件 onPrompt 注入面包屑
 *   其它宿主      安装说明
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  loadFlows, flowOf, saveFlow, deleteFlow,
  flowsDir, flowFilePath, isBuiltinFlowId,
} from './src/flows.js';
import {
  PLUGIN_ID, ACTION_LABELS, PLUGIN_SKILLS_DIR, hostKey, docsDirOf, autoAdvanceOf,
  startRun, advanceRun, backRun, abortRun, listRuns,
  resolveActiveRun,
  buildBreadcrumb, renderReport, skillHint, resolveStepSpec,
} from './src/engine.js';
import { renderFlowPage } from './src/page.js';
import { listLibrary } from '../../src/client/skills.js';
import { readSkillMeta } from '../../src/client/foreign.js';
import { logEvent } from '../../src/client/log.js';

const defaults = {
  enabled: true,
  defaultFlow: 'standard-dev', // start 不带模板名时使用
  injectBreadcrumb: true, // 面包屑总开关（hook 与 ACP 桥共用）
  gateTimeoutMs: 600000, // 验证门单步超时（测试可能很慢）
  gateOutputChars: 4000, // 门输出保留尾部长度（失败原因通常在末尾）
};

/** 可绑定「宿主全局」流程的注入端（hook/中间件能自报身份的只有这三类）。 */
const HOST_SCOPABLE = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'zcode', label: 'Z Code' },
  { id: 'acp', label: 'ACP 桥' },
];

/** 流转事件落 records.jsonl：工作日志时间线与面板统计共用这一份。 */
function recordFlow(store, { cwd, host = 'cli', action, detail = '', note = '', step, flowId = '', run = '' }) {
  try {
    store?.append({
      plugin: PLUGIN_ID, host, project: cwd || process.cwd(),
      trigger: 'flow', type: 'flow',
      action, reason: '', detail, context: note,
      step: typeof step === 'number' ? step : -1, flow: flowId, run: run || '',
      originalChars: 0, compressedChars: 0, measure: 'estimated',
      originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0,
    });
  } catch { /* 记录不能拖垮主流程 */ }
}

/** 打印某步完整指引（start / current / next 落地后共用）。autoAdvance=false（默认）⇒ 逐步确认。 */
function renderStepBrief(flow, state, home, config) {
  const step = flow.steps[state.step];
  const lines = [
    `第 ${state.step + 1}/${flow.steps.length} 步 · ${step.title}`,
    '─'.repeat(30),
    step.guide,
  ];
  const hint = skillHint(step, home);
  if (hint) lines.push('', hint);
  const spec = resolveStepSpec(step, home).trim();
  if (spec) lines.push('', '本步契约：', spec);
  if (step.gate) lines.push('', `验证门：推进时自动运行 ${step.gate.command === 'auto' ? '项目测试命令（自动探测）' : step.gate.command}，失败停在本步`);
  const docsDir = docsDirOf(state, state.cwd || process.cwd());
  if (docsDir) lines.push('', `文档根目录：${docsDir}——产出文档（需求/设计/清单/评审等）写到该目录下的相对路径，不要写进其下的工程仓库子目录`);
  lines.push('', autoAdvanceOf(flow, step, config)
    ? '完成后：aimux run flow-runner next（回退 back · 中止 abort · 状态 status）'
    : '完成后：先向用户汇报本步产出并等确认，用户同意后再执行 aimux run flow-runner next（逐步确认模式——可在模板里按模板/步骤配置自动推进；回退 back · 中止 abort · 状态 status）');
  return lines.join('\n');
}

/** Z Code 技能提及在提示词里的展开形态：[name](…/SKILL.md) 链接（正文任意位置都算真触发）。 */
const MENTION_LINK = /\[[^\]]*aimux-flow-[a-z-]+[^\]]*\]\([^)]*\)/i;
/** 开头裸提及：$aimux-flow-* //aimux-flow-* @aimux-flow-* ——句中裸名按「讨论流程功能」处理，不触发。 */
const MENTION_AT_START = /^\s*[@$/]?aimux-flow-[a-z-]+/i;

/**
 * 从提示词剥离技能提及（含链接形态）得到需求原文；剥离后首个裸词命中模板 id
 * 则拆出来当显式模板——用户指定模板的方式：$aimux-flow-runner bugfix 修复…
 */
function parseTrigger(prompt, flows) {
  const text = String(prompt)
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[@$/\\]?aimux-flow-[a-z-]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^([a-z][a-z0-9-]*)(?:\s+|$)/.exec(text);
  if (m && flowOf(flows, m[1])) return { flowId: m[1], requirement: text.slice(m[1].length).trim() };
  return { flowId: '', requirement: text };
}

/** 标题截取（≤50 字）。 */
function capTitle(text) {
  const t = String(text || '').trim();
  return t.length > 50 ? `${t.slice(0, 50)}…` : t;
}

/** 按提及选模板：显式模板 id 优先；诊断技能→bugfix、架构技能→standard-dev-arch；其余走默认流。 */
function pickFlowForMention(prompt, flows, config) {
  const explicit = parseTrigger(prompt, flows).flowId;
  if (explicit) return explicit;
  const m = /aimux-flow-([a-z-]+)/i.exec(prompt);
  const skill = String(m?.[1] || '').toLowerCase();
  const guess = skill === 'diagnosing' ? 'bugfix' : skill === 'architecture' ? 'standard-dev-arch' : '';
  if (guess && flowOf(flows, guess)) return guess;
  return config.defaultFlow || 'standard-dev';
}

/** 自动启动失败时的兜底：一条可直接照抄的 start 命令，把「要不要启动」的判断压缩为零。 */
function buildStartDirective({ title, flowId }) {
  const cmd = `"${process.execPath}" "${process.argv[1]}" run flow-runner start ${flowId || 'standard-dev'} "${String(title || '').replace(/"/g, "'")}"`;
  return [
    '[aimux 流程机 · 强制] 用户触发了流程技能，但当前没有进行中的流程（项目级与宿主级都没有）。',
    `第一步——必须最先执行，先于任何清单/方案/提问/编码——在会话当前目录运行：\`${cmd}\``,
    title
      ? '需求已随上面命令给出 ⇒ 不要再追问澄清，直接启动。'
      : '提示词里提炼不出需求 ⇒ 只问 1 个问题（做什么+验收标准），得到回答后立即执行上面的 start。',
    '启动成功后按命令返回的步骤指引做第 1 步；之后每一步遵循对应技能里的流程门禁。',
  ].join('\n');
}

/**
 * 逐条提示词 hook（Claude Code / Z Code，UserPromptSubmit）。
 * 提示词触发了流程技能 ⇒ hook 直接自动启动一条新流程并注入第 1 步指引——提及即触发，
 * 不依赖 agent 自觉执行 start（取证：技能文本软指引下 agent 两次只跑 current 就收工）；
 * 同一作用域可同时多条流程并存（各条完全独立、互不干扰），已有进行中不再拦截新触发。
 * 未触发且有进行中流程 ⇒ 注入当前步骤面包屑；否则静默退出（讨论流程功能本身的
 * 正文提及不算触发）。永远 exit 0，绝不阻断会话。
 */
function makePromptHook(host) {
  return async ({ readStdin, store, config, stdout }) => {
    const raw = await readStdin({ timeoutMs: 2000 });
    let payload = null;
    try { payload = JSON.parse(raw); } catch { return 0; }
    try {
      if (config.enabled === false || config.injectBreadcrumb === false) return 0;
      const prompt = String(payload?.prompt ?? '').trim();
      if (!prompt) return 0;
      const triggered = MENTION_LINK.test(prompt) || MENTION_AT_START.test(prompt);
      if (prompt.startsWith('/') && !triggered) return 0; // 斜杠命令不打扰
      const cwd = payload?.cwd || process.cwd();
      // Claude-Code 系宿主（含 Z Code）在 payload 里带 session_id；衍生端可能用 camelCase
      const session = String(payload?.session_id || payload?.sessionId || '');
      const { flows } = loadFlows({ home: store?.home });
      if (!triggered) {
        const bc = buildBreadcrumb({ store, flows, cwd, host, config, session });
        if (bc?.text) {
          stdout.write(JSON.stringify({
            hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: bc.text },
          }));
          if (bc.announced) {
            logEvent(store?.home, 'hook', PLUGIN_ID, bc.multi > 1
              ? `注入步骤指引：${bc.multi} 条进行中流程（并列注入，完全独立）`
              : `注入步骤指引：${bc.flow.name} 第 ${bc.state.step + 1} 步 · ${bc.step.title}`, { host, cwd });
          }
        }
        return 0;
      }
      const title = capTitle(parseTrigger(prompt, flows).requirement);
      const flowId = pickFlowForMention(prompt, flows, config);
      const r = startRun({ store, flows, cwd, host: '', flowId, title, session, sessionHost: host });
      if (!r.ok) { // 极端情况（如并发撞库）⇒ 退回硬性指令，让 agent 自己执行
        stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: buildStartDirective({ title, flowId }) },
        }));
        logEvent(store?.home, 'hook', PLUGIN_ID, `自动启动失败（${r.error}），改为注入启动指令`, { host, cwd });
        return 0;
      }
      recordFlow(store, { cwd, action: 'start', detail: `${r.flow.name}（共 ${r.flow.steps.length} 步）`, note: title, step: 0, flowId: r.flow.id, run: r.runId || '' });
      stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext: [
            `[aimux 流程机] 检测到流程技能触发，已自动启动（无需再执行 start）：「${r.flow.name}」（模板 ${r.flow.id}）共 ${r.flow.steps.length} 步${title ? `——需求：${title}` : ''}（运行 ${r.runId}${session ? '，已绑定本会话——其它会话默认不注入本条' : ''}；同作用域可多条并存、完全独立——操作用 --run ${r.runId} 指定本条）`,
            renderStepBrief(r.flow, r.state, store?.home, config),
            '请立即按上方第 1 步指引开始工作。若本次提及并非要启动流程：运行 `aimux run flow-runner abort` 撤销（留痕）。换模板：abort 后用「提及 + 模板 id」重新触发（如 $aimux-flow-runner bugfix 修复…）。',
          ].join('\n\n'),
        },
      }));
      logEvent(store?.home, 'hook', PLUGIN_ID, `技能触发自动启动：${r.flow.name}（运行 ${r.runId}）${title ? `——${title}` : ''}`, { host, cwd });
    } catch (err) {
      logEvent(store?.home, 'error', PLUGIN_ID, `hook(${host}) 失败：${err?.message || err}`, { cwd: payload?.cwd });
    }
    return 0;
  };
}

/** 从命令 ctx 取flows与cwd，统一报错出口。 */
function ctxFlows(store) {
  return loadFlows({ home: store?.home });
}

/**
 * CLI 作用域解析：`--host <宿主id>` ⇒ 操作该宿主的全局流程（所有会话无论目录）；
 * 不带 ⇒ 操作当前目录的项目流程。返回给引擎的参数片段（{} 或 { host }）。
 */
function cliScope(flags) {
  const h = String(flags?.host || '').trim();
  return h ? { host: h } : {};
}

/**
 * 插件 API 的 body 契约：dashboard 的 readBody 已把 JSON 解析成对象
 * （解析失败给 {}）。容忍字符串以便脱离服务器直测；对象/数组原样用。
 */
function asObject(b) {
  if (b == null) return {};
  if (typeof b === 'string') {
    try { return JSON.parse(b || '{}'); } catch { return null; }
  }
  return typeof b === 'object' ? b : null;
}

export default {
  defaults,

  async planInstall({ host, level, scope, config = {} }) {
    if (level === 1 && host === 'claude-code') {
      return {
        effects: [
          { type: 'claude-hook', event: 'UserPromptSubmit', matcher: '', timeout: 10, scope, pluginCommand: 'hook:user-prompt' },
          { type: 'instructions', text: '流程机已就绪：aimux run flow-runner start [模板] <需求一句话> 启动（默认模板 standard-dev：拷问澄清→需求文档→详细设计→TDD 实现→测试用例→验证与评审；要架构步选 standard-dev-arch）。启动后每条提示词自动携带当前步骤面包屑；推进 aimux run flow-runner next——验证步自动跑项目测试门，失败停在该步，修复后再推进，--force --note "理由" 可人工放行（留痕）。作用域两种：默认挂项目目录（含子目录会话）；start --host claude-code 则挂整个宿主（该端所有会话无论目录，项目流程优先于宿主全局）。模板可自定义：$AIMUX_HOME/flows/<id>.json（同名覆盖内置），每步可配 skill 与 spec 契约。完成报告写入项目 .aimux/flow/，面板 /p/flow-runner 可视化操作。' },
        ],
      };
    }
    if (host === 'zcode') {
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: config.zcodeAuto === false
            ? '已注册 Z Code 本地插件 aimux@inline（重启后插件面板可见，内含流程机技能）。未开启「Z Code 全自动」：步骤面包屑由技能引导（Agent 自行判断）；重装时勾选后，每次发送前会自动注入当前步骤面包屑。'
            : '已注册 Z Code 本地插件 aimux@inline（重启后面板可见），并合并 UserPromptSubmit hook：流程进行中，每条提示词发送前自动注入当前步骤面包屑（无进行中流程时零打扰）。启动：aimux run flow-runner start [模板] <需求>（挂当前项目）；start --host zcode 挂整个 Z Code（所有会话无论目录）。推进：aimux run flow-runner next。' },
        ],
      };
    }
    if (host === 'cursor') {
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-flow-runner' },
          { type: 'instructions', text: '已安装用户级技能 aimux-flow-runner（~/.cursor/skills/，重启 Cursor 后生效）：教 Agent 遵循流程机纪律——启动后按当前步骤指引做事、完成一步执行 aimux run flow-runner next、不跳过验证门。说明：Cursor 的提示词 hook 只能拦截、不能注入（已在二进制核实），步骤面包屑由技能引导承载。' },
        ],
      };
    }
    if (host === 'kimi') {
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-flow-runner' },
          { type: 'instructions', text: '已安装 aimux-flow-runner 技能（config.toml → extra_skill_dirs，重启 Kimi 后生效）：教 Agent 遵循流程机纪律（按步骤指引做事、完成后 next 推进、不跳门）。Kimi 无提示词注入 hook，本端没有逐条面包屑。' },
        ],
      };
    }
    if (host === 'atlasbuddy') {
      // Verified in its official user guide: UserPromptSubmit can only block
      // (an allowing hook's stdout is discarded) and SessionStart stdout is
      // ignored — per-prompt breadcrumb injection is impossible, so the
      // steering skill carries the discipline, like Cursor/Kimi.
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-flow-runner' },
          { type: 'instructions', text: '已安装 aimux-flow-runner 技能（~/.atlas/skills/，新会话生效）：教 Agent 遵循流程机纪律——启动后按当前步骤指引做事、完成一步执行 aimux run flow-runner next、不跳过验证门。说明：该端的提示词 hook 只能拦截、不能注入上下文（官方文档明确），步骤面包屑由技能引导承载。流程机本身（状态机/验证门/报告/面板）经 CLI 照常可用：aimux run flow-runner start [模板] <需求> 启动，next 推进。' },
        ],
      };
    }
    if (host === 'trae') {
      // Trae 无 hook 层（本机核实：仅用户技能目录 ~/.trae-cn/skills 可用，
      // SKILL.md 约定与 Claude Code 相同）——与 Cursor/Kimi 同形态，技能引导承载纪律。
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-flow-runner' },
          { type: 'instructions', text: '已安装用户级技能 aimux-flow-runner（~/.trae-cn/skills/，重启 Trae 后生效）：教 Agent 遵循流程机纪律——启动后按当前步骤指引做事、完成一步执行 aimux run flow-runner next、不跳过验证门。Trae 无 hook 层，步骤面包屑由技能引导承载；流程机本身（状态机/验证门/报告/面板）经 CLI 照常可用：aimux run flow-runner start [模板] <需求> 启动，next 推进。' },
        ],
      };
    }
    if (host === 'acp') {
      return {
        effects: [
          { type: 'instructions', text: '已注册进 ACP 桥中间件链：任何经 aimux acp-bridge 驱动的 ACP agent，流程进行中时其提示词在转发前自动追加当前步骤面包屑（原文不动；无进行中流程零打扰）。桥下次启动时装配。启动：aimux run flow-runner start [模板] <需求>（挂当前项目）；start --host acp 挂整个 ACP 桥（所有经桥 agent 无论目录）。推进：aimux run flow-runner next。' },
        ],
      };
    }
    return {
      effects: [
        { type: 'instructions', text: '该宿主没有提示词 hook 与技能机制。流程机本身（状态机/验证门/报告）经 CLI 照常可用：aimux run flow-runner start [模板] <需求> 启动，next 推进；Agent 侧的步骤提醒可用 memory-sync 插件把流程纪律写进项目指令文件。' },
      ],
    };
  },

  commands: {
    /** Claude Code UserPromptSubmit hook（stdin JSON 协议）。 */
    'hook:user-prompt': makePromptHook('claude-code'),

    /** Z Code UserPromptSubmit hook（共享插件，zcodeAuto 模式；关闭后按停用处理）。 */
    async 'hook:zcode-prompt'(ctx) {
      if (ctx.config?.zcodeAuto === false) {
        return makePromptHook('zcode')({ ...ctx, config: { ...ctx.config, enabled: false } });
      }
      return makePromptHook('zcode')(ctx);
    },

    /**
     * 启动流程：aimux run flow-runner start [--host <宿主id>] [模板id] [需求一句话…]
     * 首个参数命中模板 id 则为模板，否则全部为需求描述；模板缺省 defaultFlow。
     * --host ⇒ 该宿主的全局流程（其所有会话无论目录都注入面包屑）；缺省按当前目录的项目流程。
     */
    async start({ argv, flags, store, config, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const args = [...argv];
      let flowId = '';
      if (args[0] && flowOf(flows, args[0])) flowId = args.shift();
      const title = String(flags.title || args.join(' ') || '').trim();
      const r = startRun({ store, flows, cwd, host: scope.host || '', flowId: flowId || config.defaultFlow || 'standard-dev', title });
      if (!r.ok) { stdout.write(`✗ ${r.error}\n`); return 1; }
      recordFlow(store, { cwd: scope.host ? hostKey(scope.host) : cwd, action: 'start', detail: `${r.flow.name}（共 ${r.flow.steps.length} 步）`, note: title, step: 0, flowId: r.flow.id, run: r.runId || '' });
      stdout.write(`流程已启动${scope.host ? `（宿主「${scope.host}」全局——该端所有会话生效）` : ''}：「${r.flow.name}」共 ${r.flow.steps.length} 步${title ? `——需求：${title}` : ''}\n运行 id：${r.runId}（同作用域可多条并存、完全独立互不干扰；多条时用 --run <id> 指定操作对象，runs 查看全部）\n\n${renderStepBrief(r.flow, r.state, store?.home, config)}\n`);
      return 0;
    },

    /** 当前步完整指引（Agent 按此做事）。--host <id> 看宿主全局流程；--run <id> 指定运行。 */
    async current({ flags, store, config, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const rs = resolveActiveRun({ store, flows, cwd, host: scope.host || '', run: flags.run });
      if (!rs.ok) { stdout.write(`${rs.error}\n`); return 1; }
      const state = rs.state;
      const flow = flowOf(flows, state.flow);
      if (!flow) { stdout.write(`流程模板已不存在：${state.flow}\n`); return 1; }
      const others = listRuns(store, flows)
        .filter((r) => r.status === 'active' && (r.runKey === rs.scopeKey || r.runKey.startsWith(`${rs.scopeKey}::`))).length - 1;
      stdout.write(`「${state.flowName || flow.name}」${state.runId ? `（运行 ${state.runId}）` : ''}${state.title ? `——需求：${state.title}\n` : '\n'}${renderStepBrief(flow, state, store?.home, config)}\n${others > 0 ? `\n另有 ${others} 条进行中流程（完全独立）：runs 列出全部，current/status/next/back/abort 带 --run <id> 查看或操作\n` : ''}`);
      return 0;
    },

    /** 推进：aimux run flow-runner next [--host <id>] [--run <id>] [--force --note 理由] */
    async next({ flags, store, config, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const key = scope.host ? hostKey(scope.host) : cwd;
      const force = Boolean(flags.force);
      const note = String(flags.note || '').trim();
      const r = advanceRun({
        store, flows, cwd, host: scope.host || '', run: flags.run, force, note,
        gateOptions: { timeoutMs: config.gateTimeoutMs, maxChars: config.gateOutputChars },
      });
      if (!r.ok && !r.blocked) { stdout.write(`✗ ${r.error}\n`); return 1; }
      if (r.blocked) {
        recordFlow(store, { cwd: key, action: 'gate-fail', detail: `${r.gate.command} → exit ${r.gate.exitCode}`, note: r.gate.output.slice(-300), step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
        stdout.write([
          `✗ 验证门未通过（fail-closed，停在第 ${r.state.step + 1} 步 · ${r.step.title}）`,
          `命令：${r.gate.command} → exit ${r.gate.exitCode}${r.gate.error ? `（${r.gate.error}）` : ''}`,
          r.gate.output ? `输出尾部：\n${r.gate.output}` : '',
          '',
          '修复后再执行 aimux run flow-runner next；确要放行：aimux run flow-runner next --force --note "理由"（留痕）',
          '',
        ].filter((x) => x !== '').join('\n'));
        return 1;
      }
      if (r.forced) {
        recordFlow(store, { cwd: key, action: 'force', detail: `第 ${r.from + 1} 步 · ${r.flow.steps[r.from]?.title || ''} 强制放行`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
      }
      if (r.finished) {
        recordFlow(store, { cwd: key, action: 'finish', detail: r.flow.name, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
        stdout.write(`✔ 流程「${r.flow.name}」已完成\n报告：${r.report}\n`);
        return 0;
      }
      recordFlow(store, { cwd: key, action: 'next', detail: `第 ${r.from + 1} 步 → 第 ${r.state.step + 1} 步 · ${r.step.title}`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
      stdout.write(`→ ${renderStepBrief(r.flow, r.state, store?.home, config)}\n`);
      return 0;
    },

    /** 回退一步：aimux run flow-runner back [--host <id>] [--run <id>] [--note 理由] */
    async back({ flags, store, config, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const key = scope.host ? hostKey(scope.host) : cwd;
      const note = String(flags.note || '').trim();
      const r = backRun({ store, flows, cwd, host: scope.host || '', run: flags.run, note });
      if (!r.ok) { stdout.write(`✗ ${r.error}\n`); return 1; }
      recordFlow(store, { cwd: key, action: 'back', detail: `回到第 ${r.state.step + 1} 步 · ${r.step.title}`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
      stdout.write(`← ${renderStepBrief(r.flow, r.state, store?.home, config)}\n`);
      return 0;
    },

    /** 中止流程：aimux run flow-runner abort [--host <id>] [--run <id>] [--note 理由] */
    async abort({ flags, store, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const key = scope.host ? hostKey(scope.host) : cwd;
      const note = String(flags.note || '').trim();
      const r = abortRun({ store, flows, cwd, host: scope.host || '', run: flags.run, note });
      if (!r.ok) { stdout.write(`✗ ${r.error}\n`); return 1; }
      const state0 = r.state;
      recordFlow(store, { cwd: key, action: 'abort', detail: `${state0?.flowName || ''}（停在第 ${(state0?.step ?? 0) + 1} 步）`, note, step: state0?.step, flowId: state0?.flow || '', run: state0?.runId || '' });
      stdout.write('流程已中止（留痕）。\n');
      return 0;
    },

    /** 列出全部进行中流程（id / 模板 / 进度 / 作用域）——各条完全独立，操作前先用这个找 id。 */
    async runs({ store, stdout }) {
      const { flows } = ctxFlows(store);
      const all = listRuns(store, flows).filter((r) => r.status === 'active');
      if (!all.length) { stdout.write('没有进行中的流程。\n'); return 0; }
      const lines = all.map((r) => {
        const scope = r.scope === 'host' ? `宿主:${r.host}` : r.cwd;
        return `${r.runId || '（旧）'}  「${r.flowName || r.flow}」 第 ${(r.step ?? 0) + 1}/${r.totalSteps} 步 · ${r.stepTitle}  [${scope}]${r.title ? `  ——${r.title}` : ''}`;
      });
      stdout.write(`${lines.join('\n')}\n\n各条完全独立——指定目标：next/back/abort/current/status --run <id>\n`);
      return 0;
    },

    /** 当前流程状态速览。--host <id> 看宿主全局流程；--run <id> 指定运行。 */
    async status({ flags, store, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const rs = resolveActiveRun({ store, flows, cwd, host: scope.host || '', run: flags.run });
      if (!rs.ok) { stdout.write(`${rs.error}。\n`); return 1; }
      const state = rs.state;
      const flow = flowOf(flows, state.flow);
      const marks = flow ? flow.steps.map((s, i) => {
        const cur = state.status === 'active' && i === state.step;
        const done = state.status !== 'active' || i < state.step;
        return `${cur ? '▶' : done ? '✓' : '·'} ${i + 1}.${s.title}${s.gate ? '（门）' : ''}`;
      }).join('  ') : '';
      stdout.write([
        `流程：${state.flowName || state.flow}${state.runId ? `（运行 ${state.runId}）` : ''}（${state.status === 'active' ? '进行中' : state.status === 'finished' ? '已完成' : '已中止'}）`,
        state.title ? `需求：${state.title}` : '',
        `进度：第 ${state.step + 1}/${flow ? flow.steps.length : '?'} 步 · ${state.stepTitle || flow?.steps?.[state.step]?.title || ''}`,
        marks,
        state.report ? `报告：${state.report}` : '',
      ].filter(Boolean).join('\n') + '\n');
      return 0;
    },

    /** 重出报告：进行中渲到 stdout；已完成打印路径并重渲。--host <id> 看宿主全局流程；--run <id> 指定运行。 */
    async report({ flags, store, stdout }) {
      const cwd = process.cwd();
      const { flows } = ctxFlows(store);
      const scope = cliScope(flags);
      const rs = resolveActiveRun({ store, flows, cwd, host: scope.host || '', run: flags.run });
      if (!rs.ok) { stdout.write(`${rs.error}。\n`); return 1; }
      const state = rs.state;
      const flow = flowOf(flows, state.flow);
      if (!flow) { stdout.write(`流程模板已不存在：${state.flow}\n`); return 1; }
      if (state.report) stdout.write(`报告文件：${state.report}\n\n`);
      stdout.write(renderReport(state, flow));
      return 0;
    },

    /** 列出可用模板（内置 + 自定义）。 */
    async list({ store, stdout }) {
      const { flows, errors } = ctxFlows(store);
      const lines = flows.map((f) => `${f.id}  「${f.name}」${f.steps.length} 步（${f.source}）：${f.steps.map((s) => s.title).join(' → ')}`);
      if (errors.length) lines.push('', ...errors.map((e) => `! ${e.file}：${e.error}`));
      lines.push('', `自定义模板目录：${flowsDir(store?.home || '')}`, '编辑模板：面板 /p/flow-runner「流程模板」卡（新建/编辑/删除），或直接改上述目录里的 <id>.json');
      stdout.write(lines.join('\n') + '\n');
      return 0;
    },
  },

  /**
   * ACP 桥中间件：与 hook 共用 buildBreadcrumb；注入方式是往 prompt 内容块
   * 尾部追加一个面包屑块——用户原文一个字符不动。无进行中流程 ⇒ null。
   */
  acp: {
    async onPrompt({ params, sessionId, cwd, ctx }) {
      try {
        if (ctx.config?.enabled === false || ctx.config?.injectBreadcrumb === false) return null;
        const blocks = Array.isArray(params?.prompt) ? params.prompt : [];
        const text = blocks
          .filter((b) => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text).join('\n').trim();
        if (!text || text.startsWith('/')) return null;
        const { flows } = loadFlows({ home: ctx.home });
        const bc = buildBreadcrumb({ store: ctx.store, flows, cwd: cwd || process.cwd(), host: 'acp', config: ctx.config, session: String(sessionId || '') });
        if (!bc?.text) return null;
        if (bc.announced) {
          logEvent(ctx.home, 'hook', PLUGIN_ID, bc.multi > 1
            ? `ACP 注入步骤指引：${bc.multi} 条进行中流程（并列注入，完全独立）`
            : `ACP 注入步骤指引：${bc.flow.name} 第 ${bc.state.step + 1} 步 · ${bc.step.title}`, { agent: ctx.agent, cwd });
        }
        return { ...params, prompt: [...blocks, { type: 'text', text: bc.text }] };
      } catch { return null; }
    },
  },

  /** Dashboard API routes: /api/p/flow-runner/<route> */
  async api(route, { query, body, store, config, clientConfig }) {
    if (route === 'summary') {
      const { flows, errors } = loadFlows({ home: store?.home });
      const runs = listRuns(store, flows);
      const records = (await store.readAll()).filter((r) => r.plugin === PLUGIN_ID && r.type === 'flow');
      const byAction = {};
      for (const r of records) byAction[r.action] = (byAction[r.action] || 0) + 1;
      const active = runs.filter((r) => r.status === 'active');
      // 启动面板的可选项目：进行中/历史流程的项目 + 记录里出现过的项目
      // （宿主全局流程的 host::<id> 键不是目录，不进目录候选）
      const projSet = new Set(runs.map((r) => r.cwd).filter(Boolean));
      for (const r of records) if (r.project && !r.project.startsWith('host::')) projSet.add(r.project);
      // 可选技能清单：技能库 + 插件随带（随带的不收录进库也可被步骤引用）
      const skills = listLibrary(store?.home).map((s) => ({ name: s.name, title: s.title, description: s.description, shipped: false }));
      try {
        for (const e of fs.readdirSync(PLUGIN_SKILLS_DIR, { withFileTypes: true })) {
          if (!e.isDirectory() || skills.some((s) => s.name === e.name)) continue;
          if (!fs.existsSync(path.join(PLUGIN_SKILLS_DIR, e.name, 'SKILL.md'))) continue;
          const meta = readSkillMeta(path.join(PLUGIN_SKILLS_DIR, e.name));
          skills.push({ name: e.name, title: meta.name || e.name, description: meta.description || '', shipped: true });
        }
      } catch { /* 随带技能目录缺失不致命 */ }
      return {
        status: 200,
        body: JSON.stringify({
          flows: flows.map((f) => ({
            id: f.id, name: f.name, description: f.description, source: f.source,
            fileExists: Boolean(store?.home) && fs.existsSync(flowFilePath(store.home, f.id)),
            steps: f.steps.map((s) => ({ id: s.id, title: s.title, skill: s.skill || '', gate: Boolean(s.gate) })),
          })),
          flowErrors: errors,
          skills,
          runs,
          stats: {
            active: active.length,
            finished: byAction.finish || 0,
            aborted: byAction.abort || 0,
            gateFails: byAction['gate-fail'] || 0,
          },
          projects: [...projSet].sort(),
          hosts: HOST_SCOPABLE,
          actionLabels: ACTION_LABELS,
        }),
      };
    }
    if (route === 'browse') {
      // 启动表单「浏览」目录选择器：只列子目录；路径运算全部留在服务端（页面脚本不碰分隔符）
      const raw = String(query.get('path') || '').trim();
      const base = raw ? path.resolve(raw) : process.cwd();
      let stat = null;
      try { stat = fs.statSync(base); } catch { /* 落到报错分支 */ }
      if (!stat || !stat.isDirectory()) {
        return { status: 200, body: JSON.stringify({ ok: false, error: `目录不存在或不可读：${base}` }) };
      }
      let dirs = [];
      try {
        dirs = fs.readdirSync(base, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .map((e) => e.name)
          .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
      } catch (err) {
        return { status: 200, body: JSON.stringify({ ok: false, error: `目录读取失败：${err && err.code ? err.code : String(err)}` }) };
      }
      return { status: 200, body: JSON.stringify({ ok: true, path: base, parent: path.dirname(base), dirs: dirs.slice(0, 500), truncated: dirs.length > 500 }) };
    }
    if (route === 'flow' && body === undefined) {
      // 编辑器取模板全文（含 guide/spec/gate 明细 + 每步生效契约预览）
      const { flows } = loadFlows({ home: store?.home });
      const flow = flowOf(flows, query.get('id') || '');
      if (!flow) return { status: 404, body: JSON.stringify({ ok: false, error: '模板不存在' }) };
      const steps = flow.steps.map((s) => {
        const resolvedSpec = resolveStepSpec(s, store?.home) || '';
        const specSource = String(s.spec || '').trim() ? 'inline'
          : String(s.specFile || '').trim() ? 'file'
            : resolvedSpec ? 'skill' : 'none';
        return { ...s, resolvedSpec, specSource };
      });
      return {
        status: 200,
        body: JSON.stringify({
          flow: { ...flow, steps },
          isBuiltin: isBuiltinFlowId(flow.id),
          fileExists: Boolean(store?.home) && fs.existsSync(flowFilePath(store.home, flow.id)),
        }),
      };
    }
    if (route === 'flow/save' && body !== undefined) {
      const b = asObject(body);
      if (!b) return { status: 400, body: JSON.stringify({ ok: false, error: 'body 不是合法 JSON' }) };
      if (!store?.home) return { status: 500, body: JSON.stringify({ ok: false, error: 'store 不可用' }) };
      const r = saveFlow(store.home, b.flow);
      if (!r.ok) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
      logEvent(store.home, 'info', PLUGIN_ID, `保存流程模板：${r.flow.id}（${r.flow.name}，${r.flow.steps.length} 步）${r.overridesBuiltin ? '——覆盖内置' : ''}`, {});
      return { status: 200, body: JSON.stringify({ ok: true, id: r.flow.id, overridesBuiltin: r.overridesBuiltin }) };
    }
    if (route === 'flow/upload-spec' && body !== undefined) {
      // 编辑器「契约文件上传」：文本写到 $AIMUX_HOME/flows/specs/，返回 specFile 相对路径
      const b = asObject(body);
      if (!b) return { status: 400, body: JSON.stringify({ ok: false, error: 'body 不是合法 JSON' }) };
      if (!store?.home) return { status: 500, body: JSON.stringify({ ok: false, error: 'store 不可用' }) };
      const rawName = path.basename(String(b.name || 'spec.md'));
      const safe = rawName.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '') || 'spec.md';
      const content = String(b.content ?? '');
      if (!content.trim()) return { status: 200, body: JSON.stringify({ ok: false, error: '文件内容为空' }) };
      if (content.length > 200000) return { status: 200, body: JSON.stringify({ ok: false, error: '文件过大（上限 200KB 文本）' }) };
      try {
        const dir = path.join(flowsDir(store.home), 'specs');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, safe), content);
        logEvent(store.home, 'info', PLUGIN_ID, `上传契约文件：specs/${safe}（${content.length} 字符）`, {});
        return { status: 200, body: JSON.stringify({ ok: true, relPath: `specs/${safe}` }) };
      } catch (err) {
        return { status: 500, body: JSON.stringify({ ok: false, error: `写入失败：${err?.message || err}` }) };
      }
    }
    if (route === 'flow/delete' && body !== undefined) {
      const b = asObject(body);
      if (!b) return { status: 400, body: JSON.stringify({ ok: false, error: 'body 不是合法 JSON' }) };
      if (!store?.home) return { status: 500, body: JSON.stringify({ ok: false, error: 'store 不可用' }) };
      const r = deleteFlow(store.home, b.id);
      if (!r.ok) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
      logEvent(store.home, 'info', PLUGIN_ID, `删除自定义流程模板：${b.id}${r.restoredBuiltin ? '——内置模板恢复生效' : ''}`, {});
      return { status: 200, body: JSON.stringify({ ok: true, restoredBuiltin: r.restoredBuiltin }) };
    }
    if (route === 'events') {
      const limit = Math.min(Number(query.get('limit')) || 100, 500);
      const ops = (await store.readAll())
        .filter((r) => r.plugin === PLUGIN_ID && r.type === 'flow')
        .slice(-limit)
        .reverse()
        .map((r) => ({
          ts: r.ts, host: r.host, project: r.project, action: r.action,
          detail: r.detail || '', note: r.context || '', step: r.step, flow: r.flow || '',
          run: r.run || '',
        }));
      return { status: 200, body: JSON.stringify({ ops, actionLabels: ACTION_LABELS }) };
    }
    if (route === 'action' && body !== undefined) {
      const b = asObject(body);
      if (!b) return { status: 400, body: JSON.stringify({ ok: false, error: 'body 不是合法 JSON' }) };
      const hostScope = String(b.host || '').trim();
      const cwd = String(b.cwd || '').trim();
      if (!hostScope && !cwd) return { status: 400, body: JSON.stringify({ ok: false, error: '缺少 cwd 或 host' }) };
      const { flows } = loadFlows({ home: store?.home });
      const note = String(b.note || '').trim();
      const runSel = String(b.run || '').trim();
      const host = 'dashboard';
      const key = hostScope ? hostKey(hostScope) : cwd;
      // 宿主全局流程从面板推进时，门/报告的落点取该流程最近播报时 Agent 实际工作的目录
      // （面包屑在每步首次播报时把 cwd 记进 state.lastCwd）；没有则退到面板进程目录
      const rs0 = resolveActiveRun({ store, flows, cwd: cwd || process.cwd(), host: hostScope, run: runSel });
      const workCwd = hostScope ? (String(rs0.state?.lastCwd || '').trim() || process.cwd()) : cwd;
      if (b.action === 'start') {
        const r = startRun({ store, flows, cwd: workCwd, host: hostScope, flowId: String(b.flowId || config.defaultFlow || 'standard-dev'), title: b.title });
        if (!r.ok) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
        recordFlow(store, { cwd: key, host, action: 'start', detail: `${r.flow.name}（共 ${r.flow.steps.length} 步）`, note: r.state.title, step: 0, flowId: r.flow.id, run: r.state.runId || '' });
        return { status: 200, body: JSON.stringify({ ok: true, state: r.state }) };
      }
      if (b.action === 'focus') {
        return { status: 200, body: JSON.stringify({ ok: false, error: '聚焦机制已移除——各流程完全独立，用 --run <id> / 卡片按钮直接操作目标运行' }) };
      }
      if (b.action === 'next') {
        const force = Boolean(b.force);
        // 逐步确认门：面板点「推进」即用户确认，缺 note 时补默认确认语，避免被引擎拦
        const advNote = note || '用户在面板点「推进」确认';
        const r = advanceRun({ store, flows, cwd: workCwd, host: hostScope, run: runSel, force, note: advNote, gateOptions: { timeoutMs: config.gateTimeoutMs, maxChars: config.gateOutputChars } });
        if (!r.ok && !r.blocked) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
        if (r.blocked) {
          recordFlow(store, { cwd: key, host, action: 'gate-fail', detail: `${r.gate.command} → exit ${r.gate.exitCode}`, note: r.gate.output.slice(-300), step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
          return { status: 200, body: JSON.stringify({ ok: false, blocked: true, error: `验证门未通过：${r.gate.command} → exit ${r.gate.exitCode}`, gate: { command: r.gate.command, exitCode: r.gate.exitCode, output: r.gate.output } }) };
        }
        if (r.forced) recordFlow(store, { cwd: key, host, action: 'force', detail: `第 ${r.from + 1} 步 · ${r.flow.steps[r.from]?.title || ''} 强制放行`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
        if (r.finished) {
          recordFlow(store, { cwd: key, host, action: 'finish', detail: r.flow.name, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
          return { status: 200, body: JSON.stringify({ ok: true, finished: true, report: r.report }) };
        }
        recordFlow(store, { cwd: key, host, action: 'next', detail: `第 ${r.from + 1} 步 → 第 ${r.state.step + 1} 步 · ${r.step.title}`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
        return { status: 200, body: JSON.stringify({ ok: true, state: r.state }) };
      }
      if (b.action === 'back') {
        const r = backRun({ store, flows, cwd: workCwd, host: hostScope, run: runSel, note });
        if (!r.ok) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
        recordFlow(store, { cwd: key, host, action: 'back', detail: `回到第 ${r.state.step + 1} 步 · ${r.step.title}`, note, step: r.state.step, flowId: r.flow.id, run: r.state.runId || '' });
        return { status: 200, body: JSON.stringify({ ok: true, state: r.state }) };
      }
      if (b.action === 'abort') {
        const r = abortRun({ store, flows, cwd: workCwd, host: hostScope, run: runSel, note });
        if (!r.ok) return { status: 200, body: JSON.stringify({ ok: false, error: r.error }) };
        recordFlow(store, { cwd: key, host, action: 'abort', detail: `${r.state?.flowName || ''}（停在第 ${(r.state?.step ?? 0) + 1} 步）`, note, step: r.state?.step, flowId: r.state?.flow || '', run: r.state?.runId || '' });
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      return { status: 400, body: JSON.stringify({ ok: false, error: `未知 action：${b.action}` }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  },

  page: {
    title: '流程机',
    async html({ config } = {}) { return renderFlowPage({ config }); },
  },
};
