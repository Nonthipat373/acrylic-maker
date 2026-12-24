import type { Base, Charm, Piece, Pt, Standy } from './geometry';

const n = (v: number) => +v.toFixed(3);
export const pathOf = (p: Pt[], dx: number, dy: number) =>
  'M' + p.map(([x, y]) => `${n(x + dx)} ${n(dy - y)}`).join('L') + 'Z';

const circle = (cx: number, cy: number, r: number) => `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
function basePath(b: Base, cx: number, cy: number): string {
  if (b.shape === 'circle') return circle(cx, cy, b.r);
  const x = n(cx - b.w / 2), y = n(cy - b.d / 2), r = n(b.r), h = n(b.w - 2 * b.r), v = n(b.d - 2 * b.r);
  return `M${n(x + r)} ${y}h${h}a${r} ${r} 0 0 1 ${r} ${r}v${v}a${r} ${r} 0 0 1 ${-r} ${r}h${-h}a${r} ${r} 0 0 1 ${-r} ${-r}v${-v}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}
const slotPath = (b: Base, cx: number, cy: number) =>
  `M${n(cx - b.slotW / 2)} ${n(cy - b.slotD / 2)}h${n(b.slotW)}v${n(b.slotD)}h${n(-b.slotW)}Z`;

/** Everything on one sheet: where the printed piece goes, what else is cut, and what to call it on screen. */
export interface Sheet { w: number; h: number; ox: number; oy: number; piece: Piece; cuts: string[]; labels: { x: number; text: string }[] }
const GAP = 8, EDGE = 8;

export function standySheet(s: Standy, b: Base, thickness: number): Sheet {
  const left = Math.min(...s.outline.map(p => p[0])), tall = s.height + thickness;
  const h = EDGE * 2 + Math.max(tall, b.d), bx = EDGE + s.width + GAP + b.w / 2, by = h - EDGE - b.d / 2;
  return {
    w: EDGE * 2 + s.width + GAP + b.w, h, ox: EDGE - left, oy: h - EDGE - thickness, piece: s,
    cuts: [basePath(b, bx, by), slotPath(b, bx, by)],
    labels: [
      { x: EDGE + s.width / 2, text: `${s.width.toFixed(1)} × ${tall.toFixed(1)} มม.` },
      { x: bx, text: b.shape === 'circle' ? `ฐาน ${b.w.toFixed(1)} มม.` : `ฐาน ${b.w.toFixed(1)} × ${b.d.toFixed(1)} มม.` },
    ],
  };
}

export function charmSheet(c: Charm): Sheet {
  const ox = EDGE - Math.min(...c.outline.map(p => p[0])), oy = EDGE + Math.max(...c.outline.map(p => p[1]));
  return {
    w: EDGE * 2 + c.width, h: EDGE * 2 + c.height, ox, oy, piece: c,
    cuts: [circle(ox, oy, c.hole)],
    labels: [{ x: EDGE + c.width / 2, text: `${c.width.toFixed(1)} × ${c.height.toFixed(1)} มม.` }],
  };
}

/** Print-shop file: real millimetres, separate named layers for print, white ink and cut. */
export function cutSheet({ w, h, ox, oy, piece, cuts }: Sheet, art: string, white: string): string {
  const { art: a } = piece;
  const img = (href: string) => `<image x="${n(a.x + ox)}" y="${n(oy - a.y)}" width="${n(a.w)}" height="${n(a.h)}" preserveAspectRatio="none" href="${href}"/>`;
  const body = pathOf(piece.outline, ox, oy);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="0 0 ${n(w)} ${n(h)}">
<defs><clipPath id="body"><path d="${body}"/></clipPath></defs>
<g id="White" style="display:none" clip-path="url(#body)">${img(white)}</g>
<g id="Print" clip-path="url(#body)">${img(art)}</g>
<g id="CutContour" fill="none" stroke="#ff00ff" stroke-width="0.1">${[body, ...cuts].map(d => `<path d="${d}"/>`).join('')}</g>
</svg>`;
}
