import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import BatchInstallDialog from './BatchInstallDialog.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { BatchInstallPair, HostSummary, PluginSummary } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    previewInstall: vi.fn(),
    install: vi.fn(),
  },
}));

const hosts: HostSummary[] = [
  { id: 'claude-code', label: 'Claude Code', level: 1, running: false, virtual: false, notDetected: false, activation: 'Hook' },
  { id: 'cursor', label: 'Cursor', level: 1, running: false, virtual: false, notDetected: false, activation: 'Hook' },
];

const pairs: BatchInstallPair[] = [
  { pluginId: 'alpha', pluginName: 'Alpha', host: 'claude-code' },
  { pluginId: 'alpha', pluginName: 'Alpha', host: 'cursor' },
];

const plugins: PluginSummary[] = [{
  id: 'alpha',
  name: 'Alpha',
  version: '1.0.0',
  description: '',
  source: 'user',
  capabilities: [],
  hasPage: false,
  state: 'available',
  records: [],
  installOptions: [
    { key: 'enableHooksAuto', label: '自动接入 Hook', hosts: ['claude-code'], default: true },
    { key: 'strictMode', label: '严格模式', hosts: ['claude-code', 'cursor'], default: false },
  ],
}];

describe('BatchInstallDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({ ok: true, blocked: null, effects: [{ type: 'hook', desc: '写入 Hook' }] });
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true, notes: ['完成'] });
  });

  it('lists applicable default config items and blocks submission until the user confirms them', async () => {
    const wrapper = mount(BatchInstallDialog, {
      props: { modelValue: false, pairs, hosts, plugins, scope: 'user' },
      global: { stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    expect(dashboardApi.previewInstall).toHaveBeenCalledTimes(2);
    const summary = wrapper.find('.config-confirm');
    expect(summary.text()).toContain('配置项确认');
    expect(summary.text()).toContain('用户级（对该宿主的所有项目生效）');
    expect(summary.text()).toContain('自动接入 Hook · 默认开启');
    expect(summary.text()).toContain('严格模式 · 默认关闭');
    expect(summary.text()).toContain('不注册用户 PATH');

    const submit = wrapper.findAll('.dialog-footer button').find((b) => b.text().includes('确认批量安装（2）'));
    expect(submit?.attributes('disabled')).toBeDefined();
    await submit?.trigger('click');
    await flushPromises();
    expect(dashboardApi.install).not.toHaveBeenCalled();

    await wrapper.find('.config-check input').setValue(true);
    await flushPromises();
    const enabledSubmit = wrapper.findAll('.dialog-footer button').find((b) => b.text().includes('确认批量安装（2）'));
    expect((enabledSubmit?.element as HTMLButtonElement).disabled).toBe(false);
    await enabledSubmit?.trigger('click');
    await flushPromises();

    expect(dashboardApi.install).toHaveBeenCalledTimes(2);
    expect(dashboardApi.install).toHaveBeenCalledWith('alpha', 'claude-code', { scope: 'user', configOverrides: {}, registerPath: false });
    expect(dashboardApi.install).toHaveBeenCalledWith('alpha', 'cursor', { scope: 'user', configOverrides: {}, registerPath: false });
    expect(wrapper.emitted('installed')).toHaveLength(1);
    expect(wrapper.text()).toContain('完成：2 成功');

    // Reopening resets confirmation so every batch requires a fresh review
    await wrapper.setProps({ modelValue: false });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();
    expect((wrapper.find('.config-check input').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.findAll('.dialog-footer button').find((b) => b.text().includes('确认批量安装'))?.attributes('disabled')).toBeDefined();
  });
});
