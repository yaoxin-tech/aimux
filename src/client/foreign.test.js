import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adoptForeign, unadoptForeign } from './foreign.js';
import { InstalledDb } from './installer.js';

test('unadoptForeign removes only adopted-* records and never touches host config or normal plugins', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-foreign-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const hostFile = path.join(home, 'settings.json');
  fs.writeFileSync(hostFile, JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: 'third-party-hook' }] }] } }, null, 2));
  const before = fs.readFileSync(hostFile, 'utf8');

  const db = new InstalledDb(home);
  db.put({ id: 'normal-plugin', host: 'claude-code', scope: 'user', enabled: true, effects: [] });

  const item = { id: 'f-hook', name: 'custom-hook (user)', _adopt: { file: hostFile, event: 'PreToolUse', command: 'third-party-hook', scope: 'user' } };
  const adopted = adoptForeign({ db, item });
  assert.equal(adopted.ok, true);
  assert.equal(db.get('adopted-f-hook').length, 1);

  // Refuses to remove non-adopted plugins even if prefixed with adopted-
  db.put({ id: 'adopted-manual', host: 'claude-code', scope: 'user', origin: 'repo', enabled: true, effects: [] });
  const refused = unadoptForeign({ db, id: 'manual' });
  assert.equal(refused.ok, false);
  assert.equal(db.get('adopted-manual').length, 1);

  const undone = unadoptForeign({ db, id: 'f-hook' });
  assert.equal(undone.ok, true);
  assert.equal(undone.removed, 1);
  assert.equal(db.get('adopted-f-hook').length, 0);
  assert.equal(db.get('normal-plugin').length, 1);
  assert.equal(fs.readFileSync(hostFile, 'utf8'), before, 'host settings.json must stay byte-identical');

  const again = unadoptForeign({ db, id: 'f-hook' });
  assert.equal(again.ok, false);
});
