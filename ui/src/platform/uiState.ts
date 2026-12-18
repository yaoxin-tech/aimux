import { saveDesktopPrefs, type DesktopPrefs } from '@/platform/desktop';

/**
 * Small UI flags that used to live only in localStorage. Because the desktop
 * shell loads `http://127.0.0.1:<port>`, any port fallback changes the WebView2
 * origin and wipes localStorage. We keep localStorage as the synchronous read
 * cache and mirror every write into the native `ui-prefs.json` file.
 */
export const UI_STATE_KEYS = {
  onboarded: 'aimux-onboarded-v1',
  lastSeenVersion: 'aimux-last-seen-version',
  paletteRecent: 'aimux-palette-recent',
  clipboardIgnored: 'aimux-clipboard-ignored',
  traySeenErrorTs: 'aimux-tray-seen-error-ts',
  matrixHiddenHosts: 'aimux-matrix-hidden-hosts',
} as const;

export const DEFAULT_HIDDEN_HOSTS = ['generic'];

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode */ }
}

function readStringArray(key: string): string[] | null {
  const raw = readLocal(key);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : null;
  } catch {
    return null;
  }
}

export function isOnboarded(): boolean {
  return readLocal(UI_STATE_KEYS.onboarded) === '1';
}

export function setOnboarded(value: boolean): void {
  writeLocal(UI_STATE_KEYS.onboarded, value ? '1' : null);
  saveDesktopPrefs({ onboarded: value });
}

export function getLastSeenVersion(): string {
  return readLocal(UI_STATE_KEYS.lastSeenVersion) || '';
}

export function setLastSeenVersion(version: string): void {
  writeLocal(UI_STATE_KEYS.lastSeenVersion, version);
  saveDesktopPrefs({ lastSeenVersion: version });
}

export function getPaletteRecent(): string[] {
  return (readStringArray(UI_STATE_KEYS.paletteRecent) || []).slice(0, 5);
}

export function setPaletteRecent(ids: string[]): void {
  const next = ids.slice(0, 5);
  writeLocal(UI_STATE_KEYS.paletteRecent, next.length ? JSON.stringify(next) : null);
  saveDesktopPrefs({ paletteRecent: next });
}

export function getClipboardIgnored(): Set<string> {
  return new Set(readStringArray(UI_STATE_KEYS.clipboardIgnored) || []);
}

export function setClipboardIgnored(items: Iterable<string>): void {
  const list = [...items].slice(-50);
  writeLocal(UI_STATE_KEYS.clipboardIgnored, JSON.stringify(list));
  saveDesktopPrefs({ clipboardIgnored: list });
}

export function getTraySeenErrorTs(): string {
  return readLocal(UI_STATE_KEYS.traySeenErrorTs) || '';
}

export function setTraySeenErrorTs(ts: string): void {
  if (!ts) return;
  writeLocal(UI_STATE_KEYS.traySeenErrorTs, ts);
  saveDesktopPrefs({ traySeenErrorTs: ts });
}

export function getMatrixHiddenHosts(): string[] {
  return readStringArray(UI_STATE_KEYS.matrixHiddenHosts) ?? [...DEFAULT_HIDDEN_HOSTS];
}

export function setMatrixHiddenHosts(hosts: string[]): void {
  writeLocal(UI_STATE_KEYS.matrixHiddenHosts, JSON.stringify(hosts));
  saveDesktopPrefs({ matrixHiddenHosts: hosts });
}

/**
 * Hydrate the localStorage cache from native `ui-prefs.json`.
 * When native has no value yet (first run after upgrade), migrate the existing
 * localStorage value up into `ui-prefs.json` instead of losing it.
 */
export function hydrateUiFlags(native: DesktopPrefs): { migrated: DesktopPrefs; paletteChanged: boolean } {
  const migrated: DesktopPrefs = {};

  if (typeof native.onboarded === 'boolean') {
    writeLocal(UI_STATE_KEYS.onboarded, native.onboarded ? '1' : null);
  } else if (readLocal(UI_STATE_KEYS.onboarded) === '1') {
    migrated.onboarded = true;
  }

  if (typeof native.lastSeenVersion === 'string' && native.lastSeenVersion) {
    writeLocal(UI_STATE_KEYS.lastSeenVersion, native.lastSeenVersion);
  } else {
    const local = getLastSeenVersion();
    if (local) migrated.lastSeenVersion = local;
  }

  let paletteChanged = false;
  if (Array.isArray(native.paletteRecent)) {
    paletteChanged = JSON.stringify(getPaletteRecent()) !== JSON.stringify(native.paletteRecent);
    writeLocal(UI_STATE_KEYS.paletteRecent, native.paletteRecent.length ? JSON.stringify(native.paletteRecent.slice(0, 5)) : null);
  } else {
    const local = getPaletteRecent();
    if (local.length) migrated.paletteRecent = local;
  }

  if (Array.isArray(native.clipboardIgnored)) {
    writeLocal(UI_STATE_KEYS.clipboardIgnored, JSON.stringify(native.clipboardIgnored.slice(-50)));
  } else {
    const local = [...getClipboardIgnored()];
    if (local.length) migrated.clipboardIgnored = local;
  }

  if (typeof native.traySeenErrorTs === 'string' && native.traySeenErrorTs) {
    writeLocal(UI_STATE_KEYS.traySeenErrorTs, native.traySeenErrorTs);
  } else {
    const local = getTraySeenErrorTs();
    if (local) migrated.traySeenErrorTs = local;
  }

  if (Array.isArray(native.matrixHiddenHosts)) {
    writeLocal(UI_STATE_KEYS.matrixHiddenHosts, JSON.stringify(native.matrixHiddenHosts));
  } else {
    const local = readStringArray(UI_STATE_KEYS.matrixHiddenHosts);
    if (local) migrated.matrixHiddenHosts = local;
  }

  return { migrated, paletteChanged };
}
