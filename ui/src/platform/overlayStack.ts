import { computed, reactive } from 'vue';

export type OverlayKind = 'dialog' | 'drawer' | 'palette' | 'launcher';

interface OverlayEntry {
  id: symbol;
  kind: OverlayKind;
}

/**
 * Central modal/overlay stack so stacked dialogs only close the topmost layer
 * on Escape, nested layers stack above their parent, and global shortcuts
 * (Ctrl+K / Alt+Space / G+key) never punch through an open modal.
 */
const stack = reactive<OverlayEntry[]>([]);
let scrollLockCount = 0;

function syncBackgroundLock() {
  if (typeof document === 'undefined') return;
  const appRoot = document.getElementById('app');
  if (scrollLockCount > 0) {
    document.body.style.overflow = 'hidden';
    appRoot?.setAttribute('inert', '');
  } else {
    document.body.style.overflow = '';
    appRoot?.removeAttribute('inert');
  }
}

export function lockBackground() {
  scrollLockCount += 1;
  syncBackgroundLock();
}

export function unlockBackground() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  syncBackgroundLock();
}

export function pushOverlay(kind: OverlayKind): symbol {
  const id = Symbol(kind);
  stack.push({ id, kind });
  return id;
}

export function removeOverlay(id: symbol) {
  const index = stack.findIndex((entry) => entry.id === id);
  if (index >= 0) stack.splice(index, 1);
}

export function isTopOverlay(id: symbol): boolean {
  return stack.length > 0 && stack[stack.length - 1].id === id;
}

export function overlayZIndex(id: symbol, base = 120): number {
  const index = stack.findIndex((entry) => entry.id === id);
  return index < 0 ? base : base + index * 2;
}

/** True when a modal dialog/drawer is open (command palette is transient and excludes itself). */
export function hasBlockingModal(except?: symbol): boolean {
  return stack.some((entry) => entry.id !== except && (entry.kind === 'dialog' || entry.kind === 'drawer' || entry.kind === 'launcher'));
}

export function hasAnyOverlay(except?: symbol): boolean {
  return stack.some((entry) => entry.id !== except);
}

/** Reactive count of open modal dialogs/drawers (excludes transient palette). */
export const blockingModalCount = computed(() =>
  stack.filter((entry) => entry.kind === 'dialog' || entry.kind === 'drawer').length,
);
