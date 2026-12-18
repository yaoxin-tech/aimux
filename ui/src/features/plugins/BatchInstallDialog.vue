<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { BatchInstallPair, HostSummary, PluginSummary, PreviewResult } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import DiffPreview from '@/components/composed/DiffPreview.vue';
import { useTasks } from '@/stores/tasks';

interface PairState {
  phase: 'previewing' | 'ready' | 'blocked' | 'installing' | 'done' | 'error';
  preview?: PreviewResult;
  message?: string;
}

const props = defineProps<{
  modelValue: boolean;
  pairs: BatchInstallPair[];
  hosts: HostSummary[];
  plugins?: PluginSummary[];
  scope: 'user' | 'project';
  projectDir?: string;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  installed: [];
}>();

const tasks = useTasks();
const step = ref<'preview' | 'result'>('preview');
const busy = ref(false);
const configConfirmed = ref(false);
const states = ref<Record<string, PairState>>({});
const runToken = ref(0);

const keyOf = (pair: BatchInstallPair) => `${pair.pluginId}::${pair.host}`;
const hostLabel = (host: string) => props.hosts.find((item) => item.id === host)?.label || host;
const readyCount = computed(() => props.pairs.filter((pair) => states.value[keyOf(pair)]?.phase === 'ready').length);
const successCount = computed(() => props.pairs.filter((pair) => states.value[keyOf(pair)]?.phase === 'done').length);
const failureCount = computed(() => props.pairs.filter((pair) => states.value[keyOf(pair)]?.phase === 'error').length);

const configSummary = computed(() => {
  const byPlugin = new Map<string, { id: string; name: string; hosts: Set<string> }>();
  for (const pair of props.pairs) {
    const entry = byPlugin.get(pair.pluginId) || { id: pair.pluginId, name: pair.pluginName, hosts: new Set<string>() };
    entry.hosts.add(pair.host);
    byPlugin.set(pair.pluginId, entry);
  }
  return Array.from(byPlugin.values()).map((entry) => {
    const plugin = props.plugins?.find((item) => item.id === entry.id);
    const options = (plugin?.installOptions || [])
      .filter((option) => !option.hosts || option.hosts.some((host) => entry.hosts.has(host)))
      .map((option) => ({ key: option.key, label: option.label, enabled: Boolean(option.default) }));
    return { id: entry.id, name: entry.name, options };
  });
});

watch(() => props.modelValue, (open) => {
  if (!open) {
    runToken.value += 1;
    return;
  }
  step.value = 'preview';
  busy.value = false;
  configConfirmed.value = false;
  states.value = {};
  void buildPreviews();
});

function close() {
  if (!busy.value) emit('update:modelValue', false);
}

async function buildPreviews() {
  const token = ++runToken.value;
  busy.value = true;
  const initial: Record<string, PairState> = {};
  for (const pair of props.pairs) initial[keyOf(pair)] = { phase: 'previewing' };
  states.value = initial;
  try {
    for (const pair of props.pairs) {
      if (token !== runToken.value) return;
      const key = keyOf(pair);
      const preview = await dashboardApi.previewInstall(pair.pluginId, pair.host, {
        scope: props.scope,
        projectDir: props.scope === 'project' ? props.projectDir : undefined,
        configOverrides: {},
      }).catch((err: unknown): PreviewResult => ({
        ok: false,
        error: err instanceof Error ? err.message : '预览失败',
      }));
      if (token !== runToken.value) return;
      const blocked = !preview.ok || Boolean(preview.blocked);
      states.value = {
        ...states.value,
        [key]: {
          phase: blocked ? 'blocked' : 'ready',
          preview,
          message: blocked ? (preview.blocked || preview.error || '当前环境不可安装') : undefined,
        },
      };
    }
  } finally {
    if (token === runToken.value) busy.value = false;
  }
}

async function executeBatch() {
  if (!readyCount.value || busy.value || !configConfirmed.value) return;
  const token = ++runToken.value;
  step.value = 'result';
  busy.value = true;
  let installedAny = false;
  try {
    for (const pair of props.pairs) {
      if (token !== runToken.value) return;
      const key = keyOf(pair);
      if (states.value[key]?.phase !== 'ready') continue;
      states.value = { ...states.value, [key]: { ...states.value[key], phase: 'installing' } };
      try {
        const result = await tasks.run(`批量安装 ${pair.pluginId} → ${pair.host}/${props.scope}`, () => dashboardApi.install(pair.pluginId, pair.host, {
          scope: props.scope,
          projectDir: props.scope === 'project' ? props.projectDir : undefined,
          configOverrides: {},
          registerPath: false,
        }), {
          kind: 'install',
          success: (res) => (res.ok ? `已写入 ${pair.host}（独立运行）` : (res.error || '安装失败')),
        });
        if (token !== runToken.value) return;
        if (result.ok) installedAny = true;
        states.value = {
          ...states.value,
          [key]: {
            ...states.value[key],
            phase: result.ok ? 'done' : 'error',
            message: result.ok ? (result.notes?.join('；') || '安装完成，关闭管理端不影响插件运行') : (result.error || '安装失败'),
          },
        };
      } catch (err) {
        if (token !== runToken.value) return;
        states.value = {
          ...states.value,
          [key]: { ...states.value[key], phase: 'error', message: err instanceof Error ? err.message : '安装失败' },
        };
      }
    }
    if (installedAny && token === runToken.value) emit('installed');
  } finally {
    if (token === runToken.value) busy.value = false;
  }
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    :title="step === 'preview' ? '批量安装预览' : '批量安装结果'"
    width="720px"
    :close-on-overlay="false"
    :busy="busy"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="batch-summary">
      <AppBadge variant="outline" tone="info">{{ pairs.length }} 个目标</AppBadge>
      <span>{{ scope === 'project' ? '项目级' : '用户级' }}安装 · 各插件按默认选项写入，不注册用户 PATH</span>
      <code v-if="scope === 'project' && projectDir" class="mono">{{ projectDir }}</code>
    </div>

    <AppAlert
      v-if="step === 'preview'"
      class="batch-note"
      tone="info"
      title="逐目标独立执行"
      description="被后端判定为不可安装的目标会自动跳过，其余目标继续安装；写入前由后端自动备份。"
    />
    <section v-if="step === 'preview'" class="config-confirm" aria-label="批量安装配置项确认">
      <div class="config-head">
        <strong>配置项确认</strong>
        <span class="muted">批量安装按各插件默认选项写入，不注册用户 PATH</span>
      </div>
      <ul class="config-list">
        <li>
          <span class="config-key">安装范围</span>
          <span>{{ scope === 'project' ? `项目级（写入当前项目配置${projectDir ? `：${projectDir}` : ''}）` : '用户级（对该宿主的所有项目生效）' }}</span>
        </li>
        <li v-for="item in configSummary" :key="item.id">
          <span class="config-key">{{ item.name }}</span>
          <span v-if="item.options.length" class="config-opts">
            <AppBadge
              v-for="opt in item.options"
              :key="opt.key"
              variant="outline"
              :tone="opt.enabled ? 'info' : 'neutral'"
              :title="`配置键：${opt.key}`"
            >{{ opt.label }} · 默认{{ opt.enabled ? '开启' : '关闭' }}</AppBadge>
          </span>
          <span v-else class="muted">无额外安装选项</span>
        </li>
      </ul>
      <label class="config-check">
        <input v-model="configConfirmed" type="checkbox" />
        <span>我已核对安装范围与上述默认配置项，确认按此批量接入</span>
      </label>
    </section>
    <AppAlert
      v-else-if="!busy"
      class="batch-note"
      :tone="failureCount ? 'warning' : 'success'"
      :title="`完成：${successCount} 成功${failureCount ? `，${failureCount} 失败` : ''}`"
      description="插件已接入对应宿主，关闭管理端后仍可独立运行。"
    />

    <ul class="pair-list">
      <li v-for="pair in pairs" :key="keyOf(pair)" class="pair-row">
        <div class="pair-main">
          <strong>{{ pair.pluginName }} <span class="mono muted">{{ pair.pluginId }}</span></strong>
          <span class="pair-host">→ {{ hostLabel(pair.host) }}（{{ pair.host }}）</span>
          <p v-if="states[keyOf(pair)]?.message" class="pair-msg" :class="{ danger: ['blocked', 'error'].includes(states[keyOf(pair)]?.phase || '') }">
            {{ states[keyOf(pair)]?.message }}
          </p>
          <p v-else-if="states[keyOf(pair)]?.phase === 'ready'" class="pair-msg muted">
            {{ states[keyOf(pair)]?.preview?.effects?.length || 0 }} 项写入效果 · 默认选项
          </p>
          <DiffPreview
            v-if="states[keyOf(pair)]?.preview?.diffs?.length"
            :diffs="states[keyOf(pair)]!.preview!.diffs"
          />
        </div>
        <AppBadge v-if="states[keyOf(pair)]?.phase === 'previewing'" variant="outline" tone="neutral">预览中…</AppBadge>
        <AppBadge v-else-if="states[keyOf(pair)]?.phase === 'ready'" variant="outline" tone="success">可安装</AppBadge>
        <AppBadge v-else-if="states[keyOf(pair)]?.phase === 'blocked'" variant="outline" tone="warning">跳过</AppBadge>
        <AppBadge v-else-if="states[keyOf(pair)]?.phase === 'installing'" variant="outline" tone="info">安装中…</AppBadge>
        <AppBadge v-else-if="states[keyOf(pair)]?.phase === 'done'" variant="outline" tone="success"><AppIcon name="check" :size="11" />成功</AppBadge>
        <AppBadge v-else variant="outline" tone="danger">失败</AppBadge>
      </li>
    </ul>

    <template #footer>
      <AppButton :disabled="busy" @click="close">{{ step === 'preview' ? '取消' : '关闭' }}</AppButton>
      <AppButton
        v-if="step === 'preview'"
        variant="primary"
        :loading="busy"
        :disabled="!readyCount || !configConfirmed"
        :title="!configConfirmed ? '请先勾选确认安装范围与默认配置项' : undefined"
        @click="executeBatch"
      >确认批量安装（{{ readyCount }}）</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.batch-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; color: var(--text-secondary); font-size: 12px; }
.batch-summary code { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.batch-note { margin-bottom: 12px; }
.config-confirm { display: grid; gap: 8px; margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; }
.config-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.config-head strong { font-size: 12.5px; }
.config-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.config-list li { display: grid; grid-template-columns: 88px minmax(0, 1fr); align-items: start; gap: 8px; color: var(--text-secondary); font-size: 11.5px; line-height: 1.5; }
.config-key { color: var(--text-muted); overflow-wrap: anywhere; }
.config-opts { display: flex; flex-wrap: wrap; gap: 4px; }
.config-check { display: flex; align-items: center; gap: 7px; padding-top: 8px; border-top: 1px solid var(--border-default); color: var(--text-primary); font-size: 12px; cursor: pointer; }
.config-check input { width: 14px; height: 14px; margin: 0; accent-color: var(--accent); cursor: pointer; }
.pair-list { display: grid; gap: 6px; max-height: 380px; margin: 0; padding: 0; overflow: auto; list-style: none; }
.pair-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); }
.pair-main { display: grid; gap: 2px; min-width: 0; font-size: 12px; }
.pair-main strong { font-size: 12.5px; }
.pair-host { color: var(--text-secondary); font-size: 11.5px; }
.pair-msg { margin: 3px 0 0; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.pair-msg.danger { color: var(--danger); }
.muted { color: var(--text-muted); font-weight: 400; }
</style>
