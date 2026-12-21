export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
export type PluginState = 'available' | 'installed' | 'disabled' | 'repair';

export interface InstallRecord {
  host: string;
  scope: string;
  enabled: boolean;
  version: string | null;
  configChoice?: Record<string, boolean>;
}

export interface PluginInstallOption {
  key: string;
  label: string;
  description?: string;
  hosts?: string[];
  default?: boolean;
}

export interface PluginSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  source: string;
  capabilities: string[];
  installOptions: PluginInstallOption[];
  hasPage: boolean;
  state: PluginState;
  records: InstallRecord[];
}

export interface HostSummary {
  id: string;
  label: string;
  level: number;
  running: boolean;
  virtual: boolean;
  notDetected: boolean;
  activation: string;
}

export interface AttentionItem {
  kind: string;
  tone: 'warning' | 'danger';
  title: string;
  detail: string;
  pluginId?: string;
  host?: string;
  scope?: string;
}

export interface LogRow {
  ts: string;
  level: string;
  src: string;
  msg: string;
  extra?: Record<string, unknown>;
}

export interface InsightDay {
  day: string;
  label: string;
  weekday: string;
  savedTokens: number;
  hookCalls: number;
  hookP95Ms: number;
  permissionBlocks: number;
  permissionAsks: number;
  sessions: number;
}

export interface OverviewInsights {
  windowDays: number;
  hasActivity: boolean;
  totals: {
    savedTokens: number;
    hookCalls: number;
    hookP95Ms: number;
    permissionBlocks: number;
    permissionAsks: number;
    sessions: number;
    activeDays: number;
  };
  days: InsightDay[];
}

export interface OverviewResponse {
  ok: true;
  meta: { version: string; generatedAt: string; projectDir: string };
  market?: { officialUnconfigured: boolean };
  sync?: { builtinRecords: number; builtinPlugins: number };
  counts: {
    plugins: number;
    installedPlugins: number;
    installedRecords: number;
    skills: number;
    mcp: number;
    prompts: number;
    repositories: number;
  };
  plugins: PluginSummary[];
  hosts: HostSummary[];
  attention: AttentionItem[];
  insights?: OverviewInsights;
  recentLogs: LogRow[];
}

export interface LogsResponse {
  ok: true;
  generatedAt: string;
  retentionDays?: number;
  total?: number;
  truncated?: boolean;
  logs: LogRow[];
}

export interface LogExportResponse {
  ok: boolean;
  error?: string;
  file?: string;
  dir?: string;
  filename?: string;
  count?: number;
  format?: 'jsonl' | 'csv';
}

export interface HostBackupItem {
  id: string;
  file: string;
  backupName: string;
  host: string;
  createdAt: string;
  size: number;
  exists: boolean;
}

export interface PreviewEffect {
  type: string;
  desc: string;
}

export interface PreviewDiffLine {
  kind: 'ctx' | 'add' | 'del';
  text: string;
}

export interface PreviewFileDiff {
  action: 'create' | 'modify' | 'unchanged' | 'write' | 'info' | 'error';
  file?: string;
  desc?: string;
  error?: string;
  added?: number;
  removed?: number;
  lines: PreviewDiffLine[];
}

export interface PreviewResult {
  ok: boolean;
  hostId?: string;
  level?: number;
  blocked?: string | null;
  effects?: PreviewEffect[];
  diffs?: PreviewFileDiff[];
  error?: string;
}

export interface BatchInstallPair {
  pluginId: string;
  pluginName: string;
  host: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  notes?: string[];
  note?: string;
  reinstalled?: boolean;
  cleaned?: number;
  [key: string]: unknown;
}

export interface BuiltinSyncResult {
  ok: boolean;
  error?: string;
  total?: number;
  synced?: number;
  records?: number;
  remaining?: number;
  notes?: string[];
  results?: Array<{ id: string; ok: boolean; error?: string; version?: string }>;
}

export interface InstallOptions {
  level?: string;
  scope?: 'user' | 'project';
  projectDir?: string;
  configOverrides?: Record<string, boolean>;
  registerPath?: boolean;
}

export interface RepoSummary {
  url: string;
  official?: boolean;
  name: string | null;
  pluginCount: number;
  fetchedAt: string | null;
  error: string | null;
  unconfigured?: boolean;
}

export interface RepoPluginItem {
  id: string;
  name: string;
  description: string;
  version: string;
  localVersion: string | null;
  bundled?: boolean;
  installed: boolean;
  repo: string;
  repoName: string;
  official: boolean;
  author: string;
  homepage: string;
  minClient: string | null;
  notes: string[];
  state: 'available' | 'downloaded' | 'update' | 'blocked';
  blockedReason: string;
}

export interface PluginCatalogResponse {
  ok: true;
  generatedAt: string;
  clientVersion: string;
  channel: string;
  repos: RepoSummary[];
  repoPlugins: RepoPluginItem[];
  archives: Record<string, string>;
  skills: Array<{ name: string; title: string }>;
  prompts: Array<{ name: string; kind: 'rule' | 'command'; description: string }>;
}

export interface PluginSourceResult {
  ok: boolean;
  content: string;
  readonly: boolean;
  error?: string;
}

export interface SkillFormFields {
  title: string;
  description: string;
  when: string;
  steps: string;
  notes: string;
  example: string;
}

export interface PluginFormFields {
  name: string;
  description: string;
  template: 'blank' | 'hook' | 'command' | 'page';
  hookEvent: string;
  hookMatcher: string;
  hookTimeout: string;
  hookCursor: boolean;
  hookRecord: boolean;
  cmdName: string;
  cmdGreeting: string;
}

export interface PluginParseResult {
  ok: boolean;
  form: PluginFormFields;
  pure: boolean;
  readonly: boolean;
  error?: string;
}

export interface JournalEvent {
  ts: string;
  type: string;
  tone: string;
  project: string;
  label: string;
  host: string;
  title: string;
  detail: string;
}

export interface JournalProject {
  key: string;
  label: string;
  sessions: number;
  minutes: number;
  activeNow: number;
  savedTokens: number;
  polish: { injected: number; skipped: number };
  gate: { allow: number; reject: number; ask: number };
}

export interface JournalResponse {
  period: string;
  project: string;
  projects: JournalProject[];
  kpis: {
    sessions: number;
    minutes: number;
    activeNow: number;
    savedTokens: number;
    polishInjected: number;
    gate: { allow: number; reject: number; ask: number };
  };
  days: Array<{ day: string; events: JournalEvent[] }>;
}

export interface ForeignItem {
  id: string;
  kind: string;
  name: string;
  detail: string;
  location: string;
  owned: boolean;
  removable: boolean;
  adoptable: boolean;
}

export interface ForeignResponse {
  ok: true;
  generatedAt: string;
  items: ForeignItem[];
}

export type SkillOrigin = 'builtin' | 'plugin' | 'custom';

export interface SkillItem {
  name: string;
  title: string;
  description: string;
  dir: string;
  hosts: Record<string, boolean>;
  content: string;
  origin?: SkillOrigin;
  sourcePlugin?: string;
}

export interface DiscoveredSkill {
  name: string;
  title: string;
  description: string;
  source: string;
  dir: string;
  origin?: 'builtin' | 'plugin';
  sourcePlugin?: string;
}

export interface McpDefinition {
  name: string;
  type?: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  note?: string;
}

export interface McpInventoryItem {
  name: string;
  host: string;
  scope: string;
  def: Record<string, unknown>;
  file: string;
  managed: boolean;
  inLibrary: boolean;
}

export interface PromptPlacement {
  host: string;
  scope: string;
  projectDir?: string;
}

export interface PromptItem {
  name: string;
  kind: 'rule' | 'command';
  description: string;
  body: string;
  placements: PromptPlacement[];
}

export interface PromptTarget {
  host: string;
  scope: string;
  label: string;
  type: string;
}

export interface ResourcesResponse {
  ok: true;
  generatedAt: string;
  projectDir: string;
  skills: {
    hosts: string[];
    library: SkillItem[];
    discover: DiscoveredSkill[];
  };
  mcp: {
    hosts: string[];
    library: McpDefinition[];
    inventory: McpInventoryItem[];
  };
  prompts: {
    library: PromptItem[];
    targets: Record<'rule' | 'command', PromptTarget[]>;
  };
}

export interface MatrixEffect {
  type: string;
  desc: string;
}

export interface MatrixCell {
  types: string[];
  effects?: MatrixEffect[];
  autoOff: boolean;
  state: 'enabled' | 'disabled' | 'none';
  na: boolean;
  naReason?: string;
  version?: string | null;
  scope?: string | null;
  updatedAt?: string | null;
}

export interface MatrixResponse {
  ok: true;
  hosts: string[];
  rows: Array<{
    id: string;
    name: string;
    cells: Record<string, MatrixCell>;
  }>;
}

export interface NamedProfile {
  name: string;
  savedAt: string | null;
  counts: { plugins: number; skills: number; prompts: number; mcp: number; repos: number } | null;
}

export interface SettingsResponse {
  ok: true;
  generatedAt: string;
  meta: {
    version: string;
    port: number;
    home: string;
    configFile: string;
    projectDir: string;
  };
  dashboard: {
    enabled: boolean;
    host: string;
    configuredPort: number;
    openOnStart: boolean;
  };
  updates: {
    installMethod?: 'desktop' | 'npm' | 'source';
    registryUrl: string;
    channel: string;
    officialRepo: string;
    pluginsAutoUpdate: string[];
    latest: string | null;
    notes: string[];
    canRun: boolean;
    command: string;
  };
  plugins: Array<{ id: string; name: string; source?: string }>;
  profiles: NamedProfile[];
  logs?: { retentionDays: number };
  safety?: { enabledRecords: number; disabledRecords: number };
  releaseNotes?: string[];
}

export interface DesktopUpdateCheckResponse {
  ok: boolean;
  configured: boolean;
  currentVersion: string;
  latest?: string | null;
  hasUpdate: boolean;
  notes?: string[];
  manifestUrl?: string;
  installerKind?: 'nsis' | 'msi' | null;
  installerUrl?: string | null;
  installerSha256?: string | null;
  installerSize?: number | null;
  nsisUrl?: string | null;
  msiUrl?: string | null;
  msiSha256?: string | null;
  msiSize?: number | null;
  downloadable?: boolean;
  error?: string;
}

export interface DesktopUpdateDownloadResponse {
  ok: boolean;
  file?: string;
  version?: string;
  size?: number;
  installerKind?: 'nsis' | 'msi';
  error?: string;
}

export interface ProfileImportResult {
  ok: boolean;
  error?: string;
  skills: number;
  prompts: number;
  mcp: number;
  repos: number;
  pluginsInstalled: string[];
  pluginsPending: Array<{ id: string; host: string; scope: string; reason: string }>;
  warnings?: string[];
}

export interface ProfileDiffItem {
  name?: string;
  kind?: string;
  kindChanged?: string;
  url?: string;
  id?: string;
  host?: string;
  scope?: string;
  action: 'create' | 'overwrite' | 'unchanged' | 'install' | 'missing-in-registry' | 'skipped' | 'invalid';
}

export interface ProfilePreviewResult {
  ok: boolean;
  error?: string;
  warnings?: string[];
  summary?: {
    skills: { create: number; overwrite: number; unchanged: number };
    prompts: { create: number; overwrite: number; unchanged: number };
    mcp: { create: number; overwrite: number; unchanged: number };
    repos: { create: number; overwrite: number; unchanged: number };
    plugins: { install: number; unchanged: number; blocked: number };
  };
  changes?: {
    skills: ProfileDiffItem[];
    prompts: ProfileDiffItem[];
    mcp: ProfileDiffItem[];
    repos: ProfileDiffItem[];
    plugins: ProfileDiffItem[];
  };
}

export interface AcpChainItem {
  id: string;
  name: string;
  version: string;
  points: string[];
  installed: { enabled: boolean; scope: string } | null;
}

export interface AcpBridgeEntry {
  name: string;
  agent: string;
  agentArgv: string[];
  current: boolean;
}

export interface AcpClient {
  id: string;
  label: string;
  note: string;
  settingsPath: string;
  installed: boolean;
  error: string;
  entries: AcpBridgeEntry[];
}

export interface AcpAgent {
  id: string;
  label: string;
  command: string;
  bin: string;
  verified: string;
  note: string;
  unsupported?: boolean;
  available: boolean;
}

export interface AcpResponse {
  ok: true;
  chain: AcpChainItem[];
  incapable: string[];
  clients: AcpClient[];
  agents: AcpAgent[];
}

export interface AcpOnboardResult {
  ok: boolean;
  error?: string;
  stage?: string;
  register?: { name: string; status: string };
  installs?: Array<{ id: string; ok: boolean; error?: string }>;
}

export type ProjectSkillState = 'synced' | 'drift' | 'none' | 'foreign';

export interface ProjectSkillProject {
  dir: string;
  label: string;
  sources: string[];
  isChild: boolean;
}

export interface ProjectSkillProjectsResponse {
  ok: true;
  current: string;
  projects: ProjectSkillProject[];
}

export interface ProjectSkillTarget {
  host: string;
  label: string;
  verified: boolean;
}

export interface ProjectSkillItem {
  name: string;
  title: string;
  description: string;
  content: string;
  targets: Record<string, ProjectSkillState>;
}

export interface ProjectSkillHostOnly {
  host: string;
  label: string;
  name: string;
  description: string;
}

export interface ProjectSkillStatusResponse {
  ok: true;
  project: string;
  targets: ProjectSkillTarget[];
  skills: ProjectSkillItem[];
  hostOnly: ProjectSkillHostOnly[];
}
