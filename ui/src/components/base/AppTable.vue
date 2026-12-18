<script setup lang="ts">
withDefaults(defineProps<{
  loading?: boolean;
  empty?: boolean;
  emptyText?: string;
}>(), {
  loading: false,
  empty: false,
  emptyText: '暂无数据',
});
</script>

<template>
  <div class="table-wrap card" :aria-busy="loading">
    <div v-if="loading" class="table-loading">
      <span class="sr-only">正在加载…</span>
      <div v-for="i in 3" :key="i" class="skeleton skeleton-row" />
    </div>
    <div v-else-if="empty" class="table-state">
      <span class="empty-icon" aria-hidden="true">∅</span>
      {{ emptyText }}
    </div>
    <table v-else>
      <thead><slot name="head" /></thead>
      <tbody><slot /></tbody>
    </table>
  </div>
</template>

<style scoped>
.table-wrap { overflow: auto; }
.table-loading { display: grid; gap: 10px; padding: 14px 12px; }
.skeleton-row { height: calc(var(--row-py) * 2 + 14px); }
.table-state { display: grid; justify-items: center; gap: 6px; padding: 32px; text-align: center; color: var(--text-muted); font-size: 12px; }
.empty-icon { font-size: 18px; opacity: 0.5; }
table { width: 100%; border-collapse: collapse; }
:deep(th) {
  padding: 8px 12px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
:deep(td) { padding: var(--row-py) 12px; border-top: 1px solid var(--border-default); vertical-align: top; }
:deep(tbody tr:hover) { background: var(--bg-hover); }
</style>
