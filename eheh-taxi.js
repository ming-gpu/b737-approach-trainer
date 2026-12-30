/* EHEH ground taxi geometry for the 737 MAX trainer.
 * Chart coordinates are metres: A along RWY 03->21 from THR 03,
 * C right of the RWY 03 landing direction. All route geometry is static
 * and derived from the LVNL EHEH AD 2 ADC / APDC ground chart.
 */
(function (global) {
  'use strict';

  const TAXI_SPEED_KT = 25;
  const RUNWAY_HALF_WIDTH_M = 22.5;
  const R_PARALLEL_C = -158.6;
  const CROSSING_A = 2738.75;
  const TAXILANE_C = 331.0;
  const STAND_STOP_C = 388.7;
  const DEFAULT_FILLET_RADIUS_M = 20;
  const M_TO_NM = 1 / 1852;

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

  const api = {
    TAXI_SPEED_KT: TAXI_SPEED_KT,
    RUNWAY_HALF_WIDTH_M: RUNWAY_HALF_WIDTH_M,
    R_PARALLEL_C: R_PARALLEL_C,
    CROSSING_A: CROSSING_A,
    TAXILANE_C: TAXILANE_C,
    STAND_STOP_C: STAND_STOP_C,
    DEFAULT_FILLET_RADIUS_M: DEFAULT_FILLET_RADIUS_M,
    STANDS: STANDS,
    EXITS: EXITS,
    runwayToChart: runwayToChart,
    chooseExit: chooseExit,
    pickStand: pickStand,
    buildRoute: buildRoute,
    sampleRoute: sampleRoute
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.EHEHTaxi = api;
})(typeof window !== 'undefined' ? window : globalThis);
