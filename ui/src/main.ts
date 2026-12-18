import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import { usePreferencesStore } from './stores/preferences';
import { isTauriDesktop, startAppModeHeartbeat } from './platform/desktop';
import './design/tokens.css';
import './design/base.css';
import './design/settings.css';

startAppModeHeartbeat();
if (isTauriDesktop()) document.documentElement.setAttribute('data-desktop', 'true');

const app = createApp(App);
const pinia = createPinia();
app.use(pinia);
app.use(router);

const preferences = usePreferencesStore(pinia);
preferences.applyAll();

async function bootstrap() {
  // Hydrate native `ui-prefs.json` before first mount in the desktop shell so
  // theme, sidebar mode, and onboarding flag match the previous session with
  // no light-theme flash. Bound the wait so a broken IPC can never hang boot.
  if (isTauriDesktop()) {
    await Promise.race([
      preferences.initDesktopPrefs(),
      new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
    ]);
  }
  app.mount('#app');
}

void bootstrap();
