import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import MaintenancePage from './MaintenancePage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import { updateState } from '@/stores/update';
import { isTauriDesktop, revealDesktopFile } from '@/platform/desktop';
import type { HostBackupItem, SettingsResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    settings: vi.fn(),
    saveAutoUpdate: vi.fn(),
    saveLogRetention: vi.fn(),
    safeModeStatus: vi.fn(),
    enableSafeMode: vi.fn(),
    restoreSafeMode: vi.fn(),
    backups: vi.fn(),
    restoreBackup: vi.fn(),
    selfUpdate: vi.fn(),
    desktopUpdateCheck: vi.fn(),
    desktopUpdateDownload: vi.fn(),
  },
}));

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  desktopInvoke: vi.fn(async () => null),
  openDesktopInstaller: vi.fn(),
  revealDesktopFile: vi.fn(),
}));

const baseSettings: SettingsResponse = {
  ok: true,
  generatedAt: '2026-12-18T00:00:00.000Z',
  meta: { version: '0.6.0', port: 4783, home: 'C:\\tmp\\aimux', configFile: 'C:\\tmp\\aimux\\config.json', projectDir: 'D:\\work' },
  dashboard: { enabled: true, host: '127.0.0.1', configuredPort: 4783, openOnStart: true },
  updates: {
    registryUrl: 'https://registry.npmjs.org',
    channel: 'latest',
    officialRepo: '',
    pluginsAutoUpdate: ['token-saver'],
    latest: null,
    notes: [],
    canRun: false,
    command: 'git pull',
  },
  plugins: [
    { id: 'token-saver', name: 'Token Saver' },
    { id: 'flow-runner', name: 'Flow Runner' },
  ],
  profiles: [],
  logs: { retentionDays: 7 },
  safety: { enabledRecords: 2, disabledRecords: 1 },
};

const backups: HostBackupItem[] = [
  { id: 'b1', file: 'C:\\Users\\demo\\.claude\\settings.json', backupName: 'settings.json.aimux-bak-1', host: 'claude-code', createdAt: '2026-12-18T01:00:00.000Z', size: 1024, exists: true },
  { id: 'b2', file: 'C:\\Users\\demo\\.zcode\\cli\\config.json', backupName: 'config.json.aimux-bak-2', host: 'zcode', createdAt: '2026-12-17T01:00:00.000Z', size: 2048, exists: true },
];

describe('MaintenancePage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    Element.prototype.scrollIntoView = vi.fn();
    updateState.lastCheckedAt = '';
    updateState.desktop = {
      checked: false, configured: false, hasUpdate: false, latest: null, notes: [],
      manifestUrl: '', installerKind: null, installerUrl: null, downloadable: false, error: '',
    };
    vi.mocked(isTauriDesktop).mockReturnValue(false);
    vi.mocked(dashboardApi.settings).mockResolvedValue(baseSettings);
    vi.mocked(dashboardApi.safeModeStatus).mockResolvedValue({ ok: true, active: false, count: 0 });
    vi.mocked(dashboardApi.backups).mockResolvedValue({ ok: true, backups });
    vi.mocked(dashboardApi.saveAutoUpdate).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.saveLogRetention).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.enableSafeMode).mockResolvedValue({ ok: true, disabled: 2, total: 3 });
    vi.mocked(dashboardApi.restoreSafeMode).mockResolvedValue({ ok: true, restored: 2, total: 2 });
    vi.mocked(dashboardApi.restoreBackup).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({ ok: true, configured: false, currentVersion: '0.6.0', hasUpdate: false });
  });

  it('saves explicit auto-update whitelist, lengthens retention without destructive prompt, and confirms safe mode', async () => {
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('非内置插件');
    expect(wrapper.text()).not.toContain('第三方仓库插件');

    const boxes = wrapper.findAll('.whitelist-grid input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect((boxes[0].element as HTMLInputElement).checked).toBe(true);
    await boxes[1].setValue(true);
    await wrapper.findAll('button').find((b) => b.text() === '保存白名单')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveAutoUpdate).toHaveBeenCalledWith(['token-saver', 'flow-runner']);

    await wrapper.find('select[aria-label="日志保留天数"]').setValue(30);
    const retentionCard = wrapper.find('.retention-card');
    await retentionCard.findAll('button').find((b) => b.text() === '保存')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveLogRetention).toHaveBeenCalledWith(30);
    expect(wrapper.text()).not.toContain('缩短日志保留周期');

    await wrapper.findAll('button').find((b) => b.text().includes('进入安全模式'))?.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '快照并停用全部宿主接入')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.enableSafeMode).toHaveBeenCalledTimes(1);
    expect(useToast().toasts.some((t) => t.title === '已进入安全模式')).toBe(true);
    wrapper.unmount();
  });

  it('requires confirmation before shortening log retention and shows cutoff date', async () => {
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.find('select[aria-label="日志保留天数"]').setValue(3);
    await wrapper.find('.retention-card').findAll('button').find((b) => b.text() === '保存')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.saveLogRetention).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('缩短日志保留周期');
    expect(wrapper.text()).toContain('之前的整日日志文件');

    await wrapper.findAll('button').find((b) => b.text() === '确认缩短并清理')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveLogRetention).toHaveBeenCalledWith(3);
    wrapper.unmount();
  });

  it('shows backup load errors with retry instead of pretending there are no backups, and previews restore scope', async () => {
    vi.mocked(dashboardApi.backups).mockRejectedValueOnce(new Error('EACCES: permission denied'));
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('备份列表加载失败');
    expect(wrapper.text()).toContain('EACCES: permission denied');
    expect(wrapper.text()).not.toContain('暂无 *.aimux-bak-* 备份');

    await wrapper.findAll('button').find((b) => b.text() === '重试')?.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('.backup-row')).toHaveLength(2);

    await wrapper.find('select[aria-label="按宿主筛选备份"]').setValue('zcode');
    expect(wrapper.findAll('.backup-row')).toHaveLength(1);

    await wrapper.find('.backup-row').findAll('button').find((b) => b.text() === '恢复此版本')?.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('宿主与范围');
    expect(wrapper.text()).toContain('用户级配置');
    expect(wrapper.text()).toContain('config.json.aimux-bak-2');

    await wrapper.findAll('button').find((b) => b.text() === '确认覆盖并恢复')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.restoreBackup).toHaveBeenCalledWith('b2');
    wrapper.unmount();
  });

  it('auto-checks updates on entry, scrolls and highlights ?focus=update, and restores safe mode snapshot', async () => {
    vi.mocked(dashboardApi.safeModeStatus).mockResolvedValue({ ok: true, active: true, savedAt: '2026-12-18T02:00:00.000Z', count: 2 });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/maintenance', component: MaintenancePage }],
    });
    await router.push('/maintenance?focus=update');
    await router.isReady();

    const wrapper = mount(MaintenancePage, { global: { plugins: [router], stubs: { teleport: true } } });
    await flushPromises();

    expect(dashboardApi.desktopUpdateCheck).toHaveBeenCalledWith(false);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(wrapper.find('.update-card').classes()).toContain('update-highlight');

    await wrapper.findAll('button').find((b) => b.text().includes('退出安全模式并恢复'))?.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('将按进入安全模式前的快照，重新启用 2 条宿主接入记录');
    await wrapper.findAll('button').find((b) => b.text() === '按快照恢复启用状态')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.restoreSafeMode).toHaveBeenCalledTimes(1);
    expect(useToast().toasts.some((t) => t.title === '已退出安全模式')).toBe(true);
    wrapper.unmount();
  });

  it('checks desktop and CLI updates and opens the CLI self-update confirmation when available', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(dashboardApi.settings).mockResolvedValue({
      ...baseSettings,
      updates: { ...baseSettings.updates, latest: '0.7.0', canRun: true, command: 'npm i -g aimux@latest' },
    });
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text().includes('检查更新'))?.trigger('click');
    await flushPromises();
    expect(dashboardApi.desktopUpdateCheck).toHaveBeenCalledWith(true);
    expect(wrapper.text()).toContain('未配置桌面更新清单');

    await wrapper.findAll('button').find((b) => b.text() === '更新客户端')?.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '确认更新')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.selfUpdate).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('presents desktop-installed builds as Windows app updates instead of npm channel or git pull', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(dashboardApi.settings).mockResolvedValue({
      ...baseSettings,
      updates: {
        ...baseSettings.updates,
        installMethod: 'desktop',
        registryUrl: '',
        channel: '',
        command: '',
      },
    });
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true,
      configured: true,
      currentVersion: '0.6.0',
      latest: '0.6.0',
      hasUpdate: false,
      manifestUrl: 'https://github.com/yaoxin-tech/aimux/releases/latest/download/desktop-manifest.json',
      installerKind: 'nsis',
      installerUrl: 'https://github.com/yaoxin-tech/aimux/releases/latest/download/aimux_0.6.0_x64-setup.exe',
      downloadable: false,
    });
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('Windows 桌面版 · GitHub Releases 更新');
    expect(wrapper.text()).toContain('桌面安装包（NSIS）');
    expect(wrapper.text()).toContain('桌面客户端已是最新版本（v0.6.0）');
    expect(wrapper.text()).not.toContain('registry.npmjs.org');
    expect(wrapper.text()).not.toContain('git pull');
    expect(wrapper.text()).not.toContain('通道 latest');
    expect(wrapper.findAll('button').some((b) => b.text() === '更新客户端')).toBe(false);
    wrapper.unmount();
  });

  it('warns about unconfigured update source instead of claiming up-to-date on legacy desktop installs', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(dashboardApi.settings).mockResolvedValue({
      ...baseSettings,
      meta: { ...baseSettings.meta, version: '0.1.0' },
      updates: {
        ...baseSettings.updates,
        installMethod: 'desktop',
        registryUrl: '',
        channel: '',
        command: '',
      },
    });
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true,
      configured: false,
      currentVersion: '0.1.0',
      hasUpdate: false,
    });
    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text().includes('检查更新'))?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('未配置更新源');
    expect(wrapper.text()).not.toContain('已是最新');
    expect(wrapper.text()).toContain('覆盖安装一次');
    const toasts = useToast().toasts;
    expect(toasts.some((t) => t.title === '未配置桌面更新源')).toBe(true);
    expect(toasts.some((t) => t.title?.includes('当前已是最新版本'))).toBe(false);
    wrapper.unmount();
  });

  it('reports MSI launch failure honestly and offers reveal-in-folder fallback', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true,
      configured: true,
      currentVersion: '0.6.0',
      hasUpdate: true,
      latest: '0.7.0',
      notes: [],
      msiUrl: 'https://example.com/aimux_0.7.0.msi',
      downloadable: true,
    });
    vi.mocked(dashboardApi.desktopUpdateDownload).mockResolvedValue({
      ok: true,
      file: 'C:\\tmp\\aimux\\updates\\aimux_0.7.0.msi',
    });
    const { openDesktopInstaller } = await import('@/platform/desktop');
    vi.mocked(openDesktopInstaller).mockResolvedValue(false);

    const wrapper = mount(MaintenancePage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text().includes('下载并安装 v0.7.0'))?.trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '确认下载并安装')?.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('安装包已就绪，未能自动唤起安装程序');
    expect(useToast().toasts.some((t) => t.tone === 'warning' && t.title === '未能自动启动安装程序')).toBe(true);

    await wrapper.findAll('button').find((b) => b.text().includes('打开所在文件夹'))?.trigger('click');
    expect(revealDesktopFile).toHaveBeenCalledWith('C:\\tmp\\aimux\\updates\\aimux_0.7.0.msi');
    wrapper.unmount();
  });
});
