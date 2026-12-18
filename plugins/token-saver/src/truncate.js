/**
 * Head/tail truncation with error-line extraction, for outputs that are
 * still too long after type-specific rules.
 */

import { extractErrorLines } from './rules/base.js';

export function truncateHeadTail(text, config) {
  const maxChars = config.maxChars || 6000;
  if (text.length <= maxChars) return { text, truncated: false, elidedChars: 0 };

  const headBudget = Math.floor(maxChars * (config.headRatio ?? 0.35));
  const tailBudget = Math.floor(maxChars * (config.tailRatio ?? 0.35));
  const midBudget = maxChars - headBudget - tailBudget;

  const head = text.slice(0, headBudget);
  const tail = text.slice(text.length - tailBudget);
  const middle = text.slice(headBudget, text.length - tailBudget);

  const errorLines = extractErrorLines(middle, config.errorLineCap ?? 20);
  const elidedLines = middle.split('\n').length;
  let marker = `\n… [aimux] elided ${elidedLines} lines / ${middle.length} chars`;
  if (errorLines.length) {
    marker += ' — extracted error line(s):\n';
    let room = midBudget - marker.length - 32;
    const kept = [];
    for (const line of errorLines) {
      if (room - line.length < 0) break;
      kept.push(line);
      room -= line.length + 1;
    }
    if (kept.length) marker += `${kept.join('\n')}\n`;
    if (kept.length < errorLines.length) marker += `… (+${errorLines.length - kept.length} more error lines)\n`;
  } else {
    marker += ' …\n';
  }

  return { text: head + marker + tail, truncated: true, elidedChars: middle.length };
}
