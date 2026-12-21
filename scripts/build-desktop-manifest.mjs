/**
 * Build `desktop-manifest.json` for the aimux Windows desktop update channel.
 *
 * Usage:
 *   node scripts/build-desktop-manifest.mjs [--nsis <file>] [--msi <file>] [--base-url <https-url>] [--nsis-url <https-url>] [--msi-url <https-url>] [--out <file>]
 *
 * Resolution order for each public installer URL:
 *   1. `--nsis-url` / `--msi-url` (exact public URL of the installer)
 *   2. `--base-url` or `AIMUX_DESKTOP_RELEASE_BASE_URL` (directory/prefix URL)
 *   3. `GITHUB_REPOSITORY` in GitHub Actions -> `https://github.com/<owner>/<repo>/releases/latest/download`
 *
 * The emitted manifest is consumed by `src/client/lib/desktopUpdate.js`:
 * { version, notes, nsis?: { url, sha256, size }, msi?: { url, sha256, size } }
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_BUNDLE_DIR = path.join(ROOT, 'src-tauri', 'target', 'release', 'bundle');

export function extractReleaseNotes(changelog, version, limit = 6) {
  const lines = String(changelog || '').split(/\r?\n/);
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const versionHeading = new RegExp(`^##\\s+\\[?v?${escaped}(?:\\]|\\s|$)`);
  let start = lines.findIndex((line) => versionHeading.test(line.trim()));
  if (start < 0) start = lines.findIndex((line) => /^##\s+\[未发布\]/.test(line.trim()));
  if (start < 0) return [];

  let category = '';
  const notes = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s+/.test(line)) break;
    const cat = line.match(/^###\s+(.+)/);
    if (cat) {
      category = cat[1].trim();
      continue;
    }
    const item = line.match(/^-\s+(.*)/);
    if (!item) continue;
    const bold = item[1].match(/^\*\*(.+?)\*\*/);
    const title = (bold ? bold[1] : item[1].replace(/[*`]/g, '')).trim();
    if (!title) continue;
    const label = /^(新增|优化|修复)/.test(category) ? `${category.slice(0, 2)} · ` : '';
    notes.push(`${label}${title}`.slice(0, 90));
    if (notes.length >= limit) break;
  }
  return notes;
}

function pickVersionedInstaller(dir, ext, version, label, explicit, required) {
  if (explicit) {
    const full = path.resolve(explicit);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      throw new Error(`指定的 ${label} 文件不存在：${full}`);
    }
    return full;
  }
  if (!fs.existsSync(dir)) {
    if (required) throw new Error(`未找到 ${label} 输出目录：${dir}。请先运行 npm run build:desktop（或 build-desktop.cmd）。`);
    return null;
  }
  const files = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith(ext));
  if (!files.length) {
    if (required) throw new Error(`目录中没有 ${ext} 安装包：${dir}。请先运行 npm run build:desktop。`);
    return null;
  }
  const exact = files.find((name) => name.includes(`_${version}_`)) || files.find((name) => name.includes(version));
  if (!exact) {
    // Never silently label a leftover installer from another version (e.g. a
    // stale 0.6.0 MSI after downgrading package.json to 0.1.0) as `version`.
    const stale = files.filter((name) => {
      const m = name.match(/_(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)[_.]/);
      return m && m[1] !== version;
    });
    if (stale.length === files.length) {
      throw new Error(
        `${label} 目录中的安装包版本与当前版本 v${version} 不一致（${files.join(', ')}），` +
        `请重新运行 npm run build:desktop 构建 v${version} 安装包。`,
      );
    }
  }
  const chosen = exact || (files.length === 1 ? files[0] : null);
  if (!chosen) {
    throw new Error(`${label} 目录中存在多个安装包且无法匹配版本 ${version}，请用 --${label.toLowerCase()} 显式指定：${files.join(', ')}`);
  }
  return path.join(dir, chosen);
}

export function resolveMsiFile(bundleDir, version, explicitMsi, { required = true } = {}) {
  return pickVersionedInstaller(path.join(bundleDir, 'msi'), '.msi', version, 'MSI', explicitMsi, required);
}

export function resolveNsisFile(bundleDir, version, explicitNsis, { required = false } = {}) {
  return pickVersionedInstaller(path.join(bundleDir, 'nsis'), '.exe', version, 'NSIS', explicitNsis, required);
}

export function resolvePublicInstallerUrl({ filename, explicitUrl, baseUrl, env = process.env }) {
  if (explicitUrl) {
    const url = new URL(explicitUrl);
    if (url.protocol !== 'https:') throw new Error('公网安装包下载地址必须是 HTTPS');
    return url.toString();
  }
  let base = String(baseUrl || env.AIMUX_DESKTOP_RELEASE_BASE_URL || '').trim();
  if (!base && env.GITHUB_REPOSITORY) {
    base = `https://github.com/${env.GITHUB_REPOSITORY}/releases/latest/download`;
  }
  if (!base) {
    throw new Error('缺少公网下载地址：请传 --base-url / --nsis-url / --msi-url，或设置 AIMUX_DESKTOP_RELEASE_BASE_URL / GITHUB_REPOSITORY');
  }
  if (!/^https:\/\//i.test(base)) {
    throw new Error(`公网下载地址必须是 HTTPS：${base}`);
  }
  const encodedName = encodeURIComponent(filename);
  return `${base.replace(/\/+$/, '')}/${encodedName}`;
}

export function resolvePublicMsiUrl({ filename, version, msiUrl, baseUrl, env = process.env }) {
  return resolvePublicInstallerUrl({ filename, explicitUrl: msiUrl, baseUrl, env });
}

function installerManifestEntry(filePath, explicitUrl, baseUrl, env) {
  const bytes = fs.readFileSync(filePath);
  return {
    url: resolvePublicInstallerUrl({ filename: path.basename(filePath), explicitUrl, baseUrl, env }),
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
  };
}

export function buildDesktopManifest({
  version,
  changelog = '',
  nsisPath,
  nsisUrl,
  msiPath,
  msiUrl,
  baseUrl,
  env = process.env,
}) {
  if (!nsisPath && !msiPath) {
    throw new Error('未找到任何桌面安装包（NSIS .exe 或 MSI .msi），请先运行 npm run build:desktop。');
  }
  return {
    version,
    notes: extractReleaseNotes(changelog, version),
    ...(nsisPath ? { nsis: installerManifestEntry(nsisPath, nsisUrl, baseUrl, env) } : {}),
    ...(msiPath ? { msi: installerManifestEntry(msiPath, msiUrl, baseUrl, env) } : {}),
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--nsis') opts.nsis = argv[++i];
    else if (arg === '--nsis-url') opts.nsisUrl = argv[++i];
    else if (arg === '--msi') opts.msi = argv[++i];
    else if (arg === '--msi-url') opts.msiUrl = argv[++i];
    else if (arg === '--base-url') opts.baseUrl = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--bundle-dir') opts.bundleDir = argv[++i];
    else throw new Error(`未知参数：${arg}`);
  }
  return opts;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version;
  const bundleDir = path.resolve(opts.bundleDir || DEFAULT_BUNDLE_DIR);
  const nsisPath = resolveNsisFile(bundleDir, version, opts.nsis);
  const msiPath = resolveMsiFile(bundleDir, version, opts.msi, { required: !nsisPath });
  const changelogPath = path.join(ROOT, 'CHANGELOG.md');
  const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const manifest = buildDesktopManifest({
    version, changelog, nsisPath, nsisUrl: opts.nsisUrl, msiPath, msiUrl: opts.msiUrl, baseUrl: opts.baseUrl, env,
  });
  const outPath = path.resolve(opts.out || path.join(bundleDir, 'desktop-manifest.json'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  process.stdout.write(`[ok] 桌面更新清单已生成：${outPath}\n`);
  process.stdout.write(`     版本 v${manifest.version}\n`);
  for (const key of ['nsis', 'msi']) {
    if (manifest[key]) {
      process.stdout.write(`     ${key.toUpperCase()} ${manifest[key].url}\n`);
      process.stdout.write(`     SHA256 ${manifest[key].sha256} (${manifest[key].size} bytes)\n`);
    }
  }
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`[失败] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
