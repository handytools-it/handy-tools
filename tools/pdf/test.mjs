// Test narzędzia „Handy PDF”. Uruchom: node pdf/test.mjs (najpierw node build.mjs pdf).
// Wszystkie pliki PDF powstają tutaj (pdf/test/make.mjs pisze je od zera; pliki z hasłem i z osadzoną czcionką
// robi systemowy PDFKit przez pdf/test/pdfkit.swift). Dane są zmyślone.
// Wynik sprawdzają narzędzia NIEZALEŻNE od bibliotek, które go zrobiły: poppler (pdfinfo, pdftotext, pdffonts,
// pdfimages, pdfsig, pdfdetach, pdftoppm), systemowy PDFKit, unzip i zipfile z Pythona.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, unlinkSync, truncateSync, readdirSync, existsSync, copyFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createServer } from 'node:http';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, savedMhtml, tmpDir, sleep, grab, sha256 } from '../test/lib.mjs';
import { textPdf, jpxPdf, tiedPdf, doublePdf } from './test/make.mjs';

const FILE = path.join(ROOT, 'pdf', 'pdf.html');
const dir = tmpDir('pdf');
const fx = path.join(dir, 'pliki'); mkdirSync(fx);
const out = path.join(dir, 'wynik'); mkdirSync(out);
const BIN = process.env.POPPLER || '/opt/homebrew/bin';
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6, ...o });
const soft = (cmd, args) => { try { return sh(cmd, args); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };

/* ---- niezależne narzędzia ---- */
const KIT = path.join(dir, 'pdfkit');
sh('swiftc', ['-O', path.join(ROOT, 'pdf', 'test', 'pdfkit.swift'), '-o', KIT]);
const kit = (f) => JSON.parse(sh(KIT, ['info', f]));
const pdfinfo = (f, extra = []) => { const o = {}; for (const line of soft(path.join(BIN, 'pdfinfo'), [...extra, f]).split('\n')) { const m = /^([^:]+):\s*(.*)$/.exec(line); if (m) o[m[1].trim()] = m[2]; } return o; };
const texts = (f) => { const p = sh(path.join(BIN, 'pdftotext'), [f, '-']).split('\f'); p.pop(); return p.map((t) => t.trim().replace(/\s+/g, ' ')); };
const marks = (f) => texts(f).map((t) => (/([A-Z]+) page (\d+) of/.exec(t) || ['', '?', '?']).slice(1).join('')).join(' ');
/** Cały plik jako tekst, razem z rozpakowaną treścią każdego ściśniętego strumienia (tu chowają się obiekty w PDF 1.5+). */
function inside(buf) {
  const raw = buf.toString('latin1'); let all = raw; const re = /stream\r?\n/g; let m;
  while ((m = re.exec(raw))) { const end = raw.indexOf('endstream', m.index); if (end < 0) break; try { all += '\n' + inflateSync(buf.subarray(m.index + m[0].length, end)).toString('latin1'); } catch (e) { /* nie Flate */ } }
  return all;
}
const pageObjects = (buf) => (inside(buf).match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
/** Obraz strony w odcieniach szarości (poppler), jako { w, h, px }. */
function gray(f, page, dpi = 30) {
  const to = path.join(out, 'r-' + sha256(Buffer.from(f + page + dpi)).slice(0, 10));
  sh(path.join(BIN, 'pdftoppm'), ['-r', String(dpi), '-gray', '-f', String(page), '-l', String(page), '-singlefile', f, to]);
  const b = readFileSync(to + '.pgm'); const head = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(b.subarray(0, 40).toString('latin1'));
  return { w: Number(head[1]), h: Number(head[2]), px: b.subarray(head[0].length) };
}
const dark = (g, x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (g.px[y * g.w + x] < 128) n++; return n; };
function unzip(file) {
  const to = path.join(out, 'zip-' + path.basename(file, '.zip') + '-' + Date.now()); mkdirSync(to);
  const test = soft('unzip', ['-t', file]);
  const names = JSON.parse(sh('python3', ['-c', 'import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); z.extractall(sys.argv[2]); print(json.dumps({"names": z.namelist(), "bad": bad}))', file, to]));
  return { dir: to, names: names.names, ok: /No errors detected/.test(test) && names.bad === null };
}

/* ---- pliki testowe ---- */
const F = (name) => path.join(fx, name);
const put = (name, buf) => { writeFileSync(F(name), buf); return F(name); };
put('a.pdf', textPdf('ALFA', 5));
put('b.pdf', textPdf('BETA', [{}, { rotate: 90 }, { box: [0, 0, 300, 400] }, { box: [0, 0, 842, 595], crop: [50, 50, 500, 400], rotate: 270 }], { z: true }));
put('packed.pdf', textPdf('PACK', 12, { packed: true, inherit: { rotate: 180 }, z: true }));
put('tied.pdf', tiedPdf()); put('nopicture.pdf', tiedPdf({ noPicture: 1 })); put('stale.pdf', tiedPdf({ stale: 1 })); put('double.pdf', doublePdf());
put('all.pdf', textPdf('FULL', 4, { with: { outline: 1, links: 1, form: 1, sig: 1, js: 1, attach: 1, layers: 1, tagged: 1, labels: 1, info: 1, xmp: 1 } }));
put('shown.pdf', textPdf('SHOWN', 1, { with: { layers: 'shown' } }));
put('sig.pdf', textPdf('SIGN', 2, { with: { sig: 1 } }));
put('form.pdf', textPdf('FORM', 2, { with: { form: 1 } }));
put('big.pdf', textPdf('BIG', 500, { packed: true, inherit: {}, z: true }));
put('toomany.pdf', textPdf('MANY', 5001, { packed: true, inherit: {}, z: true }));
put('Zażółć gęślą jaźń — umowa nr 7.pdf', textPdf('POLSKA', 3));
put('pusty.pdf', Buffer.alloc(0));
put('smieci.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919) % 256))]));
put('urwany.pdf', readFileSync(F('all.pdf')).subarray(0, 2600));
put('obrazek.pdf', Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001', 'hex'));
put('tekst.pdf', Buffer.from('To jest zwykly tekst, nie PDF.\n'));
sh(KIT, ['lock', F('a.pdf'), F('haslo-uzytkownika.pdf'), 'tajne-haslo', 'wlasciciel']);
sh(KIT, ['lock', F('a.pdf'), F('haslo-wlasciciela.pdf'), '', 'wlasciciel']);
sh(KIT, ['text', F('czcionka.pdf'), 'Zażółć gęślą jaźń', '3']);
writeFileSync(F('za-duzy.pdf'), '%PDF-1.4\n'); truncateSync(F('za-duzy.pdf'), 301e6);
// obraz JPEG 2000: rysuje go systemowy sips z pliku PPM zrobionego tutaj (czerwony kwadrat)
const ppm = Buffer.concat([Buffer.from('P6\n64 64\n255\n'), Buffer.alloc(64 * 64 * 3, 0).map((_, i) => (i % 3 === 0 ? 200 : 20))]);
writeFileSync(path.join(fx, 'k.ppm'), ppm);
let hasJpx = false;
try { sh('sips', ['-s', 'format', 'jp2', path.join(fx, 'k.ppm'), '--out', path.join(fx, 'k.jp2')]); put('jpx.pdf', jpxPdf(readFileSync(path.join(fx, 'k.jp2')), 64, 64)); hasJpx = true; } catch (e) { note('sips nie zrobił JPEG 2000: ' + String(e).slice(0, 80)); }

/* ---- pomocnicy do strony ---- */
const liveSel = '.board > .sr';
async function add(page, files) {
  await page.evaluate((s) => { document.getElementById('tool').shadowRoot.querySelector(s).textContent = ''; }, liveSel);
  await page.setInputFiles('#files', files);
  await page.waitForFunction((s) => /Added pages|Nothing was added|Dodane strony|Nic nie dodano/.test(document.getElementById('tool').shadowRoot.querySelector(s).textContent), liveSel, { timeout: 120000 });
}
const state = (page) => page.evaluate(() => {
  const r = document.getElementById('tool').shadowRoot;
  return {
    tiles: [...r.querySelectorAll('.pg')].map((li) => ({ no: li.querySelector('.no').textContent, tag: li.querySelector('.tag').textContent.split('·')[0], from: li.querySelector('.tag').textContent.split('·')[1], sel: li.classList.contains('sel'), cut: li.classList.contains('cutafter'), img: !!li.querySelector('img').getAttribute('src'), turn: li.querySelector('img').style.transform, label: li.querySelector('.pick').getAttribute('aria-label'), part: li.querySelector('.part')?.textContent || '' })),
    files: [...r.querySelectorAll('.file')].map((f) => f.innerText.replace(/\s+/g, ' ')),
    issues: [...r.querySelectorAll('.msg.bad li')].filter((x) => x.offsetParent !== null).map((x) => x.innerText),
    sum: r.querySelector('.sum').textContent, said: r.querySelector('.said').textContent, count: r.querySelector('.count').textContent,
    focus: r.activeElement ? (r.activeElement.id || r.activeElement.className) : '', canvases: r.querySelectorAll('canvas').length + document.querySelectorAll('canvas').length,
  };
});
const order = (st) => st.tiles.map((t) => t.tag + t.from).join(' ');
const pick = (page, n) => page.locator('.pg').nth(n - 1).locator('.pick');
const mode = (page, value) => page.locator(`input[name=mode][value=${value}]`).check({ force: true });
const save = (page) => grab(page, () => page.locator('#save').click(), out);
const thumbs = (page, n) => page.waitForFunction((k) => [...document.getElementById('tool').shadowRoot.querySelectorAll('.pg img')].filter((i) => i.getAttribute('src')).length >= k, n, { timeout: 30000 }).then(() => true, () => false);
/** Ile punktów miniatury nie jest białych w podanym wycinku (części szerokości i wysokości). */
const ink = (page, n, box) => page.evaluate(async ([k, b]) => {
  const img = document.getElementById('tool').shadowRoot.querySelectorAll('.pg img')[k - 1]; await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const x0 = Math.floor(b[0] * c.width), y0 = Math.floor(b[1] * c.height), w = Math.max(1, Math.floor((b[2] - b[0]) * c.width)), h = Math.max(1, Math.floor((b[3] - b[1]) * c.height));
  const d = g.getImageData(x0, y0, w, h).data; let n = 0, red = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] + d[i + 1] + d[i + 2] < 600) n++; if (d[i] > 150 && d[i + 1] < 90 && d[i + 2] < 90) red++; }
  return { part: n / (w * h), red: red / (w * h), w: c.width, h: c.height };
}, [n, box]);
async function T(name, fn) { try { await fn(); } catch (e) { check(name + ': test się wykonał', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ').slice(0, 400)); } }
const clean = (t) => t.seen.errors.filter((e) => !/Content Security Policy|example\.com|ERR_/.test(e));

/* ================================================================================================================ */
const { built, text } = await common(FILE, 'pdf', dir);

section('Plik: cudze części');
await T('plik', async () => {
  const block = (id) => new RegExp(`<script type="text/plain" id="${id}">\\n([\\s\\S]*?)\\n</script>`).exec(text)[1];
  const vendor = (f) => readFileSync(path.join(ROOT, 'pdf', 'vendor', f));
  check('część robocza PDF.js w pliku jest identyczna z plikiem w vendor/', sha256(Buffer.from(block('pdfworker'))) === sha256(vendor('pdf.worker.mjs')));
  check('dekodery wasm w pliku są identyczne z plikami w vendor/', sha256(Buffer.from(block('wasm-openjpeg').replace(/\s/g, ''), 'base64')) === sha256(vendor('openjpeg.wasm')) && sha256(Buffer.from(block('wasm-jbig2').replace(/\s/g, ''), 'base64')) === sha256(vendor('jbig2.wasm')));
  check('pdf-lib w pliku jest identyczny z plikiem w vendor/', text.includes(vendor('pdf-lib.js').toString('utf8')));
  const pdfjs = vendor('pdf.mjs').toString('utf8').split('\n'), mine = new Set(text.split('\n'));
  const changed = pdfjs.filter((l) => !mine.has(l));
  check('PDF.js (część dla strony): zmienione tylko linie z export i import.meta', changed.length === 3 && changed.every((l) => /^export \{|import\.meta\.url/.test(l)), changed.length + ' linii');
  check('w pliku nie ma czcionek ani map znaków z PDF.js', !/LiberationSans-Regular\.ttf[^"']|T1RUTw|AAEAAAA[A-Z]/.test(text.slice(0, text.indexOf('<script type="text/plain" id="wasm-openjpeg">'))) && !/wOFF|d09GR/.test(text) && (text.match(/<script type="text\/plain"/g) || []).length === 4);
  check('zasady w pliku: dopisane tylko wasm i wątek z blob:, bez unsafe-eval', /content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"/.test(text) && !/'unsafe-eval'/.test(text.slice(0, 3000)));
  check('teksty licencji w pliku: Apache-2.0, OpenJPEG, PDFium, pako', text.includes('Apache License') && text.includes('Universite catholique de Louvain') && text.includes('The PDFium Authors') && text.includes('Vitaly Puzrin'));
  check('teksty licencji w pliku: pdf-lib, standard-fonts, upng, core-js, zlib, bez braków', ['(c) 2019 Andrew Dillon', '(c) 2018 Andrew Dillon', '(c) 2017 Photopea', 'Brotli Authors', 'Marti Maria', '2025–2026 CoreJS Company', 'Jean-loup Gailly', 'Glyph & Cog'].every((x) => block('licence').includes(x)) && !block('licence').includes('STILL TO BE ADDED'));
  check('tabel szerokości znaków Adobe nie ma w pliku', (text.match(/var (Courier|Helvetica|Times|Symbol|ZapfDingbats)\w*Compressed = "";/g) || []).length === 14);
  const en = await open(FILE, { lang: 'en' });
  await en.page.locator('#about').click();
  const about = await en.page.locator('dialog.about .body').innerText();
  check('okno „O narzędziu” nie mówi, że nie ma cudzego kodu, i wymienia biblioteki', !about.includes('uses no code from other projects') && about.includes('PDF.js') && about.includes('pdf-lib'));
  await en.context.close();
});

section('Łączenie, kolejność, wymiary');
await T('łączenie', async () => {
  const t = await open(FILE, { lang: 'en' });
  const dialogs = []; t.page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  await t.page.evaluate(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.effectiveDirective + ' ' + e.blockedURI)); });
  await add(t.page, [F('a.pdf'), F('b.pdf')]);
  let st = await state(t.page);
  check('dwa pliki: 9 stron w jednej kolejności, z oznaczeniem pliku', st.tiles.length === 9 && order(st) === 'A1 A2 A3 A4 A5 B1 B2 B3 B4', order(st));
  check('lista plików pokazuje nazwy, liczbę stron i rozmiar', st.files.length === 2 && /a\.pdf pages: 5/.test(st.files[0]) && /b\.pdf pages: 4/.test(st.files[1]), st.files.join(' / '));
  check('opis strony dla czytnika ekranu', st.tiles[5].label === 'Page 6. From file B, b.pdf, page 1.', st.tiles[5].label);
  check('miniatury narysowane', await thumbs(t.page, 9));
  const p1 = await ink(t.page, 1, [0, 0, 1, 0.2]), p1b = await ink(t.page, 1, [0, 0.85, 0.5, 1]);
  check('miniatura pokazuje tekst (czcionka systemowa zamiast niedołączonej) i rysunek', p1.part > 0.002 && p1b.part > 0.1, `tekst ${p1.part.toFixed(4)}, prostokąt ${p1b.part.toFixed(3)}`);
  const sizes = await t.page.evaluate(() => [...document.getElementById('tool').shadowRoot.querySelectorAll('.pg img')].map((i) => i.naturalWidth + 'x' + i.naturalHeight));
  check('miniatury mają kształt stron (pionowa, obrócona, mała, przycięta)', sizes[0] === '339x480' && sizes[6] === '480x339' && sizes[7] === '360x480' && sizes[8] === '373x480', sizes.join(' '));
  st = await state(t.page);
  check('po rysowaniu nie zostaje żadne płótno', st.canvases === 0, String(st.canvases));
  const one = await save(t.page);
  const info = pdfinfo(one.path), k = kit(one.path);
  check('jeden plik: 9 stron w dobrej kolejności (pdftotext)', info.Pages === '9' && marks(one.path) === 'ALFA1 ALFA2 ALFA3 ALFA4 ALFA5 BETA1 BETA2 BETA3 BETA4', marks(one.path));
  check('nazwa z nazwy narzędzia, gdy plików jest kilka', one.name === 'handy-pdf.pdf', one.name);
  check('obrót zapisany w pliku zostaje (PDFKit)', k.pageList.map((p) => p.rotation).join(' ') === '0 0 0 0 0 0 90 0 270', k.pageList.map((p) => p.rotation).join(' '));
  check('wymiary i przycięcie stron zostają (PDFKit)', k.pageList[7].media.join(',') === '0,0,300,400' && k.pageList[8].media.join(',') === '0,0,842,595' && k.pageList[8].crop.join(',') === '50,50,450,350', JSON.stringify([k.pageList[7].media, k.pageList[8].media, k.pageList[8].crop]));
  check('nowy plik nie ma tytułu, autora, programu ani dat (pdfinfo, PDFKit)', !info.Title && !info.Author && !info.Producer && !info.Creator && !info.CreationDate && !info.ModDate && Object.keys(k.attributes).length === 0, JSON.stringify(k.attributes));
  check('w nowym pliku nie ma reklamy biblioteki', !inside(one.data).includes('pdf-lib') && !inside(one.data).includes('Hopding'));
  check('tyle obiektów stron, ile stron (nic nie zostało dociągnięte)', pageObjects(one.data) === 9, String(pageObjects(one.data)));
  check('tekst nie stał się obrazkiem: czcionka jest, obrazów nie ma', /Helvetica/.test(soft(path.join(BIN, 'pdffonts'), [one.path])) && soft(path.join(BIN, 'pdfimages'), ['-list', one.path]).trim().split('\n').length <= 2);
  const same = [1, 7, 9].every((n, i) => { const a = gray(n <= 5 ? F('a.pdf') : F('b.pdf'), n <= 5 ? n : n - 5), b = gray(one.path, n); return a.w === b.w && a.h === b.h && a.px.equals(b.px); });
  check('strony wyglądają identycznie jak w oryginale (obraz z popplera, punkt w punkt)', same);
  check('oryginały na dysku bez zmian', sha256(readFileSync(F('a.pdf'))) === sha256(textPdf('ALFA', 5)));
  check('podczas pracy nic nie zostało zablokowane przez zasady i nic nie wyszło do sieci', (await t.page.evaluate(() => window.__csp)).length === 0 && t.seen.requests.length === 0 && clean(t).length === 0 && dialogs.length === 0, JSON.stringify([await t.page.evaluate(() => window.__csp), t.seen.requests, clean(t)]).slice(0, 300));
  check('komunikat po zapisie', /Saved handy-pdf\.pdf: pages 9/.test((await state(t.page)).said), (await state(t.page)).said);
  await t.context.close();
});

section('Przestawianie: klawiatura, przyciski, mysz');
await T('przestawianie', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('a.pdf'), F('b.pdf')]);
  await pick(t.page, 1).focus();
  await t.page.keyboard.press('Alt+ArrowRight'); await t.page.keyboard.press('Alt+ArrowRight');
  let st = await state(t.page);
  check('Alt+strzałka przesuwa stronę, fokus idzie za nią', order(st) === 'A2 A3 A1 A4 A5 B1 B2 B3 B4' && st.focus === 'pick' && st.tiles[2].label.startsWith('Page 3.'), order(st) + ' ' + st.focus);
  await t.page.keyboard.press('ArrowRight'); await t.page.keyboard.press('Space'); await t.page.keyboard.press('ArrowRight'); await t.page.keyboard.press('Space');
  st = await state(t.page);
  check('strzałki chodzą po stronach, spacja zaznacza', st.tiles.filter((x) => x.sel).map((x) => x.no).join(',') === '4,5' && st.count === 'Selected: 2 of 9', st.count);
  await t.page.locator('#later').click(); await t.page.locator('#later').click();
  st = await state(t.page);
  check('„Przesuń dalej” przesuwa zaznaczone razem', order(st) === 'A2 A3 A1 B1 B2 A4 A5 B3 B4', order(st));
  await t.page.locator('#earlier').click();
  check('„Przesuń wcześniej” działa', order(await state(t.page)) === 'A2 A3 A1 B1 A4 A5 B2 B3 B4', order(await state(t.page)));
  // mysz: zaznaczone strony (A4, A5) przeciągnięte na początek
  const from = await t.page.locator('.pg').nth(4).locator('.sheet').boundingBox(), to = await t.page.locator('.pg').nth(0).boundingBox();
  await t.page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await t.page.mouse.down();
  await t.page.mouse.move(from.x + from.width / 2 - 30, from.y + from.height / 2, { steps: 3 }); await t.page.mouse.move(to.x + 10, to.y + 40, { steps: 8 });
  check('podczas przeciągania widać miejsce wstawienia', await t.page.locator('.mark').isVisible());
  await t.page.mouse.up();
  st = await state(t.page);
  check('przeciągnięcie myszą przenosi zaznaczone strony i nie zmienia zaznaczenia', order(st) === 'A4 A5 A2 A3 A1 B1 B2 B3 B4' && st.tiles.filter((x) => x.sel).length === 2, order(st));
  // jedna niezaznaczona strona przeciągnięta na koniec
  const f2 = await t.page.locator('.pg').nth(2).locator('.sheet').boundingBox(), t2 = await t.page.locator('.pg').nth(8).boundingBox();
  await t.page.mouse.move(f2.x + 30, f2.y + 30); await t.page.mouse.down(); await t.page.mouse.move(f2.x + 60, f2.y + 40, { steps: 3 }); await t.page.mouse.move(t2.x + t2.width - 8, t2.y + 40, { steps: 8 }); await t.page.mouse.up();
  check('przeciągnięcie jednej strony na koniec', order(await state(t.page)) === 'A4 A5 A3 A1 B1 B2 B3 B4 A2', order(await state(t.page)));
  await t.page.locator('.pg').nth(6).locator('.sheet').click();
  check('zwykłe kliknięcie w stronę zaznacza ją', (await state(t.page)).tiles[6].sel);
  for (let i = 0; i < 3; i++) await t.page.locator('#undo').click();
  check('„Cofnij” przywraca poprzednie kolejności krok po kroku', order(await state(t.page)) === 'A2 A3 A1 B1 B2 A4 A5 B3 B4', order(await state(t.page)));
  const res = await save(t.page);
  check('zapisany plik ma kolejność z ekranu (pdftotext)', marks(res.path) === 'ALFA2 ALFA3 ALFA1 BETA1 BETA2 ALFA4 ALFA5 BETA3 BETA4', marks(res.path));
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Obracanie');
await T('obracanie', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('a.pdf'), F('b.pdf'), F('packed.pdf')]);
  for (const n of [2, 7, 9, 10]) await pick(t.page, n).check({ force: true });
  await t.page.locator('#turnr').click();
  await pick(t.page, 2).uncheck({ force: true }); await pick(t.page, 7).uncheck({ force: true }); await pick(t.page, 9).uncheck({ force: true }); await pick(t.page, 10).uncheck({ force: true });
  await pick(t.page, 1).check({ force: true }); await t.page.locator('#turnl').click();
  await pick(t.page, 1).uncheck({ force: true }); await pick(t.page, 3).check({ force: true }); await t.page.locator('#turnr').click(); await t.page.locator('#turnr').click();
  const st = await state(t.page);
  check('miniatura obraca się od razu, a opis mówi o obrocie', st.tiles[1].turn === 'rotate(90deg)' && st.tiles[0].turn === 'rotate(270deg)' && st.tiles[2].turn === 'rotate(180deg)' && /Turned by 90°/.test(st.tiles[1].label), st.tiles.slice(0, 3).map((x) => x.turn).join(' '));
  const res = await save(t.page), k = kit(res.path), rot = k.pageList.map((p) => p.rotation);
  check('obrót: 0→270 w lewo, 0→90, 0→180 (PDFKit)', rot[0] === 270 && rot[1] === 90 && rot[2] === 180, rot.slice(0, 3).join(' '));
  check('obrót dodaje się do zapisanego w pliku: 90→180, 270→0 (PDFKit)', rot[6] === 180 && rot[8] === 0, rot[6] + ' ' + rot[8]);
  check('obrót odziedziczony z drzewa stron: 180→270, reszta 180 (PDFKit)', rot[9] === 270 && rot[10] === 180 && rot[20] === 180, rot.slice(9, 12).join(' '));
  const pi = soft(path.join(BIN, 'pdfinfo'), ['-f', '1', '-l', '10', res.path]);
  check('to samo mówi poppler', /Page\s+1 rot:\s+270/.test(pi) && /Page\s+7 rot:\s+180/.test(pi) && /Page\s+9 rot:\s+0/.test(pi) && /Page\s+10 rot:\s+270/.test(pi));
  check('obrót nie rusza wymiarów ani tekstu', k.pageList[8].media.join(',') === '0,0,842,595' && k.pageList[8].crop.join(',') === '50,50,450,350' && marks(res.path).startsWith('ALFA1 ALFA2 ALFA3'), marks(res.path).slice(0, 40));
  await t.context.close();
});

section('Usuwanie, cofanie, zaznaczanie zakresem');
await T('usuwanie', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('a.pdf'), F('b.pdf')]);
  const type = async (v) => { await t.page.locator('#range').fill(v); await t.page.locator('#rangego').click(); return state(t.page); };
  let st = await type('2-4, 8');
  check('zakres „2-4, 8” zaznacza cztery strony', st.tiles.filter((x) => x.sel).map((x) => x.no).join(',') === '2,3,4,8', st.count);
  st = await type('5–3;9 1');
  check('zakres z półpauzą, odwrócony, ze średnikiem i spacją', st.tiles.filter((x) => x.sel).map((x) => x.no).join(',') === '1,3,4,5,9', st.count);
  await t.page.locator('#range').fill('2, 40'); await t.page.locator('#rangego').click();
  check('zakres poza plikiem: jasny komunikat, zaznaczenie bez zmian', /There is no page 40\. The pages go from 1 to 9\./.test(await t.page.locator('.rangerow + .msg').innerText()) && (await state(t.page)).tiles.filter((x) => x.sel).length === 5, await t.page.locator('.rangerow + .msg').innerText());
  await t.page.locator('#range').fill('dwa'); await t.page.keyboard.press('Enter');
  check('zakres nie do zrozumienia: komunikat (Enter działa jak przycisk)', /I do not understand “dwa”/.test(await t.page.locator('.rangerow + .msg').innerText()));
  await type('2-3');
  await t.page.locator('#remove').click();
  st = await state(t.page);
  check('„Usuń” usuwa zaznaczone strony', order(st) === 'A1 A4 A5 B1 B2 B3 B4' && /pages: 3 of 5/.test(st.files[0]), order(st));
  await pick(t.page, 2).focus(); await t.page.keyboard.press('Delete');
  st = await state(t.page);
  check('Delete usuwa stronę z fokusem, fokus zostaje na liście', order(st) === 'A1 A5 B1 B2 B3 B4' && st.focus === 'pick', order(st) + ' ' + st.focus);
  await t.page.locator('.file').nth(1).locator('button').click();
  st = await state(t.page);
  check('usunięcie pliku zabiera jego strony i znika z listy', order(st) === 'A1 A5' && st.files.length === 1, order(st));
  await t.page.locator('#undo').click(); await t.page.locator('#undo').click(); await t.page.locator('#undo').click();
  st = await state(t.page);
  check('trzy razy „Cofnij”: wszystko wraca', order(st) === 'A1 A2 A3 A4 A5 B1 B2 B3 B4' && st.files.length === 2, order(st));
  check('miniatury po cofnięciu są na miejscu', await thumbs(t.page, 9));
  await t.page.locator('#all').click(); await t.page.locator('#remove').click();
  st = await state(t.page);
  check('po usunięciu wszystkiego: komunikat i nieaktywny zapis', st.tiles.length === 0 && await t.page.locator('#save').isDisabled() && await t.page.locator('.board > .msg').isVisible());
  await t.page.locator('#undo').click();
  await type('1, 9'); await mode(t.page, 'picked');
  st = await state(t.page);
  check('„tylko zaznaczone”: opis mówi, ile stron', /selected pages: 2/.test(st.sum), st.sum);
  const res = await save(t.page);
  check('„tylko zaznaczone”: w pliku są tylko te strony (pdftotext)', marks(res.path) === 'ALFA1 BETA4', marks(res.path));
  await t.page.locator('#none').click();
  check('bez zaznaczenia zapis „tylko zaznaczone” jest wyłączony z wyjaśnieniem', await t.page.locator('#save').isDisabled() && /Select the pages you want first/.test((await state(t.page)).sum));
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Podziały i ZIP');
await T('podziały', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('a.pdf'), F('b.pdf')]);
  await mode(t.page, 'marks');
  check('bez znaków podziału: podpowiedź', /Mark where to split/.test((await state(t.page)).sum));
  await t.page.locator('.pg').nth(1).locator('.cut').click(); await t.page.locator('.pg').nth(4).locator('.cut').click();
  let st = await state(t.page);
  check('znaki podziału: trzy pliki, strony pokazują, do którego trafią', /Files: 3\. Pages 1–2, 3–5, 6–9/.test(st.sum) && st.tiles.map((x) => x.part).join('') === '→ 1→ 1→ 2→ 2→ 2→ 3→ 3→ 3→ 3' && st.tiles[1].cut, st.sum);
  check('ostatnia strona nie ma przycisku podziału', !(await t.page.locator('.pg').nth(8).locator('.cut').isVisible()));
  await t.page.locator('#name').fill('Umowa / część: „ważna”?.pdf');
  const z = await save(t.page), u = unzip(z.path);
  check('kilka plików: jeden ZIP, sprawny (unzip, zipfile), nazwa oczyszczona z niedozwolonych znaków', z.name === 'Umowa część „ważna”.zip' && u.ok && u.names.join('|') === 'Umowa część „ważna”-1.pdf|Umowa część „ważna”-2.pdf|Umowa część „ważna”-3.pdf', z.name + ' ' + u.names.join('|'));
  check('podział w zaznaczonych miejscach: każda część ma swoje strony (pdftotext)', u.names.map((n) => marks(path.join(u.dir, n))).join(' / ') === 'ALFA1 ALFA2 / ALFA3 ALFA4 ALFA5 / BETA1 BETA2 BETA3 BETA4', u.names.map((n) => marks(path.join(u.dir, n))).join(' / '));
  check('każda część to poprawny PDF z tyloma obiektami stron, ile stron', u.names.every((n, i) => pdfinfo(path.join(u.dir, n)).Pages === ['2', '3', '4'][i] && pageObjects(readFileSync(path.join(u.dir, n))) === [2, 3, 4][i]));
  await t.page.locator('#name').fill('');
  await mode(t.page, 'every'); await t.page.locator('#every').fill('4');
  st = await state(t.page);
  check('podział co 4 strony: trzy pliki', /Files: 3\. Pages 1–4, 5–8, 9/.test(st.sum), st.sum);
  const z2 = await save(t.page), u2 = unzip(z2.path);
  check('podział co N: części 4+4+1 w dobrej kolejności (pdftotext)', u2.ok && u2.names.join('|') === 'handy-pdf-1.pdf|handy-pdf-2.pdf|handy-pdf-3.pdf' && u2.names.map((n) => marks(path.join(u2.dir, n))).join(' / ') === 'ALFA1 ALFA2 ALFA3 ALFA4 / ALFA5 BETA1 BETA2 BETA3 / BETA4', u2.names.map((n) => marks(path.join(u2.dir, n))).join(' / '));
  await t.page.locator('#every').fill('1');
  const z3 = await save(t.page), u3 = unzip(z3.path);
  check('podział co 1 stronę: dziewięć plików', u3.ok && u3.names.length === 9 && pdfinfo(path.join(u3.dir, u3.names[8])).Pages === '1' && marks(path.join(u3.dir, u3.names[6])) === 'BETA2');
  await mode(t.page, 'one');
  check('po powrocie do „jeden plik” przyciski podziału znikają', await t.page.locator('.cut:visible').count() === 0);
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Polskie nazwy, osadzona czcionka, ten sam plik dwa razy, PDF 1.5+');
await T('nazwy', async () => {
  const t = await open(FILE, { lang: 'pl' });
  const pl = F('Zażółć gęślą jaźń — umowa nr 7.pdf');
  await add(t.page, [pl]);
  let st = await state(t.page);
  check('polska nazwa pliku na liście i w opisie strony', st.files[0].includes('Zażółć gęślą jaźń — umowa nr 7.pdf') && st.tiles[0].label === 'Strona 1. Z pliku A, Zażółć gęślą jaźń — umowa nr 7.pdf, strona 1.', st.tiles[0].label);
  await mode(t.page, 'every'); await t.page.locator('#every').fill('2');
  const z = await save(t.page), u = unzip(z.path);
  check('polskie litery w nazwie ZIP i w nazwach w środku', z.name === 'Zażółć gęślą jaźń — umowa nr 7-strony.zip' && u.ok && u.names.join('|') === 'Zażółć gęślą jaźń — umowa nr 7-strony-1.pdf|Zażółć gęślą jaźń — umowa nr 7-strony-2.pdf', z.name + ' ' + u.names.join('|'));
  await t.context.close();

  const e = await open(FILE, { lang: 'en' });
  await add(e.page, [F('czcionka.pdf'), F('a.pdf'), F('a.pdf'), F('packed.pdf')]);
  st = await state(e.page);
  check('ten sam plik dwa razy: dwa osobne wpisy z własnymi oznaczeniami', st.files.length === 4 && order(st).startsWith('A1 A2 A3 B1 B2 B3 B4 B5 C1 C2 C3 C4 C5 D1'), order(st).slice(0, 60));
  check('miniatura strony z osadzoną czcionką pokazuje tekst', await thumbs(e.page, 12) && (await ink(e.page, 1, [0.05, 0.05, 0.9, 0.14])).part > 0.01);
  await pick(e.page, 2).check({ force: true }); await e.page.locator('#later').click();
  const res = await save(e.page), tx = texts(res.path);
  check('tekst z polskimi literami dalej da się wyszukać (pdftotext, PDFKit)', tx[0] === 'Zażółć gęślą jaźń 1' && tx[1] === 'Zażółć gęślą jaźń 3' && tx[2] === 'Zażółć gęślą jaźń 2' && kit(res.path).pageList[2].text.includes('Zażółć gęślą jaźń 2'), tx.slice(0, 3).join(' | '));
  const fontsA = soft(path.join(BIN, 'pdffonts'), [F('czcionka.pdf')]).split('\n').slice(2).map((l) => l.split(/\s+/)[0]).filter(Boolean).sort().join(','), fontsB = soft(path.join(BIN, 'pdffonts'), ['-l', '3', res.path]).split('\n').slice(2).map((l) => l.split(/\s+/)[0]).filter(Boolean).sort().join(',');
  check('osadzona czcionka jest ta sama co w oryginale (pdffonts)', fontsA.length > 0 && fontsA === fontsB, fontsA + ' / ' + fontsB);
  const a = gray(F('czcionka.pdf'), 3, 50), b = gray(res.path, 2, 50);
  check('strona z osadzoną czcionką wygląda identycznie (poppler, punkt w punkt)', a.px.equals(b.px));
  check('ten sam plik dwa razy i PDF 1.5+ ze strumieniami obiektów: komplet stron (pdftotext)', marks(res.path) === '?? ?? ?? ALFA1 ALFA2 ALFA3 ALFA4 ALFA5 ALFA1 ALFA2 ALFA3 ALFA4 ALFA5 PACK1 PACK2 PACK3 PACK4 PACK5 PACK6 PACK7 PACK8 PACK9 PACK10 PACK11 PACK12', marks(res.path));
  check('tyle obiektów stron, ile stron', pageObjects(res.data) === 25, String(pageObjects(res.data)));
  check('bez błędów strony', clean(e).length === 0, clean(e).join(' | ').slice(0, 300));
  await e.context.close();
});

section('Pliki, których nie da się otworzyć');
await T('złe pliki', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('pusty.pdf'), F('obrazek.pdf'), F('tekst.pdf'), F('smieci.pdf'), F('haslo-uzytkownika.pdf'), F('haslo-wlasciciela.pdf'), F('za-duzy.pdf'), F('toomany.pdf')]);
  let st = await state(t.page);
  const why = (n) => (st.issues.find((x) => x.startsWith(n)) || '');
  check('same złe pliki: nic nie dodano, narzędzie zostaje na ekranie startowym', st.tiles.length === 0 && await t.page.locator('.start').isVisible() && st.issues.length === 8, String(st.issues.length));
  check('plik pusty', /pusty\.pdf: This file is empty/.test(why('pusty')), why('pusty'));
  check('obrazek z końcówką .pdf', /obrazek\.pdf: This is not a PDF file/.test(why('obrazek')), why('obrazek'));
  check('tekst z końcówką .pdf', /tekst\.pdf: This is not a PDF file/.test(why('tekst')), why('tekst'));
  check('plik uszkodzony (śmieci po nagłówku)', /smieci\.pdf: This file is damaged/.test(why('smieci')), why('smieci'));
  check('plik z hasłem do otwarcia: uczciwa odmowa', /haslo-uzytkownika\.pdf: This file needs a password to open\. This tool does not open such files/.test(why('haslo-uz')), why('haslo-uz'));
  check('plik z samym hasłem właściciela: uczciwa odmowa, bez zdejmowania zabezpieczeń', /haslo-wlasciciela\.pdf: This file is protected by its author/.test(why('haslo-wl')), why('haslo-wl'));
  check('plik za duży: odmowa od razu, bez czytania', /za-duzy\.pdf: This file is too big for this tool: 300 MB at most/.test(why('za-duzy')), why('za-duzy'));
  check('za dużo stron', /toomany\.pdf: Not added: 5000 pages at most/.test(why('toomany')), why('toomany'));
  check('niezależnie: poppler potwierdza, że oba pliki z hasłem są zaszyfrowane', /Incorrect password/.test(soft(path.join(BIN, 'pdfinfo'), [F('haslo-uzytkownika.pdf')])) && /^yes/.test(pdfinfo(F('haslo-wlasciciela.pdf')).Encrypted || ''));
  await add(t.page, [F('haslo-uzytkownika.pdf'), F('a.pdf'), F('smieci.pdf')]);
  st = await state(t.page);
  check('zły plik obok dobrego: dobry dodany, o złych wiadomo', st.tiles.length === 5 && st.issues.length === 2, st.issues.join(' / ').slice(0, 200));
  // urwany plik: albo uczciwa odmowa, albo poprawny wynik. Nigdy zepsuty plik po cichu.
  await add(t.page, [F('urwany.pdf')]);
  st = await state(t.page);
  if (st.tiles.length === 5) check('plik urwany w połowie: odmowa przy dodawaniu', /urwany\.pdf/.test(st.issues.join(' ')), st.issues.join(' '));
  else {
    await t.page.locator('#save').click();
    await t.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelector('.said').textContent.length > 0, null, { timeout: 30000 });
    st = await state(t.page);
    check('plik urwany w połowie: podgląd go otworzył, ale zapis uczciwie odmawia i mówi, o który plik chodzi', /“urwany\.pdf” is built in an unusual way.*Nothing was saved/.test(st.said), st.said);
  }
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();

  // plik, który zniknął z dysku po dodaniu
  const gone = path.join(fx, 'zniknie.pdf'); copyFileSync(F('a.pdf'), gone);
  const g = await open(FILE, { lang: 'en' });
  await add(g.page, [gone]); unlinkSync(gone);
  await g.page.locator('#save').click();
  await g.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelector('.said').textContent.length > 0, null, { timeout: 30000 });
  check('plik usunięty z dysku przed zapisem: jasny komunikat, nic nie zapisano', /“zniknie\.pdf” could not be read again from the disk/.test((await state(g.page)).said), (await state(g.page)).said);
  await g.context.close();
});

section('Co ginie przy łączeniu (sprawdzone na plikach z podpisem, formularzem, zakładkami, linkami, skryptami…)');
await T('co ginie', async () => {
  const src = F('all.pdf'), si = pdfinfo(src), sk = kit(src);
  check('plik wyjściowy ma to wszystko naprawdę (poppler, PDFKit)', si.Form === 'AcroForm' && si.JavaScript === 'yes' && si.Tagged === 'yes' && sk.outline.length === 2 && /1 embedded files/.test(soft(path.join(BIN, 'pdfdetach'), ['-list', src])) && /Signature #1/.test(soft(path.join(BIN, 'pdfsig'), [src])) && sk.pageList[0].label === 'i' && sk.attributes.Title === 'Tajny tytul');
  const t = await open(FILE, { lang: 'en' });
  const dialogs = [], logs = []; t.page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); }); t.page.on('console', (m) => logs.push(m.text()));
  await add(t.page, [src, F('sig.pdf'), F('form.pdf'), F('a.pdf')]);
  let st = await state(t.page);
  const f0 = st.files[0];
  check('ostrzeżenia przy pliku: podpis, formularz, zakładki, załączniki, znaczniki, skrypty', /Signed electronically/.test(f0) && /Has a form/.test(f0) && /Has bookmarks/.test(f0) && /Has files attached/.test(f0) && /screen readers/.test(f0) && /Has scripts/.test(f0), f0.slice(0, 200));
  check('ostrzeżenie tylko tam, gdzie trzeba: podpis przy pliku z podpisem, formularz przy formularzu, nic przy zwykłym', /Signed electronically/.test(st.files[1]) && !/Has bookmarks/.test(st.files[1]) && /Has a form/.test(st.files[2]) && !/Signed/.test(st.files[2]) && !/Has |Signed/.test(st.files[3]), st.files.slice(1).map((x) => x.slice(0, 60)).join(' / '));
  check('podpis i formularz są wyróżnione', await t.page.locator('.file').first().locator('.notes li.strong').count() === 2);
  check('skrypt z pliku nie uruchomił się przy otwieraniu ani rysowaniu', await thumbs(t.page, 13) && dialogs.length === 0 && !logs.some((l) => /HANDY/.test(l)), dialogs.concat(logs).join(' ').slice(0, 200));
  await t.page.locator('.lost summary').click();
  const lost = await t.page.locator('.lost').innerText();
  check('lista „co ginie” jest przy zapisie', /electronic signatures/.test(lost) && /form fields/.test(lost) && /bookmarks/.test(lost) && /links that jump/.test(lost) && /attached/.test(lost) && /screen readers/.test(lost) && /scripts/.test(lost) && /page labels/.test(lost) && /title, author/.test(lost));
  // wszystkie strony pliku „all”: linki między stronami powinny zostać
  await t.page.locator('#range').fill('1-4'); await t.page.locator('#rangego').click(); await mode(t.page, 'picked');
  const whole = await save(t.page), wi = pdfinfo(whole.path), wk = kit(whole.path), wtext = inside(whole.data);
  check('ginie: formularz przestaje być formularzem (poppler)', wi.Form === 'none', wi.Form);
  check('zostaje: to, co wpisano w pola, jest dalej widoczne (pdftotext, PDFKit)', texts(whole.path)[0].includes('FIELD-VALUE-JAN') && texts(whole.path)[3].includes('SHARED-VALUE') && wk.pageList[0].annotations.some((a) => a.value === 'FIELD-VALUE-JAN'));
  check('ginie: podpis elektroniczny (pdfsig nie widzi żadnego), zostaje tylko jego obraz', /does not contain any signatures/.test(soft(path.join(BIN, 'pdfsig'), [whole.path])) && !/ByteRange|adbe\.pkcs7/.test(wtext) && texts(whole.path)[0].includes('SIGNED-BY-JAN'), soft(path.join(BIN, 'pdfsig'), [whole.path]).slice(0, 120));
  check('ginie: zakładki (PDFKit)', wk.outline.length === 0);
  check('ginie: załączone pliki (pdfdetach)', /0 embedded files/.test(soft(path.join(BIN, 'pdfdetach'), ['-list', whole.path])) && !wtext.includes('HANDY-ATTACHMENT'));
  check('ginie: znaczniki dla czytników ekranu i język (poppler)', wi.Tagged === 'no' && !/StructTreeRoot|\/Lang/.test(wtext));
  check('ginie: własne numery stron (PDFKit)', wk.pageList[0].label === '1', wk.pageList[0].label);
  check('ginie: tytuł, autor i metadane XMP', !wi.Title && !wi.Author && !/Tajny|Zmyslony temat|TAJNY-TYTUL-XMP|Fikcyjny/.test(wtext));
  check('skrypty nie są kopiowane: dokumentu, strony ani pola (pdfinfo -js i przegląd całego pliku)', wi.JavaScript === 'no' && soft(path.join(BIN, 'pdfinfo'), ['-js', whole.path]).trim() === '' && !/JavaScript|app\.alert|HANDY-/.test(wtext));
  const links = wk.pageList[0].annotations.filter((a) => a.type === 'Link');
  check('zostaje: odnośnik do strony internetowej (PDFKit, poppler)', links.some((a) => a.url === 'https://example.com/handy-link') && /handy-link/.test(soft(path.join(BIN, 'pdfinfo'), ['-url', whole.path])));
  check('zostają: odnośniki do stron, które są w tym samym nowym pliku, i prowadzą do właściwych stron (PDFKit)', links.filter((a) => a.goto !== undefined).map((a) => a.goto).sort().join(',') === '2,3,3', JSON.stringify(links));
  check('zostaje: odnośnik do nazwanego miejsca, jeśli ta strona jest w pliku', links.length === 4, String(links.length));
  check('tyle obiektów stron, ile stron', pageObjects(whole.data) === 4, String(pageObjects(whole.data)));
  // warstwa wyłączona w oryginale ma zostać wyłączona
  const band = (f, p) => dark(gray(f, p, 30), 14, 52, 110, 64);
  check('próba kontrolna: włączona warstwa jest widoczna na obrazie strony, wyłączona nie (poppler)', band(F('shown.pdf'), 1) > 20 && band(src, 1) === 0, band(F('shown.pdf'), 1) + ' / ' + band(src, 1));
  check('zostaje: wyłączona warstwa jest dalej wyłączona (poppler)', band(whole.path, 1) === 0 && wtext.includes('HIDDEN-LAYER-TEXT') && /\/OCProperties/.test(wtext) && /\/OFF\s*\[/.test(wtext), String(band(whole.path, 1)));
  // tylko strony 1 i 2: linki do stron 3 i 4 muszą zniknąć, a tamte strony nie mogą zostać dociągnięte
  await t.page.locator('#range').fill('1-2'); await t.page.locator('#rangego').click();
  const part = await save(t.page), pk = kit(part.path);
  check('ginie: odnośnik do strony, której nie ma w nowym pliku; nic nie jest dociągane po cichu', pk.pages === 2 && pageObjects(part.data) === 2 && pk.pageList[0].annotations.filter((a) => a.type === 'Link').length === 1 && !inside(part.data).includes('FULL page 4'), JSON.stringify(pk.pageList[0].annotations).slice(0, 200));
  // dwa pliki z warstwami i formularzami razem
  await t.page.locator('#all').click(); await mode(t.page, 'one');
  const both = await save(t.page);
  check('wszystkie cztery pliki razem: 13 stron, poprawny PDF, bez skryptów i podpisów', pdfinfo(both.path).Pages === '13' && pageObjects(both.data) === 13 && pdfinfo(both.path).JavaScript === 'no' && /does not contain any signatures/.test(soft(path.join(BIN, 'pdfsig'), [both.path])));
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Usunięta strona nie zostawia po sobie niczego');
await T('nic nie zostaje', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('tied.pdf')]); await t.page.locator('#range').fill('1'); await t.page.locator('#rangego').click(); await mode(t.page, 'picked');
  const one = await save(t.page), x = inside(one.data), k = kit(one.path);
  check('próba kontrolna: oryginał ma wszystkie ukryte rzeczy', ['REMOVED-VALUE', 'REMOVED-LOOK', 'NOTE-REMOVED', 'LAYER-TWO', 'PAGE-XMP', 'PICTURE-XMP', 'PIECE-SECRET', 'CONFIG-SECRET'].every((s) => inside(readFileSync(F('tied.pdf'))).includes(s)));
  check('pole, notatka i warstwa z usuniętej strony nie trafiają do nowego pliku', !/REMOVED-VALUE|REMOVED-LOOK|NOTE-REMOVED|LAYER-TWO/.test(x), (x.match(/[A-Z-]*SECRET/g) || []).join());
  check('zapiski programów przy stronie, obrazie i warstwach nie trafiają do nowego pliku', !/SECRET/.test(x), (x.match(/[A-Z-]*SECRET/g) || []).join());
  check('zostaje to, co jest na zachowanej stronie: pole, notatka i jej okienko, warstwa', texts(one.path)[0].includes('KEPT-VALUE') && x.includes('NOTE-KEPT') && x.includes('LAYER-ONE') && /Popup/.test(x) && texts(one.path)[0].includes('on layer TIED one'));
  check('niebezpieczne odnośniki znikają, zwykły i ten do tej samej strony zostają', !/javascript|GoToR|serwer|Rendition|SubmitForm|collect|app\.beep/i.test(x) && k.pageList[0].annotations.filter((a) => a.type === 'Link').length === 2, JSON.stringify(k.pageList[0].annotations).slice(0, 300));
  check('pole ma zapisany wygląd: bez ostrzeżenia po zapisie', !/Check the form/.test((await state(t.page)).said));
  await t.page.locator('#all').click(); const two = await save(t.page), l2 = kit(two.path).pageList[0].annotations.filter((a) => a.type === 'Link');
  check('cały plik: oba nazwane miejsca prowadzą do właściwych stron', l2.map((a) => a.goto).filter((g) => g !== undefined).sort().join() === '0,1' || l2.map((a) => a.goto).filter((g) => g !== undefined).sort().join() === '1,2', JSON.stringify(l2));
  check('cały plik: warstwa wyłączona zasadą „wszystkie wyłączone” dalej jest wyłączona', /\/OFF\s*\[\s*\d+ 0 R\s*\]/.test(inside(two.data)));
  check('jest przycisk ponownego zapisu z nazwą pliku', await t.page.locator('#again').isVisible());
  const [again] = await Promise.all([t.page.waitForEvent('download'), t.page.locator('#again').click()]); check('ponowny zapis daje ten sam plik', readFileSync(await again.path()).equals(two.data));
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300)); await t.context.close();
  for (const f of ['nopicture.pdf', 'stale.pdf']) { const u = await open(FILE, { lang: 'en' }); await add(u.page, [F(f)]); await save(u.page); check('pole bez zapisanego albo z nieaktualnym wyglądem: ostrzeżenie po zapisie: ' + f, /Check the form fields: in \d/.test((await state(u.page)).said), (await state(u.page)).said); await u.context.close(); }
  const d = await open(FILE, { lang: 'en' }); await add(d.page, [F('double.pdf')]); await d.page.locator('#save').click();
  await d.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelector('.said').textContent.length > 0, null, { timeout: 30000 });
  check('plik, który dwa programy czytają różnie: odmowa zamiast cichej podmiany strony', /built in an unusual way/.test((await state(d.page)).said), (await state(d.page)).said); await d.context.close();
  const v = await open(FILE, { lang: 'en' }); await add(v.page, [F('all.pdf')]); await v.page.locator('.pick').first().focus();
  check('klawisz Tab zatrzymuje się na jednej stronie, nie na każdej', await v.page.evaluate(() => document.getElementById('tool').shadowRoot.querySelectorAll('.pick[tabindex="0"]').length) === 1);
  await v.page.keyboard.press('ArrowRight'); await v.page.keyboard.press('ArrowRight');
  check('strzałki przenoszą to miejsce', await v.page.evaluate(() => { const r = document.getElementById('tool').shadowRoot; return [...r.querySelectorAll('.pick')].indexOf(r.querySelector('.pick[tabindex="0"]')) === 2 && r.activeElement === r.querySelector('.pick[tabindex="0"]'); }));
  await v.context.close();
});

section('Duży plik: 500 stron');
await T('500 stron', async () => {
  const t = await open(FILE, { lang: 'en' });
  await t.page.evaluate(() => { window.__gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); if (n - last > window.__gap) window.__gap = n - last; last = n; }, 10); });
  const t0 = Date.now();
  await add(t.page, [F('big.pdf')]);
  const opened = Date.now() - t0;
  let st = await state(t.page);
  check('500 stron na liście', st.tiles.length === 500, `${opened} ms`);
  await sleep(2500);
  st = await state(t.page);
  const drawn = st.tiles.filter((x) => x.img).length;
  check('rysowane są tylko strony w pobliżu widoku', drawn >= 8 && drawn <= 80 && !st.tiles[499].img, String(drawn));
  await t.page.evaluate(() => { const l = document.getElementById('tool').shadowRoot.querySelector('.pages'); l.scrollTop = l.scrollHeight; });
  await t.page.waitForFunction(() => !!document.getElementById('tool').shadowRoot.querySelectorAll('.pg img')[499].getAttribute('src'), null, { timeout: 20000 }).catch(() => {});
  st = await state(t.page);
  check('po przewinięciu rysuje się koniec listy, bez rysowania środka', st.tiles[499].img && !st.tiles[250].img && st.canvases === 0, String(st.tiles.filter((x) => x.img).length));
  await t.page.locator('#range').fill('2-499'); await t.page.locator('#rangego').click();
  await t.page.evaluate(() => { window.__gap = 0; });
  const t1 = Date.now(); await t.page.locator('#later').click(); const moved = Date.now() - t1;
  check('przesunięcie 498 stron naraz', order(await state(t.page)).startsWith('A1 A500 A2 A3'), `${moved} ms`);
  await t.page.locator('#undo').click();
  await t.page.evaluate(() => { window.__gap = 0; });
  const t2 = Date.now(); const res = await save(t.page); const took = Date.now() - t2;
  const gap = await t.page.evaluate(() => window.__gap);
  const tx = texts(res.path);
  check('zapis 500 stron: komplet i kolejność (pdfinfo, pdftotext)', pdfinfo(res.path).Pages === '500' && tx.length === 500 && tx[0] === 'BIG page 1 of 500' && tx[249] === 'BIG page 250 of 500' && tx[499] === 'BIG page 500 of 500' && pageObjects(res.data) === 500, `${took} ms, ${res.data.length} B`);
  check('podczas zapisu strona nie zamiera na dłużej niż 2 s', gap < 2000, `najdłuższa przerwa ${Math.round(gap)} ms`);
  await mode(t.page, 'every'); await t.page.locator('#every').fill('100');
  const z = await save(t.page), u = unzip(z.path);
  check('podział 500 stron co 100: pięć plików po 100 stron', u.ok && u.names.length === 5 && u.names.every((n) => pdfinfo(path.join(u.dir, n)).Pages === '100') && texts(path.join(u.dir, u.names[4]))[99] === 'BIG page 500 of 500', u.names.join(' '));
  // przerwanie w trakcie
  await add(t.page, [F('big.pdf'), F('big.pdf'), F('big.pdf')]);
  await t.page.locator('#every').fill('1');
  let got = false; const wait = t.page.waitForEvent('download', { timeout: 6000 }).then(() => { got = true; }, () => {});
  await t.page.locator('#save').click();
  await t.page.locator('#stop').waitFor({ state: 'visible', timeout: 5000 });
  const bar = await t.page.locator('.busy progress').isVisible();
  await t.page.locator('#stop').click({ timeout: 5000 });
  await t.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelector('.busy').hidden, null, { timeout: 30000 });
  await wait;
  st = await state(t.page);
  check('zapis można przerwać: widać postęp, po „Przerwij” nic się nie zapisuje', bar && !got && /Stopped\. Nothing was saved/.test(st.said), st.said);
  check('po przerwaniu narzędzie działa dalej', await t.page.locator('#save').isEnabled() && st.tiles.length === 2000);
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Obraz JPEG 2000 w podglądzie, przeciąganie plików, ostrzejszy nagłówek serwera');
await T('jpx i serwer', async () => {
  const t = await open(FILE, { lang: 'en' });
  // plik upuszczony na narzędzie
  await t.page.evaluate(async (b64) => {
    const r = document.getElementById('tool').shadowRoot, bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bytes], 'upuszczony.pdf', { type: 'application/pdf' }));
    r.querySelector('.zone').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, readFileSync(F('a.pdf')).toString('base64'));
  await t.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelectorAll('.pg').length === 5, null, { timeout: 20000 });
  check('plik upuszczony na narzędzie zostaje dodany', (await state(t.page)).files[0].includes('upuszczony.pdf'));
  if (hasJpx) {
    await add(t.page, [F('jpx.pdf')]);
    await thumbs(t.page, 6);
    const px = await ink(t.page, 6, [0.25, 0.25, 0.75, 0.6]);
    check('obraz JPEG 2000 jest narysowany w podglądzie (dekoder wasm działa przy zasadach z pliku)', px.red > 0.5, JSON.stringify(px));
    const res = await save(t.page);
    check('obraz JPEG 2000 jest w nowym pliku nietknięty (pdfimages)', /jpx/.test(soft(path.join(BIN, 'pdfimages'), ['-list', res.path])) && gray(F('jpx.pdf'), 1).px.equals(gray(res.path, 6).px));
  }
  check('bez błędów strony', clean(t).length === 0 && t.seen.requests.length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();

  const strict = /^Content-Security-Policy: (.*)$/m.exec(readFileSync(path.join(ROOT, 'pdf', 'csp-header.txt'), 'utf8'))[1];
  check('ostrzejszy nagłówek: tylko skróty, wasm i wątek z blob:', /script-src 'sha256-[^']+' 'wasm-unsafe-eval'; style-src 'sha256-[^']+'; img-src data: blob:; worker-src blob:; connect-src 'none'/.test(strict) && !/unsafe-inline|unsafe-eval'|\*/.test(strict.replace("'wasm-unsafe-eval'", '')), strict.replace(/sha256-[^']+/g, 'sha256-…'));
  for (const [name, csp] of [['nagłówek strony dla narzędzi', "frame-ancestors 'none'"], ['ostry nagłówek ze skrótami', strict]]) {
    const server = createServer((req, res) => { if (req.url === '/pdf/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp, 'x-content-type-options': 'nosniff' }); res.end(built); } else { res.writeHead(404); res.end(); } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const w = await open(FILE, { lang: 'en', url: `http://127.0.0.1:${server.address().port}/pdf/` });
    await w.page.evaluate(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.effectiveDirective + ' ' + e.blockedURI)); });
    await add(w.page, hasJpx ? [F('a.pdf'), F('czcionka.pdf'), F('jpx.pdf')] : [F('a.pdf'), F('czcionka.pdf')]);
    const n = hasJpx ? 9 : 8, okThumbs = await thumbs(w.page, n);
    const red = hasJpx ? (await ink(w.page, 9, [0.25, 0.25, 0.75, 0.6])).red : 1;
    const res = await save(w.page);
    const csps = await w.page.evaluate(() => window.__csp);
    check(`podane przez serwer (${name}): podgląd, dekoder wasm i zapis działają, nic nie jest blokowane, o nic nie pyta`, okThumbs && red > 0.5 && pdfinfo(res.path).Pages === String(n) && csps.length === 0 && w.seen.errors.length === 0 && w.seen.requests.filter((u) => !u.endsWith('/favicon.ico')).length === 0, JSON.stringify([okThumbs, red, csps, w.seen.errors, w.seen.requests]).slice(0, 400));
    await w.context.close(); await new Promise((r) => server.close(r));
  }
});

section('Kopia strony zapisana przez przeglądarkę');
await T('kopia', async () => {
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, [F('Zażółć gęślą jaźń — umowa nr 7.pdf'), F('czcionka.pdf')]);
  await thumbs(t.page, 6);
  const to = path.join(dir, 'zapisana-strona.html');
  const html = await savedAs(t.page, to);
  check('„Zapisz stronę jako” (strona internetowa): w kopii nie ma nazw plików, miniatur ani treści', !html.includes('Zażółć gęślą') && !html.includes('umowa nr 7') && !/="blob:/.test(html) && !html.includes('POLSKA page'));
  const c = await open(to, { lang: 'en' });
  let st = await state(c.page);
  check('taka kopia startuje czysto', st.tiles.length === 0 && await c.page.locator('.start').isVisible() && clean(c).length === 0, clean(c).join(' | ').slice(0, 200));
  await add(c.page, [F('a.pdf')]);
  const res = await save(c.page);
  check('taka kopia działa: dodaje plik, rysuje miniatury i zapisuje', await thumbs(c.page, 5) && pdfinfo(res.path).Pages === '5');
  await c.context.close();
  const mh = await savedMhtml(t.page);
  note('format „jeden plik” (MHTML): nazwy plików w kopii: ' + (mh.includes('umowa nr 7') ? 'TAK' : 'nie') + ', miniatury: ' + (/blob:|image\/jpeg/.test(mh) ? 'TAK' : 'nie') + ' (znane słabe miejsce, opisane w oknie „O narzędziu”)');
  await t.context.close();
});

section('Telefon: 390 px, palec');
await T('telefon', async () => {
  const t = await open(FILE, { lang: 'pl', width: 390, height: 844, touch: true });
  check('ekran startowy po polsku', (await t.page.locator('.start .btn').innerText()).includes('Wybierz pliki PDF'));
  await add(t.page, [F('a.pdf'), F('b.pdf')]);
  let st = await state(t.page);
  check('na telefonie strony są w dwóch kolumnach', await t.page.evaluate(() => { const p = document.getElementById('tool').shadowRoot.querySelectorAll('.pg'); return p[0].getBoundingClientRect().top === p[1].getBoundingClientRect().top && p[2].getBoundingClientRect().top > p[0].getBoundingClientRect().top; }));
  await t.page.locator('.pg').nth(0).locator('.sheet').tap();
  check('dotknięcie strony zaznacza ją', (await state(t.page)).tiles[0].sel && (await state(t.page)).count === 'Zaznaczone: 1 z 9');
  await t.page.locator('.pg').nth(0).locator('.sheet').tap();
  // przeciągnięcie palcem za uchwyt: strona 1 za stronę 4
  const cdp = await t.page.context().newCDPSession(t.page);
  const g = await t.page.locator('.pg').nth(0).locator('.grip').boundingBox(), d = await t.page.locator('.pg').nth(3).boundingBox();
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const sx = g.x + g.width / 2, sy = g.y + g.height / 2, ex = d.x + d.width - 10, ey = d.y + d.height / 2;
  await touch('touchStart', sx, sy);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', sx + (ex - sx) * i / 10, sy + (ey - sy) * i / 10); await sleep(20); }
  const markOn = await t.page.locator('.mark').isVisible();
  await touch('touchEnd', ex, ey); await sleep(150);
  st = await state(t.page);
  check('przeciągnięcie palcem za uchwyt przenosi stronę', markOn && order(st) === 'A2 A3 A4 A1 A5 B1 B2 B3 B4', order(st));
  check('przeciągnięcie palcem nie zaznacza strony przy okazji', st.tiles.every((x) => !x.sel));
  await t.page.locator('.pg').nth(1).locator('.sheet').tap(); await t.page.locator('#turnr').tap();
  const res = await save(t.page);
  check('na telefonie: obrót i zapis (PDFKit, pdftotext)', kit(res.path).pageList[1].rotation === 90 && marks(res.path) === 'ALFA2 ALFA3 ALFA4 ALFA1 ALFA5 BETA1 BETA2 BETA3 BETA4' && res.name === 'handy-pdf.pdf', marks(res.path));
  const about = await t.page.evaluate(() => { document.getElementById('tool').shadowRoot.getElementById('about').click(); return document.getElementById('tool').shadowRoot.querySelector('dialog.about').innerText; });
  check('telefon ma niższe limity i mówi o nich', /150 MB na jeden plik, 300 MB na wszystkie pliki razem, 2000 stron/.test(about), (/Limity:[^\n]*/.exec(about) || [''])[0]);
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

section('Język polski i sama klawiatura');
await T('klawiatura', async () => {
  const t = await open(FILE, { lang: 'pl' });
  await t.page.keyboard.press('Tab'); await t.page.keyboard.press('Tab'); await t.page.keyboard.press('Tab'); await t.page.keyboard.press('Tab');
  check('Tab dochodzi do przycisku wyboru plików', await t.page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.textContent) === 'Wybierz pliki PDF');
  const [chooser] = await Promise.all([t.page.waitForEvent('filechooser', { timeout: 25000 }), t.page.keyboard.press('Enter')]);
  await chooser.setFiles([F('a.pdf'), F('sig.pdf')]);
  await t.page.waitForFunction(() => document.getElementById('tool').shadowRoot.querySelectorAll('.pg').length === 7, null, { timeout: 20000 });
  let st = await state(t.page);
  check('ostrzeżenie o podpisie po polsku', /Podpisany elektronicznie\. W nowym pliku podpisu nie będzie/.test(st.files[1]), st.files[1].slice(0, 120));
  // Tab do pierwszej strony, potem wszystko z klawiatury
  for (let i = 0; i < 40; i++) { await t.page.keyboard.press('Tab'); if (await t.page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.classList.contains('pick'))) break; }
  check('Tab dochodzi do pierwszej strony', (await state(t.page)).focus === 'pick');
  await t.page.keyboard.press('Space'); await t.page.keyboard.press('End'); await t.page.keyboard.press('Space');
  await t.page.keyboard.press('Home'); await t.page.keyboard.press('Alt+ArrowDown');
  st = await state(t.page);
  check('klawiatura: zaznaczenie, Home i End, przesunięcie zaznaczonych', order(st) === 'A2 A1 A3 A4 A5 B1 B2' && st.count === 'Zaznaczone: 2 z 7', order(st) + ' ' + st.count);
  await t.page.locator('#turnl').focus(); await t.page.keyboard.press('Enter');
  await t.page.locator('#save').focus();
  const res = await grab(t.page, () => t.page.keyboard.press('Enter'), out);
  st = await state(t.page);
  check('klawiatura: obrót i zapis; komunikat po polsku', kit(res.path).pageList[1].rotation === 270 && /Zapisano handy-pdf\.pdf: strony 7/.test(st.said), st.said);
  const txt = await t.page.evaluate(() => document.getElementById('tool').shadowRoot.querySelector('main').innerText);
  check('po polsku nie zostają angielskie napisy na ekranie', !/\b(Select|Save|Undo|Remove|pages|Files|Turn|Move|Split)\b/.test(txt.replace(/handy-pdf|a\.pdf|sig\.pdf/g, '')), (txt.match(/\b(Select|Save|Undo|Remove|pages|Files|Turn|Move|Split)\b[^\n]*/) || [''])[0]);
  await t.page.locator('#lang').click();
  st = await state(t.page);
  check('zmiana języka w trakcie pracy niczego nie gubi', order(st) === 'A2 A1 A3 A4 A5 B1 B2' && st.count === 'Selected: 2 of 7' && await thumbs(t.page, 7) && st.tiles[1].turn === 'rotate(270deg)', order(st) + ' ' + st.count);
  check('bez błędów strony', clean(t).length === 0, clean(t).join(' | ').slice(0, 300));
  await t.context.close();
});

await looks(FILE, 'pdf', async (page, v) => {
  await add(page, [F('a.pdf'), F('all.pdf'), F('haslo-uzytkownika.pdf')]);
  await thumbs(page, 9);
  await page.locator('.pg').nth(1).locator('.pick').check({ force: true });
  await page.locator('#turnr').click();
  await mode(page, 'marks');
  await page.locator('.pg').nth(2).locator('.cut').click();
  await page.locator('.lost summary').click();
});

await done();
