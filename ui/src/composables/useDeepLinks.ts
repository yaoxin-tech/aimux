import { onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useToast } from '@/composables/useToast';

export interface DeepLinkDetail {
  action: string;
  page?: string;
  repo?: string;
  plugin?: string;
  host?: string;
}

/** Handle `aimux://install?repo=...&plugin=...&host=...` and `aimux://open?page=...`. */
export function useDeepLinks() {
  const router = useRouter();
  const toast = useToast();

  function onDeepLink(event: Event) {
    const detail = (event as CustomEvent<DeepLinkDetail>).detail;
    if (!detail || typeof detail !== 'object') return;
    if (detail.action === 'page' && detail.page) {
      const to = detail.page === 'overview' ? '/' : `/${detail.page}`;
      void router.push(to);
      return;
    }
    if (detail.action === 'install') {
      const params = new URLSearchParams({ tab: 'market' });
      if (detail.repo) params.set('repo', detail.repo);
      if (detail.plugin) params.set('install', detail.plugin);
      if (detail.host) params.set('host', detail.host);
      void router.push(`/plugins?${params.toString()}`);
      toast.info('已接收浏览器唤起请求', detail.plugin ? `准备安装 ${detail.plugin}` : '请在仓库市场确认添加');
    }
  }

  onMounted(() => window.addEventListener('aimux:deeplink', onDeepLink));
  onBeforeUnmount(() => window.removeEventListener('aimux:deeplink', onDeepLink));
}
