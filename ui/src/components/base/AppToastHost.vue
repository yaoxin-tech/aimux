<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { useToast, type ToastItem } from '@/composables/useToast';
import AppIcon from './AppIcon.vue';

const { toasts, dismiss } = useToast();
const timers = new Map<number, { handle: ReturnType<typeof setTimeout> | null; startedAt: number; remaining: number }>();

const icons: Record<ToastItem['tone'], string> = {
  success: 'check-circle',
  danger: 'alert',
  warning: 'alert',
  info: 'help',
};

function schedule(id: number, delay: number) {
  cancel(id);
  const entry = { handle: null as ReturnType<typeof setTimeout> | null, startedAt: Date.now(), remaining: delay };
  entry.handle = setTimeout(() => dismiss(id), delay);
  timers.set(id, entry);
}

function cancel(id: number) {
  const entry = timers.get(id);
  if (entry?.handle) clearTimeout(entry.handle);
  timers.delete(id);
}

function pause(id: number) {
  const entry = timers.get(id);
  if (!entry?.handle) return;
  clearTimeout(entry.handle);
  entry.handle = null;
  entry.remaining = Math.max(300, entry.remaining - (Date.now() - entry.startedAt));
}

function resume(id: number) {
  const entry = timers.get(id);
  if (entry && !entry.handle) schedule(id, entry.remaining);
}

watch(() => toasts.map((item) => item.id), (ids, prev = []) => {
  for (const item of toasts) {
    if (!prev.includes(item.id)) schedule(item.id, item.duration);
  }
  for (const id of prev) {
    if (!ids.includes(id)) cancel(id);
  }
}, { immediate: true });

onBeforeUnmount(() => {
  for (const id of [...timers.keys()]) cancel(id);
});
</script>

<template>
  <Teleport to="body">
    <div class="toast-viewport" aria-label="通知">
      <TransitionGroup name="toast">
        <article
          v-for="item in toasts"
          :key="item.id"
          class="toast-card"
          :class="`tone-${item.tone}`"
          :role="item.tone === 'danger' ? 'alert' : 'status'"
          :aria-live="item.tone === 'danger' ? 'assertive' : 'polite'"
          @mouseenter="pause(item.id)"
          @mouseleave="resume(item.id)"
          @focusin="pause(item.id)"
          @focusout="resume(item.id)"
        >
          <span class="toast-icon" aria-hidden="true"><AppIcon :name="icons[item.tone]" :size="13" :stroke-width="2" /></span>
          <div class="toast-copy">
            <strong>{{ item.title }}</strong>
            <p v-if="item.description">{{ item.description }}</p>
            <button
              v-if="item.action"
              type="button"
              class="toast-action"
              @click="dismiss(item.id); void item.action?.run()"
            >{{ item.action.label }}</button>
          </div>
          <button type="button" class="toast-close" aria-label="关闭通知" @click="dismiss(item.id)"><AppIcon name="x" :size="13" /></button>
        </article>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-viewport {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: var(--z-toast);
  display: grid;
  gap: 10px;
  width: min(380px, calc(100vw - 32px));
  pointer-events: none;
}
.toast-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 12px 12px 14px;
  border: 1px solid var(--border-default);
  border-left-width: 3px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  box-shadow: var(--shadow-overlay);
  pointer-events: auto;
}
.toast-icon {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  margin-top: 1px;
  border-radius: 50%;
}
.toast-copy { min-width: 0; flex: 1; }
.toast-copy strong { display: block; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
.toast-copy p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.toast-action {
  margin-top: 7px;
  min-height: 24px;
  padding: 3px 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-xs);
  background: var(--bg-subtle);
  color: var(--accent);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.toast-action:hover { border-color: var(--accent); background: var(--accent-soft); }
.toast-close {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.toast-close:hover { background: var(--bg-hover); color: var(--text-primary); }
.tone-success { border-left-color: var(--success); }
.tone-success .toast-icon { background: var(--success-soft); color: var(--success); }
.tone-danger { border-left-color: var(--danger); }
.tone-danger .toast-icon { background: var(--danger-soft); color: var(--danger); }
.tone-warning { border-left-color: var(--warning); }
.tone-warning .toast-icon { background: var(--warning-soft); color: var(--warning); }
.tone-info { border-left-color: var(--info); }
.tone-info .toast-icon { background: var(--info-soft); color: var(--info); }
.toast-enter-active, .toast-leave-active { transition: opacity 180ms ease, transform 180ms ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(16px); }
.toast-move { transition: transform 180ms ease; }
@media (max-width: 640px) {
  .toast-viewport { top: auto; right: 12px; bottom: calc(72px + env(safe-area-inset-bottom, 0px)); left: 12px; width: auto; }
  .toast-enter-from, .toast-leave-to { transform: translateY(12px); }
}
</style>
