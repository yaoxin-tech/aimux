import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDashboardSettings } from './settingsApi.js';
import { saveNamedProfile } from '../profile.js';

test('buildDashboardSettings returns read-only config, update source, and named profiles', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-settings-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const clientConfig = {
    dashboard: { enabled: true, host: '127.0.0.1', port: 4783 },
    updates: { registryUrl: 'https://registry.example.com/', channel: 'beta', pluginsAutoUpdate: ['token-saver'] },
  };
  const store = { home };
  const db = { list: () => [] };
  const saved = saveNamedProfile({ home, name: 'team-base', clientConfig, db, version: '0.6.0' });
  assert.equal(saved.ok, true);

  const result = buildDashboardSettings({
    store,
    clientConfig,
    port: 5011,
    projectDir: 'D:\\work\\demo',
    registry: { list: () => [{ id: 'token-saver', name: 'Token Saver' }] },
    selfUpdate: { latest: '0.7.0', notes: ['note'] },
  });

  assert.equal(result.ok, true);
  assert.equal(result.meta.home, home);
  assert.equal(result.meta.port, 5011);
  assert.equal(result.updates.registryUrl, 'https://registry.example.com');
  assert.equal(result.updates.channel, 'beta');
  assert.deepEqual(result.updates.pluginsAutoUpdate, ['token-saver']);
  assert.deepEqual(result.plugins, [{ id: 'token-saver', name: 'Token Saver', source: 'user' }]);
  assert.equal(result.profiles.length, 1);
  assert.equal(result.profiles[0].name, 'team-base');
  assert.equal(fs.existsSync(path.join(home, 'config.json')), false);
});

test('buildDashboardSettings hides npm channel and git pull hints for desktop-installed runtime', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-settings-desktop-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const result = buildDashboardSettings({
    store: { home },
    clientConfig: {},
    port: 4783,
    registry: { list: () => [] },
    selfUpdate: { latest: '9.9.9', notes: ['npm note'] },
    installMethod: 'desktop',
  });

  assert.equal(result.updates.installMethod, 'desktop');
  assert.equal(result.updates.channel, '');
  assert.equal(result.updates.registryUrl, '');
  assert.equal(result.updates.latest, null);
  assert.equal(result.updates.canRun, false);
  assert.equal(result.updates.command, '');
});
