/**
 * Client dashboard server. Loopback only — data never leaves this machine.
 *
 *   GET /                        Vue management console (built from ui/)
 *   GET /help                    CLI reference manual
 *   GET /p/<pluginId>            plugin-contributed page
 *   GET /api/p/<pluginId>/<...>  plugin-contributed API
 *   GET /api/plugins             registry + install state (JSON)
 *   GET /api/cache/<plugin>/<f>  full original outputs (confined to cache dir)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { renderHelpPage } from './helpPage.js';
import { DEFAULT_DIST_DIR, serveStaticApp } from './staticApp.js';
import { scanForeign, removeForeign, adoptForeign, unadoptForeign } from '../foreign.js';
import { detectHosts, listAllHosts, which } from '../hosts/detect.js';
import { ACP_CLIENTS, AGENT_PRESETS, listZedBridges, registerZedBridge, updateZedBridge, removeZedBridge } from '../acp/setup.js';
import { pluginConfig, saveUserConfig } from '../config.js';
import { installPlugin, uninstallPlugin, setPluginEnabled, upgradePlugin, syncBuiltinPlugins, previewInstall, planFor, doctorAll, rollbackPlugin } from '../installer.js';
import { describeEffect } from '../effects.js';
import { importMany, importPluginFiles, importZip, removeUserPlugin } from '../importer.js';
import {
  listLibrary, discoverSkills, addDiscoveredSkill, importLocalSkill, importSkillZip, importSkillGit,
  importableLocalSkills, installSkill, uninstallSkill, removeLibrarySkill,
} from '../skills.js';
import { logEvent, readLogs, pruneOldLogs, normalizeRetentionDays } from '../log.js';
import { listHostBackups, restoreHostBackup, enableSafeMode, restoreSafeMode, getSafeModeSnapshot } from '../backups.js';
import { buildJournal } from './journal.js';
import { buildDashboardLogs, buildDashboardOverview, exportDashboardLogs, resolveLogExport } from './overviewApi.js';
import { buildForeignInventory } from './hostApi.js';
import { buildResourceLibrary } from './resourceApi.js';
import { buildDashboardSettings } from './settingsApi.js';
import { buildProjectSkillProjects, buildProjectSkillStatus } from './projectSkillApi.js';
import { buildPluginCatalog } from './catalogApi.js';
import {
  addRepo, removeRepo, refreshRepo, refreshAllRepos, listRepos, listRepoPlugins,
  checkRepoUpdates, downloadRepoPlugin, updateRepoPlugin, setOfficialRepo,
} from '../repos.js';
import { listMcpLibrary, inventoryMcp } from '../mcp.js';
import { listPrompts } from '../prompts.js';
import { resolveRoot, canonKey, projectLabel, readIgnores, addIgnore, readPskProjects, touchPskProject, removePskProject } from '../projects.js';
import {
  CLIENT_VERSION, updateSourceOf, installMethodOf,
  fetchLatestVersion, fetchReleaseNotes, runNpmUpdate, isNewer,
} from '../lib/selfUpdate.js';
import { desktopManifestUrlOf, fetchDesktopRelease, downloadVerifiedInstaller, detectDesktopInstallerKind } from '../lib/desktopUpdate.js';

/**
 * Self-update check: poll the configured npm registry for the latest published
 * aimux version on the configured dist-tag channel, cached for 6h. Fully
 * offline-tolerant — any failure just means no update hint this run. 公共源
 * 顺带抓 CHANGELOG 要点（私有 registry 无统一文件服务约定，跳过说明）。
 * 桌面安装版不走 npm 通道，统一由 /api/desktop/update-check 检查安装包更新。
 */
const selfUpdate = { checkedAt: 0, latest: null, notes: [] };
const desktopUpdateCache = { checkedAt: 0, prefer: '', result: null };
function pollSelfUpdate(clientConfig) {
  if (installMethodOf() === 'desktop') return;
  if (Date.now() - selfUpdate.checkedAt < 6 * 3600 * 1000) return;
  selfUpdate.checkedAt = Date.now();
  const { base, tag } = updateSourceOf(clientConfig);
  if (!/^https?:\/\//i.test(base)) return; // 配置的 registry 地址非法就当次跳过
  fetchLatestVersion({ base, tag }).then(async (v) => {
    if (!v || !/^\d+\.\d+\.\d+/.test(v)) return;
    selfUpdate.latest = v;
    selfUpdate.notes = base === 'https://registry.npmjs.org' && isNewer(v, CLIENT_VERSION)
      ? await fetchReleaseNotes({ version: v })
      : [];
  }).catch(() => { /* offline is fine */ });
}

/**
 * Repo index auto-refresh: same 6h cadence and offline tolerance as the
 * self-update check — keeps the market listing and 「可升级」badges live
 * without a manual `aimux repo refresh`. Per-repo outcomes land in each
 * repo's cache meta (and log) via refreshRepo; this adds one summary line.
 *
 * 白名单自动更新（updates.pluginsAutoUpdate，默认空 = 全手动）：只动仓库
 * 来源、未被 minClient 拦下的插件；逐条结果写日志（含 hook 重启提醒）。
 */
const repoRefresh = { checkedAt: 0 };
function pollRepoRefresh(home, clientConfig, registry, db) {
  if (Date.now() - repoRefresh.checkedAt < 6 * 3600 * 1000) return;
  repoRefresh.checkedAt = Date.now();
  const tag = updateSourceOf(clientConfig).tag;
  refreshAllRepos(home).then(async (results) => {
    if (results.length) {
      const fail = results.filter((r) => !r.ok && !r.unconfigured).length;
      const unconfigured = results.filter((r) => r.unconfigured).length;
      logEvent(home, fail ? 'warn' : 'info', 'repo', `自动刷新插件仓库：${results.length - fail - unconfigured} 个成功${fail ? `，${fail} 个失败（详见各仓库缓存状态）` : ''}${unconfigured ? '，官方市场源暂未发布' : ''}`);
    }
    const whitelist = Array.isArray(clientConfig?.updates?.pluginsAutoUpdate) ? clientConfig.updates.pluginsAutoUpdate : [];
    if (!whitelist.length || !registry || !db) return;
    for (const u of checkRepoUpdates(home, registry, { channel: tag })) {
      if (!whitelist.includes(u.id) || u.blocked) continue;
      const r = await updateRepoPlugin({ home, registry, db, id: u.id });
      const tail = (r.notes || []).length ? `（${r.notes.join('；')}）` : '';
      logEvent(home, r.ok ? 'info' : 'error', 'repo', r.ok
        ? `自动更新插件：${u.id} v${u.from} → v${r.version}${tail}`
        : `自动更新插件失败：${u.id} v${u.from} → v${u.to}：${r.error}`, {});
    }
  }).catch(() => { /* offline is fine */ });
}

/* Wizard field mapping shared by the create routes, the live previews and the
 * form-mode save — one mapping, so preview always matches what gets written. */
const pluginGenInput = (b) => ({
  id: b.id, name: b.name || '', description: b.description || '', template: b.template || 'blank',
  options: {
    event: b.hookEvent, matcher: b.hookMatcher, timeout: b.hookTimeout,
    cursor: b.hookCursor === true, record: b.hookRecord !== false,
    command: b.cmdName, greeting: b.cmdGreeting,
  },
});
const skillGenInput = (b) => ({
  name: b.name, title: b.title || '', description: b.description || '',
  when: b.when || '', steps: b.steps || '', notes: b.notes || '', example: b.example || '',
});

/* 项目技能用过的项目清单 + 忽略清单：统一走 src/client/projects.js 的
 * 项目根身份治理（memory-sync 同源）。memory-sync 只记录开过会话的项目，
 * 而「项目里已有 skill」的项目不一定在册——凡是通过 pskills API 碰过的
 * 项目都记进来，下次直接出现在下拉框里。 */

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'cmd' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try { spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(); } catch { /* manual open */ }
}

/**
 * ACP 页 data：哪些插件带 acp 中间件（可接入桥）、其中哪些已装到 acp 宿主
 * （中间件链的装配依据就是安装记录）、Zed 里已登记的桥条目（只读检测，
 * 不写用户配置）。供首页「ACP 桥」页渲染。
 */
export async function buildAcpData({ registry, db, zedFile } = {}) {
  const acpRecords = db.list().filter((r) => r.host === 'acp');
  const chain = [];
  const incapable = [];
  for (const p of registry.list()) {
    let plugin = null;
    try { plugin = await registry.load(p.id); } catch { /* broken plugin */ }
    if (!plugin?.acp || typeof plugin.acp !== 'object') { incapable.push(p.id); continue; }
    const rec = acpRecords.find((r) => r.id === p.id) || null;
    chain.push({
      id: p.id,
      name: p.name || p.id,
      version: p.version || '',
      points: Object.keys(plugin.acp).filter((k) => typeof plugin.acp[k] === 'function'),
      installed: rec ? { enabled: rec.enabled !== false, scope: rec.scope || 'user' } : null,
    });
  }
  // 每个可登记客户端的桥条目状态（zedFile 仅供测试注入；页面读真实路径）。
  const clients = Object.values(ACP_CLIENTS).map((c) => {
    const zb = listZedBridges(c.id === 'zed' && zedFile ? zedFile : c.settingsPath());
    return {
      id: c.id, label: c.label, note: c.note,
      settingsPath: zb.file, installed: zb.installed, error: zb.error || '', entries: zb.entries,
    };
  });
  // agent 预设目录 + 本机可用性（二进制在 PATH 上即「已安装」）。
  const agents = AGENT_PRESETS.map((a) => ({ ...a, available: a.bin ? Boolean(which(a.bin)) : false }));
  return { chain, incapable, clients, agents };
}

/**
 * 接入矩阵 data: for every registry plugin × every detected host (+generic),
 * how the plugin would work there. Installed cells use the RECORD's effects
 * (ground truth of what is wired); uninstalled cells dry-run planInstall with
 * manifest-default install options. autoOff marks an applicable *Auto option
 * (zcodeAuto/cursorAuto) that is off for that cell.
 */
export async function buildMatrix({ registry, db, clientConfig, home, hosts: hostFilter }) {
  const hosts = hostFilter
    ? [...hostFilter]
    : [...listAllHosts().filter((h) => !h.notDetected).map((h) => h.host), 'generic'];
  const installed = db.list();
  const rows = [];
  for (const p of registry.list()) {
    let plugin = null;
    try { plugin = await registry.load(p.id); } catch { /* broken plugin */ }
    if (!plugin) continue;
    const manifest = registry.get(p.id)?.manifest || {};
    const autoOpts = (manifest.installOptions || []).filter((o) => /Auto$/.test(o.key || ''));
    const cells = {};
    // ACP 宿主是协议中间件链：插件没有 acp 中间件时，acp 列标「不支持」
    // （装上也是空转的 instructions 记录，matrix 不得诱导安装）。
    const acpCapable = Boolean(plugin.acp && typeof plugin.acp === 'object');
    const fxCtx = { home, projectDir: process.cwd(), db, registry, env: process.env };
    for (const host of hosts) {
      const rec = installed.find((r) => r.id === p.id && r.host === host);
      let types = [];
      let effects = [];
      let blocked = null;
      if (rec) {
        types = (rec.effects || []).map((e) => e.type);
        effects = (rec.effects || []).map((e) => ({ type: e.type, desc: describeEffect(e, fxCtx) }));
      } else {
        try {
          const { level } = planFor(plugin, { host });
          const choice = {};
          for (const o of manifest.installOptions || []) {
            if (!o.hosts || o.hosts.includes(host)) choice[o.key] = !!o.default;
          }
          const config = { ...pluginConfig(clientConfig, plugin.defaults, p.id), ...choice };
          const plan = await plugin.planInstall({
            host, level, scope: 'user', config,
            ctx: fxCtx,
          });
          types = (plan?.effects || []).map((e) => e.type);
          effects = (plan?.effects || []).map((e) => ({ type: e.type, desc: describeEffect(e, fxCtx) }));
          blocked = plan?.blocked ? String(plan.blocked) : null;
        } catch { types = []; }
      }
      const autoOff = autoOpts.some((o) => (!o.hosts || o.hosts.includes(host))
        && !(rec ? rec.configChoice?.[o.key] : !!o.default));
      // 不可安装格：acp 缺中间件，或插件自声明该宿主无点位（blocked）——
      // 装上只是空转记录，矩阵不得诱导安装。
      const na = !rec && ((host === 'acp' && !acpCapable) || Boolean(blocked));
      cells[host] = {
        types: na ? [] : types,
        effects: na ? [] : effects,
        autoOff,
        state: rec ? (rec.enabled === false ? 'disabled' : 'enabled') : 'none',
        na,
        version: rec?.version || null,
        scope: rec?.scope || null,
        updatedAt: rec?.ts || null,
        ...(na ? { naReason: blocked || (host === 'acp' && !acpCapable ? '该插件未提供 ACP 协议中间件' : '当前宿主不支持') } : {}),
      };
    }
    rows.push({ id: p.id, name: p.name || p.id, cells });
  }
  return { hosts, rows };
}

export function startDashboard({ clientConfig, store, registry, db, port, open, desktopSession }) {
  const host = clientConfig.dashboard?.host || '127.0.0.1';
  const wantPort = port ?? clientConfig.dashboard?.port ?? 4783;

  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { resolve({}); }
    });
  });

  /** Validate an optional explicit projectDir from the UI (never silently fall back on typos). */
  function resolveProjectDir(raw) {
    if (raw === undefined || raw === null || raw === '') return { ok: true, projectDir: undefined };
    if (typeof raw !== 'string' || !path.isAbsolute(raw.trim())) {
      return { ok: false, error: 'projectDir 必须是绝对路径' };
    }
    const projectDir = path.resolve(raw.trim());
    try {
      if (!fs.statSync(projectDir).isDirectory()) return { ok: false, error: `项目目录不存在或不是文件夹: ${projectDir}` };
    } catch {
      return { ok: false, error: `项目目录不存在: ${projectDir}` };
    }
    return { ok: true, projectDir };
  }

  /** Plugin management actions (POST, loopback-only server). */
  async function handleAction(action, pluginId, body) {
    const plugin = await registry.load(pluginId).catch(() => null);
    if (!plugin) return { status: 404, body: JSON.stringify({ ok: false, error: `unknown plugin: ${pluginId}` }) };
    const dirCheck = resolveProjectDir(body.projectDir);
    if (!dirCheck.ok) return { status: 400, body: JSON.stringify({ ok: false, error: dirCheck.error }) };
    const opts = {
      home: store.home,
      projectDir: dirCheck.projectDir,
      pluginConfig: pluginConfig(clientConfig, plugin.defaults, pluginId),
    };
    let r;
    if (action === 'install') {
      // Install options declared in the manifest (e.g. zcodeAuto): only keys
      // the plugin declares, coerced to boolean, become the stored choice.
      const declared = registry.get(pluginId)?.manifest?.installOptions || [];
      const ov = {};
      for (const o of declared) {
        if (typeof body.configOverrides?.[o.key] === 'boolean') ov[o.key] = body.configOverrides[o.key];
      }
      r = await installPlugin(registry, db, pluginId, {
        ...opts, host: body.host || 'auto', level: body.level || 'auto', scope: body.scope || 'user',
        pluginConfig: { ...opts.pluginConfig, ...ov },
        configOverrides: Object.keys(ov).length ? ov : undefined,
        registerPath: body.registerPath !== false, // PATH 写入默认开启
      });
    } else if (action === 'uninstall') {
      r = await uninstallPlugin(registry, db, pluginId, { ...opts, host: body.host || null, scope: body.scope || null });
    } else if (action === 'enable' || action === 'disable') {
      r = await setPluginEnabled(registry, db, pluginId, action === 'enable', {
        ...opts, host: body.host || null, scope: body.scope || null,
      });
    } else if (action === 'upgrade') {
      r = await upgradePlugin(registry, db, pluginId, { ...opts, host: body.host || null, scope: body.scope || null });
    } else {
      return { status: 404, body: JSON.stringify({ ok: false, error: 'unknown action' }) };
    }
    if (!r.ok) logEvent(store.home, 'warn', 'dashboard', `action ${action} ${pluginId} failed: ${r.error || 'unknown'}`, { action, pluginId });
    return { status: r.ok ? 200 : 400, body: JSON.stringify(r) };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}`);
      const parts = url.pathname.split('/').filter(Boolean);

      // Write guard: every mutating endpoint requires a custom header, which
      // browsers only send same-origin (a cross-site page can't set it without
      // a CORS preflight we never answer). Loopback stays open by design —
      // see README 「数据面板」 for the threat model.
      if (req.method === 'POST' && url.pathname.startsWith('/api/') && !req.headers['x-aimux-request']) {
        send(res, 403, JSON.stringify({ ok: false, error: 'missing x-aimux-request header' }));
        return;
      }

      // Lightweight readiness probe for the Tauri shell and `aimux desktop`
      // launcher: never scans hosts/plugins so a cold machine answers in <5ms.
      if (req.method === 'GET' && url.pathname === '/api/health') {
        send(res, 200, JSON.stringify({ ok: true, version: CLIENT_VERSION }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/desktop/heartbeat') {
        desktopSession?.touch();
        send(res, 200, JSON.stringify({ ok: true }));
        return;
      }

      // POST /api/plugins/sync-builtins — 客户端升级后一键重放所有版本落后的
      // 内置插件宿主效果（仅重放用户已安装的内置插件，不碰 PATH 或未安装项）。
      if (req.method === 'POST' && url.pathname === '/api/plugins/sync-builtins') {
        const r = await syncBuiltinPlugins(registry, db, { home: store.home, clientConfig });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/<id>/rollback — 回滚到归档旧版本。专用路由：不经过
      // handleAction 的插件加载——坏版本正是回滚的理由，加载不了也必须能回滚。
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'plugins' && parts[3] === 'rollback' && parts.length === 4) {
        const r = await rollbackPlugin(registry, db, parts[2], { home: store.home });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/<id>/<install|uninstall|enable|disable>
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'plugins' && parts.length === 4) {
        const out = await handleAction(parts[3], parts[2], await readBody(req));
        send(res, out.status, out.body);
        return;
      }

      // POST /api/plugins/preview  {pluginId, host, level, scope, configOverrides}
      // Dry-run: what the install WOULD change, in human terms. No writes.
      if (req.method === 'POST' && url.pathname === '/api/plugins/preview') {
        const body = await readBody(req);
        const plugin = await registry.load(body.pluginId).catch(() => null);
        if (!plugin) { send(res, 404, JSON.stringify({ ok: false, error: `unknown plugin: ${body.pluginId}` })); return; }
        const dirCheck = resolveProjectDir(body.projectDir);
        if (!dirCheck.ok) { send(res, 400, JSON.stringify({ ok: false, error: dirCheck.error })); return; }
        const declared = registry.get(body.pluginId)?.manifest?.installOptions || [];
        const ov = {};
        for (const o of declared) {
          if (typeof body.configOverrides?.[o.key] === 'boolean') ov[o.key] = body.configOverrides[o.key];
        }
        const r = await previewInstall(registry, body.pluginId, {
          home: store.home, host: body.host || 'auto', level: body.level || 'auto', scope: body.scope || 'user',
          projectDir: dirCheck.projectDir,
          pluginConfig: { ...pluginConfig(clientConfig, plugin.defaults, body.pluginId), ...ov },
          configOverrides: ov,
        });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/import  {path} — import one dir or all child plugins
      if (req.method === 'POST' && url.pathname === '/api/plugins/import') {
        const body = await readBody(req);
        const r = importMany({ src: body.path, home: store.home, registry });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/import-files  {files:[{path,b64}]} — directory picker upload
      if (req.method === 'POST' && url.pathname === '/api/plugins/import-files') {
        const body = await readBody(req);
        const r = importPluginFiles({ files: body.files, home: store.home, registry });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/import-zip  {b64} — uploaded .zip plugin package
      if (req.method === 'POST' && url.pathname === '/api/plugins/import-zip') {
        const body = await readBody(req);
        const r = importZip({ buf: Buffer.from(String(body.b64 || ''), 'base64'), home: store.home, registry });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/plugins/read-content {id} — plugin main.js for the in-panel
      // editor. Read is allowed for builtins too (useful as reference).
      if (req.method === 'POST' && url.pathname === '/api/plugins/read-content') {
        const body = await readBody(req);
        const entry = registry.get(body.id);
        if (!entry) { send(res, 404, JSON.stringify({ ok: false, error: 'unknown plugin' })); return; }
        const root = path.resolve(entry.dir);
        const file = path.resolve(root, String(entry.manifest?.entry || 'main.js'));
        if (!file.startsWith(root + path.sep)) { send(res, 403, JSON.stringify({ ok: false, error: 'entry escapes plugin dir' })); return; }
        try { send(res, 200, JSON.stringify({ ok: true, content: fs.readFileSync(file, 'utf8'), readonly: entry.source === 'builtin' })); }
        catch { send(res, 404, JSON.stringify({ ok: false, error: 'entry not found' })); }
        return;
      }

      // POST /api/plugins/save-content {id, content} — user plugins only,
      // backup before overwrite (builtins stay read-only: upgrades overwrite).
      if (req.method === 'POST' && url.pathname === '/api/plugins/save-content') {
        const body = await readBody(req);
        const entry = registry.get(body.id);
        if (!entry) { send(res, 404, JSON.stringify({ ok: false, error: 'unknown plugin' })); return; }
        if (entry.source === 'builtin') { send(res, 403, JSON.stringify({ ok: false, error: '内置插件只读（改动会被升级覆盖）' })); return; }
        if (!String(body.content || '').trim()) { send(res, 400, JSON.stringify({ ok: false, error: '内容不能为空' })); return; }
        const root = path.resolve(entry.dir);
        const file = path.resolve(root, String(entry.manifest?.entry || 'main.js'));
        if (!file.startsWith(root + path.sep)) { send(res, 403, JSON.stringify({ ok: false, error: 'entry escapes plugin dir' })); return; }
        try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* ok */ }
        fs.writeFileSync(file, String(body.content));
        logEvent(store.home, 'info', 'dashboard', `plugin content saved: ${body.id}`);
        send(res, 200, JSON.stringify({ ok: true }));
        return;
      }

      // POST /api/plugins/parse-form {id} — inverse of the wizard: parse the
      // existing main.js back into form fields + report whether a form save
      // would regenerate the file byte-identically (pure) or overwrite hand
      // edits (pure:false → the UI warns and offers source mode).
      if (req.method === 'POST' && url.pathname === '/api/plugins/parse-form') {
        const body = await readBody(req);
        const entry = registry.get(body.id);
        if (!entry) { send(res, 404, JSON.stringify({ ok: false, error: 'unknown plugin' })); return; }
        const root = path.resolve(entry.dir);
        const file = path.resolve(root, String(entry.manifest?.entry || 'main.js'));
        if (!file.startsWith(root + path.sep)) { send(res, 403, JSON.stringify({ ok: false, error: 'entry escapes plugin dir' })); return; }
        let src;
        try { src = fs.readFileSync(file, 'utf8'); }
        catch { send(res, 404, JSON.stringify({ ok: false, error: 'entry not found' })); return; }
        const scaffold = await import('../scaffold.js');
        const form = scaffold.parsePluginForm(src, entry.manifest || {});
        const pluginId = entry.manifest?.id || body.id; // registry entries carry no .id — it lives in the manifest
        const g = scaffold.generatePlugin({ id: pluginId, name: form.name, description: form.description, template: form.template, options: pluginGenInput(form).options });
        send(res, 200, JSON.stringify({ ok: true, form, pure: !!(g.ok && g.main === src), readonly: entry.source === 'builtin' }));
        return;
      }

      // POST /api/plugins/save-form {id, ...wizardFields} — regenerate main.js
      // from the form (same generator as create/preview) and merge name/
      // description into plugin.json. Backup first; builtins stay read-only.
      if (req.method === 'POST' && url.pathname === '/api/plugins/save-form') {
        const body = await readBody(req);
        const entry = registry.get(body.id);
        if (!entry) { send(res, 404, JSON.stringify({ ok: false, error: 'unknown plugin' })); return; }
        if (entry.source === 'builtin') { send(res, 403, JSON.stringify({ ok: false, error: '内置插件只读（改动会被升级覆盖）' })); return; }
        const scaffold = await import('../scaffold.js');
        const pluginId = entry.manifest?.id || body.id;
        const g = scaffold.generatePlugin(pluginGenInput({ ...body, id: pluginId }));
        if (!g.ok) { send(res, 400, JSON.stringify(g)); return; }
        const root = path.resolve(entry.dir);
        const file = path.resolve(root, String(entry.manifest?.entry || 'main.js'));
        if (!file.startsWith(root + path.sep)) { send(res, 403, JSON.stringify({ ok: false, error: 'entry escapes plugin dir' })); return; }
        try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* ok */ }
        fs.writeFileSync(file, g.main);
        const manifestFile = path.join(root, 'plugin.json');
        try {
          const m = { ...JSON.parse(fs.readFileSync(manifestFile, 'utf8')), name: body.name || pluginId, description: String(body.description || '') };
          fs.writeFileSync(manifestFile, `${JSON.stringify(m, null, 2)}\n`);
        } catch { /* keep old manifest */ }
        registry.refresh(); // name/description may have changed
        logEvent(store.home, 'info', 'dashboard', `plugin regenerated from form: ${body.id} (template ${g.template})`);
        send(res, 200, JSON.stringify({ ok: true }));
        return;
      }

      // POST /api/plugins/remove  {id} — delete an imported (user) plugin
      if (req.method === 'POST' && url.pathname === '/api/plugins/remove') {
        const body = await readBody(req);
        const r = removeUserPlugin({ id: body.id, home: store.home, registry, db });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // Public repo actions (POST, loopback-only).
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'repo') {
        const body = await readBody(req);
        const action = parts[2];
        let r = null;
        if (action === 'add') {
          r = addRepo(store.home, body.url);
          if (r.ok && !r.unchanged) r = { ...r, refresh: await refreshRepo(store.home, body.url) };
        } else if (action === 'refresh') {
          r = body.url ? await refreshRepo(store.home, body.url) : { ok: true, results: await refreshAllRepos(store.home) };
        } else if (action === 'set-official') {
          r = setOfficialRepo(store.home, body.url);
          if (r.ok) {
            clientConfig.updates = { ...(clientConfig.updates || {}), officialRepo: r.url };
            try { saveUserConfig(clientConfig); } catch { /* repos.json already updated */ }
            r = { ...r, refresh: await refreshRepo(store.home, r.url) };
          }
        } else if (action === 'remove') {
          r = removeRepo(store.home, body.url);
        } else if (action === 'fetch') {
          r = await downloadRepoPlugin({ home: store.home, registry, id: body.id, repoUrl: body.repo || null, channel: updateSourceOf(clientConfig).tag });
        } else if (action === 'update') {
          r = await updateRepoPlugin({ home: store.home, registry, db, id: body.id, channel: updateSourceOf(clientConfig).tag });
        }
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown repo action' }));
        return;
      }

      // POST /api/self-update — 客户端本体自更新（npm 全局安装形态才可自我更新；
      // 桌面安装版走安装包更新，源码目录运行只能 git pull）。npm 安装可能要 1-2 分钟，路由同步等结果。
      if (req.method === 'POST' && url.pathname === '/api/self-update') {
        if (installMethodOf() === 'desktop') {
          send(res, 200, JSON.stringify({ ok: false, error: '当前为 Windows 桌面安装版——请使用下方「桌面安装包」下载并安装更新' }));
          return;
        }
        if (installMethodOf() !== 'npm') {
          send(res, 200, JSON.stringify({ ok: false, error: '当前从源码目录运行——请用 git pull 更新源码' }));
          return;
        }
        const src = updateSourceOf(clientConfig);
        logEvent(store.home, 'info', 'update', `self-update start: aimux@${src.tag} from ${src.base}（当前 v${CLIENT_VERSION}）`);
        const r = await runNpmUpdate(src);
        logEvent(store.home, r.ok ? 'info' : 'error', 'update', r.ok
          ? `self-update ok（重启 dashboard 后生效）`
          : `self-update failed: ${r.error || 'npm 异常'}${r.tail ? ` | ${r.tail.slice(-300)}` : ''}`);
        // 成功后丢弃版本缓存——下次轮询重新检查（此时跑的仍是旧版进程）
        if (r.ok) { selfUpdate.checkedAt = 0; selfUpdate.latest = null; selfUpdate.notes = []; }
        send(res, 200, JSON.stringify(r.ok
          ? { ok: true, note: '更新完成——重启 dashboard 或桌面端后新版本生效，重启后会引导一键同步内置插件的宿主配置' }
          : { ok: false, error: r.error || 'npm 更新失败', tail: r.tail || '' }));
        return;
      }

      // GET /api/desktop/update-check — 桌面安装包更新检查（默认按 package.json
      // repository 推导 GitHub Releases 清单，也可用 updates.desktopManifestUrl 覆盖）。
      // 自动识别当前安装形态（NSIS .exe / MSI .msi），优先下发同类型安装包。
      if (req.method === 'GET' && url.pathname === '/api/desktop/update-check') {
        const manifestUrl = desktopManifestUrlOf(clientConfig);
        if (!manifestUrl) {
          send(res, 200, JSON.stringify({ ok: true, configured: false, hasUpdate: false, currentVersion: CLIENT_VERSION }));
          return;
        }
        const prefer = detectDesktopInstallerKind();
        const force = url.searchParams.get('refresh') === '1';
        if (force || !desktopUpdateCache.result || desktopUpdateCache.prefer !== prefer || Date.now() - desktopUpdateCache.checkedAt > 10 * 60 * 1000) {
          desktopUpdateCache.result = await fetchDesktopRelease({ url: manifestUrl, currentVersion: CLIENT_VERSION, prefer });
          desktopUpdateCache.checkedAt = Date.now();
          desktopUpdateCache.prefer = prefer;
        }
        send(res, 200, JSON.stringify({ ok: true, currentVersion: CLIENT_VERSION, manifestUrl, ...desktopUpdateCache.result }));
        return;
      }

      // POST /api/desktop/update-download — 仅允许下载刚刚经清单检查返回的受信安装包地址，
      // 边下边算 SHA256，校验通过才落盘为 .exe / .msi；绝不自动执行。
      if (req.method === 'POST' && url.pathname === '/api/desktop/update-download') {
        const cached = desktopUpdateCache.result;
        if (!cached?.ok || !cached.downloadable || !cached.installerUrl || !cached.installerSha256) {
          send(res, 200, JSON.stringify({ ok: false, error: '当前没有可校验下载的桌面安装包，请先检查更新' }));
          return;
        }
        const kindLabel = cached.installerKind === 'msi' ? 'MSI' : 'NSIS';
        logEvent(store.home, 'info', 'update', `开始下载桌面安装包 v${cached.latest}（${kindLabel} · SHA256 校验）`);
        const destDir = path.join(store.home, 'updates');
        const downloadOpts = { url: cached.installerUrl, sha256: cached.installerSha256, version: cached.latest, kind: cached.installerKind, destDir };
        let r = await downloadVerifiedInstaller(downloadOpts);
        if (!r.ok && r.redirect) {
          r = await downloadVerifiedInstaller({ ...downloadOpts, url: r.redirect });
        }
        logEvent(store.home, r.ok ? 'info' : 'error', 'update', r.ok
          ? `桌面安装包已下载并通过 SHA256 校验：${r.file}`
          : `桌面安装包下载失败：${r.error}`);
        send(res, 200, JSON.stringify(r.ok ? { ok: true, file: r.file, version: cached.latest, size: r.size, installerKind: cached.installerKind } : r));
        return;
      }

      // POST /api/config/updates  {pluginsAutoUpdate:[id…]} — 更新设置（设置页
      // 白名单输入框）。只接受插件 id 形态；写回用户 config 并即时生效（下一轮
      // 自动刷新索引时按新白名单执行）。
      if (req.method === 'POST' && url.pathname === '/api/config/updates') {
        const body = await readBody(req);
        const list = Array.isArray(body.pluginsAutoUpdate) ? body.pluginsAutoUpdate : null;
        if (!list || list.some((x) => typeof x !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(x))) {
          send(res, 200, JSON.stringify({ ok: false, error: 'pluginsAutoUpdate 必须是插件 id 数组（kebab-case）' }));
          return;
        }
        const nextUpdates = { ...(clientConfig.updates || {}), pluginsAutoUpdate: [...new Set(list)] };
        try {
          saveUserConfig({ ...clientConfig, updates: nextUpdates });
        } catch (err) {
          send(res, 200, JSON.stringify({ ok: false, error: `配置写入失败：${err?.message || err}` }));
          return;
        }
        clientConfig.updates = nextUpdates;
        logEvent(store.home, 'info', 'update', `插件自动更新白名单已保存：${clientConfig.updates.pluginsAutoUpdate.join('、') || '（空——全部手动）'}`);
        send(res, 200, JSON.stringify({ ok: true, pluginsAutoUpdate: clientConfig.updates.pluginsAutoUpdate }));
        return;
      }

      // POST /api/config/logs {retentionDays} — 日志保留天数（1–365），保存后立即按新周期清理。
      if (req.method === 'POST' && url.pathname === '/api/config/logs') {
        const body = await readBody(req);
        const days = Number(body.retentionDays);
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          send(res, 200, JSON.stringify({ ok: false, error: 'retentionDays 必须是 1–365 的整数' }));
          return;
        }
        const nextLogs = { ...(clientConfig.logs || {}), retentionDays: normalizeRetentionDays(days) };
        try {
          saveUserConfig({ ...clientConfig, logs: nextLogs });
        } catch (err) {
          send(res, 200, JSON.stringify({ ok: false, error: `配置写入失败：${err?.message || err}` }));
          return;
        }
        clientConfig.logs = nextLogs;
        pruneOldLogs(store.home, clientConfig.logs.retentionDays);
        logEvent(store.home, 'info', 'update', `日志保留周期已设为 ${clientConfig.logs.retentionDays} 天`);
        send(res, 200, JSON.stringify({ ok: true, retentionDays: clientConfig.logs.retentionDays }));
        return;
      }

      // GET /api/backups — 宿主配置 *.aimux-bak-* 时间线（只读扫描）。
      if (req.method === 'GET' && url.pathname === '/api/backups') {
        send(res, 200, JSON.stringify({ ok: true, backups: listHostBackups({ home: store.home, projectDir: process.cwd(), db }) }));
        return;
      }

      // POST /api/backups/restore {id} — 按扫描 ID 恢复备份（恢复前自动再备份当前文件）。
      if (req.method === 'POST' && url.pathname === '/api/backups/restore') {
        const body = await readBody(req);
        const r = restoreHostBackup(body.id, { home: store.home, projectDir: process.cwd(), db });
        send(res, 200, JSON.stringify(r));
        return;
      }

      // GET /api/safe-mode — 查询是否存在可恢复的安全模式快照。
      if (req.method === 'GET' && url.pathname === '/api/safe-mode') {
        send(res, 200, JSON.stringify(getSafeModeSnapshot(store.home)));
        return;
      }

      // POST /api/safe-mode — 一键停用全部已启用的宿主接入（保留安装记录，可随时逐条启用）。
      if (req.method === 'POST' && url.pathname === '/api/safe-mode') {
        const r = await enableSafeMode({ registry, db, home: store.home, projectDir: process.cwd() });
        send(res, 200, JSON.stringify(r));
        return;
      }

      // POST /api/safe-mode/restore — 恢复到进入安全模式前的启用状态。
      if (req.method === 'POST' && url.pathname === '/api/safe-mode/restore') {
        const r = await restoreSafeMode({ registry, db, home: store.home, projectDir: process.cwd() });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // MCP library actions (POST, loopback-only).
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'mcp') {
        const body = await readBody(req);
        const action = parts[2];
        const mcp = await import('../mcp.js');
        const base = { home: store.home, name: body.name, host: body.host, scope: body.scope || 'user', projectDir: process.cwd() };
        let r = null;
        if (action === 'add') {
          r = mcp.saveMcp(store.home, body.url
            ? { name: body.name, url: body.url, ...(body.headers ? { headers: body.headers } : {}), ...(body.note ? { note: body.note } : {}) }
            : { name: body.name, command: body.command, args: body.args, ...(body.env ? { env: body.env } : {}), ...(body.note ? { note: body.note } : {}) });
        }
        else if (action === 'deploy') r = mcp.deployMcp(base);
        else if (action === 'undeploy') r = mcp.undeployMcp(base);
        else if (action === 'adopt') r = mcp.adoptMcp(base);
        else if (action === 'remove') r = mcp.removeMcp(store.home, body.name);
        else if (action === 'probe') {
          const def = mcp.listMcpLibrary(store.home).find((d) => d.name === body.name);
          r = def ? await mcp.probeMcp(def) : { ok: false, error: `库中没有: ${body.name}` };
        }
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown mcp action' }));
        return;
      }

      // Scaffolding: create skeleton plugin/skill/prompt in the library.
      // The -preview kinds are dry-runs through the same generators, so the
      // wizard's live preview always matches what actually gets written.
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'create') {
        const body = await readBody(req);
        const scaffold = await import('../scaffold.js');
        const kind = parts[2];
        let r = null;
        if (kind === 'plugin-preview') {
          const g = scaffold.generatePlugin(pluginGenInput(body));
          r = g.ok ? { ok: true, pluginJson: `${JSON.stringify(g.manifest, null, 2)}\n`, mainJs: g.main } : g;
        } else if (kind === 'skill-preview') {
          const g = scaffold.generateSkill(skillGenInput(body));
          r = g.ok ? { ok: true, content: g.content } : g;
        } else if (kind === 'plugin') {
          r = scaffold.createPlugin(store.home, pluginGenInput(body));
          if (r?.ok) registry.refresh(); // make the new skeleton visible without a restart
        }
        // 零代码打包（声明式插件）：预览与创建共用 buildBundlePlan，所见即所得
        else if (kind === 'bundle-preview') {
          const g = scaffold.buildBundlePlan(store.home, body);
          r = g.ok ? { ok: true, pluginJson: `${JSON.stringify(g.manifest, null, 2)}\n` } : g;
        } else if (kind === 'bundle') {
          r = scaffold.bundleDeclarativePlugin(store.home, body);
          if (r?.ok) registry.refresh();
        }
        else if (kind === 'skill') r = scaffold.createSkill(store.home, skillGenInput(body));
        // 上传现成 SKILL.md：内容原样写入（frontmatter 的 name 为准，缺则补）
        else if (kind === 'skill-raw') r = scaffold.createSkillFromContent(store.home, { name: body.name, description: body.description, content: body.content });
        else if (kind === 'prompt') r = scaffold.createPrompt(store.home, { name: body.name, kind: body.kind, description: body.description || '' });
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown create action' }));
        return;
      }

      // Prompt library actions (POST, loopback-only).
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'prompts') {
        const body = await readBody(req);
        const action = parts[2];
        const prompts = await import('../prompts.js');
        const requestedDir = typeof body.projectDir === 'string' && body.projectDir.trim() ? body.projectDir.trim() : process.cwd();
        const base = { home: store.home, name: body.name, host: body.host, scope: body.scope || 'user', projectDir: requestedDir };
        let r = null;
        if (action === 'add') r = prompts.savePrompt(store.home, { name: body.name, kind: body.kind, description: body.description, body: body.body });
        else if (action === 'deploy') r = prompts.deployPrompt(base);
        else if (action === 'undeploy') r = prompts.undeployPrompt(base);
        else if (action === 'remove') r = prompts.removePrompt(store.home, body.name);
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown prompts action' }));
        return;
      }

      // Skill library actions (POST, loopback-only).
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'skills') {
        const body = await readBody(req);
        const action = parts[2];
        const base = { home: store.home, db, registry };
        let r = null;
        if (action === 'add-discovered') r = addDiscoveredSkill({ home: store.home, registry, name: body.name });
        else if (action === 'import-local') r = importLocalSkill({ home: store.home, dir: body.dir });
        else if (action === 'import-zip') r = importSkillZip({ home: store.home, buf: Buffer.from(String(body.b64 || ''), 'base64') });
        else if (action === 'import-git') r = importSkillGit({ home: store.home, url: body.url });
        else if (action === 'install') r = installSkill({ ...base, name: body.name, host: body.host });
        else if (action === 'uninstall') r = uninstallSkill({ ...base, name: body.name, host: body.host });
        else if (action === 'remove') r = removeLibrarySkill({ ...base, name: body.name });
        else if (action === 'save-content') {
          const scaffold = await import('../scaffold.js');
          r = scaffold.saveSkillContent(store.home, body.name, body.content);
        }
        // Inverse of the skill wizard: parse SKILL.md back into form fields,
        // and report whether a form save would be byte-identical (pure).
        else if (action === 'parse-form') {
          const scaffold = await import('../scaffold.js');
          const cur = scaffold.readSkillContent(store.home, body.name);
          if (!cur.ok) r = cur;
          else {
            const form = scaffold.parseSkillForm(cur.content);
            const g = scaffold.generateSkill({ name: body.name, ...form });
            r = { ok: true, form, pure: !!(g.ok && g.content === cur.content) };
          }
        }
        // Form-mode save: regenerate SKILL.md from the wizard fields (same
        // generator as create/preview), with backup.
        else if (action === 'save-form') {
          const scaffold = await import('../scaffold.js');
          const g = scaffold.generateSkill(skillGenInput(body));
          if (!g.ok) r = g;
          else r = scaffold.saveSkillContent(store.home, g.name, g.content);
        }
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown skill action' }));
        return;
      }

      // Project skills（by 项目技能）：真身 <proj>/.aimux/skills ⇄ 各端项目级目录。
      // GET  /api/pskills/list?project=<dir>
      // POST /api/pskills/<save|remove|deploy|pull|promote|bring>  {project, ...}
      if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'pskills' && parts[2] === 'list') {
        const psk = await import('../projectSkills.js');
        const project = path.resolve(String(url.searchParams.get('project') || process.cwd()));
        touchPskProject(store.home, project);
        send(res, 200, JSON.stringify({ ok: true, ...psk.statusProjectSkills(project) }));
        return;
      }
      // GET /api/pskills/projects — 手动/历史用过的项目清单（memory-sync 之外）；
      // 忽略清单与死目录（exists=false 由前端滤）在此统一处理
      if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'pskills' && parts[2] === 'projects') {
        const ignored = readIgnores(store.home);
        const projects = readPskProjects(store.home)
          .filter((dir) => !ignored.has(canonKey(dir)))
          .map((dir) => ({ dir, name: projectLabel(dir), exists: fs.existsSync(dir) }));
        send(res, 200, JSON.stringify({ ok: true, projects }));
        return;
      }
      // POST /api/pskills/ignore {dir} — 从所有清单移除：写忽略清单 + 删手动记录
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'pskills' && parts[2] === 'ignore') {
        const body = await readBody(req);
        const dir = String(body.dir || '').trim();
        if (!dir) { send(res, 400, JSON.stringify({ ok: false, error: '缺少 dir' })); return; }
        addIgnore(store.home, dir);
        removePskProject(store.home, dir);
        logEvent(store.home, 'info', 'dashboard', `项目清单移除：${dir}`);
        send(res, 200, JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'pskills') {
        const body = await readBody(req);
        const psk = await import('../projectSkills.js');
        const action = parts[2];
        const project = path.resolve(String(body.project || process.cwd()));
        touchPskProject(store.home, project);
        let r = null;
        if (action === 'save') r = psk.saveProjectSkill(project, body.name, body.content);
        else if (action === 'remove') r = psk.removeProjectSkill(project, body.name);
        else if (action === 'deploy') r = psk.deployProjectSkills(project, { host: body.host || null });
        else if (action === 'pull') r = psk.pullProjectSkill(project, body.host, body.name);
        else if (action === 'promote') r = psk.promoteProjectSkill(store.home, project, body.name);
        else if (action === 'bring') r = psk.bringLibrarySkill(store.home, project, body.name);
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown pskills action' }));
        return;
      }

      // POST /api/acp/register  {agent, name?, client?}    — 登记/刷新桥条目（写前备份）
      // POST /api/acp/update    {name, client?}            — 按当前 aimux/node 路径重写条目
      // POST /api/acp/unregister{name?, client?}           — 移除指定条目；name 缺省移除全部桥条目
      // 三者都只动「args 含 acp-bridge」的条目，用户手写条目绝不碰；client 取
      // ACP_CLIENTS 里的已实现客户端（默认 zed）；settings 字段仅供测试指向
      // 临时文件，页面不传（默认真实客户端配置）。
      if (req.method === 'POST' && url.pathname === '/api/acp/register') {
        const body = await readBody(req);
        const client = ACP_CLIENTS[String(body.client || 'zed').toLowerCase()];
        if (!client) { send(res, 400, JSON.stringify({ ok: false, error: `未实现的客户端：${body.client}` })); return; }
        const file = body.settings ? path.resolve(String(body.settings)) : client.settingsPath();
        const r = registerZedBridge({ file, agent: body.agent, name: body.name });
        if (r.ok && r.status !== 'same') logEvent(store.home, 'info', 'acp', `登记桥条目：${r.name}（${r.status}）`, { file, client: client.id });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/acp/update') {
        const body = await readBody(req);
        const client = ACP_CLIENTS[String(body.client || 'zed').toLowerCase()];
        if (!client) { send(res, 400, JSON.stringify({ ok: false, error: `未实现的客户端：${body.client}` })); return; }
        const file = body.settings ? path.resolve(String(body.settings)) : client.settingsPath();
        const r = updateZedBridge({ file, name: body.name });
        if (r.ok && r.status !== 'same') logEvent(store.home, 'info', 'acp', `更新桥条目：${r.name}`, { file, client: client.id });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/acp/unregister') {
        const body = await readBody(req);
        const client = ACP_CLIENTS[String(body.client || 'zed').toLowerCase()];
        if (!client) { send(res, 400, JSON.stringify({ ok: false, error: `未实现的客户端：${body.client}` })); return; }
        const file = body.settings ? path.resolve(String(body.settings)) : client.settingsPath();
        const r = removeZedBridge({ file, name: body.name != null ? String(body.name) : null });
        if (r.ok) logEvent(store.home, 'info', 'acp', `移除桥条目：${r.removed.join('、')}`, { file, client: client.id });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/acp/onboard  {client, agent, name?, plugins: []} — 一键接入：
      // 登记（客户端→桥，写前备份）+ 把勾选插件装到 acp 宿主（中间件进链）。
      // 登记失败即整体失败（不装插件）；插件逐个报结果（无 acp 中间件的跳过）。
      // settings 字段仅供测试指向临时文件，页面不传（默认真实客户端配置）。
      if (req.method === 'POST' && url.pathname === '/api/acp/onboard') {
        const body = await readBody(req);
        const client = ACP_CLIENTS[String(body.client || 'zed').toLowerCase()];
        if (!client) { send(res, 400, JSON.stringify({ ok: false, error: `未实现的客户端：${body.client}` })); return; }
        const agent = String(body.agent || '').trim();
        if (!agent) { send(res, 400, JSON.stringify({ ok: false, error: '缺少 agent 命令' })); return; }
        const file = body.settings ? path.resolve(String(body.settings)) : client.settingsPath();
        const reg = registerZedBridge({ file, agent, name: body.name });
        if (!reg.ok) { send(res, 400, JSON.stringify({ ok: false, stage: 'register', error: reg.error })); return; }
        if (reg.status !== 'same') logEvent(store.home, 'info', 'acp', `登记桥条目：${reg.name}（${reg.status}，一键接入）`, { file, client: client.id });
        const installs = [];
        const ids = Array.isArray(body.plugins) ? body.plugins.map(String).slice(0, 20) : [];
        for (const id of ids) {
          const plugin = await registry.load(id).catch(() => null);
          if (!plugin) { installs.push({ id, ok: false, error: 'unknown plugin' }); continue; }
          if (!plugin.acp || typeof plugin.acp !== 'object') {
            installs.push({ id, ok: false, error: '插件无 acp 中间件' });
            continue;
          }
          const r = await installPlugin(registry, db, id, {
            home: store.home, host: 'acp', level: 'auto', scope: 'user',
            pluginConfig: pluginConfig(clientConfig, plugin.defaults, id),
            registerPath: false,
          });
          installs.push({ id, ok: r.ok, error: r.error || '' });
          if (r.ok) logEvent(store.home, 'info', 'acp', `一键接入：${id} → acp 宿主`, { client: client.id });
        }
        send(res, 200, JSON.stringify({ ok: true, register: { name: reg.name, status: reg.status }, installs }));
        return;
      }

      // POST /api/foreign/remove  {id}
      if (req.method === 'POST' && url.pathname === '/api/foreign/remove') {
        const body = await readBody(req);
        const item = scanForeign({ db, home: store.home }).find((i) => i.id === body.id);
        if (!item) { send(res, 404, JSON.stringify({ ok: false, error: 'item not found (re-scan)' })); return; }
        const r = removeForeign(item);
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/foreign/adopt  {id} — take a third-party hook under management
      if (req.method === 'POST' && url.pathname === '/api/foreign/adopt') {
        const body = await readBody(req);
        const item = scanForeign({ db, home: store.home }).find((i) => i.id === body.id);
        if (!item) { send(res, 404, JSON.stringify({ ok: false, error: 'item not found (re-scan)' })); return; }
        const r = adoptForeign({ db, item });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // POST /api/foreign/unadopt  {id} — drop the adopted-* record ONLY;
      // the third-party hook in the host's config stays untouched.
      if (req.method === 'POST' && url.pathname === '/api/foreign/unadopt') {
        const body = await readBody(req);
        const r = unadoptForeign({ db, id: body.id });
        if (r.ok) logEvent(store.home, 'info', 'foreign', `unadopt ${r.id}（保留宿主原配置）`);
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // GET /api/profile/export[?name=<saved>] — full or named profile JSON as a download
      if (req.method === 'GET' && url.pathname === '/api/profile/export') {
        const { exportProfile, readNamedProfile } = await import('../profile.js');
        const profileName = url.searchParams.get('name');
        if (profileName) {
          const named = readNamedProfile(store.home, profileName);
          if (!named.ok) {
            send(res, 404, JSON.stringify(named));
            return;
          }
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-disposition': `attachment; filename="aimux-profile-${encodeURIComponent(named.name)}.json"`,
            'cache-control': 'no-store',
          });
          res.end(JSON.stringify(named.data, null, 2));
          return;
        }
        const data = exportProfile({ home: store.home, clientConfig, db, version: CLIENT_VERSION });
        const day = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="aimux-profile-${day}.json"`,
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(data, null, 2));
        return;
      }

      // POST /api/profile/import  {profile, apply, dryRun} — restore libraries/repos
      // (and replay plugin installs only when apply is true; dryRun only previews diff)
      if (req.method === 'POST' && url.pathname === '/api/profile/import') {
        const body = await readBody(req);
        const { importProfile, previewProfile } = await import('../profile.js');
        const r = body.dryRun === true
          ? previewProfile({ home: store.home, db, registry, data: body.profile, currentVersion: CLIENT_VERSION })
          : await importProfile({
            home: store.home, db, registry, data: body.profile,
            apply: body.apply === true, registerPath: body.registerPath === true, installPluginFn: installPlugin,
          });
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // Named profiles（装机档案）: list / save / preview / apply / delete
      if (req.method === 'GET' && url.pathname === '/api/profiles') {
        const { listNamedProfiles } = await import('../profile.js');
        send(res, 200, JSON.stringify({ ok: true, profiles: listNamedProfiles(store.home) }));
        return;
      }
      if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'profiles') {
        const body = await readBody(req);
        const action = parts[2];
        const prof = await import('../profile.js');
        let r = null;
        if (action === 'save') {
          r = prof.saveNamedProfile({ home: store.home, name: body.name, clientConfig, db, version: CLIENT_VERSION });
        } else if (action === 'preview') {
          const got = prof.readNamedProfile(store.home, body.name);
          r = got.ok
            ? prof.previewProfile({ home: store.home, db, registry, data: got.data, currentVersion: CLIENT_VERSION })
            : got;
        } else if (action === 'apply') {
          const got = prof.readNamedProfile(store.home, body.name);
          r = got.ok
            ? await prof.importProfile({ home: store.home, db, registry, data: got.data, apply: true, registerPath: body.registerPath === true, installPluginFn: installPlugin })
            : got;
        } else if (action === 'delete') {
          r = prof.deleteNamedProfile(store.home, body.name);
        }
        if (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); return; }
        send(res, 404, JSON.stringify({ ok: false, error: 'unknown profiles action' }));
        return;
      }

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        pollSelfUpdate(clientConfig);
        pollRepoRefresh(store.home, clientConfig, registry, db);
      }
      if (serveStaticApp(req, res)) return;

      if (url.pathname === '/help') {
        // When the Vue SPA is built, hand off to the in-app help center so the
        // manual matches the active theme and navigation. Browsers preserve the
        // original URL fragment across fragment-less redirects (/#/help#acp).
        if (fs.existsSync(path.join(DEFAULT_DIST_DIR, 'index.html'))) {
          res.writeHead(302, { location: '/#/help', 'cache-control': 'no-store' });
          res.end();
          return;
        }
        send(res, 200, renderHelpPage(), 'text/html; charset=utf-8');
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/overview') {
        send(res, 200, JSON.stringify(await buildDashboardOverview({ registry, db, store })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/logs') {
        send(res, 200, JSON.stringify(buildDashboardLogs(store, {
          level: url.searchParams.get('level') || '',
          src: url.searchParams.get('src') || '',
          q: url.searchParams.get('q') || '',
          limit: url.searchParams.get('limit') || 200,
          retentionDays: clientConfig.logs?.retentionDays,
        })));
        return;
      }

      // POST /api/logs/export — write the filtered log window to $AIMUX_HOME/exports.
      if (req.method === 'POST' && url.pathname === '/api/logs/export') {
        const body = await readBody(req);
        const r = exportDashboardLogs(store.home, body);
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        return;
      }

      // GET /api/logs/export/download?file=aimux-logs-... — real attachment download.
      if (req.method === 'GET' && url.pathname === '/api/logs/export/download') {
        const found = resolveLogExport(store.home, url.searchParams.get('file'));
        if (!found) { send(res, 404, JSON.stringify({ ok: false, error: '导出文件不存在或文件名非法' })); return; }
        res.writeHead(200, {
          'content-type': found.filename.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
          'content-disposition': `attachment; filename="${found.filename}"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        fs.createReadStream(found.file).pipe(res);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/foreign') {
        send(res, 200, JSON.stringify(buildForeignInventory({ db, store })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/resources') {
        send(res, 200, JSON.stringify(buildResourceLibrary({ store, registry })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/matrix') {
        send(res, 200, JSON.stringify({
          ok: true,
          ...(await buildMatrix({ registry, db, clientConfig, home: store.home })),
        }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/settings') {
        send(res, 200, JSON.stringify(buildDashboardSettings({
          store, clientConfig, port: server.address()?.port || wantPort,
          projectDir: process.cwd(), registry, db, selfUpdate,
        })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/acp') {
        send(res, 200, JSON.stringify({
          ok: true,
          ...(await buildAcpData({ registry, db })),
        }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/project-skills/projects') {
        send(res, 200, JSON.stringify(await buildProjectSkillProjects({ store, projectDir: process.cwd() })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/project-skills') {
        send(res, 200, JSON.stringify(buildProjectSkillStatus({ project: url.searchParams.get('project') || '' })));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard/catalog') {
        send(res, 200, JSON.stringify(buildPluginCatalog({ store, registry, db, clientConfig })));
        return;
      }

      if (url.pathname === '/api/plugins') {
        send(res, 200, JSON.stringify({ plugins: registry.list(), installed: db.list() }));
        return;
      }

      // GET /api/journal?period=today|week|month|all&project=<cwd> — 项目工作日志
      // （跨插件聚合：会话/切换/澄清/权限判定，纯读侧，见 dashboard/journal.js）
      if (req.method === 'GET' && url.pathname === '/api/journal') {
        const data = await buildJournal({
          store,
          period: url.searchParams.get('period') || 'today',
          project: url.searchParams.get('project') || '',
        });
        send(res, 200, JSON.stringify(data));
        return;
      }

      // /api/cache/<plugin>/<file>
      if (parts[0] === 'api' && parts[1] === 'cache' && parts.length === 4) {
        const rel = `${parts[2]}/${parts[3]}`;
        const file = store.cachePathResolve(rel);
        if (!file) { send(res, 403, '{}'); return; }
        try {
          send(res, 200, fs.readFileSync(file, 'utf8'), 'text/plain; charset=utf-8');
        } catch {
          send(res, 404, JSON.stringify({ error: 'not found' }));
        }
        return;
      }

      // /p/<pluginId> and /api/p/<pluginId>/<route>
      if (parts[0] === 'p' && parts.length === 2) {
        const plugin = await registry.load(parts[1]).catch(() => null);
        if (!plugin?.page) { send(res, 404, 'plugin has no page', 'text/plain; charset=utf-8'); return; }
        const config = pluginConfig(clientConfig, plugin.defaults, parts[1]);
        const html = await plugin.page.html({ store, config, clientConfig });
        send(res, 200, html, 'text/html; charset=utf-8');
        return;
      }
      if (parts[0] === 'api' && parts[1] === 'p' && parts.length >= 4) {
        const pluginId = parts[2];
        const route = parts.slice(3).join('/');
        const plugin = await registry.load(pluginId).catch(() => null);
        if (!plugin?.api) { send(res, 404, JSON.stringify({ error: 'plugin has no api' })); return; }
        const config = pluginConfig(clientConfig, plugin.defaults, pluginId);
        const body = req.method === 'POST' ? await readBody(req) : undefined;
        const out = await plugin.api(route, { query: url.searchParams, body, store, config, clientConfig });
        send(res, out.status || 200, out.body ?? '{}', out.type || 'application/json; charset=utf-8');
        return;
      }

      send(res, 404, JSON.stringify({ error: 'not found' }));
    } catch (err) {
      logEvent(store?.home, 'error', 'dashboard', `${req.method} ${req.url} failed: ${String(err?.message || err)}`);
      send(res, 500, JSON.stringify({ error: String(err?.message || err) }));
    }
  });

  return new Promise((resolve, reject) => {
    const listen = (p) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && p !== 0) listen(0);
        else reject(err);
      });
      server.listen(p, host, () => {
        const url = `http://${host}:${server.address().port}`;
        if (open && clientConfig.dashboard?.openOnStart !== false) openBrowser(url);
        resolve({ server, url });
      });
    };
    listen(wantPort);
  });
}
