// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds rooms/dist/{index.html,app.js,app.css} from rooms/src, tools/kit, and tools/deck.
// Zero dependencies, Node >= 22.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(HERE);
const DIST = path.join(HERE, 'dist');

function fail(msg) {
  console.error('BUILD ERROR: ' + msg);
  process.exit(1);
}

function read(fullPath) {
  return readFileSync(fullPath, 'utf8');
}

function sliceBetween(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  if (start === -1) fail(`Missing start marker in ${label}: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  if (end === -1) fail(`Missing end marker in ${label}: ${endMarker}`);
  return source.slice(start, end);
}

const kitCss = read(path.join(REPO, 'tools', 'kit', 'kit.css'));
const kitJs = read(path.join(REPO, 'tools', 'kit', 'kit.js'));
const deckJs = read(path.join(REPO, 'tools', 'deck', 'src', 'deck.js'));
const deckMeta = JSON.parse(read(path.join(REPO, 'tools', 'deck', 'tool.json')));
const roomCss = read(path.join(HERE, 'src', 'room.css'));
const roomJs = read(path.join(HERE, 'src', 'room.js'));

// Extract shared helpers from kit.js without offline-only saveTool/aboutSheet/Shadow DOM boot.
const kitHelpers = sliceBetween(
  kitJs,
  "var lang = 'en';",
  '/** A file size in plain units. */',
  'tools/kit/kit.js'
);

// Extract scales, level meanings, SVG faces, and logo mark from deck.js.
const deckScales = sliceBetween(
  deckJs,
  "var INK = '#0e2b20';",
  '/* Pictures that ship with the tool',
  'tools/deck/src/deck.js (scales)'
);

const deckFaces = sliceBetween(
  deckJs,
  'function stroke(d, w, more)',
  '/** The picture of a card:',
  'tools/deck/src/deck.js (faces)'
);

const deckMarkRaw = sliceBetween(
  deckJs,
  '/** The sign of this tool:',
  '  about: function () {',
  'tools/deck/src/deck.js (mark)'
);
const deckLogo = 'var DECK_LOGO = {\n' + deckMarkRaw.replace(/,\s*$/, '\n') + '};\n';

// The QR Code maker of Handy Tag, closed in a function of its own because its names repeat ours.
const codeJs = read(path.join(REPO, 'tools', 'code', 'src', 'code.js'));
const qrMaker = 'var QR = (function () {\n' + sliceBetween(codeJs, "var LEVELS = ['L', 'M', 'Q', 'H'];", '/** The symbol as an SVG drawing:', 'tools/code/src/code.js (symbol)').trim()
  + "\nreturn { paint: function (canvas, text) { paint(canvas, symbol(new TextEncoder().encode(text), 'M'), 8); } };\n})();\n";

// Verify scale IDs stay aligned with server.mjs.
for (const scaleId of ['fib', 'tee']) {
  if (!deckScales.includes(`id: '${scaleId}'`)) {
    fail(`Expected scale '${scaleId}' in tools/deck/src/deck.js`);
  }
}

// Guardrails on rooms/src/room.js.
const BANNED_IN_ROOM_JS = [
  /innerHTML/,
  /outerHTML/,
  /insertAdjacentHTML/,
  /document\.write/,
  /\balert\s*\(/,
  /\bconfirm\s*\(/,
  /\bprompt\s*\(/,
  /\bEventSource\b/,
  /document\.cookie/,
  /\blocalStorage\b/,
  /\beval\s*\(/,
  /new Function/,
  /planning\s+poker/i,
  /—/,
  /<select\b/i,
];
for (const re of BANNED_IN_ROOM_JS) {
  const m = roomJs.match(re);
  if (m) fail(`Disallowed construct in rooms/src/room.js: ${m[0]}`);
}

const roomMeta = {
  version: deckMeta.version,
  date: deckMeta.date,
};

const appCss = [
  '/* SPDX-License-Identifier: AGPL-3.0-or-later */',
  '/* Built by rooms/build.mjs from tools/kit/kit.css and rooms/src/room.css. */',
  kitCss.trim(),
  '',
  roomCss.trim(),
  '',
].join('\n');

const appJs = [
  '// SPDX-License-Identifier: AGPL-3.0-or-later. The text of the licence: /room/LICENSE.txt. The source: https://handytools.it/about/#licences',
  '// Built by rooms/build.mjs from tools/kit/kit.js, tools/deck/src/deck.js, and rooms/src/room.js.',
  '(function () {',
  "'use strict';",
  'var ROOM_META = ' + JSON.stringify(roomMeta) + ';',
  '',
  '/* ---- From tools/kit/kit.js ---- */',
  kitHelpers.trim(),
  '',
  '/* ---- From tools/deck/src/deck.js ---- */',
  deckScales.trim(),
  '',
  deckFaces.trim(),
  '',
  deckLogo.trim(),
  '',
  '/* ---- From tools/code/src/code.js ---- */',
  qrMaker.trim(),
  '',
  '/* ---- From rooms/src/room.js ---- */',
  roomJs.trim(),
  '})();',
  '',
].join('\n');

const iconHref = 'data:image/svg+xml,' + encodeURIComponent(deckMeta.icon);

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="description" content="Online rooms for Handy Deck: pick cards on separate devices, reveal all at once.">
<title>Handy Deck</title>
<link rel="icon" href="${iconHref}">
<link rel="stylesheet" href="/room/app.css">
<script src="/room/app.js" defer></script>
</head>
<body>
<noscript>Handy Deck needs JavaScript to connect to a room. / Handy Deck wymaga JavaScriptu, żeby połączyć się z pokojem.</noscript>
</body>
</html>
`;

// Verify CSP hygiene of generated HTML (no inline script bodies, no style tags or style attributes).
if (/<style\b/i.test(indexHtml) || /\bstyle\s*=/i.test(indexHtml)) {
  fail('Generated index.html must not contain inline styles.');
}
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(indexHtml)) {
  fail('Generated index.html must not contain inline scripts.');
}
for (const [name, content] of [['index.html', indexHtml], ['app.js', appJs], ['app.css', appCss]]) {
  if (content.includes('\r')) fail(`${name} contains CR characters; use LF only.`);
}

mkdirSync(DIST, { recursive: true });
writeFileSync(path.join(DIST, 'index.html'), indexHtml, 'utf8');
writeFileSync(path.join(DIST, 'app.js'), appJs, 'utf8');
writeFileSync(path.join(DIST, 'app.css'), appCss, 'utf8');
// Whoever gets the program gets the text of its licence with it.
writeFileSync(path.join(DIST, 'LICENSE.txt'), read(path.join(REPO, 'tools', 'kit', 'AGPL-3.0.txt')), 'utf8');

console.log(`rooms/dist built: index.html (${Buffer.byteLength(indexHtml)} B), app.js (${Buffer.byteLength(appJs)} B), app.css (${Buffer.byteLength(appCss)} B)`);
