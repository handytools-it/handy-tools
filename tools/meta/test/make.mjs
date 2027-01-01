// Builds test fixtures for Handy Meta from scratch, with made-up people and places only.
// Only used in tests; never bundled into the tool.
import { deflateSync, deflateRawSync, crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pdf, photo, png, jpeg } from '../../slim/test/make.mjs';

export const WHO = {
  author: 'Marek Lipa',
  other: 'Celina Brzoza',
  firm: 'Mlyn Pod Sosna',
  camera: 'Kadr R5',
  maker: 'Kadr',
  serial: 'KR5-8812-3041',
  owner: 'M. Lipa-Cam',
  lens: 'Kadr 50mm F1.8',
  soft: 'EdytorObrazow 2.4',
  city: 'Kalisz',
  country: 'Poland',
  client: 'Piekarnia Zloty Klos',
  lat: 51 + 45 / 60 + 39.92 / 3600,
  lon: 18 + 5 / 60 + 27.67 / 3600
};

/* ---- EXIF builder (supports both little-endian II and big-endian MM) ---- */
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
function valBytes(le, type, v) {
  if (type === 2) return Buffer.from(v + '\0', 'utf8');
  if (type === 7 || type === 1) return Buffer.from(v);
  const b = Buffer.alloc(v.length * SIZE[type]);
  v.forEach((x, i) => {
    if (type === 3) le ? b.writeUInt16LE(x, i * 2) : b.writeUInt16BE(x, i * 2);
    else if (type === 4) le ? b.writeUInt32LE(x, i * 4) : b.writeUInt32BE(x, i * 4);
    else { le ? b.writeUInt32LE(x[0], i * 8) : b.writeUInt32BE(x[0], i * 8); le ? b.writeUInt32LE(x[1], i * 8 + 4) : b.writeUInt32BE(x[1], i * 8 + 4); }
  });
  return b;
}
const even = (n) => n + (n & 1);
function dirSize(entries) {
  let s = 2 + entries.length * 12 + 4;
  for (const [, type, v] of entries) { const l = valBytes(true, type, v).length; if (l > 4) s += even(l); }
  return s;
}
function dirBuf(le, entries, at, next) {
  entries = entries.slice().sort((a, b) => a[0] - b[0]);
  const head = Buffer.alloc(2 + entries.length * 12 + 4), extra = [];
  let dataAt = at + head.length;
  const w16 = (v, o) => (le ? head.writeUInt16LE(v, o) : head.writeUInt16BE(v, o));
  const w32 = (v, o) => (le ? head.writeUInt32LE(v, o) : head.writeUInt32BE(v, o));
  w16(entries.length, 0);
  entries.forEach(([tag, type, v], i) => {
    const o = 2 + i * 12, b = valBytes(le, type, v);
    w16(tag, o); w16(type, o + 2); w32(b.length / SIZE[type], o + 4);
    if (b.length <= 4) b.copy(head, o + 8);
    else { w32(dataAt, o + 8); const pad = Buffer.alloc(even(b.length)); b.copy(pad); extra.push(pad); dataAt += pad.length; }
  });
  w32(next, 2 + entries.length * 12);
  return Buffer.concat([head, ...extra]);
}

export function buildExif(le, { main = [], more = null, gps = null, interop = null, thumb = null }) {
  const m = main.slice();
  const ex = more ? more.slice() : null;
  if (ex && interop) ex.push([0xA005, 4, [0]]);
  if (ex) m.push([0x8769, 4, [0]]);
  if (gps) m.push([0x8825, 4, [0]]);
  const at0 = 8;
  const atEx = at0 + dirSize(m);
  const atInterop = atEx + (ex ? dirSize(ex) : 0);
  const atGps = atInterop + (interop ? dirSize(interop) : 0);
  const at1 = atGps + (gps ? dirSize(gps) : 0);
  const t = thumb ? [[0x0103, 3, [6]], [0x0201, 4, [0]], [0x0202, 4, [thumb.length]]] : null;
  if (t) t[1][2] = [at1 + dirSize(t)];
  m.forEach((e) => { if (e[0] === 0x8769) e[2] = [atEx]; if (e[0] === 0x8825) e[2] = [atGps]; });
  if (ex && interop) ex.forEach((e) => { if (e[0] === 0xA005) e[2] = [atInterop]; });
  const head = Buffer.from(le ? [0x49, 0x49, 0x2A, 0, 8, 0, 0, 0] : [0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8]);
  return Buffer.concat([
    head,
    dirBuf(le, m, at0, t ? at1 : 0),
    ex ? dirBuf(le, ex, atEx, 0) : Buffer.alloc(0),
    interop ? dirBuf(le, interop, atInterop, 0) : Buffer.alloc(0),
    gps ? dirBuf(le, gps, atGps, 0) : Buffer.alloc(0),
    t ? dirBuf(le, t, at1, 0) : Buffer.alloc(0),
    thumb || Buffer.alloc(0)
  ]);
}

export function fullExif(le, turn, thumb, opts = {}) {
  const author = opts.author || WHO.author;
  const makerNote = Buffer.from('KADR-MAKER-NOTE-INTERNAL-OFFSETS-0123456789ABCDEF-' + (le ? 'LE' : 'BE'));
  return buildExif(le, {
    main: [
      [0x010F, 2, WHO.maker],
      [0x0110, 2, WHO.camera],
      [0x0112, 3, [turn]],
      [0x0131, 2, WHO.soft],
      [0x0132, 2, '2026:04:10 09:30:00'],
      [0x013B, 2, author],
      [0x8298, 2, '(c) ' + WHO.firm],
      [0x010E, 2, 'Morning grain in Kalisz'],
      [0x011A, 5, [[72, 1]]],
      [0x011B, 5, [[72, 1]]],
      // Unknown tag (must never be dropped silently)
      [0x9999, 2, 'UnknownTagValue-77']
    ],
    more: [
      [0x9003, 2, '2026:04:10 09:29:45'],
      [0xA430, 2, WHO.owner],
      [0xA431, 2, WHO.serial],
      [0xA434, 2, WHO.lens],
      [0x927C, 7, makerNote],
      [0x9286, 7, Buffer.concat([Buffer.from('ASCII\0\0\0'), Buffer.from('Exif comment by ' + WHO.other)])],
      [0x829A, 5, [[1, 250]]],
      [0x829D, 5, [[28, 10]]],
      [0x8827, 3, [400]],
      [0x920A, 5, [[50, 1]]],
      [0x9000, 7, Buffer.from('0232')],
      [0xA002, 4, [320]],
      [0xA003, 4, [200]]
    ],
    interop: [[0x0001, 2, 'R98'], [0x0002, 7, Buffer.from('0100')]],
    gps: [
      [0x0000, 1, [2, 3, 0, 0]],
      [0x0001, 2, 'N'],
      [0x0002, 5, [[51, 1], [45, 1], [3992, 100]]],
      [0x0003, 2, 'E'],
      [0x0004, 5, [[18, 1], [5, 1], [2767, 100]]],
      [0x0005, 1, [0]],
      [0x0006, 5, [[145, 1]]],
      [0x001D, 2, '2026:04:10']
    ],
    thumb
  });
}

/* ---- XMP (including nested struct, History array, and unknown namespace) ---- */
export function buildXmp(opts = {}) {
  const author = opts.author || WHO.author;
  const extra = opts.extra || '';
  return Buffer.from(
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="' + WHO.soft + ' XMP">'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about=""'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/"'
    + ' xmlns:xmp="http://ns.adobe.com/xap/1.0/"'
    + ' xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"'
    + ' xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"'
    + ' xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"'
    + ' xmlns:Iptc4xmpCore="http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/"'
    + ' xmlns:pdf="http://ns.adobe.com/pdf/1.3/"'
    + ' xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/"'
    + ' xmlns:customns="http://example.invalid/custom/1.0/"'
    + ' xmp:CreatorTool="' + WHO.soft + '"'
    + ' photoshop:City="' + WHO.city + '"'
    + ' xmpMM:DocumentID="xmp.did:KALISZ-0042"'
    + ' customns:BatchId="BATCH-99"'
    + extra + '>'
    + '<dc:creator><rdf:Seq><rdf:li>' + author + '</rdf:li></rdf:Seq></dc:creator>'
    + '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Flour sack photo</rdf:li></rdf:Alt></dc:title>'
    + '<dc:subject><rdf:Bag><rdf:li>grain</rdf:li><rdf:li>mill</rdf:li></rdf:Bag></dc:subject>'
    + '<Iptc4xmpCore:CreatorContactInfo rdf:parseType="Resource">'
    + '<Iptc4xmpCore:CiAdrCity>' + WHO.city + '</Iptc4xmpCore:CiAdrCity>'
    + '<Iptc4xmpCore:CiEmailWork>marek@example.invalid</Iptc4xmpCore:CiEmailWork>'
    + '</Iptc4xmpCore:CreatorContactInfo>'
    + '<customns:NestedBox><customns:InnerCode>NEST-707</customns:InnerCode></customns:NestedBox>'
    + '<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:softwareAgent="' + WHO.soft + '" stEvt:when="2026-04-10T09:40:00+02:00"/></rdf:Seq></xmpMM:History>'
    + (opts.children || '')
    + '</rdf:Description></rdf:RDF></x:xmpmeta>\n'
    + '<?xpacket end="w"?>',
    'utf8'
  );
}

/* ---- IPTC (including unknown dataset 2:199) ---- */
export function buildIptc(author = WHO.author) {
  const rec = (set, text) => {
    const t = Buffer.from(text, 'utf8'), h = Buffer.from([0x1C, 2, set, 0, 0]);
    h.writeUInt16BE(t.length, 3);
    return Buffer.concat([h, t]);
  };
  const data = Buffer.concat([
    rec(80, author),
    rec(90, WHO.city),
    rec(101, WHO.country),
    rec(25, 'grain'),
    rec(25, 'mill'),
    rec(199, 'UnknownIptc-55')
  ]);
  const sz = Buffer.alloc(4); sz.writeUInt32BE(data.length);
  return Buffer.concat([Buffer.from('8BIM'), Buffer.from([0x04, 0x04, 0, 0]), sz, data, Buffer.alloc(data.length & 1)]);
}

/* ---- JPEG ---- */
const seg = (mark, body) => {
  const h = Buffer.from([0xFF, mark, 0, 0]);
  h.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([h, body]);
};
function segments(b) {
  const out = []; let at = 2;
  while (at + 4 <= b.length && b[at] === 0xFF && b[at + 1] !== 0xDA) {
    const len = b.readUInt16BE(at + 2);
    out.push({ mark: b[at + 1], data: b.subarray(at, at + 2 + len) });
    at += 2 + len;
  }
  return { list: out, rest: b.subarray(at) };
}

export function photos(dir) {
  const W = 320, H = 200;
  const thumb = jpeg(dir, 'thumb', 64, 40, photo(64, 40), 3, 60);
  jpeg(dir, 'base', W, H, photo(W, H), 3, 90);
  const raw = segments(readFileSync(path.join(dir, 'base.jpg')));
  let icc = [];
  try {
    icc = [{ mark: 0xE2, data: seg(0xE2, Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), readFileSync('/System/Library/ColorSync/Profiles/sRGB Profile.icc')])) }];
  } catch (e) { icc = []; }
  const core = raw.list.filter((s) => s.mark === 0xE0 || s.mark < 0xE0 || (s.mark > 0xEF && s.mark !== 0xFE));
  const jfif = core.filter((s) => s.mark === 0xE0), tables = core.filter((s) => s.mark !== 0xE0);
  const soi = Buffer.from([0xFF, 0xD8]);
  const clean = Buffer.concat([soi, ...jfif.map((s) => s.data), ...icc.map((s) => s.data), ...tables.map((s) => s.data), raw.rest]);
  const makeJpg = (le, opts = {}) => Buffer.concat([
    soi, ...jfif.map((s) => s.data),
    seg(0xE1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), fullExif(le, opts.turn || 6, thumb, { author: opts.exifAuthor })])),
    seg(0xE1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), buildXmp({ author: opts.xmpAuthor })])),
    ...icc.map((s) => s.data),
    seg(0xED, Buffer.concat([Buffer.from('Photoshop 3.0\0', 'latin1'), buildIptc(opts.iptcAuthor)])),
    seg(0xFE, Buffer.from('JPEG comment at the mill')),
    ...tables.map((s) => s.data), raw.rest
  ]);
  return {
    W, H, clean,
    le: makeJpg(true),
    be: makeJpg(false, { turn: 1 }),
    differ: makeJpg(true, { exifAuthor: 'Marek Lipa', xmpAuthor: 'Celina Brzoza', iptcAuthor: 'Marek Lipa' })
  };
}

/* ---- PNG ---- */
const pngChunk = (t, d) => {
  const b = Buffer.alloc(12 + d.length);
  b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8);
  b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t, 'latin1'), d])) >>> 0, 8 + d.length);
  return b;
};
export function pngs() {
  const W = 240, H = 160, plain = png(W, H, photo(W, H));
  const head = plain.subarray(0, 33), rest = plain.subarray(33);
  const phys = Buffer.alloc(9); phys.writeUInt32BE(2835, 0); phys.writeUInt32BE(2835, 4); phys[8] = 1;
  const keep = [pngChunk('gAMA', Buffer.from([0, 0, 0xB1, 0x8F])), pngChunk('pHYs', phys)];
  const full = Buffer.concat([
    head, ...keep,
    pngChunk('tEXt', Buffer.from('Author\0' + WHO.author, 'latin1')),
    pngChunk('tEXt', Buffer.from('Software\0' + WHO.soft, 'latin1')),
    pngChunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), deflateSync(Buffer.from('Zipped note by ' + WHO.other, 'latin1'))])),
    pngChunk('iTXt', Buffer.concat([Buffer.from('BatchCode\0\0\0\0\0', 'latin1'), Buffer.from('PNG-BATCH-11', 'utf8')])),
    pngChunk('iTXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), buildXmp()])),
    pngChunk('eXIf', fullExif(false, 3, null)),
    pngChunk('tIME', Buffer.from([0x07, 0xEA, 4, 10, 9, 30, 0])),
    rest
  ]);
  return { W, H, clean: Buffer.concat([head, ...keep, rest]), full };
}

/* ---- WebP ---- */
export function webpDress(simple, w, h) {
  const part = (t, d) => {
    const s = Buffer.alloc(8); s.write(t, 0, 'latin1'); s.writeUInt32LE(d.length, 4);
    return Buffer.concat([s, d, Buffer.alloc(d.length & 1)]);
  };
  const body = Buffer.from(simple.subarray(12));
  let first = Buffer.alloc(0);
  if (body.subarray(0, 4).toString('latin1') === 'VP8X') body[8] |= 0x08 | 0x04;
  else {
    const x = Buffer.alloc(10); x[0] = 0x08 | 0x04; x.writeUIntLE(w - 1, 4, 3); x.writeUIntLE(h - 1, 7, 3);
    first = part('VP8X', x);
  }
  const all = Buffer.concat([first, body, part('EXIF', fullExif(true, 1, null)), part('XMP ', buildXmp())]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(all.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, all]);
}

/* ---- ZIP / Office / ODF ---- */
export function zip(files) {
  const parts = [], central = []; let at = 0;
  for (const [name, content, how = {}] of files) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), nm = Buffer.from(name, 'utf8');
    const body = how.store ? data : deflateRawSync(data), method = how.store ? 0 : 8, crc = crc32(data) >>> 0, flags = 0x0800;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, nm, body); central.push(c, nm); at += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}

const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const coreXml = () => X + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Report for ' + WHO.client + '</dc:title><dc:subject>Grain prices</dc:subject><dc:creator>' + WHO.author + '</dc:creator><cp:keywords>grain, spring</cp:keywords><dc:description>Quarterly summary</dc:description><cp:lastModifiedBy>' + WHO.other + '</cp:lastModifiedBy><cp:revision>7</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">2026-04-01T08:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-04-10T09:30:00Z</dcterms:modified></cp:coreProperties>';
const appXml = (name) => X + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Template>Standard.dotx</Template><TotalTime>45</TotalTime><Pages>3</Pages><Words>520</Words><Application>' + name + '</Application><Company>' + WHO.firm + '</Company><Manager>' + WHO.other + '</Manager><AppVersion>16.0000</AppVersion></Properties>';
const customXml = () => X + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Client"><vt:lpwstr>' + WHO.client + '</vt:lpwstr></property><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="Priority"><vt:i4>2</vt:i4></property><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="4" name="Reviewed"><vt:bool>true</vt:bool></property></Properties>';
const relsXml = (list) => X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + type}" Target="${target}"/>`).join('') + '</Relationships>';
const typesXml = (overrides) => X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('') + '</Types>';
const PROP_TYPES = [
  ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
  ['/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml'],
  ['/docProps/custom.xml', 'application/vnd.openxmlformats-officedocument.custom-properties+xml']
];
const ROOT_RELS = (main) => relsXml([
  ['rId1', 'officeDocument', main],
  ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
  ['rId3', 'extended-properties', 'docProps/app.xml'],
  ['rId4', 'custom-properties', 'docProps/custom.xml']
]);

export function docx() {
  const doc = X + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>VISIBLE-DOCX Spring grain prices for Kalisz.</w:t></w:r></w:p></w:body></w:document>';
  return zip([
    ['[Content_Types].xml', typesXml([['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS('word/document.xml')],
    ['docProps/core.xml', coreXml()],
    ['docProps/app.xml', appXml('WriterWord')],
    ['docProps/custom.xml', customXml()],
    ['word/document.xml', doc]
  ]);
}
export function xlsx() {
  const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const wb = X + `<workbook ${S}><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const sh1 = X + `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>VISIBLE-XLSX Rye flour</t></is></c></row></sheetData></worksheet>`;
  return zip([
    ['[Content_Types].xml', typesXml([['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'], ['/xl/worksheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS('xl/workbook.xml')],
    ['docProps/core.xml', coreXml()],
    ['docProps/app.xml', appXml('SheetCalc')],
    ['docProps/custom.xml', customXml()],
    ['xl/workbook.xml', wb],
    ['xl/_rels/workbook.xml.rels', relsXml([['rId1', 'worksheet', 'worksheets/sheet1.xml']])],
    ['xl/worksheets/sheet1.xml', sh1]
  ]);
}
export function pptx() {
  const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const pres = X + `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`;
  const sld = X + `<p:sld ${P}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>VISIBLE-PPTX Mill overview</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  return zip([
    ['[Content_Types].xml', typesXml([['/ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'], ['/ppt/slides/slide1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS('ppt/presentation.xml')],
    ['docProps/core.xml', coreXml()],
    ['docProps/app.xml', appXml('SlideShow')],
    ['docProps/custom.xml', customXml()],
    ['ppt/presentation.xml', pres],
    ['ppt/_rels/presentation.xml.rels', relsXml([['rId1', 'slide', 'slides/slide1.xml']])],
    ['ppt/slides/slide1.xml', sld]
  ]);
}
export function odf(mime = 'application/vnd.oasis.opendocument.text') {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"';
  const H = '<?xml version="1.0" encoding="UTF-8"?>\n';
  return zip([
    ['mimetype', mime, { store: true }],
    ['META-INF/manifest.xml', H + `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`],
    ['meta.xml', H + `<office:document-meta ${NS}><office:meta><meta:initial-creator>${WHO.author}</meta:initial-creator><meta:creation-date>2026-04-01T08:00:00</meta:creation-date><dc:creator>${WHO.other}</dc:creator><dc:date>2026-04-10T09:30:00</dc:date><dc:title>Report for ${WHO.client}</dc:title><dc:subject>Grain prices</dc:subject><dc:description>ODF summary</dc:description><meta:keyword>grain</meta:keyword><meta:keyword>spring</meta:keyword><meta:generator>WriterODF/7.4</meta:generator><meta:editing-cycles>5</meta:editing-cycles><meta:editing-duration>PT1H20M</meta:editing-duration><meta:template xlink:type="simple" xlink:href="Templates/Mill.ott"/><meta:document-statistic meta:page-count="2" meta:word-count="310"/><meta:user-defined meta:name="Client" meta:value-type="string">${WHO.client}</meta:user-defined><meta:user-defined meta:name="BatchNo" meta:value-type="float">42</meta:user-defined></office:meta></office:document-meta>`],
    ['content.xml', H + `<office:document-content ${NS}><office:body><office:text><text:p>VISIBLE-ODF Spring grain prices for Kalisz.</text:p></office:text></office:body></office:document-content>`]
  ]);
}

/* ---- PDF ---- */
const A4 = '[0 0 595 842]';
const pdfTextOp = (lines) => 'BT /F1 14 Tf 60 790 Td 18 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ') + ' ET\n';

export function buildPdf({ signed = false } = {}) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc();
  const font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const page = p.alloc();
  const info = p.add(`<< /Title (Report for ${WHO.client}) /Author (${WHO.author}) /Subject (Grain prices) /Keywords (grain, spring) /Creator (MillWriter 3.1) /Producer (OriginalProducer 9.0) /CreationDate (D:20260401080000+02'00') /ModDate (D:20260410093000+02'00') /Company (${WHO.firm}) /Trapped /False /Department (Logistics) >>`);
  const meta = p.add('<< /Type /Metadata /Subtype /XML >>', buildXmp({ extra: ' pdf:Producer="OriginalProducer 9.0" pdfx:Department="Logistics"' }));
  const c = p.add('<< >>', pdfTextOp(['VISIBLE-PDF Spring grain report for Kalisz.', 'Price: 2800 per ton.']));
  let extra = '', annots = '';
  if (signed) {
    const sig = p.add('<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Marek Lipa) /ByteRange [0 100 200 300] /Contents <00112233445566778899AABBCCDDEEFF> >>');
    const fld = p.add(`<< /Type /Annot /Subtype /Widget /FT /Sig /T (Sig1) /V ${sig} 0 R /Rect [60 600 260 660] /P ${page} 0 R /F 132 >>`);
    extra = ` /AcroForm << /Fields [${fld} 0 R] /SigFlags 3 >>`;
    annots = ` /Annots [${fld} 0 R]`;
  }
  p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R${annots} >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R /Metadata ${meta} 0 R${extra} >>`);
  return p.build({ root: cat, info });
}

/** A synthetic encrypted PDF with /EncryptMetadata false and a readable XMP stream. */
export function encryptedPdf() {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc();
  const font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const page = p.alloc();
  const meta = p.add('<< /Type /Metadata /Subtype /XML >>', buildXmp());
  const c = p.add('<< >>', pdfTextOp(['Encrypted page']));
  const enc = p.add('<< /Filter /Standard /V 4 /R 4 /Length 128 /P -4 /EncryptMetadata false /O <00112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF> /U <00112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF> >>');
  p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R /Metadata ${meta} 0 R >>`);
  return p.build({ root: cat, extra: ` /Encrypt ${enc} 0 R` });
}

/* ---- Byte-erasure regressions; no image encoder or browser needed ---- */
export function eraseExif(le, value = 'Ewa') {
  const nested = buildExif(le, { main: [[0x013B, 2, 'Thumbnail-Ewa-Only']] });
  const thumb = Buffer.concat([Buffer.from([255, 216]), seg(0xE1, Buffer.concat([Buffer.from('Exif\0\0'), nested])), Buffer.from([255, 218, 0, 2, 31, 32, 33, 255, 217])]);
  return buildExif(le, {
    main: [[0x0112, 3, [6]], [0x013B, 2, value], [0x9990, 1, [217]], [0x9991, 3, [0xDCBA]], [0x9992, 4, [0xD4C3B2A1]]],
    more: [[0x927C, 7, Buffer.from('MAKER-KEEP-0123456789')], [0x9003, 2, '2026:04:10 09:30:00']],
    interop: [[1, 2, 'R98']],
    gps: [[1, 2, 'N'], [2, 5, [[51, 1], [45, 1], [3992, 100]]], [3, 2, 'E'], [4, 5, [[18, 1], [5, 1], [2767, 100]]]],
    thumb
  });
}

export function eraseImage(fmt, tiff) {
  if (fmt === 'jpeg') return Buffer.concat([Buffer.from([255, 216]), seg(0xE1, Buffer.concat([Buffer.from('Exif\0\0'), tiff])), Buffer.from([255, 218, 0, 2, 71, 72, 73, 255, 217])]);
  if (fmt === 'png') {
    const plain = png(3, 2, Buffer.from(Array.from({ length: 18 }, (_, i) => i * 11)));
    return Buffer.concat([plain.subarray(0, 33), pngChunk('eXIf', tiff), plain.subarray(33)]);
  }
  const chunk = (name, data) => { const h = Buffer.alloc(8); h.write(name); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
  const vx = Buffer.alloc(10); vx[0] = 8;
  const body = Buffer.concat([chunk('VP8X', vx), chunk('EXIF', tiff), chunk('VP8 ', Buffer.from('UNCHANGED-IMAGE-DATA'))]);
  const h = Buffer.from('RIFF0000WEBP'); h.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([h, body]);
}

export function historyPdf(shared = false) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), page = p.alloc();
  const val = p.add('(Indirect-Ewa-Old)');
  const info = p.add(`<< /Author ${val} 0 R /Producer (KeepProducer) >>`);
  const meta = p.add('<< /Type /Metadata /Subtype /XML >>', buildXmp({ author: 'Historical-Ewa-XMP' }));
  const contents = p.add('<< >>', 'q 0.3 0.4 0.5 rg 10 10 40 40 re f Q\n');
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R /Metadata ${meta} 0 R${shared ? ` /SharedValue ${val} 0 R /SharedMetadata ${meta} 0 R` : ''} >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 100 100] /Contents ${contents} 0 R >>`);
  const first = p.build({ root: cat, info });
  const prev = Number(/startxref\n(\d+)/.exec(first.toString('latin1'))[1]);
  // A new Catalog and Info leave the previous Info and Metadata objects orphaned.
  const newInfo = p.objs.length + 1, newMeta = newInfo + 1;
  const xml = buildXmp({ author: 'Current-Ewa-XMP' });
  const objs = [
    [cat, Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R /Metadata ${newMeta} 0 R${shared ? ` /SharedValue ${val} 0 R /SharedMetadata ${meta} 0 R` : ''} >>`)],
    [newInfo, Buffer.from(`<< /Author ${val} 0 R /Producer (KeepProducer) >>`)],
    [newMeta, Buffer.concat([Buffer.from(`<< /Type /Metadata /Subtype /XML /Length ${xml.length} >>\nstream\n`), xml, Buffer.from('\nendstream')])]
  ];
  let at = first.length, xref = 'xref\n';
  const parts = [first];
  for (const [id, body] of objs) {
    xref += `${id} 1\n${String(at).padStart(10, '0')} 00000 n \n`;
    const b = Buffer.concat([Buffer.from(`${id} 0 obj\n`), body, Buffer.from('\nendobj\n')]); parts.push(b); at += b.length;
  }
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${newMeta + 1} /Root ${cat} 0 R /Info ${newInfo} 0 R /Prev ${prev} >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

export function eraseJpegMetadata() {
  return Buffer.concat([
    Buffer.from([255, 216]),
    seg(0xE1, Buffer.concat([Buffer.from('Exif\0\0'), buildExif(true, { main: [[0x13B, 2, 'Erase-Author']] })])),
    seg(0xE1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0'), buildXmp({ author: 'Erase-Author' })])),
    seg(0xED, Buffer.concat([Buffer.from('Photoshop 3.0\0'), buildIptc('Erase-Author')])),
    seg(0xFE, Buffer.from('Erase-JPEG-Comment')),
    Buffer.from([255, 218, 0, 2, 71, 72, 73, 255, 217])
  ]);
}

export function dirForAlias(le, pos, len) {
  const b = Buffer.alloc(18);
  const w16 = (v, at) => le ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at);
  const w32 = (v, at) => le ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at);
  w16(1, 0); w16(0x9998, 2); w16(7, 4); w32(len, 6); w32(pos, 10);
  return b;
}
