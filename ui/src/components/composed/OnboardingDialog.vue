<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse } from '@/api/types';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import { setOnboarded } from '@/platform/uiState';
import { useToast } from '@/composables/useToast';
import { useOptionalRouter } from '@/composables/useUrlQuery';
import { openHelp } from '@/platform/external';
import { useTasks } from '@/stores/tasks';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

const { router } = useOptionalRouter();
const toast = useToast();
const tasks = useTasks();
const step = ref<1 | 2 | 3>(1);
const loading = ref(false);
const loadError = ref('');
const stepHeadingRef = ref<HTMLElement | null>(null);
const overview = ref<OverviewResponse | null>(null);
const selectedPlugins = ref<string[]>([]);
const targetHost = ref('');
const installing = ref(false);
const results = ref<Array<{ id: string; ok: boolean; error?: string }>>([]);

const STEPS = [
  { n: 1, label: '检测宿主' },
  { n: 2, label: '选择插件' },
  { n: 3, label: '完成接入' },
] as const;

const LEVEL_SHORT: Record<number, string> = {
  1: 'Hook 深度接入',
  2: '输出过滤接入',
  3: '技能 / 代理接入',
};

const detectedHosts = computed(() => (overview.value?.hosts || []).filter((h) => !h.notDetected));
const candidates = computed(() => (overview.value?.plugins || []).filter((p) => p.state === 'available').slice(0, 4));
const allCandidatesSelected = computed(() => candidates.value.length > 0 && selectedPlugins.value.length === candidates.value.length);
const installedCount = computed(() => results.value.filter((r) => r.ok).length);
const failedItems = computed(() => results.value.filter((r) => !r.ok));
const allSucceeded = computed(() => results.value.length > 0 && failedItems.value.length === 0);
const needsHostFirst = computed(() => selectedPlugins.value.length > 0 && detectedHosts.value.length === 0);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    overview.value = await dashboardApi.overview();
    if (!targetHost.value || !detectedHosts.value.some((h) => h.id === targetHost.value)) {
      targetHost.value = detectedHosts.value[0]?.id || '';
    }
  } catch (err) {
    overview.value = null;
    loadError.value = err instanceof Error ? err.message : '请确认本地服务已启动';
    toast.error('宿主检测失败', loadError.value);
  } finally {
    loading.value = false;
  }
}

watch(step, async () => {
  await nextTick();
  stepHeadingRef.value?.focus();
});

watch(() => props.modelValue, (open) => {
  if (open) {
    step.value = 1;
    selectedPlugins.value = [];
    results.value = [];
    void load();
  }
});

function togglePlugin(id: string) {
  selectedPlugins.value = selectedPlugins.value.includes(id)
    ? selectedPlugins.value.filter((item) => item !== id)
    : [...selectedPlugins.value, id];
}

function toggleAllCandidates() {
  selectedPlugins.value = allCandidatesSelected.value ? [] : candidates.value.map((p) => p.id);
}

function finish() {
  setOnboarded(true);
  emit('update:modelValue', false);
  window.dispatchEvent(new CustomEvent('aimux:refresh'));
}

function onDialogToggle(open: boolean) {
  if (!open && !installing.value) finish();
}

function goConnectHosts() {
  finish();
  void router?.push('/hosts');
}

function goToHelp() {
  finish();
  void openHelp();
}

async function installIds(ids: string[]) {
  if (!ids.length || !targetHost.value) return;
  installing.value = true;
  const next = [...results.value];
  for (const id of ids) {
    const idx = next.findIndex((r) => r.id === id);
    if (idx >= 0) next.splice(idx, 1);
    try {
      const res = await tasks.run(`安装 ${id} → ${targetHost.value}`, () => dashboardApi.install(id, targetHost.value, { scope: 'user', registerPath: false }), {
        kind: 'install',
        success: (r) => (r.ok ? `已安装 ${id}` : (r.error || '安装失败')),
      });
      next.push({ id, ok: Boolean(res.ok), error: res.ok ? undefined : (res.error || '安装失败') });
    } catch (err) {
      next.push({ id, ok: false, error: err instanceof Error ? err.message : '安装失败' });
    }
  }
  results.value = next;
  installing.value = false;
}

async function installSelected() {
  if (!selectedPlugins.value.length) {
    finish();
    return;
  }
  if (!targetHost.value) return;
  await installIds(selectedPlugins.value);
  step.value = 3;
}

function retryFailed() {
  const ids = failedItems.value.map((r) => r.id);
  void installIds(ids);
}

function onBodyEnter(event: KeyboardEvent) {
  if (installing.value || event.isComposing) return;
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA' || tag === 'A' || tag === 'SELECT') return;
  if (step.value === 1 && !loading.value) step.value = 2;
  else if (step.value === 3) finish();
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    title="欢迎使用 aimux"
    width="640px"
    body-padding="0"
    :close-on-overlay="false"
    :close-on-esc="!installing"
    :busy="installing"
    @update:model-value="onDialogToggle"
  >
    <template #header>
      <div class="onb-hero">
        <div class="progress-track" aria-hidden="true">
          <span
            v-for="item in STEPS"
            :key="item.n"
            class="progress-seg"
            :class="{ active: step >= item.n }"
          />
        </div>
        <div class="hero-top">
          <div class="hero-brand">
            <div class="hero-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path d="M5 7h9a5 5 0 0 1 0 10H5" stroke="white" stroke-width="2.4" stroke-linecap="round"/>
                <path d="M5 12h11" stroke="#a5f3fc" stroke-width="2.4" stroke-linecap="round"/>
              </svg>
            </div>
            <div class="hero-copy">
              <h2>欢迎使用 aimux</h2>
              <p>统一管理 AI 编码宿主的插件、Skills、MCP 与提示词</p>
            </div>
          </div>
          <AppButton variant="ghost" size="sm" aria-label="关闭引导" :disabled="installing" @click="finish">
            <AppIcon name="x" :size="15" />
          </AppButton>
        </div>
        <ol class="stepper" aria-label="引导进度">
          <li
            v-for="item in STEPS"
            :key="item.n"
            :class="{ active: step === item.n, done: step > item.n }"
            :aria-current="step === item.n ? 'step' : undefined"
          >
            <button
              v-if="item.n === 1 && step === 2 && !installing"
              type="button"
              class="step-btn"
              @click="step = 1"
            >
              <span class="step-dot"><AppIcon name="check" :size="11" :stroke-width="2.4" /></span>
              <span class="step-name">{{ item.label }}</span>
            </button>
            <template v-else>
              <span class="step-dot">
                <AppIcon v-if="step > item.n" name="check" :size="11" :stroke-width="2.4" />
                <template v-else>{{ item.n }}</template>
              </span>
              <span class="step-name">{{ item.label }}</span>
            </template>
          </li>
        </ol>
        <span class="sr-only" aria-live="polite">当前第 {{ step }} 步，共 3 步：{{ STEPS[step - 1].label }}</span>
      </div>
    </template>

    <div class="onb-body" @keydown.enter="onBodyEnter">
      <Transition name="step" mode="out-in">
        <section v-if="step === 1" key="step-1" class="step-pane">
          <div class="step-heading">
            <h3 ref="stepHeadingRef" tabindex="-1">插件装一次，宿主里独立运行</h3>
            <p>aimux 把插件能力写入各 AI 编码宿主的原生配置；关闭管理端后，插件依然在宿主中自动触发。</p>
          </div>

          <div class="value-grid">
            <div class="value-item">
              <span class="value-icon"><AppIcon name="plug" :size="15" /></span>
              <div><strong>原生配置接入</strong><small>Hook / 技能 / MCP 直写宿主</small></div>
            </div>
            <div class="value-item">
              <span class="value-icon"><AppIcon name="zap" :size="15" /></span>
              <div><strong>关闭面板仍生效</strong><small>宿主每次触发独立执行</small></div>
            </div>
            <div class="value-item">
              <span class="value-icon"><AppIcon name="shield" :size="15" /></span>
              <div><strong>安全可逆</strong><small>写前自动备份，精确回退</small></div>
            </div>
          </div>

          <div class="host-panel">
            <div class="panel-head">
              <span>本机宿主检测</span>
              <span v-if="loading" class="panel-status">正在扫描…</span>
              <span v-else-if="overview" class="panel-status" :class="{ ok: detectedHosts.length > 0 }">
                {{ detectedHosts.length ? `已检测到 ${detectedHosts.length} 个宿主` : '未检测到宿主' }}
              </span>
            </div>
            <AppSkeleton v-if="loading" variant="rows" :count="2" />
            <div v-else-if="loadError" class="load-error" role="alert">
              <AppIcon name="alert" :size="18" />
              <div>
                <strong>无法完成宿主检测</strong>
                <p>{{ loadError }}</p>
                <AppButton size="sm" @click="load"><AppIcon name="refresh" :size="12" />重新检测</AppButton>
              </div>
            </div>
            <div v-else-if="detectedHosts.length" class="host-grid">
              <div v-for="host in detectedHosts" :key="host.id" class="host-card">
                <span class="host-dot" :class="{ running: host.running }" />
                <div class="host-info">
                  <strong>{{ host.label }}</strong>
                  <small>{{ LEVEL_SHORT[host.level] || `接入方式 L${host.level}` }}</small>
                </div>
                <AppIcon name="check-circle" :size="15" class="host-check" />
              </div>
            </div>
            <div v-else-if="overview" class="no-host" role="status">
              <AppIcon name="hosts" :size="18" />
              <div>
                <strong>暂未检测到已安装的 AI 编码宿主</strong>
                <p>仍可进入控制台浏览插件库；安装宿主后回到「宿主接入」即可一键接入。</p>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="step === 2" key="step-2" class="step-pane">
          <div class="step-heading">
            <div class="heading-row">
              <h3 ref="stepHeadingRef" tabindex="-1">挑选要接入的插件</h3>
              <button
                v-if="candidates.length"
                type="button"
                class="select-all"
                :disabled="installing"
                @click="toggleAllCandidates"
              >{{ allCandidatesSelected ? '清空' : '全选' }}（{{ selectedPlugins.length }}/{{ candidates.length }}）</button>
            </div>
            <p>内置推荐插件可多选，也可以跳过，稍后在「插件市场」随时安装。</p>
          </div>

          <div class="pick-list">
            <label
              v-for="plugin in candidates"
              :key="plugin.id"
              class="pick-row"
              :class="{ selected: selectedPlugins.includes(plugin.id) }"
            >
              <input
                class="sr-only"
                type="checkbox"
                :checked="selectedPlugins.includes(plugin.id)"
                :disabled="installing"
                @change="togglePlugin(plugin.id)"
              />
              <span class="check-box" aria-hidden="true">
                <AppIcon v-if="selectedPlugins.includes(plugin.id)" name="check" :size="11" :stroke-width="2.6" />
              </span>
              <span class="pick-copy">
                <span class="pick-title">
                  <strong>{{ plugin.name }}</strong>
                  <code v-if="plugin.source !== 'builtin'" class="mono">v{{ plugin.version }}</code>
                </span>
                <small>{{ plugin.description || plugin.id }}</small>
              </span>
            </label>
            <div v-if="!candidates.length" class="empty-plugins">
              <AppIcon name="check-circle" :size="16" />
              <span>内置插件均已安装，可直接进入控制台。</span>
            </div>
          </div>

          <div v-if="selectedPlugins.length && detectedHosts.length" class="host-pick">
            <span class="host-pick-label">安装到：</span>
            <div class="host-pills" role="group" aria-label="目标宿主">
              <button
                v-for="host in detectedHosts"
                :key="host.id"
                type="button"
                class="host-pill"
                :class="{ active: targetHost === host.id }"
                :aria-pressed="targetHost === host.id"
                :disabled="installing"
                @click="targetHost = host.id"
              >
                <AppIcon v-if="targetHost === host.id" name="check" :size="11" :stroke-width="2.4" />
                {{ host.label }}
              </button>
            </div>
          </div>
          <div v-if="selectedPlugins.length && targetHost" class="install-summary">
            <AppIcon name="shield" :size="14" />
            <span>将写入 <strong>{{ detectedHosts.find((h) => h.id === targetHost)?.label || targetHost }}</strong> 的用户级配置（写入前自动备份，不修改系统 PATH，可在「已安装」中随时卸载回退）。</span>
          </div>
          <p v-if="needsHostFirst" class="host-warning" role="alert">
            <AppIcon name="alert" :size="14" />
            当前未检测到宿主，所选插件不会丢失——可前往「宿主接入」完成检测后再安装。
          </p>
        </section>

        <section v-else key="step-3" class="step-pane">
          <div class="done-hero">
            <div class="done-icon" :class="{ warn: !allSucceeded }">
              <AppIcon :name="allSucceeded ? 'check' : 'alert'" :size="22" :stroke-width="2.2" />
            </div>
            <p v-if="allSucceeded">
              已为 <strong class="num">{{ installedCount }}</strong> 个插件写入宿主配置（用户级，未修改系统 PATH）。现在可以关闭管理端，直接在 AI 编码工具中使用。
            </p>
            <p v-else>
              成功 <strong class="num">{{ installedCount }}</strong> 个，失败 <strong class="num">{{ failedItems.length }}</strong> 个。已成功的插件不受影响，可重试失败项或稍后在「已安装」中处理。
            </p>
          </div>

          <ul v-if="failedItems.length" class="fail-list">
            <li v-for="item in failedItems" :key="item.id">
              <strong class="mono">{{ item.id }}</strong>
              <span>{{ item.error }}</span>
            </li>
          </ul>

          <div class="shortcut-block">
            <div class="shortcut-title">常用快捷键</div>
            <div class="shortcut-grid">
              <div class="shortcut-card">
                <div class="keys"><kbd>Ctrl</kbd><i>+</i><kbd>K</kbd></div>
                <strong>命令面板</strong>
                <small>搜索页面、插件与操作</small>
              </div>
              <div class="shortcut-card">
                <div class="keys"><kbd>Alt</kbd><i>+</i><kbd>Space</kbd></div>
                <strong>快速唤起</strong>
                <small>粘贴仓库链接即添加</small>
              </div>
              <div class="shortcut-card">
                <div class="keys"><kbd>G</kbd><i>+</i><kbd>L</kbd></div>
                <strong>运行日志</strong>
                <small>查看插件触发与诊断</small>
              </div>
            </div>
          </div>

          <div class="help-link">
            <span>想深入了解宿主接入级别与完整命令？</span>
            <button type="button" @click="goToHelp">
              <AppIcon name="book" :size="13" />打开帮助手册<AppIcon name="arrowRight" :size="12" />
            </button>
          </div>
        </section>
      </Transition>
    </div>

    <template #footer>
      <div class="onb-footer">
        <div class="foot-left">
          <AppButton v-if="step === 1" variant="ghost" :disabled="installing" @click="finish">跳过引导</AppButton>
          <template v-else-if="step === 2">
            <AppButton variant="ghost" :disabled="installing" @click="step = 1">
              <AppIcon name="arrowLeft" :size="13" />上一步
            </AppButton>
            <AppButton variant="ghost" :disabled="installing" @click="finish">稍后再说</AppButton>
          </template>
        </div>
        <div class="foot-right">
          <span v-if="!installing && ((step === 1 && !loading) || step === 3)" class="enter-hint">
            <kbd>Enter</kbd> {{ step === 3 ? '完成' : '继续' }}
          </span>
          <AppButton v-if="step === 1" variant="primary" :disabled="loading" @click="step = 2">
            下一步<AppIcon name="arrowRight" :size="13" />
          </AppButton>
          <template v-else-if="step === 2">
            <AppButton v-if="needsHostFirst" variant="primary" @click="goConnectHosts">
              前往宿主接入<AppIcon name="arrowRight" :size="13" />
            </AppButton>
            <AppButton v-else variant="primary" :loading="installing" :disabled="Boolean(selectedPlugins.length && !targetHost)" @click="installSelected">
              {{ installing ? '正在安装…' : selectedPlugins.length ? `安装 ${selectedPlugins.length} 个插件` : '直接进入控制台' }}
              <AppIcon v-if="!installing" name="arrowRight" :size="13" />
            </AppButton>
          </template>
          <template v-else>
            <AppButton v-if="failedItems.length" :loading="installing" @click="retryFailed">重试失败项</AppButton>
            <AppButton variant="primary" :disabled="installing" @click="finish">
              开始使用<AppIcon name="arrowRight" :size="13" />
            </AppButton>
          </template>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.onb-hero {
  position: relative;
  overflow: hidden;
  padding: 0 22px 14px;
  border-bottom: 1px solid var(--border-default);
  background:
    radial-gradient(420px 140px at 12% 0%, color-mix(in srgb, var(--accent) 13%, transparent), transparent 70%),
    radial-gradient(320px 120px at 88% 10%, color-mix(in srgb, #06b6d4 9%, transparent), transparent 70%),
    var(--bg-surface);
}
.progress-track {
  display: flex;
  gap: 4px;
  margin: 0 -22px 16px;
}
.progress-seg {
  flex: 1;
  height: 3px;
  background: var(--border-default);
  transition: background-color 220ms var(--ease-out);
}
.progress-seg.active { background: linear-gradient(90deg, var(--accent-solid), var(--accent)); }

.hero-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.hero-brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.hero-mark {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  border-radius: 10px;
  background: var(--brand-gradient);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 24%), 0 6px 16px rgb(79 70 229 / 26%);
}
.hero-copy h2 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: -0.015em; line-height: 1.35; }
.hero-copy p { margin: 2px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.45; }

.stepper {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}
.stepper li {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  border-radius: var(--radius-sm);
}
.stepper li:not(:last-child)::after {
  content: '';
  display: block;
  width: 22px;
  height: 1px;
  margin: 0 4px;
  background: var(--border-strong);
}
.stepper li.clickable { cursor: pointer; }
.step-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 2px 6px;
  margin: -2px -6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.step-btn:hover { background: var(--accent-soft); }
.step-heading h3:focus { outline: none; }
.step-dot {
  display: grid;
  place-items: center;
  width: 19px;
  height: 19px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--bg-surface);
  font-size: 10.5px;
  font-weight: 600;
  transition: all 180ms var(--ease-out);
}
.stepper li.active { color: var(--text-primary); font-weight: 600; }
.stepper li.active .step-dot {
  border-color: var(--accent-solid);
  background: var(--accent-solid);
  color: #fff;
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.stepper li.done { color: var(--accent); }
.stepper li.done .step-dot { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }

.onb-body {
  min-height: 318px;
  max-height: min(56dvh, 460px);
  overflow-y: auto;
  padding: 20px 22px 22px;
  overscroll-behavior: contain;
}
.step-pane { display: grid; gap: 14px; }
.step-heading h3 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.01em; }
.step-heading > p { margin: 5px 0 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.65; }
.heading-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.select-all {
  padding: 2px 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--accent);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}
.select-all:hover:not(:disabled) { background: var(--accent-soft); }
.select-all:disabled { opacity: 0.5; cursor: not-allowed; }

.value-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.value-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-subtle) 55%, transparent);
}
.value-icon {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  border-radius: var(--radius-sm);
  background: var(--accent-soft);
  color: var(--accent);
}
.value-item strong { display: block; font-size: 11.5px; font-weight: 600; line-height: 1.4; }
.value-item small { display: block; margin-top: 2px; color: var(--text-muted); font-size: 10.5px; line-height: 1.4; }

.host-panel {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}
.panel-status { color: var(--text-muted); font-size: 11.5px; font-weight: 500; }
.panel-status.ok { color: var(--success); }
.host-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 132px;
  overflow-y: auto;
}
.host-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
}
.host-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--text-muted);
}
.host-dot.running { background: var(--success-dot); box-shadow: 0 0 0 3px color-mix(in srgb, var(--success-dot) 16%, transparent); }
.host-info { display: grid; gap: 1px; min-width: 0; flex: 1; }
.host-info strong { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.host-info small { color: var(--text-muted); font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.host-check { color: var(--success); }

.no-host {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-muted);
}
.no-host svg { margin-top: 1px; }
.no-host strong { display: block; color: var(--text-primary); font-size: 12px; }
.no-host p { margin: 3px 0 0; color: var(--text-secondary); font-size: 11.5px; line-height: 1.5; }

.pick-list { display: grid; gap: 8px; }
.pick-row {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  cursor: pointer;
  transition: border-color var(--dur-fast) ease, background-color var(--dur-fast) ease, box-shadow var(--dur-fast) ease;
}
.pick-row:hover { border-color: var(--border-strong); background: color-mix(in srgb, var(--bg-hover) 50%, var(--bg-surface)); }
.pick-row:focus-within { border-color: var(--accent); box-shadow: var(--ring); }
.pick-row.selected { border-color: var(--accent); background: var(--accent-soft); }
.check-box {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  margin-top: 2px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--bg-surface);
  color: #fff;
  transition: all var(--dur-fast) ease;
}
.pick-row.selected .check-box { border-color: var(--accent-solid); background: var(--accent-solid); }
.pick-copy { display: grid; gap: 3px; min-width: 0; }
.pick-title { display: flex; align-items: baseline; gap: 7px; }
.pick-title strong { font-size: 12.5px; font-weight: 600; }
.pick-title code { color: var(--text-muted); font-size: 10.5px; }
.pick-copy small {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11.5px;
  line-height: 1.5;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.empty-plugins {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--success-soft);
  color: var(--success);
  font-size: 12px;
}

.host-pick {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}
.host-pick-label { color: var(--text-secondary); font-size: 12px; font-weight: 500; }
.host-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.host-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
  transition: all var(--dur-fast) ease;
}
.host-pill:hover:not(:disabled) { border-color: var(--border-strong); color: var(--text-primary); }
.host-pill.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.host-pill:disabled { opacity: 0.5; cursor: not-allowed; }

.host-warning {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--warning) 24%, transparent);
  border-radius: var(--radius-sm);
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 12px;
  line-height: 1.5;
}
.host-warning svg { margin-top: 1px; flex-shrink: 0; }
.load-error {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 24%, transparent);
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  color: var(--danger);
}
.load-error strong { display: block; font-size: 12px; }
.load-error p { margin: 3px 0 8px; color: var(--text-secondary); font-size: 11.5px; }
.install-summary {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 11px;
  border-radius: var(--radius-sm);
  background: var(--info-soft);
  color: var(--info);
  font-size: 11.5px;
  line-height: 1.5;
}
.install-summary svg { margin-top: 1px; flex-shrink: 0; }
.install-summary strong { color: var(--text-primary); }

.done-hero { display: grid; justify-items: center; gap: 8px; padding: 2px 0 4px; text-align: center; }
.done-hero .step-heading { display: grid; justify-items: center; }
.done-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 2px;
  border-radius: 50%;
  background: var(--success-soft);
  color: var(--success);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--success) 7%, transparent);
}
.done-icon.warn { background: var(--warning-soft); color: var(--warning); box-shadow: 0 0 0 6px color-mix(in srgb, var(--warning) 7%, transparent); }
.done-hero h3 { margin: 4px 0 0; font-size: 15.5px; font-weight: 650; }
.done-hero p { max-width: 480px; margin: 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.65; }

.fail-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.fail-list li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--danger) 18%, transparent); border-radius: var(--radius-sm); background: var(--danger-soft); font-size: 12px; }
.fail-list li strong { color: var(--danger); }
.fail-list li span { color: var(--text-secondary); font-size: 11.5px; }

.shortcut-block {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}
.shortcut-title { color: var(--text-muted); font-size: 11px; font-weight: 600; letter-spacing: 0.03em; }
.shortcut-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.shortcut-card {
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
}
.keys { display: flex; align-items: center; gap: 3px; margin-bottom: 2px; }
.keys i { color: var(--text-muted); font-size: 10px; font-style: normal; }
kbd {
  display: inline-block;
  padding: 1px 5px;
  border: 1px solid var(--border-default);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.45;
}
.shortcut-card strong { font-size: 11.5px; font-weight: 600; }
.shortcut-card small { color: var(--text-muted); font-size: 10.5px; line-height: 1.4; }

.help-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 12px;
}
.help-link button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.help-link button:hover { color: var(--accent-hover); text-decoration: underline; }

.onb-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}
.foot-left, .foot-right { display: flex; align-items: center; gap: 8px; }
.enter-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 2px;
  color: var(--text-muted);
  font-size: 11px;
}

.step-enter-active, .step-leave-active { transition: opacity 140ms var(--ease-out), transform 140ms var(--ease-out); }
.step-enter-from { opacity: 0; transform: translateX(6px); }
.step-leave-to { opacity: 0; transform: translateX(-6px); }

@media (max-width: 640px) {
  .onb-hero { padding: 0 16px 12px; }
  .progress-track { margin: 0 -16px 14px; }
  .onb-body { padding: 16px; min-height: 0; max-height: none; }
  .value-grid, .shortcut-grid { grid-template-columns: 1fr; }
  .host-grid { grid-template-columns: 1fr; }
  .enter-hint { display: none; }
  .onb-footer { flex-wrap: wrap; }
}
</style>
