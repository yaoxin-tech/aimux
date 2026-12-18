import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE_DIR = path.join(ROOT, 'src-tauri', 'target', 'release', 'bundle');

function logStep(message) {
  process.stdout.write(`\n==> ${message}\n`);
}

function logOk(message) {
  process.stdout.write(`[ok] ${message}\n`);
}

function logFail(message) {
  process.stderr.write(`[失败] ${message}\n`);
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`命令执行失败（退出码 ${result.status ?? 'unknown'}）：${command} ${args.join(' ')}`);
  }
}

function capture(command, args, env = process.env) {
  const result = spawnSync(command, args, { encoding: 'utf8', env, windowsHide: true });
  if (result.error || result.status !== 0) return null;
  return String(result.stdout || '').trim();
}

/**
 * Locate cargo on PATH, falling back to the standard rustup per-user directory
 * without touching the machine/user PATH registry. Returns an env object whose
 * PATH includes the cargo directory for child processes in this session only.
 */
export function resolveRustToolchain(env = process.env, platform = process.platform) {
  const exe = platform === 'win32' ? 'cargo.exe' : 'cargo';
  const version = capture(exe, ['--version'], env);
  if (version) {
    return { cargo: exe, cargoVersion: version, rustcVersion: capture('rustc', ['--version'], env) || '', env };
  }

  const home = env.USERPROFILE || env.HOME;
  if (home) {
    const cargoHome = path.join(home, '.cargo', 'bin');
    const candidate = path.join(cargoHome, exe);
    if (fs.existsSync(candidate)) {
      const sep = platform === 'win32' ? ';' : ':';
      const nextEnv = { ...env, PATH: `${cargoHome}${sep}${env.PATH || ''}` };
      const fallbackVersion = capture(candidate, ['--version'], nextEnv);
      if (fallbackVersion) {
        return {
          cargo: candidate,
          cargoVersion: fallbackVersion,
          rustcVersion: capture('rustc', ['--version'], nextEnv) || '',
          env: nextEnv,
        };
      }
    }
  }
  return null;
}

export function checkMsvcHost(rustcVerbose, platform = process.platform) {
  if (platform !== 'win32' || !rustcVerbose) return { ok: true, host: '' };
  const match = rustcVerbose.match(/^host:\s*(\S+)/m);
  const host = match ? match[1] : '';
  if (host && !host.endsWith('pc-windows-msvc')) {
    return { ok: false, host };
  }
  return { ok: true, host };
}

/** Collect produced installer files with sizes for the final summary. */
export function collectInstallers(bundleDir = BUNDLE_DIR) {
  const found = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(exe|msi|dmg|AppImage|deb)$/i.test(entry.name)) {
        found.push({ path: full, sizeBytes: fs.statSync(full).size });
      }
    }
  };
  for (const sub of ['nsis', 'msi', 'dmg', 'appimage', 'deb']) walk(path.join(bundleDir, sub));
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

function ensureDependencies(env) {
  if (!fs.existsSync(path.join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'package.json'))) {
    logStep('首次运行：安装根目录开发依赖（@tauri-apps/cli）');
    runCommand('npm', ['install', '--no-audit', '--no-fund'], { env });
  }
  if (!fs.existsSync(path.join(ROOT, 'ui', 'node_modules', 'vite', 'package.json'))) {
    logStep('首次运行：安装管理端前端依赖（ui/）');
    try {
      runCommand('npm', ['--prefix', 'ui', 'ci', '--no-audit', '--no-fund'], { env });
    } catch {
      runCommand('npm', ['--prefix', 'ui', 'install', '--no-audit', '--no-fund'], { env });
    }
  }
}

function printRustInstallHelp() {
  logFail('未检测到 Rust 工具链（cargo / rustc）。');
  process.stderr.write([
    '请先安装以下两个组件（安装后重新打开终端）：',
    '  1. Visual Studio Build Tools（勾选「使用 C++ 的桌面开发」）',
    '     https://aka.ms/vs/17/release/vs_BuildTools.exe',
    '  2. Rust（x86_64-pc-windows-msvc）',
    '     https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe',
    '详细说明见 docs/desktop.md。',
    '',
  ].join('\n'));
}

function printUsage() {
  process.stdout.write([
    '用法：',
    '  dev-desktop.cmd                 一键启动本地桌面调试窗口',
    '  build-desktop.cmd               一键跑测试并打包 Windows 安装包',
    '  build-desktop.cmd --skip-tests  跳过测试直接打包',
    '',
  ].join('\n'));
}

export async function isAimuxUp(port = 4783) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/dashboard/overview`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.ok === true;
  } catch {
    return false;
  }
}

async function startDevBackend(env) {
  if (await isAimuxUp(4783)) {
    logOk('复用已在 http://127.0.0.1:4783 运行的本地服务');
    return null;
  }
  logStep('先启动本地管理后端（127.0.0.1:4783），Rust 编译期间页面接口即可用');
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'aimux.js'), 'dashboard', '--port', '4783', '--no-open'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  };
  process.once('exit', stop);

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error('本地服务启动失败：若提示 dashboard disabled，请检查 $AIMUX_HOME/config.json 的 dashboard.enabled');
    }
    if (await isAimuxUp(4783)) {
      logOk('本地服务已就绪：http://127.0.0.1:4783');
      return () => {
        process.removeListener('exit', stop);
        stop();
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  stop();
  throw new Error('等待本地服务 127.0.0.1:4783 就绪超时');
}

export async function main(argv = process.argv.slice(2)) {
  const mode = argv[0] || 'dev';
  if (argv.includes('--help') || argv.includes('-h')) {
    printUsage();
    return 0;
  }
  if (mode !== 'dev' && mode !== 'build') {
    printUsage();
    return 2;
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 18) {
    logFail(`需要 Node.js >= 18，当前为 ${process.version}`);
    return 1;
  }

  const toolchain = resolveRustToolchain();
  if (!toolchain) {
    printRustInstallHelp();
    return 1;
  }
  logOk(`${toolchain.cargoVersion} (${toolchain.rustcVersion || 'rustc'})`);

  const verbose = capture('rustc', ['-vV'], toolchain.env);
  const msvc = checkMsvcHost(verbose);
  if (!msvc.ok) {
    logFail(`当前 Rust 宿主工具链为 ${msvc.host}，Tauri 在 Windows 需要 MSVC 工具链。`);
    process.stderr.write('请执行：rustup toolchain install stable-x86_64-pc-windows-msvc && rustup default stable-x86_64-pc-windows-msvc\n');
    return 1;
  }

  try {
    ensureDependencies(toolchain.env);

    if (mode === 'dev') {
      const stopBackend = await startDevBackend(toolchain.env);
      try {
        logStep('启动 Vite 热更新与 Tauri 原生窗口（首次编译 Rust 依赖需要几分钟，请留意 cargo 输出）');
        runCommand('npm', ['run', 'dev:desktop'], { env: toolchain.env });
      } finally {
        stopBackend?.();
      }
      return 0;
    }

    if (!argv.includes('--skip-tests')) {
      logStep('打包前运行全量测试（可用 --skip-tests 跳过）');
      runCommand('npm', ['test'], { env: toolchain.env });
    }

    logStep('构建前端、暂存运行时并编译 Tauri 安装包（首次编译 Rust 依赖耗时较长）');
    runCommand('npm', ['run', 'build:desktop'], { env: toolchain.env });

    const installers = collectInstallers();
    logOk('打包完成');
    if (installers.length) {
      for (const file of installers) {
        const mb = (file.sizeBytes / (1024 * 1024)).toFixed(1);
        process.stdout.write(`  ${file.path} (${mb} MB)\n`);
      }
    } else {
      process.stdout.write(`  产物目录：${BUNDLE_DIR}\n`);
    }
    return 0;
  } catch (err) {
    logFail(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    logFail(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
