/**
 * 客户端自更新：版本检查（可配 registry + dist-tag 通道）、安装方式识别、
 * npm 全局更新执行、CHANGELOG 更新说明抓取。CLI 与 dashboard 共用这一份，
 * 保证两处给出的提示与行为一致。全部离线容错——任何网络失败只是"本次没有
 * 更新提示"，绝不抛出。
 */

import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isNewer } from './semver.js';

export { isNewer };

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** 客户端当前版本（单一事实来源：包根 package.json）。 */
export const CLIENT_VERSION = JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';

/** 自更新检查源：可配 registry（公共 npm / 内网私有镜像）+ dist-tag 通道。 */
export function updateSourceOf(clientConfig) {
  const base = String(clientConfig?.updates?.registryUrl || DEFAULT_REGISTRY).trim().replace(/\/+$/, '');
  const tag = String(clientConfig?.updates?.channel || 'latest').trim() || 'latest';
  return { base, tag };
}

/**
 * 运行形态识别：
 * - `desktop`：Tauri 桌面安装版（由桌面壳注入 AIMUX_DESKTOP_SHELL=1，或代码位于
 *   `<install>/resources/aimux/` 下），通过 GitHub Releases / 桌面安装包升级；
 * - `npm`：npm 全局安装（代码在 node_modules 里），可用 `npm i -g` 自我更新；
 * - `source`：源码目录运行，只能用 git pull 更新。
 */
export function installMethodOf(env = process.env, moduleUrl = import.meta.url) {
  if (String(env?.AIMUX_DESKTOP_SHELL || '').trim() === '1') return 'desktop';
  const filePath = fileURLToPath(moduleUrl);
  if (/node_modules/i.test(filePath)) return 'npm';
  if (/[\\/]resources[\\/]aimux[\\/]/i.test(filePath)) return 'desktop';
  return 'source';
}

/** 与检查源、安装方式一致的更新命令提示（桌面安装版不走 CLI 命令更新）。 */
export function selfUpdateCommand(clientConfig, method = installMethodOf()) {
  if (method === 'desktop') return '';
  if (method !== 'npm') return 'git pull（源码目录运行）';
  const { base, tag } = updateSourceOf(clientConfig);
  if (tag !== 'latest') return `npm i -g aimux@${tag}`;
  return base && base !== DEFAULT_REGISTRY ? `npm i -g aimux --registry=${base}` : 'npm i -g aimux';
}

/** 查询通道最新版本号；任何失败返回 null（离线、registry 不可达、响应非法）。 */
export function fetchLatestVersion({ base, tag, timeoutMs = 2500 } = {}) {
  return new Promise((resolve) => {
    const url = `${String(base || DEFAULT_REGISTRY).replace(/\/+$/, '')}/aimux/${encodeURIComponent(tag || 'latest')}`;
    const req = https.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
      let buf = '';
      res.on('data', (c) => { if (buf.length < 1024 * 1024) buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf).version || null); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

/**
 * 抓取指定版本的更新说明：公共源走 unpkg 的 CHANGELOG.md（私有 registry
 * 没有统一的文件服务约定，调用方应跳过）。失败返回 []。
 */
export function fetchReleaseNotes({ version, timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    const req = https.get(`https://unpkg.com/aimux@${encodeURIComponent(version)}/CHANGELOG.md`, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); resolve([]); return; }
      let buf = '';
      res.on('data', (c) => { if (buf.length < 256 * 1024) buf += c; });
      res.on('end', () => resolve(parseChangelogSection(buf, version)));
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
  });
}

/** 从 keepachangelog 风格 CHANGELOG.md 提取某版本小节的要点行（最多 6 条）。 */
export function parseChangelogSection(text, version) {
  const lines = String(text || '').split(/\r?\n/);
  const head = new RegExp(`^##\\s+\\[?${String(version).replace(/\./g, '\\.')}\\]?`);
  let inSection = false;
  const out = [];
  for (const line of lines) {
    if (/^##\s/.test(line)) {
      if (inSection) break;
      if (head.test(line)) inSection = true;
      continue;
    }
    if (!inSection) continue;
    const m = line.match(/^\s*[-*]\s+(.+)$/);
    if (m && out.length < 6) out.push(m[1].trim());
  }
  return out;
}

/** 读取随包分发的 CHANGELOG.md 中当前版本的更新要点（桌面端离线「本次更新内容」用）。 */
export function readBundledReleaseNotes(version) {
  try {
    const text = fs.readFileSync(path.join(PACKAGE_ROOT, 'CHANGELOG.md'), 'utf8');
    const notes = parseChangelogSection(text, version);
    if (notes.length) return notes;
    return parseChangelogSection(text, '未发布');
  } catch {
    return [];
  }
}

/** 执行 npm 全局更新（Windows 下 npm 是 npm.cmd）。返回 {ok, tail, error}，不抛。 */
export function runNpmUpdate({ base, tag } = {}) {
  return new Promise((resolve) => {
    const args = ['i', '-g', `aimux@${tag || 'latest'}`];
    if (base && base !== DEFAULT_REGISTRY) args.push(`--registry=${base}`);
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    let child;
    try {
      child = spawn(npmCmd, args, { windowsHide: true });
    } catch (err) {
      resolve({ ok: false, error: String(err?.message || err), tail: '' });
      return;
    }
    let tail = '';
    const cap = (c) => { tail = (tail + String(c)).slice(-4000); };
    child.stdout.on('data', cap);
    child.stderr.on('data', cap);
    child.on('error', (err) => resolve({
      ok: false, tail: tail.trim(),
      error: err.code === 'ENOENT' ? '未找到 npm——请确认 Node.js/npm 已安装且在 PATH 中' : String(err.message || err),
    }));
    child.on('close', (code) => resolve({
      ok: code === 0, tail: tail.trim(),
      error: code === 0 ? null : `npm 退出码 ${code}`,
    }));
  });
}
