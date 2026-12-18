<script setup lang="ts">
withDefaults(defineProps<{
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  disabled?: boolean;
  type?: 'button' | 'submit';
}>(), {
  variant: 'secondary',
  size: 'md',
  loading: false,
  disabled: false,
  type: 'button',
});
</script>

<template>
  <button
    class="app-button"
    :class="[`variant-${variant}`, `size-${size}`, { loading }]"
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading"
  >
    <span v-if="loading" class="spinner" aria-hidden="true" />
    <slot />
  </button>
</template>

<style scoped>
.app-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 130ms ease, border-color 130ms ease, color 130ms ease, box-shadow 130ms ease;
}
.size-md { min-height: var(--btn-h, 30px); padding: 0 11px; }
.size-sm { min-height: 26px; padding: 0 8px; font-size: 11.5px; }
:root[data-density="compact"] .size-sm { min-height: 24px; }
.variant-primary {
  background: var(--accent-solid);
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 14%), 0 1px 2px rgb(0 0 0 / 12%);
}
.variant-primary:hover:not(:disabled) { background: var(--accent-solid-hover); }
.variant-secondary {
  background: var(--bg-surface);
  border-color: var(--border-default);
  color: var(--text-primary);
  box-shadow: var(--shadow-card);
}
.variant-secondary:hover:not(:disabled) { background: var(--bg-hover); border-color: var(--border-strong); }
.variant-ghost { background: transparent; color: var(--text-secondary); }
.variant-ghost:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.variant-danger {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 32%, transparent);
  color: var(--danger);
  font-weight: 600;
}
.variant-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--danger) 16%, var(--bg-surface)); border-color: var(--danger); }
.app-button:active:not(:disabled) { transform: translateY(0.5px); }
.app-button:disabled { cursor: not-allowed; opacity: 0.5; }
.spinner {
  width: 12px;
  height: 12px;
  border: 1.8px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 650ms linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
</style>
