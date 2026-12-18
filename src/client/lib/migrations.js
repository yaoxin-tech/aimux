/**
 * AIMUX_HOME schema 迁移：meta.json 记 schemaVersion；客户端启动时按序执行
 * 比当前版本号大的迁移步骤，然后写入新版本号。
 *
 * 新增格式变更时：
 *   1) SCHEMA_VERSION +1
 *   2) MIGRATIONS[新版本号] = (home) => { … }（幂等——可能被中断后重跑）
 *
 * 迁移失败 fail-closed：抛错中止启动（数据不一致比启动失败更糟），日志里
 * 能看到是哪一步失败。没有待迁移内容时只写版本戳（老 home 首次标记）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { logEvent } from '../log.js';

export const SCHEMA_VERSION = 1;

const MIGRATIONS = {
  // 示例：2: (home) => { /* v1 → v2 的数据改写，幂等 */ },
};

function metaPath(home) { return path.join(home, 'meta.json'); }

export function readSchemaVersion(home) {
  try { return Number(JSON.parse(fs.readFileSync(metaPath(home), 'utf8')).schemaVersion) || 0; }
  catch { return 0; }
}

/** 把 home 迁移到当前 SCHEMA_VERSION；返回 {from, to, ran}。失败抛错。 */
export function migrateHome(home) {
  const from = readSchemaVersion(home);
  if (from >= SCHEMA_VERSION) return { from, to: from, ran: [] };
  const ran = [];
  for (let v = from + 1; v <= SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) continue;
    try {
      step(home);
      ran.push(v);
    } catch (err) {
      logEvent(home, 'error', 'migrate', `AIMUX_HOME schema 迁移 v${v} 失败：${err?.message || err}`);
      throw new Error(`AIMUX_HOME 数据迁移失败（v${v}）：${err?.message || err}——可回退 aimux 版本或手动修复 ${home}`);
    }
  }
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(metaPath(home), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, migratedAt: new Date().toISOString() }, null, 2)}\n`);
  logEvent(home, 'info', 'migrate', from === 0
    ? `AIMUX_HOME schema 标记为 v${SCHEMA_VERSION}${ran.length ? `（执行迁移：${ran.join(' → ')}）` : ''}`
    : `AIMUX_HOME schema v${from} → v${SCHEMA_VERSION}（${ran.join(' → ')}）`);
  return { from, to: SCHEMA_VERSION, ran };
}
