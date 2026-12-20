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

function mix(a, b, t) {
  return a + (b - a) * t;
}

function mixColor(a, b, t) {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

/** Distance from point (px, py) to segment (ax, ay) -> (bx, by). */
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? clamp01((wx * vx + wy * vy) / len2) : 0;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/**
 * Signed distance to the Mux loop centerline (in normalized 0..1 coordinates):
 * an open-left U-shaped conduit with a semicircular right turn.
 */
function muxLoopDist(nx, ny) {
  const leftX = 0.275;
  const midX = 0.555;
  const topY = 0.335;
  const botY = 0.665;
  const cy = 0.5;
  const r = (botY - topY) / 2;
  const dTop = segDist(nx, ny, leftX, topY, midX, topY);
  const dBot = segDist(nx, ny, leftX, botY, midX, botY);
  let dArc;
  if (nx >= midX) {
    dArc = Math.abs(Math.hypot(nx - midX, ny - cy) - r);
  } else {
    dArc = Math.min(Math.hypot(nx - midX, ny - topY), Math.hypot(nx - midX, ny - botY));
  }
  return Math.min(dTop, dBot, dArc);
}

/**
 * Render a 4x-supersampled brand mark:
 * deep-space indigo squircle tile with ambient lighting, a floating porcelain-white
 * mux loop, and a luminous cyan signal beam piercing through its glowing core.
 */
export function renderIconRgba(size) {
  const ss = 4;
  const acc = new Uint8ClampedArray(size * size * 4);
  const pad = size * 0.068;
  const half = size / 2 - pad;
  const radius = size * 0.245;
  const aa = 0.85;

  const tileTopLeft = [129, 140, 248];
  const tileMid = [99, 102, 241];
  const tileBottomRight = [56, 48, 148];
  const cyanLeft = [165, 243, 252];
  const cyanRight = [34, 211, 238];

  const pipeR = 0.058;
  const beamR = 0.05;
  const coreR = 0.053;
  const aaN = aa / size;
  const coreNX = 0.5;
  const coreNY = 0.5;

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
          const tile = roundedBarAlpha(px, py, size / 2, size / 2, half, half, radius, aa);
          if (tile <= 0) continue;

          const nx = px / size;
          const ny = py / size;

          // 1. Tile base: diagonal aurora gradient + soft top-left ambient light
          const diag = clamp01((nx * 0.42 + ny * 0.58 - 0.08) / 0.92);
          let col = diag < 0.48
            ? mixColor(tileTopLeft, tileMid, diag / 0.48)
            : mixColor(tileMid, tileBottomRight, (diag - 0.48) / 0.52);
          const glowDist = Math.hypot(nx - 0.22, ny - 0.12);
          const sheen = Math.max(0, 1 - glowDist / 0.85) ** 2 * 0.16;
          col = mixColor(col, [255, 255, 255], sheen);
          const vignette = Math.max(0, Math.hypot(nx - 0.72, ny - 0.88) - 0.3) * 0.09;
          col = mixColor(col, [24, 18, 72], clamp01(vignette));

          // Crisp top inner rim light and subtle bottom inner shade
          const edgeDist = roundedBarAlpha(px, py, size / 2, size / 2, half - size * 0.007, half - size * 0.007, radius - size * 0.007, aa);
          const rim = clamp01(tile - edgeDist) * clamp01(1.1 - ny * 1.7) * 0.18;
          col = mixColor(col, [255, 255, 255], rim);

          // 2. Soft drop shadow cast by the floating mux loop and beam (normalized units)
          const shadowLoop = 1 - smoothstep(pipeR * 0.6, pipeR * 1.9, muxLoopDist(nx - 0.01, ny - 0.022));
          const beamDist = segDist(nx, ny, 0.22, 0.5, 0.64, 0.5);
          const shadowBeam = 1 - smoothstep(beamR * 0.5, beamR * 1.7, segDist(nx - 0.006, ny - 0.018, 0.22, 0.5, 0.64, 0.5));
          const shadow = Math.max(shadowLoop, shadowBeam) * 0.26;
          col = mixColor(col, [20, 14, 64], shadow);

          // 3. Porcelain-white mux loop conduit with cylindrical shading
          const dLoop = muxLoopDist(nx, ny);
          const loopAlpha = 1 - smoothstep(pipeR - aaN, pipeR + aaN, dLoop);
          if (loopAlpha > 0) {
            const verticalShade = clamp01((dLoop / pipeR) * 0.5 + (ny - 0.42) * 0.9);
            const pipeCol = mixColor([255, 255, 255], [208, 218, 252], verticalShade * 0.75);
            col = mixColor(col, pipeCol, loopAlpha);
          }

          // 4. Ambient cyan halo around the central core
          const coreDist = Math.hypot(nx - coreNX, ny - coreNY);
          const halo = Math.max(0, 1 - coreDist / 0.17) ** 2 * 0.42;
          col = mixColor(col, [56, 224, 255], halo);

          // 5. Luminous cyan beam piercing left-to-right through the core
          const beamAlpha = 1 - smoothstep(beamR - aaN, beamR + aaN, beamDist);
          if (beamAlpha > 0) {
            const tBeam = clamp01((nx - 0.22) / 0.42);
            const beamShade = clamp01(Math.abs(ny - 0.5) / beamR);
            let beamCol = mixColor(cyanLeft, cyanRight, tBeam);
            beamCol = mixColor(beamCol, [255, 255, 255], (1 - beamShade) * 0.25);
            col = mixColor(col, beamCol, beamAlpha);
          }

          // 6. Bright core node with a soft specular highlight
          const coreAlpha = 1 - smoothstep(coreR - aaN, coreR + aaN, coreDist);
          if (coreAlpha > 0) {
            const spec = Math.max(0, 1 - Math.hypot(nx - (coreNX - 0.018), ny - (coreNY - 0.018)) / (coreR * 1.1));
            const coreCol = mixColor([103, 232, 249], [255, 255, 255], 0.35 + spec * 0.65);
            col = mixColor(col, coreCol, coreAlpha);
          }

          r += col[0] * tile;
          g += col[1] * tile;
          b += col[2] * tile;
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
