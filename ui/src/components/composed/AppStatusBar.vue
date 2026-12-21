<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from '@/components/base/AppIcon.vue';
import { isTauriDesktop, openDesktopPath, quitDesktopApp } from '@/platform/desktop';
import { useConfirm } from '@/composables/useConfirm';
import { connectionState } from '@/stores/connection';
import { checkForUpdates, updateState } from '@/stores/update';
import { taskCenterOpen, useTasks } from '@/stores/tasks';
import { useToast } from '@/composables/useToast';
import { usePageRefresh } from '@/composables/usePageRefresh';
import type { OverviewResponse, SettingsResponse } from '@/api/types';
import { dashboardApi } from '@/api/dashboard';
import { copyText } from '@/utils/format';

const router = useRouter();
const toast = useToast();
const { confirm } = useConfirm();
const tasks = useTasks();
const desktop = isTauriDesktop();
const overview = ref<OverviewResponse | null>(null);
const settings = ref<SettingsResponse | null>(null);

const endpoint = computed(() => {
  if (!settings.value) return connectionState.online ? '127.0.0.1' : '离线';
  return `${settings.value.dashboard.host}:${settings.value.meta.port}`;
});

async function onQuitApp() {
  const ok = await confirm({
    title: '退出 aimux 管理端？',
    description: '退出后宿主中已安装的插件仍会独立运行，不受影响；下次可从开始菜单或桌面图标重新打开。',
    confirmLabel: '退出管理端',
    tone: 'primary',
  });
  if (ok) await quitDesktopApp();
}

const hostCount = computed(() => overview.value?.hosts.filter((h) => !h.notDetected).length ?? 0);
const activePlugins = computed(() => overview.value?.plugins.filter((p) => p.state === 'installed').length ?? 0);
const runningTasks = computed(() => tasks.active.value.length);
const version = computed(() => settings.value?.meta.version || '');

async function refresh() {
  const [ov, st] = await Promise.all([
    dashboardApi.overview().catch(() => null),
    dashboardApi.settings().catch(() => null),
  ]);
  if (ov) overview.value = ov;
  if (st) settings.value = st;
}

async function onCheckUpdate() {
  const result = await checkForUpdates();
  if (!result) {
    toast.warning('检查更新未完成', updateState.error || '无法连接更新源');
    return;
  }
  if (result.hasUpdate) {
    toast.info(`发现新版本 v${result.latest}`, '前往「更新与维护」查看详情', {
      action: { label: '查看更新', run: () => { void router.push('/maintenance?focus=update'); } },
    });
  } else if (settings.value?.updates.installMethod === 'desktop' && updateState.desktop.checked && !updateState.desktop.configured) {
    toast.warning('未配置桌面更新源', '当前安装包需手动下载新版覆盖安装一次，后续即可自动检查更新', {
      action: { label: '查看详情', run: () => { void router.push('/maintenance?focus=update'); } },
    });
  } else if (settings.value?.updates.installMethod === 'desktop' && updateState.desktop.error) {
    toast.warning('桌面更新源暂不可达', updateState.desktop.error);
  } else {
    toast.success(`当前已是最新版本（v${result.current}）`);
  }
}

function openDataDir() {
  const home = settings.value?.meta.home;
  if (!home || !desktop) return;
  openDesktopPath(home);
}

async function copyDataDir() {
  const home = settings.value?.meta.home;
  if (!home) return;
  const ok = await copyText(home);
  if (ok) toast.success('数据目录路径已复制', home);
  else toast.error('复制失败', '请手动复制路径');
}

usePageRefresh(refresh);

onMounted(() => { void refresh(); });
</script>

<template>
  <footer class="status-bar" aria-label="本地运行状态栏">
    <div class="status-left">
      <span class="mono endpoint" :title="`本地回环地址 http://${endpoint}`">{{ endpoint }}</span>
      <template v-if="settings">
        <span class="sep">·</span>
        <button
          v-if="desktop"
          type="button"
          class="status-link"
          :title="`在资源管理器中打开 ${settings.meta.home}`"
          @click="openDataDir"
        >
          <AppIcon name="folder" :size="11" />
          数据目录
        </button>
        <button
          type="button"
          class="status-link"
          :title="`复制数据目录路径：${settings.meta.home}`"
          @click="copyDataDir"
        >
          <AppIcon name="copy" :size="11" />
          复制路径
        </button>
      </template>
    </div>
    <div class="status-right">
      <button
        v-if="runningTasks > 0"
        type="button"
        class="status-link running"
        title="查看运行中的任务"
        @click="taskCenterOpen = true"
      >
        <span class="pulse-dot" />
        {{ runningTasks }} 个任务进行中
      </button>
      <span class="num">{{ hostCount }} 宿主 · {{ activePlugins }} 活跃插件</span>
      <template v-if="version">
        <span class="sep">·</span>
        <span class="mono">v{{ version }}</span>
      </template>
      <span class="sep">·</span>
      <button type="button" class="status-link update-btn" :disabled="updateState.checking" @click="onCheckUpdate">
        <AppIcon name="refresh" :size="11" :class="{ spinning: updateState.checking }" />
        {{ updateState.checking ? '检查中…' : '检查更新' }}
      </button>
      <template v-if="desktop">
        <span class="sep">·</span>
        <button type="button" class="status-link" title="完全退出管理端（已安装插件不受影响）" @click="onQuitApp">
          <AppIcon name="x" :size="11" />
          退出
        </button>
      </template>
    </div>
  </footer>
</template>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: var(--statusbar-height);
  flex-shrink: 0;
  padding: 0 12px;
  border-top: 1px solid var(--border-default);
  background: color-mix(in srgb, var(--bg-subtle) 86%, transparent);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1;
  user-select: none;
}
.status-left, .status-right { display: flex; align-items: center; gap: 6px; min-width: 0; }
.sep { opacity: 0.4; }
.endpoint { font-size: 10.5px; }
.status-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 24px;
  padding: 2px 6px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
}
.status-link:hover { background: var(--bg-hover); color: var(--accent); }
.status-link.running { color: var(--accent); font-weight: 500; }
.pulse-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.35; } }
.spinning { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (max-width: 720px) { .status-right .num, .status-left .sep { display: none; } }
</style>
