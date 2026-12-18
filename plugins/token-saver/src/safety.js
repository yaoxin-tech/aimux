/**
 * Safety passthrough. Conservative by design:
 * anything we are not sure about passes through untouched.
 *
 * A command is UNsafe to touch when it is interactive (vim, ssh, psql, ...),
 * or contains shell operators (pipes, redirects, chaining, heredocs,
 * command substitution). False positives only cost one uncompressed output;
 * false negatives could break a session, so we err toward passthrough.
 *
 * Those checks protect modes that REWRITE or WRAP the command before it runs
 * (PreToolUse auto-wrap, PATH shim). Output-only callers (Claude Code
 * PostToolUse hook) pass { outputOnly: true }: the command already executed
 * and we only compress its captured output text, so operator/interactive
 * checks would just skip perfectly compressible output for no benefit.
 * Explicit opt-outs (SKIP_COMPRESS marker, user exclude patterns) still apply.
 */

function baseName(argv0) {
  if (!argv0) return '';
  const base = argv0.replace(/\\/g, '/').split('/').pop() || '';
  return base.replace(/\.(exe|bat|cmd|com|ps1)$/i, '').toLowerCase();
}

/** Naive argv split that respects simple quoting. */
export function splitArgv(command) {
  const out = [];
  let cur = '';
  let quote = null;
  for (const ch of command.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * @returns {{safe: boolean, reason?: string}}
 *   safe=true  -> the command's output may be compressed
 *   safe=false -> pass through, do not rewrite, do not compress
 */
export function checkCommand(command, config, { outputOnly = false } = {}) {
  if (!command || !command.trim()) return { safe: true };
  const safety = config.safety;

  const skipVar = config.skipEnvVar || 'SKIP_COMPRESS';
  if (new RegExp(`(^|[\\s;])${skipVar}\\s*=\\s*(1|true)`, 'i').test(command)) {
    return { safe: false, reason: 'skip-marker' };
  }

  for (const pat of config.exclude?.commandPatterns || []) {
    try {
      if (new RegExp(pat).test(command)) return { safe: false, reason: 'excluded' };
    } catch { /* invalid user regex: ignore */ }
  }

  // Output-only mode (PostToolUse): the command already ran; only its
  // transcript text is being compressed. Operator/interactive verdicts are
  // about whether WE may run or rewrite the command — not applicable here.
  if (outputOnly) return { safe: true };

  for (const ch of safety.operatorChars) {
    if (command.includes(ch)) return { safe: false, reason: 'shell-operator' };
  }
  for (const tok of safety.operatorTokens) {
    if (command.includes(tok)) return { safe: false, reason: 'shell-operator' };
  }

  for (const pat of safety.interactivePatterns) {
    try {
      if (new RegExp(pat, 'i').test(command)) return { safe: false, reason: 'interactive' };
    } catch { /* ignore broken pattern */ }
  }

  const argv = splitArgv(command);
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0] || '')) {
    const rest = argv.slice(1);
    while (rest.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0])) rest.shift();
    return rest.length ? checkArgv(rest[0], rest.slice(1), safety) : { safe: true };
  }
  return checkArgv(argv[0], argv.slice(1), safety);
}

function checkArgv(argv0, args, safety) {
  const name = baseName(argv0);
  if (safety.alwaysInteractive.includes(name)) return { safe: false, reason: 'interactive' };
  if (safety.replCommands.includes(name)) {
    const hasScriptArg = args.some((a) => !a.startsWith('-'));
    const forceInteractive = args.some((a) => a === '-i' || a === '--interactive');
    const evalFlags = ['-e', '-c', '--eval', '--command', '/c', '-command'];
    const isEval = args.length > 0 && evalFlags.includes(args[0]);
    if (forceInteractive || (!hasScriptArg && !isEval && args.every((a) => a.startsWith('-')))) {
      return { safe: false, reason: 'interactive-repl' };
    }
  }
  return { safe: true };
}

/** Env-level skip: SKIP_COMPRESS=1 set in the process environment. */
export function shouldSkipEnv(env = process.env, config) {
  const name = config?.skipEnvVar || 'SKIP_COMPRESS';
  const v = env[name];
  return v === '1' || v === 'true' || v === 'yes';
}
