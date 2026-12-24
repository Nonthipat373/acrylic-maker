import '@fontsource/kodchasan/600.css';
import '@fontsource/kodchasan/700.css';
import '@fontsource/anuphan/400.css';
import '@fontsource/anuphan/500.css';
import '@fontsource/anuphan/600.css';
import './style.css';
import { demoSvg } from './demo';
import { buildBase, buildStandy, tipAngle, type Base, type BaseShape, type Mask, type Standy } from './geometry';
import { canvas, cutAi, cutColour, load, maskOf, silhouette, suggest, type CutMode } from './image';
import type { Finish } from './finish';
import { papers, type Paper } from './palette';
import { Stage } from './stage';
import { cutSheet, layout } from './svg';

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
let made: { s: Standy; b: Base; t: number } | null = null;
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
  sheets = papers(x.getImageData(0, 0, c.width, c.height).data);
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
  const foot = $('foot').getBoundingClientRect(), head = $('title').getBoundingClientRect();
  const dock = $('dock').getBoundingClientRect();
  document.documentElement.style.setProperty('--dock', `${H - dock.top + 16}px`);
  const panel = $('panel').hidden ? null : $('panel').getBoundingClientRect();
  stage.setInsets({
    top: narrow ? head.bottom : 0, left: 0,
    right: panel && !narrow ? innerWidth - panel.left : 0,
    bottom: H - (panel && narrow ? panel.top : Math.min(dock.top, foot.bottom)),
  });
}
new ResizeObserver(fit).observe($('dock'));
new ResizeObserver(fit).observe($('panel'));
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
  const t = +radio('thickness');
  const s = buildStandy(mask, {
    height: num('height'), margin: num('margin'), thickness: t,
    tabWidth: num('tabWidth'), tabShift: num('tabShift') / 100,
  });
  for (const id of ['saveSvg', 'savePng', 'saveShot']) $<HTMLButtonElement>(id).disabled = !s;
  if (!s) {
    made = null;
    $('notes').replaceChildren();
    $('sheet').replaceChildren();
    error('ไม่เหลือส่วนของรูปให้ตัด ลดค่า "ลบสีใกล้เคียง" หรือเลือก "ไม่ตัด"');
    return;
  }
  if ($('error').textContent?.startsWith('ไม่เหลือ')) error(null);
  const b = buildBase(radio('base') as BaseShape, num('baseSize'), s.tabWidth, t);
  made = { s, b, t };
  stage.build(s, b, t);
  drawSheet();
  notes();
}

function drawSheet() {
  if (!made || $('sheet').hidden) return;
  const { s, b, t } = made;
  $('sheet').innerHTML = cutSheet(s, b, t, artUrl, artUrl);
  const L = layout(s, b, t), svg = $('sheet').querySelector('svg')!;
  // Artwork shows above the translucent sheet on screen; the exported file is untouched.
  svg.prepend(svg.querySelector('#CutContour')!);
  const label = (x: number, y: number, text: string) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    el.setAttribute('x', `${x}`); el.setAttribute('y', `${y}`);
    el.setAttribute('text-anchor', 'middle'); el.setAttribute('class', 'dim');
    el.style.fontSize = `${Math.max(L.w, L.h) / 38}px`;
    el.textContent = text;
    svg.append(el);
  };
  label(8 + s.width / 2, L.h, `${s.width.toFixed(1)} × ${(s.height + t).toFixed(1)} มม.`);
  label(L.bx, L.h, b.shape === 'circle' ? `ฐาน ${b.w.toFixed(1)} มม.` : `ฐาน ${b.w.toFixed(1)} × ${b.d.toFixed(1)} มม.`);
}

function notes() {
  const { s, b, t } = made!;
  const list: [string, boolean][] = [];
  list.push([`ตัวสูง ${s.height.toFixed(0)} มม. กว้าง ${s.width.toFixed(0)} มม. ช่องเสียบ ${b.slotW.toFixed(2)} × ${b.slotD.toFixed(2)} มม.`, false]);
  const angle = tipAngle(s, b, t);
  if (angle < 10) list.push(['ล้มง่าย เพิ่มความกว้างฐานหรือลดความสูง', true]);
  const dpi = art.width / s.art.w * 25.4;
  if (dpi < 150) list.push([`รูปละเอียดแค่ ${dpi.toFixed(0)} dpi พิมพ์แล้วอาจแตก ใช้รูปใหญ่ขึ้นหรือลดความสูง`, true]);
  if (s.bridged) list.push(['รูปมีหลายชิ้นแยกกัน จึงเชื่อมด้วยอะคริลิกใสให้เป็นแผ่นเดียว', false]);
  if (b.w > num('baseSize') + .01) list.push([`ขยายฐานเป็น ${b.w.toFixed(0)} มม. ให้พอดีกับเดือย`, false]);
  $('notes').replaceChildren(...list.map(([text, warn]) => {
    const li = document.createElement('li');
    li.textContent = text; li.classList.toggle('warn', warn);
    return li;
  }));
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
  const { s, b, t } = made;
  const svg = cutSheet(s, b, t, art.toDataURL('image/png'), silhouette(art).toDataURL('image/png'));
  save(new Blob([svg], { type: 'image/svg+xml' }), 'cut.svg');
};
$('savePng').onclick = () => art.toBlob(b => save(b, 'art.png'));
$('saveShot').onclick = async () => save(await stage.shot(), 'standy.png');

for (const r of document.querySelectorAll<HTMLInputElement>('input[type=range]')) {
  const show = () => { r.parentElement!.querySelector('output')!.textContent = [r.value, r.dataset.unit].filter(Boolean).join(' '); };
  show();
  r.addEventListener('input', () => { show(); if (r.id !== 'tolerance') schedule(); });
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
