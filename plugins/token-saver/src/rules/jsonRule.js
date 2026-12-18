/** JSON rule: parse -> drop null (and optionally empty) fields -> minify. */

function deepStrip(value, { stripNull, stripEmpty }) {
  if (Array.isArray(value)) {
    return value.map((v) => deepStrip(v, { stripNull, stripEmpty }));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (stripNull && v === null) continue;
      if (stripEmpty && (v === '' || (Array.isArray(v) && v.length === 0)
        || (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0))) {
        continue;
      }
      out[k] = deepStrip(v, { stripNull, stripEmpty });
    }
    return out;
  }
  return value;
}

function isEmptyDoc(v) {
  return v === null || v === undefined
    || (Array.isArray(v) && v.length === 0)
    || (v && typeof v === 'object' && Object.keys(v).length === 0);
}

export function applyJsonRule(text, options = {}) {
  const opts = { stripNull: true, stripEmpty: false, maxParseChars: 1000000, ...options };
  const trimmed = text.trim();

  if (trimmed.length <= opts.maxParseChars) {
    try {
      const doc = JSON.parse(trimmed);
      return JSON.stringify(deepStrip(doc, opts));
    } catch { /* fall through to JSONL */ }
  }

  const lines = text.split('\n');
  const out = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    try {
      const doc = deepStrip(JSON.parse(t), opts);
      if (isEmptyDoc(doc)) continue;
      out.push(JSON.stringify(doc));
    } catch {
      out.push(line); // keep unparseable lines verbatim (conservative)
    }
  }
  return out.join('\n');
}
