import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardApi } from '@/api/dashboard';
import { buildDiagnosticsReport, redactUserPaths } from './diagnostics';

vi.mock('@/api/dashboard', () => ({
  dashboardApi: {
    overview: vi.fn(),
    settings: vi.fn(),
    logs: vi.fn(),
  },
}));

describe('diagnostics redaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('masks Windows and POSIX usernames in local paths', () => {
    expect(redactUserPaths('C:\\Users\\Alice\\AppData\\Roaming\\aimux')).toBe('C:\\Users\\<user>\\AppData\\Roaming\\aimux');
    expect(redactUserPaths('d:\\users\\张三\\.aimux')).toBe('d:\\users\\<user>\\.aimux');
    expect(redactUserPaths('/home/bob/.aimux/logs')).toBe('/home/<user>/.aimux/logs');
    expect(redactUserPaths('/Users/carol/work/aimux')).toBe('/Users/<user>/work/aimux');
  });

  it('builds a report with redacted data/project paths and recent errors', async () => {
    vi.mocked(dashboardApi.settings).mockResolvedValue({
      ok: true,
      meta: { version: '0.6.0', home: 'C:\\Users\\Alice\\.aimux', projectDir: 'C:\\Users\\Alice\\proj', port: 4783 },
      dashboard: { host: '127.0.0.1', configuredPort: 4783 },
      updates: { channel: 'stable', latest: '0.6.0' },
    } as never);
    vi.mocked(dashboardApi.overview).mockResolvedValue({
      ok: true,
      meta: { version: '0.6.0', generatedAt: '2026-12-17T00:00:00.000Z', projectDir: 'C:\\Users\\Alice\\proj' },
      counts: { plugins: 3, installedPlugins: 2, installedRecords: 4, skills: 1, mcp: 1, prompts: 2, repositories: 1 },
      plugins: [],
      hosts: [{ id: 'claude-code', label: 'Claude Code', level: 3, running: true, virtual: false, notDetected: false, activation: 'Hook' }],
      attention: [],
      recentLogs: [],
    });
    vi.mocked(dashboardApi.logs).mockResolvedValue({
      ok: true,
      generatedAt: '2026-12-17T00:00:00.000Z',
      logs: [{ ts: '2026-12-17T01:00:00.000Z', level: 'error', src: 'installer', msg: 'failed at C:\\Users\\Alice\\file.js' }],
    });

    const report = await buildDiagnosticsReport();
    expect(report).toContain('# aimux 诊断信息');
    expect(report).toContain('C:\\Users\\<user>\\.aimux');
    expect(report).toContain('C:\\Users\\<user>\\file.js');
    expect(report).not.toContain('Alice');
    expect(report).toContain('claude-code: 已检测到（运行中）');
  });
});
