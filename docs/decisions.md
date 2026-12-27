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

## Layout groups, field floor and copy control (2026-12-27)

- **Three named grid groups with container queries (round 4).** Firmware
  (helper strip; Select Firmware Image, Connected Devices, Download mode
  info), Session (Hardware Build, Identity, Record) and Data (Monitor,
  Export, Debugging). Each group is a CSS container (`firmware`, `session`,
  `data`) and its inner grid uses `grid-template-areas` with 3 → 2 → 1
  columns by container width. Viewport media queries could not collapse a
  group independently, and a flex wrapper could not flip Monitor/Export/
  Debugging together. No framework or CDN.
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

## Future roadmap — low priority, unvetted/unscoped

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
