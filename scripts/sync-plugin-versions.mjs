#!/usr/bin/env node
/**
 * Keep bundled plugins in lockstep with the client version.
 *
 * Built-in plugins ship inside the same npm package / MSI as the client and
 * cannot be rolled back independently — their `plugin.json` version must match
 * the root `package.json` version. Wired to `npm version` (and safe to run
 * manually before publishing a repo mirror of the built-ins).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) {
  console.error('[sync-plugin-versions] package.json 缺少 version');
  process.exit(1);
}

const pluginsDir = path.join(ROOT, 'plugins');
const updated = [];
for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const file = path.join(pluginsDir, entry.name, 'plugin.json');
  if (!fs.existsSync(file)) continue;
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (manifest.version === version) continue;
  const before = manifest.version;
  manifest.version = version;
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  updated.push(`${manifest.id}: ${before} → ${version}`);
}

if (updated.length) {
  console.log(`[sync-plugin-versions] 已对齐内置插件版本至 v${version}：\n  ${updated.join('\n  ')}`);
} else {
  console.log(`[sync-plugin-versions] 全部内置插件已与客户端 v${version} 一致`);
}
