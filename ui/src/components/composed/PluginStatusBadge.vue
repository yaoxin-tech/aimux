<script setup lang="ts">
import { computed } from 'vue';
import AppBadge from '@/components/base/AppBadge.vue';
import type { PluginState, Tone } from '@/api/types';

const props = defineProps<{ state: PluginState }>();
const meta = computed<Record<PluginState, { label: string; tone: Tone }>>(() => ({
  available: { label: '未安装', tone: 'neutral' },
  installed: { label: '已安装', tone: 'success' },
  disabled: { label: '已禁用', tone: 'neutral' },
  repair: { label: '需修复', tone: 'warning' },
}));
</script>

<template>
  <AppBadge :tone="meta[state].tone">{{ meta[state].label }}</AppBadge>
</template>
