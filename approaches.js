/* Offline EHEH approach catalog, weather and local plate renderer.
 * Procedure data transcribed from AIP EHEH AD 2.22 / IAC charts (AIRAC AMDT 13-2026).
 */
(function (global) {
  'use strict';
  const VAR_DEG = 3;
  const FT_PER_NM = 6076;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mod = (v, m = 360) => ((v % m) + m) % m;
  const rad = (d) => (d * Math.PI) / 180;
  const magToTrue = (c) => c + VAR_DEG;

  const ALT_RULE_SYMBOLS = Object.freeze({ min: '≥', max: '≤', at: '=' });
  function normalizeAltRule(rule) {
    return rule === 'max' || rule === 'at' ? rule : 'min';
  }
  function formatAltValue(altFt) {
    const alt = Number(altFt);
    if (!Number.isFinite(alt)) return '';
    return alt >= 6000 ? `FL${String(Math.round(alt / 100)).padStart(3, '0')}` : `${Math.round(alt)} ft`;
  }
  function formatAltRestriction(altFt, rule) {
    if (altFt == null || !Number.isFinite(Number(altFt))) return '—';
    return `${ALT_RULE_SYMBOLS[normalizeAltRule(rule)]} ${formatAltValue(altFt)}`;
  }

  // Cat C operational minima from the local EHEH IAC plates (AIRAC 13/2026).
  // RNP Y is one procedure with two chart minima: LNAV/VNAV DA and LNAV MDA.
  const RUNWAYS = {
    '03': {
      id: '03', crs: 32, thrElevFt: 73.3, endElevFt: 67, loc: 'EHZ', locElevFt: 73.3,
      faf: 'EH573', step: 'EH583', stepAltFt: 1340, ifDist: { ERSUL: 8.0, EH574: 7.9, VECTORS: 8.0 },
      oca: { ils: 259, loc: 420, rnav: 333, lnav: 420 },
      och: { ils: 185, loc: 346, rnav: 259, lnav: 350 }
    },
    '21': {
      id: '21', crs: 212, thrElevFt: 66.6, endElevFt: 74, loc: 'EHO', locElevFt: 66.6,
      faf: 'EH567', step: 'EH584', stepAltFt: 1330, ifDist: { GILIV: 10.0, EH568: 7.7, VECTORS: 8.0 },
      oca: { ils: 246, loc: 500, rnav: 354, lnav: 450 },
      och: { ils: 179, loc: 433, rnav: 287, lnav: 390 }
    }
  };

  // FMC missed approach legs and hold data transcribed from the EHEH IAC and
  // STAR 1 charts (AIRAC 13/2026). Every procedure variant for a runway uses the
  // same published missed approach. Trainer geometry anchors reproduce the
  // chart turn/reversal and racetrack for display and LNAV guidance.
  const MISSED_APPROACHES = {
    '03': {
      runwayId: '03',
      initialCourseMag: 32,
      initialAltFt: 2000,
      turnFix: 'EH550',
      turnDirection: 'left',
      legs: [
        {
          id: 'EH550', name: 'EH550', fix: 'EH550', type: 'TF', role: 'missedInitial',
          courseMag: 32, trackMag: 32, distNm: 4.6, chartDistNm: 4.0,
          altFt: 2000, altRule: 'at', chartAltFt: 2000, chartAltRule: 'at', alt: '= 2000 ft',
          turnDirection: 'left', turnAtFix: true
        },
        {
          id: 'EHOJI', name: 'EHOJI', fix: 'EHOJI', type: 'TF', role: 'holdEntry',
          courseMag: null, trackMag: null, distNm: null, chartDistNm: null,
          altFt: 3000, altRule: 'at', chartAltFt: 3000, chartAltRule: 'at', alt: '= 3000 ft',
          turnDirection: null, turnAtFix: false
        }
      ],
      hold: {
        fix: 'EHOJI', name: 'EHOJI', inboundCourseMag: 32, outboundCourseMag: 212,
        turnDirection: 'left', legTimeMin: 1.0, outboundDistNm: 2.8,
        altFt: 3000, altRule: 'at', speedKt: 210
      },
      trainer: { holdAlongThrNm: 2.0, holdSide: 1, radiusNm: 1.18, parallelEntry: true }
    },
    '21': {
      runwayId: '21',
      initialCourseMag: 212,
      initialAltFt: 2000,
      turnFix: 'EH558',
      turnDirection: 'right',
      legs: [
        {
          id: 'EH558', name: 'EH558', fix: 'EH558', type: 'TF', role: 'missedInitial',
          courseMag: 212, trackMag: 212, distNm: 3.8, chartDistNm: 3.0,
          altFt: 2000, altRule: 'at', chartAltFt: 2000, chartAltRule: 'at', alt: '= 2000 ft',
          turnDirection: 'right', turnAtFix: true
        },
        {
          id: 'EHOJI', name: 'EHOJI', fix: 'EHOJI', type: 'TF', role: 'holdEntry',
          courseMag: null, trackMag: null, distNm: null, chartDistNm: null,
          altFt: 3000, altRule: 'at', chartAltFt: 3000, chartAltRule: 'at', alt: '= 3000 ft',
          turnDirection: null, turnAtFix: false
        }
      ],
      hold: {
        fix: 'EHOJI', name: 'EHOJI', inboundCourseMag: 32, outboundCourseMag: 212,
        turnDirection: 'left', legTimeMin: 1.0, outboundDistNm: 2.8,
        altFt: 3000, altRule: 'at', speedKt: 210
      },
      trainer: { holdAlongThrNm: -0.64, holdSide: -1, radiusNm: 1.18, parallelEntry: false }
    }
  };
  function missedApproach(runwayId, variant) {
    const r = RUNWAYS[runwayId];
    if (!r) throw new RangeError(`EHEHApproaches.missedApproach: unknown runway "${runwayId}"`);
    const v = normalizeVariant(variant || 'ILSX');
    const read = (src) => JSON.parse(JSON.stringify(src));
    const plan = read(MISSED_APPROACHES[runwayId]);
    plan.variantId = v.id;
    plan.procedureId = v.procedure || v.id;
    plan.kind = v.kind;
    return plan;
  }

  // Each transition is [fix, inboundMagCourse, distanceNm, altFt, altRule].
  // altRule is explicit: 'min' (at/above), 'max' (at/below) or 'at' (exact).
  // All published EHEH CDO/FAF/step values here are minimum-altitude restrictions.
  const CDO = {
    '03': [
      { id: 'IPTAS2D', name: 'IPTAS 2D', qnh: 'EH582', points: [
        ['IPTAS', null, null, 7000, 'min'], ['EH582', 103, 3.6, 6000, 'min'], ['EH595', 187, 6.8, 4000, 'min'],
        ['RUSAL', 187, 8, null, null], ['ERSUL', 123, 5, 2000, 'min']
      ] },
      { id: 'OKLOV2D', name: 'OKLOV 2D', qnh: 'SOMEM', points: [
        ['OKLOV', null, null, null, null], ['EH589', 215, 8.5, 7000, 'min'], ['DERUV', 223, 4.7, 6000, 'min'], ['SOMEM', 223, 9.3, null, null],
        ['EH588', 250, 7.6, 4000, 'min'], ['MITSA', 250, 3.4, null, null], ['ERSUL', 301, 5, 2000, 'min']
      ] },
      { id: 'SOPVI2D', name: 'SOPVI 2D', qnh: 'SOMEM', points: [
        ['SOPVI', null, null, null, null], ['EH586', 295, 5.1, 7000, 'min'], ['EH587', 295, 3.6, 6000, 'min'], ['SOMEM', 295, 2.9, null, null],
        ['EH588', 250, 7.6, 4000, 'min'], ['MITSA', 250, 3.4, null, null], ['ERSUL', 301, 5, 2000, 'min']
      ] }
    ],
    '21': [
      { id: 'IPTAS2F', name: 'IPTAS 2F', qnh: 'EH594', points: [
        ['IPTAS', null, null, 7000, 'min'], ['EH582', 103, 3.6, 6000, 'min'], ['EH594', 89, 5.3, null, null],
        ['BESTI', 64, 3.4, 4000, 'min'], ['GILIV', 122, 5, 2000, 'min']
      ] },
      { id: 'OKLOV2F', name: 'OKLOV 2F', qnh: 'DERUV', points: [
        ['OKLOV', null, null, null, null], ['EH589', 215, 8.5, 7000, 'min'], ['DERUV', 223, 4.7, 6000, 'min'], ['GEMTI', 311, 8.4, 4000, 'min'],
        ['GILIV', 303, 5, 2000, 'min']
      ] },
      { id: 'RUMER2F', name: 'RUMER 2F', qnh: 'VENAV', points: [
        ['RUMER', null, null, null, null], ['EH591', 223, 1.5, 7000, 'min'], ['VENAV', 223, 3.5, 6000, 'min'], ['EH596', 223, 4.4, null, null],
        ['GEMTI', 311, 3.1, 4000, 'min'], ['GILIV', 303, 5, 2000, 'min']
      ] },
      { id: 'SOPVI2F', name: 'SOPVI 2F', qnh: 'DERUV', points: [
        ['SOPVI', null, null, null, null], ['EH585', 341, 5.7, 7000, 'min'], ['DERUV', 341, 6.8, 6000, 'min'], ['GEMTI', 311, 8.4, 4000, 'min'],
        ['GILIV', 303, 5, 2000, 'min']
      ] }
    ]
  };

  const Y_TRANS = {
    '03': [
      { id: 'ITILV-Y', name: 'ITILV via RUSAL (Y)', points: [
        ['ITILV', null, null, null, null], ['RUSAL', 169, 8.3, null, null], ['EH574', 122, 5, 2000, 'min']
      ] },
      { id: 'MITSA-Y', name: 'MITSA (Y)', points: [
        ['MITSA', null, null, null, null], ['EH574', 302, 5, 2000, 'min']
      ] },
      { id: 'VECTORS-03Y', name: 'ATC vectors final (trainer)', points: [
        ['VECTORS', null, null, 2000, 'min']
      ] }
    ],
    '21': [
      { id: 'GEMTI-Y', name: 'GEMTI (Y)', points: [
        ['GEMTI', null, null, null, null], ['EH571', 297, 4, null, null], ['EH568', 242, 2.1, 2000, 'min']
      ] },
      { id: 'VECTORS-21Y', name: 'ATC vectors final (trainer)', points: [
        ['VECTORS', null, null, 2000, 'min']
      ] }
    ]
  };

  const VARIANTS = [
    { id: 'ILSX', kind: 'ILS', family: 'X', label: 'ILS X', short: 'ILS X', nav: 'ILS', hasLoc: true, hasGs: true, rnp: null },
    { id: 'LOCX', kind: 'LOC', family: 'X', label: 'LOC X', short: 'LOC X', nav: 'LOC', hasLoc: true, hasGs: false, rnp: null },
    { id: 'ILSY', kind: 'ILS', family: 'Y', label: 'ILS Y', short: 'ILS Y', nav: 'ILS', hasLoc: true, hasGs: true, rnp: null },
    { id: 'LOCY', kind: 'LOC', family: 'Y', label: 'LOC Y', short: 'LOC Y', nav: 'LOC', hasLoc: true, hasGs: false, rnp: null },
    { id: 'RNP', kind: 'RNP', family: 'RNP', procedure: 'RNPY', minima: 'LNAV/VNAV', label: 'RNP Y (LNAV/VNAV minima)', short: 'RNP Y', nav: 'GNSS', hasLoc: false, hasGs: false, rnp: 'LNAV/VNAV' },
    { id: 'LNAV', kind: 'RNP', family: 'RNP', procedure: 'RNPY', minima: 'LNAV', label: 'RNP Y (LNAV minima)', short: 'RNP Y', nav: 'GNSS', hasLoc: false, hasGs: false, rnp: 'LNAV' }
  ];

  function normalizeVariant(v) {
    return VARIANTS.find((x) => x.id === v || x.label === v || x.short === v) || VARIANTS[0];
  }
  function decisionAlt(runwayId, variant) {
    const r = RUNWAYS[runwayId];
    const v = normalizeVariant(variant);
    const key = v.kind === 'ILS' ? 'ils' : (v.kind === 'RNP' ? (v.id === 'LNAV' ? 'lnav' : 'rnav') : 'loc');
    return r.oca[key];
  }
  function transitionsFor(runwayId, variant) {
    const v = normalizeVariant(variant);
    if (v.family === 'Y' && v.kind !== 'RNP') return Y_TRANS[runwayId];
    return CDO[runwayId];
  }
  function variantList() {
    return VARIANTS.map((v) => ({ id: v.id, label: v.label }));
  }

  // Build a route from the runway threshold backwards, so every leg has a
  // consistent position. Course/distance values are the published inbound legs.
  // chartAltFt preserves published restrictions (null = none); altFt is a
  // continuous trainer VNAV profile constrained by those floors and RDH 50 ft.
  function buildRoute(runwayId, variant, transId, flightLevelPressureOffset = 0) {
    const r = RUNWAYS[runwayId];
    const v = normalizeVariant(variant);
    const list = transitionsFor(runwayId, v.id);
    const t = list.find((x) => x.id === transId) || list[0];
    const raw = t.points.map((p) => ({
      name: p[0], course: p[1], dist: p[2], chartAltFt: p[3],
      chartAltRule: p[3] == null ? null : normalizeAltRule(p[4])
    }));
    const last = raw[raw.length - 1];
    const isVector = last.name === 'VECTORS';
    const ifDist = r.ifDist[last.name] || 5.9;
    const fafDist = 5.9;
    if (!isVector) {
      raw.push({ name: r.faf, course: r.crs, dist: Math.max(0.5, ifDist - fafDist), chartAltFt: 2000, chartAltRule: 'min', faf: true });
      if (v.kind === 'ILS' || v.kind === 'LOC') {
        raw.push({ name: r.step, course: r.crs, dist: 2.1, chartAltFt: r.stepAltFt, chartAltRule: 'min', step: true });
        raw.push({ name: 'RWY' + r.id, course: r.crs, dist: 3.8, chartAltFt: null, chartAltRule: null, runway: true });
      } else {
        raw.push({ name: 'RWY' + r.id, course: r.crs, dist: fafDist, chartAltFt: null, chartAltRule: null, runway: true });
      }
    } else {
      // Vectors join the final approach 2.1 NM before the FAF (8 NM from THR).
      // The first fix has no published inbound course or distance.
      const fafName = r.faf;
      raw.length = 0;
      raw.push({ name: 'VECTORS', course: null, dist: null, chartAltFt: null, chartAltRule: null, vector: true });
      raw.push({ name: fafName, course: r.crs, dist: 2.1, chartAltFt: 2000, chartAltRule: 'min', faf: true });
      raw.push({ name: r.step, course: r.crs, dist: 2.1, chartAltFt: r.stepAltFt, chartAltRule: 'min', step: true });
      raw.push({ name: 'RWY' + r.id, course: r.crs, dist: 3.8, chartAltFt: null, chartAltRule: null, runway: true });
    }
    const n = raw.length;
    const coords = new Array(n);
    coords[n - 1] = { x: 0, y: 0 };
    for (let i = n - 2; i >= 0; i--) {
      const next = coords[i + 1];
      const leg = raw[i + 1];
      const a = rad(magToTrue(leg.course));
      coords[i] = { x: next.x - Math.sin(a) * leg.dist, y: next.y - Math.cos(a) * leg.dist };
    }
    // Continuous training profile: interpolate between published floor fixes,
    // ending at THR elevation + RDH 50 ft. Omitted chart altitudes stay null.
    const anchors = [];
    raw.forEach((p, i) => { if (p.chartAltFt != null) anchors.push(i); });
    anchors.push(n - 1);
    const train = new Array(n);
    for (let ai = 0; ai < anchors.length - 1; ai++) {
      const ai0 = anchors[ai], ai1 = anchors[ai + 1];
      const anchorAlt = (i, fallback) => {
        const v = raw[i].chartAltFt;
        if (v == null) return fallback;
        return v >= 6000 ? v - flightLevelPressureOffset : v;
      };
      const a0 = anchorAlt(ai0, r.thrElevFt + 50);
      const a1 = anchorAlt(ai1, r.thrElevFt + 50);
      let total = 0;
      const cum = [0];
      for (let i = ai0 + 1; i <= ai1; i++) { total += raw[i].dist || 0; cum.push(total); }
      for (let i = ai0; i <= ai1; i++) {
        const frac = total > 0 ? cum[i - ai0] / total : 0;
        train[i] = a0 + (a1 - a0) * frac;
      }
    }
    if (raw[0].chartAltFt == null && raw[0].runway !== true) {
      const firstKnown = anchors[0];
      for (let i = 0; i < firstKnown; i++) train[i] = train[firstKnown];
    }
    const points = raw.map((p, i) => {
      const chartAlt = p.chartAltFt;
      const chartAltRule = chartAlt == null ? null : normalizeAltRule(p.chartAltRule);
      const altLabel = chartAlt == null ? '' : formatAltRestriction(chartAlt, chartAltRule);
      return {
        id: p.name, name: p.name, courseMag: p.course, distNm: p.dist,
        altFt: Math.round(train[i]), chartAltFt: chartAlt, chartAltRule: chartAltRule, alt: altLabel,
        pos: coords[i], faf: !!p.faf, step: !!p.step, runway: !!p.runway,
        vector: !!p.vector,
        label: { dx: p.runway ? -7 : (i % 2 ? -7 : 8), dy: p.runway ? 2.5 : (i % 2 ? -2 : 2.5), anchor: p.runway || i % 2 ? 'end' : 'start' }
      };
    });
    return { trans: t, points, ifDist, isVector };
  }

  function routePreview(runwayId, variant, transId) {
    const route = buildRoute(runwayId, variant, transId);
    return route.points.map((q) => ({
      name: q.name, courseMag: q.courseMag, distNm: q.distNm,
      chartAltFt: q.chartAltFt, chartAltRule: q.chartAltRule, alt: q.alt,
      faf: q.faf, step: q.step, runway: q.runway, vector: q.vector
    }));
  }

  // Repeatable exercises use the same magnetic wind convention as the ND.
  function exerciseWeather(runway, variant, preset, prior) {
    const profiles = {
      clear: [2500, 10000, 1020, -25, 10, 18],
      marginal: [Math.ceil((decisionAlt(runway, variant) - RUNWAYS[runway].thrElevFt + 30) / 50) * 50, 2600, 1001, 20, 9, 6],
      fog: [70, 450, 1013, 0, 4, 3],
      gust: [900, 5200, 996, 35, 18, 8],
      cold: [1800, 9000, 1029, -10, 7, -23]
    };
    if (!Object.hasOwn(profiles, preset)) return generateWeather(runway, variant, prior);
    const [ceilingFt, visibilityM, qnh, offset, windSpd, tempC] = profiles[preset];
    const windDir = mod(RUNWAYS[runway].crs + offset);
    const gustKt = preset === 'gust' ? 26 : windSpd;
    const visKm = (visibilityM / 1000).toFixed(2).replace(/(\.\d)0$/, '$1');
    return {
      preset, qnh, windDir, windSpd, gustKt, tempC, ceilingFt, ceilingAglFt: ceilingFt, visibilityM, visKm,
      headwindKt: Math.round(windSpd * Math.cos(rad(offset))),
      crosswindKt: Math.round(windSpd * Math.sin(rad(offset))),
      label: `QNH ${qnh} hPa · wind ${String(windDir).padStart(3, '0')}°/${windSpd}${gustKt > windSpd ? 'G' + gustKt : ''} kt MAG · ceiling ${ceilingFt} ft AGL · vis ${visKm} km · ${tempC}°C`
    };
  }

  function generateWeather(runwayId, variant, prior) {
    const r = RUNWAYS[runwayId];
    const v = normalizeVariant(variant);
    const key = v.kind === 'ILS' ? 'ils' : (v.kind === 'RNP' ? (v.id === 'LNAV' ? 'lnav' : 'rnav') : 'loc');
    const och = r.och[key];
    let tries = 0;
    let w;
    do {
      const rnd = () => Math.random();
      const offset = Math.round((rnd() * 80 - 40));
      let spd = Math.round(6 + rnd() * 14);
      if (Math.abs(spd * Math.sin(rad(offset))) > 12) spd = Math.max(4, Math.floor(12 / Math.abs(Math.sin(rad(offset)))));
      const cross = spd * Math.sin(rad(offset));
      const head = spd * Math.cos(rad(offset));
      const ceilMin = Math.max(v.kind === 'ILS' ? 300 : 400, och + 100);
      const ceilMax = v.kind === 'ILS' ? 1800 : 3500;
      const ceiling = Math.ceil((ceilMin + Math.pow(rnd(), 1.35) * (ceilMax - ceilMin)) / 100) * 100;
      const visMin = v.kind === 'ILS' ? 2200 : 3000;
      const visMax = v.kind === 'ILS' ? 6500 : 10000;
      const ceilFrac = clamp((ceiling - ceilMin) / Math.max(1, ceilMax - ceilMin), 0, 1);
      const visFrac = clamp(0.12 + ceilFrac * 0.48 + rnd() * 0.5, 0, 1);
      const visibilityM = Math.round((visMin + visFrac * (visMax - visMin)) / 100) * 100;
      let qnh = Math.round(990 + rnd() * 40);
      if (qnh === 1013) qnh = 1014;
      const dir = mod(r.crs + offset, 360);
      w = {
        qnh, windDir: dir, windSpd: spd, tempC: 15,
        headwindKt: Math.round(head), crosswindKt: Math.round(cross),
        ceilingFt: ceiling, ceilingAglFt: ceiling, visibilityM,
        visKm: (visibilityM / 1000).toFixed(1),
        label: `QNH ${qnh} hPa · wind ${String(dir).padStart(3, '0')}°/${spd} kt MAG · ceiling ${ceiling} ft AGL · vis ${(visibilityM / 1000).toFixed(1)} km · 15°C`
      };
    } while (prior && (
      (w.qnh === prior.qnh && w.windDir === prior.windDir && w.windSpd === prior.windSpd) ||
      (w.ceilingFt === prior.ceilingFt && w.visibilityM === prior.visibilityM)
    ) && ++tries < 12);
    return w;
  }

  function validRandomEntries(runwayId, variant) {
    return transitionsFor(runwayId, variant).filter((t) => !/^VECTORS/.test(t.id));
  }

  function pickRandomScenario(previousKey, previousWeather, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const combos = [];
    for (const runwayId of ['03', '21']) {
      for (const v of VARIANTS) combos.push({ runwayId, variantId: v.id, key: `${runwayId}-${v.id}` });
    }
    const pool = combos.filter((c) => c.key !== previousKey);
    const chosen = pool[Math.floor(rand() * pool.length) % pool.length];
    const entries = validRandomEntries(chosen.runwayId, chosen.variantId);
    const entry = entries[Math.floor(rand() * entries.length) % entries.length];
    const weather = generateWeather(chosen.runwayId, chosen.variantId, previousWeather);
    return buildScenario({
      runway: chosen.runwayId, variant: chosen.variantId, transition: entry.id,
      startMode: 'full', weather, random: true
    });
  }

  function buildScenario(opts) {
    const runwayId = RUNWAYS[opts.runway] ? opts.runway : '21';
    const r = RUNWAYS[runwayId];
    const v = normalizeVariant(opts.variant || 'ILSX');
    const transId = opts.transition || transitionsFor(runwayId, v.id)[0].id;
    const weather = opts.weather || generateWeather(runwayId, v.id);
    const baseRoute = buildRoute(runwayId, v.id, transId);
    const rawStartAlt = baseRoute.points[0].altFt;
    const highStart = rawStartAlt >= 6000;
    const randomStart = !!opts.random;
    const startBaroStd = !opts.legacy && highStart && !!baseRoute.trans.qnh;
    const route = startBaroStd
      ? buildRoute(runwayId, v.id, transId, (1013 - weather.qnh) * 30)
      : baseRoute;
    const points = route.points;
    if (opts.legacy) {
      const eh594 = points.find((q) => q.name === 'EH594');
      if (eh594) eh594.altFt = 5100;
    }
    const first = points[0], last = points[points.length - 1];
    const decision = decisionAlt(runwayId, v.id);
    const missedPlan = missedApproach(runwayId, v.id);
    const initialLeg = missedPlan.legs[0];
    const holdLeg = missedPlan.legs[missedPlan.legs.length - 1];
    const hold = missedPlan.hold;
    const fmtAlt = (ft) => String(Math.round(ft)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const missed = `Climb to ${fmtAlt(initialLeg.altFt)} ft on track ${String(initialLeg.courseMag).padStart(3, '0')}° MAG. At ${initialLeg.fix}${v.kind === 'RNP' ? '' : ' (' + initialLeg.chartDistNm.toFixed(1) + ' EHV)'}, turn ${missedPlan.turnDirection} and climb to ${fmtAlt(holdLeg.altFt)} ft to join the ${hold.fix} hold. Inform ATC. MAP shows the simulated turn and ${hold.turnDirection}-hand hold.`;
    const course = r.crs;
    const freq = '109.75';
    const ident = r.loc;
    const isIls = v.kind === 'ILS';
    const isLoc = v.kind === 'LOC';
    const isRnp = v.kind === 'RNP';
    const startMode = opts.startMode || 'full';
    let start = null;
    if (opts.legacy) {
      const eh594 = points.find((p) => p.name === 'EH594') || first;
      const besti = points.findIndex((p) => p.name === 'BESTI');
      const next = points[Math.max(besti, 0)];
      start = {
        x: eh594.pos.x, y: eh594.pos.y, altFt: 5100, ias: 210, hdg: next.id === 'BESTI' ? 64 : (next.courseMag || course),
        vs: -1200, mcpAlt: 4000, wp: Math.max(0, points.findIndex((p) => p.name === 'BESTI')),
        dist: Math.hypot(next.pos.x - eh594.pos.x, next.pos.y - eh594.pos.y)
      };
    } else {
      const next = points[1] || last;
      const startAlt = first.altFt != null ? first.altFt : (next.altFt != null ? next.altFt + 400 : 3000);
      const nextAlt = next.altFt != null ? next.altFt : startAlt;
      const diff = nextAlt - startAlt;
      const legDist = next.distNm || 3;
      const vs = diff < -50 ? Math.max(-1500, Math.round(diff / Math.max(0.3, legDist / 3))) : (diff > 50 ? 1000 : -600);
      if (randomStart) {
        const startIas = highStart ? 210 : 180;
        const randomVs = Math.abs(diff) < 50 ? 0 : Math.max(-1800, Math.min(1200, vs || 0));
        const targetAlt = next.chartAltFt != null ? next.chartAltFt : Math.round(nextAlt / 100) * 100;
        start = {
          x: first.pos.x, y: first.pos.y, altFt: startAlt, indicatedAltFt: rawStartAlt,
          ias: startIas, hdg: next.courseMag || course, track: next.courseMag || course,
          vs: randomVs,
          mcpAlt: targetAlt, mcpSpd: startIas,
          wp: points.length > 1 ? 1 : 0,
          targetFix: next.name || '',
          dist: Math.hypot(next.pos.x - first.pos.x, next.pos.y - first.pos.y)
        };
      } else {
        start = {
          x: first.pos.x, y: first.pos.y, altFt: startAlt,
          ias: 210, hdg: next.courseMag || course,
          vs: Math.max(-1800, Math.min(1200, vs || -800)),
          mcpAlt: next.chartAltFt ?? Math.round(nextAlt / 100) * 100,
          wp: points.length > 1 ? 1 : 0,
          dist: Math.hypot(next.pos.x - first.pos.x, next.pos.y - first.pos.y)
        };
      }
    }
    const kindLabel = isIls ? 'ILS' : isLoc ? 'LOC' : (v.id === 'LNAV' ? 'RNP LNAV' : 'RNP LNAV/VNAV');
    const rnpMinima = isRnp ? v.rnp : null;
    const procedureName = `${v.label} RWY ${r.id}`;
    return {
      id: `${runwayId}-${v.id}-${transId}`,
      legacy: !!opts.legacy,
      random: randomStart, randomHigh: highStart, baroStd: startBaroStd,
      runwayId, runway: r, variant: v.id, variantDef: v, transitionId: route.trans.id, transitionName: route.trans.name,
      routePoints: points, runwayTHR: last.pos, crs: course, freq, ident,
      faf: r.faf, fafName: r.faf, stepFix: r.step, stepAltFt: r.stepAltFt,
      fafDme: 6.1, dmeAtThrNm: 0.2, locHalfAngleDeg: 2.5, locHalfWidthFt: 350,
      gsDeg: 3, rdhFt: 50, thrElevFt: r.thrElevFt, endElevFt: r.endElevFt, ldaM: 2757, widthM: 45, displacedM: 244,
      start, startMode, weather,
      isIls, isLoc, isRnp, hasLoc: v.hasLoc, hasGs: v.hasGs, rnp: v.rnp,
      // RNP APCH exercise. Keep the final requirement selected throughout.
      navFault: isRnp && opts.navFault === 'anp' ? 'anp' : null,
      minTempC: v.id === 'RNP' ? -20 : null,
      rnpNm: isRnp ? 0.3 : null, gpsUpdate: isRnp ? true : false,
      ocaFt: r.oca[isIls ? 'ils' : (isRnp ? (v.id === 'LNAV' ? 'lnav' : 'rnav') : 'loc')],
      ochFt: r.och[isIls ? 'ils' : (isRnp ? (v.id === 'LNAV' ? 'lnav' : 'rnav') : 'loc')],
      decisionAltFt: decision,
      decisionLabel: (isIls || (isRnp && v.id === 'RNP')) ? 'DA' : 'MDA',
      procedureName, kindLabel, short: v.short, rnpMinima,
      procedureId: v.procedure || v.id,
      title: `${v.short} RWY ${r.id}`,
      navLabel: isRnp ? 'GNSS' : `${v.kind} ${freq} ${ident}`,
      approachLabel: `${v.short} · RWY ${r.id}`,
      officialPdf: `assets/plates/EHEH-IAC-${runwayId}-${isRnp ? 'RNP-Y' : ((isIls || isLoc) ? (v.family === 'X' ? 'ILS-LOC-X' : 'ILS-LOC-Y') : 'RNP-Y')}.pdf`,
      missed, missedApproach: missedPlan, missedLegs: missedPlan.legs, missedHold: hold,
      qnh: weather.qnh, windDir: weather.windDir, windSpd: weather.windSpd,
      legacyQnhSwitch: route.trans.qnh || null
    };
  }


  // North-up route chart for the live approach chooser. Every leg fix is
  // annotated with its published chart altitude minimum (or an em dash where
  // none is published). Wide charts use callouts around the map; narrow charts
  // keep the same in-chart callouts with leaders, growing taller so phones
  // never need horizontal scrolling.
  function routeFixMeta(route, r) {
    return route.points.map((q, i) => {
      let role = '', lead = '';
      if (q.vector) { role = 'Vectors (sim)'; lead = 'VECTORS (sim)'; }
      else if (q.runway) { role = 'THR / MAPt'; lead = `THR RWY ${r.id}`; }
      else if (q.step) { role = 'Step (DME 4.0)'; lead = `STEP ${q.name}`; }
      else if (q.faf) { role = 'FAF'; lead = `FAF ${q.name}`; }
      else if (i === 0) { role = 'IF / entry'; lead = `IF ${q.name}`; }
      else lead = q.name;
      const floor = formatAltRestriction(q.chartAltFt, q.chartAltRule);
      const kind = q.vector ? 'vector' : q.runway ? 'threshold' : q.step ? 'step' : q.faf ? 'faf' : i === 0 ? 'entry' : 'fix';
      return { idx: i, name: q.name, role, lead, floor, rule: q.chartAltRule || '', hasFloor: q.chartAltFt != null, kind, q };
    });
  }

  function renderRoutePreview(runwayId, variant, transId, options) {
    options = options || {};
    const requested = Number(options.width);
    const width = Number.isFinite(requested) && requested > 0 ? requested : 760;
    const layout = options.layout === 'compact' || options.layout === 'wide'
      ? options.layout
      : (width < 620 ? 'compact' : 'wide');
    if (layout === 'compact') return renderCompactRoutePreview(runwayId, variant, transId, Math.max(220, Math.round(width)));
    return renderWideRoutePreview(runwayId, variant, transId, Math.max(620, Math.round(width)));
  }

  function renderWideRoutePreview(runwayId, variant, transId, W) {
    const route = buildRoute(runwayId, variant, transId);
    const r = RUNWAYS[runwayId];
    const pts = route.points;
    const H = 270;
    const padX = 46, padY = 42;
    const rwyLen = 2757 / 1852;
    const rwyA = rad(magToTrue(r.crs));
    const rwyEndPos = { x: Math.sin(rwyA) * rwyLen, y: Math.cos(rwyA) * rwyLen };
    const xs = pts.map((q) => q.pos.x).concat([rwyEndPos.x]);
    const ys = pts.map((q) => q.pos.y).concat([rwyEndPos.y]);
    const minX = Math.min(...xs, 0), maxX = Math.max(...xs, 0);
    const minY = Math.min(...ys, 0), maxY = Math.max(...ys, 0);
    const spanX = Math.max(maxX - minX, 0.5), spanY = Math.max(maxY - minY, 0.5);
    const sc = Math.min((W - padX * 2) / spanX, (H - padY * 2) / spanY);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const sx = (x) => W / 2 + (x - cx) * sc;
    const sy = (y) => H / 2 - (y - cy) * sc;
    const fixes = routeFixMeta(route, r).map((f) => {
      const x = sx(f.q.pos.x), y = sy(f.q.pos.y);
      return Object.assign(f, {
        x, y,
        w: Math.max(48, Math.max(f.lead.length, f.floor.length) * 6.0 + 14), h: 29
      });
    });
    const placed = [];
    const overlaps = (a, b) => !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
    const reserve = (x1, y1, x2, y2) => placed.push({ x1, y1, x2, y2 });
    reserve(8, 8, 52, 34);
    const scaleNm = [1, 2, 5, 10, 20, 30, 50].reduce((best, n) =>
      Math.abs(n * sc - 56) < Math.abs(best * sc - 56) ? n : best, 1);
    reserve(10, H - 34, 24 + scaleNm * sc, H - 8);
    reserve(W - 158, H - 28, W - 4, H - 4);
    fixes.forEach((f) => reserve(f.x - 7, f.y - 7, f.x + 7, f.y + 7));
    // Place dense final-approach callouts first so they claim the clearest gaps.
    [...fixes].sort((a, b) => b.idx - a.idx).forEach((f) => {
      const candidates = [];
      for (const gap of [10, 22, 36, 52]) {
        for (const dy of [-f.h / 2, -f.h - 8, 8, -f.h - 24, 24]) {
          candidates.push({ x: f.x + gap, y: f.y + dy });
          candidates.push({ x: f.x - gap - f.w, y: f.y + dy });
        }
      }
      for (const vGap of [14, 34, 52]) {
        for (const shift of [0, -22, 22, -44, 44]) {
          candidates.push({ x: f.x - f.w / 2 + shift, y: f.y - f.h - vGap });
          candidates.push({ x: f.x - f.w / 2 + shift, y: f.y + vGap });
        }
      }
      let best = null;
      for (const c of candidates) {
        const rect = { x1: c.x, y1: c.y, x2: c.x + f.w, y2: c.y + f.h };
        if (rect.x1 < 8 || rect.y1 < 8 || rect.x2 > W - 8 || rect.y2 > H - 8) continue;
        if (placed.some((q) => overlaps(rect, q))) continue;
        best = c;
        break;
      }
      if (!best) {
        // Systematic fallback: nearest free position to the marker.
        let bestDist = Infinity;
        for (let y = 8; y <= H - 8 - f.h; y += 4) {
          for (let x = 8; x <= W - 8 - f.w; x += 4) {
            const rect = { x1: x, y1: y, x2: x + f.w, y2: y + f.h };
            if (placed.some((q) => overlaps(rect, q))) continue;
            const dx = clamp(f.x, x, x + f.w) - f.x;
            const dy = clamp(f.y, y, y + f.h) - f.y;
            const d = dx * dx + dy * dy;
            if (d < bestDist) { bestDist = d; best = { x, y }; }
          }
        }
      }
      if (!best) best = { x: clamp(f.x + 10, 8, W - 8 - f.w), y: clamp(f.y - f.h - 8, 8, H - 8 - f.h) };
      f.box = { x: best.x, y: best.y, x1: best.x, y1: best.y, x2: best.x + f.w, y2: best.y + f.h };
      placed.push(f.box);
    });
    const routePts = pts.map((q) => `${sx(q.pos.x).toFixed(1)},${sy(q.pos.y).toFixed(1)}`).join(' ');
    const legLines = pts.slice(1).map((q, i) => {
      const a = pts[i], b = q;
      const title = `${b.name}${b.courseMag != null ? ` · ${String(b.courseMag).padStart(3, '0')}°` : ''}${b.distNm != null ? ` · ${b.distNm.toFixed(1)} NM` : ''}`;
      return `<line class="route-leg" x1="${sx(a.pos.x).toFixed(1)}" y1="${sy(a.pos.y).toFixed(1)}" x2="${sx(b.pos.x).toFixed(1)}" y2="${sy(b.pos.y).toFixed(1)}"><title>${title}</title></line>`;
    }).join('');
    const markers = fixes.map((f) => {
      const q = f.q;
      const title = `${f.name}${q.chartAltFt != null ? ` · ${f.floor}` : ''}`;
      if (q.runway) return `<rect class="route-fix-symbol route-thr" x="${(f.x - 4).toFixed(1)}" y="${(f.y - 4).toFixed(1)}" width="8" height="8" rx="1.2"><title>${title}</title></rect>`;
      const cls = q.vector ? 'route-fix-symbol route-sym-vector' : q.faf ? 'route-fix-symbol route-sym-faf' : q.step ? 'route-fix-symbol route-sym-step' : q.chartAltFt != null ? 'route-fix-symbol route-sym-restricted' : 'route-fix-symbol route-sym-fix';
      return `<rect class="${cls}" x="${(f.x - 4).toFixed(1)}" y="${(f.y - 4).toFixed(1)}" width="8" height="8" transform="rotate(45 ${f.x.toFixed(1)} ${f.y.toFixed(1)})"><title>${title}</title></rect>`;
    }).join('');
    const leaders = fixes.map((f) => {
      const nx = clamp(f.x, f.box.x1, f.box.x2), ny = clamp(f.y, f.box.y1, f.box.y2);
      const d = Math.hypot(nx - f.x, ny - f.y);
      return d > 5 ? `<line class="route-leader" data-fix="${f.name}" x1="${f.x.toFixed(1)}" y1="${f.y.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"/>` : '';
    }).join('');
    const callouts = fixes.map((f) => {
      const hasFloor = f.hasFloor;
      return `<g class="route-fix${hasFloor ? ' has-floor' : ''}" data-fix="${f.name}" data-role="${f.role}" data-floor="${f.floor}" data-rule="${f.rule}" data-kind="${f.kind}">` +
        `<rect class="route-fix-box" x="${f.box.x.toFixed(1)}" y="${f.box.y.toFixed(1)}" width="${f.w.toFixed(1)}" height="${f.h}"/>` +
        `<text class="route-fix-name" x="${(f.box.x + 6).toFixed(1)}" y="${(f.box.y + 12).toFixed(1)}">${f.lead}</text>` +
        `<text class="route-fix-floor${hasFloor ? ' has-floor' : ' no-floor'}" x="${(f.box.x + 6).toFixed(1)}" y="${(f.box.y + 25).toFixed(1)}">${f.floor}</text></g>`;
    }).join('');
    const thr = { x: sx(0), y: sy(0) }, rwyEnd = { x: sx(rwyEndPos.x), y: sy(rwyEndPos.y) };
    const scaleX = 16, scaleY = H - 14, scaleW = scaleNm * sc;
    const aria = `North-up route chart: ${fixes.map((f) => `${f.lead} ${f.floor}`).join(', ')}`;
    return `<svg class="route-chart route-chart-wide" data-layout="wide" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${aria}">` +
      `<rect width="${W}" height="${H}" fill="#06111b"/>` +
      `<g class="route-grid"><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/><line x1="${W / 2}" y1="0" x2="${W / 2}" y2="${H}"/></g>` +
      `<polyline class="route-path-halo" points="${routePts}"/>` +
      `<g class="route-legs">${legLines}</g>` +
      `<polyline class="route-path" points="${routePts}"/>` +
      `<line class="route-rwy" x1="${thr.x.toFixed(1)}" y1="${thr.y.toFixed(1)}" x2="${rwyEnd.x.toFixed(1)}" y2="${rwyEnd.y.toFixed(1)}"/>` +
      `${markers}${leaders}${callouts}` +
      `<text class="route-chart-axis" x="14" y="24">N ↑</text>` +
      `<g class="route-scale"><line x1="${scaleX}" y1="${scaleY}" x2="${(scaleX + scaleW).toFixed(1)}" y2="${scaleY}"/>` +
      `<line x1="${scaleX}" y1="${scaleY - 3}" x2="${scaleX}" y2="${scaleY + 3}"/><line x1="${(scaleX + scaleW).toFixed(1)}" y1="${scaleY - 3}" x2="${(scaleX + scaleW).toFixed(1)}" y2="${scaleY + 3}"/>` +
      `<text x="${(scaleX + scaleW / 2).toFixed(1)}" y="${scaleY - 5}" text-anchor="middle">${scaleNm} NM</text></g>` +
      `<text class="route-chart-note" x="${W - 12}" y="${H - 12}" text-anchor="end">CHART RESTRICTIONS · NORTH UP</text></svg>`;
  }

  function renderCompactRoutePreview(runwayId, variant, transId, W) {
    const route = buildRoute(runwayId, variant, transId);
    const r = RUNWAYS[runwayId];
    const pts = route.points;
    const meta = routeFixMeta(route, r);
    const padX = 22, padY = 34;
    const rwyLen = 2757 / 1852;
    const rwyA = rad(magToTrue(r.crs));
    const rwyEndPos = { x: Math.sin(rwyA) * rwyLen, y: Math.cos(rwyA) * rwyLen };
    const xs = pts.map((q) => q.pos.x).concat([rwyEndPos.x]);
    const ys = pts.map((q) => q.pos.y).concat([rwyEndPos.y]);
    const minX = Math.min(...xs, 0), maxX = Math.max(...xs, 0);
    const minY = Math.min(...ys, 0), maxY = Math.max(...ys, 0);
    const spanX = Math.max(maxX - minX, 0.5), spanY = Math.max(maxY - minY, 0.5);
    const sc = (W - padX * 2) / spanX;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const sx = (x) => W / 2 + (x - cx) * sc;
    const sy = (H, y) => H / 2 - (y - cy) * sc;
    const overlaps = (a, b) => !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
    const segRect = (a, b, r) => {
      let t0 = 0, t1 = 1;
      const dx = b.x - a.x, dy = b.y - a.y;
      const clip = (p, q) => {
        if (p === 0) return q >= 0;
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
        return true;
      };
      return clip(-dx, a.x - r.x1) && clip(dx, r.x2 - a.x) &&
        clip(-dy, a.y - r.y1) && clip(dy, r.y2 - a.y);
    };

    function layoutAt(H, allowLegCover) {
      const fixes = meta.map((f) => Object.assign({}, f, {
        x: sx(f.q.pos.x), y: sy(H, f.q.pos.y),
        w: Math.max(48, Math.max(f.lead.length, f.floor.length) * 6.0 + 14), h: 29
      }));
      const legSegments = [];
      for (let i = 1; i < fixes.length; i++) {
        legSegments.push([{ x: fixes[i - 1].x, y: fixes[i - 1].y }, { x: fixes[i].x, y: fixes[i].y }]);
      }
      const thr = { x: sx(0), y: sy(H, 0) };
      const rwyEnd = { x: sx(rwyEndPos.x), y: sy(H, rwyEndPos.y) };
      legSegments.push([thr, rwyEnd]);
      const placed = [];
      const reserve = (x1, y1, x2, y2) => placed.push({ x1, y1, x2, y2 });
      reserve(8, 8, 48, 34);
      reserve(8, H - 36, W - 8, H - 8);
      fixes.forEach((f) => reserve(f.x - 7, f.y - 7, f.x + 7, f.y + 7));
      const coversLeg = (rect) => {
        const grown = { x1: rect.x1 - 2, y1: rect.y1 - 2, x2: rect.x2 + 2, y2: rect.y2 + 2 };
        return legSegments.some(([a, b]) => segRect(a, b, grown));
      };
      // Dense final-approach callouts claim the clearest gaps first.
      const order = [...fixes].sort((a, b) => b.idx - a.idx);
      for (const f of order) {
        const fits = (x, y) => {
          const rect = { x1: x, y1: y, x2: x + f.w, y2: y + f.h };
          if (rect.x1 < 6 || rect.y1 < 6 || rect.x2 > W - 6 || rect.y2 > H - 6) return null;
          if (placed.some((q) => overlaps(rect, q))) return null;
          return rect;
        };
        const candidates = [];
        const add = (x, y) => {
          const rect = fits(x, y);
          if (!rect) return;
          const dx = clamp(f.x, rect.x1, rect.x2) - f.x;
          const dy = clamp(f.y, rect.y1, rect.y2) - f.y;
          candidates.push({ x, y, rect, dist: dx * dx + dy * dy });
        };
        for (const gap of [8, 14, 22, 32, 44, 58, 74, 92, 112]) {
          for (const dy of [-f.h / 2, -f.h - 6, 6, -f.h - 18, 18, -f.h - 32, 32, -f.h - 48, 48]) {
            add(f.x + gap, f.y + dy);
            add(f.x - gap - f.w, f.y + dy);
          }
        }
        for (const vGap of [8, 16, 28, 42, 58, 76, 96, 118]) {
          for (const shift of [0, -18, 18, -36, 36, -54, 54, -72, 72]) {
            add(f.x - f.w / 2 + shift, f.y - f.h - vGap);
            add(f.x - f.w / 2 + shift, f.y + vGap);
          }
        }
        for (const dx of [10, 22, 36, 52, 70]) {
          for (const dy of [10, 22, 36, 52, 70]) {
            add(f.x + dx, f.y - dy - f.h);
            add(f.x - dx - f.w, f.y - dy - f.h);
            add(f.x + dx, f.y + dy);
            add(f.x - dx - f.w, f.y + dy);
          }
        }
        candidates.sort((a, b) => a.dist - b.dist);
        let best = null;
        for (const c of candidates) {
          if (allowLegCover || !coversLeg(c.rect)) { best = c; break; }
        }
        if (!best) {
          let bestScore = Infinity;
          for (let y = 6; y <= H - 6 - f.h; y += 4) {
            for (let x = 6; x <= W - 6 - f.w; x += 4) {
              const rect = fits(x, y);
              if (!rect) continue;
              if (!allowLegCover && coversLeg(rect)) continue;
              const dx = clamp(f.x, rect.x1, rect.x2) - f.x;
              const dy = clamp(f.y, rect.y1, rect.y2) - f.y;
              const score = dx * dx + dy * dy;
              if (score < bestScore) { bestScore = score; best = { x, y, rect }; }
            }
          }
        }
        if (!best) return null;
        f.box = best.rect;
        placed.push(f.box);
      }
      return { H, fixes, thr, rwyEnd };
    }

    const initialH = Math.max(260, Math.ceil(spanY * sc + 190));
    let layout = null;
    for (let H = initialH; H <= 1000; H += 40) {
      layout = layoutAt(H, false);
      if (layout) break;
    }
    if (!layout) layout = layoutAt(1000, true);
    const { H, fixes, thr, rwyEnd } = layout;
    const routePts = pts.map((q) => `${sx(q.pos.x).toFixed(1)},${sy(H, q.pos.y).toFixed(1)}`).join(' ');
    const legLines = pts.slice(1).map((q, i) => {
      const a = pts[i], b = q;
      const title = `${b.name}${b.courseMag != null ? ` · ${String(b.courseMag).padStart(3, '0')}°` : ''}${b.distNm != null ? ` · ${b.distNm.toFixed(1)} NM` : ''}`;
      return `<line class="route-leg" x1="${sx(a.pos.x).toFixed(1)}" y1="${sy(H, a.pos.y).toFixed(1)}" x2="${sx(b.pos.x).toFixed(1)}" y2="${sy(H, b.pos.y).toFixed(1)}"><title>${title}</title></line>`;
    }).join('');
    const markers = fixes.map((f) => {
      const q = f.q;
      const title = `${f.name}${q.chartAltFt != null ? ` · ${f.floor}` : ''}`;
      if (q.runway) return `<rect class="route-fix-symbol route-thr" x="${(f.x - 4).toFixed(1)}" y="${(f.y - 4).toFixed(1)}" width="8" height="8" rx="1.2"><title>${title}</title></rect>`;
      const cls = q.vector ? 'route-fix-symbol route-sym-vector' : q.faf ? 'route-fix-symbol route-sym-faf' : q.step ? 'route-fix-symbol route-sym-step' : q.chartAltFt != null ? 'route-fix-symbol route-sym-restricted' : 'route-fix-symbol route-sym-fix';
      return `<rect class="${cls}" x="${(f.x - 4).toFixed(1)}" y="${(f.y - 4).toFixed(1)}" width="8" height="8" transform="rotate(45 ${f.x.toFixed(1)} ${f.y.toFixed(1)})"><title>${title}</title></rect>`;
    }).join('');
    const leaders = fixes.map((f) => {
      const nx = clamp(f.x, f.box.x1, f.box.x2), ny = clamp(f.y, f.box.y1, f.box.y2);
      return `<line class="route-leader" data-fix="${f.name}" x1="${f.x.toFixed(1)}" y1="${f.y.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"/>`;
    }).join('');
    const callouts = fixes.map((f) => {
      const hasFloor = f.hasFloor;
      return `<g class="route-fix${hasFloor ? ' has-floor' : ''}" data-fix="${f.name}" data-role="${f.role}" data-floor="${f.floor}" data-rule="${f.rule}" data-kind="${f.kind}">` +
        `<rect class="route-fix-box" x="${f.box.x1.toFixed(1)}" y="${f.box.y1.toFixed(1)}" width="${f.w.toFixed(1)}" height="${f.h}"/>` +
        `<text class="route-fix-name" x="${(f.box.x1 + 6).toFixed(1)}" y="${(f.box.y1 + 12).toFixed(1)}">${f.lead}</text>` +
        `<text class="route-fix-floor${hasFloor ? ' has-floor' : ' no-floor'}" x="${(f.box.x1 + 6).toFixed(1)}" y="${(f.box.y1 + 25).toFixed(1)}">${f.floor}</text></g>`;
    }).join('');
    const scaleNm = [1, 2, 5, 10, 20, 30, 50].reduce((best, n) =>
      Math.abs(n * sc - Math.min(56, Math.max(28, W * 0.15))) < Math.abs(best * sc - Math.min(56, Math.max(28, W * 0.15))) ? n : best, 1);
    const scaleX = 16, scaleY = H - 18, scaleW = scaleNm * sc;
    const aria = `North-up route chart: ${fixes.map((f) => `${f.lead} ${f.floor}`).join(', ')}`;
    return `<svg class="route-chart route-chart-compact" data-layout="compact" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${aria}">` +
      `<rect width="${W}" height="${H}" fill="#06111b"/>` +
      `<g class="route-grid"><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/><line x1="${W / 2}" y1="0" x2="${W / 2}" y2="${H}"/></g>` +
      `<polyline class="route-path-halo" points="${routePts}"/>` +
      `<g class="route-legs">${legLines}</g>` +
      `<polyline class="route-path" points="${routePts}"/>` +
      `<line class="route-rwy" x1="${thr.x.toFixed(1)}" y1="${thr.y.toFixed(1)}" x2="${rwyEnd.x.toFixed(1)}" y2="${rwyEnd.y.toFixed(1)}"/>` +
      `${markers}${leaders}${callouts}` +
      `<text class="route-chart-axis" x="14" y="24">N ↑</text>` +
      `<g class="route-scale"><line x1="${scaleX}" y1="${scaleY}" x2="${(scaleX + scaleW).toFixed(1)}" y2="${scaleY}"/>` +
      `<line x1="${scaleX}" y1="${scaleY - 3}" x2="${scaleX}" y2="${scaleY + 3}"/><line x1="${(scaleX + scaleW).toFixed(1)}" y1="${scaleY - 3}" x2="${(scaleX + scaleW).toFixed(1)}" y2="${scaleY + 3}"/>` +
      `<text x="${(scaleX + scaleW / 2).toFixed(1)}" y="${scaleY - 5}" text-anchor="middle">${scaleNm} NM</text></g>` +
      `<text class="route-chart-note" x="${W - 8}" y="${H - 11}" text-anchor="end">CHART RESTRICTIONS · NORTH UP</text></svg>`;
  }

  // SVG practice plate rendered from the local EHEH procedure catalog.
  function renderPlate(p) {
    const mapH = 310, profH = 190, PW = 640;
    const pts = p.routePoints;
    const rwyA = rad(magToTrue(p.crs));
    const rwyLen = p.ldaM / 1852;
    const rwyEndPos = { x: Math.sin(rwyA) * rwyLen, y: Math.cos(rwyA) * rwyLen };
    const xs = pts.map((q) => q.pos.x).concat([rwyEndPos.x]), ys = pts.map((q) => q.pos.y).concat([rwyEndPos.y]);
    const minX = Math.min(...xs, 0), maxX = Math.max(...xs, 0), minY = Math.min(...ys, 0), maxY = Math.max(...ys, 0);
    const spanX = Math.max(maxX - minX, 0.5), spanY = Math.max(maxY - minY, 0.5);
    const pad = 46;
    // Use the actual aspect ratio rather than forcing a square, filling available width.
    const sc = Math.min((720 - pad * 2) / spanX, (mapH - pad * 2) / spanY);
    const W = Math.max(320, Math.ceil(spanX * sc) + 2 * pad);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const sx = (x) => W / 2 + (x - cx) * sc;
    const sy = (y) => mapH / 2 - (y - cy) * sc;
    const path = pts.map((q) => `${sx(q.pos.x).toFixed(1)},${sy(q.pos.y).toFixed(1)}`).join(' ');
    const thr = { x: sx(0), y: sy(0) };
    const rwyEnd = { x: sx(rwyEndPos.x), y: sy(rwyEndPos.y) };
    const fixPts = pts.map((q) => ({ x: sx(q.pos.x), y: sy(q.pos.y), q }));
    const routeSegments = [];
    for (let i = 1; i < fixPts.length; i++) {
      routeSegments.push([fixPts[i - 1].x, fixPts[i - 1].y, fixPts[i].x, fixPts[i].y]);
    }
    routeSegments.push([thr.x, thr.y, rwyEnd.x, rwyEnd.y]);
    const placedRects = [];
    const markerRects = fixPts.map((f) => ({ x1: f.x - 8, y1: f.y - 8, x2: f.x + 8, y2: f.y + 8 }));
    markerRects.push({ x1: thr.x - 8, y1: thr.y - 8, x2: thr.x + 8, y2: thr.y + 8 });
    function overlaps(a, b) {
      return !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
    }
    function segmentHitsRect(seg, r, pad) {
      const ax = seg[0], ay = seg[1], dx = seg[2] - ax, dy = seg[3] - ay;
      const xmin = r.x1 - pad, xmax = r.x2 + pad, ymin = r.y1 - pad, ymax = r.y2 + pad;
      let t0 = 0, t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-9) return q >= 0;
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
        return true;
      };
      return clip(-dx, ax - xmin) && clip(dx, xmax - ax) && clip(-dy, ay - ymin) && clip(dy, ymax - ay);
    }
    function rectFree(r) {
      if (r.x1 < 3 || r.x2 > W - 3 || r.y1 < 3 || r.y2 > mapH - 3) return false;
      if (placedRects.some((q) => overlaps(r, q))) return false;
      if (markerRects.some((q) => overlaps(r, q))) return false;
      return !routeSegments.some((seg) => segmentHitsRect(seg, r, 2.5));
    }
    const plateAlt = (alt, rule) => alt == null ? '' : formatAltRestriction(alt, rule);
    function placeLabel(name, altText, x, y, cls, fixName, rule) {
      const alt = altText || '';
      const w = Math.max(26, Math.max(name.length * 6.2, alt.length * 5.6) + 8);
      const h = alt ? 24 : 13;
      const candidates = [];
      const add = (lx, ly, anchor) => {
        const x1 = anchor === 'start' ? lx - 2 : anchor === 'end' ? lx - w : lx - w / 2;
        candidates.push({ lx, ly, anchor, rect: { x1, y1: ly - 10, x2: x1 + w, y2: ly - 10 + h } });
      };
      const offsets = alt
        ? [[12, -8, 'start'], [12, 16, 'start'], [-12, -8, 'end'], [-12, 16, 'end'],
           [0, -24, 'middle'], [0, 27, 'middle'], [22, -16, 'start'], [22, 24, 'start'],
           [-22, -16, 'end'], [-22, 24, 'end'], [0, -36, 'middle'], [0, 39, 'middle']]
        : [[8, -8, 'start'], [8, 14, 'start'], [-8, -8, 'end'], [-8, 14, 'end'],
           [0, -15, 'middle'], [0, 22, 'middle']];
      for (const [dx, dy, anchor] of offsets) add(x + dx, y + dy, anchor);
      let chosen = null;
      for (const c of candidates) {
        if (rectFree(c.rect)) { chosen = c; break; }
      }
      if (!chosen) {
        let bestDist = Infinity;
        for (let by = 3; by <= mapH - 3 - h; by += 4) {
          for (let bx = 3; bx <= W - 3 - w; bx += 4) {
            const rect = { x1: bx, y1: by, x2: bx + w, y2: by + h };
            if (!rectFree(rect)) continue;
            const dx = clamp(x, rect.x1, rect.x2) - x;
            const dy = clamp(y, rect.y1, rect.y2) - y;
            const d = dx * dx + dy * dy;
            if (d < bestDist) {
              bestDist = d;
              chosen = { lx: bx + 2, ly: by + 10, anchor: 'start', rect };
            }
          }
        }
      }
      if (!chosen) {
        const lx = clamp(x + 12, w / 2 + 4, W - w / 2 - 4);
        const ly = clamp(y - 10, 13, mapH - h - 2);
        chosen = { lx, ly, anchor: 'middle', rect: { x1: lx - w / 2, y1: ly - 10, x2: lx + w / 2, y2: ly - 10 + h } };
      }
      placedRects.push(chosen.rect);
      const r = chosen.rect;
      const nx = clamp(x, r.x1, r.x2), ny = clamp(y, r.y1, r.y2);
      const leader = Math.hypot(nx - x, ny - y) > 12
        ? `<line class="plate-leader" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"/>`
        : '';
      const altLine = alt ? `<text x="${chosen.lx.toFixed(1)}" y="${(chosen.ly + 10).toFixed(1)}" text-anchor="${chosen.anchor}" class="plate-alt">${alt}</text>` : '';
      return `<g class="plate-fix-label${alt ? ' has-alt' : ''}" data-fix="${fixName}" data-alt="${alt}" data-rule="${rule || ''}">${leader}` +
        `<text x="${chosen.lx.toFixed(1)}" y="${chosen.ly.toFixed(1)}" text-anchor="${chosen.anchor}" class="${cls}">${name}</text>${altLine}</g>`;
    }
    const rwyLabel = placeLabel(`THR RWY ${p.runwayId}`, '', thr.x, thr.y, 'plate-wp plate-rwy-label', `RWY${p.runwayId}`, null);
    const markers = pts.filter((q) => !q.runway).map((q) => {
      const x = sx(q.pos.x), y = sy(q.pos.y);
      const alt = plateAlt(q.chartAltFt, q.chartAltRule);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${q.faf || q.step ? 5 : 3.5}" fill="${q.faf ? '#ff4dff' : q.step ? '#38d9f5' : '#f2f2f2'}"><title>${q.name}${alt ? ' · ' + alt : ''}</title></circle>` +
        placeLabel(q.name, alt, x, y, 'plate-wp', q.name, q.chartAltRule);
    }).join('');
    const plateAria = pts.map((q) => `${q.name}${q.chartAltFt != null ? ' ' + plateAlt(q.chartAltFt, q.chartAltRule) : ''}`).join(', ');
    // Profile shows only the final segment: IF -> FAF -> step -> threshold.
    const profile = (() => {
      const fafIdx = pts.findIndex((q) => q.faf);
      const ifIdx = Math.max(0, fafIdx - 1);
      const seg = pts.slice(ifIdx);
      const n = seg.length;
      const dist = new Array(n).fill(0);
      for (let i = n - 2; i >= 0; i--) dist[i] = dist[i + 1] + (seg[i + 1].distNm || 0);
      const d0 = Math.max(1, dist[0]);
      const maxA = 2400;
      const left = 48, right = 24, plotTop = 30, plotBottom = profH - 46;
      const px = (d) => left + (1 - d / d0) * (PW - left - right);
      const py = (a) => plotBottom - (a / maxA) * (plotBottom - plotTop);
      const line = seg.map((q, i) => `${px(dist[i]).toFixed(1)},${py(q.altFt).toFixed(1)}`).join(' ');
      const dots = seg.map((q, i) => `<circle cx="${px(dist[i]).toFixed(1)}" cy="${py(q.altFt).toFixed(1)}" r="3.5" fill="${q.chartAltFt != null ? '#ffb648' : '#38d9f5'}"/>`).join('');
      const grid = [0, .25, .5, .75, 1].map((f) => `<line x1="${left}" y1="${(plotBottom - f * (plotBottom - plotTop)).toFixed(1)}" x2="${PW - right}" y2="${(plotBottom - f * (plotBottom - plotTop)).toFixed(1)}" class="plate-grid"/><text x="${left - 5}" y="${(plotBottom - f * (plotBottom - plotTop) + 3).toFixed(1)}" text-anchor="end" class="plate-axis">${Math.round(maxA * f)}</text>`).join('');
      const tickInfo = seg.map((q, i) => {
        const x = px(dist[i]);
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
        const role = i === n - 1 ? 'THR' : q.step ? 'STEP' : q.faf ? 'FAF' : 'IF';
        const restriction = q.chartAltFt != null ? formatAltRestriction(q.chartAltFt, q.chartAltRule) : '';
        const altText = restriction || `${Math.round(q.altFt)} ft`;
        return { q, i, x, anchor, role, altText };
      });
      const ticks = tickInfo.map((t) =>
        `<line x1="${t.x.toFixed(1)}" y1="${plotTop}" x2="${t.x.toFixed(1)}" y2="${plotBottom}" class="plate-guide"/>` +
        `<text x="${t.x.toFixed(1)}" y="${profH - 27}" text-anchor="${t.anchor}" class="plate-prof-label">${t.role} ${t.q.name}</text>` +
        `<text x="${t.x.toFixed(1)}" y="${profH - 15}" text-anchor="${t.anchor}" class="plate-axis">${t.altText} · ${dist[t.i].toFixed(1)} NM</text>`
      ).join('');
      const profileAria = `Final segment vertical profile: ${tickInfo.map((t) => `${t.role} ${t.q.name} ${t.altText}`).join(', ')}`;
      return `<div class="plate-diagram-scroll"><svg viewBox="0 0 ${PW} ${profH}" class="plate-svg plate-profile" role="img" aria-label="${profileAria}">` +
        `<text x="${left}" y="14" class="plate-prof-title">3.0° · RDH 50 ft · distance to threshold</text>${grid}${ticks}` +
        `<polyline points="${line}" fill="none" stroke="#38d9f5" stroke-width="2.5"/>${dots}</svg></div>`;
    })();
    const fmtAlt = (q) => q.chartAltFt == null ? '—' : formatAltRestriction(q.chartAltFt, q.chartAltRule);
    const rows = pts.map((q) => `<tr><td>${q.name}</td><td>${q.courseMag != null ? String(q.courseMag).padStart(3, '0') + '°' : '—'}</td><td>${q.distNm != null ? q.distNm.toFixed(1) : '—'}</td><td>${fmtAlt(q)}</td><td>${q.faf ? 'FAF' : q.step ? 'Step (DME 4.0)' : q.runway ? 'MAPt / THR' : q.vector ? 'Vector join (trainer ≥ 2000 ft)' : ''}</td></tr>`).join('');
    const wx = p.weather;
    const cross = `${Math.abs(wx.crosswindKt)} kt ${wx.crosswindKt >= 0 ? 'R' : 'L'}`;
    const liveWx = wx.source === 'live';
    const obsMatch = liveWx && typeof wx.observedAt === 'string' ? /T(\d{2}:\d{2})/.exec(wx.observedAt) : null;
    const liveMeta = liveWx
      ? `<p class="plate-wx-source">Source: live EHEH observation via Open-Meteo${obsMatch ? ' · observed ' + obsMatch[1] + ' UTC' : ''} · ${wx.ceilingNote || 'ceiling estimated'}</p>`
      : '';
    const baroVnav = p.rnp === 'LNAV/VNAV';
    const rnpLabel = `RNP ${Number(p.rnpNm != null ? p.rnpNm : 0.3).toFixed(1)}`;
    const qnhLegend = p.legacyQnhSwitch ? p.legacyQnhSwitch : 'set QNH at entry';
    return `
      <div class="plate-head">
        <div><p class="plate-sub">${p.transitionName} · AIRAC 13/2026 · effective 24 DEC 2026</p></div>
        <div class="plate-head-actions"><a class="plate-pdf" href="${p.officialPdf}" target="_blank" rel="noopener" title="Open local approach chart PDF">Open PDF ↗</a><button type="button" class="plate-live-btn" data-live-pdf="${p.officialPdf}" title="View local approach chart PDF">View PDF</button></div>
      </div>
      <div class="plate-live-slot" id="plateLiveSlot" hidden></div>
      <div class="plate-meta">
        ${p.isRnp ? `<span>NAV <b>GNSS · ${rnpLabel}</b></span><span>GPS update <b>${p.gpsUpdate ? 'ON' : 'OFF'}</b></span>` : `<span>NAVAID <b>${p.navLabel}</b></span>`}<span>CRS <b>${String(p.crs).padStart(3, '0')}° MAG</b></span><span>FAF <b>${p.faf} @ ≥ 2000 ft</b></span>
        <span>${p.isRnp ? 'GNSS/THR' : 'DME'} <b>${p.isRnp ? 'distance to THR' : '0.2 NM at THR'}</b></span><span>OCA/H Cat C <b>${p.ocaFt} ft (${p.ochFt} ft)</b></span>
        <span>Practice ${p.decisionLabel} <b>${p.decisionAltFt} ft</b></span>${baroVnav ? '<span>Baro-VNAV min <b>-20°C</b></span>' : ''}
      </div>
      <div class="plate-legend"><b>QNH switch:</b> ${qnhLegend} · Amber dots show chart restrictions. Blue dots show the simulated profile.</div>
      <section class="plate-section"><h3>North-up leg diagram</h3>
        <div class="plate-diagram-scroll"><svg viewBox="0 0 ${W} ${mapH}" class="plate-svg plate-map" role="img" aria-label="North-up route diagram: ${plateAria}">
          <defs><marker id="plateArrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#ff4dff"/></marker></defs>
          <polyline points="${path}" fill="none" stroke="#ff4dff" stroke-width="2.5" marker-end="url(#plateArrow)"/>
          <line class="plate-rwy" x1="${thr.x.toFixed(1)}" y1="${thr.y.toFixed(1)}" x2="${rwyEnd.x.toFixed(1)}" y2="${rwyEnd.y.toFixed(1)}" stroke="#50ff46" stroke-width="6"/>
          ${rwyLabel}${markers}<text x="14" y="22" class="plate-axis">N ↑</text>
        </svg></div></section>
      <section class="plate-section"><h3>Vertical profile — final segment</h3>${profile}</section>
      <section class="plate-section"><h3>${p.transitionName} legs — published restrictions</h3>
        <div class="plate-table-wrap"><table class="plate-table"><thead><tr><th>Fix</th><th>Inbound</th><th>NM</th><th>Chart restriction</th><th>Role</th></tr></thead><tbody>${rows}</tbody></table></div></section>
      <section class="plate-grid2">
        <div><h3>Missed approach</h3><p>${p.missed}</p><h3>Simulator guidance</h3><p>${p.isIls ? 'Set MCP altitude 2000 before the IF, arm APP, then capture G/S. Dual CMD/FLARE available. For V/S use MCP speed/altitude then V/S.' : p.isLoc ? 'VOR/LOC only; no G/S, dual or FLARE. VNAV holds 2000 after FAF — use MCP speed/altitude and V/S for the step and MDA.' : (baroVnav ? 'Trainer setup • Select 300 ft for final descent. Once established in VNAV PTH below 1,700 ft, reset the MCP to 2,000 ft for the missed approach. Monitor LNAV, vertical deviation and BARO DA.' : 'Simulator: VNAV holds the platform past FAF. Set MCP speed/altitude and use V/S for final descent to MDA.')}</p></div>
        <div><h3>Weather (${liveWx ? 'live EHEH observation · Open-Meteo' : 'simulator generated'})</h3><p>${wx.label}</p>${liveMeta}<p>Headwind ${wx.headwindKt} kt · crosswind ${cross} · MAG VAR 3°E</p><h3>Procedure notes</h3><p>${p.isRnp ? 'RNP GNSS; no ILS receiver or ILS DME. Distance shown is GNSS/THR.' + (baroVnav ? ' Baro-VNAV minimum temperature -20°C.' : '') : (p.isLoc ? 'LOC ' : 'ILS ') + p.ident + ' ' + p.freq + ' MHz, DME 0.2 NM at THR, G/P 3°, RDH 50 ft. FAF ≥ 2000 ft at 5.9 NM THR / 6.1 DME.'}</p></div>
      </section>`;
  }

  global.EHEHApproaches = {
    VAR_DEG, RUNWAYS, VARIANTS, MISSED_APPROACHES, transitionsFor, variantList, normalizeVariant,
    normalizeAltRule, formatAltValue, formatAltRestriction,
    decisionAlt, missedApproach, exerciseWeather, generateWeather, buildScenario, routePreview, pickRandomScenario, validRandomEntries, renderRoutePreview, renderPlate, FT_PER_NM
  };
})(window);
