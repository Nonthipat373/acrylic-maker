import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EAR, HOLE } from './geometry';

export const HANGERS = ['ring', 'ball', 'lobster', 'heart', 'star', 'strap'] as const;
export type Hanger = typeof HANGERS[number];
export interface Metal { name: string; color: string; metalness: number; roughness: number }

export const METALS: Record<string, Metal> = {
  silver: { name: 'เงิน', color: '#dfe3ea', metalness: .9, roughness: .2 },
  gold: { name: 'ทอง', color: '#f0c25a', metalness: .85, roughness: .22 },
  rose: { name: 'โรสโกลด์', color: '#eeaa98', metalness: .8, roughness: .22 },
  black: { name: 'ดำ', color: '#3a3c44', metalness: .85, roughness: .32 },
};

/** The rod everything hangs from; it runs front to back through each hanger. */
export const ROD = 1.5;
const JUMP = 4.4, JUMP_WIRE = .55;
type P2 = [number, number];

const curve = (p: P2[], turned = false) =>
  new T.CatmullRomCurve3(p.map(([x, y]) => turned ? new T.Vector3(0, y, x) : new T.Vector3(x, y, 0)), true, 'centripetal');
const oval = (w: number, h: number, n = 40): P2[] => Array.from({ length: n }, (_, i) => {
  // Two half circles joined by straight sides.
  const a = i / n * Math.PI * 2, r = w / 2, s = h / 2 - r;
  return [Math.cos(a) * r, Math.sin(a) * r + Math.sign(Math.round(Math.sin(a) * 1e6)) * s];
});
const heart = (size: number): P2[] => Array.from({ length: 60 }, (_, i) => {
  const t = (i + .5) / 60 * Math.PI * 2;
  return [16 * Math.sin(t) ** 3 * size / 32, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * size / 32];
});
const star = (size: number): P2[] => Array.from({ length: 10 }, (_, i) => {
  const a = Math.PI / 2 - i * Math.PI / 5, r = size / 2 * (i % 2 ? .6 : 1);
  return [Math.cos(a) * r, Math.sin(a) * r];
});
/** Evenly spaced points round a closed outline, with every corner bent to a smooth wire radius. */
function bend(p: P2[], soft: number, n = 480): T.Vector3[] {
  const path = new T.CurvePath<T.Vector3>(), v = p.map(([x, y]) => new T.Vector3(x, y, 0));
  v.forEach((a, i) => path.add(new T.LineCurve3(a, v[(i + 1) % v.length])));
  const pts = path.getSpacedPoints(n).slice(0, n), sigma = soft / (path.getLength() / n), reach = Math.ceil(sigma * 3);
  return pts.map((_, i) => {
    const sum = new T.Vector3(); let all = 0;
    for (let k = -reach; k <= reach; k++) { const w = Math.exp(-.5 * (k / sigma) ** 2); sum.addScaledVector(pts[(i + k + n) % n], w); all += w; }
    return sum.divideScalar(all);
  });
}

/**
 * A cast metal bar along a flat path, with its own thickness at every point and round ends.
 * `wide` is the radius seen from the front, `flat` how deep it is compared with that, `nose` how far the ends stick out.
 */
function bar(pts: T.Vector3[], wide: (u: number) => number, flat = 1, nose = 1, sides = 24): T.BufferGeometry {
  const pos: number[] = [], index: number[] = [], last = pts.length - 1, caps = 8;
  const ring = (i: number, tip: number) => {
    const t = pts[Math.min(last, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize(), r = wide(i / last), p = pts[i];
    const x = p.x + t.x * r * nose * Math.sin(tip), y = p.y + t.y * r * nose * Math.sin(tip), c = r * Math.cos(tip);
    for (let k = 0; k < sides; k++) { const a = k / sides * Math.PI * 2; pos.push(x - t.y * c * Math.cos(a), y + t.x * c * Math.cos(a), c * flat * Math.sin(a)); }
  };
  for (let k = caps; k > 0; k--) ring(0, -k / caps * 1.55);
  for (let i = 0; i <= last; i++) ring(i, 0);
  for (let k = 1; k <= caps; k++) ring(last, k / caps * 1.55);
  for (let i = 0; i < pos.length / 3 / sides - 1; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + (k + 1) % sides;
    index.push(a, b, a + sides, b, b + sides, a + sides);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Heights at which a closed wire crosses the middle: lowest and highest. */
function middle(c: T.Curve<T.Vector3>) {
  const y = c.getSpacedPoints(400).filter(p => Math.abs(p.x) < .4).map(p => p.y);
  const half = (Math.min(...y) + Math.max(...y)) / 2;
  return { low: Math.max(...y.filter(v => v < half)), high: Math.min(...y.filter(v => v >= half)) };
}
/** Where a rod of radius ROD comes to rest under the top of a wire loop. */
function seat(c: T.Curve<T.Vector3>, wire: number) {
  const pts = c.getSpacedPoints(400);
  let y = middle(c).high;
  while (Math.min(...pts.map(p => Math.hypot(p.x, p.y - y))) < ROD + wire) y -= .05;
  return y;
}

/**
 * Builds a hanger above a hole at the origin. `top` is where the rod goes.
 * Rings alternate between facing the viewer and standing edge-on, the way real links do.
 */
export function buildHanger(kind: Hanger, thickness: number, metal: T.Material, cord: T.Material): { group: T.Group; top: number } {
  const group = new T.Group();
  const add = (g: T.BufferGeometry, m = metal) => { const o = new T.Mesh(g, m); o.castShadow = true; group.add(o); return o; };
  const wireLoop = (c: T.Curve<T.Vector3>, wire: number, y: number, m = metal, steps = 160) => add(new T.TubeGeometry(c, steps, wire, 12, true).translate(0, y, 0), m);

  // Jump ring: rests against the top of the hole and stays clear of the ear on thick sheets too.
  const dip = JUMP - Math.sqrt(JUMP ** 2 - (thickness / 2) ** 2);
  const low = Math.max(-HOLE + JUMP_WIRE, HOLE - JUMP_WIRE - dip);
  add(new T.TorusGeometry(JUMP, JUMP_WIRE, 12, 48).rotateY(Math.PI / 2).translate(0, low + JUMP, 0));
  let y = Math.max(low + 2 * JUMP, EAR + 2 * JUMP_WIRE) - JUMP_WIRE;   // underside of the top of the ring

  /** Hangs a wire loop from whatever is at `y` and returns how far it was moved up. */
  const hook = (c: T.Curve<T.Vector3>, wire: number) => y - wire - middle(c).low;

  if (kind === 'ring') {
    for (const turned of [false, true]) {
      const c = curve(oval(4.4, 7.6), turned), at = y - .5 + 3.8;
      wireLoop(c, .5, at, metal, 80);
      y = at + 3.8 - .5;
    }
    const R = 12, W = .85, at = y - W + R;
    const turns = Array.from({ length: 97 }, (_, i) => { const a = -Math.PI / 2 + i / 96 * Math.PI * 4; return new T.Vector3(Math.cos(a) * R, Math.sin(a) * R, (i / 96 - .5) * 2.1); });
    add(new T.TubeGeometry(new T.CatmullRomCurve3(turns), 220, W, 10).translate(0, at, 0));
    return { group, top: at + R - W - ROD };
  }

  if (kind === 'ball') {
    const c = curve(oval(17, 42)), at = hook(c, 1.25), n = Math.round(c.getLength() / 3);
    wireLoop(c, .35, at);
    // One merged mesh: sharing a material with an instanced one makes three.js prepare its shader again every frame.
    add(mergeGeometries(c.getSpacedPoints(n).slice(0, n).map(p => new T.SphereGeometry(1.25, 16, 12).translate(p.x, p.y + at, p.z))));
    add(new T.CapsuleGeometry(1.75, 5.2, 6, 16).translate(8.5, at - 3, 0));
    return { group, top: at + seat(c, 1.25) };
  }

  /** A hinge pin with a flat, round-edged head on both faces. `z` is where the heads end. */
  const rivet = (x: number, y: number, r: number, z: number) => {
    const half: P2[] = [[0, z], [r * .7, z], [r * .92, z - .08], [r, z - .25]];
    add(new T.LatheGeometry([...half, ...half.map(([a, b]): P2 => [a, -b]).reverse()].map(q => new T.Vector2(...q)).reverse(), 28).rotateX(Math.PI / 2).translate(x, y, 0));
  };

  if (kind === 'heart' || kind === 'star') {
    const W = 1.45, pts = kind === 'heart' ? bend(heart(30), 1.1) : bend(star(35), 1.25), n = pts.length;
    const c = new T.CatmullRomCurve3(pts, true), at = hook(c, W);
    // Clockwise from the top: the slim sprung gate runs from the latch down to the hinge.
    const [latch, hinge] = (kind === 'heart' ? [.265, .415] : [.215, .3]).map(f => Math.round(f * n));
    const from = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => pts[(a + i) % n]);
    add(bar(from(hinge, latch + n), () => W, 1, .35).translate(0, at, 0));
    add(bar(from(latch, hinge), () => W * .78).translate(0, at, 0));
    const pin = pts[(hinge + Math.round(1.1 / (c.getLength() / n))) % n];
    rivet(pin.x, pin.y + at, .85, W + .3);
    return { group, top: at + seat(c, W) };
  }

  if (kind === 'lobster') {
    const eye = curve(oval(6, 6)), at = hook(eye, .75);
    wireLoop(eye, .75, at, metal, 60);
    const neck = at + 3;
    // Swivel: a turned collar with a ball that the claw spins on.
    add(new T.LatheGeometry([[0, 0], [1.5, 0], [1.9, .3], [1.9, .9], [1.35, 1.3], [1.1, 1.9], [1.1, 2.6], [0, 2.6]].map(q => new T.Vector2(...q as P2)), 28).translate(0, neck + .3, 0));
    const y0 = neck + 3.4;
    const path = (p: P2[], n: number) => new T.CatmullRomCurve3(p.map(([x, y]) => new T.Vector3(x, y, 0)), false, 'centripetal').getSpacedPoints(n);
    // The claw: one casting, heavy at the root, that tapers up and over to a round tip.
    const claw = path([[0, .6], [-.9, 2.8], [-3.3, 5.6], [-5.1, 9.6], [-5.2, 14], [-3.2, 17.7], [.2, 19], [3.4, 17.6], [5.1, 14.6], [5.3, 13]], 120);
    add(bar(claw, u => 1.35 + 1.25 * Math.exp(-(((u - .06) / .16) ** 2)) + .35 * Math.sin(Math.PI * u) - .25 * u, .82).translate(0, y0, 0));
    // The gate: pivots at the root, closes against the tip, with a thumb lever on the outside.
    add(bar(path([[1.3, 3], [3.2, 5.2], [4.7, 8.6], [5.3, 12.2]], 50), u => 1.35 - .4 * u, .8).translate(0, y0, 0));
    add(bar(path([[3.1, 5], [5.2, 5.7], [6.9, 7.3], [7.7, 9]], 30), u => 1.05 - .15 * u, .8).translate(0, y0, 0));
    rivet(1.5, y0 + 3.2, 1, 2.1);
    const inner = Math.max(...claw.map(p => p.y)) - 1.45;
    return { group, top: y0 + inner - ROD };
  }

  // Phone strap: a metal cap that pinches a soft loop of cord.
  const eye = curve(oval(4.6, 4.6)), at = hook(eye, .6);
  wireLoop(eye, .6, at, metal, 60);
  const cap = at + 2.3;
  add(new T.CylinderGeometry(1.95, 1.95, 6.5, 24).translate(0, cap + 3.4, 0));
  for (const h of [.9, 5.9]) add(new T.TorusGeometry(1.95, .32, 8, 28).rotateX(Math.PI / 2).translate(0, cap + h, 0));
  const loop = curve([[.9, 0], [1.6, 7], [4.4, 18], [6, 31], [5, 39], [0, 43], [-5, 39], [-6, 31], [-4.4, 18], [-1.6, 7], [-.9, 0]]);
  // Two strands twisted around each other.
  const mid = loop.getSpacedPoints(420), n = mid.length - 1;
  for (const phase of [0, Math.PI]) {
    const strand = mid.slice(0, n).map((p, i) => {
      const q = mid[(i + 1) % n], a = i / n * Math.PI * 2 * 34 + phase, len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return new T.Vector3(p.x - (q.y - p.y) / len * Math.cos(a) * .5, p.y + (q.x - p.x) / len * Math.cos(a) * .5, Math.sin(a) * .5);
    });
    add(new T.TubeGeometry(new T.CatmullRomCurve3(strand, true), 840, .62, 7, true).translate(0, cap + 5.6, 0), cord);
  }
  return { group, top: cap + 5.6 + seat(loop, 1.1) };
}

/** Display rack: a rod that rises behind the charm and bends forward to (0, hook, 0). */
export function buildRack(floor: number, hook: number, material: T.Material, foot = material): T.Group {
  const rack = new T.Group();
  const back = -26;
  const rod = new T.CatmullRomCurve3([[floor, back], [floor + (hook - floor) * .5, back], [hook - 8, back], [hook + 3, back + 4], [hook + 7, back + 12], [hook + 3.5, -6], [hook, 0], [hook + .8, 5], [hook + 3.4, 8]]
    .map(([y, z]) => new T.Vector3(0, y, z)), false, 'centripetal');
  const parts = [
    new T.TubeGeometry(rod, 120, ROD, 14),
    new T.SphereGeometry(ROD * 1.5, 18, 14).translate(0, hook + 3.6, 8.4),
    new T.CylinderGeometry(17, 18, 3, 64).translate(0, floor + 1.5, back),
  ];
  parts.forEach((g, i) => { const m = new T.Mesh(g, i === 2 ? foot : material); m.castShadow = true; rack.add(m); });
  return rack;
}
