import { reactive } from 'vue';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  confirmText?: string;
  items?: Array<{ label: string; detail?: string }>;
}

interface PendingConfirm {
  options: ConfirmOptions;
  busy: boolean;
  resolve: (value: boolean) => void;
}

export const confirmHostState = reactive<{ hostCount: number; current: PendingConfirm | null }>({
  hostCount: 0,
  current: null,
});

/**
 * Promise-based confirmation dialog backed by <AppConfirmHost /> in App.vue.
 * Replaces native window.confirm and one-off raw AppDialog footers.
 * Falls back to window.confirm only in isolated unit tests without a host.
 */
export function useConfirm() {
  async function confirm(options: ConfirmOptions): Promise<boolean> {
    if (confirmHostState.hostCount === 0) {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        return window.confirm(`${options.title}\n\n${options.description || ''}`);
      }
      return false;
    }
    if (confirmHostState.current) {
      confirmHostState.current.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      confirmHostState.current = { options, busy: false, resolve };
    });
  }

  return { confirm };
}

export function resolveConfirm(value: boolean) {
  const pending = confirmHostState.current;
  if (!pending || pending.busy) return;
  confirmHostState.current = null;
  pending.resolve(value);
}
