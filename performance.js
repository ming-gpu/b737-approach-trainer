/* Arrival performance helpers for the 737 MAX trainer.
 * Pure, offline functions shared by the flight model and displays:
 *   - SAT from airport OAT using the ISA tropospheric lapse rate
 *   - Mach / TAT from SAT and TAS
 *   - approximate VREF and approach target speed for 55-75 t
 */
(function (global) {
  'use strict';

  const LAPSE_C_PER_FT = 0.0019812; // ISA 1.9812 C per 1000 ft
  const FIELD_ELEV_FT = 74;         // EHEH airport elevation
  const GAMMA = 1.4;
  const RECOVERY_FACTOR = 0.98;
  const KNOTS_TO_MS = 0.514444;
  const REF_WEIGHT_KG = 65752;      // 80% MTOW
  const MIN_WEIGHT_KG = 55000;
  const MAX_WEIGHT_KG = 75000;
  // Approximate FCOM PI.10.6 / trainer reference schedule at 65.752 t.
  // Landing anchors match the existing VREF 146 (F30) and 141 (F40);
  // lower-flap values match the existing maneuver-speed defaults.
  const VREF_TABLE = { 0: 211, 1: 191, 2: 181, 5: 171, 10: 171, 15: 161, 25: 151, 30: 146, 40: 141 };
  const FLAP_KEYS = Object.keys(VREF_TABLE).map(Number);

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  function satC(surfaceTempC, altFt, fieldElevFt) {
    const surface = isNum(surfaceTempC) ? surfaceTempC : 15;
    const elev = isNum(fieldElevFt) ? fieldElevFt : FIELD_ELEV_FT;
    const alt = isNum(altFt) ? altFt : elev;
    return surface - LAPSE_C_PER_FT * Math.max(0, alt - elev);
  }

  function speedOfSoundKt(satTempC) {
    const satK = (isNum(satTempC) ? satTempC : 15) + 273.15;
    return 38.967 * Math.sqrt(Math.max(1, satK));
  }

  function machFromTas(tasKt, satTempC) {
    if (!isNum(tasKt) || tasKt <= 0) return 0;
    return tasKt / speedOfSoundKt(satTempC);
  }

  function tatCFromMach(satTempC, mach, recovery) {
    const satK = (isNum(satTempC) ? satTempC : 15) + 273.15;
    const m = Math.max(0, isNum(mach) ? mach : 0);
    const rf = isNum(recovery) ? recovery : RECOVERY_FACTOR;
    const tatK = satK * (1 + 0.5 * (GAMMA - 1) * rf * m * m);
    return tatK - 273.15;
  }

  function tatC(surfaceTempC, altFt, tasKt, fieldElevFt) {
    const sat = satC(surfaceTempC, altFt, fieldElevFt);
    return tatCFromMach(sat, machFromTas(tasKt, sat));
  }

  function normalizeFlap(flaps) {
    const f = Number(flaps);
    if (Object.hasOwn(VREF_TABLE, f)) return f;
    let best = FLAP_KEYS[0];
    for (const key of FLAP_KEYS) {
      if (Math.abs(key - f) < Math.abs(best - f)) best = key;
    }
    return best;
  }

  function vref(kg, flaps) {
    const weight = clamp(isNum(Number(kg)) ? Number(kg) : REF_WEIGHT_KG, MIN_WEIGHT_KG, MAX_WEIGHT_KG);
    const base = VREF_TABLE[normalizeFlap(flaps)];
    return Math.round(base * Math.sqrt(weight / REF_WEIGHT_KG));
  }

  function procedureWind(procedure) {
    const p = procedure && typeof procedure === 'object' ? procedure : {};
    const wx = p.weather && typeof p.weather === 'object' ? p.weather : p;
    let headwind = null;
    if (isNum(wx.headwindKt)) headwind = wx.headwindKt;
    else if (isNum(p.headwindKt)) headwind = p.headwindKt;
    if (headwind == null) {
      const dir = Number(wx.windDir);
      const spd = Number(wx.windSpd);
      const course = Number(p.crs != null ? p.crs : (p.runway && p.runway.crs));
      if (Number.isFinite(dir) && Number.isFinite(spd) && Number.isFinite(course)) {
        headwind = spd * Math.cos(((dir - course) * Math.PI) / 180);
      } else {
        headwind = 0;
      }
    }
    const windSpd = isNum(wx.windSpd) ? wx.windSpd : Math.max(0, headwind);
    const gustKt = isNum(wx.gustKt) ? wx.gustKt : windSpd;
    const gustIncrement = Math.max(0, gustKt - windSpd);
    return { headwind: Math.max(0, headwind), gustIncrement };
  }

  // Standard approach additive: half the steady headwind plus the gust
  // increment, rounded and limited to 5-20 kt.
  function target(kg, flaps, procedure) {
    const wind = procedureWind(procedure);
    const additiveRaw = 0.5 * wind.headwind + wind.gustIncrement;
    const additive = Math.round(clamp(additiveRaw, 5, 20));
    return vref(kg, flaps) + additive;
  }

  const api = {
    LAPSE_C_PER_FT,
    FIELD_ELEV_FT,
    RECOVERY_FACTOR,
    REF_WEIGHT_KG,
    MIN_WEIGHT_KG,
    MAX_WEIGHT_KG,
    VREF_TABLE,
    satC,
    sat: satC,
    speedOfSoundKt,
    machFromTas,
    mach: machFromTas,
    tatCFromMach,
    tatC,
    tat: tatC,
    vref,
    target
  };

  global.ArrivalPerformance = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
