import { beforeEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import OverviewInsightsCard from './OverviewInsightsCard.vue';
import type { OverviewInsights, PluginSummary } from '@/api/types';

const insights: OverviewInsights = {
  windowDays: 7,
  hasActivity: true,
  totals: {
    savedTokens: 12900,
    hookCalls: 42,
    hookP95Ms: 38,
    permissionBlocks: 3,
    permissionAsks: 1,
    sessions: 5,
    activeDays: 3,
  },
  days: Array.from({ length: 7 }, (_, i) => ({
    day: `2026-12-${12 + i}`,
    label: `12/${12 + i}`,
    weekday: '周五',
    savedTokens: i === 3 ? 12000 : i * 100,
    hookCalls: i * 6,
    hookP95Ms: i * 5,
    permissionBlocks: i === 3 ? 3 : 0,
    permissionAsks: i === 3 ? 1 : 0,
    sessions: 1,
  })),
};

const plugins: PluginSummary[] = [
  {
    id: 'token-saver', name: 'Token 节省器', version: '1.0.0', description: '', source: 'builtin',
    capabilities: ['dashboard-page'], installOptions: [], hasPage: true, state: 'installed', records: [],
  },
  {
    id: 'permission-gate', name: '权限门禁', version: '1.0.0', description: '', source: 'builtin',
    capabilities: [], installOptions: [], hasPage: false, state: 'installed', records: [],
  },
];

async function mountCard(props: { insights?: OverviewInsights; plugins?: PluginSummary[] } = { insights, plugins }) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  });
  await router.push('/');
  await router.isReady();
  return mount(OverviewInsightsCard, {
    props,
    global: { plugins: [router] },
  });
}

describe('OverviewInsightsCard', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('renders clickable KPI tiles and two single-axis column charts with tooltips and table view', async () => {
    const wrapper = await mountCard();
    const kpis = wrapper.findAll('a.kpi');
    expect(kpis).toHaveLength(4);
    expect(kpis[0].attributes('href')).toBe('/plugin/token-saver');
    expect(kpis[0].text()).toContain('12.9K');
    expect(kpis[0].text()).toContain('Token 节省器');
    expect(kpis[0].text()).not.toContain('token-saver');
    expect(kpis[0].attributes('title')).toContain('token-saver');

    expect(kpis[1].attributes('href')).toBe('/logs?range=7d&q=hook');
    expect(kpis[2].attributes('href')).toBe('/logs?range=7d&q=hook');
    expect(kpis[3].attributes('href')).toBe('/plugins?q=permission-gate');
    expect(kpis[3].text()).toContain('权限门禁');

    const chartLinks = wrapper.findAll('a.chart-link');
    expect(chartLinks[0].attributes('href')).toBe('/plugin/token-saver');
    expect(chartLinks[1].attributes('href')).toBe('/logs?range=7d&q=hook');

    expect(wrapper.findAll('.insight-chart')).toHaveLength(2);
    expect(wrapper.findAll('.bar-fill').length).toBeGreaterThan(4);
    expect(wrapper.find('.insight-table').exists()).toBe(false);

    const hit = wrapper.find('.hit-rect');
    expect(hit.attributes('aria-label')).toContain('Hook');
    await hit.trigger('focus');
    expect(wrapper.find('.chart-tooltip').exists()).toBe(true);
    expect(wrapper.find('.chart-tooltip').text()).toContain('节省 Token');

    await wrapper.find('.table-toggle').trigger('click');
    expect(wrapper.findAll('.insight-table tbody tr')).toHaveLength(7);
    expect(wrapper.text()).toContain('12,000');
  });

  it('shows display names instead of raw plugin IDs in the empty state with drill-down links', async () => {
    const wrapper = await mountCard({
      insights: { ...insights, hasActivity: false },
      plugins,
    });
    const collapsed = wrapper.find('.insights-collapsed');
    expect(collapsed.text()).toContain('近 7 天暂无插件运行数据');
    expect(collapsed.text()).toContain('Token 节省器');
    expect(collapsed.text()).toContain('权限门禁');
    expect(collapsed.text()).not.toContain('token-saver');
    expect(collapsed.text()).not.toContain('permission-gate');

    const links = collapsed.findAll('a.insight-link');
    expect(links[0].attributes('href')).toBe('/plugin/token-saver');
    expect(links[0].attributes('title')).toContain('token-saver');
    expect(links[1].attributes('href')).toBe('/plugins?q=permission-gate');
    expect(wrapper.find('.insight-chart').exists()).toBe(false);
  });
});
