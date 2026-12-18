export interface NavItem {
  to: string;
  label: string;
  caption: string;
  icon: string;
  /** G+<key> shortcut */
  key: string;
  aliases: string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Single source of truth for sidebar, command palette, quick launcher and G+key shortcuts. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: '工作台',
    items: [
      { to: '/', label: '总览', caption: '健康与待办', icon: 'overview', key: 'd', aliases: ['overview', 'home', 'gl', 'zonglan'] },
      { to: '/journal', label: '工作日志', caption: '项目时间线', icon: 'journal', key: 'j', aliases: ['journal', 'timeline', 'gzrz', 'gongzuorizhi'] },
    ],
  },
  {
    label: '插件与接入',
    items: [
      { to: '/plugins', label: '插件市场', caption: '插件库、仓库市场与安装', icon: 'plugins', key: 'p', aliases: ['plugins', 'market', 'repo', 'cjsz', 'chajian'] },
      { to: '/installed', label: '已安装', caption: '逐宿主管理', icon: 'installed', key: 'i', aliases: ['installed', 'manage', 'yaz', 'yianzhuang'] },
      { to: '/matrix', label: '接入矩阵', caption: '插件 × 宿主', icon: 'matrix', key: 'm', aliases: ['matrix', 'hosts-matrix', 'jz', 'jierujuzhen'] },
      { to: '/hosts', label: '宿主接入', caption: '检测与接管', icon: 'hosts', key: 'h', aliases: ['hosts', 'host', 'claude', 'codex', 'szjr', 'suzhu'] },
      { to: '/acp', label: 'ACP 桥', caption: '编辑器中间件链', icon: 'acp', key: 'a', aliases: ['acp', 'bridge', 'acpq'] },
    ],
  },
  {
    label: '资源库',
    items: [
      { to: '/skills', label: 'Skills', caption: '技能库与逐端部署', icon: 'skills', key: 's', aliases: ['skills', 'skill', 'jn', 'jineng'] },
      { to: '/mcp', label: 'MCP', caption: '服务器库与探测', icon: 'mcp', key: 'c', aliases: ['mcp', 'server'] },
      { to: '/prompts', label: '提示词', caption: '规则与斜杠命令', icon: 'prompts', key: 't', aliases: ['prompts', 'prompt', 'rules', 'tsc', 'tishici'] },
    ],
  },
  {
    label: '系统',
    items: [
      { to: '/logs', label: '运行日志', caption: '触发与诊断', icon: 'logs', key: 'l', aliases: ['logs', 'log', 'rz', 'yunxingrizhi', 'error'] },
      { to: '/maintenance', label: '更新与维护', caption: '更新、备份与安全模式', icon: 'shield', key: 'u', aliases: ['maintenance', 'update', 'backup', 'gx', 'gengxin', 'weihu', 'beifen'] },
      { to: '/profiles', label: '档案迁移', caption: '装机快照与导入导出', icon: 'copy', key: 'f', aliases: ['profiles', 'profile', 'snapshot', 'da', 'dangan', 'qianyi'] },
      { to: '/help', label: '帮助手册', caption: '使用指南与命令参考', icon: 'book', key: 'b', aliases: ['help', 'docs', 'manual', 'faq', 'bz', 'bangzhu', 'shouce'] },
      { to: '/settings', label: '设置', caption: '外观、桌面与偏好', icon: 'settings', key: ',', aliases: ['settings', 'prefs', 'preferences', 'sz', 'shezhi'] },
    ],
  },
];

export const FLAT_NAV_ITEMS: Array<NavItem & { group: string }> = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({ ...item, group: group.label })),
);

export const G_TARGETS: Record<string, string> = Object.fromEntries(
  FLAT_NAV_ITEMS.map((item) => [item.key, item.to]),
);

export const G_SHORTCUT_SUMMARY = FLAT_NAV_ITEMS.map((item) => `${item.key.toUpperCase()} ${item.label}`).join(' / ');

const ROUTE_PRELOADERS: Record<string, () => Promise<unknown>> = {
  '/': () => import('@/pages/OverviewPage.vue'),
  '/journal': () => import('@/pages/JournalPage.vue'),
  '/plugins': () => import('@/pages/PluginsPage.vue'),
  '/installed': () => import('@/pages/InstalledPage.vue'),
  '/matrix': () => import('@/pages/MatrixPage.vue'),
  '/acp': () => import('@/pages/AcpPage.vue'),
  '/skills': () => import('@/pages/SkillsPage.vue'),
  '/mcp': () => import('@/pages/McpPage.vue'),
  '/prompts': () => import('@/pages/PromptsPage.vue'),
  '/hosts': () => import('@/pages/HostsPage.vue'),
  '/logs': () => import('@/pages/LogsPage.vue'),
  '/maintenance': () => import('@/pages/MaintenancePage.vue'),
  '/profiles': () => import('@/pages/ProfilesPage.vue'),
  '/help': () => import('@/pages/HelpPage.vue'),
  '/settings': () => import('@/pages/SettingsPage.vue'),
};

const prefetchedRoutes = new Set<string>();

export function prefetchRoute(to: string) {
  if (prefetchedRoutes.has(to)) return;
  const loader = ROUTE_PRELOADERS[to];
  if (!loader) return;
  prefetchedRoutes.add(to);
  void loader().catch(() => prefetchedRoutes.delete(to));
}

export function matchNavItem(path: string, pluginName?: string): { group: string; label: string; to: string; icon: string } {
  if (path.startsWith('/plugin/')) {
    return { group: '插件与接入', label: pluginName ? `插件数据 · ${pluginName}` : '插件数据页', to: '/plugins', icon: 'plugins' };
  }
  const match = FLAT_NAV_ITEMS.find((item) => (item.to === '/' ? path === '/' : path.startsWith(item.to)));
  if (match) return { group: match.group, label: match.label, to: match.to, icon: match.icon };
  return { group: '工作台', label: '总览', to: '/', icon: 'overview' };
}
