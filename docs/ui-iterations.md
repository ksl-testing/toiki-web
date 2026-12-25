# UI iterations — decision log

One section per round of UI feedback on the bench tool. Future agents: read
this before changing layout, labels, or controls, so the same debates are not
re-run. Branch `ui/device-confirm-stack-alt` is the UI candidate; base is
`ui/device-confirm-stack`. Production `main` is not touched by these rounds.

---

## Round 1 — base vs alt comparison (prior pass)

Base at `3eab7d4` (`ui/device-confirm-stack`) was compared with a new alt
branch `ui/device-confirm-stack-alt` (`9c3dfe9`). Kai's feedback (11 points):

| # | Feedback | Decision and what changed | Rejected alternatives / why |
|---|---|---|---|
| 1 | One page that barely scrolls; earned hierarchy and spacing | Removed the left rail and theme drawer; single column: Firmware → Session → bottom grid (Monitor 1.7fr / Export+Debugging 1fr); compact label+input rows and token spacing. | Keeping the rail: it duplicated the five card headers and cost 44 px width. |
| 2 | Monitor: fixed compact labels + expected/measured Hz helper | Compact label column + helper line `expected … Hz · measured … Hz`. | Inline long labels: they wrapped and pushed controls around. |
| 3 | Put Monitor notes in a `(?)` | Notes moved into `#measureNotesHelp` in the Monitor header. | Inline "Notes" disclosure: took height on every visit. |
| 4 | Rename Logs → Debugging; keep Export name | Panel titles: Firmware / Session / Monitor / Export / Debugging. | "Log"/"Logs": ambiguous with export. |
| 5 | Copy hover overlay top-right inside Export and Debugging; consistent heading font | Copy moved into the cards (round 2 later moved it into the output blocks themselves); heading typography unified. | Always-visible header buttons: header clutter. |
| 6 | Hardware table: no horizontal scrollbar, min column width from longest item, no name/model overlap | Component table columns sized from longest name/model (`ch` units); `overflow-x: hidden` at the time. | Fixed column widths: truncated or overlapped on real part names. |
| 7 | Search icon and field sized to the table rows | Search row height matched to component row height (26 px). | Larger search field: broke the dense table rhythm. |
| 8 | Design-token CSS, remove Tailwind CDN, justify shadcn cost | Full token rewrite in `styles.css`; no framework/CDN. Tailwind CDN was already absent. | **shadcn/ui rejected:** it needs React, a build step and `node_modules`; this is a static no-build page with vendored esptool-js. Plain CSS with tokens is simpler and self-hostable. |
| 9 | Connected devices and Firmware image adjoining wide columns; shrink merged/app text; remove the no-.bin bubble | Two-column `.flash-board`; drop hint reduced to one short line; removed `#binPill`. | Keeping the pill: repeated the drop hint. |
| 10 | Replace Real/Mock slide with "Connect + identify device" plus a separate Mock button | `#connectBtn` (always "Connect + identify device"; connects mock while mock is on) + separate `#mockBtn` toggle; removed `#modeSwitch`. | A slide switch: hid which action actually connects. |
| 11 | Widen Monitor/Export columns if readable, else push back with evidence | **Pushback on widening Export at 900 px.** Export stays ~320 px: body 303/303 px, preview 2 lines, actions one row; Monitor chart stays 521 px wide and page height stays compact. Widening Export would take width from the chart (~20% narrower) or add ~130 px height. Revisit only if Export text wraps past 2 lines or actions wrap to 2 rows. | Widening Export: measured cost > benefit at half-screen. |

Evidence snapshot from round 1 (900×900, idle/flashed): `scrollWidth = clientWidth`
(885/885 at 900 with page scrollbar), hardware wrap 339/339, search 26 px =
row 26 px, selftest 57 PASS / 0 FAIL, mock flash flow completed with 0
`window.confirm` calls.

---

## Round 2 — follow-up fix pass (this pass)

Branch `ui/device-confirm-stack-alt` on top of `9c3dfe9`; base stays
`3eab7d4`. Preview URL unchanged:
https://ui-device-confirm-stack-alt.toiki-web.pages.dev. Preview only — no
merge, no PR, no production change.

### 1. Hardware picker: owned BOM parts only; deferred parts moved out

**Feedback:** only parts Kai owns / that are in the real BOM may be
selectable. Phase-2 tilt sensors (LSM6DS3TR-C / Adafruit 4503, LSM6DSO32 /
Adafruit 4692) were never bought; Sensirion SDP3x is not owned. Remove all
from the picker, move them to `docs/alternatives.md` in a deferred table.
Verify ownership against repo BOM/data and do not invent ownership. Hardware
table min width must fit the longest item, hide the horizontal scrollbar
(keep touch/keyboard scrollability), and show every item name in full.

**Decision / change:** `build-components.json` and the JS fallback now hold
only the three owned BOM parts from the repo's BOM mirror
(`custom-controller/BOM-2026-11-28.md`): A1 ESP32-S3 TFT Feather (Adafruit
5483), A2 BMP585 (Adafruit 6413), A3 STEMMA QT encoder (Adafruit 5880). The
full BOM file lives in the other repo; this repo's `build-components.json`
is its source-linked mirror, so these three are the verified owned parts and
no fourth part was added. Adafruit 4503/4692 and Sensirion SDP3x are removed
from the picker and documented in `docs/alternatives.md` in a **deferred**
table (part, what it is for, why deferred, trigger to revisit), with the
existing evaluation table kept. The hardware table keeps min-width column
sizing from the longest name/model and now uses `overflow-x: auto` with
`scrollbar-width: none` (and `::-webkit-scrollbar { display: none }`) so it
stays scrollable if ever needed but shows no scrollbar. No ellipsis, no
wrapping, full names.

**Rejected alternatives:** keeping the tilt rows disabled/greyed in the
picker: a disabled row still implies an owned build part. Keeping the
scrollbar visible: it added a permanent 15 px bar and cropped the role
column. Hiding overflow with `overflow: hidden`: not scrollable by touch or
keyboard.

**Evidence (900×900):** wrap 348 px / 348 px, table 348 px; names
`ESP32-S3 TFT Feather`, `STEMMA QT encoder`, `BMP585` all
`scrollWidth == clientWidth` and right edge inside the wrap (role column is
hidden at ≤1150 px, unchanged from round 1). At 390 px: wrap 347/347; names
185 px client = scroll, right 229 px ≤ wrap right 362 px. Selftest: picker
has 3 rows, ids `A1;A2;A3`, no LSM6/4503/4692/SDP text; names full.

### 2. Flash + Backup as a grouped pair inside Select Firmware Image

**Feedback:** Flash and Backup become a table-style grouped pair inside the
"Select Firmware Image" box (the Drop .bin / browse box). Backup button
label is "Backup (current full flash image)" and its size comes from the
selected hardware entry, not a hard-coded "(4 MB)". With no device/hardware
selected, show a plain size-less or placeholder label rather than inventing
a number.

**Decision / change:** The board title is now "Select Firmware Image". The
old separate `.flash-actions` row is gone. Inside that box, below the
dropzone/bin info, there is a bordered table-style pair
(`.flash-action-pair`, grid `1.8fr / 1fr`) with Backup and Flash as joined
cells. A1 now carries `"flash_mb": 4` in `build-components.json` (and the
fallback). The label span is always `Backup (current full flash image)`; a
separate `#backupSize` span appends ` · 4 MB` only when a selected hardware
row has `flash_mb`. No selection → size span hidden, plain label. Backup
confirm text, help text, status text, mock stand-in text and the real
`readFlash` length all derive from `selectedFlashMb()` (fallback to the
4 MB chip constant only when the hardware entry has no size). Cancel stays
under the pair inside the same box.

**Rejected alternatives:** hard-coded "4 MB" in `.btn-label`: fails the
no-hardware rule and lies for other boards. Side-by-side equal halves:
backup label wrapped or clipped at 320–430 px panel widths; `1.8fr / 1fr`
fits one line at 900 and wraps cleanly to two lines at 390 with no
truncation. Stacking the pair vertically: less table-like and taller.

**Evidence:** 900 px connected: pair 413 px (264/147 px), backup 264×32 px
on one line, `scrollWidth == clientWidth`; text `Backup (current full flash
image) · 4 MB`. No selection: `Backup (current full flash image)`, size
span hidden, no `MB` anywhere on the button. 390 px: backup 212×40 px, no
horizontal overflow. Backup confirm in mock flow: `Back up the full 4 MB
flash? This is one continuous read; …`. Selftest checks both label states
and that the pair sits in the Select Firmware Image block.

### 3. Connect + Mock embedded in Connected devices; no separate Mode row

**Feedback:** embed "Connect + identify device" into the Connected devices /
no-device empty space; put Mock near it; remove the whole separate Mode row.
Keep the download-mode preheader text and move the `(?)` help button into
that preheader.

**Decision / change:** Removed `.mode-row`. `#connectBtn` and `#mockBtn`
(plus the `MOCK — simulated…` pill) now sit in a `.connect-row` at the top
of the Connected devices board body, directly above the empty message /
device table. The `(?)` transport help button is inside `#connectPrep`.
The preheader keeps the Download mode text in Real mode; in Mock mode it
shows a matching mock-mode one-liner (same box, same help button) instead
of an empty bar. `applyMode` toggles `.is-mock` + `#prepMock` instead of
hiding the whole preheader.

**Rejected alternatives:** leaving a one-button Mode row: still a separate
row. Hiding the preheader in mock: hid the `(?)` help too.

**Evidence:** selftest: Connect + Mock share the `.board-block` with
`#devEmpty`, no `.mode-row`, help inside `#connectPrep`. Mock flow: prepare
bar shows "Mock mode: simulated Feather, no hardware…" and the help is
still present.

### 4. Identity and Record are the first two session cards

**Feedback:** Identity and Record must be the first two cards (or last two)
so the Hardware Build grouping/layout flips cleanly and consistently,
including when hardware is selected.

**Decision / change:** Session DOM order is now Identity →
Record → Hardware build (`.session-fields` → `.session-record` →
`.hardware-stack`). Grid columns: Identity `.9fr`, Record `1fr`, Hardware
build `1.35fr` (min 205/215/320 px). At ≤860 px Identity and Record share
the first row and Hardware build spans the full row below; at ≤660 px all
three stack in the same order. This order is fixed and does not change
when components are ticked.

**Rejected alternatives:** Hardware build first and Identity+Record last:
the wide table then pushes the two text cards to the narrow side and the
selected-hardware summary sits far from Canonical/Alias. Putting Hardware
build in the middle (round 1): Identity and Record were split by it.

**Evidence:** computed order at 900 and 390 is
`session-fields/session-record/hardware-stack`; selftest asserts it; 900
columns 233 / 259 / 350 px; selected state (HW-5483+6413) keeps the same
order and rows.

### 5. Monitor: "Data Rate", min-content sizing, one working Test select

**Feedback:** label the rate field "Data Rate" (drop "Sample polling rate
(Hz)"); use min-content plus padding for variable label/field sizing so
labels and fields size to content without overlap or truncation; apply the
same sizing logic to all list items/rows; make the Test control a real
working dropdown — one interactive Test select, not a static value or
duplicate.

**Decision / change:** Field label is "Data Rate" (help text still explains
Hz / discrepancy flag); helper line now reads "Data rate: expected 80 Hz ·
measured — Hz". `.monitor-fields` is a wrapping flex row; each `.field` is
a grid with `min-content` label column + 64 px numeric input + gap/padding;
the Test field spans the row with `min-content` label + `minmax(180px,
280px)` select. Identity and Record lists use the same logic: each list is
a grid `min-content minmax(0, 1fr)` with labels as `display: contents`, so
the label column sizes to the longest label plus padding, inputs align, and
no label wraps or clips. The Test control is a single native `<select
id="m-test">` (one in the whole document); changing it sets Duration to 60
(M-02) or 10 (M-03). No static duplicate exists.

**Rejected alternatives:** fixed `--label-w: 148px`: wasted space on short
labels and clipped longer ones at narrow widths. Two-column grid for all
monitor fields: forced "Data Rate" onto a lonely third row at 900 px;
wrapping flex keeps all four fields on one row at 900 and stacks cleanly at
390. A custom dropdown: native select is keyboard/touch accessible and was
already wired to `change`.

**Evidence (900 px):** all four fields (Duration, Tube, Vent, Data Rate) on
one row at y=589; label text gaps 6 px; every label `scrollWidth ==
clientWidth`; selftest "monitor labels and fields do not overlap or
truncate". 390 px: 5 rows, same gap/overflow checks pass. Selftest: exactly
one `select#m-test` with 2 options; change sets duration 10 then back to
60.

### 6. Export / Debugging headers and output overlays

**Feedback:** same font/typography for both card headers; Copy and Clear
must be hover/focus overlays at the top-right inside the output/code block
itself (not in the card header); keep them reachable on touch.

**Decision / change:** Both `summary` headers use the same explicit type:
`--font-sans`, 14 px, weight 600, line-height 1.25, letter-spacing 0; the
`.panel-title` inherits it. Copy (Export) and Copy + Clear (Debugging) were
removed from `<summary>` and placed in `.output-wrap` containers that wrap
`#exportBuildPreview` and `#log` respectively, positioned absolute
top-right inside the output block. `.output-tools` is `opacity: 0` until
`.output-wrap:hover` or `:focus-within` (keyboard focus reveals them);
`@media (hover: none)` sets `opacity: 1` so touch devices see them. The
build preview reserves right padding for the overlay; the log does not
(round-1-style 104 px reserved padding squeezed log lines to ~190 px at
900 px — removing it restored full-width log lines; the overlay only covers
the first line's right end while hovered/focused).

**Rejected alternatives:** keeping buttons in the header: not "inside the
output block" and duplicated title-row height. Always-visible buttons
inside the block: clutter and covered log text permanently. Reserving log
right padding on hover: would reflow lines on every hover.

**Evidence:** computed header typography Export vs Debugging: both
`font-family -apple-system…`, `14px`, `600`, `letter-spacing normal`.
Overlay geometry at 900: Copy inside `#exportBuildPreview` wrap at top
right (44×22 px); Copy/Clear inside `#log` wrap; neither has a `summary`
ancestor. Hover opacity after transition = 1 for both; away = 0; focus
makes them visible via `:focus-within` (selftest DOM/content checks; touch
media emulation was not available in the cloud browser — see unverified).

### 7. Topbar pin, mobile section chevrons, appearance auto-collapse, sidebar

**Feedback:** consider pinning the topbar; add chevron section arrows for
mobile/touch navigation; auto-collapse the appearance drawer. Push back on
evidence if bad. Evaluate the absence of a sidebar and recommend with
evidence.

**Decision / change (accepted, with measured cost):**

- **Pinned topbar — yes, sticky.** Real content is now taller on mobile
  (idle 1808 px, flashed 2275 px at 390 px) so scrolling back to the theme
  control or nav costs multiple swipes. A 40 px desktop / 77 px mobile-with-
  nav sticky bar is ~4–9% of the viewport and keeps the nav in reach. At
  900×900 idle the whole page still fits (`scrollHeight = 900`), so pinning
  costs nothing there; after flash the page is 1062 px and the sticky bar
  stays at `top: 0` while scrolling (measured at scrollY 162). Panels get
  `scroll-margin-top` so nav jumps do not land under the bar.
- **Chevron section nav — mobile only (≤660 px).** ‹ › buttons + current
  section label in the sticky header; next/prev opens the target `<details>`
  and scrolls it into view; scroll position syncs the label. Verified at
  390 px: Firmware → next → Session (label "Session", section top 96 px
  under the 77 px bar, `scrollY 369`) → prev → Firmware (`scrollY 0`).
  Hidden at 900 px (`display: none`) where all five card headers already fit
  on one screen.
- **Appearance auto-collapse — yes.** Round 1 had already removed the old
  theme drawer and used a 4-icon inline pill. Round 2 turns it into a single
  round toggle that opens the four options in a popover and auto-collapses
  after a pick, on outside click, and on Escape. Verified: starts hidden with
  `aria-expanded="false"`; opens; picking Dark applies and closes; restore
  Auto closes; selftest covers the same.
- **Sidebar absence — recommend keeping it absent.** Evidence at 900×900
  idle: all five cards (Firmware, Session, Monitor, Export, Debugging) are
  visible on one screen with page height 900 px = viewport; a rail would
  add 44 px of width cost and a second set of five labels that duplicate the
  card headers, without reducing scroll. On mobile, the long page is handled
  by the sticky chevron nav instead. Revisit only if the panel count grows
  beyond one screen or the idle page stops fitting at half-screen.

**Rejected alternatives:** sticky bar on desktop only: mobile is where the
scroll problem is. Chevron nav on desktop: hidden content / overlapping the
topbar for no gain when all headers fit. Keeping the 4-icon theme pill:
still fine, but the collapsed popover is smaller and matches the
"auto-collapse" request. Adding a sidebar for navigation: measured cost
above.

---

## Validation snapshot — round 2

- `node --check app.js`: exit 0.
- `?selftest=1`: **70 PASS / 0 FAIL** (`SELFTEST PASS`), run at 900 px
  viewport against the working tree. Covers: one Test select, Data Rate
  label + min-content no-overlap, picker = A1/A2/A3 only, backup label with
  and without hardware, grouped pair in Select Firmware Image, Connect +
  Mock inside Connected devices, no `.mode-row`, prep help, Identity/Record
  order, copy/clear inside output blocks, matching header typography,
  sticky topbar, mobile nav presence, appearance auto-collapse, hardware
  names full + hidden scrollbar, plus all prior flash/CSV/confirm tests.
- Mock flow at 900×900: Mock → Connect (identify ESP32-S3 mock) → merged
  `.bin` (131,072 bytes) → Flash → in-page `Flash firmware?` → Confirm →
  "Flash complete — boot banner seen…"; native `window.confirm` calls: 0.
  Backup opens in-page `Back up full flash?` with "Back up the full 4 MB
  flash?" and cancels cleanly.
- Overflow: 900×900 idle `scrollWidth 900 = clientWidth 900`; after flash
  with page scrollbar 885 = 885; 390 px 375 = 375 idle and flashed. Export
  at 900 after flash is 320 px wide: body 303 px, preview 49 px (2 lines),
  actions one row — round-1 pushback still holds. Monitor chart ~521 px.
- Hardware table: 900 wrap 348/348, 390 wrap 347/347; all names full.
- Screenshots refreshed in `docs/ui-review-alt/`:
  `desktop-900-{idle,connected,confirm,flashed,selftest}.png` and
  `mobile-390-{idle,confirm,flashed}.png`.

## Unverified / open

- Touch copy/clear overlay visibility: `@media (hover: none)` is in CSS,
  but the cloud browser could not emulate `hover: none`; confirm on a real
  touch device. Keyboard focus visibility is covered by `:focus-within`.
- Real hardware flash/backup and real CDC measurement were not exercised
  (board disconnected); all mock checks only.
- Full BOM ownership was verified against the repo mirror
  `build-components.json` (source `custom-controller/BOM-2026-11-28.md`);
  the custom-controller repo itself was not modified or re-read in this
  pass.

---

## Round 3 — owned-parts correction, transport, verdict gates, export (this pass)

Branch `ui/device-confirm-stack-alt`; code commits `fca50de` and `06ce448`
(docs + screenshots follow in a third commit on the same branch). Preview URL
unchanged: https://ui-device-confirm-stack-alt.toiki-web.pages.dev. Preview
only — no merge, no PR, no production change. Rounds 1 and 2 above are kept
intact.

### A. BOM / picker — six owned testable parts (supersedes round 2's three)

**Feedback:** Kai's owned testable list: Feather 5483, BMP585 6413, STEMMA QT
encoder 5880, tilt LSM6DSOW 6573, 5-port hub 5625, battery 258. Knobs and
cables are accessories, not stack components. Sensirion stays in
`docs/alternatives.md` only.

**Correction to round 2:** round 2 removed the tilt sensors as "phase-2, not
owned". Kai now confirms the owned tilt part is the **LSM6DSOW (Adafruit
6573)**, and that the **5-port hub (Adafruit 5625)** and **battery (Adafruit
258)** are owned too. The two never-bought phase-2 IMUs (Adafruit 4503,
4692) and Sensirion SDP3x stay out of the picker and in the deferred table in
`docs/alternatives.md`, which now notes that 6573 is the owned tilt part.

**Decision / change:** `build-components.json` and the JS fallback hold six
parts. Product names were checked against the Adafruit product pages for the
given IDs; the custom-controller BOM file could not be re-read from this
repo (404 / not public), so BOM ids A4–A6 are assigned in list order and the
name/role mapping is documented here rather than claimed as read from the
BOM:

| BOM id | Name in picker | Model | Role | Notes |
|---|---|---|---|---|
| A1 | ESP32-S3 TFT Feather | Adafruit 5483 | mcu | `flash_mb: 4` (backup label) |
| A2 | BMP585 | Adafruit 6413 | sensor | pressure sensor |
| A3 | STEMMA QT encoder | Adafruit 5880 | encoder | |
| A4 | LSM6DSOW tilt IMU | Adafruit 6573 | imu | owned tilt IMU |
| A5 | 5-port hub | Adafruit 5625 | hub | Qwiic / STEMMA QT 5-port hub |
| A6 | LiPo battery 1200mAh | Adafruit 258 | power | 3.7 V 1200 mAh LiPo |

Names are kept ≤ 20 characters so the component table fits the Hardware
build column at 900 px with full names and no horizontal scroll. Knobs and
cables are not rows (there is also no row for them in the table).

**Rejected alternatives:** putting accessories in the picker with a separate
"accessory" role: they are not stack components. Showing the full marketing
names ("Adafruit Qwiic / Stemma QT 5 Port Hub"): longest-name min-width no
longer fits the column at 900 px; model column already carries "Adafruit
5625".

**Evidence (900×900):** wrap 342/342 px, wrap height 158/158 px (all six rows
visible; max-height raised 148 → 170 px), name cells 183/183 px each, name
ch 22 / model ch 15. At 390 px: wrap 347/347, names 185/185 px each. Selftest
asserts ids `A1..A6`, model string `Adafruit 5483|6413|5880|6573|5625|258`,
no `4503/4692/SDP3/Sensirion`, no `knob/cable` row.

### B. Transport and Endpoint in Session + export

**Feedback:** add a Transport select with exactly USB serial, BLE MIDI,
Wi-Fi LAN RTP, Mock; Endpoint shown/enabled when relevant; include both in
the session CSV; keep them consistent across session ID, export and mock
flow; update CSV schema docs.

**Decision / change:** Identity card now has `Transport` (`#s-transport`,
exactly the four options in that order) and `Endpoint` (`#s-endpoint`).
Endpoint is always visible; placeholder and help change per transport
(USB serial: port string, falls back to the Port field; BLE MIDI: device
name/address; Wi-Fi LAN RTP: `host:port`; Mock: locked to `mock`, read-only).
Choosing Mock in the select switches the page to Mock mode; choosing any
other transport while in Mock mode switches back to Real mode. `applyMode`
forces Transport `Mock` + Endpoint `mock` in Mock mode and restores USB
serial on leaving; saved Mock transport/endpoint are ignored in Real mode on
reload, like saved mock host/port. Session record line shows session id,
`.csv`, `.json`, transport and endpoint; mock files keep the `-mock` suffix.

CSV schema **v3, 24 columns** (was v2, 21):
`schema,session_date,run_id,host,transport,endpoint,commit,pio,platform,unreported,stop,test_id,…,components`.
`validateCsv` checks transport against the four allowed values and requires
endpoint, host, commit, pio, platform and non-code components. JSON session
adds `transport`, `endpoint`, `unreported_fields`, `csv_file`, `json_file`
and `session.files`. README, export help text and `docs/decisions.md` are
updated. BLE MIDI and Wi-Fi LAN RTP are **recorded identity fields only** —
there is no BLE or RTP send/receive code in this page.

**Rejected alternatives:** encoding transport into the session id/filename:
would break the established `date_time_suffix[-mock]` naming and the
legacy/CFG mapping for no gain; the transport is a CSV/JSON column and is
shown in the Session record. Blocking export on an empty endpoint: recorded
as `unreported` instead (see C).

**Evidence:** selftest: options string `USB serial|BLE MIDI|Wi-Fi LAN
RTP|Mock`; switching to BLE MIDI leaves mock mode, clears `-mock` from file
names, enables endpoint; Wi-Fi placeholder `host:port`; back to Mock gives
read-only `mock`, `-mock.csv` / `-mock.json`. Mock flow CSV row meta: host
`mock`, transport `Mock`, endpoint `mock`; JSON `transport: Mock`, `endpoint:
mock`, `csv_file`/`json_file` `2026-12-25_0101_347a-mock.{csv,json}`.

### C. Verdict gates and unreported identity

**Feedback:** never PASS when measured sample rate differs from expected by
> 10% or the actual run is shorter than the selected protocol duration; show
FAIL/INVALID with the reason in UI and export. Empty Commit, PlatformIO
core/toolchain or firmware version must block Ready or carry an explicit
"unreported" flag. Add selftest cases.

**Decision / change (gates):** new `judgeMeasurement()` returns `{ verdict,
reasons }`; `verdictFor()` wraps it. A run FAILs when:
- expected rate is set and |measured − expected| / expected > 10% →`rate:
  measured X Hz vs expected Y Hz (±Z%, over the 10% limit)`;
- covered run duration < selected protocol duration → `duration: measured X
  s, shorter than the selected Y s`. Covered duration = last timestamp − first
  timestamp + one sample interval, so a full 60 s mock run (3000 rows at
  50 Hz) is 60.0 s, while 59 s (2950 rows) and 50 s (83% of 60 s) both FAIL.
  The old 80% duration shortcut is removed.
- trace has no usable samples, or the M-02/M-03 limits fail (now also with
  reasons).

Reasons are shown under Monitor as a `Verdict reason` row (`#mVerdictReason`,
hidden on PASS), in the log line, in the CSV as `stop.verdict_reason`, and
in the JSON as `verdict_reason` per stop. Verdict value is `fail` (Kai's
choice was FAIL or INVALID; FAIL with a reason is used everywhere for
simplicity). The mock trace runs at 50 Hz, so a passing mock run sets Data
Rate to 50; expected 80 shows the rate gate failing. README and
`docs/decisions.md` document this.

**Decision / change (unreported):** chose the **explicit unreported flag**
over blocking the Ready state. Blocking would block export forever because
`fw_version` stays `unreported` until the firmware answers `hello` (FW-08).
Empty commit, pio, platform, fw_version, host or endpoint are written as
`unreported` (commit is no longer `nocommit`), listed in the CSV
`unreported` column and JSON `unreported` / `unreported_fields`, shown as an
orange `Unreported: …` line in Session, and named in the export Ready hint
(`Ready: every export file carries the session identity. Unreported fields
marked: …`). Export stays allowed and the flag travels with the session.

**Rejected alternatives:** blocking export until all identity fields are
filled (permanently blocked on firmware version); silently keeping empty
strings/`nocommit` (the reported problem); INVALID as a separate verdict
value (extra state with no consumer; FAIL + reason is enough); keeping 80%
tolerance (Kai asked for shorter than the selected duration).

**Evidence:** deployed selftest 80 PASS / 0 FAIL including: rate 50 vs 50
passes; 50 vs 80 FAILs with rate reason; 50 vs 45 FAILs (+11.1%); 50 s of
selected 60 s FAILs; 59 s of 60 FAILs; gate FAIL reason appears in CSV
`stop.verdict_reason`; commit/pio/platform empty → `unreported` flag with
visible note; filled + fw unreported → flag is exactly `fw_version`. Live
mock flow: M-02 stopped at 1.6 s with expected 50 → FAIL, reason `duration:
measured 1.6 s, shorter than the selected 60 s`; M-03 (10 s) expected 50 →
PASS (`expected 50.0 Hz, actual 50.0 Hz (+0.0%)`); M-02 stopped at 1.5 s
with expected 80 → FAIL, reason `rate: measured 50.0 Hz vs expected 80.0 Hz
(-37.5%, over the 10% limit); duration: measured 1.5 s, shorter than the
selected 60 s`. CSV/JSON carried all three stops with the same verdicts and
reasons.

### D. Export and copy details

**Feedback:** components as names + models (never `A1;A2` alone); log the
JSON filename in the session/export record; copy button labels name the
payload; keep copy overlays inside the output block and matching Export /
Debugging header typography.

**Decision / change:** `components` in CSV, JSON and the Export preview now
reads `ESP32-S3 TFT Feather (Adafruit 5483); BMP585 (Adafruit 6413)`
(sorted by model number, joined with `; `); internal ids are still used for
the canonical stack id and legacy CFG loading. `sessionJsonName()` is the
CSV name with `.json`; the JSON payload has `json_file`, `csv_file`,
`session.files`, the Session record shows `File: …csv · JSON: …json`, and
the log line is `Exported <name>.json (JSON session record).`. Copy buttons
are labelled **Copy CSV** (Export) and **Copy log** (Debugging); this UI has
no JSON copy button (JSON is a download menu item) — add `Copy JSON` as a
follow-up only if wanted. Overlays remain absolute at top-right inside
`.output-wrap` (export preview / log), hidden until hover or `:focus-within`
(visible on `hover: none`), never in `<summary>`; Export and Debugging
header typography is identical. Export preview right padding was reduced
from 86 px reserved to normal padding: with the wider `Copy CSV` label and
longer human-readable component names, reserving space made the preview 5
lines (82 px); without it the preview is 3 lines (65 px) at 900 px with two
parts selected. The overlay now covers only the right end of the first line
while hovered/focused, the same rule as the log.

**Rejected alternatives:** keeping the 86 px reserve (cost 17 px height at
900 px and more at narrow widths); annotating ids next to names (noise; the
stack id line already shows the canonical HW id).

**Evidence (900 px, two parts selected):** Export panel 320 px, preview
65 px, actions one row (tops 847/851), no overflow; labels `Copy CSV` /
`Copy log`, aria labels `Copy session CSV` / `Copy log`; both inside their
`.output-wrap`, no `summary` ancestor; hover export → tools opacity 1
(log 0), hover log → log tools 1 (export 0), away → 0; header computed styles
identical (`-apple-system…|14px|600|normal`). CSV download captured in the
mock flow: 24 columns, 60 rows, components human-readable, `stop.verdict`
rows `fail/pass/fail` and `stop.verdict_reason` rows carried the same reasons.

### E. UI remaining items — verified against the branch

| Item | State / check | Evidence |
|---|---|---|
| Monitor alignment, Data Rate label, min-content + padding | Done (round 2); re-verified | 900: 2 rows (Test; Duration/Tube/Vent/Data Rate), no label overlap/truncation; 390: 5 rows, same checks pass; selftest covers min-content grid + one Test select |
| `(?)` helper for Notes | Added for Operator note | `.operator-note .help[data-help]` present (hover/focus/click help pattern); Monitor notes keep `#measureNotesHelp` |
| Hardware table: min width, hidden scrollbar, no truncation | Done; 6 parts fit | 900 wrap 342/342, 390 wrap 347/347, all six names full (183/183 at 900, 185/185 at 390), height 158 = 6 rows, `overflow-x: auto`, `scrollbar-width: none` |
| Search box sizing | Done | 900: box 327 px wide, right 866 ≤ row right 865 within column, height 26 px = row 26 px; 390: 332 px wide, height 26 px = row 26 px, inside column |
| Connected devices + Firmware image as columns / stacked | Done | 900: grid 422.5 + 422.5 px, both board heads same y; 390: one column 347 px; Flash/Backup pair stays inside Select Firmware Image (selftest) |
| Connect + Mock embedded, no Mode row | Done | selftest: both in same `.board-block` as `#devEmpty`, no `.mode-row`; Mock pill visible |
| Identity → Record → Hardware build | Done | DOM order `session-fields/session-record/hardware-stack` at 900 and 390; selftest asserts; first two cards stay first |
| Topbar pinned + mobile chevrons + appearance auto-collapse | Kept; re-verified | sticky topbar (`top 0` at scrollY 400), height 40 at 900 / 77 with nav at 390; 390: Firmware → next → Session (label `Session`, `scrollY 369`, session top 96 under 77 px bar) → prev → Firmware (`scrollY 0`); appearance opens, closes on pick, ends hidden with theme restored |

**Pushback / notes with evidence:**
- At 900×900 the **idle** page is now 947 px tall (was 900 in round 2). The
  extra rows are the Transport/Endpoint fields and the Unreported note; it
  still has no horizontal overflow (`scrollWidth 885 = clientWidth 885`).
  The sticky topbar and multi-item layout were not reverted: they still
  measure fine, and the growth is content, not layout waste.
- Export stays ~320 px at 900 (round-1 pushback unchanged): panel 320 px,
  bottom grid 543.36 / 319.64 px, actions one row. Preview is 65 px (3 lines)
  with two parts selected because component names are longer; still no wrap
  of actions.
- Mobile idle height grew 1808 → 2054 px (Transport/Endpoint + Unreported
  note + taller picker); chevrons keep navigation one tap; no horizontal
  overflow at 390 (`375/375` idle, confirm, flashed).
- Sidebar remains absent (round-2 evidence still holds for the five cards).

### F. Unchanged (re-verified)

- In-page confirm only: mock flash confirm text appears in `#confirmPanel`,
  Confirm click completes flash; 0 native dialogs fired during the flow.
- Shared device stays one row: flash/backup release only the loader; measure
  uses the shared row; × is the only full release.
- Canonical stack id: A1 only → `HW-5483`; A1+A2 → `HW-5483+6413` (selftest
  legacy CFG-001 still loads `A1;A2` + alias and canonical `HW-5483+6413`).
- Selftest PASS, mock flow, plain design tokens (no Tailwind CDN, no React,
  no shadcn); existing Pages workflow only.

### G. Validation snapshot — round 3

- `node --check app.js`: exit 0.
- Selftest on deployed preview (cache disabled): **SELFTEST PASS, 80 PASS /
  0 FAIL** at 900 px (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`).
  The local-tree selftest browser run was blocked after the local preview
  sign-in was lost mid-pass; the deployed files were confirmed byte-identical
  to the local tree by sha256 for `app.js`, `index.html`, `styles.css` and
  `build-components.json`, and the deployed preview is built from the pushed
  branch commit.
- Mock end-to-end at 900×900 on the deployed preview: Mock/transport Mock →
  Connect (ESP32-S3 mock, MAC 24:6F:28:AA:BB:CC) → merged `.bin` (131,072
  bytes) → Flash → in-page confirm → "Flash complete — boot banner seen…" →
  M-02 stopped early (FAIL, duration reason) → M-03 10 s at expected 50
  (PASS) → M-02 expected 80 (FAIL, rate + duration reasons) → CSV download
  (24 columns, 60 rows, human-readable components, `Mock`/`mock`, unreported
  `commit;fw_version`, verdict + reason rows) → JSON download (`schema 3`,
  `csv_file`/`json_file`, same identity and verdict reasons).
- Overflow: 900 idle 885/885 (height 947), post-flow 885/885 (height 1161
  without measurements; 1278 with metrics from the earlier run); 390 idle
  375/375 (height 2054), confirm 375/375 (height 2670), flashed 375/375
  (height 2521).
- Screenshots refreshed in `docs/ui-review-alt/` from the deployed build:
  `desktop-900-{idle,connected,confirm,flashed,selftest}.png`,
  `mobile-390-{idle,confirm,flashed}.png` (mobile full-page shots taken at
  scrollY 0 so the sticky topbar appears once).

### H. Unverified / open — round 3

- Touch (`hover: none`) copy/clear overlay visibility: CSS rule present, but
  the cloud browser could not emulate `hover: none`; confirm on a real touch
  device. Keyboard focus reveals the overlays via `:focus-within`.
- Real hardware flash/backup and real CDC measurement were not exercised
  (board disconnected); all flow checks are mock.
- BLE MIDI and Wi-Fi LAN RTP: no transport code exists; only identity +
  export fields were tested. Endpoint formats (device name, `host:port`) are
  placeholders until the firmware-side protocol is decided.
- BOM ownership/names: `custom-controller/BOM-2026-11-28.md` could not be
  fetched from GitHub in this pass (404 / not public). Product names and
  functions for Adafruit 5483/6413/5880/6573/5625/258 were checked on the
  Adafruit product pages; BOM ids A4–A6 are assigned in list order and
  should be corrected if the real BOM uses different ids.
- Duration gate on real hardware: covered duration = timestamp span + one
  median sample interval; a real 60 s run with clock jitter below one sample
  interval passes, anything shorter fails. Not exercised on hardware.
- README's older "mode toggle" wording was left as-is where it still
  describes the Mock button; no other docs were changed beyond the CSV /
  BOM / gate notes listed above.
