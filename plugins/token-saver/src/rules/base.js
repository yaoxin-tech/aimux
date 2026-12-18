/** Shared helpers for compression rules. */

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

export function stripAnsi(text) {
  return text.replace(ANSI_RE, '');
}

export function capLongLines(text, cap) {
  if (!cap || cap <= 0) return text;
  return text
    .split('\n')
    .map((line) => (line.length > cap ? `${line.slice(0, cap)} …[+${line.length - cap} chars]` : line))
    .join('\n');
}

export const ERROR_LINE_RE = /\b(error|errors|failed|failure|exception|traceback|panic|fatal|critical|assertionerror|syntaxerror|typeerror|referenceerror)\b|^\s*(FAIL|FAILED|ERROR|FATAL|E\s+\S)/im;

export function extractErrorLines(text, cap = 20, lineCap = 300) {
  const lines = text.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_LINE_RE.test(lines[i])) {
      hits.push(lines[i].length > lineCap ? `${lines[i].slice(0, lineCap)} …` : lines[i]);
      if (hits.length >= cap) break;
    }
  }
  return hits;
}
