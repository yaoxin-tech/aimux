<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { McpDefinition, McpInventoryItem, ResourcesResponse } from '@/api/types';
import AppAlert from '@/components/base/AppAlert.vue';
import AppBadge from '@/components/base/AppBadge.vue';
import AppButton from '@/components/base/AppButton.vue';
import AppDialog from '@/components/base/AppDialog.vue';
import AppEmptyState from '@/components/base/AppEmptyState.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import AppPath from '@/components/base/AppPath.vue';
import AppSkeleton from '@/components/base/AppSkeleton.vue';
import AppTable from '@/components/base/AppTable.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { useToast } from '@/composables/useToast';
import { useHostLabels } from '@/composables/useHostLabels';
import { usePageRefresh } from '@/composables/usePageRefresh';
import { syncQueryRef } from '@/composables/useUrlQuery';
import McpEditorDrawer, { type McpSubmitPayload } from '@/features/mcp/McpEditorDrawer.vue';
import { maskMcpEntry } from '@/features/mcp/mcpArgs';

interface Placement {
  host: string;
  scope: string;
}

const { hostLabel } = useHostLabels();
const toast = useToast();
const resources = ref<ResourcesResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const keyword = ref('');
const expandedTargets = ref<Set<string>>(new Set());
const expandedPreview = ref<Set<string>>(new Set());
const editorOpen = ref(false);
const editingDef = ref<McpDefinition | null>(null);
const removeTarget = ref<McpDefinition | null>(null);
const pending = reactive(new Set<string>());
const probeResults = reactive<Record<string, { ok: boolean; text: string }>>({});
const cardErrors = reactive<Record<string, string>>({});
syncQueryRef('q', keyword);

const mcpData = computed(() => resources.value?.mcp || { hosts: [], library: [], inventory: [] });
const filteredLibrary = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return mcpData.value.library;
  return mcpData.value.library.filter((d) => `${d.name} ${definitionText(d)} ${d.note || ''}`.toLowerCase().includes(kw));
});
const filteredInventory = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return mcpData.value.inventory;
  return mcpData.value.inventory.filter((i) => `${i.name} ${i.host} ${i.file}`.toLowerCase().includes(kw));
});
const projectDir = computed(() => resources.value?.projectDir || '');
const MCP_CELLS = [
  { host: 'claude-code', hostLabel: 'Claude Code', scope: 'user', scopeLabel: '用户级', label: 'Claude 用户' },
  { host: 'claude-code', hostLabel: 'Claude Code', scope: 'project', scopeLabel: '项目级', label: 'Claude 项目' },
  { host: 'cursor', hostLabel: 'Cursor', scope: 'user', scopeLabel: '用户级', label: 'Cursor 用户' },
  { host: 'cursor', hostLabel: 'Cursor', scope: 'project', scopeLabel: '项目级', label: 'Cursor 项目' },
];

function isPending(key: string) {
  return pending.has(key);
}

function isDefBusy(name: string) {
  return [...pending].some((key) => key === `save:${name}` || key === `remove:${name}` || key === `remove-all:${name}` || key.startsWith(`cell:${name}:`));
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    resources.value = await dashboardApi.resources();
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    loading.value = false;
  }
}

function definitionText(def: McpDefinition) {
  return def.type === 'http' || def.url
    ? def.url || ''
    : [def.command, ...(def.args || [])].filter((part): part is string => Boolean(part)).map((part, idx) => (idx > 0 && /\s/.test(part) ? `"${part}"` : part)).join(' ');
}

function hostEntry(def: McpDefinition): Record<string, unknown> {
  if (def.type === 'http' || def.url) {
    return {
      url: def.url || '',
      ...(def.headers && Object.keys(def.headers).length ? { headers: def.headers } : {}),
    };
  }
  return {
    command: def.command || '',
    ...(def.args?.length ? { args: def.args } : {}),
    ...(def.env && Object.keys(def.env).length ? { env: def.env } : {}),
  };
}

function maskedPreview(def: McpDefinition): string {
  return JSON.stringify(maskMcpEntry(hostEntry(def)), null, 2);
}

function envKeys(def: McpDefinition): string[] {
  return Object.keys(def.env || {});
}

function cellState(name: string, host: string, scope: string) {
  const item = mcpData.value.inventory.find((row) => row.name === name && row.host === host && row.scope === scope);
  if (item?.managed) return 'managed';
  if (item?.inLibrary) return 'in-library';
  if (item) return 'unmanaged';
  return 'absent';
}

function cellLabel(state: string) {
  return ({ managed: '已部署 · 移除', 'in-library': '登记', unmanaged: '接管', absent: '部署' } as Record<string, string>)[state] || '部署';
}

function cellBadge(state: string) {
  return ({
    managed: { tone: 'success' as const, text: '已部署' },
    'in-library': { tone: 'info' as const, text: '同名待登记' },
    unmanaged: { tone: 'warning' as const, text: '外部配置' },
    absent: { tone: 'neutral' as const, text: '未部署' },
  })[state] || { tone: 'neutral' as const, text: '未部署' };
}

function visibleCells(def: McpDefinition) {
  if (expandedTargets.value.has(def.name)) return MCP_CELLS;
  return MCP_CELLS.filter((cell, index) => index === 0 || cellState(def.name, cell.host, cell.scope) !== 'absent');
}

function toggleTargets(name: string) {
  const next = new Set(expandedTargets.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  expandedTargets.value = next;
}

function togglePreview(name: string) {
  const next = new Set(expandedPreview.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  expandedPreview.value = next;
}

function openAdd() {
  editingDef.value = null;
  editorOpen.value = true;
}

function openEdit(def: McpDefinition) {
  editingDef.value = def;
  editorOpen.value = true;
}

function defToPayload(def: McpDefinition): McpSubmitPayload {
  const payload: McpSubmitPayload = { name: def.name };
  if (def.note) payload.note = def.note;
  if (def.type === 'http' || def.url) {
    payload.url = def.url || '';
    if (def.headers && Object.keys(def.headers).length) payload.headers = { ...def.headers };
  } else {
    payload.command = def.command || '';
    if (def.args?.length) payload.args = [...def.args];
    if (def.env && Object.keys(def.env).length) payload.env = { ...def.env };
  }
  return payload;
}

async function saveServer(payload: McpSubmitPayload) {
  const key = `save:${payload.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  try {
    const res = await dashboardApi.resourceAction('mcp', 'add', { ...payload });
    if (!res?.ok) throw new Error(res?.error || '保存失败');
    await load();
    editorOpen.value = false;
    editingDef.value = null;
    toast.success(`已保存 MCP Server：${payload.name}`);
  } catch (err) {
    toast.error('保存 MCP Server 失败', err instanceof Error ? err.message : '操作失败');
  } finally {
    pending.delete(key);
  }
}

async function cellAction(cell: { host: string; scope: string; label: string }, def: McpDefinition) {
  const state = cellState(def.name, cell.host, cell.scope);
  const key = `cell:${def.name}:${cell.host}:${cell.scope}`;
  if (pending.has(key)) return;
  pending.add(key);
  delete cardErrors[def.name];
  try {
    const action = state === 'managed' ? 'undeploy' : state === 'unmanaged' ? 'adopt' : 'deploy';
    const res = await dashboardApi.resourceAction('mcp', action, {
      name: def.name, host: cell.host, scope: cell.scope,
    });
    if (!res?.ok) throw new Error(res?.error || '操作失败');
    await load();
    const msg = state === 'managed'
      ? `${def.name} 已从 ${cell.label} 移除`
      : state === 'unmanaged'
        ? `已接管 ${cell.label} 的 ${def.name}`
        : state === 'in-library'
          ? `已登记 ${cell.label} 的同名配置`
          : `${def.name} 已部署到 ${cell.label}`;
    if (state === 'managed') {
      toast.success(msg, undefined, {
        action: {
          label: '撤销',
          run: async () => {
            await dashboardApi.resourceAction('mcp', 'deploy', { name: def.name, host: cell.host, scope: cell.scope }).catch(() => null);
            await load();
          },
        },
      });
    } else {
      toast.success(msg);
    }
  } catch (err) {
    cardErrors[def.name] = err instanceof Error ? err.message : '操作失败';
  } finally {
    pending.delete(key);
  }
}

/** Probe failures stay strictly inside the owning card (never global alert/toast). */
async function probe(def: McpDefinition) {
  const key = `probe:${def.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  delete probeResults[def.name];
  delete cardErrors[def.name];
  try {
    const res = await dashboardApi.resourceAction('mcp', 'probe', { name: def.name });
    if (res?.ok) {
      const latency = typeof res.latencyMs === 'number' ? ` · ${res.latencyMs}ms` : '';
      const status = typeof res.status === 'number' ? `HTTP ${res.status}` : '握手成功';
      probeResults[def.name] = { ok: true, text: `${status}${latency}` };
    } else {
      probeResults[def.name] = { ok: false, text: res?.error || '探测未通过' };
    }
  } catch (err) {
    probeResults[def.name] = { ok: false, text: err instanceof Error ? err.message : '探测未通过' };
  } finally {
    pending.delete(key);
  }
}

function adopt(item: McpInventoryItem) {
  const key = `adopt:${item.name}:${item.host}:${item.scope}`;
  if (pending.has(key)) return;
  pending.add(key);
  return dashboardApi.resourceAction('mcp', 'adopt', {
    name: item.name,
    host: item.host,
    scope: item.scope,
  }).then(async (res) => {
    if (!res?.ok) throw new Error(res?.error || '接管失败');
    await load();
    toast.success(`已接管 MCP Server：${item.name}`);
  }).catch((err) => {
    cardErrors[`inv:${item.name}:${item.host}:${item.scope}`] = err instanceof Error ? err.message : '接管失败';
  }).finally(() => {
    pending.delete(key);
  });
}

function managedPlacements(name: string): Placement[] {
  return mcpData.value.inventory
    .filter((row) => row.name === name && row.managed)
    .map((row) => ({ host: row.host, scope: row.scope }));
}

function placementLabel(p: Placement): string {
  const cell = MCP_CELLS.find((c) => c.host === p.host && c.scope === p.scope);
  return cell ? cell.label : `${hostLabel(p.host)} / ${p.scope === 'project' ? '项目级' : '用户级'}`;
}

async function doRemove(def: McpDefinition, includeUndeploy: boolean) {
  const placements = managedPlacements(def.name);
  const key = includeUndeploy ? `remove-all:${def.name}` : `remove:${def.name}`;
  if (pending.has(key)) return;
  pending.add(key);
  try {
    if (includeUndeploy) {
      for (const p of placements) {
        const u = await dashboardApi.resourceAction('mcp', 'undeploy', { name: def.name, host: p.host, scope: p.scope });
        if (!u?.ok) throw new Error(`从 ${placementLabel(p)} 移除失败：${u?.error || '未知错误'}`);
      }
    }
    const res = await dashboardApi.resourceAction('mcp', 'remove', { name: def.name });
    if (!res?.ok) throw new Error(res?.error || '删除失败');
    removeTarget.value = null;
    await load();
    toast.success(`已从库中删除：${def.name}`, includeUndeploy ? '已同步移除各宿主部署' : undefined, {
      action: {
        label: '撤销',
        run: async () => {
          const restore = await dashboardApi.resourceAction('mcp', 'add', { ...defToPayload(def) }).catch(() => null);
          if (!restore?.ok) {
            toast.error('撤销失败', restore?.error || '无法恢复定义');
            return;
          }
          for (const p of placements) {
            await dashboardApi.resourceAction('mcp', 'deploy', { name: def.name, host: p.host, scope: p.scope }).catch(() => null);
          }
          await load();
          toast.success(`已恢复 MCP Server：${def.name}`);
        },
      },
    });
  } catch (err) {
    cardErrors[def.name] = err instanceof Error ? err.message : '删除失败';
    removeTarget.value = null;
  } finally {
    pending.delete(key);
  }
}

usePageRefresh(load);
onMounted(load);
</script>

<template>
  <PageHeader title="MCP" description="统一维护 MCP Server 定义，逐端部署；只写格式已核实的宿主配置（Claude Code / Cursor）。">
    <template #actions>
      <div class="search-box">
        <AppIcon name="search" :size="13" />
        <input v-model="keyword" type="search" placeholder="筛选名称 / 命令…" aria-label="筛选 MCP" />
      </div>
      <AppButton variant="primary" size="sm" @click="openAdd"><AppIcon name="plus" :size="13" />添加 MCP 服务器</AppButton>
    </template>
  </PageHeader>

  <AppAlert v-if="loadError" tone="danger" title="加载失败" :description="loadError" />

  <AppSkeleton v-if="loading && !resources" variant="rows" :count="2" />
  <template v-else>
    <div class="section-title library-head">
      <div>
        <h2>共通库（{{ mcpData.library.length }}）</h2>
        <p>用户级写入宿主全局配置；项目级写入当前项目目录下的配置文件。</p>
      </div>
      <p v-if="mcpData.library.length" class="project-hint">项目级目标目录：<AppPath :value="projectDir" :max="56" /></p>
    </div>
    <AppEmptyState v-if="!mcpData.library.length" class="card" icon="mcp" title="库中还没有 MCP Server" description="点击右上角「添加 MCP 服务器」新建，或从下方接管宿主中已有的同名 Server。">
      <AppButton variant="primary" size="sm" @click="openAdd"><AppIcon name="plus" :size="13" />添加 MCP 服务器</AppButton>
    </AppEmptyState>
    <AppEmptyState v-else-if="!filteredLibrary.length" class="card" icon="search" title="没有匹配的 MCP Server" description="换个关键词试试，或清空搜索框。" />
    <section v-else class="mcp-list">
      <article v-for="def in filteredLibrary" :key="def.name" class="card mcp-card">
        <header>
          <div class="mcp-title">
            <h2>{{ def.name }}</h2>
            <AppBadge :tone="def.type === 'http' || def.url ? 'info' : 'neutral'" variant="outline">{{ def.type === 'http' || def.url ? 'HTTP' : 'stdio' }}</AppBadge>
            <span v-if="probeResults[def.name]?.ok" class="probe-chip ok" :title="probeResults[def.name].text">
              <AppIcon name="check" :size="11" />{{ probeResults[def.name].text }}
            </span>
          </div>
          <div class="mcp-actions">
            <AppButton size="sm" variant="ghost" :aria-expanded="Boolean(expandedPreview.has(def.name))" @click="togglePreview(def.name)">
              {{ expandedPreview.has(def.name) ? '收起预览' : '部署预览' }}
            </AppButton>
            <AppButton size="sm" variant="ghost" :loading="isPending(`probe:${def.name}`)" title="发送 initialize 握手探测连通性" @click="probe(def)">
              <AppIcon v-if="!isPending(`probe:${def.name}`)" name="activity" :size="13" />探测
            </AppButton>
            <AppButton size="sm" variant="ghost" :disabled="isDefBusy(def.name)" @click="openEdit(def)">
              <AppIcon name="edit" :size="12" />编辑
            </AppButton>
            <AppButton size="sm" variant="ghost" class="danger-text" :disabled="isDefBusy(def.name)" @click="removeTarget = def">
              <AppIcon name="trash" :size="13" />删除
            </AppButton>
          </div>
        </header>
        <p class="mono def-line">{{ definitionText(def) }}</p>
        <div v-if="envKeys(def).length" class="env-line">
          <span class="env-label">环境变量：</span>
          <code v-for="key in envKeys(def)" :key="key" class="mono env-key">{{ key }}=••••••</code>
        </div>
        <p v-if="def.note" class="mcp-note"><AppIcon name="message" :size="12" />{{ def.note }}</p>

        <div v-if="probeResults[def.name] && !probeResults[def.name].ok" class="inline-error" role="alert">
          <AppIcon name="alert" :size="13" />
          <span>连通性探测未通过：{{ probeResults[def.name].text }}</span>
          <button type="button" aria-label="关闭探测错误" @click="delete probeResults[def.name]"><AppIcon name="x" :size="12" /></button>
        </div>
        <div v-if="cardErrors[def.name]" class="inline-error" role="alert">
          <AppIcon name="alert" :size="13" />
          <span>{{ cardErrors[def.name] }}</span>
          <button type="button" aria-label="关闭错误提示" @click="delete cardErrors[def.name]"><AppIcon name="x" :size="12" /></button>
        </div>

        <div v-if="expandedPreview.has(def.name)" class="deploy-preview">
          <div class="deploy-preview-head">
            <strong>将写入宿主 <code>mcpServers.{{ def.name }}</code> 的配置</strong>
            <span>环境变量 / 请求头的值已脱敏</span>
          </div>
          <pre class="mono">{{ maskedPreview(def) }}</pre>
        </div>

        <div class="deploy-grid">
          <div v-for="cell in visibleCells(def)" :key="`${cell.host}-${cell.scope}`" class="deploy-target">
            <div class="deploy-meta">
              <strong>{{ cell.hostLabel }}</strong>
              <span>{{ cell.scopeLabel }}</span>
            </div>
            <AppBadge :tone="cellBadge(cellState(def.name, cell.host, cell.scope)).tone" variant="outline">
              {{ cellBadge(cellState(def.name, cell.host, cell.scope)).text }}
            </AppBadge>
            <AppButton
              size="sm"
              :variant="cellState(def.name, cell.host, cell.scope) === 'absent' ? 'primary' : 'secondary'"
              :loading="isPending(`cell:${def.name}:${cell.host}:${cell.scope}`)"
              @click="cellAction(cell, def)"
            >{{ cellLabel(cellState(def.name, cell.host, cell.scope)) }}</AppButton>
          </div>
        </div>
        <button
          v-if="visibleCells(def).length < MCP_CELLS.length || expandedTargets.has(def.name)"
          type="button"
          class="more-targets-btn"
          @click="toggleTargets(def.name)"
        >
          <AppIcon :name="expandedTargets.has(def.name) ? 'chevron-up' : 'chevron-down'" :size="12" />
          {{ expandedTargets.has(def.name) ? '收起部署目标' : `选择部署范围 / 项目（还有 ${MCP_CELLS.length - visibleCells(def).length} 个）…` }}
        </button>
      </article>
    </section>
  </template>

  <section class="section-title">
    <h2>宿主中的 MCP 配置</h2>
    <p>未接管项只展示；同名但内容不同的配置不会被静默覆盖。</p>
  </section>
  <AppTable :loading="loading" :empty="!filteredInventory.length" :empty-text="mcpData.inventory.length ? '没有匹配的宿主配置' : '宿主配置中暂无 MCP Server'">
    <template #head><tr><th>名称</th><th>宿主 / 作用域</th><th>状态</th><th>操作</th></tr></template>
    <tr v-for="item in filteredInventory" :key="`${item.name}-${item.host}-${item.scope}`">
      <td>
        <strong>{{ item.name }}</strong>
        <p class="mono detail">{{ item.file }}</p>
        <p v-if="cardErrors[`inv:${item.name}:${item.host}:${item.scope}`]" class="row-error" role="alert">{{ cardErrors[`inv:${item.name}:${item.host}:${item.scope}`] }}</p>
      </td>
      <td class="whitespace-nowrap">{{ hostLabel(item.host) }} / {{ item.scope === 'project' ? '项目级' : '用户级' }}</td>
      <td><AppBadge :tone="item.managed ? 'success' : item.inLibrary ? 'info' : 'warning'">{{ item.managed ? '已接管' : item.inLibrary ? '库中同名' : '未管理' }}</AppBadge></td>
      <td><AppButton v-if="!item.managed" size="sm" :loading="isPending(`adopt:${item.name}:${item.host}:${item.scope}`)" @click="adopt(item)">接管</AppButton><span v-else class="muted">—</span></td>
    </tr>
  </AppTable>

  <McpEditorDrawer
    v-model="editorOpen"
    :editing="editingDef"
    :existing-names="mcpData.library.map((d) => d.name)"
    :saving="editingDef ? isPending(`save:${editingDef.name}`) : [...pending].some((k) => k.startsWith('save:'))"
    @submit="saveServer"
  />

  <AppDialog :model-value="Boolean(removeTarget)" title="删除 MCP Server" width="520px" :close-on-overlay="false" :busy="Boolean(removeTarget && (isPending(`remove:${removeTarget.name}`) || isPending(`remove-all:${removeTarget.name}`)))" @update:model-value="!$event && (removeTarget = null)">
    <div v-if="removeTarget" class="remove-body">
      <p class="remove-desc">将删除共通库中的定义「<strong>{{ removeTarget.name }}</strong>」。删除后可通过 Toast「撤销」恢复定义与部署。</p>
      <div v-if="managedPlacements(removeTarget.name).length" class="remove-placements">
        <p class="warn-line"><AppIcon name="alert" :size="13" />该 Server 仍部署在以下 {{ managedPlacements(removeTarget.name).length }} 个位置，直接删除会被阻止：</p>
        <ul>
          <li v-for="p in managedPlacements(removeTarget.name)" :key="`${p.host}:${p.scope}`">
            <strong>{{ placementLabel(p) }}</strong>
            <span>{{ p.scope === 'project' ? projectDir : '宿主全局配置' }}</span>
          </li>
        </ul>
      </div>
      <p v-else class="ok-line"><AppIcon name="check" :size="13" />当前没有已接管的宿主部署，可直接从库中删除。</p>
    </div>
    <template #footer>
      <AppButton :disabled="Boolean(removeTarget && (isPending(`remove:${removeTarget.name}`) || isPending(`remove-all:${removeTarget.name}`)))" @click="removeTarget = null">取消</AppButton>
      <AppButton
        v-if="removeTarget && managedPlacements(removeTarget.name).length"
        variant="danger"
        :loading="isPending(`remove-all:${removeTarget.name}`)"
        @click="doRemove(removeTarget, true)"
      >从所有宿主移除并删除</AppButton>
      <AppButton
        v-else
        variant="danger"
        :loading="Boolean(removeTarget && isPending(`remove:${removeTarget.name}`))"
        @click="removeTarget && doRemove(removeTarget, false)"
      >确认删除</AppButton>
    </template>
  </AppDialog>
</template>

<style scoped>
.search-box { display: flex; align-items: center; gap: 6px; width: 200px; padding: 0 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-muted); }
.search-box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.search-box input { width: 100%; height: 28px; padding: 0; border: 0; background: transparent; outline: none; font-size: 12px; }
.danger-text { color: var(--danger); }

.section-title { margin: 22px 0 10px; }
.section-title h2 { margin: 0; font-size: 15px; font-weight: 600; }
.section-title p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; }
.library-head { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 6px 16px; margin-top: 4px; }
.project-hint { margin: 0; color: var(--text-muted); font-size: 11.5px; overflow-wrap: anywhere; }
.project-hint code { color: var(--text-secondary); }

.mcp-list { display: grid; gap: 12px; }
.mcp-card { display: grid; gap: 10px; padding: 14px 16px; }
.mcp-card > header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.mcp-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.mcp-card h2 { margin: 0; font-size: 14.5px; font-weight: 600; }
.mcp-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; flex-shrink: 0; }
.def-line { margin: 0; padding: 7px 10px; border-radius: var(--radius-sm); background: var(--bg-subtle); color: var(--text-secondary); font-size: 11.5px; overflow-wrap: anywhere; }
.env-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 11.5px; color: var(--text-secondary); }
.env-key { padding: 1px 6px; border-radius: 4px; background: var(--bg-subtle); color: var(--text-muted); font-size: 11px; }
.mcp-note { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--text-secondary); font-size: 12px; }
.probe-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 550; }
.probe-chip.ok { background: var(--success-soft); color: var(--success); }
.inline-error { display: flex; align-items: flex-start; gap: 6px; padding: 7px 10px; border-radius: var(--radius-sm); background: var(--danger-soft); color: var(--danger); font-size: 11.5px; line-height: 1.5; }
.inline-error span { flex: 1; overflow-wrap: anywhere; }
.inline-error button { display: grid; place-items: center; padding: 1px; border: 0; background: transparent; color: inherit; cursor: pointer; }

.deploy-preview { padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.deploy-preview-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; font-size: 11.5px; }
.deploy-preview-head span { color: var(--text-muted); font-size: 11px; }
.deploy-preview pre { max-height: 200px; overflow: auto; margin: 0; color: var(--text-secondary); font-size: 11.5px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }

.more-targets-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; justify-self: center; padding: 2px 8px; border: 0; background: transparent; color: var(--text-muted); font-size: 11px; cursor: pointer; }
.more-targets-btn:hover { color: var(--accent); }

.deploy-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding-top: 2px; }
.deploy-target { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 8px 9px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); }
.deploy-meta { display: grid; gap: 1px; min-width: 0; }
.deploy-meta strong { font-size: 12px; font-weight: 600; }
.deploy-meta span { color: var(--text-muted); font-size: 11px; }

.detail { max-width: 460px; margin: 3px 0 0; color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.row-error { margin: 4px 0 0; color: var(--danger); font-size: 11px; }
.whitespace-nowrap { white-space: nowrap; }
.muted { color: var(--text-muted); }

.remove-body { display: grid; gap: 12px; }
.remove-desc { margin: 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.6; }
.remove-placements ul { display: grid; gap: 6px; margin: 8px 0 0; padding: 10px 12px; border: 1px solid var(--border-default); border-radius: var(--radius-sm); background: var(--bg-subtle); list-style: none; }
.remove-placements li { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.remove-placements li span { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.warn-line, .ok-line { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; }
.warn-line { color: var(--warning); }
.ok-line { color: var(--success); }

@media (max-width: 1100px) {
  .deploy-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .deploy-grid { grid-template-columns: 1fr; }
  .search-box { width: 150px; }
}
</style>
