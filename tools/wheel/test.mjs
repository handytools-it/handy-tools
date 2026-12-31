// Test narzędzia „Handy Wheel”. Uruchom: node wheel/test.mjs (najpierw node build.mjs wheel).
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { ROOT, SHOTS, check, note, section, open, done, common, looks, savedAs, savedMhtml, tmpDir, sleep } from '../test/lib.mjs';

const FILE = path.join(ROOT, 'wheel', 'wheel.html');
const dir = tmpDir('wheel');
// zmyślone imiona, każde inne, żeby dało się je znaleźć w zapisanej kopii
const NAMES = ['Zefiryna', 'Bonifacy', 'Kwiryna', 'Onufry', 'Scholastyka'];

/** Co pokazuje ołówek: liczone z obrotu koła, niezależnie od tego, co narzędzie samo napisało jako wynik. */
const underPen = (page) => page.evaluate(() => {
  const root = document.getElementById('tool').shadowRoot, g = root.querySelector('.disc .turning');
  const rot = Number(g.getAttribute('transform').match(/rotate\(([-\d.]+)/)[1]) - 90;
  const texts = [...g.querySelectorAll('text')].map((t) => t.textContent);
  const n = g.querySelectorAll('path').length || 1;
  const a = (((-rot) % 360) + 360) % 360;
  return { i: Math.min(n - 1, Math.floor(a / 360 * n)), n, texts };
});
const fillList = async (page, names) => { await page.locator('#list').fill(names.join('\n')); };
const drawn = (page) => page.locator('.drawn b').innerText();

await common(FILE, 'wheel', dir);

section('Losowanie');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  check('puste koło: przycisk „Spin” wyłączony i podpowiedź', await page.locator('.hub').isDisabled() && (await page.locator('.won').innerText()).includes('Type the people'));
  await fillList(page, NAMES);
  check('licznik pokazuje 5 pozycji', await page.locator('.count').innerText() === '5');
  check('koło ma 5 wycinków i 5 napisów', await page.locator('.disc .turning path').count() === 5 && await page.locator('.disc .turning text').count() === 5);
  await page.locator('.hub').click();
  const who = await drawn(page), pen = await underPen(page);
  check('wynik jest jedną z pozycji z listy', NAMES.includes(who), who);
  check('ołówek wskazuje ten sam wycinek, który ogłoszono', pen.texts[pen.i] === who, `${pen.texts[pen.i]} / ${who}`);
  check('wynik jest ogłaszany czytnikom ekranu (role=status)', await page.locator('.won[role=status] .drawn').count() === 1);

  // rozkład: 600 losowań z 3 pozycji, każda powinna wypaść około 200 razy
  await fillList(page, ['A', 'B', 'C']);
  const counts = await page.evaluate(() => { const root = document.getElementById('tool').shadowRoot, hub = root.querySelector('.hub'), c = {}; for (let i = 0; i < 600; i++) { hub.click(); const w = root.querySelector('.drawn b').textContent; c[w] = (c[w] || 0) + 1; } return c; });
  check('600 losowań z 3 pozycji: każda między 150 a 250 razy', ['A', 'B', 'C'].every((k) => counts[k] >= 150 && counts[k] <= 250), JSON.stringify(counts));

  // tylko raz
  await fillList(page, NAMES);
  await page.locator('.check input').check();
  const got = [];
  for (let i = 0; i < 5; i++) { await page.locator('.hub').click(); got.push(await drawn(page)); }
  check('„tylko raz”: 5 losowań daje każdą pozycję dokładnie raz', [...got].sort().join() === [...NAMES].sort().join(), got.join(','));
  check('„tylko raz”: lista jest pusta, przycisk wyłączony', await page.locator('#list').inputValue() === '' && await page.locator('.hub').isDisabled());
  check('„tylko raz”: wylosowane widać pod listą', (await page.locator('.outs s').allInnerTexts()).join() === got.join());
  await page.locator('.outs .lk').click();
  const back = (await page.locator('#list').inputValue()).split('\n');
  check('„Przywróć na listę” oddaje wszystkie pozycje', [...back].sort().join() === [...NAMES].sort().join() && await page.locator('.outs').isHidden());

  // przemieszaj
  await fillList(page, Array.from({ length: 30 }, (_, i) => 'Pozycja ' + (i + 1)));
  await page.locator('.side .btn.quiet').click();
  const mixed = (await page.locator('#list').inputValue()).split('\n');
  check('„Shuffle” zmienia kolejność i nie gubi pozycji', mixed.join() !== Array.from({ length: 30 }, (_, i) => 'Pozycja ' + (i + 1)).join() && mixed.length === 30 && new Set(mixed).size === 30);

  // wklejka z arkusza, granice
  await fillList(page, ['Jeden\tDwa', 'Część 1; wstęp', '', '   ', 'Cztery']);
  check('tabulator dzieli pozycje, średnik nie, puste linie znikają', await page.locator('.count').innerText() === '4');
  await fillList(page, Array.from({ length: 61 }, (_, i) => 'N' + i));
  check('ponad 60 pozycji: koło bez napisów i uczciwa informacja', await page.locator('.disc .turning text').count() === 0 && (await page.locator('.won').innerText()).includes('without names'));
  await page.locator('.hub').click();
  check('ponad 60 pozycji: wynik pod kołem', /^N\d+$/.test(await drawn(page)));
  await fillList(page, Array.from({ length: 305 }, (_, i) => 'L' + i));
  check('ponad 300 pozycji: komunikat i tylko 300 w użyciu', await page.locator('.count').innerText() === '300' && (await page.locator('.side .msg.bad').innerText()).includes('first 300'));
  const long = 'x'.repeat(200);
  await fillList(page, [long, 'krótka']);
  await page.locator('.check input').uncheck();
  let seen = ''; for (let i = 0; i < 20 && seen.length < 10; i++) { await page.locator('.hub').click(); seen = await drawn(page); }
  check('bardzo długa pozycja jest przycinana do 60 znaków', seen.length === 60, String(seen.length));
  // tekst, który wygląda jak kod strony, zostaje tekstem
  await fillList(page, ['<img src=x onerror=window.hacked=1>', '<b>gruby</b>', '🎲 kostka', 'عربى']);
  await page.locator('.hub').click();
  check('znaczniki wpisane na listę zostają zwykłym tekstem', await page.evaluate(() => !window.hacked && !document.getElementById('tool').shadowRoot.querySelector('.disc img, .won img, .won b b')));
  // jedna pozycja
  await fillList(page, ['Sama']);
  await page.locator('.hub').click();
  check('jedna pozycja: też da się wylosować', await drawn(page) === 'Sama');
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Prawdziwy obrót (z animacją)');
{
  const t = await open(FILE, { lang: 'en', reduce: false });
  const { page } = t;
  await fillList(page, NAMES);
  const t0 = Date.now();
  await page.locator('.hub').click();
  await sleep(1500);
  check('w czasie obrotu przycisk i lista są zablokowane', await page.locator('.hub').isDisabled() && await page.locator('#list').evaluate((e) => e.readOnly));
  await page.screenshot({ path: path.join(SHOTS, 'wheel-w-ruchu.png') });
  await page.locator('.drawn b').waitFor({ timeout: 15000 });
  const took = Date.now() - t0, who = await drawn(page), pen = await underPen(page);
  check('obrót trwa około 5,5 sekundy i kończy się wynikiem', took > 5000 && took < 9000 && NAMES.includes(who), took + ' ms');
  check('po obrocie ołówek wskazuje ogłoszony wycinek', pen.texts[pen.i] === who, `${pen.texts[pen.i]} / ${who}`);
  await page.screenshot({ path: path.join(SHOTS, 'wheel-wynik.png') });
  await page.locator('.hub').focus(); await page.keyboard.press('Enter'); await sleep(700); await page.locator('.hub:not([aria-disabled=true])').waitFor({ timeout: 15000 }); await sleep(300);
  check('po obrocie z klawiatury przycisk „Spin” dalej ma fokus', await page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.classList.contains('hub')));
  // zmiana języka w trakcie obrotu nie gubi wyniku
  await page.locator('.hub').click(); await sleep(400); await page.locator('#lang').click();
  check('zmiana języka w czasie obrotu: jest wynik, lista została', NAMES.includes(await drawn(page)) && (await page.locator('#list').inputValue()).split('\n').length === 5 && (await page.locator('.hub').innerText()) === 'Zakręć');
  await t.context.close();
}

section('Grupy');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const ten = Array.from({ length: 10 }, (_, i) => 'Osoba' + (i + 1));
  const read = async () => (await page.locator('.groups li span').allInnerTexts()).map((s) => s.split(', '));
  await page.locator('.seg input[value=groups]').check();
  await page.locator('.gr .btn.big').click();
  check('pusta lista: prośba o co najmniej dwie pozycje', (await page.locator('.gr .msg').innerText()).includes('at least two'));
  await fillList(page, ten);
  await page.locator('#gn').fill('3'); await page.locator('.gr .btn.big').click();
  let g = await read();
  check('10 osób na 3 grupy: wielkości 4, 3, 3', g.map((x) => x.length).sort().join() === '3,3,4', g.map((x) => x.length).join());
  check('każda osoba jest w dokładnie jednej grupie', g.flat().sort().join() === [...ten].sort().join());
  const first = g.flat().join();
  await page.locator('.gr .btn.big').click();
  check('„Split again” daje inny podział', (await read()).flat().join() !== first);
  await page.locator('.seg input[value=size]').check();
  await page.locator('#gn').fill('4'); await page.locator('.gr .btn.big').click();
  g = await read();
  check('10 osób po najwyżej 4: trzy grupy, żadna większa niż 4', g.length === 3 && g.every((x) => x.length <= 4) && g.flat().length === 10, g.map((x) => x.length).join());
  await page.locator('.seg input[value=count]').check();
  await page.locator('#gn').fill('25'); await page.locator('.gr .btn.big').click();
  check('więcej grup niż osób: każda osobno i informacja', (await read()).length === 10 && (await page.locator('.gr .msg').innerText()).includes('fewer entries'));
  for (const bad of ['abc', '0', '', '-2', '2.5']) { await page.locator('#gn').fill(bad); await page.locator('.gr .btn.big').click(); if (!(await page.locator('.gr .msg').innerText()).includes('whole number') || await page.locator('.groups li').count()) check('zła liczba grup: ' + JSON.stringify(bad), false); }
  check('zła liczba grup (litery, zero, pusto, minus, ułamek): prośba o liczbę, bez wyniku', true);
  await page.locator('#gn').fill('2'); await page.locator('.gr .btn.big').click();
  await t.context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.locator('.gr .btn.quiet').click();
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => 'BŁĄD ' + e);
  if (String(clip).startsWith('BŁĄD')) note('schowka nie dało się odczytać w teście: ' + clip);
  else check('„Copy the result” wkłada podział do schowka', /^Group 1: .+\nGroup 2: .+$/.test(clip) && clip.split(/[:,\n]/).filter((x) => /Osoba/.test(x)).length === 10, clip.replace(/\n/g, ' / ').slice(0, 80));
  await page.screenshot({ path: path.join(SHOTS, 'wheel-grupy.png'), fullPage: true });
  check('bez błędów strony', t.seen.errors.length === 0, t.seen.errors.join(' | ').slice(0, 300));
  await t.context.close();
}

section('Klawiatura');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  const active = () => page.evaluate(() => { const a = document.getElementById('tool').shadowRoot.activeElement; return a ? (a.id || a.className || a.tagName) : ''; });
  let order = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); order.push(await active()); if (['in', 'list'].includes(order.at(-1))) break; }
  check('klawiszem Tab da się dojść do listy', order.at(-1) === 'in' || order.includes('list'), order.join(' > '));
  await page.keyboard.type('Ala\nOla\nEla');
  for (let i = 0; i < 6 && (await active()) !== 'hub'; i++) await page.keyboard.press('Shift+Tab');
  check('z listy da się wrócić do przycisku „Spin”', await active() === 'hub');
  await page.keyboard.press('Enter');
  check('Enter na przycisku losuje', ['Ala', 'Ola', 'Ela'].includes(await drawn(page)));
  const ring = await page.evaluate(() => { const b = document.getElementById('tool').shadowRoot.querySelector('.hub'); const cs = getComputedStyle(b); return cs.outlineStyle + ' ' + cs.outlineWidth; });
  check('fokus z klawiatury jest widoczny (obrys)', /solid 3px/.test(ring), ring);
  await t.context.close();
}

section('Kolory koła');
{
  const t = await open(FILE, { lang: 'en' });
  await fillList(t.page, Array.from({ length: 17 }, (_, i) => 'K' + i));
  const worst = await t.page.evaluate(() => {
    const lum = (hex) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const g = document.getElementById('tool').shadowRoot.querySelector('.disc .turning'), paths = [...g.querySelectorAll('path')], texts = [...g.querySelectorAll('text')];
    let min = 99, same = 0;
    paths.forEach((p, i) => { const a = lum(p.getAttribute('fill')), b = lum(texts[i].getAttribute('fill')); min = Math.min(min, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)); if (p.getAttribute('fill') === paths[(i + 1) % paths.length].getAttribute('fill')) same++; });
    return { min, same };
  });
  check('napisy na wycinkach: kontrast co najmniej 4.5', worst.min >= 4.5, worst.min.toFixed(2));
  check('sąsiednie wycinki mają różne kolory, także ostatni z pierwszym', worst.same === 0);
  await t.context.close();
}

section('Zapisana kopia');
{
  const t = await open(FILE, { lang: 'en' });
  const { page } = t;
  await fillList(page, NAMES);
  await page.locator('.check input').check();
  await page.locator('.hub').click();
  await page.locator('.seg input[value=groups]').check(); await page.locator('.gr .btn.big').click();
  await page.locator('#lang').click();
  const to = path.join(dir, 'zapisana-strona.html');
  const html = await savedAs(page, to);
  const found = NAMES.filter((n) => html.includes(n));
  check('kopia „Zapisz stronę jako” (HTML) nie zawiera listy ani wyniku', found.length === 0, found.join(','));
  const mh = await savedMhtml(page);
  const inM = NAMES.filter((n) => mh.includes(n));
  if (inM.length) note('UWAGA: kopia w formacie „jeden plik” (MHTML) zawiera to, co było na ekranie: ' + inM.join(', ')); else check('kopia MHTML nie zawiera listy', true);
  await t.context.close();
  const c = await open(to, { lang: 'en' });
  check('zapisana kopia startuje czysto: pusta lista, bez wyniku', await c.page.locator('#list').inputValue() === '' && await c.page.locator('.drawn').count() === 0 && await c.page.locator('#tool').count() === 1);
  await fillList(c.page, ['Raz', 'Dwa']); await c.page.locator('.hub').click();
  check('zapisana kopia działa: losuje', ['Raz', 'Dwa'].includes(await drawn(c.page)));
  check('zapisana kopia: nic nie próbowało wyjść do sieci, bez błędów', c.seen.requests.length === 0 && c.seen.errors.length === 0, [...c.seen.requests, ...c.seen.errors].join(' ').slice(0, 200));
  await c.context.close();
}

await looks(FILE, 'wheel', async (page, v) => {
  await fillList(page, ['Zefiryna', 'Bonifacy', 'Kwiryna', 'Onufry', 'Scholastyka', 'Hermenegilda z bardzo długim imieniem', 'Ada', 'Bo']);
  await page.locator('.check input').check();
  await page.locator('.hub').click();
  if (v.dark) { await page.locator('.seg input[value=groups]').check(); await page.locator('#gn').fill('3'); await page.locator('.gr .btn.big').click(); }
});

await done();
