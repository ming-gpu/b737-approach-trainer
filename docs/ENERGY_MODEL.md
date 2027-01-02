# Energy, drag and thrust model

This note documents the flight-model calibration used by `app.js`. It is a simplified point-mass model for familiarization, not a performance-engineering or dispatch tool. All published values below come from the local 737-8/LEAP-1B27 FCOM and 737 FCTM reference corpus:

- **FCOM L.10** — limitations: MTOW 82,190 kg, MLW 69,308 kg, MZFW 64,818 kg.
- **FCOM PI.10.6** — VREF table (Flaps 40/30/15 at 40–90 t).
- **FCOM PI.10.53** — Max Climb %N1 (TAT and pressure altitude).
- **FCOM PI.10.59 / PI.10.64** — Terminal area (5,000 ft), set thrust for level flight, airport altitude sea level and 5,000 ft, flaps UP/1/5/10/15/25 and flaps 15 gear down.
- **FCOM PI.10.74** — Final approach (1,500 ft), gear down, thrust for a 3° glideslope, flaps 15/30/40.
- **FCOM 7.20.5** — idle schedules (flight minimum idle versus approach idle with flaps 15 or greater).
- **FCOM 9.20.18** — in-flight speedbrake operation (flight spoilers deploy symmetrically; FLIGHT DETENT is maximum in-flight extension).
- **FCTM 4.20 (rev. 21)** — typical idle-thrust descent rates clean and with speedbrakes: 2,200/3,100 fpm at 0.78 M/280 kt, 1,700/2,300 fpm at 250 kt, and 1,100/1,400 fpm at VREF40+70.

## Aircraft weight and reference speeds

The trainer assumes **80% of maximum takeoff weight**:

```text
W = 0.80 × 82,190 kg = 65,752 kg
```

This is the only weight used by the energy model; fuel burn is not modelled. Interpolating FCOM PI.10.6 at 65.75 t gives:

| Flaps | VREF (KIAS) |
|---|---|
| 30 | 145.6 → **146** |
| 40 | 140.6 → **141** |

The scenario VREF, PFD REF bug, brief chips and EIS gross weight (65.8 t) use this 80% weight.

## Atmosphere

ISA troposphere density:

```text
T(h)   = 288.15 − 0.0019812 h        (h in feet)
ρ(h)   = 1.225 (T / 288.15)^4.2559   (kg/m³)
σ(h)   = ρ / 1.225
```

The model uses the equivalent/indicated speed (`KIAS × 0.514444 m/s`) in the calibrated drag polar so it reproduces the FCOM tables directly in KIAS.

The actual atmosphere ratio used for aircraft altitude and altimetry is `(273.15 + surface OAT)/288.15`. The CDU **DES FORECAST** ISA deviation stores a per-flight forecast and applies `(288.15 + ISA deviation)/288.15` only to pre-final VNAV route path altitude and slope, which changes the target vertical speed and PFD VDEV. Final RNP Baro-VNAV and ILS geometric paths remain independent of the forecast, and aircraft altitude/altimetry continue to use actual weather. With no forecast entry, path behavior is identical to the baseline. Independent NAV2 receiver tuning has no flight-model or guidance effect.

## Drag polar

```text
q   = 0.5 ρ V²
C_L = n W / (q S)               S = 130 m² reference wing area
n   = 1 / max(0.707, cos φ)     bank load factor, capped at 45° bank
C_D = C_D0 + k C_L² + ΔC_D,gear + ΔC_D,spoiler
D   = q S C_D
```

The bank load term increases induced drag in turns, so the A/T raises N1 or speed decays under fixed thrust. The trainer also limits commanded V/S response to 240 fpm/s through a 1.65/s first-order path lag rather than snapping to a new vertical speed instantly.

A single zero-lift and induced-drag pair was fitted to all sea-level and 5,000 ft level-flight points in FCOM PI.10.59/PI.10.64 plus the sea-level 3°-glideslope final-approach points in FCOM PI.10.74 (where net thrust = `D − W sin 3°`). The fit residuals are ≤ 0.41 %N1 over the full 40–90 t tables; for example, the clean polar gives a low-speed L/D of about 15–17, in the expected range for a 737.

| Flap detent | C_D0 (gear up) | k (gear up) |
|---|---|---|
| UP (0) | 0.0306 | 0.0348 |
| 1 | 0.0419 | 0.0312 |
| 2 | 0.0458 | 0.0295 |
| 5 | 0.0497 | 0.0277 |
| 10 | 0.0530 | 0.0288 |
| 15 | 0.0614 | 0.0261 |
| 25 | 0.0736 | 0.0235 |
| 30 | 0.0893 | 0.0236 |
| 40 | 0.1076 | 0.0284 |

- **Landing gear down:** `ΔC_D0 = +0.0126`, `Δk = +0.0047`. This is the difference between the FCOM PI.10.59 flaps 15 gear-up and flaps 15 gear-down rows and also matches the flaps 30/40 gear-down final-approach fits. Drag uses `state.gear.position === 'down'` (after the 2.2 s transit), not the lever position.
- **Flap transit:** the polar is interpolated continuously between detents using the actual surface travel `state.flapPos`, so drag and required N1 change during the 25 s flap transit.
- **Speedbrake FLIGHT DETENT:** `ΔC_D0 = +0.0115` (115 drag counts). This was derived from the FCTM 4.20 descent-rate deltas at the trainer weight, `ΔD = W ΔV/S / V`, converted through `ΔC_D = ΔD / (qS)` at the three tabulated speeds: 0.0103 (VREF40+70), 0.0115 (250 kt), and 0.0123 (280 kt); the mean 0.0115 is used. OFF and ARMED add no in-flight drag.

## Thrust and N1 calibration

The two-engine equivalent thrust is modelled as:

```text
T = K (N1/100)^p σ^b
K = 171,205 N,  p = 2.1510,  b = 1.1452
```

`K`, `p` and `b` were fitted jointly with the drag polar to the same FCOM tables. Inverting gives the N1 needed for a required thrust at the current altitude. FCOM altitude/temperature effects are represented through `σ^b`; the trainer has no separate Mach/bleed model.

## Equations of motion

Using flight-path angle `γ` from vertical speed and ground speed:

```text
sin γ = VS_fpm / (GS_kt × 101.27)
m dV/dt = T − D − W sin γ          V and IAS in m/s equivalent
```

The result is converted back to KIAS for `sim.ias` and the PFD speed-trend vector. With the autothrottle engaged, `MCP SPD` and `FMC SPD` compute the N1 that balances drag and flight path at the current speed, then add `2.0 × (target − current)` %N1 of speed-error correction, clamped between the idle schedule and 95 %N1. The A/T rate limit is 8 %N1/s. `N1` mode commands FCOM PI.10.53 max-climb N1 (interpolated at TAT ≈ 0 °C: 80.1% sea level, 82.8% at 5,000 ft, 85.5% at 10,000 ft). `LVL CHG` uses the same energy balance to choose pitch for MCP speed while the A/T uses climb N1 or idle.

Idle:

- Flight minimum idle: **30 %N1** below flaps 15 (calibrated to the FCTM 4.20 clean idle descent rates: 2,200 fpm at 280 kt, 1,700 fpm at 250 kt, 1,100 fpm at VREF40+70).
- Approach idle: **45 %N1** with flaps 15 or greater (FCOM 7.20.5 confirms approach idle is higher than flight minimum idle; the numeric value is a trainer approximation because the FCOM does not publish an N1 table for it).

## Touchdown and ground-roll assumptions

The shared runway model uses the selected threshold elevation (73.3 ft on 03 and 66.6 ft on 21), 2757 m LDA, 45 m width, 244 m displaced threshold, 3° ILS path and 50 ft RDH. The same true path drives G/S capture, PFD/ND deviation, RA and the outside renderer; EHZ or EHO DME reads 0.2 NM at the threshold. GNSS distances reference the threshold itself. Localizer deviation uses a 2.5° half beam angle with a 700 ft full course-width floor at the threshold, preventing close-range pegging.

For familiarization, dual-channel G/S arms `FLARE` below 1500 ft RA and engages at about 50 ft; `RETARD` is called at about 27 ft. `FLARE` requires both CMD, captured LOC in `VOR/LOC` and landing flaps 30/40; loss of either channel or approach guidance invalidates it. HDG SEL is inhibited with LOC and G/S captured. The flare commands a sink reducing from the entry sink toward 120 fpm while keeping the total peak pitch near 4–5° (about 4.6° at touchdown, not an excess additive pitch). Single-channel G/S does not arm or engage the flare. Touchdown records IAS/GS, sink, threshold distance, centerline offset and remaining runway. After touchdown A/T disconnects after about 2 s and engines spool toward 24% N1 ground idle; rollout smoothly decrabs and lowers the nose while using a simplified straight-track model along the runway (no nosewheel steering or reverse thrust):

```text
target_total = autobrake 1 = 4.0, 2 = 5.0, 3 = 6.0, MAX = 7.5 ft/s²
base         = 0.8 ft/s² rolling friction + 1.4 ft/s² when spoilers deploy
decel        = target_total when autobrake is armed and gear is down; else base
               (+ 2.0 ft/s² grass/overrun decel after the stop end)
v_ground(t+dt) = max(0, v_ground - decel / 1.68781 × dt)
```

Autobrake is a target total deceleration, not an increment added to rolling friction and spoiler drag. Landing before the displaced threshold is short; beyond the stop end, outside the 45 m width, with gear not down, without landing flaps 30/40, without flare, or hard is never reported as successful. Overrun and excursion are also detected during rollout. Gear retraction and CMD/CWS engagement are inhibited on the ground. These values are trainer assumptions, not FCOM landing-performance data.

## Operational warnings and limitations

- `setSpeedbrake('FLT')` warns when flaps 15 or greater are extended or below 1,000 ft AGL, consistent with FCTM 4.20 / FCOM 9.20.18 operational guidance. The simulator still lets the lever remain deployed so the energy effect can be explored; it does not automatically retract.
- Not modelled: weight change/fuel burn, reverse thrust, nosewheel steering, gear/flap hydraulic failures or flap load relief, spoiler lift loss/roll coupling, LAM/MLA spoiler functions, anti-ice bleed penalties, ground effect, and compressibility/Mach effects on the polar. The model is intended for approach-energy familiarization only.
