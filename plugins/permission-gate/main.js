/**
 * permission-gate plugin module (see src/client/sdk.js for the contract).
 *
 * 协议层统一权限门禁：agent 经 ACP 桥发起的每一次 session/request_permission，
 * 先在中间件里按规则判定——自动放行 / 自动拒绝 / 转人工（默认零打扰：
 * 不配任何规则时全部转人工，行为与裸桥一致）。判定结果直接代答回 agent，
 * 客户端（Zed/JetBrains…）的权限弹窗完全不出现；转人工的照常弹窗。
 *
 * 规则（判定顺序即优先级）：
 *   denyPatterns（子串，小写匹配命令/标题/路径）→ autoDenyKinds
 *   → Plan 模式（拒 edit/delete/move/execute，逼 agent 先出计划）
 *   → allowPatterns → autoAllowKinds → 转人工
 * 命中规则但 agent 没给对应选项（如只有 allow）时降级转人工——宁可问人。
 *
 * 模式（off/plan）存在 state 文件里，桥中间件每请求热读：面板或
 * `aimux run permission-gate mode plan` 切换后立刻生效，不用重启桥。
 *
 * 每次判定（含转人工与原因）写 records.jsonl，面板 /p/permission-gate 可见。
 * 点位：ACP 桥中间件（跨 agent）；zcode / claude-code / cursor / atlasbuddy 的
 * PreToolUse hook（CC 系 permissionDecision 输出；claude-code 为原生契约，
 * 其余待实测，失效退化为转人工）。其余宿主没有点位、禁止安装（该宿主的权限
 * 弹窗由各端自己的权限体系管理；kimi 的 deny-only hook 留作后续只读点位）。
 */

import { normalizeRequest, evaluatePermission, finalizeDecision, ccPayloadToParams, PLAN_DENY_KINDS } from './src/evaluate.js';
import { renderGatePage } from './src/page.js';
import { disambiguateNames, repsFor } from '../../src/client/lib/projectNames.js';
import { logEvent } from '../../src/client/log.js';

const PLUGIN_ID = 'permission-gate';

const defaults = {
  enabled: true,
  mode: 'off', // 兜底默认；面板/命令切换写 state 文件（优先级更高，桥热读）
  autoAllowKinds: [], // 例：['read', 'search', 'fetch', 'think']——只读类自动放行
  autoDenyKinds: [], //  例：['delete']——删除类一律自动拒绝
  allowPatterns: [], // 小写子串，命中命令/标题/路径即放行，如 ['npm test', 'git status']
  denyPatterns: [], //  小写子串，命中即拒绝，如 ['rm -rf', '--force', 'drop table']
  recordAsk: true, // 转人工的也记录（关掉后只记自动判定）
  previewChars: 80, // 记录里保留的请求文本前缀长度（仅存本机）
};

/** 模式解析：state 文件（面板/命令实时切换）优先，配置兜底。 */
function currentMode(store, config) {
  try {
    const st = store?.loadState(PLUGIN_ID, 'global');
    if (st && (st.mode === 'plan' || st.mode === 'off')) return { mode: st.mode, source: 'state' };
  } catch { /* state 读取失败用配置 */ }
  return { mode: config?.mode === 'plan' ? 'plan' : 'off', source: 'config' };
}

/** 记录一次判定（转人工也记，面板才看得见门禁到底拦了什么）。 */
function recordDecision(store, { host, cwd, evald, text, sessionId }) {
  try {
    store?.append({
      plugin: PLUGIN_ID, host, project: cwd || process.cwd(),
      trigger: 'permission', type: 'permission',
      action: evald.decision, reason: evald.reason || '', detail: evald.detail || '',
      context: evald.optionId || '', // 代答时选中的 optionId
      kind: evald.kind, sessionId: sessionId || '',
      promptChars: (text || '').length,
      preview: String(text || '').replace(/\s+/g, ' ').trim(),
      originalChars: 0, compressedChars: 0, measure: 'estimated',
      originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0,
    });
  } catch { /* 记录不能拖垮权限判定 */ }
}

/** CC 系 PreToolUse 门禁 hook 的共享实现（zcode/claude-code/cursor/atlasbuddy
 * 同一载荷形状）。转人工不输出——宿主走自己的权限确认（宁问人、不错放）。 */
function ccPermissionHandler(hostLabel) {
  return async ({ readStdin, store, config, stdout }) => {
    let payload = {};
    try { payload = JSON.parse((await readStdin()) || '{}'); } catch { return 0; }
    const cfg = config || defaults;
    const { mode } = currentMode(store, cfg);
    const params = ccPayloadToParams(payload);
    const evald = evaluatePermission(params, cfg, mode);
    const n = normalizeRequest(params);
    if (evald.decision !== 'ask' || cfg.recordAsk !== false) {
      recordDecision(store, { host: hostLabel, cwd: payload?.cwd, evald, text: n.text, sessionId: payload?.session_id });
    }
    if (evald.decision === 'ask') return 0;
    logEvent(store?.home, 'hook', PLUGIN_ID, `${hostLabel} 自动${evald.decision === 'allow' ? '放行' : '拒绝'}工具调用`, {
      kind: n.kind, reason: evald.reason, sessionId: payload?.session_id,
    });
    stdout.write(`${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: evald.decision === 'allow' ? 'allow' : 'deny',
        permissionDecisionReason: `aimux 门禁：${evald.detail}`,
      },
    })}\n`);
    return 0;
  };
}

/** 勾选对应 hook 时的说明文本（各 host 的落点与验证状态不同）。 */
function ccHookInstructions(host, scope) {
  const where = {
    'claude-code': scope === 'project' ? '项目 .claude/settings.json' : '~/.claude/settings.json',
    cursor: scope === 'project' ? '项目 .cursor/hooks.json' : '~/.cursor/hooks.json',
    atlasbuddy: scope === 'project' ? '项目 .atlas/hooks/aimux-permission-gate.json' : '~/.atlas/hooks/aimux-permission-gate.json',
  }[host];
  const verify = {
    'claude-code': 'permissionDecision 是 Claude Code 的原生契约（文档明确）——直接生效。',
    cursor: '⚠ 待验证：cursor 是否执行 permissionDecision 输出（updatedInput 已在二进制核实）——失效则全部转人工，不会错放。',
    atlasbuddy: '⚠ 待验证：该端是否执行 permissionDecision 输出（updatedInput 官方文档核实）——失效则全部转人工，不会错放。',
  }[host];
  return [
    '已接入权限门禁（PreToolUse hook，与 ACP 桥同一套判定规则）：',
    `1) hook 已写入 ${where}——每次工具调用前先过门禁（新会话生效）。`,
    '2) 判定顺序：denyPatterns → autoDenyKinds → Plan 模式 → allowPatterns → autoAllowKinds → 转人工；',
    '   转人工时该宿主照常走自己的权限确认。模式切换：面板 /p/permission-gate',
    '   或 aimux run permission-gate mode plan，state 热读、下一次调用即生效。',
    `3) ${verify}`,
  ].join('\n');
}

export default {
  defaults,

  /** Declarative install plan; the client applies + records + reverses it. */
  async planInstall({ host, level, scope, config }) {
    if (host === 'acp') {
      // ACP 桥：中间件链由桥进程启动时按安装记录装配，不落任何宿主文件。
      return {
        effects: [
          { type: 'instructions', text: '已注册进 ACP 桥中间件链：任何经 aimux acp-bridge 驱动的 ACP agent（Gemini CLI / Kimi CLI / Claude Code 适配器 / Codex / OpenCode），其权限请求先经本插件判定——按规则自动放行/拒绝（代答回 agent，客户端无感），无命中规则时转人工（客户端照常弹窗）。默认零规则起步、全转人工；在面板 /p/permission-gate 或 aimux 配置里加规则。桥还没接进客户端的话：aimux acp-setup --client zed --agent "gemini --acp"。' },
        ],
      };
    }
    if (host === 'zcode') {
      if (config?.zcodeAuto === false) {
        return {
          blocked: '未勾选 Z Code 门禁 hook 后该宿主没有其它生效点位——请勾选重装，或装到 acp 宿主',
          effects: [{ type: 'instructions', text: 'Z Code 上本插件的唯一点位是 PreToolUse 门禁 hook（安装时勾选「Z Code 门禁 hook」）。' }],
        };
      }
      // Z Code 是 CC 派生：PreToolUse hook 已验证支持 updatedInput（token-saver
      // 同款机制）；permissionDecision 输出是否被 zcode 执行尚待实测——失效时
      // 退化为全部转人工（zcode 照常弹自己的确认），不会错放。
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: [
            'Z Code 已接入权限门禁（PreToolUse hook，与 token-saver 同一机制）：',
            '1) 共享插件 aimux@inline 的 hooks.json 已合并本插件片段——Z Code 每次工具调用前先问门禁',
            '   （新会话生效；若安装时 Z Code 在运行，请完全退出再装，避免退出时覆盖配置）。',
            '2) 判定规则与 ACP 桥同一套：denyPatterns → autoDenyKinds → Plan 模式 → allowPatterns',
            '   → autoAllowKinds → 转人工。模式切换：面板 /p/permission-gate 或',
            '   aimux run permission-gate mode plan，state 热读、下一次调用即生效。',
            '3) 放行/拒绝经 hook 的 permissionDecision 输出回给 Z Code；转人工时 zcode 走自己的确认。',
            '⚠ 待验证：zcode 是否执行 PreToolUse 的 permissionDecision 输出（updatedInput 已实测、',
            '   此项未测）——若不执行则全部退化为转人工（=现状，不会错放），试用后请反馈。',
          ].join('\n') },
        ],
      };
    }
    // Claude Code 原生 hook（permissionDecision 是文档契约）；cursor / atlasbuddy
    // 是 CC 兼容 hook 层（updatedInput 已各自核实，permissionDecision 待实测）。
    const CC_HOOK_HOSTS = {
      'claude-code': { type: 'claude-hook', option: 'claudeAuto', command: 'hook:claude-permission' },
      cursor: { type: 'cursor-hook', option: 'cursorAuto', command: 'hook:cursor-permission' },
      atlasbuddy: { type: 'atlas-hook', option: 'atlasAuto', command: 'hook:atlas-permission' },
    };
    const ccHost = CC_HOOK_HOSTS[host];
    if (ccHost && level === 1) {
      if (config?.[ccHost.option] === false) {
        return {
          blocked: `未勾选门禁 hook 后该宿主没有其它生效点位——请勾选重装，或装到 acp 宿主`,
          effects: [{ type: 'instructions', text: `该宿主上本插件的唯一点位是 PreToolUse 门禁 hook（安装时勾选）。` }],
        };
      }
      return {
        effects: [
          { type: ccHost.type, event: 'PreToolUse', matcher: '', timeout: 15, scope, pluginCommand: ccHost.command },
          { type: 'instructions', text: ccHookInstructions(host, scope) },
        ],
      };
    }
    return {
      // 该宿主没有任何可生效点位：声明 blocked，install/upgrade/preview 与
      // 接入矩阵统一拦截（装上只是空转记录）。原因同时作为 instructions 展示。
      blocked: 'permission-gate 在该宿主没有生效点位——可用点位：acp 桥中间件、zcode/claude-code/cursor/atlasbuddy 的 PreToolUse hook（该宿主的权限弹窗由各端自己的权限体系管理；kimi 的 hook 是 deny-only，后续可作为只读门禁点位）',
      effects: [
        { type: 'instructions', text: '本插件的生效点位：ACP 桥中间件（跨经桥 agent 统一门禁）；zcode / claude-code / cursor / atlasbuddy 的 PreToolUse hook（CC 兼容 permissionDecision 输出）。该宿主两者皆无——其权限弹窗由各端自己的权限体系管理（如 permissions.allow/deny 配置）。' },
      ],
    };
  },

  commands: {
    /**
     * 试判一次权限请求（不记录）：aimux run permission-gate check [--kind execute] <命令或标题…>
     * 用来验证规则写法——配的 denyPatterns 到底拦不拦得住这条命令。
     */
    async check({ argv, flags, store, config, stdout }) {
      const text = argv.join(' ') || String(flags.text || '');
      if (!text.trim()) {
        stdout.write('用法：aimux run permission-gate check [--kind execute|edit|read|…] <命令或标题…>\n');
        return 2;
      }
      const kind = String(flags.kind || 'execute');
      const options = [
        { optionId: 'allow-once', kind: 'allow_once' }, { optionId: 'allow-always', kind: 'allow_always' },
        { optionId: 'reject-once', kind: 'reject_once' }, { optionId: 'reject-always', kind: 'reject_always' },
      ];
      const params = kind === 'execute'
        ? { sessionId: 'check', title: text, subject: { type: 'command', command: text }, options }
        : { sessionId: 'check', title: text, subject: { type: 'tool_call', toolCall: { kind, title: text } }, options };
      const { mode, source } = currentMode(store, config);
      const evald = finalizeDecision(evaluatePermission(params, config, mode), params);
      const n = normalizeRequest(params);
      stdout.write(`模式：${mode === 'plan' ? 'Plan（拒写入与执行）' : '常规'}（来源：${source === 'state' ? '面板/命令切换' : '配置默认'}）\n`);
      stdout.write(`归一化：kind=${n.kind}，文本=${JSON.stringify(n.text.slice(0, 120))}\n`);
      const label = { allow: '自动放行', reject: '自动拒绝', ask: '转人工（客户端弹窗）' }[evald.decision];
      stdout.write(`判定：${label}（${evald.reason}——${evald.detail}）\n`);
      if (evald.respond) stdout.write(`代答：选中选项 ${evald.optionId}\n`);
      return 0;
    },

    /**
     * CC 系 PreToolUse 门禁 hook（各宿主的 hooks 注册入口）：stdin 收 CC hook
     * 载荷，stdout 仅在自动判定时输出 permissionDecision；转人工不输出。
     */
    'hook:zcode-permission': ccPermissionHandler('zcode'),
    'hook:claude-permission': ccPermissionHandler('claude-code'),
    'hook:cursor-permission': ccPermissionHandler('cursor'),
    'hook:atlas-permission': ccPermissionHandler('atlasbuddy'),

    /** 查看/切换模式：aimux run permission-gate mode [off|plan]（写 state 文件，桥热读即生效）。 */
    async mode({ argv, store, config, stdout }) {
      const want = String(argv[0] || '').toLowerCase();
      if (!want) {
        const { mode, source } = currentMode(store, config);
        stdout.write(`当前模式：${mode === 'plan' ? 'Plan（拒 edit/delete/move/execute）' : '常规 off'}（来源：${source === 'state' ? 'state 文件' : '配置默认'}）\n`);
        return 0;
      }
      if (want !== 'off' && want !== 'plan') {
        stdout.write('用法：aimux run permission-gate mode [off|plan]\n');
        return 2;
      }
      try {
        store?.saveState(PLUGIN_ID, 'global', { mode: want });
      } catch (err) {
        stdout.write(`写入模式失败：${err?.message || err}\n`);
        return 1;
      }
      stdout.write(`已切到 ${want === 'plan' ? 'Plan 模式：此后经桥的 agent 的 edit/delete/move/execute 权限请求一律自动拒绝（先出计划再动手）' : '常规模式'}。桥内下一次权限请求即生效，无需重启桥。\n`);
      return 0;
    },

    /** 门禁现状速览：模式 + 生效规则 + 最近判定数。 */
    async status({ store, config, stdout }) {
      const { mode, source } = currentMode(store, config);
      stdout.write(`permission-gate ${config?.enabled === false ? '已禁用（全部转人工）' : '启用中'}；模式 ${mode}（${source}）\n`);
      const list = (name, v) => stdout.write(`${name}：${Array.isArray(v) && v.length ? v.join('、') : '（空）'}\n`);
      list('自动放行 kind', config?.autoAllowKinds);
      list('自动拒绝 kind', config?.autoDenyKinds);
      list('放行模式', config?.allowPatterns);
      list('拒绝模式', config?.denyPatterns);
      try {
        const all = (await store.readAll()).filter((r) => r.plugin === PLUGIN_ID);
        const auto = all.filter((r) => r.action === 'allow' || r.action === 'reject').length;
        stdout.write(`累计判定 ${all.length} 次（自动 ${auto}，转人工 ${all.length - auto}）\n`);
      } catch { /* 记录读取失败无碍 */ }
      return 0;
    },
  },

  /**
   * ACP 桥中间件（装到 acp 宿主时生效）：agent 的 session/request_permission
   * 在这里被判定。自动放行/拒绝 → 返回 { respond } 代答（客户端无弹窗）；
   * 否则返回 null 透传给用户。判定记录 host 记作 acp:<agent名>。
   */
  acp: {
    async onPermission({ params, sessionId, cwd, ctx }) {
      const config = ctx.config || defaults;
      const { mode } = currentMode(ctx.store, config);
      const evald = finalizeDecision(evaluatePermission(params, config, mode), params);
      const n = normalizeRequest(params);
      if (evald.decision !== 'ask' || config.recordAsk !== false) {
        recordDecision(ctx.store, { host: `acp:${ctx.agent || 'agent'}`, cwd, evald, text: n.text, sessionId });
      }
      if (evald.respond) {
        logEvent(ctx.home, 'hook', PLUGIN_ID, `自动${evald.decision === 'allow' ? '放行' : '拒绝'}权限请求`, {
          agent: ctx.agent, kind: n.kind, reason: evald.reason, sessionId,
        });
        return { respond: evald.respond };
      }
      return null; // 转人工：客户端照常弹权限框
    },
  },

  /** Dashboard API routes: /api/p/permission-gate/<route> */
  async api(route, { query, body, store, config }) {
    if (route === 'mode') {
      if (body && typeof body.mode === 'string') {
        const want = body.mode.toLowerCase();
        if (want !== 'off' && want !== 'plan') {
          return { status: 400, body: JSON.stringify({ ok: false, error: 'mode 只能是 off 或 plan' }) };
        }
        try {
          store?.saveState(PLUGIN_ID, 'global', { mode: want });
          logEvent(store?.home, 'info', PLUGIN_ID, `模式切换：${want}`, { via: 'dashboard' });
          return { status: 200, body: JSON.stringify({ ok: true, mode: want }) };
        } catch (err) {
          return { status: 500, body: JSON.stringify({ ok: false, error: String(err?.message || err) }) };
        }
      }
      const { mode, source } = currentMode(store, config);
      return { status: 200, body: JSON.stringify({ mode, source, planDenyKinds: PLAN_DENY_KINDS }) };
    }
    if (route === 'summary') {
      const period = query.get('period') || 'all';
      const start = periodStart(period);
      const scoped = (await store.readAll())
        .filter((r) => r.plugin === PLUGIN_ID)
        .filter((r) => !start || new Date(r.ts) >= start);
      const byKind = {};
      const byReason = {};
      const byHost = {};
      let allow = 0; let reject = 0; let ask = 0;
      for (const r of scoped) {
        if (r.action === 'allow') allow += 1;
        else if (r.action === 'reject') reject += 1;
        else ask += 1;
        const k = r.kind || 'other';
        if (!byKind[k]) byKind[k] = { total: 0, allow: 0, reject: 0, ask: 0 };
        byKind[k].total += 1; byKind[k][r.action === 'allow' || r.action === 'reject' ? r.action : 'ask'] += 1;
        const rs = r.reason || 'unknown';
        byReason[rs] = (byReason[rs] || 0) + 1;
        const h = r.host || 'unknown';
        if (!byHost[h]) byHost[h] = { total: 0, allow: 0, reject: 0, ask: 0 };
        byHost[h].total += 1; byHost[h][r.action === 'allow' || r.action === 'reject' ? r.action : 'ask'] += 1;
      }
      const { mode, source } = currentMode(store, config);
      return {
        status: 200,
        body: JSON.stringify({
          period, total: scoped.length, allow, reject, ask,
          byKind, byReason, byHost, mode, modeSource: source,
          enabled: config?.enabled !== false,
          rules: {
            autoAllowKinds: config?.autoAllowKinds || [],
            autoDenyKinds: config?.autoDenyKinds || [],
            allowPatterns: config?.allowPatterns || [],
            denyPatterns: config?.denyPatterns || [],
          },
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
          ts: r.ts, host: r.host, project: r.project, kind: r.kind || 'other',
          action: r.action, reason: r.reason || '', detail: r.detail || '',
          optionId: r.context || '', sessionId: r.sessionId || '',
          preview: String(r.preview || '').slice(0, Number.isFinite(config?.previewChars) ? config.previewChars : 80),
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
    title: '权限门禁',
    async html({ config } = {}) { return renderGatePage({ config }); },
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
