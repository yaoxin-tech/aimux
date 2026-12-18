/**
 * `aimux acp-setup` — 把 aimux 的 ACP 桥注册进 ACP 客户端，以及面板的
 * 「ACP 桥 → 接入客户端」管理面共用的登记逻辑。
 *
 * ACP 里由客户端（编辑器）启动 agent 进程，所以桥要进入链路，客户端必须把
 * agent 命令指向 `aimux acp-bridge -- <真agent>`。登记/更新/移除都写前自动
 * 备份；移除只动 args 里含 acp-bridge 的条目，用户手写的条目绝不碰。
 *
 * 目前实现 Zed（agent_servers，2026 文档格式：{type:'custom', command, args}）；
 * 其它客户端（JetBrains、VS Code 桥扩展）格式各异且未核实，给手工指引。
 *
 * 导出的 register/update/remove/list 函数同时被 CLI（acpSetup）与面板 API
 * （/api/acp/*）调用——行为只有一种实现。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AIMUX_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'aimux.js');

/** 面板/CLI 都允许的条目名字符集（手写怪异名字的条目只显示、不给按钮）。 */
export const ENTRY_NAME_RE = /^[A-Za-z0-9:._-]{1,64}$/;

export function zedSettingsPath(env = process.env) {
  return process.platform === 'win32'
    ? path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Zed', 'settings.json')
    : path.join(os.homedir(), '.config', 'zed', 'settings.json');
}

/** JetBrains IDE 的 ACP 配置文件（agent_servers 格式与 Zed 相同）。 */
export function jetbrainsSettingsPath() {
  return path.join(os.homedir(), '.jetbrains', 'acp.json');
}

/**
 * 可登记的 ACP 客户端。格式核实口径写进 note，面板如实展示。
 * settingsPath 是函数以便测试注入环境。
 */
export const ACP_CLIENTS = {
  zed: { id: 'zed', label: 'Zed', settingsPath: zedSettingsPath, note: '官方 ACP 发起方（格式已核实）' },
  jetbrains: {
    id: 'jetbrains', label: 'JetBrains IDE', settingsPath: jetbrainsSettingsPath,
    note: '~/.jetbrains/acp.json，agent_servers 格式同 Zed（kimi-cli 官方 README 示例格式，未经实机核实）',
  },
};

/**
 * agent 预设目录：登记时可一键填入的「真 agent 命令」。command 为空的表示
 * 该 agent 不适合/未见 ACP stdio 支持（原因写在 note），只做诚实展示。
 * 核实来源同样写进 verified——预设命令照官方文档，不是猜的。
 */
export const AGENT_PRESETS = [
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini --acp', bin: 'gemini', verified: '官方文档', note: '原生 ACP' },
  { id: 'kimi', label: 'Kimi CLI', command: 'kimi acp', bin: 'kimi', verified: '官方 README', note: '原生 ACP；需先在终端跑一次 kimi 并 /login 完成登录' },
  { id: 'claude-code', label: 'Claude Code', command: 'claude-agent-acp', bin: 'claude-agent-acp', verified: 'npm claude-agent-acp', note: '官方适配器（Claude Agent SDK）；未装则 npm i -g claude-agent-acp，或把命令改为 npx -y claude-agent-acp' },
  { id: 'codex', label: 'Codex CLI', command: 'codex-acp', bin: 'codex-acp', verified: 'npm codex-acp（社区适配器）', note: '社区适配器；未装则 npm i -g codex-acp' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode acp', bin: 'opencode', verified: '官方文档', note: '原生 ACP' },
  { id: 'qwen', label: 'Qwen Code', command: '', bin: 'qwen', verified: '', note: '其 ACP 是 HTTP+SSE（qwen serve 守护进程），不是 stdio——stdio 桥包不住，暂不支持', unsupported: true },
  { id: 'zcode', label: 'Z Code', command: '', bin: 'zcode', verified: '', note: '未见 ACP 支持——Z Code 走 aimux 原生插件接入（比桥更深），无需登记', unsupported: true },
  { id: 'copilot', label: 'Copilot CLI', command: '', bin: 'copilot', verified: '', note: 'README 未见 ACP 说明，未核实', unsupported: true },
];

function readJson(file) {
  try { return { config: JSON.parse(fs.readFileSync(file, 'utf8')), existed: true }; }
  catch (err) { return err.code === 'ENOENT' ? { config: {}, existed: false } : { error: err.message }; }
}

function writeJson(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

function backup(file) {
  try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* 没有可备份的 */ }
}

/** 我们写的条目长这样：args 里带 acp-bridge 的即 aimux 桥。 */
export function isAimuxBridgeEntry(v) {
  const args = Array.isArray(v?.args) ? v.args : (Array.isArray(v?.command?.args) ? v.command.args : []);
  return args.some((a) => String(a).includes('acp-bridge'));
}

/** 从桥条目还原 agent argv（'--' 之后的部分）；不是桥条目返回 null。 */
export function parseBridgeEntry(v) {
  if (!isAimuxBridgeEntry(v)) return null;
  const args = (Array.isArray(v?.args) ? v.args : []).map(String);
  const i = args.indexOf('--');
  return i >= 0 ? args.slice(i + 1) : [];
}

export function bridgeEntry(agentArgv) {
  return {
    type: 'custom',
    command: process.execPath,
    args: [AIMUX_BIN, 'acp-bridge', '--', ...agentArgv],
  };
}

/** 条目内容是否与当前 aimux/node 会写出的完全一致（否则面板标「可更新」）。 */
export function entryCurrent(v, agentArgv) {
  const want = bridgeEntry(agentArgv);
  return v?.type === want.type
    && String(v?.command || '') === want.command
    && JSON.stringify(v?.args || []) === JSON.stringify(want.args);
}

/** 读 Zed settings 并列出其中的桥条目（只读）。 */
export function listZedBridges(file = zedSettingsPath()) {
  const { config, existed, error } = readJson(file);
  if (error) return { file, installed: true, error, entries: [] };
  if (!existed) return { file, installed: false, entries: [] };
  const entries = [];
  for (const [name, v] of Object.entries(config.agent_servers || {})) {
    const agentArgv = parseBridgeEntry(v);
    if (agentArgv === null) continue;
    entries.push({ name, agent: agentArgv.join(' '), agentArgv, current: entryCurrent(v, agentArgv) });
  }
  return { file, installed: true, entries };
}

/**
 * 登记（或刷新同名）桥条目。status: created | updated | same。
 * 同名但非桥条目（用户自己的 agent）拒绝覆盖——换个名字。
 */
export function registerZedBridge({ file = zedSettingsPath(), agent, name } = {}) {
  const agentArgv = String(agent || '').split(/\s+/).filter(Boolean);
  if (!agentArgv.length) return { ok: false, error: 'agent 命令为空' };
  const entryName = String(name || `aimux:${agentArgv[0]}`).trim();
  if (!ENTRY_NAME_RE.test(entryName)) return { ok: false, error: `条目名「${entryName}」不合规（仅限字母数字、- _ . :，≤64 字符）` };
  const { config, existed, error } = readJson(file);
  if (error) return { ok: false, error: `settings 不是合法 JSON（${error}）` };
  config.agent_servers = config.agent_servers || {};
  const existing = config.agent_servers[entryName];
  const want = bridgeEntry(agentArgv);
  if (isAimuxBridgeEntry(existing)) {
    if (existing.type === want.type && existing.command === want.command
      && JSON.stringify(existing.args) === JSON.stringify(want.args)) {
      return { ok: true, status: 'same', name: entryName };
    }
    backup(file);
    config.agent_servers[entryName] = want;
    writeJson(file, config);
    return { ok: true, status: 'updated', name: entryName };
  }
  if (existing) return { ok: false, error: `条目「${entryName}」已存在且不是 aimux 桥——请换 --name` };
  if (existed) backup(file);
  config.agent_servers[entryName] = want;
  writeJson(file, config);
  return { ok: true, status: 'created', name: entryName };
}

/** 按当前 aimux/node 路径重写指定桥条目（agent argv 保持不变）。 */
export function updateZedBridge({ file = zedSettingsPath(), name } = {}) {
  const { config, error } = readJson(file);
  if (error) return { ok: false, error: `settings 不是合法 JSON（${error}）` };
  const servers = config.agent_servers || {};
  const existing = servers[String(name || '')];
  const agentArgv = parseBridgeEntry(existing);
  if (agentArgv === null) return { ok: false, error: `条目「${name}」不存在或不是 aimux 桥` };
  if (entryCurrent(existing, agentArgv)) return { ok: true, status: 'same', name };
  backup(file);
  servers[name] = bridgeEntry(agentArgv);
  writeJson(file, config);
  return { ok: true, status: 'updated', name };
}

/** 移除桥条目：name 指定单个；name=null 移除全部 aimux 桥条目。 */
export function removeZedBridge({ file = zedSettingsPath(), name = null } = {}) {
  const { config, error } = readJson(file);
  if (error) return { ok: false, error: `settings 不是合法 JSON（${error}）` };
  const servers = config.agent_servers || {};
  const names = name != null
    ? (isAimuxBridgeEntry(servers[String(name)]) ? [String(name)] : [])
    : Object.keys(servers).filter((n) => isAimuxBridgeEntry(servers[n]));
  if (!names.length) {
    return { ok: false, error: name != null ? `没有可移除的桥条目「${name}」` : '没有 aimux 桥条目', none: true };
  }
  backup(file);
  for (const n of names) delete servers[n];
  writeJson(file, config);
  return { ok: true, removed: names };
}

export function acpSetup({ flags, stdout, stderr }) {
  const clientId = String(flags.client || 'zed').toLowerCase();
  const client = ACP_CLIENTS[clientId];
  if (!client) {
    stderr.write(`未知客户端「${clientId}」。已实现：${Object.keys(ACP_CLIENTS).join(' / ')}；其它（VS Code 桥扩展等）请在其 agent 设置里手动填：\n  command: ${process.execPath}\n  args: ${JSON.stringify([AIMUX_BIN, 'acp-bridge', '--', '<agent命令与参数>'])}\n`);
    return 2;
  }
  const file = flags.settings ? path.resolve(String(flags.settings)) : client.settingsPath();

  if (flags.remove) {
    const r = removeZedBridge({ file, name: flags.name ? String(flags.name) : null });
    if (!r.ok) {
      if (r.none) { stdout.write(`${r.error}，无需移除\n`); return 0; }
      stderr.write(`${r.error}\n`);
      return 1;
    }
    stdout.write(`[ok] 已移除 aimux 桥条目：${r.removed.join('、')}（备份在同目录 .aimux-bak-*）\n`);
    return 0;
  }

  const agent = String(flags.agent || '').trim();
  if (!agent) {
    stderr.write(`用法：aimux acp-setup --client ${clientId} --agent "gemini --acp" [--name aimux-gemini] [--remove]\n`);
    return 2;
  }
  const r = registerZedBridge({ file, agent, name: flags.name });
  if (!r.ok) { stderr.write(`${r.error}\n`); return 1; }
  if (r.status === 'same') {
    stdout.write(`[ok] 已存在同名桥条目 ${r.name}，幂等跳过\n`);
    return 0;
  }
  stdout.write(`[ok] 已${r.status === 'updated' ? '更新' : '写入'} ${client.label} agent_servers：「${r.name}」→ aimux 桥 → ${agent}\n`);
  stdout.write('在该客户端的 Agent 面板选择此 agent 即走桥；插件中间件（prompt-polish 等）装到 acp 宿主后自动生效。\n');
  return 0;
}
