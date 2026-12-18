export type RepoInputKind = 'url' | 'git' | 'local';

export interface RepoInputMatch {
  raw: string;
  kind: RepoInputKind;
  label: string;
}

export function validateRepoInput(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (/^https?:\/\/\S+$/i.test(value)) return '';
  if (/^gh:[\w.-]+\/[\w.-]+$/i.test(value)) return '';
  if (/^(git@|ssh:\/\/|git:\/\/|file:\/\/)\S+$/i.test(value)) return '';
  if (/^(\/|\.\/|\.\.\/|~\/|~\\|[a-zA-Z]:[\\/]|\\\\)\S*$/.test(value)) return '';
  return '请输入有效的 http(s) 索引地址、gh:owner/repo、git@ 地址或本地目录路径';
}

/** Extract a single repository URL or local directory path from arbitrary text. */
export function detectRepoInput(raw: string): RepoInputMatch | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  if (validateRepoInput(trimmed)) return null;

  let kind: RepoInputKind = 'local';
  if (/^https?:\/\//i.test(trimmed)) kind = 'url';
  else if (/^(gh:|git@|ssh:\/\/|git:\/\/|file:\/\/)/i.test(trimmed)) kind = 'git';

  const short = trimmed.length > 52 ? `${trimmed.slice(0, 24)}…${trimmed.slice(-24)}` : trimmed;
  return { raw: trimmed, kind, label: short };
}

/**
 * Conservative check for passive clipboard / drag URL detection so copying an
 * ordinary web page, docs link, issue URL, or localhost dev server never pops
 * the "detected plugin repository" prompt. Explicit form input still accepts
 * any http(s) URL via validateRepoInput / detectRepoInput.
 */
export function isLikelyRepoUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  if (/\.json($|[?#])/i.test(value) || /\.git($|\/)/i.test(value)) return true;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.search || url.hash) return false;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const GIT_HOSTS = new Set(['github.com', 'gitlab.com', 'gitee.com', 'bitbucket.org', 'codeberg.org', 'gitcode.com', 'atomgit.com']);
    if (!GIT_HOSTS.has(host)) return false;
    const segments = url.pathname.split('/').filter(Boolean);
    // Repository root page on a known git host: https://github.com/<owner>/<repo>.
    return segments.length === 2;
  } catch {
    return false;
  }
}

/** Detect a repository copied to the clipboard without false-positiving on general links. */
export function detectClipboardRepo(raw: string): RepoInputMatch | null {
  const match = detectRepoInput(raw);
  if (!match) return null;
  if (match.kind === 'url' && !isLikelyRepoUrl(match.raw)) return null;
  return match;
}

/** Scan a block of text (e.g. pasted markdown) for the first http(s) repository/index URL. */
export function extractRepoUrl(text: string): RepoInputMatch | null {
  const direct = detectClipboardRepo(text);
  if (direct) return direct;
  const match = text.match(/https?:\/\/[^\s"'<>()\]]+/i);
  if (!match) return null;
  return detectClipboardRepo(match[0].replace(/[.,;，。；]+$/, ''));
}
