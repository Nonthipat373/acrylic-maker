import { build, type Kinds, type Mask } from './geometry';

/**
 * Outlines without waiting. A shape seen before comes back at once; a new one starts as a rough draft that is
 * good enough on screen, while a worker makes the exact one as soon as the slider rests.
 */
const worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
const REST = 90, KEEP = 80;
let current: Mask, sent: Mask | null = null;
let seen = new Map<string, Kinds[keyof Kinds]['shape'] | null>();
let id = 0, wait = 0, arrived: (shape: Kinds[keyof Kinds]['shape'] | null) => void = () => {};
worker.addEventListener('message', ({ data }) => { if (data.id === id) arrived(data.shape); });

const use = (mask: Mask) => { if (mask !== current) { current = mask; seen = new Map(); } };
const keep = (key: string, shape: Kinds[keyof Kinds]['shape'] | null) => {
  if (seen.size >= KEEP) seen.delete(seen.keys().next().value!);
  seen.set(key, shape);
};

/** `better` is called when the exact outline is ready, unless something else was asked for in the meantime. */
export function shapeOf<K extends keyof Kinds>(kind: K, mask: Mask, options: Kinds[K]['options'], better: () => void): Kinds[K]['shape'] | null {
  use(mask);
  const key = kind + JSON.stringify(options), known = seen.get(key), order = ++id;
  clearTimeout(wait);
  if (known !== undefined) return known;
  arrived = shape => { keep(key, shape); better(); };
  wait = window.setTimeout(() => {
    if (sent !== mask) worker.postMessage({ mask: sent = mask });
    worker.postMessage({ id: order, kind, options });
  }, REST);
  return build(kind, mask, options, true);
}

/** The exact outline right now, for files. */
export function exactShape<K extends keyof Kinds>(kind: K, mask: Mask, options: Kinds[K]['options']): Kinds[K]['shape'] | null {
  use(mask);
  const key = kind + JSON.stringify(options);
  if (seen.get(key) === undefined) keep(key, build(kind, mask, options));
  return seen.get(key)!;
}
