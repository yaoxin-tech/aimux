import { onBeforeUnmount, onMounted, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import { readDesktopClipboard } from '@/platform/desktop';
import { getClipboardIgnored, setClipboardIgnored } from '@/platform/uiState';
import { detectClipboardRepo, type RepoInputMatch } from '@/composables/useRepoInput';

const AUTO_DISMISS_MS = 12_000;
const REPO_CACHE_MS = 30_000;

function normalizeRepoKey(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

let knownReposCache: { at: number; keys: Set<string> } | null = null;

async function isAlreadyAdded(raw: string): Promise<boolean> {
  if (typeof dashboardApi.catalog !== 'function') return false;
  const now = Date.now();
  if (!knownReposCache || now - knownReposCache.at > REPO_CACHE_MS) {
    try {
      const catalog = await dashboardApi.catalog();
      knownReposCache = {
        at: now,
        keys: new Set((catalog.repos || []).map((repo) => normalizeRepoKey(repo.url))),
      };
    } catch {
      return false;
    }
  }
  return knownReposCache.keys.has(normalizeRepoKey(raw));
}

/** Detect a copied plugin repository / local plugin dir when the window regains focus. */
export function useClipboardDetect() {
  const candidate = ref<RepoInputMatch | null>(null);
  let lastSeen = '';
  let checking = false;
  let dismissTimer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer() {
    if (dismissTimer) clearTimeout(dismissTimer);
    dismissTimer = undefined;
  }

  function scheduleDismiss() {
    clearTimer();
    dismissTimer = setTimeout(() => { candidate.value = null; }, AUTO_DISMISS_MS);
  }

  async function check() {
    if (checking || document.hidden) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    checking = true;
    try {
      const text = await readDesktopClipboard();
      if (!text || text === lastSeen) return;
      lastSeen = text;
      const match = detectClipboardRepo(text);
      if (!match || getClipboardIgnored().has(match.raw)) return;
      if (await isAlreadyAdded(match.raw)) return;
      // Re-check after the async catalog lookup in case a newer copy superseded it.
      if (lastSeen !== text) return;
      candidate.value = match;
      scheduleDismiss();
    } finally {
      checking = false;
    }
  }

  function dismiss() {
    clearTimer();
    if (candidate.value) {
      const ignored = getClipboardIgnored();
      ignored.add(candidate.value.raw);
      setClipboardIgnored(ignored);
    }
    candidate.value = null;
  }

  function consume(): RepoInputMatch | null {
    clearTimer();
    const value = candidate.value;
    candidate.value = null;
    return value;
  }

  onMounted(() => {
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    // Delay initial check so first paint and onboarding stay calm.
    const timer = window.setTimeout(check, 1500);
    onBeforeUnmount(() => window.clearTimeout(timer));
  });
  onBeforeUnmount(() => {
    clearTimer();
    window.removeEventListener('focus', check);
    document.removeEventListener('visibilitychange', check);
  });

  return { candidate, check, dismiss, consume };
}
