/* ---------------------------------------------------------------------------
   The outer structure of a JPEG file: a row of parts ("segments"), each with a two-byte mark.
   Read by this file's own code, after the JPEG standard (ITU-T T.81) and the JFIF and Exif descriptions.
   The picture itself is never decoded here. Parts are only listed, kept or left out.
   --------------------------------------------------------------------------- */

/** The parts of a JPEG file before the picture data: [{ mark, from, to }] (`from` points at 0xFF, `to` is one past the end).
 *  Also where the picture data starts and where the picture ends (the end mark included). Returns null when this is not a JPEG. */
function jpegParts(b) {
  if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
  var at = 2, parts = [];
  while (at + 4 <= b.length) {
    if (b[at] !== 0xFF) return null;
    var mark = b[at + 1];
    if (mark === 0xFF) { at++; continue; }                                  // filling bytes
    if (mark === 0xD9) return { parts: parts, scan: at, end: at + 2 };      // a picture without data
    var len = (b[at + 2] << 8) | b[at + 3];
    if (len < 2 || at + 2 + len > b.length) return null;
    if (mark === 0xDA) {
      // the picture data runs to the end mark; inside it 0xFF is always followed by 0x00 or a restart mark
      var p = at + 2 + len, end = -1;
      while (p + 1 < b.length) {
        if (b[p] !== 0xFF) { p++; continue; }
        var m = b[p + 1];
        if (m === 0xD9) { end = p + 2; break; }
        if (m === 0x00 || m === 0xFF || (m >= 0xD0 && m <= 0xD7)) { p += m === 0xFF ? 1 : 2; continue; }
        // another part between two scans of a progressive picture
        var l2 = (b[p + 2] << 8) | b[p + 3];
        if (l2 < 2) return null;
        p += 2 + l2;
      }
      return { parts: parts, scan: at, end: end < 0 ? b.length : end, cut: end < 0 };
    }
    parts.push({ mark: mark, from: at, to: at + 2 + len });
    at += 2 + len;
  }
  return null;
}

/** Size, number of colour channels and bits of a JPEG picture, read from its frame header. */
function jpegFrame(b, parts) {
  for (var i = 0; i < parts.length; i++) {
    var m = parts[i].mark, at = parts[i].from;
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { bits: b[at + 4], h: (b[at + 5] << 8) | b[at + 6], w: (b[at + 7] << 8) | b[at + 8], channels: b[at + 9], kind: m };
  }
  return null;
}

/** Does the part start with these letters (right after its length)? */
function jpegTag(b, part, text) {
  if (part.to - part.from < 4 + text.length) return false;
  for (var i = 0; i < text.length; i++) if (b[part.from + 4 + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** The same JPEG with only the parts for which `keep(part)` says yes, plus the untouched picture data.
 *  `extra` are new parts. They go right after the start mark, or after the JFIF header when the file has one, because that header has to come first. */
function jpegKeep(b, j, keep, extra) {
  var out = [b.subarray(0, 2)], total = 2, placed = !(extra && extra.length);
  var place = function () { placed = true; extra.forEach(function (x) { out.push(x); total += x.length; }); };
  j.parts.forEach(function (p) {
    if (!placed && p.mark !== 0xE0) place();
    if (keep(p)) { var s = b.subarray(p.from, p.to); out.push(s); total += s.length; }
  });
  if (!placed) place();
  var rest = b.subarray(j.scan, j.end); out.push(rest); total += rest.length;
  var all = new Uint8Array(total), at = 0;
  out.forEach(function (s) { all.set(s, at); at += s.length; });
  return all;
}
