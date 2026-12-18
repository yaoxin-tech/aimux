import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import OnboardingDialog from './OnboardingDialog.vue';
import { dashboardApi } from '@/api/dashboard';
import { ONBOARDED_KEY } from '@/composables/useOnboarding';
import { router as appRouter } from '@/router';
import type { OverviewResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    install: vi.fn(),
  },
}));

const overviewFixture: OverviewResponse = {
  ok: true,
  meta: { version: '0.6.0', generatedAt: '2026-12-18T00:00:00.000Z', projectDir: 'D:\\work' },
  counts: { plugins: 7, installedPlugins: 0, installedRecords: 0, skills: 0, mcp: 0, prompts: 0, repositories: 0 },
  hosts: [
    { id: 'claude-code', label: 'Claude Code', level: 1, running: true, virtual: false, notDetected: false, activation: '新会话生效' },
    { id: 'cursor', label: 'Cursor', level: 3, running: false, virtual: false, notDetected: false, activation: '重启终端生效' },
    { id: 'kimi', label: 'Kimi', level: 3, running: false, virtual: false, notDetected: true, activation: '' },
  ],
  plugins: [
    {
      id: 'token-saver', name: 'Token Saver', description: '压缩冗长命令输出', version: '0.6.0', source: 'builtin',
      capabilities: [], installOptions: [], hasPage: true, state: 'available', records: [],
    },
    {
      id: 'prompt-polish', name: 'Prompt Polish', description: '发送前注入澄清提醒', version: '0.6.0', source: 'builtin',
      capabilities: [], installOptions: [], hasPage: true, state: 'available', records: [],
    },
  ],
  attention: [],
  recentLogs: [],
};

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/hosts', component: { template: '<div />' } },
      { path: '/help', component: { template: '<div />' } },
    ],
  });
}

async function mountOnboarding() {
  const router = createTestRouter();
  await router.push('/');
  const wrapper = mount(OnboardingDialog, {
    props: { modelValue: false },
    global: { plugins: [router], stubs: { teleport: true } },
  });
  await wrapper.setProps({ modelValue: true });
  await flushPromises();
  return { wrapper, router };
}

function findButton(wrapper: Awaited<ReturnType<typeof mountOnboarding>>['wrapper'], label: string) {
  const btn = wrapper.findAll('button').find((b) => b.text().includes(label));
  expect(btn, `button "${label}"`).toBeDefined();
  return btn!;
}

describe('OnboardingDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.mocked(dashboardApi.overview).mockResolvedValue(overviewFixture);
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true });
  });

  it('walks through host detection, custom plugin cards, and user-scope install without registering PATH', async () => {
    const { wrapper } = await mountOnboarding();

    expect(wrapper.text()).toContain('欢迎使用 aimux');
    expect(wrapper.text()).toContain('插件装一次，宿主里独立运行');
    expect(wrapper.text()).toContain('已检测到 2 个宿主');
    expect(wrapper.text()).toContain('Claude Code');
    expect(wrapper.text()).toContain('Hook 深度接入');
    expect(wrapper.text()).not.toContain('Kimi');

    await findButton(wrapper, '下一步').trigger('click');
    expect(wrapper.text()).toContain('挑选要接入的插件');

    await wrapper.findAll('.pick-row input[type="checkbox"]')[0].setValue(true);
    expect(wrapper.text()).toContain('安装 1 个插件');

    const cursorPill = wrapper.findAll('.host-pill').find((b) => b.text().includes('Cursor'));
    await cursorPill!.trigger('click');

    await findButton(wrapper, '安装 1 个插件').trigger('click');
    await flushPromises();

    expect(dashboardApi.install).toHaveBeenCalledTimes(1);
    expect(dashboardApi.install).toHaveBeenCalledWith('token-saver', 'cursor', { scope: 'user', registerPath: false });
    expect(wrapper.text()).toContain('完成接入');
    expect(wrapper.text()).toContain('常用快捷键');

    await findButton(wrapper, '开始使用').trigger('click');
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
    const emitted = wrapper.emitted('update:modelValue') || [];
    expect(emitted[emitted.length - 1]).toEqual([false]);
    wrapper.unmount();
  });

  it('supports select-all, back navigation, and skip', async () => {
    const { wrapper } = await mountOnboarding();

    await findButton(wrapper, '下一步').trigger('click');
    await findButton(wrapper, '全选').trigger('click');
    expect(wrapper.text()).toContain('安装 2 个插件');
    await findButton(wrapper, '清空').trigger('click');
    expect(wrapper.text()).toContain('直接进入控制台');

    await findButton(wrapper, '上一步').trigger('click');
    expect(wrapper.text()).toContain('插件装一次，宿主里独立运行');

    await findButton(wrapper, '跳过引导').trigger('click');
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
    const emitted = wrapper.emitted('update:modelValue') || [];
    expect(emitted[emitted.length - 1]).toEqual([false]);
    wrapper.unmount();
  });

  it('routes to the in-app help manual from the completion step', async () => {
    const { wrapper } = await mountOnboarding();

    await findButton(wrapper, '下一步').trigger('click');
    await wrapper.findAll('.pick-row input[type="checkbox"]')[1].setValue(true);
    await findButton(wrapper, '安装 1 个插件').trigger('click');
    await flushPromises();

    await findButton(wrapper, '打开帮助手册').trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();

    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
    const emitted = wrapper.emitted('update:modelValue') || [];
    expect(emitted[emitted.length - 1]).toEqual([false]);
    expect(appRouter.currentRoute.value.path).toBe('/help');
    wrapper.unmount();
  });
});
