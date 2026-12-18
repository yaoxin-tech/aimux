<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { BatchInstallPair, MatrixCell, MatrixResponse, OverviewResponse, PluginSummary } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import BatchInstallDialog from '@/features/plugins/BatchInstallDialog.vue';
import InstallDialog from '@/features/plugins/InstallDialog.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useConfirm } from '@/composables/useConfirm';
import { useToast } from '@/composables/useToast';
import { syncQueryRef, useOptionalRouter } from '@/composables/useUrlQuery';
import { getMatrixHiddenHosts, setMatrixHiddenHosts } from '@/platform/uiState';
import { useTasks } from '@/stores/tasks';
import { formatDateTime } from '@/utils/format';

type MatrixFilter = 'all' | 'connected' | 'available' | 'attention';
const FILTER_IDS = ['all', 'connected', 'available', 'attention'] as const;

const toast = useToast();
const { confirm } = useConfirm();
const tasks = useTasks();
const { route } = useOptionalRouter();
const matrix = ref<MatrixResponse | null>(null);
const overview = ref<OverviewResponse | null>(null);
const loading = ref(true);
const error = ref('');
const filter = ref<MatrixFilter>('all');
const installTarget = ref<PluginSummary | null>(null);
const installOpen = ref(false);
const preHost = ref('');
const preOptions = ref<Record<string, boolean> | undefined>(undefined);
const persistedHidden = getMatrixHiddenHosts();
const initialHidden = typeof route?.query.hide === 'string'
  ? route.query.hide.split(',').filter(Boolean)
  : persistedHidden;
const hiddenHosts = ref<string[]>(initialHidden);
const hiddenQuery = computed<string>({
  get: () => hiddenHosts.value.join(','),
  set: (value) => { hiddenHosts.value = value ? value.split(',').filter(Boolean) : []; },
});
const hostFilter = ref('');
const columnPickerOpen = ref(false);
const columnBtn = ref<HTMLElement | null>(null);
const columnMenu = ref<HTMLElement | null>(null);
const matrixScrollEl = ref<HTMLElement | null>(null);
const canScrollRight = ref(false);
const batchMode = ref(false);
const selectedCells = ref<string[]>([]);
const batchHost = ref('selected');
const batchScope = ref<'user' | 'project'>('user');
const batchOpen = ref(false);
const batchPairs = ref<BatchInstallPair[]>([]);
const enablingCell = ref(false);
const popover = ref<{ pluginId: string; pluginName: string; host: string; cell: MatrixCell; x: number; y: number; below: boolean; pinned: boolean } | null>(null);
const popoverEl = ref<HTMLElement | null>(null);
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let showTimer: ReturnType<typeof setTimeout> | undefined;

syncQueryRef('filter', filter, { allowed: FILTER_IDS, defaultValue: 'all' });
syncQueryRef('hide', hiddenQuery, { defaultValue: persistedHidden.join(',') });
syncQueryRef('host', hostFilter);

const filters: Array<{ id: MatrixFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'connected', label: '已接入' },
  { id: 'available', label: '未接入' },
  { id: 'attention', label: '需关注' },
];

/**
 * Single source of truth for both row filtering and toolbar summary counts.
 * 「需关注」覆盖已禁用、自动项关闭与不适用（na，如缺少 ACP 中间件或宿主版本不满足）。
 */
function cellMatches(cell: MatrixCell | undefined, target: MatrixFilter): boolean {
  if (!cell) return false;
  if (target === 'all') return true;
  if (target === 'connected') return cell.state === 'enabled';
  if (target === 'available') return cell.state === 'none' && !cell.na;
  return cell.state === 'disabled' || cell.na || cell.autoOff;
}

const visibleHosts = computed(() => {
  const all = matrix.value?.hosts || [];
  if (hostFilter.value && all.includes(hostFilter.value)) return [hostFilter.value];
  return all.filter((host) => !hiddenHosts.value.includes(host));
});
const hiddenHostList = computed(() => (matrix.value?.hosts || []).filter((host) => hiddenHosts.value.includes(host)));
const hiddenConnectedCount = computed(() => {
  let count = 0;
  for (const row of matrix.value?.rows || []) {
    for (const host of hiddenHostList.value) {
      if (row.cells[host]?.state === 'enabled') count += 1;
    }
  }
  return count;
});

watch(hiddenHosts, (value) => {
  setMatrixHiddenHosts(value);
}, { deep: true });

const visibleRows = computed(() => {
  const rows = matrix.value?.rows || [];
  if (filter.value === 'all') return rows;
  return rows.filter((row) => visibleHosts.value.some((host) => cellMatches(row.cells[host], filter.value)));
});

const summary = computed(() => {
  let enabled = 0;
  let available = 0;
  let attention = 0;
  let na = 0;
  let total = 0;
  for (const row of matrix.value?.rows || []) {
    for (const host of visibleHosts.value) {
      const cell = row.cells[host];
      if (!cell) continue;
      total += 1;
      if (cellMatches(cell, 'connected')) enabled += 1;
      if (cellMatches(cell, 'available')) available += 1;
      if (cellMatches(cell, 'attention')) attention += 1;
      if (cell.na) na += 1;
    }
  }
  return { enabled, available, attention, na, total };
});

function filterCount(id: MatrixFilter): number {
  if (id === 'all') return summary.value.total;
  if (id === 'connected') return summary.value.enabled;
  if (id === 'available') return summary.value.available;
  return summary.value.attention;
}

const cellKey = (pluginId: string, host: string) => `${pluginId}::${host}`;
const selectedSet = computed(() => new Set(selectedCells.value));
const selectedHostOptions = computed(() => {
  const set = new Set<string>();
  for (const key of selectedCells.value) set.add(key.split('::')[1]);
  return Array.from(set);
});

const effectivePairs = computed<BatchInstallPair[]>(() => {
  if (!matrix.value) return [];
  const out: BatchInstallPair[] = [];
  for (const key of selectedCells.value) {
    const [pluginId, cellHost] = key.split('::');
    const host = batchHost.value === 'selected' ? cellHost : batchHost.value;
    const row = matrix.value.rows.find((item) => item.id === pluginId);
    const cell = row?.cells[host];
    if (!row || !cell || cell.state !== 'none' || cell.na) continue;
    out.push({ pluginId: row.id, pluginName: row.name, host });
  }
  return out;
});

function isAvailable(cell: MatrixCell | undefined): boolean {
  return Boolean(cell && cell.state === 'none' && !cell.na);
}

function availableKeysForRow(pluginId: string): string[] {
  const row = matrix.value?.rows.find((item) => item.id === pluginId);
  if (!row || !matrix.value) return [];
  return visibleHosts.value.filter((host) => isAvailable(row.cells[host])).map((host) => cellKey(pluginId, host));
}

function rowCheckState(pluginId: string): 'all' | 'some' | 'none' {
  const keys = availableKeysForRow(pluginId);
  if (!keys.length) return 'none';
  const selected = keys.filter((key) => selectedSet.value.has(key)).length;
  return selected === 0 ? 'none' : selected === keys.length ? 'all' : 'some';
}

function toggleRow(pluginId: string) {
  const keys = availableKeysForRow(pluginId);
  if (!keys.length) return;
  const next = new Set(selectedCells.value);
  if (rowCheckState(pluginId) === 'all') keys.forEach((key) => next.delete(key));
  else keys.forEach((key) => next.add(key));
  selectedCells.value = Array.from(next);
}

function toggleCell(pluginId: string, host: string) {
  const key = cellKey(pluginId, host);
  const next = new Set(selectedCells.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  selectedCells.value = Array.from(next);
}

async function selectAllAvailable() {
  const keys: string[] = [];
  const pluginIds = new Set<string>();
  for (const row of visibleRows.value) {
    for (const host of visibleHosts.value) {
      if (isAvailable(row.cells[host])) {
        keys.push(cellKey(row.id, host));
        pluginIds.add(row.id);
      }
    }
  }
  if (!keys.length) return;
  const ok = await confirm({
    title: '全选当前可接入项？',
    description: `将选中当前筛选与可见宿主列中的 ${keys.length} 个「插件 × 宿主」组合。此操作仅勾选，不会立即安装，下一步仍需预览并确认。`,
    confirmLabel: `选中 ${keys.length} 项`,
    cancelLabel: '取消',
    tone: 'primary',
    items: [
      { label: '涉及插件', detail: `${pluginIds.size} 个（当前筛选：${filters.find((f) => f.id === filter.value)?.label || '全部'}）` },
      { label: '目标宿主范围', detail: hostFilter.value ? `仅看 ${hostLabel(hostFilter.value)}` : `${visibleHosts.value.length} 个可见宿主列` },
    ],
  });
  if (!ok) return;
  selectedCells.value = keys;
}

function toggleBatchMode() {
  batchMode.value = !batchMode.value;
  selectedCells.value = [];
  batchHost.value = 'selected';
  popover.value = null;
}

function openBatchDialog() {
  if (!effectivePairs.value.length) return;
  batchPairs.value = [...effectivePairs.value];
  popover.value = null;
  batchOpen.value = true;
}

function onBatchInstalled() {
  selectedCells.value = [];
  void load();
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const [matrixResult, overviewResult] = await Promise.all([dashboardApi.matrix(), dashboardApi.overview()]);
    matrix.value = matrixResult;
    overview.value = overviewResult;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function hostLabel(host: string) {
  return overview.value?.hosts.find((item) => item.id === host)?.label || (host === 'generic' ? '通用' : host);
}

function effectLabel(type: string) {
  return ({
    'claude-hook': 'Hook',
    'cursor-hook': 'Hook',
    'atlas-hook': 'Hook',
    'zcode-plugin': '原生插件',
    instructions: '指引',
    'skill-dir': '技能',
    shim: '兼容垫片',
    'prompt-lib': '提示词',
  } as Record<string, string>)[type] || type;
}

function cellTypeBadges(types: string[]): Array<{ type: string; label: string }> {
  const counts = new Map<string, number>();
  for (const type of types) {
    const label = effectLabel(type);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([label, count]) => ({
    type: label,
    label: count > 1 ? `${label} ×${count}` : label,
  }));
}

function cellSummary(cell: MatrixCell): { dot: 'on' | 'off' | 'warn' | 'na' | 'empty'; label: string; hint?: string } {
  if (cell.state === 'enabled') {
    const count = cell.effects?.length || cell.types.length;
    return { dot: cell.autoOff ? 'warn' : 'on', label: '已接入', hint: count ? `${count} 项效果${cell.autoOff ? ' · 自动项关闭' : ''}` : (cell.autoOff ? '自动项关闭' : undefined) };
  }
  if (cell.state === 'disabled') return { dot: 'off', label: '已禁用' };
  if (cell.na) return { dot: 'na', label: '不适用', hint: cell.naReason || '当前宿主无可用接入点' };
  if (cell.types.length) return { dot: 'empty', label: '未接入', hint: cellTypeBadges(cell.types).map((b) => b.label).join(' · ') };
  return { dot: 'empty', label: '未接入' };
}

function openCell(pluginId: string, host: string, event?: MouseEvent) {
  const row = matrix.value?.rows.find((item) => item.id === pluginId);
  const cell = row?.cells[host];
  if (!cell || cell.na) {
    if (cell && event) togglePinnedPopover(event, pluginId, row?.name || pluginId, host, cell);
    return;
  }
  if (batchMode.value) {
    toggleCell(pluginId, host);
    return;
  }
  if (cell.state !== 'none') {
    if (event) togglePinnedPopover(event, pluginId, row?.name || pluginId, host, cell);
    return;
  }
  popover.value = null;
  installTarget.value = overview.value?.plugins.find((plugin) => plugin.id === pluginId) || null;
  preHost.value = host;
  preOptions.value = undefined;
  if (installTarget.value) installOpen.value = true;
}

function autoOnOptions(pluginId: string, host: string): Record<string, boolean> {
  const plugin = overview.value?.plugins.find((item) => item.id === pluginId);
  const out: Record<string, boolean> = {};
  for (const option of plugin?.installOptions || []) {
    if (/Auto$/.test(option.key) && (!option.hosts || option.hosts.includes(host))) out[option.key] = true;
  }
  return out;
}

function openWithAutoOn(pluginId: string, host: string) {
  const plugin = overview.value?.plugins.find((item) => item.id === pluginId);
  if (!plugin) return;
  installTarget.value = plugin;
  preHost.value = host;
  preOptions.value = autoOnOptions(pluginId, host);
  popover.value = null;
  installOpen.value = true;
}

async function enableCell(pluginId: string, host: string) {
  const row = matrix.value?.rows.find((item) => item.id === pluginId);
  const cell = row?.cells[host];
  if (!cell || cell.state !== 'disabled' || enablingCell.value) return;
  const scope = cell.scope === 'project' ? 'project' : 'user';
  enablingCell.value = true;
  try {
    const result = await tasks.run(`启用 ${pluginId} → ${host}/${scope}`, () => dashboardApi.pluginAction(pluginId, 'enable', { host, scope }), {
      kind: 'plugin',
      success: () => '已启用宿主接入',
      retry: () => { void enableCell(pluginId, host); },
    });
    if (!result.ok) throw new Error(result.error || '启用失败');
    toast.success('已启用', `${row?.name || pluginId} · ${hostLabel(host)}`, {
      action: {
        label: '撤销',
        run: async () => {
          await dashboardApi.pluginAction(pluginId, 'disable', { host, scope });
          await load();
        },
      },
    });
    popover.value = null;
    await load();
  } catch (err) {
    toast.error('启用未完成', err instanceof Error ? err.message : '启用失败');
  } finally {
    enablingCell.value = false;
  }
}

function toggleHostColumn(host: string) {
  if (hiddenHosts.value.includes(host)) {
    hiddenHosts.value = hiddenHosts.value.filter((item) => item !== host);
  } else if (visibleHosts.value.length > 1) {
    hiddenHosts.value = [...hiddenHosts.value, host];
    if (batchHost.value === host) batchHost.value = 'selected';
  }
}

function showAllHosts() {
  hiddenHosts.value = [];
}

function updateScrollAffordance() {
  const el = matrixScrollEl.value;
  canScrollRight.value = Boolean(el && el.scrollWidth - el.scrollLeft - el.clientWidth > 8);
}

function onCellKeydown(event: KeyboardEvent, rowIndex: number, colIndex: number) {
  const rowCount = visibleRows.value.length;
  const colCount = visibleHosts.value.length;
  let nextRow = rowIndex;
  let nextCol = colIndex;
  if (event.key === 'ArrowRight') nextCol = Math.min(colCount - 1, colIndex + 1);
  else if (event.key === 'ArrowLeft') nextCol = Math.max(0, colIndex - 1);
  else if (event.key === 'ArrowDown') nextRow = Math.min(rowCount - 1, rowIndex + 1);
  else if (event.key === 'ArrowUp') nextRow = Math.max(0, rowIndex - 1);
  else if (event.key === 'Home') nextCol = 0;
  else if (event.key === 'End') nextCol = colCount - 1;
  else return;
  event.preventDefault();
  const target = matrixScrollEl.value?.querySelector<HTMLElement>(`.cell[data-row="${nextRow}"][data-col="${nextCol}"]`);
  if (target) {
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (columnPickerOpen.value && !(target && (columnBtn.value?.contains(target) || columnMenu.value?.contains(target)))) {
    columnPickerOpen.value = false;
  }
  if (popover.value?.pinned && !(target && (popoverEl.value?.contains(target) || (target instanceof Element && target.closest('.cell'))))) {
    popover.value = null;
  }
}

function positionPopover(target: HTMLElement | null, pluginId: string, pluginName: string, host: string, cell: MatrixCell, pinned: boolean) {
  const rect = target?.getBoundingClientRect();
  const width = 320;
  const x = rect ? Math.min(Math.max(12, rect.left), window.innerWidth - width - 12) : 12;
  const below = rect ? rect.bottom + 270 < window.innerHeight : true;
  const y = rect ? (below ? rect.bottom + 6 : Math.max(12, rect.top - 250)) : 80;
  popover.value = { pluginId, pluginName, host, cell, x, y, below, pinned };
}

function scheduleShow(event: MouseEvent | FocusEvent, pluginId: string, pluginName: string, host: string, cell: MatrixCell) {
  if (batchMode.value || popover.value?.pinned) return;
  clearTimeout(hideTimer);
  clearTimeout(showTimer);
  const target = event.currentTarget as HTMLElement | null;
  showTimer = setTimeout(() => positionPopover(target, pluginId, pluginName, host, cell, false), 180);
}

function togglePinnedPopover(event: MouseEvent, pluginId: string, pluginName: string, host: string, cell: MatrixCell) {
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
  if (popover.value?.pinned && popover.value.pluginId === pluginId && popover.value.host === host) {
    popover.value = null;
    return;
  }
  positionPopover(event.currentTarget as HTMLElement | null, pluginId, pluginName, host, cell, true);
}

function cancelHide() {
  clearTimeout(showTimer);
  clearTimeout(hideTimer);
}

function scheduleHide() {
  clearTimeout(showTimer);
  if (popover.value?.pinned) return;
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!popover.value?.pinned) popover.value = null; }, 200);
}

function onInstalled() {
  toast.success('接入已完成', '宿主接入矩阵已刷新，插件独立运行。');
  void load();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (popover.value) popover.value = null;
    else if (columnPickerOpen.value) columnPickerOpen.value = false;
    else if (batchMode.value && !batchOpen.value) toggleBatchMode();
  }
}

let matrixResizeObserver: ResizeObserver | undefined;
watch(matrixScrollEl, (el, prev) => {
  if (prev) matrixResizeObserver?.unobserve(prev);
  if (el && typeof ResizeObserver !== 'undefined') {
    if (!matrixResizeObserver) matrixResizeObserver = new ResizeObserver(updateScrollAffordance);
    matrixResizeObserver.observe(el);
  }
  void nextTick(updateScrollAffordance);
});
watch([visibleHosts, visibleRows], () => { void nextTick(updateScrollAffordance); });

onMounted(() => {
  void load();
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', onDocumentPointerDown);
});
onBeforeUnmount(() => {
  clearTimeout(hideTimer);
  clearTimeout(showTimer);
  matrixResizeObserver?.disconnect();
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('pointerdown', onDocumentPointerDown);
});
usePageRefresh(load);
</script>

<template>
  <PageHeader title="接入矩阵" description="每个插件在各宿主上的生效方式一览；悬停或点击查看改动明细，点击未接入单元格进入安装预览。" />

  <AppAlert v-if="error" tone="danger" title="接入矩阵加载失败" :description="error" />
  <AppSkeleton v-if="loading && !matrix" variant="table" :count="6" />

  <template v-else-if="matrix">
    <div class="matrix-toolbar">
      <div class="toolbar-left">
        <div class="filter-options" role="group" aria-label="矩阵筛选">
          <button v-for="item in filters" :key="item.id" :class="{ active: filter === item.id }" @click="filter = item.id">
            {{ item.label }}<span class="num filter-count">{{ filterCount(item.id) }}</span>
          </button>
        </div>
        <select v-model="hostFilter" class="select host-select" aria-label="聚焦单个宿主">
          <option value="">全部宿主</option>
          <option v-for="host in matrix.hosts" :key="host" :value="host">{{ hostLabel(host) }}（{{ host }}）</option>
        </select>
      </div>
      <div class="matrix-summary num">
        <template v-if="hostFilter">
          <button type="button" class="host-chip" title="清除宿主聚焦" @click="hostFilter = ''">
            仅看 {{ hostLabel(hostFilter) }}<AppIcon name="x" :size="11" />
          </button>
          <span>·</span>
        </template>
        <span>{{ summary.enabled }} 已接入</span>
        <span>·</span>
        <span>{{ summary.available }} 可接入</span>
        <span>·</span>
        <span :class="{ warn: summary.attention > 0 }" title="含已禁用、自动项关闭与不适用（na）">
          {{ summary.attention }} 需关注<template v-if="summary.na">（含 {{ summary.na }} 不适用）</template>
        </span>
        <template v-if="hiddenHostList.length">
          <span>·</span>
          <span class="hidden-note" :class="{ warn: hiddenConnectedCount > 0 }">
            已隐藏 {{ hiddenHostList.length }} 列<template v-if="hiddenConnectedCount">（含 {{ hiddenConnectedCount }} 已接入）</template>
          </span>
          <button type="button" class="restore-btn" @click="showAllHosts">一键恢复</button>
        </template>
        <div class="column-picker">
          <button
            ref="columnBtn"
            type="button"
            class="column-btn"
            :class="{ active: columnPickerOpen, warn: hiddenConnectedCount > 0 }"
            :aria-expanded="columnPickerOpen"
            aria-haspopup="true"
            title="选择显示的宿主列（默认隐藏「通用」列）"
            @click="columnPickerOpen = !columnPickerOpen"
          >
            <AppIcon name="settings" :size="12" />列显示
            <span v-if="hiddenHostList.length" class="col-hidden-count">已隐藏 {{ hiddenHostList.length }}</span>
          </button>
          <div v-if="columnPickerOpen" ref="columnMenu" class="column-menu card" role="menu" aria-label="宿主列显示设置">
            <div class="column-menu-head">
              <span>显示宿主列（{{ visibleHosts.length }} / {{ matrix.hosts.length }}）</span>
              <button type="button" @click="showAllHosts">全部显示</button>
            </div>
            <label v-for="host in matrix.hosts" :key="host" class="column-option">
              <input
                type="checkbox"
                :checked="!hiddenHosts.includes(host)"
                :disabled="!hiddenHosts.includes(host) && visibleHosts.length <= 1"
                @change="toggleHostColumn(host)"
              />
              <span>{{ hostLabel(host) }} <code class="mono">{{ host }}</code></span>
            </label>
            <p v-if="hiddenConnectedCount" class="column-warn">
              <AppIcon name="alert" :size="12" />已隐藏的列中有 {{ hiddenConnectedCount }} 个「已接入」单元格
            </p>
            <p class="column-tip">列显隐与宿主聚焦会同步到地址栏，可直接分享当前视图。</p>
          </div>
        </div>
        <AppButton size="sm" :variant="batchMode ? 'primary' : 'secondary'" :disabled="!summary.available && !batchMode" @click="toggleBatchMode">
          <AppIcon name="check" :size="12" />{{ batchMode ? '退出批量' : '批量安装' }}
        </AppButton>
      </div>
    </div>

    <div class="matrix-help" role="note" aria-label="矩阵操作帮助与术语说明">
      <div class="help-keys">
        <AppIcon name="help" :size="12" />
        <span>悬停或点击单元格查看写入明细；聚焦后可用 <kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> 逐格导航，<kbd>Home</kbd>/<kbd>End</kbd> 跳至行首/行尾，<kbd>Esc</kbd> 关闭弹层或退出批量模式。</span>
      </div>
      <div class="help-legend">
        <span title="该插件在当前宿主没有可用接入点，或缺少对应协议能力，不会写入配置"><i class="status-dot dot-na" />不适用（na）</span>
        <span title="在宿主与插件之间做轻量命令转接的脚本，仅在会话内生效，不修改系统 PATH"><AppBadge variant="outline" tone="neutral">兼容垫片</AppBadge> 即 Shim 转接脚本，不改 PATH</span>
      </div>
    </div>

    <AppEmptyState v-if="!visibleRows.length" class="card" icon="matrix" title="该筛选下没有匹配的插件" description="切换上方筛选条件查看其他接入状态。" />

    <div v-else class="matrix-shell">
      <div
        ref="matrixScrollEl"
        class="matrix-wrap card"
        :class="{ 'batch-mode': batchMode }"
        @scroll.passive="updateScrollAffordance"
      >
        <table>
          <thead>
            <tr>
              <th v-if="batchMode" class="check-col sticky-check" aria-label="批量选择" />
              <th class="sticky-col" :class="{ 'with-check': batchMode }">插件 <span class="col-count num">{{ visibleRows.length }}</span></th>
              <th v-for="host in visibleHosts" :key="host">{{ hostLabel(host) }}<span class="mono host-id">{{ host }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rowIndex) in visibleRows" :key="row.id">
              <td v-if="batchMode" class="check-col sticky-check">
                <input
                  type="checkbox"
                  :checked="rowCheckState(row.id) === 'all'"
                  :indeterminate="rowCheckState(row.id) === 'some'"
                  :disabled="availableKeysForRow(row.id).length === 0"
                  :aria-label="`选择 ${row.name} 的所有可接入宿主`"
                  @change="toggleRow(row.id)"
                />
              </td>
              <td class="sticky-col" :class="{ 'with-check': batchMode }">
                <strong>{{ row.name }}</strong>
                <span class="mono">{{ row.id }}</span>
              </td>
              <td
                v-for="(host, colIndex) in visibleHosts"
                :key="host"
                :class="{
                  'has-popover': popover?.pluginId === row.id && popover?.host === host,
                  'batch-selected': batchMode && selectedSet.has(cellKey(row.id, host)),
                }"
              >
                <button
                  v-if="row.cells[host]"
                  class="cell"
                  :data-row="rowIndex"
                  :data-col="colIndex"
                  :class="{
                    clickable: row.cells[host].state === 'none' && !row.cells[host].na,
                    selected: batchMode && selectedSet.has(cellKey(row.id, host)),
                  }"
                  :aria-pressed="batchMode ? selectedSet.has(cellKey(row.id, host)) : undefined"
                  :aria-label="`${row.name} 在 ${hostLabel(host)}：${row.cells[host].state === 'enabled' ? '已接入' : row.cells[host].state === 'disabled' ? '已禁用' : row.cells[host].na ? '不适用' : '未接入'}`"
                  @click="openCell(row.id, host, $event)"
                  @keydown="onCellKeydown($event, rowIndex, colIndex)"
                  @mouseenter="scheduleShow($event, row.id, row.name, host, row.cells[host])"
                  @mouseleave="scheduleHide"
                  @focus="scheduleShow($event, row.id, row.name, host, row.cells[host])"
                  @blur="scheduleHide"
                >
                  <span class="cell-status" :data-dot="cellSummary(row.cells[host]).dot">
                    <i class="status-dot" />{{ cellSummary(row.cells[host]).label }}
                  </span>
                  <small v-if="cellSummary(row.cells[host]).hint" class="cell-hint" :class="{ 'warning-text': row.cells[host].autoOff }">
                    {{ cellSummary(row.cells[host]).hint }}
                  </small>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="canScrollRight" class="scroll-affordance" aria-hidden="true">
        <AppIcon name="chevron-right" :size="14" />
      </div>
    </div>

    <Transition name="pop">
      <div v-if="batchMode" class="batch-bar" role="region" aria-label="批量安装操作栏">
        <strong class="batch-count num">已选 {{ selectedCells.length }} 项</strong>
        <button type="button" class="batch-link" @click="selectAllAvailable">全选当前可接入</button>
        <button type="button" class="batch-link" :disabled="!selectedCells.length" @click="selectedCells = []">清空</button>
        <span class="batch-divider" />
        <label class="batch-field">
          目标宿主
          <select v-model="batchHost" class="select" aria-label="批量目标宿主">
            <option value="selected">按所选单元格（{{ selectedHostOptions.length }} 个宿主）</option>
            <option v-for="host in visibleHosts" :key="host" :value="host">统一安装到 {{ hostLabel(host) }}</option>
          </select>
        </label>
        <label class="batch-field">
          范围
          <select v-model="batchScope" class="select" aria-label="批量安装范围">
            <option value="user">用户级</option>
            <option value="project">项目级</option>
          </select>
        </label>
        <AppButton size="sm" variant="primary" :disabled="!effectivePairs.length" @click="openBatchDialog">
          预览并安装（{{ effectivePairs.length }}）
        </AppButton>
      </div>
    </Transition>
  </template>

  <Teleport to="body">
    <div
      v-if="popover"
      ref="popoverEl"
      class="cell-popover"
      role="tooltip"
      :style="{ left: `${popover.x}px`, top: `${popover.y}px` }"
      @mouseenter="cancelHide"
      @mouseleave="scheduleHide"
    >
      <header>
        <strong>{{ popover.pluginName }}</strong>
        <AppBadge variant="outline" :tone="popover.cell.state === 'enabled' ? 'success' : popover.cell.state === 'disabled' ? 'warning' : 'neutral'">
          {{ popover.cell.state === 'enabled' ? '已接入' : popover.cell.state === 'disabled' ? '已禁用' : popover.cell.na ? '不适用' : '可接入' }}
        </AppBadge>
      </header>
      <template v-if="popover.cell.na">
        <p class="na-reason">{{ popover.cell.naReason || '当前宿主不支持该插件的接入方式' }}</p>
        <p class="na-hint">「不适用（na）」表示该插件在此宿主没有可用接入点或缺少协议能力，不会写入任何配置。</p>
      </template>
      <template v-else>
        <dl class="meta-grid">
          <div><dt>宿主</dt><dd class="mono">{{ hostLabel(popover.host) }}（{{ popover.host }}）</dd></div>
          <div v-if="popover.cell.version"><dt>安装版本</dt><dd class="mono">v{{ popover.cell.version }}</dd></div>
          <div v-if="popover.cell.scope"><dt>安装范围</dt><dd>{{ popover.cell.scope === 'project' ? '项目级' : '用户级' }}</dd></div>
          <div v-if="popover.cell.updatedAt"><dt>更新时间</dt><dd>{{ formatDateTime(popover.cell.updatedAt) }}</dd></div>
        </dl>
        <div v-if="popover.cell.effects?.length" class="fx-section">
          <span class="fx-title">{{ popover.cell.state === 'none' ? '安装时将写入（默认选项预览）' : '已写入的安装效果' }}</span>
          <ul>
            <li v-for="(fx, index) in popover.cell.effects" :key="index">
              <AppBadge variant="outline" tone="neutral" :title="fx.type === 'shim' ? '兼容垫片（Shim）：轻量命令转接脚本，不修改系统 PATH' : undefined">{{ effectLabel(fx.type) }}</AppBadge>
              <span>{{ fx.desc }}</span>
            </li>
          </ul>
        </div>
        <p v-else class="muted">该宿主无需写入额外文件。</p>
        <p v-if="popover.cell.autoOff" class="auto-note">注意：该宿主的自动启用选项当前处于关闭状态。</p>
      </template>
      <footer>
        <template v-if="popover.cell.state === 'disabled'">
          <AppButton
            size="sm"
            variant="primary"
            :loading="enablingCell"
            :disabled="enablingCell"
            @click="enableCell(popover.pluginId, popover.host)"
          >启用</AppButton>
          <AppButton
            v-if="popover.cell.autoOff"
            size="sm"
            variant="secondary"
            :disabled="enablingCell"
            @click="openWithAutoOn(popover.pluginId, popover.host)"
          >开启自动项并重装</AppButton>
          <RouterLink custom :to="{ path: '/installed', query: { host: popover.host } }" v-slot="{ navigate }">
            <AppButton size="sm" variant="ghost" :disabled="enablingCell" @click="navigate">前往「已安装」管理</AppButton>
          </RouterLink>
        </template>
        <template v-else>
          <AppButton
            v-if="popover.cell.autoOff && !popover.cell.na"
            size="sm"
            variant="primary"
            @click="openWithAutoOn(popover.pluginId, popover.host)"
          >{{ popover.cell.state === 'none' ? '开启自动项并安装' : '开启自动项并重装' }}</AppButton>
          <RouterLink v-if="popover.cell.state !== 'none'" custom :to="{ path: '/installed', query: { host: popover.host } }" v-slot="{ navigate }">
            <AppButton size="sm" :variant="popover.cell.autoOff ? 'secondary' : 'primary'" @click="navigate">
              前往「已安装」管理
            </AppButton>
          </RouterLink>
          <AppButton v-else-if="!popover.cell.na && !popover.cell.autoOff" size="sm" variant="primary" @click="openCell(popover.pluginId, popover.host); popover = null">
            安装到 {{ hostLabel(popover.host) }}
          </AppButton>
        </template>
      </footer>
    </div>
  </Teleport>

  <InstallDialog
    v-model="installOpen"
    :plugin="installTarget"
    :hosts="overview?.hosts || []"
    :initial-host="preHost"
    :initial-options="preOptions"
    :project-dir="overview?.meta.projectDir"
    lock-host
    @installed="onInstalled"
  />
  <BatchInstallDialog
    v-model="batchOpen"
    :pairs="batchPairs"
    :hosts="overview?.hosts || []"
    :plugins="overview?.plugins || []"
    :scope="batchScope"
    :project-dir="overview?.meta.projectDir"
    @installed="onBatchInstalled"
  />
</template>

<style scoped>
.matrix-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 12px; margin-bottom: 8px; }
.toolbar-left { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.filter-options { display: inline-flex; gap: 3px; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.filter-options button { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.filter-options button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); font-weight: 600; }
.filter-count { color: var(--text-muted); font-size: 10.5px; font-weight: 500; }
.filter-options button.active .filter-count { color: var(--text-secondary); }
.host-select { height: 28px; padding: 0 8px; font-size: 11.5px; }
.host-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border: 1px solid var(--accent); border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 11px; cursor: pointer; }
.matrix-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--text-muted); font-size: 11.5px; }
.matrix-summary .warn { color: var(--warning); }
.matrix-summary .app-button { margin-left: 8px; }
.hidden-note { color: var(--text-muted); }
.restore-btn { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; }
.restore-btn:hover { text-decoration: underline; }
.matrix-help {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-bottom: 10px;
  padding: 7px 11px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.6;
}
.help-keys { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.help-keys kbd {
  display: inline-block;
  min-width: 16px;
  padding: 0 3px;
  border: 1px solid var(--border-strong);
  border-bottom-width: 2px;
  border-radius: 3px;
  background: var(--bg-surface);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
}
.help-legend { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 12px; color: var(--text-muted); font-size: 10.5px; }
.help-legend > span { display: inline-flex; align-items: center; gap: 5px; }
.dot-na { background: transparent; box-shadow: inset 0 0 0 1.5px var(--border-strong); }
.column-picker { position: relative; margin-left: 6px; }
.column-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}
.column-btn:hover, .column-btn.active { border-color: var(--border-strong); color: var(--text-primary); }
.column-btn.warn { border-color: var(--warning); color: var(--warning); }
.col-hidden-count { color: var(--text-muted); font-size: 10.5px; }
.column-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 50;
  display: grid;
  gap: 6px;
  width: 260px;
  padding: 10px 12px;
  box-shadow: var(--shadow-popover);
}
.column-menu-head { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; font-weight: 600; }
.column-menu-head button { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; }
.column-option { display: flex; align-items: center; gap: 7px; font-size: 12px; cursor: pointer; }
.column-option code { color: var(--text-muted); font-size: 10.5px; }
.column-warn { display: flex; align-items: center; gap: 4px; margin: 2px 0 0; color: var(--warning); font-size: 11px; }
.column-tip { margin: 2px 0 0; padding-top: 6px; border-top: 1px solid var(--border-default); color: var(--text-muted); font-size: 10.5px; line-height: 1.5; }
.matrix-shell { position: relative; }
.matrix-shell::after {
  content: '';
  position: absolute;
  top: 1px;
  right: 1px;
  bottom: 1px;
  width: 56px;
  border-radius: 0 var(--radius-md) var(--radius-md) 0;
  background: linear-gradient(to right, transparent, var(--bg-surface));
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-base) ease;
}
.matrix-shell:has(.scroll-affordance)::after { opacity: 1; }
.scroll-affordance {
  position: absolute;
  right: 8px;
  top: 50%;
  z-index: 5;
  display: grid;
  place-items: center;
  width: 24px;
  height: 36px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
  color: var(--text-secondary);
  box-shadow: var(--shadow-popover);
  transform: translateY(-50%);
  pointer-events: none;
}
.matrix-wrap { max-height: calc(100vh - 250px); overflow: auto; }
.matrix-wrap.batch-mode { padding-bottom: 68px; }
table { width: 100%; border-collapse: separate; border-spacing: 0; }
th {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
.host-id { display: block; margin-top: 1px; color: var(--text-muted); font-size: 10px; font-weight: 400; }
.col-count { margin-left: 4px; color: var(--text-muted); font-weight: 400; }
td { padding: 7px 12px; border-bottom: 1px solid var(--border-default); background: var(--bg-surface); vertical-align: middle; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover td { background: var(--bg-hover); }
.sticky-col {
  position: sticky;
  left: 0;
  z-index: 2;
  min-width: 180px;
  max-width: 240px;
  box-shadow: 1px 0 0 var(--border-default);
}
th.sticky-col { z-index: 4; background: var(--bg-subtle); }
td.sticky-col.with-check { left: 36px; }
th.sticky-col.with-check { left: 36px; }
.check-col { width: 36px; min-width: 36px; max-width: 36px; padding: 7px 0 7px 12px !important; }
.sticky-check { position: sticky; left: 0; z-index: 2; background: var(--bg-surface); box-shadow: 1px 0 0 var(--border-default); }
th.sticky-check { z-index: 4; background: var(--bg-subtle); }
.check-col input { width: 14px; height: 14px; margin: 0; accent-color: var(--accent); cursor: pointer; }
.check-col input:disabled { cursor: default; opacity: 0.4; }
td.batch-selected { background: var(--accent-soft); }
.cell.selected { border-color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }

.batch-bar {
  position: fixed;
  left: calc(50% + var(--sidebar-width) / 2);
  bottom: calc(var(--statusbar-height, 24px) + 16px);
  z-index: 40;
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  max-width: calc(100vw - var(--sidebar-width) - 32px);
  padding: 9px 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg-elevated, var(--bg-surface));
  box-shadow: 0 10px 32px rgb(0 0 0 / 18%), 0 0 0 1px rgb(0 0 0 / 4%);
  transform: translateX(-50%);
  font-size: 12px;
  white-space: nowrap;
  transition: left var(--dur-base) var(--ease-out), max-width var(--dur-base) var(--ease-out);
}
:global(.app-shell.collapsed) .batch-bar { left: calc(50% + var(--sidebar-collapsed) / 2); max-width: calc(100vw - var(--sidebar-collapsed) - 32px); }
:global(.app-shell.rail) .batch-bar { left: calc(50% + var(--sidebar-rail) / 2); max-width: calc(100vw - var(--sidebar-rail) - 32px); }
.batch-count { color: var(--text-primary); font-size: 12px; white-space: nowrap; }
.batch-link { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11.5px; cursor: pointer; white-space: nowrap; }
.batch-link:disabled { color: var(--text-muted); cursor: default; }
.batch-link:not(:disabled):hover { text-decoration: underline; }
.batch-divider { width: 1px; height: 18px; background: var(--border-default); }
.batch-field { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 11.5px; white-space: nowrap; }
.batch-field .select { height: 28px; font-size: 11.5px; }
td.sticky-col strong { display: block; font-size: 12.5px; }
td.sticky-col .mono { display: block; margin-top: 1px; color: var(--text-muted); font-size: 10.5px; }
.cell { display: grid; justify-items: start; gap: 2px; min-width: 92px; width: 100%; padding: 5px 7px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; text-align: left; cursor: pointer; }
.cell:hover, .has-popover .cell { border-color: var(--border-strong); background: var(--bg-surface); }
.cell.clickable:hover, .cell.clickable:focus-visible { border-color: var(--accent); background: var(--accent-soft); }
.cell:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--accent-soft); }
.cell-status { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 12px; white-space: nowrap; }
.cell-status[data-dot='on'] { color: var(--success); font-weight: 500; }
.cell-hint { max-width: 140px; overflow: hidden; color: var(--text-muted); font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.status-dot { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--border-strong); }
.cell-status[data-dot='on'] .status-dot { background: var(--success); box-shadow: 0 0 0 2px var(--success-soft); }
.cell-status[data-dot='warn'] { color: var(--warning); }
.cell-status[data-dot='warn'] .status-dot { background: var(--warning); box-shadow: 0 0 0 2px var(--warning-soft); }
.cell-status[data-dot='off'] .status-dot { background: var(--text-muted); }
.cell-status[data-dot='na'] { color: var(--text-muted); }
.cell-status[data-dot='na'] .status-dot { background: transparent; box-shadow: inset 0 0 0 1.5px var(--border-strong); }
.cell-status[data-dot='empty'] { color: var(--text-muted); }
.cell-status[data-dot='empty'] .status-dot { background: transparent; border: 1px dashed var(--border-strong); width: 6px; height: 6px; }
.muted { color: var(--text-muted); font-size: 11.5px; }
.warning-text { color: var(--warning) !important; }

.cell-popover {
  position: fixed;
  z-index: 90;
  display: grid;
  gap: 9px;
  width: 320px;
  padding: 12px 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg-elevated, var(--bg-surface));
  box-shadow: 0 10px 30px rgb(0 0 0 / 18%), 0 0 0 1px rgb(0 0 0 / 4%);
  font-size: 12px;
}
.cell-popover header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cell-popover header strong { font-size: 13px; }
.meta-grid { display: grid; grid-template-columns: 1fr; gap: 4px; margin: 0; padding: 8px 0; border-top: 1px solid var(--border-default); border-bottom: 1px solid var(--border-default); }
.meta-grid div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.meta-grid dt { color: var(--text-muted); font-size: 10.5px; }
.meta-grid dd { margin: 0; color: var(--text-primary); font-size: 11.5px; overflow-wrap: anywhere; }
.na-reason { margin: 0; color: var(--text-secondary); line-height: 1.55; }
.na-hint { margin: 0; color: var(--text-muted); font-size: 11px; line-height: 1.5; }
.fx-section { display: grid; gap: 5px; }
.fx-title { color: var(--text-muted); font-size: 11px; }
.fx-section ul { display: grid; gap: 5px; max-height: 150px; margin: 0; padding: 0; overflow: auto; list-style: none; }
.fx-section li { display: flex; align-items: flex-start; gap: 6px; line-height: 1.45; }
.fx-section li .app-badge { flex-shrink: 0; margin-top: 1px; }
.fx-section li span:last-child { color: var(--text-secondary); overflow-wrap: anywhere; }
.auto-note { margin: 0; color: var(--warning); font-size: 11px; }
.cell-popover footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.pop-link { color: var(--accent); font-size: 11.5px; font-weight: 600; }
.pop-link:hover { text-decoration: underline; }
@media (max-width: 1100px) {
  .batch-bar { flex-wrap: wrap; white-space: normal; }
}
@media (max-width: 760px) {
  .batch-bar { left: 50%; max-width: calc(100vw - 24px); }
}
@media (max-width: 720px) {
  .matrix-toolbar { align-items: flex-start; flex-direction: column; }
  .matrix-summary { justify-content: flex-start; }
}
</style>
