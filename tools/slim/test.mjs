// Testy „Handy Slim”. Uruchomienie: node slim/test.mjs (po node build.mjs slim).
// Pliki PDF do testów pisze test/make.mjs od zera, obrazy JPEG, CMYK i JPEG 2000 robi z naszych pikseli systemowy sips.
// Plik z hasłem robi systemowy PDFKit (../pdf/test/pdfkit.swift). Dane są zmyślone.
// Wynik sprawdzają narzędzia NIEZALEŻNE od bibliotek, które go zrobiły: poppler (pdfinfo, pdftotext, pdfimages, pdftoppm)
// i PDFKit z macOS, do tego rozpakowanie strumieni przez zlib z Node.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { createServer } from 'node:http';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, tmpDir, sleep, grab, sha256 } from '../test/lib.mjs';
import { report, scanned, plain, loose, png, photo } from './test/make.mjs';

import { slimRegressions, slimPdfRegressions, imagePages } from '../test/regressions.mjs';
await slimRegressions(check);
await slimPdfRegressions(check);
if (process.env.NODE_ONLY === '1') { await done(); process.exit(process.exitCode || 0); }

const FILE = path.join(ROOT, 'slim', 'slim.html');
const dir = tmpDir('slim');
const fx = path.join(dir, 'pliki'); mkdirSync(fx);
const out = path.join(dir, 'wynik'); mkdirSync(out);
const BIN = process.env.POPPLER || '/opt/homebrew/bin';
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256e6, ...o });
const soft = (cmd, args) => { try { return sh(cmd, args); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };

/* ---- niezależne narzędzia ---- */
const KIT = path.join(dir, 'pdfkit');
sh('swiftc', ['-O', path.join(ROOT, 'pdf', 'test', 'pdfkit.swift'), '-o', KIT]);
const kit = (f) => JSON.parse(sh(KIT, ['info', f]));
const pdfinfo = (f, extra = []) => { const o = {}; for (const line of soft(path.join(BIN, 'pdfinfo'), [...extra, f]).split('\n')) { const m = /^([^:]+):\s*(.*)$/.exec(line); if (m) o[m[1].trim()] = m[2]; } return o; };
const texts = (f) => { const p = sh(path.join(BIN, 'pdftotext'), [f, '-']).split('\f'); p.pop(); return p.map((t) => t.trim().replace(/\s+/g, ' ')); };
/** Lista obrazów w pliku według popplera. */
const images = (f) => sh(path.join(BIN, 'pdfimages'), ['-list', f]).split('\n').slice(2).filter(Boolean).map((l) => { const c = l.trim().split(/\s+/); return { page: +c[0], type: c[2], w: +c[3], h: +c[4], color: c[5], bpc: +c[7], enc: c[8], obj: +c[10], xppi: +c[12], size: c[14] }; });
/** Strona narysowana przez poppler w małej rozdzielczości: piksele RGB. */
const pixels = (f, pageNo, name) => {
  const base = path.join(out, name); sh(path.join(BIN, 'pdftoppm'), ['-r', '36', '-f', String(pageNo), '-l', String(pageNo), '-singlefile', f, base]);
  const b = readFileSync(base + '.ppm'); const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString('latin1'));
  return { w: +m[1], h: +m[2], d: b.subarray(m[0].length) };
};
/** Średnia różnica między dwiema narysowanymi stronami (0–255). */
const differ = (a, b) => { if (a.w !== b.w || a.h !== b.h) return 999; let s = 0; for (let i = 0; i < a.d.length; i++) s += Math.abs(a.d[i] - b.d[i]); return s / a.d.length; };
/** Cała treść pliku jako tekst: bajty tak, jak leżą, i każdy strumień rozpakowany przez zlib. */
const inside = (buf) => {
  let all = buf.toString('latin1'); const re = /stream\r?\n/g; let m;
  while ((m = re.exec(all.slice(0, buf.length)))) { const end = buf.indexOf('endstream', m.index); if (end < 0) break; try { all += '\n' + inflateSync(buf.subarray(m.index + m[0].length, end)).toString('latin1'); } catch (e) { /* nie zlib */ } }
  return all;
};
const unzip = (file, to) => { mkdirSync(to, { recursive: true }); return JSON.parse(sh('python3', ['-I', '-c', 'import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); z.extractall(sys.argv[2]); print(json.dumps({"names": z.namelist(), "bad": bad}))', file, to])); };

/* ---- pliki testowe ---- */
const rep = report(fx);
const F = (n) => path.join(fx, n);
writeFileSync(F('large-image.pdf'), imagePages());
writeFileSync(F('report.pdf'), rep.file); writeFileSync(F('twice.pdf'), rep.twice);
writeFileSync(F('tiny.pdf'), plain(['A very small file.']));
writeFileSync(F('loose.pdf'), loose());
writeFileSync(F('signed.pdf'), plain(['Signed agreement, version one.', ...Array.from({ length: 400 }, (_, i) => `Clause ${i + 1}: both sides agree to water the garden every second day.`)], 'signed'));
writeFileSync(F('trap.pdf'), plain(['A file with traps.'], 'trap'));
writeFileSync(F('scan.pdf'), scanned(fx, 16));
writeFileSync(F('scan-colour.pdf'), scanned(fx, 3, true));
sh(KIT, ['lock', F('tiny.pdf'), F('locked.pdf'), 'secret', 'owner']);
writeFileSync(F('broken.pdf'), Buffer.concat([rep.file.subarray(0, 30000), Buffer.from('garbage')]));
writeFileSync(F('half.pdf'), Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'));
writeFileSync(F('not-a-pdf.pdf'), png(40, 30, photo(40, 30)));
writeFileSync(F('empty.pdf'), Buffer.alloc(0));
writeFileSync(F('Zażółć (kopia) #1.pdf'), rep.file);

/* ---- pomocnicze ---- */
const add = (page, names) => page.locator('#files').setInputFiles(names.map(F));
const rows = (page) => page.locator('.file');
async function settle(page, max = 240) { for (let i = 0; i < max * 2; i++) { await sleep(500); const t = await rows(page).allInnerTexts(); if (t.length && !t.some((x) => /Working|Waiting|Pracuję|Czeka/.test(x))) return true; } return false; }
const saveRow = (page, i, to = out) => grab(page, () => rows(page).nth(i).locator('.row-acts .btn').first().click(), to);
const level = async (page, v) => { await page.locator(`input[name=level][value=${v}]`).check({ force: true }); };

const { text } = await common(FILE, 'slim', dir);

section('Cudze części w pliku');
{
  const block = (id) => new RegExp(`<script type="text/plain" id="${id}">\\n([\\s\\S]*?)\\n</script>`).exec(text)[1];
  const vendor = (n) => readFileSync(path.join(ROOT, 'pdf', 'vendor', n));
  check('część robocza PDF.js leży w pliku bez zmian', sha256(Buffer.from(block('pdfworker'))) === sha256(vendor('pdf.worker.mjs')));
  check('oba dekodery wasm bez zmian', sha256(Buffer.from(block('wasm-openjpeg').replace(/\s+/g, ''), 'base64')) === sha256(vendor('openjpeg.wasm')) && sha256(Buffer.from(block('wasm-jbig2').replace(/\s+/g, ''), 'base64')) === sha256(vendor('jbig2.wasm')));
  check('pdf-lib w pliku bez zmian względem kopii w pdf/vendor', text.includes(vendor('pdf-lib.js').toString('utf8')));
  check('teksty licencji bibliotek są w pliku', ['Apache License', 'Copyright (c) 2019 Andrew Dillon', 'OpenJPEG', 'Brotli'].every((w) => text.includes(w)));
  check('w pliku nie ma czcionek ani map znaków z PDF.js', !/LiberationSans-Regular\.ttf[^"']|T1RUTw|AAEAAAA[A-Z]/.test(text.slice(0, text.indexOf('<script type="text/plain" id="wasm-openjpeg">'))) && !/wOFF|d09GR/.test(text) && (text.match(/<script type="text\/plain"/g) || []).length === 4);
}

section('Raport z każdym rodzajem obrazu: ustawienie „Średnio”');
let medium;
{
  const t = await open(FILE, { lang: 'en' });
  await add(t.page, ['report.pdf']);
  check('plik zrobiony', await settle(t.page));
  const row = await rows(t.page).first().innerText();
  check('wiersz pokazuje rozmiar przed, po i zysk', /9[.,]01 MB/.test(row) && /−\d+%/.test(row), row.replace(/\n/g, ' ').slice(0, 120));
  check('wiersz mówi, ile obrazów zmniejszono i ile zostawiono', /Made smaller: \d+/.test(row) && /Left untouched[^:]*: 4\./.test(row));
  const res = medium = await saveRow(t.page, 0);
  const src = F('report.pdf'), si = images(src), ri = images(res.path), by = (list, obj) => list.find((x) => x.obj === obj && x.type === 'image');
  check('kopia jest dużo mniejsza od oryginału', res.data.length < rep.file.length * 0.2, `${rep.file.length} → ${res.data.length}`);
  check('nazwa kopii', res.name === 'report-slim.pdf', res.name);
  const info = pdfinfo(res.path), k = kit(res.path);
  check('poprawny PDF, 3 strony (pdfinfo, PDFKit)', info.Pages === '3' && k.open && k.pages === 3 && !/Error/.test(soft(path.join(BIN, 'pdfinfo'), [res.path])));
  check('tekst każdej strony taki sam jak w oryginale (pdftotext)', JSON.stringify(texts(res.path)) === JSON.stringify(texts(src)) && texts(res.path)[0].includes('Zielona herbata'));
  check('tytuł i autor zostają (pdfinfo)', info.Title === 'Slim test report' && info.Author === 'Ada Przykladowa');
  check('zakładki zostają (PDFKit)', JSON.stringify(k.outline) === JSON.stringify(['Start', 'Kinds of pictures']));
  check('odnośnik zostaje (pdfinfo -url, PDFKit)', /slim-link/.test(soft(path.join(BIN, 'pdfinfo'), ['-url', res.path])) && k.pageList[0].annotations.some((a) => a.url === 'https://example.com/slim-link'));
  check('pole formularza z wpisaną wartością zostaje (PDFKit)', k.pageList[0].annotations.some((a) => a.field === 'name' && a.value === 'FIELD-VALUE-ADA'));
  check('zdjęcie JPEG 400 dpi → 150 dpi (pdfimages)', by(ri, rep.ids.im1).w === 900 && by(ri, rep.ids.im1).h === 600 && by(ri, rep.ids.im1).enc === 'jpeg', JSON.stringify(by(ri, rep.ids.im1)));
  check('zdjęcie bez strat z maską: 150 dpi, JPEG, maska przezroczystości dalej jest', by(ri, rep.ids.im2).w === 600 && by(ri, rep.ids.im2).enc === 'jpeg' && ri.some((x) => x.type === 'smask' && x.w === 600 && x.enc === 'image'));
  check('obraz w formularzu XObject z własną skalą: liczone razem (1000 px na 2,78 cala → 417 px)', by(ri, rep.ids.inForm).w === 417, String(by(ri, rep.ids.inForm).w));
  check('JPEG z polem obrotu Exif nie został obrócony', by(ri, rep.ids.turn).w === 450 && by(ri, rep.ids.turn).h === 300);
  check('szary skan zmniejszony do 150 dpi', by(ri, rep.ids.gray).w === 517 && by(ri, rep.ids.gray).h === 731);
  const same = (id) => { const a = by(si, id), b = by(ri, id); return a.w === b.w && a.h === b.h && a.enc === b.enc && a.color === b.color && a.size === b.size; };
  check('nietknięte: CMYK, JPEG 2000, obraz 1-bitowy, paleta', same(rep.ids.cmyk) && same(rep.ids.jpx) && same(rep.ids.bw) && same(rep.ids.pal));
  check('logo z płaskimi kolorami zostaje bez strat (nie JPEG)', ri.filter((x) => x.w === 600 && x.h === 200).every((x) => x.enc === 'image'));
  check('to samo logo zapisane dwa razy: w kopii jeden obiekt', new Set(ri.filter((x) => x.w === 600 && x.h === 200).map((x) => x.obj)).size === 1 && new Set(si.filter((x) => x.w === 600 && x.h === 200).map((x) => x.obj)).size === 2);
  const diffs = [1, 2, 3].map((n) => differ(pixels(src, n, 'a' + n), pixels(res.path, n, 'b' + n)));
  check('strony narysowane przez poppler wyglądają tak samo jak w oryginale (średnia różnica poniżej 3 z 255)', diffs.every((d) => d < 3), diffs.map((d) => d.toFixed(2)).join(' '));
  const body = inside(res.data);
  check('miniatura strony i prywatne dane programu usunięte', !/\/Thumb\b/.test(body) && !body.includes('PRIVATE-EDITING-DATA') && inside(rep.file).includes('PRIVATE-EDITING-DATA'));
  note(`raport: ${rep.file.length} → ${res.data.length} B (−${Math.round((1 - res.data.length / rep.file.length) * 100)}%)`);

  section('Przed i po');
  await sleep(1500);
  const drawn = () => t.page.evaluate(() => [...document.getElementById('tool').shadowRoot.querySelectorAll('.pane canvas')].map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) ink++; return { w: c.width, h: c.height, ink }; }));
  let d = await drawn();
  check('obie strony narysowane (nie puste)', d.length === 2 && d.every((c) => c.ink > 50 && c.w > 200), JSON.stringify(d));
  check('podpisy z rozmiarami', /Before · 9[.,]01 MB/.test(await t.page.locator('.cap').first().innerText()) && /After · \d+ kB/.test(await t.page.locator('.cap').nth(1).innerText()));
  await t.page.locator('button[aria-label="Next page"]').click(); await sleep(1200);
  check('następna strona', (await t.page.locator('.pageno').innerText()) === 'Page 2 of 3');
  await t.page.locator('input[name=close]').nth(1).check({ force: true }); await sleep(1500);
  d = await drawn();
  check('„Z bliska”: większy rysunek w przewijanym polu', d.length === 2 && d[0].w > 1200 && await t.page.locator('.pane.near').count() === 2, JSON.stringify(d));
  await t.page.locator('.pane').first().evaluate((p) => { p.scrollLeft = 120; p.scrollTop = 80; }); await sleep(300);
  check('obie strony przewijają się razem', await t.page.locator('.pane').nth(1).evaluate((p) => p.scrollLeft === 120 && p.scrollTop === 80));
  await t.page.screenshot({ path: path.join(SHOTS, 'slim-z-bliska.png'), fullPage: true });

  section('Inne ustawienia');
  await level(t.page, 'tidy'); await settle(t.page);
  const tidyRow = (await rows(t.page).first().innerText()).replace(/\n/g, ' ');
  check('„Tylko uporządkuj” na pliku, w którym nie ma czego porządkować: uczciwe „nie zmniejsza”, bez kopii', /Tidying up alone does not make this file smaller/.test(tidyRow) && /Pictures take (9\d|100)%/.test(tidyRow) && await rows(t.page).first().locator('.row-acts .btn').count() === 0, tidyRow.slice(0, 200));
  await add(t.page, ['loose.pdf']); await settle(t.page);
  const tidy = await saveRow(t.page, 1), ti = images(tidy.path), li = images(F('loose.pdf')), ls = readFileSync(F('loose.pdf')).length;
  check('„Tylko uporządkuj” na nieposprzątanym pliku: obrazy takie same co do bajta (pdfimages), powtórzone zdjęcie zapisane raz, plik dużo mniejszy', ti.length === 30 && ti.every((x) => x.w === 400 && x.enc === 'image' && x.size === li[0].size) && new Set(ti.map((x) => x.obj)).size === 1 && new Set(li.map((x) => x.obj)).size === 30 && tidy.data.length < ls * 0.1, `${ls} → ${tidy.data.length}`);
  check('„Tylko uporządkuj”: tekst i wygląd bez zmian', JSON.stringify(texts(tidy.path)) === JSON.stringify(texts(F('loose.pdf'))) && texts(tidy.path)[29].includes('LOOSE page 30 line 40') && differ(pixels(F('loose.pdf'), 7, 'l7'), pixels(tidy.path, 7, 't7')) < 0.01);
  note(`nieposprzątany plik, tylko porządek: ${ls} → ${tidy.data.length} B (−${Math.round((1 - tidy.data.length / ls) * 100)}%)`);
  await rows(t.page).nth(1).locator('.ib').click();
  await level(t.page, 'strong'); await settle(t.page);
  const strong = await saveRow(t.page, 0);
  check('„Mocno”: 96 dpi i mniejszy plik niż „Średnio”', by(images(strong.path), rep.ids.im1).w === 576 && strong.data.length < res.data.length, `${strong.data.length}`);
  await level(t.page, 'light'); await settle(t.page);
  const light = await saveRow(t.page, 0);
  check('„Trochę”: 220 dpi, plik między oryginałem a „Średnio”', by(images(light.path), rep.ids.im1).w === 1320 && light.data.length > res.data.length && light.data.length < rep.file.length);
  note(`raport: trochę ${light.data.length}, średnio ${res.data.length}, mocno ${strong.data.length} B`);
  // klawiatura: strzałka zmienia ustawienie, Tab dochodzi do przycisków
  await t.page.locator('input[name=level][value=light]').focus(); await t.page.keyboard.press('ArrowRight');
  check('klawiatura: strzałka w prawo wybiera następne ustawienie i praca rusza od nowa', await t.page.locator('input[name=level][value=medium]').isChecked());
  await settle(t.page);
  await t.page.locator('#flat').focus(); await t.page.keyboard.press('Space'); await settle(t.page);
  const flat = await saveRow(t.page, 0), ft = texts(flat.path), fi = images(flat.path);
  check('„Zamień każdą stronę w obraz”: trzy strony, każda to jeden obraz, tekstu nie ma (pdftotext)', pdfinfo(flat.path).Pages === '3' && fi.length === 3 && ft.every((x) => x === ''), JSON.stringify(ft));
  check('przy takim pliku jest wyraźne ostrzeżenie o utracie tekstu', /can no longer be selected/.test(await rows(t.page).first().innerText()));
  check('strony w obrazach wyglądają jak oryginał', differ(pixels(src, 1, 'a1'), pixels(flat.path, 1, 'f1')) < 4);
  await t.page.locator('#flat').uncheck({ force: true }); await settle(t.page);
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Duży obraz przy spłaszczaniu');
{
  const t = await open(FILE, {lang:'en'});
  await t.page.locator('#flat').check({force:true}); await add(t.page, ['large-image.pdf']);
  check('spłaszczanie z dużym obrazem kończy pracę', await settle(t.page));
  const text = await rows(t.page).first().innerText();
  check('użytkownik widzi numer strony zostawionej bez zmian', /Pages left untouched.*1\./.test(text), text.slice(0,300));
  const saved = await saveRow(t.page, 0), pics = images(saved.path);
  check('duży obraz zachowany, zwykła strona spłaszczona', pics.some((p) => p.page === 1 && p.w === 9000 && p.h === 8000) && pics.some((p) => p.page === 2 && p.enc === 'jpeg'));
  await t.context.close();
}

section('Pliki, których nie da się zmniejszyć, i pliki szczególne');
{
  const t = await open(FILE, { lang: 'en' });
  writeFileSync(F('again.pdf'), medium.data);
  await add(t.page, ['tiny.pdf', 'again.pdf', 'twice.pdf', 'signed.pdf', 'locked.pdf', 'broken.pdf', 'half.pdf', 'not-a-pdf.pdf', 'empty.pdf']);
  check('wszystkie pliki przerobione albo odrzucone', await settle(t.page));
  const tx = await rows(t.page).allInnerTexts();
  check('mały plik: „nie da się zmniejszyć”, z podziałem na obrazy, czcionki i resztę, bez przycisku zapisu', /cannot be made smaller/.test(tx[0]) && /Pictures take 0%/.test(tx[0]) && await rows(t.page).nth(0).locator('.btn').count() === 0, tx[0].replace(/\n/g, ' '));
  check('plik już zmniejszony tym narzędziem nie jest psuty drugi raz: nie powstaje kopia', /cannot be made smaller/.test(tx[1]), tx[1].replace(/\n/g, ' ').slice(0, 160));
  const tw = await saveRow(t.page, 2);
  check('plik zapisany w miejscu: starego stanu nie ma w kopii, jest w oryginale', inside(rep.twice).includes('OLD-SECRET-DRAFT') && !inside(tw.data).includes('OLD-SECRET-DRAFT') && texts(tw.path)[0].includes('Zielona herbata'));
  check('plik z podpisem: ostrzeżenie, a kopia nie udaje podpisanej', /signed electronically/.test(tx[3]) && !/Adobe\.PPKLite|\/ByteRange/.test(inside((await saveRow(t.page, 3)).data)) && inside(readFileSync(F('signed.pdf'))).includes('Adobe.PPKLite'), tx[3].replace(/\n/g, ' ').slice(0, 200));
  check('plik z hasłem: zrozumiały komunikat, bez kopii', /protected with a password/.test(tx[4]) && /Incorrect password/.test(soft(path.join(BIN, 'pdfinfo'), [F('locked.pdf')])));
  check('plik urwany i plik bez stron: „uszkodzony”', /damaged/.test(tx[5]) && /damaged/.test(tx[6]), (tx[5] + ' / ' + tx[6]).replace(/\n/g, ' ').slice(0, 200));
  check('obraz z nazwą .pdf i plik pusty', /not a PDF/.test(tx[7]) && /empty/.test(tx[8]));
  check('podsumowanie liczy kopie i pliki bez kopii', /Smaller copies: 2\..*Without a copy: 7\./.test(await t.page.locator('.sum').innerText()), await t.page.locator('.sum').innerText());
  const html = await savedAs(t.page, path.join(dir, 'zapisana-strona.html'));
  check('kopia strony z „Zapisz stronę jako” nie zawiera nazw plików', !/twice\.pdf|signed\.pdf|tiny\.pdf|again\.pdf/.test(html));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Pułapki w pliku');
{
  const t = await open(FILE, { lang: 'en' });
  const t0 = Date.now();
  await add(t.page, ['trap.pdf']);
  check('obraz z nieprawdziwymi wymiarami, formularz rysujący sam siebie, strumień 300 MB po rozpakowaniu: praca kończy się sama', await settle(t.page, 120), `${Date.now() - t0} ms`);
  const tx = (await rows(t.page).first().innerText()).replace(/\n/g, ' ');
  check('wynik jest zrozumiały: kopia albo „nie da się zmniejszyć”, bez zawieszenia strony', /−\d+%|cannot be made smaller/.test(tx), tx.slice(0, 200));
  if (await rows(t.page).first().locator('.btn').count()) { const r = await saveRow(t.page, 0); check('kopia pliku z pułapkami dalej jest poprawnym PDF z tym samym tekstem', pdfinfo(r.path).Pages === '1' && texts(r.path)[0].includes('A file with traps.')); }
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Skany, zatrzymanie, kilka plików, ZIP');
{
  const t = await open(FILE, { lang: 'en' });
  const size = readFileSync(F('scan.pdf')).length;
  await add(t.page, ['scan.pdf']);
  await t.page.waitForFunction(() => /pictures: [3-9]/.test(document.getElementById('tool').shadowRoot.querySelector('.file').innerText), null, { timeout: 60000 });
  check('widać postęp: pasek i numer obrazu', await t.page.locator('progress').isVisible() && /Working: pictures: \d+ of 16/.test(await rows(t.page).first().innerText()));
  await t.page.locator('.listbox .row .btn', { hasText: 'Stop' }).click(); await sleep(800);
  check('„Zatrzymaj” przerywa pracę', /Stopped/.test(await rows(t.page).first().innerText()) && !(await t.page.locator('progress').isVisible()));
  const t0 = Date.now();
  await t.page.locator('.listbox .row .btn', { hasText: 'Start again' }).click();
  check('„Zacznij od nowa” kończy pracę', await settle(t.page));
  const secs = (Date.now() - t0) / 1000;
  const res = await saveRow(t.page, 0), ri = images(res.path);
  check('skan 16 stron 300 dpi: 150 dpi, 16 stron, wygląd zachowany', ri.length === 16 && ri.every((x) => x.w === 1240 && x.h === 1754) && pdfinfo(res.path).Pages === '16' && differ(pixels(F('scan.pdf'), 5, 's5'), pixels(res.path, 5, 'r5')) < 4, `${differ(pixels(F('scan.pdf'), 5, 's5'), pixels(res.path, 5, 'r5')).toFixed(2)}`);
  note(`skan szary 16 stron: ${size} → ${res.data.length} B (−${Math.round((1 - res.data.length / size) * 100)}%), ${secs.toFixed(1)} s`);
  await add(t.page, ['scan-colour.pdf', 'Zażółć (kopia) #1.pdf', 'tiny.pdf']);
  await settle(t.page);
  const cs = readFileSync(F('scan-colour.pdf')).length, cr = await saveRow(t.page, 1);
  note(`skan kolorowy 3 strony: ${cs} → ${cr.data.length} B (−${Math.round((1 - cr.data.length / cs) * 100)}%)`);
  const zip = await grab(t.page, () => t.page.locator('.listbox .btn.big').click(), out);
  const u = unzip(zip.path, path.join(out, 'zip'));
  check('ZIP z trzema kopiami: poprawny (python zipfile), polskie litery w nazwie, każdy plik to PDF', u.bad === null && JSON.stringify(u.names) === JSON.stringify(['scan-slim.pdf', 'scan-colour-slim.pdf', 'Zażółć (kopia) #1-slim.pdf']) && u.names.every((n) => pdfinfo(path.join(out, 'zip', n)).Pages), JSON.stringify(u));
  await rows(t.page).nth(0).locator('.ib').click();
  check('zdjęcie pliku z listy: zostają trzy wiersze, fokus na następnym', await rows(t.page).count() === 3 && await t.page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.classList.contains('ib')));
  await t.page.locator('.listbox .row .btn', { hasText: 'Clear the list' }).click();
  check('„Wyczyść listę” wraca do pustego startu', await rows(t.page).count() === 0 && await t.page.locator('.dropzone').isVisible() && !(await t.page.locator('.compare').isVisible()));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('PDF zrobiony przez Chrome (druk strony do pliku)');
{
  const t = await open(FILE, { lang: 'en' });
  const p2 = await t.context.newPage();
  const shot = 'data:image/png;base64,' + png(1600, 1200, photo(1600, 1200)).toString('base64');
  await p2.setContent(`<html><body style="font: 16px Georgia"><h1>Kwartalny przegląd ogrodu</h1><p>Zażółć gęślą jaźń. Tekst strony ma zostać tekstem.</p><p><a href="https://example.com/garden">Odnośnik do ogrodu</a></p><img src="${shot}" style="width:12cm"><h2>Druga część</h2><p>${'Akapit o grządkach i kompoście. '.repeat(40)}</p><img src="${shot}" style="width:5cm"></body></html>`);
  writeFileSync(F('chrome.pdf'), await p2.pdf({ format: 'A4', printBackground: true })); await p2.close();
  const size = readFileSync(F('chrome.pdf')).length;
  await add(t.page, ['chrome.pdf']);
  check('plik z Chrome zrobiony', await settle(t.page));
  const res = await saveRow(t.page, 0), a = texts(F('chrome.pdf')), b = texts(res.path);
  check('tekst z polskimi literami bez zmian (pdftotext)', JSON.stringify(a) === JSON.stringify(b) && b[0].includes('Zażółć gęślą jaźń'));
  check('odnośnik zostaje, znaczniki dla czytników ekranu zostają (pdfinfo)', /example\.com\/garden/.test(soft(path.join(BIN, 'pdfinfo'), ['-url', res.path])) && pdfinfo(res.path).Tagged === pdfinfo(F('chrome.pdf')).Tagged);
  check('plik mniejszy, wygląd zachowany', res.data.length < size * 0.6 && differ(pixels(F('chrome.pdf'), 1, 'c1'), pixels(res.path, 1, 'd1')) < 3, `${size} → ${res.data.length}`);
  note(`PDF z Chrome: ${size} → ${res.data.length} B (−${Math.round((1 - res.data.length / size) * 100)}%)`);
  await t.context.close();
}

section('Podane przez serwer z nagłówkiem strony dla narzędzi PDF');
{
  const built = readFileSync(FILE), csp = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
  const server = createServer((req, res) => { if (req.url === '/slim/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp }); res.end(built); } else { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const w = await open(FILE, { lang: 'en', url: `http://127.0.0.1:${server.address().port}/slim/` });
  const csps = []; w.page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) csps.push(m.text()); });
  await add(w.page, ['report.pdf']); const ok = await settle(w.page); await sleep(1500);
  const n = await w.page.locator('.pane canvas').count(), res = await saveRow(w.page, 0);
  check('z serwera: praca, podgląd i zapis działają, nic nie jest blokowane, o nic nie pyta', ok && n === 2 && pdfinfo(res.path).Pages === '3' && csps.length === 0 && w.seen.requests.filter((u) => !u.endsWith('/favicon.ico')).length === 0, [...csps, ...w.seen.requests].join(' | ').slice(0, 300));
  await w.context.close(); await new Promise((r) => server.close(r));
}

await looks(FILE, 'slim', async (page, v) => { await add(page, ['report.pdf']); await settle(page); await sleep(1500); });

section('Telefon i język polski');
{
  const t = await open(FILE, { lang: 'pl', width: 390, height: 844, touch: true });
  await add(t.page, ['report.pdf', 'tiny.pdf']); await settle(t.page); await sleep(1200);
  const tx = await rows(t.page).allInnerTexts();
  check('po polsku: wynik i powód', /Obrazy w pliku: 13\. Zmniejszone: \d+/.test(tx[0]) && /nie da się zmniejszyć/.test(tx[1]), tx.join(' / ').replace(/\n/g, ' ').slice(0, 260));
  check('po polsku: bez angielskich resztek w widocznym tekście', !/\b(Save|Compare|Before|After|Page \d|Working|Done|pictures)\b/.test(await t.page.locator('main').innerText()), (await t.page.locator('main').innerText()).match(/\b(Save|Compare|Before|After|Page \d|Working|Done|pictures)\b/)?.[0]);
  const res = await saveRow(t.page, 0);
  check('na telefonie: zapis działa', pdfinfo(res.path).Pages === '3');
  await t.context.close();
}

await done();
