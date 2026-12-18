import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import InstallDialog from './InstallDialog.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { HostSummary, PluginSummary } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    previewInstall: vi.fn(),
    install: vi.fn(),
  },
}));

const hosts: HostSummary[] = [
  { id: 'claude-code', label: 'Claude Code', level: 3, running: false, virtual: false, notDetected: false, activation: 'Hook' },
  { id: 'zcode', label: 'ZCode', level: 2, running: false, virtual: false, notDetected: false, activation: '原生插件' },
];

const plugin: PluginSummary = {
  id: 'atlas-sdd',
  name: 'Atlas SDD',
  description: 'SDD workflow',
  version: '1.2.0',
  source: 'user',
  capabilities: ['dashboard-page'],
  installOptions: [
    { key: 'atlasAuto', label: '自动接入 AtlasBuddy', hosts: ['atlasbuddy'], default: true },
    { key: 'zcodeAuto', label: '自动启用 ZCode 插件', hosts: ['zcode'], default: true },
  ],
  hasPage: true,
  state: 'available',
  records: [],
};

describe('InstallDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    sessionStorage.clear();
    useToast().clear();
    vi.mocked(dashboardApi.previewInstall).mockImplementation(async (_id, hostId) => ({
      ok: true, hostId, blocked: null, effects: [{ type: 'zcode-plugin', desc: '注册原生插件' }],
    }));
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true, reinstalled: true, cleaned: 1, notes: ['完成'] });
  });

  it('passes scope and filtered configOverrides, and never registers PATH implicitly', async () => {
    const wrapper = mount(InstallDialog, {
      props: { modelValue: false, plugin, hosts, projectDir: 'D:\\work\\demo', initialHost: 'zcode' },
      global: { stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    // atlasAuto targets atlasbuddy only -> hidden when only zcode is selected
    expect(wrapper.text()).not.toContain('自动接入 AtlasBuddy');
    expect(wrapper.text()).toContain('自动启用 ZCode 插件');

    const projectRadio = wrapper.findAll('input[type="radio"]').find((r) => (r.element as HTMLInputElement).value === 'project');
    await projectRadio?.setValue(true);
    expect(wrapper.text()).toContain('D:\\work\\demo');
    expect(wrapper.find('.project-warning').exists()).toBe(false);

    const previewBtn = wrapper.findAll('button').find((b) => b.text() === '生成改动预览');
    await previewBtn?.trigger('click');
    await flushPromises();

    expect(dashboardApi.previewInstall).toHaveBeenCalledWith('atlas-sdd', 'zcode', {
      scope: 'project',
      projectDir: 'D:\\work\\demo',
      configOverrides: { zcodeAuto: true },
    });

    const installBtn = wrapper.findAll('button').find((b) => b.text().startsWith('确认安装'));
    expect(installBtn?.text()).toBe('确认安装（1）');
    await installBtn?.trigger('click');
    await flushPromises();

    expect(dashboardApi.install).toHaveBeenCalledWith('atlas-sdd', 'zcode', {
      scope: 'project',
      projectDir: 'D:\\work\\demo',
      configOverrides: { zcodeAuto: true },
      registerPath: false,
    });
    expect(wrapper.text()).toContain('重装 · 清理 1 项');
    expect(wrapper.emitted('installed')).toBeTruthy();
  });

  it('auto-excludes failed preview hosts, allows retry, and installs the remaining hosts', async () => {
    let failClaude = true;
    vi.mocked(dashboardApi.previewInstall).mockImplementation(async (_id, hostId) => {
      if (hostId === 'claude-code' && failClaude) return { ok: false, hostId, error: '宿主配置目录不可写' };
      return { ok: true, hostId, blocked: null, effects: [{ type: 'hook', desc: `写入 ${hostId}` }] };
    });
    const wrapper = mount(InstallDialog, {
      props: { modelValue: true, plugin, hosts, projectDir: 'D:\\work\\demo' },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();

    const claudeCheckbox = wrapper.findAll('.host-option input[type="checkbox"]')[0];
    await claudeCheckbox.setValue(true);
    await wrapper.findAll('.host-option input[type="checkbox"]')[1].setValue(true);
    await wrapper.findAll('button').find((b) => b.text() === '生成改动预览')?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('1 个宿主未通过预检或已被剔除');
    expect(wrapper.text()).toContain('宿主配置目录不可写');
    expect(wrapper.find('.preview-card.excluded').text()).toContain('Claude Code');
    const installBtn = wrapper.findAll('button').find((b) => b.text().startsWith('确认安装'))!;
    expect(installBtn.text()).toBe('确认安装（1）');
    expect(installBtn.attributes('disabled')).toBeUndefined();

    // Retry the failed host after fixing the underlying problem -> auto-included again.
    failClaude = false;
    await wrapper.findAll('button').find((b) => b.text() === '重试预检')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.preview-card.excluded').exists()).toBe(false);
    expect(wrapper.findAll('button').find((b) => b.text().startsWith('确认安装'))?.text()).toBe('确认安装（2）');

    // Manually exclude claude-code again -> only zcode is installed.
    await wrapper.findAll('.exclude-toggle input[type="checkbox"]')[0].setValue(true);
    await wrapper.findAll('button').find((b) => b.text().startsWith('确认安装'))?.trigger('click');
    await flushPromises();

    expect(dashboardApi.install).toHaveBeenCalledTimes(1);
    expect(dashboardApi.install).toHaveBeenCalledWith('atlas-sdd', 'zcode', expect.objectContaining({ scope: 'user' }));
    expect(wrapper.text()).toContain('已跳过 1 个未参与本次安装的宿主');
  });

  it('blocks install when every selected host fails preview', async () => {
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({ ok: false, error: '预检失败' });
    const wrapper = mount(InstallDialog, {
      props: { modelValue: true, plugin, hosts, initialHost: 'zcode' },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '生成改动预览')?.trigger('click');
    await flushPromises();

    const installBtn = wrapper.findAll('button').find((b) => b.text() === '确认安装')!;
    expect(installBtn.attributes('disabled')).toBeDefined();
  });

  it('requires explicit overwrite confirmation with option changes and diffs when reinstalling an enabled host', async () => {
    const installedPlugin: PluginSummary = {
      ...plugin,
      state: 'installed',
      records: [{ host: 'zcode', scope: 'user', enabled: true, version: '1.1.0' }],
    };
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({
      ok: true,
      hostId: 'zcode',
      effects: [{ type: 'zcode-plugin', desc: '更新原生插件配置' }],
      diffs: [{
        action: 'modify',
        file: 'D:\\cfg\\zcode.json',
        desc: '更新插件开关',
        added: 1,
        removed: 1,
        lines: [{ kind: 'del', text: '"zcodeAuto": true' }, { kind: 'add', text: '"zcodeAuto": false' }],
      }],
    });
    const wrapper = mount(InstallDialog, {
      props: {
        modelValue: false,
        plugin: installedPlugin,
        hosts,
        initialHost: 'zcode',
        initialOptions: { zcodeAuto: false },
      },
      global: { stubs: { teleport: true } },
    });
    await wrapper.setProps({ modelValue: true });
    await flushPromises();

    expect(wrapper.text()).toContain('将覆盖 1 条已启用的安装记录');
    await wrapper.findAll('button').find((b) => b.text() === '生成改动预览')?.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text().startsWith('确认安装'))?.trigger('click');
    await flushPromises();

    expect(dashboardApi.install).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('覆盖已启用的宿主安装');
    expect(wrapper.text()).toContain('自动启用 ZCode 插件：开启 → 关闭');
    expect(wrapper.text()).toContain('当前安装 v1.1.0 → 目标 v1.2.0');
    expect(wrapper.find('.diff-preview').exists()).toBe(true);
    expect(wrapper.find('.diff-preview').text()).toContain('zcode.json');

    await wrapper.findAll('button').find((b) => b.text() === '确认覆盖安装')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.install).toHaveBeenCalledWith('atlas-sdd', 'zcode', expect.objectContaining({
      configOverrides: { zcodeAuto: false },
    }));
  });

  it('warns prominently when project scope is selected without projectDir and offers user scope or settings', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    });
    await router.push('/plugins');
    const wrapper = mount(InstallDialog, {
      props: { modelValue: true, plugin, hosts, initialHost: 'zcode', projectDir: '' },
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();

    const projectRadio = wrapper.findAll('input[type="radio"]').find((r) => (r.element as HTMLInputElement).value === 'project')!;
    await projectRadio.setValue(true);
    expect(wrapper.find('.project-warning').exists()).toBe(true);
    expect(wrapper.text()).toContain('未获取到当前项目目录');
    expect(wrapper.text()).toContain('回退到管理端启动目录');

    await wrapper.findAll('button').find((b) => b.text() === '改用用户级安装')?.trigger('click');
    expect(wrapper.find('.project-warning').exists()).toBe(false);
    expect((wrapper.findAll('input[type="radio"]')[0].element as HTMLInputElement).checked).toBe(true);

    await wrapper.findAll('input[type="radio"]')[1].setValue(true);
    expect(wrapper.find('.project-warning').exists()).toBe(true);
    await wrapper.findAll('button').find((b) => b.text() === '前往「设置」查看')?.trigger('click');
    await flushPromises();
    const emitted = wrapper.emitted('update:modelValue');
    expect(emitted?.[emitted.length - 1]).toEqual([false]);
    expect(router.currentRoute.value.path).toBe('/settings');
  });
});
