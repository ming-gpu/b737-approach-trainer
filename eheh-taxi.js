/* EHEH ground taxi geometry for the 737 MAX trainer.
 * Chart coordinates are metres: A along RWY 03->21 from THR 03,
 * C right of the RWY 03 landing direction. All route geometry is static
 * and derived from the LVNL EHEH AD 2 ADC / APDC ground chart.
 */
(function (global) {
  'use strict';

  const TAXI_SPEED_KT = 25;
  const RUNWAY_SPEED_KT = 45;
  const RUNWAY_SPEED_MIN_DISTANCE_M = 350;
  const RUNWAY_HALF_WIDTH_M = 22.5;
  const R_PARALLEL_C = -158.6;
  const CROSSING_A = 2738.75;
  const TAXILANE_C = 331.0;
  const STAND_STOP_C = 388.7;
  const DEFAULT_FILLET_RADIUS_M = 20;
  const M_TO_NM = 1 / 1852;
  const KT_TO_MPS = 0.514444;
  const MPS_TO_KT = 1 / KT_TO_MPS;
  const TAXI_ACCEL_MPS2 = 0.9;
  const TAXI_BRAKE_MPS2 = 1.2;
  const TAXI_TURN_LAT_ACCEL_MPS2 = 2.4;
  const TAXI_SPEED_PROFILE_STEP_M = 1;
  const TAXI_MAX_YAW_RATE_DPS = 26;
  const TAXI_MAX_YAW_ACCEL_DPS2 = 40;

  const STANDS = Object.freeze([
    { id: 'S1', a: 3000.2 },
    { id: 'S2', a: 2953.3 },
    { id: 'S3', a: 2906.3 },
    { id: 'S4', a: 2859.4 },
    { id: 'S5', a: 2812.4 },
    { id: 'S6', a: 2765.5 },
    { id: 'S7', a: 2718.5 },
    { id: 'S8', a: 2671.6 },
    { id: 'S9', a: 2624.7 },
    { id: 'S10', a: 2578.2 },
    { id: 'S11', a: 2533.3 },
    { id: 'S12', a: 2488.4 },
    { id: 'S13', a: 2443.4 },
    { id: 'S14', a: 2390.9 }
  ].map(Object.freeze));
  const STAND_BY_ID = Object.create(null);
  STANDS.forEach(function (s) { STAND_BY_ID[s.id] = s; });

  const EXITS = Object.freeze({
    '21': Object.freeze([
      { id: 'R3', a: 2239.0 },
      { id: 'R4', a: 2005.0 },
      { id: 'R5', a: 1107.5 },
      { id: 'R6', a: 259.25 },
      { id: 'R7', a: 15.0 }
    ].map(Object.freeze)),
    '03': Object.freeze([
      { id: 'L2', a: 2738.75 },
      { id: 'L1', a: 2984.25 }
    ].map(Object.freeze))
  });

  const EXIT_BY_ID = Object.create(null);
  Object.keys(EXITS).forEach(function (rwy) {
    EXITS[rwy].forEach(function (e) { EXIT_BY_ID[e.id] = e; });
  });

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function runwayToChart(runwayId, alongM, crossM) {
    const meta = global.EHEH_GROUND && global.EHEH_GROUND.meta && global.EHEH_GROUND.meta.runway;
    const len = meta && isFinite(meta.lengthM) ? Number(meta.lengthM) : 3000;
    const thr21 = meta && isFinite(meta.threshold21AlongM) ? Number(meta.threshold21AlongM) : 2757;
    const thr03 = meta && isFinite(meta.threshold03AlongM)
      ? Number(meta.threshold03AlongM)
      : len - thr21;
    const along = Number(alongM) || 0;
    const cross = Number(crossM) || 0;
    if (runwayId === '03') return { a: along + thr03, c: cross };
    return { a: thr21 - along, c: -cross };
  }

  function chooseExit(runwayId, chartA) {
    const list = EXITS[runwayId];
    if (!list || !isFinite(chartA)) return null;
    const a = Number(chartA);
    if (runwayId === '21') {
      let best = null;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.a <= a && (!best || e.a > best.a)) best = e;
      }
      return best ? { id: best.id, a: best.a } : null;
    }
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.a >= a && (!best || e.a < best.a)) best = e;
    }
    return best ? { id: best.id, a: best.a } : null;
  }

  function pickStand(rng) {
    const f = typeof rng === 'function' ? rng : Math.random;
    const idx = Math.min(STANDS.length - 1, Math.max(0, Math.floor(Number(f()) * STANDS.length)));
    return STANDS[idx].id;
  }

  function cleanPoints(points) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p || !isFinite(p.a) || !isFinite(p.c)) continue;
      const prev = out[out.length - 1];
      if (prev && Math.hypot(p.a - prev.a, p.c - prev.c) < 1e-6) continue;
      out.push({ a: p.a, c: p.c });
    }
    return out;
  }

  function roundPolyline(points, radiusM) {
    const pts = cleanPoints(points);
    if (pts.length <= 2) return pts;
    const radius = radiusM > 0 ? radiusM : DEFAULT_FILLET_RADIUS_M;
    const n = pts.length;
    const corners = new Array(n).fill(null);
    for (let i = 1; i < n - 1; i++) {
      const p0 = pts[i - 1], p = pts[i], p1 = pts[i + 1];
      const v1a = p.a - p0.a, v1c = p.c - p0.c;
      const v2a = p1.a - p.a, v2c = p1.c - p.c;
      const l1 = Math.hypot(v1a, v1c), l2 = Math.hypot(v2a, v2c);
      if (l1 < 1e-6 || l2 < 1e-6) continue;
      const u1a = v1a / l1, u1c = v1c / l1;
      const u2a = v2a / l2, u2c = v2c / l2;
      const dot = clamp(u1a * u2a + u1c * u2c, -1, 1);
      const turn = Math.acos(dot);
      if (turn < 1e-4) continue;
      const k = Math.tan(Math.min(turn, Math.PI * 0.94) / 2);
      const maxT = 0.49 * Math.min(l1, l2);
      const t = Math.min(radius * k, maxT);
      if (t < 1e-6) continue;
      corners[i] = {
        p: p,
        t: t,
        r: t / k,
        start: { a: p.a - u1a * t, c: p.c - u1c * t },
        end: { a: p.a + u2a * t, c: p.c + u2c * t }
      };
    }
    const out = [pts[0]];
    const push = function (q) {
      const prev = out[out.length - 1];
      if (prev && Math.hypot(q.a - prev.a, q.c - prev.c) < 1e-7) return;
      out.push({ a: q.a, c: q.c });
    };
    for (let i = 1; i < n - 1; i++) {
      const corner = corners[i];
      if (!corner) {
        push(pts[i]);
        continue;
      }
      push(corner.start);
      const steps = 10;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const mt = 1 - t;
        const a = mt * mt * corner.start.a + 2 * mt * t * corner.p.a + t * t * corner.end.a;
        const c = mt * mt * corner.start.c + 2 * mt * t * corner.p.c + t * t * corner.end.c;
        push({ a: a, c: c });
      }
    }
    push(pts[n - 1]);
    out[0] = { a: pts[0].a, c: pts[0].c };
    out[out.length - 1] = { a: pts[n - 1].a, c: pts[n - 1].c };
    return out;
  }

  function buildRoute(opts) {
    const o = opts || {};
    const runwayId = o.runwayId === '03' ? '03' : (o.runwayId === '21' ? '21' : null);
    if (!runwayId) return null;
    const startA = Number(o.startA);
    const startC = isFinite(Number(o.startC)) ? Number(o.startC) : 0;
    if (!isFinite(startA)) return null;
    let exit = null;
    if (o.exitId != null) {
      const e = EXIT_BY_ID[o.exitId];
      if (!e || !EXITS[runwayId].some(function (x) { return x.id === e.id; })) return null;
      exit = { id: e.id, a: e.a };
    } else {
      exit = chooseExit(runwayId, startA);
    }
    if (!exit) return null;
    const standId = o.standId != null ? String(o.standId) : pickStand(o.rng);
    const stand = STAND_BY_ID[standId];
    if (!stand) return null;

    const raw = [{ a: startA, c: startC }, { a: exit.a, c: 0 }];
    if (runwayId === '21') {
      raw.push(
        { a: exit.a, c: R_PARALLEL_C },
        { a: CROSSING_A, c: R_PARALLEL_C },
        { a: CROSSING_A, c: TAXILANE_C },
        { a: stand.a, c: TAXILANE_C },
        { a: stand.a, c: STAND_STOP_C }
      );
    } else {
      raw.push(
        { a: exit.a, c: TAXILANE_C },
        { a: stand.a, c: TAXILANE_C },
        { a: stand.a, c: STAND_STOP_C }
      );
    }
    const points = roundPolyline(raw, DEFAULT_FILLET_RADIUS_M);
    const cum = [0];
    for (let i = 1; i < points.length; i++) {
      const d = Math.hypot(points[i].a - points[i - 1].a, points[i].c - points[i - 1].c);
      cum.push(cum[i - 1] + d);
    }
    const lengthM = cum[cum.length - 1];
    return {
      runwayId: runwayId,
      exit: exit.id,
      exitA: exit.a,
      stand: stand.id,
      standA: stand.a,
      exitDistanceM: Math.hypot(exit.a - startA, startC),
      speedKt: TAXI_SPEED_KT,
      crossing: runwayId === '21' ? 'R2/L2' : null,
      via: runwayId === '21' ? exit.id + ' · R2/L2' : exit.id,
      points: points,
      cum: cum,
      lengthM: lengthM,
      distanceM: 0,
      parked: false
    };
  }

  function sampleRoute(route, distanceM) {
    if (!route || !Array.isArray(route.points) || !route.points.length) return null;
    const pts = route.points;
    const cum = route.cum;
    const total = Number(route.lengthM) || 0;
    const d = clamp(Number(distanceM) || 0, 0, total);
    if (total <= 1e-9) {
      return { a: pts[0].a, c: pts[0].c, done: true };
    }
    if (d <= 0) return { a: pts[0].a, c: pts[0].c, done: false };
    if (d >= total) {
      const last = pts[pts.length - 1];
      return { a: last.a, c: last.c, done: true };
    }
    let lo = 0, hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid; else hi = mid;
    }
    const seg = cum[hi] - cum[lo];
    const t = seg > 1e-12 ? (d - cum[lo]) / seg : 0;
    return {
      a: pts[lo].a + (pts[hi].a - pts[lo].a) * t,
      c: pts[lo].c + (pts[hi].c - pts[lo].c) * t,
      done: d >= total - 1e-9
    };
  }

  function runwayVacateDistance(route, marginM) {
    if (!route || !Array.isArray(route.points) || route.points.length < 2) return 0;
    const margin = isFinite(Number(marginM)) ? Number(marginM) : 4;
    const limit = RUNWAY_HALF_WIDTH_M + margin;
    const pts = route.points, cum = route.cum;
    if (Math.abs(pts[0].c) > limit) return 0;
    for (let i = 1; i < pts.length; i++) {
      const c0 = Math.abs(pts[i - 1].c);
      const c1 = Math.abs(pts[i].c);
      if (c0 > limit) return cum[i - 1];
      if (c1 <= limit) continue;
      const seg = cum[i] - cum[i - 1];
      const t = seg > 1e-9 ? clamp((limit - c0) / (c1 - c0), 0, 1) : 0;
      return cum[i - 1] + seg * t;
    }
    return Number(route.lengthM) || 0;
  }

  function mod(v, m) { return ((v % m) + m) % m; }
  function angleDiffDeg(target, current) { return mod(target - current + 180, 360) - 180; }
  function angleDiffRad(a, b) { return Math.atan2(Math.sin(a - b), Math.cos(a - b)); }

  function sampleTangentRad(route, distanceM, halfSpanM) {
    const total = Number(route.lengthM) || 0;
    const half = halfSpanM > 0 ? halfSpanM : 1;
    const d = clamp(Number(distanceM) || 0, 0, total);
    const d0 = clamp(d - half, 0, total);
    const d1 = clamp(d + half, 0, total);
    if (d1 - d0 < 1e-9) return 0;
    const p0 = sampleRoute(route, d0);
    const p1 = sampleRoute(route, d1);
    return Math.atan2(p1.c - p0.c, p1.a - p0.a);
  }

  const speedProfiles = typeof WeakMap === 'function' ? new WeakMap() : null;

  // Plan a smooth speed profile once per route. Curvature sets a lateral-accel
  // limit through the 20 m fillets, then a backward pass creates the braking
  // ramp needed to arrive at each turn already slowed. The profile also ramps
  // to zero at the stand stop so the aircraft parks without an abrupt stop.
  function speedProfile(route) {
    if (!route || !Array.isArray(route.points) || !route.points.length || !(Number(route.lengthM) > 0)) return null;
    if (speedProfiles && speedProfiles.has(route)) return speedProfiles.get(route);
    const lengthM = Number(route.lengthM);
    const n = Math.max(1, Math.ceil(lengthM / TAXI_SPEED_PROFILE_STEP_M));
    const ds = lengthM / n;
    const taxiMps = TAXI_SPEED_KT * KT_TO_MPS;
    const fastKt = Number(route.runwaySpeedKt);
    const fast = isFinite(fastKt) && fastKt > TAXI_SPEED_KT;
    const runwayMps = fast ? fastKt * KT_TO_MPS : taxiMps;
    const exitD = fast && isFinite(Number(route.exitDistanceM)) ? Number(route.exitDistanceM) : 0;
    const speedMps = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const d = i * ds;
      const back = Math.max(0, d - 2);
      const fwd = Math.min(lengthM, d + 2);
      const span = fwd - back;
      const th0 = sampleTangentRad(route, back, 1);
      const th1 = sampleTangentRad(route, fwd, 1);
      const kappa = span > 1e-3 ? Math.abs(angleDiffRad(th1, th0)) / span : 0;
      // Long runway distances after landing can use a higher runway taxi speed,
      // then the backward braking pass slows the aircraft before the exit turn.
      let limit = fast && d <= exitD + 1 ? runwayMps : taxiMps;
      if (kappa > 0.003) limit = Math.min(limit, Math.sqrt(TAXI_TURN_LAT_ACCEL_MPS2 / kappa));
      speedMps[i] = Math.max(2 * KT_TO_MPS, limit);
    }
    speedMps[n] = 0;
    for (let i = n - 1; i >= 0; i--) {
      const allowed = Math.sqrt(speedMps[i + 1] * speedMps[i + 1] + 2 * TAXI_BRAKE_MPS2 * ds);
      if (allowed < speedMps[i]) speedMps[i] = allowed;
    }
    const profile = { n: n, ds: ds, lengthM: lengthM, speedMps: speedMps };
    if (speedProfiles) speedProfiles.set(route, profile);
    return profile;
  }

  function targetSpeedKt(route, distanceM) {
    const profile = speedProfile(route);
    if (!profile) return TAXI_SPEED_KT;
    const d = clamp(Number(distanceM) || 0, 0, profile.lengthM);
    const f = d / profile.ds;
    const i = Math.min(profile.n - 1, Math.floor(f));
    const t = clamp(f - i, 0, 1);
    const mps = profile.speedMps[i] + (profile.speedMps[i + 1] - profile.speedMps[i]) * t;
    return mps * MPS_TO_KT;
  }

  function stepTaxiSpeed(speedKt, targetKt, dt) {
    const s = Math.max(0, Number(dt) || 0);
    const speed = Math.max(0, Number(speedKt) || 0);
    const target = Math.max(0, Number(targetKt) || 0);
    const accelKtPerS = TAXI_ACCEL_MPS2 * MPS_TO_KT;
    const brakeKtPerS = TAXI_BRAKE_MPS2 * MPS_TO_KT;
    return Math.max(0, speed + clamp(target - speed, -brakeKtPerS * s, accelKtPerS * s));
  }

  function stepTaxiHeading(headingDeg, targetDeg, yawRateDps, dt) {
    const s = Math.max(0, Number(dt) || 0);
    const hdg = Number.isFinite(headingDeg) ? headingDeg : 0;
    const rate = Number.isFinite(yawRateDps) ? yawRateDps : 0;
    const err = angleDiffDeg(Number(targetDeg) || 0, hdg);
    const rateCmd = clamp(err * 3.5, -TAXI_MAX_YAW_RATE_DPS, TAXI_MAX_YAW_RATE_DPS);
    const nextRate = clamp(rate + clamp(rateCmd - rate, -TAXI_MAX_YAW_ACCEL_DPS2 * s, TAXI_MAX_YAW_ACCEL_DPS2 * s),
      -TAXI_MAX_YAW_RATE_DPS, TAXI_MAX_YAW_RATE_DPS);
    const turn = nextRate * s;
    const applied = Math.abs(turn) > Math.abs(err) ? err : turn;
    return { hdg: mod(hdg + applied, 360), yawRate: nextRate };
  }

  const api = {
    TAXI_SPEED_KT: TAXI_SPEED_KT,
    RUNWAY_SPEED_KT: RUNWAY_SPEED_KT,
    RUNWAY_SPEED_MIN_DISTANCE_M: RUNWAY_SPEED_MIN_DISTANCE_M,
    RUNWAY_HALF_WIDTH_M: RUNWAY_HALF_WIDTH_M,
    R_PARALLEL_C: R_PARALLEL_C,
    CROSSING_A: CROSSING_A,
    TAXILANE_C: TAXILANE_C,
    STAND_STOP_C: STAND_STOP_C,
    DEFAULT_FILLET_RADIUS_M: DEFAULT_FILLET_RADIUS_M,
    TAXI_ACCEL_MPS2: TAXI_ACCEL_MPS2,
    TAXI_BRAKE_MPS2: TAXI_BRAKE_MPS2,
    TAXI_TURN_LAT_ACCEL_MPS2: TAXI_TURN_LAT_ACCEL_MPS2,
    TAXI_MAX_YAW_RATE_DPS: TAXI_MAX_YAW_RATE_DPS,
    TAXI_MAX_YAW_ACCEL_DPS2: TAXI_MAX_YAW_ACCEL_DPS2,
    STANDS: STANDS,
    EXITS: EXITS,
    runwayToChart: runwayToChart,
    chooseExit: chooseExit,
    pickStand: pickStand,
    buildRoute: buildRoute,
    sampleRoute: sampleRoute,
    runwayVacateDistance: runwayVacateDistance,
    targetSpeedKt: targetSpeedKt,
    stepTaxiSpeed: stepTaxiSpeed,
    stepTaxiHeading: stepTaxiHeading
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.EHEHTaxi = api;
})(typeof window !== 'undefined' ? window : globalThis);
