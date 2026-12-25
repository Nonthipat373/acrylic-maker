import * as T from 'three';

/** What is only there at night: another view from the window and a string of little lights. Both can be faded in. */

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const rnd = (i: number) => { const s = Math.sin(i * 91.7 + 4.1) * 43758.5453; return s - Math.floor(s); };

/** A picture from numbers, `x` and `y` from 0 to 1. The last of the four is how much covers what is behind. */
function painted(W: number, H: number, colour: (x: number, y: number) => number[]) {
  const px = new Uint8Array(W * H * 4).fill(255);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) px.set(colour((i + .5) / W, (j + .5) / H), (j * W + i) * 4);
  const t = new T.DataTexture(px, W, H);
  t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true;
  return t;
}
/** The light of the lamp overhead: brightest on the shelf, and gone before it reaches the corners of the picture. */
export const buildPool = () => painted(128, 128, (x, y) => { const v = 1 - smooth(.03, .27, Math.hypot(x - .5, y - .5)); return [255 * v, 255 * v * (.88 + .12 * v), 255 * v * (.66 + .34 * v), 255]; });

/** Dots of `size` mm. A three.js point is smaller than it says by how far the shelf's camera is zoomed in. */
const ZOOM = 1 / Math.tan(13 * Math.PI / 180);
const points = (at: T.Vector3[], size: number, map: T.Texture, color: string, tints?: number[][]) => {
  const g = new T.BufferGeometry().setFromPoints(at);
  if (tints) g.setAttribute('color', new T.Float32BufferAttribute(tints.flat(), 3));
  const p = new T.Points(g, new T.PointsMaterial({ map, color, size: size * ZOOM, vertexColors: !!tints, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  p.frustumCulled = false;
  return p;
};
const glow = (map: T.Texture, color: string, size: number) => new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
/** A group that can be shown by as much as `k`, from 0 to 1. `full` in a mesh's data is its opacity when it is all there. */
const fading = (g: T.Group) => Object.assign(g, {
  fade(k: number) {
    g.visible = k > 0;
    g.traverse(m => { if (m instanceof T.Mesh || m instanceof T.Points) (m.material as T.Material).opacity = k * (m.userData.full ?? 1); });
  },
});
const full = <O extends T.Object3D>(o: O, opacity: number) => { o.userData.full = opacity; return o; };

/** Night over the houses beyond the garden: a moon, some stars, and windows that are still lit, out of focus. In mm around the moon. */
export function buildNightView(soft: T.Texture) {
  const W = 2600, H = 2400, HORIZON = -190;
  const sky = painted(130, 120, (x, y) => {
    const X = (x - .5) * W, up = smooth(HORIZON - 40, 900, (y - .5) * H), tops = HORIZON + 34 * Math.sin(X * .011) * Math.sin(X * .0041 + 1) + 14 * Math.sin(X * .036), dark = 1 - smooth(tops - 22, tops + 22, (y - .5) * H);
    return [[70, 20], [84, 30], [160, 84]].map(([low, high], n) => { const c = low + (high - low) * up; return c + ([17, 23, 52][n] - c) * dark; }).concat(255);
  });
  sky.colorSpace = T.SRGBColorSpace;
  const at = (i: number, low: number, high: number, z: number) => new T.Vector3((rnd(i) - .5) * 1900, low + (high - low) * rnd(i + 300), z), many = <V>(n: number, f: (i: number) => V) => Array.from({ length: n }, (_, i) => f(i));
  const disc = painted(64, 64, (x, y) => { const r = Math.hypot(x - .5, y - .5) * 2; return [255, 255, 255, 255 * (1 - smooth(.86, .98, r)) * (.8 + .2 * smooth(.5, .9, r))]; });
  const crescent = new T.Shape().absarc(0, 0, 42, -.95, Math.PI + .35, false) as T.Shape;
  const [a, b] = [-.95, Math.PI + .35].map(w => new T.Vector2(Math.cos(w) * 42, Math.sin(w) * 42)), mid = a.clone().add(b).multiplyScalar(.5), half = a.distanceTo(b) / 2, out = mid.clone().normalize().multiplyScalar(-1);
  const c = mid.clone().addScaledVector(out, -half * .28), r = c.distanceTo(a);
  crescent.absarc(c.x, c.y, r, Math.atan2(b.y - c.y, b.x - c.x), Math.atan2(a.y - c.y, a.x - c.x), true);
  const g = new T.Group();
  g.add(new T.Mesh(new T.PlaneGeometry(W, H), new T.MeshBasicMaterial({ map: sky, transparent: true, depthWrite: false })),
    points(many(170, i => at(i, HORIZON + 50, 1000, 2)), 13, soft, '#dfe6ff', many(150, i => many(3, () => .25 + .75 * rnd(i + 900) ** 2))),
    ...[26, 40, 62].map((size, s) => full(points(many(26, i => at(i + s * 50 + 40, HORIZON - 210, HORIZON + 6, 3 + s)), size, disc, '#ffffff', many(26, i => new T.Color(['#ffc46b', '#ff9d6a', '#ffe0a3', '#8fb0ff'][(i + s) % 7 > 5 ? 3 : i % 3]).toArray())), .5 - .1 * s)),
    full(glow(soft, '#7f98ff', 620), .28), full(glow(soft, '#cfd8ff', 210), .34),
    new T.Mesh(new T.ShapeGeometry(crescent, 40).rotateZ(-1.75), new T.MeshBasicMaterial({ color: '#fff4cf', transparent: true, depthWrite: false })));
  g.children.forEach((o, i) => { o.renderOrder = i - 20; });          // from the sky forward, and all of it behind the room
  return fading(g);
}

/** Little lights on a wire along a wall, in bows from nail to nail. */
export function buildString(soft: T.Texture, nails: T.Vector3[], sag: number, gap = 44) {
  const g = new T.Group(), bulbs: T.Vector3[] = [], wire = new T.MeshBasicMaterial({ color: '#141a3d', transparent: true });
  for (let i = 1; i < nails.length; i++) {
    const [a, b] = [nails[i - 1], nails[i]], at = (t: number) => a.clone().lerp(b, t).add(new T.Vector3(0, -sag * 4 * t * (1 - t), 0)), n = Math.round(a.distanceTo(b) / gap);
    g.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(Array.from({ length: 17 }, (_, k) => at(k / 16))), 40, 1, 5), wire));
    for (let k = 0; k < n; k++) bulbs.push(at((k + .5) / n).add(new T.Vector3(0, -7, 3)));
  }
  const bulb = new T.InstancedMesh(new T.SphereGeometry(4.4, 12, 10).scale(1, 1.3, 1), new T.MeshBasicMaterial({ color: '#fff3d6', transparent: true }), bulbs.length);
  bulbs.forEach((p, i) => bulb.setMatrixAt(i, new T.Matrix4().makeTranslation(p)));
  bulb.frustumCulled = false;
  g.add(bulb, full(points(bulbs, 58, soft, '#ff9c3f'), .55));
  return fading(g);
}
