# Handy Deck (online rooms)

Hosted online rooms for Handy Deck. One person creates a room (with an optional password) and shares the link. Everyone sits around a table on their own device and picks a card while values stay hidden on the server. When the host reveals, all cards turn over at the seats and gather on the table: the same cards lie in one stack, with the names below.

Zero npm dependencies. Runs on Node 22 or newer using only built-in modules.

## How to run

Build the browser bundle from `rooms/src`, `tools/kit`, and `tools/deck`, then start the server:

```sh
node rooms/build.mjs
node rooms/server.mjs
```

Environment variables:

- `PORT`: listen port, default `3040`.
- `HOST`: bind address, default `0.0.0.0`.
- `TRUST_PROXY`: set to `1` behind Caddy or another reverse proxy so rate limits read the last entry of `X-Forwarded-For`.

Open `http://127.0.0.1:3040/room/`.

With Docker Compose (attaches to external network `web`, no published ports):

```sh
docker compose -f rooms/compose.yml up -d --build
```

Add the snippet in `rooms/caddy.txt` to the block of your site in the Caddyfile.

## Contact form

The same server takes letters from the contact form of the site (`/room/api/letter`, code in `rooms/letter.mjs`) and passes them to the site's own mailbox. Settings: `SMTP_HOST`, `SMTP_PORT` (465), `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` and, if letters should go elsewhere, `CONTACT_TO`. With Docker Compose put them in `rooms/.env`. Without them the form tells people to write an e-mail.

Robots are kept away without any outside service: a signed puzzle for the browser that works once and for a short time, a hidden field, a check that the letter comes from this very site, at least three seconds between opening and sending, five letters an hour from one network and a hundred a day from everybody. Nothing is stored, and nothing is ever sent to the address a visitor typed.

## Tests

Server tests (no browser):

```sh
node rooms/build.mjs
node rooms/test.mjs
```

Browser tests (separate contexts for each person, screenshots written to `rooms/shots/`):

```sh
PLAYWRIGHT=/path/to/project/with/playwright CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node rooms/test-browser.mjs
```

## Limits

All limits live in `DEFAULT_LIMITS` inside `rooms/server.mjs`:

- 300 active rooms at once
- 40 people per room
- 20 new rooms per IP per hour
- 400 joins per IP per hour
- 60 actions per 10 seconds per member token
- 4 kB maximum JSON request body
- 4 open live streams per member token
- 256 kB stream buffer cap (slow readers are closed)
- 10 wrong password tries per IP and room trigger a temporary block (with growing delay)
- When the host has left, anybody present can take the lead at once (`take_host`); the page offers it after ten seconds
- Host takeover after 5 minutes disconnected (longest-present connected member takes over); whoever was the host leads again when they are back, unless the role was handed on by hand
- Nobody waits for the card of a person who is away. In a full room the seat of somebody away for over 5 minutes goes to whoever comes next
- Limits count one IPv6 network (/64) as one address
- A room nobody ever came into is removed after 10 minutes
- Room removed 2 hours after the last connected person leaves, and at most 12 hours after creation

## What is kept

- Everything lives only in server RAM. A restart ends all rooms.
- Room passwords are kept only as salted async scrypt hashes and verified with `timingSafeEqual`.
- Client IPs are kept only in RAM as HMAC-SHA256 digests with a random per-process key for rate limiting.
- The server writes no request logs, names, or card values.
- Room IDs live in the URL fragment (`#id`) and never reach HTTP request logs.
- The browser stores only the member seat token in `sessionStorage` so a page reload keeps the seat. No cookies and no `localStorage`.
