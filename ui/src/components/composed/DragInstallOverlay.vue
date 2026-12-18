<script setup lang="ts">
import AppIcon from '@/components/base/AppIcon.vue';

defineProps<{ label: string; busy?: boolean }>();
</script>

<template>
  <Teleport to="body">
    <Transition name="pop">
      <div class="drag-overlay" aria-live="polite">
        <div class="drag-zone">
          <span class="drag-icon"><AppIcon :name="busy ? 'refresh' : 'download'" :size="28" /></span>
          <strong>{{ busy ? '正在导入…' : '松开鼠标，添加到 aimux' }}</strong>
          <p class="mono">{{ label }}</p>
          <small>支持插件仓库 URL · 本地插件文件夹 · plugin.zip</small>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drag-overlay {
  position: fixed;
  inset: 0;
  z-index: 400;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg-page) 55%, rgb(10 15 25 / 55%));
  backdrop-filter: blur(4px);
}
.drag-zone {
  display: grid;
  justify-items: center;
  gap: 10px;
  width: min(520px, 100%);
  padding: 42px 28px;
  border: 2px dashed var(--accent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--bg-elevated) 94%, transparent);
  box-shadow: var(--shadow-overlay);
  text-align: center;
}
.drag-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: var(--accent-soft);
  color: var(--accent);
}
.drag-zone strong { font-size: 15px; }
.drag-zone p { margin: 0; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.drag-zone small { color: var(--text-muted); font-size: 11px; }
</style>
