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

/** One cut sheet of acrylic. Millimetres, y up. */
export interface Piece {
  outline: Pt[];
  art: { x: number; y: number; w: number; h: number }; // rect of the whole source image, y = top edge
  width: number;
  height: number;
  centroid: Pt;         // centre of mass
  bridged: boolean;     // separate pieces had to be joined with clear acrylic
  hole?: number;        // radius of a hole at the origin
}
/** y=0 is the top face of the base, x=0 the tab centre. The outline includes the tab, the height does not. */
export interface Standy extends Piece { tabWidth: number }
/** The origin is the centre of the hole. */
export interface Charm extends Piece { hole: number }

/** 3.5 mm takes any common jump ring; 2.5 mm of acrylic around it does not snap. */
export const HOLE = 1.75, EAR = 4.25;

const FAR = 1e12;

/** Exact squared distance to the nearest set pixel (Felzenszwalb & Huttenlocher). */
export function distanceSq(on: Uint8Array, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = on[i] ? 0 : FAR;
  const n = Math.max(w, h);
  const f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (start: number, step: number, len: number) => {
    for (let q = 0; q < len; q++) f[q] = out[start + q * step];
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s: number;
      do {
        const p = v[k];
        s = (f[q] + q * q - f[p] - p * p) / (2 * (q - p));
      } while (s <= z[k] && --k >= 0);
      k++;
      v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const d = q - v[k];
      out[start + q * step] = d * d + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) pass(x, w, h);
  for (let y = 0; y < h; y++) pass(y * w, 1, w);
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

/** Grow by `grow` px, then shrink back by `shrink` px. Joins gaps and rounds inner corners. */
function closeMask(on: Uint8Array, w: number, h: number, grow: number, shrink: number): Uint8Array {
  const d = distanceSq(on, w, h);
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) outside[i] = d[i] > grow * grow ? 1 : 0;
  const e = distanceSq(outside, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < e.length; i++) out[i] = e[i] > shrink * shrink ? 1 : 0;
  return out;
}

function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  let a = src;
  const run = (w1: number, h1: number, dx: number, dy: number) => {
    const b = new Float32Array(a.length);
    for (let j = 0; j < h1; j++) {
      const at = (i: number) => a[j * dy + Math.min(w1 - 1, Math.max(0, i)) * dx];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < w1; i++) {
        b[j * dy + i * dx] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    a = b;
  };
  for (let n = 0; n < 2; n++) { run(w, h, 1, w); run(h, w, w, 1); }
  return a;
}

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

/** Marching squares at 0.5; returns the loop enclosing the largest area. */
export function largestContour(f: Float32Array, w: number, h: number): Pt[] {
  // Every cell edge has an id: horizontal edges are even, vertical edges odd.
  const next = new Map<number, number>();
  const H = (x: number, y: number) => (y * w + x) * 2;
  const V = (x: number, y: number) => (y * w + x) * 2 + 1;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x;
    const c = (f[i] > .5 ? 1 : 0) | (f[i + 1] > .5 ? 2 : 0) | (f[i + w + 1] > .5 ? 4 : 0) | (f[i + w] > .5 ? 8 : 0);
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
    const t = (.5 - f[i]) / (f[j] - f[i]);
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

/** Artwork mask to one solid blob with its margin, on a padded pixel grid. */
function solid(src: Mask, o: { size: number; margin: number }, longest: boolean, extra = 0) {
  // Drop dust so one stray pixel cannot stretch the outline.
  const { labels, sizes } = components(src.data, src.w, src.h);
  const floor = Math.max(...sizes) * .001;
  let x0 = src.w, x1 = -1, y0 = src.h, y1 = -1;
  const clean = new Uint8Array(src.data.length);
  for (let i = 0; i < clean.length; i++) {
    if (!labels[i] || sizes[labels[i]] < floor) continue;
    clean[i] = 1;
    const x = i % src.w, y = (i - x) / src.w;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;

  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const mm = Math.max(1, o.size - 2 * o.margin) / (longest ? Math.max(bw, bh) : bh); // mm per mask pixel
  const margin = o.margin / mm;
  const limit = Math.hypot(bw, bh);

  let grid!: Uint8Array, on!: Uint8Array, w = 0, h = 0, pad = 0, bridged = false;
  for (let r = 2.5 / mm; ; r *= 1.5) {
    pad = Math.ceil(margin + r + extra / mm) + 4;
    w = bw + 2 * pad; h = bh + 2 * pad;
    grid = new Uint8Array(w * h);
    for (let y = 0; y < bh; y++) grid.set(clean.subarray((y + y0) * src.w + x0, (y + y0) * src.w + x1 + 1), (y + pad) * w + pad);
    on = closeMask(grid, w, h, margin + r, r);
    if (components(on, w, h).sizes.length <= 2 || r > limit) break;
    bridged = true;
  }

  let left = w, right = -1, bottom = 0, sx = 0, n = 0;
  for (let i = 0; i < on.length; i++) if (on[i]) {
    const x = i % w;
    if (x < left) left = x; if (x > right) right = x;
    bottom = (i - x) / w; sx += x; n++;
  }
  /** Where something `size` px wide goes: at the centre of mass, or `shift` of the way to an edge. */
  const place = (size: number, shift: number) => {
    const lo = left + size / 2, hi = right + 1 - size / 2, com = sx / n + .5;
    if (lo > hi) return (left + right + 1) / 2;  // narrower than the thing itself
    return Math.min(hi, Math.max(lo, com + shift * Math.max(0, shift < 0 ? com - lo : hi - com)));
  };
  /** Rect of the source image when grid point (ox, oy) becomes the origin. */
  const art = (ox: number, oy: number) => ({ x: (pad - x0 - .5 - ox) * mm, y: (oy - (pad - y0 - .5)) * mm, w: src.w * mm, h: src.h * mm });
  return { grid, on, w, h, mm, left, right, bottom, bridged, place, art };
}

const extent = (p: Pt[], axis: 0 | 1) => {
  const v = p.map(q => q[axis]);
  return Math.max(...v) - Math.min(...v);
};

/** Artwork with a round, drilled ear on top. */
export function buildCharm(src: Mask, o: CharmOptions): Charm | null {
  const g = solid(src, o, true, 12);
  if (!g) return null;
  const { on, w, h, mm } = g;
  const cx = Math.round(g.place(2 * EAR / mm, o.holeShift) - .5);
  // Sit on the outline above the centre of mass, then climb until the drill is clear of the print.
  let cy = 0;
  while (cy < h && !on[cy * w + cx]) cy++;
  if (cy === h) return null;
  cy = Math.round(cy - .5 / mm);
  const toArt = distanceSq(g.grid, w, h), clear = ((HOLE + 1.5) / mm) ** 2;
  while (cy > EAR / mm + 3 && toArt[cy * w + cx] < clear) cy--;
  const ear = EAR / mm;
  for (let y = Math.floor(cy - ear); y <= cy + ear; y++) for (let x = Math.floor(cx - ear); x <= cx + ear; x++)
    if ((x - cx) ** 2 + (y - cy) ** 2 <= ear * ear) on[y * w + x] = 1;
  const joined = closeMask(on, w, h, 2 / mm, 2 / mm);   // rounds the corners where the ear meets the body

  const px = largestContour(blur(Float32Array.from(joined), w, h, 2), w, h);
  if (px.length < 8) return null;
  const ring: Pt[] = px.map(([x, y]) => [(x - cx) * mm, (cy - y) * mm]);
  if (area(ring) < 0) ring.reverse();
  const outline = simplify([...ring, ring[0]], .03).slice(0, -1);
  return { outline, hole: HOLE, art: g.art(cx, cy), width: extent(outline, 0), height: extent(outline, 1), centroid: centroidOf(outline), bridged: g.bridged };
}

/** Degrees a charm leans when it hangs from its hole. Positive turns it counter-clockwise. */
export const hangAngle = (c: Charm) => Math.atan2(-c.centroid[0], -c.centroid[1]) * 180 / Math.PI;

export function buildStandy(src: Mask, o: StandyOptions): Standy | null {
  const g = solid(src, { size: o.height, margin: o.margin }, false);
  if (!g) return null;
  const { on, w, h, mm, left, right, bottom, bridged } = g;

  // Footing: fill straight down from the body so the tab always leaves a flat edge.
  const span = right - left + 1;
  const tab = Math.min(o.tabWidth / mm, span * .8);
  const foot = tab + Math.min(6 / mm, span - tab);
  const cx = g.place(foot, o.tabShift);
  const a = Math.max(left, Math.round(cx - foot / 2)), b = Math.min(right, Math.round(cx + foot / 2) - 1);
  for (let x = a; x <= b; x++) for (let y = bottom; y >= 0 && !on[y * w + x]; y--) on[y * w + x] = 1;

  const soft = blur(Float32Array.from(on), w, h, 2);
  const px = largestContour(soft, w, h);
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
