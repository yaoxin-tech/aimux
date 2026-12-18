import { ref } from 'vue';
import { getPaletteRecent, setPaletteRecent } from '@/platform/uiState';

const MAX_RECENT = 5;

const recentIds = ref<string[]>(getPaletteRecent());

/** Re-read after native `ui-prefs.json` hydration completes. */
export function reloadRecentCommands(): void {
  recentIds.value = getPaletteRecent();
}

export function useRecentCommands() {
  function record(id: string) {
    recentIds.value = [id, ...recentIds.value.filter((item) => item !== id)].slice(0, MAX_RECENT);
    setPaletteRecent(recentIds.value);
  }

  function clear() {
    recentIds.value = [];
    setPaletteRecent([]);
  }

  return { recentIds, record, clear };
}
