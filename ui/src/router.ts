import { createRouter, createWebHashHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'overview', component: () => import('@/pages/OverviewPage.vue') },
    { path: '/journal', name: 'journal', component: () => import('@/pages/JournalPage.vue') },
    { path: '/plugins', name: 'plugins', component: () => import('@/pages/PluginsPage.vue') },
    { path: '/plugin/:id', name: 'plugin-page', component: () => import('@/pages/PluginPageView.vue') },
    { path: '/installed', name: 'installed', component: () => import('@/pages/InstalledPage.vue') },
    { path: '/matrix', name: 'matrix', component: () => import('@/pages/MatrixPage.vue') },
    { path: '/acp', name: 'acp', component: () => import('@/pages/AcpPage.vue') },
    { path: '/skills', name: 'skills', component: () => import('@/pages/SkillsPage.vue') },
    { path: '/mcp', name: 'mcp', component: () => import('@/pages/McpPage.vue') },
    { path: '/prompts', name: 'prompts', component: () => import('@/pages/PromptsPage.vue') },
    { path: '/hosts', name: 'hosts', component: () => import('@/pages/HostsPage.vue') },
    { path: '/logs', name: 'logs', component: () => import('@/pages/LogsPage.vue') },
    { path: '/maintenance', name: 'maintenance', component: () => import('@/pages/MaintenancePage.vue') },
    { path: '/profiles', name: 'profiles', component: () => import('@/pages/ProfilesPage.vue') },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/pages/SettingsPage.vue'),
      beforeEnter: (to) => (to.query.focus === 'update' ? { path: '/maintenance', query: { focus: 'update' } } : true),
    },
    { path: '/launcher', name: 'launcher', component: () => import('@/pages/LauncherPage.vue') },
    { path: '/help', name: 'help', component: () => import('@/pages/HelpPage.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
