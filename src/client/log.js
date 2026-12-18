/**
 * Append-only event log: $AIMUX_HOME/logs/aimux-YYYY-MM-DD.jsonl, one JSON
 * object per line, daily rotation, files older than KEEP_DAYS pruned (once
 * per process). The dashboard 日志 tab and `aimux logs` read from here.
 *
 * logEvent is synchronous and never throws: it runs inside wrappers and
 * hooks where a logging failure must not break the wrapped command.
 */

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_KEEP_DAYS = 7;
const MAX_MSG = 2000;
const FILE_RE = /^aimux-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export function logDir(home) { return path.join(home, 'logs'); }

export function normalizeRetentionDays(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DEFAULT_KEEP_DAYS;
}

export function readRetentionDays(home) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    return normalizeRetentionDays(cfg?.logs?.retentionDays);
  } catch {
    return DEFAULT_KEEP_DAYS;
  }
}

function dayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

let prunedKey = '';
export function pruneOldLogs(home, keepDays = readRetentionDays(home)) {
  const key = `${home}:${keepDays}`;
  if (prunedKey === key) return;
  prunedKey = key;
  try {
    const dir = logDir(home);
    const cutoff = dayStamp(new Date(Date.now() - keepDays * 86400000));
    for (const f of fs.readdirSync(dir)) {
      const m = FILE_RE.exec(f);
      if (m && m[1] < cutoff) fs.rmSync(path.join(dir, f), { force: true });
    }
  } catch { /* pruning is best-effort */ }
}

export function logEvent(home, level, src, msg, extra = null) {
  try {
    if (!home) return;
    const dir = logDir(home);
    fs.mkdirSync(dir, { recursive: true });
    pruneOldLogs(home);
    const row = { ts: new Date().toISOString(), level, src, msg: String(msg).slice(0, MAX_MSG) };
    if (extra && typeof extra === 'object') row.extra = extra;
    fs.appendFileSync(path.join(dir, `aimux-${dayStamp()}.jsonl`), `${JSON.stringify(row)}\n`, 'utf8');
  } catch { /* logging must never break the caller */ }
}

/** Read recent events, oldest first. `level` filters to a single level. */
export function readLogs(home, { tail = 200, level = null } = {}) {
  let files = [];
  try {
    files = fs.readdirSync(logDir(home)).filter((f) => FILE_RE.test(f)).sort();
  } catch { return []; }
  const rows = [];
  for (let i = files.length - 1; i >= 0 && rows.length < tail; i--) {
    let lines = [];
    try { lines = fs.readFileSync(path.join(logDir(home), files[i]), 'utf8').split('\n'); } catch { continue; }
    for (let j = lines.length - 1; j >= 0 && rows.length < tail; j--) {
      const l = lines[j].trim();
      if (!l) continue;
      try {
        const r = JSON.parse(l);
        if (level && r.level !== level) continue;
        rows.push(r);
      } catch { /* skip torn/partial line */ }
    }
  }
  return rows.reverse();
}
