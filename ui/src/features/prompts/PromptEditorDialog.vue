<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { PromptItem, PromptTarget } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { renderMarkdown } from './markdown';

export interface PromptSavePayload {
  originalName?: string;
  name: string;
  kind: 'rule' | 'command';
  description: string;
  body: string;
  cleanupOldKind: boolean;
  migratePlacements: boolean;
}

const props = withDefaults(defineProps<{
  modelValue: boolean;
  prompt?: PromptItem | null;
  existingNames?: string[];
  targets?: Record<'rule' | 'command', PromptTarget[]>;
  saving?: boolean;
}>(), {
  prompt: null,
  existingNames: () => [],
  targets: () => ({ rule: [], command: [] }),
  saving: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  save: [payload: PromptSavePayload];
}>();

interface PromptFormState {
  name: string;
  kind: 'rule' | 'command';
  description: string;
  body: string;
}

const defaults: PromptFormState = { name: '', kind: 'rule', description: '', body: '' };
const addForm = reactive<PromptFormState>({ ...defaults });
const editForm = reactive<PromptFormState>({ ...defaults });
const { draftRestored, clearDraft } = useFormDraft('prompt-editor-new', addForm, defaults);
const activeForm = shallowRef<PromptFormState>(addForm);

const mode = ref<'edit' | 'preview'>('edit');
const cleanupOldKind = ref(true);
const migratePlacements = ref(true);

watch(() => props.modelValue, (open) => {
  if (!open) return;
  mode.value = 'edit';
  cleanupOldKind.value = true;
  migratePlacements.value = true;
  if (props.prompt) {
    Object.assign(editForm, {
      name: props.prompt.name,
      kind: props.prompt.kind,
      description: props.prompt.description,
      body: props.prompt.body,
    });
    activeForm.value = editForm;
  } else {
    activeForm.value = addForm;
  }
});

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nameError = computed(() => {
  const name = activeForm.value.name.trim();
  if (!name) return '请输入提示词名称';
  if (!NAME_RE.test(name)) return '名称需为小写 kebab-case（小写字母、数字与连字符，如 code-review）';
  const renamed = !props.prompt || props.prompt.name !== name;
  if (renamed && props.existingNames.includes(name)) return '库中已存在同名提示词，请更换名称';
  return '';
});

const kindChanged = computed(() => Boolean(props.prompt && props.prompt.kind !== activeForm.value.kind));
const hasPlacements = computed(() => Boolean(props.prompt?.placements.length));
const renderedBody = computed(() => renderMarkdown(activeForm.value.body));

const oldKindLabel = computed(() => props.prompt?.kind === 'rule' ? '常驻规则' : '斜杠命令');
const newKindLabel = computed(() => activeForm.value.kind === 'rule' ? '常驻规则' : '斜杠命令');

function targetFileHint(kind: 'rule' | 'command', name: string, scope: 'user' | 'project'): string {
  const list = props.targets[kind] || [];
  const target = list.find((t) => t.scope === scope) || list[0];
  const id = name || '<name>';
  if (!target) return '暂无可用部署目标';
  if (target.type === 'marker') return scope === 'user' ? '~/.claude/CLAUDE.md（标记块）' : '<项目>/CLAUDE.md（标记块）';
  if (target.type === 'mdc') return `<项目>/.cursor/rules/${id}.mdc`;
  return scope === 'user' ? `~/.claude/commands/${id}.md` : `<项目>/.claude/commands/${id}.md`;
}

function submit() {
  if (nameError.value || !activeForm.value.body.trim() || props.saving) return;
  emit('save', {
    originalName: props.prompt?.name,
    name: activeForm.value.name.trim(),
    kind: activeForm.value.kind,
    description: activeForm.value.description.trim(),
    body: activeForm.value.body,
    cleanupOldKind: cleanupOldKind.value,
    migratePlacements: migratePlacements.value,
  });
}

function resetDraft() {
  clearDraft();
  Object.assign(addForm, defaults);
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    :title="prompt ? `编辑提示词：${prompt.name}` : '新建提示词'"
    width="780px"
    :close-on-overlay="false"
    :busy="saving"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="editor-form">
      <AppAlert v-if="draftRestored && !prompt" tone="info" title="已恢复未提交的草稿" description="上次新建的提示词内容已自动保留。" />

      <label>
        名称（支持重命名）
        <input v-model="activeForm.name" :class="{ invalid: Boolean(nameError) }" class="mono" placeholder="kebab-case，如 code-review" />
        <small v-if="nameError" class="field-error">{{ nameError }}</small>
        <small v-else-if="prompt && activeForm.name.trim() !== prompt.name" class="field-hint">保存后将重命名为「{{ activeForm.name.trim() }}」并删除旧条目。</small>
      </label>
      <label>类型
        <select v-model="activeForm.kind"><option value="rule">常驻规则</option><option value="command">斜杠命令</option></select>
      </label>
      <label class="wide">描述<input v-model="activeForm.description" placeholder="一句话说明用途（可选）" /></label>

      <section v-if="kindChanged" class="kind-change-box">
        <p><AppIcon name="alert" :size="13" />类型将由「{{ oldKindLabel }}」切换为「{{ newKindLabel }}」，落盘位置与文件格式不同。</p>
        <template v-if="hasPlacements">
          <label class="radio-row">
            <input v-model="cleanupOldKind" type="radio" :value="true" />
            <span><strong>清理旧类型已部署文件（推荐）</strong><small>保存前先从 {{ prompt?.placements.length }} 个已部署位置移除旧类型标记块 / 文件，避免残留。</small></span>
          </label>
          <label class="radio-row">
            <input v-model="cleanupOldKind" type="radio" :value="false" />
            <span><strong>保留旧类型已部署文件</strong><small>仅更新库内类型，宿主上已写入的旧文件保持原样，需稍后手动清理。</small></span>
          </label>
          <label class="radio-row">
            <input v-model="migratePlacements" type="checkbox" />
            <span><strong>按新类型重新部署到对应目标</strong><small>将旧部署位置映射到新类型支持的宿主 / 作用域并写入。</small></span>
          </label>
        </template>
        <p v-else class="muted-tip">当前尚未部署到任何宿主，切换类型不会影响磁盘文件。</p>
      </section>

      <section v-else-if="prompt && hasPlacements && activeForm.name.trim() !== prompt.name" class="kind-change-box">
        <p><AppIcon name="alert" :size="13" />正在重命名「{{ prompt.name }}」，请选择已部署文件的处理方式：</p>
        <label class="radio-row">
          <input v-model="migratePlacements" type="radio" :value="true" />
          <span><strong>将已部署位置迁移到新名称（推荐）</strong><small>先移除旧名称在 {{ prompt.placements.length }} 个位置的部署，再以新名称重新部署。</small></span>
        </label>
        <label class="radio-row">
          <input v-model="migratePlacements" type="radio" :value="false" />
          <span><strong>保留旧名称的已部署文件</strong><small>旧名称部署保留在宿主中，仅移除库内旧条目。</small></span>
        </label>
      </section>

      <div class="wide body-block">
        <div class="body-head">
          <span>内容（Markdown）</span>
          <div class="mode-switch" role="tablist" aria-label="正文编辑与预览">
            <button type="button" role="tab" :aria-selected="mode === 'edit'" :class="{ active: mode === 'edit' }" @click="mode = 'edit'">编辑</button>
            <button type="button" role="tab" :aria-selected="mode === 'preview'" :class="{ active: mode === 'preview' }" @click="mode = 'preview'">预览</button>
          </div>
        </div>
        <textarea v-if="mode === 'edit'" v-model="activeForm.body" rows="13" spellcheck="false" placeholder="输入 Markdown 正文…" aria-label="提示词正文" />
        <div v-else class="markdown-body" v-html="renderedBody" />
      </div>

      <div class="wide file-preview">
        <span>保存后将生成库文件 <code class="mono">&lt;AIMUX_HOME&gt;/prompts/{{ activeForm.name || '&lt;name&gt;' }}.md</code></span>
        <span>用户级落盘：<code class="mono">{{ targetFileHint(activeForm.kind, activeForm.name, 'user') }}</code></span>
        <span>项目级落盘：<code class="mono">{{ targetFileHint(activeForm.kind, activeForm.name, 'project') }}</code></span>
      </div>
    </div>
    <template #footer>
      <AppButton v-if="draftRestored && !prompt" variant="ghost" :disabled="saving" @click="resetDraft">清空草稿</AppButton>
      <AppButton :disabled="saving" @click="emit('update:modelValue', false)">取消</AppButton>
      <AppButton variant="primary" :loading="saving" :disabled="!activeForm.name.trim() || !activeForm.body.trim() || Boolean(nameError)" @click="submit">保存</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.editor-form { display: grid; grid-template-columns: 1fr 180px; gap: 12px; }
.editor-form > label { display: grid; align-content: start; gap: 5px; color: var(--text-secondary); font-size: 12px; }
.wide { grid-column: 1 / -1; }
.editor-form input, .editor-form select, .editor-form textarea {
  padding: 8px 10px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px; color: var(--text-primary);
}
.editor-form input.invalid { border-color: var(--danger); }
.field-error { color: var(--danger); font-size: 11px; }
.field-hint { color: var(--warning); font-size: 11px; }
.kind-change-box { grid-column: 1 / -1; display: grid; gap: 8px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent); border-radius: var(--radius-sm); background: var(--warning-soft); }
.kind-change-box > p { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--warning); font-size: 12px; font-weight: 600; }
.radio-row { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; color: var(--text-primary); cursor: pointer; }
.radio-row input { margin-top: 2px; }
.radio-row span { display: grid; gap: 2px; }
.radio-row small { color: var(--text-secondary); font-size: 11px; }
.muted-tip { color: var(--text-secondary) !important; font-weight: 400 !important; }
.body-block { display: grid; gap: 6px; }
.body-head { display: flex; align-items: center; justify-content: space-between; color: var(--text-secondary); font-size: 12px; }
.mode-switch { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.mode-switch button { padding: 3px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.mode-switch button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); }
.body-block textarea { resize: vertical; font-family: var(--font-mono); font-size: 12px; line-height: 1.6; }
.markdown-body { min-height: 220px; max-height: 380px; overflow: auto; padding: 12px 14px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12.5px; line-height: 1.65; color: var(--text-primary); }
.markdown-body :deep(h1), .markdown-body :deep(h2), .markdown-body :deep(h3) { margin: 12px 0 6px; font-size: 14px; }
.markdown-body :deep(h1:first-child), .markdown-body :deep(h2:first-child), .markdown-body :deep(p:first-child) { margin-top: 0; }
.markdown-body :deep(p) { margin: 6px 0; }
.markdown-body :deep(pre) { padding: 10px; border-radius: var(--radius-sm); background: var(--bg-surface); overflow: auto; font-size: 11.5px; }
.markdown-body :deep(code) { padding: 1px 4px; border-radius: 3px; background: var(--bg-surface); font-family: var(--font-mono); font-size: 11.5px; }
.markdown-body :deep(pre code) { padding: 0; background: transparent; }
.markdown-body :deep(blockquote) { margin: 8px 0; padding: 4px 10px; border-left: 3px solid var(--accent); background: var(--bg-surface); color: var(--text-secondary); }
.markdown-body :deep(a) { color: var(--accent); }
.file-preview { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-muted); font-size: 11.5px; line-height: 1.5; }
.file-preview code { color: var(--text-secondary); font-size: 11px; }
@media (max-width: 720px) { .editor-form { grid-template-columns: 1fr; } }
</style>
