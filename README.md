# 737 MAX 8 — Eindhoven Arrival Trainer

Fly a 737 MAX 8 from FL120 to the stand at Eindhoven. Practice ATC readbacks, CDU programming, IFR guidance, checklists, landing and missed approaches. The static trainer runs offline without a build step. Official approach chart PDFs are self-hosted locally under `assets/plates/`.

## Run

Live version: [https://ming-gpu.github.io/b737-approach-trainer/](https://ming-gpu.github.io/b737-approach-trainer/)

Open `index.html` directly, or serve the folder:

```sh
python3 -m http.server 4173
# then open http://127.0.0.1:4173/
```

## Arrival setup on every load

Opening the simulator starts paused behind **Prepare the arrival**. Nothing flies until **Start arrival**.

- **Random arrival** generates weather, a random STAR starting point 16–24 NM before DENUT or LNO, and a hidden approach selected from the weather: low IFR forces ILS X, marginal conditions choose ILS X or LOC X, and good weather can assign RNP LNAV/VNAV, RNP LNAV, LOC X or ILS X. Runway selection favours the headwind. The cockpit shows the direct entry fix; ATC issues the STAR clearance, runway and expected approach.
- **Choose arrival** lets you pick a STAR (DENUT 2E via IPTAS or LNO 4E via SOPVI), runway 21 or 03, and the compatible approach procedure. The entry fix is 18 NM ahead.
- **Weather** is either generated random EHEH conditions or a live EHEH METAR from the VATSIM textual feed. Live fetch failures keep Start disabled until you retry or switch back to random weather. Network is never needed for normal play. The classic `?legacy=1` chooser still uses Open-Meteo for its live option.
- **Reset** and **Restart flight** repeat the same assignment and weather, preserving pause. Click **Flight** or open **ATC / CDU → Flight options → New arrival…** for fresh weather and a new setup. Cancel to return to the same flight and any pending call.

## ATC from the arrival fix to the stand

ATC times calls by distance, acknowledged readbacks, COM tuning and aircraft state: Amsterdam Control 125.750 STAR clearance, Eindhoven Arrival 124.530 handoff and check-in, descent and expected approach, CDO approach clearance with QNH, Tower 131.005 handoff and landing clearance. After landing, Tower hands you to Ground 121.930; Ground issues taxi to a stand and welcomes you on stand. The trainer starts with COM active on Amsterdam Control 125.750 and standby on Arrival 124.530. After a handoff readback, the next controller waits until you tune COM active to the assigned frequency (default standby already holds Arrival 124.530, so press COM XFER, or use the keypad); the caption, ATC/CDU position and highlighted COM control show the required frequency. Each incoming call plays pre-rendered radio speech in the controller's voice, with phonetic stand and taxiway designators. Click the suggested reply in the notification or **ATC / CDU**; the pilot readback plays in the pilot voice. Flight continues while the panel is open. Pause freezes flight and disables replies until you resume.

Use **ATC / CDU** to open the radio log and the FMC. On **DEP ARR**, select **EHEH ARR** (`2R`). Load the assigned STAR, check **LEGS** and press **EXEC** before DENUT or LNO. Manage descent separately on the MCP. When Arrival tells you which approach to expect, preload it and its transition. Read back the CDO clearance and execute the modification while more than 1.5 NM from IPTAS or SOPVI. If you miss the turn onto the approach, continue on the STAR to EHOJI. See [Eindhoven arrival exercise](docs/EHEH_ARRIVAL.md) for the full walkthrough.

On final, read back Tower's landing clearance. The decision review flags an unacknowledged clearance even if touchdown goes well. After landing, read back Tower's handoff, then wait for Ground's taxi clearance at the exit. Taxi resumes after your readback. Answer the final call at the stand to complete the flight. **Restart arrival** repeats the assignment.

The published EHEH STAR 1 PDF is under `assets/plates/EHEH-STAR.pdf`. The controller schedule, callsign, traffic-free airspace and discrete altitude calls are scenario assumptions, not live ATC.

The classic approach chooser, random approach starts and Short final preset remain available under `?legacy=1` for regression practice. They are not the startup experience.

## Classic practice (`?legacy=1`)

The initial approach is **Eindhoven (EHEH), IPTAS 2F arrival, ILS X RWY 21**, in low grey overcast / fog. The trainer starts at the point where the approach checklist begins: the chart's QNH-switch fix **EH594**, on the 064° leg to BESTI.

- STAR IPTAS 2F: IAF `IPTAS` FL070 → `EH582` FL060 → `EH594` (switch to QNH) → `BESTI` MNM 4000 → `GILIV` 10.2 EHO, 2000 ft → `EH567` FAF 6.1 EHO, 2000 ft → `EH584` 4.0 EHO → `RWY 21`.
- Trainer start: **EH594**, 3.4 NM before `BESTI`, **5100 ft AMSL on QNH 1008**, **210 KIAS**, heading **064° MAG**. This is a CDO snapshot on an approximately 3° path to cross BESTI at 4000 ft; the chart does not publish a spot altitude at EH594.
- Initial flight state: GS ≈ 238 kt, VS -1200 fpm, MCP `210 / 064 / 4000 / -1200`, HDG SEL and V/S engaged. Both altimeters start at **STD** (about 5250 ft pressure altitude) because the first checklist action is the QNH switch; the single glareshield BARO knob drives both CAPT and F/O (F/O is linked). COM active 125.750 (Amsterdam Control) / standby 124.530 (Eindhoven Arrival), NAV1 113.60 / CRS 080, flaps 5, gear up, speed brake **OFF** (UP/top, retracted detent), autobrake OFF, start switches FLT, landing lights OFF, transponder **TA/RA**. FCOM NP.21.53 selects TA/RA before takeoff and leaves it selected for flight; it is not an approach-checklist change. Below 1,000 ft RA, TCAS automatically displays TA ONLY with TA/RA selected.
- Localizer `EHO` 109.750 MHz, final approach track / CRS 212° MAG, DME required (EHO CH34Y). FAF `EH567` at 6.1 DME EHO, 2000 ft AMSL.
- Runway/ILS geometry: RWY 21 threshold elevation **67 ft**, LDA **2757 m**, width **45 m**, displaced threshold **244 m**; ILS X is a true **3°** path with **50 ft** RDH, and EHO DME reads **0.2 NM** at the displaced threshold. The short-final preset starts 2.0 NM before the threshold (about 2.2 DME at this geometry), whereas the original EH594 snapshot now reads about **10 DME**.
- QNH 1008 hPa (training value), VREF 146 kt (Flaps 30) at the 80% MTOW trainer weight; VREF Flaps 40 is 141 kt. These come from FCOM PI.10.6 interpolated at 65,752 kg (80% of the 82,190 kg MTOW limit in FCOM L.10).
- Procedure references: EHEH AD 2 IAC 9 (ILS X or LOC X RWY 21) and EH ENR 1.7, AIRAC AMDT 13-2026. Boeing 737 FCOM NP.21 says the approach procedure normally starts at transition level and is completed before the IAF; operator SOPs differ, and this trainer uses the EHEH QNH-switch fix as the start of the checklist. This is an unofficial training aid — always use current official charts and your operator's procedures for real flight.

## Modes

- **Guided arrival**: the user is always PF and the simulator is PM. The sidebar follows radio clearances and route programming. With the cleared approach active, complete the practical flow actions (altimeters, navigation, autobrake, landing lights and transponder) while the cockpit state updates; flows and the FCOM verification checklist are tracked separately. The approach checklist verifies `ALTIMETERS SET and X-CKD`, `RWY / AUTOBRAKE` and the non-blocking `RUNWAY INHIBIT` note. The landing checklist opens automatically with five FCOM rows: `ENG START SWS CONT`, `ALTIMETERS SET AND X-CHECKED`, `SPEEDBRAKE ARMED`, `LANDING GEAR DOWN`, `FLAP GREEN LT`. Every verification reads actual cockpit state, and changing a verified setting invalidates it. State-driven PM callouts appear first as text in a dedicated live region (visible when muted) and play matching offline pre-rendered PM voice clips; no cloud TTS runs at runtime, and Mode 6 audio timing is unchanged.
- **Free play**: in an arrival, the aircraft, radio, CDU and clock continue across mode changes. Return to Guided to resume checklist verification.
- **Classic practice** retains the original nine approach items and four landing checks, plus snapshot restoration when leaving free play. **Short final** enters free play at 2.0 NM with the selected weather, QNH set, flaps 30, Vref+5 (151 kt), gear down, landing lights on, spoilers armed and autobrake 3. ILS starts with dual CMD and FLARE armed. **Restart final** repeats the preset.
- **Pause / Resume**: the top-bar button freezes the flight model, flight timer, flap/gear transit timers, touchdown/rollout state, outside view and scheduled completion. Resume continues from the same state.

In an arrival, use the checklist to confirm an indication. Cockpit controls always operate the aircraft. Only the classic lesson lets you verify a landing item by clicking an already-correct control. Changing a verified setting resets verification.

## Cockpit controls

The trainer groups the captain’s controls into a compact, single-screen layout.

- **Forward overhead (P5)**: left and right landing light switches; engine 1 and 2 start selectors with four positions `GRD / OFF / CONT / FLT` (`GRD` is spring-loaded back to `OFF`). On desktop, tablet and phone the two pods are narrowed at the windshield corners so the central outside view stays open.
- **Glareshield**: linked BARO and CRS on the left, MINS and navigation display selectors on the right, and the MCP in the middle (F/D, A/T ARM, N1, SPEED, VNAV, LVL CHG, LNAV, HDG SEL, VOR LOC, APP, ALT HLD, V/S, CMD A/B, CWS A/B, and the speed / heading / altitude / vertical-speed selectors).
- **Center forward panel (P2)**: landing gear lever and three green lights, autobrake selector in the real clockwise order `OFF / 1 / 2 / 3 / MAX / RTO` (RTO is rejected-takeoff only and will not arm in flight; MAX is the pulled-out setting), analog flap position gauge with all nine detents.
- **Center pedestal**: speed brake lever marked `DOWN / ARMED / FLIGHT DETENT` with a ground-only `UP` deployment position (`DOWN` is internal `OFF`), flap lever with nine detents `UP / 1 / 2 / 5 / 10 / 15 / 25 / 30 / 40`, transponder mode selector, COM1 radio with ACT/STBY displays, XFER and TUNE, and two independent NAV receivers, NAV1 and NAV2, each with ACT/STBY displays and XFER. The COM radio has no tuning knob: click TUNE or either frequency to open the keypad dialog, enter five digits (for example `12603` displays `126.030`) or six digits for thousandths, and set the standby or active frequency within 118.000–136.975 MHz; XFER swaps active and standby. It starts active on Amsterdam Control 125.750 with 124.530 in standby. NAV1 is the only AFDS, APP, LOC/GS, PFD and ND guidance source; NAV2 is a monitor receiver and swapping it never changes capture, CMD B or RNP/GNSS logic. On RNP, the panel subtitle shows `GNSS` with a compact `RNP 0.3` / `GPS UPDATE ON` status block, and NAV transfers remain monitor-only. There is no NAV IDENT pushbutton: the transponder IDENT switch is for ATC identification, while the ILS station Morse ident is monitored through receiver audio.

Interaction:

Across knobs, switches, dials and levers, horizontal drag/swipe or wheel right increases and left decreases. Vertical drag/wheel keeps each control's native direction. Gestures lock to one axis and do not double-step.

- **Knobs** (BARO, CRS, MINS, RANGE, MCP SPD/HDG/ALT/VS, autobrake, transponder): drag/swipe horizontally or vertically, scroll horizontally or vertically, or focus and use arrow keys / PageUp / PageDown. Autobrake and transponder knobs also cycle on click. While STD is selected, rotating the EFIS BARO knob preselects QNH in the white window below STD on the PFD; pushing (clicking) the knob switches between STD and the selected/preselected QNH and updates both linked altimeters. The pressure range supports the full 850–1085 hPa accepted by the weather parser.
- **Landing gear**: click the lever or drag/swipe it up/down or horizontally (right/down lowers). Transit takes about 2 seconds; the three green lights follow.
- **Flaps**: drag/swipe the lever along the horizontal nine-detent gate, scroll it horizontally, click a detent label, or focus the lever and use arrow keys. All nine detents remain clickable. Retraction drag stops at 15 and 1; release and re-grip to cross either stop. The lever selects the detent immediately, while the surfaces, analog gauge and EIS flap pointer travel with realistic hydraulic delay. Normal system B timing is modelled at 25 s full travel (`UP`↔`40`) and 11 s `UP`↔`1`, consistent with the 737 maintenance-manual 11–14 s check; detent changes in between are proportioned to that travel. Confirm landing flaps once they settle at the planned position (30 or 40).
- **Speed brake**: drag down or right from `DOWN` (stowed) through `ARMED` to `FLIGHT DETENT`. Drag up or left to retract. You can also use the wheel, arrow keys or detent labels. In flight, clicking the grip toggles `DOWN` and `ARMED`. Arming leaves the spoilers stowed; `FLIGHT DETENT` adds drag and raises the N1 needed to hold speed. With A/T in `MCP SPD` or `FMC SPD`, the A/T increases thrust to maintain the selected speed, so the airspeed stays near target; select a lower MCP speed or disarm A/T to decelerate with the speedbrake.
  - On touchdown, the armed lever moves to `UP` for full spoiler deployment. You can also select `UP` manually on the ground. If the lever is `DOWN`, selecting reverse above 60 kt deploys the spoilers. The trainer selects reverse automatically on touchdown.
  - Moving the lever to `DOWN` during autobrake rollout disarms automatic braking and lights AUTO BRAKE DISARM. Selecting autobrake OFF clears the lamp.
- **Engine start switches**: click to toggle CONT/FLT, drag/swipe or scroll through all four positions, or use arrow keys. Selecting GRD runs the starter sound and springs back to OFF.
- **MCP**: click mode switches to engage, arm, or deselect per FCOM logic (see below); drag/swipe or scroll the four selectors to set speed, heading, altitude and V/S. The V/S thumbwheel steps by 50 fpm below 1,000 fpm magnitude and by 100 fpm beyond that boundary. A/T ARM is a separate switch.
- **Switches and buttons**: click landing lights, A/T ARM, COM XFER/TUNE, NAV1/NAV2 XFER, and transponder modes; landing lights and A/T ARM also respond to drag/swipe/scroll (right/up turns on, left/down turns off). In the COM keypad, click the on-screen keys or type digits, Backspace to delete, Delete/CLR to clear, and Enter to store.

## Instrument displays

The captain’s PFD sits beside a shared inboard display with navigation and engine indications. Tap any of the three panes or focus it and press Enter to enlarge it live. Tap again or press Escape to return. Zoom leaves the simulation running.

- **PFD** shows active and armed modes, flight director bars, attitude, airspeed and altitude tapes, speed limits, VREF, green current/next flap maneuver-speed ticks right of the IAS tape (fixed-weight FCOM approximation), vertical speed, radio altitude, ILS or VNAV deviations and selected heading. The F/D switch hides the command bars independently of CMD.
- **MINS** starts blank. Select RADIO for height above the simulated terrain or BARO for indicated altitude with the current altimeter setting. Turn or drag the knob to adjust in 10 ft steps: initial drag motion is fine (1 ft/px for 30 px, quantized to 10 ft), then accelerates for long motion (~150 px moves ~750 ft); normal wheel is coarse, Alt+wheel moves 10 ft, and arrow keys move 10 ft. The green reference turns amber below the setting. Push to acknowledge an alert or restore the illustrative default (200 ft RADIO or 1,000 ft BARO). These values are examples, not published approach minima.
- **MAP** is track-up with a projected route, active waypoint, wind, heading bug and range rings. Turn RANGE to select 5–640 NM. The bright green smooth range arc predicts where the aircraft will reach the selected MCP altitude from the captain indicated altitude and actual V/S, in any closing flight mode while the target is ahead and within range. A compact vertical situation display (VSD) overlay shows the active-leg path, aircraft, dashed selected MCP altitude and next waypoint/runway distance while in MAP; it is hidden in APP, on the ground, during missed approach and when no valid active path exists. On RNP MAP the lower-right corner shows `RNP 0.3`.
- **EFIS APP** displays a heading-up ILS course, raw deviations, station and distance. It changes only the display. **MCP APP** arms capture. Transferring 109.75 to the active receiver makes the raw signal visible. The trainer checks the selected runway course before allowing ILS capture. LOC suppresses G/S. RNP uses GNSS distance to threshold and does not use APP/localizer capture.
- **Engine indications** include N1, EGT, N2, fuel flow, oil data, vibration, flap position and fuel quantity. The green N1 limit and white actual N1 have different functions. The limit uses an approximate schedule, including a 95% G/A reference after G/S capture. The actual N1 follows the energy model.

For a quick instrument check in classic practice (`?legacy=1`), select **Short final**, then **RA** and **EFIS APP**. Watch the PFD minimums change at 200 ft RA and the FMA progress from armed FLARE to active FLARE and RETARD. Use **Reset** for the full approach.

## PFD, MCP and energy model

The model approximates selected 737-8 AFDS, instrument and performance behavior for this scenario.

- **Basics**: the aircraft has real position, altitude, IAS/TAS/GS, heading, bank, pitch, vertical speed, the selected wind (initially 250°/12 kt), thrust, drag and configuration effects. MCP selected values move the PFD bugs and command the aircraft. The Captain's BARO setting is the selected-altitude reference for the A/P and F/D, as on the 737; changing QNH therefore changes the indicated altitude and capture target.
- **Autothrottle**: `MCP SPD` / `FMC SPD` solve the energy balance for the thrust needed to hold the current speed and path, then add a speed-error correction; `N1` holds FCOM max-climb N1; `LVL CHG` uses climb N1 or idle and pitch to hold MCP speed; `RETARD`/`ARM` go to the idle schedule. Pushing an illuminated SPEED or N1 switch deselects the mode to `ARM`; pushing SPEED/N1 when armed or in another compatible mode re-engages it. Incompatible selections are inhibited and reported.
- **Roll modes**: `HDG SEL` turns to and tracks the MCP heading bug (25° bank limit). `LNAV` tracks the active FMC route with lookahead path following and turn anticipation, and disconnects at route end/LOC capture. `VOR LOC` or `APP` arms `VOR/LOC`; localizer capture happens near the beam and `APP` also arms `G/S`. `APP` allows dual-channel CMD; add the second CMD before descending below 800 ft RA. The FMA shows SINGLE CH after localizer capture until FLARE arms. `CWS A/B` engages control wheel steering and displays `CWS R/CWS P`.
- **Pitch modes**: `V/S` holds the selected vertical speed (or engages at present V/S when pushed). `ALT HLD` holds the selected altitude or the altitude where pressed; pushing ALT HLD at a non-selected altitude lights the switch, and at the selected altitude the light extinguishes. `LVL CHG` commands pitch to hold MCP speed. `VNAV` follows the geometric FMC vertical path with `VNAV PTH` (vertical deviation diamond centered on the path), levels as `VNAV ALT` at the MCP-constrained altitude and resumes when a lower MCP altitude is selected. `G/S` follows the simulated 3° ILS glideslope after localizer capture, with the deviation diamond centering when on glidepath.
- **VNAV speed**: with VNAV engaged and A/T armed, `FMC SPD` controls thrust to the FMC target speed while `VNAV PTH` controls the vertical path. The managed target follows the phase and flap schedule and any waypoint speed restriction entered on CDU **LEGS**. Use the `SPD/ALT` field on the right of a LEGS row: type a speed such as `220`, `200B/` (at or below) or `250A/` (at or above), then press that row's right line-select key. Enter `-` and press the right line-select key to clear a speed restriction. Speed restrictions are per-waypoint constraints, not linearly interpolated across intermediate blank waypoints; the FMC managed speed decelerates or accelerates to meet each entered constraint, and the intermediate LEGS rows stay blank unless you enter a speed there too. The PFD selected-speed bug and target speed follow the FMC target; published altitude remains read-only in this trainer. On LOC and RNP LNAV approaches, `VNAV PTH` follows the final path including step-down restrictions; select the MDA on the MCP to level there, or use `V/S` for a selected descent.
- **VNAV descent forecast**: on CDU **VNAV** press **NEXT** to the **ACT ECON DES** page, then **5R** (`ISA FCST`) to open **DES FORECAST**. Enter `ISA-10` or `ISA+5` (also bare signed values such as `-10` or `+5`; range clamps to −30…+30 °C) and press **1L** to commit without EXEC. Clear with `-`, blank **1L**, or **4L**. The forecast applies the ISA-derived ratio `(288.15 + ISA)/288.15` only to pre-final VNAV route legs, changing path altitude/slope and target V/S; the published final RNP Baro-VNAV geometric path, final ILS path and actual-altimetry aircraft altitude are unchanged. Reset/short final/random start clear the per-flight forecast; an EXEC route replacement preserves it.
- **Altitude capture**: V/S, LVL CHG and VNAV decelerate onto the MCP altitude through `ALT ACQ` then `ALT HOLD` (or `VNAV ALT`). Selecting a new MCP altitude while holding the selected altitude arms `V/S`; moving the V/S wheel or pushing V/S engages it. Selecting a new altitude during `ALT ACQ` engages `V/S` at the existing vertical speed. Altitude alert boxes follow the 900 ft acquisition and 300 ft deviation bands and are inhibited with flaps 25+ or after G/S capture.
- **Autopilot disconnect**: pushing an illuminated CMD/CWS switch disengages the A/P while FD guidance and modes remain; `FD` is annunciated. F/D command bars follow the computed pitch and roll commands. Mode changes carry the FCOM 10-second highlight box.
- **Energy management**: weight defaults to **65,752 kg** (80% of the 82,190 kg MTOW). In an arrival, use the CDU **APPROACH REF** page to change it. A drag polar fitted to FCOM PI.10.59/64 terminal-area level-flight N1 tables and PI.10.74 final-approach tables models flap, gear and speedbrake drag; bank angle increases wing loading and induced drag (`n = 1/cos φ`, capped at 45°); engine thrust is a calibrated function of N1 and density; speed changes follow `m dV/dt = T - D - W sin γ`. Flight detent spoilers add calibrated drag (FCTM 4.20 descent-rate difference), so the A/T must raise N1 and speed decays if the A/T reaches its limit. Flaps and gear similarly increase required N1. See [`docs/ENERGY_MODEL.md`](docs/ENERGY_MODEL.md) for equations, coefficients and sources.
- **ILS and CAT I manual landing**: runway geometry and the true 3° path through 50 ft RDH are shared by the flight director, G/S capture, PFD/ND deviations, RA and the outside renderer. G/S capture requires approaching from below inside a normal beam window; localizer deviation uses angular full-scale outside 1 NM with a 700 ft course-width floor at the threshold, so it does not peg at close range. Explicit dual CMD arms `FLARE` below 1500 ft RA and engages at about 50 ft; `RETARD` is commanded at about 27 ft. `FLARE` requires both CMD, captured LOC in `VOR/LOC` and landing flaps 30/40, and drops out on loss of dual CMD or approach guidance. On a valid configured ILS (LOC/G/S captured, landing flaps, gear down), disconnecting the A/P or flying single-channel/manual engages the CAT I manual landing assist: it takes over tracking LOC/G/S, flares below 50 ft, commands `RETARD` near 27 ft and assists rollout centerline/deceleration without synthesizing CMD, LAND 3/2, FLARE or ROLLOUT annunciations. Disconnecting on a tuned ILS final with landing configuration set also engages the takeover if G/S was not yet captured. For any runway approach — ILS, LOC, RNP LNAV/VNAV or RNP LNAV — disconnecting both the A/P and A/T (in either order) on final with landing flaps and gear down engages a generic manual takeover: it flies the approach course and a stabilized runway path, manages thrust to hold approach speed with A/T off, flares below 50 ft, commands retard near 27 ft and assists rollout. The manual control pad stays hidden while the assist is flying, the landing panel shows `MANUAL · TAKEOVER · <approach>`, and the PM callout announces takeover. The FMA and landing panel show `CAT I ASSIST` honestly for ILS; missed approach, visual approach or incomplete configuration do not arm takeover, and generic takeover requires both A/P and A/T off. Genuine failures (gear up, off-runway, short, hard, no flare when no assist applies) remain unsuccessful. After both beams capture, other roll and pitch selectors such as HDG SEL and V/S are inhibited. To exit captured guidance in this simulation, retune NAV or disengage the autopilot and switch off the linked flight director.
- **Touchdown and rollout**: a successful landing reduces sink smoothly to touchdown with peak pitch near 4.6°, smoothly decrabs and lowers the nose, shows touchdown IAS/GS, sink rate, threshold distance and runway remaining, then rolls out and stops using rolling friction, automatic spoiler deployment when armed, the selected autobrake target total deceleration (1/2/3/MAX = 4/5/6/7.5 ft/s², not added to other forces) and reverse thrust. Reverse thrust deploys automatically at touchdown, spools N1 to the reverse target, adds speed-dependent deceleration and reverses its 737 roar; below 60 kt it retards and stows automatically. Press `R` during rollout (above 60 kt) to stow or redeploy reverse manually. A/T disconnects about 2 s after touchdown and engines spool to ground idle after the reverser stows. Landing before the displaced threshold is short; gear-up, off-runway, flap-not-set, missing ILS flare, hard, excursion and overrun cases are never reported as successful. After a completed landing, the sidebar keeps a ground/after-landing flow and checklist (autobrake OFF, speedbrake DOWN, flaps UP, landing lights OFF) available during rollout, taxi and parking while ATC radio steps and taxi hold gating remain independent. Gear retraction and CMD/CWS engagement are inhibited on the ground. The landing status panel lives in the right sidebar on desktop and as a collapsible dock panel on small screens, with live RA/GS/remaining runway, touchdown stats, reverser state, status and **Restart final**.
- **Simplifications**: this familiarization aid models a limited set of routes and a simplified wind profile. It omits full FMC/IRS logic, full dual-receiver bearing/ident monitoring and independent flight directors, and aircraft-specific TO/GA logic. Manual pitch input controls vertical speed directly. The missed approach uses selected MCP modes and approximate turn and hold geometry. RNP 0.3 stays selected with GPS updating on. ANP is scripted. RAIM and RNP AR functions are outside the model. Fuel burn, nosewheel steering, hydraulics, failures, LAM/MLA spoiler lift effects and fail-operational autoland rollout are not modelled. The trainer handles taxi steering and waits for your Ground readback before continuing to the stand. Always use current official charts, FCOM/FCTM and operator procedures for real flight.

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
the tab to silence the trainer. ATC controller and pilot calls are pre-rendered
offline radio assets under `assets/atc/`, played through the same audio mixer.
See the [recording credits and licences](assets/sounds/CREDITS.md).

## License

The trainer's original source code and documentation are licensed under the [MIT Non-Commercial License (MIT-NC)](LICENSE). Commercial use requires prior written permission from the copyright holder. Bundled third-party assets remain under their own licenses; see [recording credits and licences](assets/sounds/CREDITS.md).

## Files

- `index.html` — cockpit, side-panel, landing-status and modal markup
- `styles.css` — gray-blue cockpit paint, layout, responsive drawer and landing status
- `approaches.js`, `approaches.css` — EHEH catalog, route builder, weather, plates and dialog styling
- `missed.js` — shared MAP and LNAV geometry for the missed approach and hold
- `runway.js` — shared EHEH runway geometry and procedural canvas outside view
- `app.js` — state, energy model, AFDS/flare/rollout, display rendering, Web Audio sounds, checklist logic
- `atc-voice.js`, `assets/atc/` — pre-rendered ATC and pilot radio phraseology and path selection
- `tests/procedures.cjs` — decision timing, assisted landing, RNP failures, missed turns and hold tracking
- `tests/approaches.cjs` — approach selection, weather, guidance, practice decisions and chart controls
- `tests/random-approach.cjs` — seeded random approach selection, coherent starts, pause/reset, mobile layout and flight progression
- `tests/flaps-arc-preview.cjs` — flap maneuver-speed bugs, altitude range arc, inverted speed-brake geometry/drag and live chooser route chart/altitude restrictions
- `tests/quadrant.cjs` — speed-brake `DOWN / ARMED / FLIGHT DETENT / UP` ground logic and horizontal flap-gate stops/re-grip checks
- `tests/approach-replay.cjs` — deterministic weather and flight replays for every runway, guidance and transition combination
- `tests/ifr.cjs` — instrument controls, ILS guidance, mode sequencing, minimums and live zoom
- `tests/display-fidelity.cjs` — Playwright display/state regression checks
- `tests/fmc-forecast.cjs` — CDU descent forecast pre-final path vs final RNP/ILS invariance
- `tests/cdu-legs.cjs` — CDU LEGS restrictions and descent forecast page
- `tests/energy-layout.cjs` — compact console, pause and energy regression checks
- `tests/cockpit-polish.cjs` — MCP column/button geometry, narrowed overhead pods and COM keypad tuning
- `tests/cockpit-fixes.cjs` — speedbrake drag/A-T behavior, COM frequency handoff gating, all-approach manual takeover and per-leg speed constraints
- `tests/short-final.cjs` — deterministic short-final, pause, stop, reset, single-channel CAT I assist and unsafe-touchdown checks
- `tests/checklist-flow.cjs` — procedural flow vs FCOM 3+5 checklist state verification, invalidation, classic 9+4 preservation
- `tests/cati-landing.cjs` — CAT I A/P-disconnect manual assist vs dual autoland vs invalid config/capture/missed/non-ILS cases
- `tests/pm-callouts.cjs` — PM callout priority queue, latches, pause/mute, reset/short-final/missed epochs and Mode 6 mirror
- `tests/pm-voice.cjs` — offline PM voice bank decode/playback, pre-emption/queue resume, Mode 6 separation, file:// fallback and no runtime TTS requests
- `tests/after-landing.cjs` — shared flight phase, after-landing real-state flow/checklist, rollout/taxi/parked and unsafe blocks
- `tests/audio.cjs` — audio unlock, mix, mute, pause, visibility and file/hosted playback checks
- `tests/atc-voice.cjs` — ATC phrase bank completeness and controller/pilot radio playback checks
- `tests/callouts.cjs` — Mode 6 callout playback, triggers, priority, reset, pause/mute and file/hosted checks
- `tests/gestures.cjs` — minimums progressive drag/wheel precision, horizontal gestures across cockpit controls, touch safeguards and guided-mode checks
- `tests/weather-visibility.cjs` — visibility/cloud-base rendering progression and randomized weather bounds
- `docs/ENERGY_MODEL.md` — drag/thrust calibration equations, coefficients and FCOM/FCTM sources
- `docs/DISPLAY_FIDELITY.md`, `docs/shots/` — reference matrix, checklist status and validation screenshots
- `assets/fonts.css`, `assets/fonts/` — locally hosted B612, Barlow Condensed, Inter, JetBrains Mono
- `assets/sounds/` — 737 cockpit recordings and sound credits/licenses
- `assets/atc/` — pre-rendered radio speech for the four controllers and pilot

Run the regressions with:

```sh
node tests/approaches.cjs
node tests/random-approach.cjs
node tests/flaps-arc-preview.cjs
node tests/approach-replay.cjs
node tests/ifr.cjs
node tests/display-fidelity.cjs
node tests/energy-layout.cjs
node tests/cockpit-polish.cjs
node tests/cockpit-fixes.cjs
node tests/short-final.cjs
node tests/checklist-flow.cjs
node tests/cati-landing.cjs
node tests/pm-callouts.cjs
node tests/pm-voice.cjs
node tests/after-landing.cjs
node tests/audio.cjs
node tests/weather-visibility.cjs
node tests/ground-chart.cjs
node tests/procedures.cjs
```

The deterministic approach replay runs locally and checks 6,000 weather samples and 76 flights across the 38 route and guidance combinations. The other tests default to the relative `index.html` file URL via `pathToFileURL`; set `URL=...` to override.
