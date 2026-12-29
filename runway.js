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
    edgeLightSpacingM: 30,
    yellowEdgeM: 600,
    thresholdStripes: 12,
    // Fixed viewport values for the visible windshield band (desktop 122 px, mobile full strip).
    desktopVisibleHeight: 122
  };

  function createGeometry(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const thr = o.thr;
    const inboundRad = o.inboundTrueDeg * DEG;
    const ux = Math.sin(inboundRad), uy = Math.cos(inboundRad); // landing direction
    const rx = Math.cos(inboundRad), ry = -Math.sin(inboundRad); // right of inbound
    const ldaNm = o.ldaM * M_TO_NM;
    const widthNm = o.widthM * M_TO_NM;
    const displacedNm = o.displacedM * M_TO_NM;
    const gsTan = Math.tan(o.gsDeg * DEG);

    const geo = {
      opts: o,
      thr,
      inboundTrueDeg: o.inboundTrueDeg,
      varDeg: o.varDeg || 0,
      ldaNm,
      widthNm,
      halfWidthNm: widthNm / 2,
      displacedNm,
      rdhFt: o.rdhFt,
      gsTan,
      thrElevFt: o.thrElevFt,
      endElevFt: o.endElevFt,
      runwayId: runwayIdForInbound(o.inboundTrueDeg),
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
        const frac = clamp(alongNm / ldaNm, 0, 1);
        return o.thrElevFt + (o.endElevFt - o.thrElevFt) * frac;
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
      const buildings = [];
      for (const b of (G.buildings || [])) {
        if (!b || !Array.isArray(b.p)) continue;
        const p = convert(b.p, 3, 0.25);
        if (p) {
          p.hFt = Math.max(0, Number(b.h) || 0) * M_TO_FT;
          buildings.push(p);
        }
      }
      return { pavement, lines, buildings };
    }

    function draw(geo, pose, opts) {
      if (!ctx) return;
      const W = canvas.width, H = canvas.height;
      const mobile = !!(opts && opts.mobile);
      const o = geo.opts || DEFAULTS;
      // Fixed perspective: no runway auto-framing. Headings, crab, turns and pitch
      // move the runway out of view naturally; vpX/vpY remain captain-left/centre.
      const view = {
        W, H,
        vpX: mobile ? 240 : 300,
        vpY: mobile ? 25 : 0,
        fx: mobile ? 680 : 1000,
        fy: mobile ? 680 : 1000,
        f: mobile ? 680 : 1000,
        maskY: mobile ? H : o.desktopVisibleHeight
      };
      const weatherWx = pose.weather || null;
      const visFog = weatherWx ? clamp(1 - weatherWx.visibilityM / 9000, 0, 0.55) : 0;
      const ceilFog = weatherWx ? clamp((pose.raFt - weatherWx.ceilingFt + 100) / 200, 0, 1) * 0.35 : 0;
      const fog = clamp((pose.raFt - 100) / 1300 * (1 - visFog * 0.7) + visFog + ceilFog, 0, 1); // weather + low cloud
      const hazeA = 0.12 + fog * 0.26;
      const landing = pose.lightsOn ? 1.18 : 1.0;
      const fogTone = (c, distNm, extra) => mix(c, HAZE, clamp(fog * 0.5 + (distNm || 0) / 4.8 * (0.38 + fog * 0.42) + (extra || 0) + visFog * 0.12, 0, 0.9));
      const layoutMix = (distNm, extra) => clamp(fog * 0.22 + (distNm || 0) * 0.11 + (extra || 0) + visFog * 0.08, 0, 0.68);
      const layoutTone = (c, distNm, extra) => mix(c, HAZE, layoutMix(distNm, extra));
      const fogColor = (c, distNm, extra) => rgba(fogTone(c, distNm, extra), 1);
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
          dx * Fp[0] + dy * Fp[1] + dz * Fp[2]
        ];
      }
      function projectRunway(alongNm, crossNm, upFt) {
        const p = geo.fromRunway(alongNm, crossNm);
        return projectWorld(p.x, p.y, geo.surfaceElevFt(alongNm) + (upFt || 0));
      }
      function clipNear(points, near) {
        const out = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          const ain = a[2] >= near, bin = b[2] >= near;
          if (ain) out.push(a);
          if (ain !== bin) {
            const t = (near - a[2]) / (b[2] - a[2]);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near]);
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
        if (fill) { ctx.fillStyle = fill; ctx.globalAlpha = alpha == null ? 1 : alpha; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth || 1; ctx.stroke(); }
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
        ctx.globalAlpha = alpha == null ? 1 : alpha;
        ctx.drawImage(img, s[0] - base * 2.2, s[1] - base * 2.2, base * 4.4, base * 4.4);
        ctx.globalAlpha = 1;
      }

      // ----- Sky and soft overcast -----
      ctx.clearRect(0, 0, W, H);
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, rgba(mix(SKY_TOP, HAZE, fog * 0.55), 1));
      sky.addColorStop(mobile ? 0.5 : 0.42, rgba(mix(SKY_HORIZON, HAZE, fog * 0.5), 1));
      sky.addColorStop(1, rgba([96, 106, 102], 1));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(view.vpX, view.vpY, 4, view.vpX, view.vpY, W * 0.6);
      glow.addColorStop(0, `rgba(225,229,230,${0.34 + fog * 0.25})`);
      glow.addColorStop(0.45, `rgba(200,207,211,${0.10 + fog * 0.12})`);
      glow.addColorStop(1, 'rgba(180,190,196,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // ----- Ground / textured airfield -----
      const grassBase = [70, 86, 64];
      quadRunway(-4.5, 2.6, -2.2, 2.4, -1.2, -1.2, fogColor(grassBase, 3.2, 0.06));
      const fieldPalette = [[79, 94, 67], [88, 98, 66], [68, 84, 64], [96, 92, 65], [74, 89, 59], [83, 101, 74]];
      for (let i = 0; i < 16; i++) {
        const a0 = -2.55 + i * 0.30, a1 = a0 + 0.30;
        for (let j = 0; j < 12; j++) {
          const c0 = -0.52 + j * 0.105, c1 = c0 + 0.105;
          const idx = (i * 7 + j * 11 + (i * j) % 3) % fieldPalette.length;
          const mid = projectRunway((a0 + a1) / 2, (c0 + c1) / 2, -1.1);
          const dist = mid[2] > 0 ? mid[2] / FT_PER_NM : 4;
          const col = fogColor(fieldPalette[idx], dist, 0.05);
          quadRunway(a0, a1, c0, c1, -1.1, -1.1, rgba(col, 0.82));
          // Fine cultivation strips break up flat plots.
          if ((i + j) % 2 === 0) {
            quadRunway(a0 + 0.08, a0 + 0.105, c0, c1, -1.09, -1.09, rgba(fogColor([45, 61, 42], dist, 0.08), 0.22));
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
        quadRunway(-0.28, 1.55, side * 0.032, side * 0.17, -1.03, -1.03, rgba(fogColor(shoulder, 0.7, 0.05), 0.9));
        for (let k = 1; k <= 5; k++) {
          const c0 = side * (0.033 + k * 0.0105);
          const c1 = c0 + side * 0.0045;
          const stripe = [86 + (k % 2) * 9, 104 + (k % 2) * 6, 74 + (k % 2) * 4];
          quadRunway(-0.6, 1.8, c0, c1, -1.02, -1.02, rgba(fogColor(stripe, 0.55, 0.04), 0.6));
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
          const mid = projectRunway((a0 + a1) / 2, side * treeCrossNm, 12);
          const dist = mid[2] > 0 ? mid[2] / FT_PER_NM : 4;
          treeRibbon(bottom, top, rgba(fogColor([25, 43, 33], dist, 0.05), 0.94));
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
        const mid = projectRunway(farTreeAlongNm, (c0 + c1) / 2, 12);
        const dist = mid[2] > 0 ? mid[2] / FT_PER_NM : 3;
        treeRibbon(bottom, top, rgba(fogColor([27, 44, 34], dist, 0.05), 0.9));
      }

      // ----- EHEH chart ground layout (AD 2 ADC, AIRAC AMDT 13/2026) -----
      // Far/high cruise LOD: the ground layout subtends only a few pixels and is fogged out.
      let chartFarLod = false;
      if (layout && pose.altFt > 2500) {
        const cr = geo.toRunway(pose.x, pose.y);
        chartFarLod = Math.hypot(cr.alongNm - 0.75, cr.crossNm) > 3.5;
      }
      if (layout && !chartFarLod) {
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
          const clipped = clipNear(cam, groundNear);
          if (clipped.length < 3) return;
          const scr = new Array(clipped.length);
          for (let i = 0; i < clipped.length; i++) {
            const p = screen(clipped[i]);
            if (!isFinite(p[0]) || !isFinite(p[1])) return;
            scr[i] = p;
          }
          const poly = clipScreenPoly(scr, -2, -2, W + 2, view.maskY + 2);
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
        const depthAt = (alongNm, crossNm) => {
          const p = projectRunway(alongNm, crossNm, 0);
          if (p[2] > groundNear) return p[2] / FT_PER_NM;
          const w = geo.fromRunway(alongNm, crossNm);
          return Math.hypot(w.x - pose.x, w.y - pose.y);
        };

        // Paved taxiways, aprons and platforms.
        const pavementPalette = [[96, 102, 103], [86, 92, 94], [104, 108, 107], [80, 86, 88]];
        for (let i = 0; i < layout.pavement.length; i++) {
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
        for (let i = 0; i < layout.lines.length; i++) {
          const line = layout.lines[i];
          if (behind(line)) continue;
          const dist = depthAt(line.along, line.cross);
          const band = Math.round(layoutMix(dist, 0.02) * 10);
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
          const tone = mix(base, HAZE, Math.min(0.68, batch.band / 10));
          ctx.strokeStyle = rgba(tone, 1);
          ctx.lineWidth = lineWidth;
          ctx.globalAlpha = batch.style === 1 ? 0.72 : 0.62;
          ctx.stroke(batch.path);
          ctx.globalAlpha = 1;
        });

        // Extruded chart buildings, sorted far-to-near and painter-sorted before runway.
        const sunDir = (() => {
          const x = -0.62, y = 0.78, l = Math.hypot(x, y);
          return [x / l, y / l];
        })();
        const bItems = [];
        for (let bi = 0; bi < layout.buildings.length; bi++) {
          const b = layout.buildings[bi];
          if (behind(b)) continue;
          const center = geo.fromRunway(b.along, b.cross);
          const distNm = Math.hypot(center.x - pose.x, center.y - pose.y);
          if (b.hFt * view.fy / Math.max(1, distNm * FT_PER_NM) < 1.0) continue;
          const n = b.pts.length / 2;
          const baseCam = new Array(n), topCam = new Array(n), world = new Array(n);
          let topElevSum = 0;
          for (let i = 0; i < n; i++) {
            const along = b.pts[i * 2], cross = b.pts[i * 2 + 1];
            baseCam[i] = projectRunway(along, cross, 0);
            topCam[i] = projectRunway(along, cross, b.hFt);
            world[i] = geo.fromRunway(along, cross);
            topElevSum += geo.surfaceElevFt(along) + b.hFt;
          }
          let area2 = 0;
          for (let i = 0; i < n; i++) {
            const a = world[i], c = world[(i + 1) % n];
            area2 += a.x * c.y - c.x * a.y;
          }
          const winding = area2 >= 0 ? 1 : -1;
          bItems.push({ b, n, baseCam, topCam, world, winding, distNm, topElev: topElevSum / n });
        }
        bItems.sort((a, b) => b.distNm - a.distNm);
        for (let bi = 0; bi < bItems.length; bi++) {
          const it = bItems[bi];
          const b = it.b;
          if (Math.abs(it.winding) === 0) continue;
          const wallShadeBase = [114, 117, 115];
          for (let i = 0; i < it.n; i++) {
            const j = (i + 1) % it.n;
            const w0 = it.world[i], w1 = it.world[j];
            const dx = w1.x - w0.x, dy = w1.y - w0.y;
            const len = Math.hypot(dx, dy);
            if (len < 1e-9) continue;
            const nx = it.winding * dy / len, ny = -it.winding * dx / len;
            const mx = (w0.x + w1.x) / 2, my = (w0.y + w1.y) / 2;
            if (nx * (pose.x - mx) + ny * (pose.y - my) <= 0) continue;
            const light = 0.72 + 0.28 * clamp(nx * sunDir[0] + ny * sunDir[1], 0, 1);
            const wall = wallShadeBase.map((v) => Math.round(v * light));
            drawCameraPoly([it.baseCam[i], it.baseCam[j], it.topCam[j], it.topCam[i]],
              rgba(layoutTone(wall, it.distNm, 0.02), 1), 1,
              rgba(layoutTone([58, 62, 64], it.distNm, 0.02), 1), 0.45, 1);
          }
          if (eyeAlt > it.topElev) {
            const roof = [150, 153, 150];
            drawCameraPoly(it.topCam,
              rgba(layoutTone(roof, it.distNm, 0.02), 1), 1,
              rgba(layoutTone([74, 78, 80], it.distNm, 0.02), 1), 0.4, 1);
          }
        }
      }

      // Distance haze layer between terrain and runway.
      const hz = ctx.createLinearGradient(0, Math.max(0, view.vpY - 4), 0, Math.max(30, view.vpY + (mobile ? H * 0.72 : 122)));
      hz.addColorStop(0, rgba(HAZE, clamp(hazeA * 1.15, 0, 0.62)));
      hz.addColorStop(0.32, rgba(HAZE, hazeA * 0.74));
      hz.addColorStop(0.7, rgba(HAZE, hazeA * 0.28));
      hz.addColorStop(1, rgba(HAZE, 0));
      ctx.fillStyle = hz;
      ctx.fillRect(0, 0, W, H);

      // ----- Runway pavement -----
      const halfW = geo.halfWidthNm;
      const asphalt = mix([55, 60, 65], HAZE, fog * 0.13);
      const asphaltDark = mix([42, 47, 52], HAZE, fog * 0.12);
      const asphaltLight = mix([69, 74, 78], HAZE, fog * 0.14);
      const runwayAlpha = 1 - fog * 0.16;
      // Paved surface includes the 244 m before the displaced threshold.
      quadRunway(-geo.displacedNm, geo.ldaNm, -halfW, halfW, 0, 0, rgba(asphalt, 1), null, 1, runwayAlpha);
      // Subtle longitudinal paving texture.
      for (let i = -3; i <= 3; i++) {
        const c = i * halfW / 3.6;
        const w = halfW * 0.12;
        quadRunway(-geo.displacedNm, geo.ldaNm, c - w, c + w, 0.01, 0.01,
          rgba(i % 2 ? asphaltLight : asphaltDark, 1), null, 1, 0.16);
      }
      // Dark tire marks around the touchdown zone.
      for (const side of [-1, 1]) {
        quadRunway(0.145, 0.245, side * 0.0032, side * 0.0065, 0.02, 0.02, 'rgba(16,18,20,0.24)');
      }
      // White edge stripes.
      const edgeW = 0.9 * M_TO_NM;
      for (const side of [-1, 1]) {
        quadRunway(0, geo.ldaNm - 0.005, side * (halfW - 1.3 * M_TO_NM) - edgeW / 2,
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
      const litScale = landing;
      // Approach lighting: 869 m measured from the threshold.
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
      // Sequenced flasher impression near the approach end.
      for (let k = 0; k < 3; k++) {
        circleAtRunway(alsStart + k * 0.035, 0, 3.0, 'amber', [255, 223, 150], 5.2, 0.75 * litScale);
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
      // Green threshold lights across the displaced threshold.
      for (let c = -halfW; c <= halfW + 1e-6; c += 3.0 * M_TO_NM) {
        circleAtRunway(0, c, 2.4, 'green', [80, 255, 150], 3.8, 0.98);
      }
      // PAPI: four units left of the runway near the aiming point. EASA order:
      // nearest runway red, outer units white on slope (2 red / 2 white).
      const papiAlong = 300 * M_TO_NM;
      const papiCross = -(halfW + 22 * M_TO_NM);
      const dev = pose.gsAngleDeg || 0;
      let whites;
      if (dev > 0.45) whites = 4;
      else if (dev > 0.15) whites = 3;
      else if (dev > -0.15) whites = 2;
      else if (dev > -0.45) whites = 1;
      else whites = 0;
      for (let i = 0; i < 4; i++) {
        const isWhite = i >= 4 - whites;
        circleAtRunway(papiAlong, papiCross - i * 5.5 * M_TO_NM, 3.0,
          isWhite ? 'white' : 'red', isWhite ? [250, 252, 244] : [255, 74, 64], 4.4, 1);
      }

      // Low fog breakout glow near the surface, fading as RA decreases.
      if (fog > 0.02) {
        const low = ctx.createLinearGradient(0, Math.max(0, view.vpY - 4), 0, Math.max(30, view.maskY));
        low.addColorStop(0, `rgba(198,205,210,${fog * 0.08})`);
        low.addColorStop(0.25, `rgba(198,205,210,${fog * 0.12})`);
        low.addColorStop(1, 'rgba(198,205,210,0)');
        ctx.fillStyle = low;
        ctx.fillRect(0, 0, W, H);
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
    createGeometry,
    createView
  };
})(window);
