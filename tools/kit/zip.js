/* ---------------------------------------------------------------------------
   ZIP archives, read and written by this file's own code. Office documents (DOCX, XLSX, PPTX, ODT…)
   are ZIP archives too. The format: PKWARE APPNOTE.TXT; CRC-32 as in ISO 3309.
   Packing and unpacking (the "deflate" method) is done by the browser itself
   (CompressionStream and DecompressionStream), so there is no library here.

   A file from a stranger can lie about itself. So: nothing is unpacked before it is needed,
   every unpacking has an upper limit and stops when the limit is passed, and the list of files
   is checked against the real size of the archive.
   --------------------------------------------------------------------------- */

var ZIP_MOST = { files: 20000, one: 400e6, total: 800e6 };

/** An error with a short code. The tool turns the code into a sentence. */
function zerr(code) { var e = new Error(code); e.code = code; return e; }

var CRC_TABLE = null;
function crc32(bytes) {
  if (!CRC_TABLE) { CRC_TABLE = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; } }
  var crc = 0xFFFFFFFF;
  for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function u16(b, o) { return b[o] | (b[o + 1] << 8); }
function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
function le(n, bytes) { var a = []; for (var i = 0; i < bytes; i++) a.push((n >>> (8 * i)) & 0xFF); return a; }
function joinBytes(parts, total) { var out = new Uint8Array(total), at = 0; for (var i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; } return out; }

/** Sends bytes through one of the browser's own packers or unpackers. Stops with an error when more than `most` bytes come out. */
async function pump(kind, pack, bytes, most, expected) {
  if (pack && most === 0) most = undefined; // existing packers use zero for no cap; unpacking always has a cap
  if (!pack) most = Math.min(most == null ? ZIP_MOST.one : most, ZIP_MOST.one);
  var stream;
  try { stream = pack ? new CompressionStream(kind) : new DecompressionStream(kind); } catch (e) { throw zerr('old'); }
  var quiet = function () {};
  var w = stream.writable.getWriter();
  w.write(bytes).catch(quiet); w.close().catch(quiet);
  var r = stream.readable.getReader(), parts = [], n = 0;
  try {
    for (;;) {
      var c = await r.read();
      if (c.done) break;
      n += c.value.length;
      if ((most != null && n > most) || (expected != null && n > expected)) {
        r.cancel().catch(quiet);
        throw zerr(most != null && n > most ? 'bomb' : 'broken');
      }
      parts.push(c.value);
    }
  } catch (e) { if (e && e.code) throw e; throw zerr('broken'); }
  return parts.length === 1 ? parts[0] : joinBytes(parts, n);
}

/** The list of files in an archive, read from the table at its end. Nothing is unpacked here. */
function zipList(bytes) {
  var end = -1;
  for (var i = bytes.length - 22; i >= 0 && i >= bytes.length - 66000; i--) if (bytes[i] === 0x50 && bytes[i + 1] === 0x4B && bytes[i + 2] === 5 && bytes[i + 3] === 6) { end = i; break; }
  if (end < 0) throw zerr('broken');
  var count = u16(bytes, end + 10), size = u32(bytes, end + 12), at = u32(bytes, end + 16);
  if (count === 0xFFFF || at === 0xFFFFFFFF || size === 0xFFFFFFFF) throw zerr('big');        // the 64-bit form of ZIP, for archives over 4 GB
  if (count > ZIP_MOST.files) throw zerr('big');
  if (at + size > end) throw zerr('broken');
  var list = [], packed = 0, unpacked = 0, text = new TextDecoder('utf-8', { fatal: true });
  for (var n = 0; n < count; n++) {
    if (at + 46 > end || u32(bytes, at) !== 0x02014b50) throw zerr('broken');
    var e = { flags: u16(bytes, at + 8), method: u16(bytes, at + 10), crc: u32(bytes, at + 16), csize: u32(bytes, at + 20), usize: u32(bytes, at + 24), head: u32(bytes, at + 42) };
    var nl = u16(bytes, at + 28), xl = u16(bytes, at + 30), cl = u16(bytes, at + 32);
    if (at + 46 + nl > end) throw zerr('broken');
    e.nameBytes = bytes.subarray(at + 46, at + 46 + nl);
    try { e.name = text.decode(e.nameBytes); } catch (x) { e.name = ''; for (var k = 0; k < nl; k++) e.name += String.fromCharCode(e.nameBytes[k]); }
    if (e.csize === 0xFFFFFFFF || e.usize === 0xFFFFFFFF || e.head === 0xFFFFFFFF) throw zerr('big');
    if (e.flags & 1) throw zerr('locked');
    packed += e.csize; unpacked += e.usize;
    if (unpacked > ZIP_MOST.total) throw zerr('bomb');
    list.push(e);
    at += 46 + nl + xl + cl;
  }
  // files that overlap each other inside the archive are the mark of a "ZIP bomb"
  if (packed > bytes.length) throw zerr('bomb');
  return list;
}

/** The packed bytes of one file of the archive, exactly as they lie there. */
function zipRaw(bytes, e) {
  var at = e.head;
  if (at + 30 > bytes.length || u32(bytes, at) !== 0x04034b50) throw zerr('broken');
  var from = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
  if (from + e.csize > bytes.length) throw zerr('broken');
  return bytes.subarray(from, from + e.csize);
}

/** One file of the archive, unpacked and checked against its checksum. `most` is the biggest size that is still unpacked. */
async function zipBytes(bytes, e, most) {
  var limit = Math.min(most == null ? ZIP_MOST.one : most, ZIP_MOST.one);
  if (e.usize > limit) throw zerr('bomb');
  var raw = zipRaw(bytes, e), out;
  if (e.method === 0) out = raw;
  else if (e.method === 8) out = await pump('deflate-raw', false, raw, limit, e.usize);
  else throw zerr('kind');
  if (out.length > limit) throw zerr('bomb');
  if (out.length !== e.usize || crc32(out) !== e.crc) throw zerr('broken');
  return out;
}

/** A new archive. Each file is either { name, data } (packed here; `store: true` leaves it unpacked)
 *  or { nameBytes, flags, raw, method, crc, usize } (packed bytes copied from another archive as they are).
 *  `when` is the date written next to every file; without it the oldest date ZIP knows (1 January 1980), which says nothing. */
async function zipMake(files, when) {
  if (files.length > 65000) throw zerr('big');
  var enc = new TextEncoder();
  var time = when ? (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1) : 0;
  var date = when ? ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate() : 0x21;
  var parts = [], central = [], at = 0;
  for (var i = 0; i < files.length; i++) {
    var f = files[i], name, flags, method, crc, usize, body;
    if (f.raw) { name = f.nameBytes; flags = f.flags & 0x0800; method = f.method; crc = f.crc; usize = f.usize; body = f.raw; }
    else {
      name = enc.encode(f.name); flags = /[^\x20-\x7E]/.test(f.name) ? 0x0800 : 0;      // 0x0800: the name is written in UTF-8
      crc = crc32(f.data); usize = f.data.length; method = 0; body = f.data;
      if (!f.store && usize > 0) { var small = await pump('deflate-raw', true, f.data); if (small.length < usize) { method = 8; body = small; } }
    }
    if (at > 0xFFFFFF00 || body.length > 0xFFFFFF00 || usize > 0xFFFFFF00) throw zerr('big');
    var common = [].concat(le(20, 2), le(flags, 2), le(method, 2), le(time, 2), le(date, 2), le(crc, 4), le(body.length, 4), le(usize, 4), le(name.length, 2), le(0, 2));
    var local = new Uint8Array([].concat(le(0x04034b50, 4), common));
    parts.push(local, name, body);
    central.push(new Uint8Array([].concat(le(0x02014b50, 4), le(20, 2), common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(at, 4))), name);
    at += local.length + name.length + body.length;
  }
  var csize = central.reduce(function (s, p) { return s + p.length; }, 0);
  if (at + csize > 0xFFFFFF00) throw zerr('big');
  var end = new Uint8Array([].concat(le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(csize, 4), le(at, 4), le(0, 2)));
  return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
}

/** A file name that every system accepts: no slashes, no characters Windows refuses, not too long. */
function safeName(text, fallback) {
  var t = String(text).normalize('NFC').replace(/[\u0000-\u001F\u007F<>:"\/\\|?*\u202A-\u202E\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  if (t.length > 120) t = t.slice(0, 120).replace(/[ .]+$/, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(t)) t = '_' + t;
  return t || fallback || 'file';
}
/** Gives each name in turn a form that was not used yet: "a.pdf", "a-2.pdf", "a-3.pdf". Capital letters do not make a name different. */
function unique(taken, name) {
  var dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '', out = name;
  var next = '\n' + name.toLowerCase(), n = taken[next] || 2;      // where the search ended last time, so thousands of the same name stay quick
  while (taken[out.toLowerCase()]) out = stem + '-' + (n++) + ext;
  taken[out.toLowerCase()] = true; taken[next] = n;
  return out;
}
