import { describe, expect, it } from 'vitest';
import {
  blockingModalCount,
  hasBlockingModal,
  isTopOverlay,
  lockBackground,
  overlayZIndex,
  pushOverlay,
  removeOverlay,
  unlockBackground,
} from './overlayStack';

describe('overlayStack', () => {
  it('tracks stack order, topmost escape target and dynamic z-index', () => {
    const dialog = pushOverlay('dialog');
    const confirm = pushOverlay('dialog');
    expect(isTopOverlay(dialog)).toBe(false);
    expect(isTopOverlay(confirm)).toBe(true);
    expect(overlayZIndex(confirm, 120)).toBeGreaterThan(overlayZIndex(dialog, 120));

    removeOverlay(confirm);
    expect(isTopOverlay(dialog)).toBe(true);
    removeOverlay(dialog);
    expect(isTopOverlay(dialog)).toBe(false);
  });

  it('distinguishes blocking modals from transient palette and counts locks', () => {
    const palette = pushOverlay('palette');
    expect(hasBlockingModal()).toBe(false);
    const drawer = pushOverlay('drawer');
    expect(hasBlockingModal()).toBe(true);
    expect(hasBlockingModal(drawer)).toBe(false);
    expect(blockingModalCount.value).toBe(1);

    lockBackground();
    lockBackground();
    expect(document.body.style.overflow).toBe('hidden');
    unlockBackground();
    expect(document.body.style.overflow).toBe('hidden');
    unlockBackground();
    expect(document.body.style.overflow).toBe('');

    removeOverlay(palette);
    removeOverlay(drawer);
    expect(blockingModalCount.value).toBe(0);
  });
});
