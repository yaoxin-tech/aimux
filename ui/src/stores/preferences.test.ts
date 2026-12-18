import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { usePreferencesStore } from './preferences';

describe('preferences store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
    document.documentElement.removeAttribute('data-width');
    document.documentElement.removeAttribute('data-motion');
    document.documentElement.removeAttribute('data-sidebar');
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('persists sidebar collapse state in localStorage for browser sessions', () => {
    const prefs = usePreferencesStore();
    prefs.toggleSidebar();
    expect(prefs.sidebarCollapsed).toBe(true);
    expect(prefs.sidebarMode).toBe('collapsed');
    expect(localStorage.getItem('aimux-ui-sidebar')).toBe('collapsed');
    expect(localStorage.getItem('aimux-ui-sidebar-mode')).toBe('collapsed');
  });

  it('hydrates from native desktop prefs and syncs later changes back', async () => {
    const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => (
      cmd === 'get_ui_prefs' ? { theme: 'dark', sidebarCollapsed: true, motion: 'reduced' } : {}
    ));
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    const prefs = usePreferencesStore();
    await prefs.initDesktopPrefs();
    expect(prefs.theme).toBe('dark');
    expect(prefs.sidebarCollapsed).toBe(true);
    expect(prefs.motion).toBe('reduced');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');

    prefs.setTheme('light');
    prefs.toggleSidebar();
    prefs.setDensity('compact');
    prefs.setContentWidth('fluid');
    prefs.setMotion('full');
    const writes = invoke.mock.calls.filter(([cmd]) => cmd === 'set_ui_prefs');
    expect(writes[writes.length - 1]?.[1]).toEqual({
      prefs: {
        theme: 'light',
        sidebarCollapsed: false,
        sidebarMode: 'expanded',
        density: 'compact',
        contentWidth: 'fluid',
        motion: 'full',
      },
    });
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');
    expect(document.documentElement.getAttribute('data-width')).toBe('fluid');
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
  });

  it('keeps a newer user theme choice made while native prefs are still loading', async () => {
    let resolveLoad!: (value: Record<string, unknown>) => void;
    const invoke = vi.fn((cmd: string, _args?: Record<string, unknown>) => {
      if (cmd === 'get_ui_prefs') return new Promise((resolve) => { resolveLoad = resolve; });
      return Promise.resolve({});
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    const prefs = usePreferencesStore();
    const loading = prefs.initDesktopPrefs();
    prefs.setTheme('dark');
    resolveLoad({ theme: 'light', onboarded: true });
    await loading;

    expect(prefs.theme).toBe('dark');
    expect(localStorage.getItem('aimux-onboarded-v1')).toBe('1');
    const writes = invoke.mock.calls.filter(([cmd]) => cmd === 'set_ui_prefs');
    expect(writes[writes.length - 1]?.[1]).toMatchObject({ prefs: { theme: 'dark' } });
  });

  it('persists density and content width in localStorage and applies dataset attributes', () => {
    const prefs = usePreferencesStore();
    prefs.setDensity('compact');
    prefs.setContentWidth('1440');
    expect(localStorage.getItem('aimux-ui-density')).toBe('compact');
    expect(localStorage.getItem('aimux-ui-width')).toBe('1440');
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');
    expect(document.documentElement.getAttribute('data-width')).toBe('1440');
  });

  it('cycles expanded → collapsed → rail → expanded and applies reduced motion', () => {
    const prefs = usePreferencesStore();
    expect(prefs.sidebarMode).toBe('expanded');
    expect(prefs.sidebarCollapsed).toBe(false);

    prefs.cycleSidebarMode();
    expect(prefs.sidebarMode).toBe('collapsed');
    expect(prefs.sidebarCollapsed).toBe(true);

    prefs.cycleSidebarMode();
    expect(prefs.sidebarMode).toBe('rail');
    expect(prefs.sidebarCollapsed).toBe(true);
    expect(document.documentElement.getAttribute('data-sidebar')).toBe('rail');

    prefs.cycleSidebarMode();
    expect(prefs.sidebarMode).toBe('expanded');
    expect(document.documentElement.getAttribute('data-sidebar')).toBe('expanded');

    prefs.setMotion('reduced');
    expect(localStorage.getItem('aimux-ui-motion')).toBe('reduced');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
  });
});
