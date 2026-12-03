import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const iconsDir = new URL('../public/icons/', import.meta.url);
const publicDir = new URL('../public/', import.meta.url);
await mkdir(iconsDir, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let value = n;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  crcTable[n] = value >>> 0;
}

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function png(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const scale = size / 192;
  const setPixel = (x, y, color) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const index = (Math.floor(y) * size + Math.floor(x)) * 4;
    pixels[index] = color[0];
    pixels[index + 1] = color[1];
    pixels[index + 2] = color[2];
    pixels[index + 3] = 255;
  };
  const circle = (cx, cy, radius, color) => {
    const r = radius * scale;
    for (let y = Math.floor(cy - r); y <= cy + r; y += 1) {
      for (let x = Math.floor(cx - r); x <= cx + r; x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r ** 2) setPixel(x, y, color);
      }
    }
  };
  const line = (x1, y1, x2, y2, width, color) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const steps = Math.ceil(Math.hypot(dx, dy) * scale);
    for (let step = 0; step <= steps; step += 1) {
      const progress = steps === 0 ? 0 : step / steps;
      circle(x1 + dx * progress, y1 + dy * progress, width / 2, color);
    }
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      setPixel(x, y, [0, 0, 0]);
    }
  }

  const orange = [249, 115, 22];
  line(45, 113, 45, 150, 10, orange);
  line(66, 93, 66, 150, 10, orange);
  line(87, 121, 87, 150, 10, orange);
  line(126, 42, 126, 116, 12, orange);
  line(126, 42, 159, 34, 12, orange);
  line(159, 34, 159, 105, 12, orange);
  circle(112, 125, 19, orange);
  circle(145, 114, 19, orange);

  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

await writeFile(new URL('icon-192.png', iconsDir), png(192));
await writeFile(new URL('icon-512.png', iconsDir), png(512));
await writeFile(new URL('apple-touch-icon.png', publicDir), png(180));
