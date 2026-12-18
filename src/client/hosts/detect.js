/**
 * Host detection + capability table.
 *
 * A "host" is an AI coding agent / client. The client never assumes a host;
 * it detects and picks an integration *level*:
 *   level 1 — lifecycle hooks (PreToolUse/PostToolUse/UserPromptSubmit/...)
 *   level 2 — output-only hook / filter
 *   level 3 — none: command wrapper, PATH shim, or HTTP proxy
 *
 * New vendors keep shipping their own clients (Qoder, Kimi, Trae, ...):
 * adding one is a single entry in KNOWN_HOSTS — binaries on PATH,
 * environment markers, and common install directories.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * PATH 目录清单缓存。Windows 上「逐候选 accessSync」探测一个二进制要
 * 目录数 × PATHEXT 扩展数 × 大小写变体 ≈ 上千次系统调用（实测 15 个二进制
 * 共 2.4s，是首页慢的根源），而 readdir 整目录一次仅毫秒级——改为
 * 「列目录 + 内存匹配」。清单按短 TTL 复用：一次渲染里首页与接入矩阵
 * 各跑一次 detectHosts，第二次零成本；渲染间隔超过 TTL 则重新列目录
 * （反正也只要几十毫秒），新装的宿主最多晚 TTL 秒被看到。
 */
const PATH_CACHE_TTL_MS = 5000;
const dirListingCache = new Map(); // dir -> { t, exact:Set, lower:Map<lowercase, actual> }

function dirNames(dir) {
  const hit = dirListingCache.get(dir);
  const now = Date.now();
  if (hit && now - hit.t < PATH_CACHE_TTL_MS) return hit;
  let exact; let lower;
  try {
    const entries = fs.readdirSync(dir);
    exact = new Set(entries);
    lower = new Map();
    for (const n of entries) { const k = n.toLowerCase(); if (!lower.has(k)) lower.set(k, n); }
  } catch {
    exact = new Set(); // 不可读/失效目录按空处理（PATH 里常有已卸载软件的残留项）
    lower = new Map();
  }
  const entry = { t: now, exact, lower };
  dirListingCache.set(dir, entry);
  return entry;
}

export function which(bin, env = process.env) {
  const dirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of dirs) {
    const { exact, lower } = dirNames(dir);
    for (const ext of exts) {
      const name = process.platform === 'win32'
        ? lower.get((bin + ext).toLowerCase())
        : (exact.has(bin + ext) ? bin + ext : null);
      if (!name) continue;
      const candidate = path.join(dir, name);
      try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* next */ }
    }
  }
  return null;
}

function localAppData(env = process.env) {
  return env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

/**
 * fields:
 *   binaries     — looked up on PATH
 *   envVars      — presence => the host is the one running this process
 *   settingsFiles— functions returning candidate settings paths
 *   installDirs  — functions returning candidate install dirs (IDE-style clients)
 *   level        — max integration level
 *   proxyEnv     — env var the host reads for a custom API base URL (level-3 proxy hint)
 */
export const KNOWN_HOSTS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    binaries: ['claude'],
    envVars: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
    settingsFiles: [
      () => path.join(os.homedir(), '.claude', 'settings.json'),
      () => path.join(process.cwd(), '.claude', 'settings.json'),
    ],
    level: 1,
    hookEvents: ['PostToolUse', 'UserPromptSubmit', 'SessionStart'],
    verified: 'hook 实测可用：PostToolUse / UserPromptSubmit / SessionStart / SessionEnd / Stop',
    proxyEnv: 'ANTHROPIC_BASE_URL',
  },
  {
    id: 'codex-cli', label: 'Codex CLI',
    binaries: ['codex'], envVars: ['CODEX_CLI'],
    settingsFiles: [() => path.join(os.homedir(), '.codex', 'config.toml')],
    level: 3, proxyEnv: 'OPENAI_BASE_URL',
  },
  {
    id: 'gemini-cli', label: 'Gemini CLI',
    binaries: ['gemini'], envVars: ['GEMINI_CLI'],
    settingsFiles: [() => path.join(os.homedir(), '.gemini', 'settings.json')],
    level: 3,
  },
  {
    id: 'opencode', label: 'OpenCode',
    binaries: ['opencode'], envVars: ['OPENCODE'],
    level: 3,
  },
  {
    id: 'cursor', label: 'Cursor',
    binaries: ['cursor'], envVars: ['CURSOR_TRACE_ID'],
    installDirs: [
      (env) => path.join(localAppData(env), 'Programs', 'cursor'),
      () => '/Applications/Cursor.app',
    ],
    level: 3,
    // Claude-compatible hook layer (verified in binary): PreToolUse honors
    // updatedInput, SessionStart carries model — full-auto via cursor-hook
    // effects; PostToolUse cannot rewrite output, so it stays level 3.
    hookEvents: ['PreToolUse', 'SessionStart'],
    verified: 'hook 层已在二进制核实（PreToolUse / SessionStart）；SessionEnd 未核实——其会话无结束事件',
  },
  {
    id: 'trae', label: 'Trae',
    binaries: ['trae'], envVars: ['TRAE_TRACE_ID'],
    installDirs: [
      (env) => path.join(localAppData(env), 'Programs', 'Trae'),
      () => '/Applications/Trae.app',
    ],
    level: 3,
    verified: '无 hook 层——走技能引导：用户技能目录 ~/.trae-cn/skills/<name>/SKILL.md（本机已核实，Trae CN）；技能内容由 aimux 烘焙绝对命令，不依赖 PATH',
  },
  {
    id: 'qoder', label: 'Qoder',
    binaries: ['qoder'], envVars: ['QODER'],
    installDirs: [
      (env) => path.join(localAppData(env), 'Programs', 'Qoder'),
      () => '/Applications/Qoder.app',
    ],
    level: 3,
  },
  {
    id: 'kimi', label: 'Kimi CLI',
    binaries: ['kimi'], envVars: ['KIMI_CLI'],
    settingsFiles: [() => path.join(os.homedir(), '.kimi', 'config.toml')],
    level: 3,
    verified: '无可用自动 hook（仅拒绝语义）——走技能引导',
  },
  {
    id: 'qwen-code', label: 'Qwen Code',
    binaries: ['qwen'], envVars: [],
    settingsFiles: [() => path.join(os.homedir(), '.qwen', 'settings.json')],
    level: 3, proxyEnv: 'OPENAI_BASE_URL',
  },
  {
    id: 'zcode', label: 'Z Code',
    binaries: ['zcode'], envVars: [],
    installDirs: [
      (env) => path.join(localAppData(env), 'Programs', 'zcode'),
      (env) => path.join(localAppData(env), 'Programs', 'Z Code'),
      () => '/Applications/Z Code.app',
    ],
    level: 3,
    verified: '本地插件与 SessionStart hook 实测可用；PostToolUse 不能改写输出；Stop 未核实',
  },
  {
    // Desktop client whose agent backend exposes a Claude-compatible hook
    // layer (per-file hooks dir, verified against its official user guide):
    // PreToolUse honors permissionDecision/updatedInput, PostToolUse can
    // replace tool output, SessionStart/SessionEnd both fire. Level 1 — but
    // UserPromptSubmit can only block (allowing-hook stdout is discarded) and
    // SessionStart stdout is ignored, so prompt injection stays skill-steered.
    id: 'atlasbuddy', label: 'AtlasBuddy',
    binaries: ['atlas'], envVars: [],
    settingsFiles: [() => path.join(os.homedir(), '.atlas', 'config.toml')],
    installDirs: [
      (env) => path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'atlasapp'),
      () => path.join(os.homedir(), '.atlas'),
    ],
    level: 1,
    hookEvents: ['PreToolUse', 'PostToolUse', 'SessionStart', 'SessionEnd', 'Stop'],
    verified: 'hook 层已在官方文档核实：PreToolUse 可放行/拒绝/改写输入，PostToolUse 可改写输出，SessionStart/SessionEnd/Stop 均可挂；UserPromptSubmit 只能拦截不能注入（放行时 stdout 被丢弃），SessionStart stdout 被忽略——提示词注入类插件走技能引导',
  },
  {
    id: 'codebuddy', label: 'CodeBuddy',
    binaries: ['codebuddy'], envVars: [],
    level: 3,
  },
  {
    id: 'iflow', label: 'iFlow CLI',
    binaries: ['iflow'], envVars: [],
    settingsFiles: [() => path.join(os.homedir(), '.iflow', 'settings.json')],
    level: 3,
  },
  {
    // DeepSeek has no official coding client; usually reached through a
    // bridge like claude-code-router (`ccr`). Detect the bridge instead.
    id: 'deepseek', label: 'DeepSeek（经 ccr 等桥接）',
    binaries: ['deepseek', 'ccr'], envVars: [],
    settingsFiles: [() => path.join(os.homedir(), '.claude-code-router', 'config.json')],
    level: 3,
  },
  {
    // 虚拟接入面：不对应本机软件——装到 acp 宿主的插件进 ACP 桥中间件链，
    // 对任何经 aimux acp-bridge 驱动的 ACP agent 生效（Gemini CLI / Kimi CLI /
    // Qwen Code / OpenCode 原生；Claude Code 经 claude-agent-acp 适配器）。
    id: 'acp', label: 'ACP 桥（协议中间件）',
    binaries: [], envVars: [],
    level: 1,
    virtual: true,
    verified: '协议层中间件：提示词可改写、权限可拦、事件流全量；模型消费的上下文仍在 agent 进程内部（压缩主战场不动）',
  },
];

/** Normalize an install dir / shortcut name for fuzzy host matching. */
function normName(s) {
  return String(s).toLowerCase().replace(/\.(lnk|exe|cmd|app)$/i, '').replace(/[\s_-]+/g, '');
}

/** host-id -> alias set used by the broad directory scans. */
const INSTALL_ALIASES = {
  trae: ['trae', 'traecn', 'trae国际版'],
  qoder: ['qoder'],
  cursor: ['cursor'],
  zcode: ['zcode', 'z码'],
  windsurf: ['windsurf'],
  zed: ['zed'],
  kimi: ['kimi'],
  'qwen-code': ['qwen', 'qwencode'],
  deepseek: ['deepseek', 'claudecoderouter', 'ccr'],
  codebuddy: ['codebuddy', 'codebuddyide'],
  atlasbuddy: ['atlasbuddy', 'atlasapp'],
  iflow: ['iflow'],
  'codex-cli': ['codex'],
  'gemini-cli': ['gemini', 'geminicli'],
  opencode: ['opencode'],
};

function dirChildren(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/**
 * Broad scans for IDE-style clients that install outside PATH:
 *   - %LOCALAPPDATA%\Programs\* and Program Files*
 *   - Start Menu shortcuts (roaming + all-users)
 *   - npm global bin (%APPDATA%\npm) for CLI-style tools
 * @returns Map<hostId, locationString>
 */
export function scanInstallLocations(env = process.env) {
  const found = new Map();
  const match = (name, location) => {
    const n = normName(name);
    for (const [hostId, aliases] of Object.entries(INSTALL_ALIASES)) {
      if (found.has(hostId)) continue;
      if (aliases.some((a) => n === normName(a) || n.startsWith(normName(a)))) found.set(hostId, location);
    }
  };

  const dirs = [];
  if (process.platform === 'win32') {
    dirs.push(
      path.join(localAppData(env), 'Programs'),
      ...(env['ProgramFiles'] ? [env['ProgramFiles']] : ['C:\\Program Files']),
      ...(env['ProgramFiles(x86)'] ? [env['ProgramFiles(x86)']] : ['C:\\Program Files (x86)']),
      path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    );
    const npmGlobal = path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'npm');
    for (const f of dirChildren(npmGlobal)) match(f, path.join(npmGlobal, f));
  } else if (process.platform === 'darwin') {
    dirs.push('/Applications', path.join(os.homedir(), 'Applications'));
  } else {
    dirs.push('/usr/share/applications', path.join(os.homedir(), '.local', 'share', 'applications'), '/opt');
  }

  for (const dir of dirs) {
    for (const child of dirChildren(dir)) match(child, path.join(dir, child));
  }
  return found;
}


export function detectHosts(env = process.env) {
  const locations = scanInstallLocations(env);
  const results = [];
  for (const h of KNOWN_HOSTS) {
    const binary = h.binaries.map((b) => which(b, env)).find(Boolean) || null;
    const running = h.envVars.some((v) => env[v]);
    const settingsFiles = (h.settingsFiles || []).map((f) => f()).filter((f) => f && fs.existsSync(f));
    const installDirs = (h.installDirs || []).map((f) => f(env)).filter((d) => d && fs.existsSync(d));
    const scanned = locations.get(h.id) || null;
    const installed = Boolean(binary || settingsFiles.length || installDirs.length || scanned || running);
    if (installed) {
      results.push({
        host: h.id, label: h.label, level: h.level, running, binary,
        settingsFiles, installDirs: scanned ? [...installDirs, scanned] : installDirs,
        hookEvents: h.hookEvents || [], proxyEnv: h.proxyEnv || null, verified: h.verified || '',
      });
    }
  }
  return results;
}

/** All known hosts, annotated with detection status (for the UI table). */
export function listAllHosts(env = process.env) {
  const detected = new Map(detectHosts(env).map((d) => [d.host, d]));
  return KNOWN_HOSTS.map((h) => detected.get(h.id) || (h.virtual
    ? {
      // 虚拟接入面（ACP 桥）无需检测：桥是 aimux 自己的进程，永远可用——
      // 标 notDetected 会让它从安装对话框与接入矩阵里消失。
      host: h.id, label: h.label, level: h.level, running: false, virtual: true,
      settingsFiles: [], installDirs: [], hookEvents: h.hookEvents || [], proxyEnv: h.proxyEnv || null, verified: h.verified || '',
    }
    : {
      host: h.id, label: h.label, level: h.level, running: false, notDetected: true,
      settingsFiles: [], installDirs: [], hookEvents: h.hookEvents || [], proxyEnv: h.proxyEnv || null, verified: h.verified || '',
    }));
}

export function hostInfo(hostId) {
  return KNOWN_HOSTS.find((h) => h.id === hostId) || { id: hostId, label: hostId, level: 3, hookEvents: [] };
}

/**
 * What it takes for a fresh install to take effect on each host — shown in
 * the install dialog and appended to install notes, so "do I need to
 * restart?" is answered where the action happens. Behavior updates after
 * that are hot everywhere: every trigger re-executes `aimux run` afresh.
 */
const ACTIVATION = {
  'claude-code': '生效条件：较新版 Claude Code 会提示审核后即时生效，旧版需新会话；之后插件行为更新无需重启。',
  zcode: '生效条件：需完全重启 Z Code 一次（插件注册在启动时读取）；之后技能与行为更新新会话即生效。',
  cursor: '生效条件：新对话即可，一般无需重启应用；之后行为更新即时生效。',
  kimi: '生效条件：重启 kimi 后生效（CLI 每次启动即新会话）。',
  atlasbuddy: '生效条件：新会话生效（hook 文件在会话启动时读取，客户端内 /hooks 可热重载）；之后插件行为更新即时生效。',
  acp: '生效条件：桥进程下次启动即生效（中间件链在桥启动时读取安装记录）；还没把桥接进客户端的话先跑 aimux acp-setup。',
  generic: '生效条件：新开终端（PATH 一次性写入）；之后命令行触发全部即时生效。',
};

export function activationNote(hostId) {
  return ACTIVATION[hostId]
    || '生效条件：新会话/新终端生效；之后插件行为更新即时生效（每次触发都重新执行 aimux）。';
}

/** Requested level clamped to what the host supports. */
export function chooseLevel(hostId, requested = 'auto') {
  const supported = hostInfo(hostId).level;
  if (requested === 'auto' || requested == null) return supported;
  const n = Number(requested);
  return [1, 2, 3].includes(n) ? Math.min(n, supported) : supported;
}
