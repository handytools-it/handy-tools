// Test narzędzia „Handy Deck”. Uruchom: node deck/test.mjs (najpierw node build.mjs deck).
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, tmpDir, sleep, contrast, sideScroll, smallTargets } from '../test/lib.mjs';

const FILE = path.join(ROOT, 'deck', 'deck.html');
const dir = tmpDir('deck');
const text = readFileSync(FILE, 'utf8');

/** Mały prawdziwy plik PNG w jednym kolorze, złożony w teście (żadnych cudzych obrazków). */
function png(w, h, [r, g, b]) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const file = (name, data, type) => { const p = path.join(dir, name); writeFileSync(p, data); return p; };

const values = (page) => page.locator('.deckgrid .pc .v').allInnerTexts();
const names = (page) => page.locator('.deckgrid .pc .n').allInnerTexts();
const inTool = async (page, fn) => { const root = await page.evaluateHandle(() => document.getElementById('tool').shadowRoot); try { return await page.evaluate(fn, root); } finally { await root.dispose(); } };
const pick = (page, v) => page.locator(`.pc[data-v="${v}"]`).click();
const held = (page) => inTool(page, (root) => { const d = root.querySelector('dialog.show'), b = root.querySelector('#big'); return { open: d.open, up: b.classList.contains('up'), text: d.textContent, label: b.getAttribute('aria-label'), value: (b.querySelector('.bv') || {}).textContent || '', name: (b.querySelector('.bn') || {}).textContent || '' }; });
/** Czy karta i wszystko, co na niej, mieści się na ekranie i w samej karcie. */
const fits = (page) => inTool(page, async (root) => {
  await Promise.all(root.querySelector('#big').getAnimations().map((x) => x.finished.catch(() => 0)));
  const b = root.querySelector('#big'), r = b.getBoundingClientRect(), W = document.documentElement.clientWidth, H = window.innerHeight, bad = [];
  if (r.left < 0 || r.top < 0 || r.right > W + 0.5 || r.bottom > H + 0.5) bad.push(`karta poza ekranem ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} na ${W}×${H}`);
  for (const k of b.children) { const q = k.getBoundingClientRect(); if (!q.width && k.classList.contains('bd')) continue; if (q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5) bad.push(k.className + ' wystaje'); if (k.scrollWidth > k.clientWidth + 1 && k.tagName === 'SPAN') bad.push(k.className + ' ucięte'); }
  const again = root.querySelector('#again').getBoundingClientRect(); if (again.bottom > H + 0.5 || again.right > W + 0.5 || again.left < 0 || (again.top < r.bottom - 0.5 && again.left < r.right - 0.5)) bad.push('przycisk powrotu poza ekranem albo na karcie');
  const v = b.querySelector('.bv'); return { bad, size: v ? parseFloat(getComputedStyle(v).fontSize) : 0, h: r.height, w: r.width };
});

await common(FILE, 'deck', dir);

section('Plik: żadnych cudzych obrazków');
{
  const pics = text.match(/data:image\/(?!svg\+xml)[a-z+]+/g) || [];
  check('w pliku nie ma żadnego obrazka poza własnym znakiem narzędzia (SVG)', pics.length === 0, pics.join(' '));
  check('lista obrazków dołączanych do narzędzia jest pusta', text.includes('/*@PICTURES@*/var SHIPPED = {};/*@END@*/'));
  const own = text.slice(text.indexOf('<script id="app">'));
  check('w tekstach narzędzia nie ma długiej pauzy', !own.includes('—'));
  check('nazwa znaku towarowego pada tylko w nocie o znaku', (own.match(/[Pp]lanning [Pp]oker/g) || []).length === 4, String((own.match(/[Pp]lanning [Pp]oker/g) || []).length));
}

section('Karty i skale');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  check('na start: 1 2 3 5 8 13 21, 9000+ i przerwa', (await values(page)).join(' ') === '1 2 3 5 8 13 21 9000+ Break', (await values(page)).join(' '));
  check('każda karta ma własny rysunek (SVG), żadna nie ma obrazka z pliku', await page.locator('.deckgrid .pc svg.pic').count() === 9 && await page.locator('.deckgrid img').count() === 0);
  const drawings = await inTool(page, (root) => [...root.querySelectorAll('.deckgrid .pc svg.pic')].map((s) => s.outerHTML.length + ':' + s.querySelectorAll('*').length + ':' + s.firstChild.getAttribute('fill')));
  check('dziewięć rysunków, każdy inny', new Set(drawings).size === 9, drawings.join(' '));
  check('karta ma nazwę dla czytnika ekranu', await page.locator('.pc[data-v="13"]').getAttribute('aria-label') === '13, Deep water');
  const en = await names(page);
  await page.locator('input[value=tee]').check();
  check('skala koszulkowa: XS S M L XL XXL, „?” i przerwa', (await values(page)).join(' ') === 'XS S M L XL XXL ? Break');
  check('skala koszulkowa: pierwsza karta jest trywialna, ostatnia przebija sufit', (await names(page))[0] === 'Trivial' && (await names(page))[5] === 'Through the roof');
  check('są dwa zestawy: liczby i koszulki', await page.locator('.deckgrid').count() === 1 && await page.locator('fieldset.seg input[value=fib], fieldset.seg input[value=tee], fieldset.seg input[value=two]').count() === 2);
  await page.locator('input[value=tee]').check();
  check('koszulki mają „?” zamiast 9000+', (await values(page)).join(' ') === 'XS S M L XL XXL ? Break');
  check('wybór skali ma opis dla czytnika ekranu', await page.locator('input[value=fib]').getAttribute('aria-label') === '1, 2, 3, 5, 8, 13, 21');
  await page.locator('input[value=fib]').check();
  check('ściągawka: tyle wierszy, ile kart, każdy z nazwą i opisem', await page.locator('.meanings li').count() === 9 && (await page.locator('.meanings li p').allInnerTexts()).every((x) => x.length > 15));
  await page.locator('#lang').click();
  const pl = await names(page);
  check('po polsku: inne nazwy kart, ta sama liczba', pl.length === 9 && pl.every((n, i) => n !== en[i]) && pl[0] === 'Trywialne', pl.join(', '));
  check('po polsku karta przerwy nazywa się „Przerwa”', (await values(page))[8] === 'Przerwa');
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Karta w górze');
{
  const t = await open(FILE, { lang: 'en', width: 390, height: 844, touch: true });
  const { page } = t;
  await pick(page, '13');
  let h = await held(page);
  check('wybrana karta otwiera się zakryta', h.open && !h.up);
  check('zakryta karta nie zdradza wartości ani nazwy: ani na ekranie, ani czytnikowi ekranu', !/13|Deep water/.test(h.text) && !/13|Deep water/.test(h.label), h.text.slice(0, 80));
  check('pod zakrytą kartą jest podpowiedź', h.text.includes('Hold up your phone'));
  await page.locator('#big').click();
  h = await held(page);
  check('dotknięcie odkrywa: wartość i nazwa', h.up && h.value === '13' && h.name === 'Deep water' && h.label.includes('13, Deep water'));
  let f = await fits(page);
  check('odkryta karta mieści się na telefonie, wartość ma co najmniej 120 px', f.bad.length === 0 && f.size >= 120, f.bad.join(' | ') + ' ' + Math.round(f.size) + ' px');
  check('karta zajmuje większość ekranu telefonu', f.w >= 340 && f.h >= 470, Math.round(f.w) + '×' + Math.round(f.h));
  const con = await inTool(page, (root) => { const v = root.querySelector('#big .bv'), lum = (c) => { const p = c.match(/\d+/g).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; }; const a = lum(getComputedStyle(v).color), b = lum(getComputedStyle(root.querySelector('#big')).backgroundColor); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); });
  check('wartość na karcie: kontrast co najmniej 12', con >= 12, con.toFixed(1));
  await page.screenshot({ path: path.join(SHOTS, 'deck-karta-13.png') });
  await page.locator('#big').click();
  h = await held(page);
  check('drugie dotknięcie zakrywa kartę z powrotem', h.open && !h.up && !/13/.test(h.text));
  await page.locator('#again').click();
  check('„Pick another card” wraca do kart', !(await held(page)).open);

  // wszystkie karty wszystkich skal, w obu językach, na małym telefonie i na telefonie trzymanym poziomo
  for (const size of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    const bad = [];
    for (const lang of ['en', 'pl']) {
      for (const s of ['fib', 'tee']) {
        await page.locator(`input[value=${s}]`).check();
        const n = await page.locator('.deckgrid .pc').count();
        for (let i = 0; i < n; i++) {
          await page.locator('.deckgrid .pc').nth(i).click(); await page.locator('#big').click();
          const r = await fits(page), now = await held(page);
          if (r.bad.length || !now.up || !now.value) bad.push(`${lang} ${s} ${now.value}: ${r.bad.join(', ')}`);
          await page.keyboard.press('Escape');
        }
      }
      await page.locator('#lang').click();
    }
    if (size.width === 844) { await page.locator('input[value=fib]').check(); await pick(page, '13'); await page.locator('#big').click(); await fits(page); await page.screenshot({ path: path.join(SHOTS, 'deck-telefon-poziomo.png') }); await page.keyboard.press('Escape'); }
    check(`każda karta każdej skali mieści się w całości, oba języki: ${size.width}×${size.height}`, bad.length === 0, bad.slice(0, 4).join(' | '));
  }
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();

  const m = await open(FILE, { lang: 'en', width: 390, height: 844, touch: true, reduce: false });
  await pick(m.page, '5');
  check('z animacją: karta obraca się krótko', await inTool(m.page, (root) => getComputedStyle(root.querySelector('#big')).animationDuration) === '0.28s');
  await m.context.close();
  const c = await open(FILE, { lang: 'en', width: 390, height: 844, touch: true });
  await pick(c.page, '5');
  check('ograniczony ruch: bez animacji', parseFloat(await inTool(c.page, (root) => getComputedStyle(root.querySelector('#big')).animationDuration)) < 0.001);
  await c.context.close();
}

section('Klawiatura');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const active = () => inTool(page, (root) => { const a = root.activeElement; return a ? (a.id || a.getAttribute('data-v') || a.value || a.className || a.tagName) : ''; });
  const order = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); order.push(await active()); if (order.at(-1) === '1') break; }
  check('klawiszem Tab da się dojść do pierwszej karty', order.at(-1) === '1', order.join(' > '));
  await page.keyboard.press('Enter');
  check('Enter otwiera kartę zakrytą, fokus jest na karcie', (await held(page)).open && !(await held(page)).up && await active() === 'big');
  const ring = await inTool(page, (root) => { const cs = getComputedStyle(root.querySelector('#big')); return cs.outlineStyle + ' ' + cs.outlineWidth; });
  check('fokus z klawiatury jest widoczny (obrys)', /solid 3px/.test(ring), ring);
  await page.keyboard.press('Enter');
  check('Enter odkrywa kartę, fokus zostaje na karcie', (await held(page)).up && (await held(page)).value === '1' && await active() === 'big');
  await page.keyboard.press('Space');
  check('spacja zakrywa kartę', !(await held(page)).up);
  await page.keyboard.press('Escape');
  check('Escape zamyka kartę, fokus wraca na wybraną kartę', !(await held(page)).open && await active() === '1');
  // ciekawostki strzałkami
  await page.locator('input[value=facts]').check();
  await page.locator('#fnext').focus();
  const first = await page.locator('.fact h2').innerText();
  await page.keyboard.press('ArrowRight');
  const second = await page.locator('.fact h2').innerText();
  await page.keyboard.press('ArrowLeft');
  check('ciekawostki: strzałki w prawo i w lewo', second !== first && await page.locator('.fact h2').innerText() === first);
  await t.context.close();
}

section('Własne obrazki');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const kinds = () => inTool(page, (root) => Object.fromEntries([...root.querySelectorAll('.deckgrid .pc')].map((b) => [b.getAttribute('data-v'), b.querySelector('img') ? (b.querySelector('img').src.startsWith('blob:') ? 'own' : 'other') : 'drawing'])));
  check('przed wyborem: przycisk powrotu do rysunków jest schowany', await page.locator('#drop').isHidden());
  const good = [file('13.png', png(40, 40, [200, 30, 30])), file('q.png', png(40, 40, [30, 30, 200])), file('zefiryna.png', png(40, 40, [30, 200, 30]))];
  const wrong = [file('notatka.txt', 'to nie jest obrazek'), file('zepsuty.png', Buffer.from('to tylko udaje obrazek'))];
  await page.locator('input[type=file]').setInputFiles([...good, ...wrong]);
  await page.locator('#drop').waitFor({ state: 'visible', timeout: 8000 });
  let k = await kinds();
  check('plik „13.png” trafia na kartę 13, „q.png” na kartę „?”', k['13'] === 'own' && k['?'] === 'own', JSON.stringify(k));
  check('plik o innej nazwie trafia na pierwszą wolną kartę', k['1'] === 'own' && k['2'] === 'drawing' && k['21'] === 'drawing');
  const msg = await page.locator('.side .msg').innerText();
  check('komunikat: 3 obrazki na kartach, 2 pliki pominięte', msg.includes('Pictures on the cards: 3') && msg.includes('Left out: 2'), msg);
  check('ściągawka pokazuje te same obrazki', await page.locator('.meanings img').count() === 3);
  await pick(page, '13'); await page.locator('#big').click();
  check('odkryta karta pokazuje własny obrazek', await page.locator('#big img.pic').count() === 1 && (await fits(page)).bad.length === 0, (await fits(page)).bad.join(' | '));
  await page.keyboard.press('Escape');
  await page.locator('input[value=tee]').check();
  k = await kinds();
  check('po zmianie skali obrazek zostaje przy tym samym znaczeniu (13 i XL to „Deep water”)', k['XL'] === 'own' && k['?'] === 'own' && k['XS'] === 'own', JSON.stringify(k));
  await page.locator('#lang').click();
  check('po zmianie języka obrazki zostają', Object.values(await kinds()).filter((x) => x === 'own').length === 3);
  await page.locator('#lang').click();
  await page.screenshot({ path: path.join(SHOTS, 'deck-wlasne-obrazki.png'), fullPage: true });
  await page.locator('#drop').click();
  check('„Back to the drawings” przywraca rysunki i chowa się', Object.values(await kinds()).every((x) => x === 'drawing') && await page.locator('#drop').isHidden() && await page.locator('.side .msg').innerText() === '');
  // Wymuszona odwrotna kolejność zakończenia odczytów.
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    const create = URL.createObjectURL, files = {}, pending = [];
    window.pictureReads = {release() { window.pictureReads.restore(); pending.splice(0).forEach((go) => go()); }};
    URL.createObjectURL = (file) => { const url = create.call(URL, file); files[url] = file.name; return url; };
    Object.defineProperty(HTMLImageElement.prototype, 'src', {...descriptor, set(url) {
      if (files[url] === 'first.png') pending.push(() => descriptor.set.call(this, url));
      else { if (files[url] === 'second.png') this.addEventListener('load', () => { window.pictureReads.secondDone = true; }, {once:true}); descriptor.set.call(this, url); }
    }});
    window.pictureReads.restore = () => { URL.createObjectURL = create; Object.defineProperty(HTMLImageElement.prototype, 'src', descriptor); };
  });
  await page.locator('input[type=file]').setInputFiles([file('first.png', png(8,8,[200,20,20])), file('second.png', png(8,8,[20,20,200]))]);
  await page.waitForFunction(() => window.pictureReads.secondDone);
  await page.evaluate(() => window.pictureReads.release());
  await page.locator('#drop').waitFor({state:'visible'});
  const colours = await inTool(page, async (root) => {
    const images = [...root.querySelectorAll('.deckgrid .pc img')].slice(0,2);
    return Promise.all(images.map(async (img) => { await img.decode(); const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'); ctx.drawImage(img,0,0); return [...ctx.getImageData(0,0,1,1).data].slice(0,3).join(','); }));
  });
  check('nienazwane obrazki zachowują kolejność plików przy odwrotnym odczycie', colours.join('|') === '200,20,20|20,20,200');
  await page.evaluate(() => window.pictureReads.restore());
  await page.locator('#drop').click();
  // obrazek SVG z kodem w środku: kod się nie wykonuje
  await page.locator('input[type=file]').setInputFiles([file('1.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" onload="window.hacked=1"><script>window.hacked=1</script><rect width="20" height="20" fill="red"/></svg>')]);
  await page.locator('#drop').waitFor({ state: 'visible', timeout: 8000 });
  check('obrazek SVG z kodem w środku: kod się nie wykonuje', await page.evaluate(() => !window.hacked));
  // za dużo plików naraz
  await page.locator('input[type=file]').setInputFiles(Array.from({ length: 14 }, (_, i) => file('nadmiar' + i + '.png', png(8, 8, [i * 10, 90, 90]))));
  await page.waitForFunction(() => /Left out/.test(document.getElementById('tool').shadowRoot.querySelector('.side .msg').textContent), null, { timeout: 8000 });
  const many = await page.locator('.side .msg').innerText();
  check('14 plików naraz: 8 kart dostaje obrazek, reszta jest pominięta z komunikatem', many.includes('Left out: 6') && Object.values(await kinds()).filter((x) => x === 'own').length === 8, many);
  check('nic nie próbowało wyjść do sieci, bez błędów strony', t.seen.requests.length === 0 && t.seen.errors.length === 0, [...t.seen.requests, ...t.seen.errors].join(' ').slice(0, 300));
  await t.context.close();
}

section('Karty do druku');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.evaluate(() => { window.print = () => { window.printed = (window.printed || 0) + 1; }; });
  check('na ekranie arkusza do druku nie widać', await page.locator('.sheet').isHidden());
  await page.locator('#print').click();
  check('„Print the cards” wywołuje druk przeglądarki', await page.evaluate(() => window.printed) === 1);
  await page.emulateMedia({ media: 'print' });
  const seen = await inTool(page, (root) => ({ cards: [...root.querySelectorAll('.sheet .pcard')].filter((c) => c.getBoundingClientRect().height > 100).length, rest: ['.top', '.foot', '.views', '.cardsBox', '.ruler'].filter((s) => getComputedStyle(root.querySelector(s)).display !== 'none'), texts: [...root.querySelectorAll('.sheet .pcard')].map((c) => c.querySelector('.pv').textContent + '|' + c.querySelector('h3').textContent + '|' + (c.querySelector('p').textContent.length > 15)) }));
  check('w druku jest 9 kart z wartością, nazwą i opisem, a reszty strony nie ma', seen.cards === 9 && seen.rest.length === 0 && seen.texts[5] === '13|Deep water|true', JSON.stringify(seen).slice(0, 200));
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  writeFileSync(path.join(dir, 'karty.pdf'), pdf);
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  check('wydruk: 9 kart na 3 stronach A4 (po 4 na stronie)', pages === 3, pages + ' stron');
  await page.emulateMedia({ media: 'screen' });
  await page.locator('input[value=tee]').check();
  await page.emulateMedia({ media: 'print' });
  check('druk idzie za wybraną skalą', await inTool(page, (root) => root.querySelector('.sheet .pv').textContent) === 'XS');
  await t.context.close();
}

section('Rozgrzewka');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.locator('input[value=warm]').check();
  check('wstęp mówi, o co chodzi, i ma przycisk startu', (await page.locator('.warmBox').innerText()).includes('90% sure') && await page.locator('#start').count() === 1);
  await page.locator('#start').click();
  check('po starcie: pytanie 1 z 10, fokus w pierwszym polu', (await page.locator('.qn').first().innerText()) === 'Question 1 of 10' && await inTool(page, (root) => root.activeElement && root.activeElement.id) === 'lo');
  const q1 = await page.locator('.warmBox h2').innerText();
  await page.locator('#check').click();
  check('puste pola: prośba o dwie liczby, pytanie zostaje', (await page.locator('.warmBox .msg.bad').innerText()).includes('two numbers') && await page.locator('.warmBox h2').innerText() === q1);
  await page.locator('#lo').fill('abc'); await page.locator('#hi').fill('5');
  await page.locator('#check').click();
  check('litery zamiast liczby: prośba o dwie liczby', (await page.locator('.warmBox .msg.bad').innerText()).includes('two numbers'));
  await page.locator('#lo').fill('9'); await page.locator('#hi').fill('5');
  await page.locator('#check').click();
  check('pierwsza liczba większa od drugiej: komunikat', (await page.locator('.warmBox .msg.bad').innerText()).includes('smaller one'));

  // lata są pisane bez przecinka (1791), a pytania są losowane, więc przecinki się tu nie liczą
  // cała runda z tym samym przedziałem; test sam liczy, czy odpowiedź jest w środku
  const seenQ = new Set(); let years = 0, wrong = [], hits = 0;
  const number = (s) => Number(s.replace(/^about /, '').split('\u00a0')[0].replace(/,/g, ''));
  for (let i = 0; i < 10; i++) {
    const q = await page.locator('.warmBox h2').innerText(); seenQ.add(q);
    await page.locator('#lo').fill('1,000'); await page.locator('#hi').fill('10000.5');
    if (i === 0) { await page.locator('#hi').press('Enter'); } else await page.locator('#check').click();
    const told = await page.locator('.told').innerText(), ans = await page.locator('.told span b').innerText(), v = number(ans);
    const inside = v >= 1000 && v <= 10000.5; if (inside) hits++;
    if (told.includes('Inside your range') !== inside || isNaN(v)) wrong.push(q + ' → ' + ans);
    if (/^Year/.test(q)) { years++; if (!/^\d{4}$/.test(ans)) wrong.push('rok z odstępem: ' + ans); }
    if (i === 0) {
      check('Enter w polu sprawdza; pola pokazują, jak liczby zostały odczytane', (await page.locator('#lo').inputValue()).replace(',', '') === '1000' && (await page.locator('#hi').inputValue()).replace(',', '') === '10000.5', await page.locator('#hi').inputValue());
      check('po sprawdzeniu: źródło odpowiedzi i fokus na „Next question”', (await page.locator('.told .hint').innerText()).length > 3 && await inTool(page, (root) => root.activeElement.id) === 'next');
      await page.locator('#lo').press('Enter'); await page.locator('#hi').press('Enter');
      check('powtórny Enter zachowuje odpowiedź', await page.locator('.told').innerText() === told);
    }
    if (i === 4) { await page.locator('#lang').click(); check('zmiana języka w połowie rundy: to samo pytanie, wynik zostaje', (await page.locator('.qn').first().innerText()) === 'Pytanie 5 z 10' && await page.locator('.told').count() === 1); await page.locator('#lang').click(); }
    await page.locator('#next').click();
  }
  check('10 różnych pytań w rundzie', seenQ.size === 10);
  check('„w przedziale” i „poza” zgadzają się z liczeniem w teście we wszystkich 10 pytaniach', wrong.length === 0, wrong.join(' | '));
  const score = await page.locator('.score').innerText();
  check('wynik: tyle trafień, ile policzył test', score.startsWith(hits + ' / 10'), score.replace(/\n/g, ' ') + ' / test: ' + hits);
  check('pod wynikiem lista 10 odpowiedzi z własnymi przedziałami', await page.locator('.answers li').count() === 10 && (await page.locator('.answers li small').first().innerText()).replace(/,/g, '').includes('1000 – 10000.5'));
  await page.screenshot({ path: path.join(SHOTS, 'deck-rozgrzewka-wynik.png'), fullPage: true });

  // kilka rund: pytania się zmieniają, bardzo szerokie przedziały dają 10 na 10, zerowe 0 na 10
  const all = new Set(seenQ);
  for (const [lo, hi, want] of [['0', '99999999999', '10 / 10'], ['0', '0,5', '0 / 10']]) {
    await page.locator('#start').click();
    for (let i = 0; i < 10; i++) { all.add(await page.locator('.warmBox h2').innerText()); await page.locator('#lo').fill(lo); await page.locator('#hi').fill(hi); await page.locator('#check').click(); await page.locator('#next').click(); }
    check(`przedział ${lo} do ${hi} w każdym pytaniu daje ${want}`, (await page.locator('.score').innerText()).startsWith(want), (await page.locator('.score').innerText()).replace(/\n/g, ' '));
  }
  check('w trzech rundach pojawiło się co najmniej 14 z 20 pytań', all.size >= 14 && all.size <= 20, String(all.size));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();

  // zapis liczb po polsku
  const p = await open(FILE, { lang: 'pl' });
  await p.page.locator('input[value=warm]').check(); await p.page.locator('#start').click();
  // pytania są losowe, a rok zapisuje się bez odstępów
  const gap = /^Rok/.test(await p.page.locator('.warmBox h2').innerText()) ? '' : '\u00a0';
  await p.page.locator('#lo').fill('1.000'); await p.page.locator('#hi').fill('2 000 000,5'); await p.page.locator('#check').click();
  check('po polsku: „1.000” to tysiąc, „2 000 000,5” to dwa miliony i pół', (await p.page.locator('#lo').inputValue()) === `1${gap}000` && (await p.page.locator('#hi').inputValue()) === `2${gap}000${gap}000,5`, await p.page.locator('#hi').inputValue());
  await p.page.locator('#next').click();
  await p.page.locator('#lo').fill('42,195'); await p.page.locator('#hi').fill('42,2'); await p.page.locator('#check').click();
  check('po polsku: przecinek jest znakiem dziesiętnym', (await p.page.locator('#lo').inputValue()) === '42,195' && (await p.page.locator('#hi').inputValue()) === '42,2');
  await p.context.close();
}

section('Pytania i ciekawostki: treść');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.locator('input[value=facts]').check();
  const read = async () => { const out = []; for (let i = 0; i < 14; i++) { out.push({ tag: await page.locator('.fact .tag').innerText(), title: await page.locator('.fact h2').innerText(), text: await page.locator('.fact p').last().innerText(), n: await page.locator('.nav .qn').innerText() }); await page.locator('#fnext').click(); } return out; };
  const en = await read();
  check('14 ciekawostek, licznik od 1 / 14 do 14 / 14, potem od początku', en.length === 14 && en[0].n === '1 / 14' && en[13].n === '14 / 14' && await page.locator('.nav .qn').innerText() === '1 / 14');
  check('każda ciekawostka jest inna i krótka (do 60 słów)', new Set(en.map((f) => f.title)).size === 14 && en.every((f) => f.text.split(/\s+/).length <= 60 && f.text.length > 80), en.map((f) => f.text.split(/\s+/).length).join(','));
  await page.locator('#lang').click();
  const pl = await read();
  check('po polsku: 14 innych tekstów', pl.every((f, i) => f.text !== en[i].text && f.title !== en[i].title));
  const words = [...en, ...pl].map((f) => f.tag + ' ' + f.title + ' ' + f.text).join(' ');
  check('w ciekawostkach nie ma długiej pauzy ani nawiasów z kodem', !/—|<|>/.test(words));
  await page.locator('#fback').click();
  check('„Poprzednia” cofa do ostatniej', await page.locator('.nav .qn').innerText() === '14 / 14');
  await page.screenshot({ path: path.join(SHOTS, 'deck-ciekawostka-pl.png'), fullPage: true });
  await t.context.close();
}

section('Zapisana kopia');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await page.locator('input[type=file]').setInputFiles([file('scholastyka-13.png', png(30, 30, [1, 2, 3]))]);
  await page.locator('#drop').waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('input[value=warm]').check(); await page.locator('#start').click();
  await page.locator('#lo').fill('7654321'); await page.locator('#hi').fill('87654321'); await page.locator('#check').click();
  await page.locator('input[value=cards]').check(); await page.locator('input[value=tee]').check();
  await pick(page, 'XL'); await page.locator('#big').click();
  const to = path.join(dir, 'zapisana-strona.html');
  const html = await savedAs(page, to);
  const found = ['7654321', '7,654,321', '"blob:', 'scholastyka', '<img'].filter((x) => html.includes(x));
  check('kopia „Zapisz stronę jako” (HTML) nie zawiera odpowiedzi, obrazków ani wybranej karty', found.length === 0, found.join(','));
  await t.context.close();
  const c = await open(to, { lang: 'en' });
  check('zapisana kopia startuje czysto: skala 1 do 21, żadna karta nie jest w górze, rozgrzewka od początku', (await values(c.page)).join(' ') === '1 2 3 5 8 13 21 9000+ Break' && !(await held(c.page)).open && await c.page.locator('#tool').count() === 1 && await c.page.locator('.deckgrid img').count() === 0);
  await pick(c.page, '8'); await c.page.locator('#big').click();
  check('zapisana kopia działa: karta się odkrywa', (await held(c.page)).value === '8');
  check('zapisana kopia: nic nie próbowało wyjść do sieci, bez błędów', c.seen.requests.length === 0 && c.seen.errors.length === 0, [...c.seen.requests, ...c.seen.errors].join(' ').slice(0, 200));
  await c.context.close();
}

await looks(FILE, 'deck', async (page, v) => {
  if (v.width === 390 && !v.dark) { await pick(page, '8'); await page.locator('#big').click(); }
  else if (v.width === 390) { await pick(page, '21'); }
  else if (v.dark) { await page.locator('input[value=warm]').check(); await page.locator('#start').click(); await page.locator('#lo').fill('100'); await page.locator('#hi').fill('5000'); await page.locator('#check').click(); }
  else { await page.locator('input[value=tee]').check(); }
});

section('Wygląd pozostałych widoków');
{
  for (const v of [{ n: 'telefon-jasny', dark: false }, { n: 'telefon-ciemny', dark: true, lang: 'pl' }]) {
    for (const view of ['warm', 'facts']) {
      const t = await open(FILE, { width: 390, height: 844, touch: true, dark: v.dark, lang: v.lang || 'en' });
      await t.page.locator(`input[value=${view}]`).check();
      if (view === 'warm') { await t.page.locator('#start').click(); await t.page.locator('#lo').fill('1'); await t.page.locator('#hi').fill('2'); await t.page.locator('#check').click(); }
      const c = await contrast(t.page), s = await sideScroll(t.page), small = await smallTargets(t.page);
      check(`${view}, ${v.n}: kontrast, bez przewijania w bok, cele dotyku`, c.bad.length === 0 && s.length === 0 && small.length === 0, [...c.bad, ...s, ...small].slice(0, 4).join(' | '));
      await t.page.screenshot({ path: path.join(SHOTS, `deck-${v.n}-${view}.png`), fullPage: true });
      if (view === 'warm') { for (let i = 0; i < 10; i++) { if (i) { await t.page.locator('#lo').fill('1'); await t.page.locator('#hi').fill('5000'); await t.page.locator('#check').click(); } await t.page.locator('#next').click(); }
        const c2 = await contrast(t.page), s2 = await sideScroll(t.page);
        check(`wynik rozgrzewki, ${v.n}: kontrast, bez przewijania w bok`, c2.bad.length === 0 && s2.length === 0, [...c2.bad, ...s2].slice(0, 4).join(' | '));
        await t.page.screenshot({ path: path.join(SHOTS, `deck-${v.n}-wynik.png`), fullPage: true }); }
      await t.context.close();
    }
  }
  const t = await open(FILE, { width: 390, height: 844, touch: true, dark: true, lang: 'pl', scale: 2 });
  await pick(t.page, '21'); await t.page.screenshot({ path: path.join(SHOTS, 'deck-telefon-zakryta-pl.png') });
  await t.page.locator('#big').click(); await sleep(300); await t.page.screenshot({ path: path.join(SHOTS, 'deck-telefon-odkryta-pl.png') });
  await t.context.close();
  note('zrzuty ekranu: ' + SHOTS);
}

await done();
