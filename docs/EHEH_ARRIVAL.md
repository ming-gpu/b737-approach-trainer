# Eindhoven arrival exercise

Every load opens **Prepare the arrival** while the simulator is paused. Pick **Random arrival** or **Choose arrival**. The flight starts in level flight at FL120, 250 KIAS from the selected inbound point, with no initial transmission.

- **Random arrival** generates weather, a random STAR/start point 16–24 NM before its first fix, and an approach chosen to suit the weather. The runway takes the best headwind. The selected approach stays hidden until ATC issues it; the cockpit shows only the initial direct-entry fix.
- **Choose arrival** offers eight published STARs — DENUT 2E, LNO 4E, HELEN 6E, LAMSO 4E, MOLIX 4E, REDFA 4E and TOPPA 4E via IPTAS, and OSGOS 2E via SOPVI — runway 21 or 03, and the compatible CDO procedures: ILS X, LOC X, RNP Y LNAV/VNAV and RNP Y LNAV.
- **Weather** is generated random EHEH weather or a live EHEH METAR from the VATSIM textual feed. A failed live fetch shows an error and disables Start until you retry or choose random weather.

Each new ATC call plays a chime and opens a notification with the suggested readback. Click it to transmit the reply and clear the call. **ATC / CDU** contains the same options inside the radio log and the 737 MAX CDU. The flight continues inside the panel; use **Pause** explicitly. The speed control cycles through 1×, 2×, 4× and 8× and returns to real time on an incoming call or when you open the panel. **Flight options** restarts the flight or reopens arrival setup for a new flight.

## Flight sequence

1. Monitor Amsterdam Control and check Eindhoven Information Alpha. Your first active leg is direct to the STAR's first fix. After approximately 4 NM of flight, read back the STAR, runway and descent to FL100.
2. Press **DEP ARR**. Use **2R** for EHEH arrivals. Select the assigned STAR on the left. The list spans two pages; tap **NEXT** for HELEN 6E through OSGOS 2E. Review the modification on **LEGS**, then press **EXEC** before reaching the first fix. Verify the STAR fixes and its EHOJI termination. EXEC changes the flight plan without moving the aircraft or changing the MCP.
3. Manage the descent to the cleared level. For example, select the cleared altitude on the MCP and engage VNAV. Check the FMA. The radio readback alone does not change aircraft guidance.
4. Later, read back the handoff to **Eindhoven Arrival 124.530**. After check-in, listen for a lower level and the expected approach. Return to EHEH arrivals, select the approach on the right, then its transition. For example, DENUT 2E with ILS X runway 21 uses transition IPTAS 2F; LNO 4E uses SOPVI. Compare the new legs after the entry fix against the plate. The expected approach is not a clearance.
5. Near the transition, read back the separate CDO clearance including QNH. Check **LEGS** and press **EXEC** before the turn at IPTAS or SOPVI. Without a cleared, active approach by 1.5 NM before the turn, the trainer keeps you on the STAR to EHOJI. Manage speed and altitude within the published constraints.
   - In **Guided**, the approach checklist opens when the cleared approach becomes active. Preselect QNH while in STD. At the charted switch fix, push the BARO knob. The F/O altimeter follows the Captain.
   - Confirm altimeters, navigation, autobrake, landing lights and transponder in order. For RNP, set BARO minimums and verify the loaded procedure. Select a different procedure if the temperature is below the −20°C Baro-VNAV limit.
   - The landing checklist opens automatically. Confirm engine start switches, speed brake, landing gear and flaps as you configure. Use the checklist rows for confirmation. The cockpit controls operate the aircraft.
6. On final, acknowledge the handoff to **Eindhoven Tower 131.005**. Tower issues the landing clearance later. Acknowledge it separately. The decision review flags a landing without acknowledged clearance. Call **LAND** with the required visual reference or use **TO/GA** to go around.
7. After touchdown and slowing, Tower issues the runway exit and hands you to **Eindhoven Ground 121.930**. Read back Tower, then read back Ground's clearance to the assigned stand via the actual taxi routing; the trainer slows and holds at the runway exit until Ground taxi is acknowledged. On stand, answer Ground's final welcome call.
8. For a missed approach, press **TO/GA**, monitor the flight modes and manage configuration, altitude and lateral navigation. The trainer reports the go-around. Read back the missed approach instruction and follow the plate.

The CDU face follows the Boeing 737 MAX FCOM 11.10.1 and 11.10.4 layout: six line-select keys per side of the portrait display, 24-character rows, `DEP ARR`, `ATC`, `VNAV`, `FMC COMM`, `MENU`, `N1 LIMIT`, separate brightness/`EXEC` column, and the 3 x 4 numeric pad beside the lower four alpha rows. The brightness rocker changes screen intensity. `ATC`, `VNAV`, `FMC COMM`, `MENU` and `N1 LIMIT` are present as hardware keys; their aircraft pages are not modelled.

## Aircraft model

On the CDU, use **INIT REF** then **5L** for **APPROACH REF**. Enter weight in kilograms at **1L** and landing flaps (30 or 40) at **1R**. Select planned autobrake in **Charts & landing plan**, then set the cockpit selector separately. The arrival CDU uses a weight-scaled speed estimate anchored at 65,752 kg. The target adds half the headwind and the gust increment, limited to 5–20 kt. The selected weight affects drag and acceleration. The trainer estimates static temperature from surface weather and a standard lapse rate.

With CMD and CWS disengaged, use **W/S** to raise/lower the flight path and **A/D** to bank, or hold the on-screen arrows. The pitch input changes vertical speed directly. A manual ILS landing requires a flare input below 60 ft. The original LOC/RNP visual assist is disabled in this exercise.

TO/GA uses simplified thrust and pitch guidance. The MCP speed and altitude remain as selected. Check configuration, speed and mode changes yourself. The review separates timing from the decision and records missed-approach deviations. The 15-second configuration check and altitude tolerances are exercise settings.

## Procedure basis

[Netherlands AIP, EHEH AD 2.18 and 2.22, AIRAC 13/2026](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/eAIP/EH-AD%202%20EHEH%201-en-GB.html?amdt=show) lists Amsterdam ACC or MILATCC Schiphol for the arrival clearance, then RAPCON South and/or Eindhoven Arrival for initial and intermediate approach. This exercise uses the Amsterdam–Arrival–Tower–Ground sequence. [EHEH STAR 1](../assets/plates/EHEH-STAR.pdf) provides the courses and distances for the supported STARs. DENUT 2E, HELEN 6E, LAMSO 4E, MOLIX 4E, REDFA 4E and TOPPA 4E feed IPTAS; LNO 4E and OSGOS 2E feed SOPVI. All continue to EHOJI unless cleared onto the approach. COA 5E is omitted because its FL050 restriction is below the IPTAS minimum of FL070; the short EHAM/EHRD/Groningen STARs that go direct to EHOJI are omitted because the trainer starts at the IPTAS or SOPVI entry fix. This exercise does not sequence a published hold there. Clear status or restart with **Flight options**.

The initial inbound leg is an extension of the first charted track. Controller timing is scripted using distance along the route, radio state and final alignment. The exercise uses a handoff around 36 NM before the CDO entry, approach expectation around 34 NM, clearance around 12 NM, Tower handoff within 8 NM of the threshold, landing clearance within 5 NM, then taxi after runway vacation. These are scenario choices. Traffic, radar vectors, controller schedules and frequency tuning are omitted. The classic manual approach chooser, random starts and original lesson remain available with `?legacy=1`.
