#!/usr/bin/env node
import { run } from '../src/client/cli.js';

run(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((err) => {
  process.stderr.write(`aimux: ${err?.stack || err}\n`);
  process.exitCode = 1;
});
