import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildOverviewInsights } from './insights.js';
import { buildDashboardOverview } from './overviewApi.js';
import { logEvent, normalizeRetentionDays } from '../log.js';

test('buildOverviewInsights aggregates real 7-day tokens, gate decisions and hook P95 latency', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-insights-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0).toISOString();
  const oldDate = new Date(now);
  oldDate.setDate(oldDate.getDate() - 17);
  const oldTs = oldDate.toISOString();

  const records = [
    { ts: todayTs, plugin: 'token-saver', savedTokens: 1200 },
    { ts: todayTs, plugin: 'token-saver', savedTokens: 999, skipped: true },
    { ts: todayTs, plugin: 'model-switch', savedTokens: 300 },
    { ts: todayTs, plugin: 'permission-gate', type: 'permission', action: 'reject' },
    { ts: todayTs, plugin: 'permission-gate', type: 'permission', action: 'ask' },
    { ts: todayTs, plugin: 'session-log', type: 'session', phase: 'start' },
    { ts: oldTs, plugin: 'token-saver', savedTokens: 50000 },
  ];
  const store = { home, readAll: async () => records };

  const durations = [10, 20, 30, 40, 100];
  for (const ms of durations) {
    logEvent(home, 'hook', 'demo', `hook 触发：hook:pre（${ms}ms）`);
  }
  logEvent(home, 'info', 'run', 'not a hook（500ms）');

  const insights = await buildOverviewInsights({ store, now });
  assert.equal(insights.days.length, 7);
  assert.equal(insights.hasActivity, true);
  assert.equal(insights.totals.savedTokens, 1500);
  assert.equal(insights.totals.hookCalls, 5);
  assert.equal(insights.totals.hookP95Ms, 100);
  assert.equal(insights.totals.permissionBlocks, 1);
  assert.equal(insights.totals.permissionAsks, 1);
  assert.equal(insights.totals.sessions, 1);
  assert.equal(insights.totals.activeDays, 1);
});

test('buildOverviewInsights reports hasActivity=false on empty home and retention is validated', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-insights-empty-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const insights = await buildOverviewInsights({ store: { home } });
  assert.equal(insights.hasActivity, false);
  assert.equal(insights.totals.savedTokens, 0);
  assert.equal(normalizeRetentionDays(14), 14);
  assert.equal(normalizeRetentionDays(0), 7);
  assert.equal(normalizeRetentionDays(999), 7);
  assert.equal(normalizeRetentionDays('abc'), 7);
});

test('buildDashboardOverview surfaces auto-off attention for enabled records', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-auto-off-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const manifest = {
    installOptions: [{ key: 'cursorAuto', label: 'Cursor 全自动', default: true, hosts: ['cursor'] }],
  };
  const registry = {
    list: () => [{ id: 'demo', name: 'Demo', version: '1.0.0', installOptions: manifest.installOptions, capabilities: [] }],
    get: () => ({ manifest, source: 'user' }),
  };
  const db = {
    list: () => [{
      id: 'demo', host: 'cursor', scope: 'user', enabled: true, effects: [],
      configChoice: { cursorAuto: false },
    }],
  };
  const overview = await buildDashboardOverview({ registry, db, store: { home } });
  const autoOff = overview.attention.find((a) => a.kind === 'auto-off');
  assert.ok(autoOff);
  assert.equal(autoOff.pluginId, 'demo');
  assert.equal(autoOff.host, 'cursor');
  assert.match(autoOff.detail, /Cursor 全自动/);
});
