/* Desktop-only EHEH tower view for the 737 MAX trainer.
 * Fixed camera at the LVNL ground-chart control tower (chart A 1648, C 401),
 * tracking the aircraft from a perspective airport model built offline from
 * window.EHEH_GROUND and the shared Runway geometry.
 */
(function (global) {
  'use strict';

  const DEG = Math.PI / 180;
  const FT_TO_M = 0.3048;
  const NM_TO_M = 1852;
  const DESKTOP_MQ = '(min-width: 1181px)';
  const TOWER_CHART = { a: 1648, c: 401 };
  const GROUND_ELEV_FT = 67;
  const GROUND_ELEV_M = GROUND_ELEV_FT * FT_TO_M;
  const CAB_HEIGHT_M = 38;
  const AIRCRAFT_BASE_M = 3.0;
  const NEAR_M = 1.6;
  // Telephoto lens keeps parked/abeam aircraft readable while every scene
  // object stays under one uniform perspective projection (no model scaling).
  const TELEPHOTO_FACTOR = 6.0;
  const SUN = normalize3([0.36, 0.78, 0.50]);
  const FOG_RGB = [190, 199, 203];
  const LIVERY = {
    blue: [0, 51, 153],
    blueLight: [7, 62, 160],
    harp: [255, 204, 0],
    white: [244, 247, 249],
    belly: [204, 212, 219]
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mod = (v, m) => ((v % m) + m) % m;
  const lerp = (a, b, t) => a + (b - a) * t;

  function normalize3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross3(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }

  let desktopMq = null;
  function isDesktop() {
    if (!desktopMq && typeof global.matchMedia === 'function') desktopMq = global.matchMedia(DESKTOP_MQ);
    return !!(desktopMq && desktopMq.matches);
  }

  const STROBE_PERIOD = 1.25;
  const STROBE_FLASHES = [
    { start: 0.00, duration: 0.075, peak: 1.00 },
    { start: 0.17, duration: 0.085, peak: 0.86 }
  ];

  function strobeIntensityAt(time) {
    const p = mod(Number(time) || 0, STROBE_PERIOD);
    let out = 0;
    for (const f of STROBE_FLASHES) {
      if (p < f.start || p > f.start + f.duration) continue;
      const u = (p - f.start) / f.duration;
      const edge = 0.22;
      const shape = u < edge ? u / edge : (u > 1 - edge ? (1 - u) / edge : 1);
      out = Math.max(out, f.peak * shape);
    }
    return clamp(out, 0, 1);
  }

  function createSurface(name, canvasId, opts) {
    const o = opts || {};
    return {
      name, canvasId, panelId: o.panelId || null,
      desktopOnly: !!o.desktopOnly, mobileOnly: !!o.mobileOnly,
      telemetry: !!o.telemetry,
      initialized: false, active: false, canvas: null, ctx: null, els: null,
      cssW: 0, cssH: 0, dpr: 1, lastSig: '', frame: null, drawCount: 0, domCache: {}
    };
  }
  const desktopSurface = createSurface('desktop', 'towerCanvas', {
    panelId: 'towerPanel', desktopOnly: true, telemetry: true
  });
  const mobileSurface = createSurface('mobile', 'mobileTowerCanvas', {
    panelId: 'mobileTowerPanel', mobileOnly: true
  });
  const worldCache = { geo: null, ground: null, world: null, version: 0 };

  /* ------------------------------------------------------------------------
     Static airport world (reuses Runway.buildGroundLayout and EHEH_GROUND)
     ------------------------------------------------------------------------ */
  function shapeMetrics(points) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    return { cx, cz, radius };
  }

  function buildWorld(geo) {
    const G = global.EHEH_GROUND;
    const Runway = global.Runway;
    const layout = Runway && typeof Runway.buildGroundLayout === 'function' ? Runway.buildGroundLayout(geo) : null;
    const chartToRunway = Runway && typeof Runway.chartToRunway === 'function'
      ? (a, c) => Runway.chartToRunway(geo, a, c)
      : (a, c) => geo.chartToRunway(a, c);

    let towerAlongM = null, towerCrossM = null, tower = null;
    if (layout && layout.tower) {
      tower = layout.tower;
      towerAlongM = Number.isFinite(tower.centerAlongM) ? tower.centerAlongM : tower.along * NM_TO_M;
      towerCrossM = Number.isFinite(tower.centerCrossM) ? tower.centerCrossM : tower.cross * NM_TO_M;
    }
    if (!Number.isFinite(towerAlongM) || !Number.isFinite(towerCrossM)) {
      const tq = chartToRunway(TOWER_CHART.a, TOWER_CHART.c);
      towerAlongM = tq.alongM;
      towerCrossM = tq.crossM;
    }

    const toLocal = (alongM, crossM) => [alongM - towerAlongM, 0, crossM - towerCrossM];
    const convertChartFlat = (flat) => {
      const out = [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        const q = chartToRunway(Number(flat[i]), Number(flat[i + 1]));
        if (!Number.isFinite(q.alongM) || !Number.isFinite(q.crossM)) continue;
        const x = q.alongM - towerAlongM, z = q.crossM - towerCrossM;
        out.push([x, 0, z]);
      }
      return out;
    };
    const convertNmPts = (pts) => {
      const out = [];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const x = Number(pts[i]) * NM_TO_M - towerAlongM;
        const z = Number(pts[i + 1]) * NM_TO_M - towerCrossM;
        if (Number.isFinite(x) && Number.isFinite(z)) out.push([x, 0, z]);
      }
      return out;
    };

    const pavement = [];
    // Runway pavement is not part of the chart pavement polygons; build it from
    // the shared runway geometry rectangle in chart coordinates.
    const runwayChart = [
      [0, -22.5], [3000, -22.5], [3000, 22.5], [0, 22.5]
    ];
    const runwayPoly = runwayChart.map(([a, c]) => {
      const q = chartToRunway(a, c);
      return [q.alongM - towerAlongM, 0, q.crossM - towerCrossM];
    });
    const shoulderChart = [
      [-30, -27.5], [3030, -27.5], [3030, 27.5], [-30, 27.5]
    ];
    const shoulderPoly = shoulderChart.map(([a, c]) => {
      const q = chartToRunway(a, c);
      return [q.alongM - towerAlongM, 0, q.crossM - towerCrossM];
    });
    // Subdivide long runway/shoulder strips so distance fog follows depth.
    const runwaySegments = [];
    const shoulderSegments = [];
    const RUNWAY_SEGMENTS = 14;
    for (let i = 0; i < RUNWAY_SEGMENTS; i++) {
      const a0 = 3000 * i / RUNWAY_SEGMENTS, a1 = 3000 * (i + 1) / RUNWAY_SEGMENTS;
      const rv = [[a0, -22.5], [a1, -22.5], [a1, 22.5], [a0, 22.5]].map(([a, c]) => {
        const q = chartToRunway(a, c);
        return [q.alongM - towerAlongM, 0, q.crossM - towerCrossM];
      });
      runwaySegments.push({ verts: rv, ...shapeMetrics(rv) });
      const s0 = -30 + 3060 * i / RUNWAY_SEGMENTS, s1 = -30 + 3060 * (i + 1) / RUNWAY_SEGMENTS;
      const sv = [[s0, -27.5], [s1, -27.5], [s1, 27.5], [s0, 27.5]].map(([a, c]) => {
        const q = chartToRunway(a, c);
        return [q.alongM - towerAlongM, 0, q.crossM - towerCrossM];
      });
      shoulderSegments.push({ verts: sv, ...shapeMetrics(sv) });
    }

    if (layout && Array.isArray(layout.pavement)) {
      layout.pavement.forEach((p, idx) => {
        const verts = convertNmPts(p.pts);
        if (verts.length < 3) return;
        const m = shapeMetrics(verts);
        pavement.push({
          verts, ...m,
          color: idx % 3 === 0 ? [93, 104, 110] : idx % 3 === 1 ? [87, 98, 104] : [98, 109, 115],
          isRunway: false
        });
      });
    }

    const markings = [];
    if (G && Array.isArray(G.markings)) {
      G.markings.forEach((flat) => {
        if (!Array.isArray(flat) || flat.length < 6) return;
        const verts = convertChartFlat(flat);
        if (verts.length < 3) return;
        markings.push({ verts, ...shapeMetrics(verts) });
      });
    }

    const lines = [];
    if (layout && Array.isArray(layout.lines)) {
      layout.lines.forEach((line) => {
        const verts = convertNmPts(line.pts);
        if (verts.length < 2) return;
        const style = line.style === 1 ? 1 : 0;
        lines.push({ verts, style, ...shapeMetrics(verts) });
      });
    }

    const buildings = [];
    if (layout && Array.isArray(layout.buildings)) {
      const towerFoot = toLocal(towerAlongM, towerCrossM);
      const pointInPoly = (x, z, pts) => {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const xi = pts[i][0], zi = pts[i][2], xj = pts[j][0], zj = pts[j][2];
          if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
        }
        return inside;
      };
      layout.buildings.forEach((b) => {
        const pts = convertNmPts(b.pts);
        if (pts.length < 3) return;
        const m = shapeMetrics(pts);
        // Skip a footprint that contains the tower camera or hugs it.
        if (Math.hypot(m.cx - towerFoot[0], m.cz - towerFoot[2]) < 22 ||
            pointInPoly(towerFoot[0], towerFoot[2], pts)) return;
        const eaveM = Number.isFinite(b.hM) ? b.hM : (Number(b.eaveFt) || 12) * FT_TO_M;
        const ridgeM = Number.isFinite(b.ridgeM) ? b.ridgeM : 0;
        let area2 = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          area2 += p[0] * q[2] - q[0] * p[2];
        }
        const ccw = area2 > 0;
        const edges = [];
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          const ex = q[0] - p[0], ez = q[2] - p[2];
          const len = Math.hypot(ex, ez);
          if (len < 0.4) continue;
          let nx = ez / len, nz = -ex / len;
          if (!ccw) { nx = -nx; nz = -nz; }
          edges.push({ a: p, b: q, nx, nz });
        }
        buildings.push({
          pts, edges, eaveM, ridgeM, ...m,
          wall: Array.isArray(b.wallColor) ? b.wallColor.slice(0, 3) : [168, 166, 154],
          roof: Array.isArray(b.roofColor) ? b.roofColor.slice(0, 3) : [126, 134, 138]
        });
      });
    }

    // Runway centreline and edge accents in active-runway local coordinates.
    const startRun = chartToRunway(60, 0);
    const endRun = chartToRunway(2940, 0);
    const centerA = [startRun.alongM - towerAlongM, 0, startRun.crossM - towerCrossM];
    const centerB = [endRun.alongM - towerAlongM, 0, endRun.crossM - towerCrossM];
    const edgeL = chartToRunway(60, -21.5), edgeL2 = chartToRunway(2940, -21.5);
    const edgeR = chartToRunway(60, 21.5), edgeR2 = chartToRunway(2940, 21.5);
    const runwayEdges = [
      [[edgeL.alongM - towerAlongM, 0, edgeL.crossM - towerCrossM], [edgeL2.alongM - towerAlongM, 0, edgeL2.crossM - towerCrossM]],
      [[edgeR.alongM - towerAlongM, 0, edgeR.crossM - towerCrossM], [edgeR2.alongM - towerAlongM, 0, edgeR2.crossM - towerCrossM]]
    ];

    return {
      geo, ground: G, tower,
      towerAlongM, towerCrossM, towerChart: TOWER_CHART,
      shoulderPoly, runwayPoly, runwaySegments, shoulderSegments, pavement, markings, lines, buildings,
      centerline: [centerA, centerB], runwayEdges
    };
  }

  /* ------------------------------------------------------------------------
     737 MAX 8 model: shaded 3D fuselage, wings, tail, engines and gear
     ------------------------------------------------------------------------ */
  function addFace(faces, verts, color, hint, kind) {
    const a = verts[0], b = verts[1], c = verts[2];
    let n = cross3(sub3(b, a), sub3(c, a));
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-8)) return;
    n = [n[0] / l, n[1] / l, n[2] / l];
    if (hint) {
      const cx = verts.reduce((s, p) => s + p[0], 0) / verts.length;
      const cy = verts.reduce((s, p) => s + p[1], 0) / verts.length;
      const cz = verts.reduce((s, p) => s + p[2], 0) / verts.length;
      if (n[0] * (cx - hint[0]) + n[1] * (cy - hint[1]) + n[2] * (cz - hint[2]) < 0) n = [-n[0], -n[1], -n[2]];
    }
    faces.push({ v: verts, n, c: color, kind: kind || 'body' });
  }

  function addRingBody(faces, rings, segments, colorFn, kind, hintOffset) {
    for (let r = 0; r < rings.length - 1; r++) {
      const a = rings[r], b = rings[r + 1];
      const hint = [(a.x + b.x) / 2, ((a.y || 0) + (b.y || 0)) / 2, hintOffset ? hintOffset(a, b) : 0];
      for (let s = 0; s < segments; s++) {
        const t0 = (s / segments) * Math.PI * 2;
        const t1 = ((s + 1) / segments) * Math.PI * 2;
        const p0 = [a.x, a.y + Math.cos(t0) * a.r, a.z + Math.sin(t0) * a.r];
        const p1 = [b.x, b.y + Math.cos(t0) * b.r, b.z + Math.sin(t0) * b.r];
        const p2 = [b.x, b.y + Math.cos(t1) * b.r, b.z + Math.sin(t1) * b.r];
        const p3 = [a.x, a.y + Math.cos(t1) * a.r, a.z + Math.sin(t1) * a.r];
        addFace(faces, [p0, p1, p2, p3], colorFn(s, r, (Math.cos(t0) + Math.cos(t1)) / 2), hint, kind);
      }
    }
  }

  function addExtrudedPlanform(faces, top, thicknessRoot, thicknessTip, color, kind, maxSpan) {
    const n = top.length;
    const bottom = top.map((p) => {
      const f = Math.min(1, Math.abs(p[2]) / maxSpan);
      const th = lerp(thicknessRoot, thicknessTip, f);
      return [p[0], p[1] - th, p[2]];
    });
    const all = top.concat(bottom);
    const center = [
      all.reduce((s, p) => s + p[0], 0) / all.length,
      all.reduce((s, p) => s + p[1], 0) / all.length,
      all.reduce((s, p) => s + p[2], 0) / all.length
    ];
    addFace(faces, top.slice(), color, center, kind);
    addFace(faces, bottom.slice(), color, center, kind);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      addFace(faces, [top[i], top[j], bottom[j], bottom[i]], color, center, kind);
    }
  }

  function addFlatPrism(faces, poly, thicknessVec, color, kind) {
    const back = poly.map((p) => [p[0] + thicknessVec[0], p[1] + thicknessVec[1], p[2] + thicknessVec[2]]);
    const all = poly.concat(back);
    const center = [
      all.reduce((s, p) => s + p[0], 0) / all.length,
      all.reduce((s, p) => s + p[1], 0) / all.length,
      all.reduce((s, p) => s + p[2], 0) / all.length
    ];
    addFace(faces, poly.slice(), color, center, kind);
    addFace(faces, back.slice(), color, center, kind);
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      addFace(faces, [poly[i], poly[j], back[j], back[i]], color, center, kind);
    }
  }

  function addBox(faces, cx, cy, cz, sx, sy, sz, color, kind) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const c = [cx, cy, cz];
    const v = [
      [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
      [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]
    ];
    const quads = [
      [0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4],
      [2, 3, 7, 6], [1, 2, 6, 5], [0, 3, 7, 4]
    ];
    quads.forEach((q) => addFace(faces, q.map((i) => v[i]), color, c, kind));
  }

  function addWheelZ(faces, cx, cy, cz, radius, halfW, color, kind) {
    const seg = 8;
    const rings = [
      { x: cz - halfW, r: radius }, { x: cz + halfW, r: radius }
    ];
    // Reuse the ring body builder along Z by swapping x/z in a temporary local frame would complicate normals;
    // build the wheel cylinder explicitly.
    const circle = (z) => {
      const pts = [];
      for (let s = 0; s < seg; s++) {
        const t = (s / seg) * Math.PI * 2;
        pts.push([cx + Math.cos(t) * radius, cy + Math.sin(t) * radius, z]);
      }
      return pts;
    };
    const c0 = circle(cz - halfW), c1 = circle(cz + halfW);
    const center = [cx, cy, cz];
    for (let s = 0; s < seg; s++) {
      const j = (s + 1) % seg;
      addFace(faces, [c0[s], c1[s], c1[j], c0[j]], color, center, kind);
    }
    addFace(faces, c0.slice(), color, center, kind);
    addFace(faces, c1.slice(), color, center, kind);
  }

  let MODEL_CACHE = null;
  function buildModel() {
    if (MODEL_CACHE) return MODEL_CACHE;
    const faces = [];

    // Fuselage: 39.5 m long, 3.76 m diameter (narrow-body), smooth upswept tail cone.
    const rings = [
      { x: -19.75, y: 1.05, r: 0.12, z: 0 },
      { x: -19.30, y: 0.95, r: 0.42, z: 0 },
      { x: -18.30, y: 0.78, r: 0.95, z: 0 },
      { x: -16.60, y: 0.48, r: 1.55, z: 0 },
      { x: -14.50, y: 0.16, r: 1.83, z: 0 },
      { x: -12.20, y: 0.00, r: 1.88, z: 0 },
      { x: 11.00, y: 0.00, r: 1.88, z: 0 },
      { x: 13.20, y: -0.02, r: 1.88, z: 0 },
      { x: 15.00, y: -0.04, r: 1.82, z: 0 },
      { x: 16.40, y: -0.06, r: 1.68, z: 0 },
      { x: 17.50, y: -0.08, r: 1.46, z: 0 },
      { x: 18.45, y: -0.10, r: 1.16, z: 0 },
      { x: 19.15, y: -0.12, r: 0.78, z: 0 },
      { x: 19.55, y: -0.14, r: 0.40, z: 0 },
      { x: 19.75, y: -0.15, r: 0.10, z: 0 }
    ];
    const SEG = 14;
    addRingBody(faces, rings, SEG, (s, r, avgCos) => {
      if (avgCos < -0.68) return LIVERY.belly;
      if (avgCos < -0.30) return LIVERY.belly;
      return LIVERY.white;
    }, 'body');
    // Nose radome cap and dark APU exhaust.
    const noseRing = rings[rings.length - 1], tailRing = rings[0];
    const cap = (ring, xOff, color, sign) => {
      const pts = [];
      for (let s = 0; s < SEG; s++) {
        const t = (s / SEG) * Math.PI * 2;
        pts.push([ring.x + xOff, ring.y + Math.cos(t) * ring.r, ring.z + Math.sin(t) * ring.r]);
      }
      addFace(faces, pts, color, [ring.x - sign * 2, ring.y, ring.z], 'body');
    };
    cap(noseRing, 0.02, [118, 132, 143], 1);
    cap(tailRing, -0.02, [30, 36, 42], -1);

    function interpRing(x) {
      for (let i = 0; i < rings.length - 1; i++) {
        const a = rings[i], b = rings[i + 1];
        if (x >= a.x && x <= b.x) {
          const t = (x - a.x) / Math.max(1e-6, b.x - a.x);
          return { y: lerp(a.y, b.y, t), r: lerp(a.r, b.r, t) };
        }
      }
      return { y: 0, r: 1.88 };
    }
    function surfacePoint(x, theta) {
      const q = interpRing(x);
      const rr = q.r + 0.025;
      return [x, q.y + Math.cos(theta) * rr, Math.sin(theta) * rr];
    }
    // Dark cockpit window band wrapping both upper sides of the nose.
    for (const side of [1, -1]) {
      const panes = [
        [16.35, 17.35, 53, 82],
        [17.48, 18.55, 47, 76]
      ];
      for (const [x0, x1, d0, d1] of panes) {
        const t0 = d0 * DEG * side, t1 = d1 * DEG * side;
        const verts = [surfacePoint(x0, t0), surfacePoint(x1, t0), surfacePoint(x1, t1), surfacePoint(x0, t1)];
        addFace(faces, verts, [24, 38, 52], [(x0 + x1) / 2, 0, 0], 'body');
      }
    }
    // Upper front windshield panes visible from the elevated tower.
    for (const [d0, d1] of [[-38, -14], [-13, 13], [14, 38]]) {
      const t0 = d0 * DEG, t1 = d1 * DEG;
      const verts = [surfacePoint(16.15, t0), surfacePoint(18.05, t0), surfacePoint(18.15, t1), surfacePoint(16.20, t1)];
      addFace(faces, verts, [23, 36, 50], [17.1, 0, 0], 'body');
    }
    // Subtle passenger-window line along both upper sides.
    for (const side of [1, -1]) {
      const t0 = 77 * DEG * side, t1 = 83 * DEG * side;
      const verts = [surfacePoint(-10.2, t0), surfacePoint(10.8, t0), surfacePoint(10.8, t1), surfacePoint(-10.2, t1)];
      addFace(faces, verts, [112, 134, 151], [0, 0, 0], 'body');
    }

    // Wings: 35.9 m span, 25 deg sweep, dihedral, distinct MAX AT winglets.
    for (const side of [1, -1]) {
      const spanTip = 17.95 * side;
      const wingTop = [
        [3.35, -0.96, 1.76 * side],
        [-4.55, 0.62, spanTip],
        [-7.45, 0.62, spanTip],
        [-4.20, -0.96, 1.76 * side]
      ];
      addExtrudedPlanform(faces, wingTop, 0.40, 0.11, [194, 203, 211], 'wing', 17.95);
      // Upper swept winglet.
      const winglet = [
        [-4.70, 0.60, 17.98 * side],
        [-7.45, 0.60, 17.98 * side],
        [-8.25, 3.05, 17.98 * side],
        [-6.98, 3.68, 17.98 * side]
      ];
      addFlatPrism(faces, winglet, [0, 0, 0.13 * side], LIVERY.blue, 'wing');
      // Split-scimitar lower winglet strake.
      const strake = [
        [-6.25, 0.54, 17.98 * side],
        [-7.45, 0.54, 17.98 * side],
        [-7.72, -0.48, 17.98 * side],
        [-6.78, -0.12, 17.98 * side]
      ];
      addFlatPrism(faces, strake, [0, 0, 0.11 * side], LIVERY.blueLight, 'wing');
      // Horizontal stabiliser near tailcone.
      const hTail = [
        [-15.10, 1.48, 0.88 * side],
        [-18.20, 1.92, 6.85 * side],
        [-19.62, 1.92, 6.85 * side],
        [-19.05, 1.48, 0.88 * side]
      ];
      addExtrudedPlanform(faces, hTail, 0.18, 0.07, [186, 196, 204], 'tail', 6.85);
    }

    // Vertical fin + dorsal fillet.
    const fin = [
      [-13.10, 1.45, -0.20], [-19.10, 1.72, -0.20],
      [-20.15, 9.18, -0.20], [-17.35, 9.18, -0.20]
    ];
    addFlatPrism(faces, fin, [0, 0, 0.40], LIVERY.blue, 'tail');
    const dorsal = [
      [-10.70, 1.83, -0.22], [-12.75, 4.35, -0.22],
      [-15.35, 4.45, -0.22], [-14.95, 1.24, -0.22]
    ];
    addFlatPrism(faces, dorsal, [0, 0, 0.44], [232, 237, 241], 'tail');

    // Bold gold Ryanair harp emblem on both sides of the deep-blue vertical fin.
    const harpPieces = [
      [[-18.95, 3.00], [-16.05, 3.00], [-16.25, 3.45], [-18.75, 3.45]],
      [[-18.65, 3.45], [-18.15, 3.45], [-17.55, 7.05], [-18.05, 7.25]],
      [[-16.70, 3.45], [-16.25, 3.45], [-17.28, 7.55], [-17.78, 7.55]],
      [[-17.28, 7.30], [-17.82, 7.72], [-18.38, 8.28], [-18.82, 8.55],
       [-18.38, 8.62], [-17.95, 8.38], [-17.48, 7.92], [-17.12, 7.55]],
      [[-18.35, 3.45], [-17.62, 3.45], [-17.82, 5.25]]
    ];
    for (const sideZ of [-0.22, 0.22]) {
      for (const poly of harpPieces) {
        const verts = poly.map(([x, y]) => [x, y, sideZ]);
        addFace(faces, verts, LIVERY.harp, [-17.8, 4.8, 0], 'emblem');
      }
    }

    // Two CFM LEAP-1B nacelles under the wing with dark inlet/exhaust.
    for (const side of [1, -1]) {
      const zc = 5.85 * side, yc = -1.80;
      const nacelle = [
        { x: 4.55, y: yc, r: 0.94, z: zc },
        { x: 4.15, y: yc, r: 1.08, z: zc },
        { x: 2.20, y: yc, r: 1.10, z: zc },
        { x: 0.00, y: yc, r: 1.06, z: zc },
        { x: -1.10, y: yc, r: 0.85, z: zc },
        { x: -1.75, y: yc, r: 0.48, z: zc }
      ];
      addRingBody(faces, nacelle, 12, (s, r) => (r >= 4 ? LIVERY.blueLight : LIVERY.blue), 'engine', (a, b) => (a.z + b.z) / 2);
      const disk = (ring, xOff, radius, color, sign) => {
        const pts = [];
        for (let s = 0; s < 12; s++) {
          const t = (s / 12) * Math.PI * 2;
          pts.push([ring.x + xOff, ring.y + Math.cos(t) * radius, ring.z + Math.sin(t) * radius]);
        }
        addFace(faces, pts, color, [ring.x - sign * 1.5, ring.y, ring.z], 'engine');
      };
      disk(nacelle[0], 0.05, 0.78, [16, 21, 26], 1);
      disk(nacelle[nacelle.length - 1], -0.04, 0.36, [26, 31, 36], -1);
      // Short pylon from wing lower surface to nacelle.
      addBox(faces, 0.65, -0.72, zc, 2.9, 0.34, 0.36, [160, 172, 182], 'engine');
    }

    // Landing gear faces (drawn only when gear is down); wheels touch y = -3.0 m.
    const gear = [];
    addBox(gear, 13.0, -2.20, 0, 0.14, 0.92, 0.14, [176, 187, 196], 'gear');
    addWheelZ(gear, 13.0, -2.65, 0, 0.35, 0.40, [32, 36, 41], 'gear');
    for (const side of [1, -1]) {
      addBox(gear, -0.75, -1.62, 3.02 * side, 0.20, 1.56, 0.20, [176, 187, 196], 'gear');
      addWheelZ(gear, -0.75, -2.40, 3.05 * side, 0.60, 0.32, [32, 36, 41], 'gear');
    }

    MODEL_CACHE = { faces, gear };
    return MODEL_CACHE;
  }

  const SHADOW_SHAPES = (() => {
    const shapes = [];
    const addPoly = (pts) => {
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      shapes.push(area >= 0 ? pts : pts.slice().reverse());
    };
    const fus = [];
    for (let i = 0; i < 14; i++) {
      const t = (i / 14) * Math.PI * 2;
      fus.push([Math.cos(t) * 19.75, Math.sin(t) * 1.9]);
    }
    addPoly(fus);
    for (const side of [1, -1]) {
      addPoly([[3.35, 1.76 * side], [-4.20, 1.76 * side], [-7.45, 17.95 * side], [-4.55, 17.95 * side]]);
      addPoly([[-15.10, 0.88 * side], [-19.05, 0.88 * side], [-19.62, 6.85 * side], [-18.20, 6.85 * side]]);
      addPoly([[4.55, (5.85 - 1.1) * side], [4.55, (5.85 + 1.1) * side], [-1.75, (5.85 + 0.9) * side], [-1.75, (5.85 - 0.9) * side]]);
    }
    return shapes;
  })();

  /* ------------------------------------------------------------------------
     Camera, projection and drawing
     ------------------------------------------------------------------------ */
  const MODEL_EXTENT_POINTS = [
    [19.75, -0.15, 0], [-19.75, 1.05, 0], [-17.35, 9.18, 0], [-20.15, 9.18, 0], [-12.75, 4.35, 0],
    [0, 1.88, 0], [3.35, -0.96, 1.76], [-4.55, 0.62, 17.95], [-7.45, 0.62, 17.95], [-6.98, 3.68, 17.95], [-7.72, -0.48, 17.95],
    [3.35, -0.96, -1.76], [-4.55, 0.62, -17.95], [-7.45, 0.62, -17.95], [-6.98, 3.68, -17.95], [-7.72, -0.48, -17.95],
    [-18.20, 1.92, 6.85], [-19.62, 1.92, 6.85], [-18.20, 1.92, -6.85], [-19.62, 1.92, -6.85],
    [4.55, -2.88, 5.85], [4.55, -2.88, -5.85], [-1.75, -2.68, 5.85], [-1.75, -2.68, -5.85],
    [13.0, -3.0, 0], [-0.75, -3.0, 3.37], [-0.75, -3.0, -3.37]
  ];

  function computeFrame(input, world, surface) {
    const geo = input.geometry;
    const rw = geo.toRunway(Number(input.x) || 0, Number(input.y) || 0);
    const alongM = rw.alongNm * NM_TO_M;
    const crossM = rw.crossNm * NM_TO_M;
    const acX = alongM - world.towerAlongM;
    const acZ = crossM - world.towerCrossM;
    const altFt = Number(input.altFt) || 0;
    const altM = altFt * FT_TO_M;
    const onGround = !!input.onGround;
    let D = Math.hypot(acX, acZ);
    let dirX = 1, dirZ = 0;
    if (D > 1e-4) { dirX = acX / D; dirZ = acZ / D; } else D = 0.001;

    const cssW = surface.cssW, cssH = surface.cssH;
    const cy = cssH / 2;

    // Surface elevation comes from the shared runway geometry; the airport
    // scenery is drawn on the 67 ft chart datum, so keep surfaceY local to it.
    const surfaceFt = typeof geo.surfaceElevFt === 'function' ? geo.surfaceElevFt(rw.alongNm) : GROUND_ELEV_FT;
    const surfaceM = surfaceFt * FT_TO_M;
    const surfaceY = surfaceM - GROUND_ELEV_M;
    const heightAboveGround = onGround ? 0 : Math.max(0, altM - surfaceM);

    // Shared weather optics (same visibility/cloud model as the cockpit window).
    const weatherWx = input.weather || null;
    const RunwayMod = global.Runway;
    const towerHeightFt = CAB_HEIGHT_M / FT_TO_M;
    let optics;
    if (RunwayMod && typeof RunwayMod.createOpticsModel === 'function') {
      optics = RunwayMod.createOpticsModel(weatherWx, towerHeightFt);
    } else {
      const visRaw = weatherWx ? Number(weatherWx.visibilityM) : NaN;
      const vis = isFinite(visRaw) && visRaw > 0 ? clamp(visRaw, 300, 80000) : 80000;
      const ceilRaw = weatherWx ? Number(weatherWx.ceilingFt) : NaN;
      const ceil = isFinite(ceilRaw) && ceilRaw > 0 ? ceilRaw : Infinity;
      optics = {
        visibilityM: vis, ceilingFt: ceil,
        transmission: (d, light) => Math.exp(-Math.hypot(Math.max(0, Number(d) || 0), CAB_HEIGHT_M) * (light ? 1.85 : 2.85) / vis),
        slant: (d) => Math.hypot(Math.max(0, Number(d) || 0), CAB_HEIGHT_M)
      };
    }
    const visibilityM = optics.visibilityM;
    const ceilingFt = optics.ceilingFt;
    const aircraftRaFt = Math.max(0, heightAboveGround / FT_TO_M);
    let cloudObsc = 0;
    if (weatherWx && Number.isFinite(ceilingFt) && aircraftRaFt > ceilingFt &&
        RunwayMod && typeof RunwayMod.weatherOptics === 'function') {
      const wo = RunwayMod.weatherOptics(weatherWx, aircraftRaFt, D, {});
      cloudObsc = clamp(Number(wo.cloudObsc) || 0, 0, 1);
    }
    const cloudTransmission = clamp(1 - cloudObsc, 0, 1);
    const aircraftTransmission = clamp(optics.transmission(D, false) * cloudTransmission, 0, 1);
    const lightTransmission = clamp(optics.transmission(D, true) * cloudTransmission, 0, 1);
    const sceneFog = clamp(1 - optics.transmission(1400, false), 0, 0.88);

    // Heading in active-runway true frame (mag + variation, relative to inbound true).
    const varDeg = Number(geo.varDeg) || 3;
    const inboundTrue = Number(geo.inboundTrueDeg) || 0;
    const hdgMag = Number(input.hdgMag) || 0;
    const delta = mod(hdgMag + varDeg - inboundTrue + 540, 360) - 180;
    const deltaRad = delta * DEG;
    const pitchA = clamp(Number(input.pitchDeg) || 0, -22, 32) * DEG;
    const rollA = clamp(Number(input.rollDeg) || 0, -65, 65) * DEG;
    const hf = [Math.cos(deltaRad), Math.sin(deltaRad)];
    const acF = [hf[0] * Math.cos(pitchA), Math.sin(pitchA), hf[1] * Math.cos(pitchA)];
    const r0 = [-hf[1], 0, hf[0]];
    const u0 = cross3(r0, acF);
    const cr = Math.cos(rollA), sr = Math.sin(rollA);
    const acR = [r0[0] * cr - u0[0] * sr, r0[1] * cr - u0[1] * sr, r0[2] * cr - u0[2] * sr];
    const acU = [u0[0] * cr + r0[0] * sr, u0[1] * cr + r0[1] * sr, u0[2] * cr + r0[2] * sr];

    function makeCamera(f, pitch, originY) {
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const R = [-dirZ, 0, dirX];
      const F = [dirX * cp, sp, dirZ * cp];
      const U = [-dirX * sp, cp, -dirZ * sp];
      const camY = CAB_HEIGHT_M;
      function toCam(wx, wy, wz) {
        const rx = wx, ry = wy - camY, rz = wz;
        return [
          rx * R[0] + rz * R[2],
          rx * U[0] + ry * U[1] + rz * U[2],
          rx * F[0] + ry * F[1] + rz * F[2]
        ];
      }
      function camToScreen(c) {
        return [cssW / 2 + f * c[0] / c[2], cy - f * c[1] / c[2]];
      }
      function project(wx, wy, wz) {
        const c = toCam(wx, wy, wz);
        if (c[2] <= NEAR_M) return null;
        return camToScreen(c);
      }
      function toWorld(lx, ly, lz, scale) {
        return [
          acX + (acF[0] * lx + acU[0] * ly + acR[0] * lz) * scale,
          originY + (acF[1] * lx + acU[1] * ly + acR[1] * lz) * scale,
          acZ + (acF[2] * lx + acU[2] * ly + acR[2] * lz) * scale
        ];
      }
      return { f, pitch, F, R, U, camY, toCam, camToScreen, project, toWorld, originY };
    }

    function fitCamera(upExt, downExt, originY) {
      const baseF = cssH * TELEPHOTO_FACTOR;
      const alphaG = Math.atan2(surfaceY - CAB_HEIGHT_M, D);
      const alphaA = Math.atan2(originY - CAB_HEIGHT_M, D);
      // Reserve the projected aircraft silhouette inside the canvas margins.
      const topA = Math.min(cy - 2, 4 + Math.max(0, upExt));
      const botA = Math.max(cy + 2, cssH - 4 - Math.max(0, downExt));
      const topG = 5, botG = cssH - 5;
      const boundsAt = (f) => {
        const pMinA = alphaA - Math.atan((cy - topA) / f);
        const pMaxA = alphaA + Math.atan((botA - cy) / f);
        const pMinG = alphaG - Math.atan((cy - topG) / f);
        const pMaxG = alphaG + Math.atan((botG - cy) / f);
        return [Math.max(pMinA, pMinG), Math.min(pMaxA, pMaxG)];
      };
      let f = baseF;
      let [pMin, pMax] = boundsAt(f);
      if (pMin > pMax) {
        // Exact monotone search: widening FOV always increases the safely
        // coverable vertical angular span, including near-overhead passes.
        let lo = cssH * 0.004;
        for (let k = 0; k < 14; k++) {
          const test = boundsAt(lo);
          if (test[0] <= test[1]) break;
          lo *= 0.25;
        }
        lo = Math.max(lo, cssH * 1e-7);
        const feasibleLo = boundsAt(lo);
        if (feasibleLo[0] <= feasibleLo[1]) {
          let hi = baseF;
          for (let i = 0; i < 30; i++) {
            const mid = Math.sqrt(lo * hi);
            const b = boundsAt(mid);
            if (b[0] <= b[1]) lo = mid; else hi = mid;
          }
          f = lo;
          [pMin, pMax] = boundsAt(f);
        } else {
          // Angles approaching a full 180 degree split: keep the pitch centered.
          f = lo;
          pMin = feasibleLo[0]; pMax = feasibleLo[1];
        }
      }
      const basePitch = Math.atan((cssH * 0.33 - cy) / f);
      const pitch = pMin <= pMax ? clamp(basePitch, pMin, pMax) : (pMin + pMax) / 2;
      return { f, pitch, alphaA, alphaG, pMin, pMax };
    }

    function measureAxes(cam) {
      const pr = (p) => {
        const w = cam.toWorld(p[0], p[1], p[2], 1);
        return cam.project(w[0], w[1], w[2]);
      };
      const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0);
      const span = dist(pr([-4.85, 0.55, 17.9]), pr([-4.85, 0.55, -17.9]));
      const length = dist(pr([19.8, 0, 0]), pr([-19.9, 0.95, 0]));
      const height = dist(pr([-18.5, 7.9, 0]), pr([13.5, -3.0, 0]));
      return { span, length, height, max: Math.max(span, length, height) };
    }

    function measureExtents(cam, scale, originY) {
      const center = cam.project(acX, originY, acZ) || [cssW / 2, cy];
      let up = 0, down = 0, left = 0, right = 0;
      for (const p of MODEL_EXTENT_POINTS) {
        const w = cam.toWorld(p[0], p[1], p[2], scale);
        const s = cam.project(w[0], w[1], w[2]);
        if (!s) continue;
        if (center[1] - s[1] > up) up = center[1] - s[1];
        if (s[1] - center[1] > down) down = s[1] - center[1];
        if (center[0] - s[0] > left) left = center[0] - s[0];
        if (s[0] - center[0] > right) right = s[0] - center[0];
      }
      return { up, down, left, right };
    }

    // True uniform world scale: the aircraft geometry is never enlarged.
    // Only the shared camera focal length adapts (telephoto by default,
    // widening when required to retain both aircraft and ground).
    const originY = surfaceY + heightAboveGround + AIRCRAFT_BASE_M;
    let upExt = 8, downExt = 8;
    let fit = fitCamera(upExt, downExt, originY);
    let cam = makeCamera(fit.f, fit.pitch, originY);
    let axes = measureAxes(cam);
    let extents = measureExtents(cam, 1, originY);
    for (let iter = 0; iter < 5; iter++) {
      extents = measureExtents(cam, 1, originY);
      const settled = Math.abs(extents.up - upExt) < 0.3 && Math.abs(extents.down - downExt) < 0.3;
      upExt = extents.up;
      downExt = extents.down;
      if (settled) break;
      fit = fitCamera(upExt, downExt, originY);
      cam = makeCamera(fit.f, fit.pitch, originY);
      axes = measureAxes(cam);
    }
    fit = fitCamera(upExt, downExt, originY);
    cam = makeCamera(fit.f, fit.pitch, originY);
    axes = measureAxes(cam);
    const ground = cam.project(acX, surfaceY, acZ) || [cssW / 2, cssH * 0.75];
    const center = cam.project(acX, originY, acZ) || [cssW / 2, cy];
    const rwA = cam.project(acX + cam.R[0] * 22.5, surfaceY, acZ + cam.R[2] * 22.5);
    const rwB = cam.project(acX - cam.R[0] * 22.5, surfaceY, acZ - cam.R[2] * 22.5);
    const runwayWidthAtPointPx = rwA && rwB ? Math.hypot(rwA[0] - rwB[0], rwA[1] - rwB[1]) : 0;

    const frame = {
      cssW, cssH, f: cam.f, pitch: cam.pitch, dirX, dirZ,
      F: cam.F, R: cam.R, U: cam.U, camY: cam.camY,
      horizonY: cy + cam.f * Math.tan(cam.pitch),
      toCam: cam.toCam, camToScreen: cam.camToScreen, project: cam.project,
      world,
      acX, acZ, altFt, originY, heightAboveGround, ground, center,
      surfaceElevationFt: surfaceFt, surfaceY, onGround,
      hdgMag, deltaDeg: delta, pitchDeg: Number(input.pitchDeg) || 0,
      rollDeg: Number(input.rollDeg) || 0,
      scale: 1,
      naturalSpan: axes.span, naturalLength: axes.length, naturalExtent: axes.max,
      runwayWidthAtPointPx,
      acF, acR, acU, toWorld: cam.toWorld,
      gearDown: !!input.gearDown,
      lightsLeft: input.lightsLeft != null ? !!input.lightsLeft : !!(input.lights && input.lights.left),
      lightsRight: input.lightsRight != null ? !!input.lightsRight : !!(input.lights && input.lights.right),
      time: Number.isFinite(Number(input.time)) ? Number(input.time) : 0,
      paused: !!input.paused,
      surfaceName: surface.name,
      weather: weatherWx,
      optics,
      fogRgb: FOG_RGB,
      visibilityM,
      ceilingFt: Number.isFinite(ceilingFt) ? ceilingFt : null,
      cloudTransmission,
      aircraftTransmission,
      lightTransmission,
      sceneFog
    };
    return frame;
  }

  function clipNear(camPts) {
    const out = [];
    const n = camPts.length;
    for (let i = 0; i < n; i++) {
      const a = camPts[i], b = camPts[(i + 1) % n];
      const inA = a[2] >= NEAR_M, inB = b[2] >= NEAR_M;
      if (inA) out.push(a);
      if (inA !== inB) {
        const t = (NEAR_M - a[2]) / (b[2] - a[2]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR_M]);
      }
    }
    return out;
  }

  function clipPoly2D(pts, W, H, pad) {
    const p = pad || 24;
    if (pts.length < 3) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i];
      if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) return null;
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    if (maxX < -p || minX > W + p || maxY < -p || minY > H + p) return null;
    if (minX >= -p && maxX <= W + p && minY >= -p && maxY <= H + p) return pts;
    const planes = [
      [1, 0, -p], [-1, 0, -(W + p)], [0, 1, -p], [0, -1, -(H + p)]
    ];
    let out = pts;
    for (const [nx, ny, c] of planes) {
      const input = out;
      out = [];
      if (!input.length) break;
      for (let i = 0; i < input.length; i++) {
        const a = input[i], b = input[(i + 1) % input.length];
        const da = nx * a[0] + ny * a[1] - c;
        const db = nx * b[0] + ny * b[1] - c;
        const inA = da >= 0, inB = db >= 0;
        if (inA) out.push(a);
        if (inA !== inB) {
          const t = da / (da - db);
          out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
      }
    }
    return out.length >= 3 ? out : null;
  }

  function projectPoly(frame, verts) {
    const cam = new Array(verts.length);
    let anyBehind = false;
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const c = frame.toCam(v[0], v[1], v[2]);
      cam[i] = c;
      if (c[2] < NEAR_M) anyBehind = true;
    }
    const clipped = anyBehind ? clipNear(cam) : cam;
    if (clipped.length < 3) return null;
    const pts = [];
    for (let i = 0; i < clipped.length; i++) {
      const s = frame.camToScreen(clipped[i]);
      if (!Number.isFinite(s[0]) || !Number.isFinite(s[1])) return null;
      pts.push(s);
    }
    return clipPoly2D(pts, frame.cssW, frame.cssH, 18);
  }

  function fillPoly(ctx, pts) {
    if (!pts || pts.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  function clipSegment2D(a, b, W, H, pad) {
    const p = pad || 12;
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const tests = [
      [-dx, a[0] + p], [dx, W + p - a[0]],
      [-dy, a[1] + p], [dy, H + p - a[1]]
    ];
    for (const [pp, qq] of tests) {
      if (Math.abs(pp) < 1e-9) {
        if (qq < 0) return null;
      } else {
        const r = qq / pp;
        if (pp < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
        else { if (r < t0) return null; if (r < t1) t1 = r; }
      }
    }
    if (t0 > t1) return null;
    return [
      [a[0] + dx * t0, a[1] + dy * t0],
      [a[0] + dx * t1, a[1] + dy * t1]
    ];
  }

  function inViewCone(frame, shape) {
    const dist = Math.hypot(shape.cx, shape.cz);
    if (dist < shape.radius + 25) return true;
    const along = shape.cx * frame.dirX + shape.cz * frame.dirZ;
    if (along < -shape.radius) return false;
    const cosA = clamp(along / dist, -1, 1);
    const ang = Math.acos(cosA);
    const halfH = Math.atan((frame.cssW * 0.5 + 20) / frame.f);
    const margin = Math.asin(clamp((shape.radius + 8) / dist, 0, 1));
    return ang <= halfH + margin;
  }

  function drawGroundPoly(ctx, frame, verts, color, stroke) {
    const pts = projectPoly(frame, verts);
    if (!pts) return;
    fillPoly(ctx, pts);
    ctx.fillStyle = color;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }

  function drawGroundLine(ctx, frame, a, b, style) {
    const ca = frame.toCam(a[0], a[1], a[2]);
    const cb = frame.toCam(b[0], b[1], b[2]);
    if (ca[2] < NEAR_M && cb[2] < NEAR_M) return;
    let pa = ca, pb = cb;
    if (pa[2] < NEAR_M) {
      const t = (NEAR_M - ca[2]) / (cb[2] - ca[2]);
      pa = [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, NEAR_M];
    } else if (pb[2] < NEAR_M) {
      const t = (NEAR_M - cb[2]) / (ca[2] - cb[2]);
      pb = [cb[0] + (ca[0] - cb[0]) * t, cb[1] + (ca[1] - cb[1]) * t, NEAR_M];
    }
    const sa = frame.camToScreen(pa), sb = frame.camToScreen(pb);
    if (!Number.isFinite(sa[0]) || !Number.isFinite(sa[1]) || !Number.isFinite(sb[0]) || !Number.isFinite(sb[1])) return;
    const clipped = clipSegment2D(sa, sb, frame.cssW, frame.cssH, 10);
    if (!clipped) return;
    ctx.moveTo(clipped[0][0], clipped[0][1]);
    ctx.lineTo(clipped[1][0], clipped[1][1]);
  }

  function mixRgb(a, b, t) {
    const u = clamp(t, 0, 1);
    return [
      Math.round(a[0] + (b[0] - a[0]) * u),
      Math.round(a[1] + (b[1] - a[1]) * u),
      Math.round(a[2] + (b[2] - a[2]) * u)
    ];
  }
  function rgbCss(color, alpha) {
    return alpha == null || alpha >= 0.999
      ? `rgb(${clamp(Math.round(color[0]), 0, 255)},${clamp(Math.round(color[1]), 0, 255)},${clamp(Math.round(color[2]), 0, 255)})`
      : `rgba(${clamp(Math.round(color[0]), 0, 255)},${clamp(Math.round(color[1]), 0, 255)},${clamp(Math.round(color[2]), 0, 255)},${clamp(alpha, 0, 1)})`;
  }
  function mixFog(color, trans) {
    return mixRgb(FOG_RGB, color, clamp(trans, 0, 1));
  }
  function fogColor(color, trans, alpha) {
    return rgbCss(mixFog(color, trans), alpha);
  }
  function rgbShade(color, factor) {
    return rgbCss(color.map((v) => clamp(Math.round(v * factor), 0, 255)), 1);
  }

  function renderScene(surface, frame) {
    const ctx = surface.ctx;
    const W = frame.cssW, H = frame.cssH;
    const world = frame.world;
    const fogMix = frame.sceneFog;
    const surfaceTrans = (dist) => frame.optics.transmission(Math.max(0, dist), false);
    ctx.setTransform(surface.dpr, 0, 0, surface.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Sky and horizon, tinted toward fog tone under reduced visibility.
    const hy = clamp(frame.horizonY, -H, H * 1.5);
    const skyTop = mixRgb([76, 98, 117], FOG_RGB, clamp(fogMix * 0.86, 0, 0.9));
    const skyMid = mixRgb([135, 156, 169], FOG_RGB, clamp(fogMix * 0.96, 0, 0.95));
    const skyBottom = mixRgb([200, 209, 213], FOG_RGB, clamp(fogMix, 0, 0.98));
    const sky = ctx.createLinearGradient(0, 0, 0, Math.max(1, hy));
    sky.addColorStop(0, rgbCss(skyTop));
    sky.addColorStop(0.55, rgbCss(skyMid));
    sky.addColorStop(1, rgbCss(skyBottom));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, Math.max(0, hy) + 1);
    if (hy < 0) { ctx.fillStyle = rgbCss(skyBottom); ctx.fillRect(0, 0, W, H); }
    // Soft horizontal cloud streaks.
    if (hy > 8) {
      const streakAlpha = 0.18 * (1 - fogMix * 0.82);
      if (streakAlpha > 0.015) {
        const cloud = ctx.createLinearGradient(0, hy * 0.22, 0, hy * 0.56);
        cloud.addColorStop(0, 'rgba(236,242,245,0)');
        cloud.addColorStop(0.5, `rgba(236,242,245,${streakAlpha.toFixed(3)})`);
        cloud.addColorStop(1, 'rgba(236,242,245,0)');
        ctx.fillStyle = cloud;
        ctx.fillRect(0, hy * 0.22, W, Math.max(2, hy * 0.34));
      }
    }

    if (hy < H) {
      const groundGrad = ctx.createLinearGradient(0, hy, 0, H);
      groundGrad.addColorStop(0, rgbCss(mixRgb([127, 139, 123], FOG_RGB, clamp(fogMix * 1.15, 0, 1))));
      groundGrad.addColorStop(0.10, rgbCss(mixRgb([93, 111, 88], FOG_RGB, clamp(fogMix * 0.82, 0, 1))));
      groundGrad.addColorStop(0.55, rgbCss(mixRgb([63, 82, 61], FOG_RGB, clamp(fogMix * 0.54, 0, 1))));
      groundGrad.addColorStop(1, rgbCss(mixRgb([43, 59, 44], FOG_RGB, clamp(fogMix * 0.35, 0, 1))));
      ctx.fillStyle = groundGrad;
      ctx.fillRect(0, Math.max(0, hy), W, H - Math.max(0, hy));
    }

    // Ground pavement, faded by slant distance from the fixed tower.
    const runwayTrCache = new Map();
    const drawPavementShape = (verts, color, shape, strokeColor, strokeAlpha) => {
      const tr = surfaceTrans(Math.hypot(shape.cx, shape.cz));
      if (tr < 0.018) return;
      drawGroundPoly(ctx, frame, verts, fogColor(color, tr), strokeColor
        ? rgbaCss(mixFog(strokeColor, tr), strokeAlpha * Math.pow(tr, 0.5))
        : null);
    };
    const rgbaCss = (color, alpha) => rgbCss(color, alpha);
    const shoulders = world.shoulderSegments || [world.shoulderPoly];
    const runways = world.runwaySegments || [world.runwayPoly];
    for (const seg of shoulders) {
      if (!inViewCone(frame, seg)) continue;
      drawPavementShape(seg.verts, [36, 46, 42], seg, null, 0);
    }
    for (const seg of runways) {
      if (!inViewCone(frame, seg)) continue;
      drawPavementShape(seg.verts, [52, 61, 66], seg, [16, 23, 27], 0.8);
    }
    for (const p of world.pavement) {
      if (!inViewCone(frame, p)) continue;
      drawPavementShape(p.verts, p.color, p, [34, 44, 51], 0.5);
    }

    // Chart ground lines (taxiway/apron edges): batch by style and fog band.
    const lineBands = [0.85, 0.62, 0.35, 0.13];
    for (const style of [0, 1]) {
      const buckets = [[], [], [], []];
      for (const line of world.lines) {
        if (line.style !== style || !inViewCone(frame, line)) continue;
        const tr = surfaceTrans(Math.hypot(line.cx, line.cz));
        if (tr < 0.03) continue;
        const b = tr > 0.75 ? 0 : tr > 0.5 ? 1 : tr > 0.25 ? 2 : 3;
        buckets[b].push(line);
      }
      const baseColor = style === 1 ? [243, 205, 96] : [210, 218, 218];
      const baseAlpha = style === 1 ? 0.78 : 0.34;
      const width = style === 1 ? 1.1 : 0.68;
      for (let b = 0; b < buckets.length; b++) {
        if (!buckets[b].length) continue;
        const tr = lineBands[b];
        ctx.beginPath();
        for (const line of buckets[b]) {
          const v = line.verts;
          for (let i = 0; i + 1 < v.length; i++) drawGroundLine(ctx, frame, v[i], v[i + 1], style);
        }
        ctx.lineWidth = width;
        ctx.strokeStyle = fogColor(baseColor, tr, baseAlpha * Math.pow(tr, 0.65));
        ctx.stroke();
      }
    }

    // Runway centreline dashes and edge accents with local distance fog.
    const drawFoggedLine = (a, b, colorRgb, baseAlpha, width) => {
      const midDist = Math.hypot((a[0] + b[0]) * 0.5, (a[2] + b[2]) * 0.5);
      const tr = surfaceTrans(midDist);
      if (tr < 0.025) return;
      ctx.beginPath();
      drawGroundLine(ctx, frame, a, b, 0);
      ctx.lineWidth = width;
      ctx.strokeStyle = fogColor(colorRgb, tr, baseAlpha * Math.pow(tr, 0.55));
      ctx.stroke();
    };
    const cA = world.centerline[0], cB = world.centerline[1];
    const runLen = Math.hypot(cB[0] - cA[0], cB[2] - cA[2]);
    const dash = 30, gap = 20;
    if (runLen > 10) {
      for (let s = 0; s < runLen; s += dash + gap) {
        const t0 = s / runLen, t1 = Math.min(runLen, s + dash) / runLen;
        const a = [lerp(cA[0], cB[0], t0), 0, lerp(cA[2], cB[2], t0)];
        const b = [lerp(cA[0], cB[0], t1), 0, lerp(cA[2], cB[2], t1)];
        drawFoggedLine(a, b, [246, 249, 249], 0.76, 1.15);
      }
    }
    for (const edge of world.runwayEdges) drawFoggedLine(edge[0], edge[1], [246, 249, 249], 0.76, 1.15);

    // Runway markings.
    for (const m of world.markings) {
      if (!inViewCone(frame, m)) continue;
      const tr = surfaceTrans(Math.hypot(m.cx, m.cz));
      if (tr < 0.025) continue;
      const pts = projectPoly(frame, m.verts);
      if (!pts) continue;
      fillPoly(ctx, pts);
      ctx.fillStyle = fogColor([244, 247, 246], tr, 0.92 * Math.pow(tr, 0.35));
      ctx.fill();
    }

    // Buildings sorted far to near, faded by distance.
    const visBuildings = [];
    for (const b of world.buildings) {
      if (!inViewCone(frame, b)) continue;
      const tr = surfaceTrans(Math.hypot(b.cx, b.cz));
      if (tr < 0.018) continue;
      visBuildings.push({ b, tr });
    }
    visBuildings.sort((u, v) => (v.b.cx * v.b.cx + v.b.cz * v.b.cz) - (u.b.cx * u.b.cx + u.b.cz * u.b.cz));
    for (const { b, tr } of visBuildings) {
      const toCamX = -b.cx, toCamZ = -b.cz;
      for (const e of b.edges) {
        if (e.nx * toCamX + e.nz * toCamZ <= 0) continue;
        const baseA = e.a, baseB = e.b;
        const topA = [baseA[0], b.eaveM, baseA[2]];
        const topB = [baseB[0], b.eaveM, baseB[2]];
        const pts = projectPoly(frame, [baseA, baseB, topB, topA]);
        if (!pts) continue;
        const light = 0.66 + 0.28 * Math.max(0, e.nx * SUN[0] + e.nz * SUN[2]);
        fillPoly(ctx, pts);
        ctx.fillStyle = rgbCss(mixFog(b.wall.map((v) => clamp(v * light, 0, 255)), tr));
        ctx.fill();
      }
      const roof = b.pts.map((p) => [p[0], b.eaveM + b.ridgeM * 0.35, p[2]]);
      const rp = projectPoly(frame, roof);
      if (rp) {
        fillPoly(ctx, rp);
        ctx.fillStyle = rgbCss(mixFog(b.roof.map((v) => v * 0.76), tr));
        ctx.fill();
        ctx.strokeStyle = fogColor([27, 36, 41], tr, 0.55 * Math.pow(tr, 0.4));
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    }

    // Distance haze band over far ground and buildings.
    if (hy < H) {
      const hazeTop = Math.max(0, hy - 2);
      const hazeFrac = clamp(0.18 + fogMix * 0.38, 0.18, 0.56);
      const hazeH = (H - hazeTop) * hazeFrac;
      const hazeAlpha = clamp(0.14 + fogMix * 0.68, 0.14, 0.86);
      const haze = ctx.createLinearGradient(0, hazeTop, 0, hazeTop + hazeH);
      haze.addColorStop(0, rgbCss(FOG_RGB, hazeAlpha));
      haze.addColorStop(1, rgbCss(FOG_RGB, 0));
      ctx.fillStyle = haze;
      ctx.fillRect(0, hazeTop, W, hazeH);
    }

    drawAircraft(ctx, frame);

    // Subtle cab-window vignette for depth.
    const vig = ctx.createRadialGradient(W / 2, H * 0.55, H * 0.25, W / 2, H * 0.55, W * 0.62);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(3,8,12,.28)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
  }

  function drawAircraft(ctx, frame) {
    const W = frame.cssW, H = frame.cssH;
    const model = buildModel();
    const { acX, acZ, originY, acF, acR, acU } = frame;

    // Ground shadow at true world scale under the same projection.
    const shadowShiftM = Math.min(frame.heightAboveGround * 0.16, 18);
    const sunOffsetX = -SUN[0] * shadowShiftM;
    const sunOffsetZ = -SUN[2] * shadowShiftM;
    const shAlphaBase = frame.heightAboveGround < 3 ? 0.50 : clamp(0.43 - frame.heightAboveGround / 9000 * 0.20, 0.22, 0.43);
    const shadowTransmission = frame.aircraftTransmission;
    const shAlpha = shAlphaBase * shadowTransmission;
    const shadowScale = 1;
    const cosD = Math.cos(frame.deltaDeg * DEG), sinD = Math.sin(frame.deltaDeg * DEG);
    let shadowProjected = false;
    const shadowBounds = { minX: W, minY: H, maxX: -W, maxY: -H };
    const shadowPolys = [];
    let rawMinY = Infinity, rawMaxY = -Infinity;
    for (const shape of SHADOW_SHAPES) {
      const worldPts = [];
      for (const p of shape) {
        const lx = p[0] * shadowScale, lz = p[1] * shadowScale;
        worldPts.push([
          acX + sunOffsetX + lx * cosD - lz * sinD,
          frame.surfaceY,
          acZ + sunOffsetZ + lx * sinD + lz * cosD
        ]);
      }
      const pts = projectPoly(frame, worldPts);
      if (!pts || pts.length < 3) continue;
      shadowPolys.push(pts);
      for (const q of pts) {
        if (q[1] < rawMinY) rawMinY = q[1];
        if (q[1] > rawMaxY) rawMaxY = q[1];
      }
    }
    // A shallow tower sightline compresses ground depth to well under a pixel;
    // thicken only the shadow footprint vertically so it remains readable.
    const shadowStretch = Number.isFinite(rawMinY)
      ? clamp(2.4 / Math.max(0.08, rawMaxY - rawMinY), 1, 40)
      : 1;
    const anchorY = frame.ground[1];
    ctx.beginPath();
    for (const raw of shadowPolys) {
      const pts = shadowStretch > 1
        ? raw.map((q) => [q[0], anchorY + (q[1] - anchorY) * shadowStretch])
        : raw;
      const clipped = clipPoly2D(pts, W, H, 18);
      if (!clipped) continue;
      shadowProjected = true;
      for (const q of clipped) {
        if (q[0] < shadowBounds.minX) shadowBounds.minX = q[0];
        if (q[0] > shadowBounds.maxX) shadowBounds.maxX = q[0];
        if (q[1] < shadowBounds.minY) shadowBounds.minY = q[1];
        if (q[1] > shadowBounds.maxY) shadowBounds.maxY = q[1];
      }
      ctx.moveTo(clipped[0][0], clipped[0][1]);
      for (let i = 1; i < clipped.length; i++) ctx.lineTo(clipped[i][0], clipped[i][1]);
      ctx.closePath();
    }
    const shadowVisible = shadowProjected && shadowTransmission > 0.018 && shAlpha > 0.006;
    if (shadowVisible) {
      ctx.fillStyle = `rgba(7,12,16,${shAlpha})`;
      ctx.fill('nonzero');
    }

    let bbox = { minX: W, minY: H, maxX: -W, maxY: -H };
    let drawFacesCount = 0;
    let screenVertices = 0;

    {
      // True-scale shaded 3D faces: no geometry scaling or silhouette boost.
      // At long range or in thick weather this naturally fades into the fog.
      const aircraftFade = frame.aircraftTransmission;
      const allScreen = [];
      if (aircraftFade > 0.018) {
        const drawFaces = [];
        const srcFaces = frame.gearDown ? model.faces.concat(model.gear) : model.faces;
        for (const face of srcFaces) {
          const pts = [];
          let depth = 0, ok = true;
          for (const v of face.v) {
            const lx = v[0], ly = v[1], lz = v[2];
            const wx = acX + acF[0] * lx + acU[0] * ly + acR[0] * lz;
            const wy = originY + acF[1] * lx + acU[1] * ly + acR[1] * lz;
            const wz = acZ + acF[2] * lx + acU[2] * ly + acR[2] * lz;
            const c = frame.toCam(wx, wy, wz);
            if (c[2] <= NEAR_M) { ok = false; break; }
            pts.push(frame.camToScreen(c));
            depth += c[2];
            allScreen.push(pts[pts.length - 1]);
          }
          if (!ok) continue;
          const nWorld = [
            acF[0] * face.n[0] + acU[0] * face.n[1] + acR[0] * face.n[2],
            acF[1] * face.n[0] + acU[1] * face.n[1] + acR[1] * face.n[2],
            acF[2] * face.n[0] + acU[2] * face.n[1] + acR[2] * face.n[2]
          ];
          const ndl = Math.max(0, nWorld[0] * SUN[0] + nWorld[1] * SUN[1] + nWorld[2] * SUN[2]);
          let shade = clamp(0.46 + 0.60 * ndl + 0.12 * Math.max(0, nWorld[1]), 0.32, 1.16);
          if (face.kind === 'emblem') shade = Math.max(0.88, shade);
          const factor = face.kind === 'gear' ? 0.6 + 0.55 * ndl : shade;
          const lit = face.c.map((v) => clamp(Math.round(v * factor), 0, 255));
          const color = rgbCss(mixFog(lit, aircraftFade));
          drawFaces.push({ pts, color, depth: depth / face.v.length });
        }
        drawFaces.sort((a, b) => b.depth - a.depth);
        ctx.lineJoin = 'round';
        for (const f of drawFaces) {
          fillPoly(ctx, f.pts);
          ctx.fillStyle = f.color;
          ctx.fill();
          ctx.strokeStyle = f.color;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
        drawFacesCount = drawFaces.length;
        screenVertices = allScreen.length;
        if (allScreen.length >= 3) {
          for (const p of allScreen) {
            if (p[0] < bbox.minX) bbox.minX = p[0];
            if (p[0] > bbox.maxX) bbox.maxX = p[0];
            if (p[1] < bbox.minY) bbox.minY = p[1];
            if (p[1] > bbox.maxY) bbox.maxY = p[1];
          }
        }
      }
    }

    const lightInfo = drawAircraftLights(ctx, frame);

    frame.debug = {
      shadowVisible: shadowVisible,
      shadowAlpha: shAlpha,
      shadowTransmission,
      shadowScale,
      shadowBounds,
      shadowStretch,
      bbox,
      faces: drawFacesCount,
      screenVertices,
      navLights: lightInfo.navLights,
      lights: lightInfo.lights,
      center: frame.center,
      ground: frame.ground
    };
  }

  function drawAircraftLights(ctx, frame) {
    const H = frame.cssH;
    // Compact point lights: small cores with a faint halo, no rays/stars. They
    // should read only slightly brighter than the aircraft liveries themselves.
    const landingCore = clamp(H * 0.0075, 0.95, 1.25);
    const landingGlow = clamp(H * 0.014, 1.65, 2.15);
    const strobeCore = clamp(H * 0.0082, 1.03, 1.34);
    const strobeGlow = clamp(H * 0.0158, 1.78, 2.30);
    const navRadius = clamp(H * 0.0065, 0.75, 0.95);
    const navGlow = navRadius * 1.8;
    const LANDING_HALO_ALPHA = 0.58;
    const STROBE_HALO_ALPHA = 0.63;
    const LANDING_INTENSITY = 0.80;
    const STROBE_INTENSITY = 0.88;
    const lightFade = frame.lightTransmission;
    const lights = { landing: [], nav: [], strobes: [] };
    const navLights = [];
    const projectLocal = (p) => {
      const w = frame.toWorld(p[0], p[1], p[2], 1);
      const c = frame.toCam(w[0], w[1], w[2]);
      if (c[2] <= NEAR_M) return null;
      return frame.camToScreen(c);
    };

    // Navigation position lights: subtle red port, green starboard dots.
    const navDefs = [
      { side: 'port', kind: 'nav-port', z: -17.9, color: '#ff5d54' },
      { side: 'starboard', kind: 'nav-starboard', z: 17.9, color: '#62ff9a' }
    ];
    const navProjected = navDefs.map((d) => ({
      d, p: projectLocal([-6.8, 0.62, d.z])
    }));
    const navSep = navProjected[0].p && navProjected[1].p
      ? Math.hypot(navProjected[0].p[0] - navProjected[1].p[0], navProjected[0].p[1] - navProjected[1].p[1])
      : 0;
    const navVisible = navSep >= 8.5;
    for (const item of navProjected) {
      const p = item.p;
      const navOn = navVisible && !!p && lightFade > 0.02;
      const navIntensity = 0.40;
      const entry = {
        kind: item.d.kind, side: item.d.side, color: item.d.color,
        on: true, visible: navOn, intensity: navOn ? navIntensity : 0,
        effectiveIntensity: navOn ? navIntensity * lightFade : 0,
        transmission: lightFade, haloAlpha: navOn ? 0.26 : 0,
        radius: navRadius, glowRadius: navOn ? navGlow : 0,
        x: p ? p[0] : null, y: p ? p[1] : null
      };
      lights.nav.push(entry);
      if (!entry.visible) continue;
      ctx.save();
      ctx.globalAlpha = lightFade;
      ctx.globalCompositeOperation = 'lighter';
      const halo = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], navGlow);
      halo.addColorStop(0, item.d.side === 'port' ? 'rgba(255,93,84,.26)' : 'rgba(98,255,154,.26)');
      halo.addColorStop(1, item.d.side === 'port' ? 'rgba(255,93,84,0)' : 'rgba(98,255,154,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(p[0], p[1], navGlow, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = item.d.color;
      ctx.beginPath();
      ctx.arc(p[0], p[1], navRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      navLights.push({ side: item.d.side, color: item.d.color, x: p[0], y: p[1] });
    }

    // Wingtip strobes: synchronized double-flash cycle, frozen with sim time.
    const strobePhase = mod(frame.time, STROBE_PERIOD);
    const strobeIntensity = strobeIntensityAt(frame.time);
    const strobeDefs = [
      { side: 'port', kind: 'strobe-port', z: -17.95 },
      { side: 'starboard', kind: 'strobe-starboard', z: 17.95 }
    ];
    for (const d of strobeDefs) {
      const p = projectLocal([-7.15, 0.62, d.z]);
      const visible = !!(p && strobeIntensity > 0.035 && lightFade > 0.02);
      const nominalIntensity = visible ? STROBE_INTENSITY * strobeIntensity : 0;
      const haloAlpha = visible ? STROBE_HALO_ALPHA * strobeIntensity : 0;
      lights.strobes.push({
        kind: d.kind, side: d.side, color: '#eef6ff',
        on: true, visible, intensity: nominalIntensity,
        effectiveIntensity: nominalIntensity * lightFade,
        transmission: lightFade, haloAlpha,
        phase: strobePhase, period: STROBE_PERIOD,
        coreRadius: visible ? strobeCore : 0,
        glowRadius: visible ? strobeGlow : 0,
        x: p ? p[0] : null, y: p ? p[1] : null
      });
      if (!visible) continue;
      const a = Math.min(1, strobeIntensity);
      ctx.save();
      ctx.globalAlpha = lightFade;
      ctx.globalCompositeOperation = 'lighter';
      const halo = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], strobeGlow);
      halo.addColorStop(0, `rgba(246,251,255,${(STROBE_HALO_ALPHA * a).toFixed(3)})`);
      halo.addColorStop(0.45, `rgba(220,238,255,${(0.25 * a).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(195,226,255,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(p[0], p[1], strobeGlow, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4f9ff';
      ctx.beginPath();
      ctx.arc(p[0], p[1], strobeCore, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Left/right landing lights: small warm-white point glows, a little larger
    // and brighter than position lights but never starbursts.
    const landingDefs = [
      { side: 'left', kind: 'landing-left', z: -8.0, on: frame.lightsLeft },
      { side: 'right', kind: 'landing-right', z: 8.0, on: frame.lightsRight }
    ];
    for (const d of landingDefs) {
      const p = projectLocal([0.25, -0.30, d.z]);
      const on = !!d.on;
      const visible = !!(on && p && lightFade > 0.02);
      lights.landing.push({
        kind: d.kind, side: d.side, color: '#fff4cf',
        on, visible, intensity: visible ? LANDING_INTENSITY : 0,
        effectiveIntensity: visible ? LANDING_INTENSITY * lightFade : 0,
        transmission: lightFade, haloAlpha: visible ? LANDING_HALO_ALPHA : 0,
        coreRadius: visible ? landingCore : 0,
        glowRadius: visible ? landingGlow : 0,
        x: p ? p[0] : null, y: p ? p[1] : null
      });
      if (!visible) continue;
      ctx.save();
      ctx.globalAlpha = lightFade;
      ctx.globalCompositeOperation = 'lighter';
      const halo = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], landingGlow);
      halo.addColorStop(0, `rgba(255,252,236,${LANDING_HALO_ALPHA})`);
      halo.addColorStop(0.45, 'rgba(255,244,206,.22)');
      halo.addColorStop(1, 'rgba(255,220,140,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(p[0], p[1], landingGlow, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      const core = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], landingCore);
      core.addColorStop(0, '#ffffff');
      core.addColorStop(0.6, '#fffbea');
      core.addColorStop(1, '#ffe6a6');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(p[0], p[1], landingCore, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    return { navLights, lights };
  }

  /* ------------------------------------------------------------------------
     DOM + public API
     ------------------------------------------------------------------------ */
  function ensureDom(surface) {
    if (surface.els && surface.els.panel && surface.els.canvas && surface.ctx) return true;
    if (typeof document === 'undefined') return false;
    const panel = document.getElementById(surface.panelId);
    const canvas = document.getElementById(surface.canvasId);
    if (!panel || !canvas) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    surface.canvas = canvas;
    surface.ctx = ctx;
    const els = { panel, canvas };
    if (surface.telemetry) {
      els.meta = document.getElementById('towerMeta');
      els.hdg = document.getElementById('towerHdg');
      els.alt = document.getElementById('towerAlt');
      els.gs = document.getElementById('towerGs');
    } else {
      els.meta = document.getElementById('mobileTowerMeta');
    }
    surface.els = els;
    return true;
  }

  function resizeCanvas(surface) {
    const canvas = surface.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.round(rect.width || canvas.clientWidth || 0);
    const cssH = Math.round(rect.height || canvas.clientHeight || 0);
    if (!(cssW > 40 && cssH > 40)) return false;
    const dpr = clamp(Number(global.devicePixelRatio) || 1, 1, 2);
    const bw = Math.round(cssW * dpr), bh = Math.round(cssH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    surface.cssW = cssW; surface.cssH = cssH; surface.dpr = dpr;
    return true;
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function updateDom(surface, frame, input) {
    const els = surface.els;
    if (!els) return;
    const runway = input.runwayId || (frame.world && frame.world.geo && frame.world.geo.runwayId) || '--';
    const metaText = surface.telemetry
      ? `RWY ${runway} · ${input.paused ? 'PAUSED' : 'LIVE'}`
      : `${runway} · ${input.paused ? 'PAUSED' : 'LIVE'}`;
    if (surface.telemetry) {
      const gs = Number(input.gsKt) || 0;
      const hdgText = `${String(Math.round(mod(frame.hdgMag, 360))).padStart(3, '0')}°`;
      const altText = `${Math.round(frame.altFt).toLocaleString('en-US')} FT`;
      const gsText = `${Math.round(gs)} KT`;
      setText(els.hdg, hdgText);
      setText(els.alt, altText);
      setText(els.gs, gsText);
      setText(els.meta, metaText);
      surface.domCache = { hdgText, altText, gsText, metaText, paused: !!input.paused };
    } else {
      setText(els.meta, metaText);
      surface.domCache = { metaText, paused: !!input.paused };
    }
    els.panel.classList.toggle('paused', !!input.paused);
    els.panel.dataset.ready = '1';
    els.panel.dataset.runway = String(runway);
  }

  function getWorld(geo) {
    const G = global.EHEH_GROUND;
    if (!worldCache.world || worldCache.geo !== geo || worldCache.ground !== G) {
      worldCache.geo = geo;
      worldCache.ground = G;
      worldCache.world = buildWorld(geo);
      worldCache.version++;
    }
    return worldCache.world;
  }

  function updateSurface(surface, input) {
    if (!input || !input.geometry) return;
    if (surface.desktopOnly && !isDesktop()) return;
    if (surface.mobileOnly && isDesktop()) return;
    if (!ensureDom(surface)) return;
    if (!resizeCanvas(surface)) return;
    const world = getWorld(input.geometry);
    const wx = input.weather || null;
    const wxVis = wx && Number.isFinite(Number(wx.visibilityM)) ? Number(wx.visibilityM) : null;
    const wxCeil = wx && Number.isFinite(Number(wx.ceilingFt)) ? Number(wx.ceilingFt) : null;
    const sig = [
      worldCache.version, surface.canvas.width, surface.canvas.height, surface.dpr,
      surface.cssW, surface.cssH,
      input.x, input.y, input.altFt, input.hdgMag, input.pitchDeg, input.rollDeg,
      input.gsKt, input.gearDown ? 1 : 0, input.flaps, input.spoilersDeployed ? 1 : 0,
      input.onGround ? 1 : 0,
      input.lightsLeft ? 1 : 0, input.lightsRight ? 1 : 0,
      Number.isFinite(Number(input.time)) ? Number(input.time) : 0,
      input.paused ? 1 : 0, input.runwayId || '',
      wx ? 1 : 0, wxVis == null ? '' : wxVis, wxCeil == null ? '' : wxCeil
    ].join('|');
    surface.active = true;
    if (sig === surface.lastSig && surface.frame) {
      updateDom(surface, surface.frame, input);
      return;
    }
    const frame = computeFrame(input, world, surface);
    surface.frame = frame;
    surface.lastSig = sig;
    renderScene(surface, frame);
    surface.drawCount++;
    surface.initialized = true;
    updateDom(surface, frame, input);
  }

  function update(input) {
    updateSurface(desktopSurface, input);
  }

  function updateMobile(input) {
    updateSurface(mobileSurface, input);
  }

  function deactivateMobile() {
    mobileSurface.active = false;
    mobileSurface.lastSig = '';
  }

  function snapshot(target) {
    const surface = target === 'mobile' ? mobileSurface : desktopSurface;
    if (!surface.initialized || !surface.frame || !worldCache.world) {
      return {
        initialized: false,
        desktop: isDesktop(),
        surface: surface.name,
        active: surface.active,
        drawCount: surface.drawCount
      };
    }
    const f = surface.frame, w = worldCache.world, d = f.debug || {};
    const yawDeg = Math.atan2(f.dirX, f.dirZ) / DEG;
    const pitchDeg = f.pitch / DEG;
    return {
      initialized: true,
      desktop: isDesktop(),
      surface: surface.name,
      active: surface.active,
      drawCount: surface.drawCount,
      canvas: {
        width: surface.canvas ? surface.canvas.width : 0,
        height: surface.canvas ? surface.canvas.height : 0,
        cssW: surface.cssW, cssH: surface.cssH, dpr: surface.dpr
      },
      input: {
        lightsLeft: f.lightsLeft,
        lightsRight: f.lightsRight,
        time: f.time,
        paused: f.paused,
        strobePeriod: STROBE_PERIOD,
        strobePhase: mod(f.time, STROBE_PERIOD),
        strobeIntensity: strobeIntensityAt(f.time)
      },
      weather: {
        visibilityM: f.visibilityM,
        ceilingFt: f.ceilingFt,
        cloudTransmission: f.cloudTransmission,
        aircraftTransmission: f.aircraftTransmission,
        lightTransmission: f.lightTransmission,
        sceneFog: f.sceneFog
      },
      visibilityM: f.visibilityM,
      ceilingFt: f.ceilingFt,
      cloudTransmission: f.cloudTransmission,
      aircraftTransmission: f.aircraftTransmission,
      lightTransmission: f.lightTransmission,
      sceneFog: f.sceneFog,
      livery: {
        blue: LIVERY.blue.slice(),
        blueHex: '#003399',
        blueLightHex: '#073ea0',
        harp: LIVERY.harp.slice(),
        harpHex: '#ffcc00',
        white: LIVERY.white.slice()
      },
      tower: {
        chartA: w.towerChart.a, chartC: w.towerChart.c,
        alongM: w.towerAlongM, crossM: w.towerCrossM,
        camera: { x: 0, y: CAB_HEIGHT_M, z: 0 },
        cabHeightM: CAB_HEIGHT_M
      },
      camera: {
        yawDeg, pitchDeg,
        fovVDeg: 2 * Math.atan((f.cssH / 2) / f.f) / DEG,
        horizonY: f.horizonY, f: f.f
      },
      aircraft: {
        worldX: f.acX, worldY: f.originY, worldZ: f.acZ,
        screenX: f.center[0], screenY: f.center[1],
        groundX: f.ground[0], groundY: f.ground[1],
        headingMag: f.hdgMag, headingLocalDeg: f.deltaDeg,
        pitchDeg: f.pitchDeg, rollDeg: f.rollDeg,
        heightAboveGroundM: f.heightAboveGround,
        surfaceElevationFt: f.surfaceElevationFt,
        surfaceY: f.surfaceY,
        onGround: f.onGround,
        scale: 1,
        wheelContactY: f.originY - AIRCRAFT_BASE_M,
        naturalWingspanPx: f.naturalSpan,
        naturalLengthPx: f.naturalLength,
        naturalExtentPx: f.naturalExtent,
        runwayWidthAtPointPx: f.runwayWidthAtPointPx,
        renderMode: 'model',
        bbox: d.bbox || null,
        shadowVisible: !!d.shadowVisible,
        shadowAlpha: d.shadowAlpha || 0,
        shadowBounds: d.shadowBounds || null,
        shadowStretch: d.shadowStretch || 1,
        faces: d.faces || 0,
        screenVertices: d.screenVertices || 0,
        navLights: d.navLights || [],
        lights: d.lights || { landing: [], nav: [], strobes: [] }
      },
      lights: d.lights || { landing: [], nav: [], strobes: [] },
      hud: Object.assign({}, surface.domCache)
    };
  }

  global.TowerView = {
    isDesktop,
    update,
    updateMobile,
    deactivateMobile,
    snapshot,
    TOWER_CHART,
    CAB_HEIGHT_M,
    STROBE_PERIOD
  };
})(window);
