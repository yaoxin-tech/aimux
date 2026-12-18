/** Statistics aggregation — shared by the plugin CLI and its dashboard page. */

import { repsFor } from '../../../src/client/lib/projectNames.js';

export function periodStart(period, now = new Date()) {
  const d = new Date(now);
  switch (period) {
    case 'today':
      d.setHours(0, 0, 0, 0);
      return d;
    case 'week': {
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return d;
    }
    case 'month':
      d.setHours(0, 0, 0, 0);
      d.setDate(1);
      return d;
    default:
      return null;
  }
}

export function filterPeriod(records, period, now = new Date()) {
  const start = periodStart(period, now);
  if (!start) return records;
  return records.filter((r) => new Date(r.ts) >= start);
}

// Records store ts as UTC ISO; bucket the trend chart by local day so it
// agrees with the period filters above (which use local midnight).
function localDayKey(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts || '').slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const TRIGGERS = ['output', 'pre-switch', 'post-switch', 'read-dedup'];

function emptyBucket() {
  return { count: 0, originalTokens: 0, compressedTokens: 0, savedTokens: 0 };
}

function addTo(bucket, r) {
  bucket.count++;
  bucket.originalTokens += r.originalTokens || 0;
  bucket.compressedTokens += r.compressedTokens || 0;
  bucket.savedTokens += r.savedTokens || 0;
}

function ratioOf(bucket) {
  return bucket.originalTokens > 0 ? +(bucket.savedTokens / bucket.originalTokens).toFixed(4) : 0;
}

export function summarize(records, { period = 'all', now = new Date(), plugin = 'token-saver' } = {}) {
  const inScope = filterPeriod(records, period, now)
    .filter((r) => !plugin || r.plugin === plugin || (!r.plugin && plugin === 'token-saver'));
  const scoped = inScope.filter((r) => !r.skipped);
  const passed = inScope.filter((r) => r.skipped);
  // Case/separator variants of one project dir collapse to a single key.
  const rep = repsFor(inScope.map((r) => r.project).filter(Boolean));

  const total = emptyBucket();
  const byTrigger = Object.fromEntries(TRIGGERS.map((t) => [t, emptyBucket()]));
  const byHost = {};
  const byProject = {};
  const byMeasure = { estimated: emptyBucket(), measured: emptyBucket() };
  const byDay = {};

  for (const r of scoped) {
    addTo(total, r);
    if (byTrigger[r.trigger]) addTo(byTrigger[r.trigger], r);
    else addTo(byTrigger.output, r);
    const host = r.host || 'unknown';
    if (!byHost[host]) byHost[host] = emptyBucket(); addTo(byHost[host], r);
    const project = (r.project && rep(r.project)) || '(unknown)';
    if (!byProject[project]) byProject[project] = emptyBucket(); addTo(byProject[project], r);
    const measure = r.measure === 'measured' ? 'measured' : 'estimated';
    addTo(byMeasure[measure], r);
    const day = localDayKey(r.ts);
    if (!byDay[day]) byDay[day] = emptyBucket(); addTo(byDay[day], r);
  }

  // Passthrough visibility: traffic that reached the engine but wasn't
  // compressed. Kept out of the savings totals above.
  const byReason = {};
  let passthroughTokens = 0;
  for (const r of passed) {
    byReason[r.skipped] = (byReason[r.skipped] || 0) + 1;
    passthroughTokens += r.originalTokens || 0;
  }

  const withRatio = (b) => ({ ...b, ratio: ratioOf(b) });
  const mapVals = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, withRatio(v)]));

  const daily = Object.entries(byDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, b]) => ({ date, savedTokens: b.savedTokens, count: b.count }));

  return {
    period,
    total: withRatio(total),
    byTrigger: mapVals(byTrigger),
    byHost: mapVals(byHost),
    byProject: mapVals(byProject),
    byMeasure: mapVals(byMeasure),
    daily,
    passthrough: { count: passed.length, originalTokens: passthroughTokens, byReason },
  };
}

export function recentOps(records, limit = 20, plugin = 'token-saver') {
  return records
    .filter((r) => !plugin || r.plugin === plugin)
    .slice(-limit)
    .reverse()
    .map((r) => ({
      ts: r.ts,
      host: r.host,
      project: r.project,
      trigger: r.trigger,
      tool: r.tool,
      command: r.command,
      type: r.type,
      originalChars: r.originalChars,
      compressedChars: r.compressedChars,
      savedTokens: r.savedTokens,
      ratio: r.ratio,
      measure: r.measure || 'estimated',
      cachePath: r.cachePath || null,
      skipped: r.skipped || null,
    }));
}
