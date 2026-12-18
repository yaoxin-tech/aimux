import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
  return Buffer.concat([head, data, crcBuf]);
}

export function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngEntries.length, 4);
  let offset = 6 + pngEntries.length * 16;
  const entries = pngEntries.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...pngEntries.map((item) => item.png)]);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function roundedBarAlpha(x, y, cx, cy, halfW, halfH, radius, aa) {
  const dx = Math.abs(x - cx) - (halfW - radius);
  const dy = Math.abs(y - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
  return 1 - smoothstep(-aa, aa, outside);
}

function roundedSquareAlpha(x, y, cx, cy, half, radius, aa) {
  return roundedBarAlpha(x, y, cx, cy, half, half, radius, aa);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

/** Render a 4x-supersampled brand mark: indigo rounded tile + multiplex bars. */
export function renderIconRgba(size) {
  const ss = 4;
  const big = size * ss;
  const acc = new Uint8ClampedArray(size * size * 4);
  const radius = size * 0.225;
  const aa = 0.9;
  const topColor = [99, 102, 241];
  const bottomColor = [49, 46, 129];
  const cyan = [34, 211, 238];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          const tile = roundedSquareAlpha(px, py, size / 2, size / 2, size / 2 - 0.5, radius, aa);
          if (tile <= 0) continue;
          const t = (px * 0.35 + py * 0.65) / size;
          let cr = mix(topColor[0], bottomColor[0], t);
          let cg = mix(topColor[1], bottomColor[1], t);
          let cb = mix(topColor[2], bottomColor[2], t);

          const barH = size * 0.058;
          const barR = barH;
          const rows = [
            { cy: size * 0.335, cx: size * 0.46, w: size * 0.205, accent: 0 },
            { cy: size * 0.5, cx: size * 0.54, w: size * 0.205, accent: 1 },
            { cy: size * 0.665, cx: size * 0.46, w: size * 0.205, accent: 0 },
          ];
          for (const row of rows) {
            const alpha = roundedBarAlpha(px, py, row.cx, row.cy, row.w, barH, barR, aa);
            if (alpha > 0) {
              cr = mix(cr, row.accent ? cyan[0] : 255, alpha);
              cg = mix(cg, row.accent ? cyan[1] : 255, alpha);
              cb = mix(cb, row.accent ? cyan[2] : 255, alpha);
            }
          }
          r += cr * tile;
          g += cg * tile;
          b += cb * tile;
          a += tile;
        }
      }
      const samples = ss * ss;
      const idx = (y * size + x) * 4;
      const alpha = a / samples;
      acc[idx] = alpha > 0 ? Math.round(r / a) : 0;
      acc[idx + 1] = alpha > 0 ? Math.round(g / a) : 0;
      acc[idx + 2] = alpha > 0 ? Math.round(b / a) : 0;
      acc[idx + 3] = Math.round(alpha * 255);
    }
  }
  return Buffer.from(acc.buffer);
}

export function generateDesktopIcons({ outDir = path.join(ROOT, 'src-tauri', 'icons') } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const pngBySize = new Map();
  const pngFor = (size) => {
    if (!pngBySize.has(size)) pngBySize.set(size, encodePng(size, renderIconRgba(size)));
    return pngBySize.get(size);
  };

  fs.writeFileSync(path.join(outDir, '32x32.png'), pngFor(32));
  fs.writeFileSync(path.join(outDir, '128x128.png'), pngFor(128));
  fs.writeFileSync(path.join(outDir, '128x128@2x.png'), pngFor(256));
  fs.writeFileSync(path.join(outDir, 'icon.png'), pngFor(512));
  const faviconDir = path.join(ROOT, 'ui', 'public');
  fs.mkdirSync(faviconDir, { recursive: true });
  fs.writeFileSync(path.join(faviconDir, 'favicon.png'), pngFor(64));
  fs.writeFileSync(
    path.join(outDir, 'icon.ico'),
    encodeIco([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: pngFor(size) }))),
  );
  return outDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = generateDesktopIcons();
  process.stdout.write(`[ok] desktop icons generated at ${path.relative(ROOT, out)}\n`);
}
