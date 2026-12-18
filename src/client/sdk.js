/**
 * Plugin SDK — the narrow surface plugins are allowed to depend on.
 * (In a future split this becomes a published `aimux-sdk` package; plugins
 * in this monorepo import it by relative path.)
 */

export { Store } from './store.js';
export { estimateTokens, tokenStats } from './lib/tokens.js';
export { pluginConfig, loadConfig, aimuxHome } from './config.js';

/**
 * Plugin module contract (default export from the plugin's entry file):
 * {
 *   defaults: object                       // plugin config defaults
 *   planInstall({host, level, scope, config, ctx}) -> { effects: Effect[], blocked?: string }
 *     // blocked：该宿主没有任何可生效点位时给出原因——install/upgrade/preview
 *     // 与接入矩阵统一拦截（装上只是空转记录，直接禁止）。
 *   commands: { [name]: async ({argv, flags, readStdin, store, config, clientConfig, stdout, stderr, env}) -> exitCode }
 *   api?:   async (route, {query, store, config, clientConfig}) -> {status, type, body}
 *   page?:  { title: string, html: async ({store, config, clientConfig}) -> string }
 *   acp?:   {                              // ACP 桥中间件（装到 acp 宿主时生效，全部可选）
 *     onPrompt({params, sessionId, isFirstPrompt, cwd, ctx}) -> params|null   // 可改写提示词
 *     onSessionNew({params, ctx})                                           // 只读
 *     onResponse({method, result, msg, ctx})                                // 只读（拿 sessionId）
 *     onUpdate({params, sessionId, ctx})                                    // 只读事件流
 *     onPermission({params, sessionId, cwd, ctx}) -> params|{respond}|null   // 可改写权限请求；{respond: result} 代答（直接回 agent，不问用户）
 *     onExit({ctx})                                                         // 桥退出收尾
 *     // ctx = { home, store, config, agent }
 *   }
 * }
 *
 * Effect = declarative install step the client applies/records/reverses:
 *   { type:'claude-hook', event, matcher, timeout, scope, pluginCommand }
 *   { type:'shim', commands: string[], wrapCommand }
 *   { type:'instructions', text }
 * host === 'acp' 时装到 ACP 桥：桥（aimux acp-bridge -- <agent>）启动时读取
 * 安装记录，把各插件的 acp 中间件串成链——无需写任何宿主文件，装/卸/启停
 * 即改链。典型 effects 只需一条 instructions 说明。
 */
