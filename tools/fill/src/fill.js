/* ---------------------------------------------------------------------------
   Handy Fill.
   A Word template with fields like {{NAME}} and a spreadsheet give one document for each row.

   One library from another project writes the PDF files: pdf-lib (MIT). Four families of open fonts
   (SIL OFL 1.1) are inside too. Everything else is written here. A DOCX file and an XLSX file are ZIP archives with XML
   files: the archive is read and written by ../kit/zip.js, the XML is read by this file's own
   small readers, after the public descriptions of the formats (ECMA-376, Office Open XML).
   The parts of the template that have no fields are copied into every document as they are.
   The files are only read. They are never changed.
   --------------------------------------------------------------------------- */

var PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) && Math.min(screen.width, screen.height) < 820;
var MOST = { template: 60e6, data: 60e6, xml: PHONE ? 60e6 : 150e6, cells: PHONE ? 4e5 : 2e6, rows: 5000, cols: 300, fields: 400, out: PHONE ? 300e6 : 1500e6, value: 20000 };

var S = { tpl: null, tplError: '', data: null, dataError: '', sheet: 0, map: {}, row: 0, pattern: '', patternTouched: false, dates: 'auto', decimal: '', from: '', to: '', busy: false, stop: false, done: 0, out: null, outError: '', format: 'docx', flat: true };
var ui = {};
var makeTurn = 0, makeJob = null;
function forgetOutput() { makeTurn++; S.out = null; S.outError = ''; }
/** Freeze formatted cell texts before the first await. Loaded templates are read-only; a new file replaces the whole object. */
function makeSnapshot() {
  var t = table(), copy = Object.assign({}, S), rows = t.rows.map(function (row) {
    var out = []; t.cols.forEach(function (c) { out[c.at] = String(t.textOf(row[c.at])); }); return out;
  });
  copy.map = Object.assign({}, S.map);
  copy.data = { table: { cols: t.cols.map(function (c) { return Object.assign({}, c); }), rows: rows, nums: t.nums.slice(), textOf: function (v) { return v === undefined ? '' : v; } } };
  copy.odd = {}; copy.zipSuffix = L('-documents.zip', '-dokumenty.zip'); copy.when = new Date();
  return copy;
}

function fail(code) { var e = new Error(code); e.code = code; return e; }
function utf8(b) { return new TextDecoder('utf-8').decode(b); }
function unxml(t) { return t.indexOf('&') < 0 ? t : t.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, e) { return e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(Math.min(0x10FFFF, e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) || 32); }); }
/** Text that is safe inside XML: the three signs with a meaning are written out, signs XML does not allow are dropped. */
function xml(t) { return String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g, function (m) { return m.length > 1 ? m[0] : ''; }).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
/** Names compared without regard to capitals, accents, spaces and dashes: "Imię i nazwisko" is "IMIE_I_NAZWISKO". */
function plainName(t) { return String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

ICONS.next = 'M8 5l5 5-5 5';
ICONS.prev = 'M12 5l-5 5 5 5';
ICONS.down = 'M5 8l5 5 5-5';
ICONS.warn = 'M10 3.5L2.8 16h14.4zM10 8.5v3.5M10 14.2v.1';

/* ---- the template: a DOCX file ---- */

var FIELD = /\{\{([^{}\r\n]{1,200})\}\}/g;
/** The parts of a Word document that hold text a reader sees. */
function textParts(list) { return list.filter(function (e) { return /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(e.name); }); }
function partKind(name) { return /header/.test(name) ? 'header' : /footer/.test(name) ? 'footer' : /notes/.test(name) ? 'notes' : 'body'; }

/** Cuts one XML part into paragraphs and pieces of text. Word often splits one field into several pieces (when a part of it was typed
 *  or corrected later), so fields are looked for in the joined text of a whole paragraph, not in single pieces.
 *  Returns { chunks, paras }: chunks are strings (XML copied as it is) and nodes { text, para }; a paragraph inside a text box counts on its own. */
function cutPart(source) {
  var chunks = [], paras = [], stack = [], last = 0, m;
  var re = /<w:p(?=[\s>\/])[^>]*>|<\/w:p>|<w:t(?=[\s>\/])([^>]*)>([^<]*)<\/w:t>/g;
  var loose = null;
  while ((m = re.exec(source))) {
    var s = m[0];
    if (s[1] === '/') { stack.pop(); continue; }
    if (s[3] === 'p') {
      if (s[s.length - 2] === '/') continue;                              // an empty paragraph
      paras.push({ nodes: [], fields: [] }); stack.push(paras.length - 1);
      if (stack.length > 200) throw fail('broken');
      continue;
    }
    var para;
    if (stack.length) para = paras[stack[stack.length - 1]];
    else { if (!loose) { loose = { nodes: [], fields: [] }; paras.push(loose); } para = loose; }
    chunks.push(source.slice(last, m.index));
    var node = { text: unxml(m[2]), para: para };
    para.nodes.push(node); chunks.push(node);
    last = m.index + s.length;
  }
  chunks.push(source.slice(last));
  paras = paras.filter(function (p) { return p.nodes.length; });
  paras.forEach(function (p) {
    p.text = p.nodes.map(function (n) { return n.text; }).join('');
    var f; FIELD.lastIndex = 0;
    while ((f = FIELD.exec(p.text))) { var name = f[1].trim(); if (name) p.fields.push({ name: name, from: f.index, to: f.index + f[0].length }); }
    p.open = (p.text.replace(FIELD, '').match(/\{\{/g) || []).length;
  });
  return { chunks: chunks, paras: paras };
}

/** One text node as Word wants it: line breaks and tabs in a value become real breaks and tabs. */
function nodeXml(text) {
  if (!/[\n\t]/.test(text)) return '<w:t xml:space="preserve">' + xml(text) + '</w:t>';
  return text.split(/(\n|\t)/).map(function (bit) { return bit === '\n' ? '<w:br/>' : bit === '\t' ? '<w:tab/>' : bit ? '<w:t xml:space="preserve">' + xml(bit) + '</w:t>' : ''; }).join('');
}
/** The texts of the pieces of one paragraph after the fields were swapped for values. `value(name)` gives the text, or null to leave the field as it stands. */
function fillPara(p, value, marks) {
  var texts = p.nodes.map(function (n) { return n.text; });
  var starts = [], at = 0;
  p.nodes.forEach(function (n) { starts.push(at); at += n.text.length; });
  for (var i = p.fields.length - 1; i >= 0; i--) {
    var f = p.fields[i], v = value(f.name);
    if (v === null) continue;
    if (marks) v = '\u0001' + v + '\u0002';
    // the field can lie across several pieces: the value goes into the piece where the field starts, the rest of the field is cut out of the others
    for (var k = p.nodes.length - 1; k >= 0; k--) {
      var a = Math.max(f.from, starts[k]) - starts[k], b = Math.min(f.to, starts[k] + p.nodes[k].text.length) - starts[k];
      if (b <= a && !(f.from >= starts[k] && f.from < starts[k] + p.nodes[k].text.length)) continue;
      var first = f.from >= starts[k] && f.from < starts[k] + Math.max(1, p.nodes[k].text.length);
      texts[k] = texts[k].slice(0, a) + (first ? v : '') + texts[k].slice(Math.max(a, b));
    }
  }
  return texts;
}
/** One part of the document for one row. */
function fillPart(part, value) {
  var done = new Map(), out = [];
  for (var i = 0; i < part.chunks.length; i++) {
    var c = part.chunks[i];
    if (typeof c === 'string') { out.push(c); continue; }
    if (!c.para.fields.length) { out.push('<w:t xml:space="preserve">' + xml(c.text) + '</w:t>'); continue; }
    var texts = done.get(c.para);
    if (!texts) { texts = fillPara(c.para, value, false); done.set(c.para, texts); }
    out.push(nodeXml(texts[c.para.nodes.indexOf(c)]));
  }
  return out.join('');
}

async function readTemplate(file) {
  if (!file.size) throw fail('empty');
  if (file.size > MOST.template) throw fail('huge');
  var bytes = new Uint8Array(await file.arrayBuffer());
  if (isPdf(bytes)) return readPdfTemplate(file, bytes);
  if (bytes[0] === 0xD0 && bytes[1] === 0xCF) throw fail('olddoc');
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4B)) throw fail('notdocx');
  var list = zipList(bytes), by = {};
  list.forEach(function (e) { if (!by[e.name]) by[e.name] = e; });
  if (!by['word/document.xml']) throw fail(by['xl/workbook.xml'] ? 'swapped' : 'notdocx');
  var parts = [], names = [], seen = {}, open = 0, where = {};
  var tp = textParts(list);
  for (var i = 0; i < tp.length; i++) {
    var text = utf8(await zipBytes(bytes, tp[i], MOST.xml));
    if (/<!DOCTYPE|<!ENTITY/i.test(text.slice(0, 4096))) throw fail('broken');
    var cut = cutPart(text), has = false;
    cut.paras.forEach(function (p) {
      open += p.open;
      p.fields.forEach(function (f) { has = true; if (!seen[f.name]) { seen[f.name] = { name: f.name, count: 0, where: {} }; names.push(seen[f.name]); } seen[f.name].count++; seen[f.name].where[partKind(tp[i].name)] = true; });
    });
    where[tp[i].name] = cut;
    if (has) parts.push({ entry: tp[i], cut: cut });
    await pause();
  }
  if (names.length > MOST.fields) throw fail('manyfields');
  var types = by['[Content_Types].xml'] ? utf8(await zipBytes(bytes, by['[Content_Types].xml'], 4e6)) : '';
  var stem = (file.name || 'document').replace(/\.[A-Za-z0-9]{1,5}$/, ''), macro = /macroEnabled/i.test(types);
  return { kind: 'docx', name: file.name, stem: stem, ext: macro ? '.docm' : '.docx', size: file.size, bytes: bytes, list: list, parts: parts, fields: names, open: open, body: where['word/document.xml'], types: types, typesEntry: by['[Content_Types].xml'] };
}

/** An exact copy of this tool with its block of fonts. It stands in for the simpler one from the shared kit. */
function saveTool() {
  var parts = [SHELL[0]];
  META.blocks.forEach(function (id, i) { parts.push(raw(id), SHELL[i + 1]); });
  download(new Blob(parts, { type: 'text/html;charset=utf-8' }), TOOL.name().toLowerCase().replace(' ', '-') + '-' + TOOL.version + '.html');
  toast(L('Saved a clean copy of this tool. It works from your disk, without the internet.', 'Zapisano czystą kopię narzędzia. Działa z dysku, bez internetu.'));
}

/* ---- the template: a PDF with a form ---- */

function isPdf(b) { for (var i = 0; i < Math.min(1024, b.length - 4); i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46) return true; return false; }
/** The fields of a form that can take a value. Buttons and places for a signature are left out. */
function pdfFields(form) {
  var out = [];
  form.getFields().forEach(function (f) {
    var kind = f instanceof PDFLib.PDFTextField ? 'text' : f instanceof PDFLib.PDFCheckBox ? 'check' : f instanceof PDFLib.PDFRadioGroup ? 'radio' : f instanceof PDFLib.PDFDropdown ? 'list' : f instanceof PDFLib.PDFOptionList ? 'list' : '';
    if (kind) out.push({ field: f, kind: kind, name: f.getName() });
  });
  return out;
}
async function readPdfTemplate(file, bytes) {
  var doc, all, names = [], pages;
  try { doc = await pdfOpen(bytes); } catch (e) { throw fail(e && e.code === 'locked' ? 'locked' : 'brokenpdf'); }
  try { pages = doc.getPages(); all = pdfFields(doc.getForm()); } catch (e) { throw fail('brokenpdf'); }
  all.forEach(function (f) {
    var o = { name: f.name, count: 1, where: {}, kind: f.kind };
    if (f.kind === 'radio' || f.kind === 'list') o.options = f.field.getOptions();
    if (f.kind === 'text') { o.max = f.field.getMaxLength(); }
    names.push(o);
  });
  if (names.length > MOST.fields) throw fail('manyfields');
  return { kind: 'pdf', name: file.name, stem: (file.name || 'document').replace(/\.[A-Za-z0-9]{1,5}$/, ''), ext: '.pdf', types: '', size: file.size, bytes: bytes, pages: pages.length, parts: [], list: [], fields: names, open: 0, signed: pdfSigned(doc) };
}
/** Turns the fields into a plain part of the page: the look of each one is drawn where the field was, then the form itself goes away. */
function pdfFlat(doc) {
  var P = PDFLib, nums = function (a, or) { if (!(a instanceof P.PDFArray)) return or; var o = []; for (var i = 0; i < a.size(); i++) o.push(a.lookup(i, P.PDFNumber).asNumber()); return o; }, plan = [];
  doc.getPages().forEach(function (page) {
    var list = page.node.lookup(N('Annots')); if (!(list instanceof P.PDFArray)) return; var keep = [], draw = [];
    for (var i = 0; i < list.size(); i++) {
      var w = list.lookup(i); if (!(w instanceof P.PDFDict) || w.lookup(N('Subtype')) !== N('Widget')) { keep.push(list.get(i)); continue; }
      var flags = w.lookup(N('F')), ap = w.lookup(N('AP')), n = ap instanceof P.PDFDict ? ap.get(N('N')) : null, o = doc.context.lookup(n), at = nums(w.lookup(N('Rect')), null);
      if (o instanceof P.PDFDict) { n = o.get(w.lookup(N('AS')) || N('Off')); o = doc.context.lookup(n); }
      if (flags instanceof P.PDFNumber && flags.asNumber() & 34 || !(o instanceof P.PDFStream) || !(n instanceof P.PDFRef) || !at) continue;
      var b = nums(o.dict.lookup(N('BBox')), null), m = nums(o.dict.lookup(N('Matrix')), [1, 0, 0, 1, 0, 0]); if (!b) continue;
      var xs = [], ys = []; [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].forEach(function (q) { xs.push(q[0] * m[0] + q[1] * m[2] + m[4]); ys.push(q[0] * m[1] + q[1] * m[3] + m[5]); });
      var x = Math.min.apply(null, xs), y = Math.min.apply(null, ys), W = Math.max.apply(null, xs) - x, H = Math.max.apply(null, ys) - y, X = Math.min(at[0], at[2]), Y = Math.min(at[1], at[3]); if (!W || !H) continue;
      var sx = Math.abs(at[2] - at[0]) / W, sy = Math.abs(at[3] - at[1]) / H; o.dict.set(N('Type'), N('XObject')); o.dict.set(N('Subtype'), N('Form')); draw.push([n, sx, sy, X - x * sx, Y - y * sy]);
    }
    plan.push([page, keep, draw]);
  });
  plan.forEach(function (p) {
    p[2].forEach(function (d) { p[0].pushOperators(P.pushGraphicsState(), P.concatTransformationMatrix(d[1], 0, 0, d[2], d[3], d[4]), P.drawObject(p[0].node.newXObject('Flat', d[0])), P.popGraphicsState()); });
    if (p[1].length) p[0].node.set(N('Annots'), doc.context.obj(p[1])); else p[0].node.delete(N('Annots'));
  });
  doc.catalog.delete(N('AcroForm'));
}
var YES = /^(x|1|tak|t|yes|y|true|prawda|on|zaznaczone|checked|✓|✔|☑|☒)$/i;
/** One filled form. What did not fit goes to `odd` as texts for the user. */
async function fillPdf(tpl, value, row, odd, flat) {
  var doc = await pdfOpen(tpl.bytes), form = doc.getForm(), f0 = await fontLoad('sans'), font = fontInto(doc, f0);
  if (tpl.signed) pdfUnsign(doc); if (form.hasXFA()) form.deleteXFA();
  var note = function (kind, name) { (odd[kind] = odd[kind] || {})[name] = (odd[kind][name] || []).concat(row); };
  pdfFields(form).forEach(function (x) {
    var v = value(x.name), f = x.field; if (v === null) return;
    if (x.kind === 'text') {
      for (var i = 0; i < v.length; i++) if (v[i] !== '\n' && v[i] !== '\t' && f0.map[v.charCodeAt(i)] === undefined) { note('chars', x.name); break; }
      v = v.replace(/\t/g, ' '); if (!f.isMultiline()) v = v.replace(/\n/g, ' ');
      var most = f.getMaxLength(); if (most !== undefined && v.length > most) { if (f.isCombed()) { note('long', x.name); v = v.slice(0, most); } else f.removeMaxLength(); }
      if (f.isRichFormatted()) f.disableRichFormatting();
      f.setText(v); f.updateAppearances(font);
    } else if (x.kind === 'check') { if (YES.test(v.trim()) || plainName(v) && plainName(v) === plainName(nameOf(f.acroField.getOnValue()))) f.check(); else f.uncheck(); }
    else {
      var opts = f.getOptions(), hit = opts.filter(function (o) { return o.trim() === v.trim(); })[0], simple = plainName(v);
      if (hit === undefined && simple) { var matches = opts.filter(function (o) { return plainName(o) === simple; }); if (matches.length === 1) hit = matches[0]; }
      if (v.trim() === '') f.clear(); else if (hit !== undefined) f.select(hit); else if (x.kind === 'list' && f instanceof PDFLib.PDFDropdown && f.isEditable()) f.select(v); else { note('option', x.name); f.clear(); }
      if (x.kind === 'list') f.updateAppearances(font);
    }
  });
  if (flat === undefined ? S.flat : flat) {
    pdfFields(form).forEach(function (x) { if (x.kind === 'text' && !x.field.acroField.getWidgets().every(function (w) { return w.getAppearances(); })) x.field.updateAppearances(font); });
    try { pdfFlat(doc); } catch (e) { odd.flat = true; }
  }
  return pdfWrite(doc);
}

/* ---- a Word template written out as PDF ---- */

/** Everything about the template that is the same for each row. */
async function pdfKit(tpl) {
  if (tpl.kit) return tpl.kit;
  var by = {}, texts = {}, files = {}, changed = {}; tpl.list.forEach(function (e) { if (!by[e.name]) by[e.name] = e; }); tpl.parts.forEach(function (p) { changed[p.entry.name] = p; });
  var plain = async function (n) { if (texts[n] === undefined) { texts[n] = by[n] ? utf8(await zipBytes(tpl.bytes, by[n], MOST.xml)) : ''; if (/<!DOCTYPE|<!ENTITY/i.test(texts[n].slice(0, 4096))) throw fail('broken'); } return texts[n] || undefined; };
  tpl.kit = { read: await docRead(plain), src: function (value) { return { text: async function (n) { return changed[n] ? fillPart(changed[n].cut, value) : plain(n); }, bytes: async function (n) { if (files[n] === undefined) files[n] = by[n] ? await zipBytes(tpl.bytes, by[n], 60e6) : null; return files[n]; } }; } };
  return tpl.kit;
}
async function rowPdf(tpl, rowIndex, name, odd, state) {
  var value = function (n) { return valueOf(n, rowIndex, state); };
  if (tpl.kind === 'pdf') return fillPdf(tpl, value, rowNo(rowIndex, state), odd, state && state.flat);
  var kit = await pdfKit(tpl), got = await docToPdf(kit.src(value), kit.read, name.replace(/\.pdf$/, ''));
  got.notes.fonts.forEach(function (f) { (odd.fonts = odd.fonts || {})[f] = true; }); got.notes.chars.forEach(function (f) { (odd.signs = odd.signs || {})[f] = true; }); got.notes.other.forEach(function (f) { odd[f] = true; });
  return got.bytes;
}
/** What is different in the PDF than in the template, in words. */
function oddTexts(odd) {
  var out = [], list = function (o) { return Object.keys(o).slice(0, 12).join(', '); }, rows = function (o) { return Object.keys(o).map(function (n) { var r = o[n]; return n + ' (' + L(plural(r.length, 'row ', 'rows '), plural(r.length, 'wiersz ', 'wiersze ', 'wiersze ')) + r.slice(0, 8).join(', ') + (r.length > 8 ? '…' : '') + ')'; }).join('; '); };
  if (odd.cut) {
    var cells = Object.keys(odd.cut);
    out.push(L('Values cut to ' + MOST.value + ' characters: ' + cells.length + '. Column and row: ', 'Wartości ucięte do ' + MOST.value + ' znaków: ' + cells.length + '. Kolumna i wiersz: ') + cells.slice(0, 20).map(function (k) { return odd.cut[k]; }).join('; ') + (cells.length > 20 ? '; …' : '.'));
  }
  if (odd.long) out.push(L('Cut, because the field has a limit of characters: ', 'Ucięte, bo pole ma limit znaków: ') + rows(odd.long) + '.');
  if (odd.option) out.push(L('Left empty, because the field has no such choice: ', 'Zostawione puste, bo pole nie ma takiej opcji: ') + rows(odd.option) + '.');
  if (odd.chars) out.push(L('Some signs could not be written: ', 'Niektórych znaków nie dało się zapisać: ') + rows(odd.chars) + '.');
  if (odd.flat) out.push(L('The form could not be turned into plain pages, so its fields can still be edited.', 'Formularza nie dało się zamienić na zwykłe strony, więc jego pola dalej można zmieniać.'));
  if (odd.fonts) out.push(L('Fonts the tool does not have were swapped for similar ones, so lines may break in other places: ', 'Czcionki, których narzędzie nie ma, zostały zamienione na podobne, więc wiersze mogą się łamać w innych miejscach: ') + list(odd.fonts) + '.');
  if (odd.signs) out.push(L('Signs replaced with an empty square: ', 'Znaki zamienione na pusty kwadrat: ') + list(odd.signs) + '.');
  if (odd.image) out.push(L('A picture in a format other than PNG or JPEG was left out. A frame marks its place.', 'Obraz w formacie innym niż PNG lub JPEG został pominięty. Jego miejsce oznacza ramka.'));
  if (odd.drawing) out.push(L('Some drawings (charts, diagrams, shapes, frames of a page) are missing or simplified.', 'Niektórych rysunków (wykresów, diagramów, kształtów, ramek strony) brakuje albo są uproszczone.'));
  if (odd.math) out.push(L('Formulas are written as one line of plain text.', 'Wzory matematyczne są zapisane jako jedna linia zwykłego tekstu.'));
  if (odd.notes) out.push(L('Footnotes are at the end of the document, not at the bottom of the page.', 'Przypisy są na końcu dokumentu, a nie na dole strony.'));
  if (odd.columns) out.push(L('Text in columns may be split between them differently.', 'Tekst w kolumnach może być podzielony między nie inaczej.'));
  if (odd.wrap) out.push(L('Text may flow around pictures and tables differently.', 'Tekst może inaczej opływać obrazy i tabele.'));
  if (odd.tight) out.push(L('Text did not fit in a box, a table row of a fixed height, or on a page.', 'Tekst nie zmieścił się w polu, w wierszu tabeli o stałej wysokości albo na stronie.'));
  return out;
}

/* ---- the data: XLSX ---- */

var MONTHS_LONG = { en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], pl: ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'] };
var MONTHS_NAME = { en: MONTHS_LONG.en, pl: ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'] };
var DAYS = { en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], pl: ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'] };
/** Number formats that every spreadsheet knows by number alone. Those marked 'sys' follow the settings of the computer, so there is no one right text for them. */
var BUILTIN = { 0: '', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'sys:date', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'sys:datetime', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '0.00E+00', 49: '@' };
for (var bi = 27; bi <= 36; bi++) BUILTIN[bi] = 'sys:date';
for (bi = 50; bi <= 58; bi++) BUILTIN[bi] = 'sys:date';

/** The part of a format code that is used for positive numbers, without colours and conditions, with the texts in quotes marked. */
function codeTokens(code) {
  var first = '', inQ = false;
  for (var i = 0; i < code.length; i++) { var c = code[i]; if (c === '"') inQ = !inQ; if (c === ';' && !inQ) break; first += c; }
  var out = [], m, re = /"([^"]*)"|\\(.)|\[\$([^\]\-]*)(?:-[0-9A-Fa-f]+)?\]|\[[^\]]*\]|_.|\*.|(AM\/PM|A\/P)|([ymdhs]+)|(0|#|\?)|(.)/gi;
  while ((m = re.exec(first))) {
    if (m[1] !== undefined) out.push({ lit: m[1] });
    else if (m[2] !== undefined) out.push({ lit: m[2] });
    else if (m[3] !== undefined) out.push({ lit: m[3] });
    else if (m[4]) out.push({ ampm: true });
    else if (m[5]) out.push({ date: m[5].toLowerCase() });
    else if (m[6]) out.push({ digit: m[6] });
    else if (m[7] !== undefined) out.push({ ch: m[7] });
    else if (/^\[(h+|m+|s+)\]$/i.test(m[0])) out.push({ date: m[0].slice(1, -1).toLowerCase(), total: true });
  }
  return out;
}
function isDateCode(code) { return /^sys:/.test(code) || (code !== '' && code !== '@' && codeTokens(code).some(function (t) { return t.date; }) && !codeTokens(code).some(function (t) { return t.digit; })); }

function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
/** A day number of a spreadsheet as the parts of a date. Day 1 is 1 January 1900; the spreadsheet also counts 29 February 1900, a day that never was. */
function dateParts(serial, d1904) {
  var days = Math.floor(serial + 1e-9), frac = serial - days;
  if (d1904) days += 1462;
  if (days < 61) days += 1;                                                // steps over the day that never was
  var ms = Math.round(frac * 86400000);
  if (ms >= 86400000) { ms -= 86400000; days += 1; }
  var d = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(), H: Math.floor(ms / 3600000), M: Math.floor(ms / 60000) % 60, S: Math.floor(ms / 1000) % 60, frac: frac, whole: days };
}
function dateText(p, style, withTime, withSec) {
  var time = withTime ? ' ' + pad(p.H, 2) + ':' + pad(p.M, 2) + (withSec ? ':' + pad(p.S, 2) : '') : '';
  if (style === 'iso') return p.y + '-' + pad(p.m, 2) + '-' + pad(p.d, 2) + time;
  if (style === 'mdy') return pad(p.m, 2) + '/' + pad(p.d, 2) + '/' + p.y + time;
  if (style === 'long') return p.d + ' ' + MONTHS_LONG[lang][p.m - 1] + ' ' + p.y + time;
  return pad(p.d, 2) + '.' + pad(p.m, 2) + '.' + p.y + time;
}
/** A date written the way its format code says. */
function dateByCode(serial, code, d1904) {
  var p = dateParts(serial, d1904), toks = codeTokens(code), ampm = toks.some(function (t) { return t.ampm; }), out = '';
  toks.forEach(function (t, i) {
    if (t.lit !== undefined) out += t.lit;
    else if (t.ch !== undefined) out += t.ch;
    else if (t.ampm) out += p.H < 12 ? 'AM' : 'PM';
    else if (t.date) {
      var k = t.date[0], n = t.date.length;
      if (t.total) { out += k === 'h' ? Math.floor(serial * 24 + 1e-9) : k === 'm' ? Math.floor(serial * 1440 + 1e-9) : Math.floor(serial * 86400 + 1e-9); return; }
      if (k === 'm') {
        // "m" means minutes right after hours or right before seconds, months everywhere else
        var prev = null, next = null, day = false, j;
        for (j = i - 1; j >= 0; j--) if (toks[j].date) { prev = toks[j].date[0]; day = prev === 'd' && toks[j].date.length <= 2; break; }
        for (j = i + 1; j < toks.length; j++) if (toks[j].date) { next = toks[j].date[0]; break; }
        if (n <= 2 && (prev === 'h' || next === 's')) { out += n === 2 ? pad(p.M, 2) : p.M; return; }
        out += n === 1 ? p.m : n === 2 ? pad(p.m, 2) : n === 3 ? MONTHS_NAME[lang][p.m - 1].slice(0, 3) : n === 5 ? MONTHS_NAME[lang][p.m - 1][0] : (day ? MONTHS_LONG : MONTHS_NAME)[lang][p.m - 1];      // after the number of the day Polish says "19 marca", not "19 marzec"
      } else if (k === 'y') out += n <= 2 ? pad(p.y % 100, 2) : p.y;
      else if (k === 'd') out += n === 1 ? p.d : n === 2 ? pad(p.d, 2) : n === 3 ? DAYS[lang][p.wd].slice(0, 3) : DAYS[lang][p.wd];
      else if (k === 'h') { var h = ampm ? (p.H % 12 || 12) : p.H; out += n === 1 ? h : pad(h, 2); }
      else if (k === 's') out += n === 1 ? p.S : pad(p.S, 2);
    }
  });
  return out;
}
/** A number written with the decimal sign and the grouping that people in the chosen language expect. */
function numberText(n, decimals, group, dec) {
  var neg = n < 0, s;
  if (decimals === null) { s = String(parseFloat(Math.abs(n).toPrecision(15))); if (/e/i.test(s)) s = Math.abs(n).toFixed(Math.min(20, Math.max(0, 15 - Math.floor(Math.log10(Math.abs(n)) + 1)))).replace(/\.?0+$/, ''); }
  else s = (Math.round(Math.abs(n) * Math.pow(10, decimals) + 1e-7) / Math.pow(10, decimals)).toFixed(decimals);
  var parts = s.split('.'), whole = parts[0];
  if (group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, dec === ',' ? '\u00A0' : ',');
  var text = whole + (parts[1] ? dec + parts[1] : '');
  return (neg && /[1-9]/.test(text) ? '-' : '') + text;
}
/** Does a format choose between its parts by the value, as in `[>=1000]0.0," k";0`? */
function hasCondition(code) { return /\[\s*[<>=]+\s*[-+]?[\d.]/.test(code.replace(/"[^"]*"|\\./g, '')); }
function numberByCode(n, code, dec) {
  if (hasCondition(code)) return numberText(n, null, false, dec);      // the plain number, as with fractions
  var toks = codeTokens(code);
  if (!toks.some(function (t) { return t.digit; })) return numberText(n, null, false, dec);
  if (toks.some(function (t) { return t.ch && /e/i.test(t.ch); }) || toks.some(function (t) { return t.ch === '/'; })) return numberText(n, null, false, dec);      // scientific and fractions: the plain number
  var pre = '', post = '', mid = [], afterPoint = false, decimals = 0, group = false, percent = false, firstDigit = -1, lastDigit = -1;
  toks.forEach(function (t, i) { if (t.digit) { if (firstDigit < 0) firstDigit = i; lastDigit = i; } });
  toks.forEach(function (t, i) {
    if (t.digit) { if (afterPoint) decimals++; else mid.push({ d: t.digit }); return; }
    var seen = i > firstDigit;
    if (t.ch === '.' && seen && i < lastDigit + 2 && !afterPoint) { afterPoint = true; return; }
    if (t.ch === ',' && seen && i < lastDigit) { group = true; return; }
    if (t.ch === ',' && seen) { n = n / 1000; return; }
    var text = t.lit !== undefined ? t.lit : t.ch !== undefined ? t.ch : '';
    if (text === '%') percent = true;
    if (i < firstDigit) pre += text; else if (i > lastDigit) post += text; else if (!afterPoint) mid.push({ s: text });      // a sign between the digits, as in "00-000"
  });
  if (percent) n = n * 100;
  var signs = mid.some(function (x) { return x.s !== undefined; }), zeros = mid.filter(function (x) { return x.d === '0'; }).length;
  var text = numberText(n, decimals, group && !signs, dec);
  if (signs || (zeros > 1 && !group)) {
    // the digits go into their places from the right; a "0" place without a digit shows a zero
    var neg = text[0] === '-', body = neg ? text.slice(1) : text, cut = body.search(/[^0-9]/), whole = cut < 0 ? body : body.slice(0, cut), rest = cut < 0 ? '' : body.slice(cut), out = '';
    for (var k = mid.length - 1; k >= 0; k--) {
      if (mid[k].s !== undefined) out = mid[k].s + out;
      else if (whole) { out = whole.slice(-1) + out; whole = whole.slice(0, -1); }
      else if (mid[k].d === '0') out = '0' + out;
    }
    text = (neg ? '-' : '') + whole + out + rest;
  }
  return (pre + text + post).replace(/ +/g, ' ').replace(/^ | $/g, '');
}

/** The text of one cell. `how` says how dates and numbers are written. */
function cellText(c, book, how) {
  if (c.t === 'text') return c.v;
  if (c.t === 'bool') return c.v === '1' ? L('TRUE', 'PRAWDA') : L('FALSE', 'FAŁSZ');
  var n = Number(c.v);
  if (c.v === '' || !isFinite(n)) return c.v;
  var code = book.formats[c.s] || '';
  if (hasCondition(code)) return numberText(n, null, false, how.decimal);
  if (/^\[\$-F800\]/i.test(code)) code = 'sys:long'; else if (/^\[\$-F400\]/i.test(code)) code = 'h:mm:ss';      // "the long date of this computer" and "the time of this computer"
  if (code === '@') return c.v;
  if (isDateCode(code)) {
    if (n < 0 || n > 2958465.99999) return c.v;
    var p = dateParts(n, book.d1904), sys = /^sys:/.test(code), toks = sys ? [] : codeTokens(code);
    var names = toks.filter(function (t) { return t.date; }).map(function (t) { return t.date; }), clock = names.some(function (d) { return /^[hs]/.test(d); });
    var hasDay = sys || names.some(function (d) { return /^[dy]/.test(d) || d[0] === 'm' && (d.length > 2 || !clock); });
    var hasTime = code === 'sys:datetime' || toks.some(function (t) { return t.date && /^[hs]/.test(t.date); }), hasSec = toks.some(function (t) { return t.date && t.date[0] === 's'; });
    if (!hasDay) return dateByCode(n, code, book.d1904);                  // a time of day or a length of time
    if (how.dates === 'auto') return code === 'sys:long' ? dateText(p, 'long', false, false) : sys ? dateText(p, lang === 'pl' ? 'dmy' : 'iso', hasTime, false) : dateByCode(n, code, book.d1904);
    return dateText(p, how.dates, hasTime, hasSec);
  }
  return code ? numberByCode(n, code, how.decimal) : numberText(n, null, false, how.decimal);
}

function attr(tagText, name) { var m = new RegExp('\\s' + name + '="([^"]*)"').exec(tagText); return m ? unxml(m[1]) : ''; }
/** Texts in these files can carry signs written as _x000D_ (here: a line end). */
function unescapeX(t) { return t.indexOf('_x') < 0 ? t : t.replace(/_x([0-9A-Fa-f]{4})_/g, function (m, h) { var c = parseInt(h, 16); return c === 13 ? '' : String.fromCharCode(c); }); }
function richText(xmlText) { var out = '', m, re = /<(?:[a-z0-9]+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:[a-z0-9]+:)?t>|<(?:[a-z0-9]+:)?rPh[\s>][\s\S]*?<\/(?:[a-z0-9]+:)?rPh>/g; while ((m = re.exec(xmlText))) if (m[1] !== undefined) out += m[1]; return unescapeX(unxml(out)); }
function colNumber(ref) { var n = 0; for (var i = 0; i < ref.length; i++) { var c = ref.charCodeAt(i); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n - 1; }
function colName(i) { if (!Number.isSafeInteger(i) || i < 0) return String(i); var s = ''; i++; while (i > 0) { s = String.fromCharCode(65 + (i - 1) % 26) + s; i = Math.floor((i - 1) / 26); } return s; }

async function readXlsx(bytes) {
  var list = zipList(bytes), by = {};
  list.forEach(function (e) { if (!by[e.name]) by[e.name] = e; });
  if (!by['xl/workbook.xml']) throw fail(by['word/document.xml'] ? 'swapped' : by['content.xml'] ? 'ods' : 'notsheet');
  var part = async function (name) { if (!by[name]) return ''; var t = utf8(await zipBytes(bytes, by[name], MOST.xml)); if (/<!DOCTYPE|<!ENTITY/i.test(t.slice(0, 4096))) throw fail('broken'); return t; };
  var wb = await part('xl/workbook.xml'), rels = await part('xl/_rels/workbook.xml.rels'), m;
  var target = {}, re = /<Relationship\b[^>]*>/g;
  while ((m = re.exec(rels))) { var tg = attr(m[0], 'Target'); target[attr(m[0], 'Id')] = tg[0] === '/' ? tg.slice(1) : 'xl/' + tg.replace(/^\.\//, ''); }
  var book = { sheets: [], d1904: /<(?:[a-z0-9]+:)?workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb), strings: [], formats: [], bytes: bytes, by: by };
  re = /<(?:[a-z0-9]+:)?sheet\b[^>]*>/g;
  while ((m = re.exec(wb))) { var id = attr(m[0], 'r:id'), st = attr(m[0], 'state'); if (target[id] && by[target[id]]) book.sheets.push({ name: attr(m[0], 'name'), path: target[id], hidden: st === 'hidden' || st === 'veryHidden' }); }
  if (!book.sheets.length) throw fail('nosheets');
  var ss = await part('xl/sharedStrings.xml');
  re = /<(?:[a-z0-9]+:)?si>([\s\S]*?)<\/(?:[a-z0-9]+:)?si>|<(?:[a-z0-9]+:)?si\/>/g;
  while ((m = re.exec(ss))) { book.strings.push(m[1] ? richText(m[1]) : ''); if (book.strings.length > MOST.cells) throw fail('manycells'); }
  var styles = await part('xl/styles.xml'), custom = {};
  re = /<(?:[a-z0-9]+:)?numFmt\b[^>]*>/g;
  while ((m = re.exec(styles))) custom[attr(m[0], 'numFmtId')] = attr(m[0], 'formatCode');
  var xfs = /<(?:[a-z0-9]+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?cellXfs>/.exec(styles);
  if (xfs) { re = /<(?:[a-z0-9]+:)?xf\b[^>]*>/g; while ((m = re.exec(xfs[1]))) { var fid = attr(m[0], 'numFmtId'); book.formats.push(custom[fid] !== undefined ? custom[fid] : BUILTIN[fid] || ''); } }
  book.part = part;
  return book;
}
/** The rows of one sheet: arrays of cells { t: 'text' | 'num' | 'bool', v, s }. */
async function readSheet(book, index) {
  var text = await book.part(book.sheets[index].path), rows = [], nums = [], cells = 0, m, nocache = 0, at = 0;
  var rowRe = /<(?:[a-z0-9]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9]+:)?row>)/g, cellRe = /<(?:[a-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9]+:)?c>)/g;
  while ((m = rowRe.exec(text))) {
    var row = [], c, next = 0, any = false, inner = m[2] || '', own = parseInt(attr(m[1], 'r'), 10); cellRe.lastIndex = 0;
    at = own > at ? own : at + 1;
    while ((c = cellRe.exec(inner))) {
      var ref = attr(c[1], 'r'), col = ref ? colNumber(ref) : next; next = col + 1;
      if (col < 0 || col >= MOST.cols) continue;
      var type = attr(c[1], 't'), body = c[2] || '', v = /<(?:[a-z0-9]+:)?v(?:\s[^>]*)?>([^<]*)<\/(?:[a-z0-9]+:)?v>/.exec(body), val = v ? unxml(v[1]) : '', cell;
      if (type === 's') cell = { t: 'text', v: book.strings[Number(val)] || '' };
      else if (type === 'inlineStr') cell = { t: 'text', v: richText(body) };
      else if (type === 'str' || type === 'e') cell = { t: 'text', v: unescapeX(val) };
      else if (type === 'b') cell = { t: 'bool', v: val };
      else if (type === 'd') cell = { t: 'text', v: val.replace(/T00:00:00(\.0+)?Z?$/, '').replace('T', ' ') };
      else cell = { t: 'num', v: val, s: Number(attr(c[1], 's')) || 0 };
      if (!v && type !== 'inlineStr' && /<(?:[a-z0-9]+:)?f[\s>\/]/.test(body)) nocache++;
      if (cell.v !== '') { row[col] = cell; any = true; cells++; }
    }
    if (cells > MOST.cells) throw fail('manycells');
    if (any) { rows.push(row); nums.push(at); }
    if (rows.length % 2000 === 0) await pause();
  }
  rows.nums = nums;
  return { rows: rows, nocache: nocache };
}

/* ---- the data: CSV ---- */

function decodeText(bytes) {
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return { text: utf8(bytes.subarray(3)), enc: 'UTF-8' };
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), enc: 'UTF-16' };
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), enc: 'UTF-16' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), enc: 'UTF-8' }; }
  catch (e) { return { text: new TextDecoder('windows-1250').decode(bytes), enc: 'Windows-1250' }; }
}
/** Which sign splits the columns: the one that gives the same number of columns, more than one, in the most of the first lines. */
function guessSplit(text) {
  var hint = /^sep=(.)\r?\n/.exec(text);
  if (hint) return { sep: hint[1], skip: hint[0].length };
  var best = ',', score = -1;
  [',', ';', '\t', '|'].forEach(function (sep) {
    var rows = parseCsv(text.slice(0, 20000), sep, 12), counts = {}, top = 0;
    rows.forEach(function (r) { counts[r.length] = (counts[r.length] || 0) + 1; });
    Object.keys(counts).forEach(function (k) { if (Number(k) > 1 && counts[k] * Math.min(Number(k), 50) > top) top = counts[k] * Math.min(Number(k), 50); });
    if (top > score) { score = top; best = sep; }
  });
  return { sep: best, skip: 0 };
}
function parseCsv(text, sep, most) {
  var rows = [], nums = [], at = 0, row = [], cell = '', i = 0, n = text.length, quoted = false, was = false;
  rows.nums = nums;
  while (i < n) {
    var c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '' && !was) { quoted = true; was = true; i++; continue; }
    if (c === sep) { row.push(cell); cell = ''; was = false; i++; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; was = false; i++;
      at++;
      if (row.length > 1 || row[0] !== '') { rows.push(row); nums.push(at); }
      row = [];
      if (most && rows.length >= most) return rows;
      if (rows.length > MOST.rows + 5) throw fail('manyrows');
      continue;
    }
    cell += c; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.length > 1 || row[0] !== '') { rows.push(row); nums.push(at + 1); } }
  return rows;
}

/** Rows of cells become a table: the first row gives the names of the columns. */
function toTable(rows, textOf) {
  if (!rows.length) throw fail('norows');
  var head = rows[0], cols = [], used = {}, width = 0;
  rows.forEach(function (r) { if (r.length > width) width = r.length; });
  for (var i = 0; i < Math.min(width, MOST.cols); i++) {
    var name = head[i] === undefined ? '' : String(textOf(head[i])).replace(/\s+/g, ' ').trim();
    if (!name) { var any = rows.slice(1, 50).some(function (r) { return r[i] !== undefined && r[i] !== ''; }); if (!any) continue; name = L('Column ', 'Kolumna ') + colName(i); }
    var base = name, k = 2; while (used[name.toLowerCase()]) name = base + ' (' + (k++) + ')';
    used[name.toLowerCase()] = true;
    cols.push({ name: name, at: i });
  }
  if (!cols.length) throw fail('norows');
  var body = rows.slice(1);
  if (body.length > MOST.rows) throw fail('manyrows');
  return { cols: cols, rows: body, textOf: textOf, nums: rows.nums ? rows.nums.slice(1) : body.map(function (r, k) { return k + 2; }) };
}

async function readData(file) {
  if (!file.size) throw fail('empty');
  if (file.size > MOST.data) throw fail('huge');
  var bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xD0 && bytes[1] === 0xCF) throw fail('oldxls');
  if (bytes[0] === 0x50 && bytes[1] === 0x4B) {
    var book = await readXlsx(bytes);
    return { name: file.name, kind: 'xlsx', book: book, sheets: book.sheets };
  }
  if (bytes.indexOf(0) >= 0 && !(bytes[0] === 0xFF && bytes[1] === 0xFE) && !(bytes[0] === 0xFE && bytes[1] === 0xFF)) throw fail('notsheet');
  var d = decodeText(bytes), g = guessSplit(d.text);
  var rows = parseCsv(d.text.slice(g.skip), g.sep, 0);
  return { name: file.name, kind: 'csv', enc: d.enc, sep: g.sep, table: toTable(rows, function (v) { return v === undefined ? '' : v; }) };
}
/** Every choice of a file or a sheet has a number. Only the last one may put its data on the page, and the name of the sheet changes together with the data. */
var dataTurn = 0, templateTurn = 0;
async function openSheet(d, index, turn) {
  var got = await readSheet(d.book, index);
  if (turn !== dataTurn) return;
  S.sheet = index;
  d.nocache = got.nocache;
  d.raw = got.rows;
  d.table = toTable(got.rows, function (c) { return c === undefined ? '' : cellText(c, d.book, { dates: S.dates, decimal: S.decimal || (lang === 'pl' ? ',' : '.') }); });
}

/* ---- putting the two together ---- */

function how() { return { dates: S.dates, decimal: S.decimal || (lang === 'pl' ? ',' : '.') }; }
function table(state) { state = state || S; return state.data && state.data.table; }
/** The text of one column in one row. */
function cellOf(rowIndex, colIndex, state) {
  var t = table(state), row = t.rows[rowIndex], c = t.cols[colIndex];
  if (!row || !c) return '';
  var v = String(t.textOf(row[c.at]));
  if (v.length > MOST.value) {
    if (state && state.odd) {
      var cut = state.odd.cut || (state.odd.cut = {});
      cut[rowIndex + ':' + colIndex] = colName(c.at) + ' (' + c.name + '), ' + rowNo(rowIndex, state);
    }
    return v.slice(0, MOST.value);
  }
  return v;
}
/** What goes in place of a field in a row: text, or null when the field stays as it is. */
function valueOf(name, rowIndex, state) {
  var m = (state || S).map[name];
  if (m === undefined || m === 'keep') return null;
  if (m === 'empty') return '';
  return cellOf(rowIndex, m, state).replace(/\r\n?/g, '\n');
}
function autoMap() {
  var t = table(); S.map = {};
  if (!S.tpl) return;
  S.tpl.fields.forEach(function (f) {
    var want = plainName(f.name), hit = -1;
    if (t) t.cols.forEach(function (c, i) { if (hit < 0 && plainName(c.name) === want && want) hit = i; });
    S.map[f.name] = hit >= 0 ? hit : 'keep';
  });
  if (!S.patternTouched) S.pattern = defaultPattern();
  S.row = 0; forgetOutput();
}
function defaultPattern() {
  if (!S.tpl) return '';
  var first = S.tpl.fields.find(function (f) { return typeof S.map[f.name] === 'number'; });
  return S.tpl.stem + (first ? ' {{' + first.name + '}}' : '');
}
/** The first and the last row to use, counted from 1, inside what the data has. */
function range(state) {
  state = state || S;
  var t = table(state), n = t ? t.rows.length : 0;
  if (!n) return { from: 1, to: 0, count: 0 };
  var from = parseInt(state.from, 10) || 0, to = parseInt(state.to, 10) || Infinity, a = 0, b = n - 1;
  while (a < n - 1 && t.nums[a] < from) a++;
  while (b > a && t.nums[b] > to) b--;
  if (t.nums[a] < from || t.nums[a] > to) return { from: 1, to: 0, count: 0 }; // no row has such a number: nothing is made instead of a wrong one
  return { from: a + 1, to: b + 1, count: b - a + 1 };
}
/** The number that the sheet gives to the row of one document. */
function rowNo(i, state) { var t = table(state); return t.nums[i] || i + 2; }
function asPdf(state) { state = state || S; return !!state.tpl && (state.tpl.kind === 'pdf' || state.format === 'pdf'); }
function outExt(state) { return asPdf(state) ? '.pdf' : (state || S).tpl.ext; }
/** The names of the files for the chosen rows: from the pattern, made safe, never twice the same. */
function fileNames(state) {
  state = state || S;
  var r = range(state), taken = {}, out = [], t = table(state);
  for (var i = r.from - 1; i < r.to; i++) {
    var raw = (state.pattern || '').replace(FIELD, function (m, name) {
      name = name.trim();
      var v = valueOf(name, i, state);
      if (v === null) { var want = plainName(name), hit = -1; t.cols.forEach(function (c, k) { if (hit < 0 && plainName(c.name) === want) hit = k; }); v = hit >= 0 ? cellOf(i, hit, state) : ''; }
      return v.replace(/\s+/g, ' ');
    });
    var name = safeName(raw, '?'); if (name === '?') name = '';
    if (name.length > 100) name = name.slice(0, 100).replace(/[ .]+$/, '');
    if (!name) name = state.tpl.stem ? safeName(state.tpl.stem, 'document') + ' ' + (i + 1) : 'document ' + (i + 1);
    out.push(unique(taken, name + outExt(state)));
  }
  return out;
}
/** What should be looked at before the documents are made. */
function problems() {
  var t = table(), tpl = S.tpl, r = range(), out = { keep: [], emptyRows: [], emptyCount: 0, unused: [] };
  tpl.fields.forEach(function (f) { if (S.map[f.name] === 'keep' || S.map[f.name] === undefined) out.keep.push(f.name); });
  var used = {}; tpl.fields.forEach(function (f) { if (typeof S.map[f.name] === 'number') used[S.map[f.name]] = true; });
  t.cols.forEach(function (c, i) { if (!used[i]) out.unused.push(c.name); });
  var cols = Object.keys(used).map(Number);
  for (var i = r.from - 1; i < r.to; i++) { var n = 0; cols.forEach(function (c) { if (cellOf(i, c).trim() === '') n++; }); if (n) { out.emptyCount += n; if (out.emptyRows.length < 12) out.emptyRows.push(rowNo(i)); else out.more = true; } }
  return out;
}

/** Opens the document of the row that is shown in step 3 as a PDF, in a new tab of the browser. */
async function peek() {
  if (S.reading || S.templateReading) return;
  var tab = window.open('', '_blank'), odd = {}, box = ui.peekSay; box.replaceChildren(); S.peeking = true; ui.peekBtn.disabled = true;
  try {
    var state = makeSnapshot(); state.odd = odd;
    var data = await rowPdf(state.tpl, state.row, 'preview.pdf', odd, state), url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    if (tab) tab.location.href = url; else download(new Blob([data], { type: 'application/pdf' }), L('preview.pdf', 'podglad.pdf'));
    S.peekUrl && URL.revokeObjectURL(S.peekUrl); S.peekUrl = url;
    oddTexts(odd).forEach(function (t) { box.appendChild(el('p', { class: 'msg warn', text: t })); });
  } catch (e) { if (tab) tab.close(); box.appendChild(el('p', { class: 'msg bad', role: 'alert', text: reason(e && e.code) })); }
  S.peeking = false; ui.peekBtn.disabled = false;
}

async function make() {
  if (S.busy || S.reading || S.templateReading) return;
  forgetOutput();
  var state = makeSnapshot(), tpl = state.tpl, r = range(state), names = fileNames(state), pdf = asPdf(state), odd = state.odd;
  var mine = { turn: makeTurn, count: r.count }; makeJob = mine;
  var current = function () { if (S.stop || mine.turn !== makeTurn || makeJob !== mine) throw fail('stopped'); };
  S.busy = true; S.stop = false; S.done = 0;
  paintMake();
  try {
    if ((!pdf || tpl.kind === 'pdf') && r.count * tpl.size > MOST.out) throw fail('toomuch');
    var changed = {}; tpl.parts.forEach(function (p) { changed[p.entry.name] = p; });
    // a template file (.dotx) becomes a plain document, or Word would open every copy as "a new document from a template"
    var types = tpl.types.replace(/(application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.)template(\.main\+xml)/, '$1document$2').replace(/(application\/vnd\.ms-word\.)template(\.macroEnabledTemplate\.main\+xml)/, '$1document.macroEnabled.main+xml');
    var enc = new TextEncoder(), files = [], total = 0;
    for (var i = 0; i < r.count; i++) {
      current();
      if (pdf) {
        var made = await rowPdf(tpl, r.from - 1 + i, names[i], odd, state); current(); total += made.length; if (total > MOST.out) throw fail('toomuch');
        files.push({ name: names[i], data: made, store: true }); S.done = i + 1; paintProgress(); await pause(); continue;
      }
      var rowIndex = r.from - 1 + i, value = function (name) { return valueOf(name, rowIndex, state); }, entries = [];
      for (var k = 0; k < tpl.list.length; k++) {
        var e = tpl.list[k];
        if (changed[e.name]) entries.push({ name: e.name, data: enc.encode(fillPart(changed[e.name].cut, value)) });
        else if (e === tpl.typesEntry && types !== tpl.types) entries.push({ name: e.name, data: enc.encode(types) });
        else entries.push({ nameBytes: e.nameBytes, flags: e.flags, raw: zipRaw(tpl.bytes, e), method: e.method, crc: e.crc, usize: e.usize });
      }
      var doc = new Uint8Array(await (await zipMake(entries, null)).arrayBuffer());
      current();
      total += doc.length;
      if (total > MOST.out) throw fail('toomuch');
      files.push({ name: names[i], data: doc, store: true });
      S.done = i + 1;
      if (i % 5 === 4 || i === r.count - 1) { paintProgress(); await pause(); }
    }
    var result = { odd: oddTexts(odd), count: files.length, names: names, single: files.length === 1 ? new Blob([files[0].data], { type: pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }) : null, zip: files.length > 1 ? await zipMake(files, state.when) : null, zipName: safeName(tpl.stem, 'documents') + (state.zipSuffix || '-documents.zip') };
    current(); S.out = result;
  } catch (e) {
    S.outError = e && e.code === 'stopped' ? 'stopped' : e && (e.code === 'toomuch' || e.code === 'big') ? 'toomuch' : e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : (e && e.code) || 'broken';
  }
  if (makeJob !== mine) return;
  makeJob = null; S.busy = false;
  paintMake();
  if (S.out) ui.saveOut.focus();
}

/* ---- the samples: a template and a spreadsheet written by the tool itself. The people and the workshop are made up. ---- */

var XH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
function sampleTemplate() {
  var pl = lang === 'pl';
  var F = pl ? { person: 'OSOBA', what: 'WARSZTAT', date: 'DATA', price: 'KWOTA', no: 'NUMER', note: 'UWAGI' } : { person: 'PERSON', what: 'WORKSHOP', date: 'DATE', price: 'AMOUNT', no: 'NUMBER', note: 'NOTES' };
  var W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  var run = function (t, bold) { return '<w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') + '<w:t xml:space="preserve">' + xml(t) + '</w:t></w:r>'; };
  var p = function (inner, size, after) { return '<w:p><w:pPr><w:spacing w:after="' + (after || 160) + '"/>' + (size ? '<w:rPr><w:sz w:val="' + size + '"/></w:rPr>' : '') + '</w:pPr>' + inner + '</w:p>'; };
  var big = function (t) { return '<w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">' + xml(t) + '</w:t></w:r>'; };
  var cell = function (inner, w) { return '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/></w:tcPr>' + p(inner, 0, 60) + '</w:tc>'; };
  var rowOf = function (a, b) { return '<w:tr>' + cell(run(a, true), 3000) + cell(b, 6000) + '</w:tr>'; };
  var f = function (n) { return run('{{' + n + '}}'); };
  // one field is split into three pieces on purpose, the way Word does it after a correction
  var split = '<w:r><w:t>{{</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>' + F.person + '</w:t></w:r><w:r><w:t>}}</w:t></w:r>';
  var body = p(big(pl ? 'Potwierdzenie udziału' : 'Confirmation of a place'), 0, 240)
    + p(run(pl ? 'Numer: ' : 'Number: ') + f(F.no))
    + p(run(pl ? 'Potwierdzamy, że ' : 'This confirms that ') + split + run(pl ? ' ma miejsce na warsztacie „' : ' has a place at the workshop “') + f(F.what) + run(pl ? '”.' : '”.'))
    + '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="6" w:color="888888"/><w:left w:val="single" w:sz="6" w:color="888888"/><w:bottom w:val="single" w:sz="6" w:color="888888"/><w:right w:val="single" w:sz="6" w:color="888888"/><w:insideH w:val="single" w:sz="6" w:color="888888"/><w:insideV w:val="single" w:sz="6" w:color="888888"/></w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="6000"/></w:tblGrid>'
    + rowOf(pl ? 'Warsztat' : 'Workshop', f(F.what)) + rowOf(pl ? 'Dzień' : 'Day', f(F.date)) + rowOf(pl ? 'Opłata' : 'Fee', f(F.price) + run(pl ? ' zł' : ' EUR')) + rowOf(pl ? 'Uwagi' : 'Notes', f(F.note)) + '</w:tbl>'
    + p('', 0, 240)
    + p(run(pl ? 'Do zobaczenia!' : 'See you there!'))
    + '<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  var REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  var files = [
    { name: '[Content_Types].xml', data: XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>' },
    { name: '_rels/.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + 'officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: XH + '<w:document ' + W + '><w:body>' + body + '</w:body></w:document>' },
    { name: 'word/_rels/document.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + 'header" Target="header1.xml"/><Relationship Id="rId2" Type="' + REL + 'footer" Target="footer1.xml"/></Relationships>' },
    { name: 'word/header1.xml', data: XH + '<w:hdr ' + W + '>' + p(run(pl ? 'Pracownia Pod Lipą · potwierdzenie ' : 'Linden Tree Workshop · confirmation ') + f(F.no)) + '</w:hdr>' },
    { name: 'word/footer1.xml', data: XH + '<w:ftr ' + W + '>' + p(run(pl ? 'Dokument dla: ' : 'Document for: ') + f(F.person)) + '</w:ftr>' }
  ];
  var enc = new TextEncoder();
  return zipMake(files.map(function (x) { return { name: x.name, data: enc.encode(x.data) }; }), null);
}
function sampleSheet() {
  var pl = lang === 'pl';
  var head = pl ? ['Numer', 'Osoba', 'Warsztat', 'Data', 'Kwota', 'Uwagi'] : ['Number', 'Person', 'Workshop', 'Date', 'Amount', 'Notes'];
  // dates are day numbers (46100 is 19 March 2026), as a spreadsheet keeps them
  var rows = pl ? [
    ['W/2026/001', 'Kornelia Zych', 'Chleb na zakwasie', 46100, 180, ''],
    ['W/2026/002', 'Borys Lemański', 'Ceramika od podstaw', 46107, 240.5, 'Dieta bez glutenu'],
    ['W/2026/003', 'Idalia Okoń & Syn', 'Introligatorstwo <dla każdego>', 46121, 95, 'Dwa miejsca']
  ] : [
    ['W/2026/001', 'Cornelia Marsh', 'Sourdough bread', 46100, 180, ''],
    ['W/2026/002', 'Boris Lemmon', 'Pottery from scratch', 46107, 240.5, 'Gluten-free lunch'],
    ['W/2026/003', 'Ida Perch & Son', 'Bookbinding <for everyone>', 46121, 95, 'Two places']
  ];
  var strings = [], idx = {};
  var s = function (t) { if (idx[t] === undefined) { idx[t] = strings.length; strings.push(t); } return idx[t]; };
  var ref = function (c, r) { return colName(c) + (r + 1); };
  var sheet = '<row r="1">' + head.map(function (h, c) { return '<c r="' + ref(c, 0) + '" t="s" s="3"><v>' + s(h) + '</v></c>'; }).join('') + '</row>';
  rows.forEach(function (row, r) {
    sheet += '<row r="' + (r + 2) + '">' + row.map(function (v, c) {
      if (v === '') return '';
      if (typeof v === 'number') return '<c r="' + ref(c, r + 1) + '" s="' + (c === 3 ? 1 : 2) + '"><v>' + v + '</v></c>';
      return '<c r="' + ref(c, r + 1) + '" t="s"><v>' + s(v) + '</v></c>';
    }).join('') + '</row>';
  });
  var M = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  var files = [
    { name: '[Content_Types].xml', data: XH + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>' },
    { name: '_rels/.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: XH + '<workbook ' + M + ' xmlns:r="' + REL + '"><sheets><sheet name="' + (pl ? 'Lista' : 'List') + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: XH + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + REL + '/styles" Target="styles.xml"/><Relationship Id="rId3" Type="' + REL + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: XH + '<styleSheet ' + M + '><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><' + '/styleSheet>' },
    { name: 'xl/sharedStrings.xml', data: XH + '<sst ' + M + ' count="' + strings.length + '" uniqueCount="' + strings.length + '">' + strings.map(function (t) { return '<si><t xml:space="preserve">' + xml(t) + '</t></si>'; }).join('') + '</sst>' },
    { name: 'xl/worksheets/sheet1.xml', data: XH + '<worksheet ' + M + '><cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="3" width="30" customWidth="1"/><col min="4" max="5" width="13" customWidth="1"/><col min="6" max="6" width="24" customWidth="1"/></cols><sheetData>' + sheet + '</sheetData></worksheet>' }
  ];
  var enc = new TextEncoder();
  return zipMake(files.map(function (x) { return { name: x.name, data: enc.encode(x.data) }; }), null);
}
function sampleNames() { return lang === 'pl' ? ['wzor-potwierdzenie.docx', 'wzor-lista.xlsx'] : ['sample-confirmation.docx', 'sample-list.xlsx']; }
async function trySamples() {
  var n = sampleNames();
  await loadTemplate(new File([await sampleTemplate()], n[0]));
  await loadData(new File([await sampleSheet()], n[1]));
}

/* ---- loading ---- */

async function loadTemplate(file) {
  var turn = ++templateTurn;
  S.tplError = ''; forgetOutput(); S.templateReading = true; paintAll();
  try { var tpl = await readTemplate(file); if (turn !== templateTurn) return; S.tpl = tpl; S.templateReading = false; S.patternTouched = false; autoMap(); }
  catch (e) { if (turn !== templateTurn) return; S.templateReading = false; S.tpl = null; S.tplError = e && e.code ? e.code : (e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'broken'); }
  paintAll();
}
async function loadData(file) {
  var turn = ++dataTurn;
  S.dataError = ''; forgetOutput(); S.from = ''; S.to = '';
  try {
    S.reading = true;
    var d = await readData(file);
    if (d.kind === 'xlsx') await openSheet(d, Math.max(0, d.sheets.findIndex(function (s) { return !s.hidden; })), turn);
    if (turn !== dataTurn) return;
    S.data = d; S.reading = false;
    autoMap();
  } catch (e) { if (turn !== dataTurn) return; S.reading = false; S.data = null; S.dataError = e && e.code ? e.code : (e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'broken'); }
  paintAll();
}
async function pickSheet(i) {
  var turn = ++dataTurn, d = S.data;
  forgetOutput();
  S.dataError = ''; S.from = ''; S.to = ''; S.reading = true;
  try { await openSheet(d, i, turn); if (turn !== dataTurn) return; S.reading = false; autoMap(); }
  catch (e) { if (turn !== dataTurn) return; S.reading = false; S.sheet = i; d.table = null; S.dataError = e && e.code ? e.code : 'broken'; }
  paintAll();
}

function reason(code, what) {
  var T = {
    empty: L('This file is empty.', 'Ten plik jest pusty.'),
    huge: L('This file is too big for this tool. The limit is ' + Math.round(MOST.template / 1e6) + ' MB.', 'Ten plik jest za duży dla tego narzędzia. Limit to ' + Math.round(MOST.template / 1e6) + ' MB.'),
    olddoc: L('This is a Word file in the old format (DOC) or one protected with a password. Save it as DOCX without a password and choose it again.', 'To plik Worda w starym formacie (DOC) albo zabezpieczony hasłem. Zapisz go jako DOCX bez hasła i wybierz jeszcze raz.'),
    oldxls: L('This is an Excel file in the old format (XLS) or one protected with a password. Save it as XLSX without a password, or as CSV, and choose it again.', 'To plik Excela w starym formacie (XLS) albo zabezpieczony hasłem. Zapisz go jako XLSX bez hasła albo jako CSV i wybierz jeszcze raz.'),
    notdocx: L('This is neither a Word document (DOCX) nor a PDF.', 'To nie jest ani dokument Worda (DOCX), ani plik PDF.'),
    notsheet: L('This is not a spreadsheet this tool reads. It reads XLSX and CSV files.', 'To nie jest arkusz, który to narzędzie czyta. Czyta pliki XLSX i CSV.'),
    ods: L('This is an OpenDocument file. This tool does not read it. Save the sheet as XLSX or CSV and choose it again.', 'To plik OpenDocument. To narzędzie go nie czyta. Zapisz arkusz jako XLSX albo CSV i wybierz jeszcze raz.'),
    swapped: what === 'tpl' ? L('This is a spreadsheet, not a Word document. Choose it in step 2.', 'To arkusz, a nie dokument Worda. Wybierz go w kroku 2.') : L('This is a Word document, not a spreadsheet. Choose it in step 1.', 'To dokument Worda, a nie arkusz. Wybierz go w kroku 1.'),
    nosheets: L('No sheet was found in this file.', 'W tym pliku nie ma żadnego arkusza.'),
    norows: L('This sheet is empty. The first row has to hold the names of the columns, the next rows the data.', 'Ten arkusz jest pusty. W pierwszym wierszu mają być nazwy kolumn, w kolejnych dane.'),
    manyrows: L('There are more than ' + MOST.rows + ' rows. Split the spreadsheet into smaller ones.', 'Wierszy jest więcej niż ' + MOST.rows + '. Podziel arkusz na mniejsze.'),
    manycells: L('This spreadsheet is too big for this tool.', 'Ten arkusz jest za duży dla tego narzędzia.'),
    manyfields: L('This template has more than ' + MOST.fields + ' different fields. That is too many for this tool.', 'Ten wzór ma więcej niż ' + MOST.fields + ' różnych pól. To za dużo dla tego narzędzia.'),
    locked: L('This file is protected with a password. This tool does not open such files.', 'Ten plik jest zabezpieczony hasłem. To narzędzie nie otwiera takich plików.'),
    brokenpdf: L('This PDF is damaged or built in a way this tool does not understand.', 'Ten plik PDF jest uszkodzony albo zbudowany w sposób, którego to narzędzie nie rozumie.'),
    broken: L('This file is damaged or built in a way this tool does not understand.', 'Ten plik jest uszkodzony albo zbudowany w sposób, którego to narzędzie nie rozumie.'),
    bomb: L('This file unpacks to far more than it should. It looks like a trap, so it was not opened.', 'Ten plik po rozpakowaniu jest dużo większy, niż powinien. Wygląda na pułapkę, więc nie został otwarty.'),
    kind: L('This file is packed in a way this tool does not read.', 'Ten plik jest spakowany w sposób, którego to narzędzie nie czyta.'),
    big: L('This file is packed in a way this tool does not read.', 'Ten plik jest spakowany w sposób, którego to narzędzie nie czyta.'),
    memory: L('This did not fit in the browser’s memory. Close other tabs and try again, or make fewer documents at once.', 'To nie zmieściło się w pamięci przeglądarki. Zamknij inne karty i spróbuj jeszcze raz albo zrób mniej dokumentów naraz.'),
    old: L('This browser is too old for this tool. It lacks the part that unpacks data.', 'Ta przeglądarka jest za stara dla tego narzędzia. Brakuje jej części, która rozpakowuje dane.'),
    toomuch: L('That is too much for one go. Make the documents in parts: set “From row” and “To row” in step 4.', 'To za dużo na jeden raz. Zrób dokumenty partiami: ustaw „Od wiersza” i „Do wiersza” w kroku 4.'),
    stopped: L('Stopped. Nothing was saved.', 'Zatrzymane. Nic nie zostało zapisane.')
  };
  return T[code] || T.broken;
}

/* ---- a list to choose one thing from, drawn by the tool: a button that opens a list ---- */

var openList = null;
function closeList() { if (openList) { openList.hide(); openList = null; } }
/** `options`: [{ value, text }]. `label` names the choice for screen readers. */
function chooser(label, options, value, onpick) {
  var id = 'ch' + Math.random().toString(36).slice(2, 8), at = Math.max(0, options.findIndex(function (o) { return o.value === value; }));
  var list = el('ul', { class: 'ch-list', role: 'listbox', id: id, 'aria-label': label, hidden: true, tabindex: '-1' });
  var btn = el('button', { class: 'in ch-btn', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': label + ': ' + options[at].text }, el('span', { class: 'ch-text', text: options[at].text }), icon('down'));
  var typed = '', typedAt = 0;
  var mark = function (i, scroll) {
    at = Math.max(0, Math.min(options.length - 1, i));
    Array.prototype.forEach.call(list.children, function (li, k) { li.classList.toggle('on', k === at); });
    list.setAttribute('aria-activedescendant', id + '-' + at);
    if (scroll && list.children[at].scrollIntoView) list.children[at].scrollIntoView({ block: 'nearest' });
  };
  var api = {
    show: function () { closeList(); openList = api; list.hidden = false; btn.setAttribute('aria-expanded', 'true'); mark(at, true); list.focus(); },
    hide: function () { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
  };
  var choose = function (i) { closeList(); btn.focus(); if (options[i].value !== value) onpick(options[i].value); };
  options.forEach(function (o, i) {
    list.appendChild(el('li', { role: 'option', id: id + '-' + i, class: o.kind || null, 'aria-selected': o.value === value ? 'true' : 'false', text: o.text, onclick: function () { choose(i); }, onmousemove: function () { mark(i, false); } }));
  });
  btn.addEventListener('click', function () { if (list.hidden) api.show(); else { closeList(); } });
  btn.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); api.show(); } });
  list.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1, true); }
    else if (e.key === 'Home') { e.preventDefault(); mark(0, true); }
    else if (e.key === 'End') { e.preventDefault(); mark(options.length - 1, true); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(at); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeList(); btn.focus(); }
    else if (e.key === 'Tab') { closeList(); }
    else if (e.key.length === 1) {
      var now = Date.now(); typed = now - typedAt > 800 ? e.key : typed + e.key; typedAt = now;
      var want = plainName(typed), hit = options.findIndex(function (o) { return plainName(o.text).indexOf(want) === 0; });
      if (hit >= 0) mark(hit, true);
    }
  });
  list.addEventListener('focusout', function (e) { if (!list.hidden && e.relatedTarget !== btn && !list.contains(e.relatedTarget)) closeList(); });
  return el('div', { class: 'ch' }, btn, list);
}

/* ---- the screen ---- */

function plural(n, one, few, many) { if (lang !== 'pl') return n === 1 ? one : few; var d = n % 10, h = n % 100; return n === 1 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many; }
function fileBox(input, label, hint) {
  return el('div', { class: 'pick' }, el('button', { class: 'btn', type: 'button', onclick: function () { input.click(); } }, icon('files'), label), hint ? el('span', { class: 'hint', text: hint }) : null);
}

/** The name of a field, the way it stands in the template. */
function tag(n) { return S.tpl && S.tpl.kind === 'pdf' ? n : '{{' + n + '}}'; }
function paintTemplate() {
  var box = ui.tplBox, t = S.tpl; box.replaceChildren();
  if (S.tplError) box.appendChild(el('p', { class: 'msg bad', role: 'alert', text: reason(S.tplError, 'tpl') }));
  if (!t) return;
  box.appendChild(el('p', { class: 'got' }, el('strong', { class: 'fname', text: t.name }), ' ', el('span', { class: 'hint', text: size(t.size) })));
  if (!t.fields.length && t.kind === 'pdf') {
    box.appendChild(el('p', { class: 'msg bad', text: L('This PDF has no form fields, so there is nowhere to put the data. Fields are places you can click and type in. Add them in a program that makes PDF forms, for example the free LibreOffice, or write the template in Word with names such as {{NAME}}: this tool can save it as PDF.', 'Ten PDF nie ma pól formularza, więc nie ma gdzie wpisać danych. Pola to miejsca, w które można kliknąć i coś wpisać. Dodaj je w programie, który robi formularze PDF, na przykład w darmowym LibreOffice, albo przygotuj wzór w Wordzie z nazwami takimi jak {{NAZWA}}: to narzędzie zapisze go jako PDF.') }));
  } else if (!t.fields.length) {
    box.appendChild(el('p', { class: 'msg bad', text: L('No fields were found in this document. A field is a name in double curly brackets, for example {{NAME}}. Type such fields in Word where the data should go, save the file and choose it again.', 'W tym dokumencie nie ma żadnych pól. Pole to nazwa w podwójnych nawiasach klamrowych, na przykład {{NAZWA}}. Wpisz takie pola w Wordzie tam, gdzie mają trafić dane, zapisz plik i wybierz go jeszcze raz.') }));
  } else {
    box.appendChild(el('p', { text: L('Fields in the template: ', 'Pola we wzorze: ') + t.fields.length + '.' }));
    box.appendChild(el('ul', { class: 'tags' }, t.fields.map(function (f) {
      var where = Object.keys(f.where).filter(function (k) { return k !== 'body'; }).map(function (k) { return k === 'header' ? L('header', 'nagłówek') : k === 'footer' ? L('footer', 'stopka') : L('notes', 'przypisy'); });
      return el('li', null, el('code', { text: tag(f.name) }), f.count > 1 || where.length ? el('span', { class: 'hint', text: ' ' + [f.count > 1 ? '×' + f.count : '', where.join(', ')].filter(Boolean).join(', ') }) : null);
    })));
  }
  if (t.open) box.appendChild(el('p', { class: 'msg bad', text: L('In ' + t.open + ' ' + plural(t.open, 'place', 'places') + ' the template has “{{” without a matching “}}” in the same paragraph. Such a field is not filled in. Check the template.', 'W ' + t.open + ' ' + plural(t.open, 'miejscu', 'miejscach', 'miejscach') + ' wzór ma „{{” bez pasującego „}}” w tym samym akapicie. Takie pole nie zostanie wypełnione. Sprawdź wzór.') }));
}
function paintData() {
  var box = ui.dataBox, d = S.data; box.replaceChildren();
  if (S.dataError && !d) box.appendChild(el('p', { class: 'msg bad', role: 'alert', text: reason(S.dataError, 'data') }));
  if (!d) return;
  box.appendChild(el('p', { class: 'got' }, el('strong', { class: 'fname', text: d.name }), d.kind === 'csv' ? el('span', { class: 'hint', text: ' ' + L('CSV, columns split by ', 'CSV, kolumny rozdziela ') + (d.sep === '\t' ? L('a tab', 'tabulator') : d.sep === ',' ? L('a comma', 'przecinek') : d.sep === ';' ? L('a semicolon', 'średnik') : '“' + d.sep + '”') + L(', letters read as ', ', litery czytane jako ') + d.enc }) : null));
  if (d.kind === 'xlsx' && d.sheets.length > 1) {
    box.appendChild(el('div', { class: 'fieldrow' }, el('span', { class: 'lab', text: L('Sheet', 'Arkusz') }), chooser(L('Sheet', 'Arkusz'), d.sheets.map(function (s, i) { return { value: i, text: s.name + (s.hidden ? L(' (hidden)', ' (ukryty)') : '') }; }), S.sheet, pickSheet)));
  }
  if (S.dataError) { box.appendChild(el('p', { class: 'msg bad', role: 'alert', text: reason(S.dataError, 'data') })); return; }
  var t = d.table;
  box.appendChild(el('p', { text: L('Rows with data: ', 'Wiersze z danymi: ') + t.rows.length + L('. Columns: ', '. Kolumny: ') + t.cols.length + '.' }));
  if (!t.rows.length) box.appendChild(el('p', { class: 'msg bad', text: L('There are column names but no rows with data under them.', 'Są nazwy kolumn, ale pod nimi nie ma wierszy z danymi.') }));
  if (d.nocache) box.appendChild(el('p', { class: 'msg bad', text: L('Formulas without a saved result: ' + d.nocache + '. Their cells are read as empty. Open the file in a spreadsheet program, save it and choose it again.', 'Formuły bez zapisanego wyniku: ' + d.nocache + '. Ich komórki są czytane jako puste. Otwórz plik w programie do arkuszy, zapisz i wybierz jeszcze raz.') }));
}
function colOptions() {
  var t = table(), opts = [{ value: 'keep', text: L('— no column: leave the field —', '— bez kolumny: zostaw pole —'), kind: 'special' }, { value: 'empty', text: L('— leave empty —', '— zostaw puste —'), kind: 'special' }];
  t.cols.forEach(function (c, i) { opts.push({ value: i, text: c.name }); });
  return opts;
}
function paintMatch() {
  var box = ui.matchBox, tpl = S.tpl, t = table(); box.replaceChildren();
  ui.matchCard.hidden = !(tpl && tpl.fields.length && t && t.rows.length);
  if (ui.matchCard.hidden) return;
  var n = t.rows.length; S.row = Math.max(0, Math.min(n - 1, S.row));
  var opts = colOptions();
  var rows = tpl.fields.map(function (f) {
    var m = S.map[f.name], v = valueOf(f.name, S.row), state = m === 'keep' || m === undefined ? 'keep' : (v === '' && m !== 'empty' ? 'blank' : '');
    return el('li', { class: 'pair' + (state === 'keep' ? ' miss' : '') },
      el('code', { class: 'pair-name', text: tag(f.name) }),
      chooser(L('Column for the field ', 'Kolumna dla pola ') + f.name, opts, m === undefined ? 'keep' : m, function (val) { S.map[f.name] = val; if (!S.patternTouched) S.pattern = defaultPattern(); forgetOutput(); paintMatch(); paintNames(); paintMake(); var b = ui.matchBox.querySelectorAll('.ch-btn')[tpl.fields.indexOf(f)]; if (b) b.focus(); }),
      el('span', { class: 'pair-val' + (state ? ' ' + state : '') }, state === 'keep' ? L('no column', 'brak kolumny') : state === 'blank' ? L('(empty in this row)', '(puste w tym wierszu)') : m === 'empty' ? L('(empty)', '(puste)') : (v.length > 120 ? v.slice(0, 120) + '…' : v)));
  });
  box.appendChild(el('ul', { class: 'pairs' }, rows));
  var step = function (d) { S.row = Math.max(0, Math.min(n - 1, S.row + d)); paintMatch(); (d < 0 ? ui.prevRow : ui.nextRow).focus(); };
  ui.prevRow = el('button', { class: 'ib', type: 'button', disabled: S.row === 0, title: L('Earlier row', 'Wcześniejszy wiersz'), 'aria-label': L('Earlier row', 'Wcześniejszy wiersz'), onclick: function () { step(-1); } }, icon('prev'));
  ui.nextRow = el('button', { class: 'ib', type: 'button', disabled: S.row >= n - 1, title: L('Next row', 'Następny wiersz'), 'aria-label': L('Next row', 'Następny wiersz'), onclick: function () { step(1); } }, icon('next'));
  box.appendChild(el('div', { class: 'row stepper' }, ui.prevRow, el('span', { class: 'rowno', role: 'status', text: L('Values from row ' + rowNo(S.row) + ' of the sheet (document ' + (S.row + 1) + ' of ' + n + ')', 'Wartości z wiersza ' + rowNo(S.row) + ' arkusza (dokument ' + (S.row + 1) + ' z ' + n + ')') }), ui.nextRow));
  // the text of the document for this row, with the values marked
  var value = function (name) { return valueOf(name, S.row); }, lines = [], shown = 0;
  (tpl.body ? tpl.body.paras : []).forEach(function (p) {
    if (shown >= 80 || !p.text.trim()) return;
    var text = p.fields.length ? fillPara(p, value, true).join('') : p.text, line = el('p'), bits = text.split(/(\u0001[^\u0002]*\u0002)/);
    bits.forEach(function (b) { if (b[0] === '\u0001') line.appendChild(el('mark', { text: b.slice(1, -1) || '\u00A0' })); else if (b) { b.split(/(\{\{[^{}\r\n]{1,200}\}\})/).forEach(function (x) { if (/^\{\{/.test(x)) line.appendChild(el('span', { class: 'left', text: x })); else if (x) line.appendChild(document.createTextNode(x)); }); } });
    lines.push(line); shown++;
  });
  ui.peekBtn = el('button', { class: 'btn quiet', type: 'button', id: 'peek', disabled: S.reading || S.templateReading, onclick: peek }, icon('next'), L('Open this row as a PDF', 'Otwórz ten wiersz jako PDF')); ui.peekSay = el('div', { class: 'odd' });
  box.appendChild(el('div', { class: 'row' }, ui.peekBtn)); box.appendChild(ui.peekSay);
  if (tpl.kind === 'pdf') return;
  box.appendChild(el('details', { class: 'preview', open: true }, el('summary', { text: L('The text of this document', 'Tekst tego dokumentu') }), el('div', { class: 'sheet', lang: '' }, lines),
    el('p', { class: 'hint', text: L('Only the text, to check the values. Fonts, tables, pictures, headers and footers stay as in the template and are not drawn here.', 'Sam tekst, do sprawdzenia wartości. Czcionki, tabele, obrazy, nagłówki i stopki zostają takie jak we wzorze i nie są tu rysowane.') })));
}
function paintNames() {
  var box = ui.namesBox, ok = S.tpl && S.tpl.fields.length && table() && table().rows.length;
  ui.namesCard.hidden = !ok;
  if (!ok) return;
  var names = fileNames();
  box.replaceChildren(el('span', { class: 'hint', text: L('For example: ', 'Na przykład: ') }), el('span', { text: names.slice(0, 3).join(', ') + (names.length > 3 ? ', …' : '') }));
  ui.pattern.value = S.pattern;
  var xl = S.data.kind === 'xlsx';
  ui.dates.hidden = !xl; ui.decimal.hidden = !xl;
  var r = range();
  var t = table(), docs = r.count + ' ' + plural(r.count, L('document', 'dokument'), L('documents', 'dokumenty'), 'dokumentów');
  if (!r.count) ui.rangeHint.textContent = L('The data is in rows ' + t.nums[0] + ' to ' + t.nums[t.rows.length - 1] + ' of the sheet. There is no row in the range you typed.', 'Dane są w wierszach arkusza od ' + t.nums[0] + ' do ' + t.nums[t.rows.length - 1] + '. W wpisanym zakresie nie ma żadnego wiersza.');
  else ui.rangeHint.textContent = L('The data is in rows ' + t.nums[0] + ' to ' + t.nums[t.rows.length - 1] + ' of the sheet. Now: rows ' + rowNo(r.from - 1) + ' to ' + rowNo(r.to - 1) + ', ' + docs + '.', 'Dane są w wierszach arkusza od ' + t.nums[0] + ' do ' + t.nums[t.rows.length - 1] + '. Teraz: wiersze od ' + rowNo(r.from - 1) + ' do ' + rowNo(r.to - 1) + ', ' + docs + '.');
}
function paintProgress() {
  var r = makeJob ? { count: makeJob.count } : range();
  ui.bar.max = r.count || 1; ui.bar.value = S.done;
  ui.state.textContent = L('Making documents: ' + S.done + ' of ' + r.count + '.', 'Tworzę dokumenty: ' + S.done + ' z ' + r.count + '.');
}
function paintMake() {
  var ok = S.tpl && S.tpl.fields.length && table() && table().rows.length;
  ui.makeCard.hidden = !ok;
  if (!ok) return;
  var r = range(), pr = problems(), notes = [];
  if (pr.keep.length) notes.push(el('p', { class: 'msg bad' }, icon('warn'), ' ', L('Fields without a column: ', 'Pola bez kolumny: ') + pr.keep.map(tag).join(', ') + (S.tpl.kind === 'pdf' ? L('. They stay as they are in the template.', '. Zostają takie jak we wzorze.') : L('. In the documents they will stay written like this. Choose a column for them in step 3, or choose “leave empty”.', '. W dokumentach zostaną zapisane właśnie tak. Wybierz dla nich kolumnę w kroku 3 albo „zostaw puste”.'))));
  if (pr.emptyCount) notes.push(el('p', { class: 'msg warn' }, L('Empty values: ' + pr.emptyCount + ', in sheet ' + plural(pr.emptyRows.length, 'row', 'rows') + ' ' + pr.emptyRows.join(', ') + (pr.more ? ' and more' : '') + '. In these places the documents will have nothing.', 'Puste wartości: ' + pr.emptyCount + ', w ' + plural(pr.emptyRows.length, 'wierszu', 'wierszach', 'wierszach') + ' arkusza ' + pr.emptyRows.join(', ') + (pr.more ? ' i dalszych' : '') + '. W tych miejscach w dokumentach nie będzie nic.')));
  if (pr.unused.length) notes.push(el('p', { class: 'hint', text: L('Columns that no field uses: ', 'Kolumny, których nie używa żadne pole: ') + pr.unused.slice(0, 12).join(', ') + (pr.unused.length > 12 ? ', …' : '') + '.' }));
  if (r.count && !pr.keep.length && !pr.emptyCount) notes.push(el('p', { class: 'msg good', text: L('Every field has a column and no value is empty.', 'Każde pole ma kolumnę i żadna wartość nie jest pusta.') }));
  var state = Object.assign({}, S, { odd: {} }); fileNames(state);
  for (var row = r.from - 1; row < r.to; row++) S.tpl.fields.forEach(function (f) { valueOf(f.name, row, state); });
  oddTexts(state.odd).forEach(function (text) { notes.push(el('p', { class: 'msg warn', text: text })); });
  ui.notes.replaceChildren.apply(ui.notes, notes);
  ui.makeBtn.hidden = S.busy; ui.makeBtn.disabled = !r.count || S.reading || S.templateReading; ui.makeBtn.replaceChildren(icon('copy'), L('Make ' + r.count + ' ' + plural(r.count, 'document', 'documents'), 'Utwórz ' + r.count + ' ' + plural(r.count, 'dokument', 'dokumenty', 'dokumentów')));
  ui.stopBtn.hidden = !S.busy; ui.bar.hidden = !S.busy;
  if (S.busy) paintProgress(); else ui.state.textContent = '';
  ui.outErr.textContent = S.outError ? reason(S.outError) : '';
  ui.outBox.hidden = !S.out;
  ui.format.hidden = S.tpl.kind === 'pdf'; ui.flat.hidden = S.tpl.kind !== 'pdf'; ui.pdfHint.hidden = !(S.tpl.kind !== 'pdf' && S.format === 'pdf');
  if (S.out) {
    ui.oddBox.replaceChildren.apply(ui.oddBox, S.out.odd.map(function (t) { return el('p', { class: 'msg warn', text: t }); }));
    var one = S.out.count === 1;
    ui.outText.textContent = one ? L('Done: 1 document.', 'Gotowe: 1 dokument.') : L('Done: ' + S.out.count + ' documents in one ZIP file, ' + size(S.out.zip.size) + '.', 'Gotowe: ' + S.out.count + ' ' + plural(S.out.count, 'dokument', 'dokumenty', 'dokumentów') + ' w jednym pliku ZIP, ' + size(S.out.zip.size) + '.');
    ui.saveOut.replaceChildren(icon('save'), one ? L('Save the document', 'Zapisz dokument') : L('Save the ZIP file', 'Zapisz plik ZIP'));
    ui.outNames.replaceChildren.apply(ui.outNames, S.out.names.slice(0, 8).map(function (n) { return el('li', { text: n }); }).concat(S.out.names.length > 8 ? [el('li', { class: 'hint', text: L('and ' + (S.out.names.length - 8) + ' more', 'i jeszcze ' + (S.out.names.length - 8)) })] : []));
  }
}
function paintAll() { closeList(); paintTemplate(); paintData(); paintMatch(); paintNames(); paintMake(); ui.again.hidden = !(S.tpl || S.data || S.tplError || S.dataError || S.templateReading); }

function seg(legend, name, options, value, onpick) {
  return el('fieldset', { class: 'seg' }, el('legend', { text: legend }), options.map(function (o) {
    return el('label', null, el('input', { type: 'radio', name: name, value: o[0], checked: o[0] === value, onchange: function () { onpick(o[0]); } }), el('span', { text: o[1] }));
  }));
}

var drawnLang = null;
function draw(body) {
  if (drawnLang !== lang) forgetOutput(); drawnLang = lang;
  ui = {}; openList = null;
  // the sentence from the shared part is not true for this tool: it carries a library and fonts
  var sheet = root.querySelector('dialog.about'), old = L('It uses no code from other projects.', 'Nie ma w nim kodu z innych projektów.');
  Array.prototype.forEach.call(sheet.querySelectorAll('p'), function (p) {
    if (p.textContent.indexOf(old) >= 0) p.textContent = L('This file is its own source code: open it in a text editor. The code of the tool itself is not squeezed or hidden. One library from another project is inside, in readable form: pdf-lib. There are also four families of open fonts, made from Carlito and Liberation, cut down and renamed. What was changed and their licences are in the licence text below.', 'Ten plik jest swoim własnym kodem źródłowym: otwórz go w edytorze tekstu. Kod samego narzędzia nie jest ściśnięty ani ukryty. W środku jest jedna biblioteka z innego projektu, w czytelnej postaci: pdf-lib. Są też cztery rodziny otwartych czcionek, zrobione z Carlito i Liberation, zmniejszone i z nowymi nazwami. Co w nich zmieniono i ich licencje są w tekście licencji poniżej.');
  });
  ui.tplIn = el('input', { type: 'file', class: 'sr', id: 'template', accept: '.docx,.docm,.dotx,.dotm,.pdf', tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) loadTemplate(f); } });
  ui.dataIn = el('input', { type: 'file', class: 'sr', id: 'data', accept: '.xlsx,.xlsm,.csv,.tsv,.txt', tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) loadData(f); } });
  ui.tplBox = el('div', { class: 'box' }); ui.dataBox = el('div', { class: 'box' });
  var drop = function (card, load) {
    var depth = 0;
    card.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; card.classList.add('over'); });
    card.addEventListener('dragover', function (e) { e.preventDefault(); });
    card.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; card.classList.remove('over'); } });
    card.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; card.classList.remove('over'); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) load(f); });
    return card;
  };
  var tplCard = drop(el('section', { class: 'card step', 'aria-labelledby': 'h1' }, el('h2', { id: 'h1', text: L('1. Template', '1. Wzór') }),
    el('p', { class: 'hint', text: L('A Word document (DOCX) in which the places for data are written as names in double curly brackets, for example {{NAME}}. Or a PDF with form fields.', 'Dokument Worda (DOCX), w którym miejsca na dane są zapisane jako nazwy w podwójnych nawiasach klamrowych, na przykład {{NAZWA}}. Albo PDF z polami formularza.') }),
    ui.tplIn, fileBox(ui.tplIn, L('Choose the template', 'Wybierz wzór')), ui.tplBox), loadTemplate);
  var dataCard = drop(el('section', { class: 'card step', 'aria-labelledby': 'h2' }, el('h2', { id: 'h2', text: L('2. Data', '2. Dane') }),
    el('p', { class: 'hint', text: L('A spreadsheet (XLSX) or a CSV file. The first row holds the names of the columns. Each next row gives one document.', 'Arkusz (XLSX) albo plik CSV. W pierwszym wierszu są nazwy kolumn. Każdy następny wiersz daje jeden dokument.') }),
    ui.dataIn, fileBox(ui.dataIn, L('Choose the data', 'Wybierz dane')), ui.dataBox), loadData);

  ui.again = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: function () { dataTurn++; templateTurn++; S.reading = false; S.templateReading = false; S.tpl = null; S.data = null; S.tplError = ''; S.dataError = ''; S.map = {}; forgetOutput(); S.pattern = ''; S.patternTouched = false; S.from = ''; S.to = ''; paintAll(); ui.first.focus(); } }, icon('bin'), L('Start over', 'Zacznij od nowa'));
  ui.first = el('button', { class: 'btn quiet', type: 'button', onclick: function () { trySamples(); } }, icon('copy'), L('Try it with the samples', 'Wypróbuj na wzorach'));
  var start = el('section', { class: 'card intro', 'aria-label': L('Samples', 'Wzory do pobrania') },
    el('p', { class: 'lead', text: L('One document for every row of a spreadsheet', 'Jeden dokument dla każdego wiersza arkusza') }),
    el('p', { class: 'hint', text: L('New here? The tool can write a sample template and a sample spreadsheet for you. The people in them are made up.', 'Pierwszy raz? Narzędzie może napisać dla Ciebie przykładowy wzór i przykładowy arkusz. Osoby w nich są zmyślone.') }),
    el('div', { class: 'row' }, ui.first,
      el('button', { class: 'btn quiet', type: 'button', onclick: async function () { download(await sampleTemplate(), sampleNames()[0]); } }, icon('save'), L('Save the sample template', 'Zapisz przykładowy wzór')),
      el('button', { class: 'btn quiet', type: 'button', onclick: async function () { download(await sampleSheet(), sampleNames()[1]); } }, icon('save'), L('Save the sample spreadsheet', 'Zapisz przykładowy arkusz')),
      ui.again));

  ui.matchBox = el('div', { class: 'box' });
  ui.matchCard = el('section', { class: 'card step', hidden: true, 'aria-labelledby': 'h3' }, el('h2', { id: 'h3', text: L('3. Fields and columns', '3. Pola i kolumny') }),
    el('p', { class: 'hint', text: L('Each field of the template gets the value of one column. Columns with the same name as a field are chosen for you.', 'Każde pole wzoru dostaje wartość z jednej kolumny. Kolumny o tej samej nazwie co pole są wybrane za Ciebie.') }), ui.matchBox);

  ui.pattern = el('input', { class: 'in', type: 'text', id: 'pattern', autocomplete: 'off', spellcheck: 'false', maxlength: '200', oninput: function (e) { S.pattern = e.target.value; S.patternTouched = true; forgetOutput(); paintNames(); paintMake(); } });
  ui.namesBox = el('p', { class: 'names' });
  ui.dates = seg(L('Dates', 'Daty'), 'dates', [['auto', L('As in the sheet', 'Jak w arkuszu')], ['dmy', '31.12.2026'], ['iso', '2026-12-31'], ['long', L('31 December 2026', '31 grudnia 2026')], ['mdy', '12/31/2026']], S.dates, async function (v) { S.dates = v; forgetOutput(); paintMatch(); paintNames(); paintMake(); });
  ui.decimal = seg(L('Numbers', 'Liczby'), 'decimal', [[',', '1 234,50'], ['.', '1,234.50']], S.decimal || (lang === 'pl' ? ',' : '.'), function (v) { S.decimal = v; forgetOutput(); paintMatch(); paintNames(); paintMake(); });
  var rangeIn = function (id, label, key) { return el('label', { class: 'num' }, el('span', { class: 'lab', text: label }), el('input', { class: 'in', type: 'text', inputmode: 'numeric', id: id, autocomplete: 'off', maxlength: '6', placeholder: key === 'from' ? L('first', 'pierwszy') : L('last', 'ostatni'), value: S[key] || '', oninput: function (e) { var n = parseInt(e.target.value.replace(/\D/g, ''), 10); S[key] = n >= 1 ? String(n) : ''; forgetOutput(); paintNames(); paintMake(); } })); };
  ui.rangeHint = el('p', { class: 'hint' });
  ui.namesCard = el('section', { class: 'card step', hidden: true, 'aria-labelledby': 'h4' }, el('h2', { id: 'h4', text: L('4. Names and details', '4. Nazwy i szczegóły') }),
    el('label', { class: 'lab', for: 'pattern', text: L('Names of the files', 'Nazwy plików') }), ui.pattern,
    el('p', { class: 'hint', text: L('You can use fields here too, for example {{NAME}}. Signs that a file name cannot have are taken out, and two files never get the same name.', 'Tu też można używać pól, na przykład {{NAZWA}}. Znaki, których nazwa pliku mieć nie może, są usuwane, a dwa pliki nigdy nie dostają tej samej nazwy.') }),
    ui.namesBox, ui.dates, ui.decimal,
    el('div', { class: 'row range' }, rangeIn('from', L('From row', 'Od wiersza'), 'from'), rangeIn('to', L('To row', 'Do wiersza'), 'to')), ui.rangeHint);

  ui.notes = el('div', { class: 'notes' });
  ui.makeBtn = el('button', { class: 'btn big', type: 'button', id: 'make', onclick: make });
  ui.stopBtn = el('button', { class: 'btn quiet', type: 'button', hidden: true, onclick: function () { S.stop = true; } }, icon('close'), L('Stop', 'Zatrzymaj'));
  ui.bar = el('progress', { hidden: true, 'aria-label': L('Progress', 'Postęp') });
  ui.state = el('p', { class: 'state', role: 'status' });
  ui.outErr = el('p', { class: 'msg bad', role: 'alert' });
  ui.outText = el('p', { class: 'sum', role: 'status' });
  ui.saveOut = el('button', { class: 'btn big', type: 'button', id: 'saveout', onclick: function () { if (S.out.single) download(S.out.single, S.out.names[0]); else download(S.out.zip, S.out.zipName); } });
  ui.outNames = el('ul', { class: 'outnames' });
  ui.oddBox = el('div', { class: 'odd' });
  ui.outBox = el('div', { class: 'out', hidden: true }, ui.outText, ui.saveOut, ui.outNames, ui.oddBox);
  ui.format = seg(L('Save as', 'Zapisz jako'), 'format', [['docx', 'Word (DOCX)'], ['pdf', 'PDF']], S.format, function (v) { S.format = v; forgetOutput(); paintNames(); paintMake(); });
  ui.flat = seg(L('Fields in the documents', 'Pola w dokumentach'), 'flat', [['flat', L('Turn into plain text', 'Zamień na zwykły tekst')], ['form', L('Leave a form to edit', 'Zostaw formularz do edycji')]], S.flat ? 'flat' : 'form', function (v) { S.flat = v === 'flat'; forgetOutput(); paintMake(); });
  ui.pdfHint = el('p', { class: 'hint', hidden: true, text: L('The tool lays out the pages by itself, so a PDF can differ a little from the look in Word. Open one row in step 3 to see it first.', 'Narzędzie samo układa strony, więc PDF może się trochę różnić od wyglądu w Wordzie. Najpierw otwórz jeden wiersz w kroku 3 i zobacz.') });
  ui.makeCard = el('section', { class: 'card step', hidden: true, 'aria-labelledby': 'h5' }, el('h2', { id: 'h5', text: L('5. Documents', '5. Dokumenty') }), ui.format, ui.pdfHint, ui.flat, ui.notes, el('div', { class: 'row' }, ui.makeBtn, ui.stopBtn), ui.bar, ui.state, ui.outErr, ui.outBox);

  body.appendChild(el('div', { class: 'flow' }, start, el('div', { class: 'two' }, tplCard, dataCard), ui.matchCard, ui.namesCard, ui.makeCard));
  root.addEventListener('mousedown', function (e) { if (openList && !(e.target.closest && e.target.closest('.ch'))) closeList(); });
  // the texts of dates and numbers follow the language: after a change of language the sheet is read again
  if (S.data && S.data.kind === 'xlsx' && S.data.raw) { var d = S.data; d.table = toTable(d.raw, function (c) { return c === undefined ? '' : cellText(c, d.book, how()); }); }
  paintAll();
}

window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Fill'; },
  /** The sign of this tool: a sheet with a line of text and a field filled in. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('rect', { x: 5.5, y: 3.5, width: 21, height: 25, rx: 2.5, fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('path', { d: 'M10 10h12', fill: 'none', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linecap': 'round' }),
      svg('rect', { x: 9.5, y: 15.5, width: 13, height: 7, rx: 1.5, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }));
  },
  about: function () {
    return {
      does: [
        L('Takes a Word template with fields like {{NAME}}, or a PDF with form fields, and a spreadsheet. It makes one document for each row: the values from the columns go into the fields.', 'Bierze wzór w Wordzie z polami takimi jak {{NAZWA}} albo PDF z polami formularza oraz arkusz. Tworzy jeden dokument dla każdego wiersza: wartości z kolumn trafiają do pól.'),
        L('Documents from a Word template can be saved as Word or as PDF. The PDF has real text that can be searched and copied.', 'Dokumenty z wzoru w Wordzie można zapisać jako Word albo jako PDF. W PDF jest prawdziwy tekst, który da się wyszukać i skopiować.'),
        L('Fields are found in the text, in tables, headers, footers, footnotes and text boxes, also when Word has split a field into pieces. Everything else in the template (fonts, pictures, layout) is copied as it is. The data can be an XLSX file (dates, numbers, results of formulas, several sheets) or a CSV file (comma, semicolon or tab; UTF-8 or Windows-1250).', 'Pola są znajdowane w tekście, tabelach, nagłówkach, stopkach, przypisach i polach tekstowych, także wtedy, gdy Word podzielił pole na kawałki. Cała reszta wzoru (czcionki, obrazy, układ) jest kopiowana bez zmian. Dane mogą być plikiem XLSX (daty, liczby, wyniki formuł, kilka arkuszy) albo CSV (przecinek, średnik lub tabulator; UTF-8 lub Windows-1250).')
      ],
      data: [
        L('The files are read by your own browser, on your device. They are not sent anywhere. Close the tab and nothing is left.', 'Pliki czyta Twoja przeglądarka, na Twoim urządzeniu. Nie są nigdzie wysyłane. Gdy zamkniesz kartę, nic po nich nie zostaje.'),
        L('The template and the spreadsheet are only read. The documents are new files.', 'Wzór i arkusz są tylko czytane. Dokumenty są nowymi plikami.')
      ],
      cannot: [
        L('A value always goes in as plain text, with the look of the place where the field stands. It cannot bring its own bold, a picture, a table or a list with it.', 'Wartość zawsze trafia jako zwykły tekst, z wyglądem miejsca, w którym stoi pole. Nie może przynieść własnego pogrubienia, obrazu, tabeli ani listy.'),
        L('There are no conditions and no repeated parts: a row cannot switch a paragraph off or add rows to a table.', 'Nie ma warunków ani powtarzanych części: wiersz nie może wyłączyć akapitu ani dopisać wierszy do tabeli.'),
        L('A field has to fit in one paragraph. Fields in charts, in diagrams and in the properties of the document are not filled in. Word’s own mail merge fields are left alone.', 'Pole musi się mieścić w jednym akapicie. Pola na wykresach, na diagramach i we właściwościach dokumentu nie są wypełniane. Własne pola korespondencji seryjnej Worda zostają nietknięte.'),
        L('A PDF from a Word template is laid out by this tool, not by Word. Lines and pages can break in other places, above all with fonts other than Calibri, Arial and Times New Roman. Charts, diagrams and unusual shapes are left out, footnotes go to the end. The tool says so when it happens. When every detail of the look matters, save as Word.', 'PDF z wzoru w Wordzie układa to narzędzie, a nie Word. Wiersze i strony mogą się łamać w innych miejscach, zwłaszcza przy czcionkach innych niż Calibri, Arial i Times New Roman. Wykresy, diagramy i nietypowe kształty są pomijane, a przypisy trafiają na koniec. Narzędzie mówi, gdy tak się stało. Gdy liczy się każdy szczegół wyglądu, zapisz jako Word.'),
        L('A PDF template needs form fields. Names in curly brackets in an ordinary PDF are not found. A signature in the template is not valid in the new files, so it is taken out.', 'Wzór PDF musi mieć pola formularza. Nazwy w nawiasach klamrowych w zwykłym PDF nie są znajdowane. Podpis elektroniczny z wzoru nie byłby ważny w nowych plikach, więc jest usuwany.'),
        L('Numbers and dates are written after the format of their cells, but not every format of a spreadsheet is known: fractions, scientific notation and formats with conditions come out as plain numbers. Dates that follow the settings of a computer have no one right text, so choose how to write them. Check a few documents before you send them.', 'Liczby i daty są zapisywane według formatu komórek, ale nie każdy format arkusza jest znany: ułamki, zapis naukowy i formaty z warunkami wychodzą jako zwykłe liczby. Daty, które zależą od ustawień komputera, nie mają jednego dobrego zapisu, więc wybierz, jak je pisać. Sprawdź kilka dokumentów, zanim je wyślesz.'),
        L('A formula without a saved result is read as empty. Hidden rows and columns are read like the others. Old formats (DOC, XLS), OpenDocument files and files with a password are not read.', 'Formuła bez zapisanego wyniku jest czytana jako pusta. Ukryte wiersze i kolumny są czytane tak jak pozostałe. Stare formaty (DOC, XLS), pliki OpenDocument i pliki z hasłem nie są czytane.'),
        L('What a Word template carries besides the text (author, comments, tracked changes) goes into every Word document.', 'To, co wzór w Wordzie niesie poza tekstem (autor, komentarze, śledzone zmiany), trafia do każdego dokumentu Worda.'),
        L('Limits: ' + MOST.rows + ' rows, ' + Math.round(MOST.template / 1e6) + ' MB for each file, ' + Math.round(MOST.out / 1e6) + ' MB of documents in one go.', 'Limity: ' + MOST.rows + ' wierszy, ' + Math.round(MOST.template / 1e6) + ' MB na każdy plik, ' + Math.round(MOST.out / 1e6) + ' MB dokumentów naraz.')
      ],
      rights: [
        L('Word and Excel are products of Microsoft. DOCX, XLSX, PDF and CSV are names of formats. They are used here only to say what the tool works with. This tool is not connected with Microsoft.', 'Word i Excel to produkty firmy Microsoft. DOCX, XLSX, PDF i CSV to nazwy formatów. Służą tu tylko do tego, żeby powiedzieć, z czym narzędzie działa. Narzędzie nie jest związane z firmą Microsoft.')
      ]
    };
  },
  draw: draw
});
