/**
 * Generic text rule: strip ANSI, trim trailing whitespace,
 * collapse blank-line runs, cap pathologically long lines.
 */

import { stripAnsi, capLongLines } from './base.js';

export function applyTextRule(text, options = {}) {
  const opts = { stripAnsi: true, maxBlankLines: 1, longLineCap: 2000, ...options };
  let t = text;
  if (opts.stripAnsi) t = stripAnsi(t);
  t = capLongLines(t, opts.longLineCap);
  const out = [];
  let blanks = 0;
  for (const rawLine of t.split('\n')) {
    const line = rawLine.replace(/[ \t]+$/g, '');
    if (!line.trim()) {
      blanks++;
      if (blanks <= opts.maxBlankLines) out.push('');
      continue;
    }
    blanks = 0;
    out.push(line);
  }
  return out.join('\n');
}
