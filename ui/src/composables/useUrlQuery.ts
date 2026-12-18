import { computed, getCurrentInstance, nextTick, watch, type Ref } from 'vue';
import { useRoute, useRouter, type LocationQuery } from 'vue-router';

export function useOptionalRouter() {
  const instance = getCurrentInstance();
  if (!instance?.appContext.config.globalProperties.$router) return { route: undefined, router: undefined };
  return { route: useRoute(), router: useRouter() };
}

function readString(query: LocationQuery | undefined, key: string): string | undefined {
  const raw = query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return undefined;
}

/**
 * Two-way sync between a string ref and a URL query key.
 * Uses replace() so typing filters does not spam browser history.
 * Safe to call in unit tests that mount without a router.
 */
export function syncQueryRef(
  key: string,
  target: Ref<string>,
  options: { allowed?: readonly string[]; defaultValue?: string; immediate?: boolean } = {},
) {
  const { route, router } = useOptionalRouter();
  if (!route || !router) return;

  const defaultValue = options.defaultValue ?? '';
  const normalize = (value: string | undefined) => {
    const next = value ?? defaultValue;
    if (options.allowed && !options.allowed.includes(next)) return defaultValue;
    return next;
  };

  const fromUrl = normalize(readString(route.query, key));
  if (fromUrl !== target.value) target.value = fromUrl;

  let applyingUrl = false;
  watch(
    () => readString(route.query, key),
    (raw) => {
      const next = normalize(raw);
      if (next !== target.value) {
        applyingUrl = true;
        target.value = next;
        void nextTick(() => {
          applyingUrl = false;
        });
      }
    },
  );

  watch(target, (value) => {
    if (applyingUrl) return;
    const current = normalize(readString(route.query, key));
    if (value === current) return;
    const query = { ...route.query };
    if (!value || value === defaultValue) delete query[key];
    else query[key] = value;
    void router.replace({ query }).catch(() => {});
  });
}

export function syncQueryBool(key: string, target: Ref<boolean>, defaultValue = false) {
  const proxy = computed<string>({
    get: () => (target.value ? '1' : '0'),
    set: (value) => { target.value = value === '1'; },
  });
  syncQueryRef(key, proxy, { allowed: ['0', '1'], defaultValue: defaultValue ? '1' : '0' });
}

export function consumeQueryFlag(key: string, onValue: (value: string) => void) {
  const { route, router } = useOptionalRouter();
  if (!route || !router) return;

  const handle = (raw: string | undefined) => {
    if (!raw) return;
    onValue(raw);
    const query = { ...route.query };
    delete query[key];
    void router.replace({ query }).catch(() => {});
  };

  handle(readString(route.query, key));
  watch(
    () => readString(route.query, key),
    (raw) => handle(raw),
  );
}
