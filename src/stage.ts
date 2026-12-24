import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { film, type Finish } from './finish';
import type { Base, Pt, Standy } from './geometry';
import type { Paper } from './palette';

export interface Insets { top: number; right: number; bottom: number; left: number }
const FRAME = 16, DROP = 420;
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
  private haze = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide });
  private texture: T.CanvasTexture | null = null;
  private finish: Finish = 'clear';
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private top = 0;
  private reach = 1;
  private floor = 0;
  private drop = 0;
  private kick = 0;
  private queued = false;

  // Clear faces only add reflections; the cut edge carries the colour, as on real acrylic.
  private face = new T.MeshPhysicalMaterial({ color: 0x000000, roughness: .08, specularIntensity: .6, blending: T.AdditiveBlending, transparent: true, depthWrite: false, envMapIntensity: .22 });
  private edge = new T.MeshPhysicalMaterial({ color: 0xdff6f3, roughness: .12, transparent: true, opacity: .5, side: T.DoubleSide, depthWrite: false, envMapIntensity: 1.3 });
  // Unlit, so the preview shows the colours of the file itself.
  private print = new T.MeshBasicMaterial({ transparent: true, alphaTest: .02, side: T.DoubleSide });

  constructor(private canvas: HTMLCanvasElement) {
    const r = this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.toneMapping = T.NoToneMapping;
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
    this.draw();
  }

  setFinish(f: Finish) {
    this.finish = f;
    film.uniforms.mode.value = f === 'holo' ? 1 : 2;
    this.showFilms();
    this.draw();
  }
  private showFilms() {
    for (const g of [this.figure, this.foot]) for (const o of g.children) if (o.userData.film) o.visible = this.finish !== 'clear';
  }

  private listenForPokes() {
    let at: [number, number] | null = null;
    this.canvas.addEventListener('pointerdown', e => { at = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', e => {
      if (!at || Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 6) return;
      const r = this.canvas.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
      if (ray.intersectObjects([this.figure, this.foot]).length) this.poke();
    });
  }
  /** Acrylic rocks in its slot when flicked. */
  poke() {
    if (still.matches) return;
    this.kick = performance.now();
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

  build(s: Standy, b: Base, thickness: number) {
    for (const g of [this.figure, this.foot]) {
      g.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose(); });
      g.clear();
    }
    for (const c of this.casts) this.scene.remove(c.mesh);
    this.casts = [];
    const bevel = { bevelEnabled: true, bevelThickness: .2, bevelSize: .2, bevelOffset: -.2, bevelSegments: 2 };
    const shapeOf = (p: Pt[]) => new T.Shape(p.map(([x, y]) => new T.Vector2(x, y)));

    const body = new T.Mesh(new T.ExtrudeGeometry(shapeOf(s.outline), { depth: thickness - .4, ...bevel }).translate(0, 0, -thickness / 2 + .2), [this.face, this.edge]);
    body.renderOrder = 3;

    const flat = new T.ShapeGeometry(shapeOf(s.outline));
    const pos = flat.attributes.position, uv = flat.attributes.uv;
    const { width: tw, height: th } = this.texture!.image as HTMLCanvasElement;
    const inset = (v: number, size: number) => (v * (size - 2 * FRAME) + FRAME) / size;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, inset((pos.getX(i) - s.art.x) / s.art.w, tw), inset(1 + (pos.getY(i) - s.art.y) / s.art.h, th));
    const art = new T.Mesh(flat, this.print);
    art.renderOrder = 2;
    art.castShadow = true;
    // Shadow follows the printed area, not the whole sheet.
    art.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: this.texture, alphaTest: .5 });
    const sheen = new T.Mesh(flat, film);
    sheen.position.z = thickness / 2 + .05;
    sheen.renderOrder = 4;
    sheen.userData.film = true;
    this.figure.add(body, art, sheen);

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
    const plate = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: thickness - .4, curveSegments: 72, ...bevel }).rotateX(-Math.PI / 2).translate(0, -thickness + .2, 0), [this.face, this.edge]);
    plate.renderOrder = 1;
    const top = new T.Mesh(new T.ShapeGeometry(shape, 72), film);
    top.rotation.x = -Math.PI / 2;
    top.position.y = .05;
    top.renderOrder = 1.5;
    top.userData.film = true;
    this.foot.add(plate, top);
    this.showFilms();

    this.floor = -thickness - .05;
    this.ground.position.y = this.floor;
    const size = Math.max(s.height, s.width, b.w);
    this.ground.scale.setScalar(size * 5);
    this.pool.position.y = this.floor - .1;
    this.pool.scale.setScalar(size * 3.4);
    this.light.position.set(-size * .9, size * 2, size * 1.3);
    this.light.target.position.set(0, 0, 0);
    const c = this.light.shadow.camera;
    c.left = c.bottom = -size * 1.3; c.right = c.top = size * 1.3; c.near = size * .5; c.far = size * 12;
    c.updateProjectionMatrix();

    // Clear acrylic throws only a faint shadow, so it is drawn flat on the floor by itself.
    for (const [of, geometry] of [[this.figure, flat], [top, top.geometry]] as const) {
      const mesh = new T.Mesh(geometry, this.haze);
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      this.casts.push({ mesh, of });
      this.scene.add(mesh);
    }

    const first = !this.top;
    this.top = s.height;
    this.reach = Math.max(s.width, b.w);
    if (first) this.camera.position.set(-.5, .28, 1);
    this.frame();
  }
  /** Fits the whole standy, keeping the direction the user is looking from. */
  private frame(size?: [number, number]) {
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    const [w, h] = size ?? [clientWidth, clientHeight];
    if (!this.top || !w || !h) return;
    const pad = Math.min(w, h) * .07;
    const i = size ? { top: 0, right: 0, bottom: 0, left: 0 } : this.insets;
    const freeW = Math.max(80, w - i.left - i.right - 2 * pad), freeH = Math.max(80, h - i.top - i.bottom - 2 * pad);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);

    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const target = new T.Vector3(0, this.top * .47, 0);
    const mmPerPx = Math.max(this.top * 1.14 / freeH, this.reach * 1.06 / freeW);
    const dist = mmPerPx * h / 2 / Math.tan(this.camera.fov * Math.PI / 360) + this.reach * .3;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.minDistance = dist * .35; this.controls.maxDistance = dist * 2.5;
    this.controls.update();
    this.draw();
  }

  /** The new figure drops into its slot and settles. */
  dropIn() {
    if (still.matches) return this.draw();
    this.drop = performance.now();
    this.kick = this.drop + DROP;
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
    const k = this.drop ? Math.min(1, Math.max(0, (now - this.drop) / DROP)) : 1;
    this.figure.position.y = (1 - k * k) * this.top * .5;
    if (k === 1) this.drop = 0;
    const t = this.kick ? (now - this.kick) / 1000 : -1;
    this.figure.rotation.x = t > 0 ? .11 * Math.exp(-3.6 * t) * Math.sin(21 * t) : 0;
    if (t > 1.6) this.kick = 0;

    this.scene.updateMatrixWorld();
    const { x, y, z } = this.light.position, g = this.floor + .02;
    const flatten = new T.Matrix4().set(1, -x / y, 0, x / y * g, 0, 0, 0, g, 0, -z / y, 1, z / y * g, 0, 0, 0, 1);
    for (const c of this.casts) { c.mesh.matrix.multiplyMatrices(flatten, c.of.matrixWorld); c.mesh.matrixWorldNeedsUpdate = true; }
    this.renderer.render(this.scene, this.camera);
  }

  /** A portrait picture sized for sharing, whatever the window looks like. */
  async shot(): Promise<Blob | null> {
    this.drop = this.kick = 0;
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
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!, g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, `rgb(255 255 255/${(.5 + .5 * Math.cos(Math.PI * i / 10)).toFixed(3)})`);
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  return new T.CanvasTexture(c);
}
