<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { AcpAgent, AcpBridgeEntry, AcpChainItem, AcpClient, AcpOnboardResult, AcpResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast, type ToastAction } from '@/composables/useToast';
import { openHelp } from '@/platform/external';

const POINT_LABEL: Record<string, string> = {
  onPrompt: '提示词改写',
  onPermission: '权限拦截',
  onSessionNew: '会话开始',
  onResponse: '响应',
  onUpdate: '事件流',
  onExit: '退出收尾',
};
const ENTRY_NAME_RE = /^[A-Za-z0-9:._-]{1,64}$/;
const RECOMMENDED_PLUGINS = ['permission-gate', 'session-log'];
const LAST_PLUGINS_KEY = 'aimux-acp-last-plugins';
const ONBOARD_STEPS = [
  { n: 1, label: '接入编辑器', hint: '登记桥条目，写前自动备份' },
  { n: 2, label: '选择中间件', hint: '按需勾选插件能力' },
  { n: 3, label: '验证生效', hint: '重启编辑器并新建会话' },
] as const;

interface OnboardAttempt {
  client: string;
  agent: string;
  name: string;
  registered: boolean;
  succeeded: string[];
}

const data = ref<AcpResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const busy = ref('');
const error = ref('');
const onboardOpen = ref(false);
const onboardStep = ref<1 | 2 | 3>(1);
const onboardResult = ref<AcpOnboardResult | null>(null);
const lastAttempt = ref<OnboardAttempt | null>(null);
const removeChainTarget = ref<AcpChainItem | null>(null);
const removeEntryTarget = ref<{ client: AcpClient; entry: AcpBridgeEntry } | null>(null);
const toast = useToast();

const ONBOARD_DEFAULTS = {
  client: 'zed',
  agent: '',
  customAgent: '',
  name: '',
  plugins: [] as string[],
};
const onboard = reactive({ ...ONBOARD_DEFAULTS, plugins: [] as string[] });
const { draftRestored, clearDraft } = useFormDraft('acp-onboard', onboard, ONBOARD_DEFAULTS);
const DRAFT_KEY = 'aimux-draft:acp-onboard';
const hasDraft = ref(draftRestored.value);

const supportedAgents = computed(() => data.value?.agents.filter((agent) => !agent.unsupported) || []);
const unsupportedAgents = computed(() => data.value?.agents.filter((agent) => agent.unsupported) || []);
const activeCount = computed(() => data.value?.chain.filter((item) => item.installed?.enabled).length || 0);
const onboardAgent = computed(() => onboard.agent === '__custom' ? onboard.customAgent.trim() : onboard.agent.trim());
const onboardClientLabel = computed(() => data.value?.clients.find((client) => client.id === onboard.client)?.label || onboard.client);
const entryName = computed(() => onboard.name.trim() || (onboardAgent.value ? defaultEntryName(onboardAgent.value) : ''));
const nameError = computed(() => {
  const raw = onboard.name.trim();
  if (!raw) return '';
  return ENTRY_NAME_RE.test(raw) ? '' : '条目名仅限字母、数字、- _ . :，长度 1–64 个字符';
});
const step1Ready = computed(() => Boolean(onboardAgent.value) && !nameError.value);
const failedInstalls = computed(() => (onboardResult.value?.installs || []).filter((item) => !item.ok));
const allSettled = computed(() => Boolean(onboardResult.value) && failedInstalls.value.length === 0);

function isRecommended(id: string): boolean {
  return RECOMMENDED_PLUGINS.includes(id);
}

function defaultPluginSelection(chain: AcpChainItem[]): string[] {
  try {
    const raw = localStorage.getItem(LAST_PLUGINS_KEY);
    if (raw) {
      const saved: unknown = JSON.parse(raw);
      if (Array.isArray(saved)) {
        return saved.filter((id): id is string => typeof id === 'string' && chain.some((item) => item.id === id));
      }
    }
  } catch { /* ignore malformed local preference */ }
  const recommended = chain.filter((item) => isRecommended(item.id)).map((item) => item.id);
  return recommended.length ? recommended : chain.slice(0, 1).map((item) => item.id);
}

function rememberPluginSelection(ids: string[]) {
  try { localStorage.setItem(LAST_PLUGINS_KEY, JSON.stringify(ids)); } catch { /* private mode */ }
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const result = await dashboardApi.acp();
    data.value = result;
    if (!onboardOpen.value) {
      if (!result.clients.some((client) => client.id === onboard.client)) {
        onboard.client = result.clients[0]?.id || 'zed';
      }
      if (!draftRestored.value && !onboard.agent && supportedAgents.value.length) {
        onboard.agent = supportedAgents.value[0].command;
      }
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function run(
  key: string,
  action: () => Promise<unknown>,
  message: string | ((result: unknown) => string),
  undo?: ToastAction,
  after?: () => void,
): Promise<boolean> {
  busy.value = key;
  error.value = '';
  try {
    const result = await action();
    const text = typeof message === 'function' ? message(result) : message;
    if (undo) toast.success(text, undefined, { action: undo });
    else toast.success(text);
    after?.();
    await load();
    return true;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '操作失败';
    return false;
  } finally {
    busy.value = '';
  }
}

function defaultEntryName(agentCommand: string) {
  const bin = agentCommand.trim().split(/\s+/)[0] || 'agent';
  return `aimux:${bin}`;
}

function readSavedDraft(): Partial<typeof ONBOARD_DEFAULTS> | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    return saved && typeof saved === 'object' ? saved as Partial<typeof ONBOARD_DEFAULTS> : null;
  } catch {
    return null;
  }
}

function resetOnboardForm(clientId?: string) {
  onboard.client = clientId && data.value?.clients.some((client) => client.id === clientId)
    ? clientId
    : data.value?.clients[0]?.id || 'zed';
  onboard.agent = supportedAgents.value[0]?.command || '';
  onboard.customAgent = '';
  onboard.name = onboard.agent ? defaultEntryName(onboard.agent) : '';
  onboard.plugins = defaultPluginSelection(data.value?.chain || []);
  onboardStep.value = 1;
  onboardResult.value = null;
  lastAttempt.value = null;
  clearDraft();
  hasDraft.value = false;
  // Prevent the draft watcher from re-saving the freshly reset defaults as a new draft.
  void nextTick(() => { if (!hasDraft.value) clearDraft(); });
}

function openOnboard(clientId?: string) {
  error.value = '';
  onboardResult.value = null;
  onboardStep.value = 1;
  const saved = readSavedDraft();
  if (draftRestored.value || saved) {
    if (saved && !draftRestored.value) {
      for (const key of ['client', 'agent', 'customAgent', 'name', 'plugins'] as const) {
        const value = saved[key];
        if (value !== undefined) (onboard as Record<string, unknown>)[key] = value;
      }
    }
    hasDraft.value = true;
    if (clientId && data.value?.clients.some((client) => client.id === clientId)) {
      onboard.client = clientId;
    }
  } else {
    resetOnboardForm(clientId);
  }
  onboardOpen.value = true;
}

function applyPreset(agent: AcpAgent) {
  onboard.agent = agent.command;
  onboard.customAgent = '';
  onboard.name = defaultEntryName(agent.command);
}

function toggleOnboardPlugin(id: string) {
  onboard.plugins = onboard.plugins.includes(id)
    ? onboard.plugins.filter((item) => item !== id)
    : [...onboard.plugins, id];
}

function selectRecommendedPlugins() {
  const ids = (data.value?.chain || []).filter((item) => isRecommended(item.id)).map((item) => item.id);
  onboard.plugins = ids;
}

function selectAllPlugins() {
  onboard.plugins = (data.value?.chain || []).map((item) => item.id);
}

function goWizardStep(step: 1 | 2 | 3) {
  error.value = '';
  if (step >= 2 && !step1Ready.value) {
    onboardStep.value = 1;
    return;
  }
  onboardStep.value = step;
}

async function submitOnboard() {
  if (!onboardAgent.value) {
    error.value = '请填写 agent 命令';
    onboardStep.value = 1;
    return;
  }
  if (nameError.value) {
    error.value = nameError.value;
    onboardStep.value = 1;
    return;
  }
  busy.value = 'onboard';
  error.value = '';
  try {
    const desiredName = entryName.value;
    const prev = lastAttempt.value;
    // Skip re-registering the bridge entry when retrying after a partial failure
    // with the exact same client / agent / entry name.
    const skipRegister = Boolean(
      prev?.registered
      && prev.client === onboard.client
      && prev.agent === onboardAgent.value
      && prev.name === desiredName,
    );
    const chain = data.value?.chain || [];
    const pending = onboard.plugins.filter((id) => {
      if (skipRegister && prev?.succeeded.includes(id)) return false;
      const item = chain.find((entry) => entry.id === id);
      return !item?.installed?.enabled;
    });

    let result: AcpOnboardResult;
    if (skipRegister && prev) {
      const installs: NonNullable<AcpOnboardResult['installs']> = [];
      for (const id of pending) {
        try {
          const res = await dashboardApi.install(id, 'acp');
          installs.push({ id, ok: Boolean(res.ok), error: res.ok ? '' : (res.error || '接入失败') });
        } catch (err) {
          installs.push({ id, ok: false, error: err instanceof Error ? err.message : '接入失败' });
        }
      }
      const merged = [
        ...prev.succeeded.map((id) => ({ id, ok: true })),
        ...installs,
      ];
      result = { ok: true, register: { name: desiredName, status: 'same' }, installs: merged };
    } else {
      result = await dashboardApi.acpOnboard({
        client: onboard.client,
        agent: onboardAgent.value,
        name: onboard.name.trim() || undefined,
        plugins: pending,
      });
    }

    onboardResult.value = result;
    const succeeded = (result.installs || []).filter((item) => item.ok).map((item) => item.id);
    lastAttempt.value = {
      client: onboard.client,
      agent: onboardAgent.value,
      name: result.register?.name || desiredName,
      registered: Boolean(result.register),
      succeeded,
    };
    rememberPluginSelection(onboard.plugins);
    await load();

    const failed = (result.installs || []).filter((item) => !item.ok);
    if (failed.length) {
      toast.warning(
        `桥条目「${result.register?.name}」已就绪，${failed.length} 个中间件接入失败`,
        '点击「重试失败项」仅重试未成功项，不会重复登记桥条目',
      );
    } else {
      toast.success(`已接入 ${onboardClientLabel.value}`, '重启编辑器并新建 Agent 会话即可验证生效');
      clearDraft();
      hasDraft.value = false;
      lastAttempt.value = null;
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '接入失败';
  } finally {
    busy.value = '';
  }
}

function finishOnboard() {
  onboardOpen.value = false;
  onboardResult.value = null;
  lastAttempt.value = null;
}

function installToChain(item: AcpChainItem) {
  return run(
    `join:${item.id}`,
    () => dashboardApi.install(item.id, 'acp'),
    `${item.name} 已接入 ACP 桥`,
    { label: '撤销', run: () => { void uninstallFromChain(item); } },
  );
}

function toggleChain(item: AcpChainItem) {
  if (!item.installed) return;
  const enable = !item.installed.enabled;
  const scope = item.installed.scope;
  return run(
    `toggle:${item.id}`,
    () => dashboardApi.pluginAction(item.id, enable ? 'enable' : 'disable', { host: 'acp', scope }),
    `${item.name} 已${enable ? '启用' : '禁用'}`,
    { label: '撤销', run: () => { void toggleChain({ ...item, installed: { ...item.installed!, enabled: enable } }); } },
  );
}

function uninstallFromChain(item: AcpChainItem) {
  if (!item.installed) return;
  return run(
    `leave:${item.id}`,
    () => dashboardApi.pluginAction(item.id, 'uninstall', { host: 'acp', scope: item.installed!.scope }),
    `${item.name} 已移出 ACP 桥`,
    { label: '重新接入', run: () => { void installToChain(item); } },
  );
}

async function confirmRemoveChain() {
  const target = removeChainTarget.value;
  if (!target) return;
  await run(
    `leave:${target.id}`,
    () => dashboardApi.pluginAction(target.id, 'uninstall', { host: 'acp', scope: target.installed!.scope }),
    `${target.name} 已移出 ACP 桥`,
    { label: '重新接入', run: () => { void installToChain(target); } },
    () => { removeChainTarget.value = null; },
  );
}

function updateEntry(client: AcpClient, entry: AcpBridgeEntry) {
  return run(
    `update:${client.id}:${entry.name}`,
    () => dashboardApi.acpAction('update', { client: client.id, name: entry.name }),
    `桥条目「${entry.name}」已更新`,
  );
}

async function confirmRemoveEntry() {
  const target = removeEntryTarget.value;
  if (!target) return;
  await run(
    `remove:${target.client.id}:${target.entry.name}`,
    () => dashboardApi.acpAction('unregister', { client: target.client.id, name: target.entry.name }),
    `桥条目「${target.entry.name}」已移除`,
    undefined,
    () => { removeEntryTarget.value = null; },
  );
}

function presetNote(agent: AcpAgent) {
  return `${agent.note}${agent.verified ? `（来源：${agent.verified}）` : ''}`;
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="ACP 桥" description="在支持 ACP 的编辑器与 agent 之间串接插件中间件；桥进程独立运行，不依赖管理端在线。">
    <template #actions>
      <AppButton size="sm" variant="ghost" @click="openHelp('#acp')">
        <AppIcon name="book" :size="13" />协议帮助
      </AppButton>
      <AppButton size="sm" variant="primary" :disabled="!data?.clients.length" @click="openOnboard()">
        <AppIcon name="plus" :size="13" />接入编辑器
      </AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="loadError || error" tone="danger" title="操作未完成" :description="loadError || error">
    <div v-if="loadError" class="alert-actions">
      <AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="13" />重试</AppButton>
    </div>
  </AppAlert>
  <AppSkeleton v-if="loading && !data" variant="cards" :count="3" />

  <template v-else-if="data">
    <section class="card steps-strip" aria-label="接入步骤">
      <template v-for="(item, index) in ONBOARD_STEPS" :key="item.n">
        <div class="step-item">
          <span class="step-no">{{ item.n }}</span>
          <div><strong>{{ item.label }}</strong><p>{{ item.hint }}</p></div>
        </div>
        <AppIcon v-if="index < ONBOARD_STEPS.length - 1" name="chevron-right" :size="14" class="step-arrow" />
      </template>
    </section>

    <section class="card block">
      <div class="block-head">
        <div>
          <h2>中间件链</h2>
          <p>{{ activeCount }} / {{ data.chain.length }} 个插件当前在链上启用；接入与启停只更新安装登记，不修改系统 PATH。</p>
        </div>
      </div>
      <div v-if="data.chain.length" class="chain-list">
        <article v-for="item in data.chain" :key="item.id" class="chain-row">
          <AppBadge :tone="item.installed?.enabled ? 'success' : item.installed ? 'warning' : 'neutral'">
            {{ item.installed?.enabled ? '在链上' : item.installed ? '已禁用' : '未接入' }}
          </AppBadge>
          <div class="chain-info">
            <strong>{{ item.name }} <code class="mono" :title="`插件 ID：${item.id}`">{{ item.id }}</code></strong>
            <p>挂点：{{ item.points.map((p) => POINT_LABEL[p] || p).join(' / ') || '—' }}</p>
          </div>
          <div class="row-actions">
            <template v-if="item.installed">
              <AppButton size="sm" :loading="busy === `toggle:${item.id}`" :disabled="Boolean(busy)" @click="toggleChain(item)">
                {{ item.installed.enabled ? '禁用' : '启用' }}
              </AppButton>
              <AppButton size="sm" variant="ghost" :loading="busy === `leave:${item.id}`" :disabled="Boolean(busy)" @click="removeChainTarget = item">移出桥</AppButton>
            </template>
            <AppButton v-else size="sm" variant="primary" :loading="busy === `join:${item.id}`" :disabled="Boolean(busy)" @click="installToChain(item)">接入桥</AppButton>
          </div>
        </article>
      </div>
      <AppEmptyState v-else icon="acp" title="暂无可接入 ACP 的插件" description="插件声明 ACP 中间件挂点后，会出现在这里。" />
      <p v-if="data.incapable.length" class="incapable-note">
        {{ data.incapable.join('、') }} 不支持 ACP 中间件（仍通过原 Hook / 兼容垫片 / 代理路径生效），因此不出现在链上。
      </p>
    </section>

    <section class="card block">
      <div class="block-head">
        <div>
          <h2>客户端登记</h2>
          <p>管理编辑器中的桥接条目（写前自动备份）；手动添加的非桥接配置不会被改动。</p>
        </div>
        <AppButton size="sm" variant="secondary" @click="openOnboard()"><AppIcon name="plus" :size="12" />接入编辑器</AppButton>
      </div>
      <div class="client-list">
        <article v-for="client in data.clients" :key="client.id" class="client-card">
          <header>
            <div>
              <h3>{{ client.label }}</h3>
              <p>{{ client.note }}</p>
            </div>
            <div class="client-head-right">
              <AppBadge :tone="client.error ? 'danger' : client.entries.length ? 'success' : client.installed ? 'warning' : 'neutral'">
                {{ client.error ? '读取失败' : client.entries.length ? `已登记 ${client.entries.length} 条` : client.installed ? '未登记' : '未检测到配置' }}
              </AppBadge>
              <AppButton size="sm" variant="secondary" @click="openOnboard(client.id)">接入 {{ client.label }}</AppButton>
            </div>
          </header>
          <div class="path-line"><AppPath :value="client.settingsPath" :max="72" /></div>
          <AppAlert v-if="client.error" tone="danger" :description="client.error" />

          <div v-if="client.entries.length" class="entry-list">
            <div v-for="entry in client.entries" :key="entry.name" class="entry-row">
              <AppBadge :tone="entry.current ? 'success' : 'warning'">{{ entry.current ? '最新' : '可更新' }}</AppBadge>
              <div class="entry-info">
                <strong>{{ entry.name }}</strong>
                <p class="mono">→ {{ entry.agent }}</p>
              </div>
              <div v-if="ENTRY_NAME_RE.test(entry.name)" class="row-actions">
                <AppButton v-if="!entry.current" size="sm" :loading="busy === `update:${client.id}:${entry.name}`" :disabled="Boolean(busy)" @click="updateEntry(client, entry)">更新</AppButton>
                <AppButton size="sm" variant="ghost" class="danger-text" :disabled="Boolean(busy)" @click="removeEntryTarget = { client, entry }">移除</AppButton>
              </div>
              <span v-else class="muted">条目名含特殊字符，请用 CLI 管理</span>
            </div>
          </div>
          <p v-else-if="!client.error" class="client-empty">尚未登记桥条目，点击右上角「接入 {{ client.label }}」按引导一步完成。</p>
        </article>

        <details class="notes-details">
          <summary>Agent 支持口径与手动命令</summary>
          <div class="notes-body">
            <h3>Agent 支持口径</h3>
            <p>预设命令均照官方文档 / README / npm 包名逐条核实；以下暂不能经桥使用：</p>
            <p v-for="agent in unsupportedAgents" :key="agent.id">· <strong>{{ agent.label }}</strong>：{{ agent.note }}</p>
            <h3>其它客户端</h3>
            <p>· <strong>VS Code</strong>：靠社区桥扩展接入 ACP（非官方内置），按其扩展设置页把 agent 命令指向桥。</p>
            <h3>手动命令（调试用）</h3>
            <pre class="mono cli-pre">aimux acp-bridge -- &lt;agent命令…&gt;
aimux acp-setup --client &lt;客户端ID&gt; --agent "gemini --acp"</pre>
          </div>
        </details>
      </div>
    </section>
  </template>

  <AppDialog v-model="onboardOpen" title="接入 ACP 编辑器" width="600px" :busy="busy === 'onboard'">
    <div class="onboard-form">
      <ol class="wizard-steps" aria-label="接入向导步骤">
        <li
          v-for="item in ONBOARD_STEPS"
          :key="item.n"
          :class="{ active: onboardStep === item.n, done: onboardStep > item.n }"
          :aria-current="onboardStep === item.n ? 'step' : undefined"
        >
          <button type="button" :disabled="busy === 'onboard'" @click="goWizardStep(item.n)">
            <span class="wizard-dot"><AppIcon v-if="onboardStep > item.n" name="check" :size="11" /><template v-else>{{ item.n }}</template></span>
            {{ item.label }}
          </button>
        </li>
      </ol>

      <div v-if="hasDraft && !onboardResult" class="draft-tip" role="status">
        <span>已恢复上次未完成的填写内容</span>
        <button type="button" :disabled="busy === 'onboard'" @click="resetOnboardForm()">重新填写</button>
      </div>

      <section v-if="onboardStep === 1" class="wizard-pane" aria-label="第 1 步：接入编辑器">
        <p class="onboard-desc">选择目标编辑器与 Agent 命令，我们将在编辑器的 <code class="mono">agent_servers</code> 中登记桥条目（写前自动备份）。</p>
        <div class="onboard-grid">
          <label>目标编辑器
            <select v-model="onboard.client">
              <option v-for="client in data?.clients || []" :key="client.id" :value="client.id">{{ client.label }}</option>
            </select>
          </label>
          <label>Agent 命令
            <select v-model="onboard.agent">
              <option v-for="agent in supportedAgents" :key="agent.id" :value="agent.command">{{ agent.label }}：{{ agent.command }}{{ agent.available ? '' : '（本机未装）' }}</option>
              <option value="__custom">自定义命令…</option>
            </select>
          </label>
          <label v-if="onboard.agent === '__custom'">自定义命令
            <input v-model="onboard.customAgent" placeholder="如 gemini --acp" />
          </label>
          <label>桥条目名（留空自动生成）
            <input v-model="onboard.name" placeholder="如 aimux:gemini" :aria-invalid="Boolean(nameError)" />
            <small v-if="nameError" class="field-error">{{ nameError }}</small>
          </label>
        </div>
        <div class="preset-chips" aria-label="常用 Agent 预设">
          <button
            v-for="agent in supportedAgents"
            :key="agent.id"
            type="button"
            class="chip"
            :class="{ active: onboard.agent === agent.command }"
            :title="presetNote(agent)"
            @click="applyPreset(agent)"
          >{{ agent.label }}{{ agent.available ? '' : ' · 未装' }}</button>
        </div>
      </section>

      <section v-else-if="onboardStep === 2" class="wizard-pane" aria-label="第 2 步：选择中间件">
        <div class="pick-head">
          <p class="onboard-desc">勾选要挂到 ACP 桥的中间件（已选 {{ onboard.plugins.length }} 个）；默认仅选推荐项，已在链上启用的会自动跳过。</p>
          <div class="pick-links">
            <button type="button" @click="selectRecommendedPlugins">仅选推荐</button>
            <button type="button" @click="selectAllPlugins">全选</button>
            <button type="button" :disabled="!onboard.plugins.length" @click="onboard.plugins = []">清空</button>
          </div>
        </div>
        <div class="plugin-picks">
          <label v-for="item in data?.chain || []" :key="item.id" class="check-row">
            <input type="checkbox" :checked="onboard.plugins.includes(item.id)" @change="toggleOnboardPlugin(item.id)" />
            <span>{{ item.name }}</span>
            <AppBadge v-if="isRecommended(item.id)" tone="info" variant="outline">推荐</AppBadge>
            <AppBadge v-if="item.installed?.enabled" tone="success">在链上</AppBadge>
            <AppBadge v-else-if="item.installed" tone="neutral">已禁用</AppBadge>
          </label>
        </div>
      </section>

      <section v-else class="wizard-pane" aria-label="第 3 步：验证生效">
        <dl class="confirm-grid">
          <div><dt>目标编辑器</dt><dd>{{ onboardClientLabel }}</dd></div>
          <div><dt>桥条目</dt><dd class="mono">{{ entryName }} → {{ onboardAgent }}</dd></div>
          <div><dt>接入中间件</dt><dd>{{ onboard.plugins.length ? onboard.plugins.map((id) => data?.chain.find((c) => c.id === id)?.name || id).join('、') : '仅登记桥条目，不接入中间件' }}</dd></div>
        </dl>

        <div v-if="onboardResult" class="onboard-results">
          <div v-if="onboardResult.register" class="result-line">
            <AppBadge tone="success">桥条目就绪</AppBadge>
            <span>{{ onboardResult.register.name }}（{{ onboardResult.register.status === 'created' ? '已登记' : onboardResult.register.status === 'updated' ? '已更新' : '已存在，无需重复登记' }}）</span>
          </div>
          <div v-for="item in onboardResult.installs" :key="item.id" class="result-line">
            <AppBadge :tone="item.ok ? 'success' : 'danger'">{{ item.ok ? '成功' : '失败' }}</AppBadge>
            <span>{{ data?.chain.find((c) => c.id === item.id)?.name || item.id }}</span>
            <span v-if="item.error" class="danger-text">{{ item.error }}</span>
          </div>
        </div>

        <AppAlert
          v-if="allSettled"
          tone="success"
          title="接入完成，请验证生效"
          :description="`1. 重启 ${onboardClientLabel}；2. 新建 Agent 会话并发送一条消息；3. 若使用权限门禁，可尝试敏感命令确认出现拦截提示。桥进程独立运行，无需保持管理端在线。`"
        />
        <AppAlert
          v-else-if="failedInstalls.length"
          tone="warning"
          title="部分中间件未接入"
          :description="`桥条目已登记，无需重复写入；点击「重试失败项（${failedInstalls.length}）」将跳过已注册桥条目与已成功中间件。`"
        />
        <AppAlert
          v-else
          tone="info"
          title="确认后开始接入"
          description="仅写入上述编辑器的桥条目并登记中间件，不修改系统 PATH；写入前自动备份。"
        />
      </section>
    </div>
    <template #footer>
      <span class="foot-hint">不写宿主插件文件 · 不修改 PATH</span>
      <div class="footer-spacer" />
      <template v-if="!onboardResult">
        <AppButton v-if="onboardStep === 1" :disabled="busy === 'onboard'" @click="onboardOpen = false">取消</AppButton>
        <AppButton v-else :disabled="busy === 'onboard'" @click="goWizardStep((onboardStep - 1) as 1 | 2)">上一步</AppButton>
        <AppButton v-if="onboardStep < 3" variant="primary" :disabled="onboardStep === 1 && !step1Ready" @click="goWizardStep((onboardStep + 1) as 2 | 3)">
          {{ onboardStep === 1 ? '下一步：选择中间件' : '下一步：验证生效' }}
        </AppButton>
        <AppButton v-else variant="primary" :loading="busy === 'onboard'" :disabled="!step1Ready" @click="submitOnboard">确认接入</AppButton>
      </template>
      <template v-else>
        <AppButton v-if="!allSettled" :disabled="busy === 'onboard'" @click="goWizardStep(2)">返回调整</AppButton>
        <AppButton v-if="allSettled" variant="primary" @click="finishOnboard">完成</AppButton>
        <AppButton v-else variant="primary" :loading="busy === 'onboard'" @click="submitOnboard">重试失败项（{{ failedInstalls.length }}）</AppButton>
      </template>
    </template>
  </AppDialog>

  <AppConfirmDialog
    :model-value="Boolean(removeChainTarget)"
    :title="removeChainTarget ? `移出 ACP 中间件「${removeChainTarget.name}」` : '移出 ACP 中间件'"
    tone="warning"
    confirm-label="确认移出"
    cancel-label="取消"
    :busy="Boolean(removeChainTarget && busy === `leave:${removeChainTarget.id}`)"
    :description="removeChainTarget ? `将把插件「${removeChainTarget.name}」从 ACP 中间件链移出（写前自动备份，不影响其他宿主）。` : ''"
    :items="removeChainTarget ? [
      { label: '影响范围', detail: '后续经 ACP 桥启动的 agent 会话不再加载该中间件' },
      { label: '不影响其他接入', detail: '该插件在其他宿主的安装记录与客户端桥条目保持不变' },
    ] : []"
    @update:model-value="!$event && (removeChainTarget = null)"
    @confirm="confirmRemoveChain"
  />

  <AppConfirmDialog
    :model-value="Boolean(removeEntryTarget)"
    :title="removeEntryTarget ? `移除客户端桥条目「${removeEntryTarget.entry.name}」` : '移除客户端桥条目'"
    tone="warning"
    confirm-label="确认移除"
    cancel-label="取消"
    :busy="Boolean(removeEntryTarget && busy === `remove:${removeEntryTarget.client.id}:${removeEntryTarget.entry.name}`)"
    :description="removeEntryTarget ? `将从 ${removeEntryTarget.client.label} 的配置文件移除桥条目「${removeEntryTarget.entry.name}」（写前自动备份）。` : ''"
    :items="removeEntryTarget ? [
      { label: '影响范围', detail: `移除后 ${removeEntryTarget.client.label} 启动的该 agent 不再经过 aimux 桥` },
      { label: '不影响其他接入', detail: '中间件链与其他宿主的安装记录保持不变' },
    ] : []"
    @update:model-value="!$event && (removeEntryTarget = null)"
    @confirm="confirmRemoveEntry"
  />
</template>

<style scoped>
.alert-actions { margin-top: 8px; }
.steps-strip { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; padding: 12px 16px; }
.step-item { display: flex; align-items: center; gap: 9px; flex: 1; min-width: 0; }
.step-no { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 auto; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 700; }
.step-item strong { display: block; font-size: 12.5px; }
.step-item p { margin: 1px 0 0; color: var(--text-muted); font-size: 11px; }
.step-arrow { flex: 0 0 auto; color: var(--text-muted); }

.block { padding: 16px 18px; margin-bottom: 14px; }
.block-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.block-head h2 { margin: 0; font-size: 14.5px; }
.block-head p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.chain-list { display: grid; }
.chain-row { display: flex; align-items: center; gap: 12px; padding: 11px 0; border-top: 1px solid var(--border-default); }
.chain-row:first-child { border-top: 0; }
.chain-info { flex: 1; min-width: 0; }
.chain-info strong { font-size: 13px; }
.chain-info code { color: var(--text-muted); font-size: 11px; font-weight: 400; }
.chain-info p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.row-actions { display: flex; align-items: center; flex-shrink: 0; gap: 6px; }
.danger-text { color: var(--danger); }
.incapable-note { margin: 10px 0 0; padding-top: 10px; border-top: 1px dashed var(--border-default); color: var(--text-secondary); font-size: 12px; line-height: 1.7; }

.client-list { display: grid; gap: 12px; }
.client-card { padding: 14px; border: 1px solid var(--border-default); border-radius: var(--radius-md); }
.client-card > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.client-card h3 { margin: 0; font-size: 14px; }
.client-card header p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.client-head-right { display: flex; align-items: center; flex-shrink: 0; gap: 8px; }
.path-line { margin: 8px 0 0; }
.entry-list { display: grid; margin-top: 10px; }
.entry-row { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-top: 1px solid var(--border-default); }
.entry-info { flex: 1; min-width: 0; }
.entry-info strong { font-size: 13px; }
.entry-info p { margin: 2px 0 0; color: var(--text-secondary); font-size: 11px; overflow-wrap: anywhere; }
.client-empty { margin: 10px 0 0; color: var(--text-muted); font-size: 12px; }

.notes-details { border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.notes-details summary { padding: 9px 12px; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.notes-body { padding: 0 12px 12px; font-size: 12px; line-height: 1.7; }
.notes-body h3 { margin: 8px 0 4px; font-size: 12.5px; }
.notes-body p { margin: 3px 0; color: var(--text-secondary); }
.cli-pre { margin: 6px 0 0; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 11px; white-space: pre-wrap; }

.onboard-form { display: grid; gap: 12px; }
.wizard-steps { display: flex; align-items: center; gap: 6px; margin: 0; padding: 0 0 10px; border-bottom: 1px solid var(--border-default); list-style: none; }
.wizard-steps li { flex: 1; min-width: 0; }
.wizard-steps button { display: inline-flex; align-items: center; gap: 6px; padding: 0; border: 0; background: transparent; color: var(--text-muted); font-size: 12px; cursor: pointer; }
.wizard-steps li.active button { color: var(--text-primary); font-weight: 600; }
.wizard-steps li.done button { color: var(--accent); }
.wizard-dot { display: grid; place-items: center; width: 19px; height: 19px; border-radius: 50%; background: var(--bg-subtle); font-size: 10.5px; font-weight: 600; }
.wizard-steps li.active .wizard-dot { background: var(--accent); color: #fff; }
.wizard-steps li.done .wizard-dot { background: var(--accent-soft); color: var(--accent); }
.draft-tip { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; border-radius: var(--radius-sm); background: var(--info-soft); color: var(--text-secondary); font-size: 11.5px; }
.draft-tip button { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11.5px; cursor: pointer; }
.wizard-pane { display: grid; gap: 12px; }
.onboard-desc { margin: 0; color: var(--text-secondary); font-size: 12px; line-height: 1.6; }
.onboard-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.onboard-grid label { display: grid; align-content: start; gap: 5px; color: var(--text-secondary); font-size: 12px; }
.onboard-grid input, .onboard-grid select { min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.onboard-grid input[aria-invalid="true"] { border-color: var(--danger); }
.field-error { color: var(--danger); font-size: 11px; line-height: 1.4; }
.preset-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { padding: 3px 9px; border: 1px solid var(--border-default); border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.chip:hover, .chip.active { border-color: var(--accent); color: var(--accent); }
.pick-head { display: grid; gap: 6px; }
.pick-links { display: flex; gap: 12px; }
.pick-links button { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11.5px; cursor: pointer; }
.pick-links button:disabled { color: var(--text-muted); cursor: default; }
.plugin-picks { display: flex; flex-wrap: wrap; gap: 10px 14px; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.check-row { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.confirm-grid { display: grid; gap: 6px; margin: 0; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.confirm-grid div { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 8px; font-size: 12px; }
.confirm-grid dt { color: var(--text-muted); }
.confirm-grid dd { margin: 0; color: var(--text-primary); overflow-wrap: anywhere; }
.onboard-results { display: grid; gap: 4px; padding: 8px 10px; border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; }
.result-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 2px 0; }
.foot-hint { color: var(--text-muted); font-size: 11px; }
.footer-spacer { flex: 1; }
.muted { color: var(--text-muted); font-size: 11.5px; }

@media (max-width: 860px) {
  .steps-strip { flex-direction: column; align-items: stretch; }
  .step-arrow { display: none; }
  .onboard-grid { grid-template-columns: 1fr; }
  .chain-row, .entry-row, .client-card > header { flex-wrap: wrap; }
}
</style>
