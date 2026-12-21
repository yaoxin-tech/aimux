import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  desktopManifestUrlOf,
  defaultDesktopManifestUrl,
  parseGithubRepo,
  fetchDesktopRelease,
  parseDesktopManifest,
  downloadVerifiedMsi,
  downloadVerifiedInstaller,
  detectDesktopInstallerKind,
} from './desktopUpdate.js';

const MSI_BYTES = Buffer.from('MZ fake msi payload for sha256 verification');

async function withServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('parses desktop manifest and rejects insecure or malformed entries', () => {
  const good = parseDesktopManifest(Buffer.from(JSON.stringify({
    version: '9.9.9',
    notes: ['a', 'b'],
    msi: { url: 'https://example.com/aimux.msi', sha256: 'a'.repeat(64), size: 123 },
  })), '0.6.0');
  assert.equal(good.hasUpdate, true);
  assert.equal(good.downloadable, true);

  const current = parseDesktopManifest(Buffer.from(JSON.stringify({ version: '0.6.0' })), '0.6.0');
  assert.equal(current.hasUpdate, false);
  assert.equal(current.downloadable, false);

  assert.throws(
    () => parseDesktopManifest(Buffer.from(JSON.stringify({
      version: '9.9.9',
      msi: { url: 'http://evil.example.com/a.msi', sha256: 'a'.repeat(64) },
    })), '0.6.0'),
    /HTTPS/,
  );
});

test('fetches manifest over loopback and downloads MSI only when SHA256 matches', async (t) => {
  const sha256 = crypto.createHash('sha256').update(MSI_BYTES).digest('hex');
  const base = await withServer(t, (req, res) => {
    if (req.url === '/manifest.json') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        version: '9.9.9',
        notes: ['更新'],
        msi: { url: `${base}/aimux.msi`, sha256 },
      }));
      return;
    }
    if (req.url === '/aimux.msi') {
      res.setHeader('content-length', String(MSI_BYTES.length));
      res.end(MSI_BYTES);
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-msi-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const release = await fetchDesktopRelease({ url: `${base}/manifest.json`, currentVersion: '0.6.0' });
  assert.equal(release.ok, true);
  assert.equal(release.latest, '9.9.9');
  assert.equal(release.downloadable, true);
  assert.equal(desktopManifestUrlOf({ updates: { desktopManifestUrl: 'https://example.com/m.json' } }), 'https://example.com/m.json');
  assert.equal(desktopManifestUrlOf({}, {}, null), '');

  // Zero-config default derived from package.json `repository` when published on GitHub.
  assert.equal(parseGithubRepo('github:acme/aimux'), 'acme/aimux');
  assert.equal(parseGithubRepo('git+https://github.com/acme/aimux.git'), 'acme/aimux');
  assert.equal(parseGithubRepo({ url: 'git@github.com:acme/aimux.git' }), 'acme/aimux');
  assert.equal(parseGithubRepo('https://gitlab.com/acme/aimux'), '');
  assert.equal(
    defaultDesktopManifestUrl({ repository: 'github:acme/aimux' }),
    'https://github.com/acme/aimux/releases/latest/download/desktop-manifest.json',
  );
  assert.equal(
    desktopManifestUrlOf({}, {}, { repository: { url: 'https://github.com/acme/aimux' } }),
    'https://github.com/acme/aimux/releases/latest/download/desktop-manifest.json',
  );
  // Explicit user/env config still overrides the derived GitHub default.
  assert.equal(
    desktopManifestUrlOf({ updates: { desktopManifestUrl: 'https://mirror.example.com/m.json' } }, {}, { repository: 'github:acme/aimux' }),
    'https://mirror.example.com/m.json',
  );

  const ok = await downloadVerifiedMsi({ url: `${base}/aimux.msi`, sha256, version: '9.9.9', destDir: dir });
  assert.equal(ok.ok, true);
  assert.equal(fs.readFileSync(ok.file, 'utf8'), MSI_BYTES.toString('utf8'));
  assert.equal(fs.existsSync(`${ok.file}.part`), false);

  const bad = await downloadVerifiedMsi({ url: `${base}/aimux.msi`, sha256: '0'.repeat(64), version: '9.9.8', destDir: dir });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /SHA256/);
  assert.equal(fs.existsSync(path.join(dir, 'aimux_9.9.8_x64.msi')), false);
  assert.equal(fs.existsSync(path.join(dir, 'aimux_9.9.8_x64.msi.part')), false);
});

test('parses NSIS + MSI manifests by install preference and downloads verified NSIS setup.exe', async (t) => {
  const exeBytes = Buffer.from('MZ fake nsis setup payload');
  const sha256 = crypto.createHash('sha256').update(exeBytes).digest('hex');
  const base = await withServer(t, (req, res) => {
    if (req.url === '/aimux-setup.exe') {
      res.setHeader('content-length', String(exeBytes.length));
      res.end(exeBytes);
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  const manifest = JSON.stringify({
    version: '9.9.9',
    notes: ['桌面更新'],
    nsis: { url: `${base}/aimux-setup.exe`, sha256, size: exeBytes.length },
    msi: { url: `${base}/aimux.msi`, sha256: 'b'.repeat(64), size: 100 },
  });
  const nsis = parseDesktopManifest(Buffer.from(manifest), '0.6.0', { prefer: 'nsis' });
  assert.equal(nsis.installerKind, 'nsis');
  assert.equal(nsis.installerUrl, `${base}/aimux-setup.exe`);
  assert.equal(nsis.downloadable, true);

  // MSI-installed client prefers MSI when both exist.
  const msi = parseDesktopManifest(Buffer.from(manifest), '0.6.0', { prefer: 'msi' });
  assert.equal(msi.installerKind, 'msi');

  // Falls back to the available installer when the preferred kind is absent.
  const nsisOnly = parseDesktopManifest(Buffer.from(JSON.stringify({
    version: '9.9.9',
    nsis: { url: `${base}/aimux-setup.exe`, sha256 },
  })), '0.6.0', { prefer: 'msi' });
  assert.equal(nsisOnly.installerKind, 'nsis');
  assert.equal(nsisOnly.downloadable, true);

  assert.throws(
    () => parseDesktopManifest(Buffer.from(JSON.stringify({
      version: '9.9.9',
      nsis: { url: 'http://evil.example.com/a.exe', sha256 },
    })), '0.6.0'),
    /HTTPS/,
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-nsis-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dl = await downloadVerifiedInstaller({ url: nsis.installerUrl, sha256, version: '9.9.9', kind: 'nsis', destDir: dir });
  assert.equal(dl.ok, true);
  assert.equal(path.basename(dl.file), 'aimux_9.9.9_x64-setup.exe');
  assert.equal(fs.readFileSync(dl.file, 'utf8'), exeBytes.toString('utf8'));
});

test('detectDesktopInstallerKind distinguishes NSIS, MSI and Cargo build directories', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-kind-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const nsisDir = path.join(dir, 'nsis-app');
  fs.mkdirSync(nsisDir);
  const nsisExe = path.join(nsisDir, 'aimux-desktop.exe');
  fs.writeFileSync(nsisExe, 'MZ');
  fs.writeFileSync(path.join(nsisDir, 'uninstall.exe'), 'MZ');
  assert.equal(detectDesktopInstallerKind({ env: { AIMUX_DESKTOP_EXE: nsisExe }, platform: 'linux' }), 'nsis');

  // MSI install directory has no uninstall.exe.
  const msiDir = path.join(dir, 'msi-app');
  fs.mkdirSync(msiDir);
  const msiExe = path.join(msiDir, 'aimux-desktop.exe');
  fs.writeFileSync(msiExe, 'MZ');
  assert.equal(detectDesktopInstallerKind({ env: { AIMUX_DESKTOP_EXE: msiExe }, platform: 'linux' }), 'msi');

  // Cargo build output must not be mistaken for an MSI installation.
  const cargoExe = path.join(dir, 'target', 'release', 'aimux-desktop.exe');
  fs.mkdirSync(path.dirname(cargoExe), { recursive: true });
  fs.writeFileSync(cargoExe, 'MZ');
  assert.equal(detectDesktopInstallerKind({ env: { AIMUX_DESKTOP_EXE: cargoExe }, platform: 'linux' }), 'nsis');

  // Staged resources/aimux layout infers install root even without AIMUX_DESKTOP_EXE.
  const stagedMsi = path.join(dir, 'staged-msi', 'resources', 'aimux', 'src', 'client', 'lib', 'desktopUpdate.js');
  assert.equal(
    detectDesktopInstallerKind({ env: {}, platform: 'linux', moduleUrl: pathToFileURL(stagedMsi).href }),
    'msi',
  );
  assert.equal(detectDesktopInstallerKind({ env: {}, platform: 'linux' }), 'nsis');
});
