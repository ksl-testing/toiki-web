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

## Sampling rate discrepancy and verdict gates (2026-12-24, gates 2026-12-25)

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
list, with a visible `Unreported: …` line in the Session card and in the
export Ready hint. Export is still allowed and the flag travels with the
session, rather than blocking export forever on `fw_version` (which stays
`unreported` until the firmware answers `hello`, FW-08).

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
