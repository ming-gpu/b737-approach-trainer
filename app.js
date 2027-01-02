/* ==========================================================================
   737 MAX 8 — Approach & Landing Trainer
   Vanilla JS. No build step, no external dependencies.
   ========================================================================== */
(function () {
  'use strict';
  const query = typeof window !== 'undefined' ? window.location.search : '';
  const EXPLICIT_SETUP = /[?&](setup|atc)=1(?:&|$)/.test(query);
  const EXPLICIT_LEGACY = /[?&]legacy=1(?:&|$)/.test(query);
  const LEGACY_START = EXPLICIT_LEGACY || (!EXPLICIT_SETUP &&
    typeof navigator !== 'undefined' && navigator.webdriver);

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const pad = (n, len = 3) => String(n).padStart(len, '0');
  const roundTo = (v, step) => Math.round(v / step) * step;
  const mod = (v, m) => ((v % m) + m) % m;

  function deepCopy(obj) {
    if (typeof structuredClone === 'function') {
      try { return structuredClone(obj); } catch (err) { /* fall through */ }
    }
    return JSON.parse(JSON.stringify(obj));
  }

  function isDialogOpen() {
    return !!document.querySelector('dialog[open]');
  }

  /* ------------------------------------------------------------------------
     Scenario constants
     ------------------------------------------------------------------------ */
  // Scenario runtime: selected EHEH procedure, weather, route and runway geometry.
  // The first-open default remains the original ILS X RWY 21 / IPTAS 2F lesson.
  const TARGET_QNH = 1008; // legacy fixed lesson only; runtime uses targetQnh()
  const VAR_DEG = 3;
  const LEGACY_WEATHER = {
    qnh: 1008, windDir: 250, windSpd: 12, ceilingFt: 600, visibilityM: 3200,
    headwindKt: 9, crosswindKt: 7, visKm: '3.2',
    label: 'QNH 1008 hPa · wind 250°/12 kt MAG · ceiling 600 ft AGL · vis 3.2 km'
  };
  let ACTIVE = null;
  let domReady = false;
  let ROUTE_POINTS = [];
  let RUNWAY = null, MISSED;
  let EHO_REF = null;
  const targetQnh = () => (ACTIVE && ACTIVE.weather ? ACTIVE.weather.qnh : TARGET_QNH);
  const activeCrs = () => (ACTIVE ? ACTIVE.crs : 212);
  const activeFreq = () => (ACTIVE ? ACTIVE.freq : '109.75');
  const activeIdent = () => (ACTIVE ? ACTIVE.ident : 'EHO');
  const defaultNav2 = () => ({ active: '113.60', standby: '109.75' });
  const defaultCom = () => {
    if (window.ArrivalRadio && typeof ArrivalRadio.initialCom === 'function') return ArrivalRadio.initialCom();
    return { active: '125.750', standby: '124.530' };
  };
  const activeWindDir = () => (ACTIVE && ACTIVE.weather ? ACTIVE.weather.windDir : 250);
  function activeWindSpd(t = sim.t) {
    const w = ACTIVE.weather;
    if (!(w.gustKt > w.windSpd)) return w.windSpd;
    // Repeatable, smooth bursts with two time scales. Pause freezes this clock.
    return w.windSpd + (w.gustKt - w.windSpd) * (0.5 + 0.5 * Math.sin(t * 0.51)) ** 3 *
      (0.8 + 0.2 * Math.sin(t * 1.33));
  }

  function rebuildRouteDom() {
    if (!domReady || !dom.ndRoutePoints) return;
    const routePts = ROUTE_POINTS.map((wp) => {
      const lbl = wp.label || { dx: 8, dy: 2.5, anchor: 'start' };
      const sym = wp.runway || /^RWY/.test(wp.id)
        ? `<path d="M-4.4 -2.5 H4.4 M-4.4 2.5 H4.4 M-1.5 -2.5 V2.5 M1.5 -2.5 V2.5" fill="none" stroke="#ff4dff" stroke-width="1.0"/>`
        : `<path d="M0 -4 L1.2 -1.2 L4 0 L1.2 1.2 L0 4 L-1.2 1.2 L-4 0 L-1.2 -1.2Z" fill="#ff4dff" stroke="#ff4dff" stroke-width=".55"/>`;
      return `<g class="nd-wp" data-wp="${wp.id}">${sym}<text class="nd-wp-label" x="${lbl.dx}" y="${lbl.dy}" text-anchor="${lbl.anchor}" fill="#ff4dff" font-size="7.2" font-weight="700" stroke="#000000" stroke-width="1.25" paint-order="stroke">${wp.name}</text></g>`;
    }).join('');
    dom.ndRoutePoints.innerHTML = routePts;
    dom.wpGroups = {};
    $$('.nd-wp', dom.ndRoutePoints).forEach((g) => { dom.wpGroups[g.dataset.wp] = g; });
  }

  function installScenario(p) {
    ACTIVE = p;
    ROUTE_POINTS = p.routePoints;
    const thr = p.runwayTHR;
    RUNWAY = Runway.createGeometry({
      thr,
      inboundTrueDeg: p.crs + VAR_DEG,
      varDeg: VAR_DEG,
      thrElevFt: p.thrElevFt,
      endElevFt: p.endElevFt,
      ldaM: p.ldaM,
      widthM: p.widthM,
      displacedM: p.displacedM,
      rdhFt: p.rdhFt,
      gsDeg: p.gsDeg,
      ehoDmeAtThrNm: p.dmeAtThrNm,
      locHalfAngleDeg: p.locHalfAngleDeg,
      locHalfWidthFt: p.locHalfWidthFt
    });
    MISSED = MissedApproach.build(p, RUNWAY);
    EHO_REF = RUNWAY.fromRunway(p.dmeAtThrNm, 0);
    rebuildRouteDom();
    if (typeof refreshApproachText === 'function') refreshApproachText();
  }

  // Only the route changes on EXEC. An active common leg keeps its position,
  // speed, altitude, autoflight modes and waypoint sequencing history.
  function replaceArrivalRoute(points) {
    const active = ROUTE_POINTS[sim.activeWp]?.id;
    // Keep pilot-entered speed restrictions on common waypoints when a route
    // modification or procedure switch replaces the active flight plan.
    const savedLimits = new Map();
    ROUTE_POINTS.forEach((wp) => {
      const id = String(wp.id ?? wp.name ?? '').trim().toUpperCase();
      if (!id) return;
      const saved = {};
      let any = false;
      if (wp.speedKt != null && Number.isFinite(Number(wp.speedKt))) {
        saved.speedKt = Number(wp.speedKt);
        saved.speedRule = wp.speedRule || 'at';
        any = true;
      }
      if (wp.pilotAltFt != null && Number.isFinite(Number(wp.pilotAltFt))) {
        saved.pilotAltFt = Number(wp.pilotAltFt);
        saved.pilotAltRule = wp.pilotAltRule || 'at';
        any = true;
      }
      if (wp.altDeleted) { saved.altDeleted = true; any = true; }
      if (any) savedLimits.set(id, saved);
    });
    points.forEach((wp) => {
      const saved = savedLimits.get(String(wp.id ?? wp.name ?? '').trim().toUpperCase());
      if (!saved) return;
      if (saved.speedKt != null) {
        wp.speedKt = saved.speedKt;
        wp.speedRule = saved.speedRule;
      }
      if (saved.pilotAltFt != null) {
        wp.pilotAltFt = saved.pilotAltFt;
        wp.pilotAltRule = saved.pilotAltRule;
      }
      if (saved.altDeleted) wp.altDeleted = true;
    });
    ROUTE_POINTS = ACTIVE.routePoints = points;
    if (points[sim.activeWp]?.id !== active) {
      let nextIdx = points.findIndex(wp => wp.id === active);
      if (nextIdx < 0) {
        // A procedure switch can replace the old transition; keep the active
        // leg at the nearest route point without moving the aircraft.
        let best = Infinity;
        nextIdx = 1;
        for (let i = 1; i < points.length; i++) {
          const d = Math.hypot(points[i].pos.x - sim.x, points[i].pos.y - sim.y);
          if (d < best) { best = d; nextIdx = i; }
        }
      }
      sim.activeWp = Math.max(1, nextIdx);
      sim.prevWpDist = null;
      sim.wpApproaching = false;
    }
    rebuildRouteDom();
    updateRouteProgress();
    updateVnavPath();
    if (ACTIVE && ACTIVE.procedural && sim && sim.radio) {
      if (sim.radio.executed && sim.radio.approachCleared) setFlightPhase(FLIGHT_PHASES.APPROACH, 'approach-executed');
      else if (!sim.radio.executed) setFlightPhase(FLIGHT_PHASES.ARRIVAL, 'route-pending');
    }
    renderAll();
  }

  function applyArrivalProcedure(selection) {
    if (!ACTIVE || !ACTIVE.arrivalConfig) return false;
    const cfg = ACTIVE.arrivalConfig;
    const sel = selection || {};
    const runwayId = cfg.runwayId || ACTIVE.runwayId;
    if (!EHEHApproaches.RUNWAYS[runwayId]) return false;
    const starDefs = (typeof ArrivalSetup !== 'undefined' && ArrivalSetup.STARS) || [];
    const starDef = starDefs.find((s) => s.id === (sel.star || cfg.starId));
    if (!starDef) return false;
    const variantId = sel.variant || cfg.variantId || ACTIVE.variant;
    let transitionId = sel.transition || cfg.transitionId || ACTIVE.transitionId;
    const list = EHEHApproaches.transitionsFor(runwayId, variantId);
    if (!Array.isArray(list) || !list.length) return false;
    const variantDef = EHEHApproaches.normalizeVariant(variantId);
    const yFamily = variantDef.family === 'Y';
    if (!yFamily) {
      if (!list.some((t) => t.id === transitionId) || !String(transitionId).startsWith(starDef.entry)) {
        const compatible = list.find((t) => String(t.id).startsWith(starDef.entry));
        if (!compatible) return false;
        transitionId = compatible.id;
      }
    } else if (!list.some((t) => t.id === transitionId)) {
      return false;
    }
    const next = EHEHApproaches.buildScenario({
      runway: runwayId, variant: variantId, transition: transitionId,
      weather: ACTIVE.weather, navFault: ACTIVE.navFault, startMode: ACTIVE.startMode
    });
    const launch = ArrivalRoute.build(next, { startNm: cfg.startNm || 18, starId: starDef.id });
    const prevVariant = ACTIVE.variant;
    const prevTransition = ACTIVE.transitionId;
    const prevIsRnp = !!ACTIVE.isRnp;
    next.plan = ACTIVE.plan;
    next.arrivalConfig = cfg;
    next.start = launch.start;
    next.startMode = ACTIVE.startMode;
    next.legacy = false;
    next.procedural = ACTIVE.procedural;
    next.random = ACTIVE.random;
    next.randomHigh = ACTIVE.randomHigh;
    next.baroStd = ACTIVE.baroStd;
    next.weather = ACTIVE.weather;
    cfg.starId = starDef.id;
    cfg.starName = starDef.name;
    cfg.entryFix = starDef.entry;
    cfg.variantId = next.variantDef.id;
    cfg.variantLabel = next.variantDef.label;
    cfg.transitionId = next.transitionId;
    cfg.transitionName = next.transitionName;
    cfg.approachLabel = `${next.variantDef.label} RWY ${next.runwayId}`;
    const activeRoutePoints = ROUTE_POINTS.slice();
    next.routePoints = activeRoutePoints;
    installScenario(next);
    if (ACTIVE.isRnp) {
      if (state.nav.anpNm == null) state.nav.anpNm = 0.05;
      state.nav.crs = activeCrs();
      if (state.efis.ndMode === 'APP') state.efis.ndMode = 'MAP';
      if (!prevIsRnp || prevVariant !== ACTIVE.variant || prevTransition !== ACTIVE.transitionId) {
        state.nav.verified = false;
      }
    } else {
      state.nav.anpNm = null;
      if (ACTIVE.hasLoc) state.nav.crs = activeCrs();
    }
    refreshApproachText();
    return true;
  }

  function inboundLabel() {
    if (!sim.radio || sim.radio.executed) return '';
    return sim.radio.starActive ? sim.radio.starName : `DCT ${ROUTE_POINTS[1].name}`;
  }

  const FLAP_VALUES = [0, 1, 2, 5, 10, 15, 25, 30, 40];
  const FLAP_LABELS = ['UP', '1', '2', '5', '10', '15', '25', '30', '40'];
  const aircraftWeightKg = () => ACTIVE.plan?.weightKg ?? 65752;
  const G0 = 9.80665;
  const SEA_LEVEL_RHO = 1.225;
  const WING_AREA_M2 = 130;
  const THRUST_COEFF_K = 171205;
  const THRUST_N1_EXP = 2.1510;
  const THRUST_RHO_EXP = 1.1452;
  const GEAR_CD0_DELTA = 0.0126;
  const GEAR_INDUCED_DELTA = 0.0047;
  const SPEEDBRAKE_CD0_DELTA = 0.0200;
  const FLIGHT_IDLE_N1 = 30;
  const APPROACH_IDLE_N1 = 45;
  const REDUCED_GA_N1 = 90;
  const FULL_GA_N1 = 95;
  const FLAP_POLAR = [
    { cd0: 0.0306, induced: 0.0348 }, { cd0: 0.0419, induced: 0.0312 },
    { cd0: 0.0458, induced: 0.0295 }, { cd0: 0.0497, induced: 0.0277 },
    { cd0: 0.0530, induced: 0.0288 }, { cd0: 0.0614, induced: 0.0261 },
    { cd0: 0.0736, induced: 0.0235 }, { cd0: 0.0893, induced: 0.0236 },
    { cd0: 0.1076, induced: 0.0284 }
  ];
  const FLAP_STEP_SECONDS = [11, 1, 2, 2, 2, 3, 2, 2];
  const FLAP_TRAVEL_STOPS = FLAP_STEP_SECONDS.reduce((acc, sec) => {
    acc.push(acc[acc.length - 1] + sec);
    return acc;
  }, [0]);
  const FLAP_TRAVEL_TOTAL = FLAP_TRAVEL_STOPS[FLAP_TRAVEL_STOPS.length - 1];
  // Single MAX autobrake detent mapping: clockwise order for scroll/keyboard,
  // pointer rotation and printed label placement (angles from north).
  const AB_DETENTS = [
    { pos: 'RTO', angle: -135 },
    { pos: 'OFF', angle: -90 },
    { pos: '1', angle: -45 },
    { pos: '2', angle: 0 },
    { pos: '3', angle: 45 },
    { pos: 'MAX', angle: 90 }
  ];
  const AB_POSITIONS = AB_DETENTS.map((d) => d.pos);
  const AB_CYCLE = AB_POSITIONS.filter((p) => p !== 'RTO');
  const START_POSITIONS = ['GRD', 'OFF', 'CONT', 'FLT'];
  const SB_POSITIONS = ['OFF', 'ARMED', 'FLT', 'UP'];
  const XPDR_POSITIONS = ['STBY', 'ALT', 'TA', 'TA/RA'];
  // Match the pressures accepted by the METAR and live weather parsers.
  const QNH_MIN = 850;
  const QNH_MAX = 1085;
  const GROUND_IDLE_N1 = 24;
  const REVERSE_STOW_KT = 60;
  const REVERSE_FULL_N1 = 76;
  const ND_CX = 123;
  const ND_CY = 226;
  const ND_RADIUS_PX = 112;
  const ND_SCALE = ND_RADIUS_PX / 10;
  const ND_RANGE_VALUES = [5, 10, 20, 40, 80, 160, 320, 640];
  const flapsLabel = (v) => (v === 0 ? 'UP' : String(v));
  const speedbrakeLabel = (v) => (v === 'ARMED' ? 'ARMED' : v === 'OFF' ? 'OFF' : v === 'UP' ? 'DEPLOYED' : 'FLIGHT DETENT');
  const speedbrakePlateLabel = (v) => (v === 'OFF' ? 'DOWN' : v === 'UP' ? 'UP' : v === 'ARMED' ? 'ARMED' : 'FLIGHT DETENT');
  const vrefFor = flaps => ArrivalPerformance.vref(aircraftWeightKg(), flaps >= 30 ? flaps : ACTIVE.plan?.flaps ?? 30);
  const targetSpeedFor = flaps => ArrivalPerformance.target(aircraftWeightKg(), flaps, ACTIVE);
  const goAroundTargetSpeed = () => maneuverSpeedFor(Math.max(15, flapDisplayValue())) + 5;
  const maneuverSpeedFor = flaps => ArrivalPerformance.vref(aircraftWeightKg(), flaps);
  const flapIndexForValue = (v) => Math.max(0, FLAP_VALUES.indexOf(Number(v)));
  const flapTravelFor = (v) => FLAP_TRAVEL_STOPS[flapIndexForValue(v)];
  function flapIndexForTravel(travel) {
    const t = clamp(travel, 0, FLAP_TRAVEL_TOTAL);
    for (let i = 0; i < FLAP_TRAVEL_STOPS.length - 1; i++) {
      const a = FLAP_TRAVEL_STOPS[i], b = FLAP_TRAVEL_STOPS[i + 1];
      if (t <= b + 1e-9) return i + (t - a) / (b - a);
    }
    return FLAP_VALUES.length - 1;
  }
  function flapSettled(s = state) {
    return Math.abs(s.flapPos - flapTravelFor(s.flaps)) < 1e-4;
  }
  function flapDisplayIndex(s = state) {
    const actual = flapIndexForTravel(s.flapPos);
    const rising = flapTravelFor(s.flaps) >= s.flapPos;
    return rising ? Math.floor(actual + 1e-6) : Math.ceil(actual - 1e-6);
  }
  function flapDisplayValue(s = state) {
    return FLAP_VALUES[clamp(flapDisplayIndex(s), 0, FLAP_VALUES.length - 1)];
  }

  /* ------------------------------------------------------------------------
     Checklist checks (single source of truth)
     ------------------------------------------------------------------------ */
  const CHECKS = {
    baro: (s) => !s.baro.captStd && !s.baro.foStd && s.baro.capt === targetQnh() && s.baro.fo === targetQnh(),
    nav: (s) => ACTIVE.isRnp ? s.nav.verified && rnpReady(s) : (s.nav.active === activeFreq() && s.nav.crs === activeCrs()),
    autobrake: (s) => s.autobrake === (ACTIVE.plan?.autobrake || '3') && !s.brakeDisarmed,
    gear: (s) => s.gear.position === 'down' && s.gear.handle === 'down',
    flaps: (s) => (ACTIVE.plan ? s.flaps === ACTIVE.plan.flaps : [30, 40].includes(s.flaps)) && flapSettled(s),
    speedbrake: (s) => s.speedbrake === 'ARMED',
    start: (s) => s.start.eng1 === 'CONT' && s.start.eng2 === 'CONT',
    lights: (s) => s.lights.left === true && s.lights.right === true,
    transponder: (s) => s.transponder === 'TA/RA',
    rwyAutobrake: (s) => !!(ACTIVE && ACTIVE.runwayId) && CHECKS.nav(s) && CHECKS.autobrake(s),
    autobrakeOff: (s) => s.autobrake === 'OFF',
    speedbrakeStowed: (s) => s.speedbrake === 'OFF' && !sim.spoilersDeployed,
    flapsUp: (s) => s.flaps === 0 && flapSettled(s),
    lightsOff: (s) => !s.lights.left && !s.lights.right
  };

  const LANDING_IDS = ['start', 'speedbrake', 'gear', 'flaps'];
  const LANDING_SIG = {
    start: (s) => s.start.eng1 + '|' + s.start.eng2,
    speedbrake: (s) => s.speedbrake,
    gear: (s) => s.gear.handle + '|' + s.gear.position,
    flaps: (s) => s.flaps + '|' + (flapSettled(s) ? 'settled' : 'moving') + '|' +
      (ACTIVE && ACTIVE.plan ? ACTIVE.plan.flaps : 'any')
  };

  /* ------------------------------------------------------------------------
     Checklist item content
     ------------------------------------------------------------------------ */
  const APPROACH_ITEMS = [
    {
      id: 'baro', control: 'baro', label: 'ALTIMETERS', expect: 'QNH 1008',
      title: 'Altimeters', focusExpect: 'QNH 1008 hPa · CAPT and linked F/O',
      instruction: 'Both altimeters start at STD. Preselect 1008 hPa by rotating or dragging the BARO knob next to CRS; the white window under STD shows the preselected QNH. At EH594 push (click) the knob to switch to QNH. The F/O altimeter follows the Captain.',
      hint: 'Rotate or drag the BARO knob, scroll over it, or focus it and use the arrow keys to preselect 1008 under STD. Then push (click) the knob to leave standard pressure and set QNH. F/O is linked.',
      done: 'Altimeters set to QNH 1008.'
    },
    {
      id: 'nav', control: 'nav', label: 'NAVIGATION RECEIVERS', expect: 'ILS 109.75 · CRS 212',
      title: 'Navigation receivers', focusExpect: 'Active 109.75 · CRS 212',
      instruction: 'Transfer 109.75 to the active NAV receiver and rotate CRS to 212. The station identifier EHO is monitored by Morse audio; there is no NAV IDENT button.',
      hint: 'Press XFER first: it swaps active 113.60 with standby 109.75. Then drag the CRS knob next to BARO to 212. Identification is automatic: the transponder IDENT switch is for ATC, not NAV.',
      done: 'NAV receivers tuned: ILS X 109.75, CRS 212.'
    },
    {
      id: 'autobrake', control: 'autobrake', label: 'AUTOBRAKE', expect: '3',
      title: 'Autobrake', focusExpect: 'Selector at 3 · AUTO BRAKE armed',
      instruction: 'Turn the autobrake selector to 3. Click the dial knob, click the 3 label, or drag and scroll on the knob.',
      hint: 'From OFF, click the knob three times or click the 3 label. Check that AUTO BRAKE DISARM stays dark.',
      done: 'Autobrake 3 selected and armed.'
    },
    {
      id: 'gear', control: 'gear', label: 'LANDING GEAR', expect: 'DOWN · three green',
      title: 'Landing gear', focusExpect: 'Lever DOWN · three green lights',
      instruction: 'Move the landing gear lever DOWN. Wait about two seconds for the gear to extend and all three green lights to illuminate.',
      hint: 'Click the wheel and drag it down, or simply click it once. Red lights mean in transit; wait for three green.',
      done: 'Landing gear down and locked — three green.'
    },
    {
      id: 'flaps', control: 'flaps', label: 'FLAPS', expect: '30 or 40',
      title: 'Flaps', focusExpect: 'Flaps 30 or 40 for landing',
      instruction: 'Move the flap lever to 30 or 40. Drag the lever along the nine-detent gate, click a detent label, or use the arrow keys on the lever. Wait for the flaps to finish travelling before the item completes.',
      hint: 'Flaps 30 is the planned setting for this approach. Click the 30 detent under the gate, or drag the flap lever right. Flap travel takes several seconds: watch the flap gauge and EIS pointer move, then settle at 30.',
      done: 'Flaps set for landing.'
    },
    {
      id: 'speedbrake', control: 'speedbrake', label: 'SPEED BRAKE', expect: 'ARMED',
      title: 'Speed brake', focusExpect: 'Lever ARMED',
      instruction: 'Move the speed brake lever one detent down from DOWN (top) to ARMED. Do not move it farther down past ARMED into FLIGHT DETENT for the approach.',
      hint: 'Drag the ivory SPD BRK grip down one detent from DOWN to ARMED, or simply click it: it snaps between DOWN and ARMED.',
      done: 'Speed brake armed.'
    },
    {
      id: 'start', control: 'start', label: 'ENGINE START SWITCHES', expect: 'CONT · both',
      title: 'Engine start switches', focusExpect: 'ENG 1 CONT · ENG 2 CONT',
      instruction: 'Move both engine start selectors from FLT to CONT. Each selector has four positions: GRD, OFF, CONT and FLT.',
      hint: 'Both selectors start in FLT. Click each one once — or drag the lever up one position — so the selector rests on CONT. GRD is spring-loaded back to OFF.',
      done: 'Both engine start switches set to CONT.'
    },
    {
      id: 'lights', control: 'lights', label: 'LANDING LIGHTS', expect: 'ON · both',
      title: 'Landing lights', focusExpect: 'LEFT ON · RIGHT ON',
      instruction: 'Switch both landing lights ON for landing.',
      hint: 'Click each light toggle once. The lever moves up and an amber glow confirms ON.',
      done: 'Landing lights on.'
    },
    {
      id: 'transponder', control: 'transponder', label: 'TRANSPONDER', expect: 'TA/RA',
      title: 'Transponder', focusExpect: 'Mode selector TA/RA',
      instruction: 'Verify the transponder is in TA/RA. FCOM selects TA/RA before takeoff and leaves it for the flight; below 1,000 ft RA the TCAS automatically changes to TA ONLY.',
      hint: 'TA/RA is already selected from takeoff. Leave it in TA/RA for the approach; ALT is the transponder-only mode without TCAS.',
      done: 'Transponder verified TA/RA.'
    }
  ];

  const LANDING_ITEMS = [
    {
      id: 'start', control: 'start', label: 'ENGINE START SWITCHES', expect: 'Verify CONT · both',
      title: 'Engine start switches', focusExpect: 'Both switches in CONT',
      instruction: 'Verify both engine start switches are in CONT. Click either switch — or this checklist row — to confirm.',
      hint: 'Both switch levers should sit against CONT. A correct control is verified without changing it.',
      done: 'Engine start switches verified in CONT.'
    },
    {
      id: 'speedbrake', control: 'speedbrake', label: 'SPEED BRAKE', expect: 'Verify ARMED',
      title: 'Speed brake', focusExpect: 'Lever in ARMED detent',
      instruction: 'Verify the speed brake lever is in ARMED below DOWN. Click the lever — or this checklist row — to confirm.',
      hint: 'The lever should rest on ARMED, not DOWN or moved down to FLIGHT DETENT. Click it once to verify without moving it.',
      done: 'Speed brake verified ARMED.'
    },
    {
      id: 'gear', control: 'gear', label: 'LANDING GEAR', expect: 'Verify DOWN · three green',
      title: 'Landing gear', focusExpect: 'Lever DOWN · three green lights',
      instruction: 'Verify the gear lever is DOWN and all three green lights are on. Click the lever — or this checklist row — to confirm.',
      hint: 'Three green means NOSE, LEFT and RIGHT are all lit. Click the gear lever once to verify it without retracting the gear.',
      done: 'Landing gear verified down — three green.'
    },
    {
      id: 'flaps', control: 'flaps', label: 'FLAPS', expect: 'Verify 30 or 40',
      title: 'Flaps', focusExpect: 'Lever at 30 or 40',
      instruction: 'Verify the flap lever is at 30 or 40 and the flaps have settled at the selected detent. Click the lever — or this checklist row — to confirm.',
      hint: 'The flap lever should sit on 30 or 40 and the flap gauge pointer should be stationary. Click the flap lever itself once to verify it without changing the detent.',
      done: 'Flaps verified for landing.'
    }
  ];

  const APPROACH_IDS = APPROACH_ITEMS.map((it) => it.id);

  // Procedural mode: practical flow actions stay separate from the FCOM
  // verification checklists. Checklist labels are the PM challenges; each
  // verification reads actual cockpit state.
  const PROC_APPROACH_ITEMS = [
    {
      id: 'altimeters', kind: 'check', check: 'baro', control: 'baro',
      label: 'ALTIMETERS SET and X-CKD', expect: 'QNH 1008',
      title: 'Altimeters set and cross-checked', focusExpect: 'Both altimeters QNH 1008 hPa',
      instruction: 'Set both altimeters to QNH and cross-check them.',
      hint: 'Preselect QNH below STD, then push the BARO knob to QNH.',
      done: 'Altimeters set and cross-checked.'
    },
    {
      id: 'rwy_autobrake', kind: 'check', check: 'rwyAutobrake', control: 'autobrake',
      label: 'RWY / AUTOBRAKE', expect: 'RWY 21 · AB 3',
      title: 'Runway and autobrake', focusExpect: 'Approach runway and autobrake 3',
      instruction: 'Verify the active approach runway and select the planned autobrake.',
      hint: 'Tune the ILS/approach and course, then set the planned autobrake.',
      done: 'Runway and autobrake verified.'
    },
    {
      id: 'runway_inhibit', kind: 'note',
      label: 'RUNWAY INHIBIT', expect: 'Note',
      title: 'Runway inhibit', focusExpect: 'Takeoff warning inhibit — note only',
      instruction: 'Runway inhibit is a note item during the approach checklist; it does not block progress.',
      hint: 'No cockpit action is required for this non-blocking note row.',
      done: 'Runway inhibit noted.'
    }
  ];
  const PROC_LANDING_ITEMS = [
    {
      id: 'start', kind: 'check', check: 'start', control: 'start',
      label: 'ENG START SWS CONT', expect: 'CONT · both',
      title: 'Engine start switches', focusExpect: 'Both engine start switches in CONT',
      instruction: 'Verify both engine start switches are in CONT.',
      hint: 'Both selectors sit on CONT before landing.',
      done: 'Engine start switches CONT.'
    },
    {
      id: 'altimeters', kind: 'check', check: 'baro', control: 'baro',
      label: 'ALTIMETERS SET AND X-CHECKED', expect: 'QNH 1008',
      title: 'Altimeters set and cross-checked', focusExpect: 'CAPT and F/O QNH 1008 hPa',
      instruction: 'Verify both altimeters remain set to QNH.',
      hint: 'Both altimeters are linked; confirm QNH is still displayed.',
      done: 'Altimeters set and cross-checked.'
    },
    {
      id: 'speedbrake', kind: 'check', check: 'speedbrake', control: 'speedbrake',
      label: 'SPEEDBRAKE ARMED', expect: 'ARMED',
      title: 'Speedbrake armed', focusExpect: 'Speed brake lever ARMED',
      instruction: 'Verify the speed brake lever is armed for landing.',
      hint: 'ARMED is one detent below DOWN.',
      done: 'Speedbrake armed.'
    },
    {
      id: 'gear', kind: 'check', check: 'gear', control: 'gear',
      label: 'LANDING GEAR DOWN', expect: 'DOWN · three green',
      title: 'Landing gear down', focusExpect: 'Gear lever DOWN · three green',
      instruction: 'Verify the gear lever is DOWN and all three green lights are on.',
      hint: 'Wait for NOSE, LEFT and RIGHT green lights.',
      done: 'Landing gear down — three green.'
    },
    {
      id: 'flaps', kind: 'check', check: 'flaps', control: 'flaps',
      label: 'FLAP GREEN LT', expect: 'Flaps 30',
      title: 'Flap green light', focusExpect: 'Landing flaps set and settled',
      instruction: 'Verify the flap lever is at the landing setting and the flaps have settled.',
      hint: 'Check the selected detent and the flap position indication.',
      done: 'Landing flaps verified.'
    }
  ];
  const PROC_AFTER_ITEMS = [
    {
      id: 'autobrake_off', kind: 'check', check: 'autobrakeOff', control: 'autobrake',
      flowLabel: 'AUTOBRAKE · OFF',
      label: 'AUTOBRAKE OFF', expect: 'OFF',
      title: 'Autobrake off', focusExpect: 'Autobrake selector OFF',
      instruction: 'Turn the autobrake selector to OFF after landing.',
      hint: 'Click the selector until OFF is displayed; disarm clears with OFF.',
      done: 'Autobrake OFF.'
    },
    {
      id: 'speedbrake_down', kind: 'check', check: 'speedbrakeStowed', control: 'speedbrake',
      flowLabel: 'SPEEDBRAKE · DOWN',
      label: 'SPEEDBRAKE DOWN', expect: 'DOWN · stowed',
      title: 'Speedbrake down', focusExpect: 'Speed brake lever DOWN and spoilers stowed',
      instruction: 'Move the speed brake lever DOWN to stow the spoilers.',
      hint: 'Drag or click the speed brake lever back to the DOWN detent.',
      done: 'Speedbrake down and stowed.'
    },
    {
      id: 'flaps_up', kind: 'check', check: 'flapsUp', control: 'flaps',
      flowLabel: 'FLAPS · UP',
      label: 'FLAPS UP', expect: 'UP · settled',
      title: 'Flaps up', focusExpect: 'Flap lever UP and travel complete',
      instruction: 'Retract the flaps to UP and wait for travel to finish.',
      hint: 'Select UP, then wait for the flap position indication to settle.',
      done: 'Flaps up.'
    },
    {
      id: 'lights_off', kind: 'check', check: 'lightsOff', control: 'lights',
      flowLabel: 'LANDING LIGHTS · OFF',
      label: 'LANDING LIGHTS OFF', expect: 'OFF · both',
      title: 'Landing lights off', focusExpect: 'Left and right landing lights OFF',
      instruction: 'Switch both landing lights OFF.',
      hint: 'Both overhead landing light switches should be OFF.',
      done: 'Landing lights off.'
    }
  ];
  const PROC_APPROACH_CHECK_IDS = PROC_APPROACH_ITEMS.filter((it) => it.kind === 'check').map((it) => it.id);
  const PROC_LANDING_CHECK_IDS = PROC_LANDING_ITEMS.map((it) => it.id);
  const PROC_AFTER_CHECK_IDS = PROC_AFTER_ITEMS.map((it) => it.id);
  const PROC_APPROACH_MAP = Object.fromEntries(PROC_APPROACH_ITEMS.map((it) => [it.id, it]));
  const PROC_LANDING_MAP = Object.fromEntries(PROC_LANDING_ITEMS.map((it) => [it.id, it]));
  const PROC_AFTER_MAP = Object.fromEntries(PROC_AFTER_ITEMS.map((it) => [it.id, it]));
  const PROC_FLOW_DEFS = {
    approach: [
      { id: 'baro', flowLabel: 'ALTIMETERS · SET QNH', refMap: 'approach', refId: 'baro', stateId: 'baro' },
      { id: 'nav', flowLabel: 'NAV RECEIVERS · TUNE', refMap: 'approach', refId: 'nav', stateId: 'nav' },
      { id: 'autobrake', flowLabel: 'AUTOBRAKE · SET', refMap: 'approach', refId: 'autobrake', stateId: 'autobrake' },
      { id: 'lights', flowLabel: 'LANDING LIGHTS · ON', refMap: 'approach', refId: 'lights', stateId: 'lights' },
      { id: 'transponder', flowLabel: 'TRANSPONDER · TA/RA', refMap: 'approach', refId: 'transponder', stateId: 'transponder' }
    ],
    landing: [
      { id: 'start', flowLabel: 'ENG START SWS · CONT', refMap: 'landing', refId: 'start', stateId: 'start' },
      { id: 'speedbrake', flowLabel: 'SPEEDBRAKE · ARM', refMap: 'landing', refId: 'speedbrake', stateId: 'speedbrake' },
      { id: 'gear', flowLabel: 'LANDING GEAR · DOWN', refMap: 'landing', refId: 'gear', stateId: 'gear' },
      { id: 'flaps', flowLabel: 'FLAPS · SET', refMap: 'landing', refId: 'flaps', stateId: 'flaps' }
    ],
    afterLanding: [
      { id: 'autobrake_off', flowLabel: 'AUTOBRAKE · OFF', stateId: 'autobrake_off' },
      { id: 'speedbrake_down', flowLabel: 'SPEEDBRAKE · DOWN', stateId: 'speedbrake_down' },
      { id: 'flaps_up', flowLabel: 'FLAPS · UP', stateId: 'flaps_up' },
      { id: 'lights_off', flowLabel: 'LANDING LIGHTS · OFF', stateId: 'lights_off' }
    ]
  };
  const PROC_FLOW_CHECKS = {
    approach: {
      baro: CHECKS.baro, nav: CHECKS.nav, autobrake: CHECKS.autobrake,
      lights: CHECKS.lights, transponder: CHECKS.transponder
    },
    landing: {
      start: CHECKS.start, speedbrake: CHECKS.speedbrake,
      gear: CHECKS.gear, flaps: CHECKS.flaps
    },
    afterLanding: {
      autobrake_off: CHECKS.autobrakeOff, speedbrake_down: CHECKS.speedbrakeStowed,
      flaps_up: CHECKS.flapsUp, lights_off: CHECKS.lightsOff
    }
  };
  const APPROACH_ITEMS_BASE = APPROACH_ITEMS.map((it) => ({ ...it }));
  const LANDING_ITEMS_BASE = LANDING_ITEMS.map((it) => ({ ...it }));
  const APPROACH_MAP = Object.fromEntries(APPROACH_ITEMS.map((it) => [it.id, it]));
  const LANDING_MAP = Object.fromEntries(LANDING_ITEMS.map((it) => [it.id, it]));

  function currentApproachIds() {
    return ACTIVE && ACTIVE.procedural ? PROC_APPROACH_CHECK_IDS : APPROACH_IDS;
  }
  function currentLandingIds() {
    return ACTIVE && ACTIVE.procedural ? PROC_LANDING_CHECK_IDS : LANDING_IDS;
  }
  function restoreChecklistItems() {
    APPROACH_ITEMS_BASE.forEach((base, i) => Object.assign(APPROACH_ITEMS[i], base));
    LANDING_ITEMS_BASE.forEach((base, i) => Object.assign(LANDING_ITEMS[i], base));
  }

  function refreshApproachText() {
    if (!ACTIVE) return;
    restoreChecklistItems();
    const q = targetQnh();
    const fix = ACTIVE.legacyQnhSwitch || 'the start fix';
    const a = APPROACH_MAP.baro, n = APPROACH_MAP.nav;
    if (a) {
      a.expect = `QNH ${q}`;
      a.focusExpect = `QNH ${q} hPa · CAPT and linked F/O`;
      if (ACTIVE.random && !ACTIVE.baroStd) {
        a.instruction = `QNH ${q} hPa is already set for this simulator random start. Verify both altimeters read QNH ${q}; F/O is linked. If STD is shown, rotate or drag the BARO knob to preselect ${q}, then push the knob to switch to QNH.`;
        a.hint = `QNH ${q} hPa is already set. Check CAPT and linked F/O read QNH ${q} and leave it for the approach.`;
      } else {
        a.instruction = ACTIVE.legacyQnhSwitch
          ? `Both altimeters start at STD. Preselect ${q} hPa by rotating or dragging the BARO knob next to CRS; the white window under STD shows the preselected QNH. At ${fix} push (click) the knob to switch to QNH. The F/O altimeter follows the Captain.`
          : `Both altimeters start at STD. This transition has no QNH-switch fix: preselect ${q} hPa by rotating or dragging the BARO knob next to CRS, then push (click) the knob to switch to QNH before starting the approach. The F/O altimeter follows the Captain.`;
        a.hint = `Rotate or drag the BARO knob up or down, scroll over it, or focus it and use the arrow keys to preselect ${q} in the white window under STD. Then push (click) the knob to switch from STD to QNH. F/O is linked.`;
      }
      a.done = `Altimeters set to QNH ${q}.`;
    }
    if (ACTIVE.procedural) {
      const plan = ACTIVE.plan || { flaps: 30, autobrake: '3' };
      const { flaps, autobrake } = plan;
      a.focusExpect = `QNH ${q} hPa · CAPT and linked F/O`;
      a.instruction = `Preselect ${q} hPa in STD. At ${fix}, push BARO to set QNH on both altimeters.`;
      a.hint = `Turn BARO until ${q} appears below STD on the PFD. The F/O altimeter follows the Captain.`;
      Object.assign(APPROACH_MAP.autobrake, {
        expect: autobrake, focusExpect: `Autobrake ${autobrake} · armed`,
        instruction: `Select autobrake ${autobrake} and check that AUTO BRAKE DISARM is dark.`,
        hint: 'Review or change the planned setting in ATC / CDU under Charts & landing plan.',
        done: `Autobrake ${autobrake} selected and armed.`
      });
      Object.assign(APPROACH_MAP.lights, {
        instruction: 'Check both landing lights are ON.',
        hint: 'The left and right switches are on the forward overhead panel.'
      });
      Object.assign(APPROACH_MAP.transponder, {
        instruction: 'Check that TA/RA remains selected.',
        hint: 'Below 1,000 ft RA the display changes to TA ONLY automatically. Leave the selector in TA/RA.'
      });
      Object.assign(LANDING_MAP.start, {
        instruction: 'Set both engine start switches to CONT.',
        hint: 'Check both selectors on the forward overhead panel.'
      });
      Object.assign(LANDING_MAP.speedbrake, {
        instruction: 'Check the speed brake lever is in ARMED.',
        hint: 'ARMED is the first detent below DOWN. FLIGHT DETENT extends the spoilers.'
      });
      Object.assign(LANDING_MAP.gear, {
        instruction: 'Check the gear lever is DOWN and all three green lights are on.',
        hint: 'Wait for the NOSE, LEFT and RIGHT lights to turn green.'
      });
      Object.assign(LANDING_MAP.flaps, {
        expect: `Verify ${flaps}`,
        focusExpect: `Flaps ${flaps} · landing`,
        instruction: `Check speed, select flaps ${flaps} and wait for the indication to settle.`,
        hint: `Compare the lever and flap indicator with APPROACH REF: ${flaps}.`
      });
      Object.assign(PROC_APPROACH_MAP.altimeters, {
        expect: `QNH ${q}`, focusExpect: `CAPT and F/O QNH ${q} hPa`
      });
      Object.assign(PROC_APPROACH_MAP.rwy_autobrake, {
        expect: `RWY ${ACTIVE.runwayId} · AB ${autobrake}`,
        focusExpect: `Runway ${ACTIVE.runwayId} · ${ACTIVE.title} · Autobrake ${autobrake}`,
        instruction: `Verify runway ${ACTIVE.runwayId} / ${ACTIVE.title} is active and autobrake ${autobrake} is armed.`,
        hint: 'Tune the approach and course, then select the planned autobrake.'
      });
      Object.assign(PROC_LANDING_MAP.start, {
        expect: 'CONT · both', focusExpect: 'ENG 1 CONT · ENG 2 CONT'
      });
      Object.assign(PROC_LANDING_MAP.altimeters, {
        expect: `QNH ${q}`, focusExpect: `CAPT and linked F/O QNH ${q} hPa`
      });
      Object.assign(PROC_LANDING_MAP.speedbrake, {
        expect: 'ARMED', focusExpect: 'Speed brake lever ARMED'
      });
      Object.assign(PROC_LANDING_MAP.gear, {
        expect: 'DOWN · three green', focusExpect: 'Gear lever DOWN · three green'
      });
      Object.assign(PROC_LANDING_MAP.flaps, {
        expect: `Flaps ${flaps}`, focusExpect: `Flaps ${flaps} · landing and settled`,
        instruction: `Check the flap lever is at ${flaps} and the flaps have settled.`,
        hint: `Compare the lever and flap position indication with ${flaps}.`
      });
      Object.assign(APPROACH_MAP.baro, {
        expect: `QNH ${q}`, focusExpect: `QNH ${q} hPa · CAPT and linked F/O`
      });
    }
    if (n) {
      if (ACTIVE.isRnp) {
        const rnp = `RNP ${Number(ACTIVE.rnpNm != null ? ACTIVE.rnpNm : 0.3).toFixed(1)}`;
        const baro = ACTIVE.rnp === 'LNAV/VNAV';
        n.label = 'RNP APPROACH';
        n.title = 'RNP approach verification';
        n.expect = `GNSS · ${rnp} · BARO ${ACTIVE.decisionAltFt}`;
        n.focusExpect = `${ACTIVE.rnp} · BARO ${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft`;
        n.instruction = `Set BARO MINS to ${ACTIVE.decisionLabel === 'DA' ? Math.ceil(ACTIVE.decisionAltFt / 10) * 10 : ACTIVE.decisionAltFt} ft (chart ${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft). Open the RNP review from the checklist or GNSS panel and cross-check the plate.`;
        n.hint = `Use LNAV + ${baro ? 'VNAV PTH' : 'V/S'} on final. Check ANP ≤ ${ACTIVE.rnpNm} NM. No NAV transfer is required. Review the missed approach and monitor the FMA.`;
        n.done = `${rnp} · ${ACTIVE.rnp} · BARO ${ACTIVE.decisionAltFt} ft checked.`;
      } else {
        n.label = 'NAVIGATION RECEIVERS';
        n.title = 'Navigation receivers';
        n.expect = `${ACTIVE.kindLabel} ${ACTIVE.freq} · CRS ${String(ACTIVE.crs).padStart(3, '0')}`;
        n.focusExpect = `Active ${ACTIVE.freq} · CRS ${String(ACTIVE.crs).padStart(3, '0')}`;
        n.instruction = `Transfer ${ACTIVE.freq} to the active NAV receiver and rotate CRS to ${String(ACTIVE.crs).padStart(3, '0')} for ${ACTIVE.title}.`;
        n.hint = ACTIVE.legacy ? `Press XFER first: it swaps active 113.60 with standby ${ACTIVE.freq}. Then rotate CRS to ${ACTIVE.crs}.` : `Set standby to ${ACTIVE.freq}, press XFER, then rotate CRS to ${ACTIVE.crs}.`;
        n.done = `NAV receivers tuned: ${ACTIVE.kindLabel} ${ACTIVE.freq}, CRS ${ACTIVE.crs}.`;
      }
    }
  }

  const FIX_TEXT = {
    start: 'both engine start switches must be in CONT',
    speedbrake: 'the speed brake lever must be in ARMED',
    gear: 'lower the gear and wait for three green',
    flaps: 'set the flaps to 30 or 40 and wait for flap travel to finish'
  };

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */
  function freshState() {
    const st = ACTIVE.start || { hdg: 64, mcpAlt: 4000, vs: -1200 };
    return {
      baro: { capt: 1013, fo: 1013, captStd: true, foStd: true, prevCapt: targetQnh(), prevFo: targetQnh() },
      nav: {
        verified: false, anpNm: ACTIVE.isRnp ? 0.05 : null,
        active: '113.60', standby: ACTIVE.hasLoc ? activeFreq() : '109.75',
        nav2: defaultNav2(), source: 'NAV1',
        crs: ACTIVE && ACTIVE.isRnp ? activeCrs() : 80
      },
      fmcForecast: { isaDevC: null },
      autobrake: 'OFF',
      brakeDisarmed: false,
      gear: { handle: 'up', position: 'up', transit: null, timer: 0 },
      flaps: 5,
      flapPos: flapTravelFor(5),
      speedbrake: 'OFF',
      start: { eng1: 'FLT', eng2: 'FLT' },
      lights: { left: false, right: false },
      transponder: 'TA/RA',
      com: defaultCom(),
      fd: { capt: true },
      efis: {
        minsMode: 'RADIO', minsActive: false, minsRadio: 200, minsBaro: 1000, minsAck: false, minsAlert: false,
        range: 10, ndMode: 'MAP'
      },
      mcp: {
        spd: 210, hdg: st.hdg, alt: st.mcpAlt, vs: st.vs, at: true, spdIntv: false,
        modes: {
          atMode: 'MCP SPD',
          rollMode: 'HDG SEL',
          rollArmed: null,
          pitchMode: 'V/S',
          pitchArmed: null,
          cmdA: true, cmdB: false, cws: false,
          app: false, vorloc: false,
          locCaptured: false, gsCaptured: false,
          ian: false, facCaptured: false, gpCaptured: false,
          altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null, vsArmed: false, cwsSide: null,
          flareArmed: false, flareEngaged: false, flareEntryVs: 0,
          rolloutArmed: false, rolloutActive: false, secondCoupled: false,
          gaFull: false, gaReducedReached: false, goAroundDual: false, goAroundThreshold: 50, trackHold: null
        }
      }
    };
  }

  installScenario(EHEHApproaches.buildScenario({
    runway: '21', variant: 'ILSX', transition: 'IPTAS2F', startMode: 'full', legacy: true, weather: LEGACY_WEATHER
  }));
  let state = freshState();
  let guided = null; // replaced by resetRun()
  let paused = false;
  let windowFocused = true;
  let backgroundTimer = null;
  let backgroundLastWall = 0;
  let backgroundRafSerial = 0;
  let backgroundRafSeen = 0;
  let lastRafWall = 0;

  // Crew roles are fixed data: the user is always PF, the simulator is PM.
  // Controls are never locked by role.
  const CREW = Object.freeze({ pf: 'user', pm: 'simulator' });
  const FLIGHT_PHASES = Object.freeze({
    ARRIVAL: 'ARRIVAL', APPROACH: 'APPROACH', LANDING: 'LANDING', ROLLOUT: 'ROLLOUT',
    AFTER_LANDING: 'AFTER_LANDING', TAXI: 'TAXI', PARKED: 'PARKED', MISSED: 'MISSED', UNSAFE: 'UNSAFE'
  });
  const flight = {
    phase: FLIGHT_PHASES.ARRIVAL, previous: null, event: 'init', updatedAt: 0, transitions: []
  };
  function setFlightPhase(next, reason = 'event', at = null) {
    if (!next || !Object.prototype.hasOwnProperty.call(FLIGHT_PHASES, next)) return false;
    const t = at != null ? at : (sim ? sim.t : 0);
    if (flight.phase === next) {
      if (reason) flight.event = reason;
      return false;
    }
    flight.previous = flight.phase;
    flight.phase = next;
    flight.event = reason;
    flight.updatedAt = t;
    flight.transitions.push({ from: flight.previous, to: next, reason, at: t });
    if (flight.transitions.length > 40) flight.transitions.shift();
    return true;
  }

  function freshLandingAssist() {
    return {
      mode: null, active: false, eligible: false, source: null,
      flare: false, retard: false, rollout: false, flareEntryVs: 0,
      pendingDisconnect: false
    };
  }
  function clearLandingAssist() {
    if (!sim) return;
    sim.landingAssist = freshLandingAssist();
  }
  const MANUAL_ASSIST_MODES = new Set(['CAT1_MANUAL', 'MANUAL_TAKEOVER']);
  function manualAssistActive() {
    return !!(sim && sim.landingAssist && sim.landingAssist.active &&
      MANUAL_ASSIST_MODES.has(sim.landingAssist.mode));
  }
  function manualTakeoverTargetIas() {
    const flaps = state ? state.flaps : 30;
    const base = ACTIVE && ACTIVE.plan ? targetSpeedFor(flaps) : vrefFor(flaps) + 5;
    return clamp(base, 110, 220);
  }

  const sim = {
    t: 0,
    x: 0, y: 0, // NM east / north of runway threshold
    alt: 5100, ias: 210, iasRate: 0,
    hdg: 64, roll: 0, pitch: 0.9,
    vs: -1200, gs: 238, tas: 226, track: 64,
    n1: 42.6, manualN1: 42.6,
    fmcSpeed: 210, activeWp: 0,
    nextDist: 0, dme: 0,
    locDots: 0, locRate: 0, prevLocDots: 0, locLat: 0, locAng: 0, gsDots: 0, ilsAlong: 0,
    vnavPathAlt: 5100, vnavSlope: 0, vnavDots: 0,
    prevWpDist: null, wpApproaching: false,
    cmdVs: -1200, cmdBank: 0, fdPitchPx: 0, fdRollPx: 0,
    altAlert: 'none', modeSig: { at: 'MCP SPD', roll: 'HDG SEL', pitch: 'V/S', ap: 'CMD' },
    modeTimes: { at: -99, roll: -99, pitch: -99, ap: -99 },
    phase: 'air', onGround: false, touchdown: null, overrun: false, taxi: null,
    groundSpeed: 0, taxiYawRate: 0, flareUsed: false, flarePitch: 0, groundPitch: 0, spoilersDeployed: false,
    reverser: 0, reverserCmd: false,
    atDisconnectTimer: 0, shortFinalMode: false, gsAngleDeg: 0, runwayAlongNm: 0, runwayCrossNm: 0,
    decision: null, landCall: null, faultAt: null, visualAssist: false,
    manualVs: null, manualFlare: false,
    landingAssist: freshLandingAssist(),
    missed: false, missedNav: null, missedStart: null, lowestMissedAlt: null, baroFinal: false, gates: [], vnavAltHintUntil: 0, lastFrame: 0, lastDisplay: 0, ianAutopilotWarn: false
  };

  function resetSim() {
    const st = ACTIVE.start || { x: 0, y: 0, altFt: 5100, ias: 210, hdg: 64, vs: -1200, mcpAlt: 4000, wp: 0, dist: 3.4 };
    const startDme = ACTIVE.isRnp ? Math.hypot(st.x, st.y) : Math.hypot(st.x - EHO_REF.x, st.y - EHO_REF.y);
    const startAlt = trueAtQnh(st.altFt);
    const startTas = ACTIVE.legacy ? 226 : st.ias * (1 + startAlt * 0.0000151);
    sim.t = 0;
    const initial = ACTIVE.legacy ? { gs: 238, hdg: st.hdg } : windGroundForTrack(st.hdg, startTas);
    if (!ACTIVE.legacy) state.mcp.hdg = mod(Math.round(initial.hdg), 360);
    Object.assign(sim, {
      radio: ArrivalRadio.reset(ACTIVE),
      t: 0, x: st.x, y: st.y, alt: startAlt, ias: st.ias, iasRate: 0,
      hdg: initial.hdg, roll: 0, pitch: 0.9, vs: st.vs, gs: initial.gs, tas: startTas, track: st.hdg,
      n1: 42.6, manualN1: 42.6, fmcSpeed: 210, activeWp: st.wp,
      nextDist: st.dist, dme: startDme, locDots: 0, locRate: 0, prevLocDots: 0, locLat: 0, locAng: 0, gsDots: 0, ilsAlong: 0,
      vnavPathAlt: startAlt, vnavSlope: 0, vnavDots: 0, prevWpDist: null, wpApproaching: false,
      cmdVs: st.vs, cmdBank: 0, fdPitchPx: 0, fdRollPx: 0, altAlert: 'none',
      modeSig: { at: 'MCP SPD', roll: 'HDG SEL', pitch: 'V/S', ap: 'CMD' },
      modeTimes: { at: -99, roll: -99, pitch: -99, ap: -99 },
      phase: 'air', onGround: false, touchdown: null, overrun: false, taxi: null,
      groundSpeed: 0, taxiYawRate: 0, flareUsed: false, flarePitch: 0, groundPitch: 0, spoilersDeployed: false,
      reverser: 0, reverserCmd: false,
      atDisconnectTimer: 0, shortFinalMode: false, gsAngleDeg: 0, runwayAlongNm: 0, runwayCrossNm: 0,
      decision: null, landCall: null, faultAt: null, visualAssist: false,
      manualVs: null, manualFlare: false,
      landingAssist: freshLandingAssist(),
      missed: false, missedNav: null, missedStart: null, lowestMissedAlt: null, baroFinal: false, gates: [], vnavAltHintUntil: 0, lastFrame: 0, lastDisplay: 0, ianAutopilotWarn: false
    });
  }

  /* Manual flight controls (procedural mode, autopilot off). */
  const manualInput = { keys: new Set(), pointers: new Set() };
  const MANUAL_KEY_ACTION = {
    KeyW: 'pitchUp', ArrowUp: 'pitchUp', KeyS: 'pitchDown', ArrowDown: 'pitchDown',
    KeyA: 'rollLeft', ArrowLeft: 'rollLeft', KeyD: 'rollRight', ArrowRight: 'rollRight'
  };
  function clearManualInput() {
    manualInput.keys.clear();
    manualInput.pointers.clear();
  }
  function manualInputAxis() {
    const active = (a) => manualInput.keys.has(a) || manualInput.pointers.has(a);
    return {
      pitch: (active('pitchUp') ? 1 : 0) - (active('pitchDown') ? 1 : 0),
      roll: (active('rollRight') ? 1 : 0) - (active('rollLeft') ? 1 : 0)
    };
  }
  function manualControlsVisible() {
    const md = state.mcp.modes;
    const cwsAxis = !!(md.cws || md.rollMode === 'CWS R' || md.pitchMode === 'CWS P');
    if (manualAssistActive()) return false;
    return !!(ACTIVE && sim.phase === 'air' &&
      (cwsAxis || (ACTIVE.procedural && !md.cmdA && !md.cmdB)));
  }
  let manualControlsEl = null;
  function ensureManualControls() {
    if (manualControlsEl || !dom.stage) return;
    const box = document.createElement('div');
    box.className = 'flight-controls';
    box.id = 'flightControls';
    box.hidden = true;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Manual flight controls, autopilot off');
    box.innerHTML =
      '<span class="fc-hint">MANUAL · W/S pitch · A/D roll</span>' +
      '<div class="fc-pad">' +
      '<button type="button" class="fc-btn fc-up" data-manual="pitchUp" aria-label="Pitch up">▲<small>PITCH</small></button>' +
      '<button type="button" class="fc-btn fc-left" data-manual="rollLeft" aria-label="Roll left">◀<small>ROLL</small></button>' +
      '<button type="button" class="fc-btn fc-down" data-manual="pitchDown" aria-label="Pitch down">▼<small>PITCH</small></button>' +
      '<button type="button" class="fc-btn fc-right" data-manual="rollRight" aria-label="Roll right">▶<small>ROLL</small></button>' +
      '</div>';
    dom.stage.appendChild(box);
    box.querySelectorAll('[data-manual]').forEach((btn) => {
      const act = btn.dataset.manual;
      const press = (e) => {
        if (e.button != null && e.button !== 0) return;
        e.preventDefault();
        manualInput.pointers.add(act);
        btn.classList.add('active');
        try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      };
      const release = () => {
        manualInput.pointers.delete(act);
        btn.classList.remove('active');
      };
      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
      btn.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); manualInput.pointers.add(act); btn.classList.add('active'); }
      });
      btn.addEventListener('keyup', (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); release(); }
      });
    });
    manualControlsEl = box;
  }
  function syncManualControls() {
    if (!manualControlsEl) ensureManualControls();
    if (!manualControlsEl) return;
    const show = manualControlsVisible();
    manualControlsEl.hidden = !show;
    manualControlsEl.classList.toggle('show', show);
    manualControlsEl.setAttribute('aria-hidden', String(!show));
    if (!show) return;
    const ax = manualInputAxis();
    manualControlsEl.dataset.pitch = String(ax.pitch);
    manualControlsEl.dataset.roll = String(ax.roll);
    manualControlsEl.querySelectorAll('[data-manual]').forEach((btn) => {
      btn.classList.toggle('pressed', manualInput.pointers.has(btn.dataset.manual));
    });
  }

  function newGuided() {
    return {
      mode: 'guided', phase: 'approach',
      done: {}, verified: {}, verifiedSig: {},
      flow: { approach: {}, landing: {}, afterLanding: {} },
      verifiedAfter: {}, verifiedAfterSig: {},
      focusKind: 'flow', flowInitialized: false, afterLandingFinished: false,
      focusId: 'baro',
      hintOpen: new Set(), hintsShown: new Set(), hintCount: 0,
      elapsedMs: 0, startedAt: 0, timerRunning: false,
      finishTimer: null, finishToken: 0, finished: false,
      freeSnapshot: null
    };
  }

  /* ------------------------------------------------------------------------
     DOM cache
     ------------------------------------------------------------------------ */
  const domIds = [
    'cockpit', 'stage', 'mcpPanel', 'mcpAt', 'mcpSpd', 'mcpHdg', 'mcpAlt', 'mcpVs',
    'mcpSpdKnob', 'mcpHdgKnob', 'mcpAltKnob', 'mcpVsKnob',
    'pitchLadder', 'speedTapeTicks', 'altTapeTicks', 'hdgTapeTicks',
    'pfdHorizon', 'pfdSpeedTrend', 'pfdBankPointer', 'pfdBankScale', 'pfdSlipSkid', 'pfdSpeedLimits', 'pfdFlapSpeeds', 'pfdTas', 'pfdMach', 'pfdIlsId', 'pfdDme', 'fdPitchBar', 'fdRollBar',
    'pfdLocPtr', 'pfdGsPtr', 'pfdVnavPtr', 'pfdVnavScale', 'pfdVnavDev', 'pfdSelAltBox', 'pfdAltBox', 'pfdVsBug',
    'spdBugMcp', 'spdBugVref', 'altBug', 'pfdIas', 'pfdAlt', 'pfdQnh', 'pfdQnhPreselect', 'pfdVs', 'pfdSelSpd', 'pfdSelAlt',
    'pfdGs', 'pfdVsPtr', 'pfdIlsScale', 'pfdHdgBug', 'pfdProc',
    'pfpHdg', 'pfdCrs', 'pfdRa', 'pfdFlaps', 'pfdVref', 'pfdIlsDev', 'fmaAt', 'fmaRoll', 'fmaPitch', 'fmaAp',
    'fmaRollArmed', 'fmaPitchArmed', 'fmaAp2', 'fmaHlAt', 'fmaHlRoll', 'fmaHlPitch', 'fmaHlAp',
    'ndMissed', 'ndMissedLine', 'ndMissedFix', 'ndHoldFix', 'landBtn', 'goAroundBtn', 'fpDecision',
    'ndRoseTicks', 'ndRings', 'ndCourse', 'ndRoute', 'ndRouteLine', 'ndRoutePoints',
    'ndFreq', 'ndCrs', 'ndDme',
    'ndWpt', 'ndWptName', 'ndWptAlt', 'ndWptDme', 'ndWptMapName', 'ndGs', 'ndTas', 'ndNext', 'ndProc', 'ndMode', 'ndWind', 'ndWindArrow', 'ndRxLabel',
    'ndHdgTop', 'ndHdgBug',
    'eng1Gauge', 'eng2Gauge', 'egt1Gauge', 'egt2Gauge', 'n2_1Gauge', 'n2_2Gauge',
    'egt1', 'egt2', 'n2_1', 'n2_2', 'ff1', 'ff2', 'duFlaps', 'duFlapGate',
    'gearHandle', 'gearLightNose', 'gearLightLeft', 'gearLightRight', 'gearStatus',
    'abKnob', 'abLabels', 'abTicks', 'abDisplay', 'abLamp', 'abNote',
    'xpdrKnob', 'xpdrModes', 'baroCapt', 'baroCaptKnob',
    'navPanel', 'navPanelMode', 'navRnpStatus', 'navRnpValue', 'navGpsUpdate',
    'navActive', 'navStandby', 'navXfer', 'nav2Active', 'nav2Standby', 'nav2Xfer', 'navCrsReadout', 'navCrsKnob',
    'comPanel', 'comActive', 'comStandby', 'comXfer', 'comTune', 'comDialog', 'comEntryDisplay', 'comEntryTarget', 'comEntryHint', 'comNumpad', 'comEntryStore',
    'sbArmedLabel', 'sbDownLabel', 'sbFltLabel', 'sbUpLabel', 'sbHandle', 'sbStatus',
    'flapReadout', 'flapHandle', 'flapDetents', 'flapNeedle', 'flapGaugeValue',
    'toastStack', 'captionText', 'drawerToggle', 'drawerLabel', 'drawerClose', 'drawerScrim', 'sidePanel',
    'phaseSteps', 'sideEyebrow', 'sideTitle', 'progressCount', 'progressLabel', 'sideSub',
    'briefChips', 'progressFill', 'sideBody', 'focusCard', 'freeCard', 'checklistList',
    'flowBlock', 'flowList', 'flowCount', 'checklistCount', 'pmCallout', 'pmCalloutText',
    'sideNote', 'sideFoot', 'hudDme', 'hudDmeLabel', 'hudDmeUnit', 'hudDmeValue', 'completeModal', 'modalClose', 'completeTitle',
    'completeFlapText', 'statTime', 'statItems', 'statHints', 'statConfig',
    'modalAgain', 'modalFree', 'modeGuided', 'modeFree', 'soundBtn', 'resetBtn', 'cameraBtn', 'mobileTowerPanel', 'mobileTowerCanvas', 'mobileTowerMeta', 'pauseBtn', 'pauseText',
    'shortFinalBtn', 'scenarioStart', 'outsideCanvas', 'flightPanel', 'fpPhase', 'fpMode', 'fpRa', 'fpGs', 'fpRemaining', 'fpStats', 'landingRestart', 'fpToggle',
    'n1Cmd1', 'n1Cmd2', 'fdBtn', 'mcpAtText', 'eisTat', 'eisThrustRef', 'displayZoom', 'displayZoomHint',
    'minsReadout', 'minsKnob', 'minsRadioBtn', 'minsBaroBtn', 'rangeReadout', 'rangeKnob', 'ndMapBtn', 'ndAppBtn',
    'pfdOverspeed', 'pfdIasBox', 'pfdMins', 'pfdMinsMarker',
    'ndApp', 'ndAppLocDots', 'ndAppCourse', 'ndAppLocBar', 'ndAppGsDots', 'ndAppGsPtr', 'ndAppIdent', 'ndAppDme',
    'ndRingInnerLabel', 'ndRingOuterLabel', 'ndRoseCircle', 'ndTrackPtr', 'ndOwnship',
    'pitchLadderHorizon', 'annSpeedBrake', 'ndRangeBox', 'ndRangeStatic', 'ndFmcLabel', 'ndRnpLabel', 'ndDmeLabel', 'ndCornerDme', 'ndCornerRx', 'ndAppLubber', 'ndAltArc',
    'ndVsd', 'ndVsdBg', 'ndVsdLabel', 'ndVsdNext', 'ndVsdMcp', 'ndVsdMcpLabel', 'ndVsdNextTick', 'ndVsdPath', 'ndVsdAircraft'
  ];
  const dom = Object.fromEntries(domIds.map((id) => [id, document.getElementById(id)]));
  domReady = true;
  let outsideView = null;
  let desktopOutsideExtra = 0;
  let flightPanelOpen = false;
  let zoomedDisplay = null;

  /* ------------------------------------------------------------------------
     Sound engine: decoded Web Audio graph over HTTP(S), HTML Audio fallback
     ------------------------------------------------------------------------ */
  const SOUND_BASE = 'assets/sounds/';
  const SOUND_LOOPS = {
    ambience: 'ambience-737.mp3',
    engineLow: 'engine-low.mp3',
    engineHigh: 'engine-high.mp3',
    wind: 'wind.mp3',
    rumble: 'rumble.mp3',
    flaps: 'flaps.mp3',
    reverser: 'reverser.mp3'
  };
  // Mode 6 hard-500 callout schedule. Each clip is a one-shot sample keyed by
  // its RA crossing, descending only, and is latched once per approach.
  const RADIO_ALT_CALLOUTS = [
    { ft: 2500, name: 'altitude2500', file: 'altitude-2500.mp3' },
    { ft: 1000, name: 'altitude1000', file: 'altitude-1000.mp3' },
    { ft: 500, name: 'altitude500', file: 'altitude-500.mp3' },
    { ft: 400, name: 'altitude400', file: 'altitude-400.mp3' },
    { ft: 300, name: 'altitude300', file: 'altitude-300.mp3' },
    { ft: 200, name: 'altitude200', file: 'altitude-200.mp3' },
    { ft: 100, name: 'altitude100', file: 'altitude-100.mp3' },
    { ft: 50, name: 'altitude50', file: 'altitude-50.mp3' },
    { ft: 40, name: 'altitude40', file: 'altitude-40.mp3' },
    { ft: 30, name: 'altitude30', file: 'altitude-30.mp3' },
    { ft: 20, name: 'altitude20', file: 'altitude-20.mp3' },
    { ft: 10, name: 'altitude10', file: 'altitude-10.mp3' }
  ];
  const RADIO_ALT_CALLOUT_NAMES = RADIO_ALT_CALLOUTS.map((c) => c.name);
  const RADIO_CALL_NAMES = RADIO_ALT_CALLOUT_NAMES.concat(['approachingMinimums', 'minimums']);
  // Offline-rendered PM callout voices. Clips were generated ahead of time with
  // Gemini 3.8 Flash TTS using synthetic voice voice_6265797et28b; the trainer
  // never calls a cloud TTS service at runtime.
  const PM_VOICE_CLIPS = {
    'after-landing-complete': { file: 'pm/after-landing-complete.mp3', duration: 1.82 },
    'altimeters-set': { file: 'pm/altimeters-set.mp3', duration: 1.49 },
    'ap-disconnect-cat1': { file: 'pm/ap-disconnect-cat1.mp3', duration: 2.98 },
    'ap-disconnect-flare': { file: 'pm/ap-disconnect-flare.mp3', duration: 2.64 },
    'ap-disconnect': { file: 'pm/ap-disconnect.mp3', duration: 1.22 },
    'autobrake-off': { file: 'pm/autobrake-off.mp3', duration: 1.03 },
    'autobrake-set': { file: 'pm/autobrake-set.mp3', duration: 0.89 },
    'cat1-assist': { file: 'pm/cat1-assist.mp3', duration: 3.96 },
    'cat1-flare': { file: 'pm/cat1-flare.mp3', duration: 1.37 },
    'flaps-green': { file: 'pm/flaps-green.mp3', duration: 0.89 },
    'flaps-set': { file: 'pm/flaps-set.mp3', duration: 1.32 },
    'flaps-up': { file: 'pm/flaps-up.mp3', duration: 1.15 },
    'flare': { file: 'pm/flare.mp3', duration: 0.48 },
    'gear-down': { file: 'pm/gear-down.mp3', duration: 1.37 },
    'landing-checklist-complete': { file: 'pm/landing-checklist-complete.mp3', duration: 1.46 },
    'landing-checklist-start': { file: 'pm/landing-checklist-start.mp3', duration: 6.34 },
    'landing-lights-off': { file: 'pm/landing-lights-off.mp3', duration: 1.32 },
    'landing-lights-on': { file: 'pm/landing-lights-on.mp3', duration: 0.96 },
    'landing-not-successful': { file: 'pm/landing-not-successful.mp3', duration: 1.27 },
    'nav-tuned': { file: 'pm/nav-tuned.mp3', duration: 1.75 },
    'parked': { file: 'pm/parked.mp3', duration: 0.48 },
    'retard': { file: 'pm/retard.mp3', duration: 0.62 },
    'reverse-stow': { file: 'pm/reverse-stow.mp3', duration: 0.96 },
    'runway-excursion': { file: 'pm/runway-excursion.mp3', duration: 1.73 },
    'runway-overrun': { file: 'pm/runway-overrun.mp3', duration: 1.42 },
    'rwy-autobrake-verified': { file: 'pm/rwy-autobrake-verified.mp3', duration: 1.75 },
    'speedbrake-armed': { file: 'pm/speedbrake-armed.mp3', duration: 1.08 },
    'speedbrake-down': { file: 'pm/speedbrake-down.mp3', duration: 0.79 },
    'start-switches-cont': { file: 'pm/start-switches-cont.mp3', duration: 1.99 },
    'taxi': { file: 'pm/taxi.mp3', duration: 1.01 },
    'touchdown': { file: 'pm/touchdown.mp3', duration: 0.96 },
    'transponder-tara': { file: 'pm/transponder-tara.mp3', duration: 1.78 },
    'unsafe-touchdown': { file: 'pm/unsafe-touchdown.mp3', duration: 1.08 }
  };
  const PM_FLOW_AUDIO = {
    approach: {
      baro: 'altimeters-set', nav: 'nav-tuned', autobrake: 'autobrake-set',
      lights: 'landing-lights-on', transponder: 'transponder-tara'
    },
    landing: {
      start: 'start-switches-cont', speedbrake: 'speedbrake-armed',
      gear: 'gear-down', flaps: 'flaps-set'
    },
    afterLanding: {
      autobrake_off: 'autobrake-off', speedbrake_down: 'speedbrake-down',
      flaps_up: 'flaps-up', lights_off: 'landing-lights-off'
    }
  };
  const PM_CHECK_AUDIO = {
    approach: { altimeters: 'altimeters-set', rwy_autobrake: 'rwy-autobrake-verified' },
    landing: {
      start: 'start-switches-cont', altimeters: 'altimeters-set',
      speedbrake: 'speedbrake-armed', gear: 'gear-down', flaps: 'flaps-green'
    },
    afterLanding: {
      autobrake_off: 'autobrake-off', speedbrake_down: 'speedbrake-down',
      flaps_up: 'flaps-up', lights_off: 'landing-lights-off'
    }
  };
  const PM_STATE_AUDIO = {
    'after-landing-complete': 'after-landing-complete',
    'landing-checklist-start': 'landing-checklist-start',
    'landing-complete': 'landing-checklist-complete',
    'flare': 'flare',
    'retard': 'retard',
    'cat1-retard-assist': 'retard',
    'cat1-assist-engage': 'cat1-assist',
    'cat1-flare-assist': 'cat1-flare',
    'unsafe-touchdown': 'unsafe-touchdown',
    'touchdown-unsuccessful': 'landing-not-successful',
    'touchdown': 'touchdown',
    'reverse-stow': 'reverse-stow',
    'runway-overrun': 'runway-overrun',
    'runway-excursion': 'runway-excursion',
    'taxi': 'taxi',
    'parked': 'parked',
    'ap-disconnect': 'ap-disconnect'
  };
  function pmVoiceClipFor(name, source = 'state') {
    if (source === 'mode6') return null;
    if (name.startsWith('flow:')) {
      const [, stage, id] = name.split(':');
      return (PM_FLOW_AUDIO[stage] && PM_FLOW_AUDIO[stage][id]) || null;
    }
    if (name.startsWith('check:')) {
      const [, stage, id] = name.split(':');
      return (PM_CHECK_AUDIO[stage] && PM_CHECK_AUDIO[stage][id]) || null;
    }
    return PM_STATE_AUDIO[name] || null;
  }
  // Match perceived levels, not peaks. The gear lock is 13 LU louder than
  // the spoken minimums clip before mixing. Leave room for concurrent cues.
  const SOUND_GAINS = {
    ambience: 0.19, engineLow: 0.21, engineHigh: 0.23, wind: 0.06, rumble: 0.31,
    flaps: 0.20, reverser: 0.32, gearMotor: 0.20,
    click: 0.52, toggle: 0.36, lever: 0.32, starter: 0.12, gearLock: 0.12,
    flapStop: 0.06, chimeComplete: 0.13, warning: 0.14,
    apDisconnect: 0.21, altAlert: 0.23, minimums: 0.78, touchdown: 0.32,
    approachingMinimums: 0.78
  };
  const SOUND_SAMPLES = {
    click: { file: 'click.wav', limit: 5 },
    toggle: { file: 'toggle.wav', limit: 4 },
    lever: { file: 'lever.wav', limit: 4 },
    starter: { file: 'starter.mp3', limit: 2 },
    gearLock: { file: 'gear-lock.wav', limit: 3 },
    flapStop: { file: 'lever.wav', limit: 2 },
    chimeComplete: { file: 'chime-complete.mp3', limit: 2 },
    warning: { file: 'warning.wav', limit: 2 },
    apDisconnect: { file: 'ap-disconnect.mp3', limit: 2 },
    altAlert: { file: 'alt-alert.mp3', limit: 2 },
    minimums: { file: 'minimums.mp3', limit: 2 },
    approachingMinimums: { file: 'approaching-minimums.mp3', limit: 1 },
    touchdown: { file: 'touchdown.mp3', limit: 2 }
  };
  RADIO_ALT_CALLOUTS.forEach((c) => {
    SOUND_GAINS[c.name] = SOUND_GAINS.minimums;
    SOUND_SAMPLES[c.name] = { file: c.file, limit: 1 };
  });
  Object.keys(PM_VOICE_CLIPS).forEach((id) => {
    const name = `pm:${id}`;
    SOUND_GAINS[name] = SOUND_GAINS.minimums;
    SOUND_SAMPLES[name] = { file: PM_VOICE_CLIPS[id].file, limit: 1 };
  });
  const SOUND_LOOP_FILES = {};
  Object.keys(SOUND_LOOPS).forEach((name) => { SOUND_LOOP_FILES[SOUND_LOOPS[name]] = name; });
  const SOUND_FILES = Array.from(new Set(Object.values(SOUND_LOOPS).concat(
    Object.values(SOUND_SAMPLES).map((def) => def.file), ['gear-motor.mp3']
  )));
  const SOUND_COOLDOWNS = {
    chimeComplete: 800, warning: 300, apDisconnect: 400,
    altAlert: 1200, minimums: 1000, touchdown: 500, starter: 500
  };
  const soundNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

  const sound = {
    ctx: null, bus: null, sfx: null,
    muted: false, audioStarted: false, _paused: false, _visible: true,
    _mode: 'html', _preloaded: false, _ctxFailed: false,
    _AudioCtor: null, _resumePending: false, _resumeAt: 0, _resumeRetryAt: 0,
    _suspendPending: false, _ctxGen: 0, _resumeOnShow: false,
    _raw: null, _buffers: null, _decoding: null, _loopNodes: null,
    _loopVol: null, _loopRate: null, _loopGainSet: null, _loopRateSet: null,
    _voices: null, _synth: null, _gearVoice: null, _gearMotorVol: 0,
    _gearMotorEnded: false,
    _htmlReady: false, _htmlLoops: null, _htmlGear: null, _htmlPools: null, _htmlIdx: null,
    _htmlLoopRetryAt: 0, _htmlGearRetryAt: 0, _sfxOn: false,
    _radioCache: null, _radioBuffers: null, _radioSeq: 0,
    _radioHtmlList: null, _radioHtmlCurrent: null,
    _pmPlaying: null,
    _lastPlay: null,

    _ensureContext() {
      if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
      if (this.ctx) {
        this._gearVoice = null;
        this._resumePending = this._suspendPending = false;
        this._radioBuffers = null;
        this._radioCache = null;
        this._ctxGen++;
      }
      if (this._ctxFailed || !this._AudioCtor) return null;
      try {
        const ctx = new this._AudioCtor();
        const bus = ctx.createGain();
        bus.gain.value = 1;
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 2.5;
        compressor.attack.value = 0.01;
        compressor.release.value = 0.25;
        const master = ctx.createGain();
        master.gain.value = 0.9;
        const sfx = ctx.createGain();
        sfx.gain.value = 0;
        bus.connect(compressor);
        compressor.connect(master);
        master.connect(ctx.destination);
        sfx.connect(bus);
        this.ctx = ctx;
        this.bus = bus;
        this.sfx = sfx;
        this._loopNodes = {};
        this._voices = [];
        this._synth = new Set();
        this._loopGainSet = {};
        this._loopRateSet = {};
        this._sfxOn = false;
        return ctx;
      } catch (err) {
        this.ctx = null; this.bus = null; this.sfx = null;
        this._ctxFailed = true;
        return null;
      }
    },

    _setSfx(on) {
      if (!this.sfx || !this.ctx) return;
      if (this._sfxOn === on) return;
      this._sfxOn = on;
      const t = this.ctx.currentTime;
      try {
        this.sfx.gain.cancelScheduledValues(t);
        if (on) this.sfx.gain.setTargetAtTime(1, t, 0.008);
        else this.sfx.gain.setValueAtTime(0, t);
      } catch (err) {}
    },

    _resumeContext(force) {
      const ctx = this.ctx;
      if (!ctx || ctx.state === 'closed' || !this._visible || this.muted) return;
      const now = soundNow();
      if (ctx.state === 'running' && !this._suspendPending) {
        this._resumePending = false;
        return;
      }
      if (!force && (now < this._resumeRetryAt || (this._resumePending && now - this._resumeAt < 1200))) return;
      const gen = ++this._ctxGen;
      this._resumePending = true;
      this._resumeAt = now;
      this._suspendPending = false;
      let p = null;
      try { p = ctx.resume(); } catch (err) {
        this._resumePending = false;
        this._resumeRetryAt = now + 1500;
        return;
      }
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (this._ctxGen !== gen) return;
          this._resumePending = false;
          if (!this._visible || this.muted) this._suspendContext();
        }, () => {
          if (this._ctxGen !== gen) return;
          this._resumePending = false;
          this._resumeRetryAt = soundNow() + 1500;
        });
      } else this._resumePending = false;
    },

    _suspendContext() {
      const ctx = this.ctx;
      if (!ctx || ctx.state === 'closed') return;
      const gen = ++this._ctxGen;
      this._resumePending = false;
      this._suspendPending = true;
      let p = null;
      try { p = ctx.suspend(); } catch (err) { this._suspendPending = false; return; }
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (this._ctxGen !== gen) return;
          this._suspendPending = false;
          if (this._visible && !this.muted) this._resumeContext();
        }, () => {
          if (this._ctxGen === gen) this._suspendPending = false;
        });
      } else this._suspendPending = false;
    },

    ensure(fromGesture) {
      const ctx = this._ensureContext();
      if (ctx) {
        if (this._visible && !this.muted) this._resumeContext(!!fromGesture);
        if (this._mode === 'webaudio') this._ensureBuffers();
      } else if (this._mode === 'webaudio' && this._ctxFailed) {
        this._mode = 'html';
        this._initHtml();
      }
      if (!this.muted && this._visible) {
        if (!this._paused) {
          this.audioStarted = true;
          if (this._mode === 'webaudio') this._startWebLoops(); else this._startLoops(fromGesture);
          this._setSfx(true);
        } else {
          this._setSfx(false);
        }
      }
      return !!ctx;
    },

    _startWebLoops() {
      if (this._mode !== 'webaudio' || !this._loopNodes) return;
      Object.keys(SOUND_LOOPS).forEach((name) => this._ensureLoopNode(name));
    },

    _ensureLoopNode(name) {
      if (this._mode !== 'webaudio' || !this.ctx || !this.bus || !this._loopNodes || this._loopNodes[name]) return;
      const buf = this._buffers && this._buffers[SOUND_LOOPS[name]];
      if (!buf) return;
      try {
        const source = this.ctx.createBufferSource();
        source.buffer = buf;
        source.loop = true;
        source.loopStart = 0;
        source.loopEnd = buf.duration;
        const gain = this.ctx.createGain();
        // A slow decode can complete after the flight mix has already risen.
        gain.gain.value = 0;
        source.playbackRate.value = this._loopRate[name];
        source.connect(gain);
        gain.connect(this.bus);
        source.start(0);
        this._loopNodes[name] = { source, gain };
        this._loopGainSet[name] = 0;
        this._loopRateSet[name] = this._loopRate[name];
      } catch (err) {}
    },

    _fetchRaw(file) {
      if (this._mode !== 'webaudio' || !this._raw) return;
      let entry = this._raw[file];
      if (!entry) entry = this._raw[file] = { state: 'idle', data: null, attempts: 0, retryAt: 0 };
      if (entry.state === 'loading' || entry.state === 'ready' || entry.attempts >= 3) return;
      entry.state = 'loading';
      entry.attempts += 1;
      let p = null;
      try { p = fetch(SOUND_BASE + file); } catch (err) {
        entry.state = 'failed';
        entry.retryAt = soundNow() + Math.min(8000, 1500 * Math.pow(2, entry.attempts));
        return;
      }
      p.then((res) => {
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
        return res.arrayBuffer();
      }).then((data) => {
        entry.state = 'ready';
        entry.data = data;
        if (this.ctx) this._decodeFile(file);
      }, () => {
        entry.state = 'failed';
        entry.data = null;
        entry.retryAt = soundNow() + Math.min(8000, 1500 * Math.pow(2, entry.attempts));
      });
    },

    _decodeFile(file) {
      if (this._mode !== 'webaudio' || !this.ctx || !this._buffers || this._buffers[file] || this._decoding[file]) return;
      const entry = this._raw && this._raw[file];
      if (!entry || entry.state !== 'ready' || !entry.data) return;
      this._decoding[file] = true;
      let p = null;
      try { p = this.ctx.decodeAudioData(entry.data.slice(0)); } catch (err) { p = null; }
      if (!p || typeof p.then !== 'function') {
        this._decoding[file] = false;
        entry.state = 'failed';
        entry.data = null;
        entry.attempts = 3;
        return;
      }
      p.then((buf) => {
        this._decoding[file] = false;
        if (!buf || !this.ctx) return;
        this._buffers[file] = buf;
        entry.data = null;
        const loopName = SOUND_LOOP_FILES[file];
        if (loopName) this._ensureLoopNode(loopName);
      }, () => {
        this._decoding[file] = false;
        entry.state = 'failed';
        entry.data = null;
        entry.attempts = 3;
      });
    },

    _ensureBuffers() {
      if (this._mode !== 'webaudio' || !this.ctx || !this._raw) return;
      const now = soundNow();
      SOUND_FILES.forEach((file) => {
        if (this._buffers[file] || this._decoding[file]) return;
        const entry = this._raw[file];
        if (entry && entry.state === 'ready') { this._decodeFile(file); return; }
        if (!entry || entry.state === 'idle') { this._fetchRaw(file); return; }
        if (entry.state === 'failed' && entry.attempts < 3 && now >= entry.retryAt) this._fetchRaw(file);
      });
    },

    _initHtml() {
      if (this._htmlReady) return;
      this._htmlReady = true;
      if (typeof Audio === 'undefined') return;
      this._htmlLoops = {};
      this._htmlPools = {};
      this._htmlIdx = {};
      Object.keys(SOUND_LOOPS).forEach((name) => {
        const a = this._makeHtmlAudio(SOUND_LOOPS[name], true);
        if (!a) return;
        a.volume = 0;
        this._htmlLoops[name] = a;
      });
      this._htmlGear = this._makeHtmlAudio('gear-motor.mp3', false);
      if (this._htmlGear) {
        this._htmlGear.volume = 0;
        this._htmlGear.addEventListener('ended', () => { this._gearMotorEnded = true; });
      }
      Object.keys(SOUND_SAMPLES).forEach((name) => {
        const def = SOUND_SAMPLES[name];
        const pool = [];
        for (let i = 0; i < (def.limit || 3); i++) {
          const a = this._makeHtmlAudio(def.file, false);
          if (!a) continue;
          a.volume = 0;
          pool.push(a);
        }
        if (pool.length) this._htmlPools[name] = pool;
        this._htmlIdx[name] = 0;
      });
    },

    _makeHtmlAudio(file, loop) {
      try {
        const a = new Audio();
        a.preload = 'auto';
        a.loop = !!loop;
        this._htmlPitch(a);
        a.src = SOUND_BASE + file;
        a.addEventListener('error', () => {}, { once: true });
        if (typeof a.load === 'function') a.load();
        return a;
      } catch (err) { return null; }
    },

    _htmlPitch(a) {
      try {
        a.preservesPitch = false;
        a.webkitPreservesPitch = false;
        a.mozPreservesPitch = false;
      } catch (err) {}
    },

    _startLoops(force) {
      if (!this._htmlLoops || !this.audioStarted || this.muted || !this._visible || this._paused) return;
      const now = soundNow();
      if (!force && now < this._htmlLoopRetryAt) return;
      let blocked = false;
      Object.keys(this._htmlLoops).forEach((name) => {
        const a = this._htmlLoops[name];
        if (!a || !a.paused) return;
        let p = null;
        try { p = a.play(); } catch (err) { blocked = true; return; }
        if (p && typeof p.then === 'function') {
          p.then(() => { this._htmlLoopRetryAt = 0; }, () => {
            blocked = true;
            this._htmlLoopRetryAt = soundNow() + 1500;
          });
        }
      });
      if (blocked) this._htmlLoopRetryAt = now + 1500;
    },

    preload() {
      if (this._preloaded) return;
      this._preloaded = true;
      this._visible = !(typeof document !== 'undefined' && document.hidden);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          const visible = !document.hidden;
          if (visible === this._visible) return;
          if (!visible) {
            this._resumeOnShow = this.audioStarted && !this.muted;
            this._visible = false;
            this._quietAll(true);
          } else {
            this._visible = true;
            this.audioStarted = false;
            const restore = this._resumeOnShow && !this.muted;
            this._resumeOnShow = false;
            if (restore) {
              this.audioStarted = true;
              if (this._mode === 'webaudio') this._startWebLoops(); else this._startLoops(true);
              this._setSfx(!this._paused);
              this._resumeContext();
            }
          }
        });
      }
      this._lastPlay = {};
      this._loopVol = {};
      this._loopRate = {};
      Object.keys(SOUND_LOOPS).forEach((name) => {
        this._loopVol[name] = 0;
        this._loopRate[name] = 1;
      });
      this._AudioCtor = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      const canFetch = typeof fetch === 'function' && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
      if (canFetch && this._AudioCtor) {
        this._mode = 'webaudio';
        this._raw = {};
        this._buffers = {};
        this._decoding = {};
        this._loopNodes = {};
        this._voices = [];
        this._synth = new Set();
        this._loopGainSet = {};
        this._loopRateSet = {};
        SOUND_FILES.forEach((file) => this._fetchRaw(file));
      } else {
        this._mode = 'html';
        this._initHtml();
      }
    },

    _playBuffer(file, gain, rate, limit, tag) {
      if (!this.ctx || !this.bus || !this._buffers) return false;
      const buf = this._buffers[file];
      if (!buf) return false;
      const same = this._voices.filter((v) => v.tag === tag);
      if (same.length >= limit) this._stopVoice(same[0]);
      if (this._voices.length >= 24) this._stopVoice(this._voices[0]);
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;
        const g = this.ctx.createGain();
        const now = this.ctx.currentTime;
        const dur = Math.max(0.02, buf.duration / rate);
        const attack = Math.min(0.004, dur / 4);
        const release = Math.min(0.012, dur / 4);
        const level = Math.max(0.0001, gain);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(level, now + attack);
        g.gain.setValueAtTime(level, now + Math.max(attack, dur - release));
        g.gain.linearRampToValueAtTime(0.0001, now + dur);
        src.connect(g);
        g.connect(this.bus);
        const voice = { src, gain: g, tag, stopped: false };
        this._voices.push(voice);
        src.onended = () => {
          this._removeVoice(voice);
          try { g.disconnect(); } catch (err) {}
        };
        try { src.start(now); } catch (err) {
          this._removeVoice(voice);
          try { g.disconnect(); } catch (e) {}
          return false;
        }
        return true;
      } catch (err) { return false; }
    },

    _removeVoice(v) {
      const i = this._voices ? this._voices.indexOf(v) : -1;
      if (i >= 0) this._voices.splice(i, 1);
    },

    _stopVoice(v, immediate) {
      if (!v || v.stopped) return;
      v.stopped = true;
      this._removeVoice(v);
      const now = this.ctx ? this.ctx.currentTime : 0;
      try {
        if (v.gain) {
          v.gain.gain.cancelScheduledValues(now);
          if (immediate) v.gain.gain.setValueAtTime(0, now);
          else v.gain.gain.setTargetAtTime(0.0001, now, 0.008);
        }
        v.src.stop(immediate ? now : now + 0.03);
        if (immediate) v.src.disconnect();
      } catch (err) {}
    },

    _stopVoices(exceptTag, immediate) {
      if (!this._voices) return;
      this._voices.slice().forEach((v) => {
        if (!exceptTag || v.tag !== exceptTag) this._stopVoice(v, immediate);
      });
    },

    stopSample(name) {
      if (this._voices) {
        this._voices.filter((v) => v.tag === name).forEach((v) => this._stopVoice(v, true));
      }
      const pool = this._htmlPools && this._htmlPools[name];
      if (pool) pool.forEach((a) => {
        try {
          if (!a.paused) a.pause();
          if (a.currentTime !== 0) a.currentTime = 0;
          if (a.volume !== 0) a.volume = 0;
        } catch (err) {}
      });
    },

    stopRadioCallouts() {
      RADIO_CALL_NAMES.forEach((name) => this.stopSample(name));
      if (this._lastPlay) RADIO_CALL_NAMES.forEach((name) => { delete this._lastPlay[name]; });
    },

    isSampleActive(name) {
      if (this._voices && this._voices.some((v) => v.tag === name && !v.stopped)) return true;
      const pool = this._htmlPools && this._htmlPools[name];
      return !!(pool && pool.some((a) => !a.paused && !a.ended));
    },

    _trackSynth(src) {
      if (!this._synth) this._synth = new Set();
      this._synth.add(src);
      src.onended = () => { if (this._synth) this._synth.delete(src); };
    },

    _killSynth() {
      if (!this._synth) return;
      this._synth.forEach((src) => {
        src.onended = null;
        try { src.stop(0); } catch (err) {}
        try { src.disconnect(); } catch (err) {}
      });
      this._synth.clear();
    },

    stopRadio() {
      this._radioSeq = (this._radioSeq || 0) + 1;
      if (this._voices) {
        this._voices.filter((v) => v.tag === 'radio').forEach((v) => this._stopVoice(v, true));
      }
      if (this._radioHtmlList) {
        this._radioHtmlList.forEach((a) => {
          try {
            if (!a.paused) a.pause();
            if (a.currentTime !== 0) a.currentTime = 0;
            if (a.volume !== 0) a.volume = 0;
          } catch (err) {}
        });
        this._radioHtmlList = null;
      }
      this._radioHtmlCurrent = null;
    },

    _playRadioHtml(paths, opts, token) {
      this._initHtml();
      if (typeof Audio === 'undefined') return false;
      const gainValue = clamp(Number(opts && opts.gain != null ? opts.gain : 0.8) || 0, 0, 1);
      if (gainValue <= 0) return false;
      const list = paths.map((src) => {
        try {
          const a = new Audio();
          a.preload = 'auto';
          a.volume = 0;
          a.src = src;
          if (typeof a.load === 'function') a.load();
          return a;
        } catch (err) { return null; }
      }).filter(Boolean);
      if (!list.length) return false;
      this._radioHtmlList = list;
      let index = 0;
      const playNext = () => {
        if (token !== this._radioSeq || this._paused || this.muted || !this._visible) return;
        if (index >= list.length) {
          this._radioHtmlCurrent = null;
          this._radioHtmlList = null;
          return;
        }
        const a = list[index++];
        this._radioHtmlCurrent = a;
        a.volume = gainValue;
        let advanced = false;
        const advance = () => {
          if (advanced) return;
          advanced = true;
          if (this._radioHtmlCurrent === a) this._radioHtmlCurrent = null;
          playNext();
        };
        a.addEventListener('ended', advance, { once: true });
        a.addEventListener('error', advance, { once: true });
        try {
          const p = a.play();
          if (p && typeof p.catch === 'function') p.catch(() => advance());
        } catch (err) { advance(); }
      };
      playNext();
      return true;
    },

    playRadio(paths, opts) {
      const list = (Array.isArray(paths) ? paths : [paths])
        .filter((src) => typeof src === 'string' && src);
      if (!list.length) return false;
      if (this.muted || this._paused || !this._visible) {
        this.stopRadio();
        return false;
      }
      this.ensure();
      this.stopRadio();
      const token = this._radioSeq;
      if (this._mode === 'html') return this._playRadioHtml(list, opts, token);
      if (!this.ctx || !this.bus) return false;
      if (!this._radioBuffers) this._radioBuffers = {};
      if (!this._radioCache) this._radioCache = {};
      const buffers = this._radioBuffers;
      const cache = this._radioCache;
      const load = (src) => {
        if (buffers[src]) return Promise.resolve(buffers[src]);
        if (cache[src]) return cache[src];
        const promise = fetch(src).then((res) => {
          if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
          return res.arrayBuffer();
        }).then((data) => {
          if (!this.ctx) throw new Error('no audio context');
          return this.ctx.decodeAudioData(data);
        }).then((buf) => {
          if (buf) buffers[src] = buf;
          return buf;
        }).catch(() => {
          delete cache[src];
          return null;
        });
        cache[src] = promise;
        return promise;
      };
      Promise.all(list.map(load)).then((loaded) => {
        if (token !== this._radioSeq || this.muted || this._paused || !this._visible) return;
        const ctx = this.ctx;
        if (!ctx || !this.bus || this._mode !== 'webaudio') return;
        const gainValue = clamp(Number(opts && opts.gain != null ? opts.gain : 0.8) || 0, 0, 1);
        if (gainValue <= 0) return;
        let start = ctx.currentTime + 0.04;
        let scheduled = 0;
        loaded.forEach((buf) => {
          if (!buf) return;
          if (scheduled) start += 0.09;
          try {
            const src = ctx.createBufferSource();
            src.buffer = buf;
            const gain = ctx.createGain();
            gain.gain.value = gainValue;
            src.connect(gain);
            gain.connect(this.bus);
            const voice = { src, gain, tag: 'radio', stopped: false };
            this._voices.push(voice);
            src.onended = () => {
              this._removeVoice(voice);
              try { gain.disconnect(); } catch (err) {}
            };
            src.start(start);
            start += Math.max(0.05, buf.duration);
            scheduled++;
          } catch (err) {}
        });
      });
      return true;
    },

    _playHtmlSample(name, gain, rate) {
      const pool = this._htmlPools && this._htmlPools[name];
      if (!pool || !pool.length) return false;
      const start = this._htmlIdx[name] || 0;
      let a = null;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[(start + i) % pool.length];
        if (c && c.paused) {
          a = c;
          this._htmlIdx[name] = (start + i + 1) % pool.length;
          break;
        }
      }
      if (!a) {
        a = pool[start % pool.length];
        this._htmlIdx[name] = (start + 1) % pool.length;
      }
      if (!a) return false;
      this._htmlPitch(a);
      try {
        if (!a.paused) a.pause();
        if (a.currentTime !== 0) a.currentTime = 0;
        a.volume = clamp(gain, 0, 1);
        a.playbackRate = rate;
        const p = a.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return true;
      } catch (err) { return false; }
    },

    playSample(name, opts) {
      if (this.muted || this._paused || !this._visible) return false;
      const def = SOUND_SAMPLES[name];
      if (!def) return false;
      const now = soundNow();
      if (!this._lastPlay) this._lastPlay = {};
      const last = this._lastPlay[name];
      const minGap = opts && opts.cooldown === false ? 0 : Math.max(30, SOUND_COOLDOWNS[name] || 0);
      if (minGap > 0 && last != null && now - last < minGap) return true;
      this._lastPlay[name] = now;
      this.ensure();
      const gain = clamp(Number(opts && opts.gain != null ? opts.gain : SOUND_GAINS[name]) || 0, 0, 1);
      const rate = clamp(Number(opts && opts.rate) || 1, 0.5, 2);
      if (gain <= 0) return false;
      if (this._mode === 'webaudio') {
        const played = this._playBuffer(def.file, gain, rate, def.limit || 3, name);
        if (!played) this._ensureBuffers();
        return played;
      }
      return this._playHtmlSample(name, gain, rate);
    },

    playRadioCallout(name) {
      if (this.muted || this._paused || !this._visible) return false;
      if (!Object.prototype.hasOwnProperty.call(SOUND_SAMPLES, name) ||
          RADIO_CALL_NAMES.indexOf(name) === -1) return false;
      return this.playSample(name, { cooldown: false });
    },

    stopPmCallout() {
      if (this._pmPlaying) {
        this.stopSample(this._pmPlaying);
        this._pmPlaying = null;
      }
    },

    playPmCallout(clipId) {
      const def = PM_VOICE_CLIPS[clipId];
      if (!def) return false;
      this.stopPmCallout();
      const name = `pm:${clipId}`;
      const played = this.playSample(name, { cooldown: false });
      this._pmPlaying = played ? name : null;
      return played;
    },

    _stopHtmlSamples() {
      if (!this._htmlPools) return;
      Object.keys(this._htmlPools).forEach((name) => {
        this._htmlPools[name].forEach((a) => {
          try {
            if (!a.paused) a.pause();
            if (a.currentTime !== 0) a.currentTime = 0;
            if (a.volume !== 0) a.volume = 0;
          } catch (err) {}
        });
      });
    },

    _zeroLoops() {
      if (this.ctx && this._loopNodes) {
        const now = this.ctx.currentTime;
        Object.keys(this._loopNodes).forEach((name) => {
          const node = this._loopNodes[name];
          try {
            node.gain.gain.cancelScheduledValues(now);
            node.gain.gain.setValueAtTime(0, now);
          } catch (err) {}
          this._loopVol[name] = 0;
          this._loopGainSet[name] = 0;
        });
      }
      if (this._loopVol) Object.keys(this._loopVol).forEach((name) => { this._loopVol[name] = 0; });
      if (this._htmlLoops) {
        Object.keys(this._htmlLoops).forEach((name) => {
          const a = this._htmlLoops[name];
          if (!a) return;
          try {
            if (!a.paused) a.pause();
            if (a.currentTime !== 0) a.currentTime = 0;
            if (a.volume !== 0) a.volume = 0;
          } catch (err) {}
        });
      }
    },

    _silenceAll(suspend) {
      this.stopRadio();
      this._killSynth();
      this._setSfx(false);
      this._stopVoices(null, true);
      this._stopGearVoice(true);
      this._gearMotorVol = 0;
      this._zeroLoops();
      const g = this._htmlGear;
      if (g) {
        try {
          if (!g.paused) g.pause();
          if (g.currentTime !== 0) g.currentTime = 0;
          if (g.volume !== 0) g.volume = 0;
        } catch (err) {}
      }
      this._stopHtmlSamples();
      this._pmPlaying = null;
      if (suspend) this._suspendContext();
    },

    setPaused(next) {
      const paused = !!next;
      if (this._paused === paused) return;
      this._paused = paused;
      if (paused) {
        this._silenceAll(false);
      } else if (this.audioStarted && !this.muted && this._visible) {
        if (this._mode === 'webaudio') this._startWebLoops(); else this._startLoops(true);
        this._setSfx(true);
        this._resumeContext();
      }
    },

    _quietAll(suspend) {
      this.audioStarted = false;
      this._silenceAll(suspend);
    },

    silence() {
      this._quietAll(false);
    },

    _startGearVoice() {
      if (this._gearVoice || this._mode !== 'webaudio' || !this.ctx || !this.bus || !this._buffers) return false;
      const buf = this._buffers['gear-motor.mp3'];
      if (!buf) return false;
      try {
        const source = this.ctx.createBufferSource();
        source.buffer = buf;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        source.connect(gain);
        gain.connect(this.bus);
        const v = { source, gain };
        source.onended = () => {
          if (this._gearVoice === v) {
            this._gearVoice = null;
            this._gearMotorEnded = true;
          }
          try { gain.disconnect(); } catch (err) {}
        };
        source.start();
        this._gearVoice = v;
        this._gearMotorVol = 0;
        return true;
      } catch (err) { return false; }
    },

    _stopGearVoice(immediate) {
      this._gearMotorEnded = false;
      if (!this._gearVoice) return;
      const v = this._gearVoice;
      this._gearVoice = null;
      const now = this.ctx ? this.ctx.currentTime : 0;
      try {
        v.gain.gain.cancelScheduledValues(now);
        if (immediate) v.gain.gain.setValueAtTime(0, now);
        else v.gain.gain.setTargetAtTime(0, now, 0.01);
        v.source.stop(immediate ? now : now + 0.04);
        if (immediate) v.source.disconnect();
      } catch (err) {}
    },

    _restartGearMotor() {
      if (this.muted) return;
      if (this._mode === 'webaudio') {
        this._stopGearVoice(false);
        this._gearMotorEnded = false;
        this._startGearVoice();
        this._gearMotorVol = 0;
        return;
      }
      const a = this._htmlGear;
      if (!a) return;
      this._gearMotorEnded = false;
      this._htmlPitch(a);
      try {
        if (!a.paused) a.pause();
        if (a.currentTime !== 0) a.currentTime = 0;
        a.volume = 0;
        a.playbackRate = 1;
      } catch (err) {}
      this._gearMotorVol = 0;
      if (this._visible && this.audioStarted && !this._paused) {
        try {
          const p = a.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => { this._htmlGearRetryAt = soundNow() + 1500; });
          }
        } catch (err) { this._htmlGearRetryAt = soundNow() + 1500; }
      }
    },

    update(dtSeconds, info) {
      if (!this._preloaded) return;
      const dt = Math.max(0, Math.min(0.25, Number(dtSeconds) || 0));
      const sim = info && info.sim ? info.sim : null;
      const paused = !!(info && info.paused);
      if (paused !== this._paused) this.setPaused(paused);
      const flapMoving = !!(info && info.flapMoving);
      const gearTransit = !!(info && info.gearTransit);
      const flaps = clamp(Number(info && info.flaps) || 0, 0, 40);
      const gearNorm = clamp(Number(info && info.gear) || 0, 0, 1);
      const speedbrake = !!(info && info.speedbrake);
      const flapNorm = clamp(flaps / 40, 0, 1);
      const active = this.audioStarted && !this.muted && !paused && this._visible;
      const ias = sim ? Math.max(0, Number(sim.ias) || 0) : 0;
      const n1 = sim ? Math.max(0, Number(sim.n1) || 0) : 0;
      const gs = sim ? Math.max(0, Number(sim.groundSpeed) || 0) : 0;
      const onGround = !!(sim && (sim.onGround || ['rollout', 'taxi', 'overrun', 'unsafe', 'stopped'].includes(sim.phase)));
      const n1Mix = clamp((n1 - 42) / 22, 0, 1);
      const lowWeight = Math.cos(n1Mix * Math.PI / 2);
      const highWeight = Math.sin(n1Mix * Math.PI / 2);
      const rev = sim ? clamp(Number(sim.reverser) || 0, 0, 1) : 0;
      const revN1 = clamp((n1 - 24) / 52, 0, 1);
      const windBase = SOUND_GAINS.wind * clamp(ias / 60, 0, 1) + 0.20 * clamp((ias - 60) / 200, 0, 1);
      const windConfig = 1 + 0.14 * gearNorm + 0.22 * flapNorm + 0.30 * (speedbrake ? 1 : 0);
      const engineRate = clamp(0.82 + ((n1 - 30) / 70) * 0.38, 0.82, 1.2);
      const targets = {
        ambience: active ? SOUND_GAINS.ambience : 0,
        engineLow: active && sim ? lowWeight * SOUND_GAINS.engineLow : 0,
        engineHigh: active && sim ? highWeight * SOUND_GAINS.engineHigh : 0,
        wind: active ? Math.min(windBase * windConfig, 0.32) : 0,
        rumble: active && onGround ? clamp(gs / 120, 0, 1) * SOUND_GAINS.rumble : 0,
        flaps: active && flapMoving ? SOUND_GAINS.flaps : 0,
        reverser: active && sim && sim.phase !== 'air'
          ? SOUND_GAINS.reverser * rev * (0.35 + 0.65 * clamp(gs / 120, 0, 1)) * (0.55 + 0.45 * revN1) : 0
      };
      const rates = {
        ambience: 1,
        engineLow: engineRate,
        engineHigh: engineRate,
        wind: clamp(0.92 + ias / 1500 + 0.03 * flapNorm + 0.05 * (speedbrake ? 1 : 0) - 0.02 * gearNorm, 0.88, 1.08),
        rumble: clamp(0.78 + 0.42 * clamp(gs / 150, 0, 1), 0.78, 1.2),
        flaps: 1,
        reverser: clamp(0.90 + 0.10 * rev + 0.10 * revN1, 0.88, 1.08)
      };
      const k = 1 - Math.exp(-dt / (active ? 0.28 : 0.06));
      const kr = 1 - Math.exp(-dt / 0.35);
      const now = this.ctx ? this.ctx.currentTime : 0;
      const forceZero = !active;
      Object.keys(targets).forEach((name) => {
        const target = targets[name];
        const cur = this._loopVol[name] || 0;
        const raw = forceZero ? 0 : cur + (target - cur) * k;
        const next = target < 0.0005 && raw < 0.0005 ? 0 : raw;
        const curRate = this._loopRate[name] || 1;
        const nextRate = curRate + (rates[name] - curRate) * kr;
        this._loopVol[name] = next;
        this._loopRate[name] = nextRate;
        if (this._mode === 'webaudio') {
          const node = this._loopNodes && this._loopNodes[name];
          if (!node) return;
          if (next === 0) {
            if ((this._loopGainSet[name] || 0) !== 0) {
              try {
                node.gain.gain.cancelScheduledValues(now);
                node.gain.gain.setValueAtTime(0, now);
              } catch (err) {}
              this._loopGainSet[name] = 0;
            }
          } else if (Math.abs((this._loopGainSet[name] || 0) - next) > 0.0008) {
            try { node.gain.gain.setTargetAtTime(next, now, 0.02); } catch (err) {}
            this._loopGainSet[name] = next;
          }
          if (Math.abs((this._loopRateSet[name] || 1) - nextRate) > 0.004) {
            try { node.source.playbackRate.setTargetAtTime(nextRate, now, 0.04); } catch (err) {}
            this._loopRateSet[name] = nextRate;
          }
        } else {
          const a = this._htmlLoops && this._htmlLoops[name];
          if (!a) return;
          if (next === 0) {
            if (a.volume !== 0) { try { a.volume = 0; } catch (err) {} }
          } else if (Math.abs(a.volume - next) > 0.002) {
            try { a.volume = clamp(next, 0, 1); } catch (err) {}
          }
          if (Math.abs(a.playbackRate - nextRate) > 0.005) {
            try { this._htmlPitch(a); a.playbackRate = nextRate; } catch (err) {}
          }
        }
      });
      this._setSfx(active);
      const gearActive = active && gearTransit;
      if (this._mode === 'webaudio') {
        if (gearActive && !this._gearVoice && !this._gearMotorEnded &&
            this._buffers && this._buffers['gear-motor.mp3']) {
          this._startGearVoice();
        }
        if (!gearActive) {
          this._gearMotorVol = 0;
          if (this._gearVoice) this._stopGearVoice(!active);
        } else {
          const cur = this._gearMotorVol || 0;
          const next = cur + (SOUND_GAINS.gearMotor - cur) * (1 - Math.exp(-dt / 0.18));
          this._gearMotorVol = next;
          if (this._gearVoice) {
            try { this._gearVoice.gain.gain.setTargetAtTime(next, now, 0.02); } catch (err) {}
          }
        }
      } else {
        const a = this._htmlGear;
        if (a) {
          const cur = this._gearMotorVol || 0;
          const target = gearActive ? SOUND_GAINS.gearMotor : 0;
          const raw = forceZero ? 0 : cur + (target - cur) * (1 - Math.exp(-dt / 0.18));
          const next = raw < 0.0005 ? 0 : raw;
          this._gearMotorVol = next;
          if (next === 0) {
            if (a.volume !== 0) { try { a.volume = 0; } catch (err) {} }
            try {
              if (!a.paused) a.pause();
              if (a.currentTime !== 0) a.currentTime = 0;
            } catch (err) {}
          } else {
            if (Math.abs(a.volume - next) > 0.002) {
              try { a.volume = clamp(next, 0, 1); } catch (err) {}
            }
            if (gearActive && a.paused && !this._gearMotorEnded) {
              const tnow = soundNow();
              if (tnow >= this._htmlGearRetryAt) {
                try {
                  const p = a.play();
                  if (p && typeof p.catch === 'function') {
                    p.catch(() => { this._htmlGearRetryAt = soundNow() + 1500; });
                  }
                } catch (err) { this._htmlGearRetryAt = tnow + 1500; }
              }
            }
          }
        }
      }
    },

    tone(freq, dur, type = 'sine', gain = 0.08, delay = 0, slideTo = null) {
      if (this.muted || this._paused || !this._visible) return;
      if (!this.ensure() || !this.ctx) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + Math.max(0, delay);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const level = Math.max(0.0001, gain);
      const attack = Math.min(0.008, Math.max(0.002, dur / 4));
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(level, t0 + attack);
      g.gain.setValueAtTime(level, t0 + Math.max(attack + 0.004, dur - 0.01));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.sfx || this.bus);
      this._trackSynth(osc);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    },

    noise(dur, gain = 0.05, delay = 0, freq = 1800) {
      if (this.muted || this._paused || !this._visible) return;
      if (!this.ensure() || !this.ctx) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + Math.max(0, delay);
      const total = Math.max(0.01, dur);
      const len = Math.max(1, Math.floor(ctx.sampleRate * total));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = freq;
      filt.Q.value = 0.8;
      const g = ctx.createGain();
      const level = Math.max(0.0001, gain);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(level, t0 + Math.min(0.005, total / 4));
      g.gain.linearRampToValueAtTime(0.0001, t0 + total);
      src.connect(filt);
      filt.connect(g);
      g.connect(this.sfx || this.bus);
      this._trackSynth(src);
      src.start(t0);
    },

    click() {
      if (this.muted) return;
      if (!this.playSample('click')) {
        this.noise(0.025, 0.035, 0, 2600);
        this.tone(1250, 0.025, 'square', 0.016);
      }
    },
    toggle() {
      if (this.muted) return;
      if (!this.playSample('toggle')) {
        this.tone(520, 0.04, 'triangle', 0.04, 0, 320);
        this.noise(0.035, 0.04, 0, 1600);
      }
    },
    lever() {
      if (this.muted) return;
      if (!this.playSample('lever')) {
        this.tone(170, 0.07, 'triangle', 0.06, 0, 95);
        this.noise(0.05, 0.045, 0, 900);
      }
    },
    starter() {
      if (this.muted) return;
      if (!this.playSample('starter')) {
        this.noise(0.5, 0.05, 0, 320);
        this.tone(58, 0.48, 'sawtooth', 0.04, 0, 98);
      }
    },
    clunk() {
      if (this.muted) return;
      if (!this.playSample('gearLock')) {
        this.tone(86, 0.17, 'sine', 0.11, 0, 48);
        this.noise(0.09, 0.05, 0, 380);
      }
    },
    flapStop() {
      if (this.muted) return;
      if (!this.playSample('flapStop')) this.tone(120, 0.05, 'triangle', 0.035, 0, 80);
    },
    gearStart() {
      if (this.muted) return;
      this.ensure();
      this._restartGearMotor();
    },
    chime() {
      if (this.muted) return;
      if (!this.playSample('chimeComplete')) {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.34, 'sine', 0.07, i * 0.13));
      }
    },
    warn() {
      if (this.muted) return;
      if (!this.playSample('warning')) {
        this.tone(190, 0.16, 'sawtooth', 0.045);
        this.tone(150, 0.18, 'sawtooth', 0.045, 0.18);
      }
    },
    invalid() {
      if (this.muted) return;
      if (!this.playSample('toggle', { gain: 0.16, rate: 0.88 })) {
        this.tone(196, 0.06, 'triangle', 0.028);
        this.tone(155, 0.08, 'triangle', 0.022, 0.065);
      }
    },
    apDisconnect() {
      if (this.muted) return;
      if (!this.playSample('apDisconnect')) {
        this.tone(660, 0.12, 'square', 0.045);
        this.tone(440, 0.18, 'square', 0.045, 0.13);
      }
    },
    altAlert() {
      if (this.muted) return;
      if (!this.playSample('altAlert')) {
        this.tone(950, 0.1, 'sine', 0.05);
        this.tone(950, 0.1, 'sine', 0.05, 0.16);
      }
    },
    minimums() {
      if (this.muted) return;
      if (!this.playSample('minimums')) this.tone(760, 0.22, 'sine', 0.07);
    },
    touchdown(sinkFpm) {
      if (this.muted) return;
      const fpm = Number.isFinite(sinkFpm) ? Math.abs(sinkFpm) : 180;
      const severity = clamp((fpm - 60) / 480, 0, 1);
      const gain = SOUND_GAINS.touchdown * (0.45 + 0.55 * severity);
      const rate = 0.94 + 0.12 * severity;
      if (!this.playSample('touchdown', { gain, rate })) {
        const level = 0.12 * (0.45 + 0.55 * severity);
        this.tone(82, 0.16, 'sine', level, 0, 48);
        this.noise(0.09, level * 0.7, 0, 320);
      }
    },
    identStation() {
      const morse = { E: '.', H: '....', O: '---', Z: '--..' };
      const dot = 0.075, dash = 0.225, intra = 0.075, gap = 0.21, lead = 0.04;
      let t = lead;
      const canPlay = !this.muted && !this._paused && this._visible && this.ensure() && !!this.ctx;
      const ctx = this.ctx;
      for (const ch of activeIdent()) {
        const code = morse[ch];
        for (const sym of code) {
          const d = sym === '.' ? dot : dash;
          if (canPlay) {
            const t0 = ctx.currentTime + t;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(720, t0);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(0.12, t0 + 0.008);
            g.gain.setValueAtTime(0.12, t0 + d - 0.01);
            g.gain.linearRampToValueAtTime(0.0001, t0 + d);
            osc.connect(g);
            g.connect(this.sfx || this.bus);
            this._trackSynth(osc);
            osc.start(t0);
            osc.stop(t0 + d + 0.02);
          }
          t += d + intra;
        }
        t += gap - intra;
      }
      return Math.ceil(t * 1000);
    }
  };

  /* ------------------------------------------------------------------------
     One-time SVG / control decoration
     ------------------------------------------------------------------------ */
  const ENG_GAUGES = [
    { prefix: 'eng1', cx: 56, cy: 87, r: 29, n1: true },
    { prefix: 'eng2', cx: 184, cy: 87, r: 29, n1: true },
    { prefix: 'egt1', cx: 56, cy: 164, r: 29, n1: false },
    { prefix: 'egt2', cx: 184, cy: 164, r: 29, n1: false },
    { prefix: 'n2_1', cx: 56, cy: 242, r: 29, n1: false },
    { prefix: 'n2_2', cx: 184, cy: 242, r: 29, n1: false }
  ];
  const ENG_GAUGE_MAX = { eng1: 100, eng2: 100, egt1: 1000, egt2: 1000, n2_1: 100, n2_2: 100 };

  function n1BugPath(cx, cy, r, pct) {
    const a = clamp(pct, 0, 100) / 100 * Math.PI;
    const ux = Math.cos(a), uy = Math.sin(a), tx = -uy, ty = ux;
    const tipx = cx + ux * (r + 1), tipy = cy + uy * (r + 1);
    const bx = cx + ux * (r + 7), by = cy + uy * (r + 7);
    const w1x = bx + tx * 4, w1y = by + ty * 4, w2x = bx - tx * 4, w2y = by - ty * 4;
    return `M ${w1x.toFixed(1)} ${w1y.toFixed(1)} L ${tipx.toFixed(1)} ${tipy.toFixed(1)} L ${w2x.toFixed(1)} ${w2y.toFixed(1)}`;
  }

  function gaugeHtml(g) {
    const { cx, cy, r } = g;
    let ticks = '';
    let labels = '';
    for (let i = 0; i <= 10; i++) {
      const a = (i * 18 * Math.PI) / 180;
      const c = Math.cos(a), s = Math.sin(a);
      const x1 = (cx + (r - 4) * c).toFixed(1), y1 = (cy + (r - 4) * s).toFixed(1);
      const x2 = (cx + r * c).toFixed(1), y2 = (cy + r * s).toFixed(1);
      ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#f2f2f2" stroke-width="${i % 5 === 0 ? 1.4 : 0.95}"/>`;
      if (g.n1 && i % 2 === 0) {
        const lr = r - 9.5;
        const lx = cx + lr * c, ly = cy + lr * s + 2.4;
        labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" fill="#eef5fb" font-size="7.2" font-weight="700" text-anchor="middle">${i}</text>`;
      }
    }
    // Green N1 reference bug; its position is updated live in renderDU.
    let bug = '';
    if (g.n1) {
      bug = `<path id="${g.prefix}Bug" d="${n1BugPath(cx, cy, r, 90)}" fill="none" stroke="#50ff46" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    // Red maximum ticks at the left end of every scale.
    const red1a = (172 * Math.PI) / 180, red2a = (178 * Math.PI) / 180;
    const red = `<line x1="${(cx + (r + 1) * Math.cos(red1a)).toFixed(1)}" y1="${(cy + (r + 1) * Math.sin(red1a)).toFixed(1)}" x2="${(cx + (r + 5) * Math.cos(red1a)).toFixed(1)}" y2="${(cy + (r + 5) * Math.sin(red1a)).toFixed(1)}" stroke="#ff4b3e" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="${(cx + (r + 1) * Math.cos(red2a)).toFixed(1)}" y1="${(cy + (r + 1) * Math.sin(red2a)).toFixed(1)}" x2="${(cx + (r + 5) * Math.cos(red2a)).toFixed(1)}" y2="${(cy + (r + 5) * Math.sin(red2a)).toFixed(1)}" stroke="#ff4b3e" stroke-width="1.6" stroke-linecap="round"/>`;
    return `<path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 0 ${cx + r} ${cy}" fill="none" stroke="#2a3b49" stroke-width="5.5" opacity=".85"/>
      <path id="${g.prefix}Sector" d="" fill="#89a7bd" opacity=".62"/>
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 0 ${cx + r} ${cy}" fill="none" stroke="#e8f1f8" stroke-width="1.35" stroke-linecap="round"/>
      ${ticks}${labels}${bug}${red}
      <line id="${g.prefix}Ptr" x1="${cx}" y1="${cy}" x2="${cx + r}" y2="${cy}" stroke="#f7fafc" stroke-width="1.9" stroke-linecap="round"/>`;
  }

  function initStaticUi() {
    // PFD pitch ladder in horizon-local coordinates (y=0 is the horizon, 3.6 px/deg).
    let ladder = '';
    for (let p = -30; p <= 30; p += 2.5) {
      if (p === 0) continue;
      const y = -p * 3.6; // horizon-local y: 0 at horizon, negative above
      const absP = Math.abs(p);
      const major = Math.abs(p / 5 - Math.round(p / 5)) < 1e-6;
      if (!major) {
        ladder += `<path d="M ${(-5 - 8).toFixed(1)} ${y.toFixed(1)} H -5 M 5 ${y.toFixed(1)} H ${(5 + 8).toFixed(1)}" stroke-width=".85" opacity=".6"/>`;
        continue;
      }
      const len = absP === 10 ? 32 : absP === 20 || absP === 30 ? 22 : 20;
      const gap = 7;
      ladder += `<path d="M ${-gap - len} ${y.toFixed(1)} H ${-gap} M ${gap} ${y.toFixed(1)} H ${gap + len}"/>`;
      if (absP === 10 || absP === 20) {
        const label = String(absP);
        ladder += `<text x="${len + 10}" y="${(y + 2.6).toFixed(1)}" fill="#f2f2f2" stroke="none" font-size="7.0" font-weight="700">${label}</text>`;
        ladder += `<text x="${-len - 10}" y="${(y + 2.6).toFixed(1)}" fill="#f2f2f2" stroke="none" font-size="7.0" font-weight="700" text-anchor="end">${label}</text>`;
      }
    }
    dom.pitchLadder.innerHTML = ladder;

    // PFD fixed bank scale around the attitude centre.
    const BR = 78;
    const bEnd = (BR * Math.sin((60 * Math.PI) / 180)).toFixed(1);
    const bTop = (138 - BR * Math.cos((60 * Math.PI) / 180)).toFixed(1);
    let bankSvg = `<path d="M${(140 - Number(bEnd)).toFixed(1)} ${bTop} A${BR} ${BR} 0 0 1 ${(140 + Number(bEnd)).toFixed(1)} ${bTop}" fill="none" stroke-width="1.05" opacity=".92"/>`;
    [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].forEach((deg) => {
      const a = (deg * Math.PI) / 180;
      const major = deg === 0 || Math.abs(deg) === 30 || Math.abs(deg) === 60;
      const r1 = BR, r2 = major ? BR - 8 : BR - 5;
      const x1 = 140 + r1 * Math.sin(a), y1 = 138 - r1 * Math.cos(a);
      const x2 = 140 + r2 * Math.sin(a), y2 = 138 - r2 * Math.cos(a);
      bankSvg += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke-width="${major ? 1.25 : 0.8}" opacity="${major ? 0.95 : 0.72}"/>`;
    });
    dom.pfdBankScale.innerHTML = bankSvg;

    // PFD compass arc ticks (static around the arc; the group is rotated in renderPFD).
    const HCX = 140, HCY = 374, HR = 96;
    let hdgTicks = '';
    for (let h = 0; h < 360; h += 5) {
      const a = (h * Math.PI) / 180;
      const s = Math.sin(a), c = Math.cos(a);
      const major = h % 10 === 0;
      const r1 = major ? HR - 8 : HR - 4;
      hdgTicks += `<line x1="${(HCX + r1 * s).toFixed(1)}" y1="${(HCY - r1 * c).toFixed(1)}" x2="${(HCX + HR * s).toFixed(1)}" y2="${(HCY - HR * c).toFixed(1)}" stroke-width="${major ? 1.15 : 0.75}" opacity="${major ? 0.95 : 0.65}"/>`;
      if (major) {
        const lr = HR - 16;
        const lx = HCX + lr * s, ly = HCY - lr * c;
        const txt = h === 0 ? '36' : String(h / 10);
        hdgTicks += `<text x="${lx.toFixed(1)}" y="${(ly + 2.5).toFixed(1)}" stroke="none" font-size="7.2" font-weight="700" text-anchor="middle" transform="rotate(${h} ${lx.toFixed(1)} ${ly.toFixed(1)})">${txt}</text>`;
      }
    }
    dom.hdgTapeTicks.innerHTML = hdgTicks;

    // ND range rings: 5 and 10 NM.
    dom.ndRings.innerHTML = [ND_SCALE * 5, ND_SCALE * 10].map((r) => `<circle cx="${ND_CX}" cy="${ND_CY}" r="${r.toFixed(1)}"/>`).join('');

    // ND compass arc (heading-up, rotated in renderND).
    const cx = ND_CX, cy = ND_CY, R = 184;
    let rose = '';
    for (let h = 0; h < 360; h += 5) {
      const a = (h * Math.PI) / 180;
      const s = Math.sin(a), c = Math.cos(a);
      const major = h % 30 === 0, medium = h % 10 === 0;
      const len = major ? 11 : medium ? 7 : 4;
      const r1 = R - len;
      rose += `<line x1="${(cx + r1 * s).toFixed(1)}" y1="${(cy - r1 * c).toFixed(1)}" x2="${(cx + R * s).toFixed(1)}" y2="${(cy - R * c).toFixed(1)}" stroke-width="${major ? 1.5 : medium ? 1.05 : 0.75}" opacity="${major ? 1 : medium ? 0.85 : 0.55}"/>`;
      if (major) {
        const lr = R - 22;
        const lx = cx + lr * s, ly = cy - lr * c;
        const txt = h === 0 ? '36' : String(h / 10);
        rose += `<text x="${lx.toFixed(1)}" y="${(ly + 3.0).toFixed(1)}" stroke="none" font-size="9.0" font-weight="700" text-anchor="middle" transform="rotate(${h} ${lx.toFixed(1)} ${ly.toFixed(1)})">${txt}</text>`;
      }
    }
    dom.ndRoseTicks.innerHTML = rose;

    // ND route waypoint symbols and labels. The active next waypoint is drawn
    // separately by #ndWpt so its distance readout can follow it.
    const routePts = ROUTE_POINTS.map((wp) => {
      const lbl = wp.label;
      const sym = wp.id === 'RWY21'
        ? `<path d="M-4.4 -2.5 H4.4 M-4.4 2.5 H4.4 M-1.5 -2.5 V2.5 M1.5 -2.5 V2.5" fill="none" stroke="#ff4dff" stroke-width="1.0"/>`
        : `<path d="M0 -4 L1.2 -1.2 L4 0 L1.2 1.2 L0 4 L-1.2 1.2 L-4 0 L-1.2 -1.2Z" fill="#ff4dff" stroke="#ff4dff" stroke-width=".55"/>`;
      return `<g class="nd-wp" data-wp="${wp.id}">${sym}<text class="nd-wp-label" x="${lbl.dx}" y="${lbl.dy}" text-anchor="${lbl.anchor}" fill="#ff4dff" font-size="7.2" font-weight="700" stroke="#000000" stroke-width="1.25" paint-order="stroke">${wp.name}</text></g>`;
    }).join('');
    dom.ndRoutePoints.innerHTML = routePts;
    dom.wpGroups = {};
    $$('.nd-wp', dom.ndRoutePoints).forEach((g) => { dom.wpGroups[g.dataset.wp] = g; });

    // Engine display gauges.
    dom.eng1Gauge.innerHTML = gaugeHtml(ENG_GAUGES[0]);
    dom.eng2Gauge.innerHTML = gaugeHtml(ENG_GAUGES[1]);
    dom.egt1Gauge.innerHTML = gaugeHtml(ENG_GAUGES[2]);
    dom.egt2Gauge.innerHTML = gaugeHtml(ENG_GAUGES[3]);
    dom.n2_1Gauge.innerHTML = gaugeHtml(ENG_GAUGES[4]);
    dom.n2_2Gauge.innerHTML = gaugeHtml(ENG_GAUGES[5]);
    ENG_GAUGES.forEach((g) => {
      dom[g.prefix + 'Sector'] = document.getElementById(g.prefix + 'Sector');
      dom[g.prefix + 'Ptr'] = document.getElementById(g.prefix + 'Ptr');
      if (g.n1) dom[g.prefix + 'Bug'] = document.getElementById(g.prefix + 'Bug');
    });
    dom.eng1N1 = document.getElementById('eng1N1');
    dom.eng2N1 = document.getElementById('eng2N1');

    // EIS flap position dial (9 detents over 315 degrees, UP at left), moved below FF box.
    const fcx = 184, fcy = 323, fr = 24;
    let gate = '';
    for (let i = 0; i < FLAP_VALUES.length; i++) {
      const a = ((180 + (i * 315) / (FLAP_VALUES.length - 1)) * Math.PI) / 180;
      const c = Math.cos(a), s = Math.sin(a);
      gate += `<line x1="${(fcx + (fr - 3) * c).toFixed(1)}" y1="${(fcy + (fr - 3) * s).toFixed(1)}" x2="${(fcx + fr * c).toFixed(1)}" y2="${(fcy + fr * s).toFixed(1)}" stroke="#f2f2f2" stroke-width="${i === 0 || i === 8 ? 1.6 : 1.1}"/>`;
      const lr = fr - 7.6;
      gate += `<text x="${(fcx + lr * c).toFixed(1)}" y="${(fcy + lr * s + 1.8).toFixed(1)}" fill="#7de8fb" font-size="5.7" font-weight="700" text-anchor="middle">${FLAP_LABELS[i]}</text>`;
    }
    gate += '<g id="duFlapPtr" transform="rotate(-90 184 323)"><polygon points="184,310 181.5,315 186.5,315" fill="#f2f2f2" stroke="#020406" stroke-width=".6"/></g>';
    dom.duFlapGate.innerHTML = gate;
    dom.duFlapPtr = document.getElementById('duFlapPtr');

    // Autobrake selector: detent ticks, labels and knob rotation all derive
    // from AB_DETENTS. Positions are percentages of the 180x140 face artwork
    // so the whole selector scales cleanly with the P2 panel.
    const abTickLines = AB_DETENTS.map(({ angle }) => {
      const a = (angle * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
      return `<line x1="${(90 + s * 36.5).toFixed(2)}" y1="${(74 - c * 36.5).toFixed(2)}" x2="${(90 + s * 43.5).toFixed(2)}" y2="${(74 - c * 43.5).toFixed(2)}"/>`;
    }).join('');
    dom.abTicks.innerHTML = `<g stroke="rgba(0,0,0,.62)" stroke-width="2.2" stroke-linecap="round" transform="translate(0 .8)">${abTickLines}</g><g stroke="#f0ebdf" stroke-width="2" stroke-linecap="round">${abTickLines}</g>`;
    dom.abLabels.innerHTML = AB_DETENTS.map(({ pos, angle }) => {
      const a = (angle * Math.PI) / 180;
      const x = 90 + Math.sin(a) * 56, y = 74 - Math.cos(a) * 56;
      return `<button type="button" class="ab-pos${pos === 'RTO' ? ' rto' : ''}" data-ab="${pos}" style="left:${((x / 180) * 100).toFixed(2)}%;top:${((y / 140) * 100).toFixed(2)}%" title="Select autobrake ${pos}">${pos}</button>`;
    }).join('');

    // Transponder mode labels
    dom.xpdrModes.innerHTML = XPDR_POSITIONS.map((pos) => `<button type="button" class="xpdr-mode" data-xpdr="${pos}">${pos}</button>`).join('');

    // Flap gate detents
    const flapStep = 100 / (FLAP_VALUES.length - 1);
    dom.flapDetents.innerHTML = FLAP_VALUES.map((v, i) => `<button type="button" class="flap-detent" data-flap="${v}" style="left:${(i * flapStep).toFixed(3)}%" title="Set flaps ${flapsLabel(v)}">${FLAP_LABELS[i]}</button>`).join('');
  }

  /* ------------------------------------------------------------------------
     Instrument displays
     ------------------------------------------------------------------------ */
  function vsToY(vs) {
    const s = [[-6000, 228], [-2000, 194], [-1000, 166], [0, 138], [1000, 110], [2000, 82], [6000, 48]];
    if (vs <= -6000) return 228;
    if (vs >= 6000) return 48;
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (vs >= a[0] && vs <= b[0]) return a[1] + ((vs - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    }
    return 138;
  }

  function aoaFor(ias) {
    return clamp(4.2 - (ias - 180) * 0.015, 1.5, 8);
  }

  function gammaFor(vsFpm, gsKts) {
    const denom = Math.max(40, gsKts) * 101.27;
    return (Math.asin(clamp(vsFpm / denom, -0.9, 0.9)) * 180) / Math.PI;
  }

  // Constant temperature departure in the low-level column above EHEH.
  // A colder column compresses true height for the same barometric reading.
  const FIELD_ELEV_FT = 74;
  function temperatureRatio() {
    return (273.15 + (ACTIVE.weather.tempC ?? 15)) / 288.15;
  }

  // Total air temperature from SAT and TAS. Recovery factor ~0.98 matches a
  // typical 737 probe; on the ground there is no ram rise so TAT equals OAT.
  function totalAirTempC() {
    const surface = ACTIVE.weather.tempC ?? 15;
    if (sim.onGround || sim.phase !== 'air') return surface;
    return ArrivalPerformance.tatC(surface, sim.alt, sim.tas);
  }

  function baroOffset() {
    return ((state.baro.captStd ? 1013 : state.baro.capt) - targetQnh()) * 30;
  }

  function trueAtQnh(altFt) {
    return FIELD_ELEV_FT + (altFt - FIELD_ELEV_FT) * temperatureRatio();
  }

  function indicatedAltFt() {
    return FIELD_ELEV_FT + (sim.alt - FIELD_ELEV_FT) / temperatureRatio() + baroOffset();
  }

  function ilsSignalValid() {
    return !!(ACTIVE && ACTIVE.hasLoc && state.nav.active === activeFreq());
  }

  function ilsApproachConfigured() {
    return ilsSignalValid();
  }

  function minsMatchesDecision(value, a = ACTIVE) {
    const chart = Number(a.decisionAltFt);
    const v = Number(value);
    if (!Number.isFinite(chart) || !Number.isFinite(v)) return false;
    if (v === chart) return true;
    // EFIS MINS selects in 10 ft steps; accept the next higher detent for a
    // chart DA that is not a multiple of 10 ft.
    if (a.decisionLabel === 'DA') return v === Math.ceil(chart / 10) * 10;
    return false;
  }

  function rnpReady(s) {
    return CHECKS.baro(s) && ACTIVE.gpsUpdate && s.nav.anpNm <= ACTIVE.rnpNm &&
      s.efis.minsMode === 'BARO' && s.efis.minsActive && minsMatchesDecision(s.efis.minsBaro) &&
      (ACTIVE.minTempC == null || ACTIVE.weather.tempC >= ACTIVE.minTempC);
  }

  function selectedMinimum() {
    const e = state.efis;
    return e.minsMode === 'RADIO' ? e.minsRadio : e.minsBaro;
  }

  function currentMinimumValue() {
    const e = state.efis;
    return e.minsMode === 'RADIO' ? Math.max(0, runwayRa()) : indicatedAltFt();
  }

  function updateMinsState() {
    const e = state.efis;
    if (!e.minsActive || sim.phase !== 'air') {
      e.minsAlert = false;
      if (sim.phase !== 'air') e.minsAck = false;
      return;
    }
    const below = currentMinimumValue() < selectedMinimum();
    if (!below && e.minsAck && currentMinimumValue() > selectedMinimum() + 20) e.minsAck = false;
    e.minsAlert = below && !e.minsAck;
  }

  function roundRaDisplay(raFt) {
    const ra = Math.max(0, raFt);
    if (ra < 10) return Math.round(ra);
    if (ra < 100) return Math.round(ra / 5) * 5;
    if (ra < 500) return Math.round(ra / 10) * 10;
    return Math.round(ra / 20) * 20;
  }

  const FLAP_MAX_SPEED = { 0: 340, 1: 250, 2: 250, 5: 250, 10: 210, 15: 200, 25: 190, 30: 175, 40: 166 };
  const NEXT_NORMAL_FLAP = { 0: 1, 1: 5, 2: 5, 5: 15, 10: 15, 15: 25 };

  // Kept as a harmless radio callback: approach data is available from the start.
  function revealApproach() {
    if (!ACTIVE || !ACTIVE.isRnp) return;
    state.nav.crs = activeCrs();
    if (state.nav.anpNm == null) state.nav.anpNm = 0.05;
    if (state.efis.ndMode === 'APP') state.efis.ndMode = 'MAP';
  }

  function renderPFD() {
    const ias = sim.ias, alt = sim.alt, hdg = sim.hdg;
    const m = state.mcp, md = m.modes;
    const vnavActive = isVnavMode(md.pitchMode);
    const goAround = md.pitchMode === 'TO/GA';
    const selectedSpeed = vnavActive ? (m.spdIntv ? m.spd : sim.fmcSpeed) : (goAround ? goAroundTargetSpeed() : m.spd);

    // Moving artificial horizon (upper 278 px only; lower region is black).
    const horizonTransform = `translate(140 138) rotate(${(-sim.roll).toFixed(2)}) translate(0 ${(sim.pitch * 3.6).toFixed(1)})`;
    dom.pfdHorizon.setAttribute('transform', horizonTransform);
    if (dom.pitchLadderHorizon) dom.pitchLadderHorizon.setAttribute('transform', horizonTransform);
    dom.pfdBankPointer.setAttribute('transform', `rotate(${sim.roll.toFixed(2)} 140 138)`);
    if (dom.pfdSlipSkid) dom.pfdSlipSkid.setAttribute('transform', 'translate(0 0)');

    // Flight director command bars follow the FD commands.
    const aoa = aoaFor(ias);
    const cmdPitch = gammaFor(sim.cmdVs, sim.gs) + aoa;
    const pitchErr = cmdPitch - sim.pitch;
    const rollErr = sim.cmdBank - sim.roll;
    const showPitchFd = state.fd.capt && !md.cws && md.pitchMode && md.pitchMode !== 'CWS P';
    const showRollFd = state.fd.capt && !md.cws && md.rollMode && md.rollMode !== 'CWS R';
    dom.fdPitchBar.style.display = showPitchFd ? '' : 'none';
    dom.fdRollBar.style.display = showRollFd ? '' : 'none';
    dom.fdPitchBar.setAttribute('transform', `translate(0 ${(138 - clamp(pitchErr * 3.6 * 1.7, -64, 64)).toFixed(1)})`);
    dom.fdRollBar.setAttribute('transform', `translate(${clamp(rollErr * 1.8, -54, 54).toFixed(1)} 0)`);

    // Speed tape: 3 px per knot, numbered every 20 kt, ticks every 5 kt.
    const SPD_PX = 3;
    let spd = '';
    const spdStart = Math.floor((ias - 38) / 5) * 5;
    for (let v = spdStart; v <= ias + 38; v += 5) {
      if (v < 0) continue;
      const y = 138 - (v - ias) * SPD_PX;
      if (y < 36 || y > 262) continue;
      const major = v % 20 === 0, medium = v % 10 === 0;
      spd += `<line x1="${major ? 53 : medium ? 57.5 : 59.2}" y1="${y.toFixed(1)}" x2="62" y2="${y.toFixed(1)}" stroke="#f2f2f2" stroke-width="${major ? 1.05 : medium ? .8 : .62}" opacity="${major ? .95 : medium ? .82 : .62}"/>`;
      if (major) spd += `<text x="52" y="${(y + 3.1).toFixed(1)}" text-anchor="end">${v}</text>`;
    }
    dom.speedTapeTicks.innerHTML = spd;

    // Operative speed envelope: red/black max-speed bar (right edge) and amber/black
    // minimum-maneuver-speed bar (left edge), driven from flap/gear limits.
    const flapVal = flapDisplayValue();
    const maxSpeed = Math.min(340, FLAP_MAX_SPEED[flapVal] != null ? FLAP_MAX_SPEED[flapVal] : 340, state.gear.position === 'down' ? 270 : 340);
    const yMax = clamp(138 - (maxSpeed - ias) * SPD_PX, 34, 264);
    const minSpeed = maneuverSpeedFor(flapVal);
    const yMin = clamp(138 - (minSpeed - ias) * SPD_PX, 34, 264);
    let limits = '';
    for (let y = 34, k = 0; y < yMax - 0.5; y += 4, k++) {
      const h = Math.min(4, yMax - y);
      limits += `<rect x="55.2" y="${y.toFixed(1)}" width="4.6" height="${h.toFixed(1)}" fill="${k % 2 ? '#000000' : '#ff3030'}"/>`;
    }
    if (sim.phase === 'air') {
      const shakerSpeed = Math.max(80, minSpeed - 15);
      const yShaker = clamp(138 - (shakerSpeed - ias) * SPD_PX, 34, 264);
      for (let y = yMin, k = 0; y < yShaker - 0.5; y += 4.5, k++) {
        const h = Math.min(4.5, yShaker - y);
        limits += `<rect x="22.2" y="${y.toFixed(1)}" width="4.6" height="${h.toFixed(1)}" fill="${k % 2 ? '#000000' : '#ffb629'}"/>`;
      }
      for (let y = yShaker, k = 0; y < 263.5; y += 4, k++) {
        const h = Math.min(4, 264 - y);
        limits += `<rect x="22.2" y="${y.toFixed(1)}" width="4.6" height="${h.toFixed(1)}" fill="${k % 2 ? '#000000' : '#ff3030'}"/>`;
      }
    }
    if (dom.pfdSpeedLimits) dom.pfdSpeedLimits.innerHTML = limits;
    // Green flap-maneuver speed ticks with labels just right of the IAS tape.
    // Shows current flap setting plus the next normal approach-extension setting.
    let flapTicks = '';
    if (sim.phase === 'air') {
      const addFlapTick = (label, speed, kind) => {
        const rawY = 138 - (speed - ias) * SPD_PX;
        if (rawY < 36 || rawY > 262) return;
        const y = rawY;
        flapTicks += `<g class="pfd-flap-bug" data-flap="${label}" data-kind="${kind}" data-speed="${speed}" data-y="${y.toFixed(1)}">` +
          `<line x1="62" x2="66.5" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#50ff46" stroke-width="1.5"/>` +
          `<text x="68.5" y="${(y + 2.1).toFixed(1)}" fill="#50ff46" stroke="#000000" stroke-width=".55" paint-order="stroke" font-size="6.2" font-weight="700">${label}</text></g>`;
      };
      const curFlap = flapDisplayValue();
      if (curFlap < 30) {
        addFlapTick(flapsLabel(curFlap), maneuverSpeedFor(curFlap), 'current');
        if (curFlap === 25) addFlapTick('VREF', vrefFor(curFlap), 'next');
        else if (NEXT_NORMAL_FLAP[curFlap] != null) {
          const nf = NEXT_NORMAL_FLAP[curFlap];
          addFlapTick(flapsLabel(nf), maneuverSpeedFor(nf), 'next');
        }
      }
    }
    if (dom.pfdFlapSpeeds) dom.pfdFlapSpeeds.innerHTML = flapTicks;
    const overspeed = ias > maxSpeed + 0.5;
    if (dom.pfdIasBox) dom.pfdIasBox.setAttribute('stroke', overspeed ? '#ff3030' : '#f2f2f2');
    if (dom.pfdIas) dom.pfdIas.setAttribute('fill', overspeed ? '#ff5a4c' : '#f2f2f2');
    if (dom.pfdOverspeed) {
      dom.pfdOverspeed.style.display = overspeed ? '' : 'none';
      dom.pfdOverspeed.setAttribute('fill', Math.floor(sim.t * 4) % 2 === 0 ? '#ff5a4c' : '#ffd27a');
    }

    const trendKt = clamp(sim.iasRate * 10, -45, 45);
    if (Math.abs(trendKt) >= 1.2) {
      const yTip = clamp(138 - trendKt * SPD_PX, 38, 260);
      const dir = trendKt > 0 ? 1 : -1;
      dom.pfdSpeedTrend.setAttribute('d', `M 59.5 138 L 59.5 ${yTip.toFixed(1)} M 56 ${(yTip + dir * 4).toFixed(1)} L 59.5 ${yTip.toFixed(1)} L 63 ${(yTip + dir * 4).toFixed(1)}`);
    } else {
      dom.pfdSpeedTrend.setAttribute('d', '');
    }
    const spdBugY = clamp(138 - (selectedSpeed - ias) * SPD_PX, 34, 264);
    dom.spdBugMcp.setAttribute('transform', `translate(0 ${(spdBugY - 138).toFixed(1)})`);
    const vrefBugSpeed = vrefFor(flapVal);
    const vrefY = clamp(138 - (vrefBugSpeed - ias) * SPD_PX, 34, 264);
    dom.spdBugVref.setAttribute('transform', `translate(0 ${(vrefY - 138).toFixed(1)})`);
    dom.spdBugVref.setAttribute('data-speed', String(vrefBugSpeed));
    dom.pfdIas.textContent = String(Math.round(ias));
    dom.pfdSelSpd.textContent = pad(Math.round(selectedSpeed), 3);

    // Altitude tape. Displayed altitude follows the selected pressure setting;
    // labels every 200 ft with 20 ft minor graduations, numeric readout in 20 ft steps.
    const ALT_PX = 0.38;
    const indAlt = indicatedAltFt();
    let altTicks = '';
    const altStart = Math.floor((indAlt - 340) / 20) * 20;
    for (let v = altStart; v <= indAlt + 340; v += 20) {
      if (v < 0) continue;
      const y = 138 - (v - indAlt) * ALT_PX;
      if (y < 36 || y > 262) continue;
      const major = v % 200 === 0, medium = v % 100 === 0;
      altTicks += `<line x1="210" y1="${y.toFixed(1)}" x2="${major ? 218 : medium ? 215.5 : 213}" y2="${y.toFixed(1)}" stroke="#f2f2f2" stroke-width="${major ? 1.05 : medium ? .85 : .65}" opacity="${major ? .95 : medium ? .82 : .63}"/>`;
      if (major) altTicks += `<text x="220.5" y="${(y + 2.9).toFixed(1)}">${v}</text>`;
    }
    dom.altTapeTicks.innerHTML = altTicks;
    const altBugY = clamp(138 - (m.alt - indAlt) * ALT_PX, 34, 264);
    dom.altBug.setAttribute('transform', `translate(0 ${(altBugY - 138).toFixed(1)})`);
    const altText = String(roundTo(indAlt, 20));
    dom.pfdAlt.textContent = altText;
    dom.pfdAlt.setAttribute('font-size', altText.length > 4 ? '13.4' : '15.5');
    dom.pfdSelAlt.textContent = String(m.alt);
    dom.pfdQnh.textContent = state.baro.captStd ? 'STD' : `${state.baro.capt} hPa`;
    dom.pfdQnhPreselect.textContent = state.baro.captStd ? String(state.baro.prevCapt) : '';
    dom.pfdQnhPreselect.style.display = state.baro.captStd ? '' : 'none';
    const efis = state.efis;
    if (dom.pfdMins) {
      if (efis.minsActive) {
        const label = efis.minsMode === 'RADIO' ? 'RADIO' : 'BARO';
        dom.pfdMins.style.display = '';
        dom.pfdMins.textContent = `${label} ${selectedMinimum()}`;
        dom.pfdMins.setAttribute('fill', efis.minsAlert ? '#ffb648' : '#50ff46');
      } else {
        dom.pfdMins.style.display = 'none';
        dom.pfdMins.textContent = '';
      }
    }
    if (dom.pfdMinsMarker) {
      if (efis.minsActive && efis.minsMode === 'BARO') {
        const minY = 138 - (efis.minsBaro - indAlt) * ALT_PX;
        dom.pfdMinsMarker.style.display = '';
        dom.pfdMinsMarker.setAttribute('transform', `translate(0 ${minY.toFixed(1)})`);
        dom.pfdMinsMarker.querySelector('line').setAttribute('stroke', efis.minsAlert ? '#ffb648' : '#50ff46');
        dom.pfdMinsMarker.querySelector('path').setAttribute('fill', efis.minsAlert ? '#ffb648' : '#50ff46');
      } else {
        dom.pfdMinsMarker.style.display = 'none';
      }
    }
    const alert = sim.altAlert;
    const flash = Math.floor(sim.t * 4) % 2 === 0;
    dom.pfdSelAltBox.setAttribute('stroke', alert === 'acquire' ? '#f2f2f2' : 'none');
    dom.pfdSelAltBox.setAttribute('stroke-width', alert === 'acquire' ? '1.25' : '0');
    dom.pfdAltBox.setAttribute('stroke', alert === 'deviation' ? (flash ? '#ffb629' : '#7a5b26') : '#f2f2f2');
    dom.pfdAltBox.setAttribute('stroke-width', alert === 'acquire' ? '2.35' : '1.65');
    dom.pfdAlt.setAttribute('fill', alert === 'deviation' ? (flash ? '#ffb629' : '#d59a43') : '#f2f2f2');

    // Vertical speed: actual ADIRS V/S and selected V/S bug when V/S is active/armed.
    const vs = Math.round(sim.vs);
    dom.pfdVs.textContent = Math.abs(vs) >= 400 ? ((vs > 0 ? '+' : '') + vs) : '';
    const vsY = vsToY(vs);
    dom.pfdVsPtr.setAttribute('transform', `translate(0 ${(clamp(vsY, 38, 260) - 138).toFixed(1)})`);
    const showVsBug = md.pitchMode === 'V/S' || md.pitchArmed === 'V/S' || md.vsArmed;
    dom.pfdVsBug.style.display = showVsBug ? '' : 'none';
    if (showVsBug) {
      dom.pfdVsBug.setAttribute('transform', `translate(0 ${clamp(vsToY(m.vs), 38, 260).toFixed(1)})`);
    }

    // Secondary readouts: GS/TAS in lower compass area, QNH, REF speed, conditional RA.
    dom.pfdGs.textContent = `GS ${Math.round(sim.gs)}`;
    if (dom.pfdTas) dom.pfdTas.textContent = `TAS ${Math.round(sim.tas)}`;
    const ra = RUNWAY.raFt(alt, sim.x, sim.y);
    if (ra > 2500) {
      dom.pfdRa.style.display = 'none';
      dom.pfdRa.textContent = '';
    } else {
      dom.pfdRa.style.display = '';
      dom.pfdRa.textContent = `RA ${roundRaDisplay(ra)}`;
    }
    if (dom.annSpeedBrake) {
      const annOn = state.speedbrake === 'ARMED' && !sim.spoilersDeployed && sim.phase === 'air';
      dom.annSpeedBrake.classList.toggle('on', annOn);
      dom.annSpeedBrake.classList.toggle('off', !annOn);
    }
    dom.pfdCrs.textContent = `CRS ${pad(state.nav.crs, 3)}`;
    dom.pfdVref.textContent = `REF ${vrefFor(flapVal)}`;
    const mach = ArrivalPerformance.machFromTas(sim.tas, ArrivalPerformance.satC(ACTIVE.weather.tempC, sim.alt));
    if (dom.pfdMach) dom.pfdMach.textContent = mach >= 0.4 ? mach.toFixed(2).replace(/^0/, '') : '';
    const displayRnp = ACTIVE.isRnp;
    const pfdIlsSignal = ilsSignalValid();
    dom.pfdProc.textContent = sim.missed ? 'MISSED APPROACH' : (displayRnp ? ACTIVE.title : ACTIVE.short);
    dom.pfdProc.style.display = '';
    dom.pfdCrs.style.display = '';
    if (dom.pfdIlsId) {
      dom.pfdIlsId.style.display = pfdIlsSignal ? '' : 'none';
      dom.pfdIlsId.textContent = pfdIlsSignal ? `${activeIdent()} ${state.nav.active}` : '';
    }
    if (dom.pfdDme) {
      dom.pfdDme.style.display = (pfdIlsSignal || displayRnp) ? '' : 'none';
      dom.pfdDme.textContent = pfdIlsSignal ? `DME ${sim.dme.toFixed(1)}` : (displayRnp ? `THR ${Math.hypot(sim.x, sim.y).toFixed(1)}` : '');
    }

    // ILS and VNAV deviation scales and diamond pointers. Raw LOC/GS are shown
    // on approach when tuned, independent of the selected MCP course.
    const ilsTuned = pfdIlsSignal && !sim.missed;
    const vnavDriving = (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT') && !md.gsCaptured;
    const setPtrStyle = (path, full) => {
      if (!path) return;
      path.setAttribute('fill', full ? '#ff4dff' : 'none');
      path.setAttribute('stroke', full ? '#000000' : '#ff4dff');
    };
    dom.pfdIlsScale.style.display = ilsTuned ? '' : 'none';
    dom.pfdIlsDev.style.display = ilsTuned ? '' : 'none';
    dom.pfdVnavScale.style.display = (vnavDriving && !ilsTuned) ? '' : 'none';
    dom.pfdVnavDev.style.display = vnavDriving ? '' : 'none';
    dom.pfdLocPtr.style.display = ilsTuned ? '' : 'none';
    dom.pfdGsPtr.style.display = (ilsTuned && ACTIVE.hasGs && !vnavDriving && sim.phase === 'air') ? '' : 'none';
    if (ilsTuned) {
      const loc = clamp(sim.locDots, -3, 3);
      dom.pfdLocPtr.setAttribute('transform', `translate(${(loc * 14).toFixed(1)} 0)`);
      setPtrStyle(dom.pfdLocPtr.querySelector('path'), Math.abs(sim.locDots) <= 2.5);
      if (!vnavDriving && ACTIVE.hasGs) {
        const gs = clamp(sim.gsDots, -2.5, 2.5);
        dom.pfdGsPtr.setAttribute('transform', `translate(0 ${(gs * 16).toFixed(1)})`);
        setPtrStyle(dom.pfdGsPtr.querySelector('path'), Math.abs(sim.gsDots) <= 2.5);
      }
    }
    if (vnavDriving) {
      const vd = clamp(sim.vnavDots || 0, -2.5, 2.5);
      dom.pfdVnavPtr.setAttribute('transform', `translate(0 ${(vd * 16).toFixed(1)})`);
      setPtrStyle(dom.pfdVnavPtr.querySelector('path'), Math.abs(sim.vnavDots || 0) <= 2.5);
    }

    // Compass arc, selected-heading bug and selected heading readout.
    dom.hdgTapeTicks.setAttribute('transform', `rotate(${(-hdg).toFixed(2)} 140 374)`);
    dom.pfdHdgBug.setAttribute('transform', `rotate(${(m.hdg - hdg).toFixed(2)} 140 374)`);
    dom.pfpHdg.textContent = pad(mod(Math.round(m.hdg), 360), 3);
  }

  function activeNextWaypoint() {
    if (sim.missed) {
      const leg = MissedApproach.activeLeg(MISSED, sim.missedNav);
      const pos = leg.pos;
      return { wp: { id: leg.name, name: leg.name, pos, alt: leg.altLabel }, dist: Math.hypot(pos.x - sim.x, pos.y - sim.y) };
    }
    const wp = ROUTE_POINTS[sim.activeWp];
    if (!wp) return null;
    const dist = Math.hypot(wp.pos.x - sim.x, wp.pos.y - sim.y);
    return { wp, dist };
  }

  // Compact MAP vertical situation display. It reuses the active leg and
  // existing VNAV/ILS path data; it does not introduce a new flight model.
  function renderNdVsd() {
    const g = dom.ndVsd;
    if (!g) return;
    const hide = () => { g.style.display = 'none'; };
    if (!ACTIVE || !RUNWAY || state.efis.ndMode !== 'MAP' || sim.phase !== 'air' || sim.onGround || sim.missed) return hide();
    const route = ROUTE_POINTS;
    const idx = clamp(sim.activeWp, 1, route.length - 1);
    const prev = route[idx - 1], next = route[idx];
    if (!prev || !next || !prev.pos || !next.pos) return hide();
    if (!Number.isFinite(sim.alt) || !Number.isFinite(sim.vnavPathAlt) || !Number.isFinite(sim.vnavSlope)) return hide();
    const vx = next.pos.x - prev.pos.x, vy = next.pos.y - prev.pos.y;
    const len = Math.hypot(vx, vy);
    if (!(len > 0.02)) return hide();
    const ux = vx / len, uy = vy / len;
    const along = clamp((sim.x - prev.pos.x) * ux + (sim.y - prev.pos.y) * uy, 0, len);
    let remaining = Math.max(0, len - along);
    if (next.runway && ACTIVE.isIls && Number.isFinite(sim.runwayAlongNm)) {
      const geomRemaining = clamp(-sim.runwayAlongNm, 0, len);
      if (geomRemaining > 0.02) remaining = geomRemaining;
    }
    if (!(remaining > 0.02)) return hide();

    let startPath = sim.vnavPathAlt;
    let endPath = startPath + (sim.vnavSlope || 0) * remaining;
    if (next.runway && ACTIVE.isIls && Number.isFinite(sim.ilsPathAlt) && Number.isFinite(RUNWAY.pathAltAt(next.pos.x, next.pos.y))) {
      startPath = sim.ilsPathAlt;
      endPath = RUNWAY.pathAltAt(next.pos.x, next.pos.y);
    }
    if (!Number.isFinite(startPath) || !Number.isFinite(endPath)) return hide();
    const pathAt = (s) => startPath + (endPath - startPath) * (s / remaining);
    const samples = [];
    for (let i = 0; i <= 8; i++) {
      const s = remaining * i / 8;
      samples.push({ s, alt: pathAt(s) });
    }
    const mcpTrue = selectedAltTrue();
    const constraint = routeLegConstraint(next);
    const constraintTrue = constraint && Number.isFinite(Number(constraint.ft)) ? trueAtQnh(Number(constraint.ft)) : null;
    const values = [sim.alt, mcpTrue, ...samples.map((p) => p.alt)];
    if (constraintTrue != null) values.push(constraintTrue);
    let lo = Math.min(...values), hi = Math.max(...values);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return hide();
    if (hi - lo < 200) { const mid = (hi + lo) / 2; lo = mid - 100; hi = mid + 100; }
    const pad = Math.max(100, (hi - lo) * 0.12);
    lo -= pad; hi += pad;
    const plot = { left: 48, right: 194, top: 268, bottom: 291 };
    const xFor = (s) => plot.left + (s / remaining) * (plot.right - plot.left);
    const yFor = (alt) => plot.bottom - clamp((alt - lo) / (hi - lo), 0, 1) * (plot.bottom - plot.top);
    const points = samples.map((p) => `${xFor(p.s).toFixed(1)},${yFor(p.alt).toFixed(1)}`).join(' ');
    if (/NaN|Infinity/.test(points)) return hide();
    if (dom.ndVsdPath) dom.ndVsdPath.setAttribute('points', points);
    const airY = yFor(sim.alt);
    if (dom.ndVsdAircraft) dom.ndVsdAircraft.setAttribute('transform', `translate(${(plot.left + 2).toFixed(1)} ${airY.toFixed(1)})`);
    const mcpY = yFor(mcpTrue);
    if (dom.ndVsdMcp) {
      dom.ndVsdMcp.setAttribute('x1', String(plot.left));
      dom.ndVsdMcp.setAttribute('x2', String(plot.right));
      dom.ndVsdMcp.setAttribute('y1', mcpY.toFixed(1));
      dom.ndVsdMcp.setAttribute('y2', mcpY.toFixed(1));
    }
    if (dom.ndVsdMcpLabel) dom.ndVsdMcpLabel.textContent = `MCP ${Math.round(state.mcp.alt)}`;
    const endY = yFor(endPath);
    if (dom.ndVsdNextTick) {
      dom.ndVsdNextTick.setAttribute('x1', String(plot.right));
      dom.ndVsdNextTick.setAttribute('x2', String(plot.right));
      dom.ndVsdNextTick.setAttribute('y1', (endY - 4).toFixed(1));
      dom.ndVsdNextTick.setAttribute('y2', (endY + 4).toFixed(1));
    }
    if (dom.ndVsdLabel) dom.ndVsdLabel.textContent = sim.vnavPathLimitedByMCP ? 'VSD MCP' : 'VSD';
    if (dom.ndVsdNext) dom.ndVsdNext.textContent = `${next.name || next.id} ${remaining.toFixed(1)}NM`;
    g.style.display = '';
  }

  function renderND() {
    const n = state.nav, md = state.mcp.modes;
    const trk = sim.track, hdg = sim.hdg;
    const tas = Math.round(sim.tas);
    const gs = Math.round(sim.gs);
    const efis = state.efis;
    const appMode = efis.ndMode === 'APP';
    const range = efis.range;
    const ndScale = ND_RADIUS_PX / range;
    const displayRnp = ACTIVE.isRnp;
    const signal = ilsSignalValid();
    if (dom.ndVsd) dom.ndVsd.style.display = 'none';
    const refHdg = appMode ? hdg : trk;
    const refRad = ((refHdg + VAR_DEG) * Math.PI) / 180;
    const sinT = Math.sin(refRad), cosT = Math.cos(refRad);
    dom.ndRoseTicks.setAttribute('transform', `rotate(${(-refHdg).toFixed(2)} ${ND_CX} ${ND_CY})`);

    // Dynamic range rings and labels (inner ring = half range, outer ring = full range).
    if (dom.ndRings && dom.ndRings.children.length >= 2) {
      dom.ndRings.children[0].setAttribute('r', (ndScale * range / 2).toFixed(1));
      dom.ndRings.children[1].setAttribute('r', (ndScale * range).toFixed(1));
    }
    if (dom.ndRingInnerLabel) dom.ndRingInnerLabel.textContent = String(range / 2);
    if (dom.ndRingOuterLabel) dom.ndRingOuterLabel.textContent = String(range);
    for (const el of [dom.ndRings, dom.ndRingInnerLabel, dom.ndRingOuterLabel]) {
      if (el) el.style.display = appMode ? 'none' : '';
    }

    const courseVisible = !appMode && signal;
    dom.ndCourse.style.display = courseVisible ? '' : 'none';
    dom.ndCourse.setAttribute('transform', `rotate(${(n.crs - trk).toFixed(2)} ${ND_CX} ${ND_CY})`);
    if (dom.ndHdgBug) {
      dom.ndHdgBug.setAttribute('transform', `rotate(${(state.mcp.hdg - trk).toFixed(2)} ${ND_CX} ${ND_CY})`);
      dom.ndHdgBug.style.display = appMode ? 'none' : '';
    }
    if (dom.ndTrackPtr) dom.ndTrackPtr.style.display = appMode ? 'none' : '';
    if (dom.ndOwnship) dom.ndOwnship.style.display = appMode ? 'none' : '';
    dom.ndApp.style.display = appMode ? '' : 'none';
    dom.ndRoute.style.display = appMode ? 'none' : '';

    dom.ndCrs.textContent = `${pad(displayRnp ? activeCrs() : n.crs, 3)}°`;
    if (dom.ndDmeLabel) dom.ndDmeLabel.textContent = displayRnp ? 'THR ' : 'DME ';
    dom.ndGs.textContent = `GS ${gs}`;
    dom.ndTas.textContent = `TAS ${tas}`;
    dom.ndMode.textContent = appMode ? 'APP' : 'MAP';
    if (dom.ndRxLabel) dom.ndRxLabel.textContent = signal ? activeIdent() : (displayRnp ? 'GNSS' : (n.active === activeFreq() ? 'ILS' : 'VOR 1'));
    dom.ndFreq.textContent = signal ? n.active : (displayRnp ? '' : (appMode ? '---' : n.active));
    dom.ndDme.textContent = signal || displayRnp ? sim.dme.toFixed(1) : '---';
    dom.ndProc.textContent = sim.missed ? 'MISSED' : ACTIVE.short;
    dom.ndHdgTop.innerHTML = appMode
      ? `HDG ${pad(mod(Math.round(hdg), 360), 3)} <tspan fill="#50ff46">MAG</tspan>`
      : `TRK ${pad(mod(Math.round(trk), 360), 3)} <tspan fill="#50ff46">MAG</tspan>`;
    dom.ndWind.textContent = `${activeWindDir()}°/${Math.round(activeWindSpd())}`;
    // Wind arrow points downwind relative to the map reference (track-up MAP / heading-up APP).
    const windToRel = mod(activeWindDir() + 180 - refHdg, 360);
    if (dom.ndWindArrow) dom.ndWindArrow.setAttribute('transform', `rotate(${(windToRel - 45).toFixed(1)} 56 23)`);

    if (dom.ndRangeStatic) dom.ndRangeStatic.textContent = String(range);
    if (dom.ndRangeBox) dom.ndRangeBox.style.display = appMode ? 'none' : '';
    for (const el of [dom.ndFmcLabel, dom.ndCornerDme, dom.ndCornerRx]) {
      if (el) el.style.display = appMode ? 'none' : '';
    }
    if (dom.ndRnpLabel) {
      const showRnp = !appMode && displayRnp;
      dom.ndRnpLabel.style.display = showRnp ? '' : 'none';
      dom.ndRnpLabel.textContent = showRnp ? `RNP ${Number(ACTIVE.rnpNm != null ? ACTIVE.rnpNm : 0.3).toFixed(1)}` : '';
    }
    const accuracy = document.getElementById('ndAnp');
    const path = document.getElementById('ndPathError');
    const valid = displayRnp && state.nav.anpNm <= ACTIVE.rnpNm;
    accuracy.textContent = displayRnp ? `ANP ${state.nav.anpNm.toFixed(2)}${valid ? '' : ' UNABLE RNP'}` : '';
    accuracy.setAttribute('fill', displayRnp ? (valid ? '#50ff9a' : '#ffbd5e') : '#f2f2f2');
    const final = displayRnp && !sim.missed && ROUTE_POINTS[sim.activeWp]?.runway && sim.phase === 'air';
    const vertical = Math.round(indicatedAltFt() - sim.ilsPathAlt);
    const baro = ACTIVE.rnp === 'LNAV/VNAV';
    path.textContent = final ? `XTK ${Math.abs(sim.runwayCrossNm).toFixed(2)}${sim.runwayCrossNm < 0 ? 'L' : 'R'}` +
      (baro ? `  VDEV ${vertical > 0 ? '+' : ''}${vertical} FT` : '') : '';
    path.setAttribute('fill', final && (Math.abs(sim.runwayCrossNm) > 0.15 || (baro && Math.abs(vertical) > 75)) ? '#ffbd5e' : '#f2f2f2');
    if (dom.ndNext) dom.ndNext.style.display = 'none';

    if (appMode) {
      const locValid = signal;
      const gsValid = signal && ACTIVE.hasGs && sim.phase === 'air';
      if (dom.ndAltArc) dom.ndAltArc.style.display = 'none';
      dom.ndAppLocDots.style.display = locValid ? '' : 'none';
      dom.ndAppLocBar.style.display = locValid ? '' : 'none';
      dom.ndAppGsDots.style.display = gsValid ? '' : 'none';
      dom.ndAppGsPtr.style.display = gsValid ? '' : 'none';
      dom.ndAppCourse.style.display = locValid ? '' : 'none';
      dom.ndAppCourse.setAttribute('transform', `rotate(${(n.crs - hdg).toFixed(2)} ${ND_CX} ${ND_CY})`);
      if (locValid) {
        const loc = clamp(sim.locDots, -3, 3);
        // Local translation stays perpendicular to the selected course inside the rotating group.
        dom.ndAppLocBar.setAttribute('transform', `translate(${(loc * 8).toFixed(1)} 0)`);
      }
      if (gsValid) {
        const gsD = clamp(sim.gsDots, -2.5, 2.5);
        dom.ndAppGsPtr.setAttribute('transform', `translate(0 ${(gsD * 8).toFixed(1)})`);
      }
      dom.ndAppIdent.textContent = signal ? `${activeIdent()} ${n.active}` : 'ILS ---';
      dom.ndAppDme.textContent = signal ? `DME ${sim.dme.toFixed(1)}` : 'DME ---';
      dom.ndAppIdent.setAttribute('fill', signal ? '#f2f2f2' : '#7f8d9b');
      dom.ndAppDme.setAttribute('fill', signal ? '#50ff46' : '#7f8d9b');
      dom.ndWpt.style.display = 'none';
      dom.ndWptName.textContent = '';
      if (dom.ndWptAlt) dom.ndWptAlt.textContent = '';
      dom.ndWptDme.textContent = '';
      dom.ndNext.textContent = '---';
      if (dom.hudDmeValue && (LEGACY_START || sim.radio)) dom.hudDmeValue.textContent = sim.dme.toFixed(1);
      return;
    }

    // Selected-altitude range arc in MAP for any active flight mode while
    // closing on the MCP altitude. Uses captain indicated altitude and actual V/S.
    if (dom.ndAltArc) {
      let arcVisible = false, arcPath = '';
      if (sim.phase === 'air' && !sim.onGround && Math.abs(sim.vs) > 50) {
        const diffAlt = state.mcp.alt - indicatedAltFt();
        const closing = diffAlt * sim.vs > 0;
        if (closing && Math.abs(diffAlt) > 1) {
          const distNm = Math.abs(diffAlt / sim.vs) * sim.gs / 60;
          if (distNm > 0.05 && distNm <= range) {
            const rPx = clamp(distNm * ndScale, 0.5, ND_RADIUS_PX);
            const a = 55 * Math.PI / 180;
            const x1 = ND_CX - Math.sin(a) * rPx;
            const y1 = ND_CY - Math.cos(a) * rPx;
            const x2 = ND_CX + Math.sin(a) * rPx;
            const y2 = ND_CY - Math.cos(a) * rPx;
            arcPath = `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${rPx.toFixed(1)} ${rPx.toFixed(1)} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
            arcVisible = true;
          }
        }
      }
      dom.ndAltArc.style.display = arcVisible ? '' : 'none';
      if (arcVisible) dom.ndAltArc.setAttribute('d', arcPath);
    }

    // Track-up moving map centered on the simulated airplane position.
    const acX = sim.x, acY = sim.y;
    const project = (p) => {
      const rx = p.x - acX, ry = p.y - acY;
      const right = rx * cosT - ry * sinT;
      const forward = rx * sinT + ry * cosT;
      return { x: ND_CX + right * ndScale, y: ND_CY - forward * ndScale };
    };
    // Display the same geometry that LNAV follows. Retain the full
    // racetrack after entry, dropping completed legs of the missed.
    dom.ndMissed.style.display = sim.phase === 'air' && !inboundLabel() ? '' : 'none';
    if (!appMode && sim.phase === 'air') {
      const first = sim.missed ? Math.min(sim.missedNav.leg - 1, MISSED.loop) : 0;
      const tracking = sim.missed && state.mcp.modes.rollMode === 'LNAV';
      dom.ndMissed.style.color = '#ff4dff';
      dom.ndMissedLine.setAttribute('stroke-dasharray', tracking ? 'none' : '4 3');
      dom.ndMissedLine.setAttribute('points', MISSED.points.slice(first).map(p => {
        const q = project(p);
        return `${q.x.toFixed(1)},${q.y.toFixed(1)}`;
      }).join(' '));
      dom.ndMissedFix.style.display = first > 1 ? 'none' : '';
      dom.ndMissedFix.querySelector('text').textContent = MissedApproach.targetLabel(MISSED, 0);
      dom.ndHoldFix.querySelector('text').textContent = MissedApproach.targetLabel(MISSED, 1);
      for (const [el, pos] of [[dom.ndMissedFix, MISSED.fix], [dom.ndHoldFix, MISSED.ehoji]]) {
        const q = project(pos);
        el.setAttribute('transform', `translate(${q.x.toFixed(1)} ${q.y.toFixed(1)})`);
        el.querySelector('text').style.display = range >= 40 ? 'none' : '';
      }
    }
    const next = sim.phase === 'air' ? activeNextWaypoint() : null;
    const activeId = next ? next.wp.id : '';
    const routePts = [];
    const activeIdx = next ? ROUTE_POINTS.findIndex((wp) => wp.id === activeId) : -1;
    if (next && !sim.missed) {
      // Show the actual final leg so lateral drift is visible on the map.
      if (displayRnp && next.wp.runway) {
        const start = project(ROUTE_POINTS[sim.activeWp - 1].pos);
        routePts.push(`${start.x.toFixed(1)},${start.y.toFixed(1)}`);
      } else routePts.push(`${ND_CX},${ND_CY}`);
      const ap = project(next.wp.pos);
      routePts.push(`${ap.x.toFixed(1)},${ap.y.toFixed(1)}`);
    }
    ROUTE_POINTS.forEach((wp, idx) => {
      const g = dom.wpGroups && dom.wpGroups[wp.id];
      const future = next && !sim.missed && idx > activeIdx;
      const s = project(wp.pos);
      const onMap = s.x > 10 && s.x < 236 && s.y > 22 && s.y < 316;
      const declutter = range >= 40 && !(sim.radio && range === 40 && idx <= sim.radio.entryIndex);
      if (g) {
        if (future && onMap) {
          g.setAttribute('transform', `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`);
          g.style.display = '';
          const label = g.querySelector('.nd-wp-label');
          if (label) label.style.display = declutter ? 'none' : '';
        } else {
          g.style.display = 'none';
        }
      }
      if (future) routePts.push(`${s.x.toFixed(1)},${s.y.toFixed(1)}`);
    });
    const declutterText = range >= 40 && !(sim.radio && range === 40);
    if (next) {
      const ap = project(next.wp.pos);
      dom.ndRouteLine.setAttribute('points', routePts.join(' '));
      const onMap = ap.x > 10 && ap.x < 236 && ap.y > 22 && ap.y < 316;
      dom.ndWpt.style.display = !sim.missed && onMap ? '' : 'none';
      dom.ndWpt.setAttribute('transform', `translate(${ap.x.toFixed(1)} ${ap.y.toFixed(1)})`);
      if (dom.ndWptMapName) {
        dom.ndWptMapName.textContent = next.wp.name;
        dom.ndWptMapName.style.display = declutterText ? 'none' : '';
      }
      dom.ndWptName.textContent = next.wp.name;
      if (dom.ndWptAlt) dom.ndWptAlt.textContent = next.wp.alt || '';
      dom.ndWptDme.textContent = `${next.dist.toFixed(1)} NM`;
      dom.ndNext.textContent = `${next.wp.name} ${next.dist.toFixed(1)} NM`;
    } else {
      dom.ndRouteLine.setAttribute('points', '');
      dom.ndWpt.style.display = 'none';
      dom.ndWptName.textContent = '---';
      if (dom.ndWptAlt) dom.ndWptAlt.textContent = '';
      dom.ndWptDme.textContent = '---';
      dom.ndNext.textContent = '---';
    }
    if (dom.hudDmeValue && (LEGACY_START || sim.radio)) dom.hudDmeValue.textContent = sim.dme.toFixed(1);
    renderNdVsd();
  }

  function thrustReference() {
    const md = state.mcp.modes;
    if (sim.phase !== 'air') return { n1: null, label: '' };
    // Go-around: reduced GA limit on the first TO/GA push, full GA limit on
    // the second push after the reduced setting is reached.
    if (md.atMode === 'TO/GA') return { n1: md.gaFull ? FULL_GA_N1 : REDUCED_GA_N1, label: 'G/A' };
    // G/A is the thrust limit after G/S capture, independent of A/T command or engagement.
    if (md.gsCaptured) return { n1: FULL_GA_N1, label: 'G/A' };
    const limit = maxClimbN1(sim.alt);
    const climbing = sim.vs > 30 || (md.atMode === 'N1' && state.mcp.alt > sim.alt + 50);
    return { n1: limit, label: climbing ? 'CLB' : 'CRZ' };
  }

  function renderDU() {
    const t = sim.t;
    const n1a = clamp(sim.n1 + Math.sin(t / 3.1) * 0.16 + Math.sin(t / 0.72) * 0.04, 20, 100);
    const n1b = clamp(sim.n1 - 0.25 + Math.sin(t / 3.4 + 1.2) * 0.16 + Math.sin(t / 0.67 + 0.5) * 0.04, 20, 100);
    const egt1 = clamp(340 + n1a * 3.0 + Math.sin(t / 2.3) * 2, 200, 1000);
    const egt2 = clamp(340 + n1b * 3.0 + Math.sin(t / 2.6 + 0.8) * 2, 200, 1000);
    const n2a = clamp(45.5 + n1a * 0.235 + Math.sin(t / 5.1) * 0.05, 20, 100);
    const n2b = clamp(45.5 + n1b * 0.235 + Math.sin(t / 5.4 + 0.4) * 0.05, 20, 100);
    const ff1 = clamp(0.72 + n1a * 0.0215 + Math.sin(t / 4.2) * 0.02, 0.1, 10);
    const ff2 = clamp(0.72 + n1b * 0.0215 + Math.sin(t / 4.5 + 0.6) * 0.02, 0.1, 10);

    const vals = { eng1: n1a, eng2: n1b, egt1, egt2, n2_1: n2a, n2_2: n2b };
    ENG_GAUGES.forEach((g) => {
      const max = ENG_GAUGE_MAX[g.prefix];
      const frac = clamp(vals[g.prefix] / max, 0, 1);
      const a = frac * Math.PI;
      const px = g.cx + g.r * Math.cos(a), py = g.cy + g.r * Math.sin(a);
      const sector = dom[g.prefix + 'Sector'];
      const ptr = dom[g.prefix + 'Ptr'];
      if (sector) {
        sector.setAttribute('d', frac <= 0.001 ? '' :
          `M ${g.cx} ${g.cy} L ${g.cx + g.r} ${g.cy} A ${g.r} ${g.r} 0 0 1 ${px.toFixed(2)} ${py.toFixed(2)} Z`);
      }
      if (ptr) {
        ptr.setAttribute('x2', px.toFixed(2));
        ptr.setAttribute('y2', py.toFixed(2));
      }
    });

    dom.eng1N1.textContent = n1a.toFixed(1);
    dom.eng2N1.textContent = n1b.toFixed(1);
    const ref = thrustReference();
    const hasRef = ref.n1 != null;
    const refText = hasRef ? clamp(ref.n1, 0, 100).toFixed(1) : '';
    if (dom.n1Cmd1) dom.n1Cmd1.textContent = refText;
    if (dom.n1Cmd2) dom.n1Cmd2.textContent = refText;
    if (dom.eisThrustRef) dom.eisThrustRef.textContent = ref.label;
    if (dom.eng1Bug) {
      const g1 = ENG_GAUGES[0];
      dom.eng1Bug.style.display = hasRef ? '' : 'none';
      if (hasRef) dom.eng1Bug.setAttribute('d', n1BugPath(g1.cx, g1.cy, g1.r, ref.n1));
    }
    if (dom.eng2Bug) {
      const g2 = ENG_GAUGES[1];
      dom.eng2Bug.style.display = hasRef ? '' : 'none';
      if (hasRef) dom.eng2Bug.setAttribute('d', n1BugPath(g2.cx, g2.cy, g2.r, ref.n1));
    }
    if (dom.eisTat) {
      const tat = Math.round(totalAirTempC());
      dom.eisTat.textContent = `${tat === 0 ? 0 : tat}°C`;
    }
    dom.egt1.textContent = String(Math.round(egt1));
    dom.egt2.textContent = String(Math.round(egt2));
    dom.n2_1.textContent = n2a.toFixed(1);
    dom.n2_2.textContent = n2b.toFixed(1);
    dom.ff1.textContent = ff1.toFixed(2);
    dom.ff2.textContent = ff2.toFixed(2);
  }

  function renderDisplays() {
    renderPFD();
    renderND();
    renderDU();
  }

  /* ------------------------------------------------------------------------
     MCP + FMA
     ------------------------------------------------------------------------ */
  function renderFMA() {
    const m = state.mcp, md = m.modes;
    const apOn = md.cmdA || md.cmdB;
    const at = md.atMode === 'TO/GA' ? 'GA' : (md.atMode || '');
    const atColor = at === 'ARM' ? '#f2f2f2' : at ? '#50ff46' : '#f2f2f2';
    const cwsSwitch = !!md.cws;
    const cwsRollMode = md.rollMode === 'CWS R';
    const cwsPitchMode = md.pitchMode === 'CWS P';
    const cwsRoll = cwsSwitch || cwsRollMode;
    const cwsPitch = cwsSwitch || cwsPitchMode;
    const roll = cwsRoll || md.rollMode === 'TRACK HOLD' ? '' : (md.rollMode || '');
    const pitch = cwsPitch ? '' : (md.pitchMode || '');
    let rollArmed = cwsSwitch ? '' : (md.rollArmed || '');
    let pitchArmed = cwsSwitch ? '' : (md.pitchArmed || '');
    if (!cwsSwitch && md.flareArmed && md.pitchMode === 'G/S') pitchArmed = 'FLARE';
    if (!cwsSwitch && md.vsArmed && md.pitchMode === 'ALT HOLD' && !pitchArmed.includes('V/S')) {
      pitchArmed = pitchArmed ? pitchArmed + ' V/S' : 'V/S';
    }
    let ap = '', ap2 = '', apColor = '#50ff46', ap2Color = '#ffb629';
    if (md.cws) {
      ap = 'CWS R';
      ap2 = 'CWS P';
      apColor = '#ffb629';
    } else if (apOn) {
      const ra = runwayRa();
      const ian = isIanApproach(md);
      if (ian) {
        if (md.facCaptured || md.gpCaptured) {
          ap = 'SINGLE CH';
          apColor = '#50ff46';
        } else {
          ap = 'CMD';
        }
      } else if (ACTIVE.hasGs) {
        const dualCoupled = md.cmdA && md.cmdB && md.secondCoupled && md.locCaptured && md.gsCaptured &&
          (md.flareArmed || md.flareEngaged || md.rolloutArmed || md.rolloutActive);
        if (dualCoupled) {
          ap = autolandFailureActive() ? 'LAND 2' : 'LAND 3';
          apColor = '#50ff46';
        } else if (ra <= 500 && md.locCaptured) {
          ap = 'NO AUTOLAND';
          apColor = '#ffb629';
        } else if (md.locCaptured || md.gsCaptured) {
          ap = 'SINGLE CH';
          apColor = '#ffb629';
        } else {
          ap = 'CMD';
        }
      } else {
        ap = 'CMD';
      }
    } else {
      ap = sim.phase === 'air' && state.fd.capt ? 'FD' : '';
    }
    if (!md.cws && apOn) {
      const cwsList = [];
      if (cwsRollMode) cwsList.push('CWS R');
      if (cwsPitchMode) cwsList.push('CWS P');
      if (cwsList.length) { ap2 = cwsList.join(' '); ap2Color = '#ffb629'; }
    }
    // FCOM 4.20.18/4.20.7: ROLLOUT armed annunciates in the roll armed field
    // below 1500 ft RA once LAND 3 / LAND 2 is established.
    if (md.rolloutArmed && (ap === 'LAND 3' || ap === 'LAND 2')) {
      rollArmed = rollArmed ? rollArmed + ' ROLLOUT' : 'ROLLOUT';
    }
    dom.fmaAt.textContent = at;
    dom.fmaRoll.textContent = roll;
    dom.fmaPitch.textContent = pitch;
    dom.fmaAp.textContent = ap;
    dom.fmaRollArmed.textContent = rollArmed;
    dom.fmaPitchArmed.textContent = pitchArmed;
    dom.fmaAp2.textContent = ap2;
    dom.fmaAt.setAttribute('fill', atColor);
    dom.fmaRoll.setAttribute('fill', roll ? '#50ff46' : '#f2f2f2');
    dom.fmaPitch.setAttribute('fill', pitch ? '#50ff46' : '#f2f2f2');
    dom.fmaAp.setAttribute('fill', apColor);
    dom.fmaAp2.setAttribute('fill', ap2Color);
    dom.fmaRollArmed.setAttribute('fill', '#f2f2f2');
    dom.fmaPitchArmed.setAttribute('fill', '#f2f2f2');
    // FCOM mode-change highlight: box the engaged mode for 10 s after engagement.
    // CWS annunciations flash amber for 10 seconds when engaged.
    const sig = { at, roll, pitch, ap };
    const hl = { at: dom.fmaHlAt, roll: dom.fmaHlRoll, pitch: dom.fmaHlPitch, ap: dom.fmaHlAp };
    ['at', 'roll', 'pitch', 'ap'].forEach((k) => {
      if (sim.modeSig[k] !== sig[k]) {
        if (sig[k]) sim.modeTimes[k] = sim.t;
        sim.modeSig[k] = sig[k];
      }
      const show = !!sig[k] && sim.t - sim.modeTimes[k] >= 0 && sim.t - sim.modeTimes[k] < 10;
      hl[k].style.display = show ? '' : 'none';
      if (show) hl[k].setAttribute('stroke', k === 'at' ? atColor : (k === 'ap' ? apColor : '#50ff46'));
    });
  }

  function mcpButtonLit(key) {
    const md = state.mcp.modes, m = state.mcp;
    switch (key) {
      case 'n1': return md.atMode === 'N1';
      case 'speed': return md.atMode === 'MCP SPD';
      case 'vnav': return isVnavMode(md.pitchMode);
      case 'spdIntv': return isVnavMode(md.pitchMode) && !!state.mcp.spdIntv;
      case 'altIntv': return false;
      case 'lvlchg': return md.pitchMode === 'MCP SPD';
      case 'hdgSel': return md.rollMode === 'HDG SEL' && !md.cws;
      case 'lnav': return md.rollMode === 'LNAV' && !md.cws;
      case 'vorloc': return !md.cws && !!md.vorloc;
      case 'app': return !!md.app;
      case 'altHld': {
        if (md.pitchMode !== 'ALT HOLD') return false;
        return md.altHoldMCP == null || md.altHoldMCP !== m.alt || md.vsArmed;
      }
      case 'vsMode': return md.pitchMode === 'V/S' || md.pitchArmed === 'V/S' || md.vsArmed;
      case 'cmdA': return md.cmdA;
      case 'cmdB': return md.cmdB;
      case 'cws': return !!md.cws && md.cwsSide === 'A';
      case 'cwsB': return !!md.cws && md.cwsSide === 'B';
      case 'fd': return !!state.fd.capt;
      default: return false;
    }
  }

  function renderMCP() {
    const m = state.mcp, md = m.modes;
    const vnavActive = isVnavMode(md.pitchMode);
    const spdShown = vnavActive ? !!m.spdIntv : md.pitchMode !== 'TO/GA';
    dom.mcpSpd.textContent = spdShown ? pad(m.spd, 3) : '';
    dom.mcpHdg.textContent = pad(m.hdg, 3);
    dom.mcpAlt.textContent = String(m.alt);
    const vsVisible = md.pitchMode === 'V/S' || md.pitchArmed === 'V/S' || md.vsArmed;
    dom.mcpVs.textContent = vsVisible ? ((m.vs > 0 ? '+' : '') + m.vs) : '';
    dom.mcpAt.classList.toggle('lit', m.at);
    dom.mcpAt.setAttribute('aria-pressed', String(m.at));
    if (dom.mcpAtText) dom.mcpAtText.textContent = m.at ? 'A/T ARM' : 'A/T OFF';
    else dom.mcpAt.textContent = m.at ? 'A/T ARM' : 'A/T OFF';
    $$('[data-mcp]', dom.mcpPanel).forEach((btn) => {
      const on = mcpButtonLit(btn.dataset.mcp);
      btn.classList.toggle('lit', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const knobState = (el, rot, val, text) => {
      el.style.setProperty('--rot', rot.toFixed(1) + 'deg');
      el.setAttribute('aria-valuenow', String(val));
      if (text != null) el.setAttribute('aria-valuetext', text);
    };
    knobState(dom.mcpSpdKnob, -135 + ((m.spd - 100) / 240) * 270, m.spd, `${m.spd} knots`);
    knobState(dom.mcpHdgKnob, -135 + (m.hdg / 360) * 270, m.hdg, `Heading ${pad(m.hdg, 3)}`);
    knobState(dom.mcpAltKnob, -135 + (m.alt / 41000) * 270, m.alt, `${m.alt} feet`);
    dom.mcpVsKnob.style.backgroundPositionY = `${m.vs / 50}px`;
    knobState(dom.mcpVsKnob, 0, m.vs, `${m.vs} feet per minute`);
    renderFMA();
  }

  /* ------------------------------------------------------------------------
     Flight dynamics + automatic flight (AFDS / A/T)
     ------------------------------------------------------------------------ */
  function angleDiff(target, current) {
    return mod(target - current + 180, 360) - 180;
  }

  function windVec(t) {
    const toTrue = ((activeWindDir() + VAR_DEG + 180) * Math.PI) / 180;
    return { e: Math.sin(toTrue) * activeWindSpd(t), n: Math.cos(toTrue) * activeWindSpd(t) };
  }

  // ISA density (troposphere) used by the thrust and drag model.
  function airDensity(altFt) {
    const tempK = 288.15 - 0.0019812 * Math.max(0, altFt);
    return SEA_LEVEL_RHO * Math.pow(Math.max(0.15, tempK / 288.15), 4.25588);
  }

  // Interpolate the FCOM-fitted drag polar with actual flap travel, not just the lever.
  function flapPolarAt(flapPos) {
    const idx = clamp(flapIndexForTravel(flapPos), 0, FLAP_VALUES.length - 1);
    const i0 = Math.floor(idx), i1 = Math.min(FLAP_VALUES.length - 1, i0 + 1);
    const f = idx - i0;
    const a = FLAP_POLAR[i0], b = FLAP_POLAR[i1];
    return {
      cd0: a.cd0 + (b.cd0 - a.cd0) * f,
      induced: a.induced + (b.induced - a.induced) * f
    };
  }

  function dragForceN(ias, altFt) {
    const rho = airDensity(altFt);
    const v = Math.max(50, ias) * 0.514444;
    const q = 0.5 * rho * v * v;
    const polar = flapPolarAt(state.flapPos);
    let cd0 = polar.cd0;
    let induced = polar.induced;
    if (state.gear.position === 'down') {
      cd0 += GEAR_CD0_DELTA;
      induced += GEAR_INDUCED_DELTA;
    }
    if (state.speedbrake === 'FLT' || sim.spoilersDeployed) cd0 += SPEEDBRAKE_CD0_DELTA;
    const weightN = aircraftWeightKg() * G0;
    // Bank increases wing loading and induced drag; the A/T or speed decay pays for it.
    const bankRad = Math.min(45, Math.abs(sim.roll)) * Math.PI / 180;
    const loadFactor = 1 / Math.max(0.707, Math.cos(bankRad));
    const cl = loadFactor * weightN / Math.max(1, q * WING_AREA_M2);
    const cd = cd0 + induced * cl * cl;
    return q * WING_AREA_M2 * cd;
  }

  function thrustFromN1(n1, altFt) {
    const sigma = airDensity(altFt) / SEA_LEVEL_RHO;
    return THRUST_COEFF_K * Math.pow(clamp(n1, 0, 100) / 100, THRUST_N1_EXP) * Math.pow(Math.max(0.05, sigma), THRUST_RHO_EXP);
  }

  function n1FromThrust(thrustN, altFt) {
    if (thrustN <= 0) return 0;
    const sigma = airDensity(altFt) / SEA_LEVEL_RHO;
    const base = THRUST_COEFF_K * Math.pow(Math.max(0.05, sigma), THRUST_RHO_EXP);
    return 100 * Math.pow(thrustN / base, 1 / THRUST_N1_EXP);
  }

  function idleN1ForConfig() {
    return flapDisplayValue() >= 15 ? APPROACH_IDLE_N1 : FLIGHT_IDLE_N1;
  }

  // FCOM PI.10.53 max-climb %N1 at TAT ~0 C (80.1 at sea level, 82.8 at 5,000 ft, 85.5 at 10,000 ft).
  function maxClimbN1(altFt) {
    return clamp(80.1 + (clamp(altFt, 0, 15000) / 5000) * 2.7, FLIGHT_IDLE_N1, 95);
  }

  function flightPathSin(vsFpm, gsKt) {
    return clamp(vsFpm / (Math.max(60, gsKt) * 101.27), -0.9, 0.9);
  }

  function requiredN1(ias, vsFpm, altFt) {
    const weightN = aircraftWeightKg() * G0;
    const dragN = dragForceN(ias, altFt);
    const thrustN = dragN + weightN * flightPathSin(vsFpm, sim.gs);
    return n1FromThrust(thrustN, altFt);
  }

  function selectedAltTrue() {
    return trueAtQnh(state.mcp.alt - baroOffset());
  }

  function updateIlsGeometry() {
    const r = RUNWAY.toRunway(sim.x, sim.y);
    sim.runwayAlongNm = r.alongNm;
    sim.runwayCrossNm = r.crossNm;
    // Positive while still on the approach side of the displaced threshold.
    sim.ilsAlong = -r.alongNm;
    sim.locLat = r.crossNm;
    sim.locDots = RUNWAY.locDots(sim.x, sim.y);
    sim.ilsPathAlt = RUNWAY.pathAltFt(r.alongNm);
    sim.gsAngleDeg = RUNWAY.gsAngleDeg(sim.x, sim.y, sim.alt);
    sim.gsDots = sim.phase === 'air' ? RUNWAY.gsDots(sim.x, sim.y, sim.alt) : 0;
    if (ACTIVE && ACTIVE.isRnp) sim.dme = Math.hypot(sim.x, sim.y);
  }

  function runwayRa() {
    return RUNWAY.raFt(sim.alt, sim.x, sim.y);
  }

  // Mode 6 advisory callouts (Honeywell MK V/VII guide pp. 21-22; 737 MAX FCOM
  // 15.20.30-32). The 500 ft callout is the hard-500 option, so it is always
  // emitted on a descending crossing regardless of approach or glidepath.
  // Each callout is latched once per approach; DH/MDA callouts need gear down
  // and have priority over overlapping altitude callouts.
  const radioCallouts = {
    seen: new Set(),
    prevRa: null,
    prevBaro: null,
    prevT: null,
    primed: false,

    anchor() {
      if (sim.phase === 'air' && !sim.onGround) {
        this.prevRa = runwayRa();
        this.prevBaro = indicatedAltFt();
        this.prevT = sim.t;
        this.primed = true;
      } else {
        this.prevRa = this.prevBaro = this.prevT = null;
        this.primed = false;
      }
    },

    resetApproach() {
      sound.stopRadioCallouts();
      this.seen.clear();
      this.anchor();
    },

    reanchorMins() {
      if (sim.phase === 'air' && !sim.onGround) {
        this.prevRa = runwayRa();
        this.prevBaro = indicatedAltFt();
        this.prevT = sim.t;
        this.primed = true;
      }
    },

    goAround() {
      sound.stopRadioCallouts();
      this.prevRa = this.prevBaro = this.prevT = null;
      this.primed = false;
    },

    update() {
      if (sim.phase !== 'air' || sim.onGround || sim.missed) return;
      const ra = runwayRa();
      const baro = indicatedAltFt();
      if (!this.primed || this.prevRa == null || this.prevBaro == null) {
        this.prevRa = ra;
        this.prevBaro = baro;
        this.prevT = sim.t;
        this.primed = true;
        return;
      }
      const dt = sim.t - this.prevT;
      const maxStep = Math.max(12, (Math.abs(Number(sim.vs) || 0) * dt / 60) * 2 + 6);
      if (!(dt > 0) || dt > 0.5 || Math.abs(ra - this.prevRa) > maxStep ||
          Math.abs(baro - this.prevBaro) > maxStep) {
        // Reset, scenario swap, scrub or another state jump: re-anchor silently.
        this.prevRa = ra;
        this.prevBaro = baro;
        this.prevT = sim.t;
        return;
      }
      const prevRa = this.prevRa;
      const prevBaro = this.prevBaro;
      this.prevRa = ra;
      this.prevBaro = baro;
      this.prevT = sim.t;
      if (!(sim.vs < 0)) return;

      const e = state.efis;
      const minsEligible = e.minsActive && CHECKS.gear(state);
      const radio = e.minsMode === 'RADIO';
      const refPrev = radio ? prevRa : prevBaro;
      const refNow = radio ? ra : baro;
      const minsLevel = selectedMinimum();
      const approachingLevel = minsLevel + 80;
      const crossedMin = [];
      if (minsEligible && refNow < refPrev) {
        if (!this.seen.has('approachingMinimums') &&
            refPrev > approachingLevel && refNow <= approachingLevel) {
          crossedMin.push('approachingMinimums');
        }
        if (!this.seen.has('minimums') && refPrev > minsLevel && refNow <= minsLevel) {
          crossedMin.push('minimums');
        }
      }
      const crossedAlt = [];
      if (ra < prevRa) {
        for (const c of RADIO_ALT_CALLOUTS) {
          if (!this.seen.has(c.name) && prevRa > c.ft && ra <= c.ft) crossedAlt.push(c);
        }
      }
      if (!crossedMin.length && !crossedAlt.length) return;
      crossedAlt.forEach((c) => this.seen.add(c.name));
      crossedMin.forEach((name) => this.seen.add(name));
      if (crossedMin.length) {
        // MINIMUMS outranks APPROACHING MINIMUMS if both are crossed in one step.
        const pick = crossedMin.includes('minimums') ? 'minimums' : 'approachingMinimums';
        sound.stopRadioCallouts();
        if (pick === 'minimums') sound.minimums();
        else sound.playRadioCallout(pick);
        pmCallouts.emitMode6(pick);
        return;
      }
      if (sound.isSampleActive('minimums') || sound.isSampleActive('approachingMinimums')) return;
      // A fast step can cross more than one height; call the lowest, matching the
      // current aircraft height, and keep all crossed heights latched.
      const pick = crossedAlt[crossedAlt.length - 1];
      sound.stopRadioCallouts();
      sound.playRadioCallout(pick.name);
      pmCallouts.emitMode6(pick.name);
    }
  };

  // State-driven PM text callouts. The simulator is always PM; the user is PF.
  // Mode 6 audio stays on its own existing path; the coordinator mirrors those
  // events into the text live region without changing audio timing or priority.
  const PM_PRIORITY = Object.freeze({
    WARNING: 100, AP_DISCONNECT: 100,
    MINIMUMS: 90, APPROACHING_MINIMUMS: 80,
    CHECKLIST: 60, MODE: 40, ROUTINE: 20
  });
  const MODE6_TEXT = {
    approachingMinimums: 'APPROACHING MINIMUMS',
    minimums: 'MINIMUMS',
    altitude2500: 'TWO THOUSAND FIVE HUNDRED',
    altitude1000: 'ONE THOUSAND',
    altitude500: 'FIVE HUNDRED',
    altitude400: 'FOUR HUNDRED',
    altitude300: 'THREE HUNDRED',
    altitude200: 'TWO HUNDRED',
    altitude100: 'ONE HUNDRED',
    altitude50: 'FIFTY',
    altitude40: 'FORTY',
    altitude30: 'THIRTY',
    altitude20: 'TWENTY',
    altitude10: 'TEN'
  };
  const pmCallouts = {
    epoch: 0,
    seq: 0,
    latches: new Set(),
    queue: [],
    active: null,
    events: [],
    _voicedId: null,
    reset(reason = 'reset') {
      this.epoch += 1;
      this.latches.clear();
      this.queue.length = 0;
      this.active = null;
      this.events.length = 0;
      this._voicedId = null;
      if (typeof sound !== 'undefined') sound.stopPmCallout();
      this.paint(reason);
    },
    priorityFor(name) {
      if (name === 'minimums') return PM_PRIORITY.MINIMUMS;
      if (name === 'approachingMinimums') return PM_PRIORITY.APPROACHING_MINIMUMS;
      return PM_PRIORITY.ROUTINE;
    },
    emit(name, text, priority, opts = {}) {
      if (paused) return false;
      const key = opts.latch === false ? null : `${this.epoch}:${name}`;
      if (key && this.latches.has(key)) return false;
      if (key) this.latches.add(key);
      const source = opts.source || 'state';
      const audio = opts.audio !== undefined ? opts.audio : pmVoiceClipFor(name, source);
      const clip = audio ? PM_VOICE_CLIPS[audio] : null;
      const ttl = opts.ttl != null
        ? opts.ttl
        : Math.max(this.defaultTtl(priority), clip ? clip.duration + 0.25 : 0);
      const ev = {
        id: ++this.seq,
        epoch: this.epoch,
        name,
        text: String(text || ''),
        priority: Number(priority) || PM_PRIORITY.ROUTINE,
        source,
        audio: clip ? audio : null,
        at: sim ? sim.t : 0,
        ttl,
        until: (sim ? sim.t : 0) + ttl
      };
      this.events.push(ev);
      if (this.events.length > 80) this.events.shift();
      this.queue.push(ev);
      this.queue.sort((a, b) => (b.priority - a.priority) || (a.id - b.id));
      this.drain();
      return true;
    },
    defaultTtl(priority) {
      if (priority >= PM_PRIORITY.WARNING) return 5;
      if (priority >= PM_PRIORITY.MINIMUMS) return 4.5;
      if (priority >= PM_PRIORITY.CHECKLIST) return 4;
      if (priority >= PM_PRIORITY.MODE) return 4;
      return 1.5;
    },
    emitMode6(name) {
      const text = MODE6_TEXT[name] || String(name || '').toUpperCase();
      return this.emit(`mode6:${name}`, text, this.priorityFor(name), { source: 'mode6', ttl: 3.5 });
    },
    drain() {
      if (paused) return;
      const now = sim ? sim.t : 0;
      if (this.active && now >= (this.active.until || 0)) this.active = null;
      if (this.active && this.queue.length && this.queue[0].priority > this.active.priority) {
        const prev = this.active;
        this.active = null;
        prev.until = 0;
        this.queue.push(prev);
        this.queue.sort((a, b) => (b.priority - a.priority) || (a.id - b.id));
      }
      if (!this.active && this.queue.length) {
        this.active = this.queue.shift();
        this.active.until = now + (this.active.ttl || 3);
      }
      this.paint();
    },
    tick() {
      if (paused) return;
      this.drain();
    },
    paint(reason) {
      const act = this.active;
      const el = dom && dom.pmCallout;
      const textEl = dom && dom.pmCalloutText;
      if (el) {
        if (act && act.text) {
          el.hidden = false;
          el.dataset.priority = String(act.priority);
          el.dataset.source = act.source || 'state';
          el.dataset.name = act.name || '';
          el.dataset.epoch = String(this.epoch);
          if (textEl) textEl.textContent = act.text;
        } else {
          el.hidden = true;
          delete el.dataset.priority;
          delete el.dataset.source;
          delete el.dataset.name;
          el.dataset.epoch = String(this.epoch);
          if (textEl) textEl.textContent = '';
        }
        if (reason) el.dataset.resetReason = reason;
      }
      const voicedId = act ? act.id : null;
      if (this._voicedId !== voicedId) {
        this._voicedId = voicedId;
        if (typeof sound !== 'undefined') {
          if (act && act.audio) sound.playPmCallout(act.audio);
          else sound.stopPmCallout();
        }
      }
    }
  };
  function pmChecklistCallout(name, text, source = 'checklist', opts = {}) {
    return pmCallouts.emit(name, text, PM_PRIORITY.CHECKLIST, { ...opts, source });
  }
  function pmModeCallout(name, text, source = 'state', opts = {}) {
    return pmCallouts.emit(name, text, PM_PRIORITY.MODE, { ...opts, source });
  }
  function pmWarningCallout(name, text, source = 'warning', opts = {}) {
    return pmCallouts.emit(name, text, PM_PRIORITY.WARNING, { ...opts, source });
  }

  function expectedFlightPhase() {
    if (!sim || !ACTIVE) return FLIGHT_PHASES.ARRIVAL;
    if (sim.missed) return FLIGHT_PHASES.MISSED;
    if (sim.phase === 'unsafe' || sim.phase === 'overrun' || sim.overrun) return FLIGHT_PHASES.UNSAFE;
    if (sim.touchdown) {
      if (sim.phase === 'taxi') return FLIGHT_PHASES.TAXI;
      if (sim.phase === 'stopped') return (sim.taxi && sim.taxi.parked) ? FLIGHT_PHASES.PARKED : FLIGHT_PHASES.AFTER_LANDING;
      if (sim.phase === 'rollout') return FLIGHT_PHASES.ROLLOUT;
    }
    if (sim.phase !== 'air') return FLIGHT_PHASES.AFTER_LANDING;
    if (ACTIVE.procedural && guided && guided.mode === 'guided' && guided.phase === 'landing') return FLIGHT_PHASES.LANDING;
    if (sim.radio && (!sim.radio.executed || !sim.radio.approachCleared)) return FLIGHT_PHASES.ARRIVAL;
    return FLIGHT_PHASES.APPROACH;
  }
  function syncFlightPhaseFromState(reason = 'state') {
    const next = expectedFlightPhase();
    if (next !== flight.phase) setFlightPhase(next, reason);
    else if (!flight.event) flight.event = reason;
    return flight.phase;
  }

  function isDualCmd(md = state.mcp.modes) {
    return !!(md.cmdA && md.cmdB && !md.cws);
  }

  function ianApproachAvailable() {
    if (!ACTIVE || !(ACTIVE.isRnp || ACTIVE.isLoc)) return false;
    // IAN guidance is generated by the FMC from the executed/selected approach.
    if (sim.radio && !sim.radio.executed) return false;
    return true;
  }

  function isIanApproach(md = state.mcp.modes) {
    return !!(md.ian || md.facCaptured || md.gpCaptured || md.facArmed || md.gpArmed);
  }

  function autolandFailureActive() {
    return sim.faultAt != null || !!(ACTIVE && ACTIVE.navFault);
  }

  function hasMissedApproach() {
    return !!(MISSED && MISSED.legs && MISSED.legs.length) ||
      !!(ACTIVE && ACTIVE.missedApproach && ACTIVE.missedApproach.legs && ACTIVE.missedApproach.legs.length);
  }

  function locCapturePredicate() {
    if (sim.ilsAlong <= 0.05) return false;
    const dots = sim.locDots;
    if (Math.abs(dots) <= 0.5) return true;
    const rate = sim.locRate || 0;
    if (!Number.isFinite(rate) || Math.abs(rate) < 1e-5) return false;
    // Look ahead briefly: capture before reaching 1/2 dot if the localizer
    // closure will bring the deviation inside 1/2 dot.
    const lookAhead = 1.25;
    const predicted = dots + rate * lookAhead;
    if (Math.sign(predicted) !== Math.sign(dots)) return true;
    return Math.abs(predicted) <= 0.5 && Math.abs(predicted) < Math.abs(dots);
  }

  function cwsRollHeadingHoldInhibited(md = state.mcp.modes) {
    // FCOM 4.20.8: below 1500 ft RA with gear down; after F/D VOR capture
    // at/below 250 kt TAS; after F/D LOC capture in APP mode.
    if (runwayRa() <= 1500 && state.gear.position === 'down' && state.gear.handle === 'down') return true;
    if (md.locCaptured && !md.app && !md.gsCaptured && !md.facCaptured && sim.tas <= 250) return true;
    if (md.locCaptured && (md.app || md.gsCaptured)) return true;
    if (md.facCaptured && (md.app || md.gpCaptured || md.ian)) return true;
    return false;
  }

  function updateRouteProgress() {
    const last = ROUTE_POINTS.length - 1;
    let wp = ROUTE_POINTS[sim.activeWp];
    while (wp) {
      const d = Math.hypot(wp.pos.x - sim.x, wp.pos.y - sim.y);
      const isLast = sim.activeWp >= last;
      let passed = false;
      if (!isLast) {
        if (d < 0.18) passed = true;
        else if (sim.wpApproaching && sim.prevWpDist != null && d > sim.prevWpDist + 0.00015) passed = true;
      }
      if (passed && sim.activeWp < last) {
        sim.activeWp += 1;
        sim.prevWpDist = null;
        sim.wpApproaching = false;
        wp = ROUTE_POINTS[sim.activeWp];
        continue;
      }
      sim.nextDist = d;
      if (!isLast && d < 2.5) {
        if (sim.prevWpDist != null && d < sim.prevWpDist - 0.0002) sim.wpApproaching = true;
        sim.prevWpDist = d;
      } else {
        sim.prevWpDist = d;
        if (d >= 2.5) sim.wpApproaching = false;
      }
      break;
    }
    if (!wp) sim.nextDist = 0;
    sim.dme = ACTIVE && ACTIVE.isRnp ? Math.hypot(sim.x, sim.y) : Math.hypot(sim.x - EHO_REF.x, sim.y - EHO_REF.y);
  }

  function routeLegConstraint(leg) {
    if (!leg || typeof leg !== 'object' || leg.altDeleted) return null;
    if (leg.pilotAltFt != null && Number.isFinite(Number(leg.pilotAltFt))) {
      return { ft: Number(leg.pilotAltFt), rule: leg.pilotAltRule || 'at' };
    }
    if (leg.chartAltFt != null && Number.isFinite(Number(leg.chartAltFt))) {
      return { ft: Number(leg.chartAltFt), rule: leg.chartAltRule || 'at' };
    }
    return null;
  }

  function constrainedRouteAlt(leg, baseAlt) {
    const base = Number.isFinite(Number(baseAlt)) ? Number(baseAlt) : 0;
    if (!leg || leg.altDeleted) return base;
    if (leg.pilotAltFt == null || !Number.isFinite(Number(leg.pilotAltFt))) return base;
    const rule = leg.pilotAltRule || 'at';
    const ft = Number(leg.pilotAltFt);
    if (rule === 'max') return Math.min(base, ft);
    if (rule === 'min') return Math.max(base, ft);
    return ft;
  }

  const FMC_FORECAST_MIN_C = -30;
  const FMC_FORECAST_MAX_C = 30;
  function normalizeFmcForecast(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return clamp(Math.round(n), FMC_FORECAST_MIN_C, FMC_FORECAST_MAX_C);
  }
  function setFmcForecast(value) {
    const isa = normalizeFmcForecast(value);
    if (!state.fmcForecast) state.fmcForecast = { isaDevC: null };
    if (state.fmcForecast.isaDevC === isa) return;
    state.fmcForecast.isaDevC = isa;
    updateVnavPath();
    if (domReady) renderAll();
  }

  function updateVnavPath() {
    const last = ROUTE_POINTS.length - 1;
    const idx = clamp(sim.activeWp, 1, last);
    const prev = ROUTE_POINTS[idx - 1], next = ROUTE_POINTS[idx];
    const vx = next.pos.x - prev.pos.x, vy = next.pos.y - prev.pos.y;
    const len = Math.hypot(vx, vy) || 1e-6;
    const ux = vx / len, uy = vy / len;
    const along = clamp((sim.x - prev.pos.x) * ux + (sim.y - prev.pos.y) * uy, 0, len);
    const frac = clamp(along / len, 0, 1);
    const startAlt = ACTIVE.start ? ACTIVE.start.altFt : 3000;
    const prevAlt = constrainedRouteAlt(prev, prev.altFt != null ? prev.altFt : startAlt);
    const nextAlt = constrainedRouteAlt(next, next.altFt != null ? next.altFt : prevAlt);
    let pathAlt = prevAlt + (nextAlt - prevAlt) * frac;
    let slope = (nextAlt - prevAlt) / Math.max(0.1, len);
    const rawSlope = slope;
    if (ACTIVE && ACTIVE.isRnp && ACTIVE.rnp === 'LNAV/VNAV' && next.runway) {
      // RNP Baro-VNAV final: published geometric 3 degree path, RDH 50 ft.
      pathAlt = RUNWAY.pathAltAt(sim.x, sim.y);
      slope = -Math.tan(ACTIVE.gsDeg * Math.PI / 180) * Runway.FT_PER_NM;
    }
    // The altimeter setting can move the aircraft off the true geometric
    // profile while the barometric path indication remains centred. A CDU
    // descent forecast changes the FMC path only on pre-final route legs;
    // final RNP Baro-VNAV and ILS runway geometry stay fixed, and aircraft
    // altitude/altimetry continues to use the actual simulated atmosphere.
    const baroLeg = ACTIVE.rnp === 'LNAV/VNAV' && (next.faf || next.runway);
    const forecastIsa = state.fmcForecast ? state.fmcForecast.isaDevC : null;
    const hasForecast = forecastIsa != null && Number.isFinite(Number(forecastIsa));
    const useForecastRatio = hasForecast && !next.runway;
    const forecastRatio = hasForecast ? (288.15 + Number(forecastIsa)) / 288.15 : null;
    const pathTargetAlt = pathAlt - (baroLeg ? baroOffset() : 0);
    if (useForecastRatio) {
      pathAlt = FIELD_ELEV_FT + (pathTargetAlt - FIELD_ELEV_FT) * forecastRatio;
      slope *= forecastRatio;
    } else {
      pathAlt = trueAtQnh(pathTargetAlt);
      slope *= temperatureRatio();
    }
    const rawPath = pathAlt;
    const mcpTrue = selectedAltTrue();
    // Trainer final-descent latch. Permit the initial missed altitude to be
    // selected after descending 300 ft below the FAF in VNAV PTH.
    if (!baroLeg || !next.runway || state.mcp.modes.pitchMode !== 'VNAV PTH' || sim.missed) {
      sim.baroFinal = false;
    } else if (indicatedAltFt() < 1700 && sim.vs < 0 && state.mcp.alt < ACTIVE.decisionAltFt &&
               Math.abs(sim.alt - rawPath) < 75) {
      sim.baroFinal = true;
    }
    // A climbing/descending VNAV path is constrained by the selected MCP
    // altitude: once the path would cross the MCP altitude, VNAV levels there
    // (VNAV ALT) instead of following the path through the selected altitude.
    let limitedByMCP = false;
    if (state.mcp.modes.pitchMode === 'VNAV ALT') {
      pathAlt = mcpTrue;
      slope = 0;
      limitedByMCP = true;
    } else if (!sim.baroFinal && slope < 0 && pathAlt < mcpTrue) {
      pathAlt = mcpTrue;
      slope = 0;
      limitedByMCP = true;
    } else if (slope > 0 && pathAlt > mcpTrue) {
      pathAlt = mcpTrue;
      slope = 0;
      limitedByMCP = true;
    }
    sim.vnavRawSlope = rawSlope;
    sim.vnavPathAlt = pathAlt;
    sim.vnavSlope = slope;
    sim.vnavPathLimitedByMCP = limitedByMCP;
    sim.vnavDots = (sim.alt - (baroLeg ? rawPath : pathAlt)) / 120;
  }

  function vnavPhase() {
    const dir = state.mcp.modes && state.mcp.modes.vnavDirection;
    if (dir === 'climb' || dir === 'descent') return dir;
    const raw = sim.vnavRawSlope || 0;
    if (raw > 2) return 'climb';
    if (raw < -2) return 'descent';
    const alt = indicatedAltFt();
    if (state.mcp.alt > alt + 50) return 'climb';
    if (state.mcp.alt < alt - 50) return 'descent';
    return 'cruise';
  }

  function initialVnavDirection() {
    const raw = sim.vnavRawSlope || 0;
    if (raw > 2) return 'climb';
    if (raw < -2) return 'descent';
    const alt = indicatedAltFt();
    if (state.mcp.alt > alt + 50) return 'climb';
    if (state.mcp.alt < alt - 50) return 'descent';
    return 'cruise';
  }

  function isVnavMode(mode) {
    return mode === 'VNAV PTH' || mode === 'VNAV SPD' || mode === 'VNAV ALT';
  }

  function headingForTrackTrue(trackTrueDeg) {
    const rad = (trackTrueDeg * Math.PI) / 180;
    const wind = windVec();
    const groundE = Math.sin(rad) * Math.max(60, sim.gs);
    const groundN = Math.cos(rad) * Math.max(60, sim.gs);
    const airE = groundE - wind.e, airN = groundN - wind.n;
    return mod((Math.atan2(airE, airN) * 180) / Math.PI - VAR_DEG, 360);
  }

  function lnavLookaheadPoint() {
    const last = ROUTE_POINTS.length - 1;
    let legIdx = clamp(sim.activeWp, 1, last);
    const tasMps = Math.max(50, sim.tas * 0.514444);
    // The change of track is the exterior angle. Start the tangent turn
    // half a roll-in early to allow for the 8 deg/s roll rate.
    const radiusNm = (tasMps * tasMps / (9.80665 * Math.tan((25 * Math.PI) / 180))) / 1852;
    let look = radiusNm * 0.9;
    if (legIdx < last) {
      const a = ROUTE_POINTS[legIdx - 1].pos, b = ROUTE_POINTS[legIdx].pos, c = ROUTE_POINTS[legIdx + 1].pos;
      const c1 = Math.atan2(b.x - a.x, b.y - a.y);
      const c2 = Math.atan2(c.x - b.x, c.y - b.y);
      const delta = Math.abs(Math.atan2(Math.sin(c2 - c1), Math.cos(c2 - c1)));
      if (delta > 0.02) {
        const rollLeadNm = tasMps * (25 / 8 / 2) / 1852;
        look = radiusNm * Math.tan(delta / 2) + rollLeadNm;
      }
    }
    look = clamp(look, 0.55, 3.2);
    let prev = ROUTE_POINTS[legIdx - 1], next = ROUTE_POINTS[legIdx];
    const vx = next.pos.x - prev.pos.x, vy = next.pos.y - prev.pos.y;
    const len = Math.hypot(vx, vy) || 1e-6;
    const ux = vx / len, uy = vy / len;
    const along = clamp((sim.x - prev.pos.x) * ux + (sim.y - prev.pos.y) * uy, 0, len);
    let px = prev.pos.x + ux * along;
    let py = prev.pos.y + uy * along;
    let rem = look;
    let guard = 0;
    for (let idx = legIdx; idx <= last && guard < 12; idx++, guard++) {
      const segPrev = ROUTE_POINTS[idx - 1], segNext = ROUTE_POINTS[idx];
      const sx = segNext.pos.x - segPrev.pos.x, sy = segNext.pos.y - segPrev.pos.y;
      const sl = Math.hypot(sx, sy) || 1e-6;
      const sux = sx / sl, suy = sy / sl;
      const avail = idx === legIdx ? sl - along : sl;
      if (rem <= avail) return { x: px + sux * rem, y: py + suy * rem };
      rem -= Math.max(0, avail);
      px = segNext.pos.x;
      py = segNext.pos.y;
    }
    return { x: px, y: py };
  }

  function lnavTargetHdg() {
    const target = sim.missed ? MissedApproach.target(MISSED, sim) : lnavLookaheadPoint();
    const dx = target.x - sim.x, dy = target.y - sim.y;
    if (Math.hypot(dx, dy) < 0.03) return sim.hdg;
    const trackTrue = (Math.atan2(dx, dy) * 180) / Math.PI;
    return headingForTrackTrue(trackTrue);
  }

  function managedVnavSpeed() {
    const distThr = Math.hypot(sim.x, sim.y);
    if (sim.radio && sim.activeWp <= sim.radio.entryIndex && !sim.shortFinalMode && (sim.radio.toEntry ?? Infinity) > 10) return 250;
    if (sim.radio && state.flaps === 0) return Math.max(210, maneuverSpeedFor(0));
    if (landingFlapsSet()) return ACTIVE.plan ? targetSpeedFor(state.flaps) : vrefFor(state.flaps) + 5;
    if (distThr <= 14 || flapDisplayValue() >= 10 || (ACTIVE.random && ACTIVE.start && ACTIVE.start.altFt <= 3500)) return 180;
    return 210;
  }

  function vnavSpeedTarget(base) {
    let target = base;
    if (!ROUTE_POINTS.length || sim.missed) return target;
    const active = clamp(sim.activeWp, 0, ROUTE_POINTS.length - 1);
    let distance = Math.max(0, sim.nextDist || 0);
    for (let i = active; i < ROUTE_POINTS.length; i++) {
      if (i > active) {
        const a = ROUTE_POINTS[i - 1].pos, b = ROUTE_POINTS[i].pos;
        distance += Math.hypot(b.x - a.x, b.y - a.y);
      }
      const leg = ROUTE_POINTS[i];
      const c = Number(leg && leg.speedKt);
      if (!Number.isFinite(c) || c <= 0) continue;
      const lead = Math.max(1.5, (Math.max(sim.ias, target) - c) * 0.12 + 1.5);
      if (distance > lead) continue;
      if (leg.speedRule === 'min') target = Math.max(target, c);
      else target = Math.min(target, c);
    }
    return target;
  }

  function vnavTargetVs() {
    const vsPath = (sim.vnavSlope || 0) * Math.max(60, sim.gs) / 60;
    const corr = (sim.vnavPathAlt - sim.alt) * 8;
    return clamp(vsPath + corr, -3000, 3000);
  }

  function updateAltitudeAlert() {
    const m = state.mcp, md = m.modes;
    const prev = sim.altAlert;
    if (md.gsCaptured || flapDisplayValue() >= 25) { sim.altAlert = 'none'; return; }
    const diff = selectedAltTrue() - sim.alt;
    const abs = Math.abs(diff);
    if (abs >= 300 && abs <= 900) {
      const toward = (diff > 0 && sim.vs > 50) || (diff < 0 && sim.vs < -50);
      sim.altAlert = toward ? 'acquire' : 'deviation';
    } else {
      sim.altAlert = 'none';
    }
    if (sim.altAlert !== prev && (sim.altAlert === 'acquire' || sim.altAlert === 'deviation')) sound.altAlert();
  }

  function landingFlapsSet() {
    return flapSettled(state) && (state.flaps === 30 || state.flaps === 40);
  }

  function isApproachLocked() {
    const md = state.mcp.modes;
    if (sim.phase !== 'air') return false;
    if (isIanApproach(md)) {
      if (!(md.facCaptured && md.gpCaptured)) return false;
      if (!(md.rollMode === 'FAC' || md.pitchMode === 'G/P')) return false;
      return !!(md.cmdA || md.cmdB || state.fd.capt);
    }
    if (!ACTIVE.hasGs || !ilsApproachConfigured()) return false;
    if (!(md.locCaptured && md.gsCaptured)) return false;
    if (!(md.pitchMode === 'G/S' || md.pitchMode === 'FLARE' || md.flareEngaged)) return false;
    // Remains locked through A/P disconnect while the FD switch still provides guidance.
    return !!(md.cmdA || md.cmdB || state.fd.capt);
  }

  function syncFlareValidity(md = state.mcp.modes) {
    const ra = runwayRa();
    const ian = isIanApproach(md);
    const dualCoupled = isDualCmd(md) && md.secondCoupled && md.locCaptured && md.gsCaptured;
    const unavailable = ACTIVE.hasGs && !ian && md.locCaptured && ra <= 500 && !dualCoupled;
    const rollOk = md.rollMode === 'VOR/LOC' || md.rolloutActive || md.rollMode === 'ROLLOUT';
    const valid = ACTIVE.hasGs && !ACTIVE.isRnp && !ACTIVE.isLoc && !ian && sim.phase === 'air' &&
      isDualCmd(md) && md.gsCaptured && md.locCaptured &&
      rollOk && dualCoupled && !unavailable;
    if (!valid) {
      md.flareArmed = false;
      md.rolloutArmed = false;
      if (md.flareEngaged || md.pitchMode === 'FLARE') {
        md.flareEngaged = false;
        md.flareArmed = false;
        sim.flareUsed = false;
        if (md.pitchMode === 'FLARE') md.pitchMode = md.gsCaptured ? 'G/S' : 'ALT HOLD';
      }
    }
    return valid;
  }

  function vnavConstraintMatchesSelected() {
    const alt = indicatedAltFt();
    if (!ROUTE_POINTS.length) return false;
    const idx = clamp(sim.activeWp, 0, ROUTE_POINTS.length - 1);
    for (let i = Math.max(0, idx - 1); i <= Math.min(ROUTE_POINTS.length - 1, idx + 1); i++) {
      const c = routeLegConstraint(ROUTE_POINTS[i]);
      if (c && (Math.abs(c.ft - alt) <= 60 || Math.abs(c.ft - state.mcp.alt) <= 60)) return true;
    }
    return false;
  }

  function vnavRouteConstraints() {
    const out = [];
    ROUTE_POINTS.forEach((leg, index) => {
      const c = routeLegConstraint(leg);
      if (c && c.ft > 100) out.push({ leg, index, ft: c.ft, rule: c.rule, name: leg.name || leg.id || '' });
    });
    return out;
  }

  function deleteOneVnavConstraint(direction) {
    const list = vnavRouteConstraints();
    if (!list.length) return null;
    const rangeStart = Math.max(0, sim.activeWp - 1);
    const candidates = list.filter((item) => item.index >= rangeStart &&
      (direction === 'climb'
        ? (item.ft >= sim.alt - 80 && item.ft < state.mcp.alt - 5)
        : (item.ft > state.mcp.alt + 5 && item.ft <= Math.max(sim.alt, indicatedAltFt()) + 120)));
    if (!candidates.length) return null;
    candidates.sort((a, b) => direction === 'climb' ? a.ft - b.ft : b.ft - a.ft);
    const chosen = candidates[0];
    chosen.leg.altDeleted = true;
    delete chosen.leg.pilotAltFt;
    delete chosen.leg.pilotAltRule;
    return chosen;
  }

  function vnavDescentAtMode() {
    const target = state.mcp.spdIntv ? state.mcp.spd : sim.fmcSpeed;
    const need = requiredN1(sim.ias, sim.vs, sim.alt);
    if (sim.ias < target - 6 || need > idleN1ForConfig() + 1.5) return 'FMC SPD';
    return 'RETARD';
  }

  function resumeVnavClimb(md, m) {
    md.pitchMode = 'VNAV SPD';
    md.vnavDirection = 'climb';
    md.altHoldAlt = null;
    md.vnavAltMCP = null;
    sim.vnavAltHintUntil = 0;
    if (m.at) md.atMode = 'N1';
  }

  function resumeVnavDescent(md, m, speedDescent) {
    md.pitchMode = speedDescent ? 'VNAV SPD' : 'VNAV PTH';
    md.vnavDirection = 'descent';
    md.altHoldAlt = null;
    md.vnavAltMCP = null;
    sim.vnavAltHintUntil = 0;
    if (m.at) md.atMode = speedDescent ? 'RETARD' : vnavDescentAtMode();
  }

  function syncVnavModes(md, m) {
    if (!isVnavMode(md.pitchMode)) {
      state.mcp.spdIntv = false;
      return;
    }
    if (!m.at) return;
    if (md.pitchMode === 'VNAV ALT') {
      md.atMode = 'FMC SPD';
      return;
    }
    const phase = vnavPhase();
    if (state.mcp.spdIntv) {
      if (phase === 'cruise') {
        if (md.pitchMode !== 'VNAV PTH') md.pitchMode = 'VNAV PTH';
        md.atMode = 'MCP SPD';
      } else {
        if (md.pitchMode !== 'VNAV SPD') md.pitchMode = 'VNAV SPD';
        md.atMode = phase === 'climb' ? 'N1' : 'RETARD';
      }
      return;
    }
    if (phase === 'climb') {
      md.atMode = 'N1';
    } else if (phase === 'descent') {
      if (md.pitchMode === 'VNAV PTH') {
        const want = vnavDescentAtMode();
        if (md.atMode === 'FMC SPD' && want === 'RETARD' && sim.ias >= (sim.fmcSpeed || 0) - 1) {
          md.atMode = 'RETARD';
        } else if (md.atMode !== 'FMC SPD' && want === 'FMC SPD') {
          md.atMode = 'FMC SPD';
        } else if (md.atMode !== 'FMC SPD' && md.atMode !== 'RETARD' && md.atMode !== 'ARM') {
          md.atMode = want;
        }
      } else if (md.atMode !== 'RETARD' && md.atMode !== 'ARM') {
        md.atMode = 'RETARD';
      }
    } else if (md.pitchMode === 'VNAV PTH' && md.atMode === 'N1') {
      md.atMode = 'FMC SPD';
    }
  }

  function updateModeLogic() {
    const m = state.mcp, md = m.modes;
    const apOn = md.cmdA || md.cmdB;
    const ilsTuned = ilsApproachConfigured();
    if (sim.phase !== 'air') return;
    if (sim.missed && md.rollMode === 'TRACK HOLD' && md.rollArmed === 'LNAV' && md.pitchMode === 'TO/GA') {
      const threshold = md.goAroundThreshold != null ? md.goAroundThreshold : (md.goAroundDual ? 400 : 50);
      if (runwayRa() > threshold) {
        md.rollMode = 'LNAV';
        md.rollArmed = null;
      }
    }
    if (!sim.missed && md.rollMode === 'LNAV' && sim.activeWp === ROUTE_POINTS.length - 1 && sim.nextDist < 0.2) {
      md.rollMode = apOn ? 'CWS R' : null; // LNAV disconnects at the end of the active route
    }

    if (!m.at) {
      md.atMode = '';
    }
    if (md.cws) {
      md.atMode = m.at ? md.atMode : '';
      if (ilsTuned && md.rollArmed === 'VOR/LOC' && !md.locCaptured && locCapturePredicate()) {
        md.locCaptured = true;
        md.rollMode = 'VOR/LOC';
        md.rollArmed = null;
        if (md.app && !md.gsCaptured) md.pitchArmed = 'G/S';
        md.cws = false; md.cwsSide = null;
        md.cmdA = true;
      }
      syncFlareValidity(md);
      return;
    }

    const ian = isIanApproach(md);
    if (ian) {
      // IAN APP: FAC roll and G/P pitch, single channel only.
      if (md.ian) {
        if (!md.facCaptured) { md.facArmed = true; md.rollArmed = 'FAC'; }
        else { md.facArmed = false; md.rollArmed = null; }
        if (md.app && !md.gpCaptured) { md.gpArmed = true; md.pitchArmed = 'G/P'; }
        else { md.gpArmed = false; if (!md.gpCaptured) md.pitchArmed = null; }
        if (!md.facCaptured && locCapturePredicate()) {
          md.facCaptured = true;
          md.facArmed = false;
          md.rollMode = 'FAC';
          md.rollArmed = null;
        }
        if (!md.gpCaptured && md.facCaptured && sim.ilsAlong > 0.05 && sim.ilsAlong < 12 &&
            Math.abs(sim.gsDots) <= 0.4) {
          md.gpCaptured = true;
          md.gpArmed = false;
          md.pitchArmed = null;
          md.pitchMode = 'G/P';
          md.altHoldAlt = null;
          md.vsArmed = false;
          if (m.at) md.atMode = 'MCP SPD';
          if (md.facCaptured) md.app = false;
        }
        if ((md.cmdA || md.cmdB) && (md.facCaptured || md.gpCaptured || md.rollMode === 'FAC' || md.pitchMode === 'G/P') &&
            runwayRa() < 100 && !sim.ianAutopilotWarn) {
          sim.ianAutopilotWarn = true;
          sound.warn();
          toast('<b>AUTOPILOT</b> — IAN approach below 100 ft RA. Disengage the autopilot and land visually.', 'warn', 3600);
        }
        if (md.cmdA && md.cmdB) md.cmdB = false;
      }
    } else {
      // Localizer and glideslope arming/capture (APP or VOR LOC).
      if (!ilsTuned) {
        if (md.locCaptured || md.gsCaptured || md.app || md.vorloc) {
          if (md.cmdA && md.cmdB) md.cmdB = false;
          md.locCaptured = false; md.gsCaptured = false; md.app = false; md.vorloc = false;
          md.flareArmed = false; md.flareEngaged = false;
          md.rolloutArmed = false; md.rolloutActive = false; md.secondCoupled = false;
          if (md.rollMode === 'VOR/LOC') md.rollMode = apOn ? 'CWS R' : null;
          if (md.pitchMode === 'G/S' || md.pitchMode === 'FLARE') {
            md.pitchMode = 'ALT HOLD'; md.altHoldAlt = sim.alt;
            if (m.at) md.atMode = 'MCP SPD';
          }
        }
        if (md.rollArmed === 'VOR/LOC') md.rollArmed = null;
        if (md.pitchArmed === 'G/S') md.pitchArmed = null;
      } else {
        if (md.app || md.vorloc) {
          if (!md.locCaptured) md.rollArmed = 'VOR/LOC';
          else if (md.rollArmed === 'VOR/LOC') md.rollArmed = null;
          if (md.app && !md.gsCaptured) md.pitchArmed = 'G/S';
          else if (md.pitchArmed === 'G/S' && !md.app) md.pitchArmed = null;
        } else {
          if (md.rollArmed === 'VOR/LOC' && !md.locCaptured) md.rollArmed = null;
          if (md.pitchArmed === 'G/S') md.pitchArmed = null;
        }
      }

      if (ilsTuned && md.rollArmed === 'VOR/LOC' && !md.locCaptured && locCapturePredicate()) {
        md.locCaptured = true;
        md.rollMode = 'VOR/LOC';
        md.rollArmed = null;
        if (md.app && !md.gsCaptured) md.pitchArmed = 'G/S';
      }
      // G/S contracts from above or below and captures at 2/5 dot once the
      // localizer is captured. Capture is inhibited before LOC capture.
      if (ACTIVE.hasGs && ilsTuned && md.pitchArmed === 'G/S' && md.locCaptured && !md.gsCaptured &&
          sim.ilsAlong > 0.05 && sim.ilsAlong < 12 && Math.abs(sim.gsDots) <= 0.4) {
        md.gsCaptured = true;
        md.pitchArmed = null;
        md.pitchMode = 'G/S';
        md.altHoldAlt = null;
        md.vsArmed = false;
        md.flareArmed = false;
        md.flareEngaged = false;
        md.rolloutArmed = false;
        if (m.at) md.atMode = 'MCP SPD';
        if (md.locCaptured) md.app = false;
      }
    }

    // Second A/P coupling below 1500 ft RA after LOC and G/S capture.
    // FLARE and ROLLOUT arm with coupling; landing flaps are not an arming
    // condition (they remain a landing/autoland limitation).
    const ra = runwayRa();
    const dualNow = isDualCmd(md);
    const capturedIls = ACTIVE.hasGs && !isIanApproach(md) && md.locCaptured && md.gsCaptured &&
      (md.rollMode === 'VOR/LOC' || md.rolloutActive || md.rollMode === 'ROLLOUT');
    md.secondCoupled = !!(dualNow && capturedIls && ra <= 1500);
    const noAutolandNow = ACTIVE.hasGs && !isIanApproach(md) && md.locCaptured && ra <= 500 &&
      !(dualNow && md.secondCoupled && (md.flareArmed || md.flareEngaged || md.rolloutArmed || md.rolloutActive));
    if (ACTIVE.hasGs && !isIanApproach(md) && !md.rolloutActive) {
      if (!md.flareEngaged && !noAutolandNow && dualNow && md.secondCoupled && ra <= 1500 && ra > 0) {
        md.flareArmed = true;
        md.rolloutArmed = true;
      } else if (!md.flareEngaged || noAutolandNow) {
        md.flareArmed = false;
        if (!md.rolloutActive && (noAutolandNow || !md.secondCoupled || !dualNow)) md.rolloutArmed = false;
      }
    }
    syncFlareValidity(md);
    // FCOM 4.20.19: if FLARE is not armed by approximately 350 ft RA in a
    // dual-channel approach, both A/Ps automatically disengage.
    if (ACTIVE.hasGs && !isIanApproach(md) && isDualCmd(md) && ra <= 350 && ra > 0 &&
        !md.flareArmed && !md.flareEngaged) {
      md.cmdA = false; md.cmdB = false;
      md.secondCoupled = false;
      md.rolloutArmed = false;
      md.flareArmed = false;
      if (sim.landingAssist) sim.landingAssist.pendingDisconnect = true;
      sound.apDisconnect();
      pmWarningCallout('ap-disconnect', 'Autopilot disconnected — FLARE not armed at 350 feet.', 'ap-disconnect', { audio: 'ap-disconnect-flare' });
      toast('<b>Autopilot</b> — FLARE not armed by 350 ft RA. Both A/Ps disengaged.', 'warn', 3600);
    }

    // Automatic altitude capture and level-off (referenced to Captain's baro).
    const selTrue = selectedAltTrue();
    const diff = selTrue - sim.alt;
    const absDiff = Math.abs(diff);
    if (md.pitchMode === 'V/S' || md.pitchMode === 'MCP SPD' || md.pitchMode === 'TO/GA') {
      const movingToward = (diff > 0 && sim.vs > 20) || (diff < 0 && sim.vs < -20);
      const band = md.pitchMode === 'V/S' ? clamp(Math.abs(sim.vs) * 0.25, 150, 500) : 300;
      if (movingToward && absDiff <= band && absDiff > 5) {
        md.pitchMode = 'ALT ACQ';
        md.altHoldAlt = selTrue;
        md.vsArmed = false;
        if (m.at) md.atMode = 'MCP SPD';
      }
    }
    if (md.pitchMode === 'ALT ACQ') {
      if (absDiff <= 25 && Math.abs(sim.vs) <= 120) {
        md.pitchMode = 'ALT HOLD';
        md.altHoldAlt = selTrue;
        md.altHoldMCP = m.alt;
        md.vsArmed = false;
        if (m.at && md.atMode !== 'MCP SPD') md.atMode = 'MCP SPD';
      }
    }
    if (md.pitchMode === 'VNAV SPD' && !sim.baroFinal) {
      const movingToward = (diff > 0 && sim.vs > 20) || (diff < 0 && sim.vs < -20);
      const band = clamp(Math.abs(sim.vs) * 0.25, 150, 500);
      if (movingToward && absDiff <= band && absDiff > 5) {
        md.pitchMode = 'VNAV ALT';
        md.vnavDirection = 'level';
        md.altHoldAlt = selTrue;
        md.vnavAltMCP = m.alt;
        sim.vnavAltHintUntil = sim.t + 14;
        if (m.at) md.atMode = 'FMC SPD';
      }
    }
    if (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD') {
      if (!sim.baroFinal && absDiff <= 25 && Math.abs(sim.vs) <= 120) {
        md.pitchMode = 'VNAV ALT';
        md.vnavDirection = 'level';
        md.altHoldAlt = selTrue;
        md.vnavAltMCP = m.alt;
        sim.vnavAltHintUntil = sim.t + 14;
        if (m.at) md.atMode = 'FMC SPD';
      }
    }
    if (md.pitchMode === 'VNAV ALT') {
      if (md.altHoldAlt == null) md.altHoldAlt = selTrue;
      if (md.vnavAltMCP == null) md.vnavAltMCP = m.alt;
    }
    syncVnavModes(md, m);
    if (md.pitchMode !== 'ALT HOLD') md.altHoldMCP = null;
    if (md.pitchMode !== 'VNAV ALT') md.vnavAltMCP = null;
    if (md.atMode === 'RETARD' && sim.n1 <= idleN1ForConfig() + 1) md.atMode = 'ARM';
    if (!m.at) md.atMode = '';
  }

  function engageFlare() {
    const md = state.mcp.modes;
    md.flareArmed = false;
    md.flareEngaged = true;
    md.flareEntryVs = sim.vs;
    md.pitchMode = 'FLARE';
    sim.flareUsed = true;
  }

  function clearModesAfterTouchdown() {
    const md = state.mcp.modes;
    md.cmdA = false; md.cmdB = false; md.cws = false; md.cwsSide = null;
    md.rollMode = null; md.rollArmed = null;
    md.pitchMode = null; md.pitchArmed = null;
    md.atMode = state.mcp.at ? 'ARM' : '';
    md.gsCaptured = false; md.locCaptured = false; md.app = false; md.vorloc = false;
    md.ian = false; md.facCaptured = false; md.gpCaptured = false;
    md.facArmed = false; md.gpArmed = false;
    md.flareArmed = false; md.flareEngaged = false;
    md.rolloutArmed = false; md.rolloutActive = false; md.secondCoupled = false;
    md.altHoldAlt = null; md.altHoldMCP = null; md.vnavAltMCP = null; md.vsArmed = false;
    state.mcp.spdIntv = false;
  }

  function cat1AssistEligible(md = state.mcp.modes) {
    if (!ACTIVE || !ACTIVE.isIls || !ACTIVE.hasGs) return false;
    if (ACTIVE.isRnp || ACTIVE.isLoc) return false;
    if (sim.phase !== 'air' || sim.onGround || sim.missed || sim.visualAssist) return false;
    if (isIanApproach(md)) return false;
    if (md.cws || isDualCmd(md)) return false;
    if (!ilsApproachConfigured()) return false;
    if (!CHECKS.gear(state)) return false;
    if (!landingFlapsSet()) return false;
    const captured = md.locCaptured && md.gsCaptured &&
      (md.rollMode === 'VOR/LOC' || md.rolloutActive) && (md.pitchMode === 'G/S' || md.pitchMode === 'FLARE');
    if (captured) return true;
    // Manual takeover fallback: the pilot disconnected the A/P on a tuned ILS
    // final with landing configuration set, even if G/S was not captured yet.
    const onIlsFinal = !md.cmdA && !md.cmdB;
    const continuing = !!(sim.landingAssist && sim.landingAssist.mode === 'CAT1_MANUAL' && sim.landingAssist.active);
    const finalSegment = continuing || (sim.ilsAlong > 0 && sim.ilsAlong <= 12 && runwayRa() <= 2000 && runwayRa() > 0);
    const takeover = !!(sim.landingAssist && (sim.landingAssist.pendingDisconnect || continuing));
    return !!(onIlsFinal && finalSegment && takeover);
  }

  function dualAutolandGuidanceActive(md = state.mcp.modes) {
    return !!(ACTIVE && ACTIVE.isIls && !ACTIVE.isRnp && !ACTIVE.isLoc && !isIanApproach(md) &&
      isDualCmd(md) && md.locCaptured && md.gsCaptured &&
      (md.flareArmed || md.flareEngaged || md.rolloutArmed || md.rolloutActive));
  }

  function manualTakeoverEligible(md = state.mcp.modes) {
    if (!ACTIVE || !(ACTIVE.hasLoc || ACTIVE.isRnp)) return false;
    if (sim.phase !== 'air' || sim.onGround || sim.missed || sim.visualAssist) return false;
    if (md.cmdA || md.cmdB || md.cws) return false;
    if (state.mcp.at) return false;
    if (!CHECKS.gear(state) || !landingFlapsSet()) return false;
    const continuing = !!(sim.landingAssist && sim.landingAssist.mode === 'MANUAL_TAKEOVER' && sim.landingAssist.active);
    const finalSegment = continuing || (sim.ilsAlong > 0 && sim.ilsAlong <= 12 && runwayRa() <= 3000 && runwayRa() > 0);
    if (!finalSegment) return false;
    return !!(sim.landingAssist && (sim.landingAssist.pendingDisconnect || continuing));
  }

  function updateLandingAssist() {
    if (!sim.landingAssist) sim.landingAssist = freshLandingAssist();
    const assist = sim.landingAssist;
    const md = state.mcp.modes;
    if (sim.phase !== 'air' || sim.onGround || sim.missed) {
      if (manualAssistActive() && sim.phase === 'air') clearLandingAssist();
      return;
    }
    if (sim.visualAssist) {
      if (manualAssistActive()) clearLandingAssist();
      return;
    }
    if (dualAutolandGuidanceActive(md)) {
      assist.mode = 'DUAL_AUTOLAND';
      assist.active = false;
      assist.eligible = false;
      assist.source = null;
      assist.flare = false;
      assist.retard = false;
      assist.rollout = false;
      return;
    }
    if (md.flareEngaged) pmModeCallout('flare', 'FLARE.', 'state');
    if (state.mcp.at && md.atMode === 'RETARD') pmModeCallout('retard', 'RETARD', 'state');
    const cat1 = cat1AssistEligible(md);
    const takeover = !cat1 && manualTakeoverEligible(md);
    const eligible = cat1 || takeover;
    assist.eligible = eligible;
    if (!eligible) {
      if (assist.active || MANUAL_ASSIST_MODES.has(assist.mode)) {
        const pending = !!assist.pendingDisconnect;
        Object.assign(assist, freshLandingAssist());
        assist.pendingDisconnect = pending;
      }
      return;
    }
    const wantedMode = cat1 ? 'CAT1_MANUAL' : 'MANUAL_TAKEOVER';
    if (!assist.active || !MANUAL_ASSIST_MODES.has(assist.mode)) {
      const pending = !!assist.pendingDisconnect;
      Object.assign(assist, freshLandingAssist());
      assist.active = true;
      assist.mode = wantedMode;
      assist.source = pending ? 'ap-disconnected' : ((md.cmdA || md.cmdB) ? 'single-channel' : 'manual');
      if (wantedMode === 'CAT1_MANUAL') {
        pmModeCallout('cat1-assist-engage', 'CAT I manual landing — glide path and flare assist active.', 'state');
      } else {
        pmModeCallout('manual-takeover-engage', `Manual takeover — flying the ${ACTIVE.short || 'approach'} to landing.`, 'state', { audio: null });
        toast(`<b>Manual takeover</b> — flying the ${ACTIVE.short || 'approach'} to landing.`, 'info', 3200);
      }
    }
    const ra = runwayRa();
    if (!assist.flare && ra <= 50 && ra > 0) {
      assist.flare = true;
      assist.flareEntryVs = Math.max(350, Math.abs(sim.vs || 700));
      if (assist.mode === 'CAT1_MANUAL') pmModeCallout('cat1-flare-assist', 'CAT I flare assist — 50 feet.', 'state');
      else pmModeCallout('manual-takeover-flare', 'Manual takeover — flare at 50 feet.', 'state', { audio: null });
    }
    if (assist.flare && ra <= 27 && !assist.retard) {
      assist.retard = true;
      if (state.mcp.at && (md.atMode === 'MCP SPD' || md.atMode === 'FMC SPD' || md.atMode === 'RETARD')) md.atMode = 'RETARD';
      if (assist.mode === 'CAT1_MANUAL') pmModeCallout('cat1-retard-assist', 'RETARD', 'state');
      else pmModeCallout('manual-takeover-retard', 'Manual takeover — retard.', 'state', { audio: null });
    }
  }

  function finishAutolandRollout() {
    const md = state.mcp.modes;
    if (!md.rolloutActive && !md.rolloutArmed) return;
    md.rolloutActive = false;
    md.rolloutArmed = false;
    clearModesAfterTouchdown();
    // Trainer automation ends rollout guidance at full stop / taxi transition.
    md.cmdA = false; md.cmdB = false;
  }

  function handleTouchdown(trk) {
    if (sim.phase !== 'air') return;
    if (sim.radio && !sim.decision) {
      sim.decision = sampleDecision();
      gradeDecision(sim.landCall ? 'LAND' : 'Continue');
    }
    sound.stopRadioCallouts();
    const md = state.mcp.modes;
    const surface = RUNWAY.surfaceElevFt(trk.alongNm);
    sim.alt = surface;
    const tdVs = sim.vs, tdGs = sim.gs, tdIas = sim.ias;
    const gearDown = state.gear.position === 'down' && state.gear.handle === 'down';
    const withinLateral = Math.abs(trk.crossNm) <= RUNWAY.halfWidthNm;
    // The displaced threshold starts the landing distance; pavement before it is a short landing.
    const withinLong = trk.alongNm >= 0 && trk.alongNm <= RUNWAY.ldaNm;
    const onRunway = withinLateral && withinLong;
    const flapsOk = landingFlapsSet();
    const manualFlare = !!(ACTIVE.procedural && sim.manualFlare);
    const assistActive = manualAssistActive();
    const cat1Assist = !!(sim.landingAssist && sim.landingAssist.mode === 'CAT1_MANUAL' && sim.landingAssist.active);
    const assistFlare = !!(assistActive && sim.landingAssist.flare);
    const flareUsed = (sim.flareUsed && md.flareEngaged && flapsOk) || manualFlare || assistFlare;
    const flareRequired = ACTIVE.isIls;
    const hard = tdVs < -600;
    let reason = null;
    if (!gearDown) reason = 'GEAR UP';
    else if (!onRunway) {
      if (trk.alongNm < 0) reason = 'SHORT OF RUNWAY';
      else if (trk.alongNm > RUNWAY.ldaNm) reason = 'BEYOND STOP END';
      else reason = 'RUNWAY EXCURSION';
    } else if (!flapsOk) reason = 'FLAPS NOT SET';
    else if (flareRequired && !flareUsed) reason = 'NO FLARE';
    else if (hard) reason = 'HARD LANDING';
    const remainingFt = (RUNWAY.ldaNm - trk.alongNm) * Runway.FT_PER_NM;
    const dualAutoland = !reason && md.cmdA && md.cmdB && md.flareEngaged && md.secondCoupled &&
      md.locCaptured && md.gsCaptured && ACTIVE.hasGs && !isIanApproach(md) && !md.cws;
    sim.touchdown = {
      ias: tdIas, gs: tdGs, vs: tdVs,
      alongFt: trk.alongNm * Runway.FT_PER_NM,
      crossFt: trk.crossNm * Runway.FT_PER_NM,
      remainingFt,
      flareUsed,
      manualFlare,
      cat1Assist,
      manualTakeover: assistActive,
      hard,
      success: reason === null,
      reason,
      taxiing: false,
      parked: false,
      parkedStand: null,
      time: sim.t
    };
    sim.onGround = true;
    sim.vs = 0;
    sim.iasRate = 0;
    sim.overrun = false;
    if (!gearDown || !onRunway) {
      sim.phase = 'unsafe';
      sim.gs = 0; sim.ias = 0; sim.tas = 0; sim.groundSpeed = 0;
      sim.spoilersDeployed = false;
      sim.atDisconnectTimer = 0;
      state.mcp.at = false;
      clearModesAfterTouchdown();
      clearLandingAssist();
      setFlightPhase(FLIGHT_PHASES.UNSAFE, 'unsafe-touchdown');
      pmWarningCallout('unsafe-touchdown', `Unsafe touchdown — ${reason}.`, 'touchdown');
      sound.warn();
      toast(`<b>Unsafe touchdown</b> — ${reason}. ${Math.round(Math.abs(tdVs))} fpm at touchdown.`, 'warn', 5200);
      renderAll();
      return;
    }
    sim.phase = 'rollout';
    sim.reverserCmd = true;
    sim.reverser = 0;
    sim.groundSpeed = Math.max(0, tdGs);
    sim.gs = tdGs;
    // Keep indicated speed continuous at touchdown; it bleeds smoothly toward ground speed.
    sim.ias = tdIas;
    sim.tas = tdIas * (1 + sim.alt * 0.0000151);
    sim.groundPitch = clamp(sim.pitch, 0, 5);
    sim.flarePitch = 0;
    // Keep touchdown crab briefly; rollout smoothly decrabs to runway heading.
    sim.track = activeCrs();
    sim.roll = 0;
    sim.atDisconnectTimer = 2.0;
    // Armed speed brake moves to full UP on touchdown; a pilot-selected FLT detent stays at FLT.
    if (state.speedbrake === 'ARMED') state.speedbrake = 'UP';
    sim.spoilersDeployed = state.speedbrake === 'UP' || state.speedbrake === 'FLT';
    // A DOWN lever with reverse engaged above 60 kt moves to full UP once on rollout engagement.
    if (state.speedbrake === 'OFF') onReverseEngaged();
    if (dualAutoland) {
      // Successful dual autoland: FLARE completes at touchdown; the A/P stays
      // engaged and ROLLOUT replaces VOR/LOC roll until full stop or crew action.
      md.flareArmed = false;
      md.flareEngaged = false;
      md.rolloutArmed = false;
      md.rolloutActive = true;
      md.rollMode = 'ROLLOUT';
      md.pitchMode = null;
      md.pitchArmed = null;
      md.app = false;
      md.vorloc = false;
      md.secondCoupled = true;
    } else {
      clearModesAfterTouchdown();
    }
    if (!reason && assistActive) {
      sim.landingAssist.active = true;
      sim.landingAssist.rollout = true;
    } else if (dualAutoland) {
      sim.landingAssist = Object.assign(freshLandingAssist(), { mode: 'DUAL_AUTOLAND', rollout: true });
    } else {
      clearLandingAssist();
    }
    setFlightPhase(FLIGHT_PHASES.ROLLOUT, 'touchdown');
    if (ACTIVE.procedural && guided.mode === 'guided' && !reason) {
      guided.phase = 'afterLanding';
      guided.verifiedAfter = {};
      guided.verifiedAfterSig = {};
      guided.afterLandingFinished = false;
      guided.focusKind = 'flow';
      guided.focusId = null;
      cancelFinish();
      syncProceduralFlow(false);
      guided.flowInitialized = true;
      const nextAfter = nextProceduralFocus('afterLanding');
      if (nextAfter) guided.focusId = nextAfter.id;
    }
    sound.touchdown(tdVs);
    if (reason) {
      sound.warn();
      pmModeCallout('touchdown-unsuccessful', `Touchdown — ${reason}.`, 'touchdown');
      toast(`<b>Landing not successful</b> — ${reason}${reason === 'NO FLARE' ? ' (no flare assist available)' : ''}.`, 'warn', 4800);
    } else {
      pmModeCallout('touchdown', `Touchdown — ${Math.round(remainingFt)} ft remaining, ${sim.spoilersDeployed ? 'spoilers deployed' : 'spoilers stowed'}, reverse ${sim.reverserCmd ? 'commanded' : 'stowed'}.`, 'touchdown');
      toast(`<b>Touchdown</b> — ${Math.round(remainingFt)} ft runway remaining.`, 'ok', 3000);
    }
    renderAll();
  }

  function rolloutDecelFps2() {
    const ab = { '1': 4.0, '2': 5.0, '3': 6.0, 'MAX': 7.5 };
    const base = 0.8 + (sim.spoilersDeployed ? 1.4 : 0);
    // Autobrake commands a target total deceleration, not an increment on top of drag/friction.
    let decel = (!state.brakeDisarmed && state.gear.position === 'down' && ab[state.autobrake]) ? ab[state.autobrake] : base;
    if (sim.phase === 'overrun') decel += 2.0;
    const rev = clamp(Number(sim.reverser) || 0, 0, 1);
    decel += rev * (1.0 + 2.0 * clamp((sim.groundSpeed || 0) / 150, 0, 1));
    return decel;
  }

  function tickGroundSystems(s) {
    if (sim.phase === 'air') return;
    const rolling = sim.phase === 'rollout' || sim.phase === 'overrun';
    if (!rolling) sim.reverserCmd = false;
    let rev = clamp(Number(sim.reverser) || 0, 0, 1);
    if (sim.reverserCmd && (sim.groundSpeed || 0) <= REVERSE_STOW_KT) {
      sim.reverserCmd = false;
      pmModeCallout('reverse-stow', 'Reverse stowed — 60 knots.', 'reverse');
      toast('<b>Reverse</b> — auto stowed below 60 kt.', 'info', 2400);
    }
    if (sim.atDisconnectTimer > 0) {
      sim.atDisconnectTimer = Math.max(0, sim.atDisconnectTimer - s);
      if (sim.atDisconnectTimer === 0) {
        state.mcp.at = false;
        state.mcp.modes.atMode = '';
        sim.manualN1 = GROUND_IDLE_N1;
      }
    }
    const revTarget = sim.reverserCmd ? 1 : 0;
    rev += clamp(revTarget - rev, -1.5 * s, 1.5 * s);
    sim.reverser = rev;
    const idleTarget = GROUND_IDLE_N1 + rev * (REVERSE_FULL_N1 - GROUND_IDLE_N1);
    const diff = idleTarget - sim.n1;
    const rate = diff > 0 ? 16 : (rev > 0.02 ? 10 : 4.5);
    sim.n1 += clamp(diff, -rate * s, rate * s);
  }

  function onReverseEngaged() {
    if (sim.phase !== 'rollout' && sim.phase !== 'overrun') return false;
    if ((sim.groundSpeed || 0) <= REVERSE_STOW_KT) return false;
    if (state.speedbrake !== 'OFF') return false;
    state.speedbrake = 'UP';
    sim.spoilersDeployed = true;
    return true;
  }

  function tickRollout(s) {
    if (sim.phase !== 'rollout' && sim.phase !== 'overrun') return;
    if (state.speedbrake === 'OFF') sim.spoilersDeployed = false;
    else if (state.speedbrake === 'FLT' || state.speedbrake === 'UP') sim.spoilersDeployed = true;
    else if (state.speedbrake === 'ARMED' && sim.phase === 'rollout') {
      state.speedbrake = 'UP';
      sim.spoilersDeployed = true;
    }
    tickGroundSystems(s);
    const md = state.mcp.modes;
    const decel = rolloutDecelFps2();
    if (sim.groundSpeed > 0) {
      sim.groundSpeed = Math.max(0, sim.groundSpeed - (decel / 1.68781) * s);
      sim.runwayAlongNm += (sim.groundSpeed * 1.68781 * s) / Runway.FT_PER_NM;
    }
    // ROLLOUT guidance and the CAT I manual rollout assist track the localizer
    // centreline with rudder/nosewheel steering.
    const manualRollout = !!(manualAssistActive() && sim.landingAssist.rollout);
    if ((md.rolloutActive && (md.cmdA || md.cmdB) && !md.cws) || manualRollout) {
      sim.runwayCrossNm *= Math.max(0, 1 - 2.5 * s);
      if (Math.abs(sim.runwayCrossNm) < 1e-6) sim.runwayCrossNm = 0;
    }
    const pos = RUNWAY.fromRunway(sim.runwayAlongNm, sim.runwayCrossNm);
    sim.x = pos.x; sim.y = pos.y;
    // Smooth decrab and nose lowering after touchdown.
    const hdgErr = angleDiff(activeCrs(), sim.hdg);
    sim.hdg = mod(sim.hdg + clamp(hdgErr, -10 * s, 10 * s), 360);
    if (Math.abs(angleDiff(activeCrs(), sim.hdg)) < 0.02) sim.hdg = activeCrs();
    sim.track = activeCrs(); sim.roll = 0; sim.vs = 0;
    sim.gs = sim.groundSpeed;
    sim.ias += (sim.groundSpeed - sim.ias) * Math.min(1, 1.2 * s);
    sim.tas += (sim.groundSpeed - sim.tas) * Math.min(1, 1.2 * s);
    sim.alt = RUNWAY.surfaceElevFt(clamp(sim.runwayAlongNm, 0, RUNWAY.ldaNm));
    const pitchTarget = sim.groundSpeed > 25 ? clamp(1.4 * (sim.groundSpeed / 100), 0, 1.4) : 0;
    sim.groundPitch += (pitchTarget - sim.groundPitch) * Math.min(1, 0.8 * s);
    sim.pitch = clamp(sim.groundPitch, -2, 12);
    sim.touchdown.remainingFt = (RUNWAY.ldaNm - sim.runwayAlongNm) * Runway.FT_PER_NM;
    if (sim.runwayAlongNm > RUNWAY.ldaNm && !sim.overrun && sim.groundSpeed > 0.4) {
      sim.overrun = true;
      sim.phase = 'overrun';
      sim.touchdown.success = false;
      sim.touchdown.reason = 'RUNWAY OVERRUN';
      clearLandingAssist();
      setFlightPhase(FLIGHT_PHASES.UNSAFE, 'runway-overrun');
      pmWarningCallout('runway-overrun', 'Runway overrun.', 'warning');
      sound.warn();
      toast(`<b>Runway overrun</b> — ${Math.round(-sim.touchdown.remainingFt)} ft past stop end. ${sim.radio ? 'Restart arrival' : 'Restart final'} or Reset.`, 'warn', 5000);
    } else if (Math.abs(sim.runwayCrossNm) > RUNWAY.halfWidthNm + 0.0005 && sim.groundSpeed > 0.4) {
      sim.phase = 'unsafe';
      sim.touchdown.success = false;
      sim.touchdown.reason = 'RUNWAY EXCURSION';
      sim.groundSpeed = 0; sim.gs = 0; sim.ias = 0; sim.tas = 0;
      sim.spoilersDeployed = false;
      clearLandingAssist();
      setFlightPhase(FLIGHT_PHASES.UNSAFE, 'runway-excursion');
      pmWarningCallout('runway-excursion', 'Runway excursion.', 'warning');
      sound.warn();
      toast('<b>Runway excursion</b> — aircraft left the paved surface.', 'warn', 5000);
      return;
    }
    if (sim.phase === 'rollout' && !sim.taxi) {
      const alongM = sim.runwayAlongNm * 1852;
      const crossM = sim.runwayCrossNm * 1852;
      const start = EHEHTaxi.runwayToChart(RUNWAY.runwayId, alongM, crossM);
      const exit = EHEHTaxi.chooseExit(RUNWAY.runwayId, start.a);
      const exitDistance = exit ? Math.hypot(exit.a - start.a, start.c) : 0;
      const fastRunway = exitDistance >= EHEHTaxi.RUNWAY_SPEED_MIN_DISTANCE_M;
      const readyForTaxi = sim.groundSpeed < EHEHTaxi.TAXI_SPEED_KT ||
        (fastRunway && sim.groundSpeed <= EHEHTaxi.RUNWAY_SPEED_KT);
      if (readyForTaxi) {
        finishAutolandRollout();
        const standId = EHEHTaxi.pickStand(Math.random);
        const route = EHEHTaxi.buildRoute({
          runwayId: RUNWAY.runwayId,
          startA: start.a,
          startC: start.c,
          standId,
          rng: Math.random
        });
        if (route) {
          if (fastRunway) route.runwaySpeedKt = EHEHTaxi.RUNWAY_SPEED_KT;
          // First point where the aircraft has left the runway strip. Radio
          // clearance gates the taxi beyond this point, not the runway exit.
          route.vacateDistanceM = EHEHTaxi.runwayVacateDistance(route, 4);
          sim.taxi = route;
          sim.taxiYawRate = 0;
          sim.phase = 'taxi';
          sim.touchdown.taxiing = true;
          clearLandingAssist();
          setFlightPhase(FLIGHT_PHASES.TAXI, 'rollout-to-taxi');
          pmModeCallout('taxi', `Taxi — vacating via ${route.exit}.`, 'taxi');
          return;
        }
      }
    }
    if (sim.groundSpeed <= 0.4) {
      finishAutolandRollout();
      clearLandingAssist();
      sim.groundSpeed = 0; sim.gs = 0; sim.ias = 0; sim.tas = 0; sim.vs = 0;
      sim.touchdown.stopped = true;
      if (sim.phase === 'rollout') {
        sim.phase = 'stopped';
        setFlightPhase(FLIGHT_PHASES.AFTER_LANDING, 'rollout-stopped');
      }
    }
  }

  function taxiWorldPoint(a, c) {
    const chart = RUNWAY.chartToRunway(a, c);
    const alongNm = chart.alongM / 1852;
    const crossNm = chart.crossM / 1852;
    const world = RUNWAY.fromRunway(alongNm, crossNm);
    return { x: world.x, y: world.y, alongNm, crossNm };
  }

  function taxiRouteHeading(route, distanceM) {
    const total = Number(route.lengthM) || 0;
    const d = clamp(Number(distanceM) || 0, 0, total);
    const span = 5;
    const d0 = clamp(d - span, 0, total);
    const d1 = clamp(d + span, 0, total);
    const p0 = EHEHTaxi.sampleRoute(route, d0);
    const p1 = EHEHTaxi.sampleRoute(route, d1);
    if (!p0 || !p1) return sim.hdg;
    const w0 = taxiWorldPoint(p0.a, p0.c);
    const w1 = taxiWorldPoint(p1.a, p1.c);
    let dEast = w1.x - w0.x;
    let dNorth = w1.y - w0.y;
    if (Math.hypot(dEast, dNorth) < 1e-10) return sim.hdg;
    return mod((Math.atan2(dEast, dNorth) * 180) / Math.PI - VAR_DEG, 360);
  }

  function tickTaxi(s) {
    if (sim.phase !== 'taxi' || !sim.taxi) return;
    tickGroundSystems(s);
    const route = sim.taxi;
    const planned = EHEHTaxi.targetSpeedKt(route, route.distanceM);
    let target = Math.min(Number(route.speedKt) || EHEHTaxi.TAXI_SPEED_KT, planned);
    const holdForGround = !!(sim.radio && !sim.radio.taxiCleared);
    if (holdForGround) {
      const vacate = Number(route.vacateDistanceM) || 0;
      const remaining = Math.max(0, vacate - (Number(route.distanceM) || 0));
      const limitKt = Math.sqrt(2 * EHEHTaxi.TAXI_BRAKE_MPS2 * remaining) * 1.943844;
      target = Math.min(target, limitKt);
    }
    sim.groundSpeed = EHEHTaxi.stepTaxiSpeed(sim.groundSpeed, target, s);
    let step = sim.groundSpeed * 0.514444 * s;
    if (holdForGround) {
      const vacate = Number(route.vacateDistanceM) || 0;
      const remain = Math.max(0, vacate - (Number(route.distanceM) || 0));
      if (step > remain) {
        step = remain;
        sim.groundSpeed = Math.min(sim.groundSpeed, 0.4);
      }
    }
    route.distanceM = Math.min(route.lengthM, (Number(route.distanceM) || 0) + step);
    if (!route.parked && route.distanceM >= route.lengthM - 1e-9) {
      route.distanceM = route.lengthM;
      route.parked = true;
    }
    const sample = EHEHTaxi.sampleRoute(route, route.distanceM);
    if (!sample) return;
    const here = taxiWorldPoint(sample.a, sample.c);
    const desiredHeading = taxiRouteHeading(route, route.distanceM);
    const yaw = EHEHTaxi.stepTaxiHeading(sim.hdg, desiredHeading, Number(sim.taxiYawRate) || 0, s);
    sim.hdg = yaw.hdg; sim.taxiYawRate = yaw.yawRate;
    sim.track = sim.hdg;
    sim.x = here.x; sim.y = here.y;
    sim.runwayAlongNm = here.alongNm;
    sim.runwayCrossNm = here.crossNm;
    sim.roll = 0; sim.vs = 0;
    sim.groundPitch += (0 - sim.groundPitch) * Math.min(1, 4 * s);
    sim.pitch += (0 - sim.pitch) * Math.min(1, 4 * s);
    sim.gs = sim.groundSpeed;
    sim.ias += (sim.groundSpeed - sim.ias) * Math.min(1, 1.2 * s);
    sim.tas += (sim.groundSpeed - sim.tas) * Math.min(1, 1.2 * s);
    sim.alt = RUNWAY.surfaceElevFt(clamp(here.alongNm, 0, RUNWAY.ldaNm));
    sim.onGround = true;
    if (sim.touchdown) sim.touchdown.taxiing = !route.parked;
    if (route.parked) {
      sim.groundSpeed = 0; sim.taxiYawRate = 0; sim.gs = 0; sim.ias = 0; sim.tas = 0;
      sim.vs = 0; sim.roll = 0; sim.pitch = 0; sim.groundPitch = 0;
      if (sim.touchdown) {
        sim.touchdown.stopped = true;
        sim.touchdown.taxiing = false;
        sim.touchdown.parked = true;
        sim.touchdown.parkedStand = route.stand;
      }
      sim.phase = 'stopped';
      setFlightPhase(FLIGHT_PHASES.PARKED, 'parked');
      pmModeCallout('parked', `Parked at stand ${route.stand}.`, 'parked');
      toast(`<b>Parked</b> — ${route.stand}.`, 'info', 3200);
    }
  }

  function applyCwsRollLaw(s, md) {
    const ax = manualInputAxis();
    // CWS roll: control pressure banks the airplane; releasing holds attitude.
    // A released bank of 6 degrees or less rolls wings level unless inhibited.
    if (Math.abs(ax.roll) > 0) {
      sim.roll = clamp(sim.roll + ax.roll * 15 * s, -30, 30);
    } else if (Math.abs(sim.roll) <= 6 && !cwsRollHeadingHoldInhibited(md)) {
      sim.roll += clamp(0 - sim.roll, -6 * s, 6 * s);
      if (Math.abs(sim.roll) < 0.05) sim.roll = 0;
    }
  }

  function applyCwsPitchLaw(s) {
    const ax = manualInputAxis();
    // CWS pitch: control pressure changes pitch; releasing holds attitude.
    if (Math.abs(ax.pitch) > 0) {
      sim.vs = clamp(sim.vs + ax.pitch * 650 * s, -3000, 3000);
    }
  }

  function tickFlight(dtMs) {
    const s = Math.min(0.12, dtMs / 1000);
    if (s <= 0) return;
    const m = state.mcp, md = m.modes;
    updateIlsGeometry();
    const rawLocRate = (sim.locDots - sim.prevLocDots) / s;
    sim.locRate += (rawLocRate - sim.locRate) * Math.min(1, 6 * s);
    sim.prevLocDots = sim.locDots;
    updateRouteProgress();
    updateVnavPath();
    if (sim.phase === 'rollout' || sim.phase === 'overrun') {
      tickRollout(s);
      updateIlsGeometry();
      updateRouteProgress();
      updateVnavPath();
      return;
    }
    if (sim.phase === 'taxi') {
      tickTaxi(s);
      updateIlsGeometry();
      updateRouteProgress();
      updateVnavPath();
      return;
    }
    if (sim.phase !== 'air') {
      tickGroundSystems(s);
      sim.groundPitch *= Math.max(0, 1 - 0.5 * s);
      sim.pitch = clamp(sim.groundPitch, -2, 8);
      updateIlsGeometry();
      updateRouteProgress();
      return;
    }
    // Non-legacy VNAV managed speed schedule: climb at 250/280, descent 210 ->
    // 180 approaching the terminal area -> 151 with landing flaps, limited by
    // LEGS speed and altitude restrictions.
    if (!ACTIVE.legacy && m.at && isVnavMode(md.pitchMode)) {
      const phase = vnavPhase();
      const base = phase === 'climb' ? (sim.alt < 10000 ? 250 : 280) : managedVnavSpeed();
      sim.fmcSpeed = vnavSpeedTarget(base);
    }
    updateModeLogic();

    // Dual-channel autoland flare: arm below 1500 ft RA, engage at ~50 ft RA.
    if (md.gsCaptured && md.pitchMode === 'G/S' && md.flareArmed && isDualCmd(md) &&
        md.secondCoupled && md.locCaptured && md.rollMode === 'VOR/LOC' && !isIanApproach(md)) {
      const ra = runwayRa();
      if (ra <= 50 && ra > 0) engageFlare();
    }
    // ROLLOUT engages at approximately 2 ft RA, replacing VOR/LOC roll.
    if (md.flareEngaged && md.rolloutArmed && isDualCmd(md) && md.secondCoupled &&
        md.locCaptured && md.gsCaptured && !isIanApproach(md) && md.rollMode === 'VOR/LOC') {
      const ra = runwayRa();
      if (ra <= 2 && ra > 0) {
        md.rolloutArmed = false;
        md.rolloutActive = true;
        md.rollMode = 'ROLLOUT';
      }
    }
    if (md.flareEngaged && m.at && md.atMode === 'MCP SPD' && runwayRa() <= 27) {
      md.atMode = 'RETARD';
    }
    updateLandingAssist();
    const assistActive = manualAssistActive();

    const apCmd = md.cmdA || md.cmdB;
    const cws = !!md.cws;
    let cmdBank = 0, cmdVs = sim.vs;
    let hasRoll = false, hasPitch = false;

    if (!cws) {
      if (md.rollMode === 'HDG SEL') {
        hasRoll = true;
        const err = angleDiff(m.hdg, sim.hdg);
        cmdBank = Math.abs(err) < 0.2 ? 0 : clamp(err * 8, -25, 25);
      } else if (md.rollMode === 'LNAV') {
        hasRoll = true;
        const err = angleDiff(lnavTargetHdg(), sim.hdg);
        cmdBank = Math.abs(err) < 0.15 ? 0 : clamp(err * 6, -25, 25);
      } else if (md.rollMode === 'TRACK HOLD') {
        hasRoll = true;
        const targetTrack = md.trackHold != null ? md.trackHold : sim.track;
        const targetHdg = headingForTrackTrue(mod(targetTrack + VAR_DEG, 360));
        const err = angleDiff(targetHdg, sim.hdg);
        cmdBank = Math.abs(err) < 0.2 ? 0 : clamp(err * 8, -25, 25);
      } else if (md.rollMode === 'VOR/LOC' || md.rollMode === 'FAC') {
        hasRoll = true;
        const desiredOffset = clamp(-42 * sim.locLat, -28, 28);
        const desiredTrack = mod(activeCrs() + desiredOffset, 360);
        const trackErr = angleDiff(desiredTrack, sim.track);
        cmdBank = Math.abs(trackErr) < 0.15 ? 0 : clamp(trackErr * 3.2, -25, 25);
      }
      if (md.rollMode === 'ROLLOUT' && sim.onGround) {
        hasRoll = true;
        const trackErr = angleDiff(activeCrs(), sim.track);
        cmdBank = 0; // nosewheel/rudder steering keeps centerline in tickRollout
        sim.track = mod(sim.track + clamp(trackErr, -10 * s, 10 * s), 360);
      }
      const pm = md.pitchMode;
      if (pm === 'V/S') {
        hasPitch = true; cmdVs = m.vs;
      } else if (pm === 'ALT ACQ') {
        hasPitch = true;
        const acqAlt = selectedAltTrue();
        cmdVs = clamp((acqAlt - sim.alt) * 4.5, -1800, 1800);
        if (Math.abs(acqAlt - sim.alt) < 2 && Math.abs(sim.vs) < 50) cmdVs = 0;
      } else if (pm === 'ALT HOLD') {
        hasPitch = true;
        const hold = md.altHoldAlt != null ? md.altHoldAlt : selectedAltTrue();
        cmdVs = clamp((hold - sim.alt) * 4, -1500, 1500);
        if (Math.abs(hold - sim.alt) < 3 && Math.abs(sim.vs) < 40) cmdVs = 0;
      } else if (pm === 'MCP SPD') {
        hasPitch = true;
        const weightN = aircraftWeightKg() * G0;
        const tNow = thrustFromN1(sim.n1, sim.alt);
        const dNow = dragForceN(sim.ias, sim.alt);
        const sinGammaEq = clamp((tNow - dNow) / weightN, -0.35, 0.35);
        const vsEq = sinGammaEq * Math.max(60, sim.gs) * 101.27;
        cmdVs = clamp(vsEq + (sim.ias - m.spd) * 80, -4000, 3000);
      } else if (pm === 'VNAV PTH') {
        hasPitch = true;
        cmdVs = vnavTargetVs();
      } else if (pm === 'VNAV SPD') {
        hasPitch = true;
        const target = state.mcp.spdIntv ? m.spd : (sim.fmcSpeed || m.spd);
        const weightN = aircraftWeightKg() * G0;
        const tNow = thrustFromN1(sim.n1, sim.alt);
        const dNow = dragForceN(sim.ias, sim.alt);
        const sinGammaEq = clamp((tNow - dNow) / weightN, -0.35, 0.35);
        const vsEq = sinGammaEq * Math.max(60, sim.gs) * 101.27;
        if (vnavPhase() === 'climb') {
          cmdVs = clamp(vsEq + (sim.ias - target) * 35, 300, 3500);
        } else {
          cmdVs = clamp(vsEq + (sim.ias - target) * 80, -4000, 3000);
        }
      } else if (pm === 'VNAV ALT') {
        hasPitch = true;
        const hold = md.altHoldAlt != null ? md.altHoldAlt : selectedAltTrue();
        cmdVs = clamp((hold - sim.alt) * 4, -1500, 1500);
        if (Math.abs(hold - sim.alt) < 3 && Math.abs(sim.vs) < 40) cmdVs = 0;
      } else if (pm === 'G/S' || pm === 'G/P') {
        hasPitch = true;
        const pathAlt = RUNWAY.pathAltAt(sim.x, sim.y);
        cmdVs = clamp(-sim.gs * 5.307 + (pathAlt - sim.alt) * 10, -2200, 1000);
      } else if (pm === 'TO/GA') {
        hasPitch = true;
        // Trade surplus airspeed for climb while maintaining a positive rate.
        const targetIas = goAroundTargetSpeed() + 0;
        cmdVs = clamp(1500 + (sim.ias - targetIas) * 65, 600, 3500);
      } else if (pm === 'FLARE') {
        hasPitch = true;
        const ra = clamp(runwayRa(), 0, 50);
        const entry = Math.max(350, Math.abs(md.flareEntryVs || sim.vs || 700));
        const targetSink = 120 + (ra / 50) * (entry - 120);
        cmdVs = -targetSink;
      }
    } else {
      cmdBank = Math.abs(sim.roll) <= 6 && !cwsRollHeadingHoldInhibited(md) ? 0 : sim.roll;
    }
    // Manual takeover assist (CAT I ILS or generic A/P + A/T off): fly the
    // runway course and path, flare below 50 ft and retard near 27 ft without
    // synthesizing dual/autoland FMA annunciations.
    if (assistActive) {
      hasRoll = true;
      hasPitch = true;
      const desiredOffset = clamp(-42 * sim.locLat, -28, 28);
      const desiredTrack = mod(activeCrs() + desiredOffset, 360);
      const trackErr = angleDiff(desiredTrack, sim.track);
      cmdBank = Math.abs(trackErr) < 0.15 ? 0 : clamp(trackErr * 3.2, -25, 25);
      const raNow = runwayRa();
      if (sim.landingAssist.flare && raNow <= 50) {
        const ra = clamp(Math.max(0, raNow), 0, 50);
        const entry = Math.max(350, Math.abs(sim.landingAssist.flareEntryVs || sim.vs || 700));
        const targetSink = 120 + (ra / 50) * (entry - 120);
        cmdVs = -targetSink;
      } else {
        const pathAlt = RUNWAY.pathAltAt(sim.x, sim.y);
        cmdVs = clamp(-sim.gs * 5.307 + (pathAlt - sim.alt) * 10, -2200, 1000);
      }
    }
    // Explicit trainer handoff for a visual finish without manual pitch
    // or roll controls. Never manufacture an ILS FLARE annunciation.
    if (!ACTIVE.procedural && !ACTIVE.isIls && !isIanApproach(md) && !sim.missed && sim.landCall && sim.decision && runwayRa() <= 180) {
      if (!sim.visualAssist) {
        sim.visualAssist = true;
        Object.assign(md, freshState().mcp.modes, { cmdA: false, rollMode: null, pitchMode: null });
      }
      const ra = Math.max(0, runwayRa());
      hasRoll = hasPitch = true;
      const track = activeCrs() + clamp(-60 * sim.locLat, -12, 12);
      cmdBank = clamp(angleDiff(track, sim.track) * 3.2, -10, 10);
      cmdVs = ra > 50 ? clamp(-sim.gs * 5.307 + (RUNWAY.pathAltAt(sim.x, sim.y) - sim.alt) * 10, -1000, 0)
        : -(120 + ra / 50 * (sim.gs * 5.307 - 120));
      if (m.at && ra <= 27) md.atMode = 'RETARD';
    }
    sim.cmdBank = cmdBank;
    sim.cmdVs = cmdVs;

    // Autothrottle thrust target: solve the energy balance for the N1 that
    // holds the current path/speed, then add a speed-error correction.
    const idleN1 = idleN1ForConfig();
    const n1Need = requiredN1(sim.ias, sim.vs, sim.alt);
    let n1Cmd;
    if (assistActive && !m.at) {
      // Pilot disconnected A/T: the takeover flies approach thrust manually.
      const targetIas = manualTakeoverTargetIas();
      n1Cmd = sim.landingAssist.retard ? idleN1 : n1Need + (targetIas - sim.ias) * 2.0;
      md.atMode = '';
    } else if (!m.at) {
      n1Cmd = sim.manualN1;
      md.atMode = '';
    } else {
      if (md.atMode === 'MCP SPD') n1Cmd = n1Need + (m.spd - sim.ias) * 2.0;
      else if (md.atMode === 'FMC SPD') n1Cmd = n1Need + (sim.fmcSpeed - sim.ias) * 2.0;
      else if (md.atMode === 'N1') n1Cmd = maxClimbN1(sim.alt);
      else if (md.atMode === 'TO/GA') n1Cmd = md.gaFull ? FULL_GA_N1 : REDUCED_GA_N1;
      else if (md.atMode === 'RETARD' || md.atMode === 'ARM') n1Cmd = idleN1;
      else n1Cmd = sim.n1;
    }
    n1Cmd = clamp(n1Cmd, idleN1, 95);
    sim.n1 += clamp(n1Cmd - sim.n1, -8 * s, 8 * s);
    if (md.atMode === 'TO/GA' && !md.gaFull && sim.n1 >= REDUCED_GA_N1 - 0.5) md.gaReducedReached = true;

    // Aircraft response to AP/FD commands. Vertical speed follows the command
    // through a finite response rate instead of snapping instantly to the target.
    if (assistActive) {
      sim.manualVs = null;
      if (hasRoll) sim.roll += clamp(cmdBank - sim.roll, -8 * s, 8 * s);
      else sim.roll += clamp(0 - sim.roll, -8 * s, 8 * s);
      if (hasPitch) sim.vs += clamp((cmdVs - sim.vs) * 1.65 * s, -240 * s, 240 * s);
      else sim.vs += (0 - sim.vs) * Math.min(1, 0.05 * s);
    } else if (sim.visualAssist || (apCmd && !cws)) {
      sim.manualVs = null;
      if (!sim.visualAssist && md.rollMode === 'CWS R') {
        applyCwsRollLaw(s, md);
      } else if (hasRoll) sim.roll += clamp(cmdBank - sim.roll, -8 * s, 8 * s);
      else { sim.roll += clamp(0 - sim.roll, -8 * s, 8 * s); }
      if (!sim.visualAssist && md.pitchMode === 'CWS P') {
        applyCwsPitchLaw(s);
      } else if (hasPitch) sim.vs += clamp((cmdVs - sim.vs) * 1.65 * s, -240 * s, 240 * s);
      else sim.vs += (0 - sim.vs) * Math.min(1, 0.05 * s);
    } else if (cws) {
      sim.manualVs = null;
      applyCwsRollLaw(s, md);
      applyCwsPitchLaw(s);
    } else if (ACTIVE.procedural) {
      // Manual flight with the autopilot off: pitch input drives flight path,
      // roll input banks the aircraft. Neutral roll slowly wings-level.
      const ax = manualInputAxis();
      if (Math.abs(ax.roll) > 0) sim.roll = clamp(sim.roll + ax.roll * 18 * s, -30, 30);
      else sim.roll += clamp(0 - sim.roll, -2 * s, 2 * s);
      if (sim.manualVs == null) sim.manualVs = sim.vs;
      if (Math.abs(ax.pitch) > 0) {
        sim.manualVs = clamp(sim.manualVs + ax.pitch * 1200 * s, -3500, 3000);
        sim.vs += clamp((sim.manualVs - sim.vs) * 2.4 * s, -700 * s, 700 * s);
      } else {
        sim.manualVs = sim.vs;
      }
      if (ax.pitch > 0 && sim.vs < 0 && runwayRa() <= 60) sim.manualFlare = true;
    } else {
      // FD only / manual: wings gently level; existing vertical path persists.
      sim.roll += clamp(0 - sim.roll, -3 * s, 3 * s);
    }

    // Heading from bank (coordinated turn approximation).
    const tasMs = Math.max(30, sim.tas) * 0.514444;
    if (Math.abs(sim.roll) > 0.08) {
      const turnRate = ((Math.tan((sim.roll * Math.PI) / 180) * 9.80665) / tasMs) * (180 / Math.PI);
      sim.hdg = mod(sim.hdg + turnRate * s, 360);
    }

    // Altitude and airspeed integration with the airborne envelope restored.
    sim.alt = clamp(sim.alt + (sim.vs * s) / 60, 0, 41000);
    const weightN = aircraftWeightKg() * G0;
    const accelMps2 = (thrustFromN1(sim.n1, sim.alt) - dragForceN(sim.ias, sim.alt) - weightN * flightPathSin(sim.vs, sim.gs)) / aircraftWeightKg();
    const iasRate = clamp(accelMps2 / 0.514444, -4, 4);
    sim.iasRate += (iasRate - sim.iasRate) * Math.min(1, 2.5 * s);
    // A changing headwind changes airspeed before thrust can compensate.
    const gustDelta = (activeWindSpd() - activeWindSpd(sim.t - s)) *
      Math.cos((activeWindDir() - sim.hdg) * Math.PI / 180);
    sim.ias = clamp(sim.ias + iasRate * s + gustDelta, 90, 340);

    // Air data, wind and ground position.
    sim.tas = sim.ias * (1 + sim.alt * 0.0000151);
    const hdgTrue = ((sim.hdg + VAR_DEG) * Math.PI) / 180;
    const wind = windVec();
    const groundE = sim.tas * Math.sin(hdgTrue) + wind.e;
    const groundN = sim.tas * Math.cos(hdgTrue) + wind.n;
    sim.gs = Math.hypot(groundE, groundN);
    sim.track = mod((Math.atan2(groundE, groundN) * 180) / Math.PI - VAR_DEG, 360);
    sim.x += (groundE * s) / 3600;
    sim.y += (groundN * s) / 3600;
    const basePitch = clamp(gammaFor(sim.vs, sim.gs) + aoaFor(sim.ias), -15, 30);
    let flareTarget = 0;
    const assistFlare = !!(assistActive && sim.landingAssist && sim.landingAssist.flare);
    if (md.flareEngaged || assistFlare) {
      const progress = clamp(1 - runwayRa() / 50, 0, 1);
      const desiredTotal = 2.8 + 1.8 * progress; // peaks near 4.6 deg, not additive excess pitch
      flareTarget = clamp(desiredTotal - basePitch, 0, 2.5);
    }
    sim.flarePitch += (flareTarget - sim.flarePitch) * Math.min(1, 1.5 * s);
    sim.pitch = clamp(basePitch + sim.flarePitch, -15, 30);
    updateIlsGeometry();
    updateRouteProgress();
    updateVnavPath();
    updateAltitudeAlert();
    const trk = RUNWAY.toRunway(sim.x, sim.y);
    const surface = RUNWAY.surfaceElevFt(trk.alongNm);
    if (!sim.missed && sim.ilsAlong > 0 && sim.ilsAlong <= 5.9 && sim.vs < 0) {
      const height = sim.alt - surface;
      for (const gate of [1000, 500]) {
        if (height <= gate && height - sim.vs * s / 60 > gate && !sim.gates.some(g => g.gate === gate)) {
          sim.gates.push({
            gate, ias: Math.round(sim.ias), vs: Math.round(sim.vs), xtk: sim.runwayCrossNm,
            gear: CHECKS.gear(state), flaps: flapDisplayValue(), qnh: CHECKS.baro(state),
            modes: [md.rollMode, md.pitchMode].filter(Boolean).join(' / ')
          });
        }
      }
    }
    if (sim.alt <= surface + 0.5 && sim.vs <= 0) handleTouchdown(trk);
  }

  /* ------------------------------------------------------------------------
     Control state rendering
     ------------------------------------------------------------------------ */
  function renderGear() {
    const g = state.gear;
    dom.gearHandle.dataset.pos = g.handle;
    dom.gearHandle.setAttribute('aria-checked', String(g.handle === 'down'));
    dom.gearHandle.classList.toggle('moving', !!g.transit && !gearDrag);
    const lights = [dom.gearLightNose, dom.gearLightLeft, dom.gearLightRight];
    lights.forEach((el) => {
      el.classList.toggle('transit', !!g.transit);
      el.classList.toggle('down', !g.transit && g.position === 'down' && g.handle === 'down');
    });
    let text = 'GEAR UP', cls = '';
    if (g.transit) { text = 'IN TRANSIT'; cls = 'transit'; }
    else if (g.position === 'down' && g.handle === 'down') { text = '3 GREEN · DOWN'; cls = 'ok'; }
    else if (g.position === 'up' && g.handle === 'up') { text = 'GEAR UP'; }
    else { text = 'IN TRANSIT'; cls = 'transit'; }
    dom.gearStatus.textContent = text;
    dom.gearStatus.className = 'gear-status' + (cls ? ' ' + cls : '');
  }

  function renderBaroNav() {
    const b = state.baro;
    const dialed = b.captStd ? b.prevCapt : b.capt;
    dom.baroCaptKnob.title = `Drag, scroll or use arrow keys to ${b.captStd ? 'preselect QNH' : 'set QNH'}. Click to ${b.captStd ? 'switch to QNH' : 'push STD'}. F/O altimeter follows CAPT.`;
    dom.baroCaptKnob.setAttribute('aria-label', `Altimeter setting (CAPT and linked F/O), ${b.captStd ? 'QNH ' + b.prevCapt + ' preselected, click to switch to QNH' : 'QNH ' + b.capt + ', click to push STD'}`);
    dom.baroCapt.textContent = b.captStd ? 'STD' : String(b.capt);
    dom.baroCapt.classList.toggle('std', b.captStd);
    dom.baroCaptKnob.setAttribute('aria-valuenow', String(dialed));
    dom.baroCaptKnob.setAttribute('aria-valuetext', (b.captStd
      ? `Standard pressure 1013 hectopascals, QNH ${b.prevCapt} preselected`
      : `${b.capt} hectopascals`) + ', CAPT and linked F/O');
    dom.baroCaptKnob.style.setProperty('--rot', (-135 + ((dialed - QNH_MIN) / (QNH_MAX - QNH_MIN)) * 270).toFixed(1) + 'deg');

    const n = state.nav;
    const isRnp = !!(ACTIVE && ACTIVE.isRnp);
    if (dom.navPanelMode) dom.navPanelMode.textContent = isRnp ? 'GNSS' : 'ILS';
    if (dom.navPanel) dom.navPanel.classList.toggle('rnp', isRnp);
    if (dom.navRnpStatus) dom.navRnpStatus.hidden = !isRnp;
    if (dom.navRnpValue) dom.navRnpValue.textContent = isRnp ? `RNP ${Number(ACTIVE.rnpNm != null ? ACTIVE.rnpNm : 0.3).toFixed(1)}` : '';
    if (dom.navGpsUpdate) dom.navGpsUpdate.textContent = isRnp ? (ACTIVE.gpsUpdate ? 'GPS UPDATE ON' : 'GPS UPDATE OFF') : '';
    if (dom.navXfer) dom.navXfer.title = isRnp
      ? 'Swap monitor active / standby frequency — RNP guidance remains FMC GNSS'
      : 'Transfer active / standby frequency';
    dom.navActive.textContent = n.active;
    dom.navStandby.textContent = n.standby;
    const n2 = n.nav2 || defaultNav2();
    if (dom.nav2Active) dom.nav2Active.textContent = n2.active;
    if (dom.nav2Standby) dom.nav2Standby.textContent = n2.standby;
    if (dom.nav2Xfer) dom.nav2Xfer.title = isRnp
      ? 'Swap NAV2 monitor active / standby frequency — RNP guidance remains FMC GNSS'
      : 'Transfer NAV2 active / standby frequency';
    dom.navCrsReadout.textContent = `CRS ${pad(n.crs, 3)}°`;
    dom.navCrsKnob.setAttribute('aria-valuenow', String(n.crs));
    dom.navCrsKnob.setAttribute('aria-valuetext', `Course ${pad(n.crs, 3)} degrees`);
    dom.navCrsKnob.style.setProperty('--rot', n.crs.toFixed(1) + 'deg');
    renderComRadio();
  }

  function renderComRadio() {
    if (!dom.comActive || !dom.comStandby) return;
    const c = state.com || defaultCom();
    dom.comActive.textContent = c.active;
    dom.comStandby.textContent = c.standby;
    dom.comActive.setAttribute('aria-label', `COM active frequency ${c.active} megahertz; open keypad`);
    dom.comStandby.setAttribute('aria-label', `COM standby frequency ${c.standby} megahertz; open keypad`);
    const need = sim && sim.radio && sim.radio.waitingCom;
    if (dom.comPanel) {
      dom.comPanel.classList.toggle('waiting', !!need);
      dom.comPanel.dataset.comAction = !need ? '' : (c.active === need ? 'tuned' : (c.standby === need ? 'xfer' : 'tune'));
      dom.comPanel.title = need ? `Set COM active to ${need} to continue with ${sim.radio.waitingStation || 'the next controller'}` : '';
    }
  }

  function renderAutoBrake() {
    const pos = state.autobrake, idx = Math.max(0, AB_POSITIONS.indexOf(pos));
    const detent = AB_DETENTS[idx] || AB_DETENTS[1];
    dom.abDisplay.textContent = pos;
    dom.abDisplay.classList.toggle('armed', pos !== 'OFF' && !state.brakeDisarmed);
    dom.abLamp.classList.toggle('on', state.brakeDisarmed);
    dom.abNote.textContent = state.brakeDisarmed ? 'Disarmed · select OFF' : pos === 'OFF' ? 'Selector OFF' : pos === 'MAX' ? 'Max deceleration · pull-out' : `Decel rate ${pos} · armed`;
    dom.abKnob.style.setProperty('--rot', detent.angle.toFixed(1) + 'deg');
    dom.abKnob.setAttribute('aria-valuenow', String(idx));
    dom.abKnob.setAttribute('aria-valuetext', pos === 'OFF' ? 'Off' : pos === 'RTO' ? 'RTO' : `Autobrake ${pos}`);
    $$('.ab-pos', dom.abLabels).forEach((b) => b.classList.toggle('active', b.dataset.ab === pos));
  }

  function renderTransponder() {
    const pos = state.transponder, idx = XPDR_POSITIONS.indexOf(pos);
    dom.xpdrKnob.style.setProperty('--rot', (idx * 60).toFixed(1) + 'deg');
    dom.xpdrKnob.setAttribute('aria-valuenow', String(idx));
    dom.xpdrKnob.setAttribute('aria-valuetext', pos);
    $$('.xpdr-mode', dom.xpdrModes).forEach((b) => b.classList.toggle('active', b.dataset.xpdr === pos));
  }

  function renderSwitches() {
    $$('.start-switch').forEach((btn) => {
      const val = state.start[btn.dataset.start];
      const idx = Math.max(0, START_POSITIONS.indexOf(val));
      btn.dataset.pos = val;
      btn.setAttribute('aria-checked', String(val === 'CONT'));
      btn.setAttribute('aria-valuenow', String(idx));
      btn.setAttribute('aria-valuetext', val);
      $$('.start-tick', btn).forEach((tick) => tick.classList.toggle('active', tick.dataset.pos === val));
    });
    $$('.light-switch').forEach((btn) => {
      const on = !!state.lights[btn.dataset.light];
      btn.setAttribute('aria-checked', String(on));
    });
  }

  function renderLevers() {
    // Speed brake: pointer, ARIA, status and highlighted plate all follow state.
    const sb = state.speedbrake;
    dom.sbHandle.dataset.pos = sb === 'UP' ? 'deployed' : sb === 'FLT' ? 'flt' : sb === 'ARMED' ? 'armed' : 'off';
    dom.sbHandle.dataset.state = sb;
    dom.sbHandle.setAttribute('aria-valuenow', String(Math.max(0, SB_POSITIONS.indexOf(sb))));
    dom.sbHandle.setAttribute('aria-valuemax', String(SB_POSITIONS.length - 1));
    const sbText = speedbrakeLabel(sb);
    dom.sbHandle.setAttribute('aria-valuetext', sbText);
    dom.sbStatus.textContent = sbText;
    dom.sbArmedLabel.classList.toggle('active', sb === 'ARMED');
    dom.sbDownLabel.classList.toggle('active', sb === 'OFF');
    dom.sbFltLabel.classList.toggle('active', sb === 'FLT');
    dom.sbUpLabel.classList.toggle('active', sb === 'UP');
    dom.sbUpLabel.setAttribute('aria-disabled', String(!speedbrakeGroundMode()));

    // Flaps: lever/selected detent (the surfaces and gauges follow state.flapPos)
    const selIdx = Math.max(0, FLAP_VALUES.indexOf(state.flaps));
    dom.flapHandle.style.setProperty('--flap-pos', ((selIdx / (FLAP_VALUES.length - 1)) * 100).toFixed(3));
    dom.flapHandle.setAttribute('aria-valuenow', String(selIdx));
    dom.flapHandle.setAttribute('aria-valuetext', `Flaps ${flapsLabel(state.flaps)}`);
    dom.flapReadout.textContent = flapsLabel(state.flaps);
    $$('.flap-detent', dom.flapDetents).forEach((b) => b.classList.toggle('active', Number(b.dataset.flap) === state.flaps));
    renderFlapIndication();
  }

  function renderFlapIndication() {
    const actualIdx = flapIndexForTravel(state.flapPos);
    const moving = !flapSettled(state);
    const displayed = flapDisplayValue();
    if (dom.flapGaugeValue) dom.flapGaugeValue.textContent = flapsLabel(displayed);
    if (dom.flapNeedle) {
      const angle = -125 + (actualIdx / (FLAP_VALUES.length - 1)) * 250;
      dom.flapNeedle.setAttribute('transform', `rotate(${angle.toFixed(1)} 80 84)`);
    }
    dom.duFlaps.textContent = flapsLabel(displayed);
    if (dom.duFlapPtr) {
      const rot = (actualIdx * 315) / (FLAP_VALUES.length - 1) - 90;
      dom.duFlapPtr.setAttribute('transform', `rotate(${rot.toFixed(1)} 184 323)`);
    }
    if (dom.pfdFlaps) dom.pfdFlaps.textContent = `FLAPS ${flapsLabel(displayed)}`;
    if (dom.pfdVref) dom.pfdVref.textContent = `REF ${vrefFor(displayed)}`;
    const gaugePanel = dom.flapNeedle && dom.flapNeedle.closest('.flap-gauge-panel');
    if (gaugePanel) gaugePanel.classList.toggle('moving', moving);
    const flapSection = dom.flapHandle && dom.flapHandle.closest('.flap-section');
    if (flapSection) flapSection.classList.toggle('moving', moving);
  }

  function setMinsMode(mode) {
    if (mode !== 'RADIO' && mode !== 'BARO') return;
    const e = state.efis;
    e.minsMode = mode;
    e.minsActive = true;
    e.minsAck = false;
    radioCallouts.reanchorMins();
    updateMinsState();
    sound.click();
    handleChange();
  }

  function setMinsValue(value) {
    const e = state.efis;
    const max = e.minsMode === 'RADIO' ? 1000 : 14000;
    const v = clamp(roundTo(value, 10), 0, max);
    const prev = e.minsMode === 'RADIO' ? e.minsRadio : e.minsBaro;
    const wasActive = e.minsActive;
    if (e.minsMode === 'RADIO') e.minsRadio = v; else e.minsBaro = v;
    e.minsActive = true;
    e.minsAck = false;
    radioCallouts.reanchorMins();
    updateMinsState();
    if (v !== prev || !wasActive) sound.click();
    handleChange();
  }

  function pushMinsKnob() {
    const e = state.efis;
    if (e.minsActive && e.minsAlert && !e.minsAck) {
      e.minsAck = true;
    } else {
      e.minsActive = true;
      e.minsAck = false;
      if (e.minsMode === 'RADIO') e.minsRadio = 200;
      else e.minsBaro = 1000;
    }
    radioCallouts.reanchorMins();
    updateMinsState();
    sound.click();
    handleChange();
  }

  function setNdRangeIndex(idx) {
    const i = clamp(Math.round(idx), 0, ND_RANGE_VALUES.length - 1);
    if (state.efis.range === ND_RANGE_VALUES[i]) return;
    state.efis.range = ND_RANGE_VALUES[i];
    sound.click();
    renderND();
    renderEFIS();
  }

  function setNdMode(mode) {
    if (mode !== 'MAP' && mode !== 'APP') return;
    if (mode === 'APP' && ACTIVE && ACTIVE.isRnp) { sound.invalid(); toast('<b>APP</b> — RNP uses the MAP display; no ILS APP format.', 'warn', 2600); return; }
    if (state.efis.ndMode === mode) return;
    state.efis.ndMode = mode;
    sound.click();
    renderND();
    renderEFIS();
  }

  function renderEFIS() {
    const e = state.efis;
    if (dom.minsReadout) dom.minsReadout.textContent = e.minsActive ? String(selectedMinimum()) : '---';
    if (dom.minsKnob) {
      dom.minsKnob.setAttribute('aria-valuenow', String(selectedMinimum()));
      dom.minsKnob.setAttribute('aria-valuemin', '0');
      dom.minsKnob.setAttribute('aria-valuemax', e.minsMode === 'RADIO' ? '1000' : '14000');
      dom.minsKnob.setAttribute('aria-valuetext', `${e.minsMode === 'RADIO' ? 'Radio' : 'Barometric'} minimums ${selectedMinimum()} feet`);
      dom.minsKnob.style.setProperty('--rot', `${clamp(-135 + selectedMinimum() / (e.minsMode === 'RADIO' ? 1000 : 14000) * 270, -135, 135).toFixed(1)}deg`);
    }
    for (const [button, mode] of [[dom.minsRadioBtn, 'RADIO'], [dom.minsBaroBtn, 'BARO']]) {
      const active = e.minsActive && e.minsMode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const minsWrap = dom.minsKnob ? dom.minsKnob.closest('.efis-mins') : null;
    if (minsWrap) {
      minsWrap.classList.toggle('alert', !!(e.minsActive && e.minsAlert));
      minsWrap.classList.toggle('ack', !!(e.minsActive && e.minsAck));
    }
    if (dom.rangeReadout) dom.rangeReadout.textContent = String(e.range);
    if (dom.rangeKnob) {
      const idx = Math.max(0, ND_RANGE_VALUES.indexOf(e.range));
      dom.rangeKnob.setAttribute('aria-valuenow', String(idx));
      dom.rangeKnob.setAttribute('aria-valuetext', `${e.range} nautical miles`);
      dom.rangeKnob.style.setProperty('--rot', `${(-135 + idx / (ND_RANGE_VALUES.length - 1) * 270).toFixed(1)}deg`);
    }
    if (dom.ndMapBtn) {
      dom.ndMapBtn.classList.toggle('active', e.ndMode === 'MAP');
      dom.ndMapBtn.setAttribute('aria-pressed', String(e.ndMode === 'MAP'));
    }
    if (dom.ndAppBtn) {
      dom.ndAppBtn.classList.toggle('active', e.ndMode === 'APP');
      dom.ndAppBtn.setAttribute('aria-pressed', String(e.ndMode === 'APP'));
    }
  }

  function renderControls() {
    renderGear();
    renderBaroNav();
    renderAutoBrake();
    renderTransponder();
    renderSwitches();
    renderLevers();
    renderEFIS();
  }

  /* ------------------------------------------------------------------------
     Shared UI helpers + guided timer
     ------------------------------------------------------------------------ */
  let gearDrag = null, sbDrag = null, flapDrag = null, flapSettleTimer = null;
  const startTimers = { eng1: null, eng2: null };

  function toast(html, kind = 'ok', ms = 3200) {
    const stack = dom.toastStack;
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? '' : ' ' + kind);
    const glyph = kind === 'warn' ? '!' : kind === 'info' ? 'i' : '✓';
    el.innerHTML = `<span class="tick">${glyph}</span><span>${html}</span>`;
    stack.appendChild(el);
    while (stack.children.length > 3) stack.firstElementChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 260);
    }, ms);
  }

  function clearToasts() {
    if (dom.toastStack) dom.toastStack.innerHTML = '';
  }

  function stateText(id) {
    const s = state;
    switch (id) {
      case 'baro':
      case 'altimeters': return `QNH ${s.baro.captStd ? 'STD' : s.baro.capt}`;
      case 'nav': return ACTIVE.isRnp ? `GNSS · RNP ${Number(ACTIVE.rnpNm != null ? ACTIVE.rnpNm : 0.3).toFixed(1)}` : `${s.nav.active} · ${pad(s.nav.crs, 3)}°`;
      case 'autobrake': return s.brakeDisarmed ? 'DISARM' : s.autobrake === 'OFF' ? 'OFF' : `${s.autobrake} armed`;
      case 'rwy_autobrake': return `RWY ${ACTIVE.runwayId} · AB ${s.autobrake}`;
      case 'autobrake_off': return s.autobrake === 'OFF' ? 'OFF' : `${s.autobrake} armed`;
      case 'gear': return s.gear.transit ? 'IN TRANSIT' : (s.gear.position === 'down' && s.gear.handle === 'down') ? '3 GREEN' : 'UP';
      case 'flaps': return flapSettled(s) ? `FLAPS ${flapsLabel(s.flaps)}` : `FLAPS ${flapsLabel(flapDisplayValue(s))} · TRANSIT`;
      case 'flaps_up': return !flapSettled(s) ? `FLAPS ${flapsLabel(flapDisplayValue(s))} · TRANSIT` : s.flaps === 0 ? 'UP' : `FLAPS ${flapsLabel(s.flaps)}`;
      case 'speedbrake': return speedbrakePlateLabel(s.speedbrake);
      case 'speedbrake_down': return speedbrakePlateLabel(s.speedbrake);
      case 'start': return `E1 ${s.start.eng1} · E2 ${s.start.eng2}`;
      case 'lights': return `L ${s.lights.left ? 'ON' : 'OFF'} · R ${s.lights.right ? 'ON' : 'OFF'}`;
      case 'lights_off': return `L ${s.lights.left ? 'ON' : 'OFF'} · R ${s.lights.right ? 'ON' : 'OFF'}`;
      case 'transponder': return s.transponder;
      default: return '';
    }
  }

  function hasCompletedLanding() {
    return !!(sim.touchdown && sim.touchdown.success && !sim.overrun &&
      sim.phase !== 'unsafe' && sim.phase !== 'overrun');
  }

  function procCheckOk(stage, id, s = state) {
    const map = stage === 'approach' ? PROC_APPROACH_MAP : stage === 'landing' ? PROC_LANDING_MAP : PROC_AFTER_MAP;
    const item = map[id];
    return !!(item && item.kind !== 'note' && CHECKS[item.check] && CHECKS[item.check](s));
  }
  function procStageCheckIds(stage) {
    return stage === 'approach' ? PROC_APPROACH_CHECK_IDS : stage === 'landing' ? PROC_LANDING_CHECK_IDS : PROC_AFTER_CHECK_IDS;
  }
  function procStageMap(stage) {
    return stage === 'approach' ? PROC_APPROACH_MAP : stage === 'landing' ? PROC_LANDING_MAP : PROC_AFTER_MAP;
  }
  function procStageVerified(stage) {
    return stage === 'landing' ? guided.verified : stage === 'afterLanding' ? guided.verifiedAfter : guided.done;
  }
  function procStageVerifiedSig(stage) {
    return stage === 'landing' ? guided.verifiedSig : stage === 'afterLanding' ? guided.verifiedAfterSig : null;
  }
  function procFlowAllDone(stage) {
    const defs = PROC_FLOW_DEFS[stage] || [];
    const store = guided.flow[stage] || {};
    return defs.every((def) => !!store[def.id]);
  }
  function procFlowCount(stage) {
    const defs = PROC_FLOW_DEFS[stage] || [];
    const store = guided.flow[stage] || {};
    return { done: defs.filter((def) => !!store[def.id]).length, total: defs.length };
  }
  function procCheckCount(stage) {
    const ids = procStageCheckIds(stage);
    const verified = procStageVerified(stage);
    return { done: ids.filter((id) => !!verified[id]).length, total: ids.length };
  }
  function procFlowView(stage, def) {
    if (def.refMap) {
      const item = (def.refMap === 'approach' ? APPROACH_MAP : LANDING_MAP)[def.refId];
      if (item) {
        return {
          title: item.title, focusExpect: item.focusExpect,
          expect: item.expect, instruction: item.instruction, hint: item.hint
        };
      }
    }
    const item = PROC_AFTER_MAP[def.id] || {};
    return {
      title: item.title || def.flowLabel, focusExpect: item.focusExpect || item.expect,
      expect: item.expect, instruction: item.instruction, hint: item.hint
    };
  }
  function procFlowLabel(stage, def) { return def.flowLabel || procFlowView(stage, def).title; }

  function syncProceduralFlow(announce = false) {
    const result = { changed: false, completed: [], invalidated: [] };
    if (!ACTIVE || !ACTIVE.procedural || !guided) return result;
    if (!guided.flow) guided.flow = { approach: {}, landing: {}, afterLanding: {} };
    for (const stage of ['approach', 'landing', 'afterLanding']) {
      if (!guided.flow[stage]) guided.flow[stage] = {};
      for (const def of (PROC_FLOW_DEFS[stage] || [])) {
        const was = !!guided.flow[stage][def.id];
        const ok = !!(PROC_FLOW_CHECKS[stage][def.id] && PROC_FLOW_CHECKS[stage][def.id](state));
        if (was === ok) continue;
        guided.flow[stage][def.id] = ok;
        result.changed = true;
        if (ok) {
          result.completed.push({ stage, def });
          if (announce && guided.flowInitialized) {
            pmChecklistCallout(`flow:${stage}:${def.id}`, `${procFlowLabel(stage, def)} — set.`, 'flow');
          }
        } else {
          result.invalidated.push({ stage, def });
        }
      }
    }
    return result;
  }

  function nextProceduralFocus(stage) {
    const defs = PROC_FLOW_DEFS[stage] || [];
    const flowStore = guided.flow[stage] || {};
    for (let i = 0; i < defs.length; i++) {
      if (!flowStore[defs[i].id]) {
        const view = procFlowView(stage, defs[i]);
        return { kind: 'flow', id: defs[i].id, def: defs[i], view, index: i, total: defs.length };
      }
    }
    const ids = procStageCheckIds(stage);
    const verified = procStageVerified(stage);
    const map = procStageMap(stage);
    for (let i = 0; i < ids.length; i++) {
      if (!verified[ids[i]]) {
        return { kind: 'check', id: ids[i], item: map[ids[i]], view: map[ids[i]], index: i, total: ids.length };
      }
    }
    return null;
  }

  function approachAllDone() {
    if (ACTIVE && ACTIVE.procedural) {
      return procFlowAllDone('approach') && PROC_APPROACH_CHECK_IDS.every((id) => guided.done[id]);
    }
    return currentApproachIds().every((id) => guided.done[id]);
  }
  function landingAllVerified() {
    if (ACTIVE && ACTIVE.procedural) {
      return procFlowAllDone('landing') && PROC_LANDING_CHECK_IDS.every((id) => guided.verified[id]);
    }
    return LANDING_IDS.every((id) => guided.verified[id]);
  }
  function afterLandingAllVerified() {
    return procFlowAllDone('afterLanding') && PROC_AFTER_CHECK_IDS.every((id) => guided.verifiedAfter[id]);
  }
  function approachNextId() {
    if (ACTIVE && ACTIVE.procedural) return PROC_APPROACH_CHECK_IDS.find((id) => !guided.done[id]) || null;
    return currentApproachIds().find((id) => !guided.done[id]) || null;
  }
  function landingNextId() {
    if (ACTIVE && ACTIVE.procedural) return PROC_LANDING_CHECK_IDS.find((id) => !guided.verified[id]) || null;
    return LANDING_IDS.find((id) => !guided.verified[id]) || null;
  }
  function afterLandingNextId() {
    return PROC_AFTER_CHECK_IDS.find((id) => !guided.verifiedAfter[id]) || null;
  }

  function checklistUnavailableReason() {
    if (sim.missed) return 'Checklist unavailable during a missed approach.';
    if (sim.phase === 'overrun' || sim.phase === 'unsafe' || sim.overrun) return 'Checklist unavailable after an unsafe landing.';
    const proceduralMode = !!(ACTIVE && ACTIVE.procedural && guided && guided.mode === 'guided');
    if (proceduralMode && hasCompletedLanding() && ['rollout', 'taxi', 'stopped'].includes(sim.phase)) {
      if (sim.radio && (!sim.radio.executed || !sim.radio.approachCleared)) return 'Activate the cleared approach first.';
      return '';
    }
    if (guided && guided.phase === 'afterLanding') return 'Checklist unavailable on the ground.';
    if (sim.onGround || sim.phase !== 'air') return 'Checklist unavailable on the ground.';
    if (sim.radio && (!sim.radio.executed || !sim.radio.approachCleared)) return 'Activate the cleared approach first.';
    return '';
  }
  function checklistActionsAllowed() { return !checklistUnavailableReason(); }
  function checklistFixText(id) {
    if (id === 'baro' || id === 'altimeters') return `set both altimeters to QNH ${targetQnh()}`;
    if (id === 'nav') {
      return ACTIVE && ACTIVE.isRnp
        ? `complete RNP verification and set BARO MINS ${ACTIVE.decisionAltFt} ft`
        : `tune ${activeFreq()} and set CRS ${pad(activeCrs(), 3)}`;
    }
    if (id === 'autobrake') return `select autobrake ${ACTIVE && ACTIVE.plan ? ACTIVE.plan.autobrake : '3'}`;
    if (id === 'rwy_autobrake') return `verify runway ${ACTIVE.runwayId} / ${ACTIVE.title} and set autobrake ${ACTIVE && ACTIVE.plan ? ACTIVE.plan.autobrake : '3'}`;
    if (id === 'lights') return 'switch both landing lights ON';
    if (id === 'lights_off') return 'switch both landing lights OFF';
    if (id === 'transponder') return 'select transponder TA/RA';
    if (id === 'autobrake_off') return 'select autobrake OFF';
    if (id === 'speedbrake_down') return 'move the speed brake lever DOWN';
    if (id === 'flaps_up') return 'select flaps UP and wait for travel to finish';
    if (id === 'flaps' && ACTIVE && ACTIVE.procedural && ACTIVE.plan) {
      return `set flaps ${ACTIVE.plan.flaps} and wait for flap travel to finish`;
    }
    if (id === 'speedbrake') return 'arm the speed brake lever';
    if (id === 'start') return 'set both engine start switches to CONT';
    if (id === 'gear') return 'lower the gear and wait for three green';
    return FIX_TEXT[id] || 'check the indication';
  }

  function resetTimer() {
    guided.elapsedMs = 0;
    guided.timerRunning = false;
    guided.startedAt = 0;
  }
  function startTimer() {
    if (paused || guided.timerRunning || guided.finished) return;
    guided.timerRunning = true;
    guided.startedAt = performance.now();
  }
  function pauseTimer() {
    if (!guided.timerRunning) return;
    guided.elapsedMs += performance.now() - guided.startedAt;
    guided.timerRunning = false;
    guided.startedAt = 0;
  }
  function elapsedNow() {
    return guided.elapsedMs + (guided.timerRunning ? performance.now() - guided.startedAt : 0);
  }
  function fmtTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60), s = total % 60;
    return `${pad(m, 2)}:${pad(s, 2)}`;
  }

  function cancelFinish() {
    guided.finishToken += 1;
    if (guided.finishTimer) {
      clearTimeout(guided.finishTimer);
      guided.finishTimer = null;
    }
  }

  function scheduleFinish() {
    if (guided.mode !== 'guided' || guided.phase !== 'landing') return;
    if (paused || guided.finished || !landingAllVerified() || (ACTIVE.procedural && !checklistActionsAllowed())) { cancelFinish(); return; }
    if (guided.finishTimer) return;
    const token = ++guided.finishToken;
    guided.finishTimer = setTimeout(() => {
      guided.finishTimer = null;
      if (token !== guided.finishToken || paused) return;
      if (ACTIVE.procedural && !checklistActionsAllowed()) { cancelFinish(); return; }
      if (guided.mode !== 'guided' || guided.phase !== 'landing' || !landingAllVerified() || guided.finished) return;
      completeGuided();
    }, 900);
  }

  function hintKey(phase, id, kind = null) {
    if (ACTIVE && ACTIVE.procedural) return phase + ':' + (kind || guided.focusKind || 'check') + ':' + id;
    return phase + ':' + id;
  }

  function toggleHint() {
    if (guided.mode !== 'guided' || guided.finished) return;
    const id = guided.focusId;
    const key = hintKey(guided.phase, id);
    if (guided.hintOpen.has(key)) {
      guided.hintOpen.delete(key);
    } else {
      guided.hintOpen.add(key);
      if (!guided.hintsShown.has(key)) {
        guided.hintsShown.add(key);
        guided.hintCount += 1;
      }
    }
    sound.click();
    renderSidebar();
  }

  /* ------------------------------------------------------------------------
     Sidebar: focus card + checklist
     ------------------------------------------------------------------------ */
  const HINT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21h6v-1.5H9V21zm3-19a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2.3h6c0-1.1.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>';
  const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';

  function renderProceduralFocusCard(fc, unavailable) {
    const stage = guided.phase === 'afterLanding' ? 'afterLanding' : guided.phase === 'landing' ? 'landing' : 'approach';
    if (unavailable) {
      fc.classList.add('done');
      fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">HOLD</span> CHECKLIST UNAVAILABLE</div>
        <h3 class="focus-title">Checklist unavailable</h3>
        <p class="focus-text focus-unavailable"><b>${unavailable}</b></p>`;
      return;
    }
    const focus = nextProceduralFocus(stage);
    if (!focus) {
      fc.classList.add('done');
      if (stage === 'approach') {
        const c = procCheckCount('approach');
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${c.total} / ${c.total}</span> APPROACH COMPLETE</div>
          <h3 class="focus-title">Configured for the approach</h3>
          <p class="focus-text">Approach flow and checklist complete. Continuing to the landing checklist.</p>`;
      } else if (stage === 'landing') {
        if (guided.finished) {
          fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${procCheckCount('landing').total} / ${procCheckCount('landing').total}</span> CHECKLIST COMPLETE</div>
            <h3 class="focus-title">Checklist complete</h3>
            <p class="focus-text">Monitor the approach, landing clearance and minimums.</p>`;
        } else {
          fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${procCheckCount('landing').total} / ${procCheckCount('landing').total}</span> VERIFIED · LANDING</div>
            <h3 class="focus-title">Landing checklist verified</h3>
            <p class="focus-text">All landing flow steps and checklist items are verified. Finishing the checklist…</p>`;
        }
      } else {
        const c = procCheckCount('afterLanding');
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${c.total} / ${c.total}</span> AFTER-LANDING COMPLETE</div>
          <h3 class="focus-title">After-landing checklist complete</h3>
          <p class="focus-text">Autobrake off, speedbrake down, flaps up and landing lights off.</p>`;
      }
      return;
    }
    guided.focusKind = focus.kind;
    guided.focusId = focus.id;
    const item = focus.view;
    const key = hintKey(stage, focus.id, focus.kind);
    const open = guided.hintOpen.has(key);
    if (focus.kind === 'flow') {
      if (stage !== 'approach') fc.classList.add('landing');
      const reviewRnp = stage === 'approach' && focus.id === 'nav' && ACTIVE.isRnp && !state.nav.verified;
      const flowAction = reviewRnp
        ? `<button type="button" class="btn primary" data-action="reviewRnp">Review RNP</button>`
        : '';
      fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">FLOW ${focus.index + 1} / ${focus.total}</span> ${stage.toUpperCase()} · PERFORM ACTION</div>
        <h3 class="focus-title">${item.title}</h3>
        <div class="focus-expect"><i></i>${item.focusExpect || item.expect || ''}</div>
        <p class="focus-text">${item.instruction || ''}</p>
        <div class="focus-actions">
          ${flowAction}
          <span class="verify-chip">${CHECK_ICON} Flow tracks cockpit state</span>
          <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        </div>
        <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint || ''}</div>`;
      return;
    }
    if (stage !== 'approach') fc.classList.add('landing');
    const confirm = `<button type="button" class="btn primary" data-action="confirm"${unavailable ? ' disabled' : ''}>Confirm ${String(item.expect || '').replace(/^Verify\s+/i, '')}</button>`;
    fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">CHECK ${focus.index + 1} / ${focus.total}</span> ${stage.toUpperCase()} · CHECKLIST VERIFY</div>
      <h3 class="focus-title">${item.title}</h3>
      <div class="focus-expect"><i></i>${item.focusExpect}</div>
      <p class="focus-text">${item.instruction}</p>
      <div class="focus-actions">
        ${confirm}
        <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        <span class="verify-chip">${CHECK_ICON} Verify actual state</span>
      </div>
      <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint}</div>`;
  }

  function renderFocusCard() {
    const fc = dom.focusCard;
    if (guided.mode !== 'guided') { fc.hidden = true; fc.innerHTML = ''; return; }
    fc.hidden = false;
    fc.className = 'focus-card';
    const unavailable = checklistUnavailableReason();
    if (ACTIVE.procedural) {
      renderProceduralFocusCard(fc, unavailable);
      return;
    }
    const unavailableText = unavailable
      ? `<p class="focus-text focus-unavailable"><b>${unavailable}</b></p>`
      : '';

    if (guided.phase === 'approach') {
      const ids = currentApproachIds();
      const total = ids.length;
      if (approachAllDone()) {
        fc.classList.add('done');
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${total} / ${total}</span> APPROACH COMPLETE</div>
          <h3 class="focus-title">Configured for the approach</h3>
          <p class="focus-text">All ${total} approach checks are complete. Continuing to the landing checklist.</p>`;
        return;
      }
      const id = guided.focusId;
      const item = APPROACH_MAP[id];
      if (!item) return;
      const done = !!guided.done[id];
      const idx = ids.indexOf(id);
      const key = hintKey('approach', id);
      const open = guided.hintOpen.has(key);
      if (done) fc.classList.add('done');
      const review = id === 'nav' && ACTIVE.isRnp && !state.nav.verified;
      const confirm = ACTIVE.procedural && !done
        ? `<button type="button" class="btn primary" data-action="confirm"${unavailable ? ' disabled' : ''}>${review ? 'Review RNP' : 'Confirm ' + item.expect}</button>`
        : '';
      fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${idx + 1} / ${total}</span> ${done ? 'APPROACH · ITEM COMPLETE' : 'NEXT ITEM · APPROACH'}</div>
        <h3 class="focus-title">${item.title}</h3>
        <div class="focus-expect"><i></i>${item.focusExpect}</div>
        <p class="focus-text">${item.instruction}</p>
        ${unavailableText}
        <div class="focus-actions">
          ${confirm}
          <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        </div>
        <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint}</div>`;
      return;
    }

    // Landing verification phase (classic flow)
    if (landingAllVerified()) {
      fc.classList.add('done');
      if (guided.finished) {
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">4 / 4</span> FLOW COMPLETE</div>
          <h3 class="focus-title">Approach and landing complete</h3>
          <p class="focus-text">Configuration verified: flaps set, autobrake ${ACTIVE.plan?.autobrake || '3'}, speed brake armed and three green. Practice again, or keep exploring in free play.</p>
          <div class="focus-actions">
            <button class="btn primary" type="button" data-action="reset">Practice again</button>
            <button class="btn ghost" type="button" data-action="free">Free play</button>
          </div>`;
      } else {
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">4 / 4</span> VERIFIED · LANDING</div>
          <h3 class="focus-title">Landing checklist verified</h3>
          <p class="focus-text">All four critical items are confirmed. Completing the flow…</p>`;
      }
      return;
    }

    const id = guided.focusId;
    const item = LANDING_MAP[id];
    if (!item) return;
    const done = !!guided.verified[id];
    const idx = LANDING_IDS.indexOf(id);
    const key = hintKey('landing', id);
    const open = guided.hintOpen.has(key);
    const confirm = ACTIVE.procedural && !done
      ? `<button type="button" class="btn primary" data-action="confirm"${unavailable ? ' disabled' : ''}>Confirm ${item.expect.replace(/^Verify\s+/i, '')}</button>`
      : '';
    fc.classList.add(done ? 'done' : 'landing');
    fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${idx + 1} / 4</span> ${done ? 'VERIFIED' : 'VERIFY'} · LANDING</div>
      <h3 class="focus-title">${item.title}</h3>
      <div class="focus-expect"><i></i>${item.focusExpect}</div>
      <p class="focus-text">${item.instruction}</p>
      ${unavailableText}
      <div class="focus-actions">
        ${confirm}
        <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        <span class="verify-chip">${CHECK_ICON} Click correct control</span>
      </div>
      <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint}</div>`;
  }

  function renderFlowList(stage) {
    if (!ACTIVE.procedural || guided.mode !== 'guided') {
      if (dom.flowBlock) dom.flowBlock.hidden = true;
      if (dom.flowList) dom.flowList.innerHTML = '';
      return;
    }
    const defs = PROC_FLOW_DEFS[stage] || [];
    if (!defs.length) {
      if (dom.flowBlock) dom.flowBlock.hidden = true;
      return;
    }
    if (dom.flowBlock) dom.flowBlock.hidden = false;
    const store = guided.flow[stage] || {};
    const focus = nextProceduralFocus(stage);
    const activeFlowId = focus && focus.kind === 'flow' ? focus.id : null;
    dom.flowList.innerHTML = defs.map((def) => {
      const done = !!store[def.id];
      const active = activeFlowId === def.id;
      const stateStr = stateText(def.stateId || def.id) || (done ? 'SET' : 'PENDING');
      return `<li class="flow-row${done ? ' done' : ''}${active ? ' active' : ''}" data-flow="${def.id}">
        <span class="flow-mark">${CHECK_ICON}</span>
        <span class="flow-label">${procFlowLabel(stage, def)}</span>
        <span class="flow-state">${stateStr}</span>
      </li>`;
    }).join('');
    const fc = procFlowCount(stage);
    const cc = procCheckCount(stage);
    if (dom.flowCount) dom.flowCount.textContent = `${fc.done} / ${fc.total}`;
    if (dom.checklistCount) dom.checklistCount.textContent = `${cc.done} / ${cc.total}`;
  }

  function renderProceduralChecklist() {
    const list = dom.checklistList;
    if (guided.mode === 'free') {
      list.hidden = true;
      list.innerHTML = '';
      renderFlowList('approach');
      return;
    }
    const stage = guided.phase === 'afterLanding' ? 'afterLanding' : guided.phase === 'landing' ? 'landing' : 'approach';
    renderFlowList(stage);
    list.hidden = false;
    const rows = stage === 'approach' ? PROC_APPROACH_ITEMS : stage === 'landing' ? PROC_LANDING_ITEMS : PROC_AFTER_ITEMS;
    const verified = procStageVerified(stage);
    const unavailable = checklistUnavailableReason();
    const focus = nextProceduralFocus(stage);
    const activeCheckId = focus && focus.kind === 'check' ? focus.id : null;
    list.innerHTML = rows.map((item) => {
      const isNote = item.kind === 'note';
      const done = !isNote && !!verified[item.id];
      const active = !isNote && activeCheckId === item.id;
      const cls = ['check-row'];
      if (stage !== 'approach') cls.push('verify');
      if (isNote) cls.push('note');
      if (done) cls.push('done');
      if (active) cls.push('active');
      const stateStr = isNote ? 'NOTE' : (done ? 'VERIFIED' : stateText(item.id));
      return `<li><button class="${cls.join(' ')}" type="button" data-item="${item.id}" aria-current="${active ? 'step' : 'false'}"${unavailable ? ' disabled' : ''}>
        <span class="check-box">${isNote ? '' : CHECK_ICON}</span>
        <span class="check-main"><span class="check-label">${item.label}</span><span class="check-expect">${item.expect}</span></span>
        <span class="check-state">${stateStr}</span>
      </button></li>`;
    }).join('');
  }

  function renderChecklist() {
    if (ACTIVE && ACTIVE.procedural) { renderProceduralChecklist(); return; }
    if (dom.flowBlock) dom.flowBlock.hidden = true;
    const list = dom.checklistList;
    if (guided.mode === 'free') {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }
    list.hidden = false;
    const landing = guided.phase === 'landing';
    const ids = landing ? LANDING_IDS : currentApproachIds();
    const map = landing ? LANDING_MAP : APPROACH_MAP;
    const unavailable = checklistUnavailableReason();
    list.innerHTML = ids.map((id) => {
      const item = map[id];
      const done = landing ? !!guided.verified[id] : !!guided.done[id];
      const active = guided.focusId === id;
      const cls = ['check-row'];
      if (landing) cls.push('verify');
      if (done) cls.push('done');
      if (active) cls.push('active');
      const stateStr = done
        ? (landing ? 'VERIFIED' : stateText(id))
        : stateText(id);
      return `<li><button class="${cls.join(' ')}" type="button" data-item="${id}" aria-current="${active ? 'step' : 'false'}"${unavailable ? ' disabled' : ''}>
        <span class="check-box">${CHECK_ICON}</span>
        <span class="check-main"><span class="check-label">${item.label}</span><span class="check-expect">${item.expect}</span></span>
        <span class="check-state">${stateStr}</span>
      </button></li>`;
    }).join('');
  }

  /* ------------------------------------------------------------------------
     Sidebar: free play + header + footer
     ------------------------------------------------------------------------ */
  function renderFreeCard() {
    const card = dom.freeCard;
    if (guided.mode !== 'free') { card.innerHTML = ''; delete card.dataset.sig; return; }
    const s = state;
    const gearVal = s.gear.transit ? 'TRANSIT' : (s.gear.position === 'down' && s.gear.handle === 'down') ? '3 GREEN' : 'UP';
    const sbVal = speedbrakePlateLabel(s.speedbrake);
    const tiles = [
      { name: 'BARO', val: `${s.baro.captStd ? 'STD' : s.baro.capt}`, ok: CHECKS.baro(s) },
      { name: 'NAV', val: ACTIVE.isRnp ? `GNSS RNP ${Number(ACTIVE.rnpNm != null ? ACTIVE.rnpNm : 0.3).toFixed(1)}` : `${s.nav.active}·${pad(s.nav.crs, 3)}°`, ok: CHECKS.nav(s) },
      { name: 'AUTOBRAKE', val: s.brakeDisarmed ? 'DISARM' : s.autobrake, ok: ACTIVE.plan ? CHECKS.autobrake(s) : s.autobrake !== 'OFF' && !s.brakeDisarmed },
      { name: 'GEAR', val: gearVal, ok: gearVal === '3 GREEN' },
      { name: 'FLAPS', val: flapSettled(s) ? flapsLabel(s.flaps) : `${flapsLabel(flapDisplayValue(s))}·TRANSIT`, ok: CHECKS.flaps(s) },
      { name: 'SPD BRAKE', val: sbVal, ok: sbVal === 'ARMED' || sbVal === 'UP' },
      { name: 'START', val: `${s.start.eng1}/${s.start.eng2}`, ok: CHECKS.start(s) },
      { name: 'LIGHTS', val: `L ${s.lights.left ? 'ON' : 'OFF'} R ${s.lights.right ? 'ON' : 'OFF'}`, ok: CHECKS.lights(s) },
      { name: 'XPDR', val: s.transponder, ok: s.transponder === 'TA/RA' }
    ];
    const sig = tiles.map((t) => t.name + ':' + t.val + ':' + t.ok).join('|') + '|' + s.gear.transit + '|' + sbVal;
    if (card.dataset.sig === sig && card.innerHTML) return;
    card.dataset.sig = sig;
    const config = `<h4>LIVE AIRCRAFT CONFIG</h4>
      <div class="config-grid">${tiles.map((t) => `<div class="config-tile"><span>${t.name}</span><b class="${t.ok ? 'ok' : 'warn'}">${t.val}</b></div>`).join('')}</div>`;
    card.innerHTML = sim.radio ? config : `<h3>Cockpit sandbox</h3>
      <p>Every lever, switch, knob and button is live. No scoring, no prompts — experiment and watch the instruments respond.</p>
      ${config}
      <h4>TRY THIS</h4>
      <ul class="free-try">
        <li><b>Retract the speed brake</b> during autobrake rollout and watch the amber AUTO BRAKE DISARM lamp illuminate.</li>
        <li><b>Raise the gear</b> and watch the lights turn red in transit, then go dark.</li>
        <li><b>Sweep the flaps</b> through all nine detents and follow the pointer on the engine display (EIS).</li>
        <li><b>Fly the MCP</b> — turn heading, speed, altitude and V/S; engage HDG SEL, V/S, ALT HOLD, LVL CHG, VNAV or APP and watch the aircraft, PFD attitude, cues and FMA respond.</li>
        <li><b>Deploy the speed brake</b> to FLIGHT DETENT at altitude and watch drag increase, required N1 rise and speed decay if the A/T reaches its limit.</li>
      </ul>`;
  }

  function guidanceText() {
    if (!ACTIVE) return 'Practice guidance.';
    if (ACTIVE.legacy) return 'Tip: use the mouse wheel or drag on any knob. Arrow keys work when a control is focused.';
    if (ACTIVE.isIls) return 'ILS: set MCP altitude 2000 before the IF, arm APP and capture G/S. For V/S, set MCP speed/altitude then push V/S.';
    if (ACTIVE.isLoc) return 'LOC: VOR/LOC only. VNAV PTH follows the FAF/step path; select MDA on the MCP to level there, or use V/S.';
    if (ACTIVE.rnp === 'LNAV/VNAV') return 'RNP LNAV/VNAV · Select 300 ft for final descent. Once established below 1,700 ft in VNAV PTH, reset 2,000 ft for the missed approach. Monitor BARO DA.';
    return 'RNP LNAV: VNAV PTH follows the final path; select MDA on the MCP to level there, or use V/S.';
  }

  // The FMC route, ATC clearance and checklist are separate parts of the flight.
  // Give the pilot a next action until the cleared approach is active.
  function arrivalBrief(r) {
    if (r.routeEnd) return ['End of route', (r.bypass ? 'You reached EHOJI without an active approach.' : 'The STAR was not active at the entry fix.') + ' LNAV guidance has ended. Restart to fly the arrival again.'];
    if (r.bypass) return ['Continue to EHOJI', 'Maintain FL070. The approach is no longer available. This exercise ends at EHOJI.'];
    if (r.pending) return ['Radio call', r.callText];
    if (r.stage === 'inbound') return ['Monitor Amsterdam Control', 'Maintain FL120 and 250 kt. Check Information Alpha in ATC / CDU while you wait for the STAR clearance.'];
    if (!r.starActive) return [`Load ${r.starName}`, `Set FL100 on the MCP. On DEP ARR, select EHEH ARR (2R) and ${r.star}. Check LEGS and press EXEC before ${ROUTE_POINTS[1].name}.`];
    if (!r.expected) return ['Fly the STAR', 'Descend to FL100. Check MCP altitude, select a descent mode and verify the FMA. Monitor the active leg and the radio.'];
    if (!r.approachCleared) return ['Prepare the approach', `Descend to FL070. Expect ${ACTIVE.transitionName} for ${ACTIVE.title}. Review the plate and load the approach and transition on DEP ARR. Leave the modification pending until cleared.`];
    return ['Activate the approach', `Check ${ACTIVE.transitionName} for ${ACTIVE.title} on LEGS. Press EXEC while more than 1.5 NM from ${ACTIVE.arrivalConfig.entryFix}. Follow the published altitude constraints.`];
  }

  function renderArrivalBrief(r, free) {
    const [title, detail] = arrivalBrief(r);
    dom.sideEyebrow.textContent = 'RYANAIR 4821 · EHEH';
    dom.sideTitle.textContent = r.expected && !r.bypass ? 'Approach briefing' : 'Arrival';
    dom.sideSub.textContent = r.station;
    dom.phaseSteps.hidden = dom.sideNote.hidden = dom.checklistList.hidden = dom.freeCard.hidden = true;
    if (dom.flowBlock) dom.flowBlock.hidden = true;
    dom.progressCount.parentElement.hidden = dom.progressFill.parentElement.hidden = true;
    dom.briefChips.textContent = inboundLabel();
    const card = dom.focusCard;
    card.hidden = false;
    card.className = 'focus-card';
    card.innerHTML = `<h3 class="focus-title"></h3><p class="focus-text"></p>
      ${r.routeEnd ? '<button class="btn primary" type="button" data-action="reset">Restart arrival</button>'
        : '<button class="btn primary" type="button" data-action="radio">ATC / CDU</button>'}`;
    const monitor = free && !r.routeEnd && !r.bypass && !r.pending;
    card.querySelector('h3').textContent = monitor ? 'Radio watch' : title;
    card.querySelector('p').textContent = monitor ? r.log.at(-1)?.text || 'Monitoring Amsterdam Control.' : detail;
  }

  function missedGuidanceText() {
    const nav = sim.missedNav;
    const active = MissedApproach.activeLeg(MISSED, nav);
    if (!ACTIVE.procedural) {
      return sim.vs > 0 && state.gear.handle === 'down' ? 'Climbing · gear UP' :
        sim.faultAt != null ? 'UNABLE RNP · fly heading' :
        !CHECKS.baro(state) ? 'Check QNH' : active.targetLabel;
    }
    if (state.flaps > 15) return 'Flaps 15';
    if (state.gear.handle !== 'up' && sim.vs > 0) return 'Positive climb · gear UP';
    if (!CHECKS.baro(state)) return 'Check QNH';
    if (sim.faultAt != null) return 'UNABLE RNP · fly heading';
    if (state.mcp.modes.rollMode !== 'LNAV') return 'Select LNAV';
    const wantAlt = active.altFt;
    if (state.mcp.alt !== wantAlt) return `Set MCP ${wantAlt}`;
    if (indicatedAltFt() < wantAlt - 150 && state.mcp.modes.pitchMode === 'ALT HOLD') return 'Select a climb mode';
    return MissedApproach.phase(MISSED, nav);
  }

  function groundStatus() {
    const { radio: r, taxi, phase, touchdown } = sim;
    const reason = touchdown?.reason;
    const parked = phase === 'stopped' && taxi?.parked;
    const status = (title, detail, caption = title) => ({ title, detail, caption });
    if (parked) {
      const done = r.stage === 'complete';
      return status(`Parked · ${taxi.stand}`, done ? 'Welcome to Eindhoven.' : 'Acknowledge the final call from Ground.',
        `Parked ${taxi.stand}`);
    }
    if (phase === 'taxi' && taxi) {
      if (r.taxiCleared) return status(`Taxi to stand ${taxi.stand}`, `Follow ${ArrivalRadio.viaText(taxi)} to the stand.`);
      const holding = ArrivalRadio.vacatedRunway(sim);
      const instruction = r.stage === 'vacate' ? 'Read back the handoff to Ground.' :
        r.pending ? 'Read back the taxi clearance from Ground.' : 'Await taxi clearance from Ground.';
      return status(holding ? `Hold at ${taxi.exit}` : `Vacate via ${taxi.exit}`, instruction);
    }
    if (phase === 'rollout') return status('Rollout', !r.cleared ? 'Landing clearance not acknowledged. Review the decision below.' :
      reason || 'Monitor deceleration and listen for the runway exit.');
    return status(reason || (phase === 'overrun' ? 'Runway overrun' : 'Stopped on runway'), 'Review the landing and restart the arrival.');
  }

  function renderGroundStatusChrome(status) {
    const r = sim.radio;
    dom.sideEyebrow.textContent = (!r || r.stage === 'complete') ? 'FLIGHT COMPLETE' : 'AFTER LANDING';
    dom.sideTitle.textContent = status.title;
    dom.sideSub.textContent = status.detail === status.title ? 'Monitor the flight path and FMA.' : status.detail;
    dom.briefChips.textContent = r ? r.station : `${ACTIVE.title} · QNH ${targetQnh()}`;
  }

  function renderFlightStatus() {
    const r = sim.radio;
    const status = sim.missed ? { title: MissedApproach.phase(MISSED, sim.missedNav), detail: missedGuidanceText() } : groundStatus();
    dom.sideEyebrow.textContent = sim.missed ? 'MISSED APPROACH' : (r && r.stage === 'complete') ? 'FLIGHT COMPLETE' : 'AFTER LANDING';
    dom.sideTitle.textContent = status.title;
    dom.sideSub.textContent = status.detail === status.title ? 'Monitor the flight path and FMA.' : status.detail;
    dom.briefChips.textContent = r ? r.station : '';
    dom.phaseSteps.hidden = dom.sideNote.hidden = dom.checklistList.hidden = dom.freeCard.hidden = true;
    if (dom.flowBlock) dom.flowBlock.hidden = true;
    dom.progressCount.parentElement.hidden = dom.progressFill.parentElement.hidden = true;
    dom.checklistList.replaceChildren();
    dom.phaseSteps.replaceChildren();
    dom.sideFoot.hidden = true;
    dom.focusCard.hidden = !sim.missed && !(r && r.pending);
    dom.focusCard.className = 'focus-card';
    dom.focusCard.replaceChildren();
    if (!dom.focusCard.hidden) {
      const text = document.createElement('p');
      text.className = 'focus-text';
      text.textContent = (r && r.callText) || ACTIVE.missed;
      dom.focusCard.append(text);
    }
  }

  function renderGroundAfterLandingSidebar() {
    const status = groundStatus();
    renderGroundStatusChrome(status);
    dom.phaseSteps.hidden = true;
    dom.phaseSteps.replaceChildren();
    dom.progressCount.parentElement.hidden = false;
    dom.progressFill.parentElement.hidden = false;
    dom.freeCard.hidden = true;
    dom.sideNote.hidden = true;
    dom.sideFoot.hidden = true;
    const flow = procFlowCount('afterLanding');
    const check = procCheckCount('afterLanding');
    dom.progressCount.textContent = `${check.done} / ${check.total}`;
    dom.progressLabel.textContent = 'verified';
    const overallTotal = flow.total + check.total;
    dom.progressFill.style.width = `${overallTotal ? ((flow.done + check.done) / overallTotal) * 100 : 0}%`;
    renderFlowList('afterLanding');
    renderFocusCard();
    renderChecklist();
  }

  function renderSidebar() {
    const free = guided.mode === 'free';
    const procedural = !!(ACTIVE && ACTIVE.procedural);
    const afterLanding = procedural && guided.mode === 'guided' &&
      (guided.phase === 'afterLanding' || hasCompletedLanding());
    const landing = guided.mode === 'guided' && guided.phase === 'landing';

    const briefing = sim.radio && !sim.missed && !sim.touchdown && (!sim.radio.executed || !sim.radio.approachCleared);
    const label = !sim.radio ? 'Checklist' : sim.missed ? 'Missed' : afterLanding ? 'Ground' : sim.touchdown ? 'Ground' :
      briefing ? 'Arrival' : free ? 'Config' : 'Checklist';
    dom.drawerLabel.textContent = label;
    dom.drawerToggle.setAttribute('aria-label', `Show ${label.toLowerCase()} panel`);
    dom.drawerClose.setAttribute('aria-label', `Hide ${label.toLowerCase()} panel`);
    dom.sidePanel.setAttribute('aria-label', `${label} panel`);
    if (sim.missed) {
      renderFlightStatus();
      return;
    }
    if (procedural && guided.mode === 'guided' && sim.touchdown && !sim.touchdown.success) {
      renderFlightStatus();
      return;
    }
    if (afterLanding) {
      renderGroundAfterLandingSidebar();
      return;
    }
    if ((!procedural || guided.mode !== 'guided') && sim.radio && sim.touchdown) {
      renderFlightStatus();
      return;
    }
    if (briefing) {
      renderArrivalBrief(sim.radio, free);
      renderSideFoot();
      return;
    }
    dom.phaseSteps.hidden = free;
    dom.progressCount.parentElement.hidden = sim.missed;
    dom.progressFill.parentElement.hidden = sim.missed;
    if (free) {
      dom.phaseSteps.innerHTML = '';
      dom.sideEyebrow.textContent = ACTIVE.title;
      dom.sideTitle.textContent = sim.missed ? 'Missed approach' : sim.shortFinalMode ? 'Short final' : 'Free play';
      dom.sideSub.textContent = sim.missed || sim.shortFinalMode ? ACTIVE.missed :
        'Use LAND (L) or TO/GA (G) on final. Review your decision in Flight.';
      const okCount = APPROACH_IDS.filter((id) => CHECKS[id](state)).length;
      dom.progressCount.textContent = `${okCount} / 9`;
      dom.progressLabel.textContent = 'configured';
      dom.progressFill.style.width = `${(okCount / 9) * 100}%`;
      dom.briefChips.innerHTML = `<span>${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft · PRACTICE</span><span>QNH ${targetQnh()}</span><span>VREF 146 kt</span>`;
    } else if (procedural) {
      const stage = guided.phase === 'landing' ? 'landing' : 'approach';
      const flow = procFlowCount(stage);
      const check = procCheckCount(stage);
      dom.phaseSteps.innerHTML = `<div class="step ${stage === 'landing' ? 'done' : 'active'}"><b>${stage === 'landing' ? '✓' : '1'}</b>Approach</div><div class="step ${stage === 'landing' ? (guided.finished ? 'done' : 'active') : ''}"><b>${stage === 'landing' && guided.finished ? '✓' : '2'}</b>Landing</div>`;
      dom.sideEyebrow.textContent = stage === 'landing' ? 'PHASE 2 OF 2 · FLOW + CHECKLIST' : 'PHASE 1 OF 2 · FLOW + CHECKLIST';
      dom.sideTitle.textContent = stage === 'landing' ? 'Landing checklist' : 'Approach checklist';
      dom.sideSub.textContent = (ACTIVE.random && !ACTIVE.baroStd) ? `QNH ${targetQnh()} hPa is already set for this random ${ACTIVE.transitionName} start. Complete the flow actions and verify the FCOM checklist.` : (ACTIVE.legacyQnhSwitch ? `At ${ACTIVE.legacyQnhSwitch}, the QNH-switch fix, PF calls for the approach checklist. Flow steps track the real controls; checklist rows verify actual state.` : `This transition (${ACTIVE.transitionName}) has no QNH-switch fix: set QNH before starting, then complete the flow and checklist.`);
      dom.progressCount.textContent = `${check.done} / ${check.total}`;
      dom.progressLabel.textContent = 'verified';
      const overallTotal = flow.total + check.total;
      dom.progressFill.style.width = `${overallTotal ? ((flow.done + check.done) / overallTotal) * 100 : 0}%`;
      dom.briefChips.innerHTML = `<span>EHEH · ${ACTIVE.transitionName}</span><span>${ACTIVE.isRnp ? 'GNSS' : activeFreq() + ' · ' + activeIdent()}</span><span>QNH ${targetQnh()}</span><span>${ACTIVE.title} · VREF 146 kt</span>`;
    } else if (!landing) {
      const ids = currentApproachIds();
      const total = ids.length;
      const doneCount = ids.filter((id) => guided.done[id]).length;
      dom.phaseSteps.innerHTML = `<div class="step active"><b>1</b>Approach</div><div class="step"><b>2</b>Landing</div>`;
      dom.sideEyebrow.textContent = 'PHASE 1 OF 2';
      dom.sideTitle.textContent = 'Approach checklist';
      dom.sideSub.textContent = (ACTIVE.random && !ACTIVE.baroStd) ? `QNH ${targetQnh()} hPa is already set for this random ${ACTIVE.transitionName} start. Verify the approach checklist; PM sets or confirms each item.` : (ACTIVE.legacyQnhSwitch ? `At ${ACTIVE.legacyQnhSwitch}, the QNH-switch fix, PF calls for the approach checklist. PM reads each item and sets or verifies the control.` : `This transition (${ACTIVE.transitionName}) has no QNH-switch fix: set QNH before starting, then run the approach checklist.`);
      dom.progressCount.textContent = `${doneCount} / ${total}`;
      dom.progressLabel.textContent = 'complete';
      dom.progressFill.style.width = `${(doneCount / total) * 100}%`;
      dom.briefChips.innerHTML = `<span>EHEH · ${ACTIVE.transitionName}</span><span>${ACTIVE.isRnp ? 'GNSS' : activeFreq() + ' · ' + activeIdent()}</span><span>QNH ${targetQnh()}</span><span>${ACTIVE.title} · VREF 146 kt</span>`;
    } else {
      const verCount = LANDING_IDS.filter((id) => guided.verified[id]).length;
      dom.phaseSteps.innerHTML = `<div class="step done"><b>✓</b>Approach</div><div class="step ${guided.finished ? 'done' : 'active'}"><b>${guided.finished ? '✓' : '2'}</b>Landing</div>`;
      dom.sideEyebrow.textContent = 'PHASE 2 OF 2 · VERIFY';
      dom.sideTitle.textContent = 'Landing checklist';
      dom.sideSub.textContent = 'Four critical items to verify before landing. Click a correct control — or its checklist row — to confirm it.';
      dom.progressCount.textContent = `${verCount} / 4`;
      dom.progressLabel.textContent = 'verified';
      dom.progressFill.style.width = `${(verCount / 4) * 100}%`;
      dom.briefChips.innerHTML = `<span>EHEH · ${ACTIVE.transitionName}</span><span>${ACTIVE.isRnp ? 'GNSS' : activeFreq() + ' · ' + activeIdent()}</span><span>QNH ${targetQnh()}</span><span>${ACTIVE.title} · VREF ${vrefFor(state.flaps)} kt</span>`;
    }

    if (ACTIVE.plan) {
      const {weightKg,flaps,vref,autobrake} = ACTIVE.plan;
      dom.briefChips.lastElementChild.textContent = `${(weightKg / 1000).toFixed(1)} t · F${flaps} · VREF ${vref} · TGT ${targetSpeedFor(flaps)} kt · AB ${autobrake}`;
    }
    if (ACTIVE.procedural && !free) {
      const stage = guided.phase === 'landing' ? 'landing' : 'approach';
      const flow = procFlowCount(stage);
      const check = procCheckCount(stage);
      dom.sideSub.textContent = checklistUnavailableReason() ||
        (guided.finished ? 'All approach and landing checks verified.' :
          `Flow actions track actual cockpit state (${flow.done}/${flow.total}); verify each checklist item (${check.done}/${check.total}) in order.`);
    }
    const flightShown = !!(sim.shortFinalMode || sim.touchdown || sim.phase !== 'air');
    dom.freeCard.hidden = !free || flightShown;
    dom.sideNote.hidden = free;
    const noteSpan = dom.sideNote.querySelector('span');
    if (noteSpan) noteSpan.textContent = guidanceText();
    renderFreeCard();
    renderFocusCard();
    renderChecklist();
    renderSideFoot();
    if (sim.radio && free && !sim.missed && !sim.touchdown) dom.sideSub.textContent = 'Fly the cleared approach. ATC remains active. Return to Guided for checklists.';
  }

  function renderSideFoot() {
    dom.sideFoot.hidden = !!sim.radio && guided.mode === 'guided';
    if (guided.mode === 'free') {
      dom.sideFoot.innerHTML = `<button class="foot-btn" type="button" data-action="guided">Back to guided</button>`;
    } else {
      dom.sideFoot.innerHTML = `<button class="foot-btn" type="button" data-action="reset" title="Restart the guided scenario">↺ Restart</button>`;
    }
  }

  function renderLandingPanel() {
    const panel = dom.flightPanel;
    if (!panel) return;
    const mobile = mobileLayout.matches;
    const show = !!(sim.decision || sim.missed || sim.shortFinalMode || sim.touchdown || sim.phase !== 'air');
    panel.hidden = !show;
    if (!show) {
      flightPanelOpen = false;
      panel.classList.remove('open');
      panel.dataset.phase = '';
      panel.dataset.success = '';
      panel.dataset.flare = '';
      panel.dataset.assist = '';
      if (dom.fpToggle) {
        dom.fpToggle.hidden = true;
        dom.fpToggle.setAttribute('aria-expanded', 'false');
        dom.fpToggle.textContent = 'Flight ▾';
      }
      return;
    }
    if (mobile && sim.touchdown && !sim.touchdown.autoOpened &&
        (sim.touchdown.stopped || sim.phase === 'unsafe' ||
         (sim.phase === 'overrun' && sim.groundSpeed <= 0.4))) {
      sim.touchdown.autoOpened = true;
      flightPanelOpen = true;
    }
    panel.classList.toggle('open', !mobile || flightPanelOpen);
    if (dom.fpToggle) {
      dom.fpToggle.hidden = !mobile;
      dom.fpToggle.setAttribute('aria-expanded', String(flightPanelOpen));
      dom.fpToggle.textContent = flightPanelOpen ? 'Flight ▴' : 'Flight ▾';
    }
    if (guided.mode === 'free' && dom.freeCard) dom.freeCard.hidden = true;
    const md = state.mcp.modes;
    const trk = RUNWAY.toRunway(sim.x, sim.y);
    const ra = Math.max(0, Math.round(runwayRa()));
    const remainingFt = (RUNWAY.ldaNm - trk.alongNm) * Runway.FT_PER_NM;
    const taxi = sim.taxi;
    const parked = !!(taxi && taxi.parked && sim.phase === 'stopped');
    const radioHold = !!(sim.radio && sim.phase === 'taxi' && taxi && !sim.radio.taxiCleared);
    const heldAtExit = radioHold && ArrivalRadio.vacatedRunway(sim);
    let title = sim.missed ? MissedApproach.phase(MISSED, sim.missedNav) : 'SHORT FINAL';
    if (sim.phase === 'rollout') title = sim.touchdown && sim.touchdown.success ? 'ROLLOUT' : 'ROLLOUT · NOT SUCCESSFUL';
    else if (sim.phase === 'taxi' && taxi) {
      if (radioHold) title = heldAtExit ? `HOLD · ${taxi.exit}` : `VACATE · ${taxi.exit}`;
      else title = sim.touchdown && sim.touchdown.reason ? 'ROLLOUT · NOT SUCCESSFUL' : `TAXI TO ${taxi.stand}`;
    }
    else if (sim.phase === 'stopped') {
      if (parked) title = sim.touchdown && sim.touchdown.reason ? 'LANDED · NOT SUCCESSFUL' : `PARKED · ${taxi.stand}`;
      else title = sim.touchdown && sim.touchdown.success ? 'STOPPED ON RUNWAY' : 'LANDED · NOT SUCCESSFUL';
    }
    else if (sim.phase === 'overrun') title = 'RUNWAY OVERRUN';
    else if (sim.phase === 'unsafe') title = 'UNSAFE TOUCHDOWN';
    const dual = isDualCmd(md);
    const cat1AssistOn = !!(sim.landingAssist && sim.landingAssist.mode === 'CAT1_MANUAL' && sim.landingAssist.active);
    const takeoverOn = !!(sim.landingAssist && sim.landingAssist.mode === 'MANUAL_TAKEOVER' && sim.landingAssist.active);
    let mode = md.cmdA || md.cmdB ? (ACTIVE.isIls ? (dual ? 'DUAL CMD' : 'SINGLE CH') : ACTIVE.kindLabel + ' · AP') : 'MANUAL';
    if (sim.phase === 'air') {
      if (md.flareEngaged) mode += ' · FLARE';
      else if (md.atMode === 'RETARD') mode += ' · RETARD';
      else if (md.flareArmed) mode += ' · FLARE ARM';
      if (cat1AssistOn) {
        mode = (md.cmdA || md.cmdB ? 'SINGLE CH' : 'MANUAL') + ' · CAT I ASSIST';
        if (sim.landingAssist.retard || md.atMode === 'RETARD') mode += ' · RETARD';
      } else if (takeoverOn) {
        mode = `MANUAL · TAKEOVER · ${ACTIVE.short || 'APP'}`;
        if (sim.landingAssist.retard || md.atMode === 'RETARD') mode += ' · RETARD';
      }
    } else if (sim.phase === 'taxi' && taxi) {
      if (radioHold) mode = heldAtExit ? 'HOLD · AWAITING GROUND TAXI' : `VACATE · ${taxi.exit}`;
      else {
        const routeSpeed = taxi.runwaySpeedKt && taxi.distanceM <= (taxi.exitDistanceM || 0)
          ? taxi.runwaySpeedKt : taxi.speedKt;
        mode = `TAXI ${Math.round(Number(routeSpeed) || EHEHTaxi.TAXI_SPEED_KT)} KT · VIA ${sim.radio ? ArrivalRadio.viaText(taxi) : (taxi.runwayId === '21' ? taxi.exit + ' + R2/L2' : taxi.exit)}`;
      }
    } else if (parked && taxi) {
      mode = `PARKED · ${taxi.stand}`;
    } else if (sim.phase !== 'unsafe') {
      mode = state.brakeDisarmed ? 'AUTO BRAKE DISARM' : 'AUTOBRAKE ' + state.autobrake;
      if (sim.spoilersDeployed) mode += ' · SPD BRK';
      const revNow = clamp(Number(sim.reverser) || 0, 0, 1);
      if (sim.phase === 'rollout' || sim.phase === 'overrun') {
        if (sim.reverserCmd && revNow > 0.05) mode += ' · REV';
        else if (!sim.reverserCmd && revNow > 0.05) mode += ' · REV STOW';
      }
    }
    dom.fpPhase.textContent = title;
    if (sim.missed && sim.phase === 'air') mode = md.rollMode || 'MANUAL';
    if (sim.visualAssist && sim.phase === 'air') mode = 'VISUAL ASSIST';
    dom.fpMode.textContent = mode;
    dom.fpDecision.hidden = !sim.decision;
    if (sim.decision && dom.fpDecision.textContent !== sim.decision.review) {
      dom.fpDecision.textContent = sim.decision.review;
    }
    dom.fpRa.textContent = ra + ' ft';
    dom.fpGs.textContent = Math.round(sim.gs) + ' kt';
    if (sim.missed && sim.phase === 'air') {
      const next = activeNextWaypoint();
      dom.fpRemaining.textContent = `${next.wp.name} ${next.dist.toFixed(1)} NM`;
    } else if (sim.phase === 'air') dom.fpRemaining.textContent = `RWY ${Math.max(0, -trk.alongNm).toFixed(1)} NM`;
    else if (radioHold) dom.fpRemaining.textContent = heldAtExit ? `HOLD ${taxi.exit}` : `EXIT ${taxi.exit}`;
    else if (sim.phase === 'taxi' && taxi) dom.fpRemaining.textContent = `${taxi.stand} · ${(Math.max(0, taxi.lengthM - taxi.distanceM) / 1852).toFixed(1)} NM`;
    else if (parked && taxi) dom.fpRemaining.textContent = `${taxi.stand} · PARKED`;
    else if (remainingFt >= 0) dom.fpRemaining.textContent = `RWY ${Math.round(remainingFt).toLocaleString('en-US')} FT`;
    else dom.fpRemaining.textContent = `OVER ${Math.round(-remainingFt).toLocaleString('en-US')} FT`;
    panel.dataset.phase = sim.phase;
    panel.dataset.success = sim.touchdown ? String(!!sim.touchdown.success) : '';
    panel.dataset.flare = String(sim.touchdown ? !!sim.touchdown.flareUsed : !!(md.flareEngaged || md.flareArmed));
    panel.dataset.assist = sim.landingAssist && sim.landingAssist.mode ? sim.landingAssist.mode : '';
    const td = sim.touchdown;
    if (td) {
      const over = td.remainingFt < 0;
      let reason = td.reason;
      if (!reason) {
        if (sim.phase === 'taxi' && taxi) reason = radioHold ? (heldAtExit ? `HOLD ${taxi.exit}` : `VACATE ${taxi.exit}`) : `TAXI TO ${taxi.stand}`;
        else if (parked && taxi) reason = `PARKED ${taxi.stand}`;
        else reason = td.success ? (td.stopped ? 'STOPPED' : 'ROLLING') : (td.stopped ? 'NOT SUCCESSFUL' : 'ROLLOUT');
      }
      const revNow = clamp(Number(sim.reverser) || 0, 0, 1);
      const revText = sim.reverserCmd ? (revNow < 0.5 ? 'DEPLOYING' : 'DEPLOYED') : (revNow > 0.05 ? 'STOWING' : 'STOWED');
      dom.fpStats.hidden = false;
      dom.fpStats.innerHTML =
        `<span>TD <b>${Math.round(td.ias)} kt</b></span>` +
        `<span>SINK <b>${Math.round(td.vs)} fpm</b></span>` +
        `<span>TDZ <b>${Math.round(td.alongFt).toLocaleString('en-US')} ft</b></span>` +
        `<span>REMAIN <b class="${over ? 'bad' : ''}">${over ? 'OVER ' + Math.round(-td.remainingFt).toLocaleString('en-US') : Math.round(td.remainingFt).toLocaleString('en-US')} ft</b></span>` +
        `<span>FLARE <b>${td.flareUsed ? 'YES' : 'NO'}</b></span>` +
        `<span>SPD BRK <b>${sim.spoilersDeployed ? 'DEPLOYED' : 'STOWED'}</b></span>` +
        `<span>REV <b>${revText}</b></span>` +
        `<span>AB <b>${state.brakeDisarmed ? 'DISARM' : state.autobrake}</b></span>` +
        `<span>STATUS <b class="${td.success ? '' : 'bad'}">${reason}</b></span>`;
    } else {
      dom.fpStats.hidden = true;
      dom.fpStats.innerHTML = '';
    }
    dom.landingRestart.hidden = !td && !sim.missed;
    dom.landingRestart.textContent = sim.radio ? 'Restart arrival' : 'Restart final';
  }

  function drawOutside() {
    if (!outsideView || !dom.outsideCanvas) return;
    const mobile = mobileLayout.matches;
    const w = mobile ? 480 : 1320;
    const h = mobile ? 132 : 840 + desktopOutsideExtra;
    outsideView.resize(w, h);
    outsideView.draw(RUNWAY, {
      x: sim.x, y: sim.y, altFt: sim.alt,
      hdgMag: sim.hdg, pitchDeg: sim.pitch, rollDeg: sim.roll,
      raFt: runwayRa(), gsAngleDeg: sim.gsAngleDeg,
      phase: sim.phase, onGround: sim.onGround,
      lightsOn: !!(state.lights.left || state.lights.right),
      weather: ACTIVE ? ACTIVE.weather : null
    }, { mobile, visibleHeight: mobile ? h : 122 + desktopOutsideExtra });
  }

  function renderCaption() {
    const md = state.mcp.modes;
    let text;
    if (guided.mode === 'free') {
      text = 'Free play · all controls live';
    } else if (ACTIVE.procedural) {
      if (guided.phase === 'afterLanding') {
        text = groundStatus().caption;
      } else if (guided.finished) {
        text = 'Landing checklist complete';
      } else {
        const stage = guided.phase === 'landing' ? 'landing' : 'approach';
        const focus = nextProceduralFocus(stage);
        if (focus && focus.kind === 'flow') text = `Flow — ${focus.view.title}`;
        else if (focus) text = `${stage === 'landing' ? 'Landing' : 'Approach'} checklist — ${focus.item.title}`;
        else if (stage === 'landing') text = landingAllVerified() ? 'Landing checklist verified — completing flow' : 'Landing checklist';
        else text = 'Approach checklist complete — starting landing checklist';
      }
    } else if (guided.phase === 'approach') {
      if (approachAllDone()) text = 'Approach checklist complete — starting landing checklist';
      else {
        const it = APPROACH_MAP[guided.focusId];
        text = it ? `Approach checklist — ${it.title}` : 'Approach checklist';
      }
    } else if (guided.finished) {
      text = 'Landing checklist complete';
    } else if (landingAllVerified()) {
      text = 'Landing checklist verified — completing flow';
    } else {
      const it = LANDING_MAP[guided.focusId];
      text = it ? `Landing verification — ${it.title}` : 'Landing verification';
    }
    if (state.mcp.modes.pitchMode === 'VNAV ALT' && sim.t < (sim.vnavAltHintUntil || 0)) text += ' · Set a lower MCP altitude to continue VNAV descent';
    const available = !paused && onFinal();
    const toGaAvailable = available || (!paused && sim.missed && sim.phase === 'air' && md.pitchMode === 'TO/GA');
    dom.goAroundBtn.disabled = !toGaAvailable;
    dom.landBtn.disabled = !available || !!sim.landCall;
    dom.landBtn.classList.toggle('selected', !!sim.landCall && !sim.missed);
    if (sim.touchdown) {
      if (sim.radio) {
        const status = groundStatus();
        const taxi = sim.taxi;
        const parked = !!(taxi && taxi.parked && sim.phase === 'stopped');
        text = status.caption;
        if (sim.phase !== 'taxi' && !parked && sim.decision) text += ` · ${sim.decision.summary}`;
      } else {
        const taxi = sim.taxi;
        let result;
        if (sim.touchdown.reason) result = sim.touchdown.reason;
        else if (sim.phase === 'taxi' && taxi) result = `Taxi to ${taxi.stand}`;
        else if (sim.phase === 'stopped' && taxi && taxi.parked) result = `Parked ${taxi.stand}`;
        else result = sim.phase === 'stopped' ? 'Stopped' : 'Rollout';
        const taxiCaption = !sim.touchdown.reason && (sim.phase === 'taxi' || (sim.phase === 'stopped' && taxi && taxi.parked));
        text = taxiCaption ? result : (sim.decision ? `${result} · ${sim.decision.summary}` : result);
      }
    } else if (sim.missed) {
      text = `${sim.decision.summary} · ${missedGuidanceText()}`;
    } else if (sim.decision) {
      text = sim.decision.summary;
      if (sim.decision.issues.length) text += ' · ' + sim.decision.issues[0];
      else if (sim.visualAssist && sim.phase === 'air') text += ' · Visual assist';
    } else if (sim.faultAt != null) text = 'UNABLE RNP · ANP 0.45';
    else if (sim.landCall) text = ACTIVE.isIls || ACTIVE.procedural ? 'LAND called' : 'LAND · Visual assist armed';
    else if (sim.baroFinal && state.mcp.alt !== (ACTIVE.missedApproach ? ACTIVE.missedApproach.initialAltFt : 2000)) {
      const missedAlt = ACTIVE.missedApproach ? ACTIVE.missedApproach.initialAltFt : 2000;
      text = `VNAV PTH · reset missed approach altitude to ${Math.round(missedAlt).toLocaleString('en-US')} ft`;
    }
    else if (onFinal()) text = `${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft · ${ACTIVE.isIls ? 'ILS' : ACTIVE.procedural ? 'LAND' : 'LAND for visual assist'}`;
    if (sim.radio && !sim.missed && !sim.touchdown) {
      const r = sim.radio;
      if (r.pending) text = `${r.station} · ${r.log.at(-1).text}`;
      else if (r.waitingCom) text = `Set COM ${r.waitingCom} · ${String(r.waitingStation || 'next controller').split(' · ')[0]}`;
      else if (r.routeEnd) text = r.bypass ? 'End of route · EHOJI' : 'End of route · STAR not loaded';
      else if (r.bypass) text = 'Continue STAR to EHOJI';
      else if (!r.expected) text = r.stage === 'star' && !r.starActive ? `FL100 · Load ${r.starName} in ATC / CDU` : `${r.station} · ${r.starActive ? 'FL100 · ' + r.starName : 'Monitoring'}`;
      else if (!r.approachCleared) text = `FL070 · Expect ${ACTIVE.transitionName} · ${ACTIVE.title} · await clearance`;
      else if (!r.executed) text = `Cleared ${ACTIVE.transitionName} · ${ACTIVE.title} · verify LEGS and EXEC`;
      else if (available && !sim.landCall && !sim.decision && sim.faultAt == null) {
        const minimum = `${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft`;
        text = r.cleared ? `Cleared to land · ${minimum} · LAND with visual reference or TO/GA`
          : `Await landing clearance · ${minimum}`;
      }
    }
    const caption = paused ? `Paused · ${text}` : text;
    const captionChanged = dom.captionText.textContent !== caption;
    if (sim.missed && captionChanged) renderFlightStatus();
    else if (ACTIVE.procedural && guided.mode === 'guided' && sim.touchdown && sim.touchdown.success &&
             !sim.missed && captionChanged) {
      const status = groundStatus();
      if (dom.sideTitle.textContent !== status.title) renderGroundStatusChrome(status);
    } else if (!ACTIVE.procedural && sim.radio && sim.touchdown && captionChanged) renderFlightStatus();
    if (captionChanged) dom.captionText.textContent = caption;
    syncManualControls();
  }

  function renderAll() {
    ArrivalRadio.update(ACTIVE, sim);
    updateMinsState();
    syncFlightPhaseFromState('state');
    dom.scenarioStart.textContent = (!LEGACY_START && !sim.radio) ? 'Choose arrival and weather'
      : sim.missed ? 'Missed approach' : sim.shortFinalMode ? 'Short final' : sim.radio ? sim.radio.station : `${ACTIVE.transitionName} · ${ACTIVE.legacy ? 'EH594' : (ROUTE_POINTS[0] ? ROUTE_POINTS[0].name : 'start')}`;
    renderApproachChrome();
    renderMCP();
    renderDisplays();
    renderControls();
    renderSidebar();
    renderCaption();
    renderLandingPanel();
    drawOutside();
  }

  /* ------------------------------------------------------------------------
     Guided flow changes, verification, completion
     ------------------------------------------------------------------------ */
  function handleProceduralChange() {
    const unavail = checklistUnavailableReason();
    if (unavail) {
      syncProceduralFlow(false);
      renderAll();
      return;
    }
    const flowResult = syncProceduralFlow(true);
    const stage = guided.phase === 'afterLanding' ? 'afterLanding' : guided.phase === 'landing' ? 'landing' : 'approach';
    if (stage === 'approach') {
      const invalidated = [];
      PROC_APPROACH_CHECK_IDS.forEach((id) => {
        if (guided.done[id] && !procCheckOk('approach', id, state)) {
          guided.done[id] = false;
          invalidated.push(id);
        }
      });
      if (invalidated.length) {
        invalidated.forEach((id) => {
          toast(`<b>${PROC_APPROACH_MAP[id].title}</b> check reset — indication changed; verify and confirm again.`, 'warn');
        });
        guided.focusKind = 'check';
        guided.focusId = invalidated[0];
        guided.finished = false;
      }
      if (approachAllDone()) {
        sound.chime();
        runLandingChecklist();
        return;
      }
    } else if (stage === 'landing') {
      if (!sim.onGround) {
        const approachFlowInvalid = flowResult.invalidated.filter((x) => x.stage === 'approach');
        const approachCheckInvalid = PROC_APPROACH_CHECK_IDS.filter((id) => guided.done[id] && !procCheckOk('approach', id, state));
        if (approachFlowInvalid.length || approachCheckInvalid.length) {
          cancelFinish();
          closeModal();
          guided.finished = false;
          guided.phase = 'approach';
          guided.verified = {};
          guided.verifiedSig = {};
          approachCheckInvalid.forEach((id) => {
            guided.done[id] = false;
            toast(`<b>${PROC_APPROACH_MAP[id].title}</b> approach check reset — verify and confirm it again.`, 'warn');
          });
          approachFlowInvalid.forEach(({ def }) => {
            toast(`<b>${procFlowLabel('approach', def)}</b> approach flow reset — complete it again.`, 'warn');
          });
          if (approachCheckInvalid.length) {
            guided.focusKind = 'check';
            guided.focusId = approachCheckInvalid[0];
          } else if (approachFlowInvalid.length) {
            guided.focusKind = 'flow';
            guided.focusId = approachFlowInvalid[0].def.id;
          }
          if (!paused) startTimer();
          renderAll();
          return;
        }
      }
      const invalidated = [];
      PROC_LANDING_CHECK_IDS.forEach((id) => {
        if (!guided.verified[id]) return;
        if (!procCheckOk('landing', id, state)) {
          guided.verified[id] = false;
          delete guided.verifiedSig[id];
          invalidated.push(id);
        }
      });
      if (invalidated.length) {
        cancelFinish();
        if (guided.finished) {
          guided.finished = false;
          startTimer();
        }
        invalidated.forEach((id) => {
          toast(`<b>${PROC_LANDING_MAP[id].title}</b> verification reset — configuration changed.`, 'warn');
        });
        guided.focusKind = 'check';
        guided.focusId = invalidated[0];
      }
      if (landingAllVerified()) scheduleFinish();
      else cancelFinish();
    } else {
      const invalidated = [];
      PROC_AFTER_CHECK_IDS.forEach((id) => {
        if (!guided.verifiedAfter[id]) return;
        if (!procCheckOk('afterLanding', id, state)) {
          guided.verifiedAfter[id] = false;
          delete guided.verifiedAfterSig[id];
          invalidated.push(id);
        }
      });
      if (invalidated.length) {
        guided.afterLandingFinished = false;
        invalidated.forEach((id) => {
          toast(`<b>${PROC_AFTER_MAP[id].title}</b> verification reset — configuration changed.`, 'warn');
        });
        guided.focusKind = 'check';
        guided.focusId = invalidated[0];
      } else if (afterLandingAllVerified()) {
        if (!guided.afterLandingFinished) {
          guided.afterLandingFinished = true;
          pmChecklistCallout('after-landing-complete', 'After-landing checklist complete.', 'checklist');
        }
      } else {
        guided.afterLandingFinished = false;
      }
    }
    renderAll();
  }

  function handleChange() {
    if (ACTIVE.isRnp && !rnpReady(state)) {
      state.nav.verified = false;
      if (!ACTIVE.procedural && guided.mode === 'guided' && guided.phase === 'landing') {
        cancelFinish();
        guided.phase = 'approach';
        closeModal();
        guided.finished = false;
        guided.verified = {};
        guided.verifiedSig = {};
        guided.focusId = 'nav';
        startTimer();
      }
    }
    if (guided.mode === 'free') {
      if (ACTIVE.procedural) syncProceduralFlow(false);
      renderAll();
      return;
    }
    if (ACTIVE.procedural) {
      handleProceduralChange();
      return;
    }
    if (guided.phase === 'approach') {
      const newly = [];
      currentApproachIds().forEach((id) => {
        const ok = CHECKS[id](state);
        if (ok && !guided.done[id]) { guided.done[id] = true; newly.push(id); }
        else if (!ok && guided.done[id]) guided.done[id] = false;
      });
      if (newly.length && approachAllDone()) {
        sound.chime();
        runLandingChecklist();
        return;
      }
      if (guided.done[guided.focusId]) {
        const next = approachNextId();
        if (next) guided.focusId = next;
      }
    } else if (guided.phase === 'landing') {
      const invalidated = [];
      LANDING_IDS.forEach((id) => {
        if (!guided.verified[id]) return;
        if (LANDING_SIG[id](state) !== guided.verifiedSig[id] || !CHECKS[id](state)) {
          guided.verified[id] = false;
          delete guided.verifiedSig[id];
          invalidated.push(id);
        }
      });
      if (invalidated.length) {
        cancelFinish();
        if (guided.finished) {
          guided.finished = false;
          startTimer();
        }
        invalidated.forEach((id) => {
          toast(`<b>${LANDING_MAP[id].title}</b> verification reset — configuration changed.`, 'warn');
        });
        guided.focusId = invalidated[0];
      } else if (guided.verified[guided.focusId]) {
        const next = landingNextId();
        if (next) guided.focusId = next;
      }
      if (landingAllVerified()) scheduleFinish();
      else cancelFinish();
    }
    renderAll();
  }

  function canVerifyIntercept(id) {
    return !ACTIVE.procedural && checklistActionsAllowed() && guided.mode === 'guided' && guided.phase === 'landing' &&
      LANDING_IDS.indexOf(id) !== -1 && !guided.verified[id] && CHECKS[id](state);
  }

  function confirmApproach(id) {
    if (!ACTIVE.procedural || guided.phase !== 'approach' || guided.mode !== 'guided' || guided.done[id]) return;
    if (!checklistActionsAllowed()) return;
    const item = PROC_APPROACH_MAP[id];
    if (!item || item.kind === 'note' || PROC_APPROACH_CHECK_IDS.indexOf(id) === -1) return;
    const next = approachNextId();
    if (id !== next) {
      guided.focusKind = 'check';
      guided.focusId = next || guided.focusId;
      sound.invalid();
      if (next) toast(`Next check: <b>${PROC_APPROACH_MAP[next].title}</b>.`, 'warn');
      renderAll();
      return;
    }
    if (id === 'rwy_autobrake' && ACTIVE.isRnp && !state.nav.verified) { reviewRnp(); return; }
    if (!procCheckOk('approach', id, state)) {
      guided.focusKind = 'check';
      guided.focusId = id;
      sound.invalid();
      toast(`<b>${item.title}</b> is not ready — ${checklistFixText(id)}.`, 'warn');
      renderAll();
      return;
    }
    guided.done[id] = true;
    pmChecklistCallout(`check:approach:${id}`, `${item.label} — checked.`, 'checklist');
    if (approachAllDone()) {
      sound.chime();
      runLandingChecklist();
      return;
    }
    guided.focusKind = 'check';
    guided.focusId = approachNextId() || id;
    sound.click();
    renderAll();
  }

  function verifyProceduralCheck(id) {
    if (guided.mode !== 'guided') return false;
    const stage = guided.phase === 'afterLanding' ? 'afterLanding' : guided.phase === 'landing' ? 'landing' : null;
    if (!stage) return false;
    const ids = procStageCheckIds(stage);
    if (ids.indexOf(id) === -1) return false;
    const item = procStageMap(stage)[id];
    if (!item || item.kind === 'note') return false;
    if (!checklistActionsAllowed()) return false;
    const verified = procStageVerified(stage);
    if (verified[id]) return true;
    const next = stage === 'afterLanding' ? afterLandingNextId() : landingNextId();
    if (id !== next) {
      guided.focusKind = 'check';
      guided.focusId = next || guided.focusId;
      sound.invalid();
      if (next) toast(`Next check: <b>${procStageMap(stage)[next].title}</b>.`, 'warn');
      renderAll();
      return false;
    }
    if (!procCheckOk(stage, id, state)) {
      guided.focusKind = 'check';
      guided.focusId = id;
      sound.invalid();
      toast(`<b>${item.title}</b> is not ready — ${checklistFixText(id)}.`, 'warn');
      renderAll();
      return false;
    }
    verified[id] = true;
    const sig = procStageVerifiedSig(stage);
    if (sig) sig[id] = 'ok';
    pmChecklistCallout(`check:${stage}:${id}`, `${item.label} — checked.`, 'checklist');
    if (stage === 'landing') {
      if (landingAllVerified()) scheduleFinish();
    } else {
      if (afterLandingAllVerified()) {
        if (!guided.afterLandingFinished) {
          guided.afterLandingFinished = true;
          pmChecklistCallout('after-landing-complete', 'After-landing checklist complete.', 'checklist');
        }
      } else {
        guided.afterLandingFinished = false;
      }
    }
    sound.click();
    renderAll();
    return true;
  }

  function tryVerify(id) {
    if (ACTIVE.procedural) return verifyProceduralCheck(id);
    if (guided.mode !== 'guided' || guided.phase !== 'landing') return false;
    const item = LANDING_MAP[id];
    if (!item) return false;
    if (!checklistActionsAllowed()) return false;
    if (guided.verified[id]) {
      guided.focusId = id;
      sound.click();
      renderAll();
      return true;
    }
    if (!CHECKS[id](state)) {
      guided.focusId = id;
      sound.invalid();
      toast(`<b>${item.title}</b> is not ready — ${checklistFixText(id)}.`, 'warn');
      renderAll();
      return false;
    }
    guided.verified[id] = true;
    guided.verifiedSig[id] = LANDING_SIG[id](state);
    const nextAfter = landingNextId();
    if (nextAfter) guided.focusId = nextAfter;
    if (landingAllVerified()) scheduleFinish();
    renderAll();
    return true;
  }

  function runLandingChecklist() {
    if (guided.mode !== 'guided' || guided.phase !== 'approach') return;
    if (ACTIVE.procedural && !checklistActionsAllowed()) return;
    if (!approachAllDone()) return;
    cancelFinish();
    guided.phase = 'landing';
    guided.verified = {};
    guided.verifiedSig = {};
    guided.focusId = 'start';
    guided.focusKind = 'flow';
    guided.finished = false;
    setFlightPhase(FLIGHT_PHASES.LANDING, 'landing-checklist');
    clearToasts();
    sound.toggle();
    if (!ACTIVE.procedural) {
      toast('<b>Landing checklist</b> — verify the four critical items. Click each correct control once.', 'info', 3800);
    } else {
      syncProceduralFlow(false);
      const nextFlow = PROC_FLOW_DEFS.landing.find((def) => !guided.flow.landing[def.id]);
      guided.focusId = nextFlow ? nextFlow.id : (landingNextId() || PROC_LANDING_CHECK_IDS[0]);
      pmChecklistCallout('landing-checklist-start', 'Landing checklist — verify engine start switches, altimeters, speedbrake, gear, flaps.', 'checklist');
    }
    renderAll();
  }

  function completeGuided() {
    if (guided.finished) return;
    if (ACTIVE.procedural && !checklistActionsAllowed()) { cancelFinish(); return; }
    guided.finished = true;
    guided.finishTimer = null;
    pauseTimer();
    sound.chime();
    dom.statTime.textContent = fmtTime(guided.elapsedMs);
    if (ACTIVE.procedural) {
      const flowTotal = PROC_FLOW_DEFS.approach.length + PROC_FLOW_DEFS.landing.length;
      const checkTotal = PROC_APPROACH_CHECK_IDS.length + PROC_LANDING_CHECK_IDS.length;
      dom.statItems.textContent = `${flowTotal} flow · ${checkTotal} check`;
    } else {
      dom.statItems.textContent = '13 / 13';
    }
    dom.statHints.textContent = String(guided.hintCount);
    dom.statConfig.textContent = `F${flapsLabel(state.flaps)} · AB${state.autobrake}`;
    dom.completeFlapText.textContent = `Flaps ${flapsLabel(state.flaps)}`;
    dom.completeTitle.textContent = 'Landing checklist complete';
    if (ACTIVE.procedural) {
      setFlightPhase(FLIGHT_PHASES.LANDING, 'landing-checklist-complete');
      pmChecklistCallout('landing-complete', 'Landing checklist complete.', 'checklist');
    } else {
      setDrawer(false);
    }
    if (ACTIVE.procedural || onFinal()) { renderAll(); return; }
    dom.completeModal.hidden = false;
    renderAll();
    setTimeout(() => { if (!dom.completeModal.hidden) dom.modalAgain.focus(); }, 60);
  }

  function closeModal() {
    dom.completeModal.hidden = true;
  }

  function syncModeButtons() {
    const free = guided.mode === 'free';
    dom.modeGuided.classList.toggle('active', !free);
    dom.modeFree.classList.toggle('active', free);
    dom.modeGuided.setAttribute('aria-selected', String(!free));
    dom.modeFree.setAttribute('aria-selected', String(free));
  }

  function renderSoundBtn() {
    dom.soundBtn.classList.toggle('muted', sound.muted);
    dom.soundBtn.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound');
    dom.soundBtn.title = sound.muted ? 'Sound off' : 'Sound on';
  }

  function renderPauseBtn() {
    if (!dom.pauseBtn) return;
    dom.pauseBtn.classList.toggle('paused', paused);
    dom.pauseBtn.setAttribute('aria-label', paused ? 'Resume simulation' : 'Pause simulation');
    dom.pauseBtn.title = paused ? 'Resume simulation' : 'Pause simulation';
    dom.pauseBtn.setAttribute('aria-pressed', String(paused));
    if (dom.pauseText) dom.pauseText.textContent = paused ? 'Resume' : 'Pause';
    const app = document.getElementById('app');
    if (app) app.classList.toggle('paused', paused);
  }

  function setPaused(next) {
    if (paused === next) return;
    sound.setPaused(next);
    if (next) {
      paused = true;
      pauseTimer();
      if (guided && guided.finishTimer) cancelFinish();
    } else {
      paused = false;
      if (guided && guided.mode === 'guided' && !guided.finished) {
        if (guided.phase === 'landing' && landingAllVerified()) {
          startTimer();
          scheduleFinish();
        } else {
          startTimer();
        }
      }
    }
    renderPauseBtn();
    renderCaption();
    if (ACTIVE && sim) ArrivalRadio.update(ACTIVE, sim);
    sound.click();
  }

  function restoreSimSnapshot(snapshot) {
    if (!snapshot) return;
    Object.keys(sim).forEach((k) => { delete sim[k]; });
    Object.assign(sim, deepCopy(snapshot));
    if (sim.radio) {
      ROUTE_POINTS = ACTIVE.routePoints = ArrivalRadio.points(sim.radio);
      rebuildRouteDom();
    }
    sim.lastFrame = 0;
    sim.lastDisplay = 0;
    radioCallouts.resetApproach();
    pmCallouts.reset('restore');
    syncFlightPhaseFromState('restore');
  }

  function enterFreePlay() {
    if (guided.mode === 'free') return;
    closeModal();
    cancelFinish();
    pauseTimer();
    // Keep ATC, CDU and the aircraft on one timeline during a continuous arrival.
    guided.freeSnapshot = sim.radio ? null : { state: deepCopy(state), sim: deepCopy(sim), paused };
    guided.mode = 'free';
    flightPanelOpen = false;
    clearToasts();
    setDrawer(false);
    syncModeButtons();
    sound.toggle();
    renderAll();
  }

  function enterGuidedMode() {
    if (guided.mode === 'guided') return;
    if (guided.freeSnapshot) {
      const snap = guided.freeSnapshot;
      if (snap.state && snap.sim) {
        state = deepCopy(snap.state);
        restoreSimSnapshot(snap.sim);
        paused = !!snap.paused;
      } else {
        state = snap; // legacy snapshot shape
      }
      guided.freeSnapshot = null;
    }
    guided.mode = 'guided';
    flightPanelOpen = false;
    clearToasts();
    syncModeButtons();
    renderSoundBtn();
    renderPauseBtn();
    if (sim.radio) handleChange();
    else renderAll();
    if (paused) {
      // Preserve the pause state that belonged to the original guided sim state.
    } else if (guided.finished) {
      // Completed run: stay paused until a control changes.
    } else if (guided.phase === 'landing' && landingAllVerified()) {
      startTimer();
      scheduleFinish();
    } else {
      startTimer();
    }
    sound.toggle();
  }

  function windGroundForTrack(trackMagDeg, tasKt) {
    const trueTrack = (trackMagDeg + VAR_DEG) * Math.PI / 180;
    const tE = Math.sin(trueTrack), tN = Math.cos(trueTrack);
    const wind = windVec();
    const alongWind = tE * wind.e + tN * wind.n;
    const w2 = wind.e * wind.e + wind.n * wind.n;
    const gs = alongWind + Math.sqrt(Math.max(0, tasKt * tasKt - w2 + alongWind * alongWind));
    const airE = gs * tE - wind.e, airN = gs * tN - wind.n;
    return { gs, hdg: mod((Math.atan2(airE, airN) * 180 / Math.PI) - VAR_DEG, 360) };
  }

  function shortFinalState() {
    const s = freshState();
    const q = targetQnh();
    s.baro = { capt: q, fo: q, captStd: false, foStd: false, prevCapt: q, prevFo: q };
    if (ACTIVE.hasLoc) {
      s.nav.active = activeFreq();
      s.nav.standby = '113.60';
    } else {
      s.nav.verified = true;
      s.efis.minsActive = true;
      s.efis.minsMode = 'BARO';
      s.efis.minsBaro = ACTIVE.decisionAltFt;
    }
    s.nav.crs = activeCrs();
    s.nav.nav2 = defaultNav2();
    s.nav.source = 'NAV1';
    s.fmcForecast = { isaDevC: null };
    s.autobrake = ACTIVE.plan?.autobrake || '3';
    s.gear = { handle: 'down', position: 'down', transit: null, timer: 0 };
    s.flaps = ACTIVE.plan?.flaps || 30;
    s.flapPos = flapTravelFor(s.flaps);
    s.speedbrake = 'ARMED';
    s.start = { eng1: 'CONT', eng2: 'CONT' };
    s.lights = { left: true, right: true };
    s.transponder = 'TA/RA';
    s.mcp.spd = ACTIVE.plan ? targetSpeedFor(s.flaps) : 151;
    s.mcp.alt = ACTIVE && ACTIVE.missedApproach ? ACTIVE.missedApproach.initialAltFt : 2000;
    s.mcp.at = true;
    const base = {
      atMode: 'MCP SPD', cmdA: true, cmdB: false, cws: false, cwsSide: null,
      app: false, vorloc: false, locCaptured: false, gsCaptured: false,
      ian: false, facCaptured: false, gpCaptured: false,
      altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null, vsArmed: false,
      flareArmed: false, flareEngaged: false, flareEntryVs: 0,
      rolloutArmed: false, rolloutActive: false, secondCoupled: false,
      gaFull: false, gaReducedReached: false, goAroundDual: false, goAroundThreshold: 50, trackHold: null
    };
    if (ACTIVE.isIls) {
      s.mcp.modes = Object.assign(base, {
        rollMode: 'VOR/LOC', rollArmed: null, pitchMode: 'G/S', pitchArmed: null,
        cmdA: true, cmdB: true, locCaptured: true, gsCaptured: true,
        flareArmed: true, rolloutArmed: true, secondCoupled: true
      });
    } else if (ACTIVE.isLoc) {
      s.mcp.modes = Object.assign(base, {
        rollMode: 'VOR/LOC', rollArmed: null, pitchMode: 'V/S', pitchArmed: null,
        locCaptured: true, gsCaptured: false
      });
    } else {
      s.mcp.modes = Object.assign(base, {
        rollMode: 'LNAV', rollArmed: null,
        pitchMode: ACTIVE.rnp === 'LNAV/VNAV' ? 'VNAV PTH' : 'V/S', pitchArmed: null
      });
      if (ACTIVE.rnp === 'LNAV/VNAV') s.mcp.modes.atMode = 'FMC SPD';
    }
    return s;
  }

  function startShortFinal() {
    closeModal();
    cancelFinish();
    clearToasts();
    setDrawer(false);
    const wasPaused = paused;
    if (guided.mode === 'guided') {
      cancelFinish();
      pauseTimer();
      guided.freeSnapshot = { state: deepCopy(state), sim: deepCopy(sim), paused: wasPaused };
    }
    paused = false;
    flightPanelOpen = false;
    guided.mode = 'free';
    state = shortFinalState();
    resetSim();
    if (sim.radio) {
      Object.assign(sim.radio, {stage:'clearance', expected:true, starActive:true, executed:true, approachCleared:true, changed:-10});
      ROUTE_POINTS = ACTIVE.routePoints = ArrivalRadio.points(sim.radio);
      rebuildRouteDom();
    }
    clearManualInput();
    const alongNm = -2.0; // 2 NM before the displaced threshold
    const pos = RUNWAY.fromRunway(alongNm, 0);
    const path = RUNWAY.pathAltFt(alongNm);
    const alt = ACTIVE.isIls ? path : trueAtQnh(path);
    const ias = state.mcp.spd;
    const tas = ias * (1 + alt * 0.0000151);
    const tri = windGroundForTrack(activeCrs(), tas);
    const vs = -tri.gs * 5.307 * (ACTIVE.isIls ? 1 : temperatureRatio());
    sim.x = pos.x; sim.y = pos.y; sim.alt = alt;
    sim.ias = ias; sim.tas = tas; sim.gs = tri.gs; sim.track = activeCrs();
    sim.hdg = tri.hdg; sim.roll = 0; sim.vs = vs;
    sim.pitch = clamp(gammaFor(vs, tri.gs) + aoaFor(ias), -15, 30);
    sim.iasRate = 0;
    sim.fmcSpeed = ias;
    sim.activeWp = ROUTE_POINTS.length - 1;
    sim.prevWpDist = null;
    sim.shortFinalMode = true;
    sim.baroFinal = ACTIVE.rnp === 'LNAV/VNAV';
    sim.phase = 'air';
    sim.onGround = false;
    sim.touchdown = null;
    sim.taxi = null;
    sim.overrun = false;
    sim.spoilersDeployed = false;
    sim.flareUsed = false;
    sim.flarePitch = 0;
    sim.groundSpeed = 0;
    state.mcp.hdg = Math.round(tri.hdg);
    if (state.mcp.modes.pitchMode === 'V/S') state.mcp.vs = roundVs(vs);
    sim.n1 = clamp(requiredN1(ias, vs, alt), APPROACH_IDLE_N1, 95);
    sim.manualN1 = sim.n1;
    const md = state.mcp.modes;
    sim.modeSig = { at: md.atMode, roll: md.rollMode, pitch: md.pitchMode, ap: 'CMD' };
    sim.modeTimes = { at: -99, roll: -99, pitch: -99, ap: -99 };
    updateIlsGeometry();
    updateRouteProgress();
    updateVnavPath();
    updateAltitudeAlert();
    radioCallouts.resetApproach();
    pmCallouts.reset('short-final');
    syncFlightPhaseFromState('short-final');
    syncModeButtons();
    renderSoundBtn();
    renderPauseBtn();
    renderAll();
    drawOutside();
    sound.toggle();
  }

  function configureRandomStart() {
    const st = ACTIVE.start;
    const q = targetQnh();
    const std = !!ACTIVE.baroStd;
    if (!std) state.baro = { capt: q, fo: q, captStd: false, foStd: false, prevCapt: q, prevFo: q };
    if (ACTIVE.isRnp) {
      state.nav.active = '113.60';
      state.nav.standby = '109.75';
    } else {
      state.nav.active = activeFreq();
      state.nav.standby = '113.60';
    }
    state.nav.crs = activeCrs();
    state.nav.nav2 = defaultNav2();
    state.nav.source = 'NAV1';
    const low = st.altFt <= 3500;
    if (!low) { state.flaps = 0; state.flapPos = 0; }
    const first = ROUTE_POINTS[0], next = ROUTE_POINTS[1] || first;
    const ias = st.ias;
    const tas = ias * (1 + first.altFt * 0.0000151);
    const track = st.track != null ? st.track : (next.courseMag || activeCrs());
    const tri = windGroundForTrack(track, tas);
    const legNm = Math.max(0.1, next.distNm || Math.hypot(next.pos.x - first.pos.x, next.pos.y - first.pos.y));
    const gradient = (next.altFt - first.altFt) / legNm;
    let vs = Math.abs(gradient) < 15 ? 0 : gradient * tri.gs / 60;
    vs = clamp(roundTo(vs, 10), -2000, 1200);
    state.mcp.spd = Math.round(ias);
    state.mcp.hdg = Math.round(tri.hdg);
    state.mcp.alt = st.mcpAlt;
    state.mcp.vs = roundVs(vs);
    state.mcp.modes = {
      atMode: 'FMC SPD', rollMode: 'LNAV', rollArmed: null,
      pitchMode: 'VNAV PTH', pitchArmed: null,
      cmdA: true, cmdB: false, cws: false, cwsSide: null,
      app: false, vorloc: false, locCaptured: false, gsCaptured: false,
      ian: false, facCaptured: false, gpCaptured: false,
      altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null, vsArmed: false,
      flareArmed: false, flareEngaged: false, flareEntryVs: 0,
      rolloutArmed: false, rolloutActive: false, secondCoupled: false,
      gaFull: false, gaReducedReached: false, goAroundDual: false, goAroundThreshold: 50, trackHold: null
    };
    sim.x = first.pos.x; sim.y = first.pos.y;
    sim.alt = first.altFt;
    sim.ias = ias; sim.iasRate = 0;
    sim.tas = tas; sim.gs = tri.gs;
    sim.track = track; sim.hdg = tri.hdg;
    sim.roll = 0; sim.cmdBank = 0;
    sim.vs = vs; sim.cmdVs = vs;
    sim.pitch = clamp(gammaFor(vs, tri.gs) + aoaFor(ias), -15, 30);
    sim.fmcSpeed = ias;
    sim.n1 = clamp(requiredN1(ias, vs, first.altFt), FLIGHT_IDLE_N1, 95);
    sim.manualN1 = sim.n1;
    sim.activeWp = 1;
    sim.prevWpDist = null; sim.wpApproaching = false;
    sim.modeSig = { at: 'FMC SPD', roll: 'LNAV', pitch: 'VNAV PTH', ap: 'CMD' };
    sim.modeTimes = { at: -99, roll: -99, pitch: -99, ap: -99 };
    sim.shortFinalMode = false;
    sim.vnavAltHintUntil = 0;
    // Keep the scenario start snapshot consistent with the simulated launch state.
    st.hdg = tri.hdg; st.track = track; st.tas = tas; st.gs = tri.gs;
    st.vs = vs; st.pitch = sim.pitch; st.n1 = sim.n1;
    updateIlsGeometry();
    updateRouteProgress();
    updateVnavPath();
    updateAltitudeAlert();
  }

  function startRandomApproach() {
    closeModal();
    const prevKey = ACTIVE ? `${ACTIVE.runwayId}-${ACTIVE.variant}` : null;
    const priorWx = ACTIVE ? ACTIVE.weather : null;
    const p = EHEHApproaches.pickRandomScenario(prevKey, priorWx);
    installScenario(p);
    resetRun(true);
    sound.toggle();
    resizeCockpit();
  }

  function resetRun(silent = false, options = {}) {
    const wasPaused = paused;
    if (guided) cancelFinish();
    Object.keys(startTimers).forEach((k) => {
      if (startTimers[k]) clearTimeout(startTimers[k]);
      startTimers[k] = null;
    });
    const randomReady = !!(ACTIVE && ACTIVE.random);
    paused = options.preservePause ? wasPaused : randomReady;
    flightPanelOpen = false;
    closeModal();
    setDrawer(false);
    clearToasts();
    state = freshState();
    guided = newGuided();
    resetSim();
    clearManualInput();
    if (sim.radio) {
      ROUTE_POINTS = ACTIVE.routePoints = ArrivalRadio.points(sim.radio);
      rebuildRouteDom();
      state.efis.range = 40;
      state.mcp.spd = ACTIVE.start.ias;
      state.flaps = state.flapPos = 0;
      Object.assign(state.mcp.modes, {rollMode:'LNAV', pitchMode:'ALT HOLD',
        altHoldAlt:sim.alt, altHoldMCP:state.mcp.alt});
      sim.n1 = sim.manualN1 = requiredN1(sim.ias, 0, sim.alt);
      sim.fmcSpeed = sim.ias;
      updateIlsGeometry();
      updateRouteProgress();
      updateVnavPath();
    }
    if (randomReady) {
      configureRandomStart();
      if (ACTIVE.procedural) {
        syncProceduralFlow(false);
        PROC_APPROACH_CHECK_IDS.forEach((id) => { if (procCheckOk('approach', id, state)) guided.done[id] = true; });
      } else {
        APPROACH_IDS.forEach((id) => { if (CHECKS[id](state)) guided.done[id] = true; });
      }
      guided.focusId = approachNextId() || guided.focusId;
      resetTimer();
    } else if (!ACTIVE.procedural && CHECKS.transponder(state)) {
      // TA/RA is selected before takeoff and remains selected for the flight, so
      // the approach checklist starts with the transponder item already verified.
      guided.done.transponder = true;
    }
    if (ACTIVE.procedural) {
      syncProceduralFlow(false);
      guided.flowInitialized = true;
    }
    radioCallouts.resetApproach();
    pmCallouts.reset('reset');
    syncFlightPhaseFromState('reset');
    syncModeButtons();
    renderSoundBtn();
    sound.setPaused(paused);
    renderPauseBtn();
    if (!randomReady) startTimer();
    renderAll();
    if (randomReady) resizeCockpit();
    if (!silent) sound.toggle();
  }

  function restartCurrentRun(silent = false) {
    resetRun(silent, { preservePause: !!ACTIVE.arrivalConfig });
  }

  /* ------------------------------------------------------------------------
     Approach chooser, practice plate and practice decision point
     ------------------------------------------------------------------------ */
  let draftApproach = null;
  let liveWeatherRequest = 0;
  let liveWeatherLoading = false;
  let liveWeatherError = '';
  let lastNonLiveWeather = 'random';
  let dialogState = null;
  let approachChartWidth = 0;
  let approachChartRaf = 0;

  function renderApproachChrome() {
    if (!ACTIVE) return;
    const arrivalDefault = !LEGACY_START;
    const setupPending = arrivalDefault && !sim.radio;
    dom.landBtn.title = ACTIVE.procedural || ACTIVE.isIls ? 'Call landing (L)' : 'Call landing and arm visual assist (L)';
    document.getElementById('scenarioVref').textContent = setupPending ? 'VREF —' : `VREF ${ACTIVE.plan?.vref ?? 146} kt`;
    document.getElementById('eisGrossWeight').textContent = `${(aircraftWeightKg() / 1000).toFixed(1)} t`;
    const cur = document.getElementById('approachCurrent');
    const badge = document.getElementById('weatherBadge');
    const modeLabel = document.getElementById('approachModeLabel');
    if (modeLabel) modeLabel.textContent = arrivalDefault ? 'FLIGHT' : (sim.radio ? (sim.radio.executed ? 'APPROACH' : 'ARRIVAL') : 'APPROACH');
    const label = setupPending ? 'Flight setup' : ACTIVE.title;
    if (cur) cur.textContent = setupPending ? (mobileLayout.matches ? label : `${label} · new arrival`) : (mobileLayout.matches ? label : `EHEH · ${label}`);
    if (badge) { badge.textContent = setupPending ? '' : ACTIVE.weather.label; badge.title = setupPending ? '' : ACTIVE.weather.label; }
    const title = document.getElementById('scenarioTitle');
    if (title) title.textContent = setupPending ? 'EHEH · Arrival setup' : sim.radio ? 'RYANAIR 4821' : `EHEH · ${label}`;
    document.getElementById('scenarioTag').textContent = sim.radio ? 'FLIGHT' : 'SCENARIO';
    const qnh = document.getElementById('scenarioQnh');
    if (qnh) qnh.textContent = setupPending ? 'QNH —' : `QNH ${targetQnh()} hPa`;
    if (dom.hudDme) {
      const isRnp = ACTIVE.isRnp;
      if (dom.hudDmeLabel) dom.hudDmeLabel.textContent = setupPending ? 'DME' : (isRnp ? 'GNSS' : 'DME');
      if (dom.hudDmeUnit) dom.hudDmeUnit.textContent = setupPending ? '—' : (isRnp ? 'THR' : activeIdent());
      if (setupPending && dom.hudDmeValue) dom.hudDmeValue.textContent = '—';
      dom.hudDme.setAttribute('aria-label', setupPending ? 'Arrival setup' : (isRnp ? 'GNSS distance to runway threshold' : `DME distance to ${activeIdent()}`));
    }
    const entry = document.getElementById('approachEntry');
    if (entry) {
      let entryText;
      if (setupPending) entryText = '';
      else if (sim.missed) entryText = 'Missed approach';
      else if (sim.shortFinalMode) entryText = 'Short final';
      else if (sim.radio) entryText = ACTIVE.transitionName;
      else if (ACTIVE.legacy) entryText = 'IPTAS 2F · EH594';
      else {
        const fixName = ROUTE_POINTS[0] ? ROUTE_POINTS[0].name : 'start';
        const clean = ACTIVE.transitionName.replace(/^Overhead /, '').replace(' via ', '/');
        entryText = clean.includes(fixName) ? clean : `${clean} · ${fixName}`;
      }
      entry.textContent = entryText;
      entry.title = entryText;
    }
    const approachBtn = document.getElementById('approachBtn');
    if (approachBtn) {
      const action = arrivalDefault ? (setupPending ? 'Flight setup' : 'Flight setup — new arrival') : 'Choose an approach';
      approachBtn.title = action;
      approachBtn.setAttribute('aria-label', action);
    }
  }

  function openTrainerDialog(dialog) {
    if (!dialog || dialog.open) return;
    dialogState = { dialog, focus: document.activeElement };
    dialog.showModal();
  }

  function restoreDialogState(dialog) {
    if (!dialogState || dialogState.dialog !== dialog) return;
    const st = dialogState;
    dialogState = null;
    if (st.focus && st.focus.isConnected) {
      try { st.focus.focus({ preventScroll: true }); } catch (err) { st.focus.focus(); }
    }
  }

  function unloadPlateLive() {
    const slot = document.getElementById('plateLiveSlot');
    if (slot) { slot.hidden = true; slot.innerHTML = ''; }
    const btn = document.querySelector('#plateContent [data-live-pdf]');
    if (btn) btn.textContent = 'View PDF';
  }

  function closeTrainerDialog(dialog) {
    if (dialog && dialog.id === 'plateDialog') unloadPlateLive();
    if (dialog && dialog.id === 'approachDialog') {
      liveWeatherRequest++;
      liveWeatherLoading = false;
      liveWeatherError = '';
    }
    if (dialog && dialog.open) dialog.close();
    restoreDialogState(dialog);
  }

  function setupDialog(dialog) {
    if (!dialog) return;
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeTrainerDialog(dialog);
    });
    dialog.addEventListener('close', () => {
      restoreDialogState(dialog);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) closeTrainerDialog(dialog);
      const closer = e.target.closest && e.target.closest('[data-close]');
      if (closer && closer.dataset.close === dialog.id) closeTrainerDialog(dialog);
    });
  }

  function renderApproachLegsPreview(p) {
    const host = document.getElementById('approachLegs');
    if (!host) return;
    const measured = Math.round(host.clientWidth);
    const width = measured > 0 ? measured : Math.max(240, Math.min(1000, Math.round(window.innerWidth - 48)));
    const layout = width < 620 ? 'compact' : 'wide';
    host.dataset.chartLayout = layout;
    approachChartWidth = width;
    host.innerHTML = `<div class="legs-head"><h3>Route &amp; chart altitude restrictions</h3><span class="legs-legend"><b class="legs-start">${p.startMode === 'short' ? 'Short final start 2 NM' : 'Full procedure start'}</b> · North-up route chart · ≥ at/above · ≤ at/below · = at · — no published restriction · vectors are simulator joins</span></div>` +
      `<div class="legs-chart-scroll">${EHEHApproaches.renderRoutePreview(p.runway, p.variant, p.transition, { width, layout })}</div>`;
  }

  function syncApproachChartLayout() {
    const dlg = document.getElementById('approachDialog');
    if (!dlg || !dlg.open || !draftApproach) return;
    const host = document.getElementById('approachLegs');
    if (!host) return;
    const width = Math.round(host.clientWidth);
    if (!width) return;
    const layout = width < 620 ? 'compact' : 'wide';
    if (width === approachChartWidth && host.dataset.chartLayout === layout) return;
    renderApproachLegsPreview(draftApproach);
  }

  function liveObsText(w) {
    if (!w || typeof w.observedAt !== 'string') return '';
    const m = /T(\d{2}:\d{2})/.exec(w.observedAt);
    return m ? `${m[1]} UTC` : '';
  }

  function liveMetaText(w) {
    const obs = liveObsText(w);
    const note = w.ceilingNote || 'ceiling estimated';
    return `Live EHEH · Open-Meteo${obs ? ' · obs ' + obs : ''} · ${note}`;
  }

  function updateWeatherControls() {
    const sel = document.getElementById('selWeather');
    const btn = document.getElementById('rerollWeather');
    const note = document.getElementById('weatherNote');
    const mode = sel ? sel.value : 'random';
    if (btn) btn.textContent = mode === 'live' ? '↻ Refresh live weather' : '↻ New weather';
    if (!note) return;
    if (liveWeatherError) {
      note.textContent = (mode === 'live' ? 'Live EHEH weather refresh failed' : 'Previous simulated weather retained · live weather unavailable') + ' · ' + liveWeatherError;
      return;
    }
    if (mode === 'live') {
      if (liveWeatherLoading) { note.textContent = 'Fetching live EHEH weather from Open-Meteo…'; return; }
      const wx = draftApproach && draftApproach.weather;
      if (wx && wx.source === 'live') {
        const obs = liveObsText(wx);
        note.textContent = `Live EHEH weather · Open-Meteo${obs ? ' · obs ' + obs : ''} · ceiling estimated · visibility in km, not RVR`;
      } else {
        note.textContent = 'Live EHEH weather (online) · visibility in km, not RVR';
      }
      return;
    }
    note.textContent = 'Simulated surface conditions · visibility in km, not RVR · optional live EHEH weather uses Open-Meteo (online)';
  }

  function renderLiveWeatherLoading() {
    const prev = document.getElementById('weatherPreview');
    if (prev) prev.innerHTML = '<span class="weather-loading">Loading live EHEH weather from Open-Meteo…</span>';
    const start = document.getElementById('startApproach');
    if (start) start.disabled = true;
    updateWeatherControls();
  }

  function draftWeatherPreview(p) {
    renderApproachLegsPreview(p);
    const w = p.weather;
    const liveWx = w.source === 'live';
    const transition = EHEHApproaches.transitionsFor(p.runway, p.variant).find((t) => t.id === p.transition);
    const first = p.startMode === 'full' && transition && transition.points[0]
      ? transition.points[0][0] : '2 NM final';
    const v = EHEHApproaches.normalizeVariant(p.variant);
    const guidance = v.hasGs
      ? 'ILS supports APP, dual CMD and FLARE. Use LNAV and VNAV for the arrival. Set 2,000 ft on the MCP and arm APP before the intermediate fix.'
      : v.hasLoc
        ? 'LOC only. Use VOR/LOC for lateral guidance. VNAV PTH follows the final step path; select MDA on the MCP to level there, or use V/S.'
        : v.id === 'LNAV'
          ? 'Use GNSS LNAV for lateral guidance. VNAV PTH follows the final path; select MDA on the MCP to level there, or use V/S.'
          : 'Trainer setup · LNAV and VNAV PTH for the 3° final. Select 300 ft for final descent, then reset 2,000 ft once established below 1,700 ft. Short final starts with 2,000 ft set.';
    const prev = document.getElementById('weatherPreview');
    if (prev) prev.innerHTML =
      `QNH <b>${w.qnh} hPa</b> · wind <b>${String(w.windDir).padStart(3,'0')}°/${w.windSpd} kt MAG</b> · headwind <b>${w.headwindKt} kt</b> · crosswind <b>${Math.abs(w.crosswindKt)} kt ${w.crosswindKt >= 0 ? 'R' : 'L'}</b><br>` +
      `Ceiling <b>${liveWx ? `~${w.ceilingFt} ft AGL (estimated)` : `${w.ceilingFt} ft AGL`}</b> · visibility <b>${w.visKm} km</b> · start fix <b>${first}</b> · course/navaid <b>${String(EHEHApproaches.RUNWAYS[p.runway].crs).padStart(3,'0') + '° / ' + (v.kind === 'RNP' ? 'GNSS' : EHEHApproaches.RUNWAYS[p.runway].loc + ' 109.75')}</b>`;
    const cap = document.getElementById('approachCapabilities');
    const cold = v.id === 'RNP' && w.tempC < -20;
    document.getElementById('navDrill').hidden = v.kind !== 'RNP';
    document.getElementById('startApproach').disabled = cold || liveWeatherLoading;
    cap.classList.toggle('caution', cold);
    cap.textContent = cold ? 'Baro-VNAV unavailable below the chart limit of −20°C. Change the weather or select a different exercise.' :
      guidance + (v.kind === 'RNP' ? ` · Practice BARO ${v.id === 'RNP' ? 'DA' : 'MDA'} ${EHEHApproaches.decisionAlt(p.runway, p.variant)} ft` : '');
    if (prev) prev.innerHTML += ` · OAT <b>${w.tempC}°C</b>` +
      (w.gustKt > w.windSpd ? ` · gusts <b>${w.gustKt} kt</b>` : '');
    if (prev && liveWx) prev.innerHTML += `<br><span class="weather-live-meta">${liveMetaText(w)}</span>`;
    if (prev && liveWeatherError) prev.innerHTML += `<div class="weather-error" role="alert">Live weather error: ${liveWeatherError} Previous weather retained.</div>`;
    updateWeatherControls();
  }

  function populateTransitions(selectedId) {
    const sel = document.getElementById('selTransition');
    if (!sel || !draftApproach) return;
    const list = EHEHApproaches.transitionsFor(draftApproach.runway, draftApproach.variant);
    sel.innerHTML = list.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
    if (selectedId && list.some((t) => t.id === selectedId)) sel.value = selectedId;
    else sel.value = list[0].id;
    draftApproach.transition = sel.value;
  }

  function openApproachDialog() {
    const dlg = document.getElementById('approachDialog');
    if (!dlg) return;
    liveWeatherRequest++;
    liveWeatherLoading = false;
    liveWeatherError = '';
    lastNonLiveWeather = 'random';
    document.getElementById('selWeather').value = 'random';
    document.getElementById('selNavFault').value = '';
    draftApproach = {
      runway: ACTIVE.runwayId,
      variant: ACTIVE.variantDef.id,
      transition: ACTIVE.transitionId,
      startMode: ACTIVE.legacy ? 'full' : (ACTIVE.startMode || 'full'),
      weather: EHEHApproaches.generateWeather(ACTIVE.runwayId, ACTIVE.variantDef.id)
    };
    const rw = document.getElementById('selRunway');
    const va = document.getElementById('selVariant');
    const st = document.getElementById('selStart');
    if (rw) rw.value = draftApproach.runway;
    if (va) va.innerHTML = EHEHApproaches.variantList().map((v) => `<option value="${v.id}">${v.label}</option>`).join('');
    if (va) va.value = draftApproach.variant;
    if (st) st.value = draftApproach.startMode;
    populateTransitions(draftApproach.transition);
    openTrainerDialog(dlg);
    draftWeatherPreview(draftApproach);
  }

  function rerollDraftWeather() {
    if (!draftApproach) return;
    const sel = document.getElementById('selWeather');
    const preset = sel ? sel.value : 'random';
    if (preset === 'live') {
      if (liveWeatherLoading) { renderLiveWeatherLoading(); return; }
      if (draftApproach.weather && draftApproach.weather.source === 'live') {
        draftApproach.weather = EHEHWeather.withRunway(draftApproach.weather, draftApproach.runway);
        draftWeatherPreview(draftApproach);
      }
      return;
    }
    liveWeatherError = '';
    draftApproach.weather = EHEHApproaches.exerciseWeather(draftApproach.runway, draftApproach.variant, preset, draftApproach.weather);
    draftWeatherPreview(draftApproach);
  }

  async function loadLiveWeather() {
    if (!draftApproach) return;
    const requestId = ++liveWeatherRequest;
    liveWeatherLoading = true;
    liveWeatherError = '';
    renderLiveWeatherLoading();
    let weather;
    try {
      weather = await EHEHWeather.fetchLiveWeather(draftApproach.runway, { timeoutMs: 10000 });
    } catch (err) {
      if (requestId !== liveWeatherRequest || !draftApproach) return;
      liveWeatherLoading = false;
      liveWeatherError = err && typeof err.message === 'string' ? err.message : 'Live weather unavailable. Check connection and try again.';
      const hadLive = draftApproach.weather && draftApproach.weather.source === 'live';
      const sel = document.getElementById('selWeather');
      if (!hadLive && sel && sel.value === 'live') sel.value = lastNonLiveWeather || 'random';
      draftWeatherPreview(draftApproach);
      return;
    }
    if (requestId !== liveWeatherRequest || !draftApproach) return;
    liveWeatherLoading = false;
    liveWeatherError = '';
    draftApproach.weather = EHEHWeather.withRunway(weather, draftApproach.runway);
    draftWeatherPreview(draftApproach);
  }

  function openPlateDialog() {
    const dlg = document.getElementById('plateDialog');
    const content = document.getElementById('plateContent');
    if (!dlg || !content) return;
    content.innerHTML = EHEHApproaches.renderPlate(sim.radio ? EHEHApproaches.buildScenario({
      runway: ACTIVE.runwayId, variant: ACTIVE.variant, transition: ACTIVE.transitionId, weather: ACTIVE.weather
    }) : ACTIVE);
    const h = document.getElementById('plateTitle');
    if (h) h.textContent = ACTIVE.title;
    openTrainerDialog(dlg);
  }

  function reviewRnp() {
    if (!ACTIVE.isRnp) return;
    const a = ACTIVE;
    const e = state.efis;
    const mins = e.minsActive ? `${e.minsMode} ${selectedMinimum()} ft` : 'MINS unset';
    const ok = rnpReady(state);
    const baro = a.rnp === 'LNAV/VNAV';
    const navOk = a.gpsUpdate && state.nav.anpNm <= a.rnpNm;
    document.getElementById('rnpReview').innerHTML = `
      <p><strong>${a.title} · ${a.transitionName}</strong> · AIRAC 13/2026</p>
      <p>${ROUTE_POINTS.map(q => q.name).join(' → ')}</p>
      <div class="decision-checks">
        <span>FAF <strong>${a.faf} · 2,000 ft</strong> · ${pad(a.crs, 3)}° MAG · 5.9 NM to THR<br>
          Final modes <strong>LNAV · ${baro ? 'VNAV PTH' : 'V/S'}</strong> · ${baro ? '3° Baro-VNAV' : 'Monitor descent profile to MDA'}</span>
        <span class="${navOk ? 'ok' : 'bad'}">GPS UPDATE ${a.gpsUpdate ? 'ON' : 'OFF'} · ANP ${state.nav.anpNm.toFixed(2)} NM / RNP ${a.rnpNm} NM</span>
        <span class="${CHECKS.baro(state) ? 'ok' : 'bad'}">Local QNH ${targetQnh()} hPa · CAPT/F/O ${state.baro.captStd ? 'STD' : state.baro.capt}
          ${baro ? `<br>OAT ${a.weather.tempC}°C · chart minimum ${a.minTempC}°C` : ''}</span>
        <span class="${e.minsMode === 'BARO' && e.minsActive && minsMatchesDecision(selectedMinimum(), a) ? 'ok' : 'bad'}">Practice ${a.decisionLabel} · chart ${a.decisionAltFt} ft · set BARO ${a.decisionLabel === 'DA' ? Math.ceil(a.decisionAltFt / 10) * 10 : a.decisionAltFt} ft on MINS<br>Selected · ${mins}</span>
      </div>
      <p>${a.missed}</p>
      <p>${ok ? 'Confirm the loaded procedure, constraints, guidance and missed approach against the plate.' : 'Resolve the amber items before verification. An accuracy alert requires discontinuing this drill.'}</p>`;
    document.getElementById('verifyRnp').disabled = !ok || sim.missed;
    openTrainerDialog(document.getElementById('rnpDialog'));
  }

  function onFinal() {
    if (sim.radio && (!sim.radio.executed || sim.activeWp <= sim.radio.entryIndex)) return false;
    return sim.phase === 'air' && !sim.missed && (sim.shortFinalMode ||
      (sim.ilsAlong <= 5.9 && sim.ilsAlong >= -0.5 &&
       (ROUTE_POINTS[sim.activeWp]?.runway || Math.abs(sim.runwayCrossNm) <= 0.45)));
  }

  // Exercise checks only. Transmission of threshold lights is a proxy for
  // visibility. It cannot tell what the pilot actually identified.
  function landingChecks() {
    const a = ACTIVE;
    const md = state.mcp.modes;
    const issues = [];
    const optics = Runway.weatherOptics(a.weather, runwayRa(), Math.hypot(sim.x, sim.y) * 1852, { light: true });
    if (sim.faultAt != null) issues.push('UNABLE RNP');
    if (ACTIVE.procedural && !sim.radio?.cleared) issues.push('landing clearance not acknowledged');
    if (ACTIVE.procedural && guided.mode === 'guided' && !sim.shortFinalMode && !guided.finished) issues.push('checklist incomplete');
    if (!CHECKS.baro(state)) issues.push('check QNH');
    if (optics.trans < 0.04 || runwayRa() > a.weather.ceilingFt + 20) issues.push('threshold obscured');
    if (!CHECKS.gear(state)) issues.push('gear unsafe');
    if (!landingFlapsSet()) issues.push('flaps not set');
    if (a.hasLoc ? Math.abs(sim.locDots) > 1 : Math.abs(sim.runwayCrossNm) > 0.15) issues.push('off course');
    const manualFlight = !!a.procedural && !md.cmdA && !md.cmdB && !md.cws;
    if (a.isIls && !a.procedural && (!md.gsCaptured || !md.locCaptured || (!isDualCmd(md) && !cat1AssistEligible(md)))) {
      issues.push('no dual ILS');
    }
    if (a.isIls && Math.abs(sim.gsDots) > 1) issues.push('off glide slope');
    const ianGuidance = isIanApproach(md) && md.facCaptured && md.gpCaptured;
    if (a.isLoc && !manualFlight && !md.locCaptured && !ianGuidance) issues.push('check LOC');
    if (a.procedural && a.hasLoc && !ilsSignalValid() && !ianGuidance) issues.push('check NAV frequency');
    if (a.isRnp && !state.nav.verified) issues.push('RNP unverified');
    if (a.isRnp && (!state.efis.minsActive || state.efis.minsMode !== 'BARO' ||
        !minsMatchesDecision(selectedMinimum(), a))) issues.push('check BARO MINS');
    if (a.isRnp && !manualFlight && !ianGuidance && (md.rollMode !== 'LNAV' ||
        md.pitchMode !== (a.rnp === 'LNAV/VNAV' ? 'VNAV PTH' : 'V/S'))) issues.push('check modes');
    if (a.rnp === 'LNAV/VNAV' && Math.abs(indicatedAltFt() - sim.ilsPathAlt) > 75) issues.push('vertical deviation');
    const ref = vrefFor(state.flaps);
    // Keep the normal gate, allowing a wind-corrected landing target above VREF + 15.
    const speedLimit = ACTIVE.plan && landingFlapsSet() ? Math.max(ref + 15, targetSpeedFor(state.flaps) + 5) : ref + 15;
    if (sim.ias < ref || sim.ias > speedLimit || sim.vs < -1000) issues.push('unstable energy');
    return issues;
  }

  function sampleDecision() {
    return {
      t: sim.t, alt: Math.round(indicatedAltFt()), ra: Math.round(runwayRa()),
      label: `${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft`, issues: landingChecks()
    };
  }

  function gradeDecision(choice) {
    const d = sim.decision;
    const ga = choice === 'GA';
    // A timely, valid landing decision can be followed by a balked
    // landing. Preserve the first assessment instead of penalising the GA.
    const balked = ga && d.choice === 'LAND' && d.acceptable && !d.late;
    const call = ga ? sim.t : sim.landCall?.t;
    const limit = sim.faultAt ?? d.t;
    const delay = call == null ? null : call - limit;
    // Allow time to recognise a newly injected fault, never additional
    // time below the exercise reference. This window is a trainer setting.
    const faultWindow = sim.faultAt == null ? 0 : 3;
    const late = !balked && delay != null && (delay > faultWindow || call > d.t);
    d.choice = choice;
    d.delay = delay;
    d.late = late;
    d.issues = [...new Set([...d.issues, ...(!ga && sim.landCall ? sim.landCall.issues : [])])];
    const decisionOk = ga || !d.issues.length;
    // Timing and decision/execution are separate grades. A late action is
    // never reported as an unqualified OK.
    d.timing = delay == null ? 'no call' : late ? `late +${Math.max(0.1, delay).toFixed(1)}s` : 'on time';
    d.timingOk = d.timing === 'on time';
    d.decisionOk = decisionOk;
    d.acceptable = decisionOk && !late && (choice !== 'Continue' || !ACTIVE.procedural);
    const timing = d.timing;
    const result = ga ? (late ? 'GA ' + timing : 'GA OK') : decisionOk ? choice + ' OK' : choice + ' unsafe';
    d.summary = ACTIVE.procedural && choice === 'Continue' ? 'No decision call' : balked ? 'GA · after timely LAND' : ga && late
      ? `GA ${timing} · decision ok`
      : `${result} · ${timing}`;
    const altitude = ga ? Math.round(indicatedAltFt()) : sim.landCall?.alt;
    d.detail = `${d.label} · ${d.summary}`;
    if (altitude != null) d.detail += ` · ${choice} at ${altitude} ft`;
    if (sim.faultAt != null) d.detail += ' · timing from ANP alert';
    if (d.issues.length) d.detail += ' · ' + d.issues.join(', ');
    const samples = sim.gates.map(g => `${g.gate} RA · ${g.ias} kt · ${g.vs} fpm · ${g.modes} · XTK ${Math.abs(g.xtk).toFixed(2)} NM · ${g.gear ? 'gear down' : 'gear unsafe'} · F${g.flaps}${g.qnh ? '' : ' · CHECK QNH'}`);
    d.review = [d.detail, ...samples].join('\n');
  }

  function callLand() {
    if (paused || !onFinal() || sim.landCall) return;
    sim.landCall = sampleDecision();
    if (sim.decision) gradeDecision('LAND');
    renderAll();
  }

  // Simulator MCP preset. Retain the engine, flap and aircraft response
  // times. The pilot controls the gear and can intervene on the MCP.
  function flyMissed() {
    if (paused) return;
    const m = state.mcp;
    const mdNow = m.modes;
    if (!sim.missed) m.spdIntv = false;
    if (sim.missed && sim.phase === 'air') {
      // Second TO/GA push during go-around: advance to full go-around N1
      // after the A/T has reached the reduced go-around setting.
      if (mdNow.pitchMode !== 'TO/GA' || mdNow.atMode !== 'TO/GA') return;
      if (!mdNow.gaReducedReached) {
        toast('<b>TO/GA</b> — allow thrust to reach reduced go-around N1 before the second push.', 'warn', 2600);
        return;
      }
      if (!mdNow.gaFull) {
        mdNow.gaFull = true;
        toast('<b>TO/GA</b> — full go-around N1.', 'info', 2200);
        renderAll();
      }
      return;
    }
    if (!onFinal()) return;
    if (!sim.decision) sim.decision = sampleDecision();
    gradeDecision('GA');
    const ra = runwayRa();
    const oldMd = mdNow;
    const dualGoAround = ACTIVE.hasGs && !isIanApproach(oldMd) && isDualCmd(oldMd) &&
      (oldMd.flareArmed || oldMd.flareEngaged || (oldMd.locCaptured && oldMd.gsCaptured));
    const threshold = dualGoAround ? 400 : 50;
    const configureGoAroundRoll = (md) => {
      md.trackHold = sim.track;
      md.goAroundDual = dualGoAround;
      md.goAroundThreshold = threshold;
      md.rolloutArmed = false; md.rolloutActive = false; md.secondCoupled = false;
      md.ian = false; md.facCaptured = false; md.gpCaptured = false; md.facArmed = false; md.gpArmed = false;
      if (sim.faultAt != null) {
        // UNABLE RNP: LNAV is unavailable; fall back to HDG SEL.
        md.rollMode = 'HDG SEL';
        md.rollArmed = null;
        return;
      }
      if (hasMissedApproach()) {
        if (ra > threshold) { md.rollMode = 'LNAV'; md.rollArmed = null; }
        else { md.rollMode = 'TRACK HOLD'; md.rollArmed = 'LNAV'; }
      } else {
        md.rollMode = 'TRACK HOLD';
        md.rollArmed = null;
      }
    };
    if (ACTIVE.procedural) {
      // Modeled go-around: TO/GA thrust and pitch guidance engage; roll holds
      // ground track below the engagement height with LNAV armed, then LNAV
      // engages above 400 ft RA (dual/autoland) or 50 ft RA (F/D go-around).
      m.at = true;
      m.hdg = mod(Math.round(sim.hdg), 360);
      const md = m.modes;
      const keepCmdA = md.cmdA, keepCmdB = md.cmdB;
      Object.assign(md, freshState().mcp.modes, {
        atMode: 'TO/GA', pitchMode: 'TO/GA',
        rollArmed: null, pitchArmed: null, vsArmed: false,
        cmdA: keepCmdA, cmdB: keepCmdB, cws: false, cwsSide: null,
        app: false, vorloc: false, locCaptured: false, gsCaptured: false,
        altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null,
        flareArmed: false, flareEngaged: false, flareEntryVs: 0,
        gaFull: false, gaReducedReached: false
      });
      configureGoAroundRoll(md);
      clearManualInput();
    } else {
      const heading = windGroundForTrack(ACTIVE.crs, sim.tas).hdg;
      const initialAlt = MISSED.initialAltFt;
      Object.assign(m, { hdg: mod(Math.round(heading), 360), spd: 165, alt: initialAlt, vs: 1600, at: true });
      Object.assign(m.modes, freshState().mcp.modes, {
        atMode: 'TO/GA', pitchMode: 'TO/GA',
        cmdA: true, cmdB: false, cws: false, cwsSide: null,
        gaFull: false, gaReducedReached: false
      });
      configureGoAroundRoll(m.modes);
      if (indicatedAltFt() >= initialAlt - 25) {
        // Already on the initial platform. Avoid climbing through it when
        // the V/S capture band is behind the aircraft.
        m.modes.pitchMode = 'ALT HOLD';
        m.modes.altHoldAlt = Math.max(sim.alt, selectedAltTrue());
        m.modes.altHoldMCP = m.alt;
      }
    }
    sim.missed = true;
    sim.missedNav = { leg: 1, laps: 0 };
    if (ACTIVE.procedural) {
      sim.decision.execution = { issues: [], status: 'Climb in progress', review: sim.decision.review };
    }
    sim.visualAssist = sim.flareUsed = sim.baroFinal = sim.shortFinalMode = false;
    sim.manualVs = null;
    sim.manualFlare = false;
    clearLandingAssist();
    radioCallouts.goAround();
    pmCallouts.reset('missed');
    setFlightPhase(FLIGHT_PHASES.MISSED, 'missed');
    clearToasts();
    sim.missedStart = sim.t;
    sim.lowestMissedAlt = sim.alt;
    state.efis.ndMode = 'MAP';
    closeModal();
    if (guided.mode === 'guided') {
      cancelFinish();
      pauseTimer();
      guided.mode = 'free';
      guided.freeSnapshot = null;
    }
    state.speedbrake = 'OFF';
    state.autobrake = 'OFF';
    if (!ACTIVE.procedural && state.flaps > 15) setFlaps(15);
    syncModeButtons();
    renderAll();
  }

  function reviewMissed() {
    const execution = sim.decision.execution;
    if (!execution || execution.complete) return;
    const add = issue => {
      if (!execution.issues.includes(issue)) execution.issues.push(issue);
    };
    const nav = sim.missedNav;
    const alt = indicatedAltFt();
    const elapsed = sim.t - sim.missedStart;
    const initialAlt = MISSED.initialAltFt;
    const holdAlt = MISSED.holdLeg.altFt;
    if (nav.leg === 1 && alt > initialAlt + 150 && sim.lowestMissedAlt < initialAlt) {
      add(`Above initial ${Math.round(initialAlt).toLocaleString('en-US')} ft restriction`);
    }
    if (elapsed > 15 && state.gear.handle !== 'up') add('Gear still down');
    if (elapsed > 15 && state.flaps > 15) add('Landing flaps retained');
    if (nav.leg === 1 && sim.runwayAlongNm > MISSED.turn + 0.8) add('Missed turn fix');
    if (nav.leg > MISSED.arrival) {
      if (Math.abs(alt - holdAlt) > 150) add(`Check ${MISSED.holdName} altitude`);
      if (!sim.radio.reported) add('Go-around not reported');
      execution.complete = true;
    }
    execution.status = execution.complete ? (execution.issues.length ? 'Review required' : `${MISSED.holdName} reached`) : MissedApproach.phase(MISSED, nav);
    sim.decision.review = [execution.review, `Execution: ${execution.status}`, ...execution.issues].join('\n');
  }

  function checkDecisionPoint() {
    if (!ACTIVE || paused || sim.phase !== 'air') return;
    if (sim.missed) {
      sim.lowestMissedAlt = Math.min(sim.lowestMissedAlt, sim.alt);
      const initial = sim.missedNav.leg === 1;
      MissedApproach.advance(MISSED, sim);
      if (ACTIVE.procedural) reviewMissed();
      const m = state.mcp;
      const md = m.modes;
      const initialAlt = MISSED.initialAltFt;
      const holdAlt = MISSED.holdLeg.altFt;
      if (!ACTIVE.procedural && initial && sim.missedNav.leg > 1 && md.rollMode === 'LNAV' && m.alt === initialAlt &&
          ['ALT HOLD', 'ALT ACQ'].includes(md.pitchMode) && md.cmdA) {
        m.alt = holdAlt;
        m.vs = 1600;
        Object.assign(md, { pitchMode: 'V/S', altHoldAlt: null, altHoldMCP: null });
      }
      return;
    }
    if (!onFinal() || sim.decision || sim.ilsAlong > 3.6) return;
    if (ACTIVE.navFault === 'anp' && sim.faultAt == null && sim.ilsAlong <= 1.6) {
      sim.faultAt = sim.t;
      state.nav.anpNm = 0.45;
      handleChange();
      sound.warn();
    }
    // A level MDA segment may continue toward the threshold. Record the
    // first descent through the reference or the end of the segment.
    const atMap = sim.ilsAlong <= 0;
    const crossed = ACTIVE.decisionLabel === 'MDA' ? indicatedAltFt() < ACTIVE.decisionAltFt :
      indicatedAltFt() <= ACTIVE.decisionAltFt;
    if (!atMap && runwayRa() > 100 && (!crossed || sim.vs >= 0)) return;
    sim.decision = sampleDecision();
    if (atMap && !sim.landCall) sim.decision.issues.push('threshold reached');
    gradeDecision(sim.landCall ? 'LAND' : 'Continue');
  }

  function bindApproachUi() {
    const appDlg = document.getElementById('approachDialog');
    const plateDlg = document.getElementById('plateDialog');
    const rnpDlg = document.getElementById('rnpDialog');
    const comDlg = document.getElementById('comDialog');
    [appDlg, plateDlg, rnpDlg, comDlg].forEach(setupDialog);
    dom.navRnpStatus.addEventListener('click', reviewRnp);
    document.getElementById('verifyRnp').addEventListener('click', () => {
      if (!ACTIVE.isRnp || !rnpReady(state)) return;
      state.nav.verified = true;
      closeTrainerDialog(rnpDlg);
      if (ACTIVE.procedural && guided.mode === 'guided' && guided.phase === 'approach' && approachNextId() === 'nav' && checklistActionsAllowed()) {
        confirmApproach('nav');
        return;
      }
      handleChange();
    });
    const scheduleApproachChartSync = () => {
      if (approachChartRaf) return;
      approachChartRaf = requestAnimationFrame(() => {
        approachChartRaf = 0;
        syncApproachChartLayout();
      });
    };
    window.addEventListener('resize', scheduleApproachChartSync);
    window.addEventListener('orientationchange', scheduleApproachChartSync);
    const approachLegsHost = document.getElementById('approachLegs');
    if (approachLegsHost && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(scheduleApproachChartSync).observe(approachLegsHost);
    }
    const btn = document.getElementById('approachBtn');
    if (btn) btn.addEventListener('click', LEGACY_START ? openApproachDialog : () => ArrivalRadio.openSetup());
    const plateBtn = document.getElementById('plateBtn');
    if (plateBtn) plateBtn.addEventListener('click', openPlateDialog);
    const randomBtn = document.getElementById('randomApproachBtn');
    if (randomBtn) randomBtn.addEventListener('click', startRandomApproach);
    const plateContent = document.getElementById('plateContent');
    if (plateContent) plateContent.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-live-pdf]');
      if (!btn) return;
      const slot = document.getElementById('plateLiveSlot');
      if (!slot) return;
      if (!slot.hidden && slot.querySelector('iframe')) {
        unloadPlateLive();
        return;
      }
      slot.hidden = false;
      slot.innerHTML = '';
      const frame = document.createElement('iframe');
      frame.className = 'plate-live-frame';
      frame.title = 'Local EHEH approach chart PDF';
      frame.src = btn.dataset.livePdf;
      slot.appendChild(frame);
      btn.textContent = 'Hide PDF';
    });
    const rw = document.getElementById('selRunway');
    if (rw) rw.addEventListener('change', () => {
      if (!draftApproach) return;
      draftApproach.runway = rw.value;
      populateTransitions(null);
      rerollDraftWeather();
    });
    const va = document.getElementById('selVariant');
    if (va) va.addEventListener('change', () => {
      if (!draftApproach) return;
      draftApproach.variant = va.value;
      populateTransitions(null);
      rerollDraftWeather();
    });
    const tr = document.getElementById('selTransition');
    if (tr) tr.addEventListener('change', () => {
      if (!draftApproach) return;
      draftApproach.transition = tr.value;
      rerollDraftWeather();
    });
    const st = document.getElementById('selStart');
    if (st) st.addEventListener('change', () => { if (draftApproach) { draftApproach.startMode = st.value; draftWeatherPreview(draftApproach); } });
    const reroll = document.getElementById('rerollWeather');
    const weatherSel = document.getElementById('selWeather');
    if (weatherSel) weatherSel.addEventListener('change', () => {
      if (!draftApproach) return;
      liveWeatherRequest++;
      liveWeatherLoading = false;
      liveWeatherError = '';
      if (weatherSel.value === 'live') {
        loadLiveWeather();
        return;
      }
      lastNonLiveWeather = weatherSel.value;
      rerollDraftWeather();
    });
    if (reroll) reroll.addEventListener('click', () => {
      if (!draftApproach) return;
      if (weatherSel && weatherSel.value === 'live') {
        loadLiveWeather();
        return;
      }
      if (weatherSel) weatherSel.value = 'random';
      lastNonLiveWeather = 'random';
      liveWeatherRequest++;
      liveWeatherLoading = false;
      liveWeatherError = '';
      rerollDraftWeather();
      updateWeatherControls();
    });
    const start = document.getElementById('startApproach');
    if (start) start.addEventListener('click', () => {
      if (!draftApproach || liveWeatherLoading) return;
      if (weatherSel && weatherSel.value === 'live' && (!draftApproach.weather || draftApproach.weather.source !== 'live')) return;
      const chosen = {
        runway: draftApproach.runway, variant: draftApproach.variant,
        transition: draftApproach.transition, startMode: draftApproach.startMode,
        navFault: document.getElementById('selNavFault').value, weather: draftApproach.weather
      };
      installScenario(EHEHApproaches.buildScenario(chosen));
      closeTrainerDialog(appDlg);
      resetRun(true);
      if (chosen.startMode === 'short') startShortFinal();
    });
    dom.landBtn.addEventListener('click', callLand);
    dom.goAroundBtn.addEventListener('click', flyMissed);
    document.addEventListener('keydown', e => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || isDialogOpen() ||
          e.target.matches('input, select, textarea, [contenteditable]')) return;
      if (e.key.toLowerCase() === 'g') flyMissed();
      if (e.key.toLowerCase() === 'l') callLand();
      if (e.key.toLowerCase() === 'r') toggleReverse();
    });
    document.addEventListener('keydown', e => {
      if (!manualControlsVisible() || paused || isDialogOpen() || e.altKey || e.ctrlKey || e.metaKey) return;
      const action = MANUAL_KEY_ACTION[e.code];
      if (!action) return;
      if (e.target.matches('input, select, textarea, [contenteditable]')) return;
      if (e.code.startsWith('Arrow') && e.target.closest && e.target.closest('button, [role="slider"]')) return;
      manualInput.keys.add(action);
      e.preventDefault();
    });
    document.addEventListener('keyup', e => {
      const action = MANUAL_KEY_ACTION[e.code];
      if (action) manualInput.keys.delete(action);
    });
    window.addEventListener('blur', () => {
      manualInput.keys.clear();
      manualInput.pointers.clear();
      windowFocused = false;
      updateBackgroundSimulation();
    });
    window.addEventListener('focus', () => {
      windowFocused = true;
      updateBackgroundSimulation();
    });
    document.addEventListener('visibilitychange', updateBackgroundSimulation);
    windowFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    updateBackgroundSimulation();
  }

  /* ------------------------------------------------------------------------
     Knob / slider binding
     ------------------------------------------------------------------------ */
  const CLICK_SUPPRESS_MS = 650;
  const suppressedClicks = new WeakMap();

  function protectControl(el) {
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('selectstart', (e) => e.preventDefault());
    // A fresh pointer or keyboard interaction is a real click, not the
    // synthetic click some browsers dispatch after a drag gesture.
    el.addEventListener('pointerdown', () => suppressedClicks.delete(el), true);
    el.addEventListener('keydown', () => suppressedClicks.delete(el), true);
  }

  function suppressControlClick(el) {
    suppressedClicks.set(el, performance.now() + CLICK_SUPPRESS_MS);
  }

  function consumeSuppressedClick(el) {
    const until = suppressedClicks.get(el);
    if (!until) return false;
    if (performance.now() < until) return true;
    suppressedClicks.delete(el);
    return false;
  }

  // Resolve a wheel event to one axis. This prevents a diagonal trackpad
  // event from applying both a horizontal and a vertical step.
  function pickWheelAxis(e) {
    const ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY);
    if (!ax && !ay) return null;
    if (ax > ay) return { axis: 'x', delta: e.deltaX };
    if (ay > ax) return { axis: 'y', delta: e.deltaY };
    return { axis: 'x', delta: e.deltaX };
  }

  // EFIS minimums: fine 1 ft/px for the first 30 px (quantized to 10 ft
  // steps), then a progressive long-motion gain so ~150 px travels ~750 ft
  // for practical phone use.
  const MINS_DRAG_FINE_PX = 30;
  const MINS_DRAG_COARSE_GAIN = 6;
  function minsDragCurve(distance) {
    const d = Math.abs(distance);
    if (d <= MINS_DRAG_FINE_PX) return distance;
    return Math.sign(distance) * (MINS_DRAG_FINE_PX + (d - MINS_DRAG_FINE_PX) * MINS_DRAG_COARSE_GAIN);
  }

  function bindKnob(el, opts) {
    const step = opts.step || 1;
    const keyStep = opts.keyStep || step;
    const norm = (v) => {
      let x = Math.round(v / step) * step;
      if (opts.wrap) x = mod(x, opts.wrap);
      else x = clamp(x, opts.min != null ? opts.min : -Infinity, opts.max != null ? opts.max : Infinity);
      return x;
    };
    let drag = null;
    const applyDelta = (dir, mult = 1, baseStep = keyStep) => {
      const cur = opts.get();
      const st = typeof opts.stepFor === 'function' ? opts.stepFor(cur, dir) : baseStep;
      const next = norm(cur + dir * st * mult);
      if (next !== cur) opts.apply(next);
    };

    protectControl(el);
    el.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      e.preventDefault();
      try { el.focus({ preventScroll: true }); } catch (err) { el.focus(); }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: opts.get(), axis: null, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= 3) return;
        drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        drag.moved = true;
      }
      // Horizontal right and vertical up both increase the value. Lock the
      // axis for the whole gesture so diagonal movement cannot double-step.
      const along = drag.axis === 'x' ? dx : -dy;
      const movedValue = opts.dragCurve ? opts.dragCurve(along) : along * opts.sensitivity;
      const next = norm(drag.start + movedValue);
      if (next !== opts.get()) opts.apply(next);
    });
    const finish = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (!d.moved && opts.onClick) opts.onClick(opts.get());
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', () => { drag = null; });
    el.addEventListener('wheel', (e) => {
      const picked = pickWheelAxis(e);
      if (!picked) return;
      e.preventDefault();
      if (opts.wheelMagnitude) {
        const raw = picked.axis === 'x' ? picked.delta : -picked.delta;
        const dir = raw < 0 ? -1 : raw > 0 ? 1 : 0;
        if (!dir) return;
        // Alt+wheel is a 10 ft fine adjustment. Normal wheel is coarse:
        // a conventional mouse notch (100 px) moves 100 ft, with a 10 ft floor
        // so small trackpad events remain visibly coarse.
        if (e.altKey) {
          const next = norm(opts.get() + dir * step);
          if (next !== opts.get()) opts.apply(next);
          return;
        }
        let mag = Math.abs(raw);
        if (e.deltaMode === 1) mag *= 16;
        else if (e.deltaMode === 2) mag *= 400;
        const amount = Math.max(10, Math.round(mag)) * (e.shiftKey ? 5 : 1);
        const next = norm(opts.get() + dir * amount);
        if (next !== opts.get()) opts.apply(next);
        return;
      }
      const dir = picked.axis === 'x'
        ? (picked.delta > 0 ? 1 : picked.delta < 0 ? -1 : 0)
        : (picked.delta < 0 ? 1 : picked.delta > 0 ? -1 : 0);
      if (dir) applyDelta(dir, e.shiftKey ? 5 : 1, step);
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      let handled = true;
      if (opts.onClick && (e.key === 'Enter' || e.key === ' ')) opts.onClick(opts.get());
      else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') applyDelta(1, e.shiftKey ? 5 : 1);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') applyDelta(-1, e.shiftKey ? 5 : 1);
      else if (e.key === 'PageUp') applyDelta(1, 10);
      else if (e.key === 'PageDown') applyDelta(-1, 10);
      else if (e.key === 'Home' && opts.min != null && !opts.wrap) opts.apply(norm(opts.min));
      else if (e.key === 'End' && opts.max != null && !opts.wrap) opts.apply(norm(opts.max));
      else handled = false;
      if (handled) e.preventDefault();
    });
  }

  /* ------------------------------------------------------------------------
     Mutations: baro, course, MCP, autobrake, transponder
     ------------------------------------------------------------------------ */
  // Rotating the BARO knob while STD is selected preselects the shared QNH
  // memory without leaving standard pressure. Pushing the knob switches to it.
  // CAPT and F/O altimeters are always linked to the same setting.
  function setBaro(which, value, opts) {
    if (which !== 'capt' && which !== 'fo') return;
    const v = clamp(Math.round(value), QNH_MIN, QNH_MAX);
    const b = state.baro;
    const activate = !!(opts && opts.activate);
    if (b.captStd && !activate) {
      if (b.prevCapt === v && b.prevFo === v) return;
      b.prevCapt = v; b.prevFo = v;
      sound.click();
      handleChange();
      return;
    }
    if (b.capt === v && !b.captStd && !b.foStd) return;
    b.captStd = false; b.foStd = false;
    b.capt = v; b.fo = v;
    b.prevCapt = v; b.prevFo = v;
    sound.click();
    handleChange();
  }

  // EFIS BARO knob push: switches between STD (1013 hPa) and the selected or
  // preselected QNH without losing the memory value. CAPT and F/O are linked.
  function pushBaroStd(which) {
    if (which !== 'capt' && which !== 'fo') return;
    const b = state.baro;
    if (b.captStd) {
      b.captStd = false; b.foStd = false;
      b.capt = b.prevCapt; b.fo = b.prevFo;
    } else {
      b.prevCapt = b.capt; b.prevFo = b.fo;
      b.captStd = true; b.foStd = true;
      b.capt = 1013; b.fo = 1013;
    }
    sound.click();
    handleChange();
  }

  function refreshNavInterceptModes() {
    if (sim.phase !== 'air') return;
    const md = state.mcp.modes;
    if (!ilsApproachConfigured() && md.cmdA && md.cmdB && !isIanApproach(md)) md.cmdB = false;
    if (md.gsCaptured || md.locCaptured || md.app || md.vorloc || isIanApproach(md)) updateModeLogic();
    syncFlareValidity(md);
  }

  function setCrs(value) {
    const v = mod(Math.round(value), 360);
    if (state.nav.crs === v) return;
    state.nav.crs = v;
    refreshNavInterceptModes();
    sound.click();
    handleChange();
  }

  function roundVs(v) {
    const raw = clamp(Math.round(v), -7900, 6000);
    if (raw >= 975) return clamp(Math.round(raw / 100) * 100, 1000, 6000);
    if (raw <= -975) return clamp(Math.round(raw / 100) * 100, -7900, -1000);
    return clamp(Math.round(raw / 50) * 50, -950, 950);
  }

  function distanceToActiveLeg() {
    const wp = ROUTE_POINTS[sim.activeWp];
    if (!wp) return 99;
    const prev = ROUTE_POINTS[Math.max(0, sim.activeWp - 1)];
    const vx = wp.pos.x - prev.pos.x, vy = wp.pos.y - prev.pos.y;
    const len2 = vx * vx + vy * vy || 1;
    const t = clamp(((sim.x - prev.pos.x) * vx + (sim.y - prev.pos.y) * vy) / len2, 0, 1);
    const px = prev.pos.x + vx * t, py = prev.pos.y + vy * t;
    return Math.hypot(sim.x - px, sim.y - py);
  }

  function lnavEngagementAllowed() {
    if (sim.missed) return true;
    if (distanceToActiveLeg() <= 3) return true;
    if (sim.activeWp < 1) return false;
    const prev = ROUTE_POINTS[sim.activeWp - 1];
    const wp = ROUTE_POINTS[sim.activeWp];
    if (!prev || !wp) return false;
    const ax = prev.pos.x, ay = prev.pos.y;
    const bx = wp.pos.x, by = wp.pos.y;
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return false;
    const ux = dx / len, uy = dy / len;
    const rx = sim.x - ax, ry = sim.y - ay;
    const legCourse = mod((Math.atan2(dx, dy) * 180) / Math.PI - VAR_DEG, 360);
    const interceptAngle = Math.abs(angleDiff(legCourse, sim.track));
    if (interceptAngle > 90 + 1e-6) return false;
    const tr = ((sim.track + VAR_DEG) * Math.PI) / 180;
    const vx = Math.sin(tr), vy = Math.cos(tr);
    const crossTrack = ux * ry - uy * rx;
    const denom = ux * vy - uy * vx;
    if (Math.abs(denom) < 1e-7) {
      // Collinear with the route leg behind the start of the segment.
      if (Math.abs(crossTrack) > 0.05) return false;
      return rx * ux + ry * uy < 0 && (vx * ux + vy * uy) > 0;
    }
    const t = -crossTrack / denom;
    if (!(t > 0)) return false;
    const qx = sim.x + t * vx, qy = sim.y + t * vy;
    const along = (qx - ax) * ux + (qy - ay) * uy;
    return along >= -1e-6 && along < len - 1e-7;
  }

  function setMcpValue(key, value) {
    const m = state.mcp, md = m.modes;
    const vnavActive = isVnavMode(md.pitchMode);
    if (key === 'spd' && vnavActive && !m.spdIntv) return; // MCP IAS/MACH selector is inoperative while the window is blank
    let v;
    if (key === 'spd') v = clamp(Math.round(value), 100, 340);
    else if (key === 'hdg') v = mod(Math.round(value), 360);
    else if (key === 'alt') v = clamp(roundTo(value, 100), 0, 41000);
    else v = roundVs(value);
    if (m[key] === v) return;

    if (key === 'vs') {
      if (md.gsCaptured) {
        sound.invalid();
        toast('<b>V/S</b> — inhibited after glideslope capture.', 'warn', 2400);
        return;
      }
      const holdingSelected = md.pitchMode === 'ALT HOLD' && md.altHoldMCP != null && md.altHoldMCP === m.alt;
      if (holdingSelected && !md.vsArmed) {
        sound.invalid();
        toast('<b>V/S</b> — inhibited while ALT HOLD is active at the selected altitude. Select a new MCP altitude first.', 'warn', 3200);
        return;
      }
      m.vs = v;
      if (md.pitchMode !== 'V/S') {
        md.pitchMode = 'V/S';
        md.altHoldAlt = null;
        md.vsArmed = false;
        if (md.pitchArmed === 'V/S') md.pitchArmed = null;
        if (m.at && md.atMode !== 'N1' && md.atMode !== 'FMC SPD') md.atMode = 'MCP SPD';
      }
      sound.click();
      renderMCP();
      renderDisplays();
      return;
    }

    if (key === 'alt') {
      const oldAlt = m.alt;
      const oldTrue = selectedAltTrue();
      m.alt = v;
      const newTrue = selectedAltTrue();
      if (md.pitchMode === 'ALT HOLD') {
        const wasHoldingSelected = md.altHoldMCP != null && md.altHoldMCP === oldAlt;
        if (wasHoldingSelected && Math.abs(v - oldAlt) > 100 && !md.gsCaptured) {
          // FCOM: with ALT HOLD at the selected altitude, selecting a new MCP altitude arms V/S.
          md.vsArmed = true;
          md.pitchArmed = md.pitchArmed === 'G/S' ? 'G/S' : 'V/S';
        }
      } else if (md.pitchMode === 'ALT ACQ' && Math.abs(newTrue - oldTrue) > 100) {
        // FCOM: if a new MCP altitude is selected during ALT ACQ, V/S engages at existing V/S.
        md.pitchMode = 'V/S';
        md.altHoldAlt = null;
        md.pitchArmed = md.pitchArmed === 'G/S' ? 'G/S' : null;
        md.vsArmed = false;
        m.vs = roundVs(sim.vs);
        if (m.at) md.atMode = 'MCP SPD';
      } else if (md.pitchMode === 'VNAV ALT' && Math.abs(v - oldAlt) >= 100) {
        sim.vnavAltHintUntil = sim.t + 14;
      }
      sound.click();
      renderMCP();
      renderDisplays();
      return;
    }

    m[key] = v;
    sound.click();
    renderMCP();
    renderDisplays();
  }

  function setAutobrake(pos) {
    if (AB_POSITIONS.indexOf(pos) === -1) return;
    if (pos === 'RTO') {
      // RTO is a takeoff-mode selection; in flight the selector cannot arm RTO.
      sound.invalid();
      toast('<b>Autobrake RTO</b> — RTO is for takeoff only. In flight the selector will not arm RTO; select 1, 2, 3 or MAX.', 'warn', 3200);
      dom.abKnob.classList.remove('spring');
      void dom.abKnob.offsetWidth;
      dom.abKnob.classList.add('spring');
      setTimeout(() => dom.abKnob.classList.remove('spring'), 460);
      return;
    }
    if (state.autobrake === pos) return;
    state.autobrake = pos;
    if (pos === 'OFF') state.brakeDisarmed = false;
    sound.click();
    handleChange();
  }

  function setXpdr(pos) {
    if (XPDR_POSITIONS.indexOf(pos) === -1 || state.transponder === pos) return;
    state.transponder = pos;
    sound.click();
    handleChange();
  }

  /* ------------------------------------------------------------------------
     MCP buttons, NAV receiver actions
     ------------------------------------------------------------------------ */
  function pressAltIntv() {
    const m = state.mcp, md = m.modes;
    if (!isVnavMode(md.pitchMode)) {
      sound.invalid();
      toast('<b>ALT INTV</b> — VNAV must be engaged.', 'warn', 2400);
      return;
    }
    const ind = indicatedAltFt();
    const selTrue = selectedAltTrue();
    let direction = null;
    if (selTrue > sim.alt + 50 && m.alt > ind + 50) direction = 'climb';
    else if (selTrue < sim.alt - 50 && m.alt < ind - 50) direction = 'descent';
    else if (m.alt > ind + 50) direction = 'climb';
    else if (m.alt < ind - 50) direction = 'descent';
    if (!direction) {
      toast('<b>ALT INTV</b> — set a new MCP altitude above or below current altitude first.', 'info', 2800);
      return;
    }
    const wasAlt = md.pitchMode === 'VNAV ALT';
    if (wasAlt) {
      if (direction === 'climb' && selTrue <= sim.alt + 50) {
        toast('<b>ALT INTV</b> — MCP altitude must be above current altitude to resume climb.', 'warn', 2800);
        return;
      }
      if (direction === 'descent' && selTrue >= sim.alt - 50) {
        toast('<b>ALT INTV</b> — MCP altitude must be below current altitude to resume descent.', 'warn', 2800);
        return;
      }
    }
    const deleted = deleteOneVnavConstraint(direction);
    if (direction === 'climb') {
      if (wasAlt) resumeVnavClimb(md, m);
      else {
        md.pitchMode = 'VNAV SPD';
        md.vnavDirection = 'climb';
        md.altHoldAlt = null;
        md.vnavAltMCP = null;
        if (m.at) md.atMode = 'N1';
      }
      sim.vnavAltHintUntil = 0;
    } else {
      const remaining = vnavRouteConstraints().length;
      if (wasAlt) resumeVnavDescent(md, m, remaining === 0);
      else {
        md.pitchMode = remaining === 0 ? 'VNAV SPD' : 'VNAV PTH';
        md.vnavDirection = 'descent';
        md.altHoldAlt = null;
        md.vnavAltMCP = null;
        if (m.at) md.atMode = remaining === 0 ? 'RETARD' : vnavDescentAtMode();
      }
      sim.vnavAltHintUntil = 0;
    }
    if (deleted) toast(`<b>ALT INTV</b> — ${deleted.name || 'waypoint'} altitude constraint deleted.`, 'info', 2600);
    else toast(`<b>ALT INTV</b> — VNAV ${direction} resumed.`, 'info', 2200);
  }

  function pressMcpMode(key) {
    const m = state.mcp, md = m.modes;
    const ilsTuned = ilsApproachConfigured();
    // Once LOC and G/S are captured, keep APP/LOC tracking locked until NAV retune,
    // or both autopilot disconnect and the FD switch is off.
    if (sim.missed && ['vnav', 'app', 'vorloc'].includes(key)) {
      toast('Missed approach · use LNAV or HDG SEL and selected altitude modes.', 'warn');
      return;
    }
    if (isApproachLocked() && ['hdgSel', 'lnav', 'vorloc', 'vsMode', 'lvlchg', 'altHld', 'vnav', 'cws', 'cwsB'].includes(key)) {
      sound.invalid();
      toast('<b>APP locked</b> — LOC and G/S captured. Retune NAV or disconnect A/P and switch FD off to change modes.', 'warn', 3600);
      return;
    }

    // Pushing a command-mode switch while CWS is engaged returns to CMD A with that mode.
    if (md.cws && ['n1', 'speed', 'vnav', 'lvlchg', 'hdgSel', 'lnav', 'vorloc', 'app', 'altHld', 'vsMode'].includes(key)) {
      md.cws = false;
      md.cwsSide = null;
      md.cmdA = true;
    }
    const apOn = md.cmdA || md.cmdB;
    let disconnectedNow = false;
    const keepGsArmed = (val) => (md.pitchArmed === 'G/S' ? 'G/S' : val);
    const fallbackPitch = () => {
      md.pitchMode = apOn ? 'CWS P' : null;
      md.vnavDirection = null;
      md.altHoldAlt = null;
      md.vnavAltMCP = null;
      state.mcp.spdIntv = false;
      md.vsArmed = false;
      if (md.pitchArmed === 'V/S') md.pitchArmed = md.app && !md.gsCaptured ? 'G/S' : null;
      if (m.at) md.atMode = 'ARM';
    };
    const fallbackRoll = () => {
      md.rollMode = apOn ? 'CWS R' : null;
    };

    switch (key) {
      case 'n1': {
        if (!m.at) { sound.invalid(); toast('<b>N1</b> — A/T ARM switch is OFF.', 'warn', 2200); return; }
        if (md.atMode === 'N1') {
          md.atMode = 'ARM';
        } else {
          const compatible = md.pitchMode === 'MCP SPD' || md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
          if (!compatible) {
            sound.invalid();
            toast(`<b>N1</b> — not compatible with ${md.pitchMode || 'the current pitch mode'}. A/T remains in ${md.atMode || 'ARM'}.`, 'warn', 2800);
            return;
          }
          md.atMode = 'N1';
        }
        break;
      }
      case 'speed': {
        if (!m.at) { sound.invalid(); toast('<b>SPEED</b> — A/T ARM switch is OFF.', 'warn', 2200); return; }
        if (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT') {
          sound.invalid();
          toast('<b>SPEED</b> — MCP speed mode is not compatible with VNAV. Deselect VNAV first.', 'warn', 2800);
          return;
        }
        md.atMode = md.atMode === 'MCP SPD' ? 'ARM' : 'MCP SPD';
        break;
      }
      case 'vnav': {
        const active = isVnavMode(md.pitchMode);
        if (active) {
          fallbackPitch();
        } else {
          if (md.gsCaptured) { sound.invalid(); toast('<b>VNAV</b> — terminated by glideslope capture.', 'warn', 2400); return; }
          md.vnavDirection = initialVnavDirection();
          const phase = md.vnavDirection;
          state.mcp.spdIntv = false;
          md.pitchMode = phase === 'climb' ? 'VNAV SPD' : 'VNAV PTH';
          md.altHoldAlt = null;
          md.vnavAltMCP = null;
          md.vsArmed = false;
          md.pitchArmed = keepGsArmed(null);
          if (m.at) {
            if (phase === 'climb') md.atMode = 'N1';
            else if (phase === 'descent') md.atMode = vnavDescentAtMode();
            else md.atMode = 'FMC SPD';
          }
        }
        break;
      }
      case 'spdIntv': {
        if (!isVnavMode(md.pitchMode)) {
          sound.invalid();
          toast('<b>SPD INTV</b> — VNAV must be engaged.', 'warn', 2400);
          return;
        }
        if (!m.spdIntv) {
          m.spd = clamp(Math.round(sim.fmcSpeed || sim.ias), 100, 340);
          m.spdIntv = true;
          const phase = vnavPhase();
          if (md.pitchMode !== 'VNAV ALT') {
            if (phase === 'descent') md.pitchMode = 'VNAV SPD';
            else if (phase === 'climb') md.pitchMode = 'VNAV SPD';
            else md.pitchMode = 'VNAV PTH';
          }
          if (m.at) {
            if (md.pitchMode === 'VNAV ALT') md.atMode = 'FMC SPD';
            else if (phase === 'climb') md.atMode = 'N1';
            else if (phase === 'descent') md.atMode = 'RETARD';
            else md.atMode = 'MCP SPD';
          }
        } else {
          m.spdIntv = false;
          const phase = vnavPhase();
          if (md.pitchMode !== 'VNAV ALT') {
            if (phase === 'descent') {
              md.pitchMode = 'VNAV PTH';
              if (m.at) md.atMode = vnavDescentAtMode();
            } else if (phase === 'climb') {
              md.pitchMode = 'VNAV SPD';
              if (m.at) md.atMode = 'N1';
            } else {
              md.pitchMode = 'VNAV PTH';
              if (m.at) md.atMode = 'FMC SPD';
            }
          } else if (m.at) {
            md.atMode = 'FMC SPD';
          }
        }
        break;
      }
      case 'altIntv': {
        pressAltIntv();
        break;
      }
      case 'lvlchg': {
        if (md.gsCaptured) { sound.invalid(); toast('<b>LVL CHG</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
        if (md.pitchMode === 'MCP SPD') {
          fallbackPitch();
        } else {
          if (m.at && md.atMode !== 'MCP SPD' && md.atMode !== 'FMC SPD' && md.atMode !== 'N1') {
            m.spd = clamp(Math.round(sim.ias), 100, 340);
          }
          md.pitchMode = 'MCP SPD';
          md.altHoldAlt = null;
          md.vsArmed = false;
          md.pitchArmed = keepGsArmed(null);
          if (m.at) {
            if (m.alt > sim.alt + 50) md.atMode = 'N1';
            else if (m.alt < sim.alt - 50) md.atMode = 'RETARD';
            else md.atMode = 'MCP SPD';
          }
        }
        break;
      }
      case 'vsMode': {
        if (md.pitchMode === 'G/S') { sound.invalid(); toast('<b>V/S</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
        if (md.pitchMode === 'V/S') {
          fallbackPitch();
        } else {
          const holdingSelected = md.pitchMode === 'ALT HOLD' && md.altHoldMCP != null && md.altHoldMCP === m.alt && !md.vsArmed;
          if (holdingSelected) {
            sound.invalid();
            toast('<b>V/S</b> — inhibited while ALT HOLD is active at the selected altitude. Select a new MCP altitude first.', 'warn', 3200);
            return;
          }
          md.pitchMode = 'V/S';
          md.altHoldAlt = null;
          md.vsArmed = false;
          md.pitchArmed = keepGsArmed(null);
          m.vs = roundVs(sim.vs);
          if (m.at) md.atMode = 'MCP SPD';
        }
        break;
      }
      case 'altHld': {
        if (md.pitchMode === 'ALT HOLD') {
          const holdingSelected = md.altHoldMCP != null && md.altHoldMCP === m.alt;
          if (!holdingSelected) fallbackPitch();
          else { sound.click(); renderMCP(); renderDisplays(); return; }
        } else {
          if (md.gsCaptured) { sound.invalid(); toast('<b>ALT HLD</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
          const atSelected = Math.abs(sim.alt - selectedAltTrue()) <= 50;
          md.altHoldAlt = atSelected ? selectedAltTrue() : Math.round(sim.alt / 10) * 10;
          md.altHoldMCP = atSelected ? m.alt : null;
          md.vnavAltMCP = null;
          md.pitchMode = 'ALT HOLD';
          if (md.pitchArmed === 'V/S') md.pitchArmed = null;
          md.vsArmed = false;
          if (m.at) md.atMode = 'MCP SPD';
        }
        break;
      }
      case 'hdgSel': {
        if (md.rollMode === 'HDG SEL') fallbackRoll();
        else {
          md.rollMode = 'HDG SEL';
          if (md.rollArmed === 'LNAV') md.rollArmed = null;
        }
        break;
      }
      case 'lnav': {
        if (md.rollMode === 'LNAV') fallbackRoll();
        else {
          if (sim.faultAt != null) {
            toast('UNABLE RNP · LNAV unavailable', 'warn');
            return;
          }
          if (!lnavEngagementAllowed()) {
            sound.invalid();
            toast('<b>LNAV</b> — engagement criteria not met: outside 3 NM and not on a valid intercept course to the active leg.', 'warn', 3000);
            return;
          }
          md.rollMode = 'LNAV';
          if (md.rollArmed === 'LNAV') md.rollArmed = null;
        }
        break;
      }
      case 'vorloc': {
        if (ACTIVE.isRnp) { sound.invalid(); toast('<b>VOR LOC</b> — RNP uses GNSS LNAV, not the ILS receiver.', 'warn', 2800); return; }
        if (!ilsTuned) {
          sound.invalid();
          toast(`<b>VOR LOC</b> — tune NAV1 to ${activeFreq()} first.`, 'warn', 2800);
          return;
        }
        if (md.vorloc || (md.rollMode === 'VOR/LOC' && !md.app)) {
          md.vorloc = false;
          if (md.rollMode === 'VOR/LOC') {
            md.rollMode = apOn ? 'CWS R' : null;
            md.locCaptured = false;
          }
          if (!md.app && md.rollArmed === 'VOR/LOC') md.rollArmed = null;
        } else {
          md.app = false;
          md.vorloc = true;
          if (!md.locCaptured) md.rollArmed = 'VOR/LOC';
          if (md.pitchArmed === 'G/S' && !md.gsCaptured) md.pitchArmed = null;
        }
        break;
      }
      case 'app': {
        if (ACTIVE.isRnp || ACTIVE.isLoc) {
          if (!ianApproachAvailable()) {
            sound.invalid();
            toast(ACTIVE.isRnp
              ? '<b>APP</b> — RNP uses LNAV/VNAV until the FMC approach is executed; IAN FAC/G-P not armed.'
              : '<b>APP</b> — execute the LOC approach in the FMC before arming IAN FAC/G-P.', 'warn', 3400);
            return;
          }
          if (md.ian) {
            if (md.facCaptured || md.gpCaptured) {
              sound.click();
              toast('<b>APP</b> — FAC and G/P already captured.', 'info', 2200);
              renderMCP(); renderDisplays();
              return;
            }
            md.ian = false; md.app = false;
            md.facArmed = false; md.gpArmed = false;
            md.rollArmed = null; md.pitchArmed = null;
            break;
          }
          md.cws = false; md.cwsSide = null;
          if (md.cmdB && md.cmdA) md.cmdB = false;
          md.vorloc = false;
          md.locCaptured = false; md.gsCaptured = false;
          md.app = true;
          md.ian = true;
          md.facCaptured = false; md.gpCaptured = false;
          md.facArmed = true; md.gpArmed = true;
          md.rollArmed = 'FAC'; md.pitchArmed = 'G/P';
          md.flareArmed = false; md.flareEngaged = false;
          md.rolloutArmed = false; md.rolloutActive = false; md.secondCoupled = false;
          break;
        }
        if (!ACTIVE.hasGs) { sound.invalid(); toast('<b>APP</b> — LOC approach: use VOR/LOC and V/S, no glideslope or autoland.', 'warn', 3200); return; }
        if (!ilsTuned) {
          sound.invalid();
          toast(`<b>APP</b> — tune NAV1 to ${activeFreq()} first.`, 'warn', 2800);
          return;
        }
        if (md.locCaptured && md.gsCaptured) {
          sound.click();
          toast('<b>APP</b> — localizer and glideslope already captured.', 'info', 2200);
          renderMCP(); renderDisplays();
          return;
        }
        if (md.app) {
          md.app = false;
          if (!md.locCaptured && md.rollArmed === 'VOR/LOC') md.rollArmed = null;
          if (!md.gsCaptured && md.pitchArmed === 'G/S') md.pitchArmed = null;
        } else {
          md.vorloc = false;
          md.app = true;
          if (!md.locCaptured) md.rollArmed = 'VOR/LOC';
          if (!md.gsCaptured) md.pitchArmed = 'G/S';
        }
        break;
      }
      case 'cmdA': {
        if (!md.cmdA && sim.onGround) {
          sound.invalid(); toast('<b>Autopilot</b> — CMD engagement inhibited on ground.', 'warn', 2400);
          return;
        }
        if (!md.cmdA && md.cmdB && sim.phase === 'air' && runwayRa() < 800) {
          sound.invalid(); toast('<b>Second CMD</b> — engagement inhibited below 800 ft RA.', 'warn', 2600);
          return;
        }
        if (md.cmdA) {
          const disconnectAir = sim.phase === 'air' && !md.rolloutActive;
          md.cmdA = false; md.cmdB = false; md.cws = false; md.cwsSide = null;
          if (md.rolloutActive || sim.phase !== 'air') clearModesAfterTouchdown();
          md.cmdA = false; md.cmdB = false;
          if (disconnectAir) disconnectedNow = true;
          sound.apDisconnect();
          toast('<b>Autopilot</b> — disengaged. Flight director guidance remains.', 'info', 2200);
        } else if (md.cmdB) {
          if (ACTIVE.hasGs && !isIanApproach(md) && (md.app || md.locCaptured)) { md.cmdA = true; }
          else { md.cmdA = true; md.cmdB = false; }
          md.cws = false; md.cwsSide = null;
        } else {
          md.cmdA = true; md.cmdB = false; md.cws = false; md.cwsSide = null;
        }
        break;
      }
      case 'cmdB': {
        if (!md.cmdB && sim.onGround) {
          sound.invalid(); toast('<b>Autopilot</b> — CMD engagement inhibited on ground.', 'warn', 2400);
          return;
        }
        if (!md.cmdB && md.cmdA && sim.phase === 'air' && runwayRa() < 800) {
          sound.invalid(); toast('<b>Second CMD</b> — engagement inhibited below 800 ft RA.', 'warn', 2600);
          return;
        }
        if (md.cmdB) {
          const disconnectAir = sim.phase === 'air' && !md.rolloutActive;
          md.cmdA = false; md.cmdB = false; md.cws = false; md.cwsSide = null;
          if (md.rolloutActive || sim.phase !== 'air') clearModesAfterTouchdown();
          md.cmdA = false; md.cmdB = false;
          if (disconnectAir) disconnectedNow = true;
          sound.apDisconnect();
          toast('<b>Autopilot</b> — disengaged. Flight director guidance remains.', 'info', 2200);
        } else if (md.cmdA) {
          if (isIanApproach(md)) {
            sound.invalid();
            toast('<b>CMD B</b> — IAN is single-channel only.', 'warn', 2400);
            return;
          }
          if (ACTIVE.hasGs && (md.app || md.locCaptured)) { md.cmdB = true; }
          else { md.cmdB = true; md.cmdA = false; }
          md.cws = false; md.cwsSide = null;
        } else {
          md.cmdB = true; md.cmdA = false; md.cws = false; md.cwsSide = null;
        }
        break;
      }
      case 'cws':
      case 'cwsB': {
        const side = key === 'cws' ? 'A' : 'B';
        if (md.cws && md.cwsSide === side) {
          md.cws = false; md.cwsSide = null;
        } else {
          if (sim.onGround) {
            sound.invalid(); toast('<b>CWS</b> — engagement inhibited on ground.', 'warn', 2400);
            return;
          }
          md.cmdA = false; md.cmdB = false;
          md.cws = true; md.cwsSide = side;
        }
        break;
      }
      case 'fd': {
        state.fd.capt = !state.fd.capt;
        break;
      }
      default:
        return;
    }
    // Clear guidance whichever switch was turned off last.
    if (!state.fd.capt && !md.cmdA && !md.cmdB && !md.cws && sim.phase === 'air' &&
        ['fd', 'cmdA', 'cmdB', 'cws', 'cwsB'].includes(key)) {
      md.locCaptured = false; md.gsCaptured = false; md.app = false; md.vorloc = false;
      md.ian = false; md.facCaptured = false; md.gpCaptured = false; md.facArmed = false; md.gpArmed = false;
      md.rollArmed = null; md.pitchArmed = null; md.vsArmed = false;
      md.flareArmed = false; md.flareEngaged = false; sim.flareUsed = false;
      md.rolloutArmed = false; md.rolloutActive = false; md.secondCoupled = false;
      md.rollMode = null; md.pitchMode = null;
    }
    if (disconnectedNow && sim.phase === 'air') {
      if (!sim.landingAssist) sim.landingAssist = freshLandingAssist();
      sim.landingAssist.pendingDisconnect = true;
      updateLandingAssist();
      const assistActive = manualAssistActive();
      const assistMode = sim.landingAssist ? sim.landingAssist.mode : null;
      pmWarningCallout('ap-disconnect',
        assistMode === 'CAT1_MANUAL' ? 'Autopilot disconnected — CAT I manual landing, assist active.' :
          assistMode === 'MANUAL_TAKEOVER' ? `Autopilot disconnected — manual takeover flying the ${ACTIVE.short || 'approach'}.` :
          (state.fd.capt ? 'Autopilot disconnected — flight director guidance remains.' : 'Autopilot disconnected — flight director off.'),
        'ap-disconnect', { audio: assistMode === 'CAT1_MANUAL' ? 'ap-disconnect-cat1' : 'ap-disconnect' });
      if (assistActive) {
        toast(assistMode === 'CAT1_MANUAL'
          ? '<b>Manual takeover</b> — CAT I assist is flying LOC/G/S, flare and rollout.'
          : `<b>Manual takeover</b> — flying the ${ACTIVE.short || 'approach'} to landing.`, 'info', 3200);
      }
    }
    if (!isVnavMode(md.pitchMode)) state.mcp.spdIntv = false;
    syncFlareValidity(md);
    sound.click();
    renderMCP();
    renderDisplays();
    syncManualControls();
  }

  const COM_MIN_MHZ = 118;
  const COM_MAX_MHZ = 136.975;
  let comEntry = { digits: '', target: 'standby' };

  function comEntryText(digits) {
    if (!digits) return '---.---';
    if (digits.length <= 3) return digits.padEnd(3, '-') + '.---';
    if (digits.length === 4) return digits.slice(0, 3) + '.' + digits[3] + '--';
    if (digits.length === 5) return digits.slice(0, 3) + '.' + digits.slice(3) + '0';
    return digits.slice(0, 3) + '.' + digits.slice(3);
  }

  function parseComDigits(digits) {
    if (!/^\d{5,6}$/.test(digits)) return null;
    const fraction = digits.length === 5 ? digits.slice(3) + '0' : digits.slice(3);
    const mhz = Number(digits.slice(0, 3)) + Number(fraction) / 1000;
    if (!Number.isFinite(mhz) || mhz < COM_MIN_MHZ || mhz > COM_MAX_MHZ) return null;
    return mhz.toFixed(3);
  }

  function renderComEntry() {
    if (!dom.comEntryDisplay) return;
    const text = comEntryText(comEntry.digits);
    const valid = parseComDigits(comEntry.digits);
    const targetLabel = comEntry.target === 'active' ? 'ACTIVE' : 'STANDBY';
    dom.comEntryDisplay.textContent = valid && comEntry.digits.length >= 5 ? valid : text;
    dom.comEntryDisplay.classList.toggle('invalid', comEntry.digits.length >= 5 && !valid);
    dom.comEntryTarget.textContent = targetLabel;
    if (dom.comEntryHint) {
      dom.comEntryHint.textContent = comEntry.digits.length >= 5 && !valid
        ? 'Out of range. Enter 118.000–136.975 MHz (5 or 6 digits).'
        : 'Enter 5 digits, e.g. 12603 = 126.030 MHz. Range 118.000–136.975 MHz.';
    }
    if (dom.comEntryStore) {
      dom.comEntryStore.disabled = !valid;
      dom.comEntryStore.textContent = `Set ${targetLabel.toLowerCase()}`;
    }
  }

  function openComKeypad(target) {
    if (!dom.comDialog) return;
    comEntry = { digits: '', target: target === 'active' ? 'active' : 'standby' };
    renderComEntry();
    if (typeof dom.comDialog.showModal === 'function') {
      if (!dom.comDialog.open) dom.comDialog.showModal();
    } else {
      dom.comDialog.setAttribute('open', '');
    }
  }

  function closeComKeypad() {
    if (!dom.comDialog) return;
    if (typeof dom.comDialog.close === 'function') {
      if (dom.comDialog.open) dom.comDialog.close();
    } else {
      dom.comDialog.removeAttribute('open');
    }
  }

  function comKeypress(key) {
    if (key >= '0' && key <= '9') {
      if (comEntry.digits.length < 6) comEntry.digits += key;
    } else if (key === 'back') {
      comEntry.digits = comEntry.digits.slice(0, -1);
    } else if (key === 'clear') {
      comEntry.digits = '';
    } else if (key === 'store') {
      storeComEntry();
      return;
    }
    renderComEntry();
  }

  function storeComEntry() {
    const freq = parseComDigits(comEntry.digits);
    if (!freq) { sound.invalid(); renderComEntry(); return; }
    if (!state.com) state.com = defaultCom();
    const target = comEntry.target === 'active' ? 'active' : 'standby';
    state.com[target] = freq;
    sound.toggle();
    if (window.ArrivalRadio && typeof ArrivalRadio.comChanged === 'function') ArrivalRadio.comChanged(sim);
    toast(`<b>COM ${target === 'active' ? 'active' : 'standby'}</b> — set to ${freq} MHz.${target === 'standby' ? ' Press XFER to make it active.' : ''}`, 'info', 2600);
    renderComRadio();
    closeComKeypad();
  }

  function pressComXfer() {
    if (!state.com) state.com = defaultCom();
    const c = state.com;
    const tmp = c.active;
    c.active = c.standby;
    c.standby = tmp;
    sound.toggle();
    if (window.ArrivalRadio && typeof ArrivalRadio.comChanged === 'function') ArrivalRadio.comChanged(sim);
    toast(`<b>COM transfer</b> — active ${c.active}, standby ${c.standby}.`, 'info', 2200);
    renderComRadio();
  }

  function pressNav2Xfer() {
    const n = state.nav;
    if (!n.nav2) n.nav2 = defaultNav2();
    const tmp = n.nav2.active;
    n.nav2.active = n.nav2.standby;
    n.nav2.standby = tmp;
    // NAV2 is monitor-only: never refresh/cancel NAV1 intercepts, CMD B or RNP.
    sound.toggle();
    toast(`<b>NAV2 transfer</b> — monitor active ${n.nav2.active}, standby ${n.nav2.standby}. NAV1 guidance unchanged.`, 'info', 2400);
    renderBaroNav();
  }

  function pressXfer() {
    const n = state.nav;
    n.source = 'NAV1';
    const tmp = n.active;
    n.active = n.standby;
    n.standby = tmp;
    refreshNavInterceptModes();
    sound.toggle();
    if (ACTIVE.hasLoc && n.active === activeFreq()) sound.identStation();
    if (ACTIVE.isRnp) {
      toast(`<b>NAV transfer</b> — monitor radios swapped: active ${n.active}, standby ${n.standby}. RNP guidance remains FMC GNSS.`, 'info', 2800);
    } else {
      toast(`<b>NAV transfer</b> — active ${n.active}, standby ${n.standby}. Monitor the Morse ident audio.`, 'info', 2400);
    }
    handleChange();
  }

  /* ------------------------------------------------------------------------
     Mutations: gear, speed brake, flaps, switches + gear travel tick
     ------------------------------------------------------------------------ */
  function setGear(target) {
    if (target !== 'up' && target !== 'down') return;
    if (target === 'up' && sim.onGround) {
      sound.invalid();
      toast('<b>Landing gear</b> — retraction inhibited on ground.', 'warn', 2400);
      return;
    }
    const g = state.gear;
    if (g.handle === target) return;
    g.handle = target;
    g.transit = target;
    g.timer = target === 'down' ? 2200 : 1900;
    sound.lever();
    sound.gearStart();
    handleChange();
  }

  function tickGear(dt) {
    const g = state.gear;
    if (!g.transit) return;
    g.timer -= dt;
    if (g.timer <= 0) {
      g.timer = 0;
      g.position = g.handle;
      g.transit = null;
      sound.clunk();
      handleChange();
    }
  }

  function settleLever(el, timerKey) {
    if (!el) return;
    if (timerKey === 'flap' && flapSettleTimer) clearTimeout(flapSettleTimer);
    if (timerKey === 'sb' && settleLever.sbTimer) clearTimeout(settleLever.sbTimer);
    el.classList.remove('settling');
    void el.offsetWidth;
    el.classList.add('settling');
    const clear = () => el.classList.remove('settling');
    const timer = setTimeout(clear, 260);
    if (timerKey === 'flap') flapSettleTimer = timer;
    else settleLever.sbTimer = timer;
  }

  function setFlaps(value, opts) {
    const v = Number(value);
    if (FLAP_VALUES.indexOf(v) === -1) return;
    if (state.flaps === v) {
      if (opts && opts.click) {
        if (canVerifyIntercept('flaps')) tryVerify('flaps');
        else sound.click();
      }
      return;
    }
    state.flaps = v;
    sound.lever();
    if (!flapDrag) settleLever(dom.flapHandle, 'flap');
    handleChange();
  }

  function tickFlaps(dt) {
    const target = flapTravelFor(state.flaps);
    if (Math.abs(state.flapPos - target) < 1e-6) return;
    const step = dt / 1000;
    if (state.flapPos < target) state.flapPos = Math.min(target, state.flapPos + step);
    else state.flapPos = Math.max(target, state.flapPos - step);
    const settled = Math.abs(state.flapPos - target) < 1e-6;
    if (settled) {
      state.flapPos = target;
      sound.flapStop();
      handleChange();
    } else {
      renderFlapIndication();
    }
  }

  function speedbrakeGroundMode() {
    return !!(sim && (sim.onGround || ['rollout', 'taxi', 'overrun', 'unsafe', 'stopped'].includes(sim.phase)));
  }

  function setSpeedbrake(pos, opts) {
    if (!SB_POSITIONS.includes(pos)) return;
    // Airborne lever travel stops at FLIGHT DETENT; full UP is ground-only.
    if (pos === 'UP' && !speedbrakeGroundMode()) pos = 'FLT';
    const wasDeployed = sim.spoilersDeployed;
    const wasDisarmed = state.brakeDisarmed;
    if (pos === 'OFF') {
      sim.spoilersDeployed = false;
      if (sim.phase === 'rollout' && state.autobrake !== 'OFF') state.brakeDisarmed = true;
    } else if (pos === 'UP') {
      sim.spoilersDeployed = true;
    } else if (pos === 'FLT' && (sim.phase === 'rollout' || sim.phase === 'overrun')) {
      sim.spoilersDeployed = true;
    }
    if (state.speedbrake === pos) {
      if (wasDeployed !== sim.spoilersDeployed || wasDisarmed !== state.brakeDisarmed) handleChange();
      if (opts && opts.click) {
        if (canVerifyIntercept('speedbrake')) tryVerify('speedbrake');
        else sound.click();
      }
      return;
    }
    state.speedbrake = pos;
    sound.lever();
    if (pos === 'FLT') {
      if (!speedbrakeGroundMode()) {
        let msg = '<b>Speed brake</b> — FLIGHT DETENT: flight spoilers add drag and N1 rises to hold speed.';
        if (state.mcp.at && (state.mcp.modes.atMode === 'MCP SPD' || state.mcp.modes.atMode === 'FMC SPD')) {
          msg += ` A/T is holding ${state.mcp.modes.atMode === 'MCP SPD' ? 'MCP ' + state.mcp.spd : 'FMC ' + Math.round(sim.fmcSpeed)} kt; lower MCP speed or disarm A/T to decelerate.`;
        }
        if (flapDisplayValue() >= 15) msg += ' FCTM: retract with flaps 15 or greater.';
        if (sim.alt - RUNWAY.surfaceElevFt(sim.runwayAlongNm) < 1000) msg += ' Do not use below 1,000 ft AGL.';
        toast(msg, 'warn', 4200);
      }
    } else if (pos === 'UP') {
      toast('<b>Speed brake</b> — UP: all flight and ground spoilers deployed. UP is for ground use only.', 'info', 2600);
    }
    handleChange();
  }

  function toggleSpeedbrakeClick() {
    if (canVerifyIntercept('speedbrake')) { tryVerify('speedbrake'); return; }
    if (speedbrakeGroundMode() && (state.speedbrake === 'UP' || state.speedbrake === 'FLT')) {
      setSpeedbrake('OFF', { click: false });
      return;
    }
    setSpeedbrake(state.speedbrake === 'ARMED' ? 'OFF' : 'ARMED', { click: false });
  }

  function toggleReverse() {
    if (sim.phase !== 'rollout' && sim.phase !== 'overrun') {
      toast('<b>Reverse</b> — ground rollout only.', 'info', 1800);
      return;
    }
    if (sim.reverserCmd) {
      sim.reverserCmd = false;
      sound.lever();
      toast('<b>Reverse</b> — stowed.', 'info', 1800);
      return;
    }
    if ((sim.groundSpeed || 0) <= REVERSE_STOW_KT) {
      toast('<b>Reverse</b> — too slow; reverser remains stowed below 60 kt.', 'warn', 2000);
      return;
    }
    sim.reverserCmd = true;
    const autoUp = onReverseEngaged();
    sound.lever();
    toast('<b>Reverse</b> — deployed.', 'info', 1800);
    if (autoUp) handleChange();
  }

  function setStartValue(eng, pos) {
    if (eng !== 'eng1' && eng !== 'eng2') return;
    if (START_POSITIONS.indexOf(pos) === -1) return;
    if (state.start[eng] === pos) return;
    if (startTimers[eng]) {
      clearTimeout(startTimers[eng]);
      startTimers[eng] = null;
    }
    state.start[eng] = pos;
    if (pos === 'GRD') {
      sound.starter();
      toast(`<b>ENG ${eng === 'eng1' ? 1 : 2}</b> — GRD is spring-loaded and releases back to OFF.`, 'info', 2400);
      startTimers[eng] = setTimeout(() => {
        startTimers[eng] = null;
        if (state.start[eng] === 'GRD') {
          state.start[eng] = 'OFF';
          sound.toggle();
          handleChange();
        }
      }, 650);
    } else {
      sound.toggle();
    }
    handleChange();
  }

  function toggleStart(eng) {
    if (eng !== 'eng1' && eng !== 'eng2') return;
    if (canVerifyIntercept('start')) { tryVerify('start'); return; }
    const cur = state.start[eng];
    setStartValue(eng, cur === 'CONT' ? 'FLT' : 'CONT');
  }

  function toggleLight(which) {
    if (which !== 'left' && which !== 'right') return;
    state.lights[which] = !state.lights[which];
    sound.toggle();
    handleChange();
  }

  /* ------------------------------------------------------------------------
     Event bindings: knobs, switches, MCP, NAV, selectors
     ------------------------------------------------------------------------ */
  function bindKnobs() {
    bindKnob(dom.baroCaptKnob, {
      get: () => state.baro.captStd ? state.baro.prevCapt : state.baro.capt,
      apply: (v) => setBaro('capt', v),
      step: 1, sensitivity: 1 / 8, min: QNH_MIN, max: QNH_MAX,
      onClick: () => pushBaroStd('capt')
    });
    bindKnob(dom.navCrsKnob, {
      get: () => state.nav.crs, apply: (v) => setCrs(v),
      step: 1, sensitivity: 0.5, wrap: 360
    });
    bindKnob(dom.mcpSpdKnob, {
      get: () => state.mcp.spd, apply: (v) => setMcpValue('spd', v),
      step: 1, sensitivity: 0.5, min: 100, max: 340
    });
    bindKnob(dom.mcpHdgKnob, {
      get: () => state.mcp.hdg, apply: (v) => setMcpValue('hdg', v),
      step: 1, sensitivity: 0.5, wrap: 360
    });
    bindKnob(dom.mcpAltKnob, {
      get: () => state.mcp.alt, apply: (v) => setMcpValue('alt', v),
      step: 100, sensitivity: 8, min: 0, max: 41000
    });
    bindKnob(dom.mcpVsKnob, {
      get: () => state.mcp.vs, apply: (v) => setMcpValue('vs', v),
      step: 50, sensitivity: 20, min: -7900, max: 6000,
      stepFor: (cur, dir) => {
        const mag = Math.abs(cur);
        const towardZero = (cur > 0 && dir < 0) || (cur < 0 && dir > 0);
        if (mag > 1000) return 100;
        if (mag === 1000) return towardZero ? 50 : 100;
        return 50;
      }
    });
    bindKnob(dom.abKnob, {
      get: () => Math.max(0, AB_POSITIONS.indexOf(state.autobrake)),
      apply: (idx) => setAutobrake(AB_POSITIONS[clamp(idx, 0, AB_POSITIONS.length - 1)]),
      step: 1, sensitivity: 1 / 34, min: 0, max: AB_POSITIONS.length - 1,
      onClick: (idx) => {
        // Cycle armable detents only: MAX wraps to OFF instead of stalling on RTO.
        const cur = AB_CYCLE.indexOf(AB_POSITIONS[idx]);
        setAutobrake(AB_CYCLE[(cur + 1) % AB_CYCLE.length]);
      }
    });
    bindKnob(dom.xpdrKnob, {
      get: () => Math.max(0, XPDR_POSITIONS.indexOf(state.transponder)),
      apply: (idx) => setXpdr(XPDR_POSITIONS[clamp(idx, 0, XPDR_POSITIONS.length - 1)]),
      step: 1, sensitivity: 1 / 30, min: 0, max: XPDR_POSITIONS.length - 1,
      onClick: (idx) => setXpdr(XPDR_POSITIONS[(idx + 1) % XPDR_POSITIONS.length])
    });
    bindKnob(dom.minsKnob, {
      get: () => selectedMinimum(),
      apply: (v) => setMinsValue(v),
      step: 10, dragCurve: minsDragCurve, min: 0, max: 14000,
      wheelMagnitude: true,
      onClick: () => pushMinsKnob()
    });
    bindKnob(dom.rangeKnob, {
      get: () => Math.max(0, ND_RANGE_VALUES.indexOf(state.efis.range)),
      apply: (idx) => setNdRangeIndex(idx),
      step: 1, sensitivity: 1 / 24, min: 0, max: ND_RANGE_VALUES.length - 1,
      onClick: (idx) => setNdRangeIndex((idx + 1) % ND_RANGE_VALUES.length)
    });
  }

  function bindBinarySwitch(el, opts) {
    protectControl(el);
    let drag = null;
    const apply = (axis, delta) => {
      if (!delta) return;
      const value = axis === 'x' ? delta > 0 : delta < 0;
      if (value !== opts.get()) opts.set(value);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= 5) return;
        drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        drag.moved = true;
      }
      apply(drag.axis, drag.axis === 'x' ? dx : dy);
    });
    const finish = (e) => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (moved) suppressControlClick(el);
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', () => { drag = null; });
    el.addEventListener('wheel', (e) => {
      const picked = pickWheelAxis(e);
      if (!picked) return;
      e.preventDefault();
      apply(picked.axis, picked.delta);
    }, { passive: false });
  }

  function bindBasicControls() {
    const toggleMcpAt = () => {
      const m = state.mcp, md = m.modes;
      m.at = !m.at;
      if (!m.at) {
        md.atMode = '';
        sim.manualN1 = sim.n1;
      } else if (md.pitchMode === 'MCP SPD') {
        if (m.alt > sim.alt + 50) md.atMode = 'N1';
        else if (m.alt < sim.alt - 50) md.atMode = 'RETARD';
        else md.atMode = 'MCP SPD';
      } else if (isVnavMode(md.pitchMode)) {
        if (md.pitchMode === 'VNAV ALT') md.atMode = 'FMC SPD';
        else if (state.mcp.spdIntv) md.atMode = vnavPhase() === 'climb' ? 'N1' : (vnavPhase() === 'cruise' ? 'MCP SPD' : 'RETARD');
        else if (md.pitchMode === 'VNAV SPD') md.atMode = vnavPhase() === 'climb' ? 'N1' : 'RETARD';
        else md.atMode = vnavDescentAtMode();
      } else if (md.pitchMode === 'V/S' || md.pitchMode === 'ALT HOLD' || md.pitchMode === 'ALT ACQ' || md.pitchMode === 'G/S') {
        md.atMode = 'MCP SPD';
      } else {
        md.atMode = 'ARM';
      }
      sound.click();
      updateLandingAssist();
      renderAll();
    };
    dom.mcpPanel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'mcpAt') {
        if (consumeSuppressedClick(btn)) { e.preventDefault(); return; }
        toggleMcpAt();
        return;
      }
      if (btn.dataset.mcp) pressMcpMode(btn.dataset.mcp);
    });
    bindBinarySwitch(dom.mcpAt, {
      get: () => state.mcp.at,
      set: (on) => { if (!!on !== state.mcp.at) toggleMcpAt(); }
    });

    dom.navXfer.addEventListener('click', pressXfer);
    if (dom.nav2Xfer) dom.nav2Xfer.addEventListener('click', pressNav2Xfer);
    if (dom.comXfer) dom.comXfer.addEventListener('click', pressComXfer);
    if (dom.comTune) dom.comTune.addEventListener('click', () => openComKeypad('standby'));
    if (dom.comActive) dom.comActive.addEventListener('click', () => openComKeypad('active'));
    if (dom.comStandby) dom.comStandby.addEventListener('click', () => openComKeypad('standby'));
    if (dom.comNumpad) {
      dom.comNumpad.addEventListener('click', (e) => {
        const key = e.target.closest('[data-com-key]');
        if (key) { comKeypress(key.dataset.comKey); return; }
        if (e.target.closest('#comEntryStore')) storeComEntry();
      });
    }
    if (dom.comEntryStore) dom.comEntryStore.addEventListener('click', storeComEntry);
    if (dom.comDialog) {
      dom.comDialog.addEventListener('keydown', (e) => {
        if (!dom.comDialog.open) return;
        if (/^[0-9]$/.test(e.key)) { e.preventDefault(); comKeypress(e.key); }
        else if (e.key === 'Backspace') { e.preventDefault(); comKeypress('back'); }
        else if (e.key === 'Delete') { e.preventDefault(); comKeypress('clear'); }
        else if (e.key === 'Enter') { e.preventDefault(); storeComEntry(); }
      });
    }

    $$('.start-switch').forEach((btn) => {
      const eng = btn.dataset.start;
      let drag = null;
      protectControl(btn);
      const stepStart = (dir) => {
        const idx = Math.max(0, START_POSITIONS.indexOf(state.start[eng]));
        const pos = START_POSITIONS[clamp(idx + dir, 0, START_POSITIONS.length - 1)];
        if (pos !== state.start[eng]) setStartValue(eng, pos);
      };
      btn.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        if (e.isPrimary === false) return;
        const rail = btn.querySelector('.start-rail');
        const stepPx = (rail ? rail.getBoundingClientRect().height : 36) / (START_POSITIONS.length - 1);
        drag = {
          id: e.pointerId, x: e.clientX, y: e.clientY, stepPx: Math.max(4, stepPx),
          startIdx: Math.max(0, START_POSITIONS.indexOf(state.start[eng])), axis: null, moved: false
        };
        try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      btn.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.axis) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 5) return;
          drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
          drag.moved = true;
        }
        // Native vertical motion is down = higher detent; horizontal is right = higher.
        const along = drag.axis === 'x' ? dx : dy;
        const idx = clamp(drag.startIdx + Math.round(along / drag.stepPx), 0, START_POSITIONS.length - 1);
        const pos = START_POSITIONS[idx];
        if (pos !== state.start[eng]) setStartValue(eng, pos);
      });
      const end = (e) => {
        if (!drag) return;
        const moved = drag.moved;
        drag = null;
        try { btn.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (moved) suppressControlClick(btn);
      };
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', () => { drag = null; });
      btn.addEventListener('click', (e) => {
        if (consumeSuppressedClick(btn)) { e.preventDefault(); return; }
        toggleStart(eng);
      });
      btn.addEventListener('keydown', (e) => {
        const idx = Math.max(0, START_POSITIONS.indexOf(state.start[eng]));
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setStartValue(eng, START_POSITIONS[clamp(idx - 1, 0, START_POSITIONS.length - 1)]); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setStartValue(eng, START_POSITIONS[clamp(idx + 1, 0, START_POSITIONS.length - 1)]); }
        else if (e.key === 'Home') { e.preventDefault(); setStartValue(eng, 'CONT'); }
        else if (e.key === 'End') { e.preventDefault(); setStartValue(eng, 'FLT'); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStart(eng); }
      });
      btn.addEventListener('wheel', (e) => {
        const picked = pickWheelAxis(e);
        if (!picked) return;
        e.preventDefault();
        // Native vertical wheel direction is down = higher detent; horizontal right = higher.
        const dir = picked.delta > 0 ? 1 : picked.delta < 0 ? -1 : 0;
        if (dir) stepStart(dir);
      }, { passive: false });
    });

    $$('.light-switch').forEach((btn) => {
      const which = btn.dataset.light;
      btn.addEventListener('click', (e) => {
        if (consumeSuppressedClick(btn)) { e.preventDefault(); return; }
        toggleLight(which);
      });
      bindBinarySwitch(btn, {
        get: () => !!state.lights[which],
        set: (on) => { if (!!on !== !!state.lights[which]) toggleLight(which); }
      });
    });

    dom.abLabels.addEventListener('click', (e) => {
      const btn = e.target.closest('.ab-pos');
      if (btn) setAutobrake(btn.dataset.ab);
    });
    dom.xpdrModes.addEventListener('click', (e) => {
      const btn = e.target.closest('.xpdr-mode');
      if (btn) setXpdr(btn.dataset.xpdr);
    });
    if (dom.minsRadioBtn) dom.minsRadioBtn.addEventListener('click', () => setMinsMode('RADIO'));
    if (dom.minsBaroBtn) dom.minsBaroBtn.addEventListener('click', () => setMinsMode('BARO'));
    if (dom.ndMapBtn) dom.ndMapBtn.addEventListener('click', () => setNdMode('MAP'));
    if (dom.ndAppBtn) dom.ndAppBtn.addEventListener('click', () => setNdMode('APP'));
  }

  /* ------------------------------------------------------------------------
     Event bindings: gear lever, speed brake, flap lever
     ------------------------------------------------------------------------ */
  function bindLevers() {
    // Landing gear handle: click toggles; drag down/right selects down, up/left selects up; correct control verifies in landing phase
    protectControl(dom.gearHandle);
    dom.gearHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      gearDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, moved: false };
      try { dom.gearHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    dom.gearHandle.addEventListener('pointermove', (e) => {
      if (!gearDrag || e.pointerId !== gearDrag.id) return;
      const dx = e.clientX - gearDrag.x, dy = e.clientY - gearDrag.y;
      if (!gearDrag.moved) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= 8) return;
        gearDrag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        gearDrag.moved = true;
        renderGear();
      }
      // Native vertical direction is down = down; horizontal right = down.
      const along = gearDrag.axis === 'x' ? dx : dy;
      const target = along > 0 ? 'down' : 'up';
      if (state.gear.handle !== target) setGear(target);
    });
    const endGearDrag = (e) => {
      if (!gearDrag) return;
      const moved = gearDrag.moved;
      gearDrag = null;
      try { dom.gearHandle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (moved) suppressControlClick(dom.gearHandle);
      renderGear();
    };
    dom.gearHandle.addEventListener('pointerup', endGearDrag);
    dom.gearHandle.addEventListener('pointercancel', () => { gearDrag = null; renderGear(); });
    dom.gearHandle.addEventListener('click', (e) => {
      if (consumeSuppressedClick(dom.gearHandle)) { e.preventDefault(); return; }
      if (canVerifyIntercept('gear')) { tryVerify('gear'); return; }
      setGear(state.gear.handle === 'down' ? 'up' : 'down');
    });
    dom.gearHandle.addEventListener('wheel', (e) => {
      const picked = pickWheelAxis(e);
      if (!picked) return;
      e.preventDefault();
      // Right or down lowers the handle; left or up raises it.
      const dir = picked.delta > 0 ? 1 : picked.delta < 0 ? -1 : 0;
      if (!dir) return;
      const target = dir > 0 ? 'down' : 'up';
      if (state.gear.handle !== target) setGear(target);
    }, { passive: false });
    dom.gearHandle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setGear('down'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setGear('up'); }
    });

    // Speed brake: DOWN/OFF (top), ARMED, FLIGHT DETENT, UP (ground only, bottom). Drag uses the panel's own coordinates so
    // it works at any desktop scale and in the reflowed mobile layout.
    const sbDetents = [
      [dom.sbFltLabel, 'FLT'],
      [dom.sbUpLabel, 'UP'],
      [dom.sbArmedLabel, 'ARMED'],
      [dom.sbDownLabel, 'OFF']
    ];
    protectControl(dom.sbHandle);
    dom.sbHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      const rect = dom.sbHandle.getBoundingClientRect();
      sbDrag = {
        id: e.pointerId, x: e.clientX, startY: e.clientY, grab: e.clientY - (rect.top + rect.height / 2),
        startIdx: Math.max(0, SB_POSITIONS.indexOf(state.speedbrake)), axis: null, moved: false
      };
      dom.sbHandle.classList.add('dragging');
      try { dom.sbHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    dom.sbHandle.addEventListener('pointermove', (e) => {
      if (!sbDrag || e.pointerId !== sbDrag.id) return;
      const dx = e.clientX - sbDrag.x;
      const dy = e.clientY - sbDrag.startY;
      if (!sbDrag.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= 5) return;
        sbDrag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        sbDrag.moved = true;
      }
      if (sbDrag.axis === 'x') {
        const stepPx = Math.max(24, dom.sbHandle.getBoundingClientRect().height * 1.25 || 35);
        const idx = clamp(sbDrag.startIdx + Math.round(dx / stepPx), 0, SB_POSITIONS.length - 1);
        const pos = SB_POSITIONS[idx];
        if (pos !== state.speedbrake) setSpeedbrake(pos);
        return;
      }
      // Match the lever centre to the nearest detent label. Rect-based, so it
      // also works when the mobile board is scaled to fit the viewport.
      const centre = e.clientY - sbDrag.grab;
      let best = null, bestDist = Infinity;
      for (const [el, pos] of sbDetents) {
        const r = el.getBoundingClientRect();
        const d = Math.abs((r.top + r.bottom) / 2 - centre);
        if (d < bestDist) { bestDist = d; best = pos; }
      }
      if (best && best !== state.speedbrake) setSpeedbrake(best);
    });
    const endSbDrag = (e) => {
      if (!sbDrag) return;
      const moved = sbDrag.moved;
      sbDrag = null;
      dom.sbHandle.classList.remove('dragging');
      try { dom.sbHandle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (moved) { suppressControlClick(dom.sbHandle); settleLever(dom.sbHandle, 'sb'); }
    };
    dom.sbHandle.addEventListener('pointerup', endSbDrag);
    dom.sbHandle.addEventListener('pointercancel', () => {
      sbDrag = null;
      dom.sbHandle.classList.remove('dragging');
      settleLever(dom.sbHandle, 'sb');
    });
    dom.sbHandle.addEventListener('click', (e) => {
      if (consumeSuppressedClick(dom.sbHandle)) { e.preventDefault(); return; }
      toggleSpeedbrakeClick();
    });
    dom.sbHandle.addEventListener('wheel', (e) => {
      const picked = pickWheelAxis(e);
      if (!picked) return;
      e.preventDefault();
      // Native vertical direction is down = higher detent; horizontal right = higher.
      const dir = picked.delta > 0 ? 1 : picked.delta < 0 ? -1 : 0;
      if (!dir) return;
      const idx = Math.max(0, SB_POSITIONS.indexOf(state.speedbrake));
      const pos = SB_POSITIONS[clamp(idx + dir, 0, SB_POSITIONS.length - 1)];
      if (pos !== state.speedbrake) setSpeedbrake(pos);
    }, { passive: false });
    dom.sbHandle.addEventListener('keydown', (e) => {
      const idx = Math.max(0, SB_POSITIONS.indexOf(state.speedbrake));
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setSpeedbrake(SB_POSITIONS[clamp(idx - 1, 0, SB_POSITIONS.length - 1)]); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setSpeedbrake(SB_POSITIONS[clamp(idx + 1, 0, SB_POSITIONS.length - 1)]); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSpeedbrakeClick(); }
    });
    dom.sbArmedLabel.addEventListener('click', () => setSpeedbrake('ARMED', { click: true }));
    dom.sbDownLabel.addEventListener('click', () => setSpeedbrake('OFF', { click: true }));
    dom.sbFltLabel.addEventListener('click', () => setSpeedbrake('FLT', { click: true }));
    dom.sbUpLabel.addEventListener('click', () => {
      if (!speedbrakeGroundMode()) return;
      setSpeedbrake('UP', { click: true });
    });
    [dom.sbArmedLabel, dom.sbDownLabel, dom.sbUpLabel].forEach((el) => {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
      });
    });

    // Flap lever: drag along the gate. The nearest detent label decides the
    // setting, using live rects so it works at any scale or mobile layout.
    // One drag cannot retract past the mechanical stops at 15 or 1: release
    // and re-grip to cross the next gate. Direct labels/keys bypass the drag gate.
    protectControl(dom.flapHandle);
    dom.flapHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      e.preventDefault();
      const startVal = state.flaps;
      flapDrag = {
        id: e.pointerId, startX: e.clientX, moved: false, startVal,
        minReach: startVal > 15 ? 15 : startVal > 1 ? 1 : 0
      };
      dom.flapHandle.classList.remove('settling');
      dom.flapHandle.classList.add('dragging');
      try { dom.flapHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    dom.flapHandle.addEventListener('pointermove', (e) => {
      if (!flapDrag || e.pointerId !== flapDrag.id) return;
      if (!flapDrag.moved && Math.abs(e.clientX - flapDrag.startX) > 5) flapDrag.moved = true;
      if (!flapDrag.moved) return;
      let best = null, bestDist = Infinity;
      for (const btn of $$('.flap-detent', dom.flapDetents)) {
        const r = btn.getBoundingClientRect();
        const d = Math.abs((r.left + r.right) / 2 - e.clientX);
        if (d < bestDist) { bestDist = d; best = btn; }
      }
      if (!best) return;
      const target = Math.max(Number(best.dataset.flap), flapDrag.minReach);
      setFlaps(target);
    });
    const endFlapDrag = (e) => {
      if (!flapDrag) return;
      const d = flapDrag;
      flapDrag = null;
      dom.flapHandle.classList.remove('dragging');
      try { dom.flapHandle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (!d.moved) setFlaps(state.flaps, { click: true });
      else settleLever(dom.flapHandle, 'flap');
    };
    dom.flapHandle.addEventListener('pointerup', endFlapDrag);
    dom.flapHandle.addEventListener('pointercancel', () => {
      flapDrag = null;
      dom.flapHandle.classList.remove('dragging');
      settleLever(dom.flapHandle, 'flap');
    });
    dom.flapHandle.addEventListener('wheel', (e) => {
      const picked = pickWheelAxis(e);
      if (!picked) return;
      e.preventDefault();
      // Native horizontal direction is right = higher; vertical wheel up also extends.
      const dir = picked.axis === 'x'
        ? (picked.delta > 0 ? 1 : picked.delta < 0 ? -1 : 0)
        : (picked.delta < 0 ? 1 : picked.delta > 0 ? -1 : 0);
      if (!dir) return;
      const idx = Math.max(0, FLAP_VALUES.indexOf(state.flaps));
      setFlaps(FLAP_VALUES[clamp(idx + dir, 0, FLAP_VALUES.length - 1)]);
    }, { passive: false });
    dom.flapHandle.addEventListener('keydown', (e) => {
      const idx = Math.max(0, FLAP_VALUES.indexOf(state.flaps));
      const last = FLAP_VALUES.length - 1;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); setFlaps(FLAP_VALUES[clamp(idx - 1, 0, last)]); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); setFlaps(FLAP_VALUES[clamp(idx + 1, 0, last)]); }
      else if (e.key === 'Home') { e.preventDefault(); setFlaps(FLAP_VALUES[0]); }
      else if (e.key === 'End') { e.preventDefault(); setFlaps(FLAP_VALUES[last]); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFlaps(state.flaps, { click: true }); }
    });
    dom.flapDetents.addEventListener('click', (e) => {
      const btn = e.target.closest('.flap-detent');
      if (btn) setFlaps(Number(btn.dataset.flap), { click: true });
    });
  }

  /* ------------------------------------------------------------------------
     Event bindings: sidebar, top bar, modal, drawer
     ------------------------------------------------------------------------ */
  function openDisplayZoom(target) {
    if (!dom.displayZoom || zoomedDisplay) return;
    const kind = target.dataset.zoom;
    const ar = kind === 'pfd' ? '280 / 374' : kind === 'nd' ? '246 / 374' : '240 / 376';
    const ratio = kind === 'pfd' ? 280 / 374 : kind === 'nd' ? 246 / 374 : 240 / 376;
    zoomedDisplay = { target, home: { parent: target.parentElement, next: target.nextSibling }, kind };
    dom.displayZoom.style.setProperty('--zoom-ar', ar);
    dom.displayZoom.style.setProperty('--zoom-ratio', ratio.toFixed(4));
    target.classList.add('zoomed');
    target.setAttribute('aria-expanded', 'true');
    dom.displayZoom.appendChild(target);
    dom.displayZoom.hidden = false;
    target.focus({ preventScroll: true });
  }

  function closeDisplayZoom() {
    if (!zoomedDisplay) return;
    const { target, home } = zoomedDisplay;
    target.classList.remove('zoomed');
    target.setAttribute('aria-expanded', 'false');
    if (home.parent) {
      if (home.next && home.next.parentElement === home.parent) home.parent.insertBefore(target, home.next);
      else home.parent.appendChild(target);
    }
    dom.displayZoom.hidden = true;
    zoomedDisplay = null;
    target.focus({ preventScroll: true });
  }

  function bindChrome() {
    const topbarButtonAt = (x, y) => {
      const buttons = document.querySelectorAll('.topbar button');
      for (const btn of buttons) {
        if (btn.disabled) continue;
        const r = btn.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        const style = getComputedStyle(btn);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        return btn;
      }
      return null;
    };
    // Keep top-bar controls clickable if a full-screen browser overlay or a
    // decorative layer covers the upper part of the button hit area.
    window.addEventListener('click', (e) => {
      if (e.defaultPrevented || (e.button != null && e.button !== 0)) return;
      if (isDialogOpen() || zoomedDisplay) return;
      if (dom.completeModal && !dom.completeModal.hidden) return;
      if (e.target && e.target.closest && e.target.closest('.topbar button')) return;
      const btn = topbarButtonAt(e.clientX, e.clientY);
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      btn.click();
    }, true);
    const unlockSound = (e) => {
      if (e.target && e.target.closest && e.target.closest('#soundBtn')) return;
      sound.ensure(true);
    };
    window.addEventListener('pointerdown', unlockSound, true);
    window.addEventListener('pointerup', unlockSound, true);
    window.addEventListener('keydown', unlockSound, true);
    $$('.display-bezel[data-zoom]').forEach((el) => {
      el.setAttribute('aria-expanded', 'false');
      el.addEventListener('click', () => { if (!zoomedDisplay) openDisplayZoom(el); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (zoomedDisplay) closeDisplayZoom();
          else openDisplayZoom(el);
        }
      });
    });
    if (dom.displayZoom) dom.displayZoom.addEventListener('click', closeDisplayZoom);

    dom.focusCard.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'hint') toggleHint();
      else if (action === 'radio') ArrivalRadio.open();
      else if (action === 'reviewRnp') reviewRnp();
      else if (action === 'confirm') {
        if (guided.phase === 'approach') confirmApproach(guided.focusId);
        else tryVerify(guided.focusId);
      }
      else if (action === 'reset') restartCurrentRun();
      else if (action === 'free') enterFreePlay();
    });

    dom.checklistList.addEventListener('click', (e) => {
      const row = e.target.closest('.check-row');
      if (!row) return;
      const id = row.dataset.item;
      if (guided.mode !== 'guided') return;
      if (!checklistActionsAllowed()) return;
      if (guided.phase === 'landing' || guided.phase === 'afterLanding') {
        tryVerify(id);
        return;
      }
      if (ACTIVE.procedural) { confirmApproach(id); return; }
      if (!APPROACH_MAP[id]) return;
      if (id === 'nav' && ACTIVE.isRnp && !state.nav.verified) { reviewRnp(); return; }
      guided.focusId = id;
      sound.click();
      renderAll();
    });

    dom.sideFoot.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'reset') restartCurrentRun();
      else if (btn.dataset.action === 'guided') enterGuidedMode();
    });

    dom.modeGuided.addEventListener('click', enterGuidedMode);
    dom.modeFree.addEventListener('click', enterFreePlay);
    if (dom.shortFinalBtn) dom.shortFinalBtn.addEventListener('click', startShortFinal);
    if (dom.landingRestart) dom.landingRestart.addEventListener('click', () => {
      if (sim.radio) restartCurrentRun();
      else startShortFinal();
    });
    if (dom.fpToggle) dom.fpToggle.addEventListener('click', () => {
      flightPanelOpen = !flightPanelOpen;
      renderLandingPanel();
    });
    dom.resetBtn.addEventListener('click', () => restartCurrentRun());
    if (dom.cameraBtn) dom.cameraBtn.addEventListener('click', () => {
      if (towerDesktopLayout()) return;
      setMobileTowerActive(!mobileTowerActive);
      sound.click();
    });
    if (dom.pauseBtn) dom.pauseBtn.addEventListener('click', () => setPaused(!paused));

    dom.soundBtn.addEventListener('click', () => {
      sound.muted = !sound.muted;
      renderSoundBtn();
      if (sound.muted) {
        sound.silence();
      } else {
        sound.ensure(true);
        sound.click();
      }
    });

    dom.modalClose.addEventListener('click', closeModal);
    dom.modalAgain.addEventListener('click', () => restartCurrentRun());
    dom.modalFree.addEventListener('click', () => { closeModal(); enterFreePlay(); });
    dom.completeModal.addEventListener('click', (e) => {
      if (e.target === dom.completeModal) closeModal();
    });

    dom.drawerToggle.addEventListener('click', () => setDrawer(!dom.sidePanel.classList.contains('open')));
    dom.drawerClose.addEventListener('click', () => setDrawer(false));
    if (dom.drawerScrim) dom.drawerScrim.addEventListener('click', () => setDrawer(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (isDialogOpen()) return;
        if (zoomedDisplay) { closeDisplayZoom(); return; }
        if (!dom.completeModal.hidden) { closeModal(); return; }
        setDrawer(false);
      }
    });
  }

  function setDrawer(open) {
    dom.sidePanel.classList.toggle('open', open);
    if (dom.drawerScrim) dom.drawerScrim.classList.toggle('open', open);
    if (dom.drawerToggle) dom.drawerToggle.setAttribute('aria-expanded', String(open));
  }

  const mobileLayout = window.matchMedia('(max-width: 820px), (max-width: 1180px) and (orientation: portrait), (max-width: 1100px) and (max-height: 500px)');
  let mobileTowerActive = false;

  function towerDesktopLayout() {
    return !!(window.TowerView && window.TowerView.isDesktop && window.TowerView.isDesktop());
  }

  function syncMobileTowerUi() {
    const desktop = towerDesktopLayout();
    if (desktop && mobileTowerActive) {
      mobileTowerActive = false;
      if (window.TowerView && window.TowerView.deactivateMobile) window.TowerView.deactivateMobile();
    }
    const active = mobileTowerActive && !desktop;
    if (dom.cameraBtn) {
      dom.cameraBtn.setAttribute('aria-pressed', String(active));
      dom.cameraBtn.setAttribute('aria-label', active ? 'Return to cockpit controls' : 'Show external tower view');
      dom.cameraBtn.title = active ? 'Return to cockpit controls' : 'External tower view';
      dom.cameraBtn.classList.toggle('active', active);
    }
    if (dom.cockpit) dom.cockpit.classList.toggle('mobile-tower-active', active);
    if (dom.mobileTowerPanel) dom.mobileTowerPanel.setAttribute('aria-hidden', String(!active));
  }

  function towerViewInput() {
    return {
      geometry: RUNWAY,
      x: sim.x, y: sim.y, altFt: sim.alt,
      hdgMag: sim.hdg, pitchDeg: sim.pitch, rollDeg: sim.roll,
      gsKt: sim.gs, phase: sim.phase, onGround: sim.onGround,
      gearDown: state.gear.position === 'down', flaps: state.flaps,
      spoilersDeployed: sim.spoilersDeployed, paused,
      lightsLeft: !!(state.lights && state.lights.left),
      lightsRight: !!(state.lights && state.lights.right),
      time: sim.t,
      weather: ACTIVE ? ACTIVE.weather : null,
      runwayId: RUNWAY?.runwayId
    };
  }

  function syncTowerView() {
    if (!window.TowerView) return;
    const desktop = !!window.TowerView.isDesktop();
    const mobile = !desktop && mobileTowerActive && typeof window.TowerView.updateMobile === 'function';
    if (!desktop && !mobile) return;
    const input = towerViewInput();
    if (desktop) window.TowerView.update(input);
    else window.TowerView.updateMobile(input);
  }

  function setMobileTowerActive(next) {
    mobileTowerActive = !!next && !towerDesktopLayout();
    if (!mobileTowerActive && window.TowerView && window.TowerView.deactivateMobile) {
      window.TowerView.deactivateMobile();
    }
    syncMobileTowerUi();
    resizeCockpit();
    syncTowerView();
  }

  function placeFlightPanel() {
    syncMobileTowerUi();
    if (!dom.flightPanel) return;
    if (mobileLayout.matches) {
      if (dom.flightPanel.parentElement !== dom.stage) dom.stage.insertBefore(dom.flightPanel, dom.drawerToggle);
    } else if (dom.sideBody && dom.flightPanel.parentElement !== dom.sideBody) {
      dom.sideBody.insertBefore(dom.flightPanel, dom.freeCard);
    }
  }

  function resizeCockpit() {
    placeFlightPanel();
    renderLandingPanel();
    renderApproachChrome();
    // Measure the portrait stack or landscape grid and fit it above the dock.
    if (mobileLayout.matches) {
      const sw = dom.stage.clientWidth, sh = dom.stage.clientHeight;
      if (!sw || !sh) return;
      const dock = dom.stage.querySelector('.stage-caption');
      const dockH = dock ? dock.getBoundingClientRect().height : 46;
      dom.cockpit.style.transform = 'none';
      dom.cockpit.style.removeProperty('--outside-extra');
      desktopOutsideExtra = 0;
      const scene = dom.outsideCanvas.parentElement;
      scene.style.removeProperty('height');
      const cw = dom.cockpit.offsetWidth;
      let ch = dom.cockpit.offsetHeight;
      if (!cw || !ch) return;
      const availW = sw - 6;
      const availH = sh - dockH - 6;
      const widthScale = Math.min(availW / cw, 1.25);
      const spare = Math.floor(availH / widthScale - ch);
      if (spare > 0 && getComputedStyle(dom.cockpit).display === 'flex') {
        scene.style.height = Math.min(cw * 132 / 480, scene.offsetHeight + spare) + 'px';
        ch = dom.cockpit.offsetHeight;
      }
      const scale = Math.min(widthScale, availH / ch);
      dom.cockpit.style.left = (sw / 2).toFixed(1) + 'px';
      dom.cockpit.style.top = ((sh - dockH) / 2).toFixed(1) + 'px';
      dom.cockpit.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(4)})`;
      drawOutside();
      return;
    }
    dom.cockpit.style.left = '';
    dom.cockpit.style.top = '';
    const w = dom.stage.clientWidth, h = dom.stage.clientHeight;
    if (!w || !h) return;
    // Reserve the bottom caption strip so it never covers pedestal controls on smaller desktops.
    const reservedBottom = 42;
    const availH = Math.max(1, h - reservedBottom);
    const cw = 1320, baseH = 840;
    // When width limits the scale, spend spare stage height on a taller windshield view.
    const widthScale = w / cw;
    const spareNatural = Math.max(0, availH / widthScale - baseH);
    const maxExtra = Math.max(0, cw * 132 / 480 - 84);
    const extra = Math.max(0, Math.floor(Math.min(spareNatural, maxExtra)));
    desktopOutsideExtra = extra;
    dom.cockpit.style.setProperty('--outside-extra', extra + 'px');
    const ch = baseH + extra;
    const scale = Math.min(widthScale, availH / ch);
    const ox = (w - cw * scale) / 2;
    const oy = (availH - ch * scale) / 2;
    dom.cockpit.style.transform = `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${scale.toFixed(4)})`;
    drawOutside();
  }

  /* ------------------------------------------------------------------------
     Animation loop + background simulation
     ------------------------------------------------------------------------ */
  const MAX_SIM_CATCHUP_MS = 30 * 60 * 1000;

  function stepSimulation(dt) {
    const steps = sim.radio ? ArrivalRadio.rate() : 1;
    for (let i = 0; i < steps; i++) {
      sim.t += dt / 1000;
      tickGear(dt);
      tickFlaps(dt);
      tickFlight(dt);
      updateMinsState();
      radioCallouts.update();
      pmCallouts.tick();
      checkDecisionPoint();
      if (sim.radio) ArrivalRadio.step(ACTIVE, sim);
    }
  }

  function advanceSimulation(elapsedMs) {
    if (paused || !(elapsedMs > 0)) return;
    let remaining = Math.min(elapsedMs, MAX_SIM_CATCHUP_MS);
    while (remaining > 0) {
      const dt = Math.min(100, remaining);
      stepSimulation(dt);
      remaining -= dt;
    }
  }

  function startBackgroundTimer() {
    if (backgroundTimer) return;
    backgroundLastWall = performance.now();
    backgroundRafSeen = backgroundRafSerial;
    backgroundTimer = setInterval(() => {
      const wall = performance.now();
      // A live requestAnimationFrame loop already advances the simulation.
      if (backgroundRafSerial !== backgroundRafSeen) {
        backgroundRafSeen = backgroundRafSerial;
        backgroundLastWall = wall;
        return;
      }
      if (!document.hidden && wall - lastRafWall < 250) return;
      const elapsed = wall - backgroundLastWall;
      backgroundLastWall = wall;
      if (elapsed <= 0 || paused) return;
      advanceSimulation(elapsed);
      // Next rAF frame must not replay time already advanced here.
      sim.lastFrame = 0;
    }, 150);
  }

  function stopBackgroundTimer() {
    if (!backgroundTimer) return;
    clearInterval(backgroundTimer);
    backgroundTimer = null;
    sim.lastFrame = 0;
  }

  function updateBackgroundSimulation() {
    const background = document.hidden || !windowFocused;
    if (background) startBackgroundTimer();
    else stopBackgroundTimer();
  }

  function tick(now) {
    lastRafWall = performance.now();
    backgroundRafSerial += 1;
    if (!sim.lastFrame) sim.lastFrame = now;
    const dt = Math.min(100, Math.max(0, now - sim.lastFrame));
    sim.lastFrame = now;
    if (!paused && dt > 0) stepSimulation(dt);
    const flapMoving = Math.abs(state.flapPos - flapTravelFor(state.flaps)) > 1e-4;
    const gearTransit = !!state.gear.transit;
    sound.update(dt / 1000, {
      sim, paused, flapMoving, gearTransit,
      flaps: flapDisplayValue(),
      gear: state.gear.position === 'down' ? 1 : state.gear.transit ? 0.6 : 0,
      speedbrake: state.speedbrake === 'FLT'
    });
    const realNow = performance.now();
    if (realNow - sim.lastDisplay >= 40) {
      sim.lastDisplay = realNow;
      renderPFD();
      renderND();
      renderDU();
      renderMCP();
      renderLevers();
      renderEFIS();
      if (guided.mode === 'free' && !dom.freeCard.hidden) renderFreeCard();
      renderLandingPanel();
      if (sim.radio) ArrivalRadio.update(ACTIVE, sim);
      renderCaption();
      drawOutside();
      syncTowerView();
    }
    requestAnimationFrame(tick);
  }

  function init() {
    initStaticUi();
    if (dom.outsideCanvas) outsideView = Runway.createView(dom.outsideCanvas);
    placeFlightPanel();
    bindKnobs();
    bindBasicControls();
    bindLevers();
    bindChrome();
    bindApproachUi();
    ArrivalRadio.bind({
      pause: () => setPaused(!paused),
      paused: () => paused,
      setPaused: next => { if (paused !== !!next) setPaused(!!next); },
      restart: () => restartCurrentRun(true),
      voice: (paths) => sound.playRadio(paths),
      invalid: () => sound.invalid(),
      comActive: () => (state.com || defaultCom()).active,
      revealApproach,
      groundStatus,
      refresh: renderAll,
      route: replaceArrivalRoute,
      procedure: applyArrivalProcedure,
      endLeg() {
        if (state.mcp.modes.rollMode === 'LNAV') state.mcp.modes.rollMode = 'CWS R';
      },
      reference(values) {
        const vals = values && typeof values === 'object' ? values : {};
        if (Object.prototype.hasOwnProperty.call(vals, 'isaDevC')) {
          setFmcForecast(vals.isaDevC);
        }
        const planVals = Object.assign({}, vals);
        delete planVals.isaDevC;
        delete planVals.fmcForecast;
        if (Object.keys(planVals).length) {
          Object.assign(ACTIVE.plan, planVals);
          refreshApproachText();
          handleChange();
        }
      },
      setForecast(value) {
        setFmcForecast(value);
      },
      start(p) {
        installScenario(p);
        resetRun(true);
        sound.setPaused(false);
        sound.ensure(true);
        resizeCockpit();
      },
      current: () => ({ sim, p: ACTIVE }),
      established: () => ACTIVE.isRnp ? state.mcp.modes.rollMode === 'LNAV' && state.nav.verified :
        state.mcp.modes.locCaptured || (ilsApproachConfigured() && Math.abs(sim.locDots) < 1),
      progress() {
        const next = activeNextWaypoint();
        const target = ACTIVE.plan ? targetSpeedFor(ACTIVE.plan.flaps) : null;
        const isaDevC = state.fmcForecast ? state.fmcForecast.isaDevC : null;
        return { ...ACTIVE.plan, target, wp: next?.wp.name, dist: next?.dist,
          alt: indicatedAltFt(), ias: sim.ias, anp: state.nav.anpNm,
          isaDevC, fmcForecast: { isaDevC } };
      }
    });
    window.addEventListener('resize', resizeCockpit);
    window.addEventListener('orientationchange', resizeCockpit);
    if (mobileLayout.addEventListener) mobileLayout.addEventListener('change', resizeCockpit);
    else if (mobileLayout.addListener) mobileLayout.addListener(resizeCockpit);
    sound.preload();
    resetRun(true);
    resizeCockpit();
    if (!LEGACY_START) {
      document.body.classList.add('arrival-default');
      if (!paused) setPaused(true);
      ArrivalRadio.openSetup({ initial: true });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resizeCockpit).catch(() => {});
    window.__trainerSnapshot = () => JSON.parse(JSON.stringify({
      scenario: ACTIVE, sim, state,
      crew: CREW,
      flight: {
        phase: flight.phase, previous: flight.previous, event: flight.event,
        updatedAt: flight.updatedAt, transitions: flight.transitions
      },
      flightPhase: flight.phase,
      guided: {
        done: guided ? guided.done : {},
        verified: guided ? guided.verified : {},
        verifiedAfter: guided ? guided.verifiedAfter : {},
        flow: guided ? guided.flow : {},
        focusId: guided ? guided.focusId : null,
        focusKind: guided ? guided.focusKind : null,
        mode: guided ? guided.mode : null,
        phase: guided ? guided.phase : null,
        finished: guided ? !!guided.finished : false,
        afterLandingFinished: guided ? !!guided.afterLandingFinished : false
      },
      callouts: {
        epoch: pmCallouts.epoch,
        active: pmCallouts.active,
        queue: pmCallouts.queue,
        events: pmCallouts.events,
        latches: Array.from(pmCallouts.latches),
        priorities: PM_PRIORITY
      },
      landingAssist: sim.landingAssist,
      runway: { halfWidthNm: RUNWAY.halfWidthNm, ldaNm: RUNWAY.ldaNm }
    }));
    requestAnimationFrame(tick);
  }

  init();
})();
