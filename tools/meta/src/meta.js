/* ---------------------------------------------------------------------------
   Handy Meta.
   Shows all metadata of a photo (JPEG, PNG, WebP), a PDF or an Office / OpenDocument file
   (DOCX, XLSX, PPTX, ODT, ODS, ODP), and lets you edit existing values, add standard or own
   fields, remove single fields and save a copy.

   Visible content stays untouched: pictures are never re-encoded, colour profiles and orientation
   stay, PDF pages and text stay, and untouched ZIP parts are copied byte for byte. Untouched
   EXIF data (including MakerNote) keeps its exact offsets by appending changed values and
   directories at the end of the TIFF block, then zeroing their abandoned storage. One library from
   another project is inside: pdf-lib (MIT License) reads and writes PDF files. Originals are only read and never changed.
   --------------------------------------------------------------------------- */

var PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) && Math.min(screen.width, screen.height) < 820;
var MOST = { file: PHONE ? 150e6 : 300e6, files: 200, xml: 20e6, xmp: 4e6, pngText: 4e6, exif: 4e6, exifTags: 600, xmlNodes: 20000, xmlDepth: 64, pdfXmp: 8e6 };

var NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
  xlink: 'http://www.w3.org/1999/xlink',
  dc: 'http://purl.org/dc/elements/1.1/',
  dcterms: 'http://purl.org/dc/terms/',
  dcmitype: 'http://purl.org/dc/dcmitype/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  xmpExt: 'http://ns.adobe.com/xmp/extension/',
  pdf: 'http://ns.adobe.com/pdf/1.3/',
  pdfx: 'http://ns.adobe.com/pdfx/1.3/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  xmpMM: 'http://ns.adobe.com/xap/1.0/mm/',
  xmpRights: 'http://ns.adobe.com/xap/1.0/rights/',
  exif: 'http://ns.adobe.com/exif/1.0/',
  tiff: 'http://ns.adobe.com/tiff/1.0/',
  aux: 'http://ns.adobe.com/exif/1.0/aux/',
  iptcCore: 'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/',
  hm: 'https://handytools.it/ns/meta/1.0/',
  cp: 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
  app: 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
  cust: 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties',
  vt: 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
  relCore: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  relApp: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
  relCust: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  odfOffice: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  odfMeta: 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0',
  odfManifest: 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0'
};

ICONS.down = 'M5.5 8l4.5 4.5L14.5 8';
ICONS.warn = 'M10 3.5L2.8 16h14.4zM10 8.5v3.5M10 14.2v.1';

var S = { items: [], activeId: 0, over: 0 };
var ui = {};
var nextFileId = 1, nextFieldId = 1, openList = null;

function fail(code, detail) { var e = new Error(detail || code); e.code = code; return e; }
function latin(b, from, to) { var s = ''; for (var i = from; i < to && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
function utf8(b) { return new TextDecoder('utf-8').decode(b); }
function encUtf8(s) { return new TextEncoder().encode(String(s)); }
function encLatin(s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xFF; return a; }
function u32be(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
function hex4(n) { return '0x' + ('0000' + (n & 0xFFFF).toString(16).toUpperCase()).slice(-4); }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function pad4(n) { return ('0000' + n).slice(-4); }
function hasCtrl(s) { return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s); }
function binLabel(n) { return L('binary data, ' + n + ' bytes', 'dane binarne, ' + n + ' B'); }
function sniff(b) {
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  if (b[0] === 0x89 && latin(b, 1, 4) === 'PNG') return 'png';
  if (latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WEBP') return 'webp';
  if (/%PDF-/.test(latin(b, 0, 1024))) return 'pdf';
  if (b[0] === 0x50 && b[1] === 0x4B && (b[2] === 3 || b[2] === 5)) return 'zip';
  if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) return 'oldoffice';
  return 'other';
}

/* ---------------------------------------------------------------------------
   Linear-time XML parser and serializer (no DOMParser, no regex backtracking).
   Rejects DOCTYPE and ENTITY declarations. Enforces depth and node limits.
   --------------------------------------------------------------------------- */

function xmlUnesc(t) {
  return String(t).replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, function (m, e) {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    var cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return (cp >= 1 && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF)) ? String.fromCodePoint(cp) : ' ';
  });
}
function xmlEscAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function xmlEscText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function xmlParse(text, maxLen) {
  if (text.length > (maxLen || MOST.xml)) throw fail('bomb');
  if (/<!DOCTYPE|<!ENTITY/i.test(text.slice(0, 8192))) throw fail('broken');
  var root = { type: 'doc', kids: [] }, stack = [root], i = 0, n = text.length, nodes = 0;
  var COMMENT_START = '<' + '!--', CDATA_START = '<![CDATA[';
  var isWs = function (c) { return c === 32 || c === 9 || c === 10 || c === 13; };
  while (i < n) {
    var lt = text.indexOf('<', i);
    if (lt < 0) {
      if (i < n) stack[stack.length - 1].kids.push({ type: 'text', val: xmlUnesc(text.slice(i)) });
      break;
    }
    if (lt > i) stack[stack.length - 1].kids.push({ type: 'text', val: xmlUnesc(text.slice(i, lt)) });
    if (text.startsWith(COMMENT_START, lt)) {
      var ce = text.indexOf('-->', lt + 4);
      if (ce < 0) throw fail('broken');
      i = ce + 3; continue;
    }
    if (text.startsWith(CDATA_START, lt)) {
      var de = text.indexOf(']]>', lt + 9);
      if (de < 0) throw fail('broken');
      stack[stack.length - 1].kids.push({ type: 'text', val: text.slice(lt + 9, de) });
      i = de + 3; continue;
    }
    if (text.charCodeAt(lt + 1) === 63) { // <? ... ?>
      var pe = text.indexOf('?>', lt + 2);
      if (pe < 0) throw fail('broken');
      i = pe + 2; continue;
    }
    if (text.charCodeAt(lt + 1) === 33) { // <! ... >
      if (/^<!(?:DOCTYPE|ENTITY)/i.test(text.slice(lt, lt + 12))) throw fail('broken');
      var be = text.indexOf('>', lt + 2);
      if (be < 0) throw fail('broken');
      i = be + 1; continue;
    }
    if (text.charCodeAt(lt + 1) === 47) { // </tag>
      var ge = text.indexOf('>', lt + 2);
      if (ge < 0) throw fail('broken');
      var cname = text.slice(lt + 2, ge).trim();
      if (stack.length <= 1 || stack[stack.length - 1].name !== cname) throw fail('broken');
      stack.pop();
      i = ge + 1; continue;
    }
    // opening tag
    var p = lt + 1;
    while (p < n && !isWs(text.charCodeAt(p)) && text.charCodeAt(p) !== 62 && text.charCodeAt(p) !== 47) p++;
    var name = text.slice(lt + 1, p);
    if (!name) throw fail('broken');
    var attrs = [], selfClose = false;
    while (p < n) {
      while (p < n && isWs(text.charCodeAt(p))) p++;
      if (p >= n) throw fail('broken');
      var ch = text.charCodeAt(p);
      if (ch === 62) { p++; break; }
      if (ch === 47 && text.charCodeAt(p + 1) === 62) { selfClose = true; p += 2; break; }
      var aStart = p;
      while (p < n && !isWs(text.charCodeAt(p)) && text.charCodeAt(p) !== 61 && text.charCodeAt(p) !== 62 && text.charCodeAt(p) !== 47) p++;
      var aname = text.slice(aStart, p);
      if (!aname) throw fail('broken');
      while (p < n && isWs(text.charCodeAt(p))) p++;
      if (text.charCodeAt(p) !== 61) throw fail('broken');
      p++;
      while (p < n && isWs(text.charCodeAt(p))) p++;
      var q = text.charCodeAt(p);
      if (q !== 34 && q !== 39) throw fail('broken');
      var qch = q === 34 ? '"' : "'";
      var vEnd = text.indexOf(qch, p + 1);
      if (vEnd < 0) throw fail('broken');
      attrs.push({ name: aname, val: xmlUnesc(text.slice(p + 1, vEnd)) });
      p = vEnd + 1;
    }
    if (++nodes > MOST.xmlNodes) throw fail('bomb');
    var node = { type: 'el', name: name, attrs: attrs, kids: [] };
    stack[stack.length - 1].kids.push(node);
    if (!selfClose) {
      if (stack.length >= MOST.xmlDepth) throw fail('bomb');
      stack.push(node);
    }
    i = p;
  }
  if (stack.length !== 1) throw fail('broken');
  return root;
}

function xmlSerialize(node) {
  if (node.type === 'doc') return node.kids.map(xmlSerialize).join('');
  if (node.type === 'text') return xmlEscText(node.val);
  var out = '<' + node.name;
  for (var i = 0; i < node.attrs.length; i++) out += ' ' + node.attrs[i].name + '="' + xmlEscAttr(node.attrs[i].val) + '"';
  if (!node.kids.length) return out + '/>';
  return out + '>' + node.kids.map(xmlSerialize).join('') + '</' + node.name + '>';
}

function xmlAttr(node, name) {
  for (var i = 0; i < node.attrs.length; i++) if (node.attrs[i].name === name) return node.attrs[i].val;
  return null;
}
function xmlSetAttr(node, name, val) {
  for (var i = 0; i < node.attrs.length; i++) if (node.attrs[i].name === name) { node.attrs[i].val = String(val); return; }
  node.attrs.push({ name: name, val: String(val) });
}
function xmlDelAttr(node, name) {
  node.attrs = node.attrs.filter(function (a) { return a.name !== name; });
}
function xmlEls(node) {
  return node.kids.filter(function (k) { return k.type === 'el'; });
}
function xmlText(node) {
  var s = '';
  for (var i = 0; i < node.kids.length; i++) if (node.kids[i].type === 'text') s += node.kids[i].val;
  return s;
}
function xmlSetText(node, val) {
  node.kids = [{ type: 'text', val: String(val) }];
}
function xmlFind(node, name) {
  var list = xmlEls(node);
  for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
  return null;
}
function xmlFindLocal(node, local) {
  var list = xmlEls(node);
  for (var i = 0; i < list.length; i++) {
    var nm = list[i].name, c = nm.indexOf(':');
    if ((c >= 0 ? nm.slice(c + 1) : nm) === local) return list[i];
  }
  return null;
}
function xmlFindDeepLocal(node, local) {
  var list = xmlEls(node);
  for (var i = 0; i < list.length; i++) {
    var nm = list[i].name, c = nm.indexOf(':');
    if ((c >= 0 ? nm.slice(c + 1) : nm) === local) return list[i];
    var hit = xmlFindDeepLocal(list[i], local);
    if (hit) return hit;
  }
  return null;
}
function xmlNsExtend(parentNs, node) {
  var ns = Object.assign({}, parentNs);
  for (var i = 0; i < node.attrs.length; i++) {
    var a = node.attrs[i];
    if (a.name === 'xmlns') ns[''] = a.val;
    else if (a.name.slice(0, 6) === 'xmlns:') ns[a.name.slice(6)] = a.val;
  }
  return ns;
}
function xmlQName(name, ns) {
  var c = name.indexOf(':');
  if (c < 0) return { prefix: '', local: name, uri: ns[''] || '' };
  var p = name.slice(0, c);
  return { prefix: p, local: name.slice(c + 1), uri: ns[p] || '' };
}
function xmlEnsureNs(node, prefix, uri) {
  var attr = 'xmlns:' + prefix;
  if (xmlAttr(node, attr) === null) node.attrs.push({ name: attr, val: uri });
}
function xmlCloneMap(node, map) {
  var c = node.type === 'text'
    ? { type: 'text', val: node.val }
    : node.type === 'doc'
      ? { type: 'doc', kids: [] }
      : { type: 'el', name: node.name, attrs: node.attrs.map(function (a) { return { name: a.name, val: a.val }; }), kids: [] };
  map.set(node, c);
  if (node.kids) c.kids = node.kids.map(function (k) { return xmlCloneMap(k, map); });
  return c;
}

/* ---------------------------------------------------------------------------
   Dates, numbers, rationals, GPS, and field name validation
   --------------------------------------------------------------------------- */

function daysInMonth(y, m) {
  if (m === 2) return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : 28;
  return (m === 4 || m === 6 || m === 9 || m === 11) ? 30 : 31;
}

/** Parses a date string into { y, mo, d, h, mi, s, tz, hasTime }. Returns null when invalid. */
function parseDateVal(raw) {
  var s = String(raw).trim();
  var m = /^(\d{4})[-:](\d{2})[-:](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:\s*(Z|[+\-]\d{2}:?\d{2}))?)?$/.exec(s);
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var hasTime = m[4] !== undefined;
  var h = hasTime ? Number(m[4]) : 0, mi = hasTime ? Number(m[5]) : 0, sec = m[6] !== undefined ? Number(m[6]) : 0;
  if (y < 1 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (h > 23 || mi > 59 || sec > 59) return null;
  var tz = m[7] || '';
  if (tz && tz !== 'Z') {
    var tzh = Number(tz.slice(1, 3)), tzm = Number(tz.slice(-2));
    if (tzh > 23 || tzm > 59) return null;
    tz = tz[0] + pad2(tzh) + ':' + pad2(tzm);
  }
  return { y: y, mo: mo, d: d, h: h, mi: mi, s: sec, tz: tz, hasTime: hasTime };
}
function dateToExif(d) { return pad4(d.y) + ':' + pad2(d.mo) + ':' + pad2(d.d) + ' ' + pad2(d.h) + ':' + pad2(d.mi) + ':' + pad2(d.s); }
function dateToIso(d, forceZ) {
  var base = pad4(d.y) + '-' + pad2(d.mo) + '-' + pad2(d.d) + 'T' + pad2(d.h) + ':' + pad2(d.mi) + ':' + pad2(d.s);
  return base + (d.tz || (forceZ ? 'Z' : ''));
}
function dateToPdf(d) {
  var base = 'D:' + pad4(d.y) + pad2(d.mo) + pad2(d.d) + pad2(d.h) + pad2(d.mi) + pad2(d.s);
  if (d.tz === 'Z') return base + 'Z';
  if (d.tz) return base + d.tz.slice(0, 3) + "'" + d.tz.slice(4, 6) + "'";
  return base;
}
function pdfDateToDisplay(t) {
  var m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([+\-Z])?(\d{2})?'?(\d{2})?/.exec(String(t).trim());
  if (!m) return String(t);
  var out = m[1] + '-' + (m[2] || '01') + '-' + (m[3] || '01');
  if (m[4]) out += ' ' + m[4] + ':' + (m[5] || '00') + ':' + (m[6] || '00');
  if (m[7] === 'Z') out += 'Z';
  else if (m[7] && m[8]) out += ' ' + m[7] + m[8] + ':' + (m[9] || '00');
  return out;
}

/** Parses rational text like "1/125", "-3/10", "2.8", or "35" into [num, den]. */
function parseRational(raw, signed) {
  var s = String(raw).trim().replace(',', '.');
  var num, den;
  var frac = /^([+\-]?\d+)\s*\/\s*([+\-]?\d+)$/.exec(s);
  if (frac) {
    num = Number(frac[1]); den = Number(frac[2]);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
    if (den < 0) { num = -num; den = -den; }
  } else if (/^[+\-]?\d+(?:\.\d+)?$/.test(s)) {
    var dot = s.indexOf('.');
    if (dot < 0) { num = Number(s); den = 1; }
    else {
      var decs = s.slice(dot + 1);
      if (decs.length > 6) decs = decs.slice(0, 6);
      den = Math.pow(10, decs.length);
      num = Math.round(Number(s) * den);
    }
  } else return null;
  if (!signed) {
    if (num < 0 || num > 0xFFFFFFFF || den < 1 || den > 0xFFFFFFFF) return null;
  } else {
    if (num < -2147483648 || num > 2147483647 || den < 1 || den > 2147483647) return null;
  }
  return [num, den];
}

/** Parses GPS coordinates "lat, lon" in decimal degrees. Returns { lat, lon } or null. */
function parseGps(raw) {
  var s = String(raw).trim();
  var parts = s.split(/\s*[,;]\s*/);
  if (parts.length !== 2) parts = s.split(/\s+/);
  if (parts.length !== 2) return null;
  var a = parts[0], b = parts[1];
  if (!/^[+\-]?\d+(?:\.\d+)?$/.test(a) || !/^[+\-]?\d+(?:\.\d+)?$/.test(b)) return null;
  var lat = Number(a), lon = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat: lat, lon: lon };
}
function degToDms(deg) {
  var abs = Math.abs(deg);
  var d = Math.floor(abs);
  var mFloat = (abs - d) * 60;
  var m = Math.floor(mFloat);
  var s = Math.round((mFloat - m) * 60 * 10000);
  if (s >= 600000) { s -= 600000; m++; }
  if (m >= 60) { m -= 60; d++; }
  return [[d, 1], [m, 1], [s, 10000]];
}
function xmpGpsToDec(raw) {
  var s = String(raw).trim();
  if (/^[+\-]?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  var m = /^(\d+),(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?([NSEW])$/i.exec(s);
  if (!m) return NaN;
  var deg = Number(m[1]) + Number(m[2]) / 60 + (m[3] ? Number(m[3]) / 3600 : 0);
  if (m[4].toUpperCase() === 'S' || m[4].toUpperCase() === 'W') deg = -deg;
  return deg;
}
function decToXmpGps(val, pos, neg) {
  var dir = val < 0 ? neg : pos, abs = Math.abs(val), d = Math.floor(abs), m = (abs - d) * 60;
  return d + ',' + m.toFixed(6) + dir;
}

/** Validates a field value according to its vtype and optional constraints. Returns error string or ''. */
function validateValue(field, val) {
  var s = String(val);
  if (hasCtrl(s)) return L('Control characters are not allowed here.', 'Znaki sterujące nie są tu dozwolone.');
  var vt = field.vtype;
  if (vt === 'text' || vt === 'multiline') {
    if (field.key === 'trapped' && ['True', 'False', 'Unknown'].indexOf(s.trim()) < 0) {
      return L('Enter True, False or Unknown.', 'Wpisz True, False albo Unknown.');
    }
    if (field.key === 'gps_time' && !/^\d{1,2}:\d{2}:\d{2}$/.test(s.trim())) {
      return L('Use HH:MM:SS format, for example 10:15:00.', 'Użyj formatu GG:MM:SS, na przykład 10:15:00.');
    }
    return '';
  }
  if (vt === 'date') {
    if (!parseDateVal(s)) return L('Enter a valid date, e.g. 2026-03-14 or 2026-03-14 10:15:00.', 'Wpisz poprawną datę, np. 2026-03-14 albo 2026-03-14 10:15:00.');
    return '';
  }
  if (vt === 'gps') {
    if (!parseGps(s)) return L('Enter latitude (-90 to 90) and longitude (-180 to 180), e.g. 52.534781, 17.595667.', 'Wpisz szerokość (-90 do 90) i długość (-180 do 180), np. 52.534781, 17.595667.');
    return '';
  }
  if (vt === 'bool') {
    if (s !== 'true' && s !== 'false') return L('Choose Yes or No.', 'Wybierz Tak albo Nie.');
    return '';
  }
  if (vt === 'number') {
    var sn = s.trim().replace(',', '.');
    if (!/^[+\-]?\d+(?:\.\d+)?$/.test(sn) || !Number.isFinite(Number(sn))) return L('Enter a valid number.', 'Wpisz poprawną liczbę.');
    return '';
  }
  if (vt === 'int') {
    var list = field.multi ? s.split(/\s*,\s*/) : [s.trim()];
    var min = field.intMin !== undefined ? field.intMin : 0;
    var max = field.intMax !== undefined ? field.intMax : 4294967295;
    if (field.key === 'orientation') { min = 1; max = 8; }
    for (var i = 0; i < list.length; i++) {
      if (!/^[+\-]?\d+$/.test(list[i])) return L('Enter a whole number (' + min + ' to ' + max + ').', 'Wpisz liczbę całkowitą (od ' + min + ' do ' + max + ').');
      var n = Number(list[i]);
      if (n < min || n > max) return L('Number must be between ' + min + ' and ' + max + '.', 'Liczba musi być od ' + min + ' do ' + max + '.');
    }
    return '';
  }
  if (vt === 'rational' || vt === 'srational') {
    var signed = vt === 'srational';
    var items = field.multi ? s.split(/\s*,\s*/) : [s.trim()];
    for (var k = 0; k < items.length; k++) {
      if (!parseRational(items[k], signed)) {
        return signed
          ? L('Enter a number or fraction like -3/10 or 1.5 (denominator cannot be 0).', 'Wpisz liczbę albo ułamek, np. -3/10 albo 1.5 (mianownik nie może być zerem).')
          : L('Enter a non-negative number or fraction like 1/125 or 2.8 (denominator cannot be 0).', 'Wpisz nieujemną liczbę albo ułamek, np. 1/125 albo 2.8 (mianownik nie może być zerem).');
      }
    }
    return '';
  }
  return '';
}

/** Validates an own field name for the target file format. Returns error message or ''. */
function validateOwnName(fmt, rawName) {
  var name = String(rawName).trim();
  if (!name) return L('Enter a field name.', 'Wpisz nazwę pola.');
  if (hasCtrl(name)) return L('Control characters are not allowed in the name.', 'Znaki sterujące nie są dozwolone w nazwie.');
  if (fmt === 'jpeg' || fmt === 'webp' || fmt === 'pdf') {
    if (name.length > 64) return L('The name can be at most 64 characters long.', 'Nazwa może mieć najwyżej 64 znaki.');
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name)) {
      return L('For this format, start with a letter or "_" and use only ASCII letters, digits, ".", "-" or "_" (no spaces).', 'W tym formacie zacznij od litery lub "_" i używaj tylko liter bez ogonków, cyfr, ".", "-" lub "_" (bez spacji).');
    }
    if (fmt === 'pdf' && ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Trapped'].indexOf(name) >= 0) {
      return L('This is a standard PDF field. Choose it under "Standard field".', 'To jest standardowe pole PDF. Wybierz je w „Standardowe pole”.');
    }
    return '';
  }
  if (fmt === 'png') {
    if (name.length > 79) return L('A PNG keyword can be at most 79 characters long.', 'Nazwa pola PNG może mieć najwyżej 79 znaków.');
    if (/^\s|\s$|\s{2}/.test(name)) return L('No double spaces in a PNG field name.', 'Bez podwójnych spacji w nazwie pola PNG.');
    if (name === 'XML:com.adobe.xmp') return L('That keyword is reserved for XMP data.', 'Ta nazwa jest zarezerwowana dla danych XMP.');
    for (var i = 0; i < name.length; i++) {
      var c = name.charCodeAt(i);
      if (!((c >= 32 && c <= 126) || (c >= 161 && c <= 255))) {
        return L('PNG field names allow only basic Latin-1 letters, digits and symbols.', 'Nazwy pól PNG dopuszczają tylko znaki z zestawu Latin-1.');
      }
    }
    return '';
  }
  if (name.length > 120) return L('The name can be at most 120 characters long.', 'Nazwa może mieć najwyżej 120 znaków.');
  return '';
}

/* ---------------------------------------------------------------------------
   Canonical metadata catalog (groups, readable names, format defaults)
   --------------------------------------------------------------------------- */

var GROUPS = [
  { id: 'basic', en: 'Basic', pl: 'Podstawowe' },
  { id: 'camera', en: 'Camera and photo', pl: 'Aparat i zdjęcie' },
  { id: 'place', en: 'Place', pl: 'Miejsce' },
  { id: 'document', en: 'Document', pl: 'Dokument' },
  { id: 'own', en: 'Own fields', pl: 'Własne pola' },
  { id: 'technical', en: 'Technical', pl: 'Techniczne' }
];

var CANON = {
  title: { g: 'basic', en: 'Title', pl: 'Tytuł', vt: 'text' },
  author: { g: 'basic', en: 'Author', pl: 'Autor', vt: 'text' },
  description: { g: 'basic', en: 'Description', pl: 'Opis', vt: 'multiline' },
  subject: { g: 'basic', en: 'Subject', pl: 'Temat', vt: 'text' },
  keywords: { g: 'basic', en: 'Keywords', pl: 'Słowa kluczowe', vt: 'text' },
  copyright: { g: 'basic', en: 'Copyright', pl: 'Prawa autorskie', vt: 'text' },
  comment: { g: 'basic', en: 'Comment', pl: 'Komentarz', vt: 'multiline' },
  jpeg_comment: { g: 'basic', en: 'JPEG comment', pl: 'Komentarz JPEG', vt: 'multiline' },
  created: { g: 'basic', en: 'Created', pl: 'Utworzono', vt: 'date' },
  modified: { g: 'basic', en: 'Last modified', pl: 'Ostatnia zmiana', vt: 'date' },
  taken: { g: 'basic', en: 'Date taken', pl: 'Data wykonania', vt: 'date' },
  digitized: { g: 'basic', en: 'Date digitized', pl: 'Data cyfryzacji', vt: 'date' },
  software: { g: 'basic', en: 'Program', pl: 'Program', vt: 'text' },
  producer: { g: 'basic', en: 'PDF producer', pl: 'Program tworzący PDF', vt: 'text' },
  headline: { g: 'basic', en: 'Headline', pl: 'Nagłówek', vt: 'text' },
  credit: { g: 'basic', en: 'Credit', pl: 'Źródło', vt: 'text' },
  caption_writer: { g: 'basic', en: 'Caption writer', pl: 'Autor opisu', vt: 'text' },
  rights_owner: { g: 'basic', en: 'Rights owner', pl: 'Właściciel praw', vt: 'text' },
  category: { g: 'basic', en: 'Category', pl: 'Kategoria', vt: 'text' },
  language: { g: 'basic', en: 'Language', pl: 'Język', vt: 'text' },
  rating: { g: 'basic', en: 'Rating', pl: 'Ocena', vt: 'int' },
  disclaimer: { g: 'basic', en: 'Disclaimer', pl: 'Zastrzeżenie', vt: 'text' },
  warning: { g: 'basic', en: 'Warning', pl: 'Ostrzeżenie', vt: 'text' },

  make: { g: 'camera', en: 'Camera make', pl: 'Producent aparatu', vt: 'text' },
  model: { g: 'camera', en: 'Camera model', pl: 'Model aparatu', vt: 'text' },
  camera_owner: { g: 'camera', en: 'Camera owner', pl: 'Właściciel aparatu', vt: 'text' },
  camera_serial: { g: 'camera', en: 'Camera serial number', pl: 'Numer seryjny aparatu', vt: 'text' },
  lens_make: { g: 'camera', en: 'Lens make', pl: 'Producent obiektywu', vt: 'text' },
  lens_model: { g: 'camera', en: 'Lens model', pl: 'Model obiektywu', vt: 'text' },
  lens_serial: { g: 'camera', en: 'Lens serial number', pl: 'Numer seryjny obiektywu', vt: 'text' },
  exposure_time: { g: 'camera', en: 'Exposure time (s)', pl: 'Czas naświetlania (s)', vt: 'rational' },
  fnumber: { g: 'camera', en: 'Aperture (f-number)', pl: 'Przysłona (f/)', vt: 'rational' },
  iso: { g: 'camera', en: 'ISO sensitivity', pl: 'Czułość ISO', vt: 'int' },
  focal_length: { g: 'camera', en: 'Focal length (mm)', pl: 'Ogniskowa (mm)', vt: 'rational' },
  focal_length_35: { g: 'camera', en: 'Focal length (35 mm)', pl: 'Ogniskowa (35 mm)', vt: 'int' },
  exposure_bias: { g: 'camera', en: 'Exposure bias (EV)', pl: 'Korekta ekspozycji (EV)', vt: 'srational' },
  flash: { g: 'camera', en: 'Flash', pl: 'Lampa błyskowa', vt: 'int' },
  white_balance: { g: 'camera', en: 'White balance', pl: 'Balans bieli', vt: 'int' },
  exposure_mode: { g: 'camera', en: 'Exposure mode', pl: 'Tryb ekspozycji', vt: 'int' },
  exposure_program: { g: 'camera', en: 'Exposure program', pl: 'Program ekspozycji', vt: 'int' },
  metering_mode: { g: 'camera', en: 'Metering mode', pl: 'Pomiar światła', vt: 'int' },
  orientation: { g: 'camera', en: 'Orientation', pl: 'Orientacja', vt: 'int' },
  x_res: { g: 'camera', en: 'X resolution', pl: 'Rozdzielczość pozioma', vt: 'rational' },
  y_res: { g: 'camera', en: 'Y resolution', pl: 'Rozdzielczość pionowa', vt: 'rational' },
  res_unit: { g: 'camera', en: 'Resolution unit', pl: 'Jednostka rozdzielczości', vt: 'int' },
  color_space: { g: 'camera', en: 'Colour space', pl: 'Przestrzeń barw', vt: 'int' },
  pixel_x: { g: 'camera', en: 'Image width (EXIF)', pl: 'Szerokość (EXIF)', vt: 'int' },
  pixel_y: { g: 'camera', en: 'Image height (EXIF)', pl: 'Wysokość (EXIF)', vt: 'int' },
  image_uid: { g: 'camera', en: 'Image unique ID', pl: 'Identyfikator zdjęcia', vt: 'text' },
  offset_time: { g: 'camera', en: 'Time zone offset', pl: 'Strefa czasowa', vt: 'text' },
  offset_time_orig: { g: 'camera', en: 'Time zone offset (taken)', pl: 'Strefa czasowa wykonania', vt: 'text' },
  offset_time_dig: { g: 'camera', en: 'Time zone offset (digitized)', pl: 'Strefa czasowa cyfryzacji', vt: 'text' },
  subsec_orig: { g: 'camera', en: 'Subseconds (taken)', pl: 'Ułamki sekundy wykonania', vt: 'text' },
  makernote: { g: 'camera', en: 'Camera maker notes (MakerNote)', pl: 'Notatki producenta aparatu (MakerNote)', vt: 'binary' },
  thumbnail: { g: 'camera', en: 'Embedded thumbnail', pl: 'Miniatura w pliku', vt: 'binary' },

  gps: { g: 'place', en: 'GPS coordinates (lat, lon)', pl: 'Współrzędne GPS (szer., dł.)', vt: 'gps' },
  gps_alt: { g: 'place', en: 'Altitude (m)', pl: 'Wysokość n.p.m. (m)', vt: 'number' },
  gps_date: { g: 'place', en: 'GPS date', pl: 'Data GPS', vt: 'text' },
  gps_time: { g: 'place', en: 'GPS time (UTC)', pl: 'Czas GPS (UTC)', vt: 'text' },
  city: { g: 'place', en: 'City', pl: 'Miasto', vt: 'text' },
  state: { g: 'place', en: 'Region / state', pl: 'Region / województwo', vt: 'text' },
  country: { g: 'place', en: 'Country', pl: 'Kraj', vt: 'text' },
  country_code: { g: 'place', en: 'Country code', pl: 'Kod kraju', vt: 'text' },
  location: { g: 'place', en: 'Sublocation', pl: 'Miejsce szczegółowe', vt: 'text' },

  company: { g: 'document', en: 'Company', pl: 'Firma', vt: 'text' },
  manager: { g: 'document', en: 'Manager', pl: 'Przełożony', vt: 'text' },
  last_modified_by: { g: 'document', en: 'Last saved by', pl: 'Ostatnio zapisane przez', vt: 'text' },
  printed_by: { g: 'document', en: 'Printed by', pl: 'Wydrukowane przez', vt: 'text' },
  last_printed: { g: 'document', en: 'Last printed', pl: 'Ostatni wydruk', vt: 'date' },
  revision: { g: 'document', en: 'Revision', pl: 'Wersja / liczba zapisów', vt: 'int' },
  editing_time: { g: 'document', en: 'Editing time (minutes)', pl: 'Czas edycji (minuty)', vt: 'int' },
  editing_duration: { g: 'document', en: 'Editing duration', pl: 'Czas edycji', vt: 'text' },
  template: { g: 'document', en: 'Template', pl: 'Szablon', vt: 'text' },
  hyperlink_base: { g: 'document', en: 'Hyperlink base', pl: 'Adres bazowy odnośników', vt: 'text' },
  app_version: { g: 'document', en: 'Program version', pl: 'Wersja programu', vt: 'text' },
  content_status: { g: 'document', en: 'Status', pl: 'Status', vt: 'text' },
  identifier: { g: 'document', en: 'Identifier', pl: 'Identyfikator', vt: 'text' },
  pages: { g: 'document', en: 'Pages', pl: 'Strony', vt: 'int' },
  words: { g: 'document', en: 'Words', pl: 'Słowa', vt: 'int' },
  chars: { g: 'document', en: 'Characters', pl: 'Znaki', vt: 'int' },
  chars_spaces: { g: 'document', en: 'Characters with spaces', pl: 'Znaki ze spacjami', vt: 'int' },
  paragraphs: { g: 'document', en: 'Paragraphs', pl: 'Akapity', vt: 'int' },
  lines: { g: 'document', en: 'Lines', pl: 'Wiersze', vt: 'int' },
  slides: { g: 'document', en: 'Slides', pl: 'Slajdy', vt: 'int' },
  notes_count: { g: 'document', en: 'Notes', pl: 'Notatki', vt: 'int' },
  hidden_slides: { g: 'document', en: 'Hidden slides', pl: 'Ukryte slajdy', vt: 'int' },
  tables_count: { g: 'document', en: 'Tables', pl: 'Tabele', vt: 'int' },
  images_count: { g: 'document', en: 'Images', pl: 'Obrazy', vt: 'int' },
  objects_count: { g: 'document', en: 'Objects', pl: 'Obiekty', vt: 'int' },
  doc_id: { g: 'document', en: 'Document ID', pl: 'Numer dokumentu', vt: 'text' },
  orig_doc_id: { g: 'document', en: 'Original document ID', pl: 'Numer pierwszej wersji', vt: 'text' },
  instance_id: { g: 'document', en: 'Instance ID', pl: 'Numer instancji', vt: 'text' },
  xmp_history: { g: 'document', en: 'Editing history', pl: 'Historia edycji', vt: 'readonly' },

  trapped: { g: 'technical', en: 'Trapped', pl: 'Trapping (PDF)', vt: 'text' },
  xmptk: { g: 'technical', en: 'XMP toolkit', pl: 'Narzędzie XMP', vt: 'text' }
};

/* Standard fields that can be added when empty, per format */
var STD_ADD = {
  jpeg: ['title', 'author', 'description', 'keywords', 'copyright', 'comment', 'jpeg_comment', 'taken', 'modified', 'software', 'make', 'model', 'lens_model', 'camera_owner', 'camera_serial', 'gps', 'gps_alt', 'city', 'state', 'country', 'location', 'headline', 'credit'],
  png: ['title', 'author', 'description', 'keywords', 'copyright', 'comment', 'created', 'modified', 'taken', 'software', 'credit', 'disclaimer', 'warning', 'make', 'model', 'gps', 'gps_alt', 'city', 'country'],
  webp: ['title', 'author', 'description', 'keywords', 'copyright', 'comment', 'taken', 'modified', 'software', 'make', 'model', 'lens_model', 'camera_owner', 'gps', 'gps_alt', 'city', 'state', 'country', 'location', 'headline', 'credit'],
  pdf: ['title', 'author', 'subject', 'keywords', 'description', 'copyright', 'software', 'producer', 'created', 'modified', 'company', 'manager'],
  docx: ['title', 'author', 'subject', 'keywords', 'description', 'category', 'language', 'content_status', 'identifier', 'created', 'modified', 'last_printed', 'last_modified_by', 'revision', 'company', 'manager', 'template', 'software', 'hyperlink_base'],
  xlsx: ['title', 'author', 'subject', 'keywords', 'description', 'category', 'language', 'content_status', 'created', 'modified', 'last_printed', 'last_modified_by', 'revision', 'company', 'manager', 'template', 'software', 'hyperlink_base'],
  pptx: ['title', 'author', 'subject', 'keywords', 'description', 'category', 'language', 'content_status', 'created', 'modified', 'last_printed', 'last_modified_by', 'revision', 'company', 'manager', 'template', 'software', 'hyperlink_base'],
  odf: ['title', 'author', 'subject', 'keywords', 'description', 'language', 'created', 'modified', 'last_printed', 'last_modified_by', 'printed_by', 'revision', 'software', 'template']
};

/* ---------------------------------------------------------------------------
   EXIF (TIFF) reader & offset-preserving editor
   Untouched values and MakerNote stay at their exact original TIFF offsets.
   Changed values (>4 bytes) and resized IFDs are appended at the end of the TIFF block.
   --------------------------------------------------------------------------- */

var EXIF_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

// Known EXIF tags per IFD -> canonical key OR technical name { en, pl, vt }
var EXIF_MAP = {
  IFD0: {
    0x010E: 'description', 0x010F: 'make', 0x0110: 'model', 0x0112: 'orientation',
    0x011A: 'x_res', 0x011B: 'y_res', 0x0128: 'res_unit', 0x0131: 'software',
    0x0132: 'modified', 0x013B: 'author', 0x8298: 'copyright',
    0x9C9B: 'title', 0x9C9C: 'comment', 0x9C9D: 'author', 0x9C9E: 'keywords', 0x9C9F: 'subject',
    0x0100: { en: 'Image width (TIFF)', pl: 'Szerokość obrazu (TIFF)' },
    0x0101: { en: 'Image height (TIFF)', pl: 'Wysokość obrazu (TIFF)' },
    0x0102: { en: 'Bits per sample', pl: 'Bity na próbkę' },
    0x0103: { en: 'Compression', pl: 'Kompresja' },
    0x0106: { en: 'Photometric interpretation', pl: 'Interpretacja fotometryczna' },
    0x0115: { en: 'Samples per pixel', pl: 'Próbki na piksel' },
    0x0213: { en: 'YCbCr positioning', pl: 'Pozycjonowanie YCbCr' },
    0x013E: { en: 'White point', pl: 'Punkt bieli' },
    0x013F: { en: 'Primary chromaticities', pl: 'Chromatyczność barw podstawowych' }
  },
  Exif: {
    0x829A: 'exposure_time', 0x829D: 'fnumber', 0x8822: 'exposure_program', 0x8827: 'iso',
    0x9003: 'taken', 0x9004: 'digitized', 0x9010: 'offset_time', 0x9011: 'offset_time_orig', 0x9012: 'offset_time_dig',
    0x9204: 'exposure_bias', 0x9207: 'metering_mode', 0x9209: 'flash', 0x920A: 'focal_length',
    0x927C: 'makernote', 0x9286: 'comment', 0x9291: 'subsec_orig',
    0xA001: 'color_space', 0xA002: 'pixel_x', 0xA003: 'pixel_y',
    0xA402: 'exposure_mode', 0xA403: 'white_balance', 0xA405: 'focal_length_35',
    0xA420: 'image_uid', 0xA430: 'camera_owner', 0xA431: 'camera_serial',
    0xA433: 'lens_make', 0xA434: 'lens_model', 0xA435: 'lens_serial',
    0x9000: { en: 'Exif version', pl: 'Wersja Exif', ascii4: true },
    0xA000: { en: 'Flashpix version', pl: 'Wersja Flashpix', ascii4: true },
    0x9101: { en: 'Components configuration', pl: 'Układ składowych' },
    0x9102: { en: 'Compressed bits per pixel', pl: 'Skompresowane bity na piksel' },
    0x9201: { en: 'Shutter speed value', pl: 'Wartość czasu migawki' },
    0x9202: { en: 'Aperture value', pl: 'Wartość przysłony' },
    0x9203: { en: 'Brightness value', pl: 'Wartość jasności' },
    0x9205: { en: 'Max aperture value', pl: 'Maksymalna przysłona' },
    0x9208: { en: 'Light source', pl: 'Źródło światła' },
    0x9290: { en: 'Subseconds (modified)', pl: 'Ułamki sekundy (zmiana)' },
    0x9292: { en: 'Subseconds (digitized)', pl: 'Ułamki sekundy (cyfryzacja)' },
    0xA20E: { en: 'Focal plane X resolution', pl: 'Rozdzielczość X matrycy' },
    0xA20F: { en: 'Focal plane Y resolution', pl: 'Rozdzielczość Y matrycy' },
    0xA210: { en: 'Focal plane resolution unit', pl: 'Jednostka rozdzielczości matrycy' },
    0xA217: { en: 'Sensing method', pl: 'Typ matrycy' },
    0xA300: { en: 'File source', pl: 'Źródło pliku' },
    0xA301: { en: 'Scene type', pl: 'Typ sceny' },
    0xA401: { en: 'Custom rendered', pl: 'Przetwarzanie własne' },
    0xA404: { en: 'Digital zoom ratio', pl: 'Przybliżenie cyfrowe' },
    0xA406: { en: 'Scene capture type', pl: 'Typ sceny' },
    0xA407: { en: 'Gain control', pl: 'Wzmocnienie' },
    0xA408: { en: 'Contrast', pl: 'Kontrast' },
    0xA409: { en: 'Saturation', pl: 'Nasycenie' },
    0xA40A: { en: 'Sharpness', pl: 'Ostrość' },
    0xA432: { en: 'Lens specification', pl: 'Specyfikacja obiektywu' }
  },
  GPS: {
    0x0000: { en: 'GPS version', pl: 'Wersja GPS' },
    0x0007: 'gps_time',
    0x001D: 'gps_date',
    0x0008: { en: 'GPS satellites', pl: 'Satelity GPS' },
    0x0009: { en: 'GPS status', pl: 'Status GPS' },
    0x000A: { en: 'GPS measure mode', pl: 'Tryb pomiaru GPS' },
    0x000B: { en: 'GPS DOP', pl: 'Dokładność GPS (DOP)' },
    0x000C: { en: 'GPS speed unit', pl: 'Jednostka prędkości GPS' },
    0x000D: { en: 'GPS speed', pl: 'Prędkość GPS' },
    0x0010: { en: 'GPS image direction ref', pl: 'Odniesienie kierunku GPS' },
    0x0011: { en: 'GPS image direction', pl: 'Kierunek zdjęcia GPS' },
    0x0012: { en: 'GPS map datum', pl: 'Układ odniesienia GPS' },
    0x001B: { en: 'GPS processing method', pl: 'Metoda pomiaru GPS' }
  },
  Interop: {
    0x0001: { en: 'Interoperability index', pl: 'Indeks zgodności' },
    0x0002: { en: 'Interoperability version', pl: 'Wersja zgodności', ascii4: true }
  },
  IFD1: {
    0x0103: { en: 'Thumbnail compression', pl: 'Kompresja miniatury' },
    0x011A: { en: 'Thumbnail X resolution', pl: 'Rozdzielczość X miniatury' },
    0x011B: { en: 'Thumbnail Y resolution', pl: 'Rozdzielczość Y miniatury' },
    0x0128: { en: 'Thumbnail resolution unit', pl: 'Jednostka rozdzielczości miniatury' }
  }
};

function exifReadU16(b, le, o) { return le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]; }
function exifReadI16(b, le, o) { var v = exifReadU16(b, le, o); return v >= 0x8000 ? v - 0x10000 : v; }
function exifReadU32(b, le, o) { return (le ? b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24) : (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
function exifReadI32(b, le, o) { return exifReadU32(b, le, o) | 0; }
function exifWriteU16(b, le, o, v) { if (le) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; } else { b[o] = (v >>> 8) & 255; b[o + 1] = v & 255; } }
function exifWriteU32(b, le, o, v) { if (le) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; } else { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; } }

function decodeUtf16(bytes, le) {
  var s = '';
  for (var i = 0; i + 1 < bytes.length; i += 2) {
    var c = le ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}
function encodeUtf16(str, le, withNull) {
  var n = str.length + (withNull ? 1 : 0), b = new Uint8Array(n * 2);
  for (var i = 0; i < str.length; i++) exifWriteU16(b, le, i * 2, str.charCodeAt(i));
  return b;
}

function exifDecodeUserComment(bytes, le) {
  if (bytes.length <= 8) return '';
  var head = latin(bytes, 0, 8), body = bytes.subarray(8);
  if (head === 'ASCII\u0000\u0000\u0000') {
    var z = body.indexOf(0);
    return utf8(z >= 0 ? body.subarray(0, z) : body);
  }
  if (head === 'UNICODE\u0000') {
    var ule = le;
    if (body.length >= 2 && body[0] === 0xFF && body[1] === 0xFE) { ule = true; body = body.subarray(2); }
    else if (body.length >= 2 && body[0] === 0xFE && body[1] === 0xFF) { ule = false; body = body.subarray(2); }
    return decodeUtf16(body, ule);
  }
  var z2 = body.indexOf(0);
  return utf8(z2 >= 0 ? body.subarray(0, z2) : body);
}
function exifEncodeUserComment(str, le) {
  var ascii = !/[^\x00-\x7F]/.test(str);
  if (ascii) {
    var body = encLatin(str), out = new Uint8Array(8 + body.length);
    out.set(encLatin('ASCII\u0000\u0000\u0000'), 0); out.set(body, 8);
    return out;
  }
  var u = encodeUtf16(str, le, false), out2 = new Uint8Array(8 + u.length);
  out2.set(encLatin('UNICODE\u0000'), 0); out2.set(u, 8);
  return out2;
}

/** Reads an entire TIFF/EXIF block into structured IFDs and flat entry records. */
function exifRead(tiff) {
  if (!tiff || tiff.length < 8) return null;
  var le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4D && tiff[1] === 0x4D)) return null;
  if (exifReadU16(tiff, le, 2) !== 0x002A) return null;
  var seen = {}, ifds = {};
  var readDir = function (name, off) {
    if (!off || off + 2 > tiff.length || seen[off]) return null;
    seen[off] = true;
    var cnt = exifReadU16(tiff, le, off);
    if (cnt > MOST.exifTags || off + 2 + cnt * 12 > tiff.length) return null;
    var entries = [], byTag = {};
    for (var i = 0; i < cnt; i++) {
      var eo = off + 2 + i * 12;
      var tag = exifReadU16(tiff, le, eo), type = exifReadU16(tiff, le, eo + 2), n = exifReadU32(tiff, le, eo + 4);
      var sz = EXIF_SIZE[type] || 0, total = sz * n;
      var raw4 = tiff.slice(eo + 8, eo + 12);
      var pos = total <= 4 ? eo + 8 : exifReadU32(tiff, le, eo + 8);
      var ok = sz > 0 && total <= MOST.exif && pos + total <= tiff.length;
      var ent = { ifd: name, tag: tag, type: type, cnt: n, pos: pos, len: total, entryOff: eo, raw4: raw4, ok: ok, data: ok ? tiff.subarray(pos, pos + total) : new Uint8Array(0) };
      entries.push(ent);
      byTag[tag] = ent;
    }
    var nextOff = off + 2 + cnt * 12 + 4 <= tiff.length ? exifReadU32(tiff, le, off + 2 + cnt * 12) : 0;
    var d = { name: name, off: off, entries: entries, byTag: byTag, next: nextOff, tableLen: 2 + cnt * 12 + 4 };
    ifds[name] = d;
    return d;
  };
  var d0 = readDir('IFD0', exifReadU32(tiff, le, 4));
  if (!d0) return null;
  var ptr = function (d, tag) { var e = d && d.byTag[tag]; if (!e || !e.ok) return 0; return e.type === 4 ? exifReadU32(tiff, le, e.pos) : e.type === 3 ? exifReadU16(tiff, le, e.pos) : 0; };
  var dExif = readDir('Exif', ptr(d0, 0x8769));
  readDir('GPS', ptr(d0, 0x8825));
  if (dExif) readDir('Interop', ptr(dExif, 0xA005));
  if (d0.next) readDir('IFD1', d0.next);
  return { tiff: tiff, le: le, ifds: ifds };
}

/** Converts parsed EXIF into raw binding entries for the unified field builder. */
function exifEntries(parsed) {
  if (!parsed) return [];
  var le = parsed.le, tiff = parsed.tiff, out = [];
  var strOf = function (e) { var z = e.data.indexOf(0); return utf8(z >= 0 ? e.data.subarray(0, z) : e.data); };
  var ratPair = function (e, i, signed) {
    var o = e.pos + i * 8;
    var n = signed ? exifReadI32(tiff, le, o) : exifReadU32(tiff, le, o);
    var d = signed ? exifReadI32(tiff, le, o + 4) : exifReadU32(tiff, le, o + 4);
    return [n, d];
  };
  var numVal = function (e, i) {
    var o = e.pos + i * EXIF_SIZE[e.type];
    if (e.type === 1) return tiff[o];
    if (e.type === 6) return tiff[o] > 127 ? tiff[o] - 256 : tiff[o];
    if (e.type === 3) return exifReadU16(tiff, le, o);
    if (e.type === 8) return exifReadI16(tiff, le, o);
    if (e.type === 4) return exifReadU32(tiff, le, o);
    if (e.type === 9) return exifReadI32(tiff, le, o);
    return 0;
  };
  var intBounds = function (type) {
    if (type === 1) return [0, 255];
    if (type === 6) return [-128, 127];
    if (type === 3) return [0, 65535];
    if (type === 8) return [-32768, 32767];
    if (type === 4) return [0, 4294967295];
    return [-2147483648, 2147483647];
  };

  // Special combined GPS Lat/Lon and Altitude
  var gpsSkip = {};
  var g = parsed.ifds.GPS;
  if (g) {
    var latE = g.byTag[2], lonE = g.byTag[4], latR = g.byTag[1], lonR = g.byTag[3];
    if (latE && lonE && latE.ok && lonE.ok && latE.type === 5 && lonE.type === 5 && latE.cnt === 3 && lonE.cnt === 3) {
      var dms = function (e) {
        var a = ratPair(e, 0, false), b = ratPair(e, 1, false), c = ratPair(e, 2, false);
        return (a[1] ? a[0] / a[1] : 0) + (b[1] ? b[0] / b[1] : 0) / 60 + (c[1] ? c[0] / c[1] : 0) / 3600;
      };
      var lat = dms(latE), lon = dms(lonE);
      if (latR && latR.ok && strOf(latR).toUpperCase() === 'S') lat = -lat;
      if (lonR && lonR.ok && strOf(lonR).toUpperCase() === 'W') lon = -lon;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        gpsSkip[1] = gpsSkip[2] = gpsSkip[3] = gpsSkip[4] = true;
        out.push({
          canon: 'gps', store: 'exif', special: 'gps', ifd: 'GPS', tag: 2,
          source: 'EXIF · GPS · 0x0002 / 0x0004',
          val: lat.toFixed(6) + ', ' + lon.toFixed(6), vtype: 'gps'
        });
      }
    }
    var altE = g.byTag[6], altR = g.byTag[5];
    if (altE && altE.ok && altE.type === 5 && altE.cnt >= 1) {
      var ap = ratPair(altE, 0, false);
      if (ap[1]) {
        var alt = ap[0] / ap[1];
        if (altR && altR.ok && altR.data[0] === 1) alt = -alt;
        gpsSkip[5] = gpsSkip[6] = true;
        var altStr = String(Math.round(alt * 100) / 100);
        out.push({
          canon: 'gps_alt', store: 'exif', special: 'gps_alt', ifd: 'GPS', tag: 6,
          source: 'EXIF · GPS · 0x0006', val: altStr, vtype: 'number'
        });
      }
    }
  }

  // Special combined IFD1 thumbnail
  var ifd1Skip = {};
  var d1 = parsed.ifds.IFD1;
  if (d1 && d1.byTag[0x0201] && d1.byTag[0x0202] && d1.byTag[0x0201].ok && d1.byTag[0x0202].ok) {
    var tOff = numVal(d1.byTag[0x0201], 0), tLen = numVal(d1.byTag[0x0202], 0);
    ifd1Skip[0x0201] = ifd1Skip[0x0202] = true;
    out.push({
      canon: 'thumbnail', store: 'exif', special: 'thumbnail', ifd: 'IFD1', tag: 0x0201,
      source: 'EXIF · IFD1 · 0x0201', val: '', vtype: 'binary', binaryLen: tLen, thumbOff: tOff
    });
  }

  ['IFD0', 'Exif', 'GPS', 'Interop', 'IFD1'].forEach(function (ifdName) {
    var d = parsed.ifds[ifdName];
    if (!d) return;
    var map = EXIF_MAP[ifdName] || {};
    d.entries.forEach(function (e) {
      if (ifdName === 'IFD0' && (e.tag === 0x8769 || e.tag === 0x8825)) return;
      if (ifdName === 'Exif' && e.tag === 0xA005) return;
      if (ifdName === 'GPS' && gpsSkip[e.tag]) return;
      if (ifdName === 'IFD1' && ifd1Skip[e.tag]) return;

      var src = 'EXIF · ' + (ifdName === 'IFD0' ? hex4(e.tag) : ifdName + ' · ' + hex4(e.tag));
      var mapped = map[e.tag];
      var canon = typeof mapped === 'string' ? mapped : null;
      var info = typeof mapped === 'object' ? mapped : null;

      if (!e.ok) {
        out.push({
          canon: null, group: 'technical', en: ifdName + ' ' + hex4(e.tag), pl: ifdName + ' ' + hex4(e.tag),
          store: 'exif', ifd: ifdName, tag: e.tag, exifType: e.type, source: src, val: '', vtype: 'binary', binaryLen: e.len
        });
        return;
      }

      // MakerNote: always binary, view-only, removable
      if (ifdName === 'Exif' && e.tag === 0x927C) {
        out.push({ canon: 'makernote', store: 'exif', ifd: 'Exif', tag: 0x927C, exifType: e.type, source: src, val: '', vtype: 'binary', binaryLen: e.len });
        return;
      }
      // XP* UTF-16LE tags
      if (ifdName === 'IFD0' && e.tag >= 0x9C9B && e.tag <= 0x9C9F) {
        out.push({ canon: canon, store: 'exif', special: 'xp', ifd: 'IFD0', tag: e.tag, exifType: 1, source: src, val: decodeUtf16(e.data, true), vtype: canon && CANON[canon].vt || 'text' });
        return;
      }
      // UserComment
      if (ifdName === 'Exif' && e.tag === 0x9286) {
        out.push({ canon: 'comment', store: 'exif', special: 'usercomment', ifd: 'Exif', tag: 0x9286, exifType: 7, source: src, val: exifDecodeUserComment(e.data, le), vtype: 'multiline' });
        return;
      }
      // GPSTimeStamp (3 rationals -> HH:MM:SS)
      if (ifdName === 'GPS' && e.tag === 0x0007 && e.type === 5 && e.cnt === 3) {
        var hh = ratPair(e, 0, false), mm = ratPair(e, 1, false), ss = ratPair(e, 2, false);
        var hv = hh[1] ? Math.round(hh[0] / hh[1]) : 0, mv = mm[1] ? Math.round(mm[0] / mm[1]) : 0, sv = ss[1] ? Math.round(ss[0] / ss[1]) : 0;
        out.push({ canon: 'gps_time', store: 'exif', special: 'gps_time', ifd: 'GPS', tag: 0x0007, exifType: 5, source: src, val: pad2(hv) + ':' + pad2(mv) + ':' + pad2(sv), vtype: 'text' });
        return;
      }

      // Decode general EXIF value
      var val = '', vt = 'text', binaryLen = 0, multi = false, intMin, intMax;
      if (e.type === 2) {
        val = strOf(e);
        vt = (canon && CANON[canon].vt) || 'text';
      } else if (info && info.ascii4 && e.type === 7 && e.cnt === 4) {
        val = latin(e.data, 0, 4); vt = 'text';
      } else if (e.type === 7 || (e.type === 1 && e.cnt > 16) || e.cnt > 16) {
        vt = 'binary'; binaryLen = e.len;
      } else if (e.type === 5 || e.type === 10) {
        var signed = e.type === 10, parts = [];
        for (var r = 0; r < e.cnt; r++) { var rp = ratPair(e, r, signed); parts.push(rp[0] + '/' + rp[1]); }
        val = parts.join(', '); vt = signed ? 'srational' : 'rational'; multi = e.cnt > 1;
      } else if (e.type === 1 || e.type === 3 || e.type === 4 || e.type === 6 || e.type === 8 || e.type === 9) {
        var nums = [];
        for (var k = 0; k < e.cnt; k++) nums.push(String(numVal(e, k)));
        val = nums.join(', '); vt = 'int'; multi = e.cnt > 1;
        var bnd = intBounds(e.type); intMin = bnd[0]; intMax = bnd[1];
      } else {
        vt = 'binary'; binaryLen = e.len;
      }
      out.push({
        canon: canon,
        group: canon ? CANON[canon].g : (ifdName === 'GPS' ? 'place' : 'technical'),
        en: canon ? CANON[canon].en : (info ? info.en : ifdName + ' · Tag ' + hex4(e.tag)),
        pl: canon ? CANON[canon].pl : (info ? info.pl : ifdName + ' · Tag ' + hex4(e.tag)),
        store: 'exif', ifd: ifdName, tag: e.tag, exifType: e.type,
        source: src, val: val, vtype: canon && vt !== 'binary' ? CANON[canon].vt : vt,
        binaryLen: binaryLen, multi: multi, intMin: intMin, intMax: intMax, ascii4: !!(info && info.ascii4)
      });
    });
  });
  return out;
}

/** Encodes a single EXIF value into { type, cnt, bytes }. */
function exifEncodeVal(op, le) {
  var type = op.exifType || 2, val = op.val;
  if (op.special === 'xp') {
    var xb = encodeUtf16(String(val), true, true);
    return { type: 1, cnt: xb.length, bytes: xb };
  }
  if (op.special === 'usercomment') {
    var ub = exifEncodeUserComment(String(val), le);
    return { type: 7, cnt: ub.length, bytes: ub };
  }
  if (op.special === 'gps_time') {
    var tp = String(val).trim().split(':').map(Number);
    var tb = new Uint8Array(24);
    for (var ti = 0; ti < 3; ti++) { exifWriteU32(tb, le, ti * 8, tp[ti] || 0); exifWriteU32(tb, le, ti * 8 + 4, 1); }
    return { type: 5, cnt: 3, bytes: tb };
  }
  if (op.ascii4) {
    var a4 = encLatin((String(val) + '0000').slice(0, 4));
    return { type: 7, cnt: 4, bytes: a4 };
  }
  if (type === 2) {
    var s = String(val);
    if (op.isDate) { var pd = parseDateVal(s); if (pd) s = dateToExif(pd); }
    var u = encUtf8(s), z = new Uint8Array(u.length + 1);
    z.set(u, 0); z[u.length] = 0;
    return { type: 2, cnt: z.length, bytes: z };
  }
  if (type === 5 || type === 10) {
    var signed = type === 10;
    var items = String(val).split(/\s*,\s*/).map(function (x) { return parseRational(x, signed) || [0, 1]; });
    var rb = new Uint8Array(items.length * 8);
    items.forEach(function (rp, idx) { exifWriteU32(rb, le, idx * 8, rp[0] >>> 0); exifWriteU32(rb, le, idx * 8 + 4, rp[1] >>> 0); });
    return { type: type, cnt: items.length, bytes: rb };
  }
  var nums = String(val).split(/\s*,\s*/).map(function (x) { return Number(x.trim()) || 0; });
  var sz = EXIF_SIZE[type] || 2, nb = new Uint8Array(nums.length * sz);
  nums.forEach(function (num, idx) {
    var o = idx * sz;
    if (sz === 1) nb[o] = num & 255;
    else if (sz === 2) exifWriteU16(nb, le, o, num & 0xFFFF);
    else exifWriteU32(nb, le, o, num >>> 0);
  });
  return { type: type, cnt: nums.length, bytes: nb };
}

/** Applies EXIF ops without moving MakerNote or any existing offsets. Returns new TIFF Uint8Array or null if empty.
 *  `holes`: ranges that nothing uses after these changes. Only given when the block did not fit without them. */
function exifApply(parsed, ops, maxBytes, holes) {
  if (!ops.length) return parsed ? parsed.tiff : null;

  // Expand compound ops (gps, gps_alt, thumbnail) into raw per-tag ops
  var rawOps = [];
  ops.forEach(function (op) {
    if (op.special === 'gps') {
      if (op.action === 'del') {
        [1, 2, 3, 4].forEach(function (t) { rawOps.push({ action: 'del', ifd: 'GPS', tag: t }); });
      } else {
        var g = parseGps(op.val);
        var latDms = degToDms(g.lat), lonDms = degToDms(g.lon);
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 0, exifType: 1, val: '2, 3, 0, 0', onlyIfMissing: true });
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 1, exifType: 2, val: g.lat < 0 ? 'S' : 'N' });
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 2, exifType: 5, val: latDms.map(function (r) { return r[0] + '/' + r[1]; }).join(', ') });
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 3, exifType: 2, val: g.lon < 0 ? 'W' : 'E' });
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 4, exifType: 5, val: lonDms.map(function (r) { return r[0] + '/' + r[1]; }).join(', ') });
      }
    } else if (op.special === 'gps_alt') {
      if (op.action === 'del') {
        rawOps.push({ action: 'del', ifd: 'GPS', tag: 5 });
        rawOps.push({ action: 'del', ifd: 'GPS', tag: 6 });
      } else {
        var n = Number(String(op.val).trim().replace(',', '.'));
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 5, exifType: 1, val: n < 0 ? '1' : '0' });
        rawOps.push({ action: 'set', ifd: 'GPS', tag: 6, exifType: 5, val: Math.round(Math.abs(n) * 100) + '/100' });
      }
    } else if (op.special === 'thumbnail') {
      if (op.action === 'del') {
        rawOps.push({ action: 'del', ifd: 'IFD1', tag: 0x0201, thumbOff: op.thumbOff, thumbLen: op.binaryLen });
        rawOps.push({ action: 'del', ifd: 'IFD1', tag: 0x0202 });
      }
    } else {
      rawOps.push(op);
    }
  });

  var le = parsed ? parsed.le : false;
  var base = parsed ? parsed.tiff.slice() : new Uint8Array([0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08]);
  var appends = [], endOff = base.length;
  var alloc = function (bytes) {
    for (var h = 0; holes && h < holes.length; h++) {
      var from = holes[h][0] + (holes[h][0] & 1);
      if (from + bytes.length > holes[h][1]) continue;
      base.set(bytes, from); holes[h][0] = from + bytes.length;
      return from;
    }
    if (endOff & 1) { appends.push(new Uint8Array(1)); endOff++; }
    var at = endOff;
    appends.push(bytes);
    endOff += bytes.length;
    return at;
  };
  var makeVal4 = function (bytes) {
    var v4 = new Uint8Array(4);
    if (bytes.length <= 4) v4.set(bytes, 0);
    else exifWriteU32(v4, le, 0, alloc(bytes));
    return v4;
  };

  // Build mutable state for each IFD from original parsed IFDs
  var dirs = {};
  ['IFD0', 'Exif', 'GPS', 'Interop', 'IFD1'].forEach(function (nm) {
    var orig = parsed && parsed.ifds[nm];
    dirs[nm] = {
      orig: orig || null,
      next: orig ? orig.next : 0,
      resized: !orig,
      entries: orig ? orig.entries.map(function (e) {
        return { tag: e.tag, type: e.type, cnt: e.cnt, raw4: e.raw4.slice(), entryOff: e.entryOff, origPos: e.pos, origLen: e.len, dirty: false };
      }) : []
    };
  });

  var freed = []; // ranges in `base` freed by modified/deleted tags
  var byIfd = { IFD0: [], Exif: [], GPS: [], Interop: [], IFD1: [] };
  rawOps.forEach(function (op) { if (byIfd[op.ifd]) byIfd[op.ifd].push(op); });

  var applyDirOps = function (nm) {
    var d = dirs[nm], list = byIfd[nm];
    if (!list.length) return;
    list.forEach(function (op) {
      var matches = d.entries.filter(function (e) { return e.tag === op.tag; });
      if (op.onlyIfMissing && matches.length) return;
      matches.forEach(function (old) {
        if (old.origLen > 4 && old.origPos < base.length) freed.push([old.origPos, old.origPos + old.origLen]);
      });
      if (op.action === 'del') {
        if (matches.length) {
          if (op.thumbOff && op.thumbLen && op.thumbOff + op.thumbLen <= base.length) freed.push([op.thumbOff, op.thumbOff + op.thumbLen]);
          d.entries = d.entries.filter(function (e) { return e.tag !== op.tag; });
          d.resized = true;
        }
      } else {
        var enc = exifEncodeVal(op, le);
        var v4 = makeVal4(enc.bytes);
        if (matches.length) {
          matches.forEach(function (ex) {
            ex.type = enc.type; ex.cnt = enc.cnt; ex.raw4 = v4; ex.dirty = true; ex.origLen = 0;
          });
        } else {
          d.entries.push({ tag: op.tag, type: enc.type, cnt: enc.cnt, raw4: v4, entryOff: -1, origPos: 0, origLen: 0, dirty: true });
          d.resized = true;
        }
      }
    });
  };

  var setPtr = function (parentNm, ptrTag, targetOff) {
    var d = dirs[parentNm];
    var idx = d.entries.findIndex(function (e) { return e.tag === ptrTag; });
    if (!targetOff) {
      if (idx >= 0) { d.entries.splice(idx, 1); d.resized = true; }
      return;
    }
    var v4 = new Uint8Array(4); exifWriteU32(v4, le, 0, targetOff);
    if (idx >= 0) { d.entries[idx].type = 4; d.entries[idx].cnt = 1; d.entries[idx].raw4 = v4; d.entries[idx].dirty = true; }
    else { d.entries.push({ tag: ptrTag, type: 4, cnt: 1, raw4: v4, entryOff: -1, origPos: 0, origLen: 0, dirty: true }); d.resized = true; }
  };

  var flushDir = function (nm) {
    var d = dirs[nm];
    var changed = d.resized || d.entries.some(function (e) { return e.dirty; }) || (d.orig && d.next !== d.orig.next);
    if (!changed && d.orig) return d.orig.off;
    // Never overwrite a table that another live value may share.
    d.resized = true;
    if (d.orig) freed.push([d.orig.off, d.orig.off + d.orig.tableLen]);
    if (!d.entries.length && !d.next) return 0;
    // Write resized/new IFD table at end of TIFF block, sorted by ascending tag
    d.entries.sort(function (a, b) { return a.tag - b.tag; });
    var table = new Uint8Array(2 + d.entries.length * 12 + 4);
    exifWriteU16(table, le, 0, d.entries.length);
    d.entries.forEach(function (e, i) {
      var o = 2 + i * 12;
      exifWriteU16(table, le, o, e.tag);
      exifWriteU16(table, le, o + 2, e.type);
      exifWriteU32(table, le, o + 4, e.cnt);
      table.set(e.raw4, o + 8);
    });
    exifWriteU32(table, le, 2 + d.entries.length * 12, d.next);
    return alloc(table);
  };

  // Process bottom-up: Interop -> Exif, GPS, IFD1 -> IFD0
  applyDirOps('Interop');
  if (dirs.Interop.entries.length || dirs.Interop.orig) {
    var iOff = flushDir('Interop');
    if (dirs.Interop.resized || !iOff) setPtr('Exif', 0xA005, iOff);
  }
  applyDirOps('Exif');
  if (dirs.Exif.entries.length || dirs.Exif.orig) {
    var eOff = flushDir('Exif');
    if (dirs.Exif.resized || !eOff) setPtr('IFD0', 0x8769, eOff);
  }
  applyDirOps('GPS');
  if (dirs.GPS.entries.length || dirs.GPS.orig) {
    var gOff = flushDir('GPS');
    if (dirs.GPS.resized || !gOff) setPtr('IFD0', 0x8825, gOff);
  }
  applyDirOps('IFD1');
  if (dirs.IFD1.entries.length || dirs.IFD1.orig) {
    var d1Off = flushDir('IFD1');
    if (dirs.IFD1.resized || !d1Off) dirs.IFD0.next = d1Off;
  }
  applyDirOps('IFD0');
  if (!dirs.IFD0.entries.length && !dirs.IFD0.next) return null;
  var d0Off = flushDir('IFD0');
  exifWriteU32(base, le, 4, d0Off);

  // Follow the output graph, including aliases, SubIFDs and further next-IFDs.
  // Subtract live ranges rather than keeping an entire partly shared old value.
  // Real photos carry small faults (a thumbnail past the end, an unknown type): such a pointer protects nothing, and saving still works.
  var over = !!maxBytes && endOff > maxBytes, dead = [];
  if (over && (holes || !parsed || !freed.length)) throw fail('exiflimit');
  var result = joinBytes([base].concat(appends), endOff);
  var clear = function (from, to) { result.fill(0, from, to); dead.push([from, to]); };
  if (parsed && freed.length) {
    var keep = [[0, 8]], seen = {}, pending = [d0Off], visited = 0;
    var protect = function (at, len) {
      if (at >= 0 && len > 0 && at < base.length) keep.push([at, Math.min(at + len, base.length)]);
    };
    while (pending.length) {
      var off = pending.pop();
      if (!off || seen[off] || off + 2 > result.length) continue;
      if (++visited > MOST.exifTags) break;
      seen[off] = true;
      var count = exifReadU16(result, le, off), size = 2 + count * 12 + 4;
      if (count > MOST.exifTags || off + size > result.length) continue;
      protect(off, size);
      var values = {};
      for (var k = 0; k < count; k++) {
        var eo = off + 2 + k * 12, tag = exifReadU16(result, le, eo);
        var type = exifReadU16(result, le, eo + 2), n = exifReadU32(result, le, eo + 4);
        var unit = type === 13 ? 4 : EXIF_SIZE[type], len = unit * n;
        if (!unit) continue;
        var pos = len <= 4 ? eo + 8 : exifReadU32(result, le, eo + 8);
        protect(pos, len);
        var pointer = tag === 0x8769 || tag === 0x8825 || tag === 0xA005 || tag === 0x014A || type === 13;
        var image = tag === 0x0201 || tag === 0x0202 || tag === 0x0111 || tag === 0x0117 || tag === 0x0144 || tag === 0x0145;
        if ((pointer || image) && (type === 3 || type === 4 || type === 13)) {
          var nums = [];
          if (n > MOST.exifTags || pos + len > result.length) continue;
          for (var v = 0; v < n; v++) nums.push(type === 3 ? exifReadU16(result, le, pos + v * 2) : exifReadU32(result, le, pos + v * 4));
          if (pointer) pending = pending.concat(nums);
          if (image) values[tag] = nums;
        }
      }
      [[0x0201, 0x0202], [0x0111, 0x0117], [0x0144, 0x0145]].forEach(function (pair) {
        var starts = values[pair[0]], lengths = values[pair[1]];
        if (!starts || !lengths) return;
        starts.forEach(function (at, i) { protect(at, lengths[i] || 0); });
      });
      pending.push(exifReadU32(result, le, off + size - 4));
    }
    keep.sort(function (a, b) { return a[0] - b[0]; });
    freed.forEach(function (r) {
      var at = Math.max(0, r[0]), end = Math.min(r[1], base.length);
      keep.forEach(function (live) {
        if (live[1] <= at || live[0] >= end) return;
        if (at < live[0]) clear(at, live[0]);
        at = Math.max(at, live[1]);
      });
      if (at < end) clear(at, end);
    });
  }
  if (over) {
    // the same changes once more, this time into the places they set free
    dead.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    dead.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push(r);
    });
    return exifApply(parsed, ops, maxBytes, merged);
  }

  return result;
}

/* ---------------------------------------------------------------------------
   XMP reader & XML-tree editor (preserves untouched namespaces and structs)
   --------------------------------------------------------------------------- */

var XMP_CANON = {};
XMP_CANON[NS.dc + 'title'] = { c: 'title', kind: 'alt' };
XMP_CANON[NS.dc + 'creator'] = { c: 'author', kind: 'seq' };
XMP_CANON[NS.dc + 'description'] = { c: 'description', kind: 'alt' };
XMP_CANON[NS.dc + 'subject'] = { c: 'keywords', kind: 'bag' };
XMP_CANON[NS.dc + 'rights'] = { c: 'copyright', kind: 'alt' };
XMP_CANON[NS.dc + 'language'] = { c: 'language', kind: 'bag' };
XMP_CANON[NS.xmp + 'CreatorTool'] = { c: 'software', kind: 'simple' };
XMP_CANON[NS.xmp + 'CreateDate'] = { c: 'created', kind: 'simple' };
XMP_CANON[NS.xmp + 'ModifyDate'] = { c: 'modified', kind: 'simple' };
XMP_CANON[NS.xmp + 'Rating'] = { c: 'rating', kind: 'simple' };
XMP_CANON[NS.pdf + 'Producer'] = { c: 'producer', kind: 'simple' };
XMP_CANON[NS.pdf + 'Keywords'] = { c: 'keywords', kind: 'simple' };
XMP_CANON[NS.photoshop + 'City'] = { c: 'city', kind: 'simple' };
XMP_CANON[NS.photoshop + 'State'] = { c: 'state', kind: 'simple' };
XMP_CANON[NS.photoshop + 'Country'] = { c: 'country', kind: 'simple' };
XMP_CANON[NS.photoshop + 'Headline'] = { c: 'headline', kind: 'simple' };
XMP_CANON[NS.photoshop + 'Credit'] = { c: 'credit', kind: 'simple' };
XMP_CANON[NS.photoshop + 'CaptionWriter'] = { c: 'caption_writer', kind: 'simple' };
XMP_CANON[NS.photoshop + 'Category'] = { c: 'category', kind: 'simple' };
XMP_CANON[NS.photoshop + 'DateCreated'] = { c: 'taken', kind: 'simple' };
XMP_CANON[NS.iptcCore + 'Location'] = { c: 'location', kind: 'simple' };
XMP_CANON[NS.iptcCore + 'CountryCode'] = { c: 'country_code', kind: 'simple' };
XMP_CANON[NS.xmpMM + 'DocumentID'] = { c: 'doc_id', kind: 'simple' };
XMP_CANON[NS.xmpMM + 'OriginalDocumentID'] = { c: 'orig_doc_id', kind: 'simple' };
XMP_CANON[NS.xmpMM + 'InstanceID'] = { c: 'instance_id', kind: 'simple' };
XMP_CANON[NS.xmpMM + 'History'] = { c: 'xmp_history', kind: 'struct-list' };
XMP_CANON[NS.xmpRights + 'Owner'] = { c: 'rights_owner', kind: 'bag' };
XMP_CANON[NS.tiff + 'Make'] = { c: 'make', kind: 'simple' };
XMP_CANON[NS.tiff + 'Model'] = { c: 'model', kind: 'simple' };
XMP_CANON[NS.tiff + 'Orientation'] = { c: 'orientation', kind: 'simple' };
XMP_CANON[NS.exif + 'DateTimeOriginal'] = { c: 'taken', kind: 'simple' };
XMP_CANON[NS.exif + 'DateTimeDigitized'] = { c: 'digitized', kind: 'simple' };
XMP_CANON[NS.exif + 'ExposureTime'] = { c: 'exposure_time', kind: 'simple' };
XMP_CANON[NS.exif + 'FNumber'] = { c: 'fnumber', kind: 'simple' };
XMP_CANON[NS.exif + 'FocalLength'] = { c: 'focal_length', kind: 'simple' };
XMP_CANON[NS.aux + 'SerialNumber'] = { c: 'camera_serial', kind: 'simple' };
XMP_CANON[NS.aux + 'OwnerName'] = { c: 'camera_owner', kind: 'simple' };
XMP_CANON[NS.aux + 'Lens'] = { c: 'lens_model', kind: 'simple' };
XMP_CANON[NS.aux + 'LensSerialNumber'] = { c: 'lens_serial', kind: 'simple' };

function xmpFormatStruct(node) {
  var parts = [];
  node.attrs.forEach(function (a) {
    if (a.name === 'rdf:parseType' || a.name === 'xml:lang' || a.name === 'xmlns' || a.name.slice(0, 6) === 'xmlns:') return;
    var c = a.name.indexOf(':');
    parts.push((c >= 0 ? a.name.slice(c + 1) : a.name) + '=' + a.val);
  });
  xmlEls(node).forEach(function (k) {
    var c = k.name.indexOf(':'), ln = c >= 0 ? k.name.slice(c + 1) : k.name;
    var sub = xmlEls(k).length ? xmpFormatStruct(k) : xmlText(k).trim();
    if (sub) parts.push(ln + '=' + sub);
  });
  return parts.join(', ');
}

/** Parses an XMP XML packet into { doc, meta, rdf, descs, entries }. */
function xmpRead(text, isPdf) {
  if (!text) return null;
  var doc;
  try { doc = xmlParse(text, MOST.xmp); } catch (e) { return null; }
  var meta = xmlFindDeepLocal(doc, 'xmpmeta');
  var rdf = xmlFindDeepLocal(meta || doc, 'RDF');
  if (!rdf) return null;
  var baseNs = xmlNsExtend(xmlNsExtend({}, meta || { attrs: [] }), rdf);
  var descs = xmlEls(rdf).filter(function (e) { return xmlQName(e.name, baseNs).local === 'Description'; });
  var entries = [];

  if (meta) {
    var tk = xmlAttr(meta, 'x:xmptk');
    if (tk !== null && tk !== '') {
      entries.push({
        canon: 'xmptk', store: 'xmp', xmpForm: 'attr', node: meta, attrName: 'x:xmptk',
        source: 'XMP · x:xmptk', val: tk, vtype: 'text'
      });
    }
  }

  var gpsLat = null, gpsLon = null;
  var pushProp = function (q, labelPath, info) {
    var full = q.uri + q.local;
    if (full === NS.exif + 'GPSLatitude') { gpsLat = info; return; }
    if (full === NS.exif + 'GPSLongitude') { gpsLon = info; return; }
    var mapped = !labelPath ? XMP_CANON[full] : null;
    var isHm = q.uri === NS.hm;
    var isPdfx = isPdf && q.uri === NS.pdfx;
    var canon = mapped ? mapped.c : null;
    var label = labelPath ? (labelPath + ' / ' + q.local) : (q.prefix ? q.prefix + ':' + q.local : q.local);
    var src = 'XMP · ' + (labelPath ? (labelPath + '/' + q.local) : (q.prefix ? q.prefix + ':' + q.local : q.local));
    entries.push(Object.assign({
      canon: canon,
      isOwn: isHm || isPdfx,
      ownName: (isHm || isPdfx) ? q.local : '',
      group: canon ? CANON[canon].g : ((isHm || isPdfx) ? 'own' : 'technical'),
      en: canon ? CANON[canon].en : ((isHm || isPdfx) ? q.local : label),
      pl: canon ? CANON[canon].pl : ((isHm || isPdfx) ? q.local : label),
      store: 'xmp', xmpNs: q.uri, xmpPrefix: q.prefix, xmpLocal: q.local,
      source: src, vtype: canon ? CANON[canon].vt : (info.vtype || 'text')
    }, info));
  };

  var walkStruct = function (elNode, ns, path, parentEl) {
    var myNs = xmlNsExtend(ns, elNode);
    // Non-xmlns attributes on struct
    elNode.attrs.forEach(function (a) {
      if (a.name === 'xmlns' || a.name.slice(0, 6) === 'xmlns:' || a.name === 'rdf:about' || a.name === 'rdf:parseType' || a.name === 'xml:lang') return;
      var q = xmlQName(a.name, myNs);
      pushProp(q, path, { xmpForm: 'attr', node: elNode, parent: parentEl, attrName: a.name, val: a.val });
    });
    // Child elements
    xmlEls(elNode).forEach(function (ch) {
      var chNs = xmlNsExtend(myNs, ch);
      var q = xmlQName(ch.name, chNs);
      var kids = xmlEls(ch);
      var realAttrs = ch.attrs.filter(function (a) {
        return a.name !== 'xmlns' && a.name.slice(0, 6) !== 'xmlns:' && a.name !== 'rdf:parseType' && a.name !== 'xml:lang';
      });
      if (!kids.length && !realAttrs.length) {
        pushProp(q, path, { xmpForm: 'elem', node: ch, parent: elNode, val: xmlText(ch) });
        return;
      }
      // RDF container: Alt / Seq / Bag
      if (kids.length === 1 && !realAttrs.length) {
        var kq = xmlQName(kids[0].name, xmlNsExtend(chNs, kids[0]));
        if (kq.uri === NS.rdf && (kq.local === 'Alt' || kq.local === 'Seq' || kq.local === 'Bag')) {
          var lis = xmlEls(kids[0]).filter(function (li) { return xmlQName(li.name, chNs).local === 'li'; });
          var simple = lis.every(function (li) {
            return !xmlEls(li).length && li.attrs.every(function (a) { return a.name === 'xml:lang' || a.name === 'xmlns' || a.name.slice(0, 6) === 'xmlns:'; });
          });
          if (simple) {
            var kind = kq.local.toLowerCase();
            var vals = lis.map(function (li) { return xmlText(li); });
            var val = kind === 'alt' ? (vals[0] || '') : (q.uri === NS.dc && q.local === 'creator' && vals.length <= 1 ? (vals[0] || '') : vals.join(q.uri === NS.dc && q.local === 'creator' ? '; ' : ', '));
            pushProp(q, path, { xmpForm: kind, node: ch, container: kids[0], parent: elNode, val: val, origCount: vals.length });
          } else {
            var lines = lis.map(xmpFormatStruct).filter(Boolean).join('\n');
            pushProp(q, path, { xmpForm: 'struct-list', node: ch, parent: elNode, val: lines || ('(' + lis.length + ')'), vtype: 'readonly' });
          }
          return;
        }
      }
      // Nested struct or rdf:Description inside property
      var nextPath = path ? (path + ' / ' + ch.name) : ch.name;
      if (kids.length === 1 && xmlQName(kids[0].name, chNs).local === 'Description' && !realAttrs.length) {
        walkStruct(kids[0], chNs, nextPath, ch);
      } else {
        walkStruct(ch, chNs, nextPath, elNode);
      }
    });
  };

  descs.forEach(function (d) { walkStruct(d, baseNs, '', rdf); });

  if (gpsLat && gpsLon) {
    var la = xmpGpsToDec(gpsLat.val), lo = xmpGpsToDec(gpsLon.val);
    if (Number.isFinite(la) && Number.isFinite(lo)) {
      entries.push({
        canon: 'gps', store: 'xmp', xmpForm: 'gps', latInfo: gpsLat, lonInfo: gpsLon,
        source: 'XMP · exif:GPSLatitude / GPSLongitude',
        val: la.toFixed(6) + ', ' + lo.toFixed(6), vtype: 'gps'
      });
    }
  } else {
    if (gpsLat) entries.push(Object.assign({ canon: null, group: 'place', en: 'GPS latitude (XMP)', pl: 'Szerokość GPS (XMP)', store: 'xmp', source: 'XMP · exif:GPSLatitude', vtype: 'text' }, gpsLat));
    if (gpsLon) entries.push(Object.assign({ canon: null, group: 'place', en: 'GPS longitude (XMP)', pl: 'Długość GPS (XMP)', store: 'xmp', source: 'XMP · exif:GPSLongitude', vtype: 'text' }, gpsLon));
  }

  return { doc: doc, meta: meta, rdf: rdf, descs: descs, entries: entries };
}

function xmpMakeFresh() {
  var desc = { type: 'el', name: 'rdf:Description', attrs: [{ name: 'rdf:about', val: '' }], kids: [] };
  var rdf = { type: 'el', name: 'rdf:RDF', attrs: [{ name: 'xmlns:rdf', val: NS.rdf }], kids: [desc] };
  var meta = { type: 'el', name: 'x:xmpmeta', attrs: [{ name: 'xmlns:x', val: 'adobe:ns:meta/' }], kids: [rdf] };
  return { doc: { type: 'doc', kids: [meta] }, meta: meta, rdf: rdf, descs: [desc], entries: [] };
}

function xmpRemoveNode(parent, child) {
  if (!parent) return;
  parent.kids = parent.kids.filter(function (k) { return k !== child; });
}

function xmpWriteContainer(container, kind, val, isCreator, origCount) {
  if (kind === 'alt') {
    var first = xmlEls(container)[0];
    if (first) xmlSetText(first, val);
    else container.kids.push({ type: 'el', name: 'rdf:li', attrs: [{ name: 'xml:lang', val: 'x-default' }], kids: [{ type: 'text', val: String(val) }] });
    return;
  }
  var items;
  if (isCreator) {
    items = origCount > 1 ? String(val).split(/\s*;\s*/).filter(Boolean) : [String(val)];
  } else {
    items = String(val).split(/\s*,\s*/).filter(Boolean);
    if (!items.length) items = [''];
  }
  container.kids = items.map(function (t) {
    return { type: 'el', name: 'rdf:li', attrs: [], kids: [{ type: 'text', val: t }] };
  });
}

function xmpApply(parsed, ops, maxBytes) {
  if (!ops.length) return null;
  var map = new Map(), tree;
  if (parsed) {
    var clonedDoc = xmlCloneMap(parsed.doc, map);
    tree = {
      doc: clonedDoc,
      meta: parsed.meta ? map.get(parsed.meta) : null,
      rdf: parsed.rdf ? map.get(parsed.rdf) : null,
      descs: parsed.descs.map(function (d) { return map.get(d); })
    };
  } else {
    tree = xmpMakeFresh();
  }
  var desc = tree.descs[0];
  if (!desc) {
    desc = { type: 'el', name: 'rdf:Description', attrs: [{ name: 'rdf:about', val: '' }], kids: [] };
    tree.rdf.kids.push(desc);
    tree.descs.push(desc);
  }
  var mapNode = function (n) { return n ? (map.get(n) || n) : null; };
  var pruneEmpty = function (elNode) {
    if (!elNode || tree.descs.indexOf(elNode) >= 0) return;
    if (xmlEls(elNode).length) return;
    var hasAttr = elNode.attrs.some(function (a) { return a.name !== 'xmlns' && a.name.slice(0, 6) !== 'xmlns:' && a.name !== 'rdf:parseType' && a.name !== 'rdf:about'; });
    if (hasAttr || xmlText(elNode).trim()) return;
    // remove empty wrapper from its parent in tree
    var rm = function (cur) {
      if (!cur.kids) return false;
      var before = cur.kids.length;
      cur.kids = cur.kids.filter(function (k) { return k !== elNode; });
      if (cur.kids.length < before) { pruneEmpty(cur); return true; }
      for (var i = 0; i < cur.kids.length; i++) if (rm(cur.kids[i])) return true;
      return false;
    };
    tree.descs.forEach(rm);
  };
  ops.forEach(function (op) {
    var val = op.val;
    if (op.isDate && op.action === 'set') { var pd = parseDateVal(val); if (pd) val = dateToIso(pd, false); }
    if (op.xmpForm === 'gps') {
      var updGps = function (info, v) {
        var n = mapNode(info.node), p = mapNode(info.parent);
        if (op.action === 'del') {
          if (info.xmpForm === 'attr') xmlDelAttr(n, info.attrName);
          else xmpRemoveNode(p, n);
        } else {
          if (info.xmpForm === 'attr') xmlSetAttr(n, info.attrName, v);
          else xmlSetText(n, v);
        }
      };
      if (op.action === 'del') { updGps(op.latInfo, ''); updGps(op.lonInfo, ''); }
      else { var gp = parseGps(val); updGps(op.latInfo, decToXmpGps(gp.lat, 'N', 'S')); updGps(op.lonInfo, decToXmpGps(gp.lon, 'E', 'W')); }
      return;
    }
    var n = mapNode(op.node), p = mapNode(op.parent), c = mapNode(op.container);
    if (op.action === 'del') {
      if (op.xmpForm === 'attr') { xmlDelAttr(n, op.attrName); pruneEmpty(n); }
      else { xmpRemoveNode(p, n); pruneEmpty(p); }
      return;
    }
    // Set existing binding
    if (n) {
      if (op.xmpForm === 'attr') xmlSetAttr(n, op.attrName, val);
      else if (op.xmpForm === 'elem') xmlSetText(n, val);
      else if (op.xmpForm === 'alt' || op.xmpForm === 'seq' || op.xmpForm === 'bag') {
        xmpWriteContainer(c, op.xmpForm, val, op.xmpNs === NS.dc && op.xmpLocal === 'creator', op.origCount || 1);
      }
      return;
    }
    // Add new XMP property on first rdf:Description
    xmlEnsureNs(desc, op.xmpPrefix, op.xmpNs);
    var qn = op.xmpPrefix + ':' + op.xmpLocal;
    var kind = op.xmpKind || 'simple';
    if (kind === 'alt' || kind === 'seq' || kind === 'bag') {
      var cname = kind === 'alt' ? 'rdf:Alt' : kind === 'seq' ? 'rdf:Seq' : 'rdf:Bag';
      var cont = { type: 'el', name: cname, attrs: [], kids: [] };
      xmpWriteContainer(cont, kind, val, op.xmpNs === NS.dc && op.xmpLocal === 'creator', 1);
      desc.kids.push({ type: 'el', name: qn, attrs: [], kids: [cont] });
    } else {
      desc.kids.push({ type: 'el', name: qn, attrs: [], kids: [{ type: 'text', val: String(val) }] });
    }
  });

  // Check if any property remains in any rdf:Description (or x:xmptk)
  var hasAny = !!(tree.meta && xmlAttr(tree.meta, 'x:xmptk'));
  tree.descs.forEach(function (d) {
    if (xmlEls(d).length) hasAny = true;
    d.attrs.forEach(function (a) {
      if (a.name !== 'rdf:about' && a.name !== 'xmlns' && a.name.slice(0, 6) !== 'xmlns:') hasAny = true;
    });
  });
  if (!hasAny) return null;

  var xml = '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' + xmlSerialize(tree.meta || tree.doc) + '\n<?xpacket end="w"?>';
  var bytes = encUtf8(xml);
  if (maxBytes && bytes.length > maxBytes) throw fail('xmplimit');
  return bytes;
}

/* ---------------------------------------------------------------------------
   IPTC (Photoshop 3.0 / 8BIM 0x0404) reader & editor
   --------------------------------------------------------------------------- */

var IPTC_MAP = {
  5: 'title', 15: 'category', 25: 'keywords', 55: 'created',
  80: 'author', 90: 'city', 92: 'location', 95: 'state',
  100: 'country_code', 101: 'country', 105: 'headline', 110: 'credit',
  116: 'copyright', 120: 'description', 122: 'caption_writer',
  40: { en: 'Special instructions (IPTC)', pl: 'Instrukcje specjalne (IPTC)' },
  85: { en: 'Author title (IPTC)', pl: 'Stanowisko autora (IPTC)' },
  103: { en: 'Transmission reference (IPTC)', pl: 'Numer transmisji (IPTC)' },
  115: { en: 'Source (IPTC)', pl: 'Źródło materiału (IPTC)' }
};

function iptcRead(body) {
  var at = 0, blocks = [], datasets = [], isUtf8 = false;
  while (at + 12 <= body.length && latin(body, at, at + 4) === '8BIM') {
    var id = (body[at + 4] << 8) | body[at + 5];
    var nl = body[at + 6], p = at + 7 + nl + ((nl + 1) & 1);
    if (p + 4 > body.length) break;
    var len = u32be(body, p), dataStart = p + 4, next = dataStart + len + (len & 1);
    if (dataStart + len > body.length) break;
    var blk = { id: id, raw: body.subarray(at, Math.min(next, body.length)), data: body.subarray(dataStart, dataStart + len) };
    blocks.push(blk);
    if (id === 0x0404) {
      var d = blk.data, q = 0;
      while (q + 5 <= d.length && d[q] === 0x1C) {
        var rec = d[q + 1], set = d[q + 2], l = (d[q + 3] << 8) | d[q + 4];
        if ((l & 0x8000) || q + 5 + l > d.length) break;
        var slice = d.subarray(q + 5, q + 5 + l);
        if (rec === 1 && set === 90 && latin(slice, 0, slice.length) === '\x1B%G') isUtf8 = true;
        datasets.push({ idx: datasets.length, rec: rec, set: set, data: slice });
        q += 5 + l;
      }
    }
    at = next;
  }
  var decodeIptc = function (bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) { return latin(bytes, 0, bytes.length); }
  };
  var entries = [], kw = [];
  datasets.forEach(function (ds) {
    if (ds.rec === 1 && ds.set === 90) return; // charset marker
    if (ds.rec === 2 && ds.set === 0) return; // record version
    if (ds.rec === 2 && ds.set === 25) { kw.push(decodeIptc(ds.data)); return; }
    var mapped = ds.rec === 2 ? IPTC_MAP[ds.set] : null;
    var canon = typeof mapped === 'string' ? mapped : null;
    var info = typeof mapped === 'object' ? mapped : null;
    var val = decodeIptc(ds.data);
    var isBin = hasCtrl(val);
    if (canon === 'created' && /^\d{8}$/.test(val)) val = val.slice(0, 4) + '-' + val.slice(4, 6) + '-' + val.slice(6, 8);
    entries.push({
      canon: canon,
      group: canon ? CANON[canon].g : 'technical',
      en: canon ? CANON[canon].en : (info ? info.en : 'IPTC ' + ds.rec + ':' + ds.set),
      pl: canon ? CANON[canon].pl : (info ? info.pl : 'IPTC ' + ds.rec + ':' + ds.set),
      store: 'iptc', iptcRec: ds.rec, iptcSet: ds.set, iptcIdx: ds.idx,
      source: 'IPTC · ' + ds.rec + ':' + ds.set,
      val: isBin ? '' : val, vtype: isBin ? 'binary' : (canon ? CANON[canon].vt : 'text'), binaryLen: isBin ? ds.data.length : 0
    });
  });
  if (kw.length) {
    entries.push({
      canon: 'keywords', store: 'iptc', iptcRec: 2, iptcSet: 25, iptcMulti: true,
      source: 'IPTC · 2:25', val: kw.join(', '), vtype: 'text'
    });
  }
  return { blocks: blocks, datasets: datasets, isUtf8: isUtf8, entries: entries };
}

function iptcApply(parsed, ops) {
  if (!ops.length) return null;
  var dsList = parsed.datasets.map(function (d) { return { idx: d.idx, rec: d.rec, set: d.set, data: d.data, gone: false }; });
  var needUtf8 = parsed.isUtf8;
  var makeRec = function (rec, set, bytes) {
    var out = new Uint8Array(5 + bytes.length);
    out[0] = 0x1C; out[1] = rec; out[2] = set; out[3] = (bytes.length >> 8) & 255; out[4] = bytes.length & 255;
    out.set(bytes, 5);
    return out;
  };
  ops.forEach(function (op) {
    if (op.iptcMulti) {
      dsList.forEach(function (d) { if (d.rec === 2 && d.set === 25) d.gone = true; });
      if (op.action === 'set') {
        String(op.val).split(/\s*,\s*/).filter(Boolean).forEach(function (w) {
          if (/[^\x00-\x7F]/.test(w)) needUtf8 = true;
          dsList.push({ idx: -1, rec: 2, set: 25, data: encUtf8(w), gone: false });
        });
      }
      return;
    }
    var target = dsList.find(function (d) { return d.idx === op.iptcIdx; });
    if (op.action === 'del') { if (target) target.gone = true; return; }
    var text = String(op.val);
    if (op.iptcRec === 2 && op.iptcSet === 55) { var pd = parseDateVal(text); if (pd) text = pad4(pd.y) + pad2(pd.mo) + pad2(pd.d); }
    if (/[^\x00-\x7F]/.test(text)) needUtf8 = true;
    var bytes = encUtf8(text);
    if (target) target.data = bytes;
    else dsList.push({ idx: -1, rec: op.iptcRec, set: op.iptcSet, data: bytes, gone: false });
  });
  var kept = dsList.filter(function (d) { return !d.gone; });
  var hasUser = kept.some(function (d) { return !(d.rec === 1 && d.set === 90) && !(d.rec === 2 && d.set === 0); });
  var outBlocks = [];
  parsed.blocks.forEach(function (blk) {
    if (blk.id !== 0x0404) { outBlocks.push(blk.raw); return; }
    if (!hasUser) return;
    var recs = [];
    if (needUtf8 && !kept.some(function (d) { return d.rec === 1 && d.set === 90; })) {
      recs.push(makeRec(1, 90, new Uint8Array([0x1B, 0x25, 0x47])));
    }
    kept.forEach(function (d) { recs.push(makeRec(d.rec, d.set, d.data)); });
    var total = recs.reduce(function (s, r) { return s + r.length; }, 0);
    var head = new Uint8Array([0x38, 0x42, 0x49, 0x4D, 0x04, 0x04, 0, 0, (total >>> 24) & 255, (total >>> 16) & 255, (total >>> 8) & 255, total & 255]);
    var pad = (total & 1) ? [new Uint8Array(1)] : [];
    outBlocks.push(joinBytes([head].concat(recs, pad), head.length + total + (total & 1)));
  });
  if (!outBlocks.length) return null;
  var len = outBlocks.reduce(function (s, b) { return s + b.length; }, 0);
  if (len + 14 > 65533) throw fail('iptclimit');
  return joinBytes(outBlocks, len);
}

/* ---------------------------------------------------------------------------
   Format readers & writers: JPEG, PNG, WebP, PDF, OOXML, ODF
   --------------------------------------------------------------------------- */

function jpegSeg(mark, body) {
  if (body.length + 2 > 65535) throw fail(mark === 0xE1 ? 'exiflimit' : 'broken');
  var out = new Uint8Array(4 + body.length);
  out[0] = 0xFF; out[1] = mark; out[2] = ((body.length + 2) >> 8) & 255; out[3] = (body.length + 2) & 255;
  out.set(body, 4);
  return out;
}

function jpegRead(b) {
  var j = jpegParts(b);
  if (!j) throw fail('broken');
  var ctx = { fmt: 'jpeg', bytes: b, j: j, exif: null, exifIdx: -1, xmp: null, xmpIdx: -1, iptc: null, iptcIdx: -1, coms: [] };
  var entries = [], comN = 0;
  j.parts.forEach(function (p, idx) {
    if (p.mark === 0xE1 && jpegTag(b, p, 'Exif\u0000\u0000') && !ctx.exif) {
      var parsed = exifRead(b.subarray(p.from + 10, p.to));
      if (parsed) { ctx.exif = parsed; ctx.exifIdx = idx; entries = entries.concat(exifEntries(parsed)); }
      else entries.push({ canon: null, group: 'technical', en: 'EXIF block (unreadable)', pl: 'Blok EXIF (nieczytelny)', store: 'jpeg_ext', partIdx: idx, source: 'JPEG · APP1 · EXIF', val: '', vtype: 'binary', binaryLen: p.to - p.from - 10 });
    } else if (p.mark === 0xE1 && jpegTag(b, p, NS.xmp + '\u0000') && !ctx.xmp) {
      var xp = xmpRead(utf8(b.subarray(p.from + 33, p.to)), false);
      if (xp) { ctx.xmp = xp; ctx.xmpIdx = idx; entries = entries.concat(xp.entries); }
      else entries.push({ canon: null, group: 'technical', en: 'XMP block (unreadable)', pl: 'Blok XMP (nieczytelny)', store: 'jpeg_ext', partIdx: idx, source: 'JPEG · APP1 · XMP', val: '', vtype: 'binary', binaryLen: p.to - p.from - 33 });
    } else if (p.mark === 0xE1 && jpegTag(b, p, NS.xmpExt)) {
      entries.push({
        canon: null, group: 'technical', en: 'Extended XMP block', pl: 'Rozszerzony blok XMP',
        store: 'jpeg_ext', partIdx: idx, source: 'JPEG · APP1 · ExtendedXMP',
        val: '', vtype: 'binary', binaryLen: p.to - p.from
      });
    } else if (p.mark === 0xED && jpegTag(b, p, 'Photoshop 3.0\u0000') && !ctx.iptc) {
      var ip = iptcRead(b.subarray(p.from + 18, p.to));
      if (ip && ip.entries.length) { ctx.iptc = ip; ctx.iptcIdx = idx; entries = entries.concat(ip.entries); }
    } else if (p.mark === 0xFE) {
      comN++;
      var txt = utf8(b.subarray(p.from + 4, p.to));
      ctx.coms.push({ partIdx: idx, n: comN });
      entries.push({
        canon: null, group: 'basic',
        en: comN === 1 ? 'JPEG comment' : 'JPEG comment #' + comN,
        pl: comN === 1 ? 'Komentarz JPEG' : 'Komentarz JPEG #' + comN,
        store: 'jpeg_com', partIdx: idx, source: comN === 1 ? 'JPEG · COM' : 'JPEG · COM #' + comN,
        val: txt, vtype: 'multiline'
      });
    }
  });
  return { ctx: ctx, entries: entries };
}

function jpegWrite(ctx, ops) {
  var b = ctx.bytes, j = ctx.j;
  var replace = {}, newSegs = [];
  if (ops.exif.length) {
    var nt = exifApply(ctx.exif, ops.exif, 65533 - 6);
    if (nt) {
      var body = new Uint8Array(6 + nt.length);
      body.set(encLatin('Exif\u0000\u0000'), 0); body.set(nt, 6);
      var seg = jpegSeg(0xE1, body);
      if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = seg; else newSegs.push(seg);
    } else if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = null;
  }
  if (ops.xmp.length) {
    var nx = xmpApply(ctx.xmp, ops.xmp, 65533 - 29);
    if (nx) {
      var xhead = encLatin(NS.xmp + '\u0000'), xbody = new Uint8Array(xhead.length + nx.length);
      xbody.set(xhead, 0); xbody.set(nx, xhead.length);
      var xseg = jpegSeg(0xE1, xbody);
      if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = xseg; else newSegs.push(xseg);
    } else if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = null;
  }
  if (ops.iptc.length && ctx.iptc) {
    var ni = iptcApply(ctx.iptc, ops.iptc);
    if (ni) {
      var ihead = encLatin('Photoshop 3.0\u0000'), ibody = new Uint8Array(ihead.length + ni.length);
      ibody.set(ihead, 0); ibody.set(ni, ihead.length);
      replace[ctx.iptcIdx] = jpegSeg(0xED, ibody);
    } else replace[ctx.iptcIdx] = null;
  }
  ops.jpeg_com.forEach(function (op) {
    if (op.action === 'del') { if (op.partIdx >= 0) replace[op.partIdx] = null; }
    else {
      var cb = encUtf8(op.val);
      if (cb.length > 65533) throw fail('broken');
      var cseg = jpegSeg(0xFE, cb);
      if (op.partIdx >= 0) replace[op.partIdx] = cseg; else newSegs.push(cseg);
    }
  });
  (ops.jpeg_ext || []).forEach(function (op) {
    if (op.action === 'del' && op.partIdx >= 0) replace[op.partIdx] = null;
  });
  var out = [b.subarray(0, 2)], total = 2, placed = !newSegs.length;
  var place = function () { placed = true; newSegs.forEach(function (s) { out.push(s); total += s.length; }); };
  j.parts.forEach(function (p, idx) {
    if (!placed && p.mark !== 0xE0) place();
    if (Object.prototype.hasOwnProperty.call(replace, idx)) {
      if (replace[idx]) { out.push(replace[idx]); total += replace[idx].length; }
    } else {
      var s = b.subarray(p.from, p.to); out.push(s); total += s.length;
    }
  });
  if (!placed) place();
  // Preserve scan and all remaining bytes after scan untouched
  var rest = b.subarray(j.scan); out.push(rest); total += rest.length;
  return joinBytes(out, total);
}

/* ---- PNG ---- */
var PNG_STD = {
  Title: 'title', Author: 'author', Description: 'description', Copyright: 'copyright',
  'Creation Time': 'created', Software: 'software', Comment: 'comment',
  Disclaimer: 'disclaimer', Warning: 'warning', Source: 'credit'
};

function pngChunks(b) {
  var at = 8, list = [];
  while (at + 12 <= b.length) {
    var len = u32be(b, at), type = latin(b, at + 4, at + 8);
    if (at + 12 + len > b.length || !/^[A-Za-z]{4}$/.test(type)) throw fail('broken');
    list.push({ type: type, from: at, data: at + 8, len: len, to: at + 12 + len });
    at += 12 + len;
    if (type === 'IEND') return { list: list, end: at };
  }
  throw fail('broken');
}
function pngMakeChunk(type, data) {
  var out = new Uint8Array(12 + data.length);
  out[0] = (data.length >>> 24) & 255; out[1] = (data.length >>> 16) & 255; out[2] = (data.length >>> 8) & 255; out[3] = data.length & 255;
  out.set(encLatin(type), 4);
  out.set(data, 8);
  var c = crc32(out.subarray(4, 8 + data.length));
  out[8 + data.length] = (c >>> 24) & 255; out[9 + data.length] = (c >>> 16) & 255; out[10 + data.length] = (c >>> 8) & 255; out[11 + data.length] = c & 255;
  return out;
}
function pngMakeITXt(key, text) {
  var kb = encLatin(key), tb = encUtf8(text);
  var d = new Uint8Array(kb.length + 5 + tb.length);
  d.set(kb, 0); // key + 0 + compFlag(0) + compMethod(0) + lang(0) + transKey(0)
  d.set(tb, kb.length + 5);
  return pngMakeChunk('iTXt', d);
}

async function pngRead(b) {
  var c = pngChunks(b);
  var ctx = { fmt: 'png', bytes: b, chunks: c, exif: null, exifIdx: -1, xmp: null, xmpIdx: -1, timeIdx: -1 };
  var entries = [];
  for (var i = 0; i < c.list.length; i++) {
    var k = c.list[i], d = b.subarray(k.data, k.data + k.len);
    if (k.type === 'tEXt' || k.type === 'zTXt' || k.type === 'iTXt') {
      var z = d.indexOf(0);
      if (z <= 0) {
        entries.push({
          canon: null, group: 'technical', en: 'PNG ' + k.type + ' chunk', pl: 'Blok PNG ' + k.type,
          store: 'png_text', chunkIdx: i, pngKey: '', pngChunkType: k.type,
          source: 'PNG · ' + k.type, val: '', vtype: 'binary', binaryLen: k.len
        });
        continue;
      }
      var key = latin(d, 0, Math.min(z, 80)), text = '', ok = true;
      try {
        if (k.type === 'tEXt') text = latin(d, z + 1, d.length);
        else if (k.type === 'zTXt') text = latin(await pump('deflate', false, d.subarray(z + 2), MOST.pngText), 0, MOST.pngText);
        else {
          var comp = d[z + 1] === 1, p = z + 3;
          var p1 = d.indexOf(0, p); if (p1 < 0) throw fail('broken');
          var p2 = d.indexOf(0, p1 + 1); if (p2 < 0) throw fail('broken');
          var body = d.subarray(p2 + 1);
          text = utf8(comp ? await pump('deflate', false, body, MOST.pngText) : body);
        }
      } catch (e) { ok = false; }
      if (key === 'XML:com.adobe.xmp' && ok && !ctx.xmp) {
        var xp = xmpRead(text, false);
        if (xp) { ctx.xmp = xp; ctx.xmpIdx = i; entries = entries.concat(xp.entries); continue; }
      }
      var canon = PNG_STD[key] || null;
      entries.push({
        canon: canon, isOwn: !canon, ownName: !canon ? key : '',
        group: canon ? CANON[canon].g : 'own',
        en: canon ? CANON[canon].en : key,
        pl: canon ? CANON[canon].pl : key,
        store: 'png_text', chunkIdx: i, pngKey: key, pngChunkType: k.type,
        source: 'PNG · ' + k.type + ' · ' + key,
        val: ok ? text : '', vtype: ok ? (canon ? CANON[canon].vt : 'text') : 'binary', binaryLen: ok ? 0 : k.len
      });
    } else if (k.type === 'eXIf' && !ctx.exif) {
      var ep = exifRead(d);
      if (ep) { ctx.exif = ep; ctx.exifIdx = i; entries = entries.concat(exifEntries(ep)); }
    } else if (k.type === 'tIME' && k.len === 7) {
      ctx.timeIdx = i;
      var yr = (d[0] << 8) | d[1];
      var tstr = pad4(yr) + '-' + pad2(d[2]) + '-' + pad2(d[3]) + ' ' + pad2(d[4]) + ':' + pad2(d[5]) + ':' + pad2(d[6]) + 'Z';
      entries.push({
        canon: 'modified', store: 'png_time', chunkIdx: i,
        source: 'PNG · tIME', val: tstr, vtype: 'date'
      });
    }
  }
  return { ctx: ctx, entries: entries };
}

function pngWrite(ctx, ops) {
  var b = ctx.bytes, list = ctx.chunks.list, replace = {}, beforeIdat = [], beforeIend = [];
  if (ops.exif.length) {
    var nt = exifApply(ctx.exif, ops.exif, 0);
    if (nt) {
      var ch = pngMakeChunk('eXIf', nt);
      if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = ch; else beforeIdat.push(ch);
    } else if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = null;
  }
  if (ops.xmp.length) {
    var nx = xmpApply(ctx.xmp, ops.xmp, 0);
    if (nx) {
      var xch = pngMakeITXt('XML:com.adobe.xmp', utf8(nx));
      if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = xch; else beforeIend.push(xch);
    } else if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = null;
  }
  ops.png_time.forEach(function (op) {
    if (op.action === 'del') { if (op.chunkIdx >= 0) replace[op.chunkIdx] = null; }
    else {
      var pd = parseDateVal(op.val);
      var td = new Uint8Array([(pd.y >> 8) & 255, pd.y & 255, pd.mo, pd.d, pd.h, pd.mi, pd.s]);
      var tch = pngMakeChunk('tIME', td);
      if (op.chunkIdx >= 0) replace[op.chunkIdx] = tch; else beforeIdat.push(tch);
    }
  });
  ops.png_text.forEach(function (op) {
    if (op.action === 'del') { if (op.chunkIdx >= 0) replace[op.chunkIdx] = null; }
    else {
      var val = String(op.val);
      if (op.isDate) { var pd = parseDateVal(val); if (pd) val = dateToIso(pd, true); }
      var useText = op.chunkIdx >= 0 && op.pngChunkType === 'tEXt' && !/[^\x00-\xFF]/.test(val);
      var ch2;
      if (useText) {
        var kb = encLatin(op.pngKey), vb = encLatin(val), d = new Uint8Array(kb.length + 1 + vb.length);
        d.set(kb, 0); d.set(vb, kb.length + 1);
        ch2 = pngMakeChunk('tEXt', d);
      } else {
        ch2 = pngMakeITXt(op.pngKey, val);
      }
      if (op.chunkIdx >= 0) replace[op.chunkIdx] = ch2; else beforeIend.push(ch2);
    }
  });

  var out = [b.subarray(0, 8)], total = 8, idatDone = false;
  list.forEach(function (k, idx) {
    if (k.type === 'IDAT' && !idatDone) {
      idatDone = true;
      beforeIdat.forEach(function (x) { out.push(x); total += x.length; });
    }
    if (k.type === 'IEND') {
      beforeIend.forEach(function (x) { out.push(x); total += x.length; });
    }
    if (Object.prototype.hasOwnProperty.call(replace, idx)) {
      if (replace[idx]) { out.push(replace[idx]); total += replace[idx].length; }
    } else {
      var s = b.subarray(k.from, k.to); out.push(s); total += s.length;
    }
  });
  if (b.length > ctx.chunks.end) { var tail = b.subarray(ctx.chunks.end); out.push(tail); total += tail.length; }
  return joinBytes(out, total);
}

/* ---- WebP ---- */
function webpChunks(b) {
  var end = Math.min(b.length, 8 + u32(b, 4)), at = 12, list = [];
  while (at + 8 <= end) {
    var len = u32(b, at + 4), to = at + 8 + len + (len & 1);
    if (at + 8 + len > end) throw fail('broken');
    list.push({ type: latin(b, at, at + 4), from: at, data: at + 8, len: len, to: Math.min(to, end) });
    at = to;
  }
  if (!list.length) throw fail('broken');
  return { list: list, end: end };
}
function webpDims(b, list) {
  for (var i = 0; i < list.length; i++) {
    var k = list[i], d = b.subarray(k.data, k.data + k.len);
    if (k.type === 'VP8 ' && d.length >= 10 && d[3] === 0x9D && d[4] === 0x01 && d[5] === 0x2A) {
      return { w: (d[6] | (d[7] << 8)) & 0x3FFF, h: (d[8] | (d[9] << 8)) & 0x3FFF, alpha: false };
    }
    if (k.type === 'VP8L' && d.length >= 5 && d[0] === 0x2F) {
      var bits = u32(d, 1);
      return { w: (bits & 0x3FFF) + 1, h: ((bits >>> 14) & 0x3FFF) + 1, alpha: !!((bits >>> 28) & 1) };
    }
  }
  return null;
}
function webpMakeChunk(type, data) {
  var pad = data.length & 1, out = new Uint8Array(8 + data.length + pad);
  out.set(encLatin(type), 0);
  out.set(le(data.length, 4), 4);
  out.set(data, 8);
  return out;
}
function webpRead(b) {
  var c = webpChunks(b);
  var ctx = { fmt: 'webp', bytes: b, chunks: c, exif: null, exifIdx: -1, exifPrefix: false, xmp: null, xmpIdx: -1 };
  var entries = [];
  c.list.forEach(function (k, i) {
    if (k.type === 'EXIF' && !ctx.exif) {
      var hasPre = latin(b, k.data, k.data + 6) === 'Exif\u0000\u0000';
      var ep = exifRead(b.subarray(k.data + (hasPre ? 6 : 0), k.data + k.len));
      if (ep) { ctx.exif = ep; ctx.exifIdx = i; ctx.exifPrefix = hasPre; entries = entries.concat(exifEntries(ep)); }
    } else if (k.type === 'XMP ' && !ctx.xmp) {
      var xp = xmpRead(utf8(b.subarray(k.data, k.data + k.len)), false);
      if (xp) { ctx.xmp = xp; ctx.xmpIdx = i; entries = entries.concat(xp.entries); }
    }
  });
  return { ctx: ctx, entries: entries };
}
function webpWrite(ctx, ops) {
  var b = ctx.bytes, list = ctx.chunks.list, replace = {}, extra = [];
  var hasExif = ctx.exifIdx >= 0, hasXmp = ctx.xmpIdx >= 0;
  if (ops.exif.length) {
    var nt = exifApply(ctx.exif, ops.exif, 0);
    if (nt) {
      var eb = nt;
      if (ctx.exifPrefix) { eb = new Uint8Array(6 + nt.length); eb.set(encLatin('Exif\u0000\u0000'), 0); eb.set(nt, 6); }
      var ech = webpMakeChunk('EXIF', eb);
      if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = ech; else extra.push(ech);
      hasExif = true;
    } else {
      if (ctx.exifIdx >= 0) replace[ctx.exifIdx] = null;
      hasExif = false;
    }
  }
  if (ops.xmp.length) {
    var nx = xmpApply(ctx.xmp, ops.xmp, 0);
    if (nx) {
      var xch = webpMakeChunk('XMP ', nx);
      if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = xch; else extra.push(xch);
      hasXmp = true;
    } else {
      if (ctx.xmpIdx >= 0) replace[ctx.xmpIdx] = null;
      hasXmp = false;
    }
  }
  var parts = [], total = 0;
  var needVp8x = hasExif || hasXmp;
  var hasVp8x = list[0] && list[0].type === 'VP8X';
  if (needVp8x && !hasVp8x) {
    var dims = webpDims(b, list);
    if (!dims) throw fail('broken');
    var x = new Uint8Array(10);
    x[0] = (hasExif ? 0x08 : 0) | (hasXmp ? 0x04 : 0) | (dims.alpha ? 0x10 : 0);
    var w1 = dims.w - 1, h1 = dims.h - 1;
    x[4] = w1 & 255; x[5] = (w1 >> 8) & 255; x[6] = (w1 >> 16) & 255;
    x[7] = h1 & 255; x[8] = (h1 >> 8) & 255; x[9] = (h1 >> 16) & 255;
    var vx = webpMakeChunk('VP8X', x);
    parts.push(vx); total += vx.length;
  }
  list.forEach(function (k, idx) {
    if (Object.prototype.hasOwnProperty.call(replace, idx)) {
      if (replace[idx]) { parts.push(replace[idx]); total += replace[idx].length; }
      return;
    }
    var s = b.slice(k.from, k.to);
    if (s.length & 1) { var p = new Uint8Array(s.length + 1); p.set(s); s = p; }
    if (k.type === 'VP8X' && k.len >= 1) {
      s[8] = (s[8] & ~0x0C) | (hasExif ? 0x08 : 0) | (hasXmp ? 0x04 : 0);
    }
    parts.push(s); total += s.length;
  });
  extra.forEach(function (e) { parts.push(e); total += e.length; });
  var head = new Uint8Array([0x52, 0x49, 0x46, 0x46].concat(le(total + 4, 4), [0x57, 0x45, 0x42, 0x50]));
  var tail = b.length > ctx.chunks.end ? [b.subarray(ctx.chunks.end)] : [];
  return joinBytes([head].concat(parts, tail), 12 + total + (tail.length ? tail[0].length : 0));
}

/* ---- PDF ---- */
var PDF_INFO_CANON = {
  Title: 'title', Author: 'author', Subject: 'subject', Keywords: 'keywords',
  Creator: 'software', Producer: 'producer', CreationDate: 'created', ModDate: 'modified',
  Company: 'company', Manager: 'manager', Trapped: 'trapped'
};
function pdfDecodeVal(x) {
  if (!x) return '';
  if (x instanceof PDFLib.PDFName) return nameOf(x);
  if (x instanceof PDFLib.PDFNumber) return String(x.asNumber());
  if (x instanceof PDFLib.PDFBool) return x.asBoolean() ? 'true' : 'false';
  try { return x.decodeText ? x.decodeText() : ''; } catch (e) { return ''; }
}
function pdfScanRawXmp(bytes) {
  var s = latin(bytes, 0, Math.min(bytes.length, 4e6));
  var a = s.indexOf('<x:xmpmeta');
  if (a < 0) return null;
  var b = s.indexOf('</x:xmpmeta>', a);
  if (b < 0 || b - a > MOST.xmp) return null;
  return utf8(bytes.subarray(a, b + 12));
}
async function pdfRead(bytes) {
  var ctx = { fmt: 'pdf', bytes: bytes, xmp: null, signed: false, encrypted: false };
  var entries = [], doc = null;
  var verM = /%PDF-(\d+\.\d+)/.exec(latin(bytes, 0, 1024));
  try {
    doc = await pdfOpen(bytes);
  } catch (e) {
    if (e.code === 'locked') {
      ctx.encrypted = true;
      // Read whatever is accessible without a password (version, page count, unencrypted XMP)
      if (verM) entries.push({ canon: null, group: 'technical', en: 'PDF version', pl: 'Wersja PDF', store: 'pdf_ro', source: 'PDF · header', val: verM[1], vtype: 'readonly' });
      try {
        var encDoc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
        try {
          var pc = encDoc.getPages().length;
          entries.push({ canon: 'pages', store: 'pdf_ro', source: 'PDF · Pages', val: String(pc), vtype: 'readonly' });
        } catch (x) {}
        var encMeta = look(encDoc.catalog, 'Metadata');
        if (isStream(encMeta)) {
          var rawM = null;
          try { rawM = await pdfUnpack(encMeta, MOST.pdfXmp); } catch (x2) { rawM = encMeta.contents; }
          if (rawM) {
            var xt = utf8(rawM);
            if (xt.indexOf('<x:xmpmeta') >= 0) {
              var xp0 = xmpRead(xt, true);
              if (xp0) entries = entries.concat(xp0.entries);
            }
          }
        }
      } catch (x3) {}
      if (!entries.some(function (en) { return en.store === 'xmp'; })) {
        var rawXml = pdfScanRawXmp(bytes);
        if (rawXml) { var xp1 = xmpRead(rawXml, true); if (xp1) entries = entries.concat(xp1.entries); }
      }
      return { ctx: ctx, entries: entries };
    }
    throw fail(e.code || 'broken');
  }

  ctx.signed = pdfSigned(doc) > 0;
  var pctx = doc.context, info = pctx.lookup(pctx.trailerInfo.Info);
  if (info instanceof PDFLib.PDFDict) {
    info.entries().forEach(function (pair) {
      var key = nameOf(pair[0]), rawObj = pctx.lookup(pair[1]);
      var val = pdfDecodeVal(rawObj);
      var canon = PDF_INFO_CANON[key] || null;
      var isDate = key === 'CreationDate' || key === 'ModDate';
      if (isDate && val) val = pdfDateToDisplay(val);
      entries.push({
        canon: canon, isOwn: !canon, ownName: !canon ? key : '',
        group: canon ? CANON[canon].g : 'own',
        en: canon ? CANON[canon].en : key,
        pl: canon ? CANON[canon].pl : key,
        store: 'pdf_info', pdfKey: key,
        source: 'PDF · Info · /' + key,
        val: val, vtype: canon ? CANON[canon].vt : 'text'
      });
    });
  }
  var meta = look(doc.catalog, 'Metadata');
  if (isStream(meta)) {
    var mt = null;
    try { mt = await pdfUnpack(meta, MOST.pdfXmp); } catch (e) { mt = null; }
    if (mt) {
      var xp = xmpRead(utf8(mt), true);
      if (xp) { ctx.xmp = xp; entries = entries.concat(xp.entries); }
    }
  }
  return { ctx: ctx, entries: entries };
}

async function pdfWriteFile(ctx, ops) {
  var doc = await pdfOpen(ctx.bytes);
  var pctx = doc.context;
  if (ops.pdf_info.length) {
    var info = pctx.lookup(pctx.trailerInfo.Info);
    var hadInfo = info instanceof PDFLib.PDFDict;
    if (!hadInfo && ops.pdf_info.some(function (o) { return o.action === 'set'; })) {
      info = pctx.obj({});
      pctx.trailerInfo.Info = pctx.register(info);
    }
    if (info instanceof PDFLib.PDFDict) {
      ops.pdf_info.forEach(function (op) {
        if (op.action === 'del') { info.delete(N(op.pdfKey)); return; }
        if (op.pdfKey === 'Trapped') { info.set(N('Trapped'), N(String(op.val).trim())); return; }
        if (op.isDate) {
          var pd = parseDateVal(op.val);
          info.set(N(op.pdfKey), PDFLib.PDFString.of(pd ? dateToPdf(pd) : String(op.val)));
          return;
        }
        info.set(N(op.pdfKey), PDFLib.PDFHexString.fromText(String(op.val)));
      });
      if (!info.entries().length) pctx.trailerInfo.Info = undefined;
    }
  }
  if (ops.xmp.length) {
    var nx = xmpApply(ctx.xmp, ops.xmp, 0);
    if (nx) {
      var md = pctx.obj({ Type: 'Metadata', Subtype: 'XML', Length: nx.length });
      var stream = PDFLib.PDFRawStream.of(md, nx);
      doc.catalog.set(N('Metadata'), pctx.register(stream));
    } else {
      doc.catalog.delete(N('Metadata'));
    }
  }
  // Drop old revisions and indirect values only when nothing live refers to them.
  pdfSweep(doc);
  try { return await pdfWrite(doc); } catch (e) { throw fail('broken'); }
}

/* ---- Office Open XML (DOCX, XLSX, PPTX) & OpenDocument (ODT, ODS, ODP) ---- */

var OOXML_CORE_MAP = {
  'dc:title': 'title', 'dc:subject': 'subject', 'dc:creator': 'author',
  'cp:keywords': 'keywords', 'dc:description': 'description', 'cp:lastModifiedBy': 'last_modified_by',
  'cp:revision': 'revision', 'cp:lastPrinted': 'last_printed',
  'dcterms:created': 'created', 'dcterms:modified': 'modified',
  'cp:category': 'category', 'cp:contentStatus': 'content_status',
  'dc:identifier': 'identifier', 'dc:language': 'language'
};
var OOXML_APP_MAP = {
  Template: 'template', TotalTime: 'editing_time', Pages: 'pages', Words: 'words',
  Characters: 'chars', Application: 'software', Lines: 'lines', Paragraphs: 'paragraphs',
  Company: 'company', Manager: 'manager', CharactersWithSpaces: 'chars_spaces',
  HyperlinkBase: 'hyperlink_base', AppVersion: 'app_version', Slides: 'slides',
  Notes: 'notes_count', HiddenSlides: 'hidden_slides'
};
var ODF_META_MAP = {
  'dc:title': 'title', 'dc:description': 'description', 'dc:subject': 'subject',
  'dc:creator': 'last_modified_by', 'dc:date': 'modified', 'dc:language': 'language',
  'meta:initial-creator': 'author', 'meta:creation-date': 'created',
  'meta:printed-by': 'printed_by', 'meta:print-date': 'last_printed',
  'meta:generator': 'software', 'meta:editing-cycles': 'revision',
  'meta:editing-duration': 'editing_duration'
};
var ODF_STAT_MAP = {
  'meta:page-count': 'pages', 'meta:word-count': 'words', 'meta:character-count': 'chars',
  'meta:paragraph-count': 'paragraphs', 'meta:table-count': 'tables_count',
  'meta:image-count': 'images_count', 'meta:object-count': 'objects_count'
};

async function zipPartText(z, name) {
  var e = z.by[name];
  if (!e) return '';
  var t = utf8(await zipBytes(z.bytes, e, MOST.xml));
  if (/<!DOCTYPE|<!ENTITY/i.test(t.slice(0, 8192))) throw fail('broken');
  return t;
}

async function officeRead(bytes) {
  var list = zipList(bytes), by = {};
  list.forEach(function (e) { if (!by[e.name]) by[e.name] = e; });
  var kind = by['word/document.xml'] ? 'docx' : by['xl/workbook.xml'] ? 'xlsx' : by['ppt/presentation.xml'] ? 'pptx' : (by['content.xml'] && by.mimetype ? 'odf' : '');
  if (!kind) throw fail('zipother');
  var z = { bytes: bytes, list: list, by: by, kind: kind };
  if (kind === 'odf') return odfRead(z);

  var ctx = { fmt: kind, zip: z, coreDoc: null, appDoc: null, custDoc: null, signed: list.some(function (e) { return /^_xmlsignatures\//.test(e.name); }), encrypted: false };
  var entries = [];

  var coreText = await zipPartText(z, 'docProps/core.xml');
  if (coreText) {
    ctx.coreDoc = xmlParse(coreText, MOST.xml);
    var cRoot = xmlFindDeepLocal(ctx.coreDoc, 'coreProperties');
    if (cRoot) {
      xmlEls(cRoot).forEach(function (elNode) {
        var canon = OOXML_CORE_MAP[elNode.name] || null;
        entries.push({
          canon: canon, group: canon ? CANON[canon].g : 'technical',
          en: canon ? CANON[canon].en : elNode.name, pl: canon ? CANON[canon].pl : elNode.name,
          store: 'ooxml_core', node: elNode, parent: cRoot, xmlTag: elNode.name,
          source: 'docProps/core.xml · ' + elNode.name,
          val: xmlText(elNode), vtype: canon ? CANON[canon].vt : 'text'
        });
      });
    }
  }

  var appText = await zipPartText(z, 'docProps/app.xml');
  if (appText) {
    ctx.appDoc = xmlParse(appText, MOST.xml);
    var aRoot = xmlFindDeepLocal(ctx.appDoc, 'Properties');
    if (aRoot) {
      xmlEls(aRoot).forEach(function (elNode) {
        var canon = OOXML_APP_MAP[elNode.name] || null;
        var hasKids = xmlEls(elNode).length > 0;
        var val = hasKids ? xmpFormatStruct(elNode) : xmlText(elNode);
        var vt = hasKids ? 'readonly' : (canon ? CANON[canon].vt : (elNode.name === 'SharedDoc' || elNode.name === 'ScaleCrop' || elNode.name === 'LinksUpToDate' || elNode.name === 'HyperlinksChanged' ? 'bool' : 'text'));
        entries.push({
          canon: canon, group: canon ? CANON[canon].g : 'document',
          en: canon ? CANON[canon].en : elNode.name, pl: canon ? CANON[canon].pl : elNode.name,
          store: 'ooxml_app', node: elNode, parent: aRoot, xmlTag: elNode.name,
          source: 'docProps/app.xml · ' + elNode.name,
          val: val, vtype: vt
        });
      });
    }
  }

  var custText = await zipPartText(z, 'docProps/custom.xml');
  if (custText) {
    ctx.custDoc = xmlParse(custText, MOST.xml);
    var uRoot = xmlFindDeepLocal(ctx.custDoc, 'Properties');
    if (uRoot) {
      xmlEls(uRoot).forEach(function (pNode) {
        if (pNode.name !== 'property') return;
        var pname = xmlAttr(pNode, 'name') || '';
        var valEl = xmlEls(pNode)[0];
        var vtag = valEl ? valEl.name : 'vt:lpwstr';
        var vtext = valEl ? xmlText(valEl) : '';
        var vt = 'text', ownType = 'text';
        if (vtag === 'vt:i4' || vtag === 'vt:int' || vtag === 'vt:ui4' || vtag === 'vt:r8' || vtag === 'vt:r4') { vt = 'number'; ownType = 'number'; }
        else if (vtag === 'vt:filetime') { vt = 'date'; ownType = 'date'; }
        else if (vtag === 'vt:bool') { vt = 'bool'; ownType = 'bool'; vtext = vtext.toLowerCase() === 'true' ? 'true' : 'false'; }
        entries.push({
          canon: null, isOwn: true, ownName: pname, ownType: ownType, group: 'own',
          en: pname, pl: pname,
          store: 'ooxml_custom', node: pNode, valNode: valEl, parent: uRoot, vtTag: vtag,
          source: 'docProps/custom.xml', val: vtext, vtype: vt
        });
      });
    }
  }
  return { ctx: ctx, entries: entries };
}

async function odfRead(z) {
  var manifest = await zipPartText(z, 'META-INF/manifest.xml');
  var encrypted = /<manifest:encryption-data/.test(manifest);
  var ctx = { fmt: 'odf', zip: z, metaDoc: null, signed: !!z.by['META-INF/documentsignatures.xml'], encrypted: encrypted };
  var entries = [];
  var metaText = '';
  try { metaText = await zipPartText(z, 'meta.xml'); } catch (e) { metaText = ''; }
  if (metaText) {
    ctx.metaDoc = xmlParse(metaText, MOST.xml);
    var mRoot = xmlFindDeepLocal(ctx.metaDoc, 'meta');
    if (mRoot) {
      var kwNodes = [], kwVals = [];
      xmlEls(mRoot).forEach(function (elNode) {
        if (elNode.name === 'meta:keyword') { kwNodes.push(elNode); kwVals.push(xmlText(elNode)); return; }
        if (elNode.name === 'meta:template') {
          var href = xmlAttr(elNode, 'xlink:href') || '';
          entries.push({
            canon: 'template', store: 'odf_template', node: elNode, parent: mRoot,
            source: 'meta.xml · meta:template', val: href, vtype: 'text'
          });
          return;
        }
        if (elNode.name === 'meta:document-statistic') {
          elNode.attrs.forEach(function (a) {
            var c = ODF_STAT_MAP[a.name] || null;
            entries.push({
              canon: c, group: 'document',
              en: c ? CANON[c].en : a.name, pl: c ? CANON[c].pl : a.name,
              store: 'odf_stat', node: elNode, attrName: a.name,
              source: 'meta.xml · ' + a.name, val: a.val, vtype: 'int'
            });
          });
          return;
        }
        if (elNode.name === 'meta:user-defined') {
          var un = xmlAttr(elNode, 'meta:name') || '';
          var ut = xmlAttr(elNode, 'meta:value-type') || 'string';
          var vt = ut === 'float' ? 'number' : ut === 'date' ? 'date' : ut === 'boolean' ? 'bool' : 'text';
          var ownType = ut === 'float' ? 'number' : ut === 'date' ? 'date' : ut === 'boolean' ? 'bool' : 'text';
          var val = xmlText(elNode);
          if (vt === 'bool') val = val.toLowerCase() === 'true' ? 'true' : 'false';
          entries.push({
            canon: null, isOwn: true, ownName: un, ownType: ownType, group: 'own',
            en: un, pl: un, store: 'odf_user', node: elNode, parent: mRoot, odfType: ut,
            source: 'meta.xml · meta:user-defined', val: val, vtype: vt
          });
          return;
        }
        var canon = ODF_META_MAP[elNode.name] || null;
        entries.push({
          canon: canon, group: canon ? CANON[canon].g : 'technical',
          en: canon ? CANON[canon].en : elNode.name, pl: canon ? CANON[canon].pl : elNode.name,
          store: 'odf_meta', node: elNode, parent: mRoot, xmlTag: elNode.name,
          source: 'meta.xml · ' + elNode.name,
          val: xmlText(elNode), vtype: canon ? CANON[canon].vt : 'text'
        });
      });
      if (kwNodes.length) {
        entries.push({
          canon: 'keywords', store: 'odf_kw', nodes: kwNodes, parent: mRoot,
          source: 'meta.xml · meta:keyword', val: kwVals.join(', '), vtype: 'text'
        });
      }
    }
  }
  return { ctx: ctx, entries: entries };
}

var XML_HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

async function officeWrite(ctx, ops) {
  var z = ctx.zip, change = {}, createdParts = [];
  if (ctx.fmt === 'odf') {
    var mMap = new Map();
    var mDoc = ctx.metaDoc ? xmlCloneMap(ctx.metaDoc, mMap) : null;
    var mn = function (x) { return x ? (mMap.get(x) || x) : null; };
    var hasOdfOps = ops.odf_meta.length || ops.odf_kw.length || ops.odf_template.length || ops.odf_stat.length || ops.odf_user.length;
    if (hasOdfOps) {
      if (!mDoc) {
        var mEl = { type: 'el', name: 'office:meta', attrs: [], kids: [] };
        var dEl = { type: 'el', name: 'office:document-meta', attrs: [
          { name: 'xmlns:office', val: NS.odfOffice }, { name: 'xmlns:dc', val: NS.dc },
          { name: 'xmlns:meta', val: NS.odfMeta }, { name: 'xmlns:xlink', val: NS.xlink }, { name: 'office:version', val: '1.3' }
        ], kids: [mEl] };
        mDoc = { type: 'doc', kids: [dEl] };
        createdParts.push('meta.xml');
      }
      var docMeta = xmlFindDeepLocal(mDoc, 'document-meta');
      var mRoot = xmlFindDeepLocal(mDoc, 'meta');
      if (docMeta) { xmlEnsureNs(docMeta, 'dc', NS.dc); xmlEnsureNs(docMeta, 'meta', NS.odfMeta); xmlEnsureNs(docMeta, 'xlink', NS.xlink); }
      ops.odf_meta.forEach(function (op) {
        var n = mn(op.node);
        if (op.action === 'del') { if (n) xmpRemoveNode(mRoot, n); return; }
        var v = String(op.val);
        if (op.isDate) { var pd = parseDateVal(v); if (pd) v = dateToIso(pd, false); }
        if (n) xmlSetText(n, v);
        else mRoot.kids.push({ type: 'el', name: op.xmlTag, attrs: [], kids: [{ type: 'text', val: v }] });
      });
      ops.odf_kw.forEach(function (op) {
        mRoot.kids = mRoot.kids.filter(function (k) { return k.type !== 'el' || k.name !== 'meta:keyword'; });
        if (op.action === 'set') {
          String(op.val).split(/\s*,\s*/).filter(Boolean).forEach(function (w) {
            mRoot.kids.push({ type: 'el', name: 'meta:keyword', attrs: [], kids: [{ type: 'text', val: w }] });
          });
        }
      });
      ops.odf_template.forEach(function (op) {
        var n = mn(op.node);
        if (op.action === 'del') { if (n) xmpRemoveNode(mRoot, n); return; }
        if (n) xmlSetAttr(n, 'xlink:href', op.val);
        else mRoot.kids.push({ type: 'el', name: 'meta:template', attrs: [{ name: 'xlink:type', val: 'simple' }, { name: 'xlink:href', val: String(op.val) }], kids: [] });
      });
      ops.odf_stat.forEach(function (op) {
        var n = mn(op.node);
        if (!n) return;
        if (op.action === 'del') xmlDelAttr(n, op.attrName);
        else xmlSetAttr(n, op.attrName, String(op.val).trim());
      });
      ops.odf_user.forEach(function (op) {
        var n = mn(op.node);
        if (op.action === 'del') { if (n) xmpRemoveNode(mRoot, n); return; }
        var v = String(op.val), odfT = op.ownType === 'number' ? 'float' : op.ownType === 'date' ? 'date' : op.ownType === 'bool' ? 'boolean' : 'string';
        if (odfT === 'date') { var pd = parseDateVal(v); if (pd) v = dateToIso(pd, false); }
        else if (odfT === 'float') v = v.trim().replace(',', '.');
        if (n) { xmlSetAttr(n, 'meta:value-type', odfT); xmlSetText(n, v); }
        else mRoot.kids.push({ type: 'el', name: 'meta:user-defined', attrs: [{ name: 'meta:name', val: op.ownName }, { name: 'meta:value-type', val: odfT }], kids: [{ type: 'text', val: v }] });
      });
      change['meta.xml'] = encUtf8('<?xml version="1.0" encoding="UTF-8"?>\n' + xmlSerialize(docMeta));
      if (createdParts.indexOf('meta.xml') >= 0 && z.by['META-INF/manifest.xml']) {
        var man = xmlParse(await zipPartText(z, 'META-INF/manifest.xml'), MOST.xml);
        var manRoot = xmlFindDeepLocal(man, 'manifest');
        if (manRoot) {
          manRoot.kids.push({ type: 'el', name: 'manifest:file-entry', attrs: [{ name: 'manifest:full-path', val: 'meta.xml' }, { name: 'manifest:media-type', val: 'text/xml' }], kids: [] });
          change['META-INF/manifest.xml'] = encUtf8('<?xml version="1.0" encoding="UTF-8"?>\n' + xmlSerialize(manRoot));
        }
      }
    }
  } else {
    // OOXML: core.xml, app.xml, custom.xml (cloned so repeated saves never mutate original state)
    var ensurePart = function (partName, rootName, attrs) {
      createdParts.push(partName);
      var r = { type: 'el', name: rootName, attrs: attrs, kids: [] };
      return { doc: { type: 'doc', kids: [r] }, root: r };
    };
    if (ops.ooxml_core.length) {
      var cMap = new Map();
      var cDoc = ctx.coreDoc ? xmlCloneMap(ctx.coreDoc, cMap) : null;
      var cRoot = cDoc && xmlFindDeepLocal(cDoc, 'coreProperties');
      if (!cRoot) {
        var nc = ensurePart('docProps/core.xml', 'cp:coreProperties', [
          { name: 'xmlns:cp', val: NS.cp }, { name: 'xmlns:dc', val: NS.dc },
          { name: 'xmlns:dcterms', val: NS.dcterms }, { name: 'xmlns:dcmitype', val: NS.dcmitype },
          { name: 'xmlns:xsi', val: NS.xsi }
        ]);
        cDoc = nc.doc; cRoot = nc.root;
      } else {
        xmlEnsureNs(cRoot, 'cp', NS.cp); xmlEnsureNs(cRoot, 'dc', NS.dc);
        xmlEnsureNs(cRoot, 'dcterms', NS.dcterms); xmlEnsureNs(cRoot, 'xsi', NS.xsi);
      }
      ops.ooxml_core.forEach(function (op) {
        var n = op.node ? cMap.get(op.node) : null;
        if (op.action === 'del') { if (n) xmpRemoveNode(cRoot, n); return; }
        var v = String(op.val);
        if (op.isDate) { var pd = parseDateVal(v); if (pd) v = dateToIso(pd, true); }
        if (n) {
          xmlSetText(n, v);
        } else {
          var attrs = (op.xmlTag === 'dcterms:created' || op.xmlTag === 'dcterms:modified') ? [{ name: 'xsi:type', val: 'dcterms:W3CDTF' }] : [];
          cRoot.kids.push({ type: 'el', name: op.xmlTag, attrs: attrs, kids: [{ type: 'text', val: v }] });
        }
      });
      change['docProps/core.xml'] = encUtf8(XML_HDR + xmlSerialize(cRoot));
    }
    if (ops.ooxml_app.length) {
      var aMap = new Map();
      var aDoc = ctx.appDoc ? xmlCloneMap(ctx.appDoc, aMap) : null;
      var aRoot = aDoc && xmlFindDeepLocal(aDoc, 'Properties');
      if (!aRoot) {
        var na = ensurePart('docProps/app.xml', 'Properties', [{ name: 'xmlns', val: NS.app }, { name: 'xmlns:vt', val: NS.vt }]);
        aDoc = na.doc; aRoot = na.root;
      }
      ops.ooxml_app.forEach(function (op) {
        var n = op.node ? aMap.get(op.node) : null;
        if (op.action === 'del') { if (n) xmpRemoveNode(aRoot, n); return; }
        var v = String(op.val);
        if (n) xmlSetText(n, v);
        else aRoot.kids.push({ type: 'el', name: op.xmlTag, attrs: [], kids: [{ type: 'text', val: v }] });
      });
      change['docProps/app.xml'] = encUtf8(XML_HDR + xmlSerialize(aRoot));
    }
    if (ops.ooxml_custom.length) {
      var uMap = new Map();
      var uDoc = ctx.custDoc ? xmlCloneMap(ctx.custDoc, uMap) : null;
      var uRoot = uDoc && xmlFindDeepLocal(uDoc, 'Properties');
      if (!uRoot) {
        var nu = ensurePart('docProps/custom.xml', 'Properties', [{ name: 'xmlns', val: NS.cust }, { name: 'xmlns:vt', val: NS.vt }]);
        uDoc = nu.doc; uRoot = nu.root;
      } else xmlEnsureNs(uRoot, 'vt', NS.vt);
      var maxPid = 1;
      xmlEls(uRoot).forEach(function (p) { var n = Number(xmlAttr(p, 'pid')); if (n > maxPid) maxPid = n; });
      ops.ooxml_custom.forEach(function (op) {
        var n = op.node ? uMap.get(op.node) : null;
        if (op.action === 'del') { if (n) xmpRemoveNode(uRoot, n); return; }
        var v = String(op.val), vtTag = 'vt:lpwstr';
        if (op.ownType === 'number') {
          v = v.trim().replace(',', '.');
          var num = Number(v);
          vtTag = (Number.isInteger(num) && num >= -2147483648 && num <= 2147483647) ? 'vt:i4' : 'vt:r8';
        } else if (op.ownType === 'date') {
          var pd = parseDateVal(v); if (pd) v = dateToIso(pd, true);
          vtTag = 'vt:filetime';
        } else if (op.ownType === 'bool') {
          vtTag = 'vt:bool';
        }
        var child = { type: 'el', name: vtTag, attrs: [], kids: [{ type: 'text', val: v }] };
        if (n) {
          n.kids = [child];
        } else {
          maxPid++;
          uRoot.kids.push({
            type: 'el', name: 'property',
            attrs: [{ name: 'fmtid', val: '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}' }, { name: 'pid', val: String(maxPid) }, { name: 'name', val: op.ownName }],
            kids: [child]
          });
        }
      });
      change['docProps/custom.xml'] = encUtf8(XML_HDR + xmlSerialize(uRoot));
    }

    // If any docProps/*.xml part was newly created, register it in [Content_Types].xml and _rels/.rels
    if (createdParts.length) {
      var partInfo = {
        'docProps/core.xml': { ct: 'application/vnd.openxmlformats-package.core-properties+xml', rel: NS.relCore },
        'docProps/app.xml': { ct: 'application/vnd.openxmlformats-officedocument.extended-properties+xml', rel: NS.relApp },
        'docProps/custom.xml': { ct: 'application/vnd.openxmlformats-officedocument.custom-properties+xml', rel: NS.relCust }
      };
      if (z.by['[Content_Types].xml']) {
        var ctDoc = xmlParse(await zipPartText(z, '[Content_Types].xml'), MOST.xml);
        var ctRoot = xmlFindDeepLocal(ctDoc, 'Types');
        if (ctRoot) {
          createdParts.forEach(function (pn) {
            var p = '/' + pn;
            if (!xmlEls(ctRoot).some(function (e) { return xmlAttr(e, 'PartName') === p; })) {
              ctRoot.kids.push({ type: 'el', name: 'Override', attrs: [{ name: 'PartName', val: p }, { name: 'ContentType', val: partInfo[pn].ct }], kids: [] });
            }
          });
          change['[Content_Types].xml'] = encUtf8(XML_HDR + xmlSerialize(ctRoot));
        }
      }
      if (z.by['_rels/.rels']) {
        var rDoc = xmlParse(await zipPartText(z, '_rels/.rels'), MOST.xml);
        var rRoot = xmlFindDeepLocal(rDoc, 'Relationships');
        if (rRoot) {
          var used = {};
          xmlEls(rRoot).forEach(function (e) { used[xmlAttr(e, 'Id')] = true; });
          var nextR = 1;
          createdParts.forEach(function (pn) {
            if (!xmlEls(rRoot).some(function (e) { return xmlAttr(e, 'Target') === pn || xmlAttr(e, 'Target') === '/' + pn; })) {
              while (used['rId' + nextR]) nextR++;
              used['rId' + nextR] = true;
              rRoot.kids.push({ type: 'el', name: 'Relationship', attrs: [{ name: 'Id', val: 'rId' + nextR }, { name: 'Type', val: partInfo[pn].rel }, { name: 'Target', val: pn }], kids: [] });
            }
          });
          change['_rels/.rels'] = encUtf8(XML_HDR + xmlSerialize(rRoot));
        }
      }
    }
  }

  // Assemble ZIP preserving all untouched parts byte-for-byte (and ODF mimetype first & stored)
  var files = [], seen = {};
  z.list.forEach(function (en) {
    seen[en.name] = true;
    if (change[en.name]) files.push({ name: en.name, data: change[en.name], store: en.method === 0 });
    else files.push({ nameBytes: en.nameBytes, flags: en.flags, raw: zipRaw(z.bytes, en), method: en.method, crc: en.crc, usize: en.usize });
  });
  Object.keys(change).forEach(function (nm) {
    if (!seen[nm]) files.push({ name: nm, data: change[nm], store: false });
  });
  return new Uint8Array(await (await zipMake(files, null)).arrayBuffer());
}

/* ---------------------------------------------------------------------------
   Unified field builder (merges same concept across EXIF, XMP, IPTC, Info)
   and target-binding factory for newly added standard & own fields
   --------------------------------------------------------------------------- */

function normCompare(vt, v) {
  var s = String(v).trim();
  if (vt === 'date') { var pd = parseDateVal(s); if (pd) return dateToIso(pd, false); }
  if (vt === 'gps') { var gp = parseGps(s); if (gp) return gp.lat.toFixed(4) + ',' + gp.lon.toFixed(4); }
  return s;
}

function buildFields(entries) {
  var fields = [], byCanon = {}, byOwnPdf = {};
  entries.forEach(function (e) {
    var key = e.canon || null;
    // Merge PDF own field that exists in both Info and XMP pdfx
    var mergePdfOwn = !key && e.isOwn && (e.store === 'pdf_info' || (e.store === 'xmp' && e.xmpNs === NS.pdfx)) && e.ownName;
    var existing = key ? byCanon[key] : (mergePdfOwn ? byOwnPdf[e.ownName] : null);
    if (existing && existing.vtype !== 'binary' && e.vtype !== 'binary') {
      existing.bindings.push(e);
      if (normCompare(existing.vtype, existing.origVal) !== normCompare(existing.vtype, e.val)) {
        existing.differs = true;
      }
      return;
    }
    var c = key ? CANON[key] : null;
    var f = {
      id: 'f' + (nextFieldId++),
      key: key,
      group: e.group || (c ? c.g : 'technical'),
      en: e.en || (c ? c.en : e.source),
      pl: e.pl || (c ? c.pl : e.source),
      vtype: e.vtype || (c ? c.vt : 'text'),
      bindings: [e],
      origVal: e.val,
      val: e.val,
      differs: false,
      state: 'same',
      isOwn: !!e.isOwn,
      ownName: e.ownName || '',
      ownType: e.ownType || 'text',
      binaryLen: e.binaryLen || 0,
      multi: !!e.multi,
      intMin: e.intMin,
      intMax: e.intMax,
      error: '',
      expanded: false
    };
    fields.push(f);
    if (key && f.vtype !== 'binary') byCanon[key] = f;
    if (mergePdfOwn) byOwnPdf[e.ownName] = f;
  });
  return fields;
}

/** Creates the standard binding(s) for a newly added standard field in a given format. */
function makeStdBindings(ctx, key) {
  var fmt = ctx.fmt;
  if (fmt === 'jpeg' || fmt === 'webp') {
    var exifOnly = {
      author: { ifd: 'IFD0', tag: 0x013B, exifType: 2, src: 'EXIF · 0x013B' },
      description: { ifd: 'IFD0', tag: 0x010E, exifType: 2, src: 'EXIF · 0x010E' },
      copyright: { ifd: 'IFD0', tag: 0x8298, exifType: 2, src: 'EXIF · 0x8298' },
      software: { ifd: 'IFD0', tag: 0x0131, exifType: 2, src: 'EXIF · 0x0131' },
      modified: { ifd: 'IFD0', tag: 0x0132, exifType: 2, src: 'EXIF · 0x0132' },
      taken: { ifd: 'Exif', tag: 0x9003, exifType: 2, src: 'EXIF · Exif · 0x9003' },
      make: { ifd: 'IFD0', tag: 0x010F, exifType: 2, src: 'EXIF · 0x010F' },
      model: { ifd: 'IFD0', tag: 0x0110, exifType: 2, src: 'EXIF · 0x0110' },
      lens_model: { ifd: 'Exif', tag: 0xA434, exifType: 2, src: 'EXIF · Exif · 0xA434' },
      camera_owner: { ifd: 'Exif', tag: 0xA430, exifType: 2, src: 'EXIF · Exif · 0xA430' },
      camera_serial: { ifd: 'Exif', tag: 0xA431, exifType: 2, src: 'EXIF · Exif · 0xA431' },
      comment: { ifd: 'Exif', tag: 0x9286, exifType: 7, special: 'usercomment', src: 'EXIF · Exif · 0x9286' },
      gps: { ifd: 'GPS', tag: 2, special: 'gps', src: 'EXIF · GPS · 0x0002 / 0x0004' },
      gps_alt: { ifd: 'GPS', tag: 6, special: 'gps_alt', src: 'EXIF · GPS · 0x0006' }
    };
    if (key === 'jpeg_comment') return [{ store: 'jpeg_com', partIdx: -1, source: 'JPEG · COM' }];
    if (exifOnly[key]) {
      var ex = exifOnly[key];
      return [{ store: 'exif', ifd: ex.ifd, tag: ex.tag, exifType: ex.exifType, special: ex.special, source: ex.src }];
    }
    var xmpAdd = {
      title: ['dc', NS.dc, 'title', 'alt'], keywords: ['dc', NS.dc, 'subject', 'bag'],
      city: ['photoshop', NS.photoshop, 'City', 'simple'], state: ['photoshop', NS.photoshop, 'State', 'simple'],
      country: ['photoshop', NS.photoshop, 'Country', 'simple'], location: ['Iptc4xmpCore', NS.iptcCore, 'Location', 'simple'],
      headline: ['photoshop', NS.photoshop, 'Headline', 'simple'], credit: ['photoshop', NS.photoshop, 'Credit', 'simple'],
      created: ['xmp', NS.xmp, 'CreateDate', 'simple']
    }[key];
    if (xmpAdd) return [{ store: 'xmp', xmpPrefix: xmpAdd[0], xmpNs: xmpAdd[1], xmpLocal: xmpAdd[2], xmpKind: xmpAdd[3], source: 'XMP · ' + xmpAdd[0] + ':' + xmpAdd[2] }];
  }
  if (fmt === 'png') {
    if (key === 'modified') return [{ store: 'png_time', chunkIdx: -1, source: 'PNG · tIME' }];
    var pngMap = { title: 'Title', author: 'Author', description: 'Description', copyright: 'Copyright', created: 'Creation Time', software: 'Software', comment: 'Comment', credit: 'Source', disclaimer: 'Disclaimer', warning: 'Warning' };
    if (pngMap[key]) return [{ store: 'png_text', chunkIdx: -1, pngKey: pngMap[key], source: 'PNG · iTXt · ' + pngMap[key] }];
    if (key === 'taken') return [{ store: 'exif', ifd: 'Exif', tag: 0x9003, exifType: 2, source: 'EXIF · Exif · 0x9003' }];
    if (key === 'make') return [{ store: 'exif', ifd: 'IFD0', tag: 0x010F, exifType: 2, source: 'EXIF · 0x010F' }];
    if (key === 'model') return [{ store: 'exif', ifd: 'IFD0', tag: 0x0110, exifType: 2, source: 'EXIF · 0x0110' }];
    if (key === 'gps') return [{ store: 'exif', ifd: 'GPS', tag: 2, special: 'gps', source: 'EXIF · GPS · 0x0002 / 0x0004' }];
    if (key === 'gps_alt') return [{ store: 'exif', ifd: 'GPS', tag: 6, special: 'gps_alt', source: 'EXIF · GPS · 0x0006' }];
    var px = { keywords: ['dc', NS.dc, 'subject', 'bag'], city: ['photoshop', NS.photoshop, 'City', 'simple'], country: ['photoshop', NS.photoshop, 'Country', 'simple'] }[key];
    if (px) return [{ store: 'xmp', xmpPrefix: px[0], xmpNs: px[1], xmpLocal: px[2], xmpKind: px[3], source: 'XMP · ' + px[0] + ':' + px[2] }];
  }
  if (fmt === 'pdf') {
    var pdfMap = { title: 'Title', author: 'Author', subject: 'Subject', keywords: 'Keywords', software: 'Creator', producer: 'Producer', created: 'CreationDate', modified: 'ModDate', company: 'Company', manager: 'Manager' };
    if (pdfMap[key]) return [{ store: 'pdf_info', pdfKey: pdfMap[key], source: 'PDF · Info · /' + pdfMap[key] }];
    var pxm = { description: ['dc', NS.dc, 'description', 'alt'], copyright: ['dc', NS.dc, 'rights', 'alt'] }[key];
    if (pxm) return [{ store: 'xmp', xmpPrefix: pxm[0], xmpNs: pxm[1], xmpLocal: pxm[2], xmpKind: pxm[3], source: 'XMP · ' + pxm[0] + ':' + pxm[2] }];
  }
  if (fmt === 'docx' || fmt === 'xlsx' || fmt === 'pptx') {
    for (var ck in OOXML_CORE_MAP) if (OOXML_CORE_MAP[ck] === key) return [{ store: 'ooxml_core', xmlTag: ck, source: 'docProps/core.xml · ' + ck }];
    for (var ak in OOXML_APP_MAP) if (OOXML_APP_MAP[ak] === key) return [{ store: 'ooxml_app', xmlTag: ak, source: 'docProps/app.xml · ' + ak }];
  }
  if (fmt === 'odf') {
    if (key === 'keywords') return [{ store: 'odf_kw', source: 'meta.xml · meta:keyword' }];
    if (key === 'template') return [{ store: 'odf_template', source: 'meta.xml · meta:template' }];
    for (var ok in ODF_META_MAP) if (ODF_META_MAP[ok] === key) return [{ store: 'odf_meta', xmlTag: ok, source: 'meta.xml · ' + ok }];
  }
  return [];
}

/** Creates binding(s) for a newly added own field in a given format. */
function makeOwnBindings(ctx, name, ownType) {
  var fmt = ctx.fmt;
  if (fmt === 'jpeg' || fmt === 'webp') {
    return [{ store: 'xmp', xmpPrefix: 'hm', xmpNs: NS.hm, xmpLocal: name, xmpKind: 'simple', source: 'XMP · hm:' + name }];
  }
  if (fmt === 'png') {
    return [{ store: 'png_text', chunkIdx: -1, pngKey: name, source: 'PNG · iTXt · ' + name }];
  }
  if (fmt === 'pdf') {
    return [
      { store: 'pdf_info', pdfKey: name, source: 'PDF · Info · /' + name },
      { store: 'xmp', xmpPrefix: 'pdfx', xmpNs: NS.pdfx, xmpLocal: name, xmpKind: 'simple', source: 'XMP · pdfx:' + name }
    ];
  }
  if (fmt === 'odf') {
    return [{ store: 'odf_user', ownName: name, ownType: ownType, source: 'meta.xml · meta:user-defined' }];
  }
  return [{ store: 'ooxml_custom', ownName: name, ownType: ownType, source: 'docProps/custom.xml' }];
}

function ownWhereHint(fmt) {
  if (fmt === 'jpeg' || fmt === 'webp') return L('Saved in XMP under handytools.it/ns/meta/1.0/ (prefix hm:).', 'Zapisane w XMP w przestrzeni handytools.it/ns/meta/1.0/ (przedrostek hm:).');
  if (fmt === 'png') return L('Saved as a PNG iTXt chunk.', 'Zapisane jako blok PNG iTXt.');
  if (fmt === 'pdf') return L('Saved in both the PDF Info dictionary and XMP (pdfx namespace).', 'Zapisane w słowniku PDF Info oraz w XMP (przestrzeń pdfx).');
  if (fmt === 'odf') return L('Saved in meta.xml as meta:user-defined.', 'Zapisane w meta.xml jako meta:user-defined.');
  return L('Saved in docProps/custom.xml.', 'Zapisane w docProps/custom.xml.');
}

/* ---------------------------------------------------------------------------
   Saving a modified file
   --------------------------------------------------------------------------- */

async function saveItem(item) {
  var ops = { exif: [], xmp: [], iptc: [], jpeg_com: [], jpeg_ext: [], png_text: [], png_time: [], pdf_info: [], ooxml_core: [], ooxml_app: [], ooxml_custom: [], odf_meta: [], odf_kw: [], odf_template: [], odf_stat: [], odf_user: [] };
  item.fields.forEach(function (f) {
    if (f.state === 'same') return;
    var action = f.state === 'removed' ? 'del' : 'set';
    f.bindings.forEach(function (b) {
      if (!ops[b.store]) return;
      ops[b.store].push(Object.assign({}, b, {
        action: action, val: f.val, isDate: f.vtype === 'date',
        ownName: f.ownName || b.ownName, ownType: f.ownType || b.ownType
      }));
    });
  });
  var fmt = item.ctx.fmt, out;
  if (fmt === 'jpeg') out = jpegWrite(item.ctx, ops);
  else if (fmt === 'png') out = pngWrite(item.ctx, ops);
  else if (fmt === 'webp') out = webpWrite(item.ctx, ops);
  else if (fmt === 'pdf') out = await pdfWriteFile(item.ctx, ops);
  else out = await officeWrite(item.ctx, ops);
  var nm = item.file.name || 'file', dot = nm.lastIndexOf('.');
  var copyName = safeName(dot > 0 ? nm.slice(0, dot) : nm, 'file') + '-meta' + (dot > 0 ? nm.slice(dot).replace(/[^.A-Za-z0-9]/g, '') : '');
  download(new Blob([out], { type: item.file.type || 'application/octet-stream' }), copyName);
  toast(L('Saved copy: ' + copyName, 'Zapisano kopię: ' + copyName));
}

/* ---------------------------------------------------------------------------
   Opening files
   --------------------------------------------------------------------------- */

var FMT_LABEL = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', odf: 'OpenDocument' };

function reason(code) {
  var T = {
    empty: L('This file is empty.', 'Ten plik jest pusty.'),
    huge: L('This file is too big for this tool. The limit is ' + Math.round(MOST.file / 1e6) + ' MB.', 'Ten plik jest za duży dla tego narzędzia. Limit to ' + Math.round(MOST.file / 1e6) + ' MB.'),
    other: L('This tool does not know this kind of file. It reads JPEG, PNG, WebP, PDF, DOCX, XLSX, PPTX and OpenDocument (ODT, ODS, ODP) files.', 'To narzędzie nie zna tego rodzaju pliku. Czyta pliki JPEG, PNG, WebP, PDF, DOCX, XLSX, PPTX oraz OpenDocument (ODT, ODS, ODP).'),
    zipother: L('This is a ZIP archive, but not an Office or OpenDocument file this tool knows.', 'To jest archiwum ZIP, ale nie dokument Office ani OpenDocument, który to narzędzie zna.'),
    oldoffice: L('This is an Office file in the old binary format (DOC, XLS, PPT) or password-protected. Save it in the newer format (DOCX, XLSX, PPTX) and try again.', 'To plik Office w starym formacie (DOC, XLS, PPT) albo zabezpieczony hasłem. Zapisz go w nowszym formacie (DOCX, XLSX, PPTX) i spróbuj ponownie.'),
    locked: L('This file is protected with a password and cannot be opened.', 'Ten plik jest zabezpieczony hasłem i nie można go otworzyć.'),
    broken: L('This file is damaged or built in a way this tool does not understand.', 'Ten plik jest uszkodzony albo zbudowany w sposób, którego to narzędzie nie rozumie.'),
    bomb: L('This file unpacks to far more than it should. It looks like a trap, so it was not opened.', 'Ten plik po rozpakowaniu jest dużo większy, niż powinien. Wygląda na pułapkę, więc nie został otwarty.'),
    kind: L('This file is packed in a way this tool does not read.', 'Ten plik jest spakowany w sposób, którego to narzędzie nie czyta.'),
    big: L('This ZIP archive uses the 64-bit form for very large archives and cannot be read here.', 'To archiwum ZIP używa formatu 64-bitowego dla bardzo dużych archiwów i nie może zostać otwarte.'),
    memory: L('This file did not fit in the browser’s memory. Close other tabs and try again.', 'Ten plik nie zmieścił się w pamięci przeglądarki. Zamknij inne karty i spróbuj ponownie.'),
    read: L('The browser could not read this file. Maybe it was moved or removed.', 'Przeglądarka nie mogła odczytać tego pliku. Może został przeniesiony albo usunięty.'),
    old: L('This browser is too old for this tool. It lacks CompressionStream or DecompressionStream.', 'Ta przeglądarka jest za stara dla tego narzędzia. Brakuje jej obsługi kompresji strumieniowej.'),
    exiflimit: L('The EXIF block would exceed the JPEG APP1 limit of 65,533 bytes. Shorten a value or remove a field and try again.', 'Blok EXIF przekroczyłby limit segmentu JPEG APP1 (65 533 bajty). Skróć wartość albo usuń pole i spróbuj ponownie.'),
    xmplimit: L('The XMP block would exceed the JPEG APP1 limit of 65,533 bytes. Shorten a value or remove a field and try again.', 'Blok XMP przekroczyłby limit segmentu JPEG APP1 (65 533 bajty). Skróć wartość albo usuń pole i spróbuj ponownie.'),
    iptclimit: L('The IPTC block would exceed the JPEG APP13 limit of 65,533 bytes.', 'Blok IPTC przekroczyłby limit segmentu JPEG APP13 (65 533 bajty).')
  };
  return T[code] || T.broken;
}

async function openFile(item) {
  var file = item.file;
  if (!file.size) throw fail('empty');
  if (file.size > MOST.file) throw fail('huge');
  var bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch (e) { throw fail(e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'read'); }
  var kind = sniff(bytes);
  if (kind === 'oldoffice') throw fail('oldoffice');
  if (kind === 'other') throw fail('other');
  var res;
  if (kind === 'jpeg') res = jpegRead(bytes);
  else if (kind === 'png') res = await pngRead(bytes);
  else if (kind === 'webp') res = webpRead(bytes);
  else if (kind === 'pdf') res = await pdfRead(bytes);
  else res = await officeRead(bytes);
  item.ctx = res.ctx;
  item.kindLabel = FMT_LABEL[res.ctx.fmt] || kind.toUpperCase();
  item.fields = buildFields(res.entries);
  item.readOnly = !!res.ctx.encrypted;
  item.signed = !!res.ctx.signed;
  item.sigOk = false;
  item.search = '';
  item.adding = false;
  item.addMode = 'std';
  item.addStdKey = '';
  item.addOwnName = '';
  item.addOwnType = 'text';
  item.addVal = '';
  item.addErr = '';
  item.saveErr = '';
}

async function addFiles(list) {
  var files = Array.prototype.slice.call(list || []);
  if (!files.length) return;
  var room = MOST.files - S.items.length;
  S.over = Math.max(0, files.length - room);
  var added = files.slice(0, Math.max(0, room)).map(function (f) {
    var it = { id: nextFileId++, file: f, state: 'reading', error: '', fields: [], ctx: null };
    S.items.push(it);
    return it;
  });
  if (!S.activeId && added.length) S.activeId = added[0].id;
  paintAll();
  for (var i = 0; i < added.length; i++) {
    var it = added[i];
    if (S.items.indexOf(it) < 0) continue;
    await pause();
    try {
      await openFile(it);
      it.state = 'ready';
    } catch (e) {
      it.state = 'bad';
      it.error = e && typeof e.code === 'string' ? e.code : (e && (e.name === 'RangeError' || /alloc|memory/i.test(String(e.message))) ? 'memory' : 'broken');
    }
    paintAll();
  }
}

/* ---------------------------------------------------------------------------
   Custom accessible chooser (no native <select>)
   --------------------------------------------------------------------------- */

function closeList() { if (openList) { openList.hide(); openList = null; } }
function chooser(label, options, value, onpick) {
  if (!options.length) return el('p', { class: 'hint', text: L('All standard fields for this format are already in the file.', 'Wszystkie standardowe pola dla tego formatu są już w pliku.') });
  var id = 'ch' + Math.random().toString(36).slice(2, 8);
  var at = Math.max(0, options.findIndex(function (o) { return o.value === value; }));
  var list = el('ul', { class: 'ch-list', role: 'listbox', id: id, 'aria-label': label, hidden: true, tabindex: '-1' });
  var btn = el('button', { class: 'in ch-btn', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': label + ': ' + options[at].text },
    el('span', { class: 'ch-text', text: options[at].text }), icon('down'));
  var mark = function (i, scroll) {
    at = Math.max(0, Math.min(options.length - 1, i));
    Array.prototype.forEach.call(list.children, function (li, k) { li.classList.toggle('on', k === at); });
    list.setAttribute('aria-activedescendant', id + '-' + at);
    if (scroll && list.children[at] && list.children[at].scrollIntoView) list.children[at].scrollIntoView({ block: 'nearest' });
  };
  var api = {
    show: function () { closeList(); openList = api; list.hidden = false; btn.setAttribute('aria-expanded', 'true'); mark(at, true); list.focus(); },
    hide: function () { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
  };
  var choose = function (i) { closeList(); btn.focus(); if (options[i].value !== value) onpick(options[i].value); };
  options.forEach(function (o, i) {
    list.appendChild(el('li', { role: 'option', id: id + '-' + i, 'aria-selected': o.value === value ? 'true' : 'false', text: o.text, onclick: function () { choose(i); }, onmousemove: function () { mark(i, false); } }));
  });
  btn.addEventListener('click', function () { if (list.hidden) api.show(); else closeList(); });
  btn.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); api.show(); } });
  list.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1, true); }
    else if (e.key === 'Home') { e.preventDefault(); mark(0, true); }
    else if (e.key === 'End') { e.preventDefault(); mark(options.length - 1, true); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(at); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeList(); btn.focus(); }
    else if (e.key === 'Tab') { closeList(); }
  });
  list.addEventListener('focusout', function (e) { if (!list.hidden && e.relatedTarget !== btn && !list.contains(e.relatedTarget)) closeList(); });
  return el('div', { class: 'ch' }, btn, list);
}

/* ---------------------------------------------------------------------------
   User interface
   --------------------------------------------------------------------------- */

function activeItem() {
  return S.items.find(function (it) { return it.id === S.activeId; }) || S.items[0] || null;
}

function itemCounts(it) {
  var changed = 0, added = 0, removed = 0, errs = 0;
  (it.fields || []).forEach(function (f) {
    if (f.state === 'changed') changed++;
    else if (f.state === 'added') added++;
    else if (f.state === 'removed') removed++;
    if (f.state !== 'removed' && f.error) errs++;
  });
  return { changed: changed, added: added, removed: removed, total: changed + added + removed, errs: errs };
}

function segStrip(name, legendText, options, value, disabled, onpick) {
  var fs = el('fieldset', { class: 'seg' }, el('legend', { text: legendText }));
  options.forEach(function (o) {
    var inp = el('input', { type: 'radio', name: name, value: o.value, checked: o.value === value, disabled: disabled, onchange: function () { if (inp.checked) onpick(o.value); } });
    fs.appendChild(el('label', null, inp, el('span', { text: o.text })));
  });
  return fs;
}

function updateSummaryBar(it) {
  if (!ui.sumLine || !ui.saveBtn || !ui.restoreAll) return;
  var c = itemCounts(it);
  var locked = it.readOnly || (it.signed && !it.sigOk);
  ui.sumLine.textContent = L(
    'Changed: ' + c.changed + ', added: ' + c.added + ', removed: ' + c.removed,
    'Zmienione: ' + c.changed + ', dodane: ' + c.added + ', usunięte: ' + c.removed
  );
  ui.saveBtn.disabled = locked || c.errs > 0 || c.total === 0;
  ui.restoreAll.disabled = locked || c.total === 0;
  if (ui.errNote) {
    ui.errNote.textContent = c.errs > 0
      ? L('Fix the marked errors before saving.', 'Popraw zaznaczone błędy przed zapisem.')
      : '';
  }
  paintFileList();
}

function paintRowState(it, f, rowEl, prevEl, errEl, badgeEl, restoreBtn) {
  rowEl.className = 'mrow' + (f.state !== 'same' ? ' st-' + f.state : '') + (f.error && f.state !== 'removed' ? ' has-err' : '');
  if (badgeEl) {
    if (f.state === 'changed') { badgeEl.className = 'badge changed'; badgeEl.textContent = L('Changed', 'Zmieniono'); badgeEl.hidden = false; }
    else if (f.state === 'added') { badgeEl.className = 'badge added'; badgeEl.textContent = L('New', 'Nowe'); badgeEl.hidden = false; }
    else if (f.state === 'removed') { badgeEl.className = 'badge removed'; badgeEl.textContent = L('Removed', 'Usunięto'); badgeEl.hidden = false; }
    else { badgeEl.hidden = true; badgeEl.textContent = ''; }
  }
  if (prevEl) {
    if (f.state === 'changed') {
      prevEl.textContent = L('Previous: ', 'Poprzednio: ') + (f.origVal === '' ? L('(empty)', '(puste)') : f.origVal);
      prevEl.hidden = false;
    } else {
      prevEl.hidden = true;
    }
  }
  if (errEl) {
    errEl.textContent = f.state === 'removed' ? '' : f.error;
  }
  if (restoreBtn) {
    restoreBtn.hidden = f.state !== 'changed';
  }
}

function renderFieldRow(it, f, locked) {
  var inputId = 'in-' + f.id;
  var errId = 'err-' + f.id;
  var badge = el('span', { class: 'badge', hidden: true });
  var prevEl = el('p', { class: 'mrow-prev', hidden: true });
  var errEl = el('p', { class: 'field-err', id: errId, role: 'alert' });
  var rowEl = el('li', { class: 'mrow', 'data-field': f.key || f.ownName || f.id });

  var restoreBtn = el('button', { class: 'btn quiet', type: 'button', hidden: true, text: L('Restore', 'Przywróć'), onclick: function () {
    f.val = f.origVal; f.state = 'same'; f.error = ''; it.saveErr = '';
    paintMain();
  } });

  var actBtn;
  if (f.state === 'removed') {
    actBtn = el('button', { class: 'btn quiet', type: 'button', disabled: locked, text: L('Restore', 'Przywróć'), onclick: function () {
      f.state = f.val === f.origVal ? 'same' : 'changed';
      f.error = f.vtype === 'binary' || f.vtype === 'readonly' ? '' : validateValue(f, f.val);
      it.saveErr = '';
      paintMain();
    } });
  } else {
    actBtn = el('button', { class: 'btn quiet', type: 'button', disabled: locked, title: L('Remove', 'Usuń'), 'aria-label': L('Remove: ', 'Usuń: ') + L(f.en, f.pl), onclick: function () {
      if (f.state === 'added') {
        it.fields = it.fields.filter(function (x) { return x !== f; });
      } else {
        f.state = 'removed';
        f.error = '';
      }
      it.saveErr = '';
      paintMain();
    } }, icon('bin'), el('span', { class: 'vh', text: L('Remove', 'Usuń') }));
  }

  var valBox = el('div', { class: 'mrow-val' });
  var isReadOnlyField = f.vtype === 'binary' || f.vtype === 'readonly' || (f.bindings.length === 1 && f.bindings[0].store === 'pdf_ro');

  if (f.state === 'removed') {
    var shown = f.vtype === 'binary' ? binLabel(f.binaryLen) : (f.origVal === '' ? L('(empty)', '(puste)') : f.origVal);
    valBox.appendChild(el('p', { class: 'ro-val struck', text: shown }));
  } else if (f.vtype === 'binary') {
    valBox.appendChild(el('p', { class: 'ro-val bin', text: binLabel(f.binaryLen) }));
  } else if (isReadOnlyField) {
    var isLongRo = f.val.length > 180 || f.val.split('\n').length > 4;
    var ro = el('p', { class: 'ro-val' + (isLongRo && !f.expanded ? ' clamped' : ''), text: f.val });
    valBox.appendChild(ro);
    if (isLongRo) {
      valBox.appendChild(el('button', { class: 'lk expand-btn', type: 'button', text: f.expanded ? L('Show less', 'Pokaż mniej') : L('Show more', 'Pokaż więcej'), onclick: function () { f.expanded = !f.expanded; paintMain(); } }));
    }
  } else if (f.vtype === 'bool') {
    valBox.appendChild(segStrip('b-' + f.id, L(f.en, f.pl), [
      { value: 'true', text: L('Yes', 'Tak') },
      { value: 'false', text: L('No', 'Nie') }
    ], f.val === 'true' ? 'true' : 'false', locked, function (nv) {
      f.val = nv;
      if (f.state !== 'added') f.state = f.val === f.origVal ? 'same' : 'changed';
      f.error = ''; it.saveErr = '';
      paintRowState(it, f, rowEl, prevEl, errEl, badge, restoreBtn);
      updateSummaryBar(it);
    }));
  } else {
    var useArea = f.vtype === 'multiline' || f.val.length > 100 || f.val.indexOf('\n') >= 0;
    var placeholder = f.vtype === 'date' ? '2026-03-14 10:15:00' : (f.vtype === 'gps' ? '52.534781, 17.595667' : (f.vtype === 'rational' ? '1/125' : ''));
    var inp = useArea
      ? el('textarea', { id: inputId, class: 'in' + (f.error ? ' invalid' : '') + (f.expanded ? ' tall' : ''), rows: f.expanded ? 6 : 2, value: f.val, disabled: locked, placeholder: placeholder, 'aria-invalid': f.error ? 'true' : 'false', 'aria-describedby': errId })
      : el('input', { id: inputId, type: 'text', class: 'in' + (f.error ? ' invalid' : ''), value: f.val, disabled: locked, placeholder: placeholder, 'aria-invalid': f.error ? 'true' : 'false', 'aria-describedby': errId });
    inp.addEventListener('input', function () {
      f.val = inp.value;
      if (f.state !== 'added') f.state = f.val === f.origVal ? 'same' : 'changed';
      f.error = validateValue(f, f.val);
      inp.classList.toggle('invalid', !!f.error);
      inp.setAttribute('aria-invalid', f.error ? 'true' : 'false');
      it.saveErr = '';
      paintRowState(it, f, rowEl, prevEl, errEl, badge, restoreBtn);
      updateSummaryBar(it);
    });
    valBox.appendChild(inp);
    if (useArea && (f.val.length > 180 || f.val.split('\n').length > 3)) {
      valBox.appendChild(el('button', { class: 'lk expand-btn', type: 'button', text: f.expanded ? L('Collapse', 'Zwiń') : L('Expand', 'Rozwiń'), onclick: function () { f.expanded = !f.expanded; paintMain(); } }));
    }
  }

  var sources = f.bindings.map(function (b) { return b.source; }).join(', ');
  var diffNode = null;
  if (f.differs && f.state === 'same') {
    var detail = f.bindings.map(function (b) { return b.source + ': ' + (b.val === '' ? L('(empty)', '(puste)') : b.val); }).join(' · ');
    diffNode = el('p', { class: 'mrow-diff', text: L('Values differ across places: ', 'Różne wartości w miejscach: ') + detail });
  }

  var headTitle = el('div', { class: 'mrow-title' },
    (isReadOnlyField || f.vtype === 'bool' || f.state === 'removed')
      ? el('span', { class: 'mrow-lab', text: L(f.en, f.pl) })
      : el('label', { class: 'mrow-lab', for: inputId, text: L(f.en, f.pl) }),
    badge
  );
  var acts = el('div', { class: 'mrow-acts' }, restoreBtn, (f.bindings.length === 1 && f.bindings[0].store === 'pdf_ro') ? null : actBtn);

  rowEl.appendChild(el('div', { class: 'mrow-head' }, headTitle, acts));
  rowEl.appendChild(valBox);
  rowEl.appendChild(el('p', { class: 'mrow-src', text: sources }));
  if (diffNode) rowEl.appendChild(diffNode);
  rowEl.appendChild(prevEl);
  rowEl.appendChild(errEl);

  paintRowState(it, f, rowEl, prevEl, errEl, badge, restoreBtn);
  return rowEl;
}

function renderAddPanel(it) {
  var fmt = it.ctx.fmt;
  var existingKeys = {};
  it.fields.forEach(function (f) { if (f.key && f.state !== 'removed') existingKeys[f.key] = true; });
  var stdOpts = (STD_ADD[fmt] || []).filter(function (k) { return !existingKeys[k]; }).map(function (k) {
    return { value: k, text: L(CANON[k].en, CANON[k].pl) };
  });
  if (it.addMode === 'std' && stdOpts.length && !stdOpts.some(function (o) { return o.value === it.addStdKey; })) {
    it.addStdKey = stdOpts[0].value;
  }

  var box = el('div', { class: 'addbox', role: 'region', 'aria-label': L('Add a field', 'Dodaj pole') },
    el('h3', { text: L('Add a field', 'Dodaj pole') }),
    segStrip('add-mode', L('Kind of field', 'Rodzaj pola'), [
      { value: 'std', text: L('Standard field', 'Standardowe pole') },
      { value: 'own', text: L('Own field', 'Własne pole') }
    ], it.addMode, false, function (m) {
      it.addMode = m; it.addVal = ''; it.addErr = '';
      if (m === 'own' && it.addOwnType === 'bool') it.addVal = 'true';
      paintMain();
    })
  );

  var errEl = el('p', { class: 'field-err', role: 'alert', text: it.addErr });

  if (it.addMode === 'std') {
    box.appendChild(el('div', { class: 'addrow' },
      el('span', { class: 'lab', text: L('Field', 'Pole') }),
      chooser(L('Choose a standard field', 'Wybierz standardowe pole'), stdOpts, it.addStdKey, function (v) {
        it.addStdKey = v; it.addVal = ''; it.addErr = ''; paintMain();
      })
    ));
    if (stdOpts.length) {
      var spec = CANON[it.addStdKey];
      var ph = spec.vt === 'date' ? '2026-03-14 10:15:00' : (spec.vt === 'gps' ? '52.534781, 17.595667' : (spec.vt === 'rational' ? '1/125' : ''));
      var valIn = el('input', { id: 'add-val', type: 'text', class: 'in', value: it.addVal, placeholder: ph, oninput: function () { it.addVal = valIn.value; it.addErr = ''; errEl.textContent = ''; } });
      box.appendChild(el('div', { class: 'addrow' }, el('label', { class: 'lab', for: 'add-val', text: L('Value', 'Wartość') }), valIn));
    }
  } else {
    var nameIn = el('input', { id: 'add-name', type: 'text', class: 'in', value: it.addOwnName, placeholder: fmt === 'jpeg' || fmt === 'webp' || fmt === 'pdf' ? 'ProjectCode' : L('Project', 'Projekt'), oninput: function () { it.addOwnName = nameIn.value; it.addErr = ''; errEl.textContent = ''; } });
    box.appendChild(el('div', { class: 'addrow' },
      el('label', { class: 'lab', for: 'add-name', text: L('Field name', 'Nazwa pola') }),
      nameIn,
      el('p', { class: 'hint', text: ownWhereHint(fmt) })
    ));
    if (fmt === 'docx' || fmt === 'xlsx' || fmt === 'pptx' || fmt === 'odf') {
      box.appendChild(segStrip('add-type', L('Type', 'Typ'), [
        { value: 'text', text: L('Text', 'Tekst') },
        { value: 'number', text: L('Number', 'Liczba') },
        { value: 'date', text: L('Date', 'Data') },
        { value: 'bool', text: L('Yes / No', 'Tak / Nie') }
      ], it.addOwnType, false, function (t) {
        it.addOwnType = t; it.addVal = t === 'bool' ? 'true' : ''; it.addErr = ''; paintMain();
      }));
    } else {
      it.addOwnType = 'text';
    }
    if (it.addOwnType === 'bool') {
      box.appendChild(segStrip('add-bool', L('Value', 'Wartość'), [
        { value: 'true', text: L('Yes', 'Tak') },
        { value: 'false', text: L('No', 'Nie') }
      ], it.addVal === 'false' ? 'false' : 'true', false, function (v) { it.addVal = v; }));
    } else {
      var oph = it.addOwnType === 'date' ? '2026-03-14 10:15:00' : (it.addOwnType === 'number' ? '42' : '');
      var ovalIn = el('input', { id: 'add-val', type: 'text', class: 'in', value: it.addVal, placeholder: oph, oninput: function () { it.addVal = ovalIn.value; it.addErr = ''; errEl.textContent = ''; } });
      box.appendChild(el('div', { class: 'addrow' }, el('label', { class: 'lab', for: 'add-val', text: L('Value', 'Wartość') }), ovalIn));
    }
  }

  box.appendChild(errEl);

  var submit = function () {
    if (it.addMode === 'std') {
      if (!stdOpts.length) return;
      var k = it.addStdKey, c = CANON[k];
      var dummy = { key: k, vtype: c.vt };
      var err = it.addVal === '' ? L('Enter a value.', 'Wpisz wartość.') : validateValue(dummy, it.addVal);
      if (err) { it.addErr = err; errEl.textContent = err; return; }
      var bindings = makeStdBindings(it.ctx, k);
      it.fields.push({
        id: 'f' + (nextFieldId++), key: k, group: c.g, en: c.en, pl: c.pl, vtype: c.vt,
        bindings: bindings, origVal: '', val: it.addVal, differs: false, state: 'added',
        isOwn: false, ownName: '', ownType: 'text', binaryLen: 0, multi: false, error: '', expanded: false
      });
    } else {
      var nm = String(it.addOwnName).trim();
      var nerr = validateOwnName(fmt, nm);
      if (nerr) { it.addErr = nerr; errEl.textContent = nerr; return; }
      if (it.fields.some(function (f) { return f.isOwn && f.state !== 'removed' && f.ownName.toLowerCase() === nm.toLowerCase(); })) {
        it.addErr = L('An own field with this name already exists.', 'Własne pole o tej nazwie już istnieje.');
        errEl.textContent = it.addErr; return;
      }
      var vt = it.addOwnType;
      var v = vt === 'bool' ? (it.addVal === 'false' ? 'false' : 'true') : it.addVal;
      var verr = (vt !== 'bool' && v === '') ? L('Enter a value.', 'Wpisz wartość.') : validateValue({ vtype: vt }, v);
      if (verr) { it.addErr = verr; errEl.textContent = verr; return; }
      var ob = makeOwnBindings(it.ctx, nm, vt);
      it.fields.push({
        id: 'f' + (nextFieldId++), key: null, group: 'own', en: nm, pl: nm, vtype: vt,
        bindings: ob, origVal: '', val: v, differs: false, state: 'added',
        isOwn: true, ownName: nm, ownType: vt, binaryLen: 0, multi: false, error: '', expanded: false
      });
    }
    it.adding = false; it.addVal = ''; it.addOwnName = ''; it.addOwnType = 'text'; it.addErr = ''; it.saveErr = '';
    paintMain();
  };

  box.appendChild(el('div', { class: 'row' },
    el('button', { class: 'btn', type: 'button', disabled: it.addMode === 'std' && !stdOpts.length, onclick: submit }, icon('plus'), L('Add', 'Dodaj')),
    el('button', { class: 'btn quiet', type: 'button', text: L('Cancel', 'Anuluj'), onclick: function () { it.adding = false; it.addErr = ''; paintMain(); } })
  ));
  return box;
}

function paintFileList() {
  if (!ui.flistCard) return;
  ui.flistCard.hidden = !S.items.length;
  if (!S.items.length) return;
  ui.flist.replaceChildren();
  S.items.forEach(function (it) {
    var active = it.id === S.activeId;
    var c = it.state === 'ready' ? itemCounts(it) : { total: 0 };
    var sub = [];
    if (it.state === 'reading') sub.push(el('span', { text: L('Reading…', 'Czytam…') }));
    else if (it.state === 'bad') sub.push(el('span', { class: 'bad', text: L('Could not read', 'Nie odczytano') }));
    else {
      sub.push(el('span', { class: 'kind', text: it.kindLabel }));
      sub.push(el('span', { text: size(it.file.size) }));
      if (c.total > 0) sub.push(el('span', { class: 'badge changed', text: L('Edited', 'Zmienione') }));
    }
    var pickBtn = el('button', { class: 'fitem-pick', type: 'button', 'aria-current': active ? 'true' : null, onclick: function () { S.activeId = it.id; paintAll(); } },
      el('span', { class: 'fitem-name', text: it.file.name }),
      el('span', { class: 'fitem-sub' }, sub)
    );
    var delBtn = el('button', { class: 'ib fitem-del', type: 'button', title: L('Remove from list', 'Zdejmij z listy'), 'aria-label': L('Remove from list: ', 'Zdejmij z listy: ') + it.file.name, onclick: function () {
      var idx = S.items.indexOf(it);
      S.items.splice(idx, 1);
      if (S.activeId === it.id) {
        var next = S.items[Math.min(idx, S.items.length - 1)];
        S.activeId = next ? next.id : 0;
      }
      S.over = 0;
      paintAll();
    } }, icon('close'));
    ui.flist.appendChild(el('li', { class: 'fitem' + (active ? ' active' : '') }, pickBtn, delBtn));
  });
  ui.overMsg.textContent = S.over ? L('The list takes ' + MOST.files + ' files at most. Left out: ' + S.over + '.', 'Lista mieści najwyżej ' + MOST.files + ' plików. Pominięte: ' + S.over + '.') : '';
}

function paintMain() {
  closeList();
  var it = activeItem();
  ui.sumLine = null; ui.saveBtn = null; ui.restoreAll = null; ui.errNote = null;
  if (!it) {
    ui.empty.hidden = false;
    ui.editor.hidden = true;
    ui.editor.replaceChildren();
    paintFileList();
    return;
  }
  ui.empty.hidden = true;
  ui.editor.hidden = false;
  ui.editor.replaceChildren();

  if (it.state === 'reading') {
    ui.editor.appendChild(el('p', { class: 'hint', text: L('Reading ', 'Czytam ') + it.file.name + '…' }));
    paintFileList();
    return;
  }
  if (it.state === 'bad') {
    ui.editor.appendChild(el('div', { class: 'fhead' }, el('span', { class: 'fname', text: it.file.name })));
    ui.editor.appendChild(el('p', { class: 'msg bad', role: 'alert', text: reason(it.error) }));
    paintFileList();
    return;
  }

  var locked = it.readOnly || (it.signed && !it.sigOk);
  ui.editor.appendChild(el('div', { class: 'fhead' },
    el('div', { class: 'fhead-top' },
      el('span', { class: 'fname', text: it.file.name }),
      el('span', { class: 'kind', text: it.kindLabel })
    ),
    el('p', { class: 'fmeta', text: size(it.file.size) + ' · ' + L('Fields: ', 'Pola: ') + it.fields.length })
  ));

  if (it.readOnly) {
    ui.editor.appendChild(el('p', { class: 'msg bad', role: 'status', text: it.ctx.fmt === 'pdf'
      ? L('This PDF is encrypted. You can view what is readable without a password, but editing and saving are disabled.', 'Ten plik PDF jest zaszyfrowany. Możesz zobaczyć dane czytelne bez hasła, ale edycja i zapis są wyłączone.')
      : L('This document is encrypted. You can view what is readable without a password, but editing and saving are disabled.', 'Ten dokument jest zaszyfrowany. Możesz zobaczyć dane czytelne bez hasła, ale edycja i zapis są wyłączone.') }));
  }

  if (it.signed) {
    var sigCb = el('input', { type: 'checkbox', id: 'sig-ok', checked: it.sigOk, onchange: function () { it.sigOk = sigCb.checked; paintMain(); } });
    ui.editor.appendChild(el('div', { class: 'msg bad sigbox' },
      el('p', { text: L('This file has an electronic signature. Any change to the file will break the signature.', 'Ten plik ma podpis elektroniczny. Każda zmiana w pliku unieważni ten podpis.') }),
      el('label', { class: 'check', for: 'sig-ok' }, sigCb, el('span', { text: L('I understand that changing and saving this file will break the electronic signature', 'Rozumiem, że zmiana i zapisanie pliku unieważni podpis elektroniczny') }))
    ));
  }

  if (it.saveErr) {
    ui.editor.appendChild(el('p', { class: 'msg bad', role: 'alert', text: it.saveErr }));
  }

  // Action bar
  ui.sumLine = el('p', { class: 'sumline' });
  ui.errNote = el('p', { class: 'field-err', role: 'status' });
  ui.saveBtn = el('button', { class: 'btn big', type: 'button', onclick: async function () {
    it.saveErr = '';
    try { await saveItem(it); }
    catch (e) { it.saveErr = reason(e && e.code ? e.code : 'broken'); paintMain(); }
  } }, icon('save'), L('Save a copy', 'Zapisz kopię'));

  var addBtn = el('button', { class: 'btn quiet', type: 'button', disabled: locked, onclick: function () { it.adding = !it.adding; it.addErr = ''; paintMain(); } }, icon('plus'), L('Add a field', 'Dodaj pole'));
  ui.restoreAll = el('button', { class: 'btn quiet', type: 'button', onclick: function () {
    it.fields = it.fields.filter(function (f) { return f.state !== 'added'; });
    it.fields.forEach(function (f) { f.val = f.origVal; f.state = 'same'; f.error = ''; });
    it.saveErr = '';
    paintMain();
  } }, icon('back'), L('Restore everything', 'Przywróć wszystko'));

  ui.editor.appendChild(el('div', { class: 'actbar' },
    ui.sumLine,
    el('div', { class: 'actbtns' }, ui.saveBtn, addBtn, ui.restoreAll),
    ui.errNote
  ));

  if (it.adding && !locked) ui.editor.appendChild(renderAddPanel(it));

  // Search box when there are more than 20 fields
  var groupsBox = el('div', { class: 'groups' });
  var matchInfo = el('span', { class: 'hint' });

  var drawGroups = function () {
    groupsBox.replaceChildren();
    var q = it.search.trim().toLowerCase();
    var matched = 0;
    GROUPS.forEach(function (g) {
      var list = it.fields.filter(function (f) {
        if (f.group !== g.id) return false;
        if (!q) return true;
        var hay = (f.en + ' ' + f.pl + ' ' + f.val + ' ' + f.origVal + ' ' + f.bindings.map(function (b) { return b.source; }).join(' ') + ' ' + g.en + ' ' + g.pl).toLowerCase();
        return hay.indexOf(q) >= 0;
      });
      if (!list.length) return;
      matched += list.length;
      var ul = el('ul', { class: 'fields' });
      list.forEach(function (f) { ul.appendChild(renderFieldRow(it, f, locked)); });
      groupsBox.appendChild(el('section', { class: 'grp', 'aria-label': L(g.en, g.pl) },
        el('h2', { class: 'grp-h' }, el('span', { text: L(g.en, g.pl) }), el('span', { class: 'grp-cnt', text: String(list.length) })),
        ul
      ));
    });
    if (!it.fields.length) {
      groupsBox.appendChild(el('p', { class: 'msg', text: it.readOnly
        ? L('No readable metadata was found without the password.', 'Bez hasła nie znaleziono czytelnych metadanych.')
        : L('No metadata was found in this file. You can add fields with “Add a field”.', 'W tym pliku nie znaleziono metadanych. Możesz dodać pola przyciskiem „Dodaj pole”.') }));
    } else if (q && !matched) {
      groupsBox.appendChild(el('p', { class: 'hint', text: L('No fields match this search.', 'Żadne pole nie pasuje do wyszukiwania.') }));
    }
    matchInfo.textContent = q ? L('Matching fields: ', 'Pasujące pola: ') + matched + ' / ' + it.fields.length : '';
  };

  if (it.fields.length > 20) {
    var sIn = el('input', { id: 'search-fields', type: 'search', class: 'in', value: it.search, placeholder: L('Filter by name, value or source…', 'Filtruj po nazwie, wartości albo źródle…'), oninput: function () { it.search = sIn.value; drawGroups(); } });
    ui.editor.appendChild(el('div', { class: 'searchbox' },
      el('label', { class: 'lab', for: 'search-fields', text: L('Search fields', 'Szukaj pól') }),
      el('div', { class: 'searchrow' }, sIn, matchInfo)
    ));
  }

  drawGroups();
  ui.editor.appendChild(groupsBox);
  updateSummaryBar(it);
}

function paintAll() {
  paintFileList();
  paintMain();
}

function wireDrop(elNode) {
  var depth = 0;
  elNode.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; elNode.classList.add('over'); });
  elNode.addEventListener('dragover', function (e) { e.preventDefault(); });
  elNode.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; elNode.classList.remove('over'); } });
  elNode.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; elNode.classList.remove('over'); addFiles(e.dataTransfer && e.dataTransfer.files); });
}

function draw(body) {
  ui = {};
  // Update About text to mention pdf-lib accurately
  var sheet = root.querySelector('dialog.about'), old = L('It uses no code from other projects.', 'Nie ma w nim kodu z innych projektów.');
  Array.prototype.forEach.call(sheet.querySelectorAll('p'), function (p) {
    if (p.textContent.indexOf(old) >= 0) {
      p.textContent = L(
        'This file is its own source code: open it in a text editor. The code of the tool itself is not squeezed or hidden. One library from another project is inside, in readable form: pdf-lib. What was changed in it is written in the licence text below, next to its licence.',
        'Ten plik jest swoim własnym kodem źródłowym: otwórz go w edytorze tekstu. Kod samego narzędzia nie jest ściśnięty ani ukryty. W środku jest jedna biblioteka z innego projektu, w czytelnej postaci: pdf-lib. Co w niej zmieniono, jest zapisane w tekście licencji poniżej, razem z jej licencją.'
      );
    }
  });

  ui.input = el('input', { type: 'file', class: 'sr', id: 'files', multiple: true, tabindex: '-1', 'aria-hidden': 'true', onchange: function (e) { addFiles(e.target.files); e.target.value = ''; } });
  ui.pick = el('button', { class: 'btn big', type: 'button', onclick: function () { ui.input.click(); } }, icon('files'), L('Choose files', 'Wybierz pliki'));
  ui.addMore = el('button', { class: 'btn quiet', type: 'button', onclick: function () { ui.input.click(); } }, icon('plus'), L('Add files', 'Dodaj pliki'));

  ui.empty = el('div', { class: 'dropzone' },
    el('p', { class: 'lead', text: L('View and edit the metadata of your files', 'Zobacz i zmień metadane swoich plików') }),
    ui.pick,
    el('p', { class: 'hint', text: L('JPEG, PNG, WebP, PDF, DOCX, XLSX, PPTX, ODT, ODS and ODP. Drop files here or choose them from disk. Everything stays on your device.', 'JPEG, PNG, WebP, PDF, DOCX, XLSX, PPTX, ODT, ODS i ODP. Przeciągnij tu pliki albo wybierz je z dysku. Wszystko zostaje na Twoim urządzeniu.') })
  );
  ui.editor = el('div', { class: 'editor', hidden: true });
  var mainCard = el('section', { class: 'card work', 'aria-label': L('Metadata editor', 'Edytor metadanych') }, ui.input, ui.empty, ui.editor);
  wireDrop(mainCard);

  ui.flist = el('ul', { class: 'flist' });
  ui.overMsg = el('p', { class: 'msg bad', role: 'status' });
  ui.flistCard = el('section', { class: 'card flist-card', hidden: true, 'aria-label': L('Open files', 'Otwarte pliki') },
    el('div', { class: 'row' }, el('h2', { text: L('Files', 'Pliki') }), ui.addMore),
    ui.flist,
    ui.overMsg
  );
  wireDrop(ui.flistCard);

  var notesCard = el('section', { class: 'card notes-card', 'aria-label': L('Notes', 'Uwagi') },
    el('h2', { text: L('Notes', 'Uwagi') }),
    el('ul', { class: 'notes' },
      el('li', { class: 'honest', text: L('Metadata can be changed by anybody, so it is not proof of who made a file or when.', 'Metadane może zmienić każdy, więc nie są dowodem na to, kto i kiedy utworzył plik.') }),
      el('li', { text: L('Originals are never changed. Saving writes a new copy named name-meta.ext.', 'Oryginały nie są zmieniane. Zapis tworzy nową kopię o nazwie nazwa-meta.rozszerzenie.') }),
      el('li', { text: L('Visible content stays identical: pixels are not re-encoded, colour profiles and orientation stay, PDF pages and text stay, and untouched parts of Office files stay byte for byte.', 'Widoczna treść zostaje taka sama: piksele nie są ponownie kodowane, profil kolorów i orientacja zostają, strony i tekst PDF zostają, a nietknięte części plików Office są kopiowane co do bajta.') }),
      el('li', { text: L('When the same field appears in several places (for example Author in EXIF, XMP and IPTC), editing updates all of them.', 'Gdy to samo pole jest zapisane w kilku miejscach (na przykład Autor w EXIF, XMP i IPTC), edycja zmienia je wszędzie.') })
    )
  );

  body.appendChild(el('div', { class: 'cols' },
    el('div', { class: 'maincol' }, mainCard),
    el('aside', { class: 'sidecol' }, ui.flistCard, notesCard)
  ));
  paintAll();
}

window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Meta'; },
  /** The sign of this tool: a tag/label with lines, yellow and teal, dark outline. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('path', { d: 'M3.5 16L10.5 6.5H27a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H10.5z', fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
      svg('circle', { cx: 9.5, cy: 16, r: 2, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2 }),
      svg('rect', { x: 14, y: 10, width: 11, height: 12, rx: 1.5, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2 }),
      svg('path', { d: 'M16.5 14h6M16.5 18h4', fill: 'none', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  },
  about: function () {
    return {
      does: [
        L('Shows the metadata of a photo (JPEG, PNG, WebP), a PDF, an Office document (DOCX, XLSX, PPTX) or an OpenDocument file (ODT, ODS, ODP), also fields it does not know by name. You can change existing values, add standard or own fields, remove single fields and save a copy.', 'Pokazuje metadane zdjęcia (JPEG, PNG, WebP), pliku PDF, dokumentu Office (DOCX, XLSX, PPTX) albo OpenDocument (ODT, ODS, ODP), także pola, których nie zna z nazwy. Pozwala zmieniać istniejące wartości, dodawać standardowe i własne pola, usuwać pojedyncze pola i zapisać kopię.'),
        L('Untouched metadata is preserved, including camera MakerNote data and unknown tags. Binary values are shown with their size and can be kept or removed.', 'Nietknięte metadane zostają bez zmian, w tym dane MakerNote aparatu i nieznane tagi. Wartości binarne są widoczne z rozmiarem i można je zachować albo usunąć.')
      ],
      data: [
        L('Files are read and edited only in your browser, on your device. Nothing is sent over the network. Close the tab and nothing stays behind.', 'Pliki są czytane i edytowane tylko w Twojej przeglądarce, na Twoim urządzeniu. Nic nie jest wysyłane przez sieć. Po zamknięciu karty nic nie zostaje.'),
        L('Originals are only read. Saving always creates a new copy.', 'Oryginały są tylko czytane. Zapis zawsze tworzy nową kopię.')
      ],
      cannot: [
        L('It does not look at everything: comments and tracked changes in a document, photos placed inside a document or a PDF, and data stored in unusual places are not on the list and stay in the copy.', 'Nie zagląda wszędzie: komentarzy i śledzonych zmian w dokumencie, zdjęć wstawionych do dokumentu lub PDF-a ani danych zapisanych w nietypowych miejscach nie ma na liście i zostają w kopii.'),
        L('Encrypted PDF and OpenDocument files can be viewed where unencrypted metadata is present, but cannot be edited or saved.', 'Zaszyfrowane pliki PDF i OpenDocument można podejrzeć w zakresie niezaszyfrowanych metadanych, ale nie można ich edytować ani zapisać.'),
        L('Changing a signed file breaks its electronic signature. For signed files, editing is unlocked only after confirmation.', 'Zmiana podpisanego pliku unieważnia jego podpis elektroniczny. W podpisanych plikach edycja jest odblokowywana dopiero po potwierdzeniu.'),
        L('JPEG APP1 segments are limited by the JPEG standard to 65,533 bytes each for EXIF and XMP.', 'Segmenty JPEG APP1 mają w standardzie JPEG limit 65 533 bajtów osobno dla EXIF i XMP.'),
        L('It does not read HEIC, TIFF, GIF, raw camera files, videos or old binary Office formats (DOC, XLS, PPT).', 'Nie czyta plików HEIC, TIFF, GIF, surowych plików z aparatu, filmów ani starych binarnych formatów Office (DOC, XLS, PPT).'),
        L('Metadata can be changed by anybody, so it is never proof of authorship or creation time.', 'Metadane może zmienić każdy, więc nigdy nie są dowodem autorstwa ani czasu utworzenia pliku.'),
        L('Limits: ' + Math.round(MOST.file / 1e6) + ' MB per file and ' + MOST.files + ' files on the list.', 'Limity: ' + Math.round(MOST.file / 1e6) + ' MB na plik i ' + MOST.files + ' plików na liście.')
      ],
      rights: [
        L('A part from another project, inside this file with its licence: pdf-lib (MIT License), which carries smaller libraries of its own. Source code: https://github.com/Hopding/pdf-lib', 'Część z innego projektu, w tym pliku razem z licencją: pdf-lib (MIT License), która niesie w sobie mniejsze biblioteki. Kod źródłowy: https://github.com/Hopding/pdf-lib'),
        L('Word, Excel and PowerPoint are products of Microsoft; Photoshop is a product of Adobe; LibreOffice is a project of The Document Foundation. JPEG, PNG, WebP, PDF, Exif, IPTC and XMP are names of formats. They are used here only to say what the tool works with. This tool is not connected with their makers.', 'Word, Excel i PowerPoint to produkty firmy Microsoft, Photoshop to produkt firmy Adobe, a LibreOffice to projekt The Document Foundation. JPEG, PNG, WebP, PDF, Exif, IPTC i XMP to nazwy formatów. Służą tu tylko do tego, żeby powiedzieć, z czym narzędzie działa. Narzędzie nie jest związane z ich twórcami.')
      ]
    };
  },
  draw: draw
});
