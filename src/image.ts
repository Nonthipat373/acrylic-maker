import { findAlpha } from './cutter';
import { borderColour, floodBackground, type Mask } from './geometry';

export type CutMode = 'none' | 'colour' | 'ai';
const PRINT_MAX = 3000, MASK_MAX = 800, AI_MAX = 1024;

export function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return { c, x: c.getContext('2d', { willReadFrequently: true })! };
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

/** Picks the background mode that most likely suits a fresh image. */
export function suggest(src: HTMLCanvasElement): CutMode {
  const { c, x } = scaled(src, src.width, src.height, 400);
  const px = x.getImageData(0, 0, c.width, c.height).data;
  let clear = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 128) clear++;
  if (clear > px.length / 4 * .01) return 'none';
  return borderColour(px, c.width, c.height).uniform > .8 ? 'colour' : 'ai';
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

/** Same silhouette in solid black: the area that gets white ink under the print. */
export function silhouette(art: HTMLCanvasElement): HTMLCanvasElement {
  const { c, x } = canvas(art.width, art.height);
  x.drawImage(art, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillRect(0, 0, c.width, c.height);
  return c;
}
