<script setup lang="ts">
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';

withDefaults(defineProps<{
  records: number;
  plugins: number;
  version?: string;
  busy?: boolean;
  embedded?: boolean;
}>(), {
  version: '',
  busy: false,
  embedded: false,
});

defineEmits<{ sync: [] }>();
</script>

<template>
  <section v-if="records > 0" :class="embedded ? 'sync-embedded' : 'card sync-banner'" role="status" aria-label="内置插件配置待同步">
    <span class="sync-icon"><AppIcon name="refresh" :size="15" /></span>
    <div class="sync-copy">
      <strong>内置插件配置待同步<template v-if="version && !embedded"> · 客户端 v{{ version }}</template></strong>
      <p>
        <template v-if="!embedded">插件代码已随客户端升级即时生效；</template>{{ plugins }} 个内置插件（{{ records }} 条宿主记录）的 Hook / 技能 / 配置尚未重放。
        同步后新开会话即可加载新版 Hook。
      </p>
    </div>
    <AppButton variant="primary" size="sm" :loading="busy" @click="$emit('sync')">
      <AppIcon v-if="!busy" name="refresh" :size="13" />
      一键同步内置配置
    </AppButton>
  </section>
</template>

<style scoped>
.sync-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-color: color-mix(in srgb, var(--info) 32%, var(--border-default));
  background: color-mix(in srgb, var(--info-soft) 55%, var(--bg-surface));
}
.sync-embedded {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 0;
}
.sync-embedded + .sync-embedded,
.sync-embedded + .todo-row {
  border-top: 1px solid var(--border-default);
}
.sync-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  background: var(--info-soft);
  color: var(--info);
}
.sync-copy { flex: 1; min-width: 0; }
.sync-copy strong { font-size: 13px; font-weight: 600; }
.sync-copy p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
@media (max-width: 720px) {
  .sync-banner, .sync-embedded { align-items: flex-start; flex-wrap: wrap; }
  .sync-banner .app-button, .sync-embedded .app-button { margin-left: 41px; }
}
</style>
