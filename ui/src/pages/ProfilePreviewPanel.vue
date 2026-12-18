<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProfileDiffItem, ProfilePreviewResult } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useHostLabels } from '@/composables/useHostLabels';

const props = withDefaults(defineProps<{
  preview: ProfilePreviewResult | null;
  loading?: boolean;
  error?: string;
  pluginReplay?: boolean;
}>(), {
  loading: false,
  error: '',
  pluginReplay: true,
});

const { hostLabel } = useHostLabels();
const expanded = ref<Record<string, boolean>>({ skills: true, prompts: false, mcp: false, repos: false, plugins: true });

type SectionKey = 'skills' | 'prompts' | 'mcp' | 'repos' | 'plugins';

const sections = computed<Array<{
  key: SectionKey;
  label: string;
  items: ProfileDiffItem[];
  counts: Array<{ text: string; tone: 'success' | 'warning' | 'neutral' | 'danger' | 'info' }>;
}>>(() => {
  const p = props.preview;
  if (!p?.changes || !p.summary) return [];
  const s = p.summary;
  const c = p.changes;
  return [
    {
      key: 'skills',
      label: '技能',
      items: c.skills || [],
      counts: [
        { text: `新增 ${s.skills.create}`, tone: 'success' },
        { text: `覆盖 ${s.skills.overwrite}`, tone: s.skills.overwrite ? 'warning' : 'neutral' },
        { text: `不变 ${s.skills.unchanged}`, tone: 'neutral' },
      ],
    },
    {
      key: 'prompts',
      label: '提示词',
      items: c.prompts || [],
      counts: [
        { text: `新增 ${s.prompts.create}`, tone: 'success' },
        { text: `覆盖 ${s.prompts.overwrite}`, tone: s.prompts.overwrite ? 'warning' : 'neutral' },
        { text: `不变 ${s.prompts.unchanged}`, tone: 'neutral' },
      ],
    },
    {
      key: 'mcp',
      label: 'MCP',
      items: c.mcp || [],
      counts: [
        { text: `新增 ${s.mcp.create}`, tone: 'success' },
        { text: `覆盖 ${s.mcp.overwrite}`, tone: s.mcp.overwrite ? 'warning' : 'neutral' },
        { text: `不变 ${s.mcp.unchanged}`, tone: 'neutral' },
      ],
    },
    {
      key: 'repos',
      label: '仓库',
      items: c.repos || [],
      counts: [
        { text: `新增 ${s.repos.create}`, tone: 'success' },
        { text: `已存在 ${s.repos.unchanged}`, tone: 'neutral' },
      ],
    },
    {
      key: 'plugins',
      label: '插件安装记录',
      items: c.plugins || [],
      counts: [
        { text: `${props.pluginReplay ? '待安装' : '将列入待处理'} ${s.plugins.install}`, tone: s.plugins.install ? 'info' : 'neutral' },
        { text: `已安装 ${s.plugins.unchanged}`, tone: 'neutral' },
        { text: `受阻 ${s.plugins.blocked}`, tone: s.plugins.blocked ? 'danger' : 'neutral' },
      ],
    },
  ];
});

const totalChanges = computed(() => sections.value.reduce((sum, sec) => (
  sec.key === 'plugins'
    ? sum + (sec.items.filter((i) => i.action === 'install' || i.action === 'missing-in-registry' || i.action === 'invalid').length)
    : sum + sec.items.filter((i) => i.action !== 'unchanged').length
), 0));

const ACTION_META: Record<string, { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' | 'info' }> = {
  create: { label: '新增', tone: 'success' },
  overwrite: { label: '覆盖', tone: 'warning' },
  unchanged: { label: '不变', tone: 'neutral' },
  install: { label: '安装', tone: 'info' },
  'missing-in-registry': { label: '注册表缺失', tone: 'danger' },
  skipped: { label: '跳过接管项', tone: 'neutral' },
  invalid: { label: '无效记录', tone: 'danger' },
};

function itemTitle(item: ProfileDiffItem): string {
  return item.name || item.id || item.url || '(未命名)';
}

function itemDetail(item: ProfileDiffItem, key: SectionKey): string {
  if (key === 'plugins') {
    const parts = [item.host ? hostLabel(item.host) : '', item.scope === 'project' ? '项目级' : '用户级'].filter(Boolean);
    return parts.join(' · ');
  }
  return item.kind || '';
}
</script>

<template>
  <div class="preview-panel">
    <p v-if="loading" class="preview-loading">正在计算与当前环境的差异…</p>
    <AppAlert v-else-if="error" tone="danger" title="无法生成变更预览" :description="error" />
    <template v-else-if="preview">
      <AppAlert v-if="preview.warnings?.length" tone="warning" title="兼容性提示">
        <ul class="warning-list">
          <li v-for="w in preview.warnings" :key="w">{{ w }}</li>
        </ul>
      </AppAlert>
      <p class="preview-lead">
        预计 <strong class="num">{{ totalChanges }}</strong> 项新增 / 覆盖 / 待处理变更；其余条目保持不变。所有配置写入前自动备份。
      </p>
      <div class="preview-sections">
        <div v-for="sec in sections" :key="sec.key" class="preview-sec">
          <button
            type="button"
            class="preview-sec-head"
            :aria-expanded="expanded[sec.key]"
            @click="expanded[sec.key] = !expanded[sec.key]"
          >
            <AppIcon name="chevron-right" :size="12" :class="{ rotated: expanded[sec.key] }" />
            <strong>{{ sec.label }}</strong>
            <span class="preview-chips">
              <AppBadge v-for="chip in sec.counts" :key="chip.text" variant="outline" :tone="chip.tone">{{ chip.text }}</AppBadge>
            </span>
          </button>
          <ul v-if="expanded[sec.key] && sec.items.length" class="diff-items">
            <li v-for="(item, idx) in sec.items" :key="`${itemTitle(item)}-${idx}`" :class="{ muted: item.action === 'unchanged' || item.action === 'skipped' }">
              <AppBadge variant="outline" :tone="ACTION_META[item.action]?.tone || 'neutral'">
                {{ ACTION_META[item.action]?.label || item.action }}
              </AppBadge>
              <span class="diff-name" :class="{ mono: sec.key === 'repos' || sec.key === 'plugins' }">{{ itemTitle(item) }}</span>
              <span v-if="itemDetail(item, sec.key)" class="diff-detail">
                {{ itemDetail(item, sec.key) }}
                <template v-if="item.kindChanged">（{{ item.kindChanged }}）</template>
              </span>
            </li>
          </ul>
          <p v-else-if="expanded[sec.key]" class="diff-empty">档案中不包含此类条目</p>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.preview-panel { display: grid; gap: 10px; margin-top: 12px; }
.preview-loading { margin: 0; color: var(--text-muted); font-size: 12px; }
.preview-lead { margin: 0; color: var(--text-secondary); font-size: 12px; }
.warning-list { margin: 0; padding-left: 16px; font-size: 12px; line-height: 1.7; }
.preview-sections { display: grid; gap: 6px; }
.preview-sec { border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); overflow: hidden; }
.preview-sec-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; padding: 7px 10px; border: 0; background: transparent; color: var(--text-primary); font-size: 12px; text-align: left; cursor: pointer; }
.preview-sec-head svg { transition: transform var(--dur-fast) ease; }
.preview-sec-head svg.rotated { transform: rotate(90deg); }
.preview-chips { display: inline-flex; flex-wrap: wrap; gap: 4px; margin-left: auto; }
.diff-items { display: grid; gap: 4px; max-height: 180px; margin: 0; padding: 6px 10px 8px 26px; overflow-y: auto; border-top: 1px solid var(--border-default); list-style: none; }
.diff-items li { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 11.5px; }
.diff-items li.muted { opacity: 0.65; }
.diff-name { color: var(--text-primary); overflow-wrap: anywhere; }
.diff-detail { color: var(--text-muted); font-size: 11px; }
.diff-empty { margin: 0; padding: 4px 10px 8px 26px; color: var(--text-muted); font-size: 11px; }
</style>
