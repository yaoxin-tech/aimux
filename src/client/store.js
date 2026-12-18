/**
 * Shared record store (client-owned, plugin-tagged).
 * Layout under $AIMUX_HOME:
 *   records.jsonl     append-only operation records (rotated into archive/)
 *   archive/          rotated record files
 *   cache/<plugin>/   full original outputs kept for retrieval
 *   state/<plugin>/   per-project plugin state (e.g. switch briefings)
 *   client/           installed.json, foreign-scan cache
 *   plugins/          third-party aimux plugins discovered by the registry
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class Store {
  constructor(home, config = {}) {
    this.home = home;
    this.config = config;
    this.file = path.join(home, 'records.jsonl');
    this._queue = Promise.resolve();
    this._failed = false;
  }

  _ensureDirs() {
    fs.mkdirSync(this.home, { recursive: true });
    for (const d of ['archive', 'cache', 'state', 'client', 'plugins']) {
      fs.mkdirSync(path.join(this.home, d), { recursive: true });
    }
  }

  /** Fire-and-forget append; never throws into the caller's hot path. */
  append(record) {
    this._queue = this._queue.then(() => this._appendNow(record)).catch((err) => {
      if (!this._failed) {
        this._failed = true;
        process.stderr.write(`[aimux] record write failed (further failures silent): ${err.message}\n`);
      }
    });
    return this._queue;
  }

  async _appendNow(record) {
    this._ensureDirs();
    await this._rotateIfNeeded();
    const line = `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`;
    await fs.promises.appendFile(this.file, line, 'utf8');
  }

  async _rotateIfNeeded() {
    const maxMB = this.config.records?.maxFileMB ?? 10;
    try {
      const st = await fs.promises.stat(this.file);
      if (st.size > maxMB * 1024 * 1024) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await fs.promises.rename(this.file, path.join(this.home, 'archive', `records-${stamp}.jsonl`));
      }
    } catch { /* missing file is fine */ }
  }

  cacheOriginal(pluginId, text, hint = 'output') {
    try {
      this._ensureDirs();
      const dir = path.join(this.home, 'cache', pluginId || 'misc');
      fs.mkdirSync(dir, { recursive: true });
      const id = crypto.createHash('sha1').update(`${Date.now()}:${Math.random()}`).digest('hex').slice(0, 12);
      const p = path.join(dir, `${hint}-${id}.txt`);
      fs.writeFileSync(p, text, 'utf8');
      return p;
    } catch {
      return null;
    }
  }

  /** Resolve a cache file path, confined to the cache dir. */
  cachePathResolve(rel) {
    const dir = path.join(this.home, 'cache');
    const p = path.normalize(path.join(dir, rel));
    return p.startsWith(dir) ? p : null;
  }

  async readAll() {
    const files = [];
    try {
      const arch = await fs.promises.readdir(path.join(this.home, 'archive'));
      for (const f of arch.filter((f) => f.endsWith('.jsonl')).sort()) {
        files.push(path.join(this.home, 'archive', f));
      }
    } catch { /* no archive */ }
    files.push(this.file);
    const records = [];
    for (const f of files) {
      let content;
      try { content = await fs.promises.readFile(f, 'utf8'); } catch { continue; }
      for (const line of content.split('\n')) {
        if (!line.trim()) continue;
        try { records.push(JSON.parse(line)); } catch { /* skip corrupt line */ }
      }
    }
    records.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
    return records;
  }

  stateDir(pluginId) {
    return path.join(this.home, 'state', pluginId || 'misc');
  }

  statePath(pluginId, projectKey) {
    const safe = (projectKey || 'default').replace(/[^\w.-]+/g, '_').slice(0, 80);
    return path.join(this.stateDir(pluginId), `${safe}.json`);
  }

  saveState(pluginId, projectKey, state) {
    this._ensureDirs();
    const p = this.statePath(pluginId, projectKey);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ ts: new Date().toISOString(), ...state }, null, 2));
  }

  loadState(pluginId, projectKey) {
    try {
      return JSON.parse(fs.readFileSync(this.statePath(pluginId, projectKey), 'utf8'));
    } catch {
      return null;
    }
  }
}
