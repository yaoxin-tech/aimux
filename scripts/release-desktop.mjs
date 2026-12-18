#!/usr/bin/env node
/**
 * One-command desktop release for aimux.
 *
 * Default (GitHub Releases — recommended, zero local Rust build):
 *   node scripts/release-desktop.mjs [patch|minor|major|x.y.z] [--yes] [--dry-run]
 *   - Keeps the current package.json version by default; bumps ONLY when an
 *     explicit bump spec (patch / minor / major / x.y.z) is given.
 *   - Built-in plugins sync via `npm version` when bumping.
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
    '  默认保持当前版本号不变；只有显式指定 patch / minor / major / x.y.z 才会递增版本，',
    '  递增时内置插件版本自动同步，随后提交版本变更、打 desktop-v* 标签并推送，',
    '  由 GitHub Actions 自动构建 MSI/EXE 与更新清单并发布 Release，无需本地编译 Rust。',
    '  --branch：指定用于发布的分支（与当前分支不同时，工作区干净会自动切换过去）。',
    '  --tag   ：使用已有标签——云端模式下补推尚未推送的本地标签（远程已存在则拒绝覆盖）；',
    '            本地模式下检出该标签出包，完成后自动切回原分支。',
    '  --local ：在本地跑测试、构建安装包并生成 desktop-manifest.json，默认同样不改版本号。',
    '  --dry-run：仅做体检并打印执行计划，不修改文件、不执行 git 写操作。',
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
  const result = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', shell: needsShell });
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

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseReleaseArgs(argv);
  if (printUsageIfNeeded(opts)) return 0;

  const pkgPath = path.join(ROOT, 'package.json');
  let pkg = readJson(pkgPath);
  let currentVersion = pkg.version;

  process.stdout.write(`\n==> aimux 桌面端发布体检（当前 v${currentVersion}）\n`);

  const isGit = git(['rev-parse', '--is-inside-work-tree'], { env, allowFail: true }).status === 0;
  if (!opts.local && !isGit) {
    throw new Error('当前目录不是 Git 仓库。请先 `git init` 并添加 GitHub 远程，或改用 `--local` 在本地构建安装包。');
  }

  // 1. Switch release branch when explicitly requested (requires a clean tree).
  let branch = isGit ? git(['symbolic-ref', '--short', 'HEAD'], { env, allowFail: true }).stdout : '';
  if (opts.branch && isGit && opts.branch !== branch) {
    const dirtyNow = git(['status', '--porcelain'], { env }).stdout.split(/\r?\n/).filter(Boolean);
    if (dirtyNow.length) {
      throw new Error(`切换发布分支 ${branch} → ${opts.branch} 前需要先提交或 stash 当前 ${dirtyNow.length} 项未提交改动。`);
    }
    const hasLocal = git(['show-ref', '--verify', '--quiet', `refs/heads/${opts.branch}`], { env, allowFail: true }).status === 0;
    const hasRemote = git(['show-ref', '--verify', '--quiet', `refs/remotes/origin/${opts.branch}`], { env, allowFail: true }).status === 0;
    if (!hasLocal && !hasRemote) throw new Error(`分支 ${opts.branch} 在本地和 origin 中均不存在。`);
    process.stdout.write(`  [ok] 切换发布分支：${branch || '(未出生分支)'} → ${opts.branch}\n`);
    if (!opts.dryRun) {
      if (hasLocal) run('git', ['switch', opts.branch], { env });
      else run('git', ['switch', '-c', opts.branch, '--track', `origin/${opts.branch}`], { env });
      pkg = readJson(pkgPath);
      currentVersion = pkg.version;
      branch = opts.branch;
    }
  }

  const hasHead = isGit && git(['rev-parse', '--verify', '--quiet', 'HEAD'], { env, allowFail: true }).status === 0;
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

  const remoteUrl = isGit ? git(['config', '--get', 'remote.origin.url'], { env, allowFail: true }).stdout : '';
  const remoteRepo = parseGithubRepo(remoteUrl);
  const pkgRepo = parseGithubRepo(pkg.repository);

  if (!opts.local) {
    if (!remoteUrl) throw new Error('未配置 git 远程 `origin`。请先执行 `git remote add origin git@github.com:<owner>/<repo>.git`。');
    if (!remoteRepo) throw new Error(`远程 origin 不是 GitHub 地址（${remoteUrl}）。GitHub Releases 发布需要 github.com 远程。`);
    if (pkgRepo && pkgRepo.toLowerCase() !== remoteRepo.toLowerCase()) {
      throw new Error(`package.json 的 repository（${pkgRepo}）与 origin（${remoteRepo}）不一致，请先修正后再发布。`);
    }
    const dirty = git(['status', '--porcelain'], { env }).stdout.split(/\r?\n/).filter(Boolean);
    if (dirty.length && !opts.allowDirty) {
      throw new Error(`工作区有 ${dirty.length} 项未提交改动。请先提交或 stash（确认要一并发布时再加 --allow-dirty）：\n  ${dirty.slice(0, 8).join('\n  ')}`);
    }
    if (!opts.dryRun) {
      if (branch) git(['fetch', 'origin', branch, '--quiet'], { env, allowFail: true });
      const remoteTag = git(['ls-remote', '--tags', 'origin', tag], { env, allowFail: true }).stdout;
      if (remoteTag) {
        throw new Error(opts.tag
          ? `远程已存在标签 ${tag}，无需重复推送。若上次云端构建失败，请到 GitHub Actions → desktop-build 点击 Re-run jobs 重新构建。`
          : `远程已存在标签 ${tag}，请升版本后再发布。`);
      }
      if (opts.tag) {
        const localTag = git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { env, allowFail: true }).status === 0;
        if (!localTag) throw new Error(`本地不存在标签 ${tag}，无法补推；请先用 git fetch --tags 拉取或去掉 --tag 新建发布。`);
      } else {
        const localTag = git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { env, allowFail: true }).status === 0;
        if (localTag) throw new Error(`本地已存在标签 ${tag}，请更换版本号或加 --tag ${tag} 补推该标签。`);
      }
      if (branch) {
        const behind = git(['rev-list', '--count', `HEAD..origin/${branch}`], { env, allowFail: true }).stdout;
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
  process.stdout.write(`  [ok] 版本：${willBump ? `v${currentVersion} → v${targetVersion}（内置插件自动同步）` : `v${targetVersion}（保持当前版本不变）`}\n`);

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

  // 3. Bump version only when explicitly requested (npm `version` lifecycle auto-syncs built-in plugins).
  if (willBump) {
    run('npm', ['version', targetVersion, '--no-git-tag-version', '--allow-same-version=false'], { env });
    process.stdout.write(`[ok] 版本已更新至 v${targetVersion}，内置插件版本已同步\n`);
  }

  if (opts.local) {
    const toolchain = resolveRustToolchain(env);
    if (!toolchain) throw new Error('未检测到 Rust 工具链（cargo / rustc），无法本地构建安装包。');
    const buildEnv = toolchain.env;
    let previousRef = '';
    if (opts.tag) {
      const atTag = git(['rev-parse', 'HEAD'], { env, allowFail: true }).stdout;
      const tagCommit = git(['rev-list', '-n', '1', tag], { env, allowFail: true }).stdout;
      if (atTag && atTag === tagCommit) {
        process.stdout.write(`  [ok] 当前已位于标签 ${tag} 对应提交\n`);
      } else {
        const dirtyLocal = git(['status', '--porcelain'], { env }).stdout.split(/\r?\n/).filter(Boolean);
        if (dirtyLocal.length) throw new Error(`检出标签 ${tag} 前需要先提交或 stash 当前 ${dirtyLocal.length} 项未提交改动。`);
        previousRef = branch || atTag;
        if (!previousRef) throw new Error('无法确定当前分支或提交，不能安全检出标签。');
        run('git', ['switch', '--detach', tag], { env });
        process.stdout.write(`  [ok] 已检出标签 ${tag}（构建完成后自动切回 ${branch || previousRef}）\n`);
      }
    }
    try {
      if (!opts.skipTests) run('npm', ['test'], { env: buildEnv });
      run('npm', ['run', 'build:desktop'], { env: buildEnv });
      const manifestArgs = ['run', 'manifest:desktop'];
      if (opts.baseUrl) manifestArgs.push('--', '--base-url', opts.baseUrl);
      else if (remoteRepo) manifestArgs.push('--', '--base-url', `https://github.com/${remoteRepo}/releases/latest/download`);
      else if (!env.GITHUB_REPOSITORY) {
        throw new Error('本地构建缺少公网下载地址，请传 `--base-url https://…`，或配置 GitHub origin / package.json repository。');
      }
      run('npm', manifestArgs, { env: buildEnv });
    } finally {
      if (previousRef) {
        run('git', ['switch', previousRef], { env });
        process.stdout.write(`[ok] 已切回分支 ${previousRef}\n`);
      }
    }
    const installers = collectInstallers();
    process.stdout.write(`\n[ok] 本地发布包已就绪（v${targetVersion}）：\n`);
    for (const item of installers) process.stdout.write(`  ${item.path} (${(item.sizeBytes / 1024 / 1024).toFixed(1)} MB)\n`);
    process.stdout.write(`  ${path.join(ROOT, 'src-tauri', 'target', 'release', 'bundle', 'desktop-manifest.json')}\n`);
    return 0;
  }

  // 4. Existing tag push (retry a previously unpushed tag without creating commits) OR new release tag.
  if (opts.tag) {
    run('git', ['push', 'origin', tag], { env });
  } else {
    run('git', ['add', 'package.json', 'plugins'], { env });
    const hasStaged = git(['diff', '--cached', '--quiet'], { env, allowFail: true }).status !== 0;
    if (hasStaged) {
      run('git', ['commit', '-m', `chore(release): desktop v${targetVersion}`], { env });
    }
    run('git', ['tag', '-a', tag, '-m', `aimux desktop v${targetVersion}`], { env });
    try {
      if (branch) run('git', ['push', 'origin', `HEAD:${branch}`], { env });
      run('git', ['push', 'origin', tag], { env });
    } catch (err) {
      throw new Error(`${err.message}\n提示：本地提交与标签 ${tag} 已生成，修复网络/权限后可手动执行：git push origin ${branch} && git push origin ${tag}`);
    }
  }

  process.stdout.write(`\n[ok] 已推送 ${tag}，GitHub Actions 正在构建发布 v${targetVersion}：\n`);
  process.stdout.write(`     https://github.com/${remoteRepo}/actions\n`);
  process.stdout.write(`     发布完成后下载页：https://github.com/${remoteRepo}/releases/latest\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    process.stderr.write(`\n[发布中止] ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
