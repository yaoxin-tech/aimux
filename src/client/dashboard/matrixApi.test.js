import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMatrix } from './server.js';

function makeFixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-matrix-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const plugins = {
    alpha: {
      id: 'alpha',
      defaults: {},
      planInstall: async ({ host }) => ({
        effects: host === 'acp'
          ? [{ type: 'instructions', text: 'no middleware' }]
          : [
            { type: 'claude-hook', event: 'PostToolUse', matcher: 'Bash', scope: 'user' },
            { type: 'skill-dir', name: 'tdd', host },
          ],
      }),
    },
    broken: {
      id: 'broken',
      defaults: {},
      planInstall: async () => ({ blocked: '需要宿主 >= 2.0', effects: [] }),
    },
  };
  const registry = {
    list: () => [
      { id: 'alpha', name: 'Alpha', manifest: { installOptions: [{ key: 'zcodeAuto', label: 'auto', default: true, hosts: ['zcode'] }] } },
      { id: 'broken', name: 'Broken', manifest: {} },
    ],
    get: (id) => (id === 'alpha' ? { manifest: { installOptions: [{ key: 'zcodeAuto', label: 'auto', default: true, hosts: ['zcode'] }] } } : { manifest: {} }),
    load: async (id) => plugins[id],
  };
  const db = {
    list: () => [{
      id: 'alpha',
      host: 'claude-code',
      scope: 'user',
      enabled: true,
      version: '1.2.0',
      ts: '2026-12-17T08:00:00.000Z',
      effects: [{ type: 'claude-hook', event: 'PostToolUse', matcher: 'Bash', scope: 'user' }],
    }],
  };
  return { home, registry, db, clientConfig: {} };
}

test('buildMatrix describes installed and dry-run effects with metadata', async (t) => {
  const fixture = makeFixture(t);
  const matrix = await buildMatrix({ ...fixture, hosts: ['claude-code', 'zcode', 'acp', 'generic'] });
  const alpha = matrix.rows.find((row) => row.id === 'alpha');
  assert.ok(alpha);

  const installed = alpha.cells['claude-code'];
  assert.equal(installed.state, 'enabled');
  assert.equal(installed.version, '1.2.0');
  assert.equal(installed.scope, 'user');
  assert.equal(installed.updatedAt, '2026-12-17T08:00:00.000Z');
  assert.equal(installed.effects.length, 1);
  assert.match(installed.effects[0].desc, /Claude Code hook PostToolUse/);

  const planned = alpha.cells.zcode;
  assert.equal(planned.state, 'none');
  assert.equal(planned.autoOff, false);
  assert.equal(planned.effects.length, 2);
  assert.match(planned.effects[0].desc, /Claude Code hook/);
  assert.match(planned.effects[1].desc, /技能 tdd/);

  const acp = alpha.cells.acp;
  assert.equal(acp.na, true);
  assert.deepEqual(acp.effects, []);
  assert.match(acp.naReason, /ACP/);

  const blocked = matrix.rows.find((row) => row.id === 'broken').cells['claude-code'];
  assert.equal(blocked.na, true);
  assert.equal(blocked.naReason, '需要宿主 >= 2.0');
});
