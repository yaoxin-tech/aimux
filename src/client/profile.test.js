import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importProfile, previewProfile, saveNamedProfile, validateProfileShape } from './profile.js';
import { savePrompt } from './prompts.js';

function makeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-profile-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function fakeDb(rows = []) {
  return { list: () => rows };
}

function fakeRegistry(ids = ['demo']) {
  return { get: (id) => (ids.includes(id) ? { id } : null) };
}

test('validateProfileShape rejects malformed containers and entries', () => {
  assert.equal(validateProfileShape(null).ok, false);
  assert.equal(validateProfileShape([]).ok, false);
  assert.equal(validateProfileShape({ skills: 'nope' }).ok, false);
  assert.equal(validateProfileShape({ config: [] }).ok, false);
  assert.equal(validateProfileShape({ repos: [42] }).ok, false);
  assert.equal(validateProfileShape({ prompts: [{}] }).ok, false);
  assert.equal(validateProfileShape({ skills: [{ name: 's1' }] }).ok, false);
  assert.equal(validateProfileShape({ skills: [{ name: 's1', files: [] }] }).ok, false);

  const valid = validateProfileShape({ aimux: '0.5.0', config: { theme: 'dark' }, skills: [{ name: 's1', files: { 'SKILL.md': '# hi' } }] }, '0.6.0');
  assert.equal(valid.ok, true);
  assert.ok(valid.warnings.some((w) => w.includes('版本跨度较大')));
  assert.ok(valid.warnings.some((w) => w.includes('本机偏好')));
});

test('importProfile validates before writing and never crashes on bad shapes', async () => {
  const home = makeHome(test);
  const bad = await importProfile({ home, db: fakeDb(), registry: fakeRegistry(), data: { mcp: 'broken' } });
  assert.equal(bad.ok, false);
  assert.equal(fs.existsSync(path.join(home, 'skills')), false);

  const missingFn = await importProfile({
    home, db: fakeDb(), registry: fakeRegistry(),
    data: { plugins: [{ id: 'demo', host: 'claude', scope: 'user' }] }, apply: true,
  });
  assert.equal(missingFn.ok, false);
});

test('previewProfile reports create/overwrite/install without writing to disk', async (t) => {
  const home = makeHome(t);
  savePrompt(home, { name: 'existing', kind: 'rule', body: 'old' });
  await importProfile({
    home, db: fakeDb(), registry: fakeRegistry(),
    data: { skills: [{ name: 'alpha', files: { 'SKILL.md': '# alpha' } }] },
  });

  const preview = previewProfile({
    home,
    db: fakeDb([{ id: 'demo', host: 'claude', scope: 'user' }]),
    registry: fakeRegistry(['demo', 'other']),
    data: {
      aimux: '0.6.0',
      skills: [{ name: 'alpha', files: { 'SKILL.md': '# changed' } }, { name: 'beta', files: { 'SKILL.md': '# beta' } }],
      prompts: [{ name: 'existing', kind: 'command', body: 'new' }, { name: 'fresh', kind: 'rule', body: 'x' }],
      repos: ['https://example.com/repo.git'],
      plugins: [
        { id: 'demo', host: 'claude', scope: 'user' },
        { id: 'other', host: 'claude', scope: 'user' },
        { id: 'missing', host: 'claude', scope: 'user' },
        { id: 'adopted-one', host: 'claude', scope: 'user', origin: 'adopted' },
      ],
    },
  });

  assert.equal(preview.ok, true);
  assert.deepEqual(preview.summary.skills, { create: 1, overwrite: 1, unchanged: 0 });
  assert.deepEqual(preview.summary.prompts, { create: 1, overwrite: 1, unchanged: 0 });
  assert.deepEqual(preview.summary.repos, { create: 1, overwrite: 0, unchanged: 0 });
  assert.deepEqual(preview.summary.plugins, { install: 1, unchanged: 1, blocked: 1 });
  // Dry-run must not modify the existing skill or add the new one.
  assert.equal(fs.existsSync(path.join(home, 'skills', 'beta')), false);
  assert.equal(fs.readFileSync(path.join(home, 'skills', 'alpha', 'SKILL.md'), 'utf8'), '# alpha');
});

test('saveNamedProfile tolerates empty sections', (t) => {
  const home = makeHome(t);
  const r = saveNamedProfile({ home, name: 'empty-check', clientConfig: {}, db: fakeDb(), version: '0.6.0' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.counts, { plugins: 0, skills: 0, prompts: 0, mcp: 0, repos: 0 });
});
