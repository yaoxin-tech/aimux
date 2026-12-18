import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import HostsPage from './HostsPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { ForeignItem, OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    foreign: vi.fn(),
    adoptForeign: vi.fn(),
    unadoptForeign: vi.fn(),
    removeForeign: vi.fn(),
    pluginAction: vi.fn(),
  },
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 3, installedPlugins: 2, installedRecords: 3, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  hosts: [
    { id: 'claude-code', label: 'Claude Code', level: 1, running: true, virtual: false, notDetected: false, activation: 'Hook 自动触发' },
    { id: 'acp', label: 'ACP 桥', level: 2, running: false, virtual: true, notDetected: false, activation: '' },
    { id: 'cursor', label: 'Cursor', level: 3, running: false, virtual: false, notDetected: false, activation: '' },
    { id: 'windsurf', label: 'Windsurf', level: 0, running: false, virtual: false, notDetected: true, activation: '' },
  ],
  plugins: [
    {
      id: 'alpha', name: 'Alpha', version: '1.2.0', description: '', source: 'user',
      capabilities: [], installOptions: [], hasPage: false, state: 'installed',
      records: [
        { host: 'claude-code', scope: 'user', enabled: true, version: '1.2.0' },
        { host: 'acp', scope: 'user', enabled: false, version: '1.2.0' },
      ],
    },
    {
      id: 'beta', name: 'Beta', version: '2.0.0', description: '', source: 'user',
      capabilities: [], installOptions: [], hasPage: false, state: 'repair',
      records: [{ host: 'claude-code', scope: 'user', enabled: true, version: '1.9.0' }],
    },
    {
      id: 'gamma', name: 'Gamma', version: '1.0.0', description: '', source: 'user',
      capabilities: [], installOptions: [], hasPage: false, state: 'available', records: [],
    },
  ],
  attention: [],
  recentLogs: [],
};

const foreignItems: ForeignItem[] = [
  {
    id: 'f-hook', kind: 'claude-hook', name: 'custom-hook (user)', detail: 'PostToolUse → node check.js',
    location: 'C:\\Users\\me\\.claude\\settings.json', owned: false, removable: true, adoptable: true,
  },
  {
    id: 'f-shim', kind: 'orphan-shim', name: 'gemini-shim', detail: '未被引用的命令转接脚本',
    location: 'C:\\Users\\me\\.aimux\\shims\\gemini.cmd', owned: false, removable: true, adoptable: false,
  },
  {
    id: 'f-skill', kind: 'skill', name: 'my-skill', detail: '含 SKILL.md',
    location: 'C:\\Users\\me\\.claude\\skills\\my-skill', owned: false, removable: true, adoptable: false,
  },
  {
    id: 'f-plugin', kind: 'claude-plugin-source', name: 'third-party-market', detail: '第三方插件市场',
    location: 'C:\\Users\\me\\.claude\\plugins\\market.json', owned: false, removable: false, adoptable: false,
  },
];

async function mountHosts(initial = '/hosts') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push(initial);
  await router.isReady();
  const wrapper = mount(HostsPage, {
    global: { plugins: [router], stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('HostsPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    localStorage.clear();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.foreign).mockResolvedValue({ ok: true, generatedAt: '2026-12-18T00:00:00.000Z', items: foreignItems });
    vi.mocked(dashboardApi.adoptForeign).mockResolvedValue({ ok: true, id: 'adopted-f-hook' });
    vi.mocked(dashboardApi.unadoptForeign).mockResolvedValue({ ok: true, id: 'adopted-f-hook', removed: 1 });
    vi.mocked(dashboardApi.removeForeign).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.pluginAction).mockResolvedValue({ ok: true });
  });

  it('shows human-readable level names, per-host plugin/issue counts and quick action links', async () => {
    const { wrapper, router } = await mountHosts();
    const cards = wrapper.findAll('.host-card');
    expect(cards).toHaveLength(3); // undetected hidden by default

    expect(cards[0].text()).toContain('完整接管');
    expect(cards[0].text()).not.toContain('L1');
    expect(cards[0].find('.host-stats').text()).toContain('2 已装插件');
    expect(cards[0].find('.host-stats').text()).toContain('1 异常');

    expect(cards[1].text()).toContain('配置同步');
    expect(cards[1].find('.host-stats').text()).toContain('1 已装插件');
    expect(cards[1].find('.host-stats').text()).toContain('1 异常');

    expect(cards[2].text()).toContain('轻量接入');
    expect(cards[2].find('.host-stats').text()).toContain('0 已装插件');
    expect(cards[2].find('.host-stats').text()).toContain('0 异常');

    const actions = cards[0].findAll('.host-actions button');
    await actions.find((b) => b.text().includes('查看矩阵'))?.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/matrix?host=claude-code');

    await cards[0].findAll('.host-actions button').find((b) => b.text().includes('安装插件'))?.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/plugins?host=claude-code');

    await cards[0].findAll('.host-actions button').find((b) => b.text().includes('编辑配置'))?.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/installed?from=hosts&host=claude-code');

    // Toggling undetected hosts syncs to URL query and reveals fallback level label
    await wrapper.find('.switch').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.undetected).toBe('1');
    expect(wrapper.findAll('.host-card')[3].text()).toContain('仅检测');
    expect(wrapper.findAll('.host-card')[3].text()).not.toContain('L0');
  });

  it('groups unmanaged items by Hooks / Shim / Skills / 插件', async () => {
    const { wrapper } = await mountHosts();
    const groups = wrapper.findAll('.foreign-group');
    expect(groups.map((g) => g.attributes('data-group'))).toEqual(['hooks', 'shim', 'skills', 'plugins']);
    expect(groups[0].find('.group-head').text()).toContain('Hooks');
    expect(groups[1].find('.group-head').text()).toContain('Shim（兼容垫片）');
    expect(groups[2].find('.group-head').text()).toContain('Skills');
    expect(groups[3].find('.group-head').text()).toContain('插件');
    expect(groups[3].text()).toContain('仅报告');
  });

  it('previews takeover before calling adopt API and offers an explicit undo-adopt entry', async () => {
    const { wrapper } = await mountHosts();
    const adoptBtn = wrapper.findAll('button').find((b) => b.text().trim() === '接管');
    expect(adoptBtn).toBeDefined();
    await adoptBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.adoptForeign).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('接管外部配置前确认');
    expect(wrapper.text()).toContain('C:\\Users\\me\\.claude\\settings.json');
    expect(wrapper.text()).toContain('后续禁用或卸载前会自动备份原配置');

    await wrapper.findAll('button').find((b) => b.text().trim() === '确认接管')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.adoptForeign).toHaveBeenCalledWith('f-hook');
    expect(wrapper.find('.adopted-banner').exists()).toBe(true);
    expect(wrapper.find('.adopted-banner').text()).toContain('已接管「custom-hook (user)」');

    // Undo requires confirmation and explains that the original host hook is preserved
    await wrapper.findAll('.adopted-banner button').find((b) => b.text().trim() === '撤销接管')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.unadoptForeign).not.toHaveBeenCalled();
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('撤销接管「custom-hook (user)」');
    expect(wrapper.text()).toContain('不会修改或删除宿主配置中的原 Hook');

    // Choosing "保留接管" keeps the record without deleting host hooks
    await wrapper.findAll('button').find((b) => b.text().trim() === '保留接管')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.unadoptForeign).not.toHaveBeenCalled();
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.find('.adopted-banner').exists()).toBe(true);

    // Confirming undo only drops the adopted-* bookkeeping record
    await wrapper.findAll('.adopted-banner button').find((b) => b.text().trim() === '撤销接管')?.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text().trim() === '仅移除纳管记录')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.unadoptForeign).toHaveBeenCalledWith('f-hook');
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.find('.adopted-banner').exists()).toBe(false);
  });

  it('shows a retry button when loading fails', async () => {
    vi.mocked(dashboardApi.foreign).mockRejectedValueOnce(new Error('扫描失败'));
    const { wrapper } = await mountHosts();
    expect(wrapper.text()).toContain('扫描失败');
    await wrapper.findAll('button').find((b) => b.text().trim() === '重试')?.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('已识别的宿主');
    expect(dashboardApi.foreign).toHaveBeenCalledTimes(2);
  });
});
