/* ==== ttf.js: fonts for new PDF files. Reads the small fonts that lie in the block "fonts", measures text, and puts into a PDF only the letters that were used. ==== */

var FONTS = {};
/** A font by name: 'sans', 'sans-b', 'sans-i', 'sans-bi'… Unpacked when it is needed for the first time. */
async function fontLoad(id) {
  if (FONTS[id]) return FONTS[id];
  var text = document.getElementById('fonts').textContent, at = text.indexOf('\n' + id + ' '), b = null;
  if (at < 0) throw new Error('font ' + id);
  var raw = atob(text.slice(at + id.length + 2, text.indexOf('\n', at + 1))), z = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) z[i] = raw.charCodeAt(i);
  b = await pump('deflate-raw', false, z, 4e6);
  return (FONTS[id] = fontRead(b, id));
}
function fontRead(b, id) {
  var v = new DataView(b.buffer, b.byteOffset, b.length), t = {}, k;
  for (var i = 0; i < v.getUint16(4); i++) { k = 12 + i * 16; t[String.fromCharCode(b[k], b[k + 1], b[k + 2], b[k + 3])] = { at: v.getUint32(k + 8), len: v.getUint32(k + 12) }; }
  var em = v.getUint16(t.head.at + 18), n = v.getUint16(t.maxp.at + 4), map = {}, c = t.cmap.at + 12, sc = v.getUint16(c + 6) / 2;
  for (i = 0; i < sc; i++) {
    var end = v.getUint16(c + 14 + i * 2), st = v.getUint16(c + 16 + sc * 2 + i * 2), d = v.getUint16(c + 16 + sc * 4 + i * 2);
    if (st !== 0xFFFF) for (var ch = st; ch <= end; ch++) map[ch] = (ch + d) & 0xFFFF;
  }
  var adv = new Uint16Array(n); for (i = 0; i < n; i++) adv[i] = v.getUint16(t.hmtx.at + i * 4);
  var s16 = function (o) { return v.getInt16(o); };
  return { id: id, bytes: b, tables: t, em: em, n: n, map: map, adv: adv, asc: s16(t.hhea.at + 4) / em, desc: -s16(t.hhea.at + 6) / em, gap: s16(t.hhea.at + 8) / em, box: [36, 38, 40, 42].map(function (o) { return s16(t.head.at + o) * 1000 / em; }), slant: /i$/.test(id) ? -12 : 0, cap: s16(t['OS/2'].at + 88) * 1000 / em || 700 };
}
/** Width of a text at size 1. */
function fontWidth(f, text) { var w = 0; for (var i = 0; i < text.length; i++) { var g = f.map[text.charCodeAt(i)]; w += f.adv[g === undefined ? 0 : g]; } return w / f.em; }

/** The font inside one PDF. It has the shape pdf-lib expects of a font, so forms can use it as well. */
function fontInto(doc, f) {
  var used = { 0: 0 }, e = Object.create(PDFLib.CustomFontEmbedder.prototype), hex = function (n) { return ('000' + n.toString(16)).slice(-4).toUpperCase(); };
  var tag = ''; for (var i = 0; i < 6; i++) tag += String.fromCharCode(65 + (f.id.charCodeAt(i % f.id.length) * (i + 3)) % 26);
  e.font = { ascent: f.asc * 1000, descent: -f.desc * 1000, unitsPerEm: 1000, bbox: { minX: f.box[0], minY: f.box[1], maxX: f.box[2], maxY: f.box[3] } }; e.scale = 1;
  e.fontName = tag + '+HandyDoc-' + f.id;
  e.encodeText = function (text) {
    var out = ''; for (var i = 0; i < text.length; i++) { var c = text.charCodeAt(i), g = f.map[c]; if (g === undefined) g = 0; else used[g] = c; out += hex(g); }
    return PDFLib.PDFHexString.of(out);
  };
  e.widthOfTextAtSize = function (text, size) { return fontWidth(f, text) * size; };
  e.heightOfFontAtSize = function (size, o) { return (f.asc + (o && o.descender === false ? 0 : f.desc)) * size; };
  e.sizeOfFontAtHeight = function (h) { return h / (f.asc + f.desc); };
  e.embedIntoContext = async function (context, ref) {
    // letters built from other letters need those too
    var v = new DataView(f.bytes.buffer, f.bytes.byteOffset, f.bytes.length), loca = f.tables.loca.at, glyf = f.tables.glyf.at, keep = {}, take = function (g) {
      if (keep[g]) return; keep[g] = true; var a = glyf + v.getUint32(loca + g * 4), z = glyf + v.getUint32(loca + g * 4 + 4);
      if (a === z || v.getInt16(a) >= 0) return; var o = a + 10, fl; do { fl = v.getUint16(o); take(v.getUint16(o + 2)); o += 4 + (fl & 1 ? 4 : 2) + (fl & 8 ? 2 : fl & 0x40 ? 4 : fl & 0x80 ? 8 : 0); } while (fl & 0x20);
    };
    Object.keys(used).forEach(function (g) { take(+g); });
    var names = ['glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp'], parts = [], nl = new Uint8Array((f.n + 1) * 4), lv = new DataView(nl.buffer), at = 0;
    for (var g = 0; g < f.n; g++) { lv.setUint32(g * 4, at); if (keep[g]) { var a = v.getUint32(loca + g * 4), z = v.getUint32(loca + g * 4 + 4); parts.push(f.bytes.subarray(glyf + a, glyf + z)); at += z - a; } }
    lv.setUint32(f.n * 4, at);
    var data = names.map(function (n) { var t = f.tables[n]; return n === 'glyf' ? joinBytes(parts, at) : n === 'loca' ? nl : f.bytes.subarray(t.at, t.at + t.len); });
    var total = 12 + names.length * 16, places = data.map(function (d) { var p = total; total += (d.length + 3) & ~3; return p; }), out = new Uint8Array(total), ov = new DataView(out.buffer);
    ov.setUint32(0, 0x10000); ov.setUint16(4, 6); ov.setUint16(6, 64); ov.setUint16(8, 2); ov.setUint16(10, 32);
    names.forEach(function (n, i) { var k = 12 + i * 16; for (var c = 0; c < 4; c++) out[k + c] = n.charCodeAt(c); out.set(data[i], places[i]); var s = 0; for (c = places[i]; c < places[i] + ((data[i].length + 3) & ~3); c += 4) s = (s + ov.getUint32(c)) >>> 0; ov.setUint32(k + 4, s); ov.setUint32(k + 8, places[i]); ov.setUint32(k + 12, data[i].length); });
    var ids = Object.keys(used).map(Number).sort(function (a, b) { return a - b; }), widths = []; ids.forEach(function (g) { widths.push(g, [Math.round(f.adv[g] * 1000 / f.em)]); });
    var real = ids.filter(function (g) { return used[g]; }), rows = []; for (var r = 0; r < real.length; r += 100) { var bit = real.slice(r, r + 100); rows.push(bit.length + ' beginbfchar\n' + bit.map(function (g) { return '<' + hex(g) + '> <' + hex(used[g]) + '>'; }).join('\n') + '\nendbfchar'); }
    var cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000><FFFF>\nendcodespacerange\n' + rows.join('\n') + '\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
    var fd = context.register(context.obj({ Type: 'FontDescriptor', FontName: e.fontName, Flags: (/^serif/.test(f.id) ? 2 : 0) + (/^mono/.test(f.id) ? 1 : 0) + (f.slant ? 64 : 0) + 32, FontBBox: f.box, ItalicAngle: f.slant, Ascent: f.asc * 1000, Descent: -f.desc * 1000, CapHeight: f.cap, StemV: /b/.test(f.id.split('-')[1] || '') ? 140 : 80, FontFile2: context.register(context.flateStream(out, { Length1: out.length })) }));
    var cid = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', CIDToGIDMap: 'Identity', BaseFont: e.fontName, CIDSystemInfo: { Registry: PDFLib.PDFString.of('Adobe'), Ordering: PDFLib.PDFString.of('Identity'), Supplement: 0 }, FontDescriptor: fd, DW: 0, W: widths }));
    context.assign(ref, context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: e.fontName, Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: context.register(context.flateStream(cmap)) }));
    return ref;
  };
  var font = PDFLib.PDFFont.of(doc.context.nextRef(), doc, e); doc.fonts.push(font);
  return font;
}
