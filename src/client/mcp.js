/**
 * MCP server library: one canonical definition in $AIMUX_HOME/mcp/, deployed
 * per host. Host config shapes verified on the installed binaries/configs:
 *
 *   claude-code  user: ~/.claude.json            { mcpServers: {name: def} }
 *                project: <proj>/.mcp.json       { mcpServers: {name: def} }
 *   cursor       user: ~/.cursor/mcp.json        { mcpServers: {name: def} }
 *                project: <proj>/.cursor/mcp.json
 *
 *   def: stdio {command, args?, env?} | http {type:'http', url, headers?}
 *
 * Z Code / Kimi / Trae MCP config formats are not yet verified against their
 * binaries — they are inventory-only here (never written).
 *
 * Placements (what aimux wrote where) live in mcp-placements.json; undeploy
 * refuses to touch an entry whose content drifted from the library def.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { logEvent } from './log.js';

export const MCP_HOSTS = ['claude-code', 'cursor'];
const PROBE_TIMEOUT_MS = 6000;

export function mcpLibDir(home) { return path.join(home, 'mcp'); }
function placementsFile(home) { return path.join(home, 'mcp-placements.json'); }

function readPlacements(home) {
  try {
    const d = JSON.parse(fs.readFileSync(placementsFile(home), 'utf8'));
    if (Array.isArray(d.placements)) return d.placements;
  } catch { /* fresh */ }
  return [];
}

function writePlacements(home, placements) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(placementsFile(home), `${JSON.stringify({ placements }, null, 2)}\n`);
}

/** Host config file for a (host, scope) pair; null = unsupported. */
export function mcpConfigPath(host, scope, projectDir = process.cwd()) {
  if (host === 'claude-code') {
    return scope === 'project'
      ? path.join(projectDir, '.mcp.json')
      : path.join(os.homedir(), '.claude.json');
  }
  if (host === 'cursor') {
    return scope === 'project'
      ? path.join(projectDir, '.cursor', 'mcp.json')
      : path.join(os.homedir(), '.cursor', 'mcp.json');
  }
  return null;
}

function readConfig(file) {
  try { return { config: JSON.parse(fs.readFileSync(file, 'utf8')), existed: true, ok: true }; }
  catch (err) {
    if (err.code === 'ENOENT') return { config: {}, existed: false, ok: true };
    return { config: null, ok: false, error: err.message };
  }
}

function backup(file) {
  try { fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`); } catch { /* nothing */ }
}

/** Validate + normalize a canonical server def. Returns {def} or {error}. */
export function normalizeDef(input) {
  if (!input || typeof input !== 'object') return { error: 'def 必须是对象' };
  const name = String(input.name || '').trim();
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(name)) return { error: 'name 需为字母数字/连字符' };
  if (input.url) {
    try { new URL(String(input.url)); } catch { return { error: `非法 url: ${input.url}` }; }
    return {
      def: {
        name, type: 'http', url: String(input.url),
        ...(input.headers && typeof input.headers === 'object' ? { headers: input.headers } : {}),
        ...(input.note ? { note: String(input.note) } : {}),
      },
    };
  }
  if (!input.command) return { error: 'stdio 类型需要 command，http 类型需要 url' };
  return {
    def: {
      name, type: 'stdio', command: String(input.command),
      ...(Array.isArray(input.args) ? { args: input.args.map(String) } : {}),
      ...(input.env && typeof input.env === 'object' ? { env: input.env } : {}),
      ...(input.note ? { note: String(input.note) } : {}),
    },
  };
}

/** The def as written into a host config (name stripped, http keeps type). */
function hostDef(def) {
  if (def.type === 'http') {
    return { type: 'http', url: def.url, ...(def.headers ? { headers: def.headers } : {}) };
  }
  return { command: def.command, ...(def.args ? { args: def.args } : {}), ...(def.env ? { env: def.env } : {}) };
}

export function listMcpLibrary(home) {
  const dir = mcpLibDir(home);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    try { out.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* skip broken */ }
  }
  out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return out;
}

export function saveMcp(home, input, { origin = 'created' } = {}) {
  const { def, error } = normalizeDef(input);
  if (error) return { ok: false, error };
  const file = path.join(mcpLibDir(home), `${def.name}.json`);
  const existed = fs.existsSync(file);
  fs.mkdirSync(mcpLibDir(home), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...def, origin, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  return { ok: true, name: def.name, overwritten: existed };
}

export function removeMcp(home, name) {
  const placements = readPlacements(home).filter((p) => p.name === name);
  if (placements.length) {
    return { ok: false, error: `仍部署在 ${placements.length} 端（${placements.map((p) => `${p.host}/${p.scope}`).join('、')}），请先逐端移除` };
  }
  try { fs.rmSync(path.join(mcpLibDir(home), `${name}.json`), { force: true }); } catch { /* ok */ }
  return { ok: true };
}

function placementKey(p) { return `${p.name}@${p.host}@${p.scope}@${p.projectDir || ''}`; }

/** Inventory: every mcpServers entry in every known host config. */
export function inventoryMcp({ home, projectDir = process.cwd() }) {
  const placements = readPlacements(home);
  const items = [];
  for (const host of MCP_HOSTS) {
    for (const scope of ['user', 'project']) {
      const file = mcpConfigPath(host, scope, projectDir);
      const { config, ok } = readConfig(file);
      if (!ok || !config?.mcpServers) continue;
      for (const [name, def] of Object.entries(config.mcpServers)) {
        const pl = placements.find((p) => p.name === name && p.host === host && p.scope === scope && (scope === 'user' || p.projectDir === projectDir));
        items.push({
          name, host, scope, def, file,
          managed: Boolean(pl),
          inLibrary: fs.existsSync(path.join(mcpLibDir(home), `${name}.json`)),
        });
      }
    }
  }
  return items;
}

/** Adopt a server found in a host config into the library (+ placement). */
export function adoptMcp({ home, name, host, scope, projectDir = process.cwd() }) {
  const file = mcpConfigPath(host, scope, projectDir);
  if (!file) return { ok: false, error: `暂不支持该宿主的 MCP 管理: ${host}` };
  const { config, ok, error } = readConfig(file);
  if (!ok) return { ok: false, error: `配置文件不是合法 JSON: ${error}` };
  const raw = config?.mcpServers?.[name];
  if (!raw) return { ok: false, error: `未找到: ${name} @ ${file}` };
  const save = saveMcp(home, { name, ...raw }, { origin: 'adopted' });
  if (!save.ok) return save;
  const placements = readPlacements(home);
  const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
  if (!placements.some((p) => placementKey(p) === key)) {
    placements.push({ name, host, scope, projectDir: scope === 'project' ? projectDir : '', adopted: true, ts: new Date().toISOString() });
    writePlacements(home, placements);
  }
  logEvent(home, 'info', 'mcp', `adopted ${name} from ${host}/${scope}`);
  return { ok: true, name };
}

/** Deploy a library def into a host config. */
export function deployMcp({ home, name, host, scope, projectDir = process.cwd() }) {
  const file = mcpConfigPath(host, scope, projectDir);
  if (!file) return { ok: false, error: `暂不支持该宿主的 MCP 管理: ${host}（格式未核实，不动它的配置）` };
  let def = null;
  try { def = JSON.parse(fs.readFileSync(path.join(mcpLibDir(home), `${name}.json`), 'utf8')); }
  catch { return { ok: false, error: `库中没有: ${name}` }; }
  const { config, ok, error } = readConfig(file);
  if (!ok) return { ok: false, error: `配置文件不是合法 JSON: ${error}（未改动 ${file}）` };
  config.mcpServers = config.mcpServers || {};
  const existing = config.mcpServers[name];
  const target = hostDef(def);
  if (existing && JSON.stringify(existing) !== JSON.stringify(target)) {
    return { ok: false, error: `${file} 中已有同名但内容不同的「${name}」，未覆盖——请先接管或手动处理` };
  }
  const recordPlacement = () => {
    const placements = readPlacements(home);
    const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
    if (!placements.some((p) => placementKey(p) === key)) {
      placements.push({ name, host, scope, projectDir: scope === 'project' ? projectDir : '', ts: new Date().toISOString() });
      writePlacements(home, placements);
    }
  };
  if (existing) {
    // Same content already there (e.g. hand-configured earlier): register the
    // placement so aimux manages it from here on, without touching the file.
    recordPlacement();
    return { ok: true, unchanged: true };
  }
  if (fs.existsSync(file)) backup(file);
  config.mcpServers[name] = target;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  recordPlacement();
  logEvent(home, 'info', 'mcp', `deployed ${name} -> ${host}/${scope}`);
  return { ok: true };
}

/** Remove a deployed entry. Refuses when the live entry drifted from the def. */
export function undeployMcp({ home, name, host, scope, projectDir = process.cwd() }) {
  const file = mcpConfigPath(host, scope, projectDir);
  if (!file) return { ok: false, error: `暂不支持该宿主: ${host}` };
  const key = placementKey({ name, host, scope, projectDir: scope === 'project' ? projectDir : '' });
  const placements = readPlacements(home);
  if (!placements.some((p) => placementKey(p) === key)) {
    return { ok: false, error: '该端部署不是 aimux 管理的（未登记），未改动' };
  }
  let def = null;
  try { def = JSON.parse(fs.readFileSync(path.join(mcpLibDir(home), `${name}.json`), 'utf8')); } catch { /* def gone */ }
  const { config, ok, error } = readConfig(file);
  if (!ok) return { ok: false, error: `配置文件不是合法 JSON: ${error}` };
  const existing = config?.mcpServers?.[name];
  if (existing && def && JSON.stringify(existing) !== JSON.stringify(hostDef(def))) {
    return { ok: false, error: `该端的「${name}」内容与库中定义不一致（可能被手改过），未动它` };
  }
  if (existing) {
    backup(file);
    delete config.mcpServers[name];
    if (!Object.keys(config.mcpServers).length) delete config.mcpServers;
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  }
  writePlacements(home, placements.filter((p) => placementKey(p) !== key));
  logEvent(home, 'info', 'mcp', `undeployed ${name} from ${host}/${scope}`);
  return { ok: true };
}

/**
 * Best-effort reachability probe. stdio: spawn + framed `initialize`, expect
 * any response before timeout; http: POST initialize, 2xx/4xx both count as
 * reachable (server is alive), network errors don't.
 */
export function probeMcp(def, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  if (def.type === 'http') {
    const started = Date.now();
    return fetch(def.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(def.headers || {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'aimux-probe', version: '0' } } }),
      signal: AbortSignal.timeout(timeoutMs),
    }).then((res) => ({ ok: res.status < 500, status: res.status, latencyMs: Date.now() - started }))
      .catch((err) => ({ ok: false, error: String(err?.message || err) }));
  }
  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(def.command, def.args || [], { env: { ...process.env, ...(def.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, error: String(err?.message || err) });
      return;
    }
    let buf = Buffer.alloc(0);
    const finish = (out) => {
      try { child.kill(); } catch { /* already dead */ }
      resolve(out);
    };
    // MCP stdio frames: Content-Length: N\r\n\r\n<body>
    const tryParse = () => {
      const m = buf.toString('utf8').match(/Content-Length:\s*(\d+)\r\n\r\n/i);
      if (m && buf.length >= buf.indexOf('\r\n\r\n') + 4 + Number(m[1])) {
        clearTimeout(timer);
        finish({ ok: true, latencyMs: Date.now() - started });
        return true;
      }
      return false;
    };
    const timer = setTimeout(() => finish({ ok: false, error: `超时（${timeoutMs}ms 无响应）` }), timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); finish({ ok: false, error: String(err?.message || err) }); });
    // A server may answer and exit immediately — give the buffered stdout a
    // chance to parse before reporting the exit code as failure.
    child.on('exit', (code) => { if (!tryParse()) { clearTimeout(timer); finish({ ok: false, error: `进程退出 code=${code}` }); } });
    child.stdout.on('data', (c) => { buf = Buffer.concat([buf, c]); tryParse(); });
    const body = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'aimux-probe', version: '0' } } });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    child.stdin.end();
  });
}
