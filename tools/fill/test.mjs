// Testy „Handy Fill”. Uruchomienie: node fill/test.mjs (po node build.mjs fill).
// Wzór i arkusze pisze test/make.mjs od zera, bez bibliotek. Osoby, miejsca i kwoty są zmyślone.
// Wynik sprawdzają narzędzia NIEZALEŻNE od kodu narzędzia: Python (zipfile, xml.dom: poprawność archiwum, XML i powiązań),
// textutil z macOS (czy dokument się otwiera i jaki ma tekst), QuickLook z macOS (czy przykładowy arkusz się otwiera) oraz zwykłe czytanie XML w teście.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { ROOT, check, note, section, open, done, common, looks, tmpDir, sleep, grab } from '../test/lib.mjs';
import { template, workbook, zip } from './test/make.mjs';
import { form } from './test/form.mjs';
import { png, photo } from '../slim/test/make.mjs';

import { fillRegressions } from '../test/regressions.mjs';
await fillRegressions(check);
if (process.env.NODE_ONLY === '1') { await done(); process.exit(process.exitCode || 0); }

const FILE = path.join(ROOT, 'fill', 'fill.html');
const dir = tmpDir('fill');
const fx = path.join(dir, 'pliki'); mkdirSync(fx);
const out = path.join(dir, 'wynik'); mkdirSync(out);
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 512e6, ...o });
const soft = (cmd, args) => { try { return sh(cmd, args); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const F = (n) => path.join(fx, n);
const NB = '\u00A0';

/* ---- niezależne sprawdzanie ---- */
const inspect = (f) => JSON.parse(sh('python3', ['-I', path.join(ROOT, 'scrub', 'test', 'check.py'), f]));
const sound = (r) => r.bad === null && r.xml.length === 0 && r.rels.length === 0 && r.types.length === 0;
const part = (file, name) => sh('python3', ['-I', '-c', 'import zipfile,sys; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', file, name], { encoding: 'buffer' });
/** Rozpakowuje archiwum wynikowe: nazwy tak, jak stoją w archiwum, i pliki w katalogu. */
const unpack = (file, to) => { mkdirSync(to, { recursive: true }); return JSON.parse(sh('python3', ['-I', '-c', 'import zipfile,sys,json,os\nz=zipfile.ZipFile(sys.argv[1]); bad=z.testzip(); names=z.namelist()\nfor i,n in enumerate(names): open(os.path.join(sys.argv[2], str(i)+".docx"),"wb").write(z.read(n))\nprint(json.dumps({"names":names,"bad":bad}))', file, to])); };
const un = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** Teksty akapitów jednej części dokumentu, czytane prosto z XML: kawałki tekstu sklejone, znak nowej linii w miejscu <w:br/>. */
const paras = (xml) => xml.split('</w:p>').map((p) => { let s = ''; const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:br\/>|<w:tab\/>/g; let m; while ((m = re.exec(p))) s += m[1] !== undefined ? un(m[1]) : m[0] === '<w:br/>' ? '\n' : '\t'; return s; }).filter(Boolean);
const docParas = (file, name = 'word/document.xml') => paras(part(file, name).toString('utf8'));
const textutil = (f) => soft('textutil', ['-convert', 'txt', '-stdout', f]);

/* ---- pliki testowe ---- */
const TPL = template(), WB = workbook();
writeFileSync(F('umowa.docx'), TPL); writeFileSync(F('dane.xlsx'), WB); writeFileSync(F('dane1904.xlsx'), workbook({ d1904: true })); writeFileSync(F('wzor.dotx'), template({ dotx: true }));
const csv = (name, text, enc) => writeFileSync(F(name), enc === 'cp1250' ? Buffer.from(sh('python3', ['-I', '-c', 'import sys; sys.stdout.buffer.write(sys.argv[1].encode("cp1250"))', text], { encoding: 'buffer' })) : Buffer.from(text, 'utf8'));
csv('przecinek.csv', '\uFEFFNr,Imię i nazwisko,Miejscowość,Opis\r\n1,"Ćwikła, Żaneta","Łódź ""Stare Miasto""","Pierwsza linia\nDruga linia"\r\n2,Bożydar Źrebak,Żyrardów,\r\n');
csv('srednik.csv', 'Nr;Imię i nazwisko;Miejscowość;Kwota\r\n1;Żaneta Ćwikła;Łódź;1234,50\r\n2;Bożydar Źrebak;Gąski;99,90\r\n', 'cp1250');
csv('tab.tsv', 'Nr\tImię i nazwisko\tMiejscowość\n1\tA, B; C\tTu\n');
csv('podpowiedz.csv', 'sep=|\nNr|Imię i nazwisko\n1|X, Y; Z\n');

/* ---- pomocnicze ---- */
const main = (page) => page.locator('main');
const setTpl = (page, n) => page.locator('#template').setInputFiles(path.isAbsolute(n) ? n : F(n));
const setData = (page, n) => page.locator('#data').setInputFiles(path.isAbsolute(n) ? n : F(n));
const pairs = (page) => page.locator('.pair').evaluateAll((l) => l.map((p) => ({ name: p.querySelector('.pair-name').textContent, col: p.querySelector('.ch-text').textContent, val: p.querySelector('.pair-val').textContent, miss: p.classList.contains('miss') })));
const ready = async (page) => { for (let i = 0; i < 60; i++) { await sleep(250); if (await page.locator('#make').isVisible()) return true; } return false; };
const makeAll = async (page, max = 600) => { await page.locator('#make').click(); for (let i = 0; i < max; i++) { await sleep(250); if (await page.locator('#saveout').isVisible() || (await page.locator('.step .msg.bad[role=alert]').last().innerText()).trim()) break; } return grab(page, () => page.locator('#saveout').click(), out); };
const tplMsg = (page) => page.locator('.two .step').nth(0).locator('.box').innerText();
const dataMsg = (page) => page.locator('.two .step').nth(1).locator('.box').innerText();
let runNo = 0;
const docsOf = (zipFile) => { const to = path.join(out, 'z' + (++runNo)); const u = unpack(zipFile, to); return { ...u, file: (i) => path.join(to, i + '.docx') }; };
const all = (list, want) => want.filter((w) => !list.includes(w));

const { text } = await common(FILE, 'fill', dir);

section('Cudze części mają noty');
check('noty: pdf-lib i cztery kroje pisma z licencjami, dwa bloki (licencje i czcionki), żadnych innych bibliotek', (text.match(/<script type="text\/plain"/g) || []).length === 2 && /WORKS BY OTHER PEOPLE INSIDE HANDY FILL/.test(text) && /SIL OPEN FONT LICENSE/.test(text) && /Andrew Dillon/.test(text) && /Reserved Font\s+Name "Carlito"/.test(text) && !/JSZip|SheetJS|docxtemplater/.test(text));

section('Wzory z samego narzędzia');
{
  const t = await open(FILE, { lang: 'en' });
  const a = await grab(t.page, () => t.page.locator('.intro .btn', { hasText: 'Save the sample template' }).click(), out);
  const b = await grab(t.page, () => t.page.locator('.intro .btn', { hasText: 'Save the sample spreadsheet' }).click(), out);
  check('przykładowy wzór: poprawny DOCX (Python), textutil czyta tekst z polami', a.name === 'sample-confirmation.docx' && sound(inspect(a.path)) && /This confirms that \{\{PERSON\}\} has a place at the workshop “\{\{WORKSHOP\}\}”/.test(textutil(a.path)), textutil(a.path).slice(0, 200));
  sh('qlmanage', ['-t', '-s', '600', '-o', out, b.path], {});
  check('przykładowy arkusz: poprawny XLSX (Python), QuickLook z macOS robi z niego podgląd', b.name === 'sample-list.xlsx' && sound(inspect(b.path)) && existsSync(path.join(out, 'sample-list.xlsx.png')) && readFileSync(path.join(out, 'sample-list.xlsx.png')).length > 5000);
  await t.page.locator('.intro .btn', { hasText: 'Try it with the samples' }).click();
  check('„Wypróbuj na wzorach” wczytuje oba pliki i dopasowuje wszystkie pola', await ready(t.page) && (await pairs(t.page)).map((p) => p.name + '=' + p.col).join(' ') === '{{NUMBER}}=Number {{PERSON}}=Person {{WORKSHOP}}=Workshop {{DATE}}=Date {{AMOUNT}}=Amount {{NOTES}}=Notes', JSON.stringify(await pairs(t.page)).slice(0, 300));
  const z = await makeAll(t.page), d = docsOf(z.path);
  check('trzy dokumenty w ZIP, nazwy z numeru (ukośnik zamieniony)', z.name === 'sample-confirmation-documents.zip' && d.bad === null && JSON.stringify(d.names) === JSON.stringify(['sample-confirmation W 2026 001.docx', 'sample-confirmation W 2026 002.docx', 'sample-confirmation W 2026 003.docx']), JSON.stringify(d.names));
  const tu = textutil(d.file(2));
  check('dokument 3: pole pocięte na trzy kawałki wypełnione, znaki & i < > jako zwykły tekst, data i kwota z arkusza', sound(inspect(d.file(2))) && /This confirms that Ida Perch & Son has a place at the workshop “Bookbinding <for everyone>”\./.test(tu) && /2026-04-09/.test(tu) && /95\.00 EUR/.test(tu) && /Two places/.test(tu) && !/\{\{/.test(tu), tu.slice(0, 300));
  check('dokument 3: nagłówek i stopka też wypełnione', docParas(d.file(2), 'word/header1.xml')[0] === 'Linden Tree Workshop · confirmation W/2026/003' && docParas(d.file(2), 'word/footer1.xml')[0] === 'Document for: Ida Perch & Son');
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Wzór z polami w każdym miejscu i arkusz z każdym rodzajem komórki');
{
  const t = await open(FILE, { lang: 'en' });
  await setTpl(t.page, 'umowa.docx'); await sleep(600);
  const tags = await t.page.locator('.tags li').allInnerTexts();
  check('17 pól znalezionych, z liczbą wystąpień i miejscem (nagłówek, stopka, przypisy)', tags.length === 17 && tags[0] === '{{NR}} ×4, header' && tags.includes('{{Imię i nazwisko}} ×2, footer') && tags.includes('{{MIEJSCOWOŚĆ}} ×4, notes') && tags.includes('{{KOD}} ×2, notes') && tags.includes('{{DŁUGA DATA}}') && tags.includes('{{BRAK}}') && !tags.some((x) => /ROZ|OTWARTE/.test(x)), tags.join(' | '));
  check('ostrzeżenie o niezamkniętych polach (2 miejsca)', /In 2 places the template has “\{\{” without a matching “\}\}”/.test(await tplMsg(t.page)), (await tplMsg(t.page)).slice(-200));
  await setData(t.page, 'dane.xlsx'); await ready(t.page);
  const dm = await dataMsg(t.page);
  check('arkusz: wybrany pierwszy widoczny arkusz, 3 wiersze (pusty pominięty), 19 kolumn, ostrzeżenie o formułach bez wyniku', /Rows with data: 3\. Columns: 19\./.test(dm) && /Formulas without a saved result: 2/.test(dm) && (await t.page.locator('.two .ch-text').innerText()) === 'Umowy', dm);
  const p1 = await pairs(t.page), val = (list, n) => list.find((p) => p.name === '{{' + n + '}}').val;
  const want1 = { NR: '7', DATA: '2026-03-19', 'Imię i nazwisko': 'Żaneta Ćwikła', 'MIEJSCOWOŚĆ': 'Łódź & Zgierz <centrum>', TERMIN: '2026-03-19 18:00', GODZINA: '7:30', KWOTA: '1,234.50', RABAT: '13%', CENA: '99.90 zł', SUMA: '2469', KOD: '00123', TAK: 'TRUE', 'UŁAMEK': '0.3', WALUTA: '15.00 zł', OPIS: 'Linia 1\nLinia 2', 'DŁUGA DATA': '19 March 2026', BRAK: 'no column' };
  const bad1 = Object.keys(want1).filter((k) => val(p1, k) !== want1[k]);
  check('dopasowanie po nazwie bez względu na wielkość liter, polskie znaki i odstępy; wartości wiersza 1: daty, godzina, liczby z formatem, wynik formuły, tekst z zerami, tekst w kawałkach bez zapisu fonetycznego', bad1.length === 0 && p1.filter((p) => p.miss).length === 1, bad1.map((k) => k + '=' + JSON.stringify(val(p1, k))).join(' ; '));
  const notes = await t.page.locator('.notes').innerText();
  check('przed utworzeniem widać: pole bez kolumny, puste wartości z numerami wierszy, nieużyte kolumny', /Fields without a column: \{\{BRAK\}\}/.test(notes) && /Empty values: 14, in sheet row 5\./.test(notes) && /Columns that no field uses: Pusta formuła, Nr \(2\), Column S\./.test(notes), notes);
  const prev = await t.page.locator('.sheet').innerText();
  check('podgląd tekstu: wartości na miejscu, pole bez kolumny zostaje widoczne', /Umowa nr 7 z dnia 2026-03-19/.test(prev) && /Tego pola nie ma w arkuszu: \{\{BRAK\}\}/.test(prev) && await t.page.locator('.sheet mark').count() >= 17 && await t.page.locator('.sheet .left').count() >= 1, prev.slice(0, 200));
  await t.page.locator('.stepper .ib').nth(1).click();
  const p2 = await pairs(t.page);
  check('następny wiersz: wartości wiersza 2, duża liczba bez utraty cyfr', val(p2, 'NR') === '8' && val(p2, 'Imię i nazwisko') === 'Bożydar Źrebak' && val(p2, 'DATA') === '2026-03-20' && val(p2, 'KWOTA') === '12,345,678,901.00' && val(p2, 'SUMA') === '24691357802' && /row 3 of the sheet \(document 2 of 3\)/.test(await t.page.locator('.rowno').innerText()), JSON.stringify(p2).slice(0, 300));
  check('nazwy plików domyślnie: nazwa wzoru i pierwsze pole', (await t.page.locator('#pattern').inputValue()) === 'umowa {{NR}}' && /umowa 7\.docx, umowa 8\.docx, umowa 9\.docx/.test(await t.page.locator('.names').innerText()));
  const z = await makeAll(t.page), d = docsOf(z.path);
  check('ZIP: trzy dokumenty, każdy poprawny (Python: archiwum, XML, powiązania)', d.bad === null && JSON.stringify(d.names) === JSON.stringify(['umowa 7.docx', 'umowa 8.docx', 'umowa 9.docx']) && [0, 1, 2].every((i) => sound(inspect(d.file(i)))), JSON.stringify(d.names));
  const b0 = docParas(d.file(0));
  const wantBody = ['Umowa nr 7 z dnia 2026-03-19', 'Strona: Żaneta Ćwikła, Łódź & Zgierz <centrum>. Termin: 2026-03-19 18:00, godzina 7:30.', '1,234.50 (rabat 13%, cena 99.90 zł, suma 2469)', '00123 TRUE 0.3 15.00 zł', 'Opis: Linia 1\nLinia 2', 'Długa data: 19 March 2026. Jeszcze raz numer: 7.', 'Tego pola nie ma w arkuszu: {{BRAK}}. A to nie jest zamknięte: {{OTWARTE i dalej tekst.', 'Pole rozbite na dwa akapity: {{ROZ', 'BITE}} nie jest wypełniane.', 'Pole tekstowe: Łódź & Zgierz <centrum>', ' Po polu: 7', 'Znaki & < > "cudzysłów" zostają jak były.'];
  check('dokument 1, treść: pola pocięte na kawałki, w tabeli, w polu tekstowym (obie kopie), wartość z nową linią jako prawdziwy podział wiersza', all(b0, wantBody).length === 0 && b0.filter((x) => x === 'Pole tekstowe: Łódź & Zgierz <centrum>').length === 2, all(b0, wantBody).join(' ; ') + ' // ' + b0.join(' | ').slice(0, 300));
  check('dokument 1: nagłówek, stopka, przypis dolny i końcowy', docParas(d.file(0), 'word/header1.xml')[0] === 'Nagłówek: umowa 7' && docParas(d.file(0), 'word/footer1.xml')[0] === 'Stopka: Żaneta Ćwikła' && docParas(d.file(0), 'word/footnotes.xml').includes('Przypis dolny: Łódź & Zgierz <centrum>') && docParas(d.file(0), 'word/endnotes.xml').includes('Przypis końcowy: 00123'));
  const x0 = part(d.file(0), 'word/document.xml').toString('utf8');
  check('dokument 1: pola Worda i tekst usunięty ze śledzeniem nietknięte, wygląd kawałków (pogrubienie) został', x0.includes('<w:instrText xml:space="preserve"> MERGEFIELD {{NR}} </w:instrText>') && x0.includes('<w:delText>{{NR}} usunięte</w:delText>') && x0.includes('<w:rPr><w:b/></w:rPr>') && x0.includes('<w:bookmarkStart w:id="1" w:name="x"/>'));
  check('części bez pól skopiowane co do bajta (style z „{{NR}}” w nazwie, obraz, powiązania, spis typów)', ['word/styles.xml', 'word/media/image1.png', 'word/_rels/document.xml.rels', '[Content_Types].xml', '_rels/.rels'].every((n) => part(d.file(0), n).equals(part(F('umowa.docx'), n))));
  const tu = textutil(d.file(1));
  check('dokument 2: textutil z macOS otwiera i czyta', /Umowa nr 8 z dnia 2026-03-20/.test(tu) && /Strona: Bożydar Źrebak, Żyrardów\./.test(tu) && /12,345,678,901\.00/.test(tu), tu.slice(0, 200));
  const b2 = docParas(d.file(2));
  check('dokument 3 (wiersz z pustymi komórkami): puste wartości dają pusty tekst, nie resztki pól', b2.includes('Umowa nr 9 z dnia ') && b2.includes('Strona: Trzecia Osoba, . Termin: , godzina .') && sound(inspect(d.file(2))), b2.slice(0, 3).join(' | '));

  // klawiatura: własna lista wyboru. Pole BRAK → „zostaw puste”
  const brak = t.page.locator('.pair', { hasText: '{{BRAK}}' }).locator('.ch-btn');
  await brak.focus(); await t.page.keyboard.press('ArrowDown');
  check('lista wyboru: strzałka otwiera, lista ma rolę listbox i tyle pozycji, ile kolumn plus dwie', await t.page.locator('.ch-list:not([hidden])').count() === 1 && await t.page.locator('.ch-list:not([hidden]) [role=option]').count() === 21 && (await brak.getAttribute('aria-expanded')) === 'true');
  await t.page.keyboard.press('Escape');
  check('lista wyboru: Escape zamyka i oddaje fokus przyciskowi', await t.page.locator('.ch-list:not([hidden])').count() === 0 && await brak.evaluate((b) => b.getRootNode().activeElement === b));
  await t.page.keyboard.press('ArrowDown'); await t.page.keyboard.press('ArrowDown'); await t.page.keyboard.press('Enter'); await sleep(200);
  check('lista wyboru: wybór „zostaw puste” z klawiatury, ostrzeżenie o polu bez kolumny znika, fokus wraca', (await pairs(t.page)).find((p) => p.name === '{{BRAK}}').col === '— leave empty —' && !/Fields without a column/.test(await t.page.locator('.notes').innerText()) && await t.page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.classList.contains('ch-btn')));
  // pisanie pierwszych liter: pole TAK → kolumna „Kod”
  const tak = t.page.locator('.pair', { hasText: '{{TAK}}' }).locator('.ch-btn');
  await tak.click(); await t.page.keyboard.type('ko'); await t.page.keyboard.press('Enter'); await sleep(200);
  check('lista wyboru: pisanie pierwszych liter przenosi do kolumny', (await pairs(t.page)).find((p) => p.name === '{{TAK}}').col === 'Kod');
  // daty i liczby inaczej, tylko jeden wiersz, własna nazwa
  await t.page.locator('input[name=dates][value=dmy]').check({ force: true }); await t.page.locator('input[name=decimal][value=","]').check({ force: true });
  await t.page.locator('#from').fill('50'); await t.page.locator('#to').fill('60'); check('zakres bez żadnego wiersza: zero dokumentów i wyłączony przycisk, a nie dokument z innego wiersza', /There is no row in the range/.test(await main(t.page).innerText()) && await t.page.locator('#make').isDisabled(), await t.page.locator('#make').innerText());
  check('okno „O narzędziu” mówi o cudzej bibliotece i czcionkach', /pdf-lib/.test(await t.page.locator('dialog.about').textContent()) && !/uses no code from other projects/.test(await t.page.locator('dialog.about').textContent()));
  await t.page.locator('#from').fill('2'); await t.page.locator('#to').fill('2');
  await t.page.locator('#pattern').fill('Umowa {{Imię i nazwisko}} / {{MIEJSCOWOŚĆ}}: {{NR}}');
  await sleep(200);
  { const hint = ((await main(t.page).innerText()).match(/The data is in[^\n]*/) || [''])[0]; check('podpowiedź zakresu mówi prawdziwe numery wierszy arkusza (pusty wiersz 4 pominięty)', hint === 'The data is in rows 2 to 5 of the sheet. Now: rows 2 to 2, 1 document.', hint); }
  check('zakres wierszy i wzór nazwy: jedna nazwa, bez znaków niedozwolonych w nazwie pliku', /For example: Umowa Żaneta Ćwikła Łódź & Zgierz centrum 7\.docx$/.test((await t.page.locator('.names').innerText()).trim()) && /Make 1 document$/.test((await t.page.locator('#make').innerText()).trim()), await t.page.locator('.names').innerText());
  const one = await makeAll(t.page), o = docParas(one.path);
  check('jeden wiersz: zapis od razu jako DOCX; daty 19.03.2026, liczby z przecinkiem i twardą spacją; „zostaw puste” usuwa pole', one.name === 'Umowa Żaneta Ćwikła Łódź & Zgierz centrum 7.docx' && sound(inspect(one.path)) && o.includes('Umowa nr 7 z dnia 19.03.2026') && o.some((x) => x.includes('Termin: 19.03.2026 18:00, godzina 7:30.')) && o.includes(`1${NB}234,50 (rabat 13%, cena 99,90 zł, suma 2469)`) && o.includes('00123 00123 0,3 15,00 zł') && o.includes('Tego pola nie ma w arkuszu: . A to nie jest zamknięte: {{OTWARTE i dalej tekst.'), o.slice(0, 8).join(' | '));
  // inny arkusz i ukryty arkusz
  await t.page.locator('.two .ch-btn').click(); await t.page.locator('.ch-list:not([hidden]) [role=option]', { hasText: 'Inne dane' }).click(); await sleep(500);
  const p3 = await pairs(t.page);
  check('inny arkusz (komórki bez adresów): nowe kolumny, dopasowanie od nowa', /Rows with data: 1\. Columns: 2\./.test(await dataMsg(t.page)) && val(p3, 'NR') === '55' && p3.filter((p) => p.miss).length === 16, JSON.stringify(p3).slice(0, 200));
  await t.page.locator('.two .ch-btn').click();
  check('ukryty arkusz jest na liście i jest oznaczony', (await t.page.locator('.ch-list:not([hidden]) [role=option]').allInnerTexts()).join('|') === 'Ukryty (hidden)|Umowy|Inne dane');
  await t.page.keyboard.press('Escape');
  await setData(t.page, 'dane1904.xlsx'); await sleep(700);
  const p4 = await pairs(t.page);
  check('arkusz liczący daty od 1904 roku: te same daty', val(p4, 'DATA') === '19.03.2026' && val(p4, 'DŁUGA DATA') === '19.03.2026' && val(p4, 'TERMIN') === '19.03.2026 18:00', val(p4, 'DATA') + ' ' + val(p4, 'TERMIN'));
  await t.page.locator('input[name=dates][value=long]').check({ force: true }); await sleep(200);
  check('daty słownie', val(await pairs(t.page), 'DATA') === '19 March 2026');
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Zapis liczb i dat według kodu formatu (same funkcje, poza przeglądarką)');
{
  const vm = await import('node:vm');
  const src = readFileSync(path.join(ROOT, 'kit', 'zip.js'), 'utf8') + '\n' + readFileSync(path.join(ROOT, 'fill', 'src', 'fill.js'), 'utf8');
  const run = (lang) => { const ctx = vm.createContext({ lang, L: (a, b) => lang === 'pl' ? b : a, start() {}, ICONS: {}, META: {}, TextDecoder, TextEncoder, navigator: { userAgent: '' }, document: {}, window: { addEventListener() {} } }); vm.runInContext(src, ctx); return (v, code, dates = 'auto') => vm.runInContext(`cellText({ t: 'num', v: ${JSON.stringify(String(v))}, s: 1 }, { formats: ['', ${JSON.stringify(code)}], d1904: false }, { dates: ${JSON.stringify(dates)}, decimal: ${JSON.stringify(lang === 'pl' ? ',' : '.')} })`, ctx); };
  const en = run('en'), pl = run('pl');
  const cases = [
    [-1234.567, '#,##0.00;[Red]-#,##0.00', '-1,234.57', `-1${NB}234,57`], [1.005, '0.00', '1.01', '1,01'], [-0.001, '0.00', '0.00', '0,00'], [1234567, '#,##0,', '1,235', `1${NB}235`], [0.5, '0.0%', '50.0%', '50,0%'],
    [1234, '00-000', '01-234', '01-234'], [48123456789, '+00 000 000 000', '+48 123 456 789', '+48 123 456 789'], [7, '0000', '0007', '0007'], [12, '"Nr "0', 'Nr 12', 'Nr 12'],
    [-1234.5, '_-* #,##0.00\\ "zł"_-;\\-* #,##0.00\\ "zł"_-;_-* "-"??\\ "zł"_-;_-@_-', '-1,234.50 zł', `-1${NB}234,50 zł`], [0.1 + 0.2, '', '0.3', '0,3'], [1.5e-7, 'General', '0.00000015', '0,00000015'], [12.5, '# ?/?', '12.5', '12,5'],
    [46100, 'mmmm yyyy', 'March 2026', 'marzec 2026'], [46100, 'dddd, d mmmm yyyy', 'Thursday, 19 March 2026', 'czwartek, 19 marca 2026'], [46100.5, '[$-F800]dddd, mmmm dd, yyyy', '19 March 2026', '19 marca 2026'], [46100.75, 'dd/mm/yyyy hh:mm:ss', '19/03/2026 18:00:00', '19/03/2026 18:00:00'],
    [46100.75, 'h:mm AM/PM', '6:00 PM', '6:00 PM'], [1.5, '[h]:mm', '36:00', '36:00'], [0.99999, 'hh:mm:ss', '23:59:59', '23:59:59'], [59, 'yyyy-mm-dd', '1900-02-28', '1900-02-28'], [61, 'yyyy-mm-dd', '1900-03-01', '1900-03-01'], [-3, 'yyyy-mm-dd', '-3', '-3'],
    [46100, 'sys:date', '2026-03-19', '19.03.2026'], [46100.75, 'sys:datetime', '2026-03-19 18:00', '19.03.2026 18:00']
  ];
  const bad = cases.filter(([v, code, a, b]) => en(v, code) !== a || pl(v, code) !== b).map(([v, code]) => `${v} ${code} → ${JSON.stringify(en(v, code))} / ${JSON.stringify(pl(v, code))}`);
  check(`${cases.length} kodów formatu po angielsku i po polsku: grupy tysięcy, procenty, zera wiodące, kod pocztowy, waluta, daty, godziny, czas trwania`, bad.length === 0, bad.join(' ; '));
  check('wybrany zapis dat wygrywa z kodem formatu', en(46100, 'd/m/yy', 'long') === '19 March 2026' && pl(46100, 'd/m/yy', 'long') === '19 marca 2026' && en(46100.75, 'd/m/yy h:mm', 'mdy') === '03/19/2026 18:00' && en(46100, 'mmm-yy', 'dmy') === '19.03.2026' && en(46100, 'mmm-yy', 'iso') === '2026-03-19');
}

section('Wzór-szablon Worda (.dotx)');
{
  const t = await open(FILE, { lang: 'en' });
  await setTpl(t.page, 'wzor.dotx'); await setData(t.page, 'srednik.csv'); await ready(t.page);
  const z = await makeAll(t.page), d = docsOf(z.path);
  const ty = part(d.file(0), '[Content_Types].xml').toString('utf8');
  check('z szablonu .dotx powstają zwykłe dokumenty .docx (typ głównej części zmieniony)', d.names[0] === 'wzor 1.docx' && /wordprocessingml\.document\.main\+xml/.test(ty) && !/template\.main/.test(ty) && sound(inspect(d.file(0))) && /Umowa nr 1/.test(textutil(d.file(0))), d.names.join(' '));
  await t.context.close();
}

section('CSV');
{
  const t = await open(FILE, { lang: 'en' });
  await setTpl(t.page, 'umowa.docx'); await setData(t.page, 'przecinek.csv'); await ready(t.page);
  const val = (list, n) => list.find((p) => p.name === '{{' + n + '}}').val;
  let p = await pairs(t.page);
  check('przecinek, UTF-8 ze znacznikiem: cudzysłowy, przecinek i nowa linia w wartości', /CSV, columns split by a comma, letters read as UTF-8/.test(await dataMsg(t.page)) && val(p, 'NR') === '1' && val(p, 'Imię i nazwisko') === 'Ćwikła, Żaneta' && val(p, 'MIEJSCOWOŚĆ') === 'Łódź "Stare Miasto"' && val(p, 'OPIS') === 'Pierwsza linia\nDruga linia', JSON.stringify(p).slice(0, 300));
  const z = await makeAll(t.page), d = docsOf(z.path);
  check('CSV: dokumenty poprawne, wartość z nową linią jako podział wiersza', d.names.length === 2 && sound(inspect(d.file(0))) && docParas(d.file(0)).includes('Opis: Pierwsza linia\nDruga linia') && docParas(d.file(0)).includes('Pole tekstowe: Łódź "Stare Miasto"'));
  await setData(t.page, 'srednik.csv'); await sleep(500); p = await pairs(t.page);
  check('średnik, Windows-1250: polskie litery dobrze odczytane, liczba zostaje tekstem', /columns split by a semicolon, letters read as Windows-1250/.test(await dataMsg(t.page)) && val(p, 'Imię i nazwisko') === 'Żaneta Ćwikła' && val(p, 'MIEJSCOWOŚĆ') === 'Łódź' && val(p, 'KWOTA') === '1234,50', await dataMsg(t.page));
  check('CSV: wybór zapisu dat i liczb znika, bo wartości są już tekstem', !(await t.page.locator('input[name=dates]').first().isVisible()) && !(await t.page.locator('input[name=decimal]').first().isVisible()));
  await setData(t.page, 'tab.tsv'); await sleep(500); p = await pairs(t.page);
  check('tabulator: przecinek i średnik w wartości nie dzielą kolumn', /split by a tab/.test(await dataMsg(t.page)) && val(p, 'Imię i nazwisko') === 'A, B; C' && val(p, 'MIEJSCOWOŚĆ') === 'Tu');
  await setData(t.page, 'podpowiedz.csv'); await sleep(500); p = await pairs(t.page);
  check('pierwsza linia „sep=|” wskazuje znak podziału', /split by “\|”/.test(await dataMsg(t.page)) && val(p, 'Imię i nazwisko') === 'X, Y; Z');
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Wartości i nazwy, które próbują coś zepsuć');
{
  const evil = ['</w:t></w:r></w:p><w:p><w:r><w:t>INJECT', '&amp; &lt;b&gt; ]]> <!-- x -->', 'kontrolny\u0001znak\u0008i\u000Btab\tkoniec', "=cmd|' /C calc'!A0", '{{NR}} {{BRAK}}', 'x'.repeat(30000)];
  const names = ['../../etc/passwd', 'CON', 'a/b\\c:d*e?f"g<h>i|j', 'ż'.repeat(300), 'ta sama', 'ta sama', 'TA SAMA', '', '   ', '.ukryty.', 'nul.txt'];
  const q = (v) => '"' + v.replace(/"/g, '""') + '"';
  csv('zle.csv', 'Nr,Imię i nazwisko,Miejscowość,Opis\n' + names.map((n, i) => [i + 1, q(n), q(evil[i % evil.length]), q(evil[(i + 1) % evil.length])].join(',')).join('\n') + '\n');
  const t = await open(FILE, { lang: 'en' });
  await setTpl(t.page, 'umowa.docx'); await setData(t.page, 'zle.csv'); await ready(t.page);
  await t.page.locator('#pattern').fill('{{Imię i nazwisko}}'); await sleep(200);
  const z = await makeAll(t.page), d = docsOf(z.path);
  check('11 dokumentów, każdy to poprawny DOCX z poprawnym XML', d.bad === null && d.names.length === 11 && d.names.every((_, i) => sound(inspect(d.file(i)))), JSON.stringify(d.names).slice(0, 300));
  check('nazwy w ZIP: bez ukośników, bez „..”, bez nazw zastrzeżonych w Windows, nie za długie, bez powtórek (także różniących się wielkością liter)', d.names.every((n) => !/[\/\\:*?"<>|]/.test(n) && !n.startsWith('.') && n.length <= 110 && !/^(con|nul|prn|aux)(\.|$)/i.test(n)) && new Set(d.names.map((n) => n.toLowerCase())).size === 11, JSON.stringify(d.names.map((n) => n.slice(0, 40))));
  check('nazwy: puste wartości dają nazwę z numerem, powtórki dostają -2 i -3', d.names.includes('ta sama.docx') && d.names.includes('ta sama-2.docx') && d.names.includes('TA SAMA-3.docx') && d.names.includes('umowa 8.docx') && d.names.includes('umowa 9.docx') && d.names.includes('_CON.docx') && d.names.includes('_nul.txt.docx'), JSON.stringify(d.names.map((n) => n.slice(0, 30))));
  const b0 = docParas(d.file(0)), x0 = part(d.file(0), 'word/document.xml').toString('utf8');
  check('wartość ze znacznikami XML trafia jako zwykły tekst i nie tworzy nowych akapitów', b0.includes('Pole tekstowe: </w:t></w:r></w:p><w:p><w:r><w:t>INJECT') && (x0.match(/<w:p>/g) || []).length === (part(F('umowa.docx'), 'word/document.xml').toString('utf8').match(/<w:p>/g) || []).length && textutil(d.file(0)).includes('</w:t></w:r></w:p><w:p><w:r><w:t>INJECT'));
  const b1 = docParas(d.file(1)), b2 = docParas(d.file(2));
  check('wartość z „&amp;” i komentarzem XML zostaje co do znaku; znaki kontrolne wycięte, tabulator jako tabulator', b1.includes('Pole tekstowe: &amp; &lt;b&gt; ]]> <!-- x -->') && b2.includes('Pole tekstowe: kontrolnyznakitab\tkoniec'), b2.find((x) => x.startsWith('Pole tekstowe')));
  check('wartość, która sama wygląda jak pole, nie jest wypełniana drugi raz', docParas(d.file(4)).includes('Pole tekstowe: {{NR}} {{BRAK}}'));
  check('ucięcie jest opisane z liczbą wartości i miejscem w arkuszu', /Values cut to 20000 characters: 3/.test(await t.page.locator('.odd').last().innerText()) && /C \(Miejscowość\), 7/.test(await t.page.locator('.odd').last().innerText()));
  check('bardzo długa wartość przycięta do 20 000 znaków', docParas(d.file(5)).some((x) => x === 'Pole tekstowe: ' + 'x'.repeat(20000)));
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Złe i złośliwe pliki');
{
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const doc = (body) => X + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>';
  const T = {
    'obraz.docx': [png(40, 30, photo(40, 30)), /neither a Word document \(DOCX\) nor a PDF/],
    'arkusz-jako-wzor.xlsx': [WB, /This is a spreadsheet, not a Word document\. Choose it in step 2/],
    'stary.doc': [Buffer.concat([Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), Buffer.alloc(900)]), /old format \(DOC\) or one protected with a password/],
    'pusty.docx': [Buffer.alloc(0), /This file is empty/],
    'bomba.docx': [zip([['word/document.xml', Buffer.alloc(200e6, 0x20)]]), /looks like a trap/],
    'klamie.docx': [zip([['word/document.xml', doc('<w:p><w:r><w:t>{{A}}</w:t></w:r></w:p>' + ' '.repeat(90000)), { lie: 300 }]]), /looks like a trap|damaged/],
    'encje.docx': [zip([['word/document.xml', X + '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>' + doc('<w:p><w:r><w:t>{{A}} &b;</w:t></w:r></w:p>').replace(X, '')]]), /damaged or built in a way/],
    'gleboko.docx': [zip([['word/document.xml', doc('<w:p>'.repeat(300) + '<w:r><w:t>{{A}}</w:t></w:r>' + '</w:p>'.repeat(300))]]), /damaged or built in a way/],
    'uciety.docx': [TPL.subarray(0, 1500), /damaged or built in a way/],
    'haslo.docx': [(() => { const z = Buffer.from(TPL); let at = 0; while ((at = z.indexOf(Buffer.from([0x50, 0x4B, 1, 2]), at)) >= 0) { z[at + 8] |= 1; at += 4; } return z; })(), /protected with a password/],
    'bez-pol.docx': [zip([['word/document.xml', doc('<w:p><w:r><w:t>Zwykły tekst bez pól.</w:t></w:r></w:p>')]]), /No fields were found in this document\. A field is a name in double curly brackets/],
    'duzo-pol.docx': [zip([['word/document.xml', doc(Array.from({ length: 450 }, (_, i) => `<w:p><w:r><w:t>{{P${i}}}</w:t></w:r></w:p>`).join(''))]]), /more than 400 different fields/]
  };
  const D = {
    'wzor-jako-dane.docx': [TPL, /This is a Word document, not a spreadsheet\. Choose it in step 1/],
    'stary.xls': [Buffer.concat([Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), Buffer.alloc(900)]), /old format \(XLS\) or one protected with a password/],
    'pusty.csv': [Buffer.alloc(0), /This file is empty/],
    'same-naglowki.csv': [Buffer.from('Nr,Imię i nazwisko\n'), /column names but no rows with data/],
    'smieci.csv': [Buffer.concat([Buffer.from([1, 2, 0, 0, 5, 0, 9]), Buffer.alloc(500, 0)]), /not a spreadsheet this tool reads/],
    'za-duzo.csv': [Buffer.from('Nr,Imię i nazwisko\n' + Array.from({ length: 5200 }, (_, i) => `${i},Osoba ${i}`).join('\n')), /more than 5000 rows/],
    'arkusz.ods': [zip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { store: true }], ['content.xml', '<x/>']]), /OpenDocument file\. This tool does not read it\. Save the sheet as XLSX or CSV/],
    'bomba.xlsx': [zip([['xl/workbook.xml', X + '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', X + '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'], ['xl/worksheets/sheet1.xml', '<worksheet><sheetData/></worksheet>'], ['xl/sharedStrings.xml', Buffer.alloc(200e6, 0x20)]]), /looks like a trap/],
    'bez-arkuszy.xlsx': [zip([['xl/workbook.xml', X + '<workbook><sheets/></workbook>']]), /No sheet was found/],
    'pusty-arkusz.xlsx': [zip([['xl/workbook.xml', X + '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', X + '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'], ['xl/worksheets/sheet1.xml', '<worksheet><sheetData/></worksheet>']]), /This sheet is empty/]
  };
  for (const [n, v] of [...Object.entries(T), ...Object.entries(D)]) writeFileSync(F(n), v[0]);
  const t = await open(FILE, { lang: 'en' });
  const t0 = Date.now();
  for (const [n, v] of Object.entries(T)) { await setTpl(t.page, n); await sleep(n === 'bomba.docx' ? 900 : 350); const m = await tplMsg(t.page); check(`wzór ${n}: zrozumiały komunikat`, v[1].test(m) && !(await t.page.locator('#make').isVisible()), m.slice(0, 200)); }
  await setTpl(t.page, 'umowa.docx'); await sleep(400);
  for (const [n, v] of Object.entries(D)) { await setData(t.page, n); await sleep(/bomba|za-duzo/.test(n) ? 900 : 350); const m = await dataMsg(t.page); check(`dane ${n}: zrozumiały komunikat`, v[1].test(m) && !(await t.page.locator('#make').isVisible()), m.slice(0, 200)); }
  note(`złe pliki: ${Object.keys(T).length + Object.keys(D).length} w ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await setData(t.page, 'dane.xlsx');
  check('po złych plikach narzędzie działa dalej; strona bez błędów', await ready(t.page) && t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.page.locator('.intro .btn', { hasText: 'Start over' }).click();
  check('„Zacznij od nowa” czyści wszystko', !(await t.page.locator('#make').isVisible()) && (await tplMsg(t.page)).trim() === '' && (await dataMsg(t.page)).trim() === '');
  await t.context.close();
}

section('Dużo wierszy, postęp, zatrzymanie');
{
  writeFileSync(F('duzo.xlsx'), workbook({ rows: 1500 }));
  const t = await open(FILE, { lang: 'en' });
  await setTpl(t.page, 'umowa.docx'); await setData(t.page, 'duzo.xlsx'); await ready(t.page);
  check('1503 wiersze wczytane', /Rows with data: 1503\./.test(await dataMsg(t.page)) && /Make 1503 documents/.test(await t.page.locator('#make').innerText()));
  await t.page.locator('#make').click();
  await t.page.waitForFunction(() => /Making documents: [1-9]\d+ of 1503/.test(document.getElementById('tool').shadowRoot.querySelector('.state').textContent), null, { timeout: 60000 });
  check('widać postęp i przycisk „Zatrzymaj”', await t.page.locator('progress').isVisible() && await t.page.locator('.btn', { hasText: 'Stop' }).isVisible());
  await t.page.locator('.btn', { hasText: 'Stop' }).click(); await sleep(800);
  check('„Zatrzymaj” przerywa: komunikat, nic do zapisania, można zacząć jeszcze raz', /Stopped\. Nothing was saved/.test(await t.page.locator('.step').last().innerText()) && !(await t.page.locator('#saveout').isVisible()) && await t.page.locator('#make').isVisible());
  const t0 = Date.now(), z = await makeAll(t.page, 1200), secs = (Date.now() - t0) / 1000, d = docsOf(z.path);
  check('1503 dokumenty w jednym ZIP, poprawnym (Python), nazwy bez powtórek', d.bad === null && d.names.length === 1503 && new Set(d.names).size === 1503 && sound(inspect(d.file(1502))) && docParas(d.file(1502)).includes('Umowa nr 1599 z dnia '), d.names.length + ' ' + d.names.slice(-2).join(' '));
  note(`1503 dokumenty: ${secs.toFixed(1)} s, ZIP ${(z.data.length / 1e6).toFixed(1)} MB`);
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Podane przez serwer z nagłówkiem strony dla narzędzi');
{
  const built = readFileSync(FILE), csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
  const server = createServer((req, res) => { if (req.url === '/fill/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp }); res.end(built); } else { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const w = await open(FILE, { lang: 'en', url: `http://127.0.0.1:${server.address().port}/fill/` });
  const csps = []; w.page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) csps.push(m.text()); });
  await setTpl(w.page, 'umowa.docx'); await setData(w.page, 'dane.xlsx'); const ok = await ready(w.page);
  const z = await makeAll(w.page), d = docsOf(z.path);
  check('z serwera: czytanie, tworzenie i zapis działają, nic nie jest blokowane, o nic nie pyta', ok && d.names.length === 3 && sound(inspect(d.file(0))) && csps.length === 0 && w.seen.requests.filter((u) => !u.endsWith('/favicon.ico')).length === 0, [...csps, ...w.seen.requests].join(' | ').slice(0, 300));
  await w.context.close(); await new Promise((r) => server.close(r));
}

section('PDF z wzoru w Wordzie (sprawdza poppler)');
{
  sh('python3', ['-I', path.join(ROOT, 'fill', 'test', 'rich.py'), F('bogaty.docx')]); csv('bogaty.csv', 'NUMER,IMIĘ\n7/2026,Żaneta Ćwikła\n8/2026,"<Bożydar> & źdźbło"\n');
  const t = await open(FILE, { lang: 'pl' }); await setTpl(t.page, 'bogaty.docx'); await setData(t.page, 'bogaty.csv'); await ready(t.page); await t.page.locator('label', { hasText: /^PDF$/ }).click();
  const z = await makeAll(t.page), to = path.join(out, 'pdf-word'), u = unpack(z.path, to), f = (i) => path.join(to, i + '.docx'); check('dwa pliki PDF w archiwum', u.bad === null && u.names.length === 2 && u.names.every((n) => n.endsWith('.pdf')), JSON.stringify(u));
  const info = soft('pdfinfo', [f(0)]), fonts = soft('pdffonts', [f(0)]), tx = soft('pdftotext', ['-layout', f(0), '-']), flow = soft('pdftotext', [f(0), '-']);
  check('poprawny PDF: 5 stron A4, bez uwag popplera', /Pages:\s+5\b/.test(info) && /A4/.test(info) && !/rror/.test(info + tx), info.slice(0, 300));
  check('litery są w pliku, w wersji okrojonej i z zapisem Unicode', fonts.split('\n').slice(2).filter(Boolean).length >= 4 && fonts.split('\n').slice(2).filter(Boolean).every((l) => /yes yes yes/.test(l)), fonts);
  check('tekst da się wyszukać, z polskimi literami i wartością z arkusza', /UMOWA NR 7\/2026/.test(tx) && /pomiędzy Żaneta Ćwikła a Pracownią/.test(tx) && !/\{\{/.test(tx));
  check('nagłówek z polem i numery stron na każdej stronie', (tx.match(/umowa 7\/2026/g) || []).length === 5 && [1, 2, 3, 4, 5].every((n) => tx.includes(`Strona ${n} z 5`)));
  check('numeracja: § 1. do § 9., litera a), punkty', [1, 5, 9].every((n) => new RegExp('§ ' + n + '\\.').test(tx)) && !/§ 10\./.test(tx) && (tx.match(/ a\) /g) || []).length === 3 && (tx.match(/•/g) || []).length === 6);
  check('tabela: nagłówek powtórzony na każdej stronie, wszystkie wiersze po kolei, suma', (tx.match(/Lp\.\s+Opis usługi\s+Kwota/g) || []).length === 3 && [...flow.matchAll(/Warsztat nr (\d+),/g)].map((m) => +m[1]).join() === Array.from({ length: 34 }, (_, i) => i + 1).join() && /Razem\s+56 100,00 zł/.test(tx));
  check('obrazy są w pliku', soft('pdfimages', ['-list', f(0)]).split('\n').length > 3);
  check('znaki & < > z arkusza są zwykłym tekstem', /<Bożydar> & źdźbło/.test(soft('pdftotext', ['-layout', f(1), '-'])));
  const [tab] = await Promise.all([t.context.waitForEvent('page'), t.page.locator('#peek').click()]); await sleep(800); check('podgląd wiersza otwiera się w nowej karcie', /^blob:/.test(tab.url()) || tab.url() === '' || tab.url() === 'about:blank', tab.url()); await tab.close();
  await t.page.locator('label', { hasText: 'Word (DOCX)' }).click(); check('zmiana formatu zmienia nazwy plików', /\.docx/.test(await main(t.page).innerText())); await t.context.close();
  const w = await open(FILE, { lang: 'pl' }); await setTpl(w.page, 'umowa.docx'); await setData(w.page, 'dane.xlsx'); await ready(w.page); await w.page.locator('label', { hasText: /^PDF$/ }).click(); await makeAll(w.page);
  check('narzędzie mówi, co w PDF jest inne', /Przypisy są na końcu/.test(await w.page.locator('.out .odd').innerText())); await w.context.close();
}

section('Wzór PDF z polami formularza (sprawdza poppler)');
{
  writeFileSync(F('karta.pdf'), form()); writeFileSync(F('bezpol.pdf'), form({ fields: false }));
  csv('karta.csv', 'Imię i nazwisko,Uwagi,Numer,Zgoda,Tryb,Miasto,Kod\n"Żaneta Ćwikła","Pierwsza linia\nDruga: źdźbło",12345678901,tak,Rano,Łódź,ABCDEF\n"Bożydar Źrebak",,999999999999999,nie,wieczorem,Radom,A\n');
  const t = await open(FILE, { lang: 'pl' }); await setTpl(t.page, 'karta.pdf'); await setData(t.page, 'karta.csv'); await ready(t.page);
  check('pola formularza dopasowane do kolumn, bez nawiasów i bez podpisu', (await pairs(t.page)).map((p) => p.name).sort().join() === ['Imię i nazwisko', 'Uwagi', 'Numer', 'Zgoda', 'Tryb', 'Miasto', 'Kod'].sort().join(), JSON.stringify(await pairs(t.page)).slice(0, 300));
  const z = await makeAll(t.page), to = path.join(out, 'pdf-form'), u = unpack(z.path, to), f = (i) => path.join(to, i + '.docx'), a = soft('pdftotext', ['-layout', f(0), '-']), info = soft('pdfinfo', [f(0)]);
  check('formularz zamieniony na zwykły tekst z polskimi literami', u.names.length === 2 && /Form:\s+none/.test(info) && !/rror/.test(info + a) && /Osoba\s+Żaneta Ćwikła/.test(a) && /Druga: źdźbło/.test(a) && /Miasto\s+Łódź/.test(a) && /ABCDEF/.test(a), info + a);
  const odd = await t.page.locator('.out .odd').innerText(); check('ucięty numer i miasto spoza listy są nazwane', /Numer \(wiersz 3\)/.test(odd) && /Miasto \(wiersz 3\)/.test(odd), odd);
  await t.page.locator('label', { hasText: 'Zostaw formularz' }).click(); const y = await makeAll(t.page), to2 = path.join(out, 'pdf-form2'); unpack(y.path, to2); 
  check('formularz może zostać do edycji', /Form:\s+AcroForm/.test(soft('pdfinfo', [path.join(to2, '0.docx')]))); await t.context.close();
  const b = await open(FILE, { lang: 'pl' }); await setTpl(b.page, 'bezpol.pdf'); await sleep(300); check('PDF bez pól: jasna wiadomość, co zrobić', /nie ma pól formularza/.test(await main(b.page).innerText())); await b.context.close();
}

await looks(FILE, 'fill', async (page) => { await setTpl(page, 'umowa.docx'); await setData(page, 'dane.xlsx'); await ready(page); await page.locator('#make').click(); await sleep(1200); });

section('Telefon i język polski');
{
  const t = await open(FILE, { lang: 'pl', width: 390, height: 844, touch: true });
  await setTpl(t.page, 'umowa.docx'); await setData(t.page, 'dane.xlsx'); await ready(t.page);
  const p = await pairs(t.page), val = (n) => p.find((x) => x.name === '{{' + n + '}}').val;
  check('po polsku: daty, liczby i PRAWDA po polsku', val('DATA') === '19.03.2026' && val('DŁUGA DATA') === '19 marca 2026' && val('KWOTA') === `1${NB}234,50` && val('CENA') === '99,90 zł' && val('UŁAMEK') === '0,3' && val('TAK') === 'PRAWDA' && val('BRAK') === 'brak kolumny', JSON.stringify(p).slice(0, 400));
  const body = await main(t.page).innerText(), en = body.match(/\b(Template|Choose|Fields|Rows|Columns|Values|Names|Dates|Numbers|Make|Empty|Sheet|Save|row)\b/);
  check('po polsku: bez angielskich resztek w widocznym tekście', !en, en && en[0]);
  check('po polsku: liczba mnoga', /Utwórz 3 dokumenty/.test(await t.page.locator('#make').innerText()) && /Puste wartości: 14, w wierszu arkusza 5\./.test(await t.page.locator('.notes').innerText()), await t.page.locator('.notes').innerText());
  const z = await makeAll(t.page), d = docsOf(z.path);
  check('na telefonie: tworzenie i zapis działają', z.name === 'umowa-dokumenty.zip' && d.names.length === 3 && docParas(d.file(0)).includes('Umowa nr 7 z dnia 19.03.2026'));
  await t.page.locator('.intro .btn', { hasText: 'Zacznij od nowa' }).click(); await t.page.locator('.intro .btn', { hasText: 'Wypróbuj na wzorach' }).click(); await ready(t.page);
  const pp = await pairs(t.page);
  check('polskie wzory: pola i kolumny po polsku, wszystko dopasowane', pp.map((x) => x.name + '=' + x.col).join(' ') === '{{NUMER}}=Numer {{OSOBA}}=Osoba {{WARSZTAT}}=Warsztat {{DATA}}=Data {{KWOTA}}=Kwota {{UWAGI}}=Uwagi' && pp[1].val === 'Kornelia Zych' && pp[3].val === '19.03.2026' && pp[4].val === '180,00', JSON.stringify(pp).slice(0, 300));
  await t.context.close();
}

section('Spóźniony odczyt wzoru i reset');
for (const broken of [false, true]) {
  const t = await open(FILE, {lang:'en'}), page = t.page;
  await setTpl(page, 'umowa.docx'); await setData(page, 'dane.xlsx'); await ready(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'slow.docx') return read.call(this);
      window.templateWaiting = true;
      return new Promise((ok, no) => { window.releaseTemplateRead = () => { read.call(this).then(ok, no); }; });
    };
  });
  const slow = () => page.locator('#template').setInputFiles({name:'slow.docx', mimeType:'application/octet-stream', buffer:broken ? Buffer.from('broken') : TPL});
  await slow(); await page.waitForFunction(() => window.templateWaiting);
  check('w czasie odczytu wzoru tworzenie i podgląd są zablokowane', await page.locator('#make').isDisabled() && await page.locator('#peek').isDisabled());
  await setTpl(page, 'wzor.dotx'); await page.waitForFunction(() => !document.getElementById('tool').shadowRoot.querySelector('#make').disabled);
  await page.evaluate(() => window.releaseTemplateRead()); await sleep(350);
  check('starszy wzór lub jego błąd nie zastępuje nowego: ' + broken, (await tplMsg(page)).includes('wzor.dotx') && !(await tplMsg(page)).includes('slow.docx') && await page.locator('#make').isEnabled());
  await slow();
  await page.locator('.intro .btn', {hasText:'Start over'}).click();
  await page.evaluate(() => window.releaseTemplateRead()); await sleep(350);
  check('reset unieważnia odczyt lub błąd wzoru: ' + broken, await page.locator('#make').isHidden() && !(await tplMsg(page)).includes('slow.docx') && await page.locator('.intro .btn', {hasText:'Start over'}).isHidden());
  await t.context.close();
}

await done();
