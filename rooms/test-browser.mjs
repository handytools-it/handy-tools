// SPDX-License-Identifier: AGPL-3.0-or-later
// Browser tests for Handy Deck online rooms.
// Run: PLAYWRIGHT=/path/to/playwright/project CHROME="/path/to/chrome" node rooms/test-browser.mjs
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });

if (!process.env.PLAYWRIGHT) {
  console.error('Set PLAYWRIGHT to a directory containing package.json with playwright installed.');
  process.exit(1);
}
const require = createRequire(path.join(process.env.PLAYWRIGHT, 'package.json'));
const { chromium } = require('playwright');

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

function attachTrackers(page, allowedOrigin, log) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') log.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    log.pageErrors.push(String(err));
  });
  page.on('request', (req) => {
    const url = req.url();
    if (/^(data|blob|about):/.test(url)) return;
    if (!url.startsWith(allowedOrigin + '/room')) {
      log.outsideRequests.push(url);
    }
  });
}

async function apiJoinAndConnect(baseUrl, roomId, name, password) {
  const body = password ? { name, password } : { name };
  const res = await fetch(`${baseUrl}/room/api/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`join ${name} failed: ${res.status}`);

  const ctrl = new AbortController();
  const streamRes = await fetch(`${baseUrl}/room/api/rooms/${roomId}/stream`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${data.token}`, Accept: 'text/event-stream' },
    signal: ctrl.signal,
  });
  const reader = streamRes.body.getReader();
  await reader.read(); // wait for initial snapshot so server marks person connected
  const drain = (async () => {
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {}
  })();

  return {
    token: data.token,
    personId: data.personId,
    async act(payload) {
      const r = await fetch(`${baseUrl}/room/api/rooms/${roomId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.token}` },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error(`action ${payload.type} for ${name} failed: ${r.status}`);
      return r.json();
    },
    async close() {
      ctrl.abort();
      await drain;
    },
  };
}

async function checkNoSideScroll(page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const bad = [];
    if (document.documentElement.scrollWidth > w) {
      bad.push(`document scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
    }
    for (const el of document.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (el.classList.contains('sr') || el.closest('svg')) continue;
      if (getComputedStyle(el).position === 'fixed') continue;
      if (r.right > w + 1 || r.left < -1) {
        bad.push(`${el.tagName.toLowerCase()}.${el.className} ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
    }
    return bad;
  });
}

async function checkTouchTargets(page) {
  return page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('button, input, textarea, summary')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      let r = el.getBoundingClientRect();
      if (el.type === 'radio' || el.type === 'checkbox') {
        const lab = el.closest('label');
        if (lab) r = lab.getBoundingClientRect();
      }
      if (!r.width || !r.height || el.classList.contains('sr')) continue;
      if (r.width < 43.5 || r.height < 43.5) {
        bad.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || el.id).trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return bad;
  });
}

async function checkTableOverlap(page) {
  return page.evaluate(() => {
    const bad = [];
    const arena = document.querySelector('.arena');
    const center = document.querySelector('.table-center');
    const seats = [...document.querySelectorAll('.seats .seat')];
    if (!arena || !center) return ['missing arena or table-center'];
    const ar = arena.getBoundingClientRect();
    const cr = center.getBoundingClientRect();
    const overlaps = (a, b) => !(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);

    const rects = seats.map((s) => ({
      name: s.querySelector('.seat-name')?.textContent || '?',
      seat: s.getBoundingClientRect(),
      slot: s.querySelector('.slot')?.getBoundingClientRect(),
    }));

    for (let i = 0; i < rects.length; i++) {
      const a = rects[i];
      if (a.seat.left < ar.left - 2 || a.seat.right > ar.right + 2 || a.seat.top < ar.top - 2 || a.seat.bottom > ar.bottom + 2) {
        bad.push(`${a.name} out of arena`);
      }
      if (overlaps(a.seat, cr)) {
        bad.push(`${a.name} overlaps table-center`);
      }
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j];
        if (overlaps(a.seat, b.seat)) {
          bad.push(`${a.name} overlaps ${b.name}`);
        }
      }
    }
    return bad;
  });
}

const srv = await start({
  port: 0,
  host: '127.0.0.1',
  limits: {
    wrongPasswordDelayMs: 20,
    wrongPasswordMaxDelayMs: 50,
    maxCreatesPerIpPerHour: 30,
    maxJoinsPerIpPerHour: 120,
  },
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  headless: true,
  args: ['--no-first-run', '--disable-background-networking'],
});

const log = { consoleErrors: [], pageErrors: [], outsideRequests: [] };
const apiClients = [];

try {
  section('Start screen, empty room, 5-person table at 1280x800, phone 360 px, reveal, menu');

  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', colorScheme: 'light' });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US', colorScheme: 'light' });
  const ctxC = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'en-US', colorScheme: 'light', hasTouch: true, isMobile: true });

  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const pageC = await ctxC.newPage();

  attachTrackers(pageA, srv.url, log);
  attachTrackers(pageB, srv.url, log);
  attachTrackers(pageC, srv.url, log);

  // Start screen
  await pageA.goto(`${srv.url}/room/`);
  await pageA.waitForSelector('#create-name');
  const startChecks = await pageA.evaluate(() => ({
    title: document.title,
    h1: document.querySelector('header h1')?.textContent?.trim(),
    hasTitleInput: Boolean(document.querySelector('#create-title')),
    notice: document.querySelector('.notice')?.textContent || '',
  }));
  check('page title and header are just Handy Deck and no title field on start screen', startChecks.title === 'Handy Deck' && startChecks.h1 === 'Handy Deck' && !startChecks.hasTitleInput, JSON.stringify(startChecks));
  check('start screen has one-sentence privacy notice', startChecks.notice.includes('12 hours') && startChecks.notice.includes('names and cards'));
  await pageA.screenshot({ path: path.join(SHOTS, 'room-start.png'), fullPage: true });

  // Ada creates a password-protected room
  await pageA.fill('#create-name', 'Ada');
  await pageA.fill('#create-pass', 'correct-pass');
  await pageA.click('#btn-create');
  await pageA.waitForSelector('.arena');

  const roomUrl = pageA.url();
  const roomId = roomUrl.split('#')[1];
  check('room created with id in URL fragment', roomUrl.startsWith(`${srv.url}/room/#`) && roomId.length >= 12, roomUrl);
  check('empty room shows Send the link or give the code with copy button', (await pageA.locator('.table-center').innerText()).includes('Send the link or give the code') && await pageA.locator('#copy-link-center').isVisible());
  check('host settings section starts closed', await pageA.locator('#btn-settings').isVisible() && (await pageA.locator('#btn-settings').getAttribute('aria-expanded')) === 'false' && await pageA.locator('#settings-panel').isHidden());

  // Bob (desktop) and Clara (phone 360 px) open the link and join
  await pageB.goto(roomUrl);
  await pageC.goto(roomUrl);
  await pageB.waitForSelector('#join-pass');
  await pageC.waitForSelector('#join-pass');

  await pageB.fill('#join-name', 'Bob');
  await pageB.fill('#join-pass', 'correct-pass');
  await pageB.click('#btn-join');
  await pageB.waitForSelector('.arena');

  await pageC.fill('#join-name', 'Clara');
  await pageC.fill('#join-pass', 'correct-pass');
  await pageC.click('#btn-join');
  await pageC.waitForSelector('.arena');

  // Dan and Eva join via API + SSE so the table has 5 connected people
  const dan = await apiJoinAndConnect(srv.url, roomId, 'Dan', 'correct-pass');
  const eva = await apiJoinAndConnect(srv.url, roomId, 'Eva', 'correct-pass');
  apiClients.push(dan, eva);

  await pageA.waitForFunction(() => document.querySelector('.room-count')?.textContent === '5 people');
  await pageB.waitForFunction(() => document.querySelector('.room-count')?.textContent === '5 people');
  await pageC.waitForFunction(() => document.querySelector('.room-count')?.textContent === '5 people');
  check('all windows show 5 people', true);
  check('non-hosts do not see Room settings or Reveal button', await pageB.locator('#btn-settings').isHidden() && await pageB.locator('#btn-reveal').isHidden() && await pageC.locator('#btn-settings').isHidden());

  // 3 of 5 choose cards
  await pageA.click('.hand-grid .pc[data-card="5"]');
  await pageB.click('.hand-grid .pc[data-card="13"]');
  await pageC.click('.hand-grid .pc[data-card="3"]');

  await pageA.waitForFunction(() => document.querySelector('.center-status')?.textContent === '3 of 5 have chosen');
  check('middle shows 3 of 5 have chosen and host has Reveal button', (await pageA.locator('.center-status').innerText()) === '3 of 5 have chosen' && (await pageA.locator('#btn-reveal').innerText()) === 'Reveal');
  check('your chosen card stays marked in the hand', (await pageA.locator('.hand-grid .pc[data-card="5"]').getAttribute('aria-pressed')) === 'true');

  const tableTextBeforeB = await pageB.locator('.seats').innerText();
  check('before reveal, table cards do not show other people values', !tableTextBeforeB.includes('5') && !tableTextBeforeB.includes('3') && await pageB.locator('.slot.down').count() === 3 && await pageB.locator('.slot.empty').count() === 2);

  // Verify 5-person table layout at 1280x800
  const tableGeoVoting = await pageA.evaluate(() => {
    const arena = document.querySelector('.arena');
    const top = document.querySelector('.table-top');
    const seat0 = document.querySelector('.seats .seat-0');
    const hand = document.querySelector('.hand-box');
    const cards = [...document.querySelectorAll('.hand-grid .pc')];
    const ar = arena.getBoundingClientRect();
    const s0 = seat0.getBoundingClientRect();
    const hr = hand.getBoundingClientRect();
    const rowTops = cards.map((c) => Math.round(c.getBoundingClientRect().top));
    const singleRow = Math.max(...rowTops) - Math.min(...rowTops) <= 6;
    const seat0Name = seat0.querySelector('.seat-name')?.textContent;
    const seat0CenterX = s0.left + s0.width / 2;
    const arenaCenterX = ar.left + ar.width / 2;
    return {
      isOval: arena.classList.contains('is-oval') && getComputedStyle(top).display !== 'none',
      youBottomCenter: seat0Name === 'Ada' && Math.abs(seat0CenterX - arenaCenterX) <= 4 && (s0.top + s0.height / 2) > (ar.top + ar.height / 2),
      handVisibleNoScroll: hr.top >= 0 && hr.bottom <= window.innerHeight,
      handBottom: Math.round(hr.bottom),
      viewportHeight: window.innerHeight,
      singleRow,
    };
  });
  const overlapVoting = await checkTableOverlap(pageA);
  const desktopScrollVoting = await checkNoSideScroll(pageA);
  const desktopTargetsVoting = await checkTouchTargets(pageA);
  check('5-person table at 1280x800: oval visible, you at bottom centre, no overlaps', tableGeoVoting.isOval && tableGeoVoting.youBottomCenter && overlapVoting.length === 0, JSON.stringify({ tableGeoVoting, overlapVoting }));
  check('5-person table at 1280x800: one-row hand visible without scrolling', tableGeoVoting.singleRow && tableGeoVoting.handVisibleNoScroll && desktopScrollVoting.length === 0 && desktopTargetsVoting.length === 0, JSON.stringify({ tableGeoVoting, desktopScrollVoting, desktopTargetsVoting }));

  await pageA.screenshot({ path: path.join(SHOTS, 'room-table-voting.png'), fullPage: true });

  // Phone 360 px voting check + screenshot
  const phoneLayoutVoting = await pageC.evaluate(() => {
    const top = document.querySelector('.table-top');
    const center = document.querySelector('.table-center').getBoundingClientRect();
    const seats = document.querySelector('.seats').getBoundingClientRect();
    const handCards = [...document.querySelectorAll('.hand-grid .pc')].map((c) => Math.round(c.getBoundingClientRect().top));
    const threeCols = handCards.length >= 4
      && Math.abs(handCards[0] - handCards[1]) <= 6
      && Math.abs(handCards[0] - handCards[2]) <= 6
      && handCards[3] > handCards[0] + 40;
    return {
      ovalHidden: getComputedStyle(top).display === 'none',
      centerAboveGrid: center.bottom <= seats.top + 2,
      threeCols,
    };
  });
  const phoneScrollVoting = await checkNoSideScroll(pageC);
  const phoneTargetsVoting = await checkTouchTargets(pageC);
  check('phone 360 px voting: grid with middle above, 3-col hand, no sideways scroll, targets >= 44 px', phoneLayoutVoting.ovalHidden && phoneLayoutVoting.centerAboveGrid && phoneLayoutVoting.threeCols && phoneScrollVoting.length === 0 && phoneTargetsVoting.length === 0, JSON.stringify({ phoneLayoutVoting, phoneScrollVoting, phoneTargetsVoting }));
  await pageC.screenshot({ path: path.join(SHOTS, 'room-phone-voting.png'), fullPage: true });

  // Dan and Eva vote, then Ada reveals
  await dan.act({ type: 'vote', card: '5' });
  await eva.act({ type: 'vote', card: '8' });
  await pageA.waitForFunction(() => document.querySelector('.center-status')?.textContent === '5 of 5 have chosen');

  const handTop = await pageA.evaluate(() => Math.round(document.querySelector('.hand-box').getBoundingClientRect().top));
  const tableWas = await pageA.evaluate(() => { const t = document.querySelector('.table-top').getBoundingClientRect(); return Math.round(t.width) + 'x' + Math.round(t.height); });
  await pageA.click('#btn-reveal');
  await pageA.waitForSelector('.fly', { state: 'attached' });
  const flew = await pageA.locator('.fly').count(), sameSpot = await pageA.evaluate(() => Math.round(document.querySelector('.hand-box').getBoundingClientRect().top));
  await pageA.waitForTimeout(600); await pageA.screenshot({ path: path.join(SHOTS, 'room-table-turning.png') });
  await pageA.waitForSelector('.seats .slot.up');
  await pageB.waitForSelector('.slot.up');
  await pageC.waitForSelector('.slot.up');
  for (const x of [pageA, pageB, pageC]) await x.waitForFunction(() => !document.querySelector('.fly'));
  const tableNow = await pageA.evaluate(() => { const t = document.querySelector('.table-top').getBoundingClientRect(), n = document.querySelector('#btn-next').getBoundingClientRect(); return { same: Math.round(t.width) + 'x' + Math.round(t.height), below: n.top >= t.bottom, inside: [...document.querySelectorAll('.pack')].every((p) => { const r = p.getBoundingClientRect(); return r.top > t.top && r.bottom < t.bottom && r.left > t.left && r.right < t.right; }) }; });
  check('the cards turn over at the seats and gather in stacks on the same table, the button is below it, the page does not jump', flew === 5 && tableNow.same === tableWas && tableNow.below && tableNow.inside && sameSpot === handTop && await pageA.evaluate(() => Math.round(document.querySelector('.hand-box').getBoundingClientRect().top)) === handTop, JSON.stringify({ flew, sameSpot, handTop, tableWas, tableNow }));

  const revealChecks = await pageA.evaluate(() => {
    const digits = [...document.querySelectorAll('.slot.up .big-val')];
    const minFont = Math.min(...digits.map((d) => parseFloat(getComputedStyle(d).fontSize)));
    const minHeight = Math.min(...digits.map((d) => d.getBoundingClientRect().height));
    const lowMark = document.querySelector('.slot.up.is-low .slot-mark')?.textContent;
    const highMark = document.querySelector('.slot.up.is-high .slot-mark')?.textContent;
    const median = /[Mm]edian/.test(document.querySelector('.arena').innerText);
    const centerText = document.querySelector('.table-center')?.innerText || '';
    const handHidden = [...document.querySelectorAll('.hand-box.rest .pc')].every((x) => x.disabled) && !!document.querySelector('.hand-box.rest');
    return { minFont, minHeight, lowMark, highMark, median, centerText, handHidden };
  });
  const overlapRevealed = await checkTableOverlap(pageA);
  check('revealed cards have digits >= 40 px, Lowest/Highest words, no median and no advice on how to talk, no overlaps', revealChecks.minFont >= 40 && revealChecks.minHeight >= 40 && revealChecks.lowMark === 'Lowest' && revealChecks.highMark === 'Highest' && !revealChecks.median && !/explain/.test(revealChecks.centerText) && overlapRevealed.length === 0, JSON.stringify({ revealChecks, overlapRevealed }));
  const piles = await pageB.locator('.pack').evaluateAll((l) => l.map((x) => x.dataset.card + ':' + [...x.querySelectorAll('li')].map((n) => n.textContent).sort().join('+')));
  const counts = await pageB.locator('.pack').evaluateAll((l) => l.map((x) => x.querySelector('.pile-n')?.textContent ?? '').join('|'));
  check('equal cards become one card with their number in the corner and the names below, lowest first', counts === '|2||' && JSON.stringify(piles) === JSON.stringify(['3:Clara', '5:Ada+Dan', '8:Eva', '13:Bob']), piles.join(' '));
  check('the own cards rest after the reveal, and a phone hides them', revealChecks.handHidden && await pageB.locator('.hand-box').isVisible() && await pageC.locator('.hand-box').isHidden());

  await pageA.waitForTimeout(400); await pageA.screenshot({ path: path.join(SHOTS, 'room-table-revealed.png'), fullPage: true });

  // Phone 360 px revealed check + screenshot
  const phoneScrollRevealed = await checkNoSideScroll(pageC);
  const phoneTargetsRevealed = await checkTouchTargets(pageC);
  check('phone 360 px revealed: no sideways scroll and touch targets >= 44 px', phoneScrollRevealed.length === 0 && phoneTargetsRevealed.length === 0, [...phoneScrollRevealed, ...phoneTargetsRevealed].join(' | '));
  await pageC.waitForTimeout(400);
  const widths = await pageC.locator('.seats .slot').evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().width)));
  check('phone: all cards on the list are equally wide', new Set(widths).size === 1 && widths[0] >= 60, widths.join(','));
  await pageC.screenshot({ path: path.join(SHOTS, 'room-phone-revealed.png'), fullPage: true });

  // Next round restores hand and clears revealed cards
  // The meaning of the cards is at hand, on a phone too, and survives a new state of the room
  await pageC.click('#btn-means');
  const meansText = await pageC.locator('dialog.means').innerText();
  check('meaning of every card can be read in the room', (await pageC.locator('.means-list li').count()) === 9 && /Deep water/.test(meansText) && /tests may surprise us/.test(meansText) && /9000\+/.test(meansText) && /Over 9000!/.test(meansText));
  check('phone: the meanings fit without sideways scrolling', await pageC.evaluate(() => { const b = document.querySelector('dialog.means .body'); return b.scrollWidth <= b.clientWidth + 1; }));
  await pageC.screenshot({ path: path.join(SHOTS, 'room-means.png') });
  await pageA.click('#btn-next');
  await pageC.waitForSelector('.hand-box', { state: 'visible' });
  const looks = await pageC.locator('.hand-box .pc').evaluateAll((l) => new Set(l.map((x) => getComputedStyle(x).backgroundColor)).size);
  check('phone: in a new round no card looks chosen', looks === 1, String(looks));
  check('a new round does not close the meanings', await pageC.locator('dialog.means').isVisible());
  await pageC.keyboard.press('Escape');
  await pageC.waitForSelector('dialog.means', { state: 'detached' });

  // Joining with the code and with the QR Code
  await pageA.click('#btn-qr');
  await pageA.waitForSelector('dialog.code canvas');
  const shown = (await pageA.locator('dialog.code .big-code').innerText()).replace(/\D/g, '');
  const read = await pageA.evaluate(async () => { if (!('BarcodeDetector' in window)) return null; const d = new BarcodeDetector({ formats: ['qr_code'] }); return (await d.detect(document.querySelector('dialog.code canvas')))[0]?.rawValue || ''; });
  check('QR Code in the room leads to the link of the room', read === null ? /^\d{6}$/.test(shown) : read === pageA.url(), read === null ? 'no reader in this browser, only the code was checked' : read);
  await pageA.waitForTimeout(200); await pageA.screenshot({ path: path.join(SHOTS, 'room-code.png') });
  await pageA.keyboard.press('Escape');
  const ctxE = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'pl-PL', hasTouch: true, isMobile: true });
  const pageE = await ctxE.newPage(); await pageE.goto(new URL('/room/', pageA.url()).href);
  const wide = await pageE.locator('main form').evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().width)));
  check('phone: the forms of the start page fill the page', wide.length === 2 && wide.every((w) => w >= 320) && (await checkNoSideScroll(pageE)).length === 0, wide.join());
  await pageE.fill('#code', shown === '000000' ? '000001' : '000000'); await pageE.click('#btn-code');
  await pageE.waitForFunction(() => /Nie ma pokoju/.test(document.body.innerText));
  await pageE.fill('#code', shown.slice(0, 3) + ' ' + shown.slice(3)); await pageE.screenshot({ path: path.join(SHOTS, 'start-phone.png') }); await pageE.click('#btn-code');
  await pageE.waitForSelector('#join-name');
  check('six digits typed on a phone lead to the room', pageE.url() === pageA.url());
  await ctxE.close();
  await pageA.waitForSelector('.hand-box:not(.rest)');
  await pageB.waitForSelector('.hand-box:not(.rest)');
  check('next round hides revealed faces and brings back the hand', await pageA.locator('.slot.up').count() === 0 && await pageA.locator('.hand-box').isVisible() && await pageB.locator('.hand-box').isVisible());

  // Watcher moves off the table to the one-line watchers bar below
  await pageB.click('#watch-toggle');
  await pageA.waitForFunction(() => document.querySelectorAll('.seats .seat').length === 4);
  await pageB.waitForSelector('.hand-box', { state: 'hidden' });
  check('watcher leaves the table and appears in watchers line below', (await pageA.locator('.watchers').innerText()).includes('Bob') && await pageB.locator('.hand-box').isHidden());
  await pageB.click('#watch-toggle');
  await pageA.waitForFunction(() => document.querySelectorAll('.seats .seat').length === 5);

  // Host presses a person at the table -> small menu "Make host" / "Remove"
  const claraBtn = pageA.locator('.seats .seat', { hasText: 'Clara' }).locator('button.seat-btn');
  const claraBox = await claraBtn.boundingBox();
  check('person at table is a real button >= 44 px for host', Boolean(claraBox) && claraBox.width >= 44 && claraBox.height >= 44, JSON.stringify(claraBox));
  await claraBtn.click();
  await pageA.waitForSelector('.person-menu');
  const menuText = await pageA.locator('.person-menu').innerText();
  const menuScroll = await checkNoSideScroll(pageA);
  check('person menu shows Make host and Remove without sideways scroll', menuText.includes('Make host') && menuText.includes('Remove') && menuScroll.length === 0, JSON.stringify({ menuText, menuScroll }));

  // Remove Clara via the person menu
  await pageA.locator('.person-menu button[data-menu-action="kick"]').click();
  await pageC.waitForFunction(() => document.querySelector('main')?.textContent?.includes('removed'));
  await pageA.waitForFunction(() => document.querySelector('.room-count')?.textContent === '4 people');
  check('removing Clara via person menu ends her seat and drops count to 4', (await pageC.locator('main h2').innerText()).includes('You were removed from the room'));

  // Transfer host to Bob via person menu
  await pageA.locator('.seats .seat', { hasText: 'Bob' }).locator('button.seat-btn').click();
  await pageA.locator('.person-menu button[data-menu-action="transfer_host"]').click();
  await pageB.waitForSelector('#btn-settings:not([hidden])');
  await pageA.waitForSelector('#btn-settings', { state: 'hidden' });
  check('Make host via person menu hands host role to Bob', await pageB.locator('#btn-settings').isVisible() && await pageA.locator('#btn-settings').isHidden());

  // Reload keeps Bob's seat (sessionStorage)
  await pageB.reload();
  await pageB.waitForSelector('.arena');
  await pageB.waitForFunction(() => document.querySelector('.room-count')?.textContent === '4 people');
  check('reloading page keeps Bob seat and host role', await pageB.locator('#btn-settings').isVisible() && (await pageB.locator('.room-count').innerText()) === '4 people');

  // Language switch EN -> PL -> EN
  await pageB.click('#lang');
  check('switching to Polish updates UI texts and keeps header Handy Deck', (await pageB.evaluate(() => document.documentElement.lang)) === 'pl' && (await pageB.locator('header h1').innerText()).trim() === 'Handy Deck' && (await pageB.locator('.room-count').innerText()) === '4 osoby' && (await pageB.locator('#btn-reveal').innerText()) === 'Odkryj');
  await pageB.click('#lang');
  check('switching back to English works', (await pageB.evaluate(() => document.documentElement.lang)) === 'en' && (await pageB.locator('#btn-reveal').innerText()) === 'Reveal');

  // ---- 13 people -> grid layout at 1280x800 ----
  section('13 people -> grid layout at 1280x800');
  for (let i = 1; i <= 9; i++) {
    const p = await apiJoinAndConnect(srv.url, roomId, `P${i}`, 'correct-pass');
    apiClients.push(p);
  }
  await pageB.waitForFunction(() => document.querySelector('.room-count')?.textContent === '13 people');
  const grid13 = await pageB.evaluate(() => {
    const arena = document.querySelector('.arena');
    const top = document.querySelector('.table-top');
    const center = document.querySelector('.table-center').getBoundingClientRect();
    const seats = document.querySelector('.seats').getBoundingClientRect();
    return {
      isGrid: arena.classList.contains('is-grid') && !arena.classList.contains('is-oval'),
      ovalHidden: getComputedStyle(top).display === 'none',
      centerAboveGrid: center.bottom <= seats.top + 2,
      seatCount: document.querySelectorAll('.seats .seat').length,
    };
  });
  const scroll13 = await checkNoSideScroll(pageB);
  check('13 people at 1280x800 switches to grid with middle above and no sideways scroll', grid13.isGrid && grid13.ovalHidden && grid13.centerAboveGrid && grid13.seatCount === 13 && scroll13.length === 0, JSON.stringify({ grid13, scroll13 }));

  await Promise.all([ctxA.close(), ctxB.close(), ctxC.close()]);

  // ---- Dark mode + Polish + Desktop 1280x800 ----
  section('Dark mode, Polish, 1280x800 table and disabled scale button contrast');
  const ctxDark = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pl-PL', colorScheme: 'dark' });
  const pageDark = await ctxDark.newPage();
  attachTrackers(pageDark, srv.url, log);

  await pageDark.goto(`${srv.url}/room/`);
  await pageDark.waitForSelector('#create-name');
  check('Polish browser starts in Polish', (await pageDark.evaluate(() => document.documentElement.lang)) === 'pl');

  await pageDark.fill('#create-name', 'Kasia');
  await pageDark.click('#btn-create');
  await pageDark.waitForSelector('.arena');
  const darkRoomId = pageDark.url().split('#')[1];

  const plPeople = [];
  for (const [name, card] of [['Marek', '3'], ['Ola', '5'], ['Tomek', '8'], ['Zosia', '13']]) {
    const cli = await apiJoinAndConnect(srv.url, darkRoomId, name);
    apiClients.push(cli);
    plPeople.push({ cli, card });
  }
  await pageDark.waitForFunction(() => document.querySelector('.room-count')?.textContent === '5 osób');

  // Hold the request before it reaches the server, across a change of round.
  let releaseVote, voteSent;
  const heldVote = new Promise((ok) => { voteSent = ok; });
  const voteGate = new Promise((ok) => { releaseVote = ok; });
  await pageDark.route('**/action', async (route) => {
    const body = route.request().postDataJSON();
    if (body.type === 'vote') { voteSent(body); await voteGate; }
    await route.continue();
  });
  await pageDark.click('.hand-grid .pc[data-card="5"]');
  const payload = await heldVote;
  await pageDark.click('#btn-reveal'); await pageDark.waitForSelector('#btn-next');
  await pageDark.click('#btn-next'); await pageDark.waitForSelector('#btn-reveal');
  const staleResponse = pageDark.waitForResponse((res) => res.url().endsWith('/action') && res.request().postDataJSON().type === 'vote');
  const refreshed = pageDark.waitForResponse((res) => res.url().endsWith('/state'));
  releaseVote();
  const stale = await staleResponse; await refreshed;
  check('vote carries round number and late request is rejected silently', Number.isInteger(payload.roundNo) && stale.status() === 409 && (await stale.json()).error === 'stale_round' && await pageDark.locator('.hand-grid .pc[aria-pressed="true"]').count() === 0 && (await pageDark.locator('.toast').innerText()).trim() === '');
  await pageDark.unroute('**/action');

  // The answer to the own vote comes late, after newer states: it must not bring the old state back
  await pageDark.route('**/action', async (r) => { const answer = await r.fetch(); await new Promise((f) => setTimeout(f, 900)); await r.fulfill({ response: answer }); });
  const lateAnswer = pageDark.waitForResponse('**/action');
  await pageDark.click('.hand-grid .pc[data-card="5"]');
  for (const { cli, card } of plPeople) {
    await cli.act({ type: 'vote', card });
  }
  await pageDark.waitForFunction(() => document.querySelector('.center-status')?.textContent === 'Wybrano: 5 z 5');
  await lateAnswer; await pageDark.waitForTimeout(200);
  check('a late answer does not overwrite a newer state', (await pageDark.locator('.center-status').innerText()) === 'Wybrano: 5 z 5');
  await pageDark.unroute('**/action');

  // Verify caption "Prowadzi · Ty" is single small text, not stacked boxes
  const captionCheck = await pageDark.evaluate(() => {
    const meta = document.querySelector('.seats .seat-0 .seat-meta');
    if (!meta) return { ok: false };
    const cs = getComputedStyle(meta);
    return {
      text: meta.textContent,
      noBox: cs.borderTopStyle === 'none' && cs.backgroundColor === 'rgba(0, 0, 0, 0)',
      fontSize: parseFloat(cs.fontSize),
    };
  });
  check('Polish caption Prowadzi · Ty is plain small text without boxes', captionCheck.text === 'Prowadzi · Ty' && captionCheck.noBox && captionCheck.fontSize <= 13, JSON.stringify(captionCheck));
  await pageDark.click('#btn-reveal');
  await pageDark.waitForSelector('.slot.up'); await pageDark.waitForFunction(() => !document.querySelector('.fly'));

  // Verify dark-mode disabled selected scale button has readable contrast >= 4.5
  await pageDark.click('#btn-settings');
  await pageDark.waitForSelector('#settings-panel:not([hidden])');
  const scaleContrast = await pageDark.evaluate(() => {
    const span = document.querySelector('#settings-panel .seg input:checked:disabled + span');
    if (!span) return { ratio: 0 };
    const cs = getComputedStyle(span);
    const parseRgb = (s) => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => {
      const f = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const l1 = lum(parseRgb(cs.color));
    const l2 = lum(parseRgb(cs.backgroundColor));
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return { color: cs.color, bg: cs.backgroundColor, ratio: Number(ratio.toFixed(2)) };
  });
  check('dark mode disabled selected scale button has readable contrast (>= 4.5)', scaleContrast.ratio >= 4.5, JSON.stringify(scaleContrast));
  await pageDark.click('#btn-settings');

  const darkOverlap = await checkTableOverlap(pageDark);
  const darkScroll = await checkNoSideScroll(pageDark);
  check('dark Polish 1280x800 table revealed: no overlaps, no sideways scroll', darkOverlap.length === 0 && darkScroll.length === 0, JSON.stringify({ darkOverlap, darkScroll }));
  await pageDark.screenshot({ path: path.join(SHOTS, 'room-table-dark-pl.png'), fullPage: true });

  // The host is gone: after a moment somebody present may take the lead
  {
    const lead = await (await fetch(`${srv.url}/room/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Hanna', scale: 'fib' }) })).json();
    const seat = (d) => fetch(`${srv.url}/room/api/rooms/${lead.roomId}/stream`, { headers: { authorization: 'Bearer ' + d.token }, signal: d.stop.signal });
    lead.stop = new AbortController(); const open = await seat(lead);
    await pageDark.goto(`${srv.url}/room/#${lead.roomId}`); await pageDark.reload();
    await pageDark.waitForSelector('main input[type="text"]'); await pageDark.fill('main input[type="text"]', 'Ola'); await pageDark.keyboard.press('Enter');
    await pageDark.waitForSelector('.arena');
    check('nobody is offered the lead while the host is here', open.status === 200 && await pageDark.locator('#btn-take-host').count() === 0);
    lead.stop.abort();
    await pageDark.waitForSelector('#btn-take-host', { timeout: 20000 });
    await pageDark.screenshot({ path: path.join(SHOTS, 'room-host-away-pl.png') });
    await pageDark.click('#btn-take-host'); await pageDark.waitForSelector('#btn-reveal');
    check('somebody present takes the lead and gets its buttons', await pageDark.locator('#btn-settings').isVisible() && await pageDark.locator('#btn-take-host').count() === 0);
  }

  await ctxDark.close();

  section('Console errors and network isolation');
  // the browser itself writes down the one late vote that was refused on purpose above
  const late = log.consoleErrors.findIndex((e) => /status of 409/.test(e)); if (late >= 0) log.consoleErrors.splice(late, 1);
  check('zero console errors and zero page errors', log.consoleErrors.length === 0 && log.pageErrors.length === 0, [...log.consoleErrors, ...log.pageErrors].join(' | '));
  check('zero requests outside the server', log.outsideRequests.length === 0, log.outsideRequests.join(' | '));
} finally {
  await Promise.all(apiClients.map((c) => c.close()));
  await browser.close();
  await srv.close();
}

console.log(`\nTotal: ${passed + failed} checks, ${failed} failed.`);
if (failures.length > 0) {
  for (const f of failures) console.log('  FAIL: ' + f);
  process.exitCode = 1;
}
