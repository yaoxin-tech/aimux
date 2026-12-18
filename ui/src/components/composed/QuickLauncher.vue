<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse } from '@/api/types';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import { useFocusTrap } from '@/composables/useFocusTrap';
import { useRecentCommands } from '@/composables/useRecentCommands';
import { detectRepoInput } from '@/composables/useRepoInput';
import { useToast } from '@/composables/useToast';
import { FLAT_NAV_ITEMS } from '@/navigation';
import { desktopInvoke, hideDesktopLauncher, isTauriDesktop, readDesktopClipboard } from '@/platform/desktop';
import { useTasks } from '@/stores/tasks';
import { rankByFuzzy } from '@/utils/fuzzy';

interface LaunchItem {
  id: string;
  label: string;
  hint: string;
  icon: string;
  badge?: string;
  keywords?: string;
  aliases?: string[];
  run: () => void | Promise<void>;
}

const props = withDefaults(defineProps<{ active?: boolean; standalone?: boolean }>(), {
  active: true,
  standalone: false,
});
const emit = defineEmits<{ close: [] }>();

const router = useRouter();
const toast = useToast();
const tasks = useTasks();
const { recentIds, record } = useRecentCommands();
const query = ref('');
const activeIndex = ref(0);
const overview = ref<OverviewResponse | null>(null);
const loadingOverview = ref(false);
const clipboardRepo = ref<ReturnType<typeof detectRepoInput>>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const adding = ref(false);
const inlineError = ref('');
const addedUrl = ref('');
const undoing = ref(false);
let autoHideTimer: ReturnType<typeof setTimeout> | undefined;
const listId = 'quick-launcher-listbox';
const optionId = (index: number) => `quick-launcher-option-${index}`;
const activeOptionId = computed(() => (results.value[activeIndex.value] ? optionId(activeIndex.value) : undefined));

useFocusTrap(panelRef, toRef(props, 'active'));

async function navigate(to: string) {
  if (props.standalone && isTauriDesktop()) {
    await desktopInvoke('open_main_route', { route: to });
    return;
  }
  emit('close');
  void router.push(to);
}

const clipboardItem = computed<LaunchItem | null>(() => {
  const repo = clipboardRepo.value;
  if (!repo) return null;
  return {
    id: 'clip:add',
    label: `添加仓库 ${repo.label}`,
    hint: '直接添加并刷新索引（Esc 忽略）',
    icon: 'clipboard',
    badge: '回车添加',
    run: () => addRepo(repo.raw),
  };
});

const repoItem = computed<LaunchItem | null>(() => {
  const repo = detectRepoInput(query.value);
  if (!repo) return null;
  return {
    id: 'input:add-repo',
    label: `添加插件仓库：${repo.label}`,
    hint: '回车直接添加 · Ctrl+Enter 前往仓库市场',
    icon: 'folder',
    badge: '添加仓库',
    run: () => addRepo(repo.raw),
  };
});

const baseItems = computed<LaunchItem[]>(() => {
  const pages: LaunchItem[] = FLAT_NAV_ITEMS.map((page) => ({
    id: `page:${page.to}`,
    label: `打开 ${page.label}`,
    hint: page.caption,
    icon: page.icon,
    keywords: page.to,
    aliases: page.aliases,
    run: () => navigate(page.to),
  }));
  const plugins: LaunchItem[] = (overview.value?.plugins || []).map((plugin) => ({
    id: `plugin:${plugin.id}`,
    label: plugin.name,
    hint: `${plugin.id} · ${plugin.state === 'available' ? '回车安装到宿主' : '回车管理安装'}`,
    icon: 'plugins',
    badge: plugin.state === 'available' ? '未安装' : '已安装',
    keywords: `${plugin.id} ${plugin.description}`,
    run: () => navigate(plugin.state === 'available' ? `/plugins?install=${encodeURIComponent(plugin.id)}` : `/plugins?q=${encodeURIComponent(plugin.id)}`),
  }));
  return [...pages, ...plugins];
});

const results = computed<LaunchItem[]>(() => {
  const q = query.value.trim();
  if (!q) {
    const pinned = clipboardItem.value ? [clipboardItem.value] : [];
    const recent = recentIds.value
      .map((id) => baseItems.value.find((item) => item.id === id))
      .filter((item): item is LaunchItem => Boolean(item));
    const rest = baseItems.value.filter((item) => !recentIds.value.includes(item.id));
    return [...pinned, ...recent, ...rest].slice(0, 8);
  }
  const ranked = rankByFuzzy(q, baseItems.value);
  return repoItem.value ? [repoItem.value, ...ranked].slice(0, 8) : ranked.slice(0, 8);
});

async function addRepo(url: string) {
  if (adding.value) return;
  adding.value = true;
  inlineError.value = '';
  try {
    await tasks.run(`添加仓库 ${url}`, () => dashboardApi.repoAction('add', { url }), {
      kind: 'repo',
      success: () => '仓库已添加',
    });
    if (props.standalone) {
      // Keep the standalone window open briefly so Undo stays reachable.
      addedUrl.value = url;
      if (autoHideTimer) clearTimeout(autoHideTimer);
      autoHideTimer = setTimeout(() => close(), 5000);
    } else {
      emit('close');
      toast.success('已添加插件仓库', url, {
        action: { label: '撤销添加', run: async () => { await dashboardApi.repoAction('remove', { url }); } },
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : '请检查地址';
    if (props.standalone) inlineError.value = message;
    else toast.error('添加失败', message);
  } finally {
    adding.value = false;
  }
}

async function undoAdd() {
  if (!addedUrl.value || undoing.value) return;
  undoing.value = true;
  try {
    await dashboardApi.repoAction('remove', { url: addedUrl.value });
    close();
    if (!props.standalone) toast.info('已撤销添加仓库');
  } catch (err) {
    inlineError.value = err instanceof Error ? err.message : '撤销失败';
  } finally {
    undoing.value = false;
  }
}

function execute(item: LaunchItem, ctrl = false) {
  if (ctrl && item.id === 'input:add-repo') {
    const repo = detectRepoInput(query.value);
    if (repo) void navigate(`/plugins?tab=market&repo=${encodeURIComponent(repo.raw)}`);
    return;
  }
  record(item.id);
  void item.run();
}

function close() {
  if (props.standalone) hideDesktopLauncher();
  emit('close');
}

function onKeydown(event: KeyboardEvent) {
  if (addedUrl.value) {
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault();
      close();
    }
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = results.value.length ? (activeIndex.value + 1) % results.value.length : 0;
    scrollActiveIntoView();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = results.value.length ? (activeIndex.value - 1 + results.value.length) % results.value.length : 0;
    scrollActiveIntoView();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const item = results.value[activeIndex.value];
    if (item) execute(item, event.ctrlKey || event.metaKey);
  }
}

async function activate() {
  if (autoHideTimer) clearTimeout(autoHideTimer);
  query.value = '';
  activeIndex.value = 0;
  inlineError.value = '';
  addedUrl.value = '';
  await nextTick();
  inputRef.value?.focus();
  if (!overview.value) {
    loadingOverview.value = true;
    overview.value = await dashboardApi.overview().catch(() => null);
    loadingOverview.value = false;
  } else {
    void dashboardApi.overview().then((ov) => { overview.value = ov; }).catch(() => {});
  }
  clipboardRepo.value = detectRepoInput(await readDesktopClipboard());
}

function onWindowFocus() {
  // Native launcher window is hidden/shown rather than recreated; reset stale
  // query and re-read clipboard every time the standalone window regains focus.
  if (props.standalone && !addedUrl.value) void activate();
}

function scrollActiveIntoView() {
  void nextTick(() => {
    document.getElementById(optionId(activeIndex.value))?.scrollIntoView({ block: 'nearest' });
  });
}

watch(() => props.active, (on) => { if (on) void activate(); });
onMounted(() => {
  if (props.active) void activate();
  if (props.standalone) window.addEventListener('focus', onWindowFocus);
});
onBeforeUnmount(() => {
  if (autoHideTimer) clearTimeout(autoHideTimer);
  if (props.standalone) window.removeEventListener('focus', onWindowFocus);
});
</script>

<template>
  <section ref="panelRef" class="launcher" :class="{ standalone }" role="dialog" aria-modal="true" aria-label="aimux 快速唤起" @keydown="onKeydown">
    <div v-if="addedUrl" class="launcher-result" role="status">
      <span class="result-icon"><AppIcon name="check-circle" :size="20" /></span>
      <div class="result-copy">
        <strong>仓库已添加</strong>
        <p class="mono">{{ addedUrl }}</p>
      </div>
      <div class="result-actions">
        <AppButton size="sm" :loading="undoing" @click="undoAdd">撤销添加</AppButton>
        <AppButton size="sm" variant="primary" @click="close">完成</AppButton>
      </div>
    </div>
    <template v-else>
      <div class="launcher-input" data-tauri-drag-region>
        <AppIcon name="search" :size="17" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="activeOptionId"
          :disabled="adding"
          placeholder="粘贴仓库链接直接添加，或搜索插件 / 页面（支持拼音首字母）…"
          aria-label="快速唤起搜索"
        />
        <kbd>{{ adding ? '添加中…' : standalone ? 'Alt Space' : 'Esc' }}</kbd>
      </div>
      <p v-if="inlineError" class="launcher-error" role="alert">{{ inlineError }}</p>
      <div :id="listId" class="launcher-list" role="listbox" aria-label="唤起结果">
        <AppSkeleton v-if="loadingOverview && !overview" variant="rows" :count="4" />
        <template v-else>
          <p v-if="!results.length" class="launcher-empty">没有匹配结果；可直接输入 https://… 或 gh:owner/repo 添加仓库</p>
          <div
            v-for="(item, index) in results"
            :id="optionId(index)"
            :key="item.id"
            role="option"
            :aria-selected="index === activeIndex"
            :tabindex="-1"
            class="launch-item"
            :class="{ active: index === activeIndex }"
            @mouseenter="activeIndex = index"
            @click="execute(item)"
          >
            <span class="launch-icon"><AppIcon :name="item.icon" :size="15" /></span>
            <span class="launch-copy">
              <strong>{{ item.label }}</strong>
              <small>{{ item.hint }}</small>
            </span>
            <AppBadge v-if="item.badge" variant="outline">{{ item.badge }}</AppBadge>
          </div>
        </template>
      </div>
      <footer class="launcher-foot">
        <span class="foot-scope">快速添加仓库 / 打开页面</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 执行</span>
        <span><kbd>Esc</kbd> 收起</span>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.launcher-result {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 22px 18px;
}
.result-icon { color: var(--success); }
.result-copy { flex: 1; min-width: 0; }
.result-copy strong { font-size: 14px; }
.result-copy p { margin: 4px 0 0; color: var(--text-muted); font-size: 11.5px; overflow-wrap: anywhere; }
.result-actions { display: flex; gap: 8px; flex-shrink: 0; }
.launcher-error {
  margin: 8px 12px 0;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}
.launcher {
  display: flex;
  flex-direction: column;
  width: min(580px, calc(100vw - 32px));
  max-height: min(430px, 76vh);
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
  box-shadow: var(--shadow-overlay);
}
.launcher.standalone { width: 100vw; height: 100vh; max-height: none; border-radius: 10px; }
.launcher-input {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-default);
  color: var(--text-muted);
}
.launcher-input input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 14px;
}
.launcher-input input:focus-visible { outline: none; box-shadow: none; }
.launcher-input:focus-within { box-shadow: inset 0 -2px 0 var(--accent); }
kbd {
  padding: 1px 5px;
  border: 1px solid var(--border-default);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-family: var(--font-sans);
  font-size: 10px;
}
.launcher-list { flex: 1; overflow: auto; padding: 6px; }
.launcher-empty { margin: 0; padding: 28px 16px; color: var(--text-muted); font-size: 12px; text-align: center; line-height: 1.6; }
.launch-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.launch-item.active { background: var(--bg-active); }
.launch-item:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
.launch-icon {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: 0 0 auto;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-secondary);
}
.launch-item.active .launch-icon { color: var(--accent); border-color: transparent; }
.launch-copy { display: grid; min-width: 0; flex: 1; }
.launch-copy strong { font-size: 12.5px; font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.launch-copy small { color: var(--text-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.launcher-foot {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 10.5px;
}
.launcher-foot span { display: inline-flex; align-items: center; gap: 3px; }
.foot-scope { margin-right: auto; color: var(--text-secondary); font-weight: 500; }
</style>
