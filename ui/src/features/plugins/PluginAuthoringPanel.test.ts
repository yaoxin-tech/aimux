import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PluginAuthoringPanel from './PluginAuthoringPanel.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { PluginCatalogResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    createAction: vi.fn(),
    pluginImport: vi.fn(),
    pluginImportZip: vi.fn(),
    pluginImportFiles: vi.fn(),
  },
}));

const catalog: PluginCatalogResponse = {
  ok: true,
  generatedAt: '2026-12-17T00:00:00.000Z',
  clientVersion: '0.6.0',
  channel: 'latest',
  repos: [],
  repoPlugins: [],
  archives: {},
  skills: [{ name: 'tdd', title: 'TDD 流程' }],
  prompts: [{ name: 'review', kind: 'command', description: 'Review code' }],
};

describe('PluginAuthoringPanel', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.useFakeTimers();
    vi.clearAllMocks();
    sessionStorage.clear();
    useToast().clear();
    vi.mocked(dashboardApi.createAction).mockImplementation(async (kind, body) => {
      if (kind === 'plugin-preview') return { ok: true, pluginJson: '{"id":"demo"}', mainJs: '// main for ' + body.id };
      if (kind === 'bundle-preview') return { ok: true, pluginJson: '{"id":"bundle-demo"}' };
      return { ok: true };
    });
    vi.mocked(dashboardApi.pluginImport).mockResolvedValue({ ok: true, imported: [{ id: 'imported-tool', dir: 'D:\\plugins\\imported-tool' }] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('previews and creates a code plugin from the form and offers an immediate install CTA', async () => {
    const wrapper = mount(PluginAuthoringPanel, { props: { catalog } });
    const inputs = wrapper.findAll('.form-col input');
    await inputs[0].setValue('demo');
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();

    expect(dashboardApi.createAction).toHaveBeenCalledWith('plugin-preview', expect.objectContaining({ id: 'demo', template: 'blank' }));
    expect(wrapper.find('.preview-col .code-pre').text()).toContain('// main for demo');

    await wrapper.findAll('button').find((b) => b.text() === '创建代码插件')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.createAction).toHaveBeenCalledWith('plugin', expect.objectContaining({ id: 'demo', template: 'blank' }));
    expect(useToast().toasts.some((t) => t.title === '代码插件 demo 已创建（未安装到宿主）')).toBe(true);
    expect(wrapper.emitted('refresh')).toBeTruthy();

    const banner = wrapper.find('.created-banner');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('代码插件「demo」已就绪');
    await banner.findAll('button').find((b) => b.text().includes('立即安装'))?.trigger('click');
    expect(wrapper.emitted('install')).toEqual([['demo']]);
  });

  it('offers common hook events via datalist while allowing custom hook event names', async () => {
    const wrapper = mount(PluginAuthoringPanel, { props: { catalog } });
    const codeSection = wrapper.findAll('section.block')[1];
    await codeSection.findAll('select')[0].setValue('hook');
    const eventInput = codeSection.find('input[list="code-hook-events"]');
    expect(eventInput.exists()).toBe(true);
    const options = codeSection.findAll('#code-hook-events option').map((o) => o.attributes('value'));
    expect(options).toContain('PreToolUse');
    expect(options).toContain('UserPromptSubmit');
    expect(options).toContain('SessionStart');

    await eventInput.setValue('CustomHostEvent');
    await codeSection.find('input[placeholder="如 my-guard"]').setValue('custom-hook');
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    await codeSection.findAll('button').find((b) => b.text() === '创建代码插件')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.createAction).toHaveBeenCalledWith('plugin', expect.objectContaining({
      id: 'custom-hook',
      template: 'hook',
      hookEvent: 'CustomHostEvent',
    }));
  });

  it('parses bundle tags separated by comma, space, or Enter and serializes them cleanly', async () => {
    const wrapper = mount(PluginAuthoringPanel, { props: { catalog } });
    const bundleSection = wrapper.findAll('section.block')[2];
    await bundleSection.find('input.mono').setValue('bundle-demo');
    await bundleSection.findAll('.pick-box input[type="checkbox"]')[0].setValue(true);

    const tagInput = bundleSection.find('input[aria-label="插件标签"]');
    await tagInput.setValue('team, rules');
    await tagInput.trigger('keydown', { key: 'Enter' });
    await tagInput.setValue('ui');
    await tagInput.trigger('keydown', { key: ' ' });
    await tagInput.setValue('dup-tag，ui');
    await tagInput.trigger('keydown', { key: 'Enter' });

    const chips = bundleSection.findAll('.tag-chip').map((c) => c.text().trim());
    expect(chips).toEqual(['team', 'rules', 'ui', 'dup-tag']);

    await bundleSection.find('button[aria-label="移除标签 rules"]').trigger('click');
    expect(bundleSection.findAll('.tag-chip').map((c) => c.text().trim())).toEqual(['team', 'ui', 'dup-tag']);

    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    await bundleSection.findAll('button').find((b) => b.text() === '打包声明式插件')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.createAction).toHaveBeenCalledWith('bundle', expect.objectContaining({
      id: 'bundle-demo',
      tags: ['team', 'ui', 'dup-tag'],
      skills: ['tdd'],
    }));
  });

  it('restores unsaved authoring drafts from sessionStorage when switching back', async () => {
    const first = mount(PluginAuthoringPanel, { props: { catalog } });
    await first.find('input[placeholder="如 my-guard"]').setValue('draft-plugin');
    await first.find('input[placeholder="一句话说明插件做什么"]').setValue('未提交描述');
    await vi.advanceTimersByTimeAsync(200);
    first.unmount();

    const second = mount(PluginAuthoringPanel, { props: { catalog } });
    expect(second.find('input[placeholder="如 my-guard"]').element).toHaveProperty('value', 'draft-plugin');
    expect(second.find('input[placeholder="一句话说明插件做什么"]').element).toHaveProperty('value', '未提交描述');
    expect(second.text()).toContain('已自动恢复上次未提交的表单草稿');
  });

  it('shows immediate install banner after importing a single local plugin directory', async () => {
    const wrapper = mount(PluginAuthoringPanel, { props: { catalog } });
    const importSection = wrapper.findAll('section.block')[0];
    await importSection.find('input.mono').setValue('D:\\plugins\\imported-tool');
    await importSection.findAll('button').find((b) => b.text() === '从路径导入')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.pluginImport).toHaveBeenCalledWith('D:\\plugins\\imported-tool');
    const banner = wrapper.find('.created-banner');
    expect(banner.text()).toContain('imported-tool');
    await banner.findAll('button').find((b) => b.text().includes('立即安装'))?.trigger('click');
    expect(wrapper.emitted('install')).toEqual([['imported-tool']]);
  });
});
