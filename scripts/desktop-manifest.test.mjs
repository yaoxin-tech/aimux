import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  extractReleaseNotes,
  resolveMsiFile,
  resolveNsisFile,
  resolvePublicMsiUrl,
  buildDesktopManifest,
} from './build-desktop-manifest.mjs';
import { parseDesktopManifest } from '../src/client/lib/desktopUpdate.js';

const CHANGELOG = [
  '# Changelog',
  '',
  '## [未发布]',
  '',
  '### 新增',
  '',
  '- **档案只读预览与安全校验**：导入前展示差异',
  '- **Safe Mode 快照恢复**',
  '',
  '### 修复',
  '',
  '- **桌面端打开默认全屏**：已纠正',
  '',
  '## [0.5.0]',
  '',
  '- 旧版本条目',
].join('\n');

test('extractReleaseNotes reads current version section or Unreleased with category labels', () => {
  assert.deepEqual(extractReleaseNotes(CHANGELOG, '0.6.0'), [
    '新增 · 档案只读预览与安全校验',
    '新增 · Safe Mode 快照恢复',
    '修复 · 桌面端打开默认全屏',
  ]);
  assert.deepEqual(extractReleaseNotes(CHANGELOG, '0.5.0'), ['旧版本条目']);
  assert.deepEqual(extractReleaseNotes('', '0.6.0'), []);
});

test('resolvePublicMsiUrl supports explicit URL, base URL, and GitHub Actions repository', () => {
  assert.equal(
    resolvePublicMsiUrl({ filename: 'aimux_0.6.0_x64_en-US.msi', env: { GITHUB_REPOSITORY: 'acme/aimux' } }),
    'https://github.com/acme/aimux/releases/latest/download/aimux_0.6.0_x64_en-US.msi',
  );
  assert.equal(
    resolvePublicMsiUrl({ filename: 'a b.msi', baseUrl: 'https://cdn.example.com/aimux/' }),
    'https://cdn.example.com/aimux/a%20b.msi',
  );
  assert.throws(() => resolvePublicMsiUrl({ filename: 'a.msi', baseUrl: 'http://cdn.example.com' }), /HTTPS/);
  assert.throws(() => resolvePublicMsiUrl({ filename: 'a.msi', env: {} }), /缺少公网下载地址/);
});

test('buildDesktopManifest emits SHA256 + size accepted by the client update parser', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-manifest-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const msiDir = path.join(dir, 'msi');
  fs.mkdirSync(msiDir);
  const payload = Buffer.from('MZ fake desktop installer');
  const msiPath = path.join(msiDir, 'aimux_0.7.0_x64_en-US.msi');
  fs.writeFileSync(msiPath, payload);

  assert.equal(resolveMsiFile(dir, '0.7.0'), msiPath);
  const manifest = buildDesktopManifest({
    version: '0.7.0',
    changelog: CHANGELOG,
    msiPath,
    env: { GITHUB_REPOSITORY: 'acme/aimux' },
  });
  const parsed = parseDesktopManifest(Buffer.from(JSON.stringify(manifest)), '0.6.0');
  assert.equal(parsed.hasUpdate, true);
  assert.equal(parsed.downloadable, true);
  assert.equal(parsed.msiSha256, crypto.createHash('sha256').update(payload).digest('hex'));
  assert.equal(parsed.msiSize, payload.length);
});

test('buildDesktopManifest emits both NSIS and MSI entries when both installers exist', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-manifest-dual-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const nsisDir = path.join(dir, 'nsis');
  const msiDir = path.join(dir, 'msi');
  fs.mkdirSync(nsisDir);
  fs.mkdirSync(msiDir);
  const nsisBytes = Buffer.from('MZ fake nsis setup');
  const msiBytes = Buffer.from('MSI fake installer');
  const nsisPath = path.join(nsisDir, 'aimux_0.7.0_x64-setup.exe');
  const msiPath = path.join(msiDir, 'aimux_0.7.0_x64_en-US.msi');
  fs.writeFileSync(nsisPath, nsisBytes);
  fs.writeFileSync(msiPath, msiBytes);

  assert.equal(resolveNsisFile(dir, '0.7.0'), nsisPath);
  assert.equal(resolveMsiFile(dir, '0.7.0'), msiPath);

  const manifest = buildDesktopManifest({
    version: '0.7.0',
    changelog: CHANGELOG,
    nsisPath,
    msiPath,
    env: { GITHUB_REPOSITORY: 'acme/aimux' },
  });
  assert.equal(manifest.nsis.url, 'https://github.com/acme/aimux/releases/latest/download/aimux_0.7.0_x64-setup.exe');
  assert.equal(manifest.msi.url, 'https://github.com/acme/aimux/releases/latest/download/aimux_0.7.0_x64_en-US.msi');

  const raw = Buffer.from(JSON.stringify(manifest));
  const nsisPreferred = parseDesktopManifest(raw, '0.6.0', { prefer: 'nsis' });
  assert.equal(nsisPreferred.installerKind, 'nsis');
  assert.equal(nsisPreferred.installerUrl, manifest.nsis.url);
  assert.equal(nsisPreferred.installerSha256, crypto.createHash('sha256').update(nsisBytes).digest('hex'));

  const msiPreferred = parseDesktopManifest(raw, '0.6.0', { prefer: 'msi' });
  assert.equal(msiPreferred.installerKind, 'msi');
  assert.equal(msiPreferred.installerUrl, manifest.msi.url);
});

test('resolveMsiFile rejects a leftover installer from a different version instead of mislabeling it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-manifest-stale-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const msiDir = path.join(dir, 'msi');
  fs.mkdirSync(msiDir);
  fs.writeFileSync(path.join(msiDir, 'aimux_0.6.0_x64_en-US.msi'), Buffer.from('old msi'));

  assert.throws(() => resolveMsiFile(dir, '0.1.0'), /版本与当前版本 v0\.1\.0 不一致/);
  // Unversioned custom filenames still work as a single-file fallback.
  fs.rmSync(path.join(msiDir, 'aimux_0.6.0_x64_en-US.msi'));
  fs.writeFileSync(path.join(msiDir, 'custom-setup.msi'), Buffer.from('custom msi'));
  assert.equal(resolveMsiFile(dir, '0.1.0'), path.join(msiDir, 'custom-setup.msi'));
});
