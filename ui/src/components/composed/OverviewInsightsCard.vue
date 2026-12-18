<script setup lang="ts">
import { computed, ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { InsightDay, OverviewInsights, PluginSummary } from '@/api/types';
import AppIcon from '@/components/base/AppIcon.vue';
import { formatCompactNumber } from '@/utils/format';

const props = defineProps<{ insights?: OverviewInsights; plugins?: PluginSummary[] }>();

const showTable = ref(false);
const hovered = ref<{ dayIndex: number; chart: 'tokens' | 'hooks'; x: number; y: number } | null>(null);

const days = computed<InsightDay[]>(() => props.insights?.days || []);
const totals = computed(() => props.insights?.totals);

function pluginName(id: string, fallback: string): string {
  return props.plugins?.find((plugin) => plugin.id === id)?.name || fallback;
}

function pluginRoute(id: string): RouteLocationRaw {
  const plugin = props.plugins?.find((item) => item.id === id);
  if (plugin?.hasPage) return { path: `/plugin/${encodeURIComponent(id)}` };
  return { path: '/plugins', query: { q: id } };
}

const kpiLinks = computed(() => [
  {
    key: 'tokens',
    label: '节省 Token',
    value: formatCompactNumber(totals.value?.savedTokens ?? 0),
    sub: `约 ${Math.round(totals.value?.savedTokens ?? 0).toLocaleString('en-US')} tok · ${pluginName('token-saver', 'Token 节省')}`,
    to: pluginRoute('token-saver'),
    title: `查看 Token 节省来源（插件 ID：token-saver）`,
  },
  {
    key: 'hooks',
    label: 'Hook 调用',
    value: formatCompactNumber(totals.value?.hookCalls ?? 0),
    sub: `活跃 ${totals.value?.activeDays ?? 0} / 7 天 · 查看运行日志`,
    to: { path: '/logs', query: { range: '7d', q: 'hook' } },
    title: '在运行日志中查看 Hook 触发记录',
  },
  {
    key: 'p95',
    label: 'Hook P95 耗时',
    value: String(totals.value?.hookP95Ms ?? 0),
    unit: ' ms',
    sub: '宿主侧单次触发开销 · 查看日志',
    to: { path: '/logs', query: { range: '7d', q: 'hook' } },
    title: '在运行日志中查看 Hook 耗时明细',
  },
  {
    key: 'permission',
    label: '权限自动拒绝',
    value: formatCompactNumber(totals.value?.permissionBlocks ?? 0),
    sub: `另有 ${totals.value?.permissionAsks ?? 0} 次转人工 · ${pluginName('permission-gate', '权限门禁')}`,
    to: pluginRoute('permission-gate'),
    title: '查看权限门禁来源（插件 ID：permission-gate）',
  },
]);

const VIEW_W = 320;
const PLOT_TOP = 14;
const PLOT_H = 92;
const BASELINE_Y = PLOT_TOP + PLOT_H;
const VIEW_H = 136;
const PAD_X = 6;
const BAR_W = 20;

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(value));
  const scaled = value / pow;
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return nice * pow;
}

function chartModel(key: 'savedTokens' | 'hookCalls') {
  const rows = days.value;
  const values = rows.map((d) => d[key]);
  const max = niceMax(Math.max(0, ...values));
  const slot = (VIEW_W - PAD_X * 2) / Math.max(1, rows.length);
  const bars = rows.map((d, i) => {
    const value = d[key];
    const h = max > 0 ? (value / max) * (PLOT_H - 12) : 0;
    const cx = PAD_X + slot * (i + 0.5);
    const x = cx - BAR_W / 2;
    const y = BASELINE_Y - h;
    const r = Math.min(4, h / 2, BAR_W / 2);
    const path = h <= 0
      ? ''
      : `M ${x} ${BASELINE_Y} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} L ${x + BAR_W - r} ${y} Q ${x + BAR_W} ${y} ${x + BAR_W} ${y + r} L ${x + BAR_W} ${BASELINE_Y} Z`;
    return { day: d, index: i, value, x, y, h, cx, path, slotX: PAD_X + slot * i, slotW: slot };
  });
  const peak = bars.reduce<(typeof bars)[number] | null>((acc, bar) => (bar.value > 0 && (!acc || bar.value > acc.value) ? bar : acc), null);
  const grid = [0, 0.5, 1].map((ratio) => {
    const y = BASELINE_Y - ratio * (PLOT_H - 12);
    return { y, value: Math.round(max * ratio) };
  });
  return { bars, grid, peak };
}

const tokenChart = computed(() => chartModel('savedTokens'));
const hookChart = computed(() => chartModel('hookCalls'));

const activeDay = computed(() => (hovered.value ? days.value[hovered.value.dayIndex] : null));

function onMarkEnter(chart: 'tokens' | 'hooks', index: number, event: MouseEvent | FocusEvent) {
  const target = event.currentTarget as SVGElement;
  const svg = target.ownerSVGElement;
  if (!svg) return;
  const svgRect = svg.getBoundingClientRect();
  const scaleX = svgRect.width / VIEW_W;
  const bar = (chart === 'tokens' ? tokenChart.value : hookChart.value).bars[index];
  hovered.value = {
    chart,
    dayIndex: index,
    x: (bar?.cx ?? 0) * scaleX,
    y: (bar?.y ?? PLOT_TOP) * (svgRect.height / VIEW_H),
  };
}
</script>

<template>
  <section v-if="insights && totals && !insights.hasActivity" class="insights-collapsed" aria-label="运行洞察">
    <AppIcon name="chart" :size="13" />
    <span>
      <strong>近 7 天暂无插件运行数据</strong> · 安装并触发
      <RouterLink class="insight-link" :to="pluginRoute('token-saver')" title="插件 ID：token-saver">{{ pluginName('token-saver', 'Token 节省') }}</RouterLink>、
      <RouterLink class="insight-link" :to="pluginRoute('permission-gate')" title="插件 ID：permission-gate">{{ pluginName('permission-gate', '权限门禁') }}</RouterLink>
      或任意宿主 Hook 后，这里会自动展开趋势图表。
    </span>
  </section>

  <section v-else-if="insights && totals" class="card panel insights-panel" aria-labelledby="insights-title">
    <header class="panel-header">
      <div>
        <h2 id="insights-title">近 7 天运行洞察</h2>
        <p>来自本机插件记录与 Hook 日志的真实聚合，数据不出本机</p>
      </div>
      <button
        type="button"
        class="table-toggle"
        :aria-expanded="showTable"
        @click="showTable = !showTable"
      >
        <AppIcon name="matrix" :size="12" />{{ showTable ? '收起数据表' : '查看数据表' }}
      </button>
    </header>

    <template>
      <div class="kpi-row">
        <RouterLink
          v-for="kpi in kpiLinks"
          :key="kpi.key"
          class="kpi"
          :to="kpi.to"
          :title="kpi.title"
        >
          <span class="kpi-label">{{ kpi.label }}<AppIcon name="arrowRight" :size="11" class="kpi-arrow" /></span>
          <strong class="kpi-value">{{ kpi.value }}<small v-if="kpi.unit">{{ kpi.unit }}</small></strong>
          <span class="kpi-sub">{{ kpi.sub }}</span>
        </RouterLink>
      </div>

      <div class="charts-grid">
        <div v-for="cfg in ([
          { key: 'tokens', title: '每日节省 Token', unit: 'tok', model: tokenChart, to: pluginRoute('token-saver'), linkTitle: '查看 Token 节省插件（token-saver）' },
          { key: 'hooks', title: '每日 Hook 调用', unit: '次', model: hookChart, to: { path: '/logs', query: { range: '7d', q: 'hook' } }, linkTitle: '查看 Hook 运行日志' },
        ] as const)" :key="cfg.key" class="chart-card">
          <div class="chart-head">
            <h3>{{ cfg.title }}</h3>
            <RouterLink class="chart-link" :to="cfg.to" :title="cfg.linkTitle">查看明细<AppIcon name="arrowRight" :size="11" /></RouterLink>
          </div>
          <div class="chart-wrap">
            <svg
              :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
              class="insight-chart"
              role="img"
              :aria-label="`${cfg.title}柱状图，峰值 ${cfg.model.peak?.value ?? 0} ${cfg.unit}`"
            >
              <line
                v-for="g in cfg.model.grid"
                :key="g.y"
                :x1="PAD_X"
                :x2="VIEW_W - PAD_X"
                :y1="g.y"
                :y2="g.y"
                :class="g.y === BASELINE_Y ? 'axis-line' : 'grid-line'"
              />
              <text
                v-for="g in cfg.model.grid"
                :key="`tick-${g.y}`"
                :x="PAD_X"
                :y="g.y - 3"
                class="tick-text"
              >{{ formatCompactNumber(g.value) }}</text>
              <g v-for="bar in cfg.model.bars" :key="bar.day.day">
                <path
                  v-if="bar.path"
                  :d="bar.path"
                  class="bar-fill"
                  :class="{ dimmed: hovered && !(hovered.chart === cfg.key && hovered.dayIndex === bar.index) }"
                />
                <text
                  v-if="cfg.model.peak?.index === bar.index"
                  :x="bar.cx"
                  :y="bar.y - 4"
                  text-anchor="middle"
                  class="cap-label"
                >{{ formatCompactNumber(bar.value) }}</text>
                <text :x="bar.cx" :y="BASELINE_Y + 15" text-anchor="middle" class="x-label">{{ bar.day.label }}</text>
                <rect
                  :x="bar.slotX + 1"
                  :y="PLOT_TOP - 6"
                  :width="Math.max(24, bar.slotW - 2)"
                  :height="PLOT_H + 6"
                  class="hit-rect"
                  tabindex="0"
                  role="img"
                  :aria-label="`${bar.day.label} ${bar.day.weekday}：节省 ${bar.day.savedTokens} token，Hook ${bar.day.hookCalls} 次，P95 ${bar.day.hookP95Ms} 毫秒，权限拒绝 ${bar.day.permissionBlocks} 次`"
                  @mouseenter="onMarkEnter(cfg.key, bar.index, $event)"
                  @mousemove="onMarkEnter(cfg.key, bar.index, $event)"
                  @mouseleave="hovered = null"
                  @focus="onMarkEnter(cfg.key, bar.index, $event)"
                  @blur="hovered = null"
                />
              </g>
            </svg>
            <div
              v-if="hovered && activeDay"
              class="chart-tooltip"
              :style="{ left: `${Math.min(Math.max(hovered.x, 64), 256)}px`, top: '4px' }"
              role="tooltip"
            >
              <div class="tt-head">{{ activeDay.label }} {{ activeDay.weekday }}</div>
              <div class="tt-row"><i class="tt-key" /><span>节省 Token</span><strong>{{ activeDay.savedTokens.toLocaleString('en-US') }}</strong></div>
              <div class="tt-row"><i class="tt-key" /><span>Hook 调用</span><strong>{{ activeDay.hookCalls }} 次</strong></div>
              <div class="tt-row"><span>P95 耗时</span><strong>{{ activeDay.hookP95Ms }} ms</strong></div>
              <div class="tt-row"><span>权限拒绝 / 转人工</span><strong>{{ activeDay.permissionBlocks }} / {{ activeDay.permissionAsks }}</strong></div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="showTable" class="table-wrap">
        <table class="insight-table">
          <thead>
            <tr>
              <th>日期</th>
              <th class="num-col">节省 Token</th>
              <th class="num-col">Hook 调用</th>
              <th class="num-col">P95 耗时</th>
              <th class="num-col">权限拒绝</th>
              <th class="num-col">转人工</th>
              <th class="num-col">会话开始</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in days" :key="d.day">
              <td>{{ d.label }} {{ d.weekday }}</td>
              <td class="num-col">{{ d.savedTokens.toLocaleString('en-US') }}</td>
              <td class="num-col">{{ d.hookCalls }}</td>
              <td class="num-col">{{ d.hookP95Ms }} ms</td>
              <td class="num-col">{{ d.permissionBlocks }}</td>
              <td class="num-col">{{ d.permissionAsks }}</td>
              <td class="num-col">{{ d.sessions }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.insights-collapsed { display: flex; align-items: center; gap: 7px; margin-bottom: 14px; padding: 8px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-muted); font-size: 11.5px; }
.insights-collapsed strong { color: var(--text-secondary); font-weight: 600; }
.insight-link { color: var(--accent); font-weight: 500; text-decoration: none; }
.insight-link:hover { text-decoration: underline; }

.insights-panel { margin-bottom: 14px; padding: 14px 16px; }
.panel-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.panel-header h2 { margin: 0; font-size: 13.5px; font-weight: 600; }
.panel-header p { margin: 2px 0 0; color: var(--text-muted); font-size: 11.5px; }
.table-toggle { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.table-toggle:hover { border-color: var(--border-strong); color: var(--text-primary); }

.kpi-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.kpi { display: grid; gap: 3px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); color: inherit; text-decoration: none; transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease; }
.kpi:hover { border-color: var(--accent); background: var(--accent-soft); }
.kpi:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.kpi-label { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: 11.5px; }
.kpi-arrow { opacity: 0; transition: opacity var(--dur-fast) ease; }
.kpi:hover .kpi-arrow { opacity: 1; color: var(--accent); }
.kpi-value { font-size: 22px; font-weight: 650; line-height: 1.2; letter-spacing: -0.02em; font-variant-numeric: proportional-nums; }
.kpi-value small { color: var(--text-muted); font-size: 12px; font-weight: 500; }
.kpi-sub { color: var(--text-muted); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.charts-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 14px; }
.chart-card { min-width: 0; }
.chart-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.chart-head h3 { margin: 0; color: var(--text-secondary); font-size: 11.5px; font-weight: 600; }
.chart-link { display: inline-flex; align-items: center; gap: 2px; color: var(--text-muted); font-size: 10.5px; text-decoration: none; }
.chart-link:hover { color: var(--accent); }
.chart-wrap { position: relative; }
.insight-chart { display: block; width: 100%; height: auto; overflow: visible; }
.grid-line { stroke: var(--border-default); stroke-width: 1; }
.axis-line { stroke: var(--border-strong); stroke-width: 1; }
.tick-text { fill: var(--text-muted); font-size: 9px; font-variant-numeric: tabular-nums; }
.x-label { fill: var(--text-secondary); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.cap-label { fill: var(--text-primary); font-size: 9.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.bar-fill { fill: var(--accent); transition: opacity var(--dur-fast) ease; }
.bar-fill.dimmed { opacity: 0.42; }
.hit-rect { fill: transparent; cursor: crosshair; outline: none; }
.hit-rect:focus-visible { stroke: var(--accent); stroke-width: 1; stroke-dasharray: 2 2; }

.chart-tooltip {
  position: absolute;
  z-index: 5;
  transform: translateX(-50%);
  display: grid;
  gap: 3px;
  min-width: 148px;
  padding: 7px 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  box-shadow: var(--shadow-popover);
  pointer-events: none;
  font-size: 10.5px;
}
.tt-head { margin-bottom: 2px; color: var(--text-secondary); font-weight: 600; }
.tt-row { display: flex; align-items: center; gap: 6px; color: var(--text-secondary); }
.tt-row strong { margin-left: auto; color: var(--text-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.tt-key { width: 10px; height: 2px; border-radius: 1px; background: var(--accent); }

.table-wrap { margin-top: 12px; overflow-x: auto; border: 1px solid var(--border-default); border-radius: var(--radius-sm); }
.insight-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.insight-table th, .insight-table td { padding: 6px 10px; border-bottom: 1px solid var(--border-default); text-align: left; }
.insight-table tr:last-child td { border-bottom: 0; }
.insight-table th { background: var(--bg-subtle); color: var(--text-secondary); font-weight: 600; }
.num-col { text-align: right !important; font-variant-numeric: tabular-nums; }

@media (max-width: 860px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .charts-grid { grid-template-columns: 1fr; }
}
@media (forced-colors: active) {
  .bar-fill { fill: CanvasText; }
  .grid-line, .axis-line { stroke: CanvasText; }
}
</style>
