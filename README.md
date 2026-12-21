# Toiki Web — first slice (live)

**Status:** live at https://toiki-web.pages.dev/ — first slice, mock transport. Future pushes to `main` auto-deploy via Cloudflare Pages (static only, no Workers, no database, no login gate).

**Build spec:** `docs/WEB-TOOL-BUILD-SPEC.md` in ksl-testing/custom-controller (PR #8, merge 6e95919f).

## What this is

One static page: bench coach session identity + WEB-12 flash panel (drag/drop `.bin`, WebSerial via vendored esptool-js 0.7.1) + M-02/M-03 measurement + session CSV/JSON/clipboard export. No backend, no database, no account, no install.

## Run it

From this folder (Node 18+; no install, no build, no dependencies):

```bash
node serve.mjs
# open http://127.0.0.1:8137/  (localhost is a secure context, so WebSerial works)
```

On Windows you can double-click `serve.cmd` instead.

**Stop:** `Ctrl+C` in the terminal running it, or close that terminal window. Lost window / port still held (Windows): `netstat -ano | findstr :8137` to find the PID, then `taskkill /PID <pid> /F`. Pulling new commits needs no restart — files are read from disk per request with `Cache-Control: no-store`; just reload. Pass a port (`node serve.mjs 8123`) or set `PORT` if 8137 is busy. If you prefer Python, `python -m http.server 8137` or `py -m http.server 8137` works too (on Windows `python3` is often the Store alias stub). `file://` will load the page but WebSerial is unavailable — the page says so.

## Files

- `index.html` — the page (Session / Flash / Measure / Export panels + log)
- `app.js` — all logic (ES module). Mock transport + real WebSerial paths.
- `styles.css` — dense tool UI
- `vendor/esptool-js/` — pinned esptool-js 0.7.1 bundle + LICENSE + README
- `serve.mjs` / `serve.cmd` — local static server launcher (Node built-ins only)

## Modes

- **Real device (default):** WebSerial. Works in Chrome, Edge, Firefox 151 desktop, Chrome Android 148. Safari does not support WebSerial — the page says which browsers work.
- **Mock:** flip the Mock/Real toggle for the full flow with a simulated device — mock flash, synthetic trace at ~50 Hz, mock verify. Labelled MOCK everywhere; mock session files are named `*-mock.csv` with host `mock`.

## Verify it (no hardware needed)

```bash
# in a browser:
http://127.0.0.1:8137/?selftest=1
```

Self-test runs mock flash → M-02 (60 s simulated) → M-03 → CSV build + validation, and reports PASS/FAIL in the page and in the document title.

## What is NOT verified here

- Real-device flashing: backup verified 2026-12-19 (full 4 MB dump, hash-checked, ESP32-S3 identified); flash + CDC measurement still pending.
- Backup digest drain/verify (the fix for the stale 16-byte frame after `readFlash`): covered by the self-test with a fake loader, not yet run against a real board. A real backup is still one full read; the old three-read backup sequence stays retired.
- Real CDC measurement (needs sketch 02 on the board).
- The `hello` version read-back (firmware FW-08 not done — the page records `fw_version: unreported` until then).
- The Excel-web refresh path (dummy-folder proof, ~10 min, on Kai's account).
