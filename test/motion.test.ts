import * as T from 'three';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Kept } from '../src/store';

// Everything here but drawing works without a browser.
let calm = false, clock = 0;
vi.stubGlobal('matchMedia', () => ({ get matches() { return calm; } }));
vi.stubGlobal('document', { createElement: () => picture(0, 0) });
vi.spyOn(performance, 'now').mockImplementation(() => clock);
const picture = (width: number, height: number) => ({ width, height, getContext: () => ({ drawImage() {} }) }) as unknown as HTMLCanvasElement;
const { Shelf } = await import('../src/shelf');
const { Motion } = await import('../src/motion');

const outline: [number, number][] = [[-20, 0], [20, 0], [20, 60], [-20, 60]], piece = { outline, art: { x: -20, y: 60, w: 40, h: 60 }, width: 40, height: 60, centroid: [0, 30] as [number, number], bridged: false };
const hung = { ...piece, outline: outline.map(([x, y]) => [x, y - 64] as [number, number]).concat([[0, 5]]), art: { ...piece.art, y: -4 }, centroid: [2, -30] as [number, number], hole: 1.75 };
const builds = {
  standy: { kind: 'standy', shape: { ...piece, tabWidth: 20 }, base: { shape: 'circle', w: 60, d: 60, r: 30, slotW: 20, slotD: 3 }, thickness: 3 },
  charm: { kind: 'charm', shape: hung, thickness: 3, hanger: 'ring' },
  cd: { kind: 'cd', width: 50, hanger: 'ring', card: '#fff' },
  plush: { kind: 'plush', shape: piece, puff: .6, fabric: 'smooth' },
} as unknown as Record<string, Kept['build']>;
const kinds = Object.keys(builds);

function shelfWith(kind: string) {
  const shelf = new Shelf(new T.Texture(), new T.Texture(), () => {});
  shelf.resize(1200, 800, { top: 0, right: 0, bottom: 80, left: 0 });
  shelf.put({ id: 'a', v: 1, at: 1, slot: 5, name: '', build: builds[kind], metal: { name: '', color: '#fff', metalness: 1, roughness: .2 }, cord: '#fff', finish: 'clear', settings: {}, small: null! } as unknown as Kept, picture(40, 60));
  const item = (shelf as any).items.get('a') as { root: T.Group; motion: { figure: T.Group; busy: boolean; doll: { uniforms: any } | null } }, { figure, doll } = item.motion;
  const moves = new Set<T.Object3D>(), rest: T.Object3D[] = [];
  figure.traverse(o => { moves.add(o); });
  item.root.traverse(o => { if (!moves.has(o)) rest.push(o); });
  // Where a point on each part is, in mm. The point is off centre, so that turning shows as well.
  const at = (l: Iterable<T.Object3D>) => { item.root.updateWorldMatrix(true, true); return [...l].flatMap(o => new T.Vector3(20, 60, 0).applyMatrix4(o.matrixWorld).toArray()); };
  const box = shelf.boxOf('a')!;
  return {
    shelf, item, box, middle: [(box.left + box.right) / 2, (box.top + box.bottom) / 2] as [number, number],
    /** What stays, what moves, and where the piece touches or hangs from what holds it. */
    stand: () => at(rest), figure: () => [...at(moves), ...(doll ? doll.uniforms.press.value.toArray() : [])], foot: () => figure.getWorldPosition(new T.Vector3()).toArray(),
    run(ms: number, each = () => {}) { for (const end = clock + ms; clock < end;) { clock += 16; shelf.step(clock); each(); } },
  };
}
const far = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
beforeEach(() => { calm = false; clock = 1000; });

test.each(kinds)('%s: a click on the shelf moves the piece and nothing else', kind => {
  const s = shelfWith(kind);
  s.run(100);
  const stand = s.stand(), figure = s.figure(), foot = s.foot();
  expect(stand.length).toBeGreaterThan(3);
  s.shelf.poke('a', s.middle);
  let most = 0;
  s.run(8000, () => {
    most = Math.max(most, far(s.figure(), figure));
    expect(s.stand()).toEqual(stand);          // not lifted, and neither is what it stands on or hangs from
    expect(s.foot()).toEqual(foot);
  });
  expect(most).toBeGreaterThan(2);
  expect(s.item.motion.busy).toBe(false);
  if (kind !== 'cd') expect(far(s.figure(), figure)).toBeLessThan(.1);
  else {                                       // open now; another click shuts it
    expect(far(s.figure(), figure)).toBeGreaterThan(20);
    s.shelf.poke('a', s.middle); s.run(8000);
    expect(far(s.figure(), figure)).toBeLessThan(.1);
  }
});

test('it gives way to the side it was not touched from', () => {
  for (const [side, way] of [[-8, 1], [8, -1]]) {
    const s = shelfWith('charm');
    s.shelf.poke('a', [s.middle[0] + side, s.middle[1]]);
    s.run(120);
    expect(Math.sign(s.item.motion.figure.rotation.z)).toBe(way);
  }
});

test.each(kinds)('%s: the keyboard and a click beside the piece move it too', kind => {
  for (const at of [undefined, [0, 0] as [number, number]]) {
    const s = shelfWith(kind), stand = s.stand(), before = s.figure();
    s.shelf.poke('a', at); s.run(80);
    expect(far(s.figure(), before)).toBeGreaterThan(1);
    expect(s.stand()).toEqual(stand);
  }
});

test('with less motion asked for, only the CD case does something: it is open at once', () => {
  calm = true;
  for (const kind of kinds) {
    const s = shelfWith(kind), before = s.figure();
    s.shelf.poke('a', s.middle);
    expect(s.item.motion.busy).toBe(false);
    if (kind === 'cd') expect(far(s.figure(), before)).toBeGreaterThan(20); else expect(far(s.figure(), before)).toBeLessThan(1e-9);
  }
});

test('what a standy was doing does not set the charm swinging that takes its place', () => {
  for (const start of [(m: InstanceType<typeof Motion>) => m.land(clock), (m: InstanceType<typeof Motion>) => { m.poke(); }]) {
    const motion = new Motion(new T.Group());
    start(motion);
    clock += 100; motion.step(clock);
    motion.charm = { body: new T.Group(), lean: 0 };
    for (let i = 0; i < 20; i++) { clock += 16; motion.step(clock); expect(motion.figure.rotation.z).toBe(0); }
    expect(motion.busy).toBe(false);
  }
});

test('night falls and day comes back, and a picture does not wait for it', () => {
  const s = shelfWith('plush'), { scene } = s.shelf, look = () => { const l: string[] = []; scene.traverse(o => { if (o instanceof T.Light) l.push(`${o.color.getHexString()} ${o.intensity.toFixed(4)} ${o.position.toArray().map(Math.round)}`); }); return [...l, (scene.background as T.Color).getHexString()].join(); };
  const lamps = () => { let n = 0; scene.traverseVisible(o => { if (o instanceof T.Points || o instanceof T.Sprite) n++; }); return n; };
  const day = look();
  expect(lamps()).toBe(0);
  s.shelf.setNight(true);
  s.run(200); expect(look()).not.toBe(day);
  s.run(3000); const night = look();
  expect(night).not.toBe(day); expect(lamps()).toBeGreaterThan(2);
  expect(s.shelf.step(clock += 16), 'and then it is still').toBe(false);
  s.shelf.setNight(false); s.run(3000);
  expect(look()).toBe(day); expect(lamps()).toBe(0);
  s.shelf.setNight(true); s.run(100); s.shelf.settle();
  expect(look()).toBe(night);
  calm = true; s.shelf.setNight(false); expect(look()).toBe(day);
});

test('a picture shows everything at rest', () => {
  for (const kind of kinds) {
    const s = shelfWith(kind), before = s.figure();
    s.shelf.poke('a', s.middle); s.run(100); s.shelf.settle();
    expect(s.item.motion.busy).toBe(false);
    if (kind !== 'cd') expect(far(s.figure(), before)).toBeLessThan(1e-9);
  }
});
