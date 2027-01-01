/* ---------------------------------------------------------------------------
   Handy PDF: put pages of PDF files in a new order, turn them, remove them, join files and split them.

   Two libraries from other projects do the heavy work. Both are in this file unchanged, with their licences:
     PDF.js (Mozilla, Apache-2.0) only draws the small pictures of pages. It never writes a file.
     pdf-lib (MIT) reads a file and copies whole pages into a new one. A page is copied as it is:
     its text, fonts and pictures are the same objects, nothing is turned into a picture.
   Everything else here was written for this tool: what to copy and what to leave out, the screen, the ZIP archive.
   What we know about the file format comes from the published standard, ISO 32000-1 (PDF 1.7).
   The ZIP archive is written after the public description of the format, PKWARE APPNOTE.TXT:
   files are stored without compression, with a CRC-32 checksum.
   --------------------------------------------------------------------------- */

var PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) && Math.min(screen.width, screen.height) < 820;
/* More than this is not opened at all: a clear "no" is better than a tab that stops answering. */
var MOST = PHONE ? { file: 150e6, all: 300e6, pages: 2000 } : { file: 300e6, all: 600e6, pages: 5000 };
var THUMB = 480;                       // the longer side of a page picture, in pixels
var TAG_COLOURS = ['#ffdc2e', '#8fd8d2', '#f6b8a8', '#c5d86d', '#c9b8f0', '#f2ae22', '#9cc7f0', '#e8b4d4'];

var S = {
  files: [],          // every file added: { id, file, name, size, count, doc, tag, colour, notes }
  pages: [],          // the pages of the result, in order: { id, src, index, turn, sel, cut, url, bad }
  undo: [],
  mode: 'one',        // 'one' | 'picked' | 'marks' | 'every'
  every: 2,
  name: '',
  big: false,
  range: '',
  issues: [],         // files that were not added, with the reason
  busy: null,         // { text, done, total, stop }
  said: null          // the last result: { text, kind }
};
var ui = {};
var nextId = 1, fileNo = 0;
var known = [];          // every page that can still come back: on the screen or kept for “Undo”

/** A limit in whole megabytes. */
function mb(bytes) { return Math.round(bytes / 1e6) + ' MB'; }
function fail(code) { var e = new Error(code); e.code = code; return e; }
function free(c) { if (c && c.getContext) { c.width = 0; c.height = 0; } }
function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }

ICONS.turnl = 'M4.5 4.5v4h4M4.9 8.2A5.5 5.5 0 1 1 6.1 13.9';
ICONS.turnr = 'M15.5 4.5v4h-4M15.1 8.2A5.5 5.5 0 1 0 13.9 13.9';
ICONS.earlier = 'M16 10H4M9 5l-5 5 5 5';
ICONS.later = 'M4 10h12M11 5l5 5-5 5';
ICONS.cut = 'M7.5 6a2 2 0 1 1-4 0a2 2 0 0 1 4 0zM7.5 14a2 2 0 1 1-4 0a2 2 0 0 1 4 0zM7.2 7.2l9.3 7.3M7.2 12.8l9.3-7.3';
ICONS.grip = 'M7.5 5.5v.01M12.5 5.5v.01M7.5 10v.01M12.5 10v.01M7.5 14.5v.01M12.5 14.5v.01';
ICONS.bigger = 'M8.5 14a5.5 5.5 0 1 0 0-11a5.5 5.5 0 0 0 0 11zM12.6 12.6L17 17M8.5 6.5v4M6.5 8.5h4';
ICONS.stop = 'M6 6h8v8H6z';
ICONS.warn = 'M10 3.5L2.8 16h14.4zM10 8.5v3.5M10 14.2v.1';

/* ---- "Save this tool": this file has more blocks than the other tools, so it puts itself together here ---- */

/** An exact copy of this tool, as it was published. Replaces the shorter version from the shared part. */
function saveTool() {
  var parts = [SHELL[0]];
  META.blocks.forEach(function (id, i) { parts.push(raw(id), SHELL[i + 1]); });
  download(new Blob(parts, { type: 'text/html;charset=utf-8' }), TOOL.name().toLowerCase().replace(' ', '-') + '-' + TOOL.version + '.html');
  toast(L('Saved a clean copy of this tool. It works from your disk, without the internet.', 'Zapisano czystą kopię narzędzia. Działa z dysku, bez internetu.'));
}

/* ---- the library that draws pages (PDF.js): its own thread, no scripts from documents, no network ---- */

var engine = null, engineDown = null;
var wasm = {};
function bytesOf(id) {
  if (!wasm[id]) { var t = atob(raw(id).replace(/\s+/g, '')), b = new Uint8Array(t.length); for (var i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); wasm[id] = b; }
  return wasm[id];
}
/** PDF.js asks here for the extra files it would normally download. Only the two picture decoders are in this file. */
function Shelf() {}
Shelf.prototype.fetch = function (ask) {
  var id = ask.kind === 'wasmUrl' ? { 'openjpeg.wasm': 'wasm-openjpeg', 'jbig2.wasm': 'wasm-jbig2' }[ask.filename] : '';
  return id ? Promise.resolve(bytesOf(id).slice()) : Promise.reject(new Error('not in this file: ' + ask.filename));
};
function startEngine() {
  if (engine) return engine;
  // The worker part of PDF.js is kept in this file exactly as published, as a module. A page opened from a disk cannot start
  // a module in a thread of its own, so two things are changed on the way: the line with the export goes away, and the
  // address of the script (used only to find files we do not load) is read in the plain way. Nothing else is touched.
  var code = raw('pdfworker'), exportLine = /^export \{[^}]*\};$/m;
  if (!exportLine.test(code)) throw fail('engine');
  code = "(function () {\n'use strict';\n" + code.replace(exportLine, '').replace(/import\.meta\.url/g, 'self.location.href') + '\n})();\n';
  var url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  var thread = new Worker(url);
  engineDown = new Promise(function (ok, no) { thread.addEventListener('error', function () { engine = null; no(fail('engine')); }); });      // the next file gets a fresh start
  engineDown.catch(function () {});
  engine = new pdfjsLib.PDFWorker({ port: thread, verbosity: 0 });
  return engine;
}
/** Opens bytes as a document for drawing. The bytes are handed over to the library's thread. */
function openForView(bytes) {
  var task = pdfjsLib.getDocument({
    data: bytes, worker: startEngine(), verbosity: 0,
    BinaryDataFactory: Shelf, useWorkerFetch: false, useWasm: true,
    enableXfa: false, stopAtErrors: false,
    disableAutoFetch: true, disableRange: true, disableStream: true,
    maxImageSize: 64e6, canvasMaxAreaInBytes: PHONE ? 16e6 : 64e6
  });
  return Promise.race([task.promise, engineDown]);
}

/** Closes a document opened for drawing and frees its memory in the library's thread. */
function shut(doc) { try { if (doc && doc.loadingTask) doc.loadingTask.destroy(); } catch (e) { /* already closed */ } }
/** Is there anything in what the library answered? Newer versions answer with a Map, older ones with a plain object. */
function some(x) { return !!x && (x instanceof Map || x instanceof Set ? x.size > 0 : Array.isArray(x) ? x.length > 0 : Object.keys(x).length > 0); }
function at(x, key) { return x instanceof Map ? x.get(key) : x ? x[key] : undefined; }

/* ---- adding files ---- */

function tagOf(n) { if (!Number.isSafeInteger(n) || n < 0) return String(n); var s = ''; n++; while (n > 0) { n--; s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26); } return s; }
function hasMark(b) { for (var i = 0; i + 4 < b.length; i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2D) return true; return false; }
function bytesUsed() { return live().reduce(function (s, f) { return s + f.size; }, 0); }
/** Files that still have a page in the result. */
function live() { return S.files.filter(function (f) { return S.pages.some(function (p) { return p.src === f; }); }); }

function reason(code, name) {
  var t = {
    empty: L('This file is empty.', 'Ten plik jest pusty.'),
    notpdf: L('This is not a PDF file.', 'To nie jest plik PDF.'),
    broken: L('This file is damaged. It cannot be opened.', 'Ten plik jest uszkodzony. Nie da się go otworzyć.'),
    locked: L('This file needs a password to open. This tool does not open such files. Open it in your PDF program with the password and save a copy without one, if you are allowed to.', 'Ten plik otwiera się hasłem. To narzędzie nie otwiera takich plików. Otwórz go hasłem w swoim programie do PDF i zapisz kopię bez hasła, jeśli masz do tego prawo.'),
    owner: L('This file is protected by its author (encrypted, with limits on what may be done with it). This tool does not take such protection off, so it does not open the file.', 'Ten plik jest zabezpieczony przez autora (zaszyfrowany, z ograniczeniami użycia). To narzędzie nie zdejmuje takich zabezpieczeń, więc nie otwiera pliku.'),
    big: L('This file is too big for this tool: ' + mb(MOST.file) + ' at most.', 'Ten plik jest za duży dla tego narzędzia: najwyżej ' + mb(MOST.file) + '.'),
    full: L('Not added: all files together may take ' + mb(MOST.all) + ' at most.', 'Nie dodano: wszystkie pliki razem mogą mieć najwyżej ' + mb(MOST.all) + '.'),
    many: L('Not added: ' + MOST.pages + ' pages at most.', 'Nie dodano: najwyżej ' + MOST.pages + ' stron.'),
    memory: L('Not enough memory in the browser for this file.', 'Przeglądarce zabrakło pamięci na ten plik.'),
    read: L('The file could not be read from the disk.', 'Nie udało się odczytać pliku z dysku.'),
    engine: L('The part that draws pages did not start in this browser.', 'Część, która rysuje strony, nie uruchomiła się w tej przeglądarce.')
  };
  return t[code] || t.broken;
}

async function readAll(file) {
  try { return new Uint8Array(await file.arrayBuffer()); }
  catch (e) { throw fail(e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'read'); }
}

/** What in this file will not be in the new one. Asked from the drawing library, so no page is read for it. */
async function notesOf(doc) {
  var n = {}, quiet = function () { return null; };
  var meta = await doc.getMetadata().catch(quiet), info = (meta && meta.info) || {};
  n.locked = !!info.EncryptFilterName;
  n.sig = !!info.IsSignaturesPresent;
  n.xfa = !!info.IsXFAPresent;
  n.form = !!info.IsAcroFormPresent && !n.xfa;
  n.outline = some(await doc.getOutline().catch(quiet));
  n.attach = some(await doc.getAttachments().catch(quiet)) || !!info.IsCollectionPresent;
  n.tagged = !!(meta && meta.hasStructTree) || !!at(await doc.getMarkInfo().catch(quiet), 'Marked');
  var js = await doc.getJSActions().catch(quiet), open = await doc.getOpenAction().catch(quiet);
  n.js = some(js) || !!(open && open.action) || !!(await doc.hasJSActions().catch(quiet));
  return n;
}

async function addOne(file) {
  if (!file.size) throw fail('empty');
  var head; try { head = new Uint8Array(await file.slice(0, 1024).arrayBuffer()); } catch (e) { throw fail('read'); }
  if (!hasMark(head)) throw fail('notpdf');
  if (file.size > MOST.file) throw fail('big');
  if (bytesUsed() + file.size > MOST.all) throw fail('full');
  var doc;
  try { doc = await openForView(await readAll(file)); }
  catch (e) { if (e && e.name === 'PasswordException') throw fail('locked'); if (e && typeof e.code === 'string') throw e; throw fail('broken'); }
  var drop = function (code) { shut(doc); return fail(code); };
  if (await doc.getPermissions().catch(function () { return null; })) throw drop('owner');
  if (!doc.numPages) throw drop('broken');
  var notes = await notesOf(doc); if (notes.locked) throw drop('owner');
  if (S.pages.length + doc.numPages > MOST.pages) throw drop('many');
  var src = { id: nextId++, file: file, name: file.name || 'file.pdf', size: file.size, count: doc.numPages, doc: doc, tag: tagOf(fileNo), colour: TAG_COLOURS[fileNo % TAG_COLOURS.length], notes: notes };
  fileNo++; S.files.push(src);
  for (var i = 0; i < doc.numPages; i++) { var item = { id: nextId++, src: src, index: i, turn: 0, sel: false, cut: false, url: '', bad: false }; S.pages.push(item); known.push(item); }
}

async function addFiles(list) {
  var files = Array.prototype.slice.call(list || []);
  if (!files.length || S.busy) return;
  remember();
  var before = S.pages.length;
  S.issues = []; S.said = null;
  S.busy = { text: '', done: 0, total: files.length, stop: false };
  for (var i = 0; i < files.length && !S.busy.stop; i++) {
    S.busy.text = L('Opening ', 'Otwieram ') + files[i].name; S.busy.done = i; paintBusy();
    try { await addOne(files[i]); } catch (e) { S.issues.push({ name: files[i].name, why: reason(e.code) }); }
    paintAll();
  }
  S.busy = null;
  if (S.pages.length === before) S.undo.pop();
  paintAll();
  say(S.pages.length > before ? L('Added pages: ' + (S.pages.length - before) + '.', 'Dodane strony: ' + (S.pages.length - before) + '.') : L('Nothing was added.', 'Nic nie dodano.'));
}

/* ---- small pictures of pages: drawn only when a page comes into view, one at a time ---- */

var waiting = [], drawing = false, watcher = null;
function wanted(item) { if (!item.url && !item.bad && waiting.indexOf(item) < 0) waiting.push(item); drawNext(); }
function canvasBlob(canvas) {
  return new Promise(function (ok) { canvas.toBlob(function (b) { if (b) ok(b); else canvas.toBlob(ok, 'image/png'); }, 'image/jpeg', 0.82); });
}
async function drawNext() {
  if (drawing) return;
  var item = null;
  // the page that came into view last is drawn first
  while (waiting.length) { var it = waiting.pop(); if (!it.url && !it.bad && it.near && S.pages.indexOf(it) >= 0) { item = it; break; } }
  if (!item) return;
  drawing = true;
  var canvas = null;
  try {
    var page = await item.src.doc.getPage(item.index + 1);
    var flat = page.getViewport({ scale: 1 });
    var view = page.getViewport({ scale: THUMB / Math.max(flat.width, flat.height) });
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(view.width)); canvas.height = Math.max(1, Math.round(view.height));
    await page.render({ canvas: canvas, canvasContext: canvas.getContext('2d'), viewport: view, background: '#ffffff' }).promise;
    var blob = await canvasBlob(canvas);
    page.cleanup();
    if (!blob) throw fail('draw');
    if (known.indexOf(item) >= 0) item.url = URL.createObjectURL(blob);      // the page may be gone by now
  } catch (e) { item.bad = true; }
  free(canvas);
  drawing = false;
  paintFace(item);
  drawNext();
}

/* ---- changing the result: every change can be taken back ---- */

function remember() {
  S.ready = null;
  S.undo.push({ pages: S.pages.map(function (p) { return { item: p, turn: p.turn, sel: p.sel, cut: p.cut }; }) });
  if (S.undo.length > 40) S.undo.shift();
}
function undo() {
  if (S.busy) return;
  var last = S.undo.pop(); if (!last) return;
  S.pages = last.pages.map(function (r) { r.item.turn = r.turn; r.item.sel = r.sel; r.item.cut = r.cut; return r.item; });
  S.said = null; paintAll(); say(L('Taken back.', 'Cofnięte.'));
}
/** Lets go of files and page pictures that nothing can bring back any more. */
function tidy() {
  var keepPages = new Set(S.pages), keepFiles = new Set();
  S.undo.forEach(function (u) { u.pages.forEach(function (r) { keepPages.add(r.item); }); });
  keepPages.forEach(function (p) { keepFiles.add(p.src); });
  S.files = S.files.filter(function (f) {
    if (keepFiles.has(f)) return true;
    shut(f.doc); f.doc = null;
    return false;
  });
  known = known.filter(function (p) {
    if (keepPages.has(p)) return true;
    if (p.url) { URL.revokeObjectURL(p.url); p.url = ''; }
    return false;
  });
}
function picked() { return S.pages.filter(function (p) { return p.sel; }); }
/** The pages an action is about: the selected ones, or just the one the action started from. */
function group(item) { return item && !item.sel ? [item] : picked(); }

function turn(items, by) {
  if (S.busy || !items.length) return;
  remember(); items.forEach(function (p) { p.turn = (p.turn + by + 360) % 360; paintFace(p); });
  paintSave(); say(L('Turned pages: ' + items.length + '.', 'Obrócone strony: ' + items.length + '.'));
}
function removePages(items, focusNear) {
  if (S.busy || !items.length) return;
  remember();
  var at = S.pages.indexOf(focusNear || items[0]);
  S.pages = S.pages.filter(function (p) { return items.indexOf(p) < 0; });
  items.forEach(function (p) { p.sel = false; });
  paintAll();
  var next = S.pages[Math.min(at, S.pages.length - 1)];
  if (next && next.box) next.box.focus(); else if (ui.undo) ui.undo.focus();
  say(L('Removed pages: ' + items.length + '. “Undo” brings them back.', 'Usunięte strony: ' + items.length + '. „Cofnij” je przywraca.'));
}
/** Moves pages one place earlier (-1) or later (+1). A block of pages keeps its order. */
function shift(items, by, focus) {
  if (S.busy || !items.length) return;
  var set = new Set(items), list = S.pages.slice(), moved = false;
  if (by < 0) { for (var i = 1; i < list.length; i++) if (set.has(list[i]) && !set.has(list[i - 1])) { var a = list[i - 1]; list[i - 1] = list[i]; list[i] = a; moved = true; } }
  else { for (var k = list.length - 2; k >= 0; k--) if (set.has(list[k]) && !set.has(list[k + 1])) { var b = list[k + 1]; list[k + 1] = list[k]; list[k] = b; moved = true; } }
  if (!moved) return;
  remember(); S.pages = list; paintAll();
  if (focus && focus.box) focus.box.focus();
  say(by < 0 ? L('Moved earlier.', 'Przesunięte wcześniej.') : L('Moved later.', 'Przesunięte dalej.'));
}
/** Puts pages before the page `before` (or at the end). Used by dragging. */
function place(items, before) {
  if (S.busy) return;
  var set = new Set(items), rest = S.pages.filter(function (p) { return !set.has(p); });
  var at = before && !set.has(before) ? rest.indexOf(before) : -1;
  if (before && set.has(before)) { var i = S.pages.indexOf(before); while (i < S.pages.length && set.has(S.pages[i])) i++; at = i < S.pages.length ? rest.indexOf(S.pages[i]) : -1; }
  var block = S.pages.filter(function (p) { return set.has(p); });
  var list = at < 0 ? rest.concat(block) : rest.slice(0, at).concat(block, rest.slice(at));
  if (list.every(function (p, n) { return p === S.pages[n]; })) return;
  remember(); S.pages = list; paintAll();
  say(L('Moved pages: ' + block.length + '.', 'Przeniesione strony: ' + block.length + '.'));
}

/** “2-5, 8” as a list of page numbers. Returns { list } or { error }. */
function parseRange(text, max) {
  var out = [], parts = text.replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { error: L('Type page numbers, for example 2-5, 8.', 'Wpisz numery stron, na przykład 2-5, 8.') };
  for (var i = 0; i < parts.length; i++) {
    var m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(parts[i]);
    if (!m) return { error: L('I do not understand “' + parts[i] + '”. Type numbers like 2-5, 8.', 'Nie rozumiem „' + parts[i] + '”. Wpisz numery tak: 2-5, 8.') };
    var a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    if (a > b) { var t = a; a = b; b = t; }
    if (a < 1 || b > max) return { error: L('There is no page ' + (a < 1 ? a : b) + '. The pages go from 1 to ' + max + '.', 'Nie ma strony ' + (a < 1 ? a : b) + '. Strony mają numery od 1 do ' + max + '.') };
    for (var n = a; n <= b; n++) if (out.indexOf(n) < 0) out.push(n);
  }
  return { list: out };
}

/* ---- what will be saved ---- */

function stem(name) { return name.replace(/\.pdf$/i, ''); }
/** A name that is safe as a file name on every system. Letters of any alphabet stay. */
function safeName(text) {
  var s = text.replace(/[\u0000-\u001f\u007f<>:"\/\\|?*]+/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 120);
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? s + '-' : s;
}
function autoName() {
  var files = live();
  return files.length === 1 ? safeName(stem(files[0].name)) + '-' + L('pages', 'strony') : TOOL.name().toLowerCase().replace(' ', '-');
}
function baseName() { return safeName(stem(S.name)) || autoName() || 'pdf'; }
/** The files to make: [{ name, pages }]. Empty when there is nothing to save in the chosen way. */
function plan() {
  var groups = [], p = S.pages;
  if (S.mode === 'one') groups = [p.slice()];
  else if (S.mode === 'picked') groups = [picked()];
  else if (S.mode === 'marks') { var g = []; p.forEach(function (x) { g.push(x); if (x.cut) { groups.push(g); g = []; } }); groups.push(g); }
  else { var n = Math.max(1, Math.min(S.every, p.length || 1)); for (var i = 0; i < p.length; i += n) groups.push(p.slice(i, i + n)); }
  groups = groups.filter(function (x) { return x.length; });
  var base = baseName(), width = String(groups.length).length;
  return groups.map(function (x, i) { return { pages: x, name: groups.length === 1 ? base + '.pdf' : base + '-' + String(i + 1).padStart(width, '0') + '.pdf' }; });
}

/* ---- copying pages into a new file (pdf-lib) ---- */

function N(s) { return PDFLib.PDFName.of(s); }
/** The value under a key, with a reference followed to the object it points at. */
function look(dict, key) { return dict instanceof PDFLib.PDFDict ? dict.lookup(N(key)) : undefined; }
/** Text of a name or of a text value, or '' for anything else. */
function words(x) { try { return x && x.decodeText ? x.decodeText() : ''; } catch (e) { return ''; } }
/** Only plain addresses may stay in a link: no scripts, no programs, no files on this computer or in its network. */
function plainAddress(text) { var t = text.replace(/[\u0000-\u0020]+/g, ''); return !!t && !/^[\\/]/.test(t) && (/^(https?|mailto|tel|ftp):/i.test(t) || !/^[a-z][a-z0-9+.-]*:/i.test(t)); }
/** Named places of a document (Word, LaTeX and LibreOffice make links this way): name → [page, how to show it]. */
function placesOf(doc) {
  if (doc._places) return doc._places;
  var map = doc._places = new Map();
  var put = function (name, v) { if (v instanceof PDFLib.PDFDict) v = look(v, 'D'); if (name && v instanceof PDFLib.PDFArray) map.set(name, v); };
  var old = look(doc.catalog, 'Dests'); if (old instanceof PDFLib.PDFDict) old.keys().forEach(function (k) { put(words(k), old.lookup(k)); });
  var todo = [look(look(doc.catalog, 'Names'), 'Dests')], seen = new Set();
  while (todo.length) {
    var node = todo.pop(); if (!(node instanceof PDFLib.PDFDict) || seen.has(node)) continue; seen.add(node);
    var kids = look(node, 'Kids'), names = look(node, 'Names');
    if (kids instanceof PDFLib.PDFArray) for (var i = 0; i < kids.size(); i++) todo.push(kids.lookup(i));
    if (names instanceof PDFLib.PDFArray) for (var k = 0; k + 1 < names.size(); k += 2) put(words(names.lookup(k)), names.lookup(k + 1));
  }
  return map;
}
/** Leaves only two kinds of links on a note: to a page that is in this file, and to a plain address. True when one is left. */
function leads(annot, doc) {
  ['AA', 'PA'].forEach(function (k) { annot.delete(N(k)); });
  var act = look(annot, 'A'), kind = look(act, 'S'), jump = kind === N('GoTo');
  if (act instanceof PDFLib.PDFDict) act.delete(N('Next'));
  if (annot.has(N('A')) && !jump && !(kind === N('URI') && plainAddress(words(look(act, 'URI'))))) annot.delete(N('A'));
  if (jump || annot.has(N('Dest'))) {
    var dest = jump ? look(act, 'D') : look(annot, 'Dest');
    if (dest instanceof PDFLib.PDFName || words(dest)) dest = placesOf(doc).get(words(dest));
    var first = dest instanceof PDFLib.PDFArray && dest.size() ? dest.get(0) : null;
    if (jump) act.delete(N('SD'));
    if (first instanceof PDFLib.PDFRef && doc._kept.has(first)) { if (jump) act.set(N('D'), dest); else annot.set(N('Dest'), dest); }
    else { annot.delete(N('Dest')); if (jump) annot.delete(N('A')); }
  }
  return annot.has(N('A')) || annot.has(N('Dest'));
}
/**
 * A form field on a page is tied to the whole form, and through it to fields on pages that were left out.
 * So each one is cut loose: it takes what it needs from above and lets go of the rest.
 * Returns true when the typed text may not show, because the file has no ready picture of it.
 */
function loosen(field, stale) {
  var above = function (key) { var n = field, guard = 0; while (n instanceof PDFLib.PDFDict && guard++ < 50) { if (n.has(N(key))) return n.get(N(key)); n = look(n, 'Parent'); } };
  var got = {}; ['FT', 'Ff', 'V', 'DA', 'Q', 'MaxLen'].forEach(function (k) { got[k] = above(k); });
  ['Parent', 'Kids', 'DV', 'RV', 'Lock', 'SV'].forEach(function (k) { field.delete(N(k)); });
  // a signature covers the bytes of the old file; in a new file it would be false, so only its picture stays
  if (got.FT === N('Sig')) { field.delete(N('V')); field.delete(N('FT')); return false; }
  for (var k in got) if (got[k] !== undefined) field.set(N(k), got[k]);
  var v = look(field, 'V'), filled = v instanceof PDFLib.PDFName ? v !== N('Off') : v !== undefined && (!v.decodeText || words(v) !== '');
  return filled && (stale || !look(look(field, 'AP'), 'N'));
}
/** Takes out the notes that programs leave beside pictures: who made them, where and with what. */
function sweep(doc) {
  doc.context.enumerateIndirectObjects().forEach(function (pair) {
    var o = pair[1]; if (!(o instanceof PDFLib.PDFStream)) return;
    var t = o.dict.get(N('Subtype')); if (t !== N('Image') && t !== N('Form')) return;
    ['Metadata', 'PieceInfo', 'LastModified', 'StructParent', 'StructParents'].forEach(function (k) { o.dict.delete(N(k)); });
  });
}
/** What a page needs to look the same. Everything else in it (notes of programs, thumbnails, scripts, effects) stays behind. */
var PAGE_KEYS = ['Type', 'Parent', 'Resources', 'MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Contents', 'Rotate', 'Group', 'Annots', 'UserUnit', 'Tabs', 'VP', 'BoxColorInfo'];
function arr(dict, key) { var a = look(dict, key); return a instanceof PDFLib.PDFArray ? a.asArray() : []; }
/** Layers: which are switched off stays as the files say. Without this, hidden layers would show. Layers of other pages are left out. */
function layers(out, docs) {
  var all = [], off = [], order = [], auto = [], locked = [], radio = [];
  docs.forEach(function (doc) {
    var props = look(doc.catalog, 'OCProperties'); if (!(props instanceof PDFLib.PDFDict)) return;
    var map = doc._copier.traversedObjects, d = look(props, 'D');
    // a layer that a copied page uses has already been copied with it
    var used = function (list) { return list.filter(function (r) { return r instanceof PDFLib.PDFRef && map.has(r); }).map(function (r) { return map.get(r); }); };
    var tree = function (list, deep) {
      var made = [], label = null;
      list.forEach(function (x, i) {
        if (x instanceof PDFLib.PDFRef && map.has(x)) { made.push(map.get(x)); return; }
        var v = x instanceof PDFLib.PDFRef ? doc.context.lookup(x) : x;
        if (v instanceof PDFLib.PDFArray && deep < 20) { var in2 = tree(v.asArray(), deep + 1); if (in2.length) made.push(in2); }
        else if (i === 0 && deep && v && v.decodeText) label = v.clone();
      });
      return made.length && label ? [label].concat(made) : made;
    };
    var ocgs = arr(props, 'OCGs'), on = arr(d, 'ON');
    all = all.concat(used(ocgs));
    off = off.concat(used(look(d, 'BaseState') === N('OFF') ? ocgs.filter(function (r) { return on.indexOf(r) < 0; }) : arr(d, 'OFF')));
    order = order.concat(tree(arr(d, 'Order'), 0)); locked = locked.concat(used(arr(d, 'Locked')));
    arr(d, 'RBGroups').forEach(function (g) { var x = g instanceof PDFLib.PDFRef ? doc.context.lookup(g) : g; var u = x instanceof PDFLib.PDFArray ? used(x.asArray()) : []; if (u.length > 1) radio.push(u); });
    arr(d, 'AS').forEach(function (g) { var x = g instanceof PDFLib.PDFRef ? doc.context.lookup(g) : g, u = used(arr(x, 'OCGs')); if (u.length) auto.push({ Event: look(x, 'Event'), Category: arr(x, 'Category'), OCGs: u }); });
  });
  if (!all.length) return;
  var d2 = { OFF: off, Order: order };
  if (auto.length) d2.AS = auto; if (locked.length) d2.Locked = locked; if (radio.length) d2.RBGroups = radio;
  out.catalog.set(N('OCProperties'), out.context.obj({ OCGs: all, D: d2 }));
}
/**
 * Copies pages into a new document, in the given order. wanted: [{ doc, index, turn }], turn is the final angle.
 * Left out on purpose: scripts, the value of signatures, links to pages that are not in this file, and anything that
 * hangs on pages left out. out.unseen: how many form fields may not show what was typed in them.
 */
async function assemble(wanted, tick) {
  var out = await PDFLib.PDFDocument.create({ updateMetadata: false });
  // the new file says nothing about itself: no title, author, program name or dates
  var info = out.context.trailerInfo.Info; if (info) { out.context.delete(info); out.context.trailerInfo.Info = undefined; }
  var dead = out.context.nextRef(), docs = [];
  wanted.forEach(function (w) { if (docs.indexOf(w.doc) < 0) docs.push(w.doc); });
  docs.forEach(function (doc) {
    doc._copier = PDFLib.PDFObjectCopier.for(doc.context, out.context); doc._pages = doc.getPages(); doc._kept = new Set(); doc._notes = new Set();
    // a page that is not going into this file must not be dragged along by a link or a form field that points at it
    doc._pages.forEach(function (p) { doc._copier.traversedObjects.set(p.ref, dead); });
  });
  wanted.forEach(function (w) { var ref = w.doc._pages[w.index].ref; w.ref = out.context.nextRef(); w.doc._copier.traversedObjects.set(ref, w.ref); w.doc._kept.add(ref); arr(w.doc._pages[w.index].node, 'Annots').forEach(function (r) { if (r instanceof PDFLib.PDFRef) w.doc._notes.add(r); }); });
  out.unseen = 0;
  for (var i = 0; i < wanted.length; i++) {
    var w = wanted[i], doc = w.doc, leaf = doc._pages[w.index].node;
    leaf.keys().forEach(function (k) { if (PAGE_KEYS.indexOf(k.asString().slice(1)) < 0) leaf.delete(k); });
    var stale = look(look(doc.catalog, 'AcroForm'), 'NeedAppearances') === PDFLib.PDFBool.True;
    var annots = look(leaf, 'Annots'), had = leaf.get(N('Annots'));
    if (annots instanceof PDFLib.PDFArray) {
      var keep = doc.context.obj([]);
      for (var k = 0; k < annots.size(); k++) {
        var a = annots.lookup(k);
        if (!(a instanceof PDFLib.PDFDict)) continue;
        var kind = look(a, 'Subtype'), left = leads(a, doc);
        a.delete(N('StructParent'));
        if (kind === N('Link') && !left) continue;
        if (kind === N('Widget')) { if (loosen(a, stale)) out.unseen++; }
        else {
          // a note may point at another note (an answer, an open window); only at one that comes along
          ['IRT', 'Popup', 'Parent'].forEach(function (key) { var r = a.get(N(key)); if (r && !(r instanceof PDFLib.PDFRef && doc._notes.has(r))) a.delete(N(key)); });
          if (kind === N('Popup') && !a.has(N('Parent'))) continue;
        }
        keep.push(annots.get(k));
      }
      if (keep.size()) leaf.set(N('Annots'), keep); else leaf.delete(N('Annots'));
    }
    var copy = doc._copier.copy(leaf);
    if (had) leaf.set(N('Annots'), had);
    copy.set(N('Rotate'), PDFLib.PDFNumber.of(w.turn));
    out.context.assign(w.ref, copy);
    out.addPage(PDFLib.PDFPage.of(copy, w.ref, out));
    if (tick && i % 25 === 24) await tick(i + 1);
  }
  layers(out, docs);
  out.context.assign(dead, PDFLib.PDFNull);
  docs.forEach(function (doc) { doc._copier = doc._pages = doc._kept = doc._notes = doc._places = null; });
  return out;
}

/* ---- ZIP: several files in one archive, stored as they are ---- */

var CRC = null;
function crc32(bytes) {
  if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  var r = 0xFFFFFFFF;
  for (var i = 0; i < bytes.length; i++) r = CRC[(r ^ bytes[i]) & 0xFF] ^ (r >>> 8);
  return (r ^ 0xFFFFFFFF) >>> 0;
}
function le(n, bytes) { var a = []; for (var i = 0; i < bytes; i++) a.push((n >>> (8 * i)) & 0xFF); return a; }
/** files: [{ name, blob, crc, size }]. PDF files are already compressed inside, so they are stored as they are. */
function zip(files) {
  var now = new Date(), enc = new TextEncoder();
  var time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  var date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  var parts = [], central = [], at = 0;
  files.forEach(function (f) {
    var name = enc.encode(f.name);
    // 0x0800: the name is written in UTF-8; method 0: stored without compression
    var common = [].concat(le(20, 2), le(0x0800, 2), le(0, 2), le(time, 2), le(date, 2), le(f.crc, 4), le(f.size, 4), le(f.size, 4), le(name.length, 2), le(0, 2));
    var local = new Uint8Array([].concat(le(0x04034b50, 4), common));
    parts.push(local, name, f.blob);
    central.push(new Uint8Array([].concat(le(0x02014b50, 4), le(20, 2), common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(at, 4))), name);
    at += local.length + name.length + f.size;
  });
  var csize = central.reduce(function (s, p) { return s + p.length; }, 0);
  var end = new Uint8Array([].concat(le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(csize, 4), le(at, 4), le(0, 2)));
  return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
}

/* ---- saving ---- */

function sayWhy(e) {
  if (e && e.code === 'stop') return L('Stopped. Nothing was saved.', 'Przerwane. Nic nie zapisano.');
  if (e && e.code === 'changed') return L('“' + e.file + '” could not be read again from the disk. Was it moved or changed? Remove it from the list and add it again.', 'Nie udało się ponownie odczytać pliku „' + e.file + '” z dysku. Może został przeniesiony albo zmieniony? Usuń go z listy i dodaj jeszcze raz.');
  if (e && e.code === 'owner') return '“' + e.file + '”: ' + reason('owner');
  if (e && e.code === 'unsafe') return L('“' + e.file + '” is built in an unusual way and a safe copy of its pages cannot be made. Nothing was saved. Remove this file from the list to save the rest.', 'Plik „' + e.file + '” jest zbudowany nietypowo i nie da się bezpiecznie skopiować jego stron. Nic nie zapisano. Usuń ten plik z listy, żeby zapisać resztę.');
  if (e && e.code === 'check') return L('The new file did not pass the check after writing, so it was not saved. Please tell us about it.', 'Nowy plik nie przeszedł sprawdzenia po zapisie, więc nie został zapisany. Daj nam o tym znać.');
  if (e && (e.code === 'memory' || e.name === 'RangeError')) return L('The browser ran out of memory. Nothing was saved. Try fewer or smaller files.', 'Przeglądarce zabrakło pamięci. Nic nie zapisano. Spróbuj z mniejszą liczbą plików albo z mniejszymi plikami.');
  if (e && e.code === 'zip') return L('Too much for one ZIP archive (4 GB at most). Split into fewer parts or save in turns.', 'Za dużo na jedno archiwum ZIP (najwyżej 4 GB). Podziel na mniej części albo zapisuj partiami.');
  return L('Saving did not work. Nothing was saved.', 'Zapis się nie udał. Nic nie zapisano.');
}

/** Compares pages of the new file with the originals, read by the other library: size, angle and text. All of them, or 40 spread evenly. */
async function compare(fresh, pages, wanted, busy) {
  var n = pages.length, step = Math.max(1, n / 40), text = async function (page) { var c = await page.getTextContent(); return c.items.map(function (i) { return i.str || ''; }).join(''); };
  for (var x = 0; x < n; x += step) {
    if (busy.stop) throw fail('stop');
    var i = Math.floor(x), p = pages[i], was = null, had = null;
    try { was = await p.src.doc.getPage(p.index + 1); had = await text(was); } catch (e) { continue; }      // not readable before, so nothing to compare
    var ok = false;
    try { var now = await fresh.getPage(i + 1); ok = now.rotate === wanted[i].turn && now.view.join() === was.view.join() && await text(now) === had; } catch (e) { /* not the same */ }
    if (!ok) { var u = fail('unsafe'); u.file = p.src.name; throw u; }
  }
}

async function save() {
  var todo = plan();
  if (!todo.length || S.busy) return;
  var all = todo.reduce(function (s, t) { return s + t.pages.length; }, 0), used = [];
  todo.forEach(function (t) { t.pages.forEach(function (p) { if (used.indexOf(p.src) < 0) used.push(p.src); }); });
  var busy = S.busy = { text: '', done: 0, total: used.length * 3 + all + todo.length * 3, stop: false };
  var step = async function (text, done) { if (busy.stop) throw fail('stop'); busy.text = text; busy.done = done; paintBusy(); await pause(); if (busy.stop) throw fail('stop'); };
  S.said = null; S.ready = null; paintAll();
  var docs = new Map(), made = [], unseen = 0, base = baseName();
  try {
    for (var i = 0; i < used.length; i++) {
      var src = used[i];
      await step(L('Reading ', 'Czytam ') + src.name, i * 3);
      var bytes; try { bytes = await readAll(src.file); } catch (e) { if (e.code === 'memory') throw e; var c = fail('changed'); c.file = src.name; throw c; }
      var doc;
      try { doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); }
      catch (e) { var u = fail(e instanceof RangeError ? 'memory' : e instanceof PDFLib.EncryptedPDFError ? 'owner' : 'unsafe'); u.file = src.name; throw u; }
      if (doc.getPageCount() !== src.count) { var m = fail('unsafe'); m.file = src.name; throw m; }
      sweep(doc); docs.set(src, doc); bytes = null;
    }
    var at = used.length * 3;
    for (var k = 0; k < todo.length; k++) {
      var t = todo[k], count = t.pages.length;
      var label = todo.length > 1 ? L('File ' + (k + 1) + ' of ' + todo.length + ': ', 'Plik ' + (k + 1) + ' z ' + todo.length + ': ') : '';
      await step(label + L('copying pages', 'kopiuję strony'), at);
      var wantedPages = [];
      for (var q = 0; q < count; q++) {
        var p = t.pages[q];
        if (p.base === undefined) { var r = docs.get(p.src).getPage(p.index).getRotation().angle; p.base = r % 90 ? 0 : ((r % 360) + 360) % 360; }
        wantedPages.push({ doc: docs.get(p.src), index: p.index, turn: (p.base + p.turn) % 360 });
      }
      var out = await assemble(wantedPages, function (n) { return step(label + L('copying pages, ' + n + ' of ' + count, 'kopiuję strony, ' + n + ' z ' + count), at + n); });
      at += count; unseen += out.unseen;
      await step(label + L('writing', 'zapisuję'), at);
      var data = await out.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: 400 });
      out = null;
      await step(label + L('checking', 'sprawdzam'), at + 2);
      var file = { name: t.name, size: data.length, crc: todo.length > 1 ? crc32(data) : 0, blob: new Blob([data], { type: 'application/pdf' }), pages: count };
      // the new file is opened once more, by the other library, before it is handed over
      var again = null;
      try { again = await openForView(data); if (again.numPages !== count) throw fail('check'); await compare(again, t.pages, wantedPages, busy); }
      catch (e) { throw e && (e.code === 'unsafe' || e.code === 'stop') ? e : fail('check'); }
      finally { shut(again); }
      data = null; made.push(file); at += 3;
    }
    docs.clear();
    if (made.length === 1) S.ready = { blob: made[0].blob, name: made[0].name };
    else {
      var total = made.reduce(function (s, f) { return s + f.size + 200; }, 0);
      if (made.length > 65000 || total > 4000000000) throw fail('zip');
      S.ready = { blob: zip(made), name: base + '.zip' };
    }
    download(S.ready.blob, S.ready.name);
    var sum = made.reduce(function (s, f) { return s + f.size; }, 0);
    S.said = { kind: 'good', text: made.length === 1
      ? L('Saved ' + made[0].name + ': pages ' + made[0].pages + ', ' + size(sum) + '.', 'Zapisano ' + made[0].name + ': strony ' + made[0].pages + ', ' + size(sum) + '.')
      : L('Saved ' + base + '.zip with ' + made.length + ' PDF files, ' + size(sum) + ' together.', 'Zapisano ' + base + '.zip, a w nim pliki PDF: ' + made.length + ', razem ' + size(sum) + '.') };
  if (unseen) S.said = { kind: '', text: S.said.text + L(' Check the form fields: in ' + unseen + ' of them the typed text may be missing or out of date, because the original has no ready picture of it. To be sure, print the original to a new PDF first and add that one.', ' Sprawdź pola formularza. Pola, w których wpisany tekst może się nie pokazać albo być nieaktualny: ' + unseen + '. Oryginał nie ma zapisanego ich wyglądu. Dla pewności wydrukuj najpierw oryginał do nowego PDF i dodaj tamten plik.') };
  } catch (e) {
    S.said = { kind: e && e.code === 'stop' ? '' : 'bad', text: sayWhy(e) };
  }
  docs.clear(); made = null;
  S.busy = null; paintAll();
  say(S.said.text);
}

/* ---- the screen ---- */

/** Puts new children into a node in place of the old ones. */
function swap(node, kids) { node.replaceChildren(); add(node, kids); }
function say(text) { if (ui.live) { ui.live.textContent = ''; setTimeout(function () { if (ui.live) ui.live.textContent = text; }, 30); } }
function angle(p) { return p.turn ? L(' Turned by ' + p.turn + '°.', ' Obrócona o ' + p.turn + '°.') : ''; }
function partOf() {
  var map = new Map();
  if (S.mode === 'marks' || S.mode === 'every') plan().forEach(function (t, i) { t.pages.forEach(function (p) { map.set(p, i + 1); }); });
  return map;
}
function paintFace(p) {
  if (!p.box) return;
  var n = S.pages.indexOf(p) + 1;
  p.box.setAttribute('aria-label', L('Page ' + n + '. From file ' + p.src.tag + ', ' + p.src.name + ', page ' + (p.index + 1) + '.', 'Strona ' + n + '. Z pliku ' + p.src.tag + ', ' + p.src.name + ', strona ' + (p.index + 1) + '.') + angle(p));
  if (p.url && !p.img.getAttribute('src')) { p.img.setAttribute('src', p.url); p.img.hidden = false; p.wait.hidden = true; }
  if (p.bad) { p.wait.textContent = L('No preview', 'Brak podglądu'); p.wait.title = L('This page could not be drawn here. It will still be copied as it is.', 'Tej strony nie udało się tu narysować. Mimo to zostanie skopiowana bez zmian.'); }
  p.img.style.transform = p.turn ? 'rotate(' + p.turn + 'deg)' : '';
}
function tile(p, n, part) {
  p.img = el('img', { alt: '', draggable: 'false', hidden: true });
  p.wait = el('span', { class: 'wait', text: '…' });
  p.box = el('input', { type: 'checkbox', class: 'pick', checked: p.sel, onchange: function () { p.sel = p.box.checked; p.li.classList.toggle('sel', p.sel); paintTools(); paintSave(); }, onfocus: function () { reach(p); }, onkeydown: function (e) { keys(e, p); } });
  p.cutBtn = el('button', { class: 'cut', type: 'button', 'aria-label': p.cut ? L('Split here, after page ' + n, 'Tu podział, po stronie ' + n) : L('Split after page ' + n, 'Podziel po stronie ' + n), 'aria-pressed': String(p.cut), hidden: S.mode !== 'marks' || n === S.pages.length, onclick: function () {
    if (S.busy) return;
    remember(); p.cut = !p.cut; paintAll(); p.cutBtn.focus();
    say(p.cut ? L('A new file starts after page ' + n + '.', 'Po stronie ' + n + ' zaczyna się nowy plik.') : L('No split after page ' + n + '.', 'Bez podziału po stronie ' + n + '.'));
  } }, icon('cut'), el('span', { text: p.cut ? L('Split here', 'Tu podział') : L('Split after', 'Podziel po') }));
  var quiet = function (cls, text, style) { return el('span', { class: cls, 'aria-hidden': 'true', style: style, text: text }); };
  p.li = el('li', { class: 'pg' + (p.sel ? ' sel' : '') + (p.cut && S.mode === 'marks' ? ' cutafter' : ''), 'data-id': String(p.id) },
    el('div', { class: 'pgtop' },
      el('label', { class: 'face' },
        el('span', { class: 'sheet' }, p.wait, p.img),
        el('span', { class: 'cap' }, p.box, quiet('no', String(n)), quiet('tag', p.src.tag + '·' + (p.index + 1), { background: p.src.colour }), part ? quiet('part', '→ ' + part) : null)),
      el('span', { class: 'grip', 'aria-hidden': 'true', title: L('Drag to move', 'Przeciągnij, żeby przenieść') }, icon('grip'))),
    p.cutBtn);
  p.li.addEventListener('pointerdown', function (e) { dragStart(e, p); });
  paintFace(p);
  return p.li;
}
/** The Tab key stops at one page only, the last one used; arrows walk further. Otherwise 500 pages would mean 500 presses. */
function reach(p) { S.pages.forEach(function (x) { if (!x.box) return; var t = x === p ? '0' : '-1'; if (x.box.getAttribute('tabindex') !== t) { x.box.setAttribute('tabindex', t); x.cutBtn.setAttribute('tabindex', t); } }); S.last = p; }
/** Keys on a page: arrows walk between pages, Alt with an arrow moves the page, Delete removes it. */
function keys(e, p) {
  var i = S.pages.indexOf(p), go = null;
  var back = e.key === 'ArrowLeft' || e.key === 'ArrowUp', forth = e.key === 'ArrowRight' || e.key === 'ArrowDown';
  if ((back || forth) && e.altKey) { e.preventDefault(); shift(group(p), back ? -1 : 1, p); return; }
  if (back) go = S.pages[i - 1]; else if (forth) go = S.pages[i + 1];
  else if (e.key === 'Home') go = S.pages[0]; else if (e.key === 'End') go = S.pages[S.pages.length - 1];
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removePages(group(p), p); return; }
  if (go) { e.preventDefault(); go.box.focus(); }
}

/* Dragging pages with a mouse or a finger. A finger drags by the handle in the corner, so the list can still be scrolled. */
var drag = null;
function dragStart(e, p) {
  if (e.button > 0 || S.busy || drag) return;
  if (e.target.closest('button')) return;
  if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
  drag = { item: p, x: e.clientX, y: e.clientY, on: false, id: e.pointerId, before: null, moved: [] };
  window.addEventListener('pointermove', dragMove); window.addEventListener('pointerup', dragEnd); window.addEventListener('pointercancel', dragStop);
  if (e.target.closest('.grip')) e.preventDefault();
}
function dragMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.on) {
    if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 8) return;
    drag.on = true; drag.moved = group(drag.item);
    drag.moved.forEach(function (p) { p.li.classList.add('moving'); });
    ui.list.classList.add('dragging');
  }
  e.preventDefault();
  var r = ui.list.getBoundingClientRect();
  if (e.clientY < r.top + 40) ui.list.scrollTop -= 14; else if (e.clientY > r.bottom - 40) ui.list.scrollTop += 14;
  var hit = root.elementFromPoint(e.clientX, e.clientY), li = hit && hit.closest ? hit.closest('.pg') : null;
  if (!li) return;
  var p = S.pages.filter(function (x) { return x.li === li; })[0]; if (!p) return;
  var b = li.getBoundingClientRect(), after = e.clientX > b.left + b.width / 2;
  drag.before = after ? S.pages[S.pages.indexOf(p) + 1] || null : p;
  drag.set = true;
  var lr = ui.list.getBoundingClientRect();
  ui.mark.hidden = false;
  ui.mark.style.top = (b.top - lr.top + ui.list.scrollTop) + 'px'; ui.mark.style.height = b.height + 'px';
  ui.mark.style.left = ((after ? b.right + 3 : b.left - 7) - lr.left) + 'px';
}
function dragStop() {
  window.removeEventListener('pointermove', dragMove); window.removeEventListener('pointerup', dragEnd); window.removeEventListener('pointercancel', dragStop);
  if (drag && drag.on) { drag.moved.forEach(function (p) { if (p.li) p.li.classList.remove('moving'); }); ui.list.classList.remove('dragging'); ui.mark.hidden = true; }
  drag = null;
}
function dragEnd(e) {
  var d = drag; dragStop();
  if (!d || !d.on) return;
  // the click that ends a drag must not tick the box
  var eat = function (ev) { ev.preventDefault(); ev.stopPropagation(); };
  window.addEventListener('click', eat, true); setTimeout(function () { window.removeEventListener('click', eat, true); }, 0);
  if (d.set) place(d.moved, d.before);
}

function paintList() {
  if (!ui.list) return;
  var part = partOf(), had = root.activeElement, hadItem = S.pages.filter(function (p) { return p.box === had || p.cutBtn === had; })[0], wasCut = hadItem && hadItem.cutBtn === had;
  if (watcher) watcher.disconnect();
  watcher = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) { var p = en.target.item; p.near = en.isIntersecting; if (p.near) wanted(p); });
  }, { root: ui.list, rootMargin: '300px 0px' });
  var top = ui.list.scrollTop;
  ui.mark = el('li', { class: 'mark', hidden: true, 'aria-hidden': 'true' });
  swap(ui.list, [S.pages.map(function (p, i) { var li = tile(p, i + 1, part.get(p)); li.item = p; watcher.observe(li); return li; }), ui.mark]);
  ui.list.classList.toggle('big', S.big);
  ui.list.scrollTop = top;
  if (S.pages.length) reach(S.pages.indexOf(S.last) >= 0 ? S.last : S.pages[0]);
  if (hadItem && hadItem.box) (wasCut && !hadItem.cutBtn.hidden ? hadItem.cutBtn : hadItem.box).focus({ preventScroll: true });
}
function paintTools() {
  if (!ui.count) return;
  var n = picked().length, all = S.pages.length, busy = !!S.busy;
  ui.count.textContent = L('Selected: ' + n + ' of ' + all, 'Zaznaczone: ' + n + ' z ' + all);
  ui.acts.forEach(function (b) { b.disabled = !n || busy; });
  ui.allBtn.disabled = n === all || busy; ui.noneBtn.disabled = !n || busy;
  ui.undo.disabled = !S.undo.length || busy;
  ui.add.disabled = busy; ui.pick.disabled = busy; ui.rangeBtn.disabled = busy;
}
function note(text, strong) { return el('li', { class: strong ? 'strong' : null }, icon('warn'), el('span', { text: text })); }
function paintFiles() {
  if (!ui.files) return;
  swap(ui.files, live().map(function (f) {
    var left = S.pages.filter(function (p) { return p.src === f; }).length, n = f.notes, notes = [];
    if (n.sig) notes.push(note(L('Signed electronically. The signature will not be in the new file: only its picture stays on the page. Keep the original.', 'Podpisany elektronicznie. W nowym pliku podpisu nie będzie: na stronie zostanie tylko jego obraz. Zachowaj oryginał.'), true));
    if (n.form) notes.push(note(L('Has a form. In the new file the fields may stop working. What was typed in stays visible if the file holds a ready picture of it. If something may be missing, the tool says so after saving.', 'Ma formularz. W nowym pliku pola mogą przestać działać. To, co wpisano, zostaje widoczne, jeśli plik ma zapisany wygląd pól. Gdy czegoś może brakować, narzędzie powie o tym po zapisie.'), true));
    if (n.xfa) notes.push(note(L('Has a form of a special kind (XFA). Its pages may come out empty or with a notice instead of the form.', 'Ma formularz szczególnego rodzaju (XFA). Jego strony mogą wyjść puste albo z komunikatem zamiast formularza.'), true));
    if (n.outline) notes.push(note(L('Has bookmarks (a table of contents on the side). They will not be in the new file.', 'Ma zakładki (spis treści z boku). W nowym pliku ich nie będzie.')));
    if (n.attach) notes.push(note(L('Has files attached inside. They will not be in the new file.', 'Ma załączone pliki w środku. W nowym pliku ich nie będzie.')));
    if (n.tagged) notes.push(note(L('Prepared for screen readers (tagged). The tags will not be in the new file.', 'Przygotowany dla czytników ekranu (znaczniki). W nowym pliku znaczników nie będzie.')));
    if (n.js) notes.push(note(L('Has scripts inside. They are not run here and are not copied.', 'Ma w środku skrypty. Tutaj nie są uruchamiane i nie są kopiowane.')));
    return el('li', { class: 'file' },
      el('span', { class: 'tag', style: { background: f.colour }, text: f.tag }),
      el('span', { class: 'fmain' }, el('span', { class: 'fname', text: f.name }),
        el('span', { class: 'hint', text: (left === f.count ? L('pages: ' + f.count, 'strony: ' + f.count) : L('pages: ' + left + ' of ' + f.count, 'strony: ' + left + ' z ' + f.count)) + ' · ' + size(f.size) })),
      el('button', { class: 'ib', type: 'button', disabled: !!S.busy, title: L('Remove this file from the result', 'Usuń ten plik z wyniku'), 'aria-label': L('Remove file ' + f.name + ' from the result', 'Usuń plik ' + f.name + ' z wyniku'), onclick: function () { removePages(S.pages.filter(function (p) { return p.src === f; })); } }, icon('bin')),
      notes.length ? el('ul', { class: 'notes' }, notes) : null);
  }));
  swap(ui.issues, S.issues.map(function (x) { return el('li', null, el('b', { text: x.name + ': ' }), x.why); }));
  ui.issuesBox.hidden = !S.issues.length;
}
function span(pages) {
  var a = S.pages.indexOf(pages[0]) + 1, b = S.pages.indexOf(pages[pages.length - 1]) + 1;
  return a === b ? String(a) : a + '–' + b;
}
function paintSave() {
  if (!ui.sum) return;
  var todo = plan(), text = '', busy = !!S.busy;
  if (S.mode === 'one') text = L('One file with all pages: ' + S.pages.length + '.', 'Jeden plik ze wszystkimi stronami: ' + S.pages.length + '.');
  else if (S.mode === 'picked') text = todo.length ? L('One file with the selected pages: ' + todo[0].pages.length + '.', 'Jeden plik z zaznaczonymi stronami: ' + todo[0].pages.length + '.') : L('Select the pages you want first.', 'Najpierw zaznacz strony, które chcesz zapisać.');
  else if (todo.length < 2) text = S.mode === 'marks' ? L('Mark where to split: press “Split after” under a page.', 'Zaznacz miejsca podziału: naciśnij „Podziel po” pod stroną.') : L('One file. Choose a smaller number to get more.', 'Jeden plik. Wybierz mniejszą liczbę, żeby było ich więcej.');
  else text = L('Files: ' + todo.length + '. Pages ', 'Pliki: ' + todo.length + '. Strony ') + todo.slice(0, 6).map(function (t) { return span(t.pages); }).join(', ') + (todo.length > 6 ? ', …' : '') + L('. Saved together in one ZIP archive.', '. Zapisane razem w jednym archiwum ZIP.');
  ui.sum.textContent = text;
  ui.save.disabled = busy || !todo.length;
  ui.save.lastChild.textContent = todo.length > 1 ? L('Save ' + todo.length + ' files (ZIP)', 'Zapisz pliki: ' + todo.length + ' (ZIP)') : L('Save the PDF', 'Zapisz PDF');
  ui.nameIn.placeholder = autoName();
  ui.everyRow.hidden = S.mode !== 'every';
  ui.everyIn.max = String(Math.max(1, S.pages.length));
  ui.saidBox.textContent = S.said ? S.said.text : ''; ui.saidBox.className = 'msg said ' + (S.said ? S.said.kind : '');
  ui.again.hidden = !S.ready || busy; ui.again.textContent = S.ready ? L('No file? Save “' + S.ready.name + '” once more', 'Nie ma pliku? Zapisz „' + S.ready.name + '” jeszcze raz') : '';
  Array.prototype.forEach.call(ui.modes.querySelectorAll('input'), function (i) { i.disabled = busy; });
}
function paintBusy() {
  if (!ui.busyBox) return;
  var b = S.busy;
  ui.busyBox.hidden = !b;
  if (!b) return;
  ui.bar.max = Math.max(1, b.total); ui.bar.value = Math.min(b.done, b.total);
  ui.busyText.textContent = b.stop ? L('Stopping…', 'Przerywam…') : b.text;
}
function paintAll() {
  if (!ui.desk) return;
  tidy();
  var some = S.pages.length > 0 || live().length > 0 || S.undo.length > 0;
  ui.empty.hidden = some; ui.desk.hidden = !some;
  swap(ui.emptyIssues, some ? [] : S.issues.map(function (x) { return el('li', null, el('b', { text: x.name + ': ' }), x.why); }));
  ui.emptyIssuesBox.hidden = some || !S.issues.length;
  ui.nothing.hidden = S.pages.length > 0;
  paintList(); paintTools(); paintFiles(); paintSave(); paintBusy();
}

function draw(body) {
  S.pages.forEach(function (p) { p.li = p.box = p.img = p.wait = p.cutBtn = null; });
  ui = {};
  // the sentence from the shared part is not true for this tool: it carries two libraries
  var sheet = root.querySelector('dialog.about'), old = L('It uses no code from other projects.', 'Nie ma w nim kodu z innych projektów.');
  Array.prototype.forEach.call(sheet.querySelectorAll('p'), function (p) {
    if (p.textContent.indexOf(old) >= 0) p.textContent = L('This file is its own source code: open it in a text editor. The code of the tool itself is not squeezed or hidden. Two libraries from other projects are inside, in readable form: PDF.js and pdf-lib. What was changed in them is written in the licence text below, next to their licences. Two small picture decoders are inside as ready programs (WebAssembly); the licence text says where their source code is.', 'Ten plik jest swoim własnym kodem źródłowym: otwórz go w edytorze tekstu. Kod samego narzędzia nie jest ściśnięty ani ukryty. W środku są dwie biblioteki z innych projektów, w czytelnej postaci: PDF.js i pdf-lib. Co w nich zmieniono, jest zapisane w tekście licencji poniżej, razem z ich licencjami. Dwa małe dekodery obrazów są w środku jako gotowe programy (WebAssembly); tekst licencji mówi, gdzie jest ich kod źródłowy.');
  });

  ui.input = el('input', { type: 'file', class: 'sr', id: 'files', accept: '.pdf,application/pdf', multiple: true, tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { addFiles(e.target.files); e.target.value = ''; } });
  var choose = function (cls, label) { return el('button', { class: cls, type: 'button', onclick: function () { ui.input.click(); } }, icon('files'), label); };
  ui.pick = choose('btn big', L('Choose PDF files', 'Wybierz pliki PDF'));
  ui.emptyIssues = el('ul', null);
  ui.emptyIssuesBox = el('div', { class: 'msg bad', role: 'alert', hidden: true }, el('p', { text: L('Not added:', 'Nie dodano:') }), ui.emptyIssues);
  ui.empty = el('section', { class: 'card start', 'aria-label': L('Start', 'Początek') },
    el('p', { class: 'lead', text: L('Join, split and tidy up PDF files', 'Połącz, podziel i uporządkuj pliki PDF') }),
    ui.pick,
    el('p', { class: 'hint', text: L('You can also drag files here. They stay on your device.', 'Możesz też przeciągnąć tu pliki. Zostają na Twoim urządzeniu.') }),
    ui.emptyIssuesBox);

  var act = function (name, label, run) { return el('button', { class: 'btn quiet act', type: 'button', id: name === 'bin' ? 'remove' : name, title: label, 'aria-label': label, onclick: run }, icon(name), el('span', { class: 't', text: label })); };
  ui.add = choose('btn quiet', L('Add files', 'Dodaj pliki'));
  ui.undo = el('button', { class: 'btn quiet', type: 'button', id: 'undo', onclick: undo }, icon('back'), L('Undo', 'Cofnij'));
  ui.bigBtn = el('button', { class: 'btn quiet', type: 'button', id: 'bigger', 'aria-pressed': String(S.big), onclick: function () { S.big = !S.big; ui.bigBtn.setAttribute('aria-pressed', String(S.big)); ui.list.classList.toggle('big', S.big); } }, icon('bigger'), L('Bigger pages', 'Większe strony'));
  ui.count = el('p', { class: 'count' });
  ui.allBtn = el('button', { class: 'lk', type: 'button', id: 'all', text: L('Select all', 'Zaznacz wszystkie'), onclick: function () { S.pages.forEach(function (p) { p.sel = true; }); paintAll(); } });
  ui.noneBtn = el('button', { class: 'lk', type: 'button', id: 'none', text: L('Select none', 'Odznacz wszystkie'), onclick: function () { S.pages.forEach(function (p) { p.sel = false; }); paintAll(); } });
  ui.rangeErr = el('p', { class: 'msg bad', role: 'alert' });
  var pickRange = function () {
    if (S.busy) return;
    var r = parseRange(ui.rangeIn.value, S.pages.length);
    ui.rangeErr.textContent = r.error || '';
    if (r.error) return;
    S.pages.forEach(function (p, i) { p.sel = r.list.indexOf(i + 1) >= 0; });
    paintAll(); say(L('Selected pages: ' + r.list.length + '.', 'Zaznaczone strony: ' + r.list.length + '.'));
  };
  ui.rangeIn = el('input', { class: 'in', id: 'range', type: 'text', inputmode: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: L('for example 2-5, 8', 'na przykład 2-5, 8'), value: S.range, oninput: function (e) { S.range = e.target.value; }, onkeydown: function (e) { if (e.key === 'Enter') pickRange(); } });
  ui.rangeBtn = el('button', { class: 'btn quiet', type: 'button', id: 'rangego', text: L('Select these', 'Zaznacz te'), onclick: pickRange });
  ui.acts = [
    act('turnl', L('Turn left', 'Obróć w lewo'), function () { turn(picked(), -90); }),
    act('turnr', L('Turn right', 'Obróć w prawo'), function () { turn(picked(), 90); }),
    act('earlier', L('Move earlier', 'Przesuń wcześniej'), function () { shift(picked(), -1); }),
    act('later', L('Move later', 'Przesuń dalej'), function () { shift(picked(), 1); }),
    act('bin', L('Remove', 'Usuń'), function () { removePages(picked()); })
  ];
  ui.list = el('ol', { class: 'pages', 'aria-label': L('Pages of the new file, in order', 'Strony nowego pliku, po kolei') });
  ui.nothing = el('p', { class: 'msg', hidden: true, text: L('No pages left. Add files, or press “Undo”.', 'Nie ma już stron. Dodaj pliki albo naciśnij „Cofnij”.') });
  ui.live = el('p', { class: 'sr', role: 'status' });

  ui.files = el('ul', { class: 'files' });
  ui.issues = el('ul', null);
  ui.issuesBox = el('div', { class: 'msg bad', role: 'alert', hidden: true }, el('p', { text: L('Not added:', 'Nie dodano:') }), ui.issues);

  var mode = function (value, label) { return el('label', null, el('input', { type: 'radio', name: 'mode', value: value, checked: S.mode === value, onchange: function () { S.mode = value; paintList(); paintSave(); } }), el('span', { text: label })); };
  ui.modes = el('fieldset', { class: 'seg' }, el('legend', { text: L('What to save', 'Co zapisać') }),
    mode('one', L('Everything as one file', 'Wszystko jako jeden plik')),
    mode('picked', L('Only the selected pages', 'Tylko zaznaczone strony')),
    mode('marks', L('Split where I mark', 'Podziel w zaznaczonych miejscach')),
    mode('every', L('Split every few pages', 'Podziel co kilka stron')));
  ui.everyIn = el('input', { class: 'in num', id: 'every', type: 'number', min: '1', step: '1', inputmode: 'numeric', value: String(S.every), oninput: function (e) { var v = Math.floor(Number(e.target.value)); if (v >= 1) { S.every = v; paintList(); paintSave(); } } });
  ui.everyRow = el('div', { hidden: true }, el('label', { class: 'lab', for: 'every', text: L('Pages in each file', 'Stron w każdym pliku') }), ui.everyIn);
  ui.nameIn = el('input', { class: 'in', id: 'name', type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '120', value: S.name, oninput: function (e) { S.name = e.target.value; paintSave(); } });
  ui.sum = el('p', { class: 'sum' });
  ui.save = el('button', { class: 'btn big', type: 'button', id: 'save', onclick: save }, icon('save'), '');
  ui.bar = el('progress', { 'aria-label': L('Progress', 'Postęp') });
  ui.busyText = el('p', { class: 'hint' });
  ui.busyBox = el('div', { class: 'busy', hidden: true }, ui.bar, ui.busyText,
    el('button', { class: 'btn quiet', type: 'button', id: 'stop', onclick: function () { if (S.busy) { S.busy.stop = true; paintBusy(); } } }, icon('stop'), L('Stop', 'Przerwij')));
  ui.saidBox = el('p', { class: 'msg said', role: 'status' });
  // a browser may hold back a file that is ready long after the click; a fresh click always works
  ui.again = el('button', { class: 'lk', type: 'button', id: 'again', hidden: true, onclick: function () { if (S.ready) download(S.ready.blob, S.ready.name); } });
  var lost = el('details', { class: 'lost' },
    el('summary', { text: L('What the new file keeps and what it loses', 'Co nowy plik zachowuje, a co traci') }),
    el('p', { text: L('Kept: the pages exactly as they are. Text can still be selected and searched, pictures and fonts are not touched, the quality is the same. Notes, highlights and web links on pages stay. Layers stay switched on or off as they were.', 'Zostaje: strony dokładnie takie, jakie są. Tekst dalej da się zaznaczać i przeszukiwać, obrazy i czcionki są nietknięte, jakość jest ta sama. Notatki, zakreślenia i odnośniki do stron internetowych zostają. Warstwy zostają włączone albo wyłączone tak jak były.') }),
    el('p', { text: L('Lost:', 'Ginie:') }),
    el('ul', null, [
      L('electronic signatures (the new file is a different file, so no signature can cover it),', 'podpisy elektroniczne (nowy plik jest innym plikiem, więc żaden podpis go nie obejmuje),'),
      L('working form fields (what was typed in usually stays visible; if not, the tool says so),', 'działające pola formularza (to, co wpisano, zwykle zostaje widoczne; jeśli nie, narzędzie to powie),'),
      L('bookmarks, that is the table of contents on the side,', 'zakładki, czyli spis treści z boku,'),
      L('links that jump to another page, unless both pages come from one file and go into one new file,', 'odnośniki, które skaczą do innej strony, chyba że obie strony są z jednego pliku i trafiają do jednego nowego pliku,'),
      L('files attached to the whole document (a file pinned to a page stays with that page),', 'pliki załączone do całego dokumentu (plik przypięty do strony zostaje na tej stronie),'),
      L('tags for screen readers and the language of the document,', 'znaczniki dla czytników ekranu i język dokumentu,'),
      L('scripts, and buttons or links that start programs, open files or send forms,', 'skrypty oraz przyciski i odnośniki, które uruchamiają programy, otwierają pliki albo wysyłają formularze,'),
      L('page labels such as i, ii, iii,', 'własne numery stron, takie jak i, ii, iii,'),
      L('title, author, program name and dates of the file. Comments on the pages stay, with the name of whoever wrote them and the date.', 'tytuł, autor, nazwa programu i daty pliku. Komentarze na stronach zostają, razem z imieniem osoby, która je napisała, i datą.')
    ].map(function (t) { return el('li', { text: t }); })),
    el('p', { text: L('The small pictures here are only a preview, drawn with the fonts of your device. A page can look a little different here than in your PDF program. The saved file is not affected.', 'Miniatury tutaj to tylko podgląd, rysowany czcionkami z Twojego urządzenia. Strona może tu wyglądać trochę inaczej niż w Twoim programie do PDF. Na zapisany plik nie ma to wpływu.') }));

  var board = el('section', { class: 'card board', 'aria-label': L('Pages', 'Strony') },
    el('div', { class: 'tools' },
      el('div', { class: 'row' }, ui.add, ui.undo, ui.bigBtn),
      el('div', { class: 'row pickrow' }, ui.count, ui.allBtn, ui.noneBtn),
      el('div', { class: 'row rangerow' }, el('label', { class: 'lab', for: 'range', text: L('Select pages by number', 'Zaznacz strony po numerach') }), ui.rangeIn, ui.rangeBtn),
      ui.rangeErr,
      el('div', { class: 'row actrow', role: 'group', 'aria-label': L('What to do with the selected pages', 'Co zrobić z zaznaczonymi stronami') }, ui.acts)),
    ui.list, ui.nothing,
    el('p', { class: 'hint', text: PHONE || matchMedia('(pointer: coarse)').matches
      ? L('Touch a page to select it. Drag a page by the dots in its corner to move it.', 'Dotknij strony, żeby ją zaznaczyć. Przeciągnij stronę za kropki w rogu, żeby ją przenieść.')
      : L('Click a page to select it. Drag a page to move it; selected pages move together. With the keyboard: arrows walk between pages, Space selects, Alt with an arrow moves, Delete removes.', 'Kliknij stronę, żeby ją zaznaczyć. Przeciągnij stronę, żeby ją przenieść; zaznaczone strony idą razem. Z klawiatury: strzałki chodzą po stronach, spacja zaznacza, Alt ze strzałką przesuwa, Delete usuwa.') }),
    ui.live);
  var side = el('div', { class: 'side' },
    el('section', { class: 'card box', 'aria-label': L('Files', 'Pliki') }, el('h2', { text: L('Files', 'Pliki') }), ui.files, ui.issuesBox),
    el('section', { class: 'card box', 'aria-label': L('Save', 'Zapis') }, el('h2', { text: L('Save', 'Zapis') }), ui.modes, ui.everyRow,
      el('div', null, el('label', { class: 'lab', for: 'name', text: L('Name of the new file', 'Nazwa nowego pliku') }), ui.nameIn),
      ui.sum, ui.save, ui.busyBox, ui.saidBox, ui.again, lost));
  ui.desk = el('div', { class: 'desk', hidden: true }, board, side);
  var zone = el('div', { class: 'zone' }, ui.input, ui.empty, ui.desk);
  // dragging files onto the tool
  var depth = 0;
  zone.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; zone.classList.add('over'); });
  zone.addEventListener('dragover', function (e) { e.preventDefault(); });
  zone.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; zone.classList.remove('over'); } });
  zone.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; zone.classList.remove('over'); addFiles(e.dataTransfer && e.dataTransfer.files); });
  body.appendChild(zone);
  paintAll();
}

/* A file dropped beside the tool must not make the browser leave it and open the file instead */
window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy PDF'; },
  /** The sign of this tool: two sheets, one of them cut along a dotted line. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('rect', { x: 3.5, y: 3.5, width: 15, height: 20, rx: 2, fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('rect', { x: 13.5, y: 8.5, width: 15, height: 20, rx: 2, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('path', { d: 'M17 18.5h8', fill: 'none', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-dasharray': '2 2' }));
  },
  about: function () {
    return {
      does: [L('Puts the pages of your PDF files in the order you want. You can join several files into one, split a file into parts, turn pages and remove the ones you do not need.', 'Układa strony Twoich plików PDF w kolejności, jakiej chcesz. Możesz połączyć kilka plików w jeden, podzielić plik na części, obrócić strony i usunąć zbędne.'),
        L('Pages are copied as they are. They are not turned into pictures: text can still be selected and searched, and the quality does not change.', 'Strony są kopiowane takie, jakie są. Nie są zamieniane w obrazki: tekst dalej da się zaznaczać i przeszukiwać, a jakość się nie zmienia.')],
      data: [
        L('The files are read and put together by your own browser, on your device. They are not sent anywhere. Close the tab and nothing is left.', 'Pliki czyta i składa Twoja przeglądarka, na Twoim urządzeniu. Nie są nigdzie wysyłane. Gdy zamkniesz kartę, nic po nich nie zostaje.'),
        L('The original files are only read. The result is a new file with a new name.', 'Oryginalne pliki są tylko czytane. Wynik to nowy plik z nową nazwą.'),
        L('The new file carries no title, author, program name or dates. What is hidden inside the pages themselves (for example data inside a photo, or the author and date of a comment) stays as it was.', 'Nowy plik nie ma tytułu, autora, nazwy programu ani dat. To, co jest ukryte w samych stronach (na przykład dane w zdjęciu albo autor i data komentarza), zostaje bez zmian.')
      ],
      cannot: [
        L('It does not open files protected with a password, and it does not take protection off a file.', 'Nie otwiera plików zabezpieczonych hasłem i nie zdejmuje zabezpieczeń z pliku.'),
        L('The new file loses: electronic signatures, working form fields, bookmarks, attached files, tags for screen readers, scripts, page labels, and links to pages that are not in the same new file. The list is also next to the Save button.', 'Nowy plik traci: podpisy elektroniczne, działające pola formularza, zakładki, załączone pliki, znaczniki dla czytników ekranu, skrypty, własne numery stron i odnośniki do stron, których nie ma w tym samym nowym pliku. Ta lista jest też przy przycisku zapisu.'),
        L('It does not change what is on a page: it does not edit text, shrink pictures or read text from scans.', 'Nie zmienia treści stron: nie poprawia tekstu, nie zmniejsza obrazów i nie odczytuje tekstu ze skanów.'),
        L('The small pictures of pages are only a preview. They are drawn with the fonts of your device, so a page can look a little different here. Some pictures inside a PDF may not show in the preview.', 'Miniatury stron to tylko podgląd. Są rysowane czcionkami z Twojego urządzenia, więc strona może tu wyglądać trochę inaczej. Niektóre obrazy z PDF mogą się w podglądzie nie pokazać.'),
        L('Limits: ' + mb(MOST.file) + ' for one file, ' + mb(MOST.all) + ' for all files together, ' + MOST.pages + ' pages. A phone gets lower limits than a computer.', 'Limity: ' + mb(MOST.file) + ' na jeden plik, ' + mb(MOST.all) + ' na wszystkie pliki razem, ' + MOST.pages + ' stron. Telefon ma niższe limity niż komputer.'),
        L('A damaged file, or one built in an unusual way, may be refused. The tool says so instead of making a broken file.', 'Plik uszkodzony albo zbudowany nietypowo może zostać odrzucony. Narzędzie mówi o tym, zamiast robić zepsuty plik.'),
        L('If you save this page with the “single file” (MHTML) format, the copy keeps the names of your files and the small pictures of pages. Use “Save this tool” instead.', 'Gdy zapiszesz tę stronę w formacie „jeden plik” (MHTML), w kopii zostaną nazwy Twoich plików i miniatury stron. Użyj zamiast tego „Zapisz to narzędzie”.')
      ],
      rights: [
        L('Parts from other projects, inside this file with their licences: PDF.js by Mozilla and contributors (Apache License 2.0), with the OpenJPEG and JBIG2 picture decoders; pdf-lib (MIT License), which carries smaller libraries of its own. Source code: https://github.com/mozilla/pdf.js and https://github.com/Hopding/pdf-lib', 'Części z innych projektów, w tym pliku razem z licencjami: PDF.js, Mozilla i współtwórcy (Apache License 2.0), z dekoderami obrazów OpenJPEG i JBIG2; pdf-lib (MIT License), która niesie w sobie mniejsze biblioteki. Kod źródłowy: https://github.com/mozilla/pdf.js i https://github.com/Hopding/pdf-lib'),
        L('PDF is a file format described in the standard ISO 32000. Names of formats and programs belong to their owners and are used here only to say what the tool works with. This tool is not connected with them.', 'PDF to format plików opisany w normie ISO 32000. Nazwy formatów i programów należą do ich właścicieli i są tu użyte tylko po to, żeby powiedzieć, z czym narzędzie pracuje. To narzędzie nie jest z nimi związane.')
      ]
    };
  },
  draw: draw
});
