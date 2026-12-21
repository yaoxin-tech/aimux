import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { stageDesktopResources } from './prepare-desktop-resources.mjs';
import { generateDesktopIcons, renderIconRgba } from './generate-icons.mjs';
import { checkMsvcHost, collectInstallers, resolveRustToolchain } from './desktop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function pngSize(file) {
  const buf = fs.readFileSync(file);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('desktop icon generator emits valid PNG sizes and multi-resolution ICO', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-icons-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  generateDesktopIcons({ outDir: tmp });
  const rgba = renderIconRgba(32);
  assert.equal(rgba[3], 0, 'corner outside rounded tile is transparent');
  const topMargin = (0 * 32 + 16) * 4;
  assert.equal(rgba[topMargin + 3], 0, 'icon keeps breathing margin around the tile');
  const center = (16 * 32 + 16) * 4;
  assert.ok(rgba[center + 3] > 200, 'center of brand mark is opaque');
  assert.ok(rgba[center + 1] > 220 && rgba[center + 2] > 220, 'center core node is bright');
  const beam = (16 * 32 + 9) * 4;
  assert.ok(rgba[beam + 1] - rgba[beam] > 40 && rgba[beam + 1] > 215 && rgba[beam + 2] > 235, 'signal beam left of core is cyan');
  const topBar = (11 * 32 + 14) * 4;
  assert.ok(rgba[topBar] > 200 && rgba[topBar + 1] > 200, 'upper mux loop conduit is white');

  assert.deepEqual(pngSize(path.join(tmp, '32x32.png')), { width: 32, height: 32 });
  assert.deepEqual(pngSize(path.join(tmp, '128x128.png')), { width: 128, height: 128 });
  assert.deepEqual(pngSize(path.join(tmp, '128x128@2x.png')), { width: 256, height: 256 });
  assert.deepEqual(pngSize(path.join(tmp, 'icon.png')), { width: 512, height: 512 });

  const ico = fs.readFileSync(path.join(tmp, 'icon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const count = ico.readUInt16LE(4);
  assert.equal(count, 7);
  for (let i = 0; i < count; i += 1) {
    const offset = 6 + i * 16;
    const bytes = ico.readUInt32LE(offset + 8);
    const start = ico.readUInt32LE(offset + 12);
    assert.ok(start + bytes <= ico.length, 'ICO entry fits inside file');
    assert.deepEqual([...ico.subarray(start, start + 4)], [0x89, 0x50, 0x4e, 0x47]);
  }
});

test('tauri.conf.json keeps least-privilege CSP, loopback frames, and staged resources', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  assert.equal(conf.app.withGlobalTauri, false);
  assert.equal(conf.build.frontendDist, '../ui/dist');
  assert.ok(conf.bundle.resources.includes('resources/aimux/'));
  assert.match(conf.app.security.csp['frame-src'], /http:\/\/127\.0\.0\.1:\*/);
  assert.equal(conf.app.security.csp['object-src'], "'none'");
  assert.doesNotMatch(conf.app.security.csp['script-src'], /unsafe-eval/);
  assert.equal(conf.bundle.windows.nsis.installerIcon, 'icons/icon.ico');
  assert.equal(conf.bundle.windows.nsis.uninstallerIcon, 'icons/icon.ico');
});

test('loopback dashboard origin has an explicit remote capability covering every custom command', () => {
  const cap = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'capabilities', 'default.json'), 'utf8'));
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  const permToml = fs.readFileSync(path.join(ROOT, 'src-tauri', 'permissions', 'dashboard.toml'), 'utf8');

  // In release the SPA is served from http://127.0.0.1:<port>, which Tauri 2
  // classifies as Origin::Remote — without `remote.urls` every invoke() is
  // rejected by the ACL (window controls, ui-prefs, restart, etc.).
  assert.ok(cap.windows.includes('main') && cap.windows.includes('launcher'));
  assert.ok(cap.remote?.urls?.includes('http://127.0.0.1:*'), 'capability must allow http://127.0.0.1:*');
  assert.ok(cap.remote?.urls?.includes('http://localhost:*'), 'capability must allow http://localhost:*');
  assert.ok(cap.permissions.includes('allow-dashboard-shell'));
  assert.ok(cap.permissions.includes('core:default'));

  const handlerBlock = libRs.match(/tauri::generate_handler!\[([\s\S]*?)\]/)?.[1] || '';
  const registered = handlerBlock.split(',').map((s) => s.trim()).filter(Boolean);
  const allowBlock = permToml.match(/commands\.allow\s*=\s*\[([\s\S]*?)\]/)?.[1] || '';
  const allowed = [...allowBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);

  assert.ok(registered.length >= 15, 'expected to parse registered Tauri commands');
  assert.deepEqual([...allowed].sort(), [...registered].sort(), 'permissions/dashboard.toml must allow exactly the registered commands');
});

test('local boot/recovery page is CSP-safe and always provides window controls', () => {
  const bootHtml = fs.readFileSync(path.join(ROOT, 'ui', 'public', 'boot.html'), 'utf8');
  const bootJs = fs.readFileSync(path.join(ROOT, 'ui', 'public', 'boot.js'), 'utf8');
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'lib.rs'), 'utf8');

  // script-src 'self' blocks inline scripts; boot page must use external ./boot.js.
  assert.doesNotMatch(bootHtml, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.match(bootHtml, /<script src="\.\/boot\.js" defer><\/script>/);
  assert.match(bootHtml, /data-tauri-drag-region/);
  for (const id of ['btn-min', 'btn-max', 'btn-close', 'btn-retry', 'btn-quit']) {
    assert.ok(bootHtml.includes(`id="${id}"`), `boot.html missing #${id}`);
  }
  for (const cmd of ['get_boot_state', 'restart_dashboard', 'quit_app', 'window_control', 'open_local_path']) {
    assert.ok(bootJs.includes(cmd), `boot.js missing ${cmd}`);
  }
  assert.match(libRs, /WebviewUrl::App\("boot\.html"\.into\(\)\)/);
  assert.match(libRs, /\.on_navigation\(/);
  assert.match(libRs, /wait_until_ready/);
});

test('desktop launcher validates MSVC toolchain and collects built installers', (t) => {
  assert.equal(checkMsvcHost('host: x86_64-pc-windows-msvc', 'win32').ok, true);
  assert.equal(checkMsvcHost('host: x86_64-pc-windows-gnu', 'win32').ok, false);
  assert.equal(checkMsvcHost('host: aarch64-apple-darwin', 'darwin').ok, true);

  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-norust-'));
  t.after(() => fs.rmSync(emptyHome, { recursive: true, force: true }));
  assert.equal(resolveRustToolchain({ PATH: '', USERPROFILE: emptyHome }, 'win32'), null);

  const bundle = path.join(emptyHome, 'bundle');
  fs.mkdirSync(path.join(bundle, 'nsis'), { recursive: true });
  fs.mkdirSync(path.join(bundle, 'msi'), { recursive: true });
  fs.writeFileSync(path.join(bundle, 'nsis', 'aimux_0.6.0_x64-setup.exe'), Buffer.alloc(128));
  fs.writeFileSync(path.join(bundle, 'msi', 'aimux_0.6.0_x64_en-US.msi'), Buffer.alloc(256));
  fs.writeFileSync(path.join(bundle, 'nsis', 'notes.txt'), 'ignored');

  const installers = collectInstallers(bundle);
  assert.equal(installers.length, 2);
  assert.ok(installers.some((item) => item.path.endsWith('.exe') && item.sizeBytes === 128));
  assert.ok(installers.some((item) => item.path.endsWith('.msi') && item.sizeBytes === 256));
});

test('staged desktop resources run as standalone ESM and serve the SPA', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-stage-'));
  let child = null;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit').catch(() => {});
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  // Stage outside the repository so no parent package.json can supply "type": "module".
  const target = stageDesktopResources({ rootDir: ROOT, outDir: path.join(tmp, 'bundle', 'aimux') });
  const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.repository, 'github:yaoxin-tech/aimux', 'staged runtime package.json must keep repository for default update manifest URL');
  assert.ok(fs.existsSync(path.join(target, 'plugins', 'token-saver', 'plugin.json')));
  assert.ok(fs.existsSync(path.join(target, 'ui', 'dist', 'index.html')));
  assert.ok(fs.existsSync(path.join(target, 'ui', 'dist', 'boot.html')));
  assert.ok(fs.existsSync(path.join(target, 'ui', 'dist', 'boot.js')));

  const env = {
    ...process.env,
    AIMUX_HOME: path.join(tmp, 'home'),
    APPDATA: path.join(tmp, 'appdata'),
    USERPROFILE: path.join(tmp, 'profile'),
    NO_COLOR: '1',
  };
  const cli = path.join(target, 'bin', 'aimux.js');

  const listed = spawnSync(process.execPath, [cli, 'list'], { cwd: tmp, env, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /token-saver/);

  child = spawn(process.execPath, [cli, 'dashboard', '--port', '0', '--no-open'], {
    cwd: tmp,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const url = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`staged dashboard timeout: ${buf}`)), 15000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/aimux dashboard: (http:\/\/127\.0\.0\.1:\d+\/?)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.on('exit', (code) => reject(new Error(`staged dashboard exited early (${code}): ${buf}`)));
  });

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<div id="app">/);
});
