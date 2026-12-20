#!/usr/bin/env node
/**
 * aimux Desktop Studio — 本机启动 / 本地打包 / 一键发布 统一操作页。
 *
 * 安全边界：
 * - 仅绑定 127.0.0.1（默认 4785，被占用时回退随机端口）；
 * - 启动时生成一次性随机 token，所有 /api/* 请求必须携带 `x-aimux-studio-token` 头，
 *   并校验 Host 为 loopback，防止跨站请求 / DNS rebinding 触发构建或 git push；
 * - 单任务互斥（避免 cargo 锁竞争与 git 并发写）；
 * - 「停止」只终止本工作台自己 spawn 的子进程树，绝不触碰用户其他进程；
 * - 不修改任何机器级 / 全局环境变量。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveRustToolchain, checkMsvcHost, collectInstallers } from '../desktop.mjs';
import { parseGithubRepo, desktopManifestUrlOf } from '../../src/client/lib/desktopUpdate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC_DIR = path.join(ROOT, 'scripts', 'studio', 'public');
const MAX_LOG_BYTES = 512 * 1024;
const DEFAULT_PORT = 4785;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function probeUrl(url, timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function runCapture(cmd, args, env = process.env, cwd = ROOT) {
  const res = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', windowsHide: true });
  return res.status === 0 ? String(res.stdout || '').trim() : '';
}

export async function fetchCloudBuildStatus(repo, { fetchFn = fetch, timeoutMs = 6000 } = {}) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo || ''))) {
    return { ok: false, state: 'unknown', message: '未识别 GitHub 仓库，请先保存 GitHub 远程' };
  }
  const actionsUrl = `https://github.com/${repo}/actions`;
  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/desktop-build.yml/runs?per_page=1`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'aimux-studio' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const run = Array.isArray(data.workflow_runs) ? data.workflow_runs[0] : null;
    if (!run) return { ok: true, state: 'none', actionsUrl, message: '尚未触发 desktop-build 云端构建' };
    const runUrl = run.html_url || actionsUrl;
    const tag = Array.isArray(run.head_branch) ? run.head_branch[0] : (run.head_branch || '');
    if (run.status !== 'completed') {
      return { ok: true, state: 'running', runId: run.id, runUrl, tag, message: `GitHub Actions 正在构建 ${tag || ''}…`.trim() };
    }
    if (run.conclusion === 'success') {
      return { ok: true, state: 'success', runId: run.id, runUrl, tag, message: `${tag || '桌面端'} 云端构建成功，已发布到 GitHub Releases` };
    }
    return { ok: true, state: 'failed', runId: run.id, runUrl, tag, conclusion: run.conclusion, message: `云端构建未成功（${run.conclusion || run.status}），请查看 Actions 日志` };
  } catch (err) {
    return { ok: false, state: 'unknown', actionsUrl, message: `暂时无法连接 GitHub API 查询构建状态（${err instanceof Error ? err.message : String(err)}），请打开 Actions 页面查看` };
  }
}

/**
 * 仅在内存中解析本机 GitHub 凭据（环境变量优先，其次 git credential fill）。
 * 绝不打印、写盘或随 API 返回给前端。
 */
export function resolveGithubToken({ env = process.env, spawnFn = spawnSync } = {}) {
  const fromEnv = String(env.GITHUB_TOKEN || env.GH_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const res = spawnFn('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      env: { ...env, GIT_TERMINAL_PROMPT: '0' },
    });
    if (res.status !== 0 || !res.stdout) return '';
    const match = String(res.stdout).match(/^password=(.+)$/m);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

/**
 * 从完整 Actions job 日志中提取失败上下文（去掉每行 ISO 时间戳前缀，限制输出长度）。
 */
export function summarizeCloudLogs(rawLog, { maxChars = 14000 } = {}) {
  const lines = String(rawLog || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, ''));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.join('\n').length <= maxChars && lines.length <= 180) {
    return { text: lines.join('\n'), truncated: false };
  }
  const errorPattern = /not ok \d+|ERR_ASSERTION|AssertionError|##\[error\]|error\[E\d+\]|^error:|^FAIL\b|panicked at|^fatal:/i;
  const ranges = [];
  lines.forEach((line, idx) => {
    if (!errorPattern.test(line)) return;
    const start = Math.max(0, idx - 4);
    const end = Math.min(lines.length, idx + 10);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  });
  const tailStart = Math.max(0, lines.length - 25);
  if (ranges.length && ranges[ranges.length - 1].end >= tailStart) ranges.pop();
  const chunks = ranges.map((r) => lines.slice(r.start, r.end).join('\n'));
  let text = chunks.join('\n…（省略中间日志）…\n');
  const tail = lines.slice(tailStart).join('\n');
  if (text.length + tail.length + 40 > maxChars) {
    const headBudget = Math.max(2000, Math.floor(maxChars * 0.72));
    text = `${text.slice(0, headBudget)}\n…（错误摘要过长，已截断）…\n\n${tail}`;
    return { text, truncated: true };
  }
  text = text ? `${text}\n…（省略中间日志）…\n${tail}` : tail;
  return { text, truncated: true };
}

/**
 * 提取构建日志尾部（保留开头环境信息与最新打包输出，去掉每行 ISO 时间戳前缀）。
 */
export function formatCloudLogTail(rawLog, { maxChars = 20000 } = {}) {
  const lines = String(rawLog || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, ''));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const full = lines.join('\n');
  if (full.length <= maxChars) return { text: full, truncated: false };
  const head = lines.slice(0, 15).join('\n');
  const tailBudget = Math.max(500, maxChars - head.length - 120);
  const tail = full.slice(-tailBudget);
  const firstNewline = tail.indexOf('\n');
  const cleanTail = firstNewline >= 0 ? tail.slice(firstNewline + 1) : tail;
  return {
    text: `${head}\n…（省略中间日志，点击「完整日志」查看全部）…\n${cleanTail}`,
    truncated: true,
  };
}

/**
 * 查询最近一次云端构建的 job 步骤与日志，供工作台直接展示：
 * - running：返回实时步骤进度；若 GitHub 已生成缓冲日志则一并返回尾部；
 * - success：返回打包日志尾部（可通过 mode=full 获取完整日志）；
 * - failed：默认提取错误摘要（可通过 mode=full 获取完整日志）。
 */
export async function fetchCloudBuildLogs(repo, {
  token,
  resolveToken = resolveGithubToken,
  fetchFn = fetch,
  timeoutMs = 15000,
  maxChars = 20000,
  mode = 'auto',
} = {}) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo || ''))) {
    return { ok: false, state: 'unknown', message: '未识别 GitHub 仓库，请先保存 GitHub 远程' };
  }
  const status = await fetchCloudBuildStatus(repo, { fetchFn, timeoutMs });
  if (!status.ok || (status.state !== 'failed' && status.state !== 'success' && status.state !== 'running')) {
    return { ...status, logs: '', failedSteps: [], steps: [] };
  }
  const effectiveToken = token !== undefined ? token : resolveToken();
  const authHeaders = (t) => ({
    accept: 'application/vnd.github+json',
    'user-agent': 'aimux-studio',
    ...(t ? { authorization: `Bearer ${t}` } : {}),
  });
  try {
    const jobsRes = await fetchFn(`https://api.github.com/repos/${repo}/actions/runs/${status.runId}/jobs?per_page=30`, {
      headers: authHeaders(effectiveToken),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!jobsRes.ok) throw new Error(`HTTP ${jobsRes.status}`);
    const jobsData = await jobsRes.json();
    const jobs = Array.isArray(jobsData.jobs) ? jobsData.jobs : [];
    const job = (status.state === 'failed' && jobs.find((j) => j.conclusion && j.conclusion !== 'success')) || jobs[0];
    if (!job) return { ...status, logs: '', failedSteps: [], steps: [], message: `${status.message}（未找到 job 详情）` };
    const rawSteps = Array.isArray(job.steps) ? job.steps : [];
    const steps = rawSteps.map((s) => ({
      name: s.name,
      status: s.status,
      conclusion: s.conclusion || null,
      startedAt: s.started_at || null,
      completedAt: s.completed_at || null,
    }));
    const failedSteps = steps.filter((s) => s.conclusion === 'failure').map((s) => s.name);
    if (!effectiveToken) {
      return {
        ...status,
        jobName: job.name,
        failedSteps,
        steps,
        needsAuth: true,
        logs: '',
        message: `${status.message}；未检测到本机 GitHub 凭据，无法直接拉取日志，请点击「打开 Actions」查看`,
      };
    }
    const logRes = await fetchFn(`https://api.github.com/repos/${repo}/actions/jobs/${job.id}/logs`, {
      headers: authHeaders(effectiveToken),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (status.state === 'running' && (logRes.status === 404 || logRes.status === 202)) {
      return { ...status, jobName: job.name, failedSteps, steps, needsAuth: false, logs: '', logsPending: true };
    }
    if (logRes.status === 401 || logRes.status === 403 || logRes.status === 404) {
      return {
        ...status,
        jobName: job.name,
        failedSteps,
        steps,
        needsAuth: true,
        logs: '',
        message: `${status.message}；当前 GitHub 凭据无权读取 Actions 日志（HTTP ${logRes.status}），请点击「打开 Actions」查看`,
      };
    }
    if (!logRes.ok) throw new Error(`HTTP ${logRes.status}`);
    const raw = await logRes.text();
    if (mode === 'full') {
      const fullLimit = 500000;
      const clean = raw.split(/\r?\n/).map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, '')).join('\n');
      const text = clean.length > fullLimit ? `${clean.slice(0, 40000)}\n…（日志超过 500 KB，已截断中段）…\n${clean.slice(-(fullLimit - 40000))}` : clean;
      return { ...status, jobName: job.name, failedSteps, steps, needsAuth: false, mode: 'full', logs: text, truncated: clean.length > fullLimit };
    }
    const result = status.state === 'failed'
      ? summarizeCloudLogs(raw, { maxChars: 14000 })
      : formatCloudLogTail(raw, { maxChars });
    return { ...status, jobName: job.name, failedSteps, steps, needsAuth: false, mode: 'auto', logs: result.text, truncated: result.truncated };
  } catch (err) {
    return {
      ...status,
      needsAuth: false,
      logs: '',
      steps: [],
      message: `${status.message}；拉取日志失败（${err instanceof Error ? err.message : String(err)}），请点击「打开 Actions」查看`,
    };
  }
}

export function collectStudioOverview(env = process.env, rootDir = ROOT) {
  const pkg = readJson(path.join(rootDir, 'package.json')) || {};
  const toolchain = resolveRustToolchain(env);
  const msvc = toolchain
    ? checkMsvcHost(runCapture('rustc', ['-vV'], toolchain.env, rootDir), process.platform)
    : { ok: false, host: '' };

  const insideGit = runCapture('git', ['rev-parse', '--is-inside-work-tree'], env, rootDir) === 'true';
  const hasCommits = insideGit && spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: rootDir, env, windowsHide: true }).status === 0;
  const branch = !insideGit
    ? ''
    : (hasCommits
      ? runCapture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], env, rootDir)
      : runCapture('git', ['symbolic-ref', '--short', 'HEAD'], env, rootDir));
  const remoteUrl = insideGit ? runCapture('git', ['config', '--get', 'remote.origin.url'], env, rootDir) : '';
  const localBranches = insideGit ? runCapture('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], env, rootDir).split(/\r?\n/).filter(Boolean) : [];
  const remoteBranches = insideGit
    ? runCapture('git', ['for-each-ref', '--format=%(refname:short)', 'refs/remotes'], env, rootDir)
      .split(/\r?\n/).filter((b) => b && !b.endsWith('/HEAD') && !localBranches.includes(b))
    : [];
  const branches = [...localBranches, ...remoteBranches];
  const tags = insideGit ? runCapture('git', ['tag', '-l', 'desktop-v*'], env, rootDir).split(/\r?\n/).filter(Boolean).sort().reverse() : [];
  const dirtyCount = insideGit
    ? runCapture('git', ['status', '--porcelain'], env, rootDir).split(/\r?\n/).filter(Boolean).length
    : 0;
  const remoteRepo = parseGithubRepo(remoteUrl);
  const pkgRepo = parseGithubRepo(pkg.repository);
  const repo = pkgRepo || remoteRepo;
  const manifestUrl = desktopManifestUrlOf(pkg, env, pkg);

  const bundleDir = path.join(rootDir, 'src-tauri', 'target', 'release', 'bundle');
  const installers = collectInstallers(bundleDir).map((item) => ({
    name: path.basename(item.path),
    path: item.path,
    sizeBytes: item.sizeBytes,
  }));
  const manifestPath = path.join(bundleDir, 'desktop-manifest.json');
  if (fs.existsSync(manifestPath)) {
    installers.push({ name: 'desktop-manifest.json', path: manifestPath, sizeBytes: fs.statSync(manifestPath).size });
  }

  return {
    ok: true,
    root: rootDir,
    version: pkg.version || '0.0.0',
    node: { ok: Number(process.versions.node.split('.')[0]) >= 18, version: process.version },
    rust: {
      ok: Boolean(toolchain && msvc.ok),
      cargoVersion: toolchain?.cargoVersion || '',
      host: msvc.host || '',
      error: !toolchain ? '未检测到 Rust 工具链（云端发布可不装）' : (!msvc.ok ? `需要 MSVC 工具链，当前为 ${msvc.host}` : ''),
    },
    git: {
      ok: insideGit,
      hasCommits,
      branch,
      branches,
      tags,
      remoteUrl,
      repo,
      dirtyCount,
      readyForCloudRelease: Boolean(insideGit && hasCommits && remoteRepo && !dirtyCount),
    },
    manifestUrl,
    paths: {
      bundleDir,
      logsDir: path.join(env.AIMUX_HOME || path.join(env.USERPROFILE || env.HOME || '', '.aimux'), 'logs'),
    },
    installers,
  };
}

const ALLOWED_ACTIONS = new Set(['dev', 'app-window', 'dashboard', 'build', 'manifest', 'release']);

export function buildTaskCommand(action, payload = {}, currentVersion = '0.0.0') {
  if (!ALLOWED_ACTIONS.has(action)) {
    return { ok: false, error: `不支持的操作：${action}` };
  }
  const node = process.execPath;
  switch (action) {
    case 'dev':
      return { ok: true, longRunning: true, label: '本机开发调试（Vite 热更新 + 桌面窗口）', cmd: node, args: ['scripts/desktop.mjs', 'dev'] };
    case 'app-window':
      return { ok: true, longRunning: true, label: '零编译桌面窗口（关窗自动退出服务）', cmd: node, args: ['bin/aimux.js', 'desktop', '--port', '4783'] };
    case 'dashboard':
      return { ok: true, longRunning: true, label: '本地管理后端（127.0.0.1:4783）', cmd: node, args: ['bin/aimux.js', 'dashboard', '--port', '4783'] };
    case 'build': {
      const args = ['scripts/desktop.mjs', 'build'];
      if (payload.skipTests) args.push('--skip-tests');
      return { ok: true, longRunning: false, label: '本地打包 Windows 安装包', cmd: node, args };
    }
    case 'manifest': {
      const args = ['scripts/build-desktop-manifest.mjs'];
      const baseUrl = String(payload.baseUrl || '').trim();
      if (baseUrl) {
        if (!/^https:\/\//i.test(baseUrl)) return { ok: false, error: '公网下载地址必须是 HTTPS' };
        args.push('--base-url', baseUrl);
      }
      return { ok: true, longRunning: false, label: '生成桌面更新清单', cmd: node, args };
    }
    case 'release': {
      const spec = ['patch', 'minor', 'major'].includes(payload.spec) ? payload.spec : 'keep';
      const branch = String(payload.branch || '').trim();
      if (branch && (branch.startsWith('-') || /[\s~^:?*[\]\\]/.test(branch) || branch.includes('..'))) {
        return { ok: false, error: `非法分支名：${branch}` };
      }
      const tag = String(payload.tag || '').trim();
      if (tag && !/^desktop-v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) {
        return { ok: false, error: `非法发布标签：${tag}` };
      }
      const target = tag ? `标签 ${tag}` : (spec === 'keep' ? `保持 v${currentVersion}` : `v${currentVersion} → ${spec}`);
      const args = ['scripts/release-desktop.mjs'];
      if (payload.local) {
        args.push('--local');
        if (tag) args.push('--tag', tag);
        else if (spec !== 'keep') args.push(spec);
        if (payload.skipTests) args.push('--skip-tests');
        const baseUrl = String(payload.baseUrl || '').trim();
        if (baseUrl) {
          if (!/^https:\/\//i.test(baseUrl)) return { ok: false, error: '公网下载地址必须是 HTTPS' };
          args.push('--base-url', baseUrl);
        }
      } else {
        if (payload.dryRun) args.push('--dry-run');
        else args.push('--yes');
        if (tag) args.push('--tag', tag);
        else if (spec !== 'keep') args.push(spec);
      }
      if (branch) args.push('--branch', branch);
      return { ok: true, longRunning: false, label: `一键发布 ${target}${branch ? ` (${branch})` : ''}`, cmd: node, args };
    }
    default:
      return { ok: false, error: `不支持的操作：${action}` };
  }
}

/**
 * Normalize user-entered GitHub repository forms (`owner/repo`, `github:owner/repo`,
 * HTTPS or SSH URL) into a strict `owner/repo` slug and canonical remote URL.
 */
export function normalizeGithubRemote(input) {
  const raw = String(input || '').trim();
  if (!raw || /[\s;&|`$<>\\]/.test(raw)) return null;
  let repo = parseGithubRepo(raw);
  if (!repo) {
    const plain = raw.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i);
    repo = plain ? plain[1] : '';
  }
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100})$/.exec(repo);
  if (!m || m[2] === '.' || m[2] === '..' || m[2].endsWith('.')) return null;
  const slug = `${m[1]}/${m[2]}`;
  const useSsh = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(raw);
  const url = useSsh ? `git@github.com:${slug}.git` : `https://github.com/${slug}.git`;
  return { repo: slug, url };
}

/**
 * Set or update `origin` in the Studio project and keep package.json `repository`
 * in sync (used by the client to derive its default desktop update manifest URL).
 * Never commits or pushes.
 */
export function configureGithubRemote({ input, init = false } = {}, { rootDir = ROOT, env = process.env } = {}) {
  const parsed = normalizeGithubRemote(input);
  if (!parsed) {
    return { ok: false, status: 400, error: '无法识别的 GitHub 仓库，请填写 owner/repo、https://github.com/owner/repo 或 git@github.com:owner/repo.git' };
  }
  const git = (args) => spawnSync('git', args, { cwd: rootDir, env, encoding: 'utf8', windowsHide: true });
  const inside = git(['rev-parse', '--is-inside-work-tree']);
  let initialized = false;
  if (inside.status !== 0 || String(inside.stdout).trim() !== 'true') {
    if (!init) {
      return { ok: false, status: 409, needInit: true, error: '当前目录尚未初始化 Git 仓库，确认后可在保存时一并执行 git init' };
    }
    const created = git(['init']);
    if (created.status !== 0) {
      return { ok: false, status: 500, error: `git init 失败：${String(created.stderr || '').trim()}` };
    }
    initialized = true;
  }

  const existing = git(['config', '--get', 'remote.origin.url']);
  const currentUrl = existing.status === 0 ? String(existing.stdout).trim() : '';
  let action = 'unchanged';
  if (!currentUrl) {
    const added = git(['remote', 'add', 'origin', parsed.url]);
    if (added.status !== 0) return { ok: false, status: 500, error: `添加 origin 失败：${String(added.stderr || '').trim()}` };
    action = 'added';
  } else if (currentUrl !== parsed.url) {
    const updated = git(['remote', 'set-url', 'origin', parsed.url]);
    if (updated.status !== 0) return { ok: false, status: 500, error: `更新 origin 失败：${String(updated.stderr || '').trim()}` };
    action = 'updated';
  }

  let pkgUpdated = false;
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = readJson(pkgPath);
  const nextRepository = `github:${parsed.repo}`;
  if (pkg && pkg.repository !== nextRepository) {
    pkg.repository = nextRepository;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    pkgUpdated = true;
  }
  return { ok: true, repo: parsed.repo, remoteUrl: parsed.url, action, initialized, pkgUpdated };
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  } catch { /* 打印 URL 供手动打开 */ }
}

function openInExplorer(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) return { ok: false, error: '路径不存在，请先完成构建' };
  try {
    if (process.platform === 'win32') spawn('explorer.exe', [targetPath], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [targetPath], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [targetPath], { stdio: 'ignore', detached: true }).unref();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > 64 * 1024) { req.destroy(); return; }
    chunks.push(chunk);
  });
  req.on('end', () => {
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
    catch { resolve({}); }
  });
});

function defaultKillTree(child) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

export function startStudio({ port = DEFAULT_PORT, open = true, token = crypto.randomBytes(24).toString('hex'), spawnFn = spawn, killTreeFn = defaultKillTree, rootDir = ROOT, fetchFn = fetch } = {}) {
  let current = null;
  let seq = 0;

  const pushLog = (text) => {
    if (!current) return;
    for (const line of String(text).split(/\r?\n/)) {
      if (!line) continue;
      current.logs.push({ seq: ++seq, text: line });
    }
    while (current.logs.length > 2000) current.logs.shift();
  };

  const stopCurrent = () => {
    if (!current || current.status !== 'running' || !current.child) {
      return { ok: false, error: '当前没有正在运行的任务' };
    }
    const pid = current.child.pid;
    current.stopping = true;
    pushLog(`[studio] 正在停止任务（PID ${pid}）…`);
    try {
      killTreeFn(current.child);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  };

  const server = http.createServer(async (req, res) => {
    const host = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden host');
      return;
    }
    const url = new URL(req.url, `http://${host}`);
    const send = (code, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...(type.startsWith('text/html') ? { 'content-security-policy': CSP } : {}),
      });
      res.end(body);
    };
    const sendJson = (code, data) => send(code, JSON.stringify(data));

    if (url.pathname.startsWith('/api/')) {
      if (req.headers['x-aimux-studio-token'] !== token) {
        sendJson(403, { ok: false, error: '无效的工作台令牌，请从 desktop-studio.cmd 重新打开页面' });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/overview') {
        const overview = collectStudioOverview(process.env, rootDir);
        overview.dashboardUp = await probeUrl('http://127.0.0.1:4783/api/health');
        overview.viteUp = await probeUrl('http://127.0.0.1:5173/');
        sendJson(200, overview);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/release/status') {
        const overview = collectStudioOverview(process.env, rootDir);
        if (!overview.git.repo) {
          sendJson(200, { ok: false, state: 'unknown', message: '未配置 GitHub 远程仓库' });
          return;
        }
        const status = await fetchCloudBuildStatus(overview.git.repo, { fetchFn });
        sendJson(200, { ...status, releaseUrl: `https://github.com/${overview.git.repo}/releases/latest` });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/release/logs') {
        const overview = collectStudioOverview(process.env, rootDir);
        if (!overview.git.repo) {
          sendJson(200, { ok: false, state: 'unknown', message: '未配置 GitHub 远程仓库' });
          return;
        }
        const result = await fetchCloudBuildLogs(overview.git.repo, {
          fetchFn,
          mode: url.searchParams.get('mode') === 'full' ? 'full' : 'auto',
        });
        sendJson(200, { ...result, releaseUrl: `https://github.com/${overview.git.repo}/releases/latest` });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/git/remote') {
        if (current?.status === 'running') {
          sendJson(409, { ok: false, error: '任务运行中，请等待完成或停止后再修改 Git 远程' });
          return;
        }
        const body = await readBody(req);
        const result = configureGithubRemote(body, { rootDir });
        sendJson(result.ok ? 200 : (result.status || 400), result);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/task') {
        const since = Number(url.searchParams.get('since') || 0);
        if (!current) {
          sendJson(200, { ok: true, task: null });
          return;
        }
        sendJson(200, {
          ok: true,
          task: {
            id: current.id,
            action: current.action,
            label: current.label,
            status: current.status,
            longRunning: current.longRunning,
            startedAt: current.startedAt,
            endedAt: current.endedAt,
            exitCode: current.exitCode,
            logs: current.logs.filter((l) => l.seq > since),
          },
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/run') {
        if (current?.status === 'running') {
          sendJson(409, { ok: false, error: `任务「${current.label}」正在运行，请先等待完成或停止` });
          return;
        }
        const body = await readBody(req);
        const pkg = readJson(path.join(ROOT, 'package.json')) || {};
        const plan = buildTaskCommand(body.action, body, pkg.version || '0.0.0');
        if (!plan.ok) {
          sendJson(400, plan);
          return;
        }
        const toolchain = resolveRustToolchain();
        const childEnv = toolchain?.env || process.env;
        const task = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          action: body.action,
          label: plan.label,
          status: 'running',
          longRunning: plan.longRunning,
          startedAt: new Date().toISOString(),
          endedAt: null,
          exitCode: null,
          logs: [],
          stopping: false,
          child: null,
        };
        current = task;
        pushLog(`[studio] ${plan.label}`);
        pushLog(`[studio] $ node ${plan.args.join(' ')}`);
        const child = spawnFn(plan.cmd, plan.args, {
          cwd: ROOT,
          env: childEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
        task.child = child;
        child.stdout.on('data', (chunk) => pushLog(chunk.toString('utf8')));
        child.stderr.on('data', (chunk) => pushLog(chunk.toString('utf8')));
        child.on('error', (err) => pushLog(`[studio] 启动失败：${err.message}`));
        child.on('close', (code) => {
          task.status = code === 0 ? 'succeeded' : (task.stopping ? 'stopped' : 'failed');
          task.exitCode = code;
          task.endedAt = new Date().toISOString();
          task.child = null;
          pushLog(`[studio] 任务结束（退出码 ${code ?? 'unknown'}）`);
        });
        sendJson(200, { ok: true, id: task.id, label: task.label });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/stop') {
        sendJson(200, stopCurrent());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/open') {
        const body = await readBody(req);
        const overview = collectStudioOverview(process.env, rootDir);
        const allowed = {
          root: ROOT,
          bundle: overview.paths.bundleDir,
          logs: overview.paths.logsDir,
        };
        if (body.target === 'file' && body.path && overview.installers.some((f) => f.path === body.path)) {
          sendJson(200, openInExplorer(path.dirname(body.path)));
          return;
        }
        if (!allowed[body.target]) {
          sendJson(400, { ok: false, error: '不允许打开的目录' });
          return;
        }
        if ((body.target === 'bundle' || body.target === 'logs') && !fs.existsSync(allowed[body.target])) {
          try { fs.mkdirSync(allowed[body.target], { recursive: true }); } catch { /* openInExplorer reports if still missing */ }
        }
        sendJson(200, openInExplorer(allowed[body.target]));
        return;
      }

      sendJson(404, { ok: false, error: 'not found' });
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      send(200, fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/favicon.png') {
      const candidates = [
        path.join(PUBLIC_DIR, 'favicon.png'),
        path.join(ROOT, 'ui', 'public', 'favicon.png'),
        path.join(ROOT, 'src-tauri', 'icons', '32x32.png'),
      ];
      const icon = candidates.find((file) => fs.existsSync(file));
      if (icon) {
        send(200, fs.readFileSync(icon), 'image/png');
        return;
      }
    }
    if (req.method === 'GET' && /^\/[a-z0-9.-]+\.(js|css|png|svg)$/i.test(url.pathname)) {
      const file = path.join(PUBLIC_DIR, url.pathname.slice(1));
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        send(200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
        return;
      }
    }
    send(404, 'Not found', 'text/plain; charset=utf-8');
  });

  return new Promise((resolve, reject) => {
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && port !== 0) server.listen(0, '127.0.0.1');
      else reject(err);
    });
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      const pageUrl = `http://127.0.0.1:${actualPort}/?token=${token}`;
      if (open) openBrowser(pageUrl);
      resolve({
        server,
        port: actualPort,
        token,
        url: pageUrl,
        close: () => new Promise((done) => {
          if (current?.status === 'running') stopCurrent();
          server.closeAllConnections?.();
          server.close(() => done());
        }),
      });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const noOpen = process.argv.includes('--no-open');
  startStudio({ open: !noOpen }).then((studio) => {
    process.stdout.write(`\n[ok] aimux 桌面工作台已启动：${studio.url}\n     关闭此终端窗口即可停止工作台（不会修改全局环境）。\n`);
  }).catch((err) => {
    process.stderr.write(`[失败] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
