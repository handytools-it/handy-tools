// SPDX-License-Identifier: AGPL-3.0-or-later
// The contact form of the site: one plain letter to the site's own mailbox. Nothing is stored here, and nothing is ever sent to the address a visitor typed.
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

const ADDRESS_RE = /^[^\s<>"(),:;@\\\x00-\x1f\x7f-\uffff]{1,64}@(?=.{4,190}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
export const isAddress = (s) => typeof s === 'string' && ADDRESS_RE.test(s);

/** The mailbox from the environment, or null: then the page says to write an e-mail instead. */
export function mailbox(env = process.env) {
  const { SMTP_HOST: host, SMTP_USER: user = '', SMTP_PASS: pass = '', MAIL_FROM: from } = env;
  if (!host || !isAddress(from)) return null;
  const to = env.CONTACT_TO || from;
  return isAddress(to) ? { host, port: Number(env.SMTP_PORT) || 465, user, pass, from, to } : null;
}

/** Words outside plain English letters have to be wrapped, in pieces no longer than 75 characters. */
function word(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out = [];
  let part = '';
  for (const ch of s) {
    if (Buffer.byteLength(part + ch) > 42) { out.push(part); part = ''; }
    part += ch;
  }
  return [...out, part].map((x) => `=?UTF-8?B?${Buffer.from(x).toString('base64')}?=`).join('\r\n ');
}

export function raw(box, { text, reply, page }) {
  const first = text.replace(/\s+/g, ' ').trim();
  const subject = `[handytools.it] ${[...first].slice(0, 60).join('')}${[...first].length > 60 ? '…' : ''}`;
  const body = `${text}\n\n-- \nFrom the contact form${page ? ` (${page})` : ''}. ${reply ? `Reply to: ${reply}` : 'No address was given, so there is nobody to reply to.'}\n`;
  return [
    `From: "handytools.it" <${box.from}>`,
    `To: <${box.to}>`,
    ...(reply ? [`Reply-To: <${reply}>`] : []),
    `Subject: ${word(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomBytes(16).toString('hex')}@${box.from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body.replace(/\r\n?|\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
}

/** A small SMTP client on purpose: one letter, one server. The connection is always encrypted, except to this very computer (tests). */
export async function post(box, letter, waitMs = 20000) {
  const here = /^(localhost|127\.0\.0\.1)$/.test(box.host);
  let socket = box.port === 465 ? tls.connect({ host: box.host, port: box.port, servername: box.host }) : net.connect(box.port, box.host);
  let buf = '';
  let dead = null;
  let wake = null;
  const fail = (e) => { dead ??= e; wake?.(); };
  const hear = (s) => {
    s.setTimeout(waitMs, () => { fail(new Error('timeout')); s.destroy(); });
    s.on('error', fail);
    s.on('close', () => fail(new Error('closed')));
    s.on('data', (d) => { buf += d; if (buf.length > 65536) { fail(new Error('too long')); s.destroy(); } wake?.(); });
  };
  const answer = async (want) => {
    for (;;) {
      const m = /^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\n/.exec(buf);
      if (m) {
        buf = buf.slice(m[0].length);
        if (Math.floor(Number(m[1]) / 100) !== want) throw new Error(`refused ${m[1]}`);
        return m[0];
      }
      if (dead) throw dead;
      await new Promise((r) => { wake = r; });
      wake = null;
    }
  };
  const say = (line, want = 2) => { socket.write(line + '\r\n'); return answer(want); };
  hear(socket);
  try {
    await answer(2);
    const can = await say('EHLO handytools.it');
    if (box.port !== 465 && !here) {
      if (!/STARTTLS/i.test(can)) throw new Error('no encryption');
      await say('STARTTLS');
      const old = socket;
      old.removeAllListeners();
      buf = '';
      socket = await new Promise((yes, no) => {
        const t = tls.connect({ socket: old, servername: box.host }, () => { t.off('error', no); yes(t); });
        t.once('error', no);
        t.setTimeout(waitMs, () => { t.destroy(); no(new Error('timeout')); });
      });
      hear(socket);
      await say('EHLO handytools.it');
    }
    if (box.user) await say('AUTH PLAIN ' + Buffer.from(`\0${box.user}\0${box.pass}`).toString('base64'));
    await say(`MAIL FROM:<${box.from}>`);
    await say(`RCPT TO:<${box.to}>`);
    await say('DATA', 3);
    await say(raw(box, letter) + '\r\n.');
    socket.write('QUIT\r\n');
  } finally {
    dead ??= new Error('done');
    socket.end();
    setTimeout(() => socket.destroy(), 1000).unref();
  }
}
