import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listHostBackups, restoreHostBackup, enableSafeMode, restoreSafeMode, getSafeModeSnapshot } from './backups.js';

function makeFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-backups-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const projectDir = path.join(root, 'project');
  fs.mkdirSync(path.join(projectDir, '.claude'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  return { root, home, projectDir };
}

test('lists host backups, restores by opaque id with a safety backup, and rejects bad ids/JSON', (t) => {
  const { home, projectDir } = makeFixture(t);
  const file = path.join(projectDir, '.claude', 'settings.json');
  const original = '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"old"}]}]}}\n';
  const recentEpoch = Date.now() - 60_000;
  const backupName = `settings.json.aimux-bak-${recentEpoch}`;
  fs.writeFileSync(path.join(projectDir, '.claude', backupName), original);
  fs.writeFileSync(file, '{"hooks":{}}\n');

  const backups = listHostBackups({ home, projectDir });
  const entry = backups.find((b) => b.backupName === backupName);
  assert.ok(entry, 'expected backup to be discovered');
  assert.equal(entry.host, 'Claude Code');
  assert.match(entry.id, /^[a-f0-9]{24}$/);
  assert.equal(entry.exists, true);

  // Path traversal / arbitrary paths are rejected before any filesystem touch.
  assert.equal(restoreHostBackup('../../etc/passwd', { home, projectDir }).ok, false);
  assert.equal(restoreHostBackup('a'.repeat(24), { home, projectDir }).ok, false);

  const restored = restoreHostBackup(entry.id, { home, projectDir });
  assert.equal(restored.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  // Current content was snapshotted before overwriting → restore is reversible.
  const after = listHostBackups({ home, projectDir });
  const safety = after.find((b) => b.backupName !== backupName);
  assert.ok(safety);
  assert.equal(fs.readFileSync(path.join(projectDir, '.claude', safety.backupName), 'utf8'), '{"hooks":{}}\n');

  // Invalid JSON backups are refused so a corrupt snapshot never bricks a host.
  const badName = `settings.json.aimux-bak-${recentEpoch + 1}`;
  fs.writeFileSync(path.join(projectDir, '.claude', badName), '{broken');
  const bad = listHostBackups({ home, projectDir }).find((b) => b.backupName === badName);
  const rejected = restoreHostBackup(bad.id, { home, projectDir });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /合法 JSON/);
});

test('enableSafeMode disables all enabled records and leaves already-disabled ones untouched', async (t) => {
  const { home, projectDir } = makeFixture(t);
  let rows = [
    { id: 'alpha', host: 'claude-code', scope: 'project', enabled: true, effects: [] },
    { id: 'beta', host: 'cursor', scope: 'project', enabled: true, effects: [] },
    { id: 'gamma', host: 'claude-code', scope: 'project', enabled: false, effects: [] },
  ];
  const db = {
    list: () => rows.map((r) => ({ ...r })),
    get: (id, { host, scope } = {}) => rows
      .filter((r) => r.id === id && (!host || r.host === host) && (!scope || r.scope === scope))
      .map((r) => ({ ...r })),
    put: (rec) => {
      rows = rows.map((r) => (r.id === rec.id && r.host === rec.host && r.scope === rec.scope ? { ...rec } : r));
    },
  };
  const registry = {
    load: async (id) => ({ id, planInstall: async () => ({ effects: [] }) }),
  };
  const result = await enableSafeMode({ registry, db, home, projectDir });
  assert.equal(result.ok, true);
  assert.equal(result.disabled, 2);
  assert.equal(result.total, 2);
  assert.deepEqual(rows.map((r) => [r.id, r.enabled]), [['alpha', false], ['beta', false], ['gamma', false]]);

  // Safe Mode snapshot records only previously-enabled rows and restores them.
  const snap = getSafeModeSnapshot(home);
  assert.equal(snap.active, true);
  assert.equal(snap.count, 2);
  const restored = await restoreSafeMode({ registry, db, home, projectDir });
  assert.equal(restored.ok, true);
  assert.equal(restored.restored, 2);
  assert.deepEqual(rows.map((r) => [r.id, r.enabled]), [['alpha', true], ['beta', true], ['gamma', false]]);
  assert.equal(getSafeModeSnapshot(home).active, false);
  assert.equal((await restoreSafeMode({ registry, db, home, projectDir })).ok, false);
});
