/**
 * Test-output rule: keep failing cases, errors and summaries;
 * drop the (often long) list of passing cases.
 */

const FAIL_RE = /^\s*(✗|✘|×|✖|not ok\b|FAIL(?:ED)?\b|ERROR\b)|\bfailed\b/i;
const SUMMARY_RE = /\b\d+\s+(passing|failing|pending|skipped)\b|\bTests?:\s|\bTest Suites?:\b|={3,}\s*(FAILURES|ERRORS|short test summary)|\b(passed|failed|error)s?\s*[:-]?\s*\d+|\d+\s+tests?\b.*\b(passed|failed)\b/i;
const ERRORISH_RE = /\b(AssertionError|Expected|Actual|Traceback|SyntaxError|TypeError|ReferenceError|at\s+\S+\s*\([^()]*:\d+:\d+\)|panic:|E\s{2,}\S)/;
const PASS_LINE_RE = /^\s*(✓|✔|√|ok\b|PASS\b|passed\b)/;
const SECTION_RE = /^\s*(={2,}|-{2,})\s*\w/;

export function applyTestRule(text, options = {}) {
  const opts = { contextLines: 2, ...options };
  const lines = text.split('\n');
  const keep = new Array(lines.length).fill(false);
  let droppedPass = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FAIL_RE.test(line) || ERRORISH_RE.test(line) || SUMMARY_RE.test(line) || SECTION_RE.test(line)) {
      for (let k = Math.max(0, i - opts.contextLines); k <= Math.min(lines.length - 1, i + opts.contextLines); k++) {
        keep[k] = true;
      }
    }
  }

  const out = [];
  let gap = 0;
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (gap > 0) { out.push(` … [${gap} passing/unchanged line(s) omitted]`); gap = 0; }
      out.push(lines[i]);
    } else {
      if (PASS_LINE_RE.test(lines[i])) droppedPass++;
      gap++;
    }
  }
  if (gap > 0) out.push(` … [${gap} passing/unchanged line(s) omitted]`);
  if (droppedPass > 0) out.push(`[aimux] ${droppedPass} passing-test line(s) dropped`);
  return out.join('\n');
}
