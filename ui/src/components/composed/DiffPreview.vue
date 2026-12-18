<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PreviewFileDiff } from '@/api/types';
import AppBadge from '@/components/base/AppBadge.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';

const props = withDefaults(defineProps<{
  diffs?: PreviewFileDiff[];
  defaultOpen?: boolean;
}>(), {
  diffs: () => [],
  defaultOpen: false,
});

const openMap = ref<Record<number, boolean>>({});
const changedFiles = computed(() => props.diffs.filter((d) => d.action === 'create' || d.action === 'modify'));
const totalAdded = computed(() => props.diffs.reduce((sum, d) => sum + (d.added || 0), 0));
const totalRemoved = computed(() => props.diffs.reduce((sum, d) => sum + (d.removed || 0), 0));

function isOpen(index: number): boolean {
  return openMap.value[index] ?? (props.defaultOpen && index === 0);
}

function toggle(index: number) {
  openMap.value = { ...openMap.value, [index]: !isOpen(index) };
}

function actionMeta(action: PreviewFileDiff['action']): { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' } {
  switch (action) {
    case 'create': return { label: '新建文件', tone: 'success' };
    case 'modify': return { label: '修改文件', tone: 'info' };
    case 'unchanged': return { label: '无变化', tone: 'neutral' };
    case 'error': return { label: '预览失败', tone: 'danger' };
    case 'info': return { label: '指引', tone: 'neutral' };
    default: return { label: '写入', tone: 'neutral' };
  }
}

function linePrefix(kind: 'ctx' | 'add' | 'del'): string {
  return kind === 'add' ? '+ ' : kind === 'del' ? '- ' : '  ';
}
</script>

<template>
  <div v-if="diffs.length" class="diff-preview">
    <div v-if="changedFiles.length" class="diff-summary num">
      <AppIcon name="logs" :size="12" />
      <span>{{ changedFiles.length }} 个配置文件变更</span>
      <span class="add-text">+{{ totalAdded }}</span>
      <span class="del-text">−{{ totalRemoved }}</span>
      <span class="diff-hint">零写入预演</span>
    </div>
    <div v-for="(diff, index) in diffs" :key="`${diff.file || diff.desc}-${index}`" class="diff-file">
      <div class="diff-file-head">
        <AppBadge variant="outline" :tone="actionMeta(diff.action).tone">{{ actionMeta(diff.action).label }}</AppBadge>
        <AppPath v-if="diff.file" :value="diff.file" :max="54" />
        <span v-if="diff.desc && diff.file" class="diff-desc">{{ diff.desc }}</span>
        <span v-else-if="diff.desc" class="diff-desc grow">{{ diff.desc }}</span>
        <span v-if="diff.added || diff.removed" class="diff-counts num">
          <span class="add-text">+{{ diff.added || 0 }}</span>
          <span class="del-text">−{{ diff.removed || 0 }}</span>
        </span>
        <button
          v-if="diff.lines.length"
          type="button"
          class="diff-toggle"
          :aria-expanded="isOpen(index)"
          :aria-label="isOpen(index) ? '收起 Diff' : '展开 Diff'"
          @click="toggle(index)"
        >
          {{ isOpen(index) ? '收起' : '查看 Diff' }}
          <AppIcon name="arrowRight" :size="11" :class="{ rotated: isOpen(index) }" />
        </button>
      </div>
      <p v-if="diff.error" class="diff-error">{{ diff.error }}</p>
      <pre v-if="diff.lines.length && isOpen(index)" class="diff-body mono"><span
        v-for="(line, lineIndex) in diff.lines"
        :key="lineIndex"
        class="diff-line"
        :class="`is-${line.kind}`"
      >{{ linePrefix(line.kind) }}{{ line.text || ' ' }}</span></pre>
    </div>
  </div>
</template>

<style scoped>
.diff-preview { display: grid; gap: 6px; margin-top: 10px; }
.diff-summary { display: flex; align-items: center; gap: 7px; color: var(--text-secondary); font-size: 11px; }
.diff-hint { margin-left: auto; color: var(--text-muted); font-size: 10.5px; }
.diff-file { padding: 7px 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.diff-file-head { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; font-size: 11px; }
.diff-desc { min-width: 0; color: var(--text-secondary); overflow-wrap: anywhere; }
.diff-desc.grow { flex: 1; }
.diff-counts { display: inline-flex; gap: 5px; margin-left: auto; font-size: 10.5px; }
.diff-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-xs);
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 10.5px;
  cursor: pointer;
}
.diff-counts + .diff-toggle { margin-left: 0; }
.diff-toggle:hover { border-color: var(--accent); color: var(--accent); }
.diff-toggle svg { transition: transform var(--dur-fast) ease; }
.diff-toggle svg.rotated { transform: rotate(90deg); }
.add-text { color: var(--success); }
.del-text { color: var(--danger); }
.diff-error { margin: 5px 0 0; color: var(--danger); font-size: 11px; }
.diff-body {
  max-height: 260px;
  margin: 7px 0 0;
  padding: 6px 0;
  overflow: auto;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-xs);
  background: var(--bg-surface);
  font-size: 10.5px;
  line-height: 1.55;
}
.diff-line { display: block; padding: 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.diff-line.is-add { background: var(--success-soft); color: var(--success); }
.diff-line.is-del { background: var(--danger-soft); color: var(--danger); }
.diff-line.is-ctx { color: var(--text-muted); }
</style>
