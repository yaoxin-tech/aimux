/**
 * permission-gate 的判定逻辑（纯函数；ACP 桥中间件与 check 命令共用）。
 *
 * 协议事实（v1/v2 schema 均已核实）：
 *   v1 请求 params: { sessionId, toolCall: { kind, title, rawInput, locations }, options }
 *   v2 请求 params: { sessionId, title, description?, subject?: {type:'command',command,cwd}
 *                     | {type:'tool_call',toolCall}, options }
 *   代答响应：v1 { outcome: { outcome:'selected', optionId } }；
 *            v2 { outcome: { optionId } }（v2 的 selected 无判别字段）
 *   option.kind: allow_once | allow_always | reject_once | reject_always | 其它
 *
 * 判定顺序：拒绝模式 → 拒绝 kind → Plan 模式 → 放行模式 → 放行 kind → 转人工。
 */

/** 写入类工具 kind（Plan 模式拒绝它们 + execute）。 */
export const WRITE_KINDS = ['edit', 'delete', 'move'];
export const PLAN_DENY_KINDS = [...WRITE_KINDS, 'execute'];

const ALLOW_OPTION_KINDS = ['allow_once', 'allow_always'];
const REJECT_OPTION_KINDS = ['reject_once', 'reject_always'];

/** v1/v2 两种请求形态归一成 { version, kind, text, paths }。 */
export function normalizeRequest(params) {
  // v1：顶层必有 toolCall（required）
  if (params?.toolCall && typeof params.toolCall === 'object') {
    const tc = params.toolCall;
    return {
      version: 1,
      kind: String(tc.kind || 'other'),
      text: [tc.title, safeJson(tc.rawInput)].filter(Boolean).join(' '),
      paths: (Array.isArray(tc.locations) ? tc.locations : []).map((l) => l?.path).filter(Boolean),
    };
  }
  // v2：subject 区分命令与工具调用；title/description 在顶层
  const sub = params?.subject;
  if (sub && (sub.type === 'command' || typeof sub.command === 'string')) {
    return {
      version: 2,
      kind: 'execute',
      text: [params?.title, sub.command].filter(Boolean).join(' '),
      paths: sub.cwd ? [String(sub.cwd)] : [],
    };
  }
  const tc = sub?.toolCall && typeof sub.toolCall === 'object' ? sub.toolCall : {};
  return {
    version: 2,
    kind: String(tc.kind || 'other'),
    text: [params?.title, params?.description, tc.title, safeJson(tc.rawInput)].filter(Boolean).join(' '),
    paths: (Array.isArray(tc.locations) ? tc.locations : []).map((l) => l?.path).filter(Boolean),
  };
}

function safeJson(v) {
  if (v == null) return '';
  try { return JSON.stringify(v); } catch { return String(v); }
}

/** 从 options 里按 kind 偏好挑 optionId（once 优先——最小授权）。 */
export function pickOption(options, kinds) {
  for (const k of kinds) {
    const hit = (Array.isArray(options) ? options : []).find((o) => o?.kind === k);
    if (hit?.optionId != null) return hit.optionId;
  }
  return null;
}

/** 代答响应帧，按请求版本塑形（v1 带判别字段，v2 不带）。 */
export function buildResponse(version, optionId) {
  return version === 1
    ? { outcome: { outcome: 'selected', optionId } }
    : { outcome: { optionId } };
}

const asList = (v) => (Array.isArray(v) ? v.map((x) => String(x).toLowerCase()).filter(Boolean) : []);

/**
 * Claude-Code 系 PreToolUse hook 载荷 → v2 请求形态（Z Code 门禁 hook 用）。
 * CC 工具名映射到 ACP kind 词汇表；execute 走 command subject，其余走 tool_call。
 */
export const CC_TOOL_KINDS = {
  Bash: 'execute', Shell: 'execute', Terminal: 'execute', run_terminal_cmd: 'execute',
  Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  Read: 'read', Grep: 'search', Glob: 'search', WebFetch: 'fetch', WebSearch: 'fetch',
};
export function ccPayloadToParams(p) {
  const tool = String(p?.tool_name || '');
  const input = p?.tool_input && typeof p.tool_input === 'object' ? p.tool_input : {};
  const kind = CC_TOOL_KINDS[tool] || 'other';
  if (kind === 'execute') {
    return {
      sessionId: String(p?.session_id || ''),
      title: `Bash: ${String(input.command || '').slice(0, 200)}`,
      subject: { type: 'command', command: String(input.command || ''), cwd: p?.cwd },
      options: [],
    };
  }
  const text = [input.file_path, input.path, input.pattern, input.url, input.query].filter(Boolean).join(' ');
  return {
    sessionId: String(p?.session_id || ''),
    title: `${tool} ${text}`.trim(),
    subject: { type: 'tool_call', toolCall: { kind, title: `${tool} ${text}`.trim(), rawInput: input } },
    options: [],
  };
}

/**
 * 评估一次权限请求。
 * @returns {{ decision:'allow'|'reject'|'ask', reason:string, detail:string,
 *             version:number, kind:string, text:string }}
 * reason: disabled | deny-pattern | deny-kind | plan-mode |
 *         allow-pattern | allow-kind | no-rule | no-<allow|reject>-option
 */
export function evaluatePermission(params, config = {}, mode = 'off') {
  const n = normalizeRequest(params);
  const base = { version: n.version, kind: n.kind, text: n.text };
  if (config.enabled === false) return { ...base, decision: 'ask', reason: 'disabled', detail: '插件已禁用' };

  const haystack = `${n.text} ${n.paths.join(' ')}`.toLowerCase();
  const denyPats = asList(config.denyPatterns);
  const allowPats = asList(config.allowPatterns);

  const denyHit = denyPats.find((p) => p && haystack.includes(p));
  if (denyHit) return { ...base, decision: 'reject', reason: 'deny-pattern', detail: `命中拒绝模式「${denyHit}」` };
  if (asList(config.autoDenyKinds).includes(n.kind)) {
    return { ...base, decision: 'reject', reason: 'deny-kind', detail: `kind ${n.kind} 在自动拒绝清单` };
  }
  if (mode === 'plan' && PLAN_DENY_KINDS.includes(n.kind)) {
    return { ...base, decision: 'reject', reason: 'plan-mode', detail: `Plan 模式：${n.kind} 类操作须先出计划` };
  }
  const allowHit = allowPats.find((p) => p && haystack.includes(p));
  if (allowHit) return { ...base, decision: 'allow', reason: 'allow-pattern', detail: `命中放行模式「${allowHit}」` };
  if (asList(config.autoAllowKinds).includes(n.kind)) {
    return { ...base, decision: 'allow', reason: 'allow-kind', detail: `kind ${n.kind} 在自动放行清单` };
  }
  return { ...base, decision: 'ask', reason: 'no-rule', detail: '无命中规则' };
}

/** 判定落地：挑不出对应 option 时降级转人工（宁可问人，不可错答）。 */
export function finalizeDecision(evald, params) {
  if (evald.decision === 'ask') return evald;
  const optionId = pickOption(params?.options, evald.decision === 'allow' ? ALLOW_OPTION_KINDS : REJECT_OPTION_KINDS);
  if (optionId == null) {
    return { ...evald, decision: 'ask', reason: `no-${evald.decision}-option`, detail: `agent 未提供${evald.decision === 'allow' ? '放行' : '拒绝'}选项` };
  }
  return { ...evald, optionId, respond: buildResponse(evald.version, optionId) };
}
