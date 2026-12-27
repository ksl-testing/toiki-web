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
- **M-02 is 60 s and M-03 is ~10 s (deliberate, unchanged).** The Test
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

## Unified page-width grids, renamed sections and Session notes (2026-12-27, round 5)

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
