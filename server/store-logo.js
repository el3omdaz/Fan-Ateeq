import fs from 'node:fs';
import path from 'node:path';
import { runFfmpeg } from './director-core.js';
import { probe } from './montage.js';
import { DATA_DIR } from './store.js';
import { uploadDataUrl } from './upload.js';

const maxSide = 800;
const colors = [
  ['transparent', 'شفاف بالألوان الأصلية', null],
  ['light', 'أحادي فاتح', [247, 232, 199]],
  ['dark', 'أحادي داكن', [26, 34, 31]],
];

function removeWhiteMatte(pixels, width, height) {
  const light = (index) => {
    const at = index * 4;
    const [r, g, b] = [pixels[at], pixels[at + 1], pixels[at + 2]];
    return Math.min(r, g, b) >= 224 && Math.max(r, g, b) - Math.min(r, g, b) <= 22;
  };
  const edges = [];
  for (let x = 0; x < width; x++) edges.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) edges.push(y * width, y * width + width - 1);
  const paleEdges = edges.filter((index) => pixels[index * 4 + 3] > 240 && light(index));
  if (paleEdges.length < edges.length * .65) return;

  const queue = new Uint32Array(width * height);
  const seen = new Uint8Array(queue.length);
  let head = 0;
  let tail = 0;
  const visit = (index) => {
    if (seen[index] || !light(index)) return;
    seen[index] = 1;
    queue[tail++] = index;
  };
  for (const index of paleEdges) visit(index);
  while (head < tail) {
    const next = queue[head++];
    const column = next % width;
    pixels[next * 4 + 3] = 0;
    if (column > 0) visit(next - 1);
    if (column < width - 1) visit(next + 1);
    if (next >= width) visit(next - width);
    if (next < queue.length - width) visit(next + width);
  }
}

function tightBounds(pixels, width, height) {
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] <= 12) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (left > right) return null;
  const padding = Math.max(1, Math.round(Math.max(right - left, bottom - top) * .035));
  const x = Math.max(0, left - padding);
  const y = Math.max(0, top - padding);
  return { x, y, w: Math.min(width - 1, right + padding) - x + 1, h: Math.min(height - 1, bottom + padding) - y + 1 };
}

export async function prepareStoreLogo(source, { monochrome = true } = {}) {
  const dimensions = probe(source);
  if (!dimensions.width || !dimensions.height) throw new Error('تعذّر قراءة أبعاد صورة الشعار');
  const scale = Math.min(1, maxSide / Math.max(dimensions.width, dimensions.height));
  const width = Math.max(1, Math.round(dimensions.width * scale));
  const height = Math.max(1, Math.round(dimensions.height * scale));
  const tempRoot = path.join(DATA_DIR, 'tmp');
  fs.mkdirSync(tempRoot, { recursive: true });
  const temp = fs.mkdtempSync(path.join(tempRoot, 'logo-'));
  const raw = path.join(temp, 'logo.rgba');
  const png = path.join(temp, 'logo.png');
  try {
    await runFfmpeg(['-noautorotate', '-i', source, '-vf', `scale=${width}:${height}`, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', raw]);
    const pixels = fs.readFileSync(raw);
    if (pixels.length !== width * height * 4) throw new Error('تعذّر قراءة صورة الشعار');
    removeWhiteMatte(pixels, width, height);
    const rect = tightBounds(pixels, width, height);
    if (!rect) return [];
    let transparent = false;
    for (let at = 3; at < pixels.length && !transparent; at += 4) transparent = pixels[at] < 240;
    if (!transparent) return [];
    const selections = [];
    for (const [id, label, rgb] of monochrome ? colors : colors.slice(0, 1)) {
      const copy = Buffer.from(pixels);
      if (rgb) {
        for (let at = 0; at < copy.length; at += 4) {
          copy[at] = rgb[0];
          copy[at + 1] = rgb[1];
          copy[at + 2] = rgb[2];
        }
      }
      fs.writeFileSync(raw, copy);
      await runFfmpeg([
        '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${width}x${height}`, '-i', raw,
        '-vf', `crop=${rect.w}:${rect.h}:${rect.x}:${rect.y}:exact=1`, '-frames:v', '1', png,
      ]);
      selections.push({ id, label, bytes: fs.readFileSync(png) });
    }
    return selections;
  } finally {
    fs.rmSync(raw, { force: true });
    fs.rmSync(png, { force: true });
    fs.rmdirSync(temp);
  }
}

export async function preparedLogoRefs(source) {
  const selections = await prepareStoreLogo(source);
  return Promise.all(selections.map(async ({ id, label, bytes }) => {
    const { local } = await uploadDataUrl(`data:image/png;base64,${bytes.toString('base64')}`, `logo-${id}.png`, true);
    return { id, label, src: local };
  }));
}
