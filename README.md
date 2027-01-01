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

- `index.html` — the page (Device / Session / Data sections; cards: Firmware, Device, Setup Help, Hardware build, Identity, Record, Monitor, Export with Session notes + Export output sub-blocks, Debugging)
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

`#` comments, blank lines, the boot header and unrecognised lines are ignored by the parser; bad lines are counted in `trace.bad_rows` and the first three are logged, but every raw serial line (boot, `#` diagnostics, bad lines and valid rows) is kept in the **Raw serial** view (toggle in the Debugging tool row). Bad/boot lines never fail a run by themselves. A capture with fewer than 2 usable rows, fewer than 2 rows with timing, or one shorter than the selected protocol duration is a **fail** — an empty trace can never pass. If row timestamps jump backward (board reset, `millis()` restart) or rows have a gap over 2× the median interval, all rows from every segment are kept, the covered duration is the sum of the segments (never negative), the run FAILs and the Data quality row plus the verdict reason show `data dropout or board reset during run; possible cable, USB or power glitch`. The serial read is cancelled at the duration limit (or on Stop), the port is released reliably before the result is shown, and the next Start closes any stale open port before opening. Round 9 port handoff: esptool's transport is released completely after flash/banner check, `openSerialPort()` closes a stale open port and retries on `InvalidStateError`, and Stop closes and confirms the port, so Identify then Measure on one shared port does not hit `port is already open`. This is tested with a fake WebSerial port in the selftest, not on hardware. Round 10 adds a guarded `port.setSignals({ requestToSend: false, dataTerminalReady: false })` (RTS first, then DTR) for Espressif USB-JTAG only (`VID 0x303a`, `PID 0x1001`), run right after open and before every close attempt in `closePort()`/`openSerialPort()`, so the shared-device handoff and Stop do not leave RTS/DTR asserted while Windows closes the port; a `setSignals` error is logged and the close/open continues. Other USB IDs are not touched. Still unverified on real hardware.

## Hardware build

The Session panel lists owned BOM parts only, from `build-components.json` (six parts: Adafruit 5483, 6413, 5880, 6573, 5625, 258). Knobs and cables are accessories, not stack components, so they are not in the picker. Search by name, model/SKU/product ID, function/role, or manufacturer/distributor; click rows to tick parts in the build. Round 8: the table is only as tall as the visible entries need (filtered or all, last entry visible) and never grows to fill the card; `max-height: 224px` caps it at six wrapped rows, so a full-width accent scrollbar appears only when the entries exceed the cap (focus it or tab to a row checkbox to scroll by keyboard). The hardware column has a 320 px content max width (`.hardware-stack` max-width 336 px incl. padding), so on wide cards the search field, table and bubbles do not stretch to the card edge. The table uses fixed shared columns (check, name, model); the role column is hidden (role text stays searchable) and name/model wrap onto a second line when the column is narrow. Measured idle: six rows fit with no scrollbar at every width — table 144 px at 1240/1200/1100/880/760/700/699/390 px, 194 px at 900 px (wrapped rows), width 320 px at 1240–1200, 308 at 1100, 245 at 900; one filtered row gives a 26 px table. Each picked part shows below the table as a full-width bubble with its name and Adafruit model; its × removes just that part, and the title shows manufacturer and SKU. Bubbles are one per row and stack at the card bottom under the table, filling upward: where the Session row has height to spare (one bubble fits the Identity/Record row height) one bubble sits lower than three; where the tall wrapped list or several bubbles exceed the row, the Session row grows equally for Hardware build, Identity and Record instead of clipping. `Selected: none` shows only while nothing is picked; `Clear all ×` uses the same danger ghost style as the other Clear buttons. The canonical stack id is `HW-` plus picked model numbers sorted and joined with `+` (for example `HW-5483+6413`); the alias is a friendly label only and never overwrites it. The canonical stack id is `HW-` plus picked model numbers sorted and joined with `+` (for example `HW-5483+6413`); the alias is a friendly label only and never overwrites it. The session CSV (schema v3, 24 columns) has `transport`, `endpoint` and `unreported` columns, and ends with a `components` column holding picked parts as human-readable names + Adafruit model joined with `; ` (for example `ESP32-S3 TFT Feather (Adafruit 5483); BMP585 (Adafruit 6413)`), never bare BOM codes. The JSON session records its own filename (`json_file`) and the same identity. Old saved sessions with CFG-001/002/003 load as components `A1;A2` with the CFG id kept as alias.

Candidates that are not in the BOM or wishlist — for example a future flow-sensing alternative to the BMP585 — live in [`docs/alternatives.md`](docs/alternatives.md) with source, evaluation depth, decision/blockers, and cost/availability. They are not presented as final-product parts and do not appear in the build picker.

## Verify it (no hardware needed)

```bash
# in a browser:
http://127.0.0.1:8137/?selftest=1
```

Self-test runs mock flash → M-02 (15 s simulated) → M-03 (10 s simulated) → verdict gates → CSV build + validation, plus round 9 checks (banner acceptance, 100 Hz default, rate-change recompute, timestamp reset/gap handling, raw-line view, export without a .bin after reload, fake-port handoff), and reports PASS/FAIL in the page and in the document title (115 checks in round 10).

## Layout

Three major sections (Device, Session, Data), each a CSS Grid with named grid areas and no framework. All three grids share one column template (`minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr)`: left, middle, right) and change column count at the same page-width triggers, so the sections line up on the same vertical column edges:

- **900 px and wider (3 columns):** left / middle / right in every section. The middle column is 20 % wider because Identity (Session) needs the most room; Setup Help (right column) is therefore the same width as Firmware, Record and Debugging, not the widest card.
- **700–899 px (interim, 2 tracks 1fr : 1.2fr):** cards 1 and 2 share the row and card 3 gets its own full-width row — Firmware + Device, then **Setup Help** full width; Hardware build + Identity, then **Record** full width; Monitor + Export, then **Debugging** full width.
- **Below 700 px:** every card is a row.

Sections and cards:

- **Device:** no helper strip above the cards. Card 1 **Firmware** (`Drop .bin` or `browse…`, the loaded-file details, the embedded `Target: …` status box, then normal-sized `Backup` and `Flash` buttons); card 2 **Device** (normally `Select` and `Mock` buttons at the bottom of the card, with the connected-devices table or stacked device cards above); card 3 **Setup Help** (starts `Steps: put the board in download mode, press Select, then pick a .bin and flash.`, then `Download mode: To update the device's image, hold BOOT, tap RESET, release BOOT, then press Select and pick the USB serial port.`, with the transport-mode `(?)` in its header; more help lines can be added as paragraphs). In the connected-devices list the table switches to stacked cards at 1199 px and narrower.
- **Session:** **Hardware build**, **Identity**, **Record** side by side only. Record lists Build alias, Canonical, Alias, then Session id, File, JSON, Transport and Endpoint each on its own line; the populated lines are bottom-justified.
- **Data:** **Monitor**, **Export**, **Debugging** as one grid with equal card headers and body padding. Monitor fields use one label/value grid: one field per line below 1200 px, two columns at 1200 px and wider (Test spans the full row, then Duration/Tube and Vent/Data Rate). The live readout is left-aligned with the fields and chart. **Export** has two sub-blocks: **Session notes** (the two-row `#s-note` textarea, saved in the session JSON only, with Copy and Clear below it) and **Export output** (canonical stack id + components box, the Copy tool row below the box, then the bottom-aligned Download split button and `(?)`). **Debugging** has the log box with Copy and Clear below it. **Monitor** defaults to `M-02 · at-rest null (15 s)` (duration 15 s, editable, min 2, max 300); M-03 keeps 10 s. Round 8 removed the 60 s starter because a 15 s at-rest capture (750 samples at 50 Hz) is long enough to see the noise floor and drift without making every bench run wait a minute. Round 9: **Data Rate** defaults to **100 Hz** for the fixed SEN-01 firmware (editable); changing it recomputes the last verdict from the stored trace (logged as recomputed; rerun for a fresh measurement). The Monitor results add a **Data quality** row, separate from the graded Verdict. Debugging adds a **Raw serial** toggle beside Copy/Clear. The after-flash banner check accepts `Custom Controller` and `SEN-01 bring-up` banners.

All card bodies use the same 8 px padding and field rows use the same 26 px control + 4 px gap rhythm. The Identity and Record value columns keep a computed floor: the wider of the longest field label set and an estimated longest value set (measured `ch` × character estimate, with a 7 px fallback). Below the floor each field drops to two lines: label, then value. The Identity column never shrinks below its floor.

`Backup`, `Flash`, `Select` and `Mock` are normal-sized buttons. The Backup `(?)` help states the flash size from the selected board part in `build-components.json` (A1 ESP32-S3 TFT Feather = 4 MB); when no board part is selected it says the flash size is unknown. The button itself never prints a fixed size. The confirm, status and progress blocks sit above the Backup/Flash row so the Firmware and Device button rows end on the same bottom line whenever the two cards are side by side (the 3-column layout at 900 px and wider, and row 1 of the 700–899 px interim layout).

All card and sub-block headings share one rule: sans family, 13 px, weight 600, sentence case, letter-spacing 0, text colour (section headings Device/Session/Data stay 14 px). Round 8 font audit: labels, values, helper text, chips, table cells, small buttons, output text and pills-of-text are one sans family at 12 px (`--fs-sm`); controls (inputs, selects, textareas) are 12.5 px sans on 26 px rows; section headings stay 14 px; emphasis is weight 600 with text colour (`strong`, `.live strong`, `.rate-helper strong`, selected chip); monospace is used only for `code`, `.mono`, the Debugging log and the `kbd` keys (12 px). The device-row sub-label and MAC column moved from 11 px to 12 px; table headers and pills stay 11 px.

Copy and Clear are labelled buttons in a static right-aligned tool row directly **below** the box — Session notes (Copy, Clear), Export output (Copy) and Debugging log (Copy, Clear) — always visible and never over the text. They share height (24 px), padding, font size, weight, border width, radius and hover rule; Copy has the 14 px copy icon and the 2 px help underline, Clear keeps the danger ghost border. Copy + Clear on Session notes copies or clears the note text; hardware `Clear all ×` uses the same danger ghost button. Tool-button tooltips open below the tool row (so they never cover the box now that the buttons are below it) and only move above the row when the viewport bottom has no room and that clears the box; `(?)` help panels are clamped to the card width and stay inside the card or the viewport.

Round 8 row grid: the Data cards share one 30 px row (`--data-row`/`--data-line`: 26 px row/control + 4 px gap). Monitor field rows are 30 px tall (controls centred, 26 px), Export sub-block heads are 30 px, and the text lines inside the three output boxes (`.build-preview`, `.log`) use `line-height: 30px` with no vertical box padding. The first row of Monitor, Export and Debugging therefore sits on one line at 900 px and wider (row centres 710.6 / 710.6 / 711.6 px at 900; 690.4 / 690.4 / 691.4 px at 1240). In the interim layout Monitor and Export align with each other where they share a row; in one column the cards are stacked so each card's own grid starts at its top.

The Monitor plot, Export output box and Debugging log share one `.output-box` rule: same border, radius (6 px), semi-transparent background (`color-mix(in srgb, var(--bg) 72%, transparent)`), padding (0 8 px) and minimum height (112 px), filling the card width and height. The Monitor canvas is transparent and draws a 30 px grid over that themed background; grid, baseline and text colours come from the active theme's CSS variables (dark, light, sepia, auto) and the chart redraws on a theme change. The empty-state lines sit on the same row grid on a semi-transparent theme-surface plate that hides the grid behind the text; the hint and protocol lines wrap to the plot width so nothing clips at 900 px or 390 px. Data card bodies use `::details-content` flex fill (Chromium 131+); in browsers without it the boxes keep the minimum height but do not stretch and the Export action row is not bottom-justified.

## Verdict gates and unreported identity

A measurement never shows PASS when the measured sample rate differs from the expected rate by more than 10%, or when the run is shorter than the selected protocol duration; it shows FAIL with the reasons in the Monitor panel, the log, the CSV (`stop.verdict_reason`) and the JSON. Run duration is the covered timestamp span plus one sample interval per segment (segments split at backward timestamp jumps). A timestamp reset or data gap is a separate data-quality note and also a FAIL reason, so incomplete data is never auto-passed. The mock trace runs at 50 Hz: set Data Rate to 50 for a passing mock run, or leave the 100 Hz default to see the rate gate fail.

Empty Commit, PlatformIO core, espressif32 platform, firmware version, host or endpoint fields are never hidden: the UI shows an amber warning control beside the Record heading (hover, focus or tap it for the full explanation) and the CSV/JSON carry the value `unreported` plus an explicit `unreported` flag column/list. Export stays allowed and the Ready hint names the unreported fields; firmware version stays unreported until the firmware answers `hello` (FW-08). Round 10 coverage: each completed run also records host-time coverage — `covered_s` divided by `host_elapsed_s` (wall time from Start to finish, capped at 100%) — shown in the Data quality row as `coverage 99.3% (3.0 s of 3.0 s) · resets 0 · longest gap 0 ms` and exported as `trace.covered_s`, `trace.host_elapsed_s`, `trace.coverage_pct` rows in the session CSV and in the JSON metrics. It grades completeness and does not change the pass/fail gate. Round 9: Export needs only a completed measurement. A missing `.bin` or hardware build id no longer blocks export; `bin_sha256` comes from the last completed flash when known (kept in `localStorage` as `toiki-last-flash`), else the valid `.bin` loaded in this tab, else `unreported`. Unknown `hardware_build_id` and `components` are written as `unreported`. Completed runs (with their trace rows) are kept in `localStorage` as `toiki-runs`, so a page reload restores the run, the verdict and the export buttons without a `.bin`. Failed and partial runs stay exportable and carry their data-quality warning.

## What is NOT verified here

- Real-device flashing: backup verified 2026-12-19 (full 4 MB dump, hash-checked, ESP32-S3 identified); flash + CDC measurement still pending.
- Real CDC measurement (needs sketch 02 on the board).
- BLE MIDI and Wi-Fi LAN RTP transports: Transport and Endpoint are recorded identity fields only; no BLE MIDI or RTP send/receive path exists yet.
- Switchable USB modes (serial only, serial + MIDI, serial + HID, or all three composite on the ESP32-S3 Feather): scoping note only in `docs/decisions.md` — unverified, no firmware code, no bench test.
- The `hello` version read-back (firmware FW-08 not done — the page records `fw_version: unreported` until then).
- The Excel-web refresh path (dummy-folder proof, ~10 min, on Kai's account).
- Touch (`hover: none`, `pointer: coarse`): chip × touch target, table touch scroll, stacked device cards and the Copy/Clear rows (present at all widths on a mouse device) were not observed on a real touch device.
- Hardware picker scrollbar: with six owned parts the table fits without scrolling at every measured width (144 px, 194 px at 900 px). The accent scrollbar only appears when the cap (224 px) or more parts are exceeded; that state was exercised in the selftest by temporarily capping the list at 48 px (keyboard focus and mouse scroll reach the last row), and the headless browser uses overlay scrollbars, so the 12 px bar was checked by CSS values, not seen on screen. Bubbles stacked beyond the Session row height grow the row equally for all three cards; the measured 1240/900/390 states had 0–3 bubbles.
- At 900 px the Monitor Test select is about 151 px wide, so the option text `M-02 · at-rest null (15 s)` is clipped inside the select (`M-02 · at-rest null (` is visible); the 15 s value and the Duration field are still readable, and at 390 px the select is wide enough to show the option in full. Not changed in round 8.
- Output-box stretch and bottom-aligned Export actions rely on `::details-content` flex fill (Chromium 131+); Firefox 151 and Safari would keep the 112 px boxes without filling and the chart theme colours were only seen in Chromium; `color-mix()` is required for the semi-transparent box background. Untested there.
- Copy/Clear tooltips open below the tool row (verified at 900/760/390 px: never over the note, output or log text). When the tool row is at the very bottom of the viewport, the panel clamps to the viewport bottom and can briefly cover the buttons; not measured on a real touch device or at fractional zoom.
- Fonts: the headless Chromium font is wider than system UI fonts. The font audit passed in Chromium (Liberation Sans / DejaVu Sans Mono aliases); a much wider system font could still wrap the Component line in Export output more than shown here.
