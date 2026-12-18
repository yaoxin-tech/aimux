<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { SettingsResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import OnboardingDialog from '@/components/composed/OnboardingDialog.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { resetOnboarding } from '@/composables/useOnboarding';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast } from '@/composables/useToast';
import {
  getDesktopInfo,
  isTauriDesktop,
  openDesktopPath,
  setDesktopAutostart,
  setDesktopDeepLink,
  setDesktopLauncherShortcut,
  type DesktopInfo,
} from '@/platform/desktop';
import { openHelp } from '@/platform/external';
import { getClipboardIgnored, setClipboardIgnored } from '@/platform/uiState';
import { usePreferencesStore, type ContentWidth, type DensityMode, type MotionMode, type SidebarMode, type ThemeMode } from '@/stores/preferences';
import { copyDiagnostics } from '@/utils/diagnostics';
import { copyText as copyToClipboard } from '@/utils/format';

const preferences = usePreferencesStore();
const toast = useToast();
const desktop = isTauriDesktop();
const desktopInfo = ref<DesktopInfo | null>(null);
const deepLinkBusy = ref(false);
const deepLinkConfirmOpen = ref(false);
const recordingShortcut = ref(false);
const shortcutDraft = ref('');
const shortcutBusy = ref(false);
const shortcutError = ref('');
const recorderRef = ref<HTMLElement | null>(null);
const changeShortcutRef = ref<HTMLElement | null>(null);
const clipboardIgnored = ref<string[]>([...getClipboardIgnored()]);
const showIgnored = ref(false);
const autostartBusy = ref(false);
const onboardingOpen = ref(false);
const diagBusy = ref(false);
const settings = ref<SettingsResponse | null>(null);
const loading = ref(true);
const loadError = ref('');

const themeOptions: Array<{ value: ThemeMode; label: string; hint: string }> = [
  { value: 'light', label: '浅色', hint: '明亮纸面' },
  { value: 'dark', label: '深色', hint: '低亮工具风' },
  { value: 'auto', label: '自动', hint: '跟随系统' },
];

const densityOptions: Array<{ value: DensityMode; label: string; hint: string }> = [
  { value: 'comfortable', label: '舒适', hint: '默认行距' },
  { value: 'compact', label: '紧凑', hint: '更高信息密度' },
];

const widthOptions: Array<{ value: ContentWidth; label: string; hint: string }> = [
  { value: '1200', label: '标准', hint: '最大宽度 1200px' },
  { value: '1440', label: '宽屏', hint: '最大宽度 1440px' },
  { value: 'fluid', label: '全宽', hint: '占满可用宽度' },
];

const motionOptions: Array<{ value: MotionMode; label: string; hint: string }> = [
  { value: 'full', label: '完整', hint: '120–180ms 过渡与骨架微光' },
  { value: 'reduced', label: '减少', hint: '关闭过渡动画，跟随系统无障碍偏好' },
];

const sidebarOptions: Array<{ value: SidebarMode; label: string; hint: string }> = [
  { value: 'expanded', label: '展开', hint: '图标 + 分组文字（236px）' },
  { value: 'collapsed', label: '折叠', hint: '仅保留图标（72px）' },
  { value: 'rail', label: '窄栏', hint: '极窄纯图标（64px）' },
];

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    settings.value = await dashboardApi.settings();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

async function copyText(text: string) {
  const ok = await copyToClipboard(text);
  if (ok) toast.success('已复制到剪贴板', text);
  else toast.error('复制失败', '请手动选择文本复制');
}

function openDataDir() {
  const home = settings.value?.meta.home;
  if (!home) return;
  if (desktop) openDesktopPath(home);
  else void copyText(home);
}

function replayOnboarding() {
  resetOnboarding();
  onboardingOpen.value = true;
}

async function onCopyDiagnostics() {
  diagBusy.value = true;
  try {
    const ok = await copyDiagnostics();
    if (ok) toast.success('诊断信息已复制', '已自动隐藏本机用户名路径，可直接粘贴反馈问题');
    else toast.error('复制失败', '请检查剪贴板权限');
  } finally {
    diagBusy.value = false;
  }
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'CapsLock']);

function friendlyKey(event: KeyboardEvent): string | null {
  const code = event.code;
  if (code === 'Space') return 'Space';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const named: Record<string, string> = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End',
    PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete',
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  };
  return named[code] || null;
}

function onShortcutKeydown(event: KeyboardEvent) {
  if (!recordingShortcut.value) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    cancelRecording();
    return;
  }
  if (MODIFIER_KEYS.has(event.key)) return;
  const key = friendlyKey(event);
  if (!key) return;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Win');
  if (!parts.length) {
    shortcutError.value = '请至少按住 Ctrl、Alt、Shift 或 Win 中的一个修饰键';
    return;
  }
  shortcutError.value = '';
  shortcutDraft.value = [...parts, key].join('+');
}

async function startRecording() {
  recordingShortcut.value = true;
  shortcutError.value = '';
  shortcutDraft.value = desktopInfo.value?.launcherShortcut || 'Alt+Space';
  await nextTick();
  recorderRef.value?.focus();
}

function cancelRecording() {
  recordingShortcut.value = false;
  shortcutError.value = '';
  shortcutDraft.value = desktopInfo.value?.launcherShortcut || 'Alt+Space';
  void nextTick(() => changeShortcutRef.value?.querySelector('button')?.focus());
}

function unignoreClipboard(url: string) {
  const next = new Set(clipboardIgnored.value);
  next.delete(url);
  setClipboardIgnored(next);
  clipboardIgnored.value = [...next];
  toast.success('已恢复该链接的剪贴板提示', url);
}

function clearClipboardIgnored() {
  setClipboardIgnored([]);
  clipboardIgnored.value = [];
  showIgnored.value = false;
  toast.success('已清空剪贴板忽略列表', '之后复制仓库链接时会重新提示');
}

async function saveShortcut(value?: string) {
  const target = (value || shortcutDraft.value).trim();
  if (!target || shortcutBusy.value) return;
  shortcutBusy.value = true;
  shortcutError.value = '';
  try {
    const res = await setDesktopLauncherShortcut(target);
    if (!res) throw new Error('当前环境不支持修改全局快捷键');
    if (desktopInfo.value) {
      desktopInfo.value.launcherShortcut = res.shortcut;
      desktopInfo.value.launcherShortcutRegistered = res.registered;
      desktopInfo.value.launcherShortcutConflict = res.conflict || null;
    }
    shortcutDraft.value = res.shortcut;
    if (!res.ok) {
      // Keep the recorder open so the user can immediately press a non-conflicting combo.
      recordingShortcut.value = true;
      shortcutError.value = res.conflict || res.error || '快捷键注册失败，已保留原快捷键';
      toast.warning('快捷键未生效', shortcutError.value);
      return;
    }
    recordingShortcut.value = false;
    toast.success(`全局唤起快捷键已设为 ${res.shortcut}`, '新快捷键已在系统级注册，无需重启');
    void nextTick(() => changeShortcutRef.value?.querySelector('button')?.focus());
  } catch (err) {
    shortcutError.value = err instanceof Error ? err.message : '快捷键设置失败';
    toast.error('快捷键设置失败', shortcutError.value);
  } finally {
    shortcutBusy.value = false;
  }
}

async function toggleAutostart() {
  if (!desktopInfo.value || autostartBusy.value) return;
  const next = !desktopInfo.value.autostartEnabled;
  autostartBusy.value = true;
  try {
    const res = await setDesktopAutostart(next);
    if (!res?.ok) throw new Error(res?.error || '系统自启设置未生效');
    desktopInfo.value.autostartEnabled = res.enabled;
    toast.success(res.enabled ? '已开启开机自动启动' : '已关闭开机自动启动', res.enabled ? '登录 Windows 后将静默启动到系统托盘，不弹出主窗口' : '下次登录不再自动启动管理端');
  } catch (err) {
    toast.error('开机自启设置失败', err instanceof Error ? err.message : '请检查系统权限');
  } finally {
    autostartBusy.value = false;
  }
}

async function applyDeepLink(enabled: boolean) {
  deepLinkBusy.value = true;
  try {
    const actual = await setDesktopDeepLink(enabled);
    if (actual === null) throw new Error('当前环境不支持协议注册');
    if (desktopInfo.value) desktopInfo.value.deeplinkRegistered = actual;
    toast.success(actual ? '已注册 aimux:// 协议' : '已移除 aimux:// 协议', actual ? '浏览器中的 aimux:// 链接现在可直接唤起客户端' : '仅移除了当前用户下的协议项');
  } catch (err) {
    toast.error('协议设置失败', err instanceof Error ? err.message : '请重试');
  } finally {
    deepLinkBusy.value = false;
    deepLinkConfirmOpen.value = false;
  }
}

usePageRefresh(load);

onMounted(async () => {
  await load();
  if (desktop) {
    desktopInfo.value = await getDesktopInfo();
    shortcutDraft.value = desktopInfo.value?.launcherShortcut || 'Alt+Space';
  }
});
</script>

<template>
  <PageHeader title="设置" description="外观偏好、桌面集成与本机运行信息；偏好即时生效，系统级写入均需显式确认。" />

  <AppAlert v-if="loadError" tone="danger" title="加载失败" :description="loadError" />
  <AppSkeleton v-if="loading && !settings" variant="cards" :count="2" />

  <div v-else-if="settings" class="settings-stack">
    <section class="card group">
      <h2>外观</h2>
      <p class="group-desc">主题、密度与布局偏好保存在本机，即时生效。</p>
      <div class="theme-cards">
        <button
          v-for="item in themeOptions"
          :key="item.value"
          type="button"
          class="theme-card"
          :class="{ active: preferences.theme === item.value }"
          @click="preferences.setTheme(item.value)"
        >
          <span class="theme-preview" :data-theme="item.value"><i /><i /><i /></span>
          <strong>{{ item.label }}</strong>
          <small>{{ item.hint }}</small>
        </button>
      </div>
      <div class="pref-row">
        <div>
          <strong>界面密度</strong>
          <small>紧凑模式缩小行高与卡片留白，适合大数据量页面</small>
        </div>
        <div class="segmented" role="radiogroup" aria-label="界面密度">
          <button
            v-for="item in densityOptions"
            :key="item.value"
            type="button"
            role="radio"
            :aria-checked="preferences.density === item.value"
            :class="{ active: preferences.density === item.value }"
            :title="item.hint"
            @click="preferences.setDensity(item.value)"
          >{{ item.label }}</button>
        </div>
      </div>
      <div class="pref-row">
        <div>
          <strong>内容宽度</strong>
          <small>限制主内容区最大宽度，宽屏下保持可读行宽</small>
        </div>
        <div class="segmented" role="radiogroup" aria-label="内容宽度">
          <button
            v-for="item in widthOptions"
            :key="item.value"
            type="button"
            role="radio"
            :aria-checked="preferences.contentWidth === item.value"
            :class="{ active: preferences.contentWidth === item.value }"
            :title="item.hint"
            @click="preferences.setContentWidth(item.value)"
          >{{ item.label }}</button>
        </div>
      </div>
      <div class="pref-row">
        <div>
          <strong>侧边栏模式</strong>
          <small>支持展开、折叠与 64px 纯图标窄栏（快捷键 Ctrl+B 循环切换）</small>
        </div>
        <div class="segmented" role="radiogroup" aria-label="侧边栏模式">
          <button
            v-for="item in sidebarOptions"
            :key="item.value"
            type="button"
            role="radio"
            :aria-checked="preferences.sidebarMode === item.value"
            :class="{ active: preferences.sidebarMode === item.value }"
            :title="item.hint"
            @click="preferences.setSidebarMode(item.value)"
          >{{ item.label }}</button>
        </div>
      </div>
      <div class="pref-row">
        <div>
          <strong>动态效果</strong>
          <small>统一 120–180ms 微动效；选择「减少」可关闭动画并遵循系统设置</small>
        </div>
        <div class="segmented" role="radiogroup" aria-label="动态效果">
          <button
            v-for="item in motionOptions"
            :key="item.value"
            type="button"
            role="radio"
            :aria-checked="preferences.motion === item.value"
            :class="{ active: preferences.motion === item.value }"
            :title="item.hint"
            @click="preferences.setMotion(item.value)"
          >{{ item.label }}</button>
        </div>
      </div>
    </section>

    <section class="card group" :class="{ 'is-preview': !desktop }">
      <div class="section-title-row">
        <h2>桌面集成</h2>
        <AppBadge v-if="!desktop" variant="outline" tone="neutral">仅桌面客户端可用</AppBadge>
      </div>
      <p class="group-desc">
        {{ desktop
          ? '窗口与系统级能力；协议注册与开机自启仅在点击确认后写入当前用户配置，绝不自动修改。'
          : '当前在浏览器中预览。安装桌面客户端后，可在此配置全局快速唤起、开机自启与浏览器深链。' }}
      </p>
      <AppAlert
        v-if="desktop && desktopInfo?.launcherShortcutConflict"
        class="desktop-alert"
        tone="warning"
        title="全局唤起快捷键未生效"
        :description="desktopInfo.launcherShortcutConflict"
      />
      <div class="kv-list" :aria-disabled="!desktop">
        <div class="kv shortcut-kv">
          <div>
            <strong>全局快速唤起</strong>
            <small>任意应用中呼出小窗，粘贴仓库链接即可添加；需包含 Ctrl / Alt / Shift / Win 之一</small>
          </div>
          <div class="row-actions">
            <div
              v-if="desktop && recordingShortcut"
              ref="recorderRef"
              class="shortcut-recorder"
              role="button"
              tabindex="0"
              aria-label="按下新的全局快捷键，Esc 取消"
              @keydown="onShortcutKeydown"
            >
              <span class="mono">{{ shortcutDraft || '请按键…' }}</span>
              <small>正在监听按键 · Esc 取消</small>
            </div>
            <kbd v-else class="shortcut-kbd">{{ desktop ? (desktopInfo?.launcherShortcut || 'Alt+Space') : 'Alt+Space' }}</kbd>
            <AppBadge v-if="desktop && !recordingShortcut" variant="outline" :tone="desktopInfo?.launcherShortcutRegistered ? 'success' : 'warning'">
              {{ desktopInfo?.launcherShortcutRegistered ? '已注册' : '未生效' }}
            </AppBadge>
            <template v-if="desktop && recordingShortcut">
              <AppButton size="sm" variant="primary" :loading="shortcutBusy" @click="saveShortcut()">保存</AppButton>
              <AppButton size="sm" @click="cancelRecording">取消</AppButton>
            </template>
            <template v-else>
              <span ref="changeShortcutRef" class="inline-btn"><AppButton size="sm" :disabled="!desktop || shortcutBusy" @click="startRecording">更改</AppButton></span>
              <AppButton
                v-if="desktop && desktopInfo?.launcherShortcut && desktopInfo.launcherShortcut !== 'Alt+Space'"
                size="sm"
                variant="ghost"
                :disabled="shortcutBusy"
                @click="saveShortcut('Alt+Space')"
              >恢复默认</AppButton>
            </template>
          </div>
          <p v-if="shortcutError" class="field-error shortcut-error"><AppIcon name="alert" :size="12" />{{ shortcutError }}</p>
        </div>
        <div class="kv">
          <div>
            <strong>开机自动启动</strong>
            <small>登录 Windows 后静默启动到系统托盘，不弹出主窗口；插件运行不依赖此项</small>
          </div>
          <button
            type="button"
            class="switch"
            :class="{ on: desktopInfo?.autostartEnabled }"
            role="switch"
            :aria-checked="Boolean(desktopInfo?.autostartEnabled)"
            :disabled="!desktop || autostartBusy"
            @click="toggleAutostart"
          >
            <span class="switch-thumb" />
            <span class="switch-label">{{ autostartBusy ? '设置中…' : desktopInfo?.autostartEnabled ? '已开启' : '已关闭' }}</span>
          </button>
        </div>
        <div class="kv">
          <div>
            <strong>浏览器深链（aimux:// 唤起）</strong>
            <small>支持 <code class="mono">aimux://install?repo=…&amp;plugin=…</code> 与 <code class="mono">aimux://logs</code></small>
          </div>
          <AppButton
            v-if="!desktopInfo?.deeplinkRegistered"
            size="sm"
            :disabled="!desktop"
            :loading="deepLinkBusy"
            @click="deepLinkConfirmOpen = true"
          >注册 aimux:// 协议</AppButton>
          <AppButton v-else size="sm" variant="danger" :loading="deepLinkBusy" @click="applyDeepLink(false)">取消注册</AppButton>
        </div>
      </div>
    </section>

    <section class="card group">
      <h2>运行环境与关于</h2>
      <p class="group-desc">仅监听本机回环地址；插件安装后独立运行，不依赖管理端。</p>
      <div class="kv-list">
        <div class="kv">
          <div><strong>当前监听</strong><small>端口被占用时会自动选择空闲端口（配置端口 {{ settings.dashboard.configuredPort }}）</small></div>
          <button type="button" class="copy-chip mono" title="点击复制" @click="copyText(`${settings.dashboard.host}:${settings.meta.port}`)">{{ settings.dashboard.host }}:{{ settings.meta.port }}</button>
        </div>
        <div class="kv">
          <div><strong>数据目录</strong><small>所有库、记录、备份的位置（可用 AIMUX_HOME 改变）</small></div>
          <div class="row-actions">
            <div class="copy-chip path-chip"><AppPath :value="settings.meta.home" :max="56" /></div>
            <AppButton size="sm" variant="ghost" @click="openDataDir">{{ desktop ? '打开' : '复制' }}</AppButton>
          </div>
        </div>
        <div class="kv">
          <div><strong>项目级安装目标</strong><small>项目级安装/部署写入的目录（启动面板时的工作目录）</small></div>
          <div class="copy-chip path-chip"><AppPath :value="settings.meta.projectDir" :max="56" /></div>
        </div>
        <div class="kv">
          <div><strong>用户配置文件</strong><small>修改 dashboard / updates 段后重启面板生效</small></div>
          <div class="copy-chip path-chip"><AppPath :value="settings.meta.configFile" :max="56" /></div>
        </div>
        <div class="kv clipboard-kv">
          <div>
            <strong>剪贴板仓库提示</strong>
            <small>曾选择「不再提示」的链接不会再次弹出右下角添加卡片；复制普通网页链接本就不会提示</small>
          </div>
          <div class="row-actions">
            <AppBadge variant="outline" :tone="clipboardIgnored.length ? 'neutral' : 'success'">
              {{ clipboardIgnored.length ? `已忽略 ${clipboardIgnored.length} 个` : '无忽略项' }}
            </AppBadge>
            <AppButton v-if="clipboardIgnored.length" size="sm" variant="ghost" :aria-expanded="showIgnored" @click="showIgnored = !showIgnored">
              {{ showIgnored ? '收起' : '管理' }}
            </AppButton>
            <AppButton v-if="clipboardIgnored.length" size="sm" variant="ghost" class="danger-text" @click="clearClipboardIgnored">全部恢复</AppButton>
          </div>
          <ul v-if="showIgnored && clipboardIgnored.length" class="ignored-list">
            <li v-for="url in clipboardIgnored" :key="url">
              <span class="mono ignored-url" :title="url">{{ url }}</span>
              <AppButton size="sm" variant="ghost" @click="unignoreClipboard(url)">恢复提示</AppButton>
            </li>
          </ul>
        </div>
      </div>
      <div class="about-foot">
        <div>
          <strong>aimux <span class="mono">v{{ settings.meta.version }}</span></strong>
          <small>零运行时依赖 · Node ≥ 18 · 模型无关 / 宿主无关 · 数据不出本机</small>
        </div>
        <div class="row-actions">
          <AppButton size="sm" variant="ghost" @click="openHelp()">
            <AppIcon name="book" :size="13" />帮助手册
          </AppButton>
          <AppButton size="sm" @click="replayOnboarding">新手引导</AppButton>
          <AppButton size="sm" :loading="diagBusy" @click="onCopyDiagnostics">
            <AppIcon v-if="!diagBusy" name="copy" :size="13" />复制诊断信息
          </AppButton>
        </div>
      </div>
    </section>
  </div>

  <OnboardingDialog v-model="onboardingOpen" />

  <AppConfirmDialog
    v-model="deepLinkConfirmOpen"
    title="注册 aimux:// 浏览器唤起协议"
    tone="warning"
    confirm-label="确认注册"
    :busy="deepLinkBusy"
    description="仅在当前用户（HKCU）下注册 aimux:// 协议，使浏览器中的安装链接可以唤起本客户端；不会修改系统级注册表或 PATH。"
    :items="[
      { label: '写入位置', detail: 'HKCU\\Software\\Classes\\aimux' },
      { label: '随时可撤销', detail: '点击「取消注册」即可完整删除该协议项' },
    ]"
    @confirm="applyDeepLink(true)"
  />
</template>

<style scoped>
.theme-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 12px; }
.theme-card { display: grid; gap: 4px; padding: 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); text-align: left; cursor: pointer; transition: border-color var(--dur-fast) ease, background-color var(--dur-fast) ease; }
.theme-card:hover { border-color: var(--border-strong); }
.theme-card.active { border-color: var(--accent); background: var(--accent-soft); }
.theme-card strong { font-size: 12px; }
.theme-card small { color: var(--text-muted); font-size: 11px; }
.theme-preview { display: flex; gap: 3px; height: 36px; padding: 5px; border-radius: 4px; background: #f6f5f2; border: 1px solid rgb(0 0 0 / 8%); }
.theme-preview i { display: block; border-radius: 2px; background: #fff; flex: 1; }
.theme-preview i:first-child { flex: 0 0 22%; background: #e4e1da; }
.theme-preview[data-theme='dark'] { background: #12161c; border-color: rgb(255 255 255 / 12%); }
.theme-preview[data-theme='dark'] i { background: #1d242e; }
.theme-preview[data-theme='dark'] i:first-child { background: #29313d; }
.theme-preview[data-theme='auto'] { background: linear-gradient(90deg, #f6f5f2 50%, #12161c 50%); }
.theme-preview[data-theme='auto'] i { background: linear-gradient(90deg, #fff 50%, #1d242e 50%); }

.about-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border-default); }
.about-foot > div:first-child { display: grid; gap: 2px; }
.about-foot strong { font-size: 12.5px; }
.about-foot small { color: var(--text-muted); font-size: 11px; }

.section-title-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.section-title-row h2 { margin: 0; }
.is-preview .kv-list { opacity: 0.68; }

.desktop-alert { margin-top: 10px; }
.shortcut-kv { flex-wrap: wrap; }
.shortcut-error { flex-basis: 100%; display: flex; align-items: center; gap: 4px; margin: 0; color: var(--warning); font-size: 11.5px; }
.shortcut-kbd { padding: 3px 9px; border: 1px solid var(--border-strong); border-bottom-width: 2px; border-radius: var(--radius-sm); background: var(--bg-subtle); font-family: var(--font-mono); font-size: 11.5px; }
.shortcut-recorder { display: grid; gap: 1px; min-width: 156px; padding: 4px 10px; border: 1px solid var(--accent); border-radius: var(--radius-sm); background: var(--accent-soft); outline: none; box-shadow: 0 0 0 2px var(--accent-soft); }
.shortcut-recorder:focus-visible { border-color: var(--accent); }
.shortcut-recorder small { color: var(--text-secondary); font-size: 10px; }
.inline-btn { display: inline-flex; }
.clipboard-kv { flex-wrap: wrap; }
.ignored-list { flex-basis: 100%; display: grid; gap: 4px; margin: 4px 0 0; padding: 8px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); list-style: none; }
.ignored-list li { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ignored-url { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); font-size: 11px; }
.danger-text { color: var(--danger); }
.switch { display: inline-flex; align-items: center; gap: 8px; padding: 3px 10px 3px 4px; border: 1px solid var(--border-default); border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); font-size: 11.5px; cursor: pointer; }
.switch:disabled { opacity: 0.6; cursor: wait; }
.switch-thumb { width: 18px; height: 18px; border-radius: 50%; background: var(--bg-surface); box-shadow: 0 1px 3px rgb(0 0 0 / 18%); transition: transform var(--dur-fast) var(--ease-out), background-color var(--dur-fast) ease; }
.switch.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
.switch.on .switch-thumb { transform: translateX(3px); background: var(--accent); }
</style>
