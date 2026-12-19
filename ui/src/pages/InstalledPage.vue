<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { InstallRecord, OverviewResponse, PluginSummary, PreviewResult } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppOverflowMenu, { type OverflowItem } from '@/components/base/AppOverflowMenu.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import BuiltinSyncBanner from '@/components/composed/BuiltinSyncBanner.vue';
import DiffPreview from '@/components/composed/DiffPreview.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useBuiltinSync } from '@/composables/useBuiltinSync';
import { useHostLabels } from '@/composables/useHostLabels';
import { syncQueryRef } from '@/composables/useUrlQuery';
import { useToast } from '@/composables/useToast';
import { useTasks } from '@/stores/tasks';
import { getRecordOverrides, recordKey, saveRecordOverrides } from '@/features/plugins/shared';

interface RecordTarget {
  plugin: PluginSummary;
  record: InstallRecord;
}

const data = ref<OverviewResponse | null>(null);
const loading = ref(true);
const error = ref('');
const busy = ref('');
const search = ref('');
const hostFilter = ref('');
const uninstallTarget = ref<RecordTarget | null>(null);
const upgradeTarget = ref<RecordTarget | null>(null);
const upgradePreview = ref<PreviewResult | null>(null);
const batchMode = ref(false);
const batchBusy = ref(false);
const batchUninstallOpen = ref(false);
const selectedKeys = ref<string[]>([]);
const toast = useToast();
const tasks = useTasks();
const route = useRoute();
const fromHosts = computed(() => route.query.from === 'hosts');
const { syncing, syncBuiltins } = useBuiltinSync(load);
const { hostLabel } = useHostLabels(computed(() => data.value?.hosts));

syncQueryRef('q', search);
syncQueryRef('host', hostFilter);

const installed = computed(() => (data.value?.plugins || []).filter((plugin) => plugin.records.length > 0));
const hostOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const plugin of installed.value) {
    for (const record of plugin.records) counts.set(record.host, (counts.get(record.host) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([id, count]) => ({ id, count, label: hostLabel(id) }));
});
const visiblePlugins = computed(() => {
  const kw = search.value.trim().toLowerCase();
  return installed.value
    .map((plugin) => ({
      ...plugin,
      records: plugin.records.filter((r) => !hostFilter.value || r.host === hostFilter.value),
    }))
    .filter((plugin) => plugin.records.length > 0)
    .filter((plugin) => {
      if (!kw) return true;
      const recordText = plugin.records.map((r) => `${r.host} ${hostLabel(r.host)} ${r.scope}`).join(' ');
      return `${plugin.id} ${plugin.name} ${plugin.description} ${recordText}`.toLowerCase().includes(kw);
    });
});

const visibleRecordKeys = computed(() => visiblePlugins.value.flatMap((plugin) => (
  plugin.records.map((record) => recordKey(plugin.id, record.host, record.scope))
)));
const allVisibleSelected = computed(() => visibleRecordKeys.value.length > 0
  && visibleRecordKeys.value.every((key) => selectedKeys.value.includes(key)));
const selectedTargets = computed<RecordTarget[]>(() => {
  const out: RecordTarget[] = [];
  for (const plugin of installed.value) {
    for (const record of plugin.records) {
      if (selectedKeys.value.includes(recordKey(plugin.id, record.host, record.scope))) out.push({ plugin, record });
    }
  }
  return out;
});

function needsSync(plugin: PluginSummary, record: InstallRecord): boolean {
  return plugin.state === 'repair' || Boolean(record.version && record.version !== plugin.version);
}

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

function keyOf(plugin: PluginSummary, record: InstallRecord, action: string) {
  return `${plugin.id}:${record.host}:${record.scope}:${action}`;
}

async function reinstall(plugin: PluginSummary, record: InstallRecord) {
  const overrides = getRecordOverrides(plugin.id, record);
  const wasEnabled = record.enabled;
  await tasks.run(`重新安装 ${plugin.id} → ${hostLabel(record.host)}`, async () => {
    const result = await dashboardApi.install(plugin.id, record.host, {
      scope: record.scope as 'user' | 'project',
      configOverrides: overrides,
      registerPath: false,
    });
    if (!result.ok) throw new Error(result.error || '重装失败');
    if (!wasEnabled) {
      const disableRes = await dashboardApi.pluginAction(plugin.id, 'disable', record);
      if (!disableRes.ok) throw new Error(disableRes.error || '恢复禁用状态失败');
    }
    saveRecordOverrides(plugin.id, record.host, record.scope, overrides);
    await load();
    return result;
  }, {
    kind: 'plugin',
    success: () => '已恢复安装',
    retry: () => { void reinstall(plugin, record); },
  });
  toast.success('已撤销卸载', `${plugin.name} · ${hostLabel(record.host)}${Object.keys(overrides).length ? '（已恢复安装选项）' : ''}`);
}

async function runAction(plugin: PluginSummary, record: InstallRecord, action: 'enable' | 'disable' | 'upgrade' | 'uninstall') {
  const key = keyOf(plugin, record, action);
  if (busy.value || batchBusy.value) return;
  busy.value = key;
  error.value = '';
  const overrides = getRecordOverrides(plugin.id, record);
  const label = { enable: '启用', disable: '禁用', upgrade: plugin.source === 'builtin' ? '同步配置' : '升级', uninstall: '卸载' }[action];
  const target = `${plugin.name} · ${hostLabel(record.host)}`;
  try {
    await tasks.run(`${label} ${target}`, async () => {
      const res = await dashboardApi.pluginAction(plugin.id, action, record);
      if (!res.ok) throw new Error(res.error || '操作失败');
      return res;
    }, {
      kind: 'plugin',
      success: () => `${label}完成`,
      retry: () => { void runAction(plugin, record, action); },
    });
    if (action === 'uninstall') {
      // Keep the option snapshot so Undo restores the exact host wiring, not defaults.
      saveRecordOverrides(plugin.id, record.host, record.scope, overrides);
      uninstallTarget.value = null;
      toast.success('已卸载', target, {
        action: { label: '撤销并重装', run: () => reinstall(plugin, record) },
      });
    } else if (action === 'disable') {
      saveRecordOverrides(plugin.id, record.host, record.scope, overrides);
      toast.success('已禁用', target, {
        action: { label: '撤销禁用', run: () => runAction(plugin, record, 'enable') },
      });
    } else {
      saveRecordOverrides(plugin.id, record.host, record.scope, overrides);
      toast.success(`${label}成功`, target);
    }
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '操作失败';
  } finally {
    busy.value = '';
  }
}

async function requestUpgrade(plugin: PluginSummary, record: InstallRecord) {
  const key = keyOf(plugin, record, 'preview-upgrade');
  if (busy.value || batchBusy.value) return;
  busy.value = key;
  error.value = '';
  upgradeTarget.value = { plugin, record };
  upgradePreview.value = null;
  try {
    const preview = await dashboardApi.previewInstall(plugin.id, record.host, {
      scope: record.scope as 'user' | 'project',
      configOverrides: getRecordOverrides(plugin.id, record),
    });
    upgradePreview.value = preview;
  } catch (err) {
    upgradePreview.value = { ok: false, error: err instanceof Error ? err.message : '无法生成变更预览' };
  } finally {
    busy.value = '';
  }
}

async function confirmUpgrade() {
  const target = upgradeTarget.value;
  if (!target || !upgradePreview.value?.ok || upgradePreview.value.blocked) return;
  upgradeTarget.value = null;
  upgradePreview.value = null;
  await runAction(target.plugin, target.record, 'upgrade');
}

function recordMenuItems(plugin: PluginSummary, record: InstallRecord): OverflowItem[] {
  return [
    {
      label: plugin.source === 'builtin' ? '重新同步配置' : '重新应用当前版本',
      icon: 'refresh',
      disabled: Boolean(busy.value) || batchBusy.value,
      run: () => { void requestUpgrade(plugin, record); },
    },
    {
      label: '卸载该宿主接入',
      icon: 'trash',
      danger: true,
      disabled: Boolean(busy.value) || batchBusy.value,
      run: () => { uninstallTarget.value = { plugin, record }; },
    },
  ];
}

function toggleBatchMode() {
  batchMode.value = !batchMode.value;
  selectedKeys.value = [];
  uninstallTarget.value = null;
}

function toggleSelect(key: string) {
  selectedKeys.value = selectedKeys.value.includes(key)
    ? selectedKeys.value.filter((item) => item !== key)
    : [...selectedKeys.value, key];
}

function toggleSelectAll() {
  if (allVisibleSelected.value) {
    selectedKeys.value = selectedKeys.value.filter((key) => !visibleRecordKeys.value.includes(key));
  } else {
    selectedKeys.value = Array.from(new Set([...selectedKeys.value, ...visibleRecordKeys.value]));
  }
}

function requestBatch(action: 'enable' | 'disable' | 'uninstall') {
  if (!selectedTargets.value.length || batchBusy.value) return;
  if (action === 'uninstall') {
    batchUninstallOpen.value = true;
    return;
  }
  void executeBatch(action);
}

async function executeBatch(action: 'enable' | 'disable' | 'uninstall') {
  const targets = selectedTargets.value;
  if (!targets.length || batchBusy.value) return;
  const label = { enable: '启用', disable: '禁用', uninstall: '卸载' }[action];
  batchBusy.value = true;
  error.value = '';
  try {
    const summary = await tasks.run(`批量${label}（${targets.length} 条宿主接入）`, async () => {
      let okCount = 0;
      const failed: string[] = [];
      for (const { plugin, record } of targets) {
        const overrides = getRecordOverrides(plugin.id, record);
        try {
          const res = await dashboardApi.pluginAction(plugin.id, action, record);
          if (!res.ok) throw new Error(res.error || '操作失败');
          saveRecordOverrides(plugin.id, record.host, record.scope, overrides);
          okCount += 1;
        } catch (err) {
          failed.push(`${plugin.id} → ${hostLabel(record.host)}：${err instanceof Error ? err.message : '失败'}`);
        }
      }
      return { ok: failed.length === 0, okCount, failed };
    }, {
      kind: 'plugin',
      success: (res) => (res.ok ? `已${label} ${res.okCount} 条接入` : `${label}完成：${res.okCount} 成功，${res.failed.length} 失败`),
    });
    if (summary.ok) {
      toast.success(`批量${label}完成`, `已处理 ${summary.okCount} 条宿主接入记录。`);
    } else {
      toast.warning(`批量${label}部分失败`, `成功 ${summary.okCount} 条，失败 ${summary.failed.length} 条：${summary.failed[0]}`);
    }
    selectedKeys.value = [];
    batchUninstallOpen.value = false;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : `批量${label}失败`;
  } finally {
    batchBusy.value = false;
  }
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="已安装" description="按插件与宿主管理安装记录；禁用只暂停效果，卸载按记录精确回退。">
    <template #actions>
      <RouterLink v-if="fromHosts" custom to="/hosts" v-slot="{ navigate }">
        <AppButton size="sm" variant="ghost" @click="navigate"><AppIcon name="arrowLeft" :size="13" />返回宿主接入</AppButton>
      </RouterLink>
      <AppButton size="sm" :variant="batchMode ? 'primary' : 'secondary'" :disabled="loading || batchBusy" @click="toggleBatchMode">
        <AppIcon name="tasks" :size="13" />{{ batchMode ? '退出批量' : '批量管理' }}
      </AppButton>
      <AppButton size="sm" :loading="loading" :disabled="batchBusy" @click="load"><AppIcon v-if="!loading" name="refresh" :size="14" />刷新</AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error" />
  <BuiltinSyncBanner
    v-if="data?.sync?.builtinRecords"
    class="sync-row"
    :records="data.sync.builtinRecords"
    :plugins="data.sync.builtinPlugins"
    :version="data.meta.version"
    :busy="syncing"
    @sync="syncBuiltins"
  />
  <AppSkeleton v-if="loading && !data" variant="rows" :count="3" />
  <AppEmptyState
    v-else-if="!installed.length"
    class="card"
    icon="installed"
    title="还没有安装记录"
    description="前往插件市场，选择需要接入的宿主；安装后由宿主直接触发，无需管理端常驻。"
  >
    <RouterLink custom to="/plugins" v-slot="{ navigate }"><AppButton variant="primary" @click="navigate">前往插件市场</AppButton></RouterLink>
  </AppEmptyState>

  <template v-else>
    <section class="filter-bar card" aria-label="已安装筛选">
      <div class="search-box">
        <AppIcon name="search" :size="14" />
        <input v-model="search" type="search" placeholder="搜索插件名称、ID 或宿主…" aria-label="搜索已安装插件" />
        <button v-if="search" type="button" class="clear-search" aria-label="清空搜索" @click="search = ''">
          <AppIcon name="x" :size="12" />
        </button>
      </div>
      <div v-if="hostOptions.length > 1 || hostFilter" class="host-filter" role="radiogroup" aria-label="按宿主筛选">
        <button type="button" role="radio" :aria-checked="!hostFilter" :class="{ active: !hostFilter }" @click="hostFilter = ''">
          全部宿主<span class="num">{{ installed.reduce((sum, p) => sum + p.records.length, 0) }}</span>
        </button>
        <button
          v-for="opt in hostOptions"
          :key="opt.id"
          type="button"
          role="radio"
          :aria-checked="hostFilter === opt.id"
          :class="{ active: hostFilter === opt.id }"
          @click="hostFilter = opt.id"
        >
          {{ opt.label }}<span class="num">{{ opt.count }}</span>
        </button>
      </div>
    </section>

    <section v-if="batchMode && visiblePlugins.length" class="batch-bar card" aria-label="批量操作">
      <label class="select-all">
        <input type="checkbox" :checked="allVisibleSelected" :disabled="batchBusy" @change="toggleSelectAll" />
        全选当前（{{ visibleRecordKeys.length }}）
      </label>
      <span class="batch-count num">已选 {{ selectedTargets.length }} 条接入</span>
      <div class="batch-actions">
        <AppButton size="sm" :loading="batchBusy" :disabled="!selectedTargets.length" @click="requestBatch('enable')">
          <AppIcon v-if="!batchBusy" name="play" :size="12" />批量启用
        </AppButton>
        <AppButton size="sm" :disabled="!selectedTargets.length || batchBusy" @click="requestBatch('disable')">
          <AppIcon name="pause" :size="12" />批量禁用
        </AppButton>
        <AppButton size="sm" variant="danger" :disabled="!selectedTargets.length || batchBusy" @click="requestBatch('uninstall')">
          <AppIcon name="trash" :size="12" />批量卸载
        </AppButton>
      </div>
    </section>

    <section v-if="visiblePlugins.length" class="installed-list">
      <article v-for="plugin in visiblePlugins" :key="plugin.id" class="card plugin-card">
        <header>
          <div><h2>{{ plugin.name }}</h2><span class="mono">{{ plugin.source === 'builtin' ? `${plugin.id} · 内置插件（随客户端升级）` : `${plugin.id} · 当前目录版本 v${plugin.version}` }}</span></div>
          <div class="card-head-right">
            <AppBadge :tone="plugin.state === 'repair' ? 'warning' : 'neutral'" variant="outline">{{ plugin.records.length }} 条记录</AppBadge>
            <RouterLink v-if="plugin.hasPage" custom :to="`/plugin/${plugin.id}`" v-slot="{ navigate }">
              <AppButton size="sm" variant="secondary" class="page-btn" :aria-label="`打开 ${plugin.name} 数据页`" @click="navigate">
                <AppIcon name="chart" :size="13" />数据页
              </AppButton>
            </RouterLink>
          </div>
        </header>
        <div class="record-table">
          <div
            v-for="record in plugin.records"
            :key="`${record.host}-${record.scope}`"
            class="record-row"
            :class="{ 'batch-row': batchMode, checked: selectedKeys.includes(recordKey(plugin.id, record.host, record.scope)) }"
          >
            <label v-if="batchMode" class="row-check">
              <input
                type="checkbox"
                :checked="selectedKeys.includes(recordKey(plugin.id, record.host, record.scope))"
                :disabled="batchBusy"
                :aria-label="`选择 ${plugin.name} · ${hostLabel(record.host)}`"
                @change="toggleSelect(recordKey(plugin.id, record.host, record.scope))"
              />
            </label>
            <div class="record-identity">
              <strong>{{ hostLabel(record.host) }}</strong>
              <span class="mono">{{ record.scope === 'project' ? '项目级' : '用户级' }} · {{ record.version ? `安装时 v${record.version}` : '版本未记录' }}</span>
            </div>
            <div class="record-status">
              <AppBadge :tone="record.enabled ? 'success' : 'neutral'">{{ record.enabled ? '已启用' : '已禁用' }}</AppBadge>
              <AppBadge v-if="needsSync(plugin, record)" :tone="plugin.source === 'builtin' ? 'info' : 'warning'" variant="outline">
                {{ plugin.source === 'builtin' ? '配置待同步' : '可升级' }}
              </AppBadge>
              <span v-else class="synced-tag"><AppIcon name="check" :size="11" />已同步</span>
            </div>
            <div class="record-actions">
              <AppButton size="sm" :loading="busy === keyOf(plugin, record, record.enabled ? 'disable' : 'enable')" :disabled="Boolean(busy) || batchBusy" @click="runAction(plugin, record, record.enabled ? 'disable' : 'enable')">
                {{ record.enabled ? '禁用' : '启用' }}
              </AppButton>
              <AppButton
                v-if="needsSync(plugin, record)"
                size="sm"
                variant="primary"
                :loading="busy === keyOf(plugin, record, 'upgrade') || busy === keyOf(plugin, record, 'preview-upgrade')"
                :disabled="Boolean(busy) || batchBusy"
                @click="requestUpgrade(plugin, record)"
              >
                {{ plugin.source === 'builtin' ? '同步配置' : '升级' }}
              </AppButton>
              <AppOverflowMenu :items="recordMenuItems(plugin, record)" :label="`${plugin.name} · ${hostLabel(record.host)} 更多操作`" />
            </div>
          </div>
        </div>
      </article>
    </section>
    <AppEmptyState
      v-else
      class="card"
      icon="search"
      :title="search.trim() ? '没有匹配的已安装插件' : '该宿主暂无安装记录'"
      :description="search.trim() ? `没有名称、ID 或宿主匹配「${search.trim()}」的安装记录。` : '可切换其他宿主，或前往插件市场为该宿主安装插件。'"
    >
      <AppButton size="sm" @click="search = ''; hostFilter = ''">{{ search.trim() ? '清空筛选' : '查看全部宿主' }}</AppButton>
      <RouterLink custom to="/plugins" v-slot="{ navigate }">
        <AppButton size="sm" variant="primary" @click="navigate">去安装</AppButton>
      </RouterLink>
    </AppEmptyState>
  </template>

  <AppConfirmDialog
    :model-value="Boolean(upgradeTarget)"
    :title="upgradeTarget?.plugin.source === 'builtin' ? '同步内置插件配置' : '升级 / 重新应用插件'"
    tone="warning"
    confirm-label="确认覆盖并应用"
    :busy="Boolean(busy)"
    :description="upgradeTarget ? (upgradeTarget.plugin.source === 'builtin'
      ? `将按当前客户端内置版本重放 ${hostLabel(upgradeTarget.record.host)}（${upgradeTarget.record.scope === 'project' ? '项目级' : '用户级'}）的宿主配置（当前记录版本 v${upgradeTarget.record.version || '?'}）。写入前自动备份，不修改系统 PATH。`
      : `将用当前本地 v${upgradeTarget.plugin.version} 覆盖 ${hostLabel(upgradeTarget.record.host)}（${upgradeTarget.record.scope === 'project' ? '项目级' : '用户级'}）的宿主配置（当前安装版本 v${upgradeTarget.record.version || '?'}）。写入前自动备份，不修改系统 PATH。`) : ''"
    :items="upgradeTarget ? [
      { label: `${upgradeTarget.plugin.name} → ${hostLabel(upgradeTarget.record.host)}`, detail: `${upgradeTarget.plugin.source === 'builtin' ? '随客户端内置' : `本地 v${upgradeTarget.plugin.version}`} · 保留当前安装选项与范围` },
    ] : []"
    @update:model-value="!$event && (upgradeTarget = null)"
    @confirm="confirmUpgrade"
  >
    <AppAlert v-if="upgradePreview && (!upgradePreview.ok || upgradePreview.blocked)" tone="danger" :description="upgradePreview.blocked || upgradePreview.error || '无法生成预览'" />
    <DiffPreview v-else-if="upgradePreview?.diffs?.length" :diffs="upgradePreview.diffs" default-open />
  </AppConfirmDialog>

  <AppConfirmDialog
    :model-value="Boolean(uninstallTarget)"
    title="确认卸载宿主接入"
    :description="uninstallTarget ? `将从 ${hostLabel(uninstallTarget.record.host)}（${uninstallTarget.record.scope === 'project' ? '项目级' : '用户级'}）移除 ${uninstallTarget.plugin.name} 的全部安装效果，并精确回退宿主配置。卸载后可在通知中一键撤销（含安装选项）。` : ''"
    confirm-label="确认卸载"
    tone="warning"
    :busy="Boolean(busy)"
    :items="uninstallTarget ? [
      { label: `${hostLabel(uninstallTarget.record.host)}（${uninstallTarget.record.scope === 'project' ? '项目级' : '用户级'}）`, detail: `安装版本 v${uninstallTarget.record.version || '?'} · ${uninstallTarget.record.enabled ? '当前已启用' : '当前已禁用'}` },
      ...uninstallTarget.plugin.records
        .filter((r) => r.host !== uninstallTarget!.record.host || r.scope !== uninstallTarget!.record.scope)
        .map((r) => ({ label: `保留其他记录：${hostLabel(r.host)}`, detail: '共享资源在仍被引用时不会删除' })),
      { label: '不修改系统 PATH', detail: '仅回退该记录写入的 Hook / 配置 / 指引效果' },
    ] : []"
    @update:model-value="!$event && (uninstallTarget = null)"
    @confirm="uninstallTarget && runAction(uninstallTarget.plugin, uninstallTarget.record, 'uninstall')"
  />

  <AppConfirmDialog
    v-model="batchUninstallOpen"
    title="批量卸载宿主接入"
    tone="danger"
    confirm-label="确认批量卸载"
    :busy="batchBusy"
    :description="`将从各宿主移除选中的 ${selectedTargets.length} 条安装记录并精确回退配置（共享资源在仍被引用时保留，不修改系统 PATH）。`"
    :items="selectedTargets.map(({ plugin, record }) => ({
      label: `${plugin.name} → ${hostLabel(record.host)}`,
      detail: `${record.scope === 'project' ? '项目级' : '用户级'} · 安装时 v${record.version || '?'}`,
    }))"
    @confirm="executeBatch('uninstall')"
  />
</template>

<style scoped>
.sync-row { margin-bottom: 12px; }
.filter-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 9px 12px; margin-bottom: 14px; }
.search-box { display: flex; align-items: center; gap: 6px; width: min(320px, 100%); padding: 0 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.search-box input { width: 100%; min-width: 0; height: var(--control-h, 28px); padding: 0; border: 0; background: transparent; outline: none; font-size: 12px; }
.clear-search { display: grid; place-items: center; padding: 2px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); cursor: pointer; }
.clear-search:hover { background: var(--bg-hover); color: var(--text-primary); }
.host-filter { display: flex; flex-wrap: wrap; gap: 3px; width: fit-content; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.host-filter button { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.host-filter button.active { background: var(--bg-surface); color: var(--accent); font-weight: 600; box-shadow: 0 0 0 1px var(--border-default); }
.host-filter .num { color: var(--text-muted); font-size: 10.5px; }
.batch-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 10px 14px; margin-bottom: 12px; border-color: color-mix(in srgb, var(--accent) 35%, var(--border-default)); background: color-mix(in srgb, var(--accent-soft) 35%, var(--bg-surface)); }
.select-all { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.batch-count { color: var(--text-muted); font-size: 11.5px; }
.batch-actions { display: flex; gap: 6px; margin-left: auto; }
.installed-list { display: grid; gap: 14px; }
.plugin-card { overflow: hidden; }
.plugin-card > header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; padding: var(--card-p, 14px) 16px; border-bottom: 1px solid var(--border-default); }
.plugin-card h2 { margin: 0; font-size: 14px; font-weight: 600; }
.plugin-card header .mono { color: var(--text-muted); font-size: 11px; }
.card-head-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.page-btn { color: var(--text-secondary); }
.page-btn:hover { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.record-row { display: grid; grid-template-columns: minmax(160px, 1fr) auto auto; align-items: center; gap: 14px; padding: calc(var(--row-py, 10px) + 2px) 16px; }
.record-row.batch-row { grid-template-columns: auto minmax(160px, 1fr) auto auto; }
.record-row.checked { background: color-mix(in srgb, var(--accent-soft) 40%, transparent); }
.row-check { display: inline-flex; align-items: center; cursor: pointer; }
.record-row + .record-row { border-top: 1px solid var(--border-default); }
.record-row:hover { background: var(--bg-hover); }
.record-identity { display: grid; gap: 2px; }
.record-identity strong { font-size: 13px; }
.record-identity .mono { color: var(--text-muted); font-size: 11px; }
.record-status { display: flex; align-items: center; gap: 6px; }
.synced-tag { display: inline-flex; align-items: center; gap: 3px; color: var(--text-muted); font-size: 11px; }
.record-actions { display: flex; align-items: center; gap: 6px; }
@media (max-width: 720px) {
  .search-box { width: 100%; }
  .record-row, .record-row.batch-row { grid-template-columns: auto 1fr auto; }
  .record-actions { grid-column: 1 / -1; justify-content: flex-end; }
  .batch-actions { margin-left: 0; width: 100%; justify-content: flex-end; }
}
</style>
