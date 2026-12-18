/**
 * 极简 semver：比较 + 范围匹配。零依赖约定下只支持生态系统真正用到的形态：
 * 裸版本号（"1.2.3"，允缺段补零）与空格/逗号分隔的比较符组合（">=0.6 <1"）。
 * 无法解析的范围按「不满足」处理（安全侧——宁可拦住，不放行坏组合）。
 */

/** 宽松解析 "v1.2" / "1.2.3" → [1,2,3]；非法返回 null。 */
export function parseSemver(v) {
  const m = String(v || '').trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

/** a<b → -1，a=b → 0，a>b → 1；非法输入按 0 处理（不阻断主流程）。 */
export function cmpSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** a 是否严格比 b 新。 */
export function isNewer(a, b) { return cmpSemver(a, b) > 0; }

/** version 是否满足 range（">=0.6.0"、"1.2.3"、">=0.6 <1"）；空 range 恒真。 */
export function satisfies(version, range) {
  const raw = String(range || '').trim();
  if (!raw) return true;
  for (const part of raw.split(/[\s,]+/).filter(Boolean)) {
    const m = part.match(/^(>=|<=|>|<|=)?\s*v?(\d+(?:\.\d+){0,2})$/);
    if (!m) return false;
    const op = m[1] || '=';
    const c = cmpSemver(version, m[2]);
    if (op === '>=' && c < 0) return false;
    if (op === '<=' && c > 0) return false;
    if (op === '>' && c <= 0) return false;
    if (op === '<' && c >= 0) return false;
    if (op === '=' && c !== 0) return false;
  }
  return true;
}
