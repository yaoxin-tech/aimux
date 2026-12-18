<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { DiscoveredSkill, ResourcesResponse, SkillFormFields, SkillItem, SkillOrigin } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useHostLabels } from '@/composables/useHostLabels';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { syncQueryRef } from '@/composables/useUrlQuery';
import { useToast } from '@/composables/useToast';
import ProjectSkillsPanel from '@/features/skills/ProjectSkillsPanel.vue';
import SkillAuthoringDialog from '@/features/skills/SkillAuthoringDialog.vue';
import { generateSkillMarkdown, parseSkillMarkdown } from '@/features/skills/skillContent';

interface SkillEditorState {
  name: string;
  content: string;
  mode: 'form' | 'source';
  pure: boolean;
  form: SkillFormFields;
  extraSections: string[];
  hasCustomPreamble: boolean;
}

type OriginFilter = 'all' | SkillOrigin;

const ORIGIN_META: Record<SkillOrigin, { label: string; sectionTitle: string; hint: string; icon: string; tone: 'info' | 'neutral' | 'success' }> = {
  builtin: {
    label: '内置',
    sectionTitle: '内置技能',
    hint: 'aimux 官方模板，删除后可在「可收录技能」中重新添加',
    icon: 'shield',
    tone: 'info',
  },
  plugin: {
    label: '插件',
    sectionTitle: '插件随带技能',
    hint: '由已安装插件提供，随插件一同升级维护',
    icon: 'plugins',
    tone: 'neutral',
  },
  custom: {
    label: '自定义',
    sectionTitle: '自定义技能',
    hint: '手动新建，或从 Git、ZIP、本地目录导入的技能',
    icon: 'skills',
    tone: 'success',
  },
};

const activeTab = ref<'library' | 'project'>('library');
const resources = ref<ResourcesResponse | null>(null);
const projectCount = ref<number | null>(null);
const loading = ref(true);
const loadError = ref('');
const actionError = ref('');
const pending = reactive(new Set<string>());
const search = ref('');
const originFilter = ref<OriginFilter>('all');
const discoverOpen = ref(false);
const expandedContent = ref<Record<string, boolean>>({});
const editor = ref<SkillEditorState | null>(null);
const editorError = ref('');
const authoringOpen = ref(false);
const removeTarget = ref<SkillItem | null>(null);
const { confirm } = useConfirm();
const { hostLabel } = useHostLabels();
const toast = useToast();
let editorSnapshot = '';
let formDirty = false;

syncQueryRef('scope', activeTab, { allowed: ['library', 'project'], defaultValue: 'library' });
syncQueryRef('q', search);
syncQueryRef('origin', originFilter, { allowed: ['all', 'builtin', 'plugin', 'custom'], defaultValue: 'all' });

const skillData = computed(() => resources.value?.skills || { hosts: [], library: [], discover: [] });

function isPending(key: string) {
  return pending.has(key);
}

function isSkillBusy(name: string) {
  return [...pending].some((key) => key === `save:${name}` || key === `remove:${name}` || key === `deploy-all:${name}` || key.startsWith(`host:${name}:`) || key.startsWith(`parse:${name}`));
}

function skillOrigin(skill: SkillItem): SkillOrigin {
  return skill.origin || 'custom';
}

function originLabel(skill: SkillItem): string {
  if (skillOrigin(skill) === 'plugin' && skill.sourcePlugin) return `插件 · ${skill.sourcePlugin}`;
  return ORIGIN_META[skillOrigin(skill)].label;
}

function matchesKeyword(item: { name: string; title?: string; description?: string }, kw: string): boolean {
  return !kw || `${item.name} ${item.title || ''} ${item.description || ''}`.toLowerCase().includes(kw);
}

const keyword = computed(() => search.value.trim().toLowerCase());
const originCounts = computed<Record<OriginFilter, number>>(() => {
  const counts: Record<OriginFilter, number> = { all: skillData.value.library.length, builtin: 0, plugin: 0, custom: 0 };
  for (const skill of skillData.value.library) counts[skillOrigin(skill)] += 1;
  return counts;
});

const filteredDiscover = computed(() =>
  skillData.value.discover.filter((skill) =>
    (originFilter.value === 'all' || (skill.origin || 'builtin') === originFilter.value)
    && matchesKeyword(skill, keyword.value)),
);
const showDiscoverList = computed(() => discoverOpen.value);
const discoverBreakdown = computed(() => {
  const builtin = filteredDiscover.value.filter((s) => (s.origin || 'builtin') === 'builtin').length;
  const plugin = filteredDiscover.value.length - builtin;
  return [
    builtin ? `内置 ${builtin}` : '',
    plugin ? `插件 ${plugin}` : '',
  ].filter(Boolean).join(' · ');
});

const libraryGroups = computed(() => {
  const groups: Array<{ origin: SkillOrigin; skills: SkillItem[] }> = [];
  const order: SkillOrigin[] = ['builtin', 'plugin', 'custom'];
  for (const origin of order) {
    if (originFilter.value !== 'all' && originFilter.value !== origin) continue;
    const skills = skillData.value.library.filter((skill) => skillOrigin(skill) === origin && matchesKeyword(skill, keyword.value));
    if (skills.length) groups.push({ origin, skills });
  }
  return groups;
});

const hasAnyMatch = computed(() => libraryGroups.value.length > 0 || filteredDiscover.value.length > 0);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    resources.value = await dashboardApi.resources();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadProjectCount() {
  try {
    const res = await dashboardApi.projectSkillProjects();
    projectCount.value = res.projects.length;
  } catch { /* optional badge */ }
}

async function runAction<T extends { ok: boolean; error?: string }>(key: string, task: () => Promise<T>, options: { refresh?: boolean; silent?: boolean } = {}): Promise<T | null> {
  if (pending.has(key)) return null;
  pending.add(key);
  actionError.value = '';
  try {
    const result = await task();
    if (!result?.ok) throw new Error(result?.error || '操作失败');
    if (options.refresh !== false) await load();
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '操作失败';
    if (options.silent) toast.error('操作未完成', msg);
    else actionError.value = msg;
    return null;
  } finally {
    pending.delete(key);
  }
}

function installedCount(skill: SkillItem): number {
  return Object.values(skill.hosts).filter(Boolean).length;
}

async function installToHost(name: string, host: string, isUndo = false) {
  const result = await runAction(`host:${name}:${host}`, () => dashboardApi.resourceAction('skills', 'install', { name, host }), { silent: true });
  if (result) {
    toast.success(isUndo ? `已撤销：重新部署到 ${hostLabel(host)}` : `已安装到 ${hostLabel(host)}`, typeof result.note === 'string' ? result.note : undefined);
  }
}

async function toggleHost(skill: SkillItem, host: string) {
  const key = `host:${skill.name}:${host}`;
  if (pending.has(key)) return;
  const installed = Boolean(skill.hosts[host]);
  if (!installed) {
    await installToHost(skill.name, host);
    return;
  }
  const ok = await confirm({
    title: `从 ${hostLabel(host)} 移除「${skill.name}」？`,
    description: '将从该宿主的技能目录中删除此技能副本，共通库中的源文件不受影响。',
    confirmLabel: '确认移除',
    cancelLabel: '取消',
    tone: 'warning',
    items: [
      { label: `技能：${skill.title || skill.name}`, detail: skill.name },
      { label: `目标宿主：${hostLabel(host)}`, detail: '移除后可在 8 秒内点击 Toast「撤销」重新部署' },
    ],
  });
  if (!ok) return;
  const result = await runAction(key, () => dashboardApi.resourceAction('skills', 'uninstall', { name: skill.name, host }), { silent: true });
  if (result) {
    toast.success(`已从 ${hostLabel(host)} 移除「${skill.name}」`, undefined, {
      action: {
        label: '撤销',
        run: async () => { await installToHost(skill.name, host, true); },
      },
    });
  }
}

async function deployAllHosts(skill: SkillItem) {
  const hosts = skillData.value.hosts;
  if (!hosts.length) return;
  const fresh = hosts.filter((h) => !skill.hosts[h]);
  const overwrite = hosts.filter((h) => Boolean(skill.hosts[h]));
  const ok = await confirm({
    title: `将「${skill.name}」部署到全部 ${hosts.length} 个宿主？`,
    description: overwrite.length
      ? `其中 ${overwrite.length} 个宿主已安装该技能，部署会用共通库版本覆盖宿主副本。`
      : '所有宿主均未安装该技能，将执行全新部署。',
    confirmLabel: '确认全部部署',
    cancelLabel: '取消',
    tone: overwrite.length ? 'warning' : 'primary',
    items: hosts.map((h) => ({
      label: hostLabel(h),
      detail: skill.hosts[h] ? '已安装 · 将覆盖为共通库版本' : '未部署 · 将新安装',
    })),
  });
  if (!ok) return;
  const key = `deploy-all:${skill.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  let succeeded = 0;
  const failed: string[] = [];
  try {
    for (const host of hosts) {
      try {
        const res = await dashboardApi.resourceAction('skills', 'install', { name: skill.name, host });
        if (res?.ok) succeeded += 1;
        else failed.push(`${hostLabel(host)}：${res?.error || '失败'}`);
      } catch (err) {
        failed.push(`${hostLabel(host)}：${err instanceof Error ? err.message : '失败'}`);
      }
    }
    await load();
    if (failed.length) toast.warning(`已部署 ${succeeded}/${hosts.length} 个宿主`, failed.join('；'));
    else toast.success(`「${skill.name}」已部署到全部 ${succeeded} 个宿主`);
  } finally {
    pending.delete(key);
  }
}

function addDiscovered(skill: DiscoveredSkill) {
  return runAction(`discover:${skill.name}`, () => dashboardApi.resourceAction('skills', 'add-discovered', { name: skill.name }))
    .then((res) => { if (res) toast.success(`已收录技能：${skill.title || skill.name}`); });
}

function toggleContent(name: string) {
  expandedContent.value = { ...expandedContent.value, [name]: !expandedContent.value[name] };
}

async function openEditor(skill: SkillItem) {
  editorError.value = '';
  const result = await runAction(`parse:${skill.name}`, () => dashboardApi.skillParseForm(skill.name), { refresh: false });
  const form: SkillFormFields = {
    title: result?.form?.title || skill.title || '',
    description: result?.form?.description || skill.description || '',
    when: result?.form?.when || '',
    steps: result?.form?.steps || '',
    notes: result?.form?.notes || '',
    example: result?.form?.example || '',
  };
  const initialMode = result?.pure === false ? 'source' : 'form';
  editor.value = {
    name: skill.name,
    content: skill.content,
    mode: initialMode,
    pure: result?.pure !== false,
    form,
    extraSections: [],
    hasCustomPreamble: false,
  };
  if (initialMode === 'source') {
    const parsed = parseSkillMarkdown(skill.content, skill.name);
    if (parsed.ok) {
      editor.value.extraSections = parsed.extraSections;
      editor.value.hasCustomPreamble = parsed.hasCustomPreamble;
    }
  }
  formDirty = false;
  editorSnapshot = JSON.stringify(editor.value);
}

function markFormDirty() {
  formDirty = true;
}

/**
 * Single entry point for switching editor modes. Always merges the outgoing
 * mode into the shared model first; blocks source -> form when YAML/Markdown
 * cannot be parsed so typed content is never silently overwritten.
 */
async function switchEditorMode(nextMode: 'form' | 'source') {
  const current = editor.value;
  if (!current || current.mode === nextMode) return;
  editorError.value = '';

  if (current.mode === 'form' && nextMode === 'source') {
    if (formDirty || !current.content.trim()) {
      current.content = generateSkillMarkdown(current.name, current.form);
    }
    current.pure = true;
    current.extraSections = [];
    current.hasCustomPreamble = false;
    formDirty = false;
    current.mode = 'source';
    return;
  }

  if (current.mode === 'source' && nextMode === 'form') {
    const parsed = parseSkillMarkdown(current.content, current.name);
    if (!parsed.ok) {
      editorError.value = `源码解析失败，已保留源码模式：${parsed.error}`;
      toast.error('无法切换到表单模式', parsed.error);
      return;
    }
    const hasCustom = parsed.extraSections.length > 0 || parsed.hasCustomPreamble;
    if (hasCustom) {
      const detail = [
        parsed.extraSections.length ? `自定义小节：${parsed.extraSections.join('、')}` : '',
        parsed.hasCustomPreamble ? '标题下的自定义引言段落' : '',
      ].filter(Boolean).join('；');
      const ok = await confirm({
        title: '源码包含表单无法表达的内容',
        description: `切换到表单模式后，以下内容不会在表单中展示，若按表单保存将被移除：${detail}。`,
        confirmLabel: '仍要切换',
        cancelLabel: '留在源码模式',
        tone: 'warning',
      });
      if (!ok) return;
    }
    current.form = parsed.form;
    current.pure = parsed.pure;
    current.extraSections = parsed.extraSections;
    current.hasCustomPreamble = parsed.hasCustomPreamble;
    formDirty = false;
    current.mode = 'form';
  }
}

async function closeEditor() {
  if (editor.value && JSON.stringify(editor.value) !== editorSnapshot) {
    const ok = await confirm({
      title: '放弃未保存的修改？',
      description: '当前技能编辑器中有尚未保存的改动，关闭后将丢失。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      tone: 'warning',
    });
    if (!ok) return;
  }
  editor.value = null;
  editorError.value = '';
}

async function saveEditor() {
  if (!editor.value) return;
  const current = editor.value;
  editorError.value = '';
  if (current.mode === 'form') {
    if (!current.pure || current.extraSections.length || current.hasCustomPreamble) {
      const ok = await confirm({
        title: '覆盖手写排版？',
        description: '当前 SKILL.md 含有手写结构或自定义小节，按表单重新生成会覆盖这些改动（原文件仍会自动备份）。',
        confirmLabel: '覆盖并保存',
        cancelLabel: '取消',
        tone: 'warning',
      });
      if (!ok) return;
    }
    const result = await runAction(`save:${current.name}`, () => dashboardApi.resourceAction('skills', 'save-form', {
      name: current.name,
      ...current.form,
    }));
    if (result) {
      editor.value = null;
      toast.success(`已按表单保存：${current.name}`);
    }
    return;
  }
  const result = await runAction(`save:${current.name}`, () => dashboardApi.resourceAction('skills', 'save-content', {
    name: current.name,
    content: current.content,
  }));
  if (result) {
    editor.value = null;
    toast.success(`已保存：${current.name}`);
  }
}

async function confirmRemove() {
  if (!removeTarget.value) return;
  const skill = removeTarget.value;
  const previousHosts = Object.entries(skill.hosts).filter(([, v]) => Boolean(v)).map(([h]) => h);
  const result = await runAction(`remove:${skill.name}`, () => dashboardApi.resourceAction('skills', 'remove', { name: skill.name }));
  if (result) {
    removeTarget.value = null;
    toast.success(`已从技能库删除：${skill.name}`, undefined, {
      action: {
        label: '撤销',
        run: async () => {
          const restored = await runAction(`restore:${skill.name}`, () => dashboardApi.createAction('skill-raw', {
            name: skill.name,
            description: skill.description,
            content: skill.content,
          }));
          if (!restored) return;
          for (const host of previousHosts) {
            await dashboardApi.resourceAction('skills', 'install', { name: skill.name, host }).catch(() => null);
          }
          await load();
          toast.success(`已恢复技能：${skill.name}`);
        },
      },
    });
  }
}

usePageRefresh(load);
onMounted(() => {
  void load();
  void loadProjectCount();
});
</script>

<template>
  <PageHeader title="Skills" description="共通库全局逐端安装，或按项目维护源目录（.aimux/skills）并同步到各宿主项目目录。">
    <template #actions>
      <AppButton variant="primary" size="sm" @click="authoringOpen = true"><AppIcon name="plus" :size="13" />新建 / 导入技能</AppButton>
      <AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="14" />刷新</AppButton>
    </template>
  </PageHeader>

  <div class="scope-tabs" role="tablist" aria-label="技能作用域">
    <button :class="{ active: activeTab === 'library' }" role="tab" :aria-selected="activeTab === 'library'" @click="activeTab = 'library'">
      共通库（全局）<span class="tab-count num">{{ skillData.library.length }}</span>
    </button>
    <button :class="{ active: activeTab === 'project' }" role="tab" :aria-selected="activeTab === 'project'" @click="activeTab = 'project'">
      项目技能<span v-if="projectCount !== null" class="tab-count num" title="当前项目技能数 / 已登记项目数">{{ projectCount }}</span>
    </button>
  </div>

  <AppAlert v-if="loadError || actionError" tone="danger" title="操作未完成" :description="loadError || actionError" />

  <template v-if="activeTab === 'library'">
    <div class="library-toolbar">
      <div class="search-box">
        <AppIcon name="search" :size="14" />
        <input v-model="search" type="search" placeholder="搜索技能名称或描述…" aria-label="搜索技能" />
      </div>
      <div class="origin-filter" role="radiogroup" aria-label="按来源筛选">
        <button
          v-for="opt in ([
            { key: 'all', label: '全部' },
            { key: 'builtin', label: '内置' },
            { key: 'plugin', label: '插件' },
            { key: 'custom', label: '自定义' },
          ] as Array<{ key: OriginFilter; label: string }>)"
          :key="opt.key"
          type="button"
          role="radio"
          :aria-checked="originFilter === opt.key"
          :class="{ active: originFilter === opt.key }"
          @click="originFilter = opt.key"
        >
          {{ opt.label }}<span class="num">{{ originCounts[opt.key] }}</span>
        </button>
      </div>
    </div>

    <AppSkeleton v-if="loading && !resources" variant="rows" :count="3" />

    <AppEmptyState
      v-else-if="!hasAnyMatch"
      class="card"
      title="没有匹配的技能"
      description="可以切换来源筛选、调整搜索词，或新建技能骨架、从 Git / 本地目录 / ZIP 包导入。"
    >
      <AppButton v-if="search || originFilter !== 'all'" size="sm" @click="search = ''; originFilter = 'all'">清空筛选</AppButton>
      <AppButton variant="primary" size="sm" @click="authoringOpen = true">新建 / 导入技能</AppButton>
    </AppEmptyState>

    <template v-else>
      <section v-if="filteredDiscover.length" class="card discover-panel" :class="{ open: showDiscoverList }">
        <button
          type="button"
          class="discover-head"
          :aria-expanded="showDiscoverList"
          @click="discoverOpen = !discoverOpen"
        >
          <span class="discover-title">
            <AppIcon name="download" :size="15" />
            <h2>可收录技能</h2>
            <AppBadge variant="outline" tone="neutral">{{ filteredDiscover.length }}</AppBadge>
            <span v-if="!showDiscoverList" class="discover-summary">{{ discoverBreakdown }}</span>
          </span>
          <span class="discover-head-right">
            <span class="discover-hint">{{ keyword ? '含搜索匹配，点击展开' : '内置模板或插件随带，点击展开' }}</span>
            <AppIcon name="chevron-right" :size="14" class="discover-chevron" :class="{ rotated: showDiscoverList }" />
          </span>
        </button>
        <div v-if="showDiscoverList" class="discover-body">
          <div v-for="skill in filteredDiscover" :key="skill.dir" class="discover-row">
            <AppBadge :tone="skill.origin === 'plugin' ? 'neutral' : 'info'" variant="outline" class="origin-badge">
              {{ skill.source }}
            </AppBadge>
            <div class="discover-info">
              <div class="discover-name"><strong>{{ skill.title || skill.name }}</strong><code>{{ skill.name }}</code></div>
              <p>{{ skill.description || '暂无描述' }}</p>
            </div>
            <AppButton size="sm" :loading="isPending(`discover:${skill.name}`)" @click="addDiscovered(skill)">收录</AppButton>
          </div>
        </div>
      </section>

      <section v-for="group in libraryGroups" :key="group.origin" class="origin-section" :data-origin="group.origin">
        <header class="section-head">
          <div class="section-heading">
            <span class="section-icon" :class="`origin-${group.origin}`"><AppIcon :name="ORIGIN_META[group.origin].icon" :size="14" /></span>
            <h2>{{ ORIGIN_META[group.origin].sectionTitle }}</h2>
            <span class="section-count num">{{ group.skills.length }}</span>
          </div>
          <p>{{ ORIGIN_META[group.origin].hint }}</p>
        </header>

        <div class="skill-list">
          <article v-for="skill in group.skills" :key="skill.name" class="card skill-card">
            <header class="skill-head">
              <div class="skill-identity">
                <div class="skill-title-row">
                  <h3>{{ skill.title || skill.name }}</h3>
                  <code>{{ skill.name }}</code>
                  <AppBadge :tone="ORIGIN_META[skillOrigin(skill)].tone" variant="outline">{{ originLabel(skill) }}</AppBadge>
                  <AppBadge :tone="installedCount(skill) ? 'success' : 'neutral'" variant="outline">
                    {{ installedCount(skill) ? `已装 ${installedCount(skill)} / ${skillData.hosts.length} 端` : '未部署' }}
                  </AppBadge>
                </div>
                <p class="description">{{ skill.description || '暂无描述' }}</p>
              </div>
              <div class="skill-actions">
                <AppButton size="sm" variant="ghost" :aria-expanded="Boolean(expandedContent[skill.name])" @click="toggleContent(skill.name)">
                  {{ expandedContent[skill.name] ? '收起内容' : '查看内容' }}
                </AppButton>
                <AppButton size="sm" variant="secondary" :loading="isPending(`parse:${skill.name}`)" :disabled="isSkillBusy(skill.name)" @click="openEditor(skill)">编辑</AppButton>
                <AppButton size="sm" variant="ghost" class="danger-text" :disabled="isSkillBusy(skill.name)" aria-label="从库中删除" title="从库中删除" @click="removeTarget = skill">
                  <AppIcon name="trash" :size="13" />
                </AppButton>
              </div>
            </header>

            <div class="host-strip" role="group" :aria-label="`${skill.name} 宿主部署`">
              <button
                v-for="host in skillData.hosts"
                :key="host"
                type="button"
                class="host-pill"
                :class="{ on: Boolean(skill.hosts[host]) }"
                :aria-pressed="Boolean(skill.hosts[host])"
                :disabled="isPending(`host:${skill.name}:${host}`) || isPending(`deploy-all:${skill.name}`)"
                :title="skill.hosts[host] ? `点击从 ${hostLabel(host)} 移除（需确认，可撤销）` : `点击安装到 ${hostLabel(host)}`"
                @click="toggleHost(skill, host)"
              >
                <span v-if="isPending(`host:${skill.name}:${host}`)" class="pill-spinner" />
                <AppIcon v-else-if="skill.hosts[host]" name="check" :size="11" />
                <span v-else class="pill-dot" />
                {{ hostLabel(host) }}
              </button>
              <button
                type="button"
                class="deploy-all-btn"
                :disabled="!skillData.hosts.length || isSkillBusy(skill.name)"
                @click="deployAllHosts(skill)"
              >
                <span v-if="isPending(`deploy-all:${skill.name}`)" class="pill-spinner" />
                <AppIcon v-else name="download" :size="11" />全部部署
              </button>
            </div>

            <div v-if="expandedContent[skill.name]" class="content-preview">
              <pre>{{ skill.content }}</pre>
            </div>
          </article>
        </div>
      </section>
    </template>
  </template>

  <ProjectSkillsPanel v-else :library-skills="skillData.library" @changed="load" @update:count="projectCount = $event" />

  <SkillAuthoringDialog v-model="authoringOpen" @created="(msg) => { toast.success('技能已就绪', msg); load(); }" />

  <AppDialog :model-value="Boolean(editor)" :title="editor ? `编辑 ${editor.name}` : '编辑技能'" width="820px" :close-on-overlay="false" :busy="editor ? isPending(`save:${editor.name}`) : false" @update:model-value="!$event && closeEditor()">
    <template v-if="editor">
      <div class="mode-tabs" role="tablist" aria-label="技能编辑模式">
        <button type="button" role="tab" :aria-selected="editor.mode === 'form'" :class="{ active: editor.mode === 'form' }" @click="switchEditorMode('form')">表单模式</button>
        <button type="button" role="tab" :aria-selected="editor.mode === 'source'" :class="{ active: editor.mode === 'source' }" @click="switchEditorMode('source')">源码模式</button>
      </div>
      <AppAlert v-if="editorError" class="editor-alert" tone="danger" title="源码解析失败" :description="editorError" />
      <AppAlert
        v-if="editor.mode === 'form' && !editor.pure"
        class="editor-alert"
        tone="warning"
        title="检测到非标准结构"
        description="当前 SKILL.md 与表单生成结果不完全一致，按表单保存会重新生成并覆盖手写排版；建议切到「源码」模式编辑。"
      />
      <div v-if="editor.mode === 'form'" class="skill-form-grid" @input="markFormDirty">
        <label>技能名称（H1，可中文）<input v-model="editor.form.title" /></label>
        <label class="wide">触发描述（frontmatter description）<input v-model="editor.form.description" /></label>
        <label class="wide">何时使用（每行一条）<textarea v-model="editor.form.when" rows="3" /></label>
        <label class="wide">执行步骤（每行一步）<textarea v-model="editor.form.steps" rows="3" /></label>
        <label class="wide">注意事项（每行一条）<textarea v-model="editor.form.notes" rows="2" /></label>
        <label class="wide">示例<textarea v-model="editor.form.example" rows="2" /></label>
      </div>
      <textarea v-else v-model="editor.content" class="content-editor mono" spellcheck="false" aria-label="SKILL.md 内容" />
    </template>
    <template #footer>
      <AppButton @click="closeEditor">取消</AppButton>
      <AppButton variant="primary" :loading="editor ? isPending(`save:${editor.name}`) : false" @click="saveEditor">
        {{ editor?.mode === 'form' ? '按表单备份并保存' : '备份并保存源码' }}
      </AppButton>
    </template>
  </AppDialog>

  <AppConfirmDialog
    :model-value="Boolean(removeTarget)"
    title="从技能库删除"
    tone="danger"
    confirm-label="确认删除"
    :busy="Boolean(removeTarget && isPending(`remove:${removeTarget.name}`))"
    :description="removeTarget ? `将删除库内技能「${removeTarget.name}」，并尝试移除各宿主副本；由插件接管的技能会按规则跳过。删除后可通过 Toast「撤销」恢复。` : ''"
    :items="removeTarget && skillOrigin(removeTarget) === 'builtin' ? [
      { label: '内置模板技能', detail: '删除后仍可在「可收录技能」中随时重新收录' },
    ] : []"
    @update:model-value="!$event && (removeTarget = null)"
    @confirm="confirmRemove"
  />
</template>

<style scoped>
.scope-tabs { display: inline-flex; gap: 4px; padding: 3px; margin-bottom: 14px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.scope-tabs button { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; font-weight: 600; cursor: pointer; }
.scope-tabs button.active { background: var(--accent-soft); color: var(--accent); }
.tab-count { padding: 0 5px; border-radius: 999px; background: var(--bg-subtle); font-size: 10.5px; font-weight: 600; }
.scope-tabs button.active .tab-count { background: var(--bg-surface); }

.library-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
.search-box { display: flex; align-items: center; gap: 7px; flex: 1 1 260px; max-width: 360px; height: 32px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); }
.search-box input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text-primary); font-size: 12px; }
.origin-filter { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.origin-filter button { display: inline-flex; align-items: center; gap: 5px; min-height: 25px; padding: 0 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.origin-filter button .num { color: var(--text-muted); font-size: 10.5px; }
.origin-filter button.active { background: var(--bg-subtle); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); font-weight: 600; }
.origin-filter button.active .num { color: var(--accent); }

.discover-panel { padding: 10px 16px; margin-bottom: 18px; border-style: dashed; background: var(--bg-subtle); }
.discover-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; width: 100%; padding: 2px 0; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.discover-title { display: flex; align-items: center; gap: 7px; color: var(--text-primary); }
.discover-title h2 { margin: 0; font-size: 13px; font-weight: 600; }
.discover-summary { color: var(--text-muted); font-size: 11px; }
.discover-head-right { display: inline-flex; align-items: center; gap: 8px; color: var(--text-muted); }
.discover-chevron { transition: transform var(--dur-fast) ease; }
.discover-chevron.rotated { transform: rotate(90deg); }
.discover-hint { color: var(--text-muted); font-size: 11px; }
.discover-body { max-height: 300px; overflow-y: auto; margin-top: 6px; padding-right: 6px; }
.discover-row { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-top: 1px solid var(--border-default); }
.origin-badge { flex-shrink: 0; min-width: 48px; justify-content: center; white-space: nowrap; }
.discover-info { flex: 1; min-width: 0; }
.discover-name { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.discover-name strong { font-size: 12.5px; }
.discover-name code { color: var(--text-muted); font-size: 11px; }
.discover-row p { margin: 2px 0 0; color: var(--text-secondary); font-size: 11.5px; line-height: 1.5; }

.origin-section { margin-bottom: 20px; }
.section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 8px; padding: 0 2px; }
.section-heading { display: flex; align-items: center; gap: 7px; }
.section-heading h2 { margin: 0; font-size: 13px; font-weight: 650; }
.section-count { color: var(--text-muted); font-size: 11.5px; }
.section-icon { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 5px; }
.section-icon.origin-builtin { background: var(--info-soft); color: var(--info); }
.section-icon.origin-plugin { background: var(--accent-soft); color: var(--accent); }
.section-icon.origin-custom { background: var(--success-soft); color: var(--success); }
.section-head > p { margin: 0; color: var(--text-muted); font-size: 11px; }

.skill-list { display: grid; gap: 8px; }
.skill-card { padding: 12px 16px; }
.skill-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.skill-identity { min-width: 0; }
.skill-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.skill-title-row h3 { margin: 0; font-size: 13.5px; font-weight: 600; }
.skill-title-row code { color: var(--text-muted); font-size: 11px; }
.skill-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.description { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.55; }

.host-strip { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 9px; }
.host-pill { display: inline-flex; align-items: center; gap: 4px; min-height: 23px; padding: 0 8px; border: 1px solid var(--border-default); border-radius: 999px; background: var(--bg-surface); color: var(--text-muted); font-size: 11px; cursor: pointer; transition: border-color var(--dur-fast) ease, background-color var(--dur-fast) ease, color var(--dur-fast) ease; }
.host-pill:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.host-pill:disabled { opacity: 0.65; cursor: wait; }
.host-pill.on { border-color: color-mix(in srgb, var(--success) 35%, transparent); background: var(--success-soft); color: var(--success); font-weight: 600; }
.deploy-all-btn { display: inline-flex; align-items: center; gap: 4px; min-height: 23px; padding: 0 9px; margin-left: 4px; border: 1px dashed var(--border-strong); border-radius: 999px; background: transparent; color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.deploy-all-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.deploy-all-btn:disabled { opacity: 0.6; cursor: wait; }
.pill-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: 0.45; }
.pill-spinner { width: 10px; height: 10px; border: 1.5px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.content-preview { margin-top: 10px; }
.content-preview pre { max-height: 300px; overflow: auto; margin: 0; padding: 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-secondary); font-size: 11.5px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.danger-text { color: var(--danger); }

.content-editor { width: 100%; min-height: 440px; padding: 12px; resize: vertical; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-page); font-size: 12px; line-height: 1.6; }
.mode-tabs { display: inline-flex; gap: 3px; margin-bottom: 12px; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.mode-tabs button { padding: 5px 12px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.mode-tabs button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); }
.editor-alert { margin-bottom: 12px; }
.skill-form-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.skill-form-grid label { display: grid; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.skill-form-grid input, .skill-form-grid textarea { min-width: 0; padding: 7px 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }

@media (max-width: 760px) {
  .library-toolbar { align-items: stretch; flex-direction: column; }
  .search-box { max-width: none; flex-basis: auto; }
  .origin-filter { align-self: flex-start; }
  .skill-head { flex-direction: column; }
  .skill-actions { align-self: flex-end; }
  .discover-row { flex-wrap: wrap; }
}
</style>
