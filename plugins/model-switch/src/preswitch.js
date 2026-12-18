/**
 * Pre-switch: decision-level compression of a conversation transcript.
 *
 * Input is host-agnostic: JSONL of message objects (Claude Code transcript
 * style) or a JSON array. We never own the message history — the host hands
 * us a transcript file/stdin and gets back a compact briefing that is
 * lighter than a full conversation summary.
 */

const TODO_RE = /^\s*(?:[-*]\s*)?\[\s\]\s+(.+)$|^\s*(?:TODO|FIXME|待办)[:：]\s*(.+)$/i;
const DONE_RE = /^\s*(?:[-*]\s*)?\[[xX✓]\]\s+(.+)$/;

function parseTranscript(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      return Array.isArray(arr) ? arr : [];
    } catch { /* fall through to JSONL */ }
  }
  const messages = [];
  for (const line of trimmed.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { messages.push(JSON.parse(t)); } catch { /* skip non-JSON line */ }
  }
  return messages;
}

function roleOf(m) {
  const r = m.role || m.type || m.message?.role || '';
  if (r === 'human') return 'user';
  if (r === 'ai') return 'assistant';
  return String(r).toLowerCase();
}

function* contentBlocks(m) {
  const c = m.content ?? m.message?.content;
  if (typeof c === 'string') { yield { type: 'text', text: c }; return; }
  if (Array.isArray(c)) {
    for (const b of c) {
      if (typeof b === 'string') yield { type: 'text', text: b };
      else if (b && typeof b === 'object') yield b;
    }
  }
}

function textOf(m) {
  const parts = [];
  for (const b of contentBlocks(m)) {
    if (b.type === 'text' && b.text) parts.push(b.text);
  }
  return parts.join('\n');
}

function toolOutputsOf(m) {
  const outs = [];
  for (const b of contentBlocks(m)) {
    if (b.type === 'tool_result' || b.type === 'function_result') {
      const c = b.content;
      const text = typeof c === 'string' ? c
        : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n')
          : '';
      if (text) outs.push({ tool: b.tool_name || b.name || 'tool', text });
    }
  }
  return outs;
}

function toolCallsOf(m) {
  const calls = [];
  for (const b of contentBlocks(m)) {
    if (b.type === 'tool_use' || b.type === 'function_call') {
      calls.push({ tool: b.name || 'tool', input: b.input || {} });
    }
  }
  return calls;
}

function summarizeToolOutput(out) {
  const errCount = (out.text.match(/\b(error|failed|exception|fatal)\b/gi) || []).length;
  const cmd = out.input?.command ? ` "${String(out.input.command).slice(0, 60)}"` : '';
  return `- [folded] ${out.tool}${cmd}: ${out.text.length} chars`
    + (errCount ? `, ${errCount} error keyword(s)` : ', no errors');
}

function collectTodos(messages) {
  const open = new Map();
  const done = new Set();
  for (const m of messages) {
    const text = textOf(m);
    for (const line of text.split('\n')) {
      const t = line.trim();
      const openM = t.match(TODO_RE);
      const doneM = t.match(DONE_RE);
      if (doneM) {
        const key = doneM[1].trim().toLowerCase();
        done.add(key);
        open.delete(key);
      } else if (openM) {
        const item = (openM[1] || openM[2] || '').trim();
        if (item && !done.has(item.toLowerCase())) open.set(item.toLowerCase(), item);
      }
    }
  }
  return [...open.values()].slice(-10);
}

export function compressTranscript(text, config) {
  const sw = config;
  const keepN = sw.keepRecentTurns ?? 4;
  const foldMin = sw.toolFoldMinChars ?? 300;

  const messages = parseTranscript(text);
  const originalChars = text.length;
  if (messages.length === 0) {
    return {
      briefing: '',
      stats: { originalChars, compressedChars: 0, messages: 0 },
      extracted: { task: null, conclusion: null, todos: [], folded: [] },
    };
  }

  const recent = messages.slice(-keepN);
  const older = messages.slice(0, -keepN);

  const userTexts = messages.filter((m) => roleOf(m) === 'user').map(textOf).filter(Boolean);
  const asstTexts = messages.filter((m) => roleOf(m) === 'assistant').map(textOf).filter(Boolean);
  // The task is the session's original ask (first user turn); later user turns
  // are often just "ok"/"go ahead" and stay visible in the recent-turns block.
  const task = (userTexts[0] || '').split('\n').filter(Boolean).slice(0, 3).join('\n').slice(0, 500) || null;
  const conclusion = (asstTexts[asstTexts.length - 1] || '').split('\n').filter(Boolean).slice(-6).join('\n').slice(0, 800) || null;
  const todos = collectTodos(messages);

  const folded = [];
  for (const m of older) {
    const calls = toolCallsOf(m);
    for (const out of toolOutputsOf(m)) {
      if (out.text.length >= foldMin) {
        const call = calls.find((c) => c.tool === out.tool) || {};
        folded.push(summarizeToolOutput({ ...out, input: call.input }));
      }
    }
  }

  const recentText = [];
  for (const m of recent) {
    const role = roleOf(m) || 'message';
    const t = textOf(m);
    if (t) recentText.push(`### ${role}\n${t.length > 1200 ? `${t.slice(0, 1200)} …[+${t.length - 1200}]` : t}`);
    for (const c of toolCallsOf(m)) {
      recentText.push(`### tool_call ${c.tool}: ${JSON.stringify(c.input).slice(0, 200)}`);
    }
    for (const out of toolOutputsOf(m)) {
      const body = out.text.length > foldMin * 2 ? summarizeToolOutput(out) : out.text;
      recentText.push(`### tool_result ${out.tool}\n${body}`);
    }
  }

  const lines = [];
  lines.push('[aimux switch briefing — decision-level compression]');
  if (task) lines.push(`\n## Current task\n${task}`);
  if (conclusion) lines.push(`\n## Latest conclusion\n${conclusion}`);
  if (todos.length) lines.push(`\n## Open todos\n${todos.map((t) => `- [ ] ${t}`).join('\n')}`);
  if (folded.length) lines.push(`\n## Earlier tool outputs (folded)\n${folded.slice(-15).join('\n')}`);
  lines.push(`\n## Recent ${recent.length} turn(s)\n${recentText.join('\n\n')}`);

  const briefing = lines.join('\n');
  return {
    briefing,
    stats: {
      originalChars,
      compressedChars: briefing.length,
      messages: messages.length,
      foldedOutputs: folded.length,
    },
    extracted: { task, conclusion, todos, folded },
  };
}
