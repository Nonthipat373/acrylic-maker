import type { Base, Pt, Standy } from './geometry';

const n = (v: number) => +v.toFixed(3);
export const pathOf = (p: Pt[], dx: number, dy: number) =>
  'M' + p.map(([x, y]) => `${n(x + dx)} ${n(dy - y)}`).join('L') + 'Z';

export function basePath(b: Base, cx: number, cy: number): string {
  const x = n(cx - b.w / 2), y = n(cy - b.d / 2), r = n(b.r);
  if (b.shape === 'circle') return `M${x} ${n(cy)}a${r} ${r} 0 1 0 ${n(b.w)} 0a${r} ${r} 0 1 0 ${n(-b.w)} 0Z`;
  const h = n(b.w - 2 * b.r), v = n(b.d - 2 * b.r);
  return `M${n(x + r)} ${y}h${h}a${r} ${r} 0 0 1 ${r} ${r}v${v}a${r} ${r} 0 0 1 ${-r} ${r}h${-h}a${r} ${r} 0 0 1 ${-r} ${-r}v${-v}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}
export const slotPath = (b: Base, cx: number, cy: number) =>
  `M${n(cx - b.slotW / 2)} ${n(cy - b.slotD / 2)}h${n(b.slotW)}v${n(b.slotD)}h${n(-b.slotW)}Z`;

export function layout(s: Standy, b: Base, thickness: number) {
  const gap = 8, edge = 8;
  const left = Math.min(...s.outline.map(p => p[0]));
  const bodyH = s.height + thickness;
  const w = edge * 2 + s.width + gap + b.w, h = edge * 2 + Math.max(bodyH, b.d);
  return { w, h, ox: edge - left, oy: h - edge - thickness, bx: edge + s.width + gap + b.w / 2, by: h - edge - b.d / 2 };
}

/** Print-shop file: real millimetres, separate named layers for print, white ink and cut. */
export function cutSheet(s: Standy, b: Base, thickness: number, art: string, white: string): string {
  const L = layout(s, b, thickness);
  const img = (href: string) => `<image x="${n(s.art.x + L.ox)}" y="${n(L.oy - s.art.y)}" width="${n(s.art.w)}" height="${n(s.art.h)}" preserveAspectRatio="none" href="${href}"/>`;
  const body = pathOf(s.outline, L.ox, L.oy);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(L.w)}mm" height="${n(L.h)}mm" viewBox="0 0 ${n(L.w)} ${n(L.h)}">
<defs><clipPath id="body"><path d="${body}"/></clipPath></defs>
<g id="White" style="display:none" clip-path="url(#body)">${img(white)}</g>
<g id="Print" clip-path="url(#body)">${img(art)}</g>
<g id="CutContour" fill="none" stroke="#ff00ff" stroke-width="0.1"><path d="${body}"/><path d="${basePath(b, L.bx, L.by)}"/><path d="${slotPath(b, L.bx, L.by)}"/></g>
</svg>`;
}
