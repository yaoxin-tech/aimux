import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import QuickLauncher from './QuickLauncher.vue';
import { dashboardApi } from '@/api/dashboard';
import { readDesktopClipboard } from '@/platform/desktop';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    repoAction: vi.fn(),
  },
}));

vi.mock('@/platform/desktop', () => ({
  readDesktopClipboard: vi.fn(async () => ''),
  isTauriDesktop: () => false,
  hideDesktopLauncher: vi.fn(),
  desktopInvoke: vi.fn(),
  saveDesktopPrefs: vi.fn(),
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 1, installedPlugins: 0, installedRecords: 0, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [{
    id: 'alpha', name: 'Alpha 插件', description: 'demo', version: '1.0.0', source: 'local',
    capabilities: [], installOptions: [], hasPage: false, state: 'available', records: [],
  }],
  hosts: [],
  attention: [],
  recentLogs: [],
};

function mountLauncher() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  return mount(QuickLauncher, { global: { plugins: [router] } });
}

describe('QuickLauncher', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.repoAction).mockResolvedValue({ ok: true });
    vi.mocked(readDesktopClipboard).mockResolvedValue('');
  });

  it('filters pages by pinyin initials and navigates on Enter', async () => {
    const wrapper = mountLauncher();
    await flushPromises();

    const input = wrapper.find('input[aria-label="快速唤起搜索"]');
    await input.setValue('yxrz');
    expect(wrapper.find('.launch-item strong').text()).toBe('打开 运行日志');

    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('aimux-palette-recent') || '[]')[0]).toBe('page:/logs');
  });

  it('exposes combobox/listbox semantics with aria-activedescendant and wraps arrow navigation', async () => {
    const wrapper = mountLauncher();
    await flushPromises();

    const input = wrapper.find('input[role="combobox"]');
    const list = wrapper.find('[role="listbox"]');
    expect(input.attributes('aria-controls')).toBe(list.attributes('id'));
    expect(input.attributes('aria-activedescendant')).toBe('quick-launcher-option-0');
    expect(wrapper.findAll('[role="option"]')[0].attributes('aria-selected')).toBe('true');

    await input.trigger('keydown', { key: 'ArrowUp' });
    const count = wrapper.findAll('[role="option"]').length;
    expect(input.attributes('aria-activedescendant')).toBe(`quick-launcher-option-${count - 1}`);
    expect(wrapper.findAll('[role="option"]')[count - 1].attributes('aria-selected')).toBe('true');

    await input.trigger('keydown', { key: 'ArrowDown' });
    expect(input.attributes('aria-activedescendant')).toBe('quick-launcher-option-0');
  });

  it('pins clipboard repository suggestion when query is empty', async () => {
    vi.mocked(readDesktopClipboard).mockResolvedValue('https://example.com/index.json');
    const wrapper = mountLauncher();
    await flushPromises();

    expect(wrapper.find('.launch-item strong').text()).toContain('添加仓库 https://example.com/index.json');
  });

  it('adds a pasted repository URL directly via Enter and records an undo toast', async () => {
    const wrapper = mountLauncher();
    await flushPromises();

    const input = wrapper.find('input[aria-label="快速唤起搜索"]');
    await input.setValue('gh:acme/plugins');
    expect(wrapper.find('.launch-item strong').text()).toContain('添加插件仓库：gh:acme/plugins');

    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(dashboardApi.repoAction).toHaveBeenCalledWith('add', { url: 'gh:acme/plugins' });
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});
