/**
 * 项目工作日志（P1）：「项目是唯一组织
 * 身份，所有资产围绕它收敛」。各插件早已把事件落进 records.jsonl——
 * session-log 的会话开始/结束、model-switch 的切换存档/状态卡片、
 * prompt-polish 的澄清注入、permission-gate 的权限判定、token-saver 的
 * 节省量——本模块是纯读侧聚合：按项目时间线把它们拼成一页「这个项目今天
 * 发生了什么」（等价 Trellis 的 workspace journal，但不需要 agent 手写）。
 *
 * 项目身份统一为工作目录：session-log 记录带 cwd，其余插件 project 即 cwd；
 * repsFor 合并大小写/分隔符变体，disambiguateNames 出消歧短标签——与各
 * 插件面板同一口径。会话统计复用 session-log 的配对逻辑（collectSessions）。
 */

import { disambiguateNames, repsFor } from '../lib/projectNames.js';
import { collectSessions } from '../../../plugins/session-log/src/stats.js';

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

/** 本地日期键 yyyy-mm-dd（面板与本机同一台机器，与 session-log 的 dayKey 同口径）。 */
function dayKey(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts || '').slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const shortId = (s) => String(s || '').slice(0, 8);
const tok = (n) => `~${Number(n || 0).toLocaleString('en-US')} tok`;

/** 一条原始记录 → 时间线事件（null = 不进时间线，只进汇总）。 */
function toEvent(r, norm, labelOf) {
  const key = norm(r.cwd || r.project || '');
  const base = { ts: r.ts, project: key, label: labelOf(key), host: r.host || '' };
  switch (r.plugin) {
    case 'session-log': {
      if (r.type !== 'session') return null;
      const start = r.phase === 'start';
      return {
        ...base, type: 'session', tone: start ? 'ok' : '',
        title: start ? '会话开始' : '会话结束',
        detail: [
          start ? (r.source ? `来源 ${r.source}` : '') : (r.reason ? `原因 ${r.reason}` : ''),
          r.model || '', r.sessionId ? `会话 ${shortId(r.sessionId)}` : '',
        ].filter(Boolean).join(' · '),
      };
    }
    case 'model-switch': {
      if (r.type !== 'transcript' && r.type !== 'state-card') return null;
      const pre = r.type === 'transcript';
      return {
        ...base, type: 'switch', tone: r.error ? 'err' : '',
        title: r.error ? '切换记录失败' : (pre ? '切换前存档' : '状态卡片注入'),
        detail: r.error
          ? String(r.error).slice(0, 120)
          : [`${r.originalChars || 0} → ${r.compressedChars || 0} 字符`, r.savedTokens ? `省 ${tok(r.savedTokens)}` : '']
            .filter(Boolean).join(' · '),
      };
    }
    case 'prompt-polish': {
      if (r.action !== 'inject') return null; // 跳过只进汇总计数，时间线保持信噪比
      return {
        ...base, type: 'polish', tone: 'acc',
        title: '注入澄清提醒',
        detail: String(r.preview || '').slice(0, 80),
      };
    }
    case 'permission-gate': {
      if (r.type !== 'permission') return null;
      const kind = r.kind || 'other';
      if (r.action === 'allow') {
        return { ...base, type: 'gate', tone: 'ok', title: `权限自动放行 · ${kind}`, detail: String(r.preview || '').slice(0, 80) };
      }
      if (r.action === 'reject') {
        return {
          ...base, type: 'gate', tone: 'err', title: `权限自动拒绝 · ${kind}`,
          detail: [r.reason === 'plan-mode' ? 'Plan 模式' : '', String(r.preview || '').slice(0, 80)].filter(Boolean).join(' · '),
        };
      }
      return { ...base, type: 'gate', tone: 'warn', title: `权限转人工 · ${kind}`, detail: String(r.preview || '').slice(0, 80) };
    }
    case 'flow-runner': {
      if (r.type !== 'flow') return null;
      const MAP = {
        start: ['流程启动', 'ok'], next: ['步骤推进', ''], back: ['步骤回退', 'warn'],
        force: ['验证门强制放行', 'warn'], 'gate-fail': ['验证门拦截', 'err'],
        finish: ['流程完成', 'ok'], abort: ['流程中止', 'warn'],
      };
      const m = MAP[r.action];
      if (!m) return null;
      return {
        ...base, type: 'flow', tone: m[1],
        title: r.flow ? `${m[0]} · ${r.flow}` : m[0],
        detail: [r.detail, r.context].filter(Boolean).join(' · ').slice(0, 120),
      };
    }
    default:
      return null; // token-saver 只进汇总（逐条太密）；其余插件暂无事件映射
  }
}

/**
 * 聚合一个周期内的工作日志。
 * @returns { period, project, projects: [{key,label,…汇总}], kpis,
 *            days: [{day, events:[{ts,type,tone,project,label,host,title,detail}]}] }
 */
export async function buildJournal({ store, period = 'today', project = '' } = {}) {
  const records = await store.readAll();
  const start = periodStart(period);
  const inPeriod = start ? records.filter((r) => new Date(r.ts) >= start) : records;

  // 项目身份归一（大小写/分隔符变体合并），短标签消歧
  const keyOf = (r) => String(r.cwd || r.project || '');
  const rep = repsFor(records.map(keyOf).filter(Boolean));
  const norm = (k) => (k ? rep(k) : '');
  const labels = disambiguateNames([...new Set(inPeriod.map((r) => norm(keyOf(r))).filter(Boolean))]);
  const labelOf = (k) => labels.get(k) || k || '(未知项目)';

  // 汇总桶（按项目）
  const bucketOf = (k) => {
    if (!sum.has(k)) {
      sum.set(k, {
        key: k, label: labelOf(k),
        sessions: 0, minutes: 0, activeNow: 0,
        savedTokens: 0,
        polish: { injected: 0, skipped: 0 },
        gate: { allow: 0, reject: 0, ask: 0 },
      });
    }
    return sum.get(k);
  };
  const sum = new Map();

  // 会话统计复用 session-log 的配对口径（取全量再按本模块的日历周期过滤——
  // collectSessions 自身的 period 是滚动天数口径，与面板的日历周/月不同；
  // 「进行中」的会话不受周期限制，与其过滤语义一致）
  const sess = await collectSessions(store, { period: 'all' }).catch(() => ({ sessions: [] }));
  const sinceMs = start ? start.getTime() : 0;
  for (const s of (sess.sessions || []).filter((s) =>
    (s.active && !s.stale) || !sinceMs || Date.parse(s.startTs) >= sinceMs)) {
    const b = bucketOf(norm(s.cwd || ''));
    b.sessions += 1;
    b.minutes += Math.round((s.durationMs || 0) / 60000);
    if (s.active && !s.stale) b.activeNow += 1;
  }

  // 原始记录 → 汇总 + 时间线事件
  const events = [];
  for (const r of inPeriod) {
    const k = norm(keyOf(r));
    const b = bucketOf(k);
    if (r.plugin === 'prompt-polish') {
      if (r.action === 'inject') b.polish.injected += 1; else b.polish.skipped += 1;
    } else if (r.plugin === 'permission-gate' && r.type === 'permission') {
      if (r.action === 'allow') b.gate.allow += 1;
      else if (r.action === 'reject') b.gate.reject += 1;
      else b.gate.ask += 1;
    } else if (r.plugin === 'token-saver' || r.plugin === 'model-switch') {
      if (!r.skipped) b.savedTokens += r.savedTokens || 0;
    }
    const ev = toEvent(r, norm, labelOf);
    if (ev) events.push(ev);
  }

  // 时间线：新→旧，按天分组
  events.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  const filtered = (project ? events.filter((e) => e.project === project) : events).slice(0, 400);
  const byDay = new Map();
  for (const e of filtered) {
    const d = dayKey(e.ts);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(e);
  }
  const days = [...byDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, evs]) => ({ day, events: evs }));

  const projects = [...sum.values()]
    .filter((b) => b.key && (b.sessions || b.savedTokens || b.polish.injected || b.polish.skipped || b.gate.allow || b.gate.reject || b.gate.ask))
    .sort((a, b) => a.label.localeCompare(b.label));

  const pick = project ? sum.get(project) : null;
  const kpis = {
    sessions: pick ? pick.sessions : projects.reduce((n, b) => n + b.sessions, 0),
    minutes: pick ? pick.minutes : projects.reduce((n, b) => n + b.minutes, 0),
    activeNow: pick ? pick.activeNow : projects.reduce((n, b) => n + b.activeNow, 0),
    savedTokens: pick ? pick.savedTokens : projects.reduce((n, b) => n + b.savedTokens, 0),
    polishInjected: pick ? pick.polish.injected : projects.reduce((n, b) => n + b.polish.injected, 0),
    gate: pick ? pick.gate : projects.reduce((g, b) => ({
      allow: g.allow + b.gate.allow, reject: g.reject + b.gate.reject, ask: g.ask + b.gate.ask,
    }), { allow: 0, reject: 0, ask: 0 }),
  };

  return { period, project, projects, kpis, days };
}
