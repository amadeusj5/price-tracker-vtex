// Draws the toolbar icon at build time (a neutral step line on a dark tile), so no binary lives in the repo.
import { deflateSync } from 'node:zlib';

const BACKGROUND = [31, 35, 40, 255];
const LINE = [255, 255, 255, 255];
const TRANSPARENT = [0, 0, 0, 0];

export function createIconPng(size) {
  const pixels = new Uint8Array(size * size * 4);
  const radius = size * 0.18;
  const stroke = Math.max(2, Math.round(size * 0.07));
  // Step path in unit coordinates: holds, drops, holds, rises.
  const steps = [
    [0.18, 0.4, 0.42],
    [0.42, 0.62, 0.62],
    [0.62, 0.82, 0.32],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let color = insideRoundedSquare(x, y, size, radius) ? BACKGROUND : TRANSPARENT;
      if (color === BACKGROUND && onSteps(x / size, y / size, steps, stroke / size)) color = LINE;
      pixels.set(color, (y * size + x) * 4);
    }
  }
  return encodePng(size, size, pixels);
}

function insideRoundedSquare(x, y, size, radius) {
  const cx = Math.min(Math.max(x, radius), size - radius);
  const cy = Math.min(Math.max(y, radius), size - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function onSteps(u, v, steps, half) {
  for (let i = 0; i < steps.length; i++) {
    const [from, to, level] = steps[i];
    if (u >= from - half / 2 && u <= to + half / 2 && Math.abs(v - level) <= half / 2) return true;
    const next = steps[i + 1];
    if (next && Math.abs(u - to) <= half / 2) {
      const top = Math.min(level, next[2]);
      const bottom = Math.max(level, next[2]);
      if (v >= top - half / 2 && v <= bottom + half / 2) return true;
    }
  }
  return false;
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
