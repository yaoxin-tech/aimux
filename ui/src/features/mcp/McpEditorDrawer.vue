<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { McpDefinition } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDrawer from '@/components/base/AppDrawer.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { formatArgs, formatEnvText, maskMcpEntry, parseEnvText, tokenizeArgs } from './mcpArgs';

export interface McpSubmitPayload {
  name: string;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  note?: string;
}

const props = withDefaults(defineProps<{
  modelValue: boolean;
  editing?: McpDefinition | null;
  existingNames?: string[];
  saving?: boolean;
}>(), {
  editing: null,
  existingNames: () => [],
  saving: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  submit: [payload: McpSubmitPayload];
}>();

interface McpFormState {
  name: string;
  type: 'stdio' | 'http';
  command: string;
  url: string;
  args: string;
  envText: string;
  headersText: string;
  note: string;
}

const defaults: McpFormState = {
  name: '', type: 'stdio', command: '', url: '', args: '', envText: '', headersText: '', note: '',
};

const addForm = reactive<McpFormState>({ ...defaults });
const editForm = reactive<McpFormState>({ ...defaults });
const { draftRestored, clearDraft } = useFormDraft('mcp-add-form', addForm, defaults);
const activeForm = shallowRef<McpFormState>(addForm);
const localError = ref('');

function fromDefinition(def: McpDefinition): McpFormState {
  const type = def.type || (def.url ? 'http' : 'stdio');
  return {
    name: def.name,
    type,
    command: def.command || '',
    url: def.url || '',
    args: formatArgs(def.args || []),
    envText: formatEnvText(def.env),
    headersText: formatEnvText(def.headers),
    note: def.note || '',
  };
}

watch(() => props.modelValue, (open) => {
  if (!open) return;
  localError.value = '';
  if (props.editing) {
    Object.assign(editForm, fromDefinition(props.editing));
    activeForm.value = editForm;
  } else {
    activeForm.value = addForm;
  }
});

const NAME_RE = /^[a-z0-9][a-z0-9-_]*$/i;
const nameInvalid = computed(() => Boolean(activeForm.value.name.trim()) && !NAME_RE.test(activeForm.value.name.trim()));
const duplicateName = computed(() => {
  const name = activeForm.value.name.trim();
  if (!name) return false;
  if (props.editing && props.editing.name === name) return false;
  return props.existingNames.includes(name);
});

const argsResult = computed(() => activeForm.value.type === 'stdio' ? tokenizeArgs(activeForm.value.args) : { ok: true as const, args: [] });
const envResult = computed(() => activeForm.value.type === 'stdio' ? parseEnvText(activeForm.value.envText) : { ok: true as const, env: {} });
const headersResult = computed(() => activeForm.value.type === 'http' ? parseEnvText(activeForm.value.headersText) : { ok: true as const, env: {} });

const urlInvalid = computed(() => {
  if (activeForm.value.type !== 'http' || !activeForm.value.url.trim()) return false;
  try {
    const parsed = new URL(activeForm.value.url.trim());
    return parsed.protocol !== 'http:' && parsed.protocol !== 'https:';
  } catch {
    return true;
  }
});

const validationMessage = computed(() => {
  const f = activeForm.value;
  if (nameInvalid.value) return '名称需以字母或数字开头，仅含字母、数字、连字符（-）或下划线（_）';
  if (duplicateName.value) return '库中已存在同名定义，请先删除原定义或更换名称';
  if (f.type === 'http') {
    if (urlInvalid.value) return '请输入合法的 http:// 或 https:// 服务地址';
    if (!headersResult.value.ok) return headersResult.value.error;
    return '';
  }
  if (!argsResult.value.ok) return argsResult.value.error;
  if (!envResult.value.ok) return envResult.value.error;
  return '';
});

const canSubmit = computed(() => {
  const f = activeForm.value;
  if (!f.name.trim() || Boolean(validationMessage.value)) return false;
  if (f.type === 'http') return Boolean(f.url.trim());
  return Boolean(f.command.trim());
});

const previewEntry = computed(() => {
  const f = activeForm.value;
  if (f.type === 'http') {
    return maskMcpEntry({
      url: f.url.trim() || 'https://…',
      ...(headersResult.value.ok && Object.keys(headersResult.value.env).length ? { headers: headersResult.value.env } : {}),
    });
  }
  return maskMcpEntry({
    command: f.command.trim() || 'npx',
    ...(argsResult.value.ok && argsResult.value.args.length ? { args: argsResult.value.args } : {}),
    ...(envResult.value.ok && Object.keys(envResult.value.env).length ? { env: envResult.value.env } : {}),
  });
});

const exampleHint = computed(() => activeForm.value.type === 'stdio'
  ? '示例：名称 context7 · 命令 npx · 参数 -y @upstash/context7-mcp'
  : '示例：名称 deepwiki · 服务地址 https://mcp.deepwiki.com/mcp');

function submit() {
  if (!canSubmit.value || props.saving) return;
  const f = activeForm.value;
  const body: McpSubmitPayload = { name: f.name.trim() };
  if (f.note.trim()) body.note = f.note.trim();
  if (f.type === 'http') {
    body.url = f.url.trim();
    if (headersResult.value.ok && Object.keys(headersResult.value.env).length) body.headers = headersResult.value.env;
  } else {
    body.command = f.command.trim();
    if (argsResult.value.ok && argsResult.value.args.length) body.args = argsResult.value.args;
    if (envResult.value.ok && Object.keys(envResult.value.env).length) body.env = envResult.value.env;
  }
  emit('submit', body);
}

function resetAddDraft() {
  clearDraft();
  Object.assign(addForm, defaults);
}
</script>

<template>
  <AppDrawer
    :model-value="modelValue"
    :title="editing ? `编辑 MCP Server：${editing.name}` : '添加 MCP Server'"
    description="先保存到共通库（$AIMUX_HOME/mcp），再按需部署到各宿主配置。"
    width="560px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="drawer-form">
      <AppAlert v-if="draftRestored && !editing" tone="info" title="已恢复未提交的草稿" description="上次填写的 MCP 配置已自动保留。" />
      <AppAlert v-if="localError" tone="danger" :description="localError" />

      <div class="transport-grid" role="radiogroup" aria-label="传输方式">
        <button
          type="button"
          class="transport-card"
          :class="{ active: activeForm.type === 'stdio' }"
          role="radio"
          :aria-checked="activeForm.type === 'stdio'"
          @click="activeForm.type = 'stdio'"
        >
          <span class="transport-icon"><AppIcon name="prompts" :size="16" /></span>
          <span class="transport-copy">
            <strong>stdio · 本地子进程</strong>
            <small>通过「命令 + 参数」在本机启动进程，经标准输入/输出（stdin/stdout）通信。适合 npx、uvx、Python 或本地脚本。</small>
          </span>
          <span v-if="activeForm.type === 'stdio'" class="transport-check"><AppIcon name="check" :size="12" /></span>
        </button>
        <button
          type="button"
          class="transport-card"
          :class="{ active: activeForm.type === 'http' }"
          role="radio"
          :aria-checked="activeForm.type === 'http'"
          @click="activeForm.type = 'http'"
        >
          <span class="transport-icon"><AppIcon name="activity" :size="16" /></span>
          <span class="transport-copy">
            <strong>HTTP · 远程服务端点</strong>
            <small>直接连接远程 MCP 服务的 http(s):// 地址（Streamable HTTP），无需本地运行环境。</small>
          </span>
          <span v-if="activeForm.type === 'http'" class="transport-check"><AppIcon name="check" :size="12" /></span>
        </button>
      </div>

      <form class="fields" @submit.prevent="submit">
        <label class="field">
          <span>名称 <em>*</em></span>
          <input v-model="activeForm.name" :class="{ invalid: nameInvalid || duplicateName }" placeholder="如 context7" aria-label="MCP 名称" />
        </label>
        <label v-if="activeForm.type === 'stdio'" class="field">
          <span>启动命令 <em>*</em></span>
          <input v-model="activeForm.command" placeholder="如 npx、uvx、python 或本地可执行文件" aria-label="启动命令" />
        </label>
        <label v-else class="field">
          <span>服务地址 URL <em>*</em></span>
          <input v-model="activeForm.url" :class="{ invalid: urlInvalid }" placeholder="https://example.com/mcp" aria-label="服务地址 URL" />
        </label>

        <label v-if="activeForm.type === 'stdio'" class="field">
          <span>启动参数（支持引号包裹含空格路径，可选）</span>
          <input v-model="activeForm.args" :class="{ invalid: !argsResult.ok }" class="mono" placeholder='如 "C:\Program Files\x\tool.exe" --flag 或 -y @upstash/context7-mcp' aria-label="启动参数" />
          <small class="field-tip">按 shell 引号规则分词：双引号内的 Windows 路径反斜杠会原样保留。</small>
        </label>

        <label v-if="activeForm.type === 'stdio'" class="field">
          <span>环境变量（KEY=VALUE，每行一条，可选）</span>
          <textarea v-model="activeForm.envText" :class="{ invalid: !envResult.ok }" class="mono" rows="4" placeholder="API_KEY=sk-...&#10;NODE_ENV=production" aria-label="环境变量" />
          <small class="field-tip">写入宿主配置的 env 字段；下方预览会对值脱敏展示。</small>
        </label>

        <label v-else class="field">
          <span>请求头 Headers（KEY=VALUE，每行一条，可选）</span>
          <textarea v-model="activeForm.headersText" :class="{ invalid: !headersResult.ok }" class="mono" rows="3" placeholder="Authorization=Bearer ..." aria-label="请求头" />
        </label>

        <label class="field">
          <span>备注（可选，仅保存在共通库）</span>
          <input v-model="activeForm.note" placeholder="用途说明，不写入宿主配置" aria-label="MCP 备注" />
        </label>
      </form>

      <section class="preview-box" aria-label="部署配置预览">
        <div class="preview-head">
          <strong>部署配置预览</strong>
          <span>敏感值已脱敏</span>
        </div>
        <pre class="mono">{{ JSON.stringify(previewEntry, null, 2) }}</pre>
      </section>
    </div>

    <template #footer>
      <p class="form-hint" :class="{ warning: Boolean(validationMessage) }">
        {{ validationMessage || exampleHint }}
      </p>
      <AppButton v-if="draftRestored && !editing" variant="ghost" :disabled="saving" @click="resetAddDraft">清空草稿</AppButton>
      <AppButton :disabled="saving" @click="emit('update:modelValue', false)">取消</AppButton>
      <AppButton variant="primary" :loading="saving" :disabled="!canSubmit" @click="submit">
        <AppIcon v-if="!saving" name="check" :size="14" />{{ editing ? '保存修改' : '保存到库' }}
      </AppButton>
    </template>
  </AppDrawer>
</template>

<style scoped>
.drawer-form { display: grid; gap: 14px; }
.transport-grid { display: grid; gap: 8px; }
.transport-card {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md, 8px);
  background: var(--bg-surface);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition: border-color 130ms ease, background-color 130ms ease;
}
.transport-card:hover { border-color: var(--border-strong); background: var(--bg-hover); }
.transport-card.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 0 0 1px var(--accent); }
.transport-icon { display: grid; place-items: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-secondary); }
.transport-card.active .transport-icon { background: var(--bg-surface); color: var(--accent); }
.transport-copy { display: grid; gap: 3px; min-width: 0; }
.transport-copy strong { font-size: 12.5px; font-weight: 600; }
.transport-copy small { color: var(--text-secondary); font-size: 11.5px; line-height: 1.5; }
.transport-check { position: absolute; top: 9px; right: 9px; display: grid; place-items: center; width: 16px; height: 16px; border-radius: 50%; background: var(--accent); color: #fff; }

.fields { display: grid; gap: 12px; }
.field { display: grid; gap: 5px; min-width: 0; }
.field > span { color: var(--text-secondary); font-size: 11.5px; font-weight: 550; }
.field em { color: var(--danger); font-style: normal; }
.field input, .field textarea {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 12px;
  box-sizing: border-box;
}
.field input { height: 34px; padding-top: 0; padding-bottom: 0; }
.field textarea { resize: vertical; line-height: 1.55; }
.field input:focus, .field textarea:focus { border-color: var(--accent); outline: none; box-shadow: 0 0 0 2px var(--accent-soft); }
.field input.invalid, .field textarea.invalid { border-color: var(--danger); }
.field-tip { color: var(--text-muted); font-size: 11px; }

.preview-box { padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.preview-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 12px; }
.preview-head span { color: var(--text-muted); font-size: 11px; }
.preview-box pre { max-height: 180px; overflow: auto; margin: 0; color: var(--text-secondary); font-size: 11.5px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }

.form-hint { flex: 1; margin: 0; color: var(--text-muted); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.form-hint.warning { color: var(--danger); }
</style>
