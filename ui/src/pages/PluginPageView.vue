<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { PluginSummary } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import PluginStatusBadge from '@/components/composed/PluginStatusBadge.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useHostLabels } from '@/composables/useHostLabels';
import { openExternal } from '@/platform/external';

const FRAME_TIMEOUT_MS = 10_000;

const route = useRoute();
const router = useRouter();
const { hostLabel } = useHostLabels();
const pluginId = computed(() => String(route.params.id || ''));
const plugin = ref<PluginSummary | null>(null);
const loading = ref(true);
const error = ref('');
const frameLoading = ref(true);
const frameError = ref('');
const frameKey = ref(0);
let frameTimer: ReturnType<typeof setTimeout> | undefined;

const pageUrl = computed(() => `/p/${encodeURIComponent(pluginId.value)}`);
const fullPageUrl = computed(() => `${window.location.origin}${pageUrl.value}`);

function clearFrameTimer() {
  if (frameTimer) {
    clearTimeout(frameTimer);
    frameTimer = undefined;
  }
}

function startFrameLoad() {
  clearFrameTimer();
  frameLoading.value = true;
  frameError.value = '';
  frameKey.value += 1;
  frameTimer = setTimeout(() => {
    if (!frameLoading.value) return;
    frameLoading.value = false;
    frameError.value = `加载超时：插件页面在 ${FRAME_TIMEOUT_MS / 1000} 秒内未响应，请重试或检查插件 page.html() 是否阻塞。`;
  }, FRAME_TIMEOUT_MS);
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const overview = await dashboardApi.overview();
    const found = overview.plugins.find((item) => item.id === pluginId.value);
    if (!found) throw new Error(`未找到插件「${pluginId.value}」，可能已被移除。`);
    if (!found.hasPage) throw new Error(`「${found.name}」未提供数据看板。`);
    plugin.value = found;
    window.dispatchEvent(new CustomEvent('aimux:plugin-meta', { detail: { name: found.name } }));
    startFrameLoad();
  } catch (err) {
    clearFrameTimer();
    plugin.value = null;
    frameLoading.value = false;
    error.value = err instanceof Error ? err.message : '插件数据页加载失败';
  } finally {
    loading.value = false;
  }
}

function reloadFrame() {
  if (!plugin.value) return;
  startFrameLoad();
}

function onFrameLoad(event: Event) {
  clearFrameTimer();
  const frame = event.target as HTMLIFrameElement;
  try {
    const doc = frame.contentDocument;
    if (doc && (doc.contentType === 'text/plain' || doc.contentType === 'application/json')) {
      frameLoading.value = false;
      frameError.value = doc.body?.textContent?.trim() || '插件页面返回了非 HTML 错误响应';
      return;
    }
  } catch { /* inaccessible document: treat load event as success */ }
  frameError.value = '';
  frameLoading.value = false;
}

usePageRefresh(async () => {
  await load();
});
onMounted(load);
onBeforeUnmount(clearFrameTimer);
</script>

<template>
  <div class="sub-nav">
    <button type="button" class="back-btn" @click="router.back()">
      <AppIcon name="arrowLeft" :size="13" />返回上一页
    </button>
    <span class="crumb-sep">/</span>
    <RouterLink to="/plugins" class="crumb-link">插件库</RouterLink>
    <span class="crumb-sep">/</span>
    <span class="crumb-current">{{ plugin?.name || pluginId }}</span>
  </div>

  <PageHeader
    :title="plugin ? `${plugin.name} · 数据看板` : '插件数据看板'"
    :description="plugin ? (plugin.description || '查看该插件的运行统计与明细数据。') : '正在校验插件能力…'"
  >
    <template #actions>
      <RouterLink v-if="plugin" custom to="/matrix" v-slot="{ navigate }">
        <AppButton size="sm" variant="secondary" @click="navigate">
          <AppIcon name="matrix" :size="13" />管理宿主接入
        </AppButton>
      </RouterLink>
      <AppButton size="sm" :disabled="!plugin || frameLoading" @click="reloadFrame">
        <AppIcon name="refresh" :size="13" />{{ frameLoading ? '加载中…' : '刷新数据' }}
      </AppButton>
      <AppButton v-if="plugin" size="sm" variant="primary" @click="openExternal(fullPageUrl)">
        <AppIcon name="external" :size="13" />在浏览器中打开
      </AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="error" tone="danger" title="无法打开插件数据页" :description="error">
    <AppButton size="sm" @click="router.push('/plugins')">返回插件库</AppButton>
  </AppAlert>
  <AppSkeleton v-else-if="loading" variant="rows" :count="2" />

  <template v-else-if="plugin">
    <div class="plugin-bar card">
      <AppBadge tone="info">{{ plugin.id }}</AppBadge>
      <AppBadge v-if="plugin.source !== 'builtin'" tone="neutral">v{{ plugin.version }}</AppBadge>
      <PluginStatusBadge :state="plugin.state" />
      <span v-for="record in plugin.records" :key="`${record.host}-${record.scope}`" class="host-chip">
        {{ hostLabel(record.host) }} · {{ record.scope === 'project' ? '项目级' : '用户级' }}{{ record.enabled ? '' : '（已禁用）' }}
      </span>
    </div>
    <div class="frame-wrap card" :aria-busy="frameLoading">
      <div v-if="frameLoading" class="frame-loading">
        <AppSkeleton variant="rows" :count="3" />
        <p class="frame-hint">正在加载插件数据页（超过 10 秒未响应将提示重试）…</p>
      </div>
      <div v-else-if="frameError" class="frame-error">
        <AppAlert tone="danger" title="插件数据页加载失败" :description="frameError">
          <div class="frame-error-actions">
            <AppButton size="sm" variant="primary" @click="reloadFrame">
              <AppIcon name="refresh" :size="13" />重试
            </AppButton>
            <AppButton size="sm" @click="openExternal(fullPageUrl)">在浏览器中打开</AppButton>
          </div>
        </AppAlert>
      </div>
      <iframe
        v-show="!frameError"
        :key="frameKey"
        :src="pageUrl"
        :title="`${plugin.name} 数据看板`"
        class="plugin-frame"
        @load="onFrameLoad"
      />
    </div>
  </template>
</template>

<style scoped>
.sub-nav { display: flex; align-items: center; gap: 7px; margin: -8px 0 12px; font-size: 12px; color: var(--text-muted); }
.back-btn { display: inline-flex; align-items: center; gap: 4px; padding: 3px 6px; margin-left: -6px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.back-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.crumb-sep { opacity: 0.45; }
.crumb-link { color: var(--text-secondary); text-decoration: none; }
.crumb-link:hover { color: var(--accent); }
.crumb-current { color: var(--text-primary); font-weight: 500; }
.plugin-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 10px 14px; margin-bottom: 12px; }
.host-chip { color: var(--text-secondary); font-size: 11.5px; }
.frame-wrap { position: relative; height: max(420px, calc(100dvh - 236px)); overflow: hidden; background: var(--bg-surface); }
.frame-loading { position: absolute; inset: 0; z-index: 2; padding: 18px; background: var(--bg-surface); }
.frame-hint { margin: 8px 0 0; color: var(--text-muted); font-size: 11.5px; }
.frame-error { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; padding: 24px; background: var(--bg-surface); }
.frame-error :deep(.app-alert) { width: min(460px, 100%); }
.frame-error-actions { display: flex; gap: 8px; margin-top: 10px; }
.plugin-frame { position: relative; z-index: 1; display: block; width: 100%; height: 100%; border: 0; background: var(--bg-surface); color-scheme: light dark; }
</style>
