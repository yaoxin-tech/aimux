import { getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isBlank(value: unknown): boolean {
  if (value === '' || value === null || value === undefined || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).every(isBlank);
  return false;
}

function matchesDefault(value: unknown, defaultValue: unknown): boolean {
  if (value === defaultValue) return true;
  if (isBlank(value) && isBlank(defaultValue)) return true;
  if (Array.isArray(value) && Array.isArray(defaultValue)) {
    return value.length === defaultValue.length
      && value.every((item, index) => matchesDefault(item, defaultValue[index]));
  }
  if (value && defaultValue && typeof value === 'object' && typeof defaultValue === 'object') {
    return Object.entries(value).every(([key, item]) =>
      matchesDefault(item, (defaultValue as Record<string, unknown>)[key]));
  }
  return false;
}

/** Session-scoped form draft persistence so switching tabs never loses typed input. */
export function useFormDraft<T extends object>(key: string, target: T, defaults: T) {
  const restored = ref(false);
  const storageKey = `aimux-draft:${key}`;

  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<T>;
      if (saved && typeof saved === 'object' && !matchesDefault(saved, defaults)) {
        for (const [field, value] of Object.entries(saved)) {
          if (field in defaults && value !== undefined) {
            (target as Record<string, unknown>)[field] = value;
          }
        }
        restored.value = true;
      }
    }
  } catch { /* ignore malformed drafts */ }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = watch(
    () => clone(target),
    (value) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          if (matchesDefault(value, defaults)) sessionStorage.removeItem(storageKey);
          else sessionStorage.setItem(storageKey, JSON.stringify(value));
        } catch { /* quota / private mode */ }
      }, 150);
    },
    { deep: true },
  );

  function clear() {
    if (timer) clearTimeout(timer);
    restored.value = false;
    try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      stop();
      if (timer) clearTimeout(timer);
    });
  }

  return { draftRestored: restored, clearDraft: clear };
}
