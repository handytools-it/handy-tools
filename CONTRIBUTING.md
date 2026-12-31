# Contributing

Thank you for helping. A mistake, a question or an idea: [open an issue](https://github.com/handytools-it/handy-tools/issues/new/choose). A security hole: [report it privately](SECURITY.md).

## How a change gets in

1. Before a bigger change or a new tool, open an issue and describe it. That way nobody works for nothing.
2. Fork the repository, make a branch, and send a pull request to `main`. Small ones are easier to say yes to.
3. The checks run on GitHub. For a first contribution the maintainer has to start them.
4. The maintainer reads the change and approves it, asks for something, or says no and why. Nothing gets into `main` without that approval. This is one person after hours, so it can take a while.

## Rules for every tool

- One HTML file that works from the disk. No network requests (`connect-src 'none'`), nothing stored in the browser, no system dialogs. The file a person opens is only read, never changed.
- Every text is in English and Polish. If you write only one of them, say so, and we will add the other.
- Code, pictures and texts from others only with a licence that allows it, a note next to them and a line in [PROVENANCE.md](PROVENANCE.md).
- Files for tests are made up: no real people, documents or places.

## Before you send it

```bash
node tools/build.mjs
node rooms/build.mjs && node rooms/test.mjs
```

The browser test of a tool you changed is `tools/<name>/test.mjs`; the [README](README.md) says how to start it. A bug fix comes with a check.

Sign every commit: `git commit -s`. The line `Signed-off-by: Name <address>` means you agree to the [Developer Certificate of Origin 1.1](https://developercertificate.org/): you have the right to give this change under the licence of the project, AGPL-3.0-or-later. A steady pseudonym with a working address is fine, also the no-reply address from GitHub. Say in the pull request whether you used AI, and which tool.
