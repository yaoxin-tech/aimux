import { ref } from 'vue';
import { ApiError } from '@/api/client';
import { dashboardApi } from '@/api/dashboard';
import type { BuiltinSyncResult } from '@/api/types';
import { useToast } from '@/composables/useToast';
import { useTasks } from '@/stores/tasks';

/**
 * Explicit, user-initiated replay of outdated builtin plugin effects after a
 * client upgrade. Plugin code is already live on the next host trigger; this
 * only re-applies the host wiring (hooks / skills / zcode shared plugin) for
 * plugins the user already installed — never touches PATH or uninstalled items.
 */
export function useBuiltinSync(onSynced?: () => void | Promise<void>) {
  const toast = useToast();
  const tasks = useTasks();
  const syncing = ref(false);

  function reportResult(result: BuiltinSyncResult) {
    const hookNote = (result.notes || []).find((n) => n.includes('重启') || n.includes('新开会话'));
    if (result.ok) {
      if (!result.total) {
        toast.info('无需同步', '所有内置插件的宿主配置均已是最新');
      } else {
        toast.success(`已同步 ${result.synced ?? result.total}/${result.total} 个内置插件配置`, hookNote || '下次触发即运行新版插件代码');
      }
      return true;
    }
    const failed = (result.results || []).filter((r) => !r.ok).map((r) => r.id);
    toast.error(
      '部分内置插件同步失败',
      result.error || (failed.length ? `失败：${failed.join('、')}——可在「已安装」页逐条重试` : '请在「已安装」页逐条查看'),
    );
    return false;
  }

  async function syncBuiltins(): Promise<boolean> {
    if (syncing.value) return false;
    syncing.value = true;
    try {
      const result = await tasks.run('同步内置插件宿主配置', () => dashboardApi.syncBuiltins(), {
        kind: 'plugin',
        success: (r) => (r.ok ? `已同步 ${r.synced ?? 0}/${r.total ?? 0} 个内置插件配置` : (r.error || '部分插件同步失败')),
        retry: () => { void syncBuiltins(); },
      });
      const ok = reportResult(result);
      await onSynced?.();
      return ok;
    } catch (err) {
      const partial = err instanceof ApiError && err.details && typeof err.details === 'object'
        ? (err.details as BuiltinSyncResult)
        : null;
      if (partial && Array.isArray(partial.results)) {
        reportResult(partial);
        await onSynced?.();
      } else {
        toast.error('同步未完成', err instanceof Error ? err.message : '同步失败');
      }
      return false;
    } finally {
      syncing.value = false;
    }
  }

  return { syncing, syncBuiltins };
}
