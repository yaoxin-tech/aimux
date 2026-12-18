import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PromptsPage from './PromptsPage.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { ResourcesResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    resources: vi.fn(),
    projectSkillProjects: vi.fn(),
    resourceAction: vi.fn(),
  },
}));

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirm: vi.fn().mockResolvedValue(true) }),
}));

function fixture(): ResourcesResponse {
  return {
    ok: true,
    generatedAt: '2026-12-18T00:00:00.000Z',
    projectDir: 'D:\\work\\alpha',
    skills: { hosts: [], library: [], discover: [] },
    mcp: { hosts: [], library: [], inventory: [] },
    prompts: {
      library: [
        {
          name: 'review-rule', kind: 'rule', description: '代码审查规范',
          body: '# 审查要点\n\n- 检查 **边界条件**\n- 禁止 `<script>alert(1)</script>` 与 [外链](javascript:alert(1))\n\n```js\nconst a = 1 < 2;\n```',
          placements: [{ name: 'review-rule', host: 'claude-code', scope: 'user', projectDir: '' }],
        },
        {
          name: 'ship-cmd', kind: 'command', description: '发布检查',
          body: '## 步骤\n1. 跑测试',
          placements: [],
        },
      ],
      targets: {
        rule: [
          { host: 'claude-code', scope: 'user', label: 'Claude 用户', type: 'marker' },
          { host: 'claude-code', scope: 'project', label: 'Claude 项目', type: 'marker' },
          { host: 'cursor', scope: 'project', label: 'Cursor 项目', type: 'mdc' },
        ],
        command: [
          { host: 'claude-code', scope: 'user', label: 'Claude 用户', type: 'file' },
          { host: 'claude-code', scope: 'project', label: 'Claude 项目', type: 'file' },
        ],
      },
    },
  } as ResourcesResponse;
}

describe('PromptsPage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useToast().clear();
    vi.mocked(dashboardApi.resources).mockResolvedValue(fixture());
    vi.mocked(dashboardApi.projectSkillProjects).mockResolvedValue({
      ok: true,
      current: 'D:\\work\\alpha',
      projects: [
        { dir: 'D:\\work\\alpha', label: 'alpha', sources: [], isChild: false },
        { dir: 'D:\\work\\beta', label: 'beta', sources: [], isChild: false },
      ],
    });
    vi.mocked(dashboardApi.resourceAction).mockResolvedValue({ ok: true });
  });

  it('renders XSS-safe Markdown preview with user/project file hints', async () => {
    const wrapper = mount(PromptsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const card = wrapper.findAll('.prompt-card')[0];
    const preview = card.find('.markdown-preview');
    expect(preview.find('h1').text()).toBe('审查要点');
    expect(preview.find('strong').text()).toBe('边界条件');
    expect(preview.find('script').exists()).toBe(false);
    expect(preview.html()).toContain('&lt;script&gt;');
    expect(preview.find('a').exists()).toBe(false);
    expect(card.find('.preview-meta').text()).toContain('.claude');
    expect(card.find('.preview-meta').text()).toContain('CLAUDE.md');
  });

  it('switches nearby project target from the project view and batch-deploys selected prompts', async () => {
    const wrapper = mount(PromptsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    await wrapper.findAll('.view-switch button').find((b) => b.text().includes('按项目'))!.trigger('click');
    await flushPromises();
    const betaCard = wrapper.findAll('.project-card').find((c) => c.text().includes('beta'));
    expect(betaCard, 'project view should list beta').toBeTruthy();
    await betaCard!.findAll('button').find((b) => b.text() === '设为当前项目')!.trigger('click');
    await flushPromises();

    expect((wrapper.find('select[aria-label="项目级目标目录"]').element as HTMLSelectElement).value).toBe('D:\\work\\beta');

    await wrapper.find('input[aria-label="选择 review-rule"]').setValue(true);
    await wrapper.find('input[aria-label="选择 ship-cmd"]').setValue(true);
    await flushPromises();
    expect(wrapper.find('.batch-row').exists(), 'batch row should be visible').toBe(true);
    expect(wrapper.find('.batch-row').text()).toContain('已选 2 项');
    await wrapper.findAll('button').find((b) => b.text() === '批量部署')!.trigger('click');
    await flushPromises();

    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'deploy', expect.objectContaining({
      name: 'review-rule', projectDir: 'D:\\work\\beta',
    }));
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'deploy', expect.objectContaining({
      name: 'ship-cmd', projectDir: 'D:\\work\\beta',
    }));
  });

  it('warns about active placements before removal and restores via Toast undo', async () => {
    const wrapper = mount(PromptsPage, { global: { stubs: { teleport: true } } });
    await flushPromises();

    const card = wrapper.findAll('.prompt-card')[0];
    await card.findAll('button').find((b) => b.text().includes('删除'))!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('当前仍部署在 1 个位置');
    await wrapper.findAll('button').find((b) => b.text() === '从所有宿主移除并删除')!.trigger('click');
    await flushPromises();

    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'undeploy', { name: 'review-rule', host: 'claude-code', scope: 'user', projectDir: 'D:\\work\\alpha' });
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'remove', { name: 'review-rule' });

    const toasts = useToast().toasts;
    const undo = toasts[toasts.length - 1]?.action;
    expect(undo?.label).toBe('撤销');
    await undo?.run();
    await flushPromises();
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'add', expect.objectContaining({ name: 'review-rule', kind: 'rule' }));
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('prompts', 'deploy', { name: 'review-rule', host: 'claude-code', scope: 'user', projectDir: 'D:\\work\\alpha' });
  });
});
