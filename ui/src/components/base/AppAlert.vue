<script setup lang="ts">
import type { Tone } from '@/api/types';

withDefaults(defineProps<{
  tone?: Exclude<Tone, 'neutral'>;
  title?: string;
  description?: string;
}>(), {
  tone: 'info',
  title: '',
  description: '',
});
</script>

<template>
  <div class="app-alert" :class="`tone-${tone}`" :role="tone === 'danger' ? 'alert' : 'status'">
    <div v-if="title" class="alert-title">{{ title }}</div>
    <div v-if="description" class="alert-description">{{ description }}</div>
    <div v-if="$slots.default" class="alert-content"><slot /></div>
  </div>
</template>

<style scoped>
.app-alert {
  padding: 12px 14px;
  border: 1px solid var(--border-default);
  border-left-width: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
}
.alert-title { font-weight: 650; }
.alert-description, .alert-content { margin-top: 3px; color: var(--text-secondary); font-size: 13px; }
.tone-info { border-left-color: var(--info); background: var(--info-soft); }
.tone-success { border-left-color: var(--success); background: var(--success-soft); }
.tone-warning { border-left-color: var(--warning); background: var(--warning-soft); }
.tone-danger { border-left-color: var(--danger); background: var(--danger-soft); }
.tone-info .alert-description, .tone-success .alert-description, .tone-warning .alert-description, .tone-danger .alert-description { color: inherit; opacity: 0.88; }
</style>
