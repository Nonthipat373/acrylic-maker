import * as T from 'three';
import { setPile } from './fabric';
import { buildRack } from './hanger';
import { Motion } from './motion';
import { cdOf, charmOf, Look, plushOf, standyOf } from './pieces';
import { FEW, puff } from './plush';
import { buildDecor, buildRoom, buildStairs, COL, COLOURS, placeOf, placeUnder, setLight, SHELF, shrink, spotOf } from './room';
import type { Insets, View } from './stage';
import { ROOM_FOR, type Kept } from './store';

interface Item {
  kept: Kept; look: Look;
  root: T.Group;            // stands in its place
  body: T.Group;            // the part that is let down into it
  motion: Motion;           // how it moves when it is touched
  w: number; h: number;     // on the shelf, in mm
  lift: number;             // from the board to where the root is
  at: number; move: 'drop' | 'out' | null;
  way: { from: T.Vector3; at: number } | null;      // to another place
}
const still = matchMedia('(prefers-reduced-motion: reduce)');
const DAWN = 1500, DUSK = 1100, FALL = 330, WALK = 300, YAW = .1;

/** The room with everything that was kept. Draws nothing itself: Stage shows it like any other view. */
export class Shelf implements View {
  readonly scene: T.Scene;
  readonly camera = new T.PerspectiveCamera(26, 1, 50, 9000);
  /** True once when shadows have to be worked out anew. */
  stale = true;
  /** Called whenever things have moved on screen. */
  moved: () => void = () => {};
  private room: ReturnType<typeof buildRoom>;
  private items = new Map<string, Item>();
  private leaving = new Set<Item>();    // off the shelf already, but still to be seen for a moment
  private decor: ReturnType<typeof buildDecor> & { wide: boolean } | null = null;
  private dawn = 0;
  private night = { is: 0, goal: 0 };
  private yaw = { is: 0, goal: 0 };
  private last = 0;
  private area = { w: 1, h: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } as Insets };
  private eye = { to: new T.Vector3(), far: 2000 };
  private held: { item: Item; dx: number; dy: number; x: number; y: number; z: number; feet: T.Vector2; slot: number | null } | null = null;
  private mark: T.Mesh;                 // where a held piece would go
  private brass = new T.MeshStandardMaterial({ color: COLOURS.brass, metalness: .75, roughness: .34 });
  private wood: T.MeshLambertMaterial;
  private pool: T.MeshBasicMaterial;

  constructor(private mirror: T.Texture, private soft: T.Texture, private redraw: () => void) {
    this.room = buildRoom(soft);
    this.scene = this.room.scene;
    this.brass.envMap = mirror; this.brass.envMapIntensity = .7;
    this.wood = new T.MeshLambertMaterial({ color: COLOURS.white });
    this.pool = new T.MeshBasicMaterial({ map: soft, color: '#8a5a3c', transparent: true, opacity: .42, depthWrite: false });
    // A soft round light on the board.
    this.mark = new T.Mesh(new T.PlaneGeometry(COL * 1.15, 84).rotateX(-Math.PI / 2).translate(0, .7, 0), new T.MeshBasicMaterial({ map: soft, color: COLOURS.coral, transparent: true, depthWrite: false }));
    this.mark.visible = false;
    this.scene.add(buildStairs(this.room.grain), this.mark);
  }

  get count() { return this.items.size; }
  get slots() { return [...this.items.values()].map(i => i.kept.slot); }
  get(id: string) { return this.items.get(id)?.kept; }
  /** Which piece stands in a place. */
  at(slot: number) { return [...this.items.values()].find(i => i.kept.slot === slot)?.kept; }

  /** Puts a piece in its place, or in place of the one with the same id. */
  put(kept: Kept, small: HTMLCanvasElement, falling = false) {
    this.take(kept.id);
    const item = this.make(kept, small);
    this.items.set(kept.id, item);
    item.root.position.copy(this.home(item));
    this.scene.add(item.root);
    if (falling && !still.matches) { this.fall(item, performance.now()); this.pose(item, item.at); }
    this.stale = true;
    this.redraw();
  }
  /** Lifts a piece off the shelf at once. */
  take(id: string) {
    const item = this.items.get(id);
    if (!item) return;
    if (this.held?.item === item) this.drop();
    this.items.delete(id);
    this.clear(item);
  }
  private clear(item: Item) {
    this.scene.remove(item.root);
    toss(item.root);
    item.look.dispose();
    this.stale = true;
  }
  remove(id: string) {
    const item = this.items.get(id);
    if (!item) return;
    this.items.delete(id);
    item.move = 'out'; item.at = still.matches ? -Infinity : performance.now();
    this.leaving.add(item);
    this.redraw();
  }
  /** Touches a piece at a point of the screen, or in its middle. It moves just as it does in the editor. */
  poke(id: string, at?: [number, number]) {
    const item = this.items.get(id);
    if (!item) return;
    const { root, motion, h, lift } = item, ray = new T.Raycaster(), middle = root.position.x;
    const touch = (x: number, y: number) => {
      ray.set(this.camera.position, this.fromScreen(x, y).sub(this.camera.position).normalize());
      return motion.touch(ray, [root], middle);
    };
    const [x, y] = this.onScreen(root.position.clone().add(new T.Vector3(0, h * .5 - lift, 0)));
    // Beside the piece, but still on its button: as if it was touched in the middle, from that side.
    const hit = at && touch(...at) || { push: at && at[0] > x ? -1 : 1, onCase: touch(x, y)?.onCase ?? true };
    motion.poke(hit.push, hit.onCase);
    this.stale = true;
    this.redraw();
  }
  /** Makes it night, or day again. */
  setNight(on: boolean, atOnce = false) {
    this.night.goal = +on;
    if (atOnce || still.matches) { this.night.is = +on; this.light(); }
    this.redraw();
  }
  /** Lights the room for the time it is. `early` is how much of the light is still to come. */
  private light(early = 0) {
    const night = this.night.is;
    setLight(this.room, night, early);
    this.decor?.fade(night * (1 - early));
    this.pool.color.set('#8a5a3c').lerp(new T.Color('#0c1033'), night);
    this.brass.envMapIntensity = .7 - .35 * night;
    for (const { look } of this.items.values()) this.dim(look);
    this.stale = true;
  }
  /** What shines does so by the light around it. */
  private dim(look: Look) {
    look.reflect(this.mirror, .62 - .34 * this.night.is);
    look.film.uniforms.strength.value = 1 - .3 * this.night.is;
  }
  /** Lets the sun come up, or the lamp come on. */
  rise() {
    this.dawn = still.matches ? 0 : performance.now();
    this.stale = true;
    this.redraw();
  }

  /** Gives pieces other places. They walk there from wherever they are. */
  move(to: Map<string, number>) {
    for (const [id, slot] of to) {
      const item = this.items.get(id);
      if (!item) continue;
      item.kept.slot = slot;
      item.way = { from: item.root.position.clone(), at: performance.now() };
    }
    this.stale = true;
    this.redraw();
  }
  /** Picks a piece up by the point of the screen it was touched at. By now the pointer has gone a little further. */
  grab(id: string, x: number, y: number, nowX: number, nowY: number) {
    const item = this.items.get(id);
    if (!item) return;
    this.finish(item);
    const [bx, by] = this.onScreen(this.home(item));
    this.held = { item, dx: bx - x, dy: by - y, x: nowX, y: nowY, z: item.root.position.z, feet: new T.Vector2(bx, by), slot: item.kept.slot };
    this.redraw();
  }
  /** Moves the held piece along and says over which place it is. */
  carry(x: number, y: number): number | null {
    const h = this.held;
    if (!h) return null;
    h.x = x; h.y = y;
    const spots = Array.from({ length: ROOM_FOR }, (_, slot) => this.onScreen(spotOf(slot)));
    h.slot = placeUnder([x, y], [x + h.dx, y + h.dy], spots, this.scale, h.item.kept.slot, h.slot);
    this.redraw();
    return h.slot;
  }
  /** Lets go of the held piece, which goes back unless it is moved. */
  drop() {
    const h = this.held;
    if (!h) return;
    this.held = null;
    this.mark.visible = false;
    this.move(new Map([[h.item.kept.id, h.item.kept.slot]]));
  }
  /** Keeps the held piece just in front of the place it would go to, leaning towards the finger; over no place it is right under it. */
  private follow(dt: number): boolean {
    const { item, x, y, dx, dy, slot, z, feet } = this.held!, near = (tau: number) => still.matches ? 1 : 1 - Math.exp(-dt / tau);
    const spot = slot === null ? null : spotOf(slot), depth = (spot ?? this.home(item)).z + 26, goal = new T.Vector2(x + dx, y + dy);
    if (spot) goal.lerp(new T.Vector2(...this.onScreen(spot)), .65);
    if (feet.lerp(goal, near(40)).distanceTo(goal) < .5) feet.copy(goal);
    this.held!.z = Math.abs(depth - z) < .5 ? depth : z + (depth - z) * near(60);
    const from = this.camera.position, way = this.fromScreen(feet.x, feet.y).sub(from), p = item.root.position;
    p.copy(from).addScaledVector(way, (this.held!.z - from.z) / way.z);
    p.y = Math.max(spot?.y ?? 0, p.y) + item.lift + 7;            // never into the board
    this.mark.visible = !!spot;
    if (spot) this.mark.position.copy(spot);
    return this.held!.z !== depth || !feet.equals(goal);
  }
  private home(i: Item) { return spotOf(i.kept.slot).add(new T.Vector3(0, i.lift, 2)); }

  private make(kept: Kept, small: HTMLCanvasElement): Item {
    const look = new Look(true), { build: b } = kept, root = new T.Group();
    const figure = new T.Group(), motion = new Motion(figure);
    let body = figure, w = 1, h = 1, d = 0, base = 0;
    this.dim(look);
    look.setMetal(kept.metal, kept.cord);
    look.film.uniforms.mode.value = kept.finish === 'holo' ? 1 : 2;
    look.edge.opacity = .4;
    if (b.kind === 'cd') look.setCover(small, b.card); else look.setArt(small);
    if (b.kind === 'standy') {
      const s = standyOf(look, b.shape, b.base, b.thickness);
      figure.add(s.figure);
      root.add(s.foot);
      base = b.thickness; w = Math.max(b.shape.width, b.base.w); h = b.shape.height + base; d = b.base.d;
    } else if (b.kind === 'plush') {
      const p = puff(b.shape.outline, b.puff, FEW);
      setPile(look.fabric, b.fabric, .45);
      look.fabric.uniforms.light.value = this.room.from;
      figure.add(plushOf(look, b.shape, p).figure);
      motion.doll = { size: Math.max(b.shape.width, b.shape.height), uniforms: look.fabric.uniforms, landed: true, push: new T.Vector3() };
      w = b.shape.width; h = b.shape.height; d = p.depth * 2;
    } else {
      const c = b.kind === 'charm' ? charmOf(look, b.shape, b.thickness, b.hanger) : cdOf(look, b.width, b.hanger);
      figure.add(c.figure);
      motion.charm = { body: c.body, lean: 'lean' in c ? c.lean : 0 };
      if ('lid' in c) motion.lid = { group: c.lid, open: 0, goal: 0, at: 0 };
      motion.step(0);
      // On a little stand of its own, which goes wherever the piece goes.
      const hook = 7 - c.low, rack = buildRack(0, hook, this.brass, this.wood);
      figure.position.y = hook;
      body = new T.Group().add(rack, figure);
      body.position.z = 17;
      w = Math.max(38, c.reach * 2); h = hook + 9; d = 56;
    }
    root.traverse(o => { if (o.userData.film) o.visible = kept.finish !== 'clear'; });
    figure.traverse(o => { if (o.userData.film) o.visible = kept.finish !== 'clear'; });
    // Print and cover lie in the shade like everything else here.
    figure.traverse(o => { if (o instanceof T.Mesh && (o.material === look.print || o.material === look.cover || o.material === look.paper || o.material === look.tray)) o.receiveShadow = true; });
    const k = shrink(w, h, d);
    const shade = new T.Mesh(new T.PlaneGeometry(w * 1.2, Math.max(26, d * 1.3)).rotateX(-Math.PI / 2), this.pool);
    shade.position.y = .4 - base;
    shade.renderOrder = -1;
    root.add(shade, body);
    root.scale.setScalar(k);
    return { kept, look, root, body, motion, w: w * k, h: h * k, lift: base * k, at: 0, move: null, way: null };
  }

  resize(w: number, h: number, insets: Insets) {
    this.area = { w, h, insets };
    const wide = this.wide;
    if (this.decor?.wide !== wide) {
      if (this.decor) { this.scene.remove(this.decor.group); toss(this.decor.group); }
      this.decor = { wide, ...buildDecor(wide, this.mirror, this.soft) };
      this.scene.add(this.decor.group);
      this.room.hang(wide);
      this.light();
    }
    this.fit();
    this.aim();
  }
  private get free() {
    const { w, h, insets: i } = this.area;
    return { w: Math.max(120, w - i.left - i.right), h: Math.max(120, h - i.top - i.bottom) };
  }
  private get wide() { return this.free.w > this.free.h * 1.2; }
  /** Pixels to a millimetre in the middle of the shelf. */
  private get scale() { return this.area.h / 2 / Math.tan(this.camera.fov * Math.PI / 360) / this.eye.far; }
  private look(yaw: number) { return new T.Vector3(Math.sin(yaw), .3, Math.cos(yaw)).normalize(); }

  /** Comes as close as it can with all of the shelf in the space that is free. */
  private fit() {
    const free = this.free, { eye } = this, half = SHELF.width / 2 + 12, focal = this.area.h / 2 / Math.tan(this.camera.fov * Math.PI / 360);
    const corners = [-half, half].flatMap(x => [[x, 0, SHELF.front + (this.wide ? 40 : 130)], [x, SHELF.top + 14, -SHELF.front]]).map(p => new T.Vector3(...p as [number, number, number]));
    const back = this.look(YAW), right = new T.Vector3(0, 1, 0).cross(back).normalize(), up = back.clone().cross(right);
    eye.to.set(0, SHELF.top / 2, 0);
    for (let n = 0; n < 12; n++) {
      const seen = corners.map(c => { const d = c.clone().sub(eye.to), k = focal / (eye.far - d.dot(back)); return [d.dot(right) * k, d.dot(up) * k]; });
      const [l, r] = [Math.min, Math.max].map(f => f(...seen.map(p => p[0]))), [b, t] = [Math.min, Math.max].map(f => f(...seen.map(p => p[1])));
      eye.to.addScaledVector(right, (l + r) / 2 * eye.far / focal).addScaledVector(up, (b + t) / 2 * eye.far / focal);
      eye.far *= Math.max((r - l) / free.w, (t - b) / free.h);
    }
  }
  private aim() {
    const { w, h, insets: i } = this.area, { to, far } = this.eye, c = this.camera;
    c.aspect = w / h;
    c.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);
    c.position.copy(this.look(YAW + this.yaw.is)).multiplyScalar(far).add(to);
    c.lookAt(to);
    c.updateMatrixWorld();
    this.moved();
  }

  /** Turns the view a little. In pixels. */
  drag(dx: number, direct = false) {
    this.yaw.goal = T.MathUtils.clamp(this.yaw.goal - dx / this.area.w * 1.1, -.5, .42);
    if (direct || still.matches) this.yaw.is = this.yaw.goal;
    this.redraw();
  }

  private onScreen(p: T.Vector3): [number, number] {
    const q = p.clone().project(this.camera);
    return [(q.x + 1) / 2 * this.area.w, (1 - q.y) / 2 * this.area.h];
  }
  private fromScreen(x: number, y: number) { return new T.Vector3(x / this.area.w * 2 - 1, 1 - y / this.area.h * 2, .5).unproject(this.camera); }
  /** Where a piece is on screen, in pixels. */
  boxOf(id: string) {
    const i = this.items.get(id);
    if (!i) return null;
    const half = Math.max(24, i.w / 2 + 3), at = (x: number, y: number) => this.onScreen(i.root.position.clone().add(new T.Vector3(x, y - i.lift, 0)));
    const [left, top] = at(-half, i.h + 2), [right, bottom] = at(half, -2);
    return { left, top, right, bottom };
  }
  /** Reading order: from the top left. */
  get order() {
    const place = (i: Item) => { const { row, col } = placeOf(i.kept.slot); return col - row * 100; };
    return [...this.items.values()].sort((a, b) => place(a) - place(b)).map(i => i.kept);
  }

  /** Moves everything on to `now`. True while something is still on its way. */
  step(now: number): boolean {
    const dt = Math.min(50, now - this.last), { yaw } = this;
    this.last = now;
    let busy = false;
    if (Math.abs(yaw.goal - yaw.is) < .0004) yaw.is = yaw.goal;
    else { yaw.is += (yaw.goal - yaw.is) * (1 - Math.exp(-dt / 75)); busy = true; }
    const { night } = this;
    if (this.dawn || night.is !== night.goal) {
      const t = this.dawn ? Math.min(1, Math.max(0, (now - this.dawn) / DAWN)) : 1, way = night.goal - night.is;
      night.is += Math.sign(way) * Math.min(Math.abs(way), dt / DUSK);
      this.light((1 - t) ** 3);
      if (t === 1) this.dawn = 0;
      busy = true;
    }
    for (const i of [...this.leaving, ...this.items.values()]) {
      if (i.move) { this.pose(i, now); busy = this.stale = true; }
      if (i.way) { this.walk(i, now); busy = this.stale = true; }
      if (i.motion.busy) { i.motion.step(now); busy = this.stale = true; }
    }
    if (this.held) { this.stale = true; busy = this.follow(dt) || busy; }
    this.aim();
    return busy;
  }

  private walk(i: Item, now: number) {
    const t = still.matches ? 1 : Math.min(1, Math.max(0, (now - i.way!.at) / WALK)), hop = Math.sin(Math.PI * t) * Math.min(22, i.way!.from.distanceTo(this.home(i)) * .4);
    i.root.position.copy(i.way!.from).lerp(this.home(i), 1 - (1 - t) ** 3).add(new T.Vector3(0, hop, hop));
    if (t < 1) return;
    i.way = null;
    if (!still.matches) i.motion.land(now);          // moves a little as it arrives
  }
  private fall(i: Item, now: number) {
    i.move = 'drop'; i.at = now;
    i.motion.land(now + FALL);
  }
  private pose(i: Item, now: number) {
    const t = Math.max(0, now - i.at);
    if (i.move === 'out') {
      const k = Math.min(1, t / 260);
      for (const c of i.root.children) c.scale.setScalar(Math.max(.001, 1 - k * k));
      if (k === 1) { this.leaving.delete(i); this.clear(i); }
      return;
    }
    const k = Math.min(1, t / FALL);
    i.body.position.y = (1 - k * k) * 40;
    if (k === 1) i.move = null;
  }
  /** Ends whatever a piece is doing. */
  private finish(i: Item) {
    i.move = null;
    i.body.position.y = 0;
    i.motion.rest(); i.motion.step(0);
    if (i.way) { i.way = null; i.root.position.copy(this.home(i)); }
  }

  /** Gives memory on the graphics card back while nobody looks. It fills again by itself. A phone needs it for cutting out pictures. */
  rest() {
    this.drop();
    for (const { look } of this.items.values()) { look.texture?.dispose(); look.cover.map?.dispose(); }
    const { shadow } = this.room.sun;
    shadow.dispose();
    shadow.map = shadow.mapPass = null;
  }

  /** Everything at rest, for a picture of its own size. */
  pictureSize(): [number, number] { return this.wide ? [1800, 1180] : [1200, 1500]; }
  settle() {
    this.drop();
    for (const i of this.items.values()) { i.motion.arrive(); this.finish(i); }
    for (const i of this.leaving) this.pose(i, Infinity);
    this.dawn = 0;
    this.night.is = this.night.goal;
    this.light();
    this.stale = true;
  }
}

function toss(o: T.Object3D) {
  o.traverse(m => {
    if (!(m instanceof T.Mesh || m instanceof T.Points)) return;
    m.geometry.dispose();
    m.customDepthMaterial?.dispose();
    if (m instanceof T.InstancedMesh) m.dispose();
  });
}
