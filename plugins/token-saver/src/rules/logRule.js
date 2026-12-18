/**
 * Log rule: fold consecutive duplicate lines, strip ANSI,
 * cap pathologically long lines.
 */

import { stripAnsi, capLongLines } from './base.js';

export function applyLogRule(text, options = {}) {
  const opts = { minLines: 30, longLineCap: 2000, ...options };
  const clean = capLongLines(stripAnsi(text), opts.longLineCap);
  const lines = clean.split('\n');
  const out = [];
  let i = 0;
  let foldedGroups = 0;
  let foldedLines = 0;

  while (i < lines.length) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;
    const count = j - i;
    if (count >= 3 && lines[i].trim()) {
      out.push(lines[i]);
      out.push(`    ↳ (repeated ×${count - 1})`);
      foldedGroups++;
      foldedLines += count - 1;
    } else {
      for (let k = i; k < j; k++) out.push(lines[k]);
    }
    i = j;
  }

  if (foldedGroups > 0) {
    out.push(`[aimux] folded ${foldedLines} repeated log line(s) in ${foldedGroups} group(s)`);
  }
  return out.join('\n');
}
