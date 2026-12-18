export type TokenizeResult = { ok: true; args: string[] } | { ok: false; error: string };

/**
 * Shell-style argument tokenizer that is safe for Windows paths:
 * - Whitespace splits arguments outside quotes.
 * - Single quotes preserve everything literally until the closing quote.
 * - Double quotes preserve backslashes unless they escape `"` or `\`
 *   (so `"C:\Program Files\x\tool.exe"` keeps `\t` literal).
 * - Outside quotes, `\` only escapes whitespace/quotes; otherwise it stays literal
 *   (so unquoted `C:\tools\run.exe` or `\\server\share` is not mangled).
 * - Unclosed quotes return an error rather than silently dropping characters.
 */
export function tokenizeArgs(input: string): TokenizeResult {
  const src = String(input || '');
  const args: string[] = [];
  let current = '';
  let inToken = false;
  let mode: 'none' | 'single' | 'double' = 'none';

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (mode === 'single') {
      if (ch === "'") mode = 'none';
      else current += ch;
      continue;
    }
    if (mode === 'double') {
      if (ch === '"') {
        mode = 'none';
      } else if (ch === '\\' && (src[i + 1] === '"' || src[i + 1] === '\\')) {
        current += src[i + 1];
        i += 1;
      } else {
        current += ch;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        args.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    if (ch === "'") {
      mode = 'single';
      inToken = true;
      continue;
    }
    if (ch === '"') {
      mode = 'double';
      inToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < src.length && /[\s'"]/.test(src[i + 1])) {
      current += src[i + 1];
      inToken = true;
      i += 1;
      continue;
    }
    current += ch;
    inToken = true;
  }

  if (mode === 'single') return { ok: false, error: "启动参数中存在未闭合的单引号（'）" };
  if (mode === 'double') return { ok: false, error: '启动参数中存在未闭合的双引号（"）' };
  if (inToken) args.push(current);
  return { ok: true, args };
}

/** Quote arguments containing whitespace so they round-trip through tokenizeArgs. */
export function formatArgs(args: string[]): string {
  return (args || []).map((arg) => {
    if (arg === '') return '""';
    if (/[\s"]/.test(arg)) return `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    return arg;
  }).join(' ');
}

export type EnvParseResult = { ok: true; env: Record<string, string> } | { ok: false; error: string };

/** Parse multi-line KEY=VALUE entries (supports `export KEY=VALUE` and quoted values). */
export function parseEnvText(text: string): EnvParseResult {
  const env: Record<string, string> = {};
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;
    const line = raw.replace(/^export\s+/, '');
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) {
      return { ok: false, error: `环境变量第 ${i + 1} 行格式不正确，应为 KEY=VALUE（KEY 以字母或下划线开头）` };
    }
    const key = m[1];
    let value = m[2].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return { ok: true, env };
}

export function formatEnvText(env?: Record<string, string>): string {
  return Object.entries(env || {}).map(([k, v]) => `${k}=${v}`).join('\n');
}

/** Fixed-length mask so neither secret content nor length leaks in previews. */
export function maskSecret(value: unknown): string {
  return String(value ?? '') ? '••••••' : '';
}

/** Return a copy of a host MCP config entry with env/header values masked. */
export function maskMcpEntry(entry: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...entry };
  if (entry.env && typeof entry.env === 'object') {
    out.env = Object.fromEntries(Object.entries(entry.env as Record<string, unknown>).map(([k, v]) => [k, maskSecret(v)]));
  }
  if (entry.headers && typeof entry.headers === 'object') {
    out.headers = Object.fromEntries(Object.entries(entry.headers as Record<string, unknown>).map(([k, v]) => [k, maskSecret(v)]));
  }
  return out;
}
