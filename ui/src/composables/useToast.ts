import { reactive } from 'vue';
import type { Tone } from '@/api/types';

export type ToastTone = Extract<Tone, 'success' | 'warning' | 'danger' | 'info'>;

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description: string;
  duration: number;
  action?: ToastAction;
}

export interface ToastOptions {
  duration?: number;
  action?: ToastAction;
}

const toasts = reactive<ToastItem[]>([]);
let nextId = 1;

export function useToast() {
  function push(input: { tone?: ToastTone; title: string; description?: string; duration?: number; action?: ToastAction }): number {
    const id = nextId++;
    const tone = input.tone || 'info';
    const duration = input.duration ?? (input.action ? 8000 : tone === 'danger' ? 6500 : 3800);
    toasts.push({
      id,
      tone,
      title: input.title,
      description: input.description || '',
      duration,
      ...(input.action ? { action: input.action } : {}),
    });
    while (toasts.length > 5) toasts.shift();
    return id;
  }

  function dismiss(id: number) {
    const index = toasts.findIndex((item) => item.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }

  function clear() {
    toasts.splice(0, toasts.length);
  }

  return {
    toasts,
    push,
    dismiss,
    clear,
    success: (title: string, description?: string, options: ToastOptions = {}) => push({ tone: 'success', title, description, ...options }),
    error: (title: string, description?: string, options: ToastOptions = {}) => push({ tone: 'danger', title, description, ...options }),
    info: (title: string, description?: string, options: ToastOptions = {}) => push({ tone: 'info', title, description, ...options }),
    warning: (title: string, description?: string, options: ToastOptions = {}) => push({ tone: 'warning', title, description, ...options }),
  };
}
