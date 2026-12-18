<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { LogRow } from '@/api/types';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDrawer from '@/components/base/AppDrawer.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useOptionalRouter } from '@/composables/useUrlQuery';
import { useToast } from '@/composables/useToast';
import { copyText, formatFullDateTime, logLevelLabel } from '@/utils/format';
import { parseLogMessage, type LogSegment } from '@/utils/logTags';
import JsonContextTree from './JsonContextTree.vue';

const NON_PLUGIN_SOURCES = new Set([
  'installer', 'run', 'dashboard', 'acp-bridge', 'server', 'cli', 'update', 'repo',
]);

const props = withDefaults(defineProps<{
  modelValue: boolean;
  row: LogRow | null;
  index: number;
  total: number;
  retentionDays?: number;
}>(), {
  retentionDays: 7,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  prev: [];
  next: [];
  'filter-source': [src: string];
  'filter-level': [level: string];
  'filter-tag': [text: string];
}>();

const { router } = useOptionalRouter();
const toast = useToast();
const expandSignal = ref(0);
const expandTarget = ref(true);
const allExpanded = ref(true);

watch(() => props.row, () => {
  allExpanded.value = true;
  expandTarget.value = true;
  expandSignal.value += 1;
});

const segments = computed<LogSegment[]>(() => (
  props.row ? parseLogMessage(props.row.msg, props.row.src, props.row.extra) : []
));

const tags = computed(() => {
  const seen = new Set<string>();
  return segments.value.filter((seg) => {
    if (seg.type === 'text') return false;
    const key = `${seg.type}:${seg.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
});

const pluginId = computed(() => {
  const fromTag = tags.value.find((tag) => tag.type === 'plugin')?.text;
  if (fromTag) return fromTag;
  const fromExtra = props.row?.extra?.plugin;
  if (typeof fromExtra === 'string' && fromExtra) return fromExtra;
  const src = props.row?.src || '';
  if (src && !NON_PLUGIN_SOURCES.has(src) && !src.includes(':')) return src;
  return '';
});

const hostId = computed(() => {
  const fromTag = tags.value.find((tag) => tag.type === 'host')?.text;
  if (fromTag) return fromTag;
  const fromExtra = props.row?.extra?.host;
  return typeof fromExtra === 'string' ? fromExtra : '';
});

function toneFor(value: string) {
  return value === 'error' ? 'danger' : value === 'warn' ? 'warning' : value === 'debug' ? 'neutral' : 'info';
}

function toggleAllJson() {
  allExpanded.value = !allExpanded.value;
  expandTarget.value = allExpanded.value;
  expandSignal.value += 1;
}

async function copyJson() {
  if (!props.row?.extra) return;
  if (await copyText(JSON.stringify(props.row.extra, null, 2))) toast.success('结构化上下文已复制');
  else toast.error('复制失败');
}

async function copyRow() {
  if (!props.row) return;
  const text = `[${props.row.ts}] [${props.row.level.toUpperCase()}] ${props.row.src}: ${props.row.msg}${props.row.extra ? `\n${JSON.stringify(props.row.extra, null, 2)}` : ''}`;
  if (await copyText(text)) toast.success('日志已复制');
  else toast.error('复制失败');
}

function goMaintenance() {
  emit('update:modelValue', false);
  if (router) void router.push('/maintenance');
}
</script>

<template>
  <AppDrawer
    :model-value="modelValue"
    title="日志详情"
    :description="row ? `${formatFullDateTime(row.ts)} · ${row.src}` : ''"
    width="520px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="row" class="detail-body">
      <div class="detail-badges">
        <AppBadge variant="outline" :tone="toneFor(row.level)">{{ logLevelLabel(row.level) }}</AppBadge>
        <button type="button" class="filter-chip mono" @click="emit('filter-source', row.src)">仅看来源：{{ row.src }}</button>
        <button type="button" class="filter-chip" @click="emit('filter-level', row.level)">仅看级别：{{ logLevelLabel(row.level) }}</button>
      </div>

      <section class="detail-section quick-section" aria-label="快捷查看">
        <h3>快捷查看</h3>
        <div class="quick-links">
          <button
            type="button"
            class="quick-link"
            :disabled="!pluginId"
            :title="pluginId ? `在已加载日志中筛选插件 ${pluginId}` : '未识别到关联插件'"
            @click="pluginId && emit('filter-tag', pluginId)"
          >
            <AppIcon name="plugins" :size="13" />
            按此插件查看<span v-if="pluginId" class="mono quick-id">{{ pluginId }}</span>
          </button>
          <button
            type="button"
            class="quick-link"
            :disabled="!hostId"
            :title="hostId ? `在已加载日志中筛选宿主 ${hostId}` : '未识别到关联宿主'"
            @click="hostId && emit('filter-tag', hostId)"
          >
            <AppIcon name="hosts" :size="13" />
            按此宿主查看<span v-if="hostId" class="mono quick-id">{{ hostId }}</span>
          </button>
          <button type="button" class="quick-link" @click="goMaintenance">
            <AppIcon name="settings" :size="13" />
            日志保留设置<span class="quick-meta">当前 {{ retentionDays }} 天</span>
            <AppIcon name="arrowRight" :size="12" />
          </button>
        </div>
      </section>

      <section class="detail-section">
        <h3>完整内容</h3>
        <pre class="detail-msg">{{ row.msg }}</pre>
      </section>

      <section v-if="row.extra" class="detail-section">
        <div class="section-head-row">
          <h3>结构化上下文</h3>
          <div class="json-actions">
            <button type="button" class="mini-btn" @click="toggleAllJson">
              {{ allExpanded ? '全部折叠' : '全部展开' }}
            </button>
            <button type="button" class="mini-btn" @click="copyJson">
              <AppIcon name="copy" :size="11" />复制 JSON
            </button>
          </div>
        </div>
        <div class="detail-json">
          <JsonContextTree
            :value="row.extra"
            :expand-depth="2"
            :expand-signal="expandSignal"
            :expand-target="expandTarget"
          />
        </div>
      </section>

      <section class="detail-section">
        <h3>原始时间戳</h3>
        <code class="mono ts-code">{{ row.ts }}</code>
      </section>
    </div>
    <template #footer>
      <AppButton size="sm" :disabled="index <= 0" @click="emit('prev')"><AppIcon name="chevron-left" :size="13" />上一条</AppButton>
      <AppButton size="sm" :disabled="index < 0 || index >= total - 1" @click="emit('next')">下一条<AppIcon name="chevron-right" :size="13" /></AppButton>
      <div class="footer-spacer" />
      <AppButton size="sm" variant="primary" :disabled="!row" @click="copyRow">
        <AppIcon name="copy" :size="13" />复制日志
      </AppButton>
    </template>
  </AppDrawer>
</template>

<style scoped>
.detail-body { display: grid; gap: 16px; }
.detail-badges { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.filter-chip { padding: 2px 7px; border: 1px solid var(--border-default); border-radius: var(--radius-xs); background: var(--bg-subtle); color: var(--text-secondary); font-size: 11px; cursor: pointer; }
.filter-chip:hover { border-color: var(--accent); color: var(--accent); }
.detail-section h3 { margin: 0 0 6px; color: var(--text-muted); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
.section-head-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.section-head-row h3 { margin: 0; }
.json-actions { display: inline-flex; align-items: center; gap: 4px; }
.mini-btn { display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border: 1px solid var(--border-default); border-radius: var(--radius-xs); background: var(--bg-surface); color: var(--text-secondary); font-size: 10.5px; cursor: pointer; }
.mini-btn:hover { border-color: var(--accent); color: var(--accent); }
.detail-msg { margin: 0; padding: 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); font-size: 12px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.detail-json { max-height: 320px; padding: 10px 12px; overflow: auto; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.ts-code { color: var(--text-secondary); font-size: 11.5px; }
.quick-section { padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.quick-links { display: grid; gap: 4px; }
.quick-link {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.quick-link:hover:not(:disabled) { border-color: var(--border-default); background: var(--bg-surface); color: var(--accent); }
.quick-link:disabled { opacity: 0.5; cursor: default; }
.quick-id { margin-left: auto; color: var(--accent); font-size: 11px; }
.quick-meta { margin-left: auto; color: var(--text-muted); font-size: 11px; }
.footer-spacer { flex: 1; }
</style>
