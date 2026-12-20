import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { startStudio, buildTaskCommand, collectStudioOverview, normalizeGithubRemote, configureGithubRemote, fetchCloudBuildStatus, fetchCloudBuildLogs, resolveGithubToken, summarizeCloudLogs, formatCloudLogTail } from './studio/server.mjs';

test('normalizeGithubRemote accepts owner/repo, HTTPS, SSH and github: forms while rejecting junk', () => {
  assert.deepEqual(normalizeGithubRemote('acme/aimux'), { repo: 'acme/aimux', url: 'https://github.com/acme/aimux.git' });
  assert.deepEqual(normalizeGithubRemote('acme/aimux.git'), { repo: 'acme/aimux', url: 'https://github.com/acme/aimux.git' });
  assert.deepEqual(normalizeGithubRemote('https://github.com/acme/aimux'), { repo: 'acme/aimux', url: 'https://github.com/acme/aimux.git' });
  assert.deepEqual(normalizeGithubRemote('github:acme/aimux'), { repo: 'acme/aimux', url: 'https://github.com/acme/aimux.git' });
  assert.deepEqual(normalizeGithubRemote('git@github.com:acme/aimux.git'), { repo: 'acme/aimux', url: 'git@github.com:acme/aimux.git' });
  for (const bad of ['', 'acme', 'a/b/c', '../secret', 'acme/..', 'acme/repo; rm -rf /', 'acme/re po', 'https://evil.com/acme/repo']) {
    assert.equal(normalizeGithubRemote(bad), null, bad);
  }
});

test('configureGithubRemote requires explicit init outside git and syncs origin + package.json', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-studio-git-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'aimux', version: '0.6.0' }, null, 2));

  const blocked = configureGithubRemote({ input: 'acme/aimux' }, { rootDir: dir });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.needInit, true);
  assert.equal(fs.existsSync(path.join(dir, '.git')), false);

  const created = configureGithubRemote({ input: 'https://github.com/acme/aimux', init: true }, { rootDir: dir });
  assert.equal(created.ok, true);
  assert.equal(created.initialized, true);
  assert.equal(created.action, 'added');
  assert.equal(created.pkgUpdated, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).repository, 'github:acme/aimux');

  const switched = configureGithubRemote({ input: 'git@github.com:acme/aimux.git' }, { rootDir: dir });
  assert.equal(switched.ok, true);
  assert.equal(switched.initialized, false);
  assert.equal(switched.action, 'updated');
  assert.equal(switched.pkgUpdated, false);
  const overview = collectStudioOverview(process.env, dir);
  assert.equal(overview.git.ok, true);
  assert.equal(overview.git.hasCommits, false);
  assert.ok(overview.git.branch.length > 0);
  assert.equal(overview.git.remoteUrl, 'git@github.com:acme/aimux.git');
  assert.equal(overview.git.repo, 'acme/aimux');
});

test('buildTaskCommand enforces action allowlist and HTTPS release URLs', () => {
  assert.equal(buildTaskCommand('rm-rf', {}).ok, false);
  assert.equal(buildTaskCommand('dev', {}).args.join(' '), 'scripts/desktop.mjs dev');
  assert.equal(buildTaskCommand('app-window', {}).longRunning, true);
  assert.equal(buildTaskCommand('dashboard', {}).args.join(' '), 'bin/aimux.js dashboard --port 4783');
  assert.deepEqual(buildTaskCommand('build', { skipTests: true }).args, ['scripts/desktop.mjs', 'build', '--skip-tests']);

  assert.equal(buildTaskCommand('manifest', { baseUrl: 'http://example.com' }).ok, false);
  assert.deepEqual(
    buildTaskCommand('manifest', { baseUrl: 'https://example.com/dl' }).args,
    ['scripts/build-desktop-manifest.mjs', '--base-url', 'https://example.com/dl'],
  );

  assert.equal(buildTaskCommand('release', { local: true, baseUrl: 'http://example.com' }).ok, false);
  assert.deepEqual(
    buildTaskCommand('release', { local: true, baseUrl: 'https://example.com/dl' }).args,
    ['scripts/release-desktop.mjs', '--local', '--base-url', 'https://example.com/dl'],
  );
  assert.deepEqual(
    buildTaskCommand('release', { local: true, spec: 'patch', skipTests: true, baseUrl: 'https://example.com/dl' }).args,
    ['scripts/release-desktop.mjs', '--local', 'patch', '--skip-tests', '--base-url', 'https://example.com/dl'],
  );
  assert.deepEqual(buildTaskCommand('release', { dryRun: true }, '1.2.3').args, ['scripts/release-desktop.mjs', '--dry-run']);
  assert.deepEqual(buildTaskCommand('release', { spec: 'minor', dryRun: true }).args, ['scripts/release-desktop.mjs', '--dry-run', 'minor']);
  assert.deepEqual(buildTaskCommand('release', { spec: 'major' }, '1.2.3').args, ['scripts/release-desktop.mjs', '--yes', 'major']);
  assert.deepEqual(buildTaskCommand('release', { spec: 'patch', branch: 'main' }, '1.2.3').args, ['scripts/release-desktop.mjs', '--yes', 'patch', '--branch', 'main']);
  assert.deepEqual(buildTaskCommand('release', { local: true, tag: 'desktop-v0.6.0' }).args, ['scripts/release-desktop.mjs', '--local', '--tag', 'desktop-v0.6.0']);
  assert.equal(buildTaskCommand('release', { branch: '-evil' }).ok, false);
  assert.equal(buildTaskCommand('release', { tag: 'v1.0' }).ok, false);
});

test('collectStudioOverview returns structured health and artifact info', () => {
  const overview = collectStudioOverview({ ...process.env, AIMUX_HOME: path.join(os.tmpdir(), 'aimux-studio-overview-probe') });
  assert.equal(overview.ok, true);
  assert.match(overview.version, /^\d+\.\d+\.\d+/);
  assert.equal(typeof overview.node.ok, 'boolean');
  assert.equal(typeof overview.rust.ok, 'boolean');
  assert.equal(typeof overview.git.ok, 'boolean');
  assert.ok(Array.isArray(overview.installers));
  assert.ok(overview.paths.bundleDir.endsWith(path.join('release', 'bundle')));
});

test('studio HTTP server enforces host/token/CSP, single-task lock, incremental logs and stop', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-studio-test-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'aimux', version: '0.6.0' }, null, 2));
  const children = [];
  let killedPid = null;

  const fakeSpawn = (cmd, args) => {
    const child = new EventEmitter();
    child.pid = 900000 + children.length;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.cmd = cmd;
    child.args = args;
    children.push(child);
    return child;
  };
  const fakeKillTree = (child) => {
    killedPid = child.pid;
    child.stdout.end();
    child.stderr.end();
    setImmediate(() => child.emit('close', 1));
  };

  const studio = await startStudio({ port: 0, open: false, token: 'secret-test-token', spawnFn: fakeSpawn, killTreeFn: fakeKillTree, rootDir: tmp });
  t.after(async () => {
    await studio.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const base = `http://127.0.0.1:${studio.port}`;
  const auth = { 'x-aimux-studio-token': 'secret-test-token' };

  await t.test('rejects non-loopback Host header and missing token', async () => {
    // Node 20+ 的全局 fetch 会忽略手动指定的 Host 头，改用 http.request 确保伪造 Host 原样发出
    const badHostStatus = await new Promise((resolve, reject) => {
      const req = http.request(`${base}/api/overview`, { headers: { ...auth, host: 'evil.example.com' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badHostStatus, 403);
    const noToken = await fetch(`${base}/api/overview`);
    assert.equal(noToken.status, 403);
    const badToken = await fetch(`${base}/api/run`, { method: 'POST', headers: { 'x-aimux-studio-token': 'wrong' } });
    assert.equal(badToken.status, 403);
  });

  await t.test('serves static shell with strict CSP and no inline scripts', async () => {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline/);
    const html = await page.text();
    assert.doesNotMatch(html, /onerror=/i);
    assert.match(html, /src="\.\/app\.js"/);

    for (const asset of ['/app.js', '/styles.css', '/favicon.png']) {
      const res = await fetch(`${base}${asset}`);
      assert.equal(res.status, 200, asset);
    }
    const traversal = await fetch(`${base}/..%2f..%2fpackage.json`);
    assert.equal(traversal.status, 404);
  });

  await t.test('validates run payloads and blocks path opening outside allowlist', async () => {
    const badAction = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'format-disk' }),
    });
    assert.equal(badAction.status, 400);

    const badUrl = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'manifest', baseUrl: 'http://insecure.example' }),
    });
    assert.equal(badUrl.status, 400);

    const badOpen = await fetch(`${base}/api/open`, {
      method: 'POST', headers: auth, body: JSON.stringify({ target: 'system32' }),
    });
    assert.equal(badOpen.status, 400);

    const idleStop = await fetch(`${base}/api/stop`, { method: 'POST', headers: auth, body: '{}' }).then((r) => r.json());
    assert.equal(idleStop.ok, false);
  });

  await t.test('configures GitHub remote via API with token check, init confirmation and task lock', async () => {
    const noAuth = await fetch(`${base}/api/git/remote`, { method: 'POST', body: JSON.stringify({ input: 'acme/aimux' }) });
    assert.equal(noAuth.status, 403);

    const invalid = await fetch(`${base}/api/git/remote`, {
      method: 'POST', headers: auth, body: JSON.stringify({ input: 'not-a-repo' }),
    });
    assert.equal(invalid.status, 400);

    const needInit = await fetch(`${base}/api/git/remote`, {
      method: 'POST', headers: auth, body: JSON.stringify({ input: 'acme/aimux' }),
    });
    assert.equal(needInit.status, 409);
    assert.equal((await needInit.json()).needInit, true);

    const start = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'dev' }),
    });
    assert.equal(start.status, 200);
    const locked = await fetch(`${base}/api/git/remote`, {
      method: 'POST', headers: auth, body: JSON.stringify({ input: 'acme/aimux', init: true }),
    });
    assert.equal(locked.status, 409);
    await fetch(`${base}/api/stop`, { method: 'POST', headers: auth, body: '{}' });
    await new Promise((r) => setImmediate(r));

    const saved = await fetch(`${base}/api/git/remote`, {
      method: 'POST', headers: auth, body: JSON.stringify({ input: 'acme/aimux', init: true }),
    });
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(body.repo, 'acme/aimux');
    const ov = await fetch(`${base}/api/overview`, { headers: auth }).then((r) => r.json());
    assert.equal(ov.git.ok, true);
    assert.equal(ov.git.repo, 'acme/aimux');
    assert.equal(ov.git.remoteUrl, 'https://github.com/acme/aimux.git');
  });

  await t.test('runs one task at a time, streams incremental logs and stops only its child', async () => {
    const baseCount = children.length;
    const start = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'dev' }),
    });
    assert.equal(start.status, 200);
    assert.equal(children.length, baseCount + 1);
    assert.deepEqual(children[baseCount].args, ['scripts/desktop.mjs', 'dev']);

    const conflict = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'build' }),
    });
    assert.equal(conflict.status, 409);

    children[baseCount].stdout.write('line one\n');
    children[baseCount].stderr.write('warn two\n');
    const snap = await fetch(`${base}/api/task?since=0`, { headers: auth }).then((r) => r.json());
    assert.equal(snap.task.status, 'running');
    const texts = snap.task.logs.map((l) => l.text);
    assert.ok(texts.some((l) => l.includes('line one')));
    assert.ok(texts.some((l) => l.includes('warn two')));
    const maxSeq = Math.max(...snap.task.logs.map((l) => l.seq));

    const stop = await fetch(`${base}/api/stop`, { method: 'POST', headers: auth, body: '{}' }).then((r) => r.json());
    assert.equal(stop.ok, true);
    assert.equal(killedPid, children[baseCount].pid);
    await new Promise((r) => setImmediate(r));

    const afterStop = await fetch(`${base}/api/task?since=${maxSeq}`, { headers: auth }).then((r) => r.json());
    assert.equal(afterStop.task.status, 'stopped');
    assert.ok(afterStop.task.logs.every((l) => l.seq > maxSeq));

    const second = await fetch(`${base}/api/run`, {
      method: 'POST', headers: auth, body: JSON.stringify({ action: 'release', dryRun: true }),
    });
    assert.equal(second.status, 200);
    assert.deepEqual(children[baseCount + 1].args, ['scripts/release-desktop.mjs', '--dry-run']);
    children[baseCount + 1].stdout.end();
    children[baseCount + 1].emit('close', 0);
    const done = await fetch(`${base}/api/task?since=0`, { headers: auth }).then((r) => r.json());
    assert.equal(done.task.status, 'succeeded');
  });
});

test('fetchCloudBuildStatus maps GitHub Actions runs to running/success/failed and degrades cleanly on network errors', async () => {
  const mockFetch = (runs) => async (url) => {
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/acme\/aimux\/actions\/workflows\/desktop-build\.yml\/runs/);
    return { ok: true, json: async () => ({ workflow_runs: runs }) };
  };
  const running = await fetchCloudBuildStatus('acme/aimux', { fetchFn: mockFetch([{ status: 'in_progress', head_branch: 'desktop-v0.1.0', html_url: 'https://github.com/acme/aimux/actions/runs/1' }]) });
  assert.equal(running.state, 'running');
  assert.equal(running.tag, 'desktop-v0.1.0');

  const success = await fetchCloudBuildStatus('acme/aimux', { fetchFn: mockFetch([{ status: 'completed', conclusion: 'success', head_branch: 'desktop-v0.1.0' }]) });
  assert.equal(success.state, 'success');

  const failed = await fetchCloudBuildStatus('acme/aimux', { fetchFn: mockFetch([{ status: 'completed', conclusion: 'failure', head_branch: 'desktop-v0.1.0' }]) });
  assert.equal(failed.state, 'failed');
  assert.match(failed.message, /failure/);

  const offline = await fetchCloudBuildStatus('acme/aimux', { fetchFn: async () => { throw new Error('connect ETIMEDOUT'); } });
  assert.equal(offline.ok, false);
  assert.equal(offline.state, 'unknown');
  assert.match(offline.message, /ETIMEDOUT/);

  const badRepo = await fetchCloudBuildStatus('../evil', { fetchFn: mockFetch([]) });
  assert.equal(badRepo.ok, false);
});

test('resolveGithubToken reads env first, falls back to git credential fill without leaking errors', () => {
  assert.equal(resolveGithubToken({ env: { GITHUB_TOKEN: ' env-token ' }, spawnFn: () => { throw new Error('should not spawn'); } }), 'env-token');
  assert.equal(resolveGithubToken({ env: { GH_TOKEN: 'gh-token' }, spawnFn: () => { throw new Error('should not spawn'); } }), 'gh-token');
  let calledWith = null;
  const token = resolveGithubToken({
    env: {},
    spawnFn: (cmd, args, opts) => {
      calledWith = { cmd, args, opts };
      return { status: 0, stdout: 'protocol=https\nhost=github.com\nusername=octocat\npassword=secret-pat\n' };
    },
  });
  assert.equal(token, 'secret-pat');
  assert.equal(calledWith.cmd, 'git');
  assert.deepEqual(calledWith.args, ['credential', 'fill']);
  assert.equal(calledWith.opts.env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(resolveGithubToken({ env: {}, spawnFn: () => ({ status: 1, stdout: '' }) }), '');
  assert.equal(resolveGithubToken({ env: {}, spawnFn: () => { throw new Error('ENOENT'); } }), '');
});

test('summarizeCloudLogs strips timestamps and extracts failure context with bounded length', () => {
  const short = summarizeCloudLogs('2026-12-20T10:00:00.0000000Z ok 1 - fine\n2026-12-20T10:00:01.0000000Z ##[error]boom\n');
  assert.equal(short.truncated, false);
  assert.equal(short.text, 'ok 1 - fine\n##[error]boom');

  const filler = Array.from({ length: 300 }, (_, i) => `2026-12-20T10:00:02.${String(i).padStart(6, '0')}Z noise line ${i}`);
  const noisy = [...filler.slice(0, 120), '    not ok 2 - broken assertion', '      200 !== 403', ...filler.slice(120), '# fail 1', '##[error]Process completed with exit code 1.'];
  const summary = summarizeCloudLogs(noisy.join('\n'), { maxChars: 4000 });
  assert.equal(summary.truncated, true);
  assert.ok(summary.text.length <= 4000);
  assert.match(summary.text, /not ok 2 - broken assertion/);
  assert.match(summary.text, /200 !== 403/);
  assert.match(summary.text, /# fail 1/);
  assert.doesNotMatch(summary.text, /noise line 60\n/);
});

test('fetchCloudBuildLogs returns failed job logs with auth and degrades gracefully without credentials', async () => {
  const runsPayload = { workflow_runs: [{ id: 99, status: 'completed', conclusion: 'failure', head_branch: 'desktop-v0.1.0', html_url: 'https://github.com/acme/aimux/actions/runs/99' }] };
  const jobsPayload = {
    jobs: [
      { id: 7, name: 'windows-installer', conclusion: 'failure', steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'Run tests', conclusion: 'failure' }] },
    ],
  };
  const seenAuth = [];
  const authedFetch = async (url, opts) => {
    seenAuth.push(opts.headers.authorization || '');
    if (url.includes('/runs?per_page=1')) return { ok: true, json: async () => runsPayload };
    if (url.includes('/runs/99/jobs')) return { ok: true, json: async () => jobsPayload };
    if (url.includes('/jobs/7/logs')) return { ok: true, text: async () => '2026-12-20T10:00:00.0000000Z not ok 1 - host check\n' };
    throw new Error('unexpected url ' + url);
  };
  const result = await fetchCloudBuildLogs('acme/aimux', { token: 'mock-token', fetchFn: authedFetch });
  assert.equal(result.state, 'failed');
  assert.equal(result.jobName, 'windows-installer');
  assert.deepEqual(result.failedSteps, ['Run tests']);
  assert.equal(result.needsAuth, false);
  assert.equal(result.logs, 'not ok 1 - host check');
  assert.deepEqual(seenAuth, ['', 'Bearer mock-token', 'Bearer mock-token']);

  const anonFetch = async (url, opts) => {
    assert.equal(opts.headers.authorization, undefined);
    if (url.includes('/runs?per_page=1')) return { ok: true, json: async () => runsPayload };
    if (url.includes('/runs/99/jobs')) return { ok: true, json: async () => jobsPayload };
    throw new Error('should not fetch logs without token');
  };
  const noCred = await fetchCloudBuildLogs('acme/aimux', { token: '', fetchFn: anonFetch });
  assert.equal(noCred.needsAuth, true);
  assert.equal(noCred.logs, '');
  assert.deepEqual(noCred.failedSteps, ['Run tests']);

  const forbiddenFetch = async (url) => {
    if (url.includes('/runs?per_page=1')) return { ok: true, json: async () => runsPayload };
    if (url.includes('/runs/99/jobs')) return { ok: true, json: async () => jobsPayload };
    return { ok: false, status: 403 };
  };
  const forbidden = await fetchCloudBuildLogs('acme/aimux', { token: 'expired', fetchFn: forbiddenFetch });
  assert.equal(forbidden.needsAuth, true);
  assert.match(forbidden.message, /403/);

  const runningFetch = async () => ({ ok: true, json: async () => ({ workflow_runs: [{ id: 100, status: 'in_progress', head_branch: 'desktop-v0.1.0' }] }) });
  const running = await fetchCloudBuildLogs('acme/aimux', { token: 'mock-token', fetchFn: runningFetch });
  assert.equal(running.state, 'running');
  assert.equal(running.logs, '');
});

test('formatCloudLogTail keeps head and latest packaging output within budget', () => {
  const short = formatCloudLogTail('2026-12-20T10:00:00.0000000Z line-1\n2026-12-20T10:00:01.0000000Z line-2\n');
  assert.deepEqual(short, { text: 'line-1\nline-2', truncated: false });

  const long = Array.from({ length: 500 }, (_, i) => `2026-12-20T10:00:00.0000000Z build output ${i} ${'x'.repeat(40)}`).join('\n');
  const tail = formatCloudLogTail(long, { maxChars: 2000 });
  assert.equal(tail.truncated, true);
  assert.ok(tail.text.length <= 2100);
  assert.match(tail.text, /build output 0 /);
  assert.match(tail.text, /省略中间日志/);
  assert.match(tail.text, /build output 499 /);
});

test('fetchCloudBuildLogs returns packaging tail/full logs on success and live steps while running', async () => {
  const successRuns = { workflow_runs: [{ id: 101, status: 'completed', conclusion: 'success', head_branch: 'desktop-v0.1.0' }] };
  const steps = [
    { name: 'Run tests', status: 'completed', conclusion: 'success', started_at: '2026-12-20T10:00:00Z', completed_at: '2026-12-20T10:01:00Z' },
    { name: 'Build Tauri desktop installer', status: 'completed', conclusion: 'success' },
  ];
  const rawLog = Array.from({ length: 400 }, (_, i) => `2026-12-20T10:02:00.0000000Z cargo build line ${i}`).join('\n');
  const makeFetch = (runPayload, logStatus = 200) => async (url) => {
    if (url.includes('/runs?per_page=1')) return { ok: true, json: async () => runPayload };
    if (url.includes('/logs')) return { ok: logStatus === 200, status: logStatus, text: async () => rawLog };
    if (url.includes('/jobs')) return { ok: true, json: async () => ({ jobs: [{ id: 8, name: 'windows-installer', conclusion: 'success', steps }] }) };
    throw new Error('unexpected ' + url);
  };

  const tail = await fetchCloudBuildLogs('acme/aimux', { token: 'tok', maxChars: 2000, fetchFn: makeFetch(successRuns) });
  assert.equal(tail.state, 'success');
  assert.equal(tail.steps.length, 2);
  assert.equal(tail.steps[1].name, 'Build Tauri desktop installer');
  assert.equal(tail.truncated, true);
  assert.match(tail.logs, /cargo build line 399/);
  assert.doesNotMatch(tail.logs, /cargo build line 100\n/);

  const full = await fetchCloudBuildLogs('acme/aimux', { token: 'tok', mode: 'full', fetchFn: makeFetch(successRuns) });
  assert.equal(full.mode, 'full');
  assert.match(full.logs, /cargo build line 100\n/);
  assert.match(full.logs, /cargo build line 399/);

  const runningRuns = { workflow_runs: [{ id: 102, status: 'in_progress', head_branch: 'desktop-v0.1.0' }] };
  const live = await fetchCloudBuildLogs('acme/aimux', { token: 'tok', fetchFn: makeFetch(runningRuns, 404) });
  assert.equal(live.state, 'running');
  assert.equal(live.logsPending, true);
  assert.equal(live.steps.length, 2);
  assert.equal(live.needsAuth, false);
});
