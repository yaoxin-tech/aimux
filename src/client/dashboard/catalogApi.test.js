import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPluginCatalog } from './catalogApi.js';
import { addRepo, refreshRepo } from '../repos.js';

test('buildPluginCatalog lists repos, bundle pickers, and empty state without writes', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-catalog-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repoDir = path.join(home, 'local-repo');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'index.json'), JSON.stringify({
    name: 'Local Repo',
    plugins: [{ id: 'demo-repo', name: 'Demo Repo', version: '1.0.0', url: 'demo.zip' }],
  }));
  addRepo(home, repoDir);
  await refreshRepo(home, repoDir);

  const result = buildPluginCatalog({
    store: { home },
    registry: { get: () => null, list: () => [] },
    db: { list: () => [] },
    clientConfig: { updates: { channel: 'latest' } },
  });

  assert.equal(result.ok, true);
  assert.equal(result.repos.length, 1);
  assert.equal(result.repoPlugins.length, 1);
  assert.equal(result.repoPlugins[0].state, 'available');
  assert.deepEqual(result.skills, []);
  assert.deepEqual(result.prompts, []);
  assert.deepEqual(result.archives, {});
});
