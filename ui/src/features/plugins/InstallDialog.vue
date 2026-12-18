<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { HostSummary, PluginSummary, PreviewResult } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppPath from '@/components/base/AppPath.vue';
import DiffPreview from '@/components/composed/DiffPreview.vue';
import { useOptionalRouter } from '@/composables/useUrlQuery';
import { useTasks } from '@/stores/tasks';
import { getRecordOverrides, saveRecordOverrides } from './shared';

interface HostResult {
  ok: boolean;
  message: string;
  reinstalled?: boolean;
  cleaned?: number;
}

const props = defineProps<{
  modelValue: boolean;
  plugin: PluginSummary | null;
  hosts: HostSummary[];
  projectDir?: string;
  initialHost?: string;
  initialOptions?: Record<string, boolean>;
  /** When opened from a specific matrix cell, the target host is already fixed. */
  lockHost?: boolean;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  installed: [];
}>();

const step = ref<1 | 2 | 3>(1);
const selected = ref<string[]>([]);
const excluded = ref<string[]>([]);
const scope = ref<'user' | 'project'>('user');
const optionStates = ref<Record<string, boolean>>({});
const previews = ref<Record<string, PreviewResult>>({});
const results = ref<Record<string, HostResult>>({});
const busy = ref(false);
const retryingHost = ref('');
const error = ref('');
const reinstallConfirmOpen = ref(false);
const tasks = useTasks();
const { router } = useOptionalRouter();

const visibleHosts = computed(() => props.hosts.filter((host) => !host.notDetected || selected.value.includes(host.id)));
const hiddenHosts = computed(() => props.hosts.filter((host) => host.notDetected && !selected.value.includes(host.id)));
const showUndetected = ref(false);
const selectedHostRows = computed(() => props.hosts.filter((host) => selected.value.includes(host.id)));
const isHostLocked = computed(() => Boolean(props.lockHost && props.initialHost));
const lockedHost = computed(() => props.hosts.find((host) => host.id === props.initialHost) || null);
const visibleOptions = computed(() => (props.plugin?.installOptions || []).filter((option) => (
  !option.hosts || option.hosts.some((host) => selected.value.includes(host))
)));
const installableHosts = computed(() => selectedHostRows.value.filter((host) => (
  !excluded.value.includes(host.id) && Boolean(previews.value[host.id]?.ok) && !previews.value[host.id]?.blocked
)));
const previewReady = computed(() => installableHosts.value.length > 0 && selectedHostRows.value.every((host) => (
  excluded.value.includes(host.id) || Boolean(previews.value[host.id]?.ok && !previews.value[host.id]?.blocked)
)));
const skippedCount = computed(() => Math.max(0, selected.value.length - installableHosts.value.length));
const anyInstalled = computed(() => Object.values(results.value).some((result) => result.ok));
const enabledTargets = computed(() => (props.plugin?.records || []).filter((rec) => (
  rec.enabled && rec.scope === scope.value && selectedHostRows.value.some((host) => host.id === rec.host)
)));
const activeReinstallTargets = computed(() => enabledTargets.value.filter((rec) => (
  installableHosts.value.some((host) => host.id === rec.host)
)));
const reinstallDiffs = computed(() => activeReinstallTargets.value.flatMap((rec) => previews.value[rec.host]?.diffs || []));
const reinstallItems = computed(() => activeReinstallTargets.value.map((rec) => {
  const changes = optionChangesFor(rec.host);
  return {
    label: `${rec.host} · ${rec.scope === 'project' ? '项目级' : '用户级'}`,
    detail: [
      `当前安装 v${rec.version || '?'} → 目标 v${props.plugin?.version || '?'}`,
      ...(changes.length ? changes : ['安装选项无变化']),
    ].join('；'),
  };
}));
const missingProjectDir = computed(() => scope.value === 'project' && !(props.projectDir || '').trim());
const preEnabledKeys = computed(() => Object.entries(props.initialOptions || {})
  .filter(([key, value]) => value && (props.plugin?.installOptions || []).some((option) => option.key === key && !option.default))
  .map(([key]) => key));

watch(() => props.modelValue, (open) => {
  if (!open) return;
  step.value = 1;
  selected.value = props.initialHost ? [props.initialHost] : [];
  excluded.value = [];
  scope.value = 'user';
  showUndetected.value = false;
  optionStates.value = Object.fromEntries((props.plugin?.installOptions || []).map((option) => [
    option.key,
    props.initialOptions?.[option.key] ?? Boolean(option.default),
  ]));
  previews.value = {};
  results.value = {};
  error.value = '';
  reinstallConfirmOpen.value = false;
}, { immediate: true });

function close() {
  if (!busy.value) emit('update:modelValue', false);
}

function toggleHost(hostId: string) {
  selected.value = selected.value.includes(hostId)
    ? selected.value.filter((id) => id !== hostId)
    : [...selected.value, hostId];
}

function toggleExclude(hostId: string) {
  excluded.value = excluded.value.includes(hostId)
    ? excluded.value.filter((id) => id !== hostId)
    : [...excluded.value, hostId];
}

function goSettings() {
  emit('update:modelValue', false);
  void router?.push('/settings');
}

function overridesFor(hostId: string) {
  const out: Record<string, boolean> = {};
  for (const option of props.plugin?.installOptions || []) {
    if (!option.hosts || option.hosts.includes(hostId)) {
      out[option.key] = optionStates.value[option.key] ?? Boolean(option.default);
    }
  }
  return out;
}

function optionChangesFor(hostId: string): string[] {
  if (!props.plugin) return [];
  const rec = props.plugin.records.find((r) => r.host === hostId && r.scope === scope.value);
  const prev = rec ? getRecordOverrides(props.plugin.id, rec) : {};
  const next = overridesFor(hostId);
  const changes: string[] = [];
  for (const option of props.plugin.installOptions) {
    if (option.hosts && !option.hosts.includes(hostId)) continue;
    const before = option.key in prev ? Boolean(prev[option.key]) : Boolean(option.default);
    const after = Boolean(next[option.key]);
    if (before !== after) changes.push(`${option.label}：${before ? '开启' : '关闭'} → ${after ? '开启' : '关闭'}`);
  }
  return changes;
}

async function previewOne(hostId: string) {
  if (!props.plugin) return;
  const result: PreviewResult = await dashboardApi.previewInstall(props.plugin.id, hostId, {
    scope: scope.value,
    projectDir: scope.value === 'project' ? props.projectDir : undefined,
    configOverrides: overridesFor(hostId),
  }).catch((err) => ({
    ok: false,
    error: err instanceof Error ? err.message : '预览失败',
  }));
  previews.value = { ...previews.value, [hostId]: result };
  if (!result.ok || result.blocked) {
    if (!excluded.value.includes(hostId)) excluded.value = [...excluded.value, hostId];
  } else {
    excluded.value = excluded.value.filter((id) => id !== hostId);
  }
}

async function buildPreview() {
  if (!props.plugin || !selected.value.length) return;
  busy.value = true;
  error.value = '';
  previews.value = {};
  excluded.value = [];
  try {
    for (const hostId of selected.value) {
      await previewOne(hostId);
    }
    step.value = 2;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '预览失败';
  } finally {
    busy.value = false;
  }
}

async function retryPreview(hostId: string) {
  if (!props.plugin || retryingHost.value) return;
  retryingHost.value = hostId;
  try {
    await previewOne(hostId);
  } finally {
    retryingHost.value = '';
  }
}

async function requestInstall() {
  if (!props.plugin || !previewReady.value) return;
  if (enabledTargets.value.length) {
    reinstallConfirmOpen.value = true;
    return;
  }
  await executeInstall();
}

async function executeInstall() {
  if (!props.plugin || !previewReady.value) return;
  const targets = installableHosts.value.map((host) => host.id);
  reinstallConfirmOpen.value = false;
  busy.value = true;
  error.value = '';
  results.value = {};
  step.value = 3;
  try {
    for (const hostId of targets) {
      try {
        const result = await tasks.run(`安装 ${props.plugin.id} → ${hostId}/${scope.value}`, () => dashboardApi.install(props.plugin!.id, hostId, {
          scope: scope.value,
          projectDir: scope.value === 'project' ? props.projectDir : undefined,
          configOverrides: overridesFor(hostId),
          registerPath: false,
        }), {
          kind: 'install',
          success: (res) => (res.ok ? `已写入 ${hostId}（独立运行，无需管理端）` : (res.error || '安装失败')),
          retry: () => { void executeInstall(); },
        });
        if (result.ok) saveRecordOverrides(props.plugin.id, hostId, scope.value, overridesFor(hostId));
        results.value = {
          ...results.value,
          [hostId]: {
            ok: Boolean(result.ok),
            reinstalled: Boolean(result.reinstalled),
            cleaned: typeof result.cleaned === 'number' ? result.cleaned : undefined,
            message: result.ok
              ? (result.notes?.join('；') || '安装完成，关闭管理端不影响插件运行')
              : (result.error || '安装失败'),
          },
        };
      } catch (err) {
        results.value = {
          ...results.value,
          [hostId]: { ok: false, message: err instanceof Error ? err.message : '安装失败' },
        };
      }
    }
    if (anyInstalled.value) emit('installed');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppDialog :model-value="modelValue" :title="plugin ? `安装 ${plugin.name}` : '安装插件'" width="780px" :close-on-overlay="false" :busy="busy" @update:model-value="emit('update:modelValue', $event)">
    <div class="steps" aria-label="安装步骤">
      <span :class="{ active: step === 1 }">1. {{ isHostLocked ? '确认范围与选项' : '选择宿主与选项' }}</span>
      <span :class="{ active: step === 2 }">2. 改动预览</span>
      <span :class="{ active: step === 3 }">3. 安装结果</span>
    </div>

    <AppAlert v-if="error" tone="danger" :title="error" />
    <AppAlert
      class="safety-note"
      tone="info"
      title="安装边界"
      :description="isHostLocked
        ? '目标宿主已按当前单元格确定；本次流程不注册用户 PATH，写入前由后端备份，关闭管理端不影响插件运行。'
        : '默认不预选宿主；本次流程不注册用户 PATH。写入前由后端备份，关闭管理端不影响插件运行。'"
    />

    <section v-if="step === 1" class="host-list">
      <div v-if="isHostLocked && lockedHost" class="host-option card selected locked-host">
        <span class="locked-check" aria-hidden="true">✓</span>
        <div>
          <div class="host-title">
            <strong>{{ lockedHost.label }}</strong>
            <span class="mono host-id-text">{{ lockedHost.id }}</span>
            <AppBadge v-if="lockedHost.notDetected" tone="neutral">未检测到</AppBadge>
            <AppBadge v-else-if="lockedHost.virtual" tone="info">协议接入</AppBadge>
            <AppBadge v-else tone="success">已检测到</AppBadge>
            <AppBadge v-for="rec in plugin?.records.filter((r) => r.host === lockedHost?.id)" :key="rec.scope" tone="warning">
              已装 v{{ rec.version || '?' }}{{ rec.enabled ? '' : ' · 禁用' }}
            </AppBadge>
          </div>
          <p>{{ lockedHost.activation || '目标宿主已由当前矩阵单元格确定，无需重复选择。' }}</p>
        </div>
      </div>
      <template v-else>
      <label v-for="host in visibleHosts" :key="host.id" class="host-option card" :class="{ selected: selected.includes(host.id) }">
        <input type="checkbox" :checked="selected.includes(host.id)" @change="toggleHost(host.id)" />
        <div>
          <div class="host-title">
            <strong>{{ host.label }}</strong>
            <AppBadge v-if="host.notDetected" tone="neutral">未检测到</AppBadge>
            <AppBadge v-else-if="host.virtual" tone="info">协议接入</AppBadge>
            <AppBadge v-else tone="success">已检测到</AppBadge>
            <AppBadge v-for="rec in plugin?.records.filter((r) => r.host === host.id)" :key="rec.scope" tone="warning">
              已装 v{{ rec.version || '?' }}{{ rec.enabled ? '' : ' · 禁用' }}
            </AppBadge>
          </div>
          <p>{{ host.activation }}</p>
        </div>
      </label>
      <label v-if="hiddenHosts.length" class="show-all">
        <input v-model="showUndetected" type="checkbox" /> 显示未检测到的宿主（{{ hiddenHosts.length }}）
      </label>
      <template v-if="showUndetected">
        <label v-for="host in hiddenHosts" :key="host.id" class="host-option card muted-host" :class="{ selected: selected.includes(host.id) }">
          <input type="checkbox" :checked="selected.includes(host.id)" @change="toggleHost(host.id)" />
          <div><strong>{{ host.label }}</strong><p>{{ host.activation }}</p></div>
        </label>
      </template>
      </template>

      <div class="scope-box">
        <span class="scope-title">安装范围</span>
        <label><input v-model="scope" type="radio" value="user" /> 用户级（所有项目生效）</label>
        <label><input v-model="scope" type="radio" value="project" /> 项目级（写入当前项目配置）</label>
        <AppPath v-if="scope === 'project' && !missingProjectDir" class="project-dir" :value="projectDir || ''" :max="56" />
        <AppAlert
          v-if="missingProjectDir"
          class="project-warning"
          tone="warning"
          title="未获取到当前项目目录"
          description="项目级安装需要写入具体项目的配置文件；当前管理端未获取到项目目录，继续安装将由后端回退到管理端启动目录，可能写错位置。建议从项目目录重新启动面板，或改用用户级安装。"
        >
          <div class="warning-actions">
            <AppButton size="sm" @click="scope = 'user'">改用用户级安装</AppButton>
            <AppButton size="sm" variant="ghost" @click="goSettings">前往「设置」查看</AppButton>
          </div>
        </AppAlert>
      </div>

      <AppAlert
        v-if="enabledTargets.length"
        class="reinstall-note"
        tone="warning"
        :title="`将覆盖 ${enabledTargets.length} 条已启用的安装记录`"
        :description="enabledTargets.map((r) => `${r.host}/${r.scope}（v${r.version || '?'}）`).join('、') + '。确认安装前会先清理旧效果再按当前选项重放。'"
      />

      <div v-if="visibleOptions.length" class="options-box">
        <span class="scope-title">插件安装选项（仅对适用宿主生效）</span>
        <AppAlert
          v-if="preEnabledKeys.length"
          tone="info"
          :description="`已按快捷操作预选：${preEnabledKeys.join('、')}`"
        />
        <label v-for="option in visibleOptions" :key="option.key" class="option-row" :title="option.description">
          <input v-model="optionStates[option.key]" type="checkbox" />
          <span>{{ option.label }}<small v-if="option.hosts">（{{ option.hosts.join(' / ') }}）</small></span>
        </label>
      </div>
    </section>

    <section v-else-if="step === 2" class="preview-list">
      <AppAlert
        v-if="skippedCount > 0"
        tone="warning"
        :title="`${skippedCount} 个宿主未通过预检或已被剔除`"
        description="未通过预检的宿主已默认剔除，不会阻塞其余可用宿主安装；你也可以手动剔除不想写入的宿主，或修复后单独重试预检。"
      />
      <article v-for="host in selectedHostRows" :key="host.id" class="preview-card card" :class="{ excluded: excluded.includes(host.id) }">
        <header>
          <strong>{{ host.label }}</strong>
          <div class="preview-badges">
            <AppBadge v-if="preEnabledKeys.length" variant="outline" tone="info">{{ preEnabledKeys.join('、') }} 已开启</AppBadge>
            <template v-if="!previews[host.id]?.ok || previews[host.id]?.blocked">
              <AppBadge tone="danger">{{ previews[host.id]?.blocked ? '不可安装' : '预检失败' }}</AppBadge>
              <AppButton size="sm" variant="ghost" :loading="retryingHost === host.id" :disabled="busy || Boolean(retryingHost)" @click="retryPreview(host.id)">重试预检</AppButton>
            </template>
            <AppBadge v-else tone="success">可安装</AppBadge>
            <label class="exclude-toggle">
              <input type="checkbox" :checked="excluded.includes(host.id)" :disabled="Boolean(retryingHost)" @change="toggleExclude(host.id)" />
              本次剔除
            </label>
          </div>
        </header>
        <AppAlert v-if="previews[host.id]?.blocked || !previews[host.id]?.ok" tone="danger" :description="previews[host.id]?.blocked || previews[host.id]?.error || '预览失败'" />
        <ul v-else-if="previews[host.id]?.effects?.length">
          <li v-for="(effect, index) in previews[host.id]?.effects" :key="index">
            <AppBadge variant="outline" tone="neutral">{{ effect.type }}</AppBadge>
            <span>{{ effect.desc }}</span>
          </li>
        </ul>
        <p v-else class="muted">该宿主没有需要写入的效果。</p>
        <DiffPreview v-if="previews[host.id]?.diffs?.length" :diffs="previews[host.id]!.diffs" />
      </article>
    </section>

    <section v-else class="result-list">
      <AppAlert v-if="busy" tone="info" title="正在逐宿主执行" description="每个宿主都会独立返回结果，部分失败不会覆盖其他宿主的状态。" />
      <p v-if="skippedCount > 0" class="skipped-note">已跳过 {{ skippedCount }} 个未参与本次安装的宿主。</p>
      <article v-for="host in installableHosts" :key="host.id" class="result-row card">
        <div>
          <strong>{{ host.label }}</strong>
          <p>{{ results[host.id]?.message || '等待执行…' }}</p>
        </div>
        <div class="result-badges">
          <AppBadge v-if="results[host.id]?.reinstalled" tone="info">重装{{ results[host.id]?.cleaned ? ` · 清理 ${results[host.id]?.cleaned} 项` : '（幂等）' }}</AppBadge>
          <AppBadge v-if="results[host.id]" :tone="results[host.id].ok ? 'success' : 'danger'">
            {{ results[host.id].ok ? '成功' : '失败' }}
          </AppBadge>
          <AppBadge v-else tone="neutral">等待</AppBadge>
        </div>
      </article>
    </section>

    <template #footer>
      <AppButton v-if="step === 1" :disabled="busy" @click="close">取消</AppButton>
      <AppButton v-else-if="step === 2" :disabled="busy" @click="step = 1">上一步</AppButton>
      <AppButton v-if="step === 1" variant="primary" :loading="busy" :disabled="!selected.length" @click="buildPreview">生成改动预览</AppButton>
      <AppButton v-else-if="step === 2" variant="primary" :loading="busy" :disabled="!previewReady || Boolean(retryingHost)" @click="requestInstall">
        确认安装{{ installableHosts.length ? `（${installableHosts.length}）` : '' }}
      </AppButton>
      <AppButton v-else variant="primary" :disabled="busy" @click="close">完成</AppButton>
    </template>
  </AppDialog>

  <AppConfirmDialog
    v-model="reinstallConfirmOpen"
    title="覆盖已启用的宿主安装"
    tone="warning"
    confirm-label="确认覆盖安装"
    :description="`以下宿主在当前范围已启用 ${plugin?.name || '该插件'}，继续安装将清理旧效果并按新选项重放（写入前自动备份）：`"
    :items="reinstallItems"
    @confirm="executeInstall"
  >
    <DiffPreview v-if="reinstallDiffs.length" :diffs="reinstallDiffs" default-open />
  </AppConfirmDialog>
</template>

<style scoped>
.steps { display: flex; gap: 18px; margin-bottom: 14px; color: var(--text-muted); font-size: 12px; }
.steps .active { color: var(--accent); font-weight: 700; }
.safety-note { margin-bottom: 14px; }
.host-list, .preview-list, .result-list { display: grid; gap: 10px; }
.host-option { display: flex; align-items: flex-start; gap: 12px; padding: 12px; cursor: pointer; }
.host-option.selected { border-color: var(--accent); background: var(--accent-soft); }
.host-option input { margin-top: 4px; }
.host-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.host-option p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; }
.locked-host { cursor: default; }
.locked-check { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 auto; border-radius: 50%; background: var(--accent); color: #fff; }
.host-id-text { color: var(--text-muted); font-size: 11px; }
.muted-host { opacity: 0.75; }
.show-all { display: flex; align-items: center; gap: 6px; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.scope-box, .options-box { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; }
.scope-box label, .option-row { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
.scope-title { font-weight: 600; color: var(--text-primary); }
.option-row small { color: var(--text-muted); }
.project-dir { margin: 0; color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.project-warning { margin-top: 4px; }
.warning-actions { display: flex; gap: 8px; margin-top: 8px; }
.reinstall-note { margin-top: 2px; }
.preview-card { padding: 14px; }
.preview-card.excluded { opacity: 0.65; background: var(--bg-subtle); }
.preview-card header, .result-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.preview-badges { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.exclude-toggle { display: inline-flex; align-items: center; gap: 4px; margin-left: 4px; color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.preview-card ul { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.preview-card li { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; }
.preview-card p { margin: 10px 0 0; font-size: 13px; }
.result-row { padding: 12px 14px; }
.result-row p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.result-badges { display: flex; gap: 6px; }
.skipped-note { margin: 0; color: var(--text-muted); font-size: 11.5px; }
.muted { color: var(--text-muted); }
</style>
