/**
 * ACP 桥：client ⇄ aimux ⇄ agent 的 stdio 中间人。
 *
 * ACP（Agent Client Protocol，Zed/JetBrains 牵头的开放标准）在 stdio 上跑
 * ndjson 化的 JSON-RPC 2.0：每行一条消息。桥 spawned 真实 agent（如
 * `gemini --acp`、`claude-agent-acp`），两端各讲 ACP，默认全透传，只在
 * 中间件注册了的点位介入：
 *
 *   client → agent   session/prompt      onPrompt（可改写，澄清提醒/真润色）
 *   client → agent   session/new         onSessionNew（只读）
 *   agent → client   响应                 onResponse（只读，拿 sessionId）
 *   agent → client   session/update      onUpdate（只读，事件流录制）
 *   agent → client   session/request_permission  onPermission（可改写选项；
 *                                       返回 {respond} 时代答——直接回 agent）
 *
 * 响应路由靠「按方向挂起的请求 id 表」：JSON-RPC 的 id 只对发送方唯一，
 * 两侧可能撞号，所以桥为每个方向的进行中请求各记一张表，响应按来源侧查表
 * 决定转发去向。
 *
 * 铁律：中间件失败只记日志；协议帧无法解析时原样透传（宁放过不错拦）；
 * 桥自身的任何异常都不能把 agent 会话拖死。
 */

import { spawn } from 'node:child_process';
import { logEvent } from '../log.js';
import { loadAcpMiddleware, runChain } from './middleware.js';

/** Line-buffered ndjson reader: chunks in -> whole JSON values out. */
function makeLineReader(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  };
}

/** Windows 上 npm 全局命令多为 .cmd 垫片，直接 spawn 会 ENOENT → 走 shell。 */
function spawnAgent(agentArgv, cwd) {
  const [command, ...args] = agentArgv;
  const opts = { stdio: ['pipe', 'pipe', 'inherit'], cwd };
  try {
    return spawn(command, args, opts);
  } catch {
    const quote = (s) => `"${String(s).replace(/"/g, '\\"')}"`;
    return spawn([command, ...args].map(quote).join(' '), [], { ...opts, shell: true });
  }
}

export async function runAcpBridge({ agentArgv, home, store, registry, db, clientConfig }) {
  const chain = await loadAcpMiddleware({ home, registry, db, store, clientConfig });
  logEvent(home, 'info', 'acp-bridge', `桥启动：agent = ${agentArgv.join(' ')}，中间件 ${chain.length} 个（${chain.map((m) => m.id).join('、') || '无'}）`);

  const child = spawnAgent(agentArgv, process.cwd());
  const pendingFromClient = new Map(); // id -> method：客户端发出、等 agent 回应
  const pendingFromAgent = new Map(); //  id -> true：agent 发出、等客户端回应
  const sessionCwd = new Map(); //       sessionId -> cwd（new 请求记 cwd，响应里才有 sessionId）
  const sessionPrompted = new Set(); //  已见过 prompt 的 session
  let agentName = '';
  let lastNewCwd = '';
  let exited = false;

  const toAgent = (msg) => { try { child.stdin.write(`${JSON.stringify(msg)}\n`); } catch { /* dying child */ } };
  const toClient = (msg) => { try { process.stdout.write(`${JSON.stringify(msg)}\n`); } catch { /* dying client */ } };

  /** client → agent 方向（请求经中间件，响应查表回送）。 */
  async function fromClient(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { toAgent(line); return; } // 不是 JSON 也原样转发
    if (msg.method && msg.id !== undefined) {
      if (msg.method === 'session/new') {
        if (msg.params?.cwd) lastNewCwd = String(msg.params.cwd);
        await runChain(chain, 'onSessionNew', { params: msg.params });
      }
      if (msg.method === 'session/prompt') {
        const sessionId = msg.params?.sessionId || '';
        const isFirstPrompt = !sessionPrompted.has(sessionId);
        sessionPrompted.add(sessionId);
        const params = await runChain(chain, 'onPrompt', {
          params: msg.params, sessionId, isFirstPrompt, cwd: sessionCwd.get(sessionId) || process.cwd(),
        });
        msg = { ...msg, params };
      }
      pendingFromClient.set(msg.id, msg.method);
      toAgent(msg);
      return;
    }
    if (msg.method) { toAgent(msg); return; } // 通知（session/cancel 等）原样过
    // 响应：客户端在答 agent 发起的请求（权限/读写文件/终端…）
    if (msg.id !== undefined && pendingFromAgent.delete(msg.id)) toAgent(msg);
    else toAgent(msg); // 查不到也过——严格性留给 agent
  }

  /** agent → client 方向（update/权限请求过中间件，响应查表回送）。 */
  async function fromAgent(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { toClient(line); return; }
    if (msg.method === 'session/update') {
      await runChain(chain, 'onUpdate', { params: msg.params, sessionId: msg.params?.sessionId || '' });
      toClient(msg);
      return;
    }
    if (msg.method === 'session/request_permission' && msg.id !== undefined) {
      const sessionId = msg.params?.sessionId || '';
      const out = await runChain(chain, 'onPermission', {
        params: msg.params, sessionId, cwd: sessionCwd.get(sessionId) || process.cwd(),
      });
      // 中间件代答（自动放行/拒绝）：不打扰客户端，结果直接回 agent
      if (out && typeof out === 'object' && '__respond' in out) {
        toAgent({ jsonrpc: '2.0', id: msg.id, result: out.__respond });
        return;
      }
      msg = { ...msg, params: out };
      pendingFromAgent.set(msg.id, true);
      toClient(msg);
      return;
    }
    if (msg.method && msg.id !== undefined) { pendingFromAgent.set(msg.id, true); toClient(msg); return; }
    if (msg.method) { toClient(msg); return; } // 其它通知原样过
    if (msg.id !== undefined && pendingFromClient.has(msg.id)) {
      const method = pendingFromClient.get(msg.id);
      pendingFromClient.delete(msg.id);
      // agent 对客户端请求的响应：initialize 结果里有 agentInfo，顺手记住名字
      if (!agentName && msg.result?.agentInfo?.name) {
        agentName = String(msg.result.agentInfo.name);
        for (const m of chain) m.ctx.agent = agentName;
        logEvent(home, 'info', 'acp-bridge', `agent 已识别：${agentName}`);
      }
      // session/new 的响应才带 sessionId：此刻把请求时记下的 cwd 关联上
      if (method === 'session/new' && msg.result?.sessionId) {
        sessionCwd.set(String(msg.result.sessionId), lastNewCwd || process.cwd());
      }
      await runChain(chain, 'onResponse', { method, result: msg.result, msg });
      toClient(msg);
      return;
    }
    toClient(msg);
  }

  // 串行泵：消息必须按序处理（onPrompt 是 async 的，不能让帧乱序）
  const pump = { p: Promise.resolve() };
  const enqueue = (fn) => { pump.p = pump.p.then(fn).catch((err) => logEvent(home, 'error', 'acp-bridge', `帧处理失败：${err?.message || err}`)); };

  process.stdin.setEncoding('utf8');
  child.stdout.setEncoding('utf8');
  process.stdin.on('data', makeLineReader((line) => enqueue(() => fromClient(line))));
  child.stdout.on('data', makeLineReader((line) => enqueue(() => fromAgent(line))));

  return new Promise((resolve) => {
    const finish = async (code) => {
      if (exited) return;
      exited = true;
      await pump.p.catch(() => {});
      for (const m of chain) {
        if (typeof m.acp?.onExit === 'function') {
          try { await m.acp.onExit({ ctx: m.ctx }); } catch { /* 收尾失败无碍 */ }
        }
      }
      logEvent(home, 'info', 'acp-bridge', `桥退出：agent 退出码 ${code ?? '?'}`);
      resolve(typeof code === 'number' ? code : 0);
    };
    child.on('exit', (code) => { finish(code); });
    child.on('error', (err) => {
      logEvent(home, 'error', 'acp-bridge', `agent 启动失败：${err?.message || err}（命令：${agentArgv.join(' ')}）`);
      finish(1);
    });
    // 客户端断开（编辑器关了）→ 通知 agent 收尾，等它自己退
    process.stdin.on('end', () => { try { child.stdin.end(); } catch { /* 已结束 */ } });
  });
}
