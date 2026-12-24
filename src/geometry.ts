/** Pure geometry: alpha mask in, cuttable acrylic outline (millimetres) out. No DOM. */
export type Pt = [number, number];

export interface Mask { data: Uint8Array; w: number; h: number }

export interface StandyOptions {
  height: number;       // finished height in mm, without the tab
  margin: number;       // clear border around the artwork in mm
  thickness: number;    // sheet thickness in mm, also the tab depth
  tabWidth: number;     // wanted tab width in mm
  tabShift: number;     // -1..1, moves the tab away from the centre of mass
}
export interface CharmOptions {
  size: number;         // longest side in mm, without the ear
  margin: number;
  holeShift: number;    // -1..1, moves the hole away from the centre of mass
}

export interface PlushOptions {
  height: number;       // finished height in mm
  margin: number;       // plain fabric left around the artwork in mm
}

/** One cut sheet of acrylic. Millimetres, y up. */
export interface Piece {
  outline: Pt[];
  art: { x: number; y: number; w: number; h: number }; // rect of the whole source image, y = top edge
  width: number;
  height: number;
  centroid: Pt;         // centre of mass
  bridged: boolean;     // separate pieces had to be joined with clear acrylic, or plain fabric
  hole?: number;        // radius of a hole at the origin
}
/** y=0 is the top face of the base, x=0 the tab centre. The outline includes the tab, the height does not. */
export interface Standy extends Piece { tabWidth: number }
/** The origin is the centre of the hole. */
export interface Charm extends Piece { hole: number }

/** 3.5 mm takes any common jump ring; 2.5 mm of acrylic around it does not snap. */
export const HOLE = 1.75, EAR = 4.25;

/** Everything within `r` of a set pixel. Exact, and linear: columns first, then rows as overlapping spans. */
export function dilate(on: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const r2 = r * r, far = Math.floor(r) + 1;
  // How far a set pixel reaches sideways, seen from `g` rows away.
  const reach = new Int32Array(far + 1).fill(-1);
  for (let g = 0; g < far; g++) {
    let s = Math.floor(Math.sqrt(r2 - g * g));
    while ((s + 1) ** 2 + g * g <= r2) s++;
    while (s * s + g * g > r2) s--;
    reach[g] = s;
  }
  const gap = new Uint16Array(w * h);           // rows to the nearest set pixel in the same column
  for (let x = 0; x < w; x++) gap[x] = on[x] ? 0 : far;
  for (let i = w; i < gap.length; i++) { const g = gap[i - w]; gap[i] = on[i] ? 0 : g < far ? g + 1 : far; }
  for (let i = gap.length - w - 1; i >= 0; i--) { const g = gap[i + w] + 1; if (g < gap[i]) gap[i] = g; }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0, to = -1; x < w; x++) {
      const e = x + reach[gap[row + x]];
      if (e >= x && e > to) to = e;
      if (x <= to) out[row + x] = 1;
    }
    for (let x = w - 1, to = w; x >= 0; x--) {
      const e = x - reach[gap[row + x]];
      if (e <= x && e < to) to = e;
      if (x >= to) out[row + x] = 1;
    }
  }
  return out;
}

/** 4-connected component sizes and labels (labels start at 1). */
export function components(on: Uint8Array, w: number, h: number) {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const stack: number[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || labels[i]) continue;
    const id = sizes.length;
    let size = 0;
    labels[i] = id; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % w;
      const visit = (q: number) => { if (on[q] && !labels[q]) { labels[q] = id; stack.push(q); } };
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (p >= w) visit(p - w);
      if (p < w * (h - 1)) visit(p + w);
    }
    sizes.push(size);
  }
  return { labels, sizes };
}

/** Whether everything set hangs together (4-connected). Joins the runs of each row to those above. */
export function inOnePiece(on: Uint8Array, w: number, h: number): boolean {
  const root: number[] = [];
  const find = (a: number) => { while (root[a] !== a) a = root[a] = root[root[a]]; return a; };
  let above: number[] = [], pieces = 0;         // [from, to, id] of every run in the row above
  for (let y = 0; y < h; y++) {
    const row = on.subarray(y * w, y * w + w), runs: number[] = [];
    for (let a = row.indexOf(1), k = 0; a >= 0;) {
      let b = row.indexOf(0, a);
      if (b < 0) b = w;
      const id = root.length;
      root.push(id); pieces++;
      while (k < above.length && above[k + 1] <= a) k += 3;
      for (let m = k; m < above.length && above[m] < b; m += 3) {
        const p = find(above[m + 2]), q = find(id);
        if (p !== q) { root[q] = p; pieces--; }
      }
      runs.push(a, b, id);
      a = b < w ? row.indexOf(1, b) : -1;
    }
    above = runs;
  }
  return pieces <= 1;
}

const flip = (on: Uint8Array) => { for (let i = 0; i < on.length; i++) on[i] ^= 1; return on; };
/** Grow by `grow` px, then shrink back by `shrink` px. Joins gaps and rounds inner corners. */
const closeMask = (on: Uint8Array, w: number, h: number, grow: number, shrink: number) =>
  flip(dilate(flip(dilate(on, w, h, grow)), w, h, shrink));

/** Two 5 px box blurs each way, in whole numbers from 0 to 625. The border must be empty. */
function soften(on: Uint8Array, w: number, h: number): Uint16Array {
  const a = new Uint16Array(w * h), b = new Uint16Array(w * h);
  const across = (src: Uint8Array | Uint16Array, to: Uint16Array) => {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 2, sum = src[row] + src[row + 1] + src[row + 2] + src[row + 3]; x < w - 2; x++) {
        sum += src[row + x + 2];
        to[row + x] = sum;
        sum -= src[row + x - 2];
      }
    }
  };
  const down = (src: Uint16Array, to: Uint16Array) => {
    to.fill(0, 0, 3 * w);
    for (let i = 2 * w; i < (h - 2) * w; i++) to[i] = to[i - w] + src[i + 2 * w] - (i >= 3 * w ? src[i - 3 * w] : 0);
  };
  across(on, a); across(a, b); down(b, a); down(a, b);
  return b;
}
const HALF = 312.5;

export function area(p: Pt[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return s / 2;
}

function centroidOf(p: Pt[]): Pt {
  let x = 0, y = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const c = p[j][0] * p[i][1] - p[i][0] * p[j][1];
    x += (p[j][0] + p[i][0]) * c; y += (p[j][1] + p[i][1]) * c;
  }
  const a = area(p) * 6;
  return [x / a, y / a];
}

/** Marching squares at half height; returns the loop enclosing the largest area. */
function largestContour(f: Uint16Array, w: number, h: number): Pt[] {
  // Every cell edge has an id: horizontal edges are even, vertical edges odd.
  const next = new Map<number, number>();
  const H = (x: number, y: number) => (y * w + x) * 2;
  const V = (x: number, y: number) => (y * w + x) * 2 + 1;
  for (let y = 0; y < h - 1; y++) for (let x = 0, i = y * w, c = 0; x < w - 1; x++, i++) {
    // The right side of one cell is the left side of the next.
    c = (x ? (c & 2) >> 1 | (c & 4) << 1 : 0) | (f[i + 1] > HALF ? 2 : 0) | (f[i + w + 1] > HALF ? 4 : 0);
    if (c === 0 || c === 15) continue;
    const T = H(x, y), B = H(x, y + 1), L = V(x, y), R = V(x + 1, y);
    // Directed so the inside is always on the same hand.
    switch (c) {
      case 1: next.set(L, T); break;
      case 2: next.set(T, R); break;
      case 3: next.set(L, R); break;
      case 4: next.set(R, B); break;
      case 5: next.set(L, T); next.set(R, B); break;
      case 6: next.set(T, B); break;
      case 7: next.set(L, B); break;
      case 8: next.set(B, L); break;
      case 9: next.set(B, T); break;
      case 10: next.set(T, R); next.set(B, L); break;
      case 11: next.set(B, R); break;
      case 12: next.set(R, L); break;
      case 13: next.set(R, T); break;
      case 14: next.set(T, L); break;
    }
  }
  const point = (id: number): Pt => {
    const i = id >> 1, x = i % w, y = (i - x) / w, j = id & 1 ? i + w : i + 1;
    const t = (HALF - f[i]) / (f[j] - f[i]);
    return id & 1 ? [x, y + t] : [x + t, y];
  };
  let best: Pt[] = [], bestArea = 0;
  while (next.size) {
    const loop: Pt[] = [];
    let id: number | undefined = next.keys().next().value;
    while (id !== undefined && next.has(id)) {
      loop.push(point(id));
      const n: number = next.get(id)!;
      next.delete(id);
      id = n;
    }
    const a = Math.abs(area(loop));
    if (a > bestArea) { best = loop; bestArea = a; }
  }
  return best;
}

/** Ramer-Douglas-Peucker on an open polyline. */
export function simplify(p: Pt[], eps: number): Pt[] {
  if (p.length < 3) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: Pt[] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = p[a], dx = p[b][0] - ax, dy = p[b][1] - ay, len = Math.hypot(dx, dy);
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = len < 1e-9 ? Math.hypot(p[i][0] - ax, p[i][1] - ay)
        : Math.abs(dy * (p[i][0] - ax) - dx * (p[i][1] - ay)) / len;
      if (d > far) { far = d; at = i; }
    }
    if (far > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

interface Art { data: Uint8Array; w: number; x0: number; y0: number; bw: number; bh: number; pixel: number }
/** Artwork without dust, in pixels `pixel` times as big as the mask's. Kept, because every slider step needs it again. */
const cleaned = new WeakMap<Mask, (Art | null)[]>();
function clean(src: Mask, pixel: number): Art | null {
  let kept = cleaned.get(src);
  if (!kept) cleaned.set(src, kept = []);
  if (kept[pixel] !== undefined) return kept[pixel];
  let data = src.data, w = src.w, h = src.h;
  if (pixel === 1) {
    // Drop dust so one stray pixel cannot stretch the outline.
    const { labels, sizes } = components(data, w, h), floor = Math.max(...sizes) * .001;
    data = data.map((_, i) => labels[i] && sizes[labels[i]] >= floor ? 1 : 0);
  } else {
    const fine = clean(src, 1);
    if (!fine) return kept[pixel] = null;
    w = Math.ceil(src.w / pixel); h = Math.ceil(src.h / pixel);
    data = new Uint8Array(w * h);
    for (let y = 0, i = 0; y < src.h; y++) for (let x = 0; x < src.w; x++, i++) if (fine.data[i]) data[Math.floor(y / pixel) * w + Math.floor(x / pixel)] = 1;
  }
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = data.subarray(y * w, y * w + w), a = row.indexOf(1);
    if (a < 0) continue;
    x0 = Math.min(x0, a); x1 = Math.max(x1, row.lastIndexOf(1));
    y0 = Math.min(y0, y); y1 = y;
  }
  return kept[pixel] = x1 < 0 ? null : { data, w, x0, y0, bw: x1 - x0 + 1, bh: y1 - y0 + 1, pixel };
}

/** Artwork mask to one solid blob with its margin, on a padded pixel grid with `extra` mm of room on top. Inner corners are rounded to `round` mm. Pieces lying apart get joined, by strips at least `neck` margins wide. */
function solid(src: Mask, o: { size: number; margin: number }, longest: boolean, draft: number, { extra = 0, round = 2.5, neck = 0 } = {}) {
  const full = clean(src, 1);
  if (!full) return null;
  const inner = Math.max(1, o.size - 2 * o.margin), side = longest ? Math.max(full.bw, full.bh) : full.bh;
  // Pixels under 0.04 mm only cost time: a small piece with a wide margin would need millions. A draft makes do with pixels of `draft` mm.
  const { data, w: aw, x0, y0, bw, bh, pixel } = clean(src, Math.max(1, draft ? Math.ceil(draft / (inner / side)) : Math.floor(.04 / (inner / side))))!;
  const mm = inner / side * pixel;              // mm per grid pixel
  const margin = o.margin / mm;
  const limit = Math.hypot(bw, bh);

  let grid!: Uint8Array, on!: Uint8Array, w = 0, h = 0, pad = 0, top = 0, bridged = false;
  for (let r = round / mm; ; r *= 1.5) {
    pad = Math.ceil(margin + r) + 4;
    top = pad + Math.ceil(extra / mm);
    w = bw + 2 * pad; h = bh + pad + top;
    grid = new Uint8Array(w * h);
    for (let y = 0; y < bh; y++) grid.set(data.subarray((y + y0) * aw + x0, (y + y0) * aw + x0 + bw), (y + top) * w + pad);
    on = closeMask(grid, w, h, margin + r, r);
    if (r > limit || (inOnePiece(on, w, h) && (!neck || inOnePiece(closeMask(grid, w, h, margin + r, r + neck / 2 * margin), w, h)))) break;
    bridged = true;
  }

  let left = w, right = -1, bottom = 0, sx = 0, n = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (on[i]) {
    if (x < left) left = x; if (x > right) right = x;
    bottom = y; sx += x; n++;
  }
  /** Where something `size` px wide goes: at the centre of mass, or `shift` of the way to an edge. */
  const place = (size: number, shift: number) => {
    const lo = left + size / 2, hi = right + 1 - size / 2, com = sx / n + .5;
    if (lo > hi) return (left + right + 1) / 2;  // narrower than the thing itself
    return Math.min(hi, Math.max(lo, com + shift * Math.max(0, shift < 0 ? com - lo : hi - com)));
  };
  /** Rect of the source image when grid point (ox, oy) becomes the origin. */
  const art = (ox: number, oy: number) => ({ x: (pad - x0 - .5 - ox) * mm, y: (oy - (top - y0 - .5)) * mm, w: src.w / pixel * mm, h: src.h / pixel * mm });
  return { grid, on, w, h, mm, left, right, bottom, bridged, place, art, full, scale: inner / side };
}

const extent = (p: Pt[], axis: 0 | 1) => {
  const v = p.map(q => q[axis]);
  return Math.max(...v) - Math.min(...v);
};

/** Artwork with a round, drilled ear on top. */
export function buildCharm(src: Mask, o: CharmOptions, draft = false): Charm | null {
  const g = solid(src, o, true, draft ? .2 : 0, { extra: 12 });
  if (!g) return null;
  const { on, w, h, mm } = g;
  const cx = Math.round(g.place(2 * EAR / mm, o.holeShift) - .5);
  // Sit on the outline above the centre of mass, then climb until the drill is clear of the print.
  let cy = 0;
  while (cy < h && !on[cy * w + cx]) cy++;
  if (cy === h) return null;
  cy = Math.round(cy - .5 / mm);
  const drill = (HOLE + 1.5) / mm, d = Math.ceil(drill);
  const hitsArt = (cy: number) => {
    for (let y = Math.min(h - 1, cy + d); y >= Math.max(0, cy - d); y--) for (let x = Math.max(0, cx - d); x <= Math.min(w - 1, cx + d); x++)
      if (g.grid[y * w + x] && (x - cx) ** 2 + (y - cy) ** 2 < drill * drill) return true;
    return false;
  };
  while (cy > EAR / mm + 3 && hitsArt(cy)) cy--;
  const ear = EAR / mm;
  for (let y = Math.floor(cy - ear); y <= cy + ear; y++) for (let x = Math.floor(cx - ear); x <= cx + ear; x++)
    if ((x - cx) ** 2 + (y - cy) ** 2 <= ear * ear) on[y * w + x] = 1;
  const joined = closeMask(on, w, h, 2 / mm, 2 / mm);   // rounds the corners where the ear meets the body

  const px = largestContour(soften(joined, w, h), w, h);
  if (px.length < 8) return null;
  const ring: Pt[] = px.map(([x, y]) => [(x - cx) * mm, (cy - y) * mm]);
  if (area(ring) < 0) ring.reverse();
  const outline = simplify([...ring, ring[0]], .03).slice(0, -1);
  return { outline, hole: HOLE, art: g.art(cx, cy), width: extent(outline, 0), height: extent(outline, 1), centroid: centroidOf(outline), bridged: g.bridged };
}

/** Degrees a charm leans when it hangs from its hole. Positive turns it counter-clockwise. */
export const hangAngle = (c: Charm) => Math.atan2(-c.centroid[0], -c.centroid[1]) * 180 / Math.PI;

export function buildStandy(src: Mask, o: StandyOptions, draft = false): Standy | null {
  const g = solid(src, { size: o.height, margin: o.margin }, false, draft ? .2 : 0);
  if (!g) return null;
  const { on, w, h, mm, left, right, bottom, bridged } = g;

  // Footing: fill straight down from the body so the tab always leaves a flat edge.
  const span = right - left + 1;
  const tab = Math.min(o.tabWidth / mm, span * .8);
  const foot = tab + Math.min(6 / mm, span - tab);
  const cx = g.place(foot, o.tabShift);
  const a = Math.max(left, Math.round(cx - foot / 2)), b = Math.min(right, Math.round(cx + foot / 2) - 1);
  for (let x = a; x <= b; x++) for (let y = bottom; y >= 0 && !on[y * w + x]; y--) on[y * w + x] = 1;

  const px = largestContour(soften(on, w, h), w, h);
  if (px.length < 8) return null;

  let floorY = -Infinity;
  for (const p of px) floorY = Math.max(floorY, p[1]);
  const ox = cx - .5;                           // pixel centres sit on integers
  let ring: Pt[] = px.map(([x, y]) => [(x - ox) * mm, (floorY - y) * mm]);
  if (area(ring) < 0) ring.reverse();           // counter-clockwise: the bottom edge runs left to right

  // Splice the square-cornered tab into the flat bottom edge.
  const half = tab * mm / 2;
  const isFoot = (p: Pt) => Math.abs(p[0]) <= half && p[1] < .4;
  const start = ring.findIndex((p, i) => isFoot(ring[(i + ring.length - 1) % ring.length]) && !isFoot(p));
  if (start < 0) return null;
  ring = [...ring.slice(start), ...ring.slice(0, start)].filter(p => !isFoot(p));
  const body: Pt[] = simplify([[half, 0], ...ring, [-half, 0]], .03);
  const outline: Pt[] = [...body, [-half, -o.thickness], [half, -o.thickness]];

  return {
    outline, art: g.art(ox, floorY), tabWidth: half * 2,
    width: extent(body, 0), height: extent(body, 1),
    centroid: centroidOf(body), bridged,
  };
}

/** Outline of a stuffed doll: fabric cannot follow tight corners, so they are filled in generously. y=0 is the lowest point, x=0 the middle. */
export function buildPlush(src: Mask, o: PlushOptions, draft = false): Piece | null {
  const g = solid(src, { size: o.height, margin: o.margin }, false, draft ? Math.max(.2, o.height / 300) : 0, { round: o.height * .07, neck: 1.6 });
  if (!g) return null;
  const px = largestContour(soften(g.on, g.w, g.h), g.w, g.h);
  if (px.length < 8) return null;
  // The size is known beforehand: the artwork and its border. Fitted to that, the doll does not twitch by a pixel at every step of a slider.
  const { full: { x0, y0, bw, bh }, scale } = g, width = bw * scale + 2 * o.margin, height = bh * scale + 2 * o.margin;
  const xs = px.map(p => p[0]), ys = px.map(p => p[1]), left = Math.min(...xs), top = Math.min(...ys), kx = width / extent(px, 0), ky = height / extent(px, 1);
  const ring: Pt[] = px.map(([x, y]) => [(x - left) * kx - width / 2, height - (y - top) * ky]);
  if (area(ring) < 0) ring.reverse();
  const outline = simplify([...ring, ring[0]], .03).slice(0, -1);
  const art = { x: -(x0 + bw / 2) * scale, y: (y0 + bh) * scale + o.margin, w: src.w * scale, h: src.h * scale };
  return { outline, art, width, height, centroid: centroidOf(outline), bridged: g.bridged };
}

/** Which points of a grid lie inside an outline: the first at (x0, y0), then every `step` mm right and up. */
export function fillShape(p: Pt[], x0: number, y0: number, step: number, w: number, h: number): Uint8Array {
  const on = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = y0 + j * step, cuts: number[] = [];
    for (let i = 0, k = p.length - 1; i < p.length; k = i++)
      if ((p[i][1] > y) !== (p[k][1] > y)) cuts.push(p[i][0] + (p[k][0] - p[i][0]) * (y - p[i][1]) / (p[k][1] - p[i][1]));
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2)
      on.fill(1, j * w + Math.min(w, Math.max(0, Math.ceil((cuts[c] - x0) / step))), j * w + Math.min(w, Math.max(0, Math.floor((cuts[c + 1] - x0) / step) + 1)));
  }
  return on;
}

/** The outline moved outward by `by` mm, to about a tenth of a millimetre. */
export function grow(p: Pt[], by: number): Pt[] {
  const xs = p.map(q => q[0]), ys = p.map(q => q[1]), step = Math.max(.25, (Math.max(...ys) - Math.min(...ys)) / 500), pad = by + 5 * step;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const w = Math.ceil((Math.max(...xs) + pad - x0) / step) + 1, h = Math.ceil((Math.max(...ys) + pad - y0) / step) + 1;
  const ring = largestContour(soften(dilate(fillShape(p, x0, y0, step, w, h), w, h, by / step), w, h), w, h).map(([x, y]): Pt => [x0 + x * step, y0 + y * step]);
  if (area(ring) < 0) ring.reverse();
  return simplify([...ring, ring[0]], .05).slice(0, -1);
}

export interface Kinds {
  standy: { options: StandyOptions; shape: Standy };
  charm: { options: CharmOptions; shape: Charm };
  plush: { options: PlushOptions; shape: Piece };
}
const BUILD = { standy: buildStandy, charm: buildCharm, plush: buildPlush };
/** A draft is several times quicker and up to a few tenths of a millimetre off: fine on screen, never for a file. */
export const build = <K extends keyof Kinds>(kind: K, src: Mask, o: Kinds[K]['options'], draft = false) =>
  (BUILD[kind] as (src: Mask, o: Kinds[K]['options'], draft: boolean) => Kinds[K]['shape'] | null)(src, o, draft);

export type BaseShape = 'circle' | 'rounded';
export interface Base { shape: BaseShape; w: number; d: number; r: number; slotW: number; slotD: number }

/** Clearance keeps the tab from jamming; the base always leaves 4 mm of material around the slot. */
export function buildBase(shape: BaseShape, size: number, tabWidth: number, thickness: number, clearance = .15): Base {
  const slotW = tabWidth + clearance, slotD = thickness + clearance;
  const w = Math.max(size, slotW + 8);
  const d = shape === 'circle' ? w : Math.max(w * .6, slotD + 8);
  return { shape, w, d, r: shape === 'circle' ? w / 2 : Math.min(8, d / 2), slotW, slotD };
}

/** Degrees the standy can lean before falling, for its weakest direction. */
export function tipAngle(s: Standy, b: Base, thickness: number): number {
  const bodyMass = Math.abs(area(s.outline));
  const baseMass = b.shape === 'circle' ? Math.PI * b.r ** 2 : b.w * b.d - (4 - Math.PI) * b.r ** 2;
  const total = bodyMass + baseMass;
  const x = s.centroid[0] * bodyMass / total;
  const y = ((s.centroid[1] + thickness) * bodyMass + thickness / 2 * baseMass) / total;
  const edge = Math.min(b.d / 2, b.w / 2 - Math.abs(x));
  return Math.atan2(edge, y) * 180 / Math.PI;
}

/** Clears the backdrop colour, starting only from the image border. Edits `rgba` in place. */
export function floodBackground(rgba: Uint8ClampedArray, w: number, h: number, bg: number[], tolerance: number): void {
  const gone = new Uint8Array(w * h), stack: number[] = [];
  const dist = (i: number) => rgba[i * 4 + 3] < 8 ? 0 : Math.hypot(rgba[i * 4] - bg[0], rgba[i * 4 + 1] - bg[1], rgba[i * 4 + 2] - bg[2]);
  const visit = (i: number) => { if (!gone[i] && dist(i) <= tolerance) { gone[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop()!, x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  for (let i = 0; i < gone.length; i++) {
    if (gone[i]) { rgba[i * 4 + 3] = 0; continue; }
    const x = i % w;
    const edge = (x > 0 && gone[i - 1]) || (x < w - 1 && gone[i + 1]) || (i >= w && gone[i - w]) || (i < w * (h - 1) && gone[i + w]);
    if (edge) rgba[i * 4 + 3] = Math.min(rgba[i * 4 + 3], 255 * Math.min(1, dist(i) / (tolerance * 2.5 + 1)));
  }
}

/** Median border colour and how much of the border matches it (0..1). */
export function borderColour(rgba: Uint8ClampedArray, w: number, h: number) {
  const idx: number[] = [];
  for (let x = 0; x < w; x++) idx.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) idx.push(y * w, y * w + w - 1);
  const mid = (c: number) => idx.map(i => rgba[i * 4 + c]).sort((a, b) => a - b)[idx.length >> 1];
  const colour = [mid(0), mid(1), mid(2)];
  const same = idx.filter(i => Math.hypot(...colour.map((v, c) => v - rgba[i * 4 + c])) < 24).length;
  return { colour, uniform: same / idx.length };
}
