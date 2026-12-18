import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Traps Tab / Shift+Tab inside a modal container while `active` is true and
 * restores focus to the element that opened the dialog when it closes.
 */
export function useFocusTrap(container: Ref<HTMLElement | null>, active: Ref<boolean>) {
  let previous: HTMLElement | null = null;

  function focusables(): HTMLElement[] {
    if (!container.value) return [];
    return Array.from(container.value.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true');
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const current = document.activeElement as HTMLElement | null;
    const inside = Boolean(current && container.value?.contains(current));
    if (event.shiftKey && (!inside || current === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || current === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  watch(active, async (isActive, wasActive) => {
    if (isActive) {
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      await nextTick();
      container.value?.addEventListener('keydown', onKeydown);
      if (!container.value?.contains(document.activeElement)) {
        const preferred = container.value?.querySelector<HTMLElement>('input:not([disabled])') || focusables()[0];
        preferred?.focus();
      }
    } else if (wasActive) {
      container.value?.removeEventListener('keydown', onKeydown);
      if (previous?.isConnected) previous.focus();
      previous = null;
    }
  });

  onBeforeUnmount(() => {
    container.value?.removeEventListener('keydown', onKeydown);
    if (previous?.isConnected) previous.focus();
  });
}
