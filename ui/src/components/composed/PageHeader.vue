<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
}>();
</script>

<template>
  <header class="page-header">
    <div class="page-heading">
      <h1>{{ title }}</h1>
      <p v-if="description">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="page-actions"><slot name="actions" /></div>
  </header>
</template>

<style scoped>
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
}
.page-heading { min-width: 0; }
h1 { margin: 0; font-size: 19px; font-weight: 650; line-height: 1.35; letter-spacing: -0.015em; }
p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
.page-actions { display: flex; align-items: center; flex-shrink: 0; flex-wrap: wrap; gap: 8px; }
@media (max-width: 820px) {
  .page-header { flex-direction: column; align-items: stretch; gap: 12px; margin-bottom: 16px; }
  .page-actions { width: 100%; }
}
</style>
