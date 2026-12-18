<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppButton from './AppButton.vue';
import AppDialog from './AppDialog.vue';
import AppIcon from './AppIcon.vue';

const props = withDefaults(defineProps<{
  modelValue: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  tone?: 'danger' | 'warning' | 'primary';
  confirmText?: string;
  items?: Array<{ label: string; detail?: string }>;
}>(), {
  description: '',
  confirmLabel: '确认',
  cancelLabel: '取消',
  busy: false,
  tone: 'primary',
  confirmText: '',
  items: () => [],
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  confirm: [];
}>();

const typed = ref('');
watch(() => props.modelValue, (open) => { if (open) typed.value = ''; });

const canConfirm = computed(() => !props.busy && (!props.confirmText || typed.value.trim() === props.confirmText));

function submit() {
  if (canConfirm.value) emit('confirm');
}
</script>

<template>
  <AppDialog :model-value="modelValue" :title="title" width="520px" :close-on-overlay="false" :busy="busy" @update:model-value="emit('update:modelValue', $event)">
    <div class="confirm-body">
      <div class="confirm-lead">
        <span class="confirm-icon" :class="`tone-${tone}`">
          <AppIcon :name="tone === 'primary' ? 'check' : 'alert'" :size="17" />
        </span>
        <p v-if="description">{{ description }}</p>
      </div>

      <ul v-if="items.length" class="impact-list">
        <li v-for="(item, index) in items" :key="index">
          <strong>{{ item.label }}</strong>
          <span v-if="item.detail">{{ item.detail }}</span>
        </li>
      </ul>

      <slot />

      <label v-if="confirmText" class="type-confirm">
        <span>请输入 <code class="mono">{{ confirmText }}</code> 以确认操作：</span>
        <input
          v-model="typed"
          class="text-input mono"
          type="text"
          :placeholder="confirmText"
          :disabled="busy"
          :aria-invalid="Boolean(typed && typed.trim() !== confirmText)"
          autofocus
          @keydown.enter.prevent="submit"
        />
        <small v-if="typed && typed.trim() !== confirmText" class="field-error">输入内容与确认文本不一致</small>
        <small v-else class="type-hint">按 Enter 可直接确认</small>
      </label>
    </div>

    <template #footer>
      <AppButton :disabled="busy" @click="emit('update:modelValue', false)">{{ cancelLabel }}</AppButton>
      <AppButton :variant="tone === 'primary' ? 'primary' : 'danger'" :loading="busy" :disabled="!canConfirm" @click="submit">
        {{ confirmLabel }}
      </AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.confirm-body { display: grid; gap: 12px; }
.type-hint { color: var(--text-muted); font-size: 11px; }
.confirm-lead { display: flex; align-items: flex-start; gap: 10px; }
.confirm-lead p { margin: 2px 0 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.6; }
.confirm-icon { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 auto; border-radius: 50%; }
.confirm-icon.tone-danger { background: var(--danger-soft); color: var(--danger); }
.confirm-icon.tone-warning { background: var(--warning-soft); color: var(--warning); }
.confirm-icon.tone-primary { background: var(--accent-soft); color: var(--accent); }
.impact-list { display: grid; gap: 6px; margin: 0; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); list-style: none; }
.impact-list li { display: grid; gap: 1px; font-size: 12px; }
.impact-list li strong { font-weight: 600; }
.impact-list li span { color: var(--text-muted); font-size: 11px; }
.type-confirm { display: grid; gap: 6px; color: var(--text-secondary); font-size: 12px; }
.type-confirm code { color: var(--danger); font-size: 11.5px; }
</style>
