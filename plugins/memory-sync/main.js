/**
 * memory-sync plugin module (see src/client/sdk.js for the contract).
 *
 * One project, many terminal AI tools — each with its own memory convention
 * (CLAUDE.md / .cursor/rules / AGENTS.md / GEMINI.md) and some with private
 * memory stores. This plugin keeps them on one canonical file per project
 * (.aimux/memory.md): deploy renders it into every host's always-loaded file
 * (reads), a steering footer redirects the agent's writes back to it, and the
 * dashboard page edits it directly.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  memoryFile, readCanonical, writeCanonical, statusAll,
  TARGETS, findTarget, hostKeys, deployTarget, undeployTarget,
  parseSections, serializeSections, harvestProject, pendingHarvest, adoptTargets,
} from './src/memory.js';
import { renderMemoryPage } from './src/page.js';
import { logEvent } from '../../src/client/log.js';
import { disambiguateNames, canonDir } from '../../src/client/lib/projectNames.js';
import { resolveRoot, canonKey, readIgnores } from '../../src/client/projects.js';

const PLUGIN_ID = 'memory-sync';

const baseName = (p) => {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
};

const looksLikePath = (v) => typeof v === 'string' && (v.includes('/') || v.includes('\\')) && v.length > 2;

/** Projects known to aimux: 项目根身份（src/client/projects.js 统一治理）。 */
async function discoverProjects(store) {
  // 只认「宿主端真用过」的目录：会话级记录（session-log / prompt-polish /
  // flow-runner / model-switch / permission-gate / memory-sync 等，默认都算）。
  // 命令级记录不算——token-saver wrap 记的是命令执行目录，agent 路过哪就记哪。
  const COMMAND_LEVEL = new Set(['token-saver']);
  // 身份 = 项目根：候选目录向上解析最近的 .git/.aimux（realpath 归一，大小写/
  // 斜杠差异同一身份）。解析不到标记 = 路过的杂散目录，不进清单。嵌套仓库
  // 各自是根、各算一个项目。用户「移除」过的在忽略清单里，不再复活。
  const roots = new Map();
  const add = (dir) => {
    if (!looksLikePath(dir)) return;
    const root = resolveRoot(dir);
    if (root && !roots.has(canonKey(root))) roots.set(canonKey(root), root);
  };
  add(process.cwd());
  for (const r of await store.readAll()) {
    if (COMMAND_LEVEL.has(r.plugin)) continue;
    add(r.cwd);
    add(r.project);
    add(r.dir); // memory-sync's own records carry the project path here
  }
  const ignored = readIgnores(store.home);
  const kept = [...roots.values()].filter((d) => !ignored.has(canonKey(d)));
  const labels = disambiguateNames(kept);
  return kept
    .map((dir) => ({ dir, name: labels.get(dir) || baseName(dir), ...summarize(dir) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Compact per-project status for the list (no content payload). */
function summarize(dir) {
  const st = statusAll(dir);
  const synced = st.targets.filter((t) => t.state === 'synced').length;
  const drift = st.targets.filter((t) => t.state === 'drift').length;
  return { exists: st.exists, topics: st.topics, synced, drift, targets: st.targets.length, pending: pendingHarvest(dir) };
}

function resolveDir(query, body) {
  const dir = (body && body.project) || (query && query.get('project')) || process.cwd();
  return path.resolve(String(dir));
}

function record(store, rec) {
  try { store.append({ plugin: PLUGIN_ID, type: 'memory', ...rec }); } catch { /* never break the flow */ }
}

function deployAll(dir, { onlyHost = null, store = null } = {}) {
  const { exists, content } = readCanonical(dir);
  if (!exists || !content.trim()) return { ok: false, error: '记忆文件为空——先在面板或 .aimux/memory.md 写点内容' };
  const results = [];
  for (const t of TARGETS) {
    if (onlyHost && t.host !== onlyHost && !(t.aliases || []).includes(onlyHost)) continue;
    try {
      results.push({ host: t.host, label: t.label, ...deployTarget(dir, t, content) });
    } catch (err) {
      results.push({ host: t.host, label: t.label, ok: false, error: String(err?.message || err) });
    }
  }
  const okAll = results.every((r) => r.ok);
  record(store, { action: 'deploy', project: baseName(dir), dir, hosts: results.map((r) => r.host), ok: okAll });
  return { ok: okAll, results };
}

const defaults = { enabled: true };

export default {
  defaults,

  async planInstall({ host, level, scope, config = {} }) {
    if (level === 1 && host === 'claude-code') {
      // Claude Code: Stop auto-harvests the private auto-memory store back
      // into the canonical file (and re-deploys already-deployed targets);
      // SessionStart surfaces drift/pending as context so it gets noticed.
      return {
        effects: [
          { type: 'claude-hook', event: 'Stop', matcher: '', timeout: 15, scope, pluginCommand: 'hook:stop' },
          { type: 'claude-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-start' },
          { type: 'instructions', text: '已注册 Claude Code hooks：会话结束自动回收私有记忆并补齐已部署端；会话开始提醒漂移/待回收。记忆编辑与逐端同步在面板 /p/memory-sync；CLI：aimux run memory-sync deploy|read|status|undeploy|harvest|adopt（回收端文件里手写的既有内容）。' },
        ],
      };
    }
    if (host === 'zcode') {
      // Shared local plugin aimux@inline for panel visibility; the SessionStart
      // fragment (zcode-hooks.json) merges in when zcodeAuto was chosen. Z
      // Code's Stop hook is unverified, so auto-harvest stays manual there.
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: config.zcodeAuto
            ? '已注册 Z Code 本地插件 aimux@inline（重启后插件面板可见），并合并 SessionStart hook：新会话自动提醒记忆漂移/待回收。'
            : '已注册 Z Code 本地插件 aimux@inline（重启后插件面板可见）。未开启「Z Code 全自动」，漂移提醒不生效——重装时勾选，或手动 aimux run memory-sync status。' },
        ],
      };
    }
    if (host === 'atlasbuddy') {
      // Stop fires per turn end and the hook does its work silently (writes
      // `{}` — no decision), so auto-harvest + redeploy-stale works exactly
      // like on Claude Code. SessionStart stdout is ignored on this host, so
      // the drift reminder stays on the panel instead of a context nudge.
      return {
        effects: [
          { type: 'atlas-hook', event: 'Stop', matcher: '', timeout: 15, scope, pluginCommand: 'hook:stop' },
          { type: 'instructions', text: `已注册 Stop hook（${scope === 'project' ? '项目 .atlas/hooks/aimux-memory-sync.json' : '~/.atlas/hooks/aimux-memory-sync.json'}，新会话生效）：每轮回答结束自动回收私有记忆并补齐已部署端。该端 SessionStart 不能注入上下文，漂移/待回收提醒请在面板查看。部署目标：项目 AGENTS.md（与 Z Code / Kimi 等共用同一份标记块）。` },
        ],
      };
    }
    // Nothing to wire elsewhere: deploys are explicit writes (panel / CLI)
    // and the canonical file lives in the project itself.
    return {
      effects: [
        { type: 'instructions', text: '记忆同步在该宿主无需 hook：项目记忆统一维护在 <项目>/.aimux/memory.md。面板「记忆同步」页（/p/memory-sync）编辑后一键同步到各端，并回收宿主私有记忆库；命令行：aimux run memory-sync deploy（同步）/ read（读取）/ status（漂移检查）/ harvest（回收私有记忆）/ adopt（回收端文件里手写的既有内容）。' },
      ],
    };
  },

  commands: {
    /** Claude Code Stop hook: auto-harvest private memory, re-deploy stale targets. */
    async 'hook:stop'({ readStdin, store, stdout }) {
      try {
        const input = JSON.parse((await readStdin()) || '{}');
        if (!input.stop_hook_active && !input.stopHookActive) { // re-entrant stop → skip, no loops (Claude sends snake_case, AtlasBuddy camelCase)
          const dir = path.resolve(input.cwd || process.cwd());
          const r = harvestProject(dir);
          const redeployed = [];
          if (r.changed) {
            // Auto-redeploy ONLY targets that were already deployed (drift) —
            // never expand the footprint to undeployed hosts on its own.
            const st = statusAll(dir);
            for (const t of st.targets) {
              if (t.state !== 'drift') continue;
              const target = findTarget(t.host);
              if (!target) continue;
              try {
                const d = deployTarget(dir, target, st.content);
                if (d.ok && !d.unchanged) redeployed.push(t.host);
              } catch { /* one host failing must not break the rest */ }
            }
          }
          record(store, { action: 'auto-harvest', project: baseName(dir), dir, merged: r.merged, conflicts: r.conflicts, skipped: r.skipped, redeployed, ok: true });
        }
      } catch (err) {
        logEvent(store?.home, 'error', 'memory-sync', `hook:stop failed: ${err?.message || err}`); // hook must never break the host
      }
      stdout.write('{}');
      return 0;
    },

    /** Claude Code / Z Code SessionStart hook: remind when drift or pending harvest. */
    async 'hook:session-start'({ readStdin, store, stdout }) {
      try {
        const input = JSON.parse((await readStdin()) || '{}');
        const dir = path.resolve(input.cwd || process.cwd());
        const st = statusAll(dir);
        const drift = st.targets.filter((t) => t.state === 'drift').map((t) => t.label);
        const pending = pendingHarvest(dir);
        if (drift.length > 0 || pending > 0) {
          const bits = [];
          if (drift.length) bits.push(`${drift.length} 端记忆待部署（${drift.join('、')}）`);
          if (pending) bits.push(`${pending} 条私有记忆待回收`);
          const additionalContext = `aimux 记忆同步：${bits.join('，')}。可执行 aimux run memory-sync deploy 同步 / harvest 回收，或在面板 /p/memory-sync 处理；新记忆请写入 .aimux/memory.md 保持各端一致。`;
          stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
          return 0;
        }
        logEvent(store?.home, 'hook', 'memory-sync', 'hook 透传：无漂移、无待回收，无内容可注入', { cwd: dir });
      } catch (err) {
        logEvent(store?.home, 'error', 'memory-sync', `hook:session-start failed: ${err?.message || err}`); // never break session start
      }
      stdout.write('{}');
      return 0;
    },

    /** Print the canonical memory (L4 hosts / skill-steered agents read this). */
    async read({ flags, stdout }) {
      const { content } = readCanonical(flags.project || process.cwd());
      stdout.write(content);
      return 0;
    },

    /** Deploy canonical memory into host files: marker blocks / .mdc rule. */
    async deploy({ flags, store, stdout, stderr }) {
      const dir = path.resolve(flags.project || process.cwd());
      const r = deployAll(dir, { onlyHost: flags.host || null, store });
      for (const res of r.results || []) {
        stdout.write(`${res.ok ? (res.unchanged ? '· 无变化' : '✓ 已写入') : '✗ 失败'} ${res.label} → ${res.file || ''}${res.error ? `（${res.error}）` : ''}\n`);
      }
      if (!r.ok && r.error) stderr.write(`${r.error}\n`);
      return r.ok ? 0 : 1;
    },

    /** Drift report: which host files differ from the canonical render. */
    async status({ flags, stdout }) {
      const dir = path.resolve(flags.project || process.cwd());
      const st = statusAll(dir);
      if (flags.json) {
        stdout.write(`${JSON.stringify({ project: baseName(dir), dir, ...st, content: undefined }, null, 2)}\n`);
        return 0;
      }
      stdout.write(`项目 ${baseName(dir)} · 记忆文件${st.exists ? `存在（${st.topics} 个主题）` : '不存在（先运行 deploy 或面板编辑）'}\n`);
      for (const t of st.targets) {
        stdout.write(`  ${t.state === 'synced' ? '✓ 已同步' : t.state === 'drift' ? '● 有漂移（待部署）' : '· 未部署'}  ${t.label}  ${t.file}${t.adoptable ? '（含既有内容——adopt 回收进事实源）' : ''}\n`);
      }
      return 0;
    },

    /** Remove the memory block/rule from one host file. */
    async undeploy({ flags, store, stdout, stderr }) {
      const dir = path.resolve(flags.project || process.cwd());
      const t = findTarget(flags.host);
      if (!t) { stderr.write(`需要 --host（可选：${hostKeys().join('|')}）\n`); return 2; }
      const r = undeployTarget(dir, t);
      record(store, { action: 'undeploy', project: baseName(dir), dir, hosts: [t.host], ok: !!r.ok });
      stdout.write(r.ok ? `已移除 ${t.label} 的记忆块\n` : `失败：${r.error}\n`);
      return r.ok ? 0 : 1;
    },

    /** Merge host-private memory stores (Claude auto-memory…) into the canonical file. */
    async harvest({ flags, store, stdout }) {
      const dir = path.resolve(flags.project || process.cwd());
      const r = harvestProject(dir);
      record(store, { action: 'harvest', project: baseName(dir), dir, ...r });
      stdout.write(`回收完成：新增 ${r.merged} 个主题，冲突 ${r.conflicts} 条（已放入「待整理（冲突）」），跳过 ${r.skipped} 条（已包含）\n`);
      return 0;
    },

    /** Adopt hand-written content already living in host files (outside the aimux block). */
    async adopt({ flags, store, stdout }) {
      const dir = path.resolve(flags.project || process.cwd());
      const r = adoptTargets(dir);
      record(store, { action: 'adopt', project: baseName(dir), dir, adopted: r.adopted, merged: r.merged, conflicts: r.conflicts, ok: true });
      stdout.write(r.adopted.length
        ? `已回收 ${r.adopted.length} 个端的既有内容（${r.adopted.join('、')}）：新增 ${r.merged} 个主题${r.conflicts ? `，冲突 ${r.conflicts} 条放入「待整理（冲突）」` : ''}；这些文件已重写为纯渲染（原文件已备份）\n`
        : '各端文件没有 aimux 块之外的既有内容，无需回收\n');
      return 0;
    },
  },

  async api(route, { query, body, store }) {
    try {
      if (route === 'projects') {
        return { status: 200, body: JSON.stringify({ projects: await discoverProjects(store) }) };
      }
      if (route === 'content') {
        const dir = resolveDir(query);
        const st = statusAll(dir);
        return { status: 200, body: JSON.stringify({ project: baseName(dir), dir, exists: st.exists, content: st.content, topics: st.topics, targets: st.targets, pending: pendingHarvest(dir) }) };
      }
      if (route === 'save' && body) {
        const dir = resolveDir(query, body);
        const w = writeCanonical(dir, body.content);
        record(store, { action: 'save', project: baseName(dir), dir, bytes: w.bytes, ok: true });
        const st = statusAll(dir);
        return { status: 200, body: JSON.stringify({ ok: true, file: w.file, topics: st.topics, targets: st.targets }) };
      }
      if (route === 'deploy' && body) {
        const dir = resolveDir(query, body);
        const r = deployAll(dir, { onlyHost: body.host || null, store });
        return { status: r.ok ? 200 : 400, body: JSON.stringify({ ...r, targets: statusAll(dir).targets }) };
      }
      if (route === 'undeploy' && body) {
        const dir = resolveDir(query, body);
        const t = findTarget(body.host);
        if (!t) return { status: 400, body: JSON.stringify({ ok: false, error: 'unknown host' }) };
        const r = undeployTarget(dir, t);
        record(store, { action: 'undeploy', project: baseName(dir), dir, hosts: [t.host], ok: !!r.ok });
        return { status: r.ok ? 200 : 400, body: JSON.stringify({ ...r, targets: statusAll(dir).targets }) };
      }
      if (route === 'sections') {
        const dir = resolveDir(query);
        const { content } = readCanonical(dir);
        const { preamble, sections } = parseSections(content);
        return { status: 200, body: JSON.stringify({ preamble, sections }) };
      }
      if (route === 'save-sections' && body) {
        const dir = resolveDir(query, body);
        const w = writeCanonical(dir, serializeSections(body.preamble, Array.isArray(body.sections) ? body.sections : []));
        record(store, { action: 'save', mode: 'sections', project: baseName(dir), dir, bytes: w.bytes, ok: true });
        const st = statusAll(dir);
        return { status: 200, body: JSON.stringify({ ok: true, file: w.file, topics: st.topics, targets: st.targets }) };
      }
      if (route === 'harvest' && body) {
        const dir = resolveDir(query, body);
        const r = harvestProject(dir);
        record(store, { action: 'harvest', project: baseName(dir), dir, ...r });
        const st = statusAll(dir);
        return { status: 200, body: JSON.stringify({ ...r, content: st.content, topics: st.topics, targets: st.targets, pending: pendingHarvest(dir) }) };
      }
      if (route === 'adopt' && body) {
        const dir = resolveDir(query, body);
        const r = adoptTargets(dir);
        record(store, { action: 'adopt', project: baseName(dir), dir, adopted: r.adopted, merged: r.merged, conflicts: r.conflicts, ok: true });
        const st = statusAll(dir);
        return { status: 200, body: JSON.stringify({ ...r, content: st.content, topics: st.topics, targets: st.targets, pending: pendingHarvest(dir) }) };
      }
      return { status: 404, body: JSON.stringify({ error: 'not found' }) };
    } catch (err) {
      logEvent(store?.home, 'error', PLUGIN_ID, `api ${route} failed: ${err?.message || err}`);
      return { status: 500, body: JSON.stringify({ ok: false, error: String(err?.message || err) }) };
    }
  },

  page: {
    title: '记忆同步',
    async html() {
      return renderMemoryPage();
    },
  },
};

export { memoryFile };
