# Deferred and alternative parts — not in the build picker

Living record of parts that are **not selectable** in the Hardware build picker.
The picker (`build-components.json`) lists owned BOM parts only. Inclusion here
is **not** a decision, purchase intent, or claim that the part is in the final
product.

## Deferred table

Note (round 3, 2026-12-25): the owned tilt IMU is the **LSM6DSOW (Adafruit 6573)**, now in the picker (BOM id A4). The two rows below (Adafruit 4503 and 4692) were never bought and stay deferred. Knobs and cables are accessories, not stack components, and are not in the picker.

| Part | What it is for | Why deferred | Trigger to revisit |
|---|---|---|---|
| LSM6DS3TR-C (Adafruit 4503) | 6-axis IMU (accelerometer + gyroscope) for tilt or orientation sensing in a later phase | Phase-2 part; never bought. Not owned, not in the real BOM, so it must not be selectable as a build component. | A phase-2 tilt/orientation experiment is approved and the part is actually bought and added to the custom-controller BOM; then add it to `build-components.json` with its BOM id. |
| LSM6DSO32 (Adafruit 4692) | 6-axis IMU (accelerometer + gyroscope) for tilt or orientation sensing in a later phase | Phase-2 part; never bought. Not owned, not in the real BOM, so it must not be selectable as a build component. | Same as LSM6DS3TR-C: a phase-2 tilt experiment is approved and the part is in the BOM. Pick one IMU part, not both, unless two are bought for a comparison. |
| Sensirion SDP3x (SDP36/37/31/32 differential-pressure/flow family) | Differential-pressure or flow sensing as an alternative breath-data translation method instead of BMP585 absolute pressure | Not owned and not in the BOM. Not bench-tested; no code, wiring, or air-path work. Open questions: differential vs absolute fit, porting/manifold, I2C/code, calibration, moisture handling. | A bench comparison against BMP585 is planned and the part is bought; record source, evaluation depth, and cost before adding it to the BOM. |

## Future alternatives — evaluation table

Candidates that could supersede a current BOM part in a later generation.

| Candidate | Would supersede | Source / how found | Evaluation depth | Decision / blockers | Cost / availability |
|---|---|---|---|---|---|
| Sensirion SDP36/37/31/32 (SDP3x differential-pressure/flow family) | BMP585 absolute-pressure sensing as the breath-data translation method | Raised during component research; exact source not recorded in this repo — record it here when recovered, do not guess | Not evaluated on bench; no code, wiring, or air-path test | Deferred / not adopted. Open questions: differential vs absolute measurement fit, porting/manifold design, I2C/code disparity, calibration, moisture handling, whether flow sensing improves feel over pressure | Not priced or stock-checked for this project; verify before any consideration |

## How to add a row

Record: part, what it is for, why it is deferred, and the trigger to revisit.
When an alternative has been evaluated, also record what it would supersede,
source/how found (user research, video, community site, datasheet — with link
when known), evaluation depth (not evaluated / desk-checked / bench-tested),
running decision and blockers (availability, cost, compatibility/code,
overkill, safety), and dated cost/availability when actually checked. Move a
part into the BOM only by an explicit build decision; then update
`build-components.json`.
