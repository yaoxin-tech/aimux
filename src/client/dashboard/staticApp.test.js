import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { resolveStaticPath, serveStaticApp } from './staticApp.js';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('serveStaticApp serves index, hashed assets, blocks traversal, and reports missing build', async (t) => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-static-test-'));
  t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><div id="app"></div>');
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc.js'), 'export default 1;\n');
  fs.writeFileSync(path.join(dist, '.secret'), 'nope');

  assert.equal(resolveStaticPath(dist, '/assets/../../package.json'), null);
  assert.equal(resolveStaticPath(dist, '/assets/%2e%2e/%2e%2e/package.json'), null);
  assert.equal(resolveStaticPath(dist, '/assets/%E0%A4%A'), null);
  assert.equal(resolveStaticPath(dist, '/.secret'), null);

  const { server, base } = await listen((req, res) => {
    if (serveStaticApp(req, res, { distDir: dist })) return;
    res.writeHead(404).end('{}');
  });
  t.after(() => server.close());

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(home.headers.get('cache-control'), 'no-cache');
  assert.ok((await home.text()).includes('id="app"'));

  const asset = await fetch(`${base}/assets/index-abc.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /text\/javascript/);
  assert.match(asset.headers.get('cache-control'), /immutable/);

  const missingAsset = await fetch(`${base}/assets/missing.js`);
  assert.equal(missingAsset.status, 404);

  const secret = await fetch(`${base}/.secret`);
  assert.equal(secret.status, 404);

  const traversal = await fetch(`${base}/assets/%2e%2e/%2e%2e/package.json`);
  assert.equal(traversal.status, 404);

  const emptyDist = path.join(dist, 'empty');
  const unbuilt = await listen((req, res) => {
    if (serveStaticApp(req, res, { distDir: emptyDist })) return;
    res.writeHead(404).end('{}');
  });
  t.after(() => unbuilt.server.close());
  const unbuiltHome = await fetch(`${unbuilt.base}/`);
  assert.equal(unbuiltHome.status, 503);
  assert.ok((await unbuiltHome.text()).includes('npm run build'));
});
