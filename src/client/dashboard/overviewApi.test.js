import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDashboardLogs, buildDashboardOverview, exportDashboardLogs, resolveLogExport } from './overviewApi.js';
import { logEvent } from '../log.js';

function makeFixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-overview-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const registry = {
    list: () => [
      { id: 'alpha', name: 'Alpha', version: '1.0.0', description: 'first', source: 'builtin', capabilities: [] },
      { id: 'beta', name: 'Beta', version: '2.0.0', description: 'second', source: 'builtin', capabilities: [] },
    ],
    get(id) { return this.list().find((p) => p.id === id) ? { manifest: this.list().find((p) => p.id === id), source: 'builtin' } : null; },
  };
  const db = {
    list: () => [{ id: 'alpha', host: 'claude-code', scope: 'user', enabled: true, version: '0.9.0', effects: [] }],
  };
  return { home, registry, db, store: { home } };
}

test('buildDashboardOverview summarizes plugin state and counts', async (t) => {
  const fixture = makeFixture(t);
  const overview = await buildDashboardOverview(fixture);

  assert.equal(overview.ok, true);
  assert.equal(overview.counts.plugins, 2);
  assert.equal(overview.counts.installedPlugins, 1);
  assert.equal(overview.counts.installedRecords, 1);
  assert.deepEqual(overview.sync, { builtinRecords: 1, builtinPlugins: 1 });
  assert.equal(overview.plugins.find((p) => p.id === 'alpha')?.state, 'installed');
  assert.equal(overview.plugins.find((p) => p.id === 'beta')?.state, 'available');
  assert.deepEqual(overview.attention, []);
});

test('buildDashboardLogs returns newest rows and applies level filter', (t) => {
  const { home } = makeFixture(t);
  logEvent(home, 'info', 'test', 'first message');
  logEvent(home, 'error', 'test', 'failure message');

  const all = buildDashboardLogs({ home }, { limit: 10 });
  assert.equal(all.logs.length, 2);

  const errors = buildDashboardLogs({ home }, { level: 'error', limit: 10 });
  assert.equal(errors.logs.length, 1);
  assert.equal(errors.logs[0].msg, 'failure message');
});

test('exportDashboardLogs writes filtered JSONL and BOM-prefixed CSV and resolves safe downloads', (t) => {
  const { home } = makeFixture(t);
  logEvent(home, 'info', 'installer', 'installed alpha');
  logEvent(home, 'error', 'hook:beta', '=HYPERLINK("http://evil")', { tool: 'Bash' });
  logEvent(home, 'warn', 'installer', 'partial cleanup');

  const now = new Date();
  const jsonl = exportDashboardLogs(home, { format: 'jsonl', src: 'installer', range: 'all', now });
  assert.equal(jsonl.ok, true);
  assert.equal(jsonl.count, 2);
  assert.match(jsonl.filename, /^aimux-logs-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.jsonl$/);
  const jsonlLines = fs.readFileSync(jsonl.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(jsonlLines.map((r) => r.msg), ['installed alpha', 'partial cleanup']);

  const csv = exportDashboardLogs(home, { format: 'csv', level: 'error', q: 'hyperlink', range: '24h', now });
  assert.equal(csv.ok, true);
  assert.equal(csv.count, 1);
  const csvText = fs.readFileSync(csv.file, 'utf8');
  assert.equal(csvText.charCodeAt(0), 0xFEFF);
  assert.match(csvText, /"'=HYPERLINK/);
  assert.match(csvText, /""tool"":""Bash""/);

  assert.equal(exportDashboardLogs(home, { format: 'csv', q: 'no-such-row', now }).ok, false);
  assert.equal(resolveLogExport(home, csv.filename)?.file, csv.file);
  assert.equal(resolveLogExport(home, '../config.json'), null);
  assert.equal(resolveLogExport(home, 'aimux-logs-2026-01-01T00-00-00.exe'), null);
});
