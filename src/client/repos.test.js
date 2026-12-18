import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { OFFICIAL_REPO_URL, addRepo, ensureDefaultRepos, listRepos, refreshRepo, setOfficialRepo } from './repos.js';
import { readLogs } from './log.js';

test('default official placeholder 404 is a neutral market notice, not a runtime warning', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-repos-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const server = http.createServer((_req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not published"}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const missingUrl = `http://127.0.0.1:${server.address().port}/index.json`;

  assert.equal(ensureDefaultRepos(home), true);
  const official = listRepos(home)[0];
  assert.equal(official.url, OFFICIAL_REPO_URL);

  // Simulate the built-in default official URL returning 404 (not yet published)
  // without touching the real network; a user-configured mirror 404 stays a warning.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : input?.url || '');
    if (url === OFFICIAL_REPO_URL) {
      return new Response('{"error":"not published"}', { status: 404, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  };
  t.after(() => { globalThis.fetch = realFetch; });

  const placeholderResult = await refreshRepo(home, OFFICIAL_REPO_URL);
  assert.equal(placeholderResult.ok, false);
  assert.equal(placeholderResult.unconfigured, true);
  const listedPlaceholder = listRepos(home)[0];
  assert.equal(listedPlaceholder.unconfigured, true);
  assert.equal(listedPlaceholder.error, null);

  // A user-added unreachable repo remains a real warning.
  const customUrl = `http://127.0.0.1:${server.address().port}/custom.json`;
  addRepo(home, customUrl);
  const customResult = await refreshRepo(home, customUrl);
  assert.equal(customResult.ok, false);
  assert.equal(customResult.unconfigured, undefined);
  const listedCustom = listRepos(home).find((r) => !r.official);
  assert.equal(listedCustom.unconfigured, false);
  assert.ok(listedCustom.error);

  const logs = readLogs(home, { tail: 20 });
  assert.ok(logs.some((row) => row.level === 'info' && row.msg.includes('官方插件市场源暂未发布')));
  assert.ok(logs.some((row) => row.level === 'warn' && row.msg.includes('repo refresh failed')));
});

test('setOfficialRepo replaces the default placeholder in-place and clears stale cache', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-official-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  assert.equal(ensureDefaultRepos(home), true);
  const mirrorUrl = 'http://127.0.0.1:4783/mirror/index.json';
  const staleCache = path.join(home, 'repos', crypto.createHash('sha1').update(OFFICIAL_REPO_URL).digest('hex').slice(0, 12));
  fs.mkdirSync(staleCache, { recursive: true });
  fs.writeFileSync(path.join(staleCache, 'meta.json'), '{"notice":"official-unavailable"}');

  const bad = setOfficialRepo(home, 'not a url');
  assert.equal(bad.ok, false);

  const result = setOfficialRepo(home, mirrorUrl);
  assert.equal(result.ok, true);
  assert.equal(result.url, mirrorUrl);

  const repos = listRepos(home);
  assert.equal(repos.length, 1);
  assert.equal(repos[0].url, mirrorUrl);
  assert.equal(repos[0].official, true);
  assert.equal(repos[0].unconfigured, false);
  assert.equal(fs.existsSync(staleCache), false);

  // Switching to another mirror still keeps a single official entry.
  const secondUrl = 'http://127.0.0.1:4784/team/index.json';
  assert.equal(setOfficialRepo(home, secondUrl).ok, true);
  const afterSwitch = listRepos(home);
  assert.equal(afterSwitch.length, 1);
  assert.equal(afterSwitch[0].url, secondUrl);
  assert.equal(afterSwitch[0].official, true);

  // Promoting an already-added third-party repo removes the old official entry.
  const thirdUrl = 'http://127.0.0.1:4785/community/index.json';
  addRepo(home, thirdUrl);
  assert.equal(setOfficialRepo(home, thirdUrl).ok, true);
  const promoted = listRepos(home);
  assert.equal(promoted.length, 1);
  assert.equal(promoted[0].url, thirdUrl);
  assert.equal(promoted[0].official, true);
});
