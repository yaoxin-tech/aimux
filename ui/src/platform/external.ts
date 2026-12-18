import { router } from '@/router';
import { desktopInvoke, isTauriDesktop } from './desktop';

/**
 * Open an http(s) URL in the OS default browser.
 * Inside Tauri we hand off to the native shell so WebView2 never spawns an
 * unthemed child webview or navigates away from the SPA.
 */
export async function openExternal(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (isTauriDesktop()) {
    const ok = await desktopInvoke<boolean>('open_external_url', { url });
    if (ok) return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Open the help manual inside the app (never kicks the user out to the OS
 * browser). Accepts an optional section hash such as '#acp' or '#config'.
 * Tolerates direct `@click="openHelp"` bindings where Vue passes a MouseEvent.
 */
export async function openHelp(hash: string | Event = ''): Promise<void> {
  const section = typeof hash === 'string' ? hash.replace(/^#+/, '').trim() : '';
  try {
    await router.push({ path: '/help', hash: section ? `#${encodeURIComponent(section)}` : '' });
  } catch { /* duplicated navigation or aborted guard */ }
}
