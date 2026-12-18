import { reactive } from 'vue';

const MAX_BACKOFF_MS = 30000;

export const connectionState = reactive({
  online: true,
  checking: false,
  failures: 0,
  retryInMs: 0,
});

let timer: ReturnType<typeof setTimeout> | undefined;
let countdown: ReturnType<typeof setInterval> | undefined;
let nextAttemptAt = 0;

function clearTimers() {
  if (timer) clearTimeout(timer);
  if (countdown) clearInterval(countdown);
  timer = undefined;
  countdown = undefined;
}

async function probe(): Promise<boolean> {
  try {
    const res = await fetch('/api/dashboard/overview', { cache: 'no-store' });
    if (!res.ok) return false;
    const body = await res.json().catch(() => null);
    return body?.ok === true;
  } catch {
    return false;
  }
}

function scheduleRetry() {
  clearTimers();
  connectionState.failures += 1;
  const delay = Math.min(MAX_BACKOFF_MS, 2000 * 2 ** Math.min(connectionState.failures - 1, 4));
  connectionState.retryInMs = delay;
  nextAttemptAt = Date.now() + delay;
  countdown = setInterval(() => {
    connectionState.retryInMs = Math.max(0, nextAttemptAt - Date.now());
  }, 250);
  timer = setTimeout(() => { void retryConnection(); }, delay);
}

export function reportConnectionSuccess() {
  const wasOffline = !connectionState.online;
  clearTimers();
  connectionState.online = true;
  connectionState.checking = false;
  connectionState.failures = 0;
  connectionState.retryInMs = 0;
  if (wasOffline && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aimux:refresh'));
  }
}

export function reportConnectionFailure(status = 0) {
  // status 0 = network failure; 503 = Vite proxy could not reach the backend.
  if (status !== 0 && status !== 503) return;
  if (!connectionState.online && timer) return;
  connectionState.online = false;
  scheduleRetry();
}

export async function retryConnection(): Promise<boolean> {
  clearTimers();
  connectionState.checking = true;
  const ok = await probe();
  connectionState.checking = false;
  if (ok) {
    reportConnectionSuccess();
    return true;
  }
  connectionState.online = false;
  scheduleRetry();
  return false;
}
