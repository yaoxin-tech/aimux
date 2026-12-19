<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse, PluginCatalogResponse, PluginSummary } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppOverflowMenu, { type OverflowItem } from '@/components/base/AppOverflowMenu.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import PluginStatusBadge from '@/components/composed/PluginStatusBadge.vue';
import EditPluginDialog from '@/features/plugins/EditPluginDialog.vue';
import InstallDialog from '@/features/plugins/InstallDialog.vue';
import PluginAuthoringPanel from '@/features/plugins/PluginAuthoringPanel.vue';
import RepoMarketPanel from '@/features/plugins/RepoMarketPanel.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useHostLabels } from '@/composables/useHostLabels';
import { useToast } from '@/composables/useToast';
import { consumeQueryFlag, syncQueryRef, useOptionalRouter } from '@/composables/useUrlQuery';
import { openHelp } from '@/platform/external';
import { useTasks } from '@/stores/tasks';
import { capabilityLabel, sourceLabel } from '@/features/plugins/shared';

type Tab = 'library' | 'market' | 'authoring';
type Filter = 'all' | 'installed' | 'available' | 'attention';

const tabs: Array<{ id: Tab; label: string }> = [
  { id: 'library', label: '插件库' },
  { id: 'market', label: '仓库市场' },
  { id: 'authoring', label: '新建与导入' },
];

const TAB_IDS = tabs.map((item) => item.id);
const FILTER_IDS = ['all', 'installed', 'available', 'attention'] as const;

const tab = ref<Tab>('library');
const data = ref<OverviewResponse | null>(null);
const catalog = ref<PluginCatalogResponse | null>(null);
const loading = ref(true);
const error = ref('');
const search = ref('');
const filter = ref<Filter>('all');
const expandedId = ref('');
const fullDescIds = ref<Set<string>>(new Set());
const installTarget = ref<PluginSummary | null>(null);
const installOpen = ref(false);
const preHost = ref('');
const editTarget = ref<PluginSummary | null>(null);
const editOpen = ref(false);
const rollbackTarget = ref<PluginSummary | null>(null);
const removeTarget = ref<PluginSummary | null>(null);
const actionBusy = ref('');
const marketRef = ref<InstanceType<typeof RepoMarketPanel> | null>(null);
const { route, router } = useOptionalRouter();
const toast = useToast();
const tasks = useTasks();
const { hostLabel } = useHostLabels(computed(() => data.value?.hosts));

const tabCounts = computed<Record<Tab, number>>(() => ({
  library: data.value?.plugins.length ?? 0,
  market: catalog.value?.repoPlugins.length ?? 0,
  authoring: 0,
}));

syncQueryRef('tab', tab, { allowed: TAB_IDS, defaultValue: 'library' });
syncQueryRef('q', search);
syncQueryRef('filter', filter, { allowed: FILTER_IDS, defaultValue: 'all' });

const headerMenuItems = computed<OverflowItem[]>(() => [
  { label: loading.value ? '刷新中…' : '刷新数据', icon: 'refresh', disabled: loading.value, run: () => { void load(); } },
  { label: '打开帮助手册', icon: 'book', run: () => { void openHelp(); } },
]);

function pluginMenuItems(plugin: PluginSummary): OverflowItem[] {
  const items: OverflowItem[] = [
    { label: plugin.source === 'builtin' ? '查看源码' : '编辑插件', icon: 'edit', disabled: Boolean(actionBusy.value), run: () => openEdit(plugin) },
  ];
  if (catalog.value?.archives[plugin.id]) {
    items.push({ label: `回滚到 v${catalog.value.archives[plugin.id]}`, icon: 'clock', disabled: Boolean(actionBusy.value), run: () => { rollbackTarget.value = plugin; } });
  }
  if (plugin.source !== 'builtin' && !plugin.records.length) {
    items.push({ label: '删除本地插件', icon: 'trash', danger: true, disabled: Boolean(actionBusy.value), run: () => { removeTarget.value = plugin; } });
  }
  return items;
}

function goAuthoring() {
  tab.value = 'authoring';
}

function goMarket() {
  void focusAddRepo();
}

async function focusAddRepo() {
  if (router && route && (route.query.tab !== 'market' || route.query.focus)) {
    const { focus: _removedFocus, ...restQuery } = route.query;
    await router.replace({ query: { ...restQuery, tab: 'market' } }).catch(() => {});
  }
  tab.value = 'market';
  await nextTick();
  marketRef.value?.focusAddRepo();
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const [overviewResult, catalogResult] = await Promise.all([
      dashboardApi.overview(),
      dashboardApi.catalog(),
    ]);
    data.value = overviewResult;
    catalog.value = catalogResult;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function refreshCatalog() {
  catalog.value = await dashboardApi.catalog();
}

const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return (data.value?.plugins || []).filter((plugin) => {
    const matchesSearch = !keyword || `${plugin.id} ${plugin.name} ${plugin.description}`.toLowerCase().includes(keyword);
    const matchesFilter = filter.value === 'all'
      || (filter.value === 'installed' && plugin.state !== 'available')
      || (filter.value === 'available' && plugin.state === 'available')
      || (filter.value === 'attention' && ['disabled', 'repair'].includes(plugin.state));
    return matchesSearch && matchesFilter;
  });
});

const filters: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'installed', label: '已安装' },
  { id: 'available', label: '未安装' },
  { id: 'attention', label: '需关注' },
];

function openInstall(plugin: PluginSummary) {
  tab.value = 'library';
  preHost.value = '';
  installTarget.value = plugin;
  installOpen.value = true;
}

async function openInstallById(pluginId: string) {
  let found = data.value?.plugins.find((plugin) => plugin.id === pluginId);
  if (!found) {
    await load();
    found = data.value?.plugins.find((plugin) => plugin.id === pluginId);
  }
  if (found) openInstall(found);
}

function openEdit(plugin: PluginSummary) {
  editTarget.value = plugin;
  editOpen.value = true;
}

function toggleDetails(pluginId: string) {
  expandedId.value = expandedId.value === pluginId ? '' : pluginId;
}

function toggleFullDesc(pluginId: string) {
  const next = new Set(fullDescIds.value);
  if (next.has(pluginId)) next.delete(pluginId);
  else next.add(pluginId);
  fullDescIds.value = next;
}

async function onSaved(message: string) {
  toast.success('插件已保存', message);
  await load();
}

async function onInstalled() {
  toast.success('安装流程已完成', '插件由宿主独立运行，无需管理端常驻。');
  await load();
}

async function confirmRollback() {
  if (!rollbackTarget.value || actionBusy.value) return;
  const plugin = rollbackTarget.value;
  const targetVersion = catalog.value?.archives[plugin.id] || '?';
  actionBusy.value = `rollback:${plugin.id}`;
  error.value = '';
  try {
    const result = await tasks.run(`回滚 ${plugin.id} 到 v${targetVersion}`, () => dashboardApi.pluginRollback(plugin.id), {
      kind: 'plugin',
      success: (res) => `已回滚到 v${res.version || targetVersion}`,
      retry: () => { rollbackTarget.value = plugin; void confirmRollback(); },
    });
    if (!result.ok) throw new Error(result.error || '回滚失败');
    const notes = result.notes?.length ? `：${result.notes.join('；')}` : '';
    toast.success(`已回滚 ${plugin.id} 到 v${result.version || '?'}`, notes || undefined, {
      action: {
        label: '重新安装到宿主',
        run: () => openInstall(plugin),
      },
    });
    rollbackTarget.value = null;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '回滚失败';
  } finally {
    actionBusy.value = '';
  }
}

async function confirmRemove() {
  if (!removeTarget.value || actionBusy.value) return;
  const plugin = removeTarget.value;
  actionBusy.value = `remove:${plugin.id}`;
  error.value = '';
  try {
    const result = await tasks.run(`删除用户插件 ${plugin.id}`, () => dashboardApi.pluginRemove(plugin.id), {
      kind: 'plugin',
      success: () => '本地目录已删除',
    });
    if (!result.ok) throw new Error(result.error || '删除失败');
    toast.success('用户插件已删除', plugin.id);
    removeTarget.value = null;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '删除失败';
  } finally {
    actionBusy.value = '';
  }
}

usePageRefresh(load);

onMounted(async () => {
  const initialHost = typeof route?.query.host === 'string' ? route.query.host : '';
  if (initialHost) preHost.value = initialHost;
  await load();
  const initialFocus = typeof route?.query.focus === 'string' ? route.query.focus : '';
  if (initialFocus === 'add-repo') {
    await focusAddRepo();
  }
  consumeQueryFlag('repo', async (url) => {
    if (router && route && route.query.tab !== 'market') {
      await router.replace({ query: { ...route.query, tab: 'market' } }).catch(() => {});
    }
    tab.value = 'market';
    await nextTick();
    marketRef.value?.prefillRepo(url);
  });
  consumeQueryFlag('install', openInstallById);
  consumeQueryFlag('edit', (pluginId) => {
    const found = data.value?.plugins.find((plugin) => plugin.id === pluginId);
    if (found) openEdit(found);
  });
});
</script>

<template>
  <PageHeader title="插件" description="先预览、再安装；每个宿主独立接入，不依赖管理端常驻。">
    <template #actions>
      <AppButton variant="primary" size="sm" @click="goAuthoring">
        <AppIcon name="plugins" :size="13" />新建 / 导入插件
      </AppButton>
      <AppButton size="sm" @click="goMarket">
        <AppIcon name="folder" :size="13" />添加仓库
      </AppButton>
      <AppOverflowMenu :items="headerMenuItems" />
    </template>
  </PageHeader>

  <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error" />

  <div class="tab-bar" role="tablist" aria-label="插件管理页签">
    <button
      v-for="item in tabs"
      :key="item.id"
      type="button"
      role="tab"
      :aria-selected="tab === item.id"
      :class="{ active: tab === item.id }"
      @click="tab = item.id"
    >
      {{ item.label }}
      <span v-if="item.id !== 'authoring'" class="tab-count num">{{ tabCounts[item.id] }}</span>
    </button>
  </div>

  <section v-if="tab === 'library'" role="tabpanel">
    <section class="filter-bar card" aria-label="插件筛选">
      <div class="search-box">
        <AppIcon name="search" :size="14" />
        <input v-model="search" type="search" placeholder="搜索名称、ID 或描述…" aria-label="搜索插件" />
      </div>
      <div class="filter-options">
        <button v-for="item in filters" :key="item.id" :class="{ active: filter === item.id }" @click="filter = item.id">{{ item.label }}</button>
      </div>
    </section>

    <AppSkeleton v-if="loading && !data" variant="cards" :count="4" />
    <AppEmptyState
      v-else-if="!filtered.length"
      class="card"
      icon="plugins"
      title="没有匹配的插件"
      description="可以调整搜索关键词或筛选条件，或切换到「新建与导入」。"
    >
      <AppButton size="sm" @click="search = ''; filter = 'all'">清空筛选</AppButton>
      <AppButton size="sm" variant="primary" @click="tab = 'authoring'">新建或导入插件</AppButton>
    </AppEmptyState>
    <section v-else class="plugin-list">
      <article
        v-for="plugin in filtered"
        :key="plugin.id"
        class="plugin-row card"
        :class="{ expanded: expandedId === plugin.id }"
      >
        <div class="plugin-avatar" aria-hidden="true">{{ plugin.name.slice(0, 1).toUpperCase() }}</div>
        <div class="plugin-main">
          <button type="button" class="plugin-summary" :aria-expanded="expandedId === plugin.id" @click="toggleDetails(plugin.id)">
            <div class="plugin-title">
              <strong>{{ plugin.name }}</strong>
              <span v-if="plugin.source !== 'builtin'" class="mono">v{{ plugin.version }}</span>
              <AppBadge variant="outline" :tone="plugin.source === 'builtin' ? 'neutral' : 'info'">{{ plugin.source === 'builtin' ? '内置' : '用户插件' }}</AppBadge>
              <PluginStatusBadge :state="plugin.state" />
              <AppBadge v-if="catalog?.archives[plugin.id]" variant="outline" tone="warning">可回滚 v{{ catalog.archives[plugin.id] }}</AppBadge>
              <AppIcon class="chevron" :class="{ open: expandedId === plugin.id }" name="chevron-down" :size="14" />
            </div>
            <p :class="{ 'clamp-3': !fullDescIds.has(plugin.id) }">{{ plugin.description || '暂无描述' }}</p>
          </button>
          <button
            v-if="(plugin.description || '').length > 110"
            type="button"
            class="desc-toggle"
            @click="toggleFullDesc(plugin.id)"
          >{{ fullDescIds.has(plugin.id) ? '收起描述' : '展开完整描述' }}</button>
          <div v-if="plugin.records.length" class="host-records">
            <AppBadge v-for="record in plugin.records" :key="`${record.host}-${record.scope}`" variant="outline" :tone="record.enabled ? 'info' : 'neutral'">
              {{ hostLabel(record.host) }} · {{ record.scope === 'project' ? '项目级' : '用户级' }}{{ record.enabled ? '' : '（已禁用）' }}
            </AppBadge>
          </div>
          <div v-if="expandedId === plugin.id" class="plugin-details">
            <dl class="detail-grid">
              <div>
                <dt>版本</dt>
                <dd>{{ plugin.source === 'builtin' ? '随客户端统一版本' : `v${plugin.version}` }}<span v-if="catalog?.archives[plugin.id]" class="muted-text">（可回滚至 v{{ catalog.archives[plugin.id] }}）</span></dd>
              </div>
              <div>
                <dt>来源</dt>
                <dd>{{ sourceLabel(plugin.source) }}</dd>
              </div>
              <div>
                <dt>能力</dt>
                <dd>
                  <template v-if="plugin.capabilities.length">
                    <AppBadge v-for="cap in plugin.capabilities" :key="cap" variant="outline" tone="neutral">{{ capabilityLabel(cap) }}</AppBadge>
                  </template>
                  <span v-else class="muted-text">无额外能力声明</span>
                </dd>
              </div>
              <div v-if="plugin.installOptions.length">
                <dt>安装选项</dt>
                <dd class="option-summary">{{ plugin.installOptions.map((o) => o.label).join('；') }}</dd>
              </div>
              <div>
                <dt>宿主记录</dt>
                <dd>
                  <template v-if="plugin.records.length">
                    {{ plugin.records.map((r) => `${hostLabel(r.host)}（${r.scope === 'project' ? '项目级' : '用户级'}${r.enabled ? '' : '，已禁用'}）`).join('、') }}
                  </template>
                  <span v-else class="muted-text">尚未安装到任何宿主</span>
                </dd>
              </div>
            </dl>
            <details class="tech-details">
              <summary>技术细节</summary>
              <div class="tech-grid">
                <div><span>插件 ID</span><code>{{ plugin.id }}</code></div>
                <div><span>source 标识</span><code>{{ plugin.source }}</code></div>
                <div><span>capabilities</span><code>{{ plugin.capabilities.join(', ') || '[]' }}</code></div>
                <div v-if="plugin.installOptions.length">
                  <span>installOptions</span>
                  <code>{{ plugin.installOptions.map((o) => `${o.key}${o.hosts ? ` [${o.hosts.join('|')}]` : ''}=${o.default ? 'true' : 'false'}`).join(', ') }}</code>
                </div>
              </div>
            </details>
          </div>
        </div>
        <div class="plugin-actions">
          <AppButton variant="primary" size="sm" :disabled="Boolean(actionBusy)" @click="openInstall(plugin)">
            {{ plugin.state === 'available' ? '安装' : '安装到宿主' }}
          </AppButton>
          <RouterLink v-if="plugin.hasPage" custom :to="`/plugin/${plugin.id}`" v-slot="{ navigate }">
            <AppButton size="sm" variant="secondary" class="page-btn" :aria-label="`打开 ${plugin.name} 数据页`" @click="navigate">
              <AppIcon name="chart" :size="13" />数据页
            </AppButton>
          </RouterLink>
          <AppOverflowMenu :items="pluginMenuItems(plugin)" :label="`${plugin.name} 更多操作`" />
        </div>
      </article>
    </section>
  </section>

  <section v-else-if="tab === 'market'" role="tabpanel">
    <AppSkeleton v-if="loading && !catalog" variant="cards" :count="3" />
    <RepoMarketPanel v-else ref="marketRef" :catalog="catalog" @refresh="refreshCatalog" @install="openInstallById" />
  </section>

  <section v-else role="tabpanel">
    <PluginAuthoringPanel :catalog="catalog" :existing-ids="(data?.plugins || []).map((p) => p.id)" @refresh="load" @install="openInstallById" />
  </section>

  <InstallDialog
    v-model="installOpen"
    :plugin="installTarget"
    :hosts="data?.hosts || []"
    :initial-host="preHost"
    :project-dir="data?.meta.projectDir"
    @installed="onInstalled"
  />
  <EditPluginDialog v-model="editOpen" :plugin="editTarget" @saved="onSaved" @authoring="goAuthoring" />

  <AppConfirmDialog
    :model-value="Boolean(rollbackTarget)"
    title="回滚插件版本"
    tone="warning"
    confirm-label="确认回滚"
    :busy="Boolean(rollbackTarget && actionBusy === `rollback:${rollbackTarget.id}`)"
    :description="rollbackTarget ? `将把 ${rollbackTarget.name}（${rollbackTarget.id}）从 v${rollbackTarget.version} 回滚到归档版本 v${catalog?.archives[rollbackTarget.id] || '?'}。当前版本会先自动归档。` : ''"
    :items="rollbackTarget?.records.length ? [
      { label: `重新应用 ${rollbackTarget.records.length} 条宿主安装记录`, detail: rollbackTarget.records.map((r) => `${r.host}/${r.scope}`).join('、') },
    ] : [{ label: '当前仅本地注册，无宿主安装记录', detail: '回滚只替换本地插件目录内容' }]"
    @update:model-value="!$event && (rollbackTarget = null)"
    @confirm="confirmRollback"
  />

  <AppConfirmDialog
    :model-value="Boolean(removeTarget)"
    title="永久删除用户插件"
    tone="danger"
    confirm-label="确认删除"
    :confirm-text="removeTarget?.id || ''"
    :busy="Boolean(removeTarget && actionBusy === `remove:${removeTarget.id}`)"
    :description="removeTarget ? `将永久删除用户插件 ${removeTarget.id} 的本地目录（含 plugin.json 与源码），不可恢复。已安装到宿主的插件需先在「已安装」中全部卸载。` : ''"
    :items="removeTarget ? [
      { label: `插件目录与源码：${removeTarget.name}`, detail: `插件 ID：${removeTarget.id}` },
      { label: '不影响其他插件与宿主配置', detail: '不会修改系统 PATH 或其他已安装插件' },
    ] : []"
    @update:model-value="!$event && (removeTarget = null)"
    @confirm="confirmRemove"
  />
</template>

<style scoped>
.notice { margin-bottom: 12px; }
.tab-bar { display: inline-flex; gap: 3px; padding: 3px; margin-bottom: 14px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.tab-bar button { display: inline-flex; align-items: center; gap: 6px; padding: 5px 13px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; font-weight: 600; cursor: pointer; transition: background var(--dur-fast) ease, color var(--dur-fast) ease; }
.tab-bar button:hover { color: var(--text-primary); }
.tab-bar button.active { background: var(--accent-soft); color: var(--accent); }
.tab-count { padding: 0 6px; border-radius: 999px; background: var(--bg-subtle); color: var(--text-muted); font-size: 10.5px; font-weight: 600; }
.tab-bar button.active .tab-count { background: var(--bg-surface); color: var(--accent); }
.filter-bar { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 12px; margin-bottom: 14px; }
.search-box { display: flex; align-items: center; gap: 7px; width: min(360px, 100%); padding: 0 10px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.search-box input { width: 100%; height: var(--control-h, 30px); padding: 0; border: 0; background: transparent; outline: none; font-size: 12.5px; }
.filter-options { display: flex; gap: 3px; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.filter-options button { padding: 4px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.filter-options button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); }
.plugin-list { display: grid; gap: 10px; }
.plugin-row { display: flex; align-items: flex-start; gap: 14px; padding: var(--card-p, 15px) 16px; transition: border-color 0.15s ease, box-shadow 0.15s ease; }
.plugin-row:hover, .plugin-row.expanded { border-color: var(--border-strong); }
.plugin-avatar { display: grid; place-items: center; width: 36px; height: 36px; flex: 0 0 auto; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-weight: 800; }
.plugin-main { min-width: 0; flex: 1; }
.plugin-summary { display: block; width: 100%; padding: 0; border: 0; background: transparent; text-align: left; cursor: pointer; }
.plugin-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.plugin-title strong { color: var(--text-primary); font-size: 13.5px; }
.plugin-title .mono { color: var(--text-muted); font-size: 11px; }
.chevron { margin-left: 2px; color: var(--text-muted); transition: transform 0.15s ease; }
.chevron.open { transform: rotate(180deg); }
.plugin-main > .plugin-summary p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.55; }
.desc-toggle { margin-top: 4px; padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11.5px; cursor: pointer; }
.desc-toggle:hover { text-decoration: underline; }
.host-records { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 9px; }
.plugin-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-shrink: 0; padding-top: 2px; }
.page-btn { color: var(--text-secondary); }
.page-btn:hover { color: var(--accent); background: var(--accent-soft); }
.plugin-details { display: grid; gap: 10px; margin-top: 12px; padding: 12px 14px; border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; }
.detail-grid { display: grid; gap: 8px; margin: 0; }
.detail-grid > div { display: flex; align-items: baseline; gap: 12px; }
.detail-grid dt { width: 60px; flex-shrink: 0; color: var(--text-muted); }
.detail-grid dd { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin: 0; color: var(--text-primary); }
.muted-text { color: var(--text-muted); }
.option-summary { line-height: 1.55; }
.tech-details { border-top: 1px dashed var(--border-default); padding-top: 8px; }
.tech-details summary { color: var(--text-muted); font-size: 11.5px; cursor: pointer; }
.tech-details summary:hover { color: var(--text-secondary); }
.tech-grid { display: grid; gap: 5px; margin-top: 8px; }
.tech-grid > div { display: flex; gap: 12px; }
.tech-grid span { width: 84px; flex-shrink: 0; color: var(--text-muted); font-size: 11px; }
.tech-grid code { overflow-wrap: anywhere; font-size: 11px; }
@media (max-width: 860px) {
  .filter-bar { align-items: stretch; flex-direction: column; }
  .search-box { width: 100%; }
  .plugin-row { flex-wrap: wrap; }
  .plugin-actions { width: 100%; max-width: none; justify-content: flex-end; }
}
@media (max-width: 640px) { .tab-bar { display: flex; width: 100%; } .tab-bar button { flex: 1; justify-content: center; padding: 5px 8px; } }
</style>
