// SPDX-License-Identifier: AGPL-3.0-or-later
import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAddress, mailbox, post } from './letter.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'dist');

export const DEFAULT_LIMITS = Object.freeze({
  maxRooms: 300,
  maxPeoplePerRoom: 40,
  maxCreatesPerIpPerHour: 20, // a whole office often shares one address
  maxJoinsPerIpPerHour: 400,
  maxWrongCodesPerIpPerHour: 30,
  maxActionsPerTokenPer10s: 60,
  maxBodyBytes: 4096,
  maxStreamsPerToken: 4,
  maxStreamBufferBytes: 256 * 1024,
  unusedRoomTtlMs: 10 * 60 * 1000, // made, and nobody ever came in
  emptyRoomTtlMs: 2 * 60 * 60 * 1000,
  maxRoomTtlMs: 12 * 60 * 60 * 1000,
  hostTakeoverMs: 5 * 60 * 1000, // a phone with its screen off is not gone yet
  seatHeldMs: 5 * 60 * 1000, // in a full room, the seat of somebody away for longer goes to whoever comes
  bodyTimeoutMs: 15 * 1000,
  heartbeatMs: 20 * 1000,
  maxWrongPasswords: 10,
  wrongPasswordWindowMs: 15 * 60 * 1000,
  wrongPasswordDelayMs: 250,
  wrongPasswordMaxDelayMs: 2000,
  ipWindowMs: 60 * 60 * 1000,
  actionWindowMs: 10 * 1000,
  sweepIntervalMs: 5000,
  maxLettersPerIpPerHour: 5,
  maxLettersPerDay: 100, // from everybody together: the mailbox stays usable whatever happens
  maxLettersWaiting: 5,
  maxLetterBytes: 32 * 1024,
  maxLetterChars: 5000,
  maxLetterLinks: 5,
  letterMinAgeMs: 3000, // nobody writes a letter in less
  letterMaxAgeMs: 3 * 60 * 60 * 1000,
  letterWorkBits: 16, // about a second of counting for a browser; more when many letters come
});

const SCALES = Object.freeze({
  fib: Object.freeze({ id: 'fib', cards: Object.freeze(['1', '2', '3', '5', '8', '13', '21']) }),
  tee: Object.freeze({ id: 'tee', cards: Object.freeze(['XS', 'S', 'M', 'L', 'XL', 'XXL']) }),
});
const EXTRA_CARDS = Object.freeze(['?', 'break']);

const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const ROOM_ID_RE = /^[A-Za-z0-9_-]{12,40}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
// C0, DEL, C1, BOM, line/paragraph separators, and Unicode bidi control characters
const CTRL_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;

// Characters that take part in a name and show nothing
const EMPTY_RE = /[\u00AD\u115F\u1160\u180E\u200B\u2060\u2800\u3164\uFFA0]/g;
const UNSEEN_RE = /[\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFE00-\uFE0F\uFFA0]|\p{Cf}/gu;

const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };
const SCRYPT_KEYLEN = 32;

function createSemaphore(max) {
  let active = 0;
  const queue = [];
  return function run(fn) {
    return new Promise((resolve, reject) => {
      const exec = () => {
        active++;
        Promise.resolve().then(fn).then(
          (val) => {
            active--;
            if (queue.length > 0) queue.shift()();
            resolve(val);
          },
          (err) => {
            active--;
            if (queue.length > 0) queue.shift()();
            reject(err);
          }
        );
      };
      if (active < max) exec();
      else queue.push(exec);
    });
  };
}

const scryptGate = createSemaphore(2);

function hashPassword(password) {
  return scryptGate(() => new Promise((resolve, reject) => {
    const salt = randomBytes(16);
    scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTS, (err, derived) => {
      if (err) reject(err);
      else resolve({ salt, hash: derived });
    });
  }));
}

function verifyPassword(password, stored) {
  const input = password.length > 256 ? '' : password;
  return scryptGate(() => new Promise((resolve, reject) => {
    scrypt(input, stored.salt, SCRYPT_KEYLEN, SCRYPT_OPTS, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      if (password.length > 256 || derived.length !== stored.hash.length) {
        resolve(false);
        return;
      }
      resolve(timingSafeEqual(derived, stored.hash));
    });
  }));
}

function sha256Hex(text) {
  return createHash('sha256').update(text).digest('hex');
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function cleanText(raw, { min = 0, max, trim = true }) {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.replace(CTRL_BIDI_RE, '');
  if (trim) cleaned = cleaned.trim();
  const len = [...cleaned].length;
  if (len < min || len > max || cleaned.length > max * 2) return null;
  return cleaned;
}

/** A name somebody can see, and not the same as another one in the room: nobody passes for the host. */
function cleanName(raw, room) {
  const name = cleanText(typeof raw === 'string' ? raw.replace(EMPTY_RE, '').normalize('NFC') : raw, { min: 1, max: 30 });
  if (name === null || !name.replace(UNSEEN_RE, '').trim() || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) return null;
  if (!room) return name;
  // compared by what the eye sees: joiners stay in the name (some scripts and pictures need them), but do not make it a new one
  const seen = (s) => s.replace(UNSEEN_RE, '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const taken = new Set([...room.people.values()].map((p) => seen(p.name)));
  let free = name;
  for (let i = 2; taken.has(seen(free)); i++) free = `${[...name].slice(0, 25).join('').trim()} (${i})`;
  return free;
}

function cleanPasswordForVerify(raw) {
  if (typeof raw !== 'string') return null;
  return raw.replace(CTRL_BIDI_RE, '');
}

function originMatchesHost(originHeader, hostHeader) {
  if (originHeader === undefined) return true;
  if (typeof originHeader !== 'string' || typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  let originUrl;
  let hostUrl;
  try {
    originUrl = new URL(originHeader);
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;
    if (originHeader !== originUrl.origin) return false;
    hostUrl = new URL(originUrl.protocol + '//' + hostHeader);
  } catch {
    return false;
  }
  if (hostUrl.pathname !== '/' || hostUrl.username || hostUrl.password || hostUrl.search || hostUrl.hash) {
    return false;
  }
  return originUrl.host.toLowerCase() === hostUrl.host.toLowerCase();
}

/** One subscriber of IPv6 has a whole /64 of addresses, so those count as one. */
export function network(ip) {
  const four = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (four) return four[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

function clientIpHash(req, trustProxy, hmacKey) {
  let ip = req.socket?.remoteAddress || 'unknown';
  if (trustProxy) {
    const rawXff = req.headers['x-forwarded-for'];
    const xff = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
    if (typeof xff === 'string' && xff.trim()) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) ip = parts[parts.length - 1];
    }
  }
  return createHmac('sha256', hmacKey).update(network(ip)).digest('base64url');
}

function extractBearerToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  if (auth.length < 23 || auth.length > 140) return null;
  if (auth.slice(0, 7).toLowerCase() !== 'bearer ') return null;
  const token = auth.slice(7).trim();
  if (!TOKEN_RE.test(token)) return null;
  return token;
}

function readJsonBody(req, maxBytes, waitMs = DEFAULT_LIMITS.bodyTimeoutMs) {
  const ct = req.headers['content-type'];
  if (typeof ct !== 'string' || ct.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return Promise.resolve({ error: 415, code: 'unsupported_media_type' });
  }
  const cl = req.headers['content-length'];
  if (cl !== undefined) {
    const n = Number(cl);
    if (!Number.isFinite(n) || n < 0) {
      return Promise.resolve({ error: 400, code: 'invalid_content_length' });
    }
    if (n > maxBytes) {
      return Promise.resolve({ error: 413, code: 'body_too_large', closeConn: true });
    }
  }

  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    let done = false;

    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(slow);
      resolve(result);
    };
    const slow = setTimeout(() => finish({ error: 408, code: 'too_slow', closeConn: true }), waitMs);
    slow.unref();
    req.on('close', () => { if (!req.complete) finish({ error: 400, code: 'cut', closeConn: true }); });

    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.pause();
        finish({ error: 413, code: 'body_too_large', closeConn: true });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (done) return;
      const text = Buffer.concat(chunks, total).toString('utf8');
      if (!text) {
        finish({ error: 400, code: 'invalid_json' });
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        finish({ error: 400, code: 'invalid_json' });
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        finish({ error: 400, code: 'invalid_json' });
        return;
      }
      const safe = Object.create(null);
      for (const k of Object.keys(parsed)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        safe[k] = parsed[k];
      }
      finish({ data: safe });
    });

    req.on('error', () => {
      finish({ error: 400, code: 'read_error' });
    });
  });
}

function loadStaticAssets(distDir) {
  const assets = new Map();
  const files = [
    ['/room/', 'index.html', 'text/html; charset=utf-8'],
    ['/room/app.js', 'app.js', 'text/javascript; charset=utf-8'],
    ['/room/app.css', 'app.css', 'text/css; charset=utf-8'],
    ['/room/LICENSE.txt', 'LICENSE.txt', 'text/plain; charset=utf-8'],
  ];
  for (const [route, file, contentType] of files) {
    const full = path.join(distDir, file);
    if (existsSync(full)) {
      assets.set(route, { body: readFileSync(full), contentType });
    }
  }
  return assets;
}

function sendJson(res, status, payload, extraHeaders = {}, closeConn = false) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  };
  if (closeConn) headers.Connection = 'close';
  res.writeHead(status, headers);
  res.end(body);
}

function sendStatic(req, res, asset) {
  const headers = {
    'Content-Type': asset.contentType,
    'Content-Length': String(asset.body.length),
    'Content-Security-Policy': PAGE_CSP,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else res.end(asset.body);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeSummary(room) {
  const scaleDef = SCALES[room.scale];
  const counts = new Map();
  const scaleIndices = [];

  for (const p of room.people.values()) {
    if (p.vote === null) continue;
    counts.set(p.vote, (counts.get(p.vote) || 0) + 1);
    const idx = scaleDef.cards.indexOf(p.vote);
    if (idx !== -1) {
      scaleIndices.push(idx);
    }
  }

  const distribution = [];
  for (const c of scaleDef.cards) {
    const n = counts.get(c) || 0;
    if (n > 0) distribution.push({ card: c, count: n, counted: true });
  }
  for (const c of EXTRA_CARDS) {
    const n = counts.get(c) || 0;
    if (n > 0) distribution.push({ card: c, count: n, counted: false });
  }

  let min = null;
  let max = null;
  if (scaleIndices.length > 0) {
    const minIdx = Math.min(...scaleIndices);
    const maxIdx = Math.max(...scaleIndices);
    if (minIdx !== maxIdx) {
      min = scaleDef.cards[minIdx];
      max = scaleDef.cards[maxIdx];
    }
  }

  return {
    distribution,
    min,
    max,
    counted: scaleIndices.length,
  };
}

function serializeState(room, viewer) {
  const revealed = room.phase === 'revealed';
  const rawPeople = [...room.people.values()].sort((a, b) => a.seq - b.seq);

  let activeVoters = 0;
  let votedCount = 0;
  const people = [];

  for (const p of rawPeople) {
    const hasVoted = p.vote !== null;
    if (!p.observer && (hasVoted || p.streams.size > 0)) { // nobody waits for a person who is away
      activeVoters++;
      if (hasVoted) votedCount++;
    }
    const entry = {
      id: p.id,
      name: p.name,
      isHost: p.id === room.hostId,
      isMe: p.id === viewer.id,
      observer: p.observer,
      connected: p.streams.size > 0,
      voted: hasVoted,
    };
    if (revealed || p.id === viewer.id) {
      entry.card = p.vote;
    }
    people.push(entry);
  }

  const allVoted = !revealed && activeVoters > 0 && votedCount === activeVoters;

  // Every view gets the next number, so the page can tell an answer that came late from a newer state.
  room.viewNo = (room.viewNo || 0) + 1;
  return {
    no: room.viewNo,
    roomId: room.id,
    code: room.code,
    scale: room.scale,
    phase: room.phase,
    roundNo: room.roundNo,
    hasPassword: room.passwordHash !== null,
    me: {
      id: viewer.id,
      name: viewer.name,
      isHost: viewer.id === room.hostId,
      observer: viewer.observer,
      card: viewer.vote,
    },
    people,
    allVoted,
    summary: revealed ? computeSummary(room) : null,
  };
}

export async function start(options = {}) {
  const port = options.port !== undefined ? options.port : (Number(process.env.PORT) || 3040);
  const host = options.host !== undefined ? options.host : (process.env.HOST || '0.0.0.0');
  const limits = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const trustProxy = options.trustProxy !== undefined ? Boolean(options.trustProxy) : process.env.TRUST_PROXY === '1';
  const distDir = options.distDir || DIST;
  const box = options.mailbox !== undefined ? options.mailbox : mailbox();

  const assets = loadStaticAssets(distDir);
  const hmacKey = randomBytes(32);

  const rooms = new Map();
  const createLimits = new Map();
  const joinLimits = new Map();
  const codes = new Map();        // short code -> room id
  const codeMisses = new Map();   // wrong codes, by address
  const wrongPasswords = new Map();
  /** The password being checked now, for each address and room */
  const passwordLine = new Map();
  const actionLimits = new Map();
  const letterLimits = new Map();
  const allLetters = new Map();
  /** Puzzles already used for a letter, with the time they run out */
  const spentPuzzles = new Map();
  let lettersWaiting = 0;

  function consumeSlidingLimit(map, key, maxCount, windowMs, nowMs) {
    let list = map.get(key);
    const cutoff = nowMs - windowMs;
    if (list) {
      let i = 0;
      while (i < list.length && list[i] <= cutoff) i++;
      if (i > 0) list = list.slice(i);
    } else {
      list = [];
    }
    if (list.length >= maxCount) {
      map.set(key, list);
      return false;
    }
    list.push(nowMs);
    map.set(key, list);
    return true;
  }

  function pruneSlidingMap(map, windowMs, nowMs) {
    const cutoff = nowMs - windowMs;
    for (const [key, list] of map.entries()) {
      let i = 0;
      while (i < list.length && list[i] <= cutoff) i++;
      if (i >= list.length) map.delete(key);
      else if (i > 0) map.set(key, list.slice(i));
    }
  }

  function totalStreams(room) {
    let n = 0;
    for (const p of room.people.values()) n += p.streams.size;
    return n;
  }

  function writeSse(room, person, stream, chunk) {
    const res = stream.res;
    if (res.destroyed || res.writableEnded) {
      detachStream(room, person, stream, false);
      return false;
    }
    const before = res.writableLength + (res.socket ? res.socket.writableLength : 0);
    if (before > limits.maxStreamBufferBytes) {
      detachStream(room, person, stream, true);
      return false;
    }
    try {
      res.write(chunk);
    } catch {
      detachStream(room, person, stream, true);
      return false;
    }
    const after = res.writableLength + (res.socket ? res.socket.writableLength : 0);
    if (after > limits.maxStreamBufferBytes) {
      detachStream(room, person, stream, true);
      return false;
    }
    return true;
  }

  function detachStream(room, person, stream, destroySocket) {
    if (stream.closed) return;
    stream.closed = true;
    clearInterval(stream.heartbeat);
    person.streams.delete(stream);
    if (destroySocket && !stream.res.destroyed) {
      stream.res.destroy();
    }
    const nowMs = now();
    if (person.streams.size === 0 && room.people.has(person.id)) {
      person.disconnectedAt = nowMs;
      if (totalStreams(room) === 0) {
        room.emptySince = nowMs;
      }
      if (rooms.has(room.id)) {
        broadcastState(room);
      }
    }
  }

  function closePersonStreams(room, person, eventName, payload) {
    const frame = eventName ? `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n` : null;
    for (const stream of [...person.streams]) {
      stream.closed = true;
      clearInterval(stream.heartbeat);
      person.streams.delete(stream);
      if (!stream.res.destroyed && !stream.res.writableEnded) {
        try {
          if (frame) stream.res.write(frame);
          stream.res.end();
        } catch {
          stream.res.destroy();
        }
      }
    }
  }

  function broadcastState(room) {
    for (const p of room.people.values()) {
      if (p.streams.size === 0) continue;
      const frame = `event: state\ndata: ${JSON.stringify(serializeState(room, p))}\n\n`;
      for (const stream of [...p.streams]) {
        writeSse(room, p, stream, frame);
      }
    }
  }

  function destroyRoom(room, reason) {
    if (!rooms.has(room.id)) return;
    rooms.delete(room.id);
    codes.delete(room.code);
    for (const p of room.people.values()) {
      actionLimits.delete(p.tokenHash);
      closePersonStreams(room, p, 'closed', { reason });
    }
    room.people.clear();
    room.tokens.clear();
  }

  function checkHostTakeover(room, nowMs) {
    const hostPerson = room.people.get(room.hostId);
    const needTakeover = !hostPerson
      || (hostPerson.streams.size === 0
        && hostPerson.disconnectedAt !== null
        && (nowMs - hostPerson.disconnectedAt) > limits.hostTakeoverMs);
    if (!needTakeover) return false;

    let candidate = null;
    for (const p of room.people.values()) {
      if (p.id === room.hostId) continue;
      if (p.streams.size === 0) continue;
      if (!candidate || p.seq < candidate.seq) candidate = p;
    }
    if (!candidate) return false;
    if (hostPerson) room.awayHostId = room.awayHostId || hostPerson.id;
    room.hostId = candidate.id;
    return true;
  }

  function checkRoom(room, nowMs) {
    if ((nowMs - room.createdAt) >= limits.maxRoomTtlMs) {
      destroyRoom(room, 'expired');
      return false;
    }
    if (room.emptySince !== null && (nowMs - room.emptySince) >= (room.used ? limits.emptyRoomTtlMs : limits.unusedRoomTtlMs)) {
      destroyRoom(room, 'expired');
      return false;
    }
    if (checkHostTakeover(room, nowMs)) {
      broadcastState(room);
    }
    return true;
  }

  function sweep() {
    const nowMs = now();
    for (const room of [...rooms.values()]) {
      checkRoom(room, nowMs);
    }
    pruneSlidingMap(createLimits, limits.ipWindowMs, nowMs);
    pruneSlidingMap(joinLimits, limits.ipWindowMs, nowMs);
    pruneSlidingMap(codeMisses, limits.ipWindowMs, nowMs);
    pruneSlidingMap(actionLimits, limits.actionWindowMs, nowMs);
    pruneSlidingMap(letterLimits, limits.ipWindowMs, nowMs);
    for (const [k, until] of spentPuzzles) if (until < nowMs) spentPuzzles.delete(k);
    for (const [key, rec] of wrongPasswords.entries()) {
      const expired = rec.blockedUntil > 0
        ? nowMs >= rec.blockedUntil
        : (nowMs - rec.firstAt) >= limits.wrongPasswordWindowMs;
      if (expired || !rooms.has(rec.roomId)) {
        wrongPasswords.delete(key);
      }
    }
  }

  const sweepTimer = setInterval(sweep, limits.sweepIntervalMs);
  sweepTimer.unref();

  function authenticate(req, room) {
    const token = extractBearerToken(req);
    if (!token) return null;
    const tokenHash = sha256Hex(token);
    const person = room.tokens.get(tokenHash);
    if (!person) return null;
    if (!safeEqualStr(person.token, token)) return null;
    return person;
  }

  function makePerson(room, name, nowMs) {
    const id = randomBytes(12).toString('base64url');
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(token);
    room.seq += 1;
    const person = {
      id,
      token,
      tokenHash,
      name,
      observer: false,
      vote: null,
      joinedAt: nowMs,
      seq: room.seq,
      streams: new Set(),
      disconnectedAt: nowMs,
    };
    room.people.set(id, person);
    room.tokens.set(tokenHash, person);
    return person;
  }

  async function handleCreateRoom(req, res) {
    const nowMs = now();
    sweep();
    const ipHash = clientIpHash(req, trustProxy, hmacKey);
    if (!consumeSlidingLimit(createLimits, ipHash, limits.maxCreatesPerIpPerHour, limits.ipWindowMs, nowMs)) {
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }
    if (rooms.size >= limits.maxRooms) {
      sendJson(res, 503, { error: 'server_full' });
      return;
    }

    const parsed = await readJsonBody(req, limits.maxBodyBytes, limits.bodyTimeoutMs);
    if (parsed.error) {
      sendJson(res, parsed.error, { error: parsed.code }, {}, Boolean(parsed.closeConn));
      return;
    }
    const body = parsed.data;

    const name = cleanName(body.name);
    if (name === null) {
      sendJson(res, 400, { error: 'invalid_name' });
      return;
    }

    if (typeof body.scale !== 'string' || !Object.prototype.hasOwnProperty.call(SCALES, body.scale)) {
      sendJson(res, 400, { error: 'invalid_scale' });
      return;
    }

    let passwordHash = null;
    if (body.password !== undefined && body.password !== null && body.password !== '') {
      const cleanedPass = cleanText(body.password, { min: 4, max: 100, trim: false });
      if (cleanedPass === null) {
        sendJson(res, 400, { error: 'invalid_password' });
        return;
      }
      passwordHash = await hashPassword(cleanedPass);
    }

    if (rooms.size >= limits.maxRooms) {
      sendJson(res, 503, { error: 'server_full' });
      return;
    }

    const roomId = randomBytes(12).toString('base64url');
    const createdAt = now();
    let code;
    do { code = String(randomInt(0, 1e6)).padStart(6, '0'); } while (codes.has(code));
    const room = {
      id: roomId,
      code,
      scale: body.scale,
      passwordHash,
      phase: 'voting',
      roundNo: 1,
      hostId: '',
      seq: 0,
      createdAt,
      emptySince: createdAt,
      people: new Map(),
      tokens: new Map(),
    };
    const creator = makePerson(room, name, createdAt);
    room.hostId = creator.id;
    rooms.set(roomId, room);
    codes.set(code, roomId);

    sendJson(res, 201, {
      roomId,
      token: creator.token,
      personId: creator.id,
      state: serializeState(room, creator),
    });
  }

  /** Six digits, easy to type on a phone, lead to the room. Wrong ones are counted, so nobody can look for rooms by trying numbers. */
  async function handleFindRoom(req, res) {
    const ipHash = clientIpHash(req, trustProxy, hmacKey);
    const parsed = await readJsonBody(req, limits.maxBodyBytes, limits.bodyTimeoutMs);
    if (parsed.error) {
      sendJson(res, parsed.error, { error: parsed.code }, {}, Boolean(parsed.closeConn));
      return;
    }
    // Reading the body can wait; checking and counting the attempt must stay together.
    if (!consumeSlidingLimit(codeMisses, ipHash, limits.maxWrongCodesPerIpPerHour, limits.ipWindowMs, now())) {
      sendJson(res, 429, { error: 'too_many_attempts' });
      return;
    }
    const code = typeof parsed.data.code === 'string' && /^\d{6}$/.test(parsed.data.code) ? parsed.data.code : null;
    const room = code === null ? undefined : rooms.get(codes.get(code));
    if (!room || !checkRoom(room, now())) {
      sendJson(res, 404, { error: 'no_such_code' });
      return;
    }
    codeMisses.get(ipHash).pop(); // a good code gives its attempt back; no await since it was counted
    sendJson(res, 200, { roomId: room.id });
  }

  function handleGetRoomInfo(req, res, roomId) {
    const room = rooms.get(roomId);
    if (!room || !checkRoom(room, now())) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    sendJson(res, 200, { exists: true, hasPassword: room.passwordHash !== null });
  }

  async function handleJoinRoom(req, res, roomId) {
    const nowMs = now();
    const ipHash = clientIpHash(req, trustProxy, hmacKey);
    if (!consumeSlidingLimit(joinLimits, ipHash, limits.maxJoinsPerIpPerHour, limits.ipWindowMs, nowMs)) {
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }

    const room = rooms.get(roomId);
    if (!room || !checkRoom(room, nowMs)) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    const wrongKey = `${ipHash}:${roomId}`;
    const blocked = () => {
      const t = now(), rec = wrongPasswords.get(wrongKey);
      if (!rec) return false;
      if (rec.blockedUntil > t) {
        const retryAfter = Math.max(1, Math.ceil((rec.blockedUntil - t) / 1000));
        sendJson(res, 429, { error: 'too_many_attempts' }, { 'Retry-After': String(retryAfter) });
        return true;
      }
      if (rec.blockedUntil > 0 || (t - rec.firstAt) >= limits.wrongPasswordWindowMs) wrongPasswords.delete(wrongKey);
      return false;
    };
    if (blocked()) return;
    const countWrong = () => {
      const failNow = now();
      let rec = wrongPasswords.get(wrongKey);
      if (!rec || (failNow - rec.firstAt) >= limits.wrongPasswordWindowMs) rec = { roomId, count: 0, firstAt: failNow, blockedUntil: 0 };
      rec.count += 1;
      if (rec.count >= limits.maxWrongPasswords) rec.blockedUntil = failNow + limits.wrongPasswordWindowMs;
      wrongPasswords.set(wrongKey, rec);
    };

    const parsed = await readJsonBody(req, limits.maxBodyBytes, limits.bodyTimeoutMs);
    if (parsed.error) {
      sendJson(res, parsed.error, { error: parsed.code }, {}, Boolean(parsed.closeConn));
      return;
    }
    const body = parsed.data;

    const name = cleanName(body.name);
    if (name === null) {
      sendJson(res, 400, { error: 'invalid_name' });
      return;
    }

    if (room.passwordHash !== null) {
      if (body.password !== undefined && typeof body.password !== 'string') {
        sendJson(res, 400, { error: 'invalid_password' });
        return;
      }
      const attempt = body.password === undefined ? '' : cleanPasswordForVerify(body.password);
      // tries from one address go one after another: a hundred sent at once must not all be checked before the first one counts
      const before = passwordLine.get(wrongKey) || Promise.resolve();
      const mine = before.then(() => {
        const rec = wrongPasswords.get(wrongKey);
        return rec && rec.blockedUntil > now() ? null : verifyPassword(attempt, room.passwordHash).then((good) => { if (!good) countWrong(); return good; });
      });
      const line = mine.catch(() => {});
      passwordLine.set(wrongKey, line);
      line.then(() => { if (passwordLine.get(wrongKey) === line) passwordLine.delete(wrongKey); });
      const ok = await mine;
      if (ok === null) {
        if (!blocked()) sendJson(res, 429, { error: 'too_many_attempts' });
        return;
      }
      if (!ok) {
        const delay = Math.min((wrongPasswords.get(wrongKey)?.count || 1) * limits.wrongPasswordDelayMs, limits.wrongPasswordMaxDelayMs);
        if (delay > 0) await sleep(delay);
        sendJson(res, 403, { error: 'access_denied' });
        return;
      }
      wrongPasswords.delete(wrongKey);
    }

    // Re-check room still exists after async scrypt
    if (!rooms.has(roomId) || !checkRoom(room, now())) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    if (room.people.size >= limits.maxPeoplePerRoom) {
      let away = null;
      for (const p of room.people.values()) if (p.id !== room.hostId && p.id !== room.awayHostId && p.streams.size === 0 && now() - p.disconnectedAt > limits.seatHeldMs && (!away || p.disconnectedAt < away.disconnectedAt)) away = p;
      if (away) { room.people.delete(away.id); room.tokens.delete(away.tokenHash); actionLimits.delete(away.tokenHash); }
    }
    if (room.people.size >= limits.maxPeoplePerRoom) {
      sendJson(res, 409, { error: 'room_full' });
      return;
    }

    const person = makePerson(room, cleanName(name, room), now());
    broadcastState(room);

    sendJson(res, 200, {
      roomId: room.id,
      token: person.token,
      personId: person.id,
      state: serializeState(room, person),
    });
  }

  function handleGetState(req, res, roomId) {
    const room = rooms.get(roomId);
    if (!room || !checkRoom(room, now())) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const person = authenticate(req, room);
    if (!person) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    sendJson(res, 200, { state: serializeState(room, person) });
  }

  function handleStream(req, res, roomId, hasQuery) {
    if (hasQuery) {
      sendJson(res, 400, { error: 'query_not_allowed' });
      return;
    }
    const room = rooms.get(roomId);
    if (!room || !checkRoom(room, now())) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const person = authenticate(req, room);
    if (!person) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (person.streams.size >= limits.maxStreamsPerToken) {
      sendJson(res, 429, { error: 'too_many_streams' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const wasDisconnected = person.streams.size === 0;
    const stream = { res, heartbeat: null, closed: false };
    person.streams.add(stream);
    person.disconnectedAt = null;
    room.emptySince = null;
    // Whoever made the room leads it again when they are back, unless the role was handed on by hand
    const back = room.awayHostId === person.id;
    if (back) { room.hostId = person.id; room.awayHostId = null; }
    room.used = true;
    const hostChanged = checkHostTakeover(room, now()) || back;

    stream.heartbeat = setInterval(() => {
      writeSse(room, person, stream, ': ping\n\n');
    }, limits.heartbeatMs);
    stream.heartbeat.unref();

    req.on('close', () => detachStream(room, person, stream, false));
    res.on('close', () => detachStream(room, person, stream, false));
    res.on('error', () => detachStream(room, person, stream, true));

    // Send initial snapshot to this stream; if presence or host changed, notify everyone else too
    const initFrame = `event: state\ndata: ${JSON.stringify(serializeState(room, person))}\n\n`;
    writeSse(room, person, stream, initFrame);
    if (wasDisconnected || hostChanged) {
      for (const other of room.people.values()) {
        if (other.id === person.id || other.streams.size === 0) continue;
        const frame = `event: state\ndata: ${JSON.stringify(serializeState(room, other))}\n\n`;
        for (const s of [...other.streams]) {
          writeSse(room, other, s, frame);
        }
      }
    }
  }

  async function handleAction(req, res, roomId) {
    const nowMs = now();
    const room = rooms.get(roomId);
    if (!room || !checkRoom(room, nowMs)) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const person = authenticate(req, room);
    if (!person) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (!consumeSlidingLimit(actionLimits, person.tokenHash, limits.maxActionsPerTokenPer10s, limits.actionWindowMs, nowMs)) {
      sendJson(res, 429, { error: 'rate_limited' });
      return;
    }

    const parsed = await readJsonBody(req, limits.maxBodyBytes, limits.bodyTimeoutMs);
    if (parsed.error) {
      sendJson(res, parsed.error, { error: parsed.code }, {}, Boolean(parsed.closeConn));
      return;
    }
    const body = parsed.data;
    // the body may come seconds later: by then the person may be out, or the room gone
    if (rooms.get(roomId) !== room || !checkRoom(room, now()) || room.people.get(person.id) !== person) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (typeof body.type !== 'string') {
      sendJson(res, 400, { error: 'invalid_action' });
      return;
    }

    const isHost = room.hostId === person.id;

    switch (body.type) {
      case 'vote': {
        if (body.roundNo !== undefined && body.roundNo !== room.roundNo) {
          sendJson(res, 409, { error: 'stale_round' });
          return;
        }
        if (room.phase !== 'voting') {
          sendJson(res, 409, { error: 'round_revealed' });
          return;
        }
        if (person.observer) {
          sendJson(res, 409, { error: 'observer_cannot_vote' });
          return;
        }
        if (body.card === null) {
          person.vote = null;
        } else if (typeof body.card === 'string') {
          const valid = SCALES[room.scale].cards.includes(body.card) || EXTRA_CARDS.includes(body.card);
          if (!valid) {
            sendJson(res, 400, { error: 'invalid_card' });
            return;
          }
          person.vote = body.card;
        } else {
          sendJson(res, 400, { error: 'invalid_card' });
          return;
        }
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'observer': {
        if (typeof body.observer !== 'boolean') {
          sendJson(res, 400, { error: 'invalid_observer' });
          return;
        }
        person.observer = body.observer;
        if (person.observer && room.phase === 'voting') {
          person.vote = null;
        }
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'reveal': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        if (room.phase === 'revealed') {
          sendJson(res, 409, { error: 'already_revealed' });
          return;
        }
        room.phase = 'revealed';
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'next_round': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        room.phase = 'voting';
        room.roundNo++;
        for (const p of room.people.values()) {
          p.vote = null;
        }
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'scale': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        if (room.phase !== 'voting') {
          sendJson(res, 409, { error: 'cannot_change_scale_now' });
          return;
        }
        if (typeof body.scale !== 'string' || !Object.prototype.hasOwnProperty.call(SCALES, body.scale)) {
          sendJson(res, 400, { error: 'invalid_scale' });
          return;
        }
        if (room.scale !== body.scale) {
          room.scale = body.scale;
          room.roundNo++;
          for (const p of room.people.values()) {
            p.vote = null;
          }
          broadcastState(room);
        }
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'kick': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        if (typeof body.personId !== 'string' || body.personId === person.id) {
          sendJson(res, 400, { error: 'invalid_person' });
          return;
        }
        const target = room.people.get(body.personId);
        if (!target) {
          sendJson(res, 404, { error: 'person_not_found' });
          return;
        }
        room.people.delete(target.id);
        room.tokens.delete(target.tokenHash);
        actionLimits.delete(target.tokenHash);
        closePersonStreams(room, target, 'removed', { reason: 'removed' });
        if (room.awayHostId === target.id) room.awayHostId = null;
        if (room.emptySince === null && ![...room.people.values()].some((p) => p.streams.size > 0)) room.emptySince = now();
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'transfer_host': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        if (typeof body.personId !== 'string' || body.personId === person.id) {
          sendJson(res, 400, { error: 'invalid_person' });
          return;
        }
        const target = room.people.get(body.personId);
        if (!target) {
          sendJson(res, 404, { error: 'person_not_found' });
          return;
        }
        room.hostId = target.id;
        room.awayHostId = null;
        broadcastState(room);
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      // The host is gone: nobody has to wait until the role moves by itself. Whoever made the room gets it back when they return
      case 'take_host': {
        const host = room.people.get(room.hostId);
        if (!isHost && host && host.streams.size > 0) {
          sendJson(res, 409, { error: 'host_is_here' });
          return;
        }
        if (!isHost) {
          if (host) room.awayHostId = room.awayHostId || host.id;
          room.hostId = person.id;
          if (room.awayHostId === person.id) room.awayHostId = null;
          broadcastState(room);
        }
        sendJson(res, 200, { ok: true, state: serializeState(room, person) });
        return;
      }

      case 'close_room': {
        if (!isHost) {
          sendJson(res, 403, { error: 'host_only' });
          return;
        }
        destroyRoom(room, 'closed');
        sendJson(res, 200, { ok: true, closed: true });
        return;
      }

      default:
        sendJson(res, 400, { error: 'unknown_action' });
    }
  }

  /** Keeps robots away without any outside service: before a letter the browser solves a small puzzle. The puzzle is signed here, is good for one letter and for a short time, and knows nothing about the person. */
  const signPuzzle = (head) => createHmac('sha256', hmacKey).update('letter:' + head).digest('base64url');
  function makePuzzle(nowMs) {
    const lately = (allLetters.get('all') || []).filter((t) => t > nowMs - 60 * 60 * 1000).length;
    const bits = limits.letterWorkBits + Math.min(5, Math.floor(lately / 5));
    const head = `${nowMs}.${bits}.${randomBytes(12).toString('base64url')}`;
    return { puzzle: `${head}.${signPuzzle(head)}`, bits, wait: limits.letterMinAgeMs };
  }
  /** null when the puzzle is ours, fresh, unused and solved; otherwise the reason */
  function puzzleFault(puzzle, answer, nowMs) {
    const m = typeof puzzle === 'string' && puzzle.length < 200 ? /^((\d{10,16})\.(\d{1,2})\.[A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/.exec(puzzle) : null;
    if (!m || !safeEqualStr(m[4], signPuzzle(m[1]))) return 'puzzle';
    const age = nowMs - Number(m[2]);
    if (age > limits.letterMaxAgeMs || spentPuzzles.has(puzzle)) return 'puzzle';
    if (age < limits.letterMinAgeMs) return 'too_fast';
    if (!Number.isSafeInteger(answer) || answer < 0) return 'puzzle';
    const hash = createHash('sha256').update(`${puzzle}:${answer}`).digest();
    return Math.clz32(hash.readUInt32BE(0)) >= Number(m[3]) ? null : 'puzzle';
  }

  /** The contact form of the site. The letter goes to the site's own mailbox and is not kept here. */
  async function handleLetter(req, res) {
    if (!box) {
      sendJson(res, 503, { error: 'no_mailbox' });
      return;
    }
    const body = await readJsonBody(req, limits.maxLetterBytes, limits.bodyTimeoutMs);
    if (body.error) {
      sendJson(res, body.error, { error: body.code }, {}, body.closeConn);
      return;
    }
    // a browser always says where a letter comes from; the origin itself was compared with the host already
    const from = req.headers['sec-fetch-site'];
    if (req.headers.origin === undefined || (from !== undefined && from !== 'same-origin')) {
      sendJson(res, 403, { error: 'origin_mismatch' });
      return;
    }
    const { text: rawText, reply: rawReply, page: rawPage, site, puzzle, answer } = body.data;
    const nowMs = now();
    const fault = puzzleFault(puzzle, answer, nowMs);
    if (fault) {
      sendJson(res, 403, { error: fault });
      return;
    }
    const text = typeof rawText === 'string' ? rawText.replace(/\r\n?/g, '\n').split('\n').map((x) => x.replace(/\t/g, ' ').replace(CTRL_BIDI_RE, '')).join('\n').trim() : '';
    const long = [...text].length;
    if (long < 5 || long > limits.maxLetterChars) {
      sendJson(res, 400, { error: 'bad_text' });
      return;
    }
    if ((text.match(/https?:\/\/|www\./gi) || []).length > limits.maxLetterLinks) {
      sendJson(res, 400, { error: 'many_links' });
      return;
    }
    const reply = typeof rawReply === 'string' ? rawReply.trim() : '';
    if (reply && !isAddress(reply)) {
      sendJson(res, 400, { error: 'bad_address' });
      return;
    }
    // a field people do not see: whatever fills it in is told that all is well
    if (typeof site === 'string' && site) {
      sendJson(res, 200, { ok: true });
      return;
    }
    const ipHash = clientIpHash(req, trustProxy, hmacKey);
    if (!consumeSlidingLimit(letterLimits, ipHash, limits.maxLettersPerIpPerHour, limits.ipWindowMs, nowMs)) {
      sendJson(res, 429, { error: 'too_many' });
      return;
    }
    if (lettersWaiting >= limits.maxLettersWaiting || !consumeSlidingLimit(allLetters, 'all', limits.maxLettersPerDay, 24 * 60 * 60 * 1000, nowMs)) {
      sendJson(res, 503, { error: 'busy' });
      return;
    }
    const page = typeof rawPage === 'string' && /^\/[a-z0-9/-]{0,80}$/.test(rawPage) ? rawPage : '';
    lettersWaiting++;
    spentPuzzles.set(puzzle, nowMs + limits.letterMaxAgeMs);
    try {
      await post(box, { text, reply, page });
      sendJson(res, 200, { ok: true });
    } catch (e) {
      spentPuzzles.delete(puzzle); // the person may press the button again
      console.error('A letter was not sent:', String(e?.message || e).replace(/[^\s<>]+@[^\s<>]+/g, '…').slice(0, 200));
      sendJson(res, 502, { error: 'not_sent' });
    } finally {
      lettersWaiting--;
    }
  }

  async function onRequest(req, res) {
    try {
      if (!originMatchesHost(req.headers.origin, req.headers.host)) {
        sendJson(res, 403, { error: 'origin_mismatch' });
        return;
      }

      const rawUrl = req.url || '/';
      const qIdx = rawUrl.indexOf('?');
      const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
      const hasQuery = qIdx !== -1 && qIdx < rawUrl.length - 1;
      const method = req.method || 'GET';

      if (pathname === '/room') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD' });
          return;
        }
        res.writeHead(308, {
          Location: '/room/',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        });
        res.end();
        return;
      }

      if (pathname === '/room/' || pathname === '/room/app.js' || pathname === '/room/app.css' || pathname === '/room/LICENSE.txt') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD' });
          return;
        }
        const asset = assets.get(pathname);
        if (!asset) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }
        sendStatic(req, res, asset);
        return;
      }

      if (pathname === '/room/api/health') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/room/api/rooms') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
          return;
        }
        await handleCreateRoom(req, res);
        return;
      }

      if (pathname === '/room/api/letter') {
        if (method === 'GET') {
          if (box) sendJson(res, 200, makePuzzle(now()));
          else sendJson(res, 503, { error: 'no_mailbox' });
          return;
        }
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, POST' });
          return;
        }
        await handleLetter(req, res);
        return;
      }

      if (pathname === '/room/api/find') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
          return;
        }
        await handleFindRoom(req, res);
        return;
      }

      if (pathname.startsWith('/room/api/rooms/')) {
        const rest = pathname.slice('/room/api/rooms/'.length).split('/');
        const roomId = rest[0];
        if (!ROOM_ID_RE.test(roomId)) {
          sendJson(res, 404, { error: 'not_found' });
          return;
        }

        if (rest.length === 1) {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
            return;
          }
          handleGetRoomInfo(req, res, roomId);
          return;
        }

        if (rest.length === 2) {
          const sub = rest[1];
          if (sub === 'join') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
              return;
            }
            await handleJoinRoom(req, res, roomId);
            return;
          }
          if (sub === 'state') {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
              return;
            }
            handleGetState(req, res, roomId);
            return;
          }
          if (sub === 'stream') {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
              return;
            }
            handleStream(req, res, roomId, hasQuery);
            return;
          }
          if (sub === 'action') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
              return;
            }
            await handleAction(req, res, roomId);
            return;
          }
        }
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'internal_error' });
      } else if (!res.destroyed) {
        res.destroy();
      }
    }
  }

  const server = createServer((req, res) => {
    void onRequest(req, res);
  });
  server.requestTimeout = 0; // Allow long-lived SSE streams
  server.headersTimeout = 15000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;

  return {
    server,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}`,
    tick: sweep,
    inspect() {
      return {
        rooms: rooms.size,
        createCounters: createLimits.size,
        joinCounters: joinLimits.size,
        wrongPasswordCounters: wrongPasswords.size,
        actionCounters: actionLimits.size,
        letterCounters: letterLimits.size,
        spentPuzzles: spentPuzzles.size,
      };
    },
    async close() {
      clearInterval(sweepTimer);
      for (const room of [...rooms.values()]) {
        destroyRoom(room, 'closed');
      }
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const srv = await start();
  const shutdown = () => {
    void srv.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
