import { caseSize } from './cdcase';
import { grow, type Base, type Charm, type Piece, type Pt, type Standy } from './geometry';

const n = (v: number) => +v.toFixed(3);
export const pathOf = (p: Pt[], dx: number, dy: number) =>
  'M' + p.map(([x, y]) => `${n(x + dx)} ${n(dy - y)}`).join('L') + 'Z';

/** Drawn the other way round (`turn` 1) it is a hole in the circle it sits in. */
const circle = (cx: number, cy: number, r: number, turn = 0) => `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 ${turn} ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 ${turn} ${n(-2 * r)} 0Z`;
function basePath(b: Base, cx: number, cy: number): string {
  if (b.shape === 'circle') return circle(cx, cy, b.r);
  const x = n(cx - b.w / 2), y = n(cy - b.d / 2), r = n(b.r), h = n(b.w - 2 * b.r), v = n(b.d - 2 * b.r);
  return `M${n(x + r)} ${y}h${h}a${r} ${r} 0 0 1 ${r} ${r}v${v}a${r} ${r} 0 0 1 ${-r} ${r}h${-h}a${r} ${r} 0 0 1 ${-r} ${-r}v${-v}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}
const slotPath = (b: Base, cx: number, cy: number) =>
  `M${n(cx - b.slotW / 2)} ${n(cy - b.slotD / 2)}h${n(b.slotW)}v${n(b.slotD)}h${n(-b.slotW)}Z`;

/** Everything on one sheet: the printed pieces, what else is cut, and what to call it on screen. */
export interface Sheet { w: number; h: number; prints: Print[]; cuts: string[]; labels: { x: number; text: string }[]; stitches?: string[] }
/** A printed piece: its outline and where the whole picture lands. */
interface Print { path: string; x: number; y: number; w: number; h: number }
const GAP = 8, EDGE = 8;
const printed = ({ outline, art: a }: Piece, ox: number, oy: number): Print => ({ path: pathOf(outline, ox, oy), x: a.x + ox, y: oy - a.y, w: a.w, h: a.h });

export function standySheet(s: Standy, b: Base, thickness: number): Sheet {
  const left = Math.min(...s.outline.map(p => p[0])), tall = s.height + thickness;
  const h = EDGE * 2 + Math.max(tall, b.d), bx = EDGE + s.width + GAP + b.w / 2, by = h - EDGE - b.d / 2;
  return {
    w: EDGE * 2 + s.width + GAP + b.w, h, prints: [printed(s, EDGE - left, h - EDGE - thickness)],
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
    w: EDGE * 2 + c.width, h: EDGE * 2 + c.height, prints: [printed(c, ox, oy)],
    cuts: [circle(ox, oy, c.hole)],
    labels: [{ x: EDGE + c.width / 2, text: `${c.width.toFixed(1)} × ${c.height.toFixed(1)} มม.` }],
  };
}

/** Paper cover and disc label for a ready-made mini CD case. */
export function caseSheet(width: number): Sheet {
  const { cover: c, disc, label } = caseSize(width), r = disc * label[1], cx = EDGE + c + GAP + r, cy = EDGE + c / 2;
  return {
    w: EDGE * 2 + c + GAP + 2 * r, h: EDGE * 2 + c,
    prints: [
      { path: `M${EDGE} ${EDGE}h${n(c)}v${n(c)}h${n(-c)}Z`, x: EDGE, y: EDGE, w: c, h: c },
      { path: circle(cx, cy, r) + circle(cx, cy, disc * label[0], 1), x: cx - disc, y: cy - disc, w: 2 * disc, h: 2 * disc },
    ],
    cuts: [],
    labels: [{ x: EDGE + c / 2, text: `ปก ${c.toFixed(1)} × ${c.toFixed(1)} มม.` }, { x: cx, text: `แผ่น ${(2 * r).toFixed(1)} มม.` }],
  };
}

/** Fabric left outside the seam, in mm. */
export const SEAM = 7;
/** Two pieces of fabric, bigger than the finished doll by `stretch` because they have to reach around the filling. */
export function plushSheet(s: Piece, stretch: number): Sheet {
  const line = s.outline.map(([x, y]): Pt => [x * stretch, y * stretch]), cut = grow(line, SEAM), back = (p: Pt[]) => p.map(([x, y]): Pt => [-x, y]);
  const xs = cut.map(p => p[0]), ys = cut.map(p => p[1]), left = Math.min(...xs), right = Math.max(...xs), top = Math.max(...ys);
  const w = right - left, h = top - Math.min(...ys), oy = EDGE + top, ox = EDGE - left, bx = EDGE + w + GAP + right, a = s.art;
  return {
    w: EDGE * 2 + 2 * w + GAP, h: EDGE * 2 + h,
    prints: [{ path: pathOf(cut, ox, oy), x: a.x * stretch + ox, y: oy - a.y * stretch, w: a.w * stretch, h: a.h * stretch }],
    cuts: [pathOf(back(cut), bx, oy)],
    stitches: [pathOf(line, ox, oy), pathOf(back(line), bx, oy)],
    labels: [{ x: EDGE + w / 2, text: `ด้านหน้า ${w.toFixed(0)} × ${h.toFixed(0)} มม.` }, { x: EDGE + w + GAP + w / 2, text: 'ด้านหลัง' }],
  };
}

/** Print-shop file: real millimetres, separate named layers for print, white ink and cut. Paper needs no white ink. */
export function cutSheet({ w, h, prints, cuts, stitches }: Sheet, art: string, white?: string): string {
  const id = (i: number) => `body${i || ''}`;
  const layer = (name: string, href: string, rest = '') => prints.map((p, i) =>
    `<g id="${name}${i || ''}"${rest} clip-path="url(#${id(i)})"><image x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}" preserveAspectRatio="none" href="${href}"/></g>\n`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="0 0 ${n(w)} ${n(h)}">
<defs>${prints.map((p, i) => `<clipPath id="${id(i)}"><path d="${p.path}"/></clipPath>`).join('')}</defs>
${white ? layer('White', white, ' style="display:none"') : ''}${layer('Print', art)}<g id="CutContour" fill="none" stroke="#ff00ff" stroke-width="0.1">${[...prints.map(p => p.path), ...cuts].map(d => `<path d="${d}"/>`).join('')}</g>
${stitches ? `<g id="Stitch" fill="none" stroke="#0066ff" stroke-width="0.3" stroke-dasharray="3 2">${stitches.map(d => `<path d="${d}"/>`).join('')}</g>\n` : ''}</svg>`;
}
