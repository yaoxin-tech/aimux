import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { useClipboardDetect } from './useClipboardDetect';
import { dashboardApi } from '@/api/dashboard';
import { readDesktopClipboard } from '@/platform/desktop';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: { catalog: vi.fn() },
}));

vi.mock('@/platform/desktop', () => ({
  readDesktopClipboard: vi.fn(),
  saveDesktopPrefs: vi.fn(),
}));

function mountHarness() {
  let api!: ReturnType<typeof useClipboardDetect>;
  const wrapper = mount(defineComponent({
    setup() {
      api = useClipboardDetect();
      return () => null;
    },
  }));
  return { wrapper, api };
}

describe('useClipboardDetect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(dashboardApi.catalog).mockResolvedValue({
      ok: true,
      generatedAt: new Date().toISOString(),
      clientVersion: '0.6.0',
      channel: 'latest',
      repos: [{ url: 'https://example.com/existing/index.json', official: false, name: 'Existing', pluginCount: 0, fetchedAt: null, error: null }],
      repoPlugins: [],
      archives: {},
      skills: [],
      prompts: [],
    });
  });

  it('only prompts for new repository-shaped clipboard entries and remembers dismissals', async () => {
    const { wrapper, api: vm } = mountHarness();

    vi.mocked(readDesktopClipboard).mockResolvedValue('https://example.com/docs/page');
    await vm.check();
    expect(vm.candidate.value).toBeNull();
    expect(dashboardApi.catalog).not.toHaveBeenCalled();

    vi.mocked(readDesktopClipboard).mockResolvedValue('https://example.com/existing/index.json');
    await vm.check();
    expect(vm.candidate.value).toBeNull();

    vi.mocked(readDesktopClipboard).mockResolvedValue('https://github.com/acme/plugin-repo');
    await vm.check();
    expect(vm.candidate.value?.raw).toBe('https://github.com/acme/plugin-repo');

    vm.dismiss();
    expect(vm.candidate.value).toBeNull();
    expect(localStorage.getItem('aimux-clipboard-ignored')).toContain('https://github.com/acme/plugin-repo');

    vi.mocked(readDesktopClipboard).mockResolvedValue('https://github.com/acme/other-repo');
    await vm.check();
    expect(vm.candidate.value?.raw).toBe('https://github.com/acme/other-repo');
    vi.advanceTimersByTime(12_500);
    expect(vm.candidate.value).toBeNull();

    wrapper.unmount();
    vi.useRealTimers();
  });

  it('exposes consume() for one-click navigation without re-prompting', async () => {
    vi.mocked(readDesktopClipboard).mockResolvedValue('gh:acme/skills');
    const { wrapper, api: vm } = mountHarness();
    await flushPromises();
    await vm.check();
    expect(vm.candidate.value?.raw).toBe('gh:acme/skills');
    expect(vm.consume()?.raw).toBe('gh:acme/skills');
    expect(vm.candidate.value).toBeNull();
    wrapper.unmount();
    vi.useRealTimers();
  });
});
