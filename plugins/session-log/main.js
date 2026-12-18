/**
 * session-log plugin module (see src/client/sdk.js for the contract).
 *
 * One aimux install spans several terminal AI tools (Claude Code, Cursor…);
 * each fires its own session hooks. This plugin normalizes them into a single
 * per-machine timeline: every SessionStart/SessionEnd becomes a
 * { type: 'session', phase, host, sessionId, project, … } record, and the
 * data panel pairs them into sessions with durations (resume shows up as
 * extra segments on the same session).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectSessions } from './src/stats.js';
import { collectUsage } from './src/usage.js';
import { renderSessionsPage } from './src/page.js';
import { logEvent } from '../../src/client/log.js';

const PLUGIN_ID = 'session-log';

/** Last path segment, tolerant of both separators. */
const baseName = (p) => {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
};

/**
 * Shared hook handler: read the host's hook payload from stdin, normalize it
 * into one session record, always exit 0 and never block the host session.
 */
function makeHandler(phase, host) {
  return async ({ readStdin, store }) => {
    let input = {};
    try {
      const raw = await readStdin({ timeoutMs: 2000 });
      input = JSON.parse(raw || '{}');
    } catch { /* malformed payloads still exit 0 below */ }
    const cwd = input.cwd || (Array.isArray(input.workspace_roots) ? input.workspace_roots[0] : '') || process.cwd();
    // Claude-Code-derived hosts put the id in session_id; when a derivative
    // omits it, the transcript filename (<id>.jsonl) is the same id.
    let sessionId = input.session_id || input.sessionId || '';
    if (!sessionId && input.transcript_path) {
      sessionId = baseName(input.transcript_path).replace(/\.jsonl$/i, '');
    }
    if (!sessionId) {
      logEvent(store?.home, 'hook', PLUGIN_ID, `hook:${phase} 透传：payload 无 sessionId（宿主 payload 结构不符）`, { cwd });
      return 0;
    }
    try {
      store.append({
        plugin: PLUGIN_ID,
        type: 'session',
        phase,
        host,
        sessionId,
        cwd,
        project: baseName(cwd) || '(未知项目)',
        model: input.model || '',
        source: input.source || '', // SessionStart: startup | resume | clear | compact
        reason: input.reason || '', // SessionEnd: clear | logout | exit | …
        transcript: input.transcript_path || '', // Claude-compatible payloads carry it
      });
    } catch (err) {
      logEvent(store?.home, 'error', PLUGIN_ID, `hook:${phase} failed: ${err?.message || err}`, { cwd });
    }
    return 0;
  };
}

const defaults = {
  enabled: true,
};

/* --- transcript tail reader (dashboard 详情「最近对话」) --- */

/** Transcripts stay inside the host's own dirs — anything else is refused. */
function transcriptAllowed(p) {
  const abs = path.resolve(String(p || ''));
  if (!abs.toLowerCase().endsWith('.jsonl')) return null;
  const roots = [
    path.join(os.homedir(), '.claude', 'projects'),
    path.join(os.homedir(), '.zcode'),
    path.join(os.homedir(), '.cursor'),
  ];
  return roots.some((root) => abs.startsWith(path.resolve(root) + path.sep)) ? abs : null;
}

/** Last N user/assistant text messages from a Claude-format jsonl transcript. */
function readTranscriptTail(file, { maxMessages = 15, maxChars = 600 } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const out = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let j;
    try { j = JSON.parse(t); } catch { continue; }
    const role = j.type === 'user' ? 'user' : j.type === 'assistant' ? 'assistant' : null;
    if (!role) continue;
    const c = j.message && j.message.content;
    const txt = typeof c === 'string' ? c
      : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : '';
    const clean = String(txt || '').trim();
    if (clean) out.push({ role, text: clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean });
  }
  return out.slice(-maxMessages);
}

/** Text of one rollout message (content is a string or an array of blocks). */
function rolloutText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((b) => b && (b.type === 'text' || typeof b === 'string'))
      .map((b) => (typeof b === 'string' ? b : b.text)).filter(Boolean).join('\n');
  }
  return '';
}

/**
 * Rebuild a conversation tail from a Z Code rollout log
 * (~/.zcode/cli/rollout/model-io-<sessionId>.jsonl): its last request line
 * carries the full accumulated message list. Used when the hook-time temp
 * transcript is gone (Temp cleanup) or outside the allowed roots.
 */
function readRolloutTail(sessionId, { maxMessages = 15, maxChars = 600 } = {}) {
  if (!/^[\w.-]+$/.test(String(sessionId || ''))) return null;
  const dir = path.join(os.homedir(), '.zcode', 'cli', 'rollout');
  const file = path.join(dir, `model-io-${sessionId}.jsonl`);
  if (path.dirname(file) !== dir) return null;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  // Scan from the end for the last line carrying a message list.
  let end = text.length;
  for (let n = 0; n < 4 && end > 0; n++) {
    const i = text.lastIndexOf('\n', end - 1);
    const line = text.slice(i + 1, end).trim();
    end = i < 0 ? 0 : i;
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const msgs = j?.request?.messages ?? j?.request?.body?.messages;
    if (!Array.isArray(msgs) || !msgs.length) continue;
    const out = [];
    for (const m of msgs) {
      const role = m?.role === 'user' ? 'user' : m?.role === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      const clean = rolloutText(m.content).trim();
      if (clean) out.push({ role, text: clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean });
    }
    // The response on this line is the session's last conclusion — include it.
    const lastText = String(j?.response?.text || '').trim();
    if (lastText) out.push({ role: 'assistant', text: lastText.length > maxChars ? `${lastText.slice(0, maxChars)}…` : lastText });
    return out.length ? out.slice(-maxMessages) : null;
  }
  return null;
}

export default {
  defaults,

  async planInstall({ host, level, scope, config = {} }) {
    if (level === 1 && host === 'claude-code') {
      // Claude Code: SessionStart (startup/resume/clear/compact) + SessionEnd
      // (reason: clear/logout/exit/…) — the two together bound a session.
      return {
        effects: [
          { type: 'claude-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-start' },
          { type: 'claude-hook', event: 'SessionEnd', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-end' },
        ],
      };
    }
    if (host === 'zcode') {
      // Z Code loads local plugins (aimux@inline) → panel visibility; the
      // SessionStart fragment (zcode-hooks.json) merges into the shared
      // plugin's hooks.json when the install opted into zcodeAuto. Z Code has
      // no session-end event, so its sessions stay "进行中".
      return {
        effects: [
          { type: 'zcode-plugin' },
          { type: 'instructions', text: config.zcodeAuto
            ? '已注册 Z Code 本地插件 aimux@inline（重启 Z Code 后插件面板可见），并合并 SessionStart hook：新会话自动记录。Z Code 无会话结束事件，其会话会持续显示为「进行中」。'
            : '已注册 Z Code 本地插件 aimux@inline（重启 Z Code 后插件面板可见）。未开启「Z Code 全自动」，会话暂不会自动记录——重装时勾选该选项，或手动执行 aimux run session-log start|end。' },
        ],
      };
    }
    if (host === 'cursor') {
      // Cursor hooks are Claude-Code-compatible; SessionEnd is unverified in
      // the Cursor binary, so only SessionStart is registered (sessions from
      // Cursor stay "进行中" until ended elsewhere — visible as such).
      return {
        effects: [
          { type: 'cursor-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-start:cursor' },
          { type: 'instructions', text: '已注册 Cursor SessionStart hook（hooks.json，新对话生效）。Cursor 暂无可靠的会话结束事件：Cursor 会话会持续显示为「进行中」。' },
        ],
      };
    }
    if (host === 'kimi') {
      // Kimi hooks are deny-only — the steering skill is the only signal path.
      return {
        effects: [
          { type: 'skill-steer', host, skill: 'aimux-session-log' },
          { type: 'instructions', text: '已安装 aimux-session-log 技能（重启 Kimi 后生效）。Kimi 无可用会话 hook：技能会引导 Agent 在会话开始/结束时各执行一条记录命令；也可手动执行 aimux run session-log start|end。' },
        ],
      };
    }
    if (host === 'atlasbuddy') {
      // Both lifecycle events fire on this host and the shared hook handler
      // already tolerates its camelCase payload (sessionId / cwd) — sessions
      // are fully auto-bounded, same as Claude Code.
      return {
        effects: [
          { type: 'atlas-hook', event: 'SessionStart', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-start' },
          { type: 'atlas-hook', event: 'SessionEnd', matcher: '', timeout: 10, scope, pluginCommand: 'hook:session-end' },
          { type: 'instructions', text: `已注册 SessionStart + SessionEnd hooks（${scope === 'project' ? '项目 .atlas/hooks/aimux-session-log.json' : '~/.atlas/hooks/aimux-session-log.json'}，新会话生效）：会话起止全自动记录，与 Claude Code 端一致。` },
        ],
      };
    }
    if (host === 'acp') {
      // ACP 桥：session/new 响应携带 sessionId，桥退出即会话结束——
      // 事件流天然完整，无需 hook 也无需技能。
      return {
        effects: [
          { type: 'instructions', text: '已注册进 ACP 桥中间件链：经 aimux acp-bridge 驱动的 ACP 会话自动记录开始/结束（桥退出即收尾，reason=bridge-exit）。桥还没接进客户端的话：aimux acp-setup --client zed --agent "gemini --acp"。' },
        ],
      };
    }
    return {
      effects: [
        { type: 'instructions', text: '该宿主暂无会话 hook，可手动记录：aimux run session-log start（开始）/ aimux run session-log end（结束）——同项目同一天的两次调用自动配对计时长。' },
      ],
    };
  },

  commands: {
    /** Claude Code SessionStart hook (any source: startup/resume/clear/compact). */
    'hook:session-start': makeHandler('start', 'claude-code'),
    /** Claude Code SessionEnd hook. */
    'hook:session-end': makeHandler('end', 'claude-code'),
    /** Cursor SessionStart hook (payload is Claude-Code-compatible). */
    'hook:session-start:cursor': makeHandler('start', 'cursor'),
    /** Z Code SessionStart hook (shared aimux@inline plugin, zcodeAuto mode). */
    'hook:session-start:zcode': makeHandler('start', 'zcode'),

    /**
     * Manual recording for hosts without hooks: `aimux run session-log
     * start|end`. Default session id is <project>-<date>, so a bare start/end
     * pair on the same day pairs up (and parallel sessions can still be split
     * apart with an explicit --session).
     */
    async start({ store, flags, stdout }) {
      const cwd = flags.project || process.cwd();
      const project = baseName(cwd) || '(未知项目)';
      const sessionId = flags.session || `manual-${project}-${new Date().toISOString().slice(0, 10)}`;
      store.append({
        plugin: PLUGIN_ID, type: 'session', phase: 'start', host: flags.host || 'manual',
        sessionId, cwd, project, model: '', source: 'manual', reason: '',
      });
      stdout.write(`已记录会话开始：${sessionId}（${cwd}）——面板 /p/session-log 可见\n`);
      return 0;
    },

    async end({ store, flags, stdout }) {
      const cwd = flags.project || process.cwd();
      const project = baseName(cwd) || '(未知项目)';
      const sessionId = flags.session || `manual-${project}-${new Date().toISOString().slice(0, 10)}`;
      store.append({
        plugin: PLUGIN_ID, type: 'session', phase: 'end', host: flags.host || 'manual',
        sessionId, cwd, project, model: '', source: '', reason: flags.reason || 'manual',
      });
      stdout.write(`已记录会话结束：${sessionId}（${cwd}）\n`);
      return 0;
    },
  },

  /**
   * ACP 桥中间件（装到 acp 宿主时生效）：session/new 的请求只有 cwd、响应
   * 才有 sessionId，所以 cwd 暂存、在 onResponse 里关联记账；桥退出时给所有
   * 开着的话会话补一条 end（reason=bridge-exit），时长得以配对。
   */
  acp: {
    onSessionNew({ params, ctx }) {
      ctx._pendingCwd = params?.cwd || '';
      ctx._sessions = ctx._sessions || new Map();
    },
    onResponse({ method, result, ctx }) {
      if (method !== 'session/new' || !result?.sessionId) return;
      const sessionId = String(result.sessionId);
      const cwd = ctx._pendingCwd || '';
      ctx._sessions.set(sessionId, cwd);
      ctx.store.append({
        plugin: PLUGIN_ID, type: 'session', phase: 'start',
        host: `acp:${ctx.agent || 'agent'}`, sessionId, cwd,
        project: baseName(cwd) || '(未知项目)', model: '', source: 'acp', reason: '', transcript: '',
      });
    },
    async onExit({ ctx }) {
      for (const [sessionId, cwd] of ctx._sessions || new Map()) {
        ctx.store.append({
          plugin: PLUGIN_ID, type: 'session', phase: 'end',
          host: `acp:${ctx.agent || 'agent'}`, sessionId, cwd,
          project: baseName(cwd) || '(未知项目)', model: '', source: '', reason: 'bridge-exit', transcript: '',
        });
      }
      await ctx.store._queue; // 桥马上要退：把 fire-and-forget 队列落完盘
    },
  },

  async api(route, { query, store }) {
    if (route === 'sessions') {
      const data = await collectSessions(store, {
        period: query.get('period') || 'today',
        host: query.get('host') || '',
        project: query.get('project') || '',
      });
      return { status: 200, body: JSON.stringify(data) };
    }
    if (route === 'usage') {
      // Labels come from recorded sessions; transcripts never seen by the
      // session log still count toward the totals, just unlabeled.
      const sess = await collectSessions(store, { period: 'all' });
      const labelsByTranscript = new Map(
        sess.sessions.filter((s) => s.transcript).map((s) => [s.transcript, s.projectLabel]),
      );
      const data = collectUsage({ period: query.get('period') || 'week', labelsByTranscript });
      return { status: 200, body: JSON.stringify(data) };
    }
    if (route === 'transcript') {
      const file = transcriptAllowed(query.get('path'));
      if (file) {
        const messages = readTranscriptTail(file);
        if (messages) return { status: 200, body: JSON.stringify({ ok: true, path: file, messages }) };
      }
      // Z Code fallback: hook-time temp transcripts die with Temp cleanup;
      // the rollout log under ~/.zcode is durable and carries the same text.
      const sid = query.get('session');
      if (sid) {
        const messages = readRolloutTail(sid);
        if (messages) return { status: 200, body: JSON.stringify({ ok: true, source: 'rollout', messages }) };
      }
      if (!file) return { status: 403, body: JSON.stringify({ ok: false, error: '只允许读取宿主目录下的 transcript 文件' }) };
      return { status: 404, body: JSON.stringify({ ok: false, error: 'transcript 文件不存在或已被清理（Z Code 会话可传 session 参数从 rollout 重建）' }) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  },

  page: {
    title: '会话记录',
    async html({ store }) {
      return renderSessionsPage();
    },
  },
};
