# Webtool first slice — local staging

**Status:** staging only. Not pushed anywhere. The public leaf repo + Cloudflare Pages deploy need Kai (repo name, Cloudflare account).

**Build spec:** `docs/WEB-TOOL-BUILD-SPEC.md` in the repo (PR pending/merged — see that doc).

## What this is

One static page: bench coach session identity + WEB-12 flash panel (drag/drop `.bin`, WebSerial via vendored esptool-js 0.7.1) + M-02/M-03 measurement + session CSV/JSON/clipboard export. No backend, no database, no account, no install.

## Run it

```bash
cd webtool-first-slice
python3 -m http.server 8123
# open http://localhost:8123/  (localhost is a secure context, so WebSerial works)
```

`file://` will load the page but WebSerial is unavailable — the page says so.

## Files

- `index.html` — the page (Session / Flash / Measure / Export panels + log)
- `app.js` — all logic (ES module). Mock transport + real WebSerial paths.
- `styles.css` — dense tool UI
- `vendor/esptool-js/` — pinned esptool-js 0.7.1 bundle + LICENSE + README

## Modes

- **Mock (default):** full flow with a simulated device — mock flash, synthetic trace at ~50 Hz, mock verify. Labelled MOCK everywhere; mock session files are named `*-mock.csv` with host `mock`.
- **Real device:** WebSerial. Works in Chrome, Edge, Firefox 151 desktop, Chrome Android 148. Safari does not support WebSerial — the page says which browsers work.

## Verify it (no hardware needed)

```bash
# in a browser:
http://localhost:8123/?selftest=1
```

Self-test runs mock flash → M-02 (60 s simulated) → M-03 → CSV build + validation, and reports PASS/FAIL in the page and in the document title.

## What is NOT verified here

- Real-device flashing (needs the 5483 in hand — HIL, manual, recorded).
- Real CDC measurement (needs sketch 02 on the board).
- The `hello` version read-back (firmware FW-08 not done — the page records `fw_version: unreported` until then).
- The Excel-web refresh path (dummy-folder proof, ~10 min, on Kai's account).
