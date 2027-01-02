# 737 MAX 8 PFD / ND display fidelity report

This report covers the captain PFD/mini-map and inboard ND in the compact two-pane trainer. It is a reconstruction for familiarization, not certified avionics software.

## IFR comparison

| Reference | What changed in the trainer | Remaining difference |
|---|---|---|
| [MAX 8 flight deck photograph](https://commons.wikimedia.org/wiki/File:737_Max_Cockpit.jpg) and [line pilot’s report](https://www.robertgraves.com/2018/03/boeing-737-max-8-pilot-report.html?m=1) | The navigation and engine panes share an inboard bezel. The MCP has fluted selectors, a winged heading knob, ribbed V/S wheel and inset indicators. The levers have distinct grips and detent gates. | The single-screen captain’s layout compresses panel spacing and uses a horizontal flap gate. Live zoom helps with the smaller labels. |
| [737-8 FCOM, approach capture](https://www.manualslib.com/manual/2823627/Gol-737-8.html?page=900) | Raw ILS reception is separate from the trainer’s course check. Both beams must capture for APP lockout. SINGLE CH stays visible until FLARE arms. | One receiver and linked F/D switch stand in for both sides. A frequency match supplies the simulated signal. No beam interference or integrity monitoring. |
| [737-8 FCOM, landing sequence](https://www.manualslib.com/manual/2823627/Gol-737-8.html?page=930) | Dual-channel flare and throttle retard use radio altitude. The preset lets the user monitor minimums, mode changes and touchdown. | No full autoland redundancy, pilot pitch inputs, manual braking or go-around simulation. |
| [737-8 FCOM, N1 reference](https://www.manualslib.com/manual/2823627/Gol-737-8.html?page=906) | Green N1 limit indications are independent of instantaneous engine response. | Trainer limit schedule, fixed mass and coupled engines. No independent engine control or faults. |
| [EHEH ILS X RWY 21 chart](https://eaip.lvnl.nl/web/eaip/AIRAC%20AMDT%2001-2026_2026_01_22/documents/Root_WePub/Charts/AD/EHEH/EHEH-IAC-21-ILS-LOC-X.pdf) | The map, deviations, range and guidance share route and runway geometry, including the 50 ft threshold crossing height. | Static scenario. RADIO 200 and BARO 1000 are examples. No live chart, database or minima selection logic. |

Current captures show the [captain’s instrument panel](shots/07-ifr-approach.png), [PFD at minimums](shots/08-ifr-minimums.png) and [APP navigation display](shots/09-ifr-app.png). The [track-up map](shots/10-ifr-map.png) shows the altitude prediction arc. The [engine display](shots/11-ifr-engine.png) shows the green G/A reference and white actual N1 values.

### Replay observations

A controlled browser replay started at EH594, selected QNH 1008 and CRS 212°, transferred EHO to active, set MCP altitude 2,000 ft, and selected LNAV, APP and the second CMD. The test selected 180 kt and flaps 15 at 100 simulated seconds, then 151 kt, gear down, flaps 30, autobrake 3 and speed brake armed at 195 seconds. This is a repeatable software test. It does not prescribe a flight procedure.

| Simulator measurement | Observed result |
|---|---|
| Largest absolute LOC deviation sampled once per second after capture through second 194 | About 0.8 dot, down from about 2 dots in the earlier replay |
| Localizer and glide slope capture | 134.5 s and 191.8 s |
| FLARE armed, FLARE active, RETARD | About 1,498, 49 and 26 ft simulated RA respectively |
| Threshold crossing | About 50 ft over the threshold at 151 KIAS |
| Touchdown | About 147 KIAS and 147 fpm descent, 521 m beyond the threshold, 6.4 m off centerline |

The results describe a single simulated run under fixed wind and mass. They do not establish aircraft performance or training qualification.

## Selected configuration assumptions

- Production airline **Boeing 737 MAX 8** MAX Display System (MDS) layout, observed in R1 (Robert Graves, 2018 MAX 8), R2 (Bonza 737-8, 2024) and R3 (Wikimedia Commons MAX cockpit, 2024): full-width upper attitude/tape region, lower black compass/mini-map region, outboard DU PFD and inboard DU ND.
- R5 (Inside Avia close-up) is treated as a secondary symbol reference only because its subtype/provenance is unverified and it shows a different PFD masking/format.
- Display symbols follow the GOL MAX 8 FCOM referenced above (Chapter 10 Flight Instruments, Chapter 4 Automatic Flight, Chapter 15 Warning Systems) for behavior and visibility. Geometry is fitted to the production photographs and the known B612 close-match font because Boeing's proprietary display font and exact pixel metrics are not available.
- The trainer preserves its compact PFD / ND / EIS row. AUX, a full four-DU physical layout, split inboard formats, a full-screen VSD, terrain/weather/traffic and systems synoptics remain outside this compact scope; a compact MAP-only vertical situation display overlay is modelled.
- Palette: flat black display background, sky `#0d7dd0`, ground `#8b6516`, white `#f2f2f2`, green `#50ff46`, magenta `#ff4dff`, cyan `#38d9f5`, amber `#ffb629`, red `#ff3030`. Photo colour management/glare was not sampled blindly.

## Reference matrix

| Element | Reference evidence | Implementation / location |
|---|---|---|
| Full-width upper horizon; separate lower black compass region | R1, R2, R3 PFD photos; checklist items 2, 3, 10 | PFD horizon clipped to `y=0..278`; lower black mask `y=278..374`; no horizon continuation behind compass (index.html `pfdHorizonClip`) |
| Three-column FMA, armed row, separate AFDS status | R5; FCOM 4.10.21–4.10.23; checklist 11–18 | `fmaAt/fmaRoll/fmaPitch` in three top columns; `fmaRollArmed/fmaPitchArmed` armed row; `fmaAp/fmaAp2` centered below; 10 s mode-change boxes |
| Bank scale, roll pointer, slip/skid | R5/symbol reference; FCOM 10.10.12; checklist 19–20 | `pfdBankScale` generated ±60°; rotated `pfdBankPointer`; `pfdSlipSkid` centered (simulator models coordinated flight; see residuals) |
| Fixed airplane symbol and FD crossbars | R1/R3/R5; FCOM 10.10.12, 4.20.3; checklist 21–23 | PFD wing/centre symbol; independently driven short pitch/roll FD bars drawn over symbol |
| Pitch ladder and labels | R1/R3/R5 close-up; checklist 24–25 | Horizon-local centered ladder, 2.5° minor/5° major lines, 10°/20° labels |
| Airspeed tape, bugs and envelope | R2/R3/R5; FCOM 10.10.6–10.10.10; checklist 29–38, 40 | 20 kt labels, 10 kt medium / 5 kt minor ticks, outline magenta selected-speed bug, open/off-scale clipping, green REF bug, green current/next flap maneuver-speed ticks/labels right of IAS tape (fixed-weight FCOM PI.10.6/PI.10.60 approximation; 2 approx, 10 same as 5, landing uses VREF), speed trend, red/black max-speed bar, amber/black min-maneuver bar, red/black approximate shaker bar; low-speed/shaker bands hidden on rollout |
| Altitude tape, selected altitude, pressure | R1/R3/R5; FCOM 10.10.24–10.10.27; checklist 44–49 | 200 ft labels, 100 ft medium / 20 ft minor ticks, 20 ft digital rounding, outline magenta selected-alt bug, black current-alt window, altitude-alert boxes, `STD`/`NNNN hPa` |
| VSI | R1/R5; FCOM 10.10.28; checklist 41–43 | Dedicated right-hand nonlinear 6-2-1-1-2-6 scale, actual VS pointer, magenta selected VS bug, numeric readout blank below 400 fpm |
| ILS and VNAV deviation | FCOM 10.10.16–10.10.18, 10.10.14; checklist 55–57, 112 | Localizer horizontal dots + diamond pointer; shared vertical deviation scale center `y=202`, 16 px/dot; GS diamond for ILS, VNAV diamond for VNAV PTH/SPD/ALT; centers when on path |
| Radio altitude | FCOM 10.10.18; checklist 58–59 | Conditional `RA` above mini-map, hidden above 2500 ft AGL |
| Approach reference | FCOM 10.10.16; checklist 52–54 | The upper-left block shows procedure, course, tuned station (EHZ or EHO) and DME. RNP uses GNSS and distance to threshold. Identification is verified from audio; there is no NAV IDENT button requirement. |
| Compass/mini-map | R1/R3/R5; FCOM 10.10.29–10.10.32; checklist 62–70, 72–73 | Semicircular gray compass card, two-digit 10° labels, fixed white lubber triangle, magenta selected-heading bug, `SEL HDG nnn MAG`, GS/TAS lower left; FLAPS removed from PFD |
| ND MAP geometry and track-up presentation | R1/R3/R5; FCOM ND MAP figures; checklist 74–87 | Full-display black map, track-up projection with geographic waypoint coordinates, white ownship symbol, white track pointer, magenta selected-heading bug, 5–640 NM range box, half/full range rings, compass arc, bright green smooth selected-altitude range arc in any closing mode (clipped to MAP range; hidden in APP/ground/level/diverging/out-of-range), and a compact MAP-only VSD band (`#ndVsd`) showing active-leg path, aircraft marker, dashed MCP altitude and next waypoint/runway tick/label (hidden in APP, on ground, missed and with no valid active path) |
| ND route symbols and data | R1/R3/R5; FCOM 10.10.49–10.10.51; checklist 88–108 | Magenta route polyline from ownship to the active waypoint and onward; passed waypoints and legs are removed; active open star, subsequent filled diamonds; runway endpoint; active waypoint block top-right with name/altitude/distance; corner receiver data (`VOR 1`/`ILS 1`, frequency, DME, CRS, procedure), `FMC L`; full-width footer removed |
| ND lower data blocks | R3 ND photo; checklist 104–109 | Small bottom-left and bottom-right blocks only; stationary outer clip keeps the rotating compass ticks/heading bug clear of the bottom blocks (including headings near 212°); `NEXT` footer removed/hidden into active waypoint block; duplicated autoflight mode text hidden |
| ND APP | ILS approach format | Heading-up compass, selected course, localizer deflection, G/S pointer and station data. The EFIS mode does not engage the autopilot. |
| Landing FMA | FCOM 4.10 / 4.20; dual-channel autoland | `FLARE` arms below 1500 ft RA and displays in the armed row; `FLARE` replaces `G/S` when engaged near 50 ft; `RETARD` replaces `MCP SPD` near 27 ft. Requires both CMD, captured LOC in `VOR/LOC` and flaps 30/40; loss of dual CMD or approach guidance invalidates it. HDG SEL is inhibited with LOC and G/S captured. Single-channel stays `G/S`/`SINGLE CH` with no `FLARE`; modes clear after touchdown rather than showing unmodelled rollout modes. |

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
| 36, 37, 39 | Partial / Deferred | Green REF speed bug/label uses FCOM PI.10.6 at the 65.8 t trainer weight (VREF30 146 kt, VREF40 141 kt); green current/next flap maneuver-speed ticks use fixed-weight FCOM approximations (UP 211, F1 191, F2 approx 181, F5/F10 171, F15 161, F25 151, with VREF at F25; hidden at landing flaps). Takeoff V-speeds are outside the airborne approach snapshot. |
| 38 | Done | Misplaced `FLAPS`/VREF block removed from PFD; `REF` placed at lower speed-tape edge. |
| 40 | Partial | Conditional Mach readout (≥0.40) derived from simulated TAS and TAT −2°C; MCP C/O Mach selection not fitted. |
| 41–43 | Done | Dedicated nonlinear VSI, pointer, labels, blank-below-400 readout and clamp. |
| 44 | Done | Altitude labels every 200 ft, medium 100 ft, minor 20 ft. |
| 45 | Partial | 20 ft rounding and negative numeric values supported; rolling drum animation approximated. |
| 46, 47 | Done | Outline magenta selected-alt bug; selected altitude above tape. |
| 48, 49 | Partial | `STD`, `NNNN hPa` and the white preselected-QNH window below STD are shown; inHg selection not modelled. |
| 50, 51 | Deferred | Print/landing-elevation crosshatch and metric altitude option need airport/EFIS option data. |
| 52–54 | Done | Conditional upper-left approach block separates procedure label from FMA modes and shows station frequency/course/DME on ILS and LOC; station identification is not gated by a pushbutton. |
| 55–57 | Done | Rebuilt LOC/GS dot scales and filled/open diamonds with off-scale clamping; invalid ILS simply hides scales/pointers. |
| 58, 59 | Done | RA moved above lower region, shown only ≤2500 ft AGL (no 10 s white highlight). |
| 60, 61 | Partial | Independent RADIO and BARO values, BARO marker, amber crossing alert and push acknowledgment. Rising runway omitted. |
| 62–69 | Done | Lower gray compass card, abbreviated two-digit labels/ticks, fixed lubber triangle, magenta heading bug, `SEL HDG nnn MAG` with green MAG. |
| 70 | Done | GS/TAS moved to lower-left compass area; wind on ND near GS/TAS. |
| 71 | Partial | Independent NAV1/NAV2 active/standby tuning and monitor XFER; NAV1 is the sole guidance source. Selectable bearing pointers/VOR2 deviation display are not supported. |
| 72, 73 | Done | Standalone PFD `CRS` moved into conditional approach block; visible FLAPS text removed from PFD. |
| 74 | Done | PFD and ND preserve their logical viewBoxes and aspect ratios at all breakpoints; full 4-DU layout is N/A. |
| 75 | Partial | Selectable track-up MAP and heading-up APP. No VOR or PLN. |
| 76–79 | Done | Track readout `TRK nnn MAG`, green MAG, top-left range box, distinct heading/track state. |
| 80–83 | Done | White outline ownship triangle, compass ticks and labels, half and full range rings, selectable MAP range. |
| 84–86 | Partial / Done | Selected heading bug, separate HDG/TRK/selected heading, wind arrow/data near GS/TAS. Selection vector line is not drawn. |
| 87–89 | Done | Route stroke/joins, active open star vs subsequent filled diamonds, active top-right block. |
| 90, 91 | Partial | Active route solid magenta; inactive/modified styles and computed fly-by turn arcs are not drawn as separate ND geometry. |
| 92–94 | Done | Active waypoint block top-right; `#ndNext` floating label hidden; distance shown in block. |
| 95–97 | Partial / Deferred | Runway endpoint/identifier shown; no green runway arrow; runway extension depiction deferred (needs localizer/approach policy). |
| 98–102 | Partial | Green altitude prediction arc based on current rates. MAP previews the missed flight plan and the EHOJI hold, with active LNAV tracking. Compact MAP VSD overlay uses existing VNAV/ILS path and route constraints. No T/D, T/C or full constraint data. |
| 103 | Deferred | Airport/VOR/NDB fix database is not part of the scenario data. |
| 104 | Done | Invented full-width ND footer and divider removed. |
| 105–108 | Done | Corner receiver labels/frequency, procedure source label, DME, and active-waypoint distance/altitude integrated; no oversized `ILS X`/`NEXT` footer. |
| 109 | Done | Duplicated autoflight roll mode text removed from ND (`#ndMode` hidden). |
| 110, 111 | Partial | RNP MAP shows RNP 0.3, simulated ANP, final XTK and Baro-VNAV VDEV. The GNSS status opens a trainer verification panel. The optional ANP fault is scripted. No RAIM calculation, bearing pointers or dynamic FMC source selection. |
| 112 | Done | VNAV vertical path and ILS glideslope diamond pointers on the PFD vertical deviation scale; compact MAP VSD overlay renders the active vertical profile and selected MCP limit. |

Optional P2 formats (AUX, full/split inboard, VSD, terrain, weather, TCAS, systems, alternate flap/AOA options) are deferred because the trainer has no certified data source for them and the compact layout intentionally keeps PFD/ND/EIS.

## Automated validation

- `node tests/flaps-arc-preview.cjs` — checks PFD current/next flap maneuver ticks, selected-altitude range arc across modes/zoom/hide cases, inverted speed-brake layout/drag/keyboard, EHOJI removal/random counts and live chooser route chart/altitude annotations.
- `node tests/display-fidelity.cjs` — checks clean display surface, centered pitch ladder, three-column FMA plus centered AFDS status, defaults (speed brake OFF, TA/RA, linked BARO, no NAV IDENT, top-bar DME), pause/resume, drag-driven N1, range-ring geometry and fixed viewBox, MAP-only VSD visibility/geometry (hidden in APP), heading wrap 359°→000°, conditional ILS availability, VNAV blank speed window, VNAV diamond centering while following the route, waypoint sequence `BESTI → GILIV → EH567 → EH584 → RWY21`, and ILS diamond centering after capture.
- `node tests/energy-layout.cjs` — checks one-screen layouts at 430×932, 390×844 and 360×800, panel bounds/hit testing, pause freezing flap transit and flight state, speedbrake energy response, linked BARO/NAV flow, and the full guided/landing flow.
- `node tests/short-final.cjs` — uses a relative `pathToFileURL` default, starts the short-final preset, checks dual CMD/`FLARE` arm, sidebar panel replacement and configuration, verifies pause freezes both flight data and the outside canvas, runs a pixel check for green threshold lights at 0.5 NM on the visible canvas, checks ROLLING before STOPPED, flies through flare/rollout to a full stop, checks A/T disengagement, ground idle and ground inhibitions, resets to EH594, verifies returning Guided restores original sim state/location/timer state, checks HDG SEL lockout and loss of guidance after retuning, contrasts single-channel (no flare, unsuccessful touchdown), and checks gear-up/out-of-runway unsafe detection plus restart.
- `node tests/ifr.cjs` covers the V/S step boundary, minimums, MAP/APP switching, range projection, raw ILS availability, approach lockout, F/D, autobrake, N1 reference, zoom and mobile input.
- Historical baseline captures and metadata in `docs/shots/` (`01-initial-desktop.png`, `02-initial-pfd.png`, `02-initial-nd.png`, `03-iphone-430x932.png`, `04-app-armed-*`, `05-vnav-lnav-*`, `06-ils-tracking-*`, `metadata.json`).

### Scenario coverage notes

| TEST_SCENARIOS IDs | Covered | Notes |
|---|---|---|
| T05, T06, T07, T08-partial, T12 | Yes in DOM/state tests and screenshots | Heading wrap, HDG SEL/alt capture, APP armed, LOC/G/S capture/centering, configured approach. |
| T01–T04, T09 | Not directly reproducible | No takeoff or Boeing TO/GA mode fixtures. The missed exercise uses a trainer preset with existing MCP modes. |
| T10 | Partial | Missing/untuned ILS hides scales/pointers and APP is inhibited; no full air-data fault model. |
| T11, T13, T14 | Partial | MAP, APP and mobile/desktop aspects covered; other ND formats, extreme range changes/negative altitude/off-scale stress fixtures not all present. |

## Residual approximations / dependencies

1. Proprietary Boeing font metrics are approximated with B612; text sizes are fitted to the 280×374 PFD and 246×374 ND viewBoxes. EIS symbology and the cockpit paint are stylized rather than a pixel-exact MAX panel recreation.
2. PFD attitude is a simplified flight-path model; slip/skid is centered, and no AOA/pitch-limit/FPV or rising-runway model exists. The outside view uses a fixed-perspective procedural scene without auto-framing so turns/off-course excursions naturally move the runway out of view; it includes approximate buildings, taxiways and weather attenuation. The terrain outside the airfield is flat.
3. Rolling IAS/altitude drums are numeric updates at simulator cadence rather than mechanical drum animation. Landing flare/rollout assumes straight runway tracking, no reverse thrust and simplified spoiler/autobrake deceleration; see `docs/ENERGY_MODEL.md`.
4. Speed envelope bars and green current/next flap maneuver-speed ticks use a fixed-weight schedule and the FCOM PI.10.6 VREF baseline at the fixed 65.8 t trainer weight; F2 is approximate and F10 uses the F5 value. The full FMC weight/performance database is not modelled. The documented drag/thrust calibration is in `docs/ENERGY_MODEL.md`.
5. ND supports MAP and APP for the scenario route. VOR, PLN, bearing pointers, navaid lookup, holds, missed approach turns, VSD, weather radar, terrain and traffic remain outside this model. GPS updating remains on during the simulated ANP alert. Satellite geometry, RAIM and RNP AR are outside the model.
6. Minimums use 10 ft steps. Metric altitude, inHg pressure selection, rising runway and extended runway centerline are omitted.
7. Autoland LAND 2/3, rollout and fail-operational status logic are not modelled; CMD, FD, SINGLE CH and CWS statuses are state-driven.
