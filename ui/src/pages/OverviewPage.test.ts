import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import OverviewPage from './OverviewPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    pluginAction: vi.fn(),
    previewInstall: vi.fn(),
    install: vi.fn(),
    syncBuiltins: vi.fn(),
  },
}));

const overview: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'D:\\proj' },
  counts: { plugins: 2, installedPlugins: 1, installedRecords: 1, skills: 3, mcp: 1, prompts: 2, repositories: 0 },
  plugins: [],
  hosts: [
    { id: 'claude-code', label: 'Claude Code', level: 1, running: false, virtual: false, notDetected: false, activation: 'Hook' },
  ],
  attention: [{
    kind: 'repair',
    tone: 'warning',
    pluginId: 'token-saver',
    host: 'claude-code',
    scope: 'user',
    title: 'token-saver 在 claude-code/user 的安装需要修复',
    detail: '缺失 1 项效果：claude-hook PostToolUse',
  }],
  recentLogs: [],
};

async function mountPage(initial = '/overview') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push(initial);
  await router.isReady();
  const wrapper = mount(OverviewPage, {
    global: { plugins: [router], stubs: { teleport: true } },
  });
  await flushPromises();
  return { wrapper, router };
}

describe('OverviewPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overview);
    vi.mocked(dashboardApi.pluginAction).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.previewInstall).mockResolvedValue({
      ok: true,
      blocked: null,
      effects: [{ type: 'claude-hook', desc: 'PostToolUse → ~/.claude/settings.json' }],
      diffs: [{
        action: 'modify',
        file: 'C:\\Users\\me\\.claude\\settings.json',
        added: 3,
        removed: 0,
        lines: [{ kind: 'add', text: '"PostToolUse": []' }],
      }],
    });
  });

  it('previews host config overwrite and requires confirmation before repairing', async () => {
    const { wrapper } = await mountPage();

    const repairBtn = wrapper.findAll('button').find((b) => b.text().trim() === '一键修复');
    expect(repairBtn).toBeDefined();
    await repairBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.previewInstall).toHaveBeenCalledWith('token-saver', 'claude-code', { scope: 'user' });
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('重新生成并覆盖');
    expect(wrapper.text()).toContain('Claude Code');
    expect(wrapper.text()).toContain('PostToolUse → ~/.claude/settings.json');
    expect(wrapper.text()).toContain('1 个配置文件变更');
    expect(wrapper.find('.diff-toggle').attributes('aria-label')).toBe('收起 Diff');
    expect(wrapper.find('.diff-toggle').text()).toContain('收起');
    expect(wrapper.text()).toContain('+ "PostToolUse": []');
    // Secondary drill-down action next to the single primary action
    await wrapper.findAll('.todo-actions button').find((b) => b.text().trim() === '在矩阵查看')?.trigger('click');
    await flushPromises();
    expect(wrapper.vm.$route.fullPath).toBe('/matrix?filter=attention');

    const confirmBtn = wrapper.findAll('button').find((b) => b.text().trim() === '确认修复');
    expect(confirmBtn).toBeDefined();
    await confirmBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('token-saver', 'upgrade', { host: 'claude-code', scope: 'user' });
    expect(dashboardApi.overview).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('确认修复');
  });

  it('keeps repair cancellable and warns when diff preview cannot be generated', async () => {
    vi.mocked(dashboardApi.previewInstall).mockRejectedValueOnce(new Error('宿主配置不可读'));
    const { wrapper } = await mountPage();

    await wrapper.findAll('button').find((b) => b.text().trim() === '一键修复')?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('未能生成完整 Diff 预览');
    expect(wrapper.text()).toContain('宿主配置不可读');
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();

    await wrapper.findAll('button').find((b) => b.text().trim() === '取消')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.find('.app-dialog').exists()).toBe(false);
  });

  it('makes stat cards, plugin rows and recent activity rows drill down to filtered views', async () => {
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ...overview,
      attention: [],
      plugins: [{
        id: 'token-saver', name: 'Token 节省', version: '1.0.0', description: '', source: 'user',
        capabilities: [], hasPage: true, state: 'installed', installOptions: [],
        records: [{ host: 'claude-code', scope: 'user', enabled: true, version: '1.0.0' }],
      }],
      recentLogs: [
        { ts: '2026-12-18T01:00:00.000Z', level: 'error', src: 'claude-hook', msg: 'hook failed' },
        { ts: '2026-12-18T00:59:00.000Z', level: 'info', src: 'acp-bridge', msg: 'session started' },
      ],
    });
    const { wrapper } = await mountPage();

    expect(wrapper.find('a.stat-card[href="/plugins?filter=installed"]').exists()).toBe(true);
    expect(wrapper.find('a.stat-card[href="/installed"]').exists()).toBe(true);
    expect(wrapper.find('a.stat-card[href="/skills"]').exists()).toBe(true);
    expect(wrapper.find('a.stat-card[href="/mcp"]').exists()).toBe(true);
    expect(wrapper.find('a.stat-card a.inline-link[href="/prompts"]').exists()).toBe(true);
    expect(wrapper.find('a.plugin-summary-row[href="/plugin/token-saver"]').exists()).toBe(true);

    const activities = wrapper.findAll('a.activity-row');
    expect(activities).toHaveLength(2);
    expect(activities[0].attributes('href')).toBe('/logs?level=error&range=7d');
    expect(activities[1].attributes('href')).toBe('/logs?src=acp-bridge&range=7d');

    await activities[0].trigger('click');
    await flushPromises();
    expect(wrapper.vm.$route.fullPath).toBe('/logs?level=error&range=7d');
  });

  it('offers a retry button when the full-page load fails', async () => {
    vi.mocked(dashboardApi.overview)
      .mockRejectedValueOnce(new Error('服务未启动'))
      .mockResolvedValueOnce(overview);
    const { wrapper } = await mountPage();

    expect(wrapper.text()).toContain('总览加载失败');
    expect(wrapper.text()).toContain('服务未启动');
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试');
    expect(retry).toBeDefined();

    await retry!.trigger('click');
    await flushPromises();
    expect(dashboardApi.overview).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('待处理中心');
  });

  it('routes error todos to error logs and syncs builtin configs on click', async () => {
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ...overview,
      sync: { builtinRecords: 3, builtinPlugins: 2 },
      attention: [{
        kind: 'errors',
        tone: 'danger',
        title: '最近 24 小时有 1 条错误日志',
        detail: 'hook failed',
      }],
    });
    vi.mocked(dashboardApi.syncBuiltins).mockResolvedValue({ ok: true, total: 2, synced: 2, remaining: 0, notes: [] });

    const { wrapper, router } = await mountPage();

    expect(wrapper.text()).toContain('2 个内置插件（3 条宿主记录）的 Hook / 技能 / 配置尚未重放');
    const logBtn = wrapper.findAll('.todo-actions button').find((b) => b.text().trim() === '查看错误日志');
    expect(logBtn).toBeDefined();
    expect(logBtn!.findAll('svg').length).toBe(1);
    await logBtn!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/logs?level=error&range=24h');

    const syncBtn = wrapper.findAll('button').find((b) => b.text().includes('一键同步内置配置'));
    expect(syncBtn).toBeDefined();
    await syncBtn!.trigger('click');
    await flushPromises();

    expect(dashboardApi.syncBuiltins).toHaveBeenCalledTimes(1);
    expect(dashboardApi.overview).toHaveBeenCalledTimes(2);
  });
});
