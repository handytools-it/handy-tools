/* ==== docpdf.js: lays out a Word document (DOCX) on pages and writes them as a PDF with real text. Own code, made from the public description of the format
        (ECMA-376). It covers what letters, contracts and certificates are made of; what it cannot draw faithfully it reports in `notes`. ==== */

function kid(e, n) { if (e) for (var c = e.firstElementChild; c; c = c.nextElementSibling) if (c.nodeName === n) return c; return null; }
function kids(e, n) { var out = []; if (e) for (var c = e.firstElementChild; c; c = c.nextElementSibling) if (!n || c.nodeName === n) out.push(c); return out; }
function wv(e, n) { return e ? e.getAttribute(n || 'w:val') : null; }
function deep(e, n) { return e ? e.getElementsByTagName(n)[0] || null : null; }
function tw(s, or) { if (s === null || s === undefined || s === '') return or; var m = /^(-?[\d.]+)(pt|in|cm|mm|pc)?$/.exec(s); if (!m) return or; var x = +m[1]; return m[2] === 'pt' ? x : m[2] === 'in' ? x * 72 : m[2] === 'cm' ? x * 28.3465 : m[2] === 'mm' ? x * 2.83465 : m[2] === 'pc' ? x * 12 : x / 20; }
function onoff(e) { var v = wv(e); return !(v === '0' || v === 'false' || v === 'off'); }
function over(a) { for (var i = 1; i < arguments.length; i++) { var b = arguments[i]; if (b) for (var k in b) if (b[k] !== undefined) a[k] = b[k]; } return a; }
function hue(v) { return v && /^[0-9A-Fa-f]{6}$/.test(v) ? v.toUpperCase() : null; }
var EMU = 12700;
var MARKER = { yellow: 'FFFF00', green: '00FF00', cyan: '00FFFF', magenta: 'FF00FF', blue: '0000FF', red: 'FF0000', darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000', darkGray: '808080', lightGray: 'C0C0C0', black: '000000', white: 'FFFFFF' };
/** Signs of the two picture fonts of Word, as ordinary signs. The boxes and ticks are drawn. */
var WING = { 0x6F: '☐', 0xA8: '☐', 0x71: '□', 0x72: '□', 0xA7: '▪', 0x6E: '■', 0x6C: '●', 0x9F: '•', 0xD8: '›', 0xFC: '✓', 0xFB: '✗', 0xFE: '☑', 0xFD: '☒', 0xE0: '→', 0xDF: '←', 0x76: '◊', 0x75: '◊' }, SYMB = { 0xB7: '•', 0xA8: '◊', 0xAE: '→', 0xA7: '▪', 0x2D: '−', 0xB3: '≥', 0xA3: '≤', 0xB1: '±', 0xB4: '×', 0xD2: '®', 0xD3: '©', 0xD4: '™' };
var DRAWN = { '☐': 0, '☑': 1, '☒': 2, '✓': 3, '✔': 3, '✗': 4, '✘': 4 };

/** What a font of the template is drawn with. The first three groups have letters of exactly the same width as the originals. */
function family(name, notes) {
  var n = (name || '').toLowerCase().trim();
  if (!n) return 'serif';
  if (/^(calibri|carlito)( light)?$/.test(n)) return 'humanist';
  if (/^(arial|helvetica|helvetica neue|liberation sans|arimo)$/.test(n)) return 'sans';
  if (/^(times|times new roman|liberation serif|tinos)$/.test(n)) return 'serif';
  if (/^(courier|courier new|liberation mono|cousine)$/.test(n)) return 'mono';
  if (/^(symbol|wingdings|wingdings 2|wingdings 3|webdings|segoe ui symbol|ms gothic)$/.test(n)) return 'sans';
  notes.fonts[name] = true;
  if (/consol|mono|code|menlo|monaco/.test(n)) return 'mono';
  if (/cambria|georgia|garamond|palatino|antiqua|century|bookman|baskerville|constantia|didot|caslon|minion|serif(?<!sans.serif)|bodoni|rockwell|sylfaen|roman/.test(n) && !/century gothic/.test(n)) return 'serif';
  return /aptos|segoe|candara|corbel|lato|open sans|trebuchet|gill|optima|myriad/.test(n) ? 'humanist' : 'sans';
}

function readR(e, th) {
  var r = {}; if (!e) return r;
  kids(e).forEach(function (c) {
    var v = wv(c);
    switch (c.nodeName) {
      case 'w:rStyle': r.style = v; break;
      case 'w:rFonts': var t = c.getAttribute('w:asciiTheme') || c.getAttribute('w:hAnsiTheme'), f = t ? (/^major/.test(t) ? th.major : th.minor) : c.getAttribute('w:ascii') || c.getAttribute('w:hAnsi'); if (f) r.font = f; break;
      case 'w:sz': r.size = +v / 2 || undefined; break;
      case 'w:b': r.b = onoff(c); break; case 'w:i': r.i = onoff(c); break;
      case 'w:strike': case 'w:dstrike': r.strike = onoff(c); break;
      case 'w:u': r.u = v !== 'none' && v !== null; break;
      case 'w:caps': r.caps = onoff(c); break; case 'w:smallCaps': r.small = onoff(c); break;
      case 'w:vanish': r.hide = onoff(c); break;
      case 'w:color': r.color = hue(v) || (v === 'auto' ? '' : undefined); break;
      case 'w:highlight': r.mark = MARKER[v] || ''; break;
      case 'w:shd': r.shd = hue(c.getAttribute('w:fill')) || ''; break;
      case 'w:vertAlign': r.va = v; break;
      case 'w:position': r.up = +v / 2; break;
      case 'w:spacing': r.track = tw(v, 0); break;
    }
  });
  return r;
}
function readBorder(e) { if (!e) return undefined; var v = wv(e); if (!v || v === 'nil' || v === 'none') return null; return { w: Math.max(.25, (+e.getAttribute('w:sz') || 4) / 8), c: hue(e.getAttribute('w:color')) || '000000', gap: +e.getAttribute('w:space') || 0, dash: /dash/i.test(v) ? 3 : /dot/i.test(v) ? 1 : 0, two: v === 'double' }; }
function readBorders(e) { if (!e) return undefined; var o = {}; [['top', 'w:top'], ['bottom', 'w:bottom'], ['left', 'w:left'], ['left', 'w:start'], ['right', 'w:right'], ['right', 'w:end'], ['ih', 'w:insideH'], ['iv', 'w:insideV'], ['between', 'w:between']].forEach(function (p) { var b = readBorder(kid(e, p[1])); if (b !== undefined) o[p[0]] = b; }); return o; }
function readP(e, th) {
  var p = {}; if (!e) return p;
  kids(e).forEach(function (c) {
    var v = wv(c), a = function (n) { return c.getAttribute('w:' + n); };
    switch (c.nodeName) {
      case 'w:pStyle': p.style = v; break;
      case 'w:jc': p.jc = v === 'start' ? 'left' : v === 'end' ? 'right' : v === 'distribute' ? 'both' : v; break;
      case 'w:ind':
        var l = tw(a('left') || a('start')), r = tw(a('right') || a('end')); if (l !== undefined) p.il = l; if (r !== undefined) p.ir = r;
        if (a('hanging') !== null) p.first = -tw(a('hanging'), 0); else if (a('firstLine') !== null) p.first = tw(a('firstLine'), 0); break;
      case 'w:spacing':
        if (a('before') !== null) p.before = tw(a('before'), 0); if (a('after') !== null) p.after = tw(a('after'), 0);
        if (onoffAttr(a('beforeAutospacing'))) p.before = 14; if (onoffAttr(a('afterAutospacing'))) p.after = 14;
        if (a('line') !== null) { p.rule = a('lineRule') || 'auto'; p.line = p.rule === 'auto' ? +a('line') / 240 : tw(a('line'), 12); } break;
      case 'w:keepNext': p.next = onoff(c); break; case 'w:keepLines': p.whole = onoff(c); break;
      case 'w:pageBreakBefore': p.brk = onoff(c); break; case 'w:widowControl': p.widow = onoff(c); break;
      case 'w:contextualSpacing': p.ctx = onoff(c); break;
      case 'w:tabs': p.tabs = kids(c, 'w:tab').map(function (t) { return { at: tw(t.getAttribute('w:pos'), 0), kind: wv(t), lead: t.getAttribute('w:leader') }; }); break;
      case 'w:numPr': var n = kid(c, 'w:numId'), i = kid(c, 'w:ilvl'); p.num = n ? wv(n) : undefined; p.lvl = i ? +wv(i) : undefined; break;
      case 'w:shd': p.shd = hue(a('fill')) || ''; break;
      case 'w:pBdr': p.box = readBorders(c); break;
      case 'w:rPr': p.markR = readR(c, th); break;
      case 'w:sectPr': p.sect = c; break;
    }
  });
  return p;
}
function onoffAttr(v) { return v === '1' || v === 'true' || v === 'on'; }
function readCell(e) {
  var o = {}; if (!e) return o; var s = kid(e, 'w:shd'), b = kid(e, 'w:tcBorders'), m = kid(e, 'w:tcMar'), v = kid(e, 'w:vAlign');
  if (s) o.shd = hue(s.getAttribute('w:fill')) || ''; if (b) o.box = readBorders(b); if (m) o.mar = readMar(m); if (v) o.va = wv(v); return o;
}
function readMar(e) { var o = {}; if (!e) return o; [['t', 'w:top'], ['b', 'w:bottom'], ['l', 'w:left'], ['l', 'w:start'], ['r', 'w:right'], ['r', 'w:end']].forEach(function (p) { var c = kid(e, p[1]); if (c && c.getAttribute('w:type') !== 'pct') o[p[0]] = tw(c.getAttribute('w:w'), 0); }); return o; }
/** Tabs of a style and of the paragraph itself add up; "clear" takes one away. */
function mergeTabs(a, b) { var out = (a || []).filter(function (t) { return !(b || []).some(function (x) { return Math.abs(x.at - t.at) < .5; }); }); return out.concat((b || []).filter(function (t) { return t.kind !== 'clear'; })).sort(function (x, y) { return x.at - y.at; }); }
function overP(a) { for (var i = 1; i < arguments.length; i++) { var b = arguments[i]; if (!b) continue; var tabs = b.tabs ? mergeTabs(a.tabs, b.tabs) : a.tabs, box = b.box ? over({}, a.box, b.box) : a.box; over(a, b); a.tabs = tabs; a.box = box; } return a; }

function roman(n) { if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n); var o = '', t = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; t.forEach(function (p) { while (n >= p[0]) { o += p[1]; n -= p[0]; } }); return o; }
function countAs(n, fmt) {
  if (/^(lower|upper)(Letter|Roman)$/.test(fmt) && (!Number.isInteger(n) || n < 1 || n > 3999)) return String(n);
  switch (fmt) {
    case 'lowerLetter': case 'upperLetter': var c = String.fromCharCode(97 + (n - 1) % 26), s = ''; for (var i = 0; i <= Math.floor((n - 1) / 26); i++) s += c; return n < 1 ? '' : fmt === 'upperLetter' ? s.toUpperCase() : s;
    case 'lowerRoman': return roman(n); case 'upperRoman': return roman(n).toUpperCase(); case 'decimalZero': return (n < 10 ? '0' : '') + n; case 'none': return ''; default: return String(n);
  }
}

/** The things that are the same for every row of data: styles, numbering, settings. */
async function docRead(text) {
  var dom = function (s) { if (!s) return null; var d = new DOMParser().parseFromString(s, 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw fail('broken'); return d.documentElement; };
  var D = { dom: dom, styles: {}, nums: {}, th: { major: '', minor: '' }, tab: 36, evenOdd: false, compat: 15 };
  var th = dom(await text('word/theme/theme1.xml')), face = function (n) { var f = deep(th, n), l = f && kid(f, 'a:latin'); return (l && l.getAttribute('typeface')) || ''; }; if (th) D.th = { major: face('a:majorFont'), minor: face('a:minorFont') };
  var se = dom(await text('word/settings.xml')); if (se) { D.tab = tw(wv(kid(se, 'w:defaultTabStop')), 36) || 36; D.evenOdd = !!kid(se, 'w:evenAndOddHeaders') && onoff(kid(se, 'w:evenAndOddHeaders')); D.compat = 12; kids(kid(se, 'w:compat'), 'w:compatSetting').forEach(function (c) { if (c.getAttribute('w:name') === 'compatibilityMode') D.compat = +wv(c); }); }
  var st = dom(await text('word/styles.xml')), dd = kid(st, 'w:docDefaults');
  D.r0 = over({ font: '', size: 10 }, readR(kid(kid(dd, 'w:rPrDefault'), 'w:rPr'), D.th)); D.p0 = overP({ il: 0, ir: 0, first: 0, before: 0, after: 0, line: 1, rule: 'auto', widow: true, jc: 'left' }, readP(kid(kid(dd, 'w:pPrDefault'), 'w:pPr'), D.th));
  kids(st, 'w:style').forEach(function (s) {
    var o = { based: wv(kid(s, 'w:basedOn')), r: readR(kid(s, 'w:rPr'), D.th), p: readP(kid(s, 'w:pPr'), D.th), type: s.getAttribute('w:type') }, id = s.getAttribute('w:styleId');
    if (o.type === 'table') { var tp = kid(s, 'w:tblPr'); o.box = readBorders(kid(tp, 'w:tblBorders')); o.mar = readMar(kid(tp, 'w:tblCellMar')); o.cell = readCell(kid(s, 'w:tcPr')); o.band = +wv(kid(tp, 'w:tblStyleRowBandSize')) || 1; o.cond = {}; kids(s, 'w:tblStylePr').forEach(function (c) { o.cond[c.getAttribute('w:type')] = { r: readR(kid(c, 'w:rPr'), D.th), p: readP(kid(c, 'w:pPr'), D.th), cell: readCell(kid(c, 'w:tcPr')) }; }); }
    D.styles[id] = o; if (onoffAttr(s.getAttribute('w:default'))) D['def_' + o.type] = id;
  });
  D.style = function (id) { // a style with everything it stands on
    var s = D.styles[id]; if (!s) return { r: {}, p: {} }; if (s.all) return s.all; s.all = { r: {}, p: {} };
    var b = s.based && s.based !== id ? D.style(s.based) : { r: {}, p: {} }; var a = { r: over({}, b.r, s.r), p: overP({}, b.p, s.p) };
    if (s.type === 'table') { a.box = over({}, b.box, s.box); a.mar = over({}, b.mar, s.mar); a.cell = over({}, b.cell, s.cell); a.band = s.band; a.cond = over({}, b.cond, s.cond); }
    return (s.all = a);
  };
  var nu = dom(await text('word/numbering.xml')), abs = {}, level = function (l) { return { start: wv(kid(l, 'w:start')) === null ? 1 : +wv(kid(l, 'w:start')), fmt: wv(kid(l, 'w:numFmt')) || 'decimal', text: wv(kid(l, 'w:lvlText')) || '', suff: wv(kid(l, 'w:suff')) || 'tab', legal: !!kid(l, 'w:isLgl'), restart: wv(kid(l, 'w:lvlRestart')), p: readP(kid(l, 'w:pPr'), D.th), r: readR(kid(l, 'w:rPr'), D.th), style: wv(kid(l, 'w:pStyle')) }; };
  kids(nu, 'w:abstractNum').forEach(function (a) { var o = { id: a.getAttribute('w:abstractNumId'), lv: {}, link: wv(kid(a, 'w:numStyleLink')) }; kids(a, 'w:lvl').forEach(function (l) { o.lv[l.getAttribute('w:ilvl')] = level(l); }); abs[o.id] = o; });
  kids(nu, 'w:num').forEach(function (n) { var a = abs[wv(kid(n, 'w:abstractNumId'))] || { id: '?', lv: {} }; if (a.link) { var via = D.style(a.link).p.num; a.via = via; } var o = { abs: a, lv: over({}, a.lv), start: {} }; kids(n, 'w:lvlOverride').forEach(function (l) { var i = l.getAttribute('w:ilvl'), s = kid(l, 'w:startOverride'), f = kid(l, 'w:lvl'); if (f) o.lv[i] = level(f); if (s) o.start[i] = +wv(s); }); D.nums[n.getAttribute('w:numId')] = o; });
  for (var k in D.nums) if (D.nums[k].abs.via && D.nums[D.nums[k].abs.via]) D.nums[k] = D.nums[D.nums[k].abs.via];
  return D;
}

/** `src`: { text(name) → the XML of a part, already filled in, or undefined; bytes(name) → a file of the document }. `D` comes from docRead. */
async function docToPdf(src, D, title) {
  var notes = { fonts: {}, chars: {}, other: {} }, say = function (k) { notes.other[k] = true; };
  var pics = {}, rels = {}, fonts = {}, counts = {}, seenNum = {}, noteList = [], total = '';
  for (var fam = ['humanist', 'sans', 'serif'], i = 0; i < 3; i++) for (var k = 0; k < 4; k++) { var id = fam[i] + ['', '-b', '-i', '-bi'][k]; fonts[id] = await fontLoad(id); }
  fonts.mono = await fontLoad('mono');
  var doc = await PDFLib.PDFDocument.create(); doc.setTitle(title || ''); doc.setProducer('Handy Fill (handytools.it)'); doc.setCreator('Handy Fill');
  var placed = {}, fontOf = function (f) { return placed[f.id] || (placed[f.id] = fontInto(doc, f)); };

  var relsOf = async function (part) {
    if (rels[part]) return rels[part]; var o = {}, x = D.dom(await src.text(part.replace(/([^\/]+)$/, '_rels/$1.rels')));
    kids(x).forEach(function (r) { var t = r.getAttribute('Target') || ''; o[r.getAttribute('Id')] = r.getAttribute('TargetMode') === 'External' ? { url: t } : { file: t[0] === '/' ? t.slice(1) : 'word/' + t.replace(/^\.\//, '') }; });
    return (rels[part] = o);
  };
  /** Pictures are read before the layout, so that the layout itself needs no waiting. */
  var readPics = async function (root, part) {
    var R = await relsOf(part), all = [].slice.call(root.getElementsByTagName('a:blip')).map(function (b) { return b.getAttribute('r:embed'); }).concat([].slice.call(root.getElementsByTagName('v:imagedata')).map(function (b) { return b.getAttribute('r:id'); }));
    for (var i = 0; i < all.length; i++) { var f = R[all[i]] && R[all[i]].file; if (!f || pics[f] !== undefined) continue; pics[f] = null; var b = await src.bytes(f); if (!b) continue;
      try { pics[f] = b[0] === 0xFF && b[1] === 0xD8 ? await doc.embedJpg(b) : b[0] === 0x89 && b[1] === 0x50 ? await doc.embedPng(b) : null; } catch (e) { pics[f] = null; } }
  };

  var fontFor = function (r, ch) {
    var kind = (r.b ? 'b' : '') + (r.i ? 'i' : ''), base = r.fam || (r.fam = family(r.font, notes)), f = base === 'mono' ? fonts.mono : fonts[base + (kind ? '-' + kind : '')];
    if (ch === undefined || f.map[ch] !== undefined) return f;
    var other = ['sans', 'serif', 'humanist']; for (var i = 0; i < 3; i++) { var g = fonts[other[i] + (kind ? '-' + kind : '')]; if (g.map[ch] !== undefined) return g; }
    return null;
  };

  /* ---- a paragraph: its pieces ---- */
  var number = function (id, lvl) {
    if (!Number.isInteger(lvl) || lvl < 0 || lvl > 8) return null;
    var n = D.nums[id]; if (!n) return null; var key = n.abs.id, c = counts[key] || (counts[key] = {}), L = n.lv[lvl]; if (!L) return null;
    if (!seenNum[id]) { seenNum[id] = true; for (var o in n.start) c[o] = undefined; }
    for (var j = 0; j < lvl; j++) if (c[j] === undefined) c[j] = n.start[j] !== undefined ? n.start[j] : (n.lv[j] ? n.lv[j].start : 1);
    c[lvl] = c[lvl] === undefined ? (n.start[lvl] !== undefined ? n.start[lvl] : L.start) : c[lvl] + 1;
    for (var x in c) if (+x > lvl && !(n.lv[x] && n.lv[x].restart === '0')) c[x] = undefined;
    return { L: L, text: L.fmt === 'bullet' ? L.text : L.text.replace(/%(\d)/g, function (m, d) { var q = n.lv[d - 1]; return c[d - 1] === undefined ? '' : countAs(c[d - 1], L.legal ? 'decimal' : q ? q.fmt : 'decimal'); }) };
  };
  var addText = function (out, text, r, link, field) {
    if (r.hide || text === '') return; if (r.caps) text = text.toUpperCase();
    var pic = /wingdings/i.test(r.font || '') ? WING : /^symbol$/i.test(r.font || '') ? SYMB : null, size = r.size * (r.va === 'superscript' || r.va === 'subscript' ? .65 : 1), up = (r.up || 0) + (r.va === 'superscript' ? r.size * .35 : r.va === 'subscript' ? -r.size * .14 : 0);
    var run = '', f0 = null, s0 = 0, flush = function () { if (run) out.push({ t: 'x', s: run, f: f0, size: s0, r: r, up: up, link: link, field: field }); run = ''; };
    for (var i = 0; i < text.length; i++) {
      var ch = text[i], c = text.charCodeAt(i), s = size;
      if (c >= 0xF020 && c <= 0xF0FF) { var p = (pic || SYMB)[c - 0xF000]; if (!p && !pic) p = WING[c - 0xF000]; if (!p) notes.chars['(' + (r.font || 'symbol') + ')'] = true; ch = p || '•'; }
      else if (pic && c < 256 && pic[c]) ch = pic[c];
      if (c === 0xAD || c === 0x200B || c === 0x200C || c === 0x200D || c === 0xFEFF || c === 0xFE0E || c === 0xFE0F) continue;
      if (c >= 0x2000 && c <= 0x200A || c === 0x3000 || c === 0x202F) ch = c === 0x202F ? '\u00A0' : ' ';
      if (DRAWN[ch] !== undefined) { flush(); out.push({ t: 'm', kind: DRAWN[ch], w: s * .86, size: s, r: r, up: up, f: fontFor(r) }); continue; }
      if (r.small && ch !== ch.toUpperCase()) { ch = ch.toUpperCase(); s = size * .8; }
      if (c >= 0xD800 && c <= 0xDFFF) { if (c < 0xDC00) { notes.chars[text.substr(i, 2)] = true; ch = '□'; } else continue; }
      var f = fontFor(r, ch.charCodeAt(0)); if (!f) { notes.chars[ch] = true; ch = '□'; f = fontFor(r, 0x25A1); }
      if (f !== f0 || s !== s0) { flush(); f0 = f; s0 = s; } run += ch;
    }
    flush();
  };
  var picBox = function (blipId, R, w, h, crop) { var f = R[blipId] && R[blipId].file, p = f && pics[f]; if (!p) { say('image'); return [{ k: 'r', x: 0, y: 0, w: w, h: h, line: { w: .5, c: 'AAAAAA' } }]; } return [{ k: 'i', x: 0, y: 0, w: w, h: h, img: p, crop: crop }]; };
  var fillOf = function (e) { var f = kid(e, 'a:solidFill'), c = kid(f, 'a:srgbClr'); return c ? hue(c.getAttribute('val')) : f ? (say('drawing'), null) : null; };
  /** A picture, a text box or a simple shape, as something with a size and things to draw. */
  var drawing = function (e, env) {
    var a = kid(e, 'wp:inline') || kid(e, 'wp:anchor'); if (!a) return null; var ext = kid(a, 'wp:extent'); if (!ext) { say('drawing'); return null; } var w = ext.getAttribute('cx') / EMU, h = ext.getAttribute('cy') / EMU, g = deep(a, 'a:graphicData'), uri = g ? g.getAttribute('uri') : '', ops = [];
    if (/picture$/.test(uri)) { var b = deep(g, 'a:blip'), cr = deep(g, 'a:srcRect'), q = function (n) { return cr ? (+cr.getAttribute(n) || 0) / 1e5 : 0; }; ops = picBox(b && b.getAttribute('r:embed'), env.R, w, h, cr ? [q('l'), q('t'), q('r'), q('b')] : null); }
    else if (/wordprocessingShape$/.test(uri)) {
      var sp = deep(g, 'wps:spPr'), geom = kid(sp, 'a:prstGeom'), ln = kid(sp, 'a:ln'), shape = geom ? geom.getAttribute('prst') : 'rect', line = ln && !kid(ln, 'a:noFill') ? { w: (+ln.getAttribute('w') || 9525) / EMU, c: fillOf(ln) || '000000' } : null, fill = kid(sp, 'a:noFill') ? null : fillOf(sp);
      if (/line|connector/i.test(shape)) { var xf = kid(sp, 'a:xfrm'), flip = xf && onoffAttr(xf.getAttribute('flipV')); if (line) ops.push({ k: 'l', x1: 0, y1: flip ? h : 0, x2: w, y2: flip ? 0 : h, w: line.w, c: line.c }); }
      else { if (shape !== 'rect' && (line || fill)) say('drawing'); if (line || fill) ops.push({ k: 'r', x: 0, y: 0, w: w, h: h, c: fill, line: line }); }
      var tb = deep(g, 'w:txbxContent'), bp = deep(g, 'wps:bodyPr'), ins = function (n, d) { var v = bp && bp.getAttribute(n); return v === null || v === undefined || v === false || v === '' ? d : +v / EMU; };
      if (tb) { var l = ins('lIns', 7.2), t = ins('tIns', 3.6), rows = blocks(kids(tb), w - l - ins('rIns', 7.2), over({}, env, { ex: [], y: 0, inside: true })), th = tall(rows), an = bp && bp.getAttribute('anchor'), y = an === 'ctr' ? Math.max(t, (h - th) / 2) : an === 'b' ? Math.max(t, h - th - t) : t; if (th > h + 2 && !kid(bp, 'a:spAutoFit')) say('tight'); rows.forEach(function (r) { y += r.sb; ops.push({ k: 'g', x: l, y: y, ops: r.ops }); y += r.h; }); }
    } else { say('drawing'); return null; }
    if (a.nodeName === 'wp:inline') return { w: w, h: h, ops: ops };
    var pos = function (n) { var p = kid(a, n), o = kid(p, 'wp:posOffset'), al = kid(p, 'wp:align'); return { from: p ? p.getAttribute('relativeFrom') : 'column', off: o ? +o.textContent / EMU : 0, al: al ? al.textContent.trim() : '' }; };
    var wr = ['wp:wrapSquare', 'wp:wrapTight', 'wp:wrapThrough', 'wp:wrapTopAndBottom'].filter(function (n) { return kid(a, n); })[0], d = function (n) { return (+a.getAttribute(n) || 0) / EMU; };
    return { float: true, w: w, h: h, ops: ops, px: pos('wp:positionH'), py: pos('wp:positionV'), wrap: wr ? (wr === 'wp:wrapTopAndBottom' ? 'tb' : 'side') : '', under: onoffAttr(a.getAttribute('behindDoc')), dl: d('distL'), dr: d('distR'), db: d('distB') };
  };
  var vml = function (e, env) {
    var im = deep(e, 'v:imagedata'), tb = deep(e, 'w:txbxContent'), sh = im ? im.parentNode : deep(e, 'v:shape') || deep(e, 'v:rect'), css = {}; if (!sh) { say('drawing'); return null; }
    (sh.getAttribute('style') || '').split(';').forEach(function (s) { var p = s.split(':'); if (p[1]) css[p[0].trim()] = p[1].trim(); }); var w = tw(css.width, 0), h = tw(css.height, 0), ops;
    if (im) ops = picBox(im.getAttribute('r:id'), env.R, w, h, null);
    else if (tb && w) { ops = []; var y = 3.6; blocks(kids(tb), w - 14.4, over({}, env, { ex: [], y: 0, inside: true })).forEach(function (r) { y += r.sb; ops.push({ k: 'g', x: 7.2, y: y, ops: r.ops }); y += r.h; }); if (sh.getAttribute('stroked') !== 'f') ops.unshift({ k: 'r', x: 0, y: 0, w: w, h: h, line: { w: .75, c: '000000' } }); }
    else { say('drawing'); return null; }
    if (css.position !== 'absolute') return { w: w, h: h, ops: ops };
    return { float: true, w: w, h: h, ops: ops, px: { from: 'column', off: tw(css['margin-left'], 0), al: '' }, py: { from: 'paragraph', off: tw(css['margin-top'], 0), al: '' }, wrap: '', under: (+css['z-index'] || 0) < 0 };
  };
  var inline = function (p, base, env) {
    var out = [], F = env.fields;
    var quiet = function () { return F.some(function (f) { return f.phase === 'instr' || f.skip; }); };
    var page = function (kind, r) { addText(out, kind === 'PAGE' ? String(env.page || 1) : String(total || 1), r, null, env.page ? null : kind); if (!env.page && kind === 'NUMPAGES') env.needTotal.v = true; };
    var add = function (o, r) { if (!o) return; if (o.float) out.push({ t: 'f', o: o }); else out.push({ t: 'i', w: o.w, h: o.h, ops: o.ops, r: r, size: r.size, f: fontFor(r) }); };
    var begin = function (f) { var m = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.exec(f.text); if (m) { f.skip = true; page(m[1].toUpperCase() === 'PAGE' ? 'PAGE' : 'NUMPAGES', f.r); } m = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(f.text); if (m) f.link = m[1]; };
    var run = function (e, link) {
      var own = readR(kid(e, 'w:rPr'), D.th), r = over({}, base, own.style ? D.style(own.style).r : null, own); r.fam = undefined;
      for (var c = e.firstElementChild; c; c = c.nextElementSibling) {
        if (c.nodeName === 'w:fldChar') {
          var t = c.getAttribute('w:fldCharType'), top = F[F.length - 1];
          if (t === 'begin') { var ck = deep(c, 'w:checkBox'); F.push({ phase: 'instr', text: '', r: r }); if (ck) { var v = kid(ck, 'w:checked') || kid(ck, 'w:default'); out.push({ t: 'm', kind: v && onoff(v) ? 2 : 0, w: r.size * .86, size: r.size, r: r, up: 0, f: fontFor(r) }); } }
          else if (t === 'separate' && top) { top.phase = 'result'; begin(top); }
          else if (t === 'end' && top) { if (top.phase === 'instr') begin(top); F.pop(); }
          continue;
        }
        if (c.nodeName === 'w:instrText') { if (F.length) F[F.length - 1].text += c.textContent; continue; }
        if (quiet()) continue;
        var to = link || F.reduce(function (a, f) { return f.link || a; }, null);
        switch (c.nodeName) {
          case 'w:t': addText(out, c.textContent, r, to); break;
          case 'w:tab': case 'w:ptab': out.push({ t: 'tab', r: r, size: r.size, f: fontFor(r) }); break;
          case 'w:br': var bt = c.getAttribute('w:type'); out.push({ t: 'br', kind: bt === 'page' || bt === 'column' ? bt : 'line', r: r, size: r.size, f: fontFor(r) }); break;
          case 'w:cr': out.push({ t: 'br', kind: 'line', r: r, size: r.size, f: fontFor(r) }); break;
          case 'w:noBreakHyphen': addText(out, '\u2011', r, to); break;
          case 'w:sym': addText(out, String.fromCharCode(parseInt(c.getAttribute('w:char'), 16) || 32), over({}, r, { font: c.getAttribute('w:font') || r.font, fam: undefined }), to); break;
          case 'w:pgNum': page('PAGE', r); break;
          case 'w:footnoteReference': case 'w:endnoteReference': if (!env.inside && !env.page) { noteList.push({ foot: c.nodeName === 'w:footnoteReference', id: c.getAttribute('w:id') }); addText(out, String(noteList.length), over({}, r, { va: 'superscript' }), to); } break;
          case 'w:footnoteRef': case 'w:endnoteRef': addText(out, String(env.noteNo || ''), r, to); break;
          case 'w:drawing': add(drawing(c, env), r); break;
          case 'w:pict': add(vml(c, env), r); break;
          case 'w:object': add(vml(c, env), r); break;
          case 'mc:AlternateContent': var ch = kid(kid(c, 'mc:Choice'), 'w:drawing'), fb = kid(kid(c, 'mc:Fallback'), 'w:pict'); if (ch) add(drawing(ch, env), r); else if (fb) add(vml(fb, env), r); else say('drawing'); break;
        }
      }
    };
    var walk = function (e, link) {
      for (var c = e.firstElementChild; c; c = c.nextElementSibling) switch (c.nodeName) {
        case 'w:r': run(c, link); break;
        case 'w:hyperlink': var h = env.R[c.getAttribute('r:id')]; walk(c, h && h.url || link); break;
        case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml': walk(c, link); break;
        case 'w:sdt': walk(kid(c, 'w:sdtContent') || c, link); break;
        case 'w:fldSimple': var f = { text: c.getAttribute('w:instr') || '', phase: 'result', r: over({}, base, readR(kid(kid(c, 'w:r'), 'w:rPr'), D.th)) }; begin(f); if (!f.skip) walk(c, f.link || link); break;
        case 'm:oMath': case 'm:oMathPara': say('math'); addText(out, [].map.call(c.getElementsByTagName('m:t'), function (t) { return t.textContent; }).join(''), over({}, base), link); break;
      }
    };
    walk(p, null); return out;
  };

  /* ---- lines ---- */
  /** Pieces of text cut where a line may end. A word can be made of several pieces. */
  var atoms = function (items) {
    var out = [];
    items.forEach(function (x) {
      if (x.t !== 'x') { out.push(x); return; }
      x.s.split(/( +|[^ ]*?[-\u2010\u2013\u2014](?=[^\s\d]))/).forEach(function (s) { if (!s) return; out.push(over({}, x, { s: s, sp: s[0] === ' ', cut: /[-\u2010\u2013\u2014]$/.test(s), w: fontWidth(x.f, s) * x.size + (x.r.track || 0) * s.length })); });
    });
    return out;
  };
  var lines = function (list, p, width, env, y0) {
    var out = [], L = null, y = y0, i = 0, firstLine = true;
    var room = function () { var l = 0, r = 0; env.ex.forEach(function (e) { if (y + 6 > e.a && y < e.b) { if (e.side === 'l') l = Math.max(l, e.w); else r = Math.max(r, e.w); } }); return { l: l, r: r }; };
    var open = function () { var q = room(); L = { a: [], x: Math.max(p.il, q.l ? q.l + p.il : p.il) + (firstLine ? p.first : 0), end: width - p.ir - q.r, q: q.l }; L.x0 = L.x; L.w0 = L.x; };
    var close = function (hard) {
      var asc = 0, desc = 0, trail = L.a.length; while (trail && L.a[trail - 1].sp) trail--;
      var any = L.a.length ? L.a : [p.end]; any.forEach(function (a) { var up = a.up || 0, A = (a.f.asc + a.f.gap) * a.size + up, d = a.f.desc * a.size - up; if (a.t === 'i') { A = a.h; d = 0; } asc = Math.max(asc, A); desc = Math.max(desc, d); });
      var nat = asc + desc, h = p.rule === 'exact' ? p.line : p.rule === 'atLeast' ? Math.max(nat, p.line) : nat * p.line; if (p.rule === 'auto' && p.line < 1 && L.a.some(function (a) { return a.t === 'i'; })) h = nat;
      L.h = h; L.base = p.rule === 'exact' ? h - desc - Math.max(0, (h - nat) / 2) : h - desc; L.hard = hard; L.trail = trail; L.used = trail ? L.a[trail - 1].x + L.a[trail - 1].w : L.x0; out.push(L); y += h; L = null; firstLine = false;
    };
    open();
    while (i < list.length) {
      var a = list[i];
      if (a.t === 'f') { (L.floats = L.floats || []).push(a.o); i++; continue; }
      if (a.t === 'br') { L.a.push(over({}, a, { x: L.x, w: 0 })); close(a.kind); i++; open(); if (a.kind !== 'line') L.brk = a.kind; if (i >= list.length && a.kind !== 'line') { L.ghost = true; } continue; }
      if (a.t === 'tab') {
        var stops = (p.tabs || []).concat(p.first < 0 ? [{ at: p.il, kind: 'left' }] : []).filter(function (t) { return t.kind !== 'bar' && t.at > L.x + .05; }).sort(function (m, n) { return m.at - n.at; }), s = stops[0] || { at: (Math.floor((L.x + .05) / D.tab) + 1) * D.tab, kind: 'left', def: true }, after = 0;
        if (s.def && s.at > L.end && L.a.length) { close(''); open(); i++; continue; }
        if (s.kind !== 'left' && s.kind !== 'num') for (var k = i + 1; k < list.length && list[k].t !== 'tab' && list[k].t !== 'br'; k++) { if (s.kind === 'decimal' && list[k].t === 'x' && /[.,]/.test(list[k].s)) { after += fontWidth(list[k].f, list[k].s.split(/[.,]/)[0]) * list[k].size; break; } after += list[k].w || 0; }
        var w = Math.max(0, s.at - L.x - (s.kind === 'center' ? after / 2 : s.kind === 'right' || s.kind === 'end' || s.kind === 'decimal' ? after : 0)); L.a.push(over({}, a, { x: L.x, w: w, lead: s.lead })); L.x += w; L.tabbed = L.a.length; i++; continue;
      }
      if (a.sp) { L.a.push(over({}, a, { x: L.x })); L.x += a.w; i++; continue; }
      var j = i, wide = 0; do { wide += list[j].w; j++; } while (j < list.length && !list[j - 1].cut && list[j].t !== 'br' && list[j].t !== 'tab' && list[j].t !== 'f' && !list[j].sp && list[j - 1].t !== 'i' && list[j].t !== 'i');
      if (L.x + wide > L.end + .02 && L.a.some(function (z) { return !z.sp && z.t !== 'tab'; })) { close(''); open(); }
      if (L.x + wide > L.end + .02 && !L.a.some(function (z) { return !z.sp && z.t !== 'tab'; })) { // longer than a line: cut between letters
        for (; i < j; i++) { a = list[i]; if (a.t !== 'x' || L.x + a.w <= L.end) { L.a.push(over({}, a, { x: L.x })); L.x += a.w; continue; } var rest = a.s; while (rest) { var n = rest.length, sz = function (m) { return fontWidth(a.f, rest.slice(0, m)) * a.size + (a.r.track || 0) * m; }; while (n > 1 && L.x + sz(n) > L.end) n--; if (n === 1 && L.x + sz(1) > L.end && L.a.length) { close(''); open(); continue; } var bit = over({}, a, { s: rest.slice(0, n), w: sz(n), x: L.x }); L.a.push(bit); L.x += bit.w; rest = rest.slice(n); if (rest) { close(''); open(); } } }
        continue;
      }
      for (; i < j; i++) { L.a.push(over({}, list[i], { x: L.x })); L.x += list[i].w; }
    }
    if (!L.ghost || !out.length) close('end');
    return out;
  };

  /* ---- blocks: rows of a region. A row is a line of text or a row of a table: { h, sb: space before, ops, nb: keep with the one above, brk } ---- */
  var tall = function (rows) { return rows.reduce(function (s, r) { return s + r.sb + r.h; }, 0); };
  var paragraph = function (e, width, env, prev) {
    var own = readP(kid(e, 'w:pPr'), D.th), sid = own.style || D.def_paragraph, st = D.style(sid), num = own.num !== undefined ? own.num : st.p.num, lvl = own.lvl !== undefined ? own.lvl : st.p.lvl, N = null;
    if (num && num !== '0' && D.nums[num]) { if (lvl === undefined) { lvl = 0; for (var q in D.nums[num].lv) if (D.nums[num].lv[q].style === sid) lvl = +q; } N = number(num, lvl); }
    var p = overP({}, D.p0, env.tp); if (N && own.num === undefined) overP(p, N.L.p, st.p, own); else overP(p, st.p, N && N.L.p, own);
    var base = over({}, D.r0, env.tr, st.r), items = inline(e, base, env), endR = over({}, base, own.markR); endR.fam = undefined; p.end = { t: 'e', f: fontFor(endR), size: endR.size, w: 0 };
    if (N && !endR.hide) { var lab = []; addText(lab, N.text, over({}, base, own.markR, { u: false }, N.L.r, { fam: undefined, va: undefined }), null); if (N.L.suff === 'tab') lab.push({ t: 'tab', r: base, size: base.size, f: p.end.f }); else if (N.L.suff === 'space') addText(lab, ' ', base, null); items = lab.concat(items); }
    var sb = Math.max(0, p.before - (prev.after || 0)) + (prev.after || 0); if (prev.p && prev.sid === sid) { if (p.ctx) sb = prev.p.ctx ? 0 : prev.after; else if (prev.p.ctx) sb = p.before; } if (!prev.p && !prev.after) sb = p.before;
    var floats = items.filter(function (x) { return x.t === 'f'; }).map(function (x) { return x.o; }), push = 0, top = env.y + sb;
    floats.forEach(function (o) { var here = /paragraph|line/.test(o.py.from), side = o.px.al ? (o.px.al === 'right' || o.px.al === 'outside' ? 'r' : o.px.al === 'center' ? '' : 'l') : (o.px.off + o.w / 2 < width / 2 ? 'l' : 'r');
      if (!o.wrap) return; if (!here || o.px.from === 'page') { if (!env.head) say('wrap'); return; }
      if (o.wrap === 'tb' || !side || o.w > width * .75) push = Math.max(push, o.py.off + o.h + o.db); else env.ex.push({ side: side, a: top + o.py.off, b: top + o.py.off + o.h + o.db, w: side === 'l' ? (o.px.al ? 0 : o.px.off) + o.w + o.dr : (o.px.al ? o.w : width - o.px.off) + o.dl }); });
    var ls = lines(atoms(items), p, width, env, top + push), box = p.box || {}, same = prev.p && JSON.stringify(prev.p.box || {}) === JSON.stringify(box);
    var bt = box.top && !(same && prev.para) ? box.top : null, rows = ls.map(function (l, i) {
      var ops = [], extra = 0, justify = p.jc === 'both' && !l.hard && l.trail > 0; var free = l.end - l.used, shift = p.jc === 'center' && !l.tabbed ? free / 2 : p.jc === 'right' && !l.tabbed ? free : 0;
      if (justify && free > 0) { var n = 0; for (var q = l.tabbed || 0; q < l.trail; q++) if (l.a[q].sp) n += l.a[q].s.length; extra = n ? free / n : 0; }
      if (p.shd) ops.push({ k: 'r', x: p.il - 1, y: 0, w: width - p.il - p.ir + 2, h: l.h, c: p.shd });
      var add = 0, last = null; l.a.forEach(function (a, q) {
        var x = a.x + shift + add, w = a.w; if (a.sp && q >= (l.tabbed || 0) && q < l.trail) { w += extra * a.s.length; add += extra * a.s.length; }
        var by = l.base - (a.up || 0), col = a.r && a.r.color ? a.r.color : '000000', bg = a.r && (a.r.mark || a.r.shd);
        if (bg && (a.t === 'x' || a.t === 'tab') && q < l.trail) { ops.push({ k: 'r', x: x, y: Math.max(0, l.base - a.f.asc * a.size), w: w, h: (a.f.asc + a.f.desc) * a.size, c: bg }); last = null; }
        if (a.t === 'x') {
          if (last && last.f === a.f && last.s === a.size && last.c === col && last.y === by && !last.field && !a.field && last.tr === (a.r.track || 0) && (last.r === a.r) && !(extra && last.str[last.str.length - 1] === ' ')) last.str += a.s; else { last = { k: 't', x: x, y: by, f: a.f, s: a.size, c: col, str: a.s, field: a.field, tr: a.r.track || 0, r: a.r }; ops.push(last); }
          if (a.link && /^(https?:|mailto:)/i.test(a.link)) ops.push({ k: 'a', x: x, y: l.base - a.f.asc * a.size, w: w, h: a.size * 1.2, url: a.link });
        } else { last = null; if (a.t === 'm') ops.push({ k: 'm', x: x, y: by, s: a.size, kind: a.kind, c: col }); else if (a.t === 'i') ops.push({ k: 'g', x: x, y: l.base - a.h, ops: a.ops }); else if (a.t === 'tab' && a.lead && a.lead !== 'none' && w > 4) { var ch = a.lead === 'dot' ? '.' : a.lead === 'middleDot' ? '·' : a.lead === 'hyphen' ? '-' : '_', cw = fontWidth(a.f, ch) * a.size, m = Math.floor((w - 2) / cw); if (m > 0) ops.push({ k: 't', x: x + w - m * cw - 1, y: by, f: a.f, s: a.size, c: col, str: new Array(m + 1).join(ch), tr: 0 }); } }
        if (a.r && q < l.trail && (a.t === 'x' || a.t === 'tab') && w > 0) { if (a.r.u) ops.push({ k: 'l', x1: x, y1: by + a.size * .11, x2: x + w, y2: by + a.size * .11, w: a.size * .05, c: col }); if (a.r.strike) ops.push({ k: 'l', x1: x, y1: by - a.size * .26, x2: x + w, y2: by - a.size * .26, w: a.size * .05, c: col }); }
      });
      var bl = p.il + Math.min(0, p.first), br = width - p.ir, edge = function (b, y) { ops.push({ k: 'l', x1: bl - (box.left ? box.left.gap : 0), y1: y, x2: br + (box.right ? box.right.gap : 0), y2: y, w: b.w, c: b.c, dash: b.dash, two: b.two }); };
      if (i === 0 && bt) edge(bt, -bt.gap - bt.w / 2); if (box.left) ops.push({ k: 'l', x1: bl - box.left.gap, y1: 0, x2: bl - box.left.gap, y2: l.h, w: box.left.w, c: box.left.c }); if (box.right) ops.push({ k: 'l', x1: br + box.right.gap, y1: 0, x2: br + box.right.gap, y2: l.h, w: box.right.w, c: box.right.c });
      (l.floats || []).forEach(function (o) { ops.unshift({ k: 'o', o: o, y: o.wrap === 'tb' || o.w > width * .75 ? -push : 0 }); });
      return { h: l.h, sb: i ? 0 : sb + push + (bt ? bt.gap + bt.w : 0), ops: ops, brk: l.brk || (i === 0 && p.brk ? 'page' : null), nb: i > 0 && (p.whole || (p.widow && ls.length > 1 && (i === 1 || i === ls.length - 1))), bb: box.bottom && i === ls.length - 1 ? box.bottom : null, edge: edge };
    });
    return { rows: rows, p: p, sid: sid, after: p.after, sect: own.sect, para: true };
  };
  /** The bottom line of a frame around paragraphs is drawn only under the last of several paragraphs with the same frame. */
  var finish = function (prev, next) { var r = prev.rows && prev.rows[prev.rows.length - 1]; if (!r || !r.bb) return 0; if (next && next.para && JSON.stringify(next.p.box || {}) === JSON.stringify(prev.p.box || {})) { r.bb = null; return 0; } r.edge(r.bb, r.h + r.bb.gap + r.bb.w / 2); var g = r.bb.gap + r.bb.w; r.h += g; r.bb = null; return g; };
  var blocks = function (list, width, env) {
    var out = [], prev = {}, glue = false;
    var each = function (e) {
      if (e.nodeName === 'w:sdt') { kids(kid(e, 'w:sdtContent')).forEach(each); return; }
      if (/^w:(ins|moveTo|customXml|smartTag)$/.test(e.nodeName)) { kids(e).forEach(each); return; }
      if (e.nodeName === 'mc:AlternateContent') { kids(kid(e, 'mc:Choice') || kid(e, 'mc:Fallback')).forEach(each); return; }
      var b = null; if (e.nodeName === 'w:p') b = paragraph(e, width, env, prev); else if (e.nodeName === 'w:tbl') b = tableRows(e, width, env, prev); if (!b || !b.rows.length) return;
      env.y += finish(prev, b); if (glue) b.rows[0].nb = true; glue = !!(b.p && b.p.next); b.rows.forEach(function (r) { env.y += r.sb + r.h; out.push(r); }); prev = b;
    };
    list.forEach(each); finish(prev, null); out.after = prev.after || 0; return out;
  };

  /* ---- tables ---- */
  var tableRows = function (e, width, env, prev) {
    var pr = kid(e, 'w:tblPr'), ts = D.style(wv(kid(pr, 'w:tblStyle')) || D.def_table || ''), box = over({}, ts.box, readBorders(kid(pr, 'w:tblBorders'))), mar = over({ t: 0, b: 0, l: 5.4, r: 5.4 }, ts.mar, readMar(kid(pr, 'w:tblCellMar'))), look = kid(pr, 'w:tblLook'), mask = look ? parseInt(wv(look) || '0', 16) : 0x04A0, flag = function (n, bit) { var a = look && look.getAttribute('w:' + n); return a === null || a === undefined || a === '' ? !!(mask & bit) : onoffAttr(a); };
    var on = { fr: flag('firstRow', 0x20), lr: flag('lastRow', 0x40), fc: flag('firstColumn', 0x80), lc: flag('lastColumn', 0x100), hb: !flag('noHBand', 0x200) };
    var grid = kids(kid(e, 'w:tblGrid'), 'w:gridCol').map(function (g) { return tw(g.getAttribute('w:w'), 0); }), trs = []; (function dig(x) { kids(x).forEach(function (c) { if (c.nodeName === 'w:tr') trs.push(c); else if (c.nodeName === 'w:sdt') dig(kid(c, 'w:sdtContent')); else if (c.nodeName === 'w:ins') dig(c); }); })(e);
    if (kid(pr, 'w:tblpPr')) say('wrap');
    var parsed = trs.map(function (tr) { var tp = kid(tr, 'w:trPr'), at = +wv(kid(tp, 'w:gridBefore')) || 0, cells = []; (function dig(x) { kids(x).forEach(function (c) { if (c.nodeName === 'w:sdt') return dig(kid(c, 'w:sdtContent')); if (c.nodeName !== 'w:tc') return; var cp = kid(c, 'w:tcPr'), sp = +wv(kid(cp, 'w:gridSpan')) || 1, vm = kid(cp, 'w:vMerge'); cells.push({ e: c, at: at, span: sp, own: readCell(cp), w: tw(kid(cp, 'w:tcW') && kid(cp, 'w:tcW').getAttribute('w:w'), 0), wt: wv(kid(cp, 'w:tcW'), 'w:type'), vm: vm ? (wv(vm) === 'restart' ? 'start' : 'more') : '' }); at += sp; }); })(tr); var hh = kid(tp, 'w:trHeight'); return { cells: cells, head: kid(tp, 'w:tblHeader') && onoff(kid(tp, 'w:tblHeader')), whole: kid(tp, 'w:cantSplit') && onoff(kid(tp, 'w:cantSplit')), h: hh ? tw(wv(hh), 0) : 0, exact: hh && hh.getAttribute('w:hRule') === 'exact' }; }).filter(function (r) { return r.cells.length; });
    if (!parsed.length) return { rows: [] };
    var cols = parsed.reduce(function (m, r) { var c = r.cells[r.cells.length - 1]; return Math.max(m, c.at + c.span); }, 0), W = kid(pr, 'w:tblW'), wt = W && W.getAttribute('w:type'), want = wt === 'pct' ? width * (/%$/.test(W.getAttribute('w:w')) ? parseFloat(W.getAttribute('w:w')) / 100 : +W.getAttribute('w:w') / 5000) : wt === 'dxa' ? tw(W.getAttribute('w:w'), 0) : 0;
    while (grid.length < cols) grid.push(0); parsed.forEach(function (r) { r.cells.forEach(function (c) { if (c.span === 1 && c.wt === 'dxa' && c.w && !grid[c.at]) grid[c.at] = c.w; }); });
    var sum = function (a, n) { var s = 0; for (var i = a; i < a + n; i++) s += grid[i] || 0; return s; }, empty = grid.filter(function (g) { return !g; }).length; if (empty) { var rest = Math.max(20 * empty, (want || width) - sum(0, grid.length)); grid = grid.map(function (g) { return g || rest / empty; }); }
    var full = sum(0, grid.length), fix = wt === 'pct' && want ? want / full : want && Math.abs(want - full) > 1 && wt === 'dxa' ? want / full : !want && full > width + 12 ? width / full : 1; grid = grid.map(function (g) { return g * fix; }); full *= fix;
    var jc = wv(kid(pr, 'w:jc')), ind = kid(pr, 'w:tblInd'), x0 = jc === 'center' ? (width - full) / 2 : jc === 'right' || jc === 'end' ? width - full : (ind ? tw(ind.getAttribute('w:w'), 0) : 0) - (D.compat < 15 && !env.cell ? mar.l : 0);
    var made = parsed.map(function (r, ri) {
      var band = Math.floor((ri - (on.fr ? 1 : 0)) / (ts.band || 1)) % 2, last = ri === parsed.length - 1;
      r.cells.forEach(function (c) {
        var C = ts.cond || {}, use = []; if (on.hb && !(on.fr && ri === 0)) use.push(C[band ? 'band2Horz' : 'band1Horz']); if (on.fc && c.at === 0) use.push(C.firstCol); if (on.lc && c.at + c.span >= cols) use.push(C.lastCol); if (on.fr && ri === 0) use.push(C.firstRow); if (on.lr && last) use.push(C.lastRow); use = use.filter(Boolean);
        var cell = over({}, ts.cell), b = { top: ri === 0 ? box.top : box.ih, bottom: last ? box.bottom : box.ih, left: c.at === 0 ? box.left : box.iv, right: c.at + c.span >= cols ? box.right : box.iv }, tr = over({}, env.tr, ts.r), tp = overP({}, env.tp, ts.p);
        use.forEach(function (u) { var q = u.cell.box; if (q) b = over(b, { top: q.top, bottom: q.bottom, left: c.at === 0 ? q.left : q.iv, right: c.at + c.span >= cols ? q.right : q.iv }); over(cell, { shd: u.cell.shd, va: u.cell.va }); over(tr, u.r); overP(tp, u.p); });
        over(cell, c.own); if (c.own.box) over(b, c.own.box); var m = over({}, mar, c.own.mar); c.m = m; c.x = x0 + sum(0, c.at); c.w = sum(c.at, c.span); c.b = b; c.shd = cell.shd; c.va = cell.va;
        c.rows = c.vm === 'more' ? [] : blocks(kids(c.e), Math.max(4, c.w - m.l - m.r), over({}, env, { tr: tr, tp: tp, ex: [], y: 0, cell: true })); c.after = c.rows.after || 0; c.tall = c.vm === 'more' ? 0 : tall(c.rows) + (c.rows.after || 0) + m.t + m.b;
      });
      return r;
    });
    made.forEach(function (r, ri) { r.hh = r.exact ? r.h : Math.max.apply(null, [r.h, 8].concat(r.cells.filter(function (c) { return !c.vm; }).map(function (c) { return c.tall; }))); });
    // a cell merged downwards may need more room than its rows have: the last of them grows
    made.forEach(function (r, ri) { r.cells.forEach(function (c) { if (c.vm !== 'start') return; var e = ri, h = r.hh; while (made[e + 1]) { var n = made[e + 1].cells.filter(function (z) { return z.at === c.at && z.vm === 'more'; })[0]; if (!n) break; n.of = c; e++; h += made[e].hh; } if (c.tall > h) { made[e].hh += c.tall - h; h = c.tall; } c.over = h; if (e > ri) for (var q = ri; q <= e; q++) made[q].merged = true; }); });
    var paint = function (r, cells, hh, more) {
      var ops = [], lines = [];
      cells.forEach(function (c) {
        var shd = c.of ? c.of.shd : c.shd, H = c.over || hh; if (shd) ops.push({ k: 'r', x: c.x, y: 0, w: c.w, h: hh, c: shd });
        var th = tall(c.rows), y = c.m.t; if (c.va === 'center') y = Math.max(y, (H - th) / 2); else if (c.va === 'bottom') y = Math.max(y, H - th - c.m.b); var body = [];
        c.rows.forEach(function (l) { y += l.sb; body.push({ k: 'g', x: c.x + c.m.l, y: y, ops: l.ops }); y += l.h; }); if (r.exact && y > hh + 1) { say('tight'); ops.push({ k: 'c', x: c.x, y: 0, w: c.w, h: hh, ops: body }); } else [].push.apply(ops, body);
        var v = c.of ? c.of.b : c.b, L = function (b, x1, y1, x2, y2) { if (b) lines.push({ k: 'l', x1: x1, y1: y1, x2: x2, y2: y2, w: b.w, c: b.c, dash: b.dash, two: b.two, cap: true }); };
        if (c.vm !== 'more') L(c.b.top, c.x, 0, c.x + c.w, 0); var under = c.vm && made[made.indexOf(r) + 1] && made[made.indexOf(r) + 1].cells.some(function (z) { return z.at === c.at && z.vm === 'more'; }); if (!under) L(c.vm === 'more' ? c.b.bottom : v.bottom, c.x, hh, c.x + c.w, hh); L(v.left, c.x, 0, c.x, hh); L(v.right, c.x + c.w, 0, c.x + c.w, hh);
      });
      var row = { h: hh, sb: 0, ops: ops.concat(lines), nb: false, table: true, whole: r.whole };
      if (!r.exact && !r.merged) row.split = function (H) {
        var a = [], b = [], got = false, left = false;
        cells.forEach(function (c) { var h = c.m.t + c.m.b, n = 0; while (n < c.rows.length && h + c.rows[n].sb + c.rows[n].h <= H) { h += c.rows[n].sb + c.rows[n].h; n++; } while (n > 0 && n < c.rows.length && c.rows[n].nb) n--; if (n) got = true; if (n < c.rows.length) left = true; a.push(over({}, c, { rows: c.rows.slice(0, n), va: 'top' })); var rs = c.rows.slice(n); if (rs.length && n) rs[0] = over({}, rs[0], { sb: 0 }); b.push(over({}, c, { rows: rs, va: 'top' })); });
        if (!got || !left) return null; var size = function (l) { return Math.max.apply(null, l.map(function (c) { return tall(c.rows) + c.m.t + c.m.b; })); }; return [paint(r, a, Math.min(H, size(a)), true), paint(r, b, size(b), false)];
      };
      return row;
    };
    var rows = made.map(function (r) { var row = paint(r, r.cells, r.hh, false); return row; }), heads = []; for (var h = 0; h < made.length && made[h].head; h++) heads.push(rows[h]); if (heads.length < rows.length) rows.forEach(function (r, i) { if (i >= heads.length && heads.length) r.heads = heads; });
    made.forEach(function (r, i) { if (i && r.merged && r.cells.some(function (c) { return c.vm === 'more'; })) rows[i].nb = true; });
    if (heads.length && rows[heads.length]) rows[heads.length].nb = true;
    rows[0].sb = prev.after || 0; return { rows: rows, after: 0 };
  };

  /* ---- pages ---- */
  var readSect = function (s) {
    var z = kid(s, 'w:pgSz'), m = kid(s, 'w:pgMar'), t = kid(s, 'w:type'), c = kid(s, 'w:cols'), n = kid(s, 'w:pgNumType'), g = function (e, a, d) { return tw(e && e.getAttribute('w:' + a), d); }, refs = {};
    kids(s).forEach(function (r) { var k = r.nodeName === 'w:headerReference' ? 'h' : r.nodeName === 'w:footerReference' ? 'f' : ''; if (k) refs[k + r.getAttribute('w:type')] = r.getAttribute('r:id'); }); if (kid(s, 'w:pgBorders')) say('drawing');
    return { w: g(z, 'w', 595.3), h: g(z, 'h', 841.9), t: g(m, 'top', 70.85), b: g(m, 'bottom', 70.85), l: g(m, 'left', 70.85) + g(m, 'gutter', 0), r: g(m, 'right', 70.85), head: g(m, 'header', 35.4), foot: g(m, 'footer', 35.4), type: wv(t) || 'nextPage', first: kid(s, 'w:titlePg') && onoff(kid(s, 'w:titlePg')), cols: Math.max(1, +(c && c.getAttribute('w:num')) || 1), gap: g(c, 'space', 36), start: n && n.getAttribute('w:start') !== null ? +n.getAttribute('w:start') : null, fmt: n ? n.getAttribute('w:fmt') : null, refs: refs };
  };
  var root = D.dom(await src.text('word/document.xml')), body = kid(root, 'w:body'); if (!body) throw fail('broken');
  await readPics(root, 'word/document.xml'); var R = await relsOf('word/document.xml'), parts = {};
  var sections = [], cur = [], flat = []; (function dig(list) { list.forEach(function (e) { if (e.nodeName === 'w:sdt') dig(kids(kid(e, 'w:sdtContent'))); else flat.push(e); }); })(kids(body));
  flat.forEach(function (e) { if (e.nodeName === 'w:sectPr') { sections.push({ list: cur, s: readSect(e) }); cur = []; return; } cur.push(e); var sp = e.nodeName === 'w:p' && kid(kid(e, 'w:pPr'), 'w:sectPr'); if (sp) { sections.push({ list: cur, s: readSect(sp) }); cur = []; } }); if (cur.length || !sections.length) sections.push({ list: cur, s: sections.length ? sections[sections.length - 1].s : readSect(null) });
  var inherit = {}; for (var si = 0; si < sections.length; si++) { var refs = sections[si].s.refs; inherit = over({}, inherit, refs); sections[si].s.refs = inherit; for (var rk in refs) { var pf = R[refs[rk]] && R[refs[rk]].file; if (pf && !parts[pf]) { var x = D.dom(await src.text(pf)); if (x) { await readPics(x, pf); parts[pf] = { e: x, R: await relsOf(pf) }; } } } }
  var foot = D.dom(await src.text('word/footnotes.xml')), endn = D.dom(await src.text('word/endnotes.xml')); if (foot) await readPics(foot, 'word/footnotes.xml');
  var needTotal = { v: false };

  var layout = function () {
    var pages = [], page = null, S = null, y = 0, col = 0, no = 0, fresh = true, firstOf = true; counts = {}; seenNum = {}; noteList = [];
    var env = function (o) { return over({ R: R, ex: [], y: 0, fields: [], needTotal: needTotal }, o); }, bodyEnv = env();
    var colW = function () { return (S.w - S.l - S.r - S.gap * (S.cols - 1)) / S.cols; };
    var strip = function (kind) { var ty = S.first && page.first ? 'first' : D.evenOdd && page.no % 2 === 0 ? 'even' : 'default', p = R[S.refs[kind + ty]], q = p && parts[p.file]; if (!q) return []; return blocks(kids(q.e), S.w - S.l - S.r, env({ R: q.R, page: countAs(page.no, S.fmt), head: true })); };
    var open = function () { no = firstOf && S.start !== null ? S.start : no + 1; page = { w: S.w, h: S.h, ops: [], no: no, first: firstOf, S: S }; firstOf = false; pages.push(page); var h = strip('h'), f = strip('f'), hh = tall(h), fh = tall(f); page.top = S.t < 0 ? -S.t : Math.max(S.t, h.length ? S.head + hh : 0); page.bottom = S.h - (S.b < 0 ? -S.b : Math.max(S.b, f.length ? S.foot + fh : 0)); var put = function (rows, at) { rows.forEach(function (r) { at += r.sb; page.ops.push({ k: 'g', x: S.l, y: at, ops: r.ops }); at += r.h; }); }; put(h, S.head); put(f, S.h - S.foot - fh); y = page.top; col = 0; fresh = true; };
    var next = function () { if (col + 1 < S.cols) { col++; y = page.top; fresh = true; } else open(); };
    var put = function (r) { y += fresh && r.auto ? 0 : r.sb; page.ops.push({ k: 'g', x: S.l + col * (colW() + S.gap), y: y, ops: r.ops }); y += r.h; fresh = false; };
    var flow = function (rows) {
      for (var i = 0; i < rows.length;) {
        var r = rows[i]; if (r.brk && !(fresh && y === page.top && r.brk === 'page' && page.ops.length === 0)) { if (r.brk === 'column') next(); else open(); }
        var n = i + 1, H = (fresh ? 0 : r.sb) + r.h; while (n < rows.length && rows[n].nb && !rows[n].brk) { H += rows[n].sb + rows[n].h; n++; }
        var space = page.bottom - y;
        if (H > space + .5) {
          var high = page.bottom - page.top, alone = (fresh ? 0 : r.sb) + r.h, cut = r.split && (!r.whole || r.h > high || r.tried) && !(r.nb && fresh) ? r.split(space - (fresh ? 0 : r.sb)) : null;
          if (r.table && H > high + .5 && !r.split) say('tight');
          if (cut && (r.h > space)) { put(over({}, r, { h: cut[0].h, ops: cut[0].ops })); rows = rows.slice(0, i).concat([over({}, cut[1], { heads: r.heads, nb: false })], rows.slice(i + 1)); next(); if (r.heads) r.heads.forEach(put); continue; }
          if (!fresh && !r.tried && (H <= high || alone > space)) { next(); if (r.heads) r.heads.forEach(put); r = rows[i] = over({}, r, { auto: true }); if (H <= page.bottom - y + .5) { for (; i < n; i++) put(rows[i]); continue; } if (r.split) { rows[i] = over({}, r, { tried: true }); continue; } }
          if (r.table && r.h > page.bottom - y + .5) say('tight');
          put(rows[i]); i++; continue;
        }
        for (; i < n; i++) put(rows[i]);
      }
    };
    sections.forEach(function (sec, k) { var old = S; S = sec.s; if (S.cols > 1) say('columns'); firstOf = true; if (!k || S.type !== 'continuous' || !page || old.w !== S.w || old.h !== S.h || old.cols !== S.cols && old.cols > 1) open(); else { firstOf = false; page.S = S; col = 0; if (S.cols > 1) { page.top = y; } } bodyEnv.y = 0; bodyEnv.ex = []; var rows = blocks(sec.list, colW(), bodyEnv); flow(rows); if (rows.after && page) y += rows.after; });
    if (noteList.length) { say('notes'); var list = noteList.slice(), rows = []; list.forEach(function (n, i) { var src = kids(n.foot ? foot : endn).filter(function (z) { return z.getAttribute('w:id') === n.id; })[0]; if (src) blocks(kids(src), S.w - S.l - S.r, env({ noteNo: i + 1, inside: true, R: rels['word/footnotes.xml'] || {} })).forEach(function (r) { rows.push(r); }); }); if (rows.length) { rows[0].sb += 14; rows[0].ops.push({ k: 'l', x1: 0, y1: -5, x2: 144, y2: -5, w: .5, c: '000000' }); flow(rows); } }
    return pages;
  };
  var pages = layout(); for (var turn = 0; turn < 2; turn++) { if (total === String(pages.length)) break; total = String(pages.length); pages = layout(); }

  /* ---- drawing ---- */
  var P = PDFLib, rgb = function (c) { return [0, 2, 4].map(function (i) { return Math.round(parseInt(c.substr(i, 2), 16) / 255 * 1e4) / 1e4; }); };
  pages.forEach(function (pg) {
    var page = doc.addPage([pg.w, pg.h]), out = [], H = pg.h, S = pg.S, fn = {}, im = {}, annots = [];
    var fkey = function (f) { if (!fn[f.id]) { var k = 'F' + (Object.keys(fn).length + 1); fn[f.id] = k; page.node.setFontDictionary(P.PDFName.of(k), fontOf(f).ref); } return fn[f.id]; };
    var ikey = function (img) { var t = img.ref.tag; if (!im[t]) { im[t] = 'I' + (Object.keys(im).length + 1); page.node.setXObject(P.PDFName.of(im[t]), img.ref); } return im[t]; };
    var go = function (ops, dx, dy) {
      ops.forEach(function (o) { if (o.k === 'o' && o.o.under) one(o, dx, dy); }); ops.forEach(function (o) { if (!(o.k === 'o' && o.o.under)) one(o, dx, dy); });
    };
    var one = function (o, dx, dy) {
      switch (o.k) {
        case 'g': go(o.ops, dx + o.x, dy + o.y); break;
        case 'c': out.push(P.pushGraphicsState(), P.rectangle(dx + o.x, H - dy - o.y - o.h, o.w, o.h), P.clip(), P.endPath()); go(o.ops, dx, dy); out.push(P.popGraphicsState()); break;
        case 'o':
          var f = o.o, X = /^(page|leftMargin|rightMargin)$/.test(f.px.from) ? 0 : /^(margin|insideMargin|outsideMargin)$/.test(f.px.from) ? S.l : dx, W = f.px.from === 'page' ? pg.w : pg.w - S.l - S.r; if (f.px.from === 'rightMargin') { X = pg.w - S.r; W = S.r; } if (f.px.from === 'leftMargin') W = S.l;
          var x = X + (f.px.al === 'center' ? (W - f.w) / 2 : f.px.al === 'right' || f.px.al === 'outside' ? W - f.w : f.px.al ? 0 : f.px.off), Y = f.py.from === 'page' || f.py.from === 'topMargin' ? 0 : f.py.from === 'margin' ? S.t : f.py.from === 'bottomMargin' ? pg.h - S.b : dy + o.y, V = f.py.from === 'page' ? pg.h : f.py.from === 'topMargin' ? S.t : f.py.from === 'bottomMargin' ? S.b : pg.h - S.t - S.b;
          go(f.ops, x, Y + (f.py.al === 'center' ? (V - f.h) / 2 : f.py.al === 'bottom' ? V - f.h : f.py.al ? 0 : f.py.off)); break;
        case 't': var c = rgb(o.c), s = o.field ? (o.field === 'PAGE' ? countAs(pg.no, S.fmt) : total) : o.str; out.push(P.beginText(), P.setFillingRgbColor(c[0], c[1], c[2]), P.setFontAndSize(fkey(o.f), o.s), P.setCharacterSpacing(o.tr || 0), P.moveText(dx + o.x, H - dy - o.y), P.showText(fontOf(o.f).encodeText(s)), P.endText()); break;
        case 'r': if (o.c) { c = rgb(o.c); out.push(P.setFillingRgbColor(c[0], c[1], c[2]), P.rectangle(dx + o.x, H - dy - o.y - o.h, o.w, o.h), P.fill()); } if (o.line) { c = rgb(o.line.c); out.push(P.setStrokingRgbColor(c[0], c[1], c[2]), P.setLineWidth(o.line.w), P.setDashPattern([], 0), P.rectangle(dx + o.x, H - dy - o.y - o.h, o.w, o.h), P.stroke()); } break;
        case 'l': c = rgb(o.c); out.push(P.setStrokingRgbColor(c[0], c[1], c[2]), P.setLineWidth(o.w), P.setLineCap(o.cap ? 2 : 0), P.setDashPattern(o.dash ? [o.dash * o.w * 1.5, o.dash * o.w * 1.5] : [], 0)); (o.two ? [-o.w, o.w] : [0]).forEach(function (g) { var v = Math.abs(o.x1 - o.x2) < .01; out.push(P.moveTo(dx + o.x1 + (v ? g : 0), H - dy - o.y1 - (v ? 0 : g)), P.lineTo(dx + o.x2 + (v ? g : 0), H - dy - o.y2 - (v ? 0 : g))); }); out.push(P.stroke()); break;
        case 'm': c = rgb(o.c); var bx = dx + o.x + o.s * .06, by = H - dy - o.y - o.s * .04, z = o.s * .72, seg = function (l) { l.forEach(function (q, i) { out.push((i ? P.lineTo : P.moveTo)(bx + q[0] * z, by + q[1] * z)); }); out.push(P.stroke()); }; out.push(P.setStrokingRgbColor(c[0], c[1], c[2]), P.setLineWidth(o.s * .06), P.setDashPattern([], 0)); if (o.kind < 3) { out.push(P.rectangle(bx, by, z, z), P.stroke()); } if (o.kind === 1 || o.kind === 3) seg([[.18, .5], [.42, .22], [.84, .8]]); if (o.kind === 2 || o.kind === 4) { seg([[.18, .18], [.82, .82]]); seg([[.18, .82], [.82, .18]]); } break;
        case 'i': var q = o.crop || [0, 0, 0, 0], fw = o.w / Math.max(.01, 1 - q[0] - q[2]), fh = o.h / Math.max(.01, 1 - q[1] - q[3]), L = dx + o.x, T = H - dy - o.y; out.push(P.pushGraphicsState()); if (o.crop) out.push(P.rectangle(L, T - o.h, o.w, o.h), P.clip(), P.endPath()); out.push(P.concatTransformationMatrix(fw, 0, 0, fh, L - q[0] * fw, T - fh + q[1] * fh), P.drawObject(ikey(o.img)), P.popGraphicsState()); break;
        case 'a': annots.push(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [dx + o.x, H - dy - o.y - o.h, dx + o.x + o.w, H - dy - o.y], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: P.PDFString.of(encodeURI(decodeURI(o.url.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')))) } }))); break;
      }
    };
    go(pg.ops, 0, 0); if (annots.length) page.node.set(P.PDFName.of('Annots'), doc.context.obj(annots)); page.pushOperators.apply(page, out.length < 5e4 ? out : out.slice(0, 5e4)); for (var i = 5e4; i < out.length; i += 5e4) page.pushOperators.apply(page, out.slice(i, i + 5e4));
  });
  return { bytes: await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }), pages: pages.length, notes: { fonts: Object.keys(notes.fonts), chars: Object.keys(notes.chars), other: Object.keys(notes.other) } };
}
