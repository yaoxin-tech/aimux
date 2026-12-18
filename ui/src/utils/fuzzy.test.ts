import { describe, expect, it } from 'vitest';
import { fuzzyScore, pinyinInitials, rankByFuzzy } from './fuzzy';

describe('fuzzy + pinyin matcher', () => {
  const items = [
    { label: '运行日志', aliases: ['logs', 'rz'], keywords: '/logs' },
    { label: '工作日志', aliases: ['journal', 'gzrz'], keywords: '/journal' },
    { label: '接入矩阵', aliases: ['matrix', 'jz'], keywords: '/matrix' },
    { label: '插件市场', aliases: ['plugins', 'market'], keywords: '/plugins' },
    { label: 'Markdown 预览', keywords: 'markdown preview' },
  ];

  it('extracts pinyin initials for Chinese labels', () => {
    expect(pinyinInitials('运行日志')).toBe('yxrz');
    expect(pinyinInitials('工作日志')).toBe('gzrz');
    expect(pinyinInitials('ACP 桥')).toBe('acp q'.replace(' ', ''));
  });

  it('ranks exact and prefix matches above subsequence matches', () => {
    const ranked = rankByFuzzy('日志', items);
    expect(ranked.map((i) => i.label)).toEqual(['运行日志', '工作日志']);
    expect(fuzzyScore('运行日志', items[0])).toBeGreaterThan(fuzzyScore('日志', items[0]));
  });

  it('matches pinyin initials and english aliases', () => {
    expect(rankByFuzzy('yxrz', items)[0]?.label).toBe('运行日志');
    expect(rankByFuzzy('rz', items)[0]?.label).toBe('运行日志');
    expect(rankByFuzzy('matrix', items)[0]?.label).toBe('接入矩阵');
  });

  it('supports ordered subsequence matching and returns original list for empty query', () => {
    expect(rankByFuzzy('mkd', items)[0]?.label).toBe('Markdown 预览');
    expect(rankByFuzzy('  ', items)).toEqual(items);
    expect(rankByFuzzy('zzzz-not-found', items)).toEqual([]);
  });
});
