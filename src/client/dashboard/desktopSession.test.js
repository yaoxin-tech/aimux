import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createDesktopSession, desktopAppUrl, probeExistingDashboard } from '../desktop.js';
import { startDashboard } from './server.js';
import { DEFAULT_DIST_DIR } from './staticApp.js';

test('desktopAppUrl marks app-mode windows without breaking hash routes', () => {
  assert.equal(desktopAppUrl('http://127.0.0.1:4783'), 'http://127.0.0.1:4783/?aimux_desktop=1');
  assert.equal(desktopAppUrl('http://127.0.0.1:4783/#/plugins'), 'http://127.0.0.1:4783/?aimux_desktop=1#/plugins');
});

test('desktop session survives launcher handoff and closes after heartbeats stop', async () => {
  let clock = 1000;
  const session = createDesktopSession({ idleMs: 5000, startupGraceMs: 8000, pollMs: 10, now: () => clock });
  const launcher = new EventEmitter();

  const done = session.waitForClose(launcher);
  // Edge hands the window to an already-running browser process: exit code 0.
  launcher.emit('exit', 0);
  assert.equal(session.isExpired(), false, 'clean launcher handoff must not kill the server');

  clock = 6000;
  session.touch();
  assert.equal(session.isExpired(), false);

  clock = 11000;
  assert.equal(session.isExpired(), false, 'still within idle window');
  clock = 11001;
  const keepAlive = setInterval(() => {}, 50);
  try {
    assert.equal(await done, 'window-closed');
  } finally {
    clearInterval(keepAlive);
  }
  assert.equal(session.isExpired(), true);
});

test('desktop session fails fast if the browser exits with an error before connecting', async () => {
  const session = createDesktopSession({ startupGraceMs: 60000, pollMs: 10 });
  const launcher = new EventEmitter();
  const keepAlive = setInterval(() => {}, 50);
  try {
    const done = session.waitForClose(launcher);
    launcher.emit('exit', 1);
    assert.match(await done, /^browser-exit-1$/);
  } finally {
    clearInterval(keepAlive);
  }
});

test('POST /api/desktop/heartbeat enforces write guard and touches the session', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-hb-'));
  let server;
  t.after(async () => {
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  let touches = 0;
  const clientConfig = { dashboard: { host: '127.0.0.1', enabled: true, asked: true }, plugins: {}, updates: {} };
  ({ server } = await startDashboard({
    clientConfig,
    store: { home: tmp },
    registry: { list: () => [], get: () => null },
    db: { list: () => [] },
    port: 0,
    open: false,
    desktopSession: { touch: () => { touches += 1; } },
  }));
  const base = `http://127.0.0.1:${server.address().port}`;

  const forbidden = await fetch(`${base}/api/desktop/heartbeat`, { method: 'POST' });
  assert.equal(forbidden.status, 403);
  assert.equal(touches, 0);

  const ok = await fetch(`${base}/api/desktop/heartbeat`, {
    method: 'POST',
    headers: { 'x-aimux-request': '1' },
  });
  assert.equal(ok.status, 200);
  assert.equal(touches, 1);
});

test('GET /help redirects to the in-app help center when the Vue SPA is built', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-help-'));
  let server;
  t.after(async () => {
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const clientConfig = { dashboard: { host: '127.0.0.1', enabled: true, asked: true }, plugins: {}, updates: {} };
  ({ server } = await startDashboard({
    clientConfig,
    store: { home: tmp },
    registry: { list: () => [], get: () => null },
    db: { list: () => [] },
    port: 0,
    open: false,
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/help`, { redirect: 'manual' });
  if (fs.existsSync(path.join(DEFAULT_DIST_DIR, 'index.html'))) {
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/#/help');
  } else {
    assert.equal(res.status, 200);
    assert.match(await res.text(), /aimux 帮助手册/);
  }
});

test('POST /api/config/updates and /api/config/logs do not mutate memory when disk write fails', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-cfg-'));
  const prevHome = process.env.AIMUX_HOME;
  let server;
  t.after(async () => {
    if (prevHome === undefined) delete process.env.AIMUX_HOME;
    else process.env.AIMUX_HOME = prevHome;
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  // Point AIMUX_HOME at a regular file so saveUserConfig's mkdirSync fails.
  const blocker = path.join(tmp, 'blocked-home');
  fs.writeFileSync(blocker, 'not a directory');
  process.env.AIMUX_HOME = blocker;

  const clientConfig = { dashboard: { host: '127.0.0.1', enabled: true, asked: true }, plugins: {}, updates: { pluginsAutoUpdate: [] } };
  ({ server } = await startDashboard({
    clientConfig,
    store: { home: tmp },
    registry: { list: () => [], get: () => null },
    db: { list: () => [] },
    port: 0,
    open: false,
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (pathname, body) => fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'x-aimux-request': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  const failedUpdates = await post('/api/config/updates', { pluginsAutoUpdate: ['token-saver'] });
  assert.equal(failedUpdates.ok, false);
  assert.match(failedUpdates.error, /配置写入失败/);
  assert.deepEqual(clientConfig.updates.pluginsAutoUpdate, []);

  const failedLogs = await post('/api/config/logs', { retentionDays: 30 });
  assert.equal(failedLogs.ok, false);
  assert.match(failedLogs.error, /配置写入失败/);
  assert.equal(clientConfig.logs, undefined);

  // Once the directory is writable, both persist and update memory.
  process.env.AIMUX_HOME = path.join(tmp, 'writable-home');
  const okUpdates = await post('/api/config/updates', { pluginsAutoUpdate: ['token-saver'] });
  assert.equal(okUpdates.ok, true);
  const okLogs = await post('/api/config/logs', { retentionDays: 30 });
  assert.equal(okLogs.ok, true);
  const onDisk = JSON.parse(fs.readFileSync(path.join(process.env.AIMUX_HOME, 'config.json'), 'utf8'));
  assert.deepEqual(onDisk.updates.pluginsAutoUpdate, ['token-saver']);
  assert.equal(onDisk.logs.retentionDays, 30);
});

test('GET /api/health answers immediately and probeExistingDashboard detects it', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-health-'));
  let server;
  t.after(async () => {
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const clientConfig = { dashboard: { host: '127.0.0.1', enabled: true, asked: true }, plugins: {}, updates: {} };
  ({ server } = await startDashboard({
    clientConfig,
    store: { home: tmp },
    // Overview would throw if probed: health must never touch registry/host scans.
    registry: { list: () => { throw new Error('registry scan should not run'); }, get: () => null },
    db: { list: () => [] },
    port: 0,
    open: false,
  }));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.version, /^\d+\.\d+\.\d+/);

  const found = await probeExistingDashboard(port);
  assert.deepEqual(found, { url: `http://127.0.0.1:${port}`, version: body.version });
  assert.equal(await probeExistingDashboard(1, { timeoutMs: 200 }), null);
  assert.equal(await probeExistingDashboard(0), null);
});
