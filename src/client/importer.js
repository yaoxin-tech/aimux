/**
 * Local plugin import: validate a plugin directory, copy it into
 * $AIMUX_HOME/plugins/ (the managed location), and refresh the registry.
 * Re-importing the same id overwrites — that is the upgrade path.
 * Also the reverse: removing an imported (user-source) plugin.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateManifest } from '../shared/manifest.js';
import { extractZip } from '../shared/zip.js';

const SKIP_DIRS = new Set(['.git', '.svn', '.hg']);

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

export function userPluginsDir(home) { return path.join(home, 'plugins'); }

/* ---------- 版本归档（回滚来源） ----------
 * 覆盖导入/仓库更新替换插件目录前，把当前版本整目录快照到
 * $AIMUX_HOME/plugins-archive/<id>/<version>/，每插件保留最近 3 个。
 * 归档失败不阻断导入（只是少一次回滚机会）。 */

export function archivesDir(home, id) { return path.join(home, 'plugins-archive', id); }

const ARCHIVE_KEEP = 3;

/** 归档版本清单（新的在前）。 */
export function listArchives(home, id) {
  try {
    return fs.readdirSync(archivesDir(home, id), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => {
        const dir = path.join(archivesDir(home, id), e.name);
        let ts = 0;
        try { ts = fs.statSync(dir).mtimeMs; } catch { /* keep 0 */ }
        return { version: e.name, dir, ts };
      })
      .sort((a, b) => b.ts - a.ts);
  } catch { return []; }
}

/** 把 destDir 当前内容按它 plugin.json 里的版本号归档（保留最近 N 个）。 */
function archiveCurrent(home, id, destDir) {
  try {
    const mf = JSON.parse(fs.readFileSync(path.join(destDir, 'plugin.json'), 'utf8'));
    const ver = String(mf?.version || 'unknown').replace(/[^\w.-]+/g, '_') || 'unknown';
    const base = archivesDir(home, id);
    fs.mkdirSync(base, { recursive: true });
    const target = path.join(base, ver);
    fs.rmSync(target, { recursive: true, force: true });
    copyDir(destDir, target);
    // 修剪：只留最近 N 个（归档时间 = 目录 mtime）
    const rest = listArchives(home, id).slice(ARCHIVE_KEEP);
    for (const a of rest) fs.rmSync(a.dir, { recursive: true, force: true });
    return ver;
  } catch { return null; }
}

/**
 * 把某个归档版本恢复到 $AIMUX_HOME/plugins/<id>（回滚也可逆——恢复前先把
 * 当前版本归档）。只动代码目录，不碰安装记录（效果重放由调用方负责）。
 */
export function restoreArchive(home, id, version) {
  const target = listArchives(home, id).find((a) => a.version === version);
  if (!target) return { ok: false, error: `归档里没有版本 ${version}` };
  const destDir = path.join(userPluginsDir(home), id);
  if (fs.existsSync(destDir)) archiveCurrent(home, id, destDir);
  fs.rmSync(destDir, { recursive: true, force: true });
  copyDir(target.dir, destDir);
  // 与导入一致：补 ESM 包标记（归档来自导入后的目录，正常本就带着）
  const pkgFile = path.join(destDir, 'package.json');
  if (!fs.existsSync(pkgFile)) fs.writeFileSync(pkgFile, `${JSON.stringify({ type: 'module' }, null, 2)}\n`);
  return { ok: true, version };
}

/** src: a plugin directory, or its plugin.json file. */
export function importPlugin({ src, home, registry }) {
  if (!src) return { ok: false, error: 'usage: aimux import <dir|plugin.json>' };
  let srcDir = path.resolve(String(src));
  if (!fs.existsSync(srcDir)) return { ok: false, error: `路径不存在: ${srcDir}` };
  if (fs.statSync(srcDir).isFile()) {
    if (path.basename(srcDir) !== 'plugin.json') return { ok: false, error: '请传插件目录或其 plugin.json 文件' };
    srcDir = path.dirname(srcDir);
  }
  const mfile = path.join(srcDir, 'plugin.json');
  if (!fs.existsSync(mfile)) return { ok: false, error: `目录中没有 plugin.json: ${srcDir}` };
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(mfile, 'utf8')); }
  catch (err) { return { ok: false, error: `plugin.json 不是合法 JSON: ${err.message}` }; }
  const problems = validateManifest(manifest, srcDir);
  if (problems.length) return { ok: false, error: `plugin.json 校验未通过: ${problems.join('；')}`, problems };
  const id = manifest.id;

  const existing = registry.get(id);
  if (existing && existing.source === 'builtin') {
    return { ok: false, error: `id「${id}」与内置插件冲突，请在 plugin.json 中改名` };
  }

  const destDir = path.join(userPluginsDir(home), id);
  const inPlace = path.resolve(srcDir) === path.resolve(destDir);
  // Copying a directory into its own descendant would recurse forever.
  const rel = path.relative(srcDir, destDir);
  if (!inPlace && rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return { ok: false, error: '目标目录位于源目录内部，无法导入' };
  }

  let overwritten = false;
  const notes = [];
  try {
    if (!inPlace) {
      if (fs.existsSync(destDir)) {
        const archived = archiveCurrent(home, id, destDir);
        fs.rmSync(destDir, { recursive: true, force: true });
        overwritten = true;
        if (archived) notes.push(`旧版本 v${archived} 已归档（可回滚：aimux rollback ${id}）`);
      }
      copyDir(srcDir, destDir);
      if (overwritten) notes.push(`同 id 插件已存在，已覆盖为本次导入的版本`);
      if (fs.existsSync(path.join(destDir, 'node_modules'))) notes.push('node_modules 已一并复制（插件可直接 import 其依赖）');
    }
    // Entries are ESM, but $AIMUX_HOME has no package.json — without one the
    // .js entry resolves as CommonJS and `export default` throws on load.
    const pkgFile = path.join(destDir, 'package.json');
    if (!fs.existsSync(pkgFile)) {
      fs.writeFileSync(pkgFile, `${JSON.stringify({ type: 'module' }, null, 2)}\n`);
      notes.push('已补写 package.json（type: module），保证入口按 ESM 加载');
    }
  } catch (err) {
    const why = err?.code === 'EPERM' ? '权限不足' : err?.code === 'ENOSPC' ? '磁盘空间不足' : err?.message || String(err);
    return { ok: false, error: `复制到 ${destDir} 失败: ${why}` };
  }

  registry.refresh();
  if (!registry.get(id)) return { ok: false, error: '复制完成但注册表未收录，请检查 plugin.json' };
  return { ok: true, id, dir: destDir, overwritten, notes };
}

const MAX_IMPORT_FILES = 500;
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

/**
 * Import one plugin dir — or, when src has no plugin.json of its own, every
 * direct child dir that has one (batch "import all local plugins" flow).
 * Returns { ok, imported: [{id, dir, overwritten, notes}], failed: [{path, error}] }.
 */
export function importMany({ src, home, registry }) {
  const imported = [];
  const failed = [];
  if (!src) return { ok: false, error: 'usage: aimux import <dir|plugin.json>', imported, failed };
  const root = path.resolve(String(src));
  if (!fs.existsSync(root)) return { ok: false, error: `路径不存在: ${root}`, imported, failed };

  const one = (dir) => {
    const r = importPlugin({ src: dir, home, registry });
    if (r.ok) imported.push(r);
    else failed.push({ path: dir === root ? String(src) : path.basename(dir), error: r.error });
  };

  if (fs.statSync(root).isFile()) {
    if (/\.zip$/i.test(String(src))) return importZip({ buf: fs.readFileSync(root), home, registry });
    one(root); // a plugin.json path
    return { ok: imported.length > 0, imported, failed };
  }
  if (fs.existsSync(path.join(root, 'plugin.json'))) {
    one(root);
    return { ok: imported.length > 0, imported, failed };
  }
  let children = [];
  try { children = fs.readdirSync(root, { withFileTypes: true }); } catch (err) {
    const why = (err?.code === 'EACCES' || err?.code === 'EPERM') ? '权限不足' : (err?.message || String(err));
    return { ok: false, error: `读取目录失败: ${why}`, imported, failed };
  }
  const dirs = children.filter((e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, 'plugin.json')));
  if (!dirs.length) {
    return { ok: false, error: '该目录没有 plugin.json，直接子目录中也没有可导入的插件', imported, failed };
  }
  for (const d of dirs) one(path.join(root, d.name));
  return { ok: imported.length > 0, imported, failed };
}

/**
 * Import from uploaded payloads {path, b64} — the dashboard's directory
 * picker can't reveal the absolute path, so the browser sends file contents.
 * They land in a temp staging dir, then go through the same import pipeline.
 */
export function importPluginFiles({ files, home, registry }) {
  if (!Array.isArray(files) || !files.length) return { ok: false, error: '没有收到文件' };
  if (files.length > MAX_IMPORT_FILES) return { ok: false, error: `文件数超过上限（${MAX_IMPORT_FILES}）` };
  let staging = null;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-import-'));
    let total = 0;
    for (const f of files) {
      const rel = String(f?.path || '');
      const segments = rel.split('/').filter(Boolean);
      if (!segments.length || segments.some((s) => s === '.' || s === '..' || s.includes('\\') || s.includes(':'))) {
        return { ok: false, error: `非法文件路径: ${rel}` };
      }
      const dest = path.resolve(staging, ...segments);
      if (!dest.startsWith(staging + path.sep)) return { ok: false, error: `非法文件路径: ${rel}` };
      const buf = Buffer.from(String(f?.b64 || ''), 'base64');
      total += buf.length;
      if (total > MAX_IMPORT_BYTES) return { ok: false, error: '文件总大小超过上限（32MB）' };
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
    }
    return importMany({ src: staging, home, registry });
  } catch (err) {
    const why = err?.code === 'ENOSPC' ? '磁盘空间不足'
      : (err?.code === 'EPERM' || err?.code === 'EACCES') ? '权限不足'
      : (err?.message || String(err));
    return { ok: false, error: `暂存文件失败: ${why}` };
  } finally {
    if (staging) try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* temp best-effort */ }
  }
}

/** Import from a .zip package (buffer): extract to staging, then importMany —
 * so a zip may hold one plugin at root, a wrapping dir, or several plugins. */
export function importZip({ buf, home, registry }) {
  let staging = null;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-zip-'));
    extractZip(buf, staging);
    return importMany({ src: staging, home, registry });
  } catch (err) {
    const why = err?.code === 'ENOSPC' ? '磁盘空间不足'
      : (err?.code === 'EPERM' || err?.code === 'EACCES') ? '权限不足'
      : (err?.message || String(err));
    return { ok: false, error: `ZIP 解压失败: ${why}`, imported: [], failed: [] };
  } finally {
    if (staging) try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* temp best-effort */ }
  }
}

/** Remove an imported plugin. Builtins and still-installed plugins refused. */
export function removeUserPlugin({ id, home, registry, db }) {
  if (!id) return { ok: false, error: 'usage: aimux remove-plugin <pluginId>' };
  const entry = registry.get(id);
  if (!entry) return { ok: false, error: `注册表中未找到插件: ${id}` };
  if (entry.source !== 'user') return { ok: false, error: `内置插件不可删除: ${id}` };
  const records = db.get(id);
  if (records.length) {
    return { ok: false, error: `仍安装到 ${records.length} 端（${records.map((r) => r.host).join('、')}），请先全部卸载` };
  }
  try { fs.rmSync(entry.dir, { recursive: true, force: true }); }
  catch (err) { return { ok: false, error: `删除失败: ${err?.message || err}` }; }
  registry.refresh();
  return { ok: true, id };
}
