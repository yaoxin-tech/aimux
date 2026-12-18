<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { JournalEvent, JournalResponse, Tone } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { syncQueryRef } from '@/composables/useUrlQuery';
import { formatDateTime, formatFullDateTime } from '@/utils/format';
import InfoTooltip from './InfoTooltip.vue';

const EVENT_TYPES = [
  { id: '', label: '全部事件' },
  { id: 'session', label: '会话' },
  { id: 'switch', label: '模型切换' },
  { id: 'polish', label: '提示词澄清' },
  { id: 'gate', label: '权限判定' },
  { id: 'flow', label: '流程' },
];

const EVENT_ICONS: Record<string, string> = {
  session: 'message',
  switch: 'acp',
  polish: 'skills',
  gate: 'shield',
  flow: 'acp',
};

const PERIODS = ['today', 'week', 'month', 'all'] as const;
const EVENT_TYPE_IDS = EVENT_TYPES.map((item) => item.id);

const TYPE_PLUGIN_MAP: Record<string, string> = {
  session: 'session-log',
  switch: 'model-switch',
  polish: 'prompt-polish',
  gate: 'permission-gate',
  flow: 'flow-runner',
};

const TYPE_KPI_MAP: Record<string, string[]> = {
  session: ['sessions', 'minutes'],
  switch: ['tokens'],
  polish: ['gate'],
  gate: ['gate'],
  flow: [],
};

const data = ref<JournalResponse | null>(null);
const period = ref('today');
const project = ref('');
const eventType = ref('');
const loading = ref(true);
const error = ref('');
const dayLimit = ref(5);
const expandedEvents = ref<Set<string>>(new Set());
const DAY_STEP = 5;

syncQueryRef('period', period, { allowed: PERIODS, defaultValue: 'today' });
syncQueryRef('project', project);
syncQueryRef('type', eventType, { allowed: EVENT_TYPE_IDS, defaultValue: '' });

const hasActiveFilters = computed(() => period.value !== 'today' || Boolean(project.value) || Boolean(eventType.value));
const isDefaultToday = computed(() => period.value === 'today' && !project.value && !eventType.value);

watch([period, project], () => {
  dayLimit.value = DAY_STEP;
  expandedEvents.value = new Set();
  void load();
});
watch(eventType, () => {
  dayLimit.value = DAY_STEP;
  expandedEvents.value = new Set();
});
usePageRefresh(load);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await dashboardApi.journal(period.value, project.value);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function resetFilters() {
  period.value = 'today';
  project.value = '';
  eventType.value = '';
}

const filteredDays = computed(() => {
  const days = data.value?.days || [];
  if (!eventType.value) return days;
  return days
    .map((group) => ({ ...group, events: group.events.filter((event) => event.type === eventType.value) }))
    .filter((group) => group.events.length > 0);
});

const typeCounts = computed(() => {
  const counts: Record<string, number> = { '': 0 };
  for (const group of data.value?.days || []) {
    counts[''] += group.events.length;
    for (const event of group.events) counts[event.type] = (counts[event.type] || 0) + 1;
  }
  return counts;
});

const visibleDays = computed(() => filteredDays.value.slice(0, dayLimit.value));
const hiddenDays = computed(() => Math.max(0, filteredDays.value.length - visibleDays.value.length));
const hiddenEvents = computed(() => filteredDays.value.slice(dayLimit.value).reduce((sum, group) => sum + group.events.length, 0));
const visibleCount = computed(() => filteredDays.value.reduce((sum, group) => sum + group.events.length, 0));

function kpiFocusClass(key: string) {
  if (!eventType.value) return '';
  return (TYPE_KPI_MAP[eventType.value] || []).includes(key) ? 'kpi-focus' : 'kpi-muted';
}

function eventKey(day: string, event: JournalEvent, index: number) {
  return `${day}:${event.ts}:${event.type}:${index}`;
}

function toggleEvent(key: string) {
  const next = new Set(expandedEvents.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedEvents.value = next;
}

function pluginPageOf(type: string): string | null {
  const id = TYPE_PLUGIN_MAP[type];
  return id ? `/plugin/${id}` : null;
}

function relatedLogsQuery(event: JournalEvent) {
  return { path: '/logs', query: { range: 'all', q: event.host || event.label } };
}

function toneOf(tone: string): Tone {
  return tone === 'ok' ? 'success' : tone === 'err' ? 'danger' : tone === 'warn' ? 'warning' : tone === 'acc' ? 'info' : 'neutral';
}

function typeLabel(type: string) {
  return EVENT_TYPES.find((item) => item.id === type)?.label || type;
}

function formatClockTime(ts: string): string {
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return String(ts || '').slice(11, 19) || '--:--:--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`;
}

function dayLabel(day: string) {
  const parsed = new Date(`${day}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return { date: day, week: '' };
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][parsed.getDay()];
  return { date: day, week };
}

onMounted(load);
</script>

<template>
  <PageHeader title="工作日志" description="按项目聚合会话、模型切换、澄清、权限与流程事件。" />

  <AppAlert v-if="error" tone="danger" title="工作日志加载失败" :description="error" />
  <div v-if="loading && !data" class="journal-skeleton">
    <AppSkeleton variant="rows" :count="1" />
    <AppSkeleton variant="kpi" />
    <AppSkeleton variant="timeline" :count="4" />
  </div>

  <template v-else-if="data">
    <section class="card filter-card" aria-label="工作日志筛选">
      <div class="filter-main">
        <div class="period-group" role="group" aria-label="统计周期">
          <button
            v-for="opt in ([
              { id: 'today', label: '今天' },
              { id: 'week', label: '本周' },
              { id: 'month', label: '本月' },
              { id: 'all', label: '全部' },
            ] as const)"
            :key="opt.id"
            type="button"
            :class="{ active: period === opt.id }"
            @click="period = opt.id"
          >{{ opt.label }}</button>
        </div>
        <select v-model="project" class="select project-select" aria-label="项目筛选">
          <option value="">全部项目</option>
          <option v-for="item in data.projects" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
        <div class="filter-spacer" />
        <span class="filter-count num">{{ eventType ? `筛选出 ${visibleCount} 条` : `共 ${visibleCount} 条` }}</span>
        <button type="button" class="icon-btn" :disabled="loading" title="刷新工作日志" aria-label="刷新工作日志" @click="load">
          <AppIcon name="refresh" :size="14" :class="{ spin: loading }" />
        </button>
      </div>
      <div class="type-row" role="group" aria-label="事件类型筛选">
        <button
          v-for="item in EVENT_TYPES"
          :key="item.id"
          type="button"
          class="type-pill"
          :class="{ active: eventType === item.id }"
          @click="eventType = item.id"
        >
          {{ item.label }}<span class="pill-count num">{{ typeCounts[item.id] || 0 }}</span>
        </button>
      </div>
    </section>

    <div class="kpi-scope-bar">
      <span class="kpi-scope-note">
        <AppIcon name="activity" :size="12" />
        KPI 统计口径：当前周期与项目全部事件
        <template v-if="eventType"> · 时间线已按「{{ typeLabel(eventType) }}」过滤（{{ visibleCount }} 条），KPI 不随事件类型变化</template>
      </span>
      <button v-if="eventType" type="button" class="scope-clear" @click="eventType = ''">查看全部类型</button>
    </div>

    <section class="kpi-grid">
      <article class="card kpi" :class="kpiFocusClass('sessions')">
        <div class="kpi-top">
          <span class="kpi-label">会话</span>
          <span class="kpi-icon"><AppIcon name="message" :size="14" /></span>
        </div>
        <div class="kpi-value num">{{ data.kpis.sessions }}</div>
        <p :class="{ 'live-text': data.kpis.activeNow > 0 }">
          <span v-if="data.kpis.activeNow" class="live-dot" />{{ data.kpis.activeNow ? `${data.kpis.activeNow} 个进行中` : '当前无进行中会话' }}
        </p>
      </article>

      <article class="card kpi" :class="kpiFocusClass('minutes')">
        <div class="kpi-top">
          <span class="kpi-label kpi-label-with-tip">
            会话时长
            <InfoTooltip label="查看会话时长统计口径">
              仅统计 session-log 中开始与结束已成对的会话时段；进行中的会话不计入时长。
            </InfoTooltip>
          </span>
          <span class="kpi-icon"><AppIcon name="clock" :size="14" /></span>
        </div>
        <div class="kpi-value num">
          <template v-if="data.kpis.minutes >= 60">{{ Math.floor(data.kpis.minutes / 60) }}<small>小时</small>{{ data.kpis.minutes % 60 }}<small>分</small></template>
          <template v-else>{{ data.kpis.minutes }}<small>分钟</small></template>
        </div>
        <p>仅统计已配对时段</p>
      </article>

      <article class="card kpi" :class="kpiFocusClass('tokens')">
        <div class="kpi-top">
          <span class="kpi-label kpi-label-with-tip">
            节省 Token
            <InfoTooltip label="查看 Token 与成本估算口径">
              <strong>汇总范围：</strong>token-saver 与 model-switch 本地记录中未跳过的节省量（逐条压缩记录过密，不进入下方时间线）。<br />
              <strong>估算口径：</strong>~ 表示按字符数与内容类型推算的近似 Token 数，用于横向对比压缩收益，不等同于模型 API 实际计费 Token 或账单金额。
            </InfoTooltip>
          </span>
          <span class="kpi-icon"><AppIcon name="zap" :size="14" /></span>
        </div>
        <div class="kpi-value num">~{{ data.kpis.savedTokens.toLocaleString() }}</div>
        <p>
          <span>~ 为本地估算近似值</span>
          <RouterLink v-if="data.kpis.savedTokens > 0" to="/plugin/token-saver" class="kpi-link">查看明细</RouterLink>
        </p>
      </article>

      <article class="card kpi" :class="kpiFocusClass('gate')">
        <div class="kpi-top">
          <span class="kpi-label">澄清 / 权限判定</span>
          <span class="kpi-icon"><AppIcon name="shield" :size="14" /></span>
        </div>
        <div class="kpi-value num">
          {{ data.kpis.polishInjected }}<small>/</small>{{ data.kpis.gate.allow + data.kpis.gate.reject + data.kpis.gate.ask }}
        </div>
        <p>注入 / 放行 {{ data.kpis.gate.allow }} · 拒绝 {{ data.kpis.gate.reject }} · 转人工 {{ data.kpis.gate.ask }}</p>
      </article>
    </section>

    <AppEmptyState
      v-if="!filteredDays.length"
      class="card"
      icon="journal"
      :title="data.days.length ? '该类型下暂无事件' : isDefaultToday ? '今天还没有工作日志' : '该周期没有工作日志'"
      :description="data.days.length
        ? '当前事件类型下没有记录，可切换类型或清空筛选。'
        : isDefaultToday
          ? '宿主产生会话或插件事件后会自动汇聚到这里，无需手写。可查看本周或全部历史记录。'
          : '该周期内暂无会话或插件事件记录，可切换统计周期查看。'"
    >
      <AppButton v-if="period === 'today'" size="sm" variant="primary" @click="period = 'week'">查看本周</AppButton>
      <AppButton v-if="period === 'today'" size="sm" @click="period = 'all'">查看全部</AppButton>
      <AppButton v-if="hasActiveFilters && !isDefaultToday" size="sm" @click="resetFilters">清空筛选条件</AppButton>
    </AppEmptyState>
    <section v-else class="timeline">
      <article v-for="group in visibleDays" :key="group.day" class="card day-group">
        <header class="day-header">
          <h2 class="num">{{ dayLabel(group.day).date }} <span>{{ dayLabel(group.day).week }}</span></h2>
          <span class="day-count num">{{ group.events.length }} 条</span>
        </header>
        <div class="event-list">
          <div v-for="(event, index) in group.events" :key="eventKey(group.day, event, index)" class="event-row" :data-tone="event.tone">
            <time class="mono" :title="formatDateTime(event.ts)">{{ formatClockTime(event.ts) }}</time>
            <div class="event-rail"><span class="event-node"><AppIcon :name="EVENT_ICONS[event.type] || 'activity'" :size="12" /></span></div>
            <div class="event-copy">
              <button
                type="button"
                class="event-summary"
                :aria-expanded="expandedEvents.has(eventKey(group.day, event, index))"
                @click="toggleEvent(eventKey(group.day, event, index))"
              >
                <div class="event-title-line">
                  <strong>{{ event.title }}</strong>
                  <AppBadge :tone="toneOf(event.tone)">{{ typeLabel(event.type) }}</AppBadge>
                  <AppIcon
                    name="chevron-down"
                    :size="13"
                    class="event-chevron"
                    :class="{ rotated: expandedEvents.has(eventKey(group.day, event, index)) }"
                  />
                </div>
                <p v-if="event.detail">{{ event.detail }}</p>
                <div class="event-meta">
                  <span class="meta-project"><AppIcon name="folder" :size="11" />{{ event.label }}</span>
                  <span v-if="event.host" class="meta-host mono">{{ event.host }}</span>
                  <span class="meta-expand-hint">{{ expandedEvents.has(eventKey(group.day, event, index)) ? '收起上下文' : '展开上下文' }}</span>
                </div>
              </button>
              <div v-if="expandedEvents.has(eventKey(group.day, event, index))" class="event-context">
                <dl class="context-grid">
                  <div><dt>完整时间</dt><dd class="mono">{{ formatFullDateTime(event.ts) }}</dd></div>
                  <div><dt>原始时间戳</dt><dd class="mono">{{ event.ts }}</dd></div>
                  <div><dt>所属项目</dt><dd>{{ event.label }}<code v-if="event.project" class="mono context-path">{{ event.project }}</code></dd></div>
                  <div><dt>触发宿主</dt><dd class="mono">{{ event.host || '未标注' }}</dd></div>
                  <div><dt>事件类型</dt><dd>{{ typeLabel(event.type) }}</dd></div>
                  <div><dt>事件详情</dt><dd>{{ event.detail || '该事件无附加详情' }}</dd></div>
                </dl>
                <div class="context-actions">
                  <RouterLink v-if="pluginPageOf(event.type)" :to="pluginPageOf(event.type)!" class="context-link">
                    查看{{ typeLabel(event.type) }}看板<AppIcon name="arrowRight" :size="11" />
                  </RouterLink>
                  <RouterLink :to="relatedLogsQuery(event)" class="context-link">
                    查看相关运行日志<AppIcon name="arrowRight" :size="11" />
                  </RouterLink>
                </div>
              </div>
            </div>
          </div>
        </div>
      </article>
      <div v-if="hiddenDays > 0" class="load-more">
        <AppButton size="sm" @click="dayLimit += DAY_STEP">
          加载更多（还有 {{ hiddenDays }} 天 · {{ hiddenEvents }} 条）
        </AppButton>
      </div>
    </section>
  </template>
</template>

<style scoped>
.filter-card { display: grid; gap: 9px; margin-bottom: 14px; padding: 10px 12px; }
.filter-main { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.period-group { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.period-group button { height: 24px; padding: 0 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.period-group button:hover { color: var(--text-primary); }
.period-group button.active { background: var(--bg-surface); color: var(--accent); font-weight: 600; box-shadow: 0 1px 3px rgb(0 0 0 / 10%); }
.project-select { max-width: 220px; height: 28px; font-size: 12px; }
.filter-spacer { flex: 1; }
.filter-count { color: var(--text-muted); font-size: 11px; white-space: nowrap; }
.icon-btn { display: grid; place-items: center; width: 28px; height: 28px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-secondary); cursor: pointer; }
.icon-btn:hover:not(:disabled) { border-color: var(--border-strong); color: var(--text-primary); }
.icon-btn:disabled { opacity: 0.6; cursor: wait; }
.type-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding-top: 8px; border-top: 1px solid var(--border-default); }
.type-pill { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.type-pill:hover { background: var(--bg-hover); color: var(--text-primary); }
.type-pill.active { border-color: color-mix(in srgb, var(--accent) 35%, transparent); background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.pill-count { padding: 0 5px; border-radius: 999px; background: color-mix(in srgb, var(--text-muted) 12%, transparent); color: var(--text-muted); font-size: 10px; line-height: 15px; }
.type-pill.active .pill-count { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
.spin { animation: journal-spin 0.8s linear infinite; }
@keyframes journal-spin { to { transform: rotate(360deg); } }

.journal-skeleton { display: grid; gap: 14px; }

.kpi-scope-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: -2px 0 8px; color: var(--text-muted); font-size: 11px; }
.kpi-scope-note { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.scope-clear { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; white-space: nowrap; }
.scope-clear:hover { text-decoration: underline; }

.kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.kpi { padding: 13px 14px 12px; transition: border-color var(--dur-fast) ease, opacity var(--dur-fast) ease; }
.kpi-focus { border-color: color-mix(in srgb, var(--accent) 45%, var(--border-default)); box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent); }
.kpi-muted { opacity: 0.72; }
.kpi-label-with-tip { display: inline-flex; align-items: center; gap: 3px; }
.kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.kpi-label { color: var(--text-secondary); font-size: 12px; font-weight: 500; }
.kpi-icon {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-muted);
}
.kpi-value { margin-top: 8px; font-size: 24px; font-weight: 650; line-height: 1.2; letter-spacing: -0.02em; }
.kpi-value small { margin: 0 3px 0 2px; color: var(--text-muted); font-size: 12px; font-weight: 500; letter-spacing: 0; }
.kpi p { display: flex; align-items: center; gap: 5px; margin: 6px 0 0; color: var(--text-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi p.live-text { color: var(--success); }
.kpi-link { margin-left: auto; color: var(--accent); font-size: 11px; }
.kpi-link:hover { text-decoration: underline; }
.live-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }

.timeline { display: grid; gap: 12px; }
.day-group { overflow: hidden; }
.day-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  background: color-mix(in srgb, var(--bg-subtle) 55%, transparent);
  border-bottom: 1px solid var(--border-default);
}
.day-header h2 { margin: 0; font-size: 12.5px; font-weight: 600; }
.day-header h2 span { margin-left: 6px; color: var(--text-muted); font-size: 11px; font-weight: 400; }
.day-count { color: var(--text-muted); font-size: 11px; }

.event-list { padding: 4px 16px 6px; }
.event-row {
  position: relative;
  display: grid;
  grid-template-columns: 62px 22px minmax(0, 1fr);
  align-items: start;
  gap: 10px;
  padding: 11px 0;
}
.event-row + .event-row { border-top: 1px solid var(--border-default); }
.event-row time { padding-top: 2px; color: var(--text-muted); font-size: 11px; }
.event-rail { position: relative; display: flex; justify-content: center; padding-top: 1px; }
.event-rail::before {
  content: '';
  position: absolute;
  top: 22px;
  bottom: -16px;
  width: 1px;
  background: var(--border-default);
}
.event-row:last-child .event-rail::before { display: none; }
.event-node {
  z-index: 1;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-secondary);
}
.event-row[data-tone="ok"] .event-node { background: var(--success-soft); color: var(--success); border-color: transparent; }
.event-row[data-tone="warn"] .event-node { background: var(--warning-soft); color: var(--warning); border-color: transparent; }
.event-row[data-tone="err"] .event-node { background: var(--danger-soft); color: var(--danger); border-color: transparent; }
.event-row[data-tone="acc"] .event-node { background: var(--info-soft); color: var(--info); border-color: transparent; }

.event-copy { min-width: 0; padding-bottom: 1px; }
.event-summary { display: block; width: 100%; padding: 0; border: 0; border-radius: var(--radius-xs); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.event-summary:hover .event-title-line strong { color: var(--accent); }
.event-summary:focus-visible { outline: 2px solid var(--accent-soft); outline-offset: 3px; }
.event-title-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.event-title-line strong { font-size: 12.5px; font-weight: 600; }
.event-summary > p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.event-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 5px; }
.meta-project { display: inline-flex; align-items: center; gap: 4px; color: var(--text-muted); font-size: 11px; }
.meta-host {
  padding: 0 5px;
  border-radius: var(--radius-xs);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 16px;
}
.event-chevron { margin-left: auto; color: var(--text-muted); transition: transform var(--dur-fast) ease; }
.event-chevron.rotated { transform: rotate(180deg); }
.meta-expand-hint { margin-left: auto; color: var(--text-muted); font-size: 10.5px; opacity: 0; transition: opacity var(--dur-fast) ease; }
.event-summary:hover .meta-expand-hint, .event-summary:focus-visible .meta-expand-hint, .event-summary[aria-expanded="true"] .meta-expand-hint { opacity: 1; }
.event-context { margin-top: 8px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.context-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 16px; margin: 0; }
.context-grid > div { display: grid; gap: 2px; min-width: 0; }
.context-grid dt { color: var(--text-muted); font-size: 10.5px; }
.context-grid dd { margin: 0; color: var(--text-secondary); font-size: 11.5px; line-height: 1.55; overflow-wrap: anywhere; }
.context-path { display: block; margin-top: 1px; color: var(--text-muted); font-size: 10.5px; }
.context-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-default); }
.context-link { display: inline-flex; align-items: center; gap: 3px; color: var(--accent); font-size: 11.5px; text-decoration: none; }
.context-link:hover { text-decoration: underline; }

.load-more { display: flex; justify-content: center; padding: 4px 0 8px; }

@media (max-width: 900px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) {
  .event-row { grid-template-columns: 54px 18px minmax(0, 1fr); gap: 7px; }
  .event-node { width: 17px; height: 17px; }
  .filter-count { display: none; }
  .context-grid { grid-template-columns: minmax(0, 1fr); }
  .meta-expand-hint { display: none; }
}
</style>
