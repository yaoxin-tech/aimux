/**
 * Token-saver dashboard page, restyled on the shared page shell (same design
 * tokens / components as the console — it renders in the right-pane iframe).
 * Self-contained: no CDN, data from same-origin /api/p/token-saver/* only.
 * Chart rules per dataviz skill: single series hue (accent), thin marks,
 * hairline grid, 4px rounded data-ends, selective labels, hover+focus
 * tooltips, table twins, textContent for all untrusted strings.
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';

const CSS = `
.filters { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.filters button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); cursor: pointer; font-family: inherit; }
.filters button[aria-pressed="true"] { background: var(--accent); color: #fff; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; }
.opsfilter { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 10px; align-items: center; }
.opsfilter select, .opsfilter input { font: inherit; font-size: 12.5px; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 4px 8px; max-width: 220px; }
.opsfilter input { min-width: 160px; }
.opsfilter .cnt { font-size: 12px; color: var(--text-2); }
`;

const BODY = `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>Token Saver · 节省面板</h1>
      <div class="sub">数据仅保存在本机 · 口径：估算 = 按字符推算；实测 = 宿主 usage 字段</div>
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
      <div class="tile hero"><div class="lbl">累计节省 tokens</div><div class="num" id="kSaved">–</div><div class="sub2" id="kSavedNote"></div></div>
      <div class="tile"><div class="lbl">平均节省比例</div><div class="num" id="kRatio">–</div><div class="meter" aria-hidden="true"><div id="kMeter" style="width:0%"></div></div><div class="sub2" id="kRatioNote"></div></div>
      <div class="tile"><div class="lbl">压缩操作次数</div><div class="num" id="kCount">–</div><div class="sub2" id="kCountNote"></div></div>
      <div class="tile"><div class="lbl">统计口径拆分</div><div class="num" id="kMeasure" style="font-size:16px">–</div><div class="sub2">实测来自宿主 usage；估算按字符推算</div></div>
    </div>

    <div class="card" id="trendCard">
      <div class="head">
        <div><h2>每日节省趋势</h2><div class="hint">单位：tokens（按所选周期）</div></div>
        <button class="small" data-view="trend">表格视图</button>
      </div>
      <div id="trendBody"></div>
    </div>

    <div class="card" id="splitCard">
      <div class="head">
        <div><h2>节省构成</h2><div class="hint">按来源 / 宿主 / 项目（tokens，单系列单色系）</div></div>
        <button class="small" data-view="split">表格视图</button>
      </div>
      <div id="splitBody" class="grid"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>最近操作明细</h2><div class="hint">命令摘要 / 原始 → 压缩后 / 节省比例 / 口径；可按项目、宿主、触发、状态、关键词过滤</div></div></div>
      <div class="opsfilter">
        <select id="opProject" data-key="project"><option value="">全部项目</option></select>
        <select id="opHost" data-key="host"><option value="">全部宿主</option></select>
        <select id="opTrigger" data-key="trigger"><option value="">全部触发</option></select>
        <select id="opState" data-key="state"><option value="">全部状态</option><option value="compressed">仅压缩</option><option value="skipped">仅透传</option></select>
        <input id="opQ" type="search" placeholder="命令关键词…">
        <span class="cnt" id="opCount"></span>
      </div>
      <div id="recentBody" style="overflow-x:auto"></div>
    </div>

    <div class="foot-note">aimux plugin: token-saver · 全部数据仅存于本机 AIMUX_HOME 目录 · 每 30s 自动刷新</div>
  </div>
</div>
<div id="tooltip" class="viz-tip" role="status"></div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var API = '/api/p/token-saver';
  var state = { period: 'today', views: { trend: 'chart', split: 'chart' }, op: { project: '', host: '', trigger: '', state: '', q: '' } };
  /* 自动刷新静默化：payload 签名没变就不动 DOM（30s 轮询大多无变化，整页重绘=暗+抖）。
   * 客户端视图切换（图表/表格）数据不变但渲染变——load(true) 强制失效签名。 */
  var lastLoadSig = '';
  var tooltip = document.getElementById('tooltip');
  var TRIGGER_LABELS = { 'output': '输出压缩', 'pre-switch': '切换前压缩', 'post-switch': '状态卡片注入', 'hook-eval': '命令评估', 'read-dedup': '重复读拦截' };
  var SKIP_LABELS = {
    'no-gain': '无需压缩', 'shell-operator': '含管道/串联/重定向', 'interactive': '交互式命令',
    'interactive-repl': '交互式命令', 'excluded': '规则排除', 'excluded-tool': '排除工具',
    'skip-marker': '跳过标记', 'engine-error': '引擎异常', 'empty': '空输出',
    'skip-env': '环境跳过', 'disabled': '已禁用', 'no-real-binary': '缺真实命令',
    'unlisted': '非重命令', 'aimux-self': 'aimux 自身', 'no-command': '无命令字段', 'empty-command': '空命令',
  };

  function fmtCompact(v) {
    v = Math.round(v || 0);
    var a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(v);
  }
  function fmtPct(r) { return ((r || 0) * 100).toFixed(1) + '%'; }
  // r.ts is a UTC ISO string — render in the viewer's local timezone.
  function fmtTs(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function el(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function div(cls, text) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  }

  function showTooltip(x, y, value, label) {
    tooltip.innerHTML = '';
    tooltip.appendChild(div('tv', value));
    tooltip.appendChild(div('tl', label));
    tooltip.style.display = 'block';
    var w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    tooltip.style.left = Math.min(x + 12, window.innerWidth - w - 8) + 'px';
    tooltip.style.top = Math.max(y - h - 10, 8) + 'px';
  }
  function hideTooltip() { tooltip.style.display = 'none'; }

  function roundedV(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return 'M' + x + ' ' + (y + h) + ' L' + x + ' ' + (y + r) + ' Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y +
      ' L' + (x + w - r) + ' ' + y + ' Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) +
      ' L' + (x + w) + ' ' + (y + h) + ' Z';
  }
  function roundedH(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    return 'M' + x + ' ' + y + ' L' + (x + w - r) + ' ' + y + ' Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) +
      ' L' + (x + w) + ' ' + (y + h - r) + ' Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w - r) + ' ' + (y + h) +
      ' L' + x + ' ' + (y + h) + ' Z';
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var m = v / p;
    var step = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
    return step * p;
  }

  function renderTrend(daily) {
    var body = document.getElementById('trendBody');
    body.innerHTML = '';
    if (!daily || !daily.length) { body.appendChild(div('empty', '暂无数据 — 安装后执行几条命令即可看到节省')); return; }
    if (state.views.trend === 'table') {
      body.appendChild(tableFrom(['日期', '节省 tokens', '操作数'], daily.map(function (d) {
        return [d.date, String(d.savedTokens), String(d.count)];
      })));
      return;
    }
    var data = daily.slice(-60);
    var W = 720, H = 300, L = 52, R = 12, T = 18, B = 30;
    var plotW = W - L - R, plotH = H - T - B;
    var maxV = niceMax(Math.max.apply(null, data.map(function (d) { return d.savedTokens; }).concat([1])));
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '每日节省 tokens 柱状图' });

    for (var g = 0; g <= 4; g++) {
      var gv = (maxV / 4) * g;
      var gy = T + plotH - (gv / maxV) * plotH;
      svg.appendChild(el('line', { x1: L, x2: W - R, y1: gy, y2: gy, 'class': g === 0 ? 'base-l' : 'grid-l' }));
      svg.appendChild(el('text', { x: L - 8, y: gy + 4, 'text-anchor': 'end', 'class': 'tick' }, fmtCompact(gv)));
    }
    var n = data.length;
    var slot = plotW / n;
    var bw = Math.min(24, slot - 2);
    var maxIdx = 0;
    data.forEach(function (d, i) { if (d.savedTokens > data[maxIdx].savedTokens) maxIdx = i; });

    data.forEach(function (d, i) {
      var bh = Math.max(d.savedTokens > 0 ? 2 : 0, (d.savedTokens / maxV) * plotH);
      var x = L + i * slot + (slot - bw) / 2;
      var y = T + plotH - bh;
      var hit = el('rect', {
        x: L + i * slot, y: T, width: Math.max(slot, 1), height: plotH,
        'class': 'hit', tabindex: '0', role: 'img',
        'aria-label': d.date + ' 节省 ' + d.savedTokens + ' tokens，' + d.count + ' 次操作',
      });
      var bar = el('path', { d: roundedV(x, y, bw, bh, 4), 'class': 'bar' });
      hit.addEventListener('pointermove', function (ev) {
        showTooltip(ev.clientX, ev.clientY, fmtCompact(d.savedTokens) + ' tokens', d.date + ' · ' + d.count + ' 次');
      });
      hit.addEventListener('focus', function () {
        var r = hit.getBoundingClientRect();
        showTooltip(r.left + r.width / 2, r.top, fmtCompact(d.savedTokens) + ' tokens', d.date + ' · ' + d.count + ' 次');
      });
      hit.addEventListener('pointerleave', hideTooltip);
      hit.addEventListener('blur', hideTooltip);
      svg.appendChild(hit);
      svg.appendChild(bar);
      if (i === maxIdx && d.savedTokens > 0) {
        svg.appendChild(el('text', { x: x + bw / 2, y: y - 5, 'text-anchor': 'middle', 'class': 'cap-label' }, fmtCompact(d.savedTokens)));
      }
    });

    var step = Math.max(1, Math.ceil(n / 8));
    for (var i2 = 0; i2 < n; i2 += step) {
      svg.appendChild(el('text', { x: L + i2 * slot + slot / 2, y: H - 8, 'text-anchor': 'middle', 'class': 'tick' }, data[i2].date.slice(5)));
    }
    if (daily.length > 60) {
      svg.appendChild(el('text', { x: W - R, y: 12, 'text-anchor': 'end', 'class': 'tick' }, '仅显示最近 60 天'));
    }
    body.appendChild(svg);
  }

  function foldTop7(obj) {
    var rows = Object.keys(obj || {}).map(function (k) { return { name: k, v: obj[k].savedTokens }; });
    rows.sort(function (a, b) { return b.v - a.v; });
    if (rows.length > 8) {
      var rest = rows.splice(7);
      rows.push({ name: '其他 (' + rest.length + ' 项)', v: rest.reduce(function (s, r) { return s + r.v; }, 0) });
    }
    return rows;
  }

  function renderBreakGroup(title, rows) {
    var card = div('');
    var h = document.createElement('h3');
    h.textContent = title;
    h.style.cssText = 'font-size:13px;margin:0 0 8px;color:var(--text-2);font-weight:600';
    card.appendChild(h);
    if (!rows.length || rows.every(function (r) { return !r.v; })) { card.appendChild(div('empty', '暂无数据')); return card; }

    var labelW = 132, valW = 64, rowH = 26, barH = 16;
    var W = 460, plotW = W - labelW - valW;
    var maxV = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));
    var H = rows.length * rowH + 6;
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': title + ' 节省构成条形图' });
    rows.forEach(function (r, i) {
      var y = i * rowH + 4;
      var w = Math.max(r.v > 0 ? 3 : 0, (r.v / maxV) * (plotW - 8));
      var label = r.name.length > 16 ? r.name.slice(0, 15) + '…' : r.name;
      svg.appendChild(el('text', { x: labelW - 8, y: y + barH - 4, 'text-anchor': 'end', 'class': 'cat-label' }, label));
      var bar = el('path', { d: roundedH(labelW, y, w, barH, 4), 'class': 'bar', tabindex: '0', role: 'img', 'aria-label': r.name + ' ' + r.v + ' tokens' });
      bar.addEventListener('pointermove', function (ev) {
        showTooltip(ev.clientX, ev.clientY, fmtCompact(r.v) + ' tokens', r.name);
      });
      bar.addEventListener('focus', function () {
        var rc = bar.getBoundingClientRect();
        showTooltip(rc.right, rc.top, fmtCompact(r.v) + ' tokens', r.name);
      });
      bar.addEventListener('pointerleave', hideTooltip);
      bar.addEventListener('blur', hideTooltip);
      svg.appendChild(bar);
      if (labelW + w + 6 + 56 <= W) {
        svg.appendChild(el('text', { x: labelW + w + 6, y: y + barH - 4, 'class': 'bar-val' }, fmtCompact(r.v)));
      }
    });
    card.appendChild(svg);
    return card;
  }

  function mapKeys(obj, labels) {
    var out = {};
    Object.keys(obj || {}).forEach(function (k) { out[labels[k] || k] = obj[k]; });
    return out;
  }

  function renderSplit(summary) {
    var body = document.getElementById('splitBody');
    body.innerHTML = '';
    var groups = [
      ['按来源', mapKeys(summary.byTrigger, TRIGGER_LABELS)],
      ['按宿主', summary.byHost],
      ['按项目', mapKeys(summary.byProject, state.labels || {})],
    ];
    if (state.views.split === 'table') {
      var rows = [];
      groups.forEach(function (g) {
        foldTop7(g[1]).forEach(function (r) { rows.push([g[0], r.name, String(r.v)]); });
      });
      body.appendChild(tableFrom(['维度', '项', '节省 tokens'], rows));
      return;
    }
    groups.forEach(function (g) { body.appendChild(renderBreakGroup(g[0], foldTop7(g[1]))); });
  }

  function tableFrom(head, rows) {
    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var trh = document.createElement('tr');
    head.forEach(function (h) { var th = document.createElement('th'); th.textContent = h; trh.appendChild(th); });
    thead.appendChild(trh); table.appendChild(thead);
    var tbody = document.createElement('tbody');
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      r.forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return table;
  }

  function renderKpis(s) {
    document.getElementById('kSaved').textContent = fmtCompact(s.total.savedTokens);
    document.getElementById('kSavedNote').textContent = '原始 ' + fmtCompact(s.total.originalTokens) + ' → 压缩后 ' + fmtCompact(s.total.compressedTokens);
    document.getElementById('kRatio').textContent = fmtPct(s.total.ratio);
    document.getElementById('kMeter').style.width = Math.min(100, (s.total.ratio || 0) * 100) + '%';
    document.getElementById('kRatioNote').textContent = '节省 tokens ÷ 原始 tokens';
    document.getElementById('kCount').textContent = fmtCompact(s.total.count);
    var pc = (s.passthrough && s.passthrough.count) || 0;
    document.getElementById('kCountNote').textContent = pc
      ? '共处理 ' + fmtCompact(s.total.count + pc) + ' 次，其中透传 ' + fmtCompact(pc) + ' 次（未压缩，原因见明细徽标）'
      : '周期内记录的压缩操作';
    var em = s.byMeasure.estimated || { savedTokens: 0, count: 0 };
    var mm = s.byMeasure.measured || { savedTokens: 0, count: 0 };
    document.getElementById('kMeasure').textContent = '估算 ' + fmtCompact(em.savedTokens) + ' · 实测 ' + fmtCompact(mm.savedTokens);
  }

  function cacheHref(cachePath) {
    // Template literals halve backslashes: '\\\\' here cooks to '\\' (one
    // backslash) in the served script. A regex class like [\\/] would lose
    // the backslash entirely — keep this regex-free.
    var parts = String(cachePath).split('\\\\').join('/').split('/');
    return '/api/cache/' + parts.slice(-2).map(encodeURIComponent).join('/');
  }

  function renderRecent(ops) {
    var body = document.getElementById('recentBody');
    body.innerHTML = '';
    if (!ops.length) { body.appendChild(div('empty', '暂无记录')); return; }
    var table = document.createElement('table');
    var head = ['时间', '宿主', '项目', '触发', '命令/工具', '原始', '压缩后', '节省', '口径', '全文'];
    var thead = document.createElement('thead');
    var trh = document.createElement('tr');
    head.forEach(function (h, i) {
      var th = document.createElement('th'); th.textContent = h;
      if (i >= 5 && i <= 7) th.className = 'num';
      trh.appendChild(th);
    });
    thead.appendChild(trh); table.appendChild(thead);
    var tbody = document.createElement('tbody');
    ops.forEach(function (r) {
      var tr = document.createElement('tr');
      function td(text, cls) { var d = document.createElement('td'); d.textContent = text; if (cls) d.className = cls; tr.appendChild(d); }
      td(fmtTs(r.ts));
      td(r.host || '');
      var proj = String(r.project || '');
      var plabel = (state.labels && state.labels[proj]) || proj;
      var ptd = document.createElement('td');
      ptd.textContent = plabel.length > 24 ? '…' + plabel.slice(-23) : plabel;
      if (proj) ptd.title = proj; // full path on hover — disambiguates same-name projects
      tr.appendChild(ptd);
      td(TRIGGER_LABELS[r.trigger] || r.trigger || '');
      td(r.command || r.tool || '', 'cmd');
      td(fmtCompact(r.originalChars) + ' 字符', 'num');
      td(r.skipped ? '—' : fmtCompact(r.compressedChars) + ' 字符', 'num');
      td(r.skipped ? '—' : fmtPct(r.ratio), 'num');
      var b = document.createElement('td');
      var badge = document.createElement('span');
      if (r.skipped) {
        badge.className = 'badge';
        badge.textContent = '透传·' + (SKIP_LABELS[r.skipped] || r.skipped);
      } else {
        badge.className = 'badge' + (r.measure === 'measured' ? ' acc' : '');
        badge.textContent = r.measure === 'measured' ? '实测' : '估算';
      }
      b.appendChild(badge); tr.appendChild(b);
      var c = document.createElement('td');
      if (r.cachePath) {
        var a = document.createElement('a');
        a.textContent = '查看';
        a.href = cacheHref(r.cachePath);
        a.target = '_blank'; a.rel = 'noopener';
        c.appendChild(a);
      }
      tr.appendChild(c);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    body.appendChild(table);
  }

  function opsQuery() {
    var q = '?limit=200';
    if (state.op.project) q += '&project=' + encodeURIComponent(state.op.project);
    if (state.op.host) q += '&host=' + encodeURIComponent(state.op.host);
    if (state.op.trigger) q += '&trigger=' + encodeURIComponent(state.op.trigger);
    if (state.op.state) q += '&state=' + encodeURIComponent(state.op.state);
    if (state.op.q) q += '&q=' + encodeURIComponent(state.op.q);
    return q;
  }

  /* Rebuild one filter dropdown's options, keeping the current selection. */
  function fillOpsSelect(id, allLabel, values, labelMap) {
    var sel = document.getElementById(id);
    var cur = state.op[sel.getAttribute('data-key')];
    sel.innerHTML = '';
    var first = document.createElement('option'); first.value = ''; first.textContent = allLabel; sel.appendChild(first);
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v;
      o.textContent = (labelMap && labelMap[v]) || (state.labels && state.labels[v]) || v;
      sel.appendChild(o);
    });
    sel.value = values.indexOf(cur) >= 0 ? cur : '';
    state.op[sel.getAttribute('data-key')] = sel.value;
  }

  function load(force) {
    if (force) lastLoadSig = '';
    Promise.all([
      fetch(API + '/summary?period=' + state.period).then(function (r) { return r.json(); }),
      fetch(API + '/recent' + opsQuery()).then(function (r) { return r.json(); }),
    ]).then(function (res) {
      var sig = JSON.stringify(res);
      if (sig === lastLoadSig) return;
      lastLoadSig = sig;
      state.labels = Object.assign({}, res[0].projectLabels || {}, res[1].projectLabels || {});
      var facets = res[1].facets || {};
      fillOpsSelect('opProject', '全部项目', facets.projects || []);
      fillOpsSelect('opHost', '全部宿主', facets.hosts || []);
      fillOpsSelect('opTrigger', '全部触发', facets.triggers || [], TRIGGER_LABELS);
      document.getElementById('opCount').textContent = (res[1].total != null ? '命中 ' + res[1].total + ' 条，显示前 ' + (res[1].ops || []).length + ' 条' : '');
      renderKpis(res[0]);
      renderTrend(res[0].daily);
      renderSplit(res[0]);
      renderRecent(res[1].ops || []);
    }).catch(function (err) {
      var b = document.getElementById('trendBody');
      b.innerHTML = '';
      b.appendChild(div('empty', '数据加载失败：' + (err && err.message ? err.message : err)));
    });
  }

  ['opProject', 'opHost', 'opTrigger', 'opState'].forEach(function (id) {
    document.getElementById(id).addEventListener('change', function () {
      state.op[document.getElementById(id).getAttribute('data-key')] = document.getElementById(id).value;
      load();
    });
  });
  var qTimer = null;
  document.getElementById('opQ').addEventListener('input', function () {
    clearTimeout(qTimer);
    qTimer = setTimeout(function () {
      state.op.q = document.getElementById('opQ').value.trim();
      load();
    }, 350);
  });

  Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (btn) {
    btn.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (b) { b.removeAttribute('aria-pressed'); });
      btn.setAttribute('aria-pressed', 'true');
      state.period = btn.getAttribute('data-period');
      load();
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('.card .head .small'), function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-view');
      state.views[key] = state.views[key] === 'chart' ? 'table' : 'chart';
      btn.textContent = state.views[key] === 'chart' ? '表格视图' : '图表视图';
      load(true);
    });
  });

  load();
  setInterval(load, 30000);
})();
</script>`;

export function renderSavingsPage() {
  return pageShell({ title: 'Token Saver · 节省面板', css: CSS, body: BODY, script: SCRIPT });
}
