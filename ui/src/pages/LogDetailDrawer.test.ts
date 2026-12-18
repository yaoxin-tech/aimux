import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import LogDetailDrawer from './LogDetailDrawer.vue';
import { useToast } from '@/composables/useToast';
import type { LogRow } from '@/api/types';

const row: LogRow = {
  ts: '2026-12-18T08:00:00.000Z',
  level: 'info',
  src: 'installer',
  msg: 'installed alpha@1.2.0 → claude-code/user (L3, 1 effects)',
  extra: {
    plugin: 'alpha',
    host: 'claude-code',
    attempts: 2,
    cached: false,
    nested: { files: ['hook.json', 'skill.md'] },
  },
};

describe('LogDetailDrawer', () => {
  beforeEach(() => {
    useToast().clear();
  });

  it('renders highlighted JSON context tree with collapse / expand controls', async () => {
    const wrapper = mount(LogDetailDrawer, {
      props: { modelValue: true, row, index: 0, total: 3, retentionDays: 14 },
      global: { stubs: { teleport: true } },
    });

    expect(wrapper.find('.json-key').text()).toBe('"plugin"');
    expect(wrapper.find('.json-string').text()).toBe('"alpha"');
    expect(wrapper.find('.json-number').text()).toBe('2');
    expect(wrapper.find('.json-boolean').text()).toBe('false');
    expect(wrapper.text()).toContain('当前 14 天');

    const toggleAll = wrapper.findAll('button').find((b) => b.text().includes('全部折叠'))!;
    await toggleAll.trigger('click');
    expect(wrapper.findAll('.json-children').length).toBe(0);
    expect(wrapper.text()).toContain('… 5 项');

    const expandAll = wrapper.findAll('button').find((b) => b.text().includes('全部展开'))!;
    await expandAll.trigger('click');
    expect(wrapper.findAll('.json-children').length).toBeGreaterThan(0);
    wrapper.unmount();
  });

  it('emits plugin / host / source / level quick filters and navigates to retention settings', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    });
    await router.push('/logs');
    await router.isReady();

    const wrapper = mount(LogDetailDrawer, {
      props: { modelValue: true, row, index: 0, total: 3, retentionDays: 7 },
      global: { plugins: [router], stubs: { teleport: true } },
    });

    const pluginBtn = wrapper.findAll('.quick-link').find((b) => b.text().includes('按此插件查看'))!;
    await pluginBtn.trigger('click');
    expect(wrapper.emitted('filter-tag')?.[0]).toEqual(['alpha']);

    const hostBtn = wrapper.findAll('.quick-link').find((b) => b.text().includes('按此宿主查看'))!;
    await hostBtn.trigger('click');
    expect(wrapper.emitted('filter-tag')?.[1]).toEqual(['claude-code']);

    await wrapper.findAll('.filter-chip')[0].trigger('click');
    expect(wrapper.emitted('filter-source')?.[0]).toEqual(['installer']);
    await wrapper.findAll('.filter-chip')[1].trigger('click');
    expect(wrapper.emitted('filter-level')?.[0]).toEqual(['info']);

    const retentionBtn = wrapper.findAll('.quick-link').find((b) => b.text().includes('日志保留设置'))!;
    await retentionBtn.trigger('click');
    await flushPromises();
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([false]);
    expect(router.currentRoute.value.path).toBe('/maintenance');
    wrapper.unmount();
  });
});
