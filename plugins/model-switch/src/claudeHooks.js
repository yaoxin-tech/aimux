/**
 * Claude Code switch-lifecycle handlers (model-switch plugin).
 *
 * Claude Code has NO model-switch event — PreModelSwitch/PostModelSwitch do
 * not exist in the installed binary (0 hits; real events: PreToolUse,
 * PostToolUse, UserPromptSubmit, SessionStart, PreCompact, ...). The
 * automatic flow therefore keys off UserPromptSubmit:
 *
 *   user-prompt   UserPromptSubmit: read the transcript tail, compare the
 *                 last assistant message's model with the stored one. On a
 *                 change, compress the transcript into a briefing state
 *                 (pre-switch equivalent) and return the state card as
 *                 additionalContext. The card lands one turn late — /model
 *                 fires no event, so no earlier hook point exists.
 *   session-start SessionStart(compact): re-inject card after compaction
 *
 * processPreModelSwitch / the legacy hook commands stay so stale settings
 * entries written before this fix keep parsing; upgrade removes them.
 */

import fs from 'node:fs';
import { compressTranscript } from './preswitch.js';
import { buildCard, contextSizeReminder } from './statecard.js';
import { estimateTokens } from '../../../src/client/lib/tokens.js';
import { logEvent } from '../../../src/client/log.js';

const PLUGIN_ID = 'model-switch';
const META_ID = 'model-switch-meta';
const MAX_TRANSCRIPT_BYTES = 30 * 1024 * 1024;
// Per-prompt model detection reads only the tail: the last assistant message
// sits near the end, and a multi-MB tool result can push it back a while.
const TAIL_BYTES = 8 * 1024 * 1024;

function readTranscript(transcriptPath) {
  try {
    const st = fs.statSync(transcriptPath);
    if (st.size <= MAX_TRANSCRIPT_BYTES) return fs.readFileSync(transcriptPath, 'utf8');
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(MAX_TRANSCRIPT_BYTES);
    fs.readSync(fd, buf, 0, MAX_TRANSCRIPT_BYTES, st.size - MAX_TRANSCRIPT_BYTES);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

/** Read only the last maxBytes of a file (per-prompt path — stay cheap). */
function readTail(file, maxBytes) {
  try {
    const st = fs.statSync(file);
    if (st.size <= maxBytes) return fs.readFileSync(file, 'utf8');
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(maxBytes);
    fs.readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

/** Last assistant message's model in a transcript tail, scanning backwards. */
function lastAssistantModel(tailText) {
  if (!tailText) return null;
  const lines = tailText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"assistant"')) continue;
    try {
      const obj = JSON.parse(line);
      const model = obj?.message?.model || obj?.model;
      // Claude Code writes API-error placeholders as "model": "<synthetic>".
      // They are error markers, not a real model turn — skip them (and keep
      // scanning for the previous real assistant message), else a failed
      // request looks like a model switch and poisons the stored baseline.
      if (obj?.type === 'assistant' && typeof model === 'string' && model && !model.startsWith('<')) return model;
    } catch { /* tail cut can split a line */ }
  }
  return null;
}

/**
 * UserPromptSubmit: detect a model switch from the transcript tail. Runs on
 * every prompt, so the no-change path is a tail-read + one compare and never
 * writes to disk. On a change: compress the transcript into a briefing state
 * (the pre-switch step — no pre-switch event exists), then return the change
 * note + state card for additionalContext injection.
 */
export async function processUserPromptSubmit(payload, { config, store }) {
  const project = payload.cwd || null;
  const key = project || 'default';
  const model = payload.transcript_path
    ? lastAssistantModel(readTail(payload.transcript_path, TAIL_BYTES))
    : null;
  if (!model) return null;

  const meta = store.loadState(META_ID, key) || {};
  if (meta.model === model) return null; // same model: silent fast path
  const from = meta.model || null;
  store.saveState(META_ID, key, { model, host: 'claude-code' });
  if (!from) return null; // first observation: baseline, not a switch

  // Switch detected. Briefing from the transcript as it stands (includes the
  // old model's last turn — the card always reflects current state).
  let state = null;
  const transcript = payload.transcript_path ? readTranscript(payload.transcript_path) : null;
  if (transcript) {
    const { stats, extracted } = compressTranscript(transcript, config);
    state = { project, kind: 'switch-briefing', from, to: model, extracted, briefingChars: stats.originalChars };
    store.saveState(PLUGIN_ID, key, state);
    const originalTokens = estimateTokens(transcript, config.tokenRatio);
    const compressedTokens = estimateTokens('x'.repeat(stats.compressedChars), config.tokenRatio);
    store.append({
      plugin: PLUGIN_ID, host: 'claude-hook', project, trigger: 'pre-switch', tool: 'transcript',
      command: null, type: 'transcript',
      originalChars: stats.originalChars, compressedChars: stats.compressedChars,
      measure: 'estimated', originalTokens, compressedTokens,
      savedTokens: Math.max(0, originalTokens - compressedTokens),
      ratio: originalTokens > 0 ? +(Math.max(0, originalTokens - compressedTokens) / originalTokens).toFixed(4) : 0,
    });
  }

  const parts = [`[aimux] 检测到模型变更：${from} → ${model}。上一回答由旧模型生成，请当前模型先对齐下方工作状态卡片。`];
  const cardState = state || store.loadState(PLUGIN_ID, key);
  if (cardState?.extracted) {
    let recent = [];
    try { recent = (await store.readAll()).slice(-25); } catch { /* best effort */ }
    const card = buildCard({ state: cardState, recentRecords: recent, project, config });
    parts.push(card);
    const cardTokens = estimateTokens(card, config.tokenRatio);
    const avoidedTokens = estimateTokens('x'.repeat(cardState.briefingChars || card.length * 40), config.tokenRatio);
    store.append({
      plugin: PLUGIN_ID, host: 'claude-hook', project, trigger: 'post-switch', tool: 'state-card',
      command: null, type: 'state-card',
      originalChars: cardState.briefingChars || 0, compressedChars: card.length,
      measure: 'estimated', originalTokens: avoidedTokens, compressedTokens: cardTokens,
      savedTokens: Math.max(0, avoidedTokens - cardTokens),
      ratio: avoidedTokens > 0 ? +(Math.max(0, avoidedTokens - cardTokens) / avoidedTokens).toFixed(4) : 0,
    });
  }
  logEvent(store?.home, 'info', 'model-switch', `model change: ${from} -> ${model}`, { project, host: 'claude-code' });
  return parts.join('\n\n');
}

/** PreModelSwitch. Saves a decision-level briefing; prints nothing. */
export async function processPreModelSwitch(payload, { config, store }) {  const project = payload.cwd || null;
  const transcript = payload.transcript_path ? readTranscript(payload.transcript_path) : null;
  if (!transcript) return null;

  const { stats, extracted } = compressTranscript(transcript, config);
  store.saveState(PLUGIN_ID, project || 'default', {
    project,
    kind: 'switch-briefing',
    from: payload.from_model || null,
    to: payload.to_model || null,
    extracted,
    briefingChars: stats.originalChars,
  });

  const originalTokens = estimateTokens(transcript, config.tokenRatio);
  const compressedTokens = estimateTokens(String(stats.compressedChars ? 'x'.repeat(stats.compressedChars) : ''), config.tokenRatio);
  store.append({
    plugin: PLUGIN_ID, host: 'claude-code', project, trigger: 'pre-switch', tool: 'transcript',
    command: null, type: 'transcript',
    originalChars: stats.originalChars, compressedChars: stats.compressedChars,
    measure: 'estimated', originalTokens, compressedTokens,
    savedTokens: Math.max(0, originalTokens - compressedTokens),
    ratio: originalTokens > 0 ? +(Math.max(0, originalTokens - compressedTokens) / originalTokens).toFixed(4) : 0,
  });
  return null;
}

/** PostModelSwitch / SessionStart. Returns plain text to inject (or null). */
export async function buildInjectionText(payload, { config, store }) {
  const project = payload.cwd || null;
  const state = store.loadState(PLUGIN_ID, project || 'default');
  let recent = [];
  try { recent = (await store.readAll()).slice(-25); } catch { /* best effort */ }

  if (state?.extracted) {
    const card = buildCard({ state, recentRecords: recent, project, config });
    const cardTokens = estimateTokens(card, config.tokenRatio);
    const avoidedTokens = estimateTokens('x'.repeat(state.briefingChars || card.length * 40), config.tokenRatio);
    store.append({
      plugin: PLUGIN_ID, host: 'claude-code', project, trigger: 'post-switch', tool: 'state-card',
      command: null, type: 'state-card',
      originalChars: state.briefingChars || 0, compressedChars: card.length,
      measure: 'estimated',
      originalTokens: avoidedTokens, compressedTokens: cardTokens,
      savedTokens: Math.max(0, avoidedTokens - cardTokens),
      ratio: avoidedTokens > 0 ? +(Math.max(0, avoidedTokens - cardTokens) / avoidedTokens).toFixed(4) : 0,
    });
    return card;
  }

  // Direct switch / auto fallback: warn if the carried-over context is large.
  if (payload.transcript_path) {
    let chars = 0;
    try { chars = fs.statSync(payload.transcript_path).size; } catch { /* no transcript */ }
    return contextSizeReminder(chars, config);
  }
  return null;
}
