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

Example approach: **Eindhoven (EHEH), ILS X RWY 21**, dusk, final approach.

- Localizer `EHO` 109.750 MHz, final approach track / CRS 212° MAG, DME required (EHO CH34Y).
- FAF `EH567` at 6.1 DME EHO, 2000 ft AMSL. The trainer starts at 8.4 DME EHO, 2640 ft, 176 KIAS.
- QNH 1008 hPa (training value), VREF 148 kt (Flaps 30), MCP 153 kt / heading 212 / 2400 ft / VS -700.
- Procedure reference: EHEH AD 2 IAC 9 (ILS X or LOC X RWY 21), AIRAC AMDT 11-2026. This is an unofficial training aid — always use current official charts for real flight.

## Modes

- **Guided**: nine-item approach checklist, then four-item landing verification. The sidebar shows the current item and hints. Completion shows time, items, hints used, and landing config.
- **Free play**: every control stays live, the timer pauses, and the guided configuration is snapshotted and restored when you return.

Approach items auto-complete from aircraft state and can be reverted. In the landing phase, clicking an already-correct control (or its checklist row) verifies it without changing it. Changing a verified control resets that verification.

## Cockpit controls

Controls sit on the panel where they belong in the 737:

- **Forward overhead (P5)**: left and right landing light switches; engine 1 and 2 start selectors with four positions `GRD / OFF / CONT / FLT` (`GRD` is spring-loaded back to `OFF`).
- **Glareshield**: captain and first officer EFIS BARO knobs, flanking the MCP (speed, heading, altitude, vertical speed, mode buttons).
- **Center forward panel (P2)**: landing gear lever and three green lights, autobrake selector in the real clockwise order `OFF / 1 / 2 / 3 / MAX / RTO` (RTO is rejected-takeoff only and will not arm in flight; MAX is the pulled-out setting), analog flap position gauge with all nine detents.
- **Center pedestal**: speed brake lever with `DOWN / ARMED / FLIGHT DETENT`, flap lever with nine detents `UP / 1 / 2 / 5 / 10 / 15 / 25 / 30 / 40`, transponder mode selector, NAV/ILS receiver with CRS knob.

Interaction:

- **Knobs** (BARO CAPT/F/O, CRS, MCP SPD/HDG/ALT/VS, autobrake, transponder): drag vertically, scroll, or focus and use arrow keys / PageUp / PageDown. Autobrake and transponder knobs also cycle on click. Clicking either EFIS BARO knob pushes STD (1013 hPa); rotating it returns to QNH.
- **Landing gear**: click the lever or drag it up/down. Transit takes about 2 seconds; the three green lights follow.
- **Flaps**: drag the lever along the nine-detent gate, click a detent label, or focus the lever and use arrow keys.
- **Speed brake**: click to toggle ARMED/DOWN, drag through ARMED to FLIGHT DETENT, click a detent label, or use arrow keys.
- **Engine start switches**: click to toggle CONT/FLT, drag through all four positions, or use arrow keys/wheel. Selecting GRD runs the starter sound and springs back to OFF.
- **Switches and buttons**: click landing lights, MCP mode buttons, NAV XFER/IDENT, and transponder modes.

## Layout and device targets

### Desktop (1080p browser)

At 1920×1080 (and typical 1080p browser viewports) the cockpit keeps its fixed 1320×840 coordinate layout and scales to fill the stage, with the 388 px checklist sidebar docked on the right. Below 1180 px the sidebar becomes an overlay drawer with a dimming scrim and the Checklist toggle.

### iPhone 15 Pro Max (430×932 portrait)

Below 820 px the fixed 1320×840 cockpit becomes a compact single-screen portrait board — no tabs and no scrolling. The whole panel set stays visible in one viewport:

- slim runway scene strip
- Forward Overhead (P5): landing lights + engine start side by side
- EFIS CAPT and F/O BARO panels, with the six-column MCP underneath
- Main Instruments: PFD, ND, standby and lower DU in one row
- Center Forward Panel (P2): landing gear, autobrake and flap gauge in one row
- Center Pedestal: speed brake + flaps on top, transponder + NAV/ILS below

The board keeps its natural proportions and is scaled/centred by `resizeCockpit()` to fit the space above the bottom dock. On phones the top bar and fixed caption/Checklist dock are 46 px tall; the checklist opens as a bottom sheet only when requested. Drag controls use live element positions (nearest detent label), so levers and knobs work under touch and at any scale.

### iPad mini

- **Portrait (744×1133)**: same single-screen board, scaled up (up to 1.25×, 520 px natural width) with a 54 px top bar, 52 px dock, larger top-bar targets, and a centred checklist sheet capped at 620 px.
- **Landscape (1133×744)**: full-width cockpit with the checklist in a slide-in overlay drawer. Tap Checklist, close, or the scrim to toggle it.

## Files

- `index.html` — cockpit, sidebar, and modal markup
- `styles.css` — layout, cockpit styling, responsive drawer
- `app.js` — state, display rendering, Web Audio sounds, checklist logic
- `assets/fonts.css`, `assets/fonts/` — locally hosted B612, Barlow Condensed, Inter, JetBrains Mono
