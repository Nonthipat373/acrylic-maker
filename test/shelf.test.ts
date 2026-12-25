import { expect, test } from 'vitest';
import { COL, COLS, placeOf, placeUnder, RISE, ROWS, shrink, slotOf, spotOf, TALL } from '../src/room';
import { freeSlot, pack, ROOM_FOR, seats, unpack, type Full } from '../src/store';

const shape = { outline: [[0, 0], [10, 0], [10, 20]] as [number, number][], art: { x: 0, y: 20, w: 10, h: 20 }, width: 10, height: 20, centroid: [6, 7] as [number, number], bridged: false };
const look = { metal: { name: 'เงิน', color: '#dfe3ea', metalness: 1, roughness: .2 }, cord: '#dfe3ea', finish: 'holo' as const, settings: { height: '120' } };
const bytes = (...b: number[]) => ({ type: 'image/png', data: Uint8Array.from(b).buffer });
const full = (id: string, slot: number, build: Full['kept']['build']): Full => ({ kept: { id, v: 1, at: 5, slot, name: 'แมว "ส้ม"', build, ...look, small: bytes(1, 2, 255) }, art: bytes(0, 200, 13, 10) });
const pieces = [
  full('a', 0, { kind: 'standy', shape: { ...shape, tabWidth: 22 }, base: { shape: 'circle', w: 70, d: 70, r: 35, slotW: 22, slotD: 3 }, thickness: 3 }),
  full('b', 1, { kind: 'charm', shape: { ...shape, hole: 1.75 }, thickness: 3, hanger: 'star' }),
  full('c', 2, { kind: 'cd', width: 50, hanger: 'ring', card: '#fff' }),
  full('d', 5, { kind: 'plush', shape, puff: .6, fabric: 'long' }),
];
const packed = async (all = pieces) => (await pack(all.map(f => f.kept), async id => all.find(f => f.kept.id === id)?.art)).file;
const read = async (file: Blob | string) => {
  const back: Full[] = []; let damaged = 0;
  for await (const f of unpack(new Blob([file]))) f ? back.push(f) : damaged++;
  return { back, damaged };
};

test('four steps of four: every slot has a place of its own, and back', () => {
  expect([ROWS, COLS, ROOM_FOR]).toEqual([4, 4, 16]);
  const seen = new Set<string>();
  for (let slot = 0; slot < ROOM_FOR; slot++) {
    const { row, col } = placeOf(slot);
    expect(row >= 0 && row < ROWS && col >= 0 && col < COLS, `slot ${slot}`).toBe(true);
    expect(slotOf(row, col)).toBe(slot);
    seen.add(`${row} ${col}`);
  }
  expect(seen.size).toBe(ROOM_FOR);
  expect(placeOf(0)).toEqual({ row: 1, col: 1 });     // the first piece stands near the middle
});

test('each step is higher and further back than the one before', () => {
  for (let col = 0; col < COLS; col++) for (let row = 1; row < ROWS; row++) {
    const a = spotOf(slotOf(row - 1, col)), b = spotOf(slotOf(row, col));
    expect(b.x).toBe(a.x);
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.z).toBeLessThan(a.z);
  }
  expect(spotOf(slotOf(0, 3)).x).toBe(-spotOf(slotOf(0, 0)).x);     // in the middle of the picture
});

test('two pieces never share a place', () => {
  const at = (...slots: number[]) => { const seat = seats(slots.map((slot, i) => ({ id: `${i}`, slot }))); return slots.map((_, i) => seat.get(`${i}`)); };
  expect(at()).toEqual([]);
  expect(at(3, 0, 15)).toEqual([3, 0, 15]);
  expect(at(3, 3, 0)).toEqual([3, 1, 0]);             // the second gives way, but not to where the third stands
  expect(at(16, 9000, 0)).toEqual([1, 2, 0]);
  const full = [...seats(Array.from({ length: ROOM_FOR }, (_, i) => ({ id: `${i}`, slot: 7 }))).values()];
  expect(full.sort((a, b) => a - b)).toEqual(Array.from({ length: ROOM_FOR }, (_, i) => i));
});

// The places as they are on screen, straight from the front and at 1.4 pixels to a millimetre. y goes down.
const MM = 1.4, spots = Array.from({ length: ROOM_FOR }, (_, slot) => { const { row, col } = placeOf(slot); return [100 + col * COL * MM, 600 - row * RISE * MM]; });
const over = (slot: number, x = 0, y = 0) => [spots[slot][0] + x * MM, spots[slot][1] + y * MM];
/** Lets go of a piece from place 0 with the pointer there. It is held `high` mm above its feet. */
const letGo = (pointer: number[], high: number, now: number | null = null) => placeUnder(pointer, [pointer[0], pointer[1] + high * MM], spots, MM, 0, now);

test('a piece goes where the pointer is put, wherever it is held', () => {
  for (let to = 1; to < ROOM_FOR; to++) for (const high of [10, 45, 85]) {
    expect(letGo(over(to), high), `on the board of ${to}, held at ${high}`).toBe(to);
    expect(letGo(over(to, 0, -45), high), `on what stands in ${to}, held at ${high}`).toBe(to);
    // By its feet, which then stand on the board.
    expect(letGo(over(to, 0, -high), high), `feet in ${to}, held at ${high}`).toBe(to);
    for (const x of [-30, 30]) expect(letGo(over(to, x, -20), high), `a little beside ${to}`).toBe(to);
  }
});
test('it does not fall back into its old place on the way to another', () => {
  const [x, y] = over(1), [a, b] = over(0);
  expect(letGo([a + (x - a) * .42, b + (y - b) * .42 - 45 * MM], 45)).toBe(1);
  expect(letGo([a + (x - a) * .1, b - 45 * MM], 45)).toBe(0);           // unless it was hardly moved
});
test('no gaps: above, below and between the steps there is always a place, and far off there is none', () => {
  const [left, right] = [slotOf(0, 0), slotOf(0, COLS - 1)].map(s => spots[s][0]), [low, high] = [spots[slotOf(0, 0)][1], spots[slotOf(ROWS - 1, 0)][1]];
  for (let x = left - COL * MM; x <= right + COL * MM; x += 20) for (let y = high - COL * MM; y <= low + COL * MM * .8; y += 20) expect(letGo([x, y], 45), `${x}, ${y}`).not.toBeNull();
  expect(letGo([right + 3 * COL * MM, low], 45)).toBeNull();
  expect(letGo([left, high - 3 * COL * MM], 45)).toBeNull();
});
test('between two places it stays with the one it was over', () => {
  const middle = [(over(1)[0] + over(3)[0]) / 2, over(1)[1] - 40];
  for (const now of [1, 3]) for (const x of [-4, 4]) expect(letGo([middle[0] + x, middle[1]], 45, now)).toBe(now);
});

test('pieces keep their size unless they do not fit', () => {
  expect(shrink(60, 100)).toBe(1);
  for (const [w, h, d] of [[300, 100, 0], [60, 250, 70], [80, 80, 150]]) {
    const k = shrink(w, h, d);
    expect(k).toBeLessThan(1);
    expect(w * k).toBeLessThan(COL);
    expect(h * k).toBeLessThanOrEqual(TALL + 1e-9);
  }
});

test('the first free slot', () => {
  expect(freeSlot([])).toBe(0);
  expect(freeSlot([0, 1, 3])).toBe(2);
  expect(freeSlot([0, 1, 3], 7)).toBe(7);
  expect(freeSlot([0, 1, 7], 7)).toBe(2);
});

test('a backup brings back what went in', async () => {
  const { back, damaged } = await read(await packed());
  expect(damaged).toBe(0);
  expect(back.map(f => f.kept)).toEqual(pieces.map(f => ({ ...f.kept, small: { type: 'image/png', data: expect.any(ArrayBuffer) } })));
  for (const [i, f] of back.entries()) {
    expect([...new Uint8Array(f.art.data)]).toEqual([...new Uint8Array(pieces[i].art.data)]);
    expect([...new Uint8Array(f.kept.small.data)]).toEqual([1, 2, 255]);
    expect(f.kept).not.toHaveProperty('art');
  }
});
test('a backup much bigger than what is read in one go', async () => {
  const big = Uint8Array.from({ length: 1_700_000 }, (_, i) => i * 7 + (i >> 8)), all = ['ก', 'ข', 'ค'].map((id, i) => ({ kept: { ...pieces[3].kept, id, name: 'แมวส้ม'.repeat(9), slot: i }, art: { type: 'image/png', data: big.buffer } }));
  const { back, damaged } = await read(await packed(all));
  expect([back.map(f => f.kept.id + f.kept.name), damaged]).toEqual([all.map(f => f.kept.id + f.kept.name), 0]);
  expect(back.every(f => Buffer.compare(Buffer.from(f.art.data), Buffer.from(big.buffer)) === 0)).toBe(true);
});
test('a backup of nothing, and one that says which pictures are gone', async () => {
  expect(await read(await packed([]))).toEqual({ back: [], damaged: 0 });
  const some = await pack(pieces.map(f => f.kept), async id => id === 'a' ? undefined : pieces[0].art);
  expect(some.missing).toBe(1);
  expect((await read(some.file)).back.map(f => f.kept.id)).toEqual(['b', 'c', 'd']);
});

test.each(['', 'null', '[]', '{"app":"other","v":1,"pieces":[\n]}', '{"app":"acrylic-maker","v":9,"pieces":[\n]}', '<svg/>', 'x'.repeat(3_000_000)])('not a backup: %.40s', async text => {
  await expect(read(text)).rejects.toThrow('not a shelf');
});
test('damaged pieces are left out, the others stay', async () => {
  const lines = (await (await packed()).text()).split('\n');
  const spoil: ((p: any) => void)[] = [
    p => { p.build.kind = 'boat'; }, p => { p.build.hanger = 'rope'; }, p => { p.build.shape.outline = [[0, 0]]; }, p => { p.build.shape.outline[1] = [1, null]; },
    p => { delete p.build.shape.hole; }, p => { p.slot = -1; }, p => { p.slot = 1.5; }, p => { p.finish = 'gold'; }, p => { p.metal = null; }, p => { p.settings = null; },
    p => { p.small.type = 'image/svg+xml'; }, p => { p.art.data = '%%%'; }, p => { delete p.art; }, p => { p.id = 7; },
  ];
  for (const s of spoil) {
    const p = JSON.parse(lines[2].slice(0, -1));
    s(p);
    const { back, damaged } = await read(lines.map((l, i) => i === 2 ? JSON.stringify(p) + ',' : l).join('\n'));
    expect([back.map(f => f.kept.id), damaged], String(s)).toEqual([['a', 'c', 'd'], 1]);
  }
  const whole = lines.join('\n'), cut = await read(whole.slice(0, whole.length - 60));
  expect([cut.back.map(f => f.kept.id), cut.damaged], 'a download that broke off').toEqual([['a', 'b', 'c'], 1]);
});
