import { fillShape, type Pt } from './geometry';

/** A stuffed doll as triangles, in millimetres. The front comes first and has z > 0; the back is its mirror image. */
export interface Puffed {
  position: Float32Array;
  index: Uint32Array;
  seam: Float32Array;     // how far each point is from the seam
  print: Float32Array;    // x and y of the spot in the flat picture that ends up at each point
  front: number;          // points belonging to the front
  depth: number;          // from the middle to the frontmost point
  stretch: number;        // how much bigger flat fabric has to be to reach around the filling
}
const CELLS = 112;
/** Cloth takes the print along as it curves away, by this much of the depth, instead of having it smeared down its sides. */
const WRAP = .33;
/** Enough while a slider moves, in about a third of the time. */
export const FEW = 64;

/** Smooth noise from -1 to 1, the same every time. */
function noise(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  const r = (p: number, q: number) => { const s = Math.sin(p * 127.1 + q * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
  return (r(i, j) * (1 - a) + r(i + 1, j) * a) * (1 - b) + (r(i, j + 1) * (1 - a) + r(i + 1, j + 1) * a) * b;
}

/**
 * Sews two sheets together along the outline and fills them. `fullness` is the depth of a round doll over its radius.
 * The height is that of a skin held at the seam with even pressure behind it (Poisson's equation), so the body swells
 * and thin limbs stay thin, without anyone telling them apart.
 */
export function puff(outline: Pt[], fullness: number, cells = CELLS): Puffed {
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (const [x, y] of outline) { left = Math.min(left, x); right = Math.max(right, x); low = Math.min(low, y); high = Math.max(high, y); }
  const step = Math.max(right - left, high - low) / cells, x0 = left - 1.5 * step, y0 = low - 1.5 * step;
  const w = Math.ceil((right - x0) / step) + 3, h = Math.ceil((high - y0) / step) + 3;
  const on = fillShape(outline, x0, y0, step, w, h);

  // Distance to the seam and the nearest point on it, for a band of grid points on both sides.
  const BAND = Math.max(right - left, high - low) * .045, far = new Float32Array(w * h).fill(BAND), qx = new Float32Array(w * h), qy = new Float32Array(w * h);
  for (let i = 0, k = outline.length - 1; i < outline.length; k = i++) {
    const [ax, ay] = outline[k], dx = outline[i][0] - ax, dy = outline[i][1] - ay, len2 = dx * dx + dy * dy || 1;
    const u0 = Math.max(0, Math.ceil((Math.min(ax, ax + dx) - BAND - x0) / step)), u1 = Math.min(w - 1, Math.floor((Math.max(ax, ax + dx) + BAND - x0) / step));
    const v0 = Math.max(0, Math.ceil((Math.min(ay, ay + dy) - BAND - y0) / step)), v1 = Math.min(h - 1, Math.floor((Math.max(ay, ay + dy) + BAND - y0) / step));
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const x = x0 + u * step, y = y0 + v * step, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len2));
      const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(x - px, y - py), at = v * w + u;
      if (d < far[at]) { far[at] = d; qx[at] = px; qy[at] = py; }
    }
  }

  // The seam runs between grid points. A neighbour beyond it counts as minus what is needed to be nought at the seam itself.
  const inner: number[] = [], share: number[] = [], sides = [1, w, -1, -w];
  for (let i = 0; i < on.length; i++) if (on[i]) {
    let sum = 4;
    for (const s of sides) if (!on[i + s]) sum += far[i + s] / Math.max(far[i], .2 * (far[i] + far[i + s]));
    inner.push(i); share.push(1 / sum);
  }
  const swell = new Float32Array(w * h), even = step * step;
  const over = 2 / (1 + Math.sin(Math.PI / Math.min(w, h)));
  for (let pass = 0; pass < 110; pass++) for (let k = 0; k < inner.length; k++) {
    const i = inner[k];
    swell[i] += over * ((swell[i + 1] + swell[i - 1] + swell[i + w] + swell[i - w] + even) * share[k] - swell[i]);
  }

  const pos: number[] = [], seam: number[] = [], print: number[] = [], tall = high - low, ids = new Int32Array(w * h).fill(-1), cross = new Map<number, number>();
  let depth = 0;
  for (const i of inner) {
    let x = x0 + i % w * step, y = y0 + Math.floor(i / w) * step, d = far[i], z = 2 * fullness * Math.sqrt(swell[i]);
    // Which way the plain shape falls off, times its depth. The lumps below are left out: they would fold the print over itself.
    const beyond = (s: number) => on[i + s] ? swell[i + s] : -swell[i] * far[i + s] / Math.max(far[i], .2 * (far[i] + far[i + s]));
    const gx = fullness * fullness * (beyond(1) - beyond(-1)) / step, gy = fullness * fullness * (beyond(w) - beyond(-w)) / step;
    let slip = WRAP / Math.sqrt(1 + (gx * gx + gy * gy) / (z * z));
    // Lumpy filling, and puckers where the fabric is gathered into the seam. They grow with the doll, so every size has the same shape.
    z *= 1 + .05 * noise(x / tall / .13, y / tall / .13);
    if (d < BAND) {
      z *= 1 + .2 * noise(x / tall / .045, y / tall / .045) * (1 - d / BAND);
      // The skin turns over sharply at the seam, so points are drawn towards it.
      const near = (d / BAND) ** .7;
      x = qx[i] + (x - qx[i]) * near; y = qy[i] + (y - qy[i]) * near; z *= Math.sqrt(near); d *= near; slip *= Math.sqrt(near);
    }
    depth = Math.max(depth, z);
    ids[i] = seam.length;
    pos.push(x, y, z); seam.push(d); print.push(x + slip * gx, y + slip * gy);
  }
  /** The point where the seam crosses the grid line from an inside point to an outside one. */
  const edge = (a: number, b: number) => {
    if (!on[a]) [a, b] = [b, a];
    const key = Math.min(a, b) * 2 + +(Math.abs(a - b) === w);
    let id = cross.get(key);
    if (id === undefined) {
      const t = far[a] / (far[a] + far[b] || 1), ax = a % w, ay = Math.floor(a / w);
      cross.set(key, id = seam.length);
      pos.push(x0 + (ax + t * (b % w - ax)) * step, y0 + (ay + t * (Math.floor(b / w) - ay)) * step, 0); seam.push(0); print.push(pos[id * 3], pos[id * 3 + 1]);
    }
    return id;
  };
  const tris: number[] = [];
  for (let v = 0; v < h - 1; v++) for (let u = 0; u < w - 1; u++) {
    const i = v * w + u, corner = [i, i + 1, i + w + 1, i + w];
    if (!(on[i] | on[i + 1] | on[i + w] | on[i + w + 1])) continue;
    const ring: number[] = [];
    for (let k = 0; k < 4; k++) {
      const a = corner[k], b = corner[(k + 1) % 4];
      if (on[a]) ring.push(ids[a]);
      if (on[a] !== on[b]) ring.push(edge(a, b));
    }
    if ((u + v) & 1) ring.push(ring.shift()!);
    for (let k = 2; k < ring.length; k++) tris.push(ring[0], ring[k - 1], ring[k]);
  }

  let flat = 0, skin = 0;
  for (let k = 0; k < tris.length; k += 3) {
    const [a, b, c] = [tris[k] * 3, tris[k + 1] * 3, tris[k + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nz = ux * vy - uy * vx;
    flat += nz; skin += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
  }

  const front = seam.length, position = new Float32Array(front * 6), index = new Uint32Array(tris.length * 2);
  position.set(pos);
  for (let i = 0; i < front; i++) position.set([pos[i * 3], pos[i * 3 + 1], -pos[i * 3 + 2]], (front + i) * 3);
  for (let k = 0; k < tris.length; k += 3) {
    index.set([tris[k], tris[k + 1], tris[k + 2]], k);
    index.set([tris[k] + front, tris[k + 2] + front, tris[k + 1] + front], tris.length + k);
  }
  return { position, index, seam: Float32Array.from([...seam, ...seam]), print: Float32Array.from([...print, ...print]), front, depth, stretch: Math.sqrt(skin / flat) };
}
