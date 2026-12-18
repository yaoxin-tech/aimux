import { onBeforeUnmount, onMounted } from 'vue';

/** Register a page loader so `R`, the command palette, and reconnect can refresh it in place. */
export function usePageRefresh(loader: () => void | Promise<void>) {
  const handler = () => {
    if (!document.hidden) void loader();
  };
  onMounted(() => window.addEventListener('aimux:refresh', handler));
  onBeforeUnmount(() => window.removeEventListener('aimux:refresh', handler));
}
