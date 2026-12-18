<script setup lang="ts">
import { computed, ref } from 'vue';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useToast } from '@/composables/useToast';
import { isTauriDesktop, restartDesktopDashboard } from '@/platform/desktop';
import { openHelp } from '@/platform/external';
import { connectionState, retryConnection } from '@/stores/connection';
import { copyText } from '@/utils/format';

const toast = useToast();
const seconds = computed(() => Math.ceil(connectionState.retryInMs / 1000));
const desktop = isTauriDesktop();
const restarting = ref(false);
const origin = typeof window !== 'undefined' && window.location?.origin
  ? window.location.origin
  : 'http://127.0.0.1:4783';

async function copyCommand() {
  const ok = await copyText('aimux dashboard --no-open');
  if (ok) toast.success('启动命令已复制', '在终端运行后，面板会自动重连');
}

function restartService() {
  if (restarting.value) return;
  restarting.value = true;
  restartDesktopDashboard();
  window.setTimeout(() => { restarting.value = false; }, 3000);
}
</script>

<template>
  <section v-if="!connectionState.online" class="card conn-card" role="alert">
    <span class="conn-icon"><AppIcon name="alert" :size="18" /></span>
    <div class="conn-copy">
      <strong>本地管理接口未连接</strong>
      <p>
        无法访问 <code class="mono">{{ origin }}</code>，页面数据暂时无法刷新。宿主中已安装的插件不受影响，仍会独立运行。
        <span aria-hidden="true">
          <template v-if="connectionState.checking">正在尝试重连…</template>
          <template v-else>{{ seconds }} 秒后自动重试（第 {{ connectionState.failures }} 次）。</template>
        </span>
      </p>
    </div>
    <div class="conn-actions">
      <AppButton v-if="desktop" size="sm" variant="primary" :loading="restarting" @click="restartService">
        <AppIcon v-if="!restarting" name="refresh" :size="13" />
        重启本地服务
      </AppButton>
      <AppButton size="sm" :variant="desktop ? 'secondary' : 'primary'" :loading="connectionState.checking" @click="retryConnection">
        立即重连
      </AppButton>
      <AppButton size="sm" @click="copyCommand">复制启动命令</AppButton>
      <AppButton size="sm" variant="ghost" @click="openHelp('#faq')">排查帮助</AppButton>
    </div>
  </section>
</template>

<style scoped>
.conn-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  padding: 12px 14px;
  border-color: color-mix(in srgb, var(--warning) 35%, var(--border-default));
  background: color-mix(in srgb, var(--warning-soft) 55%, var(--bg-surface));
}
.conn-icon { display: grid; place-items: center; width: 30px; height: 30px; flex: 0 0 auto; border-radius: 50%; background: var(--warning-soft); color: var(--warning); }
.conn-copy { min-width: 0; flex: 1; }
.conn-copy strong { font-size: 13px; }
.conn-copy p { margin: 2px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
.conn-copy code { font-size: 11px; }
.conn-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-shrink: 0; }
@media (max-width: 720px) { .conn-card { align-items: flex-start; flex-wrap: wrap; } .conn-actions { width: 100%; justify-content: flex-end; } }
</style>
