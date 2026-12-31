/* Continuous EHEH STAR geometry connected to the published approach.
 * Pure helper: reads an EHEHApproaches scenario and returns route-point
 * arrays compatible with app.js. Chart data: EHEH AD 2 STAR, AIRAC 13/2026.
 */
(function (global) {
  'use strict';

  const VAR_DEG = 3;
  const rad = (d) => (d * Math.PI) / 180;
  const mod = (v, m = 360) => ((v % m) + m) % m;
  const magToTrue = (c) => c + VAR_DEG;

  function vec(courseMag, distNm) {
    const a = rad(magToTrue(courseMag));
    return { x: Math.sin(a) * distNm, y: Math.cos(a) * distNm };
  }

  function formatAltValue(altFt) {
    const alt = Number(altFt);
    if (!Number.isFinite(alt)) return '';
    return alt >= 6000 ? `FL${String(Math.round(alt / 100)).padStart(3, '0')}` : `${Math.round(alt)} ft`;
  }

  function formatAltRestriction(altFt, rule) {
    if (altFt == null || !Number.isFinite(Number(altFt))) return '';
    const normalized = rule === 'max' || rule === 'at' ? rule : 'min';
    const symbol = normalized === 'max' ? '≤' : normalized === 'at' ? '=' : '≥';
    return `${symbol} ${formatAltValue(altFt)}`;
  }

  function clonePoint(point) {
    const copy = { ...point };
    if (point.pos) copy.pos = { ...point.pos };
    if (point.label) copy.label = { ...point.label };
    return copy;
  }

  const IPTAS_FROM_RIMBU = [
    { name: 'LIKDO', course: 74, dist: 26 },
    { name: 'TUPAK', course: 52, dist: 18 },
    { name: 'IPTAS', course: 112, dist: 7 }
  ];
  const IPTAS_FROM_HAMZA = [
    { name: 'LIKDO', course: 113, dist: 28 },
    { name: 'TUPAK', course: 52, dist: 18 },
    { name: 'IPTAS', course: 112, dist: 7 }
  ];
  const EHOJI_FROM_IPTAS = { course: 131, dist: 15 };

  const STARS = {
    DENU2E: {
      star: 'DENU2E',
      starName: 'DENUT 2E',
      startFix: 'DENUT',
      entryFix: 'IPTAS',
      inboundCourse: 34,
      fixes: [
        { name: 'DENUT', course: null, dist: null, chartAltFt: 18000, chartAltRule: 'max' },
        { name: 'RIMBU', course: 34, dist: 13 },
        ...IPTAS_FROM_RIMBU
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    LNO4E: {
      star: 'LNO4E',
      starName: 'LNO 4E',
      startFix: 'LNO',
      entryFix: 'SOPVI',
      inboundCourse: 13,
      fixes: [
        { name: 'LNO', course: null, dist: null },
        { name: 'EDUMA', course: 13, dist: 32 },
        { name: 'OSGOS', course: 350, dist: 5 },
        { name: 'SOPVI', course: 350, dist: 4 }
      ],
      ehoji: { course: 302, dist: 23 }
    },
    HELE6E: {
      star: 'HELE6E',
      starName: 'HELEN 6E',
      startFix: 'HELEN',
      entryFix: 'IPTAS',
      inboundCourse: 357,
      fixes: [
        { name: 'HELEN', course: null, dist: null },
        { name: 'RIMBU', course: 357, dist: 11 },
        ...IPTAS_FROM_RIMBU
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    LAMS4E: {
      star: 'LAMS4E',
      starName: 'LAMSO 4E',
      startFix: 'LAMSO',
      entryFix: 'IPTAS',
      inboundCourse: 150,
      fixes: [
        { name: 'LAMSO', course: null, dist: null },
        { name: 'HAMZA', course: 150, dist: 69 },
        ...IPTAS_FROM_HAMZA
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    MOLI4E: {
      star: 'MOLI4E',
      starName: 'MOLIX 4E',
      startFix: 'MOLIX',
      entryFix: 'IPTAS',
      inboundCourse: 154,
      fixes: [
        { name: 'MOLIX', course: null, dist: null },
        { name: 'HAMZA', course: 154, dist: 72 },
        ...IPTAS_FROM_HAMZA
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    REDF4E: {
      star: 'REDF4E',
      starName: 'REDFA 4E',
      startFix: 'REDFA',
      entryFix: 'IPTAS',
      inboundCourse: 113,
      fixes: [
        { name: 'REDFA', course: null, dist: null },
        { name: 'HAMZA', course: 113, dist: 56 },
        ...IPTAS_FROM_HAMZA
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    TOPP4E: {
      star: 'TOPP4E',
      starName: 'TOPPA 4E',
      startFix: 'TOPPA',
      entryFix: 'IPTAS',
      inboundCourse: 172,
      fixes: [
        { name: 'TOPPA', course: null, dist: null },
        { name: 'HAMZA', course: 172, dist: 102 },
        ...IPTAS_FROM_HAMZA
      ],
      ehoji: EHOJI_FROM_IPTAS
    },
    OSGO2E: {
      star: 'OSGO2E',
      starName: 'OSGOS 2E',
      startFix: 'OSGOS',
      entryFix: 'SOPVI',
      inboundCourse: 350,
      fixes: [
        { name: 'OSGOS', course: null, dist: null },
        { name: 'SOPVI', course: 350, dist: 4 }
      ],
      ehoji: { course: 302, dist: 23 }
    }
  };

  function starFor(p, starId) {
    const wanted = starId != null
      ? String(starId).toUpperCase()
      : (p && p.starId != null ? String(p.starId).toUpperCase() : '');
    if (wanted) {
      const star = STARS[wanted];
      if (!star) throw new Error(`ArrivalRoute: unknown STAR "${wanted}"`);
      return star;
    }
    const trans = String(p && p.transitionId || '');
    const entryName = p && p.routePoints && p.routePoints[0] && p.routePoints[0].name;
    if (/^IPTAS/.test(trans) || entryName === 'IPTAS') return STARS.DENU2E;
    if (/^SOPVI/.test(trans) || entryName === 'SOPVI') return STARS.LNO4E;
    throw new Error(`ArrivalRoute: unsupported transition "${trans || entryName || ''}"`);
  }

  function labelFor(index) {
    return index % 2
      ? { dx: -7, dy: -2, anchor: 'end' }
      : { dx: 8, dy: 2.5, anchor: 'start' };
  }

  function makePoint(name, courseMag, distNm, altFt, chartAltFt, chartAltRule, pos, index) {
    return {
      id: name, name,
      courseMag: courseMag == null ? null : courseMag,
      distNm: distNm == null ? null : distNm,
      altFt: Math.round(altFt),
      chartAltFt: chartAltFt == null ? null : chartAltFt,
      chartAltRule: chartAltFt == null ? null : (chartAltRule === 'max' || chartAltRule === 'at' ? chartAltRule : 'min'),
      alt: formatAltRestriction(chartAltFt, chartAltRule),
      pos: { x: pos.x, y: pos.y },
      faf: false, step: false, runway: false, vector: false,
      label: labelFor(index)
    };
  }

  function build(p, opts) {
    if (!p || !Array.isArray(p.routePoints) || p.routePoints.length === 0) {
      throw new TypeError('ArrivalRoute.build requires a scenario with routePoints');
    }
    const launch = opts || {};
    const startNm = Number.isFinite(Number(launch.startNm)) ? Math.max(5, Math.min(40, Number(launch.startNm))) : 18;
    const star = starFor(p, launch.starId);
    const entry = p.routePoints[0];
    if (entry.name !== star.entryFix) {
      throw new Error(`ArrivalRoute: transition entry ${entry.name} does not match ${star.entryFix}`);
    }
    const qnh = Number(p.qnh != null ? p.qnh : (p.weather && p.weather.qnh != null ? p.weather.qnh : 1013));
    const qnhOffset = (qnh - 1013) * 30;
    const adjust = (ft) => ft >= 6000 ? ft + qnhOffset : ft;

    const fixes = star.fixes;
    const n = fixes.length;
    const coords = new Array(n);
    coords[n - 1] = { x: entry.pos.x, y: entry.pos.y };
    for (let i = n - 2; i >= 0; i--) {
      const leg = fixes[i + 1];
      const v = vec(leg.course, leg.dist);
      coords[i] = { x: coords[i + 1].x - v.x, y: coords[i + 1].y - v.y };
    }
    const inboundLeg = vec(star.inboundCourse, startNm);
    const pposPos = { x: coords[0].x - inboundLeg.x, y: coords[0].y - inboundLeg.y };
    const ehojiVec = vec(star.ehoji.course, star.ehoji.dist);
    const ehojiPos = { x: coords[n - 1].x + ehojiVec.x, y: coords[n - 1].y + ehojiVec.y };

    const ppos = makePoint('PPOS', null, null, adjust(12000), null, null, pposPos, 0);
    const starPoints = [ppos];

    const totalFromStart = fixes.slice(1).reduce((sum, f) => sum + f.dist, 0);
    const startAlt = adjust(10000);
    const entryAlt = adjust(7000);
    let cum = 0;
    fixes.forEach((fix, i) => {
      let alt;
      if (i === 0) {
        alt = startAlt;
      } else {
        cum += fix.dist;
        alt = i === n - 1 ? entryAlt : startAlt + (entryAlt - startAlt) * (cum / totalFromStart);
      }
      const course = i === 0 ? star.inboundCourse : fix.course;
      const dist = i === 0 ? startNm : fix.dist;
      starPoints.push(makePoint(fix.name, course, dist, alt, fix.chartAltFt, fix.chartAltRule, coords[i], i + 1));
    });
    starPoints.push(makePoint('EHOJI', star.ehoji.course, star.ehoji.dist, entryAlt, null, null, ehojiPos, starPoints.length));

    const pressureOffset = (qnh - 1013) * 30;
    for (const point of starPoints) {
      if (point.planAltFt == null && point.altFt != null) {
        point.planAltFt = Math.round(point.altFt - (point.altFt >= 6000 ? pressureOffset : 0));
      }
    }
    const entryIndex = n; // PPOS + fixes[0..n-2] precede the connected approach entry.
    const inbound = [clonePoint(starPoints[0]), clonePoint(starPoints[1])];
    const starRoute = starPoints.map(clonePoint);
    const connected = starPoints.slice(0, entryIndex).map(clonePoint)
      .concat(p.routePoints.map(clonePoint));
    // The flight-dynamics altitude is QNH-adjusted; the FMC plans pressure altitudes.
    // Keep the original approach suffix unmodified so it matches the catalog.

    const start = {
      x: ppos.pos.x,
      y: ppos.pos.y,
      altFt: adjust(12000),
      ias: 250,
      hdg: star.inboundCourse,
      vs: 0,
      mcpAlt: 12000,
      wp: 1,
      dist: Math.hypot(starPoints[1].pos.x - ppos.pos.x, starPoints[1].pos.y - ppos.pos.y)
    };

    return {
      star: star.star,
      starName: star.starName,
      startNm,
      start,
      inbound,
      starRoute,
      connected,
      entryIndex
    };
  }

  function remaining(points, sim, index) {
    if (!Array.isArray(points) || points.length === 0) {
      throw new TypeError('ArrivalRoute.remaining requires route points');
    }
    if (!Number.isInteger(index) || index < 0 || index >= points.length) {
      throw new RangeError(`ArrivalRoute.remaining: invalid index ${index}`);
    }
    if (!sim || !Number.isFinite(sim.x) || !Number.isFinite(sim.y)) {
      throw new TypeError('ArrivalRoute.remaining requires sim.x and sim.y');
    }
    const last = points.length - 1;
    const cum = new Array(points.length);
    cum[0] = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1].pos, b = points[i].pos;
      cum[i] = cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y);
    }
    if (last === 0) return Math.hypot(points[0].pos.x - sim.x, points[0].pos.y - sim.y);
    const rawActive = Number.isFinite(Number(sim.activeWp)) ? Math.trunc(Number(sim.activeWp)) : 0;
    const active = Math.max(0, Math.min(last, rawActive));
    const seg = Math.max(1, active);
    const prev = points[seg - 1].pos;
    const next = points[seg].pos;
    const vx = next.x - prev.x, vy = next.y - prev.y;
    const len = Math.hypot(vx, vy);
    let along = cum[seg - 1];
    if (len > 1e-12) {
      const ux = vx / len, uy = vy / len;
      along += (sim.x - prev.x) * ux + (sim.y - prev.y) * uy;
    }
    return cum[index] - along;
  }

  global.ArrivalRoute = { build, remaining };
})(window);
