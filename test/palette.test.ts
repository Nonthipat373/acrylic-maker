import { expect, it } from 'vitest';
import { hex, papers, toOklch } from '../src/palette';

const fill = (...c: number[][]) => Uint8ClampedArray.from(Array.from({ length: 300 }, (_, i) => c[i % c.length]).flat());
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => { const [r, g, b] = rgb(h).map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

it('round-trips sRGB through OKLCH', () => {
  for (const c of [[255, 200, 40], [43, 108, 176], [232, 72, 63]]) rgb(hex(...toOklch(c[0], c[1], c[2]))).forEach((v, i) => expect(Math.abs(v - c[i])).toBeLessThan(9));
});
it('first paper contrasts in hue with the artwork', () => {
  const [, , h] = toOklch(...rgb(papers(fill([255, 200, 40, 255]))[0].paper) as [number, number, number]);
  expect(h).toBeGreaterThan(230); expect(h).toBeLessThan(310);
});
it('text stays readable on every paper, for any picture', () => {
  const pictures = [fill([0, 0, 0, 255], [255, 255, 255, 255]), fill([0, 0, 0, 0]), ...Array.from({ length: 24 }, (_, i) => fill([...rgb(hex(.65, .15, i * 15)), 255]))];
  for (const p of pictures) for (const c of papers(p)) {
    expect(contrast(c.dark ? '#ffffff' : c.ink, c.paper)).toBeGreaterThan(4.5);
    expect(contrast('#ffffff', c.ink)).toBeGreaterThan(7);
  }
});
