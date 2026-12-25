# Toiki Web (live)

**Status:** live at https://toiki-web.pages.dev/. Future pushes to `main` auto-deploy via Cloudflare Pages (static only, no Workers, no database, no login gate).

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

- `index.html` — the page (Session / Firmware / Monitor / Export panels + Logs)
- `app.js` — all logic (ES module). Mock transport + real WebSerial paths.
- `styles.css` — dense tool UI
- `build-components.json` — component list for the build picker (source: `custom-controller/BOM-2026-11-28.md`)
- `vendor/esptool-js/` — pinned esptool-js 0.7.1 bundle + LICENSE + README
- `serve.mjs` / `serve.cmd` — local static server launcher (Node built-ins only)

## Modes

- **Real device (default):** WebSerial. Works in Chrome, Edge, Firefox 151 desktop, Chrome Android 148. Safari does not support WebSerial — the page says which browsers work. Real is first in the mode toggle and is selected on load.
- **Mock (test mode):** pick Mock in the toggle for the full flow with a simulated device — mock flash, synthetic trace at ~50 Hz, mock verify. Mock host/port values are applied only while Mock is selected and are never restored into Real mode. Labelled MOCK everywhere; mock session files are named `*-mock.csv` with host `mock`.

## Measure serial formats

Measure accepts the CSV shapes the bench sketches actually print:

| Sketch | Columns | Handling |
|---|---|---|
| SEN-01 bring-up | `t_ms,pa` (2) | Pa converted to hPa; first sample is the baseline; EMA 0.30, deadband 0.20 hPa and span 37 hPa mirror sketch 02 so M-02/M-03 still produce metrics |
| sketch 03 (BLE MIDI) | `t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc` (5) | used as printed |
| sketch 02 (breath) | `t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc,tube_mm,vent_mm` (7) | used as printed |

`#` comments, blank lines and the boot header are ignored; unrecognised lines are counted in `trace.bad_rows` and the first few are logged. A capture with fewer than 2 usable rows, or one stopped before 80% of the requested duration, is a **fail** — an empty trace can never pass. The serial read is cancelled at the duration limit (or on Stop), so a silent board cannot hang the page; closing the port happens before the result is shown.

## Hardware build

The Session panel lists BOM parts only, from `build-components.json` (from the custom-controller BOM). Search by name, model/SKU/product ID, function/role, or manufacturer/distributor; click rows to tick parts in the build. The canonical stack id is `HW-` plus picked model numbers sorted and joined with `+` (for example `HW-5483+6413`); the alias is a friendly label only and never overwrites it. The session CSV (schema v2, 21 columns) ends with a `components` column holding picked BOM ids joined with `;`. Old saved sessions with CFG-001/002/003 load as components `A1;A2` with the CFG id kept as alias.

Candidates that are not in the BOM or wishlist — for example a future flow-sensing alternative to the BMP585 — live in [`docs/alternatives.md`](docs/alternatives.md) with source, evaluation depth, decision/blockers, and cost/availability. They are not presented as final-product parts and do not appear in the build picker.

## Verify it (no hardware needed)

```bash
# in a browser:
http://127.0.0.1:8137/?selftest=1
```

Self-test runs mock flash → M-02 (60 s simulated) → M-03 → CSV build + validation, and reports PASS/FAIL in the page and in the document title.

## What is NOT verified here

- Real-device flashing: backup verified 2026-12-19 (full 4 MB dump, hash-checked, ESP32-S3 identified); flash + CDC measurement still pending.
- Real CDC measurement (needs sketch 02 on the board).
- The `hello` version read-back (firmware FW-08 not done — the page records `fw_version: unreported` until then).
- The Excel-web refresh path (dummy-folder proof, ~10 min, on Kai's account).
