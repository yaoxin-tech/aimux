import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import AcpPage from './AcpPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { AcpResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    acp: vi.fn(),
    overview: vi.fn().mockResolvedValue({ hosts: [] }),
    install: vi.fn(),
    pluginAction: vi.fn(),
    acpAction: vi.fn(),
    acpOnboard: vi.fn(),
  },
}));

const baseAcp: AcpResponse = {
  ok: true,
  chain: [
    { id: 'prompt-guard', name: 'Prompt Guard', version: '1.0.0', points: ['onPrompt'], installed: null },
    { id: 'permission-gate', name: '权限门禁', version: '1.0.0', points: ['onPermission'], installed: null },
    { id: 'session-log', name: '会话日志', version: '1.0.0', points: ['onSessionNew'], installed: null },
  ],
  incapable: ['token-saver'],
  clients: [
    { id: 'zed', label: 'Zed', note: '官方 ACP 发起方', settingsPath: 'C:\\tmp\\Zed\\settings.json', installed: false, error: '', entries: [] },
  ],
  agents: [
    { id: 'gemini', label: 'Gemini CLI', command: 'gemini --acp', bin: 'gemini', verified: '官方文档', note: '原生 ACP', available: true },
    { id: 'qwen', label: 'Qwen Code', command: '', bin: 'qwen', verified: '', note: 'HTTP+SSE，暂不支持', unsupported: true, available: false },
  ],
};

const mountedWrappers: VueWrapper[] = [];

function mountPage() {
  const wrapper = mount(AcpPage, { global: { stubs: { teleport: true } } });
  mountedWrappers.push(wrapper);
  return wrapper;
}

async function advanceToStep3(wrapper: ReturnType<typeof mountPage>) {
  await wrapper.findAll('button').find((b) => b.text() === '接入 Zed')?.trigger('click');
  await flushPromises();
  await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：选择中间件')?.trigger('click');
  await flushPromises();
  await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：验证生效')?.trigger('click');
  await flushPromises();
}

describe('AcpPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    sessionStorage.clear();
    localStorage.clear();
    vi.mocked(dashboardApi.acp).mockResolvedValue(baseAcp);
    vi.mocked(dashboardApi.install).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.pluginAction).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.acpAction).mockResolvedValue({ ok: true, name: 'aimux:gemini', status: 'created' });
    vi.mocked(dashboardApi.acpOnboard).mockResolvedValue({
      ok: true,
      register: { name: 'aimux:gemini', status: 'created' },
      installs: [
        { id: 'permission-gate', ok: true },
        { id: 'session-log', ok: true },
      ],
    });
  });

  afterEach(() => {
    for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('installs a middleware plugin to the acp host directly without a blocking confirm dialog', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.text()).toContain('Prompt Guard');
    expect(wrapper.text()).toContain('兼容垫片');
    const joinBtn = wrapper.findAll('.chain-row button').find((b) => b.text() === '接入桥');
    await joinBtn?.trigger('click');
    await flushPromises();

    expect(dashboardApi.install).toHaveBeenCalledWith('prompt-guard', 'acp');
    expect(wrapper.find('.dialog-footer').exists()).toBe(false);
  });

  it('walks through unified 3 steps with recommended defaults, name validation and success verification', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('.steps-strip').text()).toContain('接入编辑器');
    expect(wrapper.find('.steps-strip').text()).toContain('选择中间件');
    expect(wrapper.find('.steps-strip').text()).toContain('验证生效');

    await wrapper.findAll('button').find((b) => b.text() === '接入 Zed')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.wizard-steps li.active').text()).toContain('接入编辑器');

    const chip = wrapper.findAll('.chip').find((c) => c.text().includes('Gemini CLI'));
    await chip?.trigger('click');
    const nameInput = wrapper.findAll('.onboard-grid input')[0];
    expect((nameInput.element as HTMLInputElement).value).toBe('aimux:gemini');

    // ENTRY_NAME_RE validation blocks advancing on invalid characters
    await nameInput.setValue('bad name!!');
    expect(wrapper.find('.field-error').text()).toContain('条目名仅限字母、数字');
    expect(wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：选择中间件')?.attributes('disabled')).toBeDefined();
    await nameInput.setValue('aimux:gemini');
    expect(wrapper.find('.field-error').exists()).toBe(false);

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：选择中间件')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.wizard-steps li.active').text()).toContain('选择中间件');
    // Only recommended plugins are preselected (not all middleware)
    const checked = wrapper.findAll('.plugin-picks input').map((el) => (el.element as HTMLInputElement).checked);
    expect(checked).toEqual([false, true, true]);

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：验证生效')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.wizard-steps li.active').text()).toContain('验证生效');
    expect(wrapper.find('.confirm-grid').text()).toContain('aimux:gemini → gemini --acp');

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '确认接入')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.acpOnboard).toHaveBeenCalledWith({
      client: 'zed',
      agent: 'gemini --acp',
      name: 'aimux:gemini',
      plugins: ['permission-gate', 'session-log'],
    });
    expect(wrapper.text()).toContain('接入完成，请验证生效');
    expect(JSON.parse(localStorage.getItem('aimux-acp-last-plugins') || '[]')).toEqual(['permission-gate', 'session-log']);

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '完成')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.app-dialog').exists()).toBe(false);
  });

  it('remembers last middleware selection and resets leftover form state unless restoring a draft', async () => {
    localStorage.setItem('aimux-acp-last-plugins', JSON.stringify(['prompt-guard', 'missing-plugin']));
    const wrapper = mountPage();
    await flushPromises();

    // First open: remembered selection wins over recommended
    await wrapper.findAll('button').find((b) => b.text() === '接入 Zed')?.trigger('click');
    await flushPromises();
    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '下一步：选择中间件')?.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('.plugin-picks input').map((el) => (el.element as HTMLInputElement).checked)).toEqual([true, false, false]);

    // Switch to custom command, then close and reopen: draft restores instead of leaking silently
    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '上一步')?.trigger('click');
    await flushPromises();
    const selects = wrapper.findAll('.onboard-grid select');
    await selects[1].setValue('__custom');
    await wrapper.findAll('.onboard-grid input')[1].setValue('my-agent --acp');
    await new Promise((resolve) => setTimeout(resolve, 180));
    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '取消')?.trigger('click');
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text() === '接入 Zed')?.trigger('click');
    await flushPromises();
    expect(wrapper.find('.draft-tip').text()).toContain('已恢复上次未完成的填写内容');
    expect((wrapper.findAll('.onboard-grid input')[1].element as HTMLInputElement).value).toBe('my-agent --acp');

    // "重新填写" clears draft and resets to clean defaults
    await wrapper.find('.draft-tip button').trigger('click');
    await flushPromises();
    expect(wrapper.find('.draft-tip').exists()).toBe(false);
    expect(wrapper.findAll('.onboard-grid select')[1].element).toHaveProperty('value', 'gemini --acp');
    expect((wrapper.findAll('.onboard-grid input')[0].element as HTMLInputElement).value).toBe('aimux:gemini');
    expect(sessionStorage.getItem('aimux-draft:acp-onboard')).toBeNull();
  });

  it('retries only failed middleware after partial failure without re-registering the bridge entry', async () => {
    vi.mocked(dashboardApi.acpOnboard).mockResolvedValueOnce({
      ok: true,
      register: { name: 'aimux:gemini', status: 'created' },
      installs: [
        { id: 'permission-gate', ok: true },
        { id: 'session-log', ok: false, error: '宿主版本过低' },
      ],
    });
    const wrapper = mountPage();
    await flushPromises();

    await advanceToStep3(wrapper);
    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '确认接入')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.acpOnboard).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('部分中间件未接入');
    expect(wrapper.text()).toContain('宿主版本过低');
    expect(wrapper.text()).toContain('桥条目已登记，无需重复写入');

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '重试失败项（1）')?.trigger('click');
    await flushPromises();

    expect(dashboardApi.acpOnboard).toHaveBeenCalledTimes(1);
    expect(dashboardApi.install).toHaveBeenCalledTimes(1);
    expect(dashboardApi.install).toHaveBeenCalledWith('session-log', 'acp');
    expect(wrapper.text()).toContain('接入完成，请验证生效');
  });

  it('uses consistent warning confirmations for both removing a chain middleware and removing a bridge entry', async () => {
    vi.mocked(dashboardApi.acp).mockResolvedValue({
      ...baseAcp,
      chain: [{ ...baseAcp.chain[0], installed: { enabled: true, scope: 'user' } }],
      clients: [{
        ...baseAcp.clients[0],
        installed: true,
        entries: [{ name: 'aimux:gemini', agent: 'gemini --acp', agentArgv: ['gemini', '--acp'], current: true }],
      }],
    });
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.findAll('.chain-row button').find((b) => b.text() === '移出桥')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).not.toHaveBeenCalled();
    expect(wrapper.find('.app-dialog').text()).toContain('移出 ACP 中间件「Prompt Guard」');
    expect(wrapper.find('.confirm-icon').classes()).toContain('tone-warning');

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '确认移出')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.pluginAction).toHaveBeenCalledWith('prompt-guard', 'uninstall', { host: 'acp', scope: 'user' });

    await wrapper.findAll('.entry-row button').find((b) => b.text() === '移除')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.acpAction).not.toHaveBeenCalled();
    expect(wrapper.find('.app-dialog').text()).toContain('移除客户端桥条目「aimux:gemini」');
    expect(wrapper.find('.confirm-icon').classes()).toContain('tone-warning');

    await wrapper.findAll('.dialog-footer button').find((b) => b.text() === '确认移除')?.trigger('click');
    await flushPromises();
    expect(dashboardApi.acpAction).toHaveBeenCalledWith('unregister', { client: 'zed', name: 'aimux:gemini' });
  });
});
