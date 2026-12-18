export type LogSegmentType = 'text' | 'plugin' | 'host';

export interface LogSegment {
  type: LogSegmentType;
  text: string;
}

const NON_PLUGIN_SOURCES = new Set([
  'installer', 'run', 'dashboard', 'acp-bridge', 'server', 'cli', 'update', 'repo',
]);

const ID_PATTERN = '[a-z0-9][a-z0-9-]{0,63}';
const HOST_PATTERN = '[a-z0-9][a-z0-9-]{0,31}';

interface MatchSpan {
  start: number;
  end: number;
  type: LogSegmentType;
  text: string;
}

/**
 * Splits a raw log message into plain text and clickable plugin / host segments.
 * Rendered exclusively through Vue text interpolation (never v-html).
 */
export function parseLogMessage(msg: string, src = '', extra?: Record<string, unknown> | null): LogSegment[] {
  const spans: MatchSpan[] = [];
  const occupied = (start: number, end: number) => spans.some((s) => start < s.end && end > s.start);
  const push = (start: number, end: number, type: LogSegmentType, text: string) => {
    if (start >= end || occupied(start, end)) return;
    spans.push({ start, end, type, text });
  };

  // 1. Explicit key=value pairs: plugin=foo / host=claude-code
  const kvRe = new RegExp(`\\b(plugin|host)=(${ID_PATTERN})(?![a-z0-9-])`, 'g');
  for (const m of msg.matchAll(kvRe)) {
    const start = m.index ?? 0;
    push(start, start + m[0].length, m[1] === 'plugin' ? 'plugin' : 'host', m[2]);
  }

  // 2. Install / lifecycle lines: "installed alpha@1.2.0 → claude-code/user"
  const arrowRe = new RegExp(`\\b(?:installed|upgraded|install|enabled|disabled)\\s+(${ID_PATTERN})(?:@[^\\s→：]+)?(?:\\s*→\\s*(${HOST_PATTERN})(?:\\/(?:user|project))?)?`, 'g');
  for (const m of msg.matchAll(arrowRe)) {
    const start = m.index ?? 0;
    const idStart = start + m[0].indexOf(m[1]);
    push(idStart, idStart + m[1].length, 'plugin', m[1]);
    if (m[2]) {
      const hostStart = start + m[0].lastIndexOf(m[2]);
      push(hostStart, hostStart + m[2].length, 'host', m[2]);
    }
  }

  // 3. "uninstalled alpha（...）" / "install alpha: ..." / "upgrade alpha: ..."
  const verbRe = new RegExp(`\\b(?:uninstalled|uninstall|upgraded|upgrade|enabled|disabled|enable|disable|rolled back)\\s+(${ID_PATTERN})(?=$|[\\s:@（(，,])`, 'g');
  for (const m of msg.matchAll(verbRe)) {
    const start = (m.index ?? 0) + m[0].lastIndexOf(m[1]);
    push(start, start + m[1].length, 'plugin', m[1]);
  }

  // 4. Standalone "→ host/scope" fragments (e.g. upgraded alpha@1.2.1：claude-code/user)
  const hostScopeRe = new RegExp(`(?:→|：|:)\\s*(${HOST_PATTERN})\\/(?:user|project)(?![a-z0-9/-])`, 'g');
  for (const m of msg.matchAll(hostScopeRe)) {
    const start = (m.index ?? 0) + m[0].lastIndexOf(m[1]);
    push(start, start + m[1].length, 'host', m[1]);
  }

  // 5. Structured extra.host if present verbatim in the message
  const extraHost = typeof extra?.host === 'string' ? extra.host : '';
  if (extraHost && /^[a-z0-9][a-z0-9-]{0,31}$/.test(extraHost)) {
    const hostRe = new RegExp(`(?<![a-z0-9-])${extraHost}(?![a-z0-9-])`, 'g');
    for (const m of msg.matchAll(hostRe)) {
      const start = m.index ?? 0;
      push(start, start + extraHost.length, 'host', extraHost);
    }
  }

  // 6. Fallback: source is a plugin id mentioned verbatim in the message
  if (src && !NON_PLUGIN_SOURCES.has(src) && !src.includes(':') && /^[a-z0-9][a-z0-9-]{0,63}$/.test(src)) {
    const srcRe = new RegExp(`(?<![a-z0-9-])${src}(?![a-z0-9-])`, 'g');
    for (const m of msg.matchAll(srcRe)) {
      const start = m.index ?? 0;
      push(start, start + src.length, 'plugin', src);
    }
  }

  spans.sort((a, b) => a.start - b.start);
  const segments: LogSegment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) segments.push({ type: 'text', text: msg.slice(cursor, span.start) });
    segments.push({ type: span.type, text: span.text });
    cursor = span.end;
  }
  if (cursor < msg.length) segments.push({ type: 'text', text: msg.slice(cursor) });
  return segments.length ? segments : [{ type: 'text', text: msg }];
}
