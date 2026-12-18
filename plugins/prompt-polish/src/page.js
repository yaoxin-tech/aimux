/**
 * prompt-polish dashboard page on the shared page shell：澄清提醒的
 * 评估统计（注入/跳过/原因构成）与最近评估明细。同 session-log 页一套惯例：
 * 同源 fetch、textContent 渲染不可信字符串、30s 自动刷新。
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';
import { buildInjection, buildSessionSteer } from './evaluate.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CSS = `
.filters { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.filters button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); cursor: pointer; font-family: inherit; }
.filters button[aria-pressed="true"] { background: var(--accent); color: #fff; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
.pill.inj { background: var(--ok-soft); color: var(--ok); }
.pill.skip { background: var(--bg); color: var(--text-3); border: 1px solid var(--border); }
.pill.steer { background: var(--accent-soft); color: var(--accent); }
.pv { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11.5px; color: var(--text-2); display: inline-block; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
.dt { color: var(--text-3); font-size: 12px; display: inline-block; max-width: 300px; }
.dsec2 { font-size: 12px; color: var(--text-3); font-weight: 600; margin: 10px 0 4px; }
`;

const BODY = (config) => `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>提示词澄清</h1>
      <div class="sub">澄清式润色：发送前注入「先复述理解、歧义先反问」提醒 · 原文不改写 · 零 LLM 调用零延迟 · 数据仅在本机</div>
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
      <div class="tile hero"><div class="lbl">评估提示词</div><div class="num" id="kTotal">–</div><div class="sub2">逐条评估（含跳过）</div></div>
      <div class="tile"><div class="lbl">注入澄清提醒</div><div class="num" id="kInject">–</div><div class="sub2" id="kRate">注入率 –</div></div>
      <div class="tile"><div class="lbl">自动跳过</div><div class="num" id="kSkip">–</div><div class="sub2">空提示 / 绕过前缀 / 过短 / 已结构化</div></div>
      <div class="tile"><div class="lbl">覆盖宿主</div><div class="num" id="kHosts">–</div><div class="sub2">按 hook 来源统计</div></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>当前提醒文案</h2><div class="hint">随生效配置渲染 · 改 plugins.prompt-polish.maxQuestions 等配置后这里跟着变 · 历史注入原文见下方明细「说明」列</div></div></div>
      <div class="dsec2">逐条注入（Claude Code / Z Code，每条提示词发送前评估）</div>
      <pre class="pre-box" id="tplPrompt">${esc(buildInjection(config || {}))}</pre>
      <div class="dsec2">会话级约定（Cursor：会话开始注入一次，整会话生效）</div>
      <pre class="pre-box" id="tplSession">${esc(buildSessionSteer(config || {}))}</pre>
    </div>

    <div class="card">
      <div class="head"><div><h2>跳过原因</h2><div class="hint">回答「这条为什么没有提醒」——跳过是刻意的，不是没生效</div></div></div>
      <div id="reasonBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>按宿主</h2><div class="hint">各端评估量与注入率</div></div></div>
      <div id="hostBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>最近评估</h2><div class="hint">最近 100 条 · 提示词只保留前 60 字符 · 注入行的「说明」列即实际注入的提醒原文（悬停看全文）· 仅存本机</div></div></div>
      <div id="recentBody" style="overflow-x:auto"></div>
    </div>

    <div class="foot-note">aimux plugin: prompt-polish · 全部数据仅存于本机 AIMUX_HOME 目录 · 每 30s 自动刷新</div>
  </div>
</div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var API = '/api/p/prompt-polish';
  var state = { period: 'today' };
  var HOST_LABELS = { 'claude-code': 'Claude Code', 'cursor': 'Cursor', 'zcode': 'Z Code', 'kimi': 'Kimi', 'trae': 'Trae' };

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
  function hostLabel(h) { return HOST_LABELS[h] || h; }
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
  function pill(kind, text) {
    var s = document.createElement('span');
    s.className = 'pill ' + kind;
    s.textContent = text;
    return s;
  }
  function actionPill(o) {
    if (o.action === 'inject') {
      return pill(o.trigger === 'session-steer' ? 'steer' : 'inj', o.trigger === 'session-steer' ? '会话约定注入' : '注入提醒');
    }
    return pill('skip', '跳过');
  }

  function renderSummary(s, labels) {
    document.getElementById('kTotal').textContent = String(s.total || 0);
    document.getElementById('kInject').textContent = String(s.injected || 0);
    document.getElementById('kRate').textContent = '注入率 ' + pct(s.injectRate || 0);
    document.getElementById('kSkip').textContent = String(s.skipped || 0);
    document.getElementById('kHosts').textContent = String(Object.keys(s.byHost || {}).length);

    var rb = document.getElementById('reasonBody');
    rb.innerHTML = '';
    var reasonRows = Object.keys(s.byReason || {}).map(function (k) {
      return { code: k, count: s.byReason[k] };
    }).sort(function (a, b) { return b.count - a.count; });
    if (!reasonRows.length) {
      rb.appendChild(div('empty', s.total ? '该周期没有跳过——每条提示词都注入了提醒' : '暂无评估记录——安装到 Claude Code / Z Code / Cursor 后，新发送的提示词会逐条评估'));
    } else {
      rb.appendChild(tableFrom(['原因', '次数', '占比'], reasonRows.map(function (r) {
        return [(labels[r.code] || r.code) + '', String(r.count), pct(r.count / Math.max(1, s.total))];
      })));
    }

    var hb = document.getElementById('hostBody');
    hb.innerHTML = '';
    var hosts = Object.keys(s.byHost || {}).sort(function (a, b) { return s.byHost[b].total - s.byHost[a].total; });
    if (!hosts.length) {
      hb.appendChild(div('empty', '暂无记录'));
    } else {
      hb.appendChild(tableFrom(['宿主', '评估', '注入', '注入率'], hosts.map(function (h) {
        var v = s.byHost[h];
        return [hostLabel(h), String(v.total), String(v.injected), pct(v.total ? v.injected / v.total : 0)];
      })));
    }
  }

  function renderRecent(ops, labels, plabels) {
    var body = document.getElementById('recentBody');
    body.innerHTML = '';
    if (!ops.length) {
      body.appendChild(div('empty', '暂无评估记录——每条提示词的判定（注入 / 跳过及原因）都会列在这里'));
      return;
    }
    body.appendChild(tableFrom(['时间', '宿主', '项目', '判定', '说明', '提示词开头', '字符数'], ops.map(function (o) {
      var proj = (plabels && plabels[o.project]) || o.project || '(未知项目)';
      var pv = document.createElement('span');
      pv.className = 'pv';
      pv.textContent = o.preview || '—';
      if (o.preview) pv.title = o.preview;
      var dTd = document.createElement('span');
      dTd.className = 'dt';
      if (o.action === 'inject') {
        // 注入行：显示实际注入的提醒原文（截断，悬停看全文）
        var ctx = o.context || o.detail || '—';
        dTd.textContent = ctx.length > 60 ? ctx.slice(0, 60) + '…' : ctx;
        if (o.context) dTd.title = o.context;
      } else {
        dTd.textContent = (labels[o.reason] || o.reason || '—') + (o.detail ? '：' + o.detail : '');
      }
      return [fmtTs(o.ts), hostLabel(o.host || ''), proj, actionPill(o), dTd, pv, String(o.promptChars || 0)];
    })));
  }

  var reasonLabels = {};
  /* 自动刷新静默化：payload 签名没变就不动 DOM（30s 轮询大多无变化，整页重绘=暗+抖） */
  var lastSummarySig = '';
  var lastRecentSig = '';
  function load() {
    fetch(API + '/summary?period=' + state.period).then(function (r) { return r.json(); }).then(function (s) {
      var sig = JSON.stringify(s);
      if (sig === lastSummarySig) return;
      lastSummarySig = sig;
      reasonLabels = s.reasonLabels || {};
      renderSummary(s, reasonLabels);
    }).catch(function () { /* 摘要失败不阻断明细 */ });
    fetch(API + '/recent?limit=100').then(function (r) { return r.json(); }).then(function (j) {
      var sig = JSON.stringify(j);
      if (sig === lastRecentSig) return;
      lastRecentSig = sig;
      renderRecent(j.ops || [], reasonLabels, j.projectLabels || {});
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

  load();
  setInterval(load, 30000);
})();
</script>`;

export function renderPolishPage({ config } = {}) {
  return pageShell({ title: '提示词澄清', css: CSS, body: BODY(config), script: SCRIPT });
}
