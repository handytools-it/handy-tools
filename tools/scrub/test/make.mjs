// Pisze pliki testowe dla Handy Scrub od zera, bez żadnej biblioteki. Wszystkie osoby, firmy, sprzęt i miejsca są zmyślone.
// Wiedza o budowie plików: Exif (CIPA DC-008), IPTC IIM, XMP, PNG (W3C), WebP (opis kontenera), ZIP (APPNOTE),
// Office Open XML (ECMA-376), OpenDocument (OASIS), PDF (ISO 32000-1). Tylko do testów, nie trafia do narzędzia.
import { deflateSync, deflateRawSync, crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pdf, resave, photo, png, jpeg } from '../../slim/test/make.mjs';

/** Zmyślone dane, których szukają testy. Żadne z tych słów nie może zostać w czystej kopii. */
export const WHO = {
  author: 'Aniela Wrzos', other: 'Tymon Gajda', firm: 'Piekarnia Pod Jarzebina', camera: 'Lumora X3', maker: 'Lumora', serial: 'LX3-0042-7719', owner: 'A. Wrzos-Owner',
  soft: 'Obrazek 4.1', city: 'Gniezno', lens: 'Lumora 35mm F2', path: 'aniela.wrzos', printer: 'Drukarka-Biuro-2', account: 'tymon.gajda@jarzebina.example', client: 'Mlyn Zielona Dolina',
  lat: 52 + 32 / 60 + 5.21 / 3600, lon: 17 + 35 / 60 + 44.4 / 3600
};
/** Słowa, których nie może być w żadnej czystej kopii (szukane w surowych bajtach i po rozpakowaniu). */
export const SECRETS = ['Wrzos', 'Gajda', 'Jarzebina', 'jarzebina', 'Lumora', 'LX3-0042', 'Obrazek', 'Gniezno', 'Drukarka', 'Zielona Dolina', 'THUMB-MARK', 'MAKER-NOTE', 'HIDDEN-TAIL', 'Pisarz', '2026:03:14', '2026-03-14'];

/* ---- Exif ---- */
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
function value(le, type, v) {
  if (type === 2) return Buffer.from(v + '\0', 'utf8');
  if (type === 7 || type === 1) return Buffer.from(v);
  const n = v.length, b = Buffer.alloc(n * SIZE[type]);
  v.forEach((x, i) => {
    if (type === 3) le ? b.writeUInt16LE(x, i * 2) : b.writeUInt16BE(x, i * 2);
    else if (type === 4) le ? b.writeUInt32LE(x, i * 4) : b.writeUInt32BE(x, i * 4);
    else { le ? b.writeUInt32LE(x[0], i * 8) : b.writeUInt32BE(x[0], i * 8); le ? b.writeUInt32LE(x[1], i * 8 + 4) : b.writeUInt32BE(x[1], i * 8 + 4); }
  });
  return b;
}
const even = (n) => n + (n & 1);
function dirSize(entries) { let s = 2 + entries.length * 12 + 4; for (const [, type, v] of entries) { const l = value(true, type, v).length; if (l > 4) s += even(l); } return s; }
function dir(le, entries, at, next) {
  entries = entries.slice().sort((a, b) => a[0] - b[0]);
  const head = Buffer.alloc(2 + entries.length * 12 + 4), extra = []; let dataAt = at + head.length;
  const w16 = (v, o) => (le ? head.writeUInt16LE(v, o) : head.writeUInt16BE(v, o)), w32 = (v, o) => (le ? head.writeUInt32LE(v, o) : head.writeUInt32BE(v, o));
  w16(entries.length, 0);
  entries.forEach(([tag, type, v], i) => {
    const o = 2 + i * 12, b = value(le, type, v);
    w16(tag, o); w16(type, o + 2); w32(b.length / SIZE[type], o + 4);
    if (b.length <= 4) b.copy(head, o + 8);
    else { w32(dataAt, o + 8); const pad = Buffer.alloc(even(b.length)); b.copy(pad); extra.push(pad); dataAt += pad.length; }
  });
  w32(next, 2 + entries.length * 12);
  return Buffer.concat([head, ...extra]);
}
/** Notatki aparatu: główne, szczegółowe (Exif), położenie (GPS) i mała kopia zdjęcia. */
export function exif(le, { main = [], more = null, gps = null, thumb = null }) {
  const m = main.slice();
  if (more) m.push([0x8769, 4, [0]]);
  if (gps) m.push([0x8825, 4, [0]]);
  const at0 = 8, atMore = at0 + dirSize(m), atGps = atMore + (more ? dirSize(more) : 0), at1 = atGps + (gps ? dirSize(gps) : 0);
  const t = thumb ? [[0x0103, 3, [6]], [0x0201, 4, [0]], [0x0202, 4, [thumb.length]]] : null;
  if (t) t[1][2] = [at1 + dirSize(t)];
  m.forEach((e) => { if (e[0] === 0x8769) e[2] = [atMore]; if (e[0] === 0x8825) e[2] = [atGps]; });
  const head = Buffer.from(le ? [0x49, 0x49, 0x2A, 0, 8, 0, 0, 0] : [0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8]);
  return Buffer.concat([head, dir(le, m, at0, t ? at1 : 0), more ? dir(le, more, atMore, 0) : Buffer.alloc(0), gps ? dir(le, gps, atGps, 0) : Buffer.alloc(0), t ? dir(le, t, at1, 0) : Buffer.alloc(0), thumb || Buffer.alloc(0)]);
}
const wide = (s) => Buffer.from(s + '\0', 'utf16le');
/** Pełny zestaw notatek, jaki zapisuje telefon albo aparat. `turn`: która strona jest górą (1 = zwykle). */
export function fullExif(le, turn, thumb) {
  return exif(le, {
    main: [[0x010F, 2, WHO.maker], [0x0110, 2, WHO.camera], [0x0112, 3, [turn]], [0x0131, 2, WHO.soft], [0x0132, 2, '2026:03:14 10:15:00'], [0x013B, 2, WHO.author], [0x8298, 2, '(c) ' + WHO.firm], [0x010E, 2, 'Bread on the table'], [0x9C9C, 1, wide('Comment by ' + WHO.other)], [0x011A, 5, [[72, 1]]], [0x011B, 5, [[72, 1]]]],
    more: [[0x9003, 2, '2026:03:14 10:14:58'], [0xA430, 2, WHO.owner], [0xA431, 2, WHO.serial], [0xA434, 2, WHO.lens], [0x927C, 7, Buffer.from('MAKER-NOTE private bytes of ' + WHO.maker)], [0x9286, 7, Buffer.concat([Buffer.from('ASCII\0\0\0'), Buffer.from('Shot for ' + WHO.firm)])], [0x829A, 5, [[1, 125]]], [0x829D, 5, [[28, 10]]], [0x8827, 3, [200]], [0x920A, 5, [[35, 1]]], [0xA002, 4, [320]], [0xA003, 4, [200]], [0x9209, 3, [0]], [0xA402, 3, [0]]],
    gps: [[0x0000, 1, [2, 3, 0, 0]], [0x0001, 2, 'N'], [0x0002, 5, [[52, 1], [32, 1], [521, 100]]], [0x0003, 2, 'E'], [0x0004, 5, [[17, 1], [35, 1], [444, 10]]], [0x0005, 1, [0]], [0x0006, 5, [[123, 1]]], [0x001D, 2, '2026:03:14']],
    thumb
  });
}

/* ---- XMP i IPTC ---- */
export function xmp(extra = '') {
  return Buffer.from('<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="' + WHO.soft + ' XMP"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmp:CreatorTool="' + WHO.soft + '" xmp:CreateDate="2026-03-14T10:15:00+01:00" photoshop:City="' + WHO.city + '" xmpMM:DocumentID="xmp.did:7f1c-JARZEBINA-0042"' + extra + '><dc:creator><rdf:Seq><rdf:li>' + WHO.author + '</rdf:li></rdf:Seq></dc:creator><dc:description><rdf:Alt><rdf:li xml:lang="x-default">Bread on the table, shot for ' + WHO.firm + '</rdf:li></rdf:Alt></dc:description><xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:softwareAgent="' + WHO.soft + '" stEvt:when="2026-03-14T10:20:00+01:00"/></rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>', 'utf8');
}
export function iptc() {
  const rec = (set, text) => { const t = Buffer.from(text, 'utf8'), h = Buffer.from([0x1C, 2, set, 0, 0]); h.writeUInt16BE(t.length, 3); return Buffer.concat([h, t]); };
  const data = Buffer.concat([rec(80, WHO.author), rec(90, WHO.city), rec(120, 'Caption written for ' + WHO.firm), rec(25, 'bread'), rec(116, '(c) ' + WHO.firm)]);
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  return Buffer.concat([Buffer.from('8BIM'), Buffer.from([0x04, 0x04, 0, 0]), size, data, Buffer.alloc(data.length & 1)]);
}

/* ---- JPEG ---- */
const seg = (mark, body) => { const h = Buffer.from([0xFF, mark, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
/** Części pliku JPEG przed danymi obrazu. */
function segments(b) { const out = []; let at = 2; while (at + 4 <= b.length && b[at] === 0xFF && b[at + 1] !== 0xDA) { const len = b.readUInt16BE(at + 2); out.push({ mark: b[at + 1], data: b.subarray(at, at + 2 + len) }); at += 2 + len; } return { list: out, rest: b.subarray(at) }; }
/** Czysty JPEG z sips (z profilem kolorów, jeśli sips go dodał) i ten sam plik obłożony wszystkim, co potrafi dopisać aparat i program do zdjęć. */
export function photos(dir) {
  const W = 320, H = 200;
  const small = jpeg(dir, 'thumb', 64, 40, photo(64, 40), 3, 60);
  const thumb = Buffer.concat([small.subarray(0, 2), seg(0xFE, Buffer.from('THUMB-MARK uncropped view')), small.subarray(2)]);
  jpeg(dir, 'base', W, H, photo(W, H), 3, 90);
  const raw = segments(readFileSync(path.join(dir, 'base.jpg')));
  // profil kolorów: prawdziwy sRGB z systemu, zapisany tak, jak każe opis ICC (jedna część z numerem 1 z 1)
  const icc = [{ mark: 0xE2, data: seg(0xE2, Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'), readFileSync('/System/Library/ColorSync/Profiles/sRGB Profile.icc')])) }];
  const core = raw.list.filter((s) => s.mark === 0xE0 || s.mark < 0xE0 || s.mark > 0xEF && s.mark !== 0xFE);
  const jfif = core.filter((s) => s.mark === 0xE0), tables = core.filter((s) => s.mark !== 0xE0);
  const soi = Buffer.from([0xFF, 0xD8]);
  const clean = Buffer.concat([soi, ...jfif.map((s) => s.data), ...icc.map((s) => s.data), ...tables.map((s) => s.data), raw.rest]);
  const dress = (turn, tail) => Buffer.concat([soi, ...jfif.map((s) => s.data),
    seg(0xE1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), fullExif(true, turn, thumb)])),
    seg(0xE1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), xmp()])),
    ...icc.map((s) => s.data),
    seg(0xED, Buffer.concat([Buffer.from('Photoshop 3.0\0', 'latin1'), iptc()])),
    seg(0xE4, Buffer.from('APP4 private block of ' + WHO.maker)),
    seg(0xFE, Buffer.from('Scanned by ' + WHO.author + ' on the kitchen table')),
    ...tables.map((s) => s.data), raw.rest, tail ? Buffer.from('HIDDEN-TAIL motion video of ' + WHO.author + ' '.repeat(2000)) : Buffer.alloc(0)]);
  return { W, H, clean, icc: icc.length, full: dress(6, true), upright: dress(1, false), scanOf: (b) => segments(b).rest, tablesOf: (b) => segments(b).list.filter((s) => s.mark === 0xDB || s.mark === 0xC4 || (s.mark >= 0xC0 && s.mark <= 0xC2)).map((s) => s.data) };
}

/* ---- PNG ---- */
const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t, 'latin1'), d])) >>> 0, 8 + d.length); return b; };
export function pngs() {
  const W = 240, H = 160, plain = png(W, H, photo(W, H));
  const head = plain.subarray(0, 33), rest = plain.subarray(33);          // podpis i IHDR, potem IDAT i IEND
  const phys = Buffer.alloc(9); phys.writeUInt32BE(2835, 0); phys.writeUInt32BE(2835, 4); phys[8] = 1;
  const keep = [chunk('gAMA', Buffer.from([0, 0, 0xB1, 0x8F])), chunk('pHYs', phys)];
  const full = Buffer.concat([head, ...keep,
    chunk('tEXt', Buffer.from('Author\0' + WHO.author, 'latin1')), chunk('tEXt', Buffer.from('Software\0' + WHO.soft, 'latin1')),
    chunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), deflateSync(Buffer.from('Screenshot from the computer of ' + WHO.other, 'latin1'))])),
    chunk('iTXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0', 'latin1'), xmp()])),
    chunk('eXIf', fullExif(false, 3, null)), chunk('tIME', Buffer.from([0x07, 0xEA, 3, 14, 10, 15, 0])), chunk('prVt', Buffer.from('private block of ' + WHO.soft)),
    rest, Buffer.from('HIDDEN-TAIL after the picture, ' + WHO.author)]);
  return { W, H, clean: Buffer.concat([head, ...keep, rest]), full };
}

/* ---- WebP: obraz robi Chrome w teście, tu tylko opakowanie ---- */
export function webpDress(simple, w, h) {
  const part = (t, d) => { const s = Buffer.alloc(8); s.write(t, 0, 'latin1'); s.writeUInt32LE(d.length, 4); return Buffer.concat([s, d, Buffer.alloc(d.length & 1)]); };
  let body = Buffer.from(simple.subarray(12));                             // części po „RIFF rozmiar WEBP”
  let first = Buffer.alloc(0);
  if (body.subarray(0, 4).toString('latin1') === 'VP8X') body[8] |= 0x08 | 0x04;      // Chrome daje już nagłówek rozszerzony (z profilem kolorów): dopisujemy znaczniki Exif i XMP
  else { const x = Buffer.alloc(10); x[0] = 0x08 | 0x04; x.writeUIntLE(w - 1, 4, 3); x.writeUIntLE(h - 1, 7, 3); first = part('VP8X', x); }
  const all = Buffer.concat([first, body, part('EXIF', fullExif(true, 8, null)), part('XMP ', xmp()), part('prvt', Buffer.from('private block of ' + WHO.soft))]);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(all.length + 4, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, all, Buffer.from('HIDDEN-TAIL ' + WHO.author)]);
}

/* ---- ZIP ---- */
/** Archiwum ZIP. Plik: [nazwa, treść, { store, late }]. `late`: rozmiary zapisane dopiero za danymi, jak robią to programy piszące „w locie”. */
export function zip(files) {
  const parts = [], central = []; let at = 0;
  for (const [name, content, how = {}] of files) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), nm = Buffer.from(name, 'utf8');
    const body = how.store ? data : deflateRawSync(data), method = how.store ? 0 : 8, crc = crc32(data) >>> 0, flags = (how.late ? 8 : 0) | 0x0800;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt16LE(0x6000, 10); local.writeUInt16LE(0x5C6E, 12);
    if (!how.late) { local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(how.lie || data.length, 22); }
    local.writeUInt16LE(nm.length, 26);
    const after = Buffer.alloc(how.late ? 16 : 0); if (how.late) { after.writeUInt32LE(0x08074b50, 0); after.writeUInt32LE(crc, 4); after.writeUInt32LE(body.length, 8); after.writeUInt32LE(data.length, 12); }
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10); c.writeUInt16LE(0x6000, 12); c.writeUInt16LE(0x5C6E, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(how.lie || data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, nm, body, after); central.push(c, nm); at += 30 + nm.length + body.length + after.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const core = () => X + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Offer for ' + WHO.client + '</dc:title><dc:subject>Bread prices</dc:subject><dc:creator>' + WHO.author + '</dc:creator><cp:keywords>offer, bread</cp:keywords><dc:description>Draft, do not send</dc:description><cp:lastModifiedBy>' + WHO.other + '</cp:lastModifiedBy><cp:revision>14</cp:revision><cp:lastPrinted>2026-03-10T08:00:00Z</cp:lastPrinted><dcterms:created xsi:type="dcterms:W3CDTF">2026-03-01T09:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-03-14T10:15:00Z</dcterms:modified></cp:coreProperties>';
const app = (name) => X + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Template>Oferta-Jarzebina.dotm</Template><TotalTime>187</TotalTime><Application>' + name + '</Application><Company>' + WHO.firm + '</Company><Manager>' + WHO.other + '</Manager><AppVersion>16.0000</AppVersion></Properties>';
const custom = () => X + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Klient"><vt:lpwstr>' + WHO.client + '</vt:lpwstr></property></Properties>';
const rels = (list) => X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('') + '</Relationships>';
const types = (defaults, overrides) => X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + defaults.map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join('') + overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('') + '</Types>';
const ROOT_RELS = rels([['rId1', 'officeDocument', 'XXX'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml'], ['rId4', 'custom-properties', 'docProps/custom.xml']]);
const PROP_TYPES = [['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'], ['/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml'], ['/docProps/custom.xml', 'application/vnd.openxmlformats-officedocument.custom-properties+xml']];

/** Dokument Worda z autorem, firmą, szablonem, komentarzem, śledzonymi zmianami, ukrytym tekstem i zdjęciem z miejscem. */
export function docx(picture) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const doc = X + `<w:document ${W} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>`
    + '<w:p w:rsidR="00A4172B" w:rsidRDefault="00A4172B" w:rsidP="00C01DDE"><w:r w:rsidRPr="00B55E21"><w:t>VISIBLE-TEXT The offer for spring: rye bread and rolls.</w:t></w:r></w:p>'
    + '<w:p w:rsidR="00A4172B"><w:r><w:t xml:space="preserve">Price per loaf: </w:t></w:r><w:del w:id="1" w:author="' + WHO.other + '" w:date="2026-03-02T09:14:00Z"><w:r><w:delText>DELETED-PRICE 4200</w:delText></w:r></w:del><w:ins w:id="2" w:author="' + WHO.other + '" w:date="2026-03-02T09:15:00Z"><w:r><w:t>INSERTED-PRICE 3900</w:t></w:r></w:ins></w:p>'
    + '<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Delivery every Tuesday.</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>'
    + '<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>VANISHED-TEXT internal margin 31 percent</w:t></w:r></w:p>'
    + '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="3048000" cy="1905000"/><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="photo.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    + '<w:sectPr w:rsidR="00A4172B"><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>';
  const comments = X + `<w:comments ${W}><w:comment w:id="0" w:author="${WHO.other}" w:date="2026-03-02T09:14:00Z" w:initials="TG"><w:p><w:r><w:t>COMMENT-TEXT Is Tuesday fixed?</w:t></w:r></w:p></w:comment></w:comments>`;
  const settings = X + `<w:settings ${W}><w:attachedTemplate r:id="rId1"/><w:mailMerge><w:mainDocumentType w:val="formLetters"/><w:dataType w:val="textFile"/><w:query w:val="SELECT * FROM C:\\Users\\${WHO.path}\\adresy.csv"/></w:mailMerge><w:rsids><w:rsidRoot w:val="00A4172B"/><w:rsid w:val="00A4172B"/><w:rsid w:val="00B55E21"/><w:rsid w:val="00C01DDE"/></w:rsids><w:compat/></w:settings>`;
  const people = X + `<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="${WHO.other}"><w15:presenceInfo w15:providerId="AD" w15:userId="S::${WHO.account}::1f2e"/></w15:person></w15:people>`;
  return zip([
    ['[Content_Types].xml', types([['jpeg', 'image/jpeg']], [['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'], ['/word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml'], ['/word/settings.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml'], ['/word/people.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS.replace('XXX', 'word/document.xml')],
    ['docProps/core.xml', core()], ['docProps/app.xml', app('Pisarz Word-like')], ['docProps/custom.xml', custom(), { late: true }],
    ['word/document.xml', doc, { late: true }],
    ['word/_rels/document.xml.rels', rels([['rId1', 'image', 'media/image1.jpeg'], ['rId2', 'comments', 'comments.xml'], ['rId3', 'settings', 'settings.xml'], ['rId4', 'http://schemas.microsoft.com/office/2011/relationships/people', 'people.xml']])],
    ['word/comments.xml', comments], ['word/settings.xml', settings], ['word/people.xml', people],
    ['word/_rels/settings.xml.rels', rels([['rId1', 'attachedTemplate', 'file:///C:\\Users\\' + WHO.path + '\\Szablony\\Oferta-Jarzebina.dotm', true]])],
    ['word/media/image1.jpeg', picture, { store: true }]
  ]);
}
/** Skoroszyt z folderem zapisu, ukrytym arkuszem, komentarzem z autorem, osobą z kontem i ustawieniami drukarki. */
export function xlsx() {
  const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const wb = X + `<workbook ${S} xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x15" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"><fileVersion appName="xl"/><mc:AlternateContent><mc:Choice Requires="x15"><x15ac:absPath url="C:\\Users\\${WHO.path}\\Ksiegowosc\\" xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac"/></mc:Choice></mc:AlternateContent><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/><sheet name="Margins" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`;
  const sheet = (text, extra) => X + `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${text}</t></is></c><c r="B1"><v>3900</v></c></row></sheetData>${extra}</worksheet>`;
  return zip([
    ['[Content_Types].xml', types([], [['/xl/printerSettings/printerSettings1.bin', 'application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings'], ['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'], ['/xl/worksheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'], ['/xl/worksheets/sheet2.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'], ['/xl/comments1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml'], ['/xl/persons/person.xml', 'application/vnd.ms-excel.person+xml'], ['/xl/threadedComments/threadedComment1.xml', 'application/vnd.ms-excel.threadedcomments+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS.replace('XXX', 'xl/workbook.xml')],
    ['docProps/core.xml', core()], ['docProps/app.xml', app('Arkusz Excel-like')], ['docProps/custom.xml', custom()],
    ['xl/workbook.xml', wb],
    ['xl/_rels/workbook.xml.rels', rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'http://schemas.microsoft.com/office/2017/10/relationships/person', 'persons/person.xml']])],
    ['xl/worksheets/sheet1.xml', sheet('VISIBLE-CELL Rye bread', '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" r:id="rId1"/>')],
    ['xl/worksheets/sheet2.xml', sheet('HIDDEN-SHEET margin 31 percent', '')],
    ['xl/worksheets/_rels/sheet1.xml.rels', rels([['rId1', 'printerSettings', '../printerSettings/printerSettings1.bin'], ['rId2', 'comments', '../comments1.xml'], ['rId3', 'http://schemas.microsoft.com/office/2017/10/relationships/threadedComment', '../threadedComments/threadedComment1.xml']])],
    ['xl/printerSettings/printerSettings1.bin', Buffer.from(WHO.printer + ' Jarzebina', 'utf16le')],
    ['xl/comments1.xml', X + `<comments ${S}><authors><author>${WHO.other}</author></authors><commentList><comment ref="B1" authorId="0"><text><t>CELL-COMMENT Check this number</t></text></comment></commentList></comments>`],
    ['xl/persons/person.xml', X + `<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="${WHO.other}" id="{11111111-2222-3333-4444-555555555555}" userId="S::${WHO.account}::1f2e" providerId="AD"/></personList>`],
    ['xl/threadedComments/threadedComment1.xml', X + '<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="B1" dT="2026-03-14T10:15:00.00" personId="{11111111-2222-3333-4444-555555555555}" id="{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}"><text>THREAD-COMMENT Looks low</text></threadedComment></ThreadedComments>']
  ]);
}
/** Prezentacja z autorem komentarza, komentarzem i notatkami prowadzącego. */
export function pptx() {
  const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const slide = (tag, text) => X + `<p:${tag} ${P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:${tag}>`;
  return zip([
    ['[Content_Types].xml', types([], [['/ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'], ['/ppt/slides/slide1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'], ['/ppt/notesSlides/notesSlide1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml'], ['/ppt/commentAuthors.xml', 'application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml'], ['/ppt/comments/comment1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.comments+xml'], ...PROP_TYPES])],
    ['_rels/.rels', ROOT_RELS.replace('XXX', 'ppt/presentation.xml')],
    ['docProps/core.xml', core()], ['docProps/app.xml', app('Pokaz PowerPoint-like')], ['docProps/custom.xml', custom()],
    ['ppt/presentation.xml', X + `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slide', 'slides/slide1.xml'], ['rId2', 'commentAuthors', 'commentAuthors.xml']])],
    ['ppt/slides/slide1.xml', slide('sld', 'VISIBLE-SLIDE Spring offer')],
    ['ppt/slides/_rels/slide1.xml.rels', rels([['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'], ['rId2', 'comments', '../comments/comment1.xml']])],
    ['ppt/notesSlides/notesSlide1.xml', slide('notes', 'SPEAKER-NOTES do not mention the margin')],
    ['ppt/commentAuthors.xml', X + `<p:cmAuthorLst ${P}><p:cmAuthor id="0" name="${WHO.other}" initials="TG" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`],
    ['ppt/comments/comment1.xml', X + `<p:cmLst ${P}><p:cm authorId="0" dt="2026-03-14T10:15:00.000" idx="1"><p:pos x="10" y="10"/><p:text>SLIDE-COMMENT Shorter title?</p:text></p:cm></p:cmLst>`]
  ]);
}
/** Dokument OpenDocument (LibreOffice) z autorem, szablonem, komentarzem, śledzoną zmianą, nazwą drukarki i zdjęciem. */
export function odt(picture) {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" office:version="1.3"';
  const H = '<?xml version="1.0" encoding="UTF-8"?>\n';
  return zip([
    ['mimetype', 'application/vnd.oasis.opendocument.text', { store: true }],
    ['META-INF/manifest.xml', H + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/photo.jpg" manifest:media-type="image/jpeg"/></manifest:manifest>'],
    ['meta.xml', H + `<office:document-meta ${NS}><office:meta><meta:initial-creator>${WHO.author}</meta:initial-creator><meta:creation-date>2026-03-01T09:00:00</meta:creation-date><dc:creator>${WHO.other}</dc:creator><dc:date>2026-03-14T10:15:00</dc:date><dc:title>Offer for ${WHO.client}</dc:title><meta:generator>Pisarz/7.2 OpenDocument-like</meta:generator><meta:editing-cycles>14</meta:editing-cycles><meta:editing-duration>PT3H7M</meta:editing-duration><meta:template xlink:type="simple" xlink:href="../../Szablony/Oferta-Jarzebina.ott" xlink:title="Oferta" meta:date="2026-01-05T08:00:00"/><meta:user-defined meta:name="Klient">${WHO.client}</meta:user-defined></office:meta></office:document-meta>`],
    ['settings.xml', H + `<office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:configuration-settings"><config:config-item config:name="PrinterName" config:type="string">${WHO.printer}</config:config-item><config:config-item config:name="PrinterSetup" config:type="base64Binary">${Buffer.from(WHO.printer + ' Jarzebina').toString('base64')}</config:config-item><config:config-item config:name="AddParaTableSpacing" config:type="boolean">true</config:config-item></config:config-item-set></office:settings></office:document-settings>`],
    ['content.xml', H + `<office:document-content ${NS}><office:body><office:text><text:tracked-changes><text:changed-region text:id="ct1"><text:deletion><office:change-info><dc:creator>${WHO.other}</dc:creator><dc:date>2026-03-02T09:14:00</dc:date></office:change-info><text:p>DELETED-PRICE 4200</text:p></text:deletion></text:changed-region></text:tracked-changes><text:p>VISIBLE-TEXT The offer for spring: rye bread and rolls.</text:p><text:p>Delivery every Tuesday.<office:annotation><dc:creator>${WHO.other}</dc:creator><dc:date>2026-03-02T09:14:00</dc:date><meta:creator-initials>TG</meta:creator-initials><text:p>COMMENT-TEXT Is Tuesday fixed?</text:p></office:annotation></text:p><text:p><draw:frame draw:name="Photo" text:anchor-type="as-char" svg:width="8cm" svg:height="5cm"><draw:image xlink:href="Pictures/photo.jpg" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p></office:text></office:body></office:document-content>`, { late: true }],
    ['Pictures/photo.jpg', picture, { store: true }]
  ]);
}

/* ---- PDF ---- */
const A4 = '[0 0 595 842]';
const text = (lines) => 'BT /F1 14 Tf 60 790 Td 18 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ') + ' ET\n';
/** PDF z właściwościami, blokiem opisu, numerem pliku, komentarzem z nazwiskiem, polem formularza, odnośnikiem, zakładką, załącznikiem,
 *  prywatnymi danymi programu, zdjęciem z miejscem i z wcześniejszym stanem, w którym był tekst usunięty później. */
export function pdf(picture, w, h) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'), page = p.alloc();
  const info = p.add(`<< /Title (Offer for ${WHO.client}) /Author (${WHO.author}) /Subject (Bread prices) /Keywords (offer, bread) /Creator (Pisarz 7.2) /Producer (Drukarz PDF 3.0 Jarzebina) /CreationDate (D:20260314101500+01'00') /ModDate (D:20260314111500+01'00') /Company (${WHO.firm}) >>`);
  const meta = p.add('<< /Type /Metadata /Subtype /XML >>', xmp(' pdf:Producer="Drukarz PDF 3.0 Jarzebina"'));
  const meta2 = p.add('<< /Type /Metadata /Subtype /XML >>', xmp());
  const im = p.add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Metadata ${meta2} 0 R >>`, picture);
  const c = p.add('<< >>', text(['VISIBLE-TEXT The offer for spring.', 'OLD-SECRET first price was 4200']) + `q 240 0 0 150 60 500 cm /Im1 Do Q\n`);
  const note = p.add(`<< /Type /Annot /Subtype /Text /Rect [400 700 420 720] /Contents (NOTE-TEXT Is Tuesday fixed?) /T (${WHO.other}) /M (D:20260302091400+01'00') /CreationDate (D:20260302091400+01'00') /Name /Comment >>`);
  const field = p.add(`<< /Type /Annot /Subtype /Widget /FT /Tx /T (FieldName) /V (FIELD-VALUE) /Rect [60 380 300 404] /P ${page} 0 R /DA (/F1 12 Tf 0 g) /F 4 >>`);
  const link = p.add('<< /Type /Annot /Subtype /Link /Rect [60 440 300 460] /Border [0 0 0] /A << /S /URI /URI (https://example.com/bread) >> >>');
  const file = p.add('<< /Type /EmbeddedFile /Subtype /text#2Fplain >>', 'ATTACHED-FILE written by someone');
  const spec = p.add(`<< /Type /Filespec /F (prices.txt) /UF (prices.txt) /EF << /F ${file} 0 R >> >>`);
  const outlines = p.alloc(), item = p.add(`<< /Title (BOOKMARK-ONE) /Parent ${outlines} 0 R /Dest [${page} 0 R /Fit] >>`);
  p.set(outlines, `<< /Type /Outlines /First ${item} 0 R /Last ${item} 0 R /Count 1 >>`);
  p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im1 ${im} 0 R >> >> /Contents ${c} 0 R /Annots [${note} 0 R ${field} 0 R ${link} 0 R] /LastModified (D:20260314111500+01'00') /PieceInfo << /Pisarz << /LastModified (D:20260314111500+01'00') /Private << /Path (/Users/${WHO.path}/Dokumenty/oferta.odt) >> >> >> >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R /Metadata ${meta} 0 R /Outlines ${outlines} 0 R /AcroForm << /Fields [${field} 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 ${font} 0 R >> >> >> /Names << /EmbeddedFiles << /Names [(prices.txt) ${spec} 0 R] >> >> >>`);
  const first = p.build({ root: cat, info, extra: ' /ID [<4A61727A6562696E6131323334353637> <4A61727A6562696E6139383736353433>]' });
  // „Zapisz” w programie: nowa treść strony dopisana na końcu, stara zostaje w pliku
  return resave(first, c, '<< >>', Buffer.from(text(['VISIBLE-TEXT The offer for spring.', 'New price is 3900']) + `q 240 0 0 150 60 500 cm /Im1 Do Q\n`), p.objs.length + 1, cat, info);
}
/** Mały PDF. Bez dodatków nie ma w nim nic do usunięcia. `info`: z autorem. `signed`: z polem podpisu. */
export function barePdf({ info = false, signed = false } = {}) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'), c = p.add('<< >>', text(['Nothing hidden here.'])), page = p.alloc();
  let extra = '', annots = '';
  if (signed) {
    const sig = p.add('<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Signer-Name-Here) /ByteRange [0 100 200 300] /Contents <00112233445566778899AABBCCDDEEFF> >>');
    const fld = p.add(`<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /V ${sig} 0 R /Rect [60 600 260 660] /P ${page} 0 R /F 132 >>`);
    extra = ` /AcroForm << /Fields [${fld} 0 R] /SigFlags 3 >>`; annots = ` /Annots [${fld} 0 R]`;
  }
  p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R${annots} >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`); p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R${extra} >>`);
  return p.build({ root: cat, info: info ? p.add(`<< /Author (${WHO.author}) /Producer (Drukarz PDF 3.0 Jarzebina) >>`) : 0 });
}
