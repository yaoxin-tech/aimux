import { getJson, postJson } from './client';
import type {
  ActionResult,
  AcpOnboardResult,
  AcpResponse,
  BuiltinSyncResult,
  DesktopUpdateCheckResponse,
  DesktopUpdateDownloadResponse,
  ForeignResponse,
  HostBackupItem,
  InstallOptions,
  InstallRecord,
  JournalResponse,
  LogExportResponse,
  LogsResponse,
  OverviewResponse,
  PluginCatalogResponse,
  PluginFormFields,
  PluginParseResult,
  PluginSourceResult,
  PreviewResult,
  MatrixResponse,
  ProfileImportResult,
  ProfilePreviewResult,
  ProjectSkillProjectsResponse,
  ProjectSkillStatusResponse,
  ResourcesResponse,
  SettingsResponse,
  SkillFormFields,
} from './types';

export const dashboardApi = {
  overview: () => getJson<OverviewResponse>('/api/dashboard/overview'),
  logs: (level = '', limit = 200, filters: { src?: string; q?: string } = {}) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (level) query.set('level', level);
    if (filters.src) query.set('src', filters.src);
    if (filters.q) query.set('q', filters.q);
    return getJson<LogsResponse>(`/api/dashboard/logs?${query}`);
  },
  exportLogs: (params: { format: 'jsonl' | 'csv'; level?: string; src?: string; q?: string; range?: string; limit?: number }) => (
    postJson<LogExportResponse>('/api/logs/export', { ...params })
  ),
  previewInstall: (pluginId: string, host: string, options: InstallOptions = {}) => postJson<PreviewResult>('/api/plugins/preview', {
    pluginId,
    host,
    level: options.level || 'auto',
    scope: options.scope || 'user',
    ...(options.projectDir ? { projectDir: options.projectDir } : {}),
    configOverrides: options.configOverrides || {},
  }),
  install: (pluginId: string, host: string, options: InstallOptions = {}) => postJson<ActionResult>(`/api/plugins/${encodeURIComponent(pluginId)}/install`, {
    host,
    level: options.level || 'auto',
    scope: options.scope || 'user',
    ...(options.projectDir ? { projectDir: options.projectDir } : {}),
    configOverrides: options.configOverrides || {},
    registerPath: options.registerPath === true,
  }),
  pluginAction: (pluginId: string, action: 'enable' | 'disable' | 'upgrade' | 'uninstall', record: Pick<InstallRecord, 'host' | 'scope'>) => (
    postJson<ActionResult>(`/api/plugins/${encodeURIComponent(pluginId)}/${action}`, {
      host: record.host,
      scope: record.scope,
    })
  ),
  syncBuiltins: () => postJson<BuiltinSyncResult>('/api/plugins/sync-builtins', {}),
  journal: (period = 'today', project = '') => {
    const query = new URLSearchParams({ period });
    if (project) query.set('project', project);
    return getJson<JournalResponse>(`/api/journal?${query}`);
  },
  foreign: () => getJson<ForeignResponse>('/api/dashboard/foreign'),
  adoptForeign: (id: string) => postJson<ActionResult>('/api/foreign/adopt', { id }),
  removeForeign: (id: string) => postJson<ActionResult>('/api/foreign/remove', { id }),
  resources: () => getJson<ResourcesResponse>('/api/dashboard/resources'),
  matrix: () => getJson<MatrixResponse>('/api/dashboard/matrix'),
  resourceAction: (group: 'skills' | 'mcp' | 'prompts', action: string, body: Record<string, unknown>) => (
    postJson<ActionResult>(`/api/${group}/${action}`, body)
  ),
  settings: () => getJson<SettingsResponse>('/api/dashboard/settings'),
  saveAutoUpdate: (pluginsAutoUpdate: string[]) => postJson<ActionResult>('/api/config/updates', { pluginsAutoUpdate }),
  saveLogRetention: (retentionDays: number) => postJson<ActionResult>('/api/config/logs', { retentionDays }),
  backups: () => getJson<{ ok: true; backups: HostBackupItem[] }>('/api/backups'),
  restoreBackup: (id: string) => postJson<ActionResult>('/api/backups/restore', { id }),
  enableSafeMode: () => postJson<ActionResult & { disabled?: number; total?: number }>('/api/safe-mode', {}),
  safeModeStatus: () => getJson<{ ok: true; active: boolean; savedAt?: string; count: number }>('/api/safe-mode'),
  restoreSafeMode: () => postJson<ActionResult & { restored?: number; total?: number }>('/api/safe-mode/restore', {}),
  selfUpdate: () => postJson<ActionResult>('/api/self-update'),
  desktopUpdateCheck: (refresh = false) => (
    getJson<DesktopUpdateCheckResponse>(`/api/desktop/update-check${refresh ? '?refresh=1' : ''}`)
  ),
  desktopUpdateDownload: () => postJson<DesktopUpdateDownloadResponse>('/api/desktop/update-download', {}),
  unadoptForeign: (id: string) => postJson<ActionResult & { id?: string; removed?: number }>('/api/foreign/unadopt', { id }),
  saveProfile: (name: string) => postJson<ActionResult>('/api/profiles/save', { name }),
  applyProfile: (name: string, registerPath = false) => postJson<ProfileImportResult>('/api/profiles/apply', { name, registerPath }),
  deleteProfile: (name: string) => postJson<ActionResult>('/api/profiles/delete', { name }),
  importProfile: (profile: unknown, apply: boolean, registerPath = false) => (
    postJson<ProfileImportResult>('/api/profile/import', { profile, apply, registerPath })
  ),
  previewProfileImport: (profile: unknown) => (
    postJson<ProfilePreviewResult>('/api/profile/import', { profile, dryRun: true })
  ),
  previewNamedProfile: (name: string) => (
    postJson<ProfilePreviewResult>('/api/profiles/preview', { name })
  ),
  acp: () => getJson<AcpResponse>('/api/dashboard/acp'),
  acpAction: (action: 'register' | 'update' | 'unregister', body: Record<string, unknown>) => (
    postJson<ActionResult>(`/api/acp/${action}`, body)
  ),
  acpOnboard: (body: Record<string, unknown>) => postJson<AcpOnboardResult>('/api/acp/onboard', body),
  projectSkillProjects: () => getJson<ProjectSkillProjectsResponse>('/api/dashboard/project-skills/projects'),
  projectSkills: (project: string) => getJson<ProjectSkillStatusResponse>(`/api/dashboard/project-skills?project=${encodeURIComponent(project)}`),
  projectSkillAction: (action: 'save' | 'remove' | 'deploy' | 'pull' | 'promote' | 'bring' | 'ignore', body: Record<string, unknown>) => (
    postJson<ActionResult>(`/api/pskills/${action}`, body)
  ),
  catalog: () => getJson<PluginCatalogResponse>('/api/dashboard/catalog'),
  repoAction: (action: 'add' | 'set-official' | 'refresh' | 'remove' | 'fetch' | 'update', body: Record<string, unknown>) => (
    postJson<ActionResult>('/api/repo/' + action, body)
  ),
  pluginRollback: (pluginId: string) => postJson<ActionResult>(`/api/plugins/${encodeURIComponent(pluginId)}/rollback`),
  pluginImport: (path: string) => postJson<ActionResult>('/api/plugins/import', { path }),
  pluginImportZip: (b64: string) => postJson<ActionResult>('/api/plugins/import-zip', { b64 }),
  pluginImportFiles: (files: Array<{ path: string; b64: string }>) => postJson<ActionResult>('/api/plugins/import-files', { files }),
  pluginRemove: (id: string) => postJson<ActionResult>('/api/plugins/remove', { id }),
  pluginReadContent: (id: string) => postJson<PluginSourceResult>('/api/plugins/read-content', { id }),
  pluginSaveContent: (id: string, content: string) => postJson<ActionResult>('/api/plugins/save-content', { id, content }),
  pluginParseForm: (id: string) => postJson<PluginParseResult>('/api/plugins/parse-form', { id }),
  pluginSaveForm: (id: string, fields: PluginFormFields) => postJson<ActionResult>('/api/plugins/save-form', { id, ...fields }),
  createAction: (kind: 'plugin-preview' | 'plugin' | 'skill-preview' | 'skill' | 'skill-raw' | 'prompt' | 'bundle-preview' | 'bundle', body: Record<string, unknown>) => (
    postJson<ActionResult>('/api/create/' + kind, body)
  ),
  skillParseForm: (name: string) => postJson<ActionResult & { form?: SkillFormFields; pure?: boolean }>('/api/skills/parse-form', { name }),
};
