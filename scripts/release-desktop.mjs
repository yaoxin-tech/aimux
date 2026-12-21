#!/usr/bin/env node
/**
 * One-command desktop release for aimux.
 *
 * Default (GitHub Releases — recommended, zero local Rust build):
 *   node scripts/release-desktop.mjs [patch|minor|major|x.y.z] [--yes] [--dry-run]
 *   - Keeps the current package.json version by default; bumps ONLY when an
 *     explicit bump spec (patch / minor / major / x.y.z) is given.
 *   - Built-in plugins inherit the client version at runtime (no per-plugin version field).
 *   - Commits any pending repository/version update, tags `desktop-v<version>`, pushes branch + tag.
 *   - `.github/workflows/desktop-build.yml` then builds MSI/EXE + desktop-manifest.json.
 *
 * Local installer build (no git push, keeps current version by default):
 *   node scripts/release-desktop.mjs --local [patch|minor|major] [--base-url <https-url>]
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseGithubRepo } from '../src/client/lib/desktopUpdate.js';
import { collectInstallers, resolveRustToolchain } from './desktop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/;

export function parseReleaseArgs(argv) {
  const opts = {
    spec: '',
    local: false,
    noBump: false,
    yes: false,
    dryRun: false,
    allowDirty: false,
    skipTests: false,
    baseUrl: '',
    branch: '',
    tag: '',
    help: false,
  };
  let specSet = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--local') opts.local = true;
    else if (arg === '--no-bump') opts.noBump = true;
    else if (arg === '--yes' || arg === '-y') opts.yes = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--allow-dirty') opts.allowDirty = true;
    else if (arg === '--skip-tests') opts.skipTests = true;
    else if (arg === '--base-url') opts.baseUrl = argv[++i] || '';
    else if (arg === '--branch') opts.branch = argv[++i] || '';
    else if (arg === '--tag') opts.tag = argv[++i] || '';
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`);
    else if (!specSet && ['patch', 'minor', 'major'].includes(arg)) { opts.spec = arg; specSet = true; }
    else if (!specSet && SEMVER_RE.test(arg)) { opts.spec = arg; specSet = true; }
    else throw new Error(`无法识别的版本参数：${arg}（仅支持一个 patch / minor / major / x.y.z）`);
  }
  if (opts.noBump && opts.spec) {
    throw new Error('--no-bump 与版本递增参数不能同时使用（默认即保持当前版本不变）');
  }
  if (opts.noBump) opts.spec = '';
  if (opts.branch && (opts.branch.startsWith('-') || /[\s~^:?*[\]\\]/.test(opts.branch) || opts.branch.includes('..'))) {
    throw new Error(`非法分支名：${opts.branch}`);
  }
  if (opts.tag && !/^desktop-v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(opts.tag)) {
    throw new Error(`非法发布标签：${opts.tag}（仅支持 desktop-vX.Y.Z 格式）`);
  }
  if (opts.tag && opts.spec) {
    throw new Error('--tag 已有标签模式不能与版本递增参数同时使用');
  }
  if (opts.tag) opts.spec = '';
  return opts;
}

export function resolveTargetVersion(current, spec) {
  const match = SEMVER_RE.exec(String(current || '').trim());
  if (!match) throw new Error(`当前 package.json 版本不是合法 semver：${current}`);
  const [, major, minor, patch] = match.map(Number);
  let next;
  if (spec === 'patch') next = `${major}.${minor}.${patch + 1}`;
  else if (spec === 'minor') next = `${major}.${minor + 1}.0`;
  else if (spec === 'major') next = `${major + 1}.0.0`;
  else if (SEMVER_RE.test(spec)) next = spec;
  else throw new Error(`非法目标版本：${spec}`);

  const target = SEMVER_RE.exec(next);
  const curTuple = [major, minor, patch];
  const nextTuple = [Number(target[1]), Number(target[2]), Number(target[3])];
  const cmp = nextTuple[0] - curTuple[0] || nextTuple[1] - curTuple[1] || nextTuple[2] - curTuple[2];
  if (cmp <= 0) {
    throw new Error(`目标版本 v${next} 必须大于当前版本 v${current}`);
  }
  return next;
}

export function printReleaseUsage() {
  process.stdout.write([
    'aimux 桌面端一键发布',
    '',
    '用法：',
    '  release-desktop.cmd [patch|minor|major|x.y.z] [--branch <分支>] [--yes] [--dry-run]',
    '  release-desktop.cmd --tag desktop-vX.Y.Z [--yes]',
    '  release-desktop.cmd --local [patch|minor|major | --tag desktop-vX.Y.Z] [--skip-tests] [--base-url <https-url>]',
    '',
    '说明：',
    '  默认保持当前版本号不变；只有显式指定 patch / minor / major / x.y.z 才会递增根 package.json 版本，',
    '  随后提交版本变更、打 desktop-v* 标签并推送（内置插件运行时自动继承客户端版本，无需单独维护），',
    '  由 GitHub Actions 自动构建 MSI/EXE 与更新清单并发布 Release，无需本地编译 Rust。',
    '  --branch：指定用于发布的分支（与当前分支不同时，工作区干净会自动切换过去）。',
    '  --tag   ：使用已有标签——云端模式下推送本地标签（本地/远程同名标签已存在时强制覆盖）；',
    '            本地模式下检出该标签出包，完成后自动切回原分支。',
    '  --local ：在本地跑测试、构建安装包并生成 desktop-manifest.json，默认同样不改版本号。',
    '  --dry-run：仅做体检并打印执行计划，不修改文件、不执行 git 写操作。',
    '  网络重试：git fetch / ls-remote / push 遇到连接超时、DNS 失败、TLS 中断等临时网络错误时自动重试（最多 3 次）。',
    '',
  ].join('\n'));
}

function run(cmd, args, { cwd = ROOT, env = process.env, allowFail = false, dryRun = false } = {}) {
  if (dryRun) {
    process.stdout.write(`  [dry-run] ${cmd} ${args.join(' ')}\n`);
    return { status: 0, stdout: '' };
  }
  // Only npm/npx are .cmd shims on Windows and need cmd.exe. Native exes (git,
  // node) must run with shell:false so arguments containing spaces/parentheses
  // (e.g. `git commit -m "chore(release): ..."`) are quoted safely by libuv.
  const needsShell = process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx' || /\.(cmd|bat)$/i.test(cmd));
  // Never let git fall back to reading credentials from /dev/tty in non-interactive runs.
  const childEnv = { GIT_TERMINAL_PROMPT: '0', ...env };
  const result = spawnSync(cmd, args, { cwd, env: childEnv, encoding: 'utf8', shell: needsShell });
  const stdout = String(result.stdout || '').trim();
  if (result.error) throw result.error;
  if (!allowFail && result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    throw new Error(`命令执行失败（${result.status}）：${cmd} ${args.join(' ')}${stderr ? `\n${stderr}` : ''}`);
  }
  return { status: result.status ?? 1, stdout };
}

function git(args, opts = {}) {
  return run('git', args, opts);
}

const FATAL_GIT_PATTERN = /authentication failed|permission denied|repository .* not found|error: 403|non-fast-forward|fetch first|\[rejected\]|couldn't find remote ref/i;
const NETWORK_ERROR_PATTERN = /could not resolve host|failed to connect|connection (?:timed out|refused|reset)|network is unreachable|no such host|operation timed out|timed out|ssl(?:_connect)? error|tlsv?\d|schannel:|openssl|gnutls|early eof|unexpected disconnect|remote end hung up|connection closed|unable to access|could not read from remote repository/i;

export function isRetryableNetworkError(text) {
  const msg = String(text || '');
  if (!msg || FATAL_GIT_PATTERN.test(msg)) return false;
  return NETWORK_ERROR_PATTERN.test(msg);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function runWithRetry(cmd, args, opts = {}, retryOpts = {}) {
  const maxAttempts = retryOpts.maxAttempts ?? 3;
  const sleep = retryOpts.sleep ?? sleepSync;
  const log = retryOpts.log ?? ((line) => process.stdout.write(line));
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return run(cmd, args, opts);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt >= maxAttempts || !isRetryableNetworkError(message)) throw err;
      const delayMs = 2000 * attempt;
      const reason = message.split(/\r?\n/).find((l) => NETWORK_ERROR_PATTERN.test(l)) || message.split(/\r?\n/)[0];
      log(`  [重试] GitHub 连接异常（${reason.slice(0, 140)}），${delayMs / 1000} 秒后重试（第 ${attempt + 1}/${maxAttempts} 次）…\n`);
      sleep(delayMs);
    }
  }
  return { status: 1, stdout: '' };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function printUsageIfNeeded(opts) {
  if (!opts.help) return false;
  printReleaseUsage();
  return true;
}

function formatGitAuthHint(message) {
  const text = String(message || '');
  if (/credential[\w.-]*' is not a git command/i.test(text)) {
    return [
      'Git 凭据助手（credential.helper）指向了当前 Git 安装中不存在的程序。',
      '可在当前仓库执行以下命令改用 Git 自带的 Git Credential Manager（不影响全局配置）：',
      '  git config --local credential.helper "" && git config --local --add credential.helper manager',
      '然后重新发布；首次推送会弹出 GitHub 登录授权窗口，授权后凭据会安全保存在系统中。',
    ].join('\n');
  }
  if (/could not read Username|Authentication failed|Permission denied|invalid username or password|terminal prompts disabled/i.test(text)) {
    return [
      'GitHub HTTPS 身份验证未通过。请确认已安装 Git Credential Manager（或配置 SSH 密钥 / Personal Access Token），',
      '并在弹出的浏览器窗口中完成 GitHub 授权后重试。',
    ].join('\n');
  }
  return '';
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseReleaseArgs(argv);
  if (printUsageIfNeeded(opts)) return 0;

  // Anchor all git/npm operations to the caller's repository root when invoked
  // from inside a Git work tree; otherwise fall back to the script's project root.
  const invocationDir = process.cwd();
  const topLevel = run('git', ['rev-parse', '--show-toplevel'], { cwd: invocationDir, env, allowFail: true });
  const workDir = topLevel.status === 0 && topLevel.stdout ? path.resolve(topLevel.stdout) : ROOT;
  const gitIn = (args, o = {}) => git(args, { cwd: workDir, env, ...o });
  const runIn = (cmd, args, o = {}) => run(cmd, args, { cwd: workDir, env, ...o });
  const retryIn = (cmd, args, o = {}) => runWithRetry(cmd, args, { cwd: workDir, env, ...o });

  const pkgPath = path.join(workDir, 'package.json');
  let pkg = readJson(pkgPath);
  let currentVersion = pkg.version;

  process.stdout.write(`\n==> aimux 桌面端发布体检（当前 v${currentVersion}）\n`);

  const isGit = gitIn(['rev-parse', '--is-inside-work-tree'], { allowFail: true }).status === 0;
  if (!opts.local && !isGit) {
    throw new Error('当前目录不是 Git 仓库。请先 `git init` 并添加 GitHub 远程，或改用 `--local` 在本地构建安装包。');
  }

  // 1. Switch release branch when explicitly requested (requires a clean tree).
  let branch = isGit ? gitIn(['symbolic-ref', '--short', 'HEAD'], { allowFail: true }).stdout : '';
  if (opts.branch && isGit && opts.branch !== branch) {
    const dirtyNow = gitIn(['status', '--porcelain']).stdout.split(/\r?\n/).filter(Boolean);
    if (dirtyNow.length) {
      throw new Error(`切换发布分支 ${branch} → ${opts.branch} 前需要先提交或 stash 当前 ${dirtyNow.length} 项未提交改动。`);
    }
    const hasLocal = gitIn(['show-ref', '--verify', '--quiet', `refs/heads/${opts.branch}`], { allowFail: true }).status === 0;
    const hasRemote = gitIn(['show-ref', '--verify', '--quiet', `refs/remotes/origin/${opts.branch}`], { allowFail: true }).status === 0;
    if (!hasLocal && !hasRemote) throw new Error(`分支 ${opts.branch} 在本地和 origin 中均不存在。`);
    process.stdout.write(`  [ok] 切换发布分支：${branch || '(未出生分支)'} → ${opts.branch}\n`);
    if (!opts.dryRun) {
      if (hasLocal) runIn('git', ['switch', opts.branch]);
      else runIn('git', ['switch', '-c', opts.branch, '--track', `origin/${opts.branch}`]);
      pkg = readJson(pkgPath);
      currentVersion = pkg.version;
      branch = opts.branch;
    }
  }

  const hasHead = isGit && gitIn(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFail: true }).status === 0;
  if (!opts.local && !hasHead) {
    throw new Error([
      '当前 Git 仓库已初始化，但还没有任何提交（HEAD 不存在），无法直接打标签发布。',
      '请先在终端完成首次提交并推送主分支，然后再运行一键发布：',
      '  git add .',
      '  git commit -m "chore: initial commit"',
      '  git branch -M main',
      '  git push -u origin main',
    ].join('\n'));
  }

  const tag = opts.tag || `desktop-v${opts.spec ? resolveTargetVersion(currentVersion, opts.spec) : currentVersion}`;
  const targetVersion = tag.replace(/^desktop-v/, '');
  const willBump = Boolean(opts.spec);
  if (opts.tag && targetVersion !== currentVersion) {
    throw new Error(`标签 ${tag} 对应版本 v${targetVersion}，与当前分支 package.json 版本 v${currentVersion} 不一致。`);
  }

  const remoteUrl = isGit ? gitIn(['config', '--get', 'remote.origin.url'], { allowFail: true }).stdout : '';
  const remoteRepo = parseGithubRepo(remoteUrl);
  const pkgRepo = parseGithubRepo(pkg.repository);

  const hasLocalTag = isGit && gitIn(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFail: true }).status === 0;
  let hasRemoteTag = false;
  if (!opts.local) {
    if (!remoteUrl) throw new Error('未配置 git 远程 `origin`。请先执行 `git remote add origin git@github.com:<owner>/<repo>.git`。');
    if (!remoteRepo) throw new Error(`远程 origin 不是 GitHub 地址（${remoteUrl}）。GitHub Releases 发布需要 github.com 远程。`);
    if (pkgRepo && pkgRepo.toLowerCase() !== remoteRepo.toLowerCase()) {
      throw new Error(`package.json 的 repository（${pkgRepo}）与 origin（${remoteRepo}）不一致，请先修正后再发布。`);
    }
    if (opts.tag && !hasLocalTag) {
      throw new Error(`本地不存在标签 ${tag}，无法推送；请先用 git fetch --tags 拉取或去掉 --tag 新建发布。`);
    }
    const dirty = gitIn(['status', '--porcelain']).stdout.split(/\r?\n/).filter(Boolean);
    if (dirty.length && !opts.allowDirty) {
      throw new Error(`工作区有 ${dirty.length} 项未提交改动。请先提交或 stash（确认要一并发布时再加 --allow-dirty）：\n  ${dirty.slice(0, 8).join('\n  ')}`);
    }
    if (!opts.dryRun) {
      if (branch) {
        try {
          retryIn('git', ['fetch', 'origin', branch, '--quiet']);
        } catch (err) {
          // A brand-new branch may not exist on origin yet; that is fine for the first push.
          if (!/couldn't find remote ref/i.test(err instanceof Error ? err.message : String(err))) throw err;
        }
      }
      hasRemoteTag = Boolean(retryIn('git', ['ls-remote', '--tags', 'origin', tag]).stdout);
      if (branch) {
        const behind = gitIn(['rev-list', '--count', `HEAD..origin/${branch}`], { allowFail: true }).stdout;
        if (Number(behind) > 0) throw new Error(`本地 ${branch} 落后 origin/${branch} ${behind} 个提交，请先 git pull --rebase。`);
      }
    }
  }

  const isMainBranch = branch === 'main' || branch === 'master';
  process.stdout.write(`  [ok] 模式：${opts.local ? '本地构建安装包' : `GitHub Releases（${remoteRepo || pkgRepo || '未配置仓库'}，分支 ${branch || '当前 HEAD'}）`}\n`);
  if (!opts.local && branch && !isMainBranch) {
    process.stdout.write(`  [提示] 当前发布分支为 ${branch}（非 main/master 主分支），将按你的选择从该分支发布。\n`);
  }
  process.stdout.write(`  [ok] 标签：${tag}${opts.tag ? '（使用已有标签）' : ''}\n`);
  process.stdout.write(`  [ok] 版本：${willBump ? `v${currentVersion} → v${targetVersion}` : `v${targetVersion}（保持当前版本不变）`}\n`);
  if (!opts.local && (hasLocalTag || hasRemoteTag)) {
    const where = [hasLocalTag && '本地', hasRemoteTag && '远程'].filter(Boolean).join('、');
    process.stdout.write(`  [提示] 标签 ${tag} 已存在于${where}，发布时将覆盖为当前提交。\n`);
  }

  if (!opts.local) {
    const step = opts.tag ? `推送已有标签 ${tag} → origin` : `${willBump ? `npm version ${opts.spec} --no-git-tag-version → 提交版本变更 → ` : ''}打标签 ${tag} → 推送 origin`;
    process.stdout.write(`  [ok] 将执行：${step}\n`);
    process.stdout.write(`  [ok] 推送后由 GitHub Actions 自动构建并发布：https://github.com/${remoteRepo}/actions\n`);
  }

  if (opts.dryRun) {
    process.stdout.write('\n[dry-run] 体检通过，未修改任何文件或执行 git 写操作。\n');
    return 0;
  }

  if (!opts.yes) {
    if (!process.stdin.isTTY) {
      throw new Error('非交互终端请显式加 `--yes` 确认发布（或先用 `--dry-run` 预演）。');
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`\n确认发布 aimux v${targetVersion}（${tag}）？输入 y 继续：`);
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      process.stdout.write('已取消发布。\n');
      return 0;
    }
  }

  // 2. Sync package.json repository if origin is GitHub and repository was missing.
  if (!opts.local && !pkgRepo && remoteRepo) {
    pkg.repository = `github:${remoteRepo}`;
    writeJson(pkgPath, pkg);
    process.stdout.write(`[ok] 已将 GitHub 仓库写入 package.json：github:${remoteRepo}\n`);
  }

  // 3. Bump version only when explicitly requested (root package.json is the single version source).
  if (willBump) {
    runIn('npm', ['version', targetVersion, '--no-git-tag-version', '--allow-same-version=false']);
    process.stdout.write(`[ok] 版本已更新至 v${targetVersion}\n`);
  }

  if (opts.local) {
    const toolchain = resolveRustToolchain(env);
    if (!toolchain) throw new Error('未检测到 Rust 工具链（cargo / rustc），无法本地构建安装包。');
    const buildEnv = toolchain.env;
    let previousRef = '';
    if (opts.tag) {
      const atTag = gitIn(['rev-parse', 'HEAD'], { allowFail: true }).stdout;
      const tagCommit = gitIn(['rev-list', '-n', '1', tag], { allowFail: true }).stdout;
      if (atTag && atTag === tagCommit) {
        process.stdout.write(`  [ok] 当前已位于标签 ${tag} 对应提交\n`);
      } else {
        const dirtyLocal = gitIn(['status', '--porcelain']).stdout.split(/\r?\n/).filter(Boolean);
        if (dirtyLocal.length) throw new Error(`检出标签 ${tag} 前需要先提交或 stash 当前 ${dirtyLocal.length} 项未提交改动。`);
        previousRef = branch || atTag;
        if (!previousRef) throw new Error('无法确定当前分支或提交，不能安全检出标签。');
        runIn('git', ['switch', '--detach', tag]);
        process.stdout.write(`  [ok] 已检出标签 ${tag}（构建完成后自动切回 ${branch || previousRef}）\n`);
      }
    }
    const localBundleDir = path.join(workDir, 'src-tauri', 'target', 'release', 'bundle');
    try {
      if (!opts.skipTests) runIn('npm', ['test'], { env: buildEnv });
      runIn('npm', ['run', 'build:desktop'], { env: buildEnv });
      const manifestArgs = ['run', 'manifest:desktop'];
      if (opts.baseUrl) manifestArgs.push('--', '--base-url', opts.baseUrl);
      else if (remoteRepo) manifestArgs.push('--', '--base-url', `https://github.com/${remoteRepo}/releases/latest/download`);
      else if (!env.GITHUB_REPOSITORY) {
        throw new Error('本地构建缺少公网下载地址，请传 `--base-url https://…`，或配置 GitHub origin / package.json repository。');
      }
      runIn('npm', manifestArgs, { env: buildEnv });
    } finally {
      if (previousRef) {
        runIn('git', ['switch', previousRef]);
        process.stdout.write(`[ok] 已切回分支 ${previousRef}\n`);
      }
    }
    const installers = collectInstallers(localBundleDir);
    process.stdout.write(`\n[ok] 本地发布包已就绪（v${targetVersion}）：\n`);
    for (const item of installers) process.stdout.write(`  ${item.path} (${(item.sizeBytes / 1024 / 1024).toFixed(1)} MB)\n`);
    process.stdout.write(`  ${path.join(localBundleDir, 'desktop-manifest.json')}\n`);
    process.stdout.write(`  本地制品目录：${localBundleDir}\n`);
    return 0;
  }

  // 4. Existing tag push OR new release tag. Overwrite local/remote tag when it already exists.
  const bundleDir = path.join(workDir, 'src-tauri', 'target', 'release', 'bundle');
  if (opts.tag) {
    retryIn('git', hasRemoteTag ? ['push', '--force', 'origin', tag] : ['push', 'origin', tag]);
  } else {
    runIn('git', ['add', 'package.json', 'plugins']);
    const hasStaged = gitIn(['diff', '--cached', '--quiet'], { allowFail: true }).status !== 0;
    if (hasStaged) {
      runIn('git', ['commit', '-m', `chore(release): desktop v${targetVersion}`]);
    }
    if (gitIn(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFail: true }).status === 0) {
      runIn('git', ['tag', '-d', tag]);
      process.stdout.write(`[ok] 已移除本地旧标签 ${tag}，重新指向当前提交\n`);
    }
    runIn('git', ['tag', '-a', tag, '-m', `aimux desktop v${targetVersion}`]);
    try {
      if (branch) retryIn('git', ['push', 'origin', `HEAD:${branch}`]);
      retryIn('git', hasRemoteTag ? ['push', '--force', 'origin', tag] : ['push', 'origin', tag]);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const pushTagCmd = hasRemoteTag ? `git push --force origin ${tag}` : `git push origin ${tag}`;
      const authHint = formatGitAuthHint(raw);
      throw new Error(`${raw}\n提示：本地提交与标签 ${tag} 已生成，修复后重新运行发布即可（或手动执行：git push origin ${branch} && ${pushTagCmd}）。${authHint ? `\n${authHint}` : ''}`);
    }
  }

  process.stdout.write(`\n[ok] 标签 ${tag}${hasRemoteTag ? '（已覆盖远程同名标签）' : ''}已推送，GitHub Actions 已触发云端构建（约 5–15 分钟，构建成功后才会出现在 Releases）：\n`);
  process.stdout.write(`     构建进度：https://github.com/${remoteRepo}/actions\n`);
  process.stdout.write(`     云端制品（MSI / EXE / 更新清单）：https://github.com/${remoteRepo}/releases/latest\n`);
  process.stdout.write(`     本地制品目录：${bundleDir}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`\n[发布中止] ${message}\n`);
    const authHint = formatGitAuthHint(message);
    if (authHint && !message.includes('Git 凭据助手')) process.stderr.write(`${authHint}\n`);
    process.exitCode = 1;
  });
}
