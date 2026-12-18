import { describe, expect, it } from 'vitest';
import {
  formatCompactNumber,
  formatFriendlyTime,
  formatFullDateTime,
  middleEllipsis,
} from './format';

describe('format utils', () => {
  it('formats friendly grouped timestamps and full tooltip timestamps', () => {
    const now = new Date('2026-12-18T15:00:00+08:00');
    const at = (iso: string) => new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = at('2026-12-18T14:03:22+08:00');
    const yesterday = at('2026-12-17T18:40:01+08:00');
    const earlier = at('2026-11-02T09:12:00+08:00');

    expect(formatFriendlyTime(today.toISOString(), now)).toBe(`今天 ${pad(today.getHours())}:03:22`);
    expect(formatFriendlyTime(yesterday.toISOString(), now)).toBe(`昨天 ${pad(yesterday.getHours())}:40:01`);
    expect(formatFriendlyTime(earlier.toISOString(), now)).toBe(`11/02 ${pad(earlier.getHours())}:12:00`);
    expect(formatFullDateTime(today.toISOString())).toBe(
      `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())} ${pad(today.getHours())}:03:22`,
    );
  });

  it('middle-ellipsizes on path segment boundaries without splitting the last segment mid-word', () => {
    const p = 'D:\\project\\14.skills\\1.sourceCode\\src-tauri\\target\\release\\bundle\\msi';
    const short = middleEllipsis(p, 40);
    expect(short.length).toBeLessThanOrEqual(44);
    expect(short.startsWith('D:\\')).toBe(true);
    expect(short.endsWith('msi')).toBe(true);
    expect(short).toContain('…');
    expect(short).not.toContain('Cod\ne');

    const longTail = middleEllipsis('D:\\work\\a-very-long-single-directory-name-without-separators', 24);
    expect(longTail.startsWith('D:\\')).toBe(true);
    expect(longTail).toContain('…');
    expect(longTail.length).toBeLessThanOrEqual(26);
    expect(middleEllipsis('short', 40)).toBe('short');
  });

  it('compacts standalone stat figures only above 10,000', () => {
    expect(formatCompactNumber(0)).toBe('0');
    expect(formatCompactNumber(1284)).toBe('1,284');
    expect(formatCompactNumber(12900)).toBe('12.9K');
    expect(formatCompactNumber(120000)).toBe('120K');
    expect(formatCompactNumber(1500000)).toBe('1.5M');
  });
});
