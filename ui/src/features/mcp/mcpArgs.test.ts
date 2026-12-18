import { describe, expect, it } from 'vitest';
import { formatArgs, maskMcpEntry, parseEnvText, tokenizeArgs } from './mcpArgs';

describe('tokenizeArgs', () => {
  it('splits simple whitespace-separated args', () => {
    expect(tokenizeArgs('  -y   @upstash/context7-mcp ')).toEqual({ ok: true, args: ['-y', '@upstash/context7-mcp'] });
    expect(tokenizeArgs('')).toEqual({ ok: true, args: [] });
  });

  it('keeps quoted Windows paths with spaces and backslash sequences intact', () => {
    expect(tokenizeArgs('"C:\\Program Files\\x\\tool.exe" --flag')).toEqual({
      ok: true,
      args: ['C:\\Program Files\\x\\tool.exe', '--flag'],
    });
    expect(tokenizeArgs('"C:\\new\\test\\dir" -y "D:\\Program Files\\app\\\\"')).toEqual({
      ok: true,
      args: ['C:\\new\\test\\dir', '-y', 'D:\\Program Files\\app\\'],
    });
  });

  it('handles unquoted Windows paths and UNC shares without eating backslashes', () => {
    expect(tokenizeArgs('C:\\tools\\run.exe --config D:\\a\\b.json')).toEqual({
      ok: true,
      args: ['C:\\tools\\run.exe', '--config', 'D:\\a\\b.json'],
    });
    expect(tokenizeArgs('\\\\server\\share\\tool.exe')).toEqual({
      ok: true,
      args: ['\\\\server\\share\\tool.exe'],
    });
  });

  it('supports single quotes, double quotes, empty args, and escaped quotes', () => {
    expect(tokenizeArgs(`-y 'some package' "hello world" "" '' --say "a \\"b\\""`)).toEqual({
      ok: true,
      args: ['-y', 'some package', 'hello world', '', '', '--say', 'a "b"'],
    });
    expect(tokenizeArgs('hello\\ world "it\'s"')).toEqual({
      ok: true,
      args: ['hello world', "it's"],
    });
  });

  it('rejects unclosed quotes instead of silently corrupting args', () => {
    expect(tokenizeArgs('"C:\\Program Files\\x --flag').ok).toBe(false);
    expect(tokenizeArgs("'unclosed").ok).toBe(false);
  });

  it('round-trips formatArgs output', () => {
    const args = ['C:\\Program Files\\x\\tool.exe', 'D:\\Program Files\\app\\', '--flag', '', 'say "hi"'];
    const formatted = formatArgs(args);
    expect(tokenizeArgs(formatted)).toEqual({ ok: true, args });
  });
});

describe('parseEnvText', () => {
  it('parses KEY=VALUE lines, comments, export prefix, and quoted values', () => {
    const res = parseEnvText('# comment\nAPI_KEY=sk-secret-123\nexport NODE_ENV="production"\nEMPTY=\nQUOTED=\'a=b\'\n');
    expect(res).toEqual({
      ok: true,
      env: { API_KEY: 'sk-secret-123', NODE_ENV: 'production', EMPTY: '', QUOTED: 'a=b' },
    });
  });

  it('reports invalid lines with line numbers', () => {
    const res = parseEnvText('GOOD=1\n1BAD=x');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('第 2 行');
  });

  it('masks secret values in deploy previews', () => {
    expect(maskMcpEntry({ command: 'npx', env: { TOKEN: 'super-secret', EMPTY: '' } })).toEqual({
      command: 'npx',
      env: { TOKEN: '••••••', EMPTY: '' },
    });
  });
});
