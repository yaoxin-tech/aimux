/**
 * Session-log dashboard page on the shared page shell: one timeline of AI
 * coding sessions across hosts (Claude Code / Cursor / …). Same idioms as the
 * token-saver page: same-origin fetch, single-hue SVG bar chart with
 * hover/focus tooltips + table twin, textContent for untrusted strings.
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';

const CSS = `
.filters { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.filters button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); cursor: pointer; font-family: inherit; }
.filters button[aria-pressed="true"] { background: var(--accent); color: #fff; }
select { font: inherit; font-size: 12.5px; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px; padding: 5px 9px; max-width: 190px; }
.slist { display: flex; flex-direction: column; }
.sday { display: flex; align-items: baseline; gap: 8px; padding: 12px 6px 4px; font-size: 12px; font-weight: 600; color: var(--text-3); }
.sday:first-child { padding-top: 2px; }
.sday .cnt { font-weight: 400; }
.srow { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 10px; cursor: pointer; border: 1px solid transparent; }
.srow:hover { background: var(--bg); border-color: var(--border); }
.srow.open { background: var(--bg); border-color: var(--border); border-radius: 10px 10px 0 0; }
.sdot { width: 8px; height: 8px; border-radius: 50%; background: var(--track); flex: none; }
.sdot.on { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); animation: pulse 2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { box-shadow: 0 0 0 3px var(--ok-soft); } 50% { box-shadow: 0 0 0 6px var(--ok-soft); } }
@media (prefers-reduced-motion: reduce) { .sdot.on { animation: none; } }
.smain { flex: 1; min-width: 0; }
.sline1 { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.sproj { font-weight: 600; font-size: 13px; }
.sline2 { font-size: 12px; color: var(--text-2); margin-top: 2px; }
.sright { text-align: right; flex: none; }
.sdur { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.schev { color: var(--text-3); font-size: 12px; margin-top: 2px; transition: transform 120ms; }
.srow.open .schev { transform: rotate(90deg); }
.detail-box { margin: 0 10px 6px; padding: 12px 14px; background: var(--bg); border: 1px solid var(--border); border-top: 0; border-radius: 0 0 10px 10px; }
.dtop { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dtop .lbl { font-size: 12px; color: var(--text-3); }
.dtop .sid { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12px; color: var(--text); }
.dtop .cwd { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11.5px; color: var(--text-3); word-break: break-all; }
.dsec { font-size: 12px; color: var(--text-3); font-weight: 600; margin: 12px 0 4px; }
.dgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px 16px; }
.dgrid .k { color: var(--text-2); font-size: 12px; }
.dgrid .v { font-size: 12.5px; word-break: break-all; }
.segtl { display: flex; flex-direction: column; gap: 3px; }
.segi { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
.segi .pt { width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong); flex: none; }
.segi.on .pt { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.segi .tm { font-variant-numeric: tabular-nums; }
.segi .mt { color: var(--text-3); font-size: 12px; }
.copybtn { border: 0; background: transparent; color: var(--text-3); font-size: 11px; padding: 1px 6px; border-radius: 6px; }
.copybtn:hover { color: var(--accent); background: var(--accent-soft); }
.conv { max-height: 300px; overflow-y: auto; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-top: 8px; background: var(--surface); }
.conv .m { margin: 8px 0; display: flex; }
.conv .m.u { justify-content: flex-end; }
.conv .b { max-width: 78%; padding: 7px 11px; border-radius: 12px; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.conv .m.u .b { background: var(--accent-soft); border-bottom-right-radius: 4px; }
.conv .m.a .b { background: var(--surface-2); border: 1px solid var(--border); border-bottom-left-radius: 4px; }
.conv .who { font-size: 11px; color: var(--text-3); margin-bottom: 2px; }
`;

const BODY = `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>会话记录</h1>
      <div class="sub">本机各终端 AI 会话统一时间线 · 同一项目跨终端开发一页总览 · 数据仅在本机</div>
    </div>
    <div class="spacer"></div>
    <div class="filters" role="group" aria-label="统计周期">
      <button data-period="today" aria-pressed="true">今日</button>
      <button data-period="week">本周</button>
      <button data-period="month">本月</button>
      <button data-period="all">全部</button>
    </div>
    <select id="fHost" aria-label="按宿主筛选"></select>
    <select id="fProject" aria-label="按项目筛选"></select>
  </div>

  <div id="content">
    <div class="tiles">
      <div class="tile hero"><div class="lbl">会话总数</div><div class="num" id="kTotal">–</div><div class="sub2" id="kTotalNote"></div></div>
      <div class="tile"><div class="lbl">进行中</div><div class="num" id="kActive">–</div><div class="sub2">已开始、尚未收到结束事件</div></div>
      <div class="tile"><div class="lbl">涉及项目</div><div class="num" id="kProjects">–</div><div class="sub2">按工作目录区分（重名带父目录）</div></div>
      <div class="tile"><div class="lbl">累计时长</div><div class="num" id="kMinutes" style="font-size:18px">–</div><div class="sub2">仅统计已配对的开始→结束段</div></div>
    </div>

    <div class="card" id="trendCard">
      <div class="head">
        <div><h2>每日会话数</h2><div class="hint">按所选周期 · 跨宿主合计</div></div>
        <button class="small" data-view="trend">表格视图</button>
      </div>
      <div id="trendBody"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>Token 消耗（Claude Code）</h2><div class="hint">从 transcript 逐条 usage 聚合 · cache_read 价格约为标准 input 的 1/10，命中率越高越省 · 随周期切换</div></div></div>
      <div class="tiles" style="margin-bottom:10px">
        <div class="tile"><div class="lbl">输入（非缓存）</div><div class="num" id="uIn">–</div><div class="sub2">input_tokens</div></div>
        <div class="tile"><div class="lbl">缓存创建</div><div class="num" id="uCc">–</div><div class="sub2">cache_create</div></div>
        <div class="tile"><div class="lbl">缓存读取</div><div class="num" id="uCr">–</div><div class="sub2">cache_read · 约 1/10 价</div></div>
        <div class="tile"><div class="lbl">输出</div><div class="num" id="uOut">–</div><div class="sub2">output_tokens</div></div>
        <div class="tile hero"><div class="lbl">缓存命中率</div><div class="num" id="uHit">–</div><div class="sub2">cache_read ÷ 全部输入</div></div>
      </div>
      <div id="usageBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>会话明细</h2><div class="hint">最近 200 条 · 按天分组，点击行展开详情与最近对话 · 绿点=进行中 · resume 恢复计为同一会话的多段，时长只累计成对段</div></div></div>
      <div id="sessBody" style="overflow-x:auto"></div>
    </div>

    <div class="foot-note">aimux plugin: session-log · 全部数据仅存于本机 AIMUX_HOME 目录 · 每 30s 自动刷新</div>
  </div>
</div>
<div id="tooltip" class="viz-tip" role="status"></div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var API = '/api/p/session-log';
  var state = { period: 'today', host: '', project: '', views: { trend: 'chart' } };
  /* 自动刷新静默化：payload 签名没变就不动 DOM（30s 轮询大多无变化，整页重绘=暗+抖）。
   * 客户端视图切换（图表/表格）数据不变但渲染变——load(true) 强制失效签名。 */
  var lastUsageSig = '';
  var lastSessSig = '';
  var tooltip = document.getElementById('tooltip');
  var fHost = document.getElementById('fHost');
  var fProject = document.getElementById('fProject');
  var SOURCE_LABELS = { 'startup': '新会话', 'resume': '恢复', 'clear': '清空后', 'compact': '压缩后', 'manual': '手动' };
  var REASON_LABELS = { 'clear': '清空', 'logout': '退出登录', 'exit': '退出', 'prompt_input_exit': '退出', 'other': '其他', 'manual': '手动' };
  var HOST_LABELS = { 'claude-code': 'Claude Code', 'cursor': 'Cursor', 'zcode': 'Z Code', 'kimi': 'Kimi', 'trae': 'Trae', 'manual': '手动' };

  function fmtTs(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtDur(ms, active) {
    var out = '';
    if (ms > 0) {
      var s = Math.round(ms / 1000);
      if (s < 60) out = s + ' 秒';
      else {
        var m = Math.floor(s / 60);
        out = m < 60 ? m + ' 分钟' : Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
      }
    } else out = '—';
    return active && ms > 0 ? out + '+' : out;
  }
  function hostLabel(h) { return HOST_LABELS[h] || h; }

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
    if (!daily || !daily.length) { body.appendChild(div('empty', '暂无会话 — 安装后，新开启的 Claude Code / Cursor 会话会自动记录')); return; }
    if (state.views.trend === 'table') {
      var table = document.createElement('table');
      var thead = document.createElement('thead');
      var trh = document.createElement('tr');
      ['日期', '会话数'].forEach(function (h) { var th = document.createElement('th'); th.textContent = h; trh.appendChild(th); });
      thead.appendChild(trh); table.appendChild(thead);
      var tbody = document.createElement('tbody');
      daily.forEach(function (d) {
        var tr = document.createElement('tr');
        [d.day, String(d.count)].forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      body.appendChild(table);
      return;
    }
    var data = daily.slice(-60);
    var W = 720, H = 260, L = 40, R = 12, T = 18, B = 30;
    var plotW = W - L - R, plotH = H - T - B;
    var maxV = niceMax(Math.max.apply(null, data.map(function (d) { return d.count; }).concat([1])));
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '每日会话数柱状图' });
    for (var g = 0; g <= 4; g++) {
      var gv = (maxV / 4) * g;
      var gy = T + plotH - (gv / maxV) * plotH;
      svg.appendChild(el('line', { x1: L, x2: W - R, y1: gy, y2: gy, 'class': g === 0 ? 'base-l' : 'grid-l' }));
      svg.appendChild(el('text', { x: L - 8, y: gy + 4, 'text-anchor': 'end', 'class': 'tick' }, String(Math.round(gv))));
    }
    var n = data.length;
    var slot = plotW / n;
    var bw = Math.min(24, slot - 2);
    var maxIdx = 0;
    data.forEach(function (d, i) { if (d.count > data[maxIdx].count) maxIdx = i; });
    data.forEach(function (d, i) {
      var bh = Math.max(d.count > 0 ? 2 : 0, (d.count / maxV) * plotH);
      var x = L + i * slot + (slot - bw) / 2;
      var y = T + plotH - bh;
      var hit = el('rect', {
        x: L + i * slot, y: T, width: Math.max(slot, 1), height: plotH,
        'class': 'hit', tabindex: '0', role: 'img',
        'aria-label': d.day + ' ' + d.count + ' 个会话',
      });
      var bar = el('path', { d: roundedV(x, y, bw, bh, 4), 'class': 'bar' });
      hit.addEventListener('pointermove', function (ev) {
        showTooltip(ev.clientX, ev.clientY, d.count + ' 个会话', d.day);
      });
      hit.addEventListener('focus', function () {
        var r = hit.getBoundingClientRect();
        showTooltip(r.left + r.width / 2, r.top, d.count + ' 个会话', d.day);
      });
      hit.addEventListener('pointerleave', hideTooltip);
      hit.addEventListener('blur', hideTooltip);
      svg.appendChild(hit);
      svg.appendChild(bar);
      if (i === maxIdx && d.count > 0) {
        svg.appendChild(el('text', { x: x + bw / 2, y: y - 5, 'text-anchor': 'middle', 'class': 'cap-label' }, String(d.count)));
      }
    });
    var step = Math.max(1, Math.ceil(n / 8));
    for (var i2 = 0; i2 < n; i2 += step) {
      svg.appendChild(el('text', { x: L + i2 * slot + slot / 2, y: H - 8, 'text-anchor': 'middle', 'class': 'tick' }, data[i2].day.slice(5)));
    }
    if (daily.length > 60) {
      svg.appendChild(el('text', { x: W - R, y: 12, 'text-anchor': 'end', 'class': 'tick' }, '仅显示最近 60 天'));
    }
    body.appendChild(svg);
  }

  function dayKeyOf(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function dayLabel(k) {
    if (!k) return '未知日期';
    if (k === dayKeyOf(Date.now())) return '今天';
    var y = new Date(); y.setDate(y.getDate() - 1);
    if (k === dayKeyOf(y)) return '昨天';
    return k;
  }

  function renderSessions(rows) {
    var body = document.getElementById('sessBody');
    body.innerHTML = '';
    if (!rows.length) { body.appendChild(div('empty', '今日暂无会话记录——试试切换到「本周」或「全部」')); return; }
    var list = div('slist');
    var lastDay = null;
    rows.forEach(function (s) {
      var dk = dayKeyOf(s.startTs);
      if (dk !== lastDay) {
        lastDay = dk;
        var cnt = 0, ms = 0;
        rows.forEach(function (x) { if (dayKeyOf(x.startTs) === dk) { cnt++; ms += x.durationMs; } });
        var dh = div('sday');
        dh.appendChild(div('', dayLabel(dk)));
        dh.appendChild(div('cnt', cnt + ' 个会话' + (ms > 0 ? ' · 共 ' + fmtDur(ms, false) : '')));
        list.appendChild(dh);
      }
      var row = div('srow');
      row.title = '点击展开详情';
      row.appendChild(div('sdot' + (s.active && !s.stale ? ' on' : '')));
      var mainC = div('smain');
      var l1 = div('sline1');
      var proj = div('sproj', s.projectLabel || s.project || '(未知项目)');
      if (s.cwd) proj.title = s.cwd;
      l1.appendChild(proj);
      var hc = document.createElement('span');
      hc.className = 'badge acc';
      hc.textContent = hostLabel(s.host);
      l1.appendChild(hc);
      if (s.active && s.stale) {
        var staleB = document.createElement('span');
        staleB.className = 'badge warn';
        staleB.title = '该端没有会话结束事件，超过 12 小时无新动静';
        staleB.textContent = '疑似已结束';
        l1.appendChild(staleB);
      }
      var trig = SOURCE_LABELS[s.source] || s.source || '';
      if (trig) {
        var tb = document.createElement('span');
        tb.className = 'badge';
        tb.title = '触发：会话怎么开始的';
        tb.textContent = trig;
        l1.appendChild(tb);
      }
      mainC.appendChild(l1);
      var bits = [fmtTs(s.startTs) + ' 开始'];
      if (s.model) bits.push(s.model);
      if (s.segments > 1) bits.push(s.segments + ' 段（resume）');
      if (s.active && s.stale) bits.push('疑似已结束（无结束事件）');
      else if (s.active) bits.push('进行中');
      else bits.push('已结束' + (s.reason ? ' · ' + (REASON_LABELS[s.reason] || s.reason) : ''));
      mainC.appendChild(div('sline2', bits.join(' · ')));
      row.appendChild(mainC);
      var right = div('sright');
      right.appendChild(div('sdur', fmtDur(s.durationMs, s.active)));
      right.appendChild(div('schev', '›'));
      row.appendChild(right);
      row.onclick = function () { toggleDetail(row, s); };
      list.appendChild(row);
    });
    body.appendChild(list);
  }

  function fmtHm(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '?';
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function copyBtn(text) {
    var b = document.createElement('button');
    b.className = 'copybtn';
    b.textContent = '复制';
    b.onclick = function (ev) {
      ev.stopPropagation();
      var done = function () { b.textContent = '已复制'; setTimeout(function () { b.textContent = '复制'; }, 1200); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { b.textContent = '复制失败'; });
      } else { b.textContent = '不支持'; }
    };
    return b;
  }

  function field(k, v, mono) {
    var wrap = document.createElement('div');
    wrap.appendChild(div('k', k));
    wrap.appendChild(div(mono ? 'v cmd' : 'v', v));
    return wrap;
  }

  function renderConv(msgs) {
    var box = div('conv');
    if (!msgs.length) { box.appendChild(div('hint', 'transcript 里没有可显示的用户/助手文本')); return box; }
    msgs.forEach(function (m) {
      var d = div('m ' + (m.role === 'user' ? 'u' : 'a'));
      var b = div('b');
      b.appendChild(div('who', m.role === 'user' ? '你' : '助手'));
      b.appendChild(document.createTextNode(m.text));
      d.appendChild(b);
      box.appendChild(d);
    });
    return box;
  }

  /* Expandable per-session detail: every recorded field + a segment timeline
   * + a transcript tail (the conversation itself lives in the host's own
   * transcript file — this plugin records metadata only, read on demand). */
  function toggleDetail(row, s) {
    if (row._detail && row._detail.parentNode) {
      row._detail.parentNode.removeChild(row._detail);
      row._detail = null;
      row.classList.remove('open');
      return;
    }
    var box = div('detail-box');

    var top = div('dtop');
    top.appendChild(div('lbl', '会话'));
    var sid = document.createElement('span');
    sid.className = 'sid';
    sid.textContent = s.sessionId || '—';
    top.appendChild(sid);
    if (s.sessionId) top.appendChild(copyBtn(s.sessionId));
    if (s.cwd) {
      var cw = document.createElement('span');
      cw.className = 'cwd';
      cw.textContent = s.cwd;
      top.appendChild(cw);
      top.appendChild(copyBtn(s.cwd));
    }
    box.appendChild(top);

    var grid = div('dgrid');
    grid.appendChild(field('开始', fmtTs(s.startTs)));
    grid.appendChild(field('结束', s.endTs ? fmtTs(s.endTs) : '—（进行中）'));
    grid.appendChild(field('时长', fmtDur(s.durationMs, s.active)));
    grid.appendChild(field('段数', String(s.segments)));
    grid.appendChild(field('触发', SOURCE_LABELS[s.source] || s.source || '—'));
    grid.appendChild(field('结束原因', s.reason ? (REASON_LABELS[s.reason] || s.reason) : '—'));
    box.appendChild(grid);

    if (s.segs && s.segs.length) {
      box.appendChild(div('dsec', '段时间线'));
      var tl = div('segtl');
      s.segs.forEach(function (g) {
        var item = div('segi' + (g.endTs ? '' : ' on'));
        item.appendChild(div('pt'));
        var tm = document.createElement('span');
        tm.className = 'tm';
        tm.textContent = g.startTs ? (fmtHm(g.startTs) + ' → ' + (g.endTs ? fmtHm(g.endTs) : '进行中')) : ('起点未记录 → ' + fmtHm(g.endTs));
        item.appendChild(tm);
        var meta = [];
        if (g.startTs && g.endTs) meta.push(fmtDur(Date.parse(g.endTs) - Date.parse(g.startTs), false));
        if (g.source) meta.push(SOURCE_LABELS[g.source] || g.source);
        if (g.reason) meta.push(REASON_LABELS[g.reason] || g.reason);
        if (meta.length) item.appendChild(div('mt', meta.join(' · ')));
        tl.appendChild(item);
      });
      box.appendChild(tl);
    }

    box.appendChild(div('dsec', '对话内容'));
    if (s.transcript || s.sessionId) {
      if (s.transcript) {
        var prow = div('dtop');
        var tp = document.createElement('span');
        tp.className = 'cwd';
        tp.textContent = s.transcript;
        prow.appendChild(tp);
        prow.appendChild(copyBtn(s.transcript));
        box.appendChild(prow);
      }
      var btn = document.createElement('button');
      btn.className = 'small';
      btn.style.marginTop = '6px';
      btn.textContent = '加载最近对话';
      btn.onclick = function (ev) {
        ev.stopPropagation();
        btn.disabled = true;
        btn.textContent = '加载中…';
        fetch(API + '/transcript?path=' + encodeURIComponent(s.transcript || '') + '&session=' + encodeURIComponent(s.sessionId || '')).then(function (r) { return r.json(); }).then(function (j) {
          btn.style.display = 'none';
          if (!j.ok) { box.appendChild(div('hint', j.error || '读取失败')); return; }
          if (j.source === 'rollout') box.appendChild(div('hint', '原 transcript 已随临时目录清理，以下从 Z Code rollout 日志重建'));
          box.appendChild(renderConv(j.messages || []));
        }).catch(function (e) {
          btn.disabled = false;
          btn.textContent = '加载最近对话';
          box.appendChild(div('hint', '读取失败：' + e));
        });
      };
      box.appendChild(btn);
    } else {
      box.appendChild(div('hint', '该会话没有对话记录路径（旧记录或宿主未提供）。session-log 只记元数据；对话正文留在宿主自己的 transcript 文件里。'));
    }
    row._detail = box;
    row.classList.add('open');
    row.parentNode.insertBefore(box, row.nextSibling);
  }

  function fillSelect(sel, allLabel, values, current) {
    sel.innerHTML = '';
    var o = document.createElement('option'); o.value = ''; o.textContent = allLabel; sel.appendChild(o);
    values.forEach(function (v) {
      var op = document.createElement('option'); op.value = v; op.textContent = hostLabel(v); sel.appendChild(op);
    });
    sel.value = values.indexOf(current) >= 0 ? current : '';
  }

  /* Project filter: values are {cwd, label} — cwd is the identity, label the
   * disambiguated short name; the full path rides in the option tooltip. */
  function fillProjects(values, current) {
    fProject.innerHTML = '';
    var o = document.createElement('option'); o.value = ''; o.textContent = '全部项目'; fProject.appendChild(o);
    (values || []).forEach(function (v) {
      var op = document.createElement('option');
      op.value = v.cwd;
      op.textContent = v.label;
      op.title = v.cwd;
      fProject.appendChild(op);
    });
    fProject.value = '';
    for (var i = 0; i < (values || []).length; i++) {
      if (values[i].cwd === current) { fProject.value = current; break; }
    }
  }

  function renderKpis(k) {
    document.getElementById('kTotal').textContent = String(k.total);
    document.getElementById('kTotalNote').textContent = state.period === 'all' ? '全部记录' : '周期内开始或进行中';
    document.getElementById('kActive').textContent = String(k.activeNow);
    document.getElementById('kProjects').textContent = String(k.projects);
    document.getElementById('kMinutes').textContent = fmtDur(k.totalMinutes * 60000, false);
  }

  function fmtK(v) {
    v = Math.round(v || 0);
    var a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(v);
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
      r.forEach(function (c, i) {
        var td = document.createElement('td');
        td.textContent = c;
        if (i > 0 && !isNaN(Number(String(c).replace(/[KM%]/g, '')))) td.className = 'num';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    return table;
  }

  function renderUsage(u) {
    var t = (u && u.totals) || { input: 0, cacheCreate: 0, cacheRead: 0, output: 0, total: 0, cacheHitRate: 0 };
    document.getElementById('uIn').textContent = fmtK(t.input);
    document.getElementById('uCc').textContent = fmtK(t.cacheCreate);
    document.getElementById('uCr').textContent = fmtK(t.cacheRead);
    document.getElementById('uOut').textContent = fmtK(t.output);
    document.getElementById('uHit').textContent = (t.cacheHitRate * 100).toFixed(1) + '%';
    var body = document.getElementById('usageBody');
    body.innerHTML = '';
    if (!t.total) {
      body.appendChild(div('empty', '该周期无 usage 数据——仅 Claude Code 的 transcript 带逐条 usage，其它宿主不提供'));
      return;
    }
    var dailyRows = (u.daily || []).map(function (d) {
      return [d.day, fmtK(d.input), fmtK(d.cacheCreate), fmtK(d.cacheRead), fmtK(d.output), fmtK(d.total)];
    });
    if (dailyRows.length) {
      var h = document.createElement('div');
      h.className = 'hint';
      h.style.margin = '4px 0 6px';
      h.textContent = '按天（本地日期）';
      body.appendChild(h);
      body.appendChild(tableFrom(['日期', '输入', '缓存创建', '缓存读取', '输出', '合计'], dailyRows));
    }
    var sessRows = (u.sessions || []).map(function (s) {
      var inAll = s.input + s.cacheCreate + s.cacheRead;
      var hit = inAll > 0 ? Math.round((s.cacheRead / inAll) * 100) + '%' : '–';
      return [s.project || '(未关联项目)', s.sessionId.slice(0, 8), fmtK(s.input), fmtK(s.cacheCreate), fmtK(s.cacheRead), fmtK(s.output), hit];
    });
    if (sessRows.length) {
      var h2 = document.createElement('div');
      h2.className = 'hint';
      h2.style.margin = '12px 0 6px';
      h2.textContent = '消耗最高的会话（' + sessRows.length + '）';
      body.appendChild(h2);
      body.appendChild(tableFrom(['项目', '会话', '输入', '缓存创建', '缓存读取', '输出', '命中率'], sessRows));
    }
  }

  function load(force) {
    if (force) { lastUsageSig = ''; lastSessSig = ''; }
    var url = API + '/sessions?period=' + state.period +
      '&host=' + encodeURIComponent(state.host) + '&project=' + encodeURIComponent(state.project);
    fetch(API + '/usage?period=' + state.period).then(function (r) { return r.json(); }).then(function (u) {
      var sig = JSON.stringify(u);
      if (sig === lastUsageSig) return;
      lastUsageSig = sig;
      renderUsage(u);
    }).catch(function () { /* usage 失败不阻断会话区 */ });
    fetch(url).then(function (r) { return r.json(); }).then(function (data) {
      var sig = JSON.stringify(data);
      if (sig === lastSessSig) return;
      lastSessSig = sig;
      if (data && data.filters) {
        fillSelect(fHost, '全部宿主', data.filters.hosts, state.host);
        fillProjects(data.filters.projects, state.project);
        state.host = fHost.value;
        state.project = fProject.value;
      }
      renderKpis(data.kpis || { total: 0, activeNow: 0, projects: 0, totalMinutes: 0 });
      renderTrend(data.daily || []);
      renderSessions(data.sessions || []);
    }).catch(function (err) {
      var b = document.getElementById('trendBody');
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
  Array.prototype.forEach.call(document.querySelectorAll('.card .head .small'), function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-view');
      state.views[key] = state.views[key] === 'chart' ? 'table' : 'chart';
      btn.textContent = state.views[key] === 'chart' ? '表格视图' : '图表视图';
      load(true);
    });
  });
  fHost.addEventListener('change', function () { state.host = fHost.value; load(); });
  fProject.addEventListener('change', function () { state.project = fProject.value; load(); });

  load();
  setInterval(load, 30000);
})();
</script>`;

export function renderSessionsPage() {
  return pageShell({ title: '会话记录', css: CSS, body: BODY, script: SCRIPT });
}
