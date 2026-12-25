import { findAlpha } from './cutter';
import { handheld } from './device';
import { borderColour, floodBackground, type Mask } from './geometry';

export type CutMode = 'none' | 'colour' | 'ai';
// Smaller on a phone, which has little memory: 2000 is still 420 dots per inch on a 12 cm standy. Figures in docs/experiments.md.
const PRINT_MAX = handheld ? 2000 : 3000, AI_MAX = handheld ? 768 : 1024, MASK_MAX = 800;

export function canvas(w: number, h: number, willReadFrequently = true) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return { c, x: c.getContext('2d', { willReadFrequently })! };
}
function scaled(src: HTMLCanvasElement | HTMLImageElement, sw: number, sh: number, max: number, grow = false) {
  const k = Math.min(max / Math.max(sw, sh), grow ? Infinity : 1);
  const r = canvas(sw * k, sh * k);
  r.x.imageSmoothingQuality = 'high';
  r.x.drawImage(src, 0, 0, r.c.width, r.c.height);
  return r;
}

export async function load(blob: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return scaled(img, img.naturalWidth || 1000, img.naturalHeight || 1000, PRINT_MAX).c;
  } finally { URL.revokeObjectURL(url); }
}

/** A fresh picture goes straight to the model, unless it comes with its background already gone. */
export function suggest(src: HTMLCanvasElement): CutMode {
  const { c, x } = scaled(src, src.width, src.height, 400);
  const px = x.getImageData(0, 0, c.width, c.height).data;
  let clear = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 128) clear++;
  return clear > px.length / 4 * .01 ? 'none' : 'ai';
}
/** What to try when the model fails or leaves nothing. */
export function secondChoice(src: HTMLCanvasElement): CutMode {
  const { c, x } = scaled(src, src.width, src.height, 400);
  return borderColour(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height).uniform > .8 ? 'colour' : 'none';
}

export function cutColour(src: HTMLCanvasElement, tolerance: number): HTMLCanvasElement {
  const { c, x } = canvas(src.width, src.height);
  x.drawImage(src, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height);
  floodBackground(d.data, c.width, c.height, borderColour(d.data, c.width, c.height).colour, tolerance);
  x.putImageData(d, 0, 0);
  return c;
}

export async function cutAi(src: HTMLCanvasElement, progress: (p: number) => void): Promise<HTMLCanvasElement> {
  const small = scaled(src, src.width, src.height, AI_MAX, true);
  const px = small.x.getImageData(0, 0, small.c.width, small.c.height);
  const m = await findAlpha(px.data, px.width, px.height, progress);
  document.documentElement.dataset.cutter = m.device;
  const a = canvas(m.w, m.h), img = a.x.createImageData(m.w, m.h);
  for (let i = 0; i < m.alpha.length; i++) img.data[i * 4 + 3] = m.alpha[i];
  a.x.putImageData(img, 0, 0);
  const out = canvas(src.width, src.height);
  out.x.drawImage(src, 0, 0);
  out.x.globalCompositeOperation = 'destination-in';
  out.x.imageSmoothingQuality = 'high';
  out.x.drawImage(a.c, 0, 0, src.width, src.height);
  return out.c;
}

export function maskOf(art: HTMLCanvasElement): Mask {
  const { c, x } = scaled(art, art.width, art.height, MASK_MAX, true);
  const px = x.getImageData(0, 0, c.width, c.height).data;
  const data = new Uint8Array(c.width * c.height);
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3] > 100 ? 1 : 0;
  return { data, w: c.width, h: c.height };
}

export interface Box { x: number; y: number; w: number; h: number; clear: boolean }
/** Where the picture has anything on it, and whether some of it is see-through. */
export function contentBox(src: HTMLCanvasElement): Box {
  const { c, x } = scaled(src, src.width, src.height, 400), k = src.width / c.width;
  const px = x.getImageData(0, 0, c.width, c.height).data;
  let l = c.width, t = c.height, r = 0, b = 0, holes = 0;
  for (let i = 0; i < px.length / 4; i++) {
    if (px[i * 4 + 3] < 40) { holes++; continue; }
    const u = i % c.width, v = Math.floor(i / c.width);
    l = Math.min(l, u); r = Math.max(r, u + 1); t = Math.min(t, v); b = Math.max(b, v + 1);
  }
  const clear = r > l && holes > px.length / 4 * .01;
  return clear ? { x: l * k, y: t * k, w: (r - l) * k, h: (b - t) * k, clear } : { x: 0, y: 0, w: src.width, h: src.height, clear: false };
}

export const COVER = 1200;
/**
 * Square cover picture. A photo fills it edge to edge and never leaves a gap; a cut-out sits on a coloured card.
 * `zoom` starts at 1; `x` and `y` run from -1 to 1 and move the picture right and up.
 */
export function coverOf(src: HTMLCanvasElement, box: Box, zoom: number, x: number, y: number, [card, spot]: string[]) {
  const out = canvas(COVER, COVER, false), g = out.x;   // drawn on the graphics card, which keeps zooming smooth
  const scale = zoom * (box.clear ? COVER * .84 / Math.max(box.w, box.h) : COVER / Math.min(box.w, box.h));
  const room = (size: number) => box.clear ? COVER / 2 : (size * scale - COVER) / 2;
  g.fillStyle = card; g.fillRect(0, 0, COVER, COVER);
  if (box.clear) { g.fillStyle = spot; g.beginPath(); g.arc(COVER / 2, COVER / 2, COVER * .4, 0, 7); g.fill(); }
  g.imageSmoothingQuality = 'high';
  const cx = COVER / 2 + x * room(box.w), cy = COVER / 2 - y * room(box.h);
  g.drawImage(src, cx - (box.x + box.w / 2) * scale, cy - (box.y + box.h / 2) * scale, src.width * scale, src.height * scale);
  return { cover: out.c, scale };
}

/** Big enough to go on working from, and big enough for the shelf. */
export const ART_MAX = 1600, SMALL_MAX = 512;
/** A picture as a file. One that hides everything behind it takes a tenth of the space as JPEG. */
export async function pictureOf(src: HTMLCanvasElement, max: number) {
  const { c, x } = scaled(src, src.width, src.height, max), px = x.getImageData(0, 0, c.width, c.height).data;
  let i = 3;
  while (i < px.length && px[i] > 250) i += 4;
  const blob = await new Promise<Blob | null>(ok => c.toBlob(ok, i < px.length ? 'image/png' : 'image/jpeg', .92));
  if (!blob) throw new Error('no picture');
  return { type: blob.type, data: await blob.arrayBuffer() };
}

/** Same silhouette in solid black: the area that gets white ink under the print. */
export function silhouette(art: HTMLCanvasElement): HTMLCanvasElement {
  const { c, x } = canvas(art.width, art.height);
  x.drawImage(art, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillRect(0, 0, c.width, c.height);
  return c;
}
