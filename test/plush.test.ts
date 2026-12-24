import { describe, expect, it } from 'vitest';
import { area, build, buildPlush, grow, type Mask, type Pt } from '../src/geometry';
import { FEW, puff } from '../src/plush';
import { cutSheet, plushSheet, SEAM } from '../src/svg';

const mask = (w: number, h: number, f: (x: number, y: number) => boolean): Mask =>
  ({ w, h, data: Uint8Array.from({ length: w * h }, (_, i) => +f(i % w, Math.floor(i / w))) });
const disc = (x: number, y: number, r: number) => (px: number, py: number) => Math.hypot(px - x, py - y) < r;
const ring = (r: number, n = 180): Pt[] => Array.from({ length: n }, (_, i) => [r * Math.cos(i / n * 2 * Math.PI), r * Math.sin(i / n * 2 * Math.PI) + r]);
const span = (p: Pt[], axis: 0 | 1) => Math.max(...p.map(q => q[axis])) - Math.min(...p.map(q => q[axis]));
/** How far a point is from the outline: positive inside, negative outside. */
const depthIn = (p: Pt[], x: number, y: number) => {
  let d = Infinity, inside = false;
  for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
    const [ax, ay] = p[k], dx = p[i][0] - ax, dy = p[i][1] - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    if ((p[i][1] > y) !== (ay > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
  }
  return inside ? d : -d;
};

const shapes: Record<string, Mask> = {
  blob: mask(300, 400, (x, y) => ((x - 150) / 100) ** 2 + ((y - 200) / 180) ** 2 < 1),
  'stick figure': mask(300, 420, (x, y) => disc(150, 60, 50)(x, y) || (Math.abs(x - 150) < 3 && y > 60 && y < 400) || (Math.abs(y - 180) < 3 && x > 30 && x < 270)),
  'pieces apart': mask(600, 400, (x, y) => disc(130, 200, 110)(x, y) || disc(440, 130, 90)(x, y) || disc(520, 370, 15)(x, y)),
  'whole picture': mask(300, 200, () => true),
  comb: mask(400, 300, (x, y) => y > 220 || x % 40 < 12),
};

describe('buildPlush', () => {
  for (const [name, m] of Object.entries(shapes)) for (const margin of [2, 6, 16]) it(`${name}, border ${margin}: the asked height, white all around the print`, () => {
    const s = buildPlush(m, { height: 100, margin })!;
    expect(s.height).toBeCloseTo(100, 6);
    // Thinning out the points may cost 0.03 mm on either side.
    expect(Math.abs(span(s.outline, 1) - 100)).toBeLessThan(.0601);
    expect(Math.abs(span(s.outline, 0) - s.width)).toBeLessThan(.0601);
    expect(Math.min(...s.outline.map(p => p[1]))).toBeCloseTo(0, 1);
    expect(area(s.outline)).toBeGreaterThan(0);
    let least = Infinity;
    for (let y = 0; y < m.h; y += 5) for (let x = 0; x < m.w; x += 5) if (m.data[y * m.w + x])
      least = Math.min(least, depthIn(s.outline, s.art.x + (x + .5) / m.w * s.art.w, s.art.y - (y + .5) / m.h * s.art.h));
    expect(least).toBeGreaterThan(margin - .6);
    if (name !== 'pieces apart') expect(s.bridged).toBe(false);
    else if (margin < 16) expect(s.bridged).toBe(true);   // wider borders meet by themselves
  });

  it.each([2, 6, 12])('joins pieces by something as thick as a limb, border %d', margin => {
    const s = buildPlush(shapes['pieces apart'], { height: 100, margin })!;
    // Walk from the big disc to the small ones: somewhere on every column there has to be room for the filling.
    const left = Math.min(...s.outline.map(p => p[0])), right = left + s.width;
    for (let x = left + margin; x < right - margin; x += 1) {
      let room = 0;
      for (let y = 0; y < s.height; y += .5) room = Math.max(room, depthIn(s.outline, x, y));
      expect(room).toBeGreaterThan(.7 * margin);
    }
  });

  it('pieces that barely touch get a proper neck too', () => {
    for (let gap = 14; gap < 32; gap += .5) {
      const s = buildPlush(mask(260, 120, (x, y) => disc(60, 60, 50)(x, y) || disc(160 + gap, 60, 50)(x, y)), { height: 100, margin: 6 })!;
      const waist = Array.from({ length: 41 }, (_, i) => Array.from({ length: 200 }, (_, j) => depthIn(s.outline, i - 20, j / 2)).reduce((a, b) => Math.max(a, b)));
      expect(Math.min(...waist)).toBeGreaterThan(4);
    }
  });

  it('returns null for an empty image', () => expect(buildPlush(mask(50, 50, () => false), { height: 100, margin: 6 })).toBeNull());

  it.each([[60, 2], [100, 6], [300, 2], [300, 16]])('%d mm, border %d: a draft is close to the exact shape', (height, margin) => {
    for (const m of Object.values(shapes)) {
      const rough = build('plush', m, { height, margin }, true)!, exact = build('plush', m, { height, margin })!;
      expect(rough.bridged).toBe(exact.bridged);
      expect([rough.width, rough.height, rough.art]).toEqual([exact.width, exact.height, exact.art]);
      for (const [x, y] of rough.outline) expect(Math.abs(depthIn(exact.outline, x, y))).toBeLessThan(height * .012);
    }
  });
});

describe('puff', () => {
  it('turns a circle into a ball', () => {
    const p = puff(ring(50), 1);
    expect(p.depth).toBeGreaterThan(47); expect(p.depth).toBeLessThan(54);
    expect(p.stretch).toBeCloseTo(Math.SQRT2, 1);
  });

  for (const [name, m] of Object.entries(shapes)) it(`${name}: a closed skin with a front and a mirrored back`, () => {
    const s = buildPlush(m, { height: 100, margin: 6 })!, p = puff(s.outline, .6);
    expect(p.position.every(Number.isFinite)).toBe(true);
    expect(p.position).toHaveLength(p.front * 6);
    for (let i = 0; i < p.front; i++) {
      const [x, y, z] = p.position.subarray(i * 3), [bx, by, bz] = p.position.subarray((p.front + i) * 3);
      expect([bx, by, bz]).toEqual([x, y, -z]);
      if (p.seam[i] ? !(z > 0) : z !== 0) throw new Error(`point ${i}, ${p.seam[i]} mm from the seam, has z ${z}`);
    }
    // Sewn along the seam, every edge has a triangle on either side, running opposite ways.
    const sewn = (i: number) => i >= p.front && !p.seam[i] ? i - p.front : i, edges = new Set<number>(), N = p.front * 2;
    for (let k = 0; k < p.index.length; k += 3) for (let e = 0; e < 3; e++) {
      const key = sewn(p.index[k + e]) * N + sewn(p.index[k + (e + 1) % 3]);
      expect(edges.has(key)).toBe(false);
      edges.add(key);
    }
    for (const key of edges) if (!edges.has(key % N * N + Math.floor(key / N))) throw new Error('a hole in the skin');
  });

  for (const [name, m] of Object.entries(shapes)) it(`${name}: the print never folds over itself, whatever the size and filling`, () => {
    for (const height of [60, 100, 180, 300]) for (const fullness of [.2, .6, 1]) for (const cells of [undefined, FEW]) {
      const { index, print, seam, position } = puff(buildPlush(m, { height, margin: 6 })!.outline, fullness, cells);
      const twice = (from: ArrayLike<number>, wide: number, k: number) => {
        const [a, b, c] = [index[k] * wide, index[k + 1] * wide, index[k + 2] * wide];
        return (from[b] - from[a]) * (from[c + 1] - from[a + 1]) - (from[b + 1] - from[a + 1]) * (from[c] - from[a]);
      };
      let folded = 0, all = 0;
      for (let k = 0; k < index.length / 2; k += 3) { all += twice(position, 3, k); if (twice(print, 2, k) < -1e-3) folded -= twice(print, 2, k); }
      expect(folded / all).toBeLessThan(.0005);
      seam.forEach((s, i) => { if (!s && (print[i * 2] !== position[i * 3] || print[i * 2 + 1] !== position[i * 3 + 1])) throw new Error('the print moved at the seam'); });
    }
  });

  it('has the same shape at every size', () => {
    const o = buildPlush(shapes['stick figure'], { height: 100, margin: 6 })!.outline, big = o.map(([x, y]): Pt => [x * 3, y * 3]);
    const a = puff(o, .6), b = puff(big, .6);
    expect(b.position).toHaveLength(a.position.length);
    let off = 0;
    a.position.forEach((v, i) => { off = Math.max(off, Math.abs(b.position[i] - 3 * v)); });
    a.print.forEach((v, i) => { off = Math.max(off, Math.abs(b.print[i] - 3 * v)); });
    expect(off).toBeLessThan(.05);
    expect(b.stretch).toBeCloseTo(a.stretch, 3);
  });

  it('more filling makes it deeper and takes more fabric', () => {
    const o = buildPlush(shapes.blob, { height: 100, margin: 6 })!.outline, [a, b, c] = [.2, .6, 1].map(f => puff(o, f));
    expect(a.depth).toBeLessThan(b.depth); expect(b.depth).toBeLessThan(c.depth);
    expect(a.stretch).toBeGreaterThan(1); expect(a.stretch).toBeLessThan(b.stretch); expect(b.stretch).toBeLessThan(c.stretch);
  });

  it.each(Object.keys(shapes))('%s: the quick one shown during a drag is much the same', name => {
    const o = buildPlush(shapes[name], { height: 100, margin: 6 })!.outline, quick = puff(o, .6, FEW), full = puff(o, .6);
    expect(quick.front).toBeLessThan(full.front / 2);
    expect(Math.abs(quick.depth / full.depth - 1)).toBeLessThan(.06);
    expect(Math.abs(quick.stretch / full.stretch - 1)).toBeLessThan(.03);
  });

  it('a limb stays thinner than the body', () => {
    const s = buildPlush(mask(400, 300, (x, y) => disc(130, 150, 120)(x, y) || (x > 130 && x < 390 && Math.abs(y - 150) < 15)), { height: 100, margin: 6 })!, p = puff(s.outline, .6);
    const deepest = (from: number, to: number) => { let z = 0; for (let i = 0; i < p.front; i++) if (p.position[i * 3] > from && p.position[i * 3] < to) z = Math.max(z, p.position[i * 3 + 2]); return z; };
    const left = -s.width / 2;
    expect(deepest(left + s.width * .8, left + s.width)).toBeLessThan(.5 * deepest(left, left + s.width * .5));
  });
});

describe('sewing pattern', () => {
  it('grows an outline evenly', () => {
    const p = grow(ring(50), 7);
    expect(span(p, 0)).toBeGreaterThan(113.5); expect(span(p, 0)).toBeLessThan(114.5);
    for (const [x, y] of p) expect(Math.abs(Math.hypot(x, y - 50) - 57)).toBeLessThan(.3);
  });

  it('has a printed front, a mirrored blank back and seams inside the cut', () => {
    const s = buildPlush(mask(400, 300, (x, y) => x > 40 && y > 250 - x / 2), { height: 100, margin: 6 })!, stretch = 1.2, sheet = plushSheet(s, stretch);
    const points = (d: string): Pt[] => [...d.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map(m => [+m[1], +m[2]]);
    const front = points(sheet.prints[0].path), back = points(sheet.cuts[0]), [seam, seamBack] = sheet.stitches!.map(points);
    expect(span(seam, 1)).toBeCloseTo(s.height * stretch, 1);
    expect(Math.abs(span(front, 1) - span(seam, 1) - 2 * SEAM)).toBeLessThan(.6);
    for (const [x, y] of seam) expect(Math.abs(depthIn(front, x, y) - SEAM)).toBeLessThan(.4);
    // Folding the sheet between the two pieces lays one on the other.
    const fold = front[0][0] + back[0][0];
    front.forEach(([x, y], i) => { expect(back[i][0]).toBeCloseTo(fold - x, 1); expect(back[i][1]).toBeCloseTo(y, 2); });
    seam.forEach(([x, y], i) => { expect(seamBack[i][0]).toBeCloseTo(fold - x, 1); expect(seamBack[i][1]).toBeCloseTo(y, 2); });
    expect(Math.min(...back.map(p => p[0]))).toBeGreaterThan(Math.max(...front.map(p => p[0])));
    expect(Math.max(...back.map(p => p[0]))).toBeLessThan(sheet.w);
    const svg = cutSheet(sheet, 'data:,');
    expect(svg).not.toContain('id="White"');
    expect(svg.split('id="Stitch"')[1].match(/<path/g)).toHaveLength(2);
  });
});
