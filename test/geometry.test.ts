import { describe, expect, it } from 'vitest';
import { area, borderColour, build, buildBase, buildCharm, buildStandy, dilate, hangAngle, HOLE, floodBackground, inOnePiece, tipAngle, type Mask, type Pt } from '../src/geometry';
import { caseSize } from '../src/cdcase';
import { caseSheet, charmSheet, cutSheet, standySheet } from '../src/svg';

const mask = (w: number, h: number, f: (x: number, y: number) => boolean): Mask =>
  ({ w, h, data: Uint8Array.from({ length: w * h }, (_, i) => +f(i % w, Math.floor(i / w))) });
const opt = { height: 100, margin: 3, thickness: 3, tabWidth: 20, tabShift: 0 };
const blob = mask(300, 400, (x, y) => ((x - 150) / 100) ** 2 + ((y - 200) / 180) ** 2 < 1);

const selfIntersects = (p: Pt[]) => {
  const c = (a: Pt, b: Pt, q: Pt) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
  for (let i = 0; i < p.length; i++) for (let j = i + 2; j < p.length; j++) {
    if (i === 0 && j === p.length - 1) continue;
    const [a, b, d, e] = [p[i], p[i + 1], p[j], p[(j + 1) % p.length]];
    if (c(a, b, d) * c(a, b, e) < 0 && c(d, e, a) * c(d, e, b) < 0) return true;
  }
  return false;
};
const inside = (p: Pt[], x: number, y: number) => {
  let r = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) r = !r;
  return r;
};

describe('drafts', () => {
  it.each(['standy', 'charm'] as const)('%s: close to the exact shape', kind => {
    for (const m of [blob, mask(700, 800, (x, y) => y > 300 + 200 * Math.abs(Math.sin(x / 60)) || Math.hypot(x - 350, y - 200) < 150)]) {
      const o = { height: 120, size: 60, margin: 3, thickness: 3, tabWidth: 22, tabShift: 0, holeShift: 0 };
      const rough = build(kind, m, o, true)!, exact = build(kind, m, o)!;
      expect(Math.abs(rough.width - exact.width)).toBeLessThan(.6);
      expect(Math.abs(rough.height - exact.height)).toBeLessThan(.6);
      expect(Math.abs(rough.art.x - exact.art.x)).toBeLessThan(.4);
      expect(Math.abs(rough.art.y - exact.art.y)).toBeLessThan(.6);
    }
  });
});

describe('dilate', () => {
  it.each([0, 1, 2.5, 5, 40])('matches brute force at radius %d', r => {
    const m = mask(37, 23, (x, y) => (x * 7 + y * 11) % 53 === 0), out = dilate(m.data, 37, 23, r);
    out.forEach((v, i) => {
      const near = m.data.some((on, j) => on && (i % 37 - j % 37) ** 2 + (Math.floor(i / 37) - Math.floor(j / 37)) ** 2 <= r * r);
      expect(v).toBe(+near);
    });
  });
});

describe('inOnePiece', () => {
  const says = (...rows: string[]) => inOnePiece(Uint8Array.from(rows.join(''), c => +(c === '#')), rows[0].length, rows.length);
  it('follows arms that only meet further down', () => expect(says('#.#.#', '#.#.#', '#####')).toBe(true));
  it('sees a spiral as one', () => expect(says('#####', '#...#', '#.#.#', '#.###')).toBe(true));
  it('does not join corners', () => expect(says('##..', '..##')).toBe(false));
  it('finds an island inside a ring', () => expect(says('#####', '#...#', '#.#.#', '#...#', '#####')).toBe(false));
});

const shapes: Record<string, Mask> = {
  blob,
  'two separate pieces': mask(300, 400, (x, y) => (x > 20 && x < 100 && y > 50 && y < 380) || (x > 200 && x < 280 && y > 20 && y < 200)),
  'legs apart': mask(300, 400, (x, y) => (y < 200 && x > 40 && x < 260) || (y < 390 && ((x > 40 && x < 80) || (x > 220 && x < 260)))),
  'thin pole': mask(300, 400, (x, y) => x > 145 && x < 152 && y > 10 && y < 390),
  'fills the frame': mask(200, 300, () => true),
  ring: mask(300, 300, (x, y) => { const r = Math.hypot(x - 150, y - 150); return r > 90 && r < 120; }),
  'wide and low': mask(800, 60, () => true),
};

describe('buildStandy', () => {
  for (const [name, m] of Object.entries(shapes)) for (const tabShift of [-1, 0, 1]) it(`${name}, tab ${tabShift}: one clean piece at the asked height`, () => {
    const s = buildStandy(m, { ...opt, tabShift })!;
    expect(s).not.toBeNull();
    expect(Math.abs(s.height - 100)).toBeLessThan(.8);
    expect(area(s.outline)).toBeGreaterThan(0);
    expect(selfIntersects(s.outline)).toBe(false);
    const tab = s.outline.filter(p => p[1] < -.01);
    expect(tab).toEqual([[-s.tabWidth / 2, -3], [s.tabWidth / 2, -3]]);
    // All artwork lies inside the cut line.
    for (let y = 0; y < m.h; y += 7) for (let x = 0; x < m.w; x += 7) if (m.data[y * m.w + x])
      expect(inside(s.outline, s.art.x + (x + .5) / m.w * s.art.w, s.art.y - (y + .5) / m.h * s.art.h)).toBe(true);
  });

  it('keeps the requested clear margin', () => {
    const s = buildStandy(blob, opt)!;
    const top = s.art.y - 20 / 400 * s.art.h;
    expect(s.height - top).toBeGreaterThan(2.7);
    expect(s.height - top).toBeLessThan(3.3);
  });
  it('reports bridging only when pieces were apart', () => {
    expect(buildStandy(shapes['two separate pieces'], opt)!.bridged).toBe(true);
    expect(buildStandy(blob, opt)!.bridged).toBe(false);
  });
  it('returns null for an empty image', () => expect(buildStandy(mask(50, 50, () => false), opt)).toBeNull());
});

describe('buildCharm', () => {
  const valley = mask(300, 300, (x, y) => y > 120 || (y > 10 && (x < 110 || x > 190)));
  for (const [name, m] of Object.entries({ ...shapes, 'valley between two ears': valley }))
    for (const [size, margin] of [[35, 1], [60, 3], [100, 8]]) for (const holeShift of [-1, 0, 1])
      it(`${name}, ${size} mm, margin ${margin}, hole ${holeShift}: sound ear, print untouched`, () => {
        const c = buildCharm(m, { size, margin, holeShift })!;
        expect(c).not.toBeNull();
        expect(area(c.outline)).toBeGreaterThan(0);
        expect(selfIntersects(c.outline)).toBe(false);
        const xs = c.outline.map(p => p[0]);
        if (name === 'wide and low') expect(Math.abs(Math.max(...xs) - Math.min(...xs) - size)).toBeLessThan(.8);
        // At least 2 mm of acrylic all around the hole.
        expect(inside(c.outline, 0, 0)).toBe(true);
        const wall = Math.min(...c.outline.map((a, i) => {
          const b = c.outline[(i + 1) % c.outline.length], dx = b[0] - a[0], dy = b[1] - a[1];
          const t = Math.min(1, Math.max(0, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy)));
          return Math.hypot(a[0] + t * dx, a[1] + t * dy);
        })) - HOLE;
        expect(wall).toBeGreaterThan(2);
        for (let y = 0; y < m.h; y += 3) for (let x = 0; x < m.w; x += 3) if (m.data[y * m.w + x]) {
          const X = c.art.x + (x + .5) / m.w * c.art.w, Y = c.art.y - (y + .5) / m.h * c.art.h;
          if (Math.hypot(X, Y) < HOLE + 1) throw new Error(`the drill touches the print at ${X}, ${Y}`);
          if (x % 9 === 0 && y % 9 === 0) expect(inside(c.outline, X, Y)).toBe(true);
        }
      });
  it('hangs straight by default and leans when the hole moves', () => {
    const lean = (holeShift: number) => hangAngle(buildCharm(blob, { size: 60, margin: 3, holeShift })!);
    expect(Math.abs(lean(0))).toBeLessThan(1);
    expect(lean(.8)).toBeGreaterThan(5);
    expect(lean(-.8)).toBeLessThan(-5);
  });
  it('sheet cuts the outline and the hole', () => {
    const svg = cutSheet(charmSheet(buildCharm(blob, { size: 60, margin: 3, holeShift: 0 })!), 'data:a', 'data:b');
    expect(svg.split('id="CutContour"')[1].match(/<path/g)).toHaveLength(2);
    expect(svg).toContain('a1.75 1.75');
    expect(svg).not.toContain('NaN');
  });
});

describe('base and sheet', () => {
  const s = buildStandy(blob, opt)!;
  it('slot takes the tab and leaves material around it', () => {
    for (const shape of ['circle', 'rounded'] as const) {
      const b = buildBase(shape, 10, s.tabWidth, 3);
      expect(b.slotW).toBeGreaterThan(s.tabWidth);
      expect(b.slotD).toBeGreaterThan(3);
      expect(b.w - b.slotW).toBeGreaterThanOrEqual(7.99);
      expect(b.d - b.slotD).toBeGreaterThanOrEqual(7.99);
    }
  });
  it('a bigger base is harder to tip', () =>
    expect(tipAngle(s, buildBase('circle', 80, 20, 3), 3)).toBeGreaterThan(tipAngle(s, buildBase('circle', 40, 20, 3), 3)));
  it('sheet is sized in millimetres with three cut paths', () => {
    const svg = cutSheet(standySheet(s, buildBase('circle', 60, s.tabWidth, 3), 3), 'data:a', 'data:b');
    expect(svg).toMatch(/width="[\d.]+mm"/);
    expect(svg.split('id="CutContour"')[1].match(/<path/g)).toHaveLength(3);
    expect(svg).not.toContain('NaN');
  });
});

it('flood fill clears the backdrop but not the same colour inside the figure', () => {
  const w = 40, px = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) if (x < 13 || x > 26 || y < 13 || y > 26) px.set([20, 20, 20, 255], (y * w + x) * 4);
  const { colour, uniform } = borderColour(px, w, w);
  expect(uniform).toBe(1);
  floodBackground(px, w, w, colour, 30);
  expect(px[3]).toBe(0);
  expect(px[(20 * w + 20) * 4 + 3]).toBe(255);
  expect(px[(10 * w + 20) * 4 + 3]).toBe(255);
});

describe('CD case', () => {
  it.each([35, 50, 80])('keeps real jewel case proportions at %i mm', width => {
    const c = caseSize(width);
    expect(c.width / c.height).toBeCloseTo(142 / 125, 1);
    expect(c.cover / c.width).toBeCloseTo(120 / 142, 2);
    expect(2 * c.disc).toBeLessThan(c.cover);
  });
  it('prints a square cover and a disc with a hole, without white ink', () => {
    const svg = cutSheet(caseSheet(50), 'data:a');
    expect(svg).toContain('d="M8 8h42.25v42.25h-42.25Z"');
    const disc = svg.split('id="CutContour"')[1].match(/ d="([^"]+)"/g)!;
    expect(disc).toHaveLength(2);
    expect(disc[1].match(/M/g)).toHaveLength(2);
    expect(svg).not.toContain('White');
  });
});
