/* ---------------------------------------------------------------------------
   The part shared by every handytools.it tool: language, page frame, "Save this tool", "About".
   Plain script. No modules, no libraries, no requests, nothing stored in the browser.

   Why the tool lives in a shadow tree: when somebody uses the browser's own "Save page as",
   the browser writes down the page as it stands. What sits in a shadow tree is not part of that
   record, so names and contents of the user's files do not end up in the saved copy.
   At the start the page is drawn from scratch, so such a copy works like a fresh one.
   --------------------------------------------------------------------------- */

/* The fixed parts of this file (everything outside the three blocks: css, licence, app).
   build.mjs puts them here, so the tool can hand out an exact copy of itself. */
var SHELL = /*@SHELL@*/[];

var TOOL = null;      // the tool's own description, set in start()
var lang = 'en';      // 'en' or 'pl'
var root = null;      // the shadow tree with the whole interface
var page = null;
var toastBox = null, toastTimer = 0;

/** A text in the chosen language. English first, Polish second. */
function L(en, pl) { return lang === 'pl' ? pl : en; }

/** Sets attributes, properties and listeners, then adds the children. Texts go in as text, never as markup. */
function fill(node, props, kids, from) {
  for (var k in props || {}) {
    var v = props[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'style') for (var s in v) node.style.setProperty(s, v[s]);
    else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
    // what the user typed is kept as a property, so it never becomes part of the page's markup
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled' || k === 'readOnly') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (var i = from; i < kids.length; i++) add(node, kids[i]);
  return node;
}
function add(node, kid) {
  if (kid === null || kid === undefined || kid === false) return;
  if (Array.isArray(kid)) kid.forEach(function (x) { add(node, x); });
  else node.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
}
function el(tag, props) { return fill(document.createElement(tag), props, arguments, 2); }
function svg(tag, props) { return fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, arguments, 2); }

/* Small line icons, drawn for this project on a 20 by 20 grid. One icon means one thing in every tool. */
var ICONS = {
  save: 'M10 3v9.5M6 8.5l4 4 4-4M4 16.5h12',
  close: 'M5 5l10 10M15 5L5 15',
  info: 'M10 9v5M10 6.2v.1M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 0 0 0-15z',
  plus: 'M10 4v12M4 10h12',
  copy: 'M7.5 7.5h8v9h-8zM4.5 12.5v-9h8',
  shuffle: 'M3 6h3.5l6 8H16M3 14h3.5l1.6-2.1M10.4 8.1L12.5 6H16M14 4l2.2 2L14 8M14 12l2.2 2L14 16',
  back: 'M4 9h8.5a3.5 3.5 0 0 1 0 7H8M7 5.5L3.5 9L7 12.5',
  bin: 'M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6',
  files: 'M3 6.5h5l1.5 2H17v7.5H3z'
};
function icon(name) { return svg('svg', { class: 'i', viewBox: '0 0 20 20', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] })); }

/** The text of one of the blocks of this file, exactly as it was written. */
function raw(id) { return document.getElementById(id).textContent; }

/** Hands a file to the browser to save. The address is a local one (blob:), nothing is sent. */
function download(blob, name) {
  var url = URL.createObjectURL(blob);
  var a = el('a', { href: url, download: name, hidden: true });
  root.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}

/** A short note at the bottom of the screen. Read out by screen readers. Goes away by itself. */
function toast(text) {
  toastBox.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { toastBox.textContent = ''; }, 6000);
}

/** Copies a text. Says honestly when the browser does not allow it. */
function copyText(text) {
  var done = function () { toast(L('Copied.', 'Skopiowane.')); };
  var old = function () {
    // Safari copies only from a field that has the focus and lies outside the shadow tree
    var t = el('textarea', { value: text, 'aria-hidden': 'true', tabindex: '-1', style: { position: 'fixed', top: '0', left: '-9999px' } }), was = root.activeElement;
    document.body.appendChild(t); t.focus({ preventScroll: true }); t.select(); t.setSelectionRange(0, text.length);
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    t.remove(); if (was) was.focus({ preventScroll: true });
    if (ok) done(); else toast(L('The browser did not allow copying. Select the text and copy it yourself.', 'Przeglądarka nie pozwoliła skopiować. Zaznacz tekst i skopiuj ręcznie.'));
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, old); else old();
}

var MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  pl: ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia']
};
/** '2026-12-29' as a date in words. */
function day(iso) { var p = iso.split('-'); return Number(p[2]) + ' ' + MONTHS[lang][Number(p[1]) - 1] + ' ' + p[0]; }

/** A number with the right decimal sign for the language. */
function num(n, digits) { return n.toFixed(digits || 0).replace('.', lang === 'pl' ? ',' : '.'); }
/** A file size in plain units. */
function size(bytes) {
  if (bytes < 1000) return bytes + ' B';
  if (bytes < 1e6) return num(bytes / 1e3, bytes < 1e4 ? 1 : 0) + ' kB';
  if (bytes < 1e9) return num(bytes / 1e6, bytes < 1e7 ? 2 : 1) + ' MB';
  return num(bytes / 1e9, 2) + ' GB';
}

/** An exact copy of this tool, as it was published: without anything the user did here. */
function saveTool() {
  var text = SHELL[0] + raw('css') + SHELL[1] + raw('licence') + SHELL[2] + raw('app') + SHELL[3];
  download(new Blob([text], { type: 'text/html;charset=utf-8' }), TOOL.name().toLowerCase().replace(' ', '-') + '-' + TOOL.version + '.html');
  toast(L('Saved a clean copy of this tool. It works from your disk, without the internet.', 'Zapisano czystą kopię narzędzia. Działa z dysku, bez internetu.'));
}

function aboutSheet() {
  var a = TOOL.about();
  var list = function (items) { return el('ul', null, items.map(function (t) { return el('li', { text: t }); })); };
  var paras = function (items) { return items.map(function (t) { return el('p', { text: t }); }); };
  var licence = el('pre', { hidden: true, tabindex: '0', 'aria-label': L('Licence text', 'Tekst licencji') });
  var more = el('button', { class: 'lk', type: 'button', 'aria-expanded': 'false', text: L('Show the full licence text', 'Pokaż pełny tekst licencji'), onclick: function () {
    if (!licence.textContent) licence.textContent = raw('licence').trim();
    licence.hidden = !licence.hidden; more.setAttribute('aria-expanded', String(!licence.hidden));
    more.textContent = licence.hidden ? L('Show the full licence text', 'Pokaż pełny tekst licencji') : L('Hide the licence text', 'Ukryj tekst licencji');
  } });
  var box = el('dialog', { class: 'about', 'aria-labelledby': 'about-h' },
    el('div', { class: 'head' },
      el('h2', { id: 'about-h', text: L('About this tool', 'O tym narzędziu') }),
      el('button', { class: 'ib', type: 'button', title: L('Close', 'Zamknij'), 'aria-label': L('Close', 'Zamknij'), onclick: function () { box.close(); } }, icon('close'))),
    el('div', { class: 'body' },
      el('p', { class: 'ver', text: TOOL.name() + ' ' + TOOL.version + ' · ' + day(TOOL.date) }),
      paras(a.does),
      el('h3', { text: L('What happens to your data', 'Co się dzieje z Twoimi danymi') }), paras(a.data),
      el('p', { text: L('The rules written into this file forbid it to send anything in the background. It stores nothing in the browser: no cookies, no saved lists. It never checks for a newer version.', 'Zasady zapisane w tym pliku zabraniają mu wysyłać cokolwiek w tle. Niczego nie zapisuje w przeglądarce: żadnych ciasteczek ani zapamiętanych list. Nigdy nie sprawdza, czy jest nowsza wersja.') }),
      el('h3', { text: L('What it cannot do', 'Czego nie potrafi') }), list(a.cannot),
      el('h3', { text: L('Your own copy', 'Własna kopia') }),
      el('p', { text: L('“Save this tool” gives you this one file. Keep it on a disk or a memory stick: on a computer it works without the internet and without our site. A phone often shows a saved file only as a preview, and there the tool does not start. If you save the page with the browser’s own “Save page as”, use the “web page” format (in Safari: “Page Source”). The “single file” (MHTML) and “Web Archive” formats keep a picture of what was on the screen and the tool does not work in it.', '„Zapisz to narzędzie” daje Ci ten jeden plik. Trzymaj go na dysku albo pendrivie: na komputerze działa bez internetu i bez naszej strony. Telefon często pokazuje zapisany plik tylko jako podgląd i wtedy narzędzie się nie uruchamia. Gdy zapisujesz stronę przez „Zapisz stronę jako” w przeglądarce, wybierz format „strona internetowa” (w Safari: „Źródło strony”). Formaty „jeden plik” (MHTML) i „Archiwum WWW” zachowują obraz tego, co było na ekranie, a narzędzie w nich nie działa.') }),
      el('h3', { text: L('Licence and source code', 'Licencja i kod źródłowy') }),
      el('p', { text: L('Copyright (C) 2026 Handy Tools and contributors. Free software: you may use it, change it and pass it on under the GNU Affero General Public License, version 3 or later. It comes with no warranty.', 'Copyright (C) 2026 Handy Tools i współautorzy. Wolne oprogramowanie: możesz go używać, zmieniać je i przekazywać dalej na warunkach licencji GNU Affero General Public License w wersji 3 lub nowszej. Bez żadnej gwarancji.') }),
      el('p', { text: L('This file is its own source code: open it in a text editor. Nothing in it is squeezed or hidden. It uses no code from other projects.', 'Ten plik jest swoim własnym kodem źródłowym: otwórz go w edytorze tekstu. Nic w nim nie jest ściśnięte ani ukryte. Nie ma w nim kodu z innych projektów.') }),
      el('p', { class: 'src' }, L('The sources of all the tools, with their tests and build scripts, and more about the licences: ', 'Źródła wszystkich narzędzi, razem z testami i skryptami budowania, oraz więcej o licencjach: '),
        el('a', { href: lang === 'pl' ? 'https://handytools.it/pl/o-projekcie/#licencje' : 'https://handytools.it/about/#licences', target: '_blank', rel: 'noopener noreferrer' }, 'handytools.it')),
      a.rights ? paras(a.rights) : null,
      more, licence));
  // a click on the dark area around the sheet closes it, like Escape does
  // (only a press that starts there: dragging the scroll bar or selecting text must not close it)
  box.addEventListener('mousedown', function (e) {
    var r = box.getBoundingClientRect();
    if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) { e.preventDefault(); box.close(); }
  });
  return box;
}

/** Draws the whole page in the chosen language. The tool draws its own part in the middle. */
function render() {
  document.documentElement.lang = lang;
  document.title = TOOL.name() + ' · handytools.it';
  var sheet = aboutSheet();
  var main = el('main', null);
  var body = el('div', { class: 'wrap' });
  main.appendChild(body);
  toastBox = el('div', { class: 'toast', role: 'status' });
  var other = lang === 'pl' ? 'en' : 'pl';
  var langBtn = el('button', { class: 'btn quiet', type: 'button', lang: other, id: 'lang', text: other === 'pl' ? 'Polski' : 'English', onclick: function () { lang = other; render(); root.getElementById('lang').focus(); } });
  // on the site the list opens in the same tab; from a saved file it opens beside the tool
  var list = lang === 'pl' ? 'https://handytools.it/pl/narzedzia/' : 'https://handytools.it/tools/';
  var open = function () { sheet.showModal(); };
  page.replaceChildren(
    el('header', { class: 'top' }, el('div', { class: 'wrap bar' },
      el('h1', null, TOOL.mark(), TOOL.name()),
      el('a', Object.assign({ class: 'brand', href: list }, /^https?:$/.test(location.protocol) ? {} : { target: '_blank', rel: 'noopener noreferrer' }), '← ' + L('All tools', 'Wszystkie narzędzia')),
      el('div', { class: 'acts' }, langBtn,
        el('button', { class: 'btn quiet', type: 'button', id: 'savetool', onclick: saveTool }, icon('save'), L('Save this tool', 'Zapisz to narzędzie'))))),
    el('div', { class: 'ruler', 'aria-hidden': 'true' }),
    main,
    el('footer', { class: 'foot' }, el('div', { class: 'wrap' },
      el('p', null, TOOL.name() + ' ' + TOOL.version + ' · ' + day(TOOL.date),
        el('small', { text: L('Works on your device, also without the internet. Sends nothing.', 'Działa na Twoim urządzeniu, także bez internetu. Niczego nie wysyła.') })),
      el('button', { class: 'btn quiet', type: 'button', id: 'about', onclick: open }, icon('info'), L('About and licence', 'O narzędziu i licencja')),
      el('a', { href: lang === 'pl' ? 'https://handytools.it/pl/' : 'https://handytools.it/', target: '_blank', rel: 'noopener noreferrer', text: L('More tools: handytools.it', 'Więcej narzędzi: handytools.it') }))),
    sheet, toastBox);
  TOOL.draw(body);
}

/** Starts the tool. Whatever a saved copy of the page left behind is thrown away first. */
function start(tool) {
  TOOL = tool;
  lang = /^pl\b/i.test(navigator.language || '') ? 'pl' : 'en';
  if (location.hash === '#pl') lang = 'pl';
  if (location.hash === '#en') lang = 'en';
  var keep = { licence: 1, app: 1 };
  var host = el('div', { id: 'tool' });
  var sweep = function () {
    Array.prototype.slice.call(document.body.childNodes).forEach(function (n) {
      if (n !== host && !(n.nodeName === 'SCRIPT' && keep[n.id]) && n.nodeName !== 'NOSCRIPT') n.remove();
    });
  };
  sweep();
  // in a saved copy the leftovers come after this script, so they are swept once more when the whole page has been read
  document.addEventListener('DOMContentLoaded', sweep);
  Array.prototype.slice.call(document.documentElement.attributes).forEach(function (a) { if (a.name !== 'lang') document.documentElement.removeAttribute(a.name); });
  document.body.appendChild(host);
  root = host.attachShadow({ mode: 'open' });
  root.appendChild(el('style', { text: raw('css') }));
  page = el('div', { class: 'page' });
  root.appendChild(page);
  render();
}
