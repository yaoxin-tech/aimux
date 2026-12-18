/**
 * flow-runner dashboard page：当前各项目的流程（进度 + 推进/回退/中止/强制
 * 放行）、启动新流程、流程模板的可视化编辑（新建/编辑/删除，内置编辑即
 * 同名覆盖）、历史流程与最近流转事件。同 permission-gate 一套惯例：
 * 同源 fetch、textContent 渲染不可信字符串、30s 自动刷新、POST 带
 * x-aimux-request 头。页面内联 JS 无反斜杠、无模板插值（字符串拼接）。
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';

const CSS = `
.btn { border: 1px solid var(--border-strong); background: var(--surface); border-radius: 9px; padding: 6px 13px; font-size: 13px; cursor: pointer; color: var(--text); font-family: inherit; white-space: nowrap; }
.btn:hover { border-color: var(--accent); }
.btn.primary { background: var(--accent); border-color: transparent; color: #fff; }
.btn:disabled { opacity: .5; cursor: default; }
.btn.small { padding: 3px 9px; font-size: 12px; border-radius: 7px; }
.btn.danger:hover { border-color: var(--err); color: var(--err); }
input[type="text"], select, textarea { font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 13px; }
input[type="text"]:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); }
textarea { width: 100%; box-sizing: border-box; resize: vertical; }
.run { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; }
.run:last-child { margin-bottom: 2px; }
.run-group { margin: 14px 0 8px; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.run-group:first-child { margin-top: 2px; }
.run-group .g-label { font-weight: 650; font-size: 13.5px; color: var(--text); }
.run-group .g-path { color: var(--text-3); font-size: 12px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; word-break: break-all; }
.run-top { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.run-name { font-weight: 650; font-size: 14px; }
.run-title { color: var(--text-2); font-size: 12.5px; }
.run-proj { color: var(--text-3); font-size: 12px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.segs { display: flex; gap: 4px; margin: 10px 0 8px; }
.seg-step { flex: 1; height: 6px; border-radius: 3px; background: var(--bg); border: 1px solid var(--border); }
.seg-step.done { background: var(--ok); border-color: transparent; }
.seg-step.cur { background: var(--accent); border-color: transparent; }
.run-cur { font-size: 12.5px; color: var(--text-2); margin-bottom: 8px; }
.run-cur b { color: var(--text); }
.run-ops { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.run-ops input[type="text"] { flex: 1; min-width: 180px; }
.pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.pill.active { background: var(--accent-soft); color: var(--accent); }
.pill.finished { background: var(--ok-soft); color: var(--ok); }
.pill.aborted { background: var(--err-soft); color: var(--err); }
.pill.act { background: var(--bg); border: 1px solid var(--border); color: var(--text-2); }
.pill.act.err { background: var(--err-soft); color: var(--err); border-color: transparent; }
.pill.act.warn { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
.pill.act.ok { background: var(--ok-soft); color: var(--ok); border-color: transparent; }
.chip { display: inline-block; padding: 1px 8px; border-radius: 6px; font-size: 11.5px; background: var(--bg); border: 1px solid var(--border); color: var(--text-2); margin: 0 4px 4px 0; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.chip.warn { color: var(--err); border-color: transparent; background: var(--err-soft); }
.ev-group { border: 1px solid var(--border); border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; }
.ev-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; cursor: pointer; user-select: none; }
.ev-head:hover .ev-name { color: var(--accent); }
.ev-caret { color: var(--text-3); font-size: 12px; width: 12px; }
.ev-name { font-weight: 650; font-size: 13px; }
.ev-scope { color: var(--text-3); font-size: 12px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.ev-meta { color: var(--text-3); font-size: 12px; margin-left: auto; }
.ev-body { margin-top: 8px; }
.msg { font-size: 12.5px; min-height: 16px; margin-top: 6px; }
.msg.err { color: var(--err); }
.msg.ok { color: var(--ok); }
.start-grid { display: grid; grid-template-columns: 1.2fr auto 1fr 1.6fr auto; gap: 8px; align-items: center; }
.start-scope { display: flex; gap: 18px; align-items: center; margin: 0 0 8px; font-size: 13px; color: var(--text); }
.start-scope label { display: flex; gap: 5px; align-items: center; cursor: pointer; }
.start-config { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 8px; font-size: 12.5px; color: var(--text-3); }
.msg.wn { color: var(--warn); }
.dp-mask { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 60; display: flex; align-items: center; justify-content: center; }
.dp-box { width: min(620px, 92vw); display: flex; flex-direction: column; gap: 8px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; box-shadow: 0 12px 40px rgba(0,0,0,.25); }
.dp-title { font-weight: 650; font-size: 13.5px; }
.dp-bar { display: flex; gap: 8px; }
.dp-bar input { flex: 1; min-width: 0; }
.dp-cur { font-size: 12px; color: var(--text-3); word-break: break-all; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.dp-list { overflow: auto; min-height: 200px; max-height: 44vh; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; }
.dp-item { padding: 6px 10px; font-size: 12.5px; cursor: pointer; border-bottom: 1px solid var(--border); font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; }
.dp-item:last-child { border-bottom: none; }
.dp-item:hover { background: var(--accent-soft); }
.dp-empty { padding: 18px 10px; text-align: center; color: var(--text-3); font-size: 12.5px; }
.dp-ops { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
@media (max-width: 900px) { .start-grid { grid-template-columns: 1fr; } }
.mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11.5px; color: var(--text-2); }
.gate-out { white-space: pre-wrap; word-break: break-all; max-height: 180px; overflow: auto; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 11.5px; color: var(--text-2); margin-top: 8px; }
.ed-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
.ed-grid label, .ed-full { font-size: 12px; color: var(--text-3); display: block; }
.ed-grid input, .ed-full input { width: 100%; box-sizing: border-box; margin-top: 3px; }
.ed-full { margin-bottom: 8px; }
.estep { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; background: var(--bg); }
.estep-top { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
.estep-num { font-weight: 650; font-size: 12.5px; color: var(--accent); white-space: nowrap; }
.estep-top input { flex: 1; min-width: 0; }
.estep textarea { margin-bottom: 6px; }
.estep-row { display: flex; gap: 8px; margin-bottom: 6px; }
.estep-row input { flex: 1; min-width: 0; }
.estep-speclab { font-size: 11.5px; color: var(--text-3); margin: 0 0 4px; }
.estep-specview { white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; background: var(--surface); border: 1px dashed var(--border); border-radius: 8px; padding: 8px 10px; font-size: 12px; color: var(--text-2); margin-bottom: 6px; }
.estep-mv { padding: 3px 8px; }
.ed-ops { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
.usage summary { cursor: pointer; font-weight: 650; font-size: 13.5px; list-style: none; }
.usage summary::-webkit-details-marker { display: none; }
.usage summary::before { content: '▸ '; color: var(--accent); }
.usage[open] summary::before { content: '▾ '; }
.usage-body { margin-top: 10px; }
.usage-body ul { margin: 0; padding-left: 18px; }
.usage-body li { margin: 6px 0; font-size: 12.5px; color: var(--text-2); line-height: 1.7; }
.usage-body code { background: var(--bg); border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; font-size: 11.5px; }
.adv-row { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-2); margin: 2px 0 10px; cursor: pointer; user-select: none; }
.adv-row input { width: auto; margin: 0; accent-color: var(--accent); cursor: pointer; }
.estep-adv { max-width: 108px; }
`;

const BODY = `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>流程机</h1>
      <div class="sub">任务级流程引擎 · 模板即数据（面板可视化编辑 / flows 目录 JSON）· 面包屑每轮注入 · 验证门 fail-closed · 数据仅在本机</div>
    </div>
    <div class="spacer"></div>
  </div>

  <div id="content">
    <div class="tiles">
      <div class="tile hero"><div class="lbl">活动流程</div><div class="num" id="kActive">–</div><div class="sub2">项目 + 宿主全局</div></div>
      <div class="tile"><div class="lbl">已完成</div><div class="num" id="kFin">–</div><div class="sub2">报告写入 .aimux/flow/</div></div>
      <div class="tile"><div class="lbl">已中止</div><div class="num" id="kAbort">–</div><div class="sub2">全程留痕</div></div>
      <div class="tile"><div class="lbl">门拦截</div><div class="num" id="kGate">–</div><div class="sub2">验证未通过的推进尝试</div></div>
    </div>

    <details class="card usage">
      <summary>使用方式——会话里怎么触发 · 模板怎么选 · 推进节奏怎么配 · 文档落在哪</summary>
      <div class="usage-body"><ul>
        <li><b>会话里触发（推荐）</b>：在 Z Code / Claude Code 会话输入 <code>$aimux-flow-runner &lt;需求一句话&gt;</code>（或 / 提及、步骤技能 /aimux-flow-grill 等）——提及即自动启动流程并落到第 1 步，不用手敲 start；同一项目可先后触发多条，各条完全独立：从哪个会话触发就绑定哪个会话，各会话只看到自己那条的注入，互不打扰。误触可 <code>aimux run flow-runner abort --run &lt;id&gt;</code> 撤销（留痕）。</li>
        <li><b>指定模板</b>：提及后第一个词写模板 id——<code>$aimux-flow-runner bugfix 修复登录样式</code>；不写用默认 standard-dev（内置另有 standard-dev-arch / bugfix，「流程模板」卡可自定义）。技能名自带映射：$aimux-flow-diagnosing→bugfix、$aimux-flow-architecture→standard-dev-arch。CLI 等价：<code>aimux run flow-runner start [模板] &lt;需求&gt;</code>。</li>
        <li><b>步骤技能</b>：每步指引里带建议技能命令（如 <code>/aimux-flow-require</code>），会话里直接输入即调用该步执行细则。</li>
        <li><b>推进节奏</b>：默认逐步确认——每步完成后 agent 先汇报、等你确认再推进。按模板 / 按步骤可配：「流程模板」卡编辑模板，模板级勾选「无问题时自动推进」，每个步骤的「推进」下拉可覆盖（跟随 / 自动 / 确认）；全局兜底默认用配置 <code>plugins.flow-runner.autoAdvance</code>。</li>
        <li><b>文档根目录</b>：产出文档（需求/设计/清单/报告）写到「启动时宿主端打开的目录」的相对路径下，不散进单个工程仓库——多仓改动就把宿主开在工程容器目录（如 1.sourceCode）再触发；报告在 &lt;文档根目录&gt;/.aimux/flow/。</li>
        <li><b>宿主全局流程</b>：启动区选「宿主端全局」，或 CLI <code>aimux run flow-runner start --host &lt;宿主id&gt; [模板] &lt;需求&gt;</code>——该端所有会话无论目录都生效；同目录的项目流程优先于宿主全局。</li>
      </ul></div>
    </details>

    <div class="card">
      <div class="head"><div><h2>当前流程</h2><div class="hint">按项目/宿主分组显示；推进时若当前步带验证门，自动运行测试命令——失败停在该步（修复后再推进）；强制放行必须填理由（留痕）· 各条流程完全独立互不干扰——CLI 操作用 --run &lt;运行id&gt; 指定目标 · 「会话」chip = 绑定该会话，只在那条会话里注入</div></div></div>
      <div id="runsBody"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>启动新流程</h2><div class="hint">作用域二选一：「项目目录」= 挂某个项目（该目录及子目录的会话生效，别的目录不受打扰）；「宿主端全局」= 挂某个宿主端（该端所有会话无论目录都生效）。同一目录/宿主可同时开多条——各自独立运行 id，状态/步骤/验证门/报告完全隔离（从面板/CLI 启动的不绑定会话、所有会话可见；会话里提及触发的自动绑定该会话、只在该会话注入）；会话同时命中两种作用域时项目流程优先</div></div></div>
      <div class="start-scope">
        <label><input type="radio" name="startScope" value="project" checked> 项目目录</label>
        <label><input type="radio" name="startScope" value="host"> 宿主端全局</label>
      </div>
      <div class="start-config" id="configuredLine"></div>
      <div class="start-grid">
        <input type="text" id="startCwd" list="projList" placeholder="项目目录（绝对路径，如 D:/project/xxx；可手输或点「浏览」选择）">
        <select id="startHost" style="display:none;grid-column:span 2"></select>
        <datalist id="projList"></datalist>
        <button class="btn" id="browseBtn" title="打开目录选择器，浏览本机目录选一个作为项目目录">浏览…</button>
        <select id="startFlow"></select>
        <input type="text" id="startTitle" placeholder="一句话需求（做什么 · 验收标准）">
        <button class="btn primary" id="startBtn">启动</button>
      </div>
      <div class="msg" id="startMsg"></div>
    </div>

    <div class="card">
      <div class="head">
        <div><h2>流程模板</h2><div class="hint">模板 = 一条流程的定义：几步、每步做什么（指引）、不可违反的红线（每轮强提醒）、建议用哪个技能、该步的契约文档（spec）、推进前要不要过验证门 · 内置可「编辑」成同名覆盖，自定义可改可删 · 「建议技能」列指向技能库：选中即自动携带该技能的 SPEC.md 契约（未收录标红，Skills 页收录/创建后转正常）</div></div>
        <button class="btn" id="newFlowBtn">+ 新建模板</button>
      </div>
      <div id="flowsBody" style="overflow-x:auto"></div>
    </div>

    <div class="card" id="editorCard" style="display:none">
      <div class="head"><div><h2 id="edTitle">编辑模板</h2><div class="hint" id="edHint"></div></div></div>
      <div class="ed-grid">
        <label>模板 id（文件名，小写字母数字与 -._）<input type="text" id="edId" placeholder="如 my-flow"></label>
        <label>名称<input type="text" id="edName" placeholder="如 我的开发流程"></label>
      </div>
      <label class="ed-full">描述（可选）<input type="text" id="edDesc" placeholder="一句话说明这条流程适合什么"></label>
      <label class="adv-row" title="勾选：该模板每步完成后无需确认即可推进下一步；不勾选（默认）：每步完成都要向你汇报并等确认。每个步骤的「推进」下拉可单独覆盖"><input type="checkbox" id="edAutoAdv"> 模板默认：无问题时自动推进——<b>不勾选即每步都需你确认</b>（步骤级「推进」下拉可覆盖）</label>
      <div id="edSteps"></div>
      <div class="ed-ops">
        <button class="btn" id="edAddStep">+ 添加步骤</button>
        <button class="btn primary" id="edSave">保存</button>
        <button class="btn" id="edCancel">取消</button>
        <span class="msg" id="edMsg"></span>
      </div>
      <datalist id="skillList"></datalist>
    </div>

    <div class="card">
      <div class="head"><div><h2>历史流程</h2><div class="hint">含已完成与已中止 · 报告在项目流程各自的 .aimux/flow/（宿主全局流程落在推进时所在项目）</div></div></div>
      <div id="historyBody" style="overflow-x:auto"></div>
    </div>

    <div class="card">
      <div class="head"><div><h2>最近事件</h2><div class="hint">最近 100 条流转记录 · 按流程分组，点击组头展开明细 · 同步出现在「工作日志」时间线</div></div></div>
      <div id="eventsBody"></div>
    </div>

    <div class="dp-mask" id="dpMask" style="display:none">
      <div class="dp-box">
        <div class="dp-title">选择项目目录——点目录名进入子目录，「选择当前目录」写回项目目录框</div>
        <div class="dp-bar">
          <button class="btn small" id="dpUp">上级</button>
          <input type="text" id="dpPath" placeholder="输入/粘贴目录路径，回车跳转">
          <button class="btn small" id="dpGo">跳转</button>
        </div>
        <div class="dp-cur" id="dpCur"></div>
        <div class="dp-list" id="dpList"></div>
        <div class="dp-ops">
          <button class="btn primary" id="dpPick">选择当前目录</button>
          <button class="btn" id="dpCancel">取消</button>
          <span class="msg" id="dpMsg"></span>
        </div>
      </div>
    </div>

    <div class="foot-note">aimux plugin: flow-runner · 引擎是机制、模板是数据 · 全部数据仅存于本机 AIMUX_HOME 目录 · 每 30s 自动刷新</div>
  </div>
</div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var API = '/api/p/flow-runner';
  var TONE_BY_ACTION = { start: 'ok', next: '', back: 'warn', force: 'warn', 'gate-fail': 'err', finish: 'ok', abort: 'warn' };
  var skillsCache = [];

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
  function shortPath(p) {
    var s = String(p || '');
    var parts = s.split('/');
    if (parts.length < 2) parts = s.split(String.fromCharCode(92));
    return parts.length > 2 ? parts.slice(-2).join('/') : s;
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
  function pill(text, cls) {
    var s = document.createElement('span');
    s.className = 'pill ' + cls;
    s.textContent = text;
    return s;
  }
  function chip(text, warn) {
    var s = document.createElement('span');
    s.className = 'chip' + (warn ? ' warn' : '');
    s.textContent = text;
    return s;
  }
  function post(route, body) {
    return fetch(API + '/' + route, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-aimux-request': '1' },
      body: JSON.stringify(body),
    }).then(function (r) { return r.json(); }).catch(function () { return null; });
  }
  function skillKnown(name) {
    for (var i = 0; i < skillsCache.length; i += 1) if (skillsCache[i].name === name) return true;
    return false;
  }

  var lastGateOutput = null;
  var activesCache = []; // 最近一次 render 的进行中流程（启动表单「已配置」条与查重提示共用）
  /* 自动刷新静默化：payload 签名没变就不动 DOM——30s 轮询绝大多数时候数据不变，
   * 整页重绘（暗一下/高度抖动）纯粹是打扰。签名只对「渲染输入」负责，数据变了自然失效重绘。 */
  var lastSummarySig = '';
  var lastEventsSig = '';

  function renderStats(s) {
    document.getElementById('kActive').textContent = String(s.active || 0);
    document.getElementById('kFin').textContent = String(s.finished || 0);
    document.getElementById('kAbort').textContent = String(s.aborted || 0);
    document.getElementById('kGate').textContent = String(s.gateFails || 0);
  }

  function runCard(run) {
    var card = div('run');
    var top = div('run-top');
    top.appendChild(div('run-name', run.flowName || run.flow));
    top.appendChild(pill('第 ' + (run.step + 1) + '/' + (run.totalSteps || '?') + ' 步', 'active'));
    if (run.runId) {
      var rc = chip('运行 ' + run.runId);
      rc.title = '运行 id：同作用域多条并存时用来区分——CLI 里 next/back/abort/current --run ' + run.runId + ' 精确操作本条';
      top.appendChild(rc);
    }
    if (run.session) {
      var sc = chip('会话 ' + String(run.session).slice(0, 8));
      sc.title = '绑定会话：' + (run.sessionHost || '?') + ' / ' + run.session + '——该会话（同宿主）的面包屑默认只注入本条；其它会话在自己一条可见流程都没有时兜底看到全部（不会成孤儿）';
      top.appendChild(sc);
    }
    if (run.title) top.appendChild(div('run-title', run.title));
    top.appendChild(div('run-proj', run.scope === 'host' ? ('宿主端全局 · ' + run.host) : run.cwd));
    if (run.docsDir && run.docsDir !== run.cwd) {
      var dd = div('run-proj');
      dd.textContent = '文档根目录：' + run.docsDir;
      dd.title = '产出文档（需求/设计/清单/报告）写到该目录下——宿主端启动流程时打开的目录';
      top.appendChild(dd);
    }
    card.appendChild(top);

    var segs = div('segs');
    (run.steps || []).forEach(function (st, i) {
      var s = document.createElement('div');
      s.className = 'seg-step' + (run.status !== 'active' ? ' done' : i < run.step ? ' done' : i === run.step ? ' cur' : '');
      s.title = (i + 1) + '. ' + st.title + (st.gate ? '（验证门）' : '');
      segs.appendChild(s);
    });
    card.appendChild(segs);

    var cur = div('run-cur');
    var statusText = run.status === 'active'
      ? '当前：' : (run.status === 'finished' ? '已完成 · 止步于：' : '已中止 · 止步于：');
    var b = document.createElement('b');
    b.textContent = (run.step + 1) + '. ' + (run.stepTitle || '');
    cur.appendChild(document.createTextNode(statusText));
    cur.appendChild(b);
    var curSkill = run.status === 'active' && run.steps && run.steps[run.step] && run.steps[run.step].skill;
    if (curSkill) {
      cur.appendChild(document.createTextNode(' · 建议技能 '));
      var sk = document.createElement('code');
      sk.textContent = '/' + curSkill;
      sk.title = '在会话里直接输入该命令调用本步建议技能';
      cur.appendChild(sk);
    }
    if (run.report) {
      cur.appendChild(document.createTextNode(' · 报告 '));
      var rp = document.createElement('span');
      rp.className = 'mono';
      rp.textContent = shortPath(run.report);
      rp.title = run.report;
      cur.appendChild(rp);
    }
    card.appendChild(cur);

    if (run.status === 'active') {
      var ops = div('run-ops');
      var note = document.createElement('input');
      note.type = 'text';
      note.placeholder = '备注（强制放行时必填理由，留痕）';
      ops.appendChild(note);
      [['推进', 'next', true], ['强制推进', 'force', false], ['回退', 'back', false], ['中止', 'abort', false]].forEach(function (spec) {
        var btn = document.createElement('button');
        btn.className = 'btn' + (spec[2] ? ' primary' : '');
        btn.textContent = spec[0];
        btn.addEventListener('click', function () {
          var noteText = note.value.trim();
          if (spec[1] === 'force' && !noteText) { flash('强制放行必须先填理由（留痕）', 'err'); return; }
          if (spec[1] === 'abort' && !noteText && !window.confirm('确定中止该流程？（留痕，不可继续）')) return;
          btn.disabled = true;
          var actBody = { action: spec[1] === 'force' ? 'next' : spec[1], force: spec[1] === 'force', note: noteText, run: run.runId || '' };
          if (run.scope === 'host') actBody.host = run.host; else actBody.cwd = run.cwd;
          post('action', actBody).then(function (j) {
            btn.disabled = false;
            if (!j) { flash('操作失败：网络错误', 'err'); return; }
            if (j.blocked) {
              lastGateOutput = j.gate && j.gate.output ? j.gate.output : '';
              flash(j.error || '验证门未通过', 'err');
              load();
              return;
            }
            if (!j.ok) { flash(j.error || '操作失败', 'err'); return; }
            flash(j.finished ? '流程已完成，报告：' + (j.report || '') : '已推进', 'ok');
            load();
          });
        });
        ops.appendChild(btn);
      });
      card.appendChild(ops);
    }
    return card;
  }

  function flash(text, cls) {
    var m = document.getElementById('runsMsg');
    if (!m) return;
    m.textContent = text;
    m.className = 'msg ' + (cls || '');
  }

  // ---------- 模板编辑器 ----------
  var edState = { isNew: true, steps: [] };
  var GATE_OPTIONS = [
    ['', '无验证门（推进不跑命令）'],
    ['auto', 'auto · 自动探测项目测试命令（推荐）'],
    ['npm test', 'npm test'],
    ['npx vitest run', 'npx vitest run'],
    ['npm run build', 'npm run build'],
    ['pytest', 'pytest'],
    ['__custom', '自定义命令…'],
  ];

  function gatePreset(cmd) {
    for (var i = 0; i < GATE_OPTIONS.length; i += 1) if (GATE_OPTIONS[i][0] === cmd) return cmd;
    return '__custom';
  }

  function stepBlock(st, i) {
    var box = div('estep');
    var top = div('estep-top');
    top.appendChild(div('estep-num', '第 ' + (i + 1) + ' 步'));
    var idIn = document.createElement('input');
    idIn.type = 'text'; idIn.placeholder = '步骤 id'; idIn.value = st.id;
    idIn.addEventListener('input', function () { st.id = idIn.value; });
    top.appendChild(idIn);
    var tiIn = document.createElement('input');
    tiIn.type = 'text'; tiIn.placeholder = '标题（如 需求分析）'; tiIn.value = st.title;
    tiIn.addEventListener('input', function () { st.title = tiIn.value; });
    top.appendChild(tiIn);
    [['↑', -1], ['↓', 1]].forEach(function (mv) {
      var b = document.createElement('button');
      b.className = 'btn small estep-mv';
      b.textContent = mv[0];
      b.addEventListener('click', function () {
        var j = i + mv[1];
        if (j < 0 || j >= edState.steps.length) return;
        var t = edState.steps[i];
        edState.steps[i] = edState.steps[j];
        edState.steps[j] = t;
        renderEditorSteps();
      });
      top.appendChild(b);
    });
    var del = document.createElement('button');
    del.className = 'btn small danger';
    del.textContent = '删';
    del.addEventListener('click', function () {
      edState.steps.splice(i, 1);
      renderEditorSteps();
    });
    top.appendChild(del);
    box.appendChild(top);

    var guide = document.createElement('textarea');
    guide.rows = 2;
    guide.placeholder = '指引：该步要做什么（面包屑每轮携带的一行）';
    guide.value = st.guide;
    guide.addEventListener('input', function () { st.guide = guide.value; });
    box.appendChild(guide);

    var guard = document.createElement('input');
    guard.type = 'text';
    guard.placeholder = '红线（可选，；分隔，≤4 条）：违反代价最高的禁令——进该步置顶 + 每轮面包屑尾随强提醒';
    guard.title = '只写红线（如「本步不改代码」「拍板项等用户确认」），普通要求留在指引/契约。长版面包屑只播一次，红线会随每轮短面包屑反复提醒';
    guard.value = st.guardRaw || '';
    guard.addEventListener('input', function () { st.guardRaw = guard.value; });
    box.appendChild(guard);

    var row = div('estep-row');
    var skill = document.createElement('input');
    skill.type = 'text';
    skill.setAttribute('list', 'skillList');
    skill.placeholder = '建议技能（可选）——可输任意名字，下拉仅是技能库候选；技能带 SPEC.md 时进本步自动注入契约';
    skill.title = '建议技能 = 这一步推荐 Agent 使用的技能。可直接输入任意名字，不要求技能库已收录：未收录时面包屑会提醒先收录/创建，契约不注入但流程不阻塞；收录同名技能（带 SPEC.md）后契约自动生效——skill 触发对应的 spec';
    skill.value = st.skill;
    skill.addEventListener('input', function () { st.skill = skill.value; });
    row.appendChild(skill);
    var gateSel = document.createElement('select');
    gateSel.title = '验证门：离开这一步前自动运行的命令，exit≠0 就停在本步（fail-closed）';
    GATE_OPTIONS.forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      gateSel.appendChild(o);
    });
    var preset = gatePreset(st.gate);
    gateSel.value = preset;
    row.appendChild(gateSel);
    var gateCustom = document.createElement('input');
    gateCustom.type = 'text';
    gateCustom.placeholder = '自定义门命令（在项目目录里跑，如 npm run test:ci）';
    gateCustom.value = preset === '__custom' ? st.gate : '';
    gateCustom.style.display = preset === '__custom' ? '' : 'none';
    gateCustom.addEventListener('input', function () { st.gate = gateCustom.value; });
    gateSel.addEventListener('change', function () {
      var v = gateSel.value;
      gateCustom.style.display = v === '__custom' ? '' : 'none';
      if (v === '__custom') { st.gate = gateCustom.value; gateCustom.focus(); }
      else st.gate = v;
    });
    row.appendChild(gateCustom);
    var advSel = document.createElement('select');
    advSel.className = 'estep-adv';
    advSel.title = '推进节奏（本步完成后）：跟随 = 用模板级勾选；自动 = 无需用户确认即可推进下一步；确认 = 必须先向用户汇报等确认';
    [['', '推进:跟随'], ['true', '推进:自动'], ['false', '推进:确认']].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      advSel.appendChild(o);
    });
    advSel.value = st.autoAdvance === undefined || st.autoAdvance === null ? '' : (st.autoAdvance ? 'true' : 'false');
    advSel.addEventListener('change', function () {
      if (advSel.value === '') delete st.autoAdvance;
      else st.autoAdvance = advSel.value === 'true';
    });
    row.appendChild(advSel);
    box.appendChild(row);

    var spec = document.createElement('textarea');
    spec.rows = 3;
    spec.placeholder = '步骤契约 spec（可选）：进入该步时一次性完整注入给 Agent 的规则文档——验收标准、约束清单、产出模板。留空则自动用建议技能自带的 SPEC.md';
    spec.value = st.spec;
    spec.addEventListener('input', function () { st.spec = spec.value; });
    box.appendChild(spec);

    var specLab = div('estep-speclab');
    var specView = null;
    if (st.specSource === 'skill') {
      specLab.textContent = '当前生效契约（只读预览）· 来源：技能 ' + st.skill + ' 的 SPEC.md——上面 inline 框留空就用这份，填了 inline 则覆盖';
      specView = div('estep-specview', st.resolvedSpec);
    } else if (st.specSource === 'file') {
      specLab.textContent = '当前生效契约（只读预览）· 来源：契约文件 ' + st.specFile;
      specView = div('estep-specview', st.resolvedSpec);
    } else if (st.specSource === 'inline') {
      specLab.textContent = '当前生效契约：上方 inline 正文（优先于契约文件与技能 SPEC.md）';
    } else {
      specLab.textContent = '当前无生效契约——可写 inline 正文、指定契约文件，或选一个带 SPEC.md 的建议技能';
    }
    var labText = specLab.textContent;
    box.appendChild(specLab);
    if (specView) box.appendChild(specView);
    spec.addEventListener('input', function () {
      var hasInline = spec.value.trim().length > 0;
      if (specView) specView.style.display = hasInline ? 'none' : '';
      specLab.textContent = hasInline ? '当前生效契约：上方 inline 正文（优先于契约文件与技能 SPEC.md）' : labText;
    });

    var row2 = div('estep-row');
    var specFile = document.createElement('input');
    specFile.type = 'text';
    specFile.placeholder = '契约文件（可选，相对 flows 目录，如 specs/a.md）';
    specFile.value = st.specFile;
    specFile.addEventListener('input', function () { st.specFile = specFile.value; });
    row2.appendChild(specFile);
    var upBtn = document.createElement('button');
    upBtn.className = 'btn small';
    upBtn.textContent = '上传…';
    upBtn.title = '把本机的一份契约文档（.md/.txt）传到 flows/specs/ 并填到左边';
    var fileIn = document.createElement('input');
    fileIn.type = 'file';
    fileIn.accept = '.md,.markdown,.txt';
    fileIn.style.display = 'none';
    upBtn.addEventListener('click', function () { fileIn.click(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files && fileIn.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        post('flow/upload-spec', { name: f.name, content: String(reader.result || '') }).then(function (j) {
          var msg = document.getElementById('edMsg');
          if (!j || !j.ok) { msg.textContent = (j && j.error) || '上传失败'; msg.className = 'msg err'; return; }
          specFile.value = j.relPath;
          st.specFile = j.relPath;
          msg.textContent = '契约文件已上传：' + j.relPath;
          msg.className = 'msg ok';
        });
      };
      reader.readAsText(f);
    });
    row2.appendChild(upBtn);
    row2.appendChild(fileIn);
    box.appendChild(row2);
    return box;
  }

  function renderEditorSteps() {
    var host = document.getElementById('edSteps');
    host.innerHTML = '';
    if (!edState.steps.length) host.appendChild(div('empty', '至少需要一个步骤'));
    edState.steps.forEach(function (st, i) { host.appendChild(stepBlock(st, i)); });
  }

  function openEditor(flow, isNew, fileExists) {
    edState.isNew = isNew;
    edState.steps = flow ? flow.steps.map(function (s) {
      return {
        id: s.id, title: s.title, guide: s.guide,
        guardRaw: (s.guard || []).join('；'),
        skill: s.skill || '', spec: s.spec || '', specFile: s.specFile || '',
        gate: s.gate ? s.gate.command : '',
        autoAdvance: s.autoAdvance,
        resolvedSpec: s.resolvedSpec || '', specSource: s.specSource || 'none',
      };
    }) : [{ id: 'step-1', title: '', guide: '', guardRaw: '', skill: '', spec: '', specFile: '', gate: '', resolvedSpec: '', specSource: 'none' }];
    document.getElementById('edAutoAdv').checked = flow ? flow.autoAdvance === true : false;
    document.getElementById('edTitle').textContent = isNew ? '新建模板' : '编辑模板：' + flow.id;
    document.getElementById('edId').value = flow ? flow.id : '';
    document.getElementById('edId').readOnly = !isNew;
    document.getElementById('edName').value = flow ? flow.name : '';
    document.getElementById('edDesc').value = flow ? (flow.description || '') : '';
    document.getElementById('edHint').textContent = isNew
      ? '保存到 $AIMUX_HOME/flows/ 立即可用；id 即文件名。每步：指引（每轮面包屑携带）+ 建议技能（选了就自动带它的 SPEC.md 契约）+ 契约 spec（进入该步完整注入一次）+ 验证门（离开该步前跑）'
      : (fileExists
        ? '编辑自定义模板——保存即重写 flows 目录里的同名文件。建议技能选中后自动携带其 SPEC.md 契约，inline spec 优先于技能契约'
        : '这是内置模板——保存后成为同名自定义覆盖（删除覆盖即恢复内置）。建议技能选中后自动携带其 SPEC.md 契约');
    document.getElementById('edMsg').textContent = '';
    renderEditorSteps();
    document.getElementById('editorCard').style.display = '';
    document.getElementById('editorCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function closeEditor() {
    document.getElementById('editorCard').style.display = 'none';
  }

  function collectFlow() {
    var id = document.getElementById('edId').value.trim();
    var name = document.getElementById('edName').value.trim();
    var description = document.getElementById('edDesc').value.trim();
    if (!id) return { error: '模板 id 不能为空' };
    if (!name) return { error: '名称不能为空' };
    if (!edState.steps.length) return { error: '至少需要一个步骤' };
    var steps = [];
    for (var i = 0; i < edState.steps.length; i += 1) {
      var s = edState.steps[i];
      var st = { id: s.id.trim(), title: s.title.trim(), guide: s.guide.trim() };
      if (!st.id || !st.title || !st.guide) return { error: '第 ' + (i + 1) + ' 步缺 id / 标题 / 指引' };
      var graw = (s.guardRaw || '').trim();
      if (graw) st.guard = graw.split(/[；;]/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (s.skill.trim()) st.skill = s.skill.trim();
      if (s.spec.trim()) st.spec = s.spec;
      if (s.specFile.trim()) st.specFile = s.specFile.trim();
      if (s.gate.trim()) st.gate = { command: s.gate.trim() };
      if (s.autoAdvance !== undefined && s.autoAdvance !== null) st.autoAdvance = s.autoAdvance === true;
      steps.push(st);
    }
    var outFlow = { id: id, name: name, description: description, steps: steps };
    if (document.getElementById('edAutoAdv').checked) outFlow.autoAdvance = true;
    return { flow: outFlow };
  }

  function saveEditor() {
    var c = collectFlow();
    var msg = document.getElementById('edMsg');
    if (c.error) { msg.textContent = c.error; msg.className = 'msg err'; return; }
    var btn = document.getElementById('edSave');
    btn.disabled = true;
    post('flow/save', { flow: c.flow }).then(function (j) {
      btn.disabled = false;
      if (!j) { msg.textContent = '保存失败：网络错误'; msg.className = 'msg err'; return; }
      if (!j.ok) { msg.textContent = j.error || '保存失败'; msg.className = 'msg err'; return; }
      closeEditor();
      flash('模板已保存' + (j.overridesBuiltin ? '（同名覆盖内置）' : '') + '，立即可用', 'ok');
      load();
    });
  }

  function editFlow(id) {
    fetch(API + '/flow?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.flow) { flash(j && j.error ? j.error : '模板加载失败', 'err'); return; }
      openEditor(j.flow, false, j.fileExists);
    }).catch(function () { flash('模板加载失败：网络错误', 'err'); });
  }

  function deleteFlow(id) {
    if (!window.confirm('删除自定义模板 ' + id + '？（与内置同名则恢复内置；进行中的流程不受影响但面包屑会消失）')) return;
    post('flow/delete', { id: id }).then(function (j) {
      if (!j) { flash('删除失败：网络错误', 'err'); return; }
      if (!j.ok) { flash(j.error || '删除失败', 'err'); return; }
      flash(j.restoredBuiltin ? '已删除覆盖，内置模板恢复生效' : '模板已删除', 'ok');
      load();
    });
  }

  // ---------- 渲染 ----------

  function render(data) {
    renderStats(data.stats || {});
    skillsCache = data.skills || [];
    var runs = data.runs || [];
    var actives = runs.filter(function (r) { return r.status === 'active'; });
    var history = runs.filter(function (r) { return r.status !== 'active'; });

    var rb = document.getElementById('runsBody');
    rb.innerHTML = '';
    if (!actives.length) {
      var finN = history.filter(function (r) { return r.status === 'finished'; }).length;
      var histHint = history.length ? ('——已结束 ' + history.length + ' 条（完成 ' + finN + ' · 中止 ' + (history.length - finN) + '），记录与报告见下方「历史流程」；') : '——';
      rb.appendChild(div('empty', '暂无进行中的流程' + histHint + '在下方启动（项目目录或宿主端全局），或在项目目录执行 aimux run flow-runner start [模板] <需求>'));
    } else {
      // 按作用域（项目目录 / 宿主端全局）分组：同项目多条运行归一组；
      // actives 已按最近活动排序，组序 = 各组最近运行的先后。组头恒定显示——
      // 用户靠它确认「这条流程挂在哪个项目」，单组时也照出
      var groups = [];
      var byScope = {};
      actives.forEach(function (r) {
        var gk = r.scope === 'host' ? ('host:' + r.host) : normDir(r.cwd);
        var g = byScope[gk];
        if (!g) {
          g = { isHost: r.scope === 'host', host: r.host, cwd: r.cwd, runs: [] };
          byScope[gk] = g;
          groups.push(g);
        }
        g.runs.push(r);
      });
      groups.forEach(function (g) {
        var gh = div('run-group');
        gh.appendChild(div('g-label', g.isHost ? ('宿主端全局 · ' + g.host) : shortPath(g.cwd)));
        var gp = div('g-path', (g.isHost ? '该端所有会话' : g.cwd) + ' · ' + g.runs.length + ' 条进行中');
        gh.appendChild(gp);
        rb.appendChild(gh);
        g.runs.forEach(function (r) { rb.appendChild(runCard(r)); });
      });
    }
    var msg = div('msg');
    msg.id = 'runsMsg';
    rb.appendChild(msg);

    activesCache = actives;
    // 启动卡的「已配置」清单一眼可见：哪些项目/宿主已有进行中流程、走到第几步
    var cfgLine = document.getElementById('configuredLine');
    cfgLine.innerHTML = '';
    if (!actives.length) {
      cfgLine.appendChild(document.createTextNode('当前没有已配置的作用域（没有进行中的流程）'));
    } else {
      cfgLine.appendChild(document.createTextNode('已配置（进行中）：'));
      actives.forEach(function (r) {
        var c = chip((r.scope === 'host' ? ('宿主 ' + r.host) : shortPath(r.cwd)) + ' · 第 ' + (r.step + 1) + '/' + (r.totalSteps || '?') + ' 步');
        c.title = (r.scope === 'host' ? ('宿主全局（' + r.host + '）') : r.cwd) + ' · ' + (r.flowName || r.flow) + (r.title ? ('——' + r.title) : '');
        cfgLine.appendChild(c);
      });
    }

    if (lastGateOutput) {
      var go = div('gate-out', lastGateOutput);
      rb.appendChild(go);
      lastGateOutput = null;
    }

    var dl = document.getElementById('projList');
    dl.innerHTML = '';
    (data.projects || []).forEach(function (p) {
      var o = document.createElement('option');
      o.value = p;
      dl.appendChild(o);
    });
    // 预填最近项目（用户可改）——「项目目录」不再对着空输入框猜
    var cwdIn = document.getElementById('startCwd');
    if (!cwdIn.value && (data.projects || []).length) cwdIn.value = data.projects[0];

    var sf = document.getElementById('startFlow');
    var sig = (data.flows || []).map(function (f) { return f.id; }).join(',');
    if (sig !== sf.getAttribute('data-sig')) {
      sf.setAttribute('data-sig', sig);
      sf.innerHTML = '';
      (data.flows || []).forEach(function (f) {
        var o = document.createElement('option');
        o.value = f.id;
        o.textContent = f.name + '（' + f.steps.length + ' 步）';
        sf.appendChild(o);
      });
    }

    var sh = document.getElementById('startHost');
    var hsig = (data.hosts || []).map(function (h) { return h.id; }).join(',');
    if (hsig !== sh.getAttribute('data-sig')) {
      sh.setAttribute('data-sig', hsig);
      sh.innerHTML = '';
      (data.hosts || []).forEach(function (h) {
        var o = document.createElement('option');
        o.value = h.id;
        o.textContent = h.label + '（' + h.id + '）';
        sh.appendChild(o);
      });
    }

    var sl = document.getElementById('skillList');
    sl.innerHTML = '';
    skillsCache.forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.name;
      o.textContent = s.description || s.title || '';
      sl.appendChild(o);
    });

    var fb = document.getElementById('flowsBody');
    fb.innerHTML = '';
    fb.appendChild(tableFrom(['模板', '名称', '来源', '步骤', '建议技能', '操作'], (data.flows || []).map(function (f) {
      var steps = f.steps.map(function (s, i) { return (i + 1) + '.' + s.title + (s.gate ? '（门）' : ''); }).join(' → ');
      var sk = document.createElement('span');
      var refs = [];
      f.steps.forEach(function (s) { if (s.skill && refs.indexOf(s.skill) < 0) refs.push(s.skill); });
      if (!refs.length) sk.appendChild(document.createTextNode('—'));
      refs.forEach(function (name) {
        var known = skillKnown(name);
        var c = chip(name, !known);
        var lib = null;
        for (var si = 0; si < skillsCache.length; si += 1) if (skillsCache[si].name === name) lib = skillsCache[si];
        c.title = known
          ? (lib && lib.description ? lib.description : '技能库已收录') + (lib && lib.shipped ? '（flow-runner 随带）' : '')
          : '技能库未收录——到「Skills」页收录/创建后可用';
        sk.appendChild(c);
      });
      var ops = document.createElement('span');
      ops.style.whiteSpace = 'nowrap'; // 操作列多按钮：整列不换行，防止按钮叠行错位
      var eb = document.createElement('button');
      eb.className = 'btn small';
      eb.textContent = '编辑';
      eb.addEventListener('click', function () { editFlow(f.id); });
      ops.appendChild(eb);
      if (f.fileExists) {
        var db = document.createElement('button');
        db.className = 'btn small danger';
        db.textContent = '删除';
        db.style.marginLeft = '6px';
        db.addEventListener('click', function () { deleteFlow(f.id); });
        ops.appendChild(db);
      }
      return [f.id, f.name, f.source || '', steps, sk, ops];
    })));
    (data.flowErrors || []).forEach(function (e) {
      fb.appendChild(div('msg err', '模板 ' + e.file + ' 无效：' + e.error));
    });

    var hb = document.getElementById('historyBody');
    hb.innerHTML = '';
    if (!history.length) {
      hb.appendChild(div('empty', '暂无历史流程'));
    } else {
      hb.appendChild(tableFrom(['项目', '流程', '需求', '状态', '开始', '结束', '报告'], history.slice(0, 20).map(function (r) {
        var rp = document.createElement('span');
        rp.className = 'mono';
        rp.textContent = r.report ? shortPath(r.report) : '—';
        if (r.report) rp.title = r.report;
        return [
          r.scope === 'host' ? ('宿主 · ' + r.host) : shortPath(r.cwd), r.flowName || r.flow, r.title || '—',
          pill(r.status === 'finished' ? '已完成' : '已中止', r.status),
          fmtTs(r.startedAt), fmtTs(r.finishedAt), rp,
        ];
      })));
    }
  }

  /* 运行索引：runKey -> { name, title, status }，模板 id -> 名称（事件分组标签用；
   * 事件接口只带模板 id/运行 id，名称从 summary 反查） */
  var runInfo = {};
  var flowNames = {};
  var lastEventsData = null;

  function evGroupOf(o) {
    return o.run ? (o.project + '::' + o.run) : ('legacy::' + o.project + '::' + (o.flow || '?'));
  }

  function renderEvents(ops, labels) {
    var eb = document.getElementById('eventsBody');
    eb.innerHTML = '';
    if (!ops.length) {
      eb.appendChild(div('empty', '暂无流转事件——启动一条流程后，每次推进/回退/门拦截/放行都会列在这里'));
      return;
    }
    // 按流程（运行）分组：多流程并发时平铺会穿插错乱——点击组头展开该流程的明细；
    // 组序 = 各组最新事件的先后（ops 本身新的在前）；最新一组默认展开
    var groups = [];
    var byKey = {};
    ops.forEach(function (o) {
      var k = evGroupOf(o);
      var g = byKey[k];
      if (!g) {
        g = { key: k, legacy: !o.run, run: o.run || '', project: o.project || '', flow: o.flow || '', ops: [] };
        byKey[k] = g;
        groups.push(g);
      }
      g.ops.push(o);
    });
    groups.forEach(function (g, gi) {
      var info = runInfo[g.key] || null;
      var nm = div('ev-name', ((info && info.name) || flowNames[g.flow] || g.flow || '（未知流程）') + (g.legacy ? '（旧事件）' : ''));
      if (info && info.title) nm.title = info.title;
      var wrap = div('ev-group');
      var head = div('ev-head');
      var caret = div('ev-caret', gi === 0 ? '▾' : '▸');
      head.appendChild(caret);
      head.appendChild(nm);
      if (g.run) head.appendChild(chip('运行 ' + g.run));
      var sc = div('ev-scope', g.project.indexOf('host::') === 0 ? ('宿主端全局 · ' + g.project.slice(6)) : shortPath(g.project));
      sc.title = g.project;
      head.appendChild(sc);
      var latest = g.ops[0];
      var lt = TONE_BY_ACTION[latest.action] || '';
      head.appendChild(pill((labels && labels[latest.action]) || latest.action, 'act ' + lt));
      head.appendChild(div('ev-meta', g.ops.length + ' 条 · 最新 ' + fmtTs(latest.ts)));
      wrap.appendChild(head);
      var body = div('ev-body');
      body.style.display = gi === 0 ? '' : 'none';
      body.appendChild(tableFrom(['时间', '事件', '详情', '备注'], g.ops.map(function (o) {
        var t2 = TONE_BY_ACTION[o.action] || '';
        return [fmtTs(o.ts), pill((labels && labels[o.action]) || o.action, 'act ' + t2), o.detail || '—', o.note || '—'];
      })));
      wrap.appendChild(body);
      head.addEventListener('click', function () {
        var open = body.style.display !== 'none';
        body.style.display = open ? 'none' : '';
        caret.textContent = open ? '▸' : '▾';
      });
      eb.appendChild(wrap);
    });
  }

  function load() {
    fetch(API + '/summary').then(function (r) { return r.json(); }).then(function (s) {
      var sig = JSON.stringify(s);
      if (sig !== lastSummarySig) {
        lastSummarySig = sig;
        var hadInfo = false;
        for (var k0 in runInfo) { hadInfo = true; break; }
        runInfo = {};
        (s.runs || []).forEach(function (r) { if (r.runKey) runInfo[r.runKey] = { name: r.flowName || r.flow, title: r.title || '', status: r.status }; });
        flowNames = {};
        (s.flows || []).forEach(function (f) { flowNames[f.id] = f.name; });
        render(s);
        // 事件可能先于首个 summary 渲染过（当时没有运行索引）——索引就绪后补一次重渲
        if (!hadInfo && lastEventsData) renderEvents(lastEventsData.ops, lastEventsData.labels);
      }
    }).catch(function () { /* 摘要失败不阻断事件 */ });
    fetch(API + '/events?limit=100').then(function (r) { return r.json(); }).then(function (j) {
      var sig = JSON.stringify(j);
      if (sig !== lastEventsSig) {
        lastEventsSig = sig;
        lastEventsData = { ops: j.ops || [], labels: j.actionLabels || {} };
        renderEvents(lastEventsData.ops, lastEventsData.labels);
      }
    }).catch(function () { /* 保持旧内容 */ });
  }

  // ---------- 目录选择器（启动表单「浏览」）：路径运算全在服务端，这里只跳转与展示 ----------
  var dpState = { path: '', parent: '' };
  function dpClose() { document.getElementById('dpMask').style.display = 'none'; }
  function dpNav(p) {
    var msg = document.getElementById('dpMsg');
    msg.textContent = '读取中……'; msg.className = 'msg';
    fetch(API + '/browse?path=' + encodeURIComponent(p || '')).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) { msg.textContent = (j && j.error) || '目录读取失败'; msg.className = 'msg err'; return; }
      msg.textContent = j.truncated ? '子目录过多，仅显示前 500 个' : '';
      msg.className = 'msg';
      dpState.path = j.path; dpState.parent = j.parent;
      document.getElementById('dpPath').value = j.path;
      document.getElementById('dpCur').textContent = '当前：' + j.path;
      document.getElementById('dpUp').disabled = (j.parent === j.path);
      var list = document.getElementById('dpList');
      list.innerHTML = '';
      if (!j.dirs.length) list.appendChild(div('dp-empty', '（此目录下没有子目录）'));
      j.dirs.forEach(function (name) {
        var it = div('dp-item', name);
        it.addEventListener('click', function () { dpNav(j.path + '/' + name); });
        list.appendChild(it);
      });
    }).catch(function () { msg.textContent = '目录读取失败'; msg.className = 'msg err'; });
  }
  document.getElementById('browseBtn').addEventListener('click', function () {
    document.getElementById('dpMask').style.display = 'flex';
    dpNav(document.getElementById('startCwd').value.trim());
  });
  document.getElementById('dpUp').addEventListener('click', function () { dpNav(dpState.parent); });
  document.getElementById('dpGo').addEventListener('click', function () { dpNav(document.getElementById('dpPath').value.trim()); });
  document.getElementById('dpPath').addEventListener('keydown', function (e) { if (e.key === 'Enter') dpNav(document.getElementById('dpPath').value.trim()); });
  document.getElementById('dpPick').addEventListener('click', function () {
    if (dpState.path) document.getElementById('startCwd').value = dpState.path;
    dpClose();
  });
  document.getElementById('dpCancel').addEventListener('click', dpClose);
  document.getElementById('dpMask').addEventListener('click', function (e) { if (e.target === this) dpClose(); });

  function scopeIsHost() {
    var r = document.querySelector('input[name="startScope"]:checked');
    return r && r.value === 'host';
  }

  /* 目录归一化（查重用）：去首尾空白、小写、剥尾部斜杠。
   * 反斜杠用 fromCharCode(92) 表示——本页内联脚本不允许出现字面反斜杠。 */
  function normDir(p) {
    var s = String(p || '').trim().toLowerCase();
    var bs = String.fromCharCode(92);
    while (s.length && (s.charAt(s.length - 1) === '/' || s.charAt(s.length - 1) === bs)) s = s.slice(0, -1);
    return s;
  }
  function activeFor(isHost, cwd, hostId) {
    for (var i = 0; i < activesCache.length; i += 1) {
      var r = activesCache[i];
      if (isHost) { if (r.scope === 'host' && r.host === hostId) return r; }
      else if (r.scope !== 'host' && r.cwd && normDir(r.cwd) === normDir(cwd)) return r;
    }
    return null;
  }
  /* 输入的目录/宿主已有进行中流程 ⇒ 黄色提醒（不挡操作，引擎仍会兜底报错） */
  function refreshStartHint() {
    var msg = document.getElementById('startMsg');
    if (msg.className === 'msg ok' || msg.className === 'msg err') return; // 不动启动结果
    var isHost = scopeIsHost();
    var hit = activeFor(isHost, document.getElementById('startCwd').value, document.getElementById('startHost').value);
    if (hit) {
      msg.textContent = '该' + (isHost ? '宿主' : '项目') + '已有进行中流程（' + (hit.flowName || hit.flow) + '，第 ' + (hit.step + 1) + ' 步）——再开一条也可以（多条并存、完全独立互不干扰）；想接力旧流程见上方「当前流程」';
      msg.className = 'msg wn';
    } else if (msg.className === 'msg wn') { msg.textContent = ''; msg.className = 'msg'; }
  }

  document.querySelectorAll('input[name="startScope"]').forEach(function (r) {
    r.addEventListener('change', function () {
      var isHost = scopeIsHost();
      document.getElementById('startCwd').style.display = isHost ? 'none' : '';
      document.getElementById('browseBtn').style.display = isHost ? 'none' : '';
      document.getElementById('startHost').style.display = isHost ? '' : 'none';
      refreshStartHint();
    });
  });
  document.getElementById('startCwd').addEventListener('input', function () {
    var msg = document.getElementById('startMsg');
    if (msg.className === 'msg ok') { msg.textContent = ''; msg.className = 'msg'; } // 启动成功后一改目录就清掉成功语
    refreshStartHint();
  });
  document.getElementById('startHost').addEventListener('change', refreshStartHint);

  document.getElementById('startBtn').addEventListener('click', function () {
    var isHost = scopeIsHost();
    var cwd = document.getElementById('startCwd').value.trim();
    var hostId = document.getElementById('startHost').value;
    var flowId = document.getElementById('startFlow').value;
    var title = document.getElementById('startTitle').value.trim();
    var msg = document.getElementById('startMsg');
    if (!isHost && !cwd) { msg.textContent = '先填项目目录（绝对路径）'; msg.className = 'msg err'; return; }
    if (isHost && !hostId) { msg.textContent = '先选宿主端'; msg.className = 'msg err'; return; }
    var btn = document.getElementById('startBtn');
    btn.disabled = true;
    var body = { action: 'start', flowId: flowId, title: title };
    if (isHost) body.host = hostId; else body.cwd = cwd;
    post('action', body).then(function (j) {
      btn.disabled = false;
      if (!j) { msg.textContent = '启动失败：网络错误'; msg.className = 'msg err'; return; }
      if (!j.ok) { msg.textContent = j.error || '启动失败'; msg.className = 'msg err'; return; }
      document.getElementById('startTitle').value = '';
      var runTag = (j.state && j.state.runId) ? ('（运行 ' + j.state.runId + '）') : '';
      msg.textContent = isHost
        ? ('已启动' + runTag + '——' + hostId + ' 端所有会话（无论目录）将收到步骤面包屑；同宿主可再开多条，互不干扰')
        : ('已启动' + runTag + '——该项目（含子目录）下的会话将自动收到步骤面包屑；同项目可再开多条，互不干扰');
      msg.className = 'msg ok';
      load();
    });
  });

  document.getElementById('newFlowBtn').addEventListener('click', function () { openEditor(null, true, false); });
  document.getElementById('edAddStep').addEventListener('click', function () {
    edState.steps.push({ id: 'step-' + (edState.steps.length + 1), title: '', guide: '', skill: '', spec: '', specFile: '', gate: '', resolvedSpec: '', specSource: 'none' });
    renderEditorSteps();
  });
  document.getElementById('edSave').addEventListener('click', saveEditor);
  document.getElementById('edCancel').addEventListener('click', closeEditor);

  load();
  setInterval(load, 30000);
})();
</script>`;

export function renderFlowPage() {
  return pageShell({ title: '流程机', css: CSS, body: BODY, script: SCRIPT });
}
