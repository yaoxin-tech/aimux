import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import MatrixPage from './MatrixPage.vue';
import AppConfirmHost from '@/components/composed/AppConfirmHost.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { MatrixResponse, OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    matrix: vi.fn(),
    overview: vi.fn(),
    previewInstall: vi.fn(),
    install: vi.fn(),
    pluginAction: vi.fn(),
  },
}));

const matrix: MatrixResponse = {
  ok: true,
  hosts: ['claude-code', 'acp'],
  rows: [{
    id: 'alpha',
    name: 'Alpha',
    cells: {
      'claude-code': {
        types: ['claude-hook', 'shim'],
        effects: [
          { type: 'claude-hook', desc: 'Claude Code hook PostToolUse → ~/.claude/settings.json' },
          { type: 'shim', desc: '写入会话内命令转接脚本' },
        ],
        autoOff: false,
        state: 'enabled',
        na: false,
        version: '1.2.0',
        scope: 'user',
        updatedAt: '2026-12-17T08:00:00.000Z',
      },
      acp: { types: [], effects: [], autoOff: false, state: 'none', na: true, naReason: '该插件未提供 ACP 协议中间件' },
    },
  }],
};

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 1, installedPlugins: 1, installedRecords: 1, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  plugins: [],
  hosts: [
    { id: 'claude-code', label: 'Claude Code', level: 3, running: false, virtual: false, notDetected: false, activation: 'Hook' },
    { id: 'acp', label: 'ACP', level: 2, running: false, virtual: true, notDetected: false, activation: '协议' },
  ],
  attention: [],
  recentLogs: [],
};

async function mountMatrix(initial = '/matrix', withConfirmHost = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push(initial);
  await router.isReady();
  const Harness = {
    components: { MatrixPage, AppConfirmHost },
    template: withConfirmHost ? '<MatrixPage /><AppConfirmHost />' : '<MatrixPage />',
  };
  const wrapper = mount(Harness, {
    attachTo: document.body,
    global: { plugins: [router], stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('MatrixPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    localStorage.clear();
    document.body.innerHTML = '';
    vi.mocked(dashboardApi.matrix).mockResolvedValue(matrix);
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.pluginAction).mockResolvedValue({ ok: true });
  });

  it('uses consistent summary/filter semantics and explains na and Shim in plain Chinese', async () => {
    vi.useFakeTimers();
    try {
      const { wrapper } = await mountMatrix();

      expect(wrapper.text()).toContain('已接入');
      expect(wrapper.text()).toContain('不适用');
      expect(wrapper.text()).not.toContain('不支持');
      expect(wrapper.text()).toContain('1 需关注（含 1 不适用）');
      expect(wrapper.text()).toContain('兼容垫片');
      expect(wrapper.find('.na-badge').exists()).toBe(false);
      expect(wrapper.find('.matrix-help').text()).toContain('逐格导航');
      expect(wrapper.find('.matrix-help').text()).toContain('不适用（na）');

      // Summary attention count matches the rows shown under the attention filter
      await wrapper.findAll('.filter-options button').find((b) => b.text().includes('需关注'))?.trigger('click');
      await flushPromises();
      expect(wrapper.findAll('tbody tr')).toHaveLength(1);

      const cells = wrapper.findAll('.cell');
      await cells[0].trigger('mouseenter');
      await vi.advanceTimersByTimeAsync(200);
      expect(wrapper.text()).toContain('Claude Code hook PostToolUse → ~/.claude/settings.json');
      expect(wrapper.text()).toContain('兼容垫片');
      expect(wrapper.text()).toContain('安装版本');

      await cells[0].trigger('mouseleave');
      await cells[1].trigger('mouseenter');
      await vi.advanceTimersByTimeAsync(200);
      expect(wrapper.text()).toContain('该插件未提供 ACP 协议中间件');
      expect(wrapper.text()).toContain('「不适用（na）」表示该插件在此宿主没有可用接入点');
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncs host focus, filter and hidden columns to the URL query and restores hidden columns in one click', async () => {
    localStorage.setItem('aimux-matrix-hidden-hosts', JSON.stringify([]));
    const threeHosts: MatrixResponse = {
      ok: true,
      hosts: ['claude-code', 'cursor', 'acp'],
      rows: [
        {
          id: 'alpha',
          name: 'Alpha',
          cells: {
            'claude-code': { types: [], effects: [], autoOff: false, state: 'enabled', na: false },
            cursor: { types: [], effects: [], autoOff: false, state: 'none', na: false },
            acp: { types: [], effects: [], autoOff: false, state: 'none', na: true },
          },
        },
        {
          id: 'beta',
          name: 'Beta',
          cells: {
            'claude-code': { types: [], effects: [], autoOff: false, state: 'disabled', na: false },
            cursor: { types: [], effects: [], autoOff: false, state: 'none', na: false },
            acp: { types: [], effects: [], autoOff: false, state: 'none', na: false },
          },
        },
      ],
    };
    vi.mocked(dashboardApi.matrix).mockResolvedValue(threeHosts);
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        { id: 'cursor', label: 'Cursor', level: 3, running: false, virtual: false, notDetected: false, activation: 'Hook' },
      ],
    });

    const { wrapper, router } = await mountMatrix('/matrix?filter=attention&hide=cursor');
    expect(router.currentRoute.value.query).toMatchObject({ filter: 'attention', hide: 'cursor' });
    expect(wrapper.find('.host-select').attributes('aria-label')).toBe('聚焦单个宿主');

    // cursor is hidden: visible columns = claude-code (1 enabled + 1 disabled) + acp (1 na + 1 available)
    expect(wrapper.findAll('thead th')).toHaveLength(3); // sticky plugin col + 2 hosts
    expect(wrapper.find('.matrix-summary').text()).toContain('1 已接入');
    expect(wrapper.find('.matrix-summary').text()).toContain('1 可接入');
    expect(wrapper.find('.matrix-summary').text()).toContain('2 需关注（含 1 不适用）');
    expect(wrapper.find('.hidden-note').text()).toContain('已隐藏 1 列');
    expect(wrapper.find('.hidden-note').text()).not.toContain('含');

    await wrapper.find('.restore-btn').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('thead th')).toHaveLength(4);
    expect(wrapper.find('.matrix-summary').text()).toContain('3 可接入');
    expect(router.currentRoute.value.query.hide).toBeUndefined();

    // Hiding a column with connected cells warns about the hidden connected count
    await wrapper.find('.column-btn').trigger('click');
    await wrapper.findAll('.column-option').find((el) => el.text().includes('claude-code'))?.find('input').setValue(false);
    await flushPromises();
    expect(wrapper.find('.hidden-note').text()).toContain('已隐藏 1 列（含 1 已接入）');
    await wrapper.find('.restore-btn').trigger('click');
    await flushPromises();

    // Host focus narrows visible columns and updates URL + summary
    await wrapper.find('.host-select').setValue('claude-code');
    await flushPromises();
    expect(router.currentRoute.value.query.host).toBe('claude-code');
    expect(wrapper.findAll('thead th')).toHaveLength(2);
    expect(wrapper.find('.matrix-summary').text()).toContain('仅看 Claude Code');
    expect(wrapper.find('.matrix-summary').text()).toContain('1 已接入');
    expect(wrapper.find('.matrix-summary').text()).toContain('0 可接入');
    expect(wrapper.find('.matrix-summary').text()).toContain('1 需关注');
    expect(wrapper.find('.matrix-summary').text()).not.toContain('含');

    // URL drives state back when query changes externally
    await router.replace({ query: { filter: 'available' } });
    await flushPromises();
    expect((wrapper.find('.host-select').element as HTMLSelectElement).value).toBe('');
    expect(wrapper.find('.filter-options button.active').text()).toContain('未接入');
  });

  it('enables a disabled cell directly from its popover without opening install', async () => {
    const disabledMatrix: MatrixResponse = {
      ok: true,
      hosts: ['claude-code'],
      rows: [{
        id: 'alpha',
        name: 'Alpha',
        cells: {
          'claude-code': { types: ['claude-hook'], effects: [], autoOff: false, state: 'disabled', na: false, scope: 'project' },
        },
      }],
    };
    vi.mocked(dashboardApi.matrix).mockResolvedValue(disabledMatrix);
    const { wrapper } = await mountMatrix();

    await wrapper.find('.cell').trigger('click');
    await flushPromises();
    const enableBtn = wrapper.findAll('.cell-popover button').find((b) => b.text().trim() === '启用');
    expect(enableBtn).toBeDefined();
    await enableBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('alpha', 'enable', { host: 'claude-code', scope: 'project' });
    expect(dashboardApi.previewInstall).not.toHaveBeenCalled();
    expect(wrapper.find('.cell-popover').exists()).toBe(false);
  });

  it('requires confirmation for select-all-available and locks the host on single-cell install', async () => {
    const batchMatrix: MatrixResponse = {
      ok: true,
      hosts: ['claude-code', 'cursor'],
      rows: [{
        id: 'alpha',
        name: 'Alpha',
        cells: {
          'claude-code': { types: [], effects: [], autoOff: false, state: 'none', na: false },
          cursor: { types: [], effects: [], autoOff: false, state: 'none', na: false },
        },
      }],
    };
    vi.mocked(dashboardApi.matrix).mockResolvedValue(batchMatrix);
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ...overview,
      hosts: [
        ...overview.hosts,
        { id: 'cursor', label: 'Cursor', level: 3, running: false, virtual: false, notDetected: false, activation: 'Hook' },
      ],
      plugins: [{
        id: 'alpha', name: 'Alpha', version: '1.0.0', description: 'demo', source: 'user',
        capabilities: [], hasPage: false, state: 'available', records: [], installOptions: [],
      }],
    });

    const { wrapper } = await mountMatrix('/matrix', true);
    // Single-cell install locks target host without re-asking
    await wrapper.findAll('.cell')[1].trigger('click');
    await flushPromises();
    const installDialog = wrapper.findComponent({ name: 'InstallDialog' });
    expect(installDialog.props('modelValue')).toBe(true);
    expect(installDialog.props('initialHost')).toBe('cursor');
    expect(installDialog.props('lockHost')).toBe(true);
    expect(wrapper.find('.locked-host').text()).toContain('Cursor');
    expect(wrapper.find('.locked-host').find('input').exists()).toBe(false);
    await wrapper.find('.dialog-header button').trigger('click');
    await flushPromises();

    // Select-all requires explicit confirmation
    await wrapper.findAll('button').find((b) => b.text().includes('批量安装'))?.trigger('click');
    await wrapper.find('.batch-link').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('全选当前可接入项？');
    expect(wrapper.find('.batch-count').text()).toContain('已选 0 项');

    await wrapper.findAll('button').find((b) => b.text().trim() === '取消')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.batch-count').text()).toContain('已选 0 项');

    await wrapper.find('.batch-link').trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text().trim() === '选中 2 项')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.batch-count').text()).toContain('已选 2 项');
  });

  it('selects available cells in batch mode, confirms default config items, previews and installs sequentially', async () => {
    const batchMatrix: MatrixResponse = {
      ok: true,
      hosts: ['claude-code', 'cursor'],
      rows: [
        {
          id: 'alpha',
          name: 'Alpha',
          cells: {
            'claude-code': { types: [], effects: [], autoOff: false, state: 'enabled', na: false },
            cursor: { types: [], effects: [], autoOff: false, state: 'none', na: false },
          },
        },
        {
          id: 'beta',
          name: 'Beta',
          cells: {
            'claude-code': { types: [], effects: [], autoOff: false, state: 'none', na: false },
            cursor: { types: [], effects: [], autoOff: false, state: 'disabled', na: false },
          },
        },
      ],
    };
    vi.mocked(dashboardApi.matrix).mockResolvedValue(batchMatrix);
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ...overview,
      plugins: [{
        id: 'alpha', name: 'Alpha', version: '1.0.0', description: '', source: 'user',
        capabilities: [], hasPage: false, state: 'installed', records: [],
        installOptions: [{ key: 'enableHooksAuto', label: '自动接入 Hook', hosts: ['cursor'], default: true }],
      }],
    });
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({ ok: true, blocked: null, effects: [{ type: 'cursor-hook', desc: '写入 hook' }] });
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true, notes: ['完成'] });

    const { wrapper } = await mountMatrix();

    await wrapper.findAll('button').find((b) => b.text().includes('批量安装'))?.trigger('click');
    expect(wrapper.find('.batch-bar').exists()).toBe(true);

    await wrapper.find('input[aria-label="选择 Alpha 的所有可接入宿主"]').setValue(true);
    const betaClaude = wrapper.findAll('.cell').find((c) => c.attributes('aria-label')?.includes('Beta 在 Claude Code'));
    await betaClaude?.trigger('click');
    expect(wrapper.text()).toContain('已选 2 项');

    await wrapper.findAll('button').find((b) => b.text().includes('预览并安装（2）'))?.trigger('click');
    await flushPromises();
    expect(dashboardApi.previewInstall).toHaveBeenCalledTimes(2);
    expect(dashboardApi.previewInstall).toHaveBeenCalledWith('alpha', 'cursor', expect.objectContaining({ scope: 'user' }));
    expect(dashboardApi.previewInstall).toHaveBeenCalledWith('beta', 'claude-code', expect.objectContaining({ scope: 'user' }));

    const submitBtn = wrapper.findAll('button').find((b) => b.text().includes('确认批量安装（2）'));
    expect(submitBtn?.attributes('disabled')).toBeDefined();
    expect(wrapper.find('.config-confirm').text()).toContain('自动接入 Hook · 默认开启');
    expect(wrapper.find('.config-confirm').text()).toContain('不注册用户 PATH');

    await wrapper.find('.config-check input').setValue(true);
    await flushPromises();
    const enabledSubmit = wrapper.findAll('button').find((b) => b.text().includes('确认批量安装（2）'));
    expect((enabledSubmit?.element as HTMLButtonElement).disabled).toBe(false);
    await enabledSubmit?.trigger('click');
    await flushPromises();
    expect(dashboardApi.install).toHaveBeenCalledTimes(2);
    expect(dashboardApi.install).toHaveBeenCalledWith('alpha', 'cursor', expect.objectContaining({ scope: 'user', registerPath: false }));
    expect(dashboardApi.install).toHaveBeenCalledWith('beta', 'claude-code', expect.objectContaining({ scope: 'user', registerPath: false }));
    expect(wrapper.text()).toContain('完成：2 成功');
  });

  it('hides the generic column by default, restores it via column picker, and navigates cells with arrow keys', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const richMatrix: MatrixResponse = {
      ok: true,
      hosts: ['claude-code', 'cursor', 'generic'],
      rows: [{
        id: 'alpha',
        name: 'Alpha',
        cells: {
          'claude-code': { types: [], effects: [], autoOff: true, state: 'disabled', na: false },
          cursor: { types: [], effects: [], autoOff: false, state: 'none', na: false },
          generic: { types: [], effects: [], autoOff: false, state: 'none', na: false },
        },
      }],
    };
    const richOverview: OverviewResponse = {
      ...overview,
      hosts: [
        ...overview.hosts,
        { id: 'cursor', label: 'Cursor', level: 3, running: false, virtual: false, notDetected: false, activation: 'Hook' },
        { id: 'generic', label: '通用', level: 1, running: false, virtual: false, notDetected: false, activation: '规则文件' },
      ],
      plugins: [{
        id: 'alpha', name: 'Alpha', version: '1.0.0', description: 'demo', source: 'user',
        capabilities: [], hasPage: false, state: 'installed', records: [],
        installOptions: [{ key: 'enableHooksAuto', label: '自动接入 Hook', hosts: ['claude-code'] }],
      }],
    };
    vi.mocked(dashboardApi.matrix).mockResolvedValueOnce(richMatrix);
    vi.mocked(dashboardApi.overview).mockResolvedValueOnce(richOverview);

    const { wrapper } = await mountMatrix();

    let headers = wrapper.findAll('thead th').map((th) => th.text());
    expect(headers.some((h) => h.includes('generic'))).toBe(false);
    expect(headers.some((h) => h.includes('claude-code'))).toBe(true);
    expect(wrapper.find('.hidden-note').text()).toContain('已隐藏 1 列');

    await wrapper.findAll('button').find((b) => b.text().includes('列显示'))?.trigger('click');
    const genericCheckbox = wrapper.findAll('.column-option').find((el) => el.text().includes('generic'))?.find('input');
    expect((genericCheckbox?.element as HTMLInputElement).checked).toBe(false);
    await wrapper.findAll('.column-menu button').find((b) => b.text() === '全部显示')?.trigger('click');
    expect(JSON.parse(localStorage.getItem('aimux-matrix-hidden-hosts') || '[]')).toEqual([]);
    headers = wrapper.findAll('thead th').map((th) => th.text());
    expect(headers.some((h) => h.includes('generic'))).toBe(true);
    expect(wrapper.find('.hidden-note').exists()).toBe(false);

    const cells = wrapper.findAll('tbody button.cell');
    (cells[0].element as HTMLElement).focus();
    await cells[0].trigger('keydown', { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cells[1].element);
    await cells[1].trigger('keydown', { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(cells[0].element);

    await cells[0].trigger('click');
    const autoBtn = wrapper.findAll('.cell-popover button').find((b) => b.text().includes('开启自动项并重装'));
    expect(autoBtn).toBeDefined();
    await autoBtn!.trigger('click');
    await flushPromises();

    const dialog = wrapper.findComponent({ name: 'InstallDialog' });
    expect(dialog.exists()).toBe(true);
    expect(dialog.props('modelValue')).toBe(true);
    expect(dialog.props('initialHost')).toBe('claude-code');
    expect(dialog.props('initialOptions')).toEqual({ enableHooksAuto: true });
    wrapper.unmount();
  });
});
