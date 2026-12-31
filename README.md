# Handy tools

Small, free tools that work in your browser. Each one is a single HTML file: no installation, no account, and your files stay on your device. Use them at [handytools.it](https://handytools.it), or build them here and open the file from your disk.

![Three tools laid out like cards: a wheel with a list of people, a QR code and a set of PDF pages](docs/tools.webp)

| Tool | What it does | Code |
|---|---|---|
| [Handy Wheel](https://handytools.it/wheel/) | draws a name from a list and splits people into groups | `tools/wheel` |
| [Handy Shrink](https://handytools.it/shrink/) | makes smaller copies of photos, without the place they were taken | `tools/photos` |
| [Handy Tag](https://handytools.it/tag/) | makes a QR code from a link, a text or Wi-Fi details | `tools/code` |
| [Handy PDF](https://handytools.it/pdf/) | joins, splits and rearranges PDF files | `tools/pdf` |
| [Handy Slim](https://handytools.it/slim/) | makes PDF files smaller | `tools/slim` |
| [Handy Fill](https://handytools.it/fill/) | fills a Word or PDF template with rows from a spreadsheet | `tools/fill` |
| [Handy Meta](https://handytools.it/meta/) | shows, changes and removes the hidden data of files | `tools/meta` |
| [Handy Deck](https://handytools.it/deck/) | cards for talking about how complex a task is | `tools/deck` |
| Rooms for Handy Deck | a small server, so that a team can use the cards together | [`rooms`](rooms/README.md) |

The interface is in English and Polish. The whiteboard, Handy Board, has [its own repository](https://github.com/handytools-it/handy-board).

## Build and test

You need Node.js 22 or newer. Building uses no packages and no network.

```bash
node tools/build.mjs          # every tool, into tools/<name>/<name>.html
node tools/build.mjs wheel    # one tool
node rooms/build.mjs && node rooms/server.mjs   # http://127.0.0.1:3040/room/
```

The tests open the finished files in Chrome. They need Playwright from any project on your computer, and some of them use tools that come with macOS (`sips`, `swift`) or Python 3:

```bash
PLAYWRIGHT=/path/to/a/project/with/playwright CHROME="/path/to/chrome" node tools/wheel/test.mjs
node rooms/test.mjs           # the server of the rooms, no browser
```

The automatic tests run in Chrome. Reports from other browsers and phones are welcome.

## What is inside

- `tools/kit`: the shared frame, styles and file readers.
- `tools/<name>/src`: the code of a tool. [PROVENANCE.md](PROVENANCE.md) says where every part comes from.
- `tools/pdf/vendor` and `tools/fill/fonts`: libraries and fonts by other authors, with their licences.
- `tools/scrub/test`: made-up files for the tests.

Many comments are in Polish. New ones may be in English.

A few rules hold for every tool: one file, no network requests (`connect-src 'none'`), nothing stored in the browser, no system dialogs, originals are only read.

## Take part

- **Something does not work, or you have an idea:** [open an issue](https://github.com/handytools-it/handy-tools/issues/new/choose), in English or Polish.
- **You want to change something:** read [CONTRIBUTING.md](CONTRIBUTING.md) and send a pull request. The maintainer reviews and approves every change before it gets in.
- **You found a security hole:** please [report it privately](SECURITY.md).

## Licence

Copyright (C) 2026 Handy Tools and contributors. GNU Affero General Public License, version 3 or later, see [LICENSE](LICENSE). It comes with no warranty. Libraries and fonts by other authors keep their own licences, which are included in the built files too.

The code was written with the help of AI tools and is checked by the tests in this repository. The licence gives no right to use the names "Handy ..." and "handytools.it" or the logo as trademarks (AGPL, section 7(e)). QR Code is a registered trademark of DENSO WAVE INCORPORATED.
