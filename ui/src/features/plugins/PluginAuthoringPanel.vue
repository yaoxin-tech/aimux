<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { PluginCatalogResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { useHostLabels } from '@/composables/useHostLabels';
import { useToast } from '@/composables/useToast';
import { useTasks } from '@/stores/tasks';
import { HOOK_EVENTS } from './shared';

const props = withDefaults(defineProps<{ catalog: PluginCatalogResponse | null; existingIds?: string[] }>(), {
  existingIds: () => [],
});
const emit = defineEmits<{ refresh: []; install: [pluginId: string] }>();

const busy = ref('');
const error = ref('');
const lastCreated = ref<{ id: string; label: string } | null>(null);
const tagInput = ref('');
const zipInput = ref<HTMLInputElement | null>(null);
const dirInput = ref<HTMLInputElement | null>(null);
const toast = useToast();
const tasks = useTasks();
const { hostLabel } = useHostLabels();
const BUNDLE_HOSTS = ['claude-code', 'zcode', 'cursor', 'trae'];
const HOOK_HOSTS = ['claude-code', 'cursor', 'atlasbuddy'];

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KEBAB_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

function validateId(raw: string, otherId?: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (!ID_PATTERN.test(value)) return '需以小写字母或数字开头，仅含小写字母、数字与连字符（1–64 位）';
  if (value.endsWith('-') || value.includes('--')) return '连字符不能结尾或连续使用';
  if (otherId && value === otherId.trim()) return '与另一个表单的插件 ID 重复';
  if (props.existingIds.includes(value)) return `插件 ${value} 已存在（内置或已导入），请更换 ID`;
  return '';
}

function validateTimeout(raw: string): string {
  const value = raw.trim();
  if (!value) return '请填写超时秒数';
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 120) return '超时需为 1–120 的整数秒';
  return '';
}

const PLUGIN_DEFAULTS = {
  id: '',
  name: '',
  description: '',
  template: 'blank',
  hookEvent: 'PostToolUse',
  hookMatcher: 'Bash',
  hookTimeout: '15',
  hookCursor: false,
  hookRecord: true,
  cmdName: 'hello',
  cmdGreeting: 'hello',
};

interface BundleHookRow {
  host: string;
  event: string;
  matcher: string;
  command: string;
  timeout: string;
}

const BUNDLE_DEFAULTS = {
  id: '',
  name: '',
  description: '',
  version: '0.1.0',
  instructions: '',
  tags: '',
  skills: [] as string[],
  prompts: [] as string[],
  skillHosts: [] as string[],
  hooks: [] as BundleHookRow[],
};

const draftState = reactive({
  plugin: { ...PLUGIN_DEFAULTS },
  bundle: { ...BUNDLE_DEFAULTS, skills: [] as string[], prompts: [] as string[], skillHosts: [] as string[], hooks: [] as BundleHookRow[] },
  importPath: '',
});
const { draftRestored, clearDraft } = useFormDraft('plugin-authoring', draftState, {
  plugin: PLUGIN_DEFAULTS,
  bundle: BUNDLE_DEFAULTS,
  importPath: '',
});

const pluginForm = draftState.plugin;
const bundleForm = draftState.bundle;
const importPath = computed({
  get: () => draftState.importPath,
  set: (value: string) => { draftState.importPath = value; },
});
const pluginPreview = ref<{ pluginJson: string; mainJs: string } | null>(null);
const bundlePreview = ref('');
let pluginTimer: ReturnType<typeof setTimeout> | undefined;
let bundleTimer: ReturnType<typeof setTimeout> | undefined;
let pluginSeq = 0;
let bundleSeq = 0;

const bundleSkills = computed(() => props.catalog?.skills || []);
const bundlePrompts = computed(() => props.catalog?.prompts || []);

const pluginIdError = computed(() => validateId(pluginForm.id, bundleForm.id));
const bundleIdError = computed(() => validateId(bundleForm.id, pluginForm.id));
const cmdNameError = computed(() => {
  if (pluginForm.template !== 'command') return '';
  const value = pluginForm.cmdName.trim();
  if (!value) return '请填写命令名';
  return KEBAB_PATTERN.test(value) && !value.endsWith('-') && !value.includes('--') ? '' : '命令名需为 kebab-case（小写字母/数字开头，可含连字符）';
});
const hookTimeoutError = computed(() => (pluginForm.template === 'hook' ? validateTimeout(pluginForm.hookTimeout) : ''));
const bundleHookError = computed(() => {
  for (const hook of bundleForm.hooks) {
    if (!hook.event.trim() && !hook.command.trim()) continue;
    if (!hook.event.trim() || !hook.command.trim()) return '声明式 Hook 需同时填写事件与 shell 命令';
    const err = validateTimeout(hook.timeout);
    if (err) return err;
  }
  return '';
});
const bundleVersionError = computed(() => {
  const value = bundleForm.version.trim();
  return /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(value) ? '' : '版本号需符合语义化版本（如 0.1.0）';
});
const canCreatePlugin = computed(() => Boolean(pluginForm.id.trim()) && !pluginIdError.value && !cmdNameError.value && !hookTimeoutError.value && !busy.value);
const canCreateBundle = computed(() => Boolean(
  bundleForm.id.trim()
  && !bundleIdError.value
  && !bundleVersionError.value
  && !bundleHookError.value
  && (bundleForm.skills.length || bundleForm.prompts.length || bundleForm.hooks.length || bundleForm.instructions.trim())
  && !busy.value,
));

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取失败：${file.name}`));
    reader.onload = () => {
      const text = String(reader.result || '');
      resolve(text.slice(text.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

function notifyCreated(id: string, label: string, message: string) {
  lastCreated.value = { id, label };
  toast.success(message, '尚未安装到任何宿主，可立即安装。', {
    action: { label: '立即安装', run: () => emit('install', id) },
  });
}

async function run(
  key: string,
  label: string,
  action: () => Promise<Record<string, unknown>>,
  message: (r: Record<string, unknown>) => string,
  after?: (r: Record<string, unknown>) => void,
) {
  busy.value = key;
  error.value = '';
  lastCreated.value = null;
  try {
    const result = await tasks.run(label, action, { kind: 'authoring', success: (r) => message(r) });
    after?.(result);
    if (!lastCreated.value) toast.success(message(result));
    emit('refresh');
    return result;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '操作失败';
  } finally {
    busy.value = '';
  }
}

function importedIds(result: Record<string, unknown>): string[] {
  const raw = result.imported;
  if (Array.isArray(raw) && raw.length) {
    return raw.map((item) => (typeof item === 'string' ? item : String((item as { id?: unknown })?.id || ''))).filter(Boolean);
  }
  return typeof result.id === 'string' && result.id ? [result.id] : [];
}

function importLocalPath() {
  const path = importPath.value.trim();
  if (!path) return;
  return run('import-path', `导入插件目录 ${path}`, () => dashboardApi.pluginImport(path), (r) => {
    const ids = importedIds(r);
    return `导入完成：${ids.join('、') || path}`;
  }, (r) => {
    importPath.value = '';
    const ids = importedIds(r);
    if (ids.length === 1) notifyCreated(ids[0], '插件', `导入完成：${ids[0]}`);
    else if (ids.length > 1) toast.success(`已导入 ${ids.length} 个插件`, ids.join('、'));
  });
}

async function onZipPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await run('import-zip', `导入 ZIP ${file.name}`, async () => dashboardApi.pluginImportZip(await fileToBase64(file)), (r) => {
    const ids = importedIds(r);
    return ids.length ? `已从 ${file.name} 导入：${ids.join('、')}` : `已从 ${file.name} 导入插件`;
  }, (r) => {
    const ids = importedIds(r);
    if (ids.length === 1) notifyCreated(ids[0], '插件', `已从 ${file.name} 导入：${ids[0]}`);
  });
  input.value = '';
}

async function onDirPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (!files.length) return;
  await run('import-files', `导入文件夹（${files.length} 个文件）`, async () => {
    const payload = await Promise.all(files.map(async (file) => ({
      path: file.webkitRelativePath || file.name,
      b64: await fileToBase64(file),
    })));
    return dashboardApi.pluginImportFiles(payload);
  }, (r) => {
    const ids = importedIds(r);
    return ids.length ? `已从目录导入：${ids.join('、')}` : `已从目录导入 ${files.length} 个文件`;
  }, (r) => {
    const ids = importedIds(r);
    if (ids.length === 1) notifyCreated(ids[0], '插件', `已从目录导入：${ids[0]}`);
  });
  input.value = '';
}

function pluginPayload() {
  return {
    id: pluginForm.id.trim(),
    name: pluginForm.name.trim(),
    description: pluginForm.description.trim(),
    template: pluginForm.template,
    hookEvent: pluginForm.hookEvent,
    hookMatcher: pluginForm.hookMatcher,
    hookTimeout: pluginForm.hookTimeout,
    hookCursor: pluginForm.hookCursor,
    hookRecord: pluginForm.hookRecord,
    cmdName: pluginForm.cmdName.trim(),
    cmdGreeting: pluginForm.cmdGreeting,
  };
}

async function previewPlugin() {
  const seq = ++pluginSeq;
  if (!pluginForm.id.trim()) { pluginPreview.value = null; return; }
  try {
    const result = await dashboardApi.createAction('plugin-preview', pluginPayload());
    if (seq !== pluginSeq) return;
    if (result.ok === false) throw new Error(String(result.error || '无法生成预览'));
    pluginPreview.value = { pluginJson: String(result.pluginJson || ''), mainJs: String(result.mainJs || '') };
  } catch (err) {
    if (seq !== pluginSeq) return;
    pluginPreview.value = { pluginJson: `⚠ ${err instanceof Error ? err.message : '预览生成失败'}`, mainJs: '—' };
  }
}

function createPlugin() {
  if (!canCreatePlugin.value) return;
  const id = pluginForm.id.trim();
  return run('create-plugin', `创建代码插件 ${id}`, () => dashboardApi.createAction('plugin', pluginPayload()), () => `代码插件 ${id} 已创建`, () => {
    pluginForm.id = '';
    pluginForm.name = '';
    pluginPreview.value = null;
    notifyCreated(id, '代码插件', `代码插件 ${id} 已创建（未安装到宿主）`);
  });
}

function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const tag = part.trim();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

const bundleTags = computed(() => parseTags(bundleForm.tags));

function commitTags(raw: string) {
  const merged = parseTags(`${bundleForm.tags},${raw}`);
  bundleForm.tags = merged.join(', ');
  tagInput.value = '';
}

function onTagKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',' || event.key === '，' || (event.key === ' ' && tagInput.value.trim())) {
    if (tagInput.value.trim() || event.key === 'Enter') {
      event.preventDefault();
      commitTags(tagInput.value);
    }
  } else if (event.key === 'Backspace' && !tagInput.value && bundleTags.value.length) {
    removeTag(bundleTags.value.length - 1);
  }
}

function removeTag(index: number) {
  const next = bundleTags.value.filter((_, i) => i !== index);
  bundleForm.tags = next.join(', ');
}

function bundlePayload() {
  return {
    id: bundleForm.id.trim(),
    name: bundleForm.name.trim(),
    description: bundleForm.description.trim(),
    version: bundleForm.version.trim(),
    instructions: bundleForm.instructions.trim(),
    tags: parseTags(`${bundleForm.tags},${tagInput.value}`),
    skills: bundleForm.skills,
    prompts: bundleForm.prompts,
    skillHosts: bundleForm.skillHosts,
    hooks: bundleForm.hooks
      .filter((h) => h.event.trim() || h.command.trim())
      .map((h) => ({
        host: h.host,
        event: h.event.trim(),
        command: h.command.trim(),
        matcher: h.matcher.trim(),
        timeout: h.timeout.trim(),
      })),
  };
}

async function previewBundle() {
  const seq = ++bundleSeq;
  if (!bundleForm.id.trim()) { bundlePreview.value = ''; return; }
  try {
    const result = await dashboardApi.createAction('bundle-preview', bundlePayload());
    if (seq !== bundleSeq) return;
    if (result.ok === false) throw new Error(String(result.error || '无法生成预览'));
    bundlePreview.value = String(result.pluginJson || '');
  } catch (err) {
    if (seq !== bundleSeq) return;
    bundlePreview.value = `⚠ ${err instanceof Error ? err.message : '打包预览失败'}`;
  }
}

function createBundle() {
  if (!canCreateBundle.value) return;
  const id = bundleForm.id.trim();
  return run('create-bundle', `打包声明式插件 ${id}`, () => dashboardApi.createAction('bundle', bundlePayload()), () => `声明式插件 ${id} 已打包`, () => {
    bundleForm.id = '';
    bundleForm.name = '';
    bundleForm.skills = [];
    bundleForm.prompts = [];
    bundleForm.hooks = [];
    bundlePreview.value = '';
    notifyCreated(id, '声明式插件', `声明式插件 ${id} 已打包（未安装到宿主）`);
  });
}

function addBundleHook() {
  bundleForm.hooks.push({ host: 'claude-code', event: 'UserPromptSubmit', matcher: '', command: '', timeout: '15' });
}

function removeBundleHook(index: number) {
  bundleForm.hooks.splice(index, 1);
}

function togglePick(list: string[], name: string) {
  const idx = list.indexOf(name);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(name);
}

watch(() => [pluginForm.id, pluginForm.name, pluginForm.description, pluginForm.template, pluginForm.hookEvent, pluginForm.hookMatcher, pluginForm.hookTimeout, pluginForm.hookCursor, pluginForm.hookRecord, pluginForm.cmdName, pluginForm.cmdGreeting], () => {
  clearTimeout(pluginTimer);
  pluginTimer = setTimeout(() => { void previewPlugin(); }, 200);
});
watch(() => [bundleForm.id, bundleForm.name, bundleForm.version, bundleForm.instructions, bundleForm.tags, bundleForm.skills.length, bundleForm.prompts.length, bundleForm.skillHosts.length, JSON.stringify(bundleForm.hooks)], () => {
  clearTimeout(bundleTimer);
  bundleTimer = setTimeout(() => { void previewBundle(); }, 200);
});
</script>

<template>
  <section class="authoring-panel">
    <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error" />
    <p v-if="draftRestored" class="draft-hint">
      <AppIcon name="clock" :size="12" />已自动恢复上次未提交的表单草稿
      <button type="button" @click="clearDraft">不再提示</button>
    </p>

    <AppAlert
      v-if="lastCreated"
      class="created-banner"
      tone="success"
      :title="`${lastCreated.label}「${lastCreated.id}」已就绪`"
      description="当前仅写入本地插件库，尚未安装到任何宿主。你可以立即选择宿主并预览改动后安装。"
    >
      <div class="created-actions">
        <AppButton variant="primary" size="sm" @click="emit('install', lastCreated!.id)">
          <AppIcon name="download" :size="13" />立即安装
        </AppButton>
        <AppButton size="sm" variant="ghost" @click="lastCreated = null">稍后安装</AppButton>
      </div>
    </AppAlert>

    <section class="card block">
      <h2>导入现成插件</h2>
      <p class="block-desc">导入只把插件放进本地注册表（内置 + 用户目录），不会自动安装到任何宿主。</p>
      <div class="import-grid">
        <div class="import-path">
          <input v-model="importPath" class="mono" placeholder="插件目录或包含多个插件的父目录路径" @keyup.enter="importLocalPath" />
          <AppButton size="sm" :loading="busy === 'import-path'" :disabled="!importPath.trim() || Boolean(busy)" @click="importLocalPath">从路径导入</AppButton>
        </div>
        <div class="import-btns">
          <AppButton size="sm" :loading="busy === 'import-zip'" :disabled="Boolean(busy)" @click="zipInput?.click()">上传 ZIP 包…</AppButton>
          <AppButton size="sm" :loading="busy === 'import-files'" :disabled="Boolean(busy)" @click="dirInput?.click()">上传插件文件夹…</AppButton>
          <input ref="zipInput" type="file" accept=".zip,application/zip" hidden @change="onZipPicked" />
          <input ref="dirInput" type="file" webkitdirectory multiple hidden @change="onDirPicked" />
        </div>
      </div>
    </section>

    <section class="card block">
      <h2>新建代码插件</h2>
      <p class="block-desc">生成 plugin.json + main.js 骨架（含中文指引注释），创建后可在插件库中继续编辑源码或表单。</p>
      <div class="split">
        <div class="form-col">
          <div class="form-grid">
            <label>
              插件 ID（kebab-case）
              <input v-model="pluginForm.id" class="mono" :aria-invalid="Boolean(pluginIdError)" placeholder="如 my-guard" />
              <span v-if="pluginIdError" class="field-error">{{ pluginIdError }}</span>
            </label>
            <label>显示名称<input v-model="pluginForm.name" placeholder="默认同 ID" /></label>
            <label class="wide">描述<input v-model="pluginForm.description" placeholder="一句话说明插件做什么" /></label>
            <label>模板
              <select v-model="pluginForm.template" class="select">
                <option value="blank">最小骨架</option>
                <option value="hook">宿主 Hook 插件</option>
                <option value="command">自定义命令</option>
                <option value="page">带数据页插件</option>
              </select>
            </label>
            <template v-if="pluginForm.template === 'hook'">
              <label>Hook 事件（可选常用或自定义）
                <input v-model="pluginForm.hookEvent" class="mono" list="code-hook-events" placeholder="如 PostToolUse" />
                <datalist id="code-hook-events">
                  <option v-for="ev in HOOK_EVENTS" :key="ev" :value="ev" />
                </datalist>
              </label>
              <label>工具匹配（matcher）<input v-model="pluginForm.hookMatcher" class="mono" placeholder="Bash / Write|Edit / 空=全部" /></label>
              <label>
                超时（秒，1–120）
                <input v-model="pluginForm.hookTimeout" type="number" min="1" max="120" :aria-invalid="Boolean(hookTimeoutError)" />
                <span v-if="hookTimeoutError" class="field-error">{{ hookTimeoutError }}</span>
              </label>
              <div class="check-col">
                <label class="check-row"><input v-model="pluginForm.hookCursor" type="checkbox" /> 同时注册 Cursor hook</label>
                <label class="check-row"><input v-model="pluginForm.hookRecord" type="checkbox" /> 记录触发日志</label>
              </div>
            </template>
            <template v-if="pluginForm.template === 'command'">
              <label>
                命令名（kebab-case）
                <input v-model="pluginForm.cmdName" class="mono" :aria-invalid="Boolean(cmdNameError)" placeholder="hello" />
                <span v-if="cmdNameError" class="field-error">{{ cmdNameError }}</span>
              </label>
              <label>问候语<input v-model="pluginForm.cmdGreeting" placeholder="hello" /></label>
            </template>
          </div>
          <div class="submit-row">
            <AppButton variant="primary" size="sm" :loading="busy === 'create-plugin'" :disabled="!canCreatePlugin" @click="createPlugin">创建代码插件</AppButton>
          </div>
        </div>
        <div class="preview-col">
          <details open><summary>plugin.json 预览</summary><pre class="mono">{{ pluginPreview?.pluginJson || '填写插件 ID 后自动生成…' }}</pre></details>
          <details><summary>main.js 预览</summary><pre class="mono code-pre">{{ pluginPreview?.mainJs || '—' }}</pre></details>
        </div>
      </div>
    </section>

    <section class="card block">
      <h2>零代码打包（声明式插件）</h2>
      <p class="block-desc">把共通库技能、提示词库内容打成可分发的纯 plugin.json 插件（无需写 JS），不会覆盖同名目录。</p>
      <div class="split">
        <div class="form-col">
          <div class="form-grid">
            <label>
              插件 ID
              <input v-model="bundleForm.id" class="mono" :aria-invalid="Boolean(bundleIdError)" placeholder="如 team-rules" />
              <span v-if="bundleIdError" class="field-error">{{ bundleIdError }}</span>
            </label>
            <label>显示名称<input v-model="bundleForm.name" placeholder="默认同 ID" /></label>
            <label>
              版本号
              <input v-model="bundleForm.version" class="mono" :aria-invalid="Boolean(bundleVersionError)" placeholder="0.1.0" />
              <span v-if="bundleVersionError" class="field-error">{{ bundleVersionError }}</span>
            </label>
            <div class="tag-field">
              <span>标签（逗号、空格或回车分隔）</span>
              <div class="tag-editor" :class="{ 'has-tags': bundleTags.length }">
                <span v-for="(tag, index) in bundleTags" :key="tag" class="tag-chip">
                  {{ tag }}
                  <button type="button" :aria-label="`移除标签 ${tag}`" @click="removeTag(index)">
                    <AppIcon name="x" :size="11" />
                  </button>
                </span>
                <input
                  v-model="tagInput"
                  class="tag-input"
                  placeholder="如 team, rules 或按回车添加"
                  aria-label="插件标签"
                  @keydown="onTagKeydown"
                  @blur="tagInput.trim() && commitTags(tagInput)"
                />
              </div>
            </div>
            <label class="wide">描述<input v-model="bundleForm.description" placeholder="这套规则/技能包适合什么场景" /></label>
          </div>
          <div class="pick-group">
            <span>打包技能（{{ bundleForm.skills.length }}）</span>
            <div class="pick-box">
              <label v-for="skill in bundleSkills" :key="skill.name" class="check-row">
                <input type="checkbox" :checked="bundleForm.skills.includes(skill.name)" @change="togglePick(bundleForm.skills, skill.name)" />
                {{ skill.title }} <code class="mono">{{ skill.name }}</code>
              </label>
              <span v-if="!bundleSkills.length" class="muted">技能库为空</span>
            </div>
          </div>
          <div class="pick-group">
            <span>打包提示词（{{ bundleForm.prompts.length }}）</span>
            <div class="pick-box">
              <label v-for="prompt in bundlePrompts" :key="prompt.name" class="check-row">
                <input type="checkbox" :checked="bundleForm.prompts.includes(prompt.name)" @change="togglePick(bundleForm.prompts, prompt.name)" />
                {{ prompt.name }}（{{ prompt.kind === 'rule' ? '规则' : '命令' }}）
              </label>
              <span v-if="!bundlePrompts.length" class="muted">提示词库为空</span>
            </div>
          </div>
          <div v-if="bundleForm.skills.length" class="pick-group">
            <span>技能部署目标（默认全部支持技能的宿主）</span>
            <div class="pick-inline">
              <label v-for="host in BUNDLE_HOSTS" :key="host" class="check-row">
                <input type="checkbox" :checked="bundleForm.skillHosts.includes(host)" @change="togglePick(bundleForm.skillHosts, host)" />
                {{ hostLabel(host) }}
              </label>
            </div>
          </div>
          <div class="pick-group">
            <div class="hook-head">
              <span>声明式 Hook（可选，{{ bundleForm.hooks.length }}）</span>
              <AppButton size="sm" @click="addBundleHook"><AppIcon name="plus" :size="12" />添加 Hook</AppButton>
            </div>
            <div v-if="bundleForm.hooks.length" class="hook-list">
              <div v-for="(hook, index) in bundleForm.hooks" :key="index" class="hook-row">
                <select v-model="hook.host" :aria-label="`Hook ${index + 1} 目标宿主`">
                  <option v-for="host in HOOK_HOSTS" :key="host" :value="host">{{ hostLabel(host) }}</option>
                </select>
                <input v-model="hook.event" class="mono" list="bundle-hook-events" :aria-label="`Hook ${index + 1} 事件`" placeholder="选择或输入事件，如 UserPromptSubmit" />
                <datalist id="bundle-hook-events">
                  <option v-for="ev in HOOK_EVENTS" :key="ev" :value="ev" />
                </datalist>
                <input v-model="hook.matcher" class="mono" placeholder="matcher（可空）" />
                <input v-model="hook.command" class="mono wide-cmd" placeholder="shell 命令，可用 __PLUGIN_DIR__" />
                <input v-model="hook.timeout" class="mono" type="number" min="1" placeholder="秒" />
                <AppButton size="sm" variant="ghost" @click="removeBundleHook(index)">删除</AppButton>
              </div>
            </div>
            <p v-if="bundleHookError" class="field-error">{{ bundleHookError }}</p>
          </div>
          <label class="wide-label">安装说明（可选）<textarea v-model="bundleForm.instructions" rows="3" placeholder="安装后给用户的补充说明" /></label>
          <div class="submit-row">
            <AppButton variant="primary" size="sm" :loading="busy === 'create-bundle'" :disabled="!canCreateBundle" @click="createBundle">打包声明式插件</AppButton>
          </div>
        </div>
        <div class="preview-col">
          <details open><summary>plugin.json 实时预览</summary><pre class="mono">{{ bundlePreview || '填写插件 ID 并至少选择一项内容…' }}</pre></details>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.draft-hint { display: flex; align-items: center; gap: 5px; margin: 0 0 10px; color: var(--text-muted); font-size: 11px; }
.draft-hint button { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 11px; cursor: pointer; }
.block { padding: 16px 18px; margin-bottom: 14px; }
.block h2 { margin: 0; font-size: 15px; }
.block-desc { margin: 4px 0 12px; color: var(--text-secondary); font-size: 12px; }
.import-grid { display: grid; gap: 10px; }
.import-path { display: flex; gap: 8px; }
.import-path input { flex: 1; min-width: 0; height: 34px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.import-btns { display: flex; gap: 8px; }
.split { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 16px; }
.form-col { display: grid; align-content: start; gap: 12px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.form-grid label, .wide-label { display: grid; gap: 5px; color: var(--text-secondary); font-size: 12px; }
.form-grid .wide, .wide-label { grid-column: 1 / -1; }
.form-grid input, .form-grid select, .wide-label textarea { min-width: 0; padding: 7px 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.form-grid input[aria-invalid="true"] { border-color: var(--danger); }
.form-grid .select { padding: 0 9px; }
.form-grid .field-error { line-height: 1.4; }
.created-banner { margin-bottom: 14px; }
.created-actions { display: flex; gap: 8px; margin-top: 8px; }
.tag-field { display: grid; gap: 5px; color: var(--text-secondary); font-size: 12px; }
.tag-editor { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-height: 32px; padding: 4px 7px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); }
.tag-editor:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.tag-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 4px 2px 8px; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 550; }
.tag-chip button { display: grid; place-items: center; padding: 1px; border: 0; border-radius: 3px; background: transparent; color: inherit; cursor: pointer; }
.tag-chip button:hover { background: color-mix(in srgb, var(--accent) 16%, transparent); }
.tag-input { flex: 1; min-width: 130px; height: 22px; padding: 0 2px !important; border: 0 !important; background: transparent !important; box-shadow: none !important; outline: none; font-size: 12px; }
.check-col { display: grid; align-content: end; gap: 6px; }
.check-row { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.check-row code { color: var(--text-muted); font-size: 11px; }
.pick-group { display: grid; gap: 5px; font-size: 12px; color: var(--text-secondary); }
.pick-box { display: grid; gap: 6px; max-height: 150px; overflow: auto; padding: 8px 10px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.pick-inline { display: flex; flex-wrap: wrap; gap: 14px; }
.hook-head { display: flex; align-items: center; justify-content: space-between; }
.hook-list { display: grid; gap: 6px; }
.hook-row { display: flex; flex-wrap: wrap; gap: 6px; }
.hook-row select, .hook-row input { min-width: 0; height: 32px; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.hook-row input { width: 150px; }
.hook-row .wide-cmd { flex: 1; min-width: 180px; width: auto; }
.submit-row { display: flex; justify-content: flex-end; }
.preview-col { display: grid; align-content: start; gap: 8px; }
.preview-col details { border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.preview-col summary { padding: 8px 10px; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.preview-col pre { max-height: 260px; overflow: auto; margin: 0; padding: 10px; border-top: 1px solid var(--border-default); font-size: 11px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.preview-col .code-pre { max-height: 420px; }
.muted { color: var(--text-muted); }
@media (max-width: 900px) { .split { grid-template-columns: 1fr; } .import-path { flex-direction: column; } }
</style>
