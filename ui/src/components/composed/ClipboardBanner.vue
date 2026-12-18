<script setup lang="ts">
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import type { RepoInputMatch } from '@/composables/useRepoInput';

defineProps<{ match: RepoInputMatch }>();
const emit = defineEmits<{ add: []; dismiss: [] }>();
</script>

<template>
  <Teleport to="body">
    <Transition name="clip-pop">
      <div class="clipboard-banner" role="status" aria-live="polite">
        <span class="clip-icon"><AppIcon name="clipboard" :size="14" /></span>
        <div class="clip-copy">
          <strong>检测到剪贴板中的{{ match.kind === 'local' ? '本地插件路径' : '插件仓库' }}</strong>
          <code class="mono" :title="match.raw">{{ match.label }}</code>
        </div>
        <div class="clip-actions">
          <AppButton size="sm" variant="primary" @click="emit('add')">前往添加</AppButton>
          <button type="button" class="clip-close" aria-label="忽略该仓库提示" title="忽略" @click="emit('dismiss')">
            <AppIcon name="x" :size="13" />
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.clipboard-banner {
  position: fixed;
  right: 16px;
  bottom: calc(var(--statusbar-height) + 12px);
  z-index: var(--z-hint);
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(460px, calc(100vw - 32px));
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border-default));
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  box-shadow: var(--shadow-popover);
}
.clip-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
}
.clip-copy { display: grid; gap: 1px; min-width: 0; flex: 1; }
.clip-copy strong { color: var(--text-primary); font-size: 12px; font-weight: 600; }
.clip-copy code {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.clip-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.clip-close {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.clip-close:hover { background: var(--bg-hover); color: var(--text-primary); }
.clip-pop-enter-active, .clip-pop-leave-active { transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-base) var(--ease-out); }
.clip-pop-enter-from, .clip-pop-leave-to { opacity: 0; transform: translateY(8px); }
</style>
