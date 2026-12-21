<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { HostBackupItem, SettingsResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useToast } from '@/composables/useToast';
import { useHostLabels } from '@/composables/useHostLabels';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useOptionalRouter } from '@/composables/useUrlQuery';
import { isTauriDesktop, revealDesktopFile } from '@/platform/desktop';
import { openHelp } from '@/platform/external';
import { usePreferencesStore } from '@/stores/preferences';
import { useTasks } from '@/stores/tasks';
import { checkForUpdates, downloadAndInstallDesktopUpdate, updateState } from '@/stores/update';
import { copyText as copyToClipboard, formatDateTime } from '@/utils/format';

const { route } = useOptionalRouter();
const preferences = usePreferencesStore();
const toast = useToast();
const tasks = useTasks();
const desktop = isTauriDesktop();

const settings = ref<SettingsResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref('');
const error = ref('');

const whitelist = ref<string[]>([]);
const retentionDays = ref(7);
const updateConfirmOpen = ref(false);
const updateCard = ref<HTMLElement | null>(null);
const updateHighlight = ref(false);
const desktopUpdateConfirmOpen = ref(false);
const msiBusy = ref(false);
const msiError = ref('');
const downloadedInstallerPath = ref('');

const backups = ref<HostBackupItem[]>([]);
const backupsLoading = ref(false);
const backupsError = ref('');
const showAllBackups = ref(false);
const backupHostFilter = ref('all');
const backupKeyword = ref('');
const restoreTarget = ref<HostBackupItem | null>(null);
const safeMode = ref<{ active: boolean; savedAt?: string; count: number }>({ active: false, count: 0 });
const safeModeOpen = ref(false);
const safeModeRestoreOpen = ref(false);
const retentionConfirmOpen = ref(false);

const { hostLabel } = useHostLabels();
const isDesktopInstall = computed(() => settings.value?.updates.installMethod === 'desktop');
const desktopInstallerLabel = computed(() => (updateState.desktop.installerKind === 'msi' ? 'MSI' : 'NSIS'));
const desktopSourceLabel = computed(() => {
  const url = updateState.desktop.manifestUrl;
  if (!url || /github\.com/i.test(url)) return 'GitHub Releases';
  return '自定义更新源';
});
const hostOptions = computed(() => Array.from(new Set(backups.value.map((b) => b.host))).sort());
const updatablePlugins = computed(() => (settings.value?.plugins || []).filter((p) => p.source !== 'builtin'));
const savedRetentionDays = computed(() => settings.value?.logs?.retentionDays ?? 7);
const enabledWhitelistCount = computed(() => updatablePlugins.value.filter((p) => whitelist.value.includes(p.id)).length);
const orphanWhitelistCount = computed(() => Math.max(0, whitelist.value.length - enabledWhitelistCount.value));
const whitelistDirty = computed(() => {
  const saved = [...(settings.value?.updates.pluginsAutoUpdate || [])].sort().join(',');
  const current = [...whitelist.value].sort().join(',');
  return saved !== current;
});
const retentionCutoffDate = computed(() => {
  const d = new Date(Date.now() - retentionDays.value * 86400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
});
const filteredBackups = computed(() => {
  const kw = backupKeyword.value.trim().toLowerCase();
  return backups.value.filter((item) => {
    if (backupHostFilter.value !== 'all' && item.host !== backupHostFilter.value) return false;
    if (kw && !item.file.toLowerCase().includes(kw) && !item.host.toLowerCase().includes(kw) && !item.backupName.toLowerCase().includes(kw)) return false;
    return true;
  });
});
const visibleBackups = computed(() => (showAllBackups.value ? filteredBackups.value : filteredBackups.value.slice(0, 6)));

function backupScope(file: string): string {
  const normalized = file.replace(/\\/g, '/');
  if (settings.value?.meta.projectDir && normalized.startsWith(settings.value.meta.projectDir.replace(/\\/g, '/'))) return '项目级配置';
  if (/\/\.(claude|cursor|codex|gemini|zcode|config)\//i.test(normalized)) return '用户级配置';
  return '宿主配置文件';
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const [result, mode] = await Promise.all([
      dashboardApi.settings(),
      dashboardApi.safeModeStatus().catch(() => ({ ok: true as const, active: false, count: 0 })),
    ]);
    settings.value = result;
    safeMode.value = mode;
    whitelist.value = [...result.updates.pluginsAutoUpdate];
    retentionDays.value = result.logs?.retentionDays ?? 7;
    void loadBackups();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadBackups() {
  backupsLoading.value = true;
  backupsError.value = '';
  try {
    const result = await dashboardApi.backups();
    backups.value = result.backups || [];
  } catch (err) {
    backupsError.value = err instanceof Error ? err.message : '无法读取宿主配置备份列表';
  } finally {
    backupsLoading.value = false;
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

async function copyText(text: string) {
  const ok = await copyToClipboard(text);
  if (ok) toast.success('已复制到剪贴板', text);
  else toast.error('复制失败', '请手动选择文本复制');
}

function toggleWhitelist(id: string) {
  whitelist.value = whitelist.value.includes(id)
    ? whitelist.value.filter((item) => item !== id)
    : [...whitelist.value, id];
}

async function saveWhitelist() {
  const previous = [...(settings.value?.updates.pluginsAutoUpdate || [])];
  const next = [...whitelist.value];
  busy.value = 'whitelist';
  try {
    await tasks.run('保存插件自动更新白名单', async () => {
      const res = await dashboardApi.saveAutoUpdate(next);
      if (!res?.ok) throw new Error(res?.error || '配置写入失败');
      return res;
    }, { kind: 'settings', success: () => '白名单已保存' });
    toast.success('白名单已保存', `已启用 ${enabledWhitelistCount.value} 个非内置插件的自动更新（下次索引刷新时生效）`, {
      action: {
        label: '撤销更改',
        run: async () => {
          whitelist.value = previous;
          await saveWhitelist();
        },
      },
    });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败';
    toast.error('白名单保存失败', error.value);
    whitelist.value = previous;
  } finally {
    busy.value = '';
  }
}

function requestSaveRetention() {
  if (retentionDays.value === savedRetentionDays.value) return;
  if (retentionDays.value < savedRetentionDays.value) {
    retentionConfirmOpen.value = true;
    return;
  }
  void saveRetention();
}

async function saveRetention() {
  const previous = savedRetentionDays.value;
  const next = retentionDays.value;
  retentionConfirmOpen.value = false;
  try {
    await tasks.run('保存日志保留周期', async () => {
      const res = await dashboardApi.saveLogRetention(next);
      if (!res?.ok) throw new Error(res?.error || '配置写入失败');
      return res;
    }, { kind: 'settings', success: () => `已设为保留 ${next} 天` });
    toast.success('日志保留周期已保存', next < previous
      ? `${next} 天；下次写入日志时将清理 ${retentionCutoffDate.value} 之前的整日日志文件`
      : `${next} 天，过期日志将按新周期自动清理`, {
      action: next >= previous ? {
        label: '撤销更改',
        run: async () => {
          retentionDays.value = previous;
          await saveRetention();
        },
      } : undefined,
    });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败';
    toast.error('日志保留周期保存失败', error.value);
    retentionDays.value = previous;
  }
}

function doSelfUpdate() {
  return run('self-update', '更新 aimux 客户端', () => dashboardApi.selfUpdate(), '客户端更新完成——重启管理端或桌面端后生效；插件代码下次触发即运行新版，重启后会引导一键同步内置插件的宿主配置', () => {
    updateConfirmOpen.value = false;
  }).catch(() => {});
}

async function onCheckUpdate(manual = true) {
  const result = await checkForUpdates(manual);
  if (!manual) return;
  if (!result) {
    toast.warning('检查更新未完成', updateState.error || '无法连接更新源');
    return;
  }
  if (updateState.desktop.hasUpdate) {
    toast.info(`发现新版本 v${updateState.desktop.latest}`, '可在下方确认后下载并校验安装包');
  } else if (updateState.desktop.configured && updateState.desktop.error) {
    toast.warning('桌面更新源暂不可达', updateState.desktop.error);
  } else if (isDesktopInstall.value && updateState.desktop.checked && !updateState.desktop.configured) {
    toast.warning('未配置桌面更新源', '当前安装包缺少更新源配置（早期安装包），请前往 GitHub Releases 手动下载最新安装包覆盖安装一次，后续版本即可自动检查更新');
  } else if (result.hasUpdate) {
    toast.info(`发现新版本 v${result.latest}`, '请确认后执行更新，已安装插件不受影响');
  } else {
    toast.success(`当前已是最新版本（v${result.current}）`);
  }
}

async function confirmDesktopMsiUpdate() {
  msiBusy.value = true;
  msiError.value = '';
  downloadedInstallerPath.value = '';
  try {
    const result = await downloadAndInstallDesktopUpdate();
    if (!result.ok) {
      msiError.value = result.error || '下载或安装失败';
      toast.error('桌面更新未完成', msiError.value);
      return;
    }
    if (result.error) {
      // Downloaded & SHA256-verified, but the shell could not spawn msiexec.
      downloadedInstallerPath.value = result.file || '';
      msiError.value = result.error;
      toast.warning('未能自动启动安装程序', '安装包已下载并通过校验，可打开所在文件夹手动运行');
      return;
    }
    desktopUpdateConfirmOpen.value = false;
    toast.success('已启动安装程序', '管理端即将退出并由 Windows 安装程序完成升级，插件配置与数据目录均保留');
  } catch (err) {
    msiError.value = err instanceof Error ? err.message : '下载或安装失败';
    toast.error('桌面更新未完成', msiError.value);
  } finally {
    msiBusy.value = false;
  }
}

async function confirmRestoreBackup() {
  if (!restoreTarget.value) return;
  const item = restoreTarget.value;
  try {
    await run(`backup-restore:${item.id}`, '恢复宿主配置备份', async () => {
      const res = await dashboardApi.restoreBackup(item.id);
      if (!res.ok) throw new Error(res.error || '恢复失败');
      return res;
    }, `已恢复 ${item.file}${item.exists ? '（恢复前已自动备份当前配置）' : ''}`, () => {
      restoreTarget.value = null;
    });
    await loadBackups();
  } catch { /* surfaced in error alert */ }
}

async function confirmSafeMode() {
  busy.value = 'safe-mode';
  try {
    await tasks.run('进入安全模式', async () => {
      const res = await dashboardApi.enableSafeMode();
      if (!res.ok && !res.disabled) throw new Error(res.error || '安全模式执行失败');
      return res;
    }, {
      kind: 'settings',
      success: (res) => `已快照并停用 ${res.disabled ?? 0}/${res.total ?? 0} 条宿主接入记录`,
    });
    toast.success('已进入安全模式', '进入前的启用状态已快照，点击「退出安全模式并恢复」即可一键还原');
    safeModeOpen.value = false;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '安全模式执行失败';
  } finally {
    busy.value = '';
  }
}

async function confirmRestoreSafeMode() {
  busy.value = 'safe-mode-restore';
  try {
    await tasks.run('退出安全模式并恢复', async () => {
      const res = await dashboardApi.restoreSafeMode();
      if (!res.ok) throw new Error(res.error || '恢复失败');
      return res;
    }, {
      kind: 'settings',
      success: (res) => `已恢复 ${res.restored ?? 0}/${res.total ?? 0} 条进入前启用的记录`,
    });
    toast.success('已退出安全模式', '已按进入前的快照恢复宿主接入；安全模式期间新改动的记录保持不变');
    safeModeRestoreOpen.value = false;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '恢复失败';
  } finally {
    busy.value = '';
  }
}

let highlightTimer: ReturnType<typeof setTimeout> | undefined;
async function focusUpdateSection() {
  if (loading.value || route?.query.focus !== 'update') return;
  await nextTick();
  updateCard.value?.scrollIntoView({ behavior: preferences.motion === 'reduced' ? 'auto' : 'smooth', block: 'start' });
  updateHighlight.value = true;
  if (highlightTimer) clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => { updateHighlight.value = false; }, 2600);
}

watch([() => route?.query.focus, loading], () => { void focusUpdateSection(); });

usePageRefresh(load);

onMounted(async () => {
  await load();
  // Auto-check once on entry (silent); manual button gives detailed toast feedback.
  void onCheckUpdate(false);
  await focusUpdateSection();
});

onBeforeUnmount(() => {
  if (highlightTimer) clearTimeout(highlightTimer);
});
</script>

<template>
  <PageHeader title="更新与维护" description="客户端与插件更新策略、日志保留、宿主配置备份与紧急安全模式。">
    <template #actions>
      <AppButton size="sm" variant="primary" :loading="updateState.checking" @click="onCheckUpdate(true)">
        <AppIcon v-if="!updateState.checking" name="download" :size="14" />检查更新
      </AppButton>
      <AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="14" />刷新</AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="loadError || error" tone="danger" title="操作未完成" :description="loadError || error" />
  <AppSkeleton v-if="loading && !settings" variant="cards" :count="4" />

  <div v-else-if="settings" class="settings-stack">
    <section ref="updateCard" class="card group update-card" :class="{ 'update-highlight': updateHighlight }">
      <div class="group-head">
        <div>
          <h2>版本更新</h2>
          <p v-if="isDesktopInstall" class="group-desc">当前版本 v{{ settings.meta.version }} · Windows 桌面版 · {{ desktopSourceLabel }} 更新</p>
          <p v-else class="group-desc">当前版本 v{{ settings.meta.version }} · 通道 {{ settings.updates.channel }} · {{ settings.updates.registryUrl }}</p>
        </div>
        <div class="row-actions">
          <AppBadge v-if="settings.updates.latest || updateState.desktop.hasUpdate" tone="info">
            可更新至 v{{ updateState.desktop.hasUpdate ? updateState.desktop.latest : settings.updates.latest }}
          </AppBadge>
          <AppBadge
            v-else-if="updateState.lastCheckedAt && (!isDesktopInstall || (updateState.desktop.configured && !updateState.desktop.error))"
            variant="outline"
            tone="success"
          >已是最新</AppBadge>
          <AppBadge
            v-else-if="updateState.lastCheckedAt && !updateState.desktop.configured"
            variant="outline"
            tone="warning"
          >未配置更新源</AppBadge>
          <AppBadge
            v-else-if="updateState.lastCheckedAt && updateState.desktop.error"
            variant="outline"
            tone="warning"
          >检查失败</AppBadge>
        </div>
      </div>
      <p v-if="updateState.lastCheckedAt" class="check-meta">
        上次检查：{{ formatDateTime(updateState.lastCheckedAt) }}（进入页面已自动检查一次）
      </p>
      <p v-else class="check-meta">正在后台检查更新…</p>
      <div class="kv-list">
        <div v-if="!isDesktopInstall" class="kv">
          <div>
            <strong>客户端更新</strong>
            <small v-if="settings.updates.notes.length">更新要点：{{ settings.updates.notes.join('；') }}</small>
            <small v-else>{{ settings.updates.canRun ? 'npm 全局安装形态，可在确认后直接更新' : '当前为源码运行，请使用 git pull 更新' }}</small>
          </div>
          <div class="row-actions">
            <button type="button" class="copy-chip mono" title="点击复制命令" @click="copyText(settings.updates.command)">{{ settings.updates.command }}</button>
            <AppButton v-if="settings.updates.latest && settings.updates.canRun" size="sm" variant="primary" @click="updateConfirmOpen = true">更新客户端</AppButton>
          </div>
        </div>
        <div v-if="desktop || isDesktopInstall" class="kv">
          <div>
            <strong>桌面安装包（{{ desktopInstallerLabel }}）</strong>
            <small v-if="!updateState.desktop.checked">
              将从 {{ desktopSourceLabel }} 检查最新版本，并自动匹配当前安装方式（NSIS / MSI）下载校验；升级保留全部插件与数据。
            </small>
            <small v-else-if="!updateState.desktop.configured">
              未配置桌面更新清单（早期 v0.1.0 安装包未内置仓库地址）。请从 GitHub Releases 手动下载最新 <code class="mono">setup.exe</code> 覆盖安装一次（插件与数据保留），后续版本即可自动检查更新；也可通过 <code class="mono">updates.desktopManifestUrl</code> 或 <code class="mono">AIMUX_DESKTOP_MANIFEST_URL</code> 指定清单。
            </small>
            <small v-else-if="updateState.desktop.error">更新源暂不可达：{{ updateState.desktop.error }}。已安装插件不受影响。</small>
            <small v-else-if="updateState.desktop.hasUpdate">
              发现新版本 v{{ updateState.desktop.latest }}（{{ desktopInstallerLabel }} 安装包，与当前安装方式匹配）<template v-if="updateState.desktop.notes.length">：{{ updateState.desktop.notes.join('；') }}</template>
            </small>
            <small v-else>桌面客户端已是最新版本（v{{ settings.meta.version }}）。</small>
          </div>
          <div class="row-actions">
            <template v-if="updateState.desktop.hasUpdate">
              <AppButton
                v-if="updateState.desktop.downloadable"
                size="sm"
                variant="primary"
                :loading="msiBusy"
                @click="desktopUpdateConfirmOpen = true; msiError = ''"
              >下载并安装 v{{ updateState.desktop.latest }}</AppButton>
              <AppButton v-if="updateState.desktop.installerUrl" size="sm" @click="copyText(updateState.desktop.installerUrl)">复制下载链接</AppButton>
            </template>
            <AppButton
              v-else-if="updateState.desktop.checked && !updateState.desktop.configured"
              size="sm"
              variant="ghost"
              @click="openHelp('#config')"
            >如何配置更新源<AppIcon name="arrowRight" :size="12" /></AppButton>
          </div>
        </div>
      </div>
    </section>

    <section class="card group">
      <div class="group-head">
        <div>
          <h2>插件自动更新白名单</h2>
          <p class="group-desc">仅勾选的非内置插件会在索引自动刷新（约 6h）后更新；默认全不选 = 全部手动。插件带 hook，自动更新属于信任决定。内置插件随客户端版本自动同步，无需在此勾选。</p>
        </div>
      </div>
      <div v-if="updatablePlugins.length" class="whitelist-grid">
        <label v-for="plugin in updatablePlugins" :key="plugin.id" class="check-row">
          <input type="checkbox" :checked="whitelist.includes(plugin.id)" @change="toggleWhitelist(plugin.id)" />
          <span>{{ plugin.name }} <code class="mono">{{ plugin.id }}</code></span>
        </label>
      </div>
      <p v-else class="muted-text">暂无非内置插件。内置插件已随客户端版本统一升级。</p>
      <div class="whitelist-foot">
        <span>
          已启用 {{ enabledWhitelistCount }} / {{ updatablePlugins.length }} 个非内置插件
          <template v-if="orphanWhitelistCount">（另有 {{ orphanWhitelistCount }} 个已保存项当前未安装或已转为内置）</template>
        </span>
        <AppButton variant="primary" size="sm" :loading="busy === 'whitelist'" :disabled="!whitelistDirty" @click="saveWhitelist">保存白名单</AppButton>
      </div>
    </section>

    <section class="card group retention-card">
      <div class="kv">
        <div>
          <h2>日志保留</h2>
          <p class="group-desc">本地运行日志按天滚动，超过保留周期后自动清理；缩短周期会删除更早的整日日志，可在「运行日志」页提前导出。</p>
        </div>
        <div class="row-actions">
          <select v-model.number="retentionDays" class="select" aria-label="日志保留天数">
            <option :value="3">保留 3 天</option>
            <option :value="7">保留 7 天（默认）</option>
            <option :value="14">保留 14 天</option>
            <option :value="30">保留 30 天</option>
            <option :value="90">保留 90 天</option>
          </select>
          <AppButton size="sm" :loading="busy === 'log-retention'" :disabled="retentionDays === savedRetentionDays" @click="requestSaveRetention">保存</AppButton>
        </div>
      </div>
    </section>

    <section class="card group">
      <div class="group-head">
        <div>
          <h2>宿主配置备份时间线（{{ backups.length }}）</h2>
          <p class="group-desc">每次写入宿主配置前自动在同目录生成 *.aimux-bak-* 备份；恢复前会再次备份当前文件，操作可逆。</p>
        </div>
        <div class="row-actions">
          <select v-model="backupHostFilter" class="select filter-select" aria-label="按宿主筛选备份">
            <option value="all">全部宿主</option>
            <option v-for="host in hostOptions" :key="host" :value="host">{{ hostLabel(host) }}</option>
          </select>
          <input v-model="backupKeyword" class="text-input filter-input" type="search" placeholder="筛选路径…" aria-label="筛选备份路径" />
          <AppButton size="sm" :loading="backupsLoading" @click="loadBackups">{{ backupsLoading ? '扫描中…' : '重新扫描' }}</AppButton>
        </div>
      </div>
      <AppAlert v-if="backupsError" class="backup-error" tone="danger" title="备份列表加载失败" :description="backupsError">
        <div class="backup-error-row">
          <AppButton size="sm" :loading="backupsLoading" @click="loadBackups">重试</AppButton>
        </div>
      </AppAlert>
      <template v-else>
        <p v-if="!backups.length && !backupsLoading" class="muted-text">暂无 *.aimux-bak-* 备份。首次修改宿主配置前会自动在同目录生成备份。</p>
        <p v-else-if="!filteredBackups.length" class="muted-text">没有匹配当前筛选条件的备份。</p>
        <template v-else>
          <ul class="backup-list" :class="{ expanded: showAllBackups }">
            <li v-for="item in visibleBackups" :key="item.id" class="backup-row">
              <AppBadge variant="outline" tone="neutral">{{ hostLabel(item.host) }}</AppBadge>
              <AppBadge v-if="!item.exists" variant="outline" tone="warning">原文件缺失</AppBadge>
              <AppPath :value="item.file" :max="56" />
              <span class="backup-meta">{{ formatDateTime(item.createdAt) }} · {{ Math.max(1, Math.round(item.size / 1024)) }} KB</span>
              <AppButton size="sm" :loading="busy === `backup-restore:${item.id}`" @click="restoreTarget = item">恢复此版本</AppButton>
            </li>
          </ul>
          <div class="backup-foot">
            <span>显示 {{ visibleBackups.length }} / {{ filteredBackups.length }} 条</span>
            <button v-if="filteredBackups.length > 6" type="button" class="link-btn" @click="showAllBackups = !showAllBackups">
              {{ showAllBackups ? '收起列表' : `展开全部 ${filteredBackups.length} 条备份` }}
            </button>
          </div>
        </template>
      </template>
    </section>

    <section class="card group danger-zone" :class="{ 'safe-active': safeMode.active }">
      <div class="kv">
        <div>
          <h2>安全模式（紧急停用与恢复）</h2>
          <p class="group-desc">
            进入时会快照当前已启用的宿主接入并全部停用；退出时仅恢复快照中处于启用状态的记录，不影响安全模式期间的其他改动。
          </p>
          <p v-if="safeMode.active" class="safe-status">
            安全模式生效中：已快照 {{ safeMode.count }} 条启用记录<template v-if="safeMode.savedAt">（{{ formatDateTime(safeMode.savedAt) }}）</template>
          </p>
        </div>
        <div class="row-actions">
          <AppBadge variant="outline" :tone="safeMode.active ? 'warning' : 'neutral'">
            {{ settings.safety?.enabledRecords ?? 0 }} 项启用中 · {{ settings.safety?.disabledRecords ?? 0 }} 项已停用
          </AppBadge>
          <AppButton
            v-if="safeMode.active"
            size="sm"
            variant="primary"
            :loading="busy === 'safe-mode-restore'"
            @click="safeModeRestoreOpen = true"
          >
            <AppIcon name="refresh" :size="13" />退出安全模式并恢复
          </AppButton>
          <AppButton
            v-else
            size="sm"
            variant="danger"
            :disabled="!settings.safety?.enabledRecords"
            :title="settings.safety?.enabledRecords ? '快照并停用全部已启用的宿主接入（保留安装记录，可一键恢复）' : '当前没有已启用的宿主接入'"
            @click="safeModeOpen = true"
          >
            <AppIcon name="shield" :size="13" />进入安全模式
          </AppButton>
        </div>
      </div>
    </section>
  </div>

  <AppDialog v-model="desktopUpdateConfirmOpen" title="安装桌面客户端更新" width="540px" :close-on-overlay="false" :busy="msiBusy">
    <p>将下载 <strong>v{{ updateState.desktop.latest }}</strong> 安装包，边下载边校验 <strong>SHA256</strong>，校验通过后唤起 Windows 安装程序并退出当前管理端。</p>
    <ul v-if="updateState.desktop.notes.length" class="msi-notes">
      <li v-for="note in updateState.desktop.notes" :key="note">{{ note }}</li>
    </ul>
    <p class="msi-hint">安装包仅写入 <code class="mono">AIMUX_HOME/updates</code>；插件、宿主配置与数据目录在升级后完整保留。</p>
    <AppAlert v-if="msiError" class="msi-error" :tone="downloadedInstallerPath ? 'warning' : 'danger'" :title="downloadedInstallerPath ? '安装包已就绪，未能自动唤起安装程序' : '更新失败'" :description="msiError" />
    <div v-if="downloadedInstallerPath" class="msi-fallback">
      <code class="mono msi-path">{{ downloadedInstallerPath }}</code>
      <div class="row-actions">
        <AppButton v-if="desktop" size="sm" variant="primary" @click="revealDesktopFile(downloadedInstallerPath)">
          <AppIcon name="folder" :size="13" />打开所在文件夹
        </AppButton>
        <AppButton size="sm" :variant="desktop ? 'secondary' : 'primary'" @click="copyText(downloadedInstallerPath)">复制安装包路径</AppButton>
      </div>
    </div>
    <template #footer>
      <AppButton :disabled="msiBusy" @click="desktopUpdateConfirmOpen = false">{{ downloadedInstallerPath ? '关闭' : '取消' }}</AppButton>
      <AppButton v-if="!downloadedInstallerPath" variant="primary" :loading="msiBusy" @click="confirmDesktopMsiUpdate">{{ msiBusy ? '正在下载并校验…' : '确认下载并安装' }}</AppButton>
    </template>
  </AppDialog>

  <AppDialog v-model="updateConfirmOpen" title="更新 aimux 客户端" width="520px" :close-on-overlay="false" :busy="Boolean(busy)">
    <p>将从 {{ settings?.updates.registryUrl }} 的 <strong>{{ settings?.updates.channel }}</strong> 通道更新至 <strong>v{{ settings?.updates.latest }}</strong>。更新过程中不会中断已安装插件的独立运行，完成后需重启管理端。</p>
    <template #footer>
      <AppButton :disabled="busy === 'self-update'" @click="updateConfirmOpen = false">取消</AppButton>
      <AppButton variant="primary" :loading="busy === 'self-update'" @click="doSelfUpdate">确认更新</AppButton>
    </template>
  </AppDialog>

  <AppConfirmDialog
    :model-value="Boolean(restoreTarget)"
    title="恢复宿主配置备份"
    tone="warning"
    confirm-label="确认覆盖并恢复"
    :busy="Boolean(restoreTarget && busy === `backup-restore:${restoreTarget.id}`)"
    :description="restoreTarget ? `将用所选备份完整覆盖目标宿主配置文件。${restoreTarget.exists ? '覆盖前会自动把当前文件再备份一份，操作可逆。' : '当前原文件缺失，将从备份重新创建该文件。'}` : ''"
    :items="restoreTarget ? [
      { label: '目标文件', detail: restoreTarget.file },
      { label: '宿主与范围', detail: `${hostLabel(restoreTarget.host)} · ${backupScope(restoreTarget.file)}` },
      { label: '将写入的备份', detail: `${restoreTarget.backupName}（${formatDateTime(restoreTarget.createdAt)}，${Math.max(1, Math.round(restoreTarget.size / 1024))} KB）` },
      { label: '当前文件状态', detail: restoreTarget.exists ? '存在，恢复前自动生成 *.aimux-bak-* 安全备份' : '缺失，恢复后重新创建' },
    ] : []"
    @update:model-value="!$event && (restoreTarget = null)"
    @confirm="confirmRestoreBackup"
  />

  <AppConfirmDialog
    v-model="retentionConfirmOpen"
    title="缩短日志保留周期"
    tone="warning"
    confirm-label="确认缩短并清理"
    :busy="busy === 'log-retention'"
    :description="`保留天数将从 ${savedRetentionDays} 天缩短为 ${retentionDays} 天。保存后，下次写入日志时会永久删除 ${retentionCutoffDate} 之前的整日日志文件，删除后无法恢复。`"
    :items="[
      { label: '当前保留周期', detail: `${savedRetentionDays} 天` },
      { label: '新保留周期', detail: `${retentionDays} 天` },
      { label: '将被清理的日志', detail: `${retentionCutoffDate} 之前（不含当天）的所有本地运行日志` },
    ]"
    @confirm="saveRetention"
  />

  <AppConfirmDialog
    v-model="safeModeOpen"
    title="进入安全模式"
    tone="warning"
    confirm-label="快照并停用全部宿主接入"
    :busy="busy === 'safe-mode'"
    description="将快照当前已启用的接入记录，并移除 aimux 写入各宿主的 hook、技能、提示词与指引效果，把安装记录标记为「已禁用」。不会删除插件代码，也不会触碰非 aimux 写入的配置。"
    :items="[
      { label: `将快照并停用 ${settings?.safety?.enabledRecords ?? 0} 条已启用记录`, detail: '已禁用的记录不受影响' },
      { label: '一键恢复', detail: '之后点击「退出安全模式并恢复」即可按快照还原' },
    ]"
    @confirm="confirmSafeMode"
  />

  <AppConfirmDialog
    v-model="safeModeRestoreOpen"
    title="退出安全模式并恢复"
    tone="primary"
    confirm-label="按快照恢复启用状态"
    :busy="busy === 'safe-mode-restore'"
    :description="`将按进入安全模式前的快照，重新启用 ${safeMode.count} 条宿主接入记录。安全模式期间手动启用或停用的其他记录不会被覆盖。`"
    :items="[
      { label: '快照时间', detail: safeMode.savedAt ? formatDateTime(safeMode.savedAt) : '进入安全模式时' },
      { label: '恢复范围', detail: `仅恢复快照中 ${safeMode.count} 条处于启用状态的记录` },
    ]"
    @confirm="confirmRestoreSafeMode"
  />
</template>

<style scoped>
.check-meta { margin: 8px 0 0; color: var(--text-muted); font-size: 11px; }
.update-card { transition: box-shadow var(--dur-normal, 180ms) ease, border-color var(--dur-normal, 180ms) ease; }
.update-highlight { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.danger-zone { border-color: color-mix(in srgb, var(--danger) 25%, var(--border-default)); background: color-mix(in srgb, var(--danger-soft) 22%, var(--bg-surface)); }
.danger-zone.safe-active { border-color: color-mix(in srgb, var(--warning) 40%, var(--border-default)); background: color-mix(in srgb, var(--warning-soft) 28%, var(--bg-surface)); }
.safe-status { margin: 6px 0 0; color: var(--warning); font-size: 12px; font-weight: 600; }
.backup-error { margin-top: 10px; }
.backup-error-row { display: flex; justify-content: flex-end; margin-top: 8px; }
.muted-text { margin: 10px 0 0; color: var(--text-muted); font-size: 11.5px; }

.whitelist-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; margin-top: 12px; max-height: 260px; overflow-y: auto; padding-right: 6px; }
.whitelist-grid .check-row { padding: 6px 8px; border-radius: var(--radius-sm); }
.whitelist-grid .check-row:hover { background: var(--bg-subtle); }
.whitelist-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-default); color: var(--text-muted); font-size: 11.5px; }

.retention-card .kv { padding-top: 0; border-top: 0; }

.filter-select { height: 28px; font-size: 11.5px; }
.filter-input { width: 180px; height: 28px; font-size: 11.5px; }
.backup-list { display: grid; gap: 6px; margin: 12px 0 0; padding: 0; list-style: none; }
.backup-list.expanded { max-height: 420px; overflow-y: auto; padding-right: 4px; }
.backup-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 8px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.backup-row .app-path { flex: 1; justify-content: flex-start; min-width: 0; }
.backup-meta { flex-shrink: 0; color: var(--text-muted); font-size: 11px; white-space: nowrap; }
.backup-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; color: var(--text-muted); font-size: 11px; }

.msi-notes { margin: 10px 0 0; padding-left: 18px; color: var(--text-secondary); font-size: 12px; line-height: 1.7; }
.msi-hint { margin: 10px 0 0; color: var(--text-muted); font-size: 11.5px; }
.msi-error { margin-top: 10px; }
.msi-fallback { display: grid; gap: 8px; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.msi-path { font-size: 11px; overflow-wrap: anywhere; }

@media (max-width: 760px) {
  .filter-input { width: 100%; }
}
</style>
