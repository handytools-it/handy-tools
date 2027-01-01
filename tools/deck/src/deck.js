/* ---------------------------------------------------------------------------
   Handy Deck.
   Cards for judging together how complex a task or a problem is. Everybody picks a card on their own phone, holds the phone up
   face down and all turn their cards over at the same moment. No network is needed for that.
   Beside the cards: what each card means, a warm-up that shows how sure of yourself you are,
   and a few things worth knowing about estimating.
   --------------------------------------------------------------------------- */

var INK = '#0e2b20';
var PAPER = '#fdfdfb';

/* The scales. `levels` says which meaning (LEVELS below) each card of the scale has.
   `idea` is the card "no idea": what is written on it and which meaning it says. With numbers it is an old joke of the author. */
var SCALES = [
  { id: 'fib', label: '1 – 21', cards: ['1', '2', '3', '5', '8', '13', '21'], levels: [0, 1, 2, 3, 4, 5, 6], idea: { v: '9000+', say: 'n' } },
  { id: 'tee', label: 'XS – XXL', cards: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], levels: [0, 2, 3, 4, 5, 6], idea: { v: '?', say: 'q' } }
];

/* What a card means: colour of its drawing, name and one line of description, English and Polish.
   `more` is the longer meaning, shown in the list "What the cards mean".
   The last two are the cards without a size: "no idea" and "break". */
var LEVELS = {
  0: { tint: '#7CBF5A', name: ['Trivial', 'Trywialne'], desc: ['Nothing to talk about. Somebody does it on the side.', 'Nie ma o czym gadać. Ktoś zrobi to przy okazji.'], more: ['So obvious that almost anybody will do it on the side, in a free moment.', 'Tak oczywiste, że niemal każda osoba zrobi to po drodze, w wolnej chwili.'] },
  1: { tint: '#B5DB6B', name: ['Small', 'Drobne'], desc: ['Clear and simple, with few parts.', 'Jasne i proste, z niewielu elementów.'] },
  2: { tint: '#FFDC2E', name: ['Easy', 'Łatwe'], desc: ['All of it is known. One person can handle it.', 'Wszystko jest znane. Jedna osoba sobie poradzi.'], more: ['Everything is known and clear, no close cooperation needed. Most likely one person does it in a day. We use what we have instead of building from scratch.', 'Wszystko znane i jasne, da się bez ścisłej współpracy. Najpewniej jedna osoba zrobi to w dzień. Korzystamy z tego, co mamy, zamiast budować od zera.'] },
  3: { tint: '#FFC43D', name: ['Ordinary', 'Zwykłe'], desc: ['Most of it is known. A few people have to agree.', 'Większość znamy. Kilka osób musi się dogadać.'], more: ['Most of it is known and clear. A few people may work on it together. Small changes or something new that is not too complex. Doable in 1 to 3 days.', 'Większość znana i jasna. Możliwa współpraca kilku osób. Drobne zmiany albo niezbyt złożone nowości. Realne w 1 do 3 dni.'] },
  4: { tint: '#F7A63C', name: ['A few obstacles', 'Kilka przeszkód'], desc: ['Part of it we will find out on the way. It also needs careful testing.', 'Część odkryjemy po drodze. Trzeba też dobrze to sprawdzić.'], more: ['Part of it is known, part we will find out on the way. Close cooperation is needed. There will be changes or new parts, and testing takes time. At least a week, about 5 to 8 days.', 'Część znamy, część odkryjemy w trakcie. Potrzebna bliska współpraca. Na pewno będą zmiany albo nowe elementy, a testy zajmą czas. Co najmniej tydzień, około 5 do 8 dni.'] },
  5: { tint: '#F4805F', name: ['Deep water', 'Głęboka woda'], desc: ['Most of it we will find out on the way. We have to work closely together. Still one piece of work.', 'Większość odkryjemy po drodze. Trzeba pracować blisko razem. To wciąż jedno zadanie.'], more: ['We know a little and will find out most of it on the way. Close cooperation is a must. Serious changes and new parts, and tests may surprise us. Still doable in one sprint.', 'Trochę wiemy, większość odkryjemy w trakcie. Konieczna bliska współpraca. Poważne zmiany i nowe elementy, a testy mogą zaskoczyć. Mimo to wykonalne w jednym sprincie.'] },
  6: { tint: '#EE7FA8', name: ['Through the roof', 'Przebija sufit'], desc: ['So much is unknown that it is hard to start. Too big: split it.', 'Tyle niewiadomych, że trudno zacząć. Za duże: podzielcie to.'], more: ['We know roughly where we are heading, but there are so many unknowns that starting feels uncomfortable. It will not fit in one sprint: split it.', 'Z grubsza wiemy, dokąd zmierzamy, ale niewiadomych jest tyle, że aż niewygodnie zaczynać. Nie zmieści się w jednym sprincie: podzielcie to.'] },
  q: { tint: '#A88FE6', name: ['No idea', 'Nie mam pojęcia'], desc: ['Too many questions. First I need to know more.', 'Za dużo pytań. Najpierw muszę wiedzieć więcej.'], more: ['I do not know what to do with it: too many questions, too many things it depends on.', 'Nie wiem, co z tym zrobić: za dużo pytań, za dużo zależności.'] },
  n: { name: ['Over 9000!', 'Ponad 9000!'], desc: ['No idea at all. Too many questions.', 'Kompletnie nie wiem. Za dużo pytań.'], more: ['I have no idea what to do with it: too many questions, too many things it depends on.', 'Kompletnie nie wiem, co z tym zrobić: za dużo pytań, za dużo zależności.'] },
  c: { tint: '#3DB3A3', name: ['I need a break', 'Potrzebuję przerwy'], desc: ['Tired heads judge badly.', 'Zmęczone głowy źle oceniają.'] }
};

/* Pictures that ship with the tool and replace the drawings: key of LEVELS → address of the picture (data:).
   Empty on purpose. The line between the two marks is written by add-pictures.mjs; read the head of that script first. */
/*@PICTURES@*/var SHIPPED = {};/*@END@*/

var FILES = 12;                    // own pictures taken at once, at most
var FILE_MB = 12;                  // one picture, at most

/* Everything the tool knows. It lives only in memory: closing the tab forgets it. */
var S = {
  view: 'cards',       // 'cards', 'warm' or 'facts'
  scale: 'fib',
  pics: {},            // own pictures: key of LEVELS → local address (blob:)
  picsNote: '', picsBad: false,
  card: null,          // the card held up: { v, key }
  up: false,           // is it face up
  quiz: null,          // the warm-up: { list, i, got: [{ lo, hi, hit }], told }
  quizNote: '',
  fact: 0
};
var ui = {};
var wake = null;

/** A whole number from 0 to n - 1, every one equally likely. From the system's source of randomness. */
function fair(n) {
  var top = Math.floor(4294967296 / n) * n, b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= top);
  return b[0] % n;
}
function shuffled(list) {
  var r = list.slice();
  for (var i = r.length - 1; i > 0; i--) { var j = fair(i + 1), t = r[i]; r[i] = r[j]; r[j] = t; }
  return r;
}
function T(pair) { return L(pair[0], pair[1]); }
function scale() { return SCALES.filter(function (s) { return s.id === S.scale; })[0]; }
/** The cards of the chosen scale, then "no idea" and "break". */
function cards() {
  var s = scale();
  return s.cards.map(function (v, i) { return { v: v, key: s.levels[i] }; }).concat([{ v: s.idea.v, key: 'q', say: s.idea.say }, { v: L('Break', 'Przerwa'), key: 'c' }]);
}
function nameOf(c) { return T(LEVELS[c.say || c.key].name); }
function descOf(c) { return T(LEVELS[c.say || c.key].desc); }

/* ---- the drawings: a sticky note with a face, one mood for each meaning. Drawn for this tool. ---- */

function stroke(d, w, more) { return svg('path', Object.assign({ d: d, fill: 'none', stroke: INK, 'stroke-width': w || 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, more || {})); }
function dot(x, y, r) { return svg('circle', { cx: x, cy: y, r: r, fill: INK }); }
function eye(x, y, r, px, py, pr) { return [svg('circle', { cx: x, cy: y, r: r, fill: '#fff', stroke: INK, 'stroke-width': 3 }), dot(x + px, y + py, pr)]; }
var FACES = {
  // laughs: eyes shut, a wide grin
  0: function () { return [stroke('M27 45q8-11 16 0M57 45q8-11 16 0'), svg('path', { d: 'M31 57H69Q67 78 50 78Q33 78 31 57Z', fill: INK, stroke: INK, 'stroke-width': 3, 'stroke-linejoin': 'round' }), stroke('M37 61H63', 5, { stroke: '#fff' })]; },
  // dark glasses and half a smile
  1: function () { return [svg('path', { d: 'M23 37H46V45Q46 53 39 53H31Q24 53 23 45ZM54 37H77V45Q76 53 69 53H61Q54 53 54 45Z', fill: INK, stroke: INK, 'stroke-width': 3, 'stroke-linejoin': 'round' }), stroke('M46 40H54'), stroke('M40 66q12 8 23-3')]; },
  // a plain smile
  2: function () { return [dot(36, 43, 4.5), dot(64, 43, 4.5), stroke('M33 59q17 17 34 0')]; },
  // sleeves rolled up: brows down, a small smile
  3: function () { return [dot(36, 45, 4.5), dot(64, 45, 4.5), stroke('M27 31L44 36M73 31L56 36'), stroke('M38 65q12 6 24 0')]; },
  // hm: one brow up, eyes to the side, mouth askew
  4: function () { return [eye(36, 45, 7.5, 2.5, -2.5, 3.2), eye(64, 45, 7.5, 2.5, -2.5, 3.2), stroke('M27 33H44M56 28q8-7 17-1'), stroke('M39 68q9-7 22-3')]; },
  // worried: wide eyes, a wavy mouth, a drop of sweat
  5: function () { return [eye(36, 46, 8.5, 0, 0, 2.8), eye(64, 46, 8.5, 0, 0, 2.8), stroke('M25 33L42 27M75 33L58 27'), stroke('M35 69q5-6 10 0t10 0t10 0'), svg('path', { d: 'M82 19q7 10 0 14q-7-4 0-14Z', fill: '#bfe9ff', stroke: INK, 'stroke-width': 2.5, 'stroke-linejoin': 'round' })]; },
  // blown away: eyes like saucers, mouth open, sparks above the head
  6: function () { return [eye(35, 44, 10, 0, 0, 2.4), eye(65, 44, 10, 0, 0, 2.4), svg('ellipse', { cx: 50, cy: 70, rx: 8, ry: 9.5, fill: INK }), stroke('M50 3V-9M30 4L24-7M70 4L76-7M14 8L5 1M86 8L95 1', 3.5)]; },
  // no idea: one eye crossed out, a zigzag mouth, question marks
  q: function () { return [stroke('M29 38l11 11M40 38l-11 11'), eye(64, 44, 8, 0, 0, 2.8), stroke('M33 68l8.5-6l8.5 6l8.5-6l8.5 6'), mark('?', 80, 9, 22, 14), mark('?', 13, 4, 16, -16)]; },
  // a cup that steams
  c: function () { return [svg('path', { d: 'M29 45H65V61Q65 76 47 76Q29 76 29 61Z', fill: '#fff', stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }), stroke('M65 50h5q9 0 9 8t-9 8h-6'), stroke('M41 37q-5-5 0-10q5-5 0-10M54 37q-5-5 0-10q5-5 0-10', 3.2)]; }
};
function mark(t, x, y, size, turn) { return svg('text', { x: x, y: y, 'font-size': size, 'font-weight': 800, 'font-family': 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif', 'text-anchor': 'middle', fill: INK, transform: 'rotate(' + turn + ' ' + x + ' ' + y + ')', text: t }); }
function art(key) {
  return svg('svg', { class: 'pic', viewBox: '0 -12 100 106', 'aria-hidden': 'true' },
    svg('path', { d: 'M10 12H90V70L70 90H10Z', fill: LEVELS[key].tint, stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
    svg('path', { d: 'M70 90V70H90Z', fill: '#000', 'fill-opacity': .2, stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
    FACES[key]());
}
/** The picture of a card: an own one from this device, one that ships with the tool, or the drawing. */
function picture(key) {
  var src = S.pics[key] || SHIPPED[key];
  return src ? el('img', { class: 'pic', src: src, alt: '' }) : art(key);
}

/* ---- the card held up ---- */

function awake(on) {
  try {
    if (on && navigator.wakeLock) navigator.wakeLock.request('screen').then(function (w) { if (S.card) wake = w; else w.release(); }, function () {});
    if (!on && wake) { wake.release(); wake = null; }
  } catch (e) { wake = null; }
}
function hold(card, from) {
  S.card = card; S.up = false; ui.from = from || null;
  paintBig();
  if (!ui.table.open) ui.table.showModal();
  ui.big.focus();
  awake(true);
}
function turn() { S.up = !S.up; paintBig(); ui.big.focus(); }
function paintBig() {
  var c = S.card; if (!c) return;
  var big = el('button', { type: 'button', id: 'big', class: S.up ? 'held up' : 'held down', onclick: turn });
  if (S.up) {
    add(big, [el('span', { class: c.v.length > 2 ? 'bv long' : 'bv', text: c.v }), picture(c.key), el('span', { class: 'bn', text: nameOf(c) }), el('span', { class: 'bd', text: descOf(c) })]);
    big.setAttribute('aria-label', L('Your card: ', 'Twoja karta: ') + c.v + ', ' + nameOf(c) + L('. Press to hide it.', '. Naciśnij, żeby ją zakryć.'));
  } else {
    add(big, el('b', null, TOOL.mark()));
    big.setAttribute('aria-label', L('Your card lies face down. Press to turn it over.', 'Twoja karta leży zakryta. Naciśnij, żeby ją odkryć.'));
  }
  ui.big.replaceWith(big); ui.big = big;
  ui.tip.textContent = S.up ? '' : L('Hold up your phone. Turn the card over together with the others.', 'Unieś telefon. Odkryj kartę razem z innymi.');
}

/* ---- own pictures ---- */

/** Which card a file is meant for, by its name: "13.png" is the card 13, "q" or "question" the card "?". */
function keyByName(name, list) {
  var base = name.replace(/\.[^.]*$/, '').trim().toLowerCase();
  if (/^(q|question|pytanie|pytajnik)$/.test(base)) return 'q';
  if (/^(c|coffee|kawa|break|przerwa)$/.test(base)) return 'c';
  var hit = list.filter(function (c) { return c.v.toLowerCase() === base; })[0];
  return hit ? hit.key : null;
}
function loads(url) {
  return new Promise(function (done) { var i = new Image(); i.onload = function () { done(i.naturalWidth > 0); }; i.onerror = function () { done(false); }; i.src = url; });
}
function takePictures(files) {
  var list = cards(), all = Array.prototype.slice.call(files), take = all.slice(0, FILES), bad = all.length - take.length, used = {}, rest = [];
  var put = function (key, url) { if (S.pics[key]) URL.revokeObjectURL(S.pics[key]); S.pics[key] = url; used[key] = 1; };
  var jobs = take.map(function (f, i) {
    if (!/^image\//.test(f.type) || f.size > FILE_MB * 1e6) { bad++; return null; }
    var url = URL.createObjectURL(f);
    return loads(url).then(function (ok) {
      if (!ok) { URL.revokeObjectURL(url); bad++; return; }
      var key = keyByName(f.name, list);
      if (key !== null && !used[key]) put(key, url); else rest[i] = url;
    });
  });
  return Promise.all(jobs).then(function () {
    rest = rest.filter(Boolean);
    // pictures whose names say nothing go to the cards that are still free, in the order of the cards
    list.forEach(function (c) { if (rest.length && !used[c.key]) put(c.key, rest.shift()); });
    rest.forEach(function (u) { URL.revokeObjectURL(u); bad++; });
    var n = Object.keys(used).length;
    S.picsBad = bad > 0;
    S.picsNote = (n ? L('Pictures on the cards: ' + n + '.', 'Obrazki na kartach: ' + n + '.') : '') + (bad ? (n ? ' ' : '') + L('Left out: ' + bad + '. A picture has to be an image file of at most ' + FILE_MB + ' MB, and there are ' + list.length + ' cards.', 'Pominięte: ' + bad + '. Obrazek musi być plikiem graficznym do ' + FILE_MB + ' MB, a kart jest ' + list.length + '.') : '');
    refresh();
  });
}
function dropPictures() {
  for (var k in S.pics) URL.revokeObjectURL(S.pics[k]);
  S.pics = {}; S.picsNote = ''; S.picsBad = false;
  refresh(); ui.own.focus();
}

/* ---- the warm-up: ranges you are 90% sure of ---- */

/* Every answer was checked against the source named beside it. */
var QUESTIONS = [
  { q: ['Speed of light in a vacuum', 'Prędkość światła w próżni'], v: 299792, unit: ['km/s', 'km/s'], src: ['Fixed by the definition of the metre.', 'Wynika z definicji metra.'] },
  { q: ['Height of Mount Everest', 'Wysokość Mount Everestu'], v: 8849, unit: ['m', 'm'], src: ['Survey by Nepal and China, 2020.', 'Pomiar Nepalu i Chin z 2020 roku.'] },
  { q: ['Depth of the deepest place in the oceans', 'Głębokość najgłębszego miejsca w oceanach'], v: 10935, about: true, unit: ['m', 'm'], src: ['Challenger Deep, measured from a submersible (published in 2021). Older sonar surveys gave a little more.', 'Głębia Challengera, pomiar z pojazdu podwodnego (publikacja z 2021 roku). Starsze pomiary sonarem dawały trochę więcej.'] },
  { q: ['Diameter of the Moon', 'Średnica Księżyca'], v: 3475, unit: ['km', 'km'], src: ['NASA.', 'NASA.'] },
  { q: ['Average distance from the Earth to the Moon', 'Średnia odległość Ziemi od Księżyca'], v: 384400, unit: ['km', 'km'], src: ['NASA.', 'NASA.'] },
  { q: ['Average distance from the Earth to the Sun', 'Średnia odległość Ziemi od Słońca'], v: 149.6, unit: ['million km', 'mln km'], src: ['The astronomical unit, fixed in 2012.', 'Jednostka astronomiczna, ustalona w 2012 roku.'] },
  { q: ['Bones in the body of an adult', 'Liczba kości w ciele dorosłego człowieka'], v: 206, unit: ['', ''], src: ['Anatomy textbooks. A newborn has more: some grow together.', 'Podręczniki anatomii. Noworodek ma ich więcej: część się zrasta.'] },
  { q: ['Year in which Mozart died', 'Rok śmierci Mozarta'], v: 1791, year: true, unit: ['', ''], src: ['Vienna, 5 December 1791.', 'Wiedeń, 5 grudnia 1791 roku.'] },
  { q: ['Height of the Eiffel Tower with its antennas', 'Wysokość wieży Eiffla z antenami'], v: 330, unit: ['m', 'm'], src: ['The tower’s own figures. 330 m since a new antenna in 2022.', 'Dane zarządcy wieży. 330 m od montażu nowej anteny w 2022 roku.'] },
  { q: ['Chemical elements in the periodic table', 'Liczba pierwiastków w układzie okresowym'], v: 118, unit: ['', ''], src: ['IUPAC. The last four got their names in 2016.', 'IUPAC. Ostatnie cztery dostały nazwy w 2016 roku.'] },
  { q: ['Length of a marathon', 'Długość biegu maratońskiego'], v: 42.195, unit: ['km', 'km'], src: ['World Athletics.', 'World Athletics.'] },
  { q: ['Keys of a standard piano', 'Liczba klawiszy fortepianu'], v: 88, unit: ['', ''], src: ['52 white and 36 black.', '52 białe i 36 czarnych.'] },
  { q: ['Member states of the United Nations', 'Liczba państw członkowskich ONZ'], v: 193, unit: ['', ''], src: ['United Nations. The newest member is South Sudan (2011).', 'ONZ. Najmłodszym członkiem jest Sudan Południowy (2011).'] },
  { q: ['Distance around the Earth along the equator', 'Obwód Ziemi na równiku'], v: 40075, unit: ['km', 'km'], src: ['NASA.', 'NASA.'] },
  { q: ['Length of the Great Wall of China, all its parts', 'Długość Wielkiego Muru Chińskiego, wszystkie odcinki'], v: 21196, unit: ['km', 'km'], src: ['Survey by China’s heritage office, announced in 2012.', 'Pomiar chińskiego urzędu ochrony zabytków, ogłoszony w 2012 roku.'] },
  { q: ['Temperature at which iron melts', 'Temperatura topnienia żelaza'], v: 1538, unit: ['°C', '°C'], src: ['Tables of physical constants.', 'Tablice stałych fizycznych.'] },
  { q: ['Temperature of the surface of the Sun', 'Temperatura powierzchni Słońca'], v: 5500, about: true, unit: ['°C', '°C'], src: ['NASA: 5,772 K.', 'NASA: 5772 K.'] },
  { q: ['Year of the first powered flight of the Wright brothers', 'Rok pierwszego lotu samolotu braci Wright'], v: 1903, year: true, unit: ['', ''], src: ['Kitty Hawk, 17 December 1903.', 'Kitty Hawk, 17 grudnia 1903 roku.'] },
  { q: ['Year in which people first reached the South Pole', 'Rok, w którym ludzie pierwszy raz dotarli na biegun południowy'], v: 1911, year: true, unit: ['', ''], src: ['Roald Amundsen’s expedition, 14 December 1911.', 'Wyprawa Roalda Amundsena, 14 grudnia 1911 roku.'] },
  { q: ['Age of the Earth', 'Wiek Ziemi'], v: 4.54, unit: ['billion years', 'mld lat'], src: ['US Geological Survey: known to within 1%.', 'Służba geologiczna USA: z dokładnością do 1%.'] }
];
var ROUND = 10;

/** Reads a number the way people type it: "300 000", "42,195", "42.195", "1,000,000". */
function readNum(raw) {
  var t = String(raw).replace(/[\s\u00a0\u202f'’]/g, '');
  if (!/^-?[\d.,]+$/.test(t) || !/\d/.test(t)) return NaN;
  var dot = t.lastIndexOf('.'), com = t.lastIndexOf(',');
  if (dot >= 0 && com >= 0) t = dot > com ? t.split(',').join('') : t.split('.').join('').replace(',', '.');
  else if (com >= 0) t = t.split(',').length > 2 || (lang !== 'pl' && /^-?\d{1,3},\d{3}$/.test(t)) ? t.split(',').join('') : t.replace(',', '.');
  else if (dot >= 0 && (t.split('.').length > 2 || (lang === 'pl' && /^-?\d{1,3}\.\d{3}$/.test(t)))) t = t.split('.').join('');
  return Number(t);
}
/** A number written for people: thousands apart, at most three places after the decimal sign. */
function say(n, year) {
  var neg = n < 0, p = String(Math.round(Math.abs(n) * 1000) / 1000).split('.');
  if (/e/.test(p[0])) return String(n);
  var whole = year ? p[0] : p[0].replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'pl' ? '\u00a0' : ',');
  return (neg ? '−' : '') + whole + (p[1] ? (lang === 'pl' ? ',' : '.') + p[1] : '');
}
function withUnit(text, q) { var u = T(q.unit); return u ? text + '\u00a0' + u : text; }
function answer(q) { return (q.about ? L('about ', 'około ') : '') + withUnit(say(q.v, q.year), q); }

function startQuiz() {
  S.quiz = { list: shuffled(QUESTIONS).slice(0, ROUND), i: 0, got: [], told: false };
  S.quizNote = ''; drawWarm(); ui.warm.querySelector('#lo').focus();
}
function checkRange() {
  var z = S.quiz; if (z.told) return;
  var lo = readNum(ui.lo.value), hi = readNum(ui.hi.value);
  S.quizNote = isNaN(lo) || isNaN(hi) ? L('Type two numbers: the smallest and the largest value you think possible.', 'Wpisz dwie liczby: najmniejszą i największą wartość, jaką uważasz za możliwą.')
    : lo > hi ? L('The first number has to be the smaller one.', 'Pierwsza liczba ma być mniejsza.') : '';
  if (S.quizNote) { ui.qnote.textContent = S.quizNote; return; }
  var q = z.list[z.i];
  z.got.push({ lo: lo, hi: hi, hit: lo <= q.v && q.v <= hi }); z.told = true;
  drawWarm(); ui.warm.querySelector('#next').focus();
}
function nextQuestion() {
  var z = S.quiz; z.i++; z.told = false;
  drawWarm();
  var to = ui.warm.querySelector('#lo') || ui.warm.querySelector('h2');
  to.focus();
}
function verdict(hits, n) {
  if (hits === n) return L('All of them. If your ranges were very wide, make them narrower next time: the aim is 9 in 10, not 10 in 10.', 'Wszystkie. Jeśli Twoje przedziały były bardzo szerokie, następnym razem je zwęź: celem jest 9 na 10, nie 10 na 10.');
  if (hits >= n * 0.85) return L('Well judged. You know how much you do not know.', 'Dobre wyczucie. Wiesz, ile nie wiesz.');
  if (hits >= n * 0.65) return L('Close. A few of your ranges were a little too narrow.', 'Blisko. Kilka przedziałów było trochę za wąskich.');
  if (hits >= n * 0.35) return L('Too sure of yourself, like most people. Ranges that feel 90% safe often hold the answer only half of the time. The same happens when we judge how complex a task is.', 'Za duża pewność siebie, jak u większości ludzi. Przedziały, które wydają się pewne na 90%, często mieszczą odpowiedź tylko w połowie przypadków. Z oceną złożoności zadań jest tak samo.');
  return L('Much too sure of yourself. Make the ranges wider until 9 in 10 hold the answer. Only then make them narrower.', 'O wiele za duża pewność siebie. Poszerzaj przedziały, aż 9 na 10 zmieści odpowiedź. Dopiero potem je zwężaj.');
}
function drawWarm() {
  var z = S.quiz, box = ui.warm, kids;
  if (!z) {
    kids = [el('h2', { text: L('How sure are you?', 'Jak dużą masz pewność?') }),
      el('p', { text: L('Ten questions with a number for an answer. You do not have to know it. For each one give a range: from the smallest to the largest value, so that you are 90% sure the answer lies inside.', 'Dziesięć pytań, na które odpowiedzią jest liczba. Nie musisz jej znać. Do każdego podaj przedział: od najmniejszej do największej wartości, tak żeby mieć 90% pewności, że odpowiedź jest w środku.') }),
      el('p', { class: 'hint', text: L('If you judge yourself well, 9 of your 10 ranges hold the answer. Most people get about 5.', 'Kto dobrze ocenia swoją wiedzę, trafia w 9 z 10 przedziałów. Większość ludzi trafia w około 5.') }),
      el('div', { class: 'row' }, el('button', { class: 'btn big', type: 'button', id: 'start', onclick: startQuiz }, L('Start', 'Zacznij')))];
  } else if (z.i >= z.list.length) {
    var hits = z.got.filter(function (g) { return g.hit; }).length, n = z.list.length;
    kids = [el('h2', { tabindex: '-1', text: L('Your result', 'Twój wynik') }),
      el('p', { class: 'score', role: 'status' }, hits + ' / ' + n, ' ', el('small', { text: L('ranges held the answer', 'przedziałów zmieściło odpowiedź') })),
      el('p', { text: verdict(hits, n) }),
      el('ul', { class: 'answers' }, z.list.map(function (q, i) {
        var g = z.got[i];
        return el('li', null, el('i', { class: g.hit ? 'in1' : 'in0', role: 'img', 'aria-label': g.hit ? L('inside', 'w przedziale') : L('outside', 'poza przedziałem'), text: g.hit ? '✓' : '✗' }),
          el('span', null, T(q.q) + ': ', el('b', { text: answer(q) }), el('small', { text: L('Your range: ', 'Twój przedział: ') + withUnit(say(g.lo, q.year) + ' – ' + say(g.hi, q.year), q) })));
      })),
      el('div', { class: 'row' }, el('button', { class: 'btn', type: 'button', id: 'start', onclick: startQuiz }, L('Once more, other questions', 'Jeszcze raz, inne pytania')))];
  } else {
    var q = z.list[z.i], unit = T(q.unit), g = z.got[z.i];
    var field = function (id, label, value) {
      return el('div', null, el('label', { class: 'lab', for: id }, label, unit ? el('span', { class: 'unit', text: ' (' + unit + ')' }) : null),
        el('input', { class: 'in', id: id, type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '24', value: value, readOnly: z.told, onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); checkRange(); } } }));
    };
    var lo = field('lo', L('From', 'Od'), z.told ? say(g.lo, q.year) : ''), hi = field('hi', L('To', 'Do'), z.told ? say(g.hi, q.year) : '');
    ui.lo = lo.querySelector('input'); ui.hi = hi.querySelector('input');
    ui.qnote = el('p', { class: 'msg bad', role: 'alert', text: S.quizNote });
    kids = [el('p', { class: 'qn', text: L('Question ', 'Pytanie ') + (z.i + 1) + L(' of ', ' z ') + z.list.length }),
      el('h2', { tabindex: '-1', text: T(q.q) }),
      el('div', { class: 'range' }, lo, hi),
      z.told ? el('div', { class: 'told msg ' + (g.hit ? 'good' : 'bad'), role: 'status' },
        el('b', { text: g.hit ? L('Inside your range.', 'W Twoim przedziale.') : L('Outside your range.', 'Poza Twoim przedziałem.') }),
        el('span', null, L('The answer: ', 'Odpowiedź: '), el('b', { text: answer(q) })),
        el('span', { class: 'hint', text: T(q.src) })) : ui.qnote,
      el('div', { class: 'row' }, z.told
        ? el('button', { class: 'btn big', type: 'button', id: 'next', onclick: nextQuestion }, z.i === z.list.length - 1 ? L('Show the result', 'Pokaż wynik') : L('Next question', 'Następne pytanie'))
        : el('button', { class: 'btn big', type: 'button', id: 'check', onclick: checkRange }, L('Check', 'Sprawdź')))];
  }
  box.replaceChildren.apply(box, kids);
}

/* ---- good to know. Written for this tool. ---- */

var FACTS = [
  { tag: ['Planning fallacy', 'Błąd planowania'], title: ['We plan for the best case', 'Planujemy pod najlepszy przebieg'],
    text: ['Daniel Kahneman and Amos Tversky described it in 1979: when we plan, we picture the case in which nothing goes wrong. Knowing that similar jobs ran late does not help much. The next one still feels different.', 'Daniel Kahneman i Amos Tversky opisali to w 1979 roku: planując, wyobrażamy sobie przebieg, w którym nic się nie psuje. Wiedza, że podobne zadania się spóźniały, niewiele pomaga. Następne i tak wydaje się inne.'] },
  { tag: ['Anchoring', 'Zakotwiczenie'], title: ['The first number sticks', 'Pierwsza liczba zostaje w głowie'],
    text: ['Amos Tversky and Daniel Kahneman showed in 1974 that a number heard first pulls later guesses towards itself, even a random one. That is why everybody picks a card in secret and all cards are turned over at once.', 'Amos Tversky i Daniel Kahneman pokazali w 1974 roku, że liczba usłyszana jako pierwsza przyciąga do siebie późniejsze oceny, nawet gdy jest przypadkowa. Dlatego każda osoba wybiera kartę po cichu, a wszystkie karty odkrywa się jednocześnie.'] },
  { tag: ['The cards', 'Karty'], title: ['The talk is worth more than the number', 'Rozmowa jest warta więcej niż liczba'],
    text: ['James Grenning described estimating with cards in 2002. It grew out of Wideband Delphi, a method of Barry Boehm and John Farquhar from the 1970s. When two people show 2 and 13, they understood the job differently. Finding that out is the point.', 'James Grenning opisał szacowanie kartami w 2002 roku. Wyrosło ono z metody Wideband Delphi Barry’ego Boehma i Johna Farquhara z lat 70. Gdy dwie osoby pokazują 2 i 13, to znaczy, że inaczej zrozumiały zadanie. Właśnie o to odkrycie chodzi.'] },
  { tag: ['The scale', 'Skala'], title: ['Why the steps grow', 'Dlaczego odstępy rosną'],
    text: ['The cards go 1, 2, 3, 5, 8, 13, 21 because the bigger the job, the less we know about it. Telling 2 from 3 is easy. Telling 20 from 21 is pretending. A big number says: we are not sure.', 'Na kartach jest 1, 2, 3, 5, 8, 13, 21, bo im większe zadanie, tym mniej o nim wiemy. Łatwo odróżnić 2 od 3. Odróżnianie 20 od 21 to udawanie. Duża liczba mówi: nie mamy pewności.'] },
  { tag: ['Overconfidence', 'Nadmierna pewność'], title: ['Sure in 9 of 10, right in 5', 'Pewność na 9 z 10, trafienie w 5'],
    text: ['People asked for a range they are 90% sure of often catch the true value only about half of the time. Feeling sure is not the same as knowing. The warm-up in this tool lets you check your own ranges.', 'Osoby proszone o przedział, którego są pewne na 90%, często trafiają w prawdziwą wartość tylko mniej więcej w połowie przypadków. Poczucie pewności to nie to samo co wiedza. W rozgrzewce w tym narzędziu sprawdzisz własne przedziały.'] },
  { tag: ['Hofstadter’s law', 'Prawo Hofstadtera'], title: ['It takes longer than you think', 'Potrwa dłużej, niż myślisz'],
    text: ['Douglas Hofstadter wrote in 1979 that a job always takes longer than expected, even when you allow for this very rule. A joke, and a fair picture of most projects.', 'Douglas Hofstadter napisał w 1979 roku, że zadanie zawsze trwa dłużej, niż się spodziewasz, nawet gdy weźmiesz tę regułę pod uwagę. Żart, a zarazem uczciwy obraz większości projektów.'] },
  { tag: ['Parkinson’s law', 'Prawo Parkinsona'], title: ['Work fills the time it gets', 'Praca wypełnia czas, który dostanie'],
    text: ['C. Northcote Parkinson noted in 1955 that work stretches to fill the time set aside for it. A task that got five days rarely ends on the third. A generous estimate tends to be used up.', 'C. Northcote Parkinson zauważył w 1955 roku, że praca rozciąga się na cały czas, jaki na nią przeznaczono. Zadanie, które dostało pięć dni, rzadko kończy się trzeciego. Hojny szacunek zwykle zostaje wykorzystany do końca.'] },
  { tag: ['Brooks’s law', 'Prawo Brooksa'], title: ['More people, later finish', 'Więcej osób, późniejszy koniec'],
    text: ['Fred Brooks wrote in 1975 that adding people to a late software project makes it later. New people need time to learn, and those who teach them stop building. Every new person also means more talking.', 'Fred Brooks napisał w 1975 roku, że dokładanie ludzi do spóźnionego projektu informatycznego opóźnia go jeszcze bardziej. Nowe osoby muszą się wdrożyć, a te, które je wdrażają, w tym czasie nie budują. Każda nowa osoba to też więcej rozmów.'] },
  { tag: ['Goodhart’s law', 'Prawo Goodharta'], title: ['A measure turned into a goal stops measuring', 'Miara, która stała się celem, przestaje mierzyć'],
    text: ['The economist Charles Goodhart observed it in 1975. When people are judged by how well they hit their estimates, they start to pad them. The numbers look fine and say less.', 'Ekonomista Charles Goodhart zauważył to w 1975 roku. Gdy ludzi ocenia się z trafności ich szacunków, zaczynają je zawyżać. Liczby wyglądają dobrze, a mówią coraz mniej.'] },
  { tag: ['Cone of uncertainty', 'Stożek niepewności'], title: ['Early estimates are wide', 'Wczesne szacunki są szerokie'],
    text: ['Barry Boehm (1981) and later Steve McConnell showed that at the very start of a software project an honest estimate can be wrong four times over, in either direction. The range gets narrower only as the work goes on and questions get answered.', 'Barry Boehm (1981), a po nim Steve McConnell pokazali, że na samym początku projektu informatycznego uczciwy szacunek może się mylić czterokrotnie, w obie strony. Przedział zwęża się dopiero w trakcie pracy, gdy kolejne pytania dostają odpowiedź.'] },
  { tag: ['Ninety-ninety rule', 'Reguła 90–90'], title: ['The last tenth takes as long as the rest', 'Ostatnia dziesiąta część trwa tyle, co reszta'],
    text: ['Tom Cargill of Bell Labs joked that the first 90% of the code takes 90% of the time, and the last 10% takes another 90%. Jon Bentley printed it in 1985. “Almost done” can last for weeks.', 'Tom Cargill z Bell Labs żartował, że pierwsze 90% kodu zajmuje 90% czasu, a ostatnie 10% zajmuje kolejne 90%. Jon Bentley ogłosił to drukiem w 1985 roku. „Prawie gotowe” potrafi trwać tygodniami.'] },
  { tag: ['The view from outside', 'Spojrzenie z zewnątrz'], title: ['Ask how long it took others', 'Sprawdź, ile to trwało u innych'],
    text: ['Instead of adding up the steps of your own plan, look at how similar jobs really went. Daniel Kahneman and Dan Lovallo called it the outside view (1993). Bent Flyvbjerg forecasts large projects this way. Past delays are already counted in.', 'Zamiast sumować kroki własnego planu, sprawdź, jak naprawdę przebiegały podobne zadania. Daniel Kahneman i Dan Lovallo nazwali to spojrzeniem z zewnątrz (1993). Bent Flyvbjerg prognozuje tak wielkie projekty. Dawne opóźnienia są już w tym policzone.'] },
  { tag: ['Three numbers', 'Trzy liczby'], title: ['Best case, likely, worst case', 'Najlepiej, najpewniej, najgorzej'],
    text: ['The PERT method, made for the US Navy in 1958, asks for three numbers: the best case (O), the most likely one (M) and the worst case (P). The expected time is (O + 4M + P) / 6. Saying the worst case out loud is half of the gain.', 'Metoda PERT, opracowana w 1958 roku dla marynarki wojennej USA, prosi o trzy liczby: najlepszy przypadek (O), najbardziej prawdopodobny (M) i najgorszy (P). Oczekiwany czas to (O + 4M + P) / 6. Samo nazwanie najgorszego przypadku na głos daje połowę korzyści.'] },
  { tag: ['Counting', 'Liczenie'], title: ['Count instead of guessing', 'Liczyć zamiast zgadywać'],
    text: ['Some teams stop estimating. They cut the work into small pieces of similar size and count how many get done in a week. The talk under the name #NoEstimates began around 2012. From such counts a computer can play out many possible futures and give the odds for a date.', 'Niektóre zespoły przestają szacować. Tną pracę na małe kawałki podobnej wielkości i liczą, ile kończą w tydzień. Dyskusja pod hasłem #NoEstimates zaczęła się około 2012 roku. Z takich liczb komputer potrafi rozegrać wiele możliwych przebiegów i podać szanse na dany termin.'] }
];
function stepFact(by) { S.fact = (S.fact + by + FACTS.length) % FACTS.length; drawFact(); }
function drawFact() {
  var f = FACTS[S.fact];
  ui.fact.replaceChildren(el('p', { class: 'tag', text: T(f.tag) }), el('h2', { text: T(f.title) }), el('p', { text: T(f.text) }));
  ui.fn.textContent = (S.fact + 1) + ' / ' + FACTS.length;
}

/* ---- the screen ---- */

/** Brings the cards, their meanings and the sheet for the printer up to date. */
function refresh() {
  var list = cards();
  ui.grid.replaceChildren.apply(ui.grid, list.map(function (c) {
    var b = el('button', { class: 'pc', type: 'button', 'data-v': c.key === 'c' ? 'break' : c.key === 'q' ? '?' : c.v, 'aria-label': c.v === nameOf(c) ? c.v : c.v + ', ' + nameOf(c), onclick: function () { hold(c, b); } },
      el('span', { class: c.v.length > 3 ? 'v long' : 'v', text: c.v }), picture(c.key), el('span', { class: 'n', text: nameOf(c) }));
    return b;
  }));
  ui.means.replaceChildren.apply(ui.means, list.map(function (c) {
    return el('li', null, el('span', { class: 'th' }, picture(c.key), c.key === 'c' ? null : el('b', { text: c.v })), el('div', null, el('h3', { text: nameOf(c) }), el('p', { text: T(LEVELS[c.say || c.key].more || LEVELS[c.say || c.key].desc) })));
  }));
  ui.sheet.replaceChildren.apply(ui.sheet, list.map(function (c) {
    return el('div', { class: 'pcard' }, el('div', { class: 'ptop' }, picture(c.key), el('span', { class: c.v.length > 3 ? 'pv long' : 'pv', text: c.v })), el('h3', { text: nameOf(c) }), el('p', { text: descOf(c) }));
  }));
  var own = Object.keys(S.pics).length > 0;
  ui.picsNote.textContent = S.picsNote; ui.picsNote.className = S.picsBad ? 'msg bad' : 'msg';
  ui.drop.hidden = !own;
}
function showView(v) {
  S.view = v;
  ui.cardsBox.hidden = v !== 'cards'; ui.warmBox.hidden = v !== 'warm'; ui.factsBox.hidden = v !== 'facts';
}

function draw(body) {
  if (wake) awake(false);
  S.card = null; S.quizNote = '';
  var view = function (v, text) {
    return el('label', null, el('input', { type: 'radio', name: 'view', value: v, checked: S.view === v, onchange: function () { showView(v); } }), el('span', { text: text }));
  };
  var pick = function (s) {
    return el('label', null, el('input', { type: 'radio', name: 'scale', value: s.id, 'aria-label': s.cards.join(', '), checked: S.scale === s.id, onchange: function () { S.scale = s.id; refresh(); } }), el('span', { text: s.label }));
  };

  ui.grid = el('div', { class: 'deckgrid' });
  ui.means = el('ul', { class: 'meanings' });
  ui.sheet = el('div', { class: 'sheet', 'aria-hidden': 'true' });
  ui.picsNote = el('p', { class: 'msg', role: 'status' });
  ui.file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: function (e) { var from = e.target, f = from.files; if (f && f.length) takePictures(f).then(function () { from.value = ''; }); } });
  ui.own = el('button', { class: 'btn quiet', type: 'button', id: 'own', onclick: function () { ui.file.click(); } }, icon('files'), L('Your own pictures', 'Własne obrazki'));
  ui.drop = el('button', { class: 'lk', type: 'button', id: 'drop', hidden: true, onclick: dropPictures }, L('Back to the drawings', 'Wróć do rysunków'));
  ui.cardsBox = el('div', { class: 'cardsBox two', hidden: S.view !== 'cards' },
    el('section', { class: 'card stage', 'aria-label': L('Cards', 'Karty') },
      el('fieldset', { class: 'seg' }, el('legend', { class: 'sr', text: L('Which cards', 'Które karty') }), SCALES.map(pick)),
      el('p', { class: 'hint', text: L('Pick your card without showing it. It opens face down: hold up your phone and turn it over together with the others.', 'Wybierz kartę, nie pokazując jej innym. Otworzy się zakryta: unieś telefon i odkryj ją razem z innymi.') }),
      el('p', { class: 'hint' }, L('Working in different places? ', 'Pracujecie w różnych miejscach? '), el('a', { id: 'room', href: 'https://handytools.it/room/#' + lang, text: L('Open a room and send the link', 'Załóż pokój i wyślij link') }), L('. It needs the internet.', '. Potrzebny jest internet.')),
      ui.grid),
    el('section', { class: 'card side', 'aria-label': L('What the cards mean', 'Co znaczą karty') },
      el('h2', { text: L('What the cards mean', 'Co znaczą karty') }),
      ui.means,
      el('p', { class: 'hint', text: L('The times are only a hint. Agree in your team on what the cards mean for you.', 'Czasy to tylko podpowiedź. Ustalcie w zespole, co karty znaczą u was.') }),
      el('div', { class: 'row' },
        el('button', { class: 'btn quiet', type: 'button', id: 'print', onclick: function () { window.print(); } }, L('Print the cards', 'Wydrukuj karty')),
        ui.own),
      ui.file, ui.picsNote, ui.drop,
      el('p', { class: 'hint', text: L('Own pictures replace the drawings, one after another, in the order of the cards. A file named like a card (13.png) goes to that card. They stay in this tab and are not sent or stored anywhere.', 'Własne obrazki zastępują rysunki po kolei, w kolejności kart. Plik nazwany jak karta (13.png) trafia na tę kartę. Zostają w tej karcie przeglądarki, nie są nigdzie wysyłane ani zapisywane.') })));

  ui.warm = el('section', { class: 'card one', 'aria-label': L('Warm-up', 'Rozgrzewka') });
  ui.warmBox = el('div', { class: 'warmBox', hidden: S.view !== 'warm' }, ui.warm);

  ui.fact = el('div', { class: 'fact', role: 'status' });
  ui.fn = el('span', { class: 'qn' });
  ui.factsBox = el('div', { class: 'factsBox', hidden: S.view !== 'facts' },
    el('section', { class: 'card one', 'aria-label': L('Good to know', 'Ciekawostki'), onkeydown: function (e) { if (e.key === 'ArrowRight') stepFact(1); if (e.key === 'ArrowLeft') stepFact(-1); } },
      ui.fact,
      el('div', { class: 'nav' },
        el('button', { class: 'btn', type: 'button', id: 'fnext', onclick: function () { stepFact(1); } }, L('Next', 'Następna')),
        el('button', { class: 'btn quiet', type: 'button', id: 'fback', onclick: function () { stepFact(-1); } }, L('Previous', 'Poprzednia')),
        ui.fn)));

  ui.big = el('button', { type: 'button', id: 'big' });
  ui.tip = el('p', { class: 'tip', role: 'status' });
  ui.table = el('dialog', { class: 'show', 'aria-label': L('Your card', 'Twoja karta') }, ui.big, ui.tip,
    el('button', { class: 'btn quiet', type: 'button', id: 'again', onclick: function () { ui.table.close(); } }, icon('back'), L('Pick another card', 'Wybierz inną kartę')));
  ui.table.addEventListener('close', function () { S.card = null; S.up = false; awake(false); if (ui.from && ui.from.isConnected) ui.from.focus(); });

  body.appendChild(el('fieldset', { class: 'seg views' }, el('legend', { class: 'sr', text: L('What to do', 'Co zrobić') }),
    view('cards', L('Cards', 'Karty')), view('warm', L('Warm-up', 'Rozgrzewka')), view('facts', L('Good to know', 'Ciekawostki'))));
  add(body, [ui.cardsBox, ui.warmBox, ui.factsBox, ui.table, ui.sheet]);
  refresh(); drawWarm(); drawFact();
}

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Deck'; },
  /** The sign of this tool: two cards, the front one with a face. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('rect', { x: 4.5, y: 6.5, width: 14, height: 20, rx: 2.5, transform: 'rotate(-13 11.5 26.5)', fill: '#38b0a8', stroke: INK, 'stroke-width': 2.5 }),
      svg('rect', { x: 12.5, y: 5.5, width: 15, height: 21, rx: 2.5, transform: 'rotate(8 20 26.5)', fill: '#ffdc2e', stroke: INK, 'stroke-width': 2.5 }),
      svg('path', { d: 'M17 12.6v.2M23 13.4v.2', stroke: INK, 'stroke-width': 2.6, 'stroke-linecap': 'round' }),
      svg('path', { d: 'M15.6 18.2q3.6 3.4 7.6 1', fill: 'none', stroke: INK, 'stroke-width': 2, 'stroke-linecap': 'round' }));
  },
  about: function () {
    return {
      does: [
        L('Cards for judging together how complex a task or a problem is. Everybody opens the tool on their own phone, picks a card, holds the phone up and turns the card over at the same moment as the others.', 'Karty do wspólnej oceny złożoności zadania albo problemu. Każda osoba otwiera narzędzie na swoim telefonie, wybiera kartę, unosi telefon i odkrywa kartę w tej samej chwili co pozostali.'),
        L('It also explains what each card means, prints the cards on paper, and has a warm-up that shows how sure of yourself you are.', 'Wyjaśnia też, co znaczy każda karta, drukuje karty na papierze i ma rozgrzewkę, która pokazuje, jak dużą masz pewność siebie.')
      ],
      data: [
        L('Your card, your answers in the warm-up and your own pictures stay in this tab. Close the tab and they are gone. Nobody else sees your card until you show your screen.', 'Twoja karta, odpowiedzi w rozgrzewce i własne obrazki zostają w tej karcie przeglądarki. Gdy ją zamkniesz, znikają. Nikt nie widzi Twojej karty, dopóki nie pokażesz ekranu.')
      ],
      cannot: [
        L('It does not connect the phones and does not count the result. When you work in different places, open a room at handytools.it/room/: it needs the internet and our server.', 'Nie łączy telefonów ze sobą i nie liczy wyniku. Gdy pracujecie w różnych miejscach, załóż pokój pod handytools.it/room/: potrzebny jest internet i nasz serwer.'),
        L('It does not remember anything: not the scale, not your own pictures, not the result of the warm-up.', 'Niczego nie pamięta: ani wybranej skali, ani własnych obrazków, ani wyniku rozgrzewki.'),
        L('It takes ' + FILES + ' own pictures at most, each up to ' + FILE_MB + ' MB.', 'Przyjmuje najwyżej ' + FILES + ' własnych obrazków, każdy do ' + FILE_MB + ' MB.'),
        L('The answers in the warm-up are rounded. Some of them change with new measurements.', 'Odpowiedzi w rozgrzewce są zaokrąglone. Niektóre zmieniają się po nowych pomiarach.')
      ],
      rights: [
        L('The drawings on the cards and all texts were made for this tool. Own pictures that you put on the cards are yours to answer for.', 'Rysunki na kartach i wszystkie teksty powstały dla tego narzędzia. Za własne obrazki, które umieszczasz na kartach, odpowiadasz samodzielnie.'),
        L('This way of estimating with cards is widely known as planning poker. Planning Poker is a trademark of Mountain Goat Software, LLC, registered in the USA. Handy Deck is not connected with that company.', 'Ten sposób szacowania kartami jest powszechnie znany jako planning poker. Planning Poker to znak towarowy firmy Mountain Goat Software, LLC, zarejestrowany w USA. Handy Deck nie jest z tą firmą związany.')
      ]
    };
  },
  draw: draw
});
