import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import InstalledPage from './InstalledPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    install: vi.fn(),
    previewInstall: vi.fn(),
    pluginAction: vi.fn(),
    syncBuiltins: vi.fn(),
  },
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-18T00:00:00.000Z', projectDir: 'D:\\proj' },
  sync: { builtinRecords: 1, builtinPlugins: 1 },
  counts: { plugins: 2, installedPlugins: 2, installedRecords: 2, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [
    {
      id: 'flow-runner', name: 'Flow Runner', description: 'flow', version: '0.6.0', source: 'builtin',
      capabilities: ['dashboard-page'], installOptions: [], hasPage: true, state: 'installed',
      records: [{ host: 'zcode', scope: 'user', enabled: true, version: '0.5.0' }],
    },
    {
      id: 'my-plugin', name: 'My Plugin', description: 'user', version: '1.2.0', source: 'user',
      capabilities: [], installOptions: [], hasPage: false, state: 'installed',
      records: [{ host: 'cursor', scope: 'user', enabled: false, version: '1.1.0' }],
    },
  ],
  hosts: [],
  attention: [],
  recentLogs: [],
};

async function mountPage(initialPath = '/installed') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push(initialPath);
  const wrapper = mount(InstalledPage, { global: { plugins: [router], stubs: { teleport: true } } });
  await flushPromises();
  return { wrapper, router };
}

describe('InstalledPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    sessionStorage.clear();
    useToast().clear();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.syncBuiltins).mockResolvedValue({ ok: true, total: 1, synced: 1, remaining: 0, notes: [] });
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({
      ok: true,
      effects: [{ type: 'hook', desc: '重放 Hook' }],
      diffs: [{ action: 'modify', file: 'D:\\cfg\\host.json', added: 2, removed: 1, lines: [{ kind: 'add', text: '"v": "0.6.0"' }] }],
    });
    vi.mocked(dashboardApi.pluginAction).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true, reinstalled: true });
  });

  it('renders a polished data-page button and upgrade hint', async () => {
    const { wrapper, router } = await mountPage();

    expect(wrapper.text()).not.toContain('打开数据页 →');
    expect(wrapper.text()).toContain('flow-runner · 内置插件（随客户端升级）');
    expect(wrapper.text()).not.toContain('内置版本（随客户端）');
    expect(wrapper.text()).toContain('配置待同步');
    expect(wrapper.text()).toContain('同步配置');
    expect(wrapper.text()).toContain('可升级');

    const pageBtn = wrapper.find('button[aria-label="打开 Flow Runner 数据页"]');
    expect(pageBtn.exists()).toBe(true);
    expect(pageBtn.text().trim()).toBe('数据页');
    expect(pageBtn.findAll('svg').length).toBe(1);

    const syncBtn = wrapper.findAll('button').find((b) => b.text().includes('一键同步内置配置'));
    expect(syncBtn).toBeDefined();
    await syncBtn!.trigger('click');
    await flushPromises();
    expect(dashboardApi.syncBuiltins).toHaveBeenCalledTimes(1);
    expect(dashboardApi.overview).toHaveBeenCalledTimes(2);

    await pageBtn.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plugin/flow-runner');
  });

  it('filters by keyword and shows a 去安装 CTA when the host filter has no records', async () => {
    const { wrapper } = await mountPage();
    const search = wrapper.find('input[aria-label="搜索已安装插件"]');
    await search.setValue('flow');
    expect(wrapper.findAll('.plugin-card')).toHaveLength(1);
    expect(wrapper.text()).toContain('Flow Runner');
    expect(wrapper.text()).not.toContain('My Plugin');

    await search.setValue('missing-plugin');
    expect(wrapper.findAll('.plugin-card')).toHaveLength(0);
    expect(wrapper.text()).toContain('没有匹配的已安装插件');
    const emptyInstall = wrapper.findAll('button').find((b) => b.text() === '去安装');
    expect(emptyInstall).toBeDefined();
    await emptyInstall?.trigger('click');
    expect(wrapper.find('a[href="/plugins"]').exists()).toBe(false);
  });

  it('previews host config diffs before overwriting on upgrade/reapply', async () => {
    const { wrapper } = await mountPage();
    const syncRowBtn = wrapper.findAll('button').find((b) => b.text().trim() === '同步配置')!;
    await syncRowBtn.trigger('click');
    await flushPromises();

    expect(dashboardApi.previewInstall).toHaveBeenCalledWith('flow-runner', 'zcode', {
      scope: 'user',
      configOverrides: {},
    });
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('同步内置插件配置');
    expect(wrapper.text()).toContain('将按当前客户端内置版本重放 Z Code');
    expect(wrapper.find('.diff-preview').text()).toContain('host.json');

    await wrapper.findAll('button').find((b) => b.text() === '确认覆盖并应用')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('flow-runner', 'upgrade', expect.objectContaining({ host: 'zcode', scope: 'user' }));
  });

  it('restores saved install option overrides and disabled state when undoing an uninstall', async () => {
    sessionStorage.setItem('aimux:plugin-record-overrides', JSON.stringify({
      'my-plugin::cursor::user': { customHook: true, extraCmd: false },
    }));
    const { wrapper } = await mountPage();
    const card = wrapper.findAll('.plugin-card').find((c) => c.text().includes('My Plugin'))!;
    await card.find('button[aria-label*="更多操作"]').trigger('click');
    await wrapper.findAll('.overflow-menu button').find((b) => b.text().includes('卸载该宿主接入'))?.trigger('click');
    await wrapper.findAll('button').find((b) => b.text() === '确认卸载')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('my-plugin', 'uninstall', expect.objectContaining({ host: 'cursor' }));
    const undoToast = useToast().toasts.find((t) => t.title === '已卸载');
    expect(undoToast?.action?.label).toBe('撤销并重装');

    await undoToast?.action?.run();
    await flushPromises();
    expect(dashboardApi.install).toHaveBeenCalledWith('my-plugin', 'cursor', {
      scope: 'user',
      configOverrides: { customHook: true, extraCmd: false },
      registerPath: false,
    });
    // Record was disabled before uninstall -> stays disabled after undo reinstall.
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('my-plugin', 'disable', expect.objectContaining({ host: 'cursor' }));
  });

  it('runs batch disable and batch uninstall via tasks with multi-select', async () => {
    const { wrapper } = await mountPage();
    await wrapper.findAll('button').find((b) => b.text().includes('批量管理'))?.trigger('click');
    expect(wrapper.findAll('.record-row.batch-row')).toHaveLength(2);

    await wrapper.find('.select-all input[type="checkbox"]').setValue(true);
    expect(wrapper.text()).toContain('已选 2 条接入');

    await wrapper.findAll('button').find((b) => b.text().includes('批量禁用'))?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('flow-runner', 'disable', expect.objectContaining({ host: 'zcode' }));
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('my-plugin', 'disable', expect.objectContaining({ host: 'cursor' }));

    // Re-select both and run batch uninstall through the confirm dialog.
    await wrapper.find('.select-all input[type="checkbox"]').setValue(true);
    await wrapper.findAll('button').find((b) => b.text().includes('批量卸载'))?.trigger('click');
    expect(wrapper.text()).toContain('批量卸载宿主接入');
    await wrapper.findAll('button').find((b) => b.text() === '确认批量卸载')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('flow-runner', 'uninstall', expect.objectContaining({ host: 'zcode' }));
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('my-plugin', 'uninstall', expect.objectContaining({ host: 'cursor' }));
  });

  it('shows a back-to-hosts action only when navigated with ?from=hosts', async () => {
    const plain = await mountPage('/installed');
    expect(plain.wrapper.findAll('button').some((b) => b.text().includes('返回宿主接入'))).toBe(false);
    plain.wrapper.unmount();

    const { wrapper, router } = await mountPage('/installed?from=hosts');
    const backBtn = wrapper.findAll('button').find((b) => b.text().includes('返回宿主接入'));
    expect(backBtn).toBeDefined();
    await backBtn!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/hosts');
  });
});
