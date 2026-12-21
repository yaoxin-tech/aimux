import { reactive } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { DesktopUpdateCheckResponse } from '@/api/types';
import { isTauriDesktop, openDesktopInstaller } from '@/platform/desktop';

export interface UpdateCheckResult {
  current: string;
  latest: string | null;
  hasUpdate: boolean;
  channel: string;
  notes: string[];
  canRun: boolean;
}

export interface DesktopUpdateState {
  checked: boolean;
  configured: boolean;
  hasUpdate: boolean;
  latest: string | null;
  notes: string[];
  manifestUrl: string;
  installerKind: 'nsis' | 'msi' | null;
  installerUrl: string | null;
  downloadable: boolean;
  error: string;
}

export const updateState = reactive({
  checking: false,
  lastCheckedAt: '',
  current: '',
  latest: null as string | null,
  notes: [] as string[],
  error: '',
  desktop: {
    checked: false,
    configured: false,
    hasUpdate: false,
    latest: null,
    notes: [],
    manifestUrl: '',
    installerKind: null,
    installerUrl: null,
    downloadable: false,
    error: '',
  } as DesktopUpdateState,
});

let inflight: Promise<UpdateCheckResult | null> | null = null;

export async function checkForUpdates(force = false): Promise<UpdateCheckResult | null> {
  if (inflight) return inflight;
  updateState.checking = true;
  updateState.error = '';
  inflight = (async () => {
    try {
      const [settings, desktopRelease] = await Promise.all([
        dashboardApi.settings(),
        dashboardApi.desktopUpdateCheck(force).catch((err: unknown): DesktopUpdateCheckResponse => ({
          ok: false,
          configured: false,
          currentVersion: '',
          hasUpdate: false,
          error: err instanceof Error ? err.message : '桌面更新检查失败',
        })),
      ]);
      const isDesktopInstall = settings.updates.installMethod === 'desktop';
      updateState.current = settings.meta.version;
      updateState.desktop = {
        checked: true,
        configured: Boolean(desktopRelease.configured),
        hasUpdate: Boolean(desktopRelease.hasUpdate),
        latest: desktopRelease.latest || null,
        notes: desktopRelease.notes || [],
        manifestUrl: desktopRelease.manifestUrl || '',
        installerKind: desktopRelease.installerKind || null,
        installerUrl: desktopRelease.installerUrl || desktopRelease.msiUrl || null,
        downloadable: Boolean(desktopRelease.downloadable),
        error: desktopRelease.error || '',
      };
      const cliHasUpdate = !isDesktopInstall && Boolean(settings.updates.latest);
      updateState.latest = desktopRelease.hasUpdate && desktopRelease.latest
        ? desktopRelease.latest
        : cliHasUpdate ? settings.updates.latest : updateState.latest;
      updateState.notes = desktopRelease.hasUpdate && desktopRelease.notes?.length
        ? desktopRelease.notes
        : cliHasUpdate ? settings.updates.notes || [] : [];
      updateState.lastCheckedAt = new Date().toISOString();
      return {
        current: settings.meta.version,
        latest: updateState.latest,
        hasUpdate: Boolean(desktopRelease.hasUpdate || cliHasUpdate),
        channel: isDesktopInstall ? 'desktop' : settings.updates.channel,
        notes: updateState.notes,
        canRun: settings.updates.canRun,
      };
    } catch (err) {
      updateState.error = err instanceof Error ? err.message : '检查更新失败';
      return null;
    } finally {
      updateState.checking = false;
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * Downloads the cached manifest installer entry with streaming SHA256 verification.
 * Inside Tauri it hands the file to the native shell; in a plain browser it
 * still completes the verified download and returns the local path as fallback.
 */
export async function downloadAndInstallDesktopUpdate(): Promise<{ ok: boolean; file?: string; error?: string }> {
  const downloaded = await dashboardApi.desktopUpdateDownload();
  if (!downloaded.ok || !downloaded.file) {
    return { ok: false, error: downloaded.error || '安装包下载或校验失败' };
  }
  if (!isTauriDesktop()) {
    return { ok: true, file: downloaded.file, error: '安装包已下载并通过校验，请复制安装包路径后双击运行（在桌面客户端窗口中可自动唤起安装）' };
  }
  const launched = await openDesktopInstaller(downloaded.file);
  if (!launched) {
    return { ok: true, file: downloaded.file, error: '安装包已校验并保存，可手动双击运行' };
  }
  return { ok: true, file: downloaded.file };
}
