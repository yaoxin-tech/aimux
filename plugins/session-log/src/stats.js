/**
 * Session aggregation: pair start/end events per (host, sessionId) into
 * sessions with duration. A resumed session re-fires SessionStart under the
 * same id, so a session can hold several start→end segments; unmatched starts
 * mean the session is still running (or the host never fires SessionEnd).
 *
 * Project identity is the full cwd — basenames collide (two `1.sourceCode`
 * checkouts), so grouping/filtering keys on cwd and only the display label is
 * the disambiguated short name.
 */

import fs from 'node:fs';
import path from 'node:path';
import { disambiguateNames, claudeProjectDir, repsFor } from '../../../src/client/lib/projectNames.js';

const PERIOD_DAYS = { today: 1, week: 7, month: 30, all: 0 };

/** Hosts with no SessionEnd event — their "active" sessions never close. */
const NO_END_HOSTS = new Set(['zcode', 'cursor', 'manual']);
/** An active session on a no-end host goes "stale" after this much silence. */
const STALE_MS = 12 * 3600 * 1000;

/** Local-midnight start of the period window; null for 'all'. */
function periodStart(period, now = new Date()) {
  const days = PERIOD_DAYS[period] ?? PERIOD_DAYS.week;
  if (!days) return null;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d;
}

/** Local date key yyyy-mm-dd (server and viewer are the same machine here). */
function dayKey(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function collectSessions(store, { period = 'today', host = '', project = '' } = {}) {
  const records = (await store.readAll())
    .filter((r) => r.plugin === 'session-log' && r.type === 'session' && r.sessionId);

  // Group per (host, sessionId), oldest first.
  const byKey = new Map();
  for (const r of records) {
    const k = `${r.host}::${r.sessionId}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }

  const sessions = [];
  for (const evs of byKey.values()) {
    evs.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    const first = evs[0];
    const last = evs[evs.length - 1];
    const starts = evs.filter((e) => e.phase === 'start');
    const ends = evs.filter((e) => e.phase === 'end');

    // Pair each end with the nearest unmatched earlier start → segment.
    let durationMs = 0;
    const used = new Set();
    const segs = [];
    for (const end of ends) {
      const et = Date.parse(end.ts);
      let best = -1;
      for (let j = starts.length - 1; j >= 0; j--) {
        if (used.has(j)) continue;
        const st = Date.parse(starts[j].ts);
        if (!Number.isNaN(st) && !Number.isNaN(et) && st <= et) { best = j; break; }
      }
      if (best >= 0) {
        used.add(best);
        durationMs += Date.parse(end.ts) - Date.parse(starts[best].ts);
        segs.push({ startTs: starts[best].ts, endTs: end.ts, source: starts[best].source || '', reason: end.reason || '' });
      } else {
        segs.push({ startTs: '', endTs: end.ts, source: '', reason: end.reason || '' }); // orphan end (start not recorded)
      }
    }
    for (let j = 0; j < starts.length; j++) {
      if (!used.has(j)) segs.push({ startTs: starts[j].ts, endTs: '', source: starts[j].source || '', reason: '' });
    }
    segs.sort((a, b) => String(a.startTs || a.endTs).localeCompare(String(b.startTs || b.endTs)));
    const active = starts.length > ends.length;
    // No-end hosts can't tell us the session closed — after STALE_MS of
    // silence, show it as 疑似结束 instead of letting 进行中 pile up forever.
    const lastTs = Date.parse(last.ts);
    const stale = active && NO_END_HOSTS.has(first.host)
      && !Number.isNaN(lastTs) && (Date.now() - lastTs) > STALE_MS;

    sessions.push({
      sessionId: first.sessionId,
      host: first.host || '?',
      project: first.project || '(未知项目)',
      cwd: first.cwd || '',
      model: first.model || last.model || '',
      source: first.source || '',
      reason: active ? '' : (last.reason || ''),
      startTs: first.ts,
      endTs: active ? '' : last.ts,
      durationMs,
      segments: Math.max(starts.length, ends.length),
      segs: segs.slice(-20),
      active,
      stale,
      transcript: first.transcript || last.transcript || '',
    });
  }

  // Backfill transcript paths for Claude Code sessions recorded before the
  // field existed: the transcript is ~/.claude/projects/<enc(cwd)>/<id>.jsonl.
  for (const s of sessions) {
    if (s.transcript || s.host !== 'claude-code' || !s.cwd || !s.sessionId) continue;
    try {
      const guess = path.join(claudeProjectDir(s.cwd), `${s.sessionId}.jsonl`);
      if (fs.existsSync(guess)) s.transcript = guess;
    } catch { /* non-fatal */ }
  }

  // Collapse case/separator variants of the same project dir (D:\x vs d:/x
  // from different hosts) into one identity before labeling/filtering.
  const rep = repsFor(sessions.map((s) => s.cwd).filter(Boolean));
  for (const s of sessions) if (s.cwd) s.cwd = rep(s.cwd);

  // Project display labels: unique short names over the cwds in play.
  const labels = disambiguateNames([...new Set(sessions.map((s) => s.cwd).filter(Boolean))]);
  for (const s of sessions) s.projectLabel = labels.get(s.cwd) || s.project;

  const hosts = [...new Set(sessions.map((s) => s.host))].sort();
  const projects = [...new Set(sessions.map((s) => s.cwd).filter(Boolean))]
    .map((cwd) => ({ cwd, label: labels.get(cwd) || cwd }))
    .sort((a, b) => a.label.localeCompare(b.label));

  // Newest first, then filter. Genuinely-active sessions always stay visible;
  // stale ones are period-filtered like ended sessions.
  sessions.sort((a, b) => String(b.startTs).localeCompare(String(a.startTs)));
  const since = periodStart(period);
  const filtered = sessions.filter((s) =>
    ((s.active && !s.stale) || !since || Date.parse(s.startTs) >= since.getTime()) &&
    (!host || s.host === host) &&
    (!project || s.cwd === project));

  // Daily session counts across the whole period window (gap-filled).
  const daily = [];
  if (since) {
    const counts = new Map();
    for (const s of filtered) {
      const k = dayKey(s.startTs);
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    for (let d = new Date(since); d <= new Date(); d.setDate(d.getDate() + 1)) {
      const k = dayKey(d);
      daily.push({ day: k, count: counts.get(k) || 0 });
    }
  } else {
    const counts = new Map();
    for (const s of filtered) {
      const k = dayKey(s.startTs);
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    for (const [day, count] of [...counts.entries()].sort()) daily.push({ day, count });
  }

  return {
    sessions: filtered.slice(0, 200),
    daily,
    filters: { hosts, projects },
    kpis: {
      total: filtered.length,
      activeNow: filtered.filter((s) => s.active && !s.stale).length,
      projects: new Set(filtered.map((s) => s.cwd || s.project)).size,
      totalMinutes: Math.round(filtered.reduce((sum, s) => sum + s.durationMs, 0) / 60000),
    },
  };
}
