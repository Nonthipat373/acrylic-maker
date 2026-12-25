import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildCase, LID, LUG } from './cdcase';
import { setPile, type Fabric } from './fabric';
import type { Finish } from './finish';
import type { Base, Charm, Piece, Standy } from './geometry';
import { buildHanger, buildRack, type Hanger, type Metal } from './hanger';
import { Motion } from './motion';
import type { Paper } from './palette';
import { cdOf, charmOf, Look, plushOf, standyOf } from './pieces';
import type { Puffed } from './plush';

export interface Insets { top: number; right: number; bottom: number; left: number }
/** Something else to look at in the same window, like the shelf. */
export interface View {
  scene: T.Scene; camera: T.PerspectiveCamera; stale: boolean;
  resize(w: number, h: number, insets: Insets): void;
  step(now: number): boolean;
  settle(): void;
  pictureSize(): [number, number];
}
const DROP = 420;
const still = matchMedia('(prefers-reduced-motion: reduce)');

export class Stage {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(28, 1, 10, 5000);
  private controls: OrbitControls;
  private figure = new T.Group();
  private foot = new T.Group();
  private light = new T.DirectionalLight(0xffffff, 2.2);
  private ground: T.Mesh<T.PlaneGeometry, T.ShadowMaterial>;
  private pool: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  private casts: { mesh: T.Mesh; of: T.Object3D }[] = [];
  private haze = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true });
  private finish: Finish = 'clear';
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private low = 0;                  // lowest and highest point to keep in view
  private high = 0;
  private reach = 1;
  private front = 1;                // how far it comes towards the viewer
  private middle = 0;               // left-right centre of what is in view
  private floor = 0;
  private aim = new T.Vector3();    // from the ground towards the light
  private motion = new Motion(this.figure);
  private wide = 0;                 // of a CD case, without its lid
  private skin: T.Mesh<T.InstancedBufferGeometry> | null = null;
  private drop = 0;
  private queued = false;
  private view: View | null = null;
  readonly mirror: T.Texture;           // what shiny things reflect
  readonly soft = glow();

  private look = new Look();
  private rack = new T.MeshStandardMaterial({ color: 0xe9ecf3, roughness: .38, envMapIntensity: .55 });

  constructor(private canvas: HTMLCanvasElement) {
    const r = this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.toneMapping = T.NoToneMapping;
    r.debug.checkShaderErrors = import.meta.env.DEV;   // checking makes the page wait for the graphics card
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.VSMShadowMap;
    this.scene.environment = this.mirror = new T.PMREMGenerator(r).fromScene(new RoomEnvironment(), .03).texture;
    const plane = () => new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.ground = new T.Mesh(plane(), new T.ShadowMaterial({ opacity: .3 }));
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -2;
    this.pool = new T.Mesh(plane(), new T.MeshBasicMaterial({ map: this.soft, transparent: true, depthWrite: false }));
    this.pool.renderOrder = -3;
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.radius = 5;
    this.light.shadow.blurSamples = 16;
    this.light.shadow.bias = -.004;
    this.scene.add(this.pool, this.ground, this.light, this.light.target, this.figure, this.foot);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = Math.PI / 2 - .02;
    this.controls.addEventListener('change', () => this.draw());
    this.listenForPokes();
    canvas.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return this.poke(); }
      const turn = { ArrowLeft: -.15, ArrowRight: .15 }[e.key];
      if (!turn) return;
      e.preventDefault();
      this.camera.position.sub(this.controls.target).applyAxisAngle(new T.Vector3(0, 1, 0), turn).add(this.controls.target);
      this.controls.update();
    });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    setTimeout(() => this.warmUp(), 600);
  }

  /** Prepares the shaders of the other kinds in the background, so switching to them does not stutter. */
  private warmUp() {
    const blank = document.createElement('canvas');
    blank.width = blank.height = 1;
    const { look } = this;
    if (!look.cover.map) this.setCover(blank, '#fff');
    const all = new T.Group().add(buildCase(50, look.case).body, buildHanger('strap', 3, look.metal, look.cord).group, buildRack(-90, 0, this.rack), new T.Mesh(new T.PlaneGeometry(), look.fabric));
    void this.renderer.compileAsync(all, this.camera, this.scene).catch(() => {}).then(() => all.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose(); }));
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.view?.resize(w, h, this.insets);
    this.frame();
  }

  /** Gets the graphics card ready for something else to look at, so that showing it does not stutter. */
  async prepare(view: View) {
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    view.resize(clientWidth, clientHeight, this.insets);
    await this.renderer.compileAsync(view.scene, view.camera).catch(() => {});
    // The first picture also sends every texture over, which can hold Safari up for half a second.
    // Do that now, and put the old picture back before anyone sees the new one.
    this.renderer.render(view.scene, view.camera);
    const now = performance.now();
    if (this.view) this.renderView(now); else this.render(now);
  }
  /** Shows something else instead of the piece, or the piece again. */
  show(view: View | null) {
    this.view = view;
    this.renderer.shadowMap.autoUpdate = !view;
    this.renderer.shadowMap.needsUpdate = true;
    this.draw();
  }

  /** Space covered by controls; the standy is centred in what is left. */
  setInsets(i: Insets) {
    this.insets = i;
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    this.view?.resize(clientWidth, clientHeight, i);
    this.frame();
  }

  setPaper(p: Paper) {
    this.scene.background = new T.Color(p.paper);
    this.ground.material.color.set(p.dark ? '#000' : p.ink);
    this.ground.material.opacity = p.dark ? .5 : .3;
    this.haze.color.set(p.dark ? '#fff' : p.ink);
    this.haze.opacity = p.dark ? .05 : .09;
    this.pool.material.opacity = p.dark ? .16 : .4;
    this.look.edge.opacity = p.dark ? .42 : .55;
    this.look.film.uniforms.strength.value = p.dark ? .8 : 1;
    // The paper throws its colour back at the shaded side of cloth.
    this.look.fabric.uniforms.shade.value.set(p.paper).lerp(new T.Color('#fff'), .4).multiplyScalar(p.dark ? .45 : .52);
    this.draw();
  }

  setFabric(f: Fabric) {
    const layers = setPile(this.look.fabric, f);
    if (this.skin) this.skin.geometry.instanceCount = layers;
    this.draw();
  }

  setFinish(f: Finish) {
    this.finish = f;
    this.look.film.uniforms.mode.value = f === 'holo' ? 1 : 2;
    this.showFilms();
    this.draw();
  }
  private showFilms() {
    for (const g of [this.figure, this.foot]) g.traverse(o => { if (o.userData.film) o.visible = this.finish !== 'clear'; });
  }

  private listenForPokes() {
    let at: [number, number] | null = null;
    this.canvas.addEventListener('pointerdown', e => { at = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', e => {
      if (!at || Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 6) return;
      const r = this.canvas.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
      const hit = this.motion.touch(ray, [this.foot]);
      if (hit) this.poke(hit.push, hit.onCase);
    });
  }
  /** Metal parts and cord of the charm hanger. */
  setMetal(m: Metal, cord: string) {
    this.look.setMetal(m, cord);
    this.draw();
  }

  poke(push = 1, onCase = true) {
    if (this.motion.poke(push, onCase)) this.makeRoom();
    this.draw();
  }

  setArt(art: HTMLCanvasElement) { this.look.setArt(art); }

  setCover(cover: HTMLCanvasElement, card: string) {
    this.look.setCover(cover, card);
    this.draw();
  }

  private clear() {
    for (const g of [this.figure, this.foot]) {
      g.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose(); });
      g.clear();
    }
    for (const c of this.casts) this.scene.remove(c.mesh);
    this.casts = [];
    Object.assign(this.motion, { charm: null, lid: null, doll: null });
    this.skin = null;
    this.middle = 0;
    this.figure.scale.setScalar(1);
    this.figure.position.set(0, 0, 0);
    this.figure.rotation.set(0, 0, 0);
  }

  /** Clear acrylic throws only a faint shadow, so it is drawn flat on the floor by itself. */
  private castHaze(of: T.Object3D, geometry: T.BufferGeometry) {
    const mesh = new T.Mesh(geometry, this.haze);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    this.casts.push({ mesh, of });
    this.scene.add(mesh);
  }

  /** Floor, light and camera for whatever was just built. */
  private settle(floor: number, low: number, high: number, reach: number, front = reach * .3) {
    this.showFilms();
    this.floor = floor;
    this.ground.position.y = floor;
    const size = Math.max(high - low, reach);
    this.ground.scale.setScalar(size * 5);
    this.pool.position.y = floor - .1;
    this.pool.scale.setScalar(size * 3.4);
    this.aim.set(-size * .9, size * 2, size * 1.3);
    this.light.target.position.set(0, low, 0);
    this.light.position.copy(this.light.target.position).add(this.aim);
    const c = this.light.shadow.camera;
    c.left = c.bottom = -size * 1.3; c.right = c.top = size * 1.3; c.near = size * .5; c.far = size * 12;
    c.updateProjectionMatrix();

    if (!this.high) this.camera.position.set(-.5, .28, 1);
    this.low = low; this.high = high; this.reach = reach; this.front = front;
    this.frame();
  }

  buildCharm(c: Charm, thickness: number, kind: Hanger) {
    this.clear();
    const { figure, body, lean, flat, low, reach } = charmOf(this.look, c, thickness, kind);
    this.figure.add(...figure.children);
    this.castHaze(body, flat);
    this.motion.charm = { body, lean };
    const floor = low - 14;
    this.foot.add(buildRack(floor, 0, this.rack));
    // The rack's foot stands well behind the charm, so on screen it ends above the floor line.
    this.settle(floor, floor + 7, 9, 2 * Math.max(18, reach), thickness);
  }

  buildCd(width: number, kind: Hanger) {
    const open = this.motion.lid?.goal ?? 0;
    this.clear();
    const { figure, body, lid, low } = cdOf(this.look, width, kind);
    this.figure.add(...figure.children);
    this.motion.charm = { body, lean: 0 };
    this.motion.lid = { group: lid, open, goal: open, at: 0 };
    this.wide = width;
    const floor = low - 14;
    this.foot.add(buildRack(floor, 0, this.rack));
    this.settle(floor, floor + 7, 9, width);
    this.motion.turn();
    this.makeRoom();
  }

  /** Makes room in the picture for the lid where it is now. */
  private makeRoom() {
    const width = this.wide, { open } = this.motion.lid!, k = open * open * (3 - 2 * open);
    const left = width * (.5 - Math.cos(LID) * k);
    this.middle = (width / 2 - left) / 2;
    this.reach = Math.max(36, width / 2 + left);
    this.front = LUG + width * Math.sin(LID) * k;
    this.frame();
  }

  buildStandy(s: Standy, b: Base, thickness: number) {
    this.clear();
    const { figure, foot, flat, top } = standyOf(this.look, s, b, thickness);
    this.figure.add(...figure.children);
    this.castHaze(this.figure, flat);
    this.foot.add(...foot.children);
    this.castHaze(top, top.geometry);
    this.settle(-thickness - .05, 0, s.height, Math.max(s.width, b.w));
  }

  buildPlush(s: Piece, p: Puffed) {
    this.clear();
    const { figure, mesh } = plushOf(this.look, s, p);
    this.figure.add(...figure.children);
    this.skin = mesh;
    this.motion.doll = { size: Math.max(s.width, s.height), uniforms: this.look.fabric.uniforms, landed: true, push: new T.Vector3() };
    this.settle(-.05, 0, s.height, s.width, p.depth);
    this.look.fabric.uniforms.light.value.copy(this.aim).normalize();
  }

  /** Fits the whole standy, keeping the direction the user is looking from. */
  private frame(size?: [number, number]) {
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    const [w, h] = size ?? [clientWidth, clientHeight];
    const tall = this.high - this.low;
    if (!tall || !w || !h) return;
    const pad = Math.min(w, h) * .07;
    const i = size ? { top: 0, right: 0, bottom: 0, left: 0 } : this.insets;
    const freeW = Math.max(80, w - i.left - i.right - 2 * pad), freeH = Math.max(80, h - i.top - i.bottom - 2 * pad);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);

    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const target = new T.Vector3(this.middle, this.low + tall * .47, 0);
    const mmPerPx = Math.max(tall * 1.14 / freeH, this.reach * 1.06 / freeW);
    const dist = mmPerPx * h / 2 / Math.tan(this.camera.fov * Math.PI / 360) + this.front;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.minDistance = dist * .35; this.controls.maxDistance = dist * 2.5;
    this.controls.update();
    this.draw();
  }

  /** A new standy drops into its slot and settles; a new charm is let go and swings. */
  dropIn() {
    if (still.matches) return this.draw();
    if (this.motion.charm) return this.poke(1, false);
    this.drop = performance.now();
    this.motion.land(this.drop + DROP);
    this.draw();
  }

  draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(now => {
      this.queued = false;
      if (this.view) return this.renderView(now);
      this.render(now);
      if (this.drop || this.motion.busy) this.draw();
    });
  }

  private renderView(now: number) {
    const v = this.view!;
    if (v.step(now)) this.draw();
    if (v.stale) { this.renderer.shadowMap.needsUpdate = true; v.stale = false; }
    this.renderer.render(v.scene, v.camera);
  }

  private render(now: number) {
    const { turning, charm } = this.motion;
    this.motion.step(now);
    if (turning) this.makeRoom();
    if (charm) this.drop = 0;
    else {
      const k = this.drop ? Math.min(1, Math.max(0, (now - this.drop) / DROP)) : 1;
      this.figure.position.y = (1 - k * k) * this.high * .5;
      if (k === 1) this.drop = 0;
    }

    this.scene.updateMatrixWorld();
    const { x, y, z } = this.aim, g = this.floor + .02;
    const flatten = new T.Matrix4().set(1, -x / y, 0, x / y * g, 0, 0, 0, g, 0, -z / y, 1, z / y * g, 0, 0, 0, 1);
    for (const c of this.casts) { c.mesh.matrix.multiplyMatrices(flatten, c.of.matrixWorld); c.mesh.matrixWorldNeedsUpdate = true; }
    this.renderer.render(this.scene, this.camera);
  }

  /** A portrait picture sized for sharing, whatever the window looks like. */
  async shot(): Promise<Blob | null> {
    if (this.view) return this.shotOfView(this.view);
    this.drop = 0;
    this.motion.rest();
    this.motion.arrive();
    if (this.motion.lid) this.makeRoom();
    const ratio = this.renderer.getPixelRatio(), pos = this.camera.position.clone();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(1080, 1350, false);
    this.frame([1080, 1350]);
    this.render(0);
    const blob = new Promise<Blob | null>(ok => this.canvas.toBlob(ok, 'image/png'));
    this.renderer.setPixelRatio(ratio);
    this.resize();
    this.camera.position.copy(pos);
    this.controls.update();
    this.render(0);
    return blob;
  }

  private shotOfView(v: View): Promise<Blob | null> {
    const ratio = this.renderer.getPixelRatio(), [w, h] = v.pictureSize();
    v.settle();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    v.resize(w, h, { top: 0, right: 0, bottom: 0, left: 0 });
    this.renderView(performance.now());
    const blob = new Promise<Blob | null>(ok => this.canvas.toBlob(ok, 'image/png'));
    this.renderer.setPixelRatio(ratio);
    this.resize();
    this.renderView(performance.now());
    return blob;
  }
}

/** Soft pool of light on the paper around the standy. */
function glow() {
  // Straight from numbers: Safari sprinkles coloured dots over whatever comes out of a 2D canvas, to hinder tracking.
  const N = 256, rgba = new Uint8Array(N * N * 4).fill(255);
  for (let i = 0; i < N * N; i++) {
    const r = Math.min(1, Math.hypot(i % N + .5 - N / 2, Math.floor(i / N) + .5 - N / 2) / (N / 2));
    rgba[i * 4 + 3] = Math.round(255 * (.5 + .5 * Math.cos(Math.PI * r)));
  }
  const t = new T.DataTexture(rgba, N, N);
  t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
