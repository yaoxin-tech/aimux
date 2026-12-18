import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import AppToastHost from './AppToastHost.vue';
import { useToast } from '@/composables/useToast';

describe('AppToastHost', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useToast().clear();
  });

  afterEach(() => {
    useToast().clear();
    vi.useRealTimers();
  });

  it('renders success and error toasts and dismisses them automatically', async () => {
    const toast = useToast();
    const wrapper = mount(AppToastHost, { global: { stubs: { teleport: true } } });

    toast.success('已保存', '配置写入完成');
    toast.error('操作失败', '网络错误');
    await flushPromises();

    expect(wrapper.text()).toContain('已保存');
    expect(wrapper.text()).toContain('网络错误');
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1);

    await wrapper.findAll('.toast-close')[0].trigger('click');
    expect(wrapper.text()).not.toContain('已保存');

    await vi.advanceTimersByTimeAsync(7000);
    expect(wrapper.findAll('.toast-card')).toHaveLength(0);
  });

  it('keeps action toasts for 8s and runs the action once when clicked', async () => {
    const toast = useToast();
    const run = vi.fn();
    const wrapper = mount(AppToastHost, { global: { stubs: { teleport: true } } });

    toast.success('已禁用', 'token-saver · claude-code/user', { action: { label: '撤销禁用', run } });
    await flushPromises();

    const actionBtn = wrapper.findAll('button').find((b) => b.text() === '撤销禁用');
    expect(actionBtn).toBeDefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(wrapper.findAll('.toast-card')).toHaveLength(1);

    await actionBtn?.trigger('click');
    expect(run).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('.toast-card')).toHaveLength(0);
  });
});
