// Drives the built site in real Chrome. SHOTS=dir keeps screenshots, KIND=charm|cd|plush|shelf runs only the keychain, the CD case, the doll or the shelf,
// AI=auto|wasm|phone|damaged|missing runs only the automatic cut-out: on the GPU if there is one, on the CPU,
// the way a phone does it, with a damaged GPU model that must fall back to the CPU, or with no model at all.
import { spawn } from 'node:child_process';
import { cpSync, rmSync, statSync, truncateSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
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
if (process.env.AI === 'missing') {
  site = join(dir, 'site');
  cpSync('dist', site, { recursive: true, filter: f => !f.includes('models') });
}
if (process.env.AI === 'phone') {
  // iPhones refuse to set aside a big block of shared memory, however little of it is used. The simulator allows it.
  site = join(dir, 'site');
  cpSync('dist', site, { recursive: true });
  const file = join(site, 'assets', readdirSync(join(site, 'assets')).find(f => /^ai\.cpu\.worker.*\.js$/.test(f)));
  writeFileSync(file, `{const M=WebAssembly.Memory;WebAssembly.Memory=function(d){if(d.shared)throw new RangeError('Out of memory');return new M(d)};WebAssembly.Memory.prototype=M.prototype}\n` + readFileSync(file, 'utf8'));
}
const server = spawn('node_modules/.bin/vite', ['preview', '--outDir', site, '--port', PORT, '--strictPort', '--bypass-lock'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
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
  if (process.env.AI === 'phone') await page.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  }); else await page.setViewport({ width: 1360, height: 860 });
  const outside = new Set();
  page.on('request', r => { if (/^https?:/.test(r.url()) && !r.url().startsWith(`http://localhost:${PORT}/`)) outside.add(r.url()); });
  for (let i = 0; ; i++) { try { await page.goto(`http://localhost:${PORT}`); break; } catch (e) { if (i > 130 || said.includes('server ended')) throw new Error(`${e.message}\n${said}`); await sleep(150); } }
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  const ready = () => page.waitForFunction(() => document.querySelector('#notes li') && document.querySelector('#busy').hidden, { timeout: 60_000 });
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

  const calm = v => page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: v }]);
  // Only the scene between the title and the tray, inside the focus ring: Chrome may redraw a control's edge a shade differently.
  const look = async (tray = '#hangers') => page.screenshot({ clip: { x: 384, y: 8, width: 676, height: Math.floor((await rect(tray)).top) - 16 }, encoding: 'base64' });
  const rect = s => page.$eval(s, e => { const { left, top, right, bottom, width } = e.getBoundingClientRect(); return { left, top, right, bottom, width }; });

  await ready();
  if (process.env.AI === 'missing') {
    await upload('plain.jpg', 600, 800, `x.fillStyle='#fff';x.fillRect(0,0,600,800);x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(300,400,200,300,0,0,7);x.fill()`, 'image/jpeg');
    assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'colour', 'a plain backdrop is removed by colour instead');
    assert.match(await page.$eval('#error', e => e.hidden ? '' : e.textContent), /โหลด.*Download/, 'and the page says what happened');
    assert.match(await page.$eval('#notes li', e => e.textContent), /กว้าง 8\d มม/);
    await upload('scene.jpg', 600, 800, `const g=x.createLinearGradient(0,0,600,800);g.addColorStop(0,'#f00');g.addColorStop(1,'#00f');x.fillStyle=g;x.fillRect(0,0,600,800)`, 'image/jpeg');
    assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'none', 'anything else is kept whole');
    console.log('missing: ok');
  } else if (process.env.AI) {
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
    await page.waitForFunction(() => (document.documentElement.dataset.cutter || !document.querySelector('#error').hidden) && document.querySelector('#busy').hidden, { timeout: 90_000 });
    const took = Date.now() - t;
    assert.equal(await page.$eval('#error', e => e.hidden ? '' : e.textContent), '', 'cut without a complaint');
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
    if (used === 'wasm') {
      assert.deepEqual(page.workers().map(w => w.url()).filter(u => /ai\./.test(u)), [], 'the CPU worker gives its memory back');
      assert.equal(await page.evaluate(async () => (await (await caches.open('acrylic-maker')).keys()).length), 1, 'the model is kept for the next picture');
    }
    if (process.env.AI === 'phone') {
      await page.click('input[name=cut][value=none]'); await ready();
      await upload('big.png', 2400, 3200, `x.fillStyle='#f00';x.fillRect(600,600,1200,2000)`, 'image/png');
      await page.click('#savePng');
      const big = await file('big-art.png');
      assert.deepEqual([big.readUInt32BE(16), big.readUInt32BE(20)], [1500, 2000], 'pictures are kept smaller on a phone');

      // A page the phone closed in the middle of a cut comes back without its picture. It must not walk into the same wall.
      await page.evaluateOnNewDocument(() => sessionStorage.setItem('cutting', '1'));
      await page.reload(); await ready();
      await (await page.$('#file')).uploadFile(join(dir, 'busy.jpg'));
      await page.waitForFunction(() => !document.querySelector('#error').hidden && document.querySelector('#busy').hidden, { timeout: 30_000 });
      assert.notEqual(await page.$eval('input[name=cut]:checked', e => e.value), 'ai', 'not cut again on its own');
      assert.match(await page.$eval('#error', e => e.textContent), /หน่วยความจำ/);
      await shot('6-phone-closed');
      await pick('cut', 'ai');
      await page.waitForFunction(() => document.documentElement.dataset.cutter && document.querySelector('#busy').hidden, { timeout: 90_000 });
      assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'ai', 'but still there for whoever asks');
      assert.ok(await page.$eval('#error', e => e.hidden));
    }
    assert.deepEqual(problems, []);
    if (process.env.AI === 'phone') {
      // A damaged copy of the model fails once, not for ever.
      await page.evaluate(async () => { const c = await caches.open('acrylic-maker'); await c.put((await c.keys())[0], new Response('junk')); });
      const cut = async name => { await upload(name, 600, 800, `const g=x.createLinearGradient(0,0,600,800);g.addColorStop(0,'#f00');g.addColorStop(1,'#00f');x.fillStyle=g;x.fillRect(0,0,600,800)`, 'image/jpeg'); return page.$eval('#error', e => e.hidden ? '' : e.textContent); };
      assert.match(await cut('one.jpg'), /ไม่สำเร็จ/);
      assert.equal(await cut('two.jpg'), '');
    }
  } else if (process.env.KIND === 'charm') {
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
  } else if (process.env.KIND === 'cd') {
    const models = [];
    page.on('request', r => /models\//.test(r.url()) && models.push(r.url()));
    const settled = async () => { for (let i = 0, last; i < 60; i++, await sleep(200)) { const now = await look(); if (now === last) return now; last = now; } throw new Error('never comes to rest'); };
    await calm('reduce');
    await pick('kind', 'cd'); await sleep(400);
    await shot('10-cd');
    assert.equal(await page.$eval('#height', e => e.value), '50');
    assert.ok((await rect('#title .kind')).right < 380, 'the kinds fit beside the scene');

    // A tap on the case opens it and the next one shuts it; a tap on the rack only swings it.
    const shut = await look();
    await calm('no-preference');
    const tap = (x, y) => page.mouse.click(x, y);
    await tap(680, 425);
    const open = await settled();
    assert.ok(open !== shut, 'a tap opens the case');
    await shot('11-cd-open');
    await calm('reduce');
    await pick('hanger', 'heart'); await sleep(300); await pick('hanger', 'ring'); await sleep(300);
    assert.ok(await look() === open, 'the lid stays open while other things change');
    await calm('no-preference');
    await tap(760, 425);
    assert.ok(await settled() === shut, 'the next tap shuts it');
    await tap(632, 540); await sleep(200);
    assert.ok(await look() !== shut, 'the rack swings it');
    assert.ok(await settled() === shut, 'but does not open it');
    await calm('reduce');

    // The whole picture is the cover: no background removal, no gap at the edges however far it is moved.
    await upload('wide.png', 1600, 800, `x.fillStyle='#c33';x.fillRect(0,0,1600,800);x.fillStyle='#22f';x.fillRect(0,0,40,800);x.fillStyle='#2f2';x.fillRect(1560,0,40,800);for(let i=0;i<400;i++){x.fillStyle='hsl('+i*37+' 60% 50%)';x.fillRect(100+i*97%1400,i*53%780,20,20)}`, 'image/png');
    assert.deepEqual(models, [], 'a cover never loads the cut-out model');
    await page.click('#tune'); await page.$eval('#make', e => { e.open = true; }); await sleep(200);
    assert.ok((await rect('#panel')).bottom <= (await rect('#hangers')).top, 'the tray covers the panel');
    const edges = async () => {
      await page.click('#savePng');
      const png = await file('wide-cover.png'); rmSync(join(dir, 'wide-cover.png'));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 1200]);
      return page.evaluate(async b64 => {
        const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode();
        const c = document.createElement('canvas'); c.width = c.height = 1200; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
        return [2, 1197].map(u => { const [r, g, b] = x.getImageData(u, 600, 1, 1).data; return b > 200 && r < 90 ? 'left end' : g > 200 && r < 90 ? 'right end' : 'middle'; });
      }, png.toString('base64'));
    };
    assert.deepEqual(await edges(), ['middle', 'middle']);
    await slide('coverX', 100); await sleep(200); assert.deepEqual(await edges(), ['left end', 'middle']);
    await slide('coverX', -100); await sleep(200); assert.deepEqual(await edges(), ['middle', 'right end']);
    const before = await look();
    await slide('coverZoom', 220); await sleep(300);
    assert.ok(await look() !== before, 'zoom shows on the case');

    await slide('height', 60); await sleep(200);
    await page.click('#saveSvg');
    const paper = (await file('wide-cover.svg')).toString();
    assert.equal(paper.match(/data:image\/png/g).length, 2, 'cover and disc');
    assert.ok(!paper.includes('id="White"'), 'paper needs no white ink');
    const sizes = await page.evaluate(svg => {
      const box = document.createElement('div'); box.innerHTML = svg; document.body.append(box);
      const s = [...box.querySelectorAll('#CutContour path')].map(p => p.getBBox().width); box.remove(); return s;
    }, paper);
    console.log('cover and disc, mm', JSON.stringify(sizes));
    assert.ok(Math.abs(sizes[0] - 60 * .845) < .1, 'cover follows the case');
    await page.click('#saveShot');
    const picture = await file('wide-cd.png');
    assert.equal(picture.readUInt32BE(20), 1350);
    if (shots) writeFileSync(join(shots, 'saved-cd.png'), picture);
    await pick('view', 'sheet'); await shot('12-cd-sheet'); await pick('view', '3d');
    await page.click('#tune');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 }); await sleep(400);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.ok((await rect('#title .kind')).right <= 390 && (await rect('#hangers')).top - (await rect('#title')).bottom > 280, 'fits a phone');
    await shot('13-cd-mobile');

    // Going back to a cut shape brings its background removal back.
    await upload('white.jpg', 600, 800, `x.fillStyle='#fff';x.fillRect(0,0,600,800);x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(300,400,200,300,0,0,7);x.fill()`, 'image/jpeg');
    await pick('kind', 'charm'); await sleep(300); await ready();
    const note = await page.$eval('#notes li', e => e.textContent);
    console.log('as a keychain:', note);
    assert.match(note, /กว้าง 4\d มม/, 'the white background is cut away');
    assert.deepEqual([...outside], [], 'everything comes from this site');
    assert.deepEqual(problems, []);
    console.log('cd ok');
  } else if (process.env.KIND === 'shelf') {
    const shown = v => page.waitForFunction(v => !document.querySelector('#shelf').hidden === v && document.querySelector('#busy').hidden, { timeout: 15_000 }, v);
    const names = () => page.$$eval('#spots button', l => l.map(b => b.getAttribute('aria-label')).sort());
    const spots = () => page.$$eval('#spots button', l => l.map(b => { const r = b.getBoundingClientRect(); return { name: b.getAttribute('aria-label'), left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }));
    const spot = async name => (await spots()).find(s => s.name === name);
    const tap = name => page.evaluate(name => [...document.querySelectorAll('#spots button')].find(b => b.getAttribute('aria-label') === name).click(), name);
    const note = () => page.$eval('#shelfNote', e => e.hidden ? '' : e.querySelector('span').textContent);
    const noted = re => page.waitForFunction(s => new RegExp(s).test(document.querySelector('#shelfNote').hidden ? '' : document.querySelector('#shelfNoteText').textContent), { timeout: 15_000 }, re.source).catch(async () => { throw new Error(`no ${re}, but: ${await note()}`); });
    const editor = async () => look((await rect('#hangers')).width ? '#hangers' : '#dock');
    await sleep(2500);                     // the first standy drops in and settles
    await calm('reduce');

    // Nothing there yet.
    await page.click('#openShelf'); await shown(true);
    assert.deepEqual(await names(), []);
    assert.equal(await page.$eval('#shelfCount', e => e.textContent), 'ชั้นยังว่างอยู่');
    assert.ok(await page.$eval('#backup', e => e.disabled), 'nothing to back up');
    await sleep(300);
    const bare = await page.screenshot({ encoding: 'base64' });
    await shot('19-shelf-empty');
    await page.click('#leaveShelf'); await shown(false);

    // One of each kind, set up in a way that is not the usual one. Each goes on the shelf as it is.
    const setups = {
      'สแตนดี้': ['standy', { height: 90, margin: 5, baseSize: 90 }, { base: 'rounded', finish: 'holo', thickness: '5' }],
      'พวงกุญแจ': ['charm', { height: 45, holeShift: 20 }, { hanger: 'star', metal: 'gold', finish: 'clear' }],
      'กล่องซีดี': ['cd', { height: 65, coverZoom: 150, coverX: 30 }, { hanger: 'strap', metal: 'art' }],
      'ตุ๊กตา': ['plush', { border: 9, puff: 90 }, { fabric: 'long' }],
    };
    const was = {};
    for (const [name, [kind, sliders, choices]] of Object.entries(setups)) {
      await pick('kind', kind);
      for (const [k, v] of Object.entries(sliders)) await slide(k, v);
      for (const [k, v] of Object.entries(choices)) await pick(k, v);
      if (kind === 'standy') await page.evaluate(() => document.querySelectorAll('input[name=paper]')[1].click());
      await sleep(700);
      was[name] = await editor();
      await page.click('#keep'); await shown(true);
      assert.ok((await names()).includes(`${name} รูปตัวอย่าง`), `${name} is on the shelf`);
      await page.click('#leaveShelf'); await shown(false);
      assert.ok(await editor() === was[name], `${name} is still in the editor`);
      assert.equal(await page.$eval('#keepText', e => e.textContent), 'เก็บเข้าชั้น');
    }
    assert.equal(await page.$eval('#shelfTally', e => e.textContent), '4');

    // It is all there after closing the page, also by its own address.
    await page.goto('about:blank'); await page.goto(`http://localhost:${PORT}/#my-shelf`); await shown(true); await sleep(400);
    const four = await names();
    assert.equal(four.length, 4);
    assert.ok(await page.screenshot({ encoding: 'base64' }) !== bare, 'they can be seen');
    await shot('20-shelf');
    const places = await spots();
    for (const a of places) {
      assert.ok(a.left >= 0 && a.right <= 1360 && a.top >= 0 && a.bottom <= (await rect('#shelfDock')).top, `${a.name} is in view`);
      for (const b of places) assert.ok(a === b || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${a.name} overlaps ${b.name}`);
    }

    // Taken back to work on, a piece looks the way it did. Kept again it returns to its place, and its picture is not packed anew.
    const stored = () => page.evaluate(() => new Promise(ok => {
      indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, q = db.transaction('art').objectStore('art').getAll(); q.onsuccess = () => { db.close(); ok(q.result.map(a => `${a.type} ${a.data.byteLength}`).sort()); }; };
    }));
    const art = await stored();
    for (const [name, [kind]] of Object.entries(setups)) {
      const full = `${name} รูปตัวอย่าง`, place = await spot(full);
      await tap(full);
      assert.equal(await page.$eval('#pickedKind', e => e.textContent), name);
      await page.click('#edit'); await shown(false); await ready(); await sleep(700);
      assert.equal(await page.$eval('#app', e => e.dataset.kind), kind);
      if (shots) for (const [n, p] of [['before', was[name]], ['again', await editor()]]) writeFileSync(join(shots, `21-${kind}-${n}.png`), Buffer.from(p, 'base64'));
      assert.ok(await editor() === was[name], `${name} comes back the way it was`);
      assert.equal(await page.$eval('#keepText', e => e.textContent), 'เก็บที่เดิม');
      await page.click('#keep'); await shown(true); await sleep(200);
      assert.deepEqual(await names(), four);
      const now = await spot(full);
      assert.ok(Math.abs(now.left - place.left) < 1.5 && Math.abs(now.bottom - place.bottom) < 1.5, `${name} is back in its place`);
    }
    assert.deepEqual(await stored(), art);

    // Other places: by dragging to an empty one or onto another piece, and with the arrow keys. It is kept each time.
    const slots = () => page.evaluate(() => new Promise(ok => {
      indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, q = db.transaction('pieces').objectStore('pieces').getAll(); q.onsuccess = () => { db.close(); ok(Object.fromEntries(q.result.map(k => [k.build.kind + (k.id.length < 5 ? k.id : ''), k.slot]))); }; };
    }));
    const stand = async (what, want) => { for (let i = 0; i < 20; i++, await sleep(50)) if (JSON.stringify(await slots()) === JSON.stringify(want)) return; assert.deepEqual(await slots(), want, what); };
    const drag = async (a, x, y) => { await page.mouse.move((a.left + a.right) / 2, (a.top + a.bottom) / 2); await page.mouse.down(); await page.mouse.move(700, 250, { steps: 3 }); await page.mouse.move(x, y, { steps: 3 }); };
    // Where the boards are on this screen, lowest step first. Close is good enough: a piece goes to the nearest place.
    const FLOOR = [[[455, 650], [607, 652], [762, 655], [925, 660]], [[473, 490], [622, 490], [770, 495], [923, 497]], [[490, 332], [633, 335], [775, 338], [925, 340]], [[505, 187], [644, 189], [785, 191], [927, 193]]];
    const carry = async (name, step, place) => { const a = await spot(name), [x, y] = FLOOR[step - 1][place - 1]; await drag(a, x, y - (a.bottom - a.top) / 2); await page.mouse.up(); };
    const first = await slots(), cat = 'สแตนดี้ รูปตัวอย่าง', pet = 'ตุ๊กตา รูปตัวอย่าง', inPlace = await spots();
    assert.deepEqual(first, { ...first, standy: 0, charm: 1, cd: 2, plush: 3 });
    // A click only picks, however often, and also when the hand slips a little.
    for (const slip of [0, 0, 12]) {
      if (slip) await page.click('#unpick');
      const a = await spot(cat), x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + slip, y, { steps: 3 });
      assert.deepEqual([await page.$eval('#shelf', e => e.classList.contains('holding')), await spots()], [false, inPlace], 'a click lifts nothing');
      await page.mouse.up(); await sleep(150);
      assert.equal(await page.$eval('#picked', e => e.hidden ? '' : e.querySelector('b').textContent), 'สแตนดี้');
      assert.deepEqual([await slots(), (await page.$$('#shelf button[aria-pressed=true]')).length], [first, 1]);
      if (slip) await page.click('#unpick');
    }
    assert.deepEqual(await spots(), inPlace, 'nothing has moved');
    // No frame around the piece, whichever way it was picked. Only the keyboard shows where it is.
    const frame = () => page.evaluate(n => { const c = getComputedStyle([...document.querySelectorAll('#spots button')].find(b => b.getAttribute('aria-label') === n)); return c.boxShadow + ' ' + c.outlineStyle + ' ' + c.borderStyle; }, cat);
    const mid = await spot(cat);
    await page.mouse.click((mid.left + mid.right) / 2, (mid.top + mid.bottom) / 2);
    assert.equal(await frame(), 'none none none');
    await page.click('#unpick'); assert.equal(await frame(), 'none none none', 'nor after closing the card');
    await tap(cat); await shot('20-shelf-picked'); await page.click('#unpick');
    await carry(cat, 4, 1);
    await stand('an empty place', { ...first, standy: 14 });
    assert.ok((await spot(cat)).bottom < inPlace.find(s => s.name === cat).top, 'and there it stands');
    await page.evaluate(n => [...document.querySelectorAll('#spots button')].find(b => b.getAttribute('aria-label') === n).focus(), cat);
    await page.keyboard.press('ArrowRight'); await stand('arrow', { ...first, standy: 12 });
    assert.equal(await frame(), 'none solid none');
    await page.keyboard.press('ArrowUp'); await sleep(100); await stand('there is nothing above the top step', { ...first, standy: 12 });
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), cat, 'the keyboard stays with it');

    // Held by its head and put where the pointer is on the board; and pulled less than half way to the next place.
    const hold = async (name, x, y, high = .12) => { const a = await spot(name); await page.mouse.move((a.left + a.right) / 2, a.top + (a.bottom - a.top) * high); await page.mouse.down(); await page.mouse.move(700, 300, { steps: 3 }); await page.mouse.move(x, y, { steps: 3 }); await page.mouse.up(); };
    await hold(cat, ...FLOOR[2][0]); await stand('pointed at the board', { ...first, standy: 6 });
    await hold(cat, ...FLOOR[3][2]); await stand('pointed at the board again', { ...first, standy: 13 });
    const at = await spot(cat); await hold(cat, (at.left + at.right) / 2 - 65, (at.top + at.bottom) / 2, .5); await stand('not quite there, but meant', { ...first, standy: 12 });

    let from = await spot(cat), to = await spot(pet);
    await drag(from, (to.left + to.right) / 2, (to.top + to.bottom) / 2);
    await shot('20-shelf-held');
    await page.mouse.up();
    await stand('swapped', { ...first, standy: 3, plush: 12 });
    assert.ok(await page.$eval('#picked', e => e.hidden), 'a drag picks nothing');
    await page.reload(); await shown(true); await sleep(200);
    assert.deepEqual(await slots(), { ...first, standy: 3, plush: 12 });
    const settled = await spots();
    for (const [what, letGo] of [['dropped beside the shelf', () => {}], ['escape', () => page.keyboard.press('Escape')]]) {
      await drag(await spot(cat), 1300, 60); await letGo(); await page.mouse.up(); await sleep(150);
      assert.deepEqual([await spots(), await page.evaluate(() => location.hash)], [settled, '#my-shelf'], what);
    }
    // A move that cannot be stored is taken back, and it says so.
    await page.evaluate(() => { window.put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
    from = await spot(cat); to = await spot(pet);
    await drag(from, (to.left + to.right) / 2, (to.top + to.bottom) / 2); await page.mouse.up(); await noted(/ไม่ให้เก็บ/); await sleep(150);
    assert.deepEqual(await spots(), settled, 'not shown where it is not kept');
    assert.ok(problems.splice(0).length >= 1, 'the reason is in the console');
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.put; });
    // Moved while it is being worked on, it is kept where it stands now.
    await tap(cat); await page.click('#edit'); await shown(false); await ready();
    await page.click('#openShelf'); await shown(true);
    await carry(cat, 1, 4); await stand('moved', { ...first, standy: 11, plush: 12 });
    await carry(pet, 2, 4); await stand('another one in its old place', { ...first, standy: 11, plush: 3 });
    await page.click('#leaveShelf'); await shown(false);
    await page.click('#keep'); await shown(true);
    await stand('kept where it stands', { ...first, standy: 11, plush: 3 });
    await carry(cat, 2, 2); await stand('all as before', first);
    // A button let go outside the page is not a drag.
    from = await spot(cat);
    await page.evaluate((x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', buttons: 1, clientX: x, clientY: y })), (from.left + from.right) / 2, (from.top + from.bottom) / 2);
    await page.mouse.move(700, 250, { steps: 4 }); await sleep(100);
    assert.deepEqual([await page.$eval('#shelf', e => e.classList.contains('holding')), await spots()], [false, inPlace], 'nothing sticks to the pointer');

    // Another tab at work on the same shelf, played by changing the store behind this page's back.
    const elsewhere = (kind, change) => page.evaluate((kind, change) => new Promise(ok => {
      indexedDB.open('acrylic-maker').onsuccess = e => {
        const db = e.target.result, t = db.transaction('pieces', 'readwrite'), s = t.objectStore('pieces');
        s.getAll().onsuccess = e => { const p = e.target.result.find(p => p.build.kind === kind); s.put({ ...p, at: p.at + 1, ...change }); };
        t.oncomplete = () => { db.close(); ok(); };
      };
    }), kind, change);
    const calls = () => page.evaluate(() => new Promise(ok => { indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, q = db.transaction('pieces').objectStore('pieces').getAll(); q.onsuccess = () => { db.close(); ok(q.result.map(p => p.name).sort()); }; }; }));
    const plain = Array(4).fill('รูปตัวอย่าง'), newer = [...plain.slice(1), 'อีกแท็บ'].sort();
    await elsewhere('plush', { name: 'อีกแท็บ' });
    await tap(pet);
    // The second tap comes at the worst moment: the piece is being deleted, but still to be seen.
    await page.evaluate(() => { const b = document.querySelector('#takeOut'), real = IDBObjectStore.prototype.delete; IDBObjectStore.prototype.delete = function (id) { IDBObjectStore.prototype.delete = real; b.click(); return real.call(this, id); }; b.click(); });
    await noted(/^เอา\S+ออกแล้ว$/); await sleep(200);
    assert.ok(!await page.$eval('#undo', e => e.hidden), 'a double tap leaves the way back open');
    await page.click('#undo'); await page.waitForFunction(() => document.querySelectorAll('#spots button').length === 4);
    assert.deepEqual(await calls(), newer, 'back comes what the other tab made of it');
    await elsewhere('standy', { name: 'อีกแท็บ', slot: 3 }); await elsewhere('plush', { name: 'รูปตัวอย่าง' });
    await tap(cat); await page.click('#edit'); await shown(false); await ready(); await page.click('#keep'); await shown(true); await sleep(200);
    assert.deepEqual(await calls(), newer, 'and that is what is worked on');
    await elsewhere('standy', { name: 'อีกแท็บ', slot: 3 }); await page.reload(); await shown(true); await sleep(200);
    assert.deepEqual(Object.values(await slots()).sort(), [0, 1, 2, 3], 'two in one place are told apart, in the store too');
    await elsewhere('standy', { name: 'รูปตัวอย่าง', slot: 0 }); await elsewhere('plush', { slot: 3 }); await page.reload(); await shown(true); await sleep(200);
    assert.deepEqual([await slots(), await calls(), await names()], [first, plain, four]);

    // Off the shelf, back again, and off for good.
    const doll = 'ตุ๊กตา รูปตัวอย่าง', place = await spot(doll);
    await tap(doll); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    assert.equal((await names()).length, 3);
    await shot('22-shelf-undo');
    await page.click('#undo'); await page.waitForFunction(() => document.querySelectorAll('#spots button').length === 4);
    assert.deepEqual(await spot(doll), place, 'undo puts it where it was');
    await tap(doll); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    await page.evaluate(() => { window.put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
    await page.click('#undo'); await noted(/เต็ม/);
    assert.deepEqual(problems.splice(0).length, 1, 'the reason is in the console');
    assert.equal((await names()).length, 3);
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.put; });
    await page.click('#undo'); await page.waitForFunction(() => document.querySelectorAll('#spots button').length === 4);
    assert.deepEqual(await stored(), art, 'a piece that could not be put back is not lost');
    await page.click('#backup');
    const backup = await file('my-shelf.json');
    await tap(doll); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    await page.reload(); await shown(true); await sleep(200);
    assert.equal((await names()).length, 3, 'gone after a reload too');

    // The backup brings it back, and only what is missing.
    const restore = async (name, text) => { writeFileSync(join(dir, name), text); await (await page.$('#restore')).uploadFile(join(dir, name)); };
    for (const said of [/^กู้คืนแล้ว 1 ชิ้น อีก 3 ชิ้นมีบนชั้นอยู่แล้ว$/, /^4 ชิ้นมีบนชั้นอยู่แล้ว$/]) {
      await restore('back.json', backup); await noted(said); await sleep(200);
      assert.deepEqual(await names(), four, 'nothing twice');
      assert.deepEqual(await stored(), art, 'with the whole picture');
    }
    await tap(doll); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    await page.evaluate(p => new Promise(ok => {
      const bytes = q => ({ type: q.type, data: Uint8Array.from(atob(q.data), c => c.charCodeAt(0)).buffer }), { art, ...kept } = p;
      indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, t = db.transaction(['pieces', 'art'], 'readwrite'); t.objectStore('pieces').put({ ...kept, small: bytes(p.small), at: 9, name: 'อีกแท็บ' }); t.objectStore('art').put(bytes(art), p.id); t.oncomplete = () => { db.close(); ok(); }; };
    }), JSON.parse(backup).pieces.find(p => p.build.kind === 'plush'));
    await restore('back.json', backup); await noted(/^4 ชิ้นมีบนชั้นอยู่แล้ว$/);
    assert.deepEqual(await calls(), newer, 'a backup never replaces newer work from another tab');
    await elsewhere('plush', { name: 'รูปตัวอย่าง' }); await page.reload(); await shown(true); await sleep(200);
    assert.deepEqual([await names(), await stored()], [four, art]);
    // One piece with a picture that cannot be opened does not spoil the others, and is not passed over in silence.
    const written = l => `{"app":"acrylic-maker","v":1,"pieces":[\n${l.map(p => JSON.stringify(p)).join(',\n')}\n]}`, kept = JSON.parse(backup).pieces;
    await tap(doll); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    await restore('bad.json', written([{ ...kept[0], id: 'bad', small: { ...kept[0].small, data: 'AAAA' } }, ...kept])); await noted(/^กู้คืนแล้ว 1 ชิ้น อีก 3 ชิ้นมีบนชั้นอยู่แล้ว อีก 1 ชิ้นเปิดไม่ได้เพราะข้อมูลเสีย$/);
    assert.deepEqual(await names(), four);

    // What was damaged in the browser itself is missing from the backup, which has to say so. A good backup mends it.
    const spoil = (store, id, change) => page.evaluate((store, id, change) => new Promise(ok => {
      indexedDB.open('acrylic-maker').onsuccess = e => {
        const db = e.target.result, t = db.transaction(store, 'readwrite'), s = t.objectStore(store);
        if (change) s.get(id).onsuccess = e => s.put({ ...e.target.result, at: 1, small: { type: 'image/png', data: new ArrayBuffer(9) } }); else s.delete(id);
        t.oncomplete = () => { db.close(); ok(); };
      };
    }), store, id, change);
    const idOf = kind => kept.find(p => p.build.kind === kind).id;
    await spoil('art', idOf('plush')); await spoil('pieces', idOf('cd'), true);
    await page.reload(); await shown(true); await noted(/^1 ชิ้นเปิดไม่ได้/);
    assert.equal((await names()).length, 3);
    // Its place is free for others, for good.
    await carry(cat, 2, 1); await sleep(300);
    const there = await spot(cat);
    await page.reload(); await shown(true); await noted(/^1 ชิ้นเปิดไม่ได้/); await sleep(200);
    assert.deepEqual(await spot(cat), there);
    await carry(cat, 2, 2); await sleep(300);
    rmSync(join(dir, 'my-shelf.json'));
    await page.click('#backup'); await noted(/^สำรองได้ 2 ชิ้น อีก 2 ชิ้นไม่ได้อยู่ในไฟล์/);
    assert.equal(JSON.parse(await file('my-shelf.json')).pieces.length, 2);
    await tap(doll); await page.click('#edit'); await noted(/รูปเต็มของชิ้นนี้หายไปแล้ว/);
    await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    await restore('back.json', backup); await noted(/กู้คืนแล้ว 2 ชิ้น/); await sleep(200);
    assert.deepEqual([await names(), await stored()], [four, art]);
    assert.ok(problems.length && problems.splice(0).every(p => p.startsWith(idOf('cd'))), 'nothing but the damaged piece is complained about');

    // Impatient fingers: the shelf opens once and everything stays in its place.
    const settledAt = await spots();
    await page.reload(); await shown(true); await page.click('#leaveShelf'); await shown(false);
    await page.evaluate(async () => { const b = document.querySelector('#openShelf'); b.click(); await new Promise(r => setTimeout(r, 20)); b.click(); b.click(); });
    await shown(true); await sleep(500);
    assert.deepEqual(await spots(), settledAt);
    await page.evaluate(() => { const b = document.querySelector('#leaveShelf'); b.click(); b.click(); });
    await shown(false); await sleep(300);
    assert.equal(page.url(), `http://localhost:${PORT}/`, 'still on this site');
    await page.click('#openShelf'); await shown(true);

    await restore('no.json', '{"some":"file"}'); await noted(/ไม่ใช่ไฟล์สำรอง/);
    assert.equal((await names()).length, 4);

    // Night: everything is darker but the title, it is remembered, and the editor keeps its own colours.
    const bright = () => page.screenshot({ encoding: 'base64', clip: { x: 0, y: 0, width: 1360, height: 600 } }).then(png => page.evaluate(async png => { const i = new Image(); i.src = 'data:image/png;base64,' + png; await i.decode(); const c = new OffscreenCanvas(40, 25), x = c.getContext('2d'); x.drawImage(i, 0, 0, 40, 25); const d = x.getImageData(0, 0, 40, 25).data; let n = 0; for (let k = 0; k < d.length; k += 4) n += d[k] + d[k + 1] + d[k + 2]; return n / 3000; }, png));
    const title = () => page.$eval('#shelfTitle', e => getComputedStyle(e).color), hour = () => page.$eval('input[name=hours]:checked', e => e.value);
    const morning = await bright(), ink = await title();
    await page.click('#hours label:nth-of-type(2)'); await sleep(300);
    const night = await bright();
    assert.ok(night < morning * .7, `night is dark: ${night.toFixed(0)} after ${morning.toFixed(0)}`);
    assert.equal(await title(), 'rgb(255, 255, 255)');
    await shot('22-shelf-night');
    await page.reload(); await shown(true); await sleep(300);
    assert.equal(await hour(), 'night'); assert.ok(Math.abs(await bright() - night) < 3, 'still night');
    await page.click('#leaveShelf'); await shown(false);
    assert.notEqual(await page.$eval('#title', e => getComputedStyle(e).color), 'rgb(255, 255, 255)');
    await page.click('#openShelf'); await shown(true); await page.click('#hours label:nth-of-type(1)'); await sleep(300);
    assert.deepEqual([await hour(), await title()], ['day', ink]); assert.ok(Math.abs(await bright() - morning) < 3, 'and morning again');

    // A picture of the shelf, also while the cut sheet is open in the editor.
    await page.click('#leaveShelf'); await shown(false); await ready();
    await page.click('#tune'); await page.$eval('#make', e => { e.open = true; }); await pick('view', 'sheet'); await page.click('#tune');
    await page.click('#openShelf'); await shown(true); await sleep(400);
    assert.equal((await rect('#view')).width, 1360, 'the shelf shows although the sheet was open');
    const before = await page.screenshot({ encoding: 'base64' });
    await page.click('#saveShelf');
    const picture = await file('my-shelf.png');
    assert.ok(picture.readUInt32BE(16) >= 1300 && picture.readUInt32BE(20) >= 1000, 'a picture worth keeping');
    if (shots) writeFileSync(join(shots, 'saved-shelf.png'), picture);
    await page.mouse.move(5, 400); await page.$eval('#shelfTitle', e => e.focus()); await sleep(300);
    assert.ok(await page.screenshot({ encoding: 'base64' }) === before, 'and the view is as it was');
    await page.click('#leaveShelf'); await shown(false);
    await pick('view', '3d');

    // Keyboard: along the pieces, in, and out again.
    await page.click('#openShelf'); await shown(true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), 'spots');
    await page.keyboard.press('Enter');
    assert.ok(!await page.$eval('#picked', e => e.hidden));
    await page.keyboard.press('Escape');
    assert.ok(await page.$eval('#picked', e => e.hidden));
    await page.keyboard.press('Escape'); await shown(false);
    assert.equal(await page.evaluate(() => location.hash), '');

    // Moving things: with animation on, a piece falls into place and everything comes to rest.
    await calm('no-preference');
    await page.click('#openShelf'); await shown(true);
    await tap(doll); await page.click('#unpick');
    const still = async () => { for (let i = 0, last; i < 60; i++, await sleep(250)) { const now = await page.screenshot({ encoding: 'base64' }); if (now === last) return now; last = now; } throw new Error('never comes to rest'); };
    const rest = await still();
    await page.mouse.move(900, 300); await page.mouse.down(); await page.mouse.move(700, 300, { steps: 4 }); await page.mouse.up();
    assert.ok(await still() !== rest, 'dragging turns the view');
    assert.ok(await page.$eval('#picked', e => e.hidden), 'a drag picks nothing');
    for (const what of ['a click sets it moving', 'and so does the next one']) {
      const a = await spot(doll);
      await page.mouse.click((a.left + a.right) / 2, (a.top + a.bottom) / 2);
      assert.ok(await page.screenshot({ encoding: 'base64' }) !== await still(), what);
      assert.ok(!await page.$eval('#picked', e => e.hidden));
    }
    await page.click('#unpick');
    await calm('reduce');

    // A photo of someone's own: kept under its own name, whole, and small. Another picture in the editor is another piece.
    await page.click('#leaveShelf'); await shown(false);
    await pick('kind', 'cd');
    await upload('my.photo.v2.jpg', 1000, 1400, `const g=x.createLinearGradient(0,0,1000,1400);g.addColorStop(0,'#f80');g.addColorStop(1,'#08f');x.fillStyle=g;x.fillRect(0,0,1000,1400)`, 'image/jpeg');
    const cover = await editor();
    await page.click('#keep'); await shown(true);
    const photo = 'กล่องซีดี my.photo.v2';
    assert.deepEqual((await names()).filter(n => n.includes('photo')), [photo]);
    assert.equal((await stored()).filter(a => a.startsWith('image/jpeg')).length, 1, 'a photo is stored as a photo');
    await tap(photo); await page.click('#edit'); await shown(false); await ready(); await sleep(500);
    if (shots) for (const [n, p] of [['before', cover], ['again', await editor()]]) writeFileSync(join(shots, `21-photo-${n}.png`), Buffer.from(p, 'base64'));
    assert.equal(await page.$eval('#keepText', e => e.textContent), 'เก็บที่เดิม');
    await page.click('#keep'); await shown(true);
    assert.deepEqual((await names()).filter(n => n.includes('photo')), [photo], 'the name stays whole');
    await page.click('#leaveShelf'); await shown(false);
    await pick('kind', 'charm');
    assert.ok(await page.$eval('#keep', e => e.disabled) && !await page.$eval('#busy', e => e.hidden), 'nothing can be kept while its picture is still being cut');
    await pick('cut', 'none'); await ready(); await sleep(300);
    assert.ok(!await page.$eval('#keep', e => e.disabled));
    assert.equal(await page.$eval('#keepText', e => e.textContent), 'เก็บเข้าชั้น', 'as something else it is a new piece');
    await pick('kind', 'cd');
    await page.click('#openShelf'); await shown(true);
    await tap(photo); await page.click('#takeOut'); await noted(/^เอา\S+ออกแล้ว$/);
    assert.deepEqual(await names(), four);

    // Full: a backup with more than fits fills it up and says what was left.
    await restore('many.json', written(Array.from({ length: 18 }, (_, i) => ({ ...kept[i % 4], id: `n${i}`, slot: i * 1000 })))); await noted(/^กู้คืนแล้ว 12 ชิ้น อีก 6 ชิ้นไม่ได้วางเพราะชั้นเต็ม$/); await sleep(300);
    assert.equal((await names()).length, 16);
    assert.deepEqual(Object.values(await slots()).sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i), 'each has a place of its own');
    await shot('23-shelf-full');
    await page.click('#leaveShelf'); await shown(false);
    await page.click('#keep');
    await page.waitForFunction(() => /ชั้นเต็มแล้ว/.test(document.querySelector('#error').hidden ? '' : document.querySelector('#error').textContent));
    assert.equal(await page.evaluate(() => location.hash), '', 'and stays in the editor');

    // Phones, also sideways: all sixteen in view.
    for (const [width, height] of [[390, 844], [360, 740], [320, 568], [844, 390]]) {
      await page.setViewport({ width, height, deviceScaleFactor: 2 }); await sleep(300);
      const h1 = await rect('h1 span'), door = await rect('#openShelf');
      assert.ok(h1.right <= door.left && door.right <= width, `the way to the shelf fits at ${width} px`);
      for (const b of ['.upload', '#tune', '#saveShot', '#keep']) assert.ok(await page.$eval(`#dock ${b}`, e => e.scrollWidth <= e.clientWidth), `${b} fits at ${width} px`);
      await page.click('#openShelf'); await shown(true); await sleep(300);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const head = await rect('#shelfHead'), dock = await rect('#shelfDock');
      assert.ok(dock.left >= 0 && dock.right <= width);
      const hours = await rect('#hours'), name = await page.$eval('#shelfTitle', e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; });
      assert.ok(name < hours.left && hours.right <= width && (width > height || hours.bottom < await page.$eval('#shelfHead p', e => e.getBoundingClientRect().top) + 6), `morning and night fit at ${width} px`);
      for (const id of ['leaveShelf', 'backup', 'saveShelf']) assert.ok(await page.$eval('#' + id, e => e.scrollWidth <= e.clientWidth), `${id} fits at ${width} px`);
      for (const s of await spots()) assert.ok(s.left >= 0 && s.right <= width && s.top >= (width < height ? head.bottom - 30 : 0) && s.bottom <= dock.top, `${s.name} is in view at ${width} px`);
      await shot(`24-shelf-${width}`);
      const still = await spots();
      await page.evaluate(() => document.querySelector('#spots button').click()); await sleep(100);
      assert.deepEqual([await page.$eval('#picked', e => getComputedStyle(e).visibility), await page.$eval('#shelfDock', e => getComputedStyle(e).visibility)], ['visible', 'hidden']);
      assert.deepEqual(await spots(), still, `picking one shifts nothing at ${width} px`);
      await page.click('#unpick');
      await page.goBack(); await shown(false);
    }

    // With a finger: brushing over a piece turns the view, resting on it first picks it up, and a tap is a tap.
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    const touch = await page.createCDPSession(); await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.click('#openShelf'); await shown(true); await sleep(300);
    const middle = async slot => page.evaluate(slot => new Promise(ok => {
      indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, q = db.transaction('pieces').objectStore('pieces').getAll(); q.onsuccess = () => { db.close(); const r = document.querySelector(`#spots [data-id="${q.result.find(k => k.slot === slot).id}"]`).getBoundingClientRect(); ok([r.x + r.width / 2, r.y + r.height / 2]); }; };
    }), slot);
    const who = () => page.evaluate(() => new Promise(ok => { indexedDB.open('acrylic-maker').onsuccess = e => { const db = e.target.result, q = db.transaction('pieces').objectStore('pieces').getAll(); q.onsuccess = () => { db.close(); ok(q.result.sort((a, b) => a.slot - b.slot).map(k => k.id)); }; }; }));
    const swipe = async ([x, y], [u, v], rest) => { await page.touchscreen.touchStart(x, y); await sleep(rest); for (let i = 1; i <= 6; i++) { await page.touchscreen.touchMove(x + (u - x) * i / 6, y + (v - y) * i / 6); await sleep(16); } await page.touchscreen.touchEnd(); await sleep(250); };
    const [low, up, all] = [await middle(8), await middle(15), await who()];
    await swipe(low, up, 40);
    assert.deepEqual(await who(), all, 'a quick swipe moves nothing');
    assert.notDeepEqual(await middle(8), low, 'but the view turns');
    await swipe(await middle(15), await middle(8), 40);
    await swipe(await middle(8), await middle(15), 350);
    assert.deepEqual(await who(), all.map((id, i) => i === 8 ? all[15] : i === 15 ? all[8] : id), 'held and dragged, the two change places');
    assert.ok(await page.$eval('#picked', e => e.hidden));
    for (const rest of [0, 500]) {
      const [x, y] = await middle(4);
      await page.touchscreen.touchStart(x, y); await sleep(rest);
      assert.deepEqual([await middle(4), await page.$eval('#shelf', e => e.classList.contains('holding'))], [[x, y], false], 'nor does a finger that only rests');
      await page.touchscreen.touchEnd(); await sleep(250);
      assert.ok(!await page.$eval('#picked', e => e.hidden) && !await page.$eval('#shelf', e => e.classList.contains('holding')), `a tap of ${rest} ms picks`);
      await page.click('#unpick');
    }
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.goBack(); await shown(false);

    assert.deepEqual([...outside], [], 'everything comes from this site');
    assert.deepEqual(problems, []);
    // A browser that will not store anything says so, and the piece stays where it is.
    await page.evaluate(() => { IDBFactory.prototype.open = () => { throw new DOMException('no', 'SecurityError'); }; });
    await page.click('#keep');
    await page.waitForFunction(() => /ไม่ให้เก็บ.*SecurityError/.test(document.querySelector('#error').hidden ? '' : document.querySelector('#error').textContent));
    assert.equal(await page.evaluate(() => location.hash), '');
    console.log('shelf ok');
  } else if (process.env.KIND === 'plush') {
    const scene = () => look('#dock');
    await sleep(2500);                     // the first standy drops in and settles
    await calm('reduce');
    const standy = await scene();
    await pick('kind', 'plush'); await sleep(500);
    assert.equal(await page.$eval('input[name=fabric]:checked', e => e.value), 'smooth');
    const plain = await scene();
    assert.equal((await rect('#hangers')).width, 0, 'no hangers for a doll');
    assert.equal(await page.$eval('input[name=finish]', e => e.offsetParent), null, 'no acrylic finish on fabric');
    const seen = new Map();
    for (const f of ['smooth', 'long', 'short']) {
      await pick('fabric', f); await sleep(300);
      const now = await scene();
      for (const [other, was] of seen) assert.ok(was !== now, `${f} looks like ${other}`);
      seen.set(f, now);
      await shot('14-plush-' + f);
    }

    assert.ok(seen.get('smooth') === plain, 'the fabric on screen is the one that is ticked');

    // A finger leaves a dent that fills again, and the doll ends up as it was.
    const rest = seen.get('short');
    const settled = async (why, like = rest) => { for (let i = 0; await scene() !== like; i++) { assert.ok(i < 40, why); await sleep(200); } };
    await calm('no-preference');
    await page.mouse.click(660, 330);
    assert.ok(await scene() !== rest, 'a poke moves the doll');
    await shot('15-plush-poked');
    await settled('the dent never fills');
    await page.focus('#view'); await page.keyboard.press('Enter'); await sleep(60);
    assert.ok(await scene() !== rest, 'Enter pokes too');
    await settled('never comes to rest');
    await page.mouse.click(660, 330); await sleep(60);
    await calm('reduce');
    await pick('kind', 'standy');
    await settled('something of the squeezed doll is left in the standy', standy);
    await pick('kind', 'plush');

    await page.setViewport({ width: 1200, height: 800 });
    await page.click('#tune'); await page.$eval('#make', e => { e.open = true; }); await sleep(300);
    assert.ok((await rect('#panel')).bottom <= (await rect('#dock')).top, 'the tray covers the panel');
    await upload('drop.png', 1000, 1250, `x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(500,625,300,600,0,0,7);x.fill()`, 'image/png');
    assert.deepEqual(await page.$$eval('#panel input[type=range]', l => l.filter(e => e.offsetParent).map(e => e.id)), ['border', 'puff'], 'a doll has a border and a filling to adjust, no height');
    const thick = async () => +(await page.$eval('#notes li', e => e.textContent)).match(/หนาราว (\d+)/)[1];
    const at = {};
    for (const v of [20, 100, 60]) { await slide('puff', v); await sleep(400); at[v] = await thick(); }
    console.log('filling to thickness, mm', JSON.stringify(at));
    assert.ok(at[20] < at[60] && at[60] < at[100], 'more filling, thicker doll');
    await shot('16-plush-panel');
    await page.click('#saveShot');
    const picture = await file('drop-plush.png');
    assert.equal(picture.readUInt32BE(20), 1350);
    if (shots) writeFileSync(join(shots, 'saved-plush.png'), picture);

    // The pattern: a printed front and a blank back, both with a seam, the same when saved in the middle of a drag.
    await slide('border', 10); await sleep(700);
    await page.click('#saveSvg');
    const pattern = (await file('drop-pattern.svg')).toString(); rmSync(join(dir, 'drop-pattern.svg'));
    await page.evaluate(() => {
      const e = document.querySelector('#border');
      for (const v of [4, 10]) { e.value = v; e.dispatchEvent(new Event('input')); }
      return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => { document.querySelector('#saveSvg').click(); r(); })));
    });
    assert.ok((await file('drop-pattern.svg')).toString() === pattern, 'files always hold the exact outline');
    assert.equal(pattern.match(/data:image\/png/g).length, 1, 'one print, no white ink');
    const [cuts, seams] = await page.evaluate(svg => {
      const box = document.createElement('div'); box.innerHTML = svg; document.body.append(box);
      const sizes = ['#CutContour path', '#Stitch path'].map(q => [...box.querySelectorAll(q)].map(p => p.getBBox().height)); box.remove(); return sizes;
    }, pattern);
    console.log('pattern heights, mm: cut', JSON.stringify(cuts), 'seam', JSON.stringify(seams));
    assert.equal(cuts.length, 2); assert.equal(seams.length, 2);
    assert.ok(seams[0] > 100 && seams[0] < 170, 'flat fabric is bigger than the stuffed doll');
    for (const i of [0, 1]) assert.ok(Math.abs(cuts[i] - seams[i] - 14) < .6, 'the seam allowance is 7 mm all around');
    await pick('view', 'sheet'); await sleep(300);
    assert.ok((await rect('#sheet svg')).top >= (await rect('#title .kind')).bottom, 'the pattern starts below the title');
    await shot('17-plush-sheet');
    await pick('view', '3d'); await page.click('#tune');

    for (const [width, height, room] of [[390, 844, 280], [360, 740, 220], [320, 568, 120]]) {
      await page.setViewport({ width, height, deviceScaleFactor: 2 }); await sleep(400);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const kinds = await rect('#title .kind'), dock = await rect('#dock'), title = await rect('#title');
      assert.ok(kinds.right <= width && dock.left >= 0 && dock.right <= width, `everything fits in ${width} px`);
      assert.ok(dock.top - title.bottom > room, `only ${dock.top - title.bottom} px left for the doll at ${width} px`);
      await shot('18-plush-' + width);
    }
    assert.deepEqual([...outside], [], 'everything comes from this site');
    assert.deepEqual(problems, []);
    console.log('doll ok');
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

  // Even on a plain white backdrop a fresh picture goes straight to the model.
  const hero = await page.evaluate(async svg => {
    const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(svg); await i.decode();
    const c = document.createElement('canvas'); c.width = 900; c.height = 1040;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 1040); x.drawImage(i, 0, 0, 900, 1040);
    return c.toDataURL('image/jpeg', .92);
  }, demoSvg);
  writeFileSync(join(dir, 'hero.jpg'), Buffer.from(hero.split(',')[1], 'base64'));
  await (await page.$('#file')).uploadFile(join(dir, 'hero.jpg'));
  await page.waitForFunction(() => document.documentElement.dataset.cutter && document.querySelector('#busy').hidden, { timeout: 60_000 });
  assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'ai');
  console.log('first upload cut on', await page.evaluate(() => document.documentElement.dataset.cutter));
  await shot('1d-hero');
  await upload('white.jpg', 900, 1200, `x.fillStyle='#fff';x.fillRect(0,0,900,1200);x.fillStyle='#2b6cb0';x.beginPath();x.ellipse(450,600,250,420,0,0,7);x.fill();x.fillStyle='#fff';x.fillRect(400,500,100,100)`, 'image/jpeg');
  assert.equal(await page.$eval('input[name=cut]:checked', e => e.value), 'colour', 'a plain shape the model finds nothing in is cut by colour');
  await slide('height', 150);
  await pick('base', 'rounded'); await pick('thickness', '5');
  await sleep(300);
  await shot('2-upload');
  await pick('view', 'sheet');
  await shot('3-sheet');

  // A file saved mid-drag, while the screen still shows a draft, is the same as one saved at rest.
  await sleep(600);
  await page.click('#saveSvg');
  const svg = (await file('white-cut.svg')).toString();
  rmSync(join(dir, 'white-cut.svg'));
  await page.evaluate(() => {
    const e = document.querySelector('#height');
    for (const v of [90, 150]) { e.value = v; e.dispatchEvent(new Event('input')); }
    return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => { document.querySelector('#saveSvg').click(); r(); })));
  });
  assert.ok((await file('white-cut.svg')).toString() === svg, 'files always hold the exact outline');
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
// Chrome's updater can outlive the browser and hold on to its output, which would keep this waiting. A failure never gets here.
process.exit(0);
