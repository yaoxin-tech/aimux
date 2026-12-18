import { computed, reactive, ref } from 'vue';

export const taskCenterOpen = ref(false);

export type TaskStatus = 'running' | 'success' | 'error';

export interface TaskItem {
  id: number;
  label: string;
  kind: string;
  status: TaskStatus;
  detail: string;
  startedAt: number;
  finishedAt?: number;
  origin?: string;
  retry?: () => void;
}

interface TrackOptions<T> {
  kind?: string;
  success?: (result: T) => string;
  retry?: () => void;
}

const STORAGE_KEY = 'aimux-task-history';
const CHANNEL_NAME = 'aimux-tasks';
const originId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function loadPersisted(): TaskItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TaskItem[];
    if (!Array.isArray(parsed)) return [];
    // Interrupted running tasks from a previous session are marked as errors.
    return parsed.slice(0, 24).map((item) => item.status === 'running'
      ? { ...item, status: 'error' as const, detail: item.detail || '管理端已重载，任务状态未知' }
      : item);
  } catch {
    return [];
  }
}

const items = reactive<TaskItem[]>(loadPersisted());
let nextId = items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
let channel: BroadcastChannel | null = null;

function persist() {
  try {
    const serializable = items.slice(0, 24).map(({ retry: _retry, ...rest }) => rest);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch { /* private mode */ }
}

function broadcast(type: 'upsert' | 'clear') {
  try {
    channel?.postMessage({ type, origin: originId, items: items.map(({ retry: _retry, ...rest }) => rest) });
  } catch { /* BroadcastChannel unavailable */ }
}

function ensureChannel() {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<{ type: string; origin: string; items: TaskItem[] }>) => {
      const msg = event.data;
      if (!msg || msg.origin === originId || !Array.isArray(msg.items)) return;
      if (msg.type === 'clear') {
        const localRunning = items.filter((item) => item.status === 'running');
        items.splice(0, items.length, ...msg.items, ...localRunning);
      } else if (msg.type === 'upsert') {
        for (const remote of msg.items) {
          if (remote.origin === originId) continue;
          const idx = items.findIndex((item) => item.id === remote.id && item.origin === remote.origin);
          if (idx >= 0) Object.assign(items[idx], remote);
          else items.unshift(remote);
        }
        items.sort((a, b) => b.startedAt - a.startedAt);
        while (items.length > 24) items.pop();
      }
      persist();
    };
  } catch { channel = null; }
}

export function useTasks() {
  ensureChannel();
  const active = computed(() => items.filter((item) => item.status === 'running'));
  const recent = computed(() => items.filter((item) => item.status !== 'running').slice(0, 12));

  function push(label: string, kind = 'action', retry?: () => void): number {
    const id = nextId++;
    items.unshift({ id, label, kind, status: 'running', detail: '', startedAt: Date.now(), origin: originId, retry });
    while (items.length > 24) {
      let idx = -1;
      for (let i = items.length - 1; i >= 0; i -= 1) {
        if (items[i].status !== 'running') { idx = i; break; }
      }
      if (idx < 0) break;
      items.splice(idx, 1);
    }
    persist();
    broadcast('upsert');
    return id;
  }

  function settle(id: number, status: Exclude<TaskStatus, 'running'>, detail = '') {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    item.status = status;
    item.detail = detail;
    item.finishedAt = Date.now();
    persist();
    broadcast('upsert');
  }

  async function run<T>(label: string, fn: () => Promise<T>, options: TrackOptions<T> = {}): Promise<T> {
    const id = push(label, options.kind, options.retry);
    try {
      const result = await fn();
      settle(id, 'success', options.success?.(result) || '已完成');
      return result;
    } catch (err) {
      settle(id, 'error', err instanceof Error ? err.message : '执行失败');
      throw err;
    }
  }

  function clearFinished() {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].status !== 'running') items.splice(i, 1);
    }
    persist();
    broadcast('clear');
  }

  return { items, active, recent, push, settle, run, clearFinished };
}
