import type { Fabric } from './fabric';
import type { Finish } from './finish';
import type { Base, Charm, Piece, Standy } from './geometry';
import { HANGERS, type Hanger, type Metal } from './hanger';

export const KINDS = ['standy', 'charm', 'cd', 'plush'] as const;
export type Kind = typeof KINDS[number];
/** What it takes to build a piece again without cutting it out anew. */
export type Build =
  | { kind: 'standy'; shape: Standy; base: Base; thickness: number }
  | { kind: 'charm'; shape: Charm; thickness: number; hanger: Hanger }
  | { kind: 'cd'; width: number; hanger: Hanger; card: string }
  | { kind: 'plush'; shape: Piece; puff: number; fabric: Fabric };
export interface Picture { type: string; data: ArrayBuffer }   // Safari has lost Blobs kept in IndexedDB before
export interface Kept {
  id: string; v: 1; at: number;
  slot: number;                         // see placeOf() in room.ts
  name: string;
  build: Build;
  metal: Metal; cord: string; finish: Finish;
  settings: Record<string, string>;     // every control as it was, to go on working on the piece
  small: Picture;                       // what is seen of it on the shelf
}
/** With the picture to go on working from: the cut-out one, or the whole one behind a CD cover. Big, so it stays in the store until needed. */
export interface Full { kept: Kept; art: Picture }
/** Four steps of four. */
export const ROOM_FOR = 16;

function use<R>(mode: IDBTransactionMode, work: (pieces: IDBObjectStore, art: IDBObjectStore) => IDBRequest<R> | void): Promise<R> {
  return new Promise((ok, no) => {
    const open = indexedDB.open('acrylic-maker', 1);
    open.onupgradeneeded = () => { open.result.createObjectStore('pieces', { keyPath: 'id' }); open.result.createObjectStore('art'); };
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      // A connection of its own for each visit: Safari drops ones that stay open for long.
      const db = open.result;
      try {
        const t = db.transaction(['pieces', 'art'], mode), asked = work(t.objectStore('pieces'), t.objectStore('art'));
        t.oncomplete = () => { db.close(); ok(asked?.result as R); };
        t.onabort = () => { db.close(); no(t.error ?? asked?.error); };
      } catch (e) { db.close(); no(e); }
    };
  });
}
export const readAll = () => use<Kept[]>('readonly', p => p.getAll());
export const howMany = () => use<number>('readonly', p => p.count());
export const artOf = (id: string) => use<Picture | undefined>('readonly', (_, a) => a.get(id));
/** A piece as it is now, whatever has become of it in another tab since it was put on show here. */
export async function fullOf(id: string): Promise<Partial<Full>> {
  const got: Partial<Full> = {};
  await use<void>('readonly', (p, a) => {
    const kept = p.get(id), art = a.get(id);
    kept.onsuccess = () => { got.kept = kept.result; };
    art.onsuccess = () => { got.art = art.result; };
  });
  return got;
}
/** All of them or, if one does not fit, none. */
export const keep = (...all: Full[]) => use<void>('readwrite', (p, a) => { for (const { kept, art } of all) { p.put(kept); a.put(art, kept.id); } });
export const drop = (id: string) => use<void>('readwrite', (p, a) => { p.delete(id); a.delete(id); });
/** Notes that pieces have moved to other places. Nothing else about them changes, whatever another tab has made of them. */
export const reseat = (to: Map<string, number>) => use<void>('readwrite', p => {
  for (const [id, slot] of to) { const q = p.get(id); q.onsuccess = () => { if (q.result) p.put({ ...q.result, slot }); }; }
});
/** Asks the browser not to clear the shelf when it runs short of space. It may say no. */
export const persist = () => navigator.storage?.persist?.().catch(() => false);

export const freeSlot = (taken: Iterable<number>, wanted = 0) => {
  const used = new Set(taken);
  if (!used.has(wanted)) return wanted;
  let i = 0;
  while (used.has(i)) i++;
  return i;
};

/** Who stands where. Should two claim one place, the first keeps it and the other goes to a free one. */
export function seats(all: { id: string; slot: number }[]): Map<string, number> {
  const taken = new Set<number>(), seat = new Map<string, number>();
  for (const { id, slot } of all) if (slot < ROOM_FOR && !taken.has(slot)) { taken.add(slot); seat.set(id, slot); }
  for (const { id } of all) if (!seat.has(id)) { const slot = freeSlot(taken); taken.add(slot); seat.set(id, slot); }
  return seat;
}

const toText = (b: ArrayBuffer) => {
  const bytes = new Uint8Array(b);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const toBytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

const flat = (p: Picture) => ({ type: p.type, data: toText(p.data) });
const HEAD = '{"app":"acrylic-maker","v":1,"pieces":[';
/** One file with the whole shelf in it, one piece to a line. All of it as one text could be too much for a phone. `missing` counts pieces whose picture is gone. */
export async function pack(pieces: Kept[], art: (id: string) => Promise<Picture | undefined>): Promise<{ file: Blob; missing: number }> {
  const parts: Blob[] = [];
  for (const p of pieces) {
    const a = await art(p.id);
    if (a) parts.push(new Blob([parts.length ? ',\n' : '\n', JSON.stringify({ ...p, small: flat(p.small), art: flat(a) })]));
  }
  return { file: new Blob([HEAD, ...parts, '\n]}'], { type: 'application/json' }), missing: pieces.length - parts.length };
}
/** Reads a backup piece by piece, with null for one that is damaged. Throws if it is not a backup. */
export async function* unpack(file: Blob): AsyncGenerator<Full | null> {
  const decoder = new TextDecoder(), STEP = 1 << 20;
  let rest = '', begun = false;
  for (let at = 0; at < Math.max(1, file.size); at += STEP) {
    rest += decoder.decode(await file.slice(at, at + STEP).arrayBuffer(), { stream: true });
    const lines = rest.split('\n');
    // The end of a file that was cut off is a damaged piece, not nothing.
    rest = at + STEP < file.size ? lines.pop()! : '';
    for (const line of lines) {
      if (!begun) {
        if (line.trimEnd() !== HEAD) throw new Error('not a shelf');
        begun = true;
      } else if (line.trim() && line.trim() !== ']}') yield readPiece(line.trim().replace(/,$/, ''));
    }
    if (!begun) throw new Error('not a shelf');            // its first line is short
  }
}

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numbers = (o: any, ...keys: string[]) => keys.every(k => number(o?.[k]));
const texts = (o: any, ...keys: string[]) => keys.every(k => typeof o?.[k] === 'string');
const oneOf = (v: unknown, all: readonly string[]) => typeof v === 'string' && all.includes(v);
function whole(b: any): boolean {
  if (b?.kind === 'cd') return numbers(b, 'width') && oneOf(b.hanger, HANGERS) && texts(b, 'card');
  const s = b?.shape;
  if (!numbers(s, 'width', 'height') || !numbers(s.art, 'x', 'y', 'w', 'h') || !Array.isArray(s.outline) || s.outline.length < 3) return false;
  if (!s.outline.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(number)) || !Array.isArray(s.centroid) || !s.centroid.every(number)) return false;
  if (b.kind === 'standy') return numbers(b, 'thickness') && numbers(b.base, 'w', 'd', 'r', 'slotW', 'slotD') && texts(b.base, 'shape');
  if (b.kind === 'charm') return numbers(b, 'thickness') && numbers(s, 'hole') && oneOf(b.hanger, HANGERS);
  return b.kind === 'plush' && numbers(b, 'puff') && oneOf(b.fabric, ['smooth', 'short', 'long']);
}
function readPiece(text: string): Full | null {
  try {
    const p = JSON.parse(text);
    if (!whole(p.build) || !texts(p, 'id', 'name', 'cord') || !oneOf(p.finish, ['clear', 'holo', 'glitter']) || !numbers(p, 'slot', 'at') || !numbers(p.metal, 'metalness', 'roughness') || !texts(p.metal, 'color')) return null;
    if (p.slot < 0 || !Number.isInteger(p.slot) || typeof p.settings !== 'object' || !p.settings) return null;
    const picture = (q: any): Picture => {
      if (!/^image\/(png|jpeg)$/.test(q.type)) throw new Error('picture');
      return { type: q.type, data: toBytes(q.data) };
    };
    const { art, ...kept } = p;
    return { kept: { ...kept, v: 1, small: picture(p.small) }, art: picture(art) };
  } catch { return null; }
}
