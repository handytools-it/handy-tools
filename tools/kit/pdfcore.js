/* ---------------------------------------------------------------------------
   What the tools that rewrite a PDF share: opening a file with pdf-lib, unpacking a stream,
   throwing away what nothing points to any more, taking off signatures that the rewriting breaks,
   and writing the file out. Written for this project on the low level of pdf-lib,
   after the public description of the PDF format (ISO 32000-1).
   --------------------------------------------------------------------------- */

function N(s) { return PDFLib.PDFName.of(s); }
/** A value of a dictionary, with a reference followed to the object it points to. */
function look(dict, key) { try { return dict instanceof PDFLib.PDFDict ? dict.lookup(N(key)) : undefined; } catch (e) { return undefined; } }
function nameOf(x) { return x instanceof PDFLib.PDFName ? x.asString().slice(1) : ''; }
function numOf(x, or) { return x instanceof PDFLib.PDFNumber ? x.asNumber() : or; }
function isStream(x) { return x instanceof PDFLib.PDFRawStream; }
function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }

/** Do these letters stand anywhere in the file as they are? */
function pdfHas(bytes, word) {
  var w = []; for (var k = 0; k < word.length; k++) w.push(word.charCodeAt(k));
  outer: for (var i = 0; i + w.length <= bytes.length; i++) {
    if (bytes[i] !== w[0]) continue;
    for (var j = 1; j < w.length; j++) if (bytes[i + j] !== w[j]) continue outer;
    return true;
  }
  return false;
}

/** Opens a PDF for rewriting. Codes of errors: 'locked' (needs a password), 'broken'. */
async function pdfOpen(bytes) {
  var doc;
  try { doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); }
  catch (e) { throw zerr(e instanceof PDFLib.EncryptedPDFError || pdfHas(bytes, '/Encrypt') ? 'locked' : 'broken'); }
  if (!(doc.catalog instanceof PDFLib.PDFDict)) throw zerr('broken');
  try { doc.getPages(); } catch (e) { throw zerr('broken'); }
  return doc;
}

/** The names of the filters of a stream, in order. */
function filtersOf(dict) {
  var f = look(dict, 'Filter');
  if (f instanceof PDFLib.PDFName) return [nameOf(f)];
  if (f instanceof PDFLib.PDFArray) { var out = []; for (var i = 0; i < f.size(); i++) out.push(nameOf(f.lookup(i))); return out; }
  return [];
}
function parmsOf(dict, i) {
  var p = look(dict, 'DecodeParms');
  if (p instanceof PDFLib.PDFArray) { try { p = p.lookup(i); } catch (e) { p = null; } }
  return p instanceof PDFLib.PDFDict ? p : null;
}

/** Takes back the "predictor" that some programs apply to rows of numbers before packing them. Returns null when the form is not known. */
function unpredict(data, parms) {
  var pred = numOf(look(parms, 'Predictor'), 1);
  if (pred < 2) return data;
  var colors = numOf(look(parms, 'Colors'), 1), bits = numOf(look(parms, 'BitsPerComponent'), 8), cols = numOf(look(parms, 'Columns'), 1);
  if (!(colors >= 1 && colors <= 32 && cols >= 1 && cols < 1e7) || [1, 2, 4, 8, 16].indexOf(bits) < 0) return null;
  var bpp = Math.max(1, (colors * bits) >> 3), row = Math.ceil(colors * bits * cols / 8), r, i;
  if (pred === 2) {
    if (bits !== 8) return null;
    for (r = 0; (r + 1) * row <= data.length; r++) for (i = r * row + bpp; i < (r + 1) * row; i++) data[i] = (data[i] + data[i - bpp]) & 255;
    return data;
  }
  if (pred < 10 || pred > 15) return null;
  var rows = Math.floor(data.length / (row + 1)), out = new Uint8Array(rows * row);
  for (r = 0; r < rows; r++) {
    var tag = data[r * (row + 1)], from = r * (row + 1) + 1, to = r * row, up = to - row;
    for (i = 0; i < row; i++) {
      var x = data[from + i], a = i >= bpp ? out[to + i - bpp] : 0, b = r ? out[up + i] : 0, c = r && i >= bpp ? out[up + i - bpp] : 0;
      if (tag === 1) x += a;
      else if (tag === 2) x += b;
      else if (tag === 3) x += (a + b) >> 1;
      else if (tag === 4) { var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (tag !== 0) return null;
      out[to + i] = x & 255;
    }
  }
  return out;
}

/** The unpacked contents of a stream. Only the packings that keep every byte are opened here (not pictures packed as JPEG and the like):
 *  those give null. `most` is the biggest size that is still unpacked. */
async function pdfUnpack(stream, most) {
  var names = filtersOf(stream.dict), data = stream.contents;
  for (var i = 0; i < names.length; i++) {
    var n = names[i];
    if (n === 'FlateDecode' || n === 'Fl') {
      try { data = await pump('deflate', false, data, most); }
      catch (e) {
        if (e.code === 'bomb' || e.code === 'old') throw e;
        // a stream cut short or with a wrong checksum: the reader inside pdf-lib is more forgiving
        try { var d2 = PDFLib.PDFDict.withContext(stream.dict.context); d2.set(N('Filter'), N('FlateDecode')); data = PDFLib.decodePDFRawStream({ dict: d2, contents: data }).decode(); if (most && data.length > most) throw zerr('bomb'); }
        catch (e2) { throw zerr(e2 && e2.code === 'bomb' ? 'bomb' : 'broken'); }
      }
    } else if (n === 'LZWDecode' || n === 'ASCII85Decode' || n === 'ASCIIHexDecode' || n === 'RunLengthDecode') {
      try { var d = PDFLib.PDFDict.withContext(stream.dict.context); d.set(N('Filter'), N(n)); var pp = parmsOf(stream.dict, i); if (pp) d.set(N('DecodeParms'), pp); data = PDFLib.decodePDFRawStream({ dict: d, contents: data }).decode(); }
      catch (e3) { throw zerr('broken'); }
      if (most && data.length > most) throw zerr('bomb');
    } else return null;
    if (n === 'FlateDecode' || n === 'Fl' || n === 'LZWDecode') { var parms = parmsOf(stream.dict, i); if (parms) { data = unpredict(data, parms); if (!data) return null; } }
  }
  return data;
}

/** Walks through everything that can be reached from the given starting points and calls `see(ref, object)` once for each object. */
function pdfWalk(doc, starts, see) {
  var seen = {}, stack = starts.slice(), ctx = doc.context;
  while (stack.length) {
    var x = stack.pop();
    if (x instanceof PDFLib.PDFRef) {
      if (seen[x.tag]) continue;
      seen[x.tag] = true;
      var o = ctx.lookup(x);
      if (o === undefined) continue;
      if (see) see(x, o);
      stack.push(o);
    } else if (x instanceof PDFLib.PDFDict) { var v = x.values(); for (var i = 0; i < v.length; i++) stack.push(v[i]); }
    else if (x instanceof PDFLib.PDFArray) { for (var k = 0; k < x.size(); k++) stack.push(x.get(k)); }
    else if (x instanceof PDFLib.PDFStream) stack.push(x.dict);
  }
  return seen;
}
function pdfStarts(doc) { var t = doc.context.trailerInfo; return [t.Root, t.Info, t.ID].filter(Boolean); }

/** Throws away every object that nothing points to: leftovers of earlier saves, removed pages, replaced pictures. Returns how many went. */
function pdfSweep(doc) {
  var seen = pdfWalk(doc, pdfStarts(doc), null), gone = 0;
  doc.context.enumerateIndirectObjects().forEach(function (pair) { if (!seen[pair[0].tag]) { doc.context.delete(pair[0]); gone++; } });
  return gone;
}

/** Electronic signatures in the file. Rewriting a file breaks them, so they are taken off and the user is told. Returns how many there were. */
function pdfUnsign(doc) {
  var n = 0;
  doc.context.enumerateIndirectObjects().forEach(function (pair) {
    var d = pair[1];
    if (!(d instanceof PDFLib.PDFDict)) return;
    if (nameOf(look(d, 'FT')) === 'Sig' && d.has(N('V'))) { d.delete(N('V')); n++; }
  });
  if (doc.catalog.has(N('Perms'))) { doc.catalog.delete(N('Perms')); n = n || 1; }
  var form = look(doc.catalog, 'AcroForm');
  if (n && form instanceof PDFLib.PDFDict) form.delete(N('SigFlags'));
  return n;
}
/** Is the file signed? Looked up without changing anything. */
function pdfSigned(doc) {
  var n = 0;
  doc.context.enumerateIndirectObjects().forEach(function (pair) { var d = pair[1]; if (d instanceof PDFLib.PDFDict && nameOf(look(d, 'FT')) === 'Sig' && d.has(N('V'))) n++; });
  return n + (doc.catalog.has(N('Perms')) && !n ? 1 : 0);
}

/** How many times the file was saved "in place": each such save adds a new end to the file and leaves the old state inside. */
function pdfSaves(bytes) {
  var n = 0, word = [0x73, 0x74, 0x61, 0x72, 0x74, 0x78, 0x72, 0x65, 0x66];      // "startxref"
  outer: for (var i = 0; i + 9 <= bytes.length; i++) {
    if (bytes[i] !== 0x73) continue;
    for (var k = 1; k < 9; k++) if (bytes[i + k] !== word[k]) continue outer;
    n++; i += 8;
  }
  // a file prepared for reading over a network ("linearized") has two such ends from the start
  var head = ''; for (var h = 0; h < Math.min(bytes.length, 1024); h++) head += String.fromCharCode(bytes[h]);
  if (/\/Linearized\b/.test(head) && n > 1) n--;
  return Math.max(1, n);
}

/** Writes the document out as a new file, with the small objects packed together. */
async function pdfWrite(doc) {
  return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: 400 });
}
