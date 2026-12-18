import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import CommandPalette from './CommandPalette.vue';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: { overview: vi.fn() },
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 1, installedPlugins: 0, installedRecords: 0, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [{
    id: 'alpha', name: 'Alpha Guard', description: 'guard rails', version: '1.0.0', source: 'builtin',
    capabilities: [], installOptions: [], hasPage: false, state: 'available', records: [],
  }],
  hosts: [],
  attention: [],
  recentLogs: [],
};

describe('CommandPalette', () => {
  let router: ReturnType<typeof createRouter>;

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/plugins', component: { template: '<div />' } },
        { path: '/settings', component: { template: '<div />' } },
        { path: '/maintenance', component: { template: '<div />' } },
        { path: '/profiles', component: { template: '<div />' } },
      ],
    });
  });

  it('filters commands and navigates with keyboard Enter', async () => {
    await router.push('/');
    const wrapper = mount(CommandPalette, {
      props: { modelValue: true },
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    const input = wrapper.find('input[aria-label="搜索命令"]');
    await input.setValue('设置');
    expect(wrapper.findAll('.palette-item')).toHaveLength(1);

    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(wrapper.emitted('update:modelValue')?.pop()).toEqual([false]);
    expect(router.currentRoute.value.path).toBe('/settings');
  });

  it('searches plugins and routes to install intent', async () => {
    await router.push('/');
    const wrapper = mount(CommandPalette, {
      props: { modelValue: true },
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    const input = wrapper.find('input[aria-label="搜索命令"]');
    await input.setValue('alpha');
    const installItem = wrapper.findAll('.palette-item').find((b) => b.text().includes('安装 Alpha Guard 到宿主'));
    expect(installItem).toBeDefined();
    await installItem?.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plugins');
    expect(router.currentRoute.value.query.install).toBe('alpha');
  });

  it('links combobox to listbox options, updates aria-activedescendant on arrows, and restores focus on close', async () => {
    await router.push('/');
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const wrapper = mount(CommandPalette, {
      props: { modelValue: false },
      attachTo: document.body,
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    const input = wrapper.find('input[role="combobox"]');
    expect(document.activeElement).toBe(input.element);
    const list = wrapper.find('[role="listbox"]');
    expect(input.attributes('aria-controls')).toBe(list.attributes('id'));

    const options = wrapper.findAll('[role="option"]');
    expect(options.length).toBeGreaterThan(2);
    expect(input.attributes('aria-activedescendant')).toBe('command-palette-option-0');

    await input.trigger('keydown', { key: 'End' });
    expect(input.attributes('aria-activedescendant')).toBe(`command-palette-option-${options.length - 1}`);
    await input.trigger('keydown', { key: 'Home' });
    expect(input.attributes('aria-activedescendant')).toBe('command-palette-option-0');

    await wrapper.setProps({ modelValue: false });
    await flushPromises();
    expect(document.activeElement).toBe(opener);
    wrapper.unmount();
    opener.remove();
  });
});
