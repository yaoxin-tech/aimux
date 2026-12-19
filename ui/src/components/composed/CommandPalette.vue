<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse, PluginSummary } from '@/api/types';
import AppBadge from '@/components/base/AppBadge.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import { useFocusTrap } from '@/composables/useFocusTrap';
import { useRecentCommands } from '@/composables/useRecentCommands';
import { detectRepoInput, type RepoInputMatch } from '@/composables/useRepoInput';
import { useToast } from '@/composables/useToast';
import { FLAT_NAV_ITEMS } from '@/navigation';
import { isTauriDesktop, readDesktopClipboard, toggleDesktopLauncher } from '@/platform/desktop';
import { isTopOverlay, overlayZIndex, pushOverlay, removeOverlay } from '@/platform/overlayStack';
import { usePreferencesStore, type ThemeMode } from '@/stores/preferences';
import { useTasks } from '@/stores/tasks';
import { rankByFuzzy } from '@/utils/fuzzy';

export interface PaletteAction {
  key: string;
  label: string;
  run: () => void | Promise<void>;
}

interface CommandItem {
  id: string;
  group: '最近使用' | '页面' | '插件' | '快捷命令';
  label: string;
  hint: string;
  icon: string;
  badge?: string;
  keywords?: string;
  aliases?: string[];
  plugin?: PluginSummary;
  actions?: PaletteAction[];
  run: () => void | Promise<void>;
}

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

const router = useRouter();
const route = useRoute();
const preferences = usePreferencesStore();
const toast = useToast();
const tasks = useTasks();
const { recentIds, record } = useRecentCommands();

const query = ref('');
const activeIndex = ref(0);
const overview = ref<OverviewResponse | null>(null);
const clipboardRepo = ref<RepoInputMatch | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const listId = 'command-palette-listbox';
const optionId = (index: number) => `command-palette-option-${index}`;
const activeOptionId = computed(() => (filtered.value[activeIndex.value] ? optionId(activeIndex.value) : undefined));
const desktop = isTauriDesktop();
let overlayId: symbol | null = null;

useFocusTrap(panelRef, toRef(props, 'modelValue'));

function close() {
  emit('update:modelValue', false);
}

function go(to: string) {
  close();
  if (route.path !== to || route.fullPath !== to) void router.push(to);
  else window.dispatchEvent(new CustomEvent('aimux:refresh'));
}

function setTheme(theme: ThemeMode) {
  preferences.setTheme(theme);
  close();
}

async function togglePluginEnabled(plugin: PluginSummary) {
  const recordItem = plugin.records.find((r) => r.enabled) || plugin.records[0];
  if (!recordItem) {
    go(`/plugins?install=${encodeURIComponent(plugin.id)}`);
    return;
  }
  const action = recordItem.enabled ? 'disable' : 'enable';
  try {
    const result = await tasks.run(`${recordItem.enabled ? '禁用' : '启用'} ${plugin.id}`, () => dashboardApi.pluginAction(plugin.id, action, recordItem), {
      kind: 'plugin',
      success: () => `${recordItem.enabled ? '已禁用' : '已启用'} ${plugin.id}`,
    });
    if (!result.ok) throw new Error(result.error || '操作失败');
    toast.success(recordItem.enabled ? '已禁用插件' : '已启用插件', `${plugin.name} · ${recordItem.host}/${recordItem.scope}`);
    overview.value = await dashboardApi.overview().catch(() => overview.value);
    window.dispatchEvent(new CustomEvent('aimux:refresh'));
  } catch (err) {
    toast.error('操作失败', err instanceof Error ? err.message : '请稍后重试');
  }
}

function execute(item: CommandItem, action?: PaletteAction) {
  record(item.id);
  if (action) void action.run();
  else void item.run();
}

const items = computed<CommandItem[]>(() => {
  const navItems: CommandItem[] = FLAT_NAV_ITEMS.map((page) => ({
    id: `page:${page.to}`,
    group: '页面',
    label: `前往 ${page.label}`,
    hint: page.caption,
    icon: page.icon,
    badge: `g ${page.key}`,
    keywords: `${page.to} ${page.label}`,
    aliases: page.aliases,
    run: () => go(page.to),
  }));

  const pluginItems: CommandItem[] = (overview.value?.plugins || []).flatMap((plugin) => {
    const base = {
      group: '插件' as const,
      icon: 'plugins',
      keywords: `${plugin.id} ${plugin.name} ${plugin.description}`,
      plugin,
    };
    const list: CommandItem[] = [{
      ...base,
      id: `plugin:open:${plugin.id}`,
      label: plugin.name,
      hint: plugin.source === 'builtin' ? `${plugin.id} · 内置插件 · 查看详情` : `${plugin.id} · v${plugin.version} · 查看详情`,
      badge: plugin.state === 'available' ? '未安装' : plugin.state === 'repair' ? '需修复' : '已安装',
      actions: [
        ...(plugin.state === 'available'
          ? [{ key: 'ctrl+enter', label: '安装', run: () => go(`/plugins?install=${encodeURIComponent(plugin.id)}`) }]
          : []),
        { key: 'ctrl+e', label: '编辑', run: () => go(`/plugins?edit=${encodeURIComponent(plugin.id)}`) },
        ...(plugin.records.length
          ? [{ key: 'ctrl+d', label: plugin.records.some((r) => r.enabled) ? '禁用' : '启用', run: () => togglePluginEnabled(plugin) }]
          : []),
      ],
      run: () => go(`/plugins?q=${encodeURIComponent(plugin.id)}`),
    }];
    if (plugin.state === 'available') {
      list.push({
        ...base,
        id: `plugin:install:${plugin.id}`,
        label: `安装 ${plugin.name} 到宿主…`,
        hint: '选择宿主并预览改动',
        aliases: [`install-${plugin.id}`, `az-${plugin.id}`],
        run: () => go(`/plugins?install=${encodeURIComponent(plugin.id)}`),
      });
    }
    if (plugin.hasPage) {
      list.push({
        ...base,
        id: `plugin:page:${plugin.id}`,
        label: `打开 ${plugin.name} 数据页`,
        hint: '插件独立页面',
        run: () => go(`/plugin/${plugin.id}`),
      });
    }
    return list;
  });

  const commands: CommandItem[] = [
    {
      id: 'cmd:add-repo', group: '快捷命令', label: '添加插件仓库…', hint: '支持 http(s) 索引、gh:owner/repo 或本地目录', icon: 'folder', aliases: ['repo', 'add-repo', 'tjc k', 'tianjia'],
      run: () => go('/plugins?tab=market&focus=add-repo'),
    },
    {
      id: 'cmd:create-plugin', group: '快捷命令', label: '新建 / 导入插件…', hint: '导入 ZIP/目录，或零代码打包声明式插件', icon: 'plugins', aliases: ['create', 'import', 'new-plugin', 'xjc j', 'daoru'],
      run: () => go('/plugins?tab=authoring'),
    },
    {
      id: 'cmd:quick-launcher', group: '快捷命令', label: desktop ? '打开快速唤起小窗' : '打开快速唤起（当前窗口）', hint: 'Alt+Space · 快速粘贴仓库链接添加 / 打开页面', icon: 'zap', badge: 'Alt Space', aliases: ['launcher', 'quick', 'ksqh'],
      run: () => {
        close();
        if (desktop) void toggleDesktopLauncher();
        else window.dispatchEvent(new CustomEvent('aimux:open-quick-launcher'));
      },
    },
    {
      id: 'cmd:refresh', group: '快捷命令', label: '刷新当前页面数据', hint: '重新拉取本地接口', icon: 'refresh', badge: 'R',
      run: () => { close(); window.dispatchEvent(new CustomEvent('aimux:refresh')); },
    },
    {
      id: 'cmd:sidebar', group: '快捷命令', label: '切换侧边栏模式', hint: '展开 → 折叠 → 纯图标窄栏', icon: 'sidebar', badge: 'Ctrl B',
      run: () => { preferences.cycleSidebarMode(); close(); },
    },
    {
      id: 'cmd:check-update', group: '快捷命令', label: '检查客户端更新', hint: '查看当前版本与更新通道', icon: 'download', aliases: ['update', 'upgrade', 'jc gx', 'gengxin'],
      run: () => go('/maintenance?focus=update'),
    },
    {
      id: 'cmd:theme-light', group: '快捷命令', label: '切换为浅色主题', hint: '明亮纸面', icon: 'sun', aliases: ['light', 'qianse', 'qs'], run: () => setTheme('light'),
    },
    {
      id: 'cmd:theme-dark', group: '快捷命令', label: '切换为深色主题', hint: '低亮工具风', icon: 'moon', aliases: ['dark', 'shense', 'ss'], run: () => setTheme('dark'),
    },
    {
      id: 'cmd:theme-auto', group: '快捷命令', label: '主题跟随系统', hint: '自动匹配系统深浅色', icon: 'monitor', aliases: ['auto', 'gen sui', 'gs'], run: () => setTheme('auto'),
    },
  ];

  return [...navItems, ...pluginItems, ...commands];
});

const clipboardItem = computed<CommandItem | null>(() => {
  const repo = clipboardRepo.value;
  if (!repo) return null;
  return {
    id: 'clipboard:repo',
    group: '快捷命令',
    label: `添加剪贴板中的仓库：${repo.label}`,
    hint: '回车前往「仓库市场」并自动填入地址',
    icon: 'clipboard',
    badge: '剪贴板',
    run: () => go(`/plugins?tab=market&repo=${encodeURIComponent(repo.raw)}`),
  };
});

const filtered = computed(() => {
  const q = query.value.trim();
  if (!q) return clipboardItem.value ? [clipboardItem.value, ...items.value] : items.value;
  return rankByFuzzy(q, items.value);
});

const groups = computed(() => {
  const q = query.value.trim();
  if (!q && recentIds.value.length) {
    const recentItems = recentIds.value
      .map((id) => items.value.find((item) => item.id === id))
      .filter((item): item is CommandItem => Boolean(item));
    const rest = filtered.value.filter((item) => !recentIds.value.includes(item.id));
    const grouped = (['快捷命令', '页面', '插件'] as const)
      .map((name) => ({ name, items: rest.filter((item) => item.group === name) }))
      .filter((group) => group.items.length > 0);
    return recentItems.length ? [{ name: '最近使用' as const, items: recentItems }, ...grouped] : grouped;
  }
  const order: CommandItem['group'][] = ['快捷命令', '页面', '插件'];
  return order
    .map((name) => ({ name, items: filtered.value.filter((item) => item.group === name) }))
    .filter((group) => group.items.length > 0);
});

watch(() => props.modelValue, async (open) => {
  if (open) {
    overlayId = pushOverlay('palette');
    query.value = '';
    activeIndex.value = 0;
    clipboardRepo.value = null;
    await nextTick();
    inputRef.value?.focus();
    if (!overview.value) {
      overview.value = await dashboardApi.overview().catch(() => null);
    }
    const clip = await readDesktopClipboard();
    clipboardRepo.value = detectRepoInput(clip);
  } else if (overlayId) {
    removeOverlay(overlayId);
    overlayId = null;
  }
}, { immediate: true });

onBeforeUnmount(() => {
  if (overlayId) removeOverlay(overlayId);
});

watch(query, () => { activeIndex.value = 0; });

function scrollActive() {
  void nextTick(() => {
    document.getElementById(optionId(activeIndex.value))?.scrollIntoView({ block: 'nearest' });
  });
}

function onKeydown(event: KeyboardEvent) {
  if (!overlayId || !isTopOverlay(overlayId)) return;
  // Let native button activation work when Tab focus sits on an inline action button.
  if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = filtered.value.length ? (activeIndex.value + 1) % filtered.value.length : 0;
    inputRef.value?.focus();
    scrollActive();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = filtered.value.length ? (activeIndex.value - 1 + filtered.value.length) % filtered.value.length : 0;
    inputRef.value?.focus();
    scrollActive();
  } else if (event.key === 'Home') {
    event.preventDefault();
    if (filtered.value.length) activeIndex.value = 0;
    inputRef.value?.focus();
    scrollActive();
  } else if (event.key === 'End') {
    event.preventDefault();
    if (filtered.value.length) activeIndex.value = filtered.value.length - 1;
    inputRef.value?.focus();
    scrollActive();
  } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    const target = filtered.value[activeIndex.value];
    if (!target) return;
    const shortcut = event.ctrlKey || event.metaKey ? 'ctrl+enter' : '';
    const action = target.actions?.find((a) => a.key === shortcut);
    execute(target, action);
  } else if ((event.ctrlKey || event.metaKey) && ['e', 'd'].includes(event.key.toLowerCase())) {
    const target = filtered.value[activeIndex.value];
    const action = target?.actions?.find((a) => a.key === `ctrl+${event.key.toLowerCase()}`);
    if (action) {
      event.preventDefault();
      execute(target, action);
    }
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="pop">
      <div v-if="modelValue" class="palette-overlay" :style="{ zIndex: overlayId ? overlayZIndex(overlayId, 200) : 200 }" @mousedown.self="close">
        <section ref="panelRef" class="palette card" role="dialog" aria-modal="true" aria-label="命令面板" @keydown="onKeydown">
          <div class="palette-input">
            <AppIcon name="search" :size="16" />
            <input
              ref="inputRef"
              v-model="query"
              type="text"
              role="combobox"
              aria-autocomplete="list"
              :aria-expanded="modelValue"
              :aria-controls="listId"
              :aria-activedescendant="activeOptionId"
              placeholder="搜索页面、插件（支持拼音首字母，如 rz），或输入命令…"
              aria-label="搜索命令"
            />
            <kbd>Esc</kbd>
          </div>
          <div ref="listRef" :id="listId" class="palette-list" role="listbox" aria-label="命令结果">
            <p v-if="!filtered.length" class="palette-empty">没有匹配的页面、插件或命令</p>
            <section v-for="group in groups" :key="group.name" class="palette-group" role="presentation">
              <div class="group-label" role="presentation">{{ group.name }}</div>
              <div
                v-for="item in group.items"
                :id="optionId(filtered.indexOf(item))"
                :key="item.id"
                class="palette-item"
                :class="{ active: filtered[activeIndex] === item }"
                :data-idx="filtered.indexOf(item)"
                @mouseenter="activeIndex = filtered.indexOf(item)"
                @click="execute(item)"
              >
                <button
                  type="button"
                  role="option"
                  :aria-selected="filtered[activeIndex] === item"
                  :tabindex="-1"
                  class="item-main"
                  @click.stop="execute(item)"
                >
                  <span class="item-icon"><AppIcon :name="item.icon" :size="15" /></span>
                  <span class="item-copy">
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.hint }}</small>
                  </span>
                </button>
                <span v-if="filtered[activeIndex] === item && item.actions?.length" class="item-actions">
                  <button
                    v-for="action in item.actions"
                    :key="action.key"
                    type="button"
                    class="mini-action"
                    :title="action.label"
                    @click.stop="execute(item, action)"
                  >
                    {{ action.label }} <kbd>{{ action.key === 'ctrl+enter' ? '⌃↵' : action.key.replace('ctrl+', '⌃').toUpperCase() }}</kbd>
                  </button>
                </span>
                <AppBadge v-else-if="item.badge" variant="outline">{{ item.badge }}</AppBadge>
              </div>
            </section>
          </div>
          <footer class="palette-foot">
            <span class="foot-scope">页面导航 / 插件管理 / 命令</span>
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
            <span><kbd>Enter</kbd> 执行</span>
            <span><kbd>⌃Enter</kbd> 安装</span>
            <span><kbd>⌃E</kbd> 编辑</span>
            <span><kbd>⌃D</kbd> 启停</span>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.palette-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh 16px 24px;
  background: rgb(5 8 14 / 48%);
  backdrop-filter: blur(3px);
}
.palette {
  display: flex;
  flex-direction: column;
  width: min(600px, 100%);
  max-height: 68vh;
  overflow: hidden;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-overlay);
}
.palette-input {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-default);
  color: var(--text-muted);
}
.palette-input input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 13.5px;
}
kbd {
  padding: 1px 5px;
  border: 1px solid var(--border-default);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-family: var(--font-sans);
  font-size: 10px;
  line-height: 1.4;
}
.palette-list { flex: 1; overflow: auto; padding: 6px; overscroll-behavior: contain; }
.palette-empty { margin: 0; padding: 28px; color: var(--text-muted); font-size: 12px; text-align: center; }
.palette-group + .palette-group { margin-top: 6px; }
.group-label { padding: 6px 8px 4px; color: var(--text-muted); font-size: 10.5px; font-weight: 600; }
.palette-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  background: transparent;
  text-align: left;
}
.palette-item.active { background: var(--bg-active); }
.item-main {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
  padding: 3px 2px;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.item-main:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
.item-icon {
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
.palette-item.active .item-icon { color: var(--accent); border-color: transparent; }
.item-copy { display: grid; min-width: 0; flex: 1; }
.item-copy strong { font-size: 12.5px; font-weight: 550; }
.item-copy small { color: var(--text-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.mini-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 5px 2px 7px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-xs);
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 10.5px;
  cursor: pointer;
}
.mini-action:hover { border-color: var(--accent); color: var(--accent); }
.palette-foot {
  display: flex;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 10.5px;
}
.palette-foot span { display: inline-flex; align-items: center; gap: 3px; }
.foot-scope { margin-right: auto; color: var(--text-secondary); font-weight: 500; }
@media (max-width: 640px) { .palette-foot span:nth-child(n+5) { display: none; } }
</style>
