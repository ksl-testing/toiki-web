# Decision notes (living, revisitable)

These record why the UI works the way it does. They are not hard rules;
revisit when the project shape changes.

## Shared connected device (2026-12-24)

One connected device row serves both Flash and Measure. Selecting the same
device in another card does not move ownership between cards — that model
adds port-release complexity for no benefit at this scale. Flash/backup
release only the loader transport when done, keeping the device row and its
port so Measure can reuse it without a new port pick; the explicit ×
disconnect is the only full release. Reconnect + identify is required
before the next flash/backup because the esptool loader session is gone.

## In-page confirmation, not window.confirm (2026-12-24)

Native `window.confirm` can be auto-dismissed by Chrome's "prevent
additional dialogs" suppression and by browser automation, silently
cancelling a flash with no visible dialog. Flash and Backup therefore use
an in-page confirmation panel naming file, size, offset and target, which
behaves identically for the user and for automated mock testing.

## Canonical stack id + alias (2026-12-24)

The hardware build identity is derived, never typed: selected components
sorted by model number/name, joined with `+`, prefixed `HW-`
(e.g. `HW-5483+6413`). It is splittable for debugging/report pulls. The
free-text alias is a friendly label only and never overwrites the
canonical id in exports. Legacy CFG-001/002/003 load as alias + A1/A2.

## Sampling rate discrepancy and verdict gates (2026-12-24, gates 2026-12-25, clarified round 4)

Measure records expected vs actual sample rate and flags >10% discrepancy
in the metrics, log and session CSV (`trace.expected_rate_hz`,
`trace.rate_discrepancy_pct`). Expected defaults to 80 Hz (valid max for
BMP585 16X oversampling); a 100 Hz expectation against an 80 Hz stream is
exactly the kind of mismatch this surfaces instead of hiding.

Round 3 turns that flag into a verdict gate: a run can never PASS when the
measured rate is more than 10% from expected, or when the covered run
duration (last timestamp − first timestamp + one sample interval) is shorter
than the selected protocol duration. The old 80% duration shortcut is gone.
Failures carry a reason string (`judgeMeasurement`) shown in Monitor, the log,
`stop.verdict_reason` in the CSV and `verdict_reason` in the JSON.

## Unreported identity fields (2026-12-25)

Empty Commit, PlatformIO core, espressif32 platform, firmware version, host
or endpoint are recorded as `unreported` (never blank or `nocommit`) and are
listed in an explicit `unreported` CSV column / `unreported_fields` JSON
list, with an amber warning control beside the Record heading (round 4: the
same hover/focus/click tooltip as `(?)` help, showing `Unreported: …` and the
full explanation) and the same field names in the export Ready hint. Export
is still allowed and the flag travels with the session, rather than blocking
export forever on `fw_version` (which stays `unreported` until the firmware
answers `hello`, FW-08).

## Layout groups, field floor and copy control (2026-12-27; layout superseded round 5)

- **Three named grid groups (round 4; per-group container queries replaced in
  round 5).** Firmware (helper strip; Select Firmware Image, Connected
  Devices, Download mode info), Session (Hardware Build, Identity, Record)
  and Data (Monitor, Export, Debugging). Each group is a CSS container
  (`firmware`, `session`, `data`) and its inner grid uses
  `grid-template-areas` with 3 → 2 → 1 columns by container width. Viewport
  media queries could not collapse a group independently, and a flex wrapper
  could not flip Monitor/Export/Debugging together. No framework or CDN.
  Round 5 replaced the per-group container queries with two shared page-width
  triggers (see below).
- **Identity/Record field floor.** The value column keeps at least
  `max(longest label set, estimated longest value set)` px. Labels are a
  static set measured once with canvas text metrics (8 px label allowance +
  26 px for Record's inline (?) button); values are a static character
  estimate × one measured `ch` at the 12.5 px field font (7 px fallback ch;
  16 ch fallback estimate; +14 px input padding/border). Below the floor
  (label + 8 px gap + floor), `is-stacked` puts each field on two lines:
  label, then value. Measuring the live value was rejected (layout would
  jump while typing).
- **M-02 is 60 s and M-03 is ~10 s (deliberate, unchanged).** *Superseded in
  round 8: the M-02 starter is now 15 s (750 samples at 50 Hz); see
  "Round 8" below.* The Test
  select labels say so and its change handler sets Duration 60 (M-02) or 10
  (M-03); the selftest fixtures use `mockTrace("M-02", 60, …)` and
  `mockTrace("M-03", 10, …)`. The M-03 gentle-breath waveform is defined for
  the first 7 s (3 s rest, 1 s ramp to 8 hPa, 2 s hold, 1 s release) and
  rests after that, so a manual 60 s M-03 run still passes but is not the
  default protocol. Duration is an editable field (2–300 s); nothing in the
  files populates both tests at 60 s.
- **Copy control.** Copy is an icon-only button with a transparent background
  and a visible 1 px box over the output text. On hover/focus it becomes
  opaque and expands to show `Copy`; the click copies. Text labels (`Copy
  CSV`, `Copy log`) were rejected as inconsistent and as hiding text behind
  an opaque box. The Export and Debugging `(?)` notes carry the wording.
- **Hardware table scrollbar.** The table keeps a fixed 132 px max-height
  (five rows) with `overflow-y: auto` and a visible thin scrollbar, instead
  of `scrollbar-width: none`; the sixth owned part is one scroll (or one Tab
  press to its checkbox) away. The wrapper is focusable (`tabindex="0"`) so
  the keyboard can scroll it too. Raising the height to show all six rows
  would remove the scrollbar again; revisit if the owned list grows or Kai
  prefers no scroll for six rows.

## Unified page-width grids, renamed sections and Session notes (2026-12-27, round 5; column triggers, column widths and Setup Help width superseded in round 6)

- **One set of column triggers for all three sections.** Kai rejected the
  round-4 per-group container queries: each section collapsed at a different
  width. All three grids now change column count at the same viewport
  triggers: 3 columns at 1200 px and wider; at 700–1199 px card 1 is a
  full-width row and cards 2 and 3 sit side by side; below 700 px every card
  is a row. No `@container` rules remain. The mid row uses 1 : 1.4 for
  Device : Setup Help so Setup Help stays wider than Device; Firmware's three
  columns are 1 : 1.5 : 1.55 (Setup Help widest). The Connected-devices table
  switches to stacked cards at ≤ 1199 px so it never scrolls sideways in the
  narrow Device card. Rejected: per-card breakpoints, a Monitor row-span
  layout, and starting the mid state with cards 1 + 2 side by side (Kai
  chose card 1 full width with cards 2 and 3 together).
- **Section names and cards.** The major sections are Device, Session and
  Data. Device cards are Firmware (`Drop .bin` or `browse…`), Device (button
  `Select`, plus `Mock`) and Setup Help (widest card; starts
  `Download mode: To update the device's image, hold BOOT, tap RESET, release
  BOOT, then press Select and pick the USB serial port.`; extra help lines
  can be added as more paragraphs). Data wraps Monitor, Export and Debugging
  in its own section panel.
- **Action buttons, flash size and target box.** Backup, Flash, Select and
  Mock are normal `.btn` buttons. The Backup button no longer prints a size;
  its underlined help names the flash size from the selected board part
  (`flash_mb` in `build-components.json`; A1 ESP32-S3 TFT Feather = 4 MB).
  With no board part selected it says the flash size is unknown. The .bin
  size limit also follows the selected board instead of a fixed 4 MB. The
  target status is a flex box inside the Firmware card. The confirm, status
  and progress blocks sit above the action row so Backup/Flash stay last in
  the Firmware card and Select/Mock stay last in the Device card: when the two
  cards are side by side (≥ 1200 px) their buttons end on the same bottom
  line. Rejected: keeping the grouped table-style button pair, printing
  `4 MB` on the button, and leaving status below the buttons (it pushed the
  Firmware buttons up by 51 px after Connect at 1240).
- **Record lines and Session notes.** Each Session column is a card with the
  same header and 8 px body padding. Record lists Build alias, Canonical,
  Alias, then Session id, File, JSON, Transport and Endpoint on their own
  lines (26 px row, 30 px pitch, the same as Identity). The populated block
  is bottom-justified. Operator note moved out of Record into a full-width
  Session notes card under the three field cards (still one-line input, id
  `s-note`, saved in the session JSON). Rejected: a two-line textarea (would
  change the JSON value and card height), and keeping the note inside Record.
- **Data card alignment.** Monitor, Export and Debugging share one summary
  height (32 px) and body padding (8 px 10 px) and stretch to equal heights
  when side by side. Monitor fields are a single grid: Test spans the row,
  then Duration/Tube and Vent/Data Rate in two columns with an 86 px label
  column (one column below 700 px). Live values are left-aligned with the
  fields and chart instead of being pushed to the right edge.

## Shared 3-column template at 900 px, Setup Help interim row, picker and placeholder fixes (2026-12-27, round 6; Setup Help strip, hardware table max-height, copy overlay and Session notes card superseded in round 7)

- **3 columns at 900 px with one shared template.** All three sections use
  the same columns at every width: `minmax(0, 1fr) minmax(0, 1.2fr)
  minmax(0, 1fr)` (left / middle / right), so Firmware/Session/Data line up
  on the same vertical column edges. 3 columns at ≥ 900 px (half screen);
  700–899 px interim: cards 1 + 2 share the row and card 3 gets its own
  full-width row — Setup Help (`image devices` / `help help`), Record
  (`hardware identity` / `record record`, then `notes notes`), Debugging
  (`monitor export` / `debug debug`); below 700 px every card is a row. Same
  viewport triggers for all three sections, no `@container` rules. Rejected:
  equal thirds (middle card 280.7 px → Identity body 262.7 px, below the
  281 px floor, so every Identity field would stack at 900); the round-5
  per-section proportions (columns did not line up); making Setup Help the
  widest card (it is in the right column; making it widest would widen the
  right column beyond Record's need and break the shared tracks). Setup Help
  is therefore equal to Firmware/Record/Debugging in the 3-column layout and
  full-width in the interim layout. The middle column is 20 % wider because
  Identity needs the most room (label 131 px + gap 8 px + floor 142 px =
  281 px; at 900 px it gets 297.8 px of body width).
- **Why the 3 → 2 trigger is 900 px.** 900 px is Kai's half-screen target.
  Below it the shared tracks squeeze Record's card under its 236 px threshold
  (right card 231.9 px at 800 px → body 213.9 px), so the interim 2-track
  layout (1fr : 1.2fr) starts at 899 px; the 1-column layout stays at 699 px.
- **Placeholders and `(?)` help.** Endpoint placeholder shortened from
  `e.g. /dev/cu.usbmodem… or USB 303a:1001` to `/dev/cu.usbmodem`; the full
  example moved into a new `(?)` button in the Endpoint label (its help text
  follows the selected Transport, like the input help). BLE MIDI and Wi-Fi
  LAN RTP placeholders shortened the same way (`BLE name or address`,
  `host:port`) with their examples in the help. Operator note placeholder
  shortened from `anything about this session (optional)` to `Optional
  session note`; its help now says "anything you want to record". The
  Identity/Record column floor logic is unchanged (floor 142 px, stack
  threshold 281 px).
- **Hardware picker table.** Fixed shared columns (24 px check, name auto,
  model 38 %; role column hidden, role text still searchable and kept in the
  row data) so the table never scrolls sideways in the 253–360 px hardware
  card; name and model wrap onto a second line when the column is too narrow
  (wrapped at 900–1000 px and at 700 px; single line at 1100 px and wider and
  at 760–880 px). The 132 px max-height is kept (Kai has not decided on
  170 px). The scrollbar is now a full-width 12 px accent bar
  (`scrollbar-width: auto`, `scrollbar-color: accent surface2`; webkit 12 px
  thumb and track) instead of a thin dim one. At rest 5 rows show at
  1240/1200/1100/880/760/699/390 px and 3 rows at 900/1000/700 px where rows
  wrap; the sixth owned part still needs one scroll or Tab. Rejected: raising
  the height (Kai undecided), horizontal scroll (blocked by the selftest),
  hiding the model column (loses the Adafruit SKU in the picker).
- **900 px page height and Record gap.** 3 columns at 900 px remove the
  full-width rows: idle page 1647 → 1342 px (−305), connected 2016 → 1615,
  confirm 2130 → 1816, flashed 2025 → 1632. Record populated lines stay
  bottom-justified (Kai's round-5 request); with Identity and Record cards
  the same height in the shared template, the gap under the populated lines
  is 8 px (body padding) at every measured width. If the Record card is ever
  taller, the lines stay at the bottom and that gap is accepted by design.
- **Monitor fields.** One field per line below 1200 px (narrow 3-column
  Monitor card at 900–1199 px and the interim/1-column layouts), two columns
  at ≥ 1200 px with Test spanning the row.
- **Copy buttons at rest.** Unchanged: icon-only, transparent with a visible
  box, expand on hover/focus, always shown for `(hover: none)`. The touch
  risk remains until checked on a real touch device.
- **Merge gate.** Not merged: preview only until real hardware runs and Kai
  approves.

## Round 7 — steps in Setup Help, growing hardware list, notes in Export, one heading rule, static Copy/Clear row, shared output box (2026-12-28, round 7)

- **Steps joined into Setup Help.** The full-width `#connectPrep` strip above
  the Firmware/Device/Setup Help cards is gone (`.prep`, `#prepMock`
  removed). The Setup Help card now opens with `Steps: put the board in
  download mode, press Select, then pick a .bin and flash.`, followed by the
  `Download mode:` paragraph with the BOOT/RESET keys. The transport-mode
  `(?)` moved to the Setup Help card header; the mock-mode note stays in the
  card (`#infoMockNote`). Setup Help keeps its own full-width row in the
  700–899 px interim layout. Rejected: keeping a helper strip above the
  grid.
- **Hardware list grows with the card.** `.hardware-stack` is a flex column
  and `.component-table-wrap` uses `flex: 1 1 132px; min-height: 132px`
  (no max-height) instead of a fixed 132 px cap. The list fills the space the
  row already has, so `Selected:` sits at the card bottom padding and the
  Identity/Record cards still set the row height — the list never pushes the
  row taller. Measured idle: table 185 px with no scrollbar (all six rows) at
  1240/1200/1100/880/760/700 px; 185 px with a scrollbar (wrapped rows,
  scroll 216 px) at 900 px; 132 px minimum with a scrollbar (scroll 146 px,
  ~4 rows) in the single-column layout at 699/390 px. The 12 px accent
  scrollbar and keyboard row focus are kept. `build-chips` flex basis is
  120 px so `Selected: none` stays on one line at 900 px. Kai's 132 vs
  170 px decision is no longer binding at ≥ 700 px; the 132 px floor still
  applies in the single-column layout.
- **Session notes moved into Export.** The full-width Session notes card is
  removed (`area-notes` gone); Session is Hardware build, Identity and
  Record in the shared tracks (interim: Record full row; 1 column below
  700 px). Export now has two sub-blocks: **Session notes** first, then
  **Export output**. The note is the same field `#s-note`, now a two-row
  `<textarea>` with a `(?)` help in the sub-block heading; its value is
  still saved in the session JSON only (`session.note`), never in the CSV
  rows. The Download split button and Export `(?)` sit in the bottom action
  row (`margin-top: auto`); all three Data cards stay equal height and the
  columns still line up across sections.
- **One heading rule.** Audit found `.subsection-title` (Hardware build,
  Identity, Record) at 12 px / weight 650 / uppercase / 0.04 em letter
  spacing / muted, `.board-title` (Firmware, Device, Setup Help) at 12.5 px /
  600 / sentence case / text colour, and the Data card summaries (Monitor,
  Export, Debugging) inheriting the 14 px section heading style. All card
  and sub-block headings now share one rule: sans family, 13 px, weight 600,
  no uppercase, letter-spacing 0, text colour, line-height 1.3. Section
  headings (Device, Session, Data) stay 14 px / 600. Monospace stays only on
  `code`, `.mono`, `.log` and the `kbd` keys; buttons, inputs and the new
  textarea inherit the sans body font.
- **Copy and Clear are static tool rows, not overlays.** The old
  top-right overlay with the collapsing icon-only Copy button is removed.
  Copy (Export and Debugging) and Clear (Debugging) are now labelled
  `btn btn-small` buttons in a right-aligned `.output-tools` row directly
  above the output box, always visible. Same height (24 px), padding, font
  size, weight, border width and radius (Copy 65 px wide, Clear 48 px);
  same 14 px copy icon; Copy carries the 2 px help underline like other
  help buttons because it has a tooltip, Clear keeps the danger ghost
  border. They never overlap log or output text. Tool button tooltips open
  above the tool row (over the card header or the gap above it), never over
  the box text; `(?)` help panels are clamped to the trigger's card width
  and kept inside the card when it fits, otherwise inside the viewport
  (`max-width: min(340px, calc(100vw - 16px))`, card width − 8 px).
  Verified at 900, 760 and 390 px: all panels in the viewport; Copy/CSV
  help not over the boxes.
- **One output-box rule for Monitor, Export, Debugging.** `.output-box`
  sets identical border, radius (6 px), background (`var(--bg)`), padding
  (6 px 8 px) and `min-height: 112px` on `#traceChart`, `#exportBuildPreview`
  and `#log`. Data card bodies are flex columns (with `::details-content`)
  so each box fills the card height: idle at 900 px boxes are 112 / 271.8 /
  401.2 px in 479.2 px cards, actions row bottom gap 9 px; at 1240 px
  112 / 166.8 / 296.2 in 374.2 px cards; at 880 px 112 / 226.8 / 112 in
  434.2 / 434.2 / 190 px cards; at 390 px 112 / 112 / 112. The canvas keeps
  its deliberate `#0d1014` dark fill inside the same themed frame (padding
  ring); `drawChart` now uses the content box (canvas minus padding and
  border) so the plot is not scaled. Log `max-height: 180px` removed.
- **Unverified in this pass.** The flex fill of the Data cards uses
  `::details-content` (Chromium 131+). In browsers without it (Firefox 151,
  Safari) the boxes keep the shared minimum height but do not stretch and
  the Export action row is not bottom-justified — not tested there. Tool
  tips above the tool row can cover part of the card header text while
  shown. Real hardware, touch and the remaining round-6 open items are
  unchanged.

## Round 8 — Kai's follow-up on the Session/Data screen: hardware list fit, upward bubbles, Copy/Clear below boxes, 30 px row grid, themed chart, 15 s M-02 starter, font audit (2026-12-29, round 8)

- **Hardware list only as tall as its entries; width cap; upward bubbles.**
  `.hardware-stack` max-width 336 px border-box (= 320 px content) so search,
  table and bubbles stop at 320 px instead of filling the card.
  `.component-table-wrap` is `flex: 0 0 auto; max-height: 224px;
  overflow-y: auto` with no 132 px floor: height = visible rows (filtered or
  all, last entry visible), scroll only above the cap. Measured: wrap 144 px
  at 1240/1200/1100/880/760/700/699/390, 194 px at 900 (wrapped rows); width
  320 at 1240/1200, 308 at 1100, 306 at 760, 278 at 700, 245 at 900; one
  filtered row = 26 px. `Selected:` stays at the card bottom; bubbles are
  full-width rows stacked one per row (`column-reverse`) above the
  `Selected:` label, anchored to the card bottom and filling upward where
  the Session row has height to spare (1240: 1 bubble leaves cards at 282 px
  with the bubble lower than in the 3-bubble state; 3 bubbles grow the row
  to 337.8 px). Where the tall wrapped list at 900 px or several bubbles
  exceed the Identity/Record row height, all three Session cards grow equally
  (900: 302.2 → 328.2 → 388.2 px for 0/1/3) instead of clipping. Rejected:
  keeping the fill-the-card growth (round 7), horizontal scroll, clipping
  bubbles. Open: bubbles above three were not measured; the 30 px data
  rhythm expands logs (see below).
- **Copy/Clear below each box, one style.** `.output-tools` moved below the
  box for Session notes (new `#copyNoteBtn` + `#clearNoteBtn`), Export output
  (`#copyCsvBtn`) and Debugging (`#copyLogBtn`, `#clearLogBtn`). All five are
  `btn btn-small`, 24 px, 12 px, same padding/radius/border/hover; Copy has
  the 14 px icon + 2 px help underline, Clear is danger ghost without icon;
  hardware `Clear all ×` also uses danger ghost. Copy on notes copies the
  textarea; Clear empties and persists. Help texts no longer mention hover
  expansion. Tool-button tooltips open below the tool row (so they no longer
  cover the box, which they did when moved above the new button position);
  they only move above the row when the viewport bottom has no room and that
  clears the box, else clamp to the viewport bottom. Verified at 900/760/390:
  `coversBox: false`, in viewport.
- **One 30 px data row grid.** Tokens `--data-row: 30px` and `--data-line:
  30px` (26 px control + 4 px gap). Monitor `.field` rows `min-height: 30px`
  with row gap 0 (controls 26 px centred), Export `.sub-head` 30 px with no
  margin, `.build-preview` and `.log` `line-height: 30px`, `.output-box`
  padding `0 8px`. First-row centres at 1240: 690.4 / 690.4 / 691.4 px; at
  900: 710.6 / 710.6 / 711.6 px; Monitor row step 30 px; interim 880/760
  Monitor and Export align, Debugging starts its own row; single column aligns
  per card. Trade-off: log and Export output lines are more widely spaced
  than round 7, accepted for the grid.
- **Themed transparent gridded Monitor plot.** `.output-box` background is
  `color-mix(in srgb, var(--bg) 72%, transparent)`; the canvas is transparent
  and draws a 30 px grid, baseline and trace from CSS variables at draw time
  (`chartColors()`), with `initTheme()` redrawing on theme change. The empty
  state sits on a semi-transparent `--surface` plate (0.9 alpha, 1 px border)
  on the row grid; hint and protocol lines wrap to the plot width; in a short
  112 px box the band height tightens. `EMPTY_CHART_PROTOCOLS` shortened to
  "M-02 at-rest null · M-03 breath" to fit one line at 900 px. Selftest checks
  transparent canvas corner, 0.72 box background alpha and differing colours
  for dark/light/sepia. Dark/sepia checked by colour values, not screenshots;
  Chromium only (color-mix, ::details-content).
- **M-02 starter duration 15 s.** `DEFAULT_DURATION_S = { "M-02": 15, "M-03":
  10 }`; option label `M-02 · at-rest null (15 s)`, input default 15, field
  editable (min 2, max 300). 15 s at 50 Hz = 750 samples, enough to see the
  at-rest noise floor and short drift for the p-p ≤ 0.11 hPa gate while
  cutting the wait from 60 s. Gates/selftest moved from 60 s to 15 s (12 s and
  14 s short-run fixtures). Open: Kai to confirm 15 s or pick another value;
  the option text clips inside the ~151 px Test select at 900 px.
- **Font audit.** One sans family: section headings 14 px/600 (unchanged),
  card/sub-block headings 13 px/600 (pass-7 rule), labels/values/helpers/
  chips/tables/small buttons/output text 12 px, controls 12.5 px on 26 px
  rows, pills/table headers 11 px; mono only for `code`/`.mono`/log/`kbd` at
  12 px. Changes: chips 11 → 12, component table 12.5 → 12, component phase
  11 → 12, chip × 13 → 14, `.live strong` 13 → 12 px/600, `.devtable td.mono`
  and `.dev-sub` 11 → 12 px (MAC col 122 → 130 px), helper line-height 18 px.
  Selftest font audit samples 12 text elements + controls.
- **Selftest and evidence.** 98 → 103 tests, 103 PASS / 0 FAIL local at
  900/1240/760/390 and deployed at 900/390; deployed Mock flow 900 and 390:
  0 dialogs, 0 errors, Duration default 15, M-02/M-03 PASS at 50 Hz expected,
  CSV 41 lines × 24 cols, JSON schema 3, 2 stops; overflow `sw == cw` at all
  nine widths; tooltip check at 900/760/390. Commits `423da50`, `aaf977b`
  (the second wraps the chart empty-state hint after the first 900 px
  screenshot showed it clipped); deployments `c71fe669` and `63f32cca` on the
  preview alias. Full tables in `docs/ui-iterations.md` Round 8.
- **Unverified.** Real hardware (next step: P1 USB path with only the sensor,
  STEMMA QT cable and ESP32-S3 board on the updated firmware bin), touch,
  Firefox/Safari, dark/sepia screenshots, the accent scrollbar visual (list
  fits with six parts; selftest caps at 48 px), >3 bubbles, 900 px Test select
  option clipping.

## Round 9 — hardware-test bug fixes: port handoff, raw serial, banner, 100 Hz default, reset/gap quality, export without a bin (2026-12-29, round 9)

- **Port handoff.** `closePort()` confirms close with retries after esptool
  `Transport.disconnect`; `openSerialPort()` closes a stale open port and
  retries on `InvalidStateError`; the loader transport is released before the
  banner read; Stop releases the port and logs it; a failed open keeps the
  device row and tells the user to press ×. Tested with a fake port only.
- **Raw serial.** All serial lines (boot, `#` diagnostics, bad, header, rows;
  cap 6000) are captured and shown by the new `Raw serial` toggle in the
  Debugging tool row; bad/boot lines never fail a run. Valid-row parsing is
  unchanged.
- **Banner check.** Accepts `Custom Controller` and `SEN-01 bring-up`.
- **Data Rate.** Default 100 Hz (fixed SEN-01), editable; changing it
  recomputes the last verdict from the stored trace so no stale verdict stays.
- **Timestamp reset / gaps.** Rows are split into segments at backward
  timestamp jumps and all are kept; covered duration is the sum of segments
  (never negative); gaps >2x median dt are counted with `gap_max_ms`; elapsed is
  wall-clock clamped to the duration. A reset or gap adds the data-quality
  warning to the verdict reasons (FAIL, no auto-pass) and to the new Data
  quality row / `trace.quality`; rows present never shows "no usable samples".
  Rate >10% and short duration stay FAIL as before.
- **Export.** Requires only a completed measurement. `bin_sha256` from the last
  flash (`toiki-last-flash`) or the loaded valid `.bin`, else `unreported`;
  `hardware_build_id`/`components` may be `unreported`; schema v3/24 columns
  unchanged. Stops (with traces, last 12) persist in `toiki-runs` and are
  restored on reload. Failed/partial runs stay exportable with their warning.
- **Selftest and evidence.** 103 → 113 checks, 113 PASS / 0 FAIL local at
  900/1240/760/390; mock flow at 900/390 verified export after reload with no
  `.bin`. Round 9 entry in `docs/ui-iterations.md`. Unverified on real hardware.

## Round 10 — reset-line signal release for Espressif USB-JTAG, host-time coverage grading, visual check of Raw serial and Data quality (2026-12-29, round 10)

- **ESP32-S3 USB-JTAG reset lines.** `clearResetSignals(port, stage)` calls
  `port.setSignals({ requestToSend: false, dataTerminalReady: false })` only for
  `VID 0x303a / PID 0x1001`; it runs right after `openSerialPort()` opens and
  before every close attempt in `closePort()` (with or without a transport),
  so the Select→Start handoff, Stop, banner read and disconnect all leave
  RTS/DTR clear before Windows closes the port. A `setSignals` throw is logged
  as a warning and the close/open continues; other USB IDs are untouched.
  Tested with fake WebSerial ports (JTAG, non-JTAG, throwing setSignals) in the
  selftest; still unverified on real hardware.
- **Host-time coverage.** `computeMetrics(rows, badRows, expectedHz,
  hostElapsedS)` adds `covered_s`, `host_elapsed_s` (wall time from Start to
  finish) and `coverage_pct = min(100, covered_s / host_elapsed_s * 100)`.
  The Data quality row shows `coverage X% (A s of B s) · resets N · longest gap
  M ms` (warning text first when dropout/reset). CSV gains `trace.covered_s`,
  `trace.host_elapsed_s`, `trace.coverage_pct`; JSON metrics carry the same
  fields. Coverage is grading only: the pass/fail rule is unchanged and
  incomplete runs still FAIL with the data-quality reason; threshold is Kai's
  call. Every row is kept.
- **Visual check and fix.** Viewed headless Chromium screenshots at 900 and
  390 px after a mock run (Data section, and Raw serial toggled in Debugging).
  The first pass showed the Data quality text squeezed into a 169 px value
  column at 900 px (6 wrapped lines); `#mQualityRow` now stacks its label above
  a full-width value and the clean text ends with `— OK`. Re-checked at 900
  (241 px value, 2 lines) and 390 (350 px, 2 lines): no clipping, no overlap,
  no horizontal page scroll. Raw serial (75x24) sits in the tool row below the
  log, no overlap with Copy/Clear, active state visible. Screenshots
  `docs/ui-review-alt/round10-{900,390}-{data,raw}.png`.
- **Selftest.** 113 → 115 checks, 115 PASS / 0 FAIL local and deployed at 900
  and 390. Mock flow: coverage shown, export after reload, schema v3 valid.

## Round 11 — single selected device session, port state machine lock, auto-reconnect during a run (2026-12-31, round 11)

- **One selected device/stack.** The selected real device row is the one used by both the Device card and Monitor. Start measurement reuses that row, port and identity; realMeasure no longer creates an undifferentiated "ESP32-S3 (measure)" row. Select/identify records chip, MAC, port label and USB IDs and persists the selected identity in `localStorage` `toiki-device`; the hardware build/components selection stays in `toiki-session`. A reload restores the same single row, and re-acquires the port from `navigator.serial.getPorts()` (matching the saved USB IDs, Feather 303a:1001) without asking for a new pick. First pick stays manual (`requestPort` only when no granted port exists).
- **Port state machine and lock.** `state.portOwner` (connect/flash/backup/measure) plus `claimPort`/`releasePortOwner` allow one owner at a time; `serialLocked` serializes every open/close through one queue so concurrent port I/O cannot interleave. `state.portState` moves through disconnected, identified, flashing, measuring, lost, reconnecting, stopped. Start/Flash/Backup/connect refuse with a Busy log while another owner holds the port; the buttons are disabled while measuring/flashing. Stop cancels the read or reconnect wait, closes the port and keeps the selected device row for the next Start; × during a measurement stops it first, then releases the port.
- **Auto-reconnect during a run (host serial link only).** On read error, stream close or `navigator.serial` `disconnect`, the link is marked lost (`link lost — reconnecting...`, measure pill reconnecting), the wall clock keeps ticking, and all collected rows are kept with `host_ms` (host arrival time from Start, exported in the Trace CSV column `host_ms`). The page retries the granted Feather port (`VID 0x303a / PID 0x1001`) with backoff [250, 500, 800, 1200, 1600, 2000] ms while the selected duration is still running; a browser `connect` event for the matching port wakes the retry and reopens the port into the same run (`link: reconnected`). If the port does not return before the duration or Stop, the run finishes with partial rows and coverage and Export stays enabled. Auto-reconnect toggle defaults on; off finishes at the first loss with the partial rows. A port the browser will not reopen without a user pick shows `needs a user pick in Device after Stop` and a log message; the user stops, then presses Select in the Device card, and rows are never lost. A gap in board timestamps still FAILs via data quality; the verdict rule is unchanged and never auto-passes. Link loss is recorded in metrics (`link_lost_count`, `link_reconnected_count`, `link_lost_ms`), the Data quality row, CSV rows `trace.link_lost`, `trace.link_reconnected`, `trace.link_lost_ms` and JSON metrics/quality notes. Scope limit: this is the Feather USB serial link only. The BMP585 sensor is firmware-owned; host reconnect cannot re-init it (stated in UI help, README and here).
- **Adapted patterns / attribution.** `navigator.serial.getPorts()` discovery, `connect`/`disconnect` event handling (event target is the port) and simple port handling are adapted from GoogleChromeLabs/serial-terminal, Copyright 2019 Google LLC, Apache License 2.0 (`https://github.com/GoogleChromeLabs/serial-terminal`). The code is rewritten for one selected device with a lock and in-run reconnect; no upstream file is copied verbatim. The upstream event handling drops a port on disconnect; here a disconnect during a measurement marks the link lost and keeps the run, and connect reopens the matching granted port into the same run.
- **Pass 10 behavior kept.** `clearResetSignals` still clears RTS then DTR for 303a:1001 before every close and right after open; close retries, timestamp-reset segments, coverage/quality fields, Raw serial toggle and export without a `.bin` are unchanged.
- **UI.** Compact link row in Monitor: `#linkStatus` (e.g. `link: selected — ESP32-S3 · USB 303a:1001`, `link lost — reconnecting...`, `link: reconnected — reading into the same run`, `link: stopped — port released; device kept for the next Start`), `Auto-reconnect` checkbox (default on, persisted in `toiki-settings`) and a `(?)` help that states the firmware-owned BMP585 limit. Data quality row appends `link lost xN (reconnected xM), T s` and drops the `— OK` suffix when a link loss happened. Checked in headless Chromium at 900 and 390: no clipping, overlap or horizontal scroll; screenshots `docs/ui-review-alt/round11-{900,390}-data.png` (viewed).
- **Tests and limits.** Selftest 115 → 123 checks: 123 PASS / 0 FAIL at 900×900 and 390×844, 0 page errors. New checks cover the auto-reconnect toggle/link row, the port lock and serialized I/O, single-device identity/build persistence, reconnect success through a fake connect event into the same run, reconnect failure at duration end, Stop during reconnect, auto-reconnect off, host coverage across a gap, export of the partial run with `trace.link_*` rows and host arrival times. Local mock flow at 900/390 (partial Stop then pass, reload persists build/alias/toggle, export enabled). Real hardware (unplug, re-enumeration, connect/disconnect events, sensor re-init) is untested; state that plainly.

## Future roadmap — low priority, unvetted/unscoped

### Switchable USB modes (serial only / + MIDI / + HID / all three) — scoping, UNVERIFIED (2026-12-27)

**Repo check:** toiki-web has no MIDI, HID, TinyUSB or USB mode-switch code
or notes. The only MIDI mention is `BLE MIDI` as a recorded **Transport**
identity value (a select option, identity/CSV/JSON field and docs); no BLE,
USB MIDI or HID transport or firmware code exists here. This repo holds the
web tool only; firmware lives in ksl-testing/custom-controller.

**Modes to scope** on the ESP32-S3 TFT Feather (Adafruit 5483, A1):

| Mode | What the host sees | Notes |
|---|---|---|
| Serial only (today) | CDC serial port | Used by WebSerial for flash/backup and the CSV measurement stream |
| Serial + MIDI | CDC serial + USB MIDI | Keeps the existing serial path while adding a MIDI class |
| Serial + HID | CDC serial + HID | HID could carry the same measurement values as a vendor/gamepad/keyboard-style device |
| All three | CDC + MIDI + HID composite | One composite descriptor; most host-compatibility risk |

**Feasibility: unverified.** No firmware was written or tested for this note.
The ESP32-S3 has a native USB-OTG controller, and the Adafruit TinyUSB
Arduino library (its composite-device examples) is the likely supporting
material for building CDC + MIDI + HID descriptors on this board; no URLs
are recorded here. Confirm the library version, the Feather 5483 schematic
and pin use, and the Arduino/PlatformIO board configuration before treating
composite mode as feasible.

**What would need testing:**

- Bootloader/ROM download mode still reachable, and the browser's WebSerial
  port picker still finds the right port after the application enumerates as
  a composite device (port name/VID:PID can change; flash/backup releases
  and re-identifies the port today).
- Windows, macOS and Linux host behaviour for each combination (CDC only vs
  CDC+MIDI vs CDC+HID vs all three): driver binding, class drivers, interface
  numbering, and whether serial stays usable while MIDI/HID are active.
- Descriptor and endpoint budget on the ESP32-S3 with TinyUSB (array of
  interfaces, MIDI/HID endpoint sizes, strings); whether one composite
  descriptor can disable classes, or whether mode switching needs a reboot
  into a different descriptor set.
- Host application tests: a MIDI monitor/DAW for MIDI, a generic HID
  inspector/OS input for HID, and the web tool's serial CSV measurement at
  the 80 Hz expected rate while MIDI/HID are active.
- Power draw and battery behaviour (LiPo A6), USB cable/hub behaviour, and
  the relationship between USB MIDI and the existing BLE MIDI identity
  option (they are separate transports).
- A mode-switch mechanism on the device (button, serial command, or build
  flag) and how it is recorded in the session identity/CSV/JSON.

Recommendation: keep this as a scoping note only. Do not promise or build
switchable USB modes until a firmware-side bench test exists.

### Other ideas

- **Unique component IDs / external catalogues:** today `component_id` is
  the BOM id and `build-components.json` is the only source (Adafruit BOM).
  If the tool becomes public or stacks come from other repos, stable
  unique IDs plus a custom JSON/XML catalogue template (own repo or file)
  would let anyone load their own stack. Worth checking how Wokwi,
  Adafruit IO and Arduino Cloud catalogue parts before designing this.
  Not vetted, not scoped; do not build until a second catalogue exists.
- **Catalogue picker extras:** drag-select, shift/ctrl multi-select and
  long-press selection were considered; click-row toggle + fuzzy filter +
  clear-all covers the current catalogue size. Revisit if the table grows
  past a screenful of real parts.

## GitHub Projects / Issues / boards — not now (2026-12-24)

Recommendation: against adopting GitHub Projects/Issues/kanban for this
two-repo project at current scale. The repos are mainly cloud-sync for a
nomadic multi-harness workflow; `TASKS.json`, living docs and commit
history already carry state that agents can read without another surface
to keep in sync. Projects boards add maintenance and context-switching
with little value for a single user + agents, and board state is harder
for harnesses to query than files in the repo. Revisit if collaborators
join, if issue volume from external users appears, or if TASKS.json
stops being readable at a glance. This is a deferral, not a rejection of
kanban in principle.

## One-page hierarchy (2026-12-24)

Thin collapsed rail by default (Session/Firmware/Monitor/Export/Logs, expands
on hover/focus/toggle), compact label+input session fields, hardware stack
beside notes, split Download button, copy icons in output/log. Goal: barely
scroll, every control's importance matches its space. Alternatives not in the
BOM live in `docs/alternatives.md`, never in the picker or README front matter.
