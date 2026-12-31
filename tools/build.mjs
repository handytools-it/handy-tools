// Składa każde narzędzie w JEDEN plik HTML. Bez pakietów: wystarczy Node 20+.
//   node build.mjs            wszystkie narzędzia
//   node build.mjs wheel      jedno
//
// Plik wynikowy = stałe części (SHELL) + trzy bloki: style, tekst licencji, kod.
// Nic nie jest ściskane ani zmieniane: plik wynikowy jest czytelnym kodem źródłowym.
// Stałe części są też wpisane do kodu, żeby „Zapisz to narzędzie” oddawało plik identyczny co do bajta.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(ROOT, ...p), 'utf8');
const fail = (m) => { console.error('BŁĄD: ' + m); process.exit(1); };
const TOOLS = ['wheel', 'photos', 'code', 'pdf', 'slim', 'fill', 'meta', 'deck'];

// Zasady zapisane w samym pliku. Działają też w kopii z dysku.
// Narzędzie z cudzą biblioteką może dopisać w tool.json ("csp") tylko to, bez czego biblioteka nie działa:
// dodatek do script-src (np. 'wasm-unsafe-eval') i worker-src. Reszta jest stała, connect-src zawsze 'none'.
const csp = (script, style, more = {}, tail = '') => `default-src 'none'; script-src ${script}${more.script ? ' ' + more.script : ''}; style-src ${style}; img-src data: blob:;${more.worker ? ` worker-src ${more.worker};` : ''} connect-src 'none'; form-action 'none'; base-uri 'none'${tail}`;
const CSP_MORE_OK = { script: ["'wasm-unsafe-eval'"], worker: ['blob:'] };

// Czego w kodzie narzędzia nie może być (wysyłanie, zapis w przeglądarce, okienka systemowe, wstawianie HTML z tekstu).
const BANNED = [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /sendBeacon/, /EventSource/, /\bimport\s*\(/, /importScripts/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/,
  /\balert\s*\(/, /\bconfirm\s*\(/, /\bprompt\s*\(/, /innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /serviceWorker/, /\bWorker\s*\(/];
// Jedyne adresy, które mogą wystąpić w kodzie i stylach (odnośnik w stopce, nazwa przestrzeni SVG, przykład w polu).
const URLS_OK = ['https://handytools.it/', 'https://handytools.it/pl/', 'https://handytools.it/tools/', 'https://handytools.it/pl/narzedzia/', 'https://handytools.it/about/#licences', 'https://handytools.it/pl/o-projekcie/#licencje', 'http://www.w3.org/2000/svg', 'https://example.com/'];   // ostatni to tylko przykład w polu, nigdy nie jest otwierany

/** Plik biblioteki zapisany jako moduł (jedno „export { … }” na końcu) zamieniony na zwykły skrypt: treść bez zmian,
 *  dopisana pierwsza i ostatnia linia, „export { A, B as C }” zamienione na „return { A: A, C: B }”,
 *  a w liniach tylko dla Node.js „import.meta.url” zamienione na pusty napis. */
function plainScript(text, name, where) {
  const all = text.match(/^export .*$/gm) || [];
  if (all.length !== 1 || !/^export \{[^}]*\};$/.test(all[0])) fail(`${where}: spodziewałem się jednego „export { … };”`);
  if (/^import\s/m.test(text)) fail(`${where}: plik sam coś dociąga (import)`);
  // „import.meta.url” wolno pisać tylko w module. W PDF.js stoi w dwóch miejscach używanych wyłącznie pod Node.js; w przeglądarce nie są wykonywane.
  const node = text.match(/^.*process\.getBuiltinModule\("module"\)\.createRequire\(import\.meta\.url\);$/gm) || [];
  text = text.replace(/createRequire\(import\.meta\.url\)/g, 'createRequire("")');
  if (text.includes('import.meta')) fail(`${where}: „import.meta” poza znanymi miejscami (znalezione znane: ${node.length})`);
  const pairs = all[0].slice(8, -2).split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [a, b] = s.split(/\s+as\s+/); return `${b || a}: ${a}`; });
  return `var ${name} = (function () {\n'use strict';\n` + text.replace(all[0], `return { ${pairs.join(', ')} };`) + `\n})();\n`;
}

function build(id) {
  const meta = JSON.parse(read(id, 'tool.json'));
  const css = '\n' + read('kit', 'kit.css') + '\n' + read(id, 'src', id + '.css');
  // Narzędzie z cudzymi bibliotekami: po tekście AGPL idą noty i pełne teksty ich licencji.
  const licence = '\n' + read('kit', 'AGPL-3.0.txt') + (meta.notices ? '\n' + meta.notices.map((f) => read(id, f)).join('\n') : '');
  const more = meta.csp || {};
  for (const k in more) if (!CSP_MORE_OK[k] || !CSP_MORE_OK[k].includes(more[k])) fail(`${id}: niedozwolony dodatek do zasad: ${k} ${more[k]}`);
  const CSP = csp("'unsafe-inline'", "'unsafe-inline'", more);
  // Dodatkowe bloki tekstu (np. kod wątku roboczego biblioteki, pliki wasm zapisane w base64). Leżą w nagłówku strony, za stylami.
  const blocks = (meta.blocks || []).map((b) => ({ id: b.id, text: '\n' + (b.base64 ? readFileSync(path.join(ROOT, id, b.file)).toString('base64').replace(/(.{120})/g, '$1\n') : read(id, b.file)) + '\n' }));
  // Cudze biblioteki dla strony: zwykłe skrypty wstawione przed kodem narzędzia, bez zmian (patrz plainScript).
  const libs = (meta.libs || []).map((l) => `/* ==== ${l.file}: ${l.what} ==== */\n` + (l.module ? plainScript(read(id, l.file), l.module, id + '/' + l.file) : read(id, l.file)) + '\n').join('');
  const icon = 'data:image/svg+xml,' + encodeURIComponent(meta.icon);

  const shell = [
`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<!--
  ${meta.title} ${meta.version} (${meta.date}) · handytools.it
  Copyright (C) 2026 Handy Tools and contributors

  This program is free software: you can redistribute it and/or modify it under the terms of the
  GNU Affero General Public License as published by the Free Software Foundation, either version 3
  of the License, or (at your option) any later version. This program is distributed in the hope
  that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. The full text of the licence is in this
  file, in the block with the id "licence".

  This one file is the whole tool and its own source code. It loads nothing and sends nothing.
  It is put together from small parts (kit.css, kit.js, ${(meta.parts || []).map((f) => f + ', ').join('')}${id}.css, ${id}.js) by build.mjs, unchanged.
  ${meta.note}
-->
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="description" content="${meta.description}">
<title>${meta.title} · handytools.it</title>
<!-- What a chat or a social network shows next to a link to this page. The browser loads nothing from here. -->
<meta property="og:type" content="website">
<meta property="og:site_name" content="handytools.it">
<meta property="og:title" content="${meta.title}">
<meta property="og:description" content="${meta.description}">
<meta property="og:url" content="https://handytools.it/${({ photos: 'shrink', code: 'tag' })[id] || id}/">
<meta property="og:image" content="https://handytools.it/img/share-${({ photos: 'shrink', code: 'tag' })[id] || id}-en.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${icon}">
<style id="css">`,
// między stylami a końcem nagłówka: dodatkowe bloki tekstu, jeśli narzędzie je ma
...blocks.map((b, i) => `${i ? '</script>' : '</style>'}\n<script type="text/plain" id="${b.id}">`),
`${blocks.length ? '</script>' : '</style>'}
</head>
<body>
<noscript>This tool needs JavaScript. It runs only on your device and sends nothing. / To narzędzie potrzebuje JavaScriptu. Działa tylko na Twoim urządzeniu i niczego nie wysyła.</noscript>
<script type="text/plain" id="licence">`,
`</script>
<script id="app">`,
`</script>
</body>
</html>
`];

  const kit = read('kit', 'kit.js');
  if (!kit.includes('/*@SHELL@*/[]')) fail('kit.js: brak miejsca na SHELL');
  // Własne części wspólne dla kilku narzędzi (np. czytanie ZIP): "parts" w tool.json, pliki z kit/, wstawiane przed kodem narzędzia.
  const parts = (meta.parts || []).map((f) => read('kit', f) + '\n').join('');
  // "<" zapisane jako \u003c, żeby w kodzie nie pojawił się znacznik zamykający skrypt
  const own = "\n(function () {\n'use strict';\n" + kit.replace('/*@SHELL@*/[]', JSON.stringify(shell).replace(/</g, '\\u003c'))
    + '\nvar META = ' + JSON.stringify({ id: meta.id, version: meta.version, date: meta.date, ...(blocks.length ? { blocks: ['css', ...blocks.map((b) => b.id), 'licence', 'app'] } : {}) }) + ';\n'
    + parts + read(id, 'src', id + '.js') + '\n})();\n';
  // „/*@OWN@*/” oddziela cudze biblioteki od kodu narzędzia; testy sprawdzają zakazy tylko w kodzie narzędzia.
  const js = libs ? '\n' + libs + '/*@OWN@*/' + own : own;

  for (const [name, text] of [['css', css], ['licence', licence], ['js', js], ...blocks.map((b) => [b.id, b.text]), ['shell', shell.join('')]]) {
    if (text.includes('\r')) fail(`${id}/${name}: znak CR. Tylko LF, inaczej kopia nie będzie identyczna.`);
    if (name !== 'shell' && /<\/(script|style)/i.test(text)) fail(`${id}/${name}: znacznik zamykający w środku bloku`);
    if (name !== 'shell' && text.includes('<!--')) fail(`${id}/${name}: "<!--" w środku bloku`);
  }
  // "allow" w tool.json zdejmuje pojedynczy zakaz dla jednego narzędzia (np. własny wątek roboczy biblioteki); wysyłania nie zdejmuje nigdy
  const ALLOW_OK = ['\\bWorker\\s*\\('];
  for (const a of meta.allow || []) if (!ALLOW_OK.includes(a)) fail(`${id}: tego zakazu nie wolno zdejmować: ${a}`);
  for (const re of BANNED) { if ((meta.allow || []).includes(re.source)) continue; const m = (kit + parts + read(id, 'src', id + '.js')).match(re); if (m) fail(`${id}: zakazane w kodzie: ${m[0]}`); }
  // adresy w kodzie narzędzia (nie w cudzych bibliotekach): tylko z listy; "urls" w tool.json dopisuje adresy pokazywane jako tekst
  for (const u of (own.replace(JSON.stringify(shell).replace(/</g, '\\u003c'), '') + css).match(/https?:\/\/[^\s'"`)\\]+/g) || []) if (!URLS_OK.includes(u) && !(meta.urls || []).includes(u)) fail(`${id}: obcy adres w kodzie: ${u}`);

  const texts = [css, ...blocks.map((b) => b.text), licence, js];
  if (shell.length !== texts.length + 1) fail(`${id}: części stałych ${shell.length}, bloków ${texts.length}`);
  const html = shell.map((s, i) => s + (texts[i] || '')).join('');
  const out = path.join(ROOT, id, meta.file);
  writeFileSync(out, html);
  const b64 = (s) => "'sha256-" + createHash('sha256').update(s).digest('base64') + "'";
  // Propozycja nagłówka dla serwera: bez 'unsafe-inline', tylko ten skrypt i ten arkusz stylów.
  writeFileSync(path.join(ROOT, id, 'csp-header.txt'),
    `# Nagłówek dla serwera dla adresu tego narzędzia (zamiast ogólnego script-src 'self'; style-src 'self').\n# Skróty zmieniają się przy każdej zmianie pliku. Zasady z pliku (meta) i z nagłówka obowiązują razem.\nContent-Security-Policy: ${csp(b64(js), b64(css), more, "; frame-ancestors 'none'")}\n\n# SHA-256 pliku ${meta.file}:\n${createHash('sha256').update(html).digest('hex')}\n`);
  console.log(`${id}: ${meta.file}  ${(Buffer.byteLength(html) / 1024).toFixed(0)} kB (w tym licencja ${(Buffer.byteLength(licence) / 1024).toFixed(0)} kB)`);
  for (const m of meta.missing || []) console.log(`  UWAGA ${id}: brak na dysku tekstu licencji: ${m}`);
}

const want = process.argv.slice(2);
for (const id of want.length ? want : TOOLS) { if (!existsSync(path.join(ROOT, id, 'tool.json'))) fail('nie ma narzędzia: ' + id); build(id); }
