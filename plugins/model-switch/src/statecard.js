/**
 * Post-switch: the "work state card" — a few lines, tens of tokens, injected
 * after a model switch so the new model aligns cheaply. Plain text only;
 * no tokenizer, no model-specific prompt format.
 */

export function buildCard({ state = {}, recentRecords = [], project = null, config }) {
  const maxLines = config.cardMaxLines ?? 8;
  const lines = [];
  const ex = state.extracted || {};

  lines.push(`[aimux state card] project: ${project || state.project || '(unknown)'}`
    + (state.ts ? ` | saved: ${state.ts}` : ''));

  if (ex.task) lines.push(`Task: ${oneLine(ex.task, 140)}`);

  const doneItems = (ex.done || []).slice(-3);
  if (doneItems.length) {
    lines.push(`Done: ${doneItems.map((d) => oneLine(d, 60)).join('; ')}`);
  } else if (ex.conclusion) {
    lines.push(`Conclusion: ${oneLine(ex.conclusion, 140)}`);
  }

  const todos = (ex.todos || []).slice(-5);
  if (todos.length) lines.push(`Pending: ${todos.map((t) => oneLine(t, 60)).join('; ')}`);

  const cautions = collectCautions(recentRecords);
  if (cautions) lines.push(`Note: ${cautions}`);

  lines.push('Prefer the conclusions above over re-exploring; full context in the switch briefing.');

  return lines.slice(0, maxLines).join('\n');
}

function oneLine(s, max) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function collectCautions(recentRecords) {
  const notes = [];
  if (recentRecords.some((r) => r.truncated)) {
    notes.push('some earlier tool outputs were truncated; full copies under the aimux cache dir');
  }
  if (recentRecords.some((r) => r.error)) {
    notes.push('compression fallback happened earlier — outputs were passed through verbatim');
  }
  return notes.join('; ') || null;
}

/**
 * Host bypassed the middleware during the switch: before the first request
 * after the switch, check context size and, if over threshold, emit a
 * reminder steering the model to existing conclusions.
 */
export function contextSizeReminder(contextChars, config) {
  const threshold = config.contextWarnChars ?? 120000;
  if (!Number.isFinite(contextChars) || contextChars < threshold) return null;
  return `[aimux] Context is large (~${contextChars} chars). `
    + 'Prefer existing conclusions and the state card over re-reading earlier tool outputs; '
    + 're-explore only what is strictly necessary.';
}
