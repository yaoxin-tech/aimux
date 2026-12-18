<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppIcon from '@/components/base/AppIcon.vue';

const props = withDefaults(defineProps<{
  value: unknown;
  depth?: number;
  expandDepth?: number;
  expandSignal?: number;
  expandTarget?: boolean;
}>(), {
  depth: 0,
  expandDepth: 1,
  expandSignal: 0,
  expandTarget: true,
});

const isContainer = computed(() => props.value !== null && typeof props.value === 'object');
const isArray = computed(() => Array.isArray(props.value));
const entries = computed<Array<[string, unknown]>>(() => {
  if (!isContainer.value) return [];
  if (isArray.value) return (props.value as unknown[]).map((item, index) => [String(index), item]);
  return Object.entries(props.value as Record<string, unknown>);
});

const collapsed = ref(props.depth >= props.expandDepth);
watch(() => props.expandSignal, () => {
  if (isContainer.value) collapsed.value = !props.expandTarget;
});

const valueKind = computed(() => {
  if (props.value === null || props.value === undefined) return 'null';
  return typeof props.value;
});
</script>

<template>
  <span class="json-node" :class="{ 'is-root': depth === 0 }">
    <template v-if="isContainer">
      <button
        v-if="entries.length"
        type="button"
        class="json-toggle"
        :aria-expanded="!collapsed"
        :aria-label="collapsed ? `展开${isArray ? '数组' : '对象'}（${entries.length} 项）` : `折叠${isArray ? '数组' : '对象'}`"
        @click="collapsed = !collapsed"
      >
        <AppIcon name="chevron-right" :size="11" :class="{ rotated: !collapsed }" />
      </button>
      <span v-else class="json-toggle-spacer" />
      <span class="json-bracket">{{ isArray ? '[' : '{' }}</span>
      <template v-if="collapsed">
        <span v-if="entries.length" class="json-preview">… {{ entries.length }} 项</span>
        <span class="json-bracket">{{ isArray ? ']' : '}' }}</span>
      </template>
      <template v-else>
        <div v-if="entries.length" class="json-children">
          <div v-for="([key, child], index) in entries" :key="key" class="json-entry">
            <span class="json-key">{{ isArray ? key : `"${key}"` }}</span>
            <span class="json-colon">: </span>
            <JsonContextTree
              :value="child"
              :depth="depth + 1"
              :expand-depth="expandDepth"
              :expand-signal="expandSignal"
              :expand-target="expandTarget"
            />
            <span v-if="index < entries.length - 1" class="json-comma">,</span>
          </div>
        </div>
        <span class="json-bracket">{{ isArray ? ']' : '}' }}</span>
      </template>
    </template>
    <span v-else-if="valueKind === 'string'" class="json-string">"{{ value }}"</span>
    <span v-else-if="valueKind === 'number'" class="json-number">{{ value }}</span>
    <span v-else-if="valueKind === 'boolean'" class="json-boolean">{{ String(value) }}</span>
    <span v-else class="json-null">null</span>
  </span>
</template>

<style scoped>
.json-node { font-family: var(--font-mono); font-size: 11.5px; line-height: 1.65; }
.json-toggle {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 14px;
  margin-right: 2px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  vertical-align: -2px;
  cursor: pointer;
}
.json-toggle:hover { background: var(--bg-hover); color: var(--accent); }
.json-toggle svg { transition: transform var(--dur-fast) ease; }
.json-toggle svg.rotated { transform: rotate(90deg); }
.json-toggle-spacer { display: inline-block; width: 16px; }
.json-bracket { color: var(--text-secondary); font-weight: 600; }
.json-preview { padding: 0 4px; color: var(--text-muted); font-size: 10.5px; }
.json-children { display: grid; padding-left: 16px; border-left: 1px dashed var(--border-default); margin-left: 6px; }
.json-entry { min-width: 0; overflow-wrap: anywhere; }
.json-key { color: var(--text-primary); }
.json-colon, .json-comma { color: var(--text-muted); }
.json-string { color: var(--success); }
.json-number { color: var(--accent); }
.json-boolean { color: var(--warning); }
.json-null { color: var(--text-muted); font-style: italic; }
</style>
