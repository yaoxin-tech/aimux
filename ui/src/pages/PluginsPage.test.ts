import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import PluginsPage from './PluginsPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { OverviewResponse, PluginCatalogResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    catalog: vi.fn(),
    previewInstall: vi.fn(),
    install: vi.fn(),
    pluginRollback: vi.fn(),
    pluginRemove: vi.fn(),
    pluginParseForm: vi.fn(),
    pluginReadContent: vi.fn(),
    createAction: vi.fn(),
    repoAction: vi.fn(),
  },
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj\\aimux' },
  counts: { plugins: 2, installedPlugins: 1, installedRecords: 1, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [
    {
      id: 'builtin-guard', name: 'Builtin Guard', description: 'builtin', version: '1.0.0', source: 'builtin',
      capabilities: [], installOptions: [], hasPage: false, state: 'available', records: [],
    },
    {
      id: 'my-plugin', name: 'My Plugin', description: 'user plugin', version: '1.2.0', source: 'user',
      capabilities: ['dashboard-page'], installOptions: [{ key: 'zcodeAuto', label: '自动启用 ZCode', default: true }],
      hasPage: true, state: 'installed',
      records: [{ host: 'claude-code', scope: 'user', enabled: true, version: '1.2.0' }],
    },
  ],
  hosts: [],
  attention: [],
  recentLogs: [],
};

const catalog: PluginCatalogResponse = {
  ok: true,
  generatedAt: '2026-12-17T00:00:00.000Z',
  clientVersion: '0.6.0',
  channel: 'latest',
  repos: [],
  repoPlugins: [],
  archives: { 'my-plugin': '1.1.0' },
  skills: [],
  prompts: [],
};

async function mountPage(initialUrl = '/plugins', attachTo?: HTMLElement) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push(initialUrl);
  const wrapper = mount(PluginsPage, {
    attachTo,
    global: {
      plugins: [router],
      stubs: { teleport: true },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('PluginsPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    sessionStorage.clear();
    useToast().clear();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.catalog).mockResolvedValue(catalog);
    vi.mocked(dashboardApi.pluginRollback).mockResolvedValue({ ok: true, version: '1.1.0' });
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({ ok: true, effects: [] });
    vi.mocked(dashboardApi.createAction).mockImplementation(async (kind, body) => {
      if (kind === 'plugin-preview') return { ok: true, pluginJson: '{}', mainJs: '' };
      return { ok: true, id: body.id };
    });
  });

  it('shows data-page link, confirms rollback, and switches to 新建与导入 tab', async () => {
    const { wrapper, router } = await mountPage();

    const pageBtns = wrapper.findAll('button').filter((b) => b.text() === '数据页');
    expect(pageBtns).toHaveLength(1);
    expect(wrapper.find('a[href="/plugin/my-plugin"]').exists()).toBe(false);
    await pageBtns[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plugin/my-plugin');

    const rollbackCard = wrapper.findAll('.plugin-row').find((card) => card.text().includes('My Plugin'))!;
    await rollbackCard.find('button[aria-label="My Plugin 更多操作"]').trigger('click');
    const rollbackItem = wrapper.findAll('.overflow-menu button').find((b) => b.text().includes('回滚到 v1.1.0'));
    expect(rollbackItem).toBeDefined();
    await rollbackItem!.trigger('click');
    expect(wrapper.text()).toContain('回滚到归档版本');
    await wrapper.findAll('button').find((b) => b.text() === '确认回滚')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.pluginRollback).toHaveBeenCalledWith('my-plugin');
    expect(useToast().toasts.some((t) => t.title.includes('已回滚 my-plugin 到 v1.1.0'))).toBe(true);

    const tabs = wrapper.findAll('.tab-bar button');
    expect(tabs.map((t) => t.text().replace(/\d+/g, '').trim())).toEqual(['插件库', '仓库市场', '新建与导入']);
    await tabs[2].trigger('click');
    expect(wrapper.text()).toContain('导入现成插件');
    expect(wrapper.text()).toContain('零代码打包（声明式插件）');
  });

  it('expands plugin details into friendly fields with raw internals collapsed under 技术细节', async () => {
    const { wrapper } = await mountPage();
    const card = wrapper.findAll('.plugin-row').find((c) => c.text().includes('My Plugin'))!;
    await card.find('.plugin-summary').trigger('click');

    const grid = card.find('.detail-grid');
    expect(grid.text()).toContain('版本v1.2.0');
    expect(grid.text()).toContain('来源用户插件（本地注册目录）');
    expect(grid.text()).toContain('能力数据看板');
    expect(grid.text()).toContain('安装选项自动启用 ZCode');
    expect(grid.text()).toContain('宿主记录Claude Code（用户级）');

    const tech = card.find('details.tech-details');
    expect(tech.exists()).toBe(true);
    expect((tech.element as HTMLDetailsElement).open).toBe(false);
    expect(tech.find('summary').text()).toBe('技术细节');
    expect(tech.text()).toContain('my-plugin');
    expect(tech.text()).toContain('zcodeAuto=true');
  });

  it('honors ?tab=market and ?focus=add-repo to switch to market and focus the add-repo input', async () => {
    const first = await mountPage('/plugins?tab=market');
    expect(first.wrapper.find('.tab-bar button.active').text()).toContain('仓库市场');
    expect(first.wrapper.find('.add-repo').exists()).toBe(true);
    first.wrapper.unmount();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const second = await mountPage('/plugins?focus=add-repo', host);
    await flushPromises();
    expect(second.wrapper.find('.tab-bar button.active').text()).toContain('仓库市场');
    const urlInput = second.wrapper.find('.add-row input');
    expect(document.activeElement).toBe(urlInput.element);
    expect(second.wrapper.vm.$route.query.focus).toBeUndefined();
    second.wrapper.unmount();
    host.remove();
  });

  it('opens InstallDialog via 立即安装 right after creating a plugin in 新建与导入', async () => {
    const createdPlugin: import('@/api/types').PluginSummary = {
      id: 'brand-new', name: 'Brand New', description: '', version: '0.1.0', source: 'user',
      capabilities: [], installOptions: [], hasPage: false, state: 'available', records: [],
    };
    vi.mocked(dashboardApi.overview)
      .mockResolvedValueOnce(overview)
      .mockResolvedValue({ ...overview, plugins: [...overview.plugins, createdPlugin] });

    const { wrapper } = await mountPage();
    await wrapper.findAll('.tab-bar button')[2].trigger('click');
    await wrapper.find('input[placeholder="如 my-guard"]').setValue('brand-new');
    await wrapper.findAll('button').find((b) => b.text() === '创建代码插件')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.createAction).toHaveBeenCalledWith('plugin', expect.objectContaining({ id: 'brand-new' }));
    const banner = wrapper.find('.created-banner');
    expect(banner.exists()).toBe(true);
    await banner.findAll('button').find((b) => b.text().includes('立即安装'))?.trigger('click');
    await flushPromises();

    expect(wrapper.find('.tab-bar button.active').text()).toContain('插件库');
    expect(wrapper.text()).toContain('安装 Brand New');
    expect(wrapper.text()).toContain('1. 选择宿主与选项');
  });
});
