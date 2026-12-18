import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import McpPage from './McpPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { ResourcesResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: { resources: vi.fn(), resourceAction: vi.fn() },
}));

function fixture(): ResourcesResponse {
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    projectDir: 'D:\\proj\\demo',
    skills: { hosts: [], library: [], discover: [] },
    mcp: {
      hosts: ['claude-code', 'cursor'],
      library: [
        { name: 'context7', type: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], note: '文档检索' },
        { name: 'deepwiki', type: 'http', url: 'https://mcp.deepwiki.com/mcp' },
      ],
      inventory: [
        { name: 'context7', host: 'claude-code', scope: 'user', def: { command: 'npx' }, file: 'C:\\Users\\me\\.claude.json', managed: true, inLibrary: true },
      ],
    },
    prompts: { library: [], targets: { rule: [], command: [] } },
  };
}

describe('McpPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useToast().clear();
    window.sessionStorage.clear();
    vi.mocked(dashboardApi.resources).mockResolvedValue(fixture());
  });

  it('explains stdio vs HTTP in the editor drawer, validates input, parses quoted Windows args and env vars', async () => {
    vi.mocked(dashboardApi.resourceAction).mockResolvedValue({ ok: true, name: 'my-server' });
    const wrapper = mount(McpPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('button').find((b) => b.text().includes('添加 MCP 服务器'))!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('stdio · 本地子进程');
    expect(wrapper.text()).toContain('标准输入/输出（stdin/stdout）');
    expect(wrapper.text()).toContain('HTTP · 远程服务端点');

    const submit = wrapper.findAll('button').find((b) => b.text().includes('保存到库'))!;
    expect(submit.attributes('disabled')).toBeDefined();

    await wrapper.find('input[aria-label="MCP 名称"]').setValue('bad name!');
    expect(wrapper.text()).toContain('名称需以字母或数字开头');

    await wrapper.find('input[aria-label="MCP 名称"]').setValue('context7');
    expect(wrapper.text()).toContain('库中已存在同名定义');

    await wrapper.find('input[aria-label="MCP 名称"]').setValue('my-server');
    await wrapper.find('input[aria-label="启动命令"]').setValue('npx');
    await wrapper.find('input[aria-label="启动参数"]').setValue('"C:\\Program Files\\x\\tool.exe" -y some-mcp');
    await wrapper.find('textarea[aria-label="环境变量"]').setValue('API_KEY=sk-secret\nNODE_ENV=production');
    await wrapper.find('input[aria-label="MCP 备注"]').setValue('团队共用检索');
    expect(submit.attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.preview-box').text()).toContain('••••••');
    expect(wrapper.find('.preview-box').text()).not.toContain('sk-secret');
    await submit.trigger('click');
    await flushPromises();

    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'add', {
      name: 'my-server',
      command: 'npx',
      args: ['C:\\Program Files\\x\\tool.exe', '-y', 'some-mcp'],
      env: { API_KEY: 'sk-secret', NODE_ENV: 'production' },
      note: '团队共用检索',
    });

    await wrapper.findAll('button').find((b) => b.text().includes('添加 MCP 服务器'))!.trigger('click');
    await flushPromises();
    await wrapper.findAll('.transport-card')[1].trigger('click');
    expect(wrapper.find('input[aria-label="服务地址 URL"]').exists()).toBe(true);
    expect(wrapper.find('input[aria-label="启动命令"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Streamable HTTP');
  });

  it('keeps a single project-dir hint, separates card actions from deploy targets, and shows probe latency', async () => {
    vi.mocked(dashboardApi.resourceAction).mockResolvedValue({ ok: true, status: 200, latencyMs: 38 });
    const wrapper = mount(McpPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    expect(wrapper.findAll('.project-hint')).toHaveLength(1);
    expect(wrapper.findAll('.mcp-card')).toHaveLength(2);
    expect(wrapper.find('.mcp-card').text()).toContain('文档检索');

    const firstCard = wrapper.find('.mcp-card');
    // Only the deployed / primary target is shown initially; the rest expand on demand.
    expect(firstCard.find('.deploy-grid').findAll('.deploy-target')).toHaveLength(1);
    const moreBtn = firstCard.findAll('button').find((b) => b.text().includes('选择部署范围'))!;
    expect(moreBtn.text()).toContain('还有 3 个');
    await moreBtn.trigger('click');
    expect(firstCard.find('.deploy-grid').findAll('.deploy-target')).toHaveLength(4);
    expect(firstCard.find('.mcp-actions').text()).toContain('探测');
    expect(firstCard.find('.mcp-actions').text()).toContain('删除');
    expect(firstCard.find('.deploy-grid').text()).not.toContain('删除');

    const probeBtn = firstCard.findAll('button').find((b) => b.text().includes('探测'))!;
    await probeBtn.trigger('click');
    await flushPromises();

    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'probe', { name: 'context7' });
    expect(firstCard.find('.probe-chip.ok').text()).toContain('HTTP 200 · 38ms');
  });

  it('lists blocking placements before removal, removes from all hosts on request, and supports undo', async () => {
    const data = fixture();
    vi.mocked(dashboardApi.resources).mockResolvedValue(data);
    vi.mocked(dashboardApi.resourceAction).mockResolvedValue({ ok: true });
    const wrapper = mount(McpPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const firstCard = wrapper.find('.mcp-card');
    await firstCard.findAll('button').find((b) => b.text().includes('删除'))!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('直接删除会被阻止');
    expect(wrapper.text()).toContain('Claude 用户');
    await wrapper.findAll('button').find((b) => b.text() === '从所有宿主移除并删除')!.trigger('click');
    await flushPromises();

    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'undeploy', { name: 'context7', host: 'claude-code', scope: 'user' });
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'remove', { name: 'context7' });

    const toasts = useToast().toasts;
    const undo = toasts[toasts.length - 1]?.action;
    expect(undo?.label).toBe('撤销');
    await undo?.run();
    await flushPromises();
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'add', expect.objectContaining({ name: 'context7' }));
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('mcp', 'deploy', { name: 'context7', host: 'claude-code', scope: 'user' });
  });
});
