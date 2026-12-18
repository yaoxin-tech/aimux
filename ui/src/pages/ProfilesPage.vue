<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { NamedProfile, ProfileImportResult, ProfilePreviewResult, SettingsResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useHostLabels } from '@/composables/useHostLabels';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast } from '@/composables/useToast';
import { isTauriDesktop, openDesktopPath, revealDesktopFile } from '@/platform/desktop';
import { useTasks } from '@/stores/tasks';
import { copyText as copyToClipboard, formatDateTime } from '@/utils/format';
import ProfilePreviewPanel from './ProfilePreviewPanel.vue';
import { sanitizeProfileNameClient, validateProfileJsonClient } from './profileValidation';

const toast = useToast();
const tasks = useTasks();
const { hostLabel } = useHostLabels();
const desktop = isTauriDesktop();

const settings = ref<SettingsResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref('');
const error = ref('');
const pendingItems = ref<Array<{ id: string; host: string; scope: string; reason: string }>>([]);
const pendingSource = ref('');
const dragOver = ref(false);

const profileName = ref('');
const profileNameTouched = ref(false);
const overwriteTarget = ref<NamedProfile | null>(null);
const deleteTarget = ref<NamedProfile | null>(null);
const applyTarget = ref<NamedProfile | null>(null);
const applyRegisterPath = ref(false);
const applyPreview = ref<ProfilePreviewResult | null>(null);
const applyPreviewLoading = ref(false);
const applyPreviewError = ref('');

const importFile = ref<File | null>(null);
const importDraft = ref<Record<string, unknown> | null>(null);
const importApply = ref(false);
const importRegisterPath = ref(false);
const importConfirmOpen = ref(false);
const importPreview = ref<ProfilePreviewResult | null>(null);
const importPreviewLoading = ref(false);
const importPreviewError = ref('');
const fileInput = ref<HTMLInputElement | null>(null);

const cleanProfileName = computed(() => sanitizeProfileNameClient(profileName.value));
const existingSameName = computed(() => (
  cleanProfileName.value
    ? settings.value?.profiles.find((p) => p.name === cleanProfileName.value) || null
    : null
));

const profileNameError = computed(() => {
  const value = profileName.value.trim();
  if (!value) return '';
  if (value.length > 64) return '档案名不能超过 64 个字符';
  if (value.includes('..') || /[/\\]/.test(value) || /[\x00-\x1f]/.test(value)) {
    return '档案名不能包含路径分隔符（/ 或 \\）或连续点号（..）';
  }
  if (/^[.\s]|[.\s]$/.test(value)) return '档案名不能以点号或空格开头/结尾';
  if (!cleanProfileName.value) return '档案名仅支持字母、数字、中文、点（.）、下划线（_）与连字符（-）';
  return '';
});

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    settings.value = await dashboardApi.settings();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function run(key: string, label: string, action: () => Promise<unknown>, message?: string, after?: () => void) {
  busy.value = key;
  error.value = '';
  try {
    const result = await tasks.run(label, action, {
      kind: 'settings',
      success: (res) => message || (typeof (res as { notice?: unknown })?.notice === 'string' ? String((res as { notice: string }).notice) : '已完成'),
    });
    const text = message || (typeof (result as { notice?: unknown })?.notice === 'string' ? String((result as { notice: string }).notice) : '');
    if (text) toast.success(text);
    after?.();
    await load();
    return result;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '操作失败';
    throw err;
  } finally {
    busy.value = '';
  }
}

function profileResultText(name: string, result: ProfileImportResult) {
  const base = `技能 ${result.skills} / 提示词 ${result.prompts} / MCP ${result.mcp} / 仓库 ${result.repos} / 已装插件 ${result.pluginsInstalled.length}`;
  return result.pluginsPending.length ? `档案「${name}」部分完成（${base}）` : `档案「${name}」已应用（${base}）`;
}

function notifyWarnings(result: ProfileImportResult) {
  if (result.warnings?.length) {
    toast.warning('导入提示', result.warnings.join('；'));
  }
}

function saveProfile() {
  const name = profileName.value.trim();
  profileNameTouched.value = true;
  if (!name || profileNameError.value || busy.value) return;
  if (existingSameName.value) {
    overwriteTarget.value = existingSameName.value;
    return;
  }
  void doSaveProfile();
}

async function doSaveProfile() {
  const name = profileName.value.trim();
  overwriteTarget.value = null;
  try {
    await run('profile-save', `保存档案「${name}」`, () => dashboardApi.saveProfile(name), `档案「${name}」已保存`, () => {
      profileName.value = '';
      profileNameTouched.value = false;
    });
  } catch { /* surfaced in error alert */ }
}

function openApplyDialog(profile: NamedProfile) {
  applyTarget.value = profile;
  applyRegisterPath.value = false;
  applyPreview.value = null;
  applyPreviewError.value = '';
  applyPreviewLoading.value = true;
  void dashboardApi.previewNamedProfile(profile.name)
    .then((res) => {
      if (!res.ok) applyPreviewError.value = res.error || '预览失败';
      else applyPreview.value = res;
    })
    .catch((err: unknown) => {
      applyPreviewError.value = err instanceof Error ? err.message : '预览请求失败';
    })
    .finally(() => { applyPreviewLoading.value = false; });
}

async function confirmApplyProfile() {
  if (!applyTarget.value || applyPreviewLoading.value || !applyPreview.value?.ok) return;
  const name = applyTarget.value.name;
  try {
    await run('profile-apply', `应用档案「${name}」`, async () => {
      const result = await dashboardApi.applyProfile(name, applyRegisterPath.value);
      pendingItems.value = result.pluginsPending || [];
      pendingSource.value = name;
      if (result.pluginsPending?.length) {
        toast.warning(`档案「${name}」部分完成`, `${result.pluginsPending.length} 项插件待处理，可在下方查看原因`);
      } else {
        toast.success('档案已应用', profileResultText(name, result));
      }
      notifyWarnings(result);
    });
    applyTarget.value = null;
    applyRegisterPath.value = false;
    applyPreview.value = null;
  } catch { /* surfaced in error alert */ }
}

async function confirmDeleteProfile() {
  if (!deleteTarget.value) return;
  const name = deleteTarget.value.name;
  try {
    await run(`profile-delete:${name}`, `删除档案「${name}」`, () => dashboardApi.deleteProfile(name), `档案「${name}」已删除`, () => {
      deleteTarget.value = null;
    });
  } catch { /* surfaced in error alert */ }
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('文件读取失败'));
    reader.readAsText(file, 'utf-8');
  });
}

async function readProfileFile(file: File | null) {
  importFile.value = file;
  importDraft.value = null;
  importPreview.value = null;
  importPreviewError.value = '';
  error.value = '';
  if (!file) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFileText(file));
  } catch (err) {
    error.value = `档案读取失败：${err instanceof Error ? err.message : 'JSON 解析错误'}`;
    if (fileInput.value) fileInput.value.value = '';
    return;
  }
  const check = validateProfileJsonClient(parsed, settings.value?.meta.version || '');
  if (!check.ok) {
    error.value = `档案校验未通过：${check.error}`;
    importFile.value = null;
    if (fileInput.value) fileInput.value.value = '';
    return;
  }
  importDraft.value = parsed as Record<string, unknown>;
  importApply.value = false;
  importRegisterPath.value = false;
  importConfirmOpen.value = true;
  importPreviewLoading.value = true;
  try {
    const res = await dashboardApi.previewProfileImport(parsed);
    if (!res.ok) {
      importPreviewError.value = res.error || '服务端预览失败';
    } else {
      importPreview.value = {
        ...res,
        warnings: Array.from(new Set([...check.warnings, ...(res.warnings || [])])),
      };
    }
  } catch (err) {
    importPreviewError.value = err instanceof Error ? err.message : '预览请求失败';
  } finally {
    importPreviewLoading.value = false;
  }
}

async function onFilePicked(event: Event) {
  const input = event.target as HTMLInputElement;
  await readProfileFile(input.files?.[0] || null);
}

function onDrop(event: DragEvent) {
  dragOver.value = false;
  const file = event.dataTransfer?.files?.[0] || null;
  if (file && !/\.json$/i.test(file.name)) {
    error.value = '请拖入 .json 格式的档案文件';
    return;
  }
  void readProfileFile(file);
}

async function confirmImport() {
  if (!importDraft.value || !importFile.value || importPreviewLoading.value || importPreviewError.value) return;
  const label = importFile.value.name;
  try {
    await run('profile-import', `导入档案 ${label}`, async () => {
      const result = await dashboardApi.importProfile(importDraft.value, importApply.value, importRegisterPath.value);
      pendingItems.value = result.pluginsPending || [];
      pendingSource.value = label;
      if (importApply.value) {
        if (result.pluginsPending?.length) {
          toast.warning('档案已导入，部分插件待处理', `${result.pluginsPending.length} 项待处理，可在下方查看原因`);
        } else {
          toast.success('档案已导入并应用', profileResultText(label, result));
        }
      } else {
        toast.success('档案已导入', `技能 ${result.skills} / 提示词 ${result.prompts} / MCP ${result.mcp} / 仓库 ${result.repos}（未重放插件安装）`);
      }
      notifyWarnings(result);
    });
    importConfirmOpen.value = false;
    importDraft.value = null;
    importPreview.value = null;
    importFile.value = null;
    if (fileInput.value) fileInput.value.value = '';
  } catch { /* surfaced in error alert */ }
}

function profileFilePath(name: string): string {
  const home = settings.value?.meta.home || '';
  return `${home}/profiles/${name}.json`;
}

function revealProfile(name: string) {
  revealDesktopFile(profileFilePath(name));
}

async function copyProfilePath(name: string) {
  const path = profileFilePath(name);
  if (await copyToClipboard(path)) toast.success('已复制档案路径', path);
  else toast.error('复制失败', path);
}

function onExportCurrentClick() {
  if (desktop) {
    toast.info('已交给系统下载管理器保存', 'WebView 附件下载保存至系统「下载」目录；也可先将状态保存为命名快照后直接定位文件', {
      duration: 10_000,
      action: {
        label: '打开快照目录',
        run: () => openDesktopPath(`${settings.value?.meta.home || ''}/profiles`),
      },
    });
  } else {
    toast.success('开始下载当前状态 JSON', '文件由浏览器保存到默认下载目录');
  }
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="档案迁移" description="将当前插件、技能、提示词、MCP 与仓库状态保存为装机快照，或跨机器导入导出。">
    <template #actions>
      <AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="14" />刷新</AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="loadError || error" tone="danger" title="操作未完成" :description="loadError || error" />
  <AppSkeleton v-if="loading && !settings" variant="cards" :count="3" />

  <section v-if="pendingItems.length" class="card pending-card" role="alert">
    <header>
      <div>
        <h2>「{{ pendingSource }}」有 {{ pendingItems.length }} 项插件待处理</h2>
        <p>库与仓库已恢复；以下插件未能自动重放，可查看原因后手动安装。</p>
      </div>
      <AppButton size="sm" variant="ghost" @click="pendingItems = []">收起</AppButton>
    </header>
    <ul class="pending-list">
      <li v-for="(item, idx) in pendingItems" :key="`${item.id}-${item.host}-${idx}`">
        <div>
          <strong class="mono">{{ item.id }}</strong>
          <span class="pending-meta">{{ hostLabel(item.host) }} · {{ item.scope === 'project' ? '项目级' : '用户级' }}</span>
          <p>{{ item.reason }}</p>
        </div>
        <RouterLink custom :to="{ path: '/plugins', query: { install: item.id } }" v-slot="{ navigate }">
          <AppButton size="sm" @click="navigate">前往安装</AppButton>
        </RouterLink>
      </li>
    </ul>
  </section>

  <div v-if="settings && !loading" class="settings-stack">
    <section class="card group">
      <div class="group-head">
        <div>
          <h2>命名档案（装机快照）</h2>
          <div class="group-desc path-line">快照保存在 <AppPath :value="`${settings.meta.home}/profiles`" :max="64" />，支持中文档案名，可单独导出给团队成员一键装机。</div>
        </div>
      </div>
      <div class="save-row">
        <div class="profile-name-field">
          <input
            v-model="profileName"
            class="text-input"
            :aria-invalid="Boolean(profileNameError && (profileNameTouched || profileName.trim()))"
            placeholder="输入档案名，如 team-base 或 团队基线"
            aria-label="新档案名称"
            @blur="profileNameTouched = true"
            @keyup.enter="saveProfile"
          />
          <span v-if="profileNameError && (profileNameTouched || profileName.trim())" class="field-error">
            <AppIcon name="alert" :size="12" />{{ profileNameError }}
          </span>
          <span v-else-if="existingSameName" class="field-warn">
            <AppIcon name="alert" :size="12" />将覆盖同名快照「{{ existingSameName.name }}」<template v-if="existingSameName.savedAt">（保存于 {{ formatDateTime(existingSameName.savedAt) }}）</template>
          </span>
        </div>
        <AppButton variant="primary" size="sm" :loading="busy === 'profile-save'" :disabled="!profileName.trim() || Boolean(profileNameError) || Boolean(busy)" @click="saveProfile">
          <AppIcon name="plus" :size="13" />保存当前状态为快照
        </AppButton>
      </div>

      <AppEmptyState
        v-if="!settings.profiles.length"
        illustration="folder"
        title="还没有命名档案"
        description="在上方输入档案名并保存，即可记录当前插件、技能、提示词、MCP 与仓库状态。"
      />
      <div v-else class="profile-list">
        <article v-for="profile in settings.profiles" :key="profile.name" class="profile-row">
          <div class="profile-identity">
            <strong>{{ profile.name }}</strong>
            <time v-if="profile.savedAt">保存于 {{ formatDateTime(profile.savedAt) }}</time>
          </div>
          <div v-if="profile.counts" class="profile-stats">
            <span>插件 <b class="num">{{ profile.counts.plugins }}</b></span>
            <span>技能 <b class="num">{{ profile.counts.skills }}</b></span>
            <span>提示词 <b class="num">{{ profile.counts.prompts }}</b></span>
            <span>MCP <b class="num">{{ profile.counts.mcp }}</b></span>
            <span>仓库 <b class="num">{{ profile.counts.repos }}</b></span>
          </div>
          <p v-else class="profile-unknown">保存时间未知 · 内容统计不可读</p>
          <div class="row-actions">
            <AppButton size="sm" variant="primary" @click="openApplyDialog(profile)">应用</AppButton>
            <a class="icon-link" :href="`/api/profile/export?name=${encodeURIComponent(profile.name)}`" :download="`${profile.name}.json`" title="导出该档案 JSON" @click="toast.success('开始导出档案 JSON', `${profile.name}.json`)">
              <AppIcon name="download" :size="13" />导出
            </a>
            <template v-if="desktop">
              <AppButton size="sm" variant="ghost" :aria-label="`打开 ${profile.name} 所在目录`" title="在资源管理器中定位快照文件" @click="revealProfile(profile.name)">
                <AppIcon name="folder" :size="13" />
              </AppButton>
              <AppButton size="sm" variant="ghost" :aria-label="`复制 ${profile.name} 文件路径`" title="复制快照文件路径" @click="copyProfilePath(profile.name)">
                <AppIcon name="copy" :size="13" />
              </AppButton>
            </template>
            <AppButton size="sm" variant="ghost" class="danger-text" aria-label="删除档案" @click="deleteTarget = profile">
              <AppIcon name="trash" :size="13" />
            </AppButton>
          </div>
        </article>
      </div>
    </section>

    <section class="card group transfer-card">
      <div class="transfer-icon"><AppIcon name="download" :size="18" /></div>
      <div class="transfer-body">
        <h2>导出当前状态</h2>
        <p class="group-desc">将此刻的完整状态下载为 JSON 快照，可用于备份或换机迁移。</p>
        <ul class="transfer-list">
          <li>包含：插件安装记录、技能 / 提示词 / MCP 库、仓库列表</li>
          <li>不包含：PATH 接管项（导入重放时需单独显式勾选）</li>
        </ul>
      </div>
      <div class="transfer-action">
        <a class="export-btn" href="/api/profile/export" download @click="onExportCurrentClick">
          <AppIcon name="download" :size="13" />下载当前状态 JSON
        </a>
      </div>
    </section>

    <section
      class="card group transfer-card drop-zone"
      :class="{ 'is-dragover': dragOver }"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <div class="transfer-icon"><AppIcon name="folder" :size="18" /></div>
      <div class="transfer-body">
        <h2>从 JSON 导入</h2>
        <p class="group-desc">{{ dragOver ? '松开鼠标即可读取档案文件…' : '拖入 .json 档案文件到此处，或点击右侧按钮选择。' }}</p>
        <ul class="transfer-list">
          <li>技能、提示词、MCP 库与仓库列表总是恢复</li>
          <li>插件安装重放与 PATH 写入默认关闭，均需显式勾选</li>
        </ul>
      </div>
      <div class="transfer-action">
        <AppButton size="sm" @click="fileInput?.click()">选择档案文件…</AppButton>
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onFilePicked" />
      </div>
    </section>
  </div>

  <AppDialog :model-value="Boolean(applyTarget)" :title="`应用档案「${applyTarget?.name}」`" width="640px" :close-on-overlay="false" :busy="Boolean(busy)" @update:model-value="!$event && (applyTarget = null)">
    <p>将恢复档案中的技能、提示词、MCP 库与仓库列表，并重放注册表中存在的插件安装。请核对以下变更预览：</p>
    <ProfilePreviewPanel :preview="applyPreview" :loading="applyPreviewLoading" :error="applyPreviewError" :plugin-replay="true" />
    <label class="check-row danger-check">
      <input v-model="applyRegisterPath" type="checkbox" />
      <span>允许重放时注册用户 PATH（默认不勾选，不修改系统环境变量）</span>
    </label>
    <template #footer>
      <AppButton :disabled="busy === 'profile-apply'" @click="applyTarget = null">取消</AppButton>
      <AppButton variant="primary" :loading="busy === 'profile-apply'" :disabled="applyPreviewLoading || !applyPreview?.ok" @click="confirmApplyProfile">确认应用</AppButton>
    </template>
  </AppDialog>

  <AppDialog v-model="importConfirmOpen" title="导入档案文件" width="640px" :close-on-overlay="false" :busy="Boolean(busy)">
    <p>已读取并通过格式校验：<strong>{{ importFile?.name }}</strong>。导入前请确认以下变更与版本提示：</p>
    <ProfilePreviewPanel :preview="importPreview" :loading="importPreviewLoading" :error="importPreviewError" :plugin-replay="importApply" />
    <div class="import-options">
      <label class="check-row">
        <input v-model="importApply" type="checkbox" />
        <span>同时重放注册表中存在的插件安装（库与仓库不受此项影响）</span>
      </label>
      <label class="check-row" :class="{ muted: !importApply }">
        <input v-model="importRegisterPath" type="checkbox" :disabled="!importApply" />
        <span>重放时允许注册用户 PATH（默认不勾选）</span>
      </label>
    </div>
    <template #footer>
      <AppButton :disabled="busy === 'profile-import'" @click="importConfirmOpen = false">取消</AppButton>
      <AppButton variant="primary" :loading="busy === 'profile-import'" :disabled="importPreviewLoading || Boolean(importPreviewError) || !importPreview?.ok" @click="confirmImport">确认导入</AppButton>
    </template>
  </AppDialog>

  <AppConfirmDialog
    :model-value="Boolean(overwriteTarget)"
    title="覆盖同名档案快照"
    tone="warning"
    confirm-label="覆盖并保存"
    :busy="busy === 'profile-save'"
    :description="overwriteTarget ? `已存在同名快照「${overwriteTarget.name}」，保存将用当前状态完整替换该快照文件。` : ''"
    :items="overwriteTarget ? [
      { label: '被覆盖的快照', detail: `profiles/${overwriteTarget.name}.json` },
      { label: '原保存时间', detail: overwriteTarget.savedAt ? formatDateTime(overwriteTarget.savedAt) : '未知' },
      { label: '不影响当前运行环境', detail: '仅替换快照文件，不会改动已安装插件' },
    ] : []"
    @update:model-value="!$event && (overwriteTarget = null)"
    @confirm="doSaveProfile"
  />

  <AppConfirmDialog
    :model-value="Boolean(deleteTarget)"
    title="删除命名档案"
    tone="danger"
    confirm-label="确认删除"
    :busy="Boolean(deleteTarget && busy === `profile-delete:${deleteTarget.name}`)"
    :description="deleteTarget ? `将删除档案快照文件「${deleteTarget.name}」。此操作仅删除快照，不影响当前已安装的插件、技能、提示词或 MCP 配置。` : ''"
    :items="deleteTarget ? [
      { label: `快照文件：profiles/${deleteTarget.name}.json`, detail: deleteTarget.savedAt ? `保存于 ${formatDateTime(deleteTarget.savedAt)}` : '保存时间未知' },
      { label: '不影响当前运行环境', detail: '已安装插件继续由宿主独立触发' },
    ] : []"
    @update:model-value="!$event && (deleteTarget = null)"
    @confirm="confirmDeleteProfile"
  />
</template>

<style scoped>
.pending-card { margin-bottom: 14px; padding: 14px 16px; border-color: color-mix(in srgb, var(--warning) 35%, var(--border-default)); background: color-mix(in srgb, var(--warning-soft) 35%, var(--bg-surface)); }
.pending-card > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.pending-card h2 { margin: 0; font-size: 14px; }
.pending-card header p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.pending-list { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.pending-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.pending-list li > div { display: grid; gap: 2px; min-width: 0; }
.pending-meta { color: var(--text-muted); font-size: 11px; }
.pending-list p { margin: 0; color: var(--text-secondary); font-size: 11.5px; overflow-wrap: anywhere; }

.path-line { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.save-row { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 12px; border: 1px dashed var(--border-default); border-radius: var(--radius-md); background: var(--bg-subtle); }
.save-row .text-input { width: 260px; height: 30px; font-size: 12px; }
.profile-name-field { display: grid; flex: 1; gap: 4px; }
.profile-name-field .field-error { display: flex; align-items: center; gap: 4px; font-size: 11px; }
.profile-name-field .field-warn { display: flex; align-items: center; gap: 4px; color: var(--warning); font-size: 11px; }
.danger-check { margin-top: 12px; }

.profile-list { display: grid; gap: 8px; margin-top: 14px; }
.profile-row { display: flex; align-items: center; gap: 16px; padding: 12px 14px; border: 1px solid var(--border-default); border-radius: var(--radius-md); background: var(--bg-subtle); transition: border-color var(--dur-fast) ease; }
.profile-row:hover { border-color: var(--border-strong); }
.profile-identity { display: grid; gap: 3px; flex: 1 1 auto; min-width: 0; }
.profile-identity strong { font-size: 13px; overflow-wrap: anywhere; }
.profile-identity time { color: var(--text-muted); font-size: 11px; }
.profile-stats { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; flex-shrink: 0; }
.profile-stats span { padding: 2px 8px; border: 1px solid var(--border-default); border-radius: 999px; background: var(--bg-surface); color: var(--text-secondary); font-size: 11px; white-space: nowrap; }
.profile-stats b { margin-left: 2px; color: var(--text-primary); font-weight: 600; }
.profile-unknown { flex: 1; margin: 0; color: var(--text-muted); font-size: 11px; }
.danger-text { color: var(--danger); }
.icon-link { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-secondary); font-size: 11.5px; text-decoration: none; }
.icon-link:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }

.transfer-card { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 16px; }
.transfer-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: var(--radius-sm); background: var(--accent-soft); color: var(--accent); }
.transfer-body { display: grid; gap: 2px; min-width: 0; }
.transfer-body h2 { margin: 0; font-size: 14px; }
.transfer-list { margin: 6px 0 0; padding-left: 15px; color: var(--text-muted); font-size: 11.5px; line-height: 1.7; }
.transfer-action { flex-shrink: 0; }
.export-btn { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-primary); font-size: 11.5px; font-weight: 500; white-space: nowrap; transition: border-color var(--dur-fast) ease, background-color var(--dur-fast) ease; }
.export-btn:hover { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); text-decoration: none; }
.drop-zone { border-style: dashed; transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease; }
.drop-zone.is-dragover { border-color: var(--accent); background: var(--accent-soft); }

.import-options { display: grid; gap: 10px; margin-top: 12px; }

@media (max-width: 860px) {
  .group-head, .profile-row { flex-direction: column; align-items: stretch; }
  .profile-stats { justify-content: flex-start; }
  .profile-row .row-actions { justify-content: flex-end; }
  .save-row { flex-wrap: wrap; }
  .save-row .text-input { width: 100%; }
  .transfer-card { grid-template-columns: auto minmax(0, 1fr); }
  .transfer-action { grid-column: 2; justify-self: start; }
}
</style>
