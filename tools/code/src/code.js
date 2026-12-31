/* ---------------------------------------------------------------------------
   Handy Tag.
   Turns a link, a text or Wi-Fi details into a two-dimensional code that phones read.

   The code follows the published standard ISO/IEC 18004 (symbols called "QR Code", Model 2,
   versions 1 to 40, byte mode, four levels of error correction). The encoder below is written
   for this project from the description of the standard. It uses no code from other projects.
   QR Code is a registered trademark of DENSO WAVE INCORPORATED.

   The Wi-Fi text ("WIFI:T:WPA;S:name;P:password;;") is the form most phones understand. It is
   described publicly in the wiki of the ZXing project ("Barcode Contents").
   --------------------------------------------------------------------------- */

/* ---- the standard: numbers ---- */

var LEVELS = ['L', 'M', 'Q', 'H'];
/* How many error correction codewords one block has, for versions 1 to 40 (ISO/IEC 18004, table of error correction characteristics). */
var EC_WORDS = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
};
/* Into how many blocks the codewords are split, for versions 1 to 40 (the same table). */
var BLOCKS = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
};
/* The two bits that name the level inside the format information. */
var LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };

/* ---- arithmetic in the field of 256 elements (polynomial x^8 + x^4 + x^3 + x^2 + 1) ---- */

var EXP = new Uint8Array(510), LOG = new Uint8Array(256);
(function () {
  var x = 1;
  for (var i = 0; i < 255; i++) { EXP[i] = x; EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11D; }
})();
function times(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
/** The polynomial that produces n error correction codewords: (x - 1)(x - a)(x - a^2)..., highest power first, without the leading 1. */
function generator(n) {
  var g = [1];
  for (var i = 0; i < n; i++) {
    var next = new Array(g.length + 1).fill(0);
    for (var j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= times(g[j], EXP[i]); }
    g = next;
  }
  return g.slice(1);
}
/** The error correction codewords of one block: the remainder of dividing the data by the generator. */
function correction(data, gen) {
  var r = new Array(gen.length).fill(0);
  for (var i = 0; i < data.length; i++) {
    var f = data[i] ^ r.shift(); r.push(0);
    if (f) for (var j = 0; j < gen.length; j++) r[j] ^= times(gen[j], f);
  }
  return r;
}

/* ---- the fixed parts of a symbol ---- */

/** Centres of the alignment patterns. They sit at even steps counted from the far edge; the first gap takes what is left. */
function alignment(v) {
  if (v === 1) return [];
  var last = 4 * v + 10, count = Math.floor(v / 7) + 2;
  var step = v === 32 ? 26 : Math.ceil((last - 6) / (count - 1) / 2) * 2;      // version 32 is the one place where the standard does not follow the rule
  var out = [6];
  for (var i = count - 2; i >= 0; i--) out.push(last - i * step);
  return out;
}
var FRAMES = {};
/** An empty symbol of a version: finder, timing and alignment patterns drawn, places for format and version kept free.
    `fixed` marks the squares that do not carry data. */
function frame(v) {
  if (FRAMES[v]) return FRAMES[v];
  var n = 17 + 4 * v, dark = new Uint8Array(n * n), fixed = new Uint8Array(n * n), i, dx, dy;
  var put = function (x, y, on) { if (x >= 0 && y >= 0 && x < n && y < n) { dark[y * n + x] = on ? 1 : 0; fixed[y * n + x] = 1; } };
  // three finder patterns, each with its light border
  [[3, 3], [n - 4, 3], [3, n - 4]].forEach(function (c) {
    for (dy = -4; dy <= 4; dy++) for (dx = -4; dx <= 4; dx++) { var d = Math.max(Math.abs(dx), Math.abs(dy)); put(c[0] + dx, c[1] + dy, d !== 2 && d !== 4); }
  });
  // timing: a dotted line between the finders
  for (i = 8; i < n - 8; i++) { put(i, 6, i % 2 === 0); put(6, i, i % 2 === 0); }
  // alignment patterns, except where a finder already is
  var at = alignment(v), far = at[at.length - 1];
  at.forEach(function (ax) { at.forEach(function (ay) {
    if ((ax === 6 && ay === 6) || (ax === 6 && ay === far) || (ax === far && ay === 6)) return;
    for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) put(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }); });
  // room for the format information (filled in later) and the one square that is always dark
  for (i = 0; i <= 8; i++) { if (!fixed[i * n + 8]) put(8, i, false); if (!fixed[8 * n + i]) put(i, 8, false); }
  for (i = 0; i < 8; i++) { put(n - 1 - i, 8, false); put(8, n - 1 - i, false); }
  put(8, n - 8, true);
  // room for the version information, from version 7 up
  if (v >= 7) for (i = 0; i < 18; i++) { put(n - 11 + i % 3, Math.floor(i / 3), false); put(Math.floor(i / 3), n - 11 + i % 3, false); }
  var free = 0; for (i = 0; i < n * n; i++) if (!fixed[i]) free++;
  return (FRAMES[v] = { n: n, dark: dark, fixed: fixed, words: Math.floor(free / 8) });
}
/** How many bytes of text fit into a version at a level. */
function room(v, level) {
  var dataWords = frame(v).words - EC_WORDS[level][v - 1] * BLOCKS[level][v - 1];
  return Math.floor((dataWords * 8 - 4 - (v < 10 ? 8 : 16)) / 8);
}
var MOST = room(40, 'L');

/** Should the square in column x, row y be flipped under mask pattern m? */
function flips(m, x, y) {
  switch (m) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return x * y % 2 + x * y % 3 === 0;
    case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
    default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
  }
}
/** Writes the format information: level and mask, guarded by a BCH (15, 5) code, in two places. */
function putFormat(dark, n, level, mask) {
  var data = (LEVEL_BITS[level] << 3) | mask, rem = data, i;
  for (i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  var bits = ((data << 10) | rem) ^ 0x5412;
  var bit = function (k) { return (bits >> k) & 1; };
  var set = function (x, y, k) { dark[y * n + x] = bit(k); };
  for (i = 0; i <= 5; i++) set(8, i, i);
  set(8, 7, 6); set(8, 8, 7); set(7, 8, 8);
  for (i = 9; i < 15; i++) set(14 - i, 8, i);
  for (i = 0; i < 8; i++) set(n - 1 - i, 8, i);
  for (i = 8; i < 15; i++) set(8, n - 15 + i, i);
}
/** Writes the version number, guarded by a BCH (18, 6) code, in two places. Only from version 7 up. */
function putVersion(dark, n, v) {
  if (v < 7) return;
  var rem = v, i;
  for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
  var bits = (v << 12) | rem;
  for (i = 0; i < 18; i++) {
    var b = (bits >> i) & 1, a = n - 11 + i % 3, c = Math.floor(i / 3);
    dark[c * n + a] = b; dark[a * n + c] = b;
  }
}
/** How hard a symbol is to read: the four penalty rules of the standard. The mask with the lowest sum wins. */
function penalty(dark, n) {
  var sum = 0, x, y, run, colour, total = 0;
  var line = function (get) {
    // rule 1: five or more squares of one colour in a row; rule 3: a stretch that looks like a finder pattern
    var history = 0;
    run = 0; colour = -1;
    for (var k = 0; k < n; k++) {
      var c = get(k);
      if (c === colour) run++; else { if (run >= 5) sum += run - 2; colour = c; run = 1; }
      history = ((history << 1) | c) & 0x7FF;
      if (k >= 10 && (history === 0x5D0 || history === 0x05D)) sum += 40;      // 10111010000 or 00001011101
    }
    if (run >= 5) sum += run - 2;
  };
  for (y = 0; y < n; y++) line(function (k) { return dark[y * n + k]; });
  for (x = 0; x < n; x++) line(function (k) { return dark[k * n + x]; });
  // rule 2: blocks of two by two squares of one colour
  for (y = 0; y < n - 1; y++) for (x = 0; x < n - 1; x++) { var c = dark[y * n + x]; if (c === dark[y * n + x + 1] && c === dark[(y + 1) * n + x] && c === dark[(y + 1) * n + x + 1]) sum += 3; }
  // rule 4: far from half dark, half light
  for (x = 0; x < n * n; x++) total += dark[x];
  sum += Math.floor(Math.abs(total * 100 / (n * n) - 50) / 5) * 10;
  return sum;
}

/** Makes the symbol for the given bytes. Returns { v, n, dark } or null when the bytes do not fit even into version 40. */
function symbol(bytes, level) {
  var v = 1;
  while (v <= 40 && room(v, level) < bytes.length) v++;
  if (v > 40) return null;
  var f = frame(v), n = f.n, ec = EC_WORDS[level][v - 1], blocks = BLOCKS[level][v - 1], dataWords = f.words - ec * blocks, i, j;
  // the data: mode (byte), length, the bytes, an end mark, then filling up to the full number of codewords
  var bits = [];
  var push = function (value, length) { for (var k = length - 1; k >= 0; k--) bits.push((value >> k) & 1); };
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16);
  for (i = 0; i < bytes.length; i++) push(bytes[i], 8);
  push(0, Math.min(4, dataWords * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  var data = [];
  for (i = 0; i < bits.length; i += 8) { var w = 0; for (j = 0; j < 8; j++) w = (w << 1) | bits[i + j]; data.push(w); }
  for (i = 0; data.length < dataWords; i++) data.push(i % 2 ? 0x11 : 0xEC);
  // split into blocks (the short ones first), give each its error correction, then deal them out like cards
  var short = Math.floor(dataWords / blocks), longOnes = dataWords % blocks, gen = generator(ec), parts = [], at = 0;
  for (i = 0; i < blocks; i++) { var len = short + (i >= blocks - longOnes ? 1 : 0), d = data.slice(at, at + len); at += len; parts.push({ d: d, e: correction(d, gen) }); }
  var words = [];
  for (i = 0; i <= short; i++) parts.forEach(function (p) { if (i < p.d.length) words.push(p.d[i]); });
  for (i = 0; i < ec; i++) parts.forEach(function (p) { words.push(p.e[i]); });
  // lay the bits in a zigzag from the bottom right corner, two columns at a time, skipping the fixed squares
  var base = new Uint8Array(f.dark), k = 0, up = true, total = words.length * 8;
  for (var right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;                               // the column of the timing line is not used
    for (i = 0; i < n; i++) {
      var y = up ? n - 1 - i : i;
      for (j = 0; j < 2; j++) {
        var x = right - j;
        if (f.fixed[y * n + x]) continue;
        base[y * n + x] = k < total ? (words[k >> 3] >> (7 - (k & 7))) & 1 : 0;
        k++;
      }
    }
    up = !up;
  }
  putVersion(base, n, v);
  // try the eight masks and keep the one that is easiest to read
  var best = null, bestScore = Infinity;
  for (var m = 0; m < 8; m++) {
    var t = new Uint8Array(base);
    for (i = 0; i < n * n; i++) if (!f.fixed[i] && flips(m, i % n, Math.floor(i / n))) t[i] ^= 1;
    putFormat(t, n, level, m);
    var score = penalty(t, n);
    if (score < bestScore) { bestScore = score; best = t; }
  }
  return { v: v, n: n, dark: best };
}

/* ---- pictures of the symbol ---- */

var QUIET = 4;       // the light border the standard asks for, in squares
/** Draws the symbol on a canvas, black on white, each square `scale` pixels wide. */
function paint(canvas, s, scale) {
  var side = (s.n + 2 * QUIET) * scale;
  canvas.width = side; canvas.height = side;
  var c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, side, side);
  c.fillStyle = '#000';
  for (var y = 0; y < s.n; y++) for (var x = 0; x < s.n; x++) if (s.dark[y * s.n + x]) c.fillRect((x + QUIET) * scale, (y + QUIET) * scale, scale, scale);
}
/** The symbol as an SVG drawing: one white square and one black path made of rows of squares. It holds no text. */
function drawing(s) {
  var side = s.n + 2 * QUIET, d = '';
  for (var y = 0; y < s.n; y++) for (var x = 0; x < s.n; x++) {
    if (!s.dark[y * s.n + x]) continue;
    var from = x; while (x + 1 < s.n && s.dark[y * s.n + x + 1]) x++;
    d += 'M' + (from + QUIET) + ' ' + (y + QUIET) + 'h' + (x - from + 1) + 'v1h-' + (x - from + 1) + 'z';
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + side + ' ' + side + '" width="' + side * 8 + '" height="' + side * 8 + '" shape-rendering="crispEdges">'
    + '<rect width="' + side + '" height="' + side + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>\n';
}

/* ---- what goes into the code ---- */

/* Everything the tool knows. It lives only in memory. */
var S = { kind: 'text', text: '', ssid: '', pass: '', open: false, hidden: false, level: 'M' };
var ui = {};
var now = null;      // the symbol on the screen, or null

/** Signs with a special meaning in the Wi-Fi text get a backslash in front. */
function esc(t) { return t.replace(/([\\;,":])/g, '\\$1'); }
/** The text that goes into the code, or a reason why there is none yet. */
function content() {
  if (S.kind === 'text') {
    var t = S.text.trim();
    return t ? { text: t } : { wait: L('Type a link or some text. The code appears here.', 'Wpisz link albo tekst. Kod pojawi się tutaj.') };
  }
  var name = S.ssid;
  if (!name.trim()) return { wait: L('Type the name of the network. The code appears here.', 'Wpisz nazwę sieci. Kod pojawi się tutaj.') };
  if (new TextEncoder().encode(name).length > 32) return { bad: L('A network name is 32 bytes long at most. This one is longer.', 'Nazwa sieci ma najwyżej 32 bajty. Ta jest dłuższa.') };
  if (S.open) return { text: 'WIFI:T:nopass;S:' + esc(name) + ';' + (S.hidden ? 'H:true;' : '') + ';' };
  if (!S.pass) return { wait: L('Type the password of the network. The code appears here.', 'Wpisz hasło do sieci. Kod pojawi się tutaj.') };
  var many = new TextEncoder().encode(S.pass).length;
  if (S.pass.length < 8) return { wait: L('A Wi-Fi password has at least 8 characters. This one has ' + S.pass.length + ' so far.', 'Hasło do Wi-Fi ma co najmniej 8 znaków. To ma na razie ' + S.pass.length + '.') };
  if (many > 63 && !/^[0-9a-fA-F]{64}$/.test(S.pass))
    return { bad: L('A Wi-Fi password is 63 bytes long at most. This one has ' + many + '. Check it.', 'Hasło do Wi-Fi ma najwyżej 63 bajty. To ma ' + many + '. Sprawdź je.') };
  return { text: 'WIFI:T:WPA;S:' + esc(name) + ';P:' + esc(S.pass) + ';' + (S.hidden ? 'H:true;' : '') + ';' };
}

/** Things in the Wi-Fi details that are allowed, but that some phones or routers trip over. */
function doubts() {
  if (S.kind !== 'wifi') return '';
  if (!S.open && /[^\x20-\x7e]/.test(S.pass)) return L('The password has letters outside the plain Latin alphabet. Some routers and phones refuse them. Try the code before you print it.', 'Hasło ma litery spoza zwykłego alfabetu łacińskiego. Część routerów i telefonów ich nie przyjmuje. Wypróbuj kod przed drukiem.');
  if (/^[0-9a-f]+$/i.test(S.ssid) && S.ssid.length % 2 === 0) return L('The network name is made only of digits and letters A to F. Some older scanning apps misread such a name. Try the code before you print it.', 'Nazwa sieci składa się tylko z cyfr i liter od A do F. Niektóre starsze aplikacje źle ją odczytują. Wypróbuj kod przed drukiem.');
  return '';
}

/** Makes the code again after every change and shows it. */
function refresh() {
  var c = content(), note = '', bad = false;
  now = null;
  if (c.text) {
    var bytes = new TextEncoder().encode(c.text);
    now = symbol(bytes, S.level);
    if (!now) { bad = true; note = L('Too long. A code holds ' + room(40, S.level) + ' bytes at most at this setting, and this is ' + bytes.length + '. Shorten the text or choose a lower damage setting.', 'Za długie. Przy tym ustawieniu kod mieści najwyżej ' + room(40, S.level) + ' bajtów, a to ma ' + bytes.length + '. Skróć tekst albo wybierz niższą odporność.'); }
    else if (now.v > 20) note = L('This is a very dense code (' + now.n + ' by ' + now.n + ' squares). Phones read it only when it is printed large and sharp. A shorter text gives a simpler code.', 'To bardzo gęsty kod (' + now.n + ' na ' + now.n + ' kratek). Telefony odczytają go tylko wtedy, gdy jest duży i ostry. Krótszy tekst da prostszy kod.');
  } else if (c.bad) { bad = true; note = c.bad; }
  if (now && !note) note = doubts();
  ui.pic.hidden = !now; ui.empty.hidden = !!now;
  ui.empty.textContent = now ? '' : (c.wait || L('No code yet.', 'Jeszcze nie ma kodu.'));
  if (now) {
    paint(ui.pic, now, Math.max(2, Math.ceil(640 / (now.n + 2 * QUIET))));
    ui.pic.setAttribute('aria-label', L('The code, ' + now.n + ' by ' + now.n + ' squares', 'Kod, ' + now.n + ' na ' + now.n + ' kratek'));
  }
  ui.facts.textContent = now ? L(now.n + ' × ' + now.n + ' squares. Check it with your phone before you print it.', now.n + ' × ' + now.n + ' kratek. Zanim wydrukujesz, sprawdź kod swoim telefonem.') : '';
  if (ui.note.textContent !== note) ui.note.textContent = note;
  ui.note.className = bad ? 'msg bad' : 'msg';
  ui.png.disabled = !now; ui.svg.disabled = !now;
}
function savePng() {
  if (!now) return;
  // each square at least 8 pixels, the whole picture at least about 1000 pixels wide: enough for print
  var c = document.createElement('canvas');
  paint(c, now, Math.max(8, Math.ceil(1000 / (now.n + 2 * QUIET))));
  // made at once, not later: Safari may refuse to save a file when the click is long gone
  var data = c.toDataURL('image/png').split(',')[1] || '', raw = atob(data), bytes = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  c.width = 0; c.height = 0;
  if (bytes.length) download(new Blob([bytes], { type: 'image/png' }), 'code.png');
  else { ui.note.textContent = L('The browser could not make the PNG picture. Try “Save as SVG”.', 'Przeglądarka nie zrobiła obrazu PNG. Spróbuj „Zapisz jako SVG”.'); ui.note.className = 'msg bad'; }
}
function saveSvg() { if (now) download(new Blob([drawing(now)], { type: 'image/svg+xml' }), 'code.svg'); }

function draw(body) {
  var field = function (id, label, key, more) {
    return el('div', null, el('label', { class: 'lab', for: id, text: label }),
      el('input', Object.assign({ class: 'in', id: id, type: 'text', value: S[key], autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', oninput: function (e) { S[key] = e.target.value; refresh(); } }, more || {})));
  };
  var kind = function (v, label) {
    return el('label', null, el('input', { type: 'radio', name: 'kind', value: v, checked: S.kind === v, onchange: function () { S.kind = v; ui.textBox.hidden = v !== 'text'; ui.wifiBox.hidden = v !== 'wifi'; refresh(); } }), el('span', { text: label }));
  };
  var level = function (v, label) {
    return el('label', null, el('input', { type: 'radio', name: 'level', value: v, checked: S.level === v, onchange: function () { S.level = v; refresh(); } }), el('span', { text: label }));
  };
  ui.passBox = field('pass', L('Password', 'Hasło'), 'pass');
  ui.passBox.hidden = S.open;
  ui.textBox = el('div', { class: 'part', hidden: S.kind !== 'text' },
    el('label', { class: 'lab', for: 'text', text: L('Link or text', 'Link albo tekst') }),
    el('textarea', { class: 'in', id: 'text', rows: '5', value: S.text, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'https://example.com/', oninput: function (e) { S.text = e.target.value; refresh(); } }),
    el('p', { class: 'hint', text: L('The code holds this text, without spaces at the ends. It leads through no service of ours and never runs out.', 'Kod zawiera ten tekst, bez spacji na końcach. Nie prowadzi przez żadną naszą usługę i nigdy nie wygasa.') }));
  ui.wifiBox = el('div', { class: 'part', hidden: S.kind !== 'wifi' },
    field('ssid', L('Network name', 'Nazwa sieci'), 'ssid'),
    ui.passBox,
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: S.open, onchange: function (e) { S.open = e.target.checked; ui.passBox.hidden = S.open; refresh(); } }), el('span', { text: L('The network has no password', 'Sieć nie ma hasła') })),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: S.hidden, onchange: function (e) { S.hidden = e.target.checked; refresh(); } }), el('span', { text: L('The network hides its name', 'Sieć ukrywa swoją nazwę') })),
    el('p', { class: 'hint', text: L('Anyone who sees this code can read the password from it. The password stays in this tab and is not sent anywhere.', 'Każda osoba, która zobaczy ten kod, może odczytać z niego hasło. Hasło zostaje w tej karcie i nie jest nigdzie wysyłane.') }));

  ui.pic = el('canvas', { class: 'pic', role: 'img', hidden: true });
  ui.empty = el('p', { class: 'empty' });
  ui.facts = el('p', { class: 'hint facts' });
  ui.note = el('p', { class: 'msg', role: 'status' });
  ui.png = el('button', { class: 'btn big', type: 'button', onclick: savePng }, icon('save'), L('Save as PNG', 'Zapisz jako PNG'));
  ui.svg = el('button', { class: 'btn quiet', type: 'button', onclick: saveSvg }, icon('save'), L('Save as SVG', 'Zapisz jako SVG'));

  body.appendChild(el('div', { class: 'cols' },
    el('section', { class: 'card what', 'aria-label': L('What goes into the code', 'Co ma być w kodzie') },
      el('fieldset', { class: 'seg' }, el('legend', { class: 'sr', text: L('Kind of code', 'Rodzaj kodu') }), kind('text', L('Link or text', 'Link albo tekst')), kind('wifi', 'Wi-Fi')),
      ui.textBox, ui.wifiBox,
      el('fieldset', { class: 'seg' }, el('legend', { text: L('How much damage the code survives', 'Ile uszkodzeń kod wytrzyma') }),
        level('L', L('about 7%', 'około 7%')), level('M', L('about 15%', 'około 15%')), level('Q', L('about 25%', 'około 25%')), level('H', L('about 30%', 'około 30%'))),
      el('p', { class: 'hint', text: L('Higher: the code still reads when it is dirty or scratched, but it has more squares.', 'Wyżej: kod da się odczytać mimo brudu i zadrapań, ale ma więcej kratek.') })),
    el('section', { class: 'card out', 'aria-label': L('The code', 'Kod') },
      el('div', { class: 'sheet' }, ui.pic, ui.empty),
      ui.facts, ui.note,
      el('div', { class: 'row' }, ui.png, ui.svg),
      el('p', { class: 'hint', text: L('PNG is a picture for messages and documents. SVG stays sharp at any size, for print.', 'PNG to obraz do wiadomości i dokumentów. SVG zostaje ostry w każdym rozmiarze, do druku.') }),
      el('p', { class: 'hint small', text: L('QR Code is a registered trademark of DENSO WAVE INCORPORATED.', 'QR Code jest zastrzeżonym znakiem towarowym DENSO WAVE INCORPORATED.') }))));
  refresh();
}

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Tag'; },
  /** The sign of this tool: three corner squares, like on the codes it makes. */
  mark: function () {
    var sq = function (x, y) { return [svg('rect', { x: x, y: y, width: 11, height: 11, rx: 2, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }), svg('rect', { x: x + 4, y: y + 4, width: 3, height: 3, fill: '#0e2b20' })]; };
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' }, sq(3, 3), sq(18, 3), sq(3, 18),
      svg('path', { d: 'M19 19h4v4h-4zM25 25h4v4h-4zM25 19h4M19 27h3', fill: '#38b0a8', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  },
  about: function () {
    return {
      does: [L('Turns a link, text or the details of a Wi-Fi network into a QR Code: a square picture that phone cameras read. You can save it as a picture or as a drawing for print.', 'Zamienia link, tekst albo dane sieci Wi-Fi w kod QR (QR Code): kwadratowy obrazek, który odczytują aparaty w telefonach. Możesz go zapisać jako obraz albo jako rysunek do druku.')],
      data: [
        L('What you type stays in this tab. The code is worked out on your device. Close the tab and nothing is left.', 'To, co wpisujesz, zostaje w tej karcie. Kod jest obliczany na Twoim urządzeniu. Gdy zamkniesz kartę, nic nie zostaje.'),
        L('The code holds exactly your text. It does not lead through any address of ours, so nobody counts the scans and the code works as long as your link works.', 'Kod zawiera dokładnie Twój tekst. Nie prowadzi przez żaden nasz adres, więc nikt nie liczy skanowań, a kod działa tak długo, jak działa Twój link.')
      ],
      cannot: [
        L('It only makes codes. It does not read them.', 'Tylko tworzy kody. Nie odczytuje ich.'),
        L('Plain black on white, no colours and no logo in the middle. That is what scans best.', 'Zwykła czerń na bieli, bez kolorów i bez logo w środku. Tak skanuje się najlepiej.'),
        L('A code holds ' + MOST + ' bytes at most. Long texts give dense codes that phones read badly. Keep it short.', 'Kod mieści najwyżej ' + MOST + ' bajtów. Długie teksty dają gęste kody, które telefony czytają słabo. Pisz krótko.'),
        L('Letters with accents and other alphabets are stored as UTF-8. Today’s phones read that. A very old reader may show wrong signs.', 'Litery ze znakami diakrytycznymi i inne alfabety są zapisywane w UTF-8. Dzisiejsze telefony to czytają. Bardzo stary czytnik może pokazać złe znaki.'),
        L('The Wi-Fi code uses the common “WIFI:” text. Most phones understand it, but it was not tried on every phone. It does not cover company networks with a login name, or old WEP networks.', 'Kod Wi-Fi używa powszechnego tekstu „WIFI:”. Większość telefonów go rozumie, ale nie był sprawdzany na każdym telefonie. Nie obsługuje sieci firmowych z nazwą użytkownika ani starych sieci WEP.'),
        L('A code is not a secret. Whoever sees a Wi-Fi code can read the password.', 'Kod nie jest tajny. Kto zobaczy kod Wi-Fi, odczyta hasło.'),
        L('It does not make codes for bank transfers, tickets or payments.', 'Nie tworzy kodów do przelewów, biletów ani płatności.')
      ],
      rights: [
        L('The codes follow the standard ISO/IEC 18004. QR Code is a registered trademark of DENSO WAVE INCORPORATED. Wi-Fi is a trademark of Wi-Fi Alliance. This tool is not connected with these companies.', 'Kody są zgodne z normą ISO/IEC 18004. QR Code jest zastrzeżonym znakiem towarowym DENSO WAVE INCORPORATED. Wi-Fi jest znakiem towarowym Wi-Fi Alliance. To narzędzie nie jest związane z tymi firmami.')
      ]
    };
  },
  draw: draw
});
