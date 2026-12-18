<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { dashboardApi } from '@/api/dashboard';
import type { ForeignItem, HostSummary, OverviewResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppConfirmDialog from '@/components/base/AppConfirmDialog.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import AppTable from '@/components/base/AppTable.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { syncQueryBool } from '@/composables/useUrlQuery';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { useToast } from '@/composables/useToast';

interface AdoptedRecord {
  item: ForeignItem;
  recordId: string;
  scope: 'user' | 'project';
}

type ForeignGroupKey = 'hooks' | 'shim' | 'skills' | 'plugins' | 'other';

const FOREIGN_GROUPS: Array<{ key: ForeignGroupKey; label: string; hint: string; kinds: string[] }> = [
  { key: 'hooks', label: 'Hooks', hint: '宿主生命周期钩子配置（接管仅登记现状，后续启停 / 卸载前自动备份）', kinds: ['claude-hook', 'cursor-hook', 'hook'] },
  { key: 'shim', label: 'Shim（兼容垫片）', hint: '未被任何安装记录引用的命令转接脚本，移除前会清理对应文件', kinds: ['orphan-shim', 'shim'] },
  { key: 'skills', label: 'Skills', hint: '本机技能目录（含 SKILL.md）；移除采用同盘重命名备份，可手动还原', kinds: ['skill'] },
  { key: 'plugins', label: '插件', hint: '第三方插件来源或安装目录，仅报告不代删，请使用宿主自带工具管理', kinds: ['claude-plugin-source', 'plugin'] },
];

const router = useRouter();
const toast = useToast();
const overview = ref<OverviewResponse | null>(null);
const items = ref<ForeignItem[]>([]);
const showUndetected = ref(false);
const loading = ref(true);
const error = ref('');
const busy = ref('');
const adoptTarget = ref<ForeignItem | null>(null);
const removeTarget = ref<ForeignItem | null>(null);
const lastAdopted = ref<AdoptedRecord | null>(null);
const undoTarget = ref<AdoptedRecord | null>(null);

syncQueryBool('undetected', showUndetected);

const LEVEL_META: Record<number, { label: string; hint: string }> = {
  1: { label: '完整接管', hint: '通过宿主生命周期 Hook 自动触发，支持事件级读写' },
  2: { label: '配置同步', hint: '通过协议中间件或输出过滤配置生效' },
  3: { label: '轻量接入', hint: '通过技能引导、本地代理或规则文件生效' },
};
const FALLBACK_LEVEL = { label: '仅检测', hint: '仅检测宿主安装状态，按需通过兼容垫片或规则文件接入' };

const hosts = computed(() => (overview.value?.hosts || []).filter((host) => showUndetected.value || !host.notDetected));
const unmanaged = computed(() => items.value.filter((item) => !item.owned));
const groupedUnmanaged = computed(() => {
  const groups = FOREIGN_GROUPS.map((group) => ({
    ...group,
    items: unmanaged.value.filter((item) => group.kinds.includes(item.kind)),
  }));
  const knownKinds = new Set(FOREIGN_GROUPS.flatMap((group) => group.kinds));
  const others = unmanaged.value.filter((item) => !knownKinds.has(item.kind));
  if (others.length) {
    groups.push({ key: 'other', label: '其他', hint: '其他未归类配置项', kinds: [], items: others });
  }
  return groups.filter((group) => group.items.length > 0);
});

function levelMeta(level: number) {
  return LEVEL_META[level] || FALLBACK_LEVEL;
}

function hostStats(hostId: string): { installed: number; issues: number } {
  const plugins = overview.value?.plugins || [];
  const attention = overview.value?.attention || [];
  let installed = 0;
  let issues = 0;
  for (const plugin of plugins) {
    const records = plugin.records.filter((record) => record.host === hostId);
    if (!records.length) continue;
    installed += 1;
    const broken = plugin.state === 'repair'
      || records.some((record) => !record.enabled || Boolean(record.version && record.version !== plugin.version))
      || attention.some((item) => item.pluginId === plugin.id && item.host === hostId);
    if (broken) issues += 1;
  }
  return { installed, issues };
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const [overviewResult, foreignResult] = await Promise.all([dashboardApi.overview(), dashboardApi.foreign()]);
    overview.value = overviewResult;
    items.value = foreignResult.items;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function openAdoptPreview(item: ForeignItem) {
  if (busy.value) return;
  error.value = '';
  adoptTarget.value = item;
}

async function confirmAdopt() {
  const item = adoptTarget.value;
  if (!item || busy.value) return;
  busy.value = `adopt:${item.id}`;
  error.value = '';
  try {
    const result = await dashboardApi.adoptForeign(item.id);
    if (!result.ok) throw new Error(result.error || '接管失败');
    const recordId = typeof result.id === 'string' && result.id ? result.id : `adopted-${item.id}`;
    const scope = /\((user|project)\)/.exec(item.name)?.[1] === 'project' ? 'project' : 'user';
    const adopted: AdoptedRecord = { item, recordId, scope };
    lastAdopted.value = adopted;
    adoptTarget.value = null;
    toast.success('已接管项目', `${item.name} · 已按现状纳入管理`, {
      action: { label: '撤销接管', run: () => { undoTarget.value = adopted; } },
    });
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '接管失败';
  } finally {
    busy.value = '';
  }
}

async function confirmUndoAdopt() {
  const target = undoTarget.value;
  if (!target || busy.value) return;
  busy.value = `undo:${target.recordId}`;
  error.value = '';
  try {
    const result = await dashboardApi.unadoptForeign(target.item.id);
    if (!result.ok) throw new Error(result.error || '撤销接管失败');
    toast.success('已撤销接管', `${target.item.name} · 已移除纳管记录，宿主原 Hook 保持不变`);
    undoTarget.value = null;
    lastAdopted.value = null;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '撤销接管失败';
  } finally {
    busy.value = '';
  }
}

async function removeItem(item: ForeignItem) {
  if (busy.value) return;
  busy.value = `remove:${item.id}`;
  error.value = '';
  try {
    const result = await dashboardApi.removeForeign(item.id);
    if (!result.ok) throw new Error(result.error || '移除失败');
    toast.success('已备份并移除', item.name);
    removeTarget.value = null;
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : '移除失败';
  } finally {
    busy.value = '';
  }
}

function openHost(hostId: string) {
  void router.push({ path: '/installed', query: { from: 'hosts', host: hostId } });
}

function goMatrix(host: HostSummary) {
  void router.push({ path: '/matrix', query: { host: host.id } });
}

function goInstall(host: HostSummary) {
  void router.push({ path: '/plugins', query: { host: host.id } });
}

function kindLabel(kind: string) {
  return ({
    'claude-hook': 'Hook',
    'cursor-hook': 'Hook',
    'orphan-shim': '兼容垫片',
    shim: '兼容垫片',
    skill: 'Skill',
    'claude-plugin-source': '插件来源',
  } as Record<string, string>)[kind] || kind;
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="宿主接入" description="查看各 AI 编码宿主的检测状态与生效方式，接管或清理本机未纳入管理的项目。">
    <template #actions><AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="14" />重新检测</AppButton></template>
  </PageHeader>

  <AppAlert v-if="error" tone="danger" title="操作未完成" :description="error">
    <div class="alert-actions">
      <AppButton size="sm" :loading="loading" @click="load"><AppIcon v-if="!loading" name="refresh" :size="13" />重试</AppButton>
    </div>
  </AppAlert>

  <section class="section-header">
    <div>
      <h2>已识别的宿主</h2>
      <p>插件代码更新后下次触发即生效；新增或变更 Hook / 技能配置后，需新开宿主会话或重启客户端加载。点击卡片主体可查看并编辑该宿主的接入配置。</p>
    </div>
    <label class="switch-row">
      <button
        type="button"
        class="switch"
        role="switch"
        :aria-checked="showUndetected"
        :class="{ on: showUndetected }"
        @click="showUndetected = !showUndetected"
      ><span /></button>
      显示未检测宿主
    </label>
  </section>

  <AppSkeleton v-if="loading && !overview" variant="cards" :count="3" />
  <section v-else class="host-grid">
    <article
      v-for="host in hosts"
      :key="host.id"
      class="card host-card"
      :class="{ 'is-undetected': host.notDetected }"
    >
      <div
        class="host-main"
        role="button"
        tabindex="0"
        :aria-label="`查看 ${host.label} 的安装记录与接入配置`"
        @click="openHost(host.id)"
        @keydown.enter.prevent="openHost(host.id)"
        @keydown.space.prevent="openHost(host.id)"
      >
        <header>
          <strong>{{ host.label }}</strong>
          <AppBadge v-if="host.notDetected" tone="neutral">未检测</AppBadge>
          <AppBadge v-else-if="host.virtual" tone="info">协议接入</AppBadge>
          <AppBadge v-else tone="success">已检测</AppBadge>
        </header>
        <div class="level-row">
          <AppBadge variant="outline" tone="neutral" :title="levelMeta(host.level).hint">
            {{ levelMeta(host.level).label }}
          </AppBadge>
          <span v-if="host.running" class="running-tag"><span class="dot" />运行中</span>
        </div>
        <p class="activation">{{ host.activation || levelMeta(host.level).hint }}</p>
        <div class="host-stats num">
          <span><strong>{{ hostStats(host.id).installed }}</strong> 已装插件</span>
          <span class="stat-sep">·</span>
          <span :class="{ 'warn-text': hostStats(host.id).issues > 0 }">
            <strong>{{ hostStats(host.id).issues }}</strong> 异常
          </span>
          <AppIcon name="arrowRight" :size="12" class="card-arrow" />
        </div>
      </div>
      <footer class="host-actions">
        <AppButton size="sm" variant="secondary" title="在接入矩阵中仅查看该宿主" @click="goMatrix(host)">
          <AppIcon name="matrix" :size="12" />查看矩阵
        </AppButton>
        <AppButton size="sm" variant="secondary" title="前往插件库并预选该宿主进行安装" @click="goInstall(host)">
          <AppIcon name="plus" :size="12" />安装插件
        </AppButton>
        <AppButton size="sm" variant="ghost" title="管理该宿主的插件接入配置（启停 / 重装 / 卸载）" @click="openHost(host.id)">
          <AppIcon name="edit" :size="12" />编辑配置
        </AppButton>
      </footer>
    </article>
  </section>

  <section class="section-header foreign-header">
    <div><h2>未纳入管理的本机项目</h2><p>接管只登记现状并保留原配置；移除由后端先备份再执行。无法安全处理的项目仅报告。</p></div>
    <AppBadge :tone="unmanaged.length ? 'warning' : 'success'">{{ unmanaged.length }} 项</AppBadge>
  </section>

  <div v-if="lastAdopted" class="adopted-banner card" role="status">
    <span class="adopted-icon"><AppIcon name="check" :size="13" /></span>
    <div class="adopted-copy">
      <strong>已接管「{{ lastAdopted.item.name }}」</strong>
      <p>已按现状登记为安装记录，原配置未改动；可在「已安装」中统一启停，或撤销本次接管。</p>
    </div>
    <AppButton size="sm" variant="secondary" @click="openHost('claude-code')">查看已安装</AppButton>
    <AppButton size="sm" variant="ghost" :disabled="Boolean(busy)" @click="undoTarget = lastAdopted">撤销接管</AppButton>
    <AppButton size="sm" variant="ghost" aria-label="关闭接管提示" @click="lastAdopted = null"><AppIcon name="x" :size="13" /></AppButton>
  </div>

  <AppTable v-if="!groupedUnmanaged.length" :loading="loading" empty empty-text="未发现未纳入管理的项目" />
  <template v-else>
    <section v-for="group in groupedUnmanaged" :key="group.key" class="foreign-group" :data-group="group.key">
      <div class="group-head">
        <h3>{{ group.label }}<span class="num group-count">{{ group.items.length }}</span></h3>
        <p>{{ group.hint }}</p>
      </div>
      <AppTable :loading="loading">
        <template #head>
          <tr><th style="width: 96px">类型</th><th>名称与详情</th><th>位置</th><th style="width: 150px">操作</th></tr>
        </template>
        <tr v-for="item in group.items" :key="item.id">
          <td><AppBadge tone="neutral">{{ kindLabel(item.kind) }}</AppBadge></td>
          <td><strong>{{ item.name }}</strong><p class="cell-detail">{{ item.detail }}</p></td>
          <td class="mono location">{{ item.location }}</td>
          <td>
            <div class="row-actions">
              <AppButton v-if="item.adoptable" size="sm" variant="primary" :loading="busy === `adopt:${item.id}`" :disabled="Boolean(busy)" @click="openAdoptPreview(item)">接管</AppButton>
              <AppButton v-if="item.removable" size="sm" variant="danger" :disabled="Boolean(busy)" @click="removeTarget = item">移除</AppButton>
              <span v-if="!item.adoptable && !item.removable" class="muted">仅报告</span>
            </div>
          </td>
        </tr>
      </AppTable>
    </section>
  </template>

  <AppConfirmDialog
    :model-value="Boolean(adoptTarget)"
    title="接管外部配置前确认"
    tone="primary"
    confirm-label="确认接管"
    cancel-label="取消"
    :busy="Boolean(adoptTarget && busy === `adopt:${adoptTarget.id}`)"
    :description="adoptTarget ? `将把「${adoptTarget.name}」按现状登记到 aimux 安装记录并纳入统一管理。接管本身不改动宿主现有配置内容；原配置路径会被记录，后续禁用或卸载前会自动备份原配置。` : ''"
    :items="adoptTarget ? [
      { label: '接管对象', detail: `${adoptTarget.name}${adoptTarget.detail ? ` · ${adoptTarget.detail}` : ''}` },
      { label: '原配置位置（后续写前备份）', detail: adoptTarget.location },
      { label: '纳管后的变化', detail: '生成 adopted 安装记录，可在「已安装」中启用 / 禁用 / 卸载；不影响宿主当前独立运行' },
    ] : []"
    @update:model-value="!$event && (adoptTarget = null)"
    @confirm="confirmAdopt"
  />

  <AppConfirmDialog
    :model-value="Boolean(undoTarget)"
    :title="undoTarget ? `撤销接管「${undoTarget.item.name}」` : '撤销接管'"
    tone="warning"
    confirm-label="仅移除纳管记录"
    cancel-label="保留接管"
    :busy="Boolean(undoTarget && busy === `undo:${undoTarget.recordId}`)"
    description="撤销接管只会删除 aimux 中的 adopted 纳管记录，不会修改或删除宿主配置中的原 Hook——该第三方 Hook 将继续在宿主中独立生效，并重新出现在下方「未纳入管理的本机项目」中。"
    :items="undoTarget ? [
      { label: '保留不动', detail: `宿主原配置 ${undoTarget.item.location} 中的 Hook 继续生效` },
      { label: '移除记录', detail: `删除 aimux 安装记录 ${undoTarget.recordId}（如需彻底删除 Hook，可在未管理列表中点「移除」）` },
    ] : []"
    @update:model-value="!$event && (undoTarget = null)"
    @confirm="confirmUndoAdopt"
  />

  <AppConfirmDialog
    :model-value="Boolean(removeTarget)"
    title="移除未管理的第三方项"
    tone="danger"
    confirm-label="备份并移除"
    :busy="Boolean(removeTarget && busy === `remove:${removeTarget.id}`)"
    :description="removeTarget ? `将移除「${removeTarget.name}」。此操作不代表接管，后续不会由 aimux 自动恢复。` : ''"
    :items="removeTarget ? [
      { label: '修改前自动备份', detail: removeTarget.location },
      { label: '不影响已安装的 aimux 插件', detail: '仅清理该第三方项自身配置' },
    ] : []"
    @update:model-value="!$event && (removeTarget = null)"
    @confirm="removeTarget && removeItem(removeTarget)"
  />
</template>

<style scoped>
.alert-actions { margin-top: 8px; }
.section-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin: 20px 0 10px; }
.section-header h2 { margin: 0; font-size: 15px; }
.section-header p { max-width: 760px; margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.6; }
.switch-row { display: inline-flex; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 12px; white-space: nowrap; cursor: pointer; }
.switch { position: relative; width: 30px; height: 17px; padding: 0; border: 0; border-radius: 999px; background: var(--border-strong); cursor: pointer; transition: background var(--dur-fast) ease; }
.switch span { position: absolute; top: 2px; left: 2px; width: 13px; height: 13px; border-radius: 50%; background: #fff; transition: transform var(--dur-fast) ease; }
.switch.on { background: var(--accent); }
.switch.on span { transform: translateX(13px); }
.host-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.host-card { display: flex; flex-direction: column; padding: 0; overflow: hidden; transition: border-color var(--dur-fast) ease, transform var(--dur-fast) ease; }
.host-card:hover { border-color: var(--accent); transform: translateY(-1px); }
.host-card.is-undetected { opacity: 0.78; }
.host-main { display: grid; flex: 1; gap: 8px; padding: 14px 14px 10px; text-align: left; cursor: pointer; outline: none; }
.host-main:focus-visible { box-shadow: inset 0 0 0 2px var(--accent-soft); }
.host-card header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.host-card header strong { font-size: 13.5px; color: var(--text-primary); }
.level-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.running-tag { display: inline-flex; align-items: center; gap: 4px; color: var(--text-muted); font-size: 11px; }
.running-tag .dot { width: 6px; height: 6px; border-radius: 50%; background: #22c55e; }
.activation { margin: 0; min-height: 32px; color: var(--text-secondary); font-size: 11.5px; line-height: 1.5; }
.host-stats { display: flex; align-items: center; gap: 5px; color: var(--text-secondary); font-size: 11.5px; }
.host-stats strong { color: var(--text-primary); font-weight: 650; }
.host-stats .warn-text, .host-stats .warn-text strong { color: var(--warning); }
.stat-sep { color: var(--text-muted); }
.card-arrow { margin-left: auto; color: var(--accent); opacity: 0; transition: opacity var(--dur-fast) ease; }
.host-card:hover .card-arrow { opacity: 1; }
.host-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 8px 10px; border-top: 1px solid var(--border-default); background: var(--bg-subtle); }
.foreign-header { margin-top: 28px; }
.adopted-banner { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; padding: 10px 12px; border-color: color-mix(in srgb, var(--success) 32%, var(--border-default)); background: color-mix(in srgb, var(--success-soft) 45%, var(--bg-surface)); }
.adopted-icon { display: grid; place-items: center; width: 24px; height: 24px; flex: 0 0 auto; border-radius: 50%; background: var(--success-soft); color: var(--success); }
.adopted-copy { flex: 1; min-width: 200px; }
.adopted-copy strong { font-size: 12.5px; }
.adopted-copy p { margin: 2px 0 0; color: var(--text-secondary); font-size: 11.5px; }
.foreign-group { margin-bottom: 16px; }
.group-head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; margin: 0 0 6px; }
.group-head h3 { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; font-weight: 600; }
.group-count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--bg-subtle); color: var(--text-secondary); font-size: 10.5px; font-weight: 600; }
.group-head p { margin: 0; color: var(--text-muted); font-size: 11.5px; }
.cell-detail { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.location { max-width: 300px; color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.row-actions { display: flex; gap: 6px; }
.muted { color: var(--text-muted); font-size: 12px; }
@media (max-width: 1000px) { .host-grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 680px) { .host-grid { grid-template-columns: 1fr; } .section-header { align-items: flex-start; flex-direction: column; } }
</style>
