<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { PluginCatalogResponse, RepoPluginItem, RepoSummary } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { validateRepoInput } from '@/composables/useRepoInput';
import { useToast } from '@/composables/useToast';
import { useTasks } from '@/stores/tasks';
import { formatDateTime } from '@/utils/format';

const props = defineProps<{ catalog: PluginCatalogResponse | null }>();
const emit = defineEmits<{
  refresh: [];
  install: [pluginId: string];
}>();

const urlDraft = reactive({ url: '' });
const { draftRestored, clearDraft } = useFormDraft('repo-add', urlDraft, { url: '' });
const repoUrl = computed({
  get: () => urlDraft.url,
  set: (value: string) => { urlDraft.url = value; },
});
const urlTouched = ref(false);
const pending = ref<string[]>([]);
const error = ref('');
const mirrorUrl = ref('');
const mirrorOpen = ref(false);
const pluginSearch = ref('');
const removeTarget = ref<RepoSummary | null>(null);
const urlInput = ref<HTMLInputElement | null>(null);
const toast = useToast();
const tasks = useTasks();

function validateRepoUrl(raw: string): string {
  return validateRepoInput(raw);
}

const urlError = computed(() => validateRepoUrl(repoUrl.value));
const mirrorError = computed(() => validateRepoUrl(mirrorUrl.value));
const hasUnconfiguredOfficial = computed(() => Boolean(props.catalog?.repos.some((repo) => repo.unconfigured)));
const officialConfigured = computed(() => Boolean(props.catalog?.repos.some((repo) => repo.official && !repo.unconfigured)));

const filteredRepoPlugins = computed(() => {
  const list = props.catalog?.repoPlugins || [];
  const kw = pluginSearch.value.trim().toLowerCase();
  if (!kw) return list;
  return list.filter((item) => `${item.id} ${item.name} ${item.description} ${item.repoName} ${item.repo} ${item.author || ''}`
    .toLowerCase()
    .includes(kw));
});

function isPending(key: string): boolean {
  return pending.value.includes(key);
}

function isPluginPending(item: RepoPluginItem): boolean {
  return isPending(`fetch:${item.repo}:${item.id}`) || isPending(`update:${item.repo}:${item.id}`);
}

function prefillRepo(url: string) {
  repoUrl.value = url;
  urlTouched.value = false;
  urlInput.value?.focus();
}

function focusAddRepo() {
  urlInput.value?.scrollIntoView?.({ block: 'nearest' });
  urlInput.value?.focus();
}
defineExpose({ prefillRepo, focusAddRepo });

interface NoticeSpec {
  title: string;
  detail?: string;
  tone?: 'success' | 'warning' | 'info';
  action?: { label: string; run: () => void | Promise<void> };
}

async function run(
  key: string,
  label: string,
  action: () => Promise<Record<string, unknown>>,
  describe: (result: Record<string, unknown>) => NoticeSpec,
  after?: () => void,
) {
  pending.value = [...pending.value, key];
  error.value = '';
  try {
    const result = await tasks.run(label, action, {
      kind: 'repo',
      success: (res) => describe(res).title,
    });
    const spec = describe(result);
    toast.push({ tone: spec.tone || 'success', title: spec.title, description: spec.detail, action: spec.action });
    after?.();
    emit('refresh');
    return result;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '仓库操作失败';
    throw err;
  } finally {
    pending.value = pending.value.filter((item) => item !== key);
  }
}

function describeRepoResult(message: string): (result: Record<string, unknown>) => NoticeSpec {
  return (result) => {
    const refresh = result.refresh as { ok?: boolean; error?: string; unconfigured?: boolean } | undefined;
    const results = Array.isArray(result.results) ? result.results as Array<{ ok?: boolean; error?: string; unconfigured?: boolean }> : [];
    const realFailure = results.find((item) => !item.ok && !item.unconfigured);
    if (refresh?.unconfigured) {
      return { title: '官方市场源暂未发布', detail: '不影响内置插件使用；可在下方直接添加内网镜像或本地仓库', tone: 'info' };
    }
    if (results.length && !realFailure && results.some((item) => item.unconfigured)) {
      return { title: message, detail: '官方市场源暂未发布，其余仓库正常' };
    }
    if (realFailure) {
      return { title: '部分仓库刷新失败', detail: String(realFailure.error || '请检查网络或地址后重试'), tone: 'warning' };
    }
    if (refresh && refresh.ok === false) {
      return { title: `${message}，但首次刷新失败`, detail: String(refresh.error || '请检查网络或地址后重试'), tone: 'warning' };
    }
    const extra = typeof result.note === 'string' ? `：${result.note}` : '';
    return { title: `${message}${extra}` };
  };
}

async function addRepo() {
  urlTouched.value = true;
  const url = repoUrl.value.trim();
  if (!url || urlError.value || isPending('add')) return;
  try {
    await run('add', `添加仓库 ${url}`, () => dashboardApi.repoAction('add', { url }), describeRepoResult(`已添加仓库：${url}`), () => {
      repoUrl.value = '';
      urlTouched.value = false;
    });
  } catch { /* surfaced in error alert */ }
}

async function saveMirror() {
  const url = mirrorUrl.value.trim();
  if (!url || mirrorError.value || isPending('mirror')) return;
  try {
    await run('mirror', '设置官方市场镜像', () => dashboardApi.repoAction('set-official', { url }), describeRepoResult('已切换官方市场镜像源'), () => {
      mirrorUrl.value = '';
      mirrorOpen.value = false;
    });
  } catch { /* surfaced in error alert */ }
}

async function refreshRepo(url?: string) {
  const key = url ? `refresh:${url}` : 'refresh-all';
  if (isPending(key)) return;
  try {
    await run(key, url ? '刷新仓库索引' : '刷新全部仓库索引', () => dashboardApi.repoAction('refresh', url ? { url } : {}), describeRepoResult(url ? '仓库索引已刷新' : '全部仓库索引已刷新'));
  } catch { /* surfaced in error alert */ }
}

async function confirmRemove() {
  if (!removeTarget.value || isPending(`remove:${removeTarget.value.url}`)) return;
  const url = removeTarget.value.url;
  const name = removeTarget.value.name || url;
  try {
    await run(`remove:${url}`, '移除插件仓库', () => dashboardApi.repoAction('remove', { url }), () => ({
      title: `已移除仓库「${name}」`,
      detail: '已安装插件不受影响',
      action: {
        label: '撤销移除',
        run: async () => {
          try {
            await tasks.run('重新添加仓库', () => dashboardApi.repoAction('add', { url }), { kind: 'repo', success: () => '仓库已恢复' });
            toast.success('已恢复仓库', url);
            emit('refresh');
          } catch (err) {
            toast.error('恢复失败', err instanceof Error ? err.message : '请手动重新添加');
          }
        },
      },
    }), () => {
      removeTarget.value = null;
    });
  } catch { /* surfaced in error alert */ }
}

async function fetchPlugin(item: RepoPluginItem) {
  const key = `fetch:${item.repo}:${item.id}`;
  if (isPluginPending(item)) return;
  try {
    await run(key, `获取 ${item.id} v${item.version}`, () => dashboardApi.repoAction('fetch', { id: item.id, repo: item.repo }), () => ({
      title: `已获取到本地：${item.id} v${item.version}`,
      detail: '尚未安装到宿主，点击「安装」即可部署',
      action: { label: '立即安装', run: () => emit('install', item.id) },
    }));
  } catch { /* surfaced in error alert */ }
}

async function updatePlugin(item: RepoPluginItem) {
  const key = `update:${item.repo}:${item.id}`;
  if (isPluginPending(item)) return;
  try {
    await run(key, `更新 ${item.id}`, () => dashboardApi.repoAction('update', { id: item.id }), () => ({ title: `已更新 ${item.id}`, detail: '已重新应用安装效果' }));
  } catch { /* surfaced in error alert */ }
}
</script>

<template>
  <section class="repo-panel">
    <AppAlert v-if="error" tone="danger" title="仓库操作未完成" :description="error" />

    <div class="card add-repo">
      <div>
        <h2>添加插件仓库</h2>
        <p>支持 http(s) index.json、git 仓库（含 gh:owner/repo）或本地目录；下载时按索引 sha256 校验，「获取」只放进本地插件库，不等于安装到宿主。</p>
      </div>
      <p v-if="draftRestored && repoUrl" class="draft-hint">
        <AppIcon name="clock" :size="12" />已恢复上次未提交的地址
        <button type="button" @click="clearDraft(); repoUrl = ''">清除</button>
      </p>
      <div class="add-row">
        <div class="url-field">
          <input
            ref="urlInput"
            v-model="repoUrl"
            class="mono text-input"
            aria-label="插件仓库地址"
            :aria-invalid="Boolean(urlError && (urlTouched || repoUrl.trim()))"
            placeholder="https://…/index.json 或 gh:owner/repo 或本地目录"
            @blur="urlTouched = true"
            @keyup.enter="addRepo"
          />
          <p v-if="urlError && (urlTouched || repoUrl.trim())" class="field-error">
            <AppIcon name="alert" :size="12" />{{ urlError }}
          </p>
        </div>
        <AppButton variant="primary" size="sm" :loading="isPending('add')" :disabled="!repoUrl.trim() || Boolean(urlError)" @click="addRepo">添加仓库</AppButton>
        <AppButton size="sm" :loading="isPending('refresh-all')" :disabled="!props.catalog?.repos.length" @click="refreshRepo()">全部刷新</AppButton>
      </div>
    </div>

    <section class="card mirror-settings" :class="{ 'needs-setup': hasUnconfiguredOfficial }" aria-label="镜像源设置">
      <div class="mirror-head">
        <div class="mirror-copy">
          <div class="mirror-title">
            <AppIcon name="settings" :size="14" />
            <strong>镜像源设置</strong>
            <AppBadge v-if="hasUnconfiguredOfficial" variant="outline" tone="warning">官方源暂未发布</AppBadge>
            <AppBadge v-else-if="officialConfigured" variant="outline" tone="neutral">已配置官方源</AppBadge>
          </div>
          <p>
            {{ hasUnconfiguredOfficial
              ? '官方插件市场源暂未发布，不影响内置插件与本地仓库使用；内网或离线环境可切换为团队镜像源。'
              : '可选：将官方插件市场源替换为内网镜像（支持 index.json、Git 仓库或本地目录）。' }}
          </p>
        </div>
        <AppButton size="sm" variant="ghost" :aria-expanded="mirrorOpen" @click="mirrorOpen = !mirrorOpen">
          {{ mirrorOpen ? '收起设置' : '设置镜像源…' }}
        </AppButton>
      </div>
      <div v-if="mirrorOpen" class="mirror-form">
        <div class="mirror-field">
          <input
            v-model="mirrorUrl"
            class="mono text-input"
            aria-label="镜像源地址"
            :aria-invalid="Boolean(mirrorError && mirrorUrl.trim())"
            placeholder="https://…/index.json 或 gh:owner/repo 或本地目录"
            @keyup.enter="saveMirror"
          />
          <p v-if="mirrorError && mirrorUrl.trim()" class="field-error"><AppIcon name="alert" :size="12" />{{ mirrorError }}</p>
        </div>
        <AppButton variant="primary" size="sm" :loading="isPending('mirror')" :disabled="!mirrorUrl.trim() || Boolean(mirrorError)" @click="saveMirror">保存并刷新</AppButton>
      </div>
    </section>

    <div v-if="props.catalog?.repos.length" class="repo-list">
      <article v-for="repo in props.catalog.repos" :key="repo.url" class="card repo-row">
        <div class="repo-info">
          <div class="repo-title">
            <strong>{{ repo.name || repo.url }}</strong>
            <AppBadge v-if="repo.official" variant="outline" tone="info">官方</AppBadge>
            <AppBadge v-if="repo.unconfigured" variant="outline" tone="neutral">官方源暂未发布</AppBadge>
            <AppBadge v-else variant="outline" :tone="repo.error ? 'danger' : repo.pluginCount ? 'success' : 'neutral'">
              {{ repo.error ? '刷新失败' : repo.pluginCount ? `${repo.pluginCount} 个插件` : '未刷新' }}
            </AppBadge>
          </div>
          <p class="mono">{{ repo.url }}</p>
          <small v-if="repo.unconfigured" class="muted">尚未获取到远程索引；可在上方「镜像源设置」切换为团队镜像源</small>
          <small v-else-if="repo.error" class="danger-text">{{ repo.error }}</small>
          <small v-else-if="repo.fetchedAt">上次刷新：{{ formatDateTime(repo.fetchedAt) }}</small>
        </div>
        <div class="row-actions">
          <AppButton size="sm" :loading="isPending(`refresh:${repo.url}`)" :disabled="isPending(`remove:${repo.url}`)" @click="refreshRepo(repo.url)">刷新</AppButton>
          <AppButton size="sm" variant="danger" :loading="isPending(`remove:${repo.url}`)" :disabled="isPending(`refresh:${repo.url}`)" @click="removeTarget = repo">移除</AppButton>
        </div>
      </article>
    </div>
    <AppEmptyState v-else class="card" icon="folder" title="还没有插件仓库" description="添加仓库并刷新索引后，可获取的插件会出现在下方。" />

    <div class="section-head">
      <div class="section-title">
        <h2>仓库插件（{{ props.catalog?.channel || 'latest' }} 通道）</h2>
        <span v-if="props.catalog?.repoPlugins.length" class="muted num">
          {{ pluginSearch.trim() ? `${filteredRepoPlugins.length} / ${props.catalog.repoPlugins.length}` : props.catalog.repoPlugins.length }} 个
        </span>
      </div>
      <div v-if="props.catalog?.repoPlugins.length" class="search-box">
        <AppIcon name="search" :size="14" />
        <input v-model="pluginSearch" type="search" placeholder="搜索仓库插件名称、ID 或描述…" aria-label="搜索仓库插件" />
        <button v-if="pluginSearch" type="button" class="clear-search" aria-label="清空搜索" @click="pluginSearch = ''">
          <AppIcon name="x" :size="12" />
        </button>
      </div>
    </div>
    <AppEmptyState v-if="!props.catalog?.repoPlugins.length" class="card" icon="plugins" title="暂无可下载插件" description="先添加并刷新仓库索引；离线或内网环境可指向本地目录。" />
    <AppEmptyState
      v-else-if="!filteredRepoPlugins.length"
      class="card"
      icon="search"
      title="没有匹配的仓库插件"
      :description="`没有名称、ID 或描述包含「${pluginSearch.trim()}」的插件。`"
    >
      <AppButton size="sm" @click="pluginSearch = ''">清空搜索</AppButton>
    </AppEmptyState>
    <section v-else class="repo-plugin-list">
      <article v-for="item in filteredRepoPlugins" :key="`${item.repo}:${item.id}`" class="card repo-plugin">
        <div class="plugin-main">
          <div class="plugin-title">
            <strong>{{ item.name }}</strong>
            <span v-if="!item.bundled || item.state === 'update'" class="mono">v{{ item.version }}</span>
            <AppBadge variant="outline" :tone="item.official ? 'info' : 'neutral'">{{ item.official ? '官方' : '社区' }}</AppBadge>
            <AppBadge v-if="item.state === 'update'" variant="outline" tone="warning">本地 v{{ item.localVersion }} 可更新</AppBadge>
            <AppBadge v-else-if="item.bundled" variant="outline" tone="info">随客户端内置</AppBadge>
            <AppBadge v-else-if="item.state === 'downloaded'" variant="outline" tone="success">已获取{{ item.installed ? ' · 已安装' : '' }}</AppBadge>
            <AppBadge v-else-if="item.state === 'blocked'" variant="outline" tone="danger">版本受限</AppBadge>
          </div>
          <p>{{ item.description || '暂无描述' }}</p>
          <p v-if="item.notes.length" class="notes">更新说明：{{ item.notes.join('；') }}</p>
          <p v-if="item.blockedReason" class="danger-text">{{ item.blockedReason }}</p>
          <small class="mono muted">来源：{{ item.repoName }} · {{ item.repo }}</small>
        </div>
        <div class="row-actions">
          <AppButton
            v-if="item.state === 'available' || item.state === 'blocked'"
            size="sm"
            variant="primary"
            title="从仓库下载到本地插件库（不写入宿主配置）"
            :loading="isPending(`fetch:${item.repo}:${item.id}`)"
            :disabled="item.state === 'blocked' || isPending(`update:${item.repo}:${item.id}`)"
            @click="fetchPlugin(item)"
          >获取</AppButton>
          <template v-else-if="item.state === 'update'">
            <AppButton size="sm" variant="primary" :loading="isPending(`update:${item.repo}:${item.id}`)" :disabled="isPending(`fetch:${item.repo}:${item.id}`)" @click="updatePlugin(item)">更新</AppButton>
            <AppButton size="sm" @click="emit('install', item.id)">安装</AppButton>
          </template>
          <AppButton v-else size="sm" variant="primary" @click="emit('install', item.id)">{{ item.installed ? '重新安装' : '安装' }}</AppButton>
        </div>
      </article>
    </section>

    <AppConfirmDialog
      :model-value="Boolean(removeTarget)"
      title="移除插件仓库"
      tone="warning"
      confirm-label="确认移除"
      :busy="Boolean(removeTarget && isPending(`remove:${removeTarget.url}`))"
      :description="removeTarget ? `将移除仓库 ${removeTarget.name || removeTarget.url} 及其缓存索引。` : ''"
      :items="[
        { label: '仅移除索引与缓存', detail: '已下载到本地和已安装到宿主的插件均不受影响' },
        { label: '可在 8 秒内一键撤销', detail: '撤销会重新添加该仓库地址' },
      ]"
      @update:model-value="!$event && (removeTarget = null)"
      @confirm="confirmRemove"
    />
  </section>
</template>

<style scoped>
.add-repo { display: grid; gap: 12px; padding: var(--card-p, 15px) 16px; margin-bottom: 12px; border-color: var(--border-strong); }
.add-repo h2, .section-head h2 { margin: 0; font-size: 15px; }
.add-repo p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.6; }
.add-row { display: flex; align-items: flex-start; gap: 8px; }
.url-field { display: grid; flex: 1; min-width: 0; gap: 4px; }
.url-field .field-error, .mirror-field .field-error { display: flex; align-items: center; gap: 4px; margin: 0; color: var(--danger); font-size: 11px; }
.add-row .text-input { width: 100%; height: var(--control-h, 30px); font-size: 12px; }
.draft-hint { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--text-muted); font-size: 11px; }
.draft-hint button { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; }
.mirror-settings { display: grid; gap: 10px; margin-bottom: 16px; padding: 10px 14px; background: var(--bg-subtle); }
.mirror-settings.needs-setup { border-color: color-mix(in srgb, var(--warning) 35%, var(--border-default)); background: color-mix(in srgb, var(--warning-soft) 45%, var(--bg-surface)); }
.mirror-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mirror-copy { min-width: 0; }
.mirror-title { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; color: var(--text-secondary); }
.mirror-title strong { color: var(--text-primary); font-size: 12.5px; font-weight: 600; }
.mirror-head p { margin: 3px 0 0; color: var(--text-muted); font-size: 11.5px; line-height: 1.55; }
.mirror-form { display: flex; align-items: flex-start; gap: 8px; padding-top: 8px; border-top: 1px dashed var(--border-default); }
.mirror-field { display: grid; flex: 1; min-width: 0; gap: 4px; }
.repo-list { display: grid; gap: 8px; margin-bottom: 20px; }
.repo-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; }
.repo-info { min-width: 0; }
.repo-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.repo-title strong { font-size: 13px; }
.repo-info p { margin: 4px 0 2px; color: var(--text-secondary); font-size: 11px; overflow-wrap: anywhere; }
.repo-info small { color: var(--text-muted); font-size: 11px; }
.section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin: 18px 0 10px; }
.section-title { display: flex; align-items: baseline; gap: 8px; }
.search-box { display: flex; align-items: center; gap: 6px; width: min(320px, 100%); padding: 0 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.search-box input { width: 100%; min-width: 0; height: var(--control-h, 28px); padding: 0; border: 0; background: transparent; outline: none; font-size: 12px; }
.clear-search { display: grid; place-items: center; padding: 2px; border: 0; border-radius: 4px; background: transparent; color: var(--text-muted); cursor: pointer; }
.clear-search:hover { background: var(--bg-hover); color: var(--text-primary); }
.repo-plugin-list { display: grid; gap: 10px; }
.repo-plugin { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: var(--card-p, 14px) 16px; }
.plugin-main { min-width: 0; }
.plugin-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.plugin-title .mono { color: var(--text-muted); font-size: 11px; }
.plugin-main > p { margin: 4px 0; color: var(--text-secondary); font-size: 12px; }
.plugin-main .notes { color: var(--text-primary); }
.plugin-main small { display: block; margin-top: 6px; overflow-wrap: anywhere; }
.row-actions { display: flex; align-items: center; flex-shrink: 0; gap: 6px; }
.danger-text { color: var(--danger); font-size: 11px; }
.muted { color: var(--text-muted); font-size: 11px; }
@media (max-width: 760px) {
  .add-row, .repo-row, .repo-plugin, .mirror-form { flex-direction: column; align-items: stretch; }
  .search-box { width: 100%; }
  .row-actions { justify-content: flex-end; }
}
</style>
