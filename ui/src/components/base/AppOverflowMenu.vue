<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';

export interface OverflowItem {
  label: string;
  icon?: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

const props = withDefaults(defineProps<{
  items: OverflowItem[];
  label?: string;
  text?: string;
  icon?: string;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'ghost' | 'secondary';
}>(), {
  label: '',
  text: '',
  icon: '',
  disabled: false,
  loading: false,
  variant: 'ghost',
});

const open = ref(false);
const triggerRef = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const menuStyle = ref<Record<string, string>>({});

async function toggle() {
  if (props.disabled || props.loading) return;
  open.value = !open.value;
  if (!open.value) return;
  await nextTick();
  const rect = triggerRef.value?.getBoundingClientRect();
  if (rect) {
    const menuWidth = 190;
    const left = Math.min(Math.max(12, rect.right - menuWidth), window.innerWidth - menuWidth - 12);
    const top = Math.min(rect.bottom + 6, window.innerHeight - 220);
    menuStyle.value = {
      top: `${Math.round(Math.max(12, top))}px`,
      left: `${Math.round(left)}px`,
    };
  }
  menuRef.value?.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
}

function close(restoreFocus: boolean | Event = false) {
  if (!open.value) return;
  open.value = false;
  if (restoreFocus === true) {
    void nextTick(() => triggerRef.value?.querySelector('button')?.focus());
  }
}

function onDocKeydown(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.stopPropagation();
    close(true);
    return;
  }
  if (!menuRef.value) return;
  const nodes = Array.from(menuRef.value.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)'));
  if (!nodes.length) return;
  const current = nodes.indexOf(document.activeElement as HTMLElement);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    nodes[(current + 1 + nodes.length) % nodes.length].focus();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    nodes[(current - 1 + nodes.length) % nodes.length].focus();
  } else if (event.key === 'Home') {
    event.preventDefault();
    nodes[0].focus();
  } else if (event.key === 'End') {
    event.preventDefault();
    nodes[nodes.length - 1].focus();
  }
}

function pick(item: OverflowItem) {
  if (item.disabled) return;
  close(true);
  item.run();
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onDocKeydown);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', close, true);
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onDocKeydown);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', close, true);
  });
}
</script>

<template>
  <div ref="triggerRef" class="overflow-root">
    <AppButton
      size="sm"
      :variant="text ? (variant === 'secondary' ? 'secondary' : 'ghost') : 'ghost'"
      :disabled="disabled || loading"
      :aria-label="label || text || '更多操作'"
      :title="label || text || '更多操作'"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="toggle"
    >
      <AppIcon v-if="loading" name="refresh" :size="13" class="spin" />
      <AppIcon v-else-if="icon" :name="icon" :size="13" />
      <template v-if="text">{{ text }}<AppIcon name="chevron-down" :size="11" /></template>
      <AppIcon v-else name="more" :size="15" />
    </AppButton>
    <Teleport to="body">
      <div v-if="open" class="menu-scrim" @mousedown="close()" />
      <Transition name="pop">
        <div v-if="open" ref="menuRef" class="overflow-menu" role="menu" :aria-label="label || text || '更多操作'" :style="menuStyle">
          <button
            v-for="item in items"
            :key="item.label"
            type="button"
            role="menuitem"
            class="menu-item"
            :class="{ danger: item.danger }"
            :disabled="item.disabled"
            @click="pick(item)"
          >
            <AppIcon v-if="item.icon" :name="item.icon" :size="13" />
            {{ item.label }}
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.overflow-root { display: inline-flex; }
.menu-scrim { position: fixed; inset: 0; z-index: calc(var(--z-popover) - 1); }
.overflow-menu {
  position: fixed;
  z-index: var(--z-popover);
  display: grid;
  min-width: 190px;
  padding: 4px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  box-shadow: var(--shadow-popover);
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 6px 9px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.menu-item:hover:not(:disabled), .menu-item:focus-visible { background: var(--bg-hover); color: var(--text-primary); }
.menu-item:disabled { opacity: 0.5; cursor: not-allowed; }
.menu-item.danger { color: var(--danger); }
.spin { animation: overflow-spin 0.8s linear infinite; }
@keyframes overflow-spin { to { transform: rotate(360deg); } }
</style>
