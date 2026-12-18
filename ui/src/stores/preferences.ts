import { defineStore } from 'pinia';
import { loadDesktopPrefs, saveDesktopPrefs } from '@/platform/desktop';
import { hydrateUiFlags } from '@/platform/uiState';
import { reloadRecentCommands } from '@/composables/useRecentCommands';

export type ThemeMode = 'light' | 'dark' | 'auto';
export type DensityMode = 'comfortable' | 'compact';
export type ContentWidth = '1200' | '1440' | 'fluid';
export type MotionMode = 'full' | 'reduced';
export type SidebarMode = 'expanded' | 'collapsed' | 'rail';

const SIDEBAR_MODES = ['expanded', 'collapsed', 'rail'] as const;

function readEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function readTheme(): ThemeMode {
  return readEnum('aimux-ui-theme', ['light', 'dark', 'auto'] as const, 'auto');
}

function readSidebarMode(): SidebarMode {
  const stored = readEnum('aimux-ui-sidebar-mode', SIDEBAR_MODES, '' as SidebarMode | '');
  if (stored) return stored as SidebarMode;
  try {
    return localStorage.getItem('aimux-ui-sidebar') === 'collapsed' ? 'collapsed' : 'expanded';
  } catch {
    return 'expanded';
  }
}

export const usePreferencesStore = defineStore('preferences', {
  state: () => ({
    theme: readTheme(),
    sidebarMode: readSidebarMode(),
    density: readEnum('aimux-ui-density', ['comfortable', 'compact'] as const, 'comfortable'),
    contentWidth: readEnum('aimux-ui-width', ['1200', '1440', 'fluid'] as const, '1200'),
    motion: readEnum('aimux-ui-motion', ['full', 'reduced'] as const, 'full'),
    desktopHydrated: false,
    revision: 0,
  }),
  getters: {
    sidebarCollapsed: (state) => state.sidebarMode !== 'expanded',
  },
  actions: {
    applyTheme() {
      if (this.theme === 'auto') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', this.theme);
    },
    applyLayout() {
      document.documentElement.setAttribute('data-density', this.density);
      document.documentElement.setAttribute('data-width', this.contentWidth);
      document.documentElement.setAttribute('data-motion', this.motion);
      document.documentElement.setAttribute('data-sidebar', this.sidebarMode);
    },
    applyAll() {
      this.applyTheme();
      this.applyLayout();
    },
    persist() {
      try {
        localStorage.setItem('aimux-ui-theme', this.theme);
        localStorage.setItem('aimux-ui-sidebar', this.sidebarCollapsed ? 'collapsed' : 'expanded');
        localStorage.setItem('aimux-ui-sidebar-mode', this.sidebarMode);
        localStorage.setItem('aimux-ui-density', this.density);
        localStorage.setItem('aimux-ui-width', this.contentWidth);
        localStorage.setItem('aimux-ui-motion', this.motion);
      } catch { /* private mode */ }
      saveDesktopPrefs({
        theme: this.theme,
        sidebarCollapsed: this.sidebarCollapsed,
        sidebarMode: this.sidebarMode,
        density: this.density,
        contentWidth: this.contentWidth,
        motion: this.motion,
      });
    },
    async initDesktopPrefs() {
      if (this.desktopHydrated) return;
      this.desktopHydrated = true;
      const startRevision = this.revision;
      const native = await loadDesktopPrefs();
      if (!native) return;

      // Hydrate port-independent UI flags (onboarding, recent commands, etc.).
      const { migrated, paletteChanged } = hydrateUiFlags(native);
      if (paletteChanged) reloadRecentCommands();

      // If the user already changed appearance while IPC was in flight, keep
      // their newer choice and push it back instead of overwriting with disk.
      if (this.revision !== startRevision) {
        this.persist();
        if (Object.keys(migrated).length) saveDesktopPrefs(migrated);
        return;
      }

      if (native.theme === 'light' || native.theme === 'dark' || native.theme === 'auto') {
        this.theme = native.theme;
      }
      if (native.sidebarMode && (SIDEBAR_MODES as readonly string[]).includes(native.sidebarMode)) {
        this.sidebarMode = native.sidebarMode;
      } else if (typeof native.sidebarCollapsed === 'boolean') {
        this.sidebarMode = native.sidebarCollapsed ? 'collapsed' : 'expanded';
      }
      if (native.density === 'comfortable' || native.density === 'compact') {
        this.density = native.density;
      }
      if (native.contentWidth === '1200' || native.contentWidth === '1440' || native.contentWidth === 'fluid') {
        this.contentWidth = native.contentWidth;
      }
      if (native.motion === 'full' || native.motion === 'reduced') {
        this.motion = native.motion;
      }
      this.persist();
      if (Object.keys(migrated).length) saveDesktopPrefs(migrated);
      this.applyAll();
    },
    setTheme(theme: ThemeMode) {
      this.revision += 1;
      this.theme = theme;
      this.persist();
      this.applyTheme();
    },
    setDensity(density: DensityMode) {
      this.revision += 1;
      this.density = density;
      this.persist();
      this.applyLayout();
    },
    setContentWidth(contentWidth: ContentWidth) {
      this.revision += 1;
      this.contentWidth = contentWidth;
      this.persist();
      this.applyLayout();
    },
    setMotion(motion: MotionMode) {
      this.revision += 1;
      this.motion = motion;
      this.persist();
      this.applyLayout();
    },
    setSidebarMode(mode: SidebarMode) {
      this.revision += 1;
      this.sidebarMode = mode;
      this.persist();
      this.applyLayout();
    },
    cycleSidebarMode() {
      const next: Record<SidebarMode, SidebarMode> = { expanded: 'collapsed', collapsed: 'rail', rail: 'expanded' };
      this.setSidebarMode(next[this.sidebarMode]);
    },
    toggleSidebar() {
      this.setSidebarMode(this.sidebarMode === 'expanded' ? 'collapsed' : 'expanded');
    },
  },
});
