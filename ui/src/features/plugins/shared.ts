import type { InstallRecord, PluginInstallOption } from '@/api/types';

/** Common host hook events offered as dropdown suggestions (custom values still allowed). */
export const HOOK_EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'UserPromptSubmit',
  'SessionStart',
  'SessionEnd',
  'Stop',
  'SubagentStop',
  'Notification',
  'PreCompact',
] as const;

const CAPABILITY_LABELS: Record<string, string> = {
  'dashboard-page': '数据看板',
  compress: '输出压缩',
  wrapper: '命令包装',
  proxy: '本地代理',
  'flow-runner': '流程编排',
  hooks: '宿主 Hook',
  skills: '技能包',
  prompts: '提示词包',
};

export function capabilityLabel(cap: string): string {
  return CAPABILITY_LABELS[cap] || cap;
}

export function sourceLabel(source: string): string {
  if (source === 'builtin') return '内置插件（随客户端分发）';
  if (source === 'user') return '用户插件（本地注册目录）';
  return source || '未知来源';
}

export interface InstallRecordWithOverrides extends InstallRecord {
  /** Persisted per-record install option choices (when exposed by the backend). */
  configChoice?: Record<string, boolean>;
  configOverrides?: Record<string, boolean>;
}

const SNAPSHOT_KEY = 'aimux:plugin-record-overrides';

type SnapshotStore = Record<string, Record<string, boolean>>;

export function recordKey(pluginId: string, host: string, scope: string): string {
  return `${pluginId}::${host}::${scope}`;
}

function readSnapshots(): SnapshotStore {
  try {
    const raw = sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SnapshotStore;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSnapshots(store: SnapshotStore) {
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(store));
  } catch { /* private mode / quota */ }
}

/**
 * Snapshot of install option overrides for a host record. Prefers the record's
 * persisted `configChoice` when present, merged over this session's install cache
 * so undo/upgrade keep non-default options even before the API exposes them.
 */
export function getRecordOverrides(pluginId: string, record: InstallRecord): Record<string, boolean> {
  const rec = record as InstallRecordWithOverrides;
  const cached = readSnapshots()[recordKey(pluginId, record.host, record.scope)] || {};
  const fromApi = rec.configChoice || rec.configOverrides || {};
  return { ...cached, ...fromApi };
}

export function saveRecordOverrides(pluginId: string, host: string, scope: string, overrides: Record<string, boolean>) {
  const store = readSnapshots();
  store[recordKey(pluginId, host, scope)] = { ...overrides };
  writeSnapshots(store);
}

export function clearRecordOverrides(pluginId: string, host: string, scope: string) {
  const store = readSnapshots();
  delete store[recordKey(pluginId, host, scope)];
  writeSnapshots(store);
}

export function defaultOverridesForHost(options: PluginInstallOption[], host: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const option of options) {
    if (!option.hosts || option.hosts.includes(host)) out[option.key] = Boolean(option.default);
  }
  return out;
}
