#!/usr/bin/env node
/**
 * Generates the Typegait toolbar/extension icons as tiny RGBA PNGs.
 *
 * Artwork: rounded ink-gradient tile with a white "T" glyph and a teal typing
 * cursor, all built from rectangles, supersampled 4x for clean edges.
 * No dependencies (node:zlib only) and no PNG metadata.
 *
 * Outputs: public/icons/icon{16,32,48,128}.png
 */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'icons');

const SIZES = [16, 32, 48, 128];
const SUPERSAMPLE = 4;

// ---------------------------------------------------------------------------
// Colors (sRGB, 0-255)
// ---------------------------------------------------------------------------

const BG_TOP = [21, 41, 66]; // ink blue
const BG_BOTTOM = [9, 20, 36]; // deep ink
const GLYPH = [248, 250, 252]; // near-white
const CURSOR = [45, 212, 191]; // teal

// ---------------------------------------------------------------------------
// Geometry (normalized 0..1 coordinates), rectangles only
// ---------------------------------------------------------------------------

const BG_RADIUS = 0.22;

/** Each rect is [x0, y0, x1, y1]. */
const T_TOP_BAR = [0.21, 0.22, 0.63, 0.335];
const T_STEM = [0.36, 0.3, 0.48, 0.75];
const CURSOR_RECT = [0.6, 0.585, 0.79, 0.75];

function insideRect(x, y, rect) {
  const [x0, y0, x1, y1] = rect;
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function insideRoundedSquare(x, y, radius) {
  // Distance from the nearest rounded corner center, only in corner regions.
  const cx = x < radius ? radius : x > 1 - radius ? 1 - radius : x;
  const cy = y < radius ? radius : y > 1 - radius ? 1 - radius : y;
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/**
 * Returns the straight-alpha RGBA color for one supersampled point, or null
 * when the point is outside the tile.
 */
function samplePoint(nx, ny) {
  if (!insideRoundedSquare(nx, ny, BG_RADIUS)) return null;

  if (insideRect(nx, ny, CURSOR_RECT)) return [...CURSOR, 255];
  if (insideRect(nx, ny, T_TOP_BAR) || insideRect(nx, ny, T_STEM)) return [...GLYPH, 255];

  const bg = mix(BG_TOP, BG_BOTTOM, ny);
  return [...bg, 255];
}

/** Renders one icon at `size` x `size` RGBA (supersampled then box-filtered). */
function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const inv = 1 / (SUPERSAMPLE * size);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const nx = (px * SUPERSAMPLE + sx + 0.5) * inv;
          const ny = (py * SUPERSAMPLE + sy + 0.5) * inv;
          const color = samplePoint(nx, ny);
          if (color) {
            r += color[0] * color[3];
            g += color[1] * color[3];
            b += color[2] * color[3];
            a += color[3];
          }
        }
      }

      const offset = (py * size + px) * 4;
      const samples = SUPERSAMPLE * SUPERSAMPLE;
      const alpha = a / samples;
      if (alpha > 0) {
        // Un-premultiply the color averaged over covered samples.
        rgba[offset] = Math.round(r / a);
        rgba[offset + 1] = Math.round(g / a);
        rgba[offset + 2] = Math.round(b / a);
        rgba[offset + 3] = Math.round(alpha);
      }
    }
  }

  return rgba;
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (RGBA 8-bit, filter type 0, no metadata)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBytes = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  // One filter byte (0 = None) followed by RGBA pixels per scanline.
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const size of SIZES) {
    const png = encodePng(size, renderIcon(size));
    const outPath = join(OUT_DIR, `icon${size}.png`);
    writeFileSync(outPath, png);
    console.log(`wrote public/icons/icon${size}.png (${png.length} bytes)`);
  }
}

main();
