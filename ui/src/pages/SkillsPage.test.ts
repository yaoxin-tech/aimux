import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h } from 'vue';
import SkillsPage from './SkillsPage.vue';
import AppToastHost from '@/components/base/AppToastHost.vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import type { ResourcesResponse } from '@/api/types';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    resources: vi.fn(),
    resourceAction: vi.fn(),
    skillParseForm: vi.fn(),
    createAction: vi.fn(),
    projectSkillProjects: vi.fn(),
    projectSkills: vi.fn(),
    projectSkillAction: vi.fn(),
  },
}));

function makeFixture(): ResourcesResponse {
  return {
    ok: true,
    generatedAt: '2026-12-18T00:00:00.000Z',
    projectDir: 'D:\\work',
    skills: {
      hosts: ['claude-code', 'cursor', 'kimi'],
      library: [
        {
          name: 'aimux-token-saver', title: 'aimux token-saver', description: '压缩冗长终端输出', dir: 'C:\\tmp\\skills\\aimux-token-saver',
          hosts: { 'claude-code': true }, content: '# aimux token-saver', origin: 'builtin',
        },
        {
          name: 'plugin-helper', title: 'Plugin Helper', description: '插件随带技能', dir: 'C:\\tmp\\skills\\plugin-helper',
          hosts: {}, content: '# Plugin Helper', origin: 'plugin', sourcePlugin: 'demo-plugin',
        },
        {
          name: 'pdf-tools', title: 'PDF 工具', description: '处理 PDF 文档', dir: 'C:\\tmp\\skills\\pdf-tools',
          hosts: { cursor: true, kimi: true }, content: '# PDF 工具', origin: 'custom',
        },
      ],
      discover: [
        { name: 'aimux-flow-runner', title: 'Flow Runner', description: '内置流程模板', source: '内置', origin: 'builtin', dir: 'C:\\tpl\\aimux-flow-runner' },
      ],
    },
    mcp: { hosts: [], library: [], inventory: [] },
    prompts: { library: [], targets: { rule: [], command: [] } },
  } as unknown as ResourcesResponse;
}

const Harness = defineComponent({
  components: { SkillsPage, AppToastHost },
  render() {
    return h('div', [h(SkillsPage), h(AppToastHost)]);
  },
});

describe('SkillsPage', () => {
  let wrapper: VueWrapper | null = null;
  let confirmSpy: ReturnType<typeof spyConfirm>;

  function spyConfirm() {
    return vi.spyOn(window, 'confirm').mockReturnValue(true);
  }

  function mountPage() {
    wrapper = mount(Harness, { global: { stubs: { teleport: true } } });
    return wrapper;
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    sessionStorage.clear();
    useToast().clear();
    vi.clearAllMocks();
    confirmSpy = spyConfirm();
    vi.mocked(dashboardApi.resources).mockResolvedValue(makeFixture());
    vi.mocked(dashboardApi.resourceAction).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.createAction).mockResolvedValue({ ok: true });
    vi.mocked(dashboardApi.projectSkillProjects).mockResolvedValue({
      ok: true, current: 'D:\\work', projects: [{ dir: 'D:\\work', label: 'work', sources: ['启动目录'], isChild: false }],
    });
    vi.mocked(dashboardApi.skillParseForm).mockResolvedValue({
      ok: true, pure: true, form: { title: 'PDF 工具', description: '处理 PDF 文档', when: '合并 PDF', steps: '读取文件', notes: '', example: '' },
    });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    confirmSpy.mockRestore();
  });

  it('groups library skills into builtin, plugin, and custom sections and shows project tab badge', async () => {
    const w = mountPage();
    await flushPromises();

    const sections = w.findAll('.origin-section');
    expect(sections.map((s) => s.attributes('data-origin'))).toEqual(['builtin', 'plugin', 'custom']);
    expect(sections[1].text()).toContain('插件 · demo-plugin');
    expect(w.findAll('.scope-tabs .tab-count').map((el) => el.text())).toEqual(['3', '1']);
    expect(w.findAll('.discover-row')).toHaveLength(0);
    await w.find('.discover-head').trigger('click');
    expect(w.findAll('.discover-row')).toHaveLength(1);
  });

  it('confirms before uninstalling from a host pill and offers Toast undo to reinstall', async () => {
    const w = mountPage();
    await flushPromises();

    const cursorPill = w.findAll('.host-pill').find((p) => p.text().includes('Cursor') && p.attributes('aria-pressed') === 'true')!;
    confirmSpy.mockReturnValueOnce(false);
    await cursorPill.trigger('click');
    await flushPromises();
    expect(dashboardApi.resourceAction).not.toHaveBeenCalledWith('skills', 'uninstall', expect.anything());

    confirmSpy.mockReturnValueOnce(true);
    await cursorPill.trigger('click');
    await flushPromises();
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('skills', 'uninstall', { name: 'pdf-tools', host: 'cursor' });

    const undoBtn = w.find('.toast-action');
    expect(undoBtn.exists()).toBe(true);
    expect(undoBtn.text()).toBe('撤销');
    await undoBtn.trigger('click');
    await flushPromises();
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('skills', 'install', { name: 'pdf-tools', host: 'cursor' });
  });

  it('confirms host overwrite list before deploy-all on a skill card', async () => {
    const w = mountPage();
    await flushPromises();

    const customCard = w.findAll('.skill-card').find((c) => c.text().includes('pdf-tools'))!;
    await customCard.find('.deploy-all-btn').trigger('click');
    await flushPromises();

    expect(confirmSpy).toHaveBeenCalled();
    const confirmText = confirmSpy.mock.calls[0][0] as string;
    expect(confirmText).toContain('部署到全部 3 个宿主');
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('skills', 'install', { name: 'pdf-tools', host: 'claude-code' });
    expect(dashboardApi.resourceAction).toHaveBeenCalledWith('skills', 'install', { name: 'pdf-tools', host: 'cursor' });
  });

  it('keeps other skills interactive while one skill deploy is in flight', async () => {
    let release!: (value: { ok: boolean }) => void;
    vi.mocked(dashboardApi.resourceAction).mockImplementation((_group, action) => {
      if (action === 'install') return new Promise((resolve) => { release = resolve; });
      return Promise.resolve({ ok: true });
    });
    const w = mountPage();
    await flushPromises();

    const pluginCard = w.findAll('.skill-card').find((c) => c.text().includes('plugin-helper'))!;
    const claudePill = pluginCard.findAll('.host-pill').find((p) => p.text().includes('Claude Code'))!;
    await claudePill.trigger('click');
    expect(pluginCard.find('.deploy-all-btn').attributes('disabled')).toBeDefined();

    const builtinCard = w.findAll('.skill-card').find((c) => c.text().includes('aimux-token-saver'))!;
    expect(builtinCard.find('button[aria-label="从库中删除"]').attributes('disabled')).toBeUndefined();
    release({ ok: true });
    await flushPromises();
  });

  it('syncs form and source modes both ways and blocks switching when source YAML is invalid', async () => {
    const w = mountPage();
    await flushPromises();

    const customCard = w.findAll('.skill-card').find((c) => c.text().includes('pdf-tools'))!;
    await customCard.findAll('button').find((b) => b.text() === '编辑')!.trigger('click');
    await flushPromises();

    expect(w.find('.app-dialog').exists()).toBe(true);

    // form -> source merges form edits into markdown
    await w.find('.skill-form-grid input').setValue('PDF 工具 Pro');
    await w.findAll('.mode-tabs button')[1].trigger('click');
    await flushPromises();
    const sourceArea = w.find('textarea[aria-label="SKILL.md 内容"]');
    expect((sourceArea.element as HTMLTextAreaElement).value).toContain('# PDF 工具 Pro');

    // source -> form parses markdown back into form fields
    await sourceArea.setValue(`---
name: pdf-tools
description: 新的触发描述
---

# PDF 工具 Pro

## 何时使用
- 合并 PDF
`);
    await w.findAll('.mode-tabs button')[0].trigger('click');
    await flushPromises();
    const descInput = w.findAll('.skill-form-grid input')[1];
    expect((descInput.element as HTMLInputElement).value).toBe('新的触发描述');

    // invalid source blocks switch and preserves text
    await w.findAll('.mode-tabs button')[1].trigger('click');
    await flushPromises();
    const broken = '---\nname: pdf-tools\ndescription: 未闭合\n# 标题';
    await w.find('textarea[aria-label="SKILL.md 内容"]').setValue(broken);
    await w.findAll('.mode-tabs button')[0].trigger('click');
    await flushPromises();

    expect(w.find('.skill-form-grid').exists()).toBe(false);
    expect(w.find('textarea[aria-label="SKILL.md 内容"]').exists()).toBe(true);
    expect((w.find('textarea[aria-label="SKILL.md 内容"]').element as HTMLTextAreaElement).value).toBe(broken);
    expect(w.find('.app-dialog').text()).toContain('源码解析失败');
    expect(useToast().toasts.some((t) => t.tone === 'danger' && t.title === '无法切换到表单模式')).toBe(true);
  });

  it('validates authoring id, syncs id from title until manually edited, and restores drafts', async () => {
    const w = mountPage();
    await flushPromises();

    await w.findAll('button').find((b) => b.text().includes('新建 / 导入技能'))!.trigger('click');
    await flushPromises();

    await w.findAll('.form-grid input')[1].setValue('PDF Tools');
    expect((w.find('.form-grid input').element as HTMLInputElement).value).toBe('pdf-tools');

    await w.find('.form-grid input').setValue('Bad ID');
    expect(w.find('.app-dialog').text()).toContain('调用 ID 需为小写 kebab-case');

    // Switching to raw mode syncs frontmatter name with ID until frontmatter is hand-edited.
    await w.findAll('.mode-tabs button')[1].trigger('click');
    await flushPromises();
    await w.find('.raw-fields input').setValue('raw-demo');
    expect((w.find('textarea[aria-label="新建 SKILL.md 源码"]').element as HTMLTextAreaElement).value).toContain('name: raw-demo');

    await w.find('textarea[aria-label="新建 SKILL.md 源码"]').setValue('---\nname: hand-written\ndescription: x\n---\n\n# Hand\n');
    expect((w.find('.raw-fields input').element as HTMLInputElement).value).toBe('hand-written');

    // Draft survives remount (wait past the 150ms draft debounce before unmount).
    await new Promise((r) => setTimeout(r, 220));
    w.unmount();
    const w2 = mountPage();
    await flushPromises();
    await w2.findAll('button').find((b) => b.text().includes('新建 / 导入技能'))!.trigger('click');
    await flushPromises();
    expect(w2.find('.app-dialog').text()).toContain('已恢复未提交的草稿');
    expect((w2.find('.raw-fields input').element as HTMLInputElement).value).toBe('hand-written');
    wrapper = w2;
  });
});
