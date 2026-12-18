/**
 * permission-gate dashboard page on the shared page shell：权限判定的
 * 统计（放行/拒绝/转人工构成、按 kind / agent / 原因）与最近判定明细，
 * 外加模式切换（常规 / Plan）与生效规则速览。同 prompt-polish 一套惯例：
 * 同源 fetch、textContent 渲染不可信字符串、30s 自动刷新。
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';
import { PLAN_DENY_KINDS } from './evaluate.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CSS = `
.filters { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.filters button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); cursor: pointer; font-family: inherit; }
.filters button[aria-pressed="true"] { background: var(--accent); color: #fff; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.pill.allow { background: var(--ok-soft); color: var(--ok); }
.pill.reject { background: var(--err-soft); color: var(--err); }
.pill.ask { background: var(--accent-soft); color: var(--accent); }
.mode-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.mode-row .seg { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.mode-row .seg button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); cursor: pointer; font-family: inherit; }
.mode-row .seg button[aria-pressed="true"] { background: var(--accent); color: #fff; }
.mode-msg { font-size: 12px; color: var(--err); min-height: 14px; }
.rule-sec { font-size: 12px; color: var(--text-3); font-weight: 600; margin: 10px 0 4px; }
.rule-sec:first-child { margin-top: 2px; }
.chip { display: inline-block; padding: 1px 8px; border-radius: 6px; font-size: 11.5px; background: var(--bg); border: 1px solid var(--border); color: var(--text-2); margin: 0 4px 4px 0; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.chip.ok { color: var(--ok); border-color: transparent; background: var(--ok-soft); }
.chip.err { color: var(--err); border-color: transparent; background: var(--err-soft); }
.pv { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11.5px; color: var(--text-2); display: inline-block; max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
.dt { color: var(--text-3); font-size: 12px; display: inline-block; max-width: 280px; }
`;

const chipList = (list, cls) => {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return '<span class="hint">（空）</span>';
  return arr.map((x) => `<span class="chip ${cls}">${esc(x)}</span>`).join('');
};

const BODY = (config = {}) => `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>权限门禁</h1>
      <div class="sub">ACP 桥协议层权限判定 · 规则自动放行/拒绝，无命中转人工 · 跨所有经桥 agent 统一生效 · 数据仅在本机</div>
    </div>
    <div class="spacer"></div>
    <div class="filters" role="group" aria-label="统计周期">
      <button data-period="today" aria-pressed="true">今日</button>
      <button data-period="week">本周</button>
      <button data-period="month">本月</button>
      <button data-period="all">全部</button>
    </div>
  </div>

  <div id="content">
    <div class="tiles">
      <div class="tile hero"><div class="lbl">权限请求</div><div class="num" id="kTotal">–</div><div class="sub2">经桥的每次判定（含转人工）</div></div>
      <div class="tile"><div class="lbl">自动放行</div><div class="num" id="kAllow">–</div><div class="sub2" id="kAllowRate">–</div></div>
      <div class="tile"><div class="lbl">自动拒绝</div><div class="num" id="kReject">–</div><div class="sub2">含 Plan 模式拦截</div></div>
      <div class="tile"><div class="lbl">转人工</div><div class="num" id="kAsk">–</div><div class="sub2">客户端照常弹窗决定</div></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>运行模式</h2><div class="hint">写入 state 文件，桥内下一次权限请求即生效（不用重启桥）· Plan 模式自动拒绝 ${esc(PLAN_DENY_KINDS.join(' / '))} 类操作——逼 agent 先出计划再动手，只读与思考不受影响</div></div></div>
      <div class="mode-row">
        <div class="seg" role="group" aria-label="运行模式">
          <button data-mode="off">常规</button>
          <button data-mode="plan">Plan 模式</button>
        </div>
        <span id="modeNow" class="hint">当前：–</span>
        <span class="mode-msg" id="modeMsg"></span>
      </div>
    </div>

    <div class="card">
      <div class="head"><div><h2>生效规则</h2><div class="hint">按 plugins.permission-gate.* 配置渲染 · 模式为命令/标题/路径的小写子串匹配 · 判定顺序：拒绝模式 → 拒绝 kind → Plan → 放行模式 → 放行 kind → 转人工 · 改配置：aimux 配置文件</div></div></div>
      <div class="rule-sec">自动放行的工具 kind</div>
      <div>${chipList(config.autoAllowKinds, 'ok')}</div>
      <div class="rule-sec">自动拒绝的工具 kind</div>
      <div>${chipList(config.autoDenyKinds, 'err')}</div>
      <div class="rule-sec">放行模式（子串）</div>
      <div>${chipList(config.allowPatterns, 'ok')}</div>
      <div class="rule-sec">拒绝模式（子串）</div>
      <div>${chipList(config.denyPatterns, 'err')}</div>
    </div>

    <div class="card">
      <div class="head"><div><h2>按工具 kind</h2><div class="hint">哪类操作在要权限、门禁怎么处理</div></div></div>
      <div id="kindBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>按 agent</h2><div class="hint">各经桥 agent 的判定分布</div></div></div>
      <div id="hostBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>判定理由</h2><div class="hint">回答「这条为什么是放行/拒绝/转人工」</div></div></div>
      <div id="reasonBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>最近判定</h2><div class="hint">最近 100 条 · 请求内容只保留前缀（长度随 plugins.permission-gate.previewChars）· 仅存本机</div></div></div>
      <div id="recentBody" style="overflow-x:auto"></div>
    </div>

    <div class="foot-note">aimux plugin: permission-gate · 全部数据仅存于本机 AIMUX_HOME 目录 · 每 30s 自动刷新</div>
  </div>
</div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var API = '/api/p/permission-gate';
  var state = { period: 'today', mode: 'off' };
  var KIND_LABELS = { read: '读取', edit: '编辑', delete: '删除', move: '移动', search: '搜索', execute: '执行', think: '思考', fetch: '抓取', other: '其它' };
  var REASON_LABELS = {
    'disabled': '插件已禁用', 'deny-pattern': '命中拒绝模式', 'deny-kind': 'kind 在拒绝清单',
    'plan-mode': 'Plan 模式拦截', 'allow-pattern': '命中放行模式', 'allow-kind': 'kind 在放行清单',
    'no-rule': '无命中规则', 'no-allow-option': 'agent 未提供放行选项', 'no-reject-option': 'agent 未提供拒绝选项'
  };

  function div(cls, text) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  }
  function fmtTs(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function pct(x) { return (x * 100).toFixed(1) + '%'; }
  function kindLabel(k) { return (KIND_LABELS[k] || k) + '（' + k + '）'; }
  function reasonLabel(r) { return REASON_LABELS[r] || r || '—'; }
  function agentLabel(h) { return String(h || '').indexOf('acp:') === 0 ? String(h).slice(4) : String(h || '—'); }
  function tableFrom(head, rows) {
    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var trh = document.createElement('tr');
    head.forEach(function (h) { var th = document.createElement('th'); th.textContent = h; trh.appendChild(th); });
    thead.appendChild(trh); table.appendChild(thead);
    var tbody = document.createElement('tbody');
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      r.forEach(function (c) {
        var td = document.createElement('td');
        if (c && c.nodeType) td.appendChild(c); else td.textContent = c;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return table;
  }
  function pill(action) {
    var s = document.createElement('span');
    var label = action === 'allow' ? '自动放行' : action === 'reject' ? '自动拒绝' : '转人工';
    s.className = 'pill ' + (action === 'allow' || action === 'reject' ? action : 'ask');
    s.textContent = label;
    return s;
  }

  function renderMode(mode, source) {
    state.mode = mode === 'plan' ? 'plan' : 'off';
    Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === state.mode ? 'true' : 'false');
    });
    document.getElementById('modeNow').textContent =
      '当前：' + (state.mode === 'plan' ? 'Plan 模式（拒绝写入与执行）' : '常规') +
      ' · 来源：' + (source === 'state' ? '面板/命令切换' : '配置默认');
  }

  function renderSummary(s) {
    document.getElementById('kTotal').textContent = String(s.total || 0);
    document.getElementById('kAllow').textContent = String(s.allow || 0);
    document.getElementById('kAllowRate').textContent = s.total ? '占请求 ' + pct((s.allow || 0) / s.total) : '占请求 –';
    document.getElementById('kReject').textContent = String(s.reject || 0);
    document.getElementById('kAsk').textContent = String(s.ask || 0);
    renderMode(s.mode, s.modeSource);

    var kb = document.getElementById('kindBody');
    kb.innerHTML = '';
    var kinds = Object.keys(s.byKind || {}).sort(function (a, b) { return s.byKind[b].total - s.byKind[a].total; });
    if (!kinds.length) {
      kb.appendChild(div('empty', '暂无记录——agent 经桥请求权限时会逐条判定'));
    } else {
      kb.appendChild(tableFrom(['kind', '请求', '放行', '拒绝', '转人工'], kinds.map(function (k) {
        var v = s.byKind[k];
        return [kindLabel(k), String(v.total), String(v.allow || 0), String(v.reject || 0), String(v.ask || 0)];
      })));
    }

    var hb = document.getElementById('hostBody');
    hb.innerHTML = '';
    var hosts = Object.keys(s.byHost || {}).sort(function (a, b) { return s.byHost[b].total - s.byHost[a].total; });
    if (!hosts.length) {
      hb.appendChild(div('empty', '暂无记录'));
    } else {
      hb.appendChild(tableFrom(['agent', '请求', '放行', '拒绝', '转人工'], hosts.map(function (h) {
        var v = s.byHost[h];
        return [agentLabel(h), String(v.total), String(v.allow || 0), String(v.reject || 0), String(v.ask || 0)];
      })));
    }

    var rb = document.getElementById('reasonBody');
    rb.innerHTML = '';
    var reasons = Object.keys(s.byReason || {}).map(function (k) {
      return { code: k, count: s.byReason[k] };
    }).sort(function (a, b) { return b.count - a.count; });
    if (!reasons.length) {
      rb.appendChild(div('empty', '暂无记录'));
    } else {
      rb.appendChild(tableFrom(['理由', '次数', '占比'], reasons.map(function (r) {
        return [reasonLabel(r.code), String(r.count), pct(r.count / Math.max(1, s.total))];
      })));
    }
  }

  function renderRecent(ops, plabels) {
    var body = document.getElementById('recentBody');
    body.innerHTML = '';
    if (!ops.length) {
      body.appendChild(div('empty', '暂无判定记录——装到 acp 宿主后，经桥 agent 的每次权限请求都会列在这里'));
      return;
    }
    body.appendChild(tableFrom(['时间', 'agent', 'kind', '判定', '理由', '请求内容', '选中选项'], ops.map(function (o) {
      var proj = (plabels && plabels[o.project]) || o.project || '';
      var pv = document.createElement('span');
      pv.className = 'pv';
      pv.textContent = o.preview || '—';
      if (o.preview) pv.title = (o.preview || '') + (proj ? ' · ' + proj : '');
      var dt = document.createElement('span');
      dt.className = 'dt';
      dt.textContent = reasonLabel(o.reason) + (o.detail ? '：' + o.detail : '');
      return [fmtTs(o.ts), agentLabel(o.host), o.kind || 'other', pill(o.action), dt, pv, o.optionId || '—'];
    })));
  }

  function loadMode() {
    fetch(API + '/mode').then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.mode) renderMode(j.mode, j.source);
    }).catch(function () { /* 模式读取失败不阻断统计 */ });
  }

  /* 自动刷新静默化：payload 签名没变就不动 DOM（30s 轮询大多无变化，整页重绘=暗+抖） */
  var lastSummarySig = '';
  var lastRecentSig = '';
  function load() {
    fetch(API + '/summary?period=' + state.period).then(function (r) { return r.json(); }).then(function (s) {
      var sig = JSON.stringify(s);
      if (sig === lastSummarySig) return;
      lastSummarySig = sig;
      renderSummary(s);
    }).catch(function () { /* 摘要失败不阻断明细 */ });
    fetch(API + '/recent?limit=100').then(function (r) { return r.json(); }).then(function (j) {
      var sig = JSON.stringify(j);
      if (sig === lastRecentSig) return;
      lastRecentSig = sig;
      renderRecent(j.ops || [], j.projectLabels || {});
    }).catch(function (err) {
      var b = document.getElementById('recentBody');
      b.innerHTML = '';
      b.appendChild(div('empty', '数据加载失败：' + (err && err.message ? err.message : err)));
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (btn) {
    btn.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (b) { b.removeAttribute('aria-pressed'); });
      btn.setAttribute('aria-pressed', 'true');
      state.period = btn.getAttribute('data-period');
      load();
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (btn) {
    btn.addEventListener('click', function () {
      var want = btn.getAttribute('data-mode');
      if (want === state.mode) return;
      var msg = document.getElementById('modeMsg');
      msg.textContent = '';
      btn.disabled = true;
      fetch(API + '/mode', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-aimux-request': '1' },
        body: JSON.stringify({ mode: want }),
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) { renderMode(j.mode, 'state'); load(); }
        else { msg.textContent = (j && j.error) || '切换失败'; loadMode(); }
      }).catch(function (err) {
        msg.textContent = '切换失败：' + (err && err.message ? err.message : err);
        loadMode();
      }).finally(function () { btn.disabled = false; });
    });
  });

  loadMode();
  load();
  setInterval(load, 30000);
})();
</script>`;

export function renderGatePage({ config } = {}) {
  return pageShell({ title: '权限门禁', css: CSS, body: BODY(config || {}), script: SCRIPT });
}
