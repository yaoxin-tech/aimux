import { reactive } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { DesktopUpdateCheckResponse } from '@/api/types';
import { desktopInvoke, isTauriDesktop, openDesktopInstaller } from '@/platform/desktop';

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
  msiUrl: string | null;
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
    msiUrl: null,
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
      // Native Tauri updater (when an endpoint + signing key are configured).
      if (isTauriDesktop()) {
        const native = await desktopInvoke<{ version?: string } | null>('plugin:updater|check').catch(() => null);
        if (native?.version) {
          updateState.latest = native.version;
        }
      }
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
      updateState.current = settings.meta.version;
      updateState.desktop = {
        checked: true,
        configured: Boolean(desktopRelease.configured),
        hasUpdate: Boolean(desktopRelease.hasUpdate),
        latest: desktopRelease.latest || null,
        notes: desktopRelease.notes || [],
        msiUrl: desktopRelease.msiUrl || null,
        downloadable: Boolean(desktopRelease.downloadable),
        error: desktopRelease.error || '',
      };
      updateState.latest = desktopRelease.hasUpdate && desktopRelease.latest
        ? desktopRelease.latest
        : settings.updates.latest || updateState.latest;
      updateState.notes = desktopRelease.hasUpdate && desktopRelease.notes?.length
        ? desktopRelease.notes
        : settings.updates.notes || [];
      updateState.lastCheckedAt = new Date().toISOString();
      return {
        current: settings.meta.version,
        latest: updateState.latest,
        hasUpdate: Boolean(updateState.latest && updateState.latest !== settings.meta.version),
        channel: settings.updates.channel,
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
 * Downloads the cached MSI manifest entry with streaming SHA256 verification,
 * then hands the verified file to the native shell (`msiexec /i` + exit).
 */
export async function downloadAndInstallDesktopUpdate(): Promise<{ ok: boolean; file?: string; error?: string }> {
  if (!isTauriDesktop()) return { ok: false, error: '仅桌面客户端支持直接唤起 MSI 安装' };
  const downloaded = await dashboardApi.desktopUpdateDownload();
  if (!downloaded.ok || !downloaded.file) {
    return { ok: false, error: downloaded.error || '安装包下载或校验失败' };
  }
  const launched = await openDesktopInstaller(downloaded.file);
  if (!launched) {
    return { ok: true, file: downloaded.file, error: '安装包已校验并保存，可手动双击运行' };
  }
  return { ok: true, file: downloaded.file };
}
