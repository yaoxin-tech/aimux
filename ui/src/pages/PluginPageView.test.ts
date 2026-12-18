import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import PluginPageView from './PluginPageView.vue';
import { dashboardApi } from '@/api/dashboard';
import { openExternal } from '@/platform/external';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
  },
}));

vi.mock('@/platform/external', () => ({
  openExternal: vi.fn(),
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-18T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 1, installedPlugins: 1, installedRecords: 1, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [
    {
      id: 'atlas-skills', name: 'Atlas Skills', description: '技能看板', version: '1.0.0', source: 'builtin',
      capabilities: ['dashboard-page'], installOptions: [], hasPage: true, state: 'installed',
      records: [{ host: 'zcode', scope: 'user', enabled: true, version: '1.0.0' }],
    },
  ],
  hosts: [],
  attention: [],
  recentLogs: [],
};

const mountedWrappers: VueWrapper[] = [];

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/plugin/:id', component: { template: '<div />' } },
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
    ],
  });
  await router.push('/plugin/atlas-skills');
  const wrapper = mount(PluginPageView, {
    global: { plugins: [router], stubs: { teleport: true } },
  });
  mountedWrappers.push(wrapper);
  await flushPromises();
  return { wrapper, router };
}

describe('PluginPageView', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
  });

  afterEach(() => {
    while (mountedWrappers.length) mountedWrappers.pop()?.unmount();
    vi.useRealTimers();
  });

  it('dispatches aimux:plugin-meta, keeps skeleton until iframe load, and links to /matrix', async () => {
    const metaListener = vi.fn();
    window.addEventListener('aimux:plugin-meta', metaListener);
    const { wrapper, router } = await mountView();

    expect(metaListener).toHaveBeenCalledTimes(1);
    const metaEvent = metaListener.mock.calls[0][0] as CustomEvent;
    expect(metaEvent.detail).toEqual({ name: 'Atlas Skills' });

    const frame = wrapper.find('iframe.plugin-frame');
    expect(frame.exists()).toBe(true);
    expect(frame.attributes('src')).toBe('/p/atlas-skills');
    expect(wrapper.find('.frame-loading').exists()).toBe(true);

    await frame.trigger('load');
    expect(wrapper.find('.frame-loading').exists()).toBe(false);
    expect(wrapper.find('.frame-error').exists()).toBe(false);

    const manageBtn = wrapper.findAll('button').find((b) => b.text().includes('管理宿主接入'))!;
    expect(manageBtn).toBeDefined();
    await manageBtn.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/matrix');

    window.removeEventListener('aimux:plugin-meta', metaListener);
  });

  it('shows a 10s timeout failure state with retry that reloads the iframe', async () => {
    vi.useFakeTimers();
    const { wrapper } = await mountView();
    expect(wrapper.find('.frame-loading').exists()).toBe(true);
    const initialFrame = wrapper.find('iframe.plugin-frame').element;

    await vi.advanceTimersByTimeAsync(10_000);
    expect(wrapper.find('.frame-loading').exists()).toBe(false);
    expect(wrapper.find('.frame-error').exists()).toBe(true);
    expect(wrapper.text()).toContain('加载超时');
    expect(wrapper.text()).toContain('10 秒内未响应');

    await wrapper.findAll('button').find((b) => b.text().includes('重试'))?.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.frame-error').exists()).toBe(false);
    expect(wrapper.find('.frame-loading').exists()).toBe(true);
    expect(wrapper.find('iframe.plugin-frame').element).not.toBe(initialFrame);

    // Loading before the next 10s deadline cancels the error state.
    await wrapper.find('iframe.plugin-frame').trigger('load');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(wrapper.find('.frame-error').exists()).toBe(false);
    expect(wrapper.find('.frame-loading').exists()).toBe(false);
  });

  it('treats plain-text error responses from the plugin page route as load failures', async () => {
    const { wrapper } = await mountView();
    const frame = wrapper.find('iframe.plugin-frame');
    Object.defineProperty(frame.element, 'contentDocument', {
      configurable: true,
      value: { contentType: 'text/plain', body: { textContent: 'plugin has no page' } },
    });
    await frame.trigger('load');
    expect(wrapper.find('.frame-loading').exists()).toBe(false);
    expect(wrapper.find('.frame-error').exists()).toBe(true);
    expect(wrapper.text()).toContain('plugin has no page');
  });

  it('reloads metadata and remounts the iframe on global aimux:refresh', async () => {
    const { wrapper } = await mountView();
    await wrapper.find('iframe.plugin-frame').trigger('load');
    expect(wrapper.find('.frame-loading').exists()).toBe(false);
    const firstFrame = wrapper.find('iframe.plugin-frame').element;

    window.dispatchEvent(new Event('aimux:refresh'));
    await flushPromises();

    expect(dashboardApi.overview).toHaveBeenCalledTimes(2);
    expect(wrapper.find('iframe.plugin-frame').element).not.toBe(firstFrame);
    expect(wrapper.find('.frame-loading').exists()).toBe(true);
  });

  it('opens the standalone plugin page via openExternal', async () => {
    const { wrapper } = await mountView();
    await wrapper.findAll('button').find((b) => b.text().includes('在浏览器中打开'))?.trigger('click');
    expect(openExternal).toHaveBeenCalledWith(`${window.location.origin}/p/atlas-skills`);
  });
});
