<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { LogRow } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppOverflowMenu, { type OverflowItem } from '@/components/base/AppOverflowMenu.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast } from '@/composables/useToast';
import { useVirtualList } from '@/composables/useVirtualList';
import { syncQueryBool, syncQueryRef } from '@/composables/useUrlQuery';
import { formatFriendlyTime, formatFullDateTime, logLevelLabel } from '@/utils/format';
import { parseLogMessage, type LogSegment } from '@/utils/logTags';
import { isTauriDesktop, openDesktopPath, revealDesktopFile } from '@/platform/desktop';
import { getTraySeenErrorTs, setTraySeenErrorTs } from '@/platform/uiState';
import LogDetailDrawer from './LogDetailDrawer.vue';

const VIRTUAL_THRESHOLD = 120;
const LOG_ROW_HEIGHT = 34;
const INITIAL_LOG_LIMIT = 1000;
const PAGE_STEP = 1000;
/** Backend `/api/dashboard/logs` clamps tail limit to 5000. */
const SERVER_LOG_LIMIT = 5000;
/** Backend `/api/logs/export` accepts up to 50000 matching entries. */
const EXPORT_LOG_LIMIT = 50000;
const POLL_LOG_LIMIT = 200;

type TimeRange = 'all' | '1h' | '24h' | '7d';
const RANGE_MS: Record<TimeRange, number> = {
  all: 0,
  '1h': 3600_000,
  '24h': 86400_000,
  '7d': 7 * 86400_000,
};

interface KeyedLogRow {
  row: LogRow;
  uid: string;
}

const rows = ref<LogRow[]>([]);
const serverTotal = ref<number | null>(null);
const serverTruncated = ref(false);
const level = ref('');
const source = ref('');
const keyword = ref('');
const range = ref<TimeRange>('24h');
const wrapLines = ref(false);
const liveTail = ref(true);
const loading = ref(true);
const polling = ref(false);
const error = ref('');
const selectedUid = ref('');
const lastSelectedRow = ref<LogRow | null>(null);
const drawerOpen = ref(false);
const exporting = ref<'' | 'jsonl' | 'csv'>('');
const stickToTop = ref(true);
const pendingNew = ref(0);
const retentionDays = ref(7);
const fetchLimit = ref(INITIAL_LOG_LIMIT);
const loadingMore = ref(false);
const knownSources = ref<Map<string, number>>(new Map());
const scrollEl = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(420);
const searchEl = ref<HTMLInputElement | null>(null);
const toast = useToast();

syncQueryRef('level', level);
syncQueryRef('src', source);
syncQueryRef('q', keyword);
syncQueryRef('range', range, { allowed: ['all', '1h', '24h', '7d'], defaultValue: '24h' });
syncQueryBool('wrap', wrapLines, false);
syncQueryBool('tail', liveTail, true);

const sources = computed(() => {
  if (knownSources.value.size) {
    return Array.from(knownSources.value.entries()).sort((a, b) => b[1] - a[1]).map(([src, count]) => ({ src, count }));
  }
  const set = new Map<string, number>();
  for (const row of rows.value) set.set(row.src, (set.get(row.src) || 0) + 1);
  return Array.from(set.entries()).sort((a, b) => b[1] - a[1]).map(([src, count]) => ({ src, count }));
});

function rememberSources(list: LogRow[]) {
  if (level.value || source.value || keyword.value.trim()) return;
  const map = new Map<string, number>();
  for (const row of list) map.set(row.src, (map.get(row.src) || 0) + 1);
  knownSources.value = map;
}

async function ensureSources() {
  if ((!level.value && !source.value && !keyword.value.trim()) || knownSources.value.size) return;
  try {
    const result = await dashboardApi.logs('', INITIAL_LOG_LIMIT);
    const map = new Map<string, number>();
    for (const row of result.logs) map.set(row.src, (map.get(row.src) || 0) + 1);
    knownSources.value = map;
  } catch { /* fallback to filtered rows */ }
}

const STANDARD_LEVELS = ['info', 'warn', 'error', 'debug'];
const levelOptions = computed(() => {
  const extra = Array.from(new Set(rows.value.map((row) => row.level).filter((lv) => lv && !STANDARD_LEVELS.includes(lv)))).sort();
  return [...STANDARD_LEVELS, ...extra];
});

const filteredRows = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const cutoff = RANGE_MS[range.value] ? Date.now() - RANGE_MS[range.value] : 0;
  return rows.value.filter((row) => {
    if (level.value && row.level !== level.value) return false;
    if (source.value && row.src !== source.value) return false;
    if (cutoff && Date.parse(row.ts) < cutoff) return false;
    if (kw && !`${row.msg} ${row.src} ${row.level}`.toLowerCase().includes(kw)) return false;
    return true;
  });
});

function rowKey(row: LogRow) {
  return `${row.ts}|${row.level}|${row.src}|${row.msg}`;
}

/** Stable per-row identity within the filtered list; disambiguates identical-millisecond duplicates. */
const keyedRows = computed<KeyedLogRow[]>(() => {
  const counts = new Map<string, number>();
  return filteredRows.value.map((row) => {
    const base = rowKey(row);
    const seen = counts.get(base) || 0;
    counts.set(base, seen + 1);
    return { row, uid: seen ? `${base}#${seen}` : base };
  });
});

const hitLoadCap = computed(() => (
  (serverTruncated.value || rows.value.length >= SERVER_LOG_LIMIT) && fetchLimit.value >= SERVER_LOG_LIMIT
));
const hitExportCap = computed(() => filteredRows.value.length >= EXPORT_LOG_LIMIT);

const selectedEntry = computed(() => keyedRows.value.find((entry) => entry.uid === selectedUid.value) || null);
const selectedRow = computed(() => selectedEntry.value?.row || null);
const selectedIndex = computed(() => (selectedEntry.value ? keyedRows.value.indexOf(selectedEntry.value) : -1));
const drawerRow = computed(() => selectedRow.value || (drawerOpen.value ? lastSelectedRow.value : null));

watch(selectedRow, (row) => { if (row) lastSelectedRow.value = row; });

const virtualEnabled = computed(() => keyedRows.value.length > VIRTUAL_THRESHOLD && !wrapLines.value);
const { virtualRows, topPadding, bottomPadding, ensureVisible } = useVirtualList<KeyedLogRow>({
  items: keyedRows,
  scrollTop,
  viewportHeight,
  rowHeight: LOG_ROW_HEIGHT,
  overscan: 12,
  enabled: virtualEnabled,
});

const segmentCache = new WeakMap<LogRow, LogSegment[]>();
function segmentsFor(row: LogRow): LogSegment[] {
  let cached = segmentCache.get(row);
  if (!cached) {
    cached = parseLogMessage(row.msg, row.src, row.extra);
    segmentCache.set(row, cached);
  }
  return cached;
}

function resetListScroll() {
  stickToTop.value = true;
  pendingNew.value = 0;
  void nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0;
    scrollTop.value = 0;
  });
}

function filterTag(value: string) {
  keyword.value = value;
  drawerOpen.value = false;
}

function markErrorsSeen(list: LogRow[]) {
  const latestError = list.filter((row) => row.level === 'error').map((row) => row.ts).sort().pop();
  if (!latestError) return;
  if (latestError > getTraySeenErrorTs()) setTraySeenErrorTs(latestError);
}

async function scrollToTop(force = false) {
  await nextTick();
  const el = scrollEl.value;
  if (!el) return;
  viewportHeight.value = el.clientHeight || viewportHeight.value;
  if (force || stickToTop.value) {
    el.scrollTop = 0;
    scrollTop.value = 0;
    stickToTop.value = true;
    pendingNew.value = 0;
  } else {
    scrollTop.value = el.scrollTop;
  }
}

async function load(options: { preserveScroll?: boolean; resetScroll?: boolean } = {}) {
  const prevTop = scrollEl.value?.scrollTop ?? 0;
  loading.value = true;
  error.value = '';
  try {
    const result = await dashboardApi.logs(level.value, fetchLimit.value, {
      src: source.value,
      q: keyword.value.trim(),
    });
    rows.value = result.logs;
    serverTotal.value = typeof result.total === 'number' ? result.total : result.logs.length;
    serverTruncated.value = Boolean(result.truncated);
    rememberSources(result.logs);
    void ensureSources();
    retentionDays.value = result.retentionDays ?? 7;
    markErrorsSeen(result.logs);
    if (!selectedUid.value && keyedRows.value.length) {
      selectedUid.value = keyedRows.value[0].uid;
    }
    if (options.preserveScroll) {
      await nextTick();
      if (stickToTop.value) {
        await scrollToTop(true);
      } else if (scrollEl.value) {
        scrollEl.value.scrollTop = prevTop;
        scrollTop.value = prevTop;
      }
    } else if (options.resetScroll) {
      if (keyedRows.value.length) selectedUid.value = keyedRows.value[0].uid;
      resetListScroll();
    } else {
      selectedUid.value = keyedRows.value.length ? keyedRows.value[0].uid : '';
      await scrollToTop(true);
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadOlder() {
  if (loadingMore.value) return;
  if (fetchLimit.value >= SERVER_LOG_LIMIT) {
    toast.warning(`已达单次加载上限（${SERVER_LOG_LIMIT} 条）`, `更早的历史日志请通过「导出」获取（最多导出 ${EXPORT_LOG_LIMIT} 条匹配日志）`);
    return;
  }
  loadingMore.value = true;
  const el = scrollEl.value;
  const prevTop = el?.scrollTop || 0;
  const nextLimit = Math.min(SERVER_LOG_LIMIT, fetchLimit.value + PAGE_STEP);
  try {
    const result = await dashboardApi.logs(level.value, nextLimit, {
      src: source.value,
      q: keyword.value.trim(),
    });
    if (result.logs.length <= rows.value.length) {
      serverTruncated.value = Boolean(result.truncated);
      toast.info('没有更早的匹配日志', '已加载当前筛选条件下的全部本地记录');
      return;
    }
    fetchLimit.value = nextLimit;
    rows.value = result.logs;
    serverTotal.value = typeof result.total === 'number' ? result.total : result.logs.length;
    serverTruncated.value = Boolean(result.truncated);
    rememberSources(result.logs);
    markErrorsSeen(result.logs);
    await nextTick();
    // Older entries append below the viewport in newest-first order; keep viewport anchored.
    if (el) {
      el.scrollTop = prevTop;
      scrollTop.value = prevTop;
    }
  } catch (err) {
    toast.error('加载更早日志失败', err instanceof Error ? err.message : '请重试');
  } finally {
    loadingMore.value = false;
  }
}

async function pollIncremental() {
  if (polling.value || document.hidden) return;
  polling.value = true;
  try {
    const result = await dashboardApi.logs(level.value, POLL_LOG_LIMIT, {
      src: source.value,
      q: keyword.value.trim(),
    });
    markErrorsSeen(result.logs);
    // Multiset dedup across ALL loaded rows (not just the last 80) so overlapping
    // poll windows never re-insert older entries.
    const existingCounts = new Map<string, number>();
    for (const row of rows.value) {
      const key = rowKey(row);
      existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
    }
    const incomingCounts = new Map<string, number>();
    const incoming: LogRow[] = [];
    // Walk oldest -> newest so identical-timestamp duplicates keep stable order.
    for (let i = result.logs.length - 1; i >= 0; i--) {
      const row = result.logs[i];
      const key = rowKey(row);
      const seen = incomingCounts.get(key) || 0;
      incomingCounts.set(key, seen + 1);
      if (seen < (existingCounts.get(key) || 0)) continue;
      incoming.push(row);
    }
    if (!incoming.length) return;
    // Prepend newest-first; guard against out-of-order writer timestamps.
    const merged = [...incoming].reverse().concat(rows.value);
    const firstTs = Date.parse(merged[0]?.ts || '');
    const lastIncomingTs = Date.parse(incoming[incoming.length - 1]?.ts || '');
    if (Number.isFinite(firstTs) && Number.isFinite(lastIncomingTs) && lastIncomingTs > firstTs) {
      merged.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
    }
    rows.value = merged.slice(0, fetchLimit.value);
    serverTotal.value = (serverTotal.value ?? rows.value.length) + incoming.length;
    if (stickToTop.value && !drawerOpen.value) {
      await scrollToTop(true);
    } else {
      pendingNew.value += incoming.length;
    }
  } catch { /* background poll stays silent; manual refresh surfaces errors */ }
  finally {
    polling.value = false;
  }
}

function onScroll() {
  const el = scrollEl.value;
  if (!el) return;
  scrollTop.value = el.scrollTop;
  viewportHeight.value = el.clientHeight || viewportHeight.value;
  const nearTop = el.scrollTop < 36;
  stickToTop.value = nearTop;
  if (nearTop) pendingNew.value = 0;
}

function toneFor(value: string) {
  return value === 'error' ? 'danger' : value === 'warn' ? 'warning' : value === 'debug' ? 'neutral' : 'info';
}

function resetFilters() {
  keyword.value = '';
  level.value = '';
  source.value = '';
  range.value = 'all';
}

const exportMenuItems = computed<OverflowItem[]>(() => [
  {
    label: hitLoadCap.value ? `导出为 CSV（最多导出 ${EXPORT_LOG_LIMIT} 条匹配日志）` : '导出为 CSV（Excel 可直接打开）',
    icon: 'download',
    disabled: !filteredRows.value.length || Boolean(exporting.value),
    run: () => { void exportLogs('csv'); },
  },
  {
    label: hitLoadCap.value ? `导出为 JSONL（最多导出 ${EXPORT_LOG_LIMIT} 条匹配日志）` : '导出为 JSONL（每行一条记录）',
    icon: 'download',
    disabled: !filteredRows.value.length || Boolean(exporting.value),
    run: () => { void exportLogs('jsonl'); },
  },
]);

function openDetail(entry: KeyedLogRow) {
  selectedUid.value = entry.uid;
  lastSelectedRow.value = entry.row;
  drawerOpen.value = true;
}

function stepSelection(delta: number) {
  const total = keyedRows.value.length;
  if (!total) return;
  const next = Math.min(total - 1, Math.max(0, (selectedIndex.value < 0 ? total - 1 : selectedIndex.value) + delta));
  selectedUid.value = keyedRows.value[next].uid;
  ensureVisible(next, scrollEl.value);
}

function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? '' : String(value);
  // Guard spreadsheet formula injection when opened in Excel/WPS.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function buildClientExport(list: LogRow[], format: 'jsonl' | 'csv') {
  return format === 'jsonl'
    ? `${list.map((row) => JSON.stringify(row)).join('\n')}\n`
    : `\uFEFF${[
      ['ts', 'level', 'src', 'msg', 'extra'].map(csvCell).join(','),
      ...list.map((row) => [row.ts, row.level, row.src, row.msg, row.extra ? JSON.stringify(row.extra) : ''].map(csvCell).join(',')),
    ].join('\r\n')}\r\n`;
}

function fallbackBlobDownload(list: LogRow[], format: 'jsonl' | 'csv') {
  if (typeof URL.createObjectURL !== 'function') throw new Error('当前环境不支持浏览器下载，且本地导出接口不可用');
  const content = buildClientExport(list, format);
  const blob = new Blob([content], { type: format === 'jsonl' ? 'application/x-ndjson;charset=utf-8' : 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aimux-logs-${stamp}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking synchronously cancels the download in WebView2 / slower browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function exportLogs(format: 'jsonl' | 'csv') {
  const list = filteredRows.value;
  if (!list.length || exporting.value) return;
  exporting.value = format;
  const mayTruncate = hitLoadCap.value || hitExportCap.value;
  try {
    const result = await dashboardApi.exportLogs({
      format,
      level: level.value,
      src: source.value,
      q: keyword.value.trim(),
      range: range.value,
      limit: EXPORT_LOG_LIMIT,
    });
    if (!result.ok || !result.filename) throw new Error(result.error || '导出失败');

    const count = result.count ?? list.length;
    const truncated = count >= EXPORT_LOG_LIMIT;
    const hint = format === 'csv' ? 'CSV 已带 UTF-8 BOM，可直接用 Excel 打开' : 'JSONL 每行一条结构化日志';
    if (isTauriDesktop() && result.file && result.dir) {
      toast.success(`已导出 ${count} 条日志`, `已保存到导出目录 · ${hint}`, {
        duration: 10_000,
        action: { label: '在资源管理器中定位', run: () => revealDesktopFile(result.file!) },
      });
    } else {
      // Real HTTP attachment download (Content-Disposition) — reliable in every browser.
      const anchor = document.createElement('a');
      anchor.href = `/api/logs/export/download?file=${encodeURIComponent(result.filename)}`;
      anchor.download = result.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      toast.success(`已导出 ${count} 条日志`, hint, result.dir ? {
        duration: 8_000,
        action: { label: '打开导出目录', run: () => openDesktopPath(result.dir!) },
      } : {});
    }
    if (truncated) {
      toast.warning('导出结果已截断', `仅包含最近 ${EXPORT_LOG_LIMIT} 条匹配日志，更早记录未写入文件`);
    } else if (mayTruncate) {
      toast.info('已导出完整匹配结果', `本次导出从本地日志库重新检索，不受页面已加载条数限制`);
    }
  } catch (err) {
    try {
      fallbackBlobDownload(list, format);
      toast.success(`已导出 ${list.length} 条日志`, '已通过浏览器本地下载导出（仅含当前已加载范围）');
    } catch {
      toast.error('日志导出失败', err instanceof Error ? err.message : '未知错误');
    }
  } finally {
    exporting.value = '';
  }
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !drawerOpen.value && keyword.value) {
    keyword.value = '';
    searchEl.value?.blur();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (drawerOpen.value) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); stepSelection(-1); }
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); stepSelection(1); }
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (event.key === 'ArrowDown') { event.preventDefault(); stepSelection(1); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); stepSelection(-1); }
  else if (event.key === 'Enter' && selectedRow.value) { event.preventDefault(); drawerOpen.value = true; }
  else if (event.key === '/') { event.preventDefault(); searchEl.value?.focus(); }
}

let timer: ReturnType<typeof setInterval> | undefined;
let keywordTimer: ReturnType<typeof setTimeout> | undefined;
let resizeObserver: ResizeObserver | undefined;
let filterReady = false;
watch([level, source, keyword], ([nextLevel, nextSource], [prevLevel, prevSource]) => {
  if (!filterReady) return;
  if (keywordTimer) {
    clearTimeout(keywordTimer);
    keywordTimer = undefined;
  }
  const run = () => {
    fetchLimit.value = INITIAL_LOG_LIMIT;
    void load({ resetScroll: true });
  };
  if (nextLevel === prevLevel && nextSource === prevSource) {
    keywordTimer = setTimeout(run, 250);
  } else {
    run();
  }
});
watch([filteredRows, wrapLines], () => {
  if (virtualEnabled.value) {
    void nextTick(() => {
      if (scrollEl.value) {
        viewportHeight.value = scrollEl.value.clientHeight || viewportHeight.value;
        scrollTop.value = scrollEl.value.scrollTop;
      }
    });
  }
});
watch(scrollEl, (el, prev) => {
  if (prev) resizeObserver?.unobserve(prev);
  if (el && typeof ResizeObserver !== 'undefined') {
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        if (scrollEl.value) viewportHeight.value = scrollEl.value.clientHeight || viewportHeight.value;
      });
    }
    resizeObserver.observe(el);
    viewportHeight.value = el.clientHeight || viewportHeight.value;
    scrollTop.value = el.scrollTop;
  }
});
watch(liveTail, (on) => {
  if (on) {
    pendingNew.value = 0;
    void pollIncremental().then(() => scrollToTop(true));
  }
});
watch(range, () => {
  if (filterReady) resetListScroll();
});

usePageRefresh(() => { void load({ preserveScroll: true }); });

onMounted(async () => {
  await load();
  filterReady = true;
  timer = setInterval(() => { if (liveTail.value) void pollIncremental(); }, 5000);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  if (keywordTimer) clearTimeout(keywordTimer);
  resizeObserver?.disconnect();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <PageHeader :title="`运行日志（保留 ${retentionDays} 天）`" description="查看插件与宿主 Hook 的本地运行记录，支持实时更新、筛选导出与键盘导航。" />

  <AppAlert v-if="error" tone="danger" title="日志加载失败" :description="error" />

  <section class="log-toolbar card" aria-label="日志筛选">
    <div class="server-filters" role="group" aria-label="服务端筛选（重新检索本地日志库）">
      <span class="filter-kind" title="级别、来源与关键词由服务端检索本地日志库（最多扫描最近 20000 条原始记录）">服务端筛选</span>
      <select v-model="level" class="select" aria-label="日志级别" title="按级别检索本地日志库">
        <option value="">全部级别</option>
        <option v-for="lv in levelOptions" :key="lv" :value="lv">{{ logLevelLabel(lv) }}</option>
      </select>
      <select v-model="source" class="select source-select" aria-label="日志来源" title="按来源检索本地日志库">
        <option value="">全部来源</option>
        <option v-for="item in sources" :key="item.src" :value="item.src">{{ item.src }}（{{ item.count }}）</option>
      </select>
      <div class="search-box">
        <AppIcon name="search" :size="14" />
        <input ref="searchEl" v-model="keyword" type="search" placeholder="搜索内容 / 来源…（/ 聚焦，Esc 清空）" aria-label="搜索日志" />
        <button v-if="keyword" type="button" class="clear-btn" aria-label="清空搜索" @click="keyword = ''"><AppIcon name="x" :size="12" /></button>
      </div>
    </div>
    <div class="loaded-filters" role="group" :aria-label="`当前已加载范围筛选（仅筛选已加载的 ${rows.length} 条）`">
      <span class="filter-kind local-kind" title="时间范围仅在当前已加载的日志中即时筛选，不重新请求服务端">已加载范围</span>
      <select v-model="range" class="select" aria-label="时间范围" title="时间范围仅在当前已加载的日志中即时筛选，不重新请求服务端">
        <option value="1h">最近 1 小时</option>
        <option value="24h">最近 24 小时</option>
        <option value="7d">最近 7 天</option>
        <option value="all">全部时间</option>
      </select>
    </div>
    <div class="toolbar-spacer" />
    <div class="toolbar-actions">
      <button
        type="button"
        class="icon-toggle refresh-btn"
        :disabled="loading"
        title="刷新日志（R，保持当前滚动位置）"
        aria-label="刷新日志"
        @click="load({ preserveScroll: true })"
      >
        <AppIcon name="refresh" :size="14" :class="{ spin: loading }" />
      </button>
      <AppOverflowMenu
        text="导出"
        icon="download"
        label="导出当前筛选结果"
        :loading="Boolean(exporting)"
        :disabled="!filteredRows.length"
        :items="exportMenuItems"
      />
      <div class="view-toggles" role="group" aria-label="视图选项">
        <button type="button" class="icon-toggle" :class="{ active: wrapLines }" :aria-pressed="wrapLines" title="自动换行（关闭则单行省略）" aria-label="自动换行" @click="wrapLines = !wrapLines">
          <AppIcon name="wrap" :size="14" />
        </button>
        <button type="button" class="icon-toggle tail-toggle" :class="{ active: liveTail }" :aria-pressed="liveTail" :title="liveTail ? '实时更新中（每 5 秒拉取），点击暂停' : '已暂停实时更新，点击恢复'" :aria-label="liveTail ? '暂停实时更新' : '恢复实时更新'" @click="liveTail = !liveTail">
          <AppIcon :name="liveTail ? 'pause' : 'play'" :size="12" />
          <span>{{ liveTail ? '实时' : '暂停' }}</span>
        </button>
      </div>
    </div>
  </section>

  <AppSkeleton v-if="loading && !rows.length" variant="table" :count="8" />
  <AppEmptyState
    v-else-if="!filteredRows.length"
    class="card"
    icon="logs"
    title="当前筛选条件下没有日志"
    :description="range !== 'all' && !keyword && !level && !source
      ? `最近${range === '1h' ? ' 1 小时' : range === '24h' ? ' 24 小时' : ' 7 天'}内没有日志记录；插件被宿主触发时才会写入本地日志。`
      : '没有匹配当前筛选条件的日志，可清空筛选或扩大时间范围。'"
  >
    <div class="empty-actions">
      <AppButton v-if="range !== 'all'" size="sm" variant="primary" @click="range = 'all'">查看全部时间</AppButton>
      <AppButton v-if="keyword || level || source || range !== '24h'" size="sm" @click="resetFilters">重置筛选条件</AppButton>
    </div>
  </AppEmptyState>

  <div v-else class="log-shell card">
    <div class="log-meta-bar">
      <span class="meta-summary">
        <span class="num">显示 {{ filteredRows.length }} 条 · 已加载 {{ rows.length }}<template v-if="serverTotal !== null"> / 共 {{ serverTotal }} 条匹配</template></span>
        <span v-if="range !== 'all'" class="loaded-scope-hint" title="时间范围仅在当前已加载的日志中即时筛选，不重新请求服务端">
          仅筛选已加载的 {{ rows.length }} 条
        </span>
        <span v-if="hitLoadCap" class="cap-warn" :title="`页面单次最多加载 ${SERVER_LOG_LIMIT} 条；导出最多支持 ${EXPORT_LOG_LIMIT} 条匹配日志`">
          已达加载上限（{{ SERVER_LOG_LIMIT }} 条），更早记录可通过导出获取
        </span>
      </span>
      <div class="meta-right">
        <button v-if="rows.length >= fetchLimit && !hitLoadCap" type="button" class="older-btn" :disabled="loadingMore" @click="loadOlder">
          <AppIcon name="refresh" :size="11" :class="{ spin: loadingMore }" />{{ loadingMore ? '加载中…' : '加载更早的日志' }}
        </button>
        <span class="hint">↑ / ↓ 选择 · Enter 详情 · R 刷新（保持滚动）</span>
      </div>
    </div>
    <div ref="scrollEl" class="log-table-wrap" tabindex="0" aria-label="日志列表" @scroll.passive="onScroll">
      <table class="log-table" :class="{ wrap: wrapLines, virtualized: virtualEnabled }">
        <thead>
          <tr>
            <th style="width: 148px">时间</th>
            <th style="width: 72px">级别</th>
            <th style="width: 144px">来源</th>
            <th>内容</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="virtualEnabled && topPadding > 0" class="virtual-spacer" :style="{ height: `${topPadding}px` }" aria-hidden="true">
            <td colspan="4" />
          </tr>
          <tr
            v-for="entry in virtualRows"
            :key="entry.item.uid"
            class="log-row"
            :data-log-index="entry.index"
            :data-log-uid="entry.item.uid"
            :class="{ selected: entry.item.row === selectedRow, 'is-error': entry.item.row.level === 'error' }"
            @click="openDetail(entry.item)"
          >
            <td class="mono muted whitespace-nowrap" :title="formatFullDateTime(entry.item.row.ts)">{{ formatFriendlyTime(entry.item.row.ts) }}</td>
            <td><AppBadge variant="outline" :tone="toneFor(entry.item.row.level)">{{ logLevelLabel(entry.item.row.level) }}</AppBadge></td>
            <td class="mono src-cell" :title="`点击筛选来源 ${entry.item.row.src}`" @click.stop="source = entry.item.row.src">{{ entry.item.row.src }}</td>
            <td class="message">
              <template v-for="(seg, segIndex) in segmentsFor(entry.item.row)" :key="segIndex">
                <button
                  v-if="seg.type !== 'text'"
                  type="button"
                  class="inline-tag"
                  :class="seg.type"
                  :title="seg.type === 'plugin' ? `点击筛选插件 ${seg.text}` : `点击筛选宿主 ${seg.text}`"
                  @click.stop="filterTag(seg.text)"
                >{{ seg.text }}</button>
                <template v-else>{{ seg.text }}</template>
              </template>
            </td>
          </tr>
          <tr v-if="virtualEnabled && bottomPadding > 0" class="virtual-spacer" :style="{ height: `${bottomPadding}px` }" aria-hidden="true">
            <td colspan="4" />
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="pendingNew > 0" type="button" class="new-logs-pill" @click="scrollToTop(true)">
      <AppIcon name="arrow-down" :size="13" />{{ pendingNew }} 条新日志
    </button>
  </div>

  <LogDetailDrawer
    v-model="drawerOpen"
    :row="drawerRow"
    :index="selectedIndex"
    :total="filteredRows.length"
    :retention-days="retentionDays"
    @prev="stepSelection(-1)"
    @next="stepSelection(1)"
    @filter-source="source = $event; drawerOpen = false"
    @filter-level="level = $event; drawerOpen = false"
    @filter-tag="filterTag"
  />
</template>

<style scoped>
.log-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; padding: 8px 12px; margin-bottom: 12px; }
.server-filters { display: flex; flex: 1 1 460px; align-items: center; flex-wrap: nowrap; gap: 8px; min-width: 0; padding-right: 12px; border-right: 1px solid var(--border-default); }
.server-filters > .select { flex-shrink: 0; height: var(--control-h, 30px); }
.source-select { max-width: 172px; }
.filter-kind { flex-shrink: 0; padding: 1px 5px; border-radius: var(--radius-xs); background: var(--info-soft); color: var(--info); font-size: 10px; font-weight: 600; white-space: nowrap; }
.local-kind { background: var(--bg-subtle); color: var(--text-secondary); box-shadow: inset 0 0 0 1px var(--border-default); }
.loaded-filters { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; }
.loaded-filters .select { height: var(--control-h, 30px); }
.search-box { display: flex; flex: 1 1 160px; align-items: center; gap: 6px; min-width: 140px; max-width: 260px; height: var(--control-h, 30px); padding: 0 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.search-box input { width: 100%; min-width: 0; height: 100%; padding: 0; border: 0; background: transparent; outline: none; font-size: 12px; appearance: none; }
.search-box input::-webkit-search-cancel-button { display: none; }
.clear-btn { display: grid; flex-shrink: 0; place-items: center; padding: 2px; border: 0; border-radius: 50%; background: var(--bg-subtle); color: var(--text-muted); cursor: pointer; }
.toolbar-spacer { flex: 1 0 0; }
.toolbar-actions { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; margin-left: auto; }
.view-toggles { display: inline-flex; align-items: center; gap: 2px; height: var(--control-h, 30px); padding: 2px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.icon-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 26px; height: 24px; padding: 0 5px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); font-size: 11px; cursor: pointer; }
.refresh-btn { width: var(--control-h, 30px); height: var(--control-h, 30px); border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.view-toggles .icon-toggle { height: 100%; }
.icon-toggle:hover:not(:disabled) { color: var(--text-primary); background: var(--bg-hover); }
.icon-toggle:disabled { opacity: 0.5; cursor: wait; }
.icon-toggle.active { background: var(--bg-surface); color: var(--accent); box-shadow: 0 1px 2px rgb(0 0 0 / 12%); }
.tail-toggle { padding: 0 7px; }
.empty-actions { display: flex; align-items: center; gap: 8px; }
.spin { animation: logs-spin 0.8s linear infinite; }
@keyframes logs-spin { to { transform: rotate(360deg); } }

.log-shell { position: relative; overflow: hidden; }
.log-meta-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 2px 12px; padding: 7px 14px; border-bottom: 1px solid var(--border-default); background: var(--bg-subtle); color: var(--text-muted); font-size: 11px; }
.meta-summary { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.loaded-scope-hint { padding: 1px 6px; border-radius: var(--radius-xs); background: var(--bg-surface); box-shadow: inset 0 0 0 1px var(--border-default); color: var(--text-secondary); font-size: 10.5px; }
.meta-right { display: inline-flex; align-items: center; gap: 10px; }
.older-btn { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; }
.older-btn:hover:not(:disabled) { text-decoration: underline; }
.older-btn:disabled { opacity: 0.6; cursor: wait; }
.log-meta-bar .hint { opacity: 0.85; }
.log-table-wrap { max-height: calc(100vh - 265px); min-height: 260px; overflow: auto; outline: none; }
.log-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.log-table th { position: sticky; top: 0; z-index: 1; padding: 8px 12px; border-bottom: 1px solid var(--border-default); background: var(--bg-surface); color: var(--text-secondary); font-size: 11.5px; font-weight: 600; text-align: left; }
.log-table td { padding: calc(var(--row-py, 10px) - 2px) 12px; border-bottom: 1px solid var(--border-default); vertical-align: top; font-size: 12px; }
.log-table tbody tr:last-child td { border-bottom: 0; }
.log-row { cursor: pointer; }
.log-row:hover td { background: var(--bg-hover); }
.log-row.selected td { background: var(--accent-soft); }
.log-row.is-error.selected td { background: var(--danger-soft); }
.whitespace-nowrap { white-space: nowrap; }
.muted { color: var(--text-muted); font-size: 11px; }
.src-cell { color: var(--text-secondary); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.src-cell:hover { color: var(--accent); text-decoration: underline; }
.message { color: var(--text-primary); line-height: 1.5; overflow-wrap: anywhere; }
.log-table:not(.wrap) .message { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.log-table.virtualized .log-row td { height: 34px; padding-top: 0; padding-bottom: 0; vertical-align: middle; }
.virtual-spacer td { padding: 0; border: 0; }
.inline-tag {
  display: inline;
  padding: 0 3px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  font: inherit;
  color: var(--accent);
  cursor: pointer;
}
.inline-tag:hover { background: var(--accent-soft); text-decoration: underline; }
.inline-tag.host { color: var(--text-secondary); box-shadow: inset 0 0 0 1px var(--border-default); }
.inline-tag.host:hover { color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }

.new-logs-pill {
  position: absolute;
  top: 48px;
  right: 18px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-size: 11.5px;
  font-weight: 600;
  box-shadow: 0 4px 14px rgb(0 0 0 / 22%);
  cursor: pointer;
}

@media (max-width: 1180px) {
  .server-filters { flex-basis: 100%; padding-right: 0; border-right: 0; }
  .search-box { max-width: none; }
  .log-meta-bar .hint { display: none; }
}

@media (max-width: 720px) {
  .server-filters { flex-wrap: wrap; }
  .search-box { flex-basis: 100%; min-width: 0; }
  .loaded-filters { flex: 1 1 auto; }
}
</style>
