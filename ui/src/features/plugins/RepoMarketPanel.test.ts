import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import RepoMarketPanel from './RepoMarketPanel.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { PluginCatalogResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    repoAction: vi.fn(),
  },
}));

const catalog: PluginCatalogResponse = {
  ok: true,
  generatedAt: '2026-12-17T00:00:00.000Z',
  clientVersion: '0.6.0',
  channel: 'latest',
  repos: [{ url: 'https://example.com/index.json', official: true, name: 'Official', pluginCount: 2, fetchedAt: '2026-12-17T00:00:00.000Z', error: null }],
  repoPlugins: [
    { id: 'remote-tool', name: 'Remote Tool', description: 'Remote desc', version: '1.1.0', localVersion: null, installed: false, repo: 'https://example.com/index.json', repoName: 'Official', official: true, author: '', homepage: '', minClient: null, notes: ['修复问题'], state: 'available', blockedReason: '' },
    { id: 'local-tool', name: 'Local Tool', description: 'Has update', version: '2.0.0', localVersion: '1.9.0', installed: true, repo: 'https://example.com/index.json', repoName: 'Official', official: true, author: '', homepage: '', minClient: null, notes: [], state: 'update', blockedReason: '' },
    { id: 'fresh-tool', name: 'Fresh Tool', description: 'Ready to install', version: '0.3.0', localVersion: '0.3.0', installed: false, repo: 'https://example.com/index.json', repoName: 'Official', official: true, author: '', homepage: '', minClient: null, notes: [], state: 'downloaded', blockedReason: '' },
  ],
  archives: {},
  skills: [],
  prompts: [],
};

describe('RepoMarketPanel', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    sessionStorage.clear();
    useToast().clear();
    vi.mocked(dashboardApi.repoAction).mockResolvedValue({ ok: true });
  });

  it('adds a repo and surfaces first-refresh failure notes', async () => {
    vi.mocked(dashboardApi.repoAction).mockResolvedValueOnce({ ok: true, refresh: { ok: false, error: '网络超时' } });
    const wrapper = mount(RepoMarketPanel, { props: { catalog }, global: { stubs: { teleport: true } } });
    await wrapper.find('.add-row input').setValue('https://example.com/index.json');
    await wrapper.findAll('button').find((b) => b.text() === '添加仓库')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.repoAction).toHaveBeenCalledWith('add', { url: 'https://example.com/index.json' });
    expect(useToast().toasts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tone: 'warning',
        title: '已添加仓库：https://example.com/index.json，但首次刷新失败',
        description: '网络超时',
      }),
    ]));
    expect(wrapper.emitted('refresh')).toBeTruthy();
  });

  it('fetches available plugins, updates outdated ones, and emits install intent with verb labels', async () => {
    const wrapper = mount(RepoMarketPanel, { props: { catalog }, global: { stubs: { teleport: true } } });

    const fetchCard = wrapper.findAll('.repo-plugin').find((c) => c.text().includes('Remote Tool'))!;
    await fetchCard.findAll('button').find((b) => b.text() === '获取')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.repoAction).toHaveBeenCalledWith('fetch', { id: 'remote-tool', repo: 'https://example.com/index.json' });

    const installToast = useToast().toasts.find((t) => t.title.includes('已获取到本地：remote-tool'));
    expect(installToast?.action?.label).toBe('立即安装');
    installToast?.action?.run();
    expect(wrapper.emitted('install')).toContainEqual(['remote-tool']);

    const updateCard = wrapper.findAll('.repo-plugin').find((c) => c.text().includes('Local Tool'))!;
    await updateCard.findAll('button').find((b) => b.text() === '更新')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.repoAction).toHaveBeenCalledWith('update', { id: 'local-tool' });

    await updateCard.findAll('button').find((b) => b.text() === '安装')?.trigger('click');
    const freshCard = wrapper.findAll('.repo-plugin').find((c) => c.text().includes('Fresh Tool'))!;
    await freshCard.findAll('button').find((b) => b.text() === '安装')?.trigger('click');
    expect(wrapper.emitted('install')).toEqual([['remote-tool'], ['local-tool'], ['fresh-tool']]);
  });

  it('keeps mirror settings collapsed and visually secondary to the primary add-repo card', async () => {
    const wrapper = mount(RepoMarketPanel, { props: { catalog } });
    const addCard = wrapper.find('.add-repo');
    const mirrorCard = wrapper.find('.mirror-settings');
    expect(addCard.exists()).toBe(true);
    expect(mirrorCard.exists()).toBe(true);
    expect(addCard.element.compareDocumentPosition(mirrorCard.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(wrapper.find('input[aria-label="镜像源地址"]').exists()).toBe(false);
    await wrapper.findAll('button').find((b) => b.text() === '设置镜像源…')?.trigger('click');
    const mirrorInput = wrapper.find('input[aria-label="镜像源地址"]');
    expect(mirrorInput.exists()).toBe(true);
    await mirrorInput.setValue('https://mirror.internal/index.json');
    await wrapper.findAll('button').find((b) => b.text() === '保存并刷新')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.repoAction).toHaveBeenCalledWith('set-official', { url: 'https://mirror.internal/index.json' });
    expect(wrapper.find('input[aria-label="镜像源地址"]').exists()).toBe(false);
  });

  it('filters repo plugins by keyword and shows a clearable empty state', async () => {
    const wrapper = mount(RepoMarketPanel, { props: { catalog } });
    const search = wrapper.find('input[aria-label="搜索仓库插件"]');
    await search.setValue('Has update');
    expect(wrapper.findAll('.repo-plugin')).toHaveLength(1);
    expect(wrapper.text()).toContain('Local Tool');
    expect(wrapper.text()).not.toContain('Remote Tool');

    await search.setValue('nonexistent-plugin');
    expect(wrapper.findAll('.repo-plugin')).toHaveLength(0);
    expect(wrapper.text()).toContain('没有匹配的仓库插件');
    await wrapper.findAll('button').find((b) => b.text() === '清空搜索')?.trigger('click');
    expect(wrapper.findAll('.repo-plugin')).toHaveLength(3);
  });

  it('isolates row-level pending state so fetching one plugin does not lock other rows', async () => {
    let releaseFetch!: (value: import('@/api/types').ActionResult | PromiseLike<import('@/api/types').ActionResult>) => void;
    vi.mocked(dashboardApi.repoAction).mockImplementation((action) => {
      if (action === 'fetch') return new Promise((resolve) => { releaseFetch = resolve; });
      return Promise.resolve({ ok: true });
    });
    const wrapper = mount(RepoMarketPanel, { props: { catalog } });
    const fetchCard = wrapper.findAll('.repo-plugin').find((c) => c.text().includes('Remote Tool'))!;
    const updateCard = wrapper.findAll('.repo-plugin').find((c) => c.text().includes('Local Tool'))!;

    await fetchCard.findAll('button').find((b) => b.text() === '获取')?.trigger('click');
    await wrapper.vm.$nextTick();

    const fetchBtn = fetchCard.findAll('button').find((b) => b.text().includes('获取'))!;
    const updateBtn = updateCard.findAll('button').find((b) => b.text() === '更新')!;
    expect(fetchBtn.attributes('disabled')).toBeDefined();
    expect(updateBtn.attributes('disabled')).toBeUndefined();

    // Other row actions still work while the first fetch is in flight.
    await updateBtn.trigger('click');
    await flushPromises();
    expect(dashboardApi.repoAction).toHaveBeenCalledWith('update', { id: 'local-tool' });

    releaseFetch({ ok: true });
    await flushPromises();
    expect(fetchCard.findAll('button').find((b) => b.text() === '获取')?.attributes('disabled')).toBeUndefined();
  });

  it('exposes focusAddRepo to focus the primary repository URL input', async () => {
    const wrapper = mount(RepoMarketPanel, { props: { catalog }, attachTo: document.body });
    (wrapper.vm as unknown as { focusAddRepo: () => void }).focusAddRepo();
    await wrapper.vm.$nextTick();
    expect(document.activeElement).toBe(wrapper.find('.add-row input').element);
    wrapper.unmount();
  });
});
