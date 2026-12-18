<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import AppAlert from '@/components/base/AppAlert.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import { useFormDraft } from '@/composables/useFormDraft';
import { readFrontmatterName, slugifySkillId, syncFrontmatterName, validateSkillId } from './skillContent';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [message: string];
}>();

const defaults = {
  tab: 'create' as 'create' | 'raw' | 'import',
  name: '',
  title: '',
  description: '',
  when: '',
  steps: '',
  notes: '',
  example: '',
  rawName: '',
  rawDescription: '',
  rawContent: '',
  gitUrl: '',
  localDir: '',
};

const draft = reactive({ ...defaults });
const { draftRestored, clearDraft } = useFormDraft('skill-authoring', draft, defaults);

const preview = ref('');
const previewError = ref('');
const zipInput = ref<HTMLInputElement | null>(null);
const busy = ref('');
const error = ref('');
const nameTouched = ref(Boolean(draft.name));
const rawFmTouched = ref(false);
let syncingRaw = false;

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const tab = computed({
  get: () => draft.tab,
  set: (value) => { draft.tab = value; },
});

const nameError = computed(() => {
  if (!draft.name.trim()) return '';
  const formatError = validateSkillId(draft.name);
  if (formatError) return formatError;
  return '';
});

const rawNameError = computed(() => {
  if (!draft.rawContent.trim()) return '';
  return validateSkillId(draft.rawName);
});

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

async function refreshPreview() {
  const current = ++seq;
  if (!draft.name.trim() || nameError.value) { preview.value = ''; previewError.value = ''; return; }
  try {
    const result = await dashboardApi.createAction('skill-preview', {
      name: draft.name.trim(),
      title: draft.title,
      description: draft.description,
      when: draft.when,
      steps: draft.steps,
      notes: draft.notes,
      example: draft.example,
    });
    if (current !== seq) return;
    if (result.ok === false) throw new Error(String(result.error || '无法生成预览'));
    preview.value = String(result.content || '');
    previewError.value = '';
  } catch (err) {
    if (current !== seq) return;
    preview.value = '';
    previewError.value = err instanceof Error ? err.message : '预览失败';
  }
}

watch(() => [draft.name, draft.title, draft.description, draft.when, draft.steps, draft.notes, draft.example], () => {
  clearTimeout(timer);
  timer = setTimeout(() => { void refreshPreview(); }, 200);
});

// Skill ID follows title until the user edits the ID manually.
watch(() => draft.title, (title) => {
  if (nameTouched.value) return;
  draft.name = slugifySkillId(title);
});

function onNameInput() {
  nameTouched.value = true;
}

// Raw SKILL.md mode: keep frontmatter `name` and the ID input in sync until
// the user edits frontmatter `name` by hand.
watch(() => draft.rawName, (name) => {
  if (syncingRaw || rawFmTouched.value || !name.trim()) return;
  const fm = readFrontmatterName(draft.rawContent);
  if (fm.hasFrontmatter && fm.name === name.trim()) return;
  syncingRaw = true;
  draft.rawContent = syncFrontmatterName(draft.rawContent, name.trim());
  syncingRaw = false;
});

function onRawContentInput() {
  if (syncingRaw) return;
  const fm = readFrontmatterName(draft.rawContent);
  if (!fm.hasFrontmatter) return;
  const current = draft.rawName.trim();
  if (fm.name !== current) {
    rawFmTouched.value = true;
    if (fm.name) {
      syncingRaw = true;
      draft.rawName = fm.name;
      syncingRaw = false;
    }
  } else {
    rawFmTouched.value = false;
  }
}

function resetDraft() {
  clearDraft();
  Object.assign(draft, defaults);
  nameTouched.value = false;
  rawFmTouched.value = false;
  preview.value = '';
  previewError.value = '';
}

watch(() => props.modelValue, (open) => {
  if (open) {
    error.value = '';
    previewError.value = '';
  } else {
    seq += 1;
    clearTimeout(timer);
  }
});

async function execute(key: string, action: () => Promise<{ ok: boolean; error?: string; [key: string]: unknown }>, message: string) {
  if (busy.value) return;
  busy.value = key;
  error.value = '';
  try {
    const result = await action();
    if (!result.ok) throw new Error(result.error || '操作失败');
    resetDraft();
    emit('created', message);
    emit('update:modelValue', false);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '操作失败';
  } finally {
    busy.value = '';
  }
}

function createSkill() {
  if (nameError.value || !draft.name.trim()) return;
  return execute('create', () => dashboardApi.createAction('skill', {
    name: draft.name.trim(),
    title: draft.title,
    description: draft.description,
    when: draft.when,
    steps: draft.steps,
    notes: draft.notes,
    example: draft.example,
  }), `已创建技能 ${draft.name.trim()}（尚未安装到宿主）`);
}

function createRawSkill() {
  if (rawNameError.value || !draft.rawName.trim() || !draft.rawContent.trim()) return;
  return execute('raw', () => dashboardApi.createAction('skill-raw', {
    name: draft.rawName.trim(),
    description: draft.rawDescription,
    content: draft.rawContent,
  }), `已创建技能 ${draft.rawName.trim()}（尚未安装到宿主）`);
}

function importGit() {
  const url = draft.gitUrl.trim();
  if (!url) return;
  return execute('git', () => dashboardApi.resourceAction('skills', 'import-git', { url }), `已从 ${url} 收录技能`);
}

function importLocal() {
  const dir = draft.localDir.trim();
  if (!dir) return;
  return execute('local', () => dashboardApi.resourceAction('skills', 'import-local', { dir }), `已从目录收录技能：${dir}`);
}

async function onZipPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const b64 = await fileToBase64(file);
    await execute('zip', () => dashboardApi.resourceAction('skills', 'import-zip', { b64 }), `已从 ${file.name} 收录技能`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '读取 ZIP 失败';
  } finally {
    input.value = '';
  }
}
</script>

<template>
  <AppDialog :model-value="modelValue" title="新建或导入技能" width="880px" :close-on-overlay="false" :busy="Boolean(busy)" @update:model-value="emit('update:modelValue', $event)">
    <div class="mode-tabs" role="tablist" aria-label="技能创建方式">
      <button type="button" :class="{ active: tab === 'create' }" @click="tab = 'create'">表单新建</button>
      <button type="button" :class="{ active: tab === 'raw' }" @click="tab = 'raw'">源码新建 SKILL.md</button>
      <button type="button" :class="{ active: tab === 'import' }" @click="tab = 'import'">导入现成技能</button>
    </div>

    <AppAlert v-if="draftRestored" tone="info" title="已恢复未提交的草稿" description="上次填写的内容已自动保留，创建成功后会自动清除草稿。" />
    <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error" />

    <div v-if="tab === 'create'" class="create-grid">
      <div class="form-col">
        <div class="form-grid">
          <label>
            调用 ID（小写字母 / 数字 / 连字符）
            <input v-model="draft.name" :class="{ invalid: Boolean(nameError) }" class="mono" placeholder="如 pdf-tools（会话里 /pdf-tools 调用）" @input="onNameInput" />
            <small v-if="nameError" class="field-error">{{ nameError }}</small>
          </label>
          <label>技能名称（H1，可中文）<input v-model="draft.title" placeholder="如 PDF 工具集" /></label>
          <label class="wide">触发描述（frontmatter description，Agent 据此判断是否加载）<input v-model="draft.description" placeholder="一句话写清何时使用该技能" /></label>
          <label class="wide">何时使用（每行一条）<textarea v-model="draft.when" rows="3" placeholder="当用户要求处理 PDF 合并、拆分或提取文字时" /></label>
          <label class="wide">执行步骤（每行一步）<textarea v-model="draft.steps" rows="3" placeholder="先确认输入文件路径&#10;调用脚本生成结果并校验输出" /></label>
          <label class="wide">注意事项（每行一条）<textarea v-model="draft.notes" rows="2" placeholder="不覆盖原文件，输出到独立目录" /></label>
          <label class="wide">示例<textarea v-model="draft.example" rows="2" placeholder="输入：合并 a.pdf 与 b.pdf&#10;预期行为：生成 merged.pdf" /></label>
        </div>
      </div>
      <div class="preview-col">
        <AppAlert v-if="previewError" tone="warning" :description="previewError" />
        <span class="preview-label">SKILL.md 实时预览（frontmatter name 与调用 ID 同步）</span>
        <pre class="mono">{{ preview || '填写调用 ID 后自动生成…' }}</pre>
      </div>
    </div>

    <div v-else-if="tab === 'raw'" class="raw-grid">
      <div class="raw-fields">
        <label>
          技能调用 ID
          <input v-model="draft.rawName" :class="{ invalid: Boolean(rawNameError) }" class="mono" placeholder="如 pdf-tools" />
          <small v-if="rawNameError" class="field-error">{{ rawNameError }}</small>
          <small v-else class="field-hint">未手动修改源码中的 frontmatter <code>name</code> 时，两者自动保持同步。</small>
        </label>
        <label>触发描述（可选，补全 frontmatter 时使用）<input v-model="draft.rawDescription" placeholder="一句话说明何时使用该技能" /></label>
      </div>
      <textarea v-model="draft.rawContent" class="raw-editor mono" rows="16" spellcheck="false" aria-label="新建 SKILL.md 源码" placeholder="---&#10;name: pdf-tools&#10;description: 一句话说明何时使用该技能&#10;---&#10;&#10;# PDF 工具&#10;&#10;## 何时使用&#10;- …" @input="onRawContentInput" />
    </div>

    <div v-else class="import-col">
      <section class="import-card card">
        <div><strong>从 Git 仓库或 gh:owner/repo 导入</strong><p>浅克隆后自动发现其中的 SKILL.md 并收录到共通库。</p></div>
        <div class="import-row">
          <input v-model="draft.gitUrl" class="mono" placeholder="gh:owner/repo 或 https://…/repo.git" @keyup.enter="importGit" />
          <AppButton size="sm" variant="primary" :loading="busy === 'git'" :disabled="!draft.gitUrl.trim() || Boolean(busy)" @click="importGit">导入 Git</AppButton>
        </div>
      </section>
      <section class="import-card card">
        <div><strong>从本地目录导入</strong><p>复制目录（含 SKILL.md 及附属脚本/参考文件）到共通技能库。</p></div>
        <div class="import-row">
          <input v-model="draft.localDir" class="mono" placeholder="技能目录绝对路径" @keyup.enter="importLocal" />
          <AppButton size="sm" variant="primary" :loading="busy === 'local'" :disabled="!draft.localDir.trim() || Boolean(busy)" @click="importLocal">导入目录</AppButton>
        </div>
      </section>
      <section class="import-card card">
        <div><strong>上传 ZIP 技能包</strong><p>解压并校验 SKILL.md，支持包含多层目录的技能压缩包。</p></div>
        <div class="import-row">
          <AppButton size="sm" variant="primary" :loading="busy === 'zip'" :disabled="Boolean(busy)" @click="zipInput?.click()">选择 ZIP 文件…</AppButton>
          <input ref="zipInput" type="file" accept=".zip,application/zip" hidden @change="onZipPicked" />
        </div>
      </section>
    </div>

    <template #footer>
      <AppButton v-if="draftRestored" variant="ghost" :disabled="Boolean(busy)" @click="resetDraft">清空草稿</AppButton>
      <AppButton :disabled="Boolean(busy)" @click="emit('update:modelValue', false)">取消</AppButton>
      <AppButton v-if="tab === 'create'" variant="primary" :loading="busy === 'create'" :disabled="!draft.name.trim() || Boolean(nameError) || Boolean(busy)" @click="createSkill">创建技能骨架</AppButton>
      <AppButton v-else-if="tab === 'raw'" variant="primary" :loading="busy === 'raw'" :disabled="!draft.rawName.trim() || !draft.rawContent.trim() || Boolean(rawNameError) || Boolean(busy)" @click="createRawSkill">创建 SKILL.md</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.mode-tabs { display: inline-flex; gap: 3px; margin-bottom: 14px; padding: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); }
.mode-tabs button { padding: 5px 12px; border: 0; border-radius: 4px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.mode-tabs button.active { background: var(--bg-surface); color: var(--text-primary); box-shadow: 0 0 0 1px var(--border-default); }
.create-grid { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 14px; margin-top: 10px; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
.form-grid label, .raw-fields label { display: grid; gap: 4px; color: var(--text-secondary); font-size: 12px; }
.form-grid .wide { grid-column: 1 / -1; }
.form-grid input, .form-grid textarea, .import-row input, .raw-fields input {
  min-width: 0; padding: 7px 9px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-surface); font-size: 12px;
}
input.invalid { border-color: var(--danger); }
.field-error { color: var(--danger); font-size: 11px; }
.field-hint { color: var(--text-muted); font-size: 11px; }
.preview-col { display: grid; align-content: start; gap: 6px; }
.preview-label { color: var(--text-secondary); font-size: 12px; }
.preview-col pre { max-height: 440px; overflow: auto; margin: 0; padding: 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 11px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }
.raw-grid { display: grid; gap: 10px; margin-top: 10px; }
.raw-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.raw-editor { width: 100%; padding: 12px; resize: vertical; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg-page); font-size: 12px; line-height: 1.6; box-sizing: border-box; }
.import-col { display: grid; gap: 10px; }
.import-card { display: grid; gap: 10px; padding: 12px 14px; }
.import-card p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.import-row { display: flex; gap: 8px; }
.import-row input { flex: 1; }
@media (max-width: 760px) { .create-grid, .raw-fields { grid-template-columns: 1fr; } .import-row { flex-direction: column; } }
</style>
