import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTPUT_DIR = join(SCRIPT_DIR, '..', 'app', 'public', 'assets');
const COLORS = {
  background: [17, 18, 20, 255],
  border: [41, 43, 48, 255],
  primary: [232, 233, 235, 255],
  blue: [130, 177, 230, 255],
  violet: [179, 162, 224, 255],
  transparent: [0, 0, 0, 0],
};

function svg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <title>zero-mail — boîte vide</title>
  <rect x="2" y="2" width="60" height="60" rx="14" fill="#111214" stroke="#292B30"/>
  <path d="M14 27 32 11 50 27" fill="none" stroke="#B3A2E0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M12 27h40v25H12z" fill="#111214" stroke="#E8E9EB" stroke-width="3" stroke-linejoin="round"/>
  <path d="m13 29 19 14 19-14" fill="none" stroke="#82B1E6" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M49 3 50.5 7.5 55 9 50.5 10.5 49 15 47.5 10.5 43 9 47.5 7.5Z" fill="#E8E9EB"/>
</svg>
`;
}

function insideRoundedRect(x, y, left, top, right, bottom, radius) {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2 || (x >= left + radius && x <= right - radius) || (y >= top + radius && y <= bottom - radius);
}

function segmentDistance(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function stroke(x, y, points, width) {
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1];
    const current = points[index];
    if (segmentDistance(x, y, previous[0], previous[1], current[0], current[1]) <= width / 2) return true;
  }
  return false;
}

function insidePolygon(x, y, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const currentPoint = points[index];
    const previousPoint = points[previous];
    if ((currentPoint[1] > y) !== (previousPoint[1] > y)
      && x < (previousPoint[0] - currentPoint[0]) * (y - currentPoint[1]) / (previousPoint[1] - currentPoint[1]) + currentPoint[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function pixel(x, y) {
  const outer = insideRoundedRect(x, y, 2, 2, 62, 62, 14);
  if (!outer) return COLORS.transparent;
  const inner = insideRoundedRect(x, y, 3, 3, 61, 61, 13);
  let color = inner ? COLORS.background : COLORS.border;
  if (stroke(x, y, [[14, 27], [32, 11], [50, 27]], 3)) color = COLORS.violet;
  if (x >= 12 && x <= 52 && y >= 27 && y <= 52) color = COLORS.background;
  if (stroke(x, y, [[12, 27], [52, 27], [52, 52], [12, 52], [12, 27]], 3)) color = COLORS.primary;
  if (stroke(x, y, [[13, 29], [32, 43], [51, 29]], 3)) color = COLORS.blue;
  if (insidePolygon(x, y, [[49, 3], [50.5, 7.5], [55, 9], [50.5, 10.5], [49, 15], [47.5, 10.5], [43, 9], [47.5, 7.5]])) color = COLORS.primary;
  return color;
}

export function renderLogo(size) {
  const scale = 4;
  const high = size * scale;
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sums = [0, 0, 0, 0];
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const color = pixel((x * scale + sx + 0.5) * 64 / high, (y * scale + sy + 0.5) * 64 / high);
          for (let channel = 0; channel < 4; channel++) sums[channel] += color[channel];
        }
      }
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 4; channel++) data[offset + channel] = Math.round(sums[channel] / (scale * scale));
    }
  }
  return data;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  name.copy(result, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
  return result;
}

export function encodePng(size) {
  const pixels = renderLogo(size);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const scanlines = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const offset = y * (size * 4 + 1);
    scanlines[offset] = 0;
    pixels.copy(scanlines, offset + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function encodeIco(sizes = [16, 32, 48, 64, 128, 256]) {
  const images = sizes.map(size => encodePng(size));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const directory = Buffer.alloc(16 * sizes.length);
  let offset = header.length + directory.length;
  for (let index = 0; index < sizes.length; index++) {
    const entry = index * 16;
    const size = sizes[index];
    directory[entry] = size === 256 ? 0 : size;
    directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(images[index].length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += images[index].length;
  }
  return Buffer.concat([header, directory, ...images]);
}

export function generateAssets(outputDir = DEFAULT_OUTPUT_DIR) {
  const output = resolve(outputDir);
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'zero-mail.svg'), svg());
  writeFileSync(join(output, 'zero-mail.png'), encodePng(256));
  writeFileSync(join(output, 'zero-mail-32.png'), encodePng(32));
  writeFileSync(join(output, 'zero-mail.ico'), encodeIco());
  return output;
}

const invokedAsScript = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsScript) {
  const output = generateAssets(process.argv[2] ? resolve(process.argv[2]) : DEFAULT_OUTPUT_DIR);
  console.log(`Assets zero-mail générés dans ${output}`);
}
