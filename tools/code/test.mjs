// Test narzędzia „Handy Tag”. Uruchom: node code/test.mjs (najpierw node build.mjs code).
// Każdy zapisany kod czytają dwa niezależne czytniki:
//   1. systemowy czytnik kodów z macOS (Vision), przez mały program w Swifcie: test/tools/decode.swift,
//   2. czytnik napisany tutaj od nowa według normy ISO/IEC 18004: sprawdza, że w kodzie nie ma ANI JEDNEGO błędu
//      (wszystkie syndromy Reeda-Solomona równe zero), a nie tylko, że da się go odczytać mimo błędów.
// Tabela położeń znaków wyrównujących i pojemności w tym pliku jest wpisana osobno, nie pochodzi z kodu narzędzia.
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, savedMhtml, tmpDir, grab } from '../test/lib.mjs';

const FILE = path.join(ROOT, 'code', 'code.html');
const dir = tmpDir('code');
const out = path.join(dir, 'kody'); mkdirSync(out);

/* ---- czytnik systemowy ---- */
const swiftSrc = path.join(ROOT, 'test', 'tools', 'decode.swift'), swiftBin = path.join(dir, 'decode');
let vision = false;
try { execFileSync('/usr/bin/swiftc', ['-O', swiftSrc, '-o', swiftBin], { stdio: 'pipe' }); vision = existsSync(swiftBin); } catch (e) { note('nie udało się zbudować czytnika systemowego: ' + String(e).slice(0, 120)); }
const readWithVision = (files) => execFileSync(swiftBin, files, { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').slice(0, files.length).map((l) => l === '-' ? 'NONE' : Buffer.from(l, 'base64').toString('utf8'));

/* ---- własny czytnik, według normy ---- */
function readPng(buf) {
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), depth = buf[24], type = buf[25], ch = type === 6 ? 4 : type === 2 ? 3 : type === 0 ? 1 : 0;
  if (depth !== 8 || !ch) throw new Error('nieobsługiwany PNG: ' + depth + '/' + type);
  const idat = []; for (let i = 8; i < buf.length;) { const len = buf.readUInt32BE(i), t = buf.toString('latin1', i + 4, i + 8); if (t === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len)); i += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * ch, px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) { const f = raw[y * (row + 1)]; for (let x = 0; x < row; x++) {
    const v = raw[y * (row + 1) + 1 + x], a = x >= ch ? px[y * row + x - ch] : 0, b = y ? px[(y - 1) * row + x] : 0, c = x >= ch && y ? px[(y - 1) * row + x - ch] : 0;
    let p = 0; if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1; else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    px[y * row + x] = (v + p) & 255; } }
  return { w, h, dark: (x, y) => px[y * row + x * ch] < 128, colours: () => { const s = new Set(); for (let i = 0; i < w * h; i++) s.add(px[i * ch] + ',' + px[i * ch + 1] + ',' + px[i * ch + 2]); return [...s]; } };
}
/** Z obrazu do kratek: margines ma 4 kratki, więc pierwszy ciemny piksel na przekątnej mówi, ile pikseli ma kratka. */
function grid(png) {
  let d = 0; while (d < png.w && !png.dark(d, d)) d++;
  const scale = d / 4, n = png.w / scale - 8;
  if (!Number.isInteger(scale) || !Number.isInteger(n) || png.w !== png.h) throw new Error('zła siatka: ' + png.w + '×' + png.h + ', kratka ' + scale);
  let quiet = true; for (let i = 0; i < png.w; i++) for (const k of [0, d - 1, png.w - d, png.w - 1]) if (png.dark(i, k) || png.dark(k, i)) quiet = false;
  const m = []; for (let y = 0; y < n; y++) { const r = []; for (let x = 0; x < n; x++) r.push(png.dark((x + 4) * scale + (scale >> 1), (y + 4) * scale + (scale >> 1)) ? 1 : 0); m.push(r); }
  return { n, scale, m, quiet };
}
// położenia znaków wyrównujących z normy (załącznik E), wpisane niezależnie od narzędzia
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
  [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118], [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154], [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170]];
// liczba wszystkich słów kodowych w wersjach 1 do 40, z normy
const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706];
// tabele podziału na bloki czytamy z pliku narzędzia: gdyby były złe, czytnik systemowy nie odczytałby kodów
const built = readFileSync(FILE, 'utf8');
const table = (name) => Function('return ' + new RegExp('var ' + name + ' = (\\{[\\s\\S]*?\\});').exec(built)[1])();
const EC = table('EC_WORDS'), BL = table('BLOCKS');
const gexp = [], glog = []; { let x = 1; for (let i = 0; i < 255; i++) { gexp[i] = x; glog[x] = i; x <<= 1; if (x & 256) x ^= 0x11D; } }
const gmul = (a, b) => a && b ? gexp[(glog[a] + glog[b]) % 255] : 0;
/** Reszta z dzielenia słowa przez wielomian kodu BCH. Zero znaczy: słowo jest poprawne. */
const bch = (value, poly, deg, len) => { for (let i = len - 1; i >= deg; i--) if ((value >> i) & 1) value ^= poly << (i - deg); return value; };
function readCode(g) {
  const { n, m } = g, v = (n - 17) / 4, at = (x, y) => m[y][x], r = { v, n, problems: [] };
  // znaki celownicze i linie taktujące
  const finder = (cx, cy) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); if (at(cx + dx, cy + dy) !== (d === 2 ? 0 : 1)) return false; } return true; };
  if (!finder(3, 3) || !finder(n - 4, 3) || !finder(3, n - 4)) r.problems.push('znak celowniczy');
  for (let i = 8; i < n - 8; i++) if (at(i, 6) !== (i % 2 ? 0 : 1) || at(6, i) !== (i % 2 ? 0 : 1)) { r.problems.push('linia taktująca'); break; }
  if (at(8, n - 8) !== 1) r.problems.push('ciemna kratka');
  const centres = []; for (const ax of ALIGN[v - 1]) for (const ay of ALIGN[v - 1]) if (!((ax === 6 && ay === 6) || (ax === 6 && ay === n - 7) || (ax === n - 7 && ay === 6))) centres.push([ax, ay]);
  for (const [ax, ay] of centres) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (at(ax + dx, ay + dy) !== (Math.max(Math.abs(dx), Math.abs(dy)) === 1 ? 0 : 1)) { r.problems.push('znak wyrównujący ' + ax + ',' + ay); dy = dx = 9; }
  // informacja o formacie: dwie kopie, kod BCH (15,5)
  const f1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const f2 = []; for (let i = 0; i < 8; i++) f2.push([n - 1 - i, 8]); for (let i = 8; i < 15; i++) f2.push([8, n - 15 + i]);
  const word = (list) => list.reduce((s, [x, y], i) => s | (at(x, y) << i), 0);
  const fa = word(f1) ^ 0x5412, fb = word(f2) ^ 0x5412;
  if (fa !== fb) r.problems.push('dwie kopie formatu się różnią');
  if (bch(fa, 0x537, 10, 15) !== 0) r.problems.push('format: błąd BCH');
  r.level = ['M', 'L', 'H', 'Q'][fa >> 13]; r.mask = (fa >> 10) & 7;
  if (v >= 7) { let a = 0, b = 0; for (let i = 0; i < 18; i++) { a |= at(n - 11 + i % 3, Math.floor(i / 3)) << i; b |= at(Math.floor(i / 3), n - 11 + i % 3) << i; } if (a !== b || bch(a, 0x1F25, 12, 18) !== 0 || (a >> 12) !== v) r.problems.push('informacja o wersji'); }
  // które kratki niosą dane
  const fixed = (x, y) => (x < 9 && y < 9) || (x >= n - 8 && y < 9) || (x < 9 && y >= n - 8) || x === 6 || y === 6 || (v >= 7 && ((x >= n - 11 && y < 6) || (y >= n - 11 && x < 6))) || centres.some(([ax, ay]) => Math.abs(x - ax) <= 2 && Math.abs(y - ay) <= 2);
  const flip = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0, (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0][r.mask];
  const bits = []; let up = true;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let i = 0; i < n; i++) { const y = up ? n - 1 - i : i; for (const x of [right, right - 1]) if (!fixed(x, y)) bits.push(at(x, y) ^ (flip(x, y) ? 1 : 0)); } up = !up; }
  if (Math.floor(bits.length / 8) !== TOTAL[v - 1]) r.problems.push(`liczba słów kodowych ${Math.floor(bits.length / 8)} zamiast ${TOTAL[v - 1]}`);
  const words = []; for (let i = 0; i + 8 <= bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((s, b) => (s << 1) | b, 0));
  // rozplatanie bloków i sprawdzenie, że żaden nie ma błędu
  const ec = EC[r.level][v - 1], blocks = BL[r.level][v - 1], dataWords = TOTAL[v - 1] - ec * blocks, short = Math.floor(dataWords / blocks), long = dataWords % blocks;
  const parts = Array.from({ length: blocks }, (_, i) => ({ len: short + (i >= blocks - long ? 1 : 0), d: [], e: [] }));
  let k = 0; for (let i = 0; i <= short; i++) for (const p of parts) if (i < p.len) p.d.push(words[k++]);
  for (let i = 0; i < ec; i++) for (const p of parts) p.e.push(words[k++]);
  r.errors = 0; for (const p of parts) { const cw = [...p.d, ...p.e]; for (let j = 0; j < ec; j++) { let s = 0; for (const c of cw) s = gmul(s, gexp[j]) ^ c; if (s) { r.errors++; break; } } }
  // treść: tryb bajtowy
  const data = parts.flatMap((p) => p.d), db = data.flatMap((w) => [7, 6, 5, 4, 3, 2, 1, 0].map((b) => (w >> b) & 1)), take = (from, len) => db.slice(from, from + len).reduce((s, b) => (s << 1) | b, 0);
  r.mode = take(0, 4); const cb = v < 10 ? 8 : 16, count = take(4, cb);
  r.text = Buffer.from(Array.from({ length: count }, (_, i) => take(4 + cb + i * 8, 8))).toString('utf8');
  return r;
}
/** Rysunek SVG zamieniony na kratki: każdy odcinek „M x y h długość” to rząd ciemnych kratek. */
function gridFromSvg(svg) {
  const side = Number(/viewBox="0 0 (\d+) /.exec(svg)[1]), n = side - 8, m = Array.from({ length: n }, () => Array(n).fill(0));
  for (const [, x, y, len] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let i = 0; i < Number(len); i++) m[Number(y) - 4][Number(x) - 4 + i] = 1;
  return { n, m };
}

const text = (page, t) => page.locator('#text').fill(t);
const png = (page) => grab(page, () => page.locator('.out .btn.big').click(), out);
const svgOf = (page) => grab(page, () => page.locator('.out .btn.quiet').click(), out);
const level = (page, l) => page.locator(`input[name=level][value=${l}]`).check();
/** Zmyślony tekst o dokładnej liczbie bajtów, bez spacji na końcach. */
const ABC = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~:/?#[]@!$&()*+,;=%';
const filler = (len, seed) => { let s = '', x = seed * 7919 + 13; for (let i = 0; i < len; i++) { x = (x * 48271) % 2147483647; s += ABC[x % ABC.length]; } return s; };

await common(FILE, 'code', dir);

section('Główna droga');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  check('pusty start: brak kodu, przyciski zapisu wyłączone, podpowiedź', await page.locator('.out .btn.big').isDisabled() && await page.locator('.pic').isHidden() && (await page.locator('.empty').innerText()).includes('Type a link'));
  const link = 'https://example.com/zaproszenie?kod=ABC-123';
  await text(page, '  ' + link + '\n');
  check('kod pojawia się od razu po wpisaniu', await page.locator('.pic').isVisible() && /^\d+ × \d+ squares/.test(await page.locator('.facts').innerText()), await page.locator('.facts').innerText());
  const p = await png(page), g = grid(readPng(p.data)), r = readCode(g);
  check('PNG: nazwa pliku nie zdradza treści', p.name === 'code.png');
  check('PNG: własny czytnik odczytuje ten sam tekst, bez spacji z brzegów', r.text === link, r.text);
  check('PNG: w kodzie nie ma ani jednego błędu (syndromy zerowe), budowa zgodna z normą', r.errors === 0 && r.problems.length === 0 && r.mode === 4, r.problems.join(', '));
  check('PNG: poziom „około 15%” to poziom M', r.level === 'M');
  check('PNG: biały margines 4 kratek, tylko czerń i biel, co najmniej 1000 pikseli', g.quiet && readPng(p.data).colours().sort().join('|') === '0,0,0|255,255,255' && readPng(p.data).w >= 1000 && g.scale >= 8, `${readPng(p.data).w} px, kratka ${g.scale} px`);
  const chunks = []; for (let i = 8; i < p.data.length;) { chunks.push(p.data.toString('latin1', i + 4, i + 8)); i += 12 + p.data.readUInt32BE(i); }
  check('PNG: plik nie niesie tekstu w żadnej innej postaci (bez pól tekstowych, bez wpisanego adresu)', !chunks.some((c) => ['tEXt', 'iTXt', 'zTXt', 'eXIf'].includes(c)) && !p.data.includes('example.com'), chunks.join(' '));
  if (vision) check('PNG: systemowy czytnik (macOS Vision) odczytuje ten sam tekst', readWithVision([p.path])[0] === link, readWithVision([p.path])[0]);
  const s = await svgOf(page), sg = gridFromSvg(s.data.toString('utf8'));
  check('SVG: te same kratki co w PNG', s.name === 'code.svg' && sg.n === g.n && JSON.stringify(sg.m) === JSON.stringify(g.m));
  check('SVG: bez tekstu, bez odwołań do innych plików', !/<text|<title|<desc|href|<image|<script/.test(s.data.toString('utf8')) && !s.data.includes('example.com'));
  // podgląd na ekranie pokazuje ten sam kod
  const shown = await page.evaluate(() => { const c = document.getElementById('tool').shadowRoot.querySelector('.pic'), x = c.getContext('2d'), n = Number(c.getAttribute('aria-label').match(/(\d+) by/)[1]), k = c.width / (n + 8), m = []; for (let y = 0; y < n; y++) { const r = []; for (let i = 0; i < n; i++) r.push(x.getImageData((i + 4) * k + k / 2, (y + 4) * k + k / 2, 1, 1).data[0] < 128 ? 1 : 0); m.push(r); } return m; });
  check('podgląd na ekranie to ten sam kod co w pliku', JSON.stringify(shown) === JSON.stringify(g.m));
  await page.screenshot({ path: path.join(SHOTS, 'code-link.png'), fullPage: true });

  section('Poziomy, znaki, granice');
  const sizes = {};
  for (const l of ['L', 'M', 'Q', 'H']) { await level(page, l); const q = readCode(grid(readPng((await png(page)).data))); sizes[l] = q.n; if (q.level !== l || q.text !== link || q.errors) check('poziom ' + l, false, JSON.stringify(q).slice(0, 100)); }
  check('cztery poziomy odporności dają poziomy L, M, Q, H; wyższy poziom to nie mniejszy kod', sizes.L <= sizes.M && sizes.M <= sizes.Q && sizes.Q <= sizes.H, JSON.stringify(sizes));
  await level(page, 'M');
  const odd = 'Zażółć gęślą jaźń 🎈 Ünïcödé 中文 عربى <b>&amp;</b> "cudzysłów" \\ ukośnik\nnowa linia\ttabulator';
  await text(page, odd);
  const po = await png(page), ro = readCode(grid(readPng(po.data)));
  check('polskie litery, emoji, inne alfabety, znaki specjalne: tekst wraca bez zmian', ro.text === odd && ro.errors === 0, ro.text.slice(0, 40));
  if (vision) check('polskie litery i emoji: czytnik systemowy też odczytuje to samo', readWithVision([po.path])[0] === odd, readWithVision([po.path])[0].slice(0, 60));
  check('znaczniki wpisane w tekst nie stają się częścią strony', await page.evaluate(() => !document.getElementById('tool').shadowRoot.querySelector('.out b, .what b')));
  await level(page, 'L');
  await text(page, filler(2953, 1));
  check('2953 bajty przy „około 7%”: największy kod 177 × 177 i uwaga, że jest gęsty', (await page.locator('.facts').innerText()).startsWith('177 × 177') && (await page.locator('.out .msg').innerText()).includes('very dense'));
  await text(page, filler(2954, 1));
  check('2954 bajty: uczciwa odmowa, brak kodu, zapis wyłączony', (await page.locator('.out .msg.bad').innerText()).includes('Too long') && await page.locator('.pic').isHidden() && await page.locator('.out .btn.big').isDisabled() && await page.locator('.out .btn.quiet').isDisabled(), await page.locator('.out .msg').innerText());
  await text(page, 'ż'.repeat(1477));
  check('liczone są bajty, nie litery: 1477 liter „ż” to 2954 bajty, więc też odmowa', (await page.locator('.out .msg.bad').innerText()).includes('2954'));
  const t0 = Date.now(); await text(page, filler(100000, 2));
  check('100 000 znaków: szybka odmowa, bez zawieszenia', (await page.locator('.out .msg.bad').innerText()).includes('Too long') && Date.now() - t0 < 3000, (Date.now() - t0) + ' ms');
  await text(page, '   \n  ');
  check('same spacje: brak kodu', await page.locator('.pic').isHidden() && await page.locator('.out .btn.big').isDisabled());
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Wszystkie 40 wersji na 4 poziomach (160 kodów, każdy wypełniony do pełna)');
{
  // Chrome sterowany przez test pozwala jednej stronie zapisać 10 plików, potem milcząco odmawia. Dlatego co 8 kodów otwieramy narzędzie od nowa.
  let t = await open(FILE, { lang: 'en' }), page = t.page, saved = 0;
  const again = async (l) => { await t.context.close(); t = await open(FILE, { lang: 'en' }); page = t.page; saved = 0; await level(page, l); };
  // pojemność w bajtach, policzona tutaj z tabel; kilka wartości znanych z normy sprawdzamy osobno
  const cap = (v, l) => Math.floor(((TOTAL[v - 1] - EC[l][v - 1] * BL[l][v - 1]) * 8 - 4 - (v < 10 ? 8 : 16)) / 8);
  const known = { '1L': 17, '1M': 14, '1Q': 11, '1H': 7, '2L': 32, '2M': 26, '2Q': 20, '2H': 14, '3L': 53, '3M': 42, '3Q': 32, '3H': 24, '4L': 78, '4M': 62, '4Q': 46, '4H': 34, '5L': 106, '5M': 84, '5Q': 60, '5H': 44, '10L': 271, '10M': 213, '10Q': 151, '10H': 119, '20L': 858, '20M': 666, '20Q': 482, '20H': 382, '30L': 1732, '30M': 1370, '30Q': 982, '30H': 742, '40L': 2953, '40M': 2331, '40Q': 1663, '40H': 1273 };
  const off = Object.entries(known).filter(([k, n]) => cap(parseInt(k), k.slice(-1)) !== n);
  check('pojemności zgadzają się z 36 wartościami znanymi z normy', off.length === 0, off.map(([k]) => k).join(' '));
  const files = [], want = [], bad = [];
  for (const l of ['L', 'M', 'Q', 'H']) {
    await level(page, l);
    for (let v = 1; v <= 40; v++) {
      const s = filler(cap(v, l), v * 4 + 'LMQH'.indexOf(l));
      if (++saved > 8) await again(l);
      await text(page, s);
      const d = await grab(page, () => page.locator('.out .btn.big').click(), path.join(out)), g = grid(readPng(d.data)), r = readCode(g);
      const to = path.join(out, `v${v}-${l}.png`); renameSync(d.path, to); files.push(to); want.push(s);
      if (r.v !== v || r.level !== l || r.text !== s || r.errors || r.problems.length || !g.quiet) bad.push(`${v}${l}: wersja ${r.v}, poziom ${r.level}, błędów ${r.errors}, ${r.problems.join(',')}${r.text === s ? '' : ', inny tekst'}`);
    }
    // o jeden bajt za dużo musi dać następną wersję
    for (const v of [1, 9, 26]) { await text(page, filler(cap(v, l) + 1, 3)); const f = await page.locator('.facts').innerText(); if (!f.startsWith(`${21 + 4 * v} × `)) bad.push(`${v}${l}+1: ${f.slice(0, 12)}`); }
  }
  check('własny czytnik: 160 kodów ma właściwą wersję, poziom, tekst i zero błędów', bad.length === 0, bad.slice(0, 5).join(' | '));
  if (vision) {
    const got = readWithVision(files), miss = files.map((f, i) => got[i] === want[i] ? null : path.basename(f, '.png') + (got[i] === 'NONE' ? ' (nie odczytał)' : ' (inny tekst)')).filter(Boolean);
    check('czytnik systemowy (macOS Vision): odczytuje wszystkie 160 kodów z tym samym tekstem', miss.length === 0, `nieodczytane: ${miss.length}: ${miss.slice(0, 12).join(', ')}`);
  } else note('czytnik systemowy niedostępny: 160 kodów sprawdził tylko własny czytnik');
  await t.context.close();
}

section('Wi-Fi');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const parse = (s) => { const o = {}; const m = /^WIFI:(.*);$/s.exec(s); if (!m) return null; let key = '', cur = '', inKey = true; for (let i = 0; i < m[1].length; i++) { const c = m[1][i]; if (c === '\\') { cur += m[1][++i]; continue; } if (inKey && c === ':') { key = cur; cur = ''; inKey = false; continue; } if (c === ';') { if (key) o[key] = cur; key = ''; cur = ''; inKey = true; continue; } cur += c; } return o; };
  await page.locator('input[name=kind][value=wifi]').check();
  check('Wi-Fi: bez nazwy sieci nie ma kodu, jest podpowiedź', await page.locator('.pic').isHidden() && (await page.locator('.empty').innerText()).includes('name of the network'));
  const ssid = 'Kawiarnia "Pod; Kotem": gość\\1', pass = 'ha;sło,z:znakami"\\';
  await page.locator('#ssid').fill(ssid);
  check('Wi-Fi: bez hasła nie ma kodu, jest podpowiedź', await page.locator('.pic').isHidden() && (await page.locator('.empty').innerText()).includes('password'));
  await page.locator('#pass').fill('krótkie');
  check('Wi-Fi: za krótkie hasło: podpowiedź bez czerwonego błędu, brak kodu', (await page.locator('.empty').innerText()).includes('at least 8') && await page.locator('.out .msg.bad').count() === 0 && await page.locator('.out .btn.big').isDisabled());
  await page.locator('#pass').fill(pass);
  const p = await png(page), r = readCode(grid(readPng(p.data))), w = parse(r.text);
  check('Wi-Fi: kod ma postać WIFI:T:WPA;S:…;P:…;; a znaki specjalne są poprzedzone ukośnikiem', r.text === 'WIFI:T:WPA;S:Kawiarnia \\"Pod\\; Kotem\\"\\: gość\\\\1;P:ha\\;sło\\,z\\:znakami\\"\\\\;;' && r.errors === 0, r.text);
  check('Wi-Fi: po odczytaniu wracają dokładnie ta sama nazwa i to samo hasło', w && w.T === 'WPA' && w.S === ssid && w.P === pass && !('H' in w), JSON.stringify(w));
  if (vision) check('Wi-Fi: czytnik systemowy odczytuje ten sam tekst', readWithVision([p.path])[0] === r.text, readWithVision([p.path])[0]);
  await page.locator('.wifi-hidden, .part .check input').nth(1).check();
  check('Wi-Fi: ukryta sieć dodaje H:true', parse(readCode(grid(readPng((await png(page)).data))).text).H === 'true');
  await page.locator('.part .check input').nth(0).check();
  const open2 = readCode(grid(readPng((await png(page)).data))).text;
  check('Wi-Fi: sieć bez hasła: T:nopass, bez pola P, pole hasła znika', open2 === 'WIFI:T:nopass;S:Kawiarnia \\"Pod\\; Kotem\\"\\: gość\\\\1;H:true;;' && await page.locator('#pass').isHidden(), open2);
  await page.locator('.part .check input').nth(0).uncheck();
  await page.locator('#ssid').fill('ż'.repeat(17));
  check('Wi-Fi: nazwa dłuższa niż 32 bajty: komunikat, brak kodu', (await page.locator('.out .msg.bad').innerText()).includes('32 bytes') && await page.locator('.pic').isHidden());
  await page.locator('#ssid').fill('Siec-Gosci'); await page.locator('#pass').fill('z'.repeat(64));
  check('Wi-Fi: 64 znaki, które nie są zapisem szesnastkowym: komunikat', (await page.locator('.out .msg.bad').innerText()).includes('63 bytes'));
  await page.locator('#pass').fill('y'.repeat(70));
  check('Wi-Fi: za długie hasło nie jest po cichu ucinane', (await page.locator('.out .msg.bad').innerText()).includes('This one has 70') && await page.locator('.pic').isHidden());
  await page.locator('#pass').fill('ż'.repeat(40));
  check('Wi-Fi: długość hasła liczona w bajtach', (await page.locator('.out .msg.bad').innerText()).includes('This one has 80'));
  await page.locator('#pass').fill('zażółć-gęślą');
  check('Wi-Fi: hasło z polskimi literami: kod i ostrzeżenie', await page.locator('.pic').isVisible() && (await page.locator('.out .msg').innerText()).includes('plain Latin'));
  await page.locator('#ssid').fill('ABBA12'); await page.locator('#pass').fill('haslo-dla-gosci');
  check('Wi-Fi: nazwa jak liczba szesnastkowa: kod i ostrzeżenie', await page.locator('.pic').isVisible() && (await page.locator('.out .msg').innerText()).includes('A to F'));
  await page.locator('#ssid').fill('Siec-Gosci');
  await page.locator('#pass').fill('0123456789abcdef'.repeat(4));
  check('Wi-Fi: 64 znaki szesnastkowe (surowy klucz) są przyjmowane', await page.locator('.pic').isVisible());
  await page.locator('#pass').fill('bardzo-tajne-haslo');
  await page.screenshot({ path: path.join(SHOTS, 'code-wifi.png'), fullPage: true });
  // przełączenie rodzaju nie gubi wpisanych danych
  await page.locator('input[name=kind][value=text]').check(); await page.locator('input[name=kind][value=wifi]').check();
  check('przełączanie między tekstem a Wi-Fi nie gubi wpisanych danych', await page.locator('#pass').inputValue() === 'bardzo-tajne-haslo');
  await page.locator('#lang').click();
  check('zmiana języka nie gubi wpisanych danych ani kodu', await page.locator('#pass').inputValue() === 'bardzo-tajne-haslo' && await page.locator('.pic').isVisible() && await page.locator('input[name=kind][value=wifi]').isChecked());
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  check('nic nie próbowało wyjść do sieci', t.seen.requests.length === 0, t.seen.requests.join(' '));

  section('Zapisana kopia');
  const to = path.join(dir, 'zapisana-strona.html');
  const html = await savedAs(page, to);
  const found = ['bardzo-tajne-haslo', 'Siec-Gosci', 'WIFI:T:WPA;S:S'].filter((x) => html.includes(x));
  check('kopia „Zapisz stronę jako” (HTML) nie zawiera nazwy sieci, hasła ani kodu', found.length === 0, found.join(','));
  const mh = await savedMhtml(page), inM = ['bardzo-tajne-haslo', 'Siec-Gosci'].filter((x) => mh.includes(x));
  if (inM.length) note('UWAGA: kopia w formacie „jeden plik” (MHTML) zawiera to, co było na ekranie: ' + inM.join(', '));
  else { check('kopia MHTML nie zawiera wpisanego tekstu', true); note('kopia MHTML może jednak zawierać obraz kodu' + (/Content-Type: image\//.test(mh) ? ' (zawiera obraz)' : ' (obrazu nie znaleziono)')); }
  await t.context.close();
  const c = await open(to, { lang: 'en' });
  check('zapisana kopia startuje czysto: puste pola, brak kodu', await c.page.locator('#text').inputValue() === '' && await c.page.locator('.pic').isHidden());
  await text(c.page, 'kopia działa');
  check('zapisana kopia działa: robi kod, który da się odczytać', readCode(grid(readPng((await png(c.page)).data))).text === 'kopia działa' && c.seen.requests.length === 0 && c.seen.errors.length === 0, [...c.seen.requests, ...c.seen.errors].join(' ').slice(0, 200));
  await c.context.close();
}

section('Klawiatura');
{
  const k = await open(FILE, { lang: 'en' });
  const active = () => k.page.evaluate(() => { const a = document.getElementById('tool').shadowRoot.activeElement; return a ? a.id || (a.tagName === 'INPUT' ? 'wybór:' + a.value : a.textContent.trim().slice(0, 20)) : ''; });
  for (let i = 0; i < 8 && (await active()) !== 'text'; i++) await k.page.keyboard.press('Tab');
  check('Tab dochodzi do pola tekstu', await active() === 'text');
  await k.page.keyboard.type('tylko klawiatura');
  for (let i = 0; i < 8 && !(await active()).includes('Save as PNG'); i++) await k.page.keyboard.press('Tab');
  check('Tab dochodzi do „Save as PNG”', (await active()).includes('Save as PNG'), await active());
  const [d] = await Promise.all([k.page.waitForEvent('download'), k.page.keyboard.press('Enter')]);
  const to = path.join(out, 'klawiatura.png'); await d.saveAs(to);
  check('Enter zapisuje kod wpisany z klawiatury', readCode(grid(readPng(readFileSync(to)))).text === 'tylko klawiatura');
  // strzałki zmieniają poziom w grupie przycisków wyboru
  await k.page.locator('input[name=level][value=M]').focus(); await k.page.keyboard.press('ArrowRight');
  check('strzałka w prawo zmienia poziom odporności', await k.page.locator('input[name=level][value=Q]').isChecked());
  await k.context.close();
}

await looks(FILE, 'code', async (page, v) => {
  if (v.dark) { await page.locator('input[name=kind][value=wifi]').check(); await page.locator('#ssid').fill('Siec-Gosci'); await page.locator('#pass').fill('krótkie'); await page.locator('#pass').fill('haslo-dla-gosci-2026'); }
  else await text(page, 'https://example.com/zaproszenie');
});

await done();
