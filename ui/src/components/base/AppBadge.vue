<script setup lang="ts">
import type { Tone } from '@/api/types';

withDefaults(defineProps<{ tone?: Tone; variant?: 'soft' | 'outline' }>(), {
  tone: 'neutral',
  variant: 'soft',
});
</script>

<template>
  <span class="app-badge" :class="[`tone-${tone}`, `variant-${variant}`]"><slot /></span>
</template>

<style scoped>
.app-badge {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  min-height: 19px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.01em;
  white-space: nowrap;
  background: var(--bg-subtle);
  color: var(--text-secondary);
}
.tone-success { background: var(--success-soft); color: var(--success); }
.tone-warning { background: var(--warning-soft); color: var(--warning); }
.tone-danger { background: var(--danger-soft); color: var(--danger); }
.tone-info { background: var(--info-soft); color: var(--info); }

.variant-outline { background: transparent; border-color: var(--border-default); color: var(--text-secondary); font-weight: 500; }
.variant-outline.tone-success { border-color: color-mix(in srgb, var(--success) 35%, transparent); }
.variant-outline.tone-warning { border-color: color-mix(in srgb, var(--warning) 35%, transparent); }
.variant-outline.tone-danger { border-color: color-mix(in srgb, var(--danger) 35%, transparent); }
.variant-outline.tone-info { border-color: color-mix(in srgb, var(--info) 35%, transparent); }
</style>
