/**
 * Client configuration. The client owns $AIMUX_HOME and the merge pipeline;
 * each plugin ships its own defaults and receives its merged section via
 * pluginConfig().
 *
 * Merge order (later wins):
 *   CLIENT_DEFAULTS -> $AIMUX_HOME/config.json -> <cwd>/.aimux/config.json -> env -> overrides
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const CLIENT_DEFAULTS = {
  version: 2,
  records: { maxFileMB: 10 },
  dashboard: { enabled: true, host: '127.0.0.1', port: 4783, openOnStart: true },
  logs: { retentionDays: 7 },
  plugins: {},          // per-plugin user config sections
  updates: {
    // 客户端自更新检查源：默认公共 npm；内网部署填私有 registry（如 Verdaccio）
    registryUrl: 'https://registry.npmjs.org',
    // npm dist-tag：latest（稳定）| beta（尝鲜）——对应 `npm i -g aimux@<channel>`
    channel: 'latest',
    // 官方插件市场索引地址覆盖（'' = 内置默认）；内网镜像填这里
    officialRepo: '',
    // 插件自动更新白名单（插件 id 数组）：仅列出的仓库插件在自动刷新索引后
    // 自动更新——默认空 = 全部手动（插件带 hook，自动更新是信任决定）
    pluginsAutoUpdate: [],
  },
};

export function aimuxHome(env = process.env) {
  if (env.AIMUX_HOME) return env.AIMUX_HOME;
  if (env.AIMW_HOME) return env.AIMW_HOME; // legacy var from the aimw era
  const home = path.join(os.homedir(), '.aimux');
  const legacy = path.join(os.homedir(), '.aimw');
  // One-time migration of the old data dir (records/config/cache move as-is).
  try {
    if (!fs.existsSync(home) && fs.existsSync(legacy)) fs.renameSync(legacy, home);
  } catch { /* leave default; user can move it manually */ }
  return home;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, extra) {
  if (!isPlainObject(base) || !isPlainObject(extra)) return extra === undefined ? base : extra;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    if (k in out && isPlainObject(out[k]) && isPlainObject(v)) out[k] = deepMerge(out[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// structuredClone needs Node 17; these payloads are plain JSON data.
function cloneJson(v) { return JSON.parse(JSON.stringify(v)); }

export function loadConfig({ cwd = process.cwd(), env = process.env, overrides = {} } = {}) {
  const home = aimuxHome(env);
  let config = cloneJson(CLIENT_DEFAULTS);
  const userCfg = readJsonSafe(path.join(home, 'config.json'));
  if (userCfg) config = deepMerge(config, userCfg);
  let dir = path.resolve(cwd);
  for (let i = 0; i < 5; i++) {
    const local = readJsonSafe(path.join(dir, '.aimux', 'config.json'));
    if (local) { config = deepMerge(config, local); break; }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (env.AIMUX_NO_DASHBOARD === '1' || env.AIMW_NO_DASHBOARD === '1') config.dashboard.enabled = false;
  if (env.AIMUX_DASHBOARD_PORT && Number(env.AIMUX_DASHBOARD_PORT) > 0) {
    config.dashboard.port = Number(env.AIMUX_DASHBOARD_PORT);
  }
  config = deepMerge(config, overrides);
  config.home = home;
  return config;
}

/** Merge a plugin's shipped defaults with its user/project config section. */
export function pluginConfig(clientConfig, pluginDefaults, pluginId) {
  const section = clientConfig.plugins?.[pluginId] || {};
  return deepMerge(cloneJson(pluginDefaults || {}), section);
}

export function saveUserConfig(clientConfig, env = process.env) {
  const home = aimuxHome(env);
  fs.mkdirSync(home, { recursive: true });
  const { home: _drop, ...serializable } = clientConfig;
  fs.writeFileSync(path.join(home, 'config.json'), `${JSON.stringify(serializable, null, 2)}\n`);
}
