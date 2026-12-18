import { describe, expect, it } from 'vitest';
import { parseLogMessage } from './logTags';

describe('parseLogMessage', () => {
  it('extracts plugin and host from installer lines without losing text', () => {
    const msg = 'installed alpha@1.2.0 → claude-code/user (L3, 1 effects)';
    const segments = parseLogMessage(msg, 'installer');
    expect(segments).toEqual([
      { type: 'text', text: 'installed ' },
      { type: 'plugin', text: 'alpha' },
      { type: 'text', text: '@1.2.0 → ' },
      { type: 'host', text: 'claude-code' },
      { type: 'text', text: '/user (L3, 1 effects)' },
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(msg);
  });

  it('tags plugin ids from lifecycle verbs and structured extra.host', () => {
    const segments = parseLogMessage('install beta: effect claude-hook failed at C:\\x', 'installer', { host: 'cursor', scope: 'user' });
    expect(segments).toContainEqual({ type: 'plugin', text: 'beta' });

    const withHost = parseLogMessage('rolled back gamma → v1.0.0 on cursor', 'installer', { host: 'cursor' });
    expect(withHost).toContainEqual({ type: 'plugin', text: 'gamma' });
    expect(withHost).toContainEqual({ type: 'host', text: 'cursor' });
  });

  it('keeps plain prose untouched when nothing matches', () => {
    const msg = 'permission denied for Bash';
    expect(parseLogMessage(msg, 'hook:beta')).toEqual([{ type: 'text', text: msg }]);
  });
});
