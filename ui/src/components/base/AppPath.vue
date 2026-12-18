<script setup lang="ts">
import { ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { copyText, middleEllipsis } from '@/utils/format';

const props = withDefaults(defineProps<{
  value: string;
  max?: number;
  copyable?: boolean;
}>(), {
  max: 42,
  copyable: true,
});

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

async function onCopy() {
  if (!props.copyable) return;
  if (await copyText(props.value)) {
    copied.value = true;
    clearTimeout(timer);
    timer = setTimeout(() => { copied.value = false; }, 1400);
  }
}
</script>

<template>
  <button
    v-if="copyable"
    type="button"
    class="app-path mono"
    :title="`${value}（点击复制完整路径）`"
    @click.stop="onCopy"
  >
    <span class="path-text">{{ middleEllipsis(value, max) }}</span>
    <AppIcon :name="copied ? 'check' : 'copy'" :size="11" :class="{ copied }" />
  </button>
  <span v-else class="app-path mono" :title="value"><span class="path-text">{{ middleEllipsis(value, max) }}</span></span>
</template>

<style scoped>
.app-path {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  max-width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
  vertical-align: baseline;
}
.path-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.app-path:hover { color: var(--accent); }
.app-path svg { opacity: 0; transition: opacity 120ms ease; }
.app-path:hover svg, .app-path svg.copied { opacity: 1; }
.app-path svg.copied { color: var(--success); }
</style>
