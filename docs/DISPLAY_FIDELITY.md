# 737 MAX 8 PFD / ND display fidelity report

This report covers the captain PFD/mini-map and inboard ND in the compact two-pane trainer. It is a reconstruction for familiarization, not certified avionics software.

## Selected configuration assumptions

- Production airline **Boeing 737 MAX 8** MAX Display System (MDS) layout, observed in R1 (Robert Graves, 2018 MAX 8), R2 (Bonza 737-8, 2024) and R3 (Wikimedia Commons MAX cockpit, 2024): full-width upper attitude/tape region, lower black compass/mini-map region, outboard DU PFD and inboard DU ND.
- R5 (Inside Avia close-up) is treated as a secondary symbol reference only because its subtype/provenance is unverified and it shows a different PFD masking/format.
- Display symbols follow the GOL MAX 8 FCOM supplied in the local reference corpus (Chapter 10 Flight Instruments, Chapter 4 Automatic Flight, Chapter 15 Warning Systems) for behavior and visibility. Geometry is fitted to the production photographs and the known B612 close-match font because Boeing's proprietary display font and exact pixel metrics are not available.
- The trainer preserves its compact PFD / ND / EIS row. AUX, a full four-DU physical layout, split inboard formats, VSD, terrain/weather/traffic and systems synoptics remain outside this compact scope.
- Palette: flat black display background, sky `#0d7dd0`, ground `#8b6516`, white `#f2f2f2`, green `#50ff46`, magenta `#ff4dff`, cyan `#38d9f5`, amber `#ffb629`, red `#ff3030`. Photo colour management/glare was not sampled blindly.

## Reference matrix

| Element | Reference evidence | Implementation / location |
|---|---|---|
| Full-width upper horizon; separate lower black compass region | R1, R2, R3 PFD photos; checklist items 2, 3, 10 | PFD horizon clipped to `y=0..278`; lower black mask `y=278..374`; no horizon continuation behind compass (index.html `pfdHorizonClip`) |
| Three-column FMA, armed row, separate AFDS status | R5; FCOM 4.10.21–4.10.23; checklist 11–18 | `fmaAt/fmaRoll/fmaPitch` in three top columns; `fmaRollArmed/fmaPitchArmed` armed row; `fmaAp/fmaAp2` centered below; 10 s mode-change boxes |
| Bank scale, roll pointer, slip/skid | R5/symbol reference; FCOM 10.10.12; checklist 19–20 | `pfdBankScale` generated ±60°; rotated `pfdBankPointer`; `pfdSlipSkid` centered (simulator models coordinated flight; see residuals) |
| Fixed airplane symbol and FD crossbars | R1/R3/R5; FCOM 10.10.12, 4.20.3; checklist 21–23 | PFD wing/centre symbol; independently driven short pitch/roll FD bars drawn over symbol |
| Pitch ladder and labels | R1/R3/R5 close-up; checklist 24–25 | Horizon-local centered ladder, 2.5° minor/5° major lines, 10°/20° labels |
| Airspeed tape, bugs and envelope | R2/R3/R5; FCOM 10.10.6–10.10.10; checklist 29–38, 40 | 20 kt labels, 10 kt medium / 5 kt minor ticks, outline magenta selected-speed bug, open/off-scale clipping, green REF bug, speed trend, red/black max-speed bar, amber/black min-maneuver bar, red/black approximate shaker bar |
| Altitude tape, selected altitude, pressure | R1/R3/R5; FCOM 10.10.24–10.10.27; checklist 44–49 | 200 ft labels, 100 ft medium / 20 ft minor ticks, 20 ft digital rounding, outline magenta selected-alt bug, black current-alt window, altitude-alert boxes, `STD`/`NNNN hPa` |
| VSI | R1/R5; FCOM 10.10.28; checklist 41–43 | Dedicated right-hand nonlinear 6-2-1-1-2-6 scale, actual VS pointer, magenta selected VS bug, numeric readout blank below 400 fpm |
| ILS and VNAV deviation | FCOM 10.10.16–10.10.18, 10.10.14; checklist 55–57, 112 | Localizer horizontal dots + diamond pointer; shared vertical deviation scale center `y=202`, 16 px/dot; GS diamond for ILS, VNAV diamond for VNAV PTH/SPD/ALT; centers when on path |
| Radio altitude | FCOM 10.10.18; checklist 58–59 | Conditional `RA` above mini-map, hidden above 2500 ft AGL |
| Approach reference | FCOM 10.10.16; checklist 52–54 | Conditional upper-left `ILS X`, `CRS nnn`, `EHO 109.75`, `DME`; hidden when not tuned. Identification is verified from audio; there is no NAV IDENT button requirement. |
| Compass/mini-map | R1/R3/R5; FCOM 10.10.29–10.10.32; checklist 62–70, 72–73 | Semicircular gray compass card, two-digit 10° labels, fixed white lubber triangle, magenta selected-heading bug, `SEL HDG nnn MAG`, GS/TAS lower left; FLAPS removed from PFD |
| ND MAP geometry and track-up presentation | R1/R3/R5; FCOM ND MAP figures; checklist 74–87 | Full-display black map, track-up projection with geographic waypoint coordinates, white ownship symbol, white track pointer, magenta selected-heading bug, 10 NM range box, 5/10 NM range rings, compass arc |
| ND route symbols and data | R1/R3/R5; FCOM 10.10.49–10.10.51; checklist 88–108 | Magenta route polyline; active open star, subsequent filled diamonds; runway endpoint; active waypoint block top-right with name/altitude/distance; corner receiver data (`VOR 1`/`ILS 1`, frequency, DME, CRS, procedure), `FMC L`; full-width footer removed |
| ND lower data blocks | R3 ND photo; checklist 104–109 | Small bottom-left and bottom-right blocks only; `NEXT` footer removed/hidden into active waypoint block; duplicated autoflight mode text hidden |

## Checklist status (112 items)

Statuses: **Done** = implemented; **Partial** = implemented with documented simplification; **Deferred** = not modelled because the simulator lacks the required data/control; **N/A** = outside selected compact production layout.

| Items | Status | Notes / evidence |
|---|---|---|
| 1 | Done | `.display-screen::after` scanline/glare overlay removed. |
| 2 | Done | Flat sky/ground fills; PFD gradients removed. |
| 3, 10 | Done | Upper horizon `y=0..278` (74.3%), lower black compass `y=278..374` (25.7%), matching production photo allocation. |
| 4 | Partial | B612 is used as legal close-match; proprietary Boeing glyph metrics are not available. |
| 5, 6 | Done | IAS/alt boxes reduced; thinner strokes; weights reduced. |
| 7 | Partial | Compact physical bezel retained with squarer corners; not a full 15-inch DU bezel model. |
| 8, 9 | Done | Semantic palette; cyan used for labels/nav data, no SVG glow/scanlines. |
| 11–15 | Done | Three mode columns, separate centered AFDS status, active/armed rows, width/separators refitted. |
| 16 | Done | Inactive mode fields are blank; no ghosted V/S text. |
| 17 | Done | 10 s engaged-mode highlight boxes. |
| 18 | Done / Partial | CMD, FD, SINGLE CH, CWS R/P driven by state. Installed autoland LAND 2/3 statuses are not modelled (no fail-operational dual-channel rollout). |
| 19, 20 | Done / Partial | ±60° bank ticks/pointer and slip/skid symbol; slip is centered because lateral acceleration/yaw is not modelled. |
| 21–25 | Done | Short independent FD bars over the fixed reference symbol; centered pitch ladder and labels. |
| 26 | Deferred | Pitch-limit indicator needs AOA/stall-margin data not in the simulator. |
| 27, 28 | Deferred | FPV/AOA are optional fitted equipment and are not selected in this configuration. |
| 29 | Done | 20 kt labels, 10 kt medium and 5 kt minor ticks verified against R5. |
| 30 | Partial | Numeric IAS updates at simulator cadence; drum-roll animation is approximated numerically. |
| 31, 32 | Done | Current IAS window/pointer sized; magenta outline selected-speed bug with clipped off-scale halves. |
| 33, 34 | Done | 10 s speed trend from simulated IAS rate; max-speed bar computed from flap/gear limits. |
| 35 | Partial | Amber min-maneuver and red/black shaker bars computed from a flap-index schedule (no AOA/weight margin). |
| 36, 37, 39 | Partial / Deferred | Green REF speed bug/label uses FCOM PI.10.6 at the 65.8 t trainer weight (VREF30 146 kt, VREF40 141 kt); flap maneuver speeds follow FCOM PI.10.7 for that weight. Takeoff V-speeds are outside the airborne approach snapshot. |
| 38 | Done | Misplaced `FLAPS`/VREF block removed from PFD; `REF` placed at lower speed-tape edge. |
| 40 | Partial | Conditional Mach readout (≥0.40) derived from simulated TAS and TAT −2°C; MCP C/O Mach selection not fitted. |
| 41–43 | Done | Dedicated nonlinear VSI, pointer, labels, blank-below-400 readout and clamp. |
| 44 | Done | Altitude labels every 200 ft, medium 100 ft, minor 20 ft. |
| 45 | Partial | 20 ft rounding and negative numeric values supported; rolling drum animation approximated. |
| 46, 47 | Done | Outline magenta selected-alt bug; selected altitude above tape. |
| 48, 49 | Partial | `STD` and `NNNN hPa` shown; inHg selection and preselected-pressure subreadout not modelled. |
| 50, 51 | Deferred | Print/landing-elevation crosshatch and metric altitude option need airport/EFIS option data. |
| 52–54 | Done | Conditional upper-left approach block separates procedure label from FMA modes and shows `EHO` frequency/course/DME; station identification is not gated by a pushbutton. |
| 55–57 | Done | Rebuilt LOC/GS dot scales and filled/open diamonds with off-scale clamping; invalid ILS simply hides scales/pointers. |
| 58, 59 | Done | RA moved above lower region, shown only ≤2500 ft AGL (no 10 s white highlight). |
| 60, 61 | Deferred | Selected BARO/RADIO minimums and rising-runway symbol require EFIS minimums/approach data not in the simulator. |
| 62–69 | Done | Lower gray compass card, abbreviated two-digit labels/ticks, fixed lubber triangle, magenta heading bug, `SEL HDG nnn MAG` with green MAG. |
| 70 | Done | GS/TAS moved to lower-left compass area; wind on ND near GS/TAS. |
| 71 | Deferred | Single NAV receiver; selectable bearing pointers/VOR2 not supported. |
| 72, 73 | Done | Standalone PFD `CRS` moved into conditional approach block; visible FLAPS text removed from PFD. |
| 74 | Done | PFD and ND preserve their logical viewBoxes and aspect ratios at all breakpoints; full 4-DU layout is N/A. |
| 75 | Partial | MAP centered/expanded map implemented as the single ND policy; APP/VOR/PLN format switching is deferred because the compact cockpit has no EFIS ND mode selector. |
| 76–79 | Done | Track readout `TRK nnn MAG`, green MAG, top-left range box, distinct heading/track state. |
| 80–83 | Done | White outline ownship triangle, compass ticks/labels, solid 5/10 NM range rings and labels. |
| 84–86 | Partial / Done | Selected heading bug, separate HDG/TRK/selected heading, wind arrow/data near GS/TAS. Selection vector line is not drawn. |
| 87–89 | Done | Route stroke/joins, active open star vs subsequent filled diamonds, active top-right block. |
| 90, 91 | Partial | Active route solid magenta; inactive/modified styles and computed fly-by turn arcs are not drawn as separate ND geometry. |
| 92–94 | Done | Active waypoint block top-right; `#ndNext` floating label hidden; distance shown in block. |
| 95–97 | Partial / Deferred | Runway endpoint/identifier shown; no green runway arrow; runway extension depiction deferred (needs localizer/approach policy). |
| 98–102 | Deferred | Altitude prediction arc, position trend, holds/missed legs, T/D-T/C-VSD and map constraint labels require FMC vertical/profile/navdata not present. |
| 103 | Deferred | Airport/VOR/NDB fix database is not part of the scenario data. |
| 104 | Done | Invented full-width ND footer and divider removed. |
| 105–108 | Done | Corner receiver labels/frequency, procedure source label, DME, and active-waypoint distance/altitude integrated; no oversized `ILS X`/`NEXT` footer. |
| 109 | Done | Duplicated autoflight roll mode text removed from ND (`#ndMode` hidden). |
| 110, 111 | Deferred | Bearing pointers and RNP/ANP/FMC source values are not modelled; no values are invented. |
| 112 | Done | VNAV vertical path and ILS glideslope diamond pointers on the PFD vertical deviation scale; ND vertical profile is deferred with VSD. |

Optional P2 formats (AUX, full/split inboard, VSD, terrain, weather, TCAS, systems, alternate flap/AOA options) are deferred because the trainer has no certified data source for them and the compact layout intentionally keeps PFD/ND/EIS.

## Automated validation

- `node tests/display-fidelity.cjs` — checks clean display surface, centered pitch ladder, three-column FMA plus centered AFDS status, defaults (speed brake OFF, TA/RA, linked BARO, no NAV IDENT, top-bar DME), pause/resume, drag-driven N1, range-ring geometry, heading wrap 359°→000°, conditional ILS availability, VNAV blank speed window, VNAV diamond centering while following the route, waypoint sequence `BESTI → GILIV → EH567 → EH584 → RWY21`, and ILS diamond centering after capture.
- `node tests/energy-layout.cjs` — checks one-screen layouts at 430×932, 390×844 and 360×800, panel bounds/hit testing, pause freezing flap transit and flight state, speedbrake energy response, linked BARO/NAV flow, and the full guided/landing flow.
- Existing local Playwright suites re-run after the change: `test-flow`, `test-edge`, `test-inputs`, `test-mobile`, `test-responsive`, `test-vertical`, `test-devices`, `audit`, `overlap`, plus PFD/MCP and AFDS capture suites. No console/page errors.
- Deterministic screenshot set and metadata: `docs/shots/` (`01-initial-desktop.png`, `02-initial-pfd.png`, `02-initial-nd.png`, `03-iphone-430x932.png`, `04-app-armed-*`, `05-vnav-lnav-*`, `06-ils-tracking-*`, `metadata.json`).

### Scenario coverage notes

| TEST_SCENARIOS IDs | Covered | Notes |
|---|---|---|
| T05, T06, T07, T08-partial, T12 | Yes in DOM/state tests and screenshots | Heading wrap, HDG SEL/alt capture, APP armed, LOC/G/S capture/centering, configured approach. |
| T01–T04, T09 | Not directly reproducible | Simulator starts as an airborne EH594 snapshot; no ground roll, takeoff, go-around/missed-approach state fixture. |
| T10 | Partial | Missing/untuned ILS hides scales/pointers and APP is inhibited; no full air-data fault model. |
| T11, T13, T14 | Partial | MAP centered format and mobile/desktop aspects covered; other ND formats, extreme range changes/negative altitude/off-scale stress fixtures not all present. |

## Residual approximations / dependencies

1. Proprietary Boeing font metrics are approximated with B612; text sizes are fitted to the 280×374 PFD and 246×374 ND viewBoxes.
2. PFD attitude is a simplified flight-path model; slip/skid is centered, and no AOA/pitch-limit/FPV or rising-runway model exists.
3. Rolling IAS/altitude drums are numeric updates at simulator cadence rather than mechanical drum animation.
4. Speed envelope bars use a flap-index schedule and the FCOM PI.10.6 VREF baseline at the fixed 65.8 t trainer weight; the full FMC weight/performance database is not modelled. The documented drag/thrust calibration is in `docs/ENERGY_MODEL.md`.
5. ND supports the MAP centered format and published scenario route only; EFIS ND format switching (APP/VOR/PLN), bearing pointers/VOR2, navaid/airport database symbols, holds/missed legs, T/D/T/C/VSD, RNP/ANP and weather/terrain/traffic are deferred with the missing model/data.
6. Selected minimums, metric altitude, inHg pressure selection, radio minimums and runway extension are deferred because the compact trainer has no EFIS control/data source for them.
7. Autoland LAND 2/3, rollout and fail-operational status logic are not modelled; CMD, FD, SINGLE CH and CWS statuses are state-driven.
