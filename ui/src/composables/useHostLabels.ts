import { onMounted, ref, watch, type Ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import type { OverviewResponse } from '@/api/types';

/** Fallback labels aligned with src/client/hosts/detect.js + ACP clients. */
const STATIC_HOST_LABELS: Record<string, string> = {
  'claude-code': 'Claude Code',
  'codex-cli': 'Codex CLI',
  codex: 'Codex CLI',
  'gemini-cli': 'Gemini CLI',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  trae: 'Trae',
  qoder: 'Qoder',
  kimi: 'Kimi CLI',
  'qwen-code': 'Qwen Code',
  zcode: 'Z Code',
  windsurf: 'Windsurf',
  atlasbuddy: 'AtlasBuddy',
  codebuddy: 'CodeBuddy',
  iflow: 'iFlow CLI',
  deepseek: 'DeepSeek（桥接）',
  acp: 'ACP 桥（协议中间件）',
};

let cachedOverview: OverviewResponse | null = null;
let inflight: Promise<OverviewResponse | null> | null = null;

function loadOverviewShared(): Promise<OverviewResponse | null> {
  if (cachedOverview) return Promise.resolve(cachedOverview);
  if (typeof dashboardApi.overview !== 'function') return Promise.resolve(null);
  if (!inflight) {
    inflight = dashboardApi.overview()
      .then((res) => {
        cachedOverview = res;
        return res;
      })
      .catch(() => null)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function invalidateHostLabels() {
  cachedOverview = null;
  inflight = null;
}

/**
 * Unified host display names. Pass an existing hosts ref when the page already
 * fetched overview/matrix data to avoid an extra request.
 */
export function useHostLabels(hostsSource?: Ref<Array<{ id: string; label: string }> | undefined>) {
  const dynamicLabels = ref<Record<string, string>>({});

  function apply(hosts?: Array<{ id: string; label: string }>) {
    if (!hosts?.length) return;
    const next: Record<string, string> = {};
    for (const h of hosts) if (h?.id && h?.label) next[h.id] = h.label;
    dynamicLabels.value = next;
  }

  if (hostsSource) {
    watch(hostsSource, (hosts) => apply(hosts), { immediate: true, deep: true });
  } else {
    onMounted(() => {
      void loadOverviewShared().then((res) => apply(res?.hosts));
    });
  }

  function hostLabel(id?: string): string {
    if (!id) return '未知宿主';
    return dynamicLabels.value[id] || STATIC_HOST_LABELS[id] || id;
  }

  return { hostLabel };
}
