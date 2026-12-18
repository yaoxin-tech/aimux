/**
 * flow-runner 流程模板：引擎是机制（内核），模板是数据。
 *
 * 模板来源两层，后者同名覆盖前者（「内置可改」= 复制一份同名文件改内容）：
 *   内置   BUILTIN_FLOWS（随插件发布）
 *   用户   $AIMUX_HOME/flows/<id>.json（完全自定义，或覆盖内置）
 *
 * 模板结构（每步可挂契约文档，压平成 JSON）：
 *   { id, name, description?, steps: [{ id, title, guide, guard?, skill?, spec?, specFile?, gate? }] }
 *     guide     该步要做什么（面包屑每轮携带的一行指引）
 *     guard     本步红线（短句数组，≤4 条每条 ≤80 字）：违反代价最高的禁令——
 *               进入该步长版面包屑置顶 + 每轮短面包屑尾随强提醒。只写红线，
 *               普通要求留在 guide/spec（长版只播一次，红线每轮都在）
 *     skill     建议技能名（指针到 $AIMUX_HOME/skills/ 技能库：库里有就带上
 *               描述，没收录就提醒先收录/创建；agent 没装该端则按 guide 手动做）
 *     spec      本步契约文档正文（进入该步时完整注入一次，不进每轮短面包屑）
 *     specFile  契约文档文件（相对 $AIMUX_HOME/flows/ 的路径，与 spec 二选一，
 *               适合长契约；面板编辑器写 inline spec，文件档手动放）
 *     gate      { command } —— 推进到下一步前自动执行；'auto' 表示自动探测
 *               项目测试命令（package.json scripts.test）；exit≠0 ⇒ fail-closed
 */

import fs from 'node:fs';
import path from 'node:path';

export const BUILTIN_FLOWS = [
  {
    id: 'standard-dev',
    name: '标准开发流程',
    description: '拷问澄清 → 需求文档 → 详细设计 → TDD 实现 → 测试用例 → 验证与评审（架构是可选支线——需要架构步请选 standard-dev-arch 模板；每步技能随插件自带，契约即技能 SPEC.md；可在 $AIMUX_HOME/flows/standard-dev.json 同名覆盖）',
    steps: [
      {
        id: 'grill',
        title: '拷问澄清',
        guide: '先把想法拷问清楚：挑战术语对齐 CONTEXT.md、锐化模糊词、具体场景压测边界、与既有代码交叉核验；结论当场落词汇表，重大权衡落 ADR。本步不写需求文档。',
        guard: ['只拷问与汇报——不写需求文档、不改代码', '拍板项必须等用户明确确认，不自行默认'],
        skill: 'aimux-flow-grill',
      },
      {
        id: 'require',
        title: '需求文档',
        guide: '把拷问定论形式化：用户故事（作为/我想要/以便于+勾选验收标准）、用例、P0-P3 优先级、非功能需求；落 documents/requirements-analyst/；有未决项走 Gap 协议停下回拷问步，不发明答案。',
        skill: 'aimux-flow-require',
      },
      {
        id: 'design',
        title: '详细设计',
        guide: '从需求文档出详细设计（12 节）：架构文档可选引用不阻断；用深模块词汇（module/interface/seam/depth）设计；涉及界面写 UX 小节（反馈五类/加载四态/适配无障碍）；每个设计元素回指需求；落 documents/detailed-design/。',
        skill: 'aimux-flow-design',
      },
      {
        id: 'code',
        title: 'TDD 实现',
        guide: '先与用户确认 seam，再 red-green：一次一个 vertical slice（先失败测试再刚好通过的实现）；避开三大测试反模式；重构不进循环。设计缺细节停下来问，不发明。',
        skill: 'aimux-flow-code',
      },
      {
        id: 'qa',
        title: '测试用例',
        guide: '从需求+设计生成五类用例（功能/边界/异常/安全/性能），TC 编号规范、等价类边界值、需求追溯矩阵双向闭合；落 documents/test-cases/。',
        skill: 'aimux-flow-qa',
      },
      {
        id: 'verify',
        title: '验证与评审',
        guide: '自动运行项目测试门；通过后做双轴评审（Standards 规范轴 + Spec 需求轴，分开报告不合并）；验收标准逐条核对后生成本次流程报告并收口。',
        skill: 'aimux-flow-verify',
        gate: { command: 'auto' },
      },
    ],
  },
  {
    id: 'standard-dev-arch',
    name: '标准开发流程（含架构设计）',
    description: '拷问澄清 → 需求文档 → 架构设计 → 详细设计 → TDD 实现 → 测试用例 → 验证与评审（与 standard-dev 同链，多一步架构：仅用户明确要求或项目复杂度需要时走这条线；可在 $AIMUX_HOME/flows/standard-dev-arch.json 同名覆盖）',
    steps: [
      {
        id: 'grill',
        title: '拷问澄清',
        guide: '先把想法拷问清楚：挑战术语对齐 CONTEXT.md、锐化模糊词、具体场景压测边界、与既有代码交叉核验；结论当场落词汇表，重大权衡落 ADR。本步不写需求文档。',
        guard: ['只拷问与汇报——不写需求文档、不改代码', '拍板项必须等用户明确确认，不自行默认'],
        skill: 'aimux-flow-grill',
      },
      {
        id: 'require',
        title: '需求文档',
        guide: '把拷问定论形式化：用户故事（作为/我想要/以便于+勾选验收标准）、用例、P0-P3 优先级、非功能需求；落 documents/requirements-analyst/；有未决项走 Gap 协议停下回拷问步，不发明答案。',
        skill: 'aimux-flow-require',
      },
      {
        id: 'architecture',
        title: '架构设计',
        guide: '定全局不定细节：技术选型与取舍理由、服务划分与部署拓扑、容量与系统分级目标（与需求文档一致）、五大部分各配 Mermaid 图、跨模块关键决策落 ADR；不替代详细设计、不深入模块内部；落 documents/architecture/。',
        skill: 'aimux-flow-architecture',
      },
      {
        id: 'design',
        title: '详细设计',
        guide: '从需求文档出详细设计（12 节）：以上一步架构文档为参照不矛盾；用深模块词汇（module/interface/seam/depth）设计；涉及界面写 UX 小节（反馈五类/加载四态/适配无障碍）；每个设计元素回指需求；落 documents/detailed-design/。',
        skill: 'aimux-flow-design',
      },
      {
        id: 'code',
        title: 'TDD 实现',
        guide: '先与用户确认 seam，再 red-green：一次一个 vertical slice（先失败测试再刚好通过的实现）；避开三大测试反模式；重构不进循环。设计缺细节停下来问，不发明。',
        skill: 'aimux-flow-code',
      },
      {
        id: 'qa',
        title: '测试用例',
        guide: '从需求+设计生成五类用例（功能/边界/异常/安全/性能），TC 编号规范、等价类边界值、需求追溯矩阵双向闭合；落 documents/test-cases/。',
        skill: 'aimux-flow-qa',
      },
      {
        id: 'verify',
        title: '验证与评审',
        guide: '自动运行项目测试门；通过后做双轴评审（Standards 规范轴 + Spec 需求轴，分开报告不合并）；验收标准逐条核对后生成本次流程报告并收口。',
        skill: 'aimux-flow-verify',
        gate: { command: 'auto' },
      },
    ],
  },
  {
    id: 'bugfix',
    name: '缺陷修复流程',
    description: '复现 → 定位 → 修复 → 验证（定位步按诊断六阶段：反馈环路→最小化→可证伪假设→单变量插桩→回归测试→清理）',
    steps: [
      { id: 'reproduce', title: '复现', guide: '先建能变红的紧凑反馈环路（失败测试/curl/CLI 快照/重放捕获），跑出用户描述的精确症状；没造出 red-capable 环路不许读代码建理论。', guard: ['没造出 red-capable 反馈环路，不许读代码建理论'] },
      { id: 'locate', title: '定位', guide: '最小化复现（剩下每个元素都承重）→ 列 3-5 个可证伪假设给用户过目 → 单变量插桩（[DEBUG-xxxx] 前缀）；无环不假设。', skill: 'aimux-flow-diagnosing' },
      { id: 'fix', title: '修复', guide: '先在正确 seam 把最小复现转成失败回归测试，看它红再修，修后看绿并复跑原始场景；无正确 seam 本身就是发现，记下来。', skill: 'aimux-flow-code' },
      { id: 'verify', title: '验证', guide: '自动运行项目测试门；通过后清 DEBUG 日志与一次性原型，正确假设写进提交信息，生成修复报告并收口。', skill: 'aimux-flow-verify', gate: { command: 'auto' } },
    ],
  },
];

/** 校验一份模板；返回 { ok, flow?, error? }（field 级纠错，宁缺毋滥）。 */
export function validateFlow(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '不是对象' };
  const id = String(raw.id || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) return { ok: false, error: `id 非法：${raw.id}` };
  const name = String(raw.name || '').trim();
  if (!name) return { ok: false, error: `${id}: 缺 name` };
  const steps = Array.isArray(raw.steps) ? raw.steps : null;
  if (!steps || !steps.length) return { ok: false, error: `${id}: steps 为空` };
  const seen = new Set();
  const out = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i] || {};
    const sid = String(s.id || '').trim();
    if (!sid) return { ok: false, error: `${id}: 第 ${i + 1} 步缺 id` };
    if (seen.has(sid)) return { ok: false, error: `${id}: 步骤 id 重复：${sid}` };
    seen.add(sid);
    const title = String(s.title || '').trim();
    const guide = String(s.guide || '').trim();
    if (!title || !guide) return { ok: false, error: `${id}/${sid}: 缺 title 或 guide` };
    const step = { id: sid, title, guide };
    // guard：本步红线（数组或单条字符串 → 归一为数组），≤4 条每条 ≤80 字
    if (s.guard !== undefined) {
      const raw = Array.isArray(s.guard) ? s.guard : [s.guard];
      const list = raw.map((x) => String(x || '').trim()).filter(Boolean);
      if (!list.length || list.length > 4) return { ok: false, error: `${id}/${sid}: guard 需 1-4 条非空短句` };
      if (list.some((x) => x.length > 80)) return { ok: false, error: `${id}/${sid}: guard 每条 ≤80 字` };
      step.guard = list;
    }
    if (s.skill) step.skill = String(s.skill).trim();
    if (s.spec) step.spec = String(s.spec);
    if (s.specFile) step.specFile = String(s.specFile).trim();
    if (s.gate != null) {
      const command = String(s.gate?.command || '').trim();
      if (!command) return { ok: false, error: `${id}/${sid}: gate 缺 command` };
      step.gate = { command };
    }
    if (s.autoAdvance !== undefined) step.autoAdvance = Boolean(s.autoAdvance); // 三态：缺省跟随模板/全局
    out.push(step);
  }
  return {
    ok: true,
    flow: {
      id, name, description: String(raw.description || ''), steps: out,
      ...(raw.autoAdvance !== undefined ? { autoAdvance: Boolean(raw.autoAdvance) } : {}),
    },
  };
}

/**
 * 加载全部模板：内置 + $AIMUX_HOME/flows/*.json（同名覆盖内置）。
 * @returns { flows, errors } errors: [{file, error}]（坏模板跳过不致命）
 */
export function loadFlows({ home } = {}) {
  const byId = new Map();
  for (const raw of BUILTIN_FLOWS) {
    const v = validateFlow(raw);
    if (v.ok) byId.set(v.flow.id, { ...v.flow, source: '内置' });
  }
  const errors = [];
  const dir = home ? path.join(home, 'flows') : null;
  if (dir) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { files = []; }
    for (const f of files) {
      const file = path.join(dir, f);
      let raw = null;
      try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
        errors.push({ file: f, error: `JSON 解析失败：${err?.message || err}` });
        continue;
      }
      const v = validateFlow(raw);
      if (!v.ok) { errors.push({ file: f, error: v.error }); continue; }
      byId.set(v.flow.id, { ...v.flow, source: byId.has(v.flow.id) ? '自定义（覆盖内置）' : '自定义' });
    }
  }
  return { flows: [...byId.values()], errors };
}

/** 旧模板 id 别名（重命名前的进行中流程/老配置仍能解析到新模板）。 */
const LEGACY_IDS = { dev: 'standard-dev', 'dev-arch': 'standard-dev-arch' };

export function flowOf(flows, id) {
  const list = Array.isArray(flows) ? flows : [];
  return list.find((f) => f.id === id) || list.find((f) => f.id === LEGACY_IDS[id]) || null;
}

// ---------- 自定义模板的写路径（面板编辑器 / 未来的 CLI 共用） ----------

export function flowsDir(home) { return path.join(home, 'flows'); }

/** id 已过 validateFlow 的文件名安全校验（无分隔符），直接拼。 */
export function flowFilePath(home, id) { return path.join(flowsDir(home), `${id}.json`); }

/** 内置模板 id 集合（用于「覆盖内置」判定）。 */
export function isBuiltinFlowId(id) {
  return BUILTIN_FLOWS.some((f) => f.id === id);
}

/**
 * 保存一份模板到 $AIMUX_HOME/flows/<id>.json：先全量校验，落盘原子性
 * 交给单文件写（小文件可接受）。与内置同名 ⇒ 成为覆盖（可再删回内置）。
 */
export function saveFlow(home, raw) {
  const v = validateFlow(raw);
  if (!v.ok) return { ok: false, error: v.error };
  try {
    fs.mkdirSync(flowsDir(home), { recursive: true });
    const file = flowFilePath(home, v.flow.id);
    fs.writeFileSync(file, `${JSON.stringify(v.flow, null, 2)}\n`);
    return { ok: true, file, flow: v.flow, overridesBuiltin: isBuiltinFlowId(v.flow.id) };
  } catch (err) {
    return { ok: false, error: `写入失败：${err?.message || err}` };
  }
}

/**
 * 删除自定义模板文件。与内置同名 ⇒ 删除后内置模板恢复生效（restoredBuiltin）。
 * 没有自定义文件 ⇒ 报错（内置本身不可删）。
 */
export function deleteFlow(home, id) {
  const fid = String(id || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(fid)) return { ok: false, error: `id 非法：${id}` };
  const file = flowFilePath(home, fid);
  if (!fs.existsSync(file)) {
    return { ok: false, error: isBuiltinFlowId(fid) ? '这是内置模板，没有可删的自定义覆盖（要改动请用编辑，保存即覆盖）' : `自定义模板不存在：${fid}` };
  }
  try { fs.rmSync(file); } catch (err) { return { ok: false, error: `删除失败：${err?.message || err}` }; }
  return { ok: true, restoredBuiltin: isBuiltinFlowId(fid) };
}

/**
 * 解析步骤的契约文档，三级来源按序取（「选了技能就自带契约」）：
 *   1. inline spec（步骤里直接写的正文）
 *   2. specFile（相对 flows 目录的文件，限制在目录内防越界）
 *   3. 建议技能自带的 SPEC.md（先查技能库 $AIMUX_HOME/skills/<技能>/，
 *      再查 extraSkillDirs——插件随带技能不收录进库也能命中）
 * 都读不到返回 ''（契约缺失不阻塞流程，agent 还有 guide）。
 */
export function resolveSpec(step, home, extraSkillDirs = []) {
  if (step?.spec) return step.spec;
  const rel = String(step?.specFile || '').trim();
  if (rel && home) {
    const base = flowsDir(home);
    const file = path.normalize(path.join(base, rel));
    if (file.startsWith(base)) {
      try { return fs.readFileSync(file, 'utf8'); } catch { /* 落下一级 */ }
    }
  }
  const skill = String(step?.skill || '').trim();
  if (skill) {
    const dirs = [];
    if (home) dirs.push(path.join(home, 'skills'));
    for (const d of extraSkillDirs) if (d) dirs.push(d);
    for (const d of dirs) {
      try { return fs.readFileSync(path.join(d, skill, 'SPEC.md'), 'utf8'); } catch { /* 下一处 */ }
    }
  }
  return '';
}
