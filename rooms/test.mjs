// SPDX-License-Identifier: AGPL-3.0-or-later
// Server tests for Handy Deck online rooms (fetch only, no browser).
// Run: node rooms/build.mjs && node rooms/test.mjs
import http from 'node:http';
import { roomRegressions } from '../tools/test/regressions.mjs';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, network } from './server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;
const failures = [];

function section(title) {
  console.log('\n' + title);
}

function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ' [' + detail + ']' : ''}`);
    console.log(`  FAIL ${name}${detail ? ' [' + detail + ']' : ''}`);
  }
  return Boolean(ok);
}

async function jsonReq(baseUrl, reqPath, { method = 'GET', body, token, headers = {} } = {}) {
  const hdrs = { ...headers };
  let payload;
  if (body !== undefined) {
    if (!Object.keys(hdrs).some((k) => k.toLowerCase() === 'content-type')) {
      hdrs['Content-Type'] = 'application/json';
    }
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  if (token) hdrs.Authorization = `Bearer ${token}`;
  const res = await fetch(baseUrl + reqPath, { method, headers: hdrs, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, data };
}

/** Opens an SSE stream via fetch + Authorization header and buffers raw bytes and parsed events. */
async function openStream(baseUrl, roomId, token) {
  const ctrl = new AbortController();
  const res = await fetch(`${baseUrl}/room/api/rooms/${roomId}/stream`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
    signal: ctrl.signal,
  });
  if (res.status !== 200) {
    const text = await res.text();
    return { status: res.status, text, close() {} };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let rawBytes = '';
  let buf = '';
  let closed = false;
  const waiters = [];

  function notify() {
    while (waiters.length > 0) {
      const w = waiters[0];
      if (w.pred()) {
        waiters.shift();
        clearTimeout(w.timer);
        w.resolve();
      } else {
        break;
      }
    }
  }

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        rawBytes += chunk;
        buf += chunk.replace(/\r\n/g, '\n');
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let type = 'message';
          const lines = [];
          for (const line of block.split('\n')) {
            if (!line || line.startsWith(':')) continue;
            const c = line.indexOf(':');
            const f = c === -1 ? line : line.slice(0, c);
            let v = c === -1 ? '' : line.slice(c + 1);
            if (v.startsWith(' ')) v = v.slice(1);
            if (f === 'event') type = v;
            else if (f === 'data') lines.push(v);
          }
          if (lines.length) {
            events.push({ type, raw: block, data: JSON.parse(lines.join('\n')) });
          }
        }
        notify();
      }
    } catch {
      // aborted or socket closed
    } finally {
      closed = true;
      notify();
    }
  })();

  function waitFor(pred, timeoutMs = 4000) {
    if (pred()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('stream waitFor timeout')), timeoutMs);
      waiters.push({ pred, resolve, timer });
    });
  }

  await waitFor(() => events.length >= 1);

  return {
    status: 200,
    headers: res.headers,
    events,
    get raw() { return rawBytes; },
    get closed() { return closed; },
    get lastState() {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].type === 'state') return events[i].data;
      }
      return null;
    },
    waitFor,
    async close() {
      ctrl.abort();
      await pump;
    },
  };
}

function hasNoRemovedFields(obj) {
  return obj && !('title' in obj) && !('subject' in obj) && !('round' in obj) && !('history' in obj);
}

await roomRegressions(check);

// ---- 1. Health, static assets, security headers, source checks ----
section('Health, static assets, and source checks');
{
  const src = readFileSync(path.join(HERE, 'server.mjs'), 'utf8');
  check('server.mjs uses async scrypt and never scryptSync', src.includes('scrypt(') && !src.includes('scryptSync'));
  check('server.mjs uses timingSafeEqual', src.includes('timingSafeEqual'));

  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const health = await jsonReq(srv.url, '/room/api/health');
    check('GET /room/api/health returns 200 {"ok":true}', health.status === 200 && health.text === '{"ok":true}', health.text);
    check('health response contains no digits and Cache-Control no-store', !/\d/.test(health.text) && health.headers.get('cache-control') === 'no-store');

    const redir = await jsonReq(srv.url, '/room');
    check('GET /room redirects to /room/', (redir.status === 301 || redir.status === 308) && redir.headers.get('location') === '/room/', `${redir.status} ${redir.headers.get('location')}`);

    const page = await jsonReq(srv.url, '/room/');
    const csp = page.headers.get('content-security-policy') || '';
    check('GET /room/ returns 200 with strict CSP', page.status === 200 && csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("style-src 'self'") && csp.includes("frame-ancestors 'none'"), csp);
    check('GET /room/ sets Referrer-Policy no-referrer and X-Content-Type-Options nosniff', page.headers.get('referrer-policy') === 'no-referrer' && page.headers.get('x-content-type-options') === 'nosniff');
    check('GET /room/ HTML has title Handy Deck and no inline script body or style attribute', page.text.includes('<title>Handy Deck</title>') && !/<style\b/i.test(page.text) && !/\bstyle\s*=/i.test(page.text) && !/<script(?![^>]*\bsrc=)/i.test(page.text));

    const js = await jsonReq(srv.url, '/room/app.js');
    const css = await jsonReq(srv.url, '/room/app.css');
    const licence = await jsonReq(srv.url, '/room/LICENSE.txt');
    check('the text of the licence comes with the program', licence.status === 200 && licence.text.includes('GNU AFFERO GENERAL PUBLIC LICENSE') && js.text.includes('/room/LICENSE.txt'));
    check('GET /room/app.js and /room/app.css return 200', js.status === 200 && css.status === 200 && js.text.includes('SCALES') && css.text.includes('--mat'));
  } finally {
    await srv.close();
  }
}

// ---- 2. No value leaks before reveal & removed fields ignored ----
section('No value leaks before reveal and removed fields ignored');
{
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const create = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Alice', title: 'Secret Topic', subject: 'Hidden Subject', scale: 'fib' },
    });
    check('create room returns 201 with id >= 80 bits and distinct token/personId', create.status === 201 && create.data.roomId.length >= 14 && create.data.token !== create.data.personId);
    check('unknown fields title/subject on create are ignored and never come back', hasNoRemovedFields(create.data.state) && !create.text.includes('Secret Topic') && !create.text.includes('Hidden Subject'), create.text.slice(0, 200));
    const { roomId, token: tokA } = create.data;

    const infoOpen = await jsonReq(srv.url, `/room/api/rooms/${roomId}`);
    check('open room pre-join info exposes only exists and hasPassword=false', infoOpen.status === 200 && Object.keys(infoOpen.data).sort().join(',') === 'exists,hasPassword' && infoOpen.data.hasPassword === false, infoOpen.text);

    const joinB = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Bob', title: 'Ignored', subject: 'Ignored2' } });
    check('Bob joins room and unknown fields never appear', joinB.status === 200 && joinB.data.token !== tokA && hasNoRemovedFields(joinB.data.state) && !joinB.text.includes('Ignored'));
    const tokB = joinB.data.token;

    // Query string token on stream must be rejected
    const badStream = await fetch(`${srv.url}/room/api/rooms/${roomId}/stream?token=${tokB}`);
    check('stream rejects query string token', badStream.status === 400 || badStream.status === 401, String(badStream.status));
    await badStream.text();

    const sA = await openStream(srv.url, roomId, tokA);
    const sB = await openStream(srv.url, roomId, tokB);
    check('both streams connected via Authorization header', sA.status === 200 && sB.status === 200);

    const voteA = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'vote', card: '13' },
    });
    check('Alice votes 13', voteA.status === 200 && voteA.data.state.me.card === '13');

    await sB.waitFor(() => sB.lastState?.people.find((p) => p.name === 'Alice')?.voted === true);
    check('Bob raw SSE bytes NEVER contain Alice card value "13" or Alice token', !sB.raw.includes('"13"') && !sB.raw.includes(tokA), sB.raw.slice(-200));

    const voteB = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokB, body: { type: 'vote', card: '5' },
    });
    check('Bob votes 5', voteB.status === 200);
    await sA.waitFor(() => sA.lastState?.people.find((p) => p.name === 'Bob')?.voted === true);
    check('Alice raw SSE bytes NEVER contain Bob card value "5" or Bob token', !sA.raw.includes('"5"') && !sA.raw.includes(tokB));

    const stateB = await jsonReq(srv.url, `/room/api/rooms/${roomId}/state`, { token: tokB });
    const aliceInB = stateB.data.state.people.find((p) => p.name === 'Alice');
    const bobInB = stateB.data.state.people.find((p) => p.name === 'Bob');
    check('Bob /state has own card 5, Alice has voted=true and no card field', bobInB.card === '5' && aliceInB.voted === true && !('card' in aliceInB) && !stateB.text.includes('"13"'));

    // Late joiner C during voting
    const joinC = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Clara' } });
    check('late joiner response leaks no values or tokens', joinC.status === 200 && !joinC.text.includes('"13"') && !joinC.text.includes('"5"') && !joinC.text.includes(tokA) && !joinC.text.includes(tokB));
    const tokC = joinC.data.token;
    const sC = await openStream(srv.url, roomId, tokC);
    check('late joiner raw SSE bytes leak no values', sC.status === 200 && !sC.raw.includes('"13"') && !sC.raw.includes('"5"'));

    // Reconnecting person B during voting
    await sB.close();
    const sB2 = await openStream(srv.url, roomId, tokB);
    check('reconnecting Bob sees own card 5 and NEVER sees Alice card 13', sB2.status === 200 && sB2.lastState.me.card === '5' && !sB2.raw.includes('"13"') && !sB2.raw.includes(tokA));

    // Removed action "subject" returns 400 unknown_action
    const subjAction = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'subject', subject: 'Gone' },
    });
    check('removed action type subject is rejected as unknown_action (400)', subjAction.status === 400 && subjAction.data.error === 'unknown_action', subjAction.text);

    // Clara votes ?, observer joins, reveal, summary, no post-reveal voting
    await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokC, body: { type: 'vote', card: '?' } });
    const joinD = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Dan' } });
    const tokD = joinD.data.token;
    await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokD, body: { type: 'observer', observer: true } });
    const obsVote = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokD, body: { type: 'vote', card: '3' } });
    check('observer cannot vote (409)', obsVote.status === 409);

    await sA.waitFor(() => sA.lastState?.allVoted === true);
    check('allVoted becomes true ignoring observer', sA.lastState.allVoted === true);

    const nonHostReveal = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokB, body: { type: 'reveal' } });
    check('non-host cannot reveal (403)', nonHostReveal.status === 403);

    const reveal = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokA, body: { type: 'reveal' } });
    check('host reveals cards', reveal.status === 200 && reveal.data.state.phase === 'revealed');

    await sB2.waitFor(() => sB2.lastState?.phase === 'revealed');
    const st = sB2.lastState;
    check('revealed people keep seat order: Alice, Bob, Clara, Dan', st.people.map((p) => p.name).join(',') === 'Alice,Bob,Clara,Dan', st.people.map((p) => p.name).join(','));
    check('summary has no median, min=5, max=13, ? uncounted, no average', !('median' in st.summary) && st.summary.min === '5' && st.summary.max === '13' && st.summary.counted === 2 && !('average' in st.summary) && !('mean' in st.summary) && st.summary.distribution.find((d) => d.card === '?')?.counted === false);

    const voteAfter = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokB, body: { type: 'vote', card: '8' } });
    check('cannot change card after reveal (409)', voteAfter.status === 409);

    const scaleDuringReveal = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokA, body: { type: 'scale', scale: 'tee' } });
    check('cannot change scale while revealed (409)', scaleDuringReveal.status === 409);

    // Next round ignores unknown subject/title fields and resets votes
    const next1 = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'next_round', subject: 'Should be ignored', title: 123 },
    });
    check('next_round resets votes and ignores subject/title fields', next1.status === 200 && next1.data.state.phase === 'voting' && next1.data.state.me.card === null && hasNoRemovedFields(next1.data.state) && !next1.text.includes('Should be ignored'), next1.text.slice(0, 200));

    const oldRound = reveal.data.state.roundNo, currentRound = next1.data.state.roundNo;
    const lateVote = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {method:'POST', token:tokB, body:{type:'vote', card:'8', roundNo:oldRound}});
    const afterLate = await jsonReq(srv.url, `/room/api/rooms/${roomId}/state`, {token:tokB});
    check('old round vote rejected without changing the new round', Number.isInteger(oldRound) && currentRound === oldRound + 1 && lateVote.status === 409 && lateVote.data.error === 'stale_round' && afterLate.data.state.me.card === null);
    const freshVote = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {method:'POST', token:tokB, body:{type:'vote', card:'8', roundNo:currentRound}});
    check('current round vote accepted with existing response fields', freshVote.status === 200 && freshVote.data.ok === true && freshVote.data.state.roundNo === currentRound && freshVote.data.state.me.card === '8' && freshVote.data.state.people.length === 4 && freshVote.data.state.no > next1.data.state.no);
    const legacyVote = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {method:'POST', token:tokB, body:{type:'vote', card:null}});
    check('legacy vote without round number still accepted', legacyVote.status === 200 && legacyVote.data.state.me.card === null);

    // Scale change to tee: distribution only
    const setTee = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokA, body: { type: 'scale', scale: 'tee' } });
    check('host changes scale between rounds to tee', setTee.status === 200 && setTee.data.state.scale === 'tee');
    await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokA, body: { type: 'vote', card: 'S' } });
    await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokB, body: { type: 'vote', card: 'XL' } });
    await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokC, body: { type: 'vote', card: 'break' } });
    const revTee = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokA, body: { type: 'reveal' } });
    check('tee scale reveal has min=S, max=XL, break uncounted', revTee.data.state.summary.min === 'S' && revTee.data.state.summary.max === 'XL' && revTee.data.state.summary.distribution.find((d) => d.card === 'break')?.counted === false);

    await Promise.all([sA.close(), sB2.close(), sC.close()]);
  } finally {
    await srv.close();
  }
}

// ---- 3. Password hashing, generic answer, slowdown, blocking, and TRUST_PROXY ----
section('Password protection, slowdown, blocking, and TRUST_PROXY');
{
  let clock = 1_700_000_000_000;
  const srv = await start({
    port: 0,
    host: '127.0.0.1',
    now: () => clock,
    trustProxy: true,
    limits: { wrongPasswordDelayMs: 50, wrongPasswordMaxDelayMs: 100, unusedRoomTtlMs: 2 * 60 * 60 * 1000 },
  });
  try {
    const cr = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Host', title: 'Hidden Title', scale: 'fib', password: 'correct-password' },
      headers: { 'X-Forwarded-For': '198.51.100.1' },
    });
    check('password room created', cr.status === 201);
    const { roomId } = cr.data;

    const info = await jsonReq(srv.url, `/room/api/rooms/${roomId}`);
    check('password room pre-join exposes only exists and hasPassword=true', info.status === 200 && Object.keys(info.data).sort().join(',') === 'exists,hasPassword' && info.data.hasPassword === true && !info.text.includes('Hidden Title'), info.text);

    const t0 = Date.now();
    const w1 = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { name: 'Eve', password: 'wrong' },
      headers: { 'X-Forwarded-For': '10.0.0.1, 203.0.113.10' },
    });
    const elapsed1 = Date.now() - t0;
    const wShort = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { name: 'Eve', password: 'ab' },
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    });
    check('wrong password returns generic 403 and is slowed', w1.status === 403 && w1.text === wShort.text && w1.data.error === 'access_denied' && elapsed1 >= 40, `status=${w1.status} elapsed=${elapsed1}ms`);

    // 8 more wrong attempts (total 10)
    let all403 = true;
    for (let i = 0; i < 8; i++) {
      const r = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
        method: 'POST',
        body: { name: 'Eve', password: `nope-${i}` },
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      if (r.status !== 403) all403 = false;
    }
    check('first 10 wrong attempts return 403', all403);

    // 11th attempt even with CORRECT password is blocked for this IP
    const blocked = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { name: 'Eve', password: 'correct-password' },
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    });
    check('after 10 wrong tries, same IP is blocked with 429 and Retry-After', blocked.status === 429 && Number(blocked.headers.get('retry-after')) > 0);

    // Different IP (last entry of X-Forwarded-For) can still join with correct password
    const otherIp = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { name: 'Frank', password: 'correct-password' },
      headers: { 'X-Forwarded-For': '203.0.113.10, 203.0.113.99' },
    });
    check('different IP (last X-Forwarded-For entry) joins with right password', otherIp.status === 200 && hasNoRemovedFields(otherIp.data.state));

    // After block window expires, blocked IP can join again
    clock += 16 * 60 * 1000;
    srv.tick();
    const unblocked = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: { name: 'Grace', password: 'correct-password' },
      headers: { 'X-Forwarded-For': '203.0.113.10' },
    });
    check('blocked IP is unblocked after window expires', unblocked.status === 200);
  } finally {
    await srv.close();
  }

  // Without TRUST_PROXY, X-Forwarded-For must be ignored
  const srvNoProxy = await start({
    port: 0,
    host: '127.0.0.1',
    trustProxy: false,
    limits: { maxCreatesPerIpPerHour: 1 },
  });
  try {
    const a = await jsonReq(srvNoProxy.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'One', scale: 'fib' },
      headers: { 'X-Forwarded-For': '198.51.100.11' },
    });
    const b = await jsonReq(srvNoProxy.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Two', scale: 'fib' },
      headers: { 'X-Forwarded-For': '198.51.100.22' },
    });
    check('without TRUST_PROXY, X-Forwarded-For is ignored for IP limits', a.status === 201 && b.status === 429);
  } finally {
    await srvNoProxy.close();
  }
}

// ---- 4. Removed token is dead & host transfer / close room ----
section('Remove person, transfer host, close room');
{
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const cr = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'HostA', scale: 'tee' } });
    const { roomId, token: tokA } = cr.data;
    const jB = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'UserB' } });
    const jC = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'UserC' } });
    const { token: tokB, personId: idB } = jB.data;
    const { token: tokC, personId: idC } = jC.data;

    const sB = await openStream(srv.url, roomId, tokB);
    const sC = await openStream(srv.url, roomId, tokC);

    const kick = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'kick', personId: idB },
    });
    check('host removes UserB', kick.status === 200 && kick.data.state.people.length === 2);

    await sB.waitFor(() => sB.closed);
    check('removed person stream receives removed event and closes', sB.events.some((e) => e.type === 'removed') && sB.closed);

    const deadState = await jsonReq(srv.url, `/room/api/rooms/${roomId}/state`, { token: tokB });
    const deadAction = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token: tokB, body: { type: 'vote', card: '2' } });
    const deadStream = await openStream(srv.url, roomId, tokB);
    check('removed token is completely dead (401 on state, action, stream)', deadState.status === 401 && deadAction.status === 401 && deadStream.status === 401);

    // Transfer host to C, then C closes room
    const xfer = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'transfer_host', personId: idC },
    });
    check('host transfers role to UserC', xfer.status === 200 && xfer.data.state.me.isHost === false);
    const oldHostFail = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokA, body: { type: 'reveal' },
    });
    check('old host loses host privileges (403)', oldHostFail.status === 403);

    const closeRes = await jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, {
      method: 'POST', token: tokC, body: { type: 'close_room' },
    });
    await sC.waitFor(() => sC.closed);
    const afterClose = await jsonReq(srv.url, `/room/api/rooms/${roomId}`);
    check('new host closes room, stream gets closed event, room returns 404', closeRes.status === 200 && sC.events.some((e) => e.type === 'closed') && afterClose.status === 404);
  } finally {
    await srv.close();
  }
}

// ---- 5. Host takeover after 5 minutes with injected clock ----
section('Host takeover after 5 minutes');
{
  let clock = 1_700_000_000_000;
  const srv = await start({ port: 0, host: '127.0.0.1', now: () => clock });
  try {
    const cr = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'HostA', scale: 'fib' } });
    const { roomId, token: tokA } = cr.data;
    const jB = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Bob' } });
    const jC = await jsonReq(srv.url, `/room/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Clara' } });
    const tokB = jB.data.token;
    const tokC = jC.data.token;

    const sA = await openStream(srv.url, roomId, tokA);
    const sB = await openStream(srv.url, roomId, tokB);
    const sC = await openStream(srv.url, roomId, tokC);

    await sA.close();
    await sB.waitFor(() => sB.lastState?.people.find((p) => p.name === 'HostA')?.connected === false);

    const take = (token) => jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token, body: { type: 'take_host' } });
    const t1 = await take(tokC), t2 = await take(tokB);
    check('somebody present takes the lead at once when the host is gone, and nobody takes it from them', t1.status === 200 && t1.data.state.me.isHost === true && t2.status === 409 && t2.data.error === 'host_is_here', JSON.stringify([t1.data?.error, t2.data]).slice(0, 200));
    const sA1 = await openStream(srv.url, roomId, tokA);
    check('the host who comes back leads again', sA1.lastState.me.isHost === true && (await take(tokC)).status === 409);
    await sA1.close();
    await sB.waitFor(() => sB.lastState?.people.find((p) => p.name === 'HostA')?.connected === false);

    clock += 299_000;
    srv.tick();
    const at59 = await jsonReq(srv.url, `/room/api/rooms/${roomId}/state`, { token: tokB });
    check('just before 5 minutes, old host is still host', at59.data.state.people.find((p) => p.name === 'HostA').isHost === true && at59.data.state.me.isHost === false);

    clock += 2_000;
    srv.tick();
    await sB.waitFor(() => sB.lastState?.me.isHost === true);
    await sC.waitFor(() => sC.lastState?.people.find((p) => p.name === 'Bob')?.isHost === true);
    check('after 5 minutes, longest-present connected person (Bob) becomes host', sB.lastState.me.isHost === true && sC.lastState.me.isHost === false);

    // The old host leads again when they are back
    const sA2 = await openStream(srv.url, roomId, tokA);
    check('the old host is back and leads again', sA2.lastState.me.isHost === true && sA2.lastState.people.find((p) => p.name === 'Bob').isHost === false);
    const vote = (token, card) => jsonReq(srv.url, `/room/api/rooms/${roomId}/action`, { method: 'POST', token, body: { type: 'vote', card } });
    await sC.close();
    await sB.waitFor(() => sB.lastState?.people.find((p) => p.name === 'Clara')?.connected === false);
    const v1 = await vote(tokA, '5'), v2 = await vote(tokB, '8');
    check('nobody waits for the card of a person who is away', v1.status === 200 && v1.data.state.allVoted === false && v2.data.state.allVoted === true, JSON.stringify([v1.data, v2.data]).slice(0, 300));

    await Promise.all([sA2.close(), sB.close(), sC.close()]);
  } finally {
    await srv.close();
  }
}

// ---- 5b. Addresses, names and seats ----
section('Addresses, names and seats');
{
  check('one IPv6 network counts as one address, IPv4 as it is', network('2001:db8:1:2:aaaa::1') === network('2001:db8:1:2::9') && network('2001:db8:1:2::9') !== network('2001:db8:1:3::9') && network('::ffff:192.0.2.7') === '192.0.2.7' && network('::1') === '0:0:0:0::/64');
  let clock = 1_700_000_000_000;
  const srv = await start({ port: 0, host: '127.0.0.1', now: () => clock, trustProxy: true, limits: { maxPeoplePerRoom: 3 } });
  try {
    const make = (n) => jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Host', scale: 'fib' }, headers: { 'X-Forwarded-For': `2001:db8:5:5::${n.toString(16)}` } });
    const made = []; for (let i = 1; i <= 25; i++) made.push((await make(i)).status);
    check('new addresses of one network do not get past the limit', made.filter((x) => x === 201).length === 20 && made.at(-1) === 429, made.join());
    const r = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Host', scale: 'fib' } }), id = r.data.roomId, join = (name) => jsonReq(srv.url, `/room/api/rooms/${id}/join`, { method: 'POST', body: { name } });
    const s = await openStream(srv.url, id, r.data.token);
    check('a name nobody can see is refused', (await join('\u200B\u200B')).status === 400 && (await join('\u3164')).status === 400);
    check('nothing unseen makes a name new', (await (async () => { const j = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Żaba', scale: 'fib' }, headers: { 'X-Forwarded-For': '2001:db8:7:7::1' } }); const n = async (x) => (await jsonReq(srv.url, `/room/api/rooms/${j.data.roomId}/join`, { method: 'POST', body: { name: x } })).data.state?.me.name; return [await n('Z\u034F\u0307aba'), await n('Ża\u200Cba')]; })()).every((x) => /\(\d\)$/.test(x || '')));
    const twin = await join('ho\u200Bst'); check('the name of somebody else gets a number', twin.data.state.me.name === 'host (2)', JSON.stringify(twin.data.state?.me));
    await join('Third'); check('a full room is full', (await join('Fourth')).status === 409);
    clock += 6 * 60_000; check('the seat of somebody long away is free', (await join('Fourth')).status === 200);
    clock += 5 * 60_000; srv.tick(); check('rooms nobody came into are gone after ten minutes, the used one stays', (await jsonReq(srv.url, `/room/api/rooms/${id}`)).status === 200 && srv.inspect().rooms === 1);
    await s.close();
  } finally { await srv.close(); }
}

{ // a flood of passwords sent at once, and a move whose body comes after its author was sent out
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const r = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Host', scale: 'fib', password: 'dobre haslo' } }), id = r.data.roomId;
    const flood = await Promise.all(Array.from({ length: 25 }, (_, i) => jsonReq(srv.url, `/room/api/rooms/${id}/join`, { method: 'POST', body: { name: 'X' + i, password: 'zle' + i } })));
    check('passwords sent at once do not get past the limit of tries', flood.filter((x) => x.status === 403).length === 10 && flood.filter((x) => x.status === 429).length === 15, flood.map((x) => x.status).join());
    const o = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Host', scale: 'fib' } }), b = await jsonReq(srv.url, `/room/api/rooms/${o.data.roomId}/join`, { method: 'POST', body: { name: 'Late' } });
    const u = new URL(srv.url), text = JSON.stringify({ type: 'vote', card: '5' });
    const late = new Promise((ok, no) => { const q = http.request({ host: u.hostname, port: u.port, method: 'POST', path: `/room/api/rooms/${o.data.roomId}/action`, headers: { 'Content-Type': 'application/json', 'Content-Length': text.length, Authorization: 'Bearer ' + b.data.token } }, (x) => { let t = ''; x.on('data', (d) => (t += d)); x.on('end', () => ok({ status: x.statusCode, t })); }); q.on('error', no); q.write(text.slice(0, 5)); setTimeout(() => q.end(text.slice(5)), 400); });
    await new Promise((x) => setTimeout(x, 150)); await jsonReq(srv.url, `/room/api/rooms/${o.data.roomId}/action`, { method: 'POST', token: o.data.token, body: { type: 'kick', personId: b.data.personId } });
    const l = await late; check('a move that arrives after its author was sent out changes nothing and shows nothing', l.status === 401 && !l.t.includes('people'), l.status + ' ' + l.t.slice(0, 80));
  } finally { await srv.close(); }
}

// ---- 6. Limits and memory cleanup with injected clock ----
section('Limits and memory cleanup');
{
  let clock = 1_700_000_000_000;
  const srv = await start({
    port: 0,
    host: '127.0.0.1',
    now: () => clock,
    limits: {
      unusedRoomTtlMs: 2 * 60 * 60 * 1000,
      maxRooms: 2,
      maxPeoplePerRoom: 2,
      maxCreatesPerIpPerHour: 2,
      maxJoinsPerIpPerHour: 2,
      maxActionsPerTokenPer10s: 3,
      maxStreamsPerToken: 2,
      wrongPasswordDelayMs: 0,
    },
  });
  try {
    const r1 = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A1', scale: 'fib' } });
    const r2 = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A2', scale: 'fib' } });
    const r3 = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A3', scale: 'fib' } });
    check('create rate limit per IP blocks 3rd room (429)', r1.status === 201 && r2.status === 201 && r3.status === 429);

    // Advance 1 hour + 1 ms so IP create limit resets, now hit maxRooms=2
    clock += 60 * 60 * 1000 + 1;
    const rFull = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A4', scale: 'fib' } });
    check('maxRooms=2 returns 503 when full', rFull.status === 503);

    // maxPeoplePerRoom=2
    const room1 = r1.data.roomId;
    const tok1 = r1.data.token;
    const j1 = await jsonReq(srv.url, `/room/api/rooms/${room1}/join`, { method: 'POST', body: { name: 'B1' } });
    const j2 = await jsonReq(srv.url, `/room/api/rooms/${room1}/join`, { method: 'POST', body: { name: 'B2' } });
    check('maxPeoplePerRoom=2 rejects 3rd person (409)', j1.status === 200 && j2.status === 409);

    // maxJoinsPerIpPerHour=2 (j1 and j2 already consumed 2 joins)
    const j3 = await jsonReq(srv.url, `/room/api/rooms/${r2.data.roomId}/join`, { method: 'POST', body: { name: 'B3' } });
    check('maxJoinsPerIpPerHour=2 rejects 3rd join (429)', j3.status === 429);

    // maxActionsPerTokenPer10s=3
    const a1 = await jsonReq(srv.url, `/room/api/rooms/${room1}/action`, { method: 'POST', token: tok1, body: { type: 'vote', card: '1' } });
    const a2 = await jsonReq(srv.url, `/room/api/rooms/${room1}/action`, { method: 'POST', token: tok1, body: { type: 'vote', card: '2' } });
    const a3 = await jsonReq(srv.url, `/room/api/rooms/${room1}/action`, { method: 'POST', token: tok1, body: { type: 'vote', card: '3' } });
    const a4 = await jsonReq(srv.url, `/room/api/rooms/${room1}/action`, { method: 'POST', token: tok1, body: { type: 'vote', card: '5' } });
    check('maxActionsPerTokenPer10s=3 blocks 4th action (429)', a1.status === 200 && a2.status === 200 && a3.status === 200 && a4.status === 429);

    // maxStreamsPerToken=2
    const st1 = await openStream(srv.url, room1, tok1);
    const st2 = await openStream(srv.url, room1, tok1);
    const st3 = await openStream(srv.url, room1, tok1);
    check('maxStreamsPerToken=2 blocks 3rd stream (429)', st1.status === 200 && st2.status === 200 && st3.status === 429);

    // Empty room TTL (2 hours): room2 has no streams since creation at t=0, currently t=1h+1ms
    // Advance +1h -> room2 reaches 2h empty -> deleted; room1 still connected -> alive
    clock += 60 * 60 * 1000;
    srv.tick();
    const checkR2 = await jsonReq(srv.url, `/room/api/rooms/${r2.data.roomId}`);
    const checkR1 = await jsonReq(srv.url, `/room/api/rooms/${room1}`);
    check('empty room deleted after 2 hours, connected room stays alive', checkR2.status === 404 && checkR1.status === 200);

    // Max room TTL (12 hours): even with connected streams, room1 expires at 12 hours
    clock += 10 * 60 * 60 * 1000 + 1000;
    srv.tick();
    await st1.waitFor(() => st1.closed);
    await st2.waitFor(() => st2.closed);
    const checkR1Expired = await jsonReq(srv.url, `/room/api/rooms/${room1}`);
    check('room deleted at 12 hours even while connected', checkR1Expired.status === 404 && st1.events.some((e) => e.type === 'closed' && e.data.reason === 'expired'));

    // Advance past all rate-limit windows and verify ALL memory structures are empty
    clock += 2 * 60 * 60 * 1000;
    srv.tick();
    const mem = srv.inspect();
    check('all memory structures cleaned (rooms, IP counters, action counters, wrong-password counters)', mem.rooms === 0 && mem.createCounters === 0 && mem.joinCounters === 0 && mem.wrongPasswordCounters === 0 && mem.actionCounters === 0, JSON.stringify(mem));
  } finally {
    await srv.close();
  }
}

// ---- 7. Security & input validation ----
section('Origin check, body limits, types, control/bidi chars, prototype pollution');
{
  const srv = await start({ port: 0, host: '127.0.0.1', limits: { maxCreatesPerIpPerHour: 100 } });
  try {
    // Origin checks
    const badOrigin = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Alice', scale: 'fib' },
      headers: { Origin: 'https://evil.example' },
    });
    const nullOrigin = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Alice', scale: 'fib' },
      headers: { Origin: 'null' },
    });
    const goodOrigin = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Alice', scale: 'fib' },
      headers: { Origin: srv.url },
    });
    check('Origin mismatch and null Origin rejected (403); matching Origin accepted (201)', badOrigin.status === 403 && nullOrigin.status === 403 && goodOrigin.status === 201);

    // Oversized body (> 4096 bytes)
    const bigBody = JSON.stringify({ name: 'A', scale: 'fib', extra: 'x'.repeat(5000) });
    const over = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: bigBody });
    check('oversized body (> 4 kB) rejected with 413', over.status === 413, String(over.status));

    // Non-JSON content-type
    const wrongCt = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: '{"name":"A","scale":"fib"}',
      headers: { 'Content-Type': 'text/plain' },
    });
    check('non-JSON Content-Type rejected with 415', wrongCt.status === 415);

    // Method & path allow-list
    const wrongMethod = await jsonReq(srv.url, '/room/api/health', { method: 'DELETE' });
    const unknownPath = await jsonReq(srv.url, '/room/api/does-not-exist');
    check('disallowed method returns 405 and unknown path returns 404', wrongMethod.status === 405 && unknownPath.status === 404);

    // Wrong types
    const badName = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 123, scale: 'fib' } });
    const badScale = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A', scale: ['fib'] } });
    const badPass = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'A', scale: 'fib', password: 'abc' } });
    check('wrong types and short password rejected with 400', badName.status === 400 && badScale.status === 400 && badPass.status === 400);

    // Unknown/removed fields even with arbitrary types are ignored cleanly
    const ignoredTypes = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'Clean', scale: 'fib', title: { x: 1 }, subject: [1, 2], history: ['old'], round: 99 },
    });
    check('removed fields with arbitrary types are ignored like unknown fields (201)', ignoredTypes.status === 201 && hasNoRemovedFields(ignoredTypes.data.state));

    // Control characters and bidi control characters removed
    const ctrl = await jsonReq(srv.url, '/room/api/rooms', {
      method: 'POST',
      body: { name: 'A\x00l\x07i\u202Ec\u2066e\x1F', scale: 'fib' },
    });
    check('control and bidi characters removed from name', ctrl.status === 201 && ctrl.data.state.me.name === 'Alice', JSON.stringify(ctrl.data?.state?.me));

    // Wrong types in actions
    const numCard = await jsonReq(srv.url, `/room/api/rooms/${ctrl.data.roomId}/action`, {
      method: 'POST', token: ctrl.data.token, body: { type: 'vote', card: 5 },
    });
    const strObs = await jsonReq(srv.url, `/room/api/rooms/${ctrl.data.roomId}/action`, {
      method: 'POST', token: ctrl.data.token, body: { type: 'observer', observer: 'yes' },
    });
    check('wrong types in actions (number card, string observer) rejected with 400', numCard.status === 400 && strObs.status === 400);

    // Prototype pollution keys (__proto__, constructor) and unknown fields
    const protoRaw = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}},"name":"Clean","scale":"fib","unknownField":42}';
    const protoRes = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: protoRaw });
    check('prototype-pollution keys and unknown fields ignored safely', protoRes.status === 201 && ({}).polluted === undefined && ({}).polluted2 === undefined && Object.prototype.polluted === undefined);
  } finally {
    await srv.close();
  }
}

{
  // The short code of a room
  let clock = Date.now();
  const srv = await start({ port: 0, host: '127.0.0.1', now: () => clock, limits: { maxCreatesPerIpPerHour: 100, maxWrongCodesPerIpPerHour: 5, unusedRoomTtlMs: 2 * 60 * 60 * 1000 } });
  try {
    const mk = () => jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Ada', scale: 'fib', password: 'tajne-haslo' } });
    const find = (code) => jsonReq(srv.url, '/room/api/find', { method: 'POST', body: { code } });
    const one = await mk(), two = await mk(), code = one.data.state.code;
    check('every room has its own six-digit code', /^\d{6}$/.test(code) && /^\d{6}$/.test(two.data.state.code) && code !== two.data.state.code);
    const hit = await find(code);
    check('the code leads to the room and tells nothing more', hit.status === 200 && JSON.stringify(hit.data) === JSON.stringify({ roomId: one.data.roomId }), hit.text);
    const join = await jsonReq(srv.url, `/room/api/rooms/${hit.data.roomId}/join`, { method: 'POST', body: { name: 'Ben' } });
    check('the code does not replace the password', join.status === 403 || join.status === 401, String(join.status));
    const wrong = code === '000000' ? '000001' : '000000';
    const odd = []; for (const c of [wrong, 482913, '', { a: 1 }, code + '0']) odd.push((await find(c)).status);
    check('wrong and odd codes are answered with 404', odd.every((x) => x === 404), odd.join());
    check('after too many wrong codes even a good one has to wait', (await find(code)).status === 429);
    clock += 61 * 60 * 1000;
    check('an hour later the code works again', (await find(code)).status === 200);
    await jsonReq(srv.url, `/room/api/rooms/${one.data.roomId}/action`, { method: 'POST', token: one.data.token, body: { type: 'close_room' } });
    check('a closed room gives its code back', (await find(code)).status === 404);
  } finally { await srv.close(); }
}

{
  // All bodies start before any of them ends. The limit must apply when they finish too.
  const srv = await start({ port: 0, host: '127.0.0.1', limits: { maxWrongCodesPerIpPerHour: 3, maxCreatesPerIpPerHour: 3, maxJoinsPerIpPerHour: 3 } });
  const pending = [];
  try {
    const room = await jsonReq(srv.url, '/room/api/rooms', { method: 'POST', body: { name: 'Host', scale: 'fib' } });
    const delayed = (route, body) => {
      const text = JSON.stringify(body), u = new URL(srv.url);
      let finish;
      const result = new Promise((ok, no) => {
        const req = http.request({ host: u.hostname, port: u.port, path: route, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } }, (res) => {
          res.resume(); res.on('end', () => ok(res.statusCode));
        });
        pending.push(req); req.on('error', no); req.write(text.slice(0, 2));
        finish = () => req.end(text.slice(2));
      });
      return { result, finish };
    };
    const wrong = room.data.state.code === '000000' ? '000001' : '000000';
    const attempts = [wrong, wrong, wrong, room.data.state.code].map((code) => delayed('/room/api/find', { code }));
    await new Promise((ok) => setTimeout(ok, 100));
    for (const a of attempts.slice(0, 3)) a.finish();
    const misses = await Promise.all(attempts.slice(0, 3).map((a) => a.result));
    attempts[3].finish();
    check('a good code with a delayed body cannot pass three already counted misses', misses.every((s) => s === 404) && await attempts[3].result === 429);
    const creates = Array.from({length: 4}, () => delayed('/room/api/rooms', {name:'Sample',scale:'fib'}));
    await new Promise((ok) => setTimeout(ok, 100)); creates.forEach((a) => a.finish());
    const cr = await Promise.all(creates.map((a) => a.result));
    check('parallel creates reserve the limit before reading bodies', cr.filter((s) => s === 201).length === 2 && cr.filter((s) => s === 429).length === 2, cr.join());
    const joins = Array.from({length: 4}, () => delayed(`/room/api/rooms/${room.data.roomId}/join`, {name:'Guest'}));
    await new Promise((ok) => setTimeout(ok, 100)); joins.forEach((a) => a.finish());
    const jr = await Promise.all(joins.map((a) => a.result));
    check('parallel joins reserve the limit before reading bodies', jr.filter((s) => s === 200).length === 3 && jr.filter((s) => s === 429).length === 1, jr.join());
  } finally { pending.forEach((req) => req.destroy()); await srv.close(); }
}

{
  // The contact form of the site, with a pretend mail server
  section('Contact form');
  const got = [];
  let mood = 'ok';
  const smtp = net.createServer((s) => {
    let data = null, buf = '';
    s.write('220 hi\r\n');
    s.on('error', () => {});
    s.on('data', (d) => {
      buf += d;
      for (;;) {
        if (data !== null) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          got.push({ ...data, raw: buf.slice(0, end) }); data = null; buf = buf.slice(end + 5); s.write('250 taken\r\n'); continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/.test(line)) s.write('250-here\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/.test(line)) s.write(mood === 'ok' ? '235 in\r\n' : '535 no\r\n');
        else if (/^RCPT/.test(line)) { s.to = line; s.write('250 ok\r\n'); }
        else if (line === 'DATA') { data = { to: s.to }; s.write('354 go\r\n'); }
        else if (line === 'QUIT') s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  let clock = Date.now();
  const mailbox = { host: '127.0.0.1', port: smtp.address().port, user: 'u', pass: 'p', from: 'box@example.com', to: 'box@example.com' };
  const limits = { letterWorkBits: 8 };
  const srv = await start({ port: 0, host: '127.0.0.1', now: () => clock, mailbox, limits });
  const solve = (puzzle, bits) => { for (let n = 0; ; n++) if (Math.clz32(createHash('sha256').update(`${puzzle}:${n}`).digest().readUInt32BE(0)) >= bits) return n; };
  const ready = async (age = 5000) => { const p = (await jsonReq(srv.url, '/room/api/letter')).data; clock += age; return { puzzle: p.puzzle, answer: solve(p.puzzle, p.bits) }; };
  const send = (body, headers = { Origin: srv.url }) => jsonReq(srv.url, '/room/api/letter', { method: 'POST', body, headers });
  const plain = (l) => Buffer.from(l.raw.split('\r\n\r\n').slice(1).join(''), 'base64').toString('utf8');
  try {
    const p1 = await ready();
    const one = await send({ ...p1, text: 'Zażółć gęślą jaźń.\nDruga linia.', reply: 'ada@example.org', page: '/pl/kontakt/' });
    check('a letter reaches the mailbox of the site', one.status === 200 && got.length === 1 && got[0].to === 'RCPT TO:<box@example.com>' && plain(got[0]).startsWith('Zażółć gęślą jaźń.\r\nDruga linia.') && /^Reply-To: <ada@example.org>$/m.test(got[0].raw.replace(/\r/g, '')), one.text);
    check('a puzzle is good for one letter', (await send({ ...p1, text: 'Jeszcze raz to samo' })).status === 403 && got.length === 1);
    const none = await send({ text: 'Bez zadania' }), forged = await send({ puzzle: p1.puzzle.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), answer: 1, text: 'Podrobione zadanie' });
    const p2 = await ready(); let bad = p2.answer + 1; while (Math.clz32(createHash('sha256').update(`${p2.puzzle}:${bad}`).digest().readUInt32BE(0)) >= 8) bad++;
    check('no puzzle, a forged one and a wrong answer are refused', [none, forged, await send({ ...p2, answer: bad, text: 'Zła odpowiedź' })].every((r) => r.status === 403) && got.length === 1);
    const quick = await ready(500);
    check('a letter sent at once is refused, and so is one with an old puzzle', (await send({ ...quick, text: 'Za szybko' })).data.error === 'too_fast' && (await send({ ...(await ready(4 * 60 * 60 * 1000)), text: 'Za stare' })).status === 403);
    const p3 = await ready();
    check('a letter from another site or from no site is refused', (await send({ ...p3, text: 'Obca strona' }, { Origin: 'https://evil.example' })).status === 403 && (await send({ ...p3, text: 'Skrypt' }, {})).status === 403 && (await send({ ...p3, text: 'Obca' }, { Origin: srv.url, 'Sec-Fetch-Site': 'cross-site' })).status === 403);
    const trap = await send({ ...p3, text: 'Kup teraz', site: 'https://spam.example' });
    check('whoever fills in the hidden field hears "fine", and nothing is sent', trap.status === 200 && got.length === 1);
    const odd = []; for (const x of [{ text: '' }, { text: 'abc' }, { text: 'x'.repeat(5001) }, { text: ['a'] }, { text: 'Dobry tekst', reply: 'nie-adres' }, { text: 'Dobry tekst', reply: 'a@b.pl\r\nBcc: c@d.pl' }, { text: 'Dobry tekst', reply: 'a@b.pl, c@d.pl' }, { text: 'http://a.pl '.repeat(6) }]) odd.push((await send({ ...p3, ...x })).status);
    check('empty, too long and odd letters, bad addresses and heaps of links are refused', odd.every((x) => x === 400) && got.length === 1, odd.join());
    const inj = await send({ ...p3, text: 'Subject: x\r\nBcc: kto@example.org\r\n.\r\nRCPT TO:<x@example.org>', page: '/x\r\nBcc: a' });
    check('nothing in a letter becomes a header or a command', inj.status === 200 && got.length === 2 && !/^Bcc:/mi.test(got[1].raw) && got[1].to === 'RCPT TO:<box@example.com>' && !/Reply-To/.test(got[1].raw), inj.text);
    mood = 'refuses'; const p4 = await ready(); const lost = await send({ ...p4, text: 'Serwer poczty nie działa' }); mood = 'ok';
    check('when the mail server refuses, the person is told and may try again', lost.status === 502 && (await send({ ...p4, text: 'Druga próba' })).status === 200 && got.length === 3, lost.text);
    clock += 61 * 60 * 1000; const many = []; for (let i = 0; i < 6; i++) many.push((await send({ ...(await ready()), text: `List numer ${i}` })).status);
    check('five letters an hour from one address, then a break', many.join() === '200,200,200,200,200,429', many.join());
    clock += 61 * 60 * 1000;
    const parallelLetters = [];
    for (let i = 0; i < 6; i++) parallelLetters.push({ ...(await ready()), text: `Parallel sample ${i}` });
    const statuses = await Promise.all(parallelLetters.map(async (body) => (await send(body)).status));
    check('parallel letters count the address limit before sending mail', statuses.filter((s) => s === 200).length === 5 && statuses.filter((s) => s === 429).length === 1, statuses.join());
    check('the puzzle gets harder when many letters come', (await jsonReq(srv.url, '/room/api/letter')).data.bits > 8);
    clock += 4 * 60 * 60 * 1000; srv.tick(); check('used puzzles and counters are forgotten', srv.inspect().spentPuzzles === 0 && srv.inspect().letterCounters === 0);
  } finally { await srv.close(); }
  const off = await start({ port: 0, host: '127.0.0.1', mailbox: null });
  try { check('without a mailbox the form says so', (await jsonReq(off.url, '/room/api/letter')).status === 503 && (await jsonReq(off.url, '/room/api/letter', { method: 'POST', body: { text: 'Halo, halo' } })).status === 503); } finally { await off.close(); smtp.close(); }
}

console.log(`\nTotal: ${passed + failed} checks, ${failed} failed.`);
if (failures.length > 0) {
  for (const f of failures) console.log('  FAIL: ' + f);
  process.exitCode = 1;
}
