import fs from 'node:fs';
import path from 'node:path';
import { listAllHosts, activationNote } from '../hosts/detect.js';
import { doctorAll, listOutdatedBuiltinRecords } from '../installer.js';
import { normalizeRetentionDays, readLogs } from '../log.js';
import { listLibrary } from '../skills.js';
import { listMcpLibrary } from '../mcp.js';
import { listPrompts } from '../prompts.js';
import { listRepos } from '../repos.js';
import { CLIENT_VERSION } from '../lib/selfUpdate.js';
import { buildOverviewInsights } from './insights.js';

function logSummary(rows) {
  return rows.map((row) => ({
    ts: row.ts,
    level: row.level,
    src: row.src,
    msg: row.msg,
    ...(row.extra && typeof row.extra === 'object' ? { extra: row.extra } : {}),
  }));
}

/**
 * Read-only application model for the Vue dashboard. It deliberately does not
 * start any service, schedule polling, or touch host configuration: plugin
 * execution remains owned by the installed host adapters and CLI.
 */
export async function buildDashboardOverview({ registry, db, store }) {
  const catalog = registry.list();
  const installed = db.list();
  const doctor = doctorAll(db, { home: store.home, registry });
  const logs = readLogs(store.home, { tail: 80 });
  const insights = await buildOverviewInsights({ store });
  const brokenIds = new Set(doctor.map((row) => row.id));
  const dayAgo = Date.now() - 86400000;
  const recentErrors = logs.filter((row) => row.level === 'error' && Date.parse(row.ts) >= dayAgo);
  const staleBuiltins = listOutdatedBuiltinRecords(registry, db);
  const repos = listRepos(store.home);
  const officialUnconfigured = repos.some((r) => r.official && r.unconfigured)
    && !repos.some((r) => !r.unconfigured && r.pluginCount > 0);

  const plugins = catalog.map((plugin) => {
    const records = installed.filter((row) => row.id === plugin.id);
    const enabledRecords = records.filter((row) => row.enabled !== false);
    const state = brokenIds.has(plugin.id)
      ? 'repair'
      : records.length === 0
        ? 'available'
        : enabledRecords.length === 0
          ? 'disabled'
          : 'installed';
    return {
      id: plugin.id,
      name: plugin.name || plugin.id,
      description: plugin.description || '',
      version: plugin.version || '',
      source: plugin.source || 'builtin',
      capabilities: plugin.capabilities || [],
      installOptions: Array.isArray(plugin.installOptions) ? plugin.installOptions : [],
      hasPage: (plugin.capabilities || []).includes('dashboard-page'),
      state,
      records: records.map((row) => ({
        host: row.host,
        scope: row.scope,
        enabled: row.enabled !== false,
        version: row.version || null,
        configChoice: row.configChoice && typeof row.configChoice === 'object' ? { ...row.configChoice } : undefined,
      })),
    };
  });

  const autoOffAttention = [];
  for (const p of plugins) {
    const autoOpts = p.installOptions.filter((o) => /Auto$/.test(o.key || ''));
    if (!autoOpts.length) continue;
    for (const rec of installed.filter((r) => r.id === p.id && r.enabled !== false)) {
      const offLabels = autoOpts
        .filter((o) => !o.hosts || o.hosts.includes(rec.host))
        .filter((o) => !(rec.configChoice ? rec.configChoice[o.key] : Boolean(o.default)))
        .map((o) => o.label || o.key);
      if (offLabels.length) {
        autoOffAttention.push({
          kind: 'auto-off',
          tone: 'warning',
          pluginId: p.id,
          host: rec.host,
          scope: rec.scope,
          title: `${p.id} 在 ${rec.host}/${rec.scope} 的自动接入项已关闭`,
          detail: `未启用：${offLabels.slice(0, 3).join('、')}——可开启自动项并预览重装`,
        });
      }
    }
  }

  const attention = [
    ...doctor.map((row) => ({
      kind: 'repair',
      tone: 'warning',
      pluginId: row.id,
      host: row.host,
      scope: row.scope,
      title: `${row.id} 在 ${row.host}/${row.scope} 的安装需要修复`,
      detail: `缺失 ${row.missing.length} 项效果：${row.missing.slice(0, 2).join('、')}`,
    })),
    ...autoOffAttention,
    ...(recentErrors.length ? [{
      kind: 'errors',
      tone: 'danger',
      title: `最近 24 小时有 ${recentErrors.length} 条错误日志`,
      detail: recentErrors[recentErrors.length - 1]?.msg || '请查看运行日志',
    }] : []),
  ];

  return {
    ok: true,
    meta: {
      version: CLIENT_VERSION,
      generatedAt: new Date().toISOString(),
      projectDir: process.cwd(),
    },
    market: { officialUnconfigured },
    sync: {
      builtinRecords: staleBuiltins.length,
      builtinPlugins: new Set(staleBuiltins.map((r) => r.id)).size,
    },
    counts: {
      plugins: plugins.length,
      installedPlugins: new Set(installed.map((row) => row.id)).size,
      installedRecords: installed.length,
      skills: listLibrary(store.home).length,
      mcp: listMcpLibrary(store.home).length,
      prompts: listPrompts(store.home).length,
      repositories: repos.length,
    },
    plugins,
    hosts: listAllHosts().map((host) => ({
      id: host.host,
      label: host.label || host.host,
      level: host.level,
      running: Boolean(host.running),
      virtual: Boolean(host.virtual),
      notDetected: Boolean(host.notDetected),
      activation: activationNote(host.host),
    })),
    attention,
    insights,
    recentLogs: logSummary(logs.slice(-8).reverse()),
  };
}

export function buildDashboardLogs(store, { level = '', src = '', q = '', limit = 200, retentionDays = 7 } = {}) {
  const safeLevel = ['info', 'warn', 'error', 'debug'].includes(level) ? level : null;
  const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 5000);
  const source = String(src || '').trim();
  const kw = String(q || '').trim().toLowerCase();
  // Fetch a wider window when source/keyword facets are active so filtering
  // spans beyond just the last N unfiltered rows.
  const fetchTail = source || kw ? Math.min(safeLimit * 5, 20000) : safeLimit;
  const filtered = logSummary(readLogs(store.home, { tail: fetchTail, level: safeLevel })).filter((row) => {
    if (source && row.src !== source) return false;
    if (kw && !`${row.msg} ${row.src} ${row.level}`.toLowerCase().includes(kw)) return false;
    return true;
  });
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    retentionDays: normalizeRetentionDays(retentionDays),
    total: filtered.length,
    truncated: filtered.length > safeLimit,
    // readLogs returns oldest-first; return newest-first so the UI shows the
    // latest `safeLimit` matching entries at the top.
    logs: filtered.slice(-safeLimit).reverse(),
  };
}

const LOG_EXPORT_RANGES = { all: 0, '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000 };
const EXPORT_FILE_RE = /^aimux-logs-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.(jsonl|csv)$/;

function csvCell(value) {
  let text = value === undefined || value === null ? '' : String(value);
  // Guard spreadsheet formula injection when opened in Excel/WPS.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Export the exact filtered window shown on the logs page to
 * `$AIMUX_HOME/exports/`. Writing a real file on disk works in both the
 * browser (streamed back via `/api/logs/export/download`) and the Tauri
 * WebView (where synthetic blob `<a download>` clicks are dropped).
 */
export function exportDashboardLogs(home, { format = 'jsonl', level = '', src = '', q = '', range = 'all', limit = 1000, now = new Date() } = {}) {
  const safeFormat = format === 'csv' ? 'csv' : 'jsonl';
  const safeLevel = ['info', 'warn', 'error', 'debug'].includes(level) ? level : '';
  const safeRange = Object.prototype.hasOwnProperty.call(LOG_EXPORT_RANGES, range) ? range : 'all';
  const safeLimit = Math.min(Math.max(Number(limit) || 5000, 1), 50000);
  const cutoff = LOG_EXPORT_RANGES[safeRange] ? now.getTime() - LOG_EXPORT_RANGES[safeRange] : 0;
  const kw = String(q || '').trim().toLowerCase();
  const source = String(src || '').trim();

  const list = logSummary(readLogs(home, { tail: Math.max(safeLimit, 50000), level: safeLevel || null })).filter((row) => {
    if (source && row.src !== source) return false;
    if (cutoff && Date.parse(row.ts) < cutoff) return false;
    if (kw && !`${row.msg} ${row.src} ${row.level}`.toLowerCase().includes(kw)) return false;
    return true;
  });
  if (!list.length) return { ok: false, error: '当前筛选条件下没有可导出的日志' };

  const content = safeFormat === 'jsonl'
    ? `${list.map((row) => JSON.stringify(row)).join('\n')}\n`
    : `\uFEFF${[
      ['ts', 'level', 'src', 'msg', 'extra'].map(csvCell).join(','),
      ...list.map((row) => [row.ts, row.level, row.src, row.msg, row.extra ? JSON.stringify(row.extra) : ''].map(csvCell).join(',')),
    ].join('\r\n')}\r\n`;

  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `aimux-logs-${stamp}.${safeFormat}`;
  const dir = path.join(home, 'exports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, filename);
  fs.writeFileSync(file, content, 'utf8');
  return { ok: true, file, dir, filename, count: list.length, format: safeFormat };
}

/** Resolve a previously exported log file for HTTP attachment download. */
export function resolveLogExport(home, filename) {
  const name = path.basename(String(filename || ''));
  if (!EXPORT_FILE_RE.test(name)) return null;
  const file = path.join(home, 'exports', name);
  return fs.existsSync(file) ? { file, filename: name } : null;
}
