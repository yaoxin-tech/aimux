import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import JournalPage from './JournalPage.vue';
import { dashboardApi } from '@/api/dashboard';
import type { JournalResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: { journal: vi.fn() },
}));

const journal: JournalResponse = {
  period: 'today',
  project: '',
  projects: [],
  kpis: { sessions: 1, minutes: 12, activeNow: 0, savedTokens: 300, polishInjected: 1, gate: { allow: 2, reject: 0, ask: 1 } },
  days: [{
    day: '2026-12-17',
    events: [
      { ts: '2026-12-17T09:00:00.000Z', type: 'session', tone: 'ok', project: 'D:\\work\\proj', label: 'proj', host: 'claude-code', title: '会话开始', detail: '' },
      { ts: '2026-12-17T09:05:00.000Z', type: 'gate', tone: 'warn', project: 'D:\\work\\proj', label: 'proj', host: 'acp:gemini', title: '权限转人工', detail: 'rm -rf' },
    ],
  }],
};

describe('JournalPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(dashboardApi.journal).mockResolvedValue(journal);
  });

  it('filters timeline events by type and marks KPI as full-scope caliber', async () => {
    const wrapper = mount(JournalPage, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } });
    await flushPromises();

    expect(wrapper.findAll('.event-row')).toHaveLength(2);
    expect(wrapper.findAll('.pill-count').map((el) => el.text())).toEqual(['2', '1', '0', '0', '1', '0']);

    const gateChip = wrapper.findAll('.type-row button').find((b) => b.text().includes('权限判定'));
    await gateChip?.trigger('click');

    expect(wrapper.findAll('.event-row')).toHaveLength(1);
    expect(wrapper.text()).toContain('权限转人工');
    expect(wrapper.text()).not.toContain('会话开始');
    expect(wrapper.text()).toContain('筛选出 1 条');
    expect(wrapper.text()).toContain('KPI 不随事件类型变化');
    expect(wrapper.find('.kpi-focus').text()).toContain('澄清 / 权限判定');
  });

  it('links token-saver details to /plugin/token-saver and explains estimation caliber in tooltip', async () => {
    const wrapper = mount(JournalPage, { global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
    await flushPromises();

    expect(wrapper.find('a[href="/plugin/token-saver"]').exists()).toBe(true);
    expect(wrapper.find('a[href="/p/token-saver"]').exists()).toBe(false);

    const tipTrigger = wrapper.find('button[aria-label="查看 Token 与成本估算口径"]');
    await tipTrigger.trigger('click');
    expect(wrapper.find('[role="tooltip"]').text()).toContain('不等同于模型 API 实际计费 Token 或账单金额');
  });

  it('expands a timeline row to show full context and related links', async () => {
    const wrapper = mount(JournalPage, { global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' } } } });
    await flushPromises();

    expect(wrapper.find('.event-context').exists()).toBe(false);
    const summaries = wrapper.findAll('.event-summary');
    await summaries[1].trigger('click');

    const context = wrapper.find('.event-context');
    expect(context.exists()).toBe(true);
    expect(context.text()).toContain('2026-12-17T09:05:00.000Z');
    expect(context.text()).toContain('D:\\work\\proj');
    expect(context.text()).toContain('acp:gemini');
    expect(context.find('a[href="/plugin/permission-gate"]').exists()).toBe(true);
    expect(context.find('a[href="/logs"]').exists()).toBe(true);
    expect(summaries[1].attributes('aria-expanded')).toBe('true');

    await summaries[1].trigger('click');
    expect(wrapper.find('.event-context').exists()).toBe(false);
  });

  it('offers week/all shortcuts when today has no records', async () => {
    vi.mocked(dashboardApi.journal).mockImplementation(async (period = 'today') => (
      period === 'today' ? { ...journal, days: [], kpis: { ...journal.kpis, sessions: 0, savedTokens: 0 } } : journal
    ));
    const wrapper = mount(JournalPage, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } });
    await flushPromises();

    expect(wrapper.text()).toContain('今天还没有工作日志');
    const weekBtn = wrapper.findAll('button').find((b) => b.text() === '查看本周');
    const allBtn = wrapper.findAll('button').find((b) => b.text() === '查看全部');
    expect(weekBtn).toBeDefined();
    expect(allBtn).toBeDefined();

    await weekBtn!.trigger('click');
    await flushPromises();
    expect(dashboardApi.journal).toHaveBeenLastCalledWith('week', '');
    expect(wrapper.findAll('.event-row')).toHaveLength(2);
  });
});
