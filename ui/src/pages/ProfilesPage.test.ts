import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ProfilesPage from './ProfilesPage.vue';
import { dashboardApi } from '@/api/dashboard';
import type { SettingsResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    settings: vi.fn(),
    saveProfile: vi.fn(),
    applyProfile: vi.fn(),
    deleteProfile: vi.fn(),
    importProfile: vi.fn(),
    previewNamedProfile: vi.fn(),
    previewProfileImport: vi.fn(),
  },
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
  profiles: [{ name: 'team-base', savedAt: '2026-12-16T08:00:00.000Z', counts: { plugins: 1, skills: 2, prompts: 1, mcp: 0, repos: 1 } }],
};

describe('ProfilesPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.mocked(dashboardApi.settings).mockResolvedValue(baseSettings);
    vi.mocked(dashboardApi.saveProfile).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.deleteProfile).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.applyProfile).mockResolvedValue({
      ok: true, skills: 2, prompts: 1, mcp: 0, repos: 1, pluginsInstalled: ['token-saver@claude-code/user'], pluginsPending: [],
    });
    vi.mocked(dashboardApi.previewNamedProfile).mockResolvedValue({
      ok: true,
      warnings: ['档案包含源机器的本机偏好（config），导入时不会覆盖当前客户端偏好'],
      summary: {
        skills: { create: 2, overwrite: 0, unchanged: 0 },
        prompts: { create: 1, overwrite: 0, unchanged: 0 },
        mcp: { create: 0, overwrite: 0, unchanged: 0 },
        repos: { create: 1, overwrite: 0, unchanged: 0 },
        plugins: { install: 1, unchanged: 0, blocked: 0 },
      },
      changes: {
        skills: [{ name: 'pdf-tools', action: 'create' }],
        prompts: [],
        mcp: [],
        repos: [{ url: 'https://example.com/repo.git', action: 'create' }],
        plugins: [{ id: 'token-saver', host: 'claude-code', scope: 'user', action: 'install' }],
      },
    });
    vi.mocked(dashboardApi.previewProfileImport).mockResolvedValue({
      ok: true,
      warnings: [],
      summary: {
        skills: { create: 0, overwrite: 1, unchanged: 0 },
        prompts: { create: 0, overwrite: 0, unchanged: 0 },
        mcp: { create: 0, overwrite: 0, unchanged: 0 },
        repos: { create: 0, overwrite: 0, unchanged: 0 },
        plugins: { install: 0, unchanged: 0, blocked: 0 },
      },
      changes: { skills: [{ name: 'pdf-tools', action: 'overwrite' }], prompts: [], mcp: [], repos: [], plugins: [] },
    });
  });

  it('renders snapshot stat chips and applies a named profile without registering PATH by default', async () => {
    const wrapper = mount(ProfilesPage, { global: { stubs: { teleport: true, RouterLink: { template: '<a><slot /></a>' } } } });
    await flushPromises();

    expect(wrapper.find('.profile-row').text()).toContain('team-base');
    expect(wrapper.find('.profile-stats').text()).toContain('技能 2');

    await wrapper.findAll('button').find((b) => b.text() === '应用')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.previewNamedProfile).toHaveBeenCalledWith('team-base');
    expect(wrapper.text()).toContain('允许重放时注册用户 PATH');
    expect(wrapper.text()).toContain('不会覆盖当前客户端偏好');
    expect(wrapper.text()).toContain('pdf-tools');
    await wrapper.findAll('button').find((b) => b.text() === '确认应用')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.applyProfile).toHaveBeenCalledWith('team-base', false);
  });

  it('requires confirmation before overwriting a same-name snapshot and previews JSON imports', async () => {
    const wrapper = mount(ProfilesPage, { global: { stubs: { teleport: true, RouterLink: { template: '<a><slot /></a>' } } } });
    await flushPromises();

    await wrapper.find('input[aria-label="新档案名称"]').setValue('team-base');
    await wrapper.findAll('button').find((b) => b.text().includes('保存当前状态为快照'))?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveProfile).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('覆盖同名档案快照');
    await wrapper.findAll('button').find((b) => b.text() === '覆盖并保存')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveProfile).toHaveBeenCalledWith('team-base');

    const file = new File([JSON.stringify({ aimux: '0.6.0', skills: [{ name: 'pdf-tools', files: { 'SKILL.md': '# hi' } }] })], 'backup.json', { type: 'application/json' });
    const fileInput = wrapper.find('input[type="file"]');
    Object.defineProperty(fileInput.element, 'files', { value: [file], configurable: true });
    await fileInput.trigger('change');
    await vi.waitFor(() => expect(dashboardApi.previewProfileImport).toHaveBeenCalled());
    await flushPromises();
    expect(wrapper.text()).toContain('backup.json');
    expect(wrapper.text()).toContain('导入档案文件');
  });

  it('validates profile names before saving and confirms before deleting a snapshot', async () => {
    const wrapper = mount(ProfilesPage, { global: { stubs: { teleport: true, RouterLink: { template: '<a><slot /></a>' } } } });
    await flushPromises();

    const input = wrapper.find('input[aria-label="新档案名称"]');
    await input.setValue('../evil');
    await input.trigger('blur');
    expect(wrapper.text()).toContain('档案名不能包含路径分隔符');
    await wrapper.findAll('button').find((b) => b.text() === '保存当前状态为快照')?.trigger('click');
    expect(dashboardApi.saveProfile).not.toHaveBeenCalled();

    await input.setValue('team-v2');
    await wrapper.findAll('button').find((b) => b.text() === '保存当前状态为快照')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.saveProfile).toHaveBeenCalledWith('team-v2');

    await wrapper.find('button[aria-label="删除档案"]').trigger('click');
    await flushPromises();
    await wrapper.findAll('button').find((b) => b.text() === '确认删除')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.deleteProfile).toHaveBeenCalledWith('team-base');
  });
});
