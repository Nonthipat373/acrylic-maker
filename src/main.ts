import '@fontsource/kodchasan/600.css';
import '@fontsource/kodchasan/700.css';
import '@fontsource/anuphan/400.css';
import '@fontsource/anuphan/500.css';
import '@fontsource/anuphan/600.css';
import './style.css';
import { demoSvg } from './demo';
import { buildBase, hangAngle, tipAngle, type BaseShape, type Mask } from './geometry';
import { METALS, type Hanger } from './hanger';
import { caseSize } from './cdcase';
import { canvas, contentBox, COVER, coverOf, cutAi, cutColour, load, maskOf, secondChoice, silhouette, suggest, type Box, type CutMode } from './image';
import { cutting } from './device';
import type { Fabric } from './fabric';
import type { Finish } from './finish';
import { mainColour, papers, type Paper } from './palette';
import { FEW, puff } from './plush';
import { exactShape, shapeOf } from './shapes';
import { Stage } from './stage';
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
let wide = 0;                               // the whole picture as printed, in mm
let main = '#f0c25a';
type Kind = 'standy' | 'charm' | 'cd' | 'plush';
let kind: Kind = 'standy';
let box: Box;                          // part of the picture that goes on a CD cover
let cover: HTMLCanvasElement;
let fileName = 'standy';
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

async function open(blob: Blob, name: string, sample = false) {
  const id = ++job;
  error(null);
  let next: HTMLCanvasElement;
  try { next = await load(blob); }
  catch {
    if (id === job) error('เปิดไฟล์นี้ไม่ได้ ลองใช้ไฟล์ PNG, JPG หรือ WebP');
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
  fileName = name.replace(/\.[^.]+$/, '') || 'standy';
  const first = suggest(source), skip = first === 'ai' && cutting.wasClosed;
  setRadio('cut', skip ? secondChoice(source) : first);
  await separate(true);
  if (skip && source === next) error('รอบก่อนหน้าเว็บปิดไประหว่างตัดพื้นหลัง น่าจะเพราะหน่วยความจำเต็ม รอบนี้จึงยังไม่ตัดให้ อยากลองอีกครั้ง กด "ปรับแต่ง" แล้วเลือก "ตัดอัตโนมัติ"');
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
      if (id === job) busy(p < 100 ? `กำลังโหลดตัวช่วยตัดพื้นหลัง ${Math.round(p)}%` : 'กำลังตัดพื้นหลัง รอสักครู่');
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
        ? `โหลดตัวตัดพื้นหลังไม่ได้ เช็กอินเทอร์เน็ตแล้วรีเฟรชหน้านี้ หรือใช้ "ลบสีพื้น" (${why})`
        : `ตัดอัตโนมัติไม่สำเร็จ เลือก "ตัดอัตโนมัติ" อีกครั้ง หรือใช้ "ลบสีพื้น" (${why})`);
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
function useMetal() {
  const metal = METALS[radio('metal')], strap = radio('hanger') === 'strap';
  // On a strap the swatch dyes the cord; its cap stays metal even in the picture's colour.
  stage.setMetal(metal ?? (strap ? METALS.silver : { name: '', color: main, metalness: .15, roughness: .28 }), metal?.color ?? main);
}
function usePaper(p: Paper) {
  const css = document.documentElement.style;
  css.setProperty('--paper', p.paper);
  css.setProperty('--ink', p.ink);
  css.setProperty('--on', p.dark ? '#fff' : p.ink);
  stage.setPaper(p);
}

/** Keeps the standy centred in the part of the window no control covers. */
function fit() {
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
  if (!notes || !made) {
    made = null;
    $('notes').replaceChildren();
    $('sheet').replaceChildren();
    error('ไม่เหลือส่วนของรูปให้ตัด ลดค่า "ลบสีใกล้เคียง" หรือเลือก "ไม่ตัด"');
    return;
  }
  if ($('error').textContent?.startsWith('ไม่เหลือ')) error(null);
  drawSheet();
  const dpi = (kind === 'cd' ? cropped : art.width) / wide * 25.4;
  if (dpi < 150) notes.push([`รูปละเอียดแค่ ${dpi.toFixed(0)} dpi พิมพ์แล้วอาจแตก ใช้รูปใหญ่ขึ้นหรือลดขนาด`, true]);
  $('notes').replaceChildren(...notes.map(([text, warn]) => {
    const li = document.createElement('li');
    li.textContent = text; li.classList.toggle('warn', warn);
    return li;
  }));
}

type Notes = [text: string, warn: boolean][];
const BRIDGED: Notes[0] = ['รูปมีหลายชิ้นแยกกัน จึงเชื่อมด้วยอะคริลิกใสให้เป็นแผ่นเดียว', false];
function makeStandy(exact: boolean): Notes | null {
  const t = +radio('thickness');
  const s = (exact ? exactShape : shapeOf)('standy', mask, { height: num('height'), margin: num('margin'), thickness: t, tabWidth: num('tabWidth'), tabShift: num('tabShift') / 100 }, rebuild);
  if (!s) return null;
  const b = buildBase(radio('base') as BaseShape, num('baseSize'), s.tabWidth, t);
  made = () => standySheet(s, b, t); wide = s.art.w;
  stage.buildStandy(s, b, t);
  const list: Notes = [[`ตัวสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. ช่องเสียบ ${b.slotW.toFixed(2)} × ${b.slotD.toFixed(2)} มม.`, false]];
  if (tipAngle(s, b, t) < 10) list.push(['ล้มง่าย เพิ่มความกว้างฐานหรือลดความสูง', true]);
  if (b.w > num('baseSize') + .01) list.push([`ขยายฐานเป็น ${b.w.toFixed(0)} มม. ให้พอดีกับเดือย`, false]);
  if (s.bridged) list.push(BRIDGED);
  return list;
}
function makeCharm(exact: boolean): Notes | null {
  const c = (exact ? exactShape : shapeOf)('charm', mask, { size: num('height'), margin: num('margin'), holeShift: num('holeShift') / 100 }, rebuild);
  if (!c) return null;
  made = () => charmSheet(c); wide = c.art.w;
  stage.buildCharm(c, +radio('thickness'), radio('hanger') as Hanger);
  const lean = Math.abs(hangAngle(c));
  const list: Notes = [[`สูง ${c.height.toFixed(0)} มม. กว้าง ${c.width.toFixed(0)} มม. รวมหู รูห้อย ${(c.hole * 2).toFixed(1)} มม.`, false]];
  if (lean > 6) list.push([`ห้อยแล้วเอียงราว ${lean.toFixed(0)} องศา เลื่อนรูกลับมาที่ 0% ถ้าอยากให้ตรง`, true]);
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
  stage.buildPlush(s, body);
  const list: Notes = [
    [`ตุ๊กตาสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. หนาราว ${(body.depth * 2).toFixed(0)} มม.`, false],
    [`แพตเทิร์นใหญ่กว่าตัวจริง ${((body.stretch - 1) * 100).toFixed(0)}% เผื่อผ้าโค้งตามใย และเผื่อตะเข็บ ${SEAM} มม. ผ้าแต่ละชนิดยืดไม่เท่ากัน ลองเย็บด้วยผ้าเหลือก่อน`, false],
    ['เย็บตามเส้นประโดยหันด้านลายเข้าหากัน เว้นช่องด้านล่างราว 4 ซม. ไว้กลับผ้าและยัดใย', false],
  ];
  if (s.bridged) list.push(['รูปมีหลายชิ้นแยกกัน จึงเชื่อมด้วยผ้าขาวให้เป็นตัวเดียว', false]);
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
  stage.buildCd(width, radio('hanger') as Hanger);
  return [
    [`กล่องกว้าง ${width} มม. สูง ${size.height.toFixed(0)} มม. ปก ${size.cover.toFixed(1)} × ${size.cover.toFixed(1)} มม.`, false],
    ['กล่องเปล่าแต่ละร้านไม่เท่ากัน วัดของจริงแล้วปรับความกว้างกล่องให้ตรงก่อนพิมพ์', false],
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

function save(blob: Blob | null, suffix: string) {
  if (!blob) return error('สร้างไฟล์ไม่สำเร็จ ลองใช้รูปที่เล็กลง');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${fileName}-${suffix}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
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
  $('tune').textContent = open ? 'เสร็จแล้ว' : 'ปรับแต่ง';
  $('tune').setAttribute('aria-expanded', `${open}`);
  $('app').classList.toggle('tuning', open);
  fit();
};
document.querySelectorAll('input[name=metal]').forEach(r => r.addEventListener('change', useMetal));
document.querySelectorAll('input[name=hanger]').forEach(r => r.addEventListener('change', () => { useMetal(); rebuild(); stage.dropIn(); }));

// Each kind remembers its own size: a good standy is twice as tall as a good charm.
const SIZES = { standy: { min: 40, max: 250, value: 120 }, charm: { min: 30, max: 100, value: 60 }, cd: { min: 35, max: 80, value: 50 }, plush: { min: 100, max: 100, value: 100 } };   // dolls have no slider for it
document.querySelectorAll('input[name=kind]').forEach(r => r.addEventListener('change', () => {
  const was = kind, size = $<HTMLInputElement>('height');
  kind = radio('kind') as Kind;
  SIZES[was].value = +size.value;
  const { min, max, value } = SIZES[kind];
  size.min = `${min}`; size.max = `${max}`; size.value = `${value}`;
  size.dispatchEvent(new Event('show'));
  $('app').dataset.kind = kind;
  fit();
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

function take(file: File | null | undefined) {
  if (!file) return;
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
