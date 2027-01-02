/* Offline 737 MAX 8 CDU hardware panel.
 *
 * Public API:
 *   window.ArrivalCDU.mount(el, {
 *     assignment, star, getFlight, onExecute, onReference, onForecast
 *   }) -> { destroy(), refresh() }
 *
 * TEST SELECTORS
 *   Physical keys:  [data-key="DEP ARR"], [data-key="NEXT"], [data-key="EXEC"]
 *   Line keys:      [data-lsk="1L"] ... [data-lsk="6R"]
 *   Screen rows:    .cdu-row[data-row="2"] (clickable cells carry data-cell-lsk)
 *   DEP ARR index:  press [data-key="DEP ARR"], then [data-lsk="2R"] for EHEH ARR
 *   ARR list:       row 1 headings, rows 2-6 entries (5 per page, NEXT/PREV)
 *   TRANS page:     rows 2-5 transitions (4 per page), [data-lsk="6L"] back
 *   LEGS pending:   [data-lsk="6L"] ERASE
 *   APPROACH REF:   [data-lsk="1L"] weight, [data-lsk="1R"] landing flaps
 */
(function (global) {
  'use strict';

  const INSTANCES = new WeakMap();
  const WEIGHT_MIN = 55000;
  const WEIGHT_MAX = 69308;
  const DEFAULT_WEIGHT = 65752;
  const LANDING_FLAPS = [30, 40];
  const HOLD_FIX = 'EHOJI';
  const ARR_PAGE_SIZE = 5;
  const TRANS_PAGE_SIZE = 4;
  const LEGS_PAGE_SIZE = 6;
  const LEGS_MOD_PAGE_SIZE = 5;
  const MAX_SCRATCH = 24;
  const ISA_MIN_C = -30;
  const ISA_MAX_C = 30;

  const STARS = [
    {
      id: 'DENU2E',
      name: 'DENUT 2E',
      entry: 'IPTAS',
      fixes: [
        { name: 'DENUT', chartAltFt: 18000, chartAltRule: 'max' },
        { name: 'RIMBU' },
        { name: 'LIKDO' },
        { name: 'TUPAK' },
        { name: 'IPTAS', chartAltFt: 7000, chartAltRule: 'min' },
        { name: 'EHOJI', chartAltFt: 3000, chartAltRule: 'min' }
      ]
    },
    {
      id: 'LNO4E',
      name: 'LNO 4E',
      entry: 'SOPVI',
      fixes: [
        { name: 'LNO' },
        { name: 'EDUMA' },
        { name: 'OSGOS' },
        { name: 'SOPVI' },
        { name: 'EHOJI', chartAltFt: 3000, chartAltRule: 'min' }
      ]
    }
  ];

  const FALLBACK_VARIANTS = [
    { id: 'ILSX', short: 'ILS X', label: 'ILS X' },
    { id: 'LOCX', short: 'LOC X', label: 'LOC X' },
    { id: 'ILSY', short: 'ILS Y', label: 'ILS Y' },
    { id: 'LOCY', short: 'LOC Y', label: 'LOC Y' },
    { id: 'RNP', short: 'RNP Y', label: 'RNP Y', procedure: 'RNPY', minima: 'LNAV/VNAV' },
    { id: 'LNAV', short: 'RNP Y', label: 'RNP Y', procedure: 'RNPY', minima: 'LNAV' }
  ];

  const FALLBACK_CDO = {
    '03': [
      { id: 'IPTAS2D', name: 'IPTAS 2D' },
      { id: 'OKLOV2D', name: 'OKLOV 2D' },
      { id: 'SOPVI2D', name: 'SOPVI 2D' }
    ],
    '21': [
      { id: 'IPTAS2F', name: 'IPTAS 2F' },
      { id: 'OKLOV2F', name: 'OKLOV 2F' },
      { id: 'RUMER2F', name: 'RUMER 2F' },
      { id: 'SOPVI2F', name: 'SOPVI 2F' }
    ]
  };
  const FALLBACK_Y = {
    '03': [
      { id: 'ITILV-Y', name: 'ITILV via RUSAL (Y)' },
      { id: 'MITSA-Y', name: 'MITSA (Y)' },
      { id: 'VECTORS-03Y', name: 'ATC vectors final (trainer)' }
    ],
    '21': [
      { id: 'GEMTI-Y', name: 'GEMTI (Y)' },
      { id: 'VECTORS-21Y', name: 'ATC vectors final (trainer)' }
    ]
  };

  // 737 MAX layout from FCOM 11.10.1. The bottom four alpha rows sit
  // beside the numeric pad; A-J occupy the two rows above it.
  const ALPHA_ROWS = [
    ['A', 'B', 'C', 'D', 'E'], ['F', 'G', 'H', 'I', 'J'],
    ['K', 'L', 'M', 'N', 'O'], ['P', 'Q', 'R', 'S', 'T'],
    ['U', 'V', 'W', 'X', 'Y'], ['Z', 'SP', 'DEL', '/', 'CLR']
  ];
  const NUM_ROWS = [
    ['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', '+/-']
  ];

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function up(value) {
    return String(value == null ? '' : value).trim().toUpperCase();
  }

  function isNum(value) {
    return value !== null && value !== '' && Number.isFinite(Number(value));
  }

  function cloneLeg(leg) {
    return leg && typeof leg === 'object' ? Object.assign({}, leg) : { name: String(leg == null ? '' : leg) };
  }

  function pointName(point) {
    if (point == null) return '';
    if (typeof point === 'object') return String(point.name || point.id || point.fix || '');
    return String(point);
  }

  function proceduresApi() {
    return global.EHEHApproaches || null;
  }

  function assignmentInfo(assignment) {
    const a = assignment && typeof assignment === 'object' ? assignment : {};
    const runway = a.runwayId != null
      ? a.runwayId
      : (a.runway && typeof a.runway === 'object' ? a.runway.id : a.runway);
    const variant = a.variant != null
      ? a.variant
      : (a.variantDef && a.variantDef.id);
    const transition = a.transitionId != null
      ? a.transitionId
      : (a.transition && typeof a.transition === 'object' ? a.transition.id : a.transition);
    const variantDef = a.variantDef && typeof a.variantDef === 'object' ? a.variantDef : {};
    const routePoints = Array.isArray(a.routePoints) ? a.routePoints : [];
    return {
      runway: runway == null ? '' : String(runway),
      variant: variant == null ? '' : String(variant),
      transition: transition == null ? '' : String(transition),
      transitionName: a.transitionName != null ? String(a.transitionName) : '',
      short: variantDef.short || variantDef.label || '',
      label: variantDef.label || variantDef.short || '',
      title: a.title || '',
      routePoints: routePoints,
      isRnp: !!a.isRnp,
      hasLoc: !!a.hasLoc,
      isIls: !!a.isIls,
      isLoc: !!a.isLoc,
      rnp: a.rnp || '',
      freq: a.freq != null ? String(a.freq) : '',
      ident: a.ident != null ? String(a.ident) : '',
      missedApproach: a.missedApproach || a.missedPlan || null
    };
  }

  function missedPlanFor(state) {
    const info = assignmentInfo(state && state.assignment);
    if (info.missedApproach) return info.missedApproach;
    const api = proceduresApi();
    if (api && typeof api.missedApproach === 'function') {
      try {
        return api.missedApproach(info.runway || '21', info.variant || 'ILSX');
      } catch (err) { /* catalog unavailable */ }
    }
    return null;
  }

  function missedLegsFor(state) {
    const plan = missedPlanFor(state);
    return plan && Array.isArray(plan.legs) ? plan.legs.map(cloneLeg) : [];
  }

  function appendMissedLegs(state, route) {
    if (!Array.isArray(route) || !route.length) return route;
    const last = route[route.length - 1];
    if (!/^RWY/i.test(up(pointName(last)))) return route;
    const legs = missedLegsFor(state);
    if (!legs.length) return route;
    const names = route.map(pointName).map(up);
    return route.concat(legs.filter((leg) => !names.includes(up(pointName(leg)))));
  }

  function arrivalBlockedReason(state) {
    const f = state.flight || {};
    if (f.routeEnd) return 'ARRIVAL ENDED';
    if (f.bypass) return 'CONTINUE TO EHOJI';
    if (f.missed || f.stage === 'missed' || f.stage === 'missed_ack' || f.stage === 'missed_done') {
      return 'MISSED APPROACH';
    }
    if (f.onGround || (f.phase && f.phase !== 'air') || f.stage === 'complete') return 'ON GROUND';
    return '';
  }

  function sameVariant(a, b) {
    if (!a || !b) return false;
    if (up(a) === up(b)) return true;
    const api = proceduresApi();
    if (api && typeof api.normalizeVariant === 'function') {
      try {
        const na = api.normalizeVariant(a);
        const nb = api.normalizeVariant(b);
        return !!(na && nb && up(na.id) === up(nb.id));
      } catch (err) { /* fall through */ }
    }
    return false;
  }

  function starDef(id) {
    const wanted = up(id);
    return STARS.find((s) => s.id === wanted) || null;
  }

  function starList(state) {
    const list = STARS.map((s) => ({ id: s.id, name: s.name }));
    const expected = state.expectedStar;
    if (expected && !list.some((s) => s.id === expected)) {
      list.unshift({ id: expected, name: expected });
    }
    return list;
  }

  function variantList(state) {
    const api = proceduresApi();
    let list = [];
    if (api) {
      if (Array.isArray(api.VARIANTS)) {
        list = api.VARIANTS.map((v) => ({
          id: String(v.id),
          short: String(v.short || v.label || v.id),
          label: String(v.label || v.short || v.id),
          procedure: String(v.procedure || v.id),
          minima: String(v.minima || '')
        }));
      } else if (typeof api.variantList === 'function') {
        try {
          const raw = api.variantList();
          if (Array.isArray(raw)) {
            list = raw.map((v) => ({
              id: String(v.id),
              short: String(v.short || v.label || v.id),
              label: String(v.label || v.short || v.id),
              procedure: String(v.procedure || v.id),
              minima: String(v.minima || '')
            }));
          }
        } catch (err) { /* use fallback */ }
      }
    }
    if (!list.length) list = FALLBACK_VARIANTS.map((v) => Object.assign({}, v));
    const info = assignmentInfo(state.assignment);
    if (info.variant && !list.some((v) => sameVariant(v.id, info.variant))) {
      list.push({
        id: info.variant,
        short: info.short || info.variant,
        label: info.label || info.variant,
        procedure: info.isRnp ? 'RNPY' : info.variant,
        minima: info.rnp || ''
      });
    }
    // The 737 MAX FMC has one RNP Y procedure. The two trainer minima modes
    // are kept internally but presented as minima on a single procedure row.
    const current = state.selVariant || state.activeVariant || info.variant;
    const groups = [];
    list.forEach((v) => {
      const key = up(v.procedure || v.id);
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = { key: key, items: [] };
        groups.push(group);
      }
      if (!group.items.some((it) => sameVariant(it.id, v.id))) group.items.push(v);
    });
    return groups.map((group) => {
      if (group.key === 'RNPY' || group.items.length > 1) {
        const selected = group.items.find((it) => sameVariant(it.id, current));
        const rep = selected || group.items[0];
        return {
          id: rep.id,
          short: group.key === 'RNPY' ? 'RNP Y' : rep.short,
          label: group.key === 'RNPY' ? 'RNP Y' : rep.label,
          procedure: group.key,
          minima: rep.minima || '',
          variants: group.items
        };
      }
      const v = group.items[0];
      return { id: v.id, short: v.short, label: v.label, procedure: v.procedure, minima: v.minima || '', variants: group.items };
    });
  }

  function procedureInfo(state) {
    const info = assignmentInfo(state.assignment);
    const variantId = state.selVariant || state.activeVariant || info.variant;
    const api = proceduresApi();
    let def = null;
    if (api && typeof api.normalizeVariant === 'function' && variantId) {
      try { def = api.normalizeVariant(variantId); } catch (err) { def = null; }
    }
    const isRnp = def ? def.kind === 'RNP' : !!info.isRnp;
    const hasLoc = def ? !!def.hasLoc : !!info.hasLoc;
    return Object.assign({}, info, {
      variant: variantId || info.variant,
      isRnp: isRnp,
      hasLoc: hasLoc,
      rnp: def ? (def.rnp || '') : info.rnp
    });
  }

  function variantDisplay(id) {
    const key = up(id);
    if (key === 'ILSX') return { lbl: 'APCH', data: 'ILS X' };
    if (key === 'LOCX') return { lbl: 'APCH', data: 'LOC X' };
    if (key === 'ILSY') return { lbl: 'APCH', data: 'ILS Y' };
    if (key === 'LOCY') return { lbl: 'APCH', data: 'LOC Y' };
    if (key === 'RNP' || key === 'LNAV') return { lbl: 'APCH', data: 'RNP Y' };
    const raw = up(key) || '---';
    return { lbl: 'APCH', data: raw.slice(0, 12) };
  }

  function variantSummary(id) {
    const key = up(id);
    if (!key) return '---';
    if (key === 'ILSX') return 'ILS X';
    if (key === 'LOCX') return 'LOC X';
    if (key === 'ILSY') return 'ILS Y';
    if (key === 'LOCY') return 'LOC Y';
    if (key === 'RNP' || key === 'LNAV') return 'RNP Y';
    return key.slice(0, 12);
  }

  function transitionsFor(state, variantId) {
    if (!variantId) return [];
    const info = assignmentInfo(state.assignment);
    const runway = String(info.runway || '21');
    const runwayKey = runway.padStart(2, '0');
    const api = proceduresApi();
    let list = [];
    if (api && typeof api.transitionsFor === 'function') {
      try {
        const raw = api.transitionsFor(runway, variantId);
        if (Array.isArray(raw)) {
          list = raw.map((t) => ({
            id: up(t.id),
            name: t.name || t.id
          }));
        }
      } catch (err) { /* use fallback */ }
    }
    if (!list.length) {
      const v = up(variantId);
      const yFamily = v === 'ILSY' || v === 'LOCY' || v === 'ILS Y' || v === 'LOC Y';
      const source = yFamily ? FALLBACK_Y[runwayKey] : FALLBACK_CDO[runwayKey];
      list = (source || FALLBACK_CDO['21']).map((t) => ({ id: t.id, name: t.name }));
    }
    const variantKey = up(variantId);
    const ySelected = variantKey === 'ILSY' || variantKey === 'LOCY' || variantKey === 'ILS Y' || variantKey === 'LOC Y';
    const selectedStar = starDef(state.selStar || state.activeStar || state.expectedStar);
    if (selectedStar && selectedStar.entry && !ySelected) {
      const compatible = list.filter((t) => t.id.startsWith(selectedStar.entry));
      if (compatible.length) list = compatible;
    }
    const seen = [];
    list = list.filter((t) => {
      if (seen.indexOf(t.id) >= 0) return false;
      seen.push(t.id);
      return true;
    });
    if (sameVariant(info.variant, variantId) && info.transition) {
      const wanted = up(info.transition);
      if (!list.some((t) => t.id === wanted)) {
        list.unshift({ id: wanted, name: info.transitionName || wanted });
      }
    }
    return list;
  }

  function makeStarLegs(id) {
    const def = starDef(id);
    if (!def) return id ? [{ name: up(id) }] : [];
    return def.fixes.map((fix) => cloneLeg(fix));
  }

  function procedureLegs(state, variantId, transitionId) {
    if (!variantId || !transitionId) return [];
    const info = assignmentInfo(state.assignment);
    if (state.assignment && sameVariant(info.variant, variantId) &&
        up(info.transition) === up(transitionId) && info.routePoints.length) {
      return info.routePoints.map(cloneLeg);
    }
    const api = proceduresApi();
    if (api && typeof api.buildScenario === 'function' && info.runway) {
      try {
        const built = api.buildScenario({
          runway: info.runway,
          variant: variantId,
          transition: transitionId,
          weather: state.assignment && state.assignment.weather,
          startMode: 'full'
        });
        if (built && Array.isArray(built.routePoints) && built.routePoints.length) {
          return built.routePoints.map(cloneLeg);
        }
      } catch (err) { /* no route for an unavailable combination */ }
    }
    return [];
  }

  function joinRoute(starId, variantId, transitionId, state) {
    const starLegs = makeStarLegs(starId);
    const procLegs = procedureLegs(state, variantId, transitionId);
    if (!starLegs.length) return procLegs;
    if (!procLegs.length) return starLegs;
    const firstName = up(pointName(procLegs[0]));
    const joinIndex = starLegs.findIndex((leg) => up(pointName(leg)) === firstName);
    if (joinIndex >= 0) {
      return starLegs.slice(0, joinIndex + 1).concat(procLegs.slice(1));
    }
    return starLegs.concat(procLegs);
  }

  function readFlight(state) {
    if (typeof state.getFlight !== 'function') return {};
    try {
      const raw = state.getFlight();
      const f = raw && typeof raw === 'object' ? Object.assign({}, raw) : {};
      const forecast = f.fmcForecast && typeof f.fmcForecast === 'object' ? f.fmcForecast : null;
      const rawIsa = forecast && Object.prototype.hasOwnProperty.call(forecast, 'isaDevC')
        ? forecast.isaDevC
        : (Object.prototype.hasOwnProperty.call(f, 'isaDevC') ? f.isaDevC : null);
      const isa = rawIsa == null || rawIsa === '' || !Number.isFinite(Number(rawIsa))
        ? null
        : Math.max(ISA_MIN_C, Math.min(ISA_MAX_C, Math.round(Number(rawIsa))));
      f.fmcForecast = { isaDevC: isa };
      return f;
    } catch (err) {
      return {};
    }
  }

  function forecastIsaDev(state) {
    const f = state.flight || {};
    const forecast = f.fmcForecast;
    if (!forecast || typeof forecast !== 'object') return null;
    const n = Number(forecast.isaDevC);
    return forecast.isaDevC == null || !Number.isFinite(n) ? null : Math.round(n);
  }

  function formatIsaDev(value) {
    if (value == null || !Number.isFinite(Number(value))) return '---';
    const n = Math.round(Number(value));
    return 'ISA' + (n >= 0 ? '+' : '') + n;
  }

  function parseIsaDevInput(raw) {
    const text = up(raw).replace(/\s+/g, '');
    if (!text || text === '-' || text === '---' || text === 'DEL' || text === 'DELETE') return { clear: true };
    const match = text.match(/^(?:ISA)?([+-]?\d{1,3})$/);
    if (!match) return { error: 'ISA DEV -30..+30' };
    const n = Number(match[1]);
    if (!Number.isFinite(n)) return { error: 'ISA DEV -30..+30' };
    return { value: Math.max(ISA_MIN_C, Math.min(ISA_MAX_C, Math.round(n))) };
  }

  function routeSig(points) {
    if (!Array.isArray(points)) return '';
    return points.map((p) => up(pointName(p))).join('|');
  }

  function liveRoute(state) {
    const f = state.flight || {};
    return Array.isArray(f.routePoints) && f.routePoints.length ? f.routePoints : null;
  }

  function activeRoute(state) {
    const live = liveRoute(state);
    if (state.internalRoute && state.internalRoute.length) {
      if (!live) return appendMissedLegs(state, state.internalRoute);
      const sig = routeSig(live);
      if (sig === state.preExecuteLiveSig) return appendMissedLegs(state, state.internalRoute);
      return appendMissedLegs(state, live);
    }
    if (live) return appendMissedLegs(state, live);
    const info = assignmentInfo(state.assignment);
    const built = joinRoute(state.activeStar, state.activeVariant, state.activeTransition, state);
    if (built.length) return appendMissedLegs(state, built);
    if (info.routePoints.length) return appendMissedLegs(state, info.routePoints.map(cloneLeg));
    return [];
  }

  function pendingRoute(state) {
    const star = state.selStar;
    const variant = state.selVariant;
    const transition = state.selTransition;
    if (star && variant && transition) return appendMissedLegs(state, joinRoute(star, variant, transition, state));
    if (star) return appendMissedLegs(state, joinRoute(star, null, null, state));
    if (variant && transition) return appendMissedLegs(state, joinRoute(null, variant, transition, state));
    return [];
  }

  function starPending(state) {
    return up(state.selStar) !== up(state.activeStar);
  }

  function approachPending(state) {
    return up(state.selVariant) !== up(state.activeVariant) ||
      up(state.selTransition) !== up(state.activeTransition);
  }

  function routeSelectionPending(state) {
    return starPending(state) || approachPending(state);
  }

  function isPending(state) {
    return routeSelectionPending(state) || legEditsPending(state);
  }

  function markerFor(selected, active, pendingDim, id) {
    const item = up(id);
    if (!item) return '';
    const sel = up(selected);
    const act = up(active);
    if (sel === item) return (!pendingDim && act === item) ? '<ACT>' : '<SEL>';
    if (act === item) return '<ACT>';
    return '';
  }

  function vrefValue(weightKg, flaps) {
    const api = global.ArrivalPerformance;
    if (api && typeof api.vref === 'function') {
      try {
        const v = Number(api.vref(Number(weightKg), Number(flaps)));
        if (Number.isFinite(v)) return v;
      } catch (err) { /* fall back */ }
    }
    const base = Number(flaps) === 40 ? 141 : 146;
    const w = Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Number(weightKg) || DEFAULT_WEIGHT));
    return Math.round(base * Math.sqrt(w / DEFAULT_WEIGHT));
  }

  function currentVref(state) {
    return vrefValue(state.weightKg, state.flaps);
  }

  function notifyReference(state) {
    if (typeof state.onReference !== 'function') return;
    const weightKg = Number(state.weightKg);
    const flaps = Number(state.flaps);
    const vref = vrefValue(weightKg, flaps);
    try {
      state.onReference({ weightKg: weightKg, flaps: flaps, vref: vref });
    } catch (err) {
      if (global.console && typeof global.console.error === 'function') {
        global.console.error('ArrivalCDU onReference error:', err);
      }
    }
  }

  function formatWp(state) {
    const f = state.flight || {};
    const wp = f.wp;
    if (wp == null || wp === '') return '---';
    if (typeof wp === 'object') return String(wp.name || wp.id || '---').slice(0, 12);
    if (typeof wp === 'number' && Number.isFinite(wp)) {
      const route = liveRoute(state) || activeRoute(state);
      if (route[wp]) return pointName(route[wp]).slice(0, 12);
      return ('WP' + wp).slice(0, 12);
    }
    return String(wp).slice(0, 12);
  }

  function formatDist(value) {
    return isNum(value) ? Number(value).toFixed(1) + ' NM' : '---';
  }

  function formatAlt(value) {
    return isNum(value) ? Math.round(Number(value)) + ' FT' : '---';
  }

  function formatIas(value) {
    return isNum(value) ? Math.round(Number(value)) + ' KT' : '---';
  }

  function formatAnp(value) {
    return isNum(value) ? Number(value).toFixed(2) + ' NM' : '---';
  }

  function formatAltValue(ft) {
    const n = Math.round(Number(ft));
    return n >= 10000 ? 'FL' + String(Math.round(n / 100)).padStart(3, '0') : String(n);
  }

  function formatLegAlt(leg, state) {
    const alt = state ? effectiveLegAlt(state, leg) : baseLegAlt(leg);
    if (!alt || alt.ft == null) return '---';
    const suffix = alt.rule === 'max' ? 'B' : (alt.rule === 'min' ? 'A' : '');
    return formatAltValue(alt.ft) + suffix;
  }

  function formatLegSpeed(state, leg) {
    const speed = effectiveLegSpeed(state, leg);
    if (speed == null) return '---';
    const rule = effectiveLegSpeedRule(state, leg);
    const suffix = rule === 'max' ? 'B' : (rule === 'min' ? 'A' : '');
    return String(Math.round(speed)) + suffix;
  }

  function baseLegAlt(leg) {
    if (!leg || typeof leg !== 'object') return null;
    if (leg.pilotAltFt != null && isNum(leg.pilotAltFt) && !leg.altDeleted) {
      return { ft: Number(leg.pilotAltFt), rule: leg.pilotAltRule || 'at', predicted: false };
    }
    if (!leg.altDeleted && leg.chartAltFt != null && isNum(leg.chartAltFt)) {
      return { ft: Number(leg.chartAltFt), rule: leg.chartAltRule || 'at', predicted: false };
    }
    const planned = leg.planAltFt != null && isNum(leg.planAltFt) ? leg.planAltFt : leg.altFt;
    return planned != null && isNum(planned)
      ? { ft: Number(planned), rule: null, predicted: true }
      : null;
  }

  function legacyEdit(entry) {
    return {
      speedTouched: false, speedKt: null, speedRule: 'at',
      altTouched: false, altFt: null, altRule: 'at', altDeleted: false,
      ...(entry || {})
    };
  }

  function effectiveLegAlt(state, leg) {
    if (!leg || typeof leg !== 'object') return null;
    const key = up(pointName(leg));
    if (state && key && Object.prototype.hasOwnProperty.call(state.legEdits, key)) {
      const entry = state.legEdits[key];
      if (entry.altTouched) {
        if (entry.altDeleted || entry.altFt == null) {
          const planned = leg.planAltFt != null && isNum(leg.planAltFt) ? Number(leg.planAltFt) : leg.altFt;
          return planned != null && isNum(planned)
            ? { ft: Number(planned), rule: null, predicted: true }
            : null;
        }
        return { ft: Number(entry.altFt), rule: entry.altRule || 'at', predicted: false };
      }
    }
    return baseLegAlt(leg);
  }

  function effectiveLegSpeed(state, leg) {
    if (!leg || typeof leg !== 'object') return null;
    const key = up(pointName(leg));
    if (state && key && Object.prototype.hasOwnProperty.call(state.legEdits, key)) {
      const entry = state.legEdits[key];
      if (entry.speedTouched) return entry.speedKt != null && isNum(entry.speedKt) ? Number(entry.speedKt) : null;
    }
    return isNum(leg.speedKt) ? Number(leg.speedKt) : null;
  }

  function effectiveLegSpeedRule(state, leg) {
    if (!leg || typeof leg !== 'object') return 'at';
    const key = up(pointName(leg));
    if (state && key && Object.prototype.hasOwnProperty.call(state.legEdits, key)) {
      const entry = state.legEdits[key];
      if (entry.speedTouched) return entry.speedRule === 'max' || entry.speedRule === 'min' ? entry.speedRule : 'at';
    }
    return leg.speedRule === 'max' || leg.speedRule === 'min' ? leg.speedRule : 'at';
  }

  function legSpeedAltText(state, leg) {
    const speed = effectiveLegSpeed(state, leg);
    const alt = effectiveLegAlt(state, leg);
    const speedRule = effectiveLegSpeedRule(state, leg);
    const speedSuffix = speed != null && speedRule === 'max' ? 'B' : (speed != null && speedRule === 'min' ? 'A' : '');
    const speedPart = speed != null ? String(Math.round(speed)) + speedSuffix : '';
    const altSuffix = alt && alt.rule === 'max' ? 'B' : (alt && alt.rule === 'min' ? 'A' : '');
    const altPart = alt && alt.ft != null ? formatAltValue(alt.ft) + altSuffix : '';
    if (speedPart && altPart) return speedPart + '/' + altPart;
    if (speedPart) return speedPart + '/';
    if (altPart) return altPart;
    return '---';
  }

  function formatLegSpeedAlt(state, leg) {
    return legSpeedAltText(state, leg).slice(0, 12);
  }

  function scratchLegRestriction(state, leg) {
    const speed = effectiveLegSpeed(state, leg);
    const speedRule = effectiveLegSpeedRule(state, leg);
    const alt = effectiveLegAlt(state, leg);
    const speedPart = speed != null ? String(Math.round(speed)) + (speedRule === 'max' ? 'B' : (speedRule === 'min' ? 'A' : '')) : '';
    let altPart = '';
    if (alt && alt.ft != null && !alt.predicted) {
      const suffix = alt.rule === 'max' ? 'B' : (alt.rule === 'min' ? 'A' : '');
      altPart = formatAltValue(alt.ft) + suffix;
    }
    if (speedPart) return speedPart + '/' + altPart;
    return altPart;
  }

  function parseSpeedEntry(token) {
    const t = up(token);
    if (t === '---' || t === '') return { clear: true };
    const m = t.match(/^(\d{3})([AB])?$/);
    if (!m) return { error: 'INVALID SPD' };
    const speed = Number(m[1]);
    if (!Number.isInteger(speed) || speed < 100 || speed > 340) return { error: 'SPD 100-340 KT' };
    return {
      value: speed,
      rule: m[2] === 'B' ? 'max' : (m[2] === 'A' ? 'min' : 'at')
    };
  }

  function parseAltEntry(token) {
    const t = up(token);
    if (t === '---' || t === '') return { clear: true };
    const m = t.match(/^(FL)?(\d{2,5})([AB])?$/);
    if (!m) return { error: 'INVALID ALT' };
    const digits = m[2];
    const value = Number(digits);
    if (!Number.isFinite(value)) return { error: 'INVALID ALT' };
    let ft;
    if (m[1]) {
      if (digits.length > 3) return { error: 'INVALID ALT' };
      ft = value * 100;
    } else if (digits.length === 3) {
      // FMC altitude entries: three digits are hundreds of feet (flight level).
      ft = value * 100;
    } else if (digits.length === 4 || digits.length === 5) {
      ft = value;
    } else {
      return { error: 'INVALID ALT' };
    }
    if (ft < 0 || ft > 41000) return { error: 'ALT 0-41000 FT' };
    return {
      value: ft,
      rule: m[3] === 'B' ? 'max' : (m[3] === 'A' ? 'min' : 'at')
    };
  }

  function parseLegRestrictionInput(raw) {
    const text = up(raw).replace(/\s+/g, '');
    if (!text) return { error: 'INVALID ENTRY' };
    if (text === 'DELETE' || text === 'DEL') return { clearAll: true };
    // Legacy trainer shortcut: +/- then line select clears the speed entry only.
    if (text === '-' || text === '---') {
      return { speed: { touched: true, value: null, rule: 'at' }, alt: { touched: false } };
    }
    const parts = text.split('/');
    if (parts.length > 2) return { error: 'INVALID ENTRY' };
    const hasSlash = parts.length === 2;
    const left = parts[0];
    const right = hasSlash ? parts[1] : '';
    const result = {
      speed: { touched: false },
      alt: { touched: false }
    };
    if (hasSlash) {
      if (left !== '') {
        const sp = parseSpeedEntry(left);
        if (sp.error) return sp;
        result.speed = sp.clear
          ? { touched: true, value: null, rule: 'at' }
          : { touched: true, value: sp.value, rule: sp.rule };
      }
      if (right !== '') {
        const ap = parseAltEntry(right);
        if (ap.error) return ap;
        result.alt = ap.clear
          ? { touched: true, value: null, rule: 'at', deleted: true }
          : { touched: true, value: ap.value, rule: ap.rule, deleted: false };
      }
      if (!result.speed.touched && !result.alt.touched) {
        // A bare slash clears the speed value.
        result.speed = { touched: true, value: null, rule: 'at' };
      }
    } else {
      const ap = parseAltEntry(left);
      if (ap.error) return ap;
      result.alt = ap.clear
        ? { touched: true, value: null, rule: 'at', deleted: true }
        : { touched: true, value: ap.value, rule: ap.rule, deleted: false };
    }
    if (!result.speed.touched && !result.alt.touched) return { error: 'INVALID ENTRY' };
    return result;
  }

  function applyLegEditsToLiveRoute(state) {
    const edits = state.legEdits || {};
    const keys = Object.keys(edits);
    if (!keys.length) return;
    const write = (points) => {
      if (!Array.isArray(points)) return;
      points.forEach((leg) => {
        const key = up(pointName(leg));
        if (!Object.prototype.hasOwnProperty.call(edits, key)) return;
        const entry = edits[key];
        if (entry.speedTouched) {
          if (entry.speedKt == null) {
            delete leg.speedKt;
            delete leg.speedRule;
          } else {
            leg.speedKt = Number(entry.speedKt);
            leg.speedRule = entry.speedRule || 'at';
          }
        }
        if (entry.altTouched) {
          if (entry.altDeleted || entry.altFt == null) {
            leg.altDeleted = true;
            delete leg.pilotAltFt;
            delete leg.pilotAltRule;
          } else {
            leg.altDeleted = false;
            leg.pilotAltFt = Number(entry.altFt);
            leg.pilotAltRule = entry.altRule || 'at';
          }
        }
      });
    };
    const fresh = readFlight(state);
    write(fresh.routePoints);
    write(state.flight && state.flight.routePoints);
    write(state.internalRoute);
  }

  function commitLegRestriction(state, leg) {
    if (state.scratchError) return;
    if (!state.scratch) {
      state.scratch = scratchLegRestriction(state, leg);
      return;
    }
    const parsed = parseLegRestrictionInput(state.scratch);
    if (parsed.error) {
      setScratchError(state, parsed.error);
      return;
    }
    const key = up(pointName(leg));
    if (!key) {
      setScratchError(state, 'INVALID FIX');
      return;
    }
    if (parsed.clearAll) {
      state.legEdits[key] = {
        speedTouched: true, speedKt: null, speedRule: 'at',
        altTouched: true, altFt: null, altRule: 'at', altDeleted: true
      };
    } else {
      const entry = legacyEdit(state.legEdits[key]);
      if (parsed.speed.touched) {
        entry.speedTouched = true;
        entry.speedKt = parsed.speed.value;
        entry.speedRule = parsed.speed.rule || 'at';
      }
      if (parsed.alt.touched) {
        entry.altTouched = true;
        entry.altFt = parsed.alt.value;
        entry.altRule = parsed.alt.rule || 'at';
        entry.altDeleted = !!parsed.alt.deleted;
      }
      state.legEdits[key] = entry;
    }
    clearScratch(state);
  }

  function legEditsPending(state) {
    return !!(state.legEdits && Object.keys(state.legEdits).length);
  }


  function fitCell(value) {
    return String(value == null ? '' : value).slice(0, 12);
  }

  function fitTitle(value) {
    return String(value == null ? '' : value).slice(0, 24);
  }

  function blankCell() {
    return { lbl: '', data: '', marker: '', markerPos: 'data', tone: '', lsk: null };
  }

  function createState(element, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const assignment = opts.assignment || null;
    const info = assignmentInfo(assignment);
    const initialMissed = assignment && (assignment.missedApproach || assignment.missedPlan);
    const expectedStar = opts.star ? up(opts.star) : '';
    const state = {
      element: element,
      opts: opts,
      assignment: assignment,
      expectedStar: expectedStar,
      getFlight: typeof opts.getFlight === 'function' ? opts.getFlight : null,
      onExecute: typeof opts.onExecute === 'function' ? opts.onExecute : null,
      onReference: typeof opts.onReference === 'function' ? opts.onReference : null,
      onForecast: typeof opts.onForecast === 'function' ? opts.onForecast : null,
      root: null,
      timer: null,
      destroyed: false,
      page: 'legs',
      arrPage: 0,
      transPage: 0,
      legsPage: 0,
      vnavPage: 0,
      scratch: '',
      scratchError: false,
      weightKg: DEFAULT_WEIGHT,
      flaps: 30,
      weightTouched: false,
      flapsTouched: false,
      flight: {},
      flightSig: '',
      userDirty: false,
      activeStar: null,
      activeVariant: null,
      activeTransition: null,
      selStar: null,
      selVariant: null,
      selTransition: null,
      internalRoute: null,
      legEdits: {},
      preExecuteLiveSig: '',
      fix: initialMissed && initialMissed.hold ? initialMissed.hold.fix : HOLD_FIX,
      brightness: 100,
      lskActions: {}
    };
    return state;
  }

  function syncFlight(state) {
    const f = readFlight(state);
    state.flight = f;
    if (!state.weightTouched) {
      const w = Number(f.weightKg);
      if (Number.isFinite(w) && w >= WEIGHT_MIN && w <= WEIGHT_MAX) state.weightKg = Math.round(w);
    }
    if (!state.flapsTouched) {
      const fl = Number(f.flaps);
      if (LANDING_FLAPS.indexOf(fl) >= 0) state.flaps = fl;
    }

    if (f.starActive || f.executed) {
      const liveStar = f.starId ? up(f.starId) : '';
      if (liveStar) {
        state.expectedStar = liveStar;
        state.activeStar = liveStar;
      } else if (state.expectedStar) state.activeStar = state.expectedStar;
      else if (!state.activeStar && state.selStar) state.activeStar = state.selStar;
    } else {
      state.activeStar = null;
    }
    if (f.executed) {
      const info = assignmentInfo(state.assignment);
      if (info.variant && info.transition) {
        state.activeVariant = info.variant;
        state.activeTransition = info.transition;
      }
    } else {
      state.activeVariant = null;
      state.activeTransition = null;
    }

    if (!state.userDirty) {
      state.selStar = state.activeStar || null;
      state.selVariant = state.activeVariant || null;
      state.selTransition = state.activeTransition || null;
    }
    const sig = JSON.stringify({
      wp: f.wp,
      dist: f.dist,
      alt: f.alt,
      ias: f.ias,
      anp: f.anp,
      isaDevC: f.fmcForecast ? f.fmcForecast.isaDevC : null,
      weightKg: f.weightKg,
      flaps: f.flaps,
      vref: f.vref,
      routePoints: Array.isArray(f.routePoints) ? f.routePoints.map((p) => pointName(p) +
        (isNum(p.speedKt) ? ':' + p.speedKt + (p.speedRule || '') : '') +
        (isNum(p.pilotAltFt) ? ':A' + p.pilotAltFt + (p.pilotAltRule || '') : '') +
        (p.altDeleted ? ':D' : '')) : null,
      starId: f.starId || state.expectedStar || '',
      starActive: !!f.starActive,
      executed: !!f.executed,
      starIssued: !!f.starIssued,
      expected: !!f.expected,
      approachCleared: !!f.approachCleared,
      pending: !!f.pending,
      stage: f.stage || '',
      routeEnd: !!f.routeEnd,
      bypass: !!f.bypass,
      missed: !!f.missed,
      phase: f.phase || '',
      onGround: !!f.onGround
    });
    const changed = sig !== state.flightSig;
    state.flightSig = sig;
    return changed;
  }

  function openPage(state, page) {
    state.page = page;
    if (page === 'legs') state.legsPage = 0;
    if (page === 'dep-arr') state.arrPage = 0;
    if (page === 'trans') state.transPage = 0;
  }

  function handleLsk(state, id) {
    if (state.destroyed) return;
    const fn = state.lskActions && state.lskActions[id];
    if (typeof fn !== 'function') return;
    fn();
    render(state);
  }

  function appendScratch(state, text) {
    if (state.scratchError) {
      state.scratch = '';
      state.scratchError = false;
    }
    if (state.scratch.length >= MAX_SCRATCH) return;
    state.scratch = (state.scratch + text).slice(0, MAX_SCRATCH);
  }

  function clearScratch(state) {
    state.scratch = '';
    state.scratchError = false;
  }

  function setScratchError(state, message) {
    state.scratch = String(message || '').slice(0, MAX_SCRATCH);
    state.scratchError = true;
  }

  function nextPage(state) {
    if (state.page === 'descent-forecast') {
      state.page = 'vnav';
      state.vnavPage = 2;
      return;
    }
    if (state.page === 'arrivals') {
      const variants = variantList(state);
      const both = !!(state.selVariant && (state.selStar || !state.expectedStar));
      const pageCount = Math.max(1, Math.ceil(Math.max(starList(state).length, variants.length) / ARR_PAGE_SIZE));
      if (both && transitionsFor(state, state.selVariant).length) {
        state.page = 'trans';
        state.transPage = 0;
      } else if (state.arrPage < pageCount - 1) {
        state.arrPage += 1;
      }
      return;
    }
    if (state.page === 'trans') {
      const choices = transitionsFor(state, state.selVariant);
      const pages = Math.max(1, Math.ceil(choices.length / TRANS_PAGE_SIZE));
      if (state.transPage < pages - 1) state.transPage += 1;
      return;
    }
    if (state.page === 'legs') {
      const pending = isPending(state);
      const route = routeSelectionPending(state) ? pendingRoute(state) : activeRoute(state);
      const size = pending ? LEGS_MOD_PAGE_SIZE : LEGS_PAGE_SIZE;
      const pages = Math.max(1, Math.ceil(route.length / size));
      if (state.legsPage < pages - 1) state.legsPage += 1;
    } else if (state.page === 'vnav') {
      state.vnavPage = (state.vnavPage + 1) % 3;
    }
  }

  function prevPage(state) {
    if (state.page === 'descent-forecast') {
      state.page = 'vnav';
      state.vnavPage = 2;
      return;
    }
    if (state.page === 'arrivals') {
      if (state.arrPage > 0) state.arrPage -= 1;
      return;
    }
    if (state.page === 'trans') {
      if (state.transPage > 0) state.transPage -= 1;
      else state.page = 'arrivals';
      return;
    }
    if (state.page === 'legs') {
      if (state.legsPage > 0) state.legsPage -= 1;
    } else if (state.page === 'vnav') {
      state.vnavPage = (state.vnavPage + 2) % 3;
    }
  }

  function erasePending(state) {
    state.selStar = state.activeStar || null;
    state.selVariant = state.activeVariant || null;
    state.selTransition = state.activeTransition || null;
    state.legEdits = {};
    state.userDirty = false;
    clearScratch(state);
    state.legsPage = 0;
  }

  function executeSelection(state) {
    syncFlight(state);
    const selectedStar = state.selStar ? up(state.selStar) : '';
    const variant = state.selVariant ? up(state.selVariant) : '';
    const transition = state.selTransition ? up(state.selTransition) : '';
    const hasApproachChoice = !!(variant || transition);

    const blocked = function (message) {
      setScratchError(state, message);
      return false;
    };

    const ended = arrivalBlockedReason(state);
    if (ended) return blocked(ended);
    const routePending = routeSelectionPending(state);
    const editsPending = legEditsPending(state);
    if (!routePending && !editsPending) return;
    if (!routePending && editsPending) {
      applyLegEditsToLiveRoute(state);
      state.legEdits = {};
      state.userDirty = false;
      clearScratch(state);
      syncFlight(state);
      return true;
    }
    if (!selectedStar) return blocked('SELECT STAR');

    let procedure = null;
    if (hasApproachChoice) {
      if (!variant || !transition) return blocked('SELECT TRANSITION');
      procedure = { variant: variant, transition: transition };
    }

    const pending = true;
    const alreadyActive = !!(state.activeStar || state.activeVariant);
    if (!pending && alreadyActive && !state.userDirty) return;

    const previous = {
      preExecuteLiveSig: state.preExecuteLiveSig,
      internalRoute: state.internalRoute,
      activeStar: state.activeStar,
      activeVariant: state.activeVariant,
      activeTransition: state.activeTransition,
      selStar: state.selStar,
      selVariant: state.selVariant,
      selTransition: state.selTransition,
      userDirty: state.userDirty
    };
    state.preExecuteLiveSig = routeSig(liveRoute(state) || []);
    state.internalRoute = joinRoute(selectedStar, variant || null, transition || null, state);
    state.activeStar = selectedStar;
    state.activeVariant = variant || null;
    state.activeTransition = transition || null;
    state.selStar = selectedStar;
    state.selVariant = variant || null;
    state.selTransition = transition || null;
    state.userDirty = false;
    clearScratch(state);

    let accepted = true;
    if (state.onExecute) {
      try {
        if (state.onExecute({ star: selectedStar, variant: variant || null, transition: transition || null, procedure: procedure }) === false) accepted = false;
      } catch (err) {
        accepted = false;
        if (global.console && typeof global.console.error === 'function') {
          global.console.error('ArrivalCDU onExecute error:', err);
        }
      }
    }
    if (!accepted) {
      Object.assign(state, previous);
      return blocked(arrivalBlockedReason(state) || 'ARRIVAL ENDED');
    }
    syncFlight(state);
    if (editsPending) {
      applyLegEditsToLiveRoute(state);
      state.legEdits = {};
    }
    return true;
  }

  function commitWeight(state) {
    if (state.scratchError) return;
    if (!state.scratch) {
      state.scratch = String(state.weightKg);
      return;
    }
    const raw = state.scratch.replace(/\s+/g, '');
    const n = Number(raw);
    if (!Number.isFinite(n) || n < WEIGHT_MIN || n > WEIGHT_MAX) {
      setScratchError(state, 'WEIGHT 55-69.3 T');
      return;
    }
    state.weightKg = Math.round(n);
    state.weightTouched = true;
    clearScratch(state);
    notifyReference(state);
  }

  function commitFlaps(state) {
    if (state.scratchError) return;
    if (!state.scratch) {
      state.scratch = String(state.flaps);
      return;
    }
    const match = state.scratch.trim().match(/^F?(\d{1,2})$/i);
    const n = match ? Number(match[1]) : NaN;
    if (LANDING_FLAPS.indexOf(n) < 0) {
      setScratchError(state, 'FLAPS 30/40');
      return;
    }
    state.flaps = n;
    state.flapsTouched = true;
    clearScratch(state);
    notifyReference(state);
  }

  function notifyForecast(state, isaDevC) {
    if (typeof state.onForecast !== 'function') return;
    try {
      state.onForecast(isaDevC);
    } catch (err) {
      if (global.console && typeof global.console.error === 'function') {
        global.console.error('ArrivalCDU onForecast error:', err);
      }
    }
  }

  function commitForecast(state) {
    if (state.scratchError) return;
    const parsed = parseIsaDevInput(state.scratch);
    if (parsed.error) {
      setScratchError(state, parsed.error);
      return;
    }
    const isaDevC = parsed.clear ? null : parsed.value;
    if (!state.flight || typeof state.flight !== 'object') state.flight = {};
    state.flight.fmcForecast = { isaDevC: isaDevC };
    notifyForecast(state, isaDevC);
    clearScratch(state);
    syncFlight(state);
  }

  function clearForecast(state) {
    if (state.scratchError) clearScratch(state);
    if (!state.flight || typeof state.flight !== 'object') state.flight = {};
    state.flight.fmcForecast = { isaDevC: null };
    notifyForecast(state, null);
    clearScratch(state);
    syncFlight(state);
  }

  function commitFix(state) {
    if (state.scratchError) return;
    const value = up(state.scratch);
    if (!value) {
      state.scratch = state.fix;
      return;
    }
    if (!/^[A-Z0-9]{2,6}$/.test(value)) {
      setScratchError(state, 'INVALID FIX');
      return;
    }
    state.fix = value;
    clearScratch(state);
  }

  function handleKey(state, key) {
    if (state.destroyed) return;
    const k = String(key == null ? '' : key);
    if (k === 'INIT REF') { openPage(state, 'init-ref'); render(state); return; }
    if (k === 'RTE') { openPage(state, 'rte'); render(state); return; }
    if (k === 'DEP ARR') { openPage(state, 'dep-arr'); render(state); return; }
    if (k === 'LEGS') { openPage(state, 'legs'); render(state); return; }
    if (k === 'PROG') { openPage(state, 'prog'); render(state); return; }
    if (k === 'FIX') { openPage(state, 'fix'); render(state); return; }
    if (k === 'HOLD') { openPage(state, 'hold'); render(state); return; }
    if (k === 'PREV') { prevPage(state); render(state); return; }
    if (k === 'NEXT') { nextPage(state); render(state); return; }
    if (k === 'EXEC') { executeSelection(state); render(state); return; }
    if (k === '-BRT+') {
      state.brightness = state.brightness === 100 ? 72 : state.brightness === 72 ? 46 : 100;
      render(state);
      return;
    }
    if (k === 'VNAV') {
      if (state.page === 'vnav') state.vnavPage = (state.vnavPage + 1) % 3;
      else { state.page = 'vnav'; state.vnavPage = 0; }
      render(state);
      return;
    }
    if (['ATC', 'FMC COMM', 'MENU', 'N1 LIMIT'].includes(k)) {
      setScratchError(state, k + ' NOT AVAILABLE');
      render(state);
      return;
    }
    if (k === 'CLR') { clearScratch(state); render(state); return; }
    if (k === 'DEL') {
      if (state.scratchError) {
        clearScratch(state);
      } else if (state.scratch.length) {
        state.scratch = state.scratch.slice(0, -1);
      } else {
        // FCOM SP.11.17: DEL enters DELETE in the scratchpad for line deletion.
        state.scratch = 'DELETE';
      }
      render(state);
      return;
    }
    if (k === 'SP') { appendScratch(state, ' '); render(state); return; }
    if (k === '+/-') {
      if (state.scratchError) { clearScratch(state); }
      else if (state.scratch.charAt(0) === '-') state.scratch = state.scratch.slice(1);
      else if (state.scratch.endsWith('-')) state.scratch = state.scratch.slice(0, -1) + '+';
      else if (state.scratch.endsWith('+')) state.scratch = state.scratch.slice(0, -1);
      else appendScratch(state, '-');
      render(state);
      return;
    }
    if (k.length === 1 && /[A-Z0-9./+-]/.test(k)) {
      appendScratch(state, k);
      render(state);
    }
  }

  function makeCell(lskId, lbl, data, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const cell = {
      lbl: fitCell(lbl),
      data: fitCell(data),
      marker: o.marker ? String(o.marker) : '',
      markerPos: o.markerPos || 'data',
      tone: o.tone || '',
      lsk: null
    };
    if (cell.marker && cell.markerPos !== 'label' && (cell.data.length + cell.marker.length) > 12) {
      if ((cell.lbl.length + cell.marker.length) <= 12) cell.markerPos = 'label';
      else cell.lbl = cell.lbl.slice(0, Math.max(0, 12 - cell.marker.length));
    }
    if (cell.marker && cell.markerPos === 'label' && (cell.lbl.length + cell.marker.length) > 12) {
      cell.lbl = cell.lbl.slice(0, Math.max(0, 12 - cell.marker.length));
    }
    if (typeof o.action === 'function') {
      cell.lsk = lskId;
      state_action[ lskId ] = o.action;
    }
    return cell;
  }

  // Kept module-level and reset per screen build; avoids closure allocation on every cell.
  let state_action = {};

  function addRow(state, rows, item) {
    rows.push(item);
  }

  function simWpIndex(state, route) {
    const f = state.flight || {};
    const name = up(f.wp);
    if (name) {
      const idx = route.findIndex((leg) => up(pointName(leg)) === name);
      if (idx >= 0) return idx;
    }
    for (let i = 0; i < route.length; i++) {
      if (!route[i].passed) return i;
    }
    return 0;
  }

  function buildView(state) {
    state_action = {};
    const rows = [
      { left: blankCell(), right: blankCell() },
      { left: blankCell(), right: blankCell() },
      { left: blankCell(), right: blankCell() },
      { left: blankCell(), right: blankCell() },
      { left: blankCell(), right: blankCell() },
      { left: blankCell(), right: blankCell() }
    ];
    let title = 'CDU';
    let pageLabel = '';
    const info = assignmentInfo(state.assignment);
    const proc = procedureInfo(state);
    const pending = isPending(state);
    const runwayText = proc.runway || '---';
    const currentStar = state.selStar || state.activeStar || '';
    const currentVariant = state.selVariant || state.activeVariant || '';
    const currentTransition = state.selTransition || state.activeTransition || '';

    function put(rowNumber, side, lskId, lbl, data, opts) {
      const target = rows[rowNumber - 1];
      if (!target) return;
      target[side] = makeCell(lskId, lbl, data, opts);
    }

    if (state.page === 'dep-arr') {
      title = 'DEP ARR';
      put(1, 'left', '1L', 'DEPART', 'EHEH DEP>', {
        tone: 'dim',
        action: function () { setScratchError(state, 'DEP NOT USED'); }
      });
      put(1, 'right', '1R', 'ROUTE', pending ? 'MOD' : (activeRoute(state).length ? 'ACTIVE' : '---'), { tone: pending ? 'amber' : '' });
      put(2, 'left', '2L', 'STAR', currentStar || '---', { marker: currentStar ? markerFor(state.selStar, state.activeStar, starPending(state), currentStar) : '' });
      put(2, 'right', '2R', 'ARRIVALS', 'EHEH ARR>', {
        tone: 'prompt',
        action: function () { openPage(state, 'arrivals'); state.arrPage = 0; }
      });
      put(3, 'left', '3L', 'APCH', currentVariant ? variantSummary(currentVariant) : '---', {
        marker: currentVariant ? markerFor(state.selVariant, state.activeVariant, approachPending(state), currentVariant) : ''
      });
      put(3, 'right', '3R', 'STATUS', pending ? 'MOD' : (state.activeStar || state.activeVariant ? 'ACT' : 'READY'), { tone: pending ? 'amber' : '' });
      put(4, 'left', '4L', 'TRANS', currentTransition || '---', { tone: currentTransition ? '' : 'dim' });
      put(4, 'right', '4R', 'RWY', runwayText);
      put(5, 'left', '5L', 'ROUTE', activeRoute(state).length + ' LEGS');
      put(5, 'right', '5R', 'NEXT WP', pointName(activeRoute(state)[0]) || '---', { tone: 'dim' });
      put(6, 'left', '6L', 'LEGS', 'LEGS>', { tone: 'prompt', action: function () { openPage(state, 'legs'); } });
      put(6, 'right', '6R', 'INIT', 'REF>', { tone: 'prompt', action: function () { openPage(state, 'init-ref'); } });
    } else if (state.page === 'arrivals') {
      const variants = variantList(state);
      const stars = starList(state);
      const count = Math.max(1, Math.ceil(Math.max(stars.length, variants.length) / ARR_PAGE_SIZE));
      if (state.arrPage < 0) state.arrPage = 0;
      if (state.arrPage > count - 1) state.arrPage = count - 1;
      title = pending ? 'MOD ARR EHEH' : 'ARR EHEH';
      pageLabel = count > 1 ? (state.arrPage + 1) + '/' + count : '';
      put(1, 'left', '1L', 'STARS', '', { tone: 'dim' });
      put(1, 'right', '1R', 'APPROACHES', '', { tone: 'dim' });
      for (let row = 2; row <= 6; row++) {
        const idx = state.arrPage * ARR_PAGE_SIZE + (row - 2);
        if (idx < stars.length) {
          const star = stars[idx];
          put(row, 'left', row + 'L', 'STAR', star.id, {
            marker: markerFor(state.selStar, state.activeStar, starPending(state), star.id),
            action: (function (id) {
              return function () {
                state.selStar = id;
                state.userDirty = true;
                if (state.scratchError) clearScratch(state);
                if (state.selVariant && transitionsFor(state, state.selVariant).length) {
                  state.page = 'trans';
                  state.transPage = 0;
                }
              };
            })(star.id)
          });
        }
        if (idx < variants.length) {
          const v = variants[idx];
          const disp = variantDisplay(v.id);
          const marker = markerFor(state.selVariant, state.activeVariant, approachPending(state), v.id);
          put(row, 'right', row + 'R', disp.lbl, disp.data, {
            marker: marker,
            markerPos: 'data',
            action: (function (id) {
              return function () {
                if (up(state.selVariant) !== up(id)) {
                  state.selVariant = id;
                  state.selTransition = null;
                }
                state.userDirty = true;
                if (state.scratchError) clearScratch(state);
                if (state.selStar && transitionsFor(state, state.selVariant).length) {
                  state.page = 'trans';
                  state.transPage = 0;
                }
              };
            })(v.id)
          });
          // Long RNP labels keep their marker with the label line.
          if (marker && (disp.data.length + marker.length) > 12) {
            rows[row - 1].right.markerPos = 'label';
          }
        }
      }
    } else if (state.page === 'trans') {
      title = 'TRANS';
      const choices = transitionsFor(state, state.selVariant);
      const pages = Math.max(1, Math.ceil(choices.length / TRANS_PAGE_SIZE));
      if (state.transPage < 0) state.transPage = 0;
      if (state.transPage > pages - 1) state.transPage = pages - 1;
      pageLabel = pages > 1 ? (state.transPage + 1) + '/' + pages : '';
      const starLbl = 'STAR';
      const apchLbl = 'APCH';
      put(1, 'left', '1L', starLbl, currentStar || '---', {
        marker: currentStar ? markerFor(state.selStar, state.activeStar, starPending(state), currentStar) : '',
        markerPos: 'data'
      });
      put(1, 'right', '1R', apchLbl, currentVariant ? variantSummary(currentVariant) : '---', {
        marker: currentVariant ? markerFor(state.selVariant, state.activeVariant, approachPending(state), currentVariant) : '',
        markerPos: 'data'
      });
      if (currentStar && (currentStar.length + 5) > 12) rows[0].left.markerPos = 'label';
      if (currentVariant && (variantSummary(currentVariant).length + 5) > 12) rows[0].right.markerPos = 'label';
      for (let row = 2; row <= 5; row++) {
        const idx = state.transPage * TRANS_PAGE_SIZE + (row - 2);
        const t = choices[idx];
        if (!t) continue;
        put(row, 'right', row + 'R', 'TRANS', t.id, {
          marker: markerFor(state.selTransition, state.activeTransition, approachPending(state), t.id),
          action: (function (id) {
            return function () {
              state.selTransition = id;
              state.userDirty = true;
              if (state.scratchError) clearScratch(state);
            };
          })(t.id)
        });
      }
      put(6, 'left', '6L', 'BACK', '<ARR', {
        tone: 'prompt',
        action: function () { state.page = 'arrivals'; }
      });
      put(6, 'right', '6R', 'STATUS', pending ? 'MOD' : (state.activeTransition ? 'ACT' : 'READY'), { tone: pending ? 'amber' : '' });
    } else if (state.page === 'legs') {
      const routePending = routeSelectionPending(state);
      const route = routePending ? pendingRoute(state) : activeRoute(state);
      const size = pending ? LEGS_MOD_PAGE_SIZE : LEGS_PAGE_SIZE;
      const pages = Math.max(1, Math.ceil(route.length / size));
      if (state.legsPage < 0) state.legsPage = 0;
      if (state.legsPage > pages - 1) state.legsPage = pages - 1;
      title = pending ? 'MOD RTE 1 LEGS' : 'ACT RTE 1 LEGS';
      pageLabel = pages > 1 ? (state.legsPage + 1) + '/' + pages : '';
      for (let row = 1; row <= 6; row++) {
        if (pending && row === 6) {
          put(6, 'left', '6L', 'MOD', 'ERASE', {
            tone: 'amber',
            action: function () { erasePending(state); }
          });
          put(6, 'right', '6R', 'STATUS', 'MOD', { tone: 'amber' });
          continue;
        }
        const idx = state.legsPage * size + (row - 1);
        const leg = route[idx];
        if (!leg) continue;
        const name = pointName(leg).slice(0, 12) || '---';
        put(row, 'left', row + 'L', 'FIX', name, {
          action: (function (fixName) {
            return function () {
              state.scratch = fixName.slice(0, MAX_SCRATCH);
              state.scratchError = false;
            };
          })(name)
        });
        put(row, 'right', row + 'R', 'SPD/ALT', formatLegSpeedAlt(state, leg), {
          action: (function (legRef) {
            return function () { commitLegRestriction(state, legRef); };
          })(leg)
        });
      }
    } else if (state.page === 'vnav') {
      const route = activeRoute(state);
      const f = state.flight || {};
      const cruiseFt = route.reduce((m, leg) => Math.max(m, Number(leg.altFt) || 0), 0);
      const fmtFL = ft => ft >= 10000 ? 'FL' + String(Math.round(ft / 100)).padStart(3, '0') : Math.round(ft) + 'FT';
      const tgt = isNum(f.target) ? Math.round(Number(f.target)) + ' KT' : (isNum(f.ias) ? Math.round(Number(f.ias)) + ' KT' : '---');
      const wp = f.wp || (route[simWpIndex(state, route)] ? pointName(route[simWpIndex(state, route)]) : '---');
      const dist = isNum(f.dist) ? Number(f.dist).toFixed(1) + ' NM' : '---';
      const page = ((state.vnavPage % 3) + 3) % 3;
      const titleBase = page === 0 ? 'CLB' : (page === 1 ? 'CRZ' : 'DES');
      title = 'ACT ECON ' + titleBase;
      pageLabel = (page + 1) + '/3';
      put(1, 'left', '1L', 'CRZ ALT', fmtFL(cruiseFt || Number(f.alt) || 0));
      put(1, 'right', '1R', 'AT', String(wp).slice(0, 12));
      put(2, 'left', '2L', 'TGT SPD', tgt);
      put(2, 'right', '2R', 'TO', dist);
      put(3, 'left', '3L', 'SPD REST', '---');
      put(3, 'right', '3R', 'ERR', '---');
      if (page === 0) {
        put(4, 'left', '4L', 'N1', 'CLB');
        put(4, 'right', '4R', 'EO', '---');
      } else if (page === 1) {
        put(4, 'left', '4L', 'STEP', '---');
        put(4, 'right', '4R', 'WIND', '---');
      } else {
        put(4, 'left', '4L', 'E/D', route.length ? pointName(route[route.length - 1]).slice(0, 12) : '---');
        put(4, 'right', '4R', 'DES NOW', '---');
      }
      put(5, 'left', '5L', 'ECON', 'ACT');
      if (page === 2) {
        const isa = forecastIsaDev(state);
        put(5, 'right', '5R', 'ISA FCST', isa == null ? 'DES>' : formatIsaDev(isa), {
          tone: 'prompt',
          action: function () { openPage(state, 'descent-forecast'); }
        });
      } else {
        put(5, 'right', '5R', 'MAX RATE', '---', { tone: 'dim' });
      }
      put(6, 'left', '6L', 'LEGS', 'ROUTE>', { tone: 'prompt', action: function () { openPage(state, 'legs'); } });
      put(6, 'right', '6R', 'PAGE', (page === 0 ? 'CRZ>' : (page === 1 ? 'DES>' : 'CLB>')), {
        tone: 'prompt',
        action: function () { state.vnavPage = (page + 1) % 3; }
      });
    } else if (state.page === 'descent-forecast') {
      title = 'DES FORECAST';
      const isa = forecastIsaDev(state);
      const factor = isa == null ? null : (288.15 + isa) / 288.15;
      put(1, 'left', '1L', 'ISA DEV', formatIsaDev(isa), {
        action: function () { commitForecast(state); }
      });
      put(1, 'right', '1R', 'RANGE', '-30..+30', { tone: 'dim' });
      put(2, 'left', '2L', 'PATH FCTR', factor == null ? '---' : factor.toFixed(3));
      put(2, 'right', '2R', 'TEMP', isa == null ? '---' : ((isa >= 0 ? '+' : '') + isa + '°C'));
      put(3, 'left', '3L', 'APPLIES', 'PRE-FINAL', { tone: 'dim' });
      put(3, 'right', '3R', 'FINAL PATH', 'FIXED', { tone: 'dim' });
      put(4, 'left', '4L', 'CLEAR', '---', {
        tone: 'prompt',
        action: function () { clearForecast(state); }
      });
      put(4, 'right', '4R', 'STATUS', isa == null ? 'NONE' : 'SET');
      put(5, 'left', '5L', 'COMMIT', '1L', { tone: 'prompt', action: function () { commitForecast(state); } });
      put(5, 'right', '5R', 'DES NOW', '---', { tone: 'dim' });
      put(6, 'left', '6L', 'RETURN', '<DES', {
        tone: 'prompt',
        action: function () { state.vnavPage = 2; openPage(state, 'vnav'); }
      });
      put(6, 'right', '6R', 'LEGS', 'ROUTE>', { tone: 'prompt', action: function () { openPage(state, 'legs'); } });
    } else if (state.page === 'rte') {
      const route = pending ? pendingRoute(state) : activeRoute(state);
      title = pending ? 'MOD RTE 1' : 'ACT RTE 1';
      put(1, 'left', '1L', 'ORIG', '---');
      put(1, 'right', '1R', 'DEST', 'EHEH');
      put(2, 'left', '2L', 'STAR', currentStar || '---', {
        marker: currentStar ? markerFor(state.selStar, state.activeStar, starPending(state), currentStar) : ''
      });
      put(2, 'right', '2R', 'APCH', currentVariant ? variantSummary(currentVariant) : '---', {
        marker: currentVariant ? markerFor(state.selVariant, state.activeVariant, approachPending(state), currentVariant) : ''
      });
      put(3, 'left', '3L', 'TRANS', currentTransition || '---', {
        marker: currentTransition ? markerFor(state.selTransition, state.activeTransition, approachPending(state), currentTransition) : ''
      });
      put(3, 'right', '3R', 'RWY', runwayText);
      put(4, 'left', '4L', 'FROM', route.length ? pointName(route[0]).slice(0, 12) : '---');
      put(4, 'right', '4R', 'TO', route.length ? pointName(route[route.length - 1]).slice(0, 12) : '---');
      put(5, 'left', '5L', 'NEXT', route.length > 1 ? pointName(route[1]).slice(0, 12) : '---', { tone: 'dim' });
      put(5, 'right', '5R', 'LEGS', route.length + ' LEGS>', {
        tone: 'prompt',
        action: function () { openPage(state, 'legs'); }
      });
      put(6, 'left', '6L', 'DEP', 'ARR>', { tone: 'prompt', action: function () { openPage(state, 'dep-arr'); } });
      put(6, 'right', '6R', 'STATUS', pending ? 'MOD' : (route.length ? 'ACT' : 'READY'), { tone: pending ? 'amber' : '' });
    } else if (state.page === 'prog') {
      title = 'PROG';
      const f = state.flight || {};
      const route = liveRoute(state) || activeRoute(state);
      const rnp = proc.isRnp ? '0.30 NM' : '---';
      const anpWarn = proc.isRnp && isNum(f.anp) && Number(f.anp) > 0.3;
      put(1, 'left', '1L', 'ACT WP', formatWp(state));
      put(1, 'right', '1R', 'DIST', formatDist(f.dist));
      put(2, 'left', '2L', 'ALT', formatAlt(f.alt));
      put(2, 'right', '2R', 'IAS', formatIas(f.ias));
      put(3, 'left', '3L', 'ANP', proc.isRnp ? formatAnp(f.anp) : '---', { tone: anpWarn ? 'amber' : '' });
      put(3, 'right', '3R', 'RNP', rnp);
      put(4, 'left', '4L', 'STAR', currentStar || '---');
      put(4, 'right', '4R', 'APCH', variantSummary(currentVariant || proc.variant || '---'));
      put(5, 'left', '5L', 'TRANS', currentTransition || proc.transition || '---');
      put(5, 'right', '5R', 'LEGS', route.length + ' LEGS');
      put(6, 'left', '6L', 'STATUS', pending ? 'MOD' : (state.activeStar || state.activeVariant || (state.flight && (state.flight.starActive || state.flight.executed)) ? 'ACTIVE' : 'STANDBY'), { tone: pending ? 'amber' : '' });
      put(6, 'right', '6R', 'VREF', currentVref(state) + ' KT');
    } else if (state.page === 'fix') {
      title = 'FIX';
      const route = liveRoute(state) || activeRoute(state);
      const found = route.find((leg) => up(pointName(leg)) === up(state.fix));
      const plan = missedPlanFor(state);
      const holdFix = plan && plan.hold ? plan.hold.fix : HOLD_FIX;
      const radial = found && isNum(found.courseMag) ? String(Math.round(Number(found.courseMag))).padStart(3, '0') + '°' : '---';
      const dist = found && isNum(found.distNm) ? Number(found.distNm).toFixed(1) + ' NM' : '---';
      const holdLeg = plan && plan.hold
        ? { chartAltFt: plan.hold.altFt, chartAltRule: plan.hold.altRule } : null;
      const alt = found ? formatLegAlt(found) : (up(state.fix) === up(holdFix) && holdLeg ? formatLegAlt(holdLeg) : '---');
      put(1, 'left', '1L', 'FIX', state.fix || '---', {
        action: function () { commitFix(state); }
      });
      put(1, 'right', '1R', 'RADIAL', radial);
      put(2, 'left', '2L', 'DIST', dist);
      put(2, 'right', '2R', 'ALT', alt);
      put(3, 'left', '3L', 'BRG', radial);
      put(3, 'right', '3R', 'SPD', '---');
      put(4, 'left', '4L', 'ABEAM', '---');
      put(4, 'right', '4R', 'RANGE', '---');
      put(5, 'left', '5L', 'FIX', 'TYPE ID', { tone: 'dim' });
      put(5, 'right', '5R', 'HOLD', holdFix + '>', { tone: 'prompt', action: function () { openPage(state, 'hold'); } });
      put(6, 'left', '6L', 'ACTIVE', route.length ? pointName(route[0]).slice(0, 12) : '---');
      put(6, 'right', '6R', 'NEXT', route.length > 1 ? pointName(route[1]).slice(0, 12) : '---');
    } else if (state.page === 'hold') {
      title = 'HOLD';
      const plan = missedPlanFor(state);
      const hold = plan && plan.hold ? plan.hold : null;
      const holdFix = hold ? hold.fix : HOLD_FIX;
      const inbound = hold && isNum(hold.inboundCourseMag)
        ? String(Math.round(Number(hold.inboundCourseMag))).padStart(3, '0') + '°' : '---';
      const outbound = hold && isNum(hold.outboundCourseMag)
        ? String(Math.round(Number(hold.outboundCourseMag))).padStart(3, '0') + '°' : '---';
      const turns = hold ? up(hold.turnDirection) : '---';
      const legTime = hold && isNum(hold.legTimeMin) ? Number(hold.legTimeMin).toFixed(1) + ' MIN' : '---';
      const alt = hold && isNum(hold.altFt) ? Math.round(Number(hold.altFt)) + ' FT' : '---';
      const speed = hold && isNum(hold.speedKt) ? Math.round(Number(hold.speedKt)) + ' KT' : '---';
      put(1, 'left', '1L', 'HOLD', holdFix);
      put(1, 'right', '1R', 'INBD', inbound);
      put(2, 'left', '2L', 'TURNS', turns);
      put(2, 'right', '2R', 'LEG', legTime);
      put(3, 'left', '3L', 'ALT', alt);
      put(3, 'right', '3R', 'SPD', speed);
      put(4, 'left', '4L', 'OUTBD', outbound);
      put(4, 'right', '4R', 'STATUS', hold ? 'PUBLISHED' : '---');
      put(5, 'left', '5L', 'FIX', 'INFO>', { tone: 'prompt', action: function () { state.fix = holdFix; openPage(state, 'fix'); } });
      put(5, 'right', '5R', 'PROG', 'STATUS>', { tone: 'prompt', action: function () { openPage(state, 'prog'); } });
      put(6, 'left', '6L', 'NEXT', 'HOLD', { tone: 'dim' });
      put(6, 'right', '6R', 'LEGS', 'ROUTE>', { tone: 'prompt', action: function () { openPage(state, 'legs'); } });
    } else if (state.page === 'init-ref') {
      title = 'INIT REF';
      put(1, 'left', '1L', 'IDENT', '737 MAX 8');
      put(1, 'right', '1R', 'NAV', 'STATUS>', { tone: 'prompt', action: function () { openPage(state, 'nav-status'); } });
      put(2, 'left', '2L', 'POS', 'INIT>', { tone: 'dim' });
      put(2, 'right', '2R', 'AIRAC', '13/2026');
      put(3, 'left', '3L', 'PERF', 'INIT>', { tone: 'dim' });
      put(3, 'right', '3R', 'EFFECT', '24DEC26');
      put(4, 'left', '4L', 'TAKEOFF', 'REF>', { tone: 'dim' });
      put(4, 'right', '4R', 'ENGINE', 'LEAP-1B');
      put(5, 'left', '5L', 'APPROACH', 'REF>', { tone: 'prompt', action: function () { openPage(state, 'approach-ref'); } });
      put(5, 'right', '5R', 'GR WT', state.weightKg + ' KG');
      put(6, 'left', '6L', 'RETURN', '<RTE', { tone: 'prompt', action: function () { openPage(state, 'rte'); } });
      put(6, 'right', '6R', 'DATA', 'VALID');
    } else if (state.page === 'approach-ref') {
      title = 'APPROACH REF';
      const weight = Number(state.weightKg);
      const flaps = Number(state.flaps);
      const vref = currentVref(state);
      const v30 = vrefValue(weight, 30);
      const v40 = vrefValue(weight, 40);
      put(1, 'left', '1L', 'GR WT', String(weight) + ' KG', {
        action: function () { commitWeight(state); }
      });
      put(1, 'right', '1R', 'FLAPS', String(flaps), {
        action: function () { commitFlaps(state); }
      });
      put(2, 'left', '2L', 'VREF', vref + ' KT');
      const target = state.flight.target;
      put(2, 'right', '2R', 'TARGET', isNum(target) ? target + ' KT' : '---');
      put(3, 'left', '3L', 'VREF 30', v30 + ' KT');
      put(3, 'right', '3R', 'VREF 40', v40 + ' KT');
      put(4, 'left', '4L', 'APCH', currentVariant ? variantSummary(currentVariant) : '---');
      put(4, 'right', '4R', 'RWY', runwayText);
      put(5, 'left', '5L', 'TRANS', currentTransition || '---');
      put(5, 'right', '5R', 'STAR', currentStar || '---');
      put(6, 'left', '6L', 'RETURN', '<INIT', { tone: 'prompt', action: function () { openPage(state, 'init-ref'); } });
      put(6, 'right', '6R', 'NAV', 'STATUS>', { tone: 'prompt', action: function () { openPage(state, 'nav-status'); } });
    } else if (state.page === 'nav-status') {
      title = 'NAV STATUS';
      const f = state.flight || {};
      const anp = isNum(f.anp) ? Number(f.anp) : null;
      const warn = !!(proc.isRnp && anp != null && anp > 0.3);
      const navLabel = proc.hasLoc && proc.ident
        ? String(proc.ident || 'LOC') + ' ' + String(proc.freq || '')
        : (proc.isRnp ? 'GNSS' : '---');
      put(1, 'left', '1L', 'ANP', formatAnp(f.anp), { tone: warn ? 'amber' : '' });
      put(1, 'right', '1R', 'RNP', proc.isRnp ? '0.30 NM' : '---');
      put(2, 'left', '2L', 'GPS', proc.isRnp ? 'UPDATE ON' : '---');
      put(2, 'right', '2R', 'IRS', 'ALIGNED');
      put(3, 'left', '3L', 'NAV', navLabel.slice(0, 12));
      put(3, 'right', '3R', 'SENSOR', proc.isRnp ? 'GNSS' : (proc.hasLoc ? 'ILS/LOC' : '---'));
      put(4, 'left', '4L', 'STATUS', warn ? 'ANP > RNP' : (anp == null ? 'STANDBY' : 'NORMAL'), { tone: warn ? 'amber' : '' });
      put(4, 'right', '4R', 'AIRCRAFT', '737 MAX 8');
      put(5, 'left', '5L', 'STAR', currentStar || '---');
      put(5, 'right', '5R', 'APCH', variantSummary(currentVariant || proc.variant || '---'));
      put(6, 'left', '6L', 'RETURN', '<INIT', { tone: 'prompt', action: function () { openPage(state, 'init-ref'); } });
      put(6, 'right', '6R', 'DATA', 'CURRENT');
    }

    state.lskActions = state_action;
    return { title: title, pageLabel: pageLabel, rows: rows };
  }

  function renderCell(cell, side) {
    const c = cell || blankCell();
    const cls = ['cdu-cell', side];
    if (c.lsk) cls.push('is-action');
    if (c.tone) cls.push('tone-' + c.tone);
    const actionAttr = c.lsk ? ' data-cell-lsk="' + esc(c.lsk) + '"' : '';
    const markClass = c.marker === '<ACT>' ? ' cdu-mark-act' : (c.marker === '<SEL>' ? ' cdu-mark-sel' : '');
    let lblHtml = esc(c.lbl);
    let dataHtml = esc(c.data);
    if (c.marker) {
      const markHtml = '<span class="cdu-mark' + markClass + '">' + esc(c.marker) + '</span>';
      if (c.markerPos === 'label') lblHtml += markHtml;
      else dataHtml += markHtml;
    }
    return '<div class="' + cls.join(' ') + '"' + actionAttr + '>' +
      '<span class="cdu-lbl">' + lblHtml + '</span> ' +
      '<span class="cdu-data">' + dataHtml + '</span>' +
      '</div>';
  }

  function renderRows(rows) {
    return rows.map((row, index) => {
      return '<div class="cdu-row" data-row="' + (index + 1) + '">' +
        renderCell(row.left, 'left') + ' ' +
        renderCell(row.right, 'right') +
        '</div>';
    }).join('');
  }

  function renderLskColumn(side) {
    let html = '<div class="cdu-lsk-col ' + side + '" aria-hidden="false">';
    for (let i = 1; i <= 6; i++) {
      const id = i + (side === 'left' ? 'L' : 'R');
      html += '<button type="button" class="cdu-lsk cdu-lsk-' + side + '" data-lsk="' + id + '" aria-label="Line select key ' + id + '"><span></span></button>';
    }
    html += '</div>';
    return html;
  }

  function keyButton(key, label, col, row, extraClass) {
    const shown = String(label).split('\n').map(esc).join('<br>');
    const style = col ? ' style="grid-column:' + col + ';grid-row:' + row + '"' : '';
    const cls = 'cdu-key' + (extraClass ? ' ' + extraClass : '');
    return '<button type="button" class="' + cls + '" data-key="' + esc(key) + '"' + style + '>' + shown + '</button>';
  }

  function renderFunctionKeys(state, pending) {
    // 737 MAX FCOM 11.10.1 function cluster: five keys across each of two
    // rows, with the brightness rocker and EXEC separated at the right.
    const rows = [
      [['INIT REF', 'INIT\nREF'], ['RTE', 'RTE'], ['DEP ARR', 'DEP\nARR'], ['ATC', 'ATC'], ['VNAV', 'VNAV']],
      [['FIX', 'FIX'], ['LEGS', 'LEGS'], ['HOLD', 'HOLD'], ['FMC COMM', 'FMC\nCOMM'], ['PROG', 'PROG']]
    ];
    let html = '<div class="cdu-functions" role="group" aria-label="CDU function keys">';
    rows.forEach(function (row, r) {
      row.forEach(function (entry, c) {
        html += keyButton(entry[0], entry[1], c + 1, r + 1, 'cdu-fkey');
      });
    });
    html += '<div class="cdu-exec-column">' +
      '<button type="button" class="cdu-key cdu-brt-key" data-key="-BRT+">−BRT+</button>' +
      '<span class="cdu-exec-well" aria-hidden="true"><span class="cdu-exec-lamp"></span></span>' +
      '<button type="button" class="cdu-key cdu-exec' + (pending ? ' is-lit' : '') + '" data-key="EXEC" aria-pressed="' + (pending ? 'true' : 'false') + '" data-lit="' + (pending ? 'true' : 'false') + '" aria-label="Execute">EXEC</button>' +
      '</div>';
    html += '</div>';
    return html;
  }

  function renderKeypadKeys() {
    // 737 MAX FCOM 11.10.4: A-E and F-J sit above the numeric pad. The
    // numeric 3 x 4 block is level with K-O through Z-CLR.
    let html = '<div class="cdu-keypad-grid">';
    html += keyButton('MENU', 'MENU', 1, 1, 'cdu-fkey');
    html += keyButton('N1 LIMIT', 'N1\nLIMIT', 2, 1, 'cdu-fkey');
    html += keyButton('PREV', 'PREV\nPAGE', 1, 2, 'cdu-fkey');
    html += keyButton('NEXT', 'NEXT\nPAGE', 2, 2, 'cdu-fkey');
    ALPHA_ROWS.forEach(function (row, r) {
      row.forEach(function (label, c) {
        const visual = label === '/' ? '/' : label;
        html += keyButton(label, visual, 5 + c, r + 1, 'cdu-alpha-key');
      });
    });
    NUM_ROWS.forEach(function (row, r) {
      row.forEach(function (label, c) {
        const visual = label === '.' ? '•' : label;
        html += keyButton(label, visual, c + 1, r + 3, 'cdu-num-key');
      });
    });
    html += '</div>';
    return html;
  }

  function render(state) {
    if (!state || state.destroyed || !state.root) return;
    const view = buildView(state);
    const msgLit = state.scratchError;
    const scratchText = state.scratch || '';
    const scratchClass = 'cdu-scratch' + (state.scratchError ? ' is-error' : '') + (scratchText ? '' : ' is-empty');
    const pending = isPending(state);

    state.root.setAttribute('data-page', state.page);
    state.root.setAttribute('data-pending', pending ? 'true' : 'false');
    state.root.setAttribute('data-msg', msgLit ? 'true' : 'false');
    state.root.setAttribute('data-brightness', String(state.brightness || 100));
    state.root.style.setProperty('--cdu-brightness', (state.brightness || 100) / 100);

    const screenHtml =
      '<div class="cdu-title">' +
        '<span class="cdu-title-text">' + esc(fitTitle(view.title)) + '</span>' +
        '<span class="cdu-title-page">' + esc(view.pageLabel || '') + '</span>' +
      '</div>' +
      '<div class="cdu-rows">' + renderRows(view.rows) + '</div>' +
      '<div class="' + scratchClass + '" role="status" aria-live="polite">' + esc(scratchText) + '</div>';

    // Hardware keys, housing and legends are built once. Live refreshes only
    // replace display characters and annunciator state.
    if (!state.root.querySelector('.cdu-bezel')) {
      state.root.innerHTML =
        '<div class="cdu-bezel">' +
          '<i class="cdu-screw cdu-screw-tl" aria-hidden="true"></i>' +
          '<i class="cdu-screw cdu-screw-tr" aria-hidden="true"></i>' +
          '<i class="cdu-screw cdu-screw-bl" aria-hidden="true"></i>' +
          '<i class="cdu-screw cdu-screw-br" aria-hidden="true"></i>' +
          '<div class="cdu-display-shell">' +
            renderLskColumn('left') +
            '<div class="cdu-screen" role="region" aria-label="CDU screen">' + screenHtml + '</div>' +
            renderLskColumn('right') +
          '</div>' +
          '<div class="cdu-keyboard">' +
            renderFunctionKeys(state, pending) +
            renderKeypadKeys() +
            '<span class="cdu-legend cdu-legend-call" aria-hidden="true">CALL</span>' +
            '<span class="cdu-legend cdu-legend-fail" aria-hidden="true">FAIL</span>' +
            '<span class="cdu-legend cdu-legend-msg" aria-hidden="true">MSG</span>' +
            '<span class="cdu-legend cdu-legend-ofst" aria-hidden="true">OFST</span>' +
          '</div>' +
        '</div>';
    } else {
      const screen = state.root.querySelector('.cdu-screen');
      if (screen) screen.innerHTML = screenHtml;
      const exec = state.root.querySelector('[data-key="EXEC"]');
      if (exec) {
        exec.classList.toggle('is-lit', pending);
        exec.setAttribute('aria-pressed', pending ? 'true' : 'false');
        exec.setAttribute('data-lit', pending ? 'true' : 'false');
      }
    }
  }

  function tick(state) {
    if (state.destroyed) return;
    if (state.root && !state.root.isConnected) {
      destroy(state);
      return;
    }
    const changed = syncFlight(state);
    if (changed) render(state);
  }

  function destroy(state) {
    if (!state || state.destroyed) return;
    state.destroyed = true;
    if (state.timer != null) {
      global.clearInterval(state.timer);
      state.timer = null;
    }
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    if (INSTANCES.get(state.element) === state) INSTANCES.delete(state.element);
  }

  function mount(element, options) {
    if (!element || element.nodeType !== 1) throw new Error('ArrivalCDU: mount element required');
    const previous = INSTANCES.get(element);
    if (previous) destroy(previous);

    const state = createState(element, options);
    const root = global.document.createElement('div');
    root.className = 'cdu cdu-max8';
    root.setAttribute('data-cdu-root', '737max');
    state.root = root;

    root.addEventListener('click', function (event) {
      if (state.destroyed) return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const lsk = target.closest('[data-lsk]');
      if (lsk && root.contains(lsk)) {
        handleLsk(state, lsk.getAttribute('data-lsk'));
        return;
      }
      const cell = target.closest('[data-cell-lsk]');
      if (cell && root.contains(cell)) {
        handleLsk(state, cell.getAttribute('data-cell-lsk'));
        return;
      }
      const key = target.closest('[data-key]');
      if (key && root.contains(key)) {
        handleKey(state, key.getAttribute('data-key'));
      }
    });

    element.replaceChildren(root);
    INSTANCES.set(element, state);
    syncFlight(state);
    render(state);
    state.timer = global.setInterval(function () { tick(state); }, 500);

    return {
      element: element,
      destroy: function () { destroy(state); },
      refresh: function () {
        if (state.destroyed) return;
        syncFlight(state);
        render(state);
      },
      getState: function () { return state; }
    };
  }

  function monitor(element, procedure, getFlight) {
    return mount(element, {
      assignment: procedure,
      getFlight: typeof getFlight === 'function' ? getFlight : null
    });
  }

  const ArrivalCDU = {
    mount: mount,
    monitor: monitor
  };

  global.ArrivalCDU = ArrivalCDU;
  if (typeof module !== 'undefined' && module.exports) module.exports = ArrivalCDU;
})(typeof window !== 'undefined' ? window : globalThis);
