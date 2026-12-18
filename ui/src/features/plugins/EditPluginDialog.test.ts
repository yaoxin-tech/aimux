import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import EditPluginDialog from './EditPluginDialog.vue';
import { dashboardApi } from '@/api/dashboard';
import type { PluginSummary } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    pluginParseForm: vi.fn(),
    pluginReadContent: vi.fn(),
    pluginSaveForm: vi.fn(),
    pluginSaveContent: vi.fn(),
    createAction: vi.fn(),
  },
}));

const builtinPlugin: PluginSummary = {
  id: 'builtin-flow', name: 'Builtin Flow', description: 'builtin', version: '1.0.0', source: 'builtin',
  capabilities: [], installOptions: [], hasPage: false, state: 'installed', records: [],
};

describe('EditPluginDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(dashboardApi.pluginParseForm).mockResolvedValue({
      ok: true,
      form: {
        name: 'Builtin Flow', description: 'builtin', template: 'hook', hookEvent: 'PostToolUse',
        hookMatcher: 'Bash', hookTimeout: '15', hookCursor: false, hookRecord: true, cmdName: 'hello', cmdGreeting: '',
      },
      pure: true,
      readonly: true,
    });
    vi.mocked(dashboardApi.pluginReadContent).mockResolvedValue({ ok: true, content: '// builtin source', readonly: true });
    vi.mocked(dashboardApi.createAction).mockResolvedValue({ ok: true, mainJs: '// preview' });
  });

  it('replaces the misleading builtin copy hint with an accurate read-only notice and authoring shortcut', async () => {
    const wrapper = mount(EditPluginDialog, {
      props: { modelValue: false, plugin: builtinPlugin },
      global: { stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    expect(wrapper.text()).not.toContain('复制为自定义');
    expect(wrapper.text()).toContain('内置插件只读');
    expect(wrapper.text()).toContain('新建与导入');
    // Hook event field offers common events via datalist even in read-only mode.
    expect(wrapper.find('input[list="edit-hook-events"]').exists()).toBe(true);
    expect(wrapper.findAll('#edit-hook-events option').length).toBeGreaterThan(3);

    await wrapper.findAll('button').find((b) => b.text() === '前往新建与导入')?.trigger('click');
    expect(wrapper.emitted('authoring')).toBeTruthy();
    const emitted = wrapper.emitted('update:modelValue');
    expect(emitted?.[emitted.length - 1]).toEqual([false]);
  });

  it('validates hook timeout bounds before saving user plugins', async () => {
    vi.mocked(dashboardApi.pluginParseForm).mockResolvedValue({
      ok: true,
      form: {
        name: 'My Hook', description: '', template: 'hook', hookEvent: 'CustomEvent',
        hookMatcher: '', hookTimeout: '300', hookCursor: false, hookRecord: true, cmdName: 'hello', cmdGreeting: '',
      },
      pure: true,
      readonly: false,
    });
    const wrapper = mount(EditPluginDialog, {
      props: { modelValue: false, plugin: { ...builtinPlugin, id: 'my-hook', source: 'user' } },
      global: { stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    expect((wrapper.find('input[list="edit-hook-events"]').element as HTMLInputElement).value).toBe('CustomEvent');
    await wrapper.findAll('button').find((b) => b.text().includes('按表单保存'))?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Hook 超时需为 1–120 的整数秒');
    expect(dashboardApi.pluginSaveForm).not.toHaveBeenCalled();
  });
});
