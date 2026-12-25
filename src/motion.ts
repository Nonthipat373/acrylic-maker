import * as T from 'three';
import { LID } from './cdcase';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const DT = 1 / 240;

/**
 * How a piece moves when it is touched, in the editor and on the shelf alike. Only the piece does: what it stands on or hangs from stays put.
 * A standy rocks in its slot; a charm swings away from the finger; a CD case also opens or shuts; a doll gives way.
 */
export class Motion {
  /** When it was set going, or is going to be. 0 at rest. */
  kick = 0;
  /** What it is made of, if it is more than a figure that rocks. */
  charm: { body: T.Group; lean: number } | null = null;
  /** CD case lid: 0 shut, 1 open, on its way from one to the other. */
  lid: { group: T.Group; open: number; goal: number; at: number } | null = null;
  doll: { size: number; uniforms: T.ShaderMaterial['uniforms']; landed: boolean; push: T.Vector3 } | null = null;
  /** Charm in motion: angle and speed of the hanger, then of the acrylic relative to it. */
  private swing = { a: 0, v: 0, b: 0, w: 0, at: 0 };

  constructor(readonly figure: T.Group) {}

  get turning() { return !!this.lid && this.lid.open !== this.lid.goal; }
  get busy() { return !!this.kick || this.turning; }

  /** Touches the piece where the ray meets it. `others` can be touched too, and `middle` is where left and right part. Says what was hit. */
  touch(ray: T.Raycaster, others: T.Object3D[] = [], middle = 0): { push: number; onCase: boolean } | null {
    const hit = ray.intersectObjects([this.figure, ...others])[0];
    if (!hit) return null;
    let onCase = false;
    this.charm?.body.traverse(o => { onCase ||= o === hit.object; });
    if (this.doll) this.aimDent(this.figure.worldToLocal(hit.point.clone()), ray.ray.direction);
    return { push: hit.point.x > middle ? -1 : 1, onCase };
  }
  /** Where a finger goes into the doll, and which way. */
  private aimDent(at: T.Vector3, way: T.Vector3) {
    const { size, push, uniforms } = this.doll!;
    uniforms.dent.value.set(at.x, at.y, at.z, size * .17);
    push.copy(way).multiplyScalar(size * .19);
    this.doll!.landed = false;
  }

  /** Sets it going. True if that turns a lid. */
  poke(push = 1, onCase = true): boolean {
    const now = performance.now(), turns = !!this.lid && onCase;
    if (turns) {
      this.lid!.goal = 1 - this.lid!.goal;
      this.lid!.at = now;
      if (still.matches) this.arrive();
    }
    if (still.matches) return turns;
    this.start(now, push);
    return turns;
  }
  /** Comes down at the given time and settles. */
  land(at: number) {
    this.start(at, 1);
    if (this.doll) this.doll.landed = true;
  }
  private start(at: number, push: number) {
    if (this.charm) {
      if (!this.kick) this.swing.at = at;
      this.swing.v = Math.min(2, Math.max(-2, this.swing.v + 1.15 * push));
    }
    this.kick = at;
  }
  rest() {
    this.kick = 0;
    this.swing = { a: 0, v: 0, b: 0, w: 0, at: 0 };
  }
  /** Ends the way of the lid at once. */
  arrive() {
    if (!this.lid) return;
    this.lid.open = this.lid.goal;
    this.turn();
  }
  turn() {
    const { group, open } = this.lid!;
    group.rotation.y = -LID * open * open * (3 - 2 * open);
  }

  /** Puts everything where it is at `now`. */
  step(now: number) {
    const l = this.lid;
    if (l && this.turning) {
      const step = Math.min(50, Math.max(0, now - l.at)) / 620;
      l.at = now;
      l.open = l.goal ? Math.min(1, l.open + step) : Math.max(0, l.open - step);
      this.turn();
    }
    const t = this.kick ? (now - this.kick) / 1000 : -1;
    if (this.charm) {
      if (this.kick) {
        // Two hanging links: the acrylic trails the hanger.
        const s = this.swing, until = Math.max(s.at, now);
        for (s.at = Math.max(s.at, until - 100); s.at + DT * 1000 <= until; s.at += DT * 1000) {
          const pull = -31 * s.a - 2.3 * s.v;
          s.w += (-70 * s.b - 3.2 * s.w - .8 * pull) * DT;
          s.v += pull * DT;
          s.a += s.v * DT;
          s.b += s.w * DT;
        }
        if (Math.abs(s.a) + Math.abs(s.b) + (Math.abs(s.v) + Math.abs(s.w)) / 6 < .002) this.rest();
      }
      const { a, b } = this.swing;
      this.figure.rotation.set(.3 * a + .3 * b, 0, a);
      this.charm.body.rotation.z = this.charm.lean + b;
      return;
    }
    if (this.doll) this.squash(t);
    else this.figure.rotation.x = t > 0 ? .11 * Math.exp(-3.6 * t) * Math.sin(21 * t) : 0;
    if (t > 1.6) this.rest();
  }

  /** Soft things give: flat on landing, or in where a finger went, then wobble back. */
  private squash(t: number) {
    const { landed, push, uniforms } = this.doll!, IN = .13, k = t > 0 ? Math.exp(-4.2 * t) : 0;
    const flat = (landed ? .16 : .035) * k * Math.sin(16 * t);
    this.figure.scale.set(1 + flat * .5, 1 - flat, 1 + flat * .5);
    const dent = landed || t <= 0 ? 0 : t < IN ? Math.sin(t / IN * Math.PI / 2) : Math.exp(-5 * (t - IN)) * Math.cos(12 * (t - IN));
    uniforms.press.value.copy(push).multiplyScalar(dent);
    this.figure.rotation.x = landed ? 0 : .1 * Math.sign(push.z) * k * Math.sin(9 * t);
  }
}
