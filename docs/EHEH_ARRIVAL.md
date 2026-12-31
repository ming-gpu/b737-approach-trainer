# Eindhoven arrival exercise

Every load opens **Prepare the arrival** while the simulator is paused. Pick **Random arrival** or **Choose arrival**. The flight starts in level flight at FL120, 250 KIAS from the selected inbound point, with no initial transmission.

- **Random arrival** generates weather, a random STAR/start point 16–24 NM before DENUT or LNO, and an approach chosen to suit the weather. The runway takes the best headwind. The selected approach stays hidden until ATC issues it; the cockpit shows only the initial direct-entry fix.
- **Choose arrival** offers STAR DENUT 2E via IPTAS or LNO 4E via SOPVI, runway 21 or 03, and the compatible CDO procedures: ILS X, LOC X, RNP Y LNAV/VNAV and RNP Y LNAV.
- **Weather** is generated random EHEH weather or a live EHEH METAR from the VATSIM textual feed. A failed live fetch shows an error and disables Start until you retry or choose random weather.

Each new ATC call plays a chime and opens a notification with the suggested readback. Click it to transmit the reply and clear the call. **ATC / CDU** contains the same options inside the radio log and the 737 MAX CDU. The flight continues inside the panel; use **Pause** explicitly. The speed control cycles through 1×, 2×, 4× and 8× and returns to real time on an incoming call or when you open the panel. **Flight options** restarts the flight or reopens arrival setup for a new flight.

## Flight sequence

1. Monitor Amsterdam Control and check Eindhoven Information Alpha. Your first active leg is direct to DENUT or LNO. After approximately 4 NM of flight, read back the STAR, runway and descent to FL100.
2. Press **DEP ARR**. Use **2R** for EHEH arrivals. Select `DENU2E` or `LNO4E` on the left. Review the modification on **LEGS**, then press **EXEC**. Verify the STAR fixes and its EHOJI termination. EXEC changes the flight plan without moving the aircraft or changing the MCP.
3. Manage the descent to the cleared level. For example, select the cleared altitude on the MCP and engage VNAV. Check the FMA. The radio readback alone does not change aircraft guidance.
4. Later, read back the handoff to **Eindhoven Arrival 124.530**. After check-in, listen for a lower level and the expected approach. Return to EHEH arrivals, select the approach on the right, then its transition. For example, DENUT 2E with ILS X runway 21 uses transition IPTAS 2F; LNO 4E uses SOPVI. Compare the new legs after the entry fix against the plate. The expected approach is not a clearance.
5. Near the transition, read back the separate CDO clearance including QNH and press **EXEC** for the preloaded approach. This clears the subsequent instrument approach. Manage speed and altitude within the published constraints. Change to QNH at the charted fix with the linked BARO knob; the F/O altimeter follows the Captain. Confirm checklist responses in order.
6. On final, acknowledge the handoff to **Eindhoven Tower 131.005**. Tower issues the landing clearance later. Acknowledge it separately.
7. After touchdown and slowing, Tower issues the runway exit and hands you to **Eindhoven Ground 121.930**. Read back Tower, then read back Ground's clearance to the assigned stand via the actual taxi routing; the trainer slows and holds at the runway exit until Ground taxi is acknowledged. On stand, answer Ground's final welcome call.
8. For a missed approach, monitor the flight modes, manage configuration, altitude and lateral navigation, and report the go-around in the radio panel. Review the procedure on the plate.

The CDU face follows the Boeing 737 MAX FCOM 11.10.1 and 11.10.4 layout: six line-select keys per side of the portrait display, 24-character rows, `DEP ARR`, `ATC`, `VNAV`, `FMC COMM`, `MENU`, `N1 LIMIT`, separate brightness/`EXEC` column, and the 3 x 4 numeric pad beside the lower four alpha rows. The brightness rocker changes screen intensity. `ATC`, `VNAV`, `FMC COMM`, `MENU` and `N1 LIMIT` are present as hardware keys; their aircraft pages are not modelled.

## Aircraft model

The arrival CDU uses a weight-scaled speed estimate anchored at 65,752 kg. The target adds half the headwind and the gust increment, limited to 5–20 kt. The selected weight affects drag and acceleration. Weight stays constant during the flight. The trainer estimates static temperature from surface weather and a standard lapse rate.

With CMD and CWS disengaged, use **W/S** to raise/lower the flight path and **A/D** to bank, or hold the on-screen arrows. The pitch input changes vertical speed directly. A manual ILS landing requires a flare input below 60 ft. The original LOC/RNP visual assist is disabled in this exercise.

TO/GA uses simplified thrust and pitch guidance. The MCP speed and altitude remain as selected. Check configuration, speed and mode changes yourself. The review separates timing from the decision and records missed-approach deviations. The 15-second configuration check and altitude tolerances are exercise settings.

## Procedure basis

[Netherlands AIP, EHEH AD 2.18 and 2.22, AIRAC 13/2026](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/eAIP/EH-AD%202%20EHEH%201-en-GB.html?amdt=show) lists Amsterdam ACC or MILATCC Schiphol for the arrival clearance, then RAPCON South and/or Eindhoven Arrival for initial and intermediate approach. This exercise uses the Amsterdam–Arrival–Tower–Ground sequence. [EHEH STAR 1](../assets/plates/EHEH-STAR.pdf) provides the courses and distances for DENUT 2E via IPTAS and LNO 4E via SOPVI. Both STARs continue to EHOJI unless cleared onto the approach. This exercise does not sequence a published hold there. Clear status or restart with **Flight options**.

The initial inbound leg is an extension of the first charted track. Controller timing is scripted using distance along the route, radio state and final alignment. The exercise uses a handoff around 36 NM before the CDO entry, approach expectation around 34 NM, clearance around 12 NM, Tower handoff within 8 NM of the threshold, landing clearance within 5 NM, then taxi after runway vacation. These are scenario choices. Traffic, radar vectors, controller schedules and frequency tuning are omitted. The classic manual approach chooser, random starts and original lesson remain available with `?legacy=1`.
