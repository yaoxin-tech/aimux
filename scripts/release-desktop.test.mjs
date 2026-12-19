import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isRetryableNetworkError,
  parseReleaseArgs,
  resolveTargetVersion,
  runWithRetry,
} from './release-desktop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

test('parseReleaseArgs keeps current version by default and rejects duplicate or unknown specs', () => {
  assert.equal(parseReleaseArgs([]).spec, '');
  assert.equal(parseReleaseArgs(['--local']).spec, '');
  assert.equal(parseReleaseArgs(['patch']).spec, 'patch');
  assert.equal(parseReleaseArgs(['minor']).spec, 'minor');
  assert.equal(parseReleaseArgs(['0.8.0', '--yes', '--dry-run']).spec, '0.8.0');
  const local = parseReleaseArgs(['--local', '--no-bump']);
  assert.equal(local.local, true);
  assert.equal(local.spec, '');
  assert.throws(() => parseReleaseArgs(['--no-bump', 'patch']), /不能同时使用/);
  assert.throws(() => parseReleaseArgs(['--tag', 'desktop-v0.6.0', 'patch']), /不能与版本递增/);
  assert.throws(() => parseReleaseArgs(['--branch', '-x']), /非法分支名/);
  assert.throws(() => parseReleaseArgs(['--tag', 'v1.0']), /非法发布标签/);
  const targeted = parseReleaseArgs(['--local', '--tag', 'desktop-v0.6.0', '--branch', 'main']);
  assert.equal(targeted.tag, 'desktop-v0.6.0');
  assert.equal(targeted.branch, 'main');
  assert.equal(targeted.spec, '');
  assert.throws(() => parseReleaseArgs(['patch', 'major']), /仅支持一个/);
  assert.throws(() => parseReleaseArgs(['1.2']), /无法识别/);
});

test('resolveTargetVersion auto-increments without manual typing and enforces ordering', () => {
  assert.equal(resolveTargetVersion('0.6.0', 'patch'), '0.6.1');
  assert.equal(resolveTargetVersion('0.6.0', 'minor'), '0.7.0');
  assert.equal(resolveTargetVersion('0.6.0', 'major'), '1.0.0');
  assert.equal(resolveTargetVersion('0.6.0', '0.6.5'), '0.6.5');
  assert.throws(() => resolveTargetVersion('0.6.0', '0.6.0'), /必须大于/);
  assert.throws(() => resolveTargetVersion('0.6.0', '0.5.9'), /必须大于/);
  assert.throws(() => resolveTargetVersion('invalid', 'patch'), /合法 semver/);
});

test('release CLI --help works and dry-run safely refuses non-git directory without writing files', () => {
  const help = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--help'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /无需本地编译 Rust/);

  const dry = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--dry-run', '--allow-dirty'], { cwd: ROOT, encoding: 'utf8' });
  if (dry.status !== 0) {
    assert.match(dry.stderr, /不是 Git 仓库|未配置 git 远程|还没有任何提交/);
  } else {
    assert.match(dry.stdout, /\[dry-run\] 体检通过，未修改任何文件/);
  }
});

test('release CLI refuses an initialized repo with zero commits using actionable guidance', (t) => {
  if (spawnSync('git', ['--version']).status !== 0) {
    t.skip('git is not installed');
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-release-empty-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'aimux', version: '0.1.0' }, null, 2));
  git(tmp, ['init']);
  git(tmp, ['remote', 'add', 'origin', 'https://github.com/acme/aimux.git']);

  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-desktop.mjs'), '--dry-run'], { cwd: tmp, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /还没有任何提交/);
  assert.match(res.stderr, /git commit -m "chore: initial commit"/);
  assert.doesNotMatch(res.stderr, /ambiguous argument 'HEAD'/);
});

test('one-command release bumps patch, syncs plugins, commits, tags and pushes in an isolated repo', (t) => {
  if (spawnSync('git', ['--version']).status !== 0) {
    t.skip('git is not installed');
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-release-e2e-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const remote = path.join(tmp, 'remote.git').replace(/\\/g, '/');
  const repo = path.join(tmp, 'repo');
  git(tmp, ['init', '--bare', remote]);
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src', 'client', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'plugins', 'demo'), { recursive: true });

  for (const file of ['release-desktop.mjs', 'desktop.mjs', 'sync-plugin-versions.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(repo, 'scripts', file));
  }
  for (const file of ['desktopUpdate.js', 'semver.js']) {
    fs.copyFileSync(path.join(ROOT, 'src', 'client', 'lib', file), path.join(repo, 'src', 'client', 'lib', file));
  }
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({
    name: 'aimux',
    version: '0.1.0',
    type: 'module',
    scripts: { version: 'node scripts/sync-plugin-versions.mjs' },
  }, null, 2));
  fs.writeFileSync(path.join(repo, 'plugins', 'demo', 'plugin.json'), JSON.stringify({ id: 'demo', version: '0.0.9' }, null, 2));

  git(repo, ['init']);
  git(repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(repo, ['config', 'user.name', 'Release Test']);
  git(repo, ['config', 'user.email', 'release-test@example.invalid']);
  git(repo, ['remote', 'add', 'origin', 'https://github.com/acme/aimux.git']);
  // Redirect GitHub URL to the local bare repo without touching global git config.
  git(repo, ['config', `url.${remote}.insteadOf`, 'https://github.com/acme/aimux.git']);
  git(repo, ['add', '.']);
  git(repo, ['commit', '-m', 'init']);
  git(repo, ['push', '-u', 'origin', 'main']);

  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const dry = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--dry-run'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /v0\.1\.0（保持当前版本不变）/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, '0.1.0');

  // Default run publishes the CURRENT version without bumping.
  const keepRelease = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(keepRelease.status, 0, keepRelease.stderr);
  const keptPkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  assert.equal(keptPkg.version, '0.1.0');
  assert.equal(keptPkg.repository, 'github:acme/aimux');
  assert.equal(git(repo, ['status', '--porcelain']), '');
  assert.match(git(remote, ['tag']), /desktop-v0\.1\.0/);
  const firstTagCommit = git(remote, ['rev-list', '-n', '1', 'desktop-v0.1.0']);

  // Re-running the same version overwrites the existing local & remote tag with the current commit.
  fs.writeFileSync(path.join(repo, 'feature.txt'), 'same version, new build\n');
  git(repo, ['add', 'feature.txt']);
  git(repo, ['commit', '-m', 'feat: update without bump']);
  const repeat = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stdout, /标签 desktop-v0\.1\.0 已存在/);
  assert.match(repeat.stdout, /已覆盖远程同名标签/);
  assert.match(repeat.stdout, /本地制品目录：/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, '0.1.0');
  const overwrittenTagCommit = git(remote, ['rev-list', '-n', '1', 'desktop-v0.1.0']);
  assert.notEqual(overwrittenTagCommit, firstTagCommit);
  assert.equal(overwrittenTagCommit, git(repo, ['rev-parse', 'HEAD']));

  // Explicit bump spec increments once and syncs built-in plugins.
  const release = spawnSync(process.execPath, ['scripts/release-desktop.mjs', 'patch', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(release.status, 0, release.stderr);
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(repo, 'plugins', 'demo', 'plugin.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.1');
  assert.equal(plugin.version, '0.1.1');
  assert.equal(git(repo, ['log', '-1', '--pretty=%s']), 'chore(release): desktop v0.1.1');
  assert.equal(git(repo, ['status', '--porcelain']), '');
  assert.match(git(remote, ['tag']), /desktop-v0\.1\.1/);

  // --branch switches to the requested branch before bumping and publishing.
  git(repo, ['branch', 'release']);
  const branched = spawnSync(process.execPath, ['scripts/release-desktop.mjs', 'patch', '--branch', 'release', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(branched.status, 0, branched.stderr);
  assert.equal(git(repo, ['symbolic-ref', '--short', 'HEAD']), 'release');
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, '0.1.2');
  assert.match(git(remote, ['tag']), /desktop-v0\.1\.2/);

  // --tag pushes an existing local tag without creating a commit; overwrites if already on remote.
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')), version: '0.1.3' }, null, 2));
  git(repo, ['add', 'package.json']);
  git(repo, ['commit', '-m', 'chore(release): desktop v0.1.3']);
  git(repo, ['tag', '-a', 'desktop-v0.1.3', '-m', 'manual tag']);
  const commitsBefore = git(repo, ['rev-list', '--count', 'HEAD']);
  const pushedTag = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--tag', 'desktop-v0.1.3', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(pushedTag.status, 0, pushedTag.stderr);
  assert.equal(git(repo, ['rev-list', '--count', 'HEAD']), commitsBefore);
  assert.match(git(remote, ['tag']), /desktop-v0\.1\.3/);

  const dupTag = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--tag', 'desktop-v0.1.3', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(dupTag.status, 0, dupTag.stderr);
  assert.match(dupTag.stdout, /已覆盖远程同名标签/);
  assert.equal(git(repo, ['rev-list', '--count', 'HEAD']), commitsBefore);
});

test('isRetryableNetworkError distinguishes transient GitHub network failures from fatal errors', () => {
  assert.equal(isRetryableNetworkError("fatal: unable to access 'https://github.com/acme/aimux.git/': Failed to connect to github.com port 443 after 21057 ms: Timed out"), true);
  assert.equal(isRetryableNetworkError('fatal: unable to access: Could not resolve host: github.com'), true);
  assert.equal(isRetryableNetworkError('schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092013) - SSL/TLS error'), true);
  assert.equal(isRetryableNetworkError('error: RPC failed; curl 18 transfer closed with outstanding read data remaining\nfatal: early EOF'), true);
  assert.equal(isRetryableNetworkError('remote: Repository not found.\nfatal: repository not found'), false);
  assert.equal(isRetryableNetworkError('remote: Permission denied (publickey).\nfatal: Authentication failed'), false);
  assert.equal(isRetryableNetworkError('! [rejected]        main -> main (non-fast-forward)'), false);
  assert.equal(isRetryableNetworkError("fatal: couldn't find remote ref no-such-branch"), false);
});

test('runWithRetry retries transient network errors and stops immediately on fatal errors', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-retry-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const counterFile = path.join(tmp, 'count.txt');
  const flakyScript = [
    "const fs=require('node:fs');",
    "const f=process.argv[1];",
    "const n=Number(fs.existsSync(f)?fs.readFileSync(f,'utf8'):'0')+1;",
    "fs.writeFileSync(f,String(n));",
    "if(n<3){console.error('fatal: unable to access: Could not resolve host: github.com');process.exit(128);}",
    "console.log('pushed');",
  ].join('');
  const logs = [];
  const delays = [];
  const res = runWithRetry(process.execPath, ['-e', flakyScript, counterFile], {}, {
    maxAttempts: 3,
    sleep: (ms) => delays.push(ms),
    log: (line) => logs.push(line),
  });
  assert.equal(res.stdout, 'pushed');
  assert.equal(fs.readFileSync(counterFile, 'utf8'), '3');
  assert.deepEqual(delays, [2000, 4000]);
  assert.equal(logs.length, 2);

  fs.writeFileSync(counterFile, '0');
  const fatalScript = [
    "const fs=require('node:fs');",
    "const f=process.argv[1];",
    "fs.writeFileSync(f,'1');",
    "console.error('remote: Permission denied (publickey).\\nfatal: Authentication failed');",
    "process.exit(128);",
  ].join('');
  assert.throws(() => runWithRetry(process.execPath, ['-e', fatalScript, counterFile], {}, {
    maxAttempts: 3,
    sleep: () => { throw new Error('must not sleep on fatal errors'); },
    log: () => {},
  }), /Authentication failed/);
  assert.equal(fs.readFileSync(counterFile, 'utf8'), '1');
});
