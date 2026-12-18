import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseReleaseArgs,
  resolveTargetVersion,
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

  const dry = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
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

  // Re-running the same version must refuse instead of silently bumping or overwriting.
  const repeat = spawnSync(process.execPath, ['scripts/release-desktop.mjs', '--yes'], { cwd: repo, env, encoding: 'utf8' });
  assert.notEqual(repeat.status, 0);
  assert.match(repeat.stderr, /已存在标签 desktop-v0\.1\.0/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, '0.1.0');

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

  // --tag pushes an existing local tag without creating a commit; refuses if already on remote.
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
  assert.notEqual(dupTag.status, 0);
  assert.match(dupTag.stderr, /远程已存在标签 desktop-v0\.1\.3/);
});
