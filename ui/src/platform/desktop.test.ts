import { afterEach, describe, expect, it, vi } from 'vitest';
import { controlDesktopWindow, isTauriDesktop, loadDesktopPrefs, saveDesktopPrefs, startAppModeHeartbeat } from './desktop';

describe('desktop platform bridge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('is a safe no-op in a regular browser', async () => {
    expect(isTauriDesktop()).toBe(false);
    expect(await loadDesktopPrefs()).toBeNull();
    expect(() => saveDesktopPrefs({ theme: 'dark' })).not.toThrow();
  });

  it('uses the injected Tauri IPC bridge when running in the native shell', async () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === 'get_ui_prefs' ? { theme: 'dark', sidebarCollapsed: true } : {}));
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    expect(isTauriDesktop()).toBe(true);
    expect(await loadDesktopPrefs()).toEqual({ theme: 'dark', sidebarCollapsed: true });
    saveDesktopPrefs({ theme: 'light', sidebarCollapsed: false });
    expect(invoke).toHaveBeenCalledWith('set_ui_prefs', { prefs: { theme: 'light', sidebarCollapsed: false } });
  });

  it('logs IPC failures and reports window control failure instead of staying silent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'window_control') return null; // Rust Ok(()) serializes to null
      throw new Error('Command get_ui_prefs not allowed by ACL');
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    expect(await loadDesktopPrefs()).toBeNull();
    expect(() => saveDesktopPrefs({ theme: 'auto' })).not.toThrow();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith('[aimux-desktop] IPC get_ui_prefs failed:', expect.any(Error));
      expect(warn).toHaveBeenCalledWith('[aimux-desktop] IPC set_ui_prefs failed:', expect.any(Error));
    });
    expect(await controlDesktopWindow('minimize')).toBe(true);
    expect(warn).not.toHaveBeenCalledWith('[aimux-desktop] IPC window_control failed:', expect.anything());
  });

  it('returns false and warns when window_control is rejected', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async () => { throw new Error('not allowed by ACL'); }),
    };
    expect(await controlDesktopWindow('close')).toBe(false);
    expect(warn).toHaveBeenCalledWith('[aimux-desktop] IPC window_control failed:', expect.any(Error));
  });

  it('pings the desktop session only in app-mode windows', () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    try {
      const stopNormal = startAppModeHeartbeat(3000);
      expect(fetchMock).not.toHaveBeenCalled();
      stopNormal();

      window.history.replaceState({}, '', '/?aimux_desktop=1#/plugins');
      const stopApp = startAppModeHeartbeat(3000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('/api/desktop/heartbeat', expect.objectContaining({
        method: 'POST',
        headers: { 'x-aimux-request': '1' },
      }));
      vi.advanceTimersByTime(6500);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      stopApp();
    } finally {
      window.history.replaceState({}, '', '/');
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
