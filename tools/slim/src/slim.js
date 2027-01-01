/* ---------------------------------------------------------------------------
   Handy Slim.
   Makes PDF files smaller without turning their pages into pictures: text, links, bookmarks and
   form fields stay as they are. The pictures inside the file are scaled down and saved again,
   and the structure of the file is tidied up.

   Two libraries from other projects do the reading and the drawing. Both are in this file with their licences:
     - pdf-lib (MIT License) reads the objects of a PDF and writes the new file,
     - PDF.js (Apache License 2.0, Mozilla) draws the pages for "before and after".
   Everything else is written for this project, after the public description of the PDF format
   (ISO 32000-1) and of JPEG (ITU-T T.81). The browser's own picture code decodes and encodes JPEG.
   The originals are only read. They are never changed.
   --------------------------------------------------------------------------- */

var PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) && Math.min(screen.width, screen.height) < 820;
var MOST = PHONE ? { file: 150e6, pages: 2000, files: 30, pixels: 40e6, sheet: 8e6 } : { file: 300e6, pages: 5000, files: 100, pixels: 120e6, sheet: 20e6 };
/* dots per inch that pictures are scaled down to, and the JPEG quality they are saved with */
var LEVELS = { tidy: null, light: { dpi: 220, q: 0.82 }, medium: { dpi: 150, q: 0.68 }, strong: { dpi: 96, q: 0.5 } };
var ORDER = ['tidy', 'light', 'medium', 'strong'];

/* Everything the tool knows. It lives only in memory. */
var S = {
  items: [],            // { id, file, state: 'new' | 'working' | 'done' | 'same' | 'bad' | 'stopped', out, name, error, facts }
  level: 'medium',
  flat: false,          // turn every page into one picture (the last resort)
  over: 0,
  sel: null,            // the file shown in "before and after"
  page: 1, close: false,
  zipError: ''
};
var ui = {};
var nextId = 1, running = false, gen = 0, job = null;

function fail(code) { var e = new Error(code); e.code = code; return e; }
function free(c) { if (c && c.getContext) { c.width = 0; c.height = 0; } }
function hasMark(b) { for (var i = 0; i + 4 < b.length; i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2D) return true; return false; }

ICONS.stop = 'M6 6h8v8H6z';
ICONS.eye = 'M2.5 10s2.8-5 7.5-5s7.5 5 7.5 5s-2.8 5-7.5 5s-7.5-5-7.5-5zM10 12.3a2.3 2.3 0 1 0 0-4.6a2.3 2.3 0 0 0 0 4.6z';
ICONS.earlier = 'M16 10H4M9 5l-5 5 5 5';
ICONS.later = 'M4 10h12M11 5l5 5-5 5';
ICONS.again = 'M15.5 4.5v4h-4M15.1 8.2A5.5 5.5 0 1 0 13.9 13.9';

/* ---- "Save this tool": this file has more blocks than the small tools, so it puts itself together here ---- */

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
function engineCode(strict) {
  // The worker is unchanged in the file. At startup it becomes a plain script.
  // For export, image warnings and stream errors are also reported: even a recovered error can mean missing content.
  var code = raw('pdfworker'), exportLine = /^export \{[^}]*\};$/m;
  if (!exportLine.test(code)) throw fail('engine');
  if (strict) {
    var warning = 'function warn(msg) {';
    if (code.indexOf(warning) < 0) throw fail('engine');
    var report = 'globalThis.postMessage({ targetName: "handy-slim-warning" });';
    if (code.indexOf('sink.error(reason);') < 0) throw fail('engine');
    code = code.replace(warning, warning + ' if (/image|mask|jpeg|jpx|jbig2|ccitt/i.test(msg)) ' + report)
      .replace(/sink\.error\(reason\);/g, report + ' sink.error(reason);');
  }
  code = "(function () {\n'use strict';\n" + code.replace(exportLine, '').replace(/import\.meta\.url/g, 'self.location.href') + '\n})();\n';
  return code;
}
function makeEngine(strict) {
  var url = URL.createObjectURL(new Blob([engineCode(strict)], { type: 'text/javascript' }));
  var thread = new Worker(url), holder = { thread: thread, warnings: 0 };
  URL.revokeObjectURL(url);
  thread.addEventListener('message', function (e) { if (e.data && e.data.targetName === 'handy-slim-warning') holder.warnings++; });
  holder.down = new Promise(function (ok, no) { thread.addEventListener('error', function () { no(fail('engine')); }); });
  holder.down.catch(function () {});
  holder.worker = new pdfjsLib.PDFWorker({ port: thread, verbosity: 0 });
  return holder;
}
function startEngine() {
  if (!engine) {
    var holder = makeEngine(false); engine = holder.worker; engineDown = holder.down;
    holder.thread.addEventListener('error', function () { if (engine === holder.worker) engine = null; });
  }
  return engine;
}
/** Export has its own worker, so warnings from a preview cannot affect it. */
async function openForView(bytes, strict) {
  var holder = strict ? makeEngine(true) : null;
  var task = pdfjsLib.getDocument({
    data: bytes, worker: holder ? holder.worker : startEngine(), verbosity: 0,
    BinaryDataFactory: Shelf, useWorkerFetch: false, useWasm: true,
    enableXfa: false, stopAtErrors: !!strict,
    disableAutoFetch: true, disableRange: true, disableStream: true,
    maxImageSize: 64e6, canvasMaxAreaInBytes: PHONE ? 16e6 : 64e6
  });
  try {
    var doc = await Promise.race([task.promise, holder ? holder.down : engineDown]);
    if (holder) doc.slimEngine = holder;
    return doc;
  } catch (e) {
    task.destroy(); if (holder) { holder.worker.destroy(); holder.thread.terminate(); } throw e;
  }
}
function shut(doc) { try { if (doc && doc.loadingTask) doc.loadingTask.destroy(); } catch (e) { /* already closed */ } finally { if (doc && doc.slimEngine) { doc.slimEngine.worker.destroy(); doc.slimEngine.thread.terminate(); } } }
async function readAll(blob) {
  try { return new Uint8Array(await blob.arrayBuffer()); }
  catch (e) { throw fail(e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'read'); }
}
function toJpeg(canvas, q) { return new Promise(function (ok) { canvas.toBlob(ok, 'image/jpeg', q); }); }

/* ---- where and how big each picture is drawn ---- */

function isWs(c) { return c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0; }
function isEnd(c) { return isWs(c) || c === 0x28 || c === 0x29 || c === 0x3C || c === 0x3E || c === 0x5B || c === 0x5D || c === 0x7B || c === 0x7D || c === 0x2F || c === 0x25; }
function letters(b, from, to) { var s = ''; for (var i = from; i < to; i++) s += String.fromCharCode(b[i]); return s; }
/** a × b for the six numbers PDF uses to describe moving, scaling and turning */
function mul(a, b) { return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]; }
/** Jumps over a picture written straight into the page description ("BI … ID … EI"). */
function skipInline(b, i) {
  var n = b.length;
  for (; i + 2 < n; i++) if (b[i] === 0x49 && b[i + 1] === 0x44 && isWs(b[i + 2]) && isWs(b[i - 1])) break;
  for (i += 3; i + 2 < n; i++) if (b[i] === 0x45 && b[i + 1] === 0x49 && isWs(b[i - 1]) && (i + 2 >= n || isEnd(b[i + 2]))) return i + 2;
  return n;
}

/** Reads a page description only as far as needed to learn how big every picture is drawn: the commands q, Q, cm and Do.
 *  The result goes into the pictures (`dw`, `dh`: the biggest drawn size, in points). */
async function scan(b, res, ctm, depth, cx) {
  var i = 0, n = b.length, nums = [], name = '', stack = [];
  while (i < n) {
    var c = b[i];
    if (isWs(c)) { i++; continue; }
    if (--cx.budget < 0) { cx.loose = true; return; }
    if (c === 0x25) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; continue; }
    if (c === 0x28) { var deep = 1; i++; while (i < n && deep) { var ch = b[i++]; if (ch === 0x5C) i++; else if (ch === 0x28) deep++; else if (ch === 0x29) deep--; } continue; }
    if (c === 0x3C) { if (b[i + 1] === 0x3C) { i += 2; continue; } while (i < n && b[i] !== 0x3E) i++; i++; continue; }
    if (c === 0x3E) { i += b[i + 1] === 0x3E ? 2 : 1; continue; }
    if (c === 0x5B || c === 0x5D || c === 0x7B || c === 0x7D || c === 0x29) { i++; continue; }
    var from = c === 0x2F ? ++i : i;
    while (i < n && !isEnd(b[i])) i++;
    if (c === 0x2F) { name = letters(b, from, i).replace(/#([0-9a-fA-F]{2})/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); }); continue; }
    if (i === from) { i++; continue; }
    if ((c >= 0x30 && c <= 0x39) || c === 0x2B || c === 0x2D || c === 0x2E) { nums.push(parseFloat(letters(b, from, i))); if (nums.length > 6) nums.shift(); continue; }
    var op = letters(b, from, i);
    if (op === 'q') stack.push(ctm);
    else if (op === 'Q') { if (stack.length) ctm = stack.pop(); }
    else if (op === 'cm') { if (nums.length === 6 && nums.every(isFinite)) ctm = mul(nums, ctm); }
    else if (op === 'Do') await drawn(name, res, ctm, depth, cx);
    else if (op === 'BI') i = skipInline(b, i);
    nums = []; name = '';
  }
}
async function drawn(name, res, ctm, depth, cx) {
  var xo = look(res, 'XObject');
  if (!(xo instanceof PDFLib.PDFDict)) return;
  var ref = xo.get(N(name)), o = look(xo, name);
  if (!isStream(o) || !(ref instanceof PDFLib.PDFRef)) return;
  var kind = nameOf(look(o.dict, 'Subtype'));
  if (kind === 'Image') {
    var p = cx.pics[ref.tag];
    if (p) { p.dw = Math.max(p.dw || 0, Math.hypot(ctm[0], ctm[1])); p.dh = Math.max(p.dh || 0, Math.hypot(ctm[2], ctm[3])); }
  } else if (kind === 'Form') {
    if (depth >= 12 || cx.open[ref.tag]) return;
    var bytes = cx.forms[ref.tag];
    if (bytes === undefined) {
      try { bytes = await pdfUnpack(o, 64e6); } catch (e) { bytes = null; }
      if (cx.kept < 150e6) { cx.forms[ref.tag] = bytes; cx.kept += bytes ? bytes.length : 0; }
    }
    if (!bytes) { cx.loose = true; return; }
    var m = look(o.dict, 'Matrix'), mat = [1, 0, 0, 1, 0, 0];
    if (m instanceof PDFLib.PDFArray && m.size() === 6) { var got = []; for (var k = 0; k < 6; k++) got.push(numOf(m.lookup(k), NaN)); if (got.every(isFinite)) mat = got; }
    var own = look(o.dict, 'Resources');
    cx.open[ref.tag] = true;
    await scan(bytes, own instanceof PDFLib.PDFDict ? own : res, mul(mat, ctm), depth + 1, cx);
    cx.open[ref.tag] = false;
  }
}

/** Finds every picture in the file and what belongs to it. */
function findPictures(doc) {
  var pics = {}, list = [];
  doc.context.enumerateIndirectObjects().forEach(function (pair) {
    var o = pair[1];
    if (!isStream(o) || nameOf(look(o.dict, 'Subtype')) !== 'Image') return;
    var p = { ref: pair[0], stream: o, w: numOf(look(o.dict, 'Width'), 0), h: numOf(look(o.dict, 'Height'), 0), dw: 0, dh: 0, users: [] };
    pics[p.ref.tag] = p; list.push(p);
  });
  // a picture can carry a second one that says how see-through each point is
  list.forEach(function (p) {
    var sm = p.stream.dict.get(N('SMask'));
    if (!(sm instanceof PDFLib.PDFRef) || !pics[sm.tag]) return;
    var m = pics[sm.tag]; m.users.push(p);
    // colours already mixed with a background ("Matte") only fit a mask of exactly the same size
    if (m.stream.dict.has(N('Matte'))) { p.fixed = 'odd'; m.fixed = 'odd'; }
  });
  return { all: list, by: pics };
}

/** Learns from the pages how big each picture is drawn. Where that cannot be told, a picture is taken to fill the biggest page. */
async function measure(doc, pages, found, tick) {
  var cx = { pics: found.by, forms: {}, open: {}, kept: 0, budget: 4e6, loose: false }, bigW = 0, bigH = 0;
  for (var i = 0; i < pages.length; i++) {
    var node = pages[i].node, unit = numOf(look(node, 'UserUnit'), 1), box = pages[i].getSize();
    bigW = Math.max(bigW, box.width * unit); bigH = Math.max(bigH, box.height * unit);
    if (!cx.loose) {
      var parts = [], total = 0, body = node.Contents(), streams = isStream(body) ? [body] : body instanceof PDFLib.PDFArray ? body.asArray().map(function (r) { return doc.context.lookup(r); }) : [];
      try {
        for (var k = 0; k < streams.length; k++) { if (!isStream(streams[k])) continue; var d = await pdfUnpack(streams[k], 64e6); if (!d) throw fail('odd'); parts.push(d, new Uint8Array([10])); total += d.length + 1; }
        await scan(joinBytes(parts, total), node.Resources(), [unit, 0, 0, unit, 0, 0], 0, cx);
      } catch (e) { if (e.code === 'stop') throw e; cx.loose = true; }
    }
    if (i % 20 === 0) await tick(L('looking at the pages, ', 'przeglądam strony, ') + (i + 1) + L(' of ', ' z ') + pages.length, i / pages.length * 0.15);
  }
  found.all.forEach(function (p) {
    p.users.forEach(function (u) { p.dw = Math.max(p.dw, u.dw); p.dh = Math.max(p.dh, u.dh); });
    if (cx.loose || !p.dw || !p.dh) { p.dw = Math.max(p.dw, bigW); p.dh = Math.max(p.dh, bigH); }
  });
}

/* ---- making one picture smaller ---- */

/** How many colour channels the picture has, when it is one of the plain kinds this tool can save again. 0: leave it alone. */
function channels(dict) {
  var cs = look(dict, 'ColorSpace'), n = nameOf(cs);
  if (n === 'DeviceGray' || n === 'G' || n === 'CalGray') return 1;
  if (n === 'DeviceRGB' || n === 'RGB' || n === 'CalRGB') return 3;
  if (n === 'DeviceCMYK' || n === 'CMYK') return 4;
  if (cs instanceof PDFLib.PDFArray && cs.size() >= 1) {
    var kind = nameOf(cs.lookup(0));
    if (kind === 'CalGray') return 1;
    if (kind === 'CalRGB') return 3;
    if (kind === 'ICCBased') { var prof = cs.lookup(1); var cn = isStream(prof) ? numOf(look(prof.dict, 'N'), 0) : 0; return cn === 1 || cn === 3 || cn === 4 ? cn : 0; }
    if (kind === 'Indexed' || kind === 'I') return -1;
  }
  return 0;
}
/** The scale a picture can be brought down to and still have `dpi` dots per inch where it is drawn biggest. 1: no change. */
function scaleFor(p, w, h, dpi) {
  var s = Math.max(p.dw / 72 * dpi / w, p.dh / 72 * dpi / h);
  if (!(s > 0) || s >= 0.8) return 1;                      // a small gain is not worth blurring a picture
  return Math.max(s, 1 / 12, 24 / Math.min(w, h));
}
var BASE_Q = 3688;      // the sum of the standard brightness table of JPEG (ITU-T T.81, Annex K), which programs scale to set the quality
/** A rough guess of the quality (1–100) a JPEG was saved with, from its first table. 0 when it cannot be told. */
function jpegQuality(b, parts) {
  for (var i = 0; i < parts.length; i++) {
    if (parts[i].mark !== 0xDB) continue;
    var at = parts[i].from + 4;
    if ((b[at] >> 4) !== 0 || parts[i].to - at < 65) return 0;
    var sum = 0; for (var k = 1; k <= 64; k++) sum += b[at + k];
    var scale = sum * 100 / BASE_Q;
    return Math.max(1, Math.min(100, Math.round(scale <= 100 ? (200 - scale) / 2 : 5000 / scale)));
  }
  return 0;
}
/** A JPEG as the browser wrote it, without the extra parts a PDF does not use (the browser's colour profile, for one). */
function bareJpeg(b) {
  var j = jpegParts(b);
  return j && !j.cut ? jpegKeep(b, j, function (p) { return p.mark < 0xE1 || p.mark > 0xEF || p.mark === 0xEE; }) : b;
}

/** Averages groups of points into one: the plain, honest way of making a picture smaller. Works for any number of channels. */
function boxDown(src, w, h, c, nw, nh) {
  var out = new Uint8Array(nw * nh * c), acc = new Float64Array(nw * c), x0 = new Int32Array(nw + 1);
  for (var x = 0; x <= nw; x++) x0[x] = Math.min(w, Math.floor(x * w / nw));
  for (var y = 0; y < nh; y++) {
    var ya = Math.floor(y * h / nh), yb = Math.max(ya + 1, Math.min(h, Math.floor((y + 1) * h / nh)));
    acc.fill(0);
    for (var sy = ya; sy < yb; sy++) {
      var row = sy * w * c;
      for (var dx = 0; dx < nw; dx++) {
        var xa = x0[dx], xb = Math.max(xa + 1, x0[dx + 1]);
        for (var sx = xa; sx < xb; sx++) for (var k = 0; k < c; k++) acc[dx * c + k] += src[row + sx * c + k];
      }
    }
    for (var ox = 0; ox < nw; ox++) {
      var cnt = (yb - ya) * (Math.max(x0[ox] + 1, x0[ox + 1]) - x0[ox]);
      for (var kk = 0; kk < c; kk++) out[(y * nw + ox) * c + kk] = Math.round(acc[ox * c + kk] / cnt);
    }
  }
  return out;
}
/** Is this a photo or a scan (points next to each other nearly always differ), not a drawing with flat colours? */
function photoLike(d, w, h, c) {
  var same = 0, all = 0, stepY = Math.max(1, Math.floor(h / 150)), stepX = Math.max(1, Math.floor(w / 150));
  for (var y = 0; y < h; y += stepY) for (var x = 0; x + 1 < w; x += stepX) {
    var i = (y * w + x) * c, eq = true;
    for (var k = 0; k < c; k++) if (d[i + k] !== d[i + c + k]) { eq = false; break; }
    all++; if (eq) same++;
  }
  return all > 200 && same / all < 0.5;
}
/** Rows of numbers prepared for packing the way PNG does it: each row gets the form that leaves the smallest numbers. */
function pngRows(d, w, h, c) {
  var row = w * c, out = new Uint8Array((row + 1) * h), tries = [new Uint8Array(row), new Uint8Array(row), new Uint8Array(row), new Uint8Array(row)], tags = [0, 1, 2, 4];
  for (var y = 0; y < h; y++) {
    var at = y * row, best = 0, bestSum = Infinity;
    for (var t = 0; t < 4; t++) {
      var buf = tries[t], sum = 0;
      for (var i = 0; i < row; i++) {
        var x = d[at + i], a = i >= c ? d[at + i - c] : 0, b = y ? d[at - row + i] : 0, cc = y && i >= c ? d[at - row + i - c] : 0, v;
        if (t === 0) v = x;
        else if (t === 1) v = x - a;
        else if (t === 2) v = x - b;
        else { var p = a + b - cc, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - cc); v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : cc); }
        v &= 255; buf[i] = v; sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = t; }
    }
    out[y * (row + 1)] = tags[best];
    out.set(tries[best], y * (row + 1) + 1);
  }
  return out;
}

/** Tries to make one picture smaller. Returns a word for the tally: 'made', or why it was left as it was. */
async function remake(doc, p, lv) {
  var d = p.stream.dict, f = filtersOf(d), was = p.stream.contents.length;
  if (p.fixed) return p.fixed;
  var im = look(d, 'ImageMask');
  if (im instanceof PDFLib.PDFBool && im.asBoolean()) return 'bw';
  if (d.has(N('Decode')) || d.has(N('SMaskInData')) || d.has(N('Alternates')) || d.has(N('OPI'))) return 'odd';
  if (look(d, 'Mask') instanceof PDFLib.PDFArray) return 'odd';             // one colour stands for "see-through": saving with losses would smear it
  if (!(p.w > 0 && p.h > 0)) return 'odd';
  if (p.w * p.h > MOST.pixels) return 'huge';
  if (was < 2048) return 'fine';
  var n = channels(d), bits = numOf(look(d, 'BitsPerComponent'), 0), mask = p.users.length > 0;
  var put = function (bytes, w, h, set) {
    d.set(N('Width'), PDFLib.PDFNumber.of(w)); d.set(N('Height'), PDFLib.PDFNumber.of(h)); d.set(N('BitsPerComponent'), PDFLib.PDFNumber.of(8));
    d.delete(N('DecodeParms')); d.delete(N('DP')); d.delete(N('F'));
    for (var k in set) d.set(N(k), set[k]);
    doc.context.assign(p.ref, PDFLib.PDFRawStream.of(d, bytes));
    p.gain = was - bytes.length;
    return 'made';
  };
  var canvas = null;
  try {
    if (f.length === 1 && (f[0] === 'DCTDecode' || f[0] === 'DCT')) {
      var b = p.stream.contents, j = jpegParts(b), fr = j && jpegFrame(b, j.parts);
      if (!fr || fr.bits !== 8 || !fr.w || !fr.h) return 'odd';
      if (fr.channels === 4 || n === 4) return 'cmyk';
      if ((fr.channels !== 1 && fr.channels !== 3) || fr.channels !== n) return 'odd';
      if (mask && fr.channels === 1) return 'fine';                          // a mask has to stay grey, and the browser saves JPEG only in colour
      var s = scaleFor(p, fr.w, fr.h, lv.dpi), q0 = jpegQuality(b, j.parts);
      if (s === 1 && q0 && q0 <= lv.q * 100 + 6) return 'fine';              // already saved at this quality or lower: saving again would only add damage
      // the browser would turn the picture as its Exif data says; a PDF never does, so those parts are left out before decoding
      var plain = jpegKeep(b, j, function (part) { return part.mark === 0xE0 || part.mark === 0xEE || part.mark < 0xE0 || part.mark > 0xFE; });
      var nw = Math.max(1, Math.round(fr.w * s)), nh = Math.max(1, Math.round(fr.h * s));
      var opts = { colorSpaceConversion: 'none' };
      if (s < 1) { opts.resizeWidth = nw; opts.resizeHeight = nh; opts.resizeQuality = 'high'; }
      var bmp;
      try { bmp = await createImageBitmap(new Blob([plain], { type: 'image/jpeg' }), opts); } catch (e) { return 'odd'; }
      canvas = document.createElement('canvas'); canvas.width = bmp.width; canvas.height = bmp.height;
      canvas.getContext('2d').drawImage(bmp, 0, 0); if (bmp.close) bmp.close();
      var blob = await toJpeg(canvas, lv.q);
      if (!blob) return 'huge';
      var out = bareJpeg(await readAll(blob));
      if (out.length >= was * 0.92) return 'fine';
      return put(out, canvas.width, canvas.height, fr.channels === 1 ? { Filter: N('DCTDecode'), ColorSpace: N('DeviceRGB') } : { Filter: N('DCTDecode') });
    }
    if (f.some(function (x) { return x === 'JPXDecode'; })) return 'jpx';
    if (f.some(function (x) { return x === 'JBIG2Decode' || x === 'CCITTFaxDecode' || x === 'CCF'; }) || bits === 1) return 'bw';
    if (n === -1) return 'palette';
    if (f.some(function (x) { return x === 'DCTDecode' || x === 'DCT'; }) || bits !== 8 || !(n === 1 || n === 3 || n === 4)) return 'odd';
    var need = p.w * p.h * n, data;
    try { data = await pdfUnpack(p.stream, need + 65536); } catch (e) { return 'odd'; }
    if (!data || data.length < need) return 'odd';
    var w = p.w, h = p.h, sc = scaleFor(p, w, h, lv.dpi);
    if (sc < 1) { var w2 = Math.max(1, Math.round(w * sc)), h2 = Math.max(1, Math.round(h * sc)); data = boxDown(data, w, h, n, w2, h2); w = w2; h = h2; }
    else if (data.length > need) data = data.subarray(0, need);
    var best = null, set = null;
    if (n !== 4 && !mask && w * h >= 4096 && photoLike(data, w, h, n)) {
      var px = new Uint8ClampedArray(w * h * 4);
      for (var i = 0, o = 0; i < w * h; i++, o += 4) { if (n === 1) { px[o] = px[o + 1] = px[o + 2] = data[i]; } else { px[o] = data[i * 3]; px[o + 1] = data[i * 3 + 1]; px[o + 2] = data[i * 3 + 2]; } px[o + 3] = 255; }
      canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
      var jb = await toJpeg(canvas, lv.q);
      if (jb) { best = bareJpeg(await readAll(jb)); set = n === 1 ? { Filter: N('DCTDecode'), ColorSpace: N('DeviceRGB') } : { Filter: N('DCTDecode') }; }
    }
    var parms = null;
    if (!best) {
      // without losses: rows prepared the way PNG does it, then packed. Worth trying only when the picture got smaller or was packed plainly.
      if (sc === 1 && numOf(look(parmsOf(d, 0), 'Predictor'), 1) >= 10) return 'fine';
      best = await pump('deflate', true, pngRows(data, w, h, n), 0);
      set = { Filter: N('FlateDecode') };
      parms = doc.context.obj({ Predictor: 15, Colors: n, BitsPerComponent: 8, Columns: w });
    }
    if (best.length >= was * 0.92) return 'fine';
    put(best, w, h, set);
    if (parms) d.set(N('DecodeParms'), parms);
    return 'made';
  } finally { free(canvas); }
}

/* ---- tidying the structure: nothing that can be seen changes ---- */

function fnv(b) { var h = 0x811c9dc5; for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193); } return h >>> 0; }
function sameBytes(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

async function tidy(doc, tick) {
  var all = doc.context.enumerateIndirectObjects(), i;
  // small pictures of pages and private notes of the program that made the file: a reader does not need them
  all.forEach(function (pair) {
    var d = pair[1] instanceof PDFLib.PDFDict ? pair[1] : isStream(pair[1]) ? pair[1].dict : null;
    if (!d) return;
    if (d.has(N('PieceInfo'))) d.delete(N('PieceInfo'));
    if (d.has(N('Thumb')) && nameOf(look(d, 'Type')) === 'Page') d.delete(N('Thumb'));
  });
  // streams that were left unpacked
  for (i = 0; i < all.length; i++) {
    var o = all[i][1];
    if (!isStream(o) || o.contents.length < 256 || o.dict.has(N('Filter')) || nameOf(look(o.dict, 'Type')) === 'Metadata') continue;
    var small = await pump('deflate', true, o.contents, 0);
    if (small.length < o.contents.length * 0.95) { o.dict.set(N('Filter'), N('FlateDecode')); o.dict.delete(N('DecodeParms')); doc.context.assign(all[i][0], PDFLib.PDFRawStream.of(o.dict, small)); }
    if (i % 200 === 0) await tick(L('tidying up', 'porządkuję'), 0.9);
  }
  // the same picture or font stored more than once: one copy is enough
  var first = {}, swap = {}, any = false;
  doc.context.enumerateIndirectObjects().forEach(function (pair) {
    var s = pair[1];
    if (!isStream(s) || s.contents.length < 512) return;
    var kind = nameOf(look(s.dict, 'Subtype')), type = nameOf(look(s.dict, 'Type'));
    if (kind === 'Form' || type === 'Metadata' || type === 'ObjStm' || type === 'XRef') return;
    var key = s.contents.length + ':' + fnv(s.contents) + ':' + s.dict.toString();
    var f = first[key];
    if (f && sameBytes(f.stream.contents, s.contents)) { swap[pair[0].tag] = f.ref; any = true; } else if (!f) first[key] = { ref: pair[0], stream: s };
  });
  if (any) {
    var fix = function (x) {
      if (x instanceof PDFLib.PDFDict) x.entries().forEach(function (e) { if (e[1] instanceof PDFLib.PDFRef) { if (swap[e[1].tag]) x.set(e[0], swap[e[1].tag]); } else fix(e[1]); });
      else if (x instanceof PDFLib.PDFArray) for (var k = 0; k < x.size(); k++) { var v = x.get(k); if (v instanceof PDFLib.PDFRef) { if (swap[v.tag]) x.set(k, swap[v.tag]); } else fix(v); }
      else if (x instanceof PDFLib.PDFStream) fix(x.dict);
    };
    doc.context.enumerateIndirectObjects().forEach(function (pair) { fix(pair[1]); });
  }
  pdfSweep(doc);
}

/** What takes up the space in a file: pictures, fonts, and everything else. */
function weigh(doc, total) {
  var pics = 0, fonts = 0, seen = {};
  doc.context.enumerateIndirectObjects().forEach(function (pair) {
    var o = pair[1];
    if (isStream(o) && nameOf(look(o.dict, 'Subtype')) === 'Image') pics += o.contents.length;
    var d = o instanceof PDFLib.PDFDict ? o : null;
    if (d) ['FontFile', 'FontFile2', 'FontFile3'].forEach(function (k) { var r = d.get(N(k)), s = look(d, k); if (r instanceof PDFLib.PDFRef && isStream(s) && !seen[r.tag]) { seen[r.tag] = true; fonts += s.contents.length; } });
  });
  return { pics: pics, fonts: fonts, rest: Math.max(0, total - pics - fonts) };
}

/* ---- the last resort: every page becomes one picture ---- */

async function flatten(bytes, lv, tick) {
  var original = bytes, src = await openForView(bytes.slice(), true), out = null, canvas = null, source = null, kept = [];
  try {
    out = await PDFLib.PDFDocument.create({ updateMetadata: false });
    var count = src.numPages;
    for (var i = 1; i <= count; i++) {
      await tick(L('drawing page ', 'rysuję stronę ') + i + L(' of ', ' z ') + count, (i - 1) / count * 0.9);
      var page = null, blob = null, flat, warnings = src.slimEngine.warnings;
      try {
        page = await src.getPage(i); flat = page.getViewport({ scale: 1 });
        var scale = Math.min(lv.dpi / 72, Math.sqrt(MOST.sheet / Math.max(1, flat.width * flat.height)));
        var view = page.getViewport({ scale: scale });
        var ops = await page.getOperatorList();
        for (var k = 0; k < ops.fnArray.length; k++) if (ops.fnArray[k] === pdfjsLib.OPS.dependency) {
          await Promise.all(ops.argsArray[k].map(function (id) {
            var pool = id.indexOf('g_') === 0 ? page.commonObjs : page.objs;
            return new Promise(function (ok, no) { pool.get(id, function (data) { if (data) ok(); else no(fail('drawing')); }, no); });
          }));
        }
        if (src.slimEngine.warnings !== warnings) throw fail('drawing');
        canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(view.width)); canvas.height = Math.max(1, Math.round(view.height));
        await page.render({ canvas: canvas, canvasContext: canvas.getContext('2d'), viewport: view, background: '#ffffff' }).promise;
        if (src.slimEngine.warnings !== warnings) throw fail('drawing');
        blob = await toJpeg(canvas, lv.q);
        if (!blob) throw fail('memory');
      } catch (e) {
        // A partly drawn page must never replace its original, even if the library recovered from the error.
        blob = null;
      } finally { free(canvas); canvas = null; if (page) page.cleanup(); }
      if (blob) {
        var img = await out.embedJpg(await readAll(blob));
        out.addPage([flat.width, flat.height]).drawImage(img, { x: 0, y: 0, width: flat.width, height: flat.height });
      } else {
        if (!source) source = await pdfOpen(original);
        var copy = await out.copyPages(source, [i - 1]); out.addPage(copy[0]); kept.push(i);
      }
    }
    return { bytes: kept.length === count ? original : await pdfWrite(out), pages: count, kept: kept };
  } finally { free(canvas); shut(src); }
}

/* ---- one file from start to end ---- */

async function shrink(item, tick) {
  var file = item.file;
  if (!file.size) throw fail('empty');
  if (file.size > MOST.file) throw fail('big');
  var bytes = await readAll(file);
  if (!hasMark(bytes.subarray(0, 1024))) throw fail('notpdf');
  await tick(L('reading the file', 'czytam plik'), 0.02);
  var doc; try { doc = await pdfOpen(bytes); } catch (e) { throw fail(e.code || 'broken'); }
  var pages = doc.getPages();
  if (!pages.length) throw fail('broken');
  if (pages.length > MOST.pages) throw fail('many');
  var lv = LEVELS[S.level], facts = { pages: pages.length, signed: pdfSigned(doc), level: S.level, flat: S.flat, tally: {}, pics: 0, weight: weigh(doc, bytes.length) };
  var out;
  if (S.flat) {
    doc = null;
    var flattened = await flatten(bytes, lv || LEVELS.light, tick);
    out = flattened.bytes; facts.kept = flattened.kept;
  } else {
    if (facts.signed) pdfUnsign(doc);
    if (lv) {
      var found = findPictures(doc);
      facts.pics = found.all.length;
      await measure(doc, pages, found, tick);
      for (var i = 0; i < found.all.length; i++) {
        await tick(L('pictures: ', 'obrazy: ') + (i + 1) + L(' of ', ' z ') + found.all.length, 0.15 + 0.7 * i / found.all.length);
        var word; try { word = await remake(doc, found.all[i], lv); } catch (e) { if (e.code === 'stop' || e.code === 'old') throw e; word = 'odd'; }
        facts.tally[word] = (facts.tally[word] || 0) + 1;
      }
    }
    await tick(L('tidying up', 'porządkuję'), 0.88);
    await tidy(doc, tick);
    await tick(L('writing the new file', 'zapisuję nowy plik'), 0.93);
    try { out = await pdfWrite(doc); } catch (e) { throw fail('broken'); }
    doc = null;
  }
  item.facts = facts;
  // a copy has to be smaller by something that counts: at least 1 kB and one hundredth of the file
  if (out.length > bytes.length - Math.max(1024, bytes.length / 100)) return null;
  // the new file is opened once more, by the other library, before it is offered
  await tick(L('checking the new file', 'sprawdzam nowy plik'), 0.97);
  var back; try { back = await openForView(out.slice()); } catch (e) { throw fail(e && e.code === 'engine' ? 'engine' : 'check'); }
  var same = back.numPages === facts.pages; shut(back);
  if (!same) throw fail('check');
  return new Blob([out], { type: 'application/pdf' });
}

function reason(code) {
  var T = {
    empty: L('This file is empty.', 'Ten plik jest pusty.'),
    notpdf: L('This is not a PDF file.', 'To nie jest plik PDF.'),
    big: L('This file is too big for this tool. The limit is ' + Math.round(MOST.file / 1e6) + ' MB.', 'Ten plik jest za duży dla tego narzędzia. Limit to ' + Math.round(MOST.file / 1e6) + ' MB.'),
    many: L('This file has too many pages. The limit is ' + MOST.pages + '.', 'Ten plik ma za dużo stron. Limit to ' + MOST.pages + '.'),
    locked: L('This file is protected with a password. This tool does not open such files and does not take protection off. Open it in your PDF program and save a copy without the password, if you are allowed to.', 'Ten plik jest zabezpieczony hasłem. To narzędzie nie otwiera takich plików i nie zdejmuje zabezpieczeń. Otwórz go w swoim programie do PDF i zapisz kopię bez hasła, jeśli masz do tego prawo.'),
    broken: L('This file is damaged or built in a way this tool does not understand. Nothing was changed.', 'Ten plik jest uszkodzony albo zbudowany w sposób, którego to narzędzie nie rozumie. Nic nie zostało zmienione.'),
    memory: L('This file did not fit in the browser’s memory. Close other tabs and try again, or use a computer instead of a phone.', 'Ten plik nie zmieścił się w pamięci przeglądarki. Zamknij inne karty i spróbuj jeszcze raz albo użyj komputera zamiast telefonu.'),
    read: L('The browser could not read this file. Maybe it was moved or removed.', 'Przeglądarka nie mogła odczytać tego pliku. Może został przeniesiony albo usunięty.'),
    check: L('The smaller copy did not pass the check after writing, so it is not offered. Use the original.', 'Mniejsza kopia nie przeszła sprawdzenia po zapisie, więc jej nie dostajesz. Zostań przy oryginale.'),
    engine: L('The part of this tool that draws pages could not start in this browser.', 'Część narzędzia, która rysuje strony, nie uruchomiła się w tej przeglądarce.'),
    old: L('This browser is too old for this tool. It lacks the part that packs data.', 'Ta przeglądarka jest za stara dla tego narzędzia. Brakuje jej części, która pakuje dane.')
  };
  return T[code] || T.broken;
}

async function run() {
  if (running) return;
  running = true;
  var mine = ++gen;
  for (;;) {
    var item = S.items.find(function (it) { return it.state === 'new'; });
    if (!item || mine !== gen) break;
    item.state = 'working'; item.progress = ''; job = { item: item, stop: false, part: 0 };
    var me = job;
    var tick = async function (text, part) {
      if (me.stop || item.state !== 'working') throw fail('stop');
      item.progress = text; me.part = part; paintRow(item); paintSum();
      await pause();
      if (me.stop || item.state !== 'working') throw fail('stop');
    };
    paintRow(item); paintSum();
    try {
      var blob = await shrink(item, tick);
      if (item.state !== 'working') continue;
      if (blob) { item.out = blob; item.state = 'done'; } else item.state = 'same';
    } catch (e) {
      if (item.state !== 'working') continue;
      if (e && e.code === 'stop') item.state = 'stopped';
      else { item.state = 'bad'; item.error = e && typeof e.code === 'string' ? e.code : (e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'broken'); }
    }
    job = null;
    if (item.state === 'done' && (!S.sel || S.sel.state !== 'done')) { S.sel = item; S.page = 1; }
    nameAll(); paintAll(); showCompare();
  }
  running = false; job = null;
  paintSum();
  if (S.items.some(function (it) { return it.state === 'new'; })) run();
}
/** After a change of settings every file is done again. */
function redo() {
  if (job) job.stop = true;
  S.items.forEach(function (it) { it.state = 'new'; it.out = null; it.error = ''; it.facts = null; });
  S.sel = null; S.zipError = '';
  paintAll(); showCompare(); run();
}
function stopAll() {
  if (job) job.stop = true;
  S.items.forEach(function (it) { if (it.state === 'new' || it.state === 'working') it.state = 'stopped'; });
  paintAll();
}
function nameAll() {
  var taken = {};
  S.items.forEach(function (it) { if (it.state === 'done') it.name = unique(taken, safeName((it.file.name || 'file').replace(/\.pdf$/i, ''), 'file') + '-slim.pdf'); });
}
function addFiles(list) {
  var files = Array.prototype.slice.call(list || []);
  if (!files.length) return;
  var room = MOST.files - S.items.length;
  S.over = Math.max(0, files.length - room);
  files.slice(0, Math.max(0, room)).forEach(function (f) { S.items.push({ id: nextId++, file: f, state: 'new', name: '' }); });
  S.zipError = '';
  paintAll(); run();
}
async function zipAll() {
  var done = S.items.filter(function (it) { return it.state === 'done'; });
  try {
    var files = [];
    for (var i = 0; i < done.length; i++) files.push({ name: done[i].name, data: await readAll(done[i].out), store: true });      // already packed inside
    download(await zipMake(files, new Date()), 'pdf-slim.zip');
    S.zipError = '';
    toast(L('Saved ' + done.length + ' files in one ZIP archive.', 'Zapisano pliki (' + done.length + ') w jednym archiwum ZIP.'));
  } catch (e) { S.zipError = L('Too much for one ZIP archive (4 GB at most), or not enough memory. Save the files one by one.', 'Za dużo na jedno archiwum ZIP (najwyżej 4 GB) albo za mało pamięci. Zapisz pliki pojedynczo.'); }
  paintSum();
}

/* ---- before and after ---- */

var view = { item: null, a: null, b: null, turn: 0 };
function closeView() { shut(view.a); shut(view.b); view.a = view.b = null; view.item = null; }
async function showCompare() {
  var it = S.sel && S.sel.state === 'done' ? S.sel : null, turn = ++view.turn;
  if (!ui.compare) return;
  ui.compare.hidden = !it;
  S.items.forEach(function (x) { if (x.eye) x.eye.setAttribute('aria-pressed', String(x === it)); });
  if (!it) { closeView(); return; }
  try {
    if (view.item !== it) {
      closeView(); view.item = it;
      ui.paneA.replaceChildren(); ui.paneB.replaceChildren();
      view.ready = (async function () {
        var a = await openForView(await readAll(it.file)), b = await openForView(await readAll(it.out));
        if (view.item !== it) { shut(a); shut(b); return; }
        view.a = a; view.b = b;
      })();
    }
    await view.ready;
    if (turn !== view.turn || view.item !== it) return;
    var count = view.b.numPages;
    S.page = Math.max(1, Math.min(count, S.page));
    ui.pageNo.textContent = L('Page ' + S.page + ' of ' + count, 'Strona ' + S.page + ' z ' + count);
    ui.prev.disabled = S.page <= 1; ui.next.disabled = S.page >= count;
    ui.capA.textContent = L('Before · ', 'Przed · ') + size(it.file.size);
    ui.capB.textContent = L('After · ', 'Po · ') + size(it.out.size);
    ui.compareName.textContent = it.file.name;
    var pair = [[view.a, ui.paneA, L('The page before', 'Strona przed')], [view.b, ui.paneB, L('The page after', 'Strona po')]];
    for (var i = 0; i < 2; i++) {
      var page = await pair[i][0].getPage(S.page), flat = page.getViewport({ scale: 1 });
      var box = Math.max(200, ui.paneA.clientWidth || 300), ratio = Math.min(2, window.devicePixelRatio || 1);
      var scale = (S.close ? 3 : 1) * box / flat.width, px = scale * ratio;
      px = Math.min(px, Math.sqrt((PHONE ? 6e6 : 16e6) / Math.max(1, flat.width * flat.height)));
      var vp = page.getViewport({ scale: px });
      var canvas = el('canvas', { role: 'img', 'aria-label': pair[i][2] });
      canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
      canvas.style.width = Math.round(vp.width / ratio) + 'px';
      await page.render({ canvas: canvas, canvasContext: canvas.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
      page.cleanup();
      if (turn !== view.turn) { free(canvas); return; }
      Array.prototype.forEach.call(pair[i][1].querySelectorAll('canvas'), free);
      pair[i][1].replaceChildren(canvas);
      pair[i][1].classList.toggle('near', S.close);
    }
    if (S.close) { ui.paneA.scrollLeft = ui.paneB.scrollLeft = (ui.paneA.scrollWidth - ui.paneA.clientWidth) / 2; ui.paneA.scrollTop = ui.paneB.scrollTop = (ui.paneA.scrollHeight - ui.paneA.clientHeight) / 3; }
  } catch (e) {
    if (turn !== view.turn) return;
    ui.pageNo.textContent = L('The pages could not be drawn here. The saved file is not affected.', 'Nie udało się tu narysować stron. Na zapisany plik nie ma to wpływu.');
  }
}

/* ---- the screen ---- */

function pct(a, b) { return Math.round((1 - a / b) * 100); }
function keptText(pages) { return L('Pages left untouched because they could not be drawn in full: ', 'Strony zostawione bez zmian, bo nie udało się ich narysować w całości: ') + pages.join(', ') + '.'; }
/** Sentences under a file that is done: what was changed, and what the copy lost. */
function notes(item) {
  var f = item.facts, out = [], t = f.tally, left = 0, shape = 0;
  for (var k in t) if (k !== 'made') { left += t[k]; if (k === 'cmyk' || k === 'bw' || k === 'jpx' || k === 'palette' || k === 'odd' || k === 'huge') shape += t[k]; }
  if (f.flat && (!f.kept || f.kept.length < f.pages)) out.push({ bad: true, text: f.kept && f.kept.length ? L('Pages turned into pictures: ' + (f.pages - f.kept.length) + '. On those pages, text can no longer be selected or searched; links, bookmarks and form fields are gone.', 'Strony zamienione w obrazy: ' + (f.pages - f.kept.length) + '. Na tych stronach tekstu nie da się już zaznaczać ani wyszukiwać; odnośniki, zakładki i pola formularza zniknęły.') : L('Every page is one picture now. The text can no longer be selected or searched; links, bookmarks and form fields are gone.', 'Każda strona jest teraz jednym obrazem. Tekstu nie da się już zaznaczać ani wyszukiwać; odnośniki, zakładki i pola formularza zniknęły.') });
  else if (!f.flat && f.level !== 'tidy') {
    var s = L('Pictures in the file: ' + f.pics + '. Made smaller: ' + (t.made || 0) + '.', 'Obrazy w pliku: ' + f.pics + '. Zmniejszone: ' + (t.made || 0) + '.');
    if (shape) s += ' ' + L('Left untouched because of their form (CMYK colours, black-and-white scans, JPEG 2000, a colour palette and the like): ' + shape + '.', 'Zostawione bez zmian ze względu na postać (kolory CMYK, czarno-białe skany, JPEG 2000, paleta kolorów i podobne): ' + shape + '.');
    out.push({ text: s });
  }
  if (f.kept && f.kept.length) out.push({ bad: true, text: keptText(f.kept) });
  if (f.signed) out.push({ bad: true, text: L('The original is signed electronically. A changed copy cannot keep a signature, so the copy is not signed. Keep the original.', 'Oryginał jest podpisany elektronicznie. Zmieniona kopia nie może zachować podpisu, więc kopia nie jest podpisana. Zachowaj oryginał.') });
  return out;
}
/** Why a file could not be made smaller: where its weight is. */
function why(item) {
  var w = item.facts.weight, all = Math.max(1, item.file.size), share = function (n) { return Math.round(n / all * 100) + '%'; };
  var base = item.facts.flat && !(item.facts.kept && item.facts.kept.length) ? L('As pictures the pages would take more space than they do now.', 'Strony zamienione w obrazy zajęłyby więcej miejsca niż teraz.')
    : item.facts.level === 'tidy' ? L('Tidying up alone does not make this file smaller. Try a stronger setting.', 'Samo porządkowanie nie zmniejsza tego pliku. Spróbuj mocniejszego ustawienia.')
      : L('This file cannot be made smaller with these settings.', 'Tego pliku nie da się zmniejszyć przy tych ustawieniach.');
  return (item.facts.kept && item.facts.kept.length ? keptText(item.facts.kept) + ' ' : '') + base + ' ' + L('Pictures take ' + share(w.pics) + ' of it, fonts ' + share(w.fonts) + ', text, drawings and the rest ' + share(w.rest) + '. This tool changes only pictures and the structure.', 'Obrazy zajmują w nim ' + share(w.pics) + ', czcionki ' + share(w.fonts) + ', a tekst, rysunki i reszta ' + share(w.rest) + '. To narzędzie zmienia tylko obrazy i strukturę.');
}
function paintRow(item) {
  var row = item.row; if (!row) return;
  var info = [], extra = [];
  if (item.state === 'new') info.push(el('span', { class: 'hint', text: L('Waiting…', 'Czeka…') }));
  else if (item.state === 'working') info.push(el('span', { class: 'hint', text: L('Working: ', 'Pracuję: ') + (item.progress || '…') }));
  else if (item.state === 'stopped') info.push(el('span', { class: 'hint', text: L('Stopped.', 'Zatrzymane.') }));
  else if (item.state === 'bad') info.push(el('span', { class: 'bad', text: reason(item.error) }));
  else if (item.state === 'same') info.push(el('span', { class: 'was', text: size(item.file.size) + ' · ' }), el('span', { class: 'bad', text: why(item) }));
  else {
    info.push(el('span', { class: 'was', text: size(item.file.size) }), el('span', { 'aria-hidden': 'true', text: ' → ' }), el('span', { class: 'sr', text: L(' becomes ', ' zamienia się w ') }),
      el('b', { text: size(item.out.size) }), ' ', el('span', { class: 'gain', text: '−' + pct(item.out.size, item.file.size) + '%' }));
    notes(item).forEach(function (n) { extra.push(el('span', { class: (n.bad ? 'bad' : 'hint') + ' note', text: n.text })); });
  }
  item.eye = item.state === 'done' ? el('button', { class: 'btn quiet', type: 'button', 'aria-pressed': String(S.sel === item), 'aria-label': L('Compare before and after: ', 'Porównaj przed i po: ') + item.file.name, onclick: function () { S.sel = item; S.page = 1; showCompare().then(function () { ui.compare.scrollIntoView({ block: 'nearest' }); }); } }, icon('eye'), L('Compare', 'Porównaj')) : null;
  row.replaceChildren(
    el('div', { class: 'row-text' }, el('strong', { class: 'fname', text: item.file.name }), el('div', { class: 'row-info' }, info, extra)),
    el('div', { class: 'row-acts' },
      item.state === 'done' ? el('button', { class: 'btn quiet', type: 'button', 'aria-label': L('Save the smaller copy: ', 'Zapisz mniejszą kopię: ') + item.name, onclick: function () { download(item.out, item.name); } }, icon('save'), L('Save', 'Zapisz')) : null,
      item.eye,
      el('button', { class: 'ib', type: 'button', title: L('Take off the list', 'Zdejmij z listy'), 'aria-label': L('Take off the list: ', 'Zdejmij z listy: ') + item.file.name, onclick: function () { remove(item); } }, icon('close'))));
}
function remove(item) {
  var i = S.items.indexOf(item); if (i < 0) return;
  if (job && job.item === item) job.stop = true;
  item.state = 'gone'; item.out = null; S.items.splice(i, 1); item.row.remove(); item.row = null;
  if (S.sel === item) { S.sel = S.items.find(function (x) { return x.state === 'done'; }) || null; S.page = 1; showCompare(); }
  S.zipError = ''; S.over = 0;
  nameAll(); paintSum();
  var next = S.items[Math.min(i, S.items.length - 1)];
  if (next && next.row) next.row.querySelector('.ib').focus(); else ui.pick.focus();
}
function paintSum() {
  var all = S.items.length, done = S.items.filter(function (it) { return it.state === 'done'; });
  var left = S.items.filter(function (it) { return it.state === 'new' || it.state === 'working'; }).length;
  var stopped = S.items.some(function (it) { return it.state === 'stopped'; }), failed = all - done.length - left;
  ui.empty.hidden = all > 0; ui.listBox.hidden = !all;
  ui.bar.hidden = !left; ui.bar.max = all || 1; ui.bar.value = all - left + (job ? job.part : 0);
  var before = done.reduce(function (s, it) { return s + it.file.size; }, 0), after = done.reduce(function (s, it) { return s + it.out.size; }, 0);
  var text = '';
  if (left) text = L('Working: ' + (all - left) + ' of ' + all + ' done.', 'Pracuję: gotowe ' + (all - left) + ' z ' + all + '.');
  else if (done.length) text = L('Done. Smaller copies: ' + done.length + '. Together ' + size(before) + ' became ' + size(after) + '.', 'Gotowe. Mniejsze kopie: ' + done.length + '. Razem z ' + size(before) + ' zrobiło się ' + size(after) + '.') + (failed ? ' ' + L('Without a copy: ' + failed + '.', 'Bez kopii: ' + failed + '.') : '');
  else if (all && !stopped) text = L('No file could be made smaller. The reasons are on the list.', 'Żadnego pliku nie udało się zmniejszyć. Powody są na liście.');
  ui.sumLive.textContent = left ? '' : text;
  ui.sum.textContent = text;
  ui.saveAll.hidden = !done.length; ui.saveAll.disabled = !!left;
  ui.saveAll.replaceChildren(icon('save'), done.length === 1 ? L('Save the smaller copy', 'Zapisz mniejszą kopię') : L('Save all copies as one ZIP file', 'Zapisz wszystkie kopie w jednym pliku ZIP'));
  ui.stop.hidden = !left; ui.again.hidden = !!left || !stopped;
  ui.clear.hidden = !all;
  ui.over.textContent = S.over ? L('The list takes ' + MOST.files + ' files at most. Left out: ' + S.over + '.', 'Lista mieści najwyżej ' + MOST.files + ' plików. Pominięte: ' + S.over + '.') : '';
  ui.zipError.textContent = S.zipError;
  var lv = LEVELS[S.level];
  ui.levelHint.textContent = S.flat ? L('Each page is drawn as one picture with ' + (lv || LEVELS.light).dpi + ' dots per inch.', 'Każda strona jest rysowana jako jeden obraz o ' + (lv || LEVELS.light).dpi + ' punktach na cal.')
    : !lv ? L('Pictures are not touched and nothing you can see changes. The file is only put in order: leftovers of earlier saves go away, repeated parts are stored once, everything is packed tightly.', 'Obrazy zostają nietknięte i nic widocznego się nie zmienia. Plik jest tylko porządkowany: znikają resztki po wcześniejszych zapisach, powtórzone części są zapisane raz, wszystko jest ciasno spakowane.')
      : L('Pictures bigger than needed are scaled down to ' + lv.dpi + ' dots per inch and saved as JPEG with quality ' + Math.round(lv.q * 100) + '. ', 'Obrazy większe, niż trzeba, są zmniejszane do ' + lv.dpi + ' punktów na cal i zapisywane jako JPEG z jakością ' + Math.round(lv.q * 100) + '. ')
        + { light: L('Good for printing.', 'Dobre do druku.'), medium: L('Good for reading on a screen and for everyday printing.', 'Dobre do czytania na ekranie i do zwykłego druku.'), strong: L('For e-mail and forms with a size limit. Small print in scans can get hard to read.', 'Do maila i formularzy z limitem rozmiaru. Drobny druk na skanach może być trudny do odczytania.') }[S.level];
}
function paintAll() {
  S.items.forEach(function (it) {
    if (!it.row) { it.row = el('li', { class: 'file' }); ui.list.appendChild(it.row); }
    paintRow(it);
  });
  paintSum();
}

function draw(body) {
  S.items.forEach(function (it) { it.row = null; it.eye = null; });
  S.zipError = ''; ui = {}; view.turn++; closeView();
  // the sentence from the shared part is not true for this tool: it carries two libraries
  var sheet = root.querySelector('dialog.about'), old = L('It uses no code from other projects.', 'Nie ma w nim kodu z innych projektów.');
  Array.prototype.forEach.call(sheet.querySelectorAll('p'), function (p) {
    if (p.textContent.indexOf(old) >= 0) p.textContent = L('This file is its own source code: open it in a text editor. The code of the tool itself is not squeezed or hidden. Two libraries from other projects are inside, in readable form: PDF.js and pdf-lib. What was changed in them is written in the licence text below, next to their licences. Two small picture decoders are inside as ready programs (WebAssembly); the licence text says where their source code is.', 'Ten plik jest swoim własnym kodem źródłowym: otwórz go w edytorze tekstu. Kod samego narzędzia nie jest ściśnięty ani ukryty. W środku są dwie biblioteki z innych projektów, w czytelnej postaci: PDF.js i pdf-lib. Co w nich zmieniono, jest zapisane w tekście licencji poniżej, razem z ich licencjami. Dwa małe dekodery obrazów są w środku jako gotowe programy (WebAssembly); tekst licencji mówi, gdzie jest ich kod źródłowy.');
  });

  ui.input = el('input', { type: 'file', class: 'sr', id: 'files', accept: '.pdf,application/pdf', multiple: true, tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { addFiles(e.target.files); e.target.value = ''; } });
  var pick = function (cls, label) { return el('button', { class: cls, type: 'button', onclick: function () { ui.input.click(); } }, icon('files'), label); };
  ui.pick = pick('btn big', L('Choose PDF files', 'Wybierz pliki PDF'));
  ui.more = pick('btn quiet', L('Add more files', 'Dodaj kolejne pliki'));
  ui.empty = el('div', { class: 'dropzone' },
    el('p', { class: 'lead', text: L('Make your PDF files smaller', 'Zmniejsz swoje pliki PDF') }),
    ui.pick,
    el('p', { class: 'hint', text: L('You can also drag files here. Text, links and form fields stay as they are. The files stay on your device.', 'Możesz też przeciągnąć tu pliki. Tekst, odnośniki i pola formularzy zostają bez zmian. Pliki zostają na Twoim urządzeniu.') }));
  ui.list = el('ul', { class: 'files' });
  ui.bar = el('progress', { hidden: true, 'aria-label': L('Progress', 'Postęp') });
  ui.sum = el('p', { class: 'sum' });
  ui.sumLive = el('p', { class: 'sr', role: 'status' });
  ui.saveAll = el('button', { class: 'btn big', type: 'button', hidden: true, onclick: function () {
    var done = S.items.filter(function (it) { return it.state === 'done'; });
    if (done.length === 1) download(done[0].out, done[0].name); else zipAll();
  } });
  ui.stop = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: stopAll }, icon('stop'), L('Stop', 'Zatrzymaj'));
  ui.again = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: redo }, icon('again'), L('Start again', 'Zacznij od nowa'));
  ui.clear = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: function () {
    if (job) job.stop = true;
    S.items.forEach(function (it) { it.state = 'gone'; it.out = null; }); S.items = []; S.over = 0; S.zipError = ''; S.sel = null; ui.list.replaceChildren(); paintSum(); showCompare(); ui.pick.focus();
  } }, icon('bin'), L('Clear the list', 'Wyczyść listę'));
  ui.over = el('p', { class: 'msg bad', role: 'status' });
  ui.zipError = el('p', { class: 'msg bad', role: 'alert' });
  ui.listBox = el('div', { class: 'listbox', hidden: true }, ui.list, ui.bar, ui.sum, ui.sumLive, ui.over, ui.zipError, el('div', { class: 'row' }, ui.saveAll, ui.stop, ui.again, ui.more, ui.clear));

  var zone = el('section', { class: 'card work', 'aria-label': L('Files', 'Pliki') }, ui.input, ui.empty, ui.listBox);
  var depth = 0;
  zone.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; zone.classList.add('over'); });
  zone.addEventListener('dragover', function (e) { e.preventDefault(); });
  zone.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; zone.classList.remove('over'); } });
  zone.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; zone.classList.remove('over'); addFiles(e.dataTransfer && e.dataTransfer.files); });

  var names = { tidy: L('Only tidy up', 'Tylko uporządkuj'), light: L('A little', 'Trochę'), medium: L('Medium', 'Średnio'), strong: L('A lot', 'Mocno') };
  ui.levelHint = el('p', { class: 'hint' });
  var level = el('fieldset', { class: 'seg' }, el('legend', { text: L('How much to shrink the pictures', 'Jak mocno zmniejszyć obrazy') }), ORDER.map(function (v) {
    return el('label', null, el('input', { type: 'radio', name: 'level', value: v, checked: S.level === v, onchange: function () { S.level = v; paintSum(); if (S.items.length) redo(); } }), el('span', { text: names[v] }));
  }));
  var flat = el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'flat', checked: S.flat, onchange: function (e) { S.flat = e.target.checked; paintSum(); if (S.items.length) redo(); } }), el('span', { text: L('Turn every page into a picture', 'Zamień każdą stronę w obraz') }));

  ui.paneA = el('div', { class: 'pane', tabindex: '0' }); ui.paneB = el('div', { class: 'pane', tabindex: '0' });
  // in the close view both sides move together
  var tie = function (a, b) { a.addEventListener('scroll', function () { if (Math.abs(b.scrollLeft - a.scrollLeft) > 1) b.scrollLeft = a.scrollLeft; if (Math.abs(b.scrollTop - a.scrollTop) > 1) b.scrollTop = a.scrollTop; }); };
  tie(ui.paneA, ui.paneB); tie(ui.paneB, ui.paneA);
  ui.capA = el('p', { class: 'cap' }); ui.capB = el('p', { class: 'cap' });
  ui.pageNo = el('p', { class: 'pageno', role: 'status' });
  ui.prev = el('button', { class: 'ib', type: 'button', title: L('Earlier page', 'Wcześniejsza strona'), 'aria-label': L('Earlier page', 'Wcześniejsza strona'), onclick: function () { S.page--; showCompare(); } }, icon('earlier'));
  ui.next = el('button', { class: 'ib', type: 'button', title: L('Next page', 'Następna strona'), 'aria-label': L('Next page', 'Następna strona'), onclick: function () { S.page++; showCompare(); } }, icon('later'));
  ui.compareName = el('p', { class: 'hint fname' });
  var closer = el('fieldset', { class: 'seg' }, el('legend', { class: 'sr', text: L('How close to look', 'Jak blisko patrzeć') }),
    [[false, L('Whole page', 'Cała strona')], [true, L('Up close', 'Z bliska')]].map(function (c) { return el('label', null, el('input', { type: 'radio', name: 'close', checked: S.close === c[0], onchange: function () { S.close = c[0]; showCompare(); } }), el('span', { text: c[1] })); }));
  ui.compare = el('section', { class: 'card compare', hidden: true, 'aria-label': L('Before and after', 'Przed i po') },
    el('div', { class: 'row' }, el('h2', { text: L('Before and after', 'Przed i po') }), ui.compareName),
    el('div', { class: 'row' }, ui.prev, ui.pageNo, ui.next, closer),
    el('div', { class: 'sides' }, el('div', { class: 'side' }, ui.capA, ui.paneA), el('div', { class: 'side' }, ui.capB, ui.paneB)),
    el('p', { class: 'hint', text: L('Both sides are drawn by this tool with the fonts of your device, so letters can look a little different than in your PDF program. Look at the pictures: that is what changes.', 'Obie strony rysuje to narzędzie czcionkami Twojego urządzenia, więc litery mogą wyglądać trochę inaczej niż w Twoim programie do PDF. Patrz na obrazy: to one się zmieniają.') }));

  body.appendChild(el('div', { class: 'cols' }, zone,
    el('section', { class: 'card opts', 'aria-label': L('Settings', 'Ustawienia') },
      level, ui.levelHint,
      el('div', null, flat, el('p', { class: 'hint', text: L('The last resort, for files that will not get smaller any other way. The text can then no longer be selected, searched or read aloud, and links, bookmarks and form fields are lost.', 'Ostateczność, dla plików, których nie da się zmniejszyć inaczej. Tekstu nie da się wtedy zaznaczać, wyszukiwać ani odczytać na głos, a odnośniki, zakładki i pola formularzy przepadają.') })),
      el('p', { class: 'hint', text: L('The original is only read and stays as it was. A copy that would not be smaller is not made.', 'Oryginał jest tylko czytany i zostaje bez zmian. Kopia, która nie byłaby mniejsza, nie powstaje.') }))));
  body.appendChild(ui.compare);
  paintAll(); showCompare();
}

/* A file dropped beside the sheet must not make the browser leave the tool and open the file instead */
window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Slim'; },
  /** The sign of this tool: a wide sheet and its slim copy. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('rect', { x: 2.5, y: 3.5, width: 18, height: 25, rx: 2, fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('rect', { x: 17.5, y: 11.5, width: 12, height: 17, rx: 2, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('path', { d: 'M6.5 9.5h7M6.5 14h7', fill: 'none', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  },
  about: function () {
    return {
      does: [
        L('Makes PDF files smaller. Pictures inside the file that are bigger than needed are scaled down and saved again; the structure of the file is put in order. Pages are not turned into pictures, so text, links, bookmarks and form fields stay as they are.', 'Zmniejsza pliki PDF. Obrazy w środku pliku, które są większe, niż trzeba, są zmniejszane i zapisywane od nowa, a struktura pliku jest porządkowana. Strony nie są zamieniane w obrazy, więc tekst, odnośniki, zakładki i pola formularzy zostają bez zmian.'),
        L('You see the size before and after, and each page before and after, side by side. When a file cannot be made smaller, the tool says so and makes no copy.', 'Widzisz rozmiar przed i po oraz każdą stronę przed i po, obok siebie. Gdy pliku nie da się zmniejszyć, narzędzie to mówi i nie robi kopii.')
      ],
      data: [
        L('The files are read and rewritten by your own browser, on your device. They are not sent anywhere. Close the tab and nothing is left.', 'Pliki czyta i zapisuje od nowa Twoja przeglądarka, na Twoim urządzeniu. Nie są nigdzie wysyłane. Gdy zamkniesz kartę, nic po nich nie zostaje.'),
        L('The originals are only read. The copies get new names, so they do not replace the originals.', 'Oryginały są tylko czytane. Kopie dostają nowe nazwy, więc nie zastępują oryginałów.'),
        L('The copy keeps the title, author and other data that describe the file. What is no longer used is gone from it: earlier states of the file left by saving in place, small previews of pages, and private notes of the program that made the file (they let that program edit the file more easily).', 'Kopia zachowuje tytuł, autora i inne dane opisujące plik. Znika z niej to, co nie jest już używane: wcześniejsze stany pliku pozostawione przez zapisywanie w miejscu, małe podglądy stron i prywatne notatki programu, który plik zrobił (dzięki nim ten program łatwiej plik edytuje).')
      ],
      cannot: [
        L('It does not read text from scans (OCR). A scan stays a picture: smaller, but still without text that could be searched.', 'Nie rozpoznaje tekstu na skanach (OCR). Skan zostaje obrazem: mniejszym, ale dalej bez tekstu, który dałoby się wyszukać.'),
        L('Pictures are saved again as JPEG, which loses a little quality every time. Make copies from the original, not from a copy.', 'Obrazy są zapisywane od nowa jako JPEG, a to za każdym razem odbiera trochę jakości. Rób kopie z oryginału, a nie z kopii.'),
        L('Some pictures are left exactly as they were: pictures in CMYK colours (for print shops), black-and-white scans, pictures saved as JPEG 2000 or JBIG2, pictures with a colour palette and a few rarer kinds. Changing them here could spoil their colours.', 'Część obrazów zostaje dokładnie taka, jak była: obrazy w kolorach CMYK (dla drukarni), czarno-białe skany, obrazy zapisane jako JPEG 2000 albo JBIG2, obrazy z paletą kolorów i kilka rzadszych rodzajów. Zmiana w tym narzędziu mogłaby zepsuć ich kolory.'),
        L('Fonts, text and drawings made of lines are not changed. A file that is heavy because of them will not get much smaller.', 'Czcionki, tekst i rysunki z linii nie są zmieniane. Plik, który jest ciężki z ich powodu, niewiele się zmniejszy.'),
        L('An electronic signature does not survive any change of a file. The copy of a signed file is not signed; the picture of the signature stays on the page.', 'Podpis elektroniczny nie przetrwa żadnej zmiany pliku. Kopia podpisanego pliku nie jest podpisana; obraz podpisu zostaje na stronie.'),
        L('It does not open files protected with a password and does not take protection off.', 'Nie otwiera plików zabezpieczonych hasłem i nie zdejmuje zabezpieczeń.'),
        L('“Turn every page into a picture” destroys text, links, bookmarks and form fields. Use it only when nothing else helps.', '„Zamień każdą stronę w obraz” niszczy tekst, odnośniki, zakładki i pola formularzy. Używaj tego tylko wtedy, gdy nic innego nie pomaga.'),
        L('Limits: ' + Math.round(MOST.file / 1e6) + ' MB per file, ' + MOST.pages + ' pages, ' + MOST.files + ' files on the list. Very large files may still not fit in the browser’s memory, above all on a phone.', 'Limity: ' + Math.round(MOST.file / 1e6) + ' MB na plik, ' + MOST.pages + ' stron, ' + MOST.files + ' plików na liście. Bardzo duże pliki mogą mimo to nie zmieścić się w pamięci przeglądarki, zwłaszcza na telefonie.'),
        L('“Before and after” is only a preview, drawn with the fonts of your device.', '„Przed i po” to tylko podgląd, rysowany czcionkami Twojego urządzenia.')
      ],
      rights: [
        L('Parts from other projects, inside this file with their licences: PDF.js by Mozilla and contributors (Apache License 2.0), with the OpenJPEG and JBIG2 picture decoders; pdf-lib (MIT License), which carries smaller libraries of its own. Source code: https://github.com/mozilla/pdf.js and https://github.com/Hopding/pdf-lib', 'Części z innych projektów, w tym pliku razem z licencjami: PDF.js Mozilli i współautorów (Apache License 2.0), z dekoderami obrazów OpenJPEG i JBIG2; pdf-lib (MIT License), która niesie w sobie mniejsze biblioteki. Kod źródłowy: https://github.com/mozilla/pdf.js i https://github.com/Hopding/pdf-lib'),
        L('PDF, JPEG, JPEG 2000, JBIG2 and ZIP are names of file formats. They are used here only to say what the tool works with. This tool is not connected with their makers.', 'PDF, JPEG, JPEG 2000, JBIG2 i ZIP to nazwy formatów plików. Służą tu tylko do tego, żeby powiedzieć, z czym narzędzie działa. Narzędzie nie jest związane z ich twórcami.')
      ]
    };
  },
  draw: draw
});
