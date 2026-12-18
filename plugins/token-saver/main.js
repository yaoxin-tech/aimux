/**
 * token-saver plugin module (see src/client/sdk.js for the contract).
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compressOutput } from './src/engine.js';
import { processPostToolUse, processReadDedup } from './src/claudeHooks.js';
import { runWrapped } from './src/wrapper.js';
import { startProxy } from './src/proxy.js';
import { summarize, recentOps } from './src/stats.js';
import { renderSavingsPage } from './src/page.js';
import { checkCommand, splitArgv } from './src/safety.js';
import { disambiguateNames, repsFor } from '../../src/client/lib/projectNames.js';
import { logEvent } from '../../src/client/log.js';

const AIMUX_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'aimux.js');

const DEFAULT_SHIM_COMMANDS = ['npm', 'npx', 'pytest', 'py.test', 'cargo', 'tsc', 'git', 'go', 'mvn'];

const defaults = {
  enabled: true,
  maxChars: 6000,
  headRatio: 0.35,
  tailRatio: 0.35,
  errorLineCap: 20,
  minSavingsChars: 64,
  // L3 wrapper capture cap (MB) per stream; beyond it only the tail is
  // compressed and the record is flagged inputCapped. Bounds wrapper memory.
  maxCaptureMB: 32,
  tokenRatio: { latin: 4.0, cjk: 1.5, other: 4.0 },
  skipEnvVar: 'SKIP_COMPRESS',
  cacheFullOutput: true,
  compressTools: ['Bash'],
  // PostToolUse on Read: identical re-reads within one session are replaced
  // by an "unchanged, see above" note (hash-verified, never blocks real reads).
  readDedup: true,
  shimCommands: DEFAULT_SHIM_COMMANDS,
  safety: {
    alwaysInteractive: [
      'vim', 'nvim', 'vi', 'nano', 'emacs', 'less', 'more', 'man',
      'top', 'htop', 'btop', 'ssh', 'telnet', 'ftp', 'sftp',
      'psql', 'mysql', 'mariadb', 'sqlite3', 'redis-cli', 'mongo', 'mongosh',
      'irb', 'pry', 'watch', 'ranger', 'mc', 'ncdu', 'lazygit', 'tig',
    ],
    replCommands: [
      'python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl',
      'php', 'bash', 'zsh', 'sh', 'fish', 'cmd', 'powershell', 'pwsh',
      'ghci', 'clojure', 'erl',
    ],
    interactivePatterns: [
      '\\b(tail|journalctl|kubectl\\s+logs|docker\\s+logs)\\s+[^\\n]*-f\\b',
      '\\bgit\\s+(rebase|add)\\s+[^\\n]*-(i|p)\\b',
      '\\bgit\\s+commit\\s*$',
      '\\b(docker|podman|kubectl)\\s+(exec|run|attach)\\b[^\\n]*\\s-i',
      '\\bssh\\b',
    ],
    operatorChars: ['|', '<', '>', ';', '&', '`'],
    operatorTokens: ['$(', '\n', '\r'],
  },
  rules: [
    { name: 'json', type: 'json', enabled: true, options: { stripNull: true, stripEmpty: false, maxParseChars: 1000000 } },
    {
      name: 'diff', type: 'diff', enabled: true,
      options: {
        contextLines: 3,
        excludePatterns: [
          'package-lock\\.json', 'yarn\\.lock', 'pnpm-lock\\.yaml',
          'composer\\.lock', 'Cargo\\.lock', 'Gemfile\\.lock',
          '.*\\.min\\.(js|css)', '(^|/)(dist|build|out)/', '.*\\.map$',
        ],
      },
    },
    { name: 'test', type: 'test', enabled: true, options: { contextLines: 2 } },
    { name: 'log', type: 'log', enabled: true, options: { minLines: 30, longLineCap: 2000 } },
    { name: 'text', type: 'text', enabled: true, options: { stripAnsi: true, maxBlankLines: 1, longLineCap: 2000 } },
  ],
  customRules: [],
  exclude: { commandPatterns: [], toolNames: [] },
};

function renderStatsText(summary) {
  const fmtNum = (n) => (n || 0).toLocaleString('en-US');
  const pct = (r) => `${((r || 0) * 100).toFixed(1)}%`;
  const t = summary.total;
  const lines = [];
  lines.push(`token-saver stats — period: ${summary.period}`);
  lines.push('');
  lines.push(`  operations:        ${fmtNum(t.count)}`);
  lines.push(`  original tokens:   ${fmtNum(t.originalTokens)}`);
  lines.push(`  compressed tokens: ${fmtNum(t.compressedTokens)}`);
  lines.push(`  saved tokens:      ${fmtNum(t.savedTokens)}  (${pct(t.ratio)})`);
  lines.push('');
  lines.push('  by trigger:');
  for (const [k, v] of Object.entries(summary.byTrigger)) {
    if (v.count) lines.push(`    ${k.padEnd(12)} ${fmtNum(v.savedTokens).padStart(10)} saved  (${pct(v.ratio)}, n=${v.count})`);
  }
  lines.push('');
  lines.push('  by measure:');
  for (const [k, v] of Object.entries(summary.byMeasure)) {
    if (v.count) lines.push(`    ${k.padEnd(12)} ${fmtNum(v.savedTokens).padStart(10)} saved  (n=${v.count})`);
  }
  if (summary.passthrough?.count) {
    lines.push('');
    lines.push(`  passthrough (engine saw, not compressed): ${fmtNum(summary.passthrough.count)}`);
    lines.push(`    by reason: ${Object.entries(summary.passthrough.byReason).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  if (Object.keys(summary.byHost).length) {
    lines.push('');
    lines.push('  by host:');
    for (const [k, v] of Object.entries(summary.byHost)) {
      lines.push(`    ${k.padEnd(16)} ${fmtNum(v.savedTokens).padStart(10)} saved  (${pct(v.ratio)})`);
    }
  }
  if (Object.keys(summary.byProject).length) {
    lines.push('');
    lines.push('  by project:');
    for (const [k, v] of Object.entries(summary.byProject)) {
      lines.push(`    ${String(k).padEnd(24)} ${fmtNum(v.savedTokens).padStart(10)} saved  (${pct(v.ratio)})`);
    }
  }
  return lines.join('\n');
}

/**
 * Shared PreToolUse decision core (Z Code + Cursor): rewrite known-heavy
 * shell commands to run through `aimux wrap`, so compression needs no agent
 * cooperation. Returns { first, cmd, output } to rewrite, or { first, cmd,
 * reason } to leave the command untouched (unlisted / unsafe / self) — the
 * reason is logged so the 日志「触发」view can answer "why wasn't this
 * command compressed?" instead of leaving a silent gap.
 */
function preToolDecide(payload, config) {
  const ti = payload?.tool_input || payload?.toolInput || {};
  const cmd = ti.command;
  if (typeof cmd !== 'string' || !cmd.trim()) return { cmd: '', first: '', code: 'no-command', reason: 'payload 无 command 字段（宿主 payload 结构不符或非 Bash 调用）' };
  const argv = splitArgv(cmd);
  const first = (argv[0] || '').replace(/\\/g, '/').split('/').pop()
    .replace(/\.(exe|bat|cmd|com|ps1)$/i, '').toLowerCase();
  // Never wrap ourselves (loop guard); safety before the heavy-list check so
  // `cd x && npm test` reports the real reason (chained), not "cd unlisted".
  if (!first) return { cmd, first, code: 'empty-command', reason: '空命令' };
  if (first === 'aimux' || cmd.includes('aimux.js')) return { cmd, first, code: 'aimux-self', reason: 'aimux 自身（防循环）' };
  const chk = checkCommand(cmd, config);
  if (!chk.safe) return { cmd, first, code: chk.reason, reason: `安全透传：${chk.reason}` };
  if (!(config.shimCommands || []).includes(first)) return { cmd, first, code: 'unlisted', reason: `不在重命令清单：${first}` };
  const base = `"${process.execPath}" "${AIMUX_BIN}"`;
  return {
    first,
    cmd,
    output: {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: { ...ti, command: `${base} wrap -- ${cmd}` },
      },
    },
  };
}

/**
 * Record a PreToolUse passthrough evaluation as a skipped op, so the panel's
 * 明细表 shows the host's activity (with the reason as its badge) instead of
 * looking dead whenever nothing qualified for rewriting. Zero token fields —
 * these never reached the engine; they aggregate only into passthrough stats.
 */
function recordEval(store, payload, host, d) {
  try {
    store?.append({
      plugin: 'token-saver', host, project: payload?.cwd || process.cwd(),
      trigger: 'hook-eval', tool: 'Bash', command: String(d.cmd || '').slice(0, 200),
      type: 'text', originalChars: 0, compressedChars: 0, measure: 'estimated',
      originalTokens: 0, compressedTokens: 0, savedTokens: 0, ratio: 0,
      skipped: d.code,
    });
  } catch { /* recording must not break the hook */ }
}

export default {
  defaults,

  /** Declarative install plan; the client applies + records + reverses it. */
  async planInstall({ host, level, scope, config = {}, ctx }) {
    if (level === 1 && host === 'claude-code') {
      return {
        effects: [
          { type: 'claude-hook', event: 'PostToolUse', matcher: 'Bash', timeout: 15, scope, pluginCommand: 'hook:post-tool' },
          { type: 'claude-hook', event: 'PostToolUse', matcher: 'Read', timeout: 15, scope, pluginCommand: 'hook:post-read' },
        ],
      };
    }
    if (level === 2) {
      return {
        effects: [
          { type: 'instructions', text: 'Register this command as the host\'s output filter:\n  aimux run token-saver hook:generic-post\n(stdin: raw tool output, stdout: compressed output)' },
        ],
      };
    }
    const homeDir = ctx?.home || '$AIMUX_HOME';
    if (host === 'zcode') {
      return {
        effects: [
          // Z Code is Claude-Code-derived: native local plugin (visible in
          // its plugin panel) whose skill steers the agent to wrap verbose
          // commands with aimux; hooks there can't rewrite tool output.
          { type: 'zcode-plugin' },
          { type: 'shim', commands: defaults.shimCommands, wrapCommand: 'wrap' },
          { type: 'instructions', text: [
            'Z Code 已通过原生插件接入，无需手动配置：',
            '1) 本地插件 aimux@inline 已注册进 Z Code（~/.zcode/cli/config.json），',
            '   重启 Z Code 后在插件面板即可看到 aimux 插件。',
            '2) 插件内置技能会让 Agent 运行构建/测试/日志等冗长命令时自动走 aimux 压缩，',
            '   输出进入上下文前已瘦身 —— 这就是省 token 的地方。',
            `3) shim 目录已写入用户 PATH（备份在 ${homeDir}/client/），重启终端后手动跑命令也会被压缩。`,
            '4) 面板没有记录 = 还没有命令经过压缩；让 Agent 跑一次构建/测试即可看到数据。',
            '提示：若安装时 Z Code 正在运行，请先完全退出再装，避免它退出时覆盖配置。',
          ].join('\n') },
        ],
      };
    }
    if (host === 'cursor') {
      const effects = [];
      if (config.cursorAuto) {
        // Cursor's hook layer is Claude-compatible (verified in the binary):
        // PreToolUse honors updatedInput, so heavy Shell commands are
        // rerouted through `aimux wrap` before they run. The skill stays
        // installed for the commands hooks deliberately skip (pipes etc.).
        effects.push({ type: 'cursor-hook', event: 'PreToolUse', matcher: 'Shell', timeout: 15, scope, pluginCommand: 'hook:cursor-pre' });
      }
      effects.push(
        { type: 'skill-steer', host },
        { type: 'shim', commands: defaults.shimCommands, wrapCommand: 'wrap' },
        { type: 'instructions', text: [
          config.cursorAuto ? 'Cursor 已按全自动模式接入：' : 'Cursor 已通过技能引导接入，无需手动配置：',
          config.cursorAuto
            ? `1) PreToolUse hook 已写入 ${scope === 'project' ? '项目 .cursor/hooks.json' : '~/.cursor/hooks.json'}，npm/git/mvn 等重命令到达 shell 前自动改道压缩（新对话生效），`
            : '1) 用户级技能已装入 ~/.cursor/skills/aimux-token-saver（Cursor 技能列表可见），',
          ...(config.cursorAuto
            ? ['   技能与 shim 仍保留：管道/重定向等 hook 不改写的命令由技能引导走 aimux wrap。']
            : ['   重启 Cursor 后，Agent 运行构建/测试/日志等冗长命令时会自动走 aimux 压缩。']),
          `2) shim 目录已写入用户 PATH（备份在 ${homeDir}/client/），重启终端后手动跑命令也会被压缩。`,
          '3) 面板没有记录 = 还没有命令经过压缩；让 Agent 跑一次构建/测试即可看到数据。',
        ].join('\n') },
      );
      return { effects };
    }
    if (host === 'atlasbuddy') {
      const effects = [];
      if (config.atlasAuto) {
        // This host's hook layer is Claude-compatible (verified in its
        // official user guide): PreToolUse honors updatedInput and a "Bash"
        // matcher maps to its terminal tool, so heavy commands are rerouted
        // through `aimux wrap` before they run. The skill stays installed
        // for the commands hooks deliberately skip (pipes etc.).
        effects.push({ type: 'atlas-hook', event: 'PreToolUse', matcher: 'Bash', timeout: 15, scope, pluginCommand: 'hook:atlas-pre' });
      }
      effects.push(
        { type: 'skill-steer', host },
        { type: 'shim', commands: defaults.shimCommands, wrapCommand: 'wrap' },
        { type: 'instructions', text: [
          config.atlasAuto ? 'AtlasBuddy 已按全自动模式接入：' : 'AtlasBuddy 已通过技能引导接入，无需手动配置：',
          config.atlasAuto
            ? `1) PreToolUse hook 已写入 ${scope === 'project' ? '项目 .atlas/hooks/aimux-token-saver.json' : '~/.atlas/hooks/aimux-token-saver.json'}，npm/git/mvn 等重命令到达终端前自动改道压缩（新会话生效），`
            : '1) 技能已装入 ~/.atlas/skills/aimux-token-saver（该端默认扫描，新会话生效），',
          ...(config.atlasAuto
            ? ['   技能与 shim 仍保留：管道/重定向等 hook 不改写的命令由技能引导走 aimux wrap。']
            : ['   新会话里 Agent 运行构建/测试/日志等冗长命令时会自动走 aimux 压缩。']),
          `2) shim 目录已写入用户 PATH（备份在 ${homeDir}/client/），重启终端后手动跑命令也会被压缩。`,
          '3) 面板没有记录 = 还没有命令经过压缩；让 Agent 跑一次构建/测试即可看到数据。',
        ].join('\n') },
      );
      return { effects };
    }
    if (host === 'kimi') {
      return {
        effects: [
          // Kimi hooks are deny-only and cannot rewrite tool output — steer
          // the agent to `aimux wrap` via a skill instead.
          { type: 'skill-steer', host },
          { type: 'shim', commands: defaults.shimCommands, wrapCommand: 'wrap' },
          { type: 'instructions', text: [
            'Kimi 已通过技能引导接入，无需手动配置：',
            '1) 技能目录已注册进 ~/.kimi-code/config.toml 的 extra_skill_dirs，',
            '   重启 Kimi 后，Agent 运行构建/测试/日志等冗长命令时会自动走 aimux 压缩。',
            `2) shim 目录已写入用户 PATH（备份在 ${homeDir}/client/），重启终端后手动跑命令也会被压缩。`,
            '3) 面板没有记录 = 还没有命令经过压缩；让 Agent 跑一次构建/测试即可看到数据。',
          ].join('\n') },
        ],
      };
    }
    return {
      effects: [
        { type: 'shim', commands: defaults.shimCommands, wrapCommand: 'wrap' },
        { type: 'instructions', text: [
          'L3 包装器已就绪（惰性 shim，未改动你的 PATH）：',
          `1) shim 脚本在 ${homeDir}/shims——默认休眠，不影响任何终端。`,
          '   想在某终端启用输出压缩：在该终端执行 `aimux shims env` 给出的命令（仅当前会话生效），',
          '   之后其中运行的 npm / git / pytest 等命令输出自动压缩并计入统计。',
          '2) IDE 内置对话框（Trae / Qoder / Z Code 的聊天流量）不经 PATH：',
          '   若客户端支持自定义 API 地址，运行 aimux proxy --upstream <官方API地址>，',
          '   把客户端的 API 地址指向代理端口即可接入；不支持自定义 API 的客户端，内置对话暂时无法压缩。',
          '3) 面板暂时没有记录属正常 —— 启用 shim 的终端里跑一次构建/测试，数据即出现。',
        ].join('\n') },
      ],
    };
  },

  commands: {
    /** aimux run token-saver compress [--cmd "..."] < stdin */
    async compress({ flags, readStdin, store, config, stdout, env }) {
      const input = await readStdin();
      const res = await compressOutput({
        output: input, command: flags.cmd || null, host: flags.host || 'cli',
        project: process.cwd(), config, store, env,
      });
      stdout.write(res.output);
      return 0;
    },

    /** aimux run token-saver wrap -- <cmd...> */
    async wrap({ argv, store, config, stdout, stderr }) {
      return runWrapped(argv, { config, store, project: process.cwd(), stdout, stderr });
    },

    /** aimux run token-saver proxy --upstream <url> [--port n] */
    async proxy({ flags, store, config, stdout }) {
      if (!flags.upstream) {
        process.stderr.write('usage: aimux run token-saver proxy --upstream <base-url> [--port n]\n');
        return 2;
      }
      const { url } = await startProxy({
        upstream: flags.upstream, port: flags.port ? Number(flags.port) : 0,
        config, store, project: process.cwd(),
      });
      stdout.write(`aimux proxy: ${url} -> ${flags.upstream}\npoint the host's API base URL at ${url}\n`);
      return new Promise(() => {}); // serve until killed
    },

    /** aimux run token-saver stats [--period x] [--json] */
    async stats({ flags, store, stdout }) {
      const records = await store.readAll();
      const summary = summarize(records, { period: flags.period || 'all' });
      stdout.write(flags.json ? `${JSON.stringify(summary, null, 2)}\n` : `${renderStatsText(summary)}\n`);
      return 0;
    },

    /**
     * Paged retrieval of a cached full output — the handle printed next to
     * truncated compressions. Confined to the aimux cache dir; on Windows the
     * prefix check is case-insensitive.
     */
    async read({ argv, flags, store, stdout, stderr }) {
      const target = argv[0] || flags.file;
      if (!target) {
        stderr.write('用法：aimux run token-saver read <缓存文件> [--offset N] [--limit N]\n');
        return 2;
      }
      const abs = path.resolve(String(target));
      const cacheRoot = path.join(store.home, 'cache');
      const inside = process.platform === 'win32'
        ? abs.toLowerCase().startsWith(cacheRoot.toLowerCase() + path.sep)
        : abs.startsWith(cacheRoot + path.sep);
      if (!inside) {
        stderr.write('只允许读取 aimux 缓存目录内的文件\n');
        return 2;
      }
      let text;
      try { text = fs.readFileSync(abs, 'utf8'); } catch { stderr.write('缓存文件不存在或已被清理\n'); return 1; }
      const offset = Math.max(0, Number(flags.offset) || 0);
      const limit = Math.max(1, Number(flags.limit) || 4000);
      stdout.write(text.slice(offset, offset + limit));
      if (offset + limit < text.length) {
        stdout.write(`\n[aimux] 还有 ${text.length - offset - limit} 字符：aimux run token-saver read "${abs}" --offset ${offset + limit} --limit ${limit}\n`);
      } else {
        stdout.write('\n');
      }
      return 0;
    },

    /** Claude Code PostToolUse hook (stdin JSON protocol). */
    async 'hook:post-tool'({ readStdin, store, config, stdout, env }) {
      const raw = await readStdin();
      let payload = {};
      try { payload = JSON.parse(raw); } catch { /* empty/invalid -> no-op */ }
      const out = await processPostToolUse(payload, { config, store, env });
      if (out) stdout.write(JSON.stringify(out));
      return 0;
    },

    /**
     * Claude Code PostToolUse hook on Read: replace identical re-reads within
     * a session with a short "unchanged" note. Fails open (prints nothing).
     */
    async 'hook:post-read'({ readStdin, store, config, stdout }) {
      const raw = await readStdin();
      let payload = {};
      try { payload = JSON.parse(raw); } catch { /* empty/invalid -> no-op */ }
      let out = null;
      try {
        out = await processReadDedup(payload, { config, store });
      } catch (err) {
        logEvent(store?.home, 'error', 'token-saver', `hook:post-read failed: ${err?.message || err}`);
      }
      if (out) stdout.write(JSON.stringify(out));
      return 0;
    },

    /** Generic output filter: raw stdin -> compressed stdout. */
    async 'hook:generic-post'({ flags, readStdin, store, config, stdout, env }) {
      const input = await readStdin();
      const res = await compressOutput({
        output: input, host: flags.host || 'generic-hook', project: process.cwd(), config, store, env,
      });
      stdout.write(res.output);
      return 0;
    },

    /**
     * Z Code PreToolUse hook (plugin hooks/hooks.json, zcodeAuto mode):
     * rewrites known-heavy Bash commands to run through `aimux wrap`, so
     * compression needs no agent cooperation. Anything unlisted or unsafe
     * keeps the original command (empty stdout). Always exit 0.
     */
    async 'hook:zcode-pre'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      if (!config.enabled || config.zcodeAuto === false) return 0;
      const d = preToolDecide(payload, config);
      if (!d.output) {
        logEvent(store?.home, 'hook', 'zcode-hook', `透传：${d.reason}`, { command: String(d.cmd || '').slice(0, 120) });
        recordEval(store, payload, 'zcode', d);
        return 0;
      }
      stdout.write(JSON.stringify(d.output));
      logEvent(store?.home, 'info', 'zcode-hook', `auto-wrap: ${d.first}`, { command: d.cmd.slice(0, 200) });
      return 0;
    },

    /**
     * Cursor PreToolUse hook (cursorAuto mode): same rewrite as the Z Code
     * variant; the hooks.json matcher is "Shell" (Cursor normalizes Claude's
     * Bash -> Shell). Always exit 0.
     */
    async 'hook:cursor-pre'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      if (!config.enabled || config.cursorAuto === false) return 0;
      const d = preToolDecide(payload, config);
      if (!d.output) {
        logEvent(store?.home, 'hook', 'cursor-hook', `透传：${d.reason}`, { command: String(d.cmd || '').slice(0, 120) });
        recordEval(store, payload, 'cursor', d);
        return 0;
      }
      stdout.write(JSON.stringify(d.output));
      logEvent(store?.home, 'info', 'cursor-hook', `auto-wrap: ${d.first}`, { command: d.cmd.slice(0, 200) });
      return 0;
    },

    /**
     * AtlasBuddy PreToolUse hook (atlasAuto mode): same rewrite again; the
     * payload is camelCase (toolInput.command) which preToolDecide already
     * tolerates, and the Claude-shaped hookSpecificOutput/updatedInput reply
     * is honored verbatim. The matcher "Bash" maps to its terminal tool.
     * Always exit 0.
     */
    async 'hook:atlas-pre'({ readStdin, store, config, stdout }) {
      const raw = await readStdin({ timeoutMs: 2000 });
      let payload = null;
      try { payload = JSON.parse(raw); } catch { return 0; }
      if (!config.enabled || config.atlasAuto === false) return 0;
      const d = preToolDecide(payload, config);
      if (!d.output) {
        logEvent(store?.home, 'hook', 'atlas-hook', `透传：${d.reason}`, { command: String(d.cmd || '').slice(0, 120) });
        recordEval(store, payload, 'atlasbuddy', d);
        return 0;
      }
      stdout.write(JSON.stringify(d.output));
      logEvent(store?.home, 'info', 'atlas-hook', `auto-wrap: ${d.first}`, { command: d.cmd.slice(0, 200) });
      return 0;
    },
  },

  /** Dashboard API routes: /api/p/token-saver/<route> */
  async api(route, { query, store }) {
    if (route === 'summary') {
      const records = await store.readAll();
      const summary = summarize(records, { period: query.get('period') || 'all' });
      // Display labels only — the full path stays the identity (byProject keys).
      summary.projectLabels = Object.fromEntries(disambiguateNames(Object.keys(summary.byProject || {})));
      return { status: 200, body: JSON.stringify(summary) };
    }
    if (route === 'recent') {
      const records = await store.readAll();
      const limit = Math.min(Number(query.get('limit')) || 100, 500);
      // Collapse case/separator variants over the pool BEFORE filtering, so a
      // project filter matches every variant of the same directory.
      const pool = recentOps(records, 500);
      const rep = repsFor(pool.map((o) => o.project).filter(Boolean));
      for (const o of pool) if (o.project) o.project = rep(o.project);
      const facets = {
        projects: [...new Set(pool.map((o) => o.project).filter(Boolean))],
        hosts: [...new Set(pool.map((o) => o.host).filter(Boolean))],
        triggers: [...new Set(pool.map((o) => o.trigger).filter(Boolean))],
      };
      const fProject = query.get('project') || '';
      const fHost = query.get('host') || '';
      const fTrigger = query.get('trigger') || '';
      const fState = query.get('state') || '';
      const fQ = (query.get('q') || '').toLowerCase();
      let ops = pool;
      if (fProject) ops = ops.filter((o) => o.project === fProject);
      if (fHost) ops = ops.filter((o) => (o.host || '') === fHost);
      if (fTrigger) ops = ops.filter((o) => (o.trigger || '') === fTrigger);
      if (fState === 'compressed') ops = ops.filter((o) => !o.skipped);
      if (fState === 'skipped') ops = ops.filter((o) => !!o.skipped);
      if (fQ) ops = ops.filter((o) => String(o.command || o.tool || '').toLowerCase().includes(fQ));
      const total = ops.length;
      ops = ops.slice(0, limit);
      const projectLabels = Object.fromEntries(disambiguateNames(facets.projects));
      return { status: 200, body: JSON.stringify({ ops, total, facets, projectLabels }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  },

  page: {
    title: 'Token Saver 节省面板',
    async html() { return renderSavingsPage(); },
  },
};
