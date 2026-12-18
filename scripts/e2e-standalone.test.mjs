/**
 * E2E regression test for the core product guarantee:
 * once a plugin is installed through the management dashboard, its host hook
 * and CLI execution keep working after the management server is stopped.
 *
 * Everything runs inside isolated temp dirs (AIMUX_HOME + temp project cwd).
 * PATH is never modified (`registerPath: false`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_ENTRY = path.join(REPO_ROOT, 'bin', 'aimux.js');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('dashboard did not start in time');
}

function runHookCommand(command, payload, env) {
  // Hook commands are stored as: "<node>" "<script>" run <plugin> <hook>
  const match = /^"([^"]+)"\s+"([^"]+)"\s+(.+)$/.exec(command);
  assert.ok(match, `unexpected hook command shape: ${command}`);
  const [, bin, script, rest] = match;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [script, ...rest.split(/\s+/)], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

test('installed host hook still runs after the management dashboard exits', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'aimux-home');
  const projectDir = path.join(root, 'sample-project');
  fs.mkdirSync(projectDir, { recursive: true });

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    AIMUX_HOME: home,
    AIMUX_NO_UPDATE_CHECK: '1',
  };
  delete env.AIMUX_DESKTOP_MANIFEST_URL;

  const server = spawn(process.execPath, [CLI_ENTRY, 'dashboard', '--port', String(port), '--no-open'], {
    cwd: projectDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  t.after(() => {
    if (server.exitCode === null) server.kill();
  });

  await waitForServer(`${base}/api/dashboard/overview`);

  // 1. Install session-log into the temp project via the real dashboard API.
  const installRes = await fetch(`${base}/api/plugins/session-log/install`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-aimux-request': '1' },
    body: JSON.stringify({ host: 'claude-code', scope: 'project', registerPath: false }),
  });
  const installBody = await installRes.json();
  assert.equal(installBody.ok, true, `install failed: ${JSON.stringify(installBody)}`);

  const settingsFile = path.join(projectDir, '.claude', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  const startCommand = settings.hooks?.SessionStart?.[0]?.hooks?.[0]?.command;
  assert.ok(startCommand, 'SessionStart hook was written to project settings.json');

  // 2. Stop the management server completely and prove its port is closed.
  server.kill();
  await new Promise((resolve) => server.once('exit', resolve));
  await assert.rejects(fetch(`${base}/api/dashboard/overview`), 'management server should be offline');

  // 3. Fire the exact hook command the host would run, with the server offline.
  const sessionId = `e2e-${Date.now()}`;
  const result = await runHookCommand(startCommand, {
    session_id: sessionId,
    cwd: projectDir,
    hook_event_name: 'SessionStart',
    source: 'startup',
  }, env);
  assert.equal(result.code, 0, `hook exited non-zero: ${result.stderr}\n${serverLog}`);

  // 4. Also verify direct CLI invocation (`aimux run`) works with no dashboard.
  execFileSync(process.execPath, [CLI_ENTRY, 'run', 'session-log', 'hook:session-end'], {
    cwd: projectDir,
    env,
    input: JSON.stringify({ session_id: sessionId, cwd: projectDir, reason: 'exit' }),
    encoding: 'utf8',
    windowsHide: true,
  });

  // 5. Verify both hook executions landed in the plugin's own records store.
  const recordsRaw = fs.readFileSync(path.join(home, 'records.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const mine = recordsRaw.filter((r) => r.sessionId === sessionId);
  assert.deepEqual(mine.map((r) => r.phase).sort(), ['end', 'start']);
});
