/**
 * Build `desktop-manifest.json` for the aimux Windows desktop update channel.
 *
 * Usage:
 *   node scripts/build-desktop-manifest.mjs [--msi <file>] [--base-url <https-url>] [--msi-url <https-url>] [--out <file>]
 *
 * Resolution order for the public MSI URL:
 *   1. `--msi-url` (exact public URL of the installer)
 *   2. `--base-url` or `AIMUX_DESKTOP_RELEASE_BASE_URL` (directory/prefix URL)
 *   3. `GITHUB_REPOSITORY` in GitHub Actions -> `https://github.com/<owner>/<repo>/releases/latest/download`
 *
 * The emitted manifest is consumed by `src/client/lib/desktopUpdate.js`:
 * { version, notes, msi: { url, sha256, size } }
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

export function resolveMsiFile(bundleDir, version, explicitMsi) {
  if (explicitMsi) {
    const full = path.resolve(explicitMsi);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      throw new Error(`指定的 MSI 文件不存在：${full}`);
    }
    return full;
  }
  const msiDir = path.join(bundleDir, 'msi');
  if (!fs.existsSync(msiDir)) {
    throw new Error(`未找到 MSI 输出目录：${msiDir}。请先运行 npm run build:desktop（或 build-desktop.cmd）。`);
  }
  const files = fs.readdirSync(msiDir).filter((name) => name.toLowerCase().endsWith('.msi'));
  if (!files.length) {
    throw new Error(`目录中没有 .msi 安装包：${msiDir}。请先运行 npm run build:desktop。`);
  }
  const exact = files.find((name) => name.includes(`_${version}_`)) || files.find((name) => name.includes(version));
  const chosen = exact || (files.length === 1 ? files[0] : null);
  if (!chosen) {
    throw new Error(`MSI 目录中存在多个安装包且无法匹配版本 ${version}，请用 --msi 显式指定：${files.join(', ')}`);
  }
  return path.join(msiDir, chosen);
}

export function resolvePublicMsiUrl({ filename, version, msiUrl, baseUrl, env = process.env }) {
  if (msiUrl) {
    const url = new URL(msiUrl);
    if (url.protocol !== 'https:') throw new Error('公网 MSI 下载地址必须是 HTTPS');
    return url.toString();
  }
  let base = String(baseUrl || env.AIMUX_DESKTOP_RELEASE_BASE_URL || '').trim();
  if (!base && env.GITHUB_REPOSITORY) {
    base = `https://github.com/${env.GITHUB_REPOSITORY}/releases/latest/download`;
  }
  if (!base) {
    throw new Error('缺少公网下载地址：请传 --base-url / --msi-url，或设置 AIMUX_DESKTOP_RELEASE_BASE_URL / GITHUB_REPOSITORY');
  }
  if (!/^https:\/\//i.test(base)) {
    throw new Error(`公网下载地址必须是 HTTPS：${base}`);
  }
  const encodedName = encodeURIComponent(filename);
  return `${base.replace(/\/+$/, '')}/${encodedName}`;
}

export function buildDesktopManifest({
  version,
  changelog = '',
  msiPath,
  msiUrl,
  baseUrl,
  env = process.env,
}) {
  const bytes = fs.readFileSync(msiPath);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const filename = path.basename(msiPath);
  return {
    version,
    notes: extractReleaseNotes(changelog, version),
    msi: {
      url: resolvePublicMsiUrl({ filename, version, msiUrl, baseUrl, env }),
      sha256,
      size: bytes.length,
    },
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--msi') opts.msi = argv[++i];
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
  const msiPath = resolveMsiFile(bundleDir, version, opts.msi);
  const changelogPath = path.join(ROOT, 'CHANGELOG.md');
  const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const manifest = buildDesktopManifest({ version, changelog, msiPath, baseUrl: opts.baseUrl, msiUrl: opts.msiUrl, env });
  const outPath = path.resolve(opts.out || path.join(bundleDir, 'desktop-manifest.json'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  process.stdout.write(`[ok] 桌面更新清单已生成：${outPath}\n`);
  process.stdout.write(`     版本 v${manifest.version} · ${manifest.msi.url}\n`);
  process.stdout.write(`     SHA256 ${manifest.msi.sha256} (${manifest.msi.size} bytes)\n`);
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
