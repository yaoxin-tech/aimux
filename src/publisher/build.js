/**
 * 发布侧（生产者）：把插件目录打包成可静态托管的仓库目录 ——
 * plugins/<id>-<version>.zip + index.json（含 sha256 / minClient / channels）。
 * 产物直接被消费侧 repo add → refresh → install 链路读取：zip 用 STORED
 * （shared/zip.js 可读回），index.json 过与消费侧同一个 validateIndex
 * （shared/indexSchema.js）。
 *
 * 与消费侧相反方向但共用约定：这里只负责"产出正确的静态目录"，上传到哪
 * （GitHub Pages / 内网 nginx / 任意静态托管）由用户决定——见 docs/publishing.md。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { zipDir } from '../shared/zip.js';
import { validateManifest } from '../shared/manifest.js';
import { validateIndex } from '../shared/indexSchema.js';

/** 插件目录：dir 自身带 plugin.json → 单插件；否则取带 plugin.json 的直接子目录。 */
function findPluginDirs(dir) {
  if (fs.existsSync(path.join(dir, 'plugin.json'))) return [dir];
  const found = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const pdir = path.join(dir, e.name);
    if (fs.existsSync(path.join(pdir, 'plugin.json'))) found.push(pdir);
  }
  return found.sort();
}

/** engines.aimux → minClient：取首个 >= 下界（如 ">=0.6.0" → "0.6.0"）；没有下界则不带。 */
function minClientOf(manifest) {
  const range = String(manifest?.engines?.aimux || '');
  const m = range.match(/>=\s*(\d+\.\d+(?:\.\d+)?)/);
  return m ? m[1] : null;
}

/**
 * 扫描插件目录（不写盘）：找出源目录里的插件并逐个过 manifest 校验。
 * 供 buildRepo 在压缩打包前汇总每个插件的版本、minClient 与校验问题。
 * @returns {{ok:boolean, error?:string, plugins:Array<{dir,id,version,problems,manifest}>}}
 */
export function scanPlugins(srcDir) {
  const src = path.resolve(String(srcDir || ''));
  if (!srcDir || !fs.existsSync(src)) return { ok: false, error: `目录不存在：${src}`, plugins: [] };
  const dirs = findPluginDirs(src);
  if (!dirs.length) {
    return { ok: false, error: `没有找到插件——${src} 自身或其直接子目录需要有 plugin.json`, plugins: [] };
  }
  const plugins = dirs.map((pdir) => {
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(pdir, 'plugin.json'), 'utf8')); }
    catch (err) {
      return { dir: pdir, id: path.basename(pdir), version: null, problems: [`plugin.json 解析失败：${err.message}`], manifest: null };
    }
    return {
      dir: pdir,
      id: manifest?.id || path.basename(pdir),
      version: manifest?.version ? String(manifest.version) : null,
      minClient: manifest ? minClientOf(manifest) : null,
      problems: validateManifest(manifest, pdir),
      manifest,
    };
  });
  return { ok: true, plugins };
}

/**
 * 构建仓库目录。
 * @param {object} opts
 * @param {string} opts.srcDir   插件目录（或含多个插件子目录的父目录）
 * @param {string} [opts.outDir] 输出目录（默认 <srcDir>/repo-dist）
 * @param {string} [opts.name]   仓库显示名（合并模式下不给则沿用既有）
 * @param {string} [opts.channel] 渠道构建（如 beta）：写进已有条目的 channels.<channel>，
 *                                不动基础版本；要求该插件已有基础版本（先不带 --channel 构建一次）
 * @param {string} [opts.minClient] 客户端版本要求（如 "0.7.0"）：打包前写回每个插件的
 *                                plugin.json（engines.aimux = ">=X"，在压缩进 zip 之前），
 *                                再按同一来源推导进 index——清单仍是唯一事实源
 * @param {string[]} [opts.notes] 版本更新信息（逐条）：写进本次构建涉及的 index 条目
 *                               （渠道构建写 channels.<channel>.notes）；不给则该条目不携带
 * @returns {{ok:boolean, error?:string, built:Array, problems:Array, pruned:Array,
 *            stamped:Array, indexPath?:string, outDir:string, count?:number}}
 */
export function buildRepo({ srcDir, outDir = '', name = '', channel = '', minClient = '', notes = [] } = {}) {
  const src = path.resolve(String(srcDir || ''));
  const empty = { ok: false, built: [], problems: [], pruned: [], stamped: [], outDir: path.resolve(outDir || path.join(src, 'repo-dist')) };
  if (!srcDir || !fs.existsSync(src)) return { ...empty, error: `目录不存在：${src}` };
  if (minClient && !/^\d+\.\d+(\.\d+)?$/.test(minClient)) {
    return { ...empty, error: `客户端版本要求需为 semver（如 0.7.0）：${minClient}` };
  }
  const notesArr = (Array.isArray(notes) ? notes : []).map((n) => String(n).trim()).filter(Boolean).slice(0, 20);
  const out = empty.outDir;
  const scan = scanPlugins(src);
  if (!scan.ok) return { ...empty, error: scan.error };
  if (channel && !/^[a-z0-9][a-z0-9-]*$/.test(channel)) {
    return { ...empty, error: `渠道名需 kebab-case：${channel}` };
  }

  // 合并模式：读既有 index（没有则从空白起步）
  const indexPath = path.join(out, 'index.json');
  let index = { name: name || 'aimux 插件仓库', plugins: [] };
  try {
    const prev = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (prev && Array.isArray(prev.plugins)) index = { ...prev, ...(name ? { name } : {}) };
  } catch { /* 首次构建 */ }

  const built = [];
  const problems = [];
  const stamped = [];
  const zipOutDir = path.join(out, 'plugins');
  fs.mkdirSync(zipOutDir, { recursive: true });

  for (const p of scan.plugins) {
    if (p.problems.length) { problems.push(`${p.id}: ${p.problems.join('；')}`); continue; }
    const pdir = p.dir;
    const manifest = p.manifest;

    // 客户端版本要求写回 plugin.json（engines.aimux）——必须在压缩进 zip 之前，
    // 否则包内清单与 index 声明分叉（install 时校验读的可是包里的 plugin.json）
    if (minClient) {
      const before = manifest?.engines?.aimux ? String(manifest.engines.aimux) : null;
      const next = `>=${minClient}`;
      if (before !== next) {
        const engines = { ...(manifest.engines || {}), aimux: next };
        manifest.engines = engines;
        fs.writeFileSync(path.join(pdir, 'plugin.json'), `${JSON.stringify({ ...manifest, engines }, null, 2)}\n`, 'utf8');
        stamped.push(before ? `${manifest.id}: engines.aimux ${before} → ${next}` : `${manifest.id}: engines.aimux 新增 ${next}`);
      }
    }
    const id = manifest.id;
    const version = String(manifest.version);
    // outDir 在源目录内时（默认 <src>/repo-dist）避免把输出打包进自己
    const buf = zipDir(pdir, { excludeDir: out });
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const file = `${id}-${version}.zip`;
    fs.writeFileSync(path.join(zipOutDir, file), buf);
    const url = `plugins/${file}`;
    const minReq = minClientOf(manifest);
    built.push({ id, version, file, sha256, minClient: minReq });

    const i = index.plugins.findIndex((p) => p.id === id);
    if (channel) {
      // 渠道构建：必须已有基础版本（beta 不外泄给 latest 用户）
      if (i === -1) {
        problems.push(`「${id}」还没有基础版本——渠道构建前请先不带 --channel 构建一次基础版本`);
        continue;
      }
      const channels = { ...(index.plugins[i].channels || {}) };
      channels[channel] = { version, url, sha256, ...(minReq ? { minClient: minReq } : {}), ...(notesArr.length ? { notes: notesArr } : {}) };
      index.plugins[i] = { ...index.plugins[i], channels };
    } else {
      const entry = {
        id,
        name: manifest.name || id,
        version,
        description: manifest.description || '',
        url,
        sha256,
        ...(manifest.author ? { author: manifest.author } : {}),
        ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
        ...(minReq ? { minClient: minReq } : {}),
        // 更新信息按构建提供：不填则不携带（避免旧说明挂在新版本上）
        ...(notesArr.length ? { notes: notesArr } : {}),
        // tags 从 plugin.json 透传（发现层筛选维度）
        ...(Array.isArray(manifest.tags) && manifest.tags.length ? { tags: manifest.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 8) } : {}),
        // featured 是市场策展标记：只保留既有值（维护者手改 index.json），不从清单生产
        ...(i !== -1 && index.plugins[i].featured === true ? { featured: true } : {}),
        // 基础版本重建不丢已有渠道
        ...(i !== -1 && index.plugins[i].channels ? { channels: index.plugins[i].channels } : {}),
      };
      if (i === -1) index.plugins.push(entry);
      else index.plugins[i] = entry;
    }
  }

  // 产物过消费侧同一校验——过不了就不写盘，免得发布一个客户端拒收的 index
  const idxProblems = validateIndex(index);
  if (idxProblems.length) {
    return { ...empty, built, problems: problems.concat([`index 校验未过：${idxProblems.join('；')}`]), stamped, error: 'index.json 校验未通过' };
  }
  fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

  // 清理本次构建 id 的过期 zip（index 已不再引用的 <id>-*.zip）
  const pruned = [];
  for (const b of built) {
    const referenced = new Set();
    const entry = index.plugins.find((p) => p.id === b.id);
    if (entry) {
      if (entry.url) referenced.add(path.basename(entry.url));
      for (const ch of Object.values(entry.channels || {})) if (ch.url) referenced.add(path.basename(ch.url));
    }
    for (const f of fs.readdirSync(zipOutDir)) {
      if (f.startsWith(`${b.id}-`) && f.endsWith('.zip') && !referenced.has(f)) {
        fs.rmSync(path.join(zipOutDir, f), { force: true });
        pruned.push(f);
      }
    }
  }

  return {
    ok: problems.length === 0,
    built, problems, pruned, stamped,
    indexPath, outDir: out,
    count: index.plugins.length,
  };
}
