<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { ProjectSkillProjectsResponse, PromptItem, PromptPlacement, PromptTarget, ResourcesResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useHostLabels } from '@/composables/useHostLabels';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast } from '@/composables/useToast';
import { syncQueryRef } from '@/composables/useUrlQuery';
import PromptEditorDialog, { type PromptSavePayload } from '@/features/prompts/PromptEditorDialog.vue';
import { renderMarkdown } from '@/features/prompts/markdown';

type KindFilter = 'all' | 'rule' | 'command';
type ViewMode = 'by-prompt' | 'by-project';

const resources = ref<ResourcesResponse | null>(null);
const projectsData = ref<ProjectSkillProjectsResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const pending = reactive(new Set<string>());
const search = ref('');
const kindFilter = ref<KindFilter>('all');
const viewMode = ref<ViewMode>('by-prompt');
const selectedProject = ref('');
const manualProject = ref('');
const editorOpen = ref(false);
const editingPrompt = ref<PromptItem | null>(null);
const removeTarget = ref<PromptItem | null>(null);
const projectHint = ref('');
const selectedNames = reactive(new Set<string>());
const batchTargetKey = ref('claude-code:project');
const batchRunning = ref(false);
const batchErrors = ref<string[]>([]);
const { confirm } = useConfirm();
const { hostLabel } = useHostLabels();
const toast = useToast();

syncQueryRef('q', search);
syncQueryRef('kind', kindFilter, { allowed: ['all', 'rule', 'command'], defaultValue: 'all' });
syncQueryRef('view', viewMode, { allowed: ['by-prompt', 'by-project'], defaultValue: 'by-prompt' });
syncQueryRef('project', selectedProject);

const promptData = computed(() => resources.value?.prompts || { library: [], targets: { rule: [], command: [] } });
const defaultProjectDir = computed(() => resources.value?.projectDir || '');
const effectiveProjectDir = computed(() => selectedProject.value || defaultProjectDir.value);
const hasExplicitProject = computed(() => Boolean(selectedProject.value));
const isDesktopShell = computed(() => typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__));

function isPending(key: string) {
  return pending.has(key);
}

function isPromptBusy(name: string) {
  return [...pending].some((key) => key === `save:${name}` || key === `remove:${name}` || key === `remove-all:${name}` || key.startsWith(`deploy:${name}:`));
}

const filteredPrompts = computed(() => {
  const q = search.value.trim().toLowerCase();
  return promptData.value.library.filter((p) => {
    if (kindFilter.value !== 'all' && p.kind !== kindFilter.value) return false;
    return !q || `${p.name} ${p.description} ${p.body}`.toLowerCase().includes(q);
  });
});

const kindCounts = computed(() => ({
  all: promptData.value.library.length,
  rule: promptData.value.library.filter((p) => p.kind === 'rule').length,
  command: promptData.value.library.filter((p) => p.kind === 'command').length,
}));

const allSelected = computed(() => filteredPrompts.value.length > 0 && filteredPrompts.value.every((p) => selectedNames.has(p.name)));

const batchTargets = computed(() => {
  const seen = new Map<string, { key: string; label: string; host: string; scope: string }>();
  for (const kind of ['rule', 'command'] as const) {
    for (const t of promptData.value.targets[kind] || []) {
      const key = `${t.host}:${t.scope}`;
      if (!seen.has(key)) {
        seen.set(key, {
          key,
          host: t.host,
          scope: t.scope,
          label: t.scope === 'project' ? `${hostLabel(t.host)} · 项目级` : t.label,
        });
      }
    }
  }
  return [...seen.values()];
});

const selectedBatchTarget = computed(() => batchTargets.value.find((t) => t.key === batchTargetKey.value) || batchTargets.value[0]);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const [res, proj] = await Promise.all([
      dashboardApi.resources(),
      dashboardApi.projectSkillProjects().catch(() => null),
    ]);
    resources.value = res;
    projectsData.value = proj;
    if (!selectedProject.value && proj?.projects.length) {
      const cwdNorm = normDir(res.projectDir);
      const match = proj.projects.find((p) => normDir(p.dir) === cwdNorm);
      if (match) selectedProject.value = match.dir;
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function targetsForKind(kind: 'rule' | 'command'): PromptTarget[] {
  return promptData.value.targets[kind] || [];
}

function targetsFor(prompt: PromptItem): PromptTarget[] {
  return targetsForKind(prompt.kind);
}

function userTargetFor(prompt: PromptItem): PromptTarget | undefined {
  const list = targetsFor(prompt);
  return list.find((t) => t.scope === 'user') || list[0];
}

function projectTargetFor(prompt: PromptItem): PromptTarget | undefined {
  const list = targetsFor(prompt);
  return list.find((t) => t.scope === 'project') || list[0];
}

function normDir(value?: string) {
  return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isDeployed(prompt: PromptItem, target: PromptTarget, projectDir = effectiveProjectDir.value) {
  return prompt.placements.some((placement) => (
    placement.host === target.host
    && placement.scope === target.scope
    && (target.scope === 'user' || !placement.projectDir || normDir(placement.projectDir) === normDir(projectDir))
  ));
}

function needsProjectHint(target: PromptTarget): boolean {
  return target.scope === 'project' && !hasExplicitProject.value && isDesktopShell.value;
}

function openNew() {
  editingPrompt.value = null;
  editorOpen.value = true;
}

function openEdit(prompt: PromptItem) {
  editingPrompt.value = prompt;
  editorOpen.value = true;
}

async function callPromptAction(action: 'add' | 'deploy' | 'undeploy' | 'remove', body: Record<string, unknown>) {
  const res = await dashboardApi.resourceAction('prompts', action, body);
  if (!res?.ok) throw new Error(res?.error || '操作失败');
  return res;
}

async function handleSave(payload: PromptSavePayload) {
  const key = `save:${payload.originalName || payload.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  try {
    const original = payload.originalName
      ? promptData.value.library.find((p) => p.name === payload.originalName)
      : undefined;
    const renamed = Boolean(original && original.name !== payload.name);
    const kindChanged = Boolean(original && original.kind !== payload.kind);
    const notes: string[] = [];

    if (original && kindChanged && payload.cleanupOldKind && original.placements.length) {
      // Must undeploy BEFORE overwriting kind: the backend resolves targets by the stored kind.
      for (const pl of original.placements) {
        await callPromptAction('undeploy', {
          name: original.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value,
        });
      }
      notes.push('已清理旧类型部署文件');
    }

    // Always write the new definition first so a failure never loses the prompt body.
    await callPromptAction('add', {
      name: payload.name,
      kind: payload.kind,
      description: payload.description,
      body: payload.body,
    });

    if (original && renamed && payload.migratePlacements && original.placements.length) {
      for (const pl of original.placements) {
        await callPromptAction('undeploy', {
          name: original.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value,
        });
        const supported = targetsForKind(payload.kind).some((t) => t.host === pl.host && t.scope === pl.scope);
        if (supported) {
          await callPromptAction('deploy', {
            name: payload.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value,
          });
        }
      }
      notes.push('已迁移部署位置');
    } else if (original && !renamed && kindChanged && payload.migratePlacements && original.placements.length) {
      for (const pl of original.placements) {
        const supported = targetsForKind(payload.kind).some((t) => t.host === pl.host && t.scope === pl.scope);
        if (supported) {
          await callPromptAction('deploy', {
            name: payload.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value,
          });
        }
      }
      notes.push('已按新类型重新部署');
    }

    if (original && renamed) {
      try {
        await callPromptAction('remove', { name: original.name });
        notes.push(`已删除旧名称「${original.name}」`);
      } catch {
        notes.push(`旧名称「${original.name}」仍有保留的部署记录，已保留旧库条目`);
      }
    }

    await load();
    editorOpen.value = false;
    editingPrompt.value = null;
    toast.success(`已保存提示词：${payload.name}`, notes.join('；') || undefined);
  } catch (err) {
    toast.error('保存提示词失败', err instanceof Error ? err.message : '操作失败');
    await load();
  } finally {
    pending.delete(key);
  }
}

function useManualProject() {
  const dir = manualProject.value.trim();
  if (!dir) return;
  selectedProject.value = dir;
  manualProject.value = '';
  projectHint.value = '';
}

async function toggleDeploy(prompt: PromptItem, target: PromptTarget, projectDir = effectiveProjectDir.value) {
  const key = `deploy:${prompt.name}:${target.host}:${target.scope}`;
  if (pending.has(key)) return;
  if (needsProjectHint(target)) {
    projectHint.value = '桌面端请先选择目标项目目录，避免写入启动目录。';
    return;
  }
  projectHint.value = '';
  const deployed = isDeployed(prompt, target, projectDir);
  pending.add(key);
  try {
    await callPromptAction(deployed ? 'undeploy' : 'deploy', {
      name: prompt.name, host: target.host, scope: target.scope, projectDir,
    });
    await load();
    if (deployed) {
      toast.success(`${prompt.name} 已在${target.label}移除部署`, undefined, {
        action: {
          label: '撤销',
          run: async () => {
            await callPromptAction('deploy', { name: prompt.name, host: target.host, scope: target.scope, projectDir }).catch(() => null);
            await load();
          },
        },
      });
    } else {
      toast.success(`${prompt.name} 已部署到${target.label}`);
    }
  } catch (err) {
    toast.error('部署操作未完成', err instanceof Error ? err.message : '操作失败');
  } finally {
    pending.delete(key);
  }
}

function targetFileHint(prompt: PromptItem, target?: PromptTarget): string {
  if (!target) return '暂无可用部署目标';
  const id = prompt.name || '<name>';
  if (target.type === 'marker') return target.scope === 'user' ? '~/.claude/CLAUDE.md（标记块）' : '<项目>/CLAUDE.md（标记块）';
  if (target.type === 'mdc') return `<项目>/.cursor/rules/${id}.mdc`;
  return target.scope === 'user' ? `~/.claude/commands/${id}.md` : `<项目>/.claude/commands/${id}.md`;
}

function placementFileHint(prompt: PromptItem, pl: PromptPlacement): string {
  const target = targetsFor(prompt).find((t) => t.host === pl.host && t.scope === pl.scope);
  if (!target) return pl.projectDir || '未知位置';
  if (target.type === 'marker') {
    if (target.scope === 'user') return '~/.claude/CLAUDE.md（标记块）';
    return `${pl.projectDir || '<项目>'}/CLAUDE.md（标记块）`;
  }
  if (target.type === 'mdc') return `${pl.projectDir || '<项目>'}/.cursor/rules/${prompt.name}.mdc`;
  return target.scope === 'user' ? `~/.claude/commands/${prompt.name}.md` : `${pl.projectDir || '<项目>'}/.claude/commands/${prompt.name}.md`;
}

async function doRemove(prompt: PromptItem, includeUndeploy: boolean) {
  const key = includeUndeploy ? `remove-all:${prompt.name}` : `remove:${prompt.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  const backup = {
    name: prompt.name, kind: prompt.kind, description: prompt.description, body: prompt.body,
    placements: prompt.placements.map((p) => ({ ...p })),
  };
  try {
    if (includeUndeploy) {
      for (const pl of backup.placements) {
        await callPromptAction('undeploy', {
          name: prompt.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value,
        });
      }
    }
    await callPromptAction('remove', { name: prompt.name });
    removeTarget.value = null;
    selectedNames.delete(prompt.name);
    await load();
    toast.success(`已删除提示词：${prompt.name}`, undefined, {
      action: {
        label: '撤销',
        run: async () => {
          try {
            await callPromptAction('add', { name: backup.name, kind: backup.kind, description: backup.description, body: backup.body });
            for (const pl of backup.placements) {
              await callPromptAction('deploy', { name: backup.name, host: pl.host, scope: pl.scope, projectDir: pl.projectDir || effectiveProjectDir.value }).catch(() => null);
            }
            await load();
            toast.success(`已恢复提示词：${backup.name}`);
          } catch (err) {
            toast.error('撤销失败', err instanceof Error ? err.message : '操作失败');
          }
        },
      },
    });
  } catch (err) {
    removeTarget.value = null;
    toast.error('删除提示词失败', err instanceof Error ? err.message : '操作失败');
  } finally {
    pending.delete(key);
  }
}

function toggleSelect(name: string) {
  if (selectedNames.has(name)) selectedNames.delete(name);
  else selectedNames.add(name);
}

function toggleSelectAll() {
  if (allSelected.value) {
    for (const p of filteredPrompts.value) selectedNames.delete(p.name);
  } else {
    for (const p of filteredPrompts.value) selectedNames.add(p.name);
  }
}

async function batchDeploy(undeploy = false) {
  const target = selectedBatchTarget.value;
  if (!target || !selectedNames.size || batchRunning.value) return;
  if (target.scope === 'project' && !hasExplicitProject.value && isDesktopShell.value) {
    projectHint.value = '批量操作前请先选择目标项目目录。';
    return;
  }
  const ok = await confirm({
    title: undeploy ? `批量移除 ${selectedNames.size} 个提示词的部署？` : `批量部署 ${selectedNames.size} 个提示词？`,
    description: `目标：${target.label}${target.scope === 'project' ? `（${effectiveProjectDir.value}）` : ''}。不支持该目标的提示词会自动跳过。`,
    confirmLabel: undeploy ? '确认批量移除' : '确认批量部署',
    tone: undeploy ? 'warning' : 'primary',
  });
  if (!ok) return;

  batchRunning.value = true;
  batchErrors.value = [];
  let succeeded = 0;
  let skipped = 0;
  const chosen = promptData.value.library.filter((p) => selectedNames.has(p.name));
  try {
    for (const prompt of chosen) {
      const t = targetsFor(prompt).find((item) => item.host === target.host && item.scope === target.scope);
      if (!t) {
        skipped += 1;
        continue;
      }
      const deployed = isDeployed(prompt, t);
      if (undeploy ? !deployed : deployed) {
        skipped += 1;
        continue;
      }
      try {
        await callPromptAction(undeploy ? 'undeploy' : 'deploy', {
          name: prompt.name, host: t.host, scope: t.scope, projectDir: effectiveProjectDir.value,
        });
        succeeded += 1;
      } catch (err) {
        batchErrors.value.push(`${prompt.name}：${err instanceof Error ? err.message : '失败'}`);
      }
    }
    await load();
    if (batchErrors.value.length) {
      toast.warning(`批量${undeploy ? '移除' : '部署'}完成：成功 ${succeeded} 个，跳过 ${skipped} 个，失败 ${batchErrors.value.length} 个`);
    } else {
      toast.success(`批量${undeploy ? '移除' : '部署'}完成：成功 ${succeeded} 个${skipped ? `，跳过 ${skipped} 个` : ''}`);
    }
  } finally {
    batchRunning.value = false;
  }
}

interface ProjectGroup {
  key: string;
  label: string;
  dir: string;
  rows: Array<{ prompt: PromptItem; placement: PromptPlacement }>;
}

const projectGroups = computed<ProjectGroup[]>(() => {
  const map = new Map<string, ProjectGroup>();
  map.set('__user__', { key: '__user__', label: '用户级（全局配置）', dir: '', rows: [] });
  for (const p of projectsData.value?.projects || []) {
    const key = normDir(p.dir);
    if (!map.has(key)) map.set(key, { key, label: p.label, dir: p.dir, rows: [] });
  }
  for (const prompt of promptData.value.library) {
    for (const pl of prompt.placements) {
      const key = pl.scope === 'user' ? '__user__' : normDir(pl.projectDir || defaultProjectDir.value);
      if (!map.has(key)) {
        map.set(key, { key, label: key === '__user__' ? '用户级（全局配置）' : pl.projectDir || defaultProjectDir.value, dir: pl.projectDir || '', rows: [] });
      }
      map.get(key)!.rows.push({ prompt, placement: pl });
    }
  }
  return [...map.values()].filter((g) => g.key === '__user__' || g.rows.length > 0 || g.dir);
});

function selectProjectGroup(group: ProjectGroup) {
  if (group.key === '__user__') return;
  selectedProject.value = group.dir;
  viewMode.value = 'by-prompt';
  toast.info(`已切换目标项目：${group.label}`, '现在可对提示词执行项目级部署');
}

function removePlacement(prompt: PromptItem, placement: PromptPlacement) {
  const target = targetsFor(prompt).find((t) => t.host === placement.host && t.scope === placement.scope);
  if (!target) {
    toast.warning('当前类型不支持该部署目标', '该记录可能来自旧类型，可在编辑提示词时选择「清理旧类型已部署文件」');
    return;
  }
  return toggleDeploy(prompt, target, placement.projectDir || effectiveProjectDir.value);
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="提示词" description="常驻规则写入标记块或 .mdc，斜杠命令部署为独立命令文件；支持用户级与项目级目标。">
    <template #actions>
      <AppButton variant="primary" size="sm" @click="openNew"><AppIcon name="plus" :size="13" />新建提示词</AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="loadError" tone="danger" title="加载失败" :description="loadError" />

  <AppSkeleton v-if="loading && !resources" variant="rows" :count="3" />
  <AppEmptyState v-else-if="!promptData.library.length" class="card" title="提示词库为空" description="新建常驻规则或斜杠命令，再部署到对应宿主。">
    <AppButton variant="primary" @click="openNew">新建提示词</AppButton>
  </AppEmptyState>

  <template v-else>
    <section class="card toolbar-card" aria-label="提示词筛选与视图">
      <div class="filter-row">
        <div class="search-box">
          <AppIcon name="search" :size="14" />
          <input v-model="search" type="search" placeholder="搜索名称、描述或正文…" aria-label="搜索提示词" />
        </div>
        <div class="kind-filter" role="radiogroup" aria-label="按类型筛选">
          <button
            v-for="opt in ([
              { key: 'all', label: '全部' },
              { key: 'rule', label: '常驻规则' },
              { key: 'command', label: '斜杠命令' },
            ] as Array<{ key: KindFilter; label: string }>)"
            :key="opt.key"
            type="button"
            role="radio"
            :aria-checked="kindFilter === opt.key"
            :class="{ active: kindFilter === opt.key }"
            @click="kindFilter = opt.key"
          >{{ opt.label }}<span class="num">{{ kindCounts[opt.key] }}</span></button>
        </div>
        <div class="view-switch" role="radiogroup" aria-label="查看方式">
          <button type="button" role="radio" :aria-checked="viewMode === 'by-prompt'" :class="{ active: viewMode === 'by-prompt' }" @click="viewMode = 'by-prompt'">按提示词</button>
          <button type="button" role="radio" :aria-checked="viewMode === 'by-project'" :class="{ active: viewMode === 'by-project' }" @click="viewMode = 'by-project'">按项目查看</button>
        </div>
      </div>

      <div v-if="viewMode === 'by-prompt'" class="batch-row">
        <label class="select-all">
          <input type="checkbox" :checked="allSelected" aria-label="全选当前筛选提示词" @change="toggleSelectAll" />
          <span>全选（已选 {{ selectedNames.size }} 项）</span>
        </label>
        <template v-if="selectedNames.size">
          <label class="batch-field">
            <span>批量目标</span>
            <select v-model="batchTargetKey" aria-label="批量部署目标">
              <option v-for="t in batchTargets" :key="t.key" :value="t.key">{{ t.label }}</option>
            </select>
          </label>
          <label v-if="selectedBatchTarget?.scope === 'project'" class="batch-field grow">
            <span>目标项目</span>
            <select v-model="selectedProject" aria-label="批量目标项目">
              <option value="">未指定（默认：{{ defaultProjectDir }}）</option>
              <option v-for="item in projectsData?.projects || []" :key="item.dir" :value="item.dir">{{ item.isChild ? '└ ' : '' }}{{ item.label }} — {{ item.dir }}</option>
              <option v-if="selectedProject && !(projectsData?.projects || []).some((p) => p.dir === selectedProject)" :value="selectedProject">手动目录 — {{ selectedProject }}</option>
            </select>
          </label>
          <AppButton size="sm" variant="primary" :loading="batchRunning" @click="batchDeploy(false)">批量部署</AppButton>
          <AppButton size="sm" variant="secondary" :disabled="batchRunning" @click="batchDeploy(true)">批量移除部署</AppButton>
          <AppButton size="sm" variant="ghost" :disabled="batchRunning" @click="selectedNames.clear()">取消选择</AppButton>
        </template>
      </div>
      <p v-if="projectHint && viewMode === 'by-prompt'" class="project-hint" role="alert"><AppIcon name="alert" :size="12" />{{ projectHint }}</p>
    </section>

    <AppEmptyState v-if="viewMode === 'by-prompt' && !filteredPrompts.length" class="card" icon="search" title="没有匹配的提示词" description="调整搜索词或类型筛选后再试。">
      <AppButton size="sm" @click="search = ''; kindFilter = 'all'">清空筛选</AppButton>
    </AppEmptyState>

    <section v-else-if="viewMode === 'by-prompt'" class="prompt-list">
      <article v-for="prompt in filteredPrompts" :key="prompt.name" class="card prompt-card" :class="{ selected: selectedNames.has(prompt.name) }">
        <header>
          <div class="prompt-heading">
            <div class="title-line">
              <label class="row-check" :title="`选择 ${prompt.name} 进行批量部署`">
                <input type="checkbox" :checked="selectedNames.has(prompt.name)" :aria-label="`选择 ${prompt.name}`" @change="toggleSelect(prompt.name)" />
              </label>
              <h2>{{ prompt.name }}</h2>
              <AppBadge :tone="prompt.kind === 'rule' ? 'info' : 'neutral'">{{ prompt.kind === 'rule' ? '常驻规则' : '斜杠命令' }}</AppBadge>
              <AppBadge v-if="prompt.placements.length" tone="success" variant="outline">已部署 {{ prompt.placements.length }} 处</AppBadge>
            </div>
            <p>{{ prompt.description || '暂无描述' }}</p>
          </div>
          <div class="card-actions">
            <AppButton size="sm" variant="secondary" :disabled="isPromptBusy(prompt.name)" @click="openEdit(prompt)"><AppIcon name="edit" :size="12" />编辑</AppButton>
            <AppButton size="sm" variant="ghost" class="danger-text" :disabled="isPromptBusy(prompt.name)" @click="removeTarget = prompt"><AppIcon name="trash" :size="12" />删除</AppButton>
          </div>
        </header>

        <div class="deploy-section">
          <div class="deploy-project-picker">
            <span class="picker-label">项目级目标</span>
            <select v-model="selectedProject" aria-label="项目级目标目录">
              <option value="">未指定（默认：{{ defaultProjectDir }}）</option>
              <option v-for="item in projectsData?.projects || []" :key="item.dir" :value="item.dir">
                {{ item.isChild ? '└ ' : '' }}{{ item.label }} — {{ item.dir }}
              </option>
              <option v-if="selectedProject && !(projectsData?.projects || []).some((p) => p.dir === selectedProject)" :value="selectedProject">
                手动目录 — {{ selectedProject }}
              </option>
            </select>
            <input v-model="manualProject" class="mono manual-input" placeholder="或粘贴路径回车" aria-label="手动指定项目目录" @keyup.enter="useManualProject" />
          </div>
          <div class="deploy-buttons">
            <div v-for="target in targetsFor(prompt)" :key="`${target.host}-${target.scope}`" class="deploy-target-wrap">
              <div class="deploy-target" :title="targetFileHint(prompt, target)">
                <span class="target-name">
                  {{ target.scope === 'project' ? hostLabel(target.host) : target.label }}
                  <AppBadge v-if="target.scope === 'project'" tone="info" variant="outline">项目</AppBadge>
                </span>
                <AppButton
                  size="sm"
                  :variant="isDeployed(prompt, target) ? 'secondary' : 'primary'"
                  :loading="isPending(`deploy:${prompt.name}:${target.host}:${target.scope}`)"
                  @click="toggleDeploy(prompt, target)"
                >{{ isDeployed(prompt, target) ? '移除部署' : '部署' }}</AppButton>
              </div>
              <span v-if="needsProjectHint(target)" class="nearby-hint" role="alert">请先选择目标项目</span>
            </div>
            <span v-if="!targetsFor(prompt).length" class="muted-text">该类型暂无可用部署目标</span>
          </div>
        </div>

        <details class="body-preview">
          <summary><AppIcon name="chevron-right" :size="12" class="summary-icon" />查看 Markdown 预览、源码与落盘位置</summary>
          <div class="preview-meta">
            <span>用户级落盘：<code class="mono">{{ targetFileHint(prompt, userTargetFor(prompt)) }}</code></span>
            <span>项目级落盘：<code class="mono">{{ targetFileHint(prompt, projectTargetFor(prompt)) }}</code></span>
          </div>
          <div class="markdown-preview" v-html="renderMarkdown(prompt.body)" />
          <pre class="raw-body">{{ prompt.body }}</pre>
        </details>
      </article>
    </section>

    <section v-else class="project-view">
      <p class="view-desc">按项目汇总各宿主中已部署的提示词；点击「设为当前项目」后可回到「按提示词」批量部署。</p>
      <div class="project-grid">
        <article v-for="group in projectGroups" :key="group.key" class="card project-card">
          <header>
            <div>
              <h3><AppIcon :name="group.key === '__user__' ? 'hosts' : 'folder'" :size="14" />{{ group.label }}</h3>
              <p v-if="group.dir" class="mono project-dir">{{ group.dir }}</p>
            </div>
            <div class="project-card-actions">
              <AppBadge :tone="group.rows.length ? 'success' : 'neutral'" variant="outline">{{ group.rows.length }} 项部署</AppBadge>
              <AppButton v-if="group.key !== '__user__'" size="sm" variant="secondary" @click="selectProjectGroup(group)">设为当前项目</AppButton>
            </div>
          </header>
          <p v-if="!group.rows.length" class="empty-group">该项目暂无已部署的提示词。</p>
          <ul v-else class="placement-list">
            <li v-for="row in group.rows" :key="`${row.prompt.name}-${row.placement.host}-${row.placement.scope}`">
              <div class="placement-info">
                <div>
                  <strong>{{ row.prompt.name }}</strong>
                  <AppBadge :tone="row.prompt.kind === 'rule' ? 'info' : 'neutral'" variant="outline">{{ row.prompt.kind === 'rule' ? '规则' : '命令' }}</AppBadge>
                  <span class="placement-host">{{ hostLabel(row.placement.host) }} · {{ row.placement.scope === 'user' ? '用户级' : '项目级' }}</span>
                </div>
                <code class="mono placement-file">{{ placementFileHint(row.prompt, row.placement) }}</code>
              </div>
              <AppButton size="sm" variant="ghost" :loading="isPending(`deploy:${row.prompt.name}:${row.placement.host}:${row.placement.scope}`)" @click="removePlacement(row.prompt, row.placement)">
                移除部署
              </AppButton>
            </li>
          </ul>
        </article>
      </div>
    </section>
  </template>

  <p v-if="batchErrors.length" class="batch-errors" role="alert">
    <strong>批量操作部分失败：</strong>{{ batchErrors.join('；') }}
  </p>

  <PromptEditorDialog
    v-model="editorOpen"
    :prompt="editingPrompt"
    :existing-names="promptData.library.map((p) => p.name)"
    :targets="promptData.targets"
    :saving="editingPrompt ? isPending(`save:${editingPrompt.name}`) : [...pending].some((k) => k.startsWith('save:'))"
    @save="handleSave"
  />

  <AppDialog :model-value="Boolean(removeTarget)" title="删除提示词" width="520px" :close-on-overlay="false" :busy="Boolean(removeTarget && (isPending(`remove:${removeTarget.name}`) || isPending(`remove-all:${removeTarget.name}`)))" @update:model-value="!$event && (removeTarget = null)">
    <div v-if="removeTarget" class="remove-body">
      <p>将删除库内提示词「<strong>{{ removeTarget.name }}</strong>」。删除后可通过 Toast「撤销」恢复。</p>
      <template v-if="removeTarget.placements.length">
        <p class="warn-text"><AppIcon name="alert" :size="13" />当前仍部署在 {{ removeTarget.placements.length }} 个位置：</p>
        <ul class="remove-list">
          <li v-for="pl in removeTarget.placements" :key="`${pl.host}:${pl.scope}:${pl.projectDir || ''}`">
            <strong>{{ hostLabel(pl.host) }} · {{ pl.scope === 'user' ? '用户级' : '项目级' }}</strong>
            <code class="mono">{{ placementFileHint(removeTarget, pl) }}</code>
          </li>
        </ul>
      </template>
    </div>
    <template #footer>
      <AppButton @click="removeTarget = null">取消</AppButton>
      <AppButton
        v-if="removeTarget?.placements.length"
        variant="danger"
        :loading="isPending(`remove-all:${removeTarget.name}`)"
        @click="doRemove(removeTarget, true)"
      >从所有宿主移除并删除</AppButton>
      <AppButton
        v-else
        variant="danger"
        :loading="Boolean(removeTarget && isPending(`remove:${removeTarget.name}`))"
        @click="removeTarget && doRemove(removeTarget, false)"
      >确认删除</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.toolbar-card { display: grid; gap: 10px; padding: 12px 14px; margin-bottom: 14px; }
.filter-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.search-box { display: flex; align-items: center; gap: 7px; flex: 1 1 240px; max-width: 340px; height: 30px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); }
.search-box input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text-primary); font-size: 12px; }
.kind-filter, .view-switch { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.kind-filter button, .view-switch button { display: inline-flex; align-items: center; gap: 5px; min-height: 24px; padding: 0 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.kind-filter button.active, .view-switch button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); font-weight: 600; }
.kind-filter .num { color: var(--text-muted); font-size: 10.5px; }

.batch-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border-default); }
.select-all { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.batch-field { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 11.5px; }
.batch-field.grow { flex: 1 1 260px; }
.batch-field select { height: 28px; max-width: 100%; padding: 0 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 11.5px; }
.project-hint { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--warning); font-size: 11.5px; }

.prompt-list { display: grid; gap: 10px; }
.prompt-card { padding: 14px 16px; }
.prompt-card.selected { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.prompt-card > header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.title-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.row-check { display: inline-flex; align-items: center; cursor: pointer; }
.prompt-card h2 { margin: 0; font-size: 14px; }
.prompt-card header p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; }
.card-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.danger-text { color: var(--danger); }

.deploy-section { display: grid; gap: 8px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border-default); }
.deploy-project-picker { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 11.5px; color: var(--text-secondary); }
.deploy-project-picker select { flex: 1 1 260px; min-width: 0; height: 27px; padding: 0 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 11.5px; }
.manual-input { flex: 0 1 180px; height: 27px; padding: 0 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 11px; }
.deploy-buttons { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 8px; }
.deploy-target-wrap { display: grid; gap: 3px; }
.deploy-target { display: flex; align-items: center; gap: 8px; padding: 4px 5px 4px 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; }
.target-name { display: inline-flex; align-items: center; gap: 5px; }
.nearby-hint { padding-left: 4px; color: var(--warning); font-size: 10.5px; }
.muted-text { color: var(--text-muted); font-size: 11.5px; }

.body-preview { margin-top: 10px; color: var(--text-secondary); font-size: 12px; }
.body-preview summary { display: inline-flex; align-items: center; gap: 4px; padding: 3px 6px; margin-left: -6px; border-radius: var(--radius-sm); color: var(--text-muted); font-size: 11.5px; cursor: pointer; list-style: none; }
.body-preview summary::-webkit-details-marker { display: none; }
.body-preview summary:hover { background: var(--bg-hover); color: var(--accent); }
.body-preview[open] .summary-icon { transform: rotate(90deg); }
.preview-meta { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 8px; color: var(--text-muted); font-size: 11px; }
.markdown-preview { margin-top: 8px; padding: 12px 14px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12.5px; line-height: 1.65; color: var(--text-primary); }
.markdown-preview :deep(h1), .markdown-preview :deep(h2), .markdown-preview :deep(h3) { margin: 10px 0 6px; font-size: 14px; }
.markdown-preview :deep(p) { margin: 6px 0; }
.markdown-preview :deep(pre) { padding: 10px; border-radius: var(--radius-sm); background: var(--bg-subtle); overflow: auto; font-size: 11.5px; }
.markdown-preview :deep(code) { padding: 1px 4px; border-radius: 3px; background: var(--bg-subtle); font-family: var(--font-mono); font-size: 11.5px; }
.markdown-preview :deep(blockquote) { margin: 8px 0; padding: 4px 10px; border-left: 3px solid var(--accent); background: var(--bg-subtle); color: var(--text-secondary); }
.raw-body { max-height: 220px; overflow: auto; margin: 8px 0 0; padding: 10px 12px; border: 1px dashed var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); white-space: pre-wrap; overflow-wrap: anywhere; font-size: 11px; line-height: 1.55; }

.view-desc { margin: 0 0 10px; color: var(--text-secondary); font-size: 12px; }
.project-grid { display: grid; gap: 12px; }
.project-card { padding: 14px 16px; }
.project-card > header { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.project-card h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13.5px; }
.project-dir { margin: 3px 0 0; color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.project-card-actions { display: flex; align-items: center; gap: 8px; }
.empty-group { margin: 10px 0 0; color: var(--text-muted); font-size: 12px; }
.placement-list { display: grid; gap: 0; margin: 10px 0 0; padding: 0; list-style: none; }
.placement-list li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 8px 0; border-top: 1px solid var(--border-default); }
.placement-info { display: grid; gap: 3px; min-width: 0; }
.placement-info > div { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12.5px; }
.placement-host { color: var(--text-secondary); font-size: 11.5px; }
.placement-file { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }

.batch-errors { margin: 12px 0 0; padding: 10px 12px; border-radius: var(--radius-sm); background: var(--danger-soft); color: var(--danger); font-size: 12px; line-height: 1.5; }
.remove-body { display: grid; gap: 10px; font-size: 12.5px; color: var(--text-secondary); }
.remove-body p { margin: 0; }
.warn-text { display: flex; align-items: center; gap: 6px; color: var(--warning); }
.remove-list { display: grid; gap: 6px; margin: 0; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); list-style: none; }
.remove-list li { display: grid; gap: 2px; font-size: 12px; }
.remove-list code { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }

@media (max-width: 720px) {
  .prompt-card > header { flex-direction: column; }
  .card-actions { align-self: flex-end; }
  .manual-input { flex: 1 1 100%; }
}
</style>
