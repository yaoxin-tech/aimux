<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import { usePreferencesStore, type ThemeMode } from '@/stores/preferences';
import AppDialog from '@/components/base/AppDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppToastHost from '@/components/base/AppToastHost.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppStatusBar from '@/components/composed/AppStatusBar.vue';
import AppConfirmHost from '@/components/composed/AppConfirmHost.vue';
import ClipboardBanner from '@/components/composed/ClipboardBanner.vue';
import CommandPalette from '@/components/composed/CommandPalette.vue';
import ConnectionBanner from '@/components/composed/ConnectionBanner.vue';
import DragInstallOverlay from '@/components/composed/DragInstallOverlay.vue';
import OnboardingDialog from '@/components/composed/OnboardingDialog.vue';
import QuickLauncher from '@/components/composed/QuickLauncher.vue';
import TaskCenter from '@/components/composed/TaskCenter.vue';
import WindowControls from '@/components/composed/WindowControls.vue';
import { useClipboardDetect } from '@/composables/useClipboardDetect';
import { useDeepLinks } from '@/composables/useDeepLinks';
import { useDragInstall } from '@/composables/useDragInstall';
import { shouldShowOnboarding } from '@/composables/useOnboarding';
import { useBuiltinSync } from '@/composables/useBuiltinSync';
import { useTrayAlerts } from '@/composables/useTrayAlerts';
import { controlDesktopWindow, getDesktopInfo, isTauriDesktop } from '@/platform/desktop';
import { blockingModalCount, hasBlockingModal } from '@/platform/overlayStack';
import { getLastSeenVersion, setLastSeenVersion } from '@/platform/uiState';
import { G_SHORTCUT_SUMMARY, G_TARGETS, NAV_GROUPS, matchNavItem, prefetchRoute } from '@/navigation';
import { connectionState } from '@/stores/connection';
import { updateState } from '@/stores/update';

const route = useRoute();
const router = useRouter();
const preferences = usePreferencesStore();
const paletteOpen = ref(false);
const quickOpen = ref(false);
const onboardingOpen = ref(false);
const whatsNewOpen = ref(false);
const whatsNewVersion = ref('');
const whatsNewNotes = ref<string[]>([]);
const whatsNewSync = ref({ records: 0, plugins: 0 });
const { syncing: syncingBuiltins, syncBuiltins } = useBuiltinSync();

interface NoteSegment { text: string; bold?: boolean; code?: boolean }

/** Render inline **bold** and `code` from CHANGELOG notes without v-html. */
function formatNoteSegments(note: string): NoteSegment[] {
  const segments: NoteSegment[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  for (const match of note.matchAll(re)) {
    const idx = match.index ?? 0;
    if (idx > last) segments.push({ text: note.slice(last, idx) });
    const token = match[0];
    if (token.startsWith('**')) segments.push({ text: token.slice(2, -2), bold: true });
    else segments.push({ text: token.slice(1, -1), code: true });
    last = idx + token.length;
  }
  if (last < note.length) segments.push({ text: note.slice(last) });
  return segments.length ? segments : [{ text: note }];
}
const launcherShortcut = ref('Alt+Space');
const pendingG = ref(false);
const isScrolled = ref(false);
const contentEl = ref<HTMLElement | null>(null);
const activePluginName = ref('');
let gTimer: ReturnType<typeof setTimeout> | undefined;

const desktop = isTauriDesktop();
const isLauncherPage = computed(() => route.name === 'launcher');
const isCollapsed = computed(() => preferences.sidebarCollapsed);

function onTopbarDblClick(event: MouseEvent) {
  if (!desktop) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, a, input, select, textarea, .win-controls, [role="group"]')) return;
  void controlDesktopWindow('toggle-maximize');
}

useTrayAlerts();
useDeepLinks();
const { candidate: clipboardCandidate, dismiss: dismissClipboard, consume: consumeClipboard } = useClipboardDetect();
const { dragState } = useDragInstall((url) => {
  void router.push(url ? `/plugins?tab=market&repo=${encodeURIComponent(url)}` : '/plugins');
});

async function checkPostUpgrade() {
  if (shouldShowOnboarding()) return;
  try {
    const settings = await dashboardApi.settings();
    const current = settings.meta.version;
    const seen = getLastSeenVersion();
    if (seen === current) return;
    // First-ever launch goes through Onboarding instead of stacking dialogs.
    if (!seen) {
      setLastSeenVersion(current);
      return;
    }
    const notes = settings.releaseNotes?.length
      ? settings.releaseNotes
      : ['已升级至最新版本，插件、宿主配置与数据目录均完整保留。'];
    let sync = { records: 0, plugins: 0 };
    try {
      const overview = await dashboardApi.overview();
      sync = {
        records: overview.sync?.builtinRecords ?? 0,
        plugins: overview.sync?.builtinPlugins ?? 0,
      };
    } catch { /* keep default sync counts */ }
    // Wait until any open modal closes so we never cover an active form/onboarding.
    if (hasBlockingModal() || onboardingOpen.value || paletteOpen.value || quickOpen.value) {
      pendingWhatsNew.value = { version: current, notes, sync };
      return;
    }
    showWhatsNew(current, notes, sync);
  } catch { /* non-blocking */ }
}

const pendingWhatsNew = ref<{ version: string; notes: string[]; sync: { records: number; plugins: number } } | null>(null);

function showWhatsNew(version: string, notes: string[], sync: { records: number; plugins: number }) {
  setLastSeenVersion(version);
  whatsNewVersion.value = version;
  whatsNewNotes.value = notes;
  whatsNewSync.value = sync;
  whatsNewOpen.value = true;
}

watch([onboardingOpen, paletteOpen, quickOpen], ([onb, pal, qck]) => {
  if (!onb && !pal && !qck && pendingWhatsNew.value && !hasBlockingModal()) {
    const pending = pendingWhatsNew.value;
    pendingWhatsNew.value = null;
    showWhatsNew(pending.version, pending.notes, pending.sync);
  }
});

async function syncBuiltinsFromWhatsNew() {
  const ok = await syncBuiltins();
  if (ok) {
    whatsNewSync.value = { records: 0, plugins: 0 };
    whatsNewOpen.value = false;
    window.dispatchEvent(new CustomEvent('aimux:refresh'));
  }
}

const themes: Array<{ value: ThemeMode; label: string; icon: string }> = [
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'dark', label: '深色', icon: 'moon' },
  { value: 'auto', label: '跟随系统', icon: 'monitor' },
];

const currentItem = computed(() => matchNavItem(route.path, activePluginName.value));
const hasUpdate = computed(() => updateState.desktop.hasUpdate || Boolean(updateState.latest && updateState.current && updateState.latest !== updateState.current));

const contentMaxWidth = computed(() => {
  if (preferences.contentWidth === 'fluid') return 'none';
  return preferences.contentWidth === '1440' ? '1440px' : '1200px';
});

function isTypingTarget(target: EventTarget | null): boolean {
  return Boolean((target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

function resetG() {
  pendingG.value = false;
  if (gTimer) clearTimeout(gTimer);
}

function toggleQuickLauncher() {
  quickOpen.value = !quickOpen.value;
  paletteOpen.value = false;
  resetG();
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const mod = event.ctrlKey || event.metaKey;
  // Never punch through an open modal dialog/drawer.
  if (hasBlockingModal()) {
    if (event.key === 'Escape') resetG();
    return;
  }
  if (event.altKey && event.code === 'Space') {
    event.preventDefault();
    toggleQuickLauncher();
    return;
  }
  if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
    quickOpen.value = false;
    resetG();
    return;
  }
  if (mod && event.key.toLowerCase() === 'b') {
    event.preventDefault();
    preferences.toggleSidebar();
    resetG();
    return;
  }
  if (mod || event.altKey || paletteOpen.value || quickOpen.value) return;
  if (isTypingTarget(event.target)) {
    resetG();
    return;
  }
  if (event.key === 'Escape') {
    resetG();
    return;
  }

  const key = event.key.toLowerCase();
  if (pendingG.value) {
    event.preventDefault();
    const dest = G_TARGETS[key];
    resetG();
    if (dest) void router.push(dest);
    return;
  }
  if (key === 'g') {
    pendingG.value = true;
    gTimer = setTimeout(resetG, 1200);
  } else if (key === 'r') {
    event.preventDefault();
    window.dispatchEvent(new CustomEvent('aimux:refresh'));
  }
}

function onPointerDown() {
  if (pendingG.value) resetG();
}

function onContentScroll(event: Event) {
  isScrolled.value = (event.target as HTMLElement).scrollTop > 4;
}

watch(() => route.fullPath, async () => {
  resetG();
  if (contentEl.value) contentEl.value.scrollTop = 0;
  isScrolled.value = false;
  if (!route.path.startsWith('/plugin/')) activePluginName.value = '';
  await nextTick();
  // Move focus to main region on route change (unless user is typing in a persistent bar).
  if (!isTypingTarget(document.activeElement)) contentEl.value?.focus({ preventScroll: true });
});

function onPluginMeta(event: Event) {
  const detail = (event as CustomEvent<{ name?: string }>).detail;
  activePluginName.value = detail?.name || '';
}

function addClipboardRepo() {
  const match = consumeClipboard();
  if (match) void router.push(`/plugins?tab=market&repo=${encodeURIComponent(match.raw)}`);
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('aimux:open-quick-launcher', toggleQuickLauncher);
  window.addEventListener('aimux:plugin-meta', onPluginMeta);
  if (shouldShowOnboarding()) onboardingOpen.value = true;
  else void checkPostUpgrade();
  if (desktop && !isLauncherPage.value) {
    void getDesktopInfo().then((info) => {
      if (info?.launcherShortcut) launcherShortcut.value = info.launcherShortcut;
    });
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('aimux:open-quick-launcher', toggleQuickLauncher);
  window.removeEventListener('aimux:plugin-meta', onPluginMeta);
  if (gTimer) clearTimeout(gTimer);
});
</script>

<template>
  <RouterView v-if="isLauncherPage" />

  <div
    v-else
    class="app-shell"
    :class="{ collapsed: isCollapsed, 'rail-mode': preferences.sidebarMode === 'rail', 'is-scrolled': isScrolled, 'native-window': desktop }"
  >
    <a class="skip-link" href="#main-content" @click.prevent="contentEl?.focus()">跳到主内容</a>
    <aside class="sidebar">
      <div class="brand" :data-tauri-drag-region="desktop || undefined">
        <div class="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M6.6 8.04h6.72a3.96 3.96 0 0 1 0 7.92H6.6" stroke="white" stroke-width="2.7" stroke-linecap="round"/>
            <path d="M5.3 12h10.1" stroke="#67e8f9" stroke-width="2.4" stroke-linecap="round"/>
            <circle cx="12" cy="12" r="2.7" fill="#67e8f9" opacity="0.45"/>
            <circle cx="12" cy="12" r="1.9" fill="#ecfeff"/>
          </svg>
        </div>
        <div v-if="!isCollapsed" class="brand-copy">
          <strong>aimux</strong>
          <span>本地控制台</span>
        </div>
      </div>

      <nav class="main-nav" aria-label="主导航">
        <section v-for="group in NAV_GROUPS" :key="group.label" class="nav-group">
          <div v-if="!isCollapsed" class="nav-group-label">{{ group.label }}</div>
          <div v-else class="nav-group-divider" />
          <RouterLink
            v-for="item in group.items"
            :key="item.to"
            :to="item.to"
            custom
            v-slot="{ navigate }"
          >
            <!-- Use a button instead of <a href> so hovering/clicking sidebar items
                 never triggers the WebView2/browser bottom-left URL status bubble. -->
            <button
              type="button"
              class="nav-item"
              :class="{ 'router-link-exact-active': currentItem.to === item.to }"
              :data-label="item.label"
              :title="isCollapsed ? `${item.label} · ${item.caption}` : hasUpdate && item.to === '/maintenance' ? '有新版本可用' : item.caption"
              :aria-current="currentItem.to === item.to ? 'page' : undefined"
              @click="navigate($event)"
              @mouseenter="prefetchRoute(item.to)"
              @focusin="prefetchRoute(item.to)"
            >
              <span class="nav-indicator" />
              <AppIcon :name="item.icon" :size="16" class="nav-icon" />
              <span class="nav-label">{{ item.label }}</span>
              <span
                v-if="item.to === '/maintenance' && hasUpdate"
                class="nav-dot"
                role="status"
                aria-label="有新版本可用"
                title="有新版本可用"
              />
            </button>
          </RouterLink>
        </section>
      </nav>

      <div class="sidebar-footer">
        <div v-if="!isCollapsed" class="sidebar-note">
          <div class="note-title"><span class="status-dot" />插件独立运行</div>
          <p>关闭管理端不影响宿主已安装插件。</p>
        </div>
        <button
          type="button"
          class="collapse-btn"
          :title="isCollapsed ? '展开导航 (Ctrl+B)' : '收起导航 (Ctrl+B)'"
          :aria-label="isCollapsed ? '展开导航' : '收起导航'"
          @click="preferences.toggleSidebar()"
        >
          <AppIcon name="sidebar" :size="15" />
          <span v-if="!isCollapsed">收起导航</span>
        </button>
      </div>
    </aside>

    <div class="workspace">
      <header class="topbar" :data-tauri-drag-region="desktop || undefined" @dblclick="onTopbarDblClick">
        <div class="topbar-left">
          <button
            type="button"
            class="icon-btn mobile-sidebar-btn"
            title="切换侧边栏 (Ctrl+B)"
            aria-label="切换侧边栏"
            @click="preferences.toggleSidebar()"
          >
            <AppIcon name="sidebar" :size="16" />
          </button>
          <nav class="breadcrumb" aria-label="面包屑">
            <span>{{ currentItem.group }}</span>
            <span class="crumb-sep">/</span>
            <button
              v-if="route.path.startsWith('/plugin/')"
              type="button"
              class="crumb-link"
              @click="router.push('/plugins')"
            >{{ currentItem.label }}</button>
            <strong v-else>{{ currentItem.label }}</strong>
          </nav>
        </div>
        <div class="topbar-right">
          <button type="button" class="search-trigger" aria-label="打开命令面板" @click="paletteOpen = true">
            <AppIcon name="search" :size="13" />
            <span>搜索页面、插件与命令…</span>
            <kbd>Ctrl</kbd><span class="kbd-plus">+</span><kbd>K</kbd>
          </button>
          <button type="button" class="icon-btn quick-btn" :title="`快速唤起小窗 (${launcherShortcut})`" aria-label="快速唤起小窗" @click="quickOpen = true">
            <AppIcon name="zap" :size="15" />
          </button>
          <TaskCenter />
          <div
            class="runtime-pill"
            :class="{ offline: !connectionState.online }"
            :title="connectionState.online ? '本地回环服务运行中，数据不出本机' : '本地管理接口未连接，正在自动重连；已安装插件不受影响'"
          >
            <span class="status-dot" :class="{ offline: !connectionState.online }" />
            <span>{{ connectionState.online ? '本地管理面' : connectionState.checking ? '正在重连…' : '接口未连接' }}</span>
          </div>
          <div class="theme-switch" role="group" aria-label="界面主题">
            <button
              v-for="item in themes"
              :key="item.value"
              type="button"
              :class="{ active: preferences.theme === item.value }"
              :title="item.label"
              :aria-label="item.label"
              :aria-pressed="preferences.theme === item.value"
              @click="preferences.setTheme(item.value)"
            >
              <AppIcon :name="item.icon" :size="14" />
            </button>
          </div>
          <WindowControls v-if="desktop" />
        </div>
      </header>
      <main
        id="main-content"
        ref="contentEl"
        class="content"
        :style="{ maxWidth: contentMaxWidth }"
        tabindex="-1"
        @scroll.passive="onContentScroll"
      >
        <ConnectionBanner />
        <RouterView v-slot="{ Component }">
          <Transition name="route" mode="out-in">
            <component :is="Component" />
          </Transition>
        </RouterView>
      </main>
      <AppStatusBar />
    </div>

    <CommandPalette v-model="paletteOpen" />
    <AppToastHost />
    <ClipboardBanner v-if="clipboardCandidate && blockingModalCount === 0" :match="clipboardCandidate" @add="addClipboardRepo" @dismiss="dismissClipboard" />
    <Transition name="pop">
      <div v-if="quickOpen" class="quick-overlay" @mousedown.self="quickOpen = false">
        <QuickLauncher :active="quickOpen" @close="quickOpen = false" />
      </div>
    </Transition>
    <OnboardingDialog v-model="onboardingOpen" />
    <AppConfirmHost />
    <AppDialog v-model="whatsNewOpen" :title="`已升级至 v${whatsNewVersion}`" width="480px">
      <p class="whats-new-intro">本次更新内容：</p>
      <ul class="whats-new-list">
        <li v-for="note in whatsNewNotes" :key="note">
          <template v-for="(seg, i) in formatNoteSegments(note)" :key="i">
            <strong v-if="seg.bold">{{ seg.text }}</strong>
            <code v-else-if="seg.code" class="mono">{{ seg.text }}</code>
            <template v-else>{{ seg.text }}</template>
          </template>
        </li>
      </ul>
      <div v-if="whatsNewSync.records > 0" class="whats-new-sync" role="status">
        <strong>{{ whatsNewSync.plugins }} 个内置插件（{{ whatsNewSync.records }} 条宿主记录）配置待同步</strong>
        <p>插件代码已随客户端即时生效（下次触发即运行新版）；一键同步将把各宿主中的 Hook / 技能 / 配置重放至最新，已开着的终端会话需新开会话后加载新版 Hook。</p>
      </div>
      <p v-else class="whats-new-foot">已安装的插件与宿主配置不受影响，可继续独立运行。</p>
      <template #footer>
        <AppButton v-if="whatsNewSync.records > 0" variant="ghost" :disabled="syncingBuiltins" @click="whatsNewOpen = false">稍后再说</AppButton>
        <AppButton
          variant="primary"
          :loading="syncingBuiltins"
          @click="whatsNewSync.records > 0 ? syncBuiltinsFromWhatsNew() : (whatsNewOpen = false)"
        >{{ whatsNewSync.records > 0 ? '同步配置并开始使用' : '开始使用' }}</AppButton>
      </template>
    </AppDialog>
    <DragInstallOverlay v-if="dragState.active" :label="dragState.label" :busy="dragState.busy" />
    <Transition name="fade">
      <div v-if="pendingG" class="g-hint card">跳转到… <kbd>G</kbd> + 目标键（{{ G_SHORTCUT_SUMMARY }} / Esc 取消）</div>
    </Transition>
  </div>
</template>

<style scoped>
.app-shell {
  display: grid;
  grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  transition: grid-template-columns var(--dur-base) var(--ease-out);
}
.app-shell.collapsed { grid-template-columns: var(--sidebar-collapsed) minmax(0, 1fr); }
.app-shell.rail-mode { grid-template-columns: var(--sidebar-rail) minmax(0, 1fr); }
.rail-mode .sidebar { padding-left: 8px; padding-right: 8px; }

.skip-link {
  position: fixed;
  top: -48px;
  left: 16px;
  z-index: var(--z-drag);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--accent-solid);
  color: #fff;
  font-size: 12px;
  transition: top var(--dur-fast) ease;
}
.skip-link:focus { top: 12px; color: #fff; }

.sidebar {
  position: relative;
  z-index: var(--z-sidebar);
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 12px 10px 10px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-default);
}
.brand { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 8px; }
.brand-mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  border-radius: 7px;
  background: var(--brand-gradient);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 22%), 0 2px 6px rgb(79 70 229 / 28%);
}
.brand-copy { display: flex; align-items: baseline; gap: 7px; line-height: 1.2; white-space: nowrap; }
.brand-copy strong { font-size: 15px; font-weight: 700; letter-spacing: -0.02em; }
.brand-copy span { color: var(--text-muted); font-size: 11px; }

.main-nav { display: flex; flex: 1; flex-direction: column; gap: 14px; min-height: 0; margin-top: 18px; overflow-y: auto; overflow-x: hidden; }
.nav-group { display: grid; gap: 1px; }
.nav-group-label {
  padding: 0 10px 5px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.nav-group-divider { height: 1px; margin: 2px 8px 5px; background: var(--border-default); }

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: var(--nav-h);
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--dur-fast) ease, color var(--dur-fast) ease;
}
.nav-item:hover { background: var(--bg-hover); color: var(--text-primary); }
.nav-item.router-link-exact-active { background: var(--bg-active); color: var(--accent); font-weight: 600; }
.nav-indicator {
  position: absolute;
  left: -10px;
  top: 7px;
  bottom: 7px;
  width: 2.5px;
  border-radius: 0 3px 3px 0;
  background: transparent;
}
.router-link-exact-active .nav-indicator { background: var(--accent); }
.nav-icon { opacity: 0.85; }
.router-link-exact-active .nav-icon { opacity: 1; }
.nav-dot { width: 7px; height: 7px; flex: 0 0 auto; margin-left: auto; border-radius: 50%; background: var(--warning); box-shadow: 0 0 0 3px var(--warning-soft); }
.collapsed .nav-dot { position: absolute; top: 4px; right: 6px; margin: 0; }

/* Collapsed rail: floating label on hover and keyboard focus */
.collapsed .nav-item::after {
  content: attr(data-label);
  position: absolute;
  left: calc(100% + 12px);
  top: 50%;
  z-index: var(--z-popover);
  transform: translateY(-50%) translateX(-4px);
  padding: 4px 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  color: var(--text-primary);
  font-size: 11.5px;
  font-weight: 500;
  box-shadow: var(--shadow-popover);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.collapsed .nav-item:hover::after,
.collapsed .nav-item:focus-visible::after { opacity: 1; transform: translateY(-50%) translateX(0); }

.sidebar-footer { display: grid; gap: 6px; margin-top: auto; padding-top: 10px; flex-shrink: 0; }
.sidebar-note {
  padding: 9px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}
.note-title { display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; }
.sidebar-note p { margin: 3px 0 0; color: var(--text-muted); font-size: 11px; line-height: 1.45; }
.status-dot { width: 6px; height: 6px; flex: 0 0 auto; border-radius: 50%; background: var(--success-dot); box-shadow: 0 0 0 3px color-mix(in srgb, var(--success-dot) 16%, transparent); }

.collapse-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font-size: 11.5px;
  cursor: pointer;
}
.collapse-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.collapsed .brand { padding: 0; justify-content: center; }
.collapsed .nav-item { justify-content: center; padding: 0; }
.collapsed .nav-label { display: none; }
.collapsed .nav-indicator { left: -10px; }
.collapsed .collapse-btn { justify-content: center; padding: 0; }

.workspace { min-width: 0; height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; container-type: inline-size; }
.topbar {
  position: relative;
  z-index: var(--z-sticky);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: var(--topbar-height);
  flex-shrink: 0;
  padding: 0 12px 0 20px;
  background: var(--bg-topbar, color-mix(in srgb, var(--bg-page) 88%, transparent));
  border-bottom: 1px solid transparent;
  transition: border-color var(--dur-base) ease, background-color var(--dur-base) ease, box-shadow var(--dur-base) ease;
}
.is-scrolled .topbar {
  border-bottom-color: var(--border-default);
  background: color-mix(in srgb, var(--bg-surface) 92%, transparent);
  box-shadow: 0 2px 10px rgb(15 23 42 / 4%);
}
.topbar-left, .topbar-right { display: flex; align-items: center; gap: 8px; min-width: 0; -webkit-app-region: no-drag; }
.topbar-left { flex: 1; }
.mobile-sidebar-btn { display: none !important; }
.icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.icon-btn:hover { background: var(--bg-hover); color: var(--text-primary); border-color: var(--border-default); }
.breadcrumb { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 12px; color: var(--text-muted); white-space: nowrap; overflow: hidden; }
.breadcrumb strong { color: var(--text-primary); font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.crumb-link { padding: 2px 0; border: 0; background: transparent; color: var(--text-primary); font-size: 12px; font-weight: 600; cursor: pointer; overflow: hidden; text-overflow: ellipsis; }
.crumb-link:hover { color: var(--accent); }
.crumb-sep { opacity: 0.5; }

.search-trigger {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 26px;
  padding: 0 8px 0 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color var(--dur-fast) ease, color var(--dur-fast) ease;
}
.search-trigger:hover { border-color: var(--border-strong); color: var(--text-secondary); }
kbd {
  padding: 0 4px;
  border: 1px solid var(--border-default);
  border-radius: 3px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-family: var(--font-sans);
  font-size: 9.5px;
  line-height: 15px;
}

.runtime-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 11px;
  white-space: nowrap;
}
.runtime-pill.offline {
  border-color: color-mix(in srgb, var(--warning) 35%, var(--border-default));
  background: var(--warning-soft);
  color: var(--warning);
}
.status-dot.offline {
  background: var(--warning);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--warning) 18%, transparent);
  animation: pulse-dot 1.4s ease-in-out infinite;
}
@keyframes pulse-dot { 50% { opacity: 0.45; } }
.theme-switch {
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
}
.theme-switch button {
  display: grid;
  place-items: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.theme-switch button:hover { color: var(--text-primary); }
.theme-switch button.active { background: var(--bg-subtle); color: var(--text-primary); box-shadow: var(--shadow-card); }

.content {
  width: 100%;
  max-width: 1200px;
  min-height: 0;
  margin: 0 auto;
  padding: 24px 28px 48px;
  flex: 1;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  outline: none;
}

.quick-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-palette);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 14vh 16px 24px;
  background: rgb(5 8 14 / 42%);
}

.g-hint {
  position: fixed;
  bottom: calc(var(--statusbar-height) + 16px);
  left: 50%;
  z-index: var(--z-hint);
  transform: translateX(-50%);
  max-width: min(680px, calc(100vw - 24px));
  padding: 8px 12px;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-popover);
  color: var(--text-secondary);
  font-size: 11.5px;
  line-height: 1.6;
}
.whats-new-intro { margin: 0 0 8px; color: var(--text-secondary); font-size: 12.5px; }
.whats-new-list { margin: 0; padding-left: 18px; display: grid; gap: 6px; font-size: 12.5px; line-height: 1.6; }
.whats-new-list strong { font-weight: 600; color: var(--text-primary); }
.whats-new-list code { padding: 0 4px; border-radius: 3px; background: var(--bg-subtle); font-size: 11.5px; }
.kbd-plus { color: var(--text-muted); font-size: 10px; }
.whats-new-foot { margin: 12px 0 0; color: var(--text-muted); font-size: 11.5px; }
.whats-new-sync {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--info) 30%, var(--border-default));
  border-radius: var(--radius-sm);
  background: var(--info-soft);
}
.whats-new-sync strong { font-size: 12.5px; font-weight: 600; color: var(--text-primary); }
.whats-new-sync p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.55; }
.fade-enter-active, .fade-leave-active { transition: opacity var(--dur-fast) ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

/* Adapt to workspace width (not viewport width) so expanded sidebar at 960px never overflows */
@container (max-width: 840px) {
  .search-trigger span, .search-trigger kbd, .runtime-pill { display: none; }
  .search-trigger { width: 28px; padding: 0; justify-content: center; }
}
@container (max-width: 620px) {
  .quick-btn { display: none; }
}
@media (max-width: 760px) {
  .app-shell, .app-shell.collapsed { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
  .sidebar { height: auto; padding: 10px 12px 8px; gap: 8px; border-right: 0; border-bottom: 1px solid var(--border-default); }
  .brand { min-height: 30px; padding: 0 2px; }
  .main-nav { flex: 0 0 auto; flex-direction: row; gap: 4px; margin-top: 0; padding-bottom: 4px; overflow-x: auto; scrollbar-width: none; mask-image: linear-gradient(90deg, #000 0%, #000 calc(100% - 24px), transparent 100%); }
  .main-nav::-webkit-scrollbar { display: none; }
  .nav-group { display: flex; gap: 2px; }
  .nav-group-label, .nav-group-divider, .sidebar-footer, .nav-indicator { display: none; }
  .nav-item, .collapsed .nav-item { height: 32px; padding: 0 10px; justify-content: flex-start; }
  .collapsed .nav-item::after { display: none; }
  .collapsed .nav-label { display: inline; }
  .nav-icon { display: none; }
  .topbar { padding: 0 12px; }
  .mobile-sidebar-btn { display: grid !important; }
  .content { padding: 18px 14px 36px; }
}
</style>
