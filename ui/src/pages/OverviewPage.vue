<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { AttentionItem, LogRow, OverviewResponse, PluginSummary, PreviewResult } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import BuiltinSyncBanner from '@/components/composed/BuiltinSyncBanner.vue';
import DiffPreview from '@/components/composed/DiffPreview.vue';
import OverviewInsightsCard from '@/components/composed/OverviewInsightsCard.vue';
import PluginStatusBadge from '@/components/composed/PluginStatusBadge.vue';
import InstallDialog from '@/features/plugins/InstallDialog.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useBuiltinSync } from '@/composables/useBuiltinSync';
import { useHostLabels } from '@/composables/useHostLabels';
import { useToast } from '@/composables/useToast';
import { useTasks } from '@/stores/tasks';
import { formatDateTime, logLevelLabel } from '@/utils/format';

const data = ref<OverviewResponse | null>(null);
const loading = ref(true);
const error = ref('');
const repairing = ref('');
const repairOpen = ref(false);
const repairTarget = ref<AttentionItem | null>(null);
const repairPreview = ref<PreviewResult | null>(null);
const repairPreviewLoading = ref(false);
const toast = useToast();
const tasks = useTasks();
const { hostLabel } = useHostLabels(computed(() => data.value?.hosts));
const autoOpen = ref(false);
const autoTarget = ref<PluginSummary | null>(null);
const autoHost = ref('');
const autoOptions = ref<Record<string, boolean>>({});
const { syncing, syncBuiltins } = useBuiltinSync(load);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await dashboardApi.overview();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

const healthTitle = computed(() => {
  if (!data.value) return '';
  return todoCount.value ? `${todoCount.value} 项事项待处理` : '所有接入状态正常';
});

const todoCount = computed(() => {
  if (!data.value) return 0;
  const syncItem = data.value.sync?.builtinRecords ? 1 : 0;
  const marketItem = data.value.market?.officialUnconfigured ? 1 : 0;
  return syncItem + data.value.attention.length + marketItem;
});

const installedPreview = computed(() => data.value?.plugins.filter((plugin) => plugin.state !== 'available').slice(0, 6) || []);

function pluginLabel(pluginId?: string): string {
  if (!pluginId) return '插件';
  return data.value?.plugins.find((plugin) => plugin.id === pluginId)?.name || pluginId;
}

function pluginRoute(plugin: PluginSummary): RouteLocationRaw {
  if (plugin.hasPage) return { path: `/plugin/${encodeURIComponent(plugin.id)}` };
  return { path: '/plugins', query: { q: plugin.id } };
}

function logRoute(row: LogRow): RouteLocationRaw {
  if (row.level === 'error') return { path: '/logs', query: { level: 'error', range: '7d' } };
  if (row.level === 'warn') return { path: '/logs', query: { level: 'warn', range: '7d' } };
  return { path: '/logs', query: { ...(row.src ? { src: row.src } : {}), range: '7d' } };
}

function openRepairPreview(item: AttentionItem) {
  if (!item.pluginId || !item.host || !item.scope || repairing.value) return;
  repairTarget.value = item;
  repairPreview.value = null;
  repairOpen.value = true;
  void buildRepairPreview(item);
}

async function buildRepairPreview(item: AttentionItem) {
  if (!item.pluginId || !item.host) return;
  repairPreviewLoading.value = true;
  try {
    repairPreview.value = await dashboardApi.previewInstall(item.pluginId, item.host, {
      scope: item.scope === 'project' ? 'project' : 'user',
    });
  } catch (err) {
    repairPreview.value = {
      ok: false,
      error: err instanceof Error ? err.message : '预览生成失败',
    };
  } finally {
    repairPreviewLoading.value = false;
  }
}

async function confirmRepair() {
  const item = repairTarget.value;
  if (!item?.pluginId || !item.host || !item.scope || repairing.value) return;
  const key = `${item.pluginId}:${item.host}:${item.scope}`;
  repairing.value = key;
  try {
    const result = await tasks.run(`修复 ${item.pluginId} · ${item.host}/${item.scope}`, () => dashboardApi.pluginAction(item.pluginId!, 'upgrade', { host: item.host!, scope: item.scope! }), {
      kind: 'repair',
      success: () => '安装效果已重新应用',
      retry: () => { void confirmRepair(); },
    });
    if (!result.ok) throw new Error(result.error || '修复失败');
    toast.success('安装效果已修复', `${pluginLabel(item.pluginId)} · ${hostLabel(item.host)}/${item.scope === 'project' ? '项目级' : '用户级'}`);
    repairOpen.value = false;
    repairTarget.value = null;
    repairPreview.value = null;
    await load();
  } catch (err) {
    toast.error('修复未完成', err instanceof Error ? err.message : '修复失败');
  } finally {
    repairing.value = '';
  }
}

function openAutoFix(item: AttentionItem) {
  if (!item.pluginId || !item.host) return;
  const plugin = data.value?.plugins.find((p) => p.id === item.pluginId);
  if (!plugin) return;
  autoTarget.value = plugin;
  autoHost.value = item.host;
  autoOptions.value = Object.fromEntries(plugin.installOptions
    .filter((option) => /Auto$/.test(option.key) && (!option.hosts || option.hosts.includes(item.host!)))
    .map((option) => [option.key, true]));
  autoOpen.value = true;
}

onMounted(load);
usePageRefresh(load);
</script>

<template>
  <PageHeader title="总览" description="安装即接入，宿主触发即运行。这里负责配置、诊断与查看本地记录。">
    <template #actions>
      <AppButton size="sm" :loading="loading" title="刷新状态" @click="load">
        <AppIcon v-if="!loading" name="refresh" :size="14" />
        刷新
      </AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="error" tone="danger" title="总览加载失败" :description="error">
    <div class="alert-actions">
      <AppButton size="sm" :loading="loading" @click="load">
        <AppIcon v-if="!loading" name="refresh" :size="13" />重试
      </AppButton>
    </div>
  </AppAlert>
  <div v-else-if="loading && !data" class="overview-skeleton">
    <AppSkeleton variant="rows" :count="1" />
    <AppSkeleton variant="kpi" />
    <AppSkeleton variant="cards" :count="2" />
  </div>

  <template v-else-if="data">
    <section v-if="todoCount" class="card todo-center" aria-label="待处理中心">
      <header class="todo-head">
        <span class="todo-icon"><AppIcon name="alert" :size="15" /></span>
        <div class="todo-head-copy">
          <strong>待处理中心 <span class="todo-count num">{{ todoCount }}</span></strong>
          <p>不影响已安装插件独立运行，可按需逐项处理。</p>
        </div>
        <span class="todo-ver mono">v{{ data.meta.version }}</span>
      </header>
      <div class="todo-body">
        <BuiltinSyncBanner
          v-if="data.sync?.builtinRecords"
          embedded
          :records="data.sync.builtinRecords"
          :plugins="data.sync.builtinPlugins"
          :version="data.meta.version"
          :busy="syncing"
          @sync="syncBuiltins"
        />
        <div v-for="(item, index) in data.attention" :key="`${item.kind}-${index}`" class="todo-row">
          <AppBadge :tone="item.tone">{{ item.kind === 'repair' ? '安装体检' : item.kind === 'auto-off' ? '自动项关闭' : '运行错误' }}</AppBadge>
          <div class="todo-copy">
            <strong>{{ item.title }}</strong>
            <p>{{ item.detail }}</p>
          </div>
          <div class="todo-actions">
            <AppButton
              v-if="item.kind === 'auto-off' && item.pluginId"
              size="sm"
              variant="primary"
              @click="openAutoFix(item)"
            >预览并重装</AppButton>
            <AppButton
              v-else-if="item.kind === 'repair' && item.pluginId"
              size="sm"
              variant="primary"
              :loading="repairing === `${item.pluginId}:${item.host}:${item.scope}`"
              :disabled="Boolean(repairing)"
              @click="openRepairPreview(item)"
            >一键修复</AppButton>
            <RouterLink v-else-if="item.kind === 'errors'" custom :to="{ path: '/logs', query: { level: 'error', range: '24h' } }" v-slot="{ navigate }">
              <AppButton size="sm" variant="primary" @click="navigate">
                <AppIcon name="logs" :size="13" />查看错误日志
              </AppButton>
            </RouterLink>
            <RouterLink
              v-if="item.kind === 'repair' || item.kind === 'auto-off'"
              custom
              :to="item.kind === 'repair' ? { path: '/matrix', query: { filter: 'attention' } } : { path: '/installed', query: { host: item.host || '' } }"
              v-slot="{ navigate }"
            >
              <AppButton size="sm" variant="ghost" @click="navigate">
                {{ item.kind === 'repair' ? '在矩阵查看' : '前往已安装' }}
              </AppButton>
            </RouterLink>
          </div>
        </div>
        <div v-if="data.market?.officialUnconfigured" class="todo-row">
          <AppBadge tone="info">插件仓库</AppBadge>
          <div class="todo-copy">
            <strong>官方插件市场源暂未发布</strong>
            <p>不影响内置插件的安装与独立运行；内网环境可切换为镜像源或直接添加本地目录。</p>
          </div>
          <div class="todo-actions">
            <RouterLink custom to="/plugins?tab=market" v-slot="{ navigate }">
              <AppButton size="sm" variant="primary" @click="navigate">配置镜像源</AppButton>
            </RouterLink>
          </div>
        </div>
      </div>
    </section>

    <section v-else class="card health-strip is-healthy">
      <span class="health-icon"><AppIcon name="check" :size="16" /></span>
      <div class="health-copy">
        <strong>{{ healthTitle }}</strong>
        <p>当前没有需要处理的安装或运行错误，插件由宿主直接触发。</p>
      </div>
      <span class="health-meta mono">v{{ data.meta.version }}</span>
    </section>

    <section class="stats-grid" aria-label="资产概览">
      <RouterLink to="/plugins?filter=installed" class="card stat-card" title="查看已安装插件">
        <div class="stat-top"><span>已安装插件</span><span class="stat-icon"><AppIcon name="plugins" :size="14" /></span></div>
        <strong class="num">{{ data.counts.installedPlugins }}<small> / {{ data.counts.plugins }}</small></strong>
        <p>已安装 / 市场可用<AppIcon name="arrowRight" :size="11" class="stat-arrow" /></p>
      </RouterLink>
      <RouterLink to="/installed" class="card stat-card" title="按宿主管理安装记录">
        <div class="stat-top"><span>宿主安装记录</span><span class="stat-icon"><AppIcon name="installed" :size="14" /></span></div>
        <strong class="num">{{ data.counts.installedRecords }}</strong>
        <p>逐宿主独立接入<AppIcon name="arrowRight" :size="11" class="stat-arrow" /></p>
      </RouterLink>
      <RouterLink to="/skills" class="card stat-card" title="查看本地技能库">
        <div class="stat-top"><span>Skills</span><span class="stat-icon"><AppIcon name="skills" :size="14" /></span></div>
        <strong class="num">{{ data.counts.skills }}</strong>
        <p>本地技能库<AppIcon name="arrowRight" :size="11" class="stat-arrow" /></p>
      </RouterLink>
      <RouterLink to="/mcp" class="card stat-card" title="查看 MCP 服务器库">
        <div class="stat-top"><span>MCP / 提示词</span><span class="stat-icon"><AppIcon name="mcp" :size="14" /></span></div>
        <strong class="num">{{ data.counts.mcp }}<small> / {{ data.counts.prompts }}</small></strong>
        <p>
          服务器 / <RouterLink to="/prompts" class="inline-link" title="查看提示词库" @click.stop>提示词资产</RouterLink>
          <AppIcon name="arrowRight" :size="11" class="stat-arrow" />
        </p>
      </RouterLink>
    </section>

    <OverviewInsightsCard :insights="data.insights" :plugins="data.plugins" />

    <div class="overview-columns">
      <section class="card panel">
        <header class="panel-header">
          <div><h2>插件状态</h2><p>已安装和需要关注的插件</p></div>
          <RouterLink to="/plugins?filter=installed" class="panel-link">查看全部<AppIcon name="arrowRight" :size="12" /></RouterLink>
        </header>
        <div v-if="installedPreview.length" class="plugin-summary-list">
          <RouterLink
            v-for="plugin in installedPreview"
            :key="plugin.id"
            class="plugin-summary-row"
            :to="pluginRoute(plugin)"
            :title="plugin.hasPage ? `打开 ${plugin.name} 数据看板` : `在插件库中查看 ${plugin.name}`"
          >
            <span class="plugin-avatar">{{ plugin.name.slice(0, 1).toUpperCase() }}</span>
            <div class="plugin-names"><strong>{{ plugin.name }}</strong><span class="mono">{{ plugin.id }}</span></div>
            <PluginStatusBadge :state="plugin.state" />
            <AppIcon name="arrowRight" :size="12" class="row-arrow" />
          </RouterLink>
        </div>
        <div v-else class="panel-empty">
          <AppIcon name="plugins" :size="18" />
          <p>还没有安装插件，可前往插件市场选择需要的宿主能力。</p>
          <RouterLink custom to="/plugins" v-slot="{ navigate }">
            <AppButton size="sm" variant="secondary" @click="navigate">浏览插件市场</AppButton>
          </RouterLink>
        </div>
      </section>

      <section class="card panel">
        <header class="panel-header">
          <div><h2>最近活动</h2><p>本地运行日志摘要</p></div>
          <RouterLink to="/logs" class="panel-link">查看日志<AppIcon name="arrowRight" :size="12" /></RouterLink>
        </header>
        <div v-if="data.recentLogs.length" class="activity-list">
          <RouterLink
            v-for="(row, index) in data.recentLogs.slice(0, 6)"
            :key="`${row.ts}-${index}`"
            class="activity-row"
            :to="logRoute(row)"
            :title="`在运行日志中查看：${row.msg}`"
          >
            <AppBadge :tone="row.level === 'error' ? 'danger' : row.level === 'warn' ? 'warning' : 'neutral'">
              {{ logLevelLabel(row.level) }}
            </AppBadge>
            <div class="activity-copy"><p>{{ row.msg }}</p><span>{{ row.src }} · {{ formatDateTime(row.ts) }}</span></div>
            <AppIcon name="arrowRight" :size="12" class="row-arrow" />
          </RouterLink>
        </div>
        <div v-else class="panel-empty">
          <AppIcon name="logs" :size="18" />
          <p>暂无运行记录。插件被宿主触发后会显示在这里。</p>
        </div>
      </section>
    </div>
  </template>

  <InstallDialog
    v-model="autoOpen"
    :plugin="autoTarget"
    :hosts="data?.hosts || []"
    :initial-host="autoHost"
    :initial-options="autoOptions"
    :project-dir="data?.meta.projectDir"
    @installed="load"
  />

  <AppDialog
    v-model="repairOpen"
    :title="repairTarget ? `修复安装 · ${pluginLabel(repairTarget.pluginId)}` : '修复安装'"
    width="640px"
    :busy="Boolean(repairing)"
  >
    <div v-if="repairTarget" class="repair-body">
      <p class="repair-desc">
        将按当前插件版本重新生成并覆盖 <strong>{{ hostLabel(repairTarget.host) }}</strong>（{{ repairTarget.host }} ·
        {{ repairTarget.scope === 'project' ? '项目级' : '用户级' }}）的宿主接入配置。
        写入前由后端自动备份原配置，不修改系统 PATH；若插件有未展示的自定义选项，将沿用安装时的记录或默认配置。
      </p>
      <AppSkeleton v-if="repairPreviewLoading" variant="rows" :count="2" />
      <template v-else-if="repairPreview">
        <AppAlert
          v-if="!repairPreview.ok || repairPreview.blocked"
          tone="warning"
          title="未能生成完整 Diff 预览"
          :description="repairPreview.blocked || repairPreview.error || '可直接确认重放当前安装记录，或前往「已安装」逐条处理。'"
        />
        <template v-else>
          <div v-if="repairPreview.effects?.length" class="repair-effects">
            <span class="repair-subtitle">将写入 / 覆盖的安装效果（{{ repairPreview.effects.length }}）</span>
            <ul>
              <li v-for="(effect, index) in repairPreview.effects" :key="index">
                <AppBadge variant="outline" tone="neutral">{{ effect.type }}</AppBadge>
                <span>{{ effect.desc }}</span>
              </li>
            </ul>
          </div>
          <DiffPreview v-if="repairPreview.diffs?.length" :diffs="repairPreview.diffs" default-open />
          <p v-else class="repair-muted">该宿主无需写入额外文件，确认后仅刷新安装登记。</p>
        </template>
      </template>
    </div>
    <template #footer>
      <AppButton :disabled="Boolean(repairing)" @click="repairOpen = false">取消</AppButton>
      <AppButton
        variant="primary"
        :loading="Boolean(repairing)"
        :disabled="repairPreviewLoading"
        @click="confirmRepair"
      >确认修复</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.overview-skeleton { display: grid; gap: 14px; }

.todo-center { margin-bottom: 14px; padding: 13px 16px 4px; border-color: color-mix(in srgb, var(--warning) 28%, var(--border-default)); }
.todo-head { display: flex; align-items: center; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--border-default); }
.todo-icon { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 auto; border-radius: 50%; background: var(--warning-soft); color: var(--warning); }
.todo-head-copy { min-width: 0; flex: 1; }
.todo-head-copy strong { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 600; }
.todo-count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--warning-soft); color: var(--warning); font-size: 11px; font-weight: 600; }
.todo-head-copy p { margin: 1px 0 0; color: var(--text-muted); font-size: 11.5px; }
.todo-ver { color: var(--text-muted); font-size: 11px; }
.todo-body { display: grid; }
.todo-row { display: flex; align-items: center; gap: 12px; padding: 11px 0; }
.todo-row + .todo-row { border-top: 1px solid var(--border-default); }
.todo-row :deep(.app-badge) { flex-shrink: 0; min-width: 60px; justify-content: center; }
.todo-copy { min-width: 0; flex: 1; }
.todo-copy strong { font-size: 12.5px; }
.todo-copy p { margin: 2px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.todo-actions { flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px; }

.alert-actions { margin-top: 8px; }
.repair-body { display: grid; gap: 10px; }
.repair-desc { margin: 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.65; }
.repair-subtitle { color: var(--text-secondary); font-size: 12px; font-weight: 600; }
.repair-effects ul { display: grid; gap: 6px; margin: 6px 0 0; padding: 0; list-style: none; }
.repair-effects li { display: flex; align-items: flex-start; gap: 8px; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
.repair-effects li .app-badge { flex-shrink: 0; }
.repair-muted { margin: 0; color: var(--text-muted); font-size: 12px; }

.health-strip { display: flex; align-items: center; gap: 11px; padding: 12px 14px; margin-bottom: 14px; }
.health-icon { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 auto; border-radius: 50%; }
.is-healthy .health-icon { background: var(--success-soft); color: var(--success); }
.health-copy { min-width: 0; flex: 1; }
.health-copy strong { font-size: 13px; font-weight: 600; }
.health-copy p { margin: 1px 0 0; color: var(--text-secondary); font-size: 11.5px; }
.health-meta { color: var(--text-muted); font-size: 11px; }

.stats-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0 0 14px; }
.stat-card { display: block; padding: 13px 14px 12px; color: inherit; text-decoration: none; transition: border-color var(--dur-fast) ease, transform var(--dur-fast) ease; }
.stat-card:hover { border-color: var(--accent); transform: translateY(-1px); }
.stat-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.stat-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text-secondary); font-size: 12px; }
.stat-icon { display: grid; place-items: center; width: 24px; height: 24px; border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-muted); }
.stat-card strong { display: block; margin-top: 8px; font-size: 24px; font-weight: 650; line-height: 1.2; letter-spacing: -0.02em; }
.stat-card small { color: var(--text-muted); font-size: 13px; font-weight: 500; letter-spacing: 0; }
.stat-card p { display: flex; align-items: center; gap: 3px; margin: 6px 0 0; color: var(--text-muted); font-size: 11px; }
.stat-arrow { margin-left: auto; opacity: 0; transition: opacity var(--dur-fast) ease; }
.stat-card:hover .stat-arrow { opacity: 1; color: var(--accent); }
.inline-link { color: inherit; text-decoration: underline dotted; text-underline-offset: 2px; }
.inline-link:hover { color: var(--accent); }

.overview-columns { display: grid; grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr); gap: 14px; }
.panel { padding: 14px 16px; }
.panel-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.panel-header h2 { margin: 0; font-size: 13.5px; font-weight: 600; }
.panel-header p { margin: 2px 0 0; color: var(--text-muted); font-size: 11.5px; }
.panel-link { display: inline-flex; align-items: center; gap: 3px; color: var(--text-secondary); font-size: 11.5px; white-space: nowrap; }
.panel-link:hover { color: var(--accent); }
.plugin-summary-row { display: flex; align-items: center; gap: 10px; padding: 9px 6px; margin: 0 -6px; border-top: 1px solid var(--border-default); border-radius: var(--radius-sm); color: inherit; text-decoration: none; transition: background var(--dur-fast) ease; }
.plugin-summary-row:hover { background: var(--bg-hover); }
.row-arrow { flex: 0 0 auto; color: var(--text-muted); opacity: 0; transition: opacity var(--dur-fast) ease; }
.plugin-summary-row:hover .row-arrow, .activity-row:hover .row-arrow { opacity: 1; color: var(--accent); }
.plugin-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: 0 0 auto;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
}
.plugin-names { display: grid; min-width: 0; flex: 1; }
.plugin-names strong { font-size: 12.5px; }
.plugin-names .mono { color: var(--text-muted); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; }
.activity-list { display: grid; }
.activity-row { display: flex; align-items: flex-start; gap: 9px; padding: 8px 6px; margin: 0 -6px; border-top: 1px solid var(--border-default); border-radius: var(--radius-sm); color: inherit; text-decoration: none; transition: background var(--dur-fast) ease; }
.activity-row:hover { background: var(--bg-hover); }
.activity-row .app-badge { margin-top: 1px; }
.activity-copy { min-width: 0; flex: 1; }
.activity-copy p { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.activity-copy span { color: var(--text-muted); font-size: 10.5px; }
.activity-row .row-arrow { margin-top: 3px; }
.panel-empty { display: grid; justify-items: center; gap: 8px; padding: 22px 12px; color: var(--text-muted); text-align: center; }
.panel-empty p { margin: 0; color: var(--text-secondary); font-size: 12px; }

@media (max-width: 980px) { .stats-grid { grid-template-columns: repeat(2, 1fr); } .overview-columns { grid-template-columns: 1fr; } }
@media (max-width: 640px) {
  .todo-row { flex-wrap: wrap; }
  .todo-actions { width: 100%; display: flex; justify-content: flex-end; }
  .health-meta { display: none; }
}
</style>
