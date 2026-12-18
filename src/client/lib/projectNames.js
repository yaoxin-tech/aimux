/**
 * Project identity helpers shared by plugins and the dashboard.
 *
 * A project's identity is its full working directory; the basename is only a
 * display label, and same-name checkouts are common (…\14.skills\1.sourceCode
 * vs …\4.pcp-saas\1.sourceCode). disambiguateNames() prepends parent segments
 * only where basenames clash, so every project gets a unique short label.
 */

import os from 'node:os';
import path from 'node:path';

/** Last path segment, tolerant of both separators. */
export function baseName(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

/**
 * dirs → Map(dir → unique label). Labels start at the basename; only colliding
 * ones grow, one parent segment at a time, until unique. Last resort is the
 * full path (unique by construction).
 */
export function disambiguateNames(dirs) {
  const labels = new Map();
  const byBase = new Map();
  for (const dir of dirs) {
    const b = baseName(dir);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(dir);
  }
  for (const [base, group] of byBase) {
    if (group.length === 1) { labels.set(group[0], base); continue; }
    const segs = new Map(group.map((dir) => [dir, dir.split(/[\\/]+/).filter(Boolean)]));
    const cur = new Map(group.map((dir) => [dir, base]));
    for (let depth = 2; ; depth++) {
      const counts = new Map();
      for (const l of cur.values()) counts.set(l, (counts.get(l) || 0) + 1);
      const collided = new Set([...counts].filter(([, c]) => c > 1).map(([l]) => l));
      if (!collided.size) break;
      let grew = false;
      for (const [dir, label] of cur) {
        const parts = segs.get(dir);
        if (collided.has(label) && parts.length >= depth) {
          cur.set(dir, parts.slice(-depth).join('/'));
          grew = true;
        }
      }
      if (!grew) { // collided with nothing left to expand — full paths are unique
        for (const [dir, label] of cur) if (collided.has(label)) cur.set(dir, dir);
      }
    }
    for (const [dir, label] of cur) labels.set(dir, label);
  }
  return labels;
}

/**
 * Identity key for a project dir. The same project arrives in different
 * casings and separator styles from different hosts/shells (D:\x vs d:\x vs
 * D:/x); on Windows these are one directory. Identity = separator-normalized,
 * lowercased on win32; POSIX keeps case (case-sensitive filesystems).
 */
export function canonDir(p) {
  const s = String(p || '').trim().replace(/[\\/]+/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * Returns a mapper raw dir → representative raw dir (first-seen form per
 * canon identity), so case/separator variants of one project collapse into
 * a single display identity. Usage: const rep = repsFor(dirs); rep(raw).
 */
export function repsFor(dirs) {
  const m = new Map();
  return (dir) => {
    if (!dir) return dir;
    const k = canonDir(dir);
    if (!m.has(k)) m.set(k, dir);
    return m.get(k);
  };
}

/**
 * Claude Code's per-project store dir: the project path lowercased with every
 * non-alphanumeric char turned into '-' (verified against the live layout).
 */
export function claudeProjectDir(projectDir) {
  const enc = String(projectDir).toLowerCase().replace(/[^a-z0-9]/g, '-');
  return path.join(os.homedir(), '.claude', 'projects', enc);
}
