// Test narzędzia „Handy Shrink”. Uruchom: node photos/test.mjs (najpierw node build.mjs photos).
// Pliki testowe powstają tutaj: obrazy rysuje przeglądarka (kolorowe prostokąty), a dane EXIF, XMP i komentarze
// są dopisywane ręcznie, bajt po bajcie. Nie ma tu żadnych prawdziwych zdjęć ani prawdziwych miejsc.
// Wynik sprawdzają niezależne narzędzia: własny czytnik nagłówków w tym pliku, systemowe `sips`, `file` i `unzip`.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, savedMhtml, tmpDir, sleep, grab, sha256 } from '../test/lib.mjs';

const FILE = path.join(ROOT, 'photos', 'photos.html');
const dir = tmpDir('photos');
const src = path.join(dir, 'oryginaly'); mkdirSync(src);
const out = path.join(dir, 'kopie'); mkdirSync(out);

/* ---- pliki testowe ---- */
const le16 = (n) => [n & 255, (n >> 8) & 255], le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255], be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const asc = (s) => [...Buffer.from(s + '\0', 'latin1')];
/** Blok EXIF (TIFF, little-endian) z obrotem, opisem, nazwą aparatu i położeniem GPS. Wszystko zmyślone. */
function exif(orientation) {
  const ifd0 = [{ tag: 0x010E, type: 2, val: asc('SECRET-DESCRIPTION-MARKER') }, { tag: 0x010F, type: 2, val: asc('Examplecam') }, { tag: 0x0112, type: 3, val: le16(orientation), n: 1 }, { tag: 0x8825, type: 4, val: null, n: 1 }];
  const rat = (list) => list.flatMap(([a, b]) => [...le32(a), ...le32(b)]);
  const gps = [{ tag: 1, type: 2, val: asc('N') }, { tag: 2, type: 5, val: rat([[12, 1], [20, 1], [42, 1]]), n: 3 }, { tag: 3, type: 2, val: asc('E') }, { tag: 4, type: 5, val: rat([[67, 1], [53, 1], [24, 1]]), n: 3 }];
  const size = (ifd) => 2 + 12 * ifd.length + 4, at0 = 8, atG = at0 + size(ifd0);
  let data = [], dataAt = atG + size(gps);
  const pack = (ifd) => { const o = [...le16(ifd.length)]; for (const e of ifd) { const n = e.n ?? e.val.length; let v = e.val; if (v.length > 4) { const off = dataAt + data.length; data.push(...v); if (data.length % 2) data.push(0); v = le32(off); } o.push(...le16(e.tag), ...le16(e.type), ...le32(n), ...v, ...Array(4 - v.length).fill(0)); } o.push(0, 0, 0, 0); return o; };
  ifd0[3].val = le32(atG);
  const a = pack(ifd0), g = pack(gps);
  const tiff = [0x49, 0x49, 0x2A, 0, ...le32(at0), ...a, ...g, ...data];
  const body = [...Buffer.from('Exif\0\0', 'latin1'), ...tiff];
  return Buffer.from([0xFF, 0xE1, ...be16(body.length + 2), ...body]);
}
function withMeta(jpeg, orientation) {
  const xmpBody = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/">SECRET-XMP-MARKER</x:xmpmeta>', 'latin1');
  const xmp = Buffer.concat([Buffer.from([0xFF, 0xE1, ...be16(xmpBody.length + 2)]), xmpBody]);
  const comBody = Buffer.from('SECRET-COMMENT-MARKER', 'latin1'), com = Buffer.concat([Buffer.from([0xFF, 0xFE, ...be16(comBody.length + 2)]), comBody]);
  return Buffer.concat([jpeg.subarray(0, 2), exif(orientation), xmp, com, jpeg.subarray(2)]);
}
function crc32(buf) { let c, r = 0xFFFFFFFF; for (const b of buf) { c = (r ^ b) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; r = c ^ (r >>> 8); } return (r ^ 0xFFFFFFFF) >>> 0; }
function withText(png) {
  const body = Buffer.from('Comment\0SECRET-TEXT-MARKER', 'latin1'), type = Buffer.from('tEXt');
  const chunk = Buffer.concat([Buffer.from(be32(body.length)), type, body, Buffer.from(be32(crc32(Buffer.concat([type, body]))))]);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

/* ---- niezależne czytanie wyników ---- */
function readJpeg(b) {
  const r = { kind: 'jpeg', segs: [], w: 0, h: 0 }; let i = 2;
  while (i < b.length - 3 && b[i] === 0xFF) { const m = b[i + 1], len = b.readUInt16BE(i + 2); r.segs.push(m.toString(16)); if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) { r.h = b.readUInt16BE(i + 5); r.w = b.readUInt16BE(i + 7); } if (m === 0xDA) break; i += 2 + len; }
  r.end = b[b.length - 2] === 0xFF && b[b.length - 1] === 0xD9; return r;
}
function readPng(b) { const r = { kind: 'png', chunks: [], w: b.readUInt32BE(16), h: b.readUInt32BE(20), colour: b[25] }; let i = 8; while (i < b.length) { const len = b.readUInt32BE(i); r.chunks.push(b.toString('latin1', i + 4, i + 8)); i += 12 + len; } return r; }
function readWebp(b) {
  const r = { kind: 'webp', chunks: [], w: 0, h: 0 }; let i = 12;
  while (i < b.length - 8) { const id = b.toString('latin1', i, i + 4), len = b.readUInt32LE(i + 4); r.chunks.push(id.trim());
    if (id === 'VP8X') { r.w = 1 + b.readUIntLE(i + 12, 3); r.h = 1 + b.readUIntLE(i + 15, 3); }
    if (id === 'VP8 ' && !r.w) { r.w = b.readUInt16LE(i + 14) & 0x3FFF; r.h = b.readUInt16LE(i + 16) & 0x3FFF; }
    if (id === 'VP8L' && !r.w) { const v = b.readUInt32LE(i + 9); r.w = 1 + (v & 0x3FFF); r.h = 1 + ((v >> 14) & 0x3FFF); }
    i += 8 + len + (len & 1); }
  return r;
}
function readPic(b) { if (b[0] === 0xFF && b[1] === 0xD8) return readJpeg(b); if (b[1] === 0x50) return readPng(b); if (b.toString('latin1', 8, 12) === 'WEBP') return readWebp(b); return { kind: '?' }; }
const GPS_TAG = Buffer.from([0x25, 0x88, 0x04, 0x00]);     // znacznik EXIF 0x8825: wskaźnik do danych GPS
const hidden = (b) => ['SECRET', 'Exif', 'Examplecam', 'xmpmeta', GPS_TAG].filter((w) => b.includes(w)).map(String);
/** Jedyny dodatek, jaki wolno znaleźć w kopii: krótki, standardowy profil sRGB dopisywany przez przeglądarkę. */
const onlySrgb = (p) => { const o = execFileSync('/usr/bin/sips', ['-g', 'profile', p], { encoding: 'utf8' }); return /profile: (sRGB|<nil>)/.test(o); };
function sips(p) { try { const o = execFileSync('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'format', p], { encoding: 'utf8' }); return { w: Number(/pixelWidth: (\d+)/.exec(o)?.[1]), h: Number(/pixelHeight: (\d+)/.exec(o)?.[1]), format: /format: (\w+)/.exec(o)?.[1] }; } catch (e) { return { error: String(e).slice(0, 80) }; } }

/* ---- pomocnicy do strony ---- */
const settled = async (page) => { await sleep(500); await page.waitForFunction(() => { const r = document.getElementById('tool').shadowRoot; return r.querySelector('progress').hidden && !r.querySelector('.listbox').hidden; }, null, { timeout: 120000 }); };
const rows = (page) => page.evaluate(() => [...document.getElementById('tool').shadowRoot.querySelectorAll('.photo')].map((li) => ({ name: li.querySelector('.fname').textContent, info: li.querySelector('.row-info').textContent, bad: !!li.querySelector('.is-bad'), save: !!li.querySelector('.btn') })));
const saveRow = (page, i) => grab(page, () => page.locator('.photo').nth(i).locator('.btn').click(), out);
/** Kolor piksela w zapisanym pliku: obraz otwiera osobna, pusta strona. */
async function pixels(lab, file, points) {
  const b64 = readFileSync(file).toString('base64'), mime = file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  return lab.evaluate(async ({ b64, mime, points }) => { const img = new Image(); img.src = `data:${mime};base64,${b64}`; await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return points.map(([px, py]) => [...x.getImageData(px < 0 ? c.width + px : px, py < 0 ? c.height + py : py, 1, 1).data]); }, { b64, mime, points });
}
const isRed = (p) => p[0] > 200 && p[1] < 70 && p[2] < 70, isBlue = (p) => p[2] > 200 && p[0] < 70 && p[1] < 70, isWhite = (p) => p[0] > 245 && p[1] > 245 && p[2] > 245;

await common(FILE, 'photos', dir);

section('Pliki testowe');
// pusta strona bez zasad narzędzia: rysuje obrazy testowe i odczytuje piksele wyników
const labCtx = await open(FILE, {}); const lab = await labCtx.context.newPage(); await lab.goto('about:blank');
const paint = (w, h, type, q, hole) => lab.evaluate(async ({ w, h, type, q, hole }) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#204060'); g.addColorStop(1, '#e0c080'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  let s = 7; const rnd = () => { s = (s * 48271) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 500; i++) { x.fillStyle = `hsl(${Math.floor(rnd() * 360)} 70% ${30 + Math.floor(rnd() * 50)}%)`; x.fillRect(rnd() * w, rnd() * h, rnd() * w / 8, rnd() * h / 8); }
  if (hole) x.clearRect(w / 4, h / 4, w / 2, h / 2);
  x.fillStyle = '#ff0000'; x.fillRect(0, 0, w / 8, h / 8); x.fillStyle = '#0000ff'; x.fillRect(w * 7 / 8, h * 7 / 8, w / 8, h / 8);
  const blob = await new Promise((r) => c.toBlob(r, type, q)); const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(bin);
}, { w, h, type, q, hole }).then((b) => Buffer.from(b, 'base64'));
const put = (name, buf) => { const p = path.join(src, name); writeFileSync(p, buf); return p; };

const plain = await paint(4000, 3000, 'image/jpeg', 0.92);
const small0 = await paint(20, 20, 'image/png');
const F = {
  photo: put('wakacje nad morzem.jpg', withMeta(plain, 6)),          // obrót 6: aparat trzymany pionowo
  png: put('zrzut ekranu.png', withText(await paint(1200, 800, 'image/png', undefined, true))),
  webp: put('obrazek.webp', await paint(1600, 1200, 'image/webp', 0.9)),
  gif: put('kropka.gif', Buffer.from('47494638396101000100800000ff0000000000' + '2c00000000010001000002024401003b', 'hex')),
  small: put('mały.jpg', await paint(640, 480, 'image/jpeg', 0.9)),
  cut: put('urwany.jpg', plain.subarray(0, Math.floor(plain.length * 0.55))),
  noise: put('szum.jpg', Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 97 + 13) & 255))])),
  empty: put('pusty.jpg', Buffer.alloc(0)),
  pdf: put('dokument.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')),
  text: put('notatki.png', Buffer.from('To jest zwykły tekst, a nie obraz.\n')),
  svg2: put('eksport.svg', Buffer.from('\ufeff<!-- Generator: przykład -->\n<!DOCTYPE svg>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')),
  motion: put('ruchome.jpg', (() => { const x = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x GCamera:MotionPhoto="1"/>', 'latin1'); return Buffer.concat([plain.subarray(0, 2), Buffer.from([0xFF, 0xE1, ...be16(x.length + 2)]), x, plain.subarray(2), Buffer.alloc(5000, 7)]); })()),
  giant: put('olbrzym.png', (() => { const b = Buffer.from(small0); b.writeUInt32BE(30000, 16); b.writeUInt32BE(30000, 20); return b; })()),
  svg: put('rysunek.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')),
  heic: put('telefon.heic', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(300, 7)])),
};
const before = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, sha256(readFileSync(p))]));
check('plik testowy ma EXIF z obrotem, GPS, XMP i komentarz', hidden(readFileSync(F.photo)).length === 5 && readJpeg(readFileSync(F.photo)).segs.filter((x) => x === 'e1' || x === 'fe').length === 3 && sips(F.photo).w === 4000, hidden(readFileSync(F.photo)).join(','));
note(`zdjęcie testowe: ${(readFileSync(F.photo).length / 1e6).toFixed(2)} MB, 4000×3000, obrót zapisany w EXIF`);

section('Główna droga: zdjęcie i zrzut ekranu');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  check('pusty start: jeden główny przycisk „Choose photos”', await page.locator('.btn.big:visible').count() === 1 && (await page.locator('.btn.big:visible').innerText()).includes('Choose photos'));
  await page.locator('#files').setInputFiles([F.photo, F.png]);
  await settled(page);
  let r = await rows(page);
  check('dwa pliki na liście, oba gotowe', r.length === 2 && r.every((x) => x.save && !x.bad), JSON.stringify(r.map((x) => x.info)).slice(0, 200));
  check('lista pokazuje wymiary i rozmiar przed i po', /3000 × 4000 · [\d.]+ (kB|MB).*1440 × 1920 · [\d.]+ kB.*−\d+%.*JPEG/.test(r[0].info), r[0].info);
  const a = await saveRow(page, 0), ja = readPic(a.data);
  check('kopia zdjęcia: nazwa z „-small”, nie nadpisuje oryginału', a.name === 'wakacje nad morzem-small.jpg', a.name);
  check('kopia zdjęcia: JPEG 1440×1920 (własny czytnik nagłówka)', ja.kind === 'jpeg' && ja.w === 1440 && ja.h === 1920 && ja.end, `${ja.w}×${ja.h}`);
  const sa = sips(a.path);
  check('kopia zdjęcia: JPEG 1440×1920 (systemowe sips)', sa.w === 1440 && sa.h === 1920 && sa.format === 'jpeg', JSON.stringify(sa));
  check('kopia zdjęcia: bez EXIF, GPS, XMP i komentarza', hidden(a.data).length === 0 && !ja.segs.some((s) => ['e1', 'ed', 'fe'].includes(s)) && onlySrgb(a.path), 'segmenty: ' + ja.segs.join(' ') + ' ' + hidden(a.data).join(','));
  check('kopia zdjęcia jest dużo mniejsza od oryginału', a.data.length < readFileSync(F.photo).length / 3, `${a.data.length} / ${readFileSync(F.photo).length}`);
  const pa = await pixels(lab, a.path, [[-30, 30], [30, -30], [30, 30]]);
  check('kopia jest obrócona tak, jak zapisał aparat (czerwony róg u góry z prawej, niebieski na dole z lewej)', isRed(pa[0]) && isBlue(pa[1]) && !isRed(pa[2]), JSON.stringify(pa));
  const b = await saveRow(page, 1), pb = readPic(b.data);
  check('kopia zrzutu: PNG 1200×800, nie powiększona, nazwa z „-copy”', pb.kind === 'png' && pb.w === 1200 && pb.h === 800 && b.name === 'zrzut ekranu-copy.png' && sips(b.path).w === 1200, `${pb.w}×${pb.h} ${b.name}`);
  check('kopia zrzutu: bez komentarza tekstowego', hidden(b.data).length === 0 && !pb.chunks.some((c) => ['tEXt', 'iTXt', 'zTXt', 'eXIf'].includes(c)), pb.chunks.join(' '));
  const pp = await pixels(lab, b.path, [[600, 400], [20, 20]]);
  check('kopia PNG zachowuje przezroczystość', pp[0][3] === 0 && isRed(pp[1]), JSON.stringify(pp));
  await page.screenshot({ path: path.join(SHOTS, 'photos-gotowe.png'), fullPage: true });

  // wszystko w jednym ZIP
  const z = await grab(page, () => page.locator('.listbox .btn.big').click(), out);
  let listing = '', tested = '';
  try { tested = execFileSync('/usr/bin/unzip', ['-t', z.path], { encoding: 'utf8' }); listing = execFileSync('/usr/bin/unzip', ['-Z1', z.path], { encoding: 'utf8' }); } catch (e) { tested = String(e.stdout || e); }
  check('ZIP: systemowe unzip nie znajduje błędów', /No errors detected/.test(tested), tested.trim().split('\n').pop());
  check('ZIP: zawiera obie kopie pod ich nazwami (z polskimi literami)', listing.trim().split('\n').sort().join('|') === 'wakacje nad morzem-small.jpg|zrzut ekranu-copy.png', listing.trim().replace(/\n/g, '|'));
  const ex = path.join(dir, 'z-zip'); mkdirSync(ex); execFileSync('/usr/bin/unzip', ['-q', '-o', z.path, '-d', ex]);
  check('ZIP: pliki w środku są identyczne z zapisanymi pojedynczo', sha256(readFileSync(path.join(ex, a.name))) === sha256(a.data) && sha256(readFileSync(path.join(ex, b.name))) === sha256(b.data));

  section('Ustawienia');
  await page.locator('input[name=side][value=keep]').check(); await settled(page);
  const k = await saveRow(page, 0), jk = readPic(k.data);
  check('„No change”: te same wymiary co oryginał po obrocie (3000×4000), nazwa z „-copy”', jk.w === 3000 && jk.h === 4000 && k.name === 'wakacje nad morzem-copy.jpg' && hidden(k.data).length === 0, `${jk.w}×${jk.h} ${k.name}`);
  await page.locator('input[name=side][value="800"]').check(); await settled(page);
  const s8 = await saveRow(page, 0), j8 = readPic(s8.data);
  check('dłuższy bok 800: 600×800', j8.w === 600 && j8.h === 800, `${j8.w}×${j8.h}`);
  const q = async (v) => { await page.locator('#quality').fill(String(v)); await settled(page); return (await saveRow(page, 0)).data.length; };
  const q40 = await q(40), q95 = await q(95);
  check('niższa jakość daje mniejszy plik', q40 < q95 * 0.6, `${q40} / ${q95}`);
  await page.locator('#quality').fill('80');
  await page.locator('input[name=format][value=jpeg]').check(); await settled(page);
  const pj = await saveRow(page, 1), rj = readPic(pj.data), wj = await pixels(lab, pj.path, [[300, 200], [10, 10]]);
  check('PNG na JPEG: przezroczyste miejsca są białe', rj.kind === 'jpeg' && pj.name === 'zrzut ekranu-small.jpg' && isWhite(wj[0]) && isRed(wj[1]), pj.name + ' ' + JSON.stringify(wj));
  await page.locator('input[name=format][value=webp]').check(); await settled(page);
  const pw = await saveRow(page, 0), rw = readPic(pw.data);
  check('zamiana na WebP: plik WebP 600×800 bez EXIF i XMP', rw.kind === 'webp' && rw.w === 600 && rw.h === 800 && !rw.chunks.some((c) => ['EXIF', 'XMP'].includes(c)) && onlySrgb(pw.path) && hidden(pw.data).length === 0 && pw.name.endsWith('-small.webp'), `${rw.w}×${rw.h} ${rw.chunks.join(' ')}`);
  check('WebP: systemowe `file` też widzi WebP', /Web\/P/.test(execFileSync('/usr/bin/file', ['-b', pw.path], { encoding: 'utf8' })));
  await page.locator('input[name=format][value=png]').check(); await page.locator('input[name=side][value=keep]').check(); await settled(page);
  r = await rows(page);
  check('PNG ze zdjęcia: uczciwa uwaga, że kopia nie jest mniejsza; suwak jakości wyłączony', r[0].info.includes('not smaller') && await page.locator('#quality').isDisabled(), r[0].info.slice(0, 120));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  check('nic nie próbowało wyjść do sieci', t.seen.requests.length === 0, t.seen.requests.join(' '));
  await t.context.close();
}

section('Przeglądarka, której brakuje miejsca na duży obraz (jak na iPhonie)');
{
  const t = await open(FILE, { lang: 'en' }), { page } = t;
  await page.evaluate(() => { const P = CanvasRenderingContext2D.prototype, was = P.drawImage; P.drawImage = function (...a) { if (this.canvas.width * this.canvas.height > 1e6) return; return was.apply(this, a); }; });
  await page.locator('input[name=side][value=keep]').check(); await page.locator('input[name=format][value=jpeg]').check();
  await page.locator('#files').setInputFiles([F.webp]); await settled(page);
  const [x] = await rows(page);
  check('nie oddaje po cichu białej kartki, tylko mówi „za duży”', x.bad && /Too large/.test(x.info), x.info);
  await t.context.close();
}

section('Pliki uszkodzone i nietypowe');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.locator('#files').setInputFiles([F.cut, F.noise, F.empty, F.pdf, F.text, F.svg, F.svg2, F.motion, F.giant, F.heic, F.gif, F.webp, F.small]);
  await settled(page);
  const r = Object.fromEntries((await rows(page)).map((x) => [x.name, x]));
  const cutRow = r['urwany.jpg'];
  check('urwany JPEG: ostrzeżenie o urwanym końcu albo uczciwa odmowa', cutRow.bad ? /damaged/.test(cutRow.info) : /cut off/.test(cutRow.info), cutRow.info.slice(-110));
  if (!cutRow.bad) {
    const i = (await rows(page)).findIndex((x) => x.name === 'urwany.jpg'), c = await saveRow(page, i), px = await pixels(lab, c.path, [[30, 30], [960, 300], [960, -30]]);
    check('urwany JPEG: kopia zawiera ocalałą górę obrazu, a nie pustą kartkę', isRed(px[0]) && !isWhite(px[1]), JSON.stringify(px));
    note('urwany JPEG: dół kopii ma kolor ' + JSON.stringify(px[2].slice(0, 3)) + ' (tam, gdzie oryginału brakuje)');
  }
  check('śmieci z nagłówkiem JPEG: „plik uszkodzony”, bez kopii', r['szum.jpg'].bad && !r['szum.jpg'].save && /damaged/.test(r['szum.jpg'].info), r['szum.jpg'].info);
  check('pusty plik: „plik jest pusty”', r['pusty.jpg'].bad && /empty/.test(r['pusty.jpg'].info));
  check('PDF z listy: „to jest PDF”', r['dokument.pdf'].bad && /PDF, not a picture/.test(r['dokument.pdf'].info));
  check('tekst z nazwą .png: „to nie jest obraz”', r['notatki.png'].bad && /not a picture/.test(r['notatki.png'].info));
  check('SVG: uczciwa odmowa', r['rysunek.svg'].bad && /SVG drawing/.test(r['rysunek.svg'].info));
  check('SVG ze znacznikiem alfabetu i komentarzem na początku też nie przechodzi', r['eksport.svg'].bad && /SVG drawing/.test(r['eksport.svg'].info), r['eksport.svg'].info);
  check('zdjęcie z dopisanym filmem: kopia bez fałszywego ostrzeżenia', !r['ruchome.jpg'].bad && !/cut off/.test(r['ruchome.jpg'].info), r['ruchome.jpg'].info);
  check('mały plik, który podaje olbrzymie wymiary: odmowa przed otwarciem', r['olbrzym.png'].bad && /150 million/.test(r['olbrzym.png'].info), r['olbrzym.png'].info);
  check('miniatury na liście są małe, nie pełne kopie', await page.evaluate(() => [...document.getElementById('tool').shadowRoot.querySelectorAll('img.thumb')].every((i) => i.naturalWidth <= 112 && i.naturalHeight <= 112)));
  check('HEIC, którego przeglądarka nie otwiera: mówi to wprost', r['telefon.heic'].bad && /cannot open HEIC/.test(r['telefon.heic'].info), r['telefon.heic'].info);
  check('GIF: kopia PNG i uwaga o pierwszej klatce', !r['kropka.gif'].bad && /first frame/.test(r['kropka.gif'].info) && /PNG/.test(r['kropka.gif'].info), r['kropka.gif'].info.slice(0, 90));
  check('WebP wchodzi i zostaje WebP', !r['obrazek.webp'].bad && /WebP/.test(r['obrazek.webp'].info), r['obrazek.webp'].info.slice(0, 80));
  check('złe pliki nie zatrzymują dobrych: podsumowanie liczy jedne i drugie', /Copies: \d+\..*Not done: \d+\./.test(await page.locator('.sum').innerText()), await page.locator('.sum').innerText());
  await page.screenshot({ path: path.join(SHOTS, 'photos-zle-pliki.png'), fullPage: true });
  const z = await grab(page, () => page.locator('.listbox .btn.big').click(), out);
  const names = execFileSync('/usr/bin/unzip', ['-Z1', z.path], { encoding: 'utf8' }).trim().split('\n');
  const pyNames = execFileSync('python3', ['-I', '-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename, bool(i.flag_bits & 0x800), i.compress_type] for i in z.infolist()])); sys.exit(1 if z.testzip() else 0)', z.path], { encoding: 'utf8' });
  const py = JSON.parse(pyNames);
  check('ZIP: drugi niezależny czytnik (zipfile z Pythona) widzi polskie litery w nazwach i dobre sumy kontrolne', py.some((x) => x[0] === 'mały-copy.jpg') && py.every((x) => x[1] && x[2] === 0), py.map((x) => x[0]).join('|'));
  check('ZIP zawiera tylko udane kopie', names.length === (await rows(page)).filter((x) => x.save).length && !names.some((n) => /szum|pusty|dokument|notatki|rysunek|eksport|olbrzym|telefon/.test(n)), names.join('|'));
  // zdejmowanie z listy i czyszczenie
  const n0 = (await rows(page)).length;
  await page.locator('.photo').first().locator('.ib').click();
  check('„Take off the list” zdejmuje jeden plik', (await rows(page)).length === n0 - 1);
  await page.locator('.listbox .btn.quiet').last().click();
  check('„Clear the list” wraca do pustego startu', await page.locator('.dropzone').isVisible() && (await rows(page)).length === 0);
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Nietypowe nazwy, wiele plików');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const small = readFileSync(F.small);
  const odd = ['to samo.jpg', 'to samo.jpg', 'TO SAMO.JPG', 'bez-rozszerzenia', 'kropki.w.nazwie.tar.jpg', 'emoji 🎈 i عربى.jpg', 'a:b*c?"d<e>f|g.jpg', '<img src=x onerror=window.hacked=1>.jpg', 'x'.repeat(200) + '.jpg', '.jpg'];
  await page.locator('#files').setInputFiles(odd.map((name) => ({ name, mimeType: 'image/jpeg', buffer: small })));
  await settled(page);
  check('nietypowe nazwy: wszystkie zrobione', (await rows(page)).every((x) => x.save));
  check('nazwa wyglądająca jak kod strony zostaje tekstem', await page.evaluate(() => !window.hacked && !document.getElementById('tool').shadowRoot.querySelector('.fname img')));
  const z = await grab(page, () => page.locator('.listbox .btn.big').click(), out);
  const names = execFileSync('/usr/bin/unzip', ['-Z1', z.path], { encoding: 'utf8' }).trim().split('\n');
  check('ZIP: 10 różnych nazw, powtórki dostają numer, znaki zakazane w Windows zamienione', names.length === 10 && new Set(names.map((n) => n.toLowerCase())).size === 10 && names.includes('to samo-copy-2.jpg') && names.includes('a_b_c__d_e_f_g-copy.jpg') && names.every((n) => n.length < 140), names.map((n) => n.slice(0, 30)).join('|'));
  check('ZIP z nietypowymi nazwami przechodzi test unzip', /No errors detected/.test(execFileSync('/usr/bin/unzip', ['-t', z.path], { encoding: 'utf8' })));
  await page.locator('.listbox .btn.quiet').last().click();
  // 120 plików naraz
  await page.locator('#files').setInputFiles(Array.from({ length: 120 }, (_, i) => ({ name: `seria-${String(i + 1).padStart(3, '0')}.jpg`, mimeType: 'image/jpeg', buffer: small })));
  const t0 = Date.now(); await settled(page);
  check('120 plików: wszystkie zrobione', (await rows(page)).filter((x) => x.save).length === 120, `${Date.now() - t0} ms`);
  const big = await grab(page, () => page.locator('.listbox .btn.big').click(), out);
  check('120 plików: ZIP ma 120 pozycji i przechodzi test', execFileSync('/usr/bin/unzip', ['-Z1', big.path], { encoding: 'utf8' }).trim().split('\n').length === 120 && /No errors detected/.test(execFileSync('/usr/bin/unzip', ['-t', big.path], { encoding: 'utf8' })));
  // ponad limit
  await page.locator('#files').setInputFiles(Array.from({ length: 400 }, (_, i) => ({ name: `nadmiar-${i}.gif`, mimeType: 'image/gif', buffer: readFileSync(F.gif) })));
  await settled(page);
  check('ponad 500 plików: lista bierze 500 i mówi, ile pominęła', (await rows(page)).length === 500 && (await page.locator('.listbox .msg.bad').first().innerText()).includes('Left out: 20'), await page.locator('.listbox .msg.bad').first().innerText());
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Bardzo duży obraz');
{
  const huge = put('ogromny.jpg', await paint(9000, 7000, 'image/jpeg', 0.9));
  note(`obraz 9000×7000 (63 mln pikseli), ${(readFileSync(huge).length / 1e6).toFixed(1)} MB`);
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  // puls: co 50 ms zapisujemy czas; największa przerwa mówi, na jak długo strona przestała odpowiadać
  await page.evaluate(() => { window.gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); window.gap = Math.max(window.gap, n - last); last = n; }, 50); });
  const t0 = Date.now();
  await page.locator('#files').setInputFiles([huge, F.small]);
  await settled(page);
  const r = await rows(page), gap = Math.round(await page.evaluate(() => window.gap));
  check('63 mln pikseli: kopia powstaje albo jest uczciwa odmowa', r[0].save || /Too large/.test(r[0].info), r[0].info.slice(0, 90));
  if (r[0].save) { const h = await saveRow(page, 0), jh = readPic(h.data); check('duży obraz: kopia 1920×1493', jh.w === 1920 && jh.h === 1493 && sips(h.path).w === 1920, `${jh.w}×${jh.h}`); }
  check('następny plik po dużym też jest zrobiony', r[1].save);
  check('strona nie zamarza na dłużej niż 2 s', gap < 2000, `najdłuższa przerwa ${gap} ms, całość ${Date.now() - t0} ms`);
  await page.locator('input[name=side][value=keep]').check(); await settled(page);
  const r2 = await rows(page);
  check('63 mln pikseli bez zmniejszania: kopia albo uczciwa odmowa, bez zawieszenia', r2[0].save || r2[0].bad, r2[0].info.slice(0, 90));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Przeciąganie, wklejanie, klawiatura');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const give = (kind) => page.evaluate(async ({ b64, kind }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bytes], kind + '.jpg', { type: 'image/jpeg' }));
    const root = document.getElementById('tool').shadowRoot;
    if (kind === 'upuszczony') root.querySelector('.work').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    else document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { b64: readFileSync(F.small).toString('base64'), kind });
  await give('upuszczony'); await settled(page);
  check('plik upuszczony na kartę trafia na listę', (await rows(page)).some((x) => x.name === 'upuszczony.jpg' && x.save));
  await give('wklejony'); await settled(page);
  check('obraz wklejony ze schowka trafia na listę', (await rows(page)).some((x) => x.name === 'wklejony.jpg' && x.save));
  await t.context.close();

  const k = await open(FILE, { lang: 'en' });
  const active = () => k.page.evaluate(() => { const a = document.getElementById('tool').shadowRoot.activeElement; return a ? a.textContent.trim().slice(0, 30) || a.id : ''; });
  for (let i = 0; i < 6 && !(await active()).includes('Choose photos'); i++) await k.page.keyboard.press('Tab');
  check('Tab dochodzi do „Choose photos”', (await active()).includes('Choose photos'), await active());
  const [chooser] = await Promise.all([k.page.waitForEvent('filechooser'), k.page.keyboard.press('Enter')]);
  await chooser.setFiles([F.small, F.webp]); await settled(k.page);
  for (let i = 0; i < 40 && !(await active()).includes('Save all'); i++) await k.page.keyboard.press('Tab');
  check('Tab dochodzi do „Save all copies…”', (await active()).includes('Save all'), await active());
  const [d] = await Promise.all([k.page.waitForEvent('download'), k.page.keyboard.press('Enter')]);
  check('Enter zapisuje ZIP', d.suggestedFilename() === 'photos-smaller.zip');
  check('ukryte pole wyboru plików nie łapie fokusu', await k.page.evaluate(() => document.getElementById('tool').shadowRoot.querySelector('#files').tabIndex) === -1);
  await k.context.close();
}

section('Oryginały i zapisana kopia');
{
  check('oryginalne pliki na dysku są nietknięte (te same skróty SHA-256)', Object.entries(F).every(([k, p]) => sha256(readFileSync(p)) === before[k]));
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.locator('#files').setInputFiles([F.photo, F.png]); await settled(page);
  const to = path.join(dir, 'zapisana-strona.html');
  const html = await savedAs(page, to);
  const found = ['wakacje', 'zrzut ekranu', 'SECRET', 'blob:null', 'blob:file'].filter((w) => html.includes(w));
  check('kopia „Zapisz stronę jako” (HTML) nie zawiera nazw plików ani obrazów', found.length === 0, found.join(','));
  const mh = await savedMhtml(page);
  const inM = ['wakacje', 'zrzut ekranu'].filter((w) => mh.includes(w));
  if (inM.length) note('UWAGA: kopia w formacie „jeden plik” (MHTML) zawiera to, co było na ekranie: nazwy plików' + (/Content-Type: image\//.test(mh) ? ' i miniatury' : ''));
  else check('kopia MHTML nie zawiera nazw plików', true);
  await t.context.close();
  const c = await open(to, { lang: 'en' });
  check('zapisana kopia startuje czysto: pusta lista', await c.page.locator('.dropzone').isVisible() && (await rows(c.page)).length === 0);
  await c.page.locator('#files').setInputFiles([F.small]); await settled(c.page);
  const s = await saveRow(c.page, 0);
  check('zapisana kopia działa: robi kopię zdjęcia', readPic(s.data).w === 640 && c.seen.requests.length === 0 && c.seen.errors.length === 0, [...c.seen.requests, ...c.seen.errors].join(' ').slice(0, 200));
  await c.context.close();
}
await labCtx.context.close();

await looks(FILE, 'photos', async (page) => {
  await page.locator('#files').setInputFiles([F.photo, F.png, F.noise, F.gif]);
  await settled(page);
});

await done();
