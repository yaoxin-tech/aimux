/**
 * Desktop update channel: HTTPS manifest → SHA256-verified NSIS (.exe) or MSI
 * installer download. Never auto-executes anything; when unconfigured it
 * reports a neutral fallback instead of inventing a release server.
 *
 * Manifest shape (either or both installers may be present):
 * {
 *   "version": "0.1.0",
 *   "notes": ["..."],
 *   "nsis": { "url": "https://…/aimux_0.1.0_x64-setup.exe", "sha256": "<64 hex>", "size": 12800000 },
 *   "msi":  { "url": "https://…/aimux_0.1.0_x64_en-US.msi",  "sha256": "<64 hex>", "size": 12100000 }
 * }
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isNewer } from './semver.js';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_INSTALLER_BYTES = 256 * 1024 * 1024;

/** Extract `owner/repo` from common npm `repository` forms pointing at GitHub. */
export function parseGithubRepo(repository) {
  const raw = String(typeof repository === 'string' ? repository : repository?.url || '').trim();
  if (!raw) return '';
  const shorthand = raw.match(/^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (shorthand) return shorthand[1];
  const match = raw.match(/^(?:git\+)?(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
  return match ? match[1] : '';
}

/** Derive the default update manifest URL from package.json when published on GitHub. */
export function defaultDesktopManifestUrl(pkg) {
  const explicit = String(pkg?.aimux?.desktopManifestUrl || '').trim();
  if (explicit) return explicit;
  const repo = parseGithubRepo(pkg?.repository);
  return repo ? `https://github.com/${repo}/releases/latest/download/desktop-manifest.json` : '';
}

function readPackageManifest() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  } catch {
    return null;
  }
}

export function desktopManifestUrlOf(clientConfig, env = process.env, pkg = undefined) {
  const configured = String(clientConfig?.updates?.desktopManifestUrl || env.AIMUX_DESKTOP_MANIFEST_URL || '').trim();
  if (configured) return configured;
  return defaultDesktopManifestUrl(pkg === undefined ? readPackageManifest() : pkg);
}

function allowedUrl(raw, allowHttp = false) {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (allowHttp && u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

function requestBuffer(rawUrl, { timeoutMs = 5000, maxBytes = MAX_MANIFEST_BYTES, allowHttp = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!allowedUrl(rawUrl, allowHttp)) {
      reject(new Error('更新地址必须是 HTTPS（本机回环调试可用 HTTP）'));
      return;
    }
    const mod = rawUrl.startsWith('http:') ? http : https;
    const req = mod.get(rawUrl, { timeout: timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, rawUrl).toString();
        requestBuffer(next, { timeoutMs, maxBytes, allowHttp }).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode || '错误'}`));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy(new Error('响应超过大小上限'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
  });
}

function parseInstallerEntry(entry) {
  const url = String(entry?.url || '').trim();
  const sha256 = String(entry?.sha256 || '').trim().toLowerCase();
  if (url && !allowedUrl(url, true)) throw new Error('安装包地址必须是 HTTPS');
  if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('安装包 sha256 格式非法');
  if (!url || !sha256) return null;
  return { url, sha256, size: Number(entry?.size) || null };
}

/**
 * Detect whether the running desktop app was installed via NSIS or MSI so an
 * upgrade replaces the existing installation instead of installing a second copy.
 * NSIS always writes `<install>/uninstall.exe` (and `Uninstall\aimux`); MSI
 * installs have no `uninstall.exe` and register `Uninstall\{ProductCode}`.
 */
function hasNsisUninstaller(installDir) {
  try {
    return Boolean(installDir) && fs.existsSync(path.join(installDir, 'uninstall.exe'));
  } catch {
    return false;
  }
}

function isCargoTargetDir(dir) {
  return /[\\/]target[\\/](?:debug|release)(?:[\\/]|$)/i.test(dir);
}

export function detectDesktopInstallerKind({ env = process.env, platform = process.platform, moduleUrl = import.meta.url } = {}) {
  const exePath = String(env?.AIMUX_DESKTOP_EXE || '').trim();
  if (exePath) {
    const dir = path.dirname(exePath);
    if (hasNsisUninstaller(dir)) return 'nsis';
    // A real install dir without uninstall.exe is an MSI install (never guess
    // MSI for `cargo build` output under target/debug or target/release).
    if (!isCargoTargetDir(dir)) return 'msi';
  }
  // Staged runtime layout: <install>/resources/aimux/src/client/lib/desktopUpdate.js
  // → package root is ../../../, install root is two levels above that.
  try {
    const pkgRoot = path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..', '..', '..');
    if (path.basename(pkgRoot).toLowerCase() === 'aimux' && path.basename(path.dirname(pkgRoot)).toLowerCase() === 'resources') {
      const installDir = path.dirname(path.dirname(pkgRoot));
      if (hasNsisUninstaller(installDir)) return 'nsis';
      if (!isCargoTargetDir(installDir)) return 'msi';
    }
  } catch { /* fall through to registry probe */ }
  if (platform === 'win32') {
    try {
      const r = spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\aimux', '/v', 'UninstallString'], {
        encoding: 'utf8',
        timeout: 1500,
        windowsHide: true,
      });
      const out = `${r.stdout || ''}`;
      if (/msiexec/i.test(out)) return 'msi';
      if (/uninstall\.exe|aimux/i.test(out)) return 'nsis';
    } catch { /* fall back to default below */ }
  }
  return 'nsis';
}

export function parseDesktopManifest(buf, currentVersion, { prefer = 'nsis' } = {}) {
  let data;
  try { data = JSON.parse(buf.toString('utf8')); } catch { throw new Error('更新清单不是合法 JSON'); }
  const version = String(data?.version || '').trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) throw new Error('更新清单缺少合法 version');
  const notes = Array.isArray(data?.notes) ? data.notes.filter((n) => typeof n === 'string' && n.trim()).slice(0, 12) : [];
  const nsisEntry = parseInstallerEntry(data?.nsis);
  const msiEntry = parseInstallerEntry(data?.msi);
  const nsis = nsisEntry ? { kind: 'nsis', ...nsisEntry } : null;
  const msi = msiEntry ? { kind: 'msi', ...msiEntry } : null;
  const selected = prefer === 'msi' ? (msi || nsis) : (nsis || msi);
  const hasUpdate = isNewer(version, currentVersion);
  return {
    configured: true,
    latest: version,
    hasUpdate,
    notes,
    installerKind: selected?.kind || null,
    installerUrl: selected?.url || null,
    installerSha256: selected?.sha256 || null,
    installerSize: selected?.size || null,
    downloadable: Boolean(hasUpdate && selected),
    nsisUrl: nsis?.url || null,
    nsisSha256: nsis?.sha256 || null,
    nsisSize: nsis?.size || null,
    msiUrl: msi?.url || null,
    msiSha256: msi?.sha256 || null,
    msiSize: msi?.size || null,
  };
}

export async function fetchDesktopRelease({ url, currentVersion, prefer = 'nsis', timeoutMs = 5000 } = {}) {
  if (!url) return { configured: false, hasUpdate: false, latest: null, notes: [], downloadable: false };
  try {
    const buf = await requestBuffer(url, { timeoutMs, maxBytes: MAX_MANIFEST_BYTES });
    return { ok: true, ...parseDesktopManifest(buf, currentVersion, { prefer }) };
  } catch (err) {
    return { ok: false, configured: true, hasUpdate: false, latest: null, notes: [], downloadable: false, error: String(err?.message || err) };
  }
}

/** Stream an NSIS (.exe) or MSI installer to `destDir`, verify SHA256, and atomically rename on success. */
export function downloadVerifiedInstaller({ url, sha256, version, kind, destDir, maxBytes = MAX_INSTALLER_BYTES, timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    const expected = String(sha256 || '').trim().toLowerCase();
    if (!allowedUrl(url, true)) { resolve({ ok: false, error: '安装包地址必须是 HTTPS' }); return; }
    if (!/^[a-f0-9]{64}$/.test(expected)) { resolve({ ok: false, error: '缺少合法的 SHA256 校验值，已拒绝下载' }); return; }
    if (!/^\d+\.\d+\.\d+[\w.+-]*$/.test(String(version || ''))) { resolve({ ok: false, error: '非法的版本号' }); return; }
    try { fs.mkdirSync(destDir, { recursive: true }); } catch (err) {
      resolve({ ok: false, error: `无法创建更新目录：${err?.message || err}` });
      return;
    }
    const isExe = kind === 'nsis' || kind === 'exe' || (!kind && /\.exe(?:$|[?#])/i.test(url));
    const suffix = isExe ? '_x64-setup.exe' : '_x64.msi';
    const finalFile = path.join(destDir, `aimux_${version}${suffix}`);
    const partFile = `${finalFile}.part`;
    const mod = url.startsWith('http:') ? http : https;
    const hash = crypto.createHash('sha256');
    let out = null;
    let total = 0;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { out?.destroy(); } catch { /* ignore */ }
      if (!result.ok) { try { fs.rmSync(partFile, { force: true }); } catch { /* ignore */ } }
      resolve(result);
    };
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        if (!allowedUrl(next, true)) { finish({ ok: false, error: '重定向地址不是 HTTPS' }); return; }
        // Follow a single redirect hop through the same verification pipeline.
        finish({ ok: false, redirect: next });
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        finish({ ok: false, error: `下载失败：HTTP ${res.statusCode || '错误'}` });
        return;
      }
      const declared = Number(res.headers['content-length'] || 0);
      if (declared > maxBytes) {
        res.resume();
        finish({ ok: false, error: '安装包超过 256MB 大小上限' });
        return;
      }
      out = fs.createWriteStream(partFile);
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy(new Error('安装包超过 256MB 大小上限'));
          return;
        }
        hash.update(chunk);
        out.write(chunk);
      });
      res.on('error', (err) => finish({ ok: false, error: String(err?.message || err) }));
      res.on('end', () => {
        out.end(() => {
          const actual = hash.digest('hex');
          if (actual !== expected) {
            finish({ ok: false, error: 'SHA256 校验失败，已删除下载文件' });
            return;
          }
          try {
            fs.renameSync(partFile, finalFile);
            finish({ ok: true, file: finalFile, size: total, sha256: actual });
          } catch (err) {
            finish({ ok: false, error: `保存安装包失败：${err?.message || err}` });
          }
        });
      });
    });
    req.on('error', (err) => finish({ ok: false, error: String(err?.message || err) }));
    req.on('timeout', () => req.destroy(new Error('下载超时')));
  });
}

/** Backward-compatible alias for the original MSI-only downloader. */
export function downloadVerifiedMsi(options = {}) {
  return downloadVerifiedInstaller({ kind: 'msi', ...options });
}
