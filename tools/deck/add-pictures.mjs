// Wkłada własne obrazki na stałe do narzędzia, w miejsce rysunków.
// Do pliku wolno włożyć tylko obrazki,
// do których masz prawa i które wolno rozdawać na licencji narzędzia.
//
//   node deck/add-pictures.mjs folder     wkłada obrazki z folderu
//   node deck/add-pictures.mjs --none     wraca do samych rysunków
//   potem: node build.mjs deck
//
// Nazwy plików mówią, na którą kartę trafia obrazek (jak na skali 1 2 3 5 8 13 21):
//   1  2  3  5  8  13  21  q (karta „?”)  c (przerwa), np. 13.png, q.jpg
// Obrazek trafia też na odpowiadające karty pozostałych skal (13 to także XL i 16).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, 'src', 'deck.js');
const KEYS = { 1: '0', 2: '1', 3: '2', 5: '3', 8: '4', 13: '5', 21: '6', q: 'q', c: 'c' };
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_KB = 200;        // jeden obrazek; narzędzie ma zostać małym plikiem

const from = process.argv[2];
if (!from) { console.error('Podaj folder z obrazkami albo --none.'); process.exit(1); }

const map = {};
if (from !== '--none') {
  for (const name of readdirSync(from).sort()) {
    const ext = path.extname(name).toLowerCase(), key = KEYS[path.basename(name, path.extname(name)).toLowerCase()];
    if (!TYPES[ext] || key === undefined) { console.log('pominięty: ' + name + ' (nazwa albo rodzaj pliku)'); continue; }
    const file = path.join(from, name), kb = Math.ceil(statSync(file).size / 1024);
    if (kb > MAX_KB) { console.error(name + ': ' + kb + ' kB, a najwyżej ' + MAX_KB + ' kB. Zmniejsz obrazek.'); process.exit(1); }
    map[key] = 'data:' + TYPES[ext] + ';base64,' + readFileSync(file).toString('base64');
    console.log('karta ' + path.basename(name, path.extname(name)) + ': ' + name + ', ' + kb + ' kB');
  }
  if (!Object.keys(map).length) { console.error('W folderze nie ma żadnego pasującego obrazka.'); process.exit(1); }
}

const code = readFileSync(SRC, 'utf8'), a = code.indexOf('/*@PICTURES@*/'), b = code.indexOf('/*@END@*/');
if (a < 0 || b < a) { console.error('W src/deck.js nie ma znaczników /*@PICTURES@*/ i /*@END@*/.'); process.exit(1); }
writeFileSync(SRC, code.slice(0, a) + '/*@PICTURES@*/var SHIPPED = ' + JSON.stringify(map) + ';' + code.slice(b));
console.log(Object.keys(map).length ? 'Zapisane w src/deck.js. Teraz: node build.mjs deck' : 'Obrazki usunięte, zostają rysunki. Teraz: node build.mjs deck');
console.log('Pamiętaj: test.mjs sprawdza, że w pliku nie ma obrazków. Po świadomej decyzji zmień to sprawdzenie i notę o prawach w „O narzędziu”.');
