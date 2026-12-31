# Eindhoven arrival exercise

Select **Start ATC** above the cockpit. The aircraft starts in level flight at FL120, 250 KIAS, 18 NM before the first arrival fix. The flight is already running. There is no initial transmission.

Open **ATC / CDU** to use the radio or flight computer. The aircraft keeps flying with the panel open. Use **Pause** explicitly if needed. The speed control cycles through 1×, 2×, 4× and 8× and returns to real time on an incoming call or when you open the panel. **Flight options** lets you restart or choose the next flight in the fixed rotation.

## First assignment

1. Monitor Amsterdam Control and check Eindhoven Information Alpha. Your first active leg is direct DENUT. After approximately 4 NM of flight, read back the STAR and descent clearance.
2. Press **DEP ARR**. Use **2R** for EHEH arrivals. Select **DENU2E** (DENUT 2E) on the left. Review the modification on **LEGS**, then press **EXEC**. Verify DENUT, RIMBU, LIKDO, TUPAK, IPTAS and EHOJI. EXEC changes the flight plan without moving the aircraft or changing the MCP.
3. Manage the descent to the cleared level. For example, select the cleared altitude on the MCP and engage VNAV. Check the FMA. The radio readback alone does not change aircraft guidance.
4. Later, read back the handoff to **Eindhoven Arrival 124.530**. After check-in, listen for a lower level and the expected approach. Return to EHEH arrivals, select the approach on the right, then its transition. For the first flight these are ILS X runway 21 and IPTAS 2F. Compare the new legs after IPTAS against the plate and execute the modification. Check landing references, minima and missed approach. The expected approach is not a clearance.
5. Near the transition, read back the separate CDO clearance including QNH. This clears the subsequent instrument approach. Manage speed and altitude within the published constraints. Change to QNH at the charted fix, using separate captain and F/O controls. Confirm checklist responses in order.
6. On final, acknowledge the handoff to **Eindhoven Tower 131.005**. Tower issues the landing clearance later. Acknowledge it separately.
7. For a missed approach, monitor the flight modes, manage configuration, altitude and lateral navigation, and report the go-around in the radio panel. Review the procedure on the plate.

The CDU face follows the Boeing 737 MAX FCOM 11.10.1 and 11.10.4 layout: six line-select keys per side of the portrait display, 24-character rows, `DEP ARR`, `ATC`, `VNAV`, `FMC COMM`, `MENU`, `N1 LIMIT`, separate brightness/`EXEC` column, and the 3 x 4 numeric pad beside the lower four alpha rows. The brightness rocker changes screen intensity. `ATC`, `VNAV`, `FMC COMM`, `MENU` and `N1 LIMIT` are present as hardware keys; their aircraft pages are not modelled.

## Aircraft model

The arrival CDU uses a weight-scaled speed estimate anchored at 65,752 kg. The target adds half the headwind and the gust increment, limited to 5–20 kt. The selected weight affects drag and acceleration. Weight stays constant during the flight. The trainer estimates static temperature from surface weather and a standard lapse rate.

With CMD and CWS disengaged, use **W/S** to raise/lower the flight path and **A/D** to bank, or hold the on-screen arrows. The pitch input changes vertical speed directly. A manual ILS landing requires a flare input below 60 ft. The original LOC/RNP visual assist is disabled in this exercise.

TO/GA uses simplified thrust and pitch guidance. The MCP speed and altitude remain as selected. Check configuration, speed and mode changes yourself. The review separates timing from the decision and records missed-approach deviations. The 15-second configuration check and altitude tolerances are exercise settings.

## Procedure basis

[Netherlands AIP, EHEH AD 2.18 and 2.22, AIRAC 13/2026](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/eAIP/EH-AD%202%20EHEH%201-en-GB.html?amdt=show) lists Amsterdam ACC or MILATCC Schiphol for the arrival clearance, then RAPCON South and/or Eindhoven Arrival for initial and intermediate approach. This exercise uses the Amsterdam–Arrival–Tower sequence. [EHEH STAR 1](../assets/plates/EHEH-STAR.pdf) provides the courses and distances for DENUT 2E via IPTAS and LNO 4E via SOPVI. Both STARs continue to EHOJI unless cleared onto the approach. This exercise does not sequence a published hold there. Clear status or restart with **Flight options**.

The initial inbound leg is an extension of the first charted track. Controller timing is scripted using distance along the route, radio state and final alignment. The exercise uses a handoff around 36 NM before the CDO entry, approach expectation around 34 NM, clearance around 12 NM, Tower handoff within 8 NM of the threshold and landing clearance within 5 NM. These are scenario choices. Traffic, radar vectors, controller schedules and frequency tuning are omitted. The manual approach chooser, random starts and original lesson remain available separately.
