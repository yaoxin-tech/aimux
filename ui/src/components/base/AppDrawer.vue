<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { isTopOverlay, lockBackground, overlayZIndex, pushOverlay, removeOverlay, unlockBackground } from '@/platform/overlayStack';
import AppButton from './AppButton.vue';
import AppIcon from './AppIcon.vue';

const props = withDefaults(defineProps<{
  modelValue: boolean;
  title: string;
  description?: string;
  width?: string;
}>(), {
  description: '',
  width: '440px',
});

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const drawerRef = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
let overlayId: symbol | null = null;

function close() {
  emit('update:modelValue', false);
}

function onKeydown(event: KeyboardEvent) {
  if (!props.modelValue || !overlayId || !isTopOverlay(overlayId)) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
    return;
  }
  if (event.key !== 'Tab' || !drawerRef.value) return;
  const nodes = Array.from(drawerRef.value.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

watch(() => props.modelValue, async (open) => {
  if (open) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayId = pushOverlay('drawer');
    document.addEventListener('keydown', onKeydown);
    lockBackground();
    await nextTick();
    drawerRef.value?.focus();
  } else {
    document.removeEventListener('keydown', onKeydown);
    if (overlayId) {
      removeOverlay(overlayId);
      overlayId = null;
      unlockBackground();
    }
    previousFocus?.focus?.();
    previousFocus = null;
  }
});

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
    <Transition name="drawer">
      <div
        v-if="modelValue"
        class="drawer-overlay"
        :style="{ zIndex: overlayId ? overlayZIndex(overlayId, 110) : 110 }"
        @mousedown.self="close"
      >
        <aside
          ref="drawerRef"
          class="app-drawer"
          role="dialog"
          aria-modal="true"
          :aria-label="title"
          :style="{ width }"
          tabindex="-1"
        >
          <header class="drawer-header">
            <div>
              <h2>{{ title }}</h2>
              <p v-if="description">{{ description }}</p>
            </div>
            <AppButton variant="ghost" size="sm" aria-label="关闭抽屉" @click="close">
              <AppIcon name="x" :size="15" />
            </AppButton>
          </header>
          <div class="drawer-body"><slot /></div>
          <footer v-if="$slots.footer" class="drawer-footer"><slot name="footer" /></footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drawer-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-drawer);
  display: flex;
  justify-content: flex-end;
  background: rgb(5 8 14 / 42%);
  backdrop-filter: blur(2px);
}
.app-drawer {
  display: flex;
  flex-direction: column;
  max-width: calc(100vw - 24px);
  height: 100%;
  background: var(--bg-surface);
  border-left: 1px solid var(--border-default);
  box-shadow: var(--shadow-overlay);
  outline: none;
}
.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  border-bottom: 1px solid var(--border-default);
}
.drawer-header h2 { margin: 0; font-size: 15px; font-weight: 650; }
.drawer-header p { margin: 3px 0 0; color: var(--text-muted); font-size: 11.5px; }
.drawer-body { flex: 1; overflow: auto; padding: var(--dialog-p); overscroll-behavior: contain; }
.drawer-footer { display: flex; justify-content: flex-end; gap: 8px; padding: 12px var(--dialog-p); border-top: 1px solid var(--border-default); }
.drawer-enter-active, .drawer-leave-active { transition: opacity 180ms ease; }
.drawer-enter-active .app-drawer, .drawer-leave-active .app-drawer { transition: transform 200ms cubic-bezier(0.2, 0, 0, 1); }
.drawer-enter-from, .drawer-leave-to { opacity: 0; }
.drawer-enter-from .app-drawer, .drawer-leave-to .app-drawer { transform: translateX(24px); }
</style>
