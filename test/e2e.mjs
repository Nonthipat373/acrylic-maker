// Drives the built site in real Chrome. SHOTS=dir keeps screenshots, KIND=charm runs only the keychain,
// AI=auto|wasm|damaged runs only the
// automatic cut-out: on the GPU if there is one, on the CPU, or with a damaged GPU model that must fall back to the CPU.
import { spawn } from 'node:child_process';
import { cpSync, statSync, truncateSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { demoSvg } from '../src/demo.ts';

const PORT = process.env.PORT ?? '4179', dir = mkdtempSync(join(tmpdir(), 'standy-')), shots = process.env.SHOTS;
let site = 'dist';
if (process.env.AI === 'damaged') {
  site = join(dir, 'site');
  cpSync('dist', site, { recursive: true });
  truncateSync(join(site, 'models/anime-seg/onnx/model_fp16.onnx'), 5_000_000);
}
const server = spawn('node_modules/.bin/vite', ['preview', '--outDir', site, '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let said = '';
for (const s of [server.stdout, server.stderr]) s.on('data', d => { said += d; });
server.on('exit', (code, signal) => { said += `\nserver ended: ${code ?? signal}`; });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: process.env.AI === 'wasm' ? ['--enable-unsafe-swiftshader', '--disable-gpu'] : ['--enable-unsafe-swiftshader', '--enable-unsafe-webgpu'],
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push(String(e)));
  page.on('console', m => m.type() === 'error' && problems.push(m.text()));
  await page.setViewport({ width: 1360, height: 860 });
  const outside = new Set();
  page.on('request', r => { if (/^https?:/.test(r.url()) && !r.url().startsWith(`http://localhost:${PORT}/`)) outside.add(r.url()); });
  for (let i = 0; ; i++) { try { await page.goto(`http://localhost:${PORT}`); break; } catch (e) { if (i > 130 || said.includes('server ended')) throw new Error(`${e.message}\n${said}`); await sleep(150); } }
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  const ready = () => page.waitForFunction(() => document.querySelector('#notes li') && document.querySelector('#busy').hidden, { timeout: process.env.AI ? 90_000 : 15_000 });
  const shot = async n => { if (shots) { await sleep(900); await page.screenshot({ path: join(shots, n + '.png') }); } };
  const pick = (name, v) => page.$eval(`input[name="${name}"][value="${v}"]`, e => e.click());
  const slide = (id, v) => page.$eval('#' + id, (e, v) => { e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }, v);
  // Chrome shows the name before the bytes are all there, so wait until the size stops changing.
  const file = async n => {
    const path = join(dir, n);
    for (let i = 0, last = -1; i < 100; i++, await sleep(200)) {
      const size = existsSync(path) ? statSync(path).size : 0;
      if (size && size === last) return readFileSync(path);
      last = size;
    }
    throw new Error(`no ${n}: ${readdirSync(dir)}`);
  };
  const upload = async (name, w, h, draw, type) => {
    const url = await page.evaluate((w, h, draw, type) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      new Function('x', draw)(c.getContext('2d')); return c.toDataURL(type);
    }, w, h, draw, type);
    writeFileSync(join(dir, name), Buffer.from(url.split(',')[1], 'base64'));
    await (await page.$('#file')).uploadFile(join(dir, name));
    await page.waitForFunction(n => document.querySelector('#uploadText').dataset.name === n, {}, name);
    await sleep(400); await ready();
  };

  await ready();
  if (process.env.AI) {
    // The sample character on a busy backdrop: its own alpha is the right answer.
    const url = await page.evaluate(async svg => {
      const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(svg); await i.decode();
      const c = document.createElement('canvas'); c.width = 1300; c.height = 1400;
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, 1400); g.addColorStop(0, '#5db1e8'); g.addColorStop(.6, '#cfeaf5'); g.addColorStop(.61, '#6fae5c'); g.addColorStop(1, '#3f7d45');
      x.fillStyle = g; x.fillRect(0, 0, 1300, 1400);
      x.fillStyle = '#fff'; for (const [a, b, r] of [[180, 200, 80], [270, 180, 100], [1130, 420, 90], [1040, 440, 70]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); }
      x.fillStyle = '#8a5a3c'; x.fillRect(60, 560, 70, 420); x.fillStyle = '#2f6b3a'; x.beginPath(); x.arc(95, 520, 150, 0, 7); x.fill();
      x.drawImage(i, 130, 100, 1040, 1200);
      return c.toDataURL('image/jpeg', .92);
    }, demoSvg);
    writeFileSync(join(dir, 'busy.jpg'), Buffer.from(url.split(',')[1], 'base64'));
    await (await page.$('#file')).uploadFile(join(dir, 'busy.jpg'));
    const t = Date.now();
    await page.waitForFunction(() => document.documentElement.dataset.cutter && document.querySelector('#busy').hidden, { timeout: 90_000 });
    const took = Date.now() - t;
    assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'ai', 'a busy backdrop is cut automatically');
    const used = await page.evaluate(() => document.documentElement.dataset.cutter);
    if (process.env.AI !== 'auto') assert.equal(used, 'wasm');
    await page.click('#tune'); await page.$eval('#make', e => { e.open = true; });
    await page.click('#savePng');
    const art = (await file('busy-art.png')).toString('base64');
    const iou = await page.evaluate(async (svg, art) => {
      const read = async (src, ...at) => {
        const i = new Image(); i.src = src; await i.decode();
        const c = document.createElement('canvas'); c.width = 1300; c.height = 1400;
        const x = c.getContext('2d'); x.drawImage(i, ...at); return x.getImageData(0, 0, 1300, 1400).data;
      };
      const a = await read('data:image/svg+xml,' + encodeURIComponent(svg), 130, 100, 1040, 1200), b = await read('data:image/png;base64,' + art, 0, 0);
      let both = 0, any = 0;
      for (let p = 3; p < a.length; p += 4) { const m = a[p] > 100, n = b[p] > 100; both += m && n; any += m || n; }
      return both / any;
    }, demoSvg, art);
    console.log(`${process.env.AI}: cut on ${used}: IoU ${iou.toFixed(3)}, ${(took / 1000).toFixed(1)} s with loading`);
    await shot('5-auto-' + used);
    // The original float32 model scores 0.915 to 0.987 here: it is undecided about the gap under the umbrella.
    assert.deepEqual([...outside], [], 'everything comes from this site');
    assert.ok(iou > .88, `poor cut-out: ${iou}`);
    assert.deepEqual(problems, []);
  } else if (process.env.KIND === 'charm') {
    const calm = v => page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: v }]);
    // Only the scene between the title and the tray, inside the focus ring: Chrome may redraw a control's edge a shade differently.
    const look = async () => page.screenshot({ clip: { x: 300, y: 8, width: 760, height: Math.floor((await rect('#hangers')).top) - 16 }, encoding: 'base64' });
    const rect = s => page.$eval(s, e => { const { left, top, right, bottom, width } = e.getBoundingClientRect(); return { left, top, right, bottom, width }; });
    assert.equal((await rect('#hangers')).width, 0, 'no hangers for a standy');
    await calm('reduce');
    await pick('kind', 'charm');
    assert.equal(await page.$eval('#height', e => e.value), '60');
    const seen = new Map();
    for (const h of ['ring', 'ball', 'lobster', 'heart', 'star', 'strap']) {
      await pick('hanger', h); await sleep(500);
      const now = await look();
      for (const [other, was] of seen) assert.ok(was !== now, `${h} looks like ${other}`);
      seen.set(h, now);
      await shot('6-' + h);
    }
    for (const m of ['gold', 'rose', 'black', 'art', 'silver']) {
      const was = await look();
      await pick('metal', m); await sleep(300);
      assert.ok(await look() !== was, `${m} changes nothing`);
    }

    // The strap is mostly cord, so its colour has to follow the swatch, not just the small metal cap.
    const share = (a, b) => page.evaluate(async (...urls) => {
      const [p, q] = await Promise.all(urls.map(async u => {
        const i = new Image(); i.src = 'data:image/png;base64,' + u; await i.decode();
        const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
        const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height).data;
      }));
      let n = 0;
      for (let k = 0; k < p.length; k += 4) n += Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 90;
      return n;
    }, a, b);
    const light = await look();
    await pick('metal', 'black'); await sleep(300);
    const recoloured = await share(light, await look());
    console.log('strap pixels recoloured', recoloured);
    assert.ok(recoloured > 1500, 'the cord keeps its old colour');
    await pick('metal', 'silver'); await sleep(300);

    // A poke swings it, a second one mid-swing is fine, and it comes to rest where it started.
    const rest = await look();
    await calm('no-preference');
    await page.focus('#view');
    await page.keyboard.press('Enter'); await sleep(200);
    assert.ok(await look() !== rest, 'a poke swings the charm');
    await page.keyboard.press('Enter');
    for (let i = 0; await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r(0)))), await look() !== rest; i++) { assert.ok(i < 60, 'never comes to rest'); await sleep(200); }

    await calm('reduce');
    await page.setViewport({ width: 1200, height: 800 });
    await page.click('#tune'); await sleep(300);
    assert.ok((await rect('#panel')).bottom <= (await rect('#hangers')).top, 'the tray covers the panel');
    await shot('7-charm-panel');
    await page.$eval('#make', e => { e.open = true; });
    await upload('wide.png', 1000, 500, `x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(500,250,480,230,0,0,7);x.fill()`, 'image/png');
    await slide('height', 80); await sleep(300);
    await page.click('#saveSvg');
    const cutFile = (await file('wide-cut.svg')).toString();
    const paths = await page.evaluate(svg => {
      const box = document.createElement('div'); box.innerHTML = svg; document.body.append(box);
      const sizes = [...box.querySelectorAll('#CutContour path')].map(p => { const b = p.getBBox(); return [b.width, b.height]; });
      box.remove();
      return sizes;
    }, cutFile);
    console.log('cut paths, mm', JSON.stringify(paths));
    assert.equal(paths.length, 2, 'an outline and a hole');
    assert.ok(Math.abs(paths[0][0] - 80) < 1, 'the long side is 80 mm');
    assert.ok(paths[1].every(d => Math.abs(d - 3.5) < .1), 'the hole is 3.5 mm');
    await page.click('#saveShot');
    const picture = await file('wide-keychain.png');
    assert.equal(picture.readUInt32BE(20), 1350);
    if (shots) writeFileSync(join(shots, 'saved-charm.png'), picture);
    await pick('view', 'sheet');
    await shot('8-charm-sheet');
    await pick('view', '3d');
    await page.click('#tune');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 }); await sleep(400);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    const tray = await rect('#hangers'), title = await rect('#title');
    assert.ok(tray.left >= 0 && tray.right <= 390, 'the tray fits');
    assert.ok(tray.top - title.bottom > 280, `only ${tray.top - title.bottom} px left for the charm`);
    await shot('9-charm-mobile');
    await pick('kind', 'standy');
    assert.equal(await page.$eval('#height', e => e.value), '120', 'the standy keeps its own size');
    assert.deepEqual([...outside], [], 'everything comes from this site');
    assert.deepEqual(problems, []);
    console.log('keychain ok');
  } else {
  await shot('1-demo');
  const still = await page.screenshot({ encoding: 'base64' });
  await page.mouse.click(680, 380);
  await sleep(120);
  assert.ok(await page.screenshot({ encoding: 'base64' }) !== still, 'a poke moves the standy');
  await pick('finish', 'holo'); await shot('1b-holo');
  await pick('finish', 'glitter'); await pick('paper', '4'); await shot('1c-glitter-night');
  await pick('finish', 'clear');
  await page.click('#tune');
  await page.$eval('#make', e => { e.open = true; });

  await upload('white.jpg', 900, 1200, `x.fillStyle='#fff';x.fillRect(0,0,900,1200);x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(450,600,250,420,0,0,7);x.fill();x.fillStyle='#fff';x.fillRect(400,500,100,100)`, 'image/jpeg');
  assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'colour');
  await slide('height', 150);
  await pick('base', 'rounded'); await pick('thickness', '5');
  await sleep(300);
  await shot('2-upload');
  await pick('view', 'sheet');
  await shot('3-sheet');

  await page.click('#saveSvg');
  const svg = (await file('white-cut.svg')).toString();
  const cut = svg.split('id="CutContour"')[1].match(/d="([^"]+)"/)[1];
  const ys = [...cut.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map(m => +m[2]);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 155) < 1, 'cut path is 150 mm plus a 5 mm tab');
  assert.equal(svg.match(/data:image\/png/g).length, 2);
  await page.click('#savePng');
  assert.equal((await file('white-art.png')).readUInt32BE(16), 900);
  await pick('view', '3d');
  await page.click('#saveShot');
  const saving = Date.now();
  await file('white-standy.png');
  console.log('picture saved in', Date.now() - saving, 'ms');
  assert.ok((await file('white-standy.png')).readUInt32BE(20) === 1350);
  if (shots) writeFileSync(join(shots, 'saved.png'), readFileSync(join(dir, 'white-standy.png')));

  writeFileSync(join(dir, 'bad.png'), 'not an image');
  await (await page.$('#file')).uploadFile(join(dir, 'bad.png'));
  await page.waitForFunction(() => !document.querySelector('#error').hidden);
  assert.equal(await page.$eval('#uploadText', e => e.dataset.name), 'white.jpg');

  // Artwork touching the image border must not smear into the clear margin or the tab.
  await upload('full.png', 600, 600, `x.fillStyle='#f00';x.fillRect(0,0,600,600)`, 'image/png');
  assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'none', 'a one-colour image is kept, not erased');
  await slide('height', 100); await slide('margin', 8);
  await sleep(1200);
  const box = await (await page.$('#view')).boundingBox();
  const png = await page.screenshot({ clip: box, encoding: 'base64' });
  const area = await page.evaluate(async b64 => {
    const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const x = c.getContext('2d'); x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let p = 0; p < d.length; p += 4) if (d[p] > 200 && d[p + 1] < 90 && d[p + 2] < 90) n++;
    return n / c.width / c.height;
  }, png);
  // Correct is about 0.14; print smeared to the cut line measures about 0.20.
  console.log('red share', area.toFixed(4));
  assert.ok(area > .05 && area < .17, `print smeared: ${area}`);

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await shot('4-mobile-panel');
  await page.click('#tune');
  await shot('4-mobile');
  assert.deepEqual(problems, []);
  console.log('e2e ok');
  }
} finally {
  await browser.close();
  try { process.kill(-server.pid); } catch {}
}
