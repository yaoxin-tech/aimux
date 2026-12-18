/**
 * Zero-write install diff preview: computes what hook JSON files would look
 * like AFTER applying an effect, without writing anything to disk.
 *
 * Only built-in read-only transforms for the host config adapters live here;
 * third-party plugin code is never executed with write access during preview
 * (planInstall already ran in the caller). Non-JSON effects report their
 * target/description without fabricating file contents.
 */

import fs from 'node:fs';
import path from 'node:path';
import { settingsPathFor } from './hosts/claudeCode.js';
import { cursorHooksPath } from './hosts/cursor.js';
import { atlasHookFile } from './hosts/atlasBuddy.js';
import { describeEffect } from './effects.js';

const MAX_LCS_CELLS = 250_000;

function splitLines(text) {
  if (!text) return [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Minimal unified-style line diff (LCS on lines, with prefix/suffix trim).
 * Returns [{ kind: 'ctx'|'add'|'del', text }] — never throws.
 */
export function buildLineDiff(beforeText, afterText) {
  const a = splitLines(beforeText);
  const b = splitLines(afterText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const out = a.slice(0, start).map((text) => ({ kind: 'ctx', text }));

  if (midA.length * midB.length > MAX_LCS_CELLS) {
    for (const text of midA) out.push({ kind: 'del', text });
    for (const text of midB) out.push({ kind: 'add', text });
  } else if (midA.length || midB.length) {
    const cols = midB.length + 1;
    const lcs = new Uint32Array((midA.length + 1) * cols);
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        lcs[i * cols + j] = midA[i] === midB[j]
          ? lcs[(i + 1) * cols + j + 1] + 1
          : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'ctx', text: midA[i] });
        i++;
        j++;
      } else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) {
        out.push({ kind: 'del', text: midA[i++] });
      } else {
        out.push({ kind: 'add', text: midB[j++] });
      }
    }
    while (i < midA.length) out.push({ kind: 'del', text: midA[i++] });
    while (j < midB.length) out.push({ kind: 'add', text: midB[j++] });
  }

  for (let k = endA; k < a.length; k++) out.push({ kind: 'ctx', text: a[k] });
  return out;
}

function hasCommand(entries, command) {
  return (entries || []).some((g) => (g.hooks || []).some((h) => h.command === command));
}

function hookTargetFile(effect, ctx) {
  const scope = effect.scope || 'user';
  if (effect.type === 'claude-hook') return settingsPathFor(scope, ctx?.projectDir);
  if (effect.type === 'cursor-hook') return cursorHooksPath(scope, ctx?.projectDir);
  if (effect.type === 'atlas-hook') return atlasHookFile(effect.pluginId || '<plugin>', scope, ctx?.projectDir);
  return null;
}

function readExistingJson(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: '顶层不是 JSON 对象' };
    }
    return { ok: true, existed: true, raw, value: parsed };
  } catch (err) {
    if (err?.code === 'ENOENT') return { ok: true, existed: false, raw: '', value: {} };
    return { ok: false, error: `不是合法 JSON（${err?.message || err}）` };
  }
}

export function previewEffect(effect, ctx) {
  const file = hookTargetFile(effect, ctx);
  if (!file) {
    return {
      action: effect.type === 'instructions' ? 'info' : 'write',
      ...(effect.type === 'shim' && ctx?.home ? { file: path.join(ctx.home, 'shims') } : {}),
      desc: describeEffect(effect, ctx),
      lines: [],
    };
  }
  const current = readExistingJson(file);
  if (!current.ok) {
    return { action: 'error', file, error: `无法预览：${current.error}`, lines: [] };
  }
  const next = JSON.parse(JSON.stringify(current.value));
  next.hooks = next.hooks || {};
  next.hooks[effect.event] = next.hooks[effect.event] || [];
  if (hasCommand(next.hooks[effect.event], effect.command)) {
    return { action: 'unchanged', file, desc: '相同 hook 已存在，安装时不会改动该文件', lines: [] };
  }
  next.hooks[effect.event].push({
    matcher: effect.matcher ?? '',
    hooks: [{ type: 'command', command: effect.command, timeout: effect.timeout ?? 15 }],
  });
  const afterText = `${JSON.stringify(next, null, 2)}\n`;
  const lines = buildLineDiff(current.raw, afterText);
  return {
    action: current.existed ? 'modify' : 'create',
    file,
    lines,
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
  };
}
