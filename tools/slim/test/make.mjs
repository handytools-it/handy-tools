// Pisze testowe pliki PDF od zera, bez żadnej biblioteki. Wszystkie dane są zmyślone.
// Wiedza o budowie pliku: norma ISO 32000-1 (PDF 1.7). Tylko do testów, nie trafia do narzędzia.
import { deflateSync, crc32 } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

export class Pdf {
  constructor() { this.objs = []; }
  alloc() { this.objs.push(null); return this.objs.length; }
  set(n, body, data) { this.objs[n - 1] = { body, data: data === undefined ? null : Buffer.from(data) }; return n; }
  add(body, data) { return this.set(this.alloc(), body, data); }
  build({ root, info, extra = '' }) {
    const parts = [Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1')]; let at = parts[0].length; const offs = [];
    this.objs.forEach((o, i) => {
      offs.push(at);
      const body = o.data ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n` + o.body.replace(/>>\s*$/, `/Length ${o.data.length} >>\nstream\n`), 'latin1'), o.data, Buffer.from('\nendstream\nendobj\n', 'latin1')]) : Buffer.from(`${i + 1} 0 obj\n${o.body}\nendobj\n`, 'latin1');
      parts.push(body); at += body.length;
    });
    let x = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offs) x += String(o).padStart(10, '0') + ' 00000 n \n';
    x += `trailer\n<< /Size ${this.objs.length + 1} /Root ${root} 0 R${info ? ` /Info ${info} 0 R` : ''}${extra} >>\nstartxref\n${at}\n%%EOF\n`;
    parts.push(Buffer.from(x, 'latin1'));
    return Buffer.concat(parts);
  }
}
/** Dopisuje do pliku nową wersję jednego obiektu, tak jak robi to „Zapisz” w programach do PDF (zapis przyrostowy). */
export function resave(file, n, body, data, size, root, info) {
  const prev = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file.toString('latin1'))[1]);
  const obj = Buffer.concat([Buffer.from(`${n} 0 obj\n` + body.replace(/>>\s*$/, `/Length ${data.length} >>\nstream\n`), 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
  const at = file.length, x = `xref\n${n} 1\n${String(at).padStart(10, '0')} 00000 n \ntrailer\n<< /Size ${size} /Root ${root} 0 R /Info ${info} 0 R /Prev ${prev} >>\nstartxref\n${at + obj.length}\n%%EOF\n`;
  return Buffer.concat([file, obj, Buffer.from(x, 'latin1')]);
}

/* ---- obrazy ---- */
let seed = 12345;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
/** Obraz podobny do zdjęcia: łagodne przejścia, kilka plam i szum. `ch` kanałów. */
export function photo(w, h, ch = 3) {
  const d = Buffer.alloc(w * h * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const base = [128 + 100 * Math.sin(x / 97) * Math.cos(y / 61), 128 + 90 * Math.sin((x + y) / 143), 128 + 110 * Math.cos(y / 83 + x / 300)];
    const blob = Math.hypot(x - w * 0.3, y - h * 0.4) < h * 0.2 ? 40 : 0, n = (rnd() - 0.5) * 36;
    for (let k = 0; k < ch; k++) d[(y * w + x) * ch + k] = Math.max(0, Math.min(255, Math.round((ch === 1 ? (base[0] + base[1]) / 2 : base[k % 3]) + blob + n)));
  }
  return d;
}
/** Rysunek z płaskimi kolorami (jak logo albo zrzut ekranu): pasy i prostokąty. */
export function flat(w, h) {
  const d = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = [255, 255, 255];
    if (y < h * 0.25) c = [23, 70, 58]; else if (x > w * 0.1 && x < w * 0.5 && y > h * 0.4 && y < h * 0.8) c = [255, 220, 46]; else if ((x >> 4) % 9 === 0 && y > h * 0.3) c = [56, 176, 168];
    d.set(c, (y * w + x) * 3);
  }
  return d;
}
/** Strona skanu: jasne tło z szumem i ciemne „linijki tekstu”. Jeden kanał. */
export function scan(w, h) {
  const d = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) {
    const line = y % 60 > 20 && y % 60 < 44 && y > h * 0.06 && y < h * 0.94;
    for (let x = 0; x < w; x++) { const ink = line && x > w * 0.1 && x < w * 0.9 && ((x * 7 + (y >> 3) * 13) % 23 < 14); d[y * w + x] = Math.max(0, Math.min(255, Math.round((ink ? 45 : 236) + (rnd() - 0.5) * 22))); }
  }
  return d;
}
const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t, 'latin1'), d])) >>> 0, 8 + d.length); return b; };
export function png(w, h, d, ch = 3) {
  const rows = Buffer.alloc((w * ch + 1) * h); for (let y = 0; y < h; y++) d.copy(rows, y * (w * ch + 1) + 1, y * w * ch, (y + 1) * w * ch);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ch === 1 ? 0 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
const sips = (args) => execFileSync('sips', args, { stdio: ['ignore', 'pipe', 'pipe'] });
/** JPEG zrobiony przez systemowy sips z naszych pikseli. `how`: 'cmyk' albo 'jp2' zmienia rodzaj. */
export function jpeg(dir, name, w, h, d, ch = 3, quality = 92, how = '') {
  const src = path.join(dir, name + '.png'), out = path.join(dir, name + (how === 'jp2' ? '.jp2' : '.jpg'));
  writeFileSync(src, png(w, h, d, ch));
  if (how === 'jp2') sips(['-s', 'format', 'jp2', src, '--out', out]);
  else sips(['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), src, '--out', out]);
  if (how === 'cmyk') sips(['-m', '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc', out, '--out', out]);
  return bare(readFileSync(out));
}
/** Zdejmuje z JPEG dopiski sips (Exif, profil), żeby plik testowy zaczynał od czystego obrazu. Dopiski dodają testy, które ich potrzebują. */
function bare(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) return b;
  const keep = [b.subarray(0, 2)]; let at = 2;
  while (at + 4 <= b.length && b[at] === 0xFF && b[at + 1] !== 0xDA) { const len = b.readUInt16BE(at + 2), m = b[at + 1]; if (!(m >= 0xE1 && m <= 0xED) && m !== 0xEF && m !== 0xFE) keep.push(b.subarray(at, at + 2 + len)); at += 2 + len; }
  keep.push(b.subarray(at));
  return Buffer.concat(keep);
}
/** Ten sam JPEG z dopisanym polem Exif „obrót 90°” (orientacja 6). PDF takiego pola nie słucha. */
export function turned(jpg) {
  const tiff = Buffer.from([0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]), head = Buffer.alloc(4); head[0] = 0xFF; head[1] = 0xE1; head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpg.subarray(0, 2), head, body, jpg.subarray(2)]);
}

const A4 = '[0 0 595 842]';
const text = (lines) => 'BT /F1 14 Tf 60 790 Td 18 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ') + ' ET\n';

/** Raport na trzy strony z każdym rodzajem obrazu, odnośnikiem, zakładkami, polem formularza i danymi opisującymi plik. */
export function report(dir) {
  const p = new Pdf();
  const cat = p.alloc(), pages = p.alloc(), font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const info = p.add('<< /Title (Slim test report) /Author (Ada Przykladowa) /Producer (handytools test) >>');
  const img = (w, h, cs, filter, data, extra = '') => p.add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 ${filter ? '/Filter /' + filter : ''} ${extra} >>`, data);
  // strona 1: duże zdjęcie JPEG (2400×1600 na 6×4 cala = 400 dpi)
  const photoJ = jpeg(dir, 'photo', 2400, 1600, photo(2400, 1600));
  const im1 = img(2400, 1600, '/DeviceRGB', 'DCTDecode', photoJ);
  const thumb = img(60, 85, '/DeviceRGB', 'FlateDecode', deflateSync(photo(60, 85)));
  const c1 = p.add('<< >>', text(['REPORT page 1', 'Zielona herbata i trzy cytryny.', 'A link and a form field are on this page.']) + 'q 432 0 0 288 80 420 cm /Im1 Do Q\n');
  const link = p.add('<< /Type /Annot /Subtype /Link /Rect [60 730 400 750] /Border [0 0 0] /A << /S /URI /URI (https://example.com/slim-link) >> >>');
  const field = p.alloc(), p1 = p.alloc(), p2 = p.alloc(), p3 = p.alloc();
  p.set(field, `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (FIELD-VALUE-ADA) /DA (/F1 12 Tf 0 g) /Rect [60 360 300 384] /P ${p1} 0 R /F 4 >>`);
  p.set(p1, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im1 ${im1} 0 R >> >> /Contents ${c1} 0 R /Annots [${link} 0 R ${field} 0 R] /Thumb ${thumb} 0 R /PieceInfo << /TestApp << /LastModified (D:20261230) /Private (PRIVATE-EDITING-DATA) >> >> >>`);
  // strona 2: zdjęcie bez strat z maską przezroczystości, logo dwa razy (dwa takie same obiekty), obraz w formularzu XObject
  const rgb = photo(1200, 900), maskD = Buffer.alloc(1200 * 900); for (let y = 0; y < 900; y++) for (let x = 0; x < 1200; x++) maskD[y * 1200 + x] = Math.min(255, Math.round(x / 1200 * 255));
  const sm = img(1200, 900, '/DeviceGray', 'FlateDecode', deflateSync(maskD));
  const im2 = img(1200, 900, '/DeviceRGB', 'FlateDecode', deflateSync(rgb), `/SMask ${sm} 0 R`);
  const logoD = deflateSync(flat(600, 200)), lg1 = img(600, 200, '/DeviceRGB', 'FlateDecode', logoD), lg2 = img(600, 200, '/DeviceRGB', 'FlateDecode', logoD);
  const inForm = img(1000, 750, '/DeviceRGB', 'DCTDecode', jpeg(dir, 'inform', 1000, 750, photo(1000, 750)));
  const form = p.add(`<< /Type /XObject /Subtype /Form /BBox [0 0 400 300] /Matrix [0.5 0 0 0.5 0 0] /Resources << /XObject << /ImF ${inForm} 0 R >> >> >>`, 'q 400 0 0 300 0 0 cm /ImF Do Q\n');
  const c2 = p.add('<< >>', text(['REPORT page 2', 'Pictures without loss, a logo twice, a picture in a form.']) + `q 288 0 0 216 60 500 cm /Im2 Do Q\nq 144 0 0 48 60 420 cm /Lg1 Do Q\nq 144 0 0 48 260 420 cm /Lg2 Do Q\nq 1 0 0 1 300 100 cm /Fm1 Do Q\n`);
  p.set(p2, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im2 ${im2} 0 R /Lg1 ${lg1} 0 R /Lg2 ${lg2} 0 R /Fm1 ${form} 0 R >> >> /Contents ${c2} 0 R >>`);
  // strona 3: rodzaje, które mają zostać nietknięte (CMYK, JPEG 2000, 1 bit, paleta), JPEG z polem obrotu i szary skan
  const cmyk = img(800, 600, '/DeviceCMYK', 'DCTDecode', jpeg(dir, 'cmyk', 800, 600, photo(800, 600), 3, 90, 'cmyk'));
  const jpx = p.add('<< /Type /XObject /Subtype /Image /Width 800 /Height 600 /Filter /JPXDecode >>', jpeg(dir, 'jpx', 800, 600, photo(800, 600), 3, 90, 'jp2'));
  const bits = Buffer.alloc(Math.ceil(1240 / 8) * 1754); for (let i = 0; i < bits.length; i++) bits[i] = (i % 155 > 20 && Math.floor(i / 155) % 40 < 18) ? 0x0F : 0xFF;
  const bw = p.add('<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode >>', deflateSync(bits));
  const palD = Buffer.alloc(900 * 600); for (let i = 0; i < palD.length; i++) palD[i] = ((i % 900) >> 6) % 4;
  const pal = p.add('<< /Type /XObject /Subtype /Image /Width 900 /Height 600 /ColorSpace [/Indexed /DeviceRGB 3 <17463AFFDC2E38B0A8FFFFFF>] /BitsPerComponent 8 /Filter /FlateDecode >>', deflateSync(palD));
  const turn = img(1500, 1000, '/DeviceRGB', 'DCTDecode', turned(jpeg(dir, 'turn', 1500, 1000, photo(1500, 1000))));
  const gray = img(1654, 2339, '/DeviceGray', 'DCTDecode', jpeg(dir, 'gray', 1654, 2339, scan(1654, 2339), 1, 90));
  const c3 = p.add('<< >>', text(['REPORT page 3', 'Kinds that stay as they are, and a grey scan.'])
    + 'q 150 0 0 112 60 600 cm /Cm Do Q\nq 150 0 0 112 230 600 cm /Jx Do Q\nq 120 0 0 170 400 560 cm /Bw Do Q\nq 150 0 0 100 60 470 cm /Pal Do Q\nq 216 0 0 144 230 440 cm /Tu Do Q\nq 248 0 0 351 60 60 cm /Gr Do Q\n');
  p.set(p3, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Cm ${cmyk} 0 R /Jx ${jpx} 0 R /Bw ${bw} 0 R /Pal ${pal} 0 R /Tu ${turn} 0 R /Gr ${gray} 0 R >> >> /Contents ${c3} 0 R >>`);
  p.set(pages, `<< /Type /Pages /Kids [${p1} 0 R ${p2} 0 R ${p3} 0 R] /Count 3 >>`);
  const outl = p.alloc(), o1 = p.alloc(), o2 = p.alloc();
  p.set(outl, `<< /Type /Outlines /First ${o1} 0 R /Last ${o2} 0 R /Count 2 >>`);
  p.set(o1, `<< /Title (Start) /Parent ${outl} 0 R /Next ${o2} 0 R /Dest [${p1} 0 R /Fit] >>`);
  p.set(o2, `<< /Title (Kinds of pictures) /Parent ${outl} 0 R /Prev ${o1} 0 R /Dest [${p3} 0 R /Fit] >>`);
  const xmp = p.add('<< /Type /Metadata /Subtype /XML >>', '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Slim test report</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>');
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R /Outlines ${outl} 0 R /Metadata ${xmp} 0 R /AcroForm << /Fields [${field} 0 R] /NeedAppearances true /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 ${font} 0 R >> >> >> >>`);
  const file = p.build({ root: cat, info });
  // ten sam plik „zapisany w miejscu”: nowa treść strony 1 dopisana na końcu, stara zostaje w środku
  const old = new Pdf(); Object.assign(old, { objs: p.objs.slice() });
  old.set(c1, '<< >>', text(['REPORT page 1', 'OLD-SECRET-DRAFT which was replaced later.']) + 'q 432 0 0 288 80 420 cm /Im1 Do Q\n');
  const twice = resave(old.build({ root: cat, info }), c1, '<< >>', p.objs[c1 - 1].data, p.objs.length + 1, cat, info);
  return { file, twice, ids: { im1, im2, sm, lg1, lg2, inForm, cmyk, jpx, bw, pal, turn, gray } };
}

/** Skan: każda strona to jeden duży obraz na całą stronę (300 dpi). */
export function scanned(dir, count, colour = false) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), kids = [];
  const w = 2480, h = 3508, jpgs = [0, 1].map((i) => colour ? jpeg(dir, 'scan' + i, w, h, photo(w, h), 3, 88) : jpeg(dir, 'scan' + i, w, h, scan(w, h), 1, 88));
  for (let i = 0; i < count; i++) {
    // każda strona ma swój obraz: dwa wzory z dopisanym na końcu numerem strony, żeby pliki nie były identyczne
    const data = Buffer.concat([jpgs[i % 2].subarray(0, jpgs[i % 2].length - 2), Buffer.from([0xFF, 0xD9])]);
    const marked = Buffer.concat([data.subarray(0, 2), Buffer.from([0xFF, 0xFE, 0, 6, 0x70, i >> 8, i & 255, 0]), data.subarray(2)]);
    const im = p.add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${colour ? '/DeviceRGB' : '/DeviceGray'} /BitsPerComponent 8 /Filter /DCTDecode >>`, marked);
    const c = p.add('<< >>', 'q 595 0 0 842 0 0 cm /Im Do Q\n');
    kids.push(p.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /XObject << /Im ${im} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  p.set(pages, `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${count} >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R >>`);
  return p.build({ root: cat });
}

/** Mały plik z samym tekstem. `how`: 'signed' dodaje pole z podpisem, 'trap' dodaje pułapki na program. */
export function plain(lines, how = '') {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let res = `/Font << /F1 ${font} 0 R >>`, body = text(lines), extra = '';
  if (how === 'trap') {
    // obraz, który podaje nieprawdziwe, ogromne wymiary; formularz, który rysuje sam siebie; strumień, który po rozpakowaniu ma 300 MB
    const liar = p.add('<< /Type /XObject /Subtype /Image /Width 200000 /Height 200000 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode >>', deflateSync(Buffer.alloc(4000)));
    const loop = p.alloc(); p.set(loop, `<< /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Resources << /XObject << /Me ${loop} 0 R >> >> >>`, 'q /Me Do Q\n');
    const bomb = p.add('<< /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Filter /FlateDecode >>', deflateSync(Buffer.alloc(300e6, 0x20), { level: 9 }));
    const big = p.add('<< /Type /XObject /Subtype /Image /Width 30000 /Height 30000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode >>', deflateSync(Buffer.alloc(4000)));
    const wide = p.add('<< /Type /XObject /Subtype /Image /Width 9000 /Height 9000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode >>', deflateSync(Buffer.alloc(81e6, 0x80), { level: 1 }));
    res += ` /XObject << /Liar ${liar} 0 R /Loop ${loop} 0 R /Bomb ${bomb} 0 R /Big ${big} 0 R /Wide ${wide} 0 R >>`;
    body += 'q 100 0 0 100 60 400 cm /Liar Do Q\n/Loop Do\n/Bomb Do\nq 100 0 0 100 200 400 cm /Big Do Q\nq 100 0 0 100 340 400 cm /Wide Do Q\n' + '((((((((((((((((((((nested) Tj\n';
  }
  const c = p.add('<< >>', body), page = p.alloc();
  if (how === 'signed') {
    const sig = p.add('<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Ada Przykladowa) /ByteRange [0 100 200 300] /Contents <00112233445566778899AABBCCDDEEFF> >>');
    const fld = p.add(`<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /V ${sig} 0 R /Rect [60 600 260 660] /P ${page} 0 R /F 132 >>`);
    extra = ` /AcroForm << /Fields [${fld} 0 R] /SigFlags 3 >>`;
    p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << ${res} >> /Contents ${c} 0 R /Annots [${fld} 0 R] >>`);
  } else p.set(page, `<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << ${res} >> /Contents ${c} 0 R >>`);
  p.set(pages, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R${extra} >>`);
  return p.build({ root: cat });
}

/** Plik „nieposprzątany”: treść stron niespakowana, a to samo zdjęcie zapisane osobno na każdej stronie. */
export function loose(count = 30) {
  const p = new Pdf(), cat = p.alloc(), pages = p.alloc(), font = p.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'), kids = [];
  const pic = deflateSync(photo(400, 300));
  for (let i = 0; i < count; i++) {
    const im = p.add('<< /Type /XObject /Subtype /Image /Width 400 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode >>', pic);
    const lines = []; for (let k = 0; k < 40; k++) lines.push(`LOOSE page ${i + 1} line ${k + 1}: zielona herbata, trzy cytryny i kompot`);
    const c = p.add('<< >>', text(lines) + 'q 96 0 0 72 60 40 cm /Im Do Q\n');
    kids.push(p.add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox ${A4} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im ${im} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  p.set(pages, `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${count} >>`);
  p.set(cat, `<< /Type /Catalog /Pages ${pages} 0 R >>`);
  return p.build({ root: cat });
}
