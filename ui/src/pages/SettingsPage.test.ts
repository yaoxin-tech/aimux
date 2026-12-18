import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import SettingsPage from './SettingsPage.vue';
import { dashboardApi } from '@/api/dashboard';
import {
  getDesktopInfo,
  isTauriDesktop,
  setDesktopAutostart,
  setDesktopLauncherShortcut,
} from '@/platform/desktop';
import { usePreferencesStore } from '@/stores/preferences';
import { getClipboardIgnored, setClipboardIgnored } from '@/platform/uiState';
import { useToast } from '@/composables/useToast';
import type { SettingsResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    settings: vi.fn(),
  },
}));

vi.mock('@/platform/desktop', () => ({
  isTauriDesktop: vi.fn(() => false),
  getDesktopInfo: vi.fn(async () => null),
  setDesktopDeepLink: vi.fn(),
  setDesktopLauncherShortcut: vi.fn(),
  setDesktopAutostart: vi.fn(),
  openDesktopPath: vi.fn(),
  saveDesktopPrefs: vi.fn(),
}));

const baseSettings: SettingsResponse = {
  ok: true,
  generatedAt: '2026-12-18T00:00:00.000Z',
  meta: { version: '0.6.0', port: 4783, home: 'C:\\tmp\\aimux', configFile: 'C:\\tmp\\aimux\\config.json', projectDir: 'D:\\work' },
  dashboard: { enabled: true, host: '127.0.0.1', configuredPort: 4783, openOnStart: true },
  updates: {
    registryUrl: 'https://registry.npmjs.org',
    channel: 'latest',
    officialRepo: '',
    pluginsAutoUpdate: [],
    latest: null,
    notes: [],
    canRun: false,
    command: 'git pull',
  },
  plugins: [],
  profiles: [],
};

describe('SettingsPage', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    setClipboardIgnored([]);
    vi.mocked(dashboardApi.settings).mockResolvedValue(baseSettings);
    vi.mocked(isTauriDesktop).mockReturnValue(false);
    vi.mocked(setDesktopLauncherShortcut).mockResolvedValue({ ok: true, shortcut: 'Ctrl+Alt+K', registered: true });
    vi.mocked(setDesktopAutostart).mockResolvedValue({ ok: true, enabled: true });
  });

  it('renders appearance preferences and updates density and motion immediately', async () => {
    const preferences = usePreferencesStore();
    const wrapper = mount(SettingsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('运行环境与关于');
    expect(wrapper.findAll('section h2').map((h) => h.text())).toEqual(['外观', '桌面集成', '运行环境与关于']);
    const densityGroup = wrapper.find('[aria-label="界面密度"]');
    await densityGroup.findAll('button')[1].trigger('click');
    expect(preferences.density).toBe('compact');

    const motionGroup = wrapper.find('[aria-label="动态效果"]');
    await motionGroup.findAll('button')[1].trigger('click');
    expect(preferences.motion).toBe('reduced');
  });

  it('surfaces global shortcut conflicts from Tauri without closing the recorder and toggles autostart', async () => {
    vi.mocked(isTauriDesktop).mockReturnValue(true);
    vi.mocked(setDesktopLauncherShortcut).mockResolvedValue({
      ok: false,
      shortcut: 'Alt+Space',
      registered: false,
      conflict: 'Alt+Space 可能已被 PowerToys Run 占用',
    });
    vi.mocked(getDesktopInfo).mockResolvedValue({
      version: '0.6.0',
      platform: 'win32',
      exePath: 'C:\\Program Files\\aimux\\aimux-desktop.exe',
      launcherShortcut: 'Alt+Space',
      launcherShortcutRegistered: true,
      launcherShortcutConflict: null,
      deeplinkRegistered: false,
      autostartEnabled: false,
      startMinimized: false,
    });

    const wrapper = mount(SettingsPage, { attachTo: document.body, global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('桌面集成');
    await wrapper.findAll('button').find((b) => b.text() === '更改')?.trigger('click');
    await flushPromises();
    const recorder = wrapper.find('.shortcut-recorder');
    expect(recorder.exists()).toBe(true);
    expect(document.activeElement).toBe(recorder.element);

    await recorder.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('.shortcut-recorder').exists()).toBe(false);
    const changeBtn = wrapper.findAll('button').find((b) => b.text() === '更改')!;
    expect(document.activeElement).toBe(changeBtn.element);

    await changeBtn.trigger('click');
    await flushPromises();
    await wrapper.find('.shortcut-recorder').trigger('keydown', { altKey: true, key: ' ' });
    await wrapper.findAll('button').find((b) => b.text() === '保存')?.trigger('click');
    await flushPromises();
    expect(setDesktopLauncherShortcut).toHaveBeenCalledWith('Alt+Space');
    expect(wrapper.find('.shortcut-error').text()).toContain('PowerToys Run');
    expect(wrapper.find('.shortcut-recorder').exists()).toBe(true);

    const switchBtn = wrapper.find('button[role="switch"]');
    expect(switchBtn.attributes('aria-checked')).toBe('false');
    await switchBtn.trigger('click');
    await flushPromises();
    expect(setDesktopAutostart).toHaveBeenCalledWith(true);
    expect(switchBtn.attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('manages ignored clipboard repository hints with single and bulk restore', async () => {
    setClipboardIgnored(['https://github.com/acme/one', 'https://github.com/acme/two']);
    const wrapper = mount(SettingsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.text()).toContain('已忽略 2 个');
    expect(wrapper.find('.ignored-list').exists()).toBe(false);

    await wrapper.findAll('button').find((b) => b.text() === '管理')?.trigger('click');
    await flushPromises();
    const items = wrapper.findAll('.ignored-list li');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('https://github.com/acme/one');

    await items[0].findAll('button').find((b) => b.text() === '恢复提示')?.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('已忽略 1 个');
    expect(wrapper.findAll('.ignored-list li')).toHaveLength(1);
    expect(wrapper.find('.ignored-list').text()).toContain('https://github.com/acme/two');
    expect([...getClipboardIgnored()]).toEqual(['https://github.com/acme/two']);

    await wrapper.findAll('button').find((b) => b.text() === '全部恢复')?.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('无忽略项');
    expect(wrapper.find('.ignored-list').exists()).toBe(false);
    expect([...getClipboardIgnored()]).toEqual([]);
  });
});
