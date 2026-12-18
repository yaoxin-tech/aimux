<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { ProjectSkillItem, ProjectSkillProjectsResponse, ProjectSkillState, ProjectSkillStatusResponse, SkillItem, SkillOrigin } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppOverflowMenu, { type OverflowItem } from '@/components/base/AppOverflowMenu.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useToast } from '@/composables/useToast';
import { syncQueryRef } from '@/composables/useUrlQuery';
import { readFrontmatterName, syncFrontmatterName, validateSkillId } from './skillContent';

const props = defineProps<{ librarySkills: SkillItem[] }>();
const emit = defineEmits<{ changed: []; 'update:count': [count: number] }>();

type StateFilter = 'all' | ProjectSkillState | 'host-only';
type ViewMode = 'by-skill' | 'by-host';

const projectsData = ref<ProjectSkillProjectsResponse | null>(null);
const status = ref<ProjectSkillStatusResponse | null>(null);
const selectedProject = ref('');
const manualPath = ref('');
const searchQuery = ref('');
const stateFilter = ref<StateFilter>('all');
const hostFilter = ref('all');
const viewMode = ref<ViewMode>('by-skill');
const loading = ref(true);
const statusLoading = ref(false);
const error = ref('');
const pending = reactive(new Set<string>());
const editor = ref<{ name: string; content: string; isNew: boolean } | null>(null);
const editorError = ref('');
const removeTarget = ref<ProjectSkillItem | null>(null);
const ignoreOpen = ref(false);
const bringName = ref('');
const { confirm } = useConfirm();
const toast = useToast();
let editorSnapshot = '';
let fmNameTouched = false;
let syncingFm = false;

syncQueryRef('project', selectedProject);
syncQueryRef('pq', searchQuery);
syncQueryRef('pstate', stateFilter, { allowed: ['all', 'synced', 'drift', 'none', 'foreign', 'host-only'], defaultValue: 'all' });
syncQueryRef('phost', hostFilter, { defaultValue: 'all' });
syncQueryRef('pview', viewMode, { allowed: ['by-skill', 'by-host'], defaultValue: 'by-skill' });

const STATE_META: Record<ProjectSkillState, { tone: 'success' | 'warning' | 'neutral' | 'danger'; label: string }> = {
  synced: { tone: 'success', label: '已同步' },
  drift: { tone: 'warning', label: '有差异' },
  none: { tone: 'neutral', label: '未部署' },
  foreign: { tone: 'danger', label: '宿主已有同名' },
};

function isPending(key: string) {
  return pending.has(key);
}

function isSkillBusy(name: string) {
  return [...pending].some((key) => key.endsWith(`:${name}`) || key === `save:${name}` || key === `remove:${name}` || key === `promote:${name}`);
}

async function loadProjects(prefer?: string) {
  loading.value = true;
  error.value = '';
  try {
    const result = await dashboardApi.projectSkillProjects();
    projectsData.value = result;
    emit('update:count', result.projects.length);
    const next = prefer || selectedProject.value || result.projects[0]?.dir || '';
    selectedProject.value = next;
    if (next) await loadStatus();
    else status.value = null;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载项目清单失败';
  } finally {
    loading.value = false;
  }
}

async function loadStatus() {
  if (!selectedProject.value) return;
  statusLoading.value = true;
  error.value = '';
  try {
    status.value = await dashboardApi.projectSkills(selectedProject.value);
    emit('update:count', status.value.skills.length + status.value.hostOnly.length);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载项目技能失败';
  } finally {
    statusLoading.value = false;
  }
}

async function run(key: string, action: () => Promise<Record<string, unknown>>, message: string, after?: () => void, options: { silent?: boolean } = {}) {
  if (pending.has(key)) return null;
  pending.add(key);
  error.value = '';
  try {
    const result = await action();
    if (result && result.ok === false) throw new Error(String(result.error || '操作失败'));
    const baseNote = typeof result.note === 'string' ? String(result.note) : '';
    if (!options.silent) toast.success(message, baseNote || undefined);
    after?.();
    await loadStatus();
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '操作失败';
    if (options.silent) toast.error('操作未完成', msg);
    else error.value = msg;
    return null;
  } finally {
    pending.delete(key);
  }
}

function loadManual() {
  const dir = manualPath.value.trim();
  if (!dir) return;
  manualPath.value = '';
  return loadProjects(dir);
}

function confirmIgnore() {
  if (!selectedProject.value) return;
  const dir = selectedProject.value;
  return run('ignore', () => dashboardApi.projectSkillAction('ignore', { dir }), '已从项目清单移除', () => {
    ignoreOpen.value = false;
    selectedProject.value = '';
    status.value = null;
    void loadProjects();
  });
}

function startNew() {
  const name = 'new-skill';
  fmNameTouched = false;
  editorError.value = '';
  editor.value = {
    name,
    isNew: true,
    content: `---\nname: ${name}\ndescription: 一句话说明何时使用该技能\n---\n\n# ${name}\n\n## 何时使用\n- 当用户要求 …… 时\n\n## 执行步骤\n1. …\n\n## 注意事项\n- …\n`,
  };
  editorSnapshot = JSON.stringify(editor.value);
}

watch(() => editor.value?.name, (name) => {
  if (!editor.value?.isNew || !name || syncingFm || fmNameTouched) return;
  syncingFm = true;
  editor.value.content = syncFrontmatterName(editor.value.content, name.trim());
  syncingFm = false;
});

function onEditorContentInput() {
  if (!editor.value?.isNew || syncingFm) return;
  const fm = readFrontmatterName(editor.value.content);
  if (!fm.hasFrontmatter) return;
  if (fm.name !== editor.value.name.trim()) {
    fmNameTouched = true;
    if (fm.name) {
      syncingFm = true;
      editor.value.name = fm.name;
      syncingFm = false;
    }
  } else {
    fmNameTouched = false;
  }
}

function openExisting(skill: ProjectSkillItem) {
  fmNameTouched = true;
  editorError.value = '';
  editor.value = { name: skill.name, content: skill.content, isNew: false };
  editorSnapshot = JSON.stringify(editor.value);
}

async function closeEditor() {
  if (editor.value && JSON.stringify(editor.value) !== editorSnapshot) {
    const ok = await confirm({
      title: '放弃未保存的修改？',
      description: '当前项目技能尚未保存，关闭后将丢失改动。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      tone: 'warning',
    });
    if (!ok) return;
  }
  editor.value = null;
  editorError.value = '';
}

async function saveSkill() {
  if (!editor.value || !selectedProject.value) return;
  const { name, content } = editor.value;
  if (editor.value.isNew) {
    const idError = validateSkillId(name);
    if (idError) { editorError.value = idError; return; }
    if (status.value?.skills.some((s) => s.name === name.trim())) {
      editorError.value = '项目源目录中已存在同名技能，请更换调用 ID';
      return;
    }
  }
  editorError.value = '';
  const saved = await run(`save:${name}`, () => dashboardApi.projectSkillAction('save', { project: selectedProject.value, name: name.trim(), content }), `已保存项目技能「${name}」`);
  if (saved) editor.value = null;
}

/** Hosts whose managed copies will be created or overwritten by deploy. */
function deployImpact(host?: string) {
  const targets = (status.value?.targets || []).filter((t) => !host || t.host === host);
  return targets.map((t) => {
    const states = (status.value?.skills || []).map((s) => s.targets[t.host] || 'none');
    const create = states.filter((s) => s === 'none').length;
    const overwrite = states.filter((s) => s === 'drift').length;
    const skipped = states.filter((s) => s === 'foreign').length;
    return { host: t.host, label: t.label, create, overwrite, skipped, verified: t.verified };
  }).filter((row) => row.create + row.overwrite > 0 || !host);
}

async function deploy(host?: string) {
  if (!selectedProject.value) return;
  const impact = deployImpact(host);
  const overwriteTotal = impact.reduce((sum, row) => sum + row.overwrite, 0);
  const ok = await confirm({
    title: host ? '部署到该宿主？' : '全部部署项目技能？',
    description: overwriteTotal
      ? `将向 ${impact.length} 个宿主写入项目源目录技能，其中 ${overwriteTotal} 个有差异的托管副本会被覆盖（宿手写同名目录不会改动）。`
      : `将向 ${impact.length || 1} 个宿主同步项目源目录技能；仅清理带托管标记的过期副本，不触碰手写目录。`,
    confirmLabel: host ? '确认部署' : '确认全部部署',
    tone: overwriteTotal ? 'warning' : 'primary',
    items: impact.map((row) => ({
      label: `${row.label}${row.verified ? '' : '（待检查）'}`,
      detail: [
        row.create ? `新部署 ${row.create} 个` : '',
        row.overwrite ? `覆盖差异副本 ${row.overwrite} 个` : '',
        row.skipped ? `跳过同名手写目录 ${row.skipped} 个` : '',
      ].filter(Boolean).join(' · ') || '已是最新，仅清理过期托管副本',
    })),
  });
  if (!ok) return;
  return run(`deploy:${host || 'all'}`, () => dashboardApi.projectSkillAction('deploy', { project: selectedProject.value, ...(host ? { host } : {}) }), host ? '已同步到该宿主' : '已全部部署');
}

function pull(host: string, name: string) {
  if (!selectedProject.value) return;
  return run(`pull:${host}:${name}`, () => dashboardApi.projectSkillAction('pull', { project: selectedProject.value, host, name }), `已从宿主同步「${name}」回项目源目录`);
}

function promote(name: string) {
  if (!selectedProject.value) return;
  return run(`promote:${name}`, () => dashboardApi.projectSkillAction('promote', { project: selectedProject.value, name }), `已把「${name}」复制到共通库`, () => emit('changed'));
}

function bring() {
  if (!selectedProject.value || !bringName.value) return;
  const name = bringName.value;
  return run(`bring:${name}`, () => dashboardApi.projectSkillAction('bring', { project: selectedProject.value, name }), `已把「${name}」添加到项目源目录（独立副本，可自由定制）`, () => {
    bringName.value = '';
  });
}

function confirmRemove() {
  if (!removeTarget.value || !selectedProject.value) return;
  const name = removeTarget.value.name;
  return run(`remove:${name}`, () => dashboardApi.projectSkillAction('remove', { project: selectedProject.value, name }), `已删除项目技能「${name}」`, () => {
    removeTarget.value = null;
  });
}

const projectMenuItems = computed<OverflowItem[]>(() => [
  { label: '从项目清单移除…', icon: 'trash', danger: true, disabled: !selectedProject.value, run: () => { ignoreOpen.value = true; } },
]);

const bringGroups = computed(() => {
  const order: Array<{ key: SkillOrigin; label: string }> = [
    { key: 'builtin', label: '内置技能' },
    { key: 'plugin', label: '插件随带技能' },
    { key: 'custom', label: '自定义技能' },
  ];
  return order
    .map((group) => ({
      ...group,
      skills: props.librarySkills.filter((skill) => (skill.origin || 'custom') === group.key),
    }))
    .filter((group) => group.skills.length > 0);
});

function bringOptionLabel(skill: SkillItem): string {
  const base = skill.title && skill.title !== skill.name ? `${skill.title}（${skill.name}）` : skill.name;
  return skill.origin === 'plugin' && skill.sourcePlugin ? `${base} · ${skill.sourcePlugin}` : base;
}

const hostOptions = computed(() => status.value?.targets || []);

const filteredSkills = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return (status.value?.skills || []).filter((skill) => {
    if (q && !`${skill.name} ${skill.title} ${skill.description}`.toLowerCase().includes(q)) return false;
    if (stateFilter.value === 'all') return true;
    if (stateFilter.value === 'host-only') return false;
    const hosts = hostFilter.value === 'all' ? Object.keys(skill.targets) : [hostFilter.value];
    if (!hosts.length) return stateFilter.value === 'none';
    return hosts.some((h) => (skill.targets[h] || 'none') === stateFilter.value);
  });
});

const filteredHostOnly = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return (status.value?.hostOnly || []).filter((item) => {
    if (stateFilter.value !== 'all' && stateFilter.value !== 'host-only') return false;
    if (hostFilter.value !== 'all' && item.host !== hostFilter.value) return false;
    return !q || `${item.name} ${item.description} ${item.label}`.toLowerCase().includes(q);
  });
});

const visibleTargets = computed(() => {
  const targets = status.value?.targets || [];
  return hostFilter.value === 'all' ? targets : targets.filter((t) => t.host === hostFilter.value);
});

const hostGrouped = computed(() => visibleTargets.value.map((target) => ({
  target,
  skills: filteredSkills.value.map((skill) => ({ skill, state: skill.targets[target.host] || 'none' as ProjectSkillState })),
  hostOnly: filteredHostOnly.value.filter((item) => item.host === target.host),
})));

const hasVisible = computed(() => filteredSkills.value.length > 0 || filteredHostOnly.value.length > 0);

onMounted(() => loadProjects());
</script>

<template>
  <section class="project-panel">
    <AppAlert v-if="error" tone="danger" title="项目技能操作未完成" :description="error" />

    <div class="card toolbar-card">
      <div class="toolbar-group">
        <span class="group-label">筛选</span>
        <div class="group-body filter-body">
          <label class="field project-field">
            <span>目标项目（源目录：<code>&lt;项目&gt;/.aimux/skills</code>）</span>
            <select v-model="selectedProject" :disabled="loading" @change="loadStatus">
              <option value="" disabled>请选择或手动加载项目…</option>
              <option v-for="item in projectsData?.projects || []" :key="item.dir" :value="item.dir">
                {{ item.isChild ? '└ ' : '' }}{{ item.label }}（{{ item.sources.join(' · ') }}）
              </option>
            </select>
          </label>
          <div class="search-box">
            <AppIcon name="search" :size="13" />
            <input v-model="searchQuery" type="search" placeholder="搜索项目技能…" aria-label="搜索项目技能" />
          </div>
          <select v-model="stateFilter" class="filter-select" aria-label="按同步状态筛选">
            <option value="all">全部状态</option>
            <option value="synced">已同步</option>
            <option value="drift">有差异</option>
            <option value="none">未部署</option>
            <option value="foreign">宿主已有同名</option>
            <option value="host-only">仅看宿主独有</option>
          </select>
          <select v-model="hostFilter" class="filter-select" aria-label="按宿主筛选">
            <option value="all">全部宿主</option>
            <option v-for="t in hostOptions" :key="t.host" :value="t.host">{{ t.label }}</option>
          </select>
        </div>
      </div>

      <div class="toolbar-group">
        <span class="group-label">视图</span>
        <div class="group-body">
          <div class="view-switch" role="radiogroup" aria-label="项目技能视图">
            <button type="button" role="radio" :aria-checked="viewMode === 'by-skill'" :class="{ active: viewMode === 'by-skill' }" @click="viewMode = 'by-skill'">按技能</button>
            <button type="button" role="radio" :aria-checked="viewMode === 'by-host'" :class="{ active: viewMode === 'by-host' }" @click="viewMode = 'by-host'">按宿主</button>
          </div>
          <AppButton size="sm" :loading="statusLoading" :disabled="!selectedProject" @click="loadStatus">
            <AppIcon v-if="!statusLoading" name="refresh" :size="13" />刷新状态
          </AppButton>
        </div>
      </div>

      <div class="toolbar-group">
        <span class="group-label">批量操作</span>
        <div class="group-body">
          <div class="bring-group">
            <select v-model="bringName" aria-label="选择共通库技能" :disabled="!selectedProject">
              <option value="">从共通库选择技能…</option>
              <optgroup v-for="group in bringGroups" :key="group.key" :label="group.label">
                <option v-for="skill in group.skills" :key="skill.name" :value="skill.name">{{ bringOptionLabel(skill) }}</option>
              </optgroup>
            </select>
            <AppButton size="sm" :disabled="!selectedProject || !bringName" :loading="isPending(`bring:${bringName}`)" @click="bring">添加到项目</AppButton>
          </div>
          <AppButton size="sm" :disabled="!selectedProject" @click="startNew"><AppIcon name="plus" :size="12" />新建项目技能</AppButton>
          <AppButton size="sm" variant="primary" :loading="isPending('deploy:all')" :disabled="!selectedProject || !status?.skills.length" @click="deploy()">全部部署</AppButton>
          <AppOverflowMenu :items="projectMenuItems" label="项目更多操作" />
        </div>
      </div>

      <div class="toolbar-sub">
        <input v-model="manualPath" class="mono grow" placeholder="手动粘贴其他项目目录路径，回车加载" aria-label="手动项目目录" @keyup.enter="loadManual" />
        <AppButton size="sm" :disabled="!manualPath.trim()" @click="loadManual">加载项目</AppButton>
        <span v-if="selectedProject" class="project-path mono" :title="selectedProject">{{ selectedProject }}</span>
      </div>
    </div>

    <AppSkeleton v-if="loading" variant="rows" :count="2" />
    <AppEmptyState v-else-if="!selectedProject" class="card" title="还没有可管理的项目" description="在上方粘贴项目目录路径加载；部署或保存技能后会自动记入清单。" />
    <template v-else-if="status">
      <div class="list-meta">
        <strong>项目源目录技能（{{ filteredSkills.length }}<template v-if="filteredSkills.length !== status.skills.length"> / {{ status.skills.length }}</template>）</strong>
        <p>「全部部署」只覆盖或清理带 <code>.aimux-managed</code> 标记的托管副本，不会改动各宿主中手写的同名目录；「待检查」表示该宿主的技能目录约定尚未在真机核实。</p>
      </div>

      <AppEmptyState v-if="!status.skills.length && !status.hostOnly.length" class="card" title="该项目还没有技能" description="点击「新建项目技能」、从共通库「添加到项目」，或把下方仅在宿主中存在的技能同步回项目源目录。" />
      <AppEmptyState v-else-if="!hasVisible" class="card" icon="search" title="没有匹配的项目技能" description="调整搜索词、状态或宿主筛选后再试。">
        <AppButton size="sm" @click="searchQuery = ''; stateFilter = 'all'; hostFilter = 'all'">清空筛选</AppButton>
      </AppEmptyState>

      <div v-else-if="viewMode === 'by-skill'" class="project-skill-list">
        <article v-for="skill in filteredSkills" :key="skill.name" class="card skill-card">
          <header>
            <div>
              <h2>{{ skill.title || skill.name }} <code>{{ skill.name }}</code></h2>
              <p>{{ skill.description || '暂无描述' }}</p>
            </div>
            <div class="row-actions">
              <AppButton size="sm" variant="ghost" @click="openExisting(skill)">编辑</AppButton>
              <AppButton size="sm" variant="ghost" :loading="isPending(`promote:${skill.name}`)" :disabled="isSkillBusy(skill.name)" @click="promote(skill.name)">复制到共通库</AppButton>
              <AppButton size="sm" variant="ghost" class="danger-text" :disabled="isSkillBusy(skill.name)" aria-label="删除项目技能" @click="removeTarget = skill">删除</AppButton>
            </div>
          </header>
          <div class="target-grid">
            <div v-for="target in visibleTargets" :key="target.host" class="target-cell">
              <div class="target-head">
                <span>{{ target.label }}<small v-if="!target.verified" title="该宿主技能目录约定尚未在真机核实"> · 待检查</small></span>
                <AppBadge :tone="STATE_META[skill.targets[target.host] || 'none'].tone">{{ STATE_META[skill.targets[target.host] || 'none'].label }}</AppBadge>
              </div>
              <div class="target-actions">
                <AppButton
                  v-if="skill.targets[target.host] === 'none' || skill.targets[target.host] === 'drift'"
                  size="sm"
                  :variant="skill.targets[target.host] === 'none' ? 'primary' : 'secondary'"
                  :loading="isPending(`deploy:${target.host}`)"
                  @click="deploy(target.host)"
                >{{ skill.targets[target.host] === 'none' ? '部署' : '重新部署' }}</AppButton>
                <AppButton
                  v-if="skill.targets[target.host] === 'drift'"
                  size="sm"
                  variant="ghost"
                  :loading="isPending(`pull:${target.host}:${skill.name}`)"
                  @click="pull(target.host, skill.name)"
                >从宿主同步回库</AppButton>
                <AppButton
                  v-if="skill.targets[target.host] === 'foreign'"
                  size="sm"
                  variant="primary"
                  :loading="isPending(`pull:${target.host}:${skill.name}`)"
                  @click="pull(target.host, skill.name)"
                >纳入源目录</AppButton>
              </div>
            </div>
          </div>
        </article>

        <section v-if="filteredHostOnly.length" class="host-only">
          <h3>仅在宿主中存在的技能（尚未纳入项目源目录，可同步回库统一维护）</h3>
          <article v-for="item in filteredHostOnly" :key="`${item.host}:${item.name}`" class="card host-only-row">
            <div>
              <strong>{{ item.name }}</strong>
              <AppBadge tone="info">{{ item.label }}</AppBadge>
              <p>{{ item.description || '暂无描述' }}</p>
            </div>
            <AppButton size="sm" variant="primary" :loading="isPending(`pull:${item.host}:${item.name}`)" @click="pull(item.host, item.name)">同步回项目源目录</AppButton>
          </article>
        </section>
      </div>

      <div v-else class="project-skill-list host-view">
        <section v-for="group in hostGrouped" :key="group.target.host" class="card host-group">
          <header class="host-group-head">
            <h3>{{ group.target.label }}<small v-if="!group.target.verified"> · 待检查</small></h3>
            <AppButton size="sm" variant="secondary" :loading="isPending(`deploy:${group.target.host}`)" @click="deploy(group.target.host)">部署该宿主</AppButton>
          </header>
          <p v-if="!group.skills.length && !group.hostOnly.length" class="muted-line">当前筛选下没有该宿主的技能。</p>
          <div v-for="row in group.skills" :key="row.skill.name" class="host-skill-row">
            <div>
              <strong>{{ row.skill.title || row.skill.name }}</strong> <code>{{ row.skill.name }}</code>
            </div>
            <div class="host-skill-actions">
              <AppBadge :tone="STATE_META[row.state].tone">{{ STATE_META[row.state].label }}</AppBadge>
              <AppButton v-if="row.state === 'none' || row.state === 'drift'" size="sm" :variant="row.state === 'none' ? 'primary' : 'secondary'" :loading="isPending(`deploy:${group.target.host}`)" @click="deploy(group.target.host)">
                {{ row.state === 'none' ? '部署' : '重新部署' }}
              </AppButton>
              <AppButton v-if="row.state === 'drift'" size="sm" variant="ghost" :loading="isPending(`pull:${group.target.host}:${row.skill.name}`)" @click="pull(group.target.host, row.skill.name)">从宿主同步回库</AppButton>
              <AppButton v-if="row.state === 'foreign'" size="sm" variant="primary" :loading="isPending(`pull:${group.target.host}:${row.skill.name}`)" @click="pull(group.target.host, row.skill.name)">纳入源目录</AppButton>
            </div>
          </div>
          <div v-for="item in group.hostOnly" :key="`only-${item.name}`" class="host-skill-row">
            <div><strong>{{ item.name }}</strong> <span class="muted-line">仅存在于该宿主</span></div>
            <AppButton size="sm" variant="primary" :loading="isPending(`pull:${item.host}:${item.name}`)" @click="pull(item.host, item.name)">同步回项目源目录</AppButton>
          </div>
        </section>
      </div>
    </template>

    <AppDialog :model-value="Boolean(editor)" :title="editor?.isNew ? '新建项目技能' : `编辑 ${editor?.name}`" width="820px" :close-on-overlay="false" :busy="editor ? isPending(`save:${editor.name}`) : false" @update:model-value="!$event && closeEditor()">
      <div v-if="editor" class="editor-body">
        <AppAlert v-if="editorError" tone="danger" :description="editorError" />
        <label v-if="editor.isNew">技能调用 ID（小写字母/数字/连字符）<input v-model="editor.name" class="mono" placeholder="如 pdf-tools" /></label>
        <textarea v-model="editor.content" class="content-editor mono" spellcheck="false" aria-label="项目 SKILL.md 内容" @input="onEditorContentInput" />
      </div>
      <template #footer>
        <AppButton @click="closeEditor">取消</AppButton>
        <AppButton variant="primary" :loading="editor ? isPending(`save:${editor.name}`) : false" :disabled="!editor?.name.trim() || !editor?.content.trim()" @click="saveSkill">备份并保存</AppButton>
      </template>
    </AppDialog>

    <AppConfirmDialog
      :model-value="Boolean(removeTarget)"
      title="删除项目源目录技能"
      tone="danger"
      confirm-label="确认删除"
      :busy="Boolean(removeTarget && isPending(`remove:${removeTarget.name}`))"
      :description="removeTarget ? `将删除项目源目录下的「${removeTarget.name}」；各宿主中的托管副本会在下次「全部部署」时清理。` : ''"
      @update:model-value="!$event && (removeTarget = null)"
      @confirm="confirmRemove"
    />

    <AppConfirmDialog
      v-model="ignoreOpen"
      title="从项目清单移除"
      tone="warning"
      confirm-label="确认移除"
      :busy="isPending('ignore')"
      :description="`将把 ${selectedProject} 写入忽略清单，之后会话/记忆/技能来源都不会再自动列出它。`"
      :items="[{ label: '不删除磁盘文件', detail: '仅停止在管理端自动列出该项目' }]"
      @confirm="confirmIgnore"
    />
  </section>
</template>

<style scoped>
.toolbar-card { display: grid; gap: 10px; padding: 12px 16px; margin-bottom: 14px; }
.toolbar-group { display: flex; align-items: flex-start; gap: 10px; }
.group-label { flex: 0 0 56px; padding-top: 7px; color: var(--text-muted); font-size: 11px; font-weight: 600; }
.group-body { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex: 1; min-width: 0; }
.filter-body { align-items: flex-end; }
.toolbar-sub { display: flex; align-items: center; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border-default); }
.field { display: grid; gap: 5px; min-width: 220px; font-size: 12px; color: var(--text-secondary); }
.project-field { flex: 1 1 280px; }
.grow { flex: 1; min-width: 0; }
.toolbar-sub input, .toolbar-main select, .editor-body input, .filter-select, .bring-group select {
  height: 30px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px;
}
.project-field select { width: 100%; height: 30px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.search-box { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box input { width: 150px; border: 0; outline: 0; background: transparent; color: var(--text-primary); font-size: 12px; }
.view-switch { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.view-switch button { padding: 3px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.view-switch button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); font-weight: 600; }
.toolbar-actions, .bring-group, .row-actions, .host-skill-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.project-path { max-width: 320px; margin-left: auto; color: var(--text-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list-meta { margin: 0 0 10px; padding: 0 2px; }
.list-meta strong { font-size: 13.5px; }
.list-meta p { margin: 3px 0 0; color: var(--text-muted); font-size: 11.5px; line-height: 1.5; }
.list-meta code { font-size: 11px; }
.project-skill-list { display: grid; gap: 12px; }
.skill-card { padding: 14px 16px; }
.skill-card > header { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.skill-card h2 { margin: 0; font-size: 14px; }
.skill-card h2 code, .host-skill-row code { color: var(--text-muted); font-size: 11px; font-weight: 400; }
.skill-card header p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; }
.target-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.target-cell { display: grid; gap: 8px; padding: 8px 10px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.target-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px; }
.target-head small, .host-group-head small { color: var(--text-muted); font-size: 10px; cursor: help; }
.target-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.host-only h3 { margin: 18px 0 8px; font-size: 14px; }
.host-only-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; }
.host-only-row strong { margin-right: 8px; font-size: 13px; }
.host-only-row p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.host-group { padding: 12px 16px; }
.host-group-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.host-group-head h3 { margin: 0; font-size: 13.5px; }
.host-skill-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 8px 0; border-top: 1px solid var(--border-default); font-size: 12.5px; }
.muted-line { color: var(--text-muted); font-size: 12px; }
.danger-text { color: var(--danger); }
.editor-body { display: grid; gap: 10px; }
.editor-body label { display: grid; gap: 5px; font-size: 12px; color: var(--text-secondary); }
.content-editor { width: 100%; min-height: 400px; padding: 12px; resize: vertical; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-page); font-size: 12px; line-height: 1.6; }
@media (max-width: 960px) {
  .target-grid { grid-template-columns: repeat(2, 1fr); }
  .toolbar-group { flex-direction: column; gap: 4px; }
  .group-label { padding-top: 0; }
  .group-body { width: 100%; }
  .toolbar-sub { align-items: stretch; flex-direction: column; }
  .project-path { margin-left: 0; max-width: none; }
}
</style>
