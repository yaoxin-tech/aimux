import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import LogsPage from './LogsPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { isTauriDesktop, revealDesktopFile } from '@/platform/desktop';
import { useToast } from '@/composables/useToast';
import type { LogRow } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: { logs: vi.fn(), exportLogs: vi.fn() },
}));

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  openDesktopPath: vi.fn(),
  revealDesktopFile: vi.fn(),
}));

/** Backend returns newest-first. */
const sample: LogRow[] = [
  { ts: new Date().toISOString(), level: 'hook', src: 'token-saver', msg: 'hook 触发：hook:zcode-pre (12ms)' },
  { ts: new Date(Date.now() - 10_000).toISOString(), level: 'warn', src: 'installer', msg: 'partial cleanup' },
  { ts: new Date(Date.now() - 30_000).toISOString(), level: 'error', src: 'hook:beta', msg: 'permission denied for Bash', extra: { tool: 'Bash' } },
  { ts: new Date(Date.now() - 60_000).toISOString(), level: 'info', src: 'installer', msg: 'installed alpha → claude-code/user' },
];

function mockServerLogs(list: LogRow[]) {
  vi.mocked(dashboardApi.logs).mockImplementation(async (level = '', limit = 200, filters = {}) => {
    const kw = (filters.q || '').trim().toLowerCase();
    const matched = list.filter((row) => (
      (!level || row.level === level)
      && (!filters.src || row.src === filters.src)
      && (!kw || `${row.msg} ${row.src} ${row.level}`.toLowerCase().includes(kw))
    ));
    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      logs: matched.slice(0, limit),
      total: matched.length,
      truncated: matched.length > limit,
    };
  });
}

describe('LogsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useToast().clear();
    vi.mocked(isTauriDesktop).mockReturnValue(false);
    mockServerLogs(sample);
  });

  it('exports filtered logs through the backend attachment download in browser with 50000 limit', async () => {
    vi.mocked(dashboardApi.exportLogs).mockResolvedValue({
      ok: true,
      file: 'C:\\home\\exports\\aimux-logs-2026-12-18T08-00-00.csv',
      dir: 'C:\\home\\exports',
      filename: 'aimux-logs-2026-12-18T08-00-00.csv',
      count: 1,
      format: 'csv',
    });
    const clicks: string[] = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.href); };
    try {
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();
      await wrapper.find('input[aria-label="搜索日志"]').setValue('permission');

      await wrapper.find('button[aria-label="导出当前筛选结果"]').trigger('click');
      const csvBtn = wrapper.findAll('.overflow-menu button').find((b) => b.text().includes('CSV'))!;
      await csvBtn.trigger('click');
      await flushPromises();

      expect(dashboardApi.exportLogs).toHaveBeenCalledWith(expect.objectContaining({
        format: 'csv',
        q: 'permission',
        range: '24h',
        limit: 50000,
      }));
      expect(clicks.some((href) => href.includes('/api/logs/export/download?file=aimux-logs-2026-12-18T08-00-00.csv'))).toBe(true);
      expect(useToast().toasts.some((t) => t.title === '已导出 1 条日志')).toBe(true);
      wrapper.unmount();
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it('warns when server export hits the 50000-row cap', async () => {
    vi.mocked(dashboardApi.exportLogs).mockResolvedValue({
      ok: true,
      filename: 'aimux-logs-2026-12-18T08-00-00.jsonl',
      count: 50000,
      format: 'jsonl',
    });
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = vi.fn();
    try {
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();

      await wrapper.find('button[aria-label="导出当前筛选结果"]').trigger('click');
      const jsonlBtn = wrapper.findAll('.overflow-menu button').find((b) => b.text().includes('JSONL'))!;
      await jsonlBtn.trigger('click');
      await flushPromises();

      expect(useToast().toasts.some((t) => t.tone === 'warning' && t.title === '导出结果已截断')).toBe(true);
      wrapper.unmount();
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it('saves exports to disk in Tauri desktop and reveals the file on action click', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(dashboardApi.exportLogs).mockResolvedValue({
      ok: true,
      file: 'C:\\home\\exports\\aimux-logs-2026-12-18T08-00-00.jsonl',
      dir: 'C:\\home\\exports',
      filename: 'aimux-logs-2026-12-18T08-00-00.jsonl',
      count: 4,
      format: 'jsonl',
    });
    const clicks: string[] = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks.push(this.href); };
    try {
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();

      await wrapper.find('button[aria-label="导出当前筛选结果"]').trigger('click');
      const jsonlBtn = wrapper.findAll('.overflow-menu button').find((b) => b.text().includes('JSONL'))!;
      await jsonlBtn.trigger('click');
      await flushPromises();

      expect(clicks).toHaveLength(0);
      const toast = useToast().toasts.find((t) => t.title === '已导出 4 条日志');
      expect(toast?.action?.label).toBe('在资源管理器中定位');
      toast?.action?.run();
      expect(revealDesktopFile).toHaveBeenCalledWith('C:\\home\\exports\\aimux-logs-2026-12-18T08-00-00.jsonl');
      wrapper.unmount();
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }
  });

  it('distinguishes server-side filters from loaded-range time filter and opens detail drawer', async () => {
    const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.findAll('.log-row')).toHaveLength(4);
    expect(wrapper.text()).toContain('服务端筛选');
    expect(wrapper.text()).toContain('仅筛选已加载的 4 条');

    // Toolbar groups server-side filters, loaded-range filter and view actions without mixing them.
    const serverFilters = wrapper.find('.server-filters');
    expect(serverFilters.find('select[aria-label="日志级别"]').exists()).toBe(true);
    expect(serverFilters.find('select[aria-label="日志来源"]').exists()).toBe(true);
    expect(serverFilters.find('.search-box input[aria-label="搜索日志"]').exists()).toBe(true);
    expect(wrapper.find('.loaded-filters select[aria-label="时间范围"]').exists()).toBe(true);
    expect(wrapper.find('.toolbar-actions button[aria-label="刷新日志"]').exists()).toBe(true);
    expect(wrapper.find('.toolbar-actions .view-toggles').exists()).toBe(true);

    vi.mocked(dashboardApi.logs).mockClear();
    await wrapper.find('select[aria-label="时间范围"]').setValue('all');
    await flushPromises();
    // Time range only narrows the already-loaded rows.
    expect(dashboardApi.logs).not.toHaveBeenCalled();
    expect(wrapper.find('.loaded-scope-hint').exists()).toBe(false);

    await wrapper.find('select[aria-label="日志级别"]').setValue('hook');
    await flushPromises();
    expect(dashboardApi.logs).toHaveBeenCalledWith('hook', 1000, { src: '', q: '' });
    expect(wrapper.findAll('.log-row')).toHaveLength(1);
    expect(wrapper.text()).toContain('hook 触发：hook:zcode-pre');
    await wrapper.find('select[aria-label="日志级别"]').setValue('');
    await flushPromises();

    await wrapper.find('select[aria-label="日志来源"]').setValue('hook:beta');
    await flushPromises();
    expect(dashboardApi.logs).toHaveBeenCalledWith('', 1000, { src: 'hook:beta', q: '' });
    expect(wrapper.findAll('.log-row')).toHaveLength(1);
    expect(wrapper.text()).toContain('permission denied for Bash');

    await wrapper.find('.log-row').trigger('click');
    expect(wrapper.text()).toContain('日志详情');
    expect(wrapper.text()).toContain('"tool": "Bash"');
    expect(wrapper.text()).toContain('仅看来源：hook:beta');

    await wrapper.findAll('button').find((b) => b.text().includes('仅看来源'))?.trigger('click');
    await flushPromises();
    expect((wrapper.find('select[aria-label="日志来源"]').element as HTMLSelectElement).value).toBe('hook:beta');
    expect(wrapper.find('.detail-body').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps selection anchored to the same log uid when keyword filtering removes earlier rows', async () => {
    const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const target = wrapper.findAll('.log-row')[2];
    const targetUid = target.attributes('data-log-uid');
    await target.trigger('click');
    expect(wrapper.find('.log-row.selected').attributes('data-log-uid')).toBe(targetUid);

    await wrapper.find('input[aria-label="搜索日志"]').setValue('permission');
    await flushPromises();
    expect(wrapper.findAll('.log-row')).toHaveLength(1);
    expect(wrapper.find('.log-row.selected').attributes('data-log-uid')).toBe(targetUid);
    wrapper.unmount();
  });

  it('prepends incremental rows during live tail and pauses follow when scrolled down', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();
      expect(wrapper.findAll('.log-row')).toHaveLength(4);

      const newer: LogRow = { ts: new Date(Date.now() + 5000).toISOString(), level: 'info', src: 'installer', msg: 'new line while tailing' };
      mockServerLogs([newer, ...sample]);

      const scroller = wrapper.find('.log-table-wrap').element as HTMLElement;
      Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true });
      scroller.scrollTop = 200;
      await wrapper.find('.log-table-wrap').trigger('scroll');

      await vi.advanceTimersByTimeAsync(5100);
      await flushPromises();
      expect(wrapper.findAll('.log-row')).toHaveLength(5);
      expect(wrapper.findAll('.log-row')[0].text()).toContain('new line while tailing');
      expect(wrapper.text()).toContain('1 条新日志');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates live-tail polls across full loaded history beyond the last 80 rows', async () => {
    vi.useFakeTimers();
    try {
      const history: LogRow[] = Array.from({ length: 100 }, (_, i) => ({
        ts: new Date(Date.now() - i * 1000).toISOString(),
        level: 'info',
        src: 'installer',
        msg: `history row ${i}`,
      }));
      mockServerLogs(history);
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();
      expect(wrapper.findAll('.log-row')).toHaveLength(100);

      // Poll window returns newest 10 rows plus an overlap reaching back 95 rows.
      const newer: LogRow = { ts: new Date(Date.now() + 5000).toISOString(), level: 'info', src: 'installer', msg: 'brand new entry' };
      const pollWindow = [newer, ...history.slice(0, 5), ...history.slice(95, 100)];
      vi.mocked(dashboardApi.logs).mockResolvedValue({
        ok: true,
        generatedAt: newer.ts,
        logs: pollWindow,
        total: 101,
        truncated: false,
      });

      const scroller = wrapper.find('.log-table-wrap').element as HTMLElement;
      Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true });
      scroller.scrollTop = 200;
      await wrapper.find('.log-table-wrap').trigger('scroll');

      await vi.advanceTimersByTimeAsync(5100);
      await flushPromises();
      expect(wrapper.findAll('.log-row')).toHaveLength(101);
      expect(wrapper.findAll('.log-row').filter((r) => r.text().includes('history row 97'))).toHaveLength(1);
      expect(wrapper.text()).toContain('1 条新日志');
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves scroll position on manual refresh and global aimux:refresh when scrolled down', async () => {
    const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const scroller = wrapper.find('.log-table-wrap').element as HTMLElement;
    Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true });
    scroller.scrollTop = 180;
    await wrapper.find('.log-table-wrap').trigger('scroll');

    await wrapper.find('button[aria-label="刷新日志"]').trigger('click');
    await flushPromises();
    expect(scroller.scrollTop).toBe(180);

    scroller.scrollTop = 220;
    await wrapper.find('.log-table-wrap').trigger('scroll');
    window.dispatchEvent(new CustomEvent('aimux:refresh'));
    await flushPromises();
    expect(scroller.scrollTop).toBe(220);
    wrapper.unmount();
  });

  it('debounces keyword search into a server-side query', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
      await flushPromises();
      vi.mocked(dashboardApi.logs).mockClear();

      await wrapper.find('input[aria-label="搜索日志"]').setValue('permission');
      expect(dashboardApi.logs).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      await flushPromises();
      expect(dashboardApi.logs).toHaveBeenCalledWith('', 1000, { src: '', q: 'permission' });
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('windows large log lists with virtual scrolling', async () => {
    const many: LogRow[] = Array.from({ length: 300 }, (_, i) => ({
      ts: new Date(Date.now() - i * 1000).toISOString(),
      level: 'info',
      src: 'installer',
      msg: `row number ${i}`,
    }));
    mockServerLogs(many);

    const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const rendered = wrapper.findAll('.log-row').length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(100);
    expect(wrapper.find('.virtual-spacer').exists()).toBe(true);

    const scroller = wrapper.find('.log-table-wrap').element as HTMLElement;
    Object.defineProperty(scroller, 'clientHeight', { value: 340, configurable: true });
    scroller.scrollTop = 3000;
    await wrapper.find('.log-table-wrap').trigger('scroll');
    expect(wrapper.text()).toContain('row number 80');
    expect(wrapper.text()).not.toContain('row number 299');
    wrapper.unmount();
  });

  it('filters logs when clicking inline plugin or host tags in messages', async () => {
    const tagged: LogRow[] = [
      { ts: new Date().toISOString(), level: 'info', src: 'installer', msg: 'installed alpha@1.2.0 → claude-code/user (L3, 1 effects)' },
      { ts: new Date(Date.now() - 1000).toISOString(), level: 'info', src: 'installer', msg: 'installed beta@0.1.0 → cursor/user (L2, 1 effects)' },
    ];
    mockServerLogs(tagged);

    const wrapper = mount(LogsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const pluginTag = wrapper.find('.inline-tag.plugin');
    expect(pluginTag.text()).toBe('alpha');
    await pluginTag.trigger('click');
    await flushPromises();

    expect((wrapper.find('input[aria-label="搜索日志"]').element as HTMLInputElement).value).toBe('alpha');
    expect(wrapper.findAll('.log-row')).toHaveLength(1);
    expect(wrapper.text()).toContain('installed alpha@1.2.0');
    wrapper.unmount();
  });
});
