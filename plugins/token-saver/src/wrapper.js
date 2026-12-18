/**
 * Level-3 wrapper: run a command, print its compressed output.
 * Unsafe commands (interactive / shell operators) run with inherited stdio,
 * never touched.
 *
 * The first word is resolved against PATH *skipping the aimux shim dir*:
 * the shim dir sits first on PATH, so spawning the bare name would re-enter
 * our own shim in an endless fork loop (the real command never runs, and
 * process spawning eventually fails). When only the shim exists, we fail
 * fast with a clear message instead.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { checkCommand } from './safety.js';
import { compressOutput, commandSummary } from './engine.js';
import { resolveRealCommand, shimDir } from '../../../src/client/hosts/shims.js';
import { logEvent } from '../../../src/client/log.js';

export function quoteArg(a) {
  return /[\s"']/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a;
}

const MAX_WRAP_DEPTH = 8;

export async function runWrapped(argv, { config, store, host = 'wrapper', project = null, stdout = process.stdout, stderr = process.stderr }) {
  if (!argv.length) {
    stderr.write('wrap: missing command (usage: aimux run token-saver wrap -- <cmd...>)\n');
    return 2;
  }
  const home = store?.home || null;
  const commandStr = argv.map(quoteArg).join(' ');

  const real = resolveRealCommand(argv[0], { home });
  if (!real && home) {
    const shimmed = [argv[0], `${argv[0]}.cmd`].some((f) => fs.existsSync(path.join(shimDir(home), f)));
    if (shimmed) {
      stderr.write(`wrap: real '${argv[0]}' not found on PATH outside the aimux shim — refusing to recurse. `
        + 'Add the real binary to PATH, or remove the shim.\n');
      logEvent(home, 'warn', 'wrapper', `real binary not found outside shim, refused to recurse: ${argv[0]}`, { command: commandSummary(commandStr) });
      // Record the refusal: otherwise the panel goes silent exactly when the
      // wrapper is blocking commands, which reads as "plugin not running".
      store?.append({
        plugin: 'token-saver', host, project, tool: null, command: commandSummary(commandStr),
        trigger: 'output', originalChars: 0, compressedChars: 0, skipped: 'no-real-binary',
        ratio: 0, measure: 'estimated', originalTokens: 0, compressedTokens: 0, savedTokens: 0,
      });
      return 127;
    }
  }
  // Records keep the user-facing command; only the spawned line uses the
  // resolved absolute path.
  const runStr = real ? [real, ...argv.slice(1)].map(quoteArg).join(' ') : commandStr;

  const depth = Number(process.env.AIMUX_WRAP_DEPTH || 0);
  if (depth >= MAX_WRAP_DEPTH) {
    stderr.write('wrap: recursion guard tripped (shim shadowing the real command?)\n');
    logEvent(home, 'error', 'wrapper', 'recursion guard tripped (shim shadowing the real command?)', { command: commandSummary(commandStr), depth });
    return 127;
  }
  const childEnv = { ...process.env, AIMUX_WRAP_DEPTH: String(depth + 1) };

  const verdict = checkCommand(commandStr, config);

  if (!verdict.safe || !config.enabled) {
    return new Promise((resolve) => {
      const child = spawn(runStr, { stdio: 'inherit', shell: true, env: childEnv });
      child.on('error', (err) => {
        stderr.write(`wrap: ${err.message}\n`);
        logEvent(home, 'error', 'wrapper', `spawn failed: ${err.message}`, { command: commandSummary(commandStr) });
        resolve(1);
      });
      child.on('close', (code) => resolve(code ?? 1));
    });
  }

  return new Promise((resolve) => {
    const child = spawn(runStr, { shell: true, env: childEnv });
    // Capture is capped: a verbose child (maven downloads, test logs) can
    // emit far more than the heap holds — unbounded buffering OOM-killed
    // the wrapper in the field. Past the cap we keep the tail (where build
    // errors live) and flag the record as input-capped.
    const capMB = Math.max(1, Number(config.maxCaptureMB) || 32);
    const CAP = capMB * 1024 * 1024;
    let out = '';
    let err = '';
    let outCapped = false;
    let errCapped = false;
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.length > CAP * 2) { out = out.slice(-CAP); outCapped = true; }
    });
    child.stderr.on('data', (d) => {
      err += d.toString();
      if (err.length > CAP * 2) { err = err.slice(-CAP); errCapped = true; }
    });
    child.on('error', (e) => {
      stderr.write(`wrap: ${e.message}\n`);
      logEvent(home, 'error', 'wrapper', `spawn failed: ${e.message}`, { command: commandSummary(commandStr) });
      resolve(1);
    });
    child.on('close', async (code) => {
      if (out.length > CAP) { out = out.slice(-CAP); outCapped = true; }
      if (err.length > CAP) { err = err.slice(-CAP); errCapped = true; }
      try {
        const [rc, re] = await Promise.all([
          out ? compressOutput({ output: out, command: commandStr, host, project, config, store, inputCapped: outCapped }) : null,
          err ? compressOutput({ output: err, command: commandStr, host, project, config, store, inputCapped: errCapped }) : null,
        ]);
        const capNote = `[aimux] output exceeded ${capMB}MB capture cap — only the tail was compressed\n`;
        if (outCapped || errCapped) logEvent(home, 'warn', 'wrapper', `capture cap hit (${capMB}MB), tail kept`, { command: commandSummary(commandStr), stdout: outCapped, stderr: errCapped });
        if (rc) stdout.write(rc.output.endsWith('\n') ? rc.output : `${rc.output}\n`);
        if (outCapped) stdout.write(capNote);
        if (re) stderr.write(re.output.endsWith('\n') ? re.output : `${re.output}\n`);
        if (errCapped) stderr.write(capNote);
      } catch (e) {
        logEvent(home, 'error', 'wrapper', `compress failed, passed output through raw: ${e?.message || e}`, { command: commandSummary(commandStr) });
        if (out) stdout.write(out);
        if (err) stderr.write(err);
      }
      resolve(code ?? 0);
    });
  });
}
