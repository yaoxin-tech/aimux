/**
 * aimux — plugin client for AI coding agents (model-agnostic, host-agnostic).
 *
 * Client commands manage plugins; everything else is delegated to plugins
 * (`aimux <plugin-command>` falls back to plugin command dispatch, e.g.
 * `aimux compress`, `aimux wrap -- ...`, `aimux switch pre`).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { loadConfig, saveUserConfig, aimuxHome, pluginConfig } from './config.js';
import { Store } from './store.js';
import { Registry } from './registry.js';
import { InstalledDb, installPlugin, uninstallPlugin, setPluginEnabled, doctorPlugin, upgradePlugin, rollbackPlugin, syncBuiltinPlugins, listOutdatedBuiltinRecords } from './installer.js';
import { ensureDefaultRepos } from './repos.js';
import { migrateHome } from './lib/migrations.js';
import { detectHosts } from './hosts/detect.js';
import { scanForeign, removeForeign } from './foreign.js';
import { importMany, removeUserPlugin } from './importer.js';
import { listLibrary, discoverSkills, importableLocalSkills, importLocalSkill, importSkillGit, importSkillZip } from './skills.js';
import { isGitish } from '../shared/git.js';
import { shimDir, shimPathRegistered, unregisterShimPath } from './hosts/shims.js';
import { readLogs, logEvent } from './log.js';

const HELP = `aimux — AI 编码 Agent 插件与技能管理客户端（模型无关 / 宿主无关）

未全局安装时，在仓库目录里把 aimux 换成 node bin/aimux.js 即可（如 node bin/aimux.js desktop）。

插件管理
  aimux list                                已安装插件 + 注册表 + 第三方检测摘要
  aimux install <pluginId|--all> [--host h] [--level 1|2|3] [--scope user|project] [--no-dashboard] [--set key=bool,...]
                                           安装即生效；含 shim（L3 包装器）时只写惰性脚本、绝不自动改你的 PATH，
                                           想启用输出压缩在该终端执行「aimux shims env」（仅当前会话生效）
  aimux uninstall <pluginId>                精确卸载（按安装记录反向移除）
  aimux enable|disable <pluginId>           启用/禁用（保留安装记录）
  aimux upgrade <pluginId>|--all-builtin [--host h] [--scope s]
                                           用当前插件代码重放安装效果（--all-builtin 一键同步所有版本落后的内置插件宿主配置）
  aimux update [--channel t] [--registry url] [--sync-plugins]
                                           更新 aimux 客户端本体（npm 全局安装形态；--sync-plugins 更新后直接同步内置插件配置）
  aimux rollback <pluginId> [--version v]  回滚插件到归档的旧版本（覆盖导入/仓库更新时自动归档，保留最近 3 个；默认回最近一个）
  aimux import <dir|file.zip>               从本地目录或 ZIP 包导入插件（复制到 AIMUX_HOME/plugins/；同 id 覆盖即升级；
                                           dir 无 plugin.json 时批量导入其直接子目录中的所有插件）
  aimux remove-plugin <pluginId> [--yes]    删除已导入的插件（内置不可删；需先在各端卸载）
  aimux repo add <url>                      添加公用插件仓库（http(s) index.json / git 仓库 / 本地目录）
  aimux repo list                           已添加仓库 + 可下载插件
  aimux repo refresh [url]                  刷新仓库索引（无参 = 全部）
  aimux repo install <id> [--host h] ...    从仓库下载并安装（校验 sha256；参数同 install）
  aimux repo update <id>                    从来源仓库更新已安装插件
  aimux repo remove <url>                   移除仓库（已安装插件不受影响）
  aimux skills                              技能库概览（收录/逐端安装管理在面板 Skills 页，CC Switch 风格）
  aimux skills import <dir|gh:o/r|git-url>  收录技能到库（SKILL.md 直装，skills.sh 风格）
  aimux skills import-zip <file.zip>        从 zip 收录技能
  aimux mcp list                            MCP server 库 + 各端部署/未管理项
  aimux mcp add <name> --cmd "npx -y x"     添加 stdio server（或 --url http://… 添加 http server）
  aimux mcp deploy <name> --host h [--scope user|project]
                                           部署到宿主 MCP 配置（支持 claude-code / cursor）
  aimux mcp undeploy <name> --host h [--scope s]
                                           从宿主配置移除（内容被手改过则拒绝）
  aimux mcp adopt <name> --host h [--scope s]
                                           把宿主里已有的 MCP server 收进库统一管理
  aimux mcp probe <name>                    连通性探测（stdio initialize 握手 / http POST）
  aimux mcp remove <name>                   从库中删除（需先逐端 undeploy）
  aimux prompts                             提示词库概览（rule=常驻规则 / command=斜杠命令）
  aimux prompts add <name> --kind rule --file x.md
                                           添加提示词（默认 kind=rule；command 生成斜杠命令文件）
  aimux prompts deploy <name> --host h [--scope user|project]
  aimux prompts undeploy <name> --host h [--scope s]
  aimux prompts remove <name>               从库中删除（需先逐端 undeploy）
  aimux create-plugin [id]                  生成插件（无 id 时进入交互向导；--bundle 零代码打包：
                                           --skills a,b --prompts p --hook "host:event:cmd"；
                                           --from gh:o/r 从模板仓创建）
                                            [--template blank|hook|command|page] [--desc 描述]
  aimux create-skill <name>                 在技能库生成 SKILL.md 骨架
  aimux create-prompt <name> [--kind rule|command]
                                           在提示词库生成骨架
  aimux export [--file out.json]            导出档案：安装记录 + 技能/提示词/MCP 库 + 仓库列表
  aimux import-profile <file.json> [--apply] [--yes]
                                           恢复档案（库与仓库总是恢复；--apply 重放注册表中存在的插件安装）
  aimux profile save <name>                 保存当前状态为命名档案（存 AIMUX_HOME/profiles/，可拷给团队）
  aimux profile list / apply <name> [--yes] 列出档案 / 一键装机（恢复库与仓库 + 重放插件安装）
  aimux profile delete <name> [--yes]       删除命名档案（不影响已安装内容）
  aimux doctor [pluginId]                   校验插件安装是否完好
  aimux shims [status]                      包装器状态（shim 目录 / 包装了哪些命令 / 全局 PATH 是否被注册过）
  aimux shims env                           打印「仅当前会话启用包装器」的各 shell 命令——不改动任何持久环境
  aimux shims off                           清理历史版本写入的全局 PATH 注册（装/卸/升级本身从不碰你的 PATH）

第三方插件
  aimux detect                              扫描本机非本客户端管理的 hook/插件/skill
  aimux adopt <foreignId>                   接管第三方项：纳入管理（启停/卸载），不改动其当前状态
  aimux remove <foreignId> [--yes]          移除检测到的第三方 hook（先备份）

数据
  aimux dashboard [--port n] [--no-open]    本地面板（127.0.0.1，含各插件页面）
  aimux desktop [--port n]                  桌面客户端形态（应用窗口，关窗即退出）
  aimux logs [--tail n] [--level error|warn|info|hook]
                                           运行日志（hook 触发心跳 + 包装器/引擎/安装器的错误与告警，按天保存 7 天）

运行时（一般由宿主 hook/shim 调用）
  aimux run <pluginId> <command> [args] [--flags]

ACP 桥（协议层中间人，覆盖所有会讲 ACP 的 agent）
  aimux acp-bridge -- <agent命令…>          由 ACP 客户端启动（如 gemini --acp / claude-agent-acp）；
                                           装到 acp 宿主的插件中间件自动生效
  aimux acp-setup --client zed --agent "gemini --acp" [--name n] [--remove]
                                           把桥注册进 Zed agent_servers（写前备份）

插件命令快捷方式（自动分发到对应插件）
  aimux compress | wrap | proxy | stats     → token-saver
  aimux switch pre|post                     → model-switch

其它
  aimux config                              打印生效配置
  aimux help

环境变量
  AIMUX_HOME            数据目录（默认 ~/.aimux）
  SKIP_COMPRESS=1      token-saver 全局透传
  AIMUX_NO_DASHBOARD=1  禁用面板
`;

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { args._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { args.flags[key] = next; i++; }
      else args.flags[key] = true;
    } else {
      args._.push(a);
    }
  }
  return args;
}

/** "npx -y @scope/pkg --flag" -> {command, args} (naive whitespace split). */
function splitCmd(cmd) {
  const parts = String(cmd).trim().split(/\s+/).filter(Boolean);
  return { command: parts[0], args: parts.slice(1) };
}

function defTargetSummary(def) {
  return def.type === 'http' ? def.url : [def.command, ...(def.args || [])].join(' ');
}

function readStdin({ timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) { resolve(''); return; }
    let data = '';
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(data); } };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on('data', (c) => { data += c.toString(); });
    process.stdin.on('end', () => { clearTimeout(timer); finish(); });
    process.stdin.on('error', () => { clearTimeout(timer); finish(); });
  });
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

/** npm init 式问答的一问（共享一个 readline 界面，由调用方关闭）。 */
const ask = (rl, question) => new Promise((resolve) => rl.question(question, (a) => resolve(String(a).trim())));
const csvList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** 交互式 create-plugin（无 id 且 TTY 时进入）：零代码打包优先，代码骨架其次。 */
async function createPluginInteractive({ home, scaffold }) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    process.stdout.write('新建插件向导（Ctrl+C 退出）\n\n');
    const id = (await ask(rl, '插件 id（kebab-case，如 my-tools）: ')).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) { process.stderr.write('[fail] id 需 kebab-case（小写字母/数字/连字符）\n'); return 1; }
    const name = await ask(rl, '显示名称（可空）: ');
    const description = await ask(rl, '一句话描述（可空）: ');
    process.stdout.write('\n类型：\n  1. 零代码打包（推荐）—— 从技能库/提示词库勾内容，不写代码\n  2. hook 骨架（代码）\n  3. command 骨架（代码）\n  4. page 骨架（代码）\n  5. blank 最小骨架（代码）\n');
    const kind = (await ask(rl, '选类型 [1]: ')) || '1';
    if (kind === '1') {
      const { listLibrary } = await import('./skills.js');
      const { listPrompts } = await import('./prompts.js');
      const lib = listLibrary(home);
      const pr = listPrompts(home);
      let skills = [];
      let promptsSel = [];
      if (lib.length) {
        process.stdout.write('\n技能库：\n');
        lib.forEach((s, i) => process.stdout.write(`  ${i + 1}. ${s.name}${s.description ? ` — ${s.description}` : ''}\n`));
        const sel = await ask(rl, '打包哪些技能？（序号，逗号分隔；可空）: ');
        skills = csvList(sel).map((n) => lib[Number(n) - 1]?.name).filter(Boolean);
      }
      if (pr.length) {
        process.stdout.write('\n提示词库：\n');
        pr.forEach((p, i) => process.stdout.write(`  ${i + 1}. ${p.name}（${p.kind}）${p.description ? ` — ${p.description}` : ''}\n`));
        const sel = await ask(rl, '打包哪些提示词？（序号，逗号分隔；可空）: ');
        promptsSel = csvList(sel).map((n) => pr[Number(n) - 1]?.name).filter(Boolean);
      }
      const skillHosts = csvList(await ask(rl, '技能装到哪些端？（claude-code/cursor/kimi/atlasbuddy 逗号分隔；空 = 跟随安装宿主）: '));
      const hooks = [];
      while (/^y(es)?$/i.test(await ask(rl, '添加宿主 hook？ [y/N] '))) {
        const host = await ask(rl, '  host（claude-code / cursor / atlasbuddy）: ');
        const event = await ask(rl, '  事件（UserPromptSubmit / PreToolUse / PostToolUse / SessionStart / SessionEnd / Stop）: ');
        const command = await ask(rl, '  shell 命令（可用 __PLUGIN_DIR__ 指代插件目录）: ');
        if (host && event && command) hooks.push({ host, event, command });
        else process.stdout.write('  （三项都要填，已跳过这一条）\n');
      }
      const instructions = await ask(rl, '安装说明（安装后展示给用户的一句话，可空）: ');
      const r = scaffold.bundleDeclarativePlugin(home, { id, name, description, skills, prompts: promptsSel, skillHosts, hooks, instructions });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] 已创建零代码插件: ${r.dir}\n  安装：aimux install ${id}；发布：aimux-repo build ${r.dir}\n`);
      return 0;
    }
    const template = { 2: 'hook', 3: 'command', 4: 'page', 5: 'blank' }[kind];
    if (!template) { process.stderr.write('[fail] 未知类型\n'); return 1; }
    const r = scaffold.createPlugin(home, { id, description, template });
    if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
    process.stdout.write(`[ok] 已创建: ${r.dir}\n`);
    return 0;
  } finally {
    rl.close();
  }
}

async function maybePromptDashboard(clientConfig, flags) {
  // --no-dashboard only suppresses the prompt and disables the dashboard for
  // this process run; it must not persist a disabled dashboard into config.
  if (flags['no-dashboard']) { clientConfig.dashboard.asked = true; return; }
  if (clientConfig.dashboard.asked || !process.stdin.isTTY) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => {
    rl.question('Enable the local dashboard (127.0.0.1 only, data never leaves this machine)? [Y/n] ', resolve);
  });
  rl.close();
  clientConfig.dashboard.asked = true;
  if (/^n(o)?$/i.test(answer.trim())) clientConfig.dashboard.enabled = false;
  saveUserConfig(clientConfig);
}

function buildCtx(clientConfig) {
  const home = aimuxHome();
  // schema 版本戳 + 按序迁移（无迁移时只写 meta.json；失败 fail-closed 中止）
  migrateHome(home);
  // 首跑种入官方插件源（repos.json 缺失才写——用户移除后不会复活）；
  // 内网镜像用 updates.officialRepo 覆盖地址
  ensureDefaultRepos(home, clientConfig.updates?.officialRepo);
  return { home, clientConfig, store: new Store(home, clientConfig), registry: new Registry(home), db: new InstalledDb(home) };
}

/**
 * One log line per plugin command (`aimux run x y` / shortcuts), so "did that
 * actually execute?" is answerable from the 日志 page. hook:* fires get their
 * own level ('hook' → 「触发」页签): a hook that has nothing to record (e.g.
 * model-switch with no state card) writes nothing to records.jsonl, so the
 * heartbeat is the only evidence the host called us. wrap stays excluded —
 * it fires per shimmed command and already self-records to records.jsonl.
 */
async function invokePluginCommand(home, pluginId, command, invoke) {
  const t0 = Date.now();
  const isHook = command.startsWith('hook:');
  let code;
  try {
    code = (await invoke()) ?? 0;
  } catch (err) {
    // hook 铁律的兜底执行者：处理器崩了绝不能拖垮宿主——exit 0 + 空操作 JSON 放行，
    // 异常进面板日志页（静默是设计：hook 上下文里 stderr/非零退出会打扰甚至阻断宿主）
    if (isHook) {
      logEvent(home, 'error', pluginId, `hook ${command} 异常，已兜底放行: ${String(err?.message || err)}`, { cwd: process.cwd() });
      try { process.stdout.write('{}'); } catch { /* stdout 已关 */ }
      return 0;
    }
    throw err;
  }
  if (isHook) {
    logEvent(home, code ? 'warn' : 'hook', pluginId, `hook 触发：${command}（${Date.now() - t0}ms）`, { cwd: process.cwd() });
  } else if (command !== 'wrap') {
    logEvent(home, code ? 'warn' : 'info', 'run', `${pluginId} ${command} → exit ${code}（${Date.now() - t0}ms）`);
  }
  return code;
}

function parseSetFlags(raw) {
  // --set zcodeAuto=true[,k2=false] → boolean option overrides for planInstall
  const out = {};
  for (const kv of String(raw).split(',')) {
    const i = kv.indexOf('=');
    if (i < 1) continue;
    out[kv.slice(0, i).trim()] = /^(1|true|yes|on)$/i.test(kv.slice(i + 1).trim());
  }
  return out;
}

const CLIENT_COMMANDS = ['list', 'install', 'uninstall', 'enable', 'disable', 'upgrade', 'update', 'rollback', 'doctor', 'shims', 'detect', 'adopt', 'remove', 'import', 'remove-plugin', 'repo', 'skills', 'mcp', 'prompts', 'create-plugin', 'create-skill', 'create-prompt', 'export', 'import-profile', 'profile', 'dashboard', 'desktop', 'logs', 'run', 'config', 'help', 'acp-bridge', 'acp-setup'];

export async function run(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0] || 'help';
  const flags = args.flags;
  const clientConfig = loadConfig({ cwd: process.cwd() });
  if (flags['no-dashboard']) clientConfig.dashboard.enabled = false;
  const { home, store, registry, db } = buildCtx(clientConfig);

  switch (cmd) {
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(HELP);
      return 0;

    case 'config': {
      const { home: h, ...rest } = clientConfig;
      process.stdout.write(`# AIMUX_HOME: ${h}\n${JSON.stringify(rest, null, 2)}\n`);
      return 0;
    }

    case 'list': {
      const installed = db.list();
      const foreign = scanForeign({ db, home });
      process.stdout.write('registry:\n');
      for (const p of registry.list()) {
        process.stdout.write(`  ${p.id}@${p.version} (${p.source}) — ${p.description || p.name}\n`);
      }
      process.stdout.write('\ninstalled:\n');
      if (!installed.length) process.stdout.write('  (none)\n');
      for (const p of installed) {
        process.stdout.write(`  ${p.id}@${p.version} host=${p.host} level=${p.level} scope=${p.scope} ${p.enabled === false ? '[disabled]' : '[enabled]'} effects=${p.effects.length}\n`);
      }
      const foreignCount = foreign.filter((f) => !f.owned).length;
      process.stdout.write(`\nforeign items on this machine: ${foreignCount} (run \`aimux detect\`)\n`);
      return 0;
    }

    case 'install': {
      await maybePromptDashboard(clientConfig, flags);
      const ids = flags.all
        ? registry.list().map((p) => p.id)
        : [args._[1]].filter(Boolean);
      if (!ids.length) {
        process.stderr.write('usage: aimux install <pluginId|--all> [--host h] [--level 1|2|3] [--scope user|project]\navailable: '
          + registry.list().map((p) => p.id).join(', ') + '\n');
        return 2;
      }
      let okAll = true;
      for (const id of ids) {
        const entry = registry.get(id);
        if (!entry) { process.stderr.write(`[fail] unknown plugin: ${id}\n`); okAll = false; continue; }
        const plugin = await registry.load(id);
        const declared = Array.isArray(entry.manifest.installOptions) ? entry.manifest.installOptions : [];
        const overrides = {};
        if (flags.set) {
          const parsed = parseSetFlags(flags.set);
          for (const o of declared) if (o.key in parsed) overrides[o.key] = parsed[o.key];
        }
        const result = await installPlugin(registry, db, id, {
          host: flags.host || 'auto', level: flags.level || 'auto', scope: flags.scope || 'user',
          home, pluginConfig: { ...pluginConfig(clientConfig, plugin.defaults, id), ...overrides },
          configOverrides: Object.keys(overrides).length ? overrides : undefined,
        });
        if (result.ok) {
          process.stdout.write(`[ok] ${id} -> host=${result.hostId} level=${result.level} scope=${result.scope}, ${result.applied.length} effect(s)\n`);
          for (const n of result.notes || []) process.stdout.write(`  ${n}\n`);
        } else {
          process.stderr.write(`[fail] ${id}: ${result.error}\n`);
          okAll = false;
        }
      }
      return okAll ? 0 : 1;
    }

    case 'uninstall': {
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux uninstall <pluginId> [--host h] [--scope user|project]\n'); return 2; }
      const result = await uninstallPlugin(registry, db, id, {
        home, host: flags.host || null, scope: flags.scope || null,
      });
      if (!result.ok) { process.stderr.write(`[fail] ${result.error}\n`); return 1; }
      process.stdout.write(`[ok] ${id}: removed ${result.removed} effect(s) across ${result.records} install record(s); host restored\n`);
      for (const n of result.notes || []) process.stdout.write(`  ${n}\n`);
      return 0;
    }

    case 'import': {
      const result = importMany({ src: args._[1], home, registry });
      for (const r of result.imported) {
        process.stdout.write(`[ok] imported ${r.id} -> ${r.dir}\n`);
        for (const n of r.notes || []) process.stdout.write(`  ${n}\n`);
      }
      for (const f of result.failed) process.stderr.write(`[fail] ${f.path}: ${f.error}\n`);
      if (!result.ok) {
        if (result.error) process.stderr.write(`[fail] ${result.error}\n`);
        return 1;
      }
      return 0;
    }

    case 'remove-plugin': {
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux remove-plugin <pluginId> [--yes]\n'); return 2; }
      if (!flags.yes) {
        const ok = await confirm(`Delete imported plugin "${id}" from ${home}/plugins? [y/N] `);
        if (!ok) { process.stdout.write('aborted\n'); return 0; }
      }
      const result = removeUserPlugin({ id, home, registry, db });
      if (!result.ok) { process.stderr.write(`[fail] ${result.error}\n`); return 1; }
      process.stdout.write(`[ok] removed plugin: ${id}\n`);
      return 0;
    }

    case 'repo': {
      const sub = args._[1];
      const target = args._[2];
      const repos = await import('./repos.js');
      if (sub === 'add') {
        const r = repos.addRepo(home, target);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        const fr = await repos.refreshRepo(home, target);
        process.stdout.write(`[ok] repo added: ${target}\n`);
        if (fr.ok) process.stdout.write(`  ${fr.name || target}: ${fr.count} plugin(s)\n`);
        else process.stderr.write(`  [warn] 首次刷新失败: ${fr.error}\n`);
        return fr.ok ? 0 : 1;
      }
      if (sub === 'list') {
        const list = repos.listRepos(home);
        if (!list.length) { process.stdout.write('no repos (aimux repo add <url>)\n'); return 0; }
        for (const r of list) {
          process.stdout.write(`${r.name || '(未命名)'}${r.official ? '（官方）' : ''}  ${r.url}\n  ${r.pluginCount} plugin(s), refreshed: ${r.fetchedAt || 'never'}${r.error ? `  [error: ${r.error}]` : ''}\n`);
        }
        // 渠道（updates.channel）：索引条目带 channels.<渠道> 时看渠道版本
        const channel = String(clientConfig.updates?.channel || 'latest');
        const plugins = repos.listRepoPlugins(home, { channel });
        if (plugins.length) {
          process.stdout.write('\navailable:\n');
          for (const p of plugins) process.stdout.write(`  ${p.id}@${p.version}${p.channel ? ` (${p.channel} 渠道)` : ''} (${p.repoName || p.repo}) — ${p.description || p.name || ''}\n`);
        }
        const updates = repos.checkRepoUpdates(home, registry, { channel });
        if (updates.length) {
          process.stdout.write('\nupdates available:\n');
          for (const u of updates) {
            process.stdout.write(u.blocked
              ? `  ${u.id}: ${u.from} -> ${u.to}  [需 aimux>=${u.minClient}——先 aimux update 升级客户端]\n`
              : `  ${u.id}: ${u.from} -> ${u.to}  (aimux repo update ${u.id})\n`);
          }
        }
        return 0;
      }
      if (sub === 'refresh') {
        const results = target ? [await repos.refreshRepo(home, target).then((r) => ({ url: target, ...r }))] : await repos.refreshAllRepos(home);
        let okAll = true;
        for (const r of results) {
          if (r.ok) process.stdout.write(`[ok] ${r.url}: ${r.count} plugin(s)\n`);
          else { process.stderr.write(`[fail] ${r.url}: ${r.error}\n`); okAll = false; }
        }
        return okAll ? 0 : 1;
      }
      if (sub === 'remove') {
        const r = repos.removeRepo(home, target);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${r.note}\n`);
        return 0;
      }
      if (sub === 'install') {
        if (!target) { process.stderr.write('usage: aimux repo install <id> [--repo url] [--host h] [--level l] [--scope s] [--set k=b,...]\n'); return 2; }
        await maybePromptDashboard(clientConfig, flags);
        const overrides = flags.set ? parseSetFlags(flags.set) : {};
        const r = await repos.installRepoPlugin({
          home, registry, db, id: target, repoUrl: flags.repo || null,
          host: flags.host || 'auto', level: flags.level || 'auto', scope: flags.scope || 'user',
          channel: flags.channel || clientConfig.updates?.channel || 'latest',
          pluginConfig: overrides, configOverrides: Object.keys(overrides).length ? overrides : undefined,
        });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${target} 从仓库安装完成 -> host=${r.hostId} level=${r.level} scope=${r.scope}\n`);
        for (const n of r.notes || []) process.stdout.write(`  ${n}\n`);
        return 0;
      }
      if (sub === 'update') {
        if (!target) { process.stderr.write('usage: aimux repo update <id>\n'); return 2; }
        const r = await repos.updateRepoPlugin({ home, registry, db, id: target, channel: clientConfig.updates?.channel || 'latest' });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${target} updated to v${r.version} (${(r.upgraded || []).join(', ')})\n`);
        for (const n of r.notes || []) process.stdout.write(`  ${n}\n`);
        return 0;
      }
      process.stderr.write('usage: aimux repo <add|list|refresh|remove|install|update> ...\n');
      return 2;
    }

    case 'skills': {
      const sub = args._[1];
      if (sub === 'import') {
        const target = args._[2];
        if (!target) { process.stderr.write('usage: aimux skills import <dir|gh:owner/repo|git-url|github-url>\n'); return 2; }
        const r = isGitish(target) ? importSkillGit({ home, url: target }) : importLocalSkill({ home, dir: target });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        const imported = r.imported || [r];
        for (const s of imported) process.stdout.write(`[ok] imported: ${s.name}${s.overwritten ? '（覆盖旧版本）' : ''}\n`);
        for (const f of r.failed || []) process.stderr.write(`[fail] ${f.path}: ${f.error}\n`);
        return 0;
      }
      if (sub === 'import-zip') {
        const file = args._[2];
        if (!file) { process.stderr.write('usage: aimux skills import-zip <file.zip>\n'); return 2; }
        let buf;
        try { buf = fs.readFileSync(file); } catch (err) { process.stderr.write(`[fail] 读取失败: ${err.message}\n`); return 1; }
        const r = importSkillZip({ home, buf });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        for (const s of r.imported) process.stdout.write(`[ok] imported: ${s.name}${s.overwritten ? '（覆盖旧版本）' : ''}\n`);
        for (const f of r.failed || []) process.stderr.write(`[fail] ${f.path}: ${f.error}\n`);
        return 0;
      }
      const lib = listLibrary(home);
      process.stdout.write(`skill library (${home}/skills):\n`);
      if (!lib.length) process.stdout.write('  (none)\n');
      for (const s of lib) {
        const on = Object.entries(s.hosts).filter(([, v]) => v).map(([h]) => h).join(', ');
        process.stdout.write(`  ${s.name}${s.description ? ` — ${s.description}` : ''}${on ? `  [installed: ${on}]` : ''}\n`);
      }
      const disco = discoverSkills({ home, registry });
      const local = importableLocalSkills(home, process.cwd());
      process.stdout.write(`\ndiscoverable: ${disco.length} · importable local: ${local.length} — 在面板 Skills 页管理（aimux dashboard）\n`);
      return 0;
    }

    case 'enable':
    case 'disable': {
      const id = args._[1];
      if (!id) { process.stderr.write(`usage: aimux ${cmd} <pluginId>\n`); return 2; }
      const plugin = await registry.load(id).catch(() => null);
      const result = await setPluginEnabled(registry, db, id, cmd === 'enable', {
        home, host: flags.host || null, scope: flags.scope || null,
        pluginConfig: plugin ? pluginConfig(clientConfig, plugin.defaults, id) : {},
      });
      if (!result.ok) { process.stderr.write(`[fail] ${result.error}\n`); return 1; }
      process.stdout.write(`[ok] ${id} ${cmd}d\n`);
      return 0;
    }

    case 'upgrade': {
      if (flags['all-builtin'] || flags.builtin) {
        const r = await syncBuiltinPlugins(registry, db, { home, clientConfig });
        if (!r.total) {
          process.stdout.write('[ok] 所有内置插件的宿主配置均已是最新，无需同步\n');
          return 0;
        }
        for (const item of r.results) {
          if (item.ok) process.stdout.write(`[ok] ${item.id} 已同步至 v${item.version} (${(item.upgraded || []).join(', ')})\n`);
          else process.stderr.write(`[fail] ${item.id}: ${item.error}\n`);
        }
        for (const n of r.notes) process.stdout.write(`  ${n}\n`);
        if (!r.ok) return 1;
        process.stdout.write(`[ok] 已同步 ${r.synced}/${r.total} 个内置插件的宿主配置\n`);
        return 0;
      }
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux upgrade <pluginId>|--all-builtin [--host h] [--scope user|project] [--set key=bool,...]\n'); return 2; }
      const plugin = await registry.load(id).catch(() => null);
      const result = await upgradePlugin(registry, db, id, {
        home, host: flags.host || null, scope: flags.scope || null,
        pluginConfig: plugin ? pluginConfig(clientConfig, plugin.defaults, id) : {},
        configOverrides: flags.set ? parseSetFlags(flags.set) : undefined,
      });
      if (!result.ok) { process.stderr.write(`[fail] ${result.error}\n`); return 1; }
      process.stdout.write(`[ok] ${id} upgraded to v${result.version} (${result.upgraded.join(', ')})\n`);
      for (const n of result.notes || []) process.stdout.write(`  ${n}\n`);
      return 0;
    }

    case 'update': {
      // 客户端本体自更新：仅 npm 全局安装形态可自我更新；源码目录运行提示 git pull
      const { installMethodOf, updateSourceOf, fetchLatestVersion, runNpmUpdate, isNewer, CLIENT_VERSION } = await import('./lib/selfUpdate.js');
      const method = installMethodOf();
      if (method === 'desktop') {
        process.stdout.write('当前为 Windows 桌面安装版——请在桌面端「更新与维护」中检查并安装新版安装包（或前往 GitHub Releases 下载）\n');
        return 0;
      }
      if (method !== 'npm') {
        process.stdout.write('当前从源码目录运行（非 npm 全局安装）——用 git pull 更新源码，或改用 npm i -g aimux 安装正式版\n');
        return 0;
      }
      const src = updateSourceOf(clientConfig);
      if (flags.channel) src.tag = String(flags.channel).trim() || src.tag;
      if (flags.registry) src.base = String(flags.registry).trim().replace(/\/+$/, '') || src.base;
      process.stdout.write(`检查 ${src.base}/aimux/${src.tag} …（当前 v${CLIENT_VERSION}）\n`);
      const latest = await fetchLatestVersion({ base: src.base, tag: src.tag });
      if (latest && !isNewer(latest, CLIENT_VERSION)) {
        process.stdout.write(`已是最新（v${CLIENT_VERSION}）\n`);
        return 0;
      }
      if (latest) process.stdout.write(`发现新版本 v${latest}——开始更新…\n`);
      else process.stdout.write('无法查询最新版本（离线或 registry 不可达）——仍按配置通道尝试更新…\n');
      const r = await runNpmUpdate(src);
      if (!r.ok) {
        process.stderr.write(`[fail] 更新失败：${r.error || 'npm 异常'}${r.tail ? `\n${r.tail.slice(-800)}` : ''}\n`);
        return 1;
      }
      process.stdout.write('[ok] 更新完成——重启 dashboard（aimux dashboard）/桌面端后生效\n');
      // 磁盘上的 plugins/*/plugin.json 已是新版：重新扫描注册表，检测需要重放的宿主配置。
      // 插件代码下次触发即生效；宿主接线默认经用户确认（或 --sync-plugins）后才重放。
      registry.refresh();
      const stale = listOutdatedBuiltinRecords(registry, db);
      if (stale.length) {
        const syncNow = flags['sync-plugins'] === true
          || (!flags['no-sync-plugins'] && await confirm(`检测到 ${stale.length} 条内置插件宿主配置待同步（hooks/技能等），是否立即重放？[y/N] `));
        if (syncNow) {
          const sr = await syncBuiltinPlugins(registry, db, { home, clientConfig });
          for (const n of sr.notes) process.stdout.write(`  ${n}\n`);
          if (!sr.ok) { process.stderr.write(`[warn] 部分内置插件同步失败：${sr.error}\n`); return 1; }
          process.stdout.write(`[ok] 已同步 ${sr.synced}/${sr.total} 个内置插件的宿主配置\n`);
        } else {
          process.stdout.write(`  插件代码下次触发即生效；稍后可在面板一键同步，或运行「aimux upgrade --all-builtin」（共 ${stale.length} 条记录）\n`);
        }
      }
      return 0;
    }

    case 'rollback': {
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux rollback <pluginId> [--version x.y.z]\n'); return 2; }
      const r = await rollbackPlugin(registry, db, id, { home, version: flags.version || null });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] ${id} 已回滚到 v${r.version}\n`);
      for (const n of r.notes || []) process.stdout.write(`  ${n}\n`);
      return 0;
    }

    case 'logs': {
      const rows = readLogs(home, {
        tail: flags.tail ? Number(flags.tail) : 100,
        level: typeof flags.level === 'string' ? flags.level : null,
      });
      if (!rows.length) { process.stdout.write('no logs yet\n'); return 0; }
      for (const r of rows) {
        process.stdout.write(`${r.ts} [${r.level}] ${r.src}: ${r.msg}${r.extra ? ` ${JSON.stringify(r.extra)}` : ''}\n`);
      }
      return 0;
    }

    case 'doctor': {
      const ids = args._[1] ? [args._[1]] : db.list().map((p) => p.id);
      if (!ids.length) { process.stdout.write('no plugins installed\n'); }
      let okAll = true;
      for (const id of ids) {
        const r = doctorPlugin(db, id, { home, registry });
        if (r.ok) process.stdout.write(`[ok] ${id}\n`);
        else {
          okAll = false;
          for (const p of r.problems) process.stdout.write(`[problem] ${id}: ${p}\n`);
        }
      }
      return okAll ? 0 : 1;
    }

    /**
     * ACP 桥：`aimux acp-bridge -- <真实agent命令…>`（由 ACP 客户端如 Zed 启动）。
     * 长驻进程：agent 退出桥才退，退出码跟随 agent。
     */
    case 'acp-bridge': {
      const agentArgv = args._.slice(1);
      if (!agentArgv.length) {
        process.stderr.write('用法：aimux acp-bridge -- <agent命令与参数>（如 gemini --acp / claude-agent-acp）\n');
        return 2;
      }
      const { runAcpBridge } = await import('./acp/bridge.js');
      return runAcpBridge({ agentArgv, home, store, registry, db, clientConfig });
    }

    /** 把桥注册进 ACP 客户端（当前实现 Zed；写前备份，--remove 精确移除）。 */
    case 'acp-setup': {
      const { acpSetup } = await import('./acp/setup.js');
      return acpSetup({ flags, stdout: process.stdout, stderr: process.stderr });
    }

    case 'detect': {
      const items = scanForeign({ db, home });
      const foreign = items.filter((i) => !i.owned);
      const owned = items.filter((i) => i.owned);
      if (owned.length) {
        process.stdout.write('managed by aimux:\n');
        for (const i of owned) process.stdout.write(`  ${i.name}  ${i.detail}\n`);
      }
      process.stdout.write('\nforeign (not managed by aimux):\n');
      if (!foreign.length) process.stdout.write('  (none)\n');
      for (const i of foreign) {
        process.stdout.write(`  ${i.id}  ${i.kind}  ${i.name}\n    ${i.detail}\n    at ${i.location}\n    removable: ${i.removable ? 'yes (aimux remove ' + i.id + ')' : "no — use the host's own tooling"}\n`);
      }
      return 0;
    }

    case 'adopt': {
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux adopt <foreignId>\n'); return 2; }
      const { adoptForeign } = await import('./foreign.js');
      const item = scanForeign({ db, home }).find((i) => i.id === id);
      if (!item) { process.stderr.write(`[fail] no such foreign item: ${id}\n`); return 1; }
      const r = adoptForeign({ db, item });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] 已接管: ${item.name}（${id}）—— 现在可以用 enable/disable/uninstall 管理它\n`);
      return 0;
    }

    case 'mcp': {
      const sub = args._[1];
      const name = args._[2];
      const mcp = await import('./mcp.js');
      if (sub === 'list' || !sub) {
        const lib = mcp.listMcpLibrary(home);
        process.stdout.write(`MCP library (${home}/mcp):\n`);
        if (!lib.length) process.stdout.write('  (none)\n');
        const inv = mcp.inventoryMcp({ home, projectDir: process.cwd() });
        for (const d of lib) {
          const target = defTargetSummary(d);
          const on = inv.filter((i) => i.name === d.name && i.managed).map((i) => `${i.host}/${i.scope}`).join(', ');
          process.stdout.write(`  ${d.name}  [${d.type}] ${target}${on ? `  [deployed: ${on}]` : ''}\n`);
        }
        const unmanaged = inv.filter((i) => !i.managed);
        if (unmanaged.length) {
          process.stdout.write('\nunmanaged (in host configs, not in library):\n');
          for (const i of unmanaged) {
            process.stdout.write(`  ${i.name}  ${i.host}/${i.scope}  at ${i.file}\n    adopt: aimux mcp adopt ${i.name} --host ${i.host} --scope ${i.scope}\n`);
          }
        }
        return 0;
      }
      if (!name) { process.stderr.write(`usage: aimux mcp ${sub} <name> ...\n`); return 2; }
      if (sub === 'add') {
        const input = flags.url
          ? { name, url: flags.url }
          : { name, ...(flags.cmd ? splitCmd(flags.cmd) : {}) };
        const r = mcp.saveMcp(home, input);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${r.overwritten ? 'updated' : 'added'}: ${r.name}\n`);
        return 0;
      }
      if (sub === 'deploy' || sub === 'undeploy' || sub === 'adopt') {
        const host = flags.host;
        if (!host) { process.stderr.write(`usage: aimux mcp ${sub} ${name} --host claude-code|cursor [--scope user|project]\n`); return 2; }
        const fn = sub === 'deploy' ? mcp.deployMcp : sub === 'undeploy' ? mcp.undeployMcp : mcp.adoptMcp;
        const r = fn({ home, name, host, scope: flags.scope || 'user', projectDir: process.cwd() });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${name}: ${sub}${r.unchanged ? '（无变化）' : ''} -> ${host}/${flags.scope || 'user'}\n`);
        return 0;
      }
      if (sub === 'probe') {
        const def = mcp.listMcpLibrary(home).find((d) => d.name === name);
        if (!def) { process.stderr.write(`[fail] 库中没有: ${name}\n`); return 1; }
        process.stdout.write(`probing ${name} (${def.type})...\n`);
        const r = await mcp.probeMcp(def);
        process.stdout.write(r.ok
          ? `[ok] reachable${r.latencyMs != null ? ` in ${r.latencyMs}ms` : ''}${r.status ? ` (http ${r.status})` : ''}\n`
          : `[fail] ${r.error}\n`);
        return r.ok ? 0 : 1;
      }
      if (sub === 'remove') {
        const r = mcp.removeMcp(home, name);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] removed from library: ${name}\n`);
        return 0;
      }
      process.stderr.write('usage: aimux mcp <list|add|deploy|undeploy|adopt|probe|remove> ...\n');
      return 2;
    }

    case 'prompts': {
      const sub = args._[1];
      const name = args._[2];
      const prompts = await import('./prompts.js');
      if (sub === 'list' || !sub || sub === 'add' && !name) {
        if (sub === 'add' && !name) { process.stderr.write('usage: aimux prompts add <name> --kind rule|command --file x.md\n'); return 2; }
        const lib = prompts.listPrompts(home);
        process.stdout.write(`prompt library (${home}/prompts):\n`);
        if (!lib.length) process.stdout.write('  (none)\n');
        for (const p of lib) {
          const on = p.placements.map((pl) => `${pl.host}/${pl.scope}`).join(', ');
          process.stdout.write(`  ${p.name}  [${p.kind}]${p.description ? ` — ${p.description}` : ''}${on ? `  [deployed: ${on}]` : ''}\n`);
        }
        return 0;
      }
      if (!name) { process.stderr.write(`usage: aimux prompts ${sub} <name> ...\n`); return 2; }
      if (sub === 'add') {
        let body = '';
        if (flags.file) {
          try { body = fs.readFileSync(flags.file, 'utf8'); } catch (e) { process.stderr.write(`[fail] ${e.message}\n`); return 1; }
        } else {
          body = await readStdin();
        }
        const r = prompts.savePrompt(home, { name, kind: flags.kind || 'rule', description: flags.desc || '', body });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${r.overwritten ? 'updated' : 'added'}: ${r.name}\n`);
        return 0;
      }
      if (sub === 'deploy' || sub === 'undeploy') {
        if (!flags.host) { process.stderr.write(`usage: aimux prompts ${sub} ${name} --host h [--scope user|project]\n`); return 2; }
        const fn = sub === 'deploy' ? prompts.deployPrompt : prompts.undeployPrompt;
        const r = fn({ home, name, host: flags.host, scope: flags.scope || 'user', projectDir: process.cwd() });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] ${name}: ${sub}${r.unchanged ? '（无变化）' : ''} -> ${flags.host}/${flags.scope || 'user'}\n`);
        return 0;
      }
      if (sub === 'remove') {
        const r = prompts.removePrompt(home, name);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] removed from library: ${name}\n`);
        return 0;
      }
      process.stderr.write('usage: aimux prompts <list|add|deploy|undeploy|remove> ...\n');
      return 2;
    }

    case 'create-plugin': {
      const scaffold = await import('./scaffold.js');
      const id = args._[1];

      // --from <git>：从模板仓创建（Obsidian sample-plugin 模式）——克隆后按导入流程走
      if (flags.from) {
        const { isGitish, normalizeGh, gitSync } = await import('../shared/git.js');
        const { importMany } = await import('./importer.js');
        if (!isGitish(flags.from)) { process.stderr.write(`[fail] --from 需要 git 地址（gh:owner/repo / GitHub / .git）: ${flags.from}\n`); return 1; }
        const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-from-'));
        try {
          gitSync(['clone', '--depth', '1', normalizeGh(flags.from), staging], os.tmpdir());
          try { fs.rmSync(path.join(staging, '.git'), { recursive: true, force: true }); } catch { /* best-effort */ }
          const r = importMany({ src: staging, home, registry });
          for (const p of r.imported || []) process.stdout.write(`[ok] imported: ${p.id || p.name || JSON.stringify(p)}\n`);
          for (const f of r.failed || []) process.stderr.write(`[fail] ${f.path}: ${f.error}\n`);
          if (!r.ok) return 1;
          return 0;
        } finally {
          try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* temp best-effort */ }
        }
      }

      // --bundle：零代码打包（非交互；交互式见无参形态）
      if (flags.bundle) {
        if (!id) { process.stderr.write('usage: aimux create-plugin <id> --bundle [--skills a,b] [--prompts p1,p2] [--skill-hosts h1,h2] [--hook "host:event:command"] [--instructions 一句话]\n'); return 2; }
        const hooks = [];
        if (flags.hook) {
          const m = String(flags.hook).match(/^([^:]+):([^:]+):([\s\S]+)$/);
          if (!m) { process.stderr.write('[fail] --hook 形如 "claude-code:UserPromptSubmit:node __PLUGIN_DIR__/scripts/x.mjs"\n'); return 2; }
          hooks.push({ host: m[1].trim(), event: m[2].trim(), command: m[3].trim() });
        }
        const r = scaffold.bundleDeclarativePlugin(home, {
          id, name: flags.name || '', description: flags.desc || '', version: flags.version || '0.1.0',
          skills: csvList(flags.skills), prompts: csvList(flags.prompts), skillHosts: csvList(flags['skill-hosts']),
          hooks, instructions: flags.instructions || '', tags: csvList(flags.tags),
        });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] 已创建零代码插件: ${r.dir}\n  安装：aimux install ${r.id}；发布：aimux-repo build "${r.dir}"\n`);
        return 0;
      }

      // 无 id + TTY → npm init 式交互向导
      if (!id) {
        if (!process.stdin.isTTY) { process.stderr.write('usage: aimux create-plugin <id> [--template blank|hook|command|page] [--bundle ...] [--from gh:o/r]\n'); return 2; }
        return await createPluginInteractive({ home, scaffold });
      }

      const r = scaffold.createPlugin(home, { id, description: flags.desc || '', template: flags.template || 'blank' });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] 已创建: ${r.dir}\n`);
      return 0;
    }

    case 'create-skill':
    case 'create-prompt': {
      const name = args._[1];
      if (!name) { process.stderr.write(`usage: aimux ${cmd} <name> [--desc 描述]\n`); return 2; }
      const scaffold = await import('./scaffold.js');
      const r = cmd === 'create-skill' ? scaffold.createSkill(home, { name, description: flags.desc || '' })
        : scaffold.createPrompt(home, { name, kind: flags.kind || 'rule', description: flags.desc || '' });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] 已创建: ${r.dir || `${home}/prompts/${r.name}.md`}\n`);
      return 0;
    }

    case 'export': {
      const { exportProfile } = await import('./profile.js');
      const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
      const profile = exportProfile({ home, clientConfig, db, version });
      const file = flags.file || `aimux-profile-${new Date().toISOString().slice(0, 10)}.json`;
      fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`);
      process.stdout.write(`[ok] 已导出: ${file}（插件 ${profile.plugins.length} 条记录 / 技能 ${profile.skills.length} / 提示词 ${profile.prompts.length} / MCP ${profile.mcp.length} / 仓库 ${profile.repos.length}）\n`);
      return 0;
    }

    case 'import-profile': {
      const file = args._[1];
      if (!file) { process.stderr.write('usage: aimux import-profile <file.json> [--apply] [--yes]\n'); return 2; }
      let data;
      try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (e) { process.stderr.write(`[fail] ${e.message}\n`); return 1; }
      const apply = Boolean(flags.apply);
      if (apply && !flags.yes) {
        const okGo = await confirm(`将按 profile 中的安装记录重放安装到对应宿主（仅注册表中存在的插件）。继续？ [y/N] `);
        if (!okGo) { process.stdout.write('aborted\n'); return 0; }
      }
      const { importProfile } = await import('./profile.js');
      const r = await importProfile({ home, db, registry, data, apply, installPluginFn: installPlugin });
      if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
      process.stdout.write(`[ok] 恢复: 技能 ${r.skills} / 提示词 ${r.prompts} / MCP ${r.mcp} / 仓库 ${r.repos}\n`);
      for (const p of r.pluginsInstalled) process.stdout.write(`  已安装: ${p}\n`);
      for (const p of r.pluginsPending) process.stdout.write(`  待处理: ${p.id}@${p.host}/${p.scope} — ${p.reason}\n`);
      if (r.pluginsPending.length && !apply) process.stdout.write('（加 --apply 可自动重放注册表中存在的插件安装）\n');
      return 0;
    }

    case 'profile': {
      const sub = args._[1];
      const name = args._[2];
      const prof = await import('./profile.js');
      if (sub === 'save') {
        if (!name) { process.stderr.write('usage: aimux profile save <name>\n'); return 2; }
        const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
        const r = prof.saveNamedProfile({ home, name, clientConfig, db, version });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        const c = r.counts;
        process.stdout.write(`[ok] 档案「${r.name}」已保存（插件 ${c.plugins} / 技能 ${c.skills} / 提示词 ${c.prompts} / MCP ${c.mcp} / 仓库 ${c.repos}）\n  ${r.file}\n`);
        return 0;
      }
      if (sub === 'list') {
        const list = prof.listNamedProfiles(home);
        process.stdout.write(`named profiles (${home}/profiles):\n`);
        if (!list.length) process.stdout.write('  (none) —— aimux profile save <name> 保存当前状态为命名档案\n');
        for (const p of list) {
          const c = p.counts;
          process.stdout.write(`  ${p.name}${p.savedAt ? `  (${p.savedAt.slice(0, 10)})` : ''}${c ? `  插件${c.plugins}/技能${c.skills}/提示词${c.prompts}/MCP${c.mcp}/仓库${c.repos}` : ''}\n`);
        }
        return 0;
      }
      if (sub === 'apply') {
        if (!name) { process.stderr.write('usage: aimux profile apply <name> [--yes]\n'); return 2; }
        const got = prof.readNamedProfile(home, name);
        if (!got.ok) { process.stderr.write(`[fail] ${got.error}\n`); return 1; }
        if (!flags.yes) {
          const okGo = await confirm(`将按档案「${got.name}」恢复库与仓库，并重放注册表中存在的插件安装。继续？ [y/N] `);
          if (!okGo) { process.stdout.write('aborted\n'); return 0; }
        }
        const r = await prof.importProfile({ home, db, registry, data: got.data, apply: true, installPluginFn: installPlugin });
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] 档案「${got.name}」已应用: 技能 ${r.skills} / 提示词 ${r.prompts} / MCP ${r.mcp} / 仓库 ${r.repos}\n`);
        for (const p of r.pluginsInstalled) process.stdout.write(`  已安装: ${p}\n`);
        for (const p of r.pluginsPending) process.stdout.write(`  待处理: ${p.id}@${p.host}/${p.scope} — ${p.reason}\n`);
        return 0;
      }
      if (sub === 'delete') {
        if (!name) { process.stderr.write('usage: aimux profile delete <name> [--yes]\n'); return 2; }
        if (!flags.yes) {
          const okGo = await confirm(`删除档案「${name}」？（不影响已安装的插件与库） [y/N] `);
          if (!okGo) { process.stdout.write('aborted\n'); return 0; }
        }
        const r = prof.deleteNamedProfile(home, name);
        if (!r.ok) { process.stderr.write(`[fail] ${r.error}\n`); return 1; }
        process.stdout.write(`[ok] 档案「${r.name}」已删除\n`);
        return 0;
      }
      process.stderr.write('usage: aimux profile <save|list|apply|delete> <name> [--yes]\n');
      return 2;
    }

    case 'remove': {
      const id = args._[1];
      if (!id) { process.stderr.write('usage: aimux remove <foreignId> [--yes]\n'); return 2; }
      const item = scanForeign({ db, home }).find((i) => i.id === id);
      if (!item) { process.stderr.write(`[fail] no such foreign item: ${id}\n`); return 1; }
      if (!item.removable) { process.stderr.write(`[fail] not removable by aimux: ${item.name} — ${item.detail}\n`); return 1; }
      if (!flags.yes) {
        const ok = await confirm(`Remove "${item.name}" (${item.detail}) from ${item.location}? A backup is written first. [y/N] `);
        if (!ok) { process.stdout.write('aborted\n'); return 0; }
      }
      const result = removeForeign(item);
      if (!result.ok) { process.stderr.write(`[fail] ${result.error}\n`); return 1; }
      process.stdout.write(`[ok] removed: ${item.name}\n`);
      return 0;
    }

    case 'dashboard': {
      if (!clientConfig.dashboard.enabled) {
        process.stderr.write('dashboard disabled in config; edit $AIMUX_HOME/config.json to re-enable\n');
        return 1;
      }
      const { startDashboard } = await import('./dashboard/server.js');
      const { url } = await startDashboard({
        clientConfig, store, registry, db,
        port: flags.port ? Number(flags.port) : undefined,
        open: !flags['no-open'],
      });
      process.stdout.write(`aimux dashboard: ${url}\n(Ctrl+C to stop)\n`);
      return new Promise(() => {});
    }

    case 'desktop': {
      // Desktop-client form: dashboard served on loopback + app-mode browser
      // window (no address bar, own taskbar entry). Closing the window exits.
      try {
        const { startDashboard } = await import('./dashboard/server.js');
        const { findAppBrowser, openAppWindow, createDesktopSession, probeExistingDashboard } = await import('./desktop.js');
        const wantPort = flags.port ? Number(flags.port) : (Number(clientConfig.dashboard?.port) || 4783);
        const browser = findAppBrowser();
        // Reuse an already-running aimux dashboard on the preferred port instead of
        // hitting EADDRINUSE -> random port, which strands restored `--app` windows
        // on the old port with ERR_CONNECTION_REFUSED.
        const existing = await probeExistingDashboard(wantPort);
        if (existing) {
          if (!browser) {
            process.stdout.write(`no app-mode browser found; open ${existing.url} in your browser\n`);
            return 0;
          }
          process.stdout.write(`aimux desktop: ${existing.url} (${browser.name}, reused)\n`);
          const session = createDesktopSession();
          const child = openAppWindow(browser, existing.url);
          await session.waitForClose(child);
          return 0;
        }
        const session = createDesktopSession();
        const { server, url } = await startDashboard({
          clientConfig, store, registry, db,
          port: flags.port ? Number(flags.port) : undefined,
          open: false,
          desktopSession: session,
        });
        if (!browser) {
          process.stdout.write(`no app-mode browser found; open ${url} in your browser\n`);
          return new Promise(() => {});
        }
        process.stdout.write(`aimux desktop: ${url} (${browser.name})\n`);
        const child = openAppWindow(browser, url);
        await session.waitForClose(child);
        server.close();
        return 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logEvent(home, 'error', 'desktop', `桌面窗口启动失败：${message}`);
        process.stderr.write(`[fail] aimux desktop: ${message}\n`);
        return 1;
      }
    }

    case 'shims': {
      // 包装器（L3 shim）管理。aimux 的产品红线：绝不自动写用户 PATH——
      // 这里全部操作都是用户显式触发；off 仅清理历史版本遗留的全局注册。
      const sub = args._[1] || 'status';
      if (sub === 'env') {
        const dir = shimDir(home);
        const win = dir.replace(/\//g, '\\');
        process.stdout.write([
          '把下面任一条贴进你想启用输出压缩的终端（仅当前会话生效，不改动任何持久环境）：',
          '',
          '  PowerShell:',
          `    $env:Path = "${win};$env:Path"`,
          '  cmd:',
          `    set PATH=${win};%PATH%`,
          '  bash:',
          `    export PATH="${dir.replace(/\\/g, '/')}:\$PATH"`,
          '',
          '生效范围仅限该终端进程树；新开终端默认不启用。',
        ].join('\n') + '\n');
        return 0;
      }
      if (sub === 'status') {
        const dir = shimDir(home);
        let shimmed = [];
        try { shimmed = fs.readdirSync(dir).filter((f) => !f.endsWith('.cmd') && f !== 'aimux'); } catch { /* 无目录 */ }
        const reg = shimPathRegistered(home);
        process.stdout.write([
          `shim 目录: ${dir}（${fs.existsSync(dir) ? '存在' : '不存在'}）`,
          `包装命令: ${shimmed.length ? shimmed.join(', ') : '(无)'}`,
          `全局 PATH 注册: ${reg ? '已注册（历史遗留或手动添加）——「aimux shims off」可清理' : '未注册（默认，推荐）'}`,
        ].join('\n') + '\n');
        return 0;
      }
      if (sub === 'off') {
        const r = unregisterShimPath(home);
        process.stdout.write(`${r.ok ? r.note : `✗ ${r.error}`}\n`);
        return r.ok ? 0 : 1;
      }
      process.stderr.write(`unknown shims subcommand: ${sub}（可用 status / env / off）\n`);
      return 2;
    }

    case 'run': {
      const pluginId = args._[1];
      const command = args._[2];
      if (!pluginId || !command) {
        process.stderr.write('usage: aimux run <pluginId> <command> [args] [--flags]\n');
        return 2;
      }
      const plugin = await registry.load(pluginId).catch(() => null);
      if (!plugin?.commands?.[command]) {
        // hook 场景（宿主调起）：插件缺失/命令不存在也必须放行宿主——空操作 JSON + exit 0，
        // 错误进面板日志页。exit 2 会被宿主视为阻断（这次 model-switch 事故就是：
        // 校验收紧误伤了代码插件的 skills 字段 → 注册失败 → hook 直接卡死宿主）
        if (command.startsWith('hook:')) {
          logEvent(home, 'warn', pluginId, `hook ${command} 兜底放行：插件缺失或命令不存在（多半是旧注册残留——在面板重装/升级该插件可清理）`, { cwd: process.cwd() });
          process.stdout.write('{}');
          return 0;
        }
        process.stderr.write(`[fail] ${pluginId} has no command "${command}"\n`);
        return 2;
      }
      const config = pluginConfig(clientConfig, plugin.defaults, pluginId);
      return invokePluginCommand(home, pluginId, command, () => plugin.commands[command]({
        argv: args._.slice(3), flags, readStdin,
        store, config, clientConfig,
        stdout: process.stdout, stderr: process.stderr, env: process.env,
      }));
    }

    default: {
      // Plugin command shortcut: aimux compress -> token-saver compress, etc.
      for (const p of registry.list()) {
        const plugin = await registry.load(p.id).catch(() => null);
        if (plugin?.commands?.[cmd]) {
          const config = pluginConfig(clientConfig, plugin.defaults, p.id);
          return invokePluginCommand(home, p.id, cmd, () => plugin.commands[cmd]({
            argv: args._.slice(1), flags, readStdin,
            store, config, clientConfig,
            stdout: process.stdout, stderr: process.stderr, env: process.env,
          }));
        }
      }
      process.stderr.write(`unknown command: ${cmd}\n\n${HELP}`);
      return 2;
    }
  }
}
