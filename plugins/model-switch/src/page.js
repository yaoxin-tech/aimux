/**
 * Model-switch dashboard page, restyled on the shared page shell (same design
 * tokens / components as the console). Server-rendered switch history —
 * no charts: a record table is the honest form for this data.
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';
import { disambiguateNames, repsFor } from '../../../src/client/lib/projectNames.js';

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// r.ts is a UTC ISO string — render in server-local time (server and viewer
// are the same machine for this localhost dashboard).
function fmtTsLocal(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts || '');
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtCompact(v) {
  v = Math.round(v || 0);
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(v);
}

const CSS = `
.state-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.state-card { background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
.state-card.empty { border-style: dashed; opacity: .75; }
.state-card .t { font-weight: 650; font-size: 13px; margin-bottom: 2px; }
.state-card .d { font-size: 11.5px; color: var(--text-3); margin-bottom: 8px; }
`;

export function renderSwitchPage({ events, states }) {
  // Collapse case/separator variants of the same project dir into one
  // identity, then disambiguate the survivors' display labels.
  const rep = repsFor([...events.map((r) => r.project), ...states.map((s) => s.project)].filter(Boolean));
  events = events.map((r) => ({ ...r, project: rep(r.project) }));
  states = states.map((s) => ({ ...s, project: rep(s.project) }));
  // Full paths stay the identity; short labels disambiguate same-name projects.
  const labels = disambiguateNames([
    ...events.map((r) => r.project).filter(Boolean),
    ...states.map((s) => s.project).filter(Boolean),
  ]);
  const projLabel = (p) => labels.get(p) || p || '';
  const rows = events.map((r) => `
    <tr>
      <td class="mono" style="font-size:11.5px">${esc(fmtTsLocal(r.ts))}</td>
      <td>${esc(r.trigger === 'pre-switch' ? '切换前压缩' : '状态卡片注入')}${r.error ? ` <span class="badge err" title="${esc(r.error)}">失败</span>` : ''}</td>
      <td>${esc(r.host || '')}</td>
      <td class="cmd" title="${esc(r.project || '')}">${esc(projLabel(r.project))}</td>
      <td class="num">${(r.originalChars || 0).toLocaleString('en-US')}</td>
      <td class="num">${(r.compressedChars || 0).toLocaleString('en-US')}</td>
      <td><span class="badge${r.measure === 'measured' ? ' acc' : ''}">${r.measure === 'measured' ? '实测' : '估算'}</span></td>
    </tr>`).join('');

  const cards = states.map((s) => `
    <div class="state-card">
      <div class="t" title="${esc(s.project || '')}">${esc(projLabel(s.project) || 'default')}</div>
      <div class="d">保存于 ${esc(fmtTsLocal(s.ts))}${s.from || s.to ? ` · ${esc(s.from || '?')} → ${esc(s.to || '?')}` : ''}</div>
      <pre class="pre-box">${esc(cardText(s))}</pre>
    </div>`).join('');

  // Projects with events but no saved state get a dashed placeholder card —
  // otherwise the 涉及项目 tile (event-driven) and this section (state-driven)
  // disagree with no explanation.
  const stateProjects = new Set(states.map((s) => s.project).filter(Boolean));
  const placeholders = [...new Set(events.map((r) => r.project).filter(Boolean))]
    .filter((p) => !stateProjects.has(p))
    .map((p) => `
    <div class="state-card empty">
      <div class="t" title="${esc(p)}">${esc(projLabel(p))}</div>
      <div class="d">尚无状态卡片</div>
      <pre class="pre-box">该项目只有注入/变更事件，还没有切换前压缩记录——Z Code 下次会话开始且检测到模型变更时会自动从上一会话 rollout 补建；也可手动 aimux run model-switch pre。</pre>
    </div>`).join('');

  const projects = new Set(events.map((r) => r.project).filter(Boolean));
  const savedTotal = events.reduce((sum, r) => sum + Math.max(0, (r.originalChars || 0) - (r.compressedChars || 0)), 0);
  const lastTs = events.length ? fmtTsLocal(events[0].ts) : '–'; // events arrive newest-first

  const body = `
<div class="wrap">
  <div class="pagehead">
    <div class="ph-title">
      <h1>Model Switch · 切换记录</h1>
      <div class="sub">决策级压缩与状态卡片注入历史 · 数据仅在本机</div>
    </div>
  </div>

  <div class="tiles">
    <div class="tile"><div class="lbl">切换事件</div><div class="num">${events.length}</div><div class="sub2">最近 100 条内</div></div>
    <div class="tile"><div class="lbl">涉及项目</div><div class="num">${projects.size}</div><div class="sub2">按项目目录区分</div></div>
    <div class="tile"><div class="lbl">累计压缩字符</div><div class="num">${esc(fmtCompact(savedTotal))}</div><div class="sub2">原始 − 卡片/压缩后</div></div>
    <div class="tile"><div class="lbl">最近一次</div><div class="num" style="font-size:14px">${esc(lastTs)}</div><div class="sub2">本机时间</div></div>
  </div>

  <div class="card">
    <div class="head"><div><h2>各项目最新状态卡片</h2><div class="hint">切换前自动保存的简报摘要；虚线卡片 = 只有事件、尚无状态卡片的项目</div></div></div>
    ${cards || placeholders ? `<div class="state-grid">${cards}${placeholders}</div>` : '<div class="empty">暂无状态卡片 — 首次模型切换后生成</div>'}
  </div>

  <div class="card">
    <div class="head"><div><h2>切换事件</h2><div class="hint">最近 100 条 · 压缩前后字符 / 口径</div></div></div>
    ${events.length ? `<div style="overflow-x:auto"><table>
      <thead><tr><th>时间</th><th>触发</th><th>宿主</th><th>项目</th><th class="num">原始字符</th><th class="num">压缩/卡片字符</th><th>口径</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : '<div class="empty">暂无切换事件</div>'}
  </div>

  <div class="foot-note">aimux plugin: model-switch · 全部数据仅存于本机 AIMUX_HOME 目录</div>
</div>`;

  return pageShell({ title: 'Model Switch · 切换记录', css: CSS, body });
}

function cardText(state) {
  const ex = state.extracted || {};
  const lines = [];
  if (ex.task) lines.push(`任务: ${ex.task}`);
  if (ex.conclusion) lines.push(`结论: ${ex.conclusion}`);
  if (ex.todos?.length) lines.push(`待办: ${ex.todos.join('；')}`);
  if (ex.folded?.length) lines.push(`已折叠工具输出: ${ex.folded.length} 条`);
  return lines.join('\n') || '(空)';
}
