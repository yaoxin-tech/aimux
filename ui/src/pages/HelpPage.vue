<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppButton from '@/components/base/AppButton.vue';
import AppIcon from '@/components/base/AppIcon.vue';
import PageHeader from '@/components/composed/PageHeader.vue';
import { HELP_SECTIONS, type HelpSection } from '@/data/helpManual';
import { useToast } from '@/composables/useToast';
import { copyText } from '@/utils/format';

interface InlineSeg { text: string; bold?: boolean; code?: boolean; hit?: boolean }

const route = useRoute();
const router = useRouter();
const toast = useToast();

const pageEl = ref<HTMLElement | null>(null);
const query = ref('');
const activeId = ref(HELP_SECTIONS[0]?.id || '');
const copiedKey = ref('');
let observer: IntersectionObserver | null = null;
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

/** Parse **bold** and `code` (including bold-wrapped code) into plain Vue segments. */
function parseInline(input: string, bold = false): InlineSeg[] {
  const re = bold ? /(`[^`]+`)/g : /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const out: InlineSeg[] = [];
  let last = 0;
  for (const match of input.matchAll(re)) {
    const idx = match.index ?? 0;
    if (idx > last) out.push({ text: input.slice(last, idx), bold });
    const token = match[0];
    if (token.startsWith('**')) out.push(...parseInline(token.slice(2, -2), true));
    else out.push({ text: token.slice(1, -1), code: true, bold });
    last = idx + token.length;
  }
  if (last < input.length) out.push({ text: input.slice(last), bold });
  return highlightHits(out);
}

/** Split parsed inline segments so query matches render as <mark> without v-html. */
function highlightHits(segs: InlineSeg[]): InlineSeg[] {
  const q = normalizedQuery.value;
  if (!q) return segs;
  const lowerQ = q.toLowerCase();
  const out: InlineSeg[] = [];
  for (const seg of segs) {
    const lower = seg.text.toLowerCase();
    let idx = 0;
    let found = lower.indexOf(lowerQ, idx);
    if (found === -1) { out.push(seg); continue; }
    while (found !== -1) {
      if (found > idx) out.push({ ...seg, text: seg.text.slice(idx, found), hit: false });
      out.push({ ...seg, text: seg.text.slice(found, found + q.length), hit: true });
      idx = found + q.length;
      found = lower.indexOf(lowerQ, idx);
    }
    if (idx < seg.text.length) out.push({ ...seg, text: seg.text.slice(idx), hit: false });
  }
  return out;
}

function sectionText(section: HelpSection): string {
  const parts = [section.title, section.summary, ...section.keywords];
  for (const group of section.groups) {
    if (group.heading) parts.push(group.heading);
    for (const block of group.blocks) {
      if (block.type === 'p' || block.type === 'callout') parts.push(block.text);
      if (block.type === 'list') parts.push(...block.items);
      if (block.type === 'code') parts.push(block.code);
      if (block.type === 'table') parts.push(...block.rows.flat());
    }
  }
  return parts.join(' ').toLowerCase();
}

const normalizedQuery = computed(() => query.value.trim().toLowerCase());
const visibleSections = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return HELP_SECTIONS;
  return HELP_SECTIONS.filter((section) => sectionText(section).includes(q));
});

const visibleToc = computed(() => (normalizedQuery.value ? visibleSections.value : HELP_SECTIONS));
const matchCount = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return 0;
  let total = 0;
  for (const section of visibleSections.value) {
    const text = sectionText(section);
    let idx = text.indexOf(q);
    while (idx !== -1) {
      total += 1;
      idx = text.indexOf(q, idx + q.length);
    }
  }
  return total;
});
let hitCursor = -1;

function scrollToNextHit() {
  const hits = Array.from(pageEl.value?.querySelectorAll<HTMLElement>('mark.search-hit') || []);
  if (!hits.length) return;
  hitCursor = (hitCursor + 1) % hits.length;
  const target = hits[hitCursor];
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  hits.forEach((el, i) => el.classList.toggle('is-current', i === hitCursor));
}

watch(query, () => { hitCursor = -1; });

function setupObserver() {
  observer?.disconnect();
  observer = null;
  const scrollRoot = pageEl.value?.closest('.content') ?? null;
  if (typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        const id = (entry.target as HTMLElement).dataset.sectionId;
        if (id) activeId.value = id;
      }
    }
  }, { root: scrollRoot, rootMargin: '-8% 0px -72% 0px', threshold: 0 });
  for (const el of pageEl.value?.querySelectorAll<HTMLElement>('[data-section-id]') || []) {
    observer.observe(el);
  }
}

function scrollToSection(id: string, smooth = true) {
  let target = id;
  try { target = decodeURIComponent(id); } catch { /* keep raw id */ }
  const el = Array.from(pageEl.value?.querySelectorAll<HTMLElement>('[data-section-id]') || [])
    .find((node) => node.dataset.sectionId === target);
  if (!el) return;
  activeId.value = id;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  el.scrollIntoView({ block: 'start', behavior: smooth && !reduced ? 'smooth' : 'auto' });
}

function goSection(id: string) {
  if (route.hash === `#${id}`) scrollToSection(id);
  else void router.replace({ path: '/help', hash: `#${id}` });
}

async function copyCode(key: string, code: string) {
  const ok = await copyText(code);
  if (!ok) {
    toast.error('复制失败', '请手动选择代码复制');
    return;
  }
  copiedKey.value = key;
  toast.success('已复制到剪贴板');
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { copiedKey.value = ''; }, 1600);
}

watch(visibleSections, async () => {
  await nextTick();
  setupObserver();
});

watch(() => route.hash, async (hash) => {
  if (route.path !== '/help' || !hash) return;
  await nextTick();
  scrollToSection(hash.slice(1), false);
});

onMounted(async () => {
  setupObserver();
  if (route.hash) {
    await nextTick();
    scrollToSection(route.hash.slice(1), false);
  }
});

onBeforeUnmount(() => {
  observer?.disconnect();
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <div ref="pageEl" class="help-page">
    <PageHeader title="帮助手册" description="在应用内查阅使用指南、宿主接入方式、内置插件说明与完整命令参考。">
      <template #actions>
        <label class="help-search">
          <AppIcon name="search" :size="14" />
          <input
            v-model="query"
            type="search"
            placeholder="搜索命令、插件或配置…"
            aria-label="搜索帮助手册"
          />
          <button v-if="query" type="button" aria-label="清除搜索" @click="query = ''">
            <AppIcon name="x" :size="13" />
          </button>
        </label>
      </template>
    </PageHeader>

    <div v-if="normalizedQuery" class="search-summary" role="status">
      <span>找到 <strong class="num">{{ visibleSections.length }}</strong> 个相关章节<template v-if="matchCount"> · <strong class="num">{{ matchCount }}</strong> 处匹配</template></span>
      <div class="summary-actions">
        <button v-if="matchCount" type="button" @click="scrollToNextHit">下一处匹配 ↓</button>
        <button type="button" @click="query = ''">清除搜索</button>
      </div>
    </div>

    <div v-if="!visibleSections.length" class="empty-state card">
      <AppIcon name="search" :size="22" />
      <strong>未找到「{{ query }}」相关内容</strong>
      <p>试试「安装」「PATH」「ACP」「备份」或「重启」等关键词。</p>
      <AppButton size="sm" @click="query = ''">查看全部章节</AppButton>
    </div>

    <div v-else class="help-layout">
      <aside class="help-toc" aria-label="手册目录">
        <div class="toc-label">目录</div>
        <button
          v-for="section in visibleToc"
          :key="section.id"
          type="button"
          class="toc-item"
          :class="{ active: activeId === section.id }"
          @click="goSection(section.id)"
        >
          <AppIcon :name="section.icon" :size="14" />
          <span>{{ section.title }}</span>
        </button>
        <div class="toc-foot">
          <strong>仍然遇到问题？</strong>
          <p>在「设置 → 关于」中一键复制已脱敏的诊断信息。</p>
          <button type="button" @click="router.push('/settings')">前往设置 <AppIcon name="arrowRight" :size="12" /></button>
        </div>
      </aside>

      <div class="help-sections">
        <section
          v-for="section in visibleSections"
          :id="`section-${section.id}`"
          :key="section.id"
          :data-section-id="section.id"
          class="help-section card"
        >
          <header class="section-head">
            <div class="section-icon"><AppIcon :name="section.icon" :size="17" /></div>
            <div>
              <h2>{{ section.title }}</h2>
              <p>{{ section.summary }}</p>
            </div>
          </header>

          <div v-for="(group, gi) in section.groups" :key="gi" class="section-group">
            <h3 v-if="group.heading">{{ group.heading }}</h3>
            <template v-for="(block, bi) in group.blocks" :key="bi">
              <p v-if="block.type === 'p'" class="block-p">
                <template v-for="(seg, si) in parseInline(block.text)" :key="si">
                  <mark v-if="seg.hit" class="search-hit">{{ seg.text }}</mark>
                  <code v-else-if="seg.code" class="inline-code">{{ seg.text }}</code>
                  <strong v-else-if="seg.bold">{{ seg.text }}</strong>
                  <template v-else>{{ seg.text }}</template>
                </template>
              </p>

              <ul v-else-if="block.type === 'list'" class="block-list">
                <li v-for="(item, ii) in block.items" :key="ii">
                  <template v-for="(seg, si) in parseInline(item)" :key="si">
                    <mark v-if="seg.hit" class="search-hit">{{ seg.text }}</mark>
                    <code v-else-if="seg.code" class="inline-code">{{ seg.text }}</code>
                    <strong v-else-if="seg.bold">{{ seg.text }}</strong>
                    <template v-else>{{ seg.text }}</template>
                  </template>
                </li>
              </ul>

              <div v-else-if="block.type === 'code'" class="code-block">
                <div class="code-bar">
                  <span>Shell</span>
                  <button type="button" @click="copyCode(`${section.id}-${gi}-${bi}`, block.code)">
                    <AppIcon :name="copiedKey === `${section.id}-${gi}-${bi}` ? 'check' : 'copy'" :size="12" />
                    {{ copiedKey === `${section.id}-${gi}-${bi}` ? '已复制' : '复制' }}
                  </button>
                </div>
                <pre><code>{{ block.code }}</code></pre>
              </div>

              <div v-else-if="block.type === 'table'" class="table-wrap">
                <table>
                  <thead v-if="block.headers">
                    <tr><th v-for="(h, hi) in block.headers" :key="hi">{{ h }}</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, ri) in block.rows" :key="ri">
                      <td v-for="(cell, ci) in row" :key="ci">
                        <template v-for="(seg, si) in parseInline(cell)" :key="si">
                          <mark v-if="seg.hit" class="search-hit">{{ seg.text }}</mark>
                          <code v-else-if="seg.code" class="inline-code">{{ seg.text }}</code>
                          <strong v-else-if="seg.bold">{{ seg.text }}</strong>
                          <template v-else>{{ seg.text }}</template>
                        </template>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div v-else-if="block.type === 'callout'" class="callout" :class="`tone-${block.tone || 'info'}`">
                <AppIcon :name="block.tone === 'warning' ? 'alert' : 'help'" :size="14" />
                <div>
                  <strong v-if="block.title">{{ block.title }}</strong>
                  <p>
                    <template v-for="(seg, si) in parseInline(block.text)" :key="si">
                      <mark v-if="seg.hit" class="search-hit">{{ seg.text }}</mark>
                      <code v-else-if="seg.code" class="inline-code">{{ seg.text }}</code>
                      <strong v-else-if="seg.bold">{{ seg.text }}</strong>
                      <template v-else>{{ seg.text }}</template>
                    </template>
                  </p>
                </div>
              </div>
            </template>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.help-page { display: grid; gap: 0; }
.help-search {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 260px;
  height: 30px;
  padding: 0 8px 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-muted);
  transition: border-color var(--dur-fast) ease, box-shadow var(--dur-fast) ease;
}
.help-search:focus-within { border-color: var(--accent); box-shadow: var(--ring); }
.help-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
}
.help-search input::-webkit-search-cancel-button { display: none; }
.help-search button {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.help-search button:hover { background: var(--bg-hover); color: var(--text-primary); }

.search-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: -4px 0 12px;
  padding: 7px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12px;
}
.search-summary button { border: 0; background: transparent; color: var(--accent); font-size: 12px; cursor: pointer; }
.summary-actions { display: inline-flex; gap: 12px; }
.search-hit { padding: 0 1px; border-radius: 2px; background: color-mix(in srgb, var(--warning) 28%, transparent); color: inherit; }
.search-hit.is-current { background: color-mix(in srgb, var(--warning) 55%, transparent); outline: 1px solid var(--warning); }

.help-layout {
  display: grid;
  grid-template-columns: 196px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.help-toc {
  position: sticky;
  top: 0;
  display: grid;
  gap: 2px;
  padding: 4px 0 12px;
}
.toc-label {
  padding: 0 10px 7px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.toc-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur-fast) ease, color var(--dur-fast) ease;
}
.toc-item:hover { background: var(--bg-hover); color: var(--text-primary); }
.toc-item.active { background: var(--bg-active); color: var(--accent); font-weight: 600; }
.toc-foot {
  display: grid;
  gap: 4px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}
.toc-foot strong { font-size: 12px; }
.toc-foot p { margin: 0; color: var(--text-muted); font-size: 11px; line-height: 1.5; }
.toc-foot button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  justify-self: start;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 11.5px;
  cursor: pointer;
}

.help-sections { display: grid; gap: 14px; min-width: 0; }
.help-section {
  scroll-margin-top: 12px;
  padding: 20px 22px;
}
.section-head {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-default);
}
.section-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--border-default));
  border-radius: var(--radius-md);
  background: var(--accent-soft);
  color: var(--accent);
}
.section-head h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
.section-head p { margin: 3px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.5; }

.section-group { display: grid; gap: 10px; margin-top: 14px; }
.section-group + .section-group { margin-top: 18px; padding-top: 16px; border-top: 1px dashed var(--border-default); }
.section-group h3 { margin: 0; font-size: 13px; font-weight: 650; color: var(--text-primary); }
.block-p { margin: 0; color: var(--text-secondary); font-size: 12.5px; line-height: 1.75; }
.block-p strong, .block-list strong, td strong { color: var(--text-primary); font-weight: 600; }

.inline-code {
  padding: 1px 5px;
  border: 1px solid var(--border-default);
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  overflow-wrap: break-word;
}

.block-list { display: grid; gap: 7px; margin: 0; padding-left: 18px; color: var(--text-secondary); font-size: 12.5px; line-height: 1.7; }
.block-list li::marker { color: var(--text-muted); }

.code-block {
  overflow: hidden;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}
.code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 28px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border-default);
  background: color-mix(in srgb, var(--bg-surface) 60%, transparent);
  color: var(--text-muted);
  font-size: 11px;
}
.code-bar button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
}
.code-bar button:hover { background: var(--bg-hover); color: var(--text-primary); }
.code-block pre {
  margin: 0;
  padding: 11px 14px;
  overflow-x: auto;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
}

.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
}
.table-wrap table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.6; }
.table-wrap th {
  padding: 7px 10px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--border-default);
}
.table-wrap td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-default);
  color: var(--text-secondary);
  vertical-align: top;
}
.table-wrap tr:last-child td { border-bottom: 0; }
.table-wrap td:first-child { color: var(--text-primary); font-weight: 500; }
.table-wrap table:has(thead) td:first-child { white-space: nowrap; word-break: keep-all; }
.table-wrap td:not(:first-child) { word-break: keep-all; }

.callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--info) 25%, var(--border-default));
  border-radius: var(--radius-md);
  background: var(--info-soft);
  color: var(--info);
}
.callout svg { margin-top: 2px; }
.callout strong { font-size: 12px; font-weight: 600; }
.callout p { margin: 2px 0 0; color: var(--text-secondary); font-size: 12px; line-height: 1.65; }

.empty-state {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 48px 24px;
  color: var(--text-muted);
  text-align: center;
}
.empty-state strong { color: var(--text-primary); font-size: 14px; }
.empty-state p { margin: 0 0 6px; font-size: 12px; }

@media (max-width: 820px) {
  .help-search { width: 100%; }
  .help-layout { grid-template-columns: 1fr; gap: 12px; }
  .help-toc {
    position: static;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0;
  }
  .toc-label, .toc-foot { display: none; }
  .toc-item { width: auto; min-height: 28px; padding: 4px 9px; }
  .help-section { padding: 16px; }
}
</style>
