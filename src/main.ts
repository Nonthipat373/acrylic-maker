import '@fontsource/kodchasan/600.css';
import '@fontsource/kodchasan/700.css';
import '@fontsource/anuphan/400.css';
import '@fontsource/anuphan/500.css';
import '@fontsource/anuphan/600.css';
import './style.css';
import { demoSvg } from './demo';
import { buildBase, hangAngle, tipAngle, type BaseShape, type Mask } from './geometry';
import { METALS, type Hanger, type Metal } from './hanger';
import { caseSize } from './cdcase';
import { ART_MAX, canvas, contentBox, COVER, coverOf, cutAi, cutColour, load, maskOf, pictureOf, secondChoice, silhouette, SMALL_MAX, suggest, type Box, type CutMode } from './image';
import { cutting } from './device';
import type { Fabric } from './fabric';
import type { Finish } from './finish';
import { mainColour, papers, type Paper } from './palette';
import { FEW, puff } from './plush';
import { exactShape, shapeOf } from './shapes';
import { shelfPage } from './shelfpage';
import { Stage } from './stage';
import type { Build, Full, Kind, Picture } from './store';
import { caseSheet, charmSheet, cutSheet, plushSheet, SEAM, standySheet, type Sheet } from './svg';

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const num = (id: string) => +$<HTMLInputElement>(id).value;
const radio = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value;
const slide = (id: string, v: number) => { const e = $<HTMLInputElement>(id); e.value = `${v}`; e.dispatchEvent(new Event('show')); };
const setRadio = (name: string, v: string) => { document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${v}"]`)!.checked = true; };

const stage = new Stage($<HTMLCanvasElement>('view'));
let source: HTMLCanvasElement;
let art: HTMLCanvasElement;
let artUrl = '';
let mask: Mask;
let sheets: Paper[] = [];
let made: (() => Sheet) | null = null;       // what the files hold, worked out when someone wants to see it
let built: Build | null = null;               // what the shelf needs to know about the piece
let wide = 0;                               // the whole picture as printed, in mm
let main = '#f0c25a';
let kind: Kind = 'standy';
let box: Box;                          // part of the picture that goes on a CD cover
let cover: HTMLCanvasElement;
let fileName = 'standy', sampled = true;
let job = 0;
let aiResult: HTMLCanvasElement | null = null;

function busy(text: string | null) {
  $('busy').hidden = text === null;
  $('busy').textContent = text ?? '';
}
function error(text: string | null) {
  $('error').hidden = text === null;
  $('error').textContent = text ?? '';
}
const paint = () => new Promise<void>(r => setTimeout(r, 30));

async function open(blob: Blob, name: string, sample = false, again: Full | null = null) {
  const id = ++job;
  error(null);
  let next: HTMLCanvasElement;
  try { next = await load(blob); }
  catch {
    if (id === job) error('เปิดไฟล์นี้ไม่ได้ ลองใช้ PNG, JPG หรือ WebP');
    return;
  }
  if (id !== job) return;
  source = next; aiResult = done = pending = null;
  box = contentBox(source);
  // Faces sit high in tall pictures, so a cover starts there rather than in the middle.
  slide('coverZoom', 100); slide('coverX', 0); slide('coverY', !box.clear && box.h > box.w * 1.15 ? -60 : 0);
  if (!sample) {
    $('uploadText').textContent = 'เปลี่ยนรูป';
    $('uploadText').dataset.name = name;
  }
  fileName = (again ? name : name.replace(/\.[^.]+$/, '')) || 'standy';
  sampled = sample;
  from = again && { canvas: source, picture: again.art };
  setEditing(again && { id: again.kept.id, slot: again.kept.slot, kind: again.kept.build.kind });
  if (again) {
    wear(again);
    await separate(true);
    const paper = +again.kept.settings.paper || 0;
    if (source === next && sheets[paper]) { document.querySelectorAll<HTMLInputElement>('input[name=paper]')[paper].checked = true; usePaper(sheets[paper]); rebuild(); }
    return;
  }
  const first = suggest(source), skip = first === 'ai' && cutting.wasClosed;
  setRadio('cut', skip ? secondChoice(source) : first);
  await separate(true);
  if (skip && source === next) error('ครั้งที่แล้วเว็บปิดไปเองตอนตัดพื้นหลัง น่าจะเพราะหน่วยความจำเต็ม รอบนี้เลยยังไม่ตัดให้ ถ้าอยากลองใหม่ กด "ปรับแต่ง" แล้วเลือก "ตัดอัตโนมัติ"');
}

/** Which way `art` was cut, and the one being worked on. */
let done: CutMode | null = null, pending: CutMode | null = null;

async function cut(mode: CutMode, id: number): Promise<HTMLCanvasElement> {
  if (mode === 'none') return source;
  if (mode === 'colour') {
    busy('กำลังลบสีพื้น');
    await paint();
    return cutColour(source, num('tolerance'));
  }
  busy('กำลังเตรียมตัดพื้นหลัง');
  const from = source;
  if (aiResult) return aiResult;
  cutting.begin();
  try {
    const result = await cutAi(from, p => {
      if (id === job) busy(p < 100 ? `กำลังโหลดตัวช่วยตัดพื้นหลัง ${Math.round(p)}%` : 'กำลังตัดพื้นหลัง รอแป๊บนะ');
    });
    cutting.wasClosed = false;
    if (from === source) aiResult = result;
    return result;
  } finally { cutting.end(); }
}

async function separate(fresh = false) {
  const id = ++job;
  let mode = kind === 'cd' ? 'none' : radio('cut') as CutMode, next: HTMLCanvasElement, nextMask: Mask;   // a cover uses the whole picture
  error(null);
  $<HTMLButtonElement>('keep').disabled = true;       // until the piece on screen is the one of this picture
  for (;;) {
    pending = mode;
    if (kind !== 'cd') setRadio('cut', mode);
    $('tolRow').hidden = mode !== 'colour';
    $('aiHint').hidden = mode !== 'ai';
    try { next = await cut(mode, id); }
    catch (e) {
      if (id !== job) return;
      console.error(e);
      const why = (e as Error).message.replace(/^(\w*Error: )+(?=\w+: )/, '').slice(0, 100);   // shown, so a photo of the screen tells us
      error(why.includes('Download')
        ? `โหลดตัวช่วยตัดพื้นหลังไม่ได้ เช็กเน็ตแล้วรีเฟรชหน้านี้ หรือใช้ "ลบสีพื้น" แทนก่อน (${why})`
        : `ตัดอัตโนมัติไม่สำเร็จ กด "ตัดอัตโนมัติ" ลองอีกที หรือใช้ "ลบสีพื้น" แทนก่อน (${why})`);
      mode = mode === 'ai' ? secondChoice(source) : 'none';
      continue;
    }
    if (id !== job) return;
    nextMask = maskOf(next);
    // A first cut that leaves next to nothing is no use: try the next best, then keep the picture as it came.
    if (!fresh || mode === 'none' || nextMask.data.reduce((n, v) => n + v, 0) > nextMask.data.length * .005) break;
    mode = mode === 'ai' ? secondChoice(source) : 'none';
  }
  busy(null);
  done = mode; pending = null;
  art = next;
  mask = nextMask;
  URL.revokeObjectURL(artUrl);
  artUrl = '';
  stage.setArt(art);
  mixPapers(fresh);
  rebuild();
  if (fresh) stage.dropIn();
}

function mixPapers(fresh: boolean) {
  const { c, x } = canvas(120, 120);
  x.drawImage(art, 0, 0, c.width, c.height);
  const px = x.getImageData(0, 0, c.width, c.height).data;
  sheets = papers(px);
  main = mainColour(px);
  document.documentElement.style.setProperty('--main', main);
  useMetal();
  const chosen = fresh ? 0 : Math.max(0, [...document.querySelectorAll<HTMLInputElement>('input[name=paper]')].findIndex(r => r.checked));
  $('papers').querySelectorAll('label').forEach(l => l.remove());
  sheets.forEach((p, i) => {
    const label = document.createElement('label'), input = document.createElement('input'), dot = document.createElement('span');
    Object.assign(input, { type: 'radio', name: 'paper', value: `${i}`, checked: i === chosen });
    input.setAttribute('aria-label', p.name);
    label.title = p.name;
    dot.style.setProperty('--c', p.paper);
    input.addEventListener('change', () => usePaper(p));
    label.append(input, dot);
    $('papers').append(label);
  });
  usePaper(sheets[chosen]);
}
let dress: { metal: Metal; cord: string };
function useMetal() {
  const metal = METALS[radio('metal')], strap = radio('hanger') === 'strap';
  // On a strap the swatch dyes the cord; its cap stays metal even in the picture's colour.
  dress = { metal: metal ?? (strap ? METALS.silver : { name: '', color: main, metalness: .15, roughness: .28 }), cord: metal?.color ?? main };
  stage.setMetal(dress.metal, dress.cord);
}
let paper: Paper | null = null;
function usePaper(p: Paper) {
  paper = p;
  if (!shelf.open) dressPage(p);
  stage.setPaper(p);
}
function dressPage(p: Paper) {
  const css = document.documentElement.style;
  css.setProperty('--paper', p.paper);
  css.setProperty('--ink', p.ink);
  css.setProperty('--on', p.dark ? '#fff' : p.ink);
}

/** Keeps the standy centred in the part of the window no control covers. */
function fit() {
  if (shelf.open) return shelf.fit();
  const H = innerHeight, narrow = innerWidth <= 860;
  const head = $('title').getBoundingClientRect();
  const dock = $('dock').getBoundingClientRect(), tray = $('hangers').getBoundingClientRect();
  const covered = tray.height ? tray.top : dock.top;
  document.documentElement.style.setProperty('--dock', `${H - covered + 16}px`);
  const panel = $('panel').hidden ? null : $('panel').getBoundingClientRect();
  // With the panel open the piece moves over, and the row of kinds would cover it unless there is room to keep clear of both.
  const kinds = $('title').querySelector('.kind')!.getBoundingClientRect().right;
  stage.setInsets({
    top: narrow ? head.bottom : 0, left: panel && !narrow && panel.left - kinds > 380 ? kinds : 0,
    right: panel && !narrow ? innerWidth - panel.left : 0,
    bottom: H - (panel && narrow ? panel.top : covered),
  });
}
new ResizeObserver(fit).observe($('dock'));
new ResizeObserver(fit).observe($('panel'));
new ResizeObserver(fit).observe($('hangers'));
new ResizeObserver(fit).observe($('title'));
addEventListener('resize', fit);
void document.fonts.ready.then(fit);

let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; rebuild(); });
}

/** `exact` waits for the final outline; otherwise a draft may stand in for a moment. */
function rebuild(exact = false) {
  if (!mask) return;
  const notes = { standy: makeStandy, charm: makeCharm, cd: makeCd, plush: makePlush }[kind](exact);
  for (const id of ['saveSvg', 'savePng', 'saveShot']) $<HTMLButtonElement>(id).disabled = !notes;
  $<HTMLButtonElement>('keep').disabled = !notes || !!pending;
  if (!notes || !made) {
    made = built = null;
    $('notes').replaceChildren();
    $('sheet').replaceChildren();
    error('ไม่เหลืออะไรในรูปเลย ลด "ลบสีใกล้เคียง" ลง หรือเลือก "ไม่ตัด"');
    return;
  }
  if ($('error').textContent?.startsWith('ไม่เหลือ')) error(null);
  drawSheet();
  const dpi = (kind === 'cd' ? cropped : art.width) / wide * 25.4;
  if (dpi < 150) notes.push([`รูปละเอียดแค่ ${dpi.toFixed(0)} dpi พิมพ์ออกมาอาจแตก ลองใช้รูปใหญ่กว่านี้หรือลดขนาดชิ้นงาน`, true]);
  $('notes').replaceChildren(...notes.map(([text, warn]) => {
    const li = document.createElement('li');
    li.textContent = text; li.classList.toggle('warn', warn);
    return li;
  }));
}

type Notes = [text: string, warn: boolean][];
const BRIDGED: Notes[0] = ['รูปมีหลายส่วนที่ไม่ติดกัน เลยเชื่อมด้วยอะคริลิกใสให้เป็นแผ่นเดียว', false];
function makeStandy(exact: boolean): Notes | null {
  const t = +radio('thickness');
  const s = (exact ? exactShape : shapeOf)('standy', mask, { height: num('height'), margin: num('margin'), thickness: t, tabWidth: num('tabWidth'), tabShift: num('tabShift') / 100 }, rebuild);
  if (!s) return null;
  const b = buildBase(radio('base') as BaseShape, num('baseSize'), s.tabWidth, t);
  made = () => standySheet(s, b, t); wide = s.art.w;
  built = { kind: 'standy', shape: s, base: b, thickness: t };
  stage.buildStandy(s, b, t);
  const list: Notes = [[`ตัวสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. ช่องเสียบ ${b.slotW.toFixed(2)} × ${b.slotD.toFixed(2)} มม.`, false]];
  if (tipAngle(s, b, t) < 10) list.push(['แบบนี้ล้มง่าย ขยายฐานหรือลดความสูงลงหน่อย', true]);
  if (b.w > num('baseSize') + .01) list.push([`ขยายฐานเป็น ${b.w.toFixed(0)} มม. ให้แล้ว เดือยจะได้ใส่พอดี`, false]);
  if (s.bridged) list.push(BRIDGED);
  return list;
}
function makeCharm(exact: boolean): Notes | null {
  const c = (exact ? exactShape : shapeOf)('charm', mask, { size: num('height'), margin: num('margin'), holeShift: num('holeShift') / 100 }, rebuild);
  if (!c) return null;
  made = () => charmSheet(c); wide = c.art.w;
  built = { kind: 'charm', shape: c, thickness: +radio('thickness'), hanger: radio('hanger') as Hanger };
  stage.buildCharm(c, +radio('thickness'), radio('hanger') as Hanger);
  const lean = Math.abs(hangAngle(c));
  const list: Notes = [[`สูง ${c.height.toFixed(0)} มม. กว้าง ${c.width.toFixed(0)} มม. รวมหู รูห้อย ${(c.hole * 2).toFixed(1)} มม.`, false]];
  if (lean > 6) list.push([`ห้อยแล้วเอียงราว ${lean.toFixed(0)} องศา ถ้าอยากให้ตรง เลื่อนรูกลับมาที่ 0%`, true]);
  if (c.bridged) list.push(BRIDGED);
  return list;
}
let slid = -Infinity, refine = 0;      // when a slider last moved
function makePlush(exact: boolean): Notes | null {
  const s = (exact ? exactShape : shapeOf)('plush', mask, { height: num('height'), margin: num('border') }, rebuild);
  if (!s) return null;
  const moving = !exact && performance.now() - slid < 120;
  clearTimeout(refine);
  if (moving) refine = window.setTimeout(() => { if (kind === 'plush') rebuild(); }, 130);
  const body = puff(s.outline, num('puff') / 100, moving ? FEW : undefined);
  made = () => plushSheet(s, body.stretch); wide = s.art.w * body.stretch;
  built = { kind: 'plush', shape: s, puff: num('puff') / 100, fabric: radio('fabric') as Fabric };
  stage.buildPlush(s, body);
  const list: Notes = [
    [`ตุ๊กตาสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. หนาราว ${(body.depth * 2).toFixed(0)} มม.`, false],
    [`แพตเทิร์นใหญ่กว่าตัวจริง ${((body.stretch - 1) * 100).toFixed(0)}% เพราะยัดใยแล้วผ้าจะโค้ง และเผื่อตะเข็บไว้ให้แล้ว ${SEAM} มม. ผ้าแต่ละชนิดยืดไม่เท่ากัน ลองเย็บกับเศษผ้าก่อน`, false],
    ['หันด้านที่มีลายเข้าหากันแล้วเย็บตามเส้นประ เว้นช่องข้างล่างราว 4 ซม. ไว้กลับผ้ากับยัดใย', false],
  ];
  if (s.bridged) list.push(['รูปมีหลายส่วนที่ไม่ติดกัน เลยเชื่อมด้วยผ้าขาวให้เป็นตัวเดียว', false]);
  return list;
}
let cropped = 0;                       // picture pixels across the cover
let coverIs = '', coverFrom: HTMLCanvasElement;
function makeCd(): Notes {
  const width = num('height'), size = caseSize(width);
  const place = [num('coverZoom') / 100, num('coverX') / 100, num('coverY') / 100] as const, colours = [sheets[2].paper, sheets[1].paper];
  if (coverFrom !== source || coverIs !== `${place} ${colours}`) {
    const r = coverOf(source, box, ...place, colours);
    coverFrom = source; coverIs = `${place} ${colours}`;
    cover = r.cover;
    cropped = COVER / r.scale;
    stage.setCover(cover, colours[1]);
  }
  made = () => caseSheet(width); wide = size.cover;
  built = { kind: 'cd', width, hanger: radio('hanger') as Hanger, card: colours[1] };
  stage.buildCd(width, radio('hanger') as Hanger);
  return [
    [`กล่องกว้าง ${width} มม. สูง ${size.height.toFixed(0)} มม. ปก ${size.cover.toFixed(1)} × ${size.cover.toFixed(1)} มม.`, false],
    ['กล่องเปล่าแต่ละร้านขนาดไม่เท่ากัน ก่อนพิมพ์ให้วัดของจริงแล้วตั้งความกว้างกล่องให้ตรง', false],
  ];
}

function drawSheet() {
  if (!made || $('sheet').hidden) return;
  if (kind !== 'cd' && !artUrl) {
    // Packing a big picture takes a while, so it waits until someone looks at the sheet.
    const from = art;
    from.toBlob(b => { if (b && from === art && !artUrl) { artUrl = URL.createObjectURL(b); drawSheet(); } });
  }
  const sheet = made();
  $('sheet').innerHTML = kind === 'cd' ? cutSheet(sheet, cover.toDataURL('image/png')) : cutSheet(sheet, artUrl, kind === 'plush' ? undefined : artUrl);
  const svg = $('sheet').querySelector('svg')!;
  // Artwork shows above the translucent sheet on screen; the exported file is untouched.
  svg.prepend(svg.querySelector('#CutContour')!);
  for (const { x, text } of sheet.labels) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    el.setAttribute('x', `${x}`); el.setAttribute('y', `${sheet.h}`);
    el.setAttribute('text-anchor', 'middle'); el.setAttribute('class', 'dim');
    el.style.fontSize = `${Math.max(sheet.w, sheet.h) / 38}px`;
    el.textContent = text;
    svg.append(el);
  }
}

function save(blob: Blob | null, suffix: string, name = `${fileName}-`) {
  if (!blob) return error('ทำไฟล์ไม่ได้ ลองใช้รูปที่เล็กกว่านี้');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name + suffix;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 120_000);     // Safari asks first, and people take their time
}

$('saveSvg').onclick = () => {
  rebuild(true);
  if (!made) return;
  // White ink goes under a print on clear acrylic; paper and cloth are white already.
  const white = kind === 'cd' || kind === 'plush' ? undefined : silhouette(art).toDataURL('image/png');
  const svg = cutSheet(made(), (kind === 'cd' ? cover : art).toDataURL('image/png'), white);
  save(new Blob([svg], { type: 'image/svg+xml' }), { standy: 'cut.svg', charm: 'cut.svg', cd: 'cover.svg', plush: 'pattern.svg' }[kind]);
};
$('savePng').onclick = () => kind === 'cd' ? cover.toBlob(b => save(b, 'cover.png')) : art.toBlob(b => save(b, 'art.png'));
$('saveShot').onclick = async () => save(await stage.shot(), { standy: 'standy.png', charm: 'keychain.png', cd: 'cd.png', plush: 'plush.png' }[kind]);

for (const r of document.querySelectorAll<HTMLInputElement>('input[type=range]')) {
  const show = () => { r.parentElement!.querySelector('output')!.textContent = [r.value, r.dataset.unit].filter(Boolean).join(' '); };
  show();
  r.addEventListener('input', () => { show(); slid = performance.now(); if (r.id !== 'tolerance') schedule(); });
  r.addEventListener('show', show);
}
$('tolerance').addEventListener('change', () => separate());
document.querySelectorAll('input[name=cut]').forEach(r => r.addEventListener('change', () => separate()));
document.querySelectorAll('input[name=finish]').forEach(r => r.addEventListener('change', () => stage.setFinish(radio('finish') as Finish)));
stage.setFabric(radio('fabric') as Fabric);   // a browser may bring back the last choice on its own
document.querySelectorAll('input[name=fabric]').forEach(r => r.addEventListener('change', () => stage.setFabric(radio('fabric') as Fabric)));
$('tune').onclick = () => {
  const open = !!$('panel').hidden;
  $('panel').hidden = !open;
  $('tuneText').textContent = open ? 'เสร็จแล้ว' : 'ปรับแต่ง';
  $('tune').setAttribute('aria-expanded', `${open}`);
  $('app').classList.toggle('tuning', open);
  fit();
};
document.querySelectorAll('input[name=metal]').forEach(r => r.addEventListener('change', useMetal));
document.querySelectorAll('input[name=hanger]').forEach(r => r.addEventListener('change', () => { useMetal(); rebuild(); stage.dropIn(); }));

// Each kind remembers its own size: a good standy is twice as tall as a good charm.
const SIZES = { standy: { min: 40, max: 250, value: 120 }, charm: { min: 30, max: 100, value: 60 }, cd: { min: 35, max: 80, value: 50 }, plush: { min: 100, max: 100, value: 100 } };   // dolls have no slider for it
function useKind(k: Kind) {
  const size = $<HTMLInputElement>('height');
  SIZES[kind].value = +size.value;
  kind = k;
  const { min, max, value } = SIZES[k];
  size.min = `${min}`; size.max = `${max}`; size.value = `${value}`;
  size.dispatchEvent(new Event('show'));
  $('app').dataset.kind = k;
  setEditing(editing);
  fit();
}
document.querySelectorAll('input[name=kind]').forEach(r => r.addEventListener('change', () => {
  useKind(radio('kind') as Kind);
  rebuild();
  stage.dropIn();
  // A picture that arrived as a cover has not been cut yet.
  if (kind !== 'cd' && (pending ?? done) !== radio('cut')) void separate(true);
}));
document.querySelectorAll('input[name=thickness],input[name=base]').forEach(r => r.addEventListener('change', schedule));
document.querySelectorAll('input[name=view]').forEach(r => r.addEventListener('change', () => {
  const sheet = radio('view') === 'sheet';
  $('sheet').hidden = !sheet; $('view').hidden = sheet;
  drawSheet();
}));

const SAMPLE = 'รูปตัวอย่าง';
/** The piece from the shelf that is being worked on, and the picture that came with it. */
let editing: { id: string; slot: number; kind: Kind } | null = null;
let from: { canvas: HTMLCanvasElement; picture: Picture } | null = null;
const same = () => editing?.kind === kind ? editing : null;
function setEditing(e: typeof editing) {
  editing = e;
  $('keepText').textContent = same() ? 'เก็บที่เดิม' : 'เก็บเข้าชั้น';
}
const settings = () => Object.fromEntries([...document.querySelectorAll<HTMLInputElement>('#panel input,#foot input')]
  .filter(i => i.name !== 'view' && i.type !== 'file' && (i.type !== 'radio' || i.checked)).map(i => [i.name || i.id, i.value]));
/** Sets every control the way it was when the piece was kept. */
function wear({ kept }: Full) {
  setRadio('kind', kept.build.kind);
  useKind(kept.build.kind);
  for (const [key, value] of Object.entries(kept.settings)) {
    const slider = document.querySelector<HTMLInputElement>(`input[type=range]#${CSS.escape(key)}`);
    const choice = document.querySelector<HTMLInputElement>(`input[type=radio][name="${CSS.escape(key)}"][value="${CSS.escape(value)}"]`);
    if (slider) { slider.value = value; slider.dispatchEvent(new Event('show')); }
    else if (choice && key !== 'paper') choice.checked = true;
  }
  if (kind !== 'cd') setRadio('cut', 'none');     // it came without its background
  stage.setFinish(radio('finish') as Finish);
  stage.setFabric(radio('fabric') as Fabric);
}
const shelf = shelfPage(stage, {
  async full(id, slot) {
    rebuild(true);
    if (!built) return null;
    // Everything is read at once: by the time the pictures are packed, the editor may hold something else.
    const cd = kind === 'cd', whole = cd ? source : art, known = from?.canvas === whole ? from.picture : null;
    const kept = { id, v: 1 as const, at: Date.now(), slot, name: sampled ? SAMPLE : fileName, build: built, ...dress, finish: radio('finish') as Finish, settings: settings() };
    const [small, picture] = await Promise.all([pictureOf(cd ? cover : art, SMALL_MAX), known ?? pictureOf(whole, ART_MAX)]);
    return { kept: { ...kept, small }, art: picture };
  },
  async resume(all) {
    await open(new Blob([all.art.data], { type: all.art.type }), all.kept.name, all.kept.name === SAMPLE, all);
  },
  gone(id) { if (editing?.id === id) setEditing(null); },
  save: (blob, name) => save(blob, name, ''),
  turned() { const p = shelf.open ? shelf.paper : paper; if (p) dressPage(p); fit(); },
  busy, error,
});
$('keep').onclick = () => void shelf.store(same);

function take(file: File | null | undefined) {
  if (!file) return;
  if (shelf.open) shelf.close();
  void open(file, file.name);
}
$<HTMLInputElement>('file').addEventListener('change', e => {
  const input = e.target as HTMLInputElement;
  take(input.files?.[0]);
  input.value = '';
});
addEventListener('paste', e => take([...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'))));
let depth = 0;
const veil = () => document.body.classList.toggle('dragging', depth > 0);
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { depth++; veil(); } });
addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); veil(); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); depth = 0; veil(); take(e.dataTransfer?.files[0]); });

void open(new Blob([demoSvg], { type: 'image/svg+xml' }), 'sample', true);
