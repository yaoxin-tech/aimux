/**
 * Token estimation — deliberately model-agnostic.
 * Counts derived from characters are labelled `estimated`; only numbers
 * reported by the host itself (e.g. an API `usage` field) are `measured`.
 */

const CJK_RE = /[㐀-鿿豈-﫿︰-﹏＀-￠　-〿가-힯]/;
const LATIN_RE = /[A-Za-z0-9]/;

export function estimateTokens(text, ratio = {}) {
  if (!text) return 0;
  const r = { latin: 4.0, cjk: 1.5, other: 4.0, ...ratio };
  let latin = 0; let cjk = 0; let other = 0;
  for (const ch of text) {
    if (CJK_RE.test(ch)) cjk++;
    else if (LATIN_RE.test(ch)) latin++;
    else other++;
  }
  return Math.max(1, Math.ceil(latin / r.latin + cjk / r.cjk + other / r.other));
}

export function tokenStats(originalText, compressedText, ratio, usage) {
  if (usage && Number.isFinite(usage.original) && Number.isFinite(usage.compressed)) {
    return {
      measure: 'measured',
      originalTokens: usage.original,
      compressedTokens: usage.compressed,
      savedTokens: Math.max(0, usage.original - usage.compressed),
    };
  }
  const originalTokens = estimateTokens(originalText, ratio);
  const compressedTokens = estimateTokens(compressedText, ratio);
  return {
    measure: 'estimated',
    originalTokens,
    compressedTokens,
    savedTokens: Math.max(0, originalTokens - compressedTokens),
  };
}
