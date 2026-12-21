/**
 * Plugin registry.
 *
 * A plugin is a directory with:
 *   plugin.json   {id, name, version?, description, entry, capabilities?}
 *                 (built-ins omit version — it is injected from CLIENT_VERSION)
 *   <entry>.js    default-exporting the plugin module (see docs/plugin-sdk.md)
 *
 * Sources (later wins on id collision):
 *   1. built-ins bundled in <repo>/plugins/
 *   2. user plugins in $AIMUX_HOME/plugins/   <- the foundation for
 *      "manage all plugins from this client" and future custom skills
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { validateManifest } from '../shared/manifest.js';
import { declarativeModule } from './declarative.js';
import { CLIENT_VERSION } from './lib/selfUpdate.js';

const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins');

function scanDir(dir, source) {
  const found = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return found; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const pdir = path.join(dir, e.name);
    const mfile = path.join(pdir, 'plugin.json');
    if (!fs.existsSync(mfile)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(mfile, 'utf8'));
      // 内置插件随客户端同包发布、不可独立回滚：plugin.json 无需维护 version，
      // 在校验前直接注入客户端版本，始终以根 package.json 为唯一版本源。
      if (source === 'builtin') manifest.version = CLIENT_VERSION;
      const problems = validateManifest(manifest, pdir);
      found.push({ dir: pdir, manifest, source, problems });
    } catch (err) {
      found.push({ dir: pdir, manifest: { id: e.name, name: e.name }, source, problems: [`invalid plugin.json: ${err.message}`] });
    }
  }
  return found;
}

export class Registry {
  constructor(home) {
    this.home = home;
    this.entries = new Map(); // id -> entry
    this.invalid = [];
    this._scan();
  }

  _scan() {
    for (const entry of scanDir(BUILTIN_DIR, 'builtin')) this._add(entry);
    for (const entry of scanDir(path.join(this.home, 'plugins'), 'user')) this._add(entry);
  }

  /** Re-scan both sources (after an import/remove changed the user dir). */
  refresh() {
    this.entries = new Map();
    this.invalid = [];
    this._scan();
  }

  _add(entry) {
    const id = entry.manifest?.id;
    if (!id) { this.invalid.push(entry); return; }
    if (entry.problems.length) { this.invalid.push(entry); return; }
    this.entries.set(id, entry);
  }

  list() {
    return [...this.entries.values()].map((e) => ({
      id: e.manifest.id, name: e.manifest.name, version: e.manifest.version,
      description: e.manifest.description || '', source: e.source, dir: e.dir,
      capabilities: Array.isArray(e.manifest.capabilities) ? e.manifest.capabilities : [],
      skills: Array.isArray(e.manifest.skills) ? e.manifest.skills : [],
      installOptions: Array.isArray(e.manifest.installOptions) ? e.manifest.installOptions : [],
    }));
  }

  get(id) { return this.entries.get(id) || null; }

  /**
   * Load (import) the plugin module. Cached per entry — but `fresh: true`
   * cache-busts by entry mtime, which callers must use after an overwrite
   * import: Node keys its module cache by URL, so re-importing the same path
   * would silently return the OLD code. (Sub-imports of multi-file plugins
   * stay cached in long-lived processes; the install plan lives in the
   * entry, which is what upgrade/install decisions need.)
   */
  async load(id, { fresh = false } = {}) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`plugin not found: ${id}`);
    // 声明式（零代码）插件：没有 entry，清单即全部——映射成内置解释器模块
    if (!entry.manifest.entry) {
      if (!entry._module) entry._module = declarativeModule(entry.manifest, entry.dir);
      return entry._module;
    }
    if (!fresh && entry._module) return entry._module;
    const file = path.join(entry.dir, entry.manifest.entry);
    const bust = fresh ? `?t=${fs.statSync(file).mtimeMs}` : '';
    const mod = (await import(pathToFileURL(file).href + bust)).default;
    if (!fresh) entry._module = mod;
    return mod;
  }
}
