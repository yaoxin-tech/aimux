/**
 * Installer: applies a plugin's declarative install plan (effects) and
 * records exactly what was done, so uninstall/disable restore the host
 * precisely. This is the piece that makes the client a plugin manager
 * rather than a one-off setup script.
 *
 * Effect types live in ./effects.js (registry — plugins can add their own).
 * Built-in types: claude-hook, cursor-hook, shim, zcode-plugin, skill-steer,
 * instructions.
 *
 * Records carry `origin`: builtin | imported | repo | adopted — where the
 * asset came from. `adopted` records wrap pre-existing host config entries
 * (third-party hooks); they are never re-planned, enable/disable re-applies
 * or removes the recorded effects verbatim.
 */

import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from './hosts/claudeCode.js';
import { applyEffect, removeEffect, effectPresent, describeEffect } from './effects.js';
import { previewEffect } from './previewDiff.js';
import { detectHosts, hostInfo, chooseLevel, activationNote } from './hosts/detect.js';
import { logEvent } from './log.js';
import { satisfies } from './lib/semver.js';
import { CLIENT_VERSION } from './lib/selfUpdate.js';
import { listArchives, restoreArchive } from './importer.js';
import { pluginConfig } from './config.js';

/**
 * engines.aimux 契约：插件声明了客户端版本要求而当前不满足——装上只会
 * 悄悄坏（effects/hook 契约对不上）。安装与升级统一经此卡口。
 */
function enginesBlocked(manifest, pluginId) {
  const need = String(manifest?.engines?.aimux || '').trim();
  if (!need || satisfies(CLIENT_VERSION, need)) return null;
  return `「${pluginId}」需要 aimux ${need}（当前 v${CLIENT_VERSION}）——请先升级客户端（aimux update）`;
}

/** hook 类效果（zcode 聚合插件同样携带 hook）：升级重放后提示重启会话。 */
const isHookEffect = (t) => t === 'zcode-plugin' || String(t).endsWith('-hook');

/** Fill in derived fields (hook command line, owning plugin) before applying. */
function normalizeEffect(effect, pluginId) {
  if ((effect.type === 'claude-hook' || effect.type === 'cursor-hook') && !effect.command) {
    return { ...effect, command: runCommand(pluginId, effect.pluginCommand || 'run') };
  }
  if (effect.type === 'atlas-hook') {
    // The hook file is per-plugin, so the pluginId must ride along even when
    // the command line is already materialized.
    return {
      ...effect,
      pluginId: effect.pluginId || pluginId,
      command: effect.command || runCommand(pluginId, effect.pluginCommand || 'run'),
    };
  }
  if (effect.type === 'shim' && !effect.pluginId) {
    return { ...effect, pluginId };
  }
  return effect;
}

export class InstalledDb {
  constructor(home) {
    this.file = path.join(home, 'client', 'installed.json');
    this.data = this._read();
  }

  _read() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(d.plugins)) return d;
    } catch { /* fresh */ }
    return { plugins: [] };
  }

  _write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, `${JSON.stringify(this.data, null, 2)}\n`);
  }

  /** One plugin can be installed to multiple hosts/scopes — key by triple. */
  static keyOf(r) { return `${r.id}@${r.host}@${r.scope}`; }

  /** All install records of a plugin (optionally narrowed by host/scope). */
  get(pluginId, { host = null, scope = null } = {}) {
    return this._read().plugins.filter((p) => p.id === pluginId
      && (!host || p.host === host) && (!scope || p.scope === scope));
  }

  put(record) {
    // Re-read before writing: the dashboard and CLI are separate processes
    // and may hold stale in-memory copies of this file.
    this.data = this._read();
    const key = InstalledDb.keyOf(record);
    this.data.plugins = this.data.plugins.filter((p) => InstalledDb.keyOf(p) !== key);
    this.data.plugins.push(record);
    this._write();
  }

  remove(record) {
    this.data = this._read();
    const key = InstalledDb.keyOf(record);
    this.data.plugins = this.data.plugins.filter((p) => InstalledDb.keyOf(p) !== key);
    this._write();
  }

  list() { return this._read().plugins; }
}

/**
 * The shared aimux@inline Z Code plugin aggregates per-plugin hooks
 * (zcodeAuto). After any install/uninstall/enable/disable/upgrade mutates
 * records, re-apply the effect once so hooks/hooks.json matches the records
 * now in the db. No-op when no enabled record uses the zcode plugin.
 */
function refreshZcodeShared(db, ctx) {
  const zEffect = db.list()
    .filter((r) => r.enabled !== false)
    .flatMap((r) => r.effects || [])
    .find((e) => e.type === 'zcode-plugin');
  if (zEffect) applyEffect(zEffect, ctx);
}

export function planFor(plugin, { host = 'auto', level = 'auto', env = process.env } = {}) {
  let hostId = host;
  if (hostId === 'auto') {
    const detected = detectHosts(env);
    hostId = detected[0]?.host || 'generic';
  }
  const effectiveLevel = chooseLevel(hostId, level);
  return { hostId, level: effectiveLevel, host: hostInfo(hostId) };
}

/** Identity for effect diffing (install-replace / upgrade cleanup). name 入 key：
 *  skill-dir / prompt-lib 等同宿主多个效果靠 name 区分，否则升级差分串键。 */
const effectKey = (e) => `${e.type}:${e.event || ''}:${e.host || ''}:${(e.commands || []).join(',')}:${e.name || ''}`;

/** Shared-resource guards: shims and the zcode plugin serve other records too. */
function sharedGuards(effect, record, remaining) {
  if (effect.type === 'shim'
    && remaining.some((r) => r.id === record.id && (r.effects || []).some((e) => e.type === 'shim'))) return true;
  if (effect.type === 'zcode-plugin'
    && remaining.some((r) => (r.effects || []).some((e) => e.type === 'zcode-plugin'))) return true;
  return false;
}

export async function installPlugin(registry, db, pluginId, opts = {}) {
  const entry = registry.get(pluginId);
  if (!entry) return { ok: false, error: `plugin not found: ${pluginId}` };
  const engBlock = enginesBlocked(entry.manifest, pluginId);
  if (engBlock) return { ok: false, error: engBlock };
  const plugin = await registry.load(pluginId);
  // ACP 宿主是协议中间件链：插件必须导出 acp 中间件，否则装上只是空转的
  // instructions 记录，反而误导（CLI / 面板 / 矩阵都经此卡口）。
  if (opts.host === 'acp' && !(plugin.acp && typeof plugin.acp === 'object')) {
    return { ok: false, error: `插件 ${pluginId} 未实现 ACP 中间件（plugin.acp）——装到 acp 宿主没有可生效的点位` };
  }
  const { hostId, level } = planFor(plugin, opts);
  const scope = opts.scope || 'user';
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry };
  const configOverrides = (opts.configOverrides && Object.keys(opts.configOverrides).length)
    ? opts.configOverrides : null;

  const plan = await plugin.planInstall({
    host: hostId, level, scope, config: { ...(opts.pluginConfig || {}), ...(configOverrides || {}) },
    ctx: { ...ctx, env: opts.env || process.env },
  });
  // 插件自声明该宿主无可生效点位：硬拦截（装上只是空转记录——CLI / 面板 /
  // 矩阵 / preview 都经此卡口，原因由插件给出）。
  if (plan?.blocked) {
    logEvent(ctx.home, 'warn', 'installer', `install ${pluginId}@${hostId} 被拒绝：${plan.blocked}`, { host: hostId, scope });
    return { ok: false, error: String(plan.blocked) };
  }
  const effects = (plan?.effects || []).map((e) => normalizeEffect(e, pluginId));
  const applied = [];
  const notes = [];
  for (const effect of effects) {
    const r = applyEffect(effect, ctx);
    if (!r.ok) {
      logEvent(ctx.home, 'error', 'installer', `install ${pluginId}: effect ${effect.type} failed: ${r.error}`, { host: hostId, scope });
      return { ok: false, error: `effect ${effect.type} failed: ${r.error}`, applied };
    }
    if (effect.type !== 'instructions') applied.push(effect);
    if (r.note) notes.push(r.note);
  }

  // Reinstall over an existing record: drop effects the new plan no longer
  // has (same diff-cleanup as upgrade), so a plain reinstall can't leave
  // orphans from an older plan behind.
  const prev = db.get(pluginId, { host: hostId, scope })[0] || null;
  let cleaned = 0;
  if (prev) {
    const nextKeys = new Set(applied.map(effectKey));
    const remaining = db.list().filter((r) => InstalledDb.keyOf(r) !== InstalledDb.keyOf(prev));
    for (const effect of prev.effects || []) {
      if (nextKeys.has(effectKey(effect))) continue;
      if (sharedGuards(effect, prev, remaining)) continue;
      const rr = removeEffect(effect, ctx);
      if (rr.ok) cleaned += rr.removed ?? 1;
    }
    if (cleaned) notes.push(`已清理上次安装遗留的 ${cleaned} 个效果`);
  }

  // shim 效果只写 $AIMUX_HOME/shims 下的惰性脚本——**绝不自动改用户 PATH**
  // （用户电脑环境是禁区：PATH 注册会波及该机器所有新终端，见 wrap 命令）。
  // 想在某个终端启用输出压缩：该终端里执行 `aimux wrap env` 给出的命令（仅当前会话生效）。
  if (applied.some((e) => e.type === 'shim')) {
    notes.push(`命令包装器已写入 ${path.join(opts.home, 'shims')}（未改动你的 PATH）——在该终端执行「aimux shims env」给出的命令即可启用输出压缩，仅当前会话生效`);
  }
  notes.push(activationNote(hostId));

  db.put({
    id: pluginId, version: entry.manifest.version, host: hostId, level, scope,
    enabled: true, effects: applied, ts: new Date().toISOString(),
    origin: opts.origin?.type || (entry.source === 'builtin' ? 'builtin' : 'imported'),
    ...(opts.origin?.type === 'repo' ? { originDetail: { repo: opts.origin.repo, sha256: opts.origin.sha256 || null, ...(opts.origin.commit ? { commit: opts.origin.commit } : {}) } } : {}),
    ...(notes.length ? { notes } : {}),
    ...(configOverrides ? { configChoice: configOverrides } : {}),
  });
  refreshZcodeShared(db, ctx);
  logEvent(ctx.home, 'info', 'installer', `installed ${pluginId}@${entry.manifest.version} → ${hostId}/${scope} (L${level}, ${applied.length} effects${cleaned ? `, cleaned ${cleaned}` : ''})`);
  return { ok: true, hostId, level, scope, applied, notes, plan, reinstalled: Boolean(prev), cleaned };
}

/**
 * Dry-run an install: the effects the plan WOULD apply, in human terms,
 * without touching anything. Powers the install-dialog preview and makes
 * third-party code reviewable before it lands.
 */
export async function previewInstall(registry, pluginId, opts = {}) {
  const entry = registry.get(pluginId);
  if (!entry) return { ok: false, error: `plugin not found: ${pluginId}` };
  const plugin = await registry.load(pluginId);
  const { hostId, level } = planFor(plugin, opts);
  const scope = opts.scope || 'user';
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db: null, registry };
  const plan = await plugin.planInstall({
    host: hostId, level, scope,
    config: { ...(opts.pluginConfig || {}), ...(opts.configOverrides || {}) },
    ctx: { ...ctx, env: opts.env || process.env },
  });
  const effects = (plan?.effects || []).map((e) => normalizeEffect(e, pluginId));
  return {
    ok: true, hostId, level, scope,
    blocked: plan?.blocked ? String(plan.blocked) : null,
    effects: effects.map((e) => ({ type: e.type, desc: describeEffect(e, ctx) })),
    diffs: effects.map((e) => previewEffect(e, ctx)),
  };
}

export async function uninstallPlugin(registry, db, pluginId, opts = {}) {
  const records = db.get(pluginId, { host: opts.host || null, scope: opts.scope || null });
  if (!records.length) return { ok: false, error: `plugin is not installed: ${pluginId}` };
  // db.list() re-parses the file, so identity is by key, never by reference.
  const removing = new Set(records.map((r) => InstalledDb.keyOf(r)));
  const remaining = db.list().filter((r) => !removing.has(InstalledDb.keyOf(r)));
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry };
  let removed = 0;
  let okAll = true;
  const notes = [];
  for (const record of records) {
    for (const effect of record.effects || []) {
      // Shim files are shared by every install record of the same plugin —
      // keep them while another record of this plugin still needs them.
      if (effect.type === 'shim'
        && remaining.some((r) => r.id === record.id && (r.effects || []).some((e) => e.type === 'shim'))) {
        continue;
      }
      // The Z Code plugin dir/config entry is shared across plugins (one
      // aimux@inline plugin carries all skills) — keep it while ANY
      // remaining record still registers it.
      if (effect.type === 'zcode-plugin'
        && remaining.some((r) => (r.effects || []).some((e) => e.type === 'zcode-plugin'))) {
        continue;
      }
      const r = removeEffect(effect, ctx);
      if (r.ok) removed += r.removed ?? 1;
      else {
        okAll = false;
        logEvent(ctx.home, 'error', 'installer', `uninstall ${pluginId}: effect ${effect.type} failed: ${r.error}`, { host: record.host, scope: record.scope });
      }
    }
    db.remove(record);
  }
  // 卸载只移除 shim 文件本身；历史版本可能往用户 PATH 注册过——清理交给
  // `aimux wrap off`（用户显式执行），安装/卸载一律不碰用户环境。
  refreshZcodeShared(db, ctx);
  logEvent(ctx.home, okAll ? 'info' : 'warn', 'installer', `uninstalled ${pluginId}（${records.length} 条安装记录）${okAll ? '' : '，部分 effect 移除失败（见上方错误）'}`);
  return { ok: okAll, removed, records: records.length, notes };
}

/**
 * Upgrade in place: re-plan with the CURRENT plugin code and re-apply, per
 * existing install record. All effect types are idempotent (shims rewrite,
 * zcode re-materializes, hooks upsert, skills re-render), so apply the new
 * plan first, then drop effects the new plan no longer has. Disabled records
 * just get their version stamp bumped (enable re-plans later).
 */
export async function upgradePlugin(registry, db, pluginId, opts = {}) {
  const records = db.get(pluginId, { host: opts.host || null, scope: opts.scope || null });
  if (!records.length) return { ok: false, error: `plugin is not installed: ${pluginId}` };
  const entry = registry.get(pluginId);
  if (!entry) {
    if (records.every((r) => r.origin === 'adopted')) {
      return { ok: false, error: `「${pluginId}」是接管的第三方项，没有来源可升级——它的更新请用原工具` };
    }
    return { ok: false, error: `注册表中未找到插件: ${pluginId}（若为本地导入的插件，先 aimux import 覆盖为新版本）` };
  }
  const engBlock = enginesBlocked(entry.manifest, pluginId);
  if (engBlock) return { ok: false, error: engBlock };
  const plugin = await registry.load(pluginId, { fresh: true });
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry };
  const upgraded = [];
  const notes = [];
  for (const record of records) {
    if (record.enabled === false) {
      record.version = entry.manifest.version;
      db.put(record);
      upgraded.push(`${record.host}/${record.scope}（已禁用，仅更新版本号）`);
      continue;
    }
    // The install-time option choice (e.g. zcodeAuto) is part of the record;
    // explicit overrides win for this run and become the new stored choice.
    if (opts.configOverrides && Object.keys(opts.configOverrides).length) {
      record.configChoice = { ...(record.configChoice || {}), ...opts.configOverrides };
    }
    const plan = await plugin.planInstall({
      host: record.host, level: record.level, scope: record.scope,
      config: { ...(opts.pluginConfig || {}), ...(record.configChoice || {}) }, ctx: { ...ctx, env: process.env },
    });
    // 该宿主已被插件声明为无点位（blocked）：跳过重放并提醒卸载——
    // 其余宿主的记录照常升级，不被拖死。
    if (plan?.blocked) {
      notes.push(`${record.host}/${record.scope}：${plan.blocked}（跳过重放，建议卸载该端）`);
      continue;
    }
    const next = (plan?.effects || [])
      .map((e) => normalizeEffect(e, pluginId))
      .filter((e) => e.type !== 'instructions');
    for (const effect of next) {
      const r = applyEffect(effect, ctx);
      if (!r.ok) {
        logEvent(ctx.home, 'error', 'installer', `upgrade ${pluginId}: effect ${effect.type} failed: ${r.error}`, { host: record.host, scope: record.scope });
        return { ok: false, error: `effect ${effect.type} failed: ${r.error}`, upgraded };
      }
    }
    const nextKeys = new Set(next.map(effectKey));
    const remaining = db.list().filter((r) => InstalledDb.keyOf(r) !== InstalledDb.keyOf(record));
    for (const effect of record.effects || []) {
      if (nextKeys.has(effectKey(effect))) continue;
      if (sharedGuards(effect, record, remaining)) continue;
      removeEffect(effect, ctx);
    }
    record.effects = next;
    record.version = entry.manifest.version;
    record.ts = new Date().toISOString();
    db.put(record);
    upgraded.push(`${record.host}/${record.scope}`);
  }
  // shim 文件在 apply 阶段已重写；用户 PATH 由 wrap 命令显式管理，这里不动。
  // hook 形态可能随版本变化：宿主会话只在启动时加载 hook——提醒重启，避免
  // 「升级了但行为还是旧的」这类错觉工单。
  if (records.some((r) => r.enabled !== false && (r.effects || []).some((e) => isHookEffect(e.type)))) {
    notes.push('已重放 hook 效果——进行中的宿主会话需重启（或新开会话）后才会加载新版 hook');
  }
  refreshZcodeShared(db, ctx);
  notes.push(activationNote(records[0].host));
  logEvent(ctx.home, 'info', 'installer', `upgraded ${pluginId}@${entry.manifest.version}：${upgraded.join('、')}`);
  return { ok: true, version: entry.manifest.version, upgraded, notes };
}

/**
 * Builtin plugins are version-locked to the client. Their code is already live
 * on the next `aimux run` after a client upgrade, but host-side wiring (hooks,
 * skills, zcode shared plugin, prompts) still holds the old materialization
 * until upgradePlugin replays it. These helpers find and replay exactly those
 * stale builtin records — never touching PATH or unrelated host entries.
 */
export function listOutdatedBuiltinRecords(registry, db) {
  const out = [];
  for (const record of db.list()) {
    const entry = registry.get(record.id);
    if (!entry || entry.source !== 'builtin') continue;
    const current = entry.manifest?.version || CLIENT_VERSION;
    if (String(record.version || '') === String(current)) continue;
    out.push({
      id: record.id,
      host: record.host,
      scope: record.scope,
      from: record.version || null,
      to: current,
      enabled: record.enabled !== false,
    });
  }
  return out;
}

export async function syncBuiltinPlugins(registry, db, opts = {}) {
  const stale = listOutdatedBuiltinRecords(registry, db);
  const ids = [...new Set(stale.map((r) => r.id))];
  const results = [];
  for (const id of ids) {
    const mod = await registry.load(id).catch(() => null);
    const r = await upgradePlugin(registry, db, id, {
      home: opts.home,
      projectDir: opts.projectDir,
      pluginConfig: mod ? pluginConfig(opts.clientConfig || {}, mod.defaults, id) : {},
    });
    results.push({ id, ...r });
  }
  const failed = results.filter((r) => !r.ok);
  const notes = [...new Set(results.flatMap((r) => (r.ok ? r.notes || [] : [])))];
  const remaining = listOutdatedBuiltinRecords(registry, db).length;
  if (ids.length) {
    logEvent(opts.home, failed.length ? 'warn' : 'info', 'installer',
      `sync builtin plugins after client upgrade: ${ids.length - failed.length}/${ids.length} ok${failed.length ? ` (${failed.map((f) => f.id).join('、')})` : ''}`);
  }
  return {
    ok: failed.length === 0,
    total: ids.length,
    synced: ids.length - failed.length,
    records: stale.length,
    remaining,
    results,
    notes,
    ...(failed.length ? { error: failed.map((f) => `${f.id}: ${f.error || '同步失败'}`).join('；') } : {}),
  };
}

/**
 * 回滚到归档的旧版本（覆盖导入/仓库更新时自动归档，保留最近 3 个）：
 * 恢复代码目录 → 重放安装效果（与升级同一条重放路径——旧代码的 effects
 * 被重新应用，新版本多出来的效果被清掉）。回滚也可逆：恢复前当前版本
 * 同样会被归档。不依赖插件可加载——坏版本正是回滚的理由。
 */
export async function rollbackPlugin(registry, db, pluginId, opts = {}) {
  const home = opts.home;
  const archives = listArchives(home, pluginId);
  if (!archives.length) {
    return { ok: false, error: `「${pluginId}」没有可回滚的归档版本（归档在覆盖导入/仓库更新时自动生成，保留最近 3 个）` };
  }
  const entry = registry.get(pluginId);
  if (entry?.source === 'builtin') {
    return { ok: false, error: `「${pluginId}」是内置插件——随客户端一起更新，无需回滚（要旧版请回退 aimux 客户端）` };
  }
  const target = opts.version
    ? archives.find((a) => a.version === String(opts.version))
    : archives[0];
  if (!target) {
    return { ok: false, error: `归档里没有版本 ${opts.version}（现有：${archives.map((a) => a.version).join('、')}）` };
  }
  // engines 契约同样约束回滚目标——旧插件可能要求的是比当前更新的客户端（反向不兼容）
  try {
    const mf = JSON.parse(fs.readFileSync(path.join(target.dir, 'plugin.json'), 'utf8'));
    const engBlock = enginesBlocked(mf, pluginId);
    if (engBlock) return { ok: false, error: engBlock };
  } catch { /* 归档缺 plugin.json 也能恢复代码——注册表校验会再拦 */ }
  const rr = restoreArchive(home, pluginId, target.version);
  if (!rr.ok) return { ok: false, error: rr.error };
  registry.refresh();
  logEvent(home, 'info', 'installer', `rolled back ${pluginId} → v${target.version}（归档恢复）`);
  const notes = [`已回滚到 v${target.version}（当前版本已归档，可再次回滚回去）`];
  if (db.get(pluginId).length) {
    const r = await upgradePlugin(registry, db, pluginId, opts);
    if (!r.ok) return { ok: false, error: `代码已回滚到 v${target.version}，但效果重放失败：${r.error}`, version: target.version };
    notes.push(...(r.notes || []));
  } else {
    notes.push('未安装在任何端——仅恢复代码目录');
  }
  return { ok: true, version: target.version, notes };
}

export async function setPluginEnabled(registry, db, pluginId, enabled, opts = {}) {
  const records = db.get(pluginId, { host: opts.host || null, scope: opts.scope || null });
  if (!records.length) return { ok: false, error: `plugin is not installed: ${pluginId}` };
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry };
  const plugin = await registry.load(pluginId).catch(() => null);
  for (const record of records) {
    if (!enabled) {
      for (const effect of record.effects || []) {
        // Shim files are shared by every record of the same plugin — keep
        // them while another enabled record of this plugin still needs them.
        // (Compare by key: db.list() re-parses the file, references differ.)
        if (effect.type === 'shim' && db.list().some((r) => InstalledDb.keyOf(r) !== InstalledDb.keyOf(record)
          && r.id === record.id && r.enabled !== false && (r.effects || []).some((e) => e.type === 'shim'))) {
          continue;
        }
        // The Z Code plugin is shared across plugins — keep it while another
        // enabled record still registers it.
        if (effect.type === 'zcode-plugin' && db.list().some((r) => InstalledDb.keyOf(r) !== InstalledDb.keyOf(record)
          && r.enabled !== false && (r.effects || []).some((e) => e.type === 'zcode-plugin'))) {
          continue;
        }
        removeEffect(effect, ctx);
      }
      record.enabled = false;
      db.put(record);
      continue;
    }
    let planned;
    if (plugin) {
      const plan = await plugin.planInstall({
        host: record.host, level: record.level, scope: record.scope,
        config: { ...(opts.pluginConfig || {}), ...(record.configChoice || {}) }, ctx: { ...ctx, env: process.env },
      });
      planned = (plan?.effects || []).map((e) => normalizeEffect(e, pluginId));
    } else {
      // Adopted (or source-removed) records have no plan to re-run — the
      // recorded effects ARE the plan.
      planned = record.effects || [];
    }
    const applied = [];
    for (const effect of planned) {
      if (effect.type === 'instructions') continue;
      const r = applyEffect(effect, ctx);
      if (!r.ok) {
        logEvent(ctx.home, 'error', 'installer', `enable ${pluginId}: effect ${effect.type} failed: ${r.error}`, { host: record.host, scope: record.scope });
        return { ok: false, error: `effect ${effect.type} failed: ${r.error}` };
      }
      applied.push(effect);
    }
    record.enabled = true;
    record.effects = applied;
    db.put(record);
    // shim 文件已重建；不触碰用户 PATH（见 install 的说明）。
  }
  refreshZcodeShared(db, ctx);
  logEvent(ctx.home, 'info', 'installer', `${enabled ? 'enabled' : 'disabled'} ${pluginId}（${records.length} 条安装记录）`);
  return { ok: true, enabled, records: records.length };
}

export function doctorPlugin(db, pluginId, opts = {}) {
  const records = db.get(pluginId);
  if (!records.length) return { ok: false, problems: [`not installed: ${pluginId}`] };
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry: opts.registry || null, zcodeConfigPath: opts.zcodeConfigPath };
  const problems = [];
  for (const record of records) {
    const label = `${pluginId}@${record.host}/${record.scope}`;
    if (record.enabled === false) problems.push(`${label}: disabled`);
    for (const effect of record.effects || []) {
      // 带 record：共享目录类效果（zcode-plugin）按记录归因漂移
      if (!effectPresent(effect, { ...ctx, record })) problems.push(`${label}: effect missing: ${effect.type} ${effect.event || effect.commands?.join(',') || ''}`);
    }
  }
  return { ok: problems.length === 0, problems, records };
}

/**
 * Doctor every enabled install record: which recorded effects are missing on
 * disk right now. Disabled records are skipped — their effects are
 * intentionally absent. Powers the dashboard's 需要关注 repair rows.
 */
export function doctorAll(db, opts = {}) {
  const ctx = { home: opts.home, projectDir: opts.projectDir || process.cwd(), db, registry: opts.registry || null, zcodeConfigPath: opts.zcodeConfigPath };
  const rows = [];
  for (const record of db.list()) {
    if (record.enabled === false) continue;
    const missing = [];
    for (const effect of record.effects || []) {
      if (!effectPresent(effect, { ...ctx, record })) missing.push(`${effect.type} ${effect.event || (effect.commands || []).join(',') || ''}`.trim());
    }
    if (missing.length) {
      rows.push({
        id: record.id, host: record.host, scope: record.scope,
        configChoice: record.configChoice || null, missing,
      });
    }
  }
  return rows;
}
