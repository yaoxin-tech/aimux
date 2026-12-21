import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardApi } from '@/api/dashboard';
import { isTauriDesktop, openDesktopInstaller } from '@/platform/desktop';
import { checkForUpdates, downloadAndInstallDesktopUpdate, updateState } from './update';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    settings: vi.fn(),
    desktopUpdateCheck: vi.fn(),
    desktopUpdateDownload: vi.fn(),
  },
}));

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  desktopInvoke: vi.fn(async () => null),
  openDesktopInstaller: vi.fn(async () => true),
}));

const settings = {
  ok: true as const,
  generatedAt: '2026-12-18T00:00:00.000Z',
  meta: { version: '0.6.0', port: 4783, home: 'C:\\aimux', configFile: 'C:\\aimux\\config.json', projectDir: 'D:\\work' },
  dashboard: { enabled: true, host: '127.0.0.1', configuredPort: 4783, openOnStart: true },
  updates: {
    registryUrl: 'https://registry.npmjs.org', channel: 'latest', officialRepo: '',
    pluginsAutoUpdate: [], latest: null, notes: [], canRun: false, command: 'git pull',
  },
  plugins: [],
  profiles: [],
};

describe('update store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateState.desktop.checked = false;
    updateState.latest = null;
    vi.mocked(isTauriDesktop).mockReturnValue(false);
    vi.mocked(dashboardApi.settings).mockResolvedValue(settings);
  });

  it('surfaces unconfigured desktop channel neutrally without inventing an update', async () => {
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true, configured: false, currentVersion: '0.6.0', hasUpdate: false,
    });
    const result = await checkForUpdates(true);
    expect(result?.hasUpdate).toBe(false);
    expect(updateState.desktop.checked).toBe(true);
    expect(updateState.desktop.configured).toBe(false);
    expect(dashboardApi.desktopUpdateCheck).toHaveBeenCalledWith(true);
  });

  it('prefers a newer SHA256-verifiable desktop MSI release when available', async () => {
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true, configured: true, currentVersion: '0.6.0', latest: '0.7.0', hasUpdate: true,
      notes: ['新增快捷唤起'], msiUrl: 'https://example.com/aimux_0.7.0.msi', downloadable: true,
    });
    const result = await checkForUpdates(true);
    expect(result?.latest).toBe('0.7.0');
    expect(result?.hasUpdate).toBe(true);
    expect(updateState.desktop.downloadable).toBe(true);
  });

  it('ignores npm registry hints when the backend runs as an installed desktop app', async () => {
    vi.mocked(dashboardApi.settings).mockResolvedValue({
      ...settings,
      updates: { ...settings.updates, installMethod: 'desktop', latest: '9.9.9', channel: '', registryUrl: '', command: '' },
    });
    vi.mocked(dashboardApi.desktopUpdateCheck).mockResolvedValue({
      ok: true, configured: true, currentVersion: '0.6.0', latest: '0.6.0', hasUpdate: false,
      manifestUrl: 'https://github.com/acme/aimux/releases/latest/download/desktop-manifest.json',
      installerKind: 'nsis', installerUrl: 'https://example.com/aimux_0.6.0_x64-setup.exe', downloadable: false,
    });
    const result = await checkForUpdates(true);
    expect(result?.hasUpdate).toBe(false);
    expect(result?.latest).toBeNull();
    expect(result?.channel).toBe('desktop');
    expect(updateState.desktop.installerKind).toBe('nsis');
  });

  it('downloads and verifies in browser with path fallback, and launches installer in desktop', async () => {
    vi.mocked(dashboardApi.desktopUpdateDownload).mockResolvedValue({
      ok: true, file: 'C:\\aimux\\updates\\aimux_0.7.0_x64.msi', version: '0.7.0',
    });
    const browserAttempt = await downloadAndInstallDesktopUpdate();
    expect(browserAttempt.ok).toBe(true);
    expect(browserAttempt.file).toBe('C:\\aimux\\updates\\aimux_0.7.0_x64.msi');
    expect(browserAttempt.error).toContain('复制安装包路径');
    expect(openDesktopInstaller).not.toHaveBeenCalled();

    vi.mocked(isTauriDesktop).mockReturnValue(true);
    const desktopAttempt = await downloadAndInstallDesktopUpdate();
    expect(desktopAttempt.ok).toBe(true);
    expect(desktopAttempt.error).toBeUndefined();
    expect(openDesktopInstaller).toHaveBeenCalledWith('C:\\aimux\\updates\\aimux_0.7.0_x64.msi');
  });
});
