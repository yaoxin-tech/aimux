<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { controlDesktopWindow, desktopInvoke, type WindowControlAction } from '@/platform/desktop';
import { useToast } from '@/composables/useToast';

const maximized = ref(false);
const toast = useToast();

function onNativeState(event: Event) {
  const detail = (event as CustomEvent<{ maximized?: boolean }>).detail;
  if (typeof detail?.maximized === 'boolean') maximized.value = detail.maximized;
}

async function syncMaximized() {
  const native = await desktopInvoke<boolean>('is_window_maximized');
  if (typeof native === 'boolean') maximized.value = native;
}

async function run(action: WindowControlAction) {
  const ok = await controlDesktopWindow(action);
  if (!ok) {
    toast.error('窗口操作未生效', '桌面壳未响应，可在系统托盘中退出后重新打开客户端');
  }
}

function toggleMaximize() {
  void run('toggle-maximize');
}

onMounted(() => {
  void syncMaximized();
  window.addEventListener('aimux:window-state', onNativeState);
  window.addEventListener('resize', syncMaximized);
});
onBeforeUnmount(() => {
  window.removeEventListener('aimux:window-state', onNativeState);
  window.removeEventListener('resize', syncMaximized);
});
</script>

<template>
  <div class="win-controls" role="group" aria-label="窗口控制">
    <button type="button" class="win-btn" title="最小化" aria-label="最小化窗口" @click="run('minimize')">
      <AppIcon name="minus" :size="13" />
    </button>
    <button type="button" class="win-btn" :title="maximized ? '还原' : '最大化'" :aria-label="maximized ? '还原窗口' : '最大化窗口'" @click="toggleMaximize">
      <AppIcon :name="maximized ? 'restore' : 'square'" :size="12" />
    </button>
    <button type="button" class="win-btn close-btn" title="隐藏到系统托盘" aria-label="关闭窗口（隐藏到托盘）" @click="run('close')">
      <AppIcon name="x" :size="13" />
    </button>
  </div>
</template>

<style scoped>
.win-controls {
  display: flex;
  align-self: stretch;
  align-items: stretch;
  margin-right: -12px;
  margin-left: 2px;
  -webkit-app-region: no-drag;
}
.win-btn {
  display: grid;
  place-items: center;
  width: 40px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-secondary);
  cursor: default;
  transition: background-color var(--dur-fast) ease, color var(--dur-fast) ease;
}
.win-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.close-btn:hover { background: #e81123; color: #fff; }
</style>
