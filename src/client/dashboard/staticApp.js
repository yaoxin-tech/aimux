import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_DIST_DIR = fileURLToPath(new URL('../../../ui/dist/', import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Map a URL pathname to a file strictly inside distDir.
 * Returns null for malformed escapes, NUL bytes, dotfiles, or path traversal.
 */
export function resolveStaticPath(distDir, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '.' || seg === '..' || seg.startsWith('.'))) return null;
  const rel = segments.length === 0 || (segments.length === 1 && segments[0] === 'index.html')
    ? 'index.html'
    : segments.join(path.sep);
  const root = path.resolve(distDir);
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep)) return null;
  return file;
}

/**
 * Serve the built Vue SPA (ui/dist) at `/` and `/assets/*`.
 * Returns true when the request was handled, false to let the caller 404.
 */
export function serveStaticApp(req, res, { distDir = DEFAULT_DIST_DIR } = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  const file = resolveStaticPath(distDir, pathname);
  if (!file) return false;

  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    if (file === path.resolve(distDir, 'index.html')) {
      res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end('<!doctype html><meta charset="utf-8"><title>aimux 前端未构建</title><body style="font-family:system-ui;max-width:640px;margin:48px auto;padding:0 16px;line-height:1.7"><h1>aimux 管理端尚未构建</h1><p>请先在仓库根目录执行 <code>npm run build</code> 生成 <code>ui/dist</code>，再重新启动管理端。插件 CLI 与已安装宿主 hook 不受影响。</p></body>');
      return true;
    }
    return false;
  }
  if (!stat.isFile()) return false;

  const ext = path.extname(file).toLowerCase();
  const isIndex = file === path.resolve(distDir, 'index.html');
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  res.end(fs.readFileSync(file));
  return true;
}
