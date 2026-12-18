import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import ProjectSkillsPanel from './ProjectSkillsPanel.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { ProjectSkillStatusResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    projectSkillProjects: vi.fn(),
    projectSkills: vi.fn(),
    projectSkillAction: vi.fn(),
  },
}));

const statusFixture: ProjectSkillStatusResponse = {
  ok: true,
  project: 'D:\\work\\demo',
  targets: [
    { host: 'claude-code', label: 'Claude Code', verified: true },
    { host: 'cursor', label: 'Cursor', verified: false },
  ],
  skills: [
    {
      name: 'pdf-tools', title: 'PDF Tools', description: '处理 PDF', content: '# PDF',
      targets: { 'claude-code': 'drift', cursor: 'foreign' },
    },
  ],
  hostOnly: [{ host: 'zcode', label: 'Z Code', name: 'local-only', description: '端侧新增' }],
};

describe('ProjectSkillsPanel', () => {
  let wrapper: VueWrapper | null = null;
  let confirmSpy: ReturnType<typeof spyConfirm>;

  function spyConfirm() {
    return vi.spyOn(window, 'confirm').mockReturnValue(true);
  }

  async function mountPanel(initial = '/skills?scope=project', librarySkills: Array<{ name: string; title: string; description: string; dir: string; hosts: Record<string, boolean>; content: string }> = []) {
    const router: Router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    });
    await router.push(initial);
    await router.isReady();
    wrapper = mount(ProjectSkillsPanel, {
      props: { librarySkills },
      global: { plugins: [router], stubs: { teleport: true } },
    });
    await flushPromises();
    return { wrapper, router };
  }

  beforeEach(() => {
    useToast().clear();
    vi.clearAllMocks();
    confirmSpy = spyConfirm();
    vi.mocked(dashboardApi.projectSkillProjects).mockResolvedValue({
      ok: true,
      current: 'D:\\work\\demo',
      projects: [{ dir: 'D:\\work\\demo', label: 'work/demo', sources: ['启动目录'], isChild: false }],
    });
    vi.mocked(dashboardApi.projectSkills).mockResolvedValue(structuredClone(statusFixture));
    vi.mocked(dashboardApi.projectSkillAction).mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    confirmSpy.mockRestore();
  });

  it('uses user-friendly labels without internal jargon and exposes per-state actions', async () => {
    const { wrapper: w } = await mountPanel();

    expect(dashboardApi.projectSkills).toHaveBeenCalledWith('D:\\work\\demo');
    expect(w.text()).toContain('有差异');
    expect(w.text()).toContain('宿主已有同名');
    expect(w.text()).toContain('待检查');
    expect(w.text()).toContain('local-only');
    expect(w.text()).not.toContain('真身');
    expect(w.text()).not.toContain('拉回');
    expect(w.text()).not.toContain('待验证');

    await w.findAll('button').find((b) => b.text() === '重新部署')!.trigger('click');
    await flushPromises();
    expect(dashboardApi.projectSkillAction).toHaveBeenCalledWith('deploy', { project: 'D:\\work\\demo', host: 'claude-code' });

    await w.findAll('button').find((b) => b.text() === '纳入源目录')!.trigger('click');
    await flushPromises();
    expect(dashboardApi.projectSkillAction).toHaveBeenCalledWith('pull', { project: 'D:\\work\\demo', host: 'cursor', name: 'pdf-tools' });

    const statusWithDrift = structuredClone(statusFixture);
    statusWithDrift.skills[0].targets.cursor = 'drift';
    vi.mocked(dashboardApi.projectSkills).mockResolvedValue(statusWithDrift);
    await w.findAll('button').find((b) => b.text() === '刷新状态')!.trigger('click');
    await flushPromises();
    await w.findAll('button').find((b) => b.text() === '从宿主同步回库')!.trigger('click');
    await flushPromises();
    expect(dashboardApi.projectSkillAction).toHaveBeenCalledWith('pull', { project: 'D:\\work\\demo', host: 'cursor', name: 'pdf-tools' });
  });

  it('groups toolbar into filter / view / batch sections and supports host-grouped view', async () => {
    const { wrapper: w } = await mountPanel();
    const labels = w.findAll('.toolbar-group .group-label').map((el) => el.text());
    expect(labels).toEqual(['筛选', '视图', '批量操作']);

    await w.findAll('.view-switch button').find((b) => b.text() === '按宿主')!.trigger('click');
    expect(w.findAll('.host-group')).toHaveLength(2);
    expect(w.find('.host-group').text()).toContain('Claude Code');
  });

  it('confirms overwrite scope before deploy-all', async () => {
    const { wrapper: w } = await mountPanel();
    await w.findAll('button').find((b) => b.text() === '全部部署')!.trigger('click');
    await flushPromises();

    expect(confirmSpy).toHaveBeenCalled();
    expect(confirmSpy.mock.calls[0][0]).toContain('全部部署项目技能');
    expect(dashboardApi.projectSkillAction).toHaveBeenCalledWith('deploy', { project: 'D:\\work\\demo' });
  });

  it('brings a library skill into the project', async () => {
    const { wrapper: w } = await mountPanel('/skills?scope=project', [
      { name: 'global-one', title: 'Global One', description: '', dir: '', hosts: {}, content: '' },
    ]);

    await w.find('.bring-group select').setValue('global-one');
    await w.findAll('.bring-group button').find((b) => b.text() === '添加到项目')!.trigger('click');
    await flushPromises();

    expect(dashboardApi.projectSkillAction).toHaveBeenCalledWith('bring', { project: 'D:\\work\\demo', name: 'global-one' });
  });

  it('syncs project, search, and state filters to the URL query and reads initial query', async () => {
    const { wrapper: w, router } = await mountPanel('/skills?scope=project&pq=pdf&pstate=drift');
    const searchInput = w.find('input[aria-label="搜索项目技能"]');
    expect((searchInput.element as HTMLInputElement).value).toBe('pdf');
    expect((w.find('select[aria-label="按同步状态筛选"]').element as HTMLSelectElement).value).toBe('drift');

    await searchInput.setValue('tools');
    await flushPromises();
    await w.find('select[aria-label="按同步状态筛选"]').setValue('all');
    await flushPromises();
    expect(router.currentRoute.value.query.pq).toBe('tools');
    expect(router.currentRoute.value.query.pstate).toBeUndefined();
  });
});
