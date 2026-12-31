/* Offline 737-style arrival CDU panel and read-only inflight monitor.
 * Integrates with window.EHEHApproaches (runway/variant/transition catalog and
 * built scenario procedure objects). No network access, no external assets.
 */
(function (global) {
  'use strict';

  const INSTANCES = new WeakMap();
  const WEIGHT_MIN = 55000;
  const WEIGHT_MAX = 75000;
  const DEFAULT_WEIGHT = 65752;
  const FLAP_VALUES = [30, 40];
  const AUTOBRAKE_VALUES = ['1', '2', '3', 'MAX'];
  const HOLD_FIX = 'EHOJI';

  const MOUNT_PAGES = [
    { key: 'init-ref', label: 'INIT REF' },
    { key: 'approach-ref', label: 'APPROACH REF' },
    { key: 'dep-arr', label: 'DEP ARR' },
    { key: 'legs', label: 'LEGS' },
    { key: 'fix', label: 'FIX' },
    { key: 'progress', label: 'PROGRESS' },
    { key: 'hold', label: 'HOLD' },
    { key: 'nav-status', label: 'NAV STATUS' },
    { key: 'brief', label: 'BRIEF' }
  ];
  const MONITOR_PAGES = [
    { key: 'progress', label: 'PROGRESS' },
    { key: 'legs', label: 'LEGS' },
    { key: 'fix', label: 'FIX' },
    { key: 'hold', label: 'HOLD' },
    { key: 'nav-status', label: 'NAV STATUS' },
    { key: 'init-ref', label: 'INIT REF' },
    { key: 'approach-ref', label: 'APPROACH REF' },
    { key: 'brief', label: 'BRIEF' }
  ];
  const PAGE_TITLES = {
    'init-ref': 'INIT REF',
    'approach-ref': 'APPROACH REF',
    'dep-arr': 'DEP ARR — ROUTE',
    legs: 'LEGS',
    fix: 'FIX REFERENCE',
    progress: 'PROGRESS',
    hold: 'HOLD REVIEW',
    'nav-status': 'NAV STATUS',
    brief: 'APPROACH BRIEFING'
  };
  const FALLBACK_VARIANTS = [
    { id: 'ILSX', label: 'ILS X' },
    { id: 'LOCX', label: 'LOC X' },
    { id: 'ILSY', label: 'ILS Y' },
    { id: 'LOCY', label: 'LOC Y' },
    { id: 'RNP', label: 'RNP Y (LNAV/VNAV)' },
    { id: 'LNAV', label: 'RNP Y (LNAV)' }
  ];

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isNum(value) {
    return value !== null && value !== '' && Number.isFinite(Number(value));
  }

  function dash(value) {
    return value == null || value === '' ? '—' : String(value);
  }

  function formatVref(value) {
    if (!isNum(value)) return '---';
    const n = Number(value);
    return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' KT';
  }

  function api() {
    return global.EHEHApproaches || null;
  }

  function runwayOptions() {
    const out = [];
    const a = api();
    if (a && a.RUNWAYS) {
      Object.keys(a.RUNWAYS).forEach((id) => {
        const r = a.RUNWAYS[id];
        out.push({ value: String(id), label: 'RWY ' + String(r && r.id != null ? r.id : id) });
      });
    }
    if (!out.length) {
      ['03', '21'].forEach((id) => out.push({ value: id, label: 'RWY ' + id }));
    }
    return out;
  }

  function variantOptions() {
    const a = api();
    let list = [];
    if (a && Array.isArray(a.VARIANTS)) list = a.VARIANTS;
    else if (a && typeof a.variantList === 'function') list = a.variantList();
    if (!Array.isArray(list) || !list.length) list = FALLBACK_VARIANTS;
    return list.map((v) => ({ value: String(v.id), label: String(v.label || v.short || v.id) }));
  }

  function transitionsFor(runway, variant) {
    if (!runway || !variant) return [];
    const a = api();
    if (a && typeof a.transitionsFor === 'function') {
      try {
        const list = a.transitionsFor(runway, variant);
        if (Array.isArray(list)) {
          return list.map((t) => ({ value: String(t.id), label: String(t.name || t.id) }));
        }
      } catch (err) { /* keep empty list */ }
    }
    return [];
  }

  function variantLabel(variant) {
    const found = variantOptions().find((v) => v.value === String(variant));
    return found ? found.label : '';
  }

  function assignmentSelection(assignment) {
    if (!assignment) return { runway: '', variant: '', transition: '' };
    const runway = assignment.runwayId != null
      ? assignment.runwayId
      : (assignment.runway && typeof assignment.runway === 'object' ? assignment.runway.id : assignment.runway);
    const variant = assignment.variant != null
      ? assignment.variant
      : (assignment.variantDef && assignment.variantDef.id);
    const transition = assignment.transitionId != null
      ? assignment.transitionId
      : (assignment.transition && typeof assignment.transition === 'object' ? assignment.transition.id : assignment.transition);
    return {
      runway: runway == null ? '' : String(runway),
      variant: variant == null ? '' : String(variant),
      transition: transition == null ? '' : String(transition)
    };
  }

  function sameVariant(a, b) {
    if (String(a) === String(b)) return true;
    const e = api();
    if (e && typeof e.normalizeVariant === 'function') {
      try {
        return e.normalizeVariant(a).id === e.normalizeVariant(b).id;
      } catch (err) { return false; }
    }
    return false;
  }

  function selectionMatches(assignment, selected) {
    const expected = assignmentSelection(assignment);
    if (!expected.runway || !expected.variant || !expected.transition) return false;
    return expected.runway === String(selected.runway) &&
      expected.transition === String(selected.transition) &&
      sameVariant(expected.variant, selected.variant);
  }

  function cloneLeg(leg) {
    return Object.assign({}, leg);
  }

  function pickDefaultFix(points) {
    if (!Array.isArray(points) || !points.length) return '';
    const list = points.map((p) => (p && p.type === 'leg' ? p.leg : p)).filter(Boolean);
    const faf = list.find((p) => p.faf && p.name);
    if (faf) return String(faf.name);
    const fix = list.find((p) => p.name && !p.runway && !p.vector);
    if (fix) return String(fix.name);
    return list[0] && list[0].name ? String(list[0].name) : '';
  }

  function legSig(leg) {
    if (!leg) return '';
    return [
      leg.name || '', leg.courseMag == null ? '' : leg.courseMag,
      leg.distNm == null ? '' : leg.distNm,
      leg.chartAltFt == null ? '' : leg.chartAltFt,
      leg.chartAltRule == null ? '' : leg.chartAltRule,
      leg.faf ? '1' : '0', leg.step ? '1' : '0',
      leg.runway ? '1' : '0', leg.vector ? '1' : '0'
    ].join('|');
  }

  function buildRouteForSelection(state) {
    const sel = state.selected;
    if (!sel.runway || !sel.variant || !sel.transition) return null;
    const a = state.assignment;
    const e = api();
    const matching = selectionMatches(a, sel);
    let built = null;
    let procedure = matching ? a : null;

    if (!matching && e && typeof e.buildScenario === 'function') {
      try {
        built = e.buildScenario({
          runway: sel.runway,
          variant: sel.variant,
          transition: sel.transition,
          weather: a && a.weather ? a.weather : undefined,
          startMode: 'full'
        });
        procedure = built;
      } catch (err) { procedure = null; }
    }

    let points = procedure && Array.isArray(procedure.routePoints) ? procedure.routePoints : null;
    if ((!points || !points.length) && e && typeof e.buildScenario === 'function' && !built) {
      try {
        built = e.buildScenario({
          runway: sel.runway,
          variant: sel.variant,
          transition: sel.transition,
          weather: a && a.weather ? a.weather : undefined,
          startMode: 'full'
        });
        points = built && Array.isArray(built.routePoints) ? built.routePoints : points;
        if (!procedure && built) procedure = built;
      } catch (err) { /* leave unavailable */ }
    }
    if (!procedure || !Array.isArray(points) || !points.length) return null;

    let transName = procedure.transitionName || '';
    if (!transName) {
      const t = transitionsFor(sel.runway, sel.variant).find((x) => x.value === sel.transition);
      transName = t ? t.label : sel.transition;
    }
    return { points: points.map(cloneLeg), procedure: procedure, transName: transName };
  }

  function resetWorkLegs(state) {
    const points = state.route ? state.route.points : [];
    state.uidSeq = 0;
    state.workLegs = points.map((leg) => ({ type: 'leg', uid: 'u' + (++state.uidSeq), leg: cloneLeg(leg) }));
    state.removedLegs = [];
    state.editMode = false;
    state.modified = false;
    state.executed = false;
    resetConfirmations(state);
    state.reviewRef = false;
    state.fix = pickDefaultFix(points);
  }

  function loadRouteFromSelection(state) {
    state.route = buildRouteForSelection(state);
    resetWorkLegs(state);
    if (state.route) {
      state.message = 'ROUTE LOADED · ' + state.route.points.length + ' LEGS';
      state.messageKind = 'ok';
    } else if (state.selected.runway && state.selected.variant && state.selected.transition) {
      state.message = 'ROUTE DATA UNAVAILABLE';
      state.messageKind = 'error';
    } else {
      state.message = 'SELECT RUNWAY / PROCEDURE / TRANSITION';
      state.messageKind = 'info';
    }
  }

  function activeProcedure(state) {
    if (state.mode === 'monitor') return state.procedure || null;
    return state.route && state.route.procedure ? state.route.procedure : null;
  }

  function isWeightValid(state) {
    const n = Number(state.weightText);
    return String(state.weightText).trim() !== '' && Number.isFinite(n) && n >= WEIGHT_MIN && n <= WEIGHT_MAX;
  }

  function calcVrefFor(state, weightKg, flaps) {
    const fl = Number(flaps);
    const kg = Number(weightKg);
    if (!Number.isFinite(kg) || (fl !== 30 && fl !== 40)) return null;
    if (typeof state.opts.vref === 'function') {
      try {
        const v = Number(state.opts.vref(kg, fl));
        return Number.isFinite(v) ? v : null;
      } catch (err) { return null; }
    }
    return fl === 40 ? 141 : 146;
  }

  function currentVref(state) {
    if (!isWeightValid(state)) return null;
    return calcVrefFor(state, Number(state.weightText), state.flaps);
  }

  function routeFixNames(state) {
    const source = state.mode === 'monitor'
      ? (state.procedure && Array.isArray(state.procedure.routePoints) ? state.procedure.routePoints : [])
      : state.workLegs.filter((e) => e.type === 'leg').map((e) => e.leg);
    const names = [];
    source.forEach((leg) => {
      if (!leg || !leg.name || leg.runway || leg.vector) return;
      const name = String(leg.name);
      if (!names.includes(name)) names.push(name);
    });
    if (!names.length) {
      source.forEach((leg) => {
        if (!leg || !leg.name || leg.runway) return;
        const name = String(leg.name);
        if (!names.includes(name)) names.push(name);
      });
    }
    return names;
  }

  function rnpLimit(procedure) {
    if (!procedure) return 0;
    if (isNum(procedure.rnpNm) && Number(procedure.rnpNm) > 0) return Number(procedure.rnpNm);
    if (procedure.isRnp || procedure.rnp || procedure.hasGs === false && procedure.variant === 'RNP') return 0.3;
    return 0;
  }

  function routeMatchesAssignment(state) {
    if (state.mode !== 'mount' || !state.route) return false;
    if (!selectionMatches(state.assignment, state.selected)) return false;
    if (state.workLegs.some((entry) => entry.type !== 'leg')) return false;
    const legs = state.workLegs.map((entry) => entry.leg);
    if (!legs.length) return false;
    const expected = state.assignment && Array.isArray(state.assignment.routePoints)
      ? state.assignment.routePoints
      : state.route.points;
    if (!Array.isArray(expected) || expected.length !== legs.length) return false;
    for (let i = 0; i < expected.length; i++) {
      if (legSig(legs[i]) !== legSig(expected[i])) return false;
    }
    return true;
  }

  function readiness(state) {
    const fail = (text) => ({ ok: false, text: text });
    if (state.mode !== 'mount') return fail('READ ONLY');
    const s = state.selected;
    if (!s.runway || !s.variant || !s.transition) return fail('SELECT RUNWAY / PROCEDURE / TRANSITION');
    if (!selectionMatches(state.assignment, s)) return fail('ROUTE DOES NOT MATCH ASSIGNMENT');
    if (!state.route) return fail('NO ROUTE LOADED');
    if (state.workLegs.some((entry) => entry.type !== 'leg')) return fail('RESOLVE DISCONTINUITY BEFORE EXEC');
    if (!routeMatchesAssignment(state)) return fail('ROUTE MODIFIED · DOES NOT MATCH ASSIGNMENT');
    if (!isWeightValid(state)) return fail('WEIGHT OUT OF RANGE 55000-75000 KG');
    if (FLAP_VALUES.indexOf(Number(state.flaps)) < 0) return fail('SELECT FLAPS 30 OR 40');
    if (AUTOBRAKE_VALUES.indexOf(String(state.autobrake)) < 0) return fail('SELECT AUTOBRAKE 1 / 2 / 3 / MAX');
    if (!state.fix) return fail('SELECT FIX REFERENCE');
    if (!state.reviewRef) return fail('CONFIRM APPROACH REF');
    if (!state.reviewLegs) return fail('REVIEW LEGS');
    if (!state.reviewMinima) return fail('REVIEW MINIMA');
    if (!state.reviewMissed) return fail('REVIEW MISSED APPROACH');
    if (!state.reviewHold) return fail('REVIEW HOLD EHOJI');
    if (state.executed) return fail('ROUTE ALREADY EXECUTED');
    if (typeof state.opts.onExecute !== 'function') return fail('NO EXEC HANDLER');
    return { ok: true, text: 'READY FOR EXEC' };
  }

  function resetConfirmations(state) {
    state.reviewLegs = false;
    state.reviewMinima = false;
    state.reviewMissed = false;
    state.reviewHold = false;
  }

  function formatWp(wp, procedure) {
    if (wp == null || wp === '') return '---';
    if (typeof wp === 'object') return dash(wp.name || wp.id || wp.fix);
    if (typeof wp === 'number' && Number.isFinite(wp)) {
      const pts = procedure && Array.isArray(procedure.routePoints) ? procedure.routePoints : [];
      if (pts[wp] && pts[wp].name) return String(pts[wp].name);
      return 'WP' + wp;
    }
    return String(wp);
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

  function liveText(state, key) {
    if (state.mode === 'monitor') {
      const f = state.flight || {};
      switch (key) {
        case 'wp': return formatWp(f.wp, state.procedure);
        case 'dist': return formatDist(f.dist);
        case 'alt': return formatAlt(f.alt);
        case 'ias': return formatIas(f.ias);
        case 'anp': return formatAnp(f.anp);
        case 'fix': return f.fix != null && f.fix !== '' ? String(f.fix) : (state.fix || '---');
        case 'weightKg': return isNum(f.weightKg) ? Math.round(Number(f.weightKg)) + ' KG' : '---';
        case 'flaps': return f.flaps != null && f.flaps !== '' ? String(f.flaps) : '---';
        case 'vref': {
          if (isNum(f.vref)) return formatVref(Number(f.vref));
          const v = isNum(f.weightKg) && f.flaps != null
            ? calcVrefFor(state, Number(f.weightKg), f.flaps)
            : null;
          return v == null ? '---' : formatVref(v);
        }
        case 'autobrake': return f.autobrake != null && f.autobrake !== '' ? String(f.autobrake) : '---';
        default: return '---';
      }
    }
    switch (key) {
      case 'weightKg': return isWeightValid(state) ? Math.round(Number(state.weightText)) + ' KG' : 'INVALID';
      case 'vref': {
        const v = currentVref(state);
        return v == null ? '---' : formatVref(v);
      }
      case 'flaps': return String(state.flaps);
      case 'autobrake': return String(state.autobrake);
      case 'fix': return state.fix || '---';
      default: return '---';
    }
  }

  function courseText(course) {
    return isNum(course) ? String(Math.round(Number(course)) % 360).padStart(3, '0') + '°' : '---';
  }

  function constraintText(leg) {
    if (!leg) return '—';
    if (leg.alt) return String(leg.alt);
    if (leg.chartAltFt != null && isNum(leg.chartAltFt)) {
      const e = api();
      if (e && typeof e.formatAltRestriction === 'function') {
        try {
          const out = e.formatAltRestriction(leg.chartAltFt, leg.chartAltRule || 'min');
          if (out) return String(out);
        } catch (err) { /* fall through */ }
      }
      const sym = leg.chartAltRule === 'max' ? '≤' : leg.chartAltRule === 'at' ? '=' : '≥';
      const alt = Number(leg.chartAltFt);
      return sym + ' ' + (alt >= 6000 ? 'FL' + String(Math.round(alt / 100)).padStart(3, '0') : Math.round(alt) + ' ft');
    }
    return '—';
  }

  function roleOf(leg, index) {
    if (!leg) return '';
    if (leg.runway) return 'RWY';
    if (leg.vector) return 'VECTORS';
    if (leg.step) return 'STEP';
    if (leg.faf) return 'FAF';
    if (index === 0) return 'IF';
    return '';
  }

  function optionsHtml(options, selected, placeholder) {
    let html = '';
    if (placeholder != null) {
      html += '<option value=""' + (selected === '' || selected == null ? ' selected' : '') + '>' + esc(placeholder) + '</option>';
    }
    options.forEach((opt) => {
      const value = String(opt.value);
      const label = opt.label != null ? opt.label : value;
      html += '<option value="' + esc(value) + '"' + (String(selected) === value ? ' selected' : '') + '>' + esc(label) + '</option>';
    });
    return html;
  }

  function summaryParts(state) {
    if (state.mode === 'monitor') {
      const p = state.procedure;
      const s = assignmentSelection(p);
      const procLabel = p ? (p.title || p.short || (p.variantDef && p.variantDef.label) || variantLabel(s.variant) || s.variant) : '';
      return {
        runway: s.runway || '---',
        procedure: procLabel || '---',
        transition: (p && p.transitionName) || s.transition || '---'
      };
    }
    return {
      runway: state.selected.runway || '---',
      procedure: state.selected.variant ? (variantLabel(state.selected.variant) || state.selected.variant) : '---',
      transition: state.route ? state.route.transName : (state.selected.transition || '---')
    };
  }

  function renderSummary(state) {
    const p = summaryParts(state);
    return '' +
      '<div class="cdu-summary">' +
        '<span>RWY <b>' + esc(p.runway) + '</b></span>' +
        '<span>PROC <b>' + esc(p.procedure) + '</b></span>' +
        '<span>TRANS <b>' + esc(p.transition) + '</b></span>' +
      '</div>' +
      '<div class="cdu-strip">' +
        '<span>WT <b data-live="weightKg">' + esc(liveText(state, 'weightKg')) + '</b></span>' +
        '<span>FLAPS <b data-live="flaps">' + esc(liveText(state, 'flaps')) + '</b></span>' +
        '<span>VREF <b data-live="vref">' + esc(liveText(state, 'vref')) + '</b></span>' +
        '<span>AB <b data-live="autobrake">' + esc(liveText(state, 'autobrake')) + '</b></span>' +
      '</div>';
  }

  function renderActions(state) {
    const ready = readiness(state);
    return '' +
      '<div class="cdu-actions">' +
        '<button type="button" class="cdu-btn cdu-mod' + (state.editMode ? ' active' : '') + '" data-action="mod" aria-pressed="' + (state.editMode ? 'true' : 'false') + '" title="Route modification mode">MOD</button>' +
        '<button type="button" class="cdu-btn cdu-exec' + (ready.ok ? ' armed' : '') + '" data-action="exec" data-ready="' + (ready.ok ? 'true' : 'false') + '" title="' + esc(ready.text) + '">EXEC</button>' +
        '<button type="button" class="cdu-btn cdu-erase" data-action="erase" title="Erase route and modification">ERASE</button>' +
      '</div>';
  }

  function renderInitRef(state) {
    const readOnly = state.mode === 'monitor';
    const valid = isWeightValid(state);
    return '' +
      '<div class="cdu-page-title">INIT REF</div>' +
      '<div class="cdu-form">' +
        '<label class="cdu-field"><span>GROSS WEIGHT (KG)</span>' +
          (readOnly
            ? '<div class="cdu-readonly-val" data-live="weightKg">' + esc(liveText(state, 'weightKg')) + '</div>'
            : '<input class="cdu-input" type="number" inputmode="numeric" min="' + WEIGHT_MIN + '" max="' + WEIGHT_MAX + '" step="1" data-cdu="weight" aria-label="Gross weight kg" value="' + esc(state.weightText) + '">') +
        '</label>' +
      '</div>' +
      (readOnly ? '' :
        '<div class="cdu-hint">RANGE 55000–75000 KG · DEFAULT 65752 KG</div>' +
        '<div class="cdu-error" data-cdu="weight-error"' + (valid ? ' hidden' : '') + '>' + (valid ? '' : 'OUT OF RANGE 55000–75000 KG') + '</div>') +
      '<div class="cdu-kv"><span>LANDING WEIGHT</span><b data-live="weightKg">' + esc(liveText(state, 'weightKg')) + '</b></div>' +
      '<div class="cdu-kv"><span>FLAPS</span><b data-live="flaps">' + esc(liveText(state, 'flaps')) + '</b></div>' +
      '<div class="cdu-kv"><span>VREF</span><b data-live="vref">' + esc(liveText(state, 'vref')) + '</b></div>' +
      '<div class="cdu-kv"><span>AUTOBRAKE</span><b data-live="autobrake">' + esc(liveText(state, 'autobrake')) + '</b></div>' +
      '<div class="cdu-hint">VREF is computed from landing weight and flaps 30 / 40.</div>';
  }

  function renderApproachRef(state) {
    const readOnly = state.mode === 'monitor';
    if (readOnly) {
      return '' +
        '<div class="cdu-page-title">APPROACH REF</div>' +
        '<div class="cdu-kv"><span>FLAPS</span><b data-live="flaps">' + esc(liveText(state, 'flaps')) + '</b></div>' +
        '<div class="cdu-kv"><span>VREF</span><b data-live="vref">' + esc(liveText(state, 'vref')) + '</b></div>' +
        '<div class="cdu-kv"><span>AUTOBRAKE</span><b data-live="autobrake">' + esc(liveText(state, 'autobrake')) + '</b></div>' +
        '<div class="cdu-kv"><span>LANDING WEIGHT</span><b data-live="weightKg">' + esc(liveText(state, 'weightKg')) + '</b></div>' +
        '<div class="cdu-hint">READ ONLY · LIVE FLIGHT REFERENCES</div>';
    }
    return '' +
      '<div class="cdu-page-title">APPROACH REF</div>' +
      '<div class="cdu-form two">' +
        '<label class="cdu-field"><span>FLAPS</span>' +
          '<select class="cdu-select" data-cdu="flaps" aria-label="Landing flaps">' +
            optionsHtml(FLAP_VALUES.map((v) => ({ value: String(v), label: String(v) })), String(state.flaps), null) +
          '</select></label>' +
        '<label class="cdu-field"><span>AUTOBRAKE</span>' +
          '<select class="cdu-select" data-cdu="autobrake" aria-label="Autobrake">' +
            optionsHtml(AUTOBRAKE_VALUES.map((v) => ({ value: v, label: v })), String(state.autobrake), null) +
          '</select></label>' +
      '</div>' +
      '<div class="cdu-kv"><span>VREF</span><b data-live="vref">' + esc(liveText(state, 'vref')) + '</b></div>' +
      '<div class="cdu-kv"><span>LANDING WEIGHT</span><b data-live="weightKg">' + esc(liveText(state, 'weightKg')) + '</b></div>' +
      '<label class="cdu-check"><input type="checkbox" data-cdu="review-ref"' + (state.reviewRef ? ' checked' : '') + '><span>CONFIRM LANDING REFERENCES</span></label>';
  }

  function renderDepArr(state) {
    const runways = runwayOptions();
    const variants = variantOptions();
    const selected = state.selected;
    const transList = selected.runway && selected.variant ? transitionsFor(selected.runway, selected.variant) : [];
    const transDisabled = !(selected.runway && selected.variant);
    const transPlaceholder = transDisabled ? 'SELECT RUNWAY + PROC' : (transList.length ? 'SELECT TRANSITION' : 'NO TRANSITIONS');

    let routeBox = '';
    if (state.route) {
      const pts = state.workLegs.filter((e) => e.type === 'leg').map((e) => e.leg);
      const first = pts[0];
      const last = pts[pts.length - 1];
      routeBox = '' +
        '<div class="cdu-route-box">' +
          '<div class="cdu-kv"><span>TRANSITION</span><b>' + esc(state.route.transName) + '</b></div>' +
          '<div class="cdu-kv"><span>LEGS</span><b>' + pts.length + '</b></div>' +
          '<div class="cdu-kv"><span>ROUTE</span><b>' + esc(first ? first.name : '---') + ' &rarr; ' + esc(last ? last.name : '---') + '</b></div>' +
        '</div>';
    } else if (selected.runway && selected.variant && selected.transition) {
      routeBox = '<div class="cdu-empty">ROUTE DATA UNAVAILABLE</div>';
    } else {
      routeBox = '<div class="cdu-empty">NO ROUTE LOADED<br>SELECT RUNWAY, PROCEDURE AND TRANSITION</div>';
    }

    return '' +
      '<div class="cdu-page-title">DEP ARR</div>' +
      '<div class="cdu-form">' +
        '<label class="cdu-field"><span>RUNWAY</span>' +
          '<select class="cdu-select" data-cdu="runway" aria-label="Runway">' +
            optionsHtml(runways, selected.runway, 'SELECT RUNWAY') +
          '</select></label>' +
        '<label class="cdu-field"><span>PROCEDURE</span>' +
          '<select class="cdu-select" data-cdu="procedure" aria-label="Approach procedure">' +
            optionsHtml(variants, selected.variant, 'SELECT PROCEDURE') +
          '</select></label>' +
        '<label class="cdu-field"><span>TRANSITION</span>' +
          '<select class="cdu-select" data-cdu="transition" aria-label="Transition"' + (transDisabled ? ' disabled' : '') + '>' +
            optionsHtml(transList, selected.transition, transPlaceholder) +
          '</select></label>' +
      '</div>' +
      routeBox +
      '<div class="cdu-hint">Route selections are blank until chosen here. Use MOD on LEGS to edit, ERASE to clear the route.</div>';
  }

  function legRowHtml(leg, index, state, editMode) {
    const role = roleOf(leg, index);
    const deleteBtn = state.mode === 'mount' && editMode && !leg.runway
      ? '<button type="button" class="cdu-mini danger" data-action="del-leg" data-index="' + index + '" aria-label="Delete ' + esc(leg.name) + '">DEL</button>'
      : '';
    return '' +
      '<div class="cdu-leg' + (leg.runway ? ' is-rwy' : '') + '" role="listitem" data-fix="' + esc(leg.name) + '">' +
        '<div class="cdu-leg-top">' +
          '<span class="cdu-leg-name">' + esc(dash(leg.name || leg.id)) + '</span>' +
          (role ? '<span class="cdu-role role-' + role.toLowerCase() + '">' + esc(role) + '</span>' : '') +
          '<span class="cdu-leg-constraint" data-alt-ft="' + (leg.chartAltFt != null ? esc(leg.chartAltFt) : '') + '" data-alt-rule="' + esc(leg.chartAltRule || '') + '">' + esc(constraintText(leg)) + '</span>' +
        '</div>' +
        '<div class="cdu-leg-bottom">' +
          '<span class="cdu-leg-meta">CRS ' + esc(courseText(leg.courseMag)) + ' · ' + esc(isNum(leg.distNm) ? Number(leg.distNm).toFixed(1) + ' NM' : '---') + '</span>' +
          deleteBtn +
        '</div>' +
      '</div>';
  }

  function discRowHtml(entry, index, state) {
    const removeOptions = state.removedLegs.map((removed) => ({
      value: String(removed.uid),
      label: dash(removed.leg.name) + (isNum(removed.leg.distNm) ? ' · ' + Number(removed.leg.distNm).toFixed(1) + ' NM' : '')
    }));
    const controls = state.mode === 'mount'
      ? '<div class="cdu-disc-controls">' +
          '<select class="cdu-select cdu-disc-select" data-cdu="disc-fix" data-index="' + index + '" aria-label="Resolve discontinuity to fix">' +
            optionsHtml(removeOptions, entry.select || '', 'LINK FIX') +
          '</select>' +
          '<button type="button" class="cdu-mini go" data-action="resolve-disc" data-index="' + index + '">RESOLVE</button>' +
          '<button type="button" class="cdu-mini danger" data-action="del-disc" data-index="' + index + '">DELETE</button>' +
        '</div>'
      : '';
    return '' +
      '<div class="cdu-leg cdu-leg-disc" role="listitem" data-cdu="discontinuity">' +
        '<div class="cdu-disc-title">DISCONTINUITY</div>' +
        controls +
      '</div>';
  }

  function renderLegs(state) {
    const readOnly = state.mode === 'monitor';
    let entries;
    if (readOnly) {
      const pts = state.procedure && Array.isArray(state.procedure.routePoints) ? state.procedure.routePoints : [];
      entries = pts.map((leg) => ({ type: 'leg', leg: leg }));
    } else {
      entries = state.workLegs;
    }
    const proc = activeProcedure(state);
    if ((readOnly && !entries.length) || (!readOnly && !state.route)) {
      return '<div class="cdu-page-title">LEGS</div><div class="cdu-empty">NO ACTIVE ROUTE<br>SELECT RUNWAY / PROCEDURE / TRANSITION ON DEP ARR</div>';
    }
    const transName = readOnly
      ? ((proc && proc.transitionName) || assignmentSelection(proc).transition || 'ROUTE')
      : state.route.transName;
    const editMode = state.mode === 'mount' && state.editMode;
    let listHtml = '';
    entries.forEach((entry, index) => {
      if (entry.type === 'disc') {
        listHtml += discRowHtml(entry, index, state);
      } else {
        listHtml += legRowHtml(entry.leg, index, state, editMode);
      }
    });
    return '' +
      '<div class="cdu-page-title">LEGS</div>' +
      '<div class="cdu-legs-head"><span>' + esc(transName) + '</span><span>' + esc(proc && isNum(proc.crs) ? 'CRS ' + courseText(proc.crs) : '') + '</span></div>' +
      (editMode
        ? '<div class="cdu-mod-bar"><span class="cdu-mod-label">MOD · LEG EDIT</span><button type="button" class="cdu-mini" data-action="insert-disc">INSERT DISCONTINUITY</button></div>'
        : '') +
      '<div class="cdu-legs" role="list">' + listHtml + '</div>' +
      (!readOnly && routeMatchesAssignment(state) ? '<label class="cdu-check"><input type="checkbox" data-cdu="review-legs"' + (state.reviewLegs ? ' checked' : '') + '><span>ROUTE AND CONSTRAINTS CHECKED</span></label>' : '') +
      (readOnly
        ? '<div class="cdu-hint">READ ONLY · ACTUAL FIXES AND PUBLISHED CONSTRAINTS</div>'
        : (editMode
          ? '<div class="cdu-hint">DEL creates a discontinuity. Choose LINK FIX then RESOLVE to close it.</div>'
          : '<div class="cdu-hint">Press MOD to edit legs or insert a discontinuity.</div>'));
  }

  function fixDetailHtml(state, fixName) {
    const legs = state.mode === 'monitor'
      ? (state.procedure && Array.isArray(state.procedure.routePoints) ? state.procedure.routePoints : [])
      : state.workLegs.filter((e) => e.type === 'leg').map((e) => e.leg);
    const leg = legs.find((l) => l && String(l.name) === String(fixName));
    if (!leg) {
      return '<div class="cdu-empty">FIX REFERENCE ' + esc(fixName || '---') + '</div>';
    }
    return '' +
      '<div class="cdu-kv"><span>FIX</span><b>' + esc(leg.name) + '</b></div>' +
      '<div class="cdu-kv"><span>COURSE</span><b>' + esc(courseText(leg.courseMag)) + '</b></div>' +
      '<div class="cdu-kv"><span>LEG DIST</span><b>' + esc(isNum(leg.distNm) ? Number(leg.distNm).toFixed(1) + ' NM' : '---') + '</b></div>' +
      '<div class="cdu-kv"><span>CONSTRAINT</span><b>' + esc(constraintText(leg)) + '</b></div>' +
      '<div class="cdu-kv"><span>PROFILE ALT</span><b>' + esc(formatAlt(leg.altFt)) + '</b></div>' +
      '<div class="cdu-kv"><span>ROLE</span><b>' + esc(roleOf(leg, legs.indexOf(leg)) || 'FIX') + '</b></div>';
  }

  function currentFixName(state) {
    if (state.mode === 'monitor') {
      const f = state.flight || {};
      return f.fix != null && f.fix !== '' ? String(f.fix) : state.fix;
    }
    return state.fix;
  }

  function renderFix(state) {
    const readOnly = state.mode === 'monitor';
    const proc = activeProcedure(state);
    if (!readOnly && !state.route) {
      return '<div class="cdu-page-title">FIX</div><div class="cdu-empty">NO ACTIVE ROUTE<br>LOAD A ROUTE ON DEP ARR TO SELECT A FIX REFERENCE</div>';
    }
    const fixes = routeFixNames(state);
    const selected = state.fix;
    const activeFix = currentFixName(state);
    return '' +
      '<div class="cdu-page-title">FIX REFERENCE</div>' +
      (readOnly
        ? '<div class="cdu-kv"><span>ACTIVE FIX REF</span><b data-live="fix">' + esc(liveText(state, 'fix')) + '</b></div>'
        : '<div class="cdu-form"><label class="cdu-field"><span>REFERENCE FIX</span>' +
            '<select class="cdu-select" data-cdu="fix" aria-label="Fix reference">' +
              optionsHtml(fixes.map((n) => ({ value: n, label: n })), selected, 'SELECT FIX') +
            '</select></label></div>') +
      '<div class="cdu-route-box" data-fix-detail>' + fixDetailHtml(state, activeFix) + '</div>' +
      '<div class="cdu-hint">' + (readOnly ? 'READ ONLY · LIVE FIX REFERENCE' : 'Selected fix anchors progress and briefing reference.') + '</div>';
  }

  function plannedNext(state) {
    const pts = state.route ? state.route.points : [];
    if (!pts.length) return { wp: '---', dist: '---', alt: '---' };
    const first = pts[0];
    const next = pts[1];
    return {
      wp: first.name || '---',
      dist: next && isNum(next.distNm) ? formatDist(next.distNm) : '---',
      alt: first.altFt != null && isNum(first.altFt) ? formatAlt(first.altFt) : (first.chartAltFt != null ? constraintText(first) : '---')
    };
  }

  function progressStat(state, key, label, attrName) {
    const attr = (state.mode === 'monitor' ? 'data-live' : 'data-progress') + '="' + key + '"';
    let value;
    let cls = 'cdu-stat';
    if (state.mode === 'monitor') {
      value = liveText(state, key);
      if (key === 'anp' && anpExceeded(state)) cls += ' warn';
    } else if (key === 'wp' || key === 'dist' || key === 'alt') {
      value = plannedNext(state)[key];
    } else if (key === 'ias' || key === 'anp') {
      value = '---';
    } else {
      value = liveText(state, key);
    }
    return '<div class="' + cls + '"><span class="cdu-stat-label">' + esc(label) + '</span><b class="cdu-stat-val" ' + attr + '>' + esc(value) + '</b></div>';
  }

  function renderProgress(state) {
    return '' +
      '<div class="cdu-page-title">PROGRESS</div>' +
      '<div class="cdu-progress">' +
        progressStat(state, 'wp', 'NEXT WPT') +
        progressStat(state, 'dist', 'DIST') +
        progressStat(state, 'alt', 'ALT') +
        progressStat(state, 'ias', 'IAS') +
        progressStat(state, 'anp', 'ANP') +
        progressStat(state, 'fix', 'FIX REF') +
        progressStat(state, 'weightKg', 'WEIGHT') +
        progressStat(state, 'flaps', 'FLAPS') +
        progressStat(state, 'vref', 'VREF') +
        progressStat(state, 'autobrake', 'AUTOBRAKE') +
      '</div>' +
      '<div class="cdu-hint">' + (state.mode === 'monitor'
        ? 'LIVE · READ ONLY INFLIGHT PROGRESS'
        : 'PREFLIGHT ROUTE PROGRESS · INFLIGHT VALUES UPDATE IN MONITOR MODE') + '</div>';
  }

  function renderHold(state) {
    const proc = activeProcedure(state) || state.assignment || {};
    const rw = proc.runway || {};
    const missedFix = dash(rw.missedFix || (state.assignment && state.assignment.runway && state.assignment.runway.missedFix) || '—');
    const missed = proc.missed || (state.assignment && state.assignment.missed) || 'Climb 3000 ft to join the EHOJI hold.';
    return '' +
      '<div class="cdu-page-title">HOLD REVIEW</div>' +
      '<div class="cdu-hold-card">' +
        '<div class="cdu-hold-name">HOLD ' + HOLD_FIX + '</div>' +
        '<div class="cdu-kv"><span>HOLD FIX</span><b>' + HOLD_FIX + '</b></div>' +
        '<div class="cdu-kv"><span>INBOUND</span><b>032° MAG</b></div>' +
        '<div class="cdu-kv"><span>OUTBOUND</span><b>212° MAG</b></div>' +
        '<div class="cdu-kv"><span>TURNS</span><b>LEFT · EHEH STAR 1</b></div>' +
        '<div class="cdu-kv"><span>MIN ALTITUDE</span><b>3000 FT</b></div>' +
        '<div class="cdu-kv"><span>LEG</span><b>1 MIN / 2.8 NM</b></div>' +
        '<div class="cdu-kv"><span>MISSED FIX</span><b>' + esc(missedFix) + ' &rarr; ' + HOLD_FIX + '</b></div>' +
      '</div>' +
      '<div class="cdu-text"><b>MISSED APPROACH</b><br>' + esc(missed) + '</div>' +
      (state.mode === 'mount'
        ? '<label class="cdu-check"><input type="checkbox" data-cdu="review-hold"' + (state.reviewHold ? ' checked' : '') + '><span>HOLD ' + HOLD_FIX + ' REVIEWED</span></label>'
        : '<div class="cdu-hint">READ ONLY · HOLD ' + HOLD_FIX + '</div>');
  }

  function anpInfo(state) {
    const proc = activeProcedure(state);
    const limit = rnpLimit(proc);
    if (!limit) return { hidden: true, warn: false, text: '' };
    if (state.mode !== 'monitor') {
      return { hidden: false, warn: false, text: 'RNP ' + limit.toFixed(2) + ' NM · ANP AVAILABLE IN FLIGHT' };
    }
    const anp = isNum((state.flight || {}).anp) ? Number((state.flight || {}).anp) : null;
    if (anp == null) return { hidden: false, warn: false, text: 'RNP ' + limit.toFixed(2) + ' NM' };
    const warn = anp > limit;
    return {
      hidden: false,
      warn: warn,
      text: warn ? 'ANP EXCEEDS RNP ' + limit.toFixed(2) + ' NM' : 'ANP WITHIN RNP ' + limit.toFixed(2) + ' NM'
    };
  }

  function anpExceeded(state) {
    const info = anpInfo(state);
    return !info.hidden && info.warn;
  }

  function renderNavStatus(state) {
    const proc = activeProcedure(state) || state.assignment || {};
    const nav = proc.navLabel || (proc.isRnp ? 'GNSS' + (proc.rnp ? ' · ' + proc.rnp : '') : [proc.kindLabel, proc.freq, proc.ident].filter(Boolean).join(' ')) || '—';
    const rnp = proc.rnpNm != null && isNum(proc.rnpNm)
      ? 'RNP ' + Number(proc.rnpNm).toFixed(2) + ' NM'
      : (proc.rnp ? String(proc.rnp) : '—');
    const step = proc.stepFix ? dash(proc.stepFix) + (proc.stepAltFt != null ? ' · ' + formatAlt(proc.stepAltFt) : '') : '—';
    const gps = proc.gpsUpdate === true ? 'ON' : (proc.isRnp ? 'OFF' : 'N/A');
    const info = anpInfo(state);
    const wx = proc.weather && proc.weather.label ? proc.weather.label : (proc.qnh != null ? 'QNH ' + proc.qnh + ' hPa' : '—');
    return '' +
      '<div class="cdu-page-title">NAV STATUS</div>' +
      '<div class="cdu-kv"><span>NAV SOURCE</span><b>' + esc(nav) + '</b></div>' +
      '<div class="cdu-kv"><span>IDENT / FREQ</span><b>' + esc(dash(proc.ident)) + ' / ' + esc(proc.freq != null ? proc.freq + ' MHz' : '—') + '</b></div>' +
      '<div class="cdu-kv"><span>COURSE</span><b>' + esc(isNum(proc.crs) ? courseText(proc.crs) + ' MAG' : '—') + '</b></div>' +
      '<div class="cdu-kv"><span>FAF</span><b>' + esc(dash(proc.fafName || proc.faf)) + '</b></div>' +
      '<div class="cdu-kv"><span>STEP</span><b>' + esc(step) + '</b></div>' +
      '<div class="cdu-kv"><span>RNP</span><b>' + esc(rnp) + '</b></div>' +
      '<div class="cdu-kv"><span>ANP</span><b data-live="anp"' + (anpExceeded(state) ? ' class="warn"' : '') + '>' + esc(liveText(state, 'anp')) + '</b></div>' +
      '<div class="cdu-kv"><span>GPS UPDATE</span><b>' + esc(gps) + '</b></div>' +
      '<div class="cdu-kv"><span>QNH / WX</span><b>' + esc(wx) + '</b></div>' +
      '<div class="cdu-warn' + (info.warn ? ' alert' : '') + '" data-cdu="anp-warning"' + (info.hidden ? ' hidden' : '') + '>' + esc(info.text) + '</div>' +
      '<div class="cdu-hint">' + (state.mode === 'monitor' ? 'LIVE · READ ONLY NAVIGATION STATUS' : 'PREFLIGHT NAVIGATION STATUS') + '</div>';
  }

  function renderBrief(state) {
    const readOnly = state.mode === 'monitor';
    const proc = activeProcedure(state);
    if (!readOnly && !state.route) {
      return '<div class="cdu-page-title">APPROACH BRIEFING</div><div class="cdu-empty">NO ACTIVE ROUTE<br>LOAD A ROUTE ON DEP ARR TO REVIEW MINIMA AND MISSED APPROACH</div>';
    }
    const a = proc || {};
    const label = a.decisionLabel || (a.isIls || a.rnp === 'LNAV/VNAV' ? 'DA' : 'MDA');
    const decision = a.decisionAltFt != null && isNum(a.decisionAltFt) ? label + ' ' + Math.round(Number(a.decisionAltFt)) + ' FT' : label + ' —';
    const oca = a.ocaFt != null ? formatAlt(a.ocaFt) + (a.ochFt != null ? ' / ' + formatAlt(a.ochFt) + ' OCH' : '') : '—';
    const rnp = a.rnp
      ? String(a.rnp) + (a.rnpNm != null && isNum(a.rnpNm) ? ' · RNP ' + Number(a.rnpNm).toFixed(2) + ' NM' : '')
      : '—';
    const crsFaf = (isNum(a.crs) ? courseText(a.crs) + ' MAG' : '—') + ' / ' + dash(a.fafName || a.faf);
    const step = a.stepFix ? dash(a.stepFix) + (a.stepAltFt != null ? ' · ' + formatAlt(a.stepAltFt) : '') : '—';
    const wx = a.weather && a.weather.label ? a.weather.label : (a.qnh != null ? 'QNH ' + a.qnh + ' hPa' : '—');
    const missed = a.missed || '—';
    const plateUrl = a.officialPdf || (state.assignment && state.assignment.officialPdf) || '';
    const title = [a.title, a.transitionName].filter(Boolean).join(' · ') ||
      [state.selected.variant ? variantLabel(state.selected.variant) : '', state.selected.runway ? 'RWY ' + state.selected.runway : '', state.selected.transition].filter(Boolean).join(' · ') || 'APPROACH';
    const minTemp = a.minTempC != null && isNum(a.minTempC) ? String(a.minTempC) + ' °C' : '';
    return '' +
      '<div class="cdu-page-title">APPROACH BRIEFING</div>' +
      '<div class="cdu-brief-title">' + esc(title) + '</div>' +
      '<div class="cdu-brief-block">' +
        '<div class="cdu-brief-h">MINIMA</div>' +
        '<div class="cdu-kv"><span>' + esc(label) + '</span><b>' + esc(decision) + '</b></div>' +
        '<div class="cdu-kv"><span>OCA / OCH</span><b>' + esc(oca) + '</b></div>' +
        '<div class="cdu-kv"><span>NAV / RNP</span><b>' + esc(rnp) + '</b></div>' +
        (minTemp ? '<div class="cdu-kv"><span>BARO-VNAV MIN TEMP</span><b>' + esc(minTemp) + '</b></div>' : '') +
        '<div class="cdu-kv"><span>COURSE / FAF</span><b>' + esc(crsFaf) + '</b></div>' +
        '<div class="cdu-kv"><span>STEP</span><b>' + esc(step) + '</b></div>' +
        '<div class="cdu-kv"><span>QNH / WEATHER</span><b>' + esc(wx) + '</b></div>' +
      '</div>' +
      '<div class="cdu-brief-block">' +
        '<div class="cdu-brief-h">MISSED APPROACH</div>' +
        '<div class="cdu-text">' + esc(missed) + '</div>' +
      '</div>' +
      '<div class="cdu-plate-row">' +
        (plateUrl
          ? '<a class="cdu-plate-link" data-cdu="plate-link" href="' + esc(plateUrl) + '" target="_blank" rel="noopener">OPEN APPROACH PLATE (PDF) ↗</a><span class="cdu-plate-file">' + esc(plateUrl) + '</span>'
          : '<span class="cdu-hint">NO PLATE LINK</span>') +
      '</div>' +
      (readOnly
        ? '<div class="cdu-hint">READ ONLY · APPROACH BRIEFING</div>'
        : '<div class="cdu-checks">' +
            '<label class="cdu-check"><input type="checkbox" data-cdu="review-minima"' + (state.reviewMinima ? ' checked' : '') + '><span>MINIMA REVIEWED</span></label>' +
            '<label class="cdu-check"><input type="checkbox" data-cdu="review-missed"' + (state.reviewMissed ? ' checked' : '') + '><span>MISSED APPROACH REVIEWED</span></label>' +
          '</div>' +
          '<div class="cdu-hint">Minima, missed approach and HOLD ' + HOLD_FIX + ' reviews are required before EXEC.</div>');
  }

  function renderPage(state) {
    switch (state.page) {
      case 'init-ref': return renderInitRef(state);
      case 'approach-ref': return renderApproachRef(state);
      case 'dep-arr': return state.mode === 'mount' ? renderDepArr(state) : renderProgress(state);
      case 'legs': return renderLegs(state);
      case 'fix': return renderFix(state);
      case 'progress': return renderProgress(state);
      case 'hold': return renderHold(state);
      case 'nav-status': return renderNavStatus(state);
      case 'brief': return renderBrief(state);
      default: return renderProgress(state);
    }
  }

  function render(state) {
    if (state.destroyed || !state.root) return;
    const pages = state.mode === 'monitor' ? MONITOR_PAGES : MOUNT_PAGES;
    const current = pages.some((p) => p.key === state.page) ? state.page : pages[0].key;
    state.page = current;
    const title = PAGE_TITLES[current] || current;
    const readOnly = state.mode === 'monitor';
    const html = '' +
      '<div class="cdu-bezel">' +
        '<div class="cdu-head">' +
          '<div><span class="cdu-brand">EHEH ARRIVAL CDU</span><span class="cdu-sub">' + (readOnly ? 'IN FLIGHT · READ ONLY' : 'PREFLIGHT · OFFLINE') + '</span></div>' +
          '<span class="cdu-badge' + (readOnly ? ' live' : '') + '">' + (readOnly ? 'MONITOR' : 'CDU') + '</span>' +
        '</div>' +
        renderSummary(state) +
        '<div class="cdu-screen">' +
          '<div class="cdu-screen-title"><span>' + esc(title) + '</span><span class="cdu-page-ind">' + esc(current) + '</span></div>' +
          '<div class="cdu-page">' + renderPage(state) + '</div>' +
          '<div class="cdu-msg ' + esc(state.messageKind) + '" data-cdu="status" role="status" aria-live="polite">' + esc(state.message) + '</div>' +
        '</div>' +
        '<nav class="cdu-tabs" aria-label="CDU pages">' +
          pages.map((p) => '<button type="button" class="cdu-tab' + (state.page === p.key ? ' active' : '') + '" data-page="' + p.key + '" aria-pressed="' + (state.page === p.key ? 'true' : 'false') + '">' + esc(p.label) + '</button>').join('') +
        '</nav>' +
        (readOnly
          ? '<div class="cdu-readonly">READ ONLY · LIVE DATA FROM FLIGHT</div>'
          : renderActions(state)) +
      '</div>';
    state.root.innerHTML = html;
    if (readOnly) updateLiveDom(state);
  }

  function updateExecButton(state) {
    if (!state.root) return;
    const btn = state.root.querySelector('[data-action="exec"]');
    if (!btn) return;
    const ready = readiness(state);
    btn.classList.toggle('armed', ready.ok);
    btn.setAttribute('data-ready', ready.ok ? 'true' : 'false');
    btn.title = ready.text;
  }

  function updateAnpWarning(state) {
    if (!state.root) return;
    const el = state.root.querySelector('[data-cdu="anp-warning"]');
    if (!el) return;
    const info = anpInfo(state);
    el.hidden = info.hidden;
    el.textContent = info.text;
    el.classList.toggle('alert', info.warn);
  }

  function refreshMountDerived(state) {
    if (state.mode !== 'mount' || !state.root) return;
    state.root.querySelectorAll('[data-live]').forEach((el) => {
      const key = el.getAttribute('data-live');
      el.textContent = liveText(state, key);
    });
    const err = state.root.querySelector('[data-cdu="weight-error"]');
    if (err) {
      const valid = isWeightValid(state);
      err.hidden = valid;
      err.textContent = valid ? '' : 'OUT OF RANGE 55000–75000 KG';
    }
    const status = state.root.querySelector('[data-cdu="status"]');
    if (status) {
      status.textContent = state.message;
      status.className = 'cdu-msg ' + state.messageKind;
    }
    updateExecButton(state);
  }

  function updateLiveDom(state) {
    if (!state.root || state.destroyed) return;
    state.root.querySelectorAll('[data-live]').forEach((el) => {
      const key = el.getAttribute('data-live');
      el.textContent = liveText(state, key);
      if (key === 'anp') el.classList.toggle('warn', anpExceeded(state));
    });
    const detail = state.root.querySelector('[data-fix-detail]');
    if (detail) detail.innerHTML = fixDetailHtml(state, currentFixName(state));
    updateAnpWarning(state);
  }

  function handleClick(state, event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const tab = target.closest('[data-page]');
    if (tab && state.root.contains(tab)) {
      event.preventDefault();
      const pages = state.mode === 'monitor' ? MONITOR_PAGES : MOUNT_PAGES;
      const key = tab.getAttribute('data-page');
      if (pages.some((p) => p.key === key)) {
        state.page = key;
        render(state);
      }
      return;
    }
    const btn = target.closest('[data-action]');
    if (!btn || !state.root.contains(btn)) return;
    event.preventDefault();
    const action = btn.getAttribute('data-action');

    if (action === 'mod') {
      if (!state.route) {
        state.message = 'NO ROUTE TO MODIFY';
        state.messageKind = 'error';
        render(state);
        return;
      }
      state.editMode = !state.editMode;
      state.page = 'legs';
      state.message = state.editMode ? 'MOD · EDIT LEGS OR INSERT DISCONTINUITY' : 'MOD CANCELLED';
      state.messageKind = state.editMode ? 'info' : 'ok';
      render(state);
      return;
    }

    if (action === 'erase') {
      state.selected = { runway: '', variant: '', transition: '' };
      state.route = null;
      state.workLegs = [];
      state.removedLegs = [];
      state.editMode = false;
      state.modified = false;
      state.executed = false;
      state.fix = '';
      resetConfirmations(state);
      state.page = 'dep-arr';
      state.message = 'ROUTE ERASED';
      state.messageKind = 'ok';
      render(state);
      return;
    }

    if (action === 'exec') {
      const check = readiness(state);
      if (!check.ok) {
        state.message = 'EXEC FAILED: ' + check.text;
        state.messageKind = 'error';
        render(state);
        return;
      }
      const payload = {
        procedure: state.assignment,
        weightKg: Number(state.weightText),
        flaps: Number(state.flaps),
        vref: currentVref(state),
        autobrake: state.autobrake,
        fix: state.fix,
        hold: HOLD_FIX
      };
      state.executed = true;
      state.editMode = false;
      state.message = 'EXECUTED · ' + (state.assignment.title || state.assignment.procedureName || 'ROUTE ACTIVE');
      state.messageKind = 'ok';
      render(state);
      try {
        state.opts.onExecute(payload);
      } catch (err) {
        if (global.console && typeof global.console.error === 'function') global.console.error('ArrivalCDU onExecute error:', err);
      }
      return;
    }

    if (action === 'insert-disc') {
      if (!state.editMode) {
        state.message = 'PRESS MOD TO EDIT LEGS';
        state.messageKind = 'error';
        render(state);
        return;
      }
      let index = state.workLegs.findIndex((entry) => entry.type === 'leg' && entry.leg.faf);
      if (index < 0) index = state.workLegs.findIndex((entry) => entry.type === 'leg' && entry.leg.runway);
      if (index < 0) index = state.workLegs.length - 1;
      if (index < 0) {
        state.message = 'NO LEG AVAILABLE';
        state.messageKind = 'error';
        render(state);
        return;
      }
      const entry = state.workLegs[index];
      if (entry.type !== 'leg') {
        state.message = 'SELECT ANOTHER POSITION TO INSERT DISCONTINUITY';
        state.messageKind = 'error';
        render(state);
        return;
      }
      state.removedLegs.push(entry);
      state.discSeq = (state.discSeq || 0) + 1;
      state.workLegs.splice(index, 1, { type: 'disc', id: state.discSeq, select: '' });
      state.modified = true;
      state.executed = false;
      resetConfirmations(state);
      state.message = 'DISCONTINUITY INSERTED · LINK FIX TO RESOLVE';
      state.messageKind = 'warn';
      render(state);
      return;
    }

    if (action === 'del-leg') {
      if (!state.editMode) {
        state.message = 'PRESS MOD TO EDIT LEGS';
        state.messageKind = 'error';
        render(state);
        return;
      }
      const index = Number(btn.getAttribute('data-index'));
      const entry = state.workLegs[index];
      if (!entry || entry.type !== 'leg') return;
      if (entry.leg.runway) {
        state.message = 'THRESHOLD LEG CANNOT BE DELETED';
        state.messageKind = 'error';
        render(state);
        return;
      }
      state.removedLegs.push(entry);
      state.discSeq = (state.discSeq || 0) + 1;
      state.workLegs.splice(index, 1, { type: 'disc', id: state.discSeq, select: '' });
      state.modified = true;
      state.executed = false;
      resetConfirmations(state);
      state.message = 'DISCONTINUITY CREATED · RESOLVE TO LINK FIX';
      state.messageKind = 'warn';
      render(state);
      return;
    }

    if (action === 'resolve-disc') {
      const index = Number(btn.getAttribute('data-index'));
      const entry = state.workLegs[index];
      if (!entry || entry.type !== 'disc') return;
      if (entry.select === '' || entry.select == null) {
        state.message = 'SELECT LINK FIX TO RESOLVE DISCONTINUITY';
        state.messageKind = 'error';
        render(state);
        return;
      }
      const ri = state.removedLegs.findIndex((r) => String(r.uid) === String(entry.select));
      const removed = ri >= 0 ? state.removedLegs[ri] : null;
      if (!removed || !removed.leg) {
        state.message = 'LINK FIX UNAVAILABLE';
        state.messageKind = 'error';
        render(state);
        return;
      }
      state.removedLegs.splice(ri, 1);
      state.workLegs.splice(index, 1, removed);
      state.executed = false;
      state.modified = true;
      resetConfirmations(state);
      const validFixes = routeFixNames(state);
      if (validFixes.indexOf(state.fix) < 0) state.fix = pickDefaultFix(state.workLegs.filter((e) => e.type === 'leg').map((e) => e.leg));
      state.message = 'DISCONTINUITY RESOLVED · ' + removed.leg.name;
      state.messageKind = 'ok';
      render(state);
      return;
    }

    if (action === 'del-disc') {
      const index = Number(btn.getAttribute('data-index'));
      const entry = state.workLegs[index];
      if (!entry || entry.type !== 'disc') return;
      state.workLegs.splice(index, 1);
      state.executed = false;
      state.modified = true;
      resetConfirmations(state);
      state.message = 'DISCONTINUITY DELETED · ROUTE MODIFIED';
      state.messageKind = 'warn';
      render(state);
    }
  }

  function handleInput(state, event) {
    const el = event.target;
    if (!el || typeof el.getAttribute !== 'function') return;
    if (el.getAttribute('data-cdu') !== 'weight') return;
    setWeightText(state, el.value);
    refreshMountDerived(state);
  }

  function setWeightText(state, text) {
    if (state.weightText !== text) state.reviewRef = false;
    state.weightText = String(text == null ? '' : text);
    const n = Number(String(state.weightText).trim());
    state.weightKg = String(state.weightText).trim() === '' ? NaN : n;
    state.executed = false;
    if (!isWeightValid(state)) {
      state.message = 'WEIGHT OUT OF RANGE 55000-75000 KG';
      state.messageKind = 'error';
    } else if (String(state.message).indexOf('WEIGHT') === 0) {
      state.message = 'WEIGHT ' + Math.round(Number(state.weightText)) + ' KG';
      state.messageKind = 'info';
    }
  }

  function handleChange(state, event) {
    const el = event.target;
    if (!el || typeof el.getAttribute !== 'function') return;
    const key = el.getAttribute('data-cdu');
    if (!key) return;

    if (key === 'runway') {
      state.selected.runway = el.value;
      state.selected.transition = '';
      loadRouteFromSelection(state);
      state.page = 'dep-arr';
      render(state);
      return;
    }
    if (key === 'procedure') {
      state.selected.variant = el.value;
      state.selected.transition = '';
      loadRouteFromSelection(state);
      state.page = 'dep-arr';
      render(state);
      return;
    }
    if (key === 'transition') {
      state.selected.transition = el.value;
      loadRouteFromSelection(state);
      state.page = 'dep-arr';
      render(state);
      return;
    }
    if (key === 'weight') {
      setWeightText(state, el.value);
      refreshMountDerived(state);
      return;
    }
    if (key === 'flaps') {
      state.reviewRef = false;
      state.flaps = Number(el.value);
      state.executed = false;
      state.message = 'FLAPS ' + state.flaps + ' · VREF ' + formatVref(currentVref(state));
      state.messageKind = 'info';
      render(state);
      return;
    }
    if (key === 'autobrake') {
      state.reviewRef = false;
      state.autobrake = el.value;
      state.executed = false;
      state.message = 'AUTOBRAKE ' + state.autobrake;
      state.messageKind = 'info';
      render(state);
      return;
    }
    if (key === 'fix') {
      state.fix = el.value;
      state.executed = false;
      state.message = state.fix ? 'FIX REFERENCE ' + state.fix : 'SELECT FIX REFERENCE';
      state.messageKind = state.fix ? 'info' : 'error';
      render(state);
      return;
    }
    if (key.startsWith('review-')) {
      if (key === 'review-ref') state.reviewRef = el.checked;
      if (key === 'review-legs') state.reviewLegs = el.checked;
      if (key === 'review-minima') state.reviewMinima = !!el.checked;
      if (key === 'review-missed') state.reviewMissed = !!el.checked;
      if (key === 'review-hold') state.reviewHold = !!el.checked;
      state.executed = false;
      const ready = readiness(state);
      state.message = ready.text;
      state.messageKind = ready.ok ? 'ok' : 'info';
      render(state);
      return;
    }
    if (key === 'disc-fix') {
      const index = Number(el.getAttribute('data-index'));
      const entry = state.workLegs[index];
      if (entry && entry.type === 'disc') {
        entry.select = el.value;
        render(state);
      }
    }
  }

  function readFlight(state) {
    if (typeof state.getFlight !== 'function') return {};
    try {
      const f = state.getFlight();
      return f && typeof f === 'object' ? f : {};
    } catch (err) {
      return state.flight || {};
    }
  }

  function tick(state) {
    if (state.destroyed) return;
    if (state.root && !state.root.isConnected) {
      destroy(state);
      return;
    }
    state.flight = readFlight(state);
    updateLiveDom(state);
  }

  function destroy(state) {
    if (state.destroyed) return;
    state.destroyed = true;
    if (state.timer != null) {
      global.clearInterval(state.timer);
      state.timer = null;
    }
    if (state.root) {
      if (state.root.parentNode) state.root.parentNode.removeChild(state.root);
      state.root = null;
    }
    if (INSTANCES.get(state.element) === state) INSTANCES.delete(state.element);
  }

  function createState(element, mode, opts) {
    const proc = mode === 'monitor' ? (opts.procedure || null) : null;
    const state = {
      element: element,
      mode: mode,
      opts: opts,
      assignment: mode === 'monitor' ? proc : (opts.assignment || null),
      procedure: proc,
      selected: { runway: '', variant: '', transition: '' },
      route: null,
      workLegs: [],
      removedLegs: [],
      discSeq: 0,
      uidSeq: 0,
      editMode: false,
      modified: false,
      weightText: String(DEFAULT_WEIGHT),
      weightKg: DEFAULT_WEIGHT,
      flaps: 30,
      autobrake: '3',
      fix: '',
      reviewMinima: false,
      reviewMissed: false,
      reviewHold: false,
      executed: false,
      page: mode === 'monitor' ? 'progress' : 'dep-arr',
      message: mode === 'monitor' ? 'LIVE FLIGHT DATA · READ ONLY' : 'SELECT RUNWAY / PROCEDURE / TRANSITION',
      messageKind: 'info',
      flight: {},
      getFlight: mode === 'monitor' && typeof opts.getFlight === 'function' ? opts.getFlight : null,
      timer: null,
      destroyed: false,
      root: null
    };
    if (mode === 'monitor') {
      state.fix = pickDefaultFix(proc && proc.routePoints);
      state.flight = readFlight(state);
    }
    return state;
  }

  function setup(element, mode, opts) {
    if (!element || element.nodeType !== 1) throw new Error('ArrivalCDU: mount element required');
    const options = opts || {};
    const previous = INSTANCES.get(element);
    if (previous) destroy(previous);

    const state = createState(element, mode, options);
    const root = global.document.createElement('div');
    root.className = 'cdu ' + (mode === 'monitor' ? 'cdu-monitor' : 'cdu-mount');
    root.setAttribute('data-mode', mode);
    state.root = root;

    root.addEventListener('click', (event) => handleClick(state, event));
    root.addEventListener('change', (event) => handleChange(state, event));
    root.addEventListener('input', (event) => handleInput(state, event));

    element.replaceChildren(root);
    INSTANCES.set(element, state);
    render(state);

    if (mode === 'monitor') {
      state.timer = global.setInterval(() => tick(state), 250);
    }

    return {
      element: element,
      destroy: () => destroy(state),
      refresh: () => {
        if (mode === 'monitor') tick(state);
        else render(state);
      },
      setPage: (page) => {
        const pages = mode === 'monitor' ? MONITOR_PAGES : MOUNT_PAGES;
        if (pages.some((p) => p.key === page)) {
          state.page = page;
          render(state);
        }
      },
      getState: () => state
    };
  }

  const ArrivalCDU = {
    mount: function (element, opts) {
      return setup(element, 'mount', opts);
    },
    monitor: function (element, procedure, getFlight) {
      return setup(element, 'monitor', { procedure: procedure, getFlight: getFlight });
    }
  };

  global.ArrivalCDU = ArrivalCDU;
  if (typeof module !== 'undefined' && module.exports) module.exports = ArrivalCDU;
})(typeof window !== 'undefined' ? window : globalThis);
