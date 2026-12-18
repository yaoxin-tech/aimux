import { ref } from 'vue';
import type { ActionResult } from '@/api/types';
import { useToast } from '@/composables/useToast';

/**
 * Shared resource mutation helper.
 * Success is surfaced once via Toast; errors are surfaced once via the
 * returned `error` ref rendered in an inline AppAlert (no duplicate toast).
 */
export function useResourceAction(onChanged: () => Promise<void> | void) {
  const busy = ref('');
  const error = ref('');
  const toast = useToast();

  async function run<T extends ActionResult>(key: string, task: () => Promise<T>, successMessage: string) {
    if (busy.value) return null;
    busy.value = key;
    error.value = '';
    try {
      const result = await task();
      if (!result?.ok) throw new Error(result?.error || '操作失败');
      await onChanged();
      if (successMessage) toast.success(successMessage);
      return result;
    } catch (err) {
      error.value = err instanceof Error ? err.message : '操作失败';
      return null;
    } finally {
      busy.value = '';
    }
  }

  return { busy, error, run };
}
