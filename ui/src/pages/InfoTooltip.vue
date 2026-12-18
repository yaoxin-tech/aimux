<script setup lang="ts">
import { onBeforeUnmount, ref, useId } from 'vue';
import AppIcon from '@/components/base/AppIcon.vue';

const props = withDefaults(defineProps<{
  label?: string;
  align?: 'left' | 'right';
  width?: string;
}>(), {
  label: '查看统计口径说明',
  align: 'left',
  width: '280px',
});

const tooltipId = useId();
const open = ref(false);
const rootEl = ref<HTMLElement | null>(null);

function onDocPointerDown(event: PointerEvent) {
  if (!open.value) return;
  if (rootEl.value && event.target instanceof Node && !rootEl.value.contains(event.target)) {
    open.value = false;
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation();
    open.value = false;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', onDocPointerDown);
  onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown));
}
</script>

<template>
  <span
    ref="rootEl"
    class="info-tip"
    @mouseenter="open = true"
    @mouseleave="open = false"
    @keydown="onKeydown"
  >
    <button
      type="button"
      class="info-tip-trigger"
      :aria-label="props.label"
      :aria-describedby="open ? tooltipId : undefined"
      :aria-expanded="open"
      @click.stop="open = !open"
      @focus="open = true"
      @blur="open = false"
    >
      <AppIcon name="help" :size="12" />
    </button>
    <span
      v-if="open"
      :id="tooltipId"
      role="tooltip"
      class="info-tip-bubble"
      :class="`align-${align}`"
      :style="{ width }"
    >
      <slot />
    </span>
  </span>
</template>

<style scoped>
.info-tip { position: relative; display: inline-flex; align-items: center; }
.info-tip-trigger {
  display: inline-grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: help;
}
.info-tip-trigger:hover, .info-tip-trigger:focus-visible { background: var(--bg-hover); color: var(--accent); outline: none; }
.info-tip-bubble {
  position: absolute;
  top: calc(100% + 6px);
  z-index: var(--z-popover, 130);
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated, var(--bg-surface));
  color: var(--text-secondary);
  box-shadow: var(--shadow-popover, 0 8px 24px rgb(0 0 0 / 16%));
  font-size: 11px;
  font-weight: 400;
  line-height: 1.6;
  text-align: left;
  white-space: normal;
  letter-spacing: 0;
}
.info-tip-bubble.align-left { left: -6px; }
.info-tip-bubble.align-right { right: -6px; }
</style>
