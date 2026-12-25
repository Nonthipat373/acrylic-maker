import * as T from 'three';
import { buildCase, LUG } from './cdcase';
import { newFabric } from './fabric';
import { discSheen, glare, newFilm } from './finish';
import { hangAngle, type Base, type Charm, type Piece, type Pt, type Standy } from './geometry';
import { buildHanger, type Hanger, type Metal } from './hanger';
import type { Puffed } from './plush';

const FRAME = 16;
const BEVEL = { bevelEnabled: true, bevelThickness: .2, bevelSize: .2, bevelOffset: -.2, bevelSegments: 2 };

/** What one piece is made of. Two-sided see-through materials are drawn in one go; by default three.js draws them twice and prepares the shader anew each time. */
export class Look {
  texture: T.CanvasTexture | null = null;
  // Clear faces only add reflections; the cut edge carries the colour, as on real acrylic.
  readonly face = new T.MeshPhysicalMaterial({ color: 0x000000, roughness: .08, specularIntensity: .6, blending: T.AdditiveBlending, transparent: true, depthWrite: false, envMapIntensity: .22 });
  readonly edge = new T.MeshPhysicalMaterial({ color: 0xdff6f3, roughness: .12, transparent: true, opacity: .5, side: T.DoubleSide, forceSinglePass: true, depthWrite: false, envMapIntensity: 1.3 });
  readonly print: T.MeshBasicMaterial | T.MeshLambertMaterial;
  readonly metal = new T.MeshStandardMaterial({ envMapIntensity: 1.15 });
  readonly cord = new T.MeshStandardMaterial({ roughness: .85, envMapIntensity: .3 });
  readonly cover: T.MeshBasicMaterial | T.MeshLambertMaterial;
  readonly paper: T.MeshBasicMaterial | T.MeshLambertMaterial;
  // White plastic, kept below full white so its ribs and edges still show in this light.
  readonly tray = new T.MeshStandardMaterial({ color: 0xb5b5b7, roughness: .5, envMapIntensity: .4 });
  readonly groove = new T.MeshStandardMaterial({ color: 0x95979c, roughness: .6, envMapIntensity: .4 });
  readonly mirror = new T.MeshStandardMaterial({ color: 0xdfe3ea, metalness: .95, roughness: .2 });
  readonly unseen = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

  /** Unlit, a preview shows the colours of the file itself. A piece that shares a room with others is `lit` like them. */
  constructor(lit = false, readonly film = newFilm(), readonly fabric = newFabric(lit)) {
    const flat = (o: T.MeshBasicMaterialParameters = {}) => lit ? new T.MeshLambertMaterial(o) : new T.MeshBasicMaterial(o);
    this.print = flat({ transparent: true, alphaTest: .02, side: T.DoubleSide, forceSinglePass: true });
    this.cover = flat();
    this.paper = flat();
  }

  setArt(art: HTMLCanvasElement) {
    this.texture?.dispose();
    // A clear frame stops edge pixels from being stretched across the margin and tab.
    const framed = document.createElement('canvas');
    framed.width = art.width + 2 * FRAME; framed.height = art.height + 2 * FRAME;
    framed.getContext('2d')!.drawImage(art, FRAME, FRAME);
    this.print.map = this.texture = coloured(framed);
    this.print.needsUpdate = true;
  }
  setCover(cover: HTMLCanvasElement, card: string) {
    this.cover.map?.dispose();
    this.cover.map = coloured(cover);
    this.cover.needsUpdate = true;
    this.paper.color.set(card);
  }
  setMetal(m: Metal, cord: string) {
    this.metal.color.set(m.color);
    this.metal.metalness = m.metalness;
    this.metal.roughness = m.roughness;
    this.cord.color.set(cord).multiplyScalar(.7);   // cloth would otherwise bleach in this light
  }
  get case() {
    const { face, edge, tray, groove, cover, paper, mirror, film } = this;
    return { clear: [face, edge], edge, tray, groove, cover, paper, mirror, sheen: discSheen, film, glare };
  }
  /** What shiny parts mirror where the scene itself does not say. */
  reflect(room: T.Texture, strength: number) {
    for (const m of Object.values(this)) if (m instanceof T.MeshStandardMaterial) { m.envMap = room; m.envMapIntensity = strength * (m === this.face ? .35 : m === this.edge ? .8 : 1); }
  }
  /** Gives its memory on the graphics card back. */
  dispose() {
    this.texture?.dispose();
    this.cover.map?.dispose();
    for (const m of Object.values(this)) if (m instanceof T.Material) m.dispose();
  }
}
function coloured(c: HTMLCanvasElement) {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Texture coordinates that put the picture where it belongs on the piece: straight through it, or at the given x and y for each point. */
function layPrint(look: Look, on: T.BufferGeometry, { art }: Piece, at?: Float32Array) {
  const pos = on.attributes.position, uv = new T.BufferAttribute(new Float32Array(pos.count * 2), 2);
  const { width: tw, height: th } = look.texture!.image as HTMLCanvasElement;
  const inset = (v: number, size: number) => (v * (size - 2 * FRAME) + FRAME) / size;
  for (let i = 0; i < pos.count; i++) {
    const x = at ? at[i * 2] : pos.getX(i), y = at ? at[i * 2 + 1] : pos.getY(i);
    uv.setXY(i, inset((x - art.x) / art.w, tw), inset(1 + (y - art.y) / art.h, th));
  }
  on.setAttribute('uv', uv);
}

/** The printed acrylic itself: clear body, artwork inside, film on the front. Returns its flat shape. */
function acrylic(look: Look, to: T.Group, s: Piece, thickness: number) {
  const shape = new T.Shape(s.outline.map(([x, y]: Pt) => new T.Vector2(x, y)));
  if (s.hole) shape.holes.push(new T.Path().absarc(0, 0, s.hole, 0, Math.PI * 2, true));
  const body = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: thickness - .4, curveSegments: 20, ...BEVEL }).translate(0, 0, -thickness / 2 + .2), [look.face, look.edge]);
  body.renderOrder = 3;

  const flat = new T.ShapeGeometry(shape, 20);
  layPrint(look, flat, s);
  const art = new T.Mesh(flat, look.print);
  art.renderOrder = 2;
  art.castShadow = true;
  // Shadow follows the printed area, not the whole sheet.
  art.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: look.texture, alphaTest: .5 });
  const sheen = new T.Mesh(flat, look.film);
  sheen.position.z = thickness / 2 + .05;
  sheen.renderOrder = 4;
  sheen.userData.film = true;
  to.add(body, art, sheen);
  return flat;
}

/** The figure stands with its feet at y=0; the base lies below that. */
export function standyOf(look: Look, s: Standy, b: Base, thickness: number) {
  const figure = new T.Group(), foot = new T.Group(), flat = acrylic(look, figure, s, thickness);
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
  const plate = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: thickness - .4, curveSegments: 72, ...BEVEL }).rotateX(-Math.PI / 2).translate(0, -thickness + .2, 0), [look.face, look.edge]);
  plate.renderOrder = 1;
  const top = new T.Mesh(new T.ShapeGeometry(shape, 72), look.film);
  top.rotation.x = -Math.PI / 2;
  top.position.y = .05;
  top.renderOrder = 1.5;
  top.userData.film = true;
  foot.add(plate, top);
  return { figure, foot, flat, top };
}

/** Everything that hangs turns about a rod at y=0; the body also turns about its own hole. `low` and `reach` say how far it comes down and to the sides. */
export function charmOf(look: Look, c: Charm, thickness: number, kind: Hanger) {
  const figure = new T.Group(), body = new T.Group(), lean = hangAngle(c) * Math.PI / 180;
  const { group: hanger, top } = buildHanger(kind, thickness, look.metal, look.cord);
  const flat = acrylic(look, body, c, thickness);
  body.position.y = hanger.position.y = -top;
  body.rotation.z = lean;
  figure.add(hanger, body);
  const turned = c.outline.map(([x, y]) => [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean)]);
  return { figure, body, lean, flat, low: Math.min(...turned.map(p => p[1])) - top, reach: Math.max(...turned.map(p => Math.abs(p[0]))) };
}
export function cdOf(look: Look, width: number, kind: Hanger) {
  const figure = new T.Group(), { body, lid, low } = buildCase(width, look.case);
  const { group: hanger, top } = buildHanger(kind, LUG, look.metal, look.cord);
  body.position.y = hanger.position.y = -top;
  figure.add(hanger, body);
  return { figure, body, lid, low: low - top, reach: width / 2 };
}

export function plushOf(look: Look, s: Piece, p: Puffed) {
  const skin = new T.InstancedBufferGeometry(), { uniforms } = look.fabric;
  skin.setAttribute('position', new T.BufferAttribute(p.position, 3));
  skin.setAttribute('seam', new T.BufferAttribute(p.seam, 1));
  skin.setIndex(new T.BufferAttribute(p.index, 1));
  skin.computeVertexNormals();
  layPrint(look, skin, s, p.print);
  uniforms.size.value = s.height / 100;
  uniforms.map.value = look.texture;
  skin.instanceCount = uniforms.layers.value;
  const mesh = new T.Mesh(skin, look.fabric);
  mesh.frustumCulled = false;
  // The shadow needs the skin once, not every layer of the pile.
  const once = new T.BufferGeometry().setAttribute('position', skin.attributes.position).setIndex(skin.index);
  const shadow = new T.Mesh(once, look.unseen);
  shadow.castShadow = true;
  return { figure: new T.Group().add(mesh, shadow), mesh };
}
