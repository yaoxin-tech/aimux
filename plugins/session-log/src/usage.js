/**
 * Token-usage aggregation from Claude Code transcripts — the only host whose
 * local records carry per-message usage. ccusage-style breakdown (input /
 * cache-create / cache-read / output) per day and per session: measurement
 * first, so optimization priorities follow where tokens actually go.
 *
 * Per-file results are memoized by (path, size, mtime) — the dashboard
 * process is long-lived, so a page reload only re-parses files that changed.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CLAUDE_PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const MAX_FILE_BYTES = 30 * 1024 * 1024; // skip monster transcripts
const MAX_FILES = 300; // most recently touched files only

/** path -> { size, mtimeMs, byDay: Map<day, bucket>, total: bucket } */
const fileCache = new Map();

function emptyBucket() {
  return { input: 0, cacheCreate: 0, cacheRead: 0, output: 0 };
}

function dayOf(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Parse one transcript file into per-day usage buckets. Never throws. */
function fileUsage(file) {
  let st = null;
  try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
  const hit = fileCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit;

  const byDay = new Map();
  const total = emptyBucket();
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue; // cheap pre-filter
    let r = null;
    try { r = JSON.parse(line); } catch { continue; }
    const u = r?.message?.usage;
    if (!u) continue;
    const day = dayOf(r.timestamp) || '(未知日期)';
    if (!byDay.has(day)) byDay.set(day, emptyBucket());
    const b = byDay.get(day);
    const add = {
      input: u.input_tokens || 0,
      cacheCreate: u.cache_creation_input_tokens || 0,
      cacheRead: u.cache_read_input_tokens || 0,
      output: u.output_tokens || 0,
    };
    for (const k of Object.keys(add)) { b[k] += add[k]; total[k] += add[k]; }
  }
  const entry = { size: st.size, mtimeMs: st.mtimeMs, byDay, total };
  fileCache.set(file, entry);
  if (fileCache.size > MAX_FILES * 2) {
    // crude eviction: drop oldest-inserted entries beyond the cap
    for (const k of [...fileCache.keys()].slice(0, fileCache.size - MAX_FILES)) fileCache.delete(k);
  }
  return entry;
}

function addTo(dst, src) {
  dst.input += src.input; dst.cacheCreate += src.cacheCreate;
  dst.cacheRead += src.cacheRead; dst.output += src.output;
}

function totalOf(b) { return b.input + b.cacheCreate + b.cacheRead + b.output; }

/** Local-day string N days before today; null for 'all'. */
function periodStartDay(period) {
  const days = { today: 1, week: 7, month: 30 }[period];
  if (!days) return null;
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return dayOf(d);
}

/**
 * @param {string} period today|week|month|all
 * @param {Map<string,string>} labelsByTranscript  transcript path → project label
 * @param {string} root  transcripts root (tests inject a fixture dir)
 */
export function collectUsage({ period = 'week', labelsByTranscript = new Map(), root = CLAUDE_PROJECTS } = {}) {
  const sinceDay = periodStartDay(period);
  const inPeriod = (day) => !sinceDay || (day >= sinceDay && day !== '(未知日期)');

  // Enumerate transcript files, most recently modified first, capped.
  let files = [];
  try {
    for (const dir of fs.readdirSync(root)) {
      const sub = path.join(root, dir);
      let names = [];
      try { names = fs.readdirSync(sub); } catch { continue; }
      for (const n of names) {
        if (n.endsWith('.jsonl')) files.push(path.join(sub, n));
      }
    }
  } catch { /* no transcripts dir */ }
  files = files
    .map((f) => { try { const st = fs.statSync(f); return { f, mtimeMs: st.mtimeMs, ok: st.isFile() && st.size <= MAX_FILE_BYTES }; } catch { return null; } })
    .filter((x) => x && x.ok)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, MAX_FILES)
    .map((x) => x.f);

  const totals = emptyBucket();
  const byDayAll = new Map();
  const sessionRows = [];
  for (const f of files) {
    const u = fileUsage(f);
    if (!u) continue;
    const sessionId = path.basename(f, '.jsonl');
    const sessBucket = emptyBucket();
    for (const [day, b] of u.byDay) {
      if (!inPeriod(day)) continue;
      addTo(sessBucket, b);
      if (!byDayAll.has(day)) byDayAll.set(day, emptyBucket());
      addTo(byDayAll.get(day), b);
      addTo(totals, b);
    }
    if (totalOf(sessBucket) > 0) {
      sessionRows.push({
        sessionId,
        project: labelsByTranscript.get(f) || '',
        ...sessBucket,
        total: totalOf(sessBucket),
      });
    }
  }
  sessionRows.sort((a, b) => b.total - a.total);

  const daily = [...byDayAll.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, b]) => ({ day, ...b, total: totalOf(b) }));

  const inTokens = totals.input + totals.cacheCreate + totals.cacheRead;
  return {
    period,
    totals: {
      ...totals,
      total: totalOf(totals),
      // cache_read 命中越多越省：其价格约为标准 input 的 1/10。
      cacheHitRate: inTokens > 0 ? +(totals.cacheRead / inTokens).toFixed(4) : 0,
    },
    daily,
    sessions: sessionRows.slice(0, 15),
    note: '仅统计 Claude Code（其 transcript 带逐条 usage）；cache_read 价格约为标准 input 的 1/10，命中率越高越省。',
  };
}
