import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildNightView, buildPool, buildString } from './night';

/** Four steps with four places each. In mm: how wide a place is, and how far each step goes up and back. */
export const COLS = 4, ROWS = 4, COL = 106, RISE = 92, GOING = 76;
const FIRST = 28, BOARD = 9, TREAD = 71, WIDE = COLS * COL + 28;
/** The tallest a piece may be, so that it does not hide the one behind it. */
export const TALL = 112;
/** Room the shelf takes up, pieces included. */
export const SHELF = { width: WIDE, top: FIRST + (ROWS - 1) * RISE + TALL, front: (ROWS - 1) / 2 * GOING + TREAD / 2 };

/** How much smaller a piece has to be to fit its place. Never bigger than life: a small one stays small. */
export const shrink = (w: number, h: number, d = 0) => Math.min(1, (COL - 10) / w, TALL / h, (TREAD + 3) / Math.max(1, d));

/** Early sun in a light blue room. */
export const COLOURS = {
  wall: '#d2eff7', table: '#fff6ea', wood: '#ffe9c4', white: '#fffdf9', coral: '#ff9a85', brass: '#eabf5c',
  leaf: '#7cc48f', stem: '#8fcf8d', yellow: '#ffd35c', pink: '#ffb3c1', blue: '#8fb8ff', ink: '#23356b',
};
/** From the table towards the sun: high on the viewer's left, on the far side of the window. */
const SUN = new T.Vector3(-.86, .66, .56).normalize();
/** And towards the lamp that lights the shelf at night: overhead, a little to the left of the viewer. */
const LAMP = new T.Vector3(-.36, .8, .62).normalize(), FAR = 3400;

const matt = (color: T.ColorRepresentation, more: T.MeshLambertMaterialParameters = {}) => new T.MeshLambertMaterial({ color, ...more });
const box = (w: number, h: number, d: number, r = 2.5) => new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2) * .99);
const turn = (points: [number, number][], n = 40) => new T.LatheGeometry(points.map(([x, y]) => new T.Vector2(x, y)), n);
function mesh(g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) {
  const o = new T.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  return o;
}

/** Places fill from the middle outwards, on the second step first. Row 0 is the lowest step. More than fit stand on the table in front. */
export function placeOf(slot: number): { row: number; col: number } {
  const line = Math.floor(slot / COLS);
  return { row: [1, 2, 0, 3][line] ?? ROWS - 1 - line, col: [1, 2, 0, 3][slot % COLS] };
}
/** The other way round. */
export const slotOf = (row: number, col: number) => [2, 0, 1, 3][row] * COLS + [2, 0, 1, 3][col];
/** Where something stands. */
export function spotOf(slot: number) {
  const { row, col } = placeOf(slot);
  return new T.Vector3((col - (COLS - 1) / 2) * COL, row < 0 ? 0 : FIRST + row * RISE, ((ROWS - 1) / 2 - row) * GOING);
}

type XY = readonly number[];
/**
 * Which place someone means who lets go of a piece here. Most go by the pointer, which they put on the board or on what stands there;
 * others by the feet of the piece they hold. So both count, the pointer more. `spots` are the places on screen and `mm` is how big a millimetre is there.
 * The place it came `from` has to be nearer than others by a good bit, for whoever drags a piece wants it moved, and the one it is over
 * `now` is kept until another is clearly nearer. Null is well beside the shelf.
 */
export function placeUnder(pointer: XY, feet: XY, spots: XY[], mm: number, from: number, now: number | null): number | null {
  let best: number | null = null, least = Infinity;
  spots.forEach(([x, y], slot) => {
    const up = y - pointer[1], over = Math.max(0, up - .45 * RISE * mm, -up);       // on what stands there is as good as on the board
    const a = Math.hypot(pointer[0] - x, over) / mm, b = Math.hypot(feet[0] - x, feet[1] - y) / mm;
    if (Math.min(a, b) > COL * 1.3) return;
    const d = (1.4 * a + .6 * b) * (slot === from ? 1.7 : 1) + (slot === from ? 14 : 0) - (slot === now ? 14 : 0);
    if (d < least) { least = d; best = slot; }
  });
  return best;
}

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const dice = Float32Array.from({ length: 1 << 14 }, (_, i) => { const s = Math.sin(i * 127.1 + 11) * 43758.5453; return s - Math.floor(s); });
const noise = (x: number, y: number) => {          // smooth, from 0 to 1
  const at = (i: number, j: number) => dice[(i * 157 + j * 7919) & 16383];
  const i = Math.floor(x), j = Math.floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
};
/** Grain of a pale wood, running along u. Nearly white, so that the material gives the colour. */
function buildGrain() {
  const W = 512, H = 256, px = new Uint8Array(W * H * 4).fill(255);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / W, v = j / H, bend = v + .07 * noise(u * 2.2, v * 3) + .012 * noise(u * 9, v * 9);
    const ring = bend * 13 % 1, late = smooth(.35, .93, ring) * (1 - smooth(.93, 1, ring));      // each ring darkens slowly and ends sharply
    const fibre = noise(u * 26, v * 190), k = 1 - .085 * late * (.5 + noise(u * 3, v * 13)) - .05 * fibre - .035 * noise(u * 1.4, v * 2);
    const at = (j * W + i) * 4;
    px[at] = 255 * k ** .75; px[at + 1] = 255 * k ** 1.15; px[at + 2] = 255 * k ** 1.9;
  }
  const t = new T.DataTexture(px, W, H);
  t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.MirroredRepeatWrapping;
  t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
/** Lays the grain along the longest side, everywhere a different piece of it. `at` is where the plank goes, and `tone` how light it is. */
function sawn(g: T.BufferGeometry, seed: number, at = new T.Vector3(), tone = 1, along?: 'x' | 'y' | 'z') {
  const out = g.index ? g.toNonIndexed() : g, p = out.attributes.position, n = out.attributes.normal;
  out.computeBoundingBox();
  const size = out.boundingBox!.getSize(new T.Vector3()), long = along ?? (size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z');
  const uv = new Float32Array(p.count * 2), colour = new Float32Array(p.count * 3).fill(tone);
  for (let i = 0; i < p.count; i++) {
    const q = { x: p.getX(i), y: p.getY(i), z: p.getZ(i) }, a = { x: Math.abs(n.getX(i)), y: Math.abs(n.getY(i)), z: Math.abs(n.getZ(i)) };
    const [s, t] = (['x', 'y', 'z'] as const).filter(k => k !== long), flat = a[s] > a[t] ? q[t] : q[s];
    uv[i * 2] = (q[long] + seed * 137) / 420; uv[i * 2 + 1] = (flat + seed * 41) / 105;
  }
  out.setAttribute('uv', new T.BufferAttribute(uv, 2));
  out.setAttribute('color', new T.BufferAttribute(colour, 3));
  for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) out.deleteAttribute(k);
  out.clearGroups();
  return out.translate(at.x, at.y, at.z);
}
/** A closed outline with round corners. */
function rounded(points: number[][]) {
  const s = new T.Shape(), n = points.length;
  points.forEach(([x, y, r = 5], i) => {
    const to = ([a, b]: number[]) => { const d = Math.hypot(a - x, b - y), k = Math.min(r, d / 2) / d; return [x + (a - x) * k, y + (b - y) * k] as const; };
    const [ax, ay] = to(points[(i + n - 1) % n]), [bx, by] = to(points[(i + 1) % n]);
    if (i) s.lineTo(ax, ay); else s.moveTo(ax, ay);
    s.quadraticCurveTo(x, y, bx, by);
  });
  s.closePath();
  return s;
}

/** A little staircase to put things on. All in one mesh: two sides cut like stairs, two boards to a step, two rails behind. */
export function buildStairs(grain: T.Texture): T.Mesh {
  const parts: T.BufferGeometry[] = [], at = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  const half = TREAD / 2, front = (r: number) => ((ROWS - 1) / 2 - r) * GOING + half, under = (r: number) => FIRST + r * RISE - BOARD;
  for (let r = 0; r < ROWS; r++) for (const [i, z] of [front(r) - half / 2, front(r) - half * 1.5].entries())
    parts.push(sawn(box(WIDE, BOARD, half - 1, 3.2), r * 2 + i + 1, at(0, under(r) + BOARD / 2, z), [1, .965, .985, .95][(r * 3 + i * 2) % 4]));

  // Seen from the side: up the steps, down the back leg, and up again under the slope.
  const back = front(ROWS - 1) - TREAD + 5, steps: number[][] = [];
  for (let r = 0; r < ROWS; r++) steps.push([front(r) - 7, under(r), 1], [r < ROWS - 1 ? front(r + 1) - 7 : back, under(r), r < ROWS - 1 ? 6 : 1]);
  const slope = RISE / GOING, foot = front(0) - 78, inner = back + 24;
  const side = rounded([[front(0) - 7, 0, 3], ...steps, [back, 0, 3], [inner, 0, 3], [inner, (foot - inner) * slope, 14], [foot, 0, 4]]);
  for (const s of [-1, 1]) {
    const g = new T.ExtrudeGeometry(side, { depth: 10, bevelEnabled: true, bevelThickness: 1.4, bevelSize: 1.4, bevelOffset: -1.4, bevelSegments: 3, curveSegments: 10 });
    // Drawn in x and y; x becomes the depth.
    g.rotateY(-Math.PI / 2);
    parts.push(sawn(g, 11 + s, at(s * (WIDE / 2 - 24) + 5, 0, 0), .955, 'y'));
  }
  for (const [y, i] of [[70, 0], [under(3) - 16, 1]]) parts.push(sawn(box(WIDE - 52, 20, 9, 3), 15 + i, at(0, y, back + 7), .94));
  return mesh(mergeGeometries(parts), matt(COLOURS.wood, { map: grain, vertexColors: true }));
}

function leaf(long: number, wide: number, droop: number) {
  const s = new T.Shape().moveTo(0, 0).bezierCurveTo(wide * .75, long * .18, wide * .62, long * .72, 0, long).bezierCurveTo(-wide * .62, long * .72, -wide * .75, long * .18, 0, 0) as T.Shape;
  const g = new T.ShapeGeometry(s, 24), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / long, x = p.getX(i) / wide; p.setZ(i, long * (droop * y * y) + Math.abs(x) * wide * .22); p.setY(i, p.getY(i) * (1 - droop * .35 * y)); }
  g.computeVertexNormals();
  return g;
}

function turnedPetal(k: number) {
  const s = new T.SphereGeometry(1, 14, 18, -.62, 1.24, .12, Math.PI - .2).scale(11.5 * k, 17, 11.5 * k).translate(0, 15, 0), p = s.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = Math.max(0, p.getY(i) - 17) / 15; p.setX(i, p.getX(i) * (1 - .25 * y)); p.setZ(i, p.getZ(i) * (1 - .25 * y)); }
  s.computeVertexNormals();
  return s;
}


/** Tulips in a milk jug. */
function buildVase() {
  const both = { side: T.DoubleSide };
  const jug = new T.Group();
  jug.add(mesh(turn([[0, 0], [27, 0], [31, 4], [33, 30], [31, 58], [22, 80], [19, 92], [22, 104], [20, 104], [17, 92], [0, 88]], 56), matt(COLOURS.white)));
  const grip = mesh(new T.TorusGeometry(19, 4, 14, 40, Math.PI * 1.15), matt(COLOURS.white), 27, 66); grip.rotation.z = -Math.PI * .58; jug.add(grip);
  const green = matt(COLOURS.stem, both);
  const heads: [number, number, number, string][] = [[-34, 176, 8, COLOURS.coral], [-9, 206, -8, COLOURS.yellow], [21, 188, 14, COLOURS.pink], [40, 158, -6, COLOURS.coral], [4, 164, 26, COLOURS.yellow]];
  for (const [x, y, z, c] of heads) {
    const way = new T.QuadraticBezierCurve3(new T.Vector3(x * .1, 60, z * .1), new T.Vector3(x * .35, y * .74, z * .3), new T.Vector3(x, y, z));
    jug.add(mesh(new T.TubeGeometry(way, 24, 1.9, 10), green));
    const head = new T.Group(), petal = matt(c, both), t = way.getTangent(1);
    for (let i = 0; i < 6; i++) { const q = mesh(turnedPetal(i % 2 ? 1 : .94), petal); q.rotation.y = i * Math.PI / 3; head.add(q); }
    head.position.set(x, y - 2, z);
    head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), t);
    jug.add(head);
  }
  for (const [a, l, d] of [[.5, 118, .42], [2.5, 104, .55], [4.1, 112, .4], [5.4, 96, .6]]) { const f = mesh(leaf(l, 26, d), green, Math.sin(a) * 6, 84, Math.cos(a) * 6); f.rotation.y = a; jug.add(f); }
  return jug;
}
/** A glass of water with a slice of lemon. */
function buildGlass(mirror: T.Texture) {
  const g = new T.Group(), clear = (color: string, opacity: number, order: number, more: T.MeshStandardMaterialParameters = {}) => {
    const m = new T.MeshStandardMaterial({ color, opacity, transparent: true, depthWrite: false, roughness: .06, envMap: mirror, envMapIntensity: .5, ...more });
    return (s: T.BufferGeometry, y = 0) => { const o = new T.Mesh(s, m); o.position.y = y; o.renderOrder = order; g.add(o); return o; };
  };
  const water = clear('#86cfe8', .5, 5), top = clear('#d5f4fc', .7, 6), glass = clear('#bfe0ea', .24, 8), back = clear('#cfeaf2', .22, 4, { side: T.BackSide }), rim = clear('#ffffff', .85, 9);
  const wall = [[0, 0], [24, 0], [26, 2], [31.5, 98]] as [number, number][];
  back(turn(wall, 56));
  water(turn([[0, 7], [24.2, 7], [28, 68]], 56));
  top(new T.CircleGeometry(28, 48).rotateX(-Math.PI / 2), 68);
  const slice = new T.Group(), peel = mesh(new T.CylinderGeometry(17, 17, 4, 40).rotateX(Math.PI / 2), matt(COLOURS.yellow)), pulp = matt('#fff3b8');
  slice.add(peel);
  for (let i = 0; i < 8; i++) for (const z of [2.1, -2.1]) {
    const part = new T.Mesh(new T.CircleGeometry(13.6, 8, i * Math.PI / 4 + .07, Math.PI / 4 - .14), pulp);
    part.position.z = z; if (z < 0) part.rotation.y = Math.PI;
    slice.add(part);
  }
  slice.position.set(26, 94, 6); slice.rotation.set(.1, .5, .3);
  g.add(slice);
  glass(turn(wall, 56));
  rim(new T.TorusGeometry(31.5, .9, 10, 64).rotateX(Math.PI / 2), 98);
  glass(new T.CylinderGeometry(24.5, 23.5, 5, 48), 3);
  return g;
}
/** A notebook with a pen on it. */
function buildNotebook() {
  const g = new T.Group(), ink = matt(COLOURS.ink), brass = matt(COLOURS.brass);
  g.add(mesh(box(112, 2.4, 152, 1.2), matt(COLOURS.blue), 0, 1.2), mesh(box(106, 8, 147, 1), matt('#ffffff'), 1, 6), mesh(box(112, 2.4, 152, 1.2), matt(COLOURS.blue), 0, 10.8), mesh(box(6, 12, 152, 3), matt(COLOURS.blue), -54, 6));
  g.add(mesh(new T.BoxGeometry(4, .6, 152.5), matt(COLOURS.coral), 42, 12.2));
  const pen = new T.Group(), lathe = (p: [number, number][], m: T.Material) => pen.add(mesh(turn(p, 32).rotateZ(Math.PI / 2), m));
  lathe([[0, -70], [3.6, -69], [4.6, -60], [5, -20], [5.2, 6]], ink);
  lathe([[5.7, 6], [5.7, 10]], brass);
  lathe([[5.5, 10], [5.5, 58], [4.4, 66], [0, 68]], ink);
  pen.add(mesh(box(40, 1.6, 3, .8), brass, -38, 6.6));
  pen.position.set(-6, 18, 4); pen.rotation.y = .95;
  return g.add(pen);
}

/** Next to the shelf: on both sides where the window is wide, otherwise in front of it. The string of lights is there at night only. */
export function buildDecor(wide: boolean, mirror: T.Texture, soft: T.Texture) {
  const put = (o: T.Object3D, x: number, z: number, turned = 0, k = 1) => { o.position.set(x, 0, z); o.rotation.y = turned; o.scale.setScalar(k); return o; };
  const vase = buildVase(), glass = buildGlass(mirror), book = buildNotebook(), string = buildLights(wide, soft);
  const group = wide
    ? new T.Group().add(put(vase, -WIDE / 2 - 96, 20), put(glass, WIDE / 2 + 66, 24), put(book, WIDE / 2 + 116, 172, -.42, .92))
    : new T.Group().add(put(vase, -WIDE / 2 + 2, SHELF.front + 96, .4, .56), put(glass, WIDE / 2 - 2, SHELF.front + 92, 0, .84), put(book, 6, SHELF.front + 108, 1.32, .88));
  group.add(string);
  return { group, fade: string.fade };
}

/** The window is a square that just fits the round beam, so that the light always ends at its frame. */
const WINDOW = .7;
/** What the window lets through: panes with soft edges, and a branch outside. From numbers rather than a canvas, see glow() in stage.ts. */
export function buildBeam(): T.DataTexture {
  const N = 768, px = new Uint8Array(N * N * 4).fill(255), S = .0065;
  // Twigs reach in from the top right and from the left, each a stem with leaves on both sides.
  const leaves = [[.96, .97, 3.6, .46], [.99, .66, 3.95, .3], [.06, .5, .35, .3]].flatMap(([x, y, way, far], t) => Array.from({ length: 13 }, (_, i) => {
    const along = far * (i + .6) / 13, bend = way + .5 * along, lean = bend + (i === 12 ? 0 : (i % 2 ? .8 : -.8)) + .18 * Math.sin(i * 5.1 + t);
    const long = (.036 + .007 * Math.sin(i * 2.3 + t)) * (1 - .35 * i / 13);
    return { x: x + Math.cos(bend) * along + Math.cos(lean) * long, y: y + Math.sin(bend) * along + Math.sin(lean) * long, c: Math.cos(lean), s: Math.sin(lean), long, wide: long * .4 };
  }));
  const pane = (v: number, n: number, from: number, to: number, bar: number) => {
    const w = (to - from + bar) / n, i = Math.floor((v - from) / w), a = from + i * w, b = a + w - bar;
    return i < 0 || i >= n ? 0 : smooth(a, a + S * 2, v) * (1 - smooth(b - S * 2, b, v));
  };
  const at = (i: number) => ((i + .5) / N - .5) / WINDOW + .5, to = (v: number) => Math.min(N, Math.max(0, Math.round(((v - .5) * WINDOW + .5) * N)));
  const light = new Float32Array(N * N), bars = Array.from({ length: N }, (_, i) => pane(at(i), 3, .01, .99, .024));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) light[j * N + i] = bars[i] * bars[j];
  for (const l of leaves) for (let j = to(l.y - l.long * 1.4); j < to(l.y + l.long * 1.4); j++) for (let i = to(l.x - l.long * 1.4); i < to(l.x + l.long * 1.4); i++) {
    const dx = at(i) - l.x, dy = at(j) - l.y, u = (dx * l.c + dy * l.s) / l.long, v = (dy * l.c - dx * l.s) / l.wide / Math.max(.15, 1 - .35 * u);
    light[j * N + i] *= .18 + .82 * smooth(.8, 1.22, Math.hypot(u, v));
  }
  light.forEach((v, i) => px.fill(Math.round(255 * v), i * 4, i * 4 + 3));
  const t = new T.DataTexture(px, N, N);
  t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}


/** Where the two walls meet, and how far the left one, with the window, comes towards the viewer. */
const CORNER = new T.Vector3(-120, 0, -430), OPEN = .66;
const PANE = { left: -640, right: -46, low: 84, high: 940, across: 3, up: 4 };
/** What is outside, out of focus: a pale sky over a garden. */
function buildView() {
  const W = 160, H = 224, px = new Uint8Array(W * H * 4).fill(255);
  // Spots of leaves and light with soft edges, as a lens sees them: greener further down.
  const near = Array.from({ length: 90 }, (_, i) => ({ x: noise(i * 3.7, .5), y: noise(.5, i * 5.3) * .95, r: .05 + .12 * noise(i * 1.9, 7.5), c: ['#cdebc6', '#dcf3cd', '#bfe5c3', '#ecf8d8', '#fffae6'][i % 5] })).map(o => ({ ...o, c: [1, 3, 5].map(k => parseInt(o.c.slice(k, k + 2), 16)) }));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = i / W, y = j / H, up = smooth(.25, 1, y), c = [255 - 40 * up, 252 - 8 * up, 232 + 23 * up];
    for (const o of near) {
      const k = .5 * (1 - smooth(.45, 1.1, Math.hypot(x - o.x, (y - o.y) * 1.2) / o.r)) * (1 - smooth(.45, 1, o.y));
      if (k > 0) o.c.forEach((v, n) => { c[n] += (v - c[n]) * k; });
    }
    px.set(c, (j * W + i) * 4);
  }
  const t = new T.DataTexture(px, W, H);
  t.colorSpace = T.SRGBColorSpace; t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true;
  return t;
}
/** Along the wall behind the shelf. */
function buildLights(wide: boolean, soft: T.Texture) {
  const y = wide ? 404 : 496;
  return buildString(soft, [[10, 0], [370, 6], [735, -4], [1100, 8]].map(([x, up]) => new T.Vector3(CORNER.x + x, y + up, CORNER.z + 12)), 62);
}
function buildWindow(paper: T.Material, soft: T.Texture) {
  const g = new T.Group(), white = matt(COLOURS.white, { emissive: '#ffffff', emissiveIntensity: .1 }), { left, right, low, high, across, up } = PANE, w = right - left, h = high - low, x = (left + right) / 2, y = (low + high) / 2;
  const shape = new T.Shape().moveTo(-4000, 0).lineTo(0, 0).lineTo(0, 4000).lineTo(-4000, 4000) as T.Shape;
  shape.holes.push(new T.Path().moveTo(left, low).lineTo(left, high).lineTo(right, high).lineTo(right, low));
  const deep = 46, piece = (a: number, b: number, d: number, px: number, py: number, pz: number, r = 2) => g.add(mesh(box(a, b, d, r), white, px, py, pz));
  g.add(mesh(new T.ShapeGeometry(shape), paper));
  for (const s of [left + 9, right - 9]) piece(18, h, deep, s, y, -deep / 2);
  for (const s of [low + 9, high - 9]) piece(w, 18, deep, x, s, -deep / 2);
  for (let i = 1; i < across; i++) piece(11, h, 14, left + w * i / across, y, -30);
  for (let i = 1; i < up; i++) piece(w, 11, 14, x, low + h * i / up, -30);
  // Trim on the wall, and a sill.
  for (const s of [left - 13, right + 13]) piece(26, h + 40, 9, s, y, 4, 3);
  piece(w + 52, 30, 9, x, high + 14, 4, 3);
  piece(w + 84, 13, 44, x, low - 6, 14, 4);
  const garden = new T.Mesh(new T.PlaneGeometry(1700, 1900), new T.MeshBasicMaterial({ map: buildView() }));
  garden.position.set(x + 120, y + 200, -330);
  // The same place at night, over it when it is dark.
  const dark = buildNightView(soft);
  dark.position.copy(garden.position).setZ(-326);
  g.add(garden, dark);
  return { side: g, dark, white };
}
/**
 * A corner with a window, a table in it, and light. By day the sun comes through the window; at night there is a lamp over the shelf.
 * Matt things take this light only, so there is no `scene.environment`.
 */
export function buildRoom(soft: T.Texture) {
  const scene = new T.Scene(), beam = buildBeam(), paper = matt(COLOURS.wall);
  scene.background = new T.Color(COLOURS.wall);
  const wall = mesh(new T.PlaneGeometry(5000, 4000).translate(2500, 2000, 0), paper, CORNER.x, 0, CORNER.z);
  const { side, dark, white } = buildWindow(paper, soft);
  side.position.copy(CORNER);
  side.rotation.y = OPEN;
  side.traverse(o => { o.castShadow = false; });             // the beam knows the window already
  const deep = 1500, edge = SHELF.front + 215;
  const table = mesh(box(6000, 34, deep, 9), matt(COLOURS.table), 0, -17, edge - deep / 2);
  const under = mesh(new T.PlaneGeometry(6000, 900), matt('#e9d9c6'), 0, -480, edge - 60);
  const sky = new T.HemisphereLight(), sun = new T.SpotLight(0, 1, 0, .3, 0, 0);
  sun.castShadow = true;
  sun.target.position.set(0, 190, 0);
  sun.angle = Math.atan(1180 / FAR);
  sun.shadow.camera.near = FAR - 1500; sun.shadow.camera.far = FAR + 1500;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 2;
  sun.shadow.blurSamples = 8;
  sun.shadow.bias = -.0006;
  sun.shadow.normalBias = 1.2;
  wall.castShadow = under.castShadow = false;
  scene.add(wall, side, table, under, sky, sun, sun.target);
  // Puts the moon where it can be seen: between the title and the flowers, or next to the shelf.
  const at = dark.position.clone(), hang = (wide: boolean) => { dark.position.copy(at).add(wide ? new T.Vector3(-8, -541, 0) : new T.Vector3(204, -380, 0)); };
  /** `from` is where the light comes from. */
  const room = { scene, hang, sky, sun, beam, pool: buildPool(), dark, white, paper, from: new T.Vector3(), grain: buildGrain() };
  setLight(room);
  return room;
}
const mixed = (a: string, b: string, k: number) => new T.Color(a).lerp(new T.Color(b), k);
/** Everything from day, 0, to night, 1. `early` from 0 to 1 is how much of the light is still to come when the shelf opens. */
export function setLight({ scene, sky, sun, beam, pool, dark, white, paper, from }: ReturnType<typeof buildRoom>, night = 0, early = 0) {
  const lamp = night > .5, k = Math.abs(night * 2 - 1) * (1 - early);       // the sun is gone before the lamp comes on
  if (lamp) from.copy(LAMP); else from.copy(SUN).applyAxisAngle(new T.Vector3(0, 1, 0), -.16 * early);
  sun.position.copy(from).multiplyScalar(FAR).add(sun.target.position);
  sun.map = lamp ? pool : beam;
  sun.color.set(lamp ? '#ffe0b2' : '#ffe6b0');
  sun.intensity = (lamp ? 4.6 : 1.25) * k;
  sky.color.copy(mixed('#eef3ff', '#4f86dc', night)); sky.groundColor.copy(mixed('#ffe9d6', '#34437f', night));
  sky.intensity = 2.78 + (.78 - 2.78) * night - (.6 - .4 * night) * early;
  (scene.background as T.Color).copy(mixed(COLOURS.wall, '#1a2354', night));
  dark.fade(night);
  white.emissiveIntensity = .1 * (1 - night);
  paper.color.copy(mixed(COLOURS.wall, '#cdd2f2', night));                 // light blue turns green under a lamp
}
