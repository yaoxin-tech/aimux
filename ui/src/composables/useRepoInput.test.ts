import { describe, expect, it } from 'vitest';
import { detectClipboardRepo, detectRepoInput, extractRepoUrl, validateRepoInput } from './useRepoInput';

describe('useRepoInput helpers', () => {
  it('validates remote URLs, gh shorthand, git SSH and local paths', () => {
    expect(validateRepoInput('https://example.com/index.json')).toBe('');
    expect(validateRepoInput('gh:owner/repo')).toBe('');
    expect(validateRepoInput('git@github.com:owner/repo.git')).toBe('');
    expect(validateRepoInput('D:\\plugins\\my-repo')).toBe('');
    expect(validateRepoInput('/home/user/plugins')).toBe('');
    expect(validateRepoInput('not a url')).not.toBe('');
    expect(validateRepoInput('ftp://example.com/x')).not.toBe('');
  });

  it('detects a single pasted repository input and classifies its kind', () => {
    expect(detectRepoInput('  https://example.com/repo.json  ')).toMatchObject({ kind: 'url', raw: 'https://example.com/repo.json' });
    expect(detectRepoInput('gh:acme/skills')?.kind).toBe('git');
    expect(detectRepoInput('C:\\work\\plugins')?.kind).toBe('local');
    expect(detectRepoInput('https://example.com/a https://example.com/b')).toBeNull();
    expect(detectRepoInput('hello world')).toBeNull();
  });

  it('extracts the first URL from surrounding prose and strips trailing punctuation', () => {
    const found = extractRepoUrl('推荐这个仓库：https://example.com/index.json。');
    expect(found?.raw).toBe('https://example.com/index.json');
    expect(extractRepoUrl('没有任何链接')).toBeNull();
  });

  it('ignores ordinary web, docs, issue, and localhost URLs in passive clipboard detection', () => {
    expect(detectClipboardRepo('https://www.example.com/')).toBeNull();
    expect(detectClipboardRepo('https://example.com/docs/getting-started')).toBeNull();
    expect(detectClipboardRepo('https://github.com/owner/repo/issues/42')).toBeNull();
    expect(detectClipboardRepo('https://github.com/owner/repo?tab=readme')).toBeNull();
    expect(detectClipboardRepo('http://127.0.0.1:4783/#/logs')).toBeNull();
    expect(detectClipboardRepo('http://localhost:5173/assets/index.js')).toBeNull();

    expect(detectClipboardRepo('https://example.com/index.json')?.kind).toBe('url');
    expect(detectClipboardRepo('https://github.com/owner/repo')?.kind).toBe('url');
    expect(detectClipboardRepo('https://github.com/owner/repo.git')?.kind).toBe('url');
    expect(detectClipboardRepo('gh:owner/repo')?.kind).toBe('git');
    expect(detectClipboardRepo('git@github.com:owner/repo.git')?.kind).toBe('git');
    expect(detectClipboardRepo('D:\\work\\my-plugin')?.kind).toBe('local');

    // Explicit input in the repo form / quick launcher still accepts custom http endpoints.
    expect(detectRepoInput('https://intranet.example.com/custom-endpoint')?.kind).toBe('url');
  });
});
