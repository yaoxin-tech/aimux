<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from '@/components/base/AppIcon.vue';
import { useConfirm } from '@/composables/useConfirm';
import { taskCenterOpen, useTasks } from '@/stores/tasks';

const router = useRouter();
const tasks = useTasks();
const { confirm } = useConfirm();
const open = taskCenterOpen;
const rootRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);
const nowTick = ref(Date.now());
let tickTimer: ReturnType<typeof setInterval> | undefined;

watch(open, async (isOpen) => {
  if (tickTimer) clearInterval(tickTimer);
  if (isOpen) {
    nowTick.value = Date.now();
    tickTimer = setInterval(() => { nowTick.value = Date.now(); }, 1000);
    await nextTick();
    rootRef.value?.querySelector<HTMLElement>('.task-popover button, .task-popover')?.focus();
  } else {
    tickTimer = undefined;
    if (rootRef.value?.contains(document.activeElement)) triggerRef.value?.focus();
  }
});

function onDocClick(event: MouseEvent) {
  if (open.value && rootRef.value && !rootRef.value.contains(event.target as Node)) open.value = false;
}
function onEsc(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    open.value = false;
    triggerRef.value?.focus();
  }
}

async function onClear() {
  const ok = await confirm({
    title: '清空已完成任务记录？',
    description: '仅清除任务中心的历史展示，不影响运行日志与已安装的插件。',
    confirmLabel: '清空记录',
    tone: 'primary',
  });
  if (ok) tasks.clearFinished();
}

onMounted(() => {
  document.addEventListener('mousedown', onDocClick);
  document.addEventListener('keydown', onEsc);
});
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocClick);
  document.removeEventListener('keydown', onEsc);
  if (tickTimer) clearInterval(tickTimer);
});

function formatDuration(ms: number) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function timeAgo(ts: number) {
  const sec = Math.max(1, Math.round((nowTick.value - ts) / 1000));
  if (sec < 60) return `${sec} 秒前`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  return `${Math.floor(sec / 3600)} 小时前`;
}
</script>

<template>
  <div ref="rootRef" class="task-center">
    <button
      ref="triggerRef"
      type="button"
      class="icon-btn"
      :class="{ active: open }"
      title="后台任务"
      aria-label="后台任务"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span v-if="tasks.active.value.length" class="mini-spinner" />
      <AppIcon v-else name="tasks" :size="16" />
      <span v-if="tasks.active.value.length" class="task-badge num">{{ tasks.active.value.length }}</span>
    </button>

    <Transition name="pop">
      <div v-if="open" class="task-popover card" role="dialog" aria-label="任务列表" tabindex="-1">
        <header class="pop-head">
          <strong>后台任务</strong>
          <button v-if="tasks.recent.value.length" type="button" class="clear-btn" @click="onClear">清空记录</button>
        </header>
        <div class="pop-body">
          <p v-if="!tasks.items.length" class="task-empty">暂无任务。安装插件、刷新仓库或修复时会显示在这里。</p>
          <div v-for="item in [...tasks.active.value, ...tasks.recent.value]" :key="`${item.origin || 'local'}:${item.id}`" class="task-row" :data-status="item.status">
            <span class="task-state">
              <span v-if="item.status === 'running'" class="mini-spinner" />
              <AppIcon v-else :name="item.status === 'success' ? 'check' : 'alert'" :size="13" />
            </span>
            <div class="task-copy">
              <strong>{{ item.label }}</strong>
              <span>
                <template v-if="item.status === 'running'">执行中 · 已用 {{ formatDuration(nowTick - item.startedAt) }}</template>
                <template v-else>{{ item.detail }} · 耗时 {{ formatDuration((item.finishedAt || nowTick) - item.startedAt) }} · {{ timeAgo(item.startedAt) }}</template>
              </span>
            </div>
            <button
              v-if="item.status === 'error' && item.retry"
              type="button"
              class="retry-btn"
              @click="item.retry?.(); open = false"
            >重试</button>
          </div>
        </div>
        <footer class="pop-foot">
          <button type="button" @click="router.push('/logs'); open = false">查看完整运行日志</button>
        </footer>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.task-center { position: relative; }
.icon-btn {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.icon-btn:hover, .icon-btn.active { background: var(--bg-hover); color: var(--text-primary); border-color: var(--border-default); }
.task-badge {
  position: absolute;
  top: -4px;
  right: -5px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--accent-solid);
  color: white;
  font-size: 9px;
  font-weight: 700;
  line-height: 14px;
}
.mini-spinner {
  width: 13px;
  height: 13px;
  border: 1.8px solid var(--accent);
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 650ms linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.task-popover {
  position: absolute;
  top: 34px;
  right: 0;
  z-index: var(--z-popover);
  width: 340px;
  overflow: hidden;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-popover);
}
.pop-head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--border-default); font-size: 12px; }
.clear-btn { min-height: 24px; padding: 0 6px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); font-size: 11px; cursor: pointer; }
.clear-btn:hover { background: var(--bg-hover); color: var(--accent); }
.pop-body { max-height: 340px; overflow: auto; }
.task-empty { margin: 0; padding: 20px 14px; color: var(--text-muted); font-size: 11.5px; line-height: 1.6; text-align: center; }
.task-row { display: flex; align-items: flex-start; gap: 9px; padding: 9px 12px; border-bottom: 1px solid var(--border-default); }
.task-row:last-child { border-bottom: 0; }
.task-state { display: grid; place-items: center; width: 16px; height: 18px; flex: 0 0 auto; }
.task-row[data-status="success"] .task-state { color: var(--success); }
.task-row[data-status="error"] .task-state { color: var(--danger); }
.task-copy { display: grid; min-width: 0; flex: 1; gap: 1px; }
.task-copy strong { font-size: 12px; font-weight: 550; }
.task-copy span { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.retry-btn { min-height: 24px; padding: 2px 8px; border: 1px solid var(--border-default); border-radius: var(--radius-xs); background: var(--bg-surface); color: var(--accent); font-size: 11px; cursor: pointer; }
.retry-btn:hover { border-color: var(--accent); }
.pop-foot { padding: 7px 12px; border-top: 1px solid var(--border-default); background: var(--bg-subtle); }
.pop-foot button { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0; border: 0; background: transparent; color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.pop-foot button:hover { color: var(--accent); }
.pop-enter-active, .pop-leave-active { transition: opacity 130ms ease, transform 130ms ease; }
.pop-enter-from, .pop-leave-to { opacity: 0; transform: translateY(-4px); }
</style>
