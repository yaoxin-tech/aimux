<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import { confirmHostState, resolveConfirm } from '@/composables/useConfirm';

onMounted(() => { confirmHostState.hostCount += 1; });
onBeforeUnmount(() => {
  confirmHostState.hostCount = Math.max(0, confirmHostState.hostCount - 1);
  if (confirmHostState.current) resolveConfirm(false);
});
</script>

<template>
  <AppConfirmDialog
    :model-value="Boolean(confirmHostState.current)"
    :title="confirmHostState.current?.options.title || '确认操作'"
    :description="confirmHostState.current?.options.description || ''"
    :confirm-label="confirmHostState.current?.options.confirmLabel || '确认'"
    :cancel-label="confirmHostState.current?.options.cancelLabel || '取消'"
    :tone="confirmHostState.current?.options.tone || 'danger'"
    :confirm-text="confirmHostState.current?.options.confirmText || ''"
    :items="confirmHostState.current?.options.items || []"
    :busy="confirmHostState.current?.busy || false"
    @update:model-value="!$event && resolveConfirm(false)"
    @confirm="resolveConfirm(true)"
  />
</template>
