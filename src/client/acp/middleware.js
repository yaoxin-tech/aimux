/**
 * ACP 桥中间件装配：从安装记录（host === 'acp' 且启用中）加载各插件模块的
 * `acp` 对象，串成中间件链。桥进程每次启动时读取一次安装记录——装/卸/启停
 * 插件后，桥下次启动即生效，无需重装。
 *
 * 中间件契约（插件模块可选导出 `acp` 对象，全部方法可选、可 async）：
 *   onPrompt({ params, sessionId, isFirstPrompt, cwd, ctx }) -> params | null
 *       session/prompt 请求转发前调用；返回改过的 params 即改写（追加内容块
 *       即可实现注入），返回 null/undefined 保持原样。
 *   onSessionNew({ params, ctx })      session/new 请求经过（只读）
 *   onResponse({ method, result, ctx })  agent 响应经过（只读；可拿到
 *                                       session/new 生成的 sessionId）
 *   onUpdate({ params, ctx })            session/update 通知经过（只读）
 *   onPermission({ params, sessionId, cwd, ctx }) -> params | { respond } | null
 *       session/request_permission 转发给客户端前调用。返回 params 即改写；
 *       返回 { respond: <result 对象> } 表示代答——桥把该结果直接回给 agent，
 *       客户端完全看不到这次请求（权限自动放行/拒绝靠它）；null 转人工。
 *   onExit({ ctx })                      桥即将退出（agent 进程结束）
 *
 * ctx = { home, store, config, agent, log }；agent 名在 initialize 响应后可用。
 * 链上改写是累积的：后一个中间件看到的是前一个改过的 params。
 * 任何中间件异常只记日志，绝不断桥。
 */

import { pluginConfig } from '../config.js';
import { logEvent } from '../log.js';

export async function loadAcpMiddleware({ home, registry, db, store, clientConfig }) {
  const records = db.list().filter((r) => r.host === 'acp' && r.enabled !== false);
  const chain = [];
  for (const r of records) {
    try {
      const plugin = await registry.load(r.id);
      if (!plugin?.acp || typeof plugin.acp !== 'object') continue;
      chain.push({
        id: r.id,
        acp: plugin.acp,
        ctx: {
          home,
          store, // 桥进程共享的记录层实例
          config: pluginConfig(clientConfig, plugin.defaults, r.id),
          agent: '',
        },
      });
    } catch (err) {
      logEvent(home, 'error', 'acp-bridge', `中间件加载失败：${r.id}：${err?.message || err}`);
    }
  }
  return chain;
}

/**
 * Run one chain point; middleware errors are logged and skipped.
 * 改写沿链累积（后一个中间件看到的是前一个改过的 params）；任一中间件返回
 * { respond } 即短路——runChain 返回 { __respond }，由桥直接回给 agent。
 */
export async function runChain(chain, point, arg) {
  let current = arg.params;
  for (const m of chain) {
    const fn = m.acp?.[point];
    if (typeof fn !== 'function') continue;
    try {
      const out = await fn({ ...arg, params: current, ctx: m.ctx });
      if (out && typeof out === 'object' && 'respond' in out) return { __respond: out.respond };
      // Only mutating points consume the return value.
      if ((point === 'onPrompt' || point === 'onPermission') && out) current = out;
    } catch (err) {
      logEvent(m.ctx.home, 'error', 'acp-bridge', `中间件 ${m.id}.${point} 失败：${err?.message || err}`);
    }
  }
  return current;
}
