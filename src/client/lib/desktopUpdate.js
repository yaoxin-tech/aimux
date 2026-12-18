/**
 * Desktop MSI update channel: optional HTTPS manifest → SHA256-verified
 * installer download. Never auto-executes anything; when unconfigured it
 * reports a neutral fallback instead of inventing a release server.
 *
 * Manifest shape:
 * {
 *   "version": "0.7.0",
 *   "notes": ["..."],
 *   "msi": { "url": "https://…/aimux_0.7.0_x64_en-US.msi", "sha256": "<64 hex>", "size": 6050000 }
 * }
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import crypto from 'node:crypto';
import { isNewer } from './semver.js';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_MSI_BYTES = 256 * 1024 * 1024;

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

export function parseDesktopManifest(buf, currentVersion) {
  let data;
  try { data = JSON.parse(buf.toString('utf8')); } catch { throw new Error('更新清单不是合法 JSON'); }
  const version = String(data?.version || '').trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) throw new Error('更新清单缺少合法 version');
  const notes = Array.isArray(data?.notes) ? data.notes.filter((n) => typeof n === 'string' && n.trim()).slice(0, 12) : [];
  const msiUrl = String(data?.msi?.url || '').trim();
  const sha256 = String(data?.msi?.sha256 || '').trim().toLowerCase();
  if (msiUrl && !allowedUrl(msiUrl, true)) throw new Error('安装包地址必须是 HTTPS');
  if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('安装包 sha256 格式非法');
  const size = Number(data?.msi?.size) || null;
  const hasUpdate = isNewer(version, currentVersion);
  return {
    configured: true,
    latest: version,
    hasUpdate,
    notes,
    msiUrl: msiUrl || null,
    msiSha256: sha256 || null,
    msiSize: size,
    downloadable: Boolean(hasUpdate && msiUrl && sha256),
  };
}

export async function fetchDesktopRelease({ url, currentVersion, timeoutMs = 5000 } = {}) {
  if (!url) return { configured: false, hasUpdate: false, latest: null, notes: [], downloadable: false };
  try {
    const buf = await requestBuffer(url, { timeoutMs, maxBytes: MAX_MANIFEST_BYTES });
    return { ok: true, ...parseDesktopManifest(buf, currentVersion) };
  } catch (err) {
    return { ok: false, configured: true, hasUpdate: false, latest: null, notes: [], downloadable: false, error: String(err?.message || err) };
  }
}

/** Stream an MSI to `destDir`, verify SHA256, and atomically rename on success. */
export function downloadVerifiedMsi({ url, sha256, version, destDir, maxBytes = MAX_MSI_BYTES, timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    const expected = String(sha256 || '').trim().toLowerCase();
    if (!allowedUrl(url, true)) { resolve({ ok: false, error: '安装包地址必须是 HTTPS' }); return; }
    if (!/^[a-f0-9]{64}$/.test(expected)) { resolve({ ok: false, error: '缺少合法的 SHA256 校验值，已拒绝下载' }); return; }
    if (!/^\d+\.\d+\.\d+[\w.+-]*$/.test(String(version || ''))) { resolve({ ok: false, error: '非法的版本号' }); return; }
    try { fs.mkdirSync(destDir, { recursive: true }); } catch (err) {
      resolve({ ok: false, error: `无法创建更新目录：${err?.message || err}` });
      return;
    }
    const finalFile = path.join(destDir, `aimux_${version}_x64.msi`);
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
