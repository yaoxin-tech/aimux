/**
 * flow-runner 引擎：每项目状态机 + 验证门 + 面包屑构造 + 报告渲染。
 *
 * 状态：$AIMUX_HOME/state/flow-runner/<项目>.json（每请求热读——面板/CLI
 * 改了，hook 与 ACP 桥下一次提示词即生效，无需重启任何东西）。
 *
 * 机制设计：
 *   面包屑每轮注入：每条提示词都提醒当前步骤（实测最硬的软机制）
 *   验证门 0/1   ：机器校验 fail-closed（不过不得进入下一阶段）
 *   步骤契约 spec：进入该步时完整注入一次，不进每轮短面包屑
 *   --force 留痕 ：人工放行必须留理由
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { flowOf, resolveSpec } from './flows.js';
import { readSkillMeta } from '../../../src/client/foreign.js';

/** 插件随带技能目录（plugins/flow-runner/skills/）：不收录进库也参与解析。 */
export const PLUGIN_SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');

/** 技能解析目录：技能库优先，插件随带兜底。 */
function skillDirs(home) {
  const dirs = [];
  if (home) dirs.push(path.join(home, 'skills'));
  dirs.push(PLUGIN_SKILLS_DIR);
  return dirs;
}

/**
 * 技能提示行（仅长版面包屑用，每步最多读一次库文件，不进热路径）：
 * 库里或插件随带 ⇒ 带描述；都没有 ⇒ 引导先去 Skills 页收录/创建。
 */
export function skillHint(step, home) {
  const name = String(step?.skill || '').trim();
  if (!name) return '';
  for (const d of skillDirs(home)) {
    const desc = readSkillMeta(path.join(d, name)).description || '';
    if (desc) return `建议技能：/${name}——${desc}（会话里直接输入 /${name} 即可调用；未安装到当前宿主时按指引手动执行）`;
  }
  return `建议技能：${name}（技能库未收录——可在面板 Skills 页收录/创建后引用；或按指引手动执行）`;
}

/** 步骤契约：inline spec > specFile > 技能自带 SPEC.md（库/插件随带）。 */
export function resolveStepSpec(step, home) {
  return resolveSpec(step, home, [PLUGIN_SKILLS_DIR]);
}

export const PLUGIN_ID = 'flow-runner';

export const ACTION_LABELS = {
  start: '启动', next: '推进', back: '回退', force: '强制放行',
  'gate-fail': '门拦截', finish: '完成', abort: '中止',
};

const now = () => new Date().toISOString();

/**
 * runKey → 状态文件名键。store.statePath 会 sanitize 且截断 80 字符：长路径的
 * runKey（<长作用域>::<runId>）尾部 runId 会被切掉，同作用域多条运行撞同一
 * 文件互相覆盖。带 runId 的键在这里先压缩作用域部分，保证后缀存活；不带
 * runId 的旧键（裸作用域，含 host::<宿主>——双冒号 sanitize 后与压缩结果一致）
 * 保持原样，与磁盘上的存量状态文件兼容。
 */
function fileKeyOf(runKey) {
  const s = String(runKey || '');
  const i = s.lastIndexOf('::');
  if (i === -1) return s;
  const id = s.slice(i + 2);
  if (!id || s.slice(0, i) === 'host') return s; // host::<宿主> 旧键：原映射已稳定
  const safeScope = s.slice(0, i).replace(/[^\w.-]+/g, '_').slice(0, Math.max(8, 78 - id.length));
  return `${safeScope}__${id}`;
}

export function loadRun(store, cwd) {
  try { return store.loadState(PLUGIN_ID, fileKeyOf(cwd)); } catch { return null; }
}

function saveRun(store, cwd, state) {
  store.saveState(PLUGIN_ID, fileKeyOf(cwd), state);
}

/**
 * 宿主全局流程的状态键：双冒号不会出现在合法路径里，与 cwd 派生键不冲突。
 * 流程作用域 = 项目目录（默认）或宿主端（该宿主所有会话无论目录都生效）——
 * 宿主全局流程由注入点自报身份驱动（Claude Code / Z Code / ACP 桥的 hook/中间件
 * 在安装期就各自绑死了宿主标识）。
 */
export const hostKey = (hostId) => `host::${String(hostId || '').trim()}`;

/** 作用域键：给了 host 就是宿主全局，否则按项目目录（绝对化）。 */
export function scopeKeyOf({ cwd, host } = {}) {
  const h = String(host || '').trim();
  return h ? hostKey(h) : path.resolve(cwd);
}

/** 短运行 id：base36 时间戳尾 4 位 + 2 随机位——用户用 --run 引用它。 */
function newRunId() {
  return `${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

/** 运行键 = 作用域键 + '::' + runId；老状态没有 runId，键 = 作用域键本身（兼容）。 */
export const runKeyOf = (scopeKey, runId) => (runId ? `${scopeKey}::${runId}` : scopeKey);

/** 运行最近活动时间（history 末条，回退 startedAt）——只读兜底与展示排序的依据。 */
const lastActivity = (s) => (Array.isArray(s?.history) && s.history.length ? s.history[s.history.length - 1].ts : s?.startedAt) || '';

/**
 * 文档根目录：流程产出文档（需求/设计/清单/报告…）的落点 = 启动时宿主端打开的目录
 * （启动命令/hook 所在会话的 cwd），由用户在宿主端选择打开哪个目录来掌控——多仓改动
 * 就把宿主开在工程容器上，文档自然不落在单个工程仓库里。老状态缺省回退项目根/会话目录。
 */
export function docsDirOf(state, cwd) {
  return String(state?.docsDir || state?.cwd || cwd || '').trim();
}

/** 启动一条流程。同一作用域可同时有多条进行中的流程——各自独立 runId/runKey，
 * 状态/步骤/门/报告完全隔离，互不干扰（无共享默认指针）。
 * session/sessionHost：从哪个宿主会话里触发的就绑定哪个会话（提及触发自动带上；
 * CLI/面板启动为空 = 项目级流程，所有会话可见）。 */
export function startRun({ store, flows, cwd, host = '', flowId, title = '', session = '', sessionHost = '' }) {
  const scopeKey = scopeKeyOf({ cwd, host });
  const isHost = scopeKey.startsWith('host::');
  const flow = flowOf(flows, flowId);
  if (!flow) return { ok: false, error: `未知流程模板：${flowId}` };
  const ts = now();
  const runId = newRunId();
  const runKey = runKeyOf(scopeKey, runId);
  const state = {
    runId,
    runKey,
    cwd: isHost ? '' : scopeKey, // 宿主全局流程不属于任何项目目录
    docsDir: path.resolve(cwd), // 文档根目录 = 启动时宿主端打开的目录（宿主全局流程同样记下启动者所在目录）
    scope: isHost ? 'host' : 'project',
    host: isHost ? scopeKey.slice(6) : '',
    session: String(session || ''), // 绑定的宿主会话 id（'' = 项目级，不绑定）
    sessionHost: String(sessionHost || ''), // 绑定会话所在宿主（防跨宿主同 id 误认）
    flow: flow.id,
    flowName: flow.name,
    title: String(title || '').trim(),
    step: 0,
    status: 'active',
    startedAt: ts,
    stepStartedAt: ts,
    announced: -1, // 已完整播报过的步序号（面包屑长版只播一次/步）
    history: [{ ts, action: 'start', step: 0, note: String(title || '').trim() }],
    gates: {},
  };
  saveRun(store, runKey, state);
  // 多流程改为完全独立后，旧版聚焦状态文件是死数据——顺手清掉（幂等）
  try { fs.rmSync(path.join(store.stateDir(PLUGIN_ID), '__focus__.json'), { force: true }); } catch { /* best-effort */ }
  return { ok: true, state, flow, step: flow.steps[0], runId };
}

/**
 * 解析操作对象（多流程并存时，各流程完全独立——不设共享默认）：
 *   --run 选择器（id 精确/唯一前缀）> 唯一进行中 >（只读）最近活动。
 * forWrite=true（推进/回退/中止）且多条进行中 ⇒ 报候选、拒绝瞎猜，
 * 必须 --run <id> 显式指定目标，绝不替用户挑一条来改。
 */
export function resolveActiveRun({ store, flows, cwd, host = '', run = '', forWrite = false } = {}) {
  const scopeKey = scopeKeyOf({ cwd, host });
  const all = listRuns(store, flows)
    .filter((r) => r.runKey === scopeKey || r.runKey.startsWith(`${scopeKey}::`));
  const sel = String(run || '').trim();
  if (sel) {
    const hits = all.filter((r) => r.runId === sel || (r.runId && r.runId.startsWith(sel)));
    if (!hits.length) return { ok: false, error: `该作用域没有运行「${sel}」` };
    if (hits.length > 1) return { ok: false, error: `「${sel}」匹配到多条运行：${hits.map((h) => h.runId).join('、')}` };
    return { ok: true, scopeKey, runKey: hits[0].runKey, state: hits[0] };
  }
  const active = all.filter((r) => r.status === 'active');
  if (!active.length) return { ok: false, error: host ? `宿主「${host}」没有进行中的全局流程` : '当前项目没有进行中的流程' };
  if (active.length === 1) return { ok: true, scopeKey, runKey: active[0].runKey, state: active[0] };
  if (forWrite) {
    const list = active.map((r) => `${r.runId || '（旧）'}「${r.flowName || r.flow}」`).join('、');
    return { ok: false, ambiguous: true, candidates: active, error: `本作用域有多条进行中流程（完全独立）——用 --run <id> 指定目标：${list}` };
  }
  active.sort((a, b) => String(lastActivity(b)).localeCompare(String(lastActivity(a))));
  return { ok: true, scopeKey, runKey: active[0].runKey, state: active[0] };
}

/** 自动探测项目测试命令：package.json scripts.test（占位脚本不算）。 */
export function detectTestCommand(cwd) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    const t = pkg?.scripts?.test;
    if (t && !/no test specified/i.test(t)) return 'npm test';
  } catch { /* 无 package.json 或不可读 */ }
  return null;
}

/**
 * 执行某步的验证门。command 'auto' 时探测项目测试命令；探测不到按
 * 「跳过且通过」处理（门是为了拦真实失败，不是为了困住没有测试的项目）。
 */
export function runGate(step, cwd, { timeoutMs = 600000, maxChars = 4000, spawn } = {}) {
  let command = String(step?.gate?.command || '').trim();
  if (!command) return { skipped: true, ok: true, reason: 'no-gate' };
  let detected = false;
  if (command === 'auto') {
    command = detectTestCommand(cwd);
    detected = true;
  }
  if (!command) {
    return { skipped: true, ok: true, reason: 'no-test-command', note: '未检测到测试命令（package.json scripts.test）' };
  }
  const sp = spawn || spawnSync;
  const r = sp(command, { cwd, shell: true, timeout: timeoutMs, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const output = String((r?.stdout || '') + (r?.stderr || '')).slice(-maxChars);
  const code = typeof r?.status === 'number' ? r.status : -1;
  return {
    skipped: false,
    ok: code === 0,
    exitCode: code,
    command,
    detected,
    output,
    error: r?.error ? String(r.error.message || r.error) : '',
  };
}

/**
 * 推进一步：当前步有门先过门——失败且未 --force ⇒ fail-closed 停在本步；
 * --force 放行留痕（note 为理由）。越过最后一步 ⇒ 完成并生成报告。
 * 逐步确认模式（autoAdvance=false）下：无 --note（或用户尚未确认）⇒ fail-closed 拒绝，
 * --note 为确认证明（留痕）。「逐步确认」对 agent 是硬约束，不是提示语。
 */
export function advanceRun({ store, flows, cwd, host = '', run = '', force = false, note = '', runGateFn, gateOptions } = {}) {
  const rs = resolveActiveRun({ store, flows, cwd, host, run, forWrite: true });
  if (!rs.ok) return rs;
  const { runKey } = rs;
  const state = loadRun(store, runKey);
  if (!state || state.status !== 'active') return { ok: false, error: '该流程不在进行中' };
  const flow = flowOf(flows, state.flow);
  if (!flow) return { ok: false, error: `流程模板已不存在：${state.flow}` };
  const step = flow.steps[state.step];
  if (!step) return { ok: false, error: `步骤越界：${state.step}` };
  // 逐步确认（非自动推进）：无 --note（用户确认）⇒ fail-closed 拒绝。
  // 判断只看显式配置——本步/模板配了 autoAdvance=true 才放行；不读全局默认，
  // 否则把全局默认改成「自动」会顺手关掉这个拦停点。
  if (autoAdvanceOf(flow, step, { autoAdvance: false }) !== true && !String(note || '').trim()) {
    state.history.push({ ts: now(), action: 'next-rejected', step: state.step, note: '（缺用户确认，逐步确认模式拦截）' });
    saveRun(store, runKey, state);
    return { ok: false, rejected: true, error: '本步为逐步确认模式：请先向用户汇报本步产出并等其明确同意，再用 --note "用户在会话里明确说可继续推进" 推进。' };
  }
  const ts = now();
  let forced = false;
  // 门与报告落点：项目流程在项目根；宿主全局流程在「推进时所在目录」
  const workDir = state.scope === 'host' ? path.resolve(cwd) : state.cwd;

  if (step.gate) {
    const gate = (runGateFn || runGate)(step, workDir, gateOptions);
    state.gates[step.id] = { ts, ...gate };
    if (!gate.ok && !force) {
      state.history.push({ ts, action: 'gate-fail', step: state.step, note: `${gate.command} → exit ${gate.exitCode}` });
      saveRun(store, runKey, state);
      return { ok: false, blocked: true, gate, state, flow, step, error: '验证门未通过' };
    }
    if (!gate.ok && force) {
      forced = true;
      state.history.push({ ts, action: 'force', step: state.step, note: note || '（未填理由）' });
    }
  }

  const from = state.step;
  if (from + 1 >= flow.steps.length) {
    state.status = 'finished';
    state.finishedAt = ts;
    state.history.push({ ts, action: 'finish', step: from, note: note || '' });
    state.report = writeReport(docsDirOf(state, cwd) || workDir, state, renderReport(state, flow));
    saveRun(store, runKey, state);
    return { ok: true, finished: true, forced, state, flow, report: state.report };
  }
  state.step = from + 1;
  state.stepStartedAt = ts;
  state.history.push({ ts, action: 'next', step: state.step, note: note || '' });
  saveRun(store, runKey, state);
  return { ok: true, finished: false, forced, state, flow, step: flow.steps[state.step], from };
}

export function backRun({ store, flows, cwd, host = '', run = '', note = '' } = {}) {
  const rs = resolveActiveRun({ store, flows, cwd, host, run, forWrite: true });
  if (!rs.ok) return rs;
  const { runKey } = rs;
  const state = loadRun(store, runKey);
  if (!state || state.status !== 'active') return { ok: false, error: '该流程不在进行中' };
  const flow = flowOf(flows, state.flow);
  if (!flow) return { ok: false, error: `流程模板已不存在：${state.flow}` };
  if (state.step <= 0) return { ok: false, error: '已经在第一步' };
  state.step -= 1;
  state.stepStartedAt = now();
  state.history.push({ ts: now(), action: 'back', step: state.step, note: note || '' });
  saveRun(store, runKey, state);
  return { ok: true, state, flow, step: flow.steps[state.step] };
}

export function abortRun({ store, flows, cwd, host = '', run = '', note = '' } = {}) {
  const rs = resolveActiveRun({ store, flows, cwd, host, run, forWrite: true });
  if (!rs.ok) return rs;
  const { runKey } = rs;
  const state = loadRun(store, runKey);
  if (!state || state.status !== 'active') return { ok: false, error: '该流程不在进行中' };
  state.status = 'aborted';
  state.finishedAt = now();
  state.history.push({ ts: now(), action: 'abort', step: state.step, note: note || '' });
  saveRun(store, runKey, state);
  return { ok: true, state };
}

/**
 * 会话可见性（用会话 id 区分并行流程）：
 * 提及触发启动的流程绑定触发它的会话（session + sessionHost）；CLI/面板启动的
 * 不绑定（项目级）。每个会话注入时可见 = 绑定本会话的 + 未绑定的；一个都不可见时
 * 兜底显示全部——绑定随会话结束而失效，兜底保证旧会话留下的流程永远可在新会话
 * 里接手，不会成孤儿。
 */
export function visibleRuns(runs, host, session) {
  const own = runs.filter((r) => !r.session
    || (r.session === session && String(r.sessionHost || '') === String(host || '')));
  if (own.length) return { runs: own, fallback: false };
  return { runs, fallback: true };
}

/**
 * 面包屑状态查找：先按 cwd 逐级向上找最近的「进行中」项目流程作用域；没有则兜底
 * 当前宿主的「进行中」全局流程——更具体的项目流程永远优先于宿主全局流程。
 * Agent 常在项目根的子目录里工作（monorepo / 子应用目录），而流程一般挂在
 * 项目根——严格等值匹配会让子目录里的会话永远看不到面包屑（Z Code 实测
 * 场景：会话在 <根>/education-admin-weixin，流程在 <根>）。只向上不向下，
 * 兄弟目录与更深层子项目的流程不会串味；中途遇到的已结束流程不影响上溯。
 * 多流程并存：作用域内进行中运行按会话可见性过滤后全部返回（并列注入），
 * 按最近活动排序，展示顺序稳定。
 */
function loadActiveRunsForPrompt(store, flows, cwd, host, session) {
  const active = listRuns(store, flows).filter((r) => r.status === 'active');
  const pick = (scopeKey) => {
    const inScope = active
      .filter((r) => r.runKey === scopeKey || r.runKey.startsWith(`${scopeKey}::`))
      .sort((a, b) => String(lastActivity(b)).localeCompare(String(lastActivity(a))));
    if (!inScope.length) return null;
    const vis = visibleRuns(inScope, host, session);
    return {
      runs: vis.runs.map((r) => ({ state: loadRun(store, r.runKey) || r, runKey: r.runKey })),
      fallback: vis.fallback,
      hidden: inScope.length - vis.runs.length,
    };
  };
  let dir = path.resolve(cwd);
  for (;;) {
    const hit = pick(dir);
    if (hit) return hit;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const h = String(host || '').trim();
  return h ? pick(hostKey(h)) : null;
}

/**
 * 推进节奏判定（离开当前步要不要等用户确认）：步骤级 > 模板级 > 插件配置，默认 false（逐步确认）。
 */
export function autoAdvanceOf(flow, step, config) {
  if (step && step.autoAdvance !== undefined) return step.autoAdvance === true;
  if (flow && flow.autoAdvance !== undefined) return flow.autoAdvance === true;
  return config?.autoAdvance === true;
}

/**
 * 面包屑：每轮提示词注入的「当前身处哪一步」。
 * 每条可见流程独立成块（各流程完全独立）：进入新一步的第一轮给长版
 * （完整指引 + 建议技能 + 契约 spec + 门说明），后续轮次给一行短版——
 * 长版只播一次/步/条（各运行自己的 state.announced 记录）。
 * 可见性按会话：绑定本会话的 + 未绑定的；都没有则兜底全部（防孤儿流程）。
 * 多条并存时加一行总头，命令一律带 --run <id> 明确目标。
 * 无进行中流程 ⇒ null（零打扰，也不写任何记录）。
 */
export function buildBreadcrumb({ store, flows, cwd, host, config, session = '' }) {
  const found = loadActiveRunsForPrompt(store, flows, cwd, host, session);
  if (!found || !found.runs.length) return null;
  const home = store?.home;
  const blocks = [];
  let announcedAny = false;
  let first = null;
  for (const { state, runKey } of found.runs) {
    const flow = flowOf(flows, state.flow);
    if (!flow) continue;
    const idx = state.step;
    const step = flow.steps[idx];
    if (!step) continue;
    if (!first) first = { state, flow, step };
    const pos = `第 ${idx + 1}/${flow.steps.length} 步`;
    const name = state.flowName || flow.name;
    // 逐步确认（默认）还是无问题连续推进：步骤级 > 模板级 > 插件配置 autoAdvance
    const autoAdvance = autoAdvanceOf(flow, step, config);
    const runBit = state.runId ? ` --run ${state.runId}` : '';
    const nextCmd = `aimux run flow-runner next${runBit}`;
    const curCmd = `aimux run flow-runner current${runBit}`;
    const backCmd = `aimux run flow-runner back${runBit}`;
    const abortCmd = `aimux run flow-runner abort${runBit}`;
    if (state.announced !== idx) {
      state.announced = idx;
      if (state.scope === 'host') state.lastCwd = path.resolve(cwd); // 面板推进时门/报告的落点（Agent 实际工作目录）
      saveRun(store, runKey, state); // 状态写回它自己的键（项目目录的上级，或 host::<宿主>）
      announcedAny = true;
      const spec = resolveStepSpec(step, home).trim();
      blocks.push([
        `[aimux 流程机] 「${name}」${pos} · ${step.title}${state.runId ? `（运行 ${state.runId}）` : ''}${state.scope === 'host' ? `（宿主 ${state.host} 全局流程）` : ''}${state.session ? '（绑定本会话）' : ''}${state.title ? `——需求：${state.title}` : ''}`,
        Array.isArray(step.guard) && step.guard.length ? `⛔ 本步红线：${step.guard.join('；')}` : '',
        step.guide,
        skillHint(step, home),
        spec ? `本步契约：\n${spec}` : '',
        step.gate ? `本步有验证门：推进时自动运行 ${step.gate.command === 'auto' ? '项目测试命令' : step.gate.command}，失败则停在本步，修复后再推进。` : '',
        `文档根目录：${docsDirOf(state, cwd)}——产出文档（需求/设计/清单/评审等）写到该目录下的相对路径；不要写进其下的工程仓库子目录。`,
        autoAdvance
          ? `完成本步后执行 \`${nextCmd}\` 推进；\`${curCmd}\` 查看本步完整指引；\`${backCmd}\` 回退、\`${abortCmd}\` 中止。未经用户明确同意不要使用 --force。`
          : `完成本步后停下：向用户汇报本步产出并等其确认，得到同意后再执行 \`${nextCmd} --note "用户在会话里明确说可继续推进"\`（autoAdvance=false · 逐步确认模式——缺 --note 会被引擎拒绝）；未经用户明确同意不要推进、不要 --force。\`${curCmd}\` 看完整指引、\`${backCmd}\` 回退、\`${abortCmd}\` 中止。`,
      ].filter(Boolean).join('\n'));
    } else {
      const skillBit = step.skill ? `建议技能 \`/${step.skill}\`（直接输入调用） · ` : '';
      const advanceBit = autoAdvance
        ? `完成后 \`${nextCmd}\` 推进`
        : `本步完成后先向用户汇报、等确认再 \`${nextCmd} --note "用户已确认"\`（逐步确认模式）`;
      // 红线每轮强提醒：长版只播一次，禁令却在每轮都可能被「需求明确」式的判断覆盖
      const guardBit = Array.isArray(step.guard) && step.guard.length ? ` ⛔ 红线：${step.guard.join('；')}` : '';
      blocks.push(`[aimux 流程机] 「${name}」${pos} · ${step.title}${state.runId ? `（运行 ${state.runId}）` : ''}——${step.guide}（${skillBit}${advanceBit}；\`${curCmd}\` 看完整指引）${guardBit}`);
    }
  }
  if (!blocks.length || !first) return null;
  const header = found.fallback
    ? `[aimux 流程机] 本会话暂无绑定流程——显示本作用域全部 ${blocks.length} 条进行中（各自独立互不干扰；接管/推进用 --run <运行id>）`
    : blocks.length > 1
      ? `[aimux 流程机] 本会话 ${blocks.length} 条进行中流程——完全独立、并列注入，各按各的步骤走；推进/回退/中止一律带 --run <运行id> 指定目标`
      : '';
  return {
    text: [header, ...blocks].filter(Boolean).join('\n\n'),
    announced: announcedAny,
    multi: blocks.length,
    state: first.state, flow: first.flow, step: first.step,
  };
}

/** 扫描 state 目录，列出全部流程运行（含已结束与宿主全局），新的在前。 */
export function listRuns(store, flows) {
  const dir = store.stateDir(PLUGIN_ID);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const runs = [];
  for (const f of files) {
    let s = null;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    if (!s || (!s.cwd && s.scope !== 'host')) continue;
    const flow = flowOf(flows, s.flow);
    runs.push({
      ...s,
      // 老状态没有 runId/runKey：键=作用域键本身（兼容读取，不迁移）
      runKey: s.runKey || (s.scope === 'host' ? hostKey(s.host) : s.cwd),
      runId: s.runId || '',
      totalSteps: flow ? flow.steps.length : 0,
      stepTitle: flow?.steps?.[s.step]?.title || '',
      steps: flow ? flow.steps.map((x) => ({ id: x.id, title: x.title, gate: Boolean(x.gate), skill: x.skill || '' })) : [],
    });
  }
  runs.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
  return runs;
}

/** 渲染流程报告（markdown）：元信息 + 步骤时间线 + 验证门结果。 */
export function renderReport(state, flow) {
  const lines = [];
  const statusLabel = state.status === 'finished' ? '已完成' : state.status === 'aborted' ? '已中止' : '进行中';
  lines.push(`# 流程报告：${state.flowName || flow.name}`);
  lines.push('');
  lines.push(`- 需求：${state.title || '（未填写）'}`);
  lines.push(`- 作用域：${state.scope === 'host' ? `宿主端全局（${state.host}）` : '项目'}`);
  lines.push(`- 项目：${state.cwd || '（宿主全局流程——验证门落在推进时所在项目）'}`);
  lines.push(`- 文档根目录：${docsDirOf(state, '') || '（未记录）'}`);
  lines.push(`- 开始：${state.startedAt || ''}`);
  lines.push(`- 结束：${state.finishedAt || '（进行中）'}`);
  lines.push(`- 状态：${statusLabel}`);
  lines.push('');
  lines.push('## 步骤时间线');
  lines.push('');
  lines.push('| 时间 | 事件 | 步骤 | 备注 |');
  lines.push('|---|---|---|---|');
  for (const h of state.history || []) {
    const st = flow.steps[h.step];
    const note = String(h.note || '').split('|').join('/');
    lines.push(`| ${h.ts} | ${ACTION_LABELS[h.action] || h.action} | ${st ? `${h.step + 1}. ${st.title}` : ''} | ${note} |`);
  }
  lines.push('');
  const gates = Object.entries(state.gates || {});
  if (gates.length) {
    lines.push('## 验证门');
    lines.push('');
    for (const [sid, g] of gates) {
      const step = flow.steps.find((x) => x.id === sid);
      const label = g.skipped
        ? `跳过（${g.reason === 'no-test-command' ? '未检测到测试命令' : g.reason}）`
        : (g.ok ? '通过' : `未通过（exit ${g.exitCode}）`);
      lines.push(`- ${step ? step.title : sid}：\`${g.command || '（无命令）'}\` → ${label}`);
    }
    lines.push('');
  }
  lines.push('---');
  lines.push('由 aimux flow-runner 生成');
  return lines.join('\n') + '\n';
}

/** 报告写入 <项目>/.aimux/flow/，返回文件路径。 */
export function writeReport(cwd, state, text) {
  const dir = path.join(cwd, '.aimux', 'flow');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const file = path.join(dir, `${state.flow}${state.runId ? `-${state.runId}` : ''}-${stamp}.md`);
  fs.writeFileSync(file, text);
  return file;
}
