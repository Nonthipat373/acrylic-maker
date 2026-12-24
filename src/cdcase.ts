import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EAR, HOLE } from './geometry';

/** Everything follows a real 142 × 125 mm jewel case, scaled to the wanted width. */
export const caseSize = (width: number) => {
  const height = width * .88, cover = width * .845;
  return { width, height, depth: width * .13, cover, disc: cover * .425, label: [.2, .97] as const };
};
/** How far the lid swings open, and how thick the hanging lug is. */
export const LID = 150 * Math.PI / 180, LUG = 3;

export interface CaseLook {
  clear: T.Material[];      // [faces, edges] of the clear plastic
  edge: T.Material;
  tray: T.Material;
  groove: T.Material;       // recessed parts of the tray
  cover: T.Material;        // printed with the cover picture
  paper: T.Material;
  mirror: T.Material;       // bare disc
  sheen: T.Material;        // rainbow on the disc
  film: T.Material;         // finish on the front
  glare: T.Material;
}

const plate = (w: number, h: number, r: number) => {
  const x = w / 2, y = h / 2;
  return new T.Shape().moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false)
    .lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
    .lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false) as T.Shape;
};
const solid = (s: T.Shape, from: number, to: number, bevel = .15) => new T.ExtrudeGeometry(s, {
  depth: to - from - 2 * bevel, curveSegments: 24, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2,
}).translate(0, 0, from + bevel);
/** A flat ring that shows the middle of the cover picture. */
const ring = (inner: number, outer: number, across: number) => {
  const g = new T.RingGeometry(inner, outer, 96, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) g.attributes.uv.setXY(i, .5 + p.getX(i) / across, .5 + p.getY(i) / across);
  return g;
};

/** A mini jewel case hanging from the origin. The lid is its own group, hinged along the spine. */
export function buildCase(width: number, look: CaseLook): { body: T.Group; lid: T.Group; low: number } {
  const { height: H, depth: D, cover, disc: R, label } = caseSize(width);
  const W = width, wall = W * .022, corner = W * .012, coverX = W / 2 - wall * .9 - cover / 2, spine = W * .108;
  const body = new T.Group(), lid = new T.Group(), box = new T.Group();
  const put = (to: T.Object3D, g: T.BufferGeometry, m: T.Material | T.Material[], order = 0) => {
    const o = new T.Mesh(g, m);
    o.renderOrder = order;
    o.castShadow = !order;                       // only the opaque parts have an order of 0
    to.add(o);
    return o;
  };
  const block = (w: number, h: number, d: number, x: number, y: number, z: number) => new T.BoxGeometry(w, h, d).translate(x, y, z);

  // Back half: clear shell, back card, tray with its ribbed spine, disc.
  const back = -D / 2, floor = back + wall + .2;
  put(box, solid(plate(W, H, corner), back, back + wall), look.clear, 3);
  put(box, new T.PlaneGeometry(cover, cover).rotateY(Math.PI).translate(coverX, 0, back + wall + .05), look.cover);
  const inner = plate(W - 2 * wall, H - 2 * wall, corner);
  put(box, solid(inner, floor, floor + .5), look.groove);
  const well = plate(W - 2 * wall - spine, H - 2 * wall, corner);
  well.holes.push(new T.Path().absarc(coverX - spine / 2, 0, R * 1.05, 0, Math.PI * 2, true));
  put(box, solid(well, floor, 0).translate(spine / 2, 0, 0), look.tray);
  const left = -W / 2 + wall, ribs = 26, pitch = (H - 2 * wall) / ribs;
  put(box, block(spine * .92, H - 2 * wall, D / 2 - wall - .8, left + spine * .46, 0, (floor - .8) / 2), look.groove);
  put(box, mergeGeometries(Array.from({ length: ribs }, (_, i) => block(spine * .62, pitch * .5, D * .3, left + spine * .46, (i + .5 - ribs / 2) * pitch, 0))), look.tray).castShadow = false;

  const top = floor + .5 + D * .13, hole = R * .125;
  const flat = new T.Shape().absarc(0, 0, R, 0, Math.PI * 2, false) as T.Shape;
  flat.holes.push(new T.Path().absarc(0, 0, hole, 0, Math.PI * 2, true));
  const cd = new T.Group();
  cd.position.set(coverX, 0, 0);
  put(cd, new T.ExtrudeGeometry(flat, { depth: .8, bevelEnabled: false, curveSegments: 72 }).translate(0, 0, top - .8), look.mirror);
  put(cd, ring(R * label[0], R * label[1], 2 * R).translate(0, 0, top + .03), look.cover);
  put(cd, new T.RingGeometry(hole, R, 96, 1).translate(0, 0, top + .06), look.sheen, 1);
  put(cd, new T.LatheGeometry([[0, .7], [hole * .62, .7], [hole * .9, .45], [hole * .9, -1.2]].map(([x, y]) => new T.Vector2(x, y)).reverse(), 32).rotateX(Math.PI / 2).translate(0, 0, top), look.tray);
  box.add(cd);

  // Lid: clear front with rails, the cover card behind it held by four little tabs.
  const front = D / 2, x0 = W / 2;                 // the hinge runs along the left edge
  put(lid, solid(plate(W, H, corner), front - wall, front).translate(x0, 0, 0), look.clear, 3);
  for (const side of [-1, 1]) put(lid, block(W, wall * .8, front - wall, x0, side * (H / 2 - wall * .4), (front - wall) / 2), look.edge, 3);
  put(lid, block(wall * .8, H - 2 * wall, front - wall, W - wall * .4, 0, (front - wall) / 2), look.edge, 3);
  const card = front - wall - .35;
  put(lid, block(cover, cover, .5, x0 + coverX, 0, card), [look.paper, look.paper, look.paper, look.paper, look.cover, look.paper] as unknown as T.Material);
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const tab = new T.CircleGeometry(W * .045, 24, sy > 0 ? Math.PI : 0, Math.PI);
    put(lid, tab.translate(x0 + coverX + sx * cover * .27, sy * cover / 2, card - .4), look.edge, 2);
  }
  put(lid, new T.PlaneGeometry(W - 2 * corner, H - 2 * corner).translate(x0, 0, front + .08), look.glare, 5);
  const film = put(lid, new T.ShapeGeometry(plate(W, H, corner)), look.film, 4);
  film.position.set(x0, 0, front + .05);
  film.userData.film = true;
  lid.position.x = -W / 2;

  // Hanging lug, moulded on the back half so the lid is free to move.
  const e = EAR, root = -e - 1.2;
  const ear = new T.Shape().moveTo(-e - 1.6, root).quadraticCurveTo(-e, root + .4, -e, 0).absarc(0, 0, e, Math.PI, 0, true).quadraticCurveTo(e, root + .4, e + 1.6, root) as T.Shape;
  ear.holes.push(new T.Path().absarc(0, 0, HOLE, 0, Math.PI * 2, true));
  put(body, solid(ear, -LUG / 2, LUG / 2), look.clear, 3);
  box.position.set(0, root - H / 2, 0);
  box.add(lid);
  body.add(box);
  return { body, lid, low: root - H };
}
