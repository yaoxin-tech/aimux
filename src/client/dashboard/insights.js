import { readLogs } from '../log.js';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function localDayKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Nearest-rank percentile on an already-sorted ascending array. */
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Read-only 7-day local insights for the Overview card. Uses the exact same
 * aggregation rules as the Journal page (token-saver/model-switch savedTokens,
 * permission-gate decisions) plus hook execution timings from JSONL logs.
 * Never synthesizes data: when there are no records, `hasActivity` is false.
 */
export async function buildOverviewInsights({ store, now = new Date() } = {}) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + 1);

  const days = [];
  const byDay = new Map();
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = localDayKey(d);
    const bucket = {
      day: key,
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      weekday: WEEKDAYS[d.getDay()],
      savedTokens: 0,
      hookCalls: 0,
      hookP95Ms: 0,
      permissionBlocks: 0,
      permissionAsks: 0,
      sessions: 0,
      durations: [],
    };
    days.push(bucket);
    byDay.set(key, bucket);
  }

  const startMs = start.getTime();
  const endMs = end.getTime();
  const records = typeof store?.readAll === 'function'
    ? await store.readAll().catch(() => [])
    : [];

  for (const r of records) {
    const ts = Date.parse(r.ts);
    if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) continue;
    const bucket = byDay.get(localDayKey(new Date(ts)));
    if (!bucket) continue;
    if (r.plugin === 'token-saver' || r.plugin === 'model-switch') {
      if (!r.skipped && Number.isFinite(r.savedTokens)) bucket.savedTokens += Math.max(0, r.savedTokens);
    } else if (r.plugin === 'permission-gate' && r.type === 'permission') {
      if (r.action === 'reject') bucket.permissionBlocks += 1;
      else if (r.action === 'ask') bucket.permissionAsks += 1;
    } else if (r.plugin === 'session-log' && r.type === 'session' && r.phase === 'start') {
      bucket.sessions += 1;
    }
  }

  const hookLogs = readLogs(store?.home, { tail: 5000, level: 'hook' });
  for (const row of hookLogs) {
    const ts = Date.parse(row.ts);
    if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) continue;
    const bucket = byDay.get(localDayKey(new Date(ts)));
    if (!bucket) continue;
    bucket.hookCalls += 1;
    const match = /（(\d+)ms）/.exec(String(row.msg || ''));
    if (match) bucket.durations.push(Number(match[1]));
  }

  const allDurations = [];
  let savedTokens = 0;
  let hookCalls = 0;
  let permissionBlocks = 0;
  let permissionAsks = 0;
  let sessions = 0;
  let activeDays = 0;

  for (const bucket of days) {
    bucket.durations.sort((a, b) => a - b);
    allDurations.push(...bucket.durations);
    bucket.hookP95Ms = percentile(bucket.durations, 0.95);
    delete bucket.durations;
    savedTokens += bucket.savedTokens;
    hookCalls += bucket.hookCalls;
    permissionBlocks += bucket.permissionBlocks;
    permissionAsks += bucket.permissionAsks;
    sessions += bucket.sessions;
    if (bucket.savedTokens || bucket.hookCalls || bucket.permissionBlocks || bucket.permissionAsks || bucket.sessions) {
      activeDays += 1;
    }
  }
  allDurations.sort((a, b) => a - b);

  return {
    windowDays: 7,
    hasActivity: activeDays > 0,
    totals: {
      savedTokens,
      hookCalls,
      hookP95Ms: percentile(allDurations, 0.95),
      permissionBlocks,
      permissionAsks,
      sessions,
      activeDays,
    },
    days,
  };
}
