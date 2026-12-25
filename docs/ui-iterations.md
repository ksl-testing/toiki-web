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
