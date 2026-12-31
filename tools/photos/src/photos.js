/* ---------------------------------------------------------------------------
   Handy Shrink.
   Makes smaller copies of pictures: fewer pixels, another format, no hidden data.
   The browser itself opens and saves the pictures (its own JPEG, PNG and WebP code). This file only
   reads the first and last bytes of a file to recognise it, scales the picture and packs the copies
   into a ZIP archive without compression (ZIP file format: PKWARE APPNOTE.TXT; CRC-32 as in ISO 3309).
   The originals are only read. They are never changed.
   --------------------------------------------------------------------------- */

var MAX_FILES = 500;
var SIDES = ['keep', '3840', '2560', '1920', '1280', '800'];
var KINDS = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', gif: 'GIF', bmp: 'BMP', avif: 'AVIF', heic: 'HEIC', tiff: 'TIFF' };
var MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
var EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };

/* Everything the tool knows. It lives only in memory. */
var S = {
  items: [],            // { id, file, kind, state: 'new' | 'working' | 'done' | 'bad', w, h, out, ow, oh, type, name, crc, url, error, warn }
  side: '1920',         // longest side of the copy, or 'keep'
  format: 'same',       // 'same', 'jpeg', 'webp' or 'png'
  quality: 80,
  webp: true,           // can this browser save WebP? checked at the start
  over: 0,              // files left out because the list was full
  zipping: false,
  zipError: ''
};
var ui = {};
var nextId = 1, running = false, again = false, timer = 0;

/* ---- recognising files ---- */

function ascii(b, from, n) { var s = ''; for (var i = from; i < from + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
/** What a file is, read from its first bytes. The name of a file can lie, the bytes rarely do. */
function sniff(b) {
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (ascii(b, 4, 4) === 'ftyp') { var brand = ascii(b, 8, 4); if (/^(mif1|msf1)$/.test(brand) && /avif|avis/.test(ascii(b, 16, 16))) brand = 'avif'; return brand === 'avif' || brand === 'avis' ? 'avif' : /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand) ? 'heic' : ''; }
  if (ascii(b, 0, 4) === 'II*\u0000' || ascii(b, 0, 4) === 'MM\u0000*') return 'tiff';
  if (ascii(b, 0, 2) === 'BM') return 'bmp';
  if (ascii(b, 0, 4) === '%PDF') return 'pdf';
  var text = ascii(b, 0, b.length).replace(/^\u00EF\u00BB\u00BF/, '');      // a text file may start with a mark of its alphabet
  if (/^\s*</.test(text) && /<svg[\s>]|<!doctype\s+svg/i.test(text)) return 'svg';
  return '';
}
function head(file, n) { return file.slice(0, n).arrayBuffer().then(function (a) { return new Uint8Array(a); }); }
function tail(file, n) { return file.slice(Math.max(0, file.size - n)).arrayBuffer().then(function (a) { return new Uint8Array(a); }); }
/** Width and height as the file itself states them, for the kinds where a tiny file can claim a giant picture. */
function claims(kind, b) {
  if (kind === 'png') return [((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0];
  if (kind === 'gif') return [b[6] | (b[7] << 8), b[8] | (b[9] << 8)];
  return [0, 0];
}
/** Phones hang a short film or a map of depth behind the photo. Then the end of the file is not the end of the picture. */
function hasTail(b) { return /MotionPhoto|MicroVideo|GContainer|GCamera|MPF\u0000/.test(ascii(b, 0, b.length)); }
/** Is the end of the file there? A download that broke off gives a picture without its bottom part. */
function whole(kind, end) {
  if (kind === 'jpeg') { for (var i = end.length - 2; i >= 0; i--) if (end[i] === 0xFF && end[i + 1] === 0xD9) return true; return false; }
  if (kind === 'png') return ascii(end, 0, end.length).indexOf('IEND') >= 0;
  return true;
}

/* ---- opening, scaling, saving one picture ---- */

var MOST_PIXELS = 150e6, STEP_PIXELS = 16e6;      // more than this is not opened at all; a helper sheet bigger than this comes out empty on an iPhone
/** Gives the memory of a used sheet back at once. Phones have little of it. */
function free(c) { if (c && c.getContext) { c.width = 0; c.height = 0; } }
function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
/** Opens a picture the way the browser shows it: turned as the camera noted.
    `patient` asks for the slower way, which also shows the part of a picture that is there when the end of the file is missing. */
function decode(file, patient) {
  var viaImg = function () {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { ok({ src: img, w: img.naturalWidth, h: img.naturalHeight, close: function () { URL.revokeObjectURL(url); } }); };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('decode')); };
      img.src = url;
    });
  };
  if (patient || !window.createImageBitmap) return viaImg();
  var wrap = function (bmp) { return { src: bmp, w: bmp.width, h: bmp.height, close: function () { if (bmp.close) bmp.close(); } }; };
  return createImageBitmap(file, { imageOrientation: 'from-image' }).then(wrap, viaImg);      // an older browser that does not know the option would show the photo lying on its side
}
function toBlob(canvas, type, quality) {
  return new Promise(function (ok) { canvas.toBlob(ok, type, quality); });
}
/** Is anything drawn? A browser that runs out of room for a huge picture hands back an empty sheet without a word. */
function blank(source) {
  var c = canvasOf(8, 8), x = c.getContext('2d');
  try { x.drawImage(source, 0, 0, 8, 8); var d = x.getImageData(0, 0, 8, 8).data; for (var i = 3; i < d.length; i += 4) if (d[i]) return false; return true; } catch (e) { return true; } finally { free(c); }
}
/** The size of the copy. Never bigger than the original. */
function fit(w, h) {
  var k = S.side === 'keep' ? 1 : Math.min(1, Number(S.side) / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
/** In which format the copy is saved. "Same as the original" keeps JPEG, PNG and WebP; everything else becomes JPEG, a GIF becomes PNG. */
function target(kind) {
  if (S.format !== 'same') return S.format;
  if (kind === 'png' || kind === 'gif') return 'png';
  if (kind === 'webp' && S.webp) return 'webp';
  return 'jpeg';
}
var CRC = null;
/** CRC-32 of the bytes, as the ZIP format wants it. */
function crc32(bytes) {
  if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  var r = 0xFFFFFFFF;
  for (var i = 0; i < bytes.length; i++) r = CRC[(r ^ bytes[i]) & 0xFF] ^ (r >>> 8);
  return (r ^ 0xFFFFFFFF) >>> 0;
}
function fail(code) { var e = new Error(code); e.code = code; return e; }

/** Makes the copy of one picture. Throws an error with a short code when it cannot. */
function work(item) {
  var file = item.file, pic = null, sheet = null, first = null;
  if (!file.size) return Promise.reject(fail('empty'));
  return head(file, 65536).then(function (b) {
    first = b;
    item.kind = sniff(b.subarray(0, 2048));
    if (!item.kind && (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name))) item.kind = 'svg';
    if (item.kind === 'pdf' || item.kind === 'svg') throw fail(item.kind);
    var c = claims(item.kind, b); if (c[0] * c[1] > MOST_PIXELS) throw fail('huge');
    return tail(file, 64);
  }).then(function (end) {
    item.warn = whole(item.kind, end) || (item.kind === 'jpeg' && hasTail(first)) ? '' : 'cut';
    return decode(file).catch(function () { throw fail(KINDS[item.kind] ? 'cannot-' + item.kind : 'unknown'); });
  }).then(function (p) {
    // a file without its end can come out as an empty sheet: try the patient way, which keeps the part that is there
    if (item.warn !== 'cut' || !blank(p.src)) return p;
    p.close();
    return decode(file, true).catch(function () { throw fail('cannot-' + item.kind); });
  }).then(function (p) {
    pic = p;
    if (!pic.w || !pic.h) throw fail('unknown');
    if (pic.w * pic.h > MOST_PIXELS) throw fail('huge');
    if (item.kind === 'jpeg' && blank(pic.src)) throw fail('cannot-jpeg');      // a JPEG has no see-through areas, so an empty sheet means nothing could be read
    item.w = pic.w; item.h = pic.h;
    var to = fit(pic.w, pic.h), type = target(item.kind);
    // going down by halves first gives a cleaner picture than one big jump
    var cur = pic.src, cw = pic.w, ch = pic.h;
    while (cw / 2 >= to.w * 1.25 && ch / 2 >= to.h * 1.25) {
      var hw = Math.round(cw / 2), hh = Math.round(ch / 2);
      if (hw * hh > STEP_PIXELS) { cw = hw; ch = hh; continue; }
      var half = canvasOf(hw, hh), hx = half.getContext('2d');
      if (!hx) throw fail('big');
      hx.imageSmoothingEnabled = true; hx.imageSmoothingQuality = 'high'; hx.drawImage(cur, 0, 0, hw, hh);
      if (cur !== pic.src) free(cur);
      cur = half; cw = hw; ch = hh;
    }
    var c = sheet = canvasOf(to.w, to.h), x = c.getContext('2d');
    if (!x) throw fail('big');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, to.w, to.h);
    if (cur !== pic.src) free(cur);
    if (blank(c) && !blank(pic.src)) throw fail('big');
    // JPEG has no see-through areas: white goes under the picture, and only after the check above, which a white sheet would fool
    if (type === 'jpeg') { x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, to.w, to.h); }
    item.ow = to.w; item.oh = to.h; item.type = type;
    return toBlob(c, MIME[type], type === 'png' ? undefined : S.quality / 100);
  }).then(function (blob) {
    if (!blob || blob.type !== MIME[item.type] || !blob.size) throw fail('big');
    item.out = blob;
    return small(sheet);
  }).then(function (little) {
    item.little = little; free(sheet);
    var blob = item.out;
    // read the copy back: it has to open and have the size we meant
    return decode(blob).then(function (back) { var ok = back.w === item.ow && back.h === item.oh; back.close(); if (!ok) throw fail('check'); }, function () { throw fail('check'); });
  }).then(function () {
    return item.out.arrayBuffer();
  }).then(function (buf) {
    item.crc = crc32(new Uint8Array(buf));
  }).then(function () { if (pic) pic.close(); }, function (e) { if (pic) pic.close(); free(sheet); item.out = null; throw e; });
}

/** A tiny picture for the list. Showing the full copies there would fill the memory of a phone. */
function small(from) {
  var k = Math.min(1, 112 / Math.max(from.width, from.height)), c = canvasOf(Math.max(1, Math.round(from.width * k)), Math.max(1, Math.round(from.height * k)));
  c.getContext('2d').drawImage(from, 0, 0, c.width, c.height);
  return toBlob(c, 'image/png').then(function (b) { free(c); return b; });
}

/** Why a picture could not be done, in plain words. */
function reason(code) {
  if (code === 'empty') return L('The file is empty.', 'Plik jest pusty.');
  if (code === 'pdf') return L('This is a PDF, not a picture. This tool does not open PDF files.', 'To jest PDF, a nie obraz. To narzędzie nie otwiera plików PDF.');
  if (code === 'svg') return L('This is an SVG drawing, not a photo. This tool does not convert it.', 'To jest rysunek SVG, a nie zdjęcie. To narzędzie go nie zamienia.');
  if (code === 'big') return L('Too large for this browser to draw. Choose a smaller longest side.', 'Za duży obraz, żeby ta przeglądarka go narysowała. Wybierz mniejszy dłuższy bok.');
  if (code === 'huge') return L('Too large: this picture has more than ' + MOST_PIXELS / 1e6 + ' million pixels.', 'Za duży obraz: ma ponad ' + MOST_PIXELS / 1e6 + ' milionów pikseli.');
  if (code === 'check') return L('The copy did not pass the check after saving, so it was thrown away.', 'Kopia nie przeszła sprawdzenia po zapisie, więc została wyrzucona.');
  if (code === 'cannot-heic') return L('This browser cannot open HEIC pictures. Safari can. An iPhone can also be set to take JPEG photos.', 'Ta przeglądarka nie otwiera obrazów HEIC. Safari potrafi. iPhone’a można też ustawić, żeby robił zdjęcia JPEG.');
  if (code === 'cannot-avif' || code === 'cannot-tiff' || code === 'cannot-bmp') return L('This browser cannot open ' + KINDS[code.slice(7)] + ' pictures.', 'Ta przeglądarka nie otwiera obrazów ' + KINDS[code.slice(7)] + '.');
  if (code.indexOf('cannot-') === 0) return L('The file is damaged. The browser cannot open it.', 'Plik jest uszkodzony. Przeglądarka nie może go otworzyć.');
  return L('This is not a picture this browser can open.', 'To nie jest obraz, który ta przeglądarka potrafi otworzyć.');
}

/* ---- the queue: one picture at a time, so memory is not flooded ---- */

function run() {
  if (running) { again = true; return; }
  running = true;
  var step = function () {
    again = false;
    var item = null;
    for (var i = 0; i < S.items.length; i++) if (S.items[i].state === 'new') { item = S.items[i]; break; }
    if (!item) { running = false; paintAll(); return; }
    item.state = 'working'; paintRow(item); paintSum();
    var done = function () {
      // the settings changed or the picture was taken off the list while it was being made: do not show a stale copy
      if (item.state === 'working') { item.state = item.error ? 'bad' : 'done'; nameIt(item); thumb(item); }
      paintRow(item); paintSum();
      setTimeout(step, 0);
    };
    item.error = '';
    work(item).then(done, function (e) { item.error = e && e.code ? e.code : 'unknown'; done(); });
  };
  step();
}
/** Starts everything again after a change of the settings. Waits a moment, so dragging the slider does not start twenty runs. */
function redo() {
  clearTimeout(timer);
  timer = setTimeout(function () {
    S.items.forEach(function (it) { drop(it); it.state = 'new'; paintRow(it); });
    paintSum(); run();
  }, 350);
}
function drop(item) { if (item.url) URL.revokeObjectURL(item.url); item.url = ''; item.out = null; item.little = null; item.error = ''; }
function thumb(item) { if (item.little) item.url = URL.createObjectURL(item.little); }
/** The name of the copy: the old name with "-small" (fewer pixels) or "-copy", and the new ending. Never the same as the original. */
function nameIt(item) {
  if (!item.out) return;
  var base = item.file.name.replace(/\.[^.]*$/, '').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'photo';
  var want = base + (item.ow < item.w ? '-small' : '-copy') + '.' + EXT[item.type], name = want, n = 2;
  var taken = function (x) { return S.items.some(function (o) { return o !== item && o.state === 'done' && o.name.toLowerCase() === x.toLowerCase(); }); };
  while (taken(name)) name = want.replace(/(\.[^.]+)$/, '-' + (n++) + '$1');
  item.name = name;
}
function addFiles(list) {
  var files = Array.prototype.slice.call(list || []);
  if (!files.length) return;
  var room = MAX_FILES - S.items.length;
  S.over = Math.max(0, files.length - room);
  files.slice(0, Math.max(0, room)).forEach(function (f) { S.items.push({ id: nextId++, file: f, kind: '', state: 'new', name: '' }); });
  S.zipError = '';
  paintAll(); run();
}

/* ---- all copies in one ZIP archive ---- */

function le(n, bytes) { var a = []; for (var i = 0; i < bytes; i++) a.push((n >>> (8 * i)) & 0xFF); return a; }
/** Packs the copies into one archive. Pictures are already compressed, so they are stored as they are. */
function zipAll() {
  var done = S.items.filter(function (it) { return it.state === 'done'; });
  var total = done.reduce(function (s, it) { return s + it.out.size + 200; }, 0);
  if (done.length > 65000 || total > 4000000000) { S.zipError = L('Too much for one ZIP archive (4 GB at most). Save the copies one by one, or do them in parts.', 'Za dużo na jedno archiwum ZIP (najwyżej 4 GB). Zapisz kopie pojedynczo albo rób je partiami.'); paintSum(); return; }
  var now = new Date(), enc = new TextEncoder();
  var time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  var date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  var parts = [], central = [], at = 0;
  done.forEach(function (it) {
    var name = enc.encode(it.name);
    // 0x0800: the name is written in UTF-8; method 0: stored without compression
    var common = [].concat(le(20, 2), le(0x0800, 2), le(0, 2), le(time, 2), le(date, 2), le(it.crc, 4), le(it.out.size, 4), le(it.out.size, 4), le(name.length, 2), le(0, 2));
    var local = new Uint8Array([].concat(le(0x04034b50, 4), common));
    parts.push(local, name, it.out);
    central.push(new Uint8Array([].concat(le(0x02014b50, 4), le(20, 2), common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(at, 4))), name);
    at += local.length + name.length + it.out.size;
  });
  var csize = central.reduce(function (s, p) { return s + p.length; }, 0);
  var end = new Uint8Array([].concat(le(0x06054b50, 4), le(0, 2), le(0, 2), le(done.length, 2), le(done.length, 2), le(csize, 4), le(at, 4), le(0, 2)));
  S.zipError = '';
  download(new Blob(parts.concat(central, [end]), { type: 'application/zip' }), 'photos-smaller.zip');
  toast(L('Saved ' + done.length + ' copies in one ZIP file.', 'Zapisano kopie (' + done.length + ') w jednym pliku ZIP.'));
}

/* ---- the screen ---- */

function px(w, h) { return w + ' × ' + h; }
function paintRow(item) {
  var row = item.row; if (!row) return;
  var info = [], cls = 'row-info';
  var old = (item.w ? px(item.w, item.h) + ' · ' : '') + size(item.file.size);
  if (item.state === 'new') info.push(el('span', { class: 'hint', text: L('Waiting…', 'Czeka…') }));
  else if (item.state === 'working') info.push(el('span', { class: 'hint', text: L('Working…', 'Robię…') }));
  else if (item.state === 'bad') { info.push(el('span', { class: 'bad', text: reason(item.error) })); cls += ' is-bad'; }
  else {
    var change = Math.round((item.out.size / item.file.size - 1) * 100);
    info.push(el('span', { class: 'was', text: old }), el('span', { 'aria-hidden': 'true', text: ' → ' }), el('span', { class: 'sr', text: L(' becomes ', ' zamienia się w ') }),
      el('b', { text: px(item.ow, item.oh) + ' · ' + size(item.out.size) }), ' ',
      el('span', { class: change < 0 ? 'gain' : change > 0 ? 'loss' : 'was', text: change ? (change < 0 ? '−' : '+') + Math.abs(change) + '%' : L('same size', 'ten sam rozmiar') }), ' ', el('span', { class: 'kind', text: KINDS[item.type] }));
    if (item.out.size >= item.file.size) info.push(el('span', { class: 'bad note', text: L('The copy is not smaller than the original. Keep the original, or change the settings.', 'Kopia nie jest mniejsza od oryginału. Zostań przy oryginale albo zmień ustawienia.') }));
    if (item.warn === 'cut') info.push(el('span', { class: 'bad note', text: L('The original seems cut off at the end. The copy may miss the bottom part.', 'Oryginał wygląda na urwany na końcu. Kopii może brakować dolnej części.') }));
    if (item.kind === 'webp' && item.type === 'jpeg' && S.format === 'same') info.push(el('span', { class: 'hint note', text: L('This browser cannot save WebP, so the copy is a JPEG. See-through areas became white.', 'Ta przeglądarka nie potrafi zapisywać WebP, więc kopia jest w JPEG. Przezroczyste miejsca są białe.') }));
    if (item.kind === 'gif') info.push(el('span', { class: 'hint note', text: L('If this GIF was moving, the copy holds only its first frame.', 'Jeśli ten GIF się ruszał, kopia zawiera tylko pierwszą klatkę.') }));
  }
  var pic = item.url ? el('img', { class: 'thumb', src: item.url, alt: '', width: 56, height: 56 }) : el('span', { class: 'thumb', 'aria-hidden': 'true' });
  row.replaceChildren(pic,
    el('div', { class: 'row-text' }, el('strong', { class: 'fname', text: item.file.name }), el('div', { class: cls }, info)),
    el('div', { class: 'row-acts' },
      item.state === 'done' ? el('button', { class: 'btn quiet', type: 'button', 'aria-label': L('Save the copy: ', 'Zapisz kopię: ') + item.name, onclick: function () { download(item.out, item.name); } }, icon('save'), L('Save', 'Zapisz')) : null,
      el('button', { class: 'ib', type: 'button', title: L('Take off the list', 'Zdejmij z listy'), 'aria-label': L('Take off the list: ', 'Zdejmij z listy: ') + item.file.name, onclick: function () { remove(item); } }, icon('close'))));
}
function remove(item) {
  var i = S.items.indexOf(item); if (i < 0) return;
  drop(item); item.state = 'gone'; S.items.splice(i, 1); item.row.remove(); item.row = null;
  S.zipError = ''; S.over = 0;
  paintSum();
  var next = S.items[Math.min(i, S.items.length - 1)];
  if (next && next.row) next.row.querySelector('.ib').focus(); else ui.pick.focus();
}
/** The line under the list: how far the work is, what it gave, and the main button. */
function paintSum() {
  var all = S.items.length, done = S.items.filter(function (it) { return it.state === 'done'; }), bad = S.items.filter(function (it) { return it.state === 'bad'; }).length;
  var left = all - done.length - bad;
  ui.empty.hidden = all > 0; ui.listBox.hidden = !all;
  ui.bar.hidden = !left; ui.bar.max = all || 1; ui.bar.value = all - left;
  var before = done.reduce(function (s, it) { return s + it.file.size; }, 0), after = done.reduce(function (s, it) { return s + it.out.size; }, 0);
  var text = '';
  if (left) text = L('Working: ' + (all - left) + ' of ' + all + ' done.', 'Pracuję: gotowe ' + (all - left) + ' z ' + all + '.');
  else if (done.length) text = L('Done. Copies: ' + done.length + '. Together ' + size(before) + ' became ' + size(after) + '.', 'Gotowe. Kopie: ' + done.length + '. Razem z ' + size(before) + ' zrobiło się ' + size(after) + '.') + (bad ? ' ' + L('Not done: ' + bad + '.', 'Nieudane: ' + bad + '.') : '');
  else if (bad) text = L('None of the files could be done. The reasons are on the list.', 'Żadnego pliku nie udało się zrobić. Powody są na liście.');
  // said aloud only when the work stops, not after every picture
  ui.sumLive.textContent = left ? '' : text;
  ui.sum.textContent = text;
  ui.saveAll.hidden = !done.length;
  ui.saveAll.disabled = !!left;
  ui.saveAll.replaceChildren(icon('save'), done.length === 1 ? L('Save the copy', 'Zapisz kopię') : L('Save all copies as one ZIP file', 'Zapisz wszystkie kopie w jednym pliku ZIP'));
  ui.clear.hidden = !all;
  ui.over.textContent = S.over ? L('The list takes ' + MAX_FILES + ' files at most. Left out: ' + S.over + '.', 'Lista mieści najwyżej ' + MAX_FILES + ' plików. Pominięte: ' + S.over + '.') : '';
  ui.zipError.textContent = S.zipError;
  ui.quality.disabled = S.format === 'png';
  ui.qHint.textContent = S.format === 'png' ? L('PNG keeps every pixel as it is, so there is no quality to set. PNG copies of photos are big.', 'PNG zachowuje każdy piksel bez zmian, więc nie ma tu jakości do ustawienia. Kopie zdjęć w PNG są duże.')
    : L('Lower: smaller file, more visible damage. Higher: bigger file, cleaner picture.', 'Niżej: mniejszy plik, bardziej widoczne zniekształcenia. Wyżej: większy plik, czystszy obraz.');
}
function paintAll() {
  S.items.forEach(function (it) {
    if (!it.row) { it.row = el('li', { class: 'photo' }); ui.list.appendChild(it.row); }
    paintRow(it);
  });
  paintSum();
}

function draw(body) {
  S.items.forEach(function (it) { it.row = null; });
  S.zipError = '';
  var choice = function (name, value, label, on, off) {
    return el('label', null, el('input', { type: 'radio', name: name, value: value, checked: on, disabled: off, onchange: function () { S[name] = value; paintSum(); if (S.items.length) redo(); } }), el('span', { text: label }));
  };
  ui.input = el('input', { type: 'file', class: 'sr', id: 'files', accept: 'image/*', multiple: true, tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { addFiles(e.target.files); e.target.value = ''; } });
  var pick = function (cls, label) { return el('button', { class: cls, type: 'button', onclick: function () { ui.input.click(); } }, icon('files'), label); };
  ui.pick = pick('btn big', L('Choose photos', 'Wybierz zdjęcia'));
  ui.more = pick('btn quiet', L('Add more photos', 'Dodaj kolejne zdjęcia'));
  ui.empty = el('div', { class: 'dropzone' },
    el('p', { class: 'lead', text: L('Make smaller copies of your photos', 'Zrób mniejsze kopie swoich zdjęć') }),
    ui.pick,
    el('p', { class: 'hint', text: L('You can also drag photos here or paste one from the clipboard. The photos stay on your device.', 'Możesz też przeciągnąć tu zdjęcia albo wkleić jedno ze schowka. Zdjęcia zostają na Twoim urządzeniu.') }));
  ui.list = el('ul', { class: 'photos' });
  ui.bar = el('progress', { hidden: true, 'aria-label': L('Progress', 'Postęp') });
  ui.sum = el('p', { class: 'sum' });
  ui.sumLive = el('p', { class: 'sr', role: 'status' });
  ui.saveAll = el('button', { class: 'btn big', type: 'button', hidden: true, onclick: function () {
    var done = S.items.filter(function (it) { return it.state === 'done'; });
    if (done.length === 1) download(done[0].out, done[0].name); else zipAll();
  } });
  ui.clear = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: function () {
    S.items.forEach(function (it) { drop(it); it.state = 'gone'; }); S.items = []; S.over = 0; S.zipError = ''; ui.list.replaceChildren(); paintSum(); ui.pick.focus();
  } }, icon('bin'), L('Clear the list', 'Wyczyść listę'));
  ui.over = el('p', { class: 'msg bad', role: 'status' });
  ui.zipError = el('p', { class: 'msg bad', role: 'alert' });
  ui.listBox = el('div', { class: 'listbox', hidden: true }, ui.list, ui.bar, ui.sum, ui.sumLive, ui.over, ui.zipError, el('div', { class: 'row' }, ui.saveAll, ui.more, ui.clear));

  ui.qOut = el('output', { for: 'quality', text: String(S.quality) });
  ui.quality = el('input', { type: 'range', id: 'quality', min: '40', max: '95', step: '5', value: String(S.quality), oninput: function (e) { S.quality = Number(e.target.value); ui.qOut.textContent = String(S.quality); if (S.items.length) redo(); } });
  ui.qHint = el('p', { class: 'hint' });
  var sideLabel = function (v) { return v === 'keep' ? L('No change', 'Bez zmiany') : v + ' px'; };
  var fmtLabel = { same: L('Same as the original', 'Taki jak w oryginale'), jpeg: 'JPEG', webp: 'WebP', png: 'PNG' };

  var zone = el('section', { class: 'card work', 'aria-label': L('Photos', 'Zdjęcia') }, ui.input, ui.empty, ui.listBox);
  // dragging files onto the sheet
  var depth = 0;
  zone.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; zone.classList.add('over'); });
  zone.addEventListener('dragover', function (e) { e.preventDefault(); });
  zone.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; zone.classList.remove('over'); } });
  zone.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; zone.classList.remove('over'); addFiles(e.dataTransfer && e.dataTransfer.files); });

  body.appendChild(el('div', { class: 'cols' }, zone,
    el('section', { class: 'card opts', 'aria-label': L('Settings', 'Ustawienia') },
      el('fieldset', { class: 'seg' }, el('legend', { text: L('Longest side of the copy', 'Dłuższy bok kopii') }), SIDES.map(function (v) { return choice('side', v, sideLabel(v), S.side === v); })),
      el('p', { class: 'hint', text: L('A photo that is already smaller is not enlarged.', 'Zdjęcie, które już jest mniejsze, nie jest powiększane.') }),
      el('fieldset', { class: 'seg' }, el('legend', { text: L('Format of the copy', 'Format kopii') }), ['same', 'jpeg', 'webp', 'png'].map(function (v) { return choice('format', v, fmtLabel[v], S.format === v, v === 'webp' && !S.webp); })),
      ui.noWebp = el('p', { class: 'hint', hidden: S.webp, text: L('This browser cannot save WebP.', 'Ta przeglądarka nie potrafi zapisywać WebP.') }),
      el('div', null, el('label', { class: 'lab', for: 'quality' }, L('Quality of JPEG and WebP: ', 'Jakość JPEG i WebP: '), ui.qOut), ui.quality, ui.qHint),
      el('p', { class: 'hint', text: L('Each copy is the picture drawn anew. What else was in the file is not copied: place, date, camera, the camera’s colour profile. The original is only read and stays as it was.', 'Każda kopia to obraz narysowany od nowa. Tego, co jeszcze było w pliku, nie kopiuję: miejsca, daty, aparatu, profilu kolorów z aparatu. Oryginał jest tylko czytany i zostaje bez zmian.') }))));
  paintAll();
}

/* A picture pasted from the clipboard (a screenshot, for example) */
document.addEventListener('paste', function (e) {
  var files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) { e.preventDefault(); addFiles(files); }
});
/* A file dropped beside the sheet must not make the browser leave the tool and open the file instead */
window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

/* Can this browser save WebP? Asked once, on a sheet of one pixel. */
toBlob(canvasOf(1, 1), 'image/webp', 0.8).then(function (b) {
  var can = !!b && b.type === 'image/webp';
  if (can === S.webp) return;
  S.webp = can;
  if (!ui.noWebp) return;
  var box = root.querySelector('input[value=webp]'); box.disabled = !can; ui.noWebp.hidden = can;
  if (S.items.length) redo();
});

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Shrink'; },
  /** The sign of this tool: a big photo and its small copy. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('rect', { x: 2.5, y: 4.5, width: 22, height: 17, rx: 2.5, fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('rect', { x: 13.5, y: 14.5, width: 16, height: 13, rx: 2.5, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('path', { d: 'M16.5 24.5l4-4.5 3 3 2-2 2 2.5', fill: 'none', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  },
  about: function () {
    return {
      does: [L('Makes copies of your pictures that take up less space: with fewer pixels, in another format, and without the hidden data a camera or phone writes into a file.', 'Robi kopie Twoich obrazów, które zajmują mniej miejsca: z mniejszą liczbą pikseli, w innym formacie i bez ukrytych danych, które aparat albo telefon wpisuje do pliku.')],
      data: [
        L('The pictures are opened and saved by your own browser, on your device. They are not sent anywhere. Close the tab and nothing is left.', 'Obrazy otwiera i zapisuje Twoja przeglądarka, na Twoim urządzeniu. Nie są nigdzie wysyłane. Gdy zamkniesz kartę, nic po nich nie zostaje.'),
        L('The original files are only read. The copies get new names, so they do not replace the originals.', 'Oryginalne pliki są tylko czytane. Kopie dostają nowe nazwy, więc nie zastępują oryginałów.')
      ],
      cannot: [
        L('A copy is the picture drawn again and saved anew. With JPEG and WebP this loses a little quality every time, so make copies from the original, not from a copy.', 'Kopia to obraz narysowany jeszcze raz i zapisany od nowa. Przy JPEG i WebP za każdym razem traci się trochę jakości, więc rób kopie z oryginału, a nie z kopii.'),
        L('Nothing but the picture goes into the copy: no place, date, camera model or the camera’s own colour profile. Colours are saved as standard sRGB, so very vivid colours from newer phones can come out a little flatter. The browser may write its own standard sRGB profile into the copy; it says nothing about you or your device.', 'Do kopii trafia tylko obraz: bez miejsca, daty, modelu aparatu i jego profilu kolorów. Kolory są zapisywane w zwykłym sRGB, więc bardzo żywe barwy z nowszych telefonów mogą wyjść trochę bledsze. Przeglądarka może dopisać do kopii swój standardowy profil sRGB; nie mówi on nic o Tobie ani o Twoim urządzeniu.'),
        L('It opens only what your browser can open. Most browsers cannot open HEIC photos from an iPhone; Safari can. Safari, in turn, cannot save WebP. The tool tells you when a file cannot be opened.', 'Otwiera tylko to, co potrafi otworzyć Twoja przeglądarka. Większość przeglądarek nie otwiera zdjęć HEIC z iPhone’a; Safari potrafi, ale za to nie zapisuje WebP. Narzędzie mówi, gdy pliku nie da się otworzyć.'),
        L('A moving GIF or WebP becomes a still picture: only the first frame is kept.', 'Ruchomy GIF albo WebP staje się nieruchomym obrazem: zostaje tylko pierwsza klatka.'),
        L('See-through areas become white in a JPEG copy.', 'Przezroczyste miejsca stają się białe w kopii JPEG.'),
        L('Very large pictures may not fit in the browser’s memory, above all on a phone. The list takes ' + MAX_FILES + ' files, and one ZIP archive holds 4 GB at most.', 'Bardzo duże obrazy mogą nie zmieścić się w pamięci przeglądarki, zwłaszcza na telefonie. Lista mieści ' + MAX_FILES + ' plików, a jedno archiwum ZIP najwyżej 4 GB.'),
        L('It does not crop, turn or retouch pictures, and it does not open PDF or SVG files.', 'Nie kadruje, nie obraca i nie retuszuje obrazów. Nie otwiera plików PDF ani SVG.')
      ],
      rights: [L('JPEG, PNG, WebP, GIF, HEIC and ZIP are names of file formats, Safari and iPhone are names of Apple products. They are used here only to say what the tool works with. This tool is not connected with their makers.', 'JPEG, PNG, WebP, GIF, HEIC i ZIP to nazwy formatów plików, a Safari i iPhone to nazwy produktów Apple. Służą tu tylko do tego, żeby powiedzieć, z czym narzędzie działa. Narzędzie nie jest związane z ich twórcami.')]
    };
  },
  draw: draw
});
