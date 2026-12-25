# Future alternatives — not BOM, not wishlist

Living evaluation table for components/approaches that could supersede a
current part in a later generation. Inclusion here is **not** a decision,
purchase intent, or claim that the part is in the final product. The current
build picker (`build-components.json`) contains BOM parts only.

| Candidate | Would supersede | Source / how found | Evaluation depth | Decision / blockers | Cost / availability |
|---|---|---|---|---|---|
| Sensirion SDP36/37/31/32 (SDP3x differential-pressure/flow family) | BMP585 absolute-pressure sensing as the breath-data translation method | Raised during component research; exact source not recorded in this repo — record it here when recovered, do not guess | Not evaluated on bench; no code, wiring, or air-path test | Deferred / not adopted. Open questions: differential vs absolute measurement fit, porting/manifold design, I2C/code disparity, calibration, moisture handling, whether flow sensing improves feel over pressure | Not priced or stock-checked for this project; verify before any consideration |

## How to add a row

Record: candidate, what it would supersede, source/how found (user research,
video, community site, datasheet — with link when known), evaluation depth
(not evaluated / desk-checked / bench-tested), running decision and blockers
(availability, cost, compatibility/code, overkill, safety), and dated
cost/availability when actually checked. Move a candidate into the BOM only
by an explicit build decision; then update `build-components.json`.
