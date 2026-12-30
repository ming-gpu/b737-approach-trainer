/* Shared EHEH RWY 21 geometry and live outside-view renderer.
 * All distances are nautical miles unless a constant says otherwise.
 * The renderer is deliberately procedural: no remote assets, no HUD text.
 */
(function (global) {
  'use strict';

  const FT_PER_NM = 6076;
  const M_TO_NM = 1 / 1852;
  const M_TO_FT = 3.280839895;
  const DEG = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  // Weather optics shared by the outside renderer and regression tests.
  // Extinction is homogeneous along the slant sightline; distanceM is the
  // horizontal distance in metres and raFt is the aircraft height above the
  // surface. The overcast deck is a dense layer starting at ceilingFt, so its
  // optical depth follows the portion of the sightline inside cloud. This
  // gives a smooth breakout on descent while fully hiding the surface, lights,
  // structures and terrain well inside cloud. Clear weather remains clear.
  const CLOUD_EXTINCTION_PER_M = 0.06;
  const SURFACE_EXTINCTION_K = 2.85;
  const LIGHT_EXTINCTION_K = 1.85;
  const FT_TO_M = 0.3048;

  function createOpticsModel(weather, raFt) {
    const w = weather || {};
    const visRaw = Number(w.visibilityM);
    const visibilityM = isFinite(visRaw) && visRaw > 0 ? clamp(visRaw, 300, 80000) : 80000;
    const ceilRaw = Number(w.ceilingFt);
    const ceilingFt = isFinite(ceilRaw) && ceilRaw > 0 ? ceilRaw : Infinity;
    const ra = Math.max(0, Number(raFt) || 0);
    const raM = ra * FT_TO_M;
    const hasCloud = Number.isFinite(ceilingFt);
    const cloudT = hasCloud && ra > ceilingFt ? (ra - ceilingFt) / ra : 0;
    const cloudVeil = hasCloud ? smoothstep(-20, 90, ra - ceilingFt) : 0;
    const cloudK = CLOUD_EXTINCTION_PER_M * cloudT;
    const surfaceK = SURFACE_EXTINCTION_K / visibilityM;
    const lightK = LIGHT_EXTINCTION_K / visibilityM;
    const slant = d => Math.hypot(Math.max(0, d || 0), raM);
    // Keep the drawing loop allocation-free, even for thousands of facets.
    const transmission = (distanceM, light) =>
      Math.exp(-slant(distanceM) * (cloudK + (light ? lightK : surfaceK)));
    return { visibilityM, ceilingFt, cloudT, cloudVeil, slant, transmission };
  }

  function weatherOptics(weather, raFt, distanceM, opts) {
    const light = !!opts?.light;
    const model = createOpticsModel(weather, raFt);
    const { visibilityM, ceilingFt, cloudT } = model;
    const slantM = model.slant(distanceM);
    const cloudPathM = slantM * cloudT;
    const trans = model.transmission(distanceM, light);
    const cloudObsc = 1 - Math.exp(-CLOUD_EXTINCTION_PER_M * cloudPathM);
    const k = light ? LIGHT_EXTINCTION_K : SURFACE_EXTINCTION_K;
    return { trans, obsc: 1 - trans, cloudT, cloudObsc, visObsc: 1 - Math.exp(-k * slantM / visibilityM),
      visibilityM, ceilingFt, slantM, cloudPathM };
  }

  // Active runway is identified by its true inbound course (EHEH 035/215 deg).
  function runwayIdForInbound(inboundTrueDeg) {
    const d = ((Number(inboundTrueDeg) || 0) % 360 + 360) % 360;
    const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    return diff(d, 35) <= diff(d, 215) ? '03' : '21';
  }

  // Iterative Ramer-Douglas-Peucker simplification for chart polylines/polygons.
  function simplifyChartPath(points, epsM) {
    const n = points.length;
    if (n <= 2 || !(epsM > 0)) return points;
    const keep = new Uint8Array(n);
    keep[0] = 1; keep[n - 1] = 1;
    const eps2 = epsM * epsM;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const range = stack.pop();
      const i = range[0], j = range[1];
      const ax = points[i][0], ay = points[i][1];
      const bx = points[j][0], by = points[j][1];
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let maxD = -1, idx = -1;
      for (let k = i + 1; k < j; k++) {
        const px = points[k][0] - ax, py = points[k][1] - ay;
        let d;
        if (len2 > 1e-12) {
          const t = clamp((px * dx + py * dy) / len2, 0, 1);
          const ex = px - dx * t, ey = py - dy * t;
          d = ex * ex + ey * ey;
        } else {
          d = px * px + py * py;
        }
        if (d > maxD) { maxD = d; idx = k; }
      }
      if (maxD > eps2 && idx > i + 1 && idx < j) {
        keep[idx] = 1;
        stack.push([i, idx], [idx, j]);
      }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i]);
    return out;
  }

  // Convert chart (A,C) metres from EHEH AD 2 ADC to active runway metres.
  function chartToRunway(geo, aM, cM) {
    const meta = global.EHEH_GROUND && global.EHEH_GROUND.meta && global.EHEH_GROUND.meta.runway;
    const len = meta && isFinite(meta.lengthM) ? Number(meta.lengthM) : 3000;
    const thr21 = meta && isFinite(meta.threshold21AlongM) ? Number(meta.threshold21AlongM) : 2757;
    const thr03 = meta && isFinite(meta.threshold03AlongM)
      ? Number(meta.threshold03AlongM)
      : len - thr21;
    const id = geo && geo.runwayId
      ? geo.runwayId
      : runwayIdForInbound(geo && geo.inboundTrueDeg);
    if (id === '03') return { alongM: aM - thr03, crossM: cM };
    return { alongM: thr21 - aM, crossM: -cM };
  }

  // Direction toward the key light (world east/north), shared by facades and shadows.
  const SUN_DIR = (() => {
    const x = -0.62, y = 0.78, l = Math.hypot(x, y);
    return [x / l, y / l];
  })();

  function polygonMetrics(xs, ys) {
    const n = xs.length;
    let area2 = 0, perim = 0, cx = 0, cy = 0, mxx = 0, myy = 0, mxy = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x1 = xs[i], y1 = ys[i], x2 = xs[j], y2 = ys[j];
      const cross = x1 * y2 - x2 * y1;
      area2 += cross;
      perim += Math.hypot(x2 - x1, y2 - y1);
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
      mxx += (x1 * x1 + x1 * x2 + x2 * x2) * cross;
      myy += (y1 * y1 + y1 * y2 + y2 * y2) * cross;
      mxy += (2 * x1 * y1 + x1 * y2 + x2 * y1 + 2 * x2 * y2) * cross;
    }
    const signedA = area2 / 2;
    const area = Math.abs(signedA);
    if (area > 1e-6 && Math.abs(signedA) > 1e-9) {
      cx /= 6 * signedA;
      cy /= 6 * signedA;
    } else {
      cx = xs.reduce((s, v) => s + v, 0) / Math.max(1, n);
      cy = ys.reduce((s, v) => s + v, 0) / Math.max(1, n);
    }
    let angle = 0;
    if (area > 1e-6 && Math.abs(signedA) > 1e-9) {
      const cxx = mxx / (12 * signedA) - cx * cx;
      const cyy = myy / (12 * signedA) - cy * cy;
      const cxy = mxy / (24 * signedA) - cx * cy;
      angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    }
    let ux = Math.cos(angle), uy = Math.sin(angle);
    let vx = -uy, vy = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let i = 0; i < n; i++) {
      const du = (xs[i] - cx) * ux + (ys[i] - cy) * uy;
      const dv = (xs[i] - cx) * vx + (ys[i] - cy) * vy;
      if (du < minU) minU = du;
      if (du > maxU) maxU = du;
      if (dv < minV) minV = dv;
      if (dv > maxV) maxV = dv;
    }
    let length = maxU - minU, width = maxV - minV;
    if (length < width) {
      const tmp = length; length = width; width = tmp;
      angle += Math.PI / 2;
      ux = Math.cos(angle); uy = Math.sin(angle);
    }
    return {
      area, perimeter: perim, cx, cy, angle, ux, uy, length, width,
      aspect: length / Math.max(1e-6, width)
    };
  }

  function convexHull(points) {
    if (points.length <= 2) return points.slice();
    const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function flatNm(points) {
    const out = new Float64Array(points.length * 2);
    for (let i = 0; i < points.length; i++) {
      out[i * 2] = points[i][0] * M_TO_NM;
      out[i * 2 + 1] = points[i][1] * M_TO_NM;
    }
    return out;
  }

  // Build the static chart layout in active-runway coordinates (cached per geometry).
  function buildGroundLayout(geo) {
    const G = global.EHEH_GROUND;
    if (!G || typeof G !== 'object') return null;
    const convert = (flat, minPoints, epsM) => {
      if (!flat || flat.length < minPoints * 2) return null;
      const raw = [];
      for (let i = 0; i + 1 < flat.length; i += 2) {
        const a = Number(flat[i]), c = Number(flat[i + 1]);
        if (isFinite(a) && isFinite(c)) raw.push([a, c]);
      }
      if (raw.length < minPoints) return null;
      const simp = simplifyChartPath(raw, epsM);
      if (simp.length < minPoints) return null;
      const pts = new Float64Array(simp.length * 2);
      let sa = 0, sc = 0, minA = Infinity, maxA = -Infinity, minC = Infinity, maxC = -Infinity;
      for (let i = 0; i < simp.length; i++) {
        const q = chartToRunway(geo, simp[i][0], simp[i][1]);
        const a = q.alongM * M_TO_NM, c = q.crossM * M_TO_NM;
        pts[i * 2] = a; pts[i * 2 + 1] = c;
        sa += a; sc += c;
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
      const n = simp.length;
      const cx = (minA + maxA) / 2, cy = (minC + maxC) / 2;
      return {
        pts, along: sa / n, cross: sc / n, cx, cy,
        radius: Math.hypot(maxA - minA, maxC - minC) / 2
      };
    };
    const pavement = [];
    for (const flat of (G.pavement || [])) {
      const p = convert(flat, 3, 0.75);
      if (p) pavement.push(p);
    }
    const lines = [];
    for (const line of (G.lines || [])) {
      if (!line || !Array.isArray(line.p)) continue;
      const p = convert(line.p, 2, 0.75);
      if (p) { p.style = line.c === 1 ? 1 : 0; lines.push(p); }
    }

    // World -> active local shadow direction per metre of height.
    const runOrigin = geo.fromRunway(0, 0);
    const runAlong = geo.fromRunway(1, 0);
    const runCross = geo.fromRunway(0, 1);
    const uax = runAlong.x - runOrigin.x, uay = runAlong.y - runOrigin.y;
    const rcx = runCross.x - runOrigin.x, rcy = runCross.y - runOrigin.y;
    const shadowUX = (-SUN_DIR[0] * uax - SUN_DIR[1] * uay);
    const shadowUY = (-SUN_DIR[0] * rcx - SUN_DIR[1] * rcy);

    const wallPalettes = {
      gable: [[168, 166, 154], [180, 168, 146], [152, 164, 170], [186, 174, 154]],
      flat: [[164, 160, 150], [178, 168, 148], [150, 162, 168], [186, 172, 150], [154, 156, 148]],
      pitched: [[170, 160, 142], [154, 162, 164], [182, 172, 150], [142, 148, 148]]
    };

    const buildings = [];
    const seen = new Set();
    const rawBuildings = G.buildings || [];
    for (let bi = 0; bi < rawBuildings.length; bi++) {
      const b = rawBuildings[bi];
      if (!b || !Array.isArray(b.p)) continue;
      const raw = [];
      let minA = Infinity, minC = Infinity, maxA = -Infinity, maxC = -Infinity;
      for (let i = 0; i + 1 < b.p.length; i += 2) {
        const a = Number(b.p[i]), c = Number(b.p[i + 1]);
        if (!isFinite(a) || !isFinite(c)) continue;
        raw.push([a, c]);
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
      if (raw.length < 3) continue;
      // Deduplicate duplicate chart footprint records by rounded bounding box.
      const key = Math.round(minA) + '|' + Math.round(minC) + '|' + Math.round(maxA) + '|' + Math.round(maxC);
      if (seen.has(key)) continue;
      seen.add(key);

      // Preserve every exact footprint vertex; compute metrics in active runway metres.
      const n = raw.length;
      const pts = new Float64Array(n * 2);
      const xs = new Array(n), ys = new Array(n);
      let sa = 0, sc = 0, bMinA = Infinity, bMaxA = -Infinity, bMinC = Infinity, bMaxC = -Infinity;
      for (let i = 0; i < n; i++) {
        const q = chartToRunway(geo, raw[i][0], raw[i][1]);
        const a = q.alongM * M_TO_NM, c = q.crossM * M_TO_NM;
        pts[i * 2] = a; pts[i * 2 + 1] = c;
        xs[i] = q.alongM; ys[i] = q.crossM;
        sa += a; sc += c;
        if (a < bMinA) bMinA = a;
        if (a > bMaxA) bMaxA = a;
        if (c < bMinC) bMinC = c;
        if (c > bMaxC) bMaxC = c;
      }
      const metrics = polygonMetrics(xs, ys);
      const area = metrics.area;
      const aspect = metrics.aspect;
      const seed = (Math.abs(Math.sin(area * 0.013 + metrics.perimeter * 0.037 + bi * 0.73)) * 10000) % 1;
      let hM, roofType, ridgeM = 0;
      if (area >= 2000) {
        hM = 14 + 6 * clamp((area - 2000) / 6500, 0, 1) + seed * 1.5;
        roofType = (aspect >= 1.25 && metrics.length >= 30) ? 'gable' : 'flat';
        ridgeM = roofType === 'gable' ? 2 + seed * 1.6 : 0;
      } else if (area >= 500) {
        hM = 8 + 4.2 * clamp((area - 500) / 1500, 0, 1) + seed * 1.3;
        roofType = 'flat';
      } else {
        hM = 4 + 3.0 * clamp(area / 500, 0, 1) + seed * 0.9;
        roofType = area >= 100 ? 'pitched' : 'flat';
        if (roofType === 'pitched') ridgeM = 0.7 + seed * 0.8;
      }
      hM = Math.round(clamp(hM, 4, 24) * 10) / 10;
      const wallPal = wallPalettes[roofType] || wallPalettes.flat;
      const wallColor = wallPal[Math.floor(seed * wallPal.length) % wallPal.length].slice();
      const roofColor = roofType === 'gable' ? [112, 120, 124] :
        (roofType === 'pitched' ? [104, 88, 76] : [130, 138, 140]);
      const eaveFt = hM * M_TO_FT;
      const ridgeFt = ridgeM * M_TO_FT;
      const totalM = hM + ridgeM;

      const cAlongNm = metrics.cx * M_TO_NM, cCrossNm = metrics.cy * M_TO_NM;
      const ux = metrics.ux, uy = metrics.uy;
      const vx = -uy, vy = ux;
      const roofInset = new Float64Array(n * 2);
      for (let i = 0; i < n; i++) {
        roofInset[i * 2] = cAlongNm + (pts[i * 2] - cAlongNm) * 0.82;
        roofInset[i * 2 + 1] = cCrossNm + (pts[i * 2 + 1] - cCrossNm) * 0.82;
      }
      let ridge = null;
      if (roofType === 'gable' || roofType === 'pitched') {
        const halfL = Math.max(1.2, metrics.length * (roofType === 'gable' ? 0.40 : 0.32));
        const halfW = Math.max(0.8, metrics.width * (roofType === 'gable' ? 0.34 : 0.30));
        const local = (du, dv) => [
          (metrics.cx + ux * du + vx * dv) * M_TO_NM,
          (metrics.cy + uy * du + vy * dv) * M_TO_NM
        ];
        ridge = {
          base: new Float64Array([
            ...local(-halfL, -halfW), ...local(halfL, -halfW),
            ...local(halfL, halfW), ...local(-halfL, halfW)
          ]),
          r0: local(-halfL, 0), r1: local(halfL, 0)
        };
      }
      const details = [];
      if (roofType === 'flat' && area >= 650 && metrics.length > 6 && metrics.width > 6) {
        const count = area >= 2000 ? 2 : 1;
        const offs = count === 2 ? [-metrics.length * 0.18, metrics.length * 0.18] : [0];
        const dHalfL = clamp(metrics.length * 0.10, 1.5, 5.0);
        const dHalfW = clamp(metrics.width * 0.14, 1.2, 4.0);
        for (const off of offs) {
          const local = (du, dv) => [
            (metrics.cx + ux * du + vx * dv) * M_TO_NM,
            (metrics.cy + uy * du + vy * dv) * M_TO_NM
          ];
          details.push({
            pts: new Float64Array([
              ...local(off - dHalfL, -dHalfW), ...local(off + dHalfL, -dHalfW),
              ...local(off + dHalfL, dHalfW), ...local(off - dHalfL, dHalfW)
            ]),
            hFt: (0.8 + seed * 0.6) * M_TO_FT
          });
        }
      }
      const shadowOffM = totalM * 0.82;
      const shAlong = shadowUX * shadowOffM, shCross = shadowUY * shadowOffM;
      const hullPts = [];
      const contactPts = [];
      const world = new Array(n);
      const elevs = new Float64Array(n);
      let eaveElevSum = 0;
      for (let i = 0; i < n; i++) {
        contactPts.push([xs[i], ys[i]]);
        hullPts.push([xs[i], ys[i]]);
        hullPts.push([xs[i] + shAlong, ys[i] + shCross]);
        world[i] = geo.fromRunway(pts[i * 2], pts[i * 2 + 1]);
        const elev = geo.surfaceElevFt(pts[i * 2]);
        elevs[i] = elev;
        eaveElevSum += elev + eaveFt;
      }
      buildings.push({
        pts, world, elevs, along: sa / n, cross: sc / n,
        cx: (bMinA + bMaxA) / 2, cy: (bMinC + bMaxC) / 2,
        radius: Math.hypot(bMaxA - bMinA, bMaxC - bMinC) / 2,
        areaM2: area, perimeterM: metrics.perimeter,
        lengthM: metrics.length, widthM: metrics.width, aspect,
        angle: metrics.angle, centerAlongNm: cAlongNm, centerCrossNm: cCrossNm,
        hM, eaveFt, ridgeFt, totalMFt: totalM * M_TO_FT, hFt: totalM * M_TO_FT,
        eaveElev: eaveElevSum / n,
        roofType, ridgeM, ridge, roofInset, details, wallColor, roofColor,
        roofInsetFt: 0.25 * M_TO_FT,
        contactPts: flatNm(convexHull(contactPts)),
        shadowPts: flatNm(convexHull(hullPts))
      });
    }

    // EHEH control tower placed at the TWR/terminal cluster near chart A 1648, C 401.
    const towerChartA = 1648, towerChartC = 401;
    const tq = chartToRunway(geo, towerChartA, towerChartC);
    const towerRadiusM = 4.0;
    const towerPts = [];
    for (let k = 0; k < 8; k++) {
      const ang = k * Math.PI / 4;
      towerPts.push([tq.alongM + Math.cos(ang) * towerRadiusM, tq.crossM + Math.sin(ang) * towerRadiusM]);
    }
    const towerShaftM = 36, towerCabM = 4.4, towerCapM = 1.0, towerMastM = 5.8;
    const towerTotalM = towerShaftM + towerCabM + towerCapM + towerMastM;
    const tShadowOffM = towerTotalM * 0.74;
    const tShadowPts = [];
    for (const p of towerPts) {
      tShadowPts.push(p);
      tShadowPts.push([p[0] + shadowUX * tShadowOffM, p[1] + shadowUY * tShadowOffM]);
    }
    const tower = {
      chartA: towerChartA, chartC: towerChartC,
      along: tq.alongM * M_TO_NM, cross: tq.crossM * M_TO_NM,
      cx: tq.alongM * M_TO_NM, cy: tq.crossM * M_TO_NM,
      centerAlongM: tq.alongM, centerCrossM: tq.crossM,
      radius: 6.5 * M_TO_NM,
      shaftFt: towerShaftM * M_TO_FT,
      cabBottomFt: towerShaftM * M_TO_FT,
      cabTopFt: (towerShaftM + towerCabM) * M_TO_FT,
      capTopFt: (towerShaftM + towerCabM + towerCapM) * M_TO_FT,
      mastTopFt: towerTotalM * M_TO_FT,
      totalM: towerTotalM, hFt: towerTotalM * M_TO_FT,
      contactPts: flatNm(convexHull(towerPts)),
      shadowPts: flatNm(convexHull(tShadowPts))
    };
    return { pavement, lines, buildings, tower };
  }

  // EHEH AD 2.12 / IAC 9 values used by the trainer.
  const DEFAULTS = {
    thrElevFt: 67,
    endElevFt: 74,
    ldaM: 2757,
    widthM: 45,
    displacedM: 244,
    rdhFt: 50,
    gsDeg: 3,
    ehoDmeAtThrNm: 0.2,
    locHalfAngleDeg: 2.5,
    // 700 ft localizer course width at the threshold means a 350 ft half-scale.
    locHalfWidthFt: 350,
    gsDotDeg: 0.15,
    approachLightLengthM: 869,
    approachLightLengthMByRunway: { '03': 892, '21': 869 },
    papiGsDeg: 3,
    papiMehtFt: 54,
    papiSide: 'left',
    papiAlongM: 300,
    papiCrossOffsetM: 22,
    papiSpacingM: 5.5,
    edgeLightSpacingM: 30,
    yellowEdgeM: 600,
    thresholdStripes: 12,
    // Fixed viewport values for the visible windshield band (desktop 122 px, mobile full strip).
    desktopVisibleHeight: 122
  };

  function createGeometry(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const runwayId = runwayIdForInbound(o.inboundTrueDeg);
    if (!(opts && opts.approachLightLengthM != null)) {
      o.approachLightLengthM = o.approachLightLengthMByRunway &&
        o.approachLightLengthMByRunway[runwayId] != null
        ? Number(o.approachLightLengthMByRunway[runwayId])
        : o.approachLightLengthM;
    }
    const thr = o.thr;
    const inboundRad = o.inboundTrueDeg * DEG;
    const ux = Math.sin(inboundRad), uy = Math.cos(inboundRad); // landing direction
    const rx = Math.cos(inboundRad), ry = -Math.sin(inboundRad); // right of inbound
    const ldaNm = o.ldaM * M_TO_NM;
    const widthNm = o.widthM * M_TO_NM;
    const displacedNm = o.displacedM * M_TO_NM;
    const gsTan = Math.tan(o.gsDeg * DEG);
    const halfWidthNm = widthNm / 2;
    const papiAlongM = o.papiAlongM;
    const papiAlongNm = papiAlongM * M_TO_NM;
    const papiCrossNm = -(halfWidthNm + o.papiCrossOffsetM * M_TO_NM);
    // PAPI optical plane passes through the threshold at MEHT 54 ft on 3 deg.
    const papiUnitAltFt = o.thrElevFt + o.papiMehtFt -
      papiAlongM * M_TO_FT * Math.tan(o.papiGsDeg * DEG);
    const papiUnitUpFt = papiUnitAltFt - geoSurfaceElev(papiAlongNm);

    function geoSurfaceElev(alongNm) {
      const frac = clamp(alongNm / ldaNm, 0, 1);
      return o.thrElevFt + (o.endElevFt - o.thrElevFt) * frac;
    }

    const geo = {
      opts: o,
      thr,
      inboundTrueDeg: o.inboundTrueDeg,
      varDeg: o.varDeg || 0,
      ldaNm,
      widthNm,
      halfWidthNm,
      displacedNm,
      rdhFt: o.rdhFt,
      gsTan,
      thrElevFt: o.thrElevFt,
      endElevFt: o.endElevFt,
      runwayId,
      alsLengthM: o.approachLightLengthM,
      papi: {
        side: o.papiSide, gsDeg: o.papiGsDeg, mehtFt: o.papiMehtFt,
        alongM: papiAlongM, alongNm: papiAlongNm,
        crossNm: papiCrossNm, spacingNm: o.papiSpacingM * M_TO_NM,
        unitAltFt: papiUnitAltFt, unitUpFt: papiUnitUpFt
      },
      chartToRunway(aM, cM) {
        return chartToRunway(geo, aM, cM);
      },
      fromRunway(alongNm, crossNm) {
        return {
          x: thr.x + ux * alongNm + rx * crossNm,
          y: thr.y + uy * alongNm + ry * crossNm
        };
      },
      toRunway(x, y) {
        const dx = x - thr.x, dy = y - thr.y;
        return { alongNm: dx * ux + dy * uy, crossNm: dx * rx + dy * ry };
      },
      surfaceElevFt(alongNm) {
        return geoSurfaceElev(alongNm);
      },
      // True 3 degree path through the threshold at RDH. Valid on the approach side.
      pathAltFt(alongNm) {
        return o.thrElevFt + o.rdhFt + (-alongNm) * gsTan * FT_PER_NM;
      },
      pathAltAt(x, y) {
        return geo.pathAltFt(geo.toRunway(x, y).alongNm);
      },
      raFt(altFt, x, y) {
        const r = geo.toRunway(x, y);
        return altFt - geo.surfaceElevFt(r.alongNm);
      },
      papiUnitPosition(index) {
        const crossNm = papiCrossNm - index * o.papiSpacingM * M_TO_NM;
        const w = geo.fromRunway(papiAlongNm, crossNm);
        return { alongNm: papiAlongNm, crossNm, x: w.x, y: w.y, altFt: papiUnitAltFt };
      },
      papiUnitAngleDeg(index, x, y, altFt) {
        const u = geo.papiUnitPosition(index);
        const horizFt = Math.hypot((u.x - x) * FT_PER_NM, (u.y - y) * FT_PER_NM);
        return Math.atan2((Number(altFt) || 0) - u.altFt, Math.max(1, horizFt)) / DEG;
      },
      papiUnitWhite(index, x, y, altFt) {
        const threshold = o.papiGsDeg + 0.45 - index * 0.30;
        return geo.papiUnitAngleDeg(index, x, y, altFt) > threshold;
      },
      // Lateral localizer deviation in dots. A 350 ft half-scale at the threshold
      // prevents pegging within 1 NM while retaining angular sensitivity farther out.
      locDots(x, y) {
        const r = geo.toRunway(x, y);
        const before = Math.max(0, -r.alongNm);
        const halfScaleNm = Math.max(
          o.locHalfWidthFt / FT_PER_NM,
          before * Math.tan(o.locHalfAngleDeg * DEG)
        );
        return clamp((-r.crossNm / halfScaleNm) * 3, -3, 3);
      },
      gsAngleDeg(x, y, altFt) {
        const r = geo.toRunway(x, y);
        const pathAlt = geo.pathAltFt(r.alongNm);
        const horizontalFt = Math.max(0.05, -r.alongNm) * FT_PER_NM;
        return Math.atan2(altFt - pathAlt, horizontalFt) / DEG;
      },
      gsDots(x, y, altFt) {
        return clamp(geo.gsAngleDeg(x, y, altFt) / o.gsDotDeg, -3, 3);
      }
    };
    return geo;
  }

  function createView(canvas) {
    const ctx = canvas.getContext('2d');
    const sprites = {};
    let grainPattern = null;
    let cachedLayout = null, cachedLayoutGeo = null, cachedLayoutGround = null;
    const HAZE = [170, 178, 184];
    const SKY_TOP = [91, 108, 124];
    const SKY_HORIZON = [190, 197, 202];

    function mix(a, b, t) {
      const u = clamp(t, 0, 1);
      return a.map((v, i) => Math.round(v + (b[i] - v) * u));
    }
    function rgba(c, a) {
      return `rgba(${c[0]},${c[1]},${c[2]},${a == null ? 1 : a})`;
    }
    function makeSprite(color) {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, rgba(color, 1));
      grad.addColorStop(0.18, rgba(color, 0.95));
      grad.addColorStop(0.42, rgba(color, 0.45));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
      return c;
    }
    function sprite(name, color) {
      if (!sprites[name]) sprites[name] = makeSprite(color);
      return sprites[name];
    }

    function clipScreenPoly(poly, x0, y0, x1, y1) {
      let pts = poly;
      const planes = [
        [(p) => p[0] >= x0, (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + (b[1] - a[1]) * t]; }],
        [(p) => p[0] <= x1, (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + (b[1] - a[1]) * t]; }],
        [(p) => p[1] >= y0, (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y0]; }],
        [(p) => p[1] <= y1, (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y1]; }]
      ];
      for (let k = 0; k < planes.length; k++) {
        if (!pts.length) return [];
        const inside = planes[k][0], intersect = planes[k][1];
        const next = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const ain = inside(a), bin = inside(b);
          if (ain) next.push(a);
          if (ain !== bin) next.push(intersect(a, b));
        }
        pts = next;
      }
      return pts;
    }

    function clipSegment2D(x0, y0, x1, y1, minX, minY, maxX, maxY) {
      let t0 = 0, t1 = 1;
      const dx = x1 - x0, dy = y1 - y0;
      const p = [-dx, dx, -dy, dy];
      const q = [x0 - minX, maxX - x0, y0 - minY, maxY - y0];
      for (let i = 0; i < 4; i++) {
        if (p[i] === 0) {
          if (q[i] < 0) return null;
        } else {
          const r = q[i] / p[i];
          if (p[i] < 0) {
            if (r > t1) return null;
            if (r > t0) t0 = r;
          } else {
            if (r < t0) return null;
            if (r < t1) t1 = r;
          }
        }
      }
      return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
    }

    function draw(geo, pose, opts) {
      if (!ctx) return;
      const W = canvas.width, H = canvas.height;
      const mobile = !!(opts && opts.mobile);
      const o = geo.opts || DEFAULTS;
      const visibleHeight = opts && Number.isFinite(opts.visibleHeight)
        ? clamp(opts.visibleHeight, 1, H)
        : o.desktopVisibleHeight;
      // Fixed perspective: no runway auto-framing. Headings, crab, turns and pitch
      // move the runway out of view naturally; vpX stays screen-centred (captain view).
      const view = {
        W, H,
        vpX: W / 2,
        vpY: mobile ? 25 : 0,
        fx: mobile ? 680 : 1000,
        fy: mobile ? 680 : 1000,
        f: mobile ? 680 : 1000,
        maskY: mobile ? H : visibleHeight
      };
      const weatherWx = pose.weather || null;
      // Frame-level optics shared with weatherOptics(), using slant distance
      // and the dense OVC layer along each sightline.
      const raNow = Math.max(0, Number(pose.raFt) || 0);
      const optics = createOpticsModel(weatherWx, raNow);
      const visM = optics.visibilityM;
      const cloudVeil = optics.cloudVeil;
      if (cloudVeil === 1) {
        // Fully immersed. Avoid drawing a faint horizon or chart shadows.
        ctx.fillStyle = rgba(HAZE, 1);
        ctx.fillRect(0, 0, W, view.maskY);
        ctx.fillStyle = '#0a0f14';
        ctx.fillRect(0, view.maskY, W, H - view.maskY);
        return;
      }
      const surfaceTransAtM = (distM) => optics.transmission(distM, false);
      const lightTransAtM = (distM) => optics.transmission(distM, true);
      const surfaceObscAtM = (distM) => 1 - surfaceTransAtM(distM);
      const horizonMist = 1 - Math.exp(-2.4 * 1800 / visM);
      const horizonHaze = clamp(0.06 + 0.34 * horizonMist + cloudVeil * 0.28, 0, 0.7);
      const layoutMix = (distNm, extra) => clamp(surfaceObscAtM(Math.max(0, distNm || 0) * 1852) + (extra || 0), 0, 1);
      const layoutTone = (c, distNm, extra) => mix(c, HAZE, layoutMix(distNm, extra));
      const structureTone = (c, distNm) => mix(c, HAZE, layoutMix(distNm, 0));
      const cssParseCache = new Map();
      const parseCssColor = (css) => {
        let parsed = cssParseCache.get(css);
        if (parsed !== undefined) return parsed;
        const m = /^rgba?\(([^)]+)\)$/.exec(css);
        if (!m) {
          cssParseCache.set(css, null);
          return null;
        }
        const parts = m[1].split(',').map(Number);
        if (parts.length < 3 || parts.some((v) => !isFinite(v))) {
          cssParseCache.set(css, null);
          return null;
        }
        parsed = [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
        cssParseCache.set(css, parsed);
        return parsed;
      };
      const fogCss = (css, obsc) => {
        if (!css || typeof css !== 'string' || obsc <= 0.0005) return css;
        const parts = parseCssColor(css);
        if (!parts) return css;
        const u = clamp(obsc, 0, 1);
        return `rgba(${Math.round(parts[0] + (HAZE[0] - parts[0]) * u)},${Math.round(parts[1] + (HAZE[1] - parts[1]) * u)},${Math.round(parts[2] + (HAZE[2] - parts[2]) * u)},${parts[3]})`;
      };
      const groundData = global.EHEH_GROUND;
      if (cachedLayoutGeo !== geo || cachedLayoutGround !== groundData) {
        cachedLayout = buildGroundLayout(geo);
        cachedLayoutGeo = geo;
        cachedLayoutGround = groundData;
      }
      const layout = cachedLayout;
      const groundTexture = () => {
        if (grainPattern || !ctx.createPattern) return grainPattern;
        const tile = document.createElement('canvas');
        tile.width = tile.height = 96;
        const g = tile.getContext('2d');
        let seed = 1337;
        const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        for (let i = 0; i < 260; i++) {
          const x = rnd() * 96, y = rnd() * 96, len = 1 + rnd() * 4;
          g.strokeStyle = rnd() > 0.5 ? 'rgba(32,52,34,0.22)' : 'rgba(206,214,166,0.16)';
          g.lineWidth = 0.6 + rnd() * 0.7;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rnd() - 0.5) * 1.2); g.stroke();
        }
        grainPattern = ctx.createPattern(tile, 'repeat');
        return grainPattern;
      };

      // Camera basis: world east/north/up. Pitch up and roll right tilt the view.
      const hdg = (pose.hdgMag + geo.varDeg) * DEG;
      const pitch = pose.pitchDeg * DEG;
      const roll = pose.rollDeg * DEG;
      const F = [Math.sin(hdg), Math.cos(hdg), 0];
      const R = [Math.cos(hdg), -Math.sin(hdg), 0];
      const U = [0, 0, 1];
      const Fp = [F[0] * Math.cos(pitch) + U[0] * Math.sin(pitch), F[1] * Math.cos(pitch) + U[1] * Math.sin(pitch), F[2] * Math.cos(pitch) + U[2] * Math.sin(pitch)];
      const Up0 = [U[0] * Math.cos(pitch) - F[0] * Math.sin(pitch), U[1] * Math.cos(pitch) - F[1] * Math.sin(pitch), U[2] * Math.cos(pitch) - F[2] * Math.sin(pitch)];
      const Rd = [R[0] * Math.cos(roll) - Up0[0] * Math.sin(roll), R[1] * Math.cos(roll) - Up0[1] * Math.sin(roll), R[2] * Math.cos(roll) - Up0[2] * Math.sin(roll)];
      const Up = [Up0[0] * Math.cos(roll) + R[0] * Math.sin(roll), Up0[1] * Math.cos(roll) + R[1] * Math.sin(roll), Up0[2] * Math.cos(roll) + R[2] * Math.sin(roll)];
      const eyeAlt = pose.altFt + 18;

      function projectWorld(eastNm, northNm, upFt) {
        const dx = (eastNm - pose.x) * FT_PER_NM;
        const dy = (northNm - pose.y) * FT_PER_NM;
        const dz = upFt - eyeAlt;
        return [
          dx * Rd[0] + dy * Rd[1] + dz * Rd[2],
          dx * Up[0] + dy * Up[1] + dz * Up[2],
          dx * Fp[0] + dy * Fp[1] + dz * Fp[2],
          Math.hypot(dx, dy) * FT_TO_M
        ];
      }
      function projectRunway(alongNm, crossNm, upFt) {
        const p = geo.fromRunway(alongNm, crossNm);
        return projectWorld(p.x, p.y, geo.surfaceElevFt(alongNm) + (upFt || 0));
      }
      function clipNear(points, near) {
        let allFront = true;
        for (let i = 0; i < points.length; i++) {
          if (points[i][2] < near) { allFront = false; break; }
        }
        if (allFront) return points;
        const out = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          const ain = a[2] >= near, bin = b[2] >= near;
          if (ain) out.push(a);
          if (ain !== bin) {
            const t = (near - a[2]) / (b[2] - a[2]);
            const hd = a[3] != null && b[3] != null ? a[3] + (b[3] - a[3]) * t : undefined;
            out.push(hd == null ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near]
              : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near, hd]);
          }
        }
        return out;
      }
      function screen(p) {
        return [view.vpX + view.fx * p[0] / p[2], view.vpY - view.fy * p[1] / p[2]];
      }
      function poly3(points, fill, stroke, lineWidth, alpha) {
        const clipped = clipNear(points, 12);
        if (clipped.length < 3) return;
        ctx.beginPath();
        for (let i = 0; i < clipped.length; i++) {
          const p = screen(clipped[i]);
          if (!isFinite(p[0]) || !isFinite(p[1])) return;
          if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
        }
        ctx.closePath();
        let sumDistM = 0;
        for (let i = 0; i < clipped.length; i++) {
          const p = clipped[i];
          sumDistM += p[3] != null ? p[3] : Math.hypot(p[0], p[1]) * 0.3048;
        }
        const obsc = surfaceObscAtM(sumDistM / clipped.length);
        if (fill) {
          const isCss = typeof fill === 'string';
          ctx.fillStyle = isCss ? fogCss(fill, obsc) : fill;
          ctx.globalAlpha = (alpha == null ? 1 : alpha) * (isCss ? 1 : (1 - obsc));
          ctx.fill();
        }
        if (stroke) {
          ctx.strokeStyle = typeof stroke === 'string' ? fogCss(stroke, obsc) : stroke;
          ctx.lineWidth = lineWidth || 1;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      function quadRunway(a0, a1, c0, c1, up0, up1, fill, stroke, lw, alpha) {
        poly3([
          projectRunway(a0, c0, up0 || 0),
          projectRunway(a0, c1, up0 || 0),
          projectRunway(a1, c1, up1 || 0),
          projectRunway(a1, c0, up1 || 0)
        ], fill, stroke, lw, alpha);
      }
      function circleAtRunway(alongNm, crossNm, upFt, colorName, colorRgb, sizePx, alpha) {
        const p = projectRunway(alongNm, crossNm, upFt);
        if (p[2] <= 12) return;
        const s = screen(p);
        if (s[0] < -40 || s[0] > W + 40 || s[1] < -40 || s[1] > H + 40) return;
        const z = p[2];
        const base = clamp(view.fy * (sizePx || 3.5) / z, mobile ? 0.9 : 1.2, mobile ? 4.2 : 6.5);
        const img = sprite(colorName, colorRgb);
        const distM = p[3] != null ? p[3] : Math.hypot(p[0], p[1]) * 0.3048;
        const trans = lightTransAtM(distM);
        if (trans < 0.01) return;
        ctx.globalAlpha = (alpha == null ? 1 : alpha) * clamp(Math.pow(trans, 0.78), 0, 1);
        ctx.drawImage(img, s[0] - base * 2.2, s[1] - base * 2.2, base * 4.4, base * 4.4);
        ctx.globalAlpha = 1;
      }

      // ----- Sky and soft overcast -----
      ctx.clearRect(0, 0, W, H);
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      const skyMix = clamp(0.08 + 0.35 * horizonMist + cloudVeil * 0.92, 0, 1);
      sky.addColorStop(0, rgba(mix(SKY_TOP, HAZE, skyMix), 1));
      sky.addColorStop(mobile ? 0.5 : 0.42, rgba(mix(SKY_HORIZON, HAZE, clamp(skyMix + 0.08, 0, 1)), 1));
      sky.addColorStop(1, rgba(mix([96, 106, 102], HAZE, clamp(horizonMist * 0.45 + cloudVeil, 0, 1)), 1));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(view.vpX, view.vpY, 4, view.vpX, view.vpY, W * 0.6);
      const glowFade = 1 - cloudVeil;
      glow.addColorStop(0, `rgba(225,229,230,${(0.20 + horizonHaze * 0.55) * glowFade})`);
      glow.addColorStop(0.45, `rgba(200,207,211,${(0.07 + horizonHaze * 0.28) * glowFade})`);
      glow.addColorStop(1, 'rgba(180,190,196,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // ----- Ground / textured airfield -----
      const grassBase = [70, 86, 64];
      quadRunway(-4.5, 2.6, -2.2, 2.4, -1.2, -1.2, rgba(grassBase, 1));
      const fieldPalette = [[79, 94, 67], [88, 98, 66], [68, 84, 64], [96, 92, 65], [74, 89, 59], [83, 101, 74]];
      for (let i = 0; i < 16; i++) {
        const a0 = -2.55 + i * 0.30, a1 = a0 + 0.30;
        for (let j = 0; j < 12; j++) {
          const c0 = -0.52 + j * 0.105, c1 = c0 + 0.105;
          const idx = (i * 7 + j * 11 + (i * j) % 3) % fieldPalette.length;
          quadRunway(a0, a1, c0, c1, -1.1, -1.1, rgba(fieldPalette[idx], 0.82));
          // Fine cultivation strips break up flat plots.
          if ((i + j) % 2 === 0) {
            quadRunway(a0 + 0.08, a0 + 0.105, c0, c1, -1.09, -1.09, rgba([45, 61, 42], 0.22));
          }
        }
      }
      const grain = groundTexture();
      if (grain) {
        poly3([
          projectRunway(-4.5, -2.2, -1.15), projectRunway(-4.5, 2.4, -1.15),
          projectRunway(2.6, 2.4, -1.15), projectRunway(2.6, -2.2, -1.15)
        ], grain, null, 1, 0.7);
      }
      // Bright mown grass shoulders and mowing stripes.
      const shoulder = [94, 111, 78];
      for (const side of [-1, 1]) {
        quadRunway(-0.28, 1.55, side * 0.032, side * 0.17, -1.03, -1.03, rgba(shoulder, 0.9));
        for (let k = 1; k <= 5; k++) {
          const c0 = side * (0.033 + k * 0.0105);
          const c1 = c0 + side * 0.0045;
          const stripe = [86 + (k % 2) * 9, 104 + (k % 2) * 6, 74 + (k % 2) * 4];
          quadRunway(-0.6, 1.8, c0, c1, -1.02, -1.02, rgba(stripe, 0.6));
        }
      }

      // Soft treeline ribbons: continuous silhouettes blended into atmospheric haze.
      // Kept well outside the EHEH chart layout bounds so they never cross aprons/taxiways.
      function treeRibbon(pointsBottom, pointsTop, color) {
        poly3(pointsBottom.concat(pointsTop.slice().reverse()), color);
      }
      const treeCrossNm = 0.95;
      for (const side of [-1, 1]) {
        for (let chunk = 0; chunk < 4; chunk++) {
          const a0 = -2.45 + chunk * 1.0, a1 = Math.min(1.6, a0 + 1.0);
          const bottom = [], top = [];
          const steps = 18;
          for (let k = 0; k <= steps; k++) {
            const a = a0 + (a1 - a0) * k / steps;
            const c = side * (treeCrossNm + 0.0015 * Math.sin(a * 31 + side));
            const h = 22 + 5 * Math.abs(Math.sin(a * 57 + side)) + 2.2 * Math.sin(a * 121 + chunk);
            bottom.push(projectRunway(a, c, 0));
            top.push(projectRunway(a, c, h));
          }
          treeRibbon(bottom, top, rgba([25, 43, 33], 0.94));
        }
      }
      // Far-end treeline beyond the stop end and beyond the chart layout.
      const farTreeAlongNm = 2.25;
      for (let chunk = 0; chunk < 2; chunk++) {
        const c0 = -0.28 + chunk * 0.28, c1 = c0 + 0.28;
        const bottom = [], top = [];
        for (let k = 0; k <= 16; k++) {
          const c = c0 + (c1 - c0) * k / 16;
          const h = 23 + 6 * Math.abs(Math.sin(c * 190 + chunk)) + 2 * Math.sin(c * 390);
          bottom.push(projectRunway(farTreeAlongNm, c, 0));
          top.push(projectRunway(farTreeAlongNm, c, h));
        }
        treeRibbon(bottom, top, rgba([27, 44, 34], 0.9));
      }

      // Distance haze layer over terrain/trees; chart structures are composited after it
      // so buildings and the tower are not washed out by the atmospheric band.
      const hz = ctx.createLinearGradient(0, Math.max(0, view.vpY - 4), 0, Math.max(30, view.vpY + (mobile ? H * 0.72 : view.maskY)));
      const hazeA = horizonHaze;
      hz.addColorStop(0, rgba(HAZE, clamp(hazeA * 1.12, 0, 0.66)));
      hz.addColorStop(0.32, rgba(HAZE, hazeA * 0.72));
      hz.addColorStop(0.7, rgba(HAZE, hazeA * 0.26));
      hz.addColorStop(1, rgba(HAZE, 0));
      ctx.fillStyle = hz;
      ctx.fillRect(0, 0, W, H);

      // ----- EHEH chart ground layout (AD 2 ADC, AIRAC AMDT 13/2026) -----
      // Cull distant fine linework independently of projected tower/building size.
      let chartFarLod = false;
      if (layout && pose.altFt > 2500) {
        const cr = geo.toRunway(pose.x, pose.y);
        chartFarLod = Math.hypot(cr.alongNm - 0.75, cr.crossNm) > 3.5;
      }
      if (layout) {
        const groundNear = 12;
        const runOrigin = geo.fromRunway(0, 0);
        const runAlong = geo.fromRunway(1, 0);
        const runCross = geo.fromRunway(0, 1);
        const uax = runAlong.x - runOrigin.x, uay = runAlong.y - runOrigin.y;
        const rcx = runCross.x - runOrigin.x, rcy = runCross.y - runOrigin.y;
        const camRun = geo.toRunway(pose.x, pose.y);
        const camFAlong = F[0] * uax + F[1] * uay;
        const camFCross = F[0] * rcx + F[1] * rcy;
        const behind = (item) => (
          (item.cx - camRun.alongNm) * camFAlong +
          (item.cy - camRun.crossNm) * camFCross
        ) < -item.radius - 0.015;
        const drawCameraPoly = (cam, fill, fillAlpha, stroke, strokeAlpha, lineWidth) => {
          let allFront = true;
          for (let i = 0; i < cam.length; i++) {
            if (cam[i][2] < groundNear) { allFront = false; break; }
          }
          let poly, scr;
          if (allFront) {
            scr = new Array(cam.length);
            let allInside = true;
            const maxY = view.maskY + 2;
            for (let i = 0; i < cam.length; i++) {
              const p = screen(cam[i]);
              if (!isFinite(p[0]) || !isFinite(p[1])) return;
              scr[i] = p;
              if (p[0] < -2 || p[0] > W + 2 || p[1] < -2 || p[1] > maxY) allInside = false;
            }
            poly = allInside ? scr : clipScreenPoly(scr, -2, -2, W + 2, maxY);
          } else {
            const clipped = clipNear(cam, groundNear);
            if (clipped.length < 3) return;
            scr = new Array(clipped.length);
            for (let i = 0; i < clipped.length; i++) {
              const p = screen(clipped[i]);
              if (!isFinite(p[0]) || !isFinite(p[1])) return;
              scr[i] = p;
            }
            poly = clipScreenPoly(scr, -2, -2, W + 2, view.maskY + 2);
          }
          if (poly.length < 3) return;
          ctx.beginPath();
          for (let i = 0; i < poly.length; i++) {
            if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]);
            else ctx.lineTo(poly[i][0], poly[i][1]);
          }
          ctx.closePath();
          if (fill) { ctx.fillStyle = fill; ctx.globalAlpha = fillAlpha == null ? 1 : fillAlpha; ctx.fill(); }
          if (stroke) {
            ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth || 1;
            ctx.globalAlpha = strokeAlpha == null ? (fillAlpha == null ? 1 : fillAlpha) : strokeAlpha;
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        };
        const drawGroundPoly = (pts, fill, fillAlpha, stroke, strokeAlpha, lineWidth) => {
          const n = pts.length / 2;
          if (n < 3) return;
          const cam = new Array(n);
          for (let i = 0, k = 0; i < n; i++, k += 2) {
            cam[i] = projectRunway(pts[k], pts[k + 1], 0);
          }
          drawCameraPoly(cam, fill, fillAlpha, stroke, strokeAlpha, lineWidth);
        };
        const appendGroundLine = (path, pts) => {
          const n = pts.length / 2;
          if (n < 2) return;
          let prev = projectRunway(pts[0], pts[1], 0);
          for (let i = 1; i < n; i++) {
            const cur = projectRunway(pts[i * 2], pts[i * 2 + 1], 0);
            let a = prev, b = cur;
            if (a[2] >= groundNear || b[2] >= groundNear) {
              if (a[2] < groundNear) {
                const t = (groundNear - a[2]) / (b[2] - a[2]);
                a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, groundNear];
              } else if (b[2] < groundNear) {
                const t = (groundNear - a[2]) / (b[2] - a[2]);
                b = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, groundNear];
              }
              const sa = screen(a), sb = screen(b);
              if (isFinite(sa[0]) && isFinite(sa[1]) && isFinite(sb[0]) && isFinite(sb[1])) {
                const seg = clipSegment2D(sa[0], sa[1], sb[0], sb[1], -2, -2, W + 2, view.maskY + 2);
                if (seg) {
                  path.moveTo(seg[0], seg[1]);
                  path.lineTo(seg[2], seg[3]);
                }
              }
            }
            prev = cur;
          }
        };
        const drawCamLine = (p0, p1, color, width, alpha) => {
          if (p0[2] < groundNear && p1[2] < groundNear) return;
          let a = p0, b = p1;
          if (a[2] < groundNear) {
            const t = (groundNear - a[2]) / (b[2] - a[2]);
            a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, groundNear];
          } else if (b[2] < groundNear) {
            const t = (groundNear - a[2]) / (b[2] - a[2]);
            b = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, groundNear];
          }
          const sa = screen(a), sb = screen(b);
          if (!isFinite(sa[0]) || !isFinite(sa[1]) || !isFinite(sb[0]) || !isFinite(sb[1])) return;
          const seg = clipSegment2D(sa[0], sa[1], sb[0], sb[1], -2, -2, W + 2, view.maskY + 2);
          if (!seg) return;
          ctx.beginPath();
          ctx.moveTo(seg[0], seg[1]);
          ctx.lineTo(seg[2], seg[3]);
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.globalAlpha = alpha;
          ctx.stroke();
          ctx.globalAlpha = 1;
        };
        const depthAt = (alongNm, crossNm) => {
          const w = geo.fromRunway(alongNm, crossNm);
          return Math.hypot(w.x - pose.x, w.y - pose.y);
        };

        // Paved taxiways, aprons and platforms.
        const pavementPalette = [[96, 102, 103], [86, 92, 94], [104, 108, 107], [80, 86, 88]];
        for (let i = 0; !chartFarLod && i < layout.pavement.length; i++) {
          const poly = layout.pavement[i];
          if (behind(poly)) continue;
          const dist = depthAt(poly.along, poly.cross);
          const base = pavementPalette[i % pavementPalette.length];
          drawGroundPoly(poly.pts,
            rgba(layoutTone(base, dist, 0.02), 1), 0.95,
            rgba(layoutTone([44, 50, 52], dist, 0.02), 1), 0.58,
            mobile ? 0.8 : 1);
        }

        // Roads, perimeter tracks and pavement outlines, batched by fog band.
        const lineWidth = mobile ? 0.8 : 1.05;
        const lineBatches = new Map();
        for (let i = 0; !chartFarLod && i < layout.lines.length; i++) {
          const line = layout.lines[i];
          if (behind(line)) continue;
          const dist = depthAt(line.along, line.cross);
          const band = Math.round(layoutMix(dist, 0.02) * 20);
          const key = line.style + ':' + band;
          let batch = lineBatches.get(key);
          if (!batch) {
            batch = { path: new Path2D(), style: line.style, band };
            lineBatches.set(key, batch);
          }
          appendGroundLine(batch.path, line.pts);
        }
        lineBatches.forEach((batch) => {
          const base = batch.style === 1 ? [168, 168, 160] : [56, 62, 64];
          const tone = mix(base, HAZE, Math.min(1, batch.band / 20));
          ctx.strokeStyle = rgba(tone, 1);
          ctx.lineWidth = lineWidth;
          ctx.globalAlpha = batch.style === 1 ? 0.72 : 0.62;
          ctx.stroke(batch.path);
          ctx.globalAlpha = 1;
        });

        // Soft directional ground shadows + wall-base contact darkening.
        // Drawn in the ground pass before runway pavement, so they never paint over the runway.
        const drawGroundShadow = (pts, dist, alpha) => {
          const obsc = layoutMix(dist, 0);
          const tone = mix([12, 18, 22], HAZE, clamp(obsc * 0.22, 0, 0.18));
          drawGroundPoly(pts, rgba(tone, 1), alpha * (1 - obsc), null, 0, 0);
        };
        for (let i = 0; i < layout.buildings.length; i++) {
          const b = layout.buildings[i];
          if (behind(b)) continue;
          const center = geo.fromRunway(b.cx, b.cy);
          const distNm = Math.hypot(center.x - pose.x, center.y - pose.y);
          if (distNm > 3.2) continue;
          if (b.areaM2 >= 300) drawGroundShadow(b.contactPts, distNm, 0.28);
          if (b.areaM2 >= 80) drawGroundShadow(b.shadowPts, distNm, 0.34);
        }
        if (layout.tower && !behind(layout.tower)) {
          const tc = geo.fromRunway(layout.tower.cx, layout.tower.cy);
          const td = Math.hypot(tc.x - pose.x, tc.y - pose.y);
          if (td <= 3.2) {
            drawGroundShadow(layout.tower.contactPts, td, 0.30);
            drawGroundShadow(layout.tower.shadowPts, td, 0.36);
          }
        }

        // Extruded chart buildings and control tower, sorted far-to-near.
        const bItems = [];
        for (let bi = 0; bi < layout.buildings.length; bi++) {
          const b = layout.buildings[bi];
          if (behind(b)) continue;
          const center = geo.fromRunway(b.cx, b.cy);
          const distNm = Math.hypot(center.x - pose.x, center.y - pose.y);
          const projH = b.hFt * view.fy / Math.max(1, distNm * FT_PER_NM);
          if (projH < (mobile ? 1.2 : 1.45)) continue;
          const n = b.pts.length / 2;
          const baseCam = new Array(n), eaveCam = new Array(n);
          for (let i = 0; i < n; i++) {
            const w = b.world[i];
            const elev = b.elevs[i];
            baseCam[i] = projectWorld(w.x, w.y, elev);
            eaveCam[i] = projectWorld(w.x, w.y, elev + b.eaveFt);
          }
          let area2 = 0;
          for (let i = 0; i < n; i++) {
            const a = b.world[i], c = b.world[(i + 1) % n];
            area2 += a.x * c.y - c.x * a.y;
          }
          const winding = area2 >= 0 ? 1 : -1;
          bItems.push({
            b, n, baseCam, eaveCam, world: b.world, winding, distNm, projH,
            eaveElev: b.eaveElev,
            nearDetail: distNm < 1.9 && projH > 1.6
          });
        }
        if (layout.tower && !behind(layout.tower)) {
          const T = layout.tower;
          const tc = geo.fromRunway(T.cx, T.cy);
          const distNm = Math.hypot(tc.x - pose.x, tc.y - pose.y);
          const projH = T.hFt * view.fy / Math.max(1, distNm * FT_PER_NM);
          if (projH >= 0.8) bItems.push({ tower: T, distNm });
        }
        bItems.sort((a, b) => b.distNm - a.distNm);

        const drawTower = (T, distNm) => {
          const steps = 8, step = Math.PI * 2 / steps;
          const toCamAlongM = camRun.alongNm / M_TO_NM - T.centerAlongM;
          const toCamCrossM = camRun.crossNm / M_TO_NM - T.centerCrossM;
          const ring = (rM, upFt) => {
            const out = [];
            for (let k = 0; k < steps; k++) {
              const ang = k * step;
              const along = T.along + Math.cos(ang) * rM * M_TO_NM;
              const cross = T.cross + Math.sin(ang) * rM * M_TO_NM;
              out.push(projectRunway(along, cross, upFt));
            }
            return out;
          };
          const drawPrismRing = (rBot, rTop, yBot, yTop, baseColor, strokeAlpha) => {
            const bot = ring(rBot, yBot), top = ring(rTop, yTop);
            for (let k = 0; k < steps; k++) {
              const mid = (k + 0.5) * step;
              const nA = Math.cos(mid), nC = Math.sin(mid);
              if (nA * toCamAlongM + nC * toCamCrossM - (rBot + rTop) * 0.5 <= 0) continue;
              const wnx = nA * uax + nC * rcx;
              const wny = nA * uay + nC * rcy;
              const light = 0.62 + 0.42 * clamp(wnx * SUN_DIR[0] + wny * SUN_DIR[1], 0, 1);
              const col = baseColor.map((v) => clamp(Math.round(v * light), 0, 255));
              drawCameraPoly(
                [bot[k], bot[(k + 1) % steps], top[(k + 1) % steps], top[k]],
                rgba(structureTone(col, distNm), 1), 1,
                rgba(structureTone([60, 66, 68], distNm), 1), strokeAlpha, 1
              );
            }
            return top;
          };
          drawPrismRing(4.2, 3.3, 0, T.shaftFt, [142, 138, 128], 0.55);
          const galleryTop = T.shaftFt + 0.55 * M_TO_FT;
          drawPrismRing(6.2, 6.2, T.shaftFt, galleryTop, [104, 108, 108], 0.5);
          drawPrismRing(5.7, 5.7, galleryTop, T.cabTopFt, [24, 48, 60], 0.66);
          const capRing = drawPrismRing(6.5, 6.5, T.cabTopFt, T.capTopFt, [190, 188, 180], 0.48);
          const capElev = geo.surfaceElevFt(T.along) + T.capTopFt;
          if (eyeAlt > capElev) {
            drawCameraPoly(capRing,
              rgba(structureTone([204, 202, 194], distNm), 1), 1,
              rgba(structureTone([92, 98, 100], distNm), 1), 0.42, 1);
          }
          const mastBase = projectRunway(T.along, T.cross, T.capTopFt);
          const mastTop = projectRunway(T.along, T.cross, T.mastTopFt);
          drawCamLine(mastBase, mastTop, rgba(structureTone([58, 64, 68], distNm), 1), mobile ? 1 : 1.35, 0.85);
          if (mastTop[2] > groundNear) {
            const sp = screen(mastTop);
            const beaconTrans = lightTransAtM(distNm * 1852);
            if (beaconTrans > 0.02 && isFinite(sp[0]) && isFinite(sp[1]) && sp[0] > -20 && sp[0] < W + 20 && sp[1] > -20 && sp[1] < view.maskY + 20) {
              const r = clamp(view.fy * 1.1 / Math.max(1, mastTop[2]), 1.7, mobile ? 3.4 : 4.2);
              const beaconAlpha = clamp(0.08 + 0.92 * Math.pow(beaconTrans, 0.7), 0, 1);
              ctx.globalAlpha = beaconAlpha * 0.24;
              ctx.fillStyle = 'rgb(255,72,58)';
              ctx.beginPath(); ctx.arc(sp[0], sp[1], r * 2.5, 0, Math.PI * 2); ctx.fill();
              ctx.globalAlpha = beaconAlpha;
              ctx.beginPath(); ctx.arc(sp[0], sp[1], r, 0, Math.PI * 2); ctx.fill();
              ctx.globalAlpha = 1;
            }
          }
        };

        for (let bi = 0; bi < bItems.length; bi++) {
          const it = bItems[bi];
          if (it.tower) { drawTower(it.tower, it.distNm); continue; }
          const b = it.b;
          if (Math.abs(it.winding) === 0) continue;
          const distNm = it.distNm;
          const wallBase = b.wallColor;
          const wallStroke = [54, 60, 62];
          const lerpCam = (a, b2, t) => [
            a[0] + (b2[0] - a[0]) * t,
            a[1] + (b2[1] - a[1]) * t,
            a[2] + (b2[2] - a[2]) * t
          ];
          for (let i = 0; i < it.n; i++) {
            const j = (i + 1) % it.n;
            const w0 = it.world[i], w1 = it.world[j];
            const dx = w1.x - w0.x, dy = w1.y - w0.y;
            const len = Math.hypot(dx, dy);
            if (len < 1e-9) continue;
            const nx = it.winding * dy / len, ny = -it.winding * dx / len;
            const mx = (w0.x + w1.x) / 2, my = (w0.y + w1.y) / 2;
            if (nx * (pose.x - mx) + ny * (pose.y - my) <= 0) continue;
            const light = 0.60 + 0.46 * clamp(nx * SUN_DIR[0] + ny * SUN_DIR[1], 0, 1);
            const wall = wallBase.map((v) => clamp(Math.round(v * light), 0, 255));
            const wallStrokeCol = (distNm < 1.25 || b.areaM2 >= 1200)
              ? rgba(structureTone(wallStroke, distNm), 1) : null;
            drawCameraPoly(
              [it.baseCam[i], it.baseCam[j], it.eaveCam[j], it.eaveCam[i]],
              rgba(structureTone(wall, distNm), 1), 1,
              wallStrokeCol, wallStrokeCol ? 0.5 : 0, 1
            );
            const wallLenM = len / M_TO_NM;
            if (it.nearDetail && b.areaM2 >= 500 && wallLenM > 8 && distNm < 1.55) {
              const wp = (t, h) => lerpCam(
                lerpCam(it.baseCam[i], it.baseCam[j], t),
                lerpCam(it.eaveCam[i], it.eaveCam[j], t), h
              );
              if (b.roofType === 'gable' && wallLenM > 16) {
                drawCameraPoly([wp(0.32, 0.02), wp(0.68, 0.02), wp(0.68, 0.52), wp(0.32, 0.52)],
                  rgba(structureTone([70, 76, 80], distNm), 1), 0.42, null, 0, 0);
                drawCameraPoly([wp(0.12, 0.66), wp(0.88, 0.66), wp(0.88, 0.77), wp(0.12, 0.77)],
                  rgba(structureTone([46, 60, 70], distNm), 1), 0.56, null, 0, 0);
              } else {
                drawCameraPoly([wp(0.13, 0.56), wp(0.87, 0.56), wp(0.87, 0.71), wp(0.13, 0.71)],
                  rgba(structureTone([46, 60, 70], distNm), 1), 0.54, null, 0, 0);
              }
              if (distNm < 1.1 && b.areaM2 >= 800) {
                const hb = Math.min(0.18, 1.0 / Math.max(1, b.hM));
                drawCameraPoly([wp(0, 0), wp(1, 0), wp(1, hb), wp(0, hb)],
                  rgba(structureTone([46, 52, 56], distNm), 1), 0.30, null, 0, 0);
              }
            }
          }
          if (eyeAlt <= it.eaveElev) continue;
          if (b.roofType === 'gable' || b.roofType === 'pitched') {
            drawCameraPoly(it.eaveCam,
              rgba(structureTone([102, 106, 106], distNm), 1), 1,
              rgba(structureTone([62, 68, 70], distNm), 1), 0.65, 1);
            const rb = b.ridge;
            const baseH = b.eaveFt + 0.15 * M_TO_FT;
            const c0 = projectRunway(rb.base[0], rb.base[1], baseH);
            const c1 = projectRunway(rb.base[2], rb.base[3], baseH);
            const c2 = projectRunway(rb.base[4], rb.base[5], baseH);
            const c3 = projectRunway(rb.base[6], rb.base[7], baseH);
            const r0 = projectRunway(rb.r0[0], rb.r0[1], b.eaveFt + b.ridgeFt);
            const r1 = projectRunway(rb.r1[0], rb.r1[1], b.eaveFt + b.ridgeFt);
            const vLocalX = -Math.sin(b.angle), vLocalY = Math.cos(b.angle);
            const vWorldX = vLocalX * uax + vLocalY * rcx;
            const vWorldY = vLocalX * uay + vLocalY * rcy;
            const sunV = vWorldX * SUN_DIR[0] + vWorldY * SUN_DIR[1];
            const leftLight = 0.74 + 0.34 * clamp(sunV, 0, 1);
            const rightLight = 0.74 + 0.34 * clamp(-sunV, 0, 1);
            const leftCol = b.roofColor.map((v) => clamp(Math.round(v * leftLight), 0, 255));
            const rightCol = b.roofColor.map((v) => clamp(Math.round(v * rightLight), 0, 255));
            drawCameraPoly([c0, c1, r1, r0],
              rgba(structureTone(leftCol, distNm), 1), 1,
              rgba(structureTone([62, 68, 70], distNm), 1), 0.5, 1);
            drawCameraPoly([c3, c2, r1, r0],
              rgba(structureTone(rightCol, distNm), 1), 1,
              rgba(structureTone([62, 68, 70], distNm), 1), 0.5, 1);
            drawCamLine(r0, r1, rgba(structureTone([190, 194, 188], distNm), 1), mobile ? 1 : 1.35, 0.86);
          } else {
            drawCameraPoly(it.eaveCam,
              rgba(structureTone([92, 98, 100], distNm), 1), 1,
              rgba(structureTone([54, 60, 62], distNm), 1), 0.65, 1);
            if (b.areaM2 >= 500) {
              let ix = 0, iy = 0, iz = 0;
              for (let k = 0; k < it.n; k++) {
                ix += it.eaveCam[k][0]; iy += it.eaveCam[k][1]; iz += it.eaveCam[k][2];
              }
              ix /= it.n; iy /= it.n; iz /= it.n;
              const insetCam = new Array(it.n);
              for (let k = 0; k < it.n; k++) {
                const p = it.eaveCam[k];
                insetCam[k] = [ix + (p[0] - ix) * 0.82, iy + (p[1] - iy) * 0.82, iz + (p[2] - iz) * 0.82];
              }
              drawCameraPoly(insetCam,
                rgba(structureTone(b.roofColor, distNm), 1), 1,
                rgba(structureTone([74, 80, 82], distNm), 1), 0.45, 1);
            }
            if (it.nearDetail && b.areaM2 >= 700 && distNm < 1.05 && b.details.length) {
              for (let k = 0; k < b.details.length; k++) {
                const d = b.details[k];
                const base = new Array(4), top = new Array(4);
                for (let q = 0; q < 4; q++) {
                  base[q] = projectRunway(d.pts[q * 2], d.pts[q * 2 + 1], b.eaveFt);
                  top[q] = projectRunway(d.pts[q * 2], d.pts[q * 2 + 1], b.eaveFt + d.hFt);
                }
                drawCameraPoly(base, rgba(structureTone([76, 82, 86], distNm), 1), 0.9, null, 0, 0);
                drawCameraPoly(top,
                  rgba(structureTone([176, 178, 172], distNm), 1), 1,
                  rgba(structureTone([92, 98, 100], distNm), 1), 0.5, 1);
              }
            }
          }
        }
      }

      // ----- Runway pavement -----
      const halfW = geo.halfWidthNm;
      const asphalt = [55, 60, 65];
      const asphaltDark = [42, 47, 52];
      const asphaltLight = [69, 74, 78];
      const runwayAlpha = 1;
      // Subdivide long runway surfaces so distance fog follows each segment.
      const runwayStrip = (a0, a1, c0, c1, up0, up1, fill, stroke, lw, alpha) => {
        const span = Math.abs(a1 - a0);
        const segments = Math.max(1, Math.ceil(span / 0.32));
        for (let s = 0; s < segments; s++) {
          const sa0 = a0 + (a1 - a0) * s / segments;
          const sa1 = a0 + (a1 - a0) * (s + 1) / segments;
          quadRunway(sa0, sa1, c0, c1, up0, up1, fill, stroke, lw, alpha);
        }
      };
      // Paved surface includes the 244 m before the displaced threshold.
      runwayStrip(-geo.displacedNm, geo.ldaNm, -halfW, halfW, 0, 0, rgba(asphalt, 1), null, 1, runwayAlpha);
      // Subtle longitudinal paving texture.
      for (let i = -3; i <= 3; i++) {
        const c = i * halfW / 3.6;
        const w = halfW * 0.12;
        runwayStrip(-geo.displacedNm, geo.ldaNm, c - w, c + w, 0.01, 0.01,
          rgba(i % 2 ? asphaltLight : asphaltDark, 1), null, 1, 0.16);
      }
      // Dark tire marks around the touchdown zone.
      for (const side of [-1, 1]) {
        quadRunway(0.145, 0.245, side * 0.0032, side * 0.0065, 0.02, 0.02, 'rgba(16,18,20,0.24)');
      }
      // White edge stripes.
      const edgeW = 0.9 * M_TO_NM;
      for (const side of [-1, 1]) {
        runwayStrip(0, geo.ldaNm - 0.005, side * (halfW - 1.3 * M_TO_NM) - edgeW / 2,
          side * (halfW - 1.3 * M_TO_NM) + edgeW / 2, 0.03, 0.03, 'rgba(236,239,237,0.82)', null, 1, runwayAlpha);
      }
      // Displaced-threshold arrows on the 244 m pre-threshold pavement (real triangular heads).
      const arrowWhite = 'rgba(236,238,236,0.8)';
      const arrowShaftW = 0.6 * M_TO_NM;
      const arrowHeadW = 2.4 * M_TO_NM;
      for (let i = 0; i < 4; i++) {
        const a = -geo.displacedNm + 0.018 + i * 0.028;
        const shaftEnd = a + 0.011;
        const tip = shaftEnd + 0.015;
        quadRunway(a, shaftEnd, -arrowShaftW, arrowShaftW, 0.03, 0.03, arrowWhite, null, 1, runwayAlpha);
        poly3([
          projectRunway(shaftEnd, -arrowHeadW, 0.03),
          projectRunway(shaftEnd, arrowHeadW, 0.03),
          projectRunway(tip, 0, 0.03)
        ], arrowWhite, null, 1, runwayAlpha);
      }
      // Projected runway designator just beyond the threshold keys.
      const digits = {
        '0': ['top', 'ur', 'lr', 'll', 'ul', 'bottom'],
        '2': ['top', 'ur', 'mid', 'll', 'bottom'],
        '1': ['ur', 'lr'],
        '3': ['top', 'ur', 'mid', 'lr', 'bottom']
      };
      const runwayId = geo.runwayId || runwayIdForInbound(geo.inboundTrueDeg);
      const designator = runwayId === '03' ? ['0', '3'] : ['2', '1'];
      const desiredAlongM = 36, digitH = 18, digitW = 2.8, segTh = 0.62, digitGap = 1.5;
      const digitCentersM = [-(digitW + digitGap) / 2, (digitW + digitGap) / 2];
      designator.forEach((digit, di) => {
        const cM = digitCentersM[di];
        digits[digit].forEach((seg) => {
          const horizontal = seg === 'top' || seg === 'mid' || seg === 'bottom';
          let aM0, aM1, cM0, cM1;
          if (horizontal) {
            const yM = seg === 'bottom' ? desiredAlongM : seg === 'mid' ? desiredAlongM + digitH / 2 - segTh / 2 : desiredAlongM + digitH - segTh;
            aM0 = yM; aM1 = yM + segTh; cM0 = cM - digitW / 2; cM1 = cM + digitW / 2;
          } else {
            const upper = seg === 'ur' || seg === 'ul';
            const left = seg === 'll' || seg === 'ul';
            const yM = upper ? desiredAlongM + digitH / 2 : desiredAlongM;
            const len = digitH / 2;
            aM0 = yM; aM1 = yM + len;
            cM0 = left ? cM - digitW / 2 : cM + digitW / 2 - segTh;
            cM1 = cM0 + segTh;
          }
          quadRunway(aM0 * M_TO_NM, aM1 * M_TO_NM, cM0 * M_TO_NM, cM1 * M_TO_NM, 0.045, 0.045,
            'rgba(246,247,244,0.94)', null, 1, runwayAlpha);
        });
      });
      // Runway centerline dashes: 30 m stripes, 20 m gaps; kept clear of painted markings.
      const dashLen = 30 * M_TO_NM, gap = 20 * M_TO_NM;
      const clW = 1.15 * M_TO_NM / 2;
      const noDash = [[0, 62 * M_TO_NM], [150 * M_TO_NM, 172 * M_TO_NM], [300 * M_TO_NM, 345 * M_TO_NM]];
      for (let a = 62 * M_TO_NM; a < geo.ldaNm - 0.01; a += dashLen + gap) {
        const aEnd = Math.min(geo.ldaNm - 0.008, a + dashLen);
        if (noDash.some(([s0, s1]) => a < s1 && aEnd > s0)) continue;
        quadRunway(a, aEnd, -clW, clW, 0.035, 0.035,
          'rgba(238,241,238,0.94)', null, 1, runwayAlpha);
      }
      // Threshold piano keys at the displaced threshold: 12 stripes (6 per side).
      const keyLen = 30 * M_TO_NM;
      const keyW = 1.8 * M_TO_NM;
      const keyCenters = [3.0, 6.2, 9.4, 12.6, 15.8, 19.0];
      for (const side of [-1, 1]) {
        for (const km of keyCenters) {
          const c = side * km * M_TO_NM;
          quadRunway(0.003, 0.003 + keyLen, c - keyW / 2, c + keyW / 2, 0.04, 0.04,
            'rgba(246,247,244,0.96)', null, 1, runwayAlpha);
        }
      }
      // Aiming point pair at 300 m from threshold, plus TDZ pair.
      const aimingA = 300 * M_TO_NM;
      const aimingLen = 45 * M_TO_NM;
      const aimingW = 6.0 * M_TO_NM;
      for (const side of [-1, 1]) {
        const c = side * 6.4 * M_TO_NM;
        quadRunway(aimingA, aimingA + aimingLen, c - aimingW / 2, c + aimingW / 2, 0.04, 0.04,
          'rgba(244,246,243,0.93)', null, 1, runwayAlpha);
        const tdzA = 150 * M_TO_NM;
        const tdzW = 3.0 * M_TO_NM;
        quadRunway(tdzA, tdzA + 22 * M_TO_NM, c - tdzW / 2, c + tdzW / 2, 0.04, 0.04,
          'rgba(238,241,238,0.8)', null, 1, runwayAlpha);
      }

      // ----- Runway and approach lighting (EHEH AIP 2.14) -----
      // Approach lighting: RWY 03 892 m, RWY 21 869 m (AD 2.14).
      const alsStart = -o.approachLightLengthM * M_TO_NM;
      const alsEnd = -0.004;
      for (let a = alsStart; a <= alsEnd; a += 30 * M_TO_NM) {
        circleAtRunway(a, 0, 2.5, 'white', [242, 246, 250], 4.2, 0.95);
      }
      for (const barM of [300, 600]) {
        const barA = -barM * M_TO_NM;
        for (let k = -4; k <= 4; k++) {
          circleAtRunway(barA, k * 4.5 * M_TO_NM, 2.4, 'white', [242, 246, 250], 3.6, 0.9);
        }
      }
      // Edge lights every 30 m: red before threshold, white, then yellow last 600 m.
      const edgeSpacing = o.edgeLightSpacingM * M_TO_NM;
      const yellowStart = geo.ldaNm - o.yellowEdgeM * M_TO_NM;
      for (let a = -geo.displacedNm; a < -1e-6; a += edgeSpacing) {
        for (const side of [-1, 1]) {
          circleAtRunway(a, side * (halfW + 1.2 * M_TO_NM), 2.2, 'red', [255, 72, 64], 3.2, 0.92);
        }
      }
      for (let a = 0; a <= geo.ldaNm + 1e-9; a += edgeSpacing) {
        const yellow = a >= yellowStart;
        for (const side of [-1, 1]) {
          circleAtRunway(a, side * (halfW + 1.2 * M_TO_NM), 2.2,
            yellow ? 'yellow' : 'white', yellow ? [255, 214, 70] : [246, 248, 250], 3.2, 0.92);
        }
      }
      // EHEH AD 2.14 specifies a central green lamp flanked by three red pairs.
      for (let k = -3; k <= 3; k++) {
        circleAtRunway(geo.ldaNm, k * halfW / 3, 2.2, k ? 'red' : 'green',
          k ? [255, 72, 64] : [80, 255, 150], 3.2, 0.96);
      }
      // Green threshold lights across the displaced threshold.
      for (let c = -halfW; c <= halfW + 1e-6; c += 3.0 * M_TO_NM) {
        circleAtRunway(0, c, 2.4, 'green', [80, 255, 150], 3.8, 0.98);
      }
      // PAPI: four units left of the runway, 3 deg nominal / MEHT 54 ft.
      // Each unit is driven by the actual line of sight to its world position.
      for (let i = 0; i < 4; i++) {
        const u = geo.papiUnitPosition(i);
        const isWhite = geo.papiUnitWhite(i, pose.x, pose.y, pose.altFt);
        circleAtRunway(u.alongNm, u.crossNm, geo.papi.unitUpFt,
          isWhite ? 'white' : 'red', isWhite ? [250, 252, 244] : [255, 74, 64], 4.4, 1);
      }

      // Low fog breakout glow near the surface, fading as visibility improves.
      const lowGlow = clamp(horizonMist * 0.55 + horizonHaze * 0.4, 0, 0.55);
      if (lowGlow > 0.02) {
        const low = ctx.createLinearGradient(0, Math.max(0, view.vpY - 4), 0, Math.max(30, view.maskY));
        low.addColorStop(0, `rgba(198,205,210,${lowGlow * 0.22})`);
        low.addColorStop(0.25, `rgba(198,205,210,${lowGlow * 0.30})`);
        low.addColorStop(1, 'rgba(198,205,210,0)');
        ctx.fillStyle = low;
        ctx.fillRect(0, 0, W, H);
      }
      // A landing-light beam can illuminate nearby mist, never remote runway lamps.
      if (pose.lightsOn && (cloudVeil > 0 || visM < 3000)) {
        const scatter = Math.max(cloudVeil, 1 - visM / 3000);
        const beam = ctx.createRadialGradient(W / 2, view.maskY, 0, W / 2, view.maskY, W * 0.28);
        beam.addColorStop(0, rgba([221, 225, 224], 0.14 * scatter));
        beam.addColorStop(1, 'rgba(221,225,224,0)');
        ctx.fillStyle = beam;
        ctx.fillRect(0, 0, W, view.maskY);
      }
      // Mask anything below the windshield/glareshield line so terrain or runway
      // can never leak through gaps around the pedestal.
      if (view.maskY < H) {
        ctx.fillStyle = '#0a0f14';
        ctx.fillRect(0, view.maskY, W, H - view.maskY);
      }
    }

    function resize(w, h) {
      if (!canvas) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    return { draw, resize };
  }

  global.Runway = {
    DEFAULTS,
    FT_PER_NM,
    M_TO_NM,
    DEG,
    chartToRunway,
    buildGroundLayout,
    createGeometry,
    createView,
    createOpticsModel,
    weatherOptics
  };
})(window);
