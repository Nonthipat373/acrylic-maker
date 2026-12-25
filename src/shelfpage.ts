import { load } from './image';
import { COLOURS, COLS, placeOf, ROWS, slotOf } from './room';
import { Shelf } from './shelf';
import type { Stage } from './stage';
import { artOf, drop, freeSlot, fullOf, howMany, keep, pack, persist, readAll, reseat, ROOM_FOR, seats, unpack, type Full, type Kept, type Picture } from './store';

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const NAMES = { standy: 'สแตนดี้', charm: 'พวงกุญแจ', cd: 'กล่องซีดี', plush: 'ตุ๊กตา' };
/** Around the scene: the wall as it looks in this light. */
const paperAt = (night: boolean) => ({ name: '', paper: night ? '#22376b' : '#cbdfe3', ink: COLOURS.ink, dark: night });
/** Whether it was night when the shelf was last seen. Storage can be switched off; then it is morning again next time. */
const HOURS = 'shelf-hours';
const wasNight = () => { try { return localStorage.getItem(HOURS) === 'night'; } catch { return false; } };
const blobOf = (p: Picture) => new Blob([p.data], { type: p.type });
const FULL = `ชั้นเต็มแล้ว วางได้ ${ROOM_FOR} ชิ้น เอาออกสักชิ้นก่อน`;

/** Why the browser would not keep or read something, in words that say what to do. */
function why(e: unknown) {
  console.error(e);
  const name = (e as Error | null)?.name ?? '';
  return name === 'QuotaExceededError' ? 'พื้นที่เก็บของเบราว์เซอร์เต็มแล้ว เอาของบนชั้นออกบ้าง หรือลบไฟล์ในเครื่องก่อน'
    : `เบราว์เซอร์ไม่ให้เก็บของ ถ้าใช้โหมดไม่ระบุตัวตนอยู่ ลองเปิดในหน้าต่างปกติ (${name || e})`;
}

export interface Editor {
  /** The piece being worked on, ready to be kept. */
  full(id: string, slot: number): Promise<Full | null>;
  /** Goes on working on a kept piece. */
  resume(all: Full): Promise<void>;
  /** Called with the piece's id when it is no longer on the shelf. */
  gone(id: string): void;
  save(blob: Blob | null, name: string): void;
  /** The page has changed between shelf and editor. */
  turned(): void;
  busy(text: string | null): void;
  error(text: string | null): void;
}

export function shelfPage(stage: Stage, editor: Editor) {
  let shelf: Shelf;                      // from the first visit on, see sync()
  const spots = $('spots'), buttons = new Map<string, HTMLButtonElement>();
  let open = false, picked: string | null = null, pushed = false;
  let removed: Full | null = null, noteTimer = 0, night = wasNight();

  const count = (n: number) => { $('shelfTally').textContent = n ? `${n}` : ''; $('shelfTally').hidden = !n; };
  void howMany().then(count, () => {});

  /** Brings the shelf in line with what is stored, which another tab may have changed. Returns how many pieces cannot be shown. */
  const read = () => reading ??= sync().finally(() => { reading = null; });
  let reading: Promise<number> | null = null, moves = 0;
  async function sync() {
    if (!shelf) {
      await new Promise(r => setTimeout(r, 30));         // so that it is seen to be busy: the room takes a moment to build
      shelf = new Shelf(stage.mirror, stage.soft, () => { if (open) stage.draw(); });
      shelf.moved = place;
      shelf.setNight(night, true);
    }
    const before = moves, all = await readAll(), fresh = new Map<Kept, HTMLCanvasElement>(), broken = new Set<Kept>();
    for (const { id } of shelf.order) if (!all.some(k => k.id === id)) shelf.take(id);
    for (const kept of all) {
      if (shelf.get(kept.id)?.at === kept.at) continue;
      try { fresh.set(kept, await load(blobOf(kept.small))); } catch (e) { console.error(kept.id, e); broken.add(kept); }
    }
    // What cannot be shown takes no place away from what can.
    const shown = all.filter(k => !broken.has(k)), seat = seats(shown), astray = shown.filter(k => k.slot !== seat.get(k.id));
    for (const { id } of broken) shelf.take(id);
    if (moves === before) {              // otherwise what was read is older than what is seen
      shelf.move(new Map(shown.filter(k => !fresh.has(k) && shelf.get(k.id)?.slot !== seat.get(k.id)).map(k => [k.id, seat.get(k.id)!])));
      if (astray.length) await reseat(new Map(astray.map(k => [k.id, seat.get(k.id)!]))).catch(console.error);
    }
    for (const [kept, small] of fresh) {
      kept.slot = freeSlot([...shelf.slots].filter(slot => slot !== shelf.get(kept.id)?.slot), seat.get(kept.id)!);
      try { shelf.put(kept, small); } catch (e) { console.error(kept.id, e); broken.add(kept); }
    }
    return broken.size;
  }

  function note(text: string | null, kind: 'info' | 'bad' = 'info', undo = false) {
    clearTimeout(noteTimer);
    $('shelfNote').hidden = text === null;
    $('shelfNote').classList.toggle('bad', kind === 'bad');
    $('shelfNoteText').textContent = text ?? '';
    $('undo').hidden = !undo;
    if (!undo) removed = null;
    if (text !== null) noteTimer = window.setTimeout(() => note(null), undo ? 10000 : kind === 'bad' ? 12000 : 5000);
  }

  function pick(id: string | null, at?: [number, number]) {
    picked = id;
    const kept = id ? shelf.get(id) : null;
    $('picked').hidden = !kept; $('shelfDock').hidden = !!kept;
    for (const [i, b] of buttons) b.setAttribute('aria-pressed', `${i === id}`);
    if (!kept) return;
    $('pickedKind').textContent = NAMES[kept.build.kind];
    $('pickedName').textContent = kept.name;
    shelf.poke(kept.id, at);
  }

  /** Moves a piece to another place. Whatever stands there takes its old one. */
  async function move(id: string, slot: number) {
    const kept = shelf.get(id), other = shelf.at(slot);
    if (!kept || kept.slot === slot) return;
    const to = new Map([[id, slot]]);
    if (other) to.set(other.id, kept.slot);
    moves++;
    shelf.move(to);
    list();
    const { row, col } = placeOf(slot);
    $('shelfSaid').textContent = `ย้ายไปขั้นที่ ${row + 1} ช่องที่ ${col + 1}`;
    try { await reseat(to); }
    catch (e) { await read().catch(() => {}); list(); note(why(e), 'bad'); }      // back to what is stored
  }

  /** One button over each piece, so that they can be tapped, reached with the keyboard and read out. */
  function list() {
    const order = shelf.order, had = document.activeElement;
    for (const [id, b] of buttons) if (!shelf.get(id)) { b.remove(); buttons.delete(id); }
    for (const kept of order) {
      let b = buttons.get(kept.id);
      if (!b) {
        b = document.createElement('button');
        b.type = 'button';
        b.dataset.id = kept.id;
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', () => pick(kept.id));      // the keyboard; for pointers see below
        b.addEventListener('keydown', e => {
          const way = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 0], ArrowDown: [-1, 0] }[e.key], now = shelf.get(kept.id);
          if (!way || !now) return;
          e.preventDefault();
          const at = placeOf(now.slot), row = at.row + way[0], col = at.col + way[1];
          if (row >= 0 && row < ROWS && col >= 0 && col < COLS) void move(kept.id, slotOf(row, col));
        });
        buttons.set(kept.id, b);
      }
      b.setAttribute('aria-label', `${NAMES[kept.build.kind]} ${kept.name}`);
      spots.append(b);
    }
    if (had instanceof HTMLButtonElement && had.isConnected) had.focus();
    count(order.length);
    $('shelfCount').textContent = order.length ? `วางแล้ว ${order.length} จาก ${ROOM_FOR} ชิ้น` : 'ชั้นยังว่างอยู่';
    $('shelfHint').textContent = order.length ? 'แตะเพื่อแก้หรือเอาออก กดค้างแล้วลากย้ายที่ได้' : 'ทำเสร็จสักชิ้นแล้วกด "เก็บเข้าชั้น" ได้เลย';
    $<HTMLButtonElement>('backup').disabled = !order.length;
    place();
  }
  function place() {
    for (const [id, b] of buttons) {
      const r = shelf.boxOf(id);
      b.hidden = !r;
      if (r) b.style.cssText = `width:${(r.right - r.left).toFixed(1)}px;height:${(r.bottom - r.top).toFixed(1)}px;transform:translate(${r.left.toFixed(1)}px,${r.top.toFixed(1)}px)`;
    }
  }

  /** Space the title and the buttons take up. */
  function fit() {
    const head = $('shelfHead').getBoundingClientRect(), dock = $('docks').getBoundingClientRect(), narrow = innerWidth <= 860 && innerHeight > innerWidth;
    stage.setInsets({ top: narrow ? head.bottom : 16, right: 0, left: 0, bottom: innerHeight - dock.top + 6 });
  }

  type Fall = { kept: Kept; small: HTMLCanvasElement };
  async function enter(fall?: Fall) {
    let problem = '';
    editor.busy('กำลังเปิดชั้น');
    try {
      const broken = await read();
      if (broken) problem = `${broken} ชิ้นเปิดไม่ได้เพราะข้อมูลที่เก็บไว้เสีย ถ้ามีไฟล์สำรอง ลองกด "กู้คืน"`;
    } catch (e) { problem = why(e); }
    if (fall) shelf.put(fall.kept, fall.small);
    await stage.prepare(shelf);
    editor.busy(null);
    if (!here()) { if (!open) shelf.rest(); return; }      // left again in the meantime
    open = true;
    $('app').classList.add('on-shelf');
    $('shelf').hidden = false;
    $('view').inert = true;
    pick(null);
    note(problem || null, 'bad');
    list();
    editor.turned();
    stage.show(shelf);
    shelf.rise();
    if (fall) { shelf.put(fall.kept, fall.small, true); }
    $('shelfTitle').focus({ preventScroll: true });
  }
  function leave() {
    if (!open) return;
    open = false;
    pick(null);
    note(null);
    $('app').classList.remove('on-shelf');
    $('shelf').hidden = true;
    $('view').inert = false;
    stage.show(null);
    shelf.rest();
    editor.turned();
    $('view').focus({ preventScroll: true });
  }

  // The address says which page is open, so going back on a phone closes the shelf rather than the site.
  const here = () => location.hash === '#my-shelf';        // not the id of anything, or the browser would scroll to it
  let falling: Fall | undefined;
  addEventListener('hashchange', () => { if (here() && !open) { const f = falling; falling = undefined; void enter(f); } else if (!here()) { pushed = false; leave(); } });
  const go = (fall?: Fall) => {
    if (here()) { if (open || fall) void enter(fall); return; }      // on its way already
    falling = fall; pushed = true; location.hash = 'my-shelf';
  };
  const back = () => {
    if (pushed) { pushed = false; return history.back(); }          // once, however often someone taps
    history.replaceState(null, '', location.pathname + location.search);
    leave();
  };

  const hours = document.querySelectorAll<HTMLInputElement>('input[name=hours]');
  for (const h of hours) {
    h.checked = (h.value === 'night') === night;
    h.addEventListener('change', () => {
      night = h.value === 'night';
      shelf.setNight(night);
      editor.turned();
      try { localStorage.setItem(HOURS, h.value); } catch { /* it will be morning again next time */ }
    });
  }

  let storing = false;
  /** Keeps the piece in the editor, in its old place if it came from here. */
  async function store(place: () => { id: string; slot: number } | null) {
    if (storing) return;
    storing = true;
    editor.error(null);
    editor.busy('กำลังเก็บเข้าชั้น');
    try {
      await read();
      const again = place();             // only now: a new picture may have come in while reading
      if (!again && shelf.count >= ROOM_FOR) return editor.error(FULL);
      // It may have been moved while it was in the editor.
      const full = await editor.full(again?.id ?? crypto.randomUUID(), again ? shelf.get(again.id)?.slot ?? freeSlot(shelf.slots, again.slot) : freeSlot(shelf.slots));
      if (!full) return;
      await keep(full);
      void persist();
      go({ kept: full.kept, small: await load(blobOf(full.kept.small)) });
    } catch (e) { editor.error(why(e)); }
    finally { storing = false; if (!falling && !here()) editor.busy(null); }
  }

  let taking = false;
  async function takeOut(id: string) {
    const shown = shelf.get(id);
    if (!shown || taking) return;
    taking = true;
    try {
      const { kept, art } = await fullOf(id);
      await drop(id);
      pick(null);
      shelf.remove(id);
      list();
      editor.gone(id);
      note(`เอา${NAMES[shown.build.kind]}ออกแล้ว`, 'info', !!(kept && art));
      removed = kept && art ? { kept: { ...kept, slot: shown.slot }, art } : null;
      if (removed) $('undo').focus({ preventScroll: true });
    } catch (e) { note(why(e), 'bad'); }
    finally { taking = false; }
  }
  async function undo() {
    const full = removed;
    if (!full) return;
    note(null);
    full.kept.slot = freeSlot(shelf.slots, full.kept.slot);
    try {
      await keep(full);
      shelf.put(full.kept, await load(blobOf(full.kept.small)), true);
      list();
      buttons.get(full.kept.id)?.focus({ preventScroll: true });
    } catch (e) { note(why(e), 'bad', true); removed = full; }      // still in hand, to try again
  }

  let restoring = false;
  /** Adds what the shelf does not have. What is there stays as it is: it may be newer than the backup. */
  async function restore(file: File) {
    if (restoring) return;
    restoring = true;
    let back = 0, here = 0, left = 0, damaged = 0, trouble = '';
    note('กำลังกู้คืน');
    try { await read(); }                // another tab may have put things here
    catch (e) { restoring = false; return note(why(e), 'bad'); }
    try {
      for await (const full of unpack(file)) {
        if (!full) damaged++;
        else if (shelf.get(full.kept.id)) here++;
        else if (shelf.count >= ROOM_FOR) left++;
        else {
          const small = await load(blobOf(full.kept.small)).catch(() => null);
          if (!small) { damaged++; continue; }
          full.kept.slot = freeSlot(shelf.slots, full.kept.slot < ROOM_FOR ? full.kept.slot : 0);
          try { shelf.put(full.kept, small, true); } catch (e) { console.error(e); damaged++; continue; }
          try { await keep(full); } catch (e) { shelf.take(full.kept.id); trouble = why(e); break; }
          back++;
        }
      }
    } catch { trouble = 'ไฟล์นี้ไม่ใช่ไฟล์สำรองของชั้น ต้องเป็นไฟล์ที่ได้จากปุ่ม "สำรองไว้"'; }
    restoring = false;
    list();
    const rest = [here && `${here} ชิ้นมีบนชั้นอยู่แล้ว`, left && `${left} ชิ้นไม่ได้วางเพราะชั้นเต็ม`, damaged && `${damaged} ชิ้นเปิดไม่ได้เพราะข้อมูลเสีย`].filter(Boolean);
    const said = [back && `กู้คืนแล้ว ${back} ชิ้น`, ...rest.map((s, i) => back || i ? `อีก ${s}` : s), trouble];
    note(said.filter(Boolean).join(' ') || 'ในไฟล์นี้ไม่มีชิ้นงานเลย', left || damaged || trouble ? 'bad' : 'info');
  }

  $('openShelf').onclick = () => go();
  $('leaveShelf').onclick = back;
  $('unpick').onclick = () => { const b = picked && buttons.get(picked); pick(null); if (b) b.focus(); };
  $('takeOut').onclick = () => { if (picked) void takeOut(picked); };
  $('undo').onclick = () => void undo();
  $('edit').onclick = async () => {
    const kept = picked && shelf.get(picked);
    if (!kept) return;
    try {
      const { kept: now, art } = await fullOf(kept.id);
      if (!now) { await read(); pick(null); list(); return note('เอาชิ้นนี้ออกจากชั้นไปแล้วในอีกหน้าต่างหนึ่ง', 'bad'); }
      if (!art) return note('รูปเต็มของชิ้นนี้หายไปแล้ว เลยหยิบมาแก้ไม่ได้ ถ้ามีไฟล์สำรอง ให้เอาชิ้นนี้ออกก่อนแล้วกด "กู้คืน"', 'bad');
      await editor.resume({ kept: { ...now, slot: kept.slot }, art });
      back();
    } catch (e) { note(why(e), 'bad'); }
  };
  $('saveShelf').onclick = async () => { pick(null); editor.save(await stage.shot(), 'my-shelf.png'); };
  $('backup').onclick = async () => {
    note('กำลังทำไฟล์สำรอง');
    try {
      const broken = await read(), { file, missing } = await pack(shelf.order, artOf), lost = broken + missing;
      editor.save(file, 'my-shelf.json');
      if (lost) note(`สำรองได้ ${shelf.count - missing} ชิ้น อีก ${lost} ชิ้นไม่ได้อยู่ในไฟล์เพราะข้อมูลเสีย`, 'bad');
      else note('ได้ไฟล์สำรองแล้ว เก็บไว้ดี ๆ นะ เอาไว้กู้คืนหรือย้ายไปเครื่องอื่นได้');
    } catch (e) { note(why(e), 'bad'); }
  };
  $<HTMLInputElement>('restore').addEventListener('change', e => {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (file) void restore(file);
  });

  // A click or a tap picks a piece. Held and dragged, it goes to another place; until it is dragged nothing is lifted.
  // Dragging anything else turns the view a little, and so does a finger that brushes over a piece without resting on it first.
  const REST = 200, SHAKY = 18;          // a hand is never quite still: a slip shorter than this is still a click
  let from: { x: number; y: number; id: number; piece: string | undefined; does: 'hold' | 'turn' | null; far: number; last: number; since: number } | null = null;
  let spent = 0;                         // when a pointer last did something, so that the click which follows it does nothing more
  spots.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button) return;
    if (from) letGo(null);               // its end was missed
    from = { x: e.clientX, y: e.clientY, id: e.pointerId, piece: (e.target as Element).closest('button')?.dataset.id, does: null, far: 0, last: e.clientX, since: e.timeStamp };
    spent = 0;
  });
  spots.addEventListener('pointermove', e => {
    if (!from || e.pointerId !== from.id) return;
    if (!e.buttons) return letGo(null);              // let go over something else
    from.far = Math.max(from.far, Math.hypot(e.clientX - from.x, e.clientY - from.y));
    if (!from.does) {
      const mouse = e.pointerType === 'mouse', holds = from.piece && (mouse || e.timeStamp - from.since >= REST);
      if (from.far < (holds ? SHAKY : mouse ? 7 : 10)) return;
      from.does = holds ? 'hold' : 'turn';
      if (holds) shelf.grab(from.piece!, from.x, from.y, e.clientX, e.clientY);
      $('shelf').classList.toggle('holding', !!holds);
      spots.setPointerCapture(e.pointerId);
    }
    if (from.does === 'hold') return void shelf.carry(e.clientX, e.clientY);
    shelf.drag(e.clientX - from.last, true);
    from.last = e.clientX;
  });
  const letGo = (slot: number | null, ended = false) => {
    if (!from) return;
    const { piece, does, far, x, y } = from;
    from = null;
    if (does === 'hold') {
      shelf.drop();
      $('shelf').classList.remove('holding');
      if (slot !== null) void move(piece!, slot);
    }
    const tap = ended && piece && far < SHAKY;
    if (tap) pick(piece, [x, y]);
    if (tap || does) spent = performance.now();
  };
  spots.addEventListener('pointerup', e => { if (e.pointerId === from?.id) letGo(from.does === 'hold' ? shelf.carry(e.clientX, e.clientY) : null, true); });
  spots.addEventListener('pointercancel', e => { if (e.pointerId === from?.id) letGo(null); });
  spots.addEventListener('contextmenu', e => { if (from?.piece) e.preventDefault(); });      // what else a long press would do
  spots.addEventListener('click', e => {
    if (e.detail && spent && performance.now() - spent < 1000) e.stopPropagation();
    else if (e.target === spots) pick(null);
  }, true);
  spots.addEventListener('wheel', e => { e.preventDefault(); shelf.drag(-(e.deltaX || e.deltaY) * .6); }, { passive: false });
  addEventListener('keydown', () => $('shelf').classList.add('keys'), true);
  addEventListener('pointerdown', () => $('shelf').classList.remove('keys'), true);
  addEventListener('keydown', e => {
    if (!open || e.key !== 'Escape') return;
    if (from?.does === 'hold') return letGo(null);
    if (picked) $('unpick').click(); else back();
  });

  new ResizeObserver(() => { if (open) fit(); }).observe($('shelfHead'));
  new ResizeObserver(() => { if (open) fit(); }).observe($('docks'));
  if (here()) void enter();
  return { get open() { return open; }, get paper() { return paperAt(night); }, store, fit, close: back };
}
