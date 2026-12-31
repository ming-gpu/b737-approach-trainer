# 737 MAX 8 — Approach & Landing Trainer

737 MAX 8 IFR approach and landing trainer for practicing the instrument scan, mode changes, approach and landing checklist flow. The static trainer runs offline without a build step. Official approach chart PDFs are self-hosted locally under `assets/plates/`.

## Run

Live version: [https://ming-gpu.github.io/b737-approach-trainer/](https://ming-gpu.github.io/b737-approach-trainer/)

Open `index.html` directly, or serve the folder:

```sh
python3 -m http.server 4173
# then open http://127.0.0.1:4173/
```

## Choose an Eindhoven approach

Open **Approach**, select a runway, procedure and transition, then choose the first fix or **Short final** at 2 NM. The live preview draws a north-up MFD-style route chart. Every leg fix is labelled with its published chart altitude minimum or `—` where no restriction is published (including the FAF, step and threshold; simulator vectors are not published restrictions). Review the weather, use **New weather** to roll again and press **Start approach**. Cancelling leaves the flight untouched. **Reset** returns to the selected route start with the same weather. Reloading the page restores the original lesson.

## Continuous ATC arrival

**Start ATC** launches a running flight at FL120, 250 KIAS, 18 NM before DENUT or LNO. The first flight is inbound direct DENUT. Amsterdam Control eventually clears the DENUT 2E arrival; later calls depend on aircraft position and acknowledged radio instructions. Use **ATC / CDU** to acknowledge calls, access the self-hosted STAR PDF and program the CDU, whose key layout follows the 737 MAX FCOM.

Select the STAR on **DEP ARR** → **EHEH ARR** (`2R`) and check the active leg on **LEGS** before pressing **EXEC**. STAR selection adds charted tracks but does not clear the aircraft down or move it. Later, select the assigned approach separately. Approach expectation is not approach clearance. If the STAR reaches EHOJI without execution of the cleared approach, the route continues to EHOJI rather than switching to the approach. The QNH arrives with the CDO clearance; Tower issues landing clearance separately. Radio calls and the flight clock continue while the radio/CDU panel is open. Use **Pause** explicitly or the **1× / 2× / 4× / 8×** control, which returns to real time when a call needs a response. See [Eindhoven arrival exercise](docs/EHEH_ARRIVAL.md).

The published EHEH STAR 1 PDF is under `assets/plates/EHEH-STAR.pdf`. The controller schedule, callsign, traffic-free airspace and discrete KIAS/altitude calls are simulation assumptions, not live ATC.

[Approach chooser](docs/shots/12-eheh-chooser.png) · [Practice plate](docs/shots/13-eheh-plate.png)

The full exercise loads the route with **HDG SEL** and **V/S** active. To follow the route in the simulator, select **LNAV** and **VNAV** and manage the MCP altitude. Check the active and armed modes on the PFD. The **Plate** button opens the current flight's chart and restores the previous pause state when closed. The short-final exercise starts with final guidance already active.

**Random approach** loads a different runway and guidance combination, picks one of 38 compatible published entries and generates weather. It excludes simulated vectors. The trainer pauses at the first fix with LNAV, VNAV PTH and FMC SPD active. Review **Plate**, then press **Resume**. Manage the MCP altitude to continue the descent. **Reset** restores the same paused exercise and weather.

High entries start at FL070 with STD, 210 KIAS and flaps up. Set QNH at the indicated changeover fix. Low entries start on QNH at 180 KIAS with flaps 5. Both use a wind-corrected heading for the outbound leg. ILS and LOC starts have the receiver tuned and course set. RNP uses GNSS: the NAV panel shows `GNSS`, `RNP 0.3` and `GPS UPDATE ON`, and the ND MAP shows `RNP 0.3`. NAV frequencies remain monitor-only; XFER swaps them for follow-up/missed approach without changing FMC GNSS guidance. For RNP, set the practice BARO MINS and local QNH, then open the RNP checklist row or GNSS status block to verify the approach. MAP shows simulated ANP and final deviation. The optional accuracy-loss exercise pauses at 1.6 NM.

See [Eindhoven IFR practice](docs/IFR_PRACTICE.md) for four walkthroughs, a comparison with published data and the limits of the simulation.

| Procedure on either runway | Entry options | Final guidance in this trainer |
| --- | --- | --- |
| ILS X | CDO transitions | VOR/LOC and G/S via APP |
| LOC X | CDO transitions | VOR/LOC and pilot-selected V/S |
| ILS Y | Published Y transitions or simulator vectors | VOR/LOC and G/S via APP |
| LOC Y | Published Y transitions or simulator vectors | VOR/LOC and pilot-selected V/S |
| RNP Y, LNAV/VNAV | CDO transitions | GNSS LNAV and VNAV PTH |
| RNP Y, LNAV | CDO transitions | GNSS LNAV and pilot-selected V/S |

- **RWY 03** uses course 032°, EHZ 109.75 and FAF EH573. CDO entries are IPTAS 2D, OKLOV 2D, RUMER 2D and SOPVI 2D via ERSUL. ILS/LOC Y uses EH574 with entries from ITILV, MITSA or simulated vectors.
- **RWY 21** uses course 212°, EHO 109.75 and FAF EH567. CDO entries are IPTAS 2F, OKLOV 2F, RUMER 2F and SOPVI 2F via GILIV. ILS/LOC Y uses EH568 with entries from GEMTI or simulated vectors. The catalog has 42 manual runway/procedure/entry combinations including simulated vectors, and 38 valid random entries.
- **Weather** is synthetic. Choose random conditions, good visibility, breakout near minimums, fog, gusty crosswind or a cold-temperature exercise. **New weather** returns to the random generator. The random generator selects wind from within 40° of the magnetic course, limits crosswind to 12 kt, varies QNH between 990 and 1030 hPa, and varies ceiling and visibility from low overcast to clearer conditions. ILS practice allows ceilings up to 1,800 ft and visibility up to 6.5 km; non-precision practice allows up to 3,500 ft and 10 km. Ceiling generation uses the selected Category C obstacle clearance height as a reference. In the outside view, distance haze follows reported visibility and an overcast deck hides the runway until descent through the generated cloud base; approach lights remain visible somewhat farther. These are exercise settings, independent of live METARs, RVR and actual operating limits.
- **Plate** pauses the flight and opens a local sketch with legs, altitude profile, radio data, obstacle clearance and missed approach notes. The north-up leg diagram prints published fix restrictions with explicit type symbols (`≥ FL070`, `≤ 3000 ft`, `= 2000 ft`). Use the `Open PDF` / `View PDF` controls for the self-hosted chart PDF under `assets/plates/`; no external chart request is needed. The sketch uses rounded courses and distances. Profile interpolation and vector starts are simulation assumptions.
- **LAND (L)** records a landing call. On RNP and LOC it also requests the trainer’s visual landing assist below 180 ft RA after the decision point. On ILS, the existing dual-channel flare logic still applies.
- **TO/GA (G)** starts the missed approach, even after LAND while still airborne. Watch the climb, raise the gear and monitor the MCP. MAP previews the route in dashed cyan and shows it in magenta with LNAV active. The exercise continues through the turn to EHOJI and the hold.
- **Decision feedback** appears in the bottom strip without pausing. The exercise uses a practice DA or MDA rounded from Category C OCA, separate from the EFIS MINS alert. Without a call the aircraft continues in its current modes. Open **Flight** on a phone for the decision, reasons, timing and approach samples.

The catalog follows [LVNL EHEH AD 2.22 and 2.24, AIRAC 13/2026](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/eAIP/EH-AD%202%20EHEH%201-en-GB.html?amdt=show), effective 24 December 2026. Its six chart references are fixed to this edition. The simulator does not check for AIRAC changes, outages or NOTAMs.

## Original lesson

The initial approach is **Eindhoven (EHEH), IPTAS 2F arrival, ILS X RWY 21**, in low grey overcast / fog. The trainer starts at the point where the approach checklist begins: the chart's QNH-switch fix **EH594**, on the 064° leg to BESTI.

- STAR IPTAS 2F: IAF `IPTAS` FL070 → `EH582` FL060 → `EH594` (switch to QNH) → `BESTI` MNM 4000 → `GILIV` 10.2 EHO, 2000 ft → `EH567` FAF 6.1 EHO, 2000 ft → `EH584` 4.0 EHO → `RWY 21`.
- Trainer start: **EH594**, 3.4 NM before `BESTI`, **5100 ft AMSL on QNH 1008**, **210 KIAS**, heading **064° MAG**. This is a CDO snapshot on an approximately 3° path to cross BESTI at 4000 ft; the chart does not publish a spot altitude at EH594.
- Initial flight state: GS ≈ 238 kt, VS -1200 fpm, MCP `210 / 064 / 4000 / -1200`, HDG SEL and V/S engaged. Both altimeters start at **STD** (about 5250 ft pressure altitude) because the first checklist action is the QNH switch; the single glareshield BARO knob drives both CAPT and F/O (F/O is linked). NAV1 113.60 / CRS 080, flaps 5, gear up, speed brake **OFF** (UP/top, retracted detent), autobrake OFF, start switches FLT, landing lights OFF, transponder **TA/RA**. FCOM NP.21.53 selects TA/RA before takeoff and leaves it selected for flight; it is not an approach-checklist change. Below 1,000 ft RA, TCAS automatically displays TA ONLY with TA/RA selected.
- Localizer `EHO` 109.750 MHz, final approach track / CRS 212° MAG, DME required (EHO CH34Y). FAF `EH567` at 6.1 DME EHO, 2000 ft AMSL.
- Runway/ILS geometry: RWY 21 threshold elevation **67 ft**, LDA **2757 m**, width **45 m**, displaced threshold **244 m**; ILS X is a true **3°** path with **50 ft** RDH, and EHO DME reads **0.2 NM** at the displaced threshold. The short-final preset starts 2.0 NM before the threshold (about 2.2 DME at this geometry), whereas the original EH594 snapshot now reads about **10 DME**.
- QNH 1008 hPa (training value), VREF 146 kt (Flaps 30) at the 80% MTOW trainer weight; VREF Flaps 40 is 141 kt. These come from FCOM PI.10.6 interpolated at 65,752 kg (80% of the 82,190 kg MTOW limit in FCOM L.10).
- Procedure references: EHEH AD 2 IAC 9 (ILS X or LOC X RWY 21) and EH ENR 1.7, AIRAC AMDT 13-2026. Boeing 737 FCOM NP.21 says the approach procedure normally starts at transition level and is completed before the IAF; operator SOPs differ, and this trainer uses the EHEH QNH-switch fix as the start of the checklist. This is an unofficial training aid — always use current official charts and your operator's procedures for real flight.

## Modes

- **Guided**: nine-item approach checklist, then four-item landing verification. The sidebar shows the current item and hints. Completion shows time, items, hints used and landing configuration. On final, the checklist finishes quietly in the sidebar. The transponder starts verified as TA/RA. The other items depend on the selected exercise.
- **Free play**: every control stays live, the guided checklist is snapshotted and restored when you return.
- **Short final** enters free play at 2.0 NM with the selected weather, QNH set, flaps 30, Vref+5 (151 kt), gear down, landing lights on, spoilers armed and autobrake 3. It uses the final modes in the table above. ILS starts with dual CMD and FLARE armed. **Restart final** repeats the preset.
- **Pause / Resume**: the top-bar button freezes the flight model, flight timer, flap/gear transit timers, touchdown/rollout state, outside view and scheduled completion. Resume continues from the same state.

Approach items track aircraft state. RNP verification also requires explicit confirmation. In the landing phase, clicking an already-correct control (or its checklist row) verifies it without changing it. Changing a verified control resets that verification.

## Cockpit controls

The trainer groups the captain’s controls into a compact, single-screen layout.

- **Forward overhead (P5)**: left and right landing light switches; engine 1 and 2 start selectors with four positions `GRD / OFF / CONT / FLT` (`GRD` is spring-loaded back to `OFF`).
- **Glareshield**: linked BARO and CRS on the left, MINS and navigation display selectors on the right, and the MCP in the middle (F/D, A/T ARM, N1, SPEED, VNAV, LVL CHG, LNAV, HDG SEL, VOR LOC, APP, ALT HLD, V/S, CMD A/B, CWS A/B, and the speed / heading / altitude / vertical-speed selectors).
- **Center forward panel (P2)**: landing gear lever and three green lights, autobrake selector in the real clockwise order `OFF / 1 / 2 / 3 / MAX / RTO` (RTO is rejected-takeoff only and will not arm in flight; MAX is the pulled-out setting), analog flap position gauge with all nine detents.
- **Center pedestal**: speed brake lever marked `DOWN / ARMED / FLIGHT DETENT` with a ground-only `UP` deployment position (`DOWN` is internal `OFF`), flap lever with nine detents `UP / 1 / 2 / 5 / 10 / 15 / 25 / 30 / 40`, transponder mode selector, and a compact NAV/ILS receiver with ACT/STBY and XFER. For RNP the panel subtitle shows `GNSS` with a compact `RNP 0.3` / `GPS UPDATE ON` status block. There is no NAV IDENT pushbutton: the transponder IDENT switch is for ATC identification, while the ILS station Morse ident is monitored through receiver audio.

Interaction:

Across knobs, switches, dials and levers, horizontal drag/swipe or wheel right increases and left decreases. Vertical drag/wheel keeps each control's native direction. Gestures lock to one axis and do not double-step.

- **Knobs** (BARO, CRS, MINS, RANGE, MCP SPD/HDG/ALT/VS, autobrake, transponder): drag/swipe horizontally or vertically, scroll horizontally or vertically, or focus and use arrow keys / PageUp / PageDown. Autobrake and transponder knobs also cycle on click. Clicking the EFIS BARO knob pushes STD (1013 hPa); rotating it returns to QNH and updates both linked altimeters.
- **Landing gear**: click the lever or drag/swipe it up/down or horizontally (right/down lowers). Transit takes about 2 seconds; the three green lights follow.
- **Flaps**: drag/swipe the lever along the horizontal nine-detent gate, scroll it horizontally, click a detent label, or focus the lever and use arrow keys. All nine detents remain clickable. Retraction drag stops at 15 and 1; release and re-grip to cross either stop. The lever selects the detent immediately, while the surfaces, analog gauge and EIS flap pointer travel with realistic hydraulic delay. Normal system B timing is modelled at 25 s full travel (`UP`↔`40`) and 11 s `UP`↔`1`, consistent with the 737 maintenance-manual 11–14 s check; detent changes in between are proportioned to that travel. The approach checklist completes only after the flaps actually settle at 30 or 40.
- **Speed brake**: drag down or right from `DOWN` (stowed) through `ARMED` to `FLIGHT DETENT`. Drag up or left to retract. You can also use the wheel, arrow keys or detent labels. In flight, clicking the grip toggles `DOWN` and `ARMED`. Arming leaves the spoilers stowed; `FLIGHT DETENT` adds drag.
  - On touchdown, the armed lever moves to `UP` for full spoiler deployment. You can also select `UP` manually on the ground. If the lever is `DOWN`, selecting reverse above 60 kt deploys the spoilers. The trainer selects reverse automatically on touchdown.
  - Moving the lever to `DOWN` during autobrake rollout disarms automatic braking and lights AUTO BRAKE DISARM. Selecting autobrake OFF clears the lamp.
- **Engine start switches**: click to toggle CONT/FLT, drag/swipe or scroll through all four positions, or use arrow keys. Selecting GRD runs the starter sound and springs back to OFF.
- **MCP**: click mode switches to engage, arm, or deselect per FCOM logic (see below); drag/swipe or scroll the four selectors to set speed, heading, altitude and V/S. The V/S thumbwheel steps by 50 fpm below 1,000 fpm magnitude and by 100 fpm beyond that boundary. A/T ARM is a separate switch.
- **Switches and buttons**: click landing lights, A/T ARM, NAV XFER, and transponder modes; landing lights and A/T ARM also respond to drag/swipe/scroll (right/up turns on, left/down turns off).

## Instrument displays

The captain’s PFD sits beside a shared inboard display with navigation and engine indications. Tap any of the three panes or focus it and press Enter to enlarge it live. Tap again or press Escape to return. Zoom leaves the simulation running.

- **PFD** shows active and armed modes, flight director bars, attitude, airspeed and altitude tapes, speed limits, VREF, green current/next flap maneuver-speed ticks right of the IAS tape (fixed-weight FCOM approximation), vertical speed, radio altitude, ILS or VNAV deviations and selected heading. The F/D switch hides the command bars independently of CMD.
- **MINS** starts blank. Select RADIO for height above the simulated terrain or BARO for indicated altitude with the current altimeter setting. Turn or drag the knob to adjust in 10 ft steps: initial drag motion is fine (1 ft/px for 30 px, quantized to 10 ft), then accelerates for long motion (~150 px moves ~750 ft); normal wheel is coarse, Alt+wheel moves 10 ft, and arrow keys move 10 ft. The green reference turns amber below the setting. Push to acknowledge an alert or restore the illustrative default (200 ft RADIO or 1,000 ft BARO). These values are examples, not published approach minima.
- **MAP** is track-up with a projected route, active waypoint, wind, heading bug and range rings. Turn RANGE to select 5–640 NM. The bright green smooth range arc predicts where the aircraft will reach the selected MCP altitude from the captain indicated altitude and actual V/S, in any closing flight mode while the target is ahead and within range. On RNP MAP the lower-right corner shows `RNP 0.3`.
- **EFIS APP** displays a heading-up ILS course, raw deviations, station and distance. It changes only the display. **MCP APP** arms capture. Transferring 109.75 to the active receiver makes the raw signal visible. The trainer checks the selected runway course before allowing ILS capture. LOC suppresses G/S. RNP uses GNSS distance to threshold and does not use APP/localizer capture.
- **Engine indications** include N1, EGT, N2, fuel flow, oil data, vibration, flap position and fuel quantity. The green N1 limit and white actual N1 have different functions. The limit uses an approximate schedule, including a 95% G/A reference after G/S capture. The actual N1 follows the energy model.

For a quick instrument check on the initial ILS lesson, select **Short final**, then **RA** and **EFIS APP**. Watch the PFD minimums change at 200 ft RA and the FMA progress from armed FLARE to active FLARE and RETARD. Use **Reset** for the full approach.

## PFD, MCP and energy model

The model approximates selected 737-8 AFDS, instrument and performance behavior for this scenario.

- **Basics**: the aircraft has real position, altitude, IAS/TAS/GS, heading, bank, pitch, vertical speed, the selected wind (initially 250°/12 kt), thrust, drag and configuration effects. MCP selected values move the PFD bugs and command the aircraft. The Captain's BARO setting is the selected-altitude reference for the A/P and F/D, as on the 737; changing QNH therefore changes the indicated altitude and capture target.
- **Autothrottle**: `MCP SPD` / `FMC SPD` solve the energy balance for the thrust needed to hold the current speed and path, then add a speed-error correction; `N1` holds FCOM max-climb N1; `LVL CHG` uses climb N1 or idle and pitch to hold MCP speed; `RETARD`/`ARM` go to the idle schedule. Pushing an illuminated SPEED or N1 switch deselects the mode to `ARM`; pushing SPEED/N1 when armed or in another compatible mode re-engages it. Incompatible selections are inhibited and reported.
- **Roll modes**: `HDG SEL` turns to and tracks the MCP heading bug (25° bank limit). `LNAV` tracks the active FMC route with lookahead path following and turn anticipation, and disconnects at route end/LOC capture. `VOR LOC` or `APP` arms `VOR/LOC`; localizer capture happens near the beam and `APP` also arms `G/S`. `APP` allows dual-channel CMD; add the second CMD before descending below 800 ft RA. The FMA shows SINGLE CH after localizer capture until FLARE arms. `CWS A/B` engages control wheel steering and displays `CWS R/CWS P`.
- **Pitch modes**: `V/S` holds the selected vertical speed (or engages at present V/S when pushed). `ALT HLD` holds the selected altitude or the altitude where pressed; pushing ALT HLD at a non-selected altitude lights the switch, and at the selected altitude the light extinguishes. `LVL CHG` commands pitch to hold MCP speed. `VNAV` follows the geometric FMC vertical path with `VNAV PTH` (vertical deviation diamond centered on the path), levels as `VNAV ALT` at the MCP-constrained altitude and resumes when a lower MCP altitude is selected. `G/S` follows the simulated 3° ILS glideslope after localizer capture, with the deviation diamond centering when on glidepath.
- **Altitude capture**: V/S, LVL CHG and VNAV decelerate onto the MCP altitude through `ALT ACQ` then `ALT HOLD` (or `VNAV ALT`). Selecting a new MCP altitude while holding the selected altitude arms `V/S`; moving the V/S wheel or pushing V/S engages it. Selecting a new altitude during `ALT ACQ` engages `V/S` at the existing vertical speed. Altitude alert boxes follow the 900 ft acquisition and 300 ft deviation bands and are inhibited with flaps 25+ or after G/S capture.
- **Autopilot disconnect**: pushing an illuminated CMD/CWS switch disengages the A/P while FD guidance and modes remain; `FD` is annunciated. F/D command bars follow the computed pitch and roll commands. Mode changes carry the FCOM 10-second highlight box.
- **Energy management**: weight is fixed at **65,752 kg** (80% of the 82,190 kg MTOW). A drag polar fitted to FCOM PI.10.59/64 terminal-area level-flight N1 tables and PI.10.74 final-approach tables gives real flap, gear and speedbrake drag; bank angle increases wing loading and induced drag (`n = 1/cos φ`, capped at 45°); engine thrust is a calibrated function of N1 and density; speed changes follow `m dV/dt = T - D - W sin γ`. Flight detent spoilers add calibrated drag (FCTM 4.20 descent-rate difference), so the A/T must raise N1 and speed decays if the A/T reaches its limit. Flaps and gear similarly increase required N1. See [`docs/ENERGY_MODEL.md`](docs/ENERGY_MODEL.md) for equations, coefficients and sources.
- **ILS and autoland**: runway geometry and the true 3° path through 50 ft RDH are shared by the flight director, G/S capture, PFD/ND deviations, RA and the outside renderer. G/S capture requires approaching from below inside a normal beam window; localizer deviation uses angular full-scale outside 1 NM with a 700 ft course-width floor at the threshold, so it does not peg at close range. Dual CMD arms `FLARE` below 1500 ft RA and engages at about 50 ft; `RETARD` is commanded at about 27 ft. `FLARE` requires both CMD, captured LOC in `VOR/LOC` and landing flaps 30/40, and drops out on loss of dual CMD or approach guidance. After both beams capture, other roll and pitch selectors such as HDG SEL and V/S are inhibited. To exit captured guidance in this simulation, retune NAV or disengage the autopilot and switch off the linked flight director. On ILS, single CMD never arms or engages `FLARE` and is reported as a non-successful touchdown.
- **Touchdown and rollout**: a successful dual-channel landing reduces sink smoothly to touchdown with peak pitch near 4.6°, smoothly decrabs and lowers the nose, shows touchdown IAS/GS, sink rate, threshold distance and runway remaining, then rolls out and stops using rolling friction, automatic spoiler deployment when armed, the selected autobrake target total deceleration (1/2/3/MAX = 4/5/6/7.5 ft/s², not added to other forces) and reverse thrust. Reverse thrust deploys automatically at touchdown, spools N1 to the reverse target, adds speed-dependent deceleration and reverses its 737 roar; below 60 kt it retards and stows automatically. Press `R` during rollout (above 60 kt) to stow or redeploy reverse manually. A/T disconnects about 2 s after touchdown and engines spool to ground idle after the reverser stows. Landing before the displaced threshold is short; gear-up, off-runway, flap-not-set, missing ILS flare, hard, excursion and overrun cases are never reported as successful. Gear retraction and CMD/CWS engagement are inhibited on the ground. The landing status panel lives in the right sidebar on desktop and as a collapsible dock panel on small screens, with live RA/GS/remaining runway, touchdown stats, reverser state, status and **Restart final**.
- **Simplifications**: this familiarization aid uses a preloaded route and synthetic wind, including an optional gust profile. It omits full FMC/IRS logic, independent receivers and flight directors, manual flight controls and aircraft-specific TO/GA logic. The missed approach uses selected MCP modes and approximate turn and hold geometry. RNP 0.3 stays selected with GPS updating on. ANP is scripted. RAIM and RNP AR functions are outside the model. Weight/fuel burn, nosewheel steering, hydraulics, failures, LAM/MLA spoiler lift effects and fail-operational autoland rollout are not modelled; rollout straight-tracks the runway centerline after touchdown. Always use current official charts, FCOM/FCTM and operator procedures for real flight.

## Display fidelity

The PFD and ND were rebuilt against production MAX 8 photographs and the supplied MAX FCOM display/automatic-flight chapters: upper horizon + lower black compass region, three-column FMA with separate AFDS status field, centered pitch ladder, bank/roll pointer, independent FD bars, speed/altitude tapes with computed envelope bars and 20 kt/200 ft labels, conditional RA and approach reference, track-up MAP ND with real geographic positions, active waypoint block, and corner receiver data. See [`docs/DISPLAY_FIDELITY.md`](docs/DISPLAY_FIDELITY.md) for the reference matrix, 112-item checklist status, screenshot metadata and residual approximations.

## Layout and device targets

### Desktop (1080p browser)

At 1920×1080 (and typical 1080p browser viewports) the cockpit keeps its fixed 1320×928 coordinate layout and scales to fill the stage, with the 388 px checklist sidebar docked on the right. Below 1180 px the sidebar becomes an overlay drawer with a dimming scrim and the Checklist toggle. The top bar carries the compact title, scenario pill, live DME readout and Pause/Reset/sound controls.

### iPhone 15 Pro Max (430×932 portrait)

In portrait the phone cockpit fits one screen. From the top down it includes

- live centered perspective windshield strip (runway/approach lights, no outside HUD text)
- Forward Overhead (P5): landing lights + engine start side by side
- BARO + CRS and MINS + RANGE + MAP/APP rows above the MCP
- Main Instruments: PFD, ND and engine display (EIS) in one row
- Center Forward Panel (P2): landing gear, autobrake and flap gauge in one row
- Center Pedestal: speed brake + flaps on top, compact transponder + NAV/ILS below (no IDENT button)

The fixed dock keeps **LAND**, **TO/GA**, feedback and checklist access within reach. Tap a display to enlarge it. Wider portrait screens use spare height for the windshield. In phone landscape the instruments sit below the windshield on the left, with the MCP, gear and pedestal on the right.

### iPad mini

- **Portrait (744×1133)**: same single-screen board, scaled up (up to 1.25×, 520 px natural width) with larger top-bar targets and a centred checklist sheet capped at 620 px.
- **Landscape (1133×744)**: full-width cockpit with the checklist in a slide-in overlay drawer. Tap Checklist, close, or the scrim to toggle it.

## Sound

Click, tap or press a key to start sound. The trainer uses bundled 737 recordings,
including CFM56 engine audio as an approximation for the MAX. Engine pitch and
volume follow N1. Airflow changes with airspeed, gear, flaps and speed brakes.
Touchdown intensity follows sink rate. Wheel rumble and reverse thrust change
throughout rollout. Quieter switches, motors and checklist chimes leave room
for alerts and the spoken minimums callout. Mode 6 callouts cover the 2,500 ft
through 10 ft heights (hard-500 option), plus APPROACHING MINIMUMS and MINIMUMS
on descending gear-down crossings in both RADIO and BARO minimums modes; each
callout is latched once per approach and minimums calls have priority.

The hosted trainer mixes the recordings in Web Audio. Opening `index.html`
directly uses native HTML audio for offline playback. Mute, pause or hide
the tab to silence the trainer. See the
[recording credits and licences](assets/sounds/CREDITS.md).

## Files

- `index.html` — cockpit, side-panel, landing-status and modal markup
- `styles.css` — gray-blue cockpit paint, layout, responsive drawer and landing status
- `approaches.js`, `approaches.css` — EHEH catalog, route builder, weather, plates and dialog styling
- `missed.js` — shared MAP and LNAV geometry for the missed approach and hold
- `runway.js` — shared EHEH runway geometry and procedural canvas outside view
- `app.js` — state, energy model, AFDS/flare/rollout, display rendering, Web Audio sounds, checklist logic
- `tests/procedures.cjs` — decision timing, assisted landing, RNP failures, missed turns and hold tracking
- `tests/approaches.cjs` — approach selection, weather, guidance, practice decisions and chart controls
- `tests/random-approach.cjs` — seeded random approach selection, coherent starts, pause/reset, mobile layout and flight progression
- `tests/flaps-arc-preview.cjs` — flap maneuver-speed bugs, altitude range arc, inverted speed-brake geometry/drag and live chooser route chart/altitude restrictions
- `tests/quadrant.cjs` — speed-brake `DOWN / ARMED / FLIGHT DETENT / UP` ground logic and horizontal flap-gate stops/re-grip checks
- `tests/approach-replay.cjs` — deterministic weather and flight replays for every runway, guidance and transition combination
- `tests/ifr.cjs` — instrument controls, ILS guidance, mode sequencing, minimums and live zoom
- `tests/display-fidelity.cjs` — Playwright display/state regression checks
- `tests/energy-layout.cjs` — compact console, pause and energy regression checks
- `tests/short-final.cjs` — deterministic short-final, pause, stop, reset, single-channel and unsafe-touchdown checks
- `tests/audio.cjs` — audio unlock, mix, mute, pause, visibility and file/hosted playback checks
- `tests/callouts.cjs` — Mode 6 callout playback, triggers, priority, reset, pause/mute and file/hosted checks
- `tests/gestures.cjs` — minimums progressive drag/wheel precision, horizontal gestures across cockpit controls, touch safeguards and guided-mode checks
- `tests/weather-visibility.cjs` — visibility/cloud-base rendering progression and randomized weather bounds
- `docs/ENERGY_MODEL.md` — drag/thrust calibration equations, coefficients and FCOM/FCTM sources
- `docs/DISPLAY_FIDELITY.md`, `docs/shots/` — reference matrix, checklist status and validation screenshots
- `assets/fonts.css`, `assets/fonts/` — locally hosted B612, Barlow Condensed, Inter, JetBrains Mono
- `assets/sounds/` — 737 cockpit recordings and sound credits/licenses

Run the regressions with:

```sh
node tests/approaches.cjs
node tests/random-approach.cjs
node tests/flaps-arc-preview.cjs
node tests/approach-replay.cjs
node tests/ifr.cjs
node tests/display-fidelity.cjs
node tests/energy-layout.cjs
node tests/short-final.cjs
node tests/audio.cjs
node tests/weather-visibility.cjs
node tests/ground-chart.cjs
node tests/procedures.cjs
```

The deterministic approach replay runs locally and checks 6,000 weather samples and 84 flights across the 42 route and guidance combinations. The other tests default to the relative `index.html` file URL via `pathToFileURL`; set `URL=...` to override.
