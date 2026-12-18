<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { PluginFormFields, PluginSummary } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import { useConfirm } from '@/composables/useConfirm';
import { HOOK_EVENTS } from './shared';

const props = defineProps<{
  modelValue: boolean;
  plugin: PluginSummary | null;
}>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [message: string];
  authoring: [];
}>();

const mode = ref<'form' | 'source'>('form');
const form = reactive<PluginFormFields>({
  name: '',
  description: '',
  template: 'blank',
  hookEvent: 'PostToolUse',
  hookMatcher: '',
  hookTimeout: '15',
  hookCursor: false,
  hookRecord: true,
  cmdName: 'hello',
  cmdGreeting: 'hello',
});
const content = ref('');
const isPure = ref(true);
const readonly = ref(false);
const hasEntry = ref(true);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const preview = ref('');
const { confirm } = useConfirm();
let savedFormSnapshot = '';
let savedContent = '';

let loadSeq = 0;
let previewSeq = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;

function fillForm(next: PluginFormFields) {
  Object.assign(form, {
    name: next.name || '',
    description: next.description || '',
    template: next.template || 'blank',
    hookEvent: next.hookEvent || 'PostToolUse',
    hookMatcher: next.hookMatcher || '',
    hookTimeout: next.hookTimeout || '15',
    hookCursor: Boolean(next.hookCursor),
    hookRecord: next.hookRecord !== false,
    cmdName: next.cmdName || 'hello',
    cmdGreeting: next.cmdGreeting || '',
  });
}

function payload() {
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    template: form.template,
    hookEvent: form.hookEvent,
    hookMatcher: form.hookMatcher.trim(),
    hookTimeout: form.hookTimeout,
    hookCursor: form.hookCursor,
    hookRecord: form.hookRecord,
    cmdName: form.cmdName.trim(),
    cmdGreeting: form.cmdGreeting,
  };
}

async function loadEditor(pluginId: string) {
  const seq = ++loadSeq;
  loading.value = true;
  error.value = '';
  preview.value = '';
  try {
    const [parsed, source] = await Promise.all([
      dashboardApi.pluginParseForm(pluginId),
      dashboardApi.pluginReadContent(pluginId),
    ]);
    if (seq !== loadSeq) return;
    fillForm(parsed.form);
    isPure.value = Boolean(parsed.pure);
    readonly.value = Boolean(parsed.readonly);
    hasEntry.value = true;
    mode.value = parsed.pure ? 'form' : 'source';
    content.value = source.content || '';
    savedFormSnapshot = JSON.stringify(payload());
    savedContent = content.value;
    await refreshPreview();
  } catch (err) {
    if (seq !== loadSeq) return;
    // Declarative plugins have no main.js entry: surface a friendly read-only note.
    hasEntry.value = false;
    error.value = err instanceof Error ? err.message : '插件源码读取失败';
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

async function refreshPreview() {
  const seq = ++previewSeq;
  if (!props.plugin) return;
  try {
    const result = await dashboardApi.createAction('plugin-preview', { id: props.plugin.id, ...payload() });
    if (seq !== previewSeq) return;
    if (result.ok === false) throw new Error(String(result.error || '无法生成预览'));
    preview.value = String(result.mainJs || '');
  } catch (err) {
    if (seq !== previewSeq) return;
    preview.value = `⚠ ${err instanceof Error ? err.message : '预览失败'}`;
  }
}

watch(() => props.modelValue, (open) => {
  if (open && props.plugin) void loadEditor(props.plugin.id);
  if (!open) {
    loadSeq += 1;
    previewSeq += 1;
  }
});

watch(() => [form.name, form.description, form.template, form.hookEvent, form.hookMatcher, form.hookTimeout, form.hookCursor, form.hookRecord, form.cmdName, form.cmdGreeting], () => {
  if (!props.modelValue || readonly.value) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => { void refreshPreview(); }, 200);
});

async function close() {
  if (saving.value) return;
  const dirty = hasEntry.value && !readonly.value
    && (JSON.stringify(payload()) !== savedFormSnapshot || content.value !== savedContent);
  if (dirty) {
    const ok = await confirm({
      title: '放弃未保存的修改？',
      description: '当前编辑器中有尚未保存的改动，关闭后将丢失。',
      confirmLabel: '放弃修改',
      cancelLabel: '继续编辑',
      tone: 'warning',
    });
    if (!ok) return;
  }
  emit('update:modelValue', false);
}

async function save() {
  if (!props.plugin || readonly.value || saving.value) return;
  if (mode.value === 'form' && form.template === 'hook') {
    const timeout = Number(form.hookTimeout);
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120) {
      error.value = 'Hook 超时需为 1–120 的整数秒';
      return;
    }
  }
  if (mode.value === 'form' && !isPure.value) {
    const ok = await confirm({
      title: '覆盖手写改动？',
      description: '当前 main.js 含有手写改动，按表单重新生成会覆盖这些改动（原文件仍会自动备份）。',
      confirmLabel: '覆盖并保存',
      cancelLabel: '取消',
      tone: 'warning',
    });
    if (!ok) return;
  }
  saving.value = true;
  error.value = '';
  try {
    if (mode.value === 'form') {
      await dashboardApi.pluginSaveForm(props.plugin.id, payload());
      savedFormSnapshot = JSON.stringify(payload());
      emit('saved', `已按表单重新生成 ${props.plugin.id} 的入口文件（原文件已备份）`);
    } else {
      if (!content.value.trim()) throw new Error('源码内容不能为空');
      await dashboardApi.pluginSaveContent(props.plugin.id, content.value);
      savedContent = content.value;
      emit('saved', `已保存 ${props.plugin.id} 的源码（原文件已备份）`);
    }
    emit('update:modelValue', false);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppDialog :model-value="modelValue" :title="plugin ? `编辑插件 ${plugin.id}` : '编辑插件'" width="820px" :close-on-overlay="false" :busy="saving" @update:model-value="!$event && close()">
    <AppSkeleton v-if="loading" variant="rows" :count="3" />

    <template v-else-if="hasEntry">
      <AppAlert v-if="readonly" tone="info" title="内置插件只读" description="内置插件随客户端分发，升级时会覆盖本地改动。如需定制，请在「新建与导入」中新建代码插件或零代码打包插件。">
        <div class="readonly-actions">
          <AppButton size="sm" @click="emit('update:modelValue', false); emit('authoring')">前往新建与导入</AppButton>
        </div>
      </AppAlert>
      <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error" />
      <AppAlert
        v-if="mode === 'form' && !isPure && !readonly"
        tone="warning"
        title="检测到源码手写改动"
        description="当前 main.js 与表单生成结果不完全一致，直接按表单保存会重新生成并覆盖手写逻辑；建议切到「源码」模式编辑。"
      />

      <div class="mode-tabs" role="tablist" aria-label="编辑模式">
        <button type="button" :class="{ active: mode === 'form' }" @click="mode = 'form'">表单模式</button>
        <button type="button" :class="{ active: mode === 'source' }" @click="mode = 'source'">源码模式</button>
      </div>

      <div v-if="mode === 'form'" class="form-layout">
        <div class="form-grid">
          <label>显示名称<input v-model="form.name" :disabled="readonly" /></label>
          <label>模板
            <select v-model="form.template" :disabled="readonly">
              <option value="blank">最小骨架</option>
              <option value="hook">宿主 Hook 插件</option>
              <option value="command">自定义命令</option>
              <option value="page">带数据页插件</option>
            </select>
          </label>
          <label class="wide">描述<input v-model="form.description" :disabled="readonly" /></label>
          <template v-if="form.template === 'hook'">
            <label>Hook 事件
              <input v-model="form.hookEvent" class="mono" list="edit-hook-events" :disabled="readonly" placeholder="如 PostToolUse" />
              <datalist id="edit-hook-events">
                <option v-for="ev in HOOK_EVENTS" :key="ev" :value="ev" />
              </datalist>
            </label>
            <label>工具匹配<input v-model="form.hookMatcher" class="mono" :disabled="readonly" /></label>
            <label>超时（秒）<input v-model="form.hookTimeout" type="number" min="1" max="120" :disabled="readonly" /></label>
            <div class="check-col">
              <label><input v-model="form.hookCursor" type="checkbox" :disabled="readonly" /> 同时注册 Cursor hook</label>
              <label><input v-model="form.hookRecord" type="checkbox" :disabled="readonly" /> 记录触发日志</label>
            </div>
          </template>
          <template v-if="form.template === 'command'">
            <label>命令名<input v-model="form.cmdName" class="mono" :disabled="readonly" /></label>
            <label>问候语<input v-model="form.cmdGreeting" :disabled="readonly" /></label>
          </template>
        </div>
        <details class="preview-box">
          <summary>重新生成后的入口文件预览</summary>
          <pre class="mono">{{ preview }}</pre>
        </details>
      </div>

      <div v-else class="source-layout">
        <textarea v-model="content" class="mono" spellcheck="false" :readonly="readonly" aria-label="插件入口源码" />
      </div>
    </template>

    <AppAlert v-else tone="info" title="声明式插件" description="该插件没有 JS 入口文件（由 plugin.json 声明技能、提示词或 Hook），无需源码编辑。" />

    <template #footer>
      <AppButton :disabled="saving" @click="close">{{ hasEntry ? '取消' : '关闭' }}</AppButton>
      <AppButton v-if="hasEntry && !readonly" variant="primary" :loading="saving" @click="save">
        {{ mode === 'form' ? '按表单保存（覆盖生成）' : '保存源码' }}
      </AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.loading-box { padding: 28px; text-align: center; color: var(--text-secondary); font-size: 13px; }
.readonly-actions { margin-top: 8px; }
.mode-tabs { display: inline-flex; gap: 3px; margin: 12px 0; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.mode-tabs button { padding: 5px 12px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.mode-tabs button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); }
.form-layout { display: grid; gap: 12px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.form-grid label { display: grid; gap: 5px; color: var(--text-secondary); font-size: 12px; }
.form-grid .wide { grid-column: 1 / -1; }
.form-grid input:not([type='checkbox']), .form-grid select { min-width: 0; padding: 7px 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; }
.check-col { display: grid; align-content: end; gap: 6px; font-size: 12px; }
.check-col label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.preview-box { border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.preview-box summary { padding: 8px 10px; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.preview-box pre { max-height: 260px; overflow: auto; margin: 0; padding: 10px; border-top: 1px solid var(--border-default); font-size: 11px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.source-layout textarea { width: 100%; min-height: 380px; resize: vertical; padding: 12px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; line-height: 1.55; tab-size: 2; }
</style>
