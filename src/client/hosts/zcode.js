/**
 * Z Code native plugin effect. Z Code's CLI is Claude-Code-derived: it loads
 * local plugins from `plugins.dirs` in ~/.zcode/cli/config.json, each entry
 * being a plugin root containing `.zcode-plugin/plugin.json`; dir-loaded
 * plugins are registered as `<name>@inline`. Plugin skills are discovered via
 * the skills/<name>/SKILL.md convention. Library skills, by contrast, deploy
 * to Z Code's native user root `~/.zcode/skills/<name>/` (scanned by default,
 * no plugins.dirs registration needed, and immune to shared-plugin rebuilds).
 *
 * Z Code's PostToolUse hook only supports `additionalContext` (no
 * updatedToolOutput), so compression can't happen in a PostToolUse hook.
 * Two hook-based automations DO work (verified against zcode 0.17.0):
 *   - PreToolUse supports updatedInput -> rewrite heavy Bash commands to
 *     `aimux wrap -- ...` (token-saver zcodeAuto mode)
 *   - SessionStart supports additionalContext + carries the current model
 *     -> inject the model-switch state card / model-change note
 * Both ship as per-plugin fragment files (<plugin>/zcode-hooks.json) that are
 * merged into the shared plugin's hooks/hooks.json for records whose install
 * chose zcodeAuto.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploySkillTree } from '../../shared/skillFiles.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TEMPLATE_DIR = path.join(PACKAGE_ROOT, 'src', 'client', 'hosts', 'zcode', 'plugin-template');
const PLUGIN_NAME = 'aimux';
const AIMUX_BIN = path.join(PACKAGE_ROOT, 'bin', 'aimux.js');
const CMD_BASE = `"${process.execPath}" "${AIMUX_BIN}"`;
const CMD_WRAP = `${CMD_BASE} wrap`;

export function zcodeConfigPath() {
  return path.join(os.homedir(), '.zcode', 'cli', 'config.json');
}

export function zcodePluginDir(home) {
  return path.join(home, 'zcode', 'aimux-plugin');
}

/** Z Code scans ~/.zcode/skills/<name>/SKILL.md natively (no config needed). */
export function zcodeUserSkillsDir() {
  return path.join(os.homedir(), '.zcode', 'skills');
}

export function isTemplateSkill(name) {
  return templateSkillNames().includes(name);
}

/** Pre-0.6.1 location of library skills inside the shared plugin. */
export function legacySharedSkillDir(home, name) {
  return path.join(zcodePluginDir(home), 'skills', name);
}

/**
 * Remove a stale library-skill copy from the shared plugin after it has been
 * deployed to ~/.zcode/skills (or uninstalled). Never touches template skills
 * or skills contributed by an installed plugin; when ownership cannot be
 * verified (no db/registry in ctx), leaves the directory untouched.
 */
export function removeLegacySharedSkill(home, name, ctx = {}) {
  if (!name || isTemplateSkill(name)) return false;
  const legacy = legacySharedSkillDir(home, name);
  if (!fs.existsSync(legacy)) return false;
  if (ctx.db && !ctx.registry) return false;
  const pluginSkills = collectPluginSkills(ctx);
  if (pluginSkills && pluginSkills.has(name)) return false;
  try { fs.rmSync(legacy, { recursive: true, force: true }); return true; } catch { return false; }
}

/** Bake __AIMUX_WRAP__/__AIMUX__ placeholders into a template file's text. */
function bakedTemplateText(rel) {
  // Replace the longer placeholder first: __AIMUX_WRAP__ contains __AIMUX__.
  return fs.readFileSync(path.join(TEMPLATE_DIR, rel), 'utf8')
    .split('__AIMUX_WRAP__').join(CMD_WRAP).split('__AIMUX__').join(CMD_BASE);
}

/** Bake the same placeholders into arbitrary text (plugin-shipped skill files). */
function bakeText(text) {
  return String(text).split('__AIMUX_WRAP__').join(CMD_WRAP).split('__AIMUX__').join(CMD_BASE);
}

function templateSkillNames() {
  try {
    return fs.readdirSync(path.join(TEMPLATE_DIR, 'skills'), { withFileTypes: true })
      .filter((e) => e.isDirectory()).map((e) => e.name);
  } catch { return []; }
}

/**
 * Skills shipped by installed plugins (plugins/<id>/skills/<name>/SKILL.md),
 * merged into the shared plugin's skills/ so per-step skills (aimux-flow-*)
 * become invocable in Z Code sessions ($/<name> 提及即可触发). Template skills
 * win name collisions (the curated umbrella skills). Returns null when
 * db/registry are unavailable (skill-install callers) — caller then leaves
 * previously merged skills untouched.
 */
export function collectPluginSkills(ctx) {
  if (!ctx.db || !ctx.registry) return null;
  const out = new Map(); // skillName -> skill dir
  for (const r of ctx.db.list()) {
    if (r.host !== 'zcode' || r.enabled === false) continue;
    const entry = ctx.registry.get(r.id);
    const dir = entry && path.join(entry.dir, 'skills');
    if (!dir || !fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || out.has(e.name)) continue;
      if (fs.existsSync(path.join(dir, e.name, 'SKILL.md'))) out.set(e.name, path.join(dir, e.name));
    }
  }
  return out;
}

/** Copy the plugin template + plugin-shipped skills into place, baking commands. */
export function materialize(dir, hooks, pluginSkills, home = path.resolve(dir, '..', '..')) {
  const copy = (src, dst, rel, bake) => {
    if (fs.statSync(src).isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      for (const f of fs.readdirSync(src)) copy(path.join(src, f), path.join(dst, f), rel ? `${rel}/${f}` : f, bake);
      return;
    }
    fs.writeFileSync(dst, bake ? bakeText(fs.readFileSync(src, 'utf8')) : bakedTemplateText(rel));
  };
  const templateNames = new Set(templateSkillNames());
  // 插件随带技能全量重建（仅 db/registry 可用时）：迁移旧版库技能后清理已卸载插件的技能。
  // 注意：库技能早已迁往 ~/.zcode/skills，未知目录可能是用户/其它工具放的——绝不盲删。
  if (pluginSkills) {
    const skillsRoot = path.join(dir, 'skills');
    try {
      for (const e of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
        if (!e.isDirectory() || templateNames.has(e.name) || pluginSkills.has(e.name)) continue;
        const libDir = path.join(home, 'skills', e.name);
        if (!fs.existsSync(path.join(libDir, 'SKILL.md'))) continue;
        try {
          const dest = path.join(zcodeUserSkillsDir(), e.name);
          // 已存在原生用户技能时不覆盖（原生目录优先级更高，用户内容优先）
          if (!fs.existsSync(path.join(dest, 'SKILL.md'))) deploySkillTree(libDir, dest, e.name, bakeText);
          fs.rmSync(path.join(skillsRoot, e.name), { recursive: true, force: true });
        } catch { /* 迁移失败保留旧目录，不丢技能 */ }
      }
    } catch { /* skillsRoot may not exist yet */ }
  }
  copy(TEMPLATE_DIR, dir, '');
  if (pluginSkills) {
    for (const [name, srcDir] of pluginSkills) {
      if (templateNames.has(name)) continue; // 模板伞技能优先
      copy(srcDir, path.join(dir, 'skills', name), '', true);
    }
  }
  writeHooksFile(dir, hooks);
}

/**
 * Merge hook fragments (<pluginDir>/zcode-hooks.json) of every installed,
 * enabled record whose configChoice opted into zcodeAuto. Returns null when
 * db/registry are unavailable (e.g. skill-install callers) — then an existing
 * hooks/hooks.json is left untouched.
 */
export function collectZcodeHooks(ctx) {
  if (!ctx.db || !ctx.registry) return null;
  const merged = {};
  for (const r of ctx.db.list()) {
    if (r.host !== 'zcode' || r.enabled === false || !r.configChoice?.zcodeAuto) continue;
    const entry = ctx.registry.get(r.id);
    const fragFile = entry && path.join(entry.dir, 'zcode-hooks.json');
    if (!fragFile || !fs.existsSync(fragFile)) continue;
    let frag = null;
    try {
      frag = JSON.parse(fs.readFileSync(fragFile, 'utf8'));
    } catch { continue; }
    // Bake __AIMUX_RUN__ per plugin AFTER parsing: the absolute command path
    // contains quotes/backslashes, which would break raw-JSON string surgery.
    const runBase = `"${process.execPath}" "${AIMUX_BIN}" run ${r.id}`;
    for (const entries of Object.values(frag?.hooks || {})) {
      for (const e of entries) {
        for (const h of e.hooks || []) {
          if (typeof h.command === 'string') h.command = h.command.split('__AIMUX_RUN__').join(runBase);
        }
      }
    }
    for (const [event, entries] of Object.entries(frag?.hooks || {})) {
      merged[event] = [...(merged[event] || []), ...entries];
    }
  }
  return merged;
}

/** hooks === null/undefined: preserve; empty: remove; else write merged. */
function writeHooksFile(dir, hooks) {
  if (hooks === null || hooks === undefined) return;
  const hooksDir = path.join(dir, 'hooks');
  if (!Object.keys(hooks).length) {
    try { fs.rmSync(hooksDir, { recursive: true, force: true }); } catch { /* keep */ }
    return;
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(
    path.join(hooksDir, 'hooks.json'),
    JSON.stringify({ description: 'aimux 全自动 hook（由 aimux 生成，勿手改）', hooks }, null, 2),
  );
}

/** Expected hooks.json text, or null when it cannot be determined here. */
function expectedHooksText(ctx) {
  const hooks = collectZcodeHooks(ctx);
  if (hooks === null) return null;
  if (!Object.keys(hooks).length) return '';
  return JSON.stringify({ description: 'aimux 全自动 hook（由 aimux 生成，勿手改）', hooks }, null, 2);
}

export function applyZcodePluginEffect(effect, ctx) {
  const { home } = ctx;
  const dir = effect.dir || zcodePluginDir(home);
  const file = zcodeConfigPath();
  try { materialize(dir, collectZcodeHooks(ctx), collectPluginSkills(ctx), home); } catch (err) {
    return { ok: false, error: `write plugin files failed: ${err?.message || err}` };
  }
  let config = {};
  if (fs.existsSync(file)) {
    try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { return { ok: false, error: `Z Code config 不是合法 JSON，未改动: ${file}` }; }
    fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
  }
  if (!config.plugins) config.plugins = {};
  config.plugins.dirs = [...new Set([...(Array.isArray(config.plugins.dirs) ? config.plugins.dirs : []), dir])];
  config.plugins.enabledPlugins = { ...(config.plugins.enabledPlugins || {}), [`${PLUGIN_NAME}@inline`]: true };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2));
  } catch (err) {
    return { ok: false, error: `write Z Code config failed: ${err?.message || err}` };
  }
  return { ok: true, note: `Z Code 本地插件已注册（${PLUGIN_NAME}@inline），重启 Z Code 后生效` };
}

export function removeZcodePluginEffect(effect, { home }) {
  const dir = effect.dir || zcodePluginDir(home);
  const file = zcodeConfigPath();
  try {
    if (fs.existsSync(file)) {
      const config = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (config.plugins) {
        config.plugins.dirs = (config.plugins.dirs || []).filter((d) => d !== dir);
        if (config.plugins.enabledPlugins) delete config.plugins.enabledPlugins[`${PLUGIN_NAME}@inline`];
      }
      fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
      fs.writeFileSync(file, JSON.stringify(config, null, 2));
    }
  } catch (err) {
    return { ok: false, error: `update Z Code config failed: ${err?.message || err}` };
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* keep files */ }
  return { ok: true };
}

/**
 * 插件目录内容新鲜度（不含 config 注册检查——单独导出便于脱离真实宿主配置验证）。
 * 模板技能缺失/过时、插件随带技能缺失/过时、hook 合并漂移都算不新鲜。
 * 注意：这是整目录兜底检查；doctor 走 zcodePluginEffectPresent 的按记录归因。
 */
export function zcodePluginFilesFresh(effect, ctx) {
  const { home } = ctx;
  const dir = effect.dir || zcodePluginDir(home);
  if (!fs.existsSync(path.join(dir, '.zcode-plugin', 'plugin.json'))) return false;
  // Stale materialization check: every template skill must be present AND
  // match a fresh bake — a plugin installed before a skill was added or
  // changed never gets the update (doctor flags it; disable+enable fixes).
  const templateSkills = templateSkillNames();
  const templateSet = new Set(templateSkills);
  for (const s of templateSkills) {
    let actual = null;
    try { actual = fs.readFileSync(path.join(dir, 'skills', s, 'SKILL.md'), 'utf8'); } catch { return false; }
    if (actual !== bakedTemplateText(path.join('skills', s, 'SKILL.md'))) return false;
  }
  // Plugin-shipped skills (flow-runner 步骤技能等)：缺了/旧了都算 drift
  // （未认领目录不判残留——库技能已迁往 ~/.zcode/skills，未知目录不盲删也不误报）
  const pluginSkills = collectPluginSkills(ctx);
  if (pluginSkills) {
    for (const [name, srcDir] of pluginSkills) {
      if (templateSet.has(name)) continue;
      let actual = null;
      try { actual = fs.readFileSync(path.join(dir, 'skills', name, 'SKILL.md'), 'utf8'); } catch { return false; }
      let expected = null;
      try { expected = bakeText(fs.readFileSync(path.join(srcDir, 'SKILL.md'), 'utf8')); } catch { continue; }
      if (actual !== expected) return false;
    }
  }
  // Hooks freshness: when db/registry are in context we know exactly which
  // fragments should be merged — flag drift (mode flipped without re-apply).
  const expected = expectedHooksText(ctx);
  if (expected !== null) {
    let actual = '';
    try { actual = fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8'); } catch { /* absent */ }
    if (actual && actual.trim() !== expected.trim()) return false;
    if (!actual && expected) return false;
  }
  return true;
}

/** 深比较用的规范化序列化（键序无关）。 */
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** 与 installer.js 的 InstalledDb.keyOf 同式（此处不能反向 import installer，会成环）。 */
function recordKey(r) { return `${r.id}@${r.host}@${r.scope}`; }

/**
 * 随带技能的归属表：skillName -> { key, dir }。与 collectPluginSkills 同一规则
 * （按 db.list() 顺序先装先得），但记录归属到具体安装记录，供按记录归因漂移。
 */
function skillClaimants(ctx) {
  const claimed = new Map();
  for (const r of ctx.db.list()) {
    if (r.host !== 'zcode' || r.enabled === false) continue;
    const entry = ctx.registry.get(r.id);
    const dir = entry && path.join(entry.dir, 'skills');
    if (!dir || !fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || claimed.has(e.name)) continue;
      if (fs.existsSync(path.join(dir, e.name, 'SKILL.md'))) {
        claimed.set(e.name, { key: recordKey(r), dir: path.join(dir, e.name) });
      }
    }
  }
  return claimed;
}

/**
 * 共享部分的归属记录：所有 zcode 记录指向同一个共享插件目录，模板技能/注册信息/
 * 残留目录不属于任何单个插件——只归到「属主」（最早一条启用中的 zcode 记录），
 * 避免共享内容漂移时所有插件一起显示待刷新。
 */
function sharedOwnerKey(ctx) {
  for (const r of ctx.db.list()) {
    if (r.host === 'zcode' && r.enabled !== false) return recordKey(r);
  }
  return null;
}

/** 本记录自己贡献的技能是否新鲜（别人的技能、模板伞技能都不算它头上）。 */
function recordSkillsFresh(effect, ctx, record) {
  const dir = effect.dir || zcodePluginDir(ctx.home);
  const templateSet = new Set(templateSkillNames());
  const myKey = recordKey(record);
  for (const [name, c] of skillClaimants(ctx)) {
    if (templateSet.has(name) || c.key !== myKey) continue;
    let actual = null;
    try { actual = fs.readFileSync(path.join(dir, 'skills', name, 'SKILL.md'), 'utf8'); } catch { return false; }
    let expected = null;
    try { expected = bakeText(fs.readFileSync(path.join(c.dir, 'SKILL.md'), 'utf8')); } catch { continue; }
    if (actual !== expected) return false;
  }
  return true;
}

/**
 * 本记录自己的 hook 片段是否按 configChoice.zcodeAuto 如实合并：
 *  opted in  → 片段里每一条都必须在共享 hooks.json 里（逐条包含，不看别的插件）；
 *  opted out → 片段里每一条都不许残留。
 */
function recordHooksFresh(effect, ctx, record) {
  const entry = ctx.registry.get(record.id);
  const fragFile = entry && path.join(entry.dir, 'zcode-hooks.json');
  if (!fragFile || !fs.existsSync(fragFile)) return true; // 本插件不带 hook 片段
  let frag = null;
  try { frag = JSON.parse(fs.readFileSync(fragFile, 'utf8')); } catch { return true; }
  const runBase = `"${process.execPath}" "${AIMUX_BIN}" run ${record.id}`;
  for (const entries of Object.values(frag?.hooks || {})) {
    for (const e of entries) {
      for (const h of e.hooks || []) {
        if (typeof h.command === 'string') h.command = h.command.split('__AIMUX_RUN__').join(runBase);
      }
    }
  }
  const dir = effect.dir || zcodePluginDir(ctx.home);
  let actual = {};
  try { actual = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8'))?.hooks || {}; } catch { actual = {}; }
  const optedIn = Boolean(record.configChoice?.zcodeAuto);
  for (const [event, entries] of Object.entries(frag?.hooks || {})) {
    const have = new Set((actual[event] || []).map(canon));
    for (const e of entries) {
      const found = have.has(canon(e));
      if (optedIn && !found) return false;
      if (!optedIn && found) return false;
    }
  }
  return true;
}

/** 共享部分新鲜度：插件注册、模板技能——只算到属主记录头上。 */
function sharedPluginFresh(effect, ctx) {
  const dir = effect.dir || zcodePluginDir(ctx.home);
  if (!fs.existsSync(path.join(dir, '.zcode-plugin', 'plugin.json'))) return false;
  for (const s of templateSkillNames()) {
    let actual = null;
    try { actual = fs.readFileSync(path.join(dir, 'skills', s, 'SKILL.md'), 'utf8'); } catch { return false; }
    if (actual !== bakedTemplateText(path.join('skills', s, 'SKILL.md'))) return false;
  }
  const file = ctx.zcodeConfigPath || zcodeConfigPath();
  try {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Boolean(
      (config.plugins?.dirs || []).includes(dir)
      && config.plugins?.enabledPlugins?.[`${PLUGIN_NAME}@inline`],
    );
  } catch { return false; }
}

export function zcodePluginEffectPresent(effect, ctx) {
  // 按记录归因（doctor 路径会带上 ctx.record + db + registry）：
  // 各插件只对自己贡献的技能/hook 片段负责，共享部分只算属主——
  // 一个插件内容过时不再让所有 zcode 记录一起显示「待刷新」。
  const record = ctx.record || null;
  if (record && ctx.db && ctx.registry) {
    if (!recordSkillsFresh(effect, ctx, record)) return false;
    if (!recordHooksFresh(effect, ctx, record)) return false;
    if (sharedOwnerKey(ctx) === recordKey(record)) return sharedPluginFresh(effect, ctx);
    return true;
  }
  // 兜底（无记录上下文）：整目录 + 注册检查
  if (!zcodePluginFilesFresh(effect, ctx)) return false;
  const { home } = ctx;
  const dir = effect.dir || zcodePluginDir(home);
  try {
    const config = JSON.parse(fs.readFileSync(ctx.zcodeConfigPath || zcodeConfigPath(), 'utf8'));
    return Boolean(
      (config.plugins?.dirs || []).includes(dir)
      && config.plugins?.enabledPlugins?.[`${PLUGIN_NAME}@inline`],
    );
  } catch { return false; }
}
