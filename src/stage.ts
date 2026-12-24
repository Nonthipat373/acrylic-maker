import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildCase, LID, LUG } from './cdcase';
import { fabric, setPile, type Fabric } from './fabric';
import { discSheen, film, glare, type Finish } from './finish';
import { hangAngle, type Base, type Charm, type Piece, type Pt, type Standy } from './geometry';
import { buildHanger, buildRack, type Hanger, type Metal } from './hanger';
import type { Paper } from './palette';
import type { Puffed } from './plush';

export interface Insets { top: number; right: number; bottom: number; left: number }
const FRAME = 16, DROP = 420;
const BEVEL = { bevelEnabled: true, bevelThickness: .2, bevelSize: .2, bevelOffset: -.2, bevelSegments: 2 };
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
  // Two-sided see-through materials are drawn in one go; by default three.js draws them twice and prepares the shader anew each time.
  private haze = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true });
  private texture: T.CanvasTexture | null = null;
  private finish: Finish = 'clear';
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private low = 0;                  // lowest and highest point to keep in view
  private high = 0;
  private reach = 1;
  private front = 1;                // how far it comes towards the viewer
  private middle = 0;               // left-right centre of what is in view
  private floor = 0;
  private aim = new T.Vector3();    // from the ground towards the light
  private charm: { body: T.Group; lean: number } | null = null;
  /** CD case lid: 0 shut, 1 open, on its way from one to the other. */
  private lid: { group: T.Group; width: number; open: number; goal: number; at: number } | null = null;
  private unseen = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  private doll: { size: number; mesh: T.Mesh<T.InstancedBufferGeometry>; landed: boolean; push: T.Vector3 } | null = null;
  private drop = 0;
  private kick = 0;
  /** Charm in motion: angle and speed of the hanger, then of the acrylic relative to it. */
  private swing = { a: 0, v: 0, b: 0, w: 0, at: 0 };
  private queued = false;

  // Clear faces only add reflections; the cut edge carries the colour, as on real acrylic.
  private face = new T.MeshPhysicalMaterial({ color: 0x000000, roughness: .08, specularIntensity: .6, blending: T.AdditiveBlending, transparent: true, depthWrite: false, envMapIntensity: .22 });
  private edge = new T.MeshPhysicalMaterial({ color: 0xdff6f3, roughness: .12, transparent: true, opacity: .5, side: T.DoubleSide, forceSinglePass: true, depthWrite: false, envMapIntensity: 1.3 });
  // Unlit, so the preview shows the colours of the file itself.
  private print = new T.MeshBasicMaterial({ transparent: true, alphaTest: .02, side: T.DoubleSide, forceSinglePass: true });

  private metal = new T.MeshStandardMaterial({ envMapIntensity: 1.15 });
  private cord = new T.MeshStandardMaterial({ roughness: .85, envMapIntensity: .3 });
  private rack = new T.MeshStandardMaterial({ color: 0xe9ecf3, roughness: .38, envMapIntensity: .55 });

  private cover = new T.MeshBasicMaterial();
  private paper = new T.MeshBasicMaterial();
  // White plastic, kept below full white so its ribs and edges still show in this light.
  private tray = new T.MeshStandardMaterial({ color: 0xb5b5b7, roughness: .5, envMapIntensity: .4 });
  private groove = new T.MeshStandardMaterial({ color: 0x95979c, roughness: .6, envMapIntensity: .4 });
  private mirror = new T.MeshStandardMaterial({ color: 0xdfe3ea, metalness: .95, roughness: .2 });

  constructor(private canvas: HTMLCanvasElement) {
    const r = this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.toneMapping = T.NoToneMapping;
    r.debug.checkShaderErrors = import.meta.env.DEV;   // checking makes the page wait for the graphics card
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.VSMShadowMap;
    this.scene.environment = new T.PMREMGenerator(r).fromScene(new RoomEnvironment(), .03).texture;
    const plane = () => new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.ground = new T.Mesh(plane(), new T.ShadowMaterial({ opacity: .3 }));
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -2;
    this.pool = new T.Mesh(plane(), new T.MeshBasicMaterial({ map: glow(), transparent: true, depthWrite: false }));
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
    if (!this.cover.map) this.setCover(blank, '#fff');
    const all = new T.Group().add(buildCase(50, this.caseLook()).body, buildHanger('strap', 3, this.metal, this.cord).group, buildRack(-90, 0, this.rack), new T.Mesh(new T.PlaneGeometry(), fabric));
    void this.renderer.compileAsync(all, this.camera, this.scene).catch(() => {}).then(() => all.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose(); }));
  }
  private caseLook() {
    const { face, edge, tray, groove, cover, paper, mirror } = this;
    return { clear: [face, edge], edge, tray, groove, cover, paper, mirror, sheen: discSheen, film, glare };
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.frame();
  }

  /** Space covered by controls; the standy is centred in what is left. */
  setInsets(i: Insets) { this.insets = i; this.frame(); }

  setPaper(p: Paper) {
    this.scene.background = new T.Color(p.paper);
    this.ground.material.color.set(p.dark ? '#000' : p.ink);
    this.ground.material.opacity = p.dark ? .5 : .3;
    this.haze.color.set(p.dark ? '#fff' : p.ink);
    this.haze.opacity = p.dark ? .05 : .09;
    this.pool.material.opacity = p.dark ? .16 : .4;
    this.edge.opacity = p.dark ? .42 : .55;
    film.uniforms.strength.value = p.dark ? .8 : 1;
    // The paper throws its colour back at the shaded side of cloth.
    fabric.uniforms.shade.value.set(p.paper).lerp(new T.Color('#fff'), .4).multiplyScalar(p.dark ? .45 : .52);
    this.draw();
  }

  setFabric(f: Fabric) {
    const layers = setPile(f);
    if (this.doll) this.doll.mesh.geometry.instanceCount = layers;
    this.draw();
  }

  setFinish(f: Finish) {
    this.finish = f;
    film.uniforms.mode.value = f === 'holo' ? 1 : 2;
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
      const hit = ray.intersectObjects([this.figure, this.foot])[0];
      if (!hit) return;
      let onCase = false;
      this.charm?.body.traverse(o => { onCase ||= o === hit.object; });
      if (this.doll) this.aimDent(this.figure.worldToLocal(hit.point), ray.ray.direction);
      this.poke(hit.point.x > 0 ? -1 : 1, onCase);
    });
  }
  /** Where a finger goes into the doll, and which way. */
  private aimDent(at: T.Vector3, way: T.Vector3) {
    const { size, push } = this.doll!;
    fabric.uniforms.dent.value.set(at.x, at.y, at.z, size * .17);
    push.copy(way).multiplyScalar(size * .19);
    this.doll!.landed = false;
  }
  /** Metal parts and cord of the charm hanger. */
  setMetal(m: Metal, cord: string) {
    this.metal.color.set(m.color);
    this.metal.metalness = m.metalness;
    this.metal.roughness = m.roughness;
    this.cord.color.set(cord).multiplyScalar(.7);   // cloth would otherwise bleach in this light
    this.draw();
  }

  /** A standy rocks in its slot when flicked; a charm swings away from the finger; a CD case also opens or shuts; a doll gives way. */
  poke(push = 1, onCase = true) {
    const now = performance.now();
    if (this.lid && onCase) {
      this.lid.goal = 1 - this.lid.goal;
      this.lid.at = now;
      if (still.matches) { this.lid.open = this.lid.goal; this.turnLid(); }
      this.frame();
    }
    if (still.matches) return;
    if (!this.kick) this.swing.at = now;
    this.swing.v = Math.min(2, Math.max(-2, this.swing.v + 1.15 * push));
    this.kick = now;
    this.draw();
  }

  setArt(art: HTMLCanvasElement) {
    this.texture?.dispose();
    // A clear frame stops edge pixels from being stretched across the margin and tab.
    const framed = document.createElement('canvas');
    framed.width = art.width + 2 * FRAME; framed.height = art.height + 2 * FRAME;
    framed.getContext('2d')!.drawImage(art, FRAME, FRAME);
    this.texture = new T.CanvasTexture(framed);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.print.map = this.texture;
    this.print.needsUpdate = true;
  }

  private rest() {
    this.drop = this.kick = 0;
    this.swing = { a: 0, v: 0, b: 0, w: 0, at: 0 };
  }

  setCover(cover: HTMLCanvasElement, card: string) {
    this.cover.map?.dispose();
    this.cover.map = new T.CanvasTexture(cover);
    this.cover.map.colorSpace = T.SRGBColorSpace;
    this.cover.map.anisotropy = 8;
    this.cover.needsUpdate = true;
    this.paper.color.set(card);
    this.draw();
  }

  private clear() {
    for (const g of [this.figure, this.foot]) {
      g.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose(); });
      g.clear();
    }
    for (const c of this.casts) this.scene.remove(c.mesh);
    this.casts = [];
    this.charm = null;
    this.lid = null;
    this.doll = null;
    this.middle = 0;
    this.figure.scale.setScalar(1);
    this.figure.position.set(0, 0, 0);
    this.figure.rotation.set(0, 0, 0);
  }

  /** The printed acrylic itself: clear body, artwork inside, film on the front. */
  private addPiece(to: T.Group, s: Piece, thickness: number) {
    const shape = new T.Shape(s.outline.map(([x, y]: Pt) => new T.Vector2(x, y)));
    if (s.hole) shape.holes.push(new T.Path().absarc(0, 0, s.hole, 0, Math.PI * 2, true));
    const body = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: thickness - .4, curveSegments: 20, ...BEVEL }).translate(0, 0, -thickness / 2 + .2), [this.face, this.edge]);
    body.renderOrder = 3;

    const flat = new T.ShapeGeometry(shape, 20);
    this.layPrint(flat, s);
    const art = new T.Mesh(flat, this.print);
    art.renderOrder = 2;
    art.castShadow = true;
    // Shadow follows the printed area, not the whole sheet.
    art.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: this.texture, alphaTest: .5 });
    const sheen = new T.Mesh(flat, film);
    sheen.position.z = thickness / 2 + .05;
    sheen.renderOrder = 4;
    sheen.userData.film = true;
    to.add(body, art, sheen);
    this.castHaze(to, flat);
  }

  /**
   * Texture coordinates that put the picture where it belongs on the piece, seen from the front. Cloth takes the print
   * along as it curves away, by `wrap` times the depth, instead of having it smeared down its sides.
   */
  private layPrint(on: T.BufferGeometry, { art }: Piece, wrap = 0) {
    const pos = on.attributes.position, nor = on.attributes.normal, uv = new T.BufferAttribute(new Float32Array(pos.count * 2), 2);
    const { width: tw, height: th } = this.texture!.image as HTMLCanvasElement;
    const inset = (v: number, size: number) => (v * (size - 2 * FRAME) + FRAME) / size;
    for (let i = 0; i < pos.count; i++) {
      const slip = wrap * pos.getZ(i), x = pos.getX(i) - slip * nor.getX(i), y = pos.getY(i) - slip * nor.getY(i);
      uv.setXY(i, inset((x - art.x) / art.w, tw), inset(1 + (y - art.y) / art.h, th));
    }
    on.setAttribute('uv', uv);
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
    const body = new T.Group(), lean = hangAngle(c) * Math.PI / 180;
    const { group: hanger, top } = buildHanger(kind, thickness, this.metal, this.cord);
    this.addPiece(body, c, thickness);
    // Everything turns about the rod at y=0; the acrylic also turns about its own hole.
    body.position.y = hanger.position.y = -top;
    body.rotation.z = lean;
    this.figure.add(hanger, body);
    this.charm = { body, lean };

    const turned = c.outline.map(([x, y]) => [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean)]);
    const lowest = Math.min(...turned.map(p => p[1])) - top;
    const floor = lowest - 14;
    this.foot.add(buildRack(floor, 0, this.rack));
    // The rack's foot stands well behind the charm, so on screen it ends above the floor line.
    this.settle(floor, floor + 7, 9, 2 * Math.max(18, ...turned.map(p => Math.abs(p[0]))), thickness);
  }

  buildCd(width: number, kind: Hanger) {
    const open = this.lid?.goal ?? 0;
    this.clear();
    const { body, lid, low } = buildCase(width, this.caseLook());
    const { group: hanger, top } = buildHanger(kind, LUG, this.metal, this.cord);
    body.position.y = hanger.position.y = -top;
    this.figure.add(hanger, body);
    this.charm = { body, lean: 0 };
    this.lid = { group: lid, width, open, goal: open, at: 0 };
    const floor = low - top - 14;
    this.foot.add(buildRack(floor, 0, this.rack));
    this.settle(floor, floor + 7, 9, width);
    this.turnLid();
    this.frame();
  }

  /** Puts the lid where it should be and makes room for it in the picture. */
  private turnLid() {
    const { group, width, open } = this.lid!, k = open * open * (3 - 2 * open);
    group.rotation.y = -LID * k;
    const left = width * (.5 - Math.cos(LID) * k);
    this.middle = (width / 2 - left) / 2;
    this.reach = Math.max(36, width / 2 + left);
    this.front = LUG + width * Math.sin(LID) * k;
  }

  buildStandy(s: Standy, b: Base, thickness: number) {
    this.clear();
    this.addPiece(this.figure, s, thickness);

    const shape = new T.Shape();
    if (b.shape === 'circle') shape.absarc(0, 0, b.r, 0, Math.PI * 2);
    else {
      const x = b.w / 2, y = b.d / 2, r = b.r;
      shape.moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false)
        .lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
        .lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false)
        .lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
    }
    const u = b.slotW / 2, v = b.slotD / 2;
    shape.holes.push(new T.Path([[-u, -v], [-u, v], [u, v], [u, -v]].map(([x, y]) => new T.Vector2(x, y))));
    const plate = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: thickness - .4, curveSegments: 72, ...BEVEL }).rotateX(-Math.PI / 2).translate(0, -thickness + .2, 0), [this.face, this.edge]);
    plate.renderOrder = 1;
    const top = new T.Mesh(new T.ShapeGeometry(shape, 72), film);
    top.rotation.x = -Math.PI / 2;
    top.position.y = .05;
    top.renderOrder = 1.5;
    top.userData.film = true;
    this.foot.add(plate, top);
    this.castHaze(top, top.geometry);
    this.settle(-thickness - .05, 0, s.height, Math.max(s.width, b.w));
  }

  buildPlush(s: Piece, p: Puffed) {
    this.clear();
    const skin = new T.InstancedBufferGeometry();
    skin.setAttribute('position', new T.BufferAttribute(p.position, 3));
    skin.setAttribute('seam', new T.BufferAttribute(p.seam, 1));
    skin.setIndex(new T.BufferAttribute(p.index, 1));
    skin.computeVertexNormals();
    this.layPrint(skin, s, .33);
    skin.instanceCount = fabric.uniforms.layers.value;
    fabric.uniforms.map.value = this.texture;
    const mesh = new T.Mesh(skin, fabric);
    mesh.frustumCulled = false;
    // The shadow needs the skin once, not every layer of the pile.
    const once = new T.BufferGeometry().setAttribute('position', skin.attributes.position).setIndex(skin.index);
    const shadow = new T.Mesh(once, this.unseen);
    shadow.castShadow = true;
    this.figure.add(mesh, shadow);
    this.doll = { size: Math.max(s.width, s.height), mesh, landed: true, push: new T.Vector3() };
    this.settle(-.05, 0, s.height, s.width, p.depth);
    fabric.uniforms.light.value.copy(this.aim).normalize();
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
    if (this.charm) return this.poke(1, false);
    this.drop = performance.now();
    this.kick = this.drop + DROP;
    if (this.doll) this.doll.landed = true;
    this.draw();
  }

  private draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(now => {
      this.queued = false;
      this.render(now);
      if (this.drop || this.kick) this.draw();
    });
  }

  private render(now: number) {
    const l = this.lid;
    if (l && l.open !== l.goal) {
      const step = Math.min(50, Math.max(0, now - l.at)) / 620;
      l.at = now;
      l.open = l.goal ? Math.min(1, l.open + step) : Math.max(0, l.open - step);
      this.turnLid();
      this.frame();                       // also asks for the next picture
    }
    const t = this.kick ? (now - this.kick) / 1000 : -1;
    if (this.charm) {
      const s = this.swing;
      if (this.kick) {
        // Two hanging links: the acrylic trails the hanger.
        const dt = 1 / 240, until = Math.max(s.at, now);
        for (s.at = Math.max(s.at, until - 100); s.at + dt * 1000 <= until; s.at += dt * 1000) {
          const pull = -31 * s.a - 2.3 * s.v;
          s.w += (-70 * s.b - 3.2 * s.w - .8 * pull) * dt;
          s.v += pull * dt;
          s.a += s.v * dt;
          s.b += s.w * dt;
        }
        if (Math.abs(s.a) + Math.abs(s.b) + (Math.abs(s.v) + Math.abs(s.w)) / 6 < .002) this.rest();
      }
      const { a, b } = this.swing;
      this.figure.rotation.set(.3 * a + .3 * b, 0, a);
      this.charm.body.rotation.z = this.charm.lean + b;
    } else {
      const k = this.drop ? Math.min(1, Math.max(0, (now - this.drop) / DROP)) : 1;
      this.figure.position.y = (1 - k * k) * this.high * .5;
      if (k === 1) this.drop = 0;
      if (this.doll) this.squash(t);
      else this.figure.rotation.x = t > 0 ? .11 * Math.exp(-3.6 * t) * Math.sin(21 * t) : 0;
      if (t > 1.6) this.kick = 0;
    }

    this.scene.updateMatrixWorld();
    const { x, y, z } = this.aim, g = this.floor + .02;
    const flatten = new T.Matrix4().set(1, -x / y, 0, x / y * g, 0, 0, 0, g, 0, -z / y, 1, z / y * g, 0, 0, 0, 1);
    for (const c of this.casts) { c.mesh.matrix.multiplyMatrices(flatten, c.of.matrixWorld); c.mesh.matrixWorldNeedsUpdate = true; }
    this.renderer.render(this.scene, this.camera);
  }

  /** Soft things give: flat on landing, or in where a finger went, then wobble back. */
  private squash(t: number) {
    const { landed, push } = this.doll!, IN = .13, k = t > 0 ? Math.exp(-4.2 * t) : 0;
    const flat = (landed ? .16 : .035) * k * Math.sin(16 * t);
    this.figure.scale.set(1 + flat * .5, 1 - flat, 1 + flat * .5);
    const dent = landed || t <= 0 ? 0 : t < IN ? Math.sin(t / IN * Math.PI / 2) : Math.exp(-5 * (t - IN)) * Math.cos(12 * (t - IN));
    fabric.uniforms.press.value.copy(push).multiplyScalar(dent);
    this.figure.rotation.x = landed ? 0 : .1 * Math.sign(push.z) * k * Math.sin(9 * t);
  }

  /** A portrait picture sized for sharing, whatever the window looks like. */
  async shot(): Promise<Blob | null> {
    this.rest();
    if (this.lid) { this.lid.open = this.lid.goal; this.turnLid(); }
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
