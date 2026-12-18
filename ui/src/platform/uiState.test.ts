import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getClipboardIgnored,
  getLastSeenVersion,
  getMatrixHiddenHosts,
  getPaletteRecent,
  getTraySeenErrorTs,
  hydrateUiFlags,
  isOnboarded,
  setClipboardIgnored,
  setLastSeenVersion,
  setMatrixHiddenHosts,
  setOnboarded,
  setPaletteRecent,
  setTraySeenErrorTs,
} from './uiState';

describe('desktop UI flags persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('writes flags to localStorage and mirrors them into native ui-prefs.json', () => {
    const invoke = vi.fn(async (_cmd: string, _args?: Record<string, unknown>) => ({}));
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    setOnboarded(true);
    setLastSeenVersion('0.6.0');
    setPaletteRecent(['page:/logs', 'page:/skills']);
    setClipboardIgnored(['https://github.com/acme/repo']);
    setTraySeenErrorTs('2026-12-18T12:00:00Z');
    setMatrixHiddenHosts(['generic', 'codex']);

    expect(isOnboarded()).toBe(true);
    expect(getLastSeenVersion()).toBe('0.6.0');
    expect(getPaletteRecent()).toEqual(['page:/logs', 'page:/skills']);
    expect([...getClipboardIgnored()]).toEqual(['https://github.com/acme/repo']);
    expect(getTraySeenErrorTs()).toBe('2026-12-18T12:00:00Z');
    expect(getMatrixHiddenHosts()).toEqual(['generic', 'codex']);

    const writes = invoke.mock.calls.filter(([cmd]) => cmd === 'set_ui_prefs').map(([, args]) => (args as { prefs: Record<string, unknown> }).prefs);
    expect(writes).toEqual([
      { onboarded: true },
      { lastSeenVersion: '0.6.0' },
      { paletteRecent: ['page:/logs', 'page:/skills'] },
      { clipboardIgnored: ['https://github.com/acme/repo'] },
      { traySeenErrorTs: '2026-12-18T12:00:00Z' },
      { matrixHiddenHosts: ['generic', 'codex'] },
    ]);
  });

  it('hydrates from native file and migrates pre-existing localStorage values when native is empty', () => {
    localStorage.setItem('aimux-onboarded-v1', '1');
    localStorage.setItem('aimux-last-seen-version', '0.5.0');
    localStorage.setItem('aimux-palette-recent', JSON.stringify(['page:/skills']));

    const first = hydrateUiFlags({ theme: 'dark' });
    expect(first.migrated).toEqual({
      onboarded: true,
      lastSeenVersion: '0.5.0',
      paletteRecent: ['page:/skills'],
    });
    expect(first.paletteChanged).toBe(false);

    const second = hydrateUiFlags({
      onboarded: false,
      lastSeenVersion: '0.6.0',
      paletteRecent: ['page:/hosts'],
      matrixHiddenHosts: [],
    });
    expect(second.migrated).toEqual({});
    expect(second.paletteChanged).toBe(true);
    expect(isOnboarded()).toBe(false);
    expect(getLastSeenVersion()).toBe('0.6.0');
    expect(getPaletteRecent()).toEqual(['page:/hosts']);
    expect(getMatrixHiddenHosts()).toEqual([]);
  });
});
