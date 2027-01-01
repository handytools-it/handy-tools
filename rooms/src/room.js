// SPDX-License-Identifier: AGPL-3.0-or-later
/* Handy Deck: online rooms UI.
   Combined at build time with helpers from kit.js and scales/faces from deck.js. */

var ROOM_ID_RE = /^[A-Za-z0-9_-]{12,40}$/;

var HOST_AWAY_MS = 10000; // a page loaded again is back sooner

var S = {
  screen: 'start',     // 'start', 'loading', 'join', 'room', 'ended'
  hostAway: null,      // who leads but is gone, and since when
  roomId: null,
  token: null,
  personId: null,
  joinInfo: null,      // { exists, hasPassword }
  state: null,         // latest server snapshot
  connected: false,
  error: '',
  endReason: '',       // 'not_found', 'removed', 'closed', 'expired'
  createScale: 'fib',
  settingsOpen: false,
  confirmClose: false,
  menuPersonId: null,
  prevAllVoted: false,
  prevPhase: null,
  justRevealed: false,
  lastStateJson: '',
  lastHandKey: ''
};

var ui = {};
var streamAbort = null;
var reconnectTimer = 0;
var reconnectDelay = 1000;
var pendingNav = 0;

function T(pair) { return L(pair[0], pair[1]); }

function scaleById(id) {
  for (var i = 0; i < SCALES.length; i++) {
    if (SCALES[i].id === id) return SCALES[i];
  }
  return SCALES[0];
}

function cardsForScale(scaleId) {
  var s = scaleById(scaleId);
  var out = s.cards.map(function (v, i) {
    return { code: v, label: v, key: s.levels[i] };
  });
  out.push({ code: '?', label: s.idea.v, key: 'q', say: s.idea.say });
  out.push({ code: 'break', label: L('Break', 'Przerwa'), key: 'c' });
  return out;
}

function cardName(c) { return T(LEVELS[c.say || c.key].name); }

function peopleCountText(n) {
  if (lang !== 'pl') return n === 1 ? '1 person' : n + ' people';
  if (n === 1) return '1 osoba';
  var mod10 = n % 10, mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return n + ' osoby';
  return n + ' osób';
}

function seatStorageKey(roomId) { return 'handy-room:' + roomId; }

function loadSeat(roomId) {
  try {
    var rawSeat = sessionStorage.getItem(seatStorageKey(roomId));
    if (!rawSeat) return null;
    var parsed = JSON.parse(rawSeat);
    if (parsed && typeof parsed.token === 'string' && typeof parsed.personId === 'string') {
      return parsed;
    }
  } catch (e) {}
  return null;
}

function saveSeat(roomId, token, personId) {
  try {
    sessionStorage.setItem(seatStorageKey(roomId), JSON.stringify({ token: token, personId: personId }));
  } catch (e) {}
}

function clearSeat(roomId) {
  if (!roomId) return;
  try { sessionStorage.removeItem(seatStorageKey(roomId)); } catch (e) {}
}

function errorText(code, status) {
  if (code === 'invalid_name') return L('Enter a name (1 to 30 characters).', 'Wpisz imię (od 1 do 30 znaków).');
  if (code === 'invalid_password') return L('Password must have 4 to 100 characters.', 'Hasło musi mieć od 4 do 100 znaków.');
  if (code === 'access_denied') return L('Could not join. Check the password and try again.', 'Nie udało się dołączyć. Sprawdź hasło i spróbuj ponownie.');
  if (code === 'too_many_attempts') return L('Too many wrong tries. Wait a while and try again.', 'Za dużo błędnych prób. Poczekaj chwilę i spróbuj ponownie.');
  if (code === 'room_full') return L('This room is full.', 'Ten pokój jest pełny.');
  if (code === 'server_full') return L('Too many rooms are open right now. Try again later.', 'Otwartych jest teraz za dużo pokoi. Spróbuj później.');
  if (code === 'rate_limited') return L('Too many requests. Wait a moment and try again.', 'Za dużo żądań. Poczekaj chwilę i spróbuj ponownie.');
  if (code === 'not_found') return L('This room does not exist or has already ended.', 'Ten pokój nie istnieje albo już się skończył.');
  if (code === 'no_such_code') return L('There is no room with this code. Check the digits.', 'Nie ma pokoju z takim kodem. Sprawdź cyfry.');
  if (code === 'round_revealed') return L('Cards are already revealed.', 'Karty są już odkryte.');
  if (code === 'cannot_change_scale_now') return L('Start the next round before changing the scale.', 'Zacznij następną rundę, zanim zmienisz skalę.');
  if (code === 'host_is_here') return L('The host is back.', 'Osoba prowadząca już wróciła.');
  if (code === 'host_only') return L('Only the host can do that.', 'Może to zrobić tylko osoba prowadząca.');
  if (status === 401) return L('Your session in this room ended.', 'Twoja sesja w tym pokoju wygasła.');
  return L('Something went wrong. Try again.', 'Coś poszło nie tak. Spróbuj ponownie.');
}

function apiJson(path, method, body, token) {
  var headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  return fetch(path, {
    method: method,
    headers: headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store'
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      return { ok: res.ok, status: res.status, data: data };
    });
  });
}

function stopStream() {
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  if (streamAbort) {
    streamAbort.abort();
    streamAbort = null;
  }
}

function handleLostSeat(reason) {
  stopStream();
  clearSeat(S.roomId);
  S.token = null;
  S.personId = null;
  S.state = null;
  S.connected = false;
  S.settingsOpen = false;
  S.confirmClose = false;
  S.menuPersonId = null;
  S.lastStateJson = '';
  S.screen = 'ended';
  S.endReason = reason;
  drawScreen();
}

function scheduleReconnect() {
  if (S.connected) {
    S.connected = false;
    updateConnectionBanner();
  }
  clearTimeout(reconnectTimer);
  var delay = reconnectDelay;
  reconnectDelay = Math.min(reconnectDelay * 2, 15000);
  reconnectTimer = setTimeout(function () {
    if (S.screen === 'room' && S.roomId && S.token) startStream();
  }, delay);
}

function handleSseBlock(block) {
  var eventType = 'message';
  var dataLines = [];
  var lines = block.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line || line.charAt(0) === ':') continue;
    var colon = line.indexOf(':');
    var field = colon === -1 ? line : line.slice(0, colon);
    var val = colon === -1 ? '' : line.slice(colon + 1);
    if (val.charAt(0) === ' ') val = val.slice(1);
    if (field === 'event') eventType = val;
    else if (field === 'data') dataLines.push(val);
  }
  if (!dataLines.length) return;
  var payload;
  try { payload = JSON.parse(dataLines.join('\n')); } catch (e) { return; }
  if (eventType === 'state') {
    applyRoomState(payload);
  } else if (eventType === 'removed') {
    handleLostSeat('removed');
  } else if (eventType === 'closed') {
    handleLostSeat(payload.reason === 'expired' ? 'expired' : 'closed');
  }
}

// The server says something at least every 20 seconds. After a change of network a phone can hold a dead line for minutes and show an old table.
var heardAt = 0;
function checkLine(quietFor) {
  if (S.screen !== 'room' || !S.token || Date.now() - heardAt <= quietFor) return;
  if (S.connected) { S.connected = false; updateConnectionBanner(); }
  heardAt = Date.now(); // a new try gets as much time as the old line had
  startStream();
}
setInterval(function () { checkLine(50000); }, 10000);
document.addEventListener('visibilitychange', function () { if (!document.hidden) checkLine(25000); });
window.addEventListener('online', function () { checkLine(-1); });

function startStream() {
  stopStream();
  if (!S.roomId || !S.token) return;
  var ctrl = new AbortController();
  streamAbort = ctrl;
  var myRoomId = S.roomId;
  var myToken = S.token;

  fetch('/room/api/rooms/' + encodeURIComponent(myRoomId) + '/stream', {
    method: 'GET',
    headers: { 'Authorization': 'Bearer ' + myToken, 'Accept': 'text/event-stream' },
    cache: 'no-store',
    signal: ctrl.signal
  }).then(function (res) {
    if (ctrl.signal.aborted) return;
    if (res.status === 401) { handleLostSeat('removed'); return; }
    if (res.status === 404) { handleLostSeat('not_found'); return; }
    if (!res.ok || !res.body) { scheduleReconnect(); return; }

    reconnectDelay = 1000;
    heardAt = Date.now();
    if (!S.connected) {
      S.connected = true;
      updateConnectionBanner();
    }

    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';

    function pump() {
      return reader.read().then(function (chunk) {
        if (ctrl.signal.aborted) return;
        if (chunk.done) {
          if (S.screen === 'room' && S.token === myToken) scheduleReconnect();
          return;
        }
        heardAt = Date.now();
        buf += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
        var idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          var block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          handleSseBlock(block);
        }
        return pump();
      });
    }
    return pump();
  }).catch(function () {
    if (ctrl.signal.aborted) return;
    if (S.screen === 'room' && S.token === myToken) scheduleReconnect();
  });
}

function sendAction(payload) {
  if (!S.roomId || !S.token) return Promise.resolve(null);
  return apiJson('/room/api/rooms/' + encodeURIComponent(S.roomId) + '/action', 'POST', payload, S.token).then(function (r) {
    if (r.status === 401) { handleLostSeat('removed'); return r; }
    if (r.status === 404) { handleLostSeat('not_found'); return r; }
    if (r.status === 409 && r.data && r.data.error === 'stale_round') {
      return apiJson('/room/api/rooms/' + encodeURIComponent(S.roomId) + '/state', 'GET', undefined, S.token).then(function (fresh) {
        if (fresh.ok && fresh.data && fresh.data.state) applyRoomState(fresh.data.state);
        return r;
      }).catch(function () { return r; });
    }
    if (!r.ok) {
      toast(errorText(r.data && r.data.error, r.status));
      return r;
    }
    if (r.data && r.data.closed) {
      handleLostSeat('closed');
      return r;
    }
    if (r.data && r.data.state) {
      applyRoomState(r.data.state);
    }
    return r;
  }).catch(function () {
    toast(L('Could not reach the server. Check your connection.', 'Brak połączenia z serwerem. Sprawdź sieć.'));
    return null;
  });
}

function enterRoom(roomId, token, personId, initialState) {
  S.roomId = roomId;
  S.token = token;
  S.personId = personId;
  S.state = initialState;
  S.error = '';
  S.settingsOpen = false;
  S.confirmClose = false;
  S.menuPersonId = null;
  S.prevAllVoted = Boolean(initialState && initialState.allVoted);
  S.prevPhase = initialState ? initialState.phase : null;
  S.justRevealed = false;
  S.lastStateJson = initialState ? JSON.stringify(Object.assign({}, initialState, { no: 0 })) : '';
  S.lastHandKey = '';
  saveSeat(roomId, token, personId);
  if (location.hash !== '#' + roomId) {
    history.replaceState(null, '', '/room/#' + roomId);
  }
  S.screen = 'room';
  drawScreen();
  startStream();
}

function goStart() {
  stopStream();
  S.screen = 'start';
  S.roomId = null;
  S.token = null;
  S.personId = null;
  S.joinInfo = null;
  S.state = null;
  S.error = '';
  S.settingsOpen = false;
  S.confirmClose = false;
  S.menuPersonId = null;
  S.lastStateJson = '';
  if (location.hash) {
    history.replaceState(null, '', '/room/');
  }
  drawScreen();
}

function routeFromHash() {
  var navId = ++pendingNav;
  stopStream();
  var h = location.hash ? location.hash.slice(1) : '';
  if (h === 'pl' || h === 'en') {
    lang = h;
    S.screen = 'start';
    S.roomId = null;
    drawFrame();
    return;
  }
  if (!h) {
    S.screen = 'start';
    S.roomId = null;
    S.error = '';
    drawScreen();
    return;
  }
  if (!ROOM_ID_RE.test(h)) {
    S.screen = 'ended';
    S.roomId = null;
    S.endReason = 'not_found';
    drawScreen();
    return;
  }

  S.roomId = h;
  S.error = '';
  S.screen = 'loading';
  drawScreen();

  var saved = loadSeat(h);
  if (saved) {
    apiJson('/room/api/rooms/' + encodeURIComponent(h) + '/state', 'GET', undefined, saved.token).then(function (r) {
      if (navId !== pendingNav) return;
      if (r.ok && r.data && r.data.state) {
        enterRoom(h, saved.token, saved.personId, r.data.state);
        return;
      }
      clearSeat(h);
      if (r.status === 404) {
        S.screen = 'ended';
        S.endReason = 'not_found';
        drawScreen();
        return;
      }
      fetchJoinInfo(h, navId);
    }).catch(function () {
      if (navId !== pendingNav) return;
      S.error = L('Could not reach the server.', 'Brak połączenia z serwerem.');
      S.screen = 'ended';
      S.endReason = 'not_found';
      drawScreen();
    });
  } else {
    fetchJoinInfo(h, navId);
  }
}

function fetchJoinInfo(roomId, navId) {
  apiJson('/room/api/rooms/' + encodeURIComponent(roomId), 'GET').then(function (r) {
    if (navId !== pendingNav) return;
    if (!r.ok || !r.data || !r.data.exists) {
      S.screen = 'ended';
      S.endReason = 'not_found';
      drawScreen();
      return;
    }
    S.joinInfo = r.data;
    S.screen = 'join';
    S.error = '';
    drawScreen();
  }).catch(function () {
    if (navId !== pendingNav) return;
    S.screen = 'ended';
    S.endReason = 'not_found';
    drawScreen();
  });
}

/* ---- Rendering ---- */

function privacyNotice() {
  return el('p', {
    class: 'msg notice',
    text: L(
      "Rooms live only in the server's memory and disappear after at most 12 hours; names and cards pass through our server while the room is open.",
      'Pokoje żyją tylko w pamięci serwera i znikają najpóźniej po 12 godzinach; imiona i karty przechodzą przez nasz serwer, gdy pokój jest otwarty.'
    )
  });
}

/** 482913 is easier to read and to say as 482 913. */
function codeText(code) { return code.slice(0, 3) + '\u00a0' + code.slice(3); }

/** The code and the QR Code, large, to be read from the screen by people with phones. */
function openCode() {
  if (!S.state) return;
  var qr = el('canvas', { class: 'qr', role: 'img', 'aria-label': L('QR Code with the link to this room', 'Kod QR z linkiem do tego pokoju') });
  QR.paint(qr, location.origin + '/room/#' + S.roomId);
  openSheet('code', L('Join from a phone', 'Wejście z telefonu'), [
    el('p', { text: L('Scan the QR Code with the camera of your phone.', 'Zeskanuj kod QR aparatem telefonu.') }),
    qr,
    el('p', null, L('Or open ', 'Albo otwórz '), el('b', { text: location.host + '/room' }), L(' and type the code:', ' i wpisz kod:')),
    el('p', { class: 'big-code', text: codeText(S.state.code) })
  ]);
}

/** Entering a room by its code. */
function codeForm() {
  var codeIn = el('input', { class: 'in code-in', id: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '9', placeholder: '000 000' });
  var errBox = el('p', { class: 'msg bad', role: 'alert' });
  var btn = el('button', { class: 'btn', type: 'submit', id: 'btn-code', text: L('Join', 'Dołącz') });
  return el('form', { class: 'card stack-sm', novalidate: true, onsubmit: function (e) {
    e.preventDefault();
    var code = codeIn.value.replace(/\D/g, '');
    if (code.length !== 6) { errBox.textContent = L('The code has 6 digits.', 'Kod ma 6 cyfr.'); codeIn.focus(); return; }
    errBox.textContent = ''; btn.disabled = true;
    apiJson('/room/api/find', 'POST', { code: code }).then(function (r) {
      btn.disabled = false;
      if (!r.ok || !r.data || !r.data.roomId) { errBox.textContent = errorText(r.data && r.data.error, r.status); codeIn.focus(); return; }
      location.hash = r.data.roomId;
    }).catch(function () {
      btn.disabled = false;
      errBox.textContent = L('Could not reach the server. Try again.', 'Brak połączenia z serwerem. Spróbuj ponownie.');
    });
  } },
    el('h2', null, el('label', { for: 'code', text: L('I have a code', 'Mam kod') })),
    el('div', { class: 'code-row' }, codeIn, btn),
    errBox);
}

function drawStartScreen(container) {
  var nameIn = el('input', { class: 'in', id: 'create-name', type: 'text', maxlength: '30', autocomplete: 'nickname', required: true });
  var passIn = el('input', { class: 'in', id: 'create-pass', type: 'password', maxlength: '100', autocomplete: 'new-password' });
  var errBox = el('p', { class: 'msg bad', role: 'alert', text: S.error });
  var submitBtn = el('button', { class: 'btn big', type: 'submit', id: 'btn-create', text: L('Create a room', 'Utwórz pokój') });

  var scaleRadios = el('fieldset', { class: 'seg' },
    el('legend', { text: L('Card scale', 'Skala kart') }),
    SCALES.map(function (sc) {
      return el('label', null,
        el('input', {
          type: 'radio',
          name: 'create-scale',
          value: sc.id,
          checked: S.createScale === sc.id,
          'aria-label': sc.cards.join(', '),
          onchange: function () { S.createScale = sc.id; }
        }),
        el('span', { text: sc.label }));
    }));

  var form = el('form', {
    class: 'card stack',
    novalidate: true,
    onsubmit: function (e) {
      e.preventDefault();
      var name = nameIn.value.trim();
      var pass = passIn.value;
      if (!name) {
        errBox.textContent = L('Enter your name.', 'Wpisz swoje imię.');
        nameIn.focus();
        return;
      }
      if (pass.length > 0 && pass.length < 4) {
        errBox.textContent = L('Password must have 4 to 100 characters, or leave it empty.', 'Hasło musi mieć od 4 do 100 znaków albo zostać puste.');
        passIn.focus();
        return;
      }
      errBox.textContent = '';
      submitBtn.disabled = true;
      var payload = { name: name, scale: S.createScale };
      if (pass) payload.password = pass;
      apiJson('/room/api/rooms', 'POST', payload).then(function (r) {
        submitBtn.disabled = false;
        if (!r.ok || !r.data || !r.data.roomId) {
          errBox.textContent = errorText(r.data && r.data.error, r.status);
          return;
        }
        enterRoom(r.data.roomId, r.data.token, r.data.personId, r.data.state);
      }).catch(function () {
        submitBtn.disabled = false;
        errBox.textContent = L('Could not reach the server. Try again.', 'Brak połączenia z serwerem. Spróbuj ponownie.');
      });
    }
  },
    el('h2', { text: L('Create a room', 'Utwórz pokój') }),
    el('div', { class: 'field' },
      el('label', { class: 'lab', for: 'create-name', text: L('Your name', 'Twoje imię') }),
      nameIn),
    scaleRadios,
    el('div', { class: 'field' },
      el('label', { class: 'lab', for: 'create-pass', text: L('Password (optional)', 'Hasło (opcjonalnie)') }),
      passIn,
      el('p', { class: 'hint', text: L('4 to 100 characters. Leave empty for an open link.', 'Od 4 do 100 znaków. Zostaw puste dla otwartego linku.') })),
    errBox,
    el('div', { class: 'row' }, submitBtn));

  container.replaceChildren(el('div', { class: 'narrow stack' }, codeForm(), form, privacyNotice()));
}

function drawJoinScreen(container) {
  var info = S.joinInfo || { hasPassword: false };
  var nameIn = el('input', { class: 'in', id: 'join-name', type: 'text', maxlength: '30', autocomplete: 'nickname', required: true });
  var passIn = info.hasPassword ? el('input', { class: 'in', id: 'join-pass', type: 'password', maxlength: '100', autocomplete: 'off', required: true }) : null;
  var errBox = el('p', { class: 'msg bad', role: 'alert', text: S.error });
  var submitBtn = el('button', { class: 'btn big', type: 'submit', id: 'btn-join', text: L('Join a room', 'Dołącz do pokoju') });

  var form = el('form', {
    class: 'card stack',
    novalidate: true,
    onsubmit: function (e) {
      e.preventDefault();
      var name = nameIn.value.trim();
      if (!name) {
        errBox.textContent = L('Enter your name.', 'Wpisz swoje imię.');
        nameIn.focus();
        return;
      }
      errBox.textContent = '';
      submitBtn.disabled = true;
      var payload = { name: name };
      if (passIn) payload.password = passIn.value;
      apiJson('/room/api/rooms/' + encodeURIComponent(S.roomId) + '/join', 'POST', payload).then(function (r) {
        submitBtn.disabled = false;
        if (r.status === 404) {
          S.screen = 'ended';
          S.endReason = 'not_found';
          drawScreen();
          return;
        }
        if (!r.ok || !r.data || !r.data.token) {
          errBox.textContent = errorText(r.data && r.data.error, r.status);
          return;
        }
        enterRoom(r.data.roomId, r.data.token, r.data.personId, r.data.state);
      }).catch(function () {
        submitBtn.disabled = false;
        errBox.textContent = L('Could not reach the server. Try again.', 'Brak połączenia z serwerem. Spróbuj ponownie.');
      });
    }
  },
    el('h2', { text: L('Join a room', 'Dołącz do pokoju') }),
    info.hasPassword ? el('p', { class: 'hint', text: L('This room needs a password.', 'Ten pokój wymaga hasła.') }) : null,
    el('div', { class: 'field' },
      el('label', { class: 'lab', for: 'join-name', text: L('Your name', 'Twoje imię') }),
      nameIn),
    passIn ? el('div', { class: 'field' },
      el('label', { class: 'lab', for: 'join-pass', text: L('Password', 'Hasło') }),
      passIn) : null,
    errBox,
    el('div', { class: 'row' },
      submitBtn,
      el('button', { class: 'lk', type: 'button', onclick: goStart, text: L('Create a new room', 'Utwórz nowy pokój') })));

  container.replaceChildren(el('div', { class: 'narrow stack' }, form, privacyNotice()));
}

function drawEndedScreen(container) {
  var title, desc;
  if (S.endReason === 'removed') {
    title = L('You were removed from the room', 'Usunięto Cię z pokoju');
    desc = L('Your access to this room has ended.', 'Dostęp do tego pokoju został zakończony.');
  } else if (S.endReason === 'closed') {
    title = L('This room was closed', 'Ten pokój został zamknięty');
    desc = L('The session has ended and its data was cleared from server memory.', 'Sesja została zakończona, a dane zostały usunięte z pamięci serwera.');
  } else if (S.endReason === 'expired') {
    title = L('This room has expired', 'Ten pokój wygasł');
    desc = L('Rooms disappear after 2 hours without connected people or 12 hours after creation.', 'Pokoje znikają po 2 godzinach bez połączonych osób albo po 12 godzinach od utworzenia.');
  } else {
    title = L('Room not found', 'Nie znaleziono pokoju');
    desc = L('This room does not exist or has already ended.', 'Ten pokój nie istnieje albo już się skończył.');
  }

  container.replaceChildren(el('div', { class: 'narrow stack' },
    el('section', { class: 'card stack' },
      el('h2', { text: title }),
      el('p', { text: desc }),
      el('div', { class: 'row' },
        el('button', { class: 'btn big', type: 'button', id: 'btn-new-room', onclick: goStart, text: L('Create a room', 'Utwórz pokój') }))),
    privacyNotice()));
}

function drawLoadingScreen(container) {
  container.replaceChildren(el('div', { class: 'narrow' },
    el('section', { class: 'card' },
      el('p', { role: 'status', text: L('Opening room...', 'Otwieranie pokoju...') }))));
}

/* ---- Room screen skeleton and updates ---- */

function copyRoomLink() {
  copyText(location.origin + '/room/#' + S.roomId);
}

function closePersonMenu(returnFocus) {
  if (!S.menuPersonId) return;
  var prevId = S.menuPersonId;
  S.menuPersonId = null;
  if (S.screen === 'room' && S.state) {
    updateRoomDom(S.state);
    if (returnFocus) {
      var btn = document.querySelector('[data-person-btn="' + prevId + '"]');
      if (btn) btn.focus();
    }
  }
}

function buildPersonMenu(p) {
  return el('div', {
    class: 'person-menu',
    role: 'menu',
    'aria-label': p.name
  },
    el('span', { class: 'pm-name', text: p.name }),
    el('button', {
      class: 'btn quiet',
      type: 'button',
      role: 'menuitem',
      'data-menu-action': 'transfer_host',
      text: L('Make host', 'Przekaż prowadzenie'),
      onclick: function (e) {
        e.stopPropagation();
        S.menuPersonId = null;
        sendAction({ type: 'transfer_host', personId: p.id });
      }
    }),
    el('button', {
      class: 'btn danger',
      type: 'button',
      role: 'menuitem',
      'data-menu-action': 'kick',
      text: L('Remove', 'Usuń'),
      onclick: function (e) {
        e.stopPropagation();
        S.menuPersonId = null;
        sendAction({ type: 'kick', personId: p.id });
      }
    }));
}

function buildRoomSkeleton(container) {
  ui.live = el('p', { class: 'sr', 'aria-live': 'polite', 'aria-atomic': 'true' });
  ui.connBanner = el('p', { class: 'msg bad', role: 'status', hidden: true });
  ui.roomCount = el('span', { class: 'room-count' });

  ui.watchCheck = el('input', {
    type: 'checkbox',
    id: 'watch-toggle',
    onchange: function () {
      sendAction({ type: 'observer', observer: ui.watchCheck.checked });
    }
  });

  var copyBtn = el('button', {
    class: 'btn',
    type: 'button',
    id: 'copy-link',
    onclick: copyRoomLink
  }, icon('copy'), L('Copy the link', 'Kopiuj link'));

  ui.codeBtn = el('button', { class: 'btn quiet', type: 'button', id: 'btn-qr', onclick: openCode });

  ui.settingsBtn = el('button', {
    class: 'btn quiet',
    type: 'button',
    id: 'btn-settings',
    'aria-expanded': 'false',
    'aria-controls': 'settings-panel',
    hidden: true,
    text: L('Room settings', 'Ustawienia pokoju'),
    onclick: function () {
      S.settingsOpen = !S.settingsOpen;
      if (!S.settingsOpen && S.confirmClose) {
        S.confirmClose = false;
        renderCloseControls();
      }
      if (S.state) updateRoomDom(S.state);
    }
  });

  var topBar = el('div', { class: 'room-bar', role: 'region', 'aria-label': L('Room controls', 'Sterowanie pokojem') },
    copyBtn,
    ui.codeBtn,
    ui.roomCount,
    el('button', { class: 'btn quiet', type: 'button', id: 'btn-means', text: L('What the cards mean', 'Co znaczą karty'), onclick: openMeanings }),
    el('label', { class: 'check watch-check' }, ui.watchCheck, el('span', { text: L('I only watch', 'Tylko obserwuję') })),
    ui.settingsBtn);

  // Room settings panel (closed by default, host only)
  ui.scaleInputs = {};
  var hostScaleField = el('fieldset', { class: 'seg' },
    el('legend', { text: L('Card scale', 'Skala kart') }),
    SCALES.map(function (sc) {
      var inp = el('input', {
        type: 'radio',
        name: 'host-scale',
        value: sc.id,
        'aria-label': sc.cards.join(', '),
        onchange: function () { sendAction({ type: 'scale', scale: sc.id }); }
      });
      ui.scaleInputs[sc.id] = inp;
      return el('label', null, inp, el('span', { text: sc.label }));
    }));
  ui.scaleHint = el('p', { class: 'hint', hidden: true, text: L('Scale can be changed between rounds.', 'Skalę można zmienić między rundami.') });
  ui.closeRow = el('div', { class: 'row' });
  renderCloseControls();

  ui.settingsPanel = el('section', {
    class: 'card settings-panel stack-sm',
    id: 'settings-panel',
    hidden: true,
    'aria-label': L('Room settings', 'Ustawienia pokoju')
  },
    el('div', { class: 'stack-sm' }, hostScaleField, ui.scaleHint),
    ui.closeRow);

  // Table arena
  ui.tableTop = el('div', { class: 'table-top', 'aria-hidden': 'true' });
  ui.tableCenter = el('div', { class: 'table-center' });
  ui.seats = el('div', { class: 'seats' });
  ui.arena = el('section', { class: 'arena is-oval', 'data-n': '0', 'aria-label': L('Table', 'Stół') },
    ui.tableTop,
    ui.tableCenter,
    ui.seats);

  ui.watchers = el('div', { class: 'watchers', hidden: true });

  // Your cards (hand along bottom)
  ui.handGrid = el('div', { class: 'hand-grid' });
  ui.handSection = el('section', { class: 'hand-box', 'aria-label': L('Your cards', 'Twoje karty') },
    ui.handGrid);

  container.replaceChildren(
    el('div', { class: 'room-stack' },
      ui.live,
      ui.connBanner,
      topBar,
      ui.settingsPanel,
      ui.arena,
      ui.watchers,
      ui.handSection));

  S.lastHandKey = '';
  if (S.state) updateRoomDom(S.state);
  updateConnectionBanner();
}

function renderCloseControls() {
  if (!ui.closeRow) return;
  if (!S.confirmClose) {
    ui.closeRow.replaceChildren(
      el('button', {
        class: 'btn danger',
        type: 'button',
        id: 'btn-close-room',
        text: L('Close the room', 'Zamknij pokój'),
        onclick: function () {
          S.confirmClose = true;
          renderCloseControls();
        }
      }));
  } else {
    ui.closeRow.replaceChildren(
      el('span', { class: 'hint', text: L('Close the room for everyone?', 'Zamknąć pokój dla wszystkich?') }),
      el('button', {
        class: 'btn danger',
        type: 'button',
        id: 'btn-confirm-close',
        text: L('Yes, close room', 'Tak, zamknij pokój'),
        onclick: function () { sendAction({ type: 'close_room' }); }
      }),
      el('button', {
        class: 'btn quiet',
        type: 'button',
        id: 'btn-cancel-close',
        text: L('Cancel', 'Anuluj'),
        onclick: function () {
          S.confirmClose = false;
          renderCloseControls();
        }
      }));
  }
}

function updateConnectionBanner() {
  if (!ui.connBanner) return;
  if (S.connected || S.screen !== 'room') {
    ui.connBanner.hidden = true;
    ui.connBanner.textContent = '';
  } else {
    ui.connBanner.hidden = false;
    ui.connBanner.textContent = L('Connection lost. Reconnecting...', 'Połączenie przerwane. Ponowne łączenie...');
  }
}

function cardFace(c, minCard, maxCard) {
  var isLow = minCard !== null && c.code === minCard, isHigh = maxCard !== null && c.code === maxCard;
  return el('span', { class: 'slot up' + (isLow ? ' is-low' : '') + (isHigh ? ' is-high' : ''), 'data-card': c.code },
    el('span', { class: c.label.length > 3 ? 'big-val long' : c.label.length === 3 ? 'big-val mid' : 'big-val', text: c.label }),
    isLow ? el('span', { class: 'slot-mark low', text: L('Lowest', 'Najniższa') }) : null,
    isHigh ? el('span', { class: 'slot-mark high', text: L('Highest', 'Najwyższa') }) : null);
}

/** One stack for each value that was played; people without a card come last. */
function stacks(st, seated, minCard, maxCard) {
  var names = function (list) {
    return el('ul', { class: 'stack-names', 'aria-label': peopleCountText(list.length) }, list.map(function (p) { return el('li', { class: p.isMe ? 'me' : '', title: p.name, text: p.name }); }));
  };
  // one card stands for all the same ones, and the number in its corner says how many there are
  var count = function (list) { return list.length > 1 ? el('span', { class: 'pile-n', 'aria-hidden': 'true', text: String(list.length) }) : null; };
  var out = [];
  cardsForScale(st.scale).forEach(function (c) {
    var who = seated.filter(function (p) { return p.card === c.code; });
    if (!who.length) return;
    out.push(el('div', { class: 'pack', 'data-card': c.code, 'data-who': who.map(function (p) { return p.id; }).join(' ') },
      el('span', { class: 'pile' }, cardFace(c, minCard, maxCard), count(who)),
      names(who)));
  });
  var none = seated.filter(function (p) { return p.card === null || p.card === undefined; });
  if (none.length) out.push(el('div', { class: 'pack', 'data-who': none.map(function (p) { return p.id; }).join(' ') }, el('span', { class: 'pile' }, el('span', { class: 'slot empty', 'aria-label': L('No card', 'Bez karty'), text: '–' }), count(none)), names(none)));
  return out;
}

/* The reveal happens on the table: every card turns over at its seat, stays there for a moment, and slides to its stack in the middle: who gave what is then read at one glance. */
var flight = null, namesAt = {};
function endFlight() {
  if (!flight) return;
  clearTimeout(flight.timer);
  flight.layer.remove();
  flight = null;
  if (ui.arena) ui.arena.classList.remove('in-flight');
}

function pagePlace(node) {
  var r = node.getBoundingClientRect();
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
}

/** Where the cards lie right now, before the table is drawn again. */
function seatPlaces() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !Element.prototype.animate) return null;
  var out = {};
  ui.seats.querySelectorAll('.seat[data-person]').forEach(function (seat) {
    var slot = seat.querySelector('.slot'), name = seat.querySelector('.seat-name');
    if (slot) out[seat.getAttribute('data-person')] = { slot: slot, name: name ? name.textContent : '', at: pagePlace(slot), above: Boolean(seat.closest('.is-oval') && seat.classList.contains('seat-top')) };
  });
  return out;
}

function flyToStacks(from) {
  endFlight();
  namesAt = {};
  var TURN = 420, LOOK = 650, SLIDE = 620, onMat = !ui.tableTop.offsetWidth, layer = el('div', { class: 'fly-layer', 'aria-hidden': 'true' }), moves = [];
  ui.seats.querySelectorAll('.pack').forEach(function (pack) {
    var top = pack.querySelector('.slot'), to = pagePlace(top);
    pack.getAttribute('data-who').split(' ').forEach(function (id) {
      var f = from[id];
      if (!f) return;
      var back = f.slot.cloneNode(true), face = top.cloneNode(true), turns = back.classList.contains('down');
      face.classList.remove('is-low', 'is-high');
      face.querySelectorAll('.slot-mark').forEach(function (m) { m.remove(); });
      face.classList.add('fly-face');
      var inner = el('span', { class: 'fly-in' }, turns ? [back, face] : [face]);
      if (!turns) face.classList.remove('fly-face');
      var name = el('span', { class: f.above ? 'fly-name above' : 'fly-name', text: f.name });
      var box = el('div', { class: 'fly' }, inner, name);
      box.style.left = f.at.x + 'px'; box.style.top = f.at.y + 'px'; box.style.width = f.at.w + 'px'; box.style.height = f.at.h + 'px';
      layer.appendChild(box);
      moves.push({ box: box, inner: inner, name: name, turns: turns, dx: to.x + to.w / 2 - f.at.x - f.at.w / 2, dy: to.y + to.h / 2 - f.at.y - f.at.h / 2, k: to.h / f.at.h });
    });
  });
  if (!moves.length) return;
  document.body.appendChild(layer);
  moves.forEach(function (m) {
    if (m.turns) m.inner.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], { duration: TURN, easing: 'ease-in-out', fill: 'both' });
    m.box.animate([{ transform: 'none' }, { transform: 'translate(' + m.dx + 'px,' + m.dy + 'px) scale(' + m.k + ')' }], { delay: TURN + LOOK, duration: SLIDE, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'both' });
    if (onMat) m.name.style.color = 'var(--onmat1)'; // without the oval the names lie on the green panel at once
    m.name.animate([{ opacity: 1 }, { opacity: 0 }], { delay: TURN + LOOK, duration: 200, fill: 'both' });
  });
  ui.arena.classList.add('in-flight');
  flight = { layer: layer, timer: setTimeout(endFlight, TURN + LOOK + SLIDE) };
}

/** The meaning of every card of the current scale. Everybody can open it at any moment; a new state of the room does not close it. */
function openMeanings() {
  if (!S.state) return;
  var list = cardsForScale(S.state.scale);
  openSheet('means', L('What the cards mean', 'Co znaczą karty'), [
    el('ul', { class: 'means-list' }, list.map(function (c) {
      return el('li', null,
        el('span', { class: 'means-pic' }, art(c.key), el('b', { text: c.label })),
        el('div', null, el('h3', { text: cardName(c) }), el('p', { text: T(LEVELS[c.say || c.key].more || LEVELS[c.say || c.key].desc) })));
    })),
    el('p', { class: 'hint', text: L('The times are only a hint. Agree in your team on what the cards mean for you.', 'Czasy to tylko podpowiedź. Ustalcie w zespole, co karty znaczą u was.') })
  ]);
}

/** A sheet over the room, closed with the button, Escape or a press beside it. */
function openSheet(kind, title, body) {
  var box = el('dialog', { class: 'about ' + kind, 'aria-labelledby': 'sheet-h' },
    el('div', { class: 'head' },
      el('h2', { id: 'sheet-h', text: title }),
      el('button', { class: 'ib', type: 'button', title: L('Close', 'Zamknij'), 'aria-label': L('Close', 'Zamknij'), onclick: function () { box.close(); } }, icon('close'))),
    el('div', { class: 'body' }, body));
  box.addEventListener('mousedown', function (e) {
    var r = box.getBoundingClientRect();
    if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) { e.preventDefault(); box.close(); }
  });
  box.addEventListener('close', function () { box.remove(); });
  document.body.appendChild(box);
  box.showModal();
}

function applyRoomState(nextState) {
  // The answer to one's own action may arrive after a newer state from the stream: then it is old news.
  if (S.state && S.state.no >= nextState.no) return;
  var nextJson = JSON.stringify(Object.assign({}, nextState, { no: 0 }));
  if (nextJson === S.lastStateJson) { S.state.no = nextState.no; return; }
  S.lastStateJson = nextJson;

  var prevAllVoted = S.prevAllVoted;
  var prevPhase = S.prevPhase;
  S.state = nextState;
  S.prevAllVoted = Boolean(nextState.allVoted);
  S.prevPhase = nextState.phase;
  S.justRevealed = (prevPhase === 'voting' && nextState.phase === 'revealed');

  if (S.screen !== 'room') return;
  updateRoomDom(nextState);

  if (ui.live) {
    if (!prevAllVoted && nextState.allVoted) {
      ui.live.textContent = L('Everyone has chosen.', 'Wszystkie osoby wybrały kartę.');
    } else if (prevPhase === 'voting' && nextState.phase === 'revealed') {
      var msg = L('Cards revealed.', 'Karty odkryte.');
      ui.live.textContent = msg;
    } else if (prevPhase === 'revealed' && nextState.phase === 'voting') {
      ui.live.textContent = '';
    }
  }
}

function seatPositionClasses(n, idx) {
  var frac = n > 0 ? idx / n : 0;
  var isTop = frac > 0.25 && frac < 0.75;
  var vert = isTop ? 'seat-top menu-below' : 'seat-bottom menu-above';
  var horiz = 'menu-center';
  if (frac > 0.08 && frac < 0.42) horiz = 'menu-left';
  else if (frac > 0.58 && frac < 0.92) horiz = 'menu-right';
  return 'seat-' + idx + ' ' + vert + ' ' + horiz;
}

function personMetaText(p) {
  var parts = [];
  if (p.isHost) parts.push(L('Host', 'Prowadzi'));
  if (p.isMe) parts.push(L('You', 'Ty'));
  if (!p.connected) parts.push(L('Offline', 'Rozłączono'));
  return parts.join(' · ');
}

function updateRoomDom(st) {
  ui.roomCount.textContent = peopleCountText(st.people.length);
  ui.watchCheck.checked = Boolean(st.me.observer);

  // Validate open person menu against latest people list and host role
  if (S.menuPersonId) {
    var menuTarget = null;
    if (st.me.isHost && S.menuPersonId !== st.me.id) {
      for (var mi = 0; mi < st.people.length; mi++) {
        if (st.people[mi].id === S.menuPersonId) { menuTarget = st.people[mi]; break; }
      }
    }
    if (!menuTarget) S.menuPersonId = null;
  }

  // Remember focus inside open person menu across SSE updates
  var activeEl = document.activeElement;
  var focusedMenuAction = (activeEl && activeEl.getAttribute && activeEl.closest && activeEl.closest('.person-menu'))
    ? activeEl.getAttribute('data-menu-action')
    : null;

  var players = [];
  var watchers = [];
  for (var i = 0; i < st.people.length; i++) {
    if (st.people[i].observer) watchers.push(st.people[i]);
    else players.push(st.people[i]);
  }

  // Rotate players so "you" always sit at index 0 (bottom centre)
  var myIdx = -1;
  for (var pi = 0; pi < players.length; pi++) {
    if (players[pi].isMe) { myIdx = pi; break; }
  }
  var seated = myIdx > 0
    ? players.slice(myIdx).concat(players.slice(0, myIdx))
    : players.slice();

  var revealed = st.phase === 'revealed';
  var isOval = seated.length <= 12;
  var from = S.justRevealed ? seatPlaces() : null;
  if (!revealed) endFlight();
  // how many different cards lie on the table; from seven on the table gets longer instead of the cards getting smaller
  var kinds = Object.keys(seated.reduce(function (o, p) { o[p.card === null || p.card === undefined ? '-' : p.card] = 1; return o; }, {})).length;
  ui.arena.className = 'arena ' + (isOval ? 'is-oval' : 'is-grid') + (revealed ? ' is-result' : '') + (revealed && kinds > 6 ? ' is-long' : '') + (flight ? ' in-flight' : '');
  ui.arena.setAttribute('data-n', String(seated.length));
  ui.codeBtn.textContent = L('Code: ', 'Kod: ') + codeText(st.code);

  // Middle of the table
  var centerKids = [];
  if (!revealed && st.people.length === 1) {
    centerKids.push(el('p', { class: 'center-status', text: L('Send the link or give the code', 'Wyślij link albo podaj kod') }));
    centerKids.push(el('p', { class: 'big-code', text: codeText(st.code) }));
    centerKids.push(el('button', {
      class: 'btn',
      type: 'button',
      id: 'copy-link-center',
      onclick: copyRoomLink
    }, icon('copy'), L('Copy the link', 'Kopiuj link')));
  } else if (!revealed) {
    // nobody waits for a person who is away, so they are not counted either
    var votedCount = 0, awaited = 0;
    for (var vi = 0; vi < players.length; vi++) {
      if (players[vi].voted) votedCount++;
      if (players[vi].voted || players[vi].connected) awaited++;
    }
    var statusText = players.length === 0
      ? L('Everyone is watching', 'Wszystkie osoby obserwują')
      : L(votedCount + ' of ' + awaited + ' have chosen', 'Wybrano: ' + votedCount + ' z ' + awaited);
    centerKids.push(el('p', {
      class: st.allVoted ? 'center-status all-ready' : 'center-status',
      text: statusText
    }));
    if (st.me.isHost) {
      centerKids.push(el('button', {
        class: 'btn act',
        type: 'button',
        id: 'btn-reveal',
        text: L('Reveal', 'Odkryj'),
        onclick: function () { sendAction({ type: 'reveal' }); }
      }));
    }
  } else if (st.summary) {
    var sum = st.summary;
    if (!sum.distribution.length) centerKids.push(el('p', { class: 'center-hint', text: L('No cards played', 'Brak zagranych kart') }));
    if (st.me.isHost) {
      centerKids.push(el('button', {
        class: 'btn act',
        type: 'button',
        id: 'btn-next',
        text: L('Next round', 'Następna runda'),
        onclick: function () { sendAction({ type: 'next_round' }); }
      }));
    }
  }
  // The host has been away for a moment (a page loaded again is back sooner): anybody may lead now
  var lead = null;
  for (var li = 0; li < st.people.length; li++) if (st.people[li].isHost) lead = st.people[li];
  if (lead && !lead.isMe && !lead.connected) {
    if (!S.hostAway || S.hostAway.id !== lead.id) {
      S.hostAway = { id: lead.id, at: Date.now() };
      setTimeout(function () { if (S.hostAway && S.screen === 'room' && S.state) updateRoomDom(S.state); }, HOST_AWAY_MS + 50);
    }
    if (Date.now() - S.hostAway.at >= HOST_AWAY_MS) {
      centerKids.push(el('p', { class: 'center-hint', text: L('The host has left', 'Osoba prowadząca wyszła') }));
      centerKids.push(el('button', {
        class: 'btn quiet',
        type: 'button',
        id: 'btn-take-host',
        text: L('Lead the room', 'Przejmij prowadzenie'),
        onclick: function () {
          sendAction({ type: 'take_host' }).then(function (r) {
            if (r && r.ok) toast(L('You lead now. If ' + lead.name + ' comes back, they lead again.', 'Teraz Ty prowadzisz. Jeśli ' + lead.name + ' wróci, znowu przejmie prowadzenie.'));
          });
        }
      }));
    }
  } else {
    S.hostAway = null;
  }
  ui.tableCenter.replaceChildren.apply(ui.tableCenter, centerKids);
  ui.tableCenter.hidden = !centerKids.length;

  // Seats around the table (or in the grid)
  var minCard = revealed && st.summary ? st.summary.min : null;
  var maxCard = revealed && st.summary ? st.summary.max : null;

  // After the reveal: the same cards lie in one stack, from the lowest to the highest, with the names below
  if (revealed) S.menuPersonId = null;
  ui.seats.replaceChildren.apply(ui.seats, revealed ? stacks(st, seated, minCard, maxCard) : seated.map(function (p, idx) {
    var slot;
    if (p.voted) {
      slot = el('span', {
        class: 'slot down',
        'aria-label': L('Card chosen', 'Wybrano kartę')
      }, el('span', { class: 'back-seal' }, DECK_LOGO.mark()));
    } else {
      slot = el('span', { class: 'slot empty', 'aria-label': L('Not chosen yet', 'Jeszcze bez karty') });
    }

    var meta = personMetaText(p);
    var info = el('span', { class: 'seat-info' },
      el('span', { class: 'seat-name', title: p.name, text: p.name }),
      meta ? el('span', { class: 'seat-meta', text: meta }) : null);

    var canManage = st.me.isHost && !p.isMe;
    var menuOpen = canManage && S.menuPersonId === p.id;
    var body;
    if (canManage) {
      body = el('button', {
        class: 'seat-btn',
        type: 'button',
        'data-person-btn': p.id,
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen ? 'true' : 'false',
        'aria-label': p.name + ', ' + L('manage person', 'zarządzaj osobą'),
        onclick: function (e) {
          e.stopPropagation();
          var opening = S.menuPersonId !== p.id;
          S.menuPersonId = opening ? p.id : null;
          updateRoomDom(S.state);
          if (opening) {
            var firstItem = document.querySelector('.person-menu [role="menuitem"]');
            if (firstItem) firstItem.focus();
          }
        }
      }, slot, info);
    } else {
      body = el('div', { class: 'seat-body' }, slot, info);
    }

    var seatCls = 'seat ' + (isOval ? seatPositionClasses(seated.length, idx) : 'seat-grid')
      + (menuOpen ? ' menu-open' : '');
    return el('div', { class: seatCls, 'data-person': p.id },
      body,
      menuOpen ? buildPersonMenu(p) : null);
  }));

  // a long list of names scrolls under its card: the mouse, a finger and the arrow keys all work, and the place is kept when the table is drawn again
  ui.seats.querySelectorAll('.stack-names').forEach(function (list) {
    var id = list.parentNode.getAttribute('data-card') || '-', edge = function () { list.classList.toggle('more', list.scrollTop + list.clientHeight < list.scrollHeight - 2); };
    if (list.scrollHeight <= list.clientHeight + 2) return;
    list.tabIndex = 0;
    if (!from && namesAt[id]) list.scrollTop = namesAt[id];
    list.addEventListener('scroll', function () { namesAt[id] = list.scrollTop; edge(); });
    edge();
  });
  if (from) flyToStacks(from);

  // Watchers line below the table
  if (watchers.length === 0) {
    ui.watchers.hidden = true;
    ui.watchers.replaceChildren();
  } else {
    ui.watchers.hidden = false;
    var watcherKids = [el('span', { class: 'watchers-lab', text: L('Watching:', 'Obserwują:') })];
    for (var wi = 0; wi < watchers.length; wi++) {
      (function (w) {
        var meta = personMetaText(w);
        var canManage = st.me.isHost && !w.isMe;
        var menuOpen = canManage && S.menuPersonId === w.id;
        if (canManage) {
          watcherKids.push(el('span', { class: menuOpen ? 'watcher-wrap menu-open' : 'watcher-wrap', 'data-person': w.id },
            el('button', {
              class: 'watcher-btn',
              type: 'button',
              'data-person-btn': w.id,
              'aria-haspopup': 'menu',
              'aria-expanded': menuOpen ? 'true' : 'false',
              onclick: function (e) {
                e.stopPropagation();
                var opening = S.menuPersonId !== w.id;
                S.menuPersonId = opening ? w.id : null;
                updateRoomDom(S.state);
                if (opening) {
                  var firstItem = document.querySelector('.person-menu [role="menuitem"]');
                  if (firstItem) firstItem.focus();
                }
              }
            },
              el('span', { class: 'watcher-name', text: w.name }),
              meta ? el('span', { class: 'seat-meta', text: ' ' + meta }) : null),
            menuOpen ? buildPersonMenu(w) : null));
        } else {
          watcherKids.push(el('span', { class: 'watcher-item', 'data-person': w.id },
            el('span', { class: 'watcher-name', text: w.name }),
            meta ? el('span', { class: 'seat-meta', text: ' ' + meta }) : null));
        }
      })(watchers[wi]);
    }
    ui.watchers.replaceChildren.apply(ui.watchers, watcherKids);
  }

  // Restore focus inside person menu if SSE refreshed while open
  if (focusedMenuAction && S.menuPersonId) {
    var restore = document.querySelector('.person-menu [data-menu-action="' + focusedMenuAction + '"]');
    if (restore) restore.focus();
  }

  // Hand of cards: hidden for observers. After the reveal it rests where it was, so that nothing on the page jumps (a phone hides it, see room.css).
  var hideHand = Boolean(st.me.observer);
  ui.handSection.hidden = hideHand;
  ui.handSection.classList.toggle('rest', revealed);
  if (!hideHand) {
    var handKey = lang + ':' + st.scale;
    if (S.lastHandKey !== handKey) {
      S.lastHandKey = handKey;
      var list = cardsForScale(st.scale);
      ui.handGrid.replaceChildren.apply(ui.handGrid, list.map(function (c) {
        return el('button', {
          class: 'pc',
          type: 'button',
          'data-card': c.code,
          'aria-pressed': 'false',
          'aria-label': c.label === cardName(c) ? c.label : c.label + ', ' + cardName(c),
          onclick: function () {
            if (!S.state || S.state.phase !== 'voting' || S.state.me.observer) return;
            var nextCard = S.state.me.card === c.code ? null : c.code;
            sendAction({ type: 'vote', card: nextCard, roundNo: S.state.roundNo });
          }
        },
          el('span', { class: c.label.length > 3 ? 'v long' : 'v', text: c.label }),
          art(c.key),
          el('span', { class: 'n', text: cardName(c) }));
      }));
    }
    var btns = ui.handGrid.querySelectorAll('button.pc');
    for (var bi = 0; bi < btns.length; bi++) {
      var b = btns[bi];
      var code = b.getAttribute('data-card');
      var sel = st.me.card === code;
      b.className = sel ? 'pc selected' : 'pc';
      b.disabled = revealed;
      b.setAttribute('aria-pressed', sel ? 'true' : 'false');
    }
  }

  // Host settings section
  ui.settingsBtn.hidden = !st.me.isHost;
  if (!st.me.isHost) {
    if (S.settingsOpen) S.settingsOpen = false;
    if (S.confirmClose) {
      S.confirmClose = false;
      renderCloseControls();
    }
  }
  ui.settingsBtn.setAttribute('aria-expanded', (st.me.isHost && S.settingsOpen) ? 'true' : 'false');
  ui.settingsPanel.hidden = !(st.me.isHost && S.settingsOpen);
  if (st.me.isHost) {
    for (var scId in ui.scaleInputs) {
      ui.scaleInputs[scId].checked = st.scale === scId;
      ui.scaleInputs[scId].disabled = revealed;
    }
    ui.scaleHint.hidden = !revealed;
  }

  S.justRevealed = false;
}

function drawScreen() {
  endFlight();
  if (!ui.mainBody) return;
  if (page) page.className = S.screen === 'room' ? 'page in-room' : 'page';
  if (S.screen === 'start') drawStartScreen(ui.mainBody);
  else if (S.screen === 'join') drawJoinScreen(ui.mainBody);
  else if (S.screen === 'room') buildRoomSkeleton(ui.mainBody);
  else if (S.screen === 'loading') drawLoadingScreen(ui.mainBody);
  else drawEndedScreen(ui.mainBody);
}

function drawFrame() {
  document.documentElement.lang = lang;
  document.title = 'Handy Deck';
  var other = lang === 'pl' ? 'en' : 'pl';
  var toolsUrl = lang === 'pl' ? 'https://handytools.it/pl/narzedzia/' : 'https://handytools.it/tools/';
  var homeUrl = lang === 'pl' ? 'https://handytools.it/pl/' : 'https://handytools.it/';

  var langBtn = el('button', {
    class: 'btn quiet',
    type: 'button',
    lang: other,
    id: 'lang',
    text: other === 'pl' ? 'Polski' : 'English',
    onclick: function () {
      lang = other;
      drawFrame();
      var btn = document.getElementById('lang');
      if (btn) btn.focus();
    }
  });

  ui.mainBody = el('div', { class: 'wrap' });
  toastBox = el('div', { class: 'toast', role: 'status' });

  page.replaceChildren(
    el('header', { class: 'top' }, el('div', { class: 'wrap bar' },
      el('h1', null, DECK_LOGO.mark(), 'Handy Deck'),
      el('a', { class: 'brand', href: toolsUrl }, '← ' + L('All tools', 'Wszystkie narzędzia')),
      el('div', { class: 'acts' }, langBtn))),
    el('div', { class: 'ruler', 'aria-hidden': 'true' }),
    el('main', null, ui.mainBody),
    el('footer', { class: 'foot' }, el('div', { class: 'wrap' },
      el('p', null, 'Handy Deck · ' + day(ROOM_META.date),
        el('small', { text: L("Rooms live only in the server's memory and disappear after at most 12 hours.", 'Pokoje żyją tylko w pamięci serwera i znikają najpóźniej po 12 godzinach.') })),
      el('a', { id: 'privacy', href: L('https://handytools.it/privacy/#rooms', 'https://handytools.it/pl/prywatnosc/#pokoje'), target: '_blank', rel: 'noopener', text: L('Privacy', 'Prywatność') }),
      el('a', { id: 'terms', href: L('https://handytools.it/terms/#rooms', 'https://handytools.it/pl/warunki/#pokoje'), target: '_blank', rel: 'noopener', text: L('Terms', 'Warunki') }),
      el('a', { id: 'licence-text', href: '/room/LICENSE.txt', target: '_blank', rel: 'noopener', text: L('Licence', 'Licencja') }),
      el('a', { id: 'source', href: L('https://handytools.it/about/#licences', 'https://handytools.it/pl/o-projekcie/#licencje'), target: '_blank', rel: 'noopener', text: L('Source code', 'Kod źródłowy') }),
      el('small', { id: 'licence', text: L('© 2026 Handy Tools and contributors. Free software, GNU AGPL 3 or later, no warranty. QR Code is a registered trademark of DENSO WAVE INCORPORATED.', '© 2026 Handy Tools i współautorzy. Wolne oprogramowanie, GNU AGPL 3 lub nowsza, bez gwarancji. QR Code to zastrzeżony znak DENSO WAVE INCORPORATED.') }),
      el('a', { href: homeUrl, text: L('More tools: handytools.it', 'Więcej narzędzi: handytools.it') }))),
    toastBox);

  drawScreen();
}

function boot() {
  root = document;
  lang = /^pl\b/i.test(navigator.language || '') ? 'pl' : 'en';
  if (location.hash === '#pl') lang = 'pl';
  if (location.hash === '#en') lang = 'en';

  page = el('div', { class: 'page' });
  document.body.replaceChildren(page);
  drawFrame();

  document.addEventListener('click', function (e) {
    if (!S.menuPersonId) return;
    if (e.target && e.target.closest && (e.target.closest('.person-menu') || e.target.closest('[data-person-btn]'))) return;
    closePersonMenu(false);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.menuPersonId) {
      e.preventDefault();
      closePersonMenu(true);
    }
  });

  window.addEventListener('hashchange', function () {
    var h = location.hash ? location.hash.slice(1) : '';
    if (S.screen === 'room' && h === S.roomId) return;
    routeFromHash();
  });

  routeFromHash();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
