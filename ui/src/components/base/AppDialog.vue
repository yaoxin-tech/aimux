<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { isTopOverlay, lockBackground, overlayZIndex, pushOverlay, removeOverlay, unlockBackground } from '@/platform/overlayStack';
import AppButton from './AppButton.vue';
import AppIcon from './AppIcon.vue';

const props = withDefaults(defineProps<{
  modelValue: boolean;
  title: string;
  width?: string;
  bodyPadding?: string;
  closeOnOverlay?: boolean;
  closeOnEsc?: boolean;
  busy?: boolean;
}>(), {
  width: '680px',
  bodyPadding: 'var(--dialog-p)',
  closeOnOverlay: true,
  closeOnEsc: true,
  busy: false,
});

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const dialogRef = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
let overlayId: symbol | null = null;

function close() {
  if (props.busy) return;
  emit('update:modelValue', false);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function onKeydown(event: KeyboardEvent) {
  if (!props.modelValue || !overlayId || !isTopOverlay(overlayId)) return;
  if (event.key === 'Escape') {
    if (props.closeOnEsc && !props.busy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }
    return;
  }
  if (event.key !== 'Tab' || !dialogRef.value) return;
  // Allow focus to move into the global toast viewport (e.g. Undo action) and back.
  const toastViewport = document.querySelector<HTMLElement>('.toast-viewport');
  const active = document.activeElement as HTMLElement | null;
  if (active && toastViewport?.contains(active)) return;
  const nodes = Array.from(dialogRef.value.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!nodes.length) {
    event.preventDefault();
    dialogRef.value.focus();
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    // If an interactive toast is present, let Tab reach it before wrapping.
    const toastAction = toastViewport?.querySelector<HTMLElement>('button:not([disabled])');
    if (toastAction) {
      event.preventDefault();
      toastAction.focus();
      return;
    }
    event.preventDefault();
    first.focus();
  }
}

watch(() => props.modelValue, async (open) => {
  if (open) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayId = pushOverlay('dialog');
    document.addEventListener('keydown', onKeydown);
    lockBackground();
    await nextTick();
    const auto = dialogRef.value?.querySelector<HTMLElement>('[autofocus]');
    (auto || dialogRef.value)?.focus();
  } else {
    document.removeEventListener('keydown', onKeydown);
    if (overlayId) {
      removeOverlay(overlayId);
      overlayId = null;
      unlockBackground();
    }
    if (previousFocus?.isConnected) {
      previousFocus.focus();
    } else {
      document.querySelector<HTMLElement>('main.content, [role="main"]')?.focus();
    }
    previousFocus = null;
  }
}, { immediate: true });

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  if (overlayId) {
    removeOverlay(overlayId);
    overlayId = null;
    unlockBackground();
  }
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      class="dialog-overlay"
      :style="{ zIndex: overlayId ? overlayZIndex(overlayId, 120) : 120 }"
      @mousedown.self="closeOnOverlay && close()"
    >
      <section
        ref="dialogRef"
        class="app-dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        :aria-busy="busy"
        :style="{ maxWidth: width }"
        tabindex="-1"
      >
        <slot name="header" :close="close">
          <header class="dialog-header">
            <h2>{{ title }}</h2>
            <AppButton variant="ghost" size="sm" aria-label="关闭弹窗" :disabled="busy" @click="close">
              <AppIcon name="x" :size="15" />
            </AppButton>
          </header>
        </slot>
        <div class="dialog-body" :style="{ padding: bodyPadding }"><slot /></div>
        <footer v-if="$slots.footer" class="dialog-footer"><slot name="footer" /></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-dialog);
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgb(10 15 22 / 52%);
  animation: overlay-in 140ms ease;
}
.app-dialog {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: min(86dvh, 780px);
  overflow: hidden;
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-overlay);
  outline: none;
  animation: dialog-in 160ms ease;
}
.dialog-header, .dialog-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: calc(var(--dialog-p) * 0.78) var(--dialog-p);
}
.dialog-header { justify-content: space-between; border-bottom: 1px solid var(--border-default); }
.dialog-header h2 { margin: 0; font-size: 16px; }
.dialog-body { overflow: auto; padding: var(--dialog-p); overscroll-behavior: contain; }
.dialog-footer { justify-content: flex-end; flex-wrap: wrap; border-top: 1px solid var(--border-default); }
@keyframes overlay-in { from { opacity: 0; } }
@keyframes dialog-in { from { opacity: 0; transform: translateY(8px) scale(0.99); } }
@media (max-width: 640px) {
  .dialog-overlay { align-items: end; padding: 0; }
  .app-dialog {
    max-width: 100% !important;
    max-height: 94dvh;
    border-right: 0;
    border-bottom: 0;
    border-left: 0;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  }
  .dialog-footer { padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
}
</style>
