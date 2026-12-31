/* ---------------------------------------------------------------------------
   Handy Wheel.
   Draws one entry from a list, or splits the list into groups.
   The wheel comes from Handy Board (the same authors); here it is rewritten without React and without a server.
   --------------------------------------------------------------------------- */

var MAX = 300;        // entries at most
var LEN = 60;         // characters in one entry at most
var NAMED = 60;       // with more entries the names on the wheel could not be read
var SPIN_MS = 5500;
var R = 90;           // radius of the wheel in its own units
var INK = '#16231f';
/* Colours of the slices. Each is light enough for dark writing (checked in the tests: contrast 4.5 or more). */
var PAINT = ['#FFD24A', '#3DB3A3', '#F4805F', '#7F97F0', '#F7A63C', '#A88FE6', '#7CBF5A', '#EE7FA8'];
var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/* Everything the tool knows. It lives only in memory: closing the tab forgets it. */
var S = {
  text: '',            // the list as typed
  names: [],           // the list as used: trimmed, without empty lines
  out: [],             // already drawn, when each one is drawn only once
  once: false,
  view: 'wheel',       // 'wheel' or 'groups'
  turn: 0,             // how far the wheel is turned, in degrees
  spin: null,          // the spin that is running: { from, to, at, win, name }
  won: null,           // the last result: { i, name }
  pic: null,           // the list as the wheel shows it after a draw "only once": the winner is already off the list, but stays on the picture
  fresh: false,        // the result has just come: show the confetti once
  by: 'count',         // groups: 'count' (how many groups) or 'size' (how many in a group)
  n: '2',
  groups: null,
  groupsNote: ''
};
var ui = {};           // parts of the screen that change
var raf = 0;

/** A whole number from 0 to n - 1, every one equally likely. From the system's source of randomness, not from Math.random. */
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
/** One entry per line. Tabs also divide, so a column pasted from a spreadsheet works. */
function lines(text) {
  return text.split(/[\n\r\t]+/).map(function (x) { return x.trim().slice(0, LEN); }).filter(Boolean);
}
/** Neighbours always differ, also where the last slice meets the first one. */
function tint(i, n) { return PAINT[i === n - 1 && n > 1 && i % PAINT.length === 0 ? 3 : i % PAINT.length]; }
function calm() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
function mod360(d) { return ((d % 360) + 360) % 360; }

var ruler = document.createElement('canvas').getContext('2d');
/** Width of a bold text in the wheel's units. */
function textW(s, f) { ruler.font = '700 100px ' + FONT; return ruler.measureText(s).width * f / 100; }
function cut(s, w, f) {
  if (textW(s, f) <= w) return s;
  var r = s;
  while (r && textW(r + '…', f) > w) r = r.slice(0, -1);
  return r.trim() + '…';
}
/** A point on a circle: 0 degrees is at the top, angles grow clockwise. */
function at(deg, r) { var a = deg * Math.PI / 180; return (Math.sin(a) * r).toFixed(2) + ' ' + (-Math.cos(a) * r).toFixed(2); }

/** Reads the list from the text field. */
function takeList(text) {
  S.text = text;
  var all = lines(text);
  S.over = all.length > MAX;
  S.names = all.slice(0, MAX);
  S.won = null; S.pic = null; S.fresh = false; S.groups = null; S.groupsNote = '';
}
/** Writes the list back into the text field, after the tool itself changed it. */
function putList(names) {
  S.names = names; S.text = names.join('\n'); S.over = false;
  if (ui.list) ui.list.value = S.text;
}

/* ---- the wheel ---- */

/** The picture of the wheel. With more than 60 entries it turns without names and the winner is written under it.
    The pointer is a pencil on the right, so the name it shows reads straight, from left to right. */
function disc() {
  var names = S.pic || S.names, n = names.length, step = 360 / Math.max(1, n), fs = Math.max(4.2, Math.min(12, 400 / Math.max(1, n)));
  var won = S.won && !S.spin ? S.won.i : null;
  var ticks = [];
  for (var t = 0; t < 72; t++) ticks.push(svg('path', { class: t % 6 ? 'tick' : 'tick long', d: 'M' + at(t * 5, 100) + 'L' + at(t * 5, t % 6 ? 97 : 94.5) }));
  var slices = [], labels = [];
  if (n < 2) slices.push(svg('circle', { r: R, class: n ? null : 'empty', fill: n ? PAINT[0] : null }));
  else for (var i = 0; i < n; i++) slices.push(svg('path', { d: 'M0 0L' + at(i * step, R) + 'A' + R + ' ' + R + ' 0 ' + (step > 180 ? 1 : 0) + ' 1 ' + at((i + 1) * step, R) + 'Z', fill: tint(i, n), opacity: won === null || won === i ? null : '.32' }));
  if (n <= NAMED) for (var k = 0; k < n; k++) {
    var s = names[k], f = Math.min(fs, Math.max(6, fs * 51 / Math.max(1, textW(s, fs))));
    labels.push(svg('text', { transform: 'rotate(' + ((k + 0.5) * step - 90).toFixed(3) + ')', x: R - 7, dy: (f * 0.34).toFixed(2), 'text-anchor': 'end', 'font-size': f.toFixed(2), 'font-weight': '700', 'font-family': FONT, fill: INK, opacity: won === null || won === k ? null : '.7', text: cut(s, 52, f) }));
  }
  ui.turning = svg('g', { class: 'turning' }, slices, labels);
  ui.pen = svg('g', { class: 'pen' },
    svg('path', { d: 'M84 0L100 -7.5H126V7.5H100Z', fill: '#000', opacity: '.18', transform: 'translate(0 2.5)' }),
    svg('path', { d: 'M100 -7.5H126V7.5H100Z', fill: '#F07A24' }),
    svg('path', { d: 'M100 -2.5H126V2.5H100Z', fill: '#FF9A4D' }),
    svg('path', { d: 'M84 0L100 -7.5V7.5Z', fill: '#F6DDB8' }),
    svg('path', { d: 'M84 0L89.6 -2.6V2.6Z', fill: INK }));
  var label = n ? L('Wheel with ' + n + ' entries', 'Koło, liczba pozycji: ' + n) : L('Empty wheel', 'Puste koło');
  return svg('svg', { class: 'disc', viewBox: '-104 -104 234 208', role: 'img', 'aria-label': label },
    svg('defs', null, svg('radialGradient', { id: 'wh-light' },
      svg('stop', { offset: '0', 'stop-color': '#fff', 'stop-opacity': '.28' }),
      svg('stop', { offset: '.62', 'stop-color': '#fff', 'stop-opacity': '0' }),
      svg('stop', { offset: '1', 'stop-color': '#000', 'stop-opacity': '.14' }))),
    svg('circle', { r: 102, class: 'ring' }), ticks, svg('circle', { r: R, fill: '#fff' }),
    ui.turning, svg('circle', { r: R, fill: 'url(#wh-light)', 'pointer-events': 'none' }), ui.pen);
}
/** Turns the wheel to an angle and bends the pencil. */
function turnTo(deg, push) {
  ui.turning.setAttribute('transform', 'rotate(' + (deg + 90).toFixed(2) + ')');
  ui.pen.setAttribute('transform', 'rotate(' + (push || 0).toFixed(2) + ' 124 0)');
}

/** Draws first, turns later: the result does not depend on how fast or from where the wheel starts. */
function spin() {
  if (S.spin || ui.hub.getAttribute('aria-disabled') === 'true') return;
  S.pic = null;
  var n = S.names.length;
  if (!n) { refresh(); return; }
  var win = fair(n), from = mod360(S.turn);
  var inside = 0.1 + fair(801) / 1000;                 // stops anywhere on the slice, but never on a line
  var goal = 360 - (win + inside) / n * 360;
  S.won = null; S.fresh = false;
  S.spin = { from: from, to: from + (6 + fair(4)) * 360 + mod360(goal - from), at: performance.now(), win: win, name: S.names[win] };
  refresh();
  if (calm()) { finish(); return; }
  var step = 360 / n, last = from;
  var frame = function (now) {
    var s = S.spin; if (!s) return;
    var t = Math.max(0, Math.min(1, (now - s.at) / SPIN_MS)), deg = s.from + (s.to - s.from) * (1 - Math.pow(1 - t, 4));
    // the edge of every slice pushes the pencil a little, the faster the more
    var past = mod360(deg) % step / step, push = Math.min(1, (deg - last) / 3) * Math.max(0, 1 - past * 2.2) * 13;
    last = deg; turnTo(deg, push);
    if (t < 1) raf = requestAnimationFrame(frame); else finish();
  };
  raf = requestAnimationFrame(frame);
}
/** The wheel has stopped: show who was drawn. */
function finish() {
  cancelAnimationFrame(raf);
  var s = S.spin; if (!s) return;
  S.turn = mod360(s.to); S.spin = null;
  settle(s);
  S.fresh = true; refresh(); S.fresh = false;
}
/** Writes down the result. With "only once" the winner leaves the list at once and goes to "Already drawn".
    The picture of the wheel keeps the winner until the next spin, so everybody can read who it was. */
function settle(s) {
  S.won = { i: s.win, name: s.name };
  if (S.once) { S.pic = S.names; S.out.push(s.name); putList(S.names.filter(function (_, i) { return i !== s.win; })); }
}
function putBack() {
  var all = S.names.concat(S.out);
  S.out = []; S.won = null; S.pic = null; putList(shuffled(all)); S.turn = fair(3600) / 10;
  refresh(); ui.list.focus();
}

/* ---- groups ---- */

function makeGroups() {
  var n = S.names.length, k = /^\d+$/.test(S.n.trim()) ? parseInt(S.n, 10) : 0;
  S.groups = null; S.groupsNote = '';
  if (n < 2) S.groupsNote = L('Add at least two entries to the list.', 'Dopisz do listy co najmniej dwie pozycje.');
  else if (k < 1) S.groupsNote = L('Type a whole number, 1 or more.', 'Wpisz liczbę całkowitą, 1 albo więcej.');
  else {
    var count = S.by === 'count' ? Math.min(k, n) : Math.ceil(n / k);
    var order = shuffled(S.names), groups = [];
    for (var g = 0; g < count; g++) groups.push([]);
    order.forEach(function (name, i) { groups[i % count].push(name); });
    S.groups = groups;
    if (S.by === 'count' && k > n) S.groupsNote = L('There are fewer entries than groups, so each entry is alone.', 'Pozycji jest mniej niż grup, więc każda pozycja jest osobno.');
  }
  refresh();
}
function groupsText() {
  return S.groups.map(function (g, i) { return L('Group ', 'Grupa ') + (i + 1) + ': ' + g.join(', '); }).join('\n');
}

/* ---- the screen ---- */

/** Brings the changing parts of the screen up to date. The text field itself is never rebuilt, so typing is not disturbed. */
function refresh() {
  var n = S.names.length, busy = !!S.spin, left = n;
  ui.holder.replaceChildren(disc());
  turnTo(S.turn, 0);
  // while it turns the button only says it is off: a truly switched-off button would lose the keyboard focus
  ui.hub.disabled = !left && !busy;
  ui.hub.setAttribute('aria-disabled', String(busy));
  ui.hub.textContent = busy ? '…' : L('Spin', 'Zakręć');
  ui.hub.setAttribute('aria-label', busy ? L('Spinning', 'Losuję') : L('Spin the wheel', 'Zakręć kołem'));
  ui.count.textContent = String(n);
  ui.list.readOnly = busy;
  ui.shuffle.disabled = busy || n < 2;
  ui.once.disabled = busy;
  ui.over.textContent = S.over ? L('The list is too long. Only the first ' + MAX + ' entries are used.', 'Lista jest za długa. Używam tylko pierwszych ' + MAX + ' pozycji.') : '';
  // the result
  var note = null;
  if (busy) note = el('span', { class: 'sr', text: L('Spinning…', 'Losuję…') });
  else if (S.won) note = el('div', { class: 'drawn' }, el('small', { text: L('Drawn', 'Wylosowano') }), el('b', { class: S.won.name.length > 16 ? 'long' : null, text: S.won.name }));
  else if (!n) note = el('p', { class: 'hint', text: S.out.length ? L('Everyone has been drawn.', 'Wszystkie pozycje zostały wylosowane.') : L('Type the people or topics into the list. Then spin.', 'Wpisz na listę osoby albo tematy. Potem zakręć.') });
  else if (n > NAMED) note = el('p', { class: 'hint', text: L('With more than ' + NAMED + ' entries the wheel turns without names. The result shows up here.', 'Przy ponad ' + NAMED + ' pozycjach koło kręci się bez napisów. Wynik pojawi się tutaj.') });
  // the line is read aloud, so it changes only when it says something new
  var says = lang + (busy ? 'busy' : '') + (S.won ? 'won' + S.won.i + S.won.name : '') + '|' + (note ? note.textContent : '');
  if (says !== ui.won.says || S.fresh) { ui.won.says = says; ui.won.replaceChildren(note || ''); }
  var bits = [];
  if (S.fresh && !calm()) for (var i = 0; i < 26; i++) bits.push(el('i', { style: { '--a': (i * 137.5) + 'deg', '--d': (110 + (i * 53) % 90) + 'px', '--w': ((i % 5) * 35) + 'ms', background: PAINT[i % PAINT.length] } }));
  ui.bits.replaceChildren.apply(ui.bits, bits);
  // already drawn
  ui.outs.hidden = !S.out.length;
  ui.outNames.replaceChildren.apply(ui.outNames, S.out.map(function (s) { return el('li', null, el('s', { text: s })); }));
  ui.back.disabled = busy;
  // groups
  ui.groupsNote.textContent = S.groupsNote;
  ui.groups.replaceChildren.apply(ui.groups, (S.groups || []).map(function (g, i) {
    return el('li', null, el('b', { text: L('Group ', 'Grupa ') + (i + 1) }), el('small', { text: ' · ' + g.length }), el('span', { text: g.join(', ') }));
  }));
  ui.copy.hidden = !S.groups;
  ui.go.textContent = S.groups ? L('Split again', 'Podziel jeszcze raz') : L('Split into groups', 'Podziel na grupy');
}

function draw(body) {
  cancelAnimationFrame(raf);
  if (S.spin) { var s = S.spin; S.turn = mod360(s.to); S.spin = null; settle(s); }   // the language changed during a spin
  S.groupsNote = '';
  var view = function (v) {
    return el('label', null, el('input', { type: 'radio', name: 'view', value: v, checked: S.view === v, onchange: function () { S.view = v; ui.wheelBox.hidden = v !== 'wheel'; ui.groupsBox.hidden = v !== 'groups'; ui.onceBox.hidden = v !== 'wheel'; } }),
      el('span', { text: v === 'wheel' ? L('Draw one', 'Wylosuj jedno') : L('Split into groups', 'Podziel na grupy') }));
  };
  var by = function (v) {
    return el('label', null, el('input', { type: 'radio', name: 'by', value: v, checked: S.by === v, onchange: function () { S.by = v; ui.nLab.textContent = nLabel(); } }),
      el('span', { text: v === 'count' ? L('I set the number of groups', 'Podaję liczbę grup') : L('I set the group size', 'Podaję wielkość grupy') }));
  };
  var nLabel = function () { return S.by === 'count' ? L('How many groups', 'Ile grup') : L('How many in a group, at most', 'Ile najwyżej w jednej grupie'); };

  ui.holder = el('div', { class: 'holder' });
  ui.hub = el('button', { class: 'hub', type: 'button', onclick: spin });
  ui.won = el('div', { class: 'won', role: 'status' });
  ui.bits = el('div', { class: 'bits', 'aria-hidden': 'true' });
  ui.wheelBox = el('div', { class: 'wh', hidden: S.view !== 'wheel' }, el('div', { class: 'turn' }, ui.holder, ui.hub, ui.bits), ui.won);

  ui.nLab = el('label', { class: 'lab', for: 'gn', text: nLabel() });
  ui.groupsNote = el('p', { class: 'msg', role: 'status' });
  ui.groups = el('ol', { class: 'groups' });
  ui.go = el('button', { class: 'btn big', type: 'button', onclick: makeGroups });
  ui.copy = el('button', { class: 'btn quiet', type: 'button', onclick: function () { copyText(groupsText()); } }, icon('copy'), L('Copy the result', 'Skopiuj wynik'));
  ui.groupsBox = el('div', { class: 'gr', hidden: S.view !== 'groups' },
    el('fieldset', { class: 'seg' }, el('legend', { class: 'sr', text: L('How to split', 'Jak podzielić') }), by('count'), by('size')),
    el('div', { class: 'gn' }, ui.nLab, el('input', { class: 'in', id: 'gn', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '3', value: S.n, oninput: function (e) { S.n = e.target.value; }, onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); makeGroups(); } } })),
    el('div', { class: 'row' }, ui.go, ui.copy),
    ui.groupsNote, ui.groups,
    el('p', { class: 'hint', text: L('Everyone on the list is dealt out at random. Group sizes differ by one at most.', 'Wszystkie pozycje z listy są rozdawane losowo. Grupy różnią się wielkością najwyżej o jeden.') }));

  ui.count = el('span', { class: 'count' });
  ui.list = el('textarea', { class: 'in', id: 'list', rows: '11', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'words', placeholder: L('Ada\nBen\nChen', 'Ada\nBolek\nCelina'), value: S.text,
    oninput: function (e) { takeList(e.target.value); refresh(); } });
  ui.shuffle = el('button', { class: 'btn quiet', type: 'button', onclick: function () { S.won = null; S.pic = null; putList(shuffled(S.names)); S.turn = fair(3600) / 10; refresh(); } }, icon('shuffle'), L('Shuffle', 'Przemieszaj'));
  ui.once = el('input', { type: 'checkbox', checked: S.once, onchange: function (e) { S.once = e.target.checked; refresh(); } });
  ui.over = el('p', { class: 'msg bad', role: 'status' });
  ui.outNames = el('ul', null);
  ui.back = el('button', { class: 'lk', type: 'button', onclick: putBack }, L('Put them back on the list', 'Przywróć na listę'));
  ui.outs = el('div', { class: 'outs', hidden: true }, el('h3', { text: L('Already drawn', 'Już wylosowane') }), ui.outNames, ui.back);

  body.appendChild(el('div', { class: 'two' },
    el('section', { class: 'card stage', 'aria-label': L('Drawing', 'Losowanie') },
      el('fieldset', { class: 'seg' }, el('legend', { class: 'sr', text: L('What to do', 'Co zrobić') }), view('wheel'), view('groups')),
      ui.wheelBox, ui.groupsBox),
    el('section', { class: 'card side', 'aria-label': L('List', 'Lista') },
      el('label', { class: 'lab', for: 'list' }, L('People or topics, one per line', 'Osoby albo tematy, każda pozycja w osobnej linii'), ' ', ui.count),
      ui.list, ui.over,
      el('div', { class: 'row' }, ui.shuffle),
      ui.onceBox = el('label', { class: 'check', hidden: S.view !== 'wheel' }, ui.once, el('span', { text: L('Draw each one only once', 'Każdą pozycję losuj tylko raz') })),
      ui.outs,
      el('p', { class: 'hint', text: L('The list stays in this tab. It is not sent or stored anywhere.', 'Lista zostaje w tej karcie. Nie jest nigdzie wysyłana ani zapisywana.') }))));
  refresh();
}

start({
  id: META.id, version: META.version, date: META.date,
  name: function () { return 'Handy Wheel'; },
  /** The sign of this tool: a wheel with a pencil for a pointer. */
  mark: function () {
    return svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' },
      svg('circle', { cx: 14, cy: 16, r: 11.5, fill: '#ffdc2e', stroke: '#0e2b20', 'stroke-width': 2.5 }),
      svg('path', { d: 'M14 16V4.5M14 16l10 5.7M14 16L4 21.7', stroke: '#0e2b20', 'stroke-width': 2, fill: 'none' }),
      svg('path', { d: 'M21 16l5-3.5h5v7h-5z', fill: '#f2ae22', stroke: '#0e2b20', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  },
  about: function () {
    return {
      does: [L('Draws one person or topic from your list, or splits the whole list into groups.', 'Losuje jedną osobę albo jeden temat z Twojej listy albo dzieli całą listę na grupy.')],
      data: [
        L('The list stays in this tab. Close the tab and it is gone.', 'Lista zostaje w tej karcie. Gdy zamkniesz kartę, znika.'),
        L('Your device does the drawing. It uses the browser’s source of random numbers made for cryptography, so every entry has the same chance. The result is drawn first. The turning wheel only shows it.', 'Losuje Twoje urządzenie. Używa wbudowanego w przeglądarkę źródła liczb losowych do zastosowań kryptograficznych, więc każda pozycja ma taką samą szansę. Wynik jest losowany najpierw. Kręcące się koło tylko go pokazuje.')
      ],
      cannot: [
        L('Everyone sees the wheel only on their own screen. It cannot show the same spin on several devices.', 'Każda osoba widzi koło tylko na swoim ekranie. Nie da się pokazać tego samego obrotu na kilku urządzeniach.'),
        L('It does not remember the list. Keep it in a text file and paste it in.', 'Nie pamięta listy. Trzymaj ją w pliku tekstowym i wklejaj.'),
        L('It takes ' + MAX + ' entries at most, each up to ' + LEN + ' characters. With more than ' + NAMED + ' entries the wheel turns without names.', 'Przyjmuje najwyżej ' + MAX + ' pozycji, każda do ' + LEN + ' znaków. Przy ponad ' + NAMED + ' pozycjach koło kręci się bez napisów.'),
        L('It keeps no record of the draws. Do not use it where a draw has to be proven later, for example for a lottery with prizes.', 'Nie zapisuje przebiegu losowań. Nie używaj go tam, gdzie losowanie trzeba później udowodnić, na przykład w loterii z nagrodami.')
      ]
    };
  },
  draw: draw
});
