/**
 * Scaffolding + code generation behind the creation wizards.
 * generatePlugin / generateSkill are PURE: the panel's live preview and the
 * actual create call both go through them, so the preview always matches
 * what gets written. Templates: blank (minimal), hook (host lifecycle hook),
 * command (custom aimux command), page (dashboard page + API) — all carry
 * full Chinese guidance comments.
 */

import fs from 'node:fs';
import path from 'node:path';
import { savePrompt, listPrompts } from './prompts.js';
import { skillLibDir, copySkillDir } from './skills.js';
import { validateManifest } from '../shared/manifest.js';
import { normalizeSkillFrontmatterName, KEBAB_SKILL_ID_RE } from '../shared/skillFrontmatter.js';

/** Safe JS string literal for embedding user input into generated code. */
const q = (v) => JSON.stringify(String(v ?? ''));

/* ---------------- plugin main.js generators: (id, options) -> source ---------------- */

const PLUGIN_BLANK = (id) => `/**
 * ${id} — aimux 插件骨架（最小版）
 * ────────────────────────────────────────────────────────────────
 * 一个插件 = plugin.json（清单）+ main.js（本文件）。
 * 安装：面板「插件市场 → 我的」点安装，或 CLI：aimux install ${id}
 * 教程：docs/plugin-sdk.md 开头有 5 分钟上手指引与完整实战示例。
 *
 * 本文件默认导出一个对象，四个部分都可按需增删：
 *   defaults     配置默认值（用户可在 config.json 覆盖）
 *   planInstall  安装计划：声明要改哪些宿主配置（effects），客户端负责应用与精确卸载
 *   commands     命令表：aimux <命令名> 直接调用；宿主 hook 事件也由这里处理
 *   api / page   可选：给面板提供 /api/p/${id}/* 接口与 /p/${id} 页面（见 page 模板）
 */
export default {
  // 配置默认值。用户在 $AIMUX_HOME/config.json 的 plugins.${id} 节覆盖（深合并）。
  defaults: {},

  /**
   * 安装时调用一次（升级时重放）。返回 effects 数组，客户端逐个应用并记录，
   * 卸载时按记录精确回退 —— 因此不要在代码里自己写宿主配置文件。
   * 入参：
   *   host   'claude-code' | 'cursor' | 'zcode' | 'kimi' | …（装到哪个宿主）
   *   level  接入级别：1=hook，2=输出过滤，3=包装/代理
   *   scope  'user'（所有项目生效）| 'project'（仅当前项目）
   *   config 合并后的插件配置
   */
  async planInstall({ host, level, scope, config }) {
    return {
      effects: [
        // 例：注册 Claude Code SessionStart hook（去掉注释、再到 commands 加对应处理器即可）：
        // { type: 'claude-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-start' },
        // 最小骨架只给一段安装提示（不写任何文件，卸载无需回退）：
        { type: 'instructions', text: '安装完成。面板「我的 → 编辑」可直接改 main.js。' },
      ],
    };
  },

  /**
   * 命令表，键名即命令名。两种触发方式：
   *   1. 命令行：aimux hello（等价 aimux run ${id} hello）
   *   2. 宿主 hook：effect 的 pluginCommand 指向这里的键（见 hook 模板）
   * 返回值即进程退出码（0 = 成功）。
   */
  commands: {
    async hello({ stdout }) {
      stdout.write('hello from ${id}\\n');
      return 0;
    },
  },
};
`;

const PLUGIN_HOOK = (id, o = {}) => {
  const HOOK_EVENTS = ['PostToolUse', 'PreToolUse', 'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Stop'];
  const ev = HOOK_EVENTS.includes(o.event) ? o.event : 'PostToolUse';
  const isTool = ev === 'PostToolUse' || ev === 'PreToolUse';
  const matcher = isTool ? String(o.matcher || 'Bash') : '';
  const timeout = Math.max(1, Math.min(120, Number(o.timeout) || 15));
  const cursor = o.cursor === true;
  const record = o.record !== false;
  const claudeEff = `            {
              type: 'claude-hook',   // 写入 Claude Code settings.json 的 hooks 节
              event: ${q(ev)},${isTool ? `
              matcher: ${q(matcher)}, // 工具名过滤：'Bash' 只匹配 Bash；'' = 全部；'Write|Edit' 这类正则也行` : ''}
              timeout: ${timeout},
              scope,                 // 跟随安装时选的范围（user / project）
              pluginCommand: 'hook:run', // 触发时执行 commands 表里的哪个键
            }`;
  const cursorEff = cursor ? `,
            // Cursor 的 hook 层兼容 Claude Code（写入 ~/.cursor/hooks.json；项目级需工作区信任）
            { type: 'cursor-hook', event: ${q(ev)}, matcher: ${q(matcher)}, timeout: ${timeout}, scope, pluginCommand: 'hook:run' }` : '';
  const recordLine = record
    ? `        // 记录每次触发到插件日志（调试入口；面板页可展示，见 page 模板）：
        store.append({ type: 'hook', event: ${q(ev)}, tool: input.tool_name || '', ts: new Date().toISOString() });`
    : '        // TODO: 在这里写你的逻辑。';
  return `/**
 * ${id} — 宿主 hook 插件（${ev}）
 * ────────────────────────────────────────────────────────────────
 * 工作原理：
 *   安装时 planInstall 声明 hook effect → 客户端把
 *   "aimux run ${id} hook:run" 写进宿主的 hook 配置；
 *   之后每次匹配事件发生，宿主把事件 JSON 经 stdin 喂给
 *   commands['hook:run']，处理后从 stdout 回写结果 JSON。
 *   卸载时客户端按安装记录精确移除配置，不留痕迹。
 */
export default {
  defaults: { enabled: true },

  /**
   * 安装计划。scope 决定写用户级还是项目级配置。
   * 宿主支持：claude-code 全事件；cursor 支持 PreToolUse/PostToolUse/SessionStart 等。
   */
  async planInstall({ host, scope }) {
    if (host === 'claude-code'${cursor ? ' || host === \'cursor\'' : ''}) {
      return {
        effects: [
${claudeEff}${cursorEff}
        ],
      };
    }
    // 不支持的宿主：不报错，退化为一段安装说明
    return { effects: [{ type: 'instructions', text: '本插件需要宿主 hook 能力（Claude Code${cursor ? ' / Cursor' : ''}）。' }] };
  },

  commands: {
    /**
     * hook 处理器（${ev}）。
     * stdin：事件 JSON。${isTool ? '工具事件主要字段：tool_name / tool_input / tool_response。' : '字段随事件而异（session_id、cwd、prompt 等）。'}
     * stdout 回写 JSON：
     *   {}                                       无操作（放行）
     *   { "decision": "block", "reason": "…" }   把原因反馈给模型（Pre/PostToolUse 支持）
     * 铁律：永远 exit 0（除非真要阻断）；任何异常都静默兜底 —— hook 崩了不能拖垮宿主。
     */
    async 'hook:run'({ readStdin, stdout, store }) {
      try {
        const input = JSON.parse((await readStdin()) || '{}');

${recordLine}

        stdout.write('{}');
      } catch {
        stdout.write('{}'); // 解析失败也放行
      }
      return 0;
    },
  },
};
`;
};

const PLUGIN_COMMAND = (id, o = {}) => {
  const cmd = /^[a-z0-9][a-z0-9-]*$/.test(String(o.command || '')) ? o.command : 'hello';
  const greeting = String(o.greeting || 'hello');
  return `/**
 * ${id} — 自定义命令插件：给 aimux 增加子命令
 * ────────────────────────────────────────────────────────────────
 * 安装后立即可用：aimux ${cmd} 张三
 *   （commands 表的键名 ${cmd} 就是命令名；全形式：aimux run ${id} ${cmd}）
 * 适合：脚手架、批处理、查询本机记录…… 不需要 hook 宿主的场景。
 */
export default {
  defaults: { greeting: ${q(greeting)} }, // 用户可在 config.json 的 plugins.${id} 节覆盖

  async planInstall() {
    return {
      effects: [
        // 命令插件不改任何宿主配置，只提示用户怎么调用
        { type: 'instructions', text: '已就绪：运行 \`aimux ${cmd}\` 或 \`aimux run ${id} ${cmd}\`。' },
      ],
    };
  },

  commands: {
    /**
     * 可用入参（按需取用）：
     *   argv     位置参数数组：aimux ${cmd} 张三 → ['张三']
     *   flags    --key value 解析：--name 张三 → { name: '张三' }
     *   config   插件配置（defaults 与用户覆盖深合并后）
     *   store    记录层：append(obj) 追加一条运行记录；readAll() 读全部
     *   stdout / stderr  输出流；return 的数值即退出码
     */
    async ${q(cmd)}({ argv, flags, config, store, stdout }) {
      const who = argv[0] || flags.name || 'world';
      stdout.write((config.greeting || 'hello') + ', ' + who + '!\\n');
      store.append({ type: ${q(cmd)}, who }); // 记录可在面板页展示（见 page 模板）
      return 0;
    },
  },
};
`;
};

const PLUGIN_PAGE = (id) => `/**
 * ${id} — 带面板页的插件：页面 /p/${id}，同源数据接口 /api/p/${id}/*
 * ────────────────────────────────────────────────────────────────
 * 适合：统计报表、状态查看、历史记录浏览（配合 commands 里的 store.append）。
 * 入口：安装后，面板「已安装」卡片出现「数据面板 →」链接。
 * 约束：页面只 fetch 同源 /api/p/${id}/*，不加载任何外部资源（数据不出本机）。
 */
export default {
  defaults: {},

  async planInstall() {
    return {
      effects: [
        { type: 'instructions', text: '安装后从面板「已安装 → 数据面板」进入本插件页面。' },
      ],
    };
  },

  commands: {},

  /**
   * 面板 API：GET /api/p/${id}/<route> 路由到这里。
   * route 是路径串（如 'stats'）；返回 { status, body, type? }。
   * 可用入参：query（URL 查询参数）、store（记录层）、config（插件配置）。
   */
  async api(route, { query, store, config }) {
    if (route === 'stats') {
      return { status: 200, body: JSON.stringify({ ok: true, records: store.readAll().length, ts: Date.now() }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'unknown route' }) };
  },

  /**
   * 面板页面：GET /p/${id} 返回完整 HTML 字符串。
   * 注意：本文件由模板字符串生成，页面内联脚本里请用字符串拼接、
   * 不要用模板字符串插值，也不要出现反引号，以免被提前解析。
   */
  page: {
    title: '${id}',
    async html() {
      return '<!doctype html><meta charset="utf-8"><title>${id}</title>'
        + '<body style="font-family:system-ui;max-width:720px;margin:24px auto;padding:0 16px">'
        + '<h1>${id}</h1><p>插件面板骨架。运行记录数：<b id="n">…</b></p>'
        + '<script>fetch("/api/p/${id}/stats").then(function(r){return r.json()}).then(function(j){document.getElementById("n").textContent=j.records})</' + 'script></body>';
    },
  },
};
`;

const PLUGIN_TEMPLATES = { blank: PLUGIN_BLANK, hook: PLUGIN_HOOK, command: PLUGIN_COMMAND, page: PLUGIN_PAGE };

/** Pure: form fields -> { manifest, main } (nothing written). */
export function generatePlugin({ id, name, description = '', template = 'blank', options = {} }) {
  id = String(id || '').trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return { ok: false, error: 'id 需为 kebab-case（小写字母数字连字符，如 my-tools）' };
  const tplKey = template in PLUGIN_TEMPLATES ? template : 'blank';
  const manifest = { id, name: name || id, version: '0.1.0', description, entry: 'main.js' };
  return { ok: true, manifest, main: PLUGIN_TEMPLATES[tplKey](id, options), template: tplKey };
}

/**
 * Best-effort inverse of generatePlugin: parse an existing main.js back into
 * wizard form fields. Heuristic — hand-written plugins that match no template
 * fall back to 'blank' defaults; the caller compares generatePlugin(form).main
 * against the source to decide whether form-editing is lossless.
 */
export function parsePluginForm(mainJs, manifest = {}) {
  const src = String(mainJs || '');
  const form = {
    name: manifest.name || '', description: manifest.description || '',
    template: 'blank', hookEvent: 'PostToolUse', hookMatcher: 'Bash', hookTimeout: '15',
    hookCursor: false, hookRecord: true, cmdName: 'hello', cmdGreeting: 'hello',
  };
  const unq = (m) => { try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; } };
  // Line-anchored so the commented-out example in the blank template doesn't count.
  if (/^\s+type: 'claude-hook'/m.test(src)) {
    form.template = 'hook';
    const ev = src.match(/event:\s*"([A-Za-z]+)"/);
    if (ev) form.hookEvent = ev[1];
    const mt = src.match(/matcher:\s*"((?:[^"\\]|\\.)*)"/);
    if (mt) form.hookMatcher = unq(mt);
    const to = src.match(/timeout:\s*(\d+)/);
    if (to) form.hookTimeout = to[1];
    form.hookCursor = /^\s*\{ type: 'cursor-hook'/m.test(src);
    form.hookRecord = /store\.append\(\{\s*type:\s*'hook'/.test(src);
  } else if (/page:\s*\{/.test(src)) {
    form.template = 'page';
  } else if (/async\s+"[a-z0-9-]+"\(\{ argv/.test(src)) {
    form.template = 'command';
    const cm = src.match(/async\s+"([a-z0-9-]+)"\(\{ argv/);
    if (cm) form.cmdName = cm[1];
    const gr = src.match(/greeting:\s*"((?:[^"\\]|\\.)*)"/);
    if (gr) form.cmdGreeting = unq(gr);
  }
  return form;
}

export function createPlugin(home, opts) {
  const g = generatePlugin(opts);
  if (!g.ok) return g;
  const dir = path.join(home, 'plugins', g.manifest.id);
  if (fs.existsSync(dir)) return { ok: false, error: `已存在: ${dir}` };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), `${JSON.stringify(g.manifest, null, 2)}\n`);
  // Entries are ESM, but $AIMUX_HOME has no package.json — same patch the
  // importer applies, otherwise Node loads main.js as CJS and `export` fails.
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'main.js'), g.main);
  return { ok: true, id: g.manifest.id, dir, template: g.template };
}

/**
 * 零代码打包（声明式插件）：从技能库 / 提示词库选内容 + 可选 hook 声明，产出
 * 纯 plugin.json 插件（无 main.js——运行时走内置解释器，契约见 shared/declarative.js）。
 * buildBundlePlan 是纯函数（面板实时预览与实际创建共用，所见即所得）；
 * bundleDeclarativePlugin 负责落盘——严格不覆盖已存在的同名目录，避免误抹代码插件。
 */
export function buildBundlePlan(home, { id, name = '', description = '', version = '0.1.0', skills = [], prompts = [], hooks = [], skillHosts = [], instructions = '', tags = [] } = {}) {
  id = String(id || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return { ok: false, error: '插件 id 需 kebab-case（小写字母/数字/连字符）' };
  version = String(version || '').trim() || '0.1.0';
  if (!/^\d+\.\d+\.\d+$/.test(version)) return { ok: false, error: '版本号形如 0.1.0' };
  if (!skills.length && !prompts.length && !hooks.length && !String(instructions).trim()) {
    return { ok: false, error: '至少打包一项内容（技能 / 提示词 / hook / 安装说明）' };
  }

  const manifest = { id, name: String(name).trim() || id, version, description: String(description || '').trim() };
  const cleanTags = (Array.isArray(tags) ? tags : []).map((t) => String(t).trim()).filter(Boolean).slice(0, 8);
  if (cleanTags.length) manifest.tags = cleanTags;

  const skillDirs = [];
  for (const s of skills) {
    const src = path.join(skillLibDir(home), String(s));
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) return { ok: false, error: `技能库中没有: ${s}` };
    skillDirs.push({ src, rel: `skills/${path.basename(src)}` });
  }
  const promptEntries = [];
  for (const pn of prompts) {
    const cur = listPrompts(home).find((p) => p.name === String(pn));
    if (!cur) return { ok: false, error: `提示词库中没有: ${pn}` };
    promptEntries.push({ name: cur.name, kind: cur.kind, description: cur.description || '', body: cur.body || '', file: `prompts/${cur.name}.md` });
  }
  const hookEntries = (Array.isArray(hooks) ? hooks : []).map((h) => ({
    host: h.host, event: h.event, command: h.command,
    ...(h.matcher ? { matcher: String(h.matcher) } : {}),
    ...(h.timeout ? { timeout: Number(h.timeout) } : {}),
  }));
  if (hookEntries.length) manifest.hooks = hookEntries;
  if (skillDirs.length) manifest.skills = skillDirs.map((s) => s.rel);
  const hosts = (Array.isArray(skillHosts) ? skillHosts : []).filter(Boolean);
  if (skillDirs.length && hosts.length) manifest.skillHosts = hosts;
  if (promptEntries.length) manifest.prompts = promptEntries.map((p) => ({ name: p.name, kind: p.kind, file: p.file, ...(p.description ? { description: p.description } : {}) }));
  if (String(instructions || '').trim()) manifest.instructions = String(instructions).trim();
  return { ok: true, manifest, skillDirs, promptEntries };
}

export function bundleDeclarativePlugin(home, opts) {
  const plan = buildBundlePlan(home, opts);
  if (!plan.ok) return plan;
  const dir = path.join(home, 'plugins', plan.manifest.id);
  if (fs.existsSync(dir)) return { ok: false, error: `已存在同名插件: ${plan.manifest.id}（请先删除或换个 id——避免误覆盖代码插件）` };

  // 先落盘再自检（validateManifest 要读目录里的 SKILL.md / prompt 文件）；不过则整目录回滚
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const s of plan.skillDirs) copySkillDir(s.src, path.join(dir, s.rel));
    for (const p of plan.promptEntries) {
      const f = path.join(dir, p.file);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, `${String(p.body).replace(/\s+$/, '')}\n`);
    }
    fs.writeFileSync(path.join(dir, 'plugin.json'), `${JSON.stringify(plan.manifest, null, 2)}\n`);
    const problems = validateManifest(plan.manifest, dir);
    if (problems.length) {
      fs.rmSync(dir, { recursive: true, force: true });
      return { ok: false, error: `契约校验未过：${problems.join('；')}` };
    }
  } catch (err) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
    return { ok: false, error: `写入失败: ${err?.message || err}` };
  }
  return { ok: true, id: plan.manifest.id, dir, manifest: plan.manifest };
}

/** Pure: wizard fields -> SKILL.md content (nothing written). */
export function generateSkill({ name, title = '', description = '', when = '', steps = '', notes = '', example = '' }) {
  name = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return { ok: false, error: '名称是技能的调用 id（会话里 /名称 调用），宿主只支持小写字母数字连字符（如 pdf-tools）；中文名请填「技能名称」' };
  const ttl = String(title || '').replace(/\s+/g, ' ').trim();
  const desc = String(description || '').replace(/\s+/g, ' ').trim()
    || (ttl ? `${ttl}——一句话说明何时使用（Agent 据此判断是否加载，务必写清触发场景）` : '一句话说明何时使用该技能（Agent 据此判断是否加载，务必写清触发场景）');
  const bullets = (s, ph) => {
    const l = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
    return l.length ? l.map((x) => `- ${x.replace(/^[-*]\s+/, '')}`).join('\n') : ph;
  };
  const numbered = (s, ph) => {
    const l = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
    return l.length ? l.map((x, i) => `${i + 1}. ${x.replace(/^\d+[.、]\s*/, '')}`).join('\n') : ph;
  };
  const content = `---
name: ${name}
description: ${desc}
---

# ${ttl || name}

## 何时使用
${bullets(when, '- 例：当用户要求 …… 时（写清触发条件，越具体越好）')}

## 执行步骤
${numbered(steps, '1. …')}

## 注意事项
${bullets(notes, '- …（边界情况、禁止事项、失败时怎么办）')}

## 示例
${String(example || '').trim() || '输入：…\n预期行为：…'}
`;
  return { ok: true, name, content };
}

/**
 * Best-effort inverse of generateSkill: parse an existing SKILL.md back into
 * wizard fields. Caller compares generateSkill(form).content against the
 * source to decide whether form-editing is lossless (placeholder texts
 * round-trip cleanly).
 */
export function parseSkillForm(content) {
  const src = String(content || '');
  const form = { title: '', description: '', when: '', steps: '', notes: '', example: '' };
  const fm = src.match(/^---\n([\s\S]*?)\n---/);
  if (fm) {
    const d = fm[1].match(/description:\s*(.+)/);
    if (d) form.description = yamlScalar(d[1]);
  }
  // H1 即「技能名称」（显示名，可中文）；`^# ` 不会误匹配 `## 小节`。
  const h1 = src.match(/^#\s+(.+?)\s*$/m);
  if (h1) form.title = h1[1].trim();
  const sec = (title) => {
    const m = src.match(new RegExp(`## ${title}\\n([\\s\\S]*?)(?=\\n## |$)`));
    return m ? m[1].trim() : '';
  };
  const unbullets = (s) => s.split('\n').map((x) => x.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean).join('\n');
  const unnumber = (s) => s.split('\n').map((x) => x.replace(/^\s*\d+[.、]\s*/, '').trim()).filter(Boolean).join('\n');
  form.when = unbullets(sec('何时使用'));
  form.steps = unnumber(sec('执行步骤'));
  form.notes = unbullets(sec('注意事项'));
  form.example = sec('示例');
  return form;
}

export function createSkill(home, opts) {
  const g = generateSkill(opts);
  if (!g.ok) return g;
  const dir = path.join(home, 'skills', g.name);
  if (fs.existsSync(dir)) return { ok: false, error: `已存在: ${dir}` };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), g.content);
  return { ok: true, name: g.name, dir };
}

export function createPrompt(home, { name, kind = 'rule', description = '' }) {
  return savePrompt(home, { name, kind, description, body: '在这里写提示词正文。' });
}

/** YAML 标量取值：去首尾空白与成对引号（frontmatter 常见 "name"/'name' 写法）。 */
const yamlScalar = (v) => String(v || '').trim().replace(/^['"]|['"]$/g, '').trim();

/**
 * Create a library skill from a raw SKILL.md (upload path). A kebab-case
 * frontmatter `name` wins; when frontmatter `name` is a display title (e.g.
 * Chinese), falls back to the wizard's `name`. Missing frontmatter gets a
 * minimal one prepended; existing frontmatter gets `name:` pinned to the id.
 */
export function createSkillFromContent(home, { name, description = '', content } = {}) {
  let text = String(content || '');
  if (!text.trim()) return { ok: false, error: '内容不能为空' };
  const fm = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---/);
  const fmName = fm && (fm[1].match(/^name:\s*(.+)$/m) || [])[1];
  const fmId = yamlScalar(fmName || '').toLowerCase();
  const formId = String(name || '').trim().toLowerCase();
  const id = KEBAB_SKILL_ID_RE.test(fmId) ? fmId : formId;
  if (!KEBAB_SKILL_ID_RE.test(id)) {
    return { ok: false, error: '名称是技能的调用 id（会话里 /名称 调用），宿主只支持小写字母数字连字符（frontmatter 的 name 或表单名称，如 pdf-tools）；中文名请写进描述与正文标题' };
  }
  if (!fm) {
    const desc = String(description || '').replace(/\s+/g, ' ').trim() || '一句话说明何时使用该技能';
    text = `---\nname: ${id}\ndescription: ${desc}\n---\n\n${text.replace(/^\s+/, '')}`;
  } else {
    text = normalizeSkillFrontmatterName(text, id);
  }
  const dir = path.join(home, 'skills', id);
  if (fs.existsSync(dir)) return { ok: false, error: `已存在: ${dir}` };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), text);
  return { ok: true, name: id, dir, fromFrontmatter: Boolean(fmName) };
}

/** Read a library skill's SKILL.md for editing. Confined to the library dir. */
export function readSkillContent(home, name) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(name || ''))) return { ok: false, error: '非法名称' };
  const file = path.join(home, 'skills', name, 'SKILL.md');
  try { return { ok: true, content: fs.readFileSync(file, 'utf8') }; }
  catch { return { ok: false, error: `找不到技能: ${name}` }; }
}

/** Save a library skill's SKILL.md (backup first; frontmatter `name` pinned to the skill id). */
export function saveSkillContent(home, name, content) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(name || ''))) return { ok: false, error: '非法名称' };
  if (!String(content || '').trim()) return { ok: false, error: '内容不能为空' };
  const file = path.join(home, 'skills', name, 'SKILL.md');
  if (!fs.existsSync(file)) return { ok: false, error: `找不到技能: ${name}` };
  try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* ok */ }
  fs.writeFileSync(file, normalizeSkillFrontmatterName(String(content), name));
  return { ok: true };
}
