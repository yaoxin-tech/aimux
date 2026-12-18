<script setup lang="ts">
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';

const props = withDefaults(defineProps<{
  title: string;
  description?: string;
  icon?: string;
  illustration?: 'box' | 'plug' | 'log' | 'search' | 'folder';
}>(), {
  description: '',
  icon: '',
  illustration: undefined,
});

const KIND_MAP: Record<string, NonNullable<typeof props.illustration>> = {
  plugins: 'plug',
  installed: 'box',
  matrix: 'plug',
  logs: 'log',
  journal: 'log',
  search: 'search',
  folder: 'folder',
};

const kind = computed(() => props.illustration || (props.icon ? KIND_MAP[props.icon] || 'box' : null));
</script>

<template>
  <div class="empty-state">
    <div v-if="kind" class="empty-illustration" aria-hidden="true">
      <svg width="84" height="60" viewBox="0 0 84 60" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
        <ellipse cx="42" cy="52" rx="26" ry="3.5" class="illo-shadow" />
        <template v-if="kind === 'plug'">
          <rect x="24" y="18" width="24" height="22" rx="5" class="illo-fill" />
          <path d="M31 18v-5m10 5v-5M31 40v5m10-5v5" />
          <path d="M48 27h8a6 6 0 0 1 6 6v9" />
          <circle cx="62" cy="45" r="3" class="illo-accent" />
        </template>
        <template v-else-if="kind === 'log'">
          <rect x="22" y="10" width="40" height="40" rx="5" class="illo-fill" />
          <path d="M29 20h14M29 27h26M29 34h20M29 41h10" />
          <circle cx="54" cy="19" r="2.5" class="illo-accent" />
        </template>
        <template v-else-if="kind === 'search'">
          <rect x="18" y="14" width="34" height="30" rx="5" class="illo-fill" />
          <path d="M25 23h14M25 29h10" />
          <circle cx="52" cy="34" r="8" class="illo-accent-fill" />
          <path d="m58 40 7 7" class="illo-accent" />
        </template>
        <template v-else-if="kind === 'folder'">
          <path d="M18 20a4 4 0 0 1 4-4h12l5 5h23a4 4 0 0 1 4 4v19a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4Z" class="illo-fill" />
          <path d="M18 27h48" />
          <path d="M42 33v10m-4-4 4 4 4-4" class="illo-accent" />
        </template>
        <template v-else>
          <path d="m42 10 20 10v22L42 52 22 42V20Z" class="illo-fill" />
          <path d="m22 20 20 10 20-10M42 30v22" />
          <path d="m32 15 20 10" class="illo-accent" />
        </template>
      </svg>
    </div>
    <div v-else-if="icon" class="empty-icon"><AppIcon :name="icon" :size="20" /></div>
    <div class="empty-title">{{ title }}</div>
    <p v-if="description">{{ description }}</p>
    <div v-if="$slots.default" class="empty-action"><slot /></div>
  </div>
</template>

<style scoped>
.empty-state { display: grid; justify-items: center; padding: 36px 20px; text-align: center; color: var(--text-secondary); }
.empty-illustration { margin-bottom: 8px; color: var(--text-muted); }
.illo-fill { fill: var(--bg-subtle); stroke: var(--border-strong); }
.illo-shadow { fill: var(--bg-subtle); stroke: none; }
.illo-accent { stroke: var(--accent); }
.illo-accent-fill { fill: var(--accent-soft); stroke: var(--accent); }
.empty-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  margin-bottom: 10px;
  border: 1px solid var(--border-default);
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--text-muted);
}
.empty-title { color: var(--text-primary); font-size: 13px; font-weight: 600; }
.empty-state p { max-width: 460px; margin: 5px auto 0; font-size: 12px; line-height: 1.6; }
.empty-action { margin-top: 14px; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
</style>
