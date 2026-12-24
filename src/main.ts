import '@fontsource/kodchasan/600.css';
import '@fontsource/kodchasan/700.css';
import '@fontsource/anuphan/400.css';
import '@fontsource/anuphan/500.css';
import '@fontsource/anuphan/600.css';
import './style.css';
import { demoSvg } from './demo';
import { buildBase, buildCharm, buildStandy, hangAngle, tipAngle, type BaseShape, type Mask } from './geometry';
import { METALS, type Hanger } from './hanger';
import { canvas, cutAi, cutColour, load, maskOf, silhouette, suggest, type CutMode } from './image';
import type { Finish } from './finish';
import { mainColour, papers, type Paper } from './palette';
import { Stage } from './stage';
import { charmSheet, cutSheet, standySheet, type Sheet } from './svg';

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const num = (id: string) => +$<HTMLInputElement>(id).value;
const radio = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value;
const setRadio = (name: string, v: string) => { document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${v}"]`)!.checked = true; };

const stage = new Stage($<HTMLCanvasElement>('view'));
let source: HTMLCanvasElement;
let art: HTMLCanvasElement;
let artUrl = '';
let mask: Mask;
let sheets: Paper[] = [];
let made: Sheet | null = null;
let main = '#f0c25a';
const charm = () => radio('kind') === 'charm';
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
  source = next; aiResult = null;
  if (!sample) {
    $('uploadText').textContent = 'เปลี่ยนรูป';
    $('uploadText').dataset.name = name;
  }
  fileName = name.replace(/\.[^.]+$/, '') || 'standy';
  setRadio('cut', suggest(source));
  await separate(true);
}

async function separate(fresh = false) {
  const id = ++job;
  const mode = radio('cut') as CutMode;
  $('tolRow').hidden = mode !== 'colour';
  $('aiHint').hidden = mode !== 'ai';
  error(null);
  let next = source;
  try {
    if (mode === 'colour') {
      busy('กำลังลบสีพื้น');
      await paint();
      if (id !== job) return;
      next = cutColour(source, num('tolerance'));
    } else if (mode === 'ai') {
      busy('กำลังเตรียมตัดพื้นหลัง');
      next = aiResult ?? await cutAi(source, p => {
        if (id === job) busy(p < 100 ? `กำลังโหลดตัวช่วยตัดพื้นหลัง ${Math.round(p)}%` : 'กำลังตัดพื้นหลัง รอสักครู่');
      });
      if (id !== job) return;
      aiResult = next;
    }
  } catch (e) {
    if (id !== job) return;
    console.error(e);
    error('ตัดอัตโนมัติไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วเลือก "ตัดอัตโนมัติ" อีกครั้ง หรือใช้ "ลบสีพื้น"');
    setRadio('cut', 'none');
    $('aiHint').hidden = true;
  }
  busy(null);
  let nextMask = maskOf(next);
  if (fresh && mode !== 'none' && !nextMask.data.includes(1)) {
    // The automatic choice erased everything, so keep the picture as it came.
    setRadio('cut', 'none');
    $('tolRow').hidden = $('aiHint').hidden = true;
    next = source;
    nextMask = maskOf(next);
  }
  art = next;
  mask = nextMask;
  stage.setArt(art);
  mixPapers(fresh);
  const blob = await new Promise<Blob | null>(r => art.toBlob(r));
  if (id !== job) return;
  URL.revokeObjectURL(artUrl);
  artUrl = blob ? URL.createObjectURL(blob) : '';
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
  stage.setInsets({
    top: narrow ? head.bottom : 0, left: 0,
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

function rebuild() {
  if (!mask) return;
  const notes = charm() ? makeCharm() : makeStandy();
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
  const { piece } = made, dpi = art.width / piece.art.w * 25.4;
  if (dpi < 150) notes.push([`รูปละเอียดแค่ ${dpi.toFixed(0)} dpi พิมพ์แล้วอาจแตก ใช้รูปใหญ่ขึ้นหรือลดขนาด`, true]);
  if (piece.bridged) notes.push(['รูปมีหลายชิ้นแยกกัน จึงเชื่อมด้วยอะคริลิกใสให้เป็นแผ่นเดียว', false]);
  $('notes').replaceChildren(...notes.map(([text, warn]) => {
    const li = document.createElement('li');
    li.textContent = text; li.classList.toggle('warn', warn);
    return li;
  }));
}

type Notes = [text: string, warn: boolean][];
function makeStandy(): Notes | null {
  const t = +radio('thickness');
  const s = buildStandy(mask, { height: num('height'), margin: num('margin'), thickness: t, tabWidth: num('tabWidth'), tabShift: num('tabShift') / 100 });
  if (!s) return null;
  const b = buildBase(radio('base') as BaseShape, num('baseSize'), s.tabWidth, t);
  made = standySheet(s, b, t);
  stage.buildStandy(s, b, t);
  const list: Notes = [[`ตัวสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. ช่องเสียบ ${b.slotW.toFixed(2)} × ${b.slotD.toFixed(2)} มม.`, false]];
  if (tipAngle(s, b, t) < 10) list.push(['ล้มง่าย เพิ่มความกว้างฐานหรือลดความสูง', true]);
  if (b.w > num('baseSize') + .01) list.push([`ขยายฐานเป็น ${b.w.toFixed(0)} มม. ให้พอดีกับเดือย`, false]);
  return list;
}
function makeCharm(): Notes | null {
  const c = buildCharm(mask, { size: num('height'), margin: num('margin'), holeShift: num('holeShift') / 100 });
  if (!c) return null;
  made = charmSheet(c);
  stage.buildCharm(c, +radio('thickness'), radio('hanger') as Hanger);
  const lean = Math.abs(hangAngle(c));
  const list: Notes = [[`สูง ${c.height.toFixed(0)} มม. กว้าง ${c.width.toFixed(0)} มม. รวมหู รูห้อย ${(c.hole * 2).toFixed(1)} มม.`, false]];
  if (lean > 6) list.push([`ห้อยแล้วเอียงราว ${lean.toFixed(0)} องศา เลื่อนรูกลับมาที่ 0% ถ้าอยากให้ตรง`, true]);
  return list;
}

function drawSheet() {
  if (!made || $('sheet').hidden) return;
  $('sheet').innerHTML = cutSheet(made, artUrl, artUrl);
  const svg = $('sheet').querySelector('svg')!;
  // Artwork shows above the translucent sheet on screen; the exported file is untouched.
  svg.prepend(svg.querySelector('#CutContour')!);
  for (const { x, text } of made.labels) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    el.setAttribute('x', `${x}`); el.setAttribute('y', `${made.h}`);
    el.setAttribute('text-anchor', 'middle'); el.setAttribute('class', 'dim');
    el.style.fontSize = `${Math.max(made.w, made.h) / 38}px`;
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
  if (!made) return;
  const svg = cutSheet(made, art.toDataURL('image/png'), silhouette(art).toDataURL('image/png'));
  save(new Blob([svg], { type: 'image/svg+xml' }), 'cut.svg');
};
$('savePng').onclick = () => art.toBlob(b => save(b, 'art.png'));
$('saveShot').onclick = async () => save(await stage.shot(), charm() ? 'keychain.png' : 'standy.png');

for (const r of document.querySelectorAll<HTMLInputElement>('input[type=range]')) {
  const show = () => { r.parentElement!.querySelector('output')!.textContent = [r.value, r.dataset.unit].filter(Boolean).join(' '); };
  show();
  r.addEventListener('input', () => { show(); if (r.id !== 'tolerance') schedule(); });
  r.addEventListener('show', show);
}
$('tolerance').addEventListener('change', () => separate());
document.querySelectorAll('input[name=cut]').forEach(r => r.addEventListener('change', () => separate()));
document.querySelectorAll('input[name=finish]').forEach(r => r.addEventListener('change', () => stage.setFinish(radio('finish') as Finish)));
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
const SIZES = { standy: { min: 40, max: 250, value: 120 }, charm: { min: 30, max: 100, value: 60 } };
document.querySelectorAll('input[name=kind]').forEach(r => r.addEventListener('change', () => {
  const now = charm() ? 'charm' : 'standy', size = $<HTMLInputElement>('height');
  SIZES[now === 'charm' ? 'standy' : 'charm'].value = +size.value;
  const { min, max, value } = SIZES[now];
  size.min = `${min}`; size.max = `${max}`; size.value = `${value}`;
  size.dispatchEvent(new Event('show'));
  $('app').dataset.kind = now;
  fit();
  rebuild();
  stage.dropIn();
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
