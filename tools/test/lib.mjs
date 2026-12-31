// Wspólne części testów. Potrzebny Playwright i Chrome z innego projektu, nic nie jest instalowane:
//   PLAYWRIGHT=/sciezka/do/projektu/z/node_modules  CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
// Każdy test otwiera zbudowany plik z dysku (file://) przy wyłączonej sieci.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:http';

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// a project next to this one that has Playwright installed, for example Handy Board
const near = path.join(ROOT, '..', '..'), PW = process.env.PLAYWRIGHT || readdirSync(near).map((d) => path.join(near, d)).find((d) => existsSync(path.join(d, 'node_modules/playwright-core/index.mjs'))) || near;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const { chromium } = await import(pathToFileURL(path.join(PW, 'node_modules/playwright-core/index.mjs')).href);

export const SHOTS = path.join(ROOT, 'test', 'shots');
export const TMP = path.join(ROOT, 'test', 'tmp');
mkdirSync(SHOTS, { recursive: true });

let browser = null;
const results = [];
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Zapisuje wynik jednego sprawdzenia. */
export function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? '  ok  ' : '  ŹLE '} ${name}${detail ? '  [' + detail + ']' : ''}`);
  return !!ok;
}
export function note(text) { console.log('  ...  ' + text); }
export function section(text) { console.log('\n' + text); }

export function tmpDir(name) { const d = path.join(TMP, name); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); return d; }

/** Otwiera plik narzędzia z dysku. Sieć jest wyłączona na dwa sposoby: tryb offline i brak rozwiązywania nazw. */
export async function open(file, o = {}) {
  if (!browser) browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking', '--no-first-run'] });
  const context = await browser.newContext({
    offline: !o.url, acceptDownloads: true,
    viewport: { width: o.width || 1280, height: o.height || 900 },
    colorScheme: o.dark ? 'dark' : 'light', reducedMotion: o.reduce === false ? 'no-preference' : 'reduce',
    locale: o.lang === 'pl' ? 'pl-PL' : 'en-US', deviceScaleFactor: o.scale || 1,
    hasTouch: !!o.touch, isMobile: !!o.touch,
  });
  const page = await context.newPage();
  const seen = { requests: [], errors: [], csp: [] };
  page.on('request', (r) => { const u = r.url(); if (o.url && u === o.url) return; if (!/^(file|data|blob|about):/.test(u)) seen.requests.push(u); else if (u.startsWith('file:') && u.split('#')[0] !== pathToFileURL(file).href) seen.requests.push(u); });
  page.on('pageerror', (e) => seen.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') seen.errors.push(m.text()); });
  await page.goto(o.url || pathToFileURL(file).href + (o.hash || ''));
  await page.waitForSelector('#tool main', { timeout: 8000 }).catch(() => seen.errors.push('narzędzie się nie narysowało'));
  return { context, page, seen };
}
export async function done() {
  if (browser) await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\nRazem: ${results.length} sprawdzeń, ${bad.length} nieudanych.`);
  for (const b of bad) console.log('  ŹLE: ' + b.name + (b.detail ? '  [' + b.detail + ']' : ''));
  process.exitCode = bad.length ? 1 : 0;
  return { all: results.length, bad: bad.length };
}

/** Pobiera plik po kliknięciu i zwraca jego treść oraz nazwę. */
export async function grab(page, click, dir) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]);
  const to = path.join(dir, d.suggestedFilename());
  await d.saveAs(to);
  return { path: to, name: d.suggestedFilename(), data: readFileSync(to) };
}

/** Kopia strony taka, jaką zapisuje „Zapisz stronę jako → strona internetowa”: stan drzewa strony zapisany jako HTML. */
export async function savedAs(page, to) {
  const html = await page.evaluate(() => '<!DOCTYPE html>' + document.documentElement.outerHTML);
  writeFileSync(to, html);
  return html;
}
/** Kopia w formacie „jeden plik” (MHTML), prosto z Chrome. */
export async function savedMhtml(page) {
  const s = await page.context().newCDPSession(page);
  const { data } = await s.send('Page.captureSnapshot', { format: 'mhtml' });
  await s.detach();
  // MHTML koduje tekst jako quoted-printable: sklejamy linie i odkodowujemy bajty, żeby dało się szukać
  const flat = data.replace(/=\r?\n/g, '');
  const bytes = []; for (let i = 0; i < flat.length; i++) { if (flat[i] === '=' && /^[0-9A-F]{2}$/.test(flat.slice(i + 1, i + 3))) { bytes.push(parseInt(flat.slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(flat.charCodeAt(i) & 255); }
  return Buffer.from(bytes).toString('utf8');
}

/** Czy strona próbuje coś wysłać: sprawdza zasady z pliku, pytając o obcy adres na kilka sposobów. Każda próba ma być zablokowana. */
export async function leaks(page) {
  return page.evaluate(async () => {
    const out = {};
    const blocked = []; document.addEventListener('securitypolicyviolation', (e) => blocked.push(e.effectiveDirective));
    try { await window.fetch('https://example.com/x'); out.fetch = 'przeszło'; } catch (e) { out.fetch = 'zablokowane'; }
    out.img = await new Promise((res) => { const i = new Image(); i.onload = () => res('przeszło'); i.onerror = () => res('zablokowane'); i.src = 'https://example.com/x.png'; });
    out.beacon = navigator.sendBeacon ? (navigator.sendBeacon('https://example.com/b', 'x') ? 'przyjęte' : 'zablokowane') : 'brak';
    try { const w = new WebSocket('wss://example.com/'); await new Promise((res) => { w.onerror = res; w.onopen = res; setTimeout(res, 500); }); out.ws = w.readyState === 1 ? 'przeszło' : 'zablokowane'; } catch (e) { out.ws = 'zablokowane'; }
    await new Promise((r) => setTimeout(r, 100));
    out.csp = [...new Set(blocked)].sort().join(',');
    return out;
  });
}

/** Mierzy kontrast każdego widocznego napisu (WCAG 2: 4.5, dla dużych liter 3). Zwraca listę tych, które są za słabe. */
export async function contrast(page) {
  return page.evaluate(() => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const up = (n) => n.parentElement || (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : null);
    const backOf = (node) => {
      const layers = []; for (let n = node; n; n = up(n)) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a === 1) break; } }
      let bg = { r: 255, g: 255, b: 255, a: 1 }; for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg); return bg;
    };
    const seeThrough = (node) => { let o = 1; for (let n = node; n; n = up(n)) o *= Number(getComputedStyle(n).opacity); return o; };
    const bad = []; let count = 0;
    const root = document.getElementById('tool').shadowRoot;
    const walk = (node) => {
      for (const e of node.children) {
        const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (e.tagName === 'DIALOG' && !e.open) continue;
        if (e.namespaceURI === 'http://www.w3.org/2000/svg') continue;      // rysunki sprawdzają testy narzędzi
        const r = e.getBoundingClientRect();
        const field = e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT';
        const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if ((own || field) && r.width > 1 && r.height > 1 && !e.classList.contains('sr') && !(field && (e.type === 'radio' || e.type === 'checkbox' || e.type === 'file' || e.type === 'range'))) {
          const bg = backOf(e), size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700, need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
          const test = (colour, what) => { const fg = parse(colour); if (!fg) return; const a = fg.a * seeThrough(e); const c = ratio(over({ ...fg, a }, bg), bg); count++; if (c < need) bad.push(`${what} "${(e.value || e.placeholder || e.textContent).trim().slice(0, 30)}" ${c.toFixed(2)} < ${need}${e.disabled ? ' (wyłączony)' : ''}`); };
          test(cs.color, e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : ''));
          if (field && e.placeholder) test(getComputedStyle(e, '::placeholder').color, 'podpowiedź w polu');
        }
        walk(e);
      }
    };
    walk(root);
    return { count, bad };
  });
}

/** Czy nic nie wystaje poza ekran w poziomie. */
export async function sideScroll(page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth, bad = [];
    if (document.documentElement.scrollWidth > w) bad.push('strona szersza niż ekran: ' + document.documentElement.scrollWidth);
    const root = document.getElementById('tool').shadowRoot;
    const inScroller = (e) => { for (let n = e.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
    for (const e of root.querySelectorAll('*')) { const r = e.getBoundingClientRect(); if (r.width && (r.right > w + 1 || r.left < -1) && !e.classList.contains('sr') && !inScroller(e) && getComputedStyle(e).position !== 'fixed' && !e.closest('svg')) bad.push(e.tagName.toLowerCase() + '.' + e.className + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); }
    return bad;
  });
}

/** Rozmiary celów dotyku: przyciski i pola co najmniej 44 na 44 punkty (wyjątek: odnośnik w zdaniu). */
export async function smallTargets(page) {
  return page.evaluate(() => {
    const root = document.getElementById('tool').shadowRoot, bad = [];
    for (const e of root.querySelectorAll('button, input, select, textarea, a')) {
      const cs = getComputedStyle(e); if (cs.display === 'none' || e.closest('[hidden]') || (e.closest('dialog') && !e.closest('dialog').open)) continue;
      let r = e.getBoundingClientRect(); if (e.type === 'radio' || e.type === 'checkbox') r = e.closest('label').getBoundingClientRect();
      if (!r.width || e.tagName === 'A' || e.classList.contains('sr')) continue;
      if (r.width < 43.5 || r.height < 43.5) bad.push(`${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || e.id).trim().slice(0, 24)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return bad;
  });
}

/** Sprawdzenia wspólne dla każdego narzędzia: czysty start, kopia identyczna co do bajta, zakazy w pliku, oba języki. */
export async function common(file, id, dir) {
  const built = readFileSync(file);
  const text = built.toString('utf8');
  section('Plik');
  // Narzędzie z cudzymi bibliotekami: zakazy dotyczą kodu samego narzędzia. Biblioteki stoją przed znakiem „/*@OWN@*/”,
  // a ich wysyłanie blokują zasady w pliku (sprawdzane niżej na żywo).
  const mark = text.indexOf('/*@OWN@*/'), app = text.indexOf('<script id="app">');
  const mine = (mark < 0 ? text : text.slice(0, app + 17) + text.slice(mark)).replace(/<script type="text\/plain"[\s\S]*?<\/script>/g, '');
  check('jeden plik, bez odwołań do innych plików', !/<script[^>]+src=|<link[^>]+rel="stylesheet"|@import|\burl\(\s*['"]?(?!#|data:)/.test(mine));
  check('zasady w pliku: connect-src \'none\' i default-src \'none\'', /http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*connect-src 'none'/.test(text));
  check('bez modułów', !/type="module"/.test(text));
  const code = text.slice(mark < 0 ? app : mark);
  const banned = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'alert(', 'confirm(', 'prompt(', 'innerHTML', 'eval('].filter((w) => code.includes(w));
  check('kod bez wysyłania, zapisu w przeglądarce, okienek systemowych i wstawiania HTML', banned.length === 0, banned.join(' '));
  check('pełny tekst licencji AGPL w pliku', text.includes('GNU AFFERO GENERAL PUBLIC LICENSE') && text.includes('END OF TERMS AND CONDITIONS'));

  section('Start, języki, kopia');
  const en = await open(file, { lang: 'en' });
  check('start po angielsku w przeglądarce po angielsku', await en.page.evaluate(() => document.documentElement.lang) === 'en');
  const ver = await en.page.locator('.foot p').innerText();
  check('widać wersję i datę', /\d+\.\d+\.\d+ · \d+ \w+ 20\d\d/.test(ver), ver.split('\n')[0]);
  const copy = await grab(en.page, () => en.page.locator('#savetool').click(), dir);
  check('„Zapisz to narzędzie” daje plik identyczny co do bajta', sha256(copy.data) === sha256(built), copy.name);
  await en.page.locator('#lang').click();
  check('przełącznik zmienia język na polski', await en.page.evaluate(() => document.documentElement.lang) === 'pl' && (await en.page.locator('#savetool').innerText()).includes('Zapisz'));
  check('po zmianie języka fokus zostaje na przełączniku', await en.page.evaluate(() => document.getElementById('tool').shadowRoot.activeElement?.id) === 'lang');
  // „O narzędziu”: własne okno strony, zamykane klawiszem Escape
  await en.page.locator('#about').click();
  check('okno „O narzędziu” otwiera się', await en.page.locator('dialog.about').evaluate((d) => d.open));
  await en.page.locator('dialog.about .lk').click();
  check('okno pokazuje pełny tekst licencji', (await en.page.locator('dialog.about pre').innerText()).includes('GNU AFFERO GENERAL PUBLIC LICENSE'));
  const dc = await contrast(en.page);
  check('kontrast napisów w oknie „O narzędziu” (jasny)', dc.bad.length === 0, dc.bad.slice(0, 4).join(' | '));
  await en.page.keyboard.press('Escape');
  check('Escape zamyka okno', !(await en.page.locator('dialog.about').evaluate((d) => d.open)));
  const l = await leaks(en.page);
  check('zasady z pliku blokują wysyłkę (fetch, obrazek, beacon, WebSocket)', l.fetch === 'zablokowane' && l.img === 'zablokowane' && l.ws === 'zablokowane' && l.csp.includes('connect-src') && l.csp.includes('img-src'), JSON.stringify(l));
  check('bez błędów strony (poza celowo zablokowanymi próbami wysyłki)', en.seen.errors.filter((e) => !/Content Security Policy|example\.com|ERR_/.test(e)).length === 0, en.seen.errors.filter((e) => !/Content Security Policy|example\.com|ERR_/.test(e)).join(' | ').slice(0, 300));
  await en.context.close();

  const pl = await open(file, { lang: 'pl', dark: true });
  check('start po polsku w przeglądarce po polsku', await pl.page.evaluate(() => document.documentElement.lang) === 'pl');
  await pl.page.locator('#about').click();
  const dd = await contrast(pl.page);
  check('kontrast napisów w oknie „O narzędziu” (ciemny)', dd.bad.length === 0, dd.bad.slice(0, 4).join(' | '));
  await pl.context.close();
  const hash = await open(file, { lang: 'en', hash: '#pl' });
  check('adres z #pl otwiera wersję polską', await hash.page.evaluate(() => document.documentElement.lang) === 'pl');
  await hash.context.close();

  // To samo narzędzie podane przez serwer (tylko ten komputer, 127.0.0.1): z nagłówkiem, jaki strona daje dziś narzędziom,
  // i z ostrzejszym nagłówkiem z pliku csp-header.txt (bez 'unsafe-inline', tylko skróty tego skryptu i tego arkusza).
  const strict = /^Content-Security-Policy: (.*)$/m.exec(readFileSync(path.join(path.dirname(file), 'csp-header.txt'), 'utf8'))[1];
  for (const [name, csp] of [['nagłówek strony dla narzędzi', "frame-ancestors 'none'"], ['ostry nagłówek ze skrótami', strict]]) {
    const server = createServer((req, res) => { if (req.url === '/' + id + '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp, 'x-content-type-options': 'nosniff' }); res.end(built); } else { res.writeHead(404); res.end(); } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/${id}/`;
    const web = await open(file, { lang: 'en', url });
    const drawn = await web.page.locator('#savetool').count() === 1;
    let same = false; if (drawn) { const c = await grab(web.page, () => web.page.locator('#savetool').click(), dir); same = sha256(c.data) === sha256(built); }
    check(`podane przez serwer (${name}): narzędzie działa, kopia identyczna, o nic więcej nie pyta`, drawn && same && web.seen.errors.length === 0 && web.seen.requests.filter((u) => !u.endsWith('/favicon.ico')).length === 0, [...web.seen.errors, ...web.seen.requests].join(' | ').slice(0, 300));
    await web.context.close(); await new Promise((r) => server.close(r));
  }
  return { built, text };
}

/** Wygląd: kontrast, przewijanie w bok i rozmiary celów dotyku, w czterech odmianach. `prepare` doprowadza narzędzie do stanu z treścią. */
export async function looks(file, id, prepare) {
  section('Wygląd');
  for (const v of [{ n: 'jasny', dark: false, width: 1280 }, { n: 'ciemny', dark: true, width: 1280 }, { n: 'telefon-jasny', dark: false, width: 390, height: 844, touch: true }, { n: 'telefon-ciemny', dark: true, width: 390, height: 844, touch: true, lang: 'pl' }]) {
    for (const stage of ['pusty', 'z-trescia']) {
      const t = await open(file, { ...v, lang: v.lang || 'en' });
      if (stage === 'z-trescia') { await prepare(t.page, v); await sleep(400); }
      const c = await contrast(t.page);
      check(`kontrast napisów: ${v.n}, ${stage} (${c.count} napisów)`, c.bad.length === 0, c.bad.slice(0, 5).join(' | '));
      if (v.width === 390) {
        const s = await sideScroll(t.page); check(`390 px bez przewijania w bok: ${v.n}, ${stage}`, s.length === 0, s.slice(0, 4).join(' | '));
        const small = await smallTargets(t.page); check(`cele dotyku co najmniej 44 px: ${v.n}, ${stage}`, small.length === 0, small.slice(0, 5).join(' | '));
      }
      await t.page.screenshot({ path: path.join(SHOTS, `${id}-${v.n}-${stage}.png`), fullPage: true });
      check(`nic nie próbowało wyjść do sieci: ${v.n}, ${stage}`, t.seen.requests.length === 0, t.seen.requests.join(' '));
      await t.context.close();
    }
  }
}
