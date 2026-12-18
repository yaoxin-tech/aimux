import type { ContentWidth, DensityMode, MotionMode, SidebarMode, ThemeMode } from '@/stores/preferences';

export interface DesktopPrefs {
  theme?: ThemeMode;
  sidebarCollapsed?: boolean;
  sidebarMode?: SidebarMode;
  density?: DensityMode;
  contentWidth?: ContentWidth;
  motion?: MotionMode;
  launcherShortcut?: string;
  onboarded?: boolean;
  lastSeenVersion?: string;
  paletteRecent?: string[];
  clipboardIgnored?: string[];
  traySeenErrorTs?: string;
  matrixHiddenHosts?: string[];
}

export interface TrayAlertItem {
  title: string;
  detail?: string;
}

export interface DesktopInfo {
  version: string;
  platform: string;
  exePath: string;
  launcherShortcut: string;
  launcherShortcutRegistered: boolean;
  launcherShortcutConflict?: string | null;
  deeplinkRegistered: boolean;
  autostartEnabled: boolean;
  startMinimized: boolean;
}

export interface ShortcutUpdateResult {
  ok: boolean;
  shortcut: string;
  registered: boolean;
  conflict?: string | null;
  error?: string | null;
}

export interface AutostartResult {
  ok: boolean;
  enabled: boolean;
  error?: string | null;
}

interface TauriInternals {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function tauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  return internals && typeof internals.invoke === 'function' ? internals : null;
}

/**
 * True when rendered inside the native Tauri management shell.
 * Uses the always-injected `__TAURI_INTERNALS__` bridge so the web UI keeps
 * zero runtime npm dependencies and works unchanged in a normal browser.
 */
export function isTauriDesktop(): boolean {
  return tauriInternals() !== null;
}

/** Invoke a native shell command, returning null when running in a plain browser. */
export async function desktopInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const internals = tauriInternals();
  if (!internals) return null;
  try {
    return await internals.invoke<T>(cmd, args);
  } catch (err) {
    console.warn(`[aimux-desktop] IPC ${cmd} failed:`, err);
    return null;
  }
}

export async function loadDesktopPrefs(): Promise<DesktopPrefs | null> {
  return desktopInvoke<DesktopPrefs>('get_ui_prefs');
}

export function saveDesktopPrefs(prefs: DesktopPrefs): void {
  const internals = tauriInternals();
  if (!internals) return;
  void internals.invoke('set_ui_prefs', { prefs }).catch((err) => {
    // Browser preview or read-only config dir: localStorage remains the fallback,
    // but never hide ACL/IPC regressions silently.
    console.warn('[aimux-desktop] IPC set_ui_prefs failed:', err);
  });
}

export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close';

export async function controlDesktopWindow(action: WindowControlAction): Promise<boolean> {
  const internals = tauriInternals();
  if (!internals) return false;
  try {
    await internals.invoke('window_control', { action });
    return true;
  } catch (err) {
    console.warn('[aimux-desktop] IPC window_control failed:', err);
    return false;
  }
}

/** Restart the local sidecar from the native shell (shows the boot/recovery screen while starting). */
export function restartDesktopDashboard(): void {
  void desktopInvoke('restart_dashboard');
}

/** Fully exit the native desktop shell and stop its managed sidecar. */
export function quitDesktopApp(): void {
  void desktopInvoke('quit_app');
}

export function hideDesktopLauncher(): void {
  void desktopInvoke('hide_launcher');
}

export function toggleDesktopLauncher(): void {
  void desktopInvoke('toggle_launcher');
}

/** Read plain text from the OS clipboard via the native shell (no WebView focus prompt). */
export async function readDesktopClipboard(): Promise<string> {
  const native = await desktopInvoke<string>('read_clipboard_text');
  if (typeof native === 'string') return native;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }
  return '';
}

export function getDesktopInfo(): Promise<DesktopInfo | null> {
  return desktopInvoke<DesktopInfo>('get_desktop_info');
}

/** Explicit user action only: registers or removes HKCU\Software\Classes\aimux. */
export function setDesktopDeepLink(enabled: boolean): Promise<boolean | null> {
  return desktopInvoke<boolean>('set_deeplink_enabled', { enabled });
}

/** Explicit user action only: rebinds the global launcher shortcut (rolls back on conflict). */
export function setDesktopLauncherShortcut(shortcut: string): Promise<ShortcutUpdateResult | null> {
  return desktopInvoke<ShortcutUpdateResult>('set_launcher_shortcut', { shortcut });
}

/** Explicit user action only: enables/disables Windows launch-at-login (HKCU Run). */
export function setDesktopAutostart(enabled: boolean): Promise<AutostartResult | null> {
  return desktopInvoke<AutostartResult>('set_autostart_enabled', { enabled });
}

/** Launches the SHA256-verified MSI inside $AIMUX_HOME/updates and exits the shell. */
export function openDesktopInstaller(path: string): Promise<boolean | null> {
  return desktopInvoke<boolean>('open_desktop_installer', { path });
}

/** Open a local directory in the OS file manager after an explicit click. */
export function openDesktopPath(path: string): void {
  void desktopInvoke('open_local_path', { path });
}

/** Reveal an exported file inside `$AIMUX_HOME` in the OS file manager. */
export function revealDesktopFile(path: string): void {
  void desktopInvoke('open_local_path', { path });
}

/** Update the native tray tooltip/menu with unread plugin error alerts. */
export function setDesktopTrayAlert(count: number, items: TrayAlertItem[]): void {
  const internals = tauriInternals();
  if (!internals) return;
  void internals.invoke('set_tray_alert', { count, items }).catch((err) => {
    console.warn('[aimux-desktop] IPC set_tray_alert failed:', err);
  });
}

/**
 * In `aimux desktop` app-mode windows (`?aimux_desktop=1`), ping the local
 * server so it stays alive after Edge's launcher process hands off to an
 * existing browser process, and exits shortly after the window is closed.
 */
export function startAppModeHeartbeat(intervalMs = 3000): () => void {
  if (typeof window === 'undefined') return () => {};
  if (new URLSearchParams(window.location.search).get('aimux_desktop') !== '1') return () => {};

  const ping = () => {
    void fetch('/api/desktop/heartbeat', {
      method: 'POST',
      headers: { 'x-aimux-request': '1' },
      cache: 'no-store',
    }).catch(() => { /* server already shutting down */ });
  };
  ping();
  const timer = window.setInterval(ping, intervalMs);
  return () => window.clearInterval(timer);
}
