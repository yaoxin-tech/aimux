import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import App from './App.vue';
import { dashboardApi } from '@/api/dashboard';
import { reportConnectionSuccess } from '@/stores/connection';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(async () => ({ ok: true, hosts: [], plugins: [], counts: {}, attention: [], recentLogs: [] })),
    settings: vi.fn(async () => ({
      ok: true,
      generatedAt: '2026-12-18T00:00:00.000Z',
      meta: { version: '0.6.0', port: 4783, home: 'C:\\aimux', configFile: 'C:\\aimux\\config.json', projectDir: 'D:\\work' },
      dashboard: { enabled: true, host: '127.0.0.1', configuredPort: 4783, openOnStart: true },
      updates: { registryUrl: '', channel: 'latest', officialRepo: '', pluginsAutoUpdate: [], latest: null, notes: [], canRun: false, command: '' },
      plugins: [],
      profiles: [],
    })),
    logs: vi.fn(async () => ({ ok: true, rows: [], total: 0 })),
    desktopUpdateCheck: vi.fn(async () => ({ ok: true, configured: false, currentVersion: '0.6.0', hasUpdate: false })),
    syncBuiltins: vi.fn(async () => ({ ok: true, total: 1, synced: 1, remaining: 0, notes: [] })),
  },
}));

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  loadDesktopPrefs: vi.fn(async () => null),
  saveDesktopPrefs: vi.fn(),
  startAppModeHeartbeat: vi.fn(),
  controlDesktopWindow: vi.fn(),
  getDesktopInfo: vi.fn(async () => null),
  desktopInvoke: vi.fn(async () => null),
  restartDesktopDashboard: vi.fn(),
  quitDesktopApp: vi.fn(),
  readDesktopClipboard: vi.fn(async () => ''),
  hideDesktopLauncher: vi.fn(),
  toggleDesktopLauncher: vi.fn(),
}));

describe('App shell sidebar navigation', () => {
  beforeEach(() => {
    reportConnectionSuccess();
    localStorage.clear();
    localStorage.setItem('aimux-onboarded-v1', '1');
    localStorage.setItem('aimux-last-seen-version', '0.6.0');
    setActivePinia(createPinia());
  });

  it('renders sidebar items as buttons without href so no URL status bubble appears, and still routes on click', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'overview', component: { template: '<div>overview</div>' } },
        ...['/journal', '/plugins', '/installed', '/matrix', '/acp', '/hosts', '/skills', '/mcp', '/prompts', '/logs', '/maintenance', '/profiles', '/help', '/settings'].map((path) => ({
          path,
          component: { template: '<div>stub</div>' },
        })),
      ],
    });
    await router.push('/');
    const wrapper = mount(App, {
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    expect(wrapper.findAll('.main-nav a').length).toBe(0);
    const items = wrapper.findAll('button.nav-item');
    expect(items.length).toBeGreaterThan(5);
    expect(items[0].classes()).toContain('router-link-exact-active');
    expect(items[0].attributes('href')).toBeUndefined();

    const marketBtn = items.find((b) => b.text().includes('插件市场'));
    expect(marketBtn).toBeDefined();
    await marketBtn!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plugins');
    expect(marketBtn!.classes()).toContain('router-link-exact-active');

    wrapper.unmount();
  });

  it('offers one-click builtin config sync in the post-upgrade dialog and refreshes pages after syncing', async () => {
    localStorage.setItem('aimux-last-seen-version', '0.5.0');
    const refreshed = vi.fn();
    window.addEventListener('aimux:refresh', refreshed);
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ok: true,
      meta: { version: '0.6.0', generatedAt: '2026-12-18T00:00:00.000Z', projectDir: 'D:\\work' },
      sync: { builtinRecords: 2, builtinPlugins: 1 },
      hosts: [],
      plugins: [],
      counts: { plugins: 7, installedPlugins: 1, installedRecords: 2, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
      attention: [],
      recentLogs: [],
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'overview', component: { template: '<div>overview</div>' } },
        { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
      ],
    });
    await router.push('/');
    const wrapper = mount(App, {
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('已升级至 v0.6.0');
    expect(wrapper.text()).toContain('1 个内置插件（2 条宿主记录）配置待同步');
    expect(wrapper.text()).toContain('下次触发即运行新版');

    const syncBtn = wrapper.findAll('button').find((b) => b.text().includes('同步配置并开始使用'));
    expect(syncBtn).toBeDefined();
    await syncBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.syncBuiltins).toHaveBeenCalledTimes(1);
    expect(refreshed).toHaveBeenCalled();
    expect(wrapper.find('[role="dialog"][aria-label="已升级至 v0.6.0"]').exists()).toBe(false);

    window.removeEventListener('aimux:refresh', refreshed);
    wrapper.unmount();
  });

  it('keeps topbar and status bar fixed while scrolling only the right content pane', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'overview', component: { template: '<div style="height: 1600px">tall overview</div>' } },
        { path: '/plugins', component: { template: '<div>plugins</div>' } },
        { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
      ],
    });
    await router.push('/');
    const wrapper = mount(App, {
      attachTo: document.body,
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    const main = wrapper.find('main.content');
    expect(main.exists()).toBe(true);
    expect(main.find('.clipboard-banner').exists()).toBe(false);
    expect(wrapper.find('.workspace > .topbar').exists()).toBe(true);
    expect(wrapper.find('.workspace > .status-bar').exists()).toBe(true);

    const el = main.element as HTMLElement;
    el.scrollTop = 120;
    await main.trigger('scroll');
    expect(wrapper.find('.app-shell').classes()).toContain('is-scrolled');

    await wrapper.findAll('button.nav-item').find((b) => b.text().includes('插件市场'))!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plugins');
    expect(el.scrollTop).toBe(0);
    expect(wrapper.find('.app-shell').classes()).not.toContain('is-scrolled');

    wrapper.unmount();
  });
});
