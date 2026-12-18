import { onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import { isTauriDesktop, setDesktopTrayAlert } from '@/platform/desktop';
import { getTraySeenErrorTs, setTraySeenErrorTs } from '@/platform/uiState';

/** While hidden in the system tray, surface new plugin errors on the native tray icon/menu. */
export function useTrayAlerts() {
  const route = useRoute();
  let timer: ReturnType<typeof setInterval> | undefined;

  async function sync() {
    if (!isTauriDesktop()) return;
    if (route.path === '/logs') {
      const latest = await dashboardApi.logs('error', 1).catch(() => null);
      const ts = latest?.logs[0]?.ts;
      if (ts) setTraySeenErrorTs(ts);
      setDesktopTrayAlert(0, []);
      return;
    }
    const result = await dashboardApi.logs('error', 5).catch(() => null);
    if (!result) return;
    const seen = getTraySeenErrorTs();
    const unseen = seen ? result.logs.filter((row) => row.ts > seen) : [];
    setDesktopTrayAlert(unseen.length, unseen.slice(0, 3).map((row) => ({
      title: `${row.src}: ${row.msg.slice(0, 72)}`,
      detail: row.ts,
    })));
  }

  onMounted(() => {
    void sync();
    timer = setInterval(() => { void sync(); }, 20000);
  });
  watch(() => route.path, () => { void sync(); });
  onBeforeUnmount(() => { if (timer) clearInterval(timer); });
}
