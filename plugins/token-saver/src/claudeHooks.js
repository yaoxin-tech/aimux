/**
 * Claude Code PostToolUse handler for token-saver.
 * Reads tool_response, returns hookSpecificOutput.updatedToolOutput with the
 * same schema (we spread the original and replace only text fields).
 * Returns null when nothing changed (hook then prints nothing).
 */

import crypto from 'node:crypto';
import { compressOutput } from './engine.js';
import { tokenStats } from '../../../src/client/lib/tokens.js';
import { logEvent } from '../../../src/client/log.js';

const PLUGIN_ID = 'token-saver';
/** Per-session read log entry cap; oldest reads drop off beyond it. */
const DEDUP_MAX_ENTRIES = 200;

export async function processPostToolUse(payload, { config, store, env }) {
  const toolName = payload.tool_name || '';
  const allowed = config.compressTools || ['Bash'];
  if (!allowed.includes(toolName)) return null;

  const command = payload.tool_input?.command || null;
  const project = payload.cwd || null;
  const response = payload.tool_response;

  if (typeof response === 'string') {
    // outputOnly: the Bash command already executed — we only compress its
    // captured output, so shell operators in the command are not a risk.
    const res = await compressOutput({
      output: response, command, toolName, host: 'claude-code', project, config, store, env, outputOnly: true,
    });
    if (res.skipped || res.output === response) return null;
    return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: res.output } };
  }

  if (!response || typeof response !== 'object') return null;
  const changed = {};
  for (const field of ['stdout', 'stderr']) {
    if (typeof response[field] !== 'string' || !response[field]) continue;
    const res = await compressOutput({
      output: response[field], command, toolName, host: 'claude-code', project, config, store, env, outputOnly: true,
    });
    if (!res.skipped && res.output !== response[field]) changed[field] = res.output;
  }
  if (Object.keys(changed).length === 0) return null;

  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      updatedToolOutput: { ...response, ...changed },
    },
  };
}

/* --- duplicate Read interception --------------------------------------- */

/** Where the read text lives in a Read tool_response (host-version-dependent). */
function readContentOf(response) {
  if (typeof response === 'string') return { kind: 'string', text: response };
  if (response && typeof response === 'object') {
    if (typeof response.file?.content === 'string') return { kind: 'file', text: response.file.content };
    if (typeof response.content === 'string') return { kind: 'content', text: response.content };
  }
  return null;
}

/** Replace exactly the field readContentOf found, keeping the response shape. */
function replaceContent(response, found, note) {
  if (found.kind === 'string') return note;
  if (found.kind === 'file') return { ...response, file: { ...response.file, content: note } };
  return { ...response, content: note };
}

/**
 * PostToolUse on Read: when the agent reads the same file (same offset/limit
 * window) again in one session and the content hash is unchanged, replace the
 * full text with a short "unchanged, see above" note. Changed or unseen reads
 * always pass through untouched — the hook only ever shrinks provably
 * redundant output, and remembers the new hash for next time.
 */
export async function processReadDedup(payload, { config, store }) {
  if (config.readDedup === false) return null;
  if ((payload.tool_name || '') !== 'Read') return null;
  const filePath = payload.tool_input?.file_path || '';
  const sessionId = payload.session_id || payload.sessionId || '';
  if (!filePath || !sessionId) return null;
  const found = readContentOf(payload.tool_response);
  if (!found || !found.text) return null;

  // Distinct windows of one file dedup independently (partial reads differ).
  const key = `${filePath}#${payload.tool_input?.offset || 0}:${payload.tool_input?.limit || 0}`;
  const stateKey = `readlog-${sessionId}`;
  const state = (store && store.loadState(PLUGIN_ID, stateKey)) || {};
  const files = state.files && typeof state.files === 'object' ? state.files : {};
  const hash = crypto.createHash('sha1').update(found.text).digest('hex');
  const prev = files[key];

  if (prev && prev.hash === hash) {
    const note = `[aimux 重复读拦截] 该文件本会话已读取过且内容未变（${found.text.length} 字符，指纹 ${hash.slice(0, 8)}）。`
      + '请直接基于上文已读取的内容继续；若文件之后被修改，重新读取会自动放行（指纹不同不拦截）。';
    const tk = tokenStats(found.text, note, config.tokenRatio, null);
    const record = {
      plugin: PLUGIN_ID, host: 'claude-code', project: payload.cwd || null,
      tool: 'Read', command: filePath, trigger: 'read-dedup',
      originalChars: found.text.length, compressedChars: note.length, type: 'text',
      ...tk,
      ratio: tk.originalTokens > 0 ? +(tk.savedTokens / tk.originalTokens).toFixed(4) : 0,
    };
    try { store?.append(record); } catch { /* never break the hook */ }
    logEvent(store?.home, 'hook', PLUGIN_ID, `重复读拦截：${filePath}（约省 ${tk.savedTokens} tokens）`, { cwd: payload.cwd });
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: replaceContent(payload.tool_response, found, note),
      },
    };
  }

  files[key] = { hash, ts: new Date().toISOString(), chars: found.text.length };
  const keys = Object.keys(files);
  if (keys.length > DEDUP_MAX_ENTRIES) {
    keys.sort((a, b) => String(files[a].ts).localeCompare(String(files[b].ts)));
    for (const k of keys.slice(0, keys.length - DEDUP_MAX_ENTRIES)) delete files[k];
  }
  try { store?.saveState(PLUGIN_ID, stateKey, { files }); } catch { /* state loss only costs one dedup */ }
  if (prev) {
    logEvent(store?.home, 'hook', PLUGIN_ID, `重复读放行：文件内容已变化 ${filePath}`, { cwd: payload.cwd });
  }
  return null;
}
