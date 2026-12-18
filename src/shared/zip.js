/**
 * Minimal ZIP reader — stored (0) and deflate (8) entries only, which covers
 * what Explorer/macOS/Compress-Archive produce. Zero-dependency; just enough
 * to import plugin packages. Zip64 / encrypted / multi-disk are rejected.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LH_SIG = 0x04034b50;

export function extractZip(buf, destDir, { maxFiles = 2000, maxBytes = 128 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  const root = path.resolve(destDir);

  // End of central directory: scan the tail (64KB comment + 22-byte record).
  let eocd = -1;
  for (let i = buf.length - 22, min = Math.max(0, buf.length - 65557); i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件（找不到中央目录）');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (total === 0xFFFF || cdOff === 0xFFFFFFFF) throw new Error('不支持 Zip64 格式的包');
  if (total > maxFiles) throw new Error(`ZIP 内条目数超过上限（${maxFiles}）`);

  const entries = [];
  let off = cdOff;
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(off) !== CD_SIG) throw new Error('ZIP 中央目录损坏');
    entries.push({
      flags: buf.readUInt16LE(off + 8),
      method: buf.readUInt16LE(off + 10),
      csize: buf.readUInt32LE(off + 20),
      lho: buf.readUInt32LE(off + 42),
      name: buf.toString('utf8', off + 46, off + 46 + buf.readUInt16LE(off + 28)),
    });
    off += 46 + buf.readUInt16LE(off + 28) + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }

  fs.mkdirSync(root, { recursive: true });
  let written = 0;
  let totalOut = 0;
  for (const e of entries) {
    const name = e.name.replace(/\\/g, '/');
    if (name.endsWith('/')) continue; // directory entry
    const segments = name.split('/').filter(Boolean);
    if (!segments.length || segments.some((s) => s === '.' || s === '..' || s.includes(':'))) {
      throw new Error(`ZIP 含非法路径: ${e.name}`);
    }
    const dest = path.resolve(root, ...segments);
    if (!dest.startsWith(root + path.sep)) throw new Error(`ZIP 含非法路径: ${e.name}`);
    if (e.flags & 1) throw new Error('不支持加密的 ZIP');
    if (e.method !== 0 && e.method !== 8) throw new Error(`不支持的压缩方式（method ${e.method}）: ${e.name}`);
    if (buf.readUInt32LE(e.lho) !== LH_SIG) throw new Error('ZIP 本地文件头损坏');
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    const raw = buf.subarray(start, start + e.csize);
    const data = e.method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    totalOut += data.length;
    if (totalOut > maxBytes) throw new Error(`ZIP 解压后超过大小上限（${Math.round(maxBytes / 1048576)}MB）`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    written++;
  }
  return { files: written };
}

/* ---------------------------------------------------------------------------
 * Writer — stored-only (method 0), which extractZip above reads back.
 * Fixed DOS timestamp (1980-01-01) and sorted entries make the bytes
 * reproducible: same input tree → same sha256, so repo rebuilds don't churn.
 * ------------------------------------------------------------------------- */

const SKIP_VCS = new Set(['.git', '.svn', '.hg']);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Build a ZIP buffer from [{ name, data }] entries (names use '/').
 * Stored entries, UTF-8 flag set, no compression — the consumer side
 * (extractZip) needs nothing more.
 */
export function createZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(String(name).replace(/\\/g, '/'), 'utf8');
    const d = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const crc = crc32(d);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(LH_SIG, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
    lh.writeUInt16LE(0, 8); // method: stored
    lh.writeUInt16LE(0, 10); // time: 00:00:00
    lh.writeUInt16LE(0x21, 12); // date: 1980-01-01 (fixed → reproducible)
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(d.length, 18); // compressed = uncompressed (stored)
    lh.writeUInt32LE(d.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28); // extra length
    chunks.push(lh, nameBuf, d);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(CD_SIG, 0);
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(d.length, 20);
    cd.writeUInt32LE(d.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    // extra/comment/disk/attrs left zero (30..41)
    cd.writeUInt32LE(offset, 42); // local header offset
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + d.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

/**
 * Zip a whole directory tree into a Buffer. Skips VCS dirs (.git/.svn/.hg)
 * and anything under excludeDir (use it when the output dir lives inside the
 * source tree so the repo build doesn't swallow itself).
 */
export function zipDir(dir, { excludeDir = '' } = {}) {
  const root = path.resolve(dir);
  const exclude = excludeDir ? path.resolve(excludeDir) : null;
  const entries = [];
  const walk = (cur, rel) => {
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      if (SKIP_VCS.has(e.name)) continue;
      const abs = path.join(cur, e.name);
      if (exclude && (abs === exclude || abs.startsWith(exclude + path.sep))) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, r);
      else if (e.isFile()) entries.push({ name: r, data: fs.readFileSync(abs) });
    }
  };
  walk(root, '');
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return createZip(entries);
}
