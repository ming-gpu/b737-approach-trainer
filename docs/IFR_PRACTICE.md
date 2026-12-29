# Eindhoven IFR practice

Use this offline trainer to rehearse cockpit actions and compare the instruments with the windshield. All clearance, alert, speed and decision settings below describe this simulation. Use current official charts, aircraft manuals and operator procedures for actual operations.

## Four exercises

1. **RNP Y LNAV/VNAV, RWY 21, full procedure, good visibility.** Open Plate and compare the loaded fixes, restrictions, FAF and missed approach with the chart. Set local QNH at the indicated changeover. Select BARO on MINS and dial the practice DA of 360 ft. Select the RNP checklist row or the GNSS block on NAV and verify the approach. Check LNAV and VNAV PTH on the FMA. Manage the cleared altitude down to the 2,000 ft platform. For this simulator select 300 ft approaching the FAF. After establishing descent in VNAV PTH below 1,700 ft, reset the MCP to 2,000 ft. Watch the FMA and compare altitude with distance. Changing QNH or MINS invalidates verification.
2. **RNP Y, short final, breakout near minimums.** The preset loads QNH, BARO minimums and the initial missed altitude. Compare the indicated path with the PAPI. Call **LAND (L)** when you identify references. Check the decision strip after crossing the practice altitude. On mobile, open **Flight** for the recorded approach samples.
3. **Repeat in fog.** Inspect the dashed cyan missed route on MAP. Press **TO/GA (G)**, verify the climb and raise the gear. With normal navigation the route turns magenta. Monitor the runway track, the 2,000 ft level and the climb to 3,000 ft at the turn fix. Watch the EHOJI entry and the left-hand circuit. Select HDG SEL and reselect LNAV to practise mode changes close to the route.
4. **RNP Y, gusty crosswind, ANP exceeds RNP.** Compare heading and track, IAS and groundspeed. At 1.6 NM before threshold, simulated ANP rises from 0.05 to 0.45 NM. GPS updating remains on. The alert invalidates verification without freezing the flight. The missed preset uses HDG SEL. Manage heading and altitude manually with the MCP. LNAV remains unavailable for the rest of this fault exercise.

### Reading the decision

The trainer grades the call separately from the touchdown. It samples the first descent to the exercise DA or below the exercise MDA. Reaching the threshold or 100 ft RA without crossing the indicated reference also triggers review. These safeguards cover a level segment or a large altimeter error. The trainer does not automatically level at MDA.

- **On time** means the call was made by the sampled point. A late call shows elapsed simulation seconds. A go-around is always an acceptable choice. After a timely, acceptable LAND call, a subsequent go-around preserves that assessment. The ANP drill times the response from the warning, allowing three seconds for recognition up to the exercise reference. This is a scoring convention.
- **No call** means the aircraft continued on its existing modes. The trainer checks the conditions at the reference and leaves the timing ungraded.
- **LAND** checks both the call and the reference. On LOC and RNP it requests a simulated visual handoff after crossing and below 180 ft RA. The assist releases CMD and commands bank, descent and round-out. It can still produce a poor touchdown. ILS uses the existing dual-channel flare model. **TO/GA** remains available after LAND until touchdown.


## Comparison with published material

| Topic | What changed | Scope |
| --- | --- | --- |
| RNP Y | Replaced the automatic GNSS check with pilot verification of the loaded route, local QNH, BARO MINS and accuracy. Separated the monitor radio from GNSS on short final. | The exercise keeps the final 0.30 NM requirement selected throughout. ANP is scripted. No satellite geometry, RAIM prediction, independent receivers or CDU simulation. |
| Baro-VNAV | The final path follows the altimeter setting. A high setting can put the aircraft below the intended true path with the indicated deviation centred. The ILS beam remains geometric. | The height model uses a constant temperature ratio above the 74 ft field and 30 ft/hPa. No automatic cold correction. The −23°C preset blocks the charted LNAV/VNAV exercise below −20°C. Other presets are for comparison only. |
| Visual cues | Applied exponential attenuation over the slant range, including the fraction in overcast. Each PAPI unit responds to its own sightline. Approach lights extend 892 m on 03 and 869 m on 21. | Approximate daylight optics, flat terrain and solid overcast. The 3° PAPI uses 54 ft MEHT as a reference and estimated unit positions. Tower and building heights are illustrative. No photometric or RVR calibration. |
| Guidance | Added final cross-track distance, signed vertical deviation for Baro-VNAV and a missed route and hold on MAP. The PFD can show deviation even when the MCP stops descent. | Positive VDEV means above the barometric path. Amber cues use 0.15 NM and 75 ft. ND text, a 300 ft descent selection and the 1,700 ft latch are trainer conventions. |
| Decision | The live decision strip reports timing and the Flight panel records visibility, energy, configuration and navigation issues. Samples at 1,000 and 500 ft RA appear only when crossed on final. | Practice DA/MDA rounds Category C OCA up to 10 ft. These values are not operational minima. The visual option also checks modelled threshold light transmission, configuration and alignment. The exercise speed window is VREF through VREF+15 and the descent limit is 1,000 fpm. These checks cannot identify actual visual references or establish landing safety. |
| Missed | Track to EH550 at 4.6 NM beyond THR 03, then turn left, or to EH558 at 3.8 NM beyond THR 21, then turn right. Both continue to EHOJI. The simulated hold uses 032° inbound, left turns and a 2.8 NM outbound leg. | The preset uses CMD A, MCP SPD 165, V/S +1,600 and normally LNAV. It selects flaps 15 from landing flaps and stows speed brakes. The pilot controls the gear. At the fix the preset steps to 3,000 ft if CMD A and LNAV still track with 2,000 ft selected in capture or hold. EHOJI is estimated from rounded chart legs. Turns, entry and leg length are approximations. No Boeing TO/GA law, ATC or automatic wind timing. |

## Reference basis

- [LVNL EHEH AD 2.14 and 2.22, AIRAC 13/2026](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/eAIP/EH-AD%202%20EHEH%201-en-GB.html?amdt=show) for lighting, route coding and missed legs.
- LVNL [RNP Y RWY 03](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/documents/Root_WePub/Charts/AD/EHEH/EHEH-IAC-03-RNP-Y.pdf) and [RNP Y RWY 21](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/documents/Root_WePub/Charts/AD/EHEH/EHEH-IAC-21-RNP-Y.pdf) for OCA/H, temperature, final descent and missed approach.
- [LVNL EHEH STAR chart](https://eaip.lvnl.nl/AIRAC%20AMDT%2013-2026_2026_12_24/documents/Root_WePub/Charts/AD/EHEH/EHEH-STAR.pdf) for EHOJI holding pattern orientation.
- [EASA guidance on altimeter setting errors](https://ad.easa.europa.eu/blob/EASA_SIB_2023_03.pdf/SIB_2023-03_1) and [FAA AIM 7-3](https://www.faa.gov/air_traffic/publications/ATpubs/AIM_html/chap7_section_3.html) for pressure and temperature effects.
- [EASA Air Operations](https://www.easa.europa.eu/en/document-library/easy-access-rules/online-publications/easy-access-rules-air-operations?erules-id=ERULES-1963177438-13098) and [FAA AC 20-138D](https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC_20-138D.pdf) for approach monitoring concepts. The exercise does not model RNP AR.

The public references do not validate MAX-specific FMC software, autopilot mode transitions or any airline SOP. Automated tests check the simulation against its design assumptions.
