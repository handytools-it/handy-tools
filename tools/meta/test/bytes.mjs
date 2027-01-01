// Exercise the actual readers and writers in Node, without a DOM or a browser.
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from './make.mjs';

export async function byteTests() {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const c = vm.createContext({ console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Blob, CompressionStream, DecompressionStream, setTimeout,
    navigator: { userAgent: '', language: 'en' }, window: {}, document: {}, ICONS: {}, L: (a) => a, lang: 'en' });
  for (const p of ['../../pdf/vendor/pdf-lib.js', '../../kit/zip.js', '../../kit/jpeg.js', '../../kit/pdfcore.js']) vm.runInContext(read(p), c);
  vm.runInContext(read('../src/meta.js').split('\nwindow.addEventListener')[0], c);
  // Browser file reads produce Uint8Array; Buffer.slice has different semantics.
  for (const name of ['exifRead', 'jpegRead', 'pngRead', 'webpRead', 'pdfRead', 'officeRead']) {
    const fn = c[name]; c[name] = (bytes) => fn(new Uint8Array(bytes));
  }
  let checks = 0;
  const ok = (v, label) => { assert.ok(v, label); checks++; };
  const buf = (v) => Buffer.from(v);
  const same = (a, b, label) => ok(buf(a).equals(buf(b)), label);
  const ops = (entries, canon, action, val = '') => {
    const o = Object.fromEntries(['exif', 'xmp', 'iptc', 'jpeg_com', 'jpeg_ext', 'png_text', 'png_time', 'pdf_info', 'ooxml_core', 'ooxml_app', 'ooxml_custom', 'odf_meta', 'odf_kw', 'odf_template', 'odf_stat', 'odf_user'].map((k) => [k, []]));
    entries.filter((e) => e.canon === canon).forEach((e) => o[e.store].push({ ...e, action, val }));
    return o;
  };
  const unchanged = (before, after) => {
    for (const [nm, tag] of [['IFD0', 0x0112], ['Exif', 0x927C], ['Interop', 1]]) {
      const a = before.ifds[nm].byTag[tag], b = after.ifds[nm].byTag[tag];
      same(a.data, b.data, `${nm}: surviving value`);
      if (tag === 0x927C) ok(a.pos === b.pos, 'MakerNote offset');
    }
    const thumb = (p) => { const d = p.ifds.IFD1.byTag; const at = c.exifReadU32(d[0x201].data, p.le, 0), n = c.exifReadU32(d[0x202].data, p.le, 0); return p.tiff.subarray(at, at + n); };
    same(thumb(before), thumb(after), 'thumbnail including its own EXIF unchanged');
  };
  for (const le of [true, false]) {
    for (const value of ['Q', 'Qv', 'Ewa', 'Ewaz', 'Ewa Nowak']) for (const action of ['del', 'set']) {
      const source = M.eraseExif(le, value), p = c.exifRead(source);
      const out = c.exifApply(p, [{ action, ifd: 'IFD0', tag: 0x013B, val: 'New' }]);
      ok(!buf(out).includes(Buffer.from(value + '\0')), `${le}/${value}/${action}: old bytes absent`);
      ok(buf(out).subarray(p.ifds.IFD0.off, p.ifds.IFD0.off + p.ifds.IFD0.tableLen).every((x) => x === 0), 'whole abandoned table zero');
      const after = c.exifRead(out); unchanged(p, after);
      ok(action === 'del' ? !after.ifds.IFD0.byTag[0x13B] : buf(after.ifds.IFD0.byTag[0x13B].data).toString() === 'New\0', 'author result');
      same(source, M.eraseExif(le, value), 'input unchanged');
      for (const fmt of ['jpeg', 'png', 'webp']) {
        const input = M.eraseImage(fmt, source), r = await c[fmt + 'Read'](input);
        const saved = c[fmt + 'Write'](r.ctx, ops(r.entries, 'author', action, 'New'));
        ok(!buf(saved).includes(Buffer.from(value + '\0')), `${fmt}: old bytes absent`);
        const next = await c[fmt + 'Read'](saved); unchanged(r.ctx.exif, next.ctx.exif);
        if (fmt === 'jpeg') same(input.subarray(r.ctx.j.scan), saved.subarray(next.ctx.j.scan), 'JPEG scan');
        else {
          const chunks = (r) => r.ctx.chunks.list.filter((x) => ['IDAT', 'VP8 '].includes(x.type)).map((x) => buf(r.ctx.bytes.subarray(x.data, x.data + x.len)));
          same(Buffer.concat(chunks(r)), Buffer.concat(chunks(next)), `${fmt}: image payload`);
          if (fmt === 'png') ok(next.ctx.chunks.list.every((x) => c.crc32(saved.subarray(x.from + 4, x.to - 4)) === c.u32be(saved, x.to - 4)), 'PNG CRCs');
        }
      }
    }
    for (const tag of [0x9990, 0x9991, 0x9992]) for (const action of ['del', 'set']) {
      const p = c.exifRead(M.eraseExif(le)), old = p.ifds.IFD0.byTag[tag];
      const out = c.exifApply(p, [{ action, ifd: 'IFD0', tag, exifType: old.type, val: '8' }]);
      ok(!buf(out).includes(buf(old.raw4)), 'inline numeric storage absent'); unchanged(p, c.exifRead(out));
    }
    for (const action of ['del', 'set']) {
      const p = c.exifRead(M.eraseExif(le));
      const out = c.exifApply(p, [{ action, special: 'gps', val: '-23.123456, -42.654321' }]);
      for (const tag of [2, 4]) ok(!buf(out).includes(buf(p.ifds.GPS.byTag[tag].data)), 'old GPS rationals absent');
      ok(buf(out).subarray(p.ifds.GPS.off, p.ifds.GPS.off + p.ifds.GPS.tableLen).every((x) => x === 0), 'old GPS table zero');
      unchanged(p, c.exifRead(out));
    }
    // A block that is nearly full: the changes go into the places they set free.
    for (const action of ['del', 'set']) {
      const src = M.eraseExif(le, 'Ewa Nowak'), q = c.exifRead(src), limit = q.tiff.length + 8;
      const tight = c.exifApply(q, [{ action, ifd: 'IFD0', tag: 0x013B, val: 'New Name' }], limit);
      ok(tight.length <= limit, `${action}: fits into a full block`); unchanged(q, c.exifRead(tight));
      const now = c.exifRead(tight).ifds.IFD0.byTag[0x13B];
      ok(action === 'del' ? !now : buf(now.data).toString() === 'New Name\0', 'full block: author result');
      ok(!buf(tight).includes('Ewa Nowak'), 'full block: old bytes absent');
    }
    assert.throws(() => { const q = c.exifRead(M.eraseExif(le)); c.exifApply(q, [{ action: 'set', ifd: 'IFD0', tag: 0x013B, val: 'x'.repeat(5000) }], q.tiff.length + 8); }); checks++;
    // Remove the entire thumbnail, including its embedded metadata, and the final Interop entry.
    const p = c.exifRead(M.eraseExif(le)), thumb = c.exifEntries(p).find((e) => e.special === 'thumbnail');
    const out = c.exifApply(p, [{ ...thumb, action: 'del' }, { action: 'del', ifd: 'Interop', tag: 1 }]);
    ok(!buf(out).includes('Thumbnail-Ewa-Only'), 'removed thumbnail bytes absent');
    ok(!buf(out).includes(Buffer.from('R98\0')), 'empty Interop table erased');
    // A surviving value shares just the prefix of a removed external value.
    const shared = M.buildExif(le, { main: [[0x13B, 2, 'SHARE-OLD-TAIL'], [0x9999, 2, 'other']] });
    let sp = c.exifRead(shared), a = sp.ifds.IFD0.byTag[0x13B], b = sp.ifds.IFD0.byTag[0x9999];
    c.exifWriteU32(shared, le, b.entryOff + 8, a.pos); c.exifWriteU32(shared, le, b.entryOff + 4, 5);
    sp = c.exifRead(shared);
    const so = c.exifApply(sp, [{ action: 'del', ifd: 'IFD0', tag: 0x13B }]);
    same(c.exifRead(so).ifds.IFD0.byTag[0x9999].data, Buffer.from('SHARE'), 'shared prefix preserved');
    ok(!buf(so).includes('OLD-TAIL'), 'unshared suffix erased');
    // An external value may even point into a table being replaced.
    const alias = M.buildExif(le, { main: [[0x13B, 2, 'Ewa'], [0x9999, 7, Buffer.alloc(8, 77)]] });
    let ap = c.exifRead(alias); a = ap.ifds.IFD0.byTag[0x13B]; b = ap.ifds.IFD0.byTag[0x9999];
    c.exifWriteU32(alias, le, b.entryOff + 8, a.entryOff + 4);
    ap = c.exifRead(alias);
    const ao = c.exifApply(ap, [{ action: 'set', ifd: 'IFD0', tag: 0x13B, val: 'New' }]);
    same(c.exifRead(ao).ifds.IFD0.byTag[0x9999].data, ap.ifds.IFD0.byTag[0x9999].data, 'live alias into old table preserved');
    for (const action of ['set', 'del']) {
      const dup = M.buildExif(le, { main: [[0x112, 3, [1]], [0x13B, 2, 'Ewa'], [0x13B, 2, 'Duplicate-Ewa']] });
      const dp = c.exifRead(dup), result = c.exifApply(dp, [{ action, ifd: 'IFD0', tag: 0x13B, val: 'New' }]);
      ok(!buf(result).includes('Ewa'), 'all duplicate tag values erased');
      const rep = c.exifApply(c.exifRead(result), [{ action: 'set', ifd: 'IFD0', tag: 0x13B, val: 'Next' }]);
      ok(!buf(rep).includes('New'), 'second save erases first replacement');
    }
    for (const width of [1, 2, 3, 4]) {
      const bytes = Buffer.from([0xF3, 0xE7, 0xD6, 0xC5].slice(0, width));
      const p = c.exifRead(M.buildExif(le, { main: [[0x112, 3, [1]], [0x9999, 7, bytes]] }));
      const result = c.exifApply(p, [{ action: 'del', ifd: 'IFD0', tag: 0x9999 }]);
      ok(!buf(result).includes(bytes), `${width} inline bytes erased`);
    }
    // Unedited SubIFD data aliases the removed author's allocation.
    const sub = M.buildExif(le, { main: [[0x13B, 2, 'SHARED-SUBIFD'], [0x14A, 4, [0]]] });
    let subp = c.exifRead(sub);
    const extra = M.dirForAlias(le, subp.ifds.IFD0.byTag[0x13B].pos, 14);
    c.exifWriteU32(sub, le, subp.ifds.IFD0.byTag[0x14A].entryOff + 8, sub.length);
    const subSource = Buffer.concat([sub, extra]); subp = c.exifRead(subSource);
    const subOut = c.exifApply(subp, [{ action: 'del', ifd: 'IFD0', tag: 0x13B }]);
    same(subOut.subarray(sub.length, sub.length + extra.length), extra, 'SubIFD table preserved');
    ok(buf(subOut).includes('SHARED-SUBIFD'), 'SubIFD live external data preserved');
    // Small faults of real photos: a thumbnail past the end, an unknown type, a next-IFD out of the file. The author still goes and the copy is still written.
    const odd = M.eraseExif(le); let op = c.exifRead(odd);
    c.exifWriteU32(odd, le, op.ifds.IFD1.byTag[0x202].entryOff + 8, 0x7fffffff);
    c.exifWriteU16(odd, le, op.ifds.IFD0.byTag[0x9990].entryOff + 2, 99);
    c.exifWriteU32(odd, le, op.ifds.IFD1.off + op.ifds.IFD1.tableLen - 4, 0x7ffffff0);
    op = c.exifRead(odd);
    const oo = c.exifApply(op, [{ action: 'del', ifd: 'IFD0', tag: 0x13B }]);
    ok(!buf(oo).includes(Buffer.from('Ewa\0')) && !c.exifRead(oo).ifds.IFD0.byTag[0x13B], 'faulty photo: author removed'); same(c.exifRead(oo).ifds.Exif.byTag[0x927C].data, op.ifds.Exif.byTag[0x927C].data, 'faulty photo: the rest kept');
    // A next-IFD after IFD1 must remain reachable when IFD1 is resized.
    const chain = M.eraseExif(le), cp = c.exifRead(chain), d1 = cp.ifds.IFD1;
    c.exifWriteU32(chain, le, d1.off + d1.tableLen - 4, chain.length);
    const tail = M.dirForAlias(le, cp.ifds.Exif.byTag[0x927C].pos, cp.ifds.Exif.byTag[0x927C].len);
    const chainOut = c.exifApply(c.exifRead(Buffer.concat([chain, tail])), [{ action: 'del', ifd: 'IFD1', tag: 0x103 }]);
    ok(c.exifRead(chainOut).ifds.IFD1.next === chain.length, 'IFD1 next link retained');
    same(chainOut.subarray(chain.length, chain.length + tail.length), tail, 'further IFD unchanged');
  }
  for (const property of ['title','description']) for (const language of ['x-default','pl']) {
    const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:' + property + '><rdf:Alt><rdf:li xml:lang="' + language + '">Dom</rdf:li><rdf:li xml:lang="en">House</rdf:li><rdf:li xml:lang="de">Haus</rdf:li></rdf:Alt></dc:' + property + '></rdf:Description></rdf:RDF></x:xmpmeta>';
    const before = c.xmpRead(xml, false), entry = before.entries.find((e) => e.xmpLocal === property);
    ok(entry.val === 'Dom', 'XMP shows the first language');
    const out = c.xmpApply(before, [{...entry, action:'set', val:'Domek'}]);
    const after = c.xmpRead(new TextDecoder().decode(out), false), changed = after.entries.find((e) => e.xmpLocal === property);
    const items = c.xmlEls(changed.container);
    ok(changed.val === 'Domek' && items.length === 3 && c.xmlAttr(items[0], 'xml:lang') === language, 'XMP edits the shown language with its attributes');
    ok(c.xmlText(items[1]) === 'House' && c.xmlAttr(items[1], 'xml:lang') === 'en' && c.xmlText(items[2]) === 'Haus' && c.xmlAttr(items[2], 'xml:lang') === 'de', 'XMP keeps other languages');
    const deleted = c.xmpApply(after, [{...changed, action:'del'}]);
    ok(deleted === null || !new TextDecoder().decode(deleted).includes('House'), 'XMP deletes the whole Alt property');
    ok(before.entries.find((e) => e.xmpLocal === property).val === 'Dom', 'XMP input unchanged');
  }
  for (const action of ['set', 'del']) {
    const jr = c.jpegRead(M.eraseJpegMetadata());
    const jo = ops(jr.entries, 'author', action, 'New');
    jo.jpeg_com = jr.entries.filter((e) => e.store === 'jpeg_com').map((e) => ({ ...e, action, val: 'New comment' }));
    const jpg = c.jpegWrite(jr.ctx, jo);
    ok(!buf(jpg).includes('Erase-Author') && !buf(jpg).includes('Erase-JPEG-Comment'), 'JPEG EXIF/XMP/IPTC/COM old values absent');
    const jafter = c.jpegRead(jpg);
    same(jr.ctx.bytes.subarray(jr.ctx.j.scan), jpg.subarray(jafter.ctx.j.scan), 'JPEG metadata edits preserve scan');
    const x = c.xmpRead(M.buildXmp({ author: 'Erase-XMP-Ewa' }).toString(), false);
    const out = c.xmpApply(x, ops(x.entries, 'author', action, 'New').xmp);
    ok(!buf(out).includes('Erase-XMP-Ewa'), 'XMP replacement has no old author'); ok(buf(out).includes('NEST-707'), 'XMP nested value preserved');
    const ip = c.iptcRead(M.buildIptc('Erase-IPTC-Ewa'));
    const io = c.iptcApply(ip, ops(ip.entries, 'author', action, 'New').iptc);
    ok(!buf(io).includes('Erase-IPTC-Ewa'), 'IPTC replacement has no old author'); ok(buf(io).includes('UnknownIptc-55'), 'IPTC unknown value preserved');
    const png = await c.pngRead(M.pngs().full);
    const po = c.pngWrite(png.ctx, ops(png.entries, 'comment', action, 'New'));
    const pn = await c.pngRead(po);
    ok(!pn.entries.some((e) => e.val.includes('Zipped note')), 'compressed PNG text replaced');
    for (const make of [M.docx, M.xlsx, M.pptx, () => M.odf(), () => M.odf('application/vnd.oasis.opendocument.spreadsheet'), () => M.odf('application/vnd.oasis.opendocument.presentation')]) {
      const r = await c.officeRead(make());
      const saved = await c.officeWrite(r.ctx, ops(r.entries, 'subject', action, 'New'));
      const old = r.entries.find((e) => e.canon === 'subject').val;
      for (const en of c.zipList(saved)) {
        const bytes = await c.zipBytes(saved, en);
        ok(!buf(bytes).includes(old), 'Office/ODF old subject absent from unpacked parts');
        if (!['meta.xml', 'docProps/core.xml'].includes(en.name)) same(bytes, await c.zipBytes(r.ctx.zip.bytes, r.ctx.zip.by[en.name]), 'untouched ZIP part');
      }
    }
    for (const shared of [false, true]) {
      const source = M.historyPdf(shared), r = await c.pdfRead(source);
      const saved = await c.pdfWriteFile(r.ctx, ops(r.entries, 'author', action, 'New'));
      const doc = await c.pdfOpen(saved), before = await c.pdfOpen(source);
      // Inspect decoded object streams too: compression must not hide a regression.
      let all = '';
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        all += obj.toString();
        if (c.isStream(obj)) { const data = await c.pdfUnpack(obj, 8e6); if (data) all += buf(data).toString(); }
      }
      ok(!all.includes('Current-Ewa-XMP'), 'current PDF XMP removed');
      ok(all.includes('Historical-Ewa-XMP') === shared, 'historical PDF XMP only survives a live reference');
      ok(all.includes('Indirect-Ewa-Old') === shared, 'indirect Info value only survives a live reference');
      same(c.look(doc.getPages()[0].node, 'Contents').contents, c.look(before.getPages()[0].node, 'Contents').contents, 'PDF page content preserved');
      ok(c.pdfSaves(saved) === 1, 'PDF rewritten without incremental history');
    }
  }
  console.log(`Byte regressions: ${checks} checks passed (Node).`);
  return c;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await byteTests();
