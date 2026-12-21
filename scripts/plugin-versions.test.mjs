import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Registry } from '../src/client/registry.js';
import { CLIENT_VERSION } from '../src/client/lib/selfUpdate.js';
import { checkRepoUpdates, addRepo, refreshRepo } from '../src/client/repos.js';
import { InstalledDb, listOutdatedBuiltinRecords, syncBuiltinPlugins } from '../src/client/installer.js';
import { pluginConfig } from '../src/client/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('builtin plugins omit version in plugin.json and inherit client version in registry', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(CLIENT_VERSION, pkg.version);

  const dirs = fs.readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, 'plugins', e.name, 'plugin.json')));
  assert.ok(dirs.length >= 5, 'expected bundled plugins');
  for (const d of dirs) {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', d.name, 'plugin.json'), 'utf8'));
    assert.equal('version' in manifest, false, `${d.name}/plugin.json must not duplicate the client version`);
  }

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-lockstep-'));
  try {
    const registry = new Registry(home);
    assert.deepEqual(registry.invalid, [], 'builtin manifests without version must pass validation');
    const builtins = registry.list().filter((p) => p.source === 'builtin');
    assert.equal(builtins.length, dirs.length);
    for (const p of builtins) assert.equal(p.version, pkg.version);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('checkRepoUpdates ignores mirrored builtin versions and only flags newer hotfixes', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-lockstep-repo-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repoDir = path.join(home, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });

  const registry = new Registry(home);
  const writeIndex = (version) => {
    fs.writeFileSync(path.join(repoDir, 'index.json'), JSON.stringify({
      name: 'mirror',
      plugins: [{ id: 'token-saver', name: 'Token Saver', version, url: `plugins/token-saver-${version}.zip`, sha256: 'a'.repeat(64) }],
    }));
  };

  writeIndex(CLIENT_VERSION);
  addRepo(home, repoDir);
  await refreshRepo(home, repoDir);
  assert.equal(checkRepoUpdates(home, registry).length, 0, 'same-version mirror must not shadow builtin');

  writeIndex('0.0.1');
  await refreshRepo(home, repoDir);
  assert.equal(checkRepoUpdates(home, registry).length, 0, 'older mirror must not be offered as update');

  const [major, minor, patch] = CLIENT_VERSION.split('.').map(Number);
  const hotfix = `${major}.${minor}.${patch + 1}`;
  writeIndex(hotfix);
  await refreshRepo(home, repoDir);
  const updates = checkRepoUpdates(home, registry);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, 'token-saver');
  assert.equal(updates[0].to, hotfix);
});

test('listOutdatedBuiltinRecords and syncBuiltinPlugins replay stale builtin records only (isolated project scope)', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-builtin-sync-'));
  const projectDir = path.join(home, 'proj');
  fs.mkdirSync(projectDir, { recursive: true });
  const prev = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, APPDATA: process.env.APPDATA };
  process.env.USERPROFILE = home;
  process.env.HOME = home;
  process.env.APPDATA = path.join(home, 'AppData', 'Roaming');
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });

  const registry = new Registry(home);
  const db = new InstalledDb(home);
  // Simulate a record installed by an older client at project scope so every
  // host-config write lands in <projectDir>/.claude/settings.json.
  const mod = await registry.load('token-saver');
  const plan = await mod.planInstall({
    host: 'claude-code', level: 1, scope: 'project',
    config: pluginConfig({}, mod.defaults, 'token-saver'),
    ctx: { home, projectDir, db, registry, env: process.env },
  });
  db.put({
    id: 'token-saver', host: 'claude-code', level: 1, scope: 'project',
    enabled: true, version: '0.5.0', configChoice: {},
    effects: plan.effects,
    ts: '2026-12-01T00:00:00.000Z',
  });
  db.put({
    id: 'token-saver', host: 'claude-code', level: 1, scope: 'user',
    enabled: false, version: '0.5.0', effects: [],
    ts: '2026-12-01T00:00:00.000Z',
  });
  db.put({
    id: 'third-party', host: 'claude-code', level: 1, scope: 'project',
    enabled: true, version: '0.1.0', effects: [],
    ts: '2026-12-01T00:00:00.000Z',
  });

  const stale = listOutdatedBuiltinRecords(registry, db);
  assert.deepEqual(stale.map((r) => `${r.id}@${r.scope}`).sort(), ['token-saver@project', 'token-saver@user']);

  const result = await syncBuiltinPlugins(registry, db, { home, projectDir, clientConfig: {} });
  assert.equal(result.ok, true);
  assert.equal(result.total, 1);
  assert.equal(result.records, 2);
  assert.equal(result.remaining, 0);
  assert.ok(result.notes.some((n) => n.includes('重启') || n.includes('新开会话')), 'must remind about restarting host sessions');

  const settingsFile = path.join(projectDir, '.claude', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  assert.equal(settings.hooks.PostToolUse.length, 2, 'replayed hooks must be written into project settings');
  assert.equal(db.get('token-saver').every((r) => r.version === CLIENT_VERSION), true);
  assert.equal(db.get('third-party')[0].version, '0.1.0', 'non-builtin records must stay untouched');

  // Idempotent: a second pass has nothing left to sync.
  const again = await syncBuiltinPlugins(registry, db, { home, projectDir, clientConfig: {} });
  assert.equal(again.ok, true);
  assert.equal(again.total, 0);
});
