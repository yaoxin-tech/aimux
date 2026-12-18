/**
 * Memory-sync dashboard page on the shared page shell: pick a project, edit
 * its canonical memory (.aimux/memory.md) right here — as raw markdown or in
 * per-topic (## 分节) mode — save, and push to every host's always-loaded file
 * with one click. Host-private memory stores (Claude auto-memory…) are
 * harvested back into the canonical file from the same page. Per-target drift
 * status shows which hosts are stale. Same idioms as the other plugin pages:
 * same-origin fetch, textContent for untrusted strings, no ${ in page JS.
 */

import { pageShell } from '../../../src/client/lib/pageStyle.js';

const CSS = `
.editor { width: 100%; min-height: 320px; resize: vertical; font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12.5px; line-height: 1.7; background: var(--bg); color: var(--text); border: 1px solid var(--border-strong); border-radius: 9px; padding: 12px 14px; box-sizing: border-box; }
.editor:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
.small-ed { min-height: 90px; }
select { font: inherit; font-size: 12.5px; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px; padding: 5px 9px; max-width: 320px; }
.btnrow { display: flex; align-items: center; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
.toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.toolbar .grow { flex: 1; }
.sec-item { border: 1px solid var(--border); border-radius: 9px; padding: 10px; margin-top: 10px; }
.sec-head { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
.sec-title { flex: 1; font: inherit; font-size: 13px; font-weight: 600; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px; padding: 5px 9px; box-sizing: border-box; }
`;

const BODY = `
<div class="wrap" id="root">
  <div class="pagehead">
    <div class="ph-title">
      <h1>记忆同步</h1>
      <div class="sub">项目记忆唯一事实源 .aimux/memory.md · 编辑后一键同步到各端必加载文件 · 全部数据在本机</div>
    </div>
    <div class="spacer"></div>
    <select id="pSel" aria-label="选择项目"></select>
    <button class="small" id="btnRefresh">刷新</button>
  </div>

  <div class="card">
    <div class="head"><div><h2>记忆编辑</h2><div class="hint">按 ## 主题分节组织；这里保存的是所有端共享的同一份</div></div></div>
    <div class="toolbar">
      <div class="seg" id="modeSeg">
        <button data-m="raw" aria-pressed="true">源码</button>
        <button data-m="sec" aria-pressed="false">分节</button>
      </div>
      <span class="grow"></span>
      <span class="badge warn" id="pendBadge" style="display:none"></span>
      <button class="small" id="btnHarvest" title="把宿主私有记忆库（Claude / Z Code 的自动记忆目录）里的条目并回事实源；同主题不同内容会保留双方，放进「待整理（冲突）」">回收私有记忆</button>
      <button class="small" id="btnAdopt" style="display:none" title="项目在各端文件（CLAUDE.md / AGENTS.md…）里已有的手写内容（aimux 块之外的部分）：每端并成一个独立主题进事实源，随后该文件重写为纯渲染；写入前自动备份">回收端内既有内容</button>
    </div>
    <textarea class="editor" id="memBody" spellcheck="false" placeholder="还没有记忆 —— 写下这个项目的关键约定、坑、决策……保存后同步到各端。"></textarea>
    <div id="secWrap" style="display:none">
      <div class="hint" style="margin-bottom:6px">前言（不属于任何主题的开头部分，原样保留）</div>
      <textarea class="editor small-ed" id="secPre" spellcheck="false"></textarea>
      <div id="secList"></div>
      <div class="btnrow"><button class="small" id="btnAddSec">＋ 添加主题</button></div>
    </div>
    <div class="btnrow">
      <button class="primary" id="btnSaveSync">保存并同步</button>
      <button id="btnSave">仅保存</button>
      <span class="hint" id="saveState"></span>
    </div>
  </div>

  <div class="card">
    <div class="head"><div><h2>各端同步状态</h2><div class="hint">保存后内容变更的端会标黄「待部署」；「同步」把最新记忆写入该端文件</div></div></div>
    <div id="tgtBody" style="overflow-x:auto"></div>
  </div>

  <div class="card">
    <div class="head"><div><h2>它如何保持一致</h2></div></div>
    <div class="hint" style="line-height:1.9">
      ① <b>读</b>：记忆内容直接渲染进各端每会话必加载的文件（Claude Code 的 CLAUDE.md 标记块 / Z Code·Kimi 等的 AGENTS.md / Cursor 的 .mdc 规则 / GEMINI.md），各端上下文里的记忆字节级一致。记忆超过约 4000 字符时自动切换<b>索引模式</b>：各端只部署主题目录（标题+一行摘要+字符数）和指向 .aimux/memory.md 的取文指引，Agent 按需读取单个主题，不再每次会话背全文；<br>
      ② <b>写</b>：部署块末尾的转向指令告诉 Agent「只改 .aimux/memory.md」，你也可以直接在上面编辑；<br>
      ③ <b>漏</b>：宿主私有记忆库（Claude / Z Code 的自动记忆目录）关不掉，作为暂存区——点「回收私有记忆」并回事实源；同主题内容不同会保留双方，放进「待整理（冲突）」由你裁决。回收只读私有库，从不改写它。Claude Code 装了本插件后全自动：会话结束自动回收并补齐已部署端，会话开始提醒漂移/待回收。端文件里 aimux 块之外的手写内容（如既有 CLAUDE.md）不会自动并回——该端标「含既有内容」时点「回收端内既有内容」，并入事实源后文件重写为纯渲染（自动备份）。
    </div>
  </div>

  <div class="foot-note">aimux plugin: memory-sync · 编辑与同步记录可在「日志」页查看</div>
</div>
`;

const SCRIPT = `
<script>
(function () {
  'use strict';
  var API = '/api/p/memory-sync';
  var pSel = document.getElementById('pSel');
  var memBody = document.getElementById('memBody');
  var saveState = document.getElementById('saveState');
  var tgtBody = document.getElementById('tgtBody');
  var modeSeg = document.getElementById('modeSeg');
  var secWrap = document.getElementById('secWrap');
  var secPre = document.getElementById('secPre');
  var secList = document.getElementById('secList');
  var pendBadge = document.getElementById('pendBadge');
  var mode = 'raw';

  function note(msg) { saveState.textContent = msg; }
  function post(route, body) {
    return fetch(API + '/' + route, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-aimux-request': '1' }, body: JSON.stringify(body || {}),
    }).then(function (r) { return r.json(); });
  }
  function curDir() { return pSel.value; }
  function updatePend(n) {
    pendBadge.style.display = n > 0 ? '' : 'none';
    pendBadge.textContent = '私有库可回收 ' + n + ' 条';
  }

  function renderTargets(targets) {
    tgtBody.textContent = '';
    if (!targets || !targets.length) { return; }
    var adoptable = 0;
    targets.forEach(function (t) { if (t.adoptable) adoptable++; });
    document.getElementById('btnAdopt').style.display = adoptable ? '' : 'none';
    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var trh = document.createElement('tr');
    ['端', '写入文件', '状态', '操作'].forEach(function (h) {
      var th = document.createElement('th'); th.textContent = h; trh.appendChild(th);
    });
    thead.appendChild(trh); table.appendChild(thead);
    var tbody = document.createElement('tbody');
    targets.forEach(function (t) {
      var tr = document.createElement('tr');
      var td1 = document.createElement('td'); td1.textContent = t.label; tr.appendChild(td1);
      var td2 = document.createElement('td'); td2.className = 'cmd'; td2.textContent = t.file; tr.appendChild(td2);
      var td3 = document.createElement('td');
      var badge = document.createElement('span');
      badge.className = 'badge' + (t.state === 'synced' ? ' ok' : t.state === 'drift' ? ' warn' : '');
      badge.textContent = t.state === 'synced' ? '已同步' : t.state === 'drift' ? '待部署' : '未部署';
      td3.appendChild(badge);
      if (t.adoptable) {
        var ab = document.createElement('span');
        ab.className = 'badge warn';
        ab.style.marginLeft = '6px';
        ab.title = '文件里 aimux 块之外还有手写内容，可回收进事实源';
        ab.textContent = '含既有内容';
        td3.appendChild(ab);
      }
      tr.appendChild(td3);
      var td4 = document.createElement('td');
      td4.style.whiteSpace = 'nowrap'; // 操作列多按钮：整列不换行，防止按钮叠行错位
      var b1 = document.createElement('button');
      b1.className = 'small';
      b1.textContent = '同步';
      b1.onclick = function () { doDeploy(t.host); };
      td4.appendChild(b1);
      if (t.state !== 'none') {
        var b2 = document.createElement('button');
        b2.className = 'small danger';
        b2.style.marginLeft = '6px';
        b2.textContent = '移除';
        b2.onclick = function () { doUndeploy(t.host); };
        td4.appendChild(b2);
      }
      tr.appendChild(td4);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tgtBody.appendChild(table);
  }

  /* ---- 分节编辑 ---- */

  function addSectionItem(title, body) {
    var item = document.createElement('div');
    item.className = 'sec-item';
    var head = document.createElement('div');
    head.className = 'sec-head';
    var input = document.createElement('input');
    input.className = 'sec-title';
    input.value = title || '';
    input.placeholder = '主题名（对应 ## 标题）';
    var del = document.createElement('button');
    del.className = 'small danger';
    del.textContent = '删除';
    del.onclick = function () { secList.removeChild(item); };
    head.appendChild(input); head.appendChild(del);
    var ta = document.createElement('textarea');
    ta.className = 'editor small-ed sec-body';
    ta.spellcheck = false;
    ta.value = body || '';
    item.appendChild(head); item.appendChild(ta);
    secList.appendChild(item);
  }

  function loadSections() {
    if (!curDir()) return;
    note('加载中…');
    fetch(API + '/sections?project=' + encodeURIComponent(curDir())).then(function (r) { return r.json(); }).then(function (j) {
      secPre.value = j.preamble || '';
      secList.textContent = '';
      (j.sections || []).forEach(function (s) { addSectionItem(s.title, s.body); });
      note('分节模式：' + (j.sections || []).length + ' 个主题');
    }).catch(function (e) { note('加载失败：' + e); });
  }

  function collectSections() {
    var items = secList.querySelectorAll('.sec-item');
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var title = items[i].querySelector('.sec-title').value.trim();
      var body = items[i].querySelector('.sec-body').value;
      if (!title && !body.trim()) continue;
      if (!title) return { error: '有内容的主题缺少标题——先补上标题再保存' };
      out.push({ title: title, body: body });
    }
    return { sections: out };
  }

  function setMode(m) {
    mode = m;
    var btns = modeSeg.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-m') === m ? 'true' : 'false');
    }
    memBody.style.display = m === 'raw' ? '' : 'none';
    secWrap.style.display = m === 'sec' ? '' : 'none';
    if (m === 'sec') { loadSections(); } else { loadProject(); }
  }

  /* ---- 数据流 ---- */

  function loadProject() {
    if (!curDir()) return;
    note('加载中…');
    fetch(API + '/content?project=' + encodeURIComponent(curDir())).then(function (r) { return r.json(); }).then(function (j) {
      memBody.value = j.content || '';
      renderTargets(j.targets || []);
      updatePend(j.pending || 0);
      note(j.exists ? ('主题数 ' + j.topics) : '该项目还没有记忆文件');
      if (mode === 'sec') loadSections();
    }).catch(function (e) { note('加载失败：' + e); });
  }

  function loadProjects(keep) {
    var prev = keep ? curDir() : '';
    fetch(API + '/projects').then(function (r) { return r.json(); }).then(function (j) {
      pSel.textContent = '';
      (j.projects || []).forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.dir;
        o.title = p.dir; // full path on hover — disambiguates same-name projects
        o.textContent = p.name + (p.exists ? '（' + p.synced + '/' + p.targets + ' 已同步' + (p.drift ? ' · ' + p.drift + ' 待部署' : '') + (p.pending ? ' · 可回收 ' + p.pending : '') + '）' : '（无记忆）');
        pSel.appendChild(o);
      });
      if (prev && (j.projects || []).some(function (p) { return p.dir === prev; })) pSel.value = prev;
      loadProject();
    }).catch(function (e) { note('项目列表加载失败：' + e); });
  }

  function afterSave(j, thenSync) {
    renderTargets(j.targets || []);
    if (!thenSync) {
      note('已保存（备份在同目录 .aimux-bak）——' + (j.targets || []).filter(function (t) { return t.state === 'drift'; }).length + ' 端待部署');
      return;
    }
    note('已保存，同步中…');
    post('deploy', { project: curDir() }).then(function (d) {
      renderTargets(d.targets || j.targets);
      var fails = (d.results || []).filter(function (r) { return !r.ok; });
      note(fails.length ? ('同步完成，' + fails.length + ' 端失败') : '已保存并同步到全部端');
    }).catch(function (e) { note('同步失败：' + e); });
  }

  function saveMem(thenSync) {
    if (mode === 'sec') {
      var c = collectSections();
      if (c.error) { note(c.error); return; }
      note('保存中…');
      post('save-sections', { project: curDir(), preamble: secPre.value, sections: c.sections }).then(function (j) {
        if (!j.ok) { note('保存失败：' + (j.error || '')); return; }
        afterSave(j, thenSync);
      }).catch(function (e) { note('保存失败：' + e); });
      return;
    }
    note('保存中…');
    post('save', { project: curDir(), content: memBody.value }).then(function (j) {
      if (!j.ok) { note('保存失败：' + (j.error || '')); return; }
      afterSave(j, thenSync);
    }).catch(function (e) { note('保存失败：' + e); });
  }

  function doHarvest() {
    note('回收私有记忆中…');
    post('harvest', { project: curDir() }).then(function (j) {
      if (j.error) { note('回收失败：' + j.error); return; }
      renderTargets(j.targets || []);
      updatePend(j.pending || 0);
      if (mode === 'raw') { memBody.value = j.content || ''; } else { loadSections(); }
      note('回收完成：新增 ' + j.merged + ' 个主题 · 冲突 ' + j.conflicts + ' 条（在「待整理（冲突）」）· 跳过 ' + j.skipped + ' 条（已包含）——私有库未改动');
    }).catch(function (e) { note('回收失败：' + e); });
  }

  function doAdopt() {
    if (!confirm('回收端内既有内容？每端手写内容并成独立主题进事实源，随后该文件重写为纯渲染（写入前自动备份）。')) return;
    note('回收端内既有内容中…');
    post('adopt', { project: curDir() }).then(function (j) {
      if (j.error) { note('回收失败：' + j.error); return; }
      renderTargets(j.targets || []);
      updatePend(j.pending || 0);
      if (mode === 'raw') { memBody.value = j.content || ''; } else { loadSections(); }
      note(j.adopted && j.adopted.length
        ? ('已回收 ' + j.adopted.length + ' 个端（' + j.adopted.join('、') + '）：新增 ' + j.merged + ' 个主题' + (j.conflicts ? ' · 冲突 ' + j.conflicts + ' 条见「待整理（冲突）」' : '') + '；端文件已重写为纯渲染（原文件已备份），可在上方编辑删减')
        : '各端没有可回收的既有内容');
    }).catch(function (e) { note('回收失败：' + e); });
  }

  function doDeploy(host) {
    note('同步 ' + host + ' …');
    post('deploy', { project: curDir(), host: host }).then(function (j) {
      renderTargets(j.targets || []);
      note(j.ok ? '已同步' : ('失败：' + ((j.results && j.results[0] && j.results[0].error) || j.error || '')));
    }).catch(function (e) { note('同步失败：' + e); });
  }
  function doUndeploy(host) {
    if (!confirm('移除该端的记忆块？只移除 aimux 部署的标记块，手写内容不动（写入前自动备份）。')) return;
    post('undeploy', { project: curDir(), host: host }).then(function (j) {
      renderTargets(j.targets || []);
      note(j.ok ? '已移除' : ('失败：' + (j.error || '')));
    }).catch(function (e) { note('移除失败：' + e); });
  }

  modeSeg.addEventListener('click', function (ev) {
    var m = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-m');
    if (m && m !== mode) setMode(m);
  });
  document.getElementById('btnAddSec').onclick = function () { addSectionItem('', ''); };
  document.getElementById('btnHarvest').onclick = doHarvest;
  document.getElementById('btnAdopt').onclick = doAdopt;
  pSel.addEventListener('change', loadProject);
  document.getElementById('btnRefresh').onclick = function () { loadProjects(true); };
  document.getElementById('btnSave').onclick = function () { saveMem(false); };
  document.getElementById('btnSaveSync').onclick = function () { saveMem(true); };

  loadProjects(false);
})();
</script>`;

export function renderMemoryPage() {
  return pageShell({ title: '记忆同步', css: CSS, body: BODY, script: SCRIPT });
}
