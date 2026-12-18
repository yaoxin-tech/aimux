import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ConnectionBanner from './ConnectionBanner.vue';
import { isTauriDesktop, restartDesktopDashboard } from '@/platform/desktop';
import { connectionState, reportConnectionFailure, reportConnectionSuccess } from '@/stores/connection';

const retryMock = vi.fn(async () => true);
vi.mock('@/stores/connection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/connection')>();
  return { ...actual, retryConnection: () => retryMock() };
});

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  restartDesktopDashboard: vi.fn(),
}));

vi.mock('@/platform/external', () => ({
  openHelp: vi.fn(async () => {}),
}));

vi.mock('@/composables/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

describe('ConnectionBanner', () => {
  beforeEach(() => {
    reportConnectionSuccess();
    retryMock.mockClear();
    vi.mocked(isTauriDesktop).mockReturnValue(false);
    vi.mocked(restartDesktopDashboard).mockClear();
  });

  afterEach(() => {
    reportConnectionSuccess();
  });

  it('stays hidden while online and shows the real page origin when offline', async () => {
    const wrapper = mount(ConnectionBanner);
    expect(wrapper.find('.conn-card').exists()).toBe(false);

    reportConnectionFailure(0);
    await flushPromises();
    expect(wrapper.find('.conn-card').exists()).toBe(true);
    expect(wrapper.text()).toContain(window.location.origin);
    expect(wrapper.text()).not.toContain('插件在宿主中仍会独立运行，不受影响。\n');
    expect(wrapper.text()).toContain('宿主中已安装的插件不受影响，仍会独立运行');
    expect(wrapper.text()).toContain('立即重连');
    expect(wrapper.text()).not.toContain('重启本地服务');

    await wrapper.findAll('button').find((b) => b.text().includes('立即重连'))!.trigger('click');
    expect(retryMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('offers one-click native service restart inside the Tauri shell', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    const wrapper = mount(ConnectionBanner);
    reportConnectionFailure(503);
    await flushPromises();

    const restartBtn = wrapper.findAll('button').find((b) => b.text().includes('重启本地服务'));
    expect(restartBtn).toBeDefined();
    await restartBtn!.trigger('click');
    expect(restartDesktopDashboard).toHaveBeenCalledTimes(1);
    expect(restartBtn!.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('recovers and hides once connectionState comes back online', async () => {
    const wrapper = mount(ConnectionBanner);
    reportConnectionFailure(0);
    await flushPromises();
    expect(wrapper.find('.conn-card').exists()).toBe(true);

    reportConnectionSuccess();
    await flushPromises();
    expect(connectionState.online).toBe(true);
    expect(wrapper.find('.conn-card').exists()).toBe(false);
    wrapper.unmount();
  });
});
