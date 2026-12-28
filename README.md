# 737 MAX 8 — Approach & Landing Trainer

Unofficial familiarization trainer for practicing a Boeing 737 MAX 8 approach and landing checklist flow. Static HTML/CSS/JS, no build step, no external network requests.

> Not affiliated with The Boeing Company. Not for real-world flight operations.

## Run

Live version: [https://ming-gpu.github.io/b737-approach-trainer/](https://ming-gpu.github.io/b737-approach-trainer/)

Open `index.html` directly, or serve the folder:

```sh
python3 -m http.server 4173
# then open http://127.0.0.1:4173/
```

## Scenario

Example approach: **Eindhoven (EHEH), IPTAS 2F arrival, ILS X RWY 21**, in low grey overcast / fog. The trainer starts at the point where the approach checklist begins: the chart's QNH-switch fix **EH594**, on the 064° leg to BESTI.

- STAR IPTAS 2F: IAF `IPTAS` FL070 → `EH582` FL060 → `EH594` (switch to QNH) → `BESTI` MNM 4000 → `GILIV` 10.2 EHO, 2000 ft → `EH567` FAF 6.1 EHO, 2000 ft → `EH584` 4.0 EHO → `RWY 21`.
- Trainer start: **EH594**, 3.4 NM before `BESTI`, **5100 ft AMSL on QNH 1008**, **210 KIAS**, heading **064° MAG**. This is a CDO snapshot on an approximately 3° path to cross BESTI at 4000 ft; the chart does not publish a spot altitude at EH594.
- Initial flight state: GS ≈ 238 kt, VS -1200 fpm, MCP `210 / 064 / 4000 / -1200`, HDG SEL and V/S engaged. Both altimeters start at **STD** (about 5250 ft pressure altitude) because the first checklist action is the QNH switch; the single glareshield BARO knob drives both CAPT and F/O (F/O is linked). NAV1 113.60 / CRS 080, flaps 5, gear up, speed brake **OFF** (DOWN/retracted detent), autobrake OFF, start switches FLT, landing lights OFF, transponder **TA/RA**. FCOM NP.21.53 selects TA/RA before takeoff and leaves it selected for flight; it is not an approach-checklist change. Below 1,000 ft RA, TCAS automatically displays TA ONLY with TA/RA selected.
- Localizer `EHO` 109.750 MHz, final approach track / CRS 212° MAG, DME required (EHO CH34Y). FAF `EH567` at 6.1 DME EHO, 2000 ft AMSL.
- QNH 1008 hPa (training value), VREF 146 kt (Flaps 30) at the 80% MTOW trainer weight; VREF Flaps 40 is 141 kt. These come from FCOM PI.10.6 interpolated at 65,752 kg (80% of the 82,190 kg MTOW limit in FCOM L.10).
- Procedure references: EHEH AD 2 IAC 9 (ILS X or LOC X RWY 21) and EH ENR 1.7, AIRAC AMDT 11-2026. Boeing 737 FCOM NP.21 says the approach procedure normally starts at transition level and is completed before the IAF; operator SOPs differ, and this trainer uses the EHEH QNH-switch fix as the start of the checklist. This is an unofficial training aid — always use current official charts and your operator's procedures for real flight.

## Modes

- **Guided**: nine-item approach checklist, then four-item landing verification. The sidebar shows the current item and hints. Completion shows time, items, hints used, and landing config. The transponder is already verified as TA/RA at scenario start because it is set before takeoff; the remaining eight approach items are changed by the PM.
- **Free play**: every control stays live, the guided checklist is snapshotted and restored when you return.
- **Pause / Resume**: the top-bar button freezes the flight model, flight timer, flap/gear transit timers and scheduled completion; Resume continues from the same state.

Approach items auto-complete from aircraft state and can be reverted. In the landing phase, clicking an already-correct control (or its checklist row) verifies it without changing it. Changing a verified control resets that verification.

## Cockpit controls

Controls sit on the panel where they belong in the 737:

- **Forward overhead (P5)**: left and right landing light switches; engine 1 and 2 start selectors with four positions `GRD / OFF / CONT / FLT` (`GRD` is spring-loaded back to `OFF`).
- **Glareshield**: one combined EFIS panel with **BARO** and **CRS** side by side (F/O BARO is removed and linked to the Captain), flanking the MCP (A/T ARM, N1, SPEED, VNAV, LVL CHG, LNAV, HDG SEL, VOR LOC, APP, ALT HLD, V/S, CMD A/B, CWS A/B, and the speed / heading / altitude / vertical-speed selectors).
- **Center forward panel (P2)**: landing gear lever and three green lights, autobrake selector in the real clockwise order `OFF / 1 / 2 / 3 / MAX / RTO` (RTO is rejected-takeoff only and will not arm in flight; MAX is the pulled-out setting), analog flap position gauge with all nine detents.
- **Center pedestal**: speed brake lever with `OFF / ARMED / FLIGHT DETENT`, flap lever with nine detents `UP / 1 / 2 / 5 / 10 / 15 / 25 / 30 / 40`, transponder mode selector, and a compact NAV/ILS receiver with ACT/STBY and XFER. There is no NAV IDENT pushbutton: the transponder IDENT switch is for ATC identification, while the ILS station Morse ident is monitored through receiver audio.

Interaction:

- **Knobs** (BARO, CRS, MCP SPD/HDG/ALT/VS, autobrake, transponder): drag vertically, scroll, or focus and use arrow keys / PageUp / PageDown. Autobrake and transponder knobs also cycle on click. Clicking the EFIS BARO knob pushes STD (1013 hPa); rotating it returns to QNH and updates both linked altimeters.
- **Landing gear**: click the lever or drag it up/down. Transit takes about 2 seconds; the three green lights follow.
- **Flaps**: drag the lever along the nine-detent gate, click a detent label, or focus the lever and use arrow keys. The lever selects the detent immediately, while the surfaces, analog gauge and EIS flap pointer travel with realistic hydraulic delay. Normal system B timing is modelled at 25 s full travel (`UP`↔`40`) and 11 s `UP`↔`1`, consistent with the 737 maintenance-manual 11–14 s check; detent changes in between are proportioned to that travel. The approach checklist completes only after the flaps actually settle at 30 or 40.
- **Speed brake**: starts in **OFF** (DOWN/retracted); click toggles OFF/ARMED, drag through ARMED to FLIGHT DETENT, click a detent label, or use arrow keys. ARMED does not deploy the spoilers in flight; FLIGHT DETENT deploys all flight spoilers and adds real drag.
- **Engine start switches**: click to toggle CONT/FLT, drag through all four positions, or use arrow keys/wheel. Selecting GRD runs the starter sound and springs back to OFF.
- **MCP**: click mode switches to engage, arm, or deselect per FCOM logic (see below); drag/scroll/focus the four selectors to set speed, heading, altitude and V/S. A/T ARM is a separate switch.
- **Switches and buttons**: click landing lights, NAV XFER, and transponder modes.

## Instrument displays

The three main displays follow the 737 MAX 8 layout:

- **PFD**: two-line FMA (engaged modes green, armed modes white, mode-change highlight boxes), live full-screen attitude horizon with centered pitch ladder and bank pointer, moving flight-director bars, airspeed tape with selected-speed bug, VREF bug and speed-trend vector, altitude tape with selected-altitude bug and altitude-alert boxes, actual vertical-speed pointer with selected V/S bug, centered ILS localizer/glideslope diamond pointers and VNAV vertical-path diamond pointer on the right-hand deviation scale, QNH/STD, GS, CRS, VREF, RA, and the bottom heading arc with selected-heading bug and `SEL HDG` readout.
- **ND**: heading-up 10 NM map centered on the simulated airplane position; all published route points (`IPTAS`, `EH582`, `EH594`, `BESTI`, `GILIV`, `EH567`, `EH584`, `RWY21`) are drawn at their chart positions with solid magenta route legs, active-next waypoint data, range rings, compass arc, ILS course arrow when tuned, wind arrow and NAV / CRS / DME / NEXT blocks. GS/TAS, DME, wind and waypoint distance update from the flight model. DME is also repeated in the top menu bar.
- **Engine display (EIS)**: N1, EGT and N2 arcs with digital readouts, fuel flow, oil pressure / temperature / quantity, vibration, flap position dial, and fuel quantity with the 65.8 t trainer gross weight. N1/EGT/N2/FF respond to the autothrottle, flight path, speed brakes, flaps and landing gear.

The outside-view text strip (`EHEH / IPTAS 2F / ILS X 21 / DME / KIAS`) and the center-panel standby instrument (ISFD) are removed to keep the trainer compact and single-screen.

## PFD, MCP and energy model

The flight model, AFDS and displays are driven from the 737 MAX FCOM (Chapter 4 Automatic Flight, Chapter 10 Flight Instruments and Chapter 15 Warning Systems) and the FCOM Performance Inflight / FCTM data for the 737-8 LEAP-1B27 package:

- **Basics**: the aircraft has real position, altitude, IAS/TAS/GS, heading, bank, pitch, vertical speed, wind (250°/12), thrust, drag and configuration effects. MCP selected values move the PFD bugs and command the aircraft. The Captain's BARO setting is the selected-altitude reference for the A/P and F/D, as on the 737; changing QNH therefore changes the indicated altitude and capture target.
- **Autothrottle**: `MCP SPD` / `FMC SPD` solve the energy balance for the thrust needed to hold the current speed and path, then add a speed-error correction; `N1` holds FCOM max-climb N1; `LVL CHG` uses climb N1 or idle and pitch to hold MCP speed; `RETARD`/`ARM` go to the idle schedule. Pushing an illuminated SPEED or N1 switch deselects the mode to `ARM`; pushing SPEED/N1 when armed or in another compatible mode re-engages it. Incompatible selections are inhibited and reported.
- **Roll modes**: `HDG SEL` turns to and tracks the MCP heading bug (25° bank limit). `LNAV` tracks the active FMC route with lookahead path following and turn anticipation, and disconnects at route end/LOC capture. `VOR LOC` or `APP` arms `VOR/LOC`; localizer capture happens near the beam and `APP` also arms `G/S`. `APP` allows dual-channel CMD; both CMD switches can be engaged in APP, otherwise the second CMD replaces the first. `CWS A/B` engages control wheel steering and displays `CWS R/CWS P`.
- **Pitch modes**: `V/S` holds the selected vertical speed (or engages at present V/S when pushed). `ALT HLD` holds the selected altitude or the altitude where pressed; pushing ALT HLD at a non-selected altitude lights the switch, and at the selected altitude the light extinguishes. `LVL CHG` commands pitch to hold MCP speed. `VNAV` follows the geometric FMC vertical path with `VNAV PTH` (vertical deviation diamond centered on the path), levels as `VNAV ALT` at the MCP-constrained altitude and resumes when a lower MCP altitude is selected. `G/S` follows the simulated 3° ILS glideslope after localizer capture, with the deviation diamond centering when on glidepath.
- **Altitude capture**: V/S, LVL CHG and VNAV decelerate onto the MCP altitude through `ALT ACQ` then `ALT HOLD` (or `VNAV ALT`). Selecting a new MCP altitude while holding the selected altitude arms `V/S`; moving the V/S wheel or pushing V/S engages it. Selecting a new altitude during `ALT ACQ` engages `V/S` at the existing vertical speed. Altitude alert boxes follow the 900 ft acquisition and 300 ft deviation bands and are inhibited with flaps 25+ or after G/S capture.
- **Autopilot disconnect**: pushing an illuminated CMD/CWS switch disengages the A/P while FD guidance and modes remain; `FD` is annunciated. F/D command bars follow the computed pitch and roll commands. Mode changes carry the FCOM 10-second highlight box.
- **Energy management**: weight is fixed at **65,752 kg** (80% of the 82,190 kg MTOW). A drag polar fitted to FCOM PI.10.59/64 terminal-area level-flight N1 tables and PI.10.74 final-approach tables gives real flap, gear and speedbrake drag; engine thrust is a calibrated function of N1 and density; speed changes follow `m dV/dt = T - D - W sin γ`. Flight detent spoilers add calibrated drag (FCTM 4.20 descent-rate difference), so the A/T must raise N1 and speed decays if the A/T reaches its limit. Flaps and gear similarly increase required N1. See [`docs/ENERGY_MODEL.md`](docs/ENERGY_MODEL.md) for equations, coefficients and sources.
- **Simplifications**: this is a familiarization aid, not a full FMC/IRS/airframe simulation. Weight/fuel burn, ground roll, hydraulics, failures, LAM/MLA spoiler lift effects and full autoland rollout are not modelled. Always use current official charts, FCOM/FCTM and operator procedures for real flight.

## Display fidelity

The PFD and ND were rebuilt against production MAX 8 photographs and the supplied MAX FCOM display/automatic-flight chapters: upper horizon + lower black compass region, three-column FMA with separate AFDS status field, centered pitch ladder, bank/roll pointer, independent FD bars, speed/altitude tapes with computed envelope bars and 20 kt/200 ft labels, conditional RA and approach reference, track-up MAP ND with real geographic positions, active waypoint block, and corner receiver data. See [`docs/DISPLAY_FIDELITY.md`](docs/DISPLAY_FIDELITY.md) for the reference matrix, 112-item checklist status, screenshot metadata and residual approximations.

## Layout and device targets

### Desktop (1080p browser)

At 1920×1080 (and typical 1080p browser viewports) the cockpit keeps its fixed 1320×840 coordinate layout and scales to fill the stage, with the 388 px checklist sidebar docked on the right. Below 1180 px the sidebar becomes an overlay drawer with a dimming scrim and the Checklist toggle. The top bar carries the compact title, scenario pill, live DME readout and Pause/Reset/sound controls.

### iPhone 15 Pro Max (430×932 portrait)

Below 820 px the fixed 1320×840 cockpit becomes a compact single-screen portrait board — no tabs and no scrolling. The board is tightened so it fits one screen with room to spare:

- slim low-overcast strip (no outside HUD text)
- Forward Overhead (P5): landing lights + engine start side by side
- combined EFIS BARO + CRS row, with the six-column MCP underneath
- Main Instruments: PFD, ND and engine display (EIS) in one row
- Center Forward Panel (P2): landing gear, autobrake and flap gauge in one row
- Center Pedestal: speed brake + flaps on top, compact transponder + NAV/ILS below (no IDENT button)

The board keeps its natural proportions and is scaled/centred by `resizeCockpit()` to fit the space above the bottom dock. On phones the top bar and fixed caption/Checklist dock are 46 px tall; the brand icon/title is hidden and DME moves into the menu bar. The checklist opens as a bottom sheet only when requested. Drag controls use live element positions, so levers and knobs work under touch and at any scale.

### iPad mini

- **Portrait (744×1133)**: same single-screen board, scaled up (up to 1.25×, 520 px natural width) with a 54 px top bar, 52 px dock, larger top-bar targets, and a centred checklist sheet capped at 620 px.
- **Landscape (1133×744)**: full-width cockpit with the checklist in a slide-in overlay drawer. Tap Checklist, close, or the scrim to toggle it.

## Files

- `index.html` — cockpit, sidebar, and modal markup
- `styles.css` — layout, cockpit styling, responsive drawer
- `app.js` — state, energy model, display rendering, Web Audio sounds, checklist logic
- `tests/display-fidelity.cjs` — Playwright display/state regression checks
- `tests/energy-layout.cjs` — compact console, pause and energy regression checks
- `docs/ENERGY_MODEL.md` — drag/thrust calibration equations, coefficients and FCOM/FCTM sources
- `docs/DISPLAY_FIDELITY.md`, `docs/shots/` — reference matrix, checklist status and validation screenshots
- `assets/fonts.css`, `assets/fonts/` — locally hosted B612, Barlow Condensed, Inter, JetBrains Mono

Run the regressions with:

```sh
node tests/display-fidelity.cjs
node tests/energy-layout.cjs
```
