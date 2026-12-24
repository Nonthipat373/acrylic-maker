// Drives the built site in real Chrome. SHOTS=dir keeps screenshots, KIND=charm|cd|plush runs only the keychain, the CD case or the doll,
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
