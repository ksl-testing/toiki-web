# Toiki Web (live)

**Status:** live at https://toiki-web.pages.dev/. Future pushes to `main` auto-deploy via Cloudflare Pages (static only, no Workers, no database, no login gate).

**Build spec:** `docs/WEB-TOOL-BUILD-SPEC.md` in ksl-testing/custom-controller (PR #8, merge 6e95919f).

## What this is

One static page: bench coach session identity (including Transport and Endpoint) + WEB-12 flash panel (drag/drop `.bin`, WebSerial via vendored esptool-js 0.7.1) + M-02/M-03 measurement with verdict gates + session CSV/JSON/clipboard export. No backend, no database, no account, no install.

## Run it

From this folder (Node 18+; no install, no build, no dependencies):

```bash
node serve.mjs
# open http://127.0.0.1:8137/  (localhost is a secure context, so WebSerial works)
```

On Windows you can double-click `serve.cmd` instead.

**Stop:** `Ctrl+C` in the terminal running it, or close that terminal window. Lost window / port still held (Windows): `netstat -ano | findstr :8137` to find the PID, then `taskkill /PID <pid> /F`. Pulling new commits needs no restart — files are read from disk per request with `Cache-Control: no-store`; just reload. Pass a port (`node serve.mjs 8123`) or set `PORT` if 8137 is busy. If you prefer Python, `python -m http.server 8137` or `py -m http.server 8137` works too (on Windows `python3` is often the Store alias stub). `file://` will load the page but WebSerial is unavailable — the page says so.

## Files

- `index.html` — the page (Device / Session / Data sections; cards: Firmware, Device, Setup Help, Hardware build, Identity, Record, Session notes, Monitor, Export, Debugging)
- `app.js` — all logic (ES module). Mock transport + real WebSerial paths.
- `styles.css` — dense tool UI
- `build-components.json` — component list for the build picker (source: `custom-controller/BOM-2026-11-28.md`)
- `vendor/esptool-js/` — pinned esptool-js 0.7.1 bundle + LICENSE + README
- `serve.mjs` / `serve.cmd` — local static server launcher (Node built-ins only)

## Modes

- **Real device (default):** WebSerial. Works in Chrome, Edge, Firefox 151 desktop, Chrome Android 148. Safari does not support WebSerial — the page says which browsers work. Real mode is selected on load; the button labelled `Select` connects (pressing it in Mock mode adds the simulated device).
- **Mock (test mode):** pick Mock in the toggle for the full flow with a simulated device — mock flash, synthetic trace at ~50 Hz, mock verify. Mock host/port/transport/endpoint values are applied only while Mock is selected and are never restored into Real mode. Labelled MOCK everywhere; mock session files are named `*-mock.csv` / `*-mock.json` with host `mock`, transport `Mock`, endpoint `mock`.

## Transport and endpoint

The Session Identity card has a **Transport** select with exactly: USB serial, BLE MIDI, Wi-Fi LAN RTP, Mock. **Endpoint** is an input shown for all transports: USB serial falls back to the Port field, BLE MIDI takes a device name/address, Wi-Fi LAN RTP takes `host:port`, and Mock is locked to `mock`. Placeholders are kept short so they fit the narrow Identity card (`/dev/cu.usbmodem`, `BLE name or address`, `host:port`); press the `(?)` beside Endpoint for the full examples (for example `/dev/cu.usbmodem… or USB 303a:1001`). Choosing Mock switches the page to Mock mode; choosing any other transport while in Mock mode switches back to Real mode. Today Transport and Endpoint are recorded in the session identity, CSV and JSON only — the page does not yet send or receive over BLE MIDI or Wi-Fi LAN RTP.

## Measure serial formats

Measure accepts the CSV shapes the bench sketches actually print:

| Sketch | Columns | Handling |
|---|---|---|
| SEN-01 bring-up | `t_ms,pa` (2) | Pa converted to hPa; first sample is the baseline; EMA 0.30, deadband 0.20 hPa and span 37 hPa mirror sketch 02 so M-02/M-03 still produce metrics |
| sketch 03 (BLE MIDI) | `t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc` (5) | used as printed |
| sketch 02 (breath) | `t_ms,raw_hPa,smoothed_hPa,delta_hPa,cc,tube_mm,vent_mm` (7) | used as printed |

`#` comments, blank lines and the boot header are ignored; unrecognised lines are counted in `trace.bad_rows` and the first few are logged. A capture with fewer than 2 usable rows, or one shorter than the selected protocol duration, is a **fail** — an empty trace can never pass. The serial read is cancelled at the duration limit (or on Stop), so a silent board cannot hang the page; closing the port happens before the result is shown.

## Hardware build

The Session panel lists owned BOM parts only, from `build-components.json` (six parts: Adafruit 5483, 6413, 5880, 6573, 5625, 258). Knobs and cables are accessories, not stack components, so they are not in the picker. Search by name, model/SKU/product ID, function/role, or manufacturer/distributor; click rows to tick parts in the build. The table has a fixed max-height (132 px) with a full-width accent scrollbar when not all entries fit; focus it or tab to a row checkbox to scroll by keyboard. The table uses fixed shared columns (check, name, model); the role column is hidden (role text stays searchable) and name/model wrap onto a second line when the column is narrow, so the table never scrolls sideways. Five rows show at rest at 1240/1200/1100/880/760/699/390 px; at 900–1000 px and 700 px rows wrap and three show at rest, so the sixth part is one scroll away. Raising the height to 170 px to show all six is not done (Kai has not decided). Each picked part shows below the table as a chip with its name and Adafruit model; its × removes just that part, and the title shows manufacturer and SKU. The canonical stack id is `HW-` plus picked model numbers sorted and joined with `+` (for example `HW-5483+6413`); the alias is a friendly label only and never overwrites it. The session CSV (schema v3, 24 columns) has `transport`, `endpoint` and `unreported` columns, and ends with a `components` column holding picked parts as human-readable names + Adafruit model joined with `; ` (for example `ESP32-S3 TFT Feather (Adafruit 5483); BMP585 (Adafruit 6413)`), never bare BOM codes. The JSON session records its own filename (`json_file`) and the same identity. Old saved sessions with CFG-001/002/003 load as components `A1;A2` with the CFG id kept as alias.

Candidates that are not in the BOM or wishlist — for example a future flow-sensing alternative to the BMP585 — live in [`docs/alternatives.md`](docs/alternatives.md) with source, evaluation depth, decision/blockers, and cost/availability. They are not presented as final-product parts and do not appear in the build picker.

## Verify it (no hardware needed)

```bash
# in a browser:
http://127.0.0.1:8137/?selftest=1
```

Self-test runs mock flash → M-02 (60 s simulated) → M-03 (10 s simulated) → verdict gates → CSV build + validation, and reports PASS/FAIL in the page and in the document title.

## Layout

Three major sections (Device, Session, Data), each a CSS Grid with named grid areas and no framework. All three grids share one column template (`minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr)`: left, middle, right) and change column count at the same page-width triggers, so the sections line up on the same vertical column edges:

- **900 px and wider (3 columns):** left / middle / right in every section. The middle column is 20 % wider because Identity (Session) needs the most room; Setup Help (right column) is therefore the same width as Firmware, Record and Debugging, not the widest card.
- **700–899 px (interim, 2 tracks 1fr : 1.2fr):** cards 1 and 2 share the row and card 3 gets its own full-width row — Firmware + Device, then **Setup Help** full width; Hardware build + Identity, then **Record** full width, then Session notes; Monitor + Export, then **Debugging** full width.
- **Below 700 px:** every card is a row.

Sections and cards:

- **Device:** helper strip on top; card 1 **Firmware** (`Drop .bin` or `browse…`, the loaded-file details, the embedded `Target: …` status box, then normal-sized `Backup` and `Flash` buttons); card 2 **Device** (normally `Select` and `Mock` buttons at the bottom of the card, with the connected-devices table or stacked device cards above); card 3 **Setup Help** (starts `Download mode: To update the device's image, hold BOOT, tap RESET, release BOOT, then press Select and pick the USB serial port.`; more help lines can be added as paragraphs). In the connected-devices list the table switches to stacked cards at 1199 px and narrower.
- **Session:** **Hardware build**, **Identity**, **Record** side by side, then a full-width **Session notes** card underneath. Record lists Build alias, Canonical, Alias, then Session id, File, JSON, Transport and Endpoint each on its own line; the populated lines are bottom-justified. Operator note lives in Session notes.
- **Data:** **Monitor**, **Export**, **Debugging** as one grid with equal card headers and body padding. Monitor fields use one label/value grid: one field per line below 1200 px, two columns at 1200 px and wider (Test spans the full row, then Duration/Tube and Vent/Data Rate). The live readout is left-aligned with the fields and chart.

All card bodies use the same 8 px padding and field rows use the same 26 px control + 4 px gap rhythm. The Identity and Record value columns keep a computed floor: the wider of the longest field label set and an estimated longest value set (measured `ch` × character estimate, with a 7 px fallback). Below the floor each field drops to two lines: label, then value. The Identity column never shrinks below its floor.

`Backup`, `Flash`, `Select` and `Mock` are normal-sized buttons. The Backup `(?)` help states the flash size from the selected board part in `build-components.json` (A1 ESP32-S3 TFT Feather = 4 MB); when no board part is selected it says the flash size is unknown. The button itself never prints a fixed size. The confirm, status and progress blocks sit above the Backup/Flash row so the Firmware and Device button rows end on the same bottom line whenever the two cards are side by side (the 3-column layout at 900 px and wider, and row 1 of the 700–899 px interim layout).

The Export and Debugging copy buttons are icon-only with a transparent background and a visible box. Hover or focus makes the button opaque and expands it to show `Copy`; the click copies the CSV (Export) or the full log (Debugging). The `(?)` notes say what each copy button copies. Help underlines on Download and other help buttons are 2 px.

## Verdict gates and unreported identity

A measurement never shows PASS when the measured sample rate differs from the expected rate by more than 10%, or when the run is shorter than the selected protocol duration; it shows FAIL with the reasons in the Monitor panel, the log, the CSV (`stop.verdict_reason`) and the JSON. Run duration is the timestamp span plus one sample interval. The mock trace runs at 50 Hz: set Data Rate to 50 for a passing mock run, or 80 to see the rate gate fail.

Empty Commit, PlatformIO core, espressif32 platform, firmware version, host or endpoint fields are never hidden: the UI shows an amber warning control beside the Record heading (hover, focus or tap it for the full explanation) and the CSV/JSON carry the value `unreported` plus an explicit `unreported` flag column/list. Export stays allowed and the Ready hint names the unreported fields; firmware version stays unreported until the firmware answers `hello` (FW-08).

## What is NOT verified here

- Real-device flashing: backup verified 2026-12-19 (full 4 MB dump, hash-checked, ESP32-S3 identified); flash + CDC measurement still pending.
- Real CDC measurement (needs sketch 02 on the board).
- BLE MIDI and Wi-Fi LAN RTP transports: Transport and Endpoint are recorded identity fields only; no BLE MIDI or RTP send/receive path exists yet.
- Switchable USB modes (serial only, serial + MIDI, serial + HID, or all three composite on the ESP32-S3 Feather): scoping note only in `docs/decisions.md` — unverified, no firmware code, no bench test.
- The `hello` version read-back (firmware FW-08 not done — the page records `fw_version: unreported` until then).
- The Excel-web refresh path (dummy-folder proof, ~10 min, on Kai's account).
- Touch (`hover: none`) copy-button expansion (the copy buttons stay hidden at rest on a mouse device), chip × touch target, table touch scroll and stacked device cards: CSS rules are present, but the test browser reported hover available. Check on a real touch device.
- Hardware picker: the sixth part (LSM6DSOW tilt IMU, Adafruit 6573) is below the 132 px fold at rest; at 900–1000 px and 700 px name/model wrap so only three rows show at rest. The 170 px height suggestion is not applied (Kai has not decided). The headless browser uses overlay scrollbars, so the new 12 px accent scrollbar was verified by CSS values, not seen on screen.
