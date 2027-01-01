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
---

## Round 4 — 2026-12-27 (Kai's review of the round-3 preview, pass 4)

Branch `ui/device-confirm-stack-alt`, base head before this round `f10d5ca`.
Preview only; `main`, production and `ui/device-confirm-stack` were not touched.
Code commit `420a54d` (app.js, index.html, styles.css); docs + screenshots +
the 8 px session container-threshold tweak follow in the docs commit.

### A. M-02 and M-03 durations — answer from the files (no change)

Kai asked whether M-02 and M-03 being populated at 60 s for rest null and
gentle breath was deliberate or should be revisited. **The files do not
populate both at 60 s; the split is deliberate and stays unchanged.**

- `index.html`: the Test options are `M-02 · at-rest null (60 s)` and
  `M-03 · gentle breath (~10 s)`; Duration defaults to 60.
- `app.js` `#m-test` change handler: sets Duration to `60` for M-02 and `10`
  for M-03. The selftest checks 10 after choosing M-03 and 60 after choosing
  M-02.
- Selftest fixtures: `mockTrace("M-02", 60, 150, 0)` and
  `mockTrace("M-03", 10, 150, 0)`. `mockTrace(test, durationS, …)` generates
  `durationS × 50 Hz` rows; the gentle-breath waveform is defined for the
  first 7 s (3 s rest, 1 s ramp to 8 hPa, 2 s hold, 1 s release) and rests
  after that.
- `docs/decisions.md`: the duration gate compares the covered run length with
  "the selected protocol duration", not a hard-coded number.
- `README.md` said "M-02 (60 s simulated) → M-03" without a duration for
  M-03; that wording is the only thing that could read as "both 60 s". It now
  says "M-03 (10 s simulated)".
- Deployed preview check: selecting `M-03` gives Duration `10`; selecting
  `M-02` gives `60` (measured on the alias, 2026-12-27).
- Duration is an editable field (min 2, max 300 s). A hand-typed 60 s M-03 run
  is allowed and would cover the 7 s breath once and then rest; it is not the
  default and not a bug. If Kai saw 60 in Duration right after picking M-03,
  the steps and browser are needed to reproduce it — the deployed page and the
  selftest both show 10.

### B. Unreported warning control

**Feedback:** turn the "unreported" flag into a warning-style hover control
like `(?)`: amber warning icon plus the long explanation in a tooltip, beside
the Record heading, visible before the note; keep amber and keep export
allowed.

**Decision / change:** the `<p class="unreported-note">` line under the Record
fields is gone. `#unreportedNote` is now a 20×20 `<button class="help
warn-help">` with an inline triangle-exclamation SVG in the uppercase Record
`h3`, before Build alias and Operator note. It uses the same hover/focus/click
help popover as `(?)` (`initHelpPopover` matches `.help, [data-help]`), so it
works on mouse hover, keyboard focus and tap. `updateUnreportedNote()` sets
`data-help` to `Unreported: <fields>. Empty fields are written as unreported
and listed in the CSV unreported column and the JSON unreported_fields list.
Export stays allowed and the flag travels with the session. Firmware version
stays unreported until the firmware answers hello (FW-08).` It hides only
when no field is unreported (normally it stays visible on `fw_version`).
Colours: `color: var(--warn)`, `background: var(--warn-bg)`, `border-color:
var(--warn-border)`; hover/focus use `--warn-text`/`--warn`. Export rules are
unchanged (never blocked by unreported fields); the Ready hint still lists
the unreported fields.

**Rejected alternatives:** keeping the orange text paragraph (it sits after
the fields and takes a whole column of height); a banner notice (too loud for
a field that is expected until FW-08); blocking export on unreported fields
(still blocks forever on `fw_version`).

**Evidence:** selftest: `#unreportedNote` is a `BUTTON` with `warn-help`, has
an SVG, sits inside the Record `h3` / `#recordFields`, is not inside
`.operator-note`, its computed colour equals `var(--warn)`, no
`.unreported-note` element exists, export button is enabled with empty
commit/pio/platform; `data-help` lists `commit`, `pio`, `platform`,
`fw_version` when empty and only `fw_version` when filled. Measured at 900:
icon 20×20 at x=709.9, y=401.1 (Record heading row); hover popover 340×144.9
at x=542, y=97, not clipped. At 390: icon at x=76.9, y=1102.1 beside the
Record heading.

### C. Identity column minimum width and two-line fallback

**Feedback:** the Identity column shrinks too much. Compute a minimum column
width for the identity value column from the longest field label and an
estimated longest field value (character estimate in ch, or one-time
measurement). Longest label set is static; value estimates need a sensible
fallback. Below that floor, drop each field to two lines: label on one line,
value on the next. Take the max of label-set width and value-set width as the
column floor before the two sub-columns become row groups.

**Decision / change:** `fieldFloor(labels, estimates, extras)` measures label
text once with canvas text metrics at the 12 px label font (`+8 px` label
allowance), and estimates values as `character estimate × measured 1ch` at
the 12.5 px field font (`+14 px` input padding/border). Fallbacks: `ch` = 7 px
if canvas measurement is unavailable; any label without an estimate uses 16
characters. Identity labels are the static set `Date, Host, Port, Transport,
Endpoint, Commit, PlatformIO core, espressif32 platform` with value estimates
10/10/16/12/16/7/6/6 characters. `floor = ceil(max(label set, value set))`
= `142 px` (value set 16 ch × 8.0 px + 14 px); label set is 131 px. The
value column is `minmax(var(--field-floor), 1fr)` in the two-column layout.
When the card width is below `label + 8 px gap + floor` (281 px for Identity)
`layoutFields()` adds `is-stacked`, which makes each field a row group:
label on its own line, value below (`label { display: grid }`). A
`ResizeObserver` on the session grid plus window resize re-evaluates it.

Record uses the same helper with its two labels; `Operator note` carries an
inline `(?)` button, so it gets a static `+26 px` label allowance. Record
floor = 158 px (18 ch Build alias / 16 ch Operator note), two-column need =
`110 + 8 + 158 = 276 px`.

**Rejected alternatives:** measuring the live value of each field (layout would
jump while typing, and empty fields have no value to measure); a fixed pixel
label column (wastes space on short labels, clips long ones); CSS-only `ch`
floors (a container query cannot use a custom property in its condition, so
the stacked switch is done with a ResizeObserver); using the full
placeholder lengths as estimates (the 36-character endpoint placeholder
would force a ~290 px value column and push Identity to a full row at 900).

**Evidence (deployed alias, Chromium headless):**
- 1240: Identity 424.8 px, two columns 127 + 289.8, not stacked; Record
  314 px, 110 + 196, not stacked; no label overflow, inputs inside card.
- 900 (overlay-scrollbar layout, client 900): Identity 297 px, two columns
  127 + 162, not stacked, all labels single line, no label/input overlap;
  Record 235 px → **stacked** (two-line fields, inputs 235 px wide) because
  235 < 276. This is the floor rule working, not a regression: the Identity
  column keeps its two sub-columns at 900, Record drops to row groups.
- 885 viewport (same as 900 with a 15 px classic scrollbar): session 3
  columns 302.3 / 289.7 / 235, Identity 289.7 ≥ 281 → still two columns, no
  overflow (`scrollWidth 885 = clientWidth 885`). At 878 it collapses to 2
  columns (`hardware identity` / `hardware record`), Identity 415 px.
- 760: session 2 columns 356 / 356, both cards two-column (Identity 127 +
  221, Record 110 + 238). 700: 326 / 326, Identity 127 + 191, Record
  110 + 208. 390: 1 column, Identity 364 px (127 + 229), Record 364 px
  (110 + 246), both two-column.
- Selftest: floor equals `max(label, value)`, label ≥ measured longest label
  text, `--field-floor` set on both cards, `fieldsStacked(120)` true,
  `fieldsStacked(needed)` and `fieldsStacked(2000)` false, `.is-stacked
  label` rule present.
- Pushback: a placeholder longer than a field's estimate still clips inside
  the input (for example the 36-character Endpoint placeholder at 900 shows
  `e.g. /dev/cu.usbmodem…` in a 162 px input). The floor is computed from
  value estimates, not placeholders; raise the Endpoint estimate if Kai wants
  the whole placeholder visible at 900, which would cost Identity width.

### D. Hardware build chips

**Feedback:** each selected component is a clearable chip below the picker;
clicking × clears that one component; hover shows manufacturer and SKU (title
is fine; add a touch-friendly way if cheap); keep search and checkboxes.

**Decision / change:** `refreshBuildPreview()` now renders `.build-chip`
elements inside `#selectedComponents` (below the table and Clear all, same
`.selected-line`): component name, Adafruit model, and a real `<button
class="chip-x">×</button>` with `aria-label="Remove <name>"`. `removeComponent
(id)` unchecks just that part, re-renders the picker, preview, export state
and saved session. Each chip's `title` is `<name> — manufacturer Adafruit,
SKU <sku> (<part>)`. Touch-friendly: the chip text itself shows the
manufacturer + SKU (`Adafruit 5483`) without a hover, and `.chip-x` grows to
30×30 under `pointer: coarse`. Table search, checkboxes, row-click toggle and
`Clear all ×` are unchanged.

**Rejected alternatives:** text-only selected line (no per-part clear);
chips with name only (manufacturer would need hover on touch); a custom
popover per chip (native title is enough for desktop, the visible model
covers touch).

**Evidence:** selftest: 3 chips after selecting A1/A2/A3; chip titles match
`manufacturer Adafruit, SKU \d+`; clicking the BMP585 × leaves `A1;A3` and
canonical `HW-5483+5880`; chips stay after the table wrapper, search +
6 checkboxes remain. 900 mock flow: 3 chips 238/232/160 px wide, right edges
257/251/179 inside the 310 px Hardware card. 390: same chip widths inside the
364 px card; page `scrollWidth 390 = clientWidth 390`.

### E. Hardware table sizing

**Feedback:** give the table a fixed max-height from available box space with
`overflow-y: auto` so the scrollbar shows when not all entries fit; it
currently hides entries with no scrollbar. No horizontal scroll now.

**Decision / change:** `.component-table-wrap` keeps a fixed
`max-height: 132px` (five 26 px rows) with `overflow-y: auto`; the hidden-
scrollbar rules (`scrollbar-width: none`, `::-webkit-scrollbar { display:
none }`) are removed and replaced by a visible thin scrollbar
(`scrollbar-width: thin`, `scrollbar-color: var(--accent-dim) var(--surface2)`,
8 px webkit track/thumb). The wrapper is `tabindex="0"` with
`role="group"` and an aria-label, so keyboard focus on the wrapper scrolls
with arrow keys, and Tab to a row checkbox scrolls that row into view. No
horizontal scrollbar is built; the table still fits the column width.

**Rejected alternatives:** hiding the scrollbar and relying on touch/wheel
(the reported bug); growing the card to show all six rows (no scrollbar and a
taller Hardware column); horizontal scroll (not asked).

**Evidence (deployed alias):** at 900 the table wrap is 310 px wide, `max-
height 132px`, `scrollHeight 158`, `clientHeight 130`, `scrollbar-width thin`,
`overflow-y auto`, no horizontal scroll, 6 rows, 5 visible at rest;
`scrollTop 0` + focus on the last checkbox scrolls the wrap (`scrollTop 28`)
and keeps that checkbox fully inside the wrap; setting `scrollTop` to the end
reaches the bottom row; `tabIndex 0`. Same numbers at 390 (wrap 364 px), 760
(356 px), 700 (326 px), 1240 (443 px). Selftest asserts the same values and
that `scrollHeight > clientHeight + 1`.

**Pushback:** 132 px means the 6th owned part is one scroll (or one Tab)
away instead of all six being visible without scrolling. If Kai prefers all
six visible, set `max-height` back to 170 px; with six parts the scrollbar
then only appears when a filter or a smaller box overflows.

### F. CSS Grid groups and container queries

**Feedback:** clean grid-based layout with CSS Grid named areas at group
level and container queries for column collapse; each group 3 columns
collapsing to 2 or 1 by container width and available space; each field wraps
or stacks by its content; no framework. References checked:
cssgridgenerator.net (form and three-column layouts), webdesignerwall
responsive column layouts, W3Bits grid generator — all plain CSS Grid ideas,
no code copied.

**Decision / change:** three `.group` wrappers are CSS containers
(`container-type: inline-size`, names `firmware`, `session`, `data`). Each
holds one `.group-grid` with `grid-template-areas` and named areas:

| Group | 3 columns (container width) | 2 columns | 1 column |
|---|---|---|---|
| `firmware` | `image devices info` ≥ 900 px | `image devices` / `info info` 660–899 px | `image` / `devices` / `info` < 660 px |
| `session` | `hardware identity record` ≥ 841 px | `hardware identity` / `hardware record` 600–840 px | `hardware` / `identity` / `record` < 600 px |
| `data` | `monitor export debug` ≥ 1000 px | `monitor export` / `monitor debug` 680–999 px | `monitor` / `export` / `debug` < 680 px |

No framework, no CDN, no build step; existing design tokens only. The old
`.session-layout`, `.bottom-grid`, `.side-stack` and `.flash-board` wrappers
are gone. `.bottom-grid` and `.side-stack` rules were removed; `.flash-board`
became per-block bordered `.board-block` cards inside `firmware-grid`.

**Rejected alternatives:** viewport media queries only (they cannot collapse
one group independently of another); flex wrappers (no named areas, no single
grid flip for Monitor/Export/Debugging); Tailwind/React/shadcn (not allowed).

**Evidence (deployed alias):** areas computed at 1240 = `image devices info`
(firmware 415/518/249), `hardware identity record` (session
443/425/314), `monitor export debug` (data 535/334/334); at 900 =
`image devices` / `info info` (387/465 + full-row info), `hardware identity
record` (310/297/235), `monitor export` / `monitor debug` (550/324); at 760
and 700 session 2 columns 356/356 and 326/326; at 390 all three groups 1
column (364 px, firmware image→devices→info, session hardware→identity→record,
data monitor→export→debug). No horizontal overflow at 1240, 900, 885, 878,
760, 700, 390 (document `scrollWidth = clientWidth` in every case). Selftest
checks the three container rules and named areas.

### G. Section order

**Feedback / change:** Firmware group: helper strip on top (`#connectPrep`:
"Steps: put the board in download mode, press Connect + identify device,
then pick a .bin and flash.", mock variant, `?`), then Select Firmware Image
(column 1), Connected Devices (column 2), Download mode info (column 3,
moved out of the top strip: "Hold BOOT, tap RESET, release BOOT. Then press
Connect + identify device and pick the USB serial port."; in Mock mode a
note says no board or download mode is needed). Session group: Hardware Build
(1), Identity (2), Record (3) — Hardware Build now precedes Identity and
Record in DOM and visual order at every width. Data group: Monitor (1),
Export (2), Debugging (3) as direct children of one grid (the `.side-stack`
wrapper is removed) so columns and rows flip together. Section nav labels and
order (Firmware, Session, Monitor, Export, Debugging) are unchanged.

**Evidence:** selftest: `#firmwareGrid` children are `area-image`,
`area-devices`, `area-info`, `#connectPrep` is outside the grid, dropzone
precedes connect button, info contains `Hold` + `<kbd>`; `#sessionGrid`
children are `hardware-stack`, `session-fields`, `session-record`;
`#dataGrid` children ids are `measure/export/logPanel`; no `.bottom-grid,
.side-stack`. 900: image 387.3 at x=19, devices 464.7 at x=416.3 (same y
112.5), info full row y=261.8; session y=401.1 hardware→identity→record;
data y=816.5 monitor left, export and debug stacked right. 390: image →
devices → info; hardware → identity → record; monitor → export → debug.

**Pushback:** at 900 the Firmware group is 2 columns (image 387 / devices 465
and the info block on a full-width strip under them) because three columns
need a ≥ 900 px container; at 1240 it is three columns (415 / 518 / 249). The
Data group is 2 columns at 900 (Monitor 550, Export/Debugging 324 each
stacked — same widths as round 3) and 3 columns at ≥ 1000 px container
(1240: 535/334/334). An idle 900×900 page is now 1090 px tall (was 947 in
round 3): the extra height is the Download mode box, the chips row and the
stacked Record fields. No horizontal overflow (900/900).

### H. Copy buttons and download underline

**Feedback:** Export and Debugging copy buttons are inconsistent. Make them
icon-only with a transparent background and a visible box so text behind is
readable; on hover the button becomes more opaque and expands to show the text
`Copy`; the click happens after that; do not write `Copy CSV`; put the wording
in the `(?)` if missing; make the download underscore obvious.

**Decision / change:** both `#copyCsvBtn` and `#copyLogBtn` are now `<button
class="btn copy-btn">` with a 14 px clipboard SVG (`svg.copy-icon`) and
`<span class="btn-label">Copy</span>`. Default: `background: transparent`,
`border: 1px solid var(--border)`, `opacity: .85`; `.btn-label` has
`max-width: 0; opacity: 0`. On `:hover` or `:focus-visible` the button goes
`opacity: 1`, `background: var(--surface)`, `border-color: var(--accent-dim)`
and the label expands to `max-width: 48px` with a 5 px gap (measured 34 px
text, button 65 px). Clicking still calls the same copy handler (CSV text /
full log text). `aria-label` keeps the payload name (`Copy session CSV`,
`Copy log`). `Copy CSV` and `Copy log` no longer appear anywhere in the page
text. Export `(?)` now starts "The clipboard icon button copies the session
CSV text to the clipboard; hover over it and it expands to show Copy.";
Debugging summary help now ends "…The clipboard icon button copies the full
log text; hover over it and it expands to show Copy." Help underlines on
Download and the other `data-help` buttons are now 2 px dashed
(`text-decoration-thickness: 2px`), with a separate `.copy-btn[data-help]
.btn-label { text-decoration: none }` so Copy itself has no underline.
Under `hover: none` the copy button keeps a light translucent background so
the box stays visible on touch.

**Rejected alternatives:** text labels `Copy CSV` / `Copy log` (the
inconsistency Kai reported, and an opaque box hides text behind it);
always-expanded `Copy` (covers the first log/preview line); removing the help
underline (the download help cue would disappear).

**Evidence (deployed alias, 900):** before hover on the Export block the
label is 0 px and the button background is `rgba(0, 0, 0, 0)` with a 1 px
border; hovering the block shows `.output-tools` (opacity 1) and the button
stays transparent with label 0 px; hovering the button gives
`opacity: 1`, opaque `var(--surface)` background, button 65 px, label 34 px,
text `Copy`; clicking logs `Copied session CSV (59 rows) to clipboard.` and
the clipboard holds 24,249 characters starting with the schema v3 header.
Download label computed style: `underline`, `2px`. Selftest asserts all of
these including the CSS rules and `(?)` wording.

### I. Empty Monitor text

**Feedback:** "No samples yet — start a measurement" is too tiny and
pointless; make it useful or remove it.

**Decision / change:** the empty chart is now drawn at true CSS pixel size
(canvas backing store = CSS size × device pixel ratio, so chart text is no
longer scaled down from the 860 px attribute), with three muted grid lines and
three readable lines: **No samples yet** (600 14 px), `Start a measurement to
plot Δp (hPa) over time.` (12 px), `M-02 at-rest null · M-03 gentle breath`
(12 px). A `ResizeObserver` on the canvas redraws it when the column width
changes. The old one-line canvas text is removed.

**Rejected alternatives:** keeping the small top-left text (scaled down and
gave no next step); a blank black canvas (no hint at all).

**Evidence:** at 900 the chart CSS box is 528×112 and the backing store is
528×112; 1240: 513×112; 760: 440×120; 700: 402×120; 390: 364×120. Selftest
checks the hint strings and that backing size matches CSS size × dpr.

### J. Other fix found in this pass

`refreshExportState()` used to replace the Export `(?)` help with the
disabled reason and never restore it; the selftest caught that the long
Export wording was lost after a disabled state. The base help is now kept in
`dataset.helpBase` and the reason is prefixed while export is disabled. The
Monitor `(?)` note and README still said "stopped before 80% of its duration"
from before the round-3 gate; both now say "shorter than the selected
protocol duration".

### K. Unchanged (re-verified in the mock flow)

- In-page confirm only: 0 native dialogs during the flow; `#confirmPanel`
  appeared with the Flash firmware text, Confirm completed the flash.
- Shared device row, canonical stack id (`HW-5483+5880+6413`),
  owned-part picker, transport/endpoint fields, verdict gates, export schema
  v3 (24 columns), selftest PASS.
- Mock flow on the deployed alias at 900: Mock → Connect (ESP32-S3 mock, MAC
  24:6F:28:AA:BB:CC) → merged `.bin` 131,072 bytes → Flash → confirm → "Flash
  complete — boot banner seen…" → M-02 stopped 1.6 s expected 50 FAIL
  `duration: measured 1.6 s, shorter than the selected 60 s` → M-03 10 s
  expected 50 PASS (`+0.0%`) → M-02 1.5 s expected 80 FAIL `rate: measured
  50.0 Hz vs expected 80.0 Hz (-37.5%, over the 10% limit); duration:
  measured 1.5 s, shorter than the selected 60 s`. CSV 60 lines incl header,
  24 columns, host `mock`, transport `Mock`, endpoint `mock`, unreported
  `fw_version`, components `ESP32-S3 TFT Feather (Adafruit 5483); STEMMA QT
  encoder (Adafruit 5880); BMP585 (Adafruit 6413)`, verdict rows
  fail/pass/fail; JSON schema 3 with `csv_file` / `json_file` and the same
  stops and reasons; trace CSVs 81 / 500 / 76 samples.

### L. Validation snapshot — round 4

- `node --check app.js`: exit 0.
- Selftest, local (`http://127.0.0.1:3001/?selftest=1`, temporary headless
  Chromium outside the repo): **SELFTEST PASS, 90 PASS / 0 FAIL**.
- Selftest, deployed preview
  (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`):
  **SELFTEST PASS, 90 PASS / 0 FAIL**; deployed `app.js`, `styles.css`,
  `index.html`, `build-components.json` sha256 equal the local files.
- Deployment checked for the code commit:
  `26b493a4-0b88-4b60-933a-e6b817583922` (short `26b493a4`, commit
  `420a54d5fc3e6bef0800969a22cd01cedb904aff`, deploy success
  `2026-12-27T04:10:26Z`, alias
  `ui-device-confirm-stack-alt.toiki-web.pages.dev`). The docs commit after it
  also changes the session 3-column threshold from 848 to 840 px and was
  checked on the same alias after its own preview build.
- Overflow: 1240 `1240/1240` (height 996); 900 `900/900` (height 1090 idle,
  1611 after the mock flow with three stops); 885 `885/885`;
  878 `878/878`; 760 `760/760`; 700 `700/700`; 390 `390/390` idle (2076),
  with 3 chips (2220); 390 confirm/flashed screenshots 390 wide.
- Hardware table scrollbar at 900 and 390: visible thin scrollbar, 6 rows,
  `scrollHeight 158` vs `clientHeight 130`, 5 visible at rest, last row
  reachable by Tab focus and mouse scroll (see E).
- Screenshots refreshed from the deployed build in `docs/ui-review-alt/`:
  `desktop-900-{idle,connected,confirm,flashed,selftest}.png` (900 px wide;
  heights 1090 / 1318 / 1432 / 1318 / 2875) and
  `mobile-390-{idle,confirm,flashed}.png` (390 px wide; heights 2076 / 2841
  / 2701). They were taken with full-page capture at scrollY 0.

### M. Unverified / open — round 4

- Touch (`hover: none`): the copy-button expansion and translucent box, the
  chip × 30 px target, and the table touch scroll were not observed; the test
  browser reported hover available. CSS rules exist (`@media (hover: none)`,
  `@media (pointer: coarse)`); check on a real touch device.
- Real hardware flash/backup and real CDC measurement were not exercised (no
  board); all flow checks are mock.
- BLE MIDI and Wi-Fi LAN RTP remain recorded identity fields only; no BLE or
  RTP transport code exists.
- BOM ids A4–A6 are still assigned in list order (the custom-controller BOM
  file is not readable here); correct them if the real BOM differs.
- The scrollbar in the headless test browser is an overlay scrollbar (client
  width 900 at a 900 viewport); the classic 15 px scrollbar case was checked
  by measuring an 885 px viewport and is reported under C and F.
- Background: a temporary headless Chromium and its system libraries were
  installed under `/tmp/pw` (outside the repo) because the local preview host
  needed a sign-in; no project files or dependencies were added.
## Round 5 — 2026-12-27: unified collapse, Device/Session/Data names, card buttons, Session notes

Kai's feedback: the pass-4 preview at 900 px (2026-12-26) plus a roadmap
question about switchable USB modes. All work is on `ui/device-confirm-stack-alt`,
preview only (no merge, no PR, `main` and production untouched).

### A. Repo check and USB modes scoping

**Repo check (answer):** toiki-web has no MIDI, HID, TinyUSB or USB mode-switch
code or notes. A repo-wide search for `MIDI|HID|TinyUSB|USB mode|mode switch|
switchable` finds only `BLE MIDI` as a recorded Transport identity value (the
Transport select option, the `TRANSPORTS`/`ENDPOINT_META` tables, mock notes,
README and rounds 2–4 of this file). There is no USB descriptor, mode-switch
or firmware code in this repo. `docs/alternatives.md` lists deferred parts, not
USB modes.

**Decision:** added a short scoping section,
`docs/decisions.md` → "Future roadmap — low priority, unvetted/unscoped" →
"Switchable USB modes (serial only / + MIDI / + HID / all three) — scoping,
UNVERIFIED (2026-12-27)". No separate `docs/usb-modes-scoping.md` was created
because `docs/decisions.md` already holds the roadmap section. It lists the
four modes (serial only; serial + MIDI; serial + HID; all three composite),
marks feasibility **unverified**, names the Adafruit TinyUSB Arduino library
composite-device examples as likely supporting material without inventing
URLs, and lists what would need testing (bootloader/ROM download mode, WebSerial
port picker after composite enumeration, flash/backup re-identify, Windows/
macOS/Linux class-driver behaviour, TinyUSB descriptor/endpoint budget,
MIDI/HID host apps and 80 Hz serial CSV while composite, power, USB MIDI vs
BLE MIDI, and a mode-switch mechanism + how the mode is recorded). **No
firmware code was added.**

### B. Unified column collapse

**Feedback:** all three group sections must change column count at the same
page-width trigger, not by each container width. Column 1 should stay until the
same trigger where column 2 drops, and column 3 should drop at the same point
in every group. Kai accepts an interim step: card 1 full width with cards 2 and
3 together, before all 3 become rows at narrower widths. Keep 3 columns at wide
widths. Re-measure at 1240, 900 and 390.

**Decision / change:** every grid now uses one set of viewport media queries
and the round-4 `@container` rules and `.group { container-type }` are
removed:

| Viewport | Layout in all three sections |
|---|---|
| ≥ 1200 px | 3 columns |
| 700–1199 px | card 1 full-width row; cards 2 and 3 side by side (Setup Help 1.4× Device) |
| ≤ 699 px | 1 column; every card a row |

Firmware columns are `1fr : 1.5fr : 1.55fr` (Setup Help widest); Session is
`1.3fr : 1.1fr : 1fr` plus a full-width `notes` row; Data is `1.5fr : 1fr : 1fr`.
The Connected-devices table switches to stacked cards at ≤ 1199 px so it never
scrolls sideways in the 2-column Device card. `@media (max-width: 699px)` also
drops Monitor's fields to one column.

**Rejected alternatives:** per-group container queries (round 4; the groups
collapsed at different widths, which is the reported problem); independent
per-section breakpoints; keeping Monitor spanning two rows in the Data grid;
starting the 2-column state with cards 1 + 2 beside card 3 (Kai's interim step
is card 1 full-width + cards 2 and 3 together); a 4th column for Session notes.

**Pushback / trade-off (measured on the deployed alias):**

- 3 columns only start at 1200 px. At 1199 px and below the interim layout
  applies (measured at 1199, 1100, 1000, 900, 880, 760, 700). So Firmware and
  Device are only side by side at ≥ 1200 px; at 900 px Firmware is a full-width
  row above Device + Setup Help.
- The 3-column grid at 1200 px is tighter than round 4: Firmware card 282 px
  (was 415 at 1240 in round 4), Device 423 px, Setup Help 437 px, with the
  hardware card 437 px and Record 336 px. Everything measured still fits with
  no horizontal overflow, but the Hardware table loses its role column below
  1150 px as before, and the desktop device table's Device column is narrow
  (wraps long names to two lines) at 1200–1240 px.
- Idle page height at 1240 px is 1177 px (was 996 in round 4) and 1647 px at
  900 px (was 1090): the extra height is the card headers on every Session
  column, the separate Session notes row, and the full-width Firmware row in
  the interim layout.

**Evidence (deployed alias, idle unless noted):** document widths all equal
client widths (1240/1240, 1200/1200, 1199/1199, 1100/1100, 1000/1000,
900/900, 880/880, 760/760, 700/700, 699/699, 390/390).
1240: areas `"image devices help"` (292/438/452), `"hardware identity record"`
+ `"notes notes notes"` (452/382/348, notes 1202), `"monitor export debug"`
(507/338/338). 1200: firmware 282/423/437, session 437/370/336/notes 1162,
data 489/326/326. 1199: `"image image" / "devices help"` (devices 480, help
671; Firmware 1161), `"hardware hardware" / "identity record" / "notes notes"`
(576/576), `"monitor monitor" / "export debug"` (576/576). 900: firmware image
862, device 355, help 497; session hardware 862, identity 426, record 426,
notes 862; data monitor 862, export 426, debug 426. 700: same pattern (device
272, help 380; identity/record 326; export/debug 326). 699: all groups 1 column
(661). 390: all groups 1 column (364). Selftest checks that all three grid
selectors appear in the same `(max-width: 1199px)` and `(max-width: 699px)`
media rules and that no `@container` rule remains.

### C. Section names and cards

**Feedback:** first major heading `Device` (not Firmware); card 1 titled
`Firmware` with `Drop .bin` or `browse...`; card 2 headed `Device` with button
`Select`; card 3 headed `Setup Help` and widest; help line starts
`Download mode:` and reads "To update the device's image, hold BOOT, tap RESET,
release BOOT, then press Select and pick the USB serial port.", written so more
lines can be added later. Third major heading `Data` with Monitor, Export,
Debugging cards.

**Decision / change:** `#flash > summary` is now **Device** (help text
"Firmware image, device connection and setup help."); its cards are
**Firmware**, **Device** (count pill, Select/Mock at the bottom, device
table or empty box above) and **Setup Help** (`.board-body.setup-help` with
`<strong>Download mode:</strong> To update the device's image, hold <kbd>BOOT</kbd>,
tap <kbd>RESET</kbd>, release <kbd>BOOT</kbd>, then press <em>Select</em> and
pick the USB serial port.` plus the mock-mode line; further lines can be added
as more `.help-line` paragraphs). The old separate full-width "Download mode"
row is gone. Session stays **Session**. The three Data panels are wrapped in
a new `<details class="panel" id="data">` whose summary is **Data**. The helper
strip now says "press Select"; the mobile section chevron nav jumps between
Device / Session / Data (was five panels). Old `Connect + identify device`
wording is removed from the visible page, help texts and status strings.

**Rejected alternatives:** keeping the major heading "Firmware" and only
renaming the card; keeping Download mode as a fourth full-width row; putting
Setup Help on the narrow column; adding extra Setup Help lines now (only the
Download mode line and the mock note exist today).

**Evidence:** selftest: major headings `Device/Session/Data`; firmware card
titles `Firmware/Device/Setup Help`; data card titles
`Monitor/Export/Debugging`; Setup Help starts with `Download mode:` and
contains the BOOT/RESET text; at 3 columns Setup Help is widest (1240:
452.4 > 437.8 > 291.8 px; 1200: 437 > 423 > 282; at 900 interim: 497 > 355).

### D. Action buttons, flash size and target box

**Feedback:** Backup and Flash are oversized; the hardcoded `4 MB` does not
make sense and should move into the Backup `(?)` overlay or underlined help
based on the selected device's actual flash size (example: ESP32-S3 TFT Feather
= 4 MB). `Connect + identify device` and `Mock` are oversized and wordy; shorten
and size them to match the rest of the UI. Buttons in the Firmware and Device
cards must end at the same bottom line, so the boxes line up. Then make the
target status an embedded flex box inside the Firmware card showing
`Target: none — connect a device first.`

**Decision / change:** `.flash-action-pair` (the grouped table-style pair) and
`#backupSize` are removed. Backup and Flash are normal `.btn` buttons in a
`.actions` row (Backup label is just `Backup`; Flash is `.btn-primary`); the
Device card has normal `.btn` buttons `Select` (label `Selecting…` while
connecting) and `Mock`. The flash size is no longer on any button: the Backup
button's underlined help (from `data-help`) reads "Reads the full 4 MB flash
(ESP32-S3 TFT Feather) and downloads a .bin backup plus a metadata JSON.
Read-only — nothing is written to the device." when A1 is selected, and
"Reads the current full flash image (flash size is unknown until a board part
is selected) and downloads a .bin backup plus a metadata JSON. …" when no board
part is selected. The value comes from `flash_mb` in `build-components.json`
(only A1 has `flash_mb: 4` today), so it follows the selected board instead of
a fixed 4 MB. `validateBin`'s "larger than the flash" limit also uses the
selected board's `flash_mb` (4 MB fallback when no board part is selected).
The backup confirm and progress labels already used `selectedFlashMb()` and
still follow the selected board.

The target status is `<div class="target-line is-empty" id="flashTarget"
role="status">` inside the Firmware card body (`.target-line` is a flex box
with border, surface2 background and 30 px min height). The confirm panel,
status line, progress bar and Cancel button now sit between the target box and
the action row, so Backup/Flash are always the last row of the Firmware card;
`.connect-row` is the last row of the Device card and `.board-body` is a flex
column with `#flashTarget { margin-top: auto }` and `.connect-row { margin:
auto 0 0; }`. Grid rows stretch all cards to the same height. Target text:
`Target: none — connect a device first.` (empty); identified:
`Target: ESP32-S3 (mock) · MAC 24:6F:28:AA:BB:CC · mock`.

**Rejected alternatives:** keeping the grouped pair (the oversized look Kai
reported); printing the size on the button; a fixed `4 MB` string; leaving
status below the buttons — the first attempt did that and after Connect at
1240 px the Firmware buttons ended at 307.4 px while Device's ended at 358.4 px
(51 px off), and at 900 px the stacked device row made it 326 px off; moving
the status/confirm blocks above the action row fixed the alignment (measured
below).

**Evidence (deployed alias):** at 1240 and 1200 px idle, the bottoms of
Backup, Flash, Select and Mock are all 270.4 px and their heights are all
27.6 px; after Connect (mock) at 1240 px all four bottoms are 356.4 px (1200:
356.4 px). At 1240 with 3 components selected, Backup's help is the 4 MB /
ESP32-S3 TFT Feather string; with no components it contains no "MB" value.
Mock flow still completes with the renamed controls (Select, Mock, Backup,
Flash). Selftest asserts the buttons are `.btn`, not inside
`.flash-action-pair`, the target box is inside the Firmware card with the exact
empty text, the backup help carries the size, and the size disappears without
hardware. At the interim widths (≤ 1199) Firmware and Device are in different
rows, so their buttons do not share a line by design (900 idle: Firmware
buttons 249.6 px, Device buttons 370 px).

### E. Record line layout

**Feedback:** Record does not break each populated field onto its own line like
Identity does for Session ID, File, JSON, Transport and Endpoint. Give each its
own line. Unify line spacing and padding across all cards and field rows so
there is no staggering and rows per view height are consistent. Check Identity,
Record and Hardware Build side by side at 900 px.

**Decision / change:** each Session column is now a `.board-block` card with
`.board-head` (28 px min height) and `.board-body` (8 px padding), the same card
chrome as Firmware/Device/Setup Help. Record body (`#recordFields`) is a flex
column with 4 px gap: Build alias input row, then `Canonical:` and `Alias:`
lines, then a bottom-justified `.record-populated` block with five
`.record-line` rows — Session id, File, JSON, Transport, Endpoint — each on its
own line. Every `.record-line` is a 26 px row, so Record's 8 rows (26 px each,
4 px gaps) match Identity's 8 field rows (26 px controls, 30 px pitch). Identity
is `.board-body.session-fields` with the same 4 px gap and 8 px padding;
Hardware build is a card with the same chrome. The `RECORD_LABELS` set dropped
"Operator note" (Record floor is now 158 px from the value estimate for Build
alias; Identity floor stays 142 px).

**Rejected alternatives:** keeping the combined "Session id … / File … · JSON
… / Transport … · Endpoint …" paragraph with `·` separators; two-column
label/value rows in Record (Kai asked for one field per line).

**Evidence (deployed alias):** 1240: Identity 382 px, Record 348 px, Hardware
452 px, all 282 px high; Identity control pitch 30 px; the seven
`.record-line` rows have tops 400/430/460/490/520/550/580 and each is 26 px
high; populated block bottom 605.9 px vs body bottom 613.9 px (8 px padding).
900: Identity 426 px, Record 426 px (both 282 px high), Hardware full row
862 px (229 px); no line wraps at 1240, 900 or 390. 390: all 364 px wide, still
26 px rows and no wraps.

### F. Operator note and Session notes

**Feedback:** move the operator note out of Record into a Session notes area
that gets more room; the populated lines below it should be bottom-justified,
with padding matching the other two Session cards.

**Decision / change:** Operator note moved to a new full-width card
**Session notes** (`<section class="board-block area-notes">`, area `notes`,
spanning all columns as its own grid row in every layout). Its body is a
single `.operator-note` label + `#s-note` input with 8 px padding, matching the
other Session cards, and the input now spans the full card width. `#s-note` is
still the same element (same help text, same `localStorage` session persistence,
same `session.note` in the JSON); it is no longer inside `#recordFields`.
Record keeps Build alias, Canonical, Alias and the populated lines, with the
populated block bottom-justified.

**Rejected alternatives:** keeping the note inside Record; a multi-line
`textarea` (would change the JSON value shape and make the card taller; revisit
if notes need multiple lines); putting Session notes in a fourth column at wide
widths (breaks the three-column symmetry and collapse triggers).

**Evidence (deployed alias):** notes input width 1068 px at 1240, 728 px at
900, 230 px at 390 (previously the note input was ~150 px inside Record at
900). Selftest checks `#s-note` is inside `.area-notes`, not inside
`#recordFields`, and that `#recordFields` still has all five populated lines.
Operator note and Record edits still save to the session JSON and localStorage
(mock flow passes with `s-build-custom` and the session note unchanged).

### G. Data section alignment

**Feedback:** Monitor still looks off in grid, layout, alignment and
justification against Export and Debugging; fix internal alignment and spacing
so the three Data cards read as one grid. Keep the empty-state text and chart
readable.

**Decision / change:** Monitor, Export and Debugging are wrapped in the new
**Data** section panel and share `.data-grid .panel > summary { min-height:
32px }` and the same `.panel-body` padding (8 px 10 px); grid rows stretch so
the three cards have equal heights when side by side. Monitor's fields are one
grid: `.monitor-fields` is 2 columns (`repeat(2, minmax(0, 1fr))`), Test spans
both columns, then Duration (s) / Tube (mm) and Vent / Data Rate form a 2 × 2
block; every `.field` uses an 86 px label column and a flexible control, and
below 700 px the grid becomes one column. `.measure-controls` is a grid (Start/
Stop/state row, then the live readout on its own row); `.live` no longer has
`margin-left: auto`, so the live values (Δp, CC, samples, elapsed) start at the
same left edge as the fields and the chart. The chart empty state (three lines)
and the canvas sizing from round 4 are unchanged.

**Rejected alternatives:** keeping the flex-wrap monitor fields (ragged rows,
right-padded fields); right-justifying the live readout; leaving each card's
padding/header height to its content; making the Data cards a sub-grid tied to
the page width.

**Evidence (deployed alias):** at 1240 the three summary heights are 32 px and
the three bodies are `8px 10px`; card heights are 374 px each (Monitor 507 px
wide, Export/Debugging 338 px). At 900 (interim): Monitor full-width 862 px,
Export and Debugging 426 px each, both 138 px high; at 390 all 364 px wide.
Monitor left edges: fields and live readout both start at x = 30 px at 1240 and
900, x = 20 px at 390. Labels are not truncated and controls start at the same
x in each column (at 1240: label right 116 / control left 124 in column 1 and
label right 362.3 / control left 370.3 in column 2; at 900: 116/124 and
540/548). Chart backing store equals CSS size × dpr
(485 × 112 at 1240, 840 × 112 at 900, 350 × 120 at 390). Selftest checks equal
summary heights, equal body padding, Monitor's 2-column field grid, no label
truncation or overlap, and the chart backing size.

### H. Other fix in this pass

- `refreshBuildPreview()` now calls `updateActionHelpers()` so the Backup help
  text updates as soon as the board part selection changes (it used to update
  only on the next flash-controls refresh).
- Session field two-line stacking (`is-stacked`) still exists for narrow cards;
  with the new widths it does not trigger at any tested width (smallest card
  307 px at 1100 px, floor needs 281 px Identity / 276 px Record).
- README renamed-section wording, card/section layout, button and flash-size
  notes, and the unverified list were updated.

### I. Validation snapshot — round 5

- `node --check app.js`: exit 0.
- Selftest, local (`http://127.0.0.1:3001/?selftest=1`, temporary headless
  Chromium outside the repo): **SELFTEST PASS, 93 PASS / 0 FAIL**.
- Selftest, deployed preview
  (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`):
  **SELFTEST PASS, 93 PASS / 0 FAIL**.
- Deployment checked for the code commit:
  `a0c02b2e-cf7d-4e86-b812-5ab56e85474a` (short `a0c02b2e`, commit
  `9c2509a39a9296eb8c257e91d419c8967ed48ed7`, deploy success
  `2026-12-27T04:54:14Z`, alias
  `ui-device-confirm-stack-alt.toiki-web.pages.dev`). Deployed files equal
  local: `app.js` sha256 `e2d7d09a2a96c913…`, `styles.css` `bfd03313ebfa697f…`,
  `index.html` `5df9ca1caa1294b7…`, `build-components.json`
  `bf91085d4357c4b3…`. The docs commit after it is checked on the same alias
  after its own preview build.
- Full Mock flow, local and deployed at 900 × 900: 0 dialogs, 0 page errors;
  steps Mock (toggle) → select parts → Select (connect mock) → `.bin` loaded →
  Flash with in-page confirm (no native dialog), status "Flash complete — boot
  banner seen. Reconnect + identify before the next flash or backup." → M-02
  stopped 1.6 s expected 50 **FAIL** `duration: measured 1.6 s, shorter than
  the selected 60 s` → M-03 10 s expected 50 **PASS** (`+0.0%`) → M-02 1.5 s
  expected 80 **FAIL** `rate: measured 50.0 Hz vs expected 80.0 Hz (-37.5%,
  over the 10% limit); duration: measured 1.5 s, shorter than the selected
  60 s`. Deployed export: CSV 60 lines incl. header (59 rows), 24 columns,
  `Mock` / `mock`, unreported `fw_version`, components `ESP32-S3 TFT Feather
  (Adafruit 5483); STEMMA QT encoder (Adafruit 5880); BMP585 (Adafruit 6413)`,
  verdict rows fail/pass/fail; JSON schema 3 with `csv_file` / `json_file` and
  the same stops; five blobs (CSV, JSON, 3 trace CSVs; trace line counts
  82 / 500 / 77); Copy button hover (label 34 px, 65 px button) then click
  copied the session CSV (`Copied session CSV (59 rows) to clipboard.`).
- Overflow and layout measurements (deployed): widths and heights listed under
  B; `document.scrollWidth === clientWidth` at 1240, 1200, 1199, 1100, 1000,
  900, 880, 760, 700, 699 and 390 idle and at 1240/1200/1100/900/390 with the
  mock device connected. Hardware table has no horizontal scroll at any width
  (1240: 433.9 px wide, 1200: 418.6 px, 1100: 1044 px in the interim row, 390:
  346 px; 6 rows, `max-height: 132px`, scroll 158 vs client 130). Device table
  has no horizontal scroll when stacked (900 connected: wrap 337 px,
  scrollWidth 337 = clientWidth 337; desktop at 1240: 419.8 px, 420 = 420;
  1200: 405 = 405). Button bottoms equal at 1240/1200 idle and connected (see
  D). No card overflows the document at any measured width.
- Screenshots refreshed from the deployed build in `docs/ui-review-alt/`
  (full-page, scrollY 0): `desktop-900-idle.png` 900 × 1647,
  `desktop-900-connected.png` 900 × 2016, `desktop-900-confirm.png` 900 × 2130,
  `desktop-900-flashed.png` 900 × 2025, `desktop-900-selftest.png` 900 × 3589,
  `mobile-390-idle.png` 390 × 2341, `mobile-390-confirm.png` 390 × 3138,
  `mobile-390-flashed.png` 390 × 2981.

### J. Unverified / open — round 5

- Real hardware flash/backup and real CDC measurement were not exercised (no
  board); all flow checks are mock.
- Touch (`hover: none`, `pointer: coarse`): the copy-button expansion, chip ×
  target, table touch scroll and the new stacked device cards were not observed
  on a real touch device; the headless browser reports hover available.
- BLE MIDI and Wi-Fi LAN RTP remain recorded identity fields only; no BLE or
  RTP transport code exists.
- Switchable USB modes (serial + MIDI/HID composite): scoping note only,
  feasibility unverified, no firmware code, no bench test.
- The desktop device table is only shown at ≥ 1200 px where the Device card is
  405–420 px wide; long device names wrap to two lines. Not tested with 3+
  connected devices, long chips/features or a long flash-check message.
- The Session field two-line stack (`is-stacked`) is present in CSS but did not
  trigger at any tested width (smallest card 307 px vs 281 px needed); not
  seen visually this round.
- Device/Session/Data at widths between the measured ones (the 1199/1200
  boundary was measured; fractional browser zoom was not).
- BOM ids A4–A6 are still assigned in list order (the custom-controller BOM
  file is not readable here); correct them if the real BOM differs.
- The headless test browser uses overlay scrollbars (client width equals
  viewport width at 900); the classic 15 px scrollbar case was not re-measured
  this round.
- Background: the temporary headless Chromium and its system libraries stay
  under `/tmp/pw` (outside the repo); no project files or dependencies were
  added. The local Python server used for local checks is stopped after the
  pass.

## Round 6 — 2026-12-27: 3 columns at 900 px, Setup Help interim row, shared column tracks, placeholder fixes

Kai saw the pass-5 preview and a second harness reviewed it (review frozen at
`f307cd6`). Pass 6 answers items 1–8 on `ui/device-confirm-stack-alt`, preview
only: no merge, no PR, `main` and production untouched.

### A. Three columns at 900 px (half screen) in every section

**Feedback:** pass 5 only gave 3 columns at 1200 px and wider. Kai wants every
main section in the 3-column layout at about 900 px where the cards fit, and
collapse lower only when they truly cannot fit. The review saw Session at
900 px as Hardware build full row + Identity and Record; Kai believes Session
is right, so Device, Session and Data must be consistent with each other at
900. Check against the 900 px screenshots in `docs/ui-review-alt`.

**Decision / change:** every section grid now takes its columns from one shared
rule, `.group-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr)
minmax(0, 1fr) }` (left / middle / right), with per-section
`grid-template-areas`. All three sections use the same viewport triggers:

| Viewport | Layout in all three sections |
|---|---|
| 900 px and wider | 3 columns: 1fr : 1.2fr : 1fr |
| 700–899 px (interim) | 2 tracks 1fr : 1.2fr; cards 1 + 2 share the row, card 3 on its own full-width row |
| Below 700 px | 1 column; every card is a row |

Measured card widths (card / body inner) and left edges, deployed preview:

| Width | Left column | Middle column | Right column | Card left edges |
|---|---|---|---|---|
| 1240 | 369.4 / 351.4 | 443.3 / 425.3 | 369.4 / 351.4 | 19 / 398.4 / 851.6 (all three sections) |
| 1200 | 356.9 / 338.9 | 428.3 / 410.3 | 356.9 / 338.9 | 19 / 385.9 / 824.1 (all three sections) |
| 900 | 263.1 / 245.1 | 315.8 / 297.8 | 263.1 / 245.1 | 19 / 292.1 / 617.9 (all three sections) |

At 900 px (deployed): Firmware card `19/263.1`, Device card `292.1/315.8`,
Setup Help `617.9/263.1`; Hardware build `19/263.1`, Identity `292.1/315.8`,
Record `617.9/263.1`, Session notes `19/862`; Monitor `19/263.1`, Export
`292.1/315.8`, Debugging `617.9/263.1`. Top and bottom edges are equal within
each row (Firmware/Device/Setup Help 112.5–296.9; Hardware/Identity/Record
350.4–632.4; Monitor/Export/Debugging 767.9–1289.3). This is the same
structure the review saw in Session in pass 5, now in all three sections and
with columns that line up across sections.

**Why 900 px is the 3 → 2 trigger:** 900 px is Kai's half-screen target. Below
it the shared tracks squeeze Record's card under its 236 px threshold (right
card 231.9 px at 800 px → body 213.9 px), so the interim layout starts at
899 px. The 1-column layout stays at 699 px.

**Rejected — equal thirds (1fr : 1fr : 1fr):** at 900 px each card would be
280.7 px, body 262.7 px. Identity needs label 131 px + gap 8 px + floor
142 px = 281 px, so every Identity field would drop to two lines at 900 px.
The 1.2fr middle column gives Identity 297.8 px body at 900 px (measured
`is-stacked: false`), and Record 245.1 px body against its 236 px threshold
(measured `is-stacked: false`).

### B. Interim layout, 700–899 px

**Feedback:** where a 1-then-2 layout is still needed, the Device card with its
own full-width row must be Setup Help, not Firmware; Firmware image and
Device share the row. Keep Session and Data interim rules consistent.

**Decision / change (identical at all three sections):**

- Firmware: `"image devices" / "help help"` — Firmware + Device in row 1,
  Setup Help full width in row 2.
- Session: `"hardware identity" / "record record" / "notes notes"` —
  Hardware build + Identity in row 1, Record full width in row 2, Session
  notes full width in row 3.
- Data: `"monitor export" / "debug debug"` — Monitor + Export in row 1,
  Debugging full width in row 2.

Measured (deployed): at 880 px cards `378.2/453.8` + full-width `842`;
760 px `323.6/388.4` + `722`; 700 px `296.4/355.6` + `662`. Setup Help, Record
and Debugging each start a new row at the left edge (`x = 19`) and span the
full group width in every interim width. Firmware/Device button bottoms are
equal in row 1 (270.4 px at 880/760/700). Below 700 px (699 measured) every
card is one 661 px row.

### C. Shared column widths

**Feedback:** the left column of each section must have the same width, the
middle column the same width and the right column the same width; the sections
must line up vertically on column edges. One shared column template or equal
tracks, not per-section proportions. Setup Help may stay the widest only if
that does not break the shared tracks.

**Decision:** one shared template on `.group-grid` as above; no per-section
`grid-template-columns`. **Setup Help is not the widest card** — it sits in
the right column, and keeping it widest would mean a wider right column for
Record and Debugging too, which they do not need and which would take width
from the middle column. Shared tracks win, as Kai specified. Setup Help is the
same width as Firmware/Record/Debugging at 3 columns and becomes the widest
card in the interim layout (full-width row). The round-5 per-section
proportions (1 : 1.5 : 1.55 and others) were removed.

Evidence: computed `grid-template-columns` is `263.125px 315.75px 263.125px`
in all three grids at 900 px (selftest) and matches the card widths in the
table in A at 1240/1200/900. Column left edges across Firmware, Session and
Data are identical at each width (19 / 398.4 / 851.6 at 1240; 19 / 385.9 /
824.1 at 1200; 19 / 292.1 / 617.9 at 900).

### D. Placeholder clipping

**Feedback:** the Endpoint placeholder clips at 900 and 390 px, and the
Operator note placeholder clips at 390 px. Shorten the placeholders and move
the full examples into the `(?)` help; keep the column floor logic.

**Decision / change:**

- Endpoint placeholder `e.g. /dev/cu.usbmodem… or USB 303a:1001` (285 px at
  12.5 px) → `/dev/cu.usbmodem` (124 px). Added a visible `(?)` button in the
  Endpoint label (`#endpointHelp`); its help text follows the Transport and
  carries the full example: "Endpoint for USB serial, for example
  /dev/cu.usbmodem… or USB 303a:1001. If left empty, the Port field is used;
  if that is also empty, endpoint is recorded as unreported."
- BLE MIDI placeholder `BLE device name or address` (184 px) → `BLE name or
  address` (124 px); help adds the example `Toiki-01`. Wi-Fi LAN RTP
  placeholder `host:port (e.g. 192.168.1.20:5000)` (220 px) → `host:port`
  (55 px); help adds the example `192.168.1.20:5000`.
- Operator note placeholder `anything about this session (optional)` (246 px)
  → `Optional session note` (141 px); help now reads "Optional free-text note
  about this session (anything you want to record). It is saved in the session
  JSON only — it does not go into the session CSV rows."
- Column floor logic unchanged: Identity floor 142 px, stack threshold 281 px;
  Record floor 158 px, threshold 236 px. At 900 px the Identity input is
  162.8 px wide (149 px text area).

Measured placeholder text width vs input text area (canvas, input font):

| Width | Endpoint | Port | Operator note |
|---|---|---|---|
| 1240 | 124 / 276 | 137 / 276 | 141 / 1054 |
| 1200 | 124 / 261 | 137 / 261 | 141 / 1014 |
| 1100 | 124 / 224 | 137 / 224 | 141 / 914 |
| 900 | 124 / 149 | 137 / 149 | 141 / 714 |
| 880 | 124 / 287 | 137 / 287 | 141 / 694 |
| 700 | 124 / 189 | 137 / 189 | 141 / 514 |
| 699 | 124 / 494 | 137 / 494 | 141 / 513 |
| 390 | 124 / 197 | 137 / 197 | 141 / 216 |

No placeholder clips at any measured width. The Port placeholder
`/dev/cu.usbmodem…` (137 px) was left as it is: it still fits the 149 px
text area at 900 px. Rejected: keeping the long Endpoint text in the narrower
input (285 px vs 149 px), and relying only on the input's hover help without
a visible `(?)`.

**Selftest added:** Endpoint and Operator note placeholders fit their inputs,
the Endpoint placeholder is the short form, and `#endpointHelp` carries the
USB 303a:1001 example and the Operator note help carries "anything you want to
record".

### E. Review findings checked (Kai's open decisions not changed)

- **Hardware table height (open; left at 132 px).** Six rows, `max-height:
  132px` unchanged; 170 px is not applied because Kai has not decided. The
  scrollbar is now clearly visible in CSS: `scrollbar-width: auto`,
  `scrollbar-color: accent surface2`, webkit scrollbar 12 px wide with an
  accent thumb and a bordered track (was thin, dim, 8 px). Rows visible at
  rest, deployed: 5 at 1240/1200/1100/880/760/699/390 px; 3 at 900 and 700 px
  (and 1000 px locally) because rows wrap there. The sixth part (LSM6DSOW tilt
  IMU, Adafruit 6573) is still below the fold at rest and reachable by one
  scroll or Tab (selftest keyboard and mouse scroll checks pass).
- **New finding from the shared tracks:** with the Hardware card now 369.4 px
  at 1240 (was 434–452 px), the four-column table (natural width 432 px) no
  longer fits its 351.4 px body, and at 900 px the body is 245.1 px. The table
  now uses fixed shared columns (24 px check, name auto, model 38 %) with
  wrapping name/model cells; the role column is hidden and role text stays in
  the row data and search. Measured: no horizontal scroll at any width
  (`hScroll: false`); name and model cells never overflow their cells; rows
  are single-line (24–24.5 px) at 1240/1200/1100/880/760/699/390 px and
  two-line (41.5–42 px) at 900 and 700 px (and 1000 px locally). Rejected:
  horizontal scroll (the round-4 selftest forbids it), hiding the model column
  (loses the Adafruit SKU in the picker), and letting the Hardware column be
  wider than the others (breaks shared widths).
- **Record dead-space gap.** Populated lines stay bottom-justified (Kai's
  round-5 request). In the shared template Identity and Record have the same
  height, so the gap under the populated lines is 8 px — the body padding —
  at every measured width (1240, 1200, 1100, 900, 880, 760, 700, 699, 390).
  The review's large gap is gone at these widths. If the Record card is taller,
  the lines stay at the bottom and that gap is accepted by design.
- **900 px page height.** Removing the full-width rows at 900 px lowers the
  full-page height: idle 1647 → 1342 px (−305), connected 2016 → 1615,
  confirm 2130 → 1816, flashed 2025 → 1632, selftest 3589 → 3298. The
  Monitor/Export/Debugging row is the tallest part at 900 px (521.4 px) because
  Monitor fields are one per line below 1200 px and the chart is 241 px wide.
- **Copy buttons hidden at rest.** Unchanged: icon-only, transparent with a
  visible box, expand on hover/focus, always shown under `(hover: none)`. The
  touch risk noted by the review remains until a real touch device is checked.
- **Alias freshness.** The review's public text fetch was stale (pre-pass-5).
  The alias now serves pass 6: deployment
  `d9a6f999-5bad-4c27-abc7-3d84a896ceff` (short `d9a6f999`, commit
  `2344cf65fec73f83680562281d6d81cb6bc9929b`, deploy success
  `2026-12-27T05:27:16Z`) is aliased to
  `ui-device-confirm-stack-alt.toiki-web.pages.dev`. Alias file hashes equal
  local (`app.js` sha256 `ce7cd7091803a029…`, `styles.css`
  `abe1410ce3487c14…`, `index.html` `e1a784e8f7ab5044…`) and the alias HTML
  contains `id="endpointHelp"`.
- **Merge.** Still blocked: preview only until real hardware runs and Kai
  approves.

### F. Rejected alternatives and pushback (summary)

- Equal thirds at 900 px: rejected; Identity would stack (262.7 px body vs
  281 px needed). Shared 1fr : 1.2fr : 1fr keeps Identity and Record single-line
  at 900 px, measured.
- Keeping Setup Help widest: rejected in favour of shared tracks (Kai's rule
  when they conflict); Setup Help is full-width in the interim layout.
- Round-5 interim (card 1 full width): replaced; Setup Help now takes the
  full-width row, with Firmware + Device sharing row 1.
- Per-section proportions: removed; one `.group-grid` template.
- Hardware table: fixed columns with wrapping rows instead of horizontal
  scroll or a removed model column; 132 px kept, scrollbar made prominent;
  170 px not applied (Kai has not decided).
- Placeholders: shorter text plus `(?)` help instead of letting text clip or
  shrinking the input below the column floor.
- Monitor fields: 1 column below 1200 px instead of 2 cramped columns in the
  263–326 px-wide Monitor card (245–308 px body).

### G. Selftest changes (93 → 95 tests)

- Replaced "Setup Help is the widest of the three Device cards" with two
  tests: (1) all three sections share one column template and line up on the
  same vertical column edges (3 columns at 900 px, middle wider than
  left/right, left = right); (2) Setup Help starts with the Download mode line
  and names Select.
- Collapse trigger test now checks the `(max-width: 899px)` and
  `(max-width: 699px)` rules, the interim areas (`help help`, `record record`,
  `debug debug`, cards 1 + 2 in the row), 3 columns at 900 px, and still no
  `@container` rule.
- Hardware table tests: visible full-width scrollbar (`scrollbar-width: auto`,
  webkit 12 px rule), fixed shared columns with the role column hidden and
  role text still in the search data, and search-field height against the
  wrapped row height range. The old ch-based minimum-column test was removed
  with the ch-based column widths.
- Added the placeholder-fit and `(?)` help test (Endpoint, Operator note).
- Other 90 tests unchanged.

### H. Validation snapshot — round 6

- `node --check app.js`: exit 0.
- Selftest, local (`http://127.0.0.1:3001/?selftest=1`, temporary headless
  Chromium outside the repo): **SELFTEST PASS, 95 PASS / 0 FAIL**.
- Selftest, deployed preview
  (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`):
  **SELFTEST PASS, 95 PASS / 0 FAIL**.
- Deployment for the code commit:
  `d9a6f999-5bad-4c27-abc7-3d84a896ceff` (short `d9a6f999`, commit
  `2344cf65fec73f83680562281d6d81cb6bc9929b`, deploy success
  `2026-12-27T05:27:16Z`, alias
  `ui-device-confirm-stack-alt.toiki-web.pages.dev`, URL
  `https://d9a6f999.toiki-web.pages.dev`). Deployed `app.js`, `styles.css`,
  `index.html` sha256 prefix match local. The docs/screenshots commit after it
  is checked on the same alias after its own preview build.
- Full Mock flow, local and deployed at 900 × 900: 0 dialogs, 0 page errors;
  steps Mock → select parts → Select → `.bin` loaded → Flash with in-page
  confirm → "Flash complete — boot banner seen. Reconnect + identify before
  the next flash or backup." → M-02 1.6 s expected 50 **FAIL** duration → M-03
  10 s expected 50 **PASS** (+0.0%) → M-02 expected 80 **FAIL** rate +
  duration. Chips 3 (238/232/160 px; right edge 266/260/188 inside the 263 px
  hardware card); Copy hover label 34 px / button 65 px, click copied the
  session CSV; JSON schema 3, 5 export blobs, CSV 24 columns (deployed 59
  lines, local 61 lines incl. header), verdict rows fail/pass/fail, trace
  lines 83/500/76 (deployed) and 82/500/78 (local).
- Overflow (deployed): `document.scrollWidth === clientWidth` at 1240, 1200,
  1100, 900, 880, 760, 700, 699 and 390 px. Page heights: 1177 (1240, 1200),
  1237 (1100), 1342 (900), 1770 (880), 1778 (760), 1795 (700), 2242 (699),
  2341 (390).
- Column alignment: see A (1240/1200/900 measured for all three sections).
- Button bottoms (deployed): 1240 and 1200 idle `Backup = Flash = Select =
  Mock = 270.4 px` (height 27.6); 1100, 900, 880, 760, 700 `270.4` (1100) and
  `287.9` (900), `270.4` (880/760/700); at 699 and 390 (1 column) Firmware
  buttons 249.6 / 321 differ from Device buttons 370 / 441.4 because the cards
  are stacked; this is expected.
- Hardware table: see E; scrollbar CSS `auto`, bar colours accent (rgb 138, 90,
  16) on surface2 (rgb 237, 241, 246), 12 px webbar rule present.
- Placeholders: see D; no clipping at any measured width.
- Screenshots refreshed from the deployed pass-6 build in
  `docs/ui-review-alt/` (full page, scrollY 0): `desktop-900-idle.png`
  900 × 1342, `desktop-900-connected.png` 900 × 1615,
  `desktop-900-confirm.png` 900 × 1816, `desktop-900-flashed.png` 900 × 1632,
  `desktop-900-selftest.png` 900 × 3298, `mobile-390-idle.png` 390 × 2341,
  `mobile-390-confirm.png` 390 × 3092, `mobile-390-flashed.png` 390 × 2935.
  The 900 px idle, connected and 390 px idle screenshots were viewed: all
  three sections show either 3 columns (900) or 1 column (390), Endpoint shows
  the short placeholder with a `(?)` button, and the Operator note
  placeholder is fully visible.

### I. Unverified / open — round 6

- Real hardware flash/backup and real CDC measurement were not exercised (no
  board); all flow checks are mock.
- Touch (`hover: none`, `pointer: coarse`): the copy buttons stay hidden at
  rest on a mouse device; expansion, chip ×, table touch scroll and stacked
  device cards were not observed on a real touch device.
- BLE MIDI and Wi-Fi LAN RTP remain recorded identity fields only; no BLE or
  RTP transport code exists.
- Switchable USB modes: scoping note only, unverified, no firmware code.
- Hardware table height decision (132 px vs 170 px) is Kai's; six rows are not
  all visible at rest. At 900–1000 px and 700 px wrapped rows show 3 rows at
  rest. The headless browser uses overlay scrollbars, so the 12 px accent
  scrollbar was checked by CSS values, not seen on screen; check on a real
  desktop browser.
- Fonts: the headless Chromium font is wider than system UI fonts. Identity
  fits one line at 900 px with 17 px to spare in the headless font (297.8 px
  body vs 281 px threshold); a much wider font could still trigger the
  two-line stack at 900 px by design.
- Hardware table role column hidden at all widths; if the role must be visible
  in the table, the shared tracks or the model column need a Kai decision.
- Not tested with 3+ connected devices, long chips/features or a long
  flash-check message in the narrower Device card (315.8 px at 900 px; stacked
  device cards at ≤ 1199 px).
- Device/Session/Data at widths between the measured ones and fractional
  browser zoom were not tested.
- BOM ids A4–A6 are still assigned in list order; correct them if the real BOM
  differs.
- Background: the temporary headless Chromium and its system libraries stay
  under `/tmp/pw` (outside the repo); no project files or dependencies were
  added. The local Python server used for local checks is stopped after the
  pass.

## Round 7 — 2026-12-28: steps in Setup Help, growing hardware list, notes in Export, one heading rule, static Copy/Clear row, shared output box

Kai reviewed the pass-6 preview screenshots (six images: Device strip, Session
hardware card at 900, Data at 1100, Export help, Debugging hover copy twice).
Pass 7 answers items 1–6 on `ui/device-confirm-stack-alt`, preview only: no
merge, no PR, `main` and production untouched.

### A. Device: steps joined into Setup Help

**Feedback:** the full-width `Steps: put the board in download mode, press
Select, then pick a .bin and flash.` strip above the three Device cards goes
away; the steps go inside Setup Help as its opening content, with the
Download mode help below or integrated. Setup Help keeps the solo full-width
row in the interim layout.

**Decision / change:** `#connectPrep` (`.prep`, `.prep-mock`, `#prepMock`)
is removed from the page and from `applyMode()`. The Setup Help card body is
now:

1. `Steps: put the board in download mode, press Select, then pick a .bin and flash.` (`.mode-info-text`)
2. `Download mode: To update the device's image, hold BOOT, tap RESET, release BOOT, then press Select and pick the USB serial port.` (`.mode-info-text`, `<kbd>` keys)
3. `#infoMockNote` (mock mode only): `Mock mode: no board or download mode is needed. Press Select to add the simulated device; files are marked -mock.`

The transport-mode `(?)` (`#setupHelpBtn`, "Select talks to a real Feather
over WebSerial. Mock is a test mode…") moved to the Setup Help card header.
`#firmwareGrid` has three children only: `area-image`, `area-devices`,
`area-info`; the interim areas are still `"image devices" / "help help"`, so
Setup Help keeps its own full-width row at 700–899 px. The Device section
grid is now the first element under the section summary.

### B. Hardware build card uses the card height

**Feedback:** `Selected: none` sat at the bottom with empty space; the device
list should have a minimum number of visible rows and grow to fill the
remaining card height, without pushing the row taller, and without clipping
rows or the scrollbar.

**Decision / change:** `.hardware-stack` is a flex column
(`flex: 1 1 auto`), and `.component-table-wrap` changed from
`max-height: 132px` to `flex: 1 1 132px; min-height: 132px` (no max-height).
The card row height is still set by Identity/Record; the table takes the
space left over, so `Selected:` sits at the card bottom padding (9 px
including card border). `.build-chips` basis is 120 px so `Selected: none`
stays on one line at 900 px.

Measured idle (deployed), table wrap height / content height:

| Width | Table wrap | Scroll content | Scrollbar | Rows at rest |
|---|---|---|---|---|
| 1240, 1200, 1100, 760, 700 | 185 px | 183 px | none (all six fit) | 6 |
| 880 | 185 px | 183 px | none | 6 (single-line rows in the 378 px card) |
| 900 | 185 px | 216 px | yes | ~4.5 (wrapped rows) |
| 699, 390 (1 column) | 132 px | 146 px | yes | ~4 |

The 12 px accent scrollbar CSS, `tabindex="0"`, keyboard row focus and mouse
scroll are unchanged. In the selftest, the hardware card rows stay equal
height with Identity/Record (290/290/290 at 900 px with three chips
selected); with no chips selected the list grows from 132 to 172 px inside
the 290 px row.

### C. Session notes moved into Export

**Feedback:** remove the full-width Session notes card; Session becomes
Hardware build, Identity, Record only. Export gets two sub-blocks: Session
notes (its textarea) first, then the Export output block (stack id,
components, Download + `(?)`). Bottom-justify Download and `(?)`; keep equal
heights and column alignment across the three Data cards.

**Decision / change:** `area-notes` and the Session notes card are removed
from `#sessionGrid` (areas `"hardware identity record"`; interim
`"hardware identity" / "record record"`; 1 column below 700 px). Export
(`#export > .export-body`) is a flex column with two `.sub-block` children:

1. `.notes-block` — heading `Session notes` + `(?)` help, and `#s-note` as a
   two-row `<textarea rows="2">` (same id, same placeholder `Optional
   session note`, same `session.note` value in the JSON, still not in the CSV
   rows; autosave/restore unchanged).
2. `.output-block` — heading `Export output`, the Copy tool row, and
   `#exportBuildPreview` (canonical stack id + components).

The Download split button and `#exportHelpBtn` stay in `.export-actions`
and sit in a bottom action row (`margin-top: auto`): measured bottom gap
9 px inside the Export card at every tested width (7 px at 390 px where the
card owns its height). Data cards stay equal height (1240 and 1200: 374.2 px;
1100: 434.2 px; 900: 479.2 px) and the three sections still line up on the
shared column edges.

### D. Font audit

**Rule found:** card headings were three different styles:

- `.board-title` (Firmware, Device, Setup Help): sans, 12.5 px, weight 600,
  sentence case, text colour.
- `.subsection-title` (Hardware build, Identity, Record): sans, 12 px,
  weight 650, `text-transform: uppercase`, `letter-spacing: .04em`, muted.
- Data card summaries (Monitor, Export, Debugging): inherited `.panel >
  summary` (14 px, weight 600, sentence case), same as the Device/Session/Data
  section headings.

**Changed:** one rule for every card and sub-block heading —
`.board-title, .subsection-title, .sub-title, .data-grid .panel > summary
.panel-title { font-family: var(--font-sans); font-size: var(--fs-base);
font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--text);
line-height: 1.3 }` — 13 px / 600 / sentence case for all ten headings
(Firmware, Device, Setup Help, Hardware build, Identity, Record, Monitor,
Export, Debugging, Session notes, Export output). Section headings (Device,
Session, Data) stay 14 px / 600.

**Body, labels, monospace:** body 13 px sans; labels and field notes 12 px
sans; inputs, selects, buttons inherit sans; the new textarea uses
`font: inherit` (13 px sans) — no monospace form fields; monospace remains
only on `code`, `.mono` (12 px), the `.log` pre (12 px / 1.45) and the
`<kbd>` keys (11 px). Removed the `.prep` font overrides with the strip; no
other stray font-family or font-size overrides were found (`.help-pop` 12.5
px sans, pills 11 px sans, build chips 11 px sans).

### E. Copy/Clear and tooltip styling

**Feedback:** the hover copy button overlapped the log text, the icon
overlapped the label, tooltips were clipped by the card edge and the `(?)`
help ran off the card.

**Decision / change:**

- The overlay is gone: `.output-tools` is a static, right-aligned row above
  the output box (inside `.output-wrap`, before `#exportBuildPreview` /
  `#log`). It is always visible at rest (no hover-reveal, no collapsing
  label). Copy and Clear are labelled `btn btn-small` buttons: same height
  24 px, padding 2 px 8 px, 12 px / 600 font, 1 px border, 6 px radius;
  Copy 65 px wide with the 14 px copy icon, Clear 48 px with the danger
  ghost border. Copy keeps the 2 px dashed help underline used by Download
  and other help buttons; Clear has no tooltip. Nothing overlaps the box
  text at any width.
- Tool-button tooltips (Copy CSV, Copy log) open above the tool row and are
  clamped to the viewport, so they never cover the log or output box text;
  they can overlap the card header (or the gap above the card) while shown.
  Measured at 900, 760 and 390 px: `coversBox: false` for both Copy
  tooltips.
- `(?)` help panels: `position()` now caps `max-width` to the trigger card
  width − 8 px (also `min(340px, 100vw - 16px)` in CSS) and clamps left/top
  into the card when the card fits in the viewport, otherwise into the
  viewport. Measured: all panels inside the viewport at 900/760/390 px; the
  Export `(?)` panel stays inside the 316 px Export card at 900 (296–604 px)
  and the 722/700 px Debugging card at 760; at 390 the long Export panel is
  338 px wide inside the card width, clamped to the viewport when the card
  is scrolled off-screen. Selftest clicks five `(?)` buttons and checks
  viewport/card containment.

### F. Output box sizing and styling

**Feedback:** Monitor plot, Export output box and Debugging log differed in
height, border, radius, background and fill of the card; give them one rule,
fill width and height, bottom-align action rows, no clipping or giant empty
boxes.

**Decision / change:** one `.output-box` rule on `#traceChart`,
`#exportBuildPreview` and `#log`: `width: 100%; min-height: 112px; padding:
6px 8px; border: 1px solid var(--border); border-radius: var(--radius-md);
background: var(--bg)`. Data card bodies are flex columns
(`.data-grid > .panel` flex, `::details-content` flex, `.panel-body` flex),
so each box grows to fill the card height; `.export-body .export-actions`
uses `margin-top: auto`; `.log` lost its 180 px max-height and 88 px minimum
and is `flex: 1 1 112px`; the canvas is `flex: 1 1 112px` and `drawChart()`
now draws in the content box (canvas rect minus padding and border). The
Monitor plot keeps its deliberate `#0d1014` dark fill inside the same themed
frame (6 px top/bottom, 8 px left/right ring); the old 120 px rule at ≤ 820 px
is removed.

Measured idle (deployed), box heights and card heights:

| Width | Monitor plot | Export output | Debugging log | Card heights (Monitor / Export / Debugging) |
|---|---|---|---|---|
| 1240, 1200 | 112 | 166.8 | 296.2 | 374.2 / 374.2 / 374.2 |
| 1100 | 112 | 226.8 | 356.2 | 434.2 / 434.2 / 434.2 |
| 900 | 112 | 271.8 | 401.2 | 479.2 / 479.2 / 479.2 |
| 880, 760, 700 | 112 | 226.8 | 112 (own full row) | 434.2 / 434.2 / 190 |
| 699, 390 | 112 | 112 | 112 | 417.4 / 319.4 / 190 (699), 430.2 / 315.4 / 186 (390) |

No horizontal overflow in any box; the Export action row bottom gap is 9 px
(7 px at 390).

### G. Pass-6 behaviour kept

- Shared column template `minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr)`:
  3 columns at ≥ 900 px, interim 700–899 px (card 3 full row: Setup Help,
  Record, Debugging), 1 column below 700 px; no `@container` rules.
- Column alignment across Device/Session/Data at 1240/1200/1100/900/880/
  760/700 (left edges and widths identical across sections, measured).
- Short placeholders with full examples in `(?)`: Endpoint
  `/dev/cu.usbmodem` (111 px text in 162 px inner width at 900, 210 px at
  390), Session notes `Optional session note` (126 px in 280 px at 900,
  336 px at 390, 352 px at 760); no clipping.
- `node --check app.js` exit 0; Mock flow (in-page confirm, flash, M-02
  short run fail, M-03 10 s pass, CSV/Trace/JSON download, CSV copy, log
  copy + clear) at 900 and 390 with 0 dialogs and 0 page errors.
- Local server stopped after the pass (PID file `/tmp/http3001.pid`).

### H. Selftest changes (95 → 98 tests) and validation snapshot — round 7

**Selftest updates:** Setup Help steps-first test (replaces Download-mode
first); no `.prep/#connectPrep/#prepMock`; Session has three areas and no
Session notes card; notes in Export as first sub-block (second Export output)
with `<textarea>`; JSON carries the notes value; Firmware group has three
cards and no strip; hardware list min-height 132 / flex-grow / grows in the
row / `Selected:` at card bottom / equal card heights; heading rule for all
10 headings; Copy/Clear static row, same size, above box, no overlap; chart
size in content box; output-box shared rule + fill + Export actions bottom;
five `(?)` panels contained; hardware table columns/role/rows unchanged.

**Commands and results:**

- `node --check app.js` → exit 0.
- Local selftest (`http://127.0.0.1:3001/?selftest=1`, 900 × 900, temporary
  headless Chromium): **98 PASS / 0 FAIL**, title `SELFTEST PASS`.
- Deployed selftest (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`,
  900 × 900): **98 PASS / 0 FAIL**, title `SELFTEST PASS`.
- Mock flow, local and deployed, 900 × 900: 14 steps OK, 0 dialogs, 0 page
  errors; in-page confirm → "Flash complete — boot banner seen. Reconnect +
  identify before the next flash or backup."; M-02 1.7 s expected 50
  `done — fail`; M-03 10 s `done — pass`; CSV 41 lines, 24 columns; Trace
  CSV 2 files; JSON schema 3, 2 stops; copy CSV and copy log succeeded;
  Clear emptied the log. Mock flow at 390 × 900 (local and deployed): 0
  dialogs, 0 page errors; CSV 40–41 lines, 24 columns.
- Overflow (deployed, idle): `document.scrollWidth === clientWidth` at 1240,
  1200, 1100, 900, 880, 760, 700, 699 and 390 px. Page heights 1061 (1240,
  1200), 1121 (1100), 1166 (900), 1690 (880), 1728 (760, 700), 2379 (699),
  2479 (390) — the 900 px page is 176 px shorter than round 6 (1342) because
  the helper strip and the Session notes row are gone and the three Session
  and Data cards now share rows.
- Column widths (deployed): 1240 `369.4 / 443.3 / 369.4`; 1200
  `356.9 / 428.3 / 356.9`; 900 `263.1 / 315.8 / 263.1`; interim 880
  `378.2 / 453.8 / 842`, 760 `323.6 / 388.4 / 722`, 700 `296.4 / 355.6 /
  662`; 699/390 single `661 / 661` and `364 / 364`. Left edges and widths
  identical across all three sections at every width (`aligned: true`).
  Backup = Select button bottoms equal at 1240/1200/1100/900/880/760/700
  (236.4, 236.4, 236.4, 236.4, 215.6, 236.4, 236.4); differ at 699/390
  (cards stacked) as before.
- Fonts (deployed computed): all card and sub-block headings sans, 13 px,
  weight 600, `text-transform: none`, `letter-spacing: normal`, text colour.
- Output boxes (deployed): identical border, radius 6 px, background,
  padding 6/8 px, min-height 112 px; heights per the table in F.
- Copy/Clear (deployed): Copy 65 × 24 px, Clear 48 × 24 px, icon 14 × 14 px;
  tool rows 24 px above the boxes.

**Deployment:** code commit `feeac4e` on `ui/device-confirm-stack-alt`
(deployment `31c4192e-b98d-4e98-9ac4-7214334e0045`, short `31c4192e`, build
and deploy success 2026-12-28T04:26:20Z, aliased to
`https://ui-device-confirm-stack-alt.toiki-web.pages.dev`, URL
`https://31c4192e.toiki-web.pages.dev`). Deployed hashes match local:
`app.js` `6f6d4020223334d9…`, `styles.css` `543785ab251bdf3d…`, `/` (index)
`3bbd48ea46f09d5e…` (fetched with `Cache-Control: no-cache`; `/index.html`
308-redirects to `/`).

**Screenshots refreshed from the deployed pass-7 build** in
`docs/ui-review-alt/` (full page unless noted): `desktop-900-idle.png`,
`desktop-900-connected.png`, `desktop-900-confirm.png`,
`desktop-900-flashed.png`, `desktop-900-selftest.png`,
`desktop-900-data-hover.png` (viewport, Debugging Copy hover with tooltip),
`mobile-390-idle.png`, `mobile-390-connected.png`,
`mobile-390-confirm.png`, `mobile-390-flashed.png`,
`mobile-390-selftest.png`, `mobile-390-export.png` (viewport, Export two
sub-blocks), `mobile-390-debug-hover.png` (viewport, Copy hover + tooltip).
Viewed from the deployed build: `desktop-900-idle.png`,
`desktop-900-data-hover.png`, `mobile-390-idle.png`, `mobile-390-export.png`,
`mobile-390-debug-hover.png`. They show 3 columns at 900 and 1 column at 390;
Setup Help with Steps then Download mode and the header `(?)`; Hardware build
with the list grown and `Selected: none` on one line; Export with Session
notes then Export output and the bottom Download row; Copy/Clear in a row
above the box; identical headings; the dark Monitor plot in the same frame.

### I. Unverified / open — round 7

- Real hardware flash/backup and real CDC measurement were not exercised (no
  board); all flow checks are mock.
- Touch (`hover: none`, `pointer: coarse`): chip × target, table touch
  scroll, stacked device cards and the Copy/Clear rows (present at all widths
  here) were not observed on a real touch device.
- `::details-content` flex fill (Chromium 131+) is what stretches the Data
  output boxes and bottom-justifies the Export action row; Firefox 151 and
  Safari were not tested and would keep the 112 px boxes without filling.
- Copy/Clear tooltips open above the tool row; when the card is at the top of
  the viewport they can overlap part of the card header (not the box text).
  The long Export `(?)` panel is 338 px wide at 390 px and stays in the
  viewport; when the card is scrolled off-screen it is clamped to the
  viewport, not the card.
- Hardware list: at 900 px wrapped rows leave the bottom row partly visible
  at the scroll fold; in one column (699/390) the 132 px floor shows about
  four rows. The headless browser uses overlay scrollbars, so the 12 px
  accent bar was verified by CSS values, not seen on screen.
- Fonts: the headless Chromium font is wider than system UI fonts. Identity
  fits one line at 900 px in the headless font; a much wider font could still
  trigger the two-line stack at 900 px by design.
- Hardware table role column hidden at all widths; BOM ids A4–A6 assumed in
  list order; 3+ connected devices/long names untested; widths between the
  measured ones and fractional zoom untested.
- BLE MIDI and Wi-Fi LAN RTP remain recorded identity fields only; USB modes
  scoping note only.
- Not tested: `localStorage` sessions saved in pass 6 with a note (textarea
  restore uses the same id/value path and selftest covers the JSON value).
- Background: the temporary headless Chromium and its libraries stay under
  `/tmp/pw` (outside the repo); no project files or dependencies were added.
  The local Python server used for local checks is stopped after the pass.

## Round 8 — 2026-12-29: hardware list fits its entries, selected bubbles stack upward, Copy/Clear below boxes, 30 px data row grid, themed chart, 15 s M-02 starter, font audit

Kai tested the round-7 preview and sent feedback on the Session/Data screen
(screenshot at 1184 px, light theme): the hardware list gives itself extra
space instead of only what the entries need and fills the card width; there
should be room under the table for upward-filling bubbles, one per selected
part; Copy / Copy+Clear should sit below the table or box when not embedded in
them; the starter rows of Monitor, Export and Debugging do not line up; the
chart readout has artifacts and should be a grid over a transparent base with
a semi-transparent background that works in dark, light and sepia; the 60 s
M-02 starter is too long; and font family/size/weight/case should be
consistent. Pass 8 answers those items on `ui/device-confirm-stack-alt`,
preview only: no merge, no PR, `main` and production untouched.

### A. Hardware build list only as tall as its entries; stroke width cap; upward-filling bubbles

**Feedback:** max space for the stack should not mean extra space when it is
not warranted (filtered entries, or all entries with the last one visible).
The table should have a max width that sets its content size instead of
filling the card, and room should stay under the table for bubbles that fill
upward, one per selected item, each removable on its own.

**Decision / change:**

- `.hardware-stack` has a 336 px border-box max width (= 320 px content with
  8 px body padding), so the search row, table and bubbles share one 320 px
  column on wide cards and stop at the card edge on narrow ones.
- `.component-table-wrap` no longer has `min-height: 132px` or `flex: 1 1
  132px`. It is `flex: 0 0 auto; max-height: 224px; overflow-y: auto` (x is
  hidden): height equals the visible rows (filtered or all, last entry
  visible) and only scrolls when entries exceed six wrapped rows. The table
  font is 12 px (was 12.5 px).
- `Selected:` sits at the card bottom (`margin-top: auto` on `.selected-block`).
  Bubbles are `.build-chip` rows in a `column-reverse` flex column: one per
  row, full column width, name left, Adafruit model right-aligned, × at the
  right. `#selectedNone` ("Selected: none") shows in the bottom label row
  only while nothing is picked; `#clearComponentsBtn` (`Clear all ×`) is now
  danger ghost like the other Clear buttons.
- Where the Session row has height to spare, one bubble sits lower than three
  and the stack fills upward from the bottom. Where the wrapped table at
  900 px or several bubbles exceed the row (set by Identity/Record), the
  Session row grows equally for Hardware build, Identity and Record instead
  of clipping.
- Selftest with no chips: 6 rows fit with no scroll at every width — wrap
  144 px at 1240/1200/1100/880/760/700/699/390 px, 194 px (wrapped rows) at
  900 px; width 320 px at 1240–1200, 308 at 1100, 306 at 760, 278 at 700,
  245 at 900. Filtered to `bmp5`: wrap 26 px (one row). Cards (none): 282 px
  at 1240–700, 302 px at 900, 252/282/282 px at 699/390 (one column, cards
  not paired). Bubbles at 1240: 0 → 282 px cards, 1 → 282 px (bubble anchored
  at the card bottom), 3 → 337.8 px cards; at 900: 0 → 302.2, 1 → 328.2,
  3 → 388.2 px; card-bottom gap to `Selected:` 9 px in every state.

### B. Copy / Clear below each box and consistent everywhere

**Feedback:** put Copy and Copy/Clear below the table/box if they are not
embedded in the Debugging or Export output boxes; check every Copy and Clear
on the screen, including Session notes, Export output and Debugging.

**Decision / change:** the `.output-tools` row moves from above the box to
below the box in all three places, and Session notes gains its own pair:

| Block | Box | Tools below the box |
|---|---|---|
| Session notes | `#s-note` textarea | `#copyNoteBtn` Copy, `#clearNoteBtn` Clear |
| Export output | `#exportBuildPreview` | `#copyCsvBtn` Copy |
| Debugging log | `#log` | `#copyLogBtn` Copy, `#clearLogBtn` Clear |

All five are `btn btn-small`, 24 px tall, 12 px sans, same padding, radius,
border width and hover rule; Copy buttons carry the 14 px `copy-icon` and
the 2 px help underline, Clear buttons have no icon and use the danger ghost
border (`btn-danger-ghost`, also applied to hardware `Clear all ×`). Copy on
Session notes copies the note textarea (logs "Session note copied to
clipboard."); Clear empties the textarea and persists. Copy/Log help texts
no longer say "hover over it and it expands". Tool-button tooltips now open
below the tool row (so they never cover the box now that the buttons are
below it); only when the viewport bottom has no room do they move above the
row, and only if that clears the box, else they clamp to the viewport
bottom. Measured at 900/760/390 px: Copy/Clear on note, CSV and log all sit
below their box, tooltips `coversBox: false` and inside the viewport.

### C. One 30 px data row grid — Monitor, Export, Debugging line up

**Feedback:** no straight lines between the starter rows of Monitor, Export
and Debugging; a line-height fix for styling consistency.

**Decision / change:** tokens `--data-row: 30px` and `--data-line: 30px`
(26 px control/row + 4 px gap).

- Monitor `.field` rows are `min-height: 30px` with row gap 0 (controls stay
  26 px, centred, so the visual gap between controls is still 4 px).
- Export `.sub-head` rows are `min-height: 30px; margin-bottom: 0`.
- Text lines inside the three output boxes use `line-height: 30px` with no
  vertical box padding (`.output-box` padding `0 8px`); `.build-preview`
  lines lost their 1 px margins; `.log` lost its 1.45 line-height.
- Result: first-row centres at 1240 px are 690.4 / 690.4 / 691.4 px
  (Monitor field / Export Session-notes head / Debugging first log line);
  at 900 px 710.6 / 710.6 / 711.6 px; row step in Monitor is 30 px. In the
  interim layout Monitor and Export share the row (880 px: 1058.6 / 1058.6,
  Debugging on its own row at 1510.0; 760 px: 1096.9 / 1096.9, 1548.3). In
  one column the cards are stacked, so alignment is per card.

### D. Monitor plot: transparent gridded canvas on a semi-transparent theme background

**Feedback:** a gridded layout over a transparent base with a semi-transparent
background colour that works in dark, light and sepia for the to-be-populated
readout; remove the artifact.

**Decision / change:** `.output-box` background is now
`color-mix(in srgb, var(--bg) 72%, transparent)` for all three boxes. The
Monitor canvas clears to transparent (no `#0d1014` fill) and draws directly on
that box: a 30 px square grid, the baseline and the trace, all coloured from
CSS variables at draw time (`--border`, `--text`, `--muted`, `--accent`,
`--surface`). `initTheme()` calls `drawChart()` on every theme change so the
plot follows dark / light / sepia / auto. The empty state (title, wrapped
hint, protocol line) sits on the same 30 px row grid on a semi-transparent
theme-surface plate (`--surface` at 0.9 alpha, 1 px `--border` stroke) that
hides the grid behind the text; in a short 112 px box with wrapped lines the
band height tightens so nothing clips. The hint and protocol lines wrap to the
plot width; `EMPTY_CHART_PROTOCOLS` is shortened from "M-02 at-rest null ·
M-03 gentle breath" to "M-02 at-rest null · M-03 breath" so it fits one line
at 900 px. Selftest checks: canvas corner pixel alpha 0 (transparent), box
background alpha 0.72, and `chartColors()` text/surface differ between dark,
light and sepia. Viewed from the deployed build in light theme (screenshots)
and locally at 900/390: grid and plate are readable, no line runs through
text, no clipped hint.

### E. M-02 starter duration 15 s (was 60 s)

**Feedback:** 60 s of starter data is too long; pick a much shorter default
for M-02 at-rest null, keep the field editable, say what and why.

**Decision / change:** `DEFAULT_DURATION_S = { "M-02": 15, "M-03": 10 }` in
`app.js`; the M-02 option now reads `M-02 · at-rest null (15 s)`, the
Duration input defaults to `value="15"`, and the Test change handler and
`startMeasure` fallback use the table. The field stays editable (min 2,
max 300). Why 15 s: at the 50 Hz mock/expected bench rate it gives 750 samples
— enough to see the at-rest noise floor and short-term drift for the M-02
p-p ≤ 0.11 hPa gate — while cutting the wait to a quarter of the old run;
M-03 keeps the ~10 s gentle-breath window. Selftest: the Test-change test
expects 15 and 10, the duration gate tests now use 12 s and 14 s against a
selected 15 s, and the mock trace fixtures use 15 s (750 samples). The Mock
flow's first run reads Duration 15 without touching the field.

### F. Font audit across the screen

**Feedback:** font consistency and sizing across areas; emphasis/font type/
family consistency.

**Decision / change:** one sans family (`--font-sans`), with these tiers —
section headings Device/Session/Data 14 px/600 (unchanged from pass 7); all
card and sub-block headings 13 px/600 (pass-7 rule kept); labels, values,
helper text, chips, table cells, small buttons, output text and
record/identity lines 12 px (`--fs-sm`); controls (inputs, selects,
textareas) 12.5 px sans on 26 px rows in Session and Monitor; pills and table
headers 11 px. Changes made: selected chips 11 → 12 px; component table
12.5 → 12 px; component phase note 11 → 12 px; chip × 13 → 14 px (same as
`.x-btn`); `.live strong` 13 → 12 px/600 (was the one 13 px value in the
monitor readout); `.devtable td.mono` (MAC) and `.dev-sub` 11 → 12 px with
col-mac 122 → 130 px; helper text under the monitor uses an 18 px line-height.
Monospace stays only for `code`, `.mono`, the log and `kbd` (12 px). Selftest
adds a font audit: 12 sampled text elements are the body sans family at
12 px (log mono) with `.live strong` 600, and inputs/select/textarea are
12.5 px sans with 26 px rows in Monitor/Session.

### G. Pass-7 behaviour kept

3 columns at 900 px and wider, interim 2-track rows 700–899, one column below
700, shared column tracks and aligned edges, Setup Help steps + Download
mode, Device/Session/Data order, Monitor/Export/Debugging order, one heading
rule, shared output box rule, `(?)` panels clamped to card/viewport, in-page
confirm, shared device, owned-part picker, canonical stack id, export schema
v3 unchanged, selftest passing. Device table: MAC column widened to 130 px
for the 12 px mono value; still no horizontal scroll at any measured width
(`sw == cw` at 1240/1200/1100/900/880/760/700/699/390).

### H. Selftest changes (98 → 103 tests) and validation snapshot — round 8

Removed/replaced: the pass-7 "132 px min, grows to fill" test, its growth
gaps and "Selected sits at the card bottom" phrasing, the 60 s fixtures and
gates (now 15 s), the "row above the box" copy assertions. Added: hardware
fit (content height ≤ cap, all six visible with no scroll, one filtered row
= 26 px, width cap 320 px), bubble stack (one per row, below table, anchored
to card bottom, upward where the row has spare height, grow-otherwise-equal,
no clipping), Copy/Clear below each box with five consistent buttons
(incl. Session notes), 30 px row/line grid and first-row alignment, transparent
themed chart with theme-difference check, font audit, and a keyboard/mouse
scroll test that temporarily caps the list at 48 px (since six parts now fit).

- `node --check app.js` exit 0.
- Local selftest (`http://127.0.0.1:3001/?selftest=1`, temporary headless
  Chromium 131): 900×900, 1240×900, 760×900 and 390×844 all **103 PASS /
  0 FAIL**, title `SELFTEST PASS`.
- Deployed selftest (`https://ui-device-confirm-stack-alt.toiki-web.pages.dev/?selftest=1`):
  900×900 and 390×844 **103 PASS / 0 FAIL**.
- Mock flow, deployed, 900×900 and 390×844: 0 dialogs, 0 page errors;
  Duration default 15; Data Rate set to 50 Hz → M-02 **PASS** (750 samples),
  M-03 **PASS** (750 samples); CSV 41 lines × 24 columns, stops 0/1; JSON
  schema 3, 2 stops (`M-02:pass`, `M-03:pass`). With the default 80 Hz
  expected rate both mock tests FAIL on the rate gate (50 vs 80 Hz), as
  designed.
- Deployed overflow at 1240 / 1200 / 1100 / 900 / 880 / 760 / 700 / 699 /
  390: `scrollWidth == clientWidth` at every width; page heights 1068 / 1068
  / 1128 / 1193 / 1696 / 1734 / 1734 / 2453 / 2555. Columns: 1240
  `369.4 / 443.3 / 369.4`; 1200 `356.9 / 428.3 / 356.9`; 900
  `263.1 / 315.8 / 263.1`; interim 880 `378.2 / 453.8 / 842`, 760
  `323.6 / 388.4 / 722`, 700 `296.4 / 355.6 / 662`; all three sections share
  the same column edges. Data cards idle: 380 px at 1240/1200 (boxes
  112/127/302), 440 at 1100 (112/187/362), 485 at 900 (112/232/407), 440 /
  440 / 190 at 880–700 (112/187/112), 112 px boxes in single column.
- Copy/Clear hover check, deployed, 900/760/390: tooltips for note, CSV and
  log Copy open below the tool row (`coversBox: false`, in viewport).
- Hardware wrap/stack measurements, deployed/local, as in section A.
- Weighted first-row alignment deployed, as in section C.

**Deployment:** code commits `423da50` (deployment
`c71fe669-627b-4433-a041-a749f540fe64`, short `c71fe669`) and `aaf977b`
(deployment `63f32cca-c9ee-4d89-84e5-fda49410d2b7`, short `63f32cca`), both
on `ui/device-confirm-stack-alt`, build and deploy success, aliased to
`https://ui-device-confirm-stack-alt.toiki-web.pages.dev`. Docs commit and its
deployment follow this entry (recorded in the handoff report). `aaf977b`
wraps the chart empty-state hint to the plot width after the first 900 px
screenshot showed the hint clipped. Deployed hashes match local: `app.js`
`62cb090df82ebf8f…`, `styles.css` `dcc2fcfa6feeefa3…`, `/` (index)
`7e493600c0b9fa02…` (`/index.html` 308-redirects to `/`).

**Screenshots refreshed from the deployed `aaf977b` build** in
`docs/ui-review-alt/` (full page unless noted): `desktop-900-idle.png`,
`desktop-900-connected.png`, `desktop-900-confirm.png`,
`desktop-900-flashed.png`, `desktop-900-selftest.png`,
`desktop-900-data-hover.png` (viewport, Debugging Copy hover with tooltip
below the buttons), `mobile-390-idle.png`, `mobile-390-connected.png`,
`mobile-390-confirm.png`, `mobile-390-flashed.png`,
`mobile-390-selftest.png`, `mobile-390-export.png` (viewport, Export two
sub-blocks with Copy/Clear below each box), `mobile-390-debug-hover.png`
(viewport, Copy hover + tooltip below the log). Plus local review shots at
1184 px with 0 / 1 / 3 bubbles and the `bmp` filter, in light theme.
Viewed from the deployed build: `desktop-900-idle.png`,
`desktop-900-data-hover.png`, `mobile-390-export.png`,
`mobile-390-debug-hover.png`; viewed locally: 1184 px 3-bubble and filtered
states, 900/390 chart states. They show the hardware table sized to its
entries with a capped width, stacked bubbles above `Selected:` and
`Clear all ×`, Copy/Clear rows below Session notes / Export output /
Debugging log, the first rows of Monitor, Export and Debugging on one line,
the 30 px output line grid, the themed gridded chart with the wrapped hint
inside the plot, the `M-02 · at-rest null (15 s)` test option (clipped inside
the 151 px select at 900 px).

### I. Unverified / open — round 8

- Real hardware flash / backup / CDC measurement were not exercised (no
  board); all flow checks are mock. Kai's next hardware step: P1 USB path with
  only the sensor, STEMMA QT cable and ESP32-S3 board, using the updated
  firmware bin.
- Touch (`hover: none`, `pointer: coarse`): chip × target, table touch
  scroll, stacked device cards, Copy/Clear touch sizes and tooltips were not
  observed on a real touch device.
- Hardware list scrollbar: with six parts the list fits at all measured
  widths, so the accent scrollbar was only exercised by a temporary 48 px cap
  in the selftest; the headless browser uses overlay scrollbars, so the
  12 px bar was checked by CSS values, not seen on screen. Bubbles beyond the
  row height grow the Session row equally; states above three bubbles were
  not measured. 3+ connected devices/long names still untested.
- At 900 px the Monitor Test select (≈151 px) clips the option text
  `M-02 · at-rest null (15 s)` to `M-02 · at-rest null (`. The Duration field
  still shows 15 and the option is complete at 390 px. Not changed.
- Monitor plot theme colours, semi-transparent box background (`color-mix`)
  and the grid were only seen in Chromium; Firefox 151 and Safari would keep
  the 112 px boxes without filling (`::details-content`) and were not tested.
  Dark and sepia themes were checked by `chartColors()` values and the selftest
  pixel checks, not by screenshots; the refreshed screenshots are light theme.
- Tooltips clamp to the viewport bottom when the tool row is at the very
  bottom of the viewport and can briefly cover the buttons; not measured at
  fractional zoom.
- The log lines now use a 30 px line-height, so the same log needs more
  vertical space than in round 7 (wrapped words at 900 px show more air).
- M-02 starter 15 s is Kai's call to confirm (or pick another value); the
  `(15 s)` option label clipping at 900 px is open if Kai wants it shortened.
- BLE MIDI and Wi-Fi LAN RTP remain recorded identity fields only; USB modes
  scoping note only.
- Background: the temporary headless Chromium and its libraries stay under
  `/tmp/pw` (outside the repo); no project files or dependencies were added.
  The local Python server used for local checks is stopped after the pass.

## Round 9 — hardware-test bug fixes on the alt branch (2026-12-29, round 9)

Follow-up after Kai tested the alt preview on a real Feather ESP32-S3 TFT + BMP585
(SEN-01 fixed firmware, ~100 Hz). Visual design unchanged; no firmware changes.

1. **Flash/Identify to Measure handoff.** `closePort()` now confirms the port
   really closed (esptool `Transport.disconnect` first, then up to 3 close
   attempts until `readable`/`writable` are empty) and `openSerialPort()` closes
   a stale open port and retries up to 3 times on `InvalidStateError`. After a
   flash, `releaseTransportKeepDevice()` runs before and after the banner read so
   esptool's transport is gone before the banner port opens. Stop and the
   duration timeout release the reader, wait for the lock, close the port and log
   "Serial port released."; on a failed open the device row is kept and the log
   says to press × to release it. `verifyAfterFlash()` and `realMeasure()` both
   use these helpers. Tested with a fake WebSerial port in the selftest; not on
   real hardware. Open: on Windows a close/reopen after Select may still pulse
   DTR/RTS on some drivers; the clean path is × then Start.
2. **Raw serial view.** Every serial line is captured (`recordRawLine`, cap 6000)
   with a kind (boot / diag / bad / header / row) during the after-flash banner
   read and during Measure. New `Raw serial` toggle button in the Debugging tool
   row shows them all in the log box, plus a `+N older dropped` count; toggling
   back restores the page log. Bad lines are still counted and the first three
   are logged; valid-row parsing is unchanged; bad/boot lines never fail a run.
3. **After-flash banner.** `SUPPORTED_BANNERS` = `Custom Controller`,
   `SEN-01 bring-up`; `detectBanner()` accepts either, the advisory text lists
   both, and the Device verify cell shows the banner name.
4. **Expected Data Rate.** `DEFAULT_EXPECTED_RATE = 100` (fixed SEN-01 rate),
   editable, helper shows 100. Changing the field calls `recalcLastVerdict()`:
   the last stop's metrics, verdict, reason and measured text are recomputed
   from its stored trace, the result panel updates and the log says the verdict
   was recomputed (rerun for a fresh measurement). No stale verdict remains.
5. **Timestamp reset / gap / elapsed.** `traceTiming()` splits rows into
   segments at every backward timestamp jump, keeps every row, sums covered span
   per segment (never negative), counts resets and forward gaps (>2x median dt,
   `gap_max_ms`). The elapsed timer is wall-clock run time clamped to the
   duration (never negative). `computeMetrics()` carries `resets`, `segments`,
   `gap_max_ms`, `data_warning`, `quality`. A reset or gap is shown in the new
   Data quality row and added to the verdict reason
   (`data quality: data dropout or board reset during run; possible cable, USB
   or power glitch (...)`), so the run FAILs and is never auto-passed; with rows
   present the message is never "no usable samples". Rate >10% and short
   duration still FAIL as before; bad rows still ignored.
6. **Export lockout removed.** Export needs only one completed stop. `identity()`
   takes `bin_sha256` from the last completed flash (`toiki-last-flash`), else the
   valid `.bin` loaded in this tab, else `unreported`; `hardware_build_id` and
   `components` become `unreported` when unknown and are listed in
   `unreported_fields`/the unreported column. `validateCsv()` accepts
   `unreported` for those three columns (schema v3, 24 columns unchanged).
   Completed stops (with trace rows, last 12) persist in `localStorage`
   `toiki-runs` and `restoreRuns()` restores them on load, so a reload without a
   `.bin` still shows the run, the result panel and enabled export buttons.
   Trace CSV, session CSV, JSON and Copy all include failed/partial runs;
   `trace.quality`, `trace.resets`, `trace.gap_max_ms` rows and JSON
   `quality_notes`/`requested_duration_s` carry the warning; `sessionJson`
   keeps schema 3.
7. **Verdict vs data quality.** Graded verdict (PASS/FAIL + reasons) stays in
   the Verdict row and `stop.verdict`; the dropout note has its own Data quality
   row and `trace.quality` row, and also fails the run.

Selftest 103 → 113 checks: 113 PASS / 0 FAIL in local headless Chromium at
900x900, 1240x900, 760x900 and 390x844. New checks: SEN-01 banner accepted;
100 Hz default and editable; rate-change recompute (200 fails, 100 passes at
100 Hz, back to 200 fails); timestamp reset keeps both segments, covered 15.0 s,
rate 100, FAIL with data-quality warning, never "no usable samples"; gap count
and longest gap; elapsed never negative; raw toggle shows boot/diag/bad/rows
and toggles back; stale open port closed before open, Stop close, retry on
"already open"; partial/failed run exportable with no .bin and no build id
(bin SHA carried or unreported, schema valid, dropout noted, reload restore).
Mock flow at 900 and 390: 0 dialogs, 0 errors, flash banner seen, export after
reload enabled with no .bin, bin SHA carried, JSON schema 3. Local files in
`/tmp/pw` only. Unverified: real hardware port handoff, real SEN-01 stream,
touch, Firefox/Safari.

## Round 10 — reset-line release before close, host-time coverage, visual check (2026-12-29, round 10)

1. **Port reset on first Start.** Added `clearResetSignals(port, stage)`, a
   guarded `port.setSignals({ requestToSend: false, dataTerminalReady: false })`
   for Espressif USB-JTAG only (`VID 0x303a`, `PID 0x1001`; RTS then DTR). It
   runs right after `openSerialPort()` opens and before every close attempt in
   `closePort()` (with or without an esptool transport), covering the shared
   Select→Start handoff, Stop, banner read and disconnect. A `setSignals` throw
   is logged as a warning and the close/open continues; other USB IDs are not
   touched. Fake-port selftest covers open call order, close call order,
   non-JTAG untouched, and throwing `setSignals`. Unverified on hardware.
2. **Coverage grading.** `computeMetrics(rows, badRows, expectedHz,
   hostElapsedS)` adds `covered_s`, `host_elapsed_s` (host wall time Start to
   finish) and `coverage_pct = min(100, covered_s / host_elapsed_s * 100)`.
   `finishMeasure` records `hostElapsedS`; `recalcLastVerdict` keeps it. Data
   quality row: `coverage 99.3% (3.0 s of 3.0 s) · resets 0 · longest gap 0 ms
   — OK` (warning prefix when dropout/reset). CSV rows `trace.covered_s`,
   `trace.host_elapsed_s`, `trace.coverage_pct`; JSON metrics carry the same.
   Pass/fail rule unchanged; incomplete data still FAILs; every row kept.
3. **Visual check.** Screenshots at 900 and 390 after a mock run (Data section
   and Raw serial view). Found and fixed: Data quality value squeezed into a
   169 px column at 900 px (6 lines). `#mQualityRow` now stacks label above a
   full-width value; clean text ends `— OK`. Re-measured: 900 value 241 px, 2
   lines; 390 value 350 px, 2 lines; no clipping, no overlap, no horizontal
   scroll. Raw serial button 75x24 in the Debugging tool row, no overlap with
   Copy/Clear, active state visible. Files:
   `docs/ui-review-alt/round10-900-data.png`, `round10-390-data.png`,
   `round10-900-raw.png`, `round10-390-raw.png` (viewed).

Checks: `node --check app.js` OK; selftest 115 PASS / 0 FAIL local at 900 and
390 (was 113; +2: ESP32-S3 USB-JTAG signal clear order and guard; coverage
grading and export rows); mock export flow at 900: 0 dialogs, 0 errors,
coverage shown (`coverage 98.9% (2.0 s of 2.0 s) · resets 0 · longest gap 0 ms
— OK`), export after reload with no `.bin` enabled, CSV 24 columns, JSON
schema 3, bin SHA carried. Unverified: real hardware (reset-line fix, first
Start, SEN-01 stream), touch, Firefox/Safari.

## Round 11 — single device session, port state machine lock, auto-reconnect during a run (2026-12-31, round 11)

1. **One selected device/stack.** Device card and Monitor use the same active
   device row and port. `realMeasure` no longer creates a second row: it uses
   the selected row, releases the esptool transport if needed, and attaches
   the port to that row. `persistDevice()` saves the selected real device
   identity (chip, MAC, features, port label, USB IDs) in `localStorage`
   `toiki-device`; `restoreDevice()` rebuilds one row on reload and
   `findGrantedPortForDevice()` reuses a browser-granted port from
   `navigator.serial.getPorts()` (matching 303a:1001) without a new pick.
   Hardware build/components still persist in `toiki-session`. First pick
   stays manual.
2. **Port state machine and lock.** `state.portOwner` (connect/flash/backup/
   measure) with `claimPort`/`releasePortOwner`; `serialLocked` serializes all
   open/close calls. `state.portState` runs disconnected, identified,
   flashing, measuring, lost, reconnecting, stopped. Start/Flash/Backup/Select
   refuse while another owner holds the port; buttons disable while measuring
   or flashing; Stop releases the port, cancels reconnect waits and keeps the
   device row; × during a measurement stops it before releasing.
3. **Auto-reconnect during a run.** Stream error, stream close or
   `navigator.serial` `disconnect` marks the link lost (`link lost —
   reconnecting...`), keeps the wall clock ticking (250 ms UI clock) and keeps
   every collected row with `host_ms`. Retries the granted Feather port with
   backoff [250, 500, 800, 1200, 1600, 2000] ms while the duration runs; a
   browser `connect` event for the matching port wakes the retry and reopens
   it into the same run (`link: reconnected`). No return before duration or
   Stop -> finish with partial rows and coverage, Export enabled, no
   auto-pass. Auto-reconnect toggle defaults on; off finishes at first loss.
   If the browser will not reopen the port without a user pick, the log and
   link line say `needs a user pick in Device after Stop`; rows are kept.
   Host reconnect is the Feather USB serial link only; the BMP585 is
   firmware-owned and host reconnect cannot re-init it.
4. **Pass 10 kept.** USB-JTAG RTS/DTR clear before close and after open,
   close retries, timestamp-reset segments, coverage/quality fields, Raw
   serial toggle, export without a `.bin`.
5. **Attribution.** `getPorts()`, `connect`/`disconnect` event handling and
   simple port handling adapted from GoogleChromeLabs/serial-terminal
   (Copyright 2019 Google LLC, Apache License 2.0); rewritten for one selected
   device with a lock and in-run reconnect; no upstream file copied verbatim.
6. **UI check.** Monitor link row (`#linkStatus`, `Auto-reconnect` checkbox,
   `(?)` help) and Data quality row viewed at 900×900 and 390×844 after a mock
   run: link text not clipped, row inside the Monitor card, no overlap with
   the toggle or help, no page horizontal scroll, quality row 241 px / 350 px
   wide, no clipping. Screenshots `docs/ui-review-alt/round11-900-data.png`,
   `round11-390-data.png` (viewed).

Checks: `node --check app.js` OK; selftest **123 PASS / 0 FAIL** local at
900×900 and 390×844, 0 page errors (was 115; +8: auto-reconnect toggle/link
row, port lock and serialized I/O, single-device identity/build persistence,
reconnect success via fake connect event, reconnect failure at duration end,
Stop during reconnect, auto-reconnect off, host coverage across a gap +
partial-run export/`trace.link_*`/host_ms). Local mock flow at 900 and 390:
0 dialogs, 0 errors, partial Stop run exportable (FAIL, coverage shown), pass
run after, reload persists build `HW-258+5483`, alias `bench rig`, components
`A6;A1` and the auto-reconnect toggle; export enabled after reload; CSV 24
columns with `trace.covered_s`, `trace.host_elapsed_s`, `trace.coverage_pct`,
`trace.link_lost`, `trace.link_reconnected`, `trace.link_lost_ms`. Unverified:
real hardware (link loss, re-enumeration, browser connect/disconnect events,
reopen into the same run, Stop during reconnect, sensor re-init), touch,
Firefox/Safari.
