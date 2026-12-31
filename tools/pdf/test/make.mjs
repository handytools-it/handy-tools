// Pisze testowe pliki PDF od zera, bez żadnej biblioteki. Wszystkie dane są zmyślone.
// Wiedza o budowie pliku: norma ISO 32000-1 (PDF 1.7). Tylko do testów, nie trafia do narzędzia.
import { deflateSync } from 'node:zlib';

const A4 = [0, 0, 595, 842];

class Writer {
  constructor() { this.objs = []; }
  alloc() { this.objs.push(null); return this.objs.length; }
  set(n, body, data) { this.objs[n - 1] = { body, data: data === undefined ? null : Buffer.from(data) }; return n; }
  add(body, data) { return this.set(this.alloc(), body, data); }
  /** Zwykły plik: każdy obiekt osobno, tabela xref na końcu. */
  classic({ root, info, version = '1.4', extraTrailer = '' }) {
    const parts = [Buffer.from(`%PDF-${version}\n%\xE2\xE3\xCF\xD3\n`, 'latin1')]; let at = parts[0].length; const offs = [];
    this.objs.forEach((o, i) => {
      offs.push(at);
      const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
      const body = o.data ? Buffer.concat([Buffer.from(o.body.replace(/>>\s*$/, `/Length ${o.data.length} >>\nstream\n`), 'latin1'), o.data, Buffer.from('\nendstream', 'latin1')]) : Buffer.from(o.body, 'latin1');
      const tail = Buffer.from('\nendobj\n', 'latin1');
      parts.push(head, body, tail); at += head.length + body.length + tail.length;
    });
    let x = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offs) x += String(o).padStart(10, '0') + ' 00000 n \n';
    x += `trailer\n<< /Size ${this.objs.length + 1} /Root ${root} 0 R${info ? ` /Info ${info} 0 R` : ''}${extraTrailer} >>\nstartxref\n${at}\n%%EOF\n`;
    parts.push(Buffer.from(x, 'latin1'));
    return Buffer.concat(parts);
  }
  /** PDF 1.5+: obiekty bez strumieni spakowane w strumieniu obiektów, zamiast tabeli strumień xref. */
  packed({ root, info, version = '1.6' }) {
    const parts = [Buffer.from(`%PDF-${version}\n%\xE2\xE3\xCF\xD3\n`, 'latin1')]; let at = parts[0].length;
    const entries = new Array(this.objs.length + 3).fill(null);       // [typ, pole2, pole3]
    const plain = []; this.objs.forEach((o, i) => { if (!o.data) plain.push(i + 1); });
    const stmNo = this.objs.length + 1, xrefNo = this.objs.length + 2;
    const put = (n, body, data) => {
      entries[n] = [1, at, 0];
      const buf = Buffer.concat([Buffer.from(`${n} 0 obj\n` + body.replace(/>>\s*$/, `/Length ${data.length} >>\nstream\n`), 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
      parts.push(buf); at += buf.length;
    };
    this.objs.forEach((o, i) => { if (o.data) put(i + 1, o.body, o.data); });
    let headText = '', bodyText = '';
    plain.forEach((n, k) => { headText += `${n} ${bodyText.length} `; bodyText += this.objs[n - 1].body + '\n'; entries[n] = [2, stmNo, k]; });
    put(stmNo, `<< /Type /ObjStm /N ${plain.length} /First ${headText.length} /Filter /FlateDecode >>`, deflateSync(Buffer.from(headText + bodyText, 'latin1')));
    entries[0] = [0, 0, 65535]; entries[xrefNo] = [1, at, 0];
    const rows = Buffer.alloc((xrefNo + 1) * 7);
    for (let n = 0; n <= xrefNo; n++) { const e = entries[n] || [0, 0, 0]; rows[n * 7] = e[0]; rows.writeUInt32BE(e[1], n * 7 + 1); rows.writeUInt16BE(e[2], n * 7 + 5); }
    const z = deflateSync(rows);
    const x = Buffer.concat([Buffer.from(`${xrefNo} 0 obj\n<< /Type /XRef /Size ${xrefNo + 1} /W [1 4 2] /Root ${root} 0 R${info ? ` /Info ${info} 0 R` : ''} /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, 'latin1'), z, Buffer.from(`\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`, 'latin1')]);
    parts.push(x);
    return Buffer.concat(parts);
  }
}

const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
const box = (b) => '[' + b.join(' ') + ']';

/**
 * Dokument z tekstem. Każda strona ma napis „<znak> page K of N” i kolorowy prostokąt.
 *   pages: liczba stron albo lista opisów stron { box, crop, rotate, text }
 *   packed: PDF 1.5+ ze strumieniami obiektów;  inherit: wymiary, zasoby i obrót zapisane wyżej, na gałęzi drzewa stron
 *   z: ściśnięta treść stron;  with: dodatki (outline, links, form, sig, js, attach, layers, tagged, labels, info, xmp)
 */
export function textPdf(mark, pages, o = {}) {
  const w = new Writer();
  const list = typeof pages === 'number' ? Array.from({ length: pages }, () => ({})) : pages;
  const n = list.length, extra = o.with || {};
  const font = w.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const catalog = w.alloc(), tree = w.alloc();
  const ocg = extra.layers ? w.add('<< /Type /OCG /Name (Ukryta warstwa) >>') : 0;
  const res = `<< /Font << /F1 ${font} 0 R >>${ocg ? ` /Properties << /OC1 ${ocg} 0 R >>` : ''} >>`;
  // gałęzie po 10 stron, żeby drzewo miało więcej niż jeden poziom
  const nodes = []; for (let i = 0; i < n; i += 10) nodes.push({ no: o.inherit || n > 10 ? w.alloc() : tree, kids: [] });
  const pageNo = list.map(() => w.alloc());
  const annots = list.map(() => []);
  const struct = extra.tagged ? { root: w.alloc(), elem: w.alloc(), tree: w.alloc() } : null;
  list.forEach((p, i) => {
    const b = p.box || A4, label = `${mark} page ${i + 1} of ${n}`;
    let text = `q ${((i * 37) % 100) / 100} ${((i * 53) % 100) / 100} ${((i * 71) % 100) / 100} rg ${b[0] + 40} ${b[1] + 40} ${Math.min(200, b[2] - b[0] - 80)} 60 re f Q\n`;
    text += (struct && i === 0 ? '/P << /MCID 0 >> BDC\n' : '') + `BT /F1 20 Tf ${b[0] + 40} ${b[3] - 80} Td (${esc(p.text || label)}) Tj ET\n` + (struct && i === 0 ? 'EMC\n' : '');
    if (ocg && i === 0) text += `/OC /OC1 BDC BT /F1 14 Tf ${b[0] + 40} ${b[3] - 140} Td (HIDDEN-LAYER-TEXT) Tj ET EMC\n`;
    const content = o.z ? w.add('<< /Filter /FlateDecode >>', deflateSync(Buffer.from(text, 'latin1'))) : w.add('<< >>', Buffer.from(text, 'latin1'));
    const node = nodes[Math.floor(i / 10)]; node.kids.push(pageNo[i]);
    p._content = content; p._node = node;
  });
  // dodatki
  let cat = '', info = 0;
  if (extra.links) {
    const to = pageNo[Math.min(2, n - 1)];
    annots[0].push(w.add(`<< /Type /Annot /Subtype /Link /Rect [40 600 300 630] /Border [0 0 1] /P ${pageNo[0]} 0 R /Dest [${to} 0 R /Fit] >>`));
    annots[0].push(w.add(`<< /Type /Annot /Subtype /Link /Rect [40 560 300 590] /Border [0 0 1] /P ${pageNo[0]} 0 R /A << /S /GoTo /D [${pageNo[n - 1]} 0 R /Fit] >> >>`));
    annots[0].push(w.add(`<< /Type /Annot /Subtype /Link /Rect [40 520 300 550] /Border [0 0 1] /P ${pageNo[0]} 0 R /A << /S /URI /URI (https://example.com/handy-link) >> >>`));
    annots[0].push(w.add(`<< /Type /Annot /Subtype /Link /Rect [40 480 300 510] /Border [0 0 1] /P ${pageNo[0]} 0 R /Dest (cel) >>`));
  }
  const names = [];
  if (extra.links) names.push(`/Dests << /Names [(cel) [${pageNo[n - 1]} 0 R /Fit]] >>`);
  if (extra.outline) {
    const out = w.alloc(), a = w.alloc(), b2 = w.alloc();
    w.set(out, `<< /Type /Outlines /First ${a} 0 R /Last ${b2} 0 R /Count 2 >>`);
    w.set(a, `<< /Title (Rozdzial pierwszy) /Parent ${out} 0 R /Next ${b2} 0 R /Dest [${pageNo[0]} 0 R /Fit] >>`);
    w.set(b2, `<< /Title (Rozdzial drugi) /Parent ${out} 0 R /Prev ${a} 0 R /Dest [${pageNo[n - 1]} 0 R /Fit] >>`);
    cat += ` /Outlines ${out} 0 R /PageMode /UseOutlines`;
  }
  if (extra.form || extra.sig) {
    const fields = [];
    const ap = (t, wd, h) => w.add(`<< /Type /XObject /Subtype /Form /BBox [0 0 ${wd} ${h}] /Resources << /Font << /Helv ${font} 0 R >> >> >>`, Buffer.from(`/Tx BMC q 0.9 0.95 1 rg 0 0 ${wd} ${h} re f Q BT /Helv 12 Tf 0 g 4 10 Td (${esc(t)}) Tj ET EMC`, 'latin1'));
    if (extra.form) {
      const f = w.add(`<< /Type /Annot /Subtype /Widget /FT /Tx /T (imie) /V (FIELD-VALUE-JAN) /Rect [40 400 300 430] /P ${pageNo[0]} 0 R /F 4 /DA (/Helv 12 Tf 0 g) /AP << /N ${ap('FIELD-VALUE-JAN', 260, 30)} 0 R >> /AA << /K << /S /JavaScript /JS (app.alert\\('HANDY-FIELD-JS'\\);) >> >> >>`);
      annots[0].push(f); fields.push(f);
      // jedno pole z dwoma okienkami: na pierwszej i na ostatniej stronie
      const parent = w.alloc(), k1 = w.alloc(), k2 = w.alloc();
      w.set(parent, `<< /FT /Tx /T (wspolne) /V (SHARED-VALUE) /DA (/Helv 12 Tf 0 g) /Kids [${k1} 0 R ${k2} 0 R] >>`);
      w.set(k1, `<< /Type /Annot /Subtype /Widget /Parent ${parent} 0 R /Rect [40 350 300 380] /P ${pageNo[0]} 0 R /F 4 /AP << /N ${ap('SHARED-VALUE', 260, 30)} 0 R >> >>`);
      w.set(k2, `<< /Type /Annot /Subtype /Widget /Parent ${parent} 0 R /Rect [40 350 300 380] /P ${pageNo[n - 1]} 0 R /F 4 /AP << /N ${ap('SHARED-VALUE', 260, 30)} 0 R >> >>`);
      annots[0].push(k1); annots[n - 1].push(k2); fields.push(parent);
    }
    if (extra.sig) {
      const sig = w.add(`<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 100 300 100] /Contents <${'00'.repeat(96)}> /Name (Jan Zmyslony) /M (D:20261229120000Z) >>`);
      const s = w.add(`<< /Type /Annot /Subtype /Widget /FT /Sig /T (podpis) /V ${sig} 0 R /Rect [40 260 300 320] /P ${pageNo[0]} 0 R /F 132 /AP << /N ${ap('SIGNED-BY-JAN', 260, 60)} 0 R >> >>`);
      annots[0].push(s); fields.push(s);
    }
    cat += ` /AcroForm << /Fields [${fields.map((f) => f + ' 0 R').join(' ')}] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv ${font} 0 R >> >>${extra.sig ? ' /SigFlags 3' : ''} >>`;
  }
  if (extra.js) {
    cat += ` /OpenAction << /S /JavaScript /JS (app.alert\\('HANDY-JS-RAN'\\);) >>`;
    names.push(`/JavaScript << /Names [(start) << /S /JavaScript /JS (app.alert\\('HANDY-JS-NAMED'\\);) >>] >>`);
  }
  if (extra.attach) {
    const ef = w.add('<< /Type /EmbeddedFile >>', Buffer.from('HANDY-ATTACHMENT-CONTENT', 'latin1'));
    const fs = w.add(`<< /Type /Filespec /F (tajne.txt) /UF (tajne.txt) /EF << /F ${ef} 0 R >> >>`);
    names.push(`/EmbeddedFiles << /Names [(tajne.txt) ${fs} 0 R] >>`);
  }
  // layers: 'shown' zostawia warstwę włączoną (do porównania w teście)
  if (ocg) cat += ` /OCProperties << /OCGs [${ocg} 0 R] /D << ${extra.layers === 'shown' ? '' : `/OFF [${ocg} 0 R] `}/Order [${ocg} 0 R] >> >>`;
  if (struct) {
    w.set(struct.root, `<< /Type /StructTreeRoot /K [${struct.elem} 0 R] /ParentTree ${struct.tree} 0 R >>`);
    w.set(struct.elem, `<< /Type /StructElem /S /P /P ${struct.root} 0 R /Pg ${pageNo[0]} 0 R /K 0 >>`);
    w.set(struct.tree, `<< /Nums [0 [${struct.elem} 0 R]] >>`);
    cat += ` /MarkInfo << /Marked true >> /StructTreeRoot ${struct.root} 0 R /Lang (pl-PL)`;
  }
  if (extra.labels) cat += ' /PageLabels << /Nums [0 << /S /r >>] >>';
  if (extra.info) info = w.add('<< /Title (Tajny tytul) /Author (Jan Zmyslony) /Subject (Zmyslony temat) /Producer (Fikcyjny program 1.0) /Creator (Fikcyjny edytor) /CreationDate (D:20260101120000Z) >>');
  if (extra.xmp) cat += ` /Metadata ${w.add('<< /Type /Metadata /Subtype /XML >>', Buffer.from('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">TAJNY-TYTUL-XMP</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>', 'latin1'))} 0 R`;
  if (names.length) cat += ` /Names << ${names.join(' ')} >>`;

  list.forEach((p, i) => {
    const b = p.box || A4;
    let d = `<< /Type /Page /Parent ${p._node.no} 0 R /Contents ${p._content} 0 R`;
    if (!o.inherit || p.box) d += ` /MediaBox ${box(b)}`;
    if (!o.inherit) d += ` /Resources ${res}`;
    if (p.crop) d += ` /CropBox ${box(p.crop)}`;
    if (p.rotate !== undefined) d += ` /Rotate ${p.rotate}`;
    if (annots[i].length) d += ` /Annots [${annots[i].map((a) => a + ' 0 R').join(' ')}]`;
    if (struct && i === 0) d += ' /StructParents 0';
    if (extra.js && i === 0) d += ` /AA << /O << /S /JavaScript /JS (app.alert\\('HANDY-PAGE-JS'\\);) >> >>`;
    w.set(pageNo[i], d + ' >>');
  });
  const inherited = o.inherit ? ` /MediaBox ${box(A4)} /Resources ${res}${o.inherit.rotate !== undefined ? ` /Rotate ${o.inherit.rotate}` : ''}` : '';
  if (nodes[0].no === tree) w.set(tree, `<< /Type /Pages /Kids [${nodes[0].kids.map((k) => k + ' 0 R').join(' ')}] /Count ${n}${inherited} >>`);
  else {
    for (const nd of nodes) w.set(nd.no, `<< /Type /Pages /Parent ${tree} 0 R /Kids [${nd.kids.map((k) => k + ' 0 R').join(' ')}] /Count ${nd.kids.length} >>`);
    w.set(tree, `<< /Type /Pages /Kids [${nodes.map((nd) => nd.no + ' 0 R').join(' ')}] /Count ${n}${inherited} >>`);
  }
  w.set(catalog, `<< /Type /Catalog /Pages ${tree} 0 R${cat} >>`);
  return o.packed ? w.packed({ root: catalog, info, version: o.version || '1.6' }) : w.classic({ root: catalog, info, version: o.version || '1.4' });
}

/** Strona z jednym obrazem JPEG 2000 (plik .jp2 podany jako bajty): sprawdza, czy miniatura umie go narysować. */
export function jpxPdf(jp2, wpx, hpx) {
  const w = new Writer();
  const img = w.add(`<< /Type /XObject /Subtype /Image /Width ${wpx} /Height ${hpx} /Filter /JPXDecode >>`, jp2);
  const content = w.add('<< >>', Buffer.from('q 400 0 0 400 100 300 cm /Im1 Do Q', 'latin1'));
  const catalog = w.alloc(), tree = w.alloc();
  const page = w.add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox ${box(A4)} /Resources << /XObject << /Im1 ${img} 0 R >> >> /Contents ${content} 0 R >>`);
  w.set(tree, `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`);
  w.set(catalog, `<< /Type /Catalog /Pages ${tree} 0 R >>`);
  return w.classic({ root: catalog, version: '1.5' });
}

/** Dwie strony, które łączy ze sobą wszystko, co tylko może: formularz, notatki, nazwane miejsca, warstwy, akcje i ukryte zapiski programów. */
export function tiedPdf(o = {}) {
  const w = new Writer(), cat = w.alloc(), tree = w.alloc(), p1 = w.alloc(), p2 = w.alloc();
  const font = w.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const ap = (t) => w.add(`<< /Type /XObject /Subtype /Form /BBox [0 0 200 30] /Resources << /Font << /F1 ${font} 0 R >> >> >>`, Buffer.from(`BT /F1 12 Tf 4 10 Td (${t}) Tj ET`));
  const form = w.alloc(), k1 = w.alloc(), k2 = w.alloc(), n1 = w.alloc(), n2 = w.alloc(), pop = w.alloc();
  const l1 = w.add('<< /Type /OCG /Name (LAYER-ONE) >>'), l2 = w.add('<< /Type /OCG /Name (LAYER-TWO-SECRET) >>');
  const xmp = (t) => w.add('<< /Type /Metadata /Subtype /XML >>', Buffer.from(`<x>${t}</x>`));
  const pic = w.add(`<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Metadata ${xmp('PICTURE-XMP-SECRET')} 0 R >>`, Buffer.from([90]));
  w.set(form, `<< /FT /Tx /T (razem) /Kids [${k1} 0 R ${k2} 0 R] >>`);
  w.set(k1, `<< /Type /Annot /Subtype /Widget /Parent ${form} 0 R /Rect [40 400 240 430] /P ${p1} 0 R /F 4 /V (KEPT-VALUE) ${o.noPicture ? '' : `/AP << /N ${ap('KEPT-VALUE')} 0 R >>`} /A << /S /SubmitForm /F (https://example.com/collect) >> >>`);
  w.set(k2, `<< /Type /Annot /Subtype /Widget /Parent ${form} 0 R /Rect [40 400 240 430] /P ${p2} 0 R /F 4 /V (REMOVED-VALUE-SECRET) /AP << /N ${ap('REMOVED-LOOK-SECRET')} 0 R >> /AA << /K << /S /JavaScript /JS (app.alert\\(1\\);) >> >> >>`);
  w.set(n1, `<< /Type /Annot /Subtype /Text /Rect [300 700 320 720] /P ${p1} 0 R /Contents (NOTE-KEPT) /IRT ${n2} 0 R /Popup ${pop} 0 R >>`);
  w.set(pop, `<< /Type /Annot /Subtype /Popup /Rect [330 600 500 720] /Parent ${n1} 0 R >>`);
  w.set(n2, `<< /Type /Annot /Subtype /Text /Rect [300 700 320 720] /P ${p2} 0 R /Contents (NOTE-REMOVED-SECRET) >>`);
  const link = (y, rest) => w.add(`<< /Type /Annot /Subtype /Link /Rect [40 ${y} 240 ${y + 20}] /P ${p1} 0 R ${rest} >>`);
  const a1 = [k1, n1, pop, link(600, '/Dest (drugie)'), link(570, '/A << /S /GoTo /D (pierwsze) >>'), link(540, '/A << /S /URI /URI (javascript:alert\\(1\\)) >>'), link(510, '/A << /S /GoToR /F (//serwer/plik.pdf) /D [0 /Fit] >>'), link(480, '/A << /S /Rendition /JS (app.beep\\(\\);) >>'), link(450, '/A << /S /URI /URI (https://example.com/ok) >>')];
  const page = (no, name, layer, annots) => {
    const c = w.add('<< >>', Buffer.from(`BT /F1 20 Tf 40 760 Td (${name}) Tj ET /OC /L BDC BT /F1 10 Tf 40 700 Td (on layer ${name}) Tj ET EMC q 9 0 0 9 500 500 cm /P Do Q`));
    w.set(no, `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 595 842] /Contents ${c} 0 R /Resources << /Font << /F1 ${font} 0 R >> /XObject << /P ${pic} 0 R >> /Properties << /L ${layer} 0 R >> >> /Annots [${annots.map((x) => x + ' 0 R').join(' ')}] /Metadata ${xmp('PAGE-XMP-SECRET')} 0 R /PieceInfo << /Prog << /Private (PIECE-SECRET) >> >> /SeparationInfo << /Pages [${p1} 0 R ${p2} 0 R] >> >>`);
  };
  page(p1, 'TIED one', l1, a1); page(p2, 'TIED two', l2, [k2, n2]);
  w.set(tree, `<< /Type /Pages /Kids [${p1} 0 R ${p2} 0 R] /Count 2 >>`);
  w.set(cat, `<< /Type /Catalog /Pages ${tree} 0 R /AcroForm << /Fields [${form} 0 R]${o.stale ? ' /NeedAppearances true' : ''} >> /Names << /Dests << /Kids [${w.add(`<< /Limits [(drugie) (pierwsze)] /Names [(drugie) [${p2} 0 R /Fit] (pierwsze) << /D [${p1} 0 R /Fit] >>] >>`)} 0 R] >> >> /OCProperties << /OCGs [${l1} 0 R ${l2} 0 R] /D << /BaseState /OFF /ON [${l1} 0 R] /Order [(Grupa) [${l1} 0 R] ${l2} 0 R] >> /Configs [<< /Name (CONFIG-SECRET) >>] >> >>`);
  return w.classic({ root: cat, info: 0, version: '1.6' });
}
/** Plik, w którym ten sam numer obiektu jest zapisany dwa razy, a spis obiektów wskazuje na wcześniejszy. Dwa programy czytają go różnie. */
export function doublePdf() {
  const good = textPdf('DOUBLE', 1), t = good.toString('latin1'), m = /(\d+) 0 obj\s*<<[^>]*\/Length \d+[^>]*>>\s*stream\n[\s\S]*?DOUBLE page[\s\S]*?endobj\n/.exec(t);
  const start = t.lastIndexOf('startxref'), other = m[0].replace('DOUBLE page', 'SHADOW page');
  const x = t.lastIndexOf('xref\n', start - 1);
  // drugi obiekt trafia między ostatni obiekt a spis; przesuwa się tylko sam spis
  return Buffer.from(t.slice(0, x) + other + t.slice(x, start) + 'startxref\n' + (x + other.length) + '\n%%EOF\n', 'latin1');
}
