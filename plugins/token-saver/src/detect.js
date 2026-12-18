/**
 * Content-type detection. Routes by *content*, never by command name.
 * Detection order: json -> diff -> search -> test -> log -> text (fallback).
 */

import { stripAnsi } from './rules/base.js';

const DIFF_HEADER_RE = /^diff --git /m;
const DIFF_HUNK_RE = /^@@ -\d+/m;
const DIFF_FILE_RE = /^(---|\+\+\+) [ab]\//m;

const TEST_STRONG_RES = [
  /\b\d+\s+(passing|failing|pending|skipped)\b/i,
  /={3,}\s*(FAILURES|ERRORS|short test summary)/i,
  /\bTests?:\s+.*\b(failed|passed|error)\b/i,
  /\b(failed|passed|error)s?\s*[:-]?\s*\d+\b/i,
  /\bFAILED\b/,
];
const TEST_LINE_RE = /^\s*(✓|✔|√|✗|✘|×|✖|ok\b|not ok\b|PASS\b|FAIL\b|FAILED\b|ERROR\b)/;
const TEST_HINT_RE = /\b(assertion|expected|actual|Traceback|at\s+\S+\s*\([^()]*:\d+:\d+\))\b/;

const LOG_TS_RE = /^\s*(\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}|\[\d{2}\/\w+\/\d{4})/;
const LOG_LEVEL_RE = /^\s*(TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\b/;

export function looksLikeJson(text, maxParseChars = 1000000) {
  const t = text.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return false;
  if (t.length > maxParseChars) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}

export function looksLikeJsonLines(text, maxParseChars = 1000000) {
  if (text.length > maxParseChars) return false;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  let ok = 0;
  for (const line of lines.slice(0, 50)) {
    if (!line.startsWith('{') && !line.startsWith('[')) return false;
    try { JSON.parse(line); ok++; } catch { return false; }
  }
  return ok >= 2;
}

export function looksLikeDiff(text) {
  if (DIFF_HEADER_RE.test(text)) return true;
  if (DIFF_HUNK_RE.test(text) && DIFF_FILE_RE.test(text)) return true;
  const hunkCount = (text.match(/^@@ -\d+/gm) || []).length;
  return hunkCount >= 2;
}

export function looksLikeTestOutput(text) {
  let strong = 0;
  for (const re of TEST_STRONG_RES) if (re.test(text)) strong++;
  const lines = text.split('\n');
  let marker = 0;
  let hint = 0;
  for (const line of lines) {
    if (TEST_LINE_RE.test(line)) marker++;
    if (TEST_HINT_RE.test(line)) hint++;
  }
  if (strong >= 2) return true;
  if (strong >= 1 && (marker >= 2 || hint >= 1)) return true;
  if (marker >= 5 && hint >= 1) return true;
  return false;
}

export function looksLikeLog(text, minLines = 30) {
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length < minLines) return false;
  let ts = 0; let lvl = 0;
  const seen = new Map();
  for (const line of lines) {
    if (LOG_TS_RE.test(line)) ts++;
    if (LOG_LEVEL_RE.test(line)) lvl++;
    seen.set(line, (seen.get(line) || 0) + 1);
  }
  const dupes = lines.length - seen.size;
  if (ts / lines.length >= 0.4) return true;
  if (lvl / lines.length >= 0.4) return true;
  if (dupes / lines.length >= 0.3) return true;
  return false;
}

/**
 * Search-result shape (rg / grep -rn / git grep -n / findstr): most lines are
 * path:line[:col]:content. Search hits are already dense information, and the
 * test rule would gut them (a match line mentioning FAILED/expected is enough
 * to misroute) — so detect them before test/log and let the engine pass them
 * through untouched (head/tail truncation with marker still applies).
 * The path part must contain a slash/backslash or a dot so time-only log
 * prefixes like `12:00:01 INFO` don't qualify.
 */
const SEARCH_LINE_RE = /^(\S*[\\/]\S*|\S*\.\w+):\d+(:\d+)?[:-]/;

export function looksLikeSearch(text, maxSample = 200) {
  const lines = stripAnsi(text).split('\n').filter((l) => l.trim()).slice(0, maxSample);
  if (lines.length < 3) return false;
  let hits = 0;
  for (const line of lines) if (SEARCH_LINE_RE.test(line)) hits++;
  return hits >= 3 && hits / lines.length >= 0.6;
}

export function detectType(text, config) {
  if (!text || !text.trim()) return 'text';
  const jsonOpts = config.rules.find((r) => r.type === 'json')?.options || {};
  if (looksLikeJson(text, jsonOpts.maxParseChars)) return 'json';
  if (looksLikeJsonLines(text, jsonOpts.maxParseChars)) return 'json';
  if (looksLikeDiff(text)) return 'diff';
  if (looksLikeSearch(text)) return 'search';
  if (looksLikeTestOutput(text)) return 'test';
  const logOpts = config.rules.find((r) => r.type === 'log')?.options || {};
  if (looksLikeLog(text, logOpts.minLines)) return 'log';
  return 'text';
}
