/**
 * Public plugin repositories ("公用仓库"): user-added indexes of downloadable
 * aimux plugins. A repo is a URL — http(s) index.json, a git repo, or a local
 * directory — holding an index file:
 *
 *   { "name": "...", "plugins": [{ "id", "name", "version", "description",
 *     "url", "sha256", "author", "homepage" }] }
 *
 * Install flow: refresh index → download zip → sha256 check → the existing
 * importer (zip → $AIMUX_HOME/plugins → registry). Install records carry
 * origin {type:'repo', repo, sha256}, so updates are checkable and every hop
 * is auditable in the log.
 *
 * Trust posture: the official repo is seeded on first run (removable, and a
 * removed/cleared list is never re-seeded); any other repo is added explicitly
 * by the user; the zip is verified against the index sha256 when the index
 * provides one; downloads/installs/upgrades are logged.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { importZip, importPlugin } from './importer.js';
import { installPlugin, upgradePlugin } from './installer.js';
import { logEvent } from './log.js';
import { satisfies, isNewer } from './lib/semver.js';
import { validateIndex } from '../shared/indexSchema.js';
import { validateManifest } from '../shared/manifest.js';
import { gitSync, normalizeGh as normalizeRepoUrl } from '../shared/git.js';
import { CLIENT_VERSION } from './lib/selfUpdate.js';

const FETCH_TIMEOUT_MS = 20000;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_ZIP_BYTES = 64 * 1024 * 1024;

/**
 * 官方插件市场索引（静态 index.json，零运维——GitHub/GitLab Pages、对象存储
 * 均可）。发布前替换为实际地址；用户可用 updates.officialRepo 配置覆盖
 * （内网镜像走同一个配置项）。
 */
export const OFFICIAL_REPO_URL = 'https://aimux-dev.github.io/aimux-plugins/index.json';

/** 内置默认官方索引地址（尚未正式发布时返回 404，应作为中性市场提示而非运行错误）。 */
export function isDefaultOfficialUrl(url) {
  return String(url || '').trim() === OFFICIAL_REPO_URL;
}

function reposFile(home) { return path.join(home, 'repos.json'); }

function readRepos(home) {
  try {
    const d = JSON.parse(fs.readFileSync(reposFile(home), 'utf8'));
    if (Array.isArray(d.repos)) return d;
  } catch { /* fresh */ }
  return { repos: [] };
}

function writeRepos(home, data) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(reposFile(home), `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * 首跑种入官方源：只在 repos.json 缺失时写——用户「移除」或清空列表后文件
 * 仍在，官方源不会复活（可删不可无）。url 为空串/缺省回退内置官方地址。
 * 返回是否发生了种入。
 */
export function ensureDefaultRepos(home, url = '') {
  if (fs.existsSync(reposFile(home))) return false;
  const finalUrl = String(url || '').trim() || OFFICIAL_REPO_URL;
  writeRepos(home, { repos: [{ url: finalUrl, addedAt: new Date().toISOString(), official: true }] });
  logEvent(home, 'info', 'repo', `official repo seeded: ${finalUrl}`);
  return true;
}

function cacheDir(home, url) {
  return path.join(home, 'repos', crypto.createHash('sha1').update(url).digest('hex').slice(0, 12));
}

function readCacheMeta(home, url) {
  try { return JSON.parse(fs.readFileSync(path.join(cacheDir(home, url), 'meta.json'), 'utf8')); }
  catch { return null; }
}

function readCacheIndex(home, url) {
  try { return JSON.parse(fs.readFileSync(path.join(cacheDir(home, url), 'index.json'), 'utf8')); }
  catch { return null; }
}

/** Repos with their cache state merged in (name/count/last refresh/error). */
export function listRepos(home) {
  return readRepos(home).repos.map((r) => {
    const meta = readCacheMeta(home, r.url);
    const index = readCacheIndex(home, r.url);
    const unconfigured = Boolean(!index && r.official && isDefaultOfficialUrl(r.url) && meta?.notice === 'official-unavailable');
    return {
      ...r,
      name: meta?.name || index?.name || null,
      pluginCount: Array.isArray(index?.plugins) ? index.plugins.length : 0,
      fetchedAt: meta?.fetchedAt || null,
      error: unconfigured ? null : (meta?.error || null),
      unconfigured,
    };
  });
}

/** http(s) | git | local-dir — local dirs double as LAN/offline repos；git 判定与 shared/git.js 的 isGitish 保持一致。 */
function repoKind(url) {
  if (/^gh:[\w.-]+\/[\w.-]+$/i.test(url)) return 'git'; // 未 normalize 的裸 gh: 也认
  if (/^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+?\/?$/i.test(url)) return 'git'; // GitHub 仓库页地址
  if (/\.git$/i.test(url) || /^git@/.test(url)) return 'git';
  if (/^https?:\/\//i.test(url)) return 'http';
  try { if (fs.statSync(url).isDirectory()) return 'local'; } catch { /* fall through */ }
  return null;
}

export function addRepo(home, url) {
  url = normalizeRepoUrl(url);
  if (!url) return { ok: false, error: 'usage: aimux repo add <url>' };
  if (!repoKind(url)) return { ok: false, error: `无法识别的仓库地址（支持 http(s) index.json / git 仓库 / 本地目录）: ${url}` };
  const data = readRepos(home);
  if (data.repos.some((r) => r.url === url)) return { ok: true, unchanged: true, note: '仓库已存在' };
  data.repos.push({ url, addedAt: new Date().toISOString() });
  writeRepos(home, data);
  logEvent(home, 'info', 'repo', `repo added: ${url}`);
  return { ok: true };
}

/**
 * Replace the unconfigured default official placeholder with an intranet mirror
 * (or insert it as the official source when absent). Takes effect immediately
 * without requiring the user to delete repos.json.
 */
export function setOfficialRepo(home, url) {
  url = normalizeRepoUrl(url);
  if (!url || !repoKind(url)) {
    return { ok: false, error: `无法识别的镜像地址（支持 http(s) index.json / git 仓库 / 本地目录）: ${url || '(空)'}` };
  }
  const data = readRepos(home);
  const officials = data.repos.filter((r) => r.official);
  const placeholder = officials.find((r) => isDefaultOfficialUrl(r.url));
  const existing = data.repos.find((r) => r.url === url);
  if (existing) {
    existing.official = true;
    data.repos = data.repos.filter((r) => r === existing || !r.official);
  } else if (placeholder || officials.length) {
    const target = placeholder || officials[0];
    const previousUrl = target.url;
    target.url = url;
    target.official = true;
    target.addedAt = new Date().toISOString();
    data.repos = data.repos.filter((r) => r === target || !r.official);
    try { fs.rmSync(cacheDir(home, previousUrl), { recursive: true, force: true }); } catch { /* keep cache */ }
  } else {
    data.repos.unshift({ url, addedAt: new Date().toISOString(), official: true });
  }
  writeRepos(home, data);
  logEvent(home, 'info', 'repo', `official repo mirror set: ${url}`);
  return { ok: true, url };
}

export function removeRepo(home, url) {
  url = normalizeRepoUrl(url);
  const data = readRepos(home);
  const before = data.repos.length;
  data.repos = data.repos.filter((r) => r.url !== url);
  if (data.repos.length === before) return { ok: false, error: `未添加过该仓库: ${url}` };
  writeRepos(home, data);
  try { fs.rmSync(cacheDir(home, url), { recursive: true, force: true }); } catch { /* keep cache */ }
  logEvent(home, 'info', 'repo', `repo removed: ${url}`);
  return { ok: true, note: '已移除仓库；已安装的插件不受影响' };
}

async function fetchText(url, maxBytes) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ac.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`响应超过大小上限（${Math.round(maxBytes / 1048576)}MB）`);
    return buf.toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBuffer(url, maxBytes) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ac.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`包超过大小上限（${Math.round(maxBytes / 1048576)}MB）`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 免构建兜底（借鉴 skills.sh：插件就是仓库本身，生产者零搭建）——git 仓库没有
 * index.json 时，根目录有 plugin.json 则合成单条目索引。url='.' + dirMode 标记：
 * 下载时整目录导入代替 zip。完整性锚点从 sha256 换成 commit hash（记入条目与
 * 缓存 meta；更新信号仍是 plugin.json 版本号——作者发版要 bump version）。
 */
function synthesizeGitIndex(repoDir, url) {
  const manifestPath = path.join(repoDir, 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('git 仓库既没有 index.json，根目录也没有 plugin.json（直装要求至少其一）');
  }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch (err) { throw new Error(`plugin.json 解析失败：${err.message}`); }
  const problems = validateManifest(manifest, repoDir);
  if (problems.length) throw new Error(`plugin.json 校验未过：${problems.join('；')}`);
  const rev = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' });
  const commit = rev.status === 0 ? String(rev.stdout).trim() : null;
  const mm = String(manifest?.engines?.aimux || '').match(/>=\s*(\d+\.\d+(?:\.\d+)?)/);
  const entry = {
    id: manifest.id,
    name: manifest.name || manifest.id,
    version: String(manifest.version),
    description: manifest.description || '',
    url: '.',
    dirMode: true,
    ...(commit ? { commit } : {}),
    ...(mm ? { minClient: mm[1] } : {}),
    ...(Array.isArray(manifest.tags) && manifest.tags.length ? { tags: manifest.tags.filter((t) => typeof t === 'string').slice(0, 8) } : {}),
    ...(Array.isArray(manifest.notes) && manifest.notes.length ? { notes: manifest.notes.filter((n) => typeof n === 'string' && n.trim()).slice(0, 20) } : {}),
  };
  return JSON.stringify({ name: `${entry.name}（git 直装）`, plugins: [entry] });
}

/** Validate the index shape; returns problems (empty = valid). */
/** Pull the freshest index.json into the cache. Never throws — errors land in meta. */
export async function refreshRepo(home, url) {
  url = normalizeRepoUrl(url);
  const dir = cacheDir(home, url);
  const kind = repoKind(url);
  const done = (extra) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify({ url, fetchedAt: new Date().toISOString(), ...extra }, null, 2)}\n`);
  };
  try {
    let text = null;
    if (kind === 'local') {
      text = fs.readFileSync(path.join(url, 'index.json'), 'utf8');
    } else if (kind === 'git') {
      const repoDir = path.join(dir, 'repo');
      if (fs.existsSync(path.join(repoDir, '.git'))) gitSync(['pull', '--ff-only'], repoDir);
      else { fs.rmSync(repoDir, { recursive: true, force: true }); gitSync(['clone', '--depth', '1', url, repoDir], os.tmpdir()); }
      text = fs.existsSync(path.join(repoDir, 'index.json'))
        ? fs.readFileSync(path.join(repoDir, 'index.json'), 'utf8')
        : synthesizeGitIndex(repoDir, url);
    } else if (kind === 'http') {
      text = await fetchText(url, MAX_INDEX_BYTES);
    } else {
      throw new Error('无法识别的仓库地址');
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_INDEX_BYTES) throw new Error('index.json 超过大小上限（2MB）');
    const index = JSON.parse(text);
    const problems = validateIndex(index);
    if (problems.length) throw new Error(`索引校验未通过: ${problems.join('；')}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
    done({ name: index.name || null });
    logEvent(home, 'info', 'repo', `repo refreshed: ${url}`, { plugins: index.plugins.length });
    return { ok: true, name: index.name || null, count: index.plugins.length };
  } catch (err) {
    const msg = String(err?.message || err);
    const entry = readRepos(home).repos.find((r) => r.url === url);
    if (entry?.official && isDefaultOfficialUrl(url)) {
      try { done({ notice: 'official-unavailable', error: msg }); } catch { /* cache dir unwritable */ }
      logEvent(home, 'info', 'repo', `官方插件市场源暂未发布或不可达（${msg}）——不影响内置插件；可在 config.json 的 updates.officialRepo 配置镜像或添加本地仓库`);
      return { ok: false, unconfigured: true, error: msg };
    }
    try { done({ error: msg }); } catch { /* cache dir unwritable */ }
    logEvent(home, 'warn', 'repo', `repo refresh failed: ${url}: ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function refreshAllRepos(home) {
  const results = [];
  for (const r of readRepos(home).repos) {
    results.push({ url: r.url, ...(await refreshRepo(home, r.url)) });
  }
  return results;
}

/**
 * All plugins across cached indexes, tagged with their repo.
 * channel（默认 latest）：索引条目带 channels.<channel> 时，该渠道用户看到
 * 的是渠道版本（灰度通道）——version/url/sha256/minClient 以渠道条目为准，
 * 并带 channel/baseVersion 标记。
 */
export function listRepoPlugins(home, { channel = 'latest' } = {}) {
  const out = [];
  for (const r of readRepos(home).repos) {
    const index = readCacheIndex(home, r.url);
    const meta = readCacheMeta(home, r.url);
    for (const p of index?.plugins || []) {
      const { channels, ...base } = p;
      const ch = channel !== 'latest' && channels ? channels[channel] : null;
      out.push({
        ...base, ...(ch || {}),
        ...(ch ? { channel, baseVersion: p.version } : {}),
        repo: r.url, repoName: meta?.name || index?.name || null,
        official: Boolean(r.official), // 官方源条目——市场视图据此挂「官方」而非「社区」徽标
      });
    }
  }
  return out;
}

function findRepoEntry(home, id, repoUrl = null, { channel = 'latest' } = {}) {
  const matches = listRepoPlugins(home, { channel }).filter((p) => p.id === id && (!repoUrl || p.repo === repoUrl));
  if (!matches.length) return { entry: null };
  if (matches.length > 1 && !repoUrl) {
    return { entry: null, error: `多个仓库都有「${id}」（${matches.map((m) => m.repo).join('、')}），请用 --repo 指定` };
  }
  return { entry: matches[0] };
}

/** Resolve + fetch a plugin zip, verifying against the index sha256. */
async function fetchPluginZip(home, entry) {
  const kind = repoKind(entry.repo);
  let buf;
  if (kind === 'http') {
    const url = new URL(entry.url, entry.repo).href;
    buf = await fetchBuffer(url, MAX_ZIP_BYTES);
  } else if (kind === 'git') {
    buf = fs.readFileSync(path.join(cacheDir(home, entry.repo), 'repo', entry.url));
  } else {
    buf = fs.readFileSync(path.join(entry.repo, entry.url));
  }
  if (entry.sha256) {
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual !== String(entry.sha256).toLowerCase()) {
      throw new Error(`sha256 校验失败（index 声明 ${String(entry.sha256).slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）——包可能被篡改，已拒绝`);
    }
  }
  return buf;
}

/**
 * Download a plugin zip from a repo, verify it, and import it into the local
 * registry ($AIMUX_HOME/plugins/). No host install — the import alone makes
 * it visible in the marketplace, where the normal install dialog (with plan
 * preview) takes over.
 */
export async function downloadRepoPlugin({ home, registry, id, repoUrl = null, channel = 'latest' }) {
  const { entry, error } = findRepoEntry(home, id, repoUrl, { channel });
  if (!entry) return { ok: false, error: error || `已添加的仓库里没有插件「${id}」（先刷新仓库）` };
  // minClient 契约：客户端版本够不上就不下载——装上去只会坏（effects/hook 对不上）。
  // minClient 是下界（最低版本），比较按 >= 走（裸版本号在 satisfies 里是精确匹配）
  if (entry.minClient && !satisfies(CLIENT_VERSION, `>=${entry.minClient}`)) {
    return { ok: false, error: `「${id}」v${entry.version} 需要 aimux≥${entry.minClient}（当前 v${CLIENT_VERSION}）——先升级客户端（aimux update）再获取` };
  }
  // dirMode（git 直装，免构建兜底）：整目录导入，完整性锚点是 commit 而非 sha256
  if (entry.dirMode) {
    if (repoKind(entry.repo) !== 'git') return { ok: false, error: 'dirMode 条目仅支持 git 仓库' };
    const srcDir = path.join(cacheDir(home, entry.repo), 'repo');
    const imp0 = importPlugin({ src: srcDir, home, registry });
    if (!imp0.ok || imp0.id !== id) {
      return { ok: false, error: `导入失败: ${imp0.error || '包内无此插件'}` };
    }
    logEvent(home, 'info', 'repo', `downloaded ${id}@${entry.version} from ${entry.repo}（git 直装）`, { commit: entry.commit || null });
    return { ok: true, id, entry };
  }
  let buf;
  try {
    buf = await fetchPluginZip(home, entry);
  } catch (err) {
    logEvent(home, 'error', 'repo', `download failed: ${id} from ${entry.repo}: ${err?.message || err}`);
    return { ok: false, error: `下载失败: ${err?.message || err}` };
  }
  const imp = importZip({ buf, home, registry });
  if (!imp.ok || !imp.imported.some((x) => x.id === id)) {
    return { ok: false, error: `导入失败: ${imp.failed?.[0]?.error || imp.error || '包内无此插件'}` };
  }
  logEvent(home, 'info', 'repo', `downloaded ${id}@${entry.version} from ${entry.repo}`, { sha256: entry.sha256 || null });
  return { ok: true, id, entry };
}

/**
 * Download a plugin from a repo and install it to a host in one step.
 */
export async function installRepoPlugin({ home, registry, db, id, repoUrl = null, ...installOpts }) {
  const dl = await downloadRepoPlugin({ home, registry, id, repoUrl, channel: installOpts.channel || 'latest' });
  if (!dl.ok) return dl;
  return installPlugin(registry, db, id, {
    ...installOpts,
    origin: { type: 'repo', repo: dl.entry.repo, sha256: dl.entry.sha256 || null, ...(dl.entry.commit ? { commit: dl.entry.commit } : {}) },
  });
}

/** Repo plugins whose cached index version differs from the local copy. */
export function checkRepoUpdates(home, registry, { channel = 'latest' } = {}) {
  const updates = [];
  for (const p of listRepoPlugins(home, { channel })) {
    const local = registry.get(p.id);
    // 内置插件与客户端版本锁定：仓库中同名的镜像版本（<= 客户端版本）不是更新，
    // 避免误报「可更新」并下载到 $AIMUX_HOME/plugins 遮蔽内置插件；仅严格更新的
    // 热修复版本（> 客户端版本）才提示用户主动更新。
    if (local?.source === 'builtin' && !isNewer(p.version, CLIENT_VERSION)) continue;
    if (local && local.manifest.version && p.version && local.manifest.version !== p.version) {
      // minClient 不满足的新版本：可见但标记 blocked——提示先升级客户端，而不是装上去坏
      // （minClient 是下界：按 >= 比较）
      const blocked = Boolean(p.minClient) && !satisfies(CLIENT_VERSION, `>=${p.minClient}`);
      updates.push({
        id: p.id, from: local.manifest.version, to: p.version, repo: p.repo, repoName: p.repoName,
        minClient: p.minClient || null, blocked,
        notes: Array.isArray(p.notes) ? p.notes : null,
      });
    }
  }
  return updates;
}

/** Re-download the latest version from the origin repo, then replay effects. */
export async function updateRepoPlugin({ home, registry, db, id, ...opts }) {
  const rec = db.get(id)[0];
  const dl = await downloadRepoPlugin({ home, registry, id, repoUrl: rec?.originDetail?.repo || null, channel: opts.channel || 'latest' });
  if (!dl.ok) return dl;
  const up = await upgradePlugin(registry, db, id, { home, ...opts });
  // 发布者在 index 条目里写的「版本更新信息」随升级结果一起回到用户眼前
  const relNotes = Array.isArray(dl.entry.notes) ? dl.entry.notes : [];
  return up.ok && relNotes.length
    ? { ...up, notes: [...relNotes.map((n) => `更新说明：${n}`), ...(up.notes || [])] }
    : up;
}
