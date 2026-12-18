<script setup lang="ts">
withDefaults(defineProps<{
  variant?: 'kpi' | 'rows' | 'table' | 'timeline' | 'cards';
  count?: number;
}>(), {
  variant: 'rows',
  count: 5,
});
</script>

<template>
  <div class="skeleton-root" :class="`variant-${variant}`" aria-busy="true" aria-label="正在加载">
    <span class="sr-only">正在加载…</span>
    <template v-if="variant === 'kpi'">
      <div v-for="i in 4" :key="i" class="card sk-kpi">
        <div class="skeleton sk-line w-40" />
        <div class="skeleton sk-number" />
        <div class="skeleton sk-line w-60" />
      </div>
    </template>
    <template v-else-if="variant === 'table'">
      <div class="card sk-table">
        <div class="sk-table-head"><div v-for="i in 4" :key="i" class="skeleton sk-line w-60" /></div>
        <div v-for="i in count" :key="i" class="sk-table-row">
          <div class="skeleton sk-line w-40" />
          <div class="skeleton sk-line w-60" />
          <div class="skeleton sk-line w-80" />
        </div>
      </div>
    </template>
    <template v-else-if="variant === 'timeline'">
      <div class="card sk-timeline">
        <div class="skeleton sk-line w-40" />
        <div v-for="i in count" :key="i" class="sk-event">
          <div class="skeleton sk-time" />
          <div class="skeleton sk-dot" />
          <div class="sk-event-copy">
            <div class="skeleton sk-line w-40" />
            <div class="skeleton sk-line w-80" />
          </div>
        </div>
      </div>
    </template>
    <template v-else-if="variant === 'cards'">
      <div v-for="i in count" :key="i" class="card sk-card">
        <div class="skeleton sk-avatar" />
        <div class="sk-card-copy">
          <div class="skeleton sk-line w-40" />
          <div class="skeleton sk-line w-80" />
          <div class="skeleton sk-line w-60" />
        </div>
      </div>
    </template>
    <template v-else>
      <div v-for="i in count" :key="i" class="card sk-row">
        <div class="skeleton sk-line w-40" />
        <div class="skeleton sk-line w-80" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.skeleton-root { display: grid; gap: 12px; }
.variant-kpi { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.sk-kpi { display: grid; gap: 10px; padding: var(--card-p, 14px); }
.sk-line { height: 11px; }
.sk-number { width: 72px; height: 26px; }
.sk-table { overflow: hidden; }
.sk-table-head { display: grid; grid-template-columns: 1fr 2fr 3fr 1fr; gap: 16px; padding: 12px 16px; background: var(--bg-subtle); }
.sk-table-row { display: grid; grid-template-columns: 1fr 2fr 3fr; gap: 16px; padding: 13px 16px; border-top: 1px solid var(--border-default); }
.sk-timeline { display: grid; gap: 14px; padding: 14px 16px; }
.sk-event { display: grid; grid-template-columns: 60px 20px 1fr; gap: 12px; align-items: start; }
.sk-time { width: 52px; height: 11px; }
.sk-dot { width: 18px; height: 18px; border-radius: 50%; }
.sk-event-copy { display: grid; gap: 7px; }
.sk-card, .sk-row { display: flex; gap: 12px; padding: var(--card-p, 14px); }
.sk-avatar { width: 32px; height: 32px; flex: 0 0 auto; border-radius: var(--radius-sm); }
.sk-card-copy { display: grid; flex: 1; gap: 8px; }
.sk-row { display: grid; gap: 8px; }
.w-40 { width: 40%; }
.w-60 { width: 60%; }
.w-80 { width: 80%; }
@media (max-width: 900px) { .variant-kpi { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
