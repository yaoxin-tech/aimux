import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };

// On Windows, Defender / corporate EDR briefly locks newly created extensionless
// files under %TEMP%, causing Vitest's module cache import() to fail with UV_UNKNOWN.
// Keep Vitest's temp cache inside the project instead.
if (process.platform === 'win32') {
  const localTmp = path.join(UI_ROOT, 'node_modules', '.tmp');
  fs.mkdirSync(localTmp, { recursive: true });
  env.TEMP = localTmp;
  env.TMP = localTmp;
  env.TMPDIR = localTmp;
}

const vitestBin = path.join(UI_ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const child = spawn(process.execPath, [vitestBin, ...process.argv.slice(2)], {
  cwd: UI_ROOT,
  env,
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
