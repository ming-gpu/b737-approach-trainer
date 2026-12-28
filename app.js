/* ==========================================================================
   737 MAX 8 — Approach & Landing Trainer
   Vanilla JS. No build step, no external dependencies.
   Unofficial familiarization trainer. Not for real-world flight operations.
   ========================================================================== */
(function () {
  'use strict';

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

  /* ------------------------------------------------------------------------
     Scenario constants
     ------------------------------------------------------------------------ */
  // Scenario: Eindhoven (EHEH) IPTAS 2F arrival, ILS X RWY 21 — LOC 109.750 EHO, final track 212° MAG.
  // Chart reference: EHEH AD 2 IAC 9 (ILS X or LOC X RWY 21), DME required (EHO CH34Y).
  // The STAR QNH switch fix is EH594. The trainer starts there, with STD still set,
  // on the 064° leg to BESTI (3.4 NM ahead, MNM 4000 ft AMSL), 5100 ft AMSL at 210 KIAS.
  const TARGET_QNH = 1008;
  const ILS_FREQ = '109.75';
  const ILS_IDENT = 'EHO';
  const ILS_CRS = 212;
  const FAF_DME = 6.1; // EH567, 2000 ft AMSL at 6.1 DME EHO
  const START_HDG = 64;
  const START_IAS = 210;
  const START_ALT = 5100;
  const START_DME = 9.9;
  const START_VS = -1200;
  const START_MCP_ALT = 4000;
  const VAR_DEG = 3; // chart magnetic variation, 3°E (2025)
  const WIND_DIR = 250;
  const WIND_SPD = 12;
  const BESTI_DIST = 3.4; // EH594 to BESTI on 064° MAG
  const BESTI_DME = 11.28; // approximate EHO DME at BESTI from chart geometry
  const BESTI_GS = 238; // 210 KIAS in the descent, with wind 250°/12 nearly aft on 064°
  const FLAP_VALUES = [0, 1, 2, 5, 10, 15, 25, 30, 40];
  const FLAP_LABELS = ['UP', '1', '2', '5', '10', '15', '25', '30', '40'];
  // Energy model calibration (737-8 LEAP-1B27, 80% of the 82,190 kg MTOW).
  // Weight: FCOM L.10 limits (MTOW 82,190 kg); 80% = 65,752 kg.
  // Drag polars and thrust scale are fitted to FCOM PI.10.59 (sea-level terminal
  // area), PI.10.64 (5,000 ft terminal area) and PI.10.74 (final approach, 3 deg
  // glideslope, gear down), all for the 737-8/LEAP-1B27 package.
  const AIRCRAFT_WEIGHT_KG = 65752;
  const G0 = 9.80665;
  const SEA_LEVEL_RHO = 1.225;
  const WING_AREA_M2 = 130;
  const THRUST_COEFF_K = 171205; // total N at 100% N1, sea-level equivalent
  const THRUST_N1_EXP = 2.1510;
  const THRUST_RHO_EXP = 1.1452;
  const GEAR_CD0_DELTA = 0.0126;
  const GEAR_INDUCED_DELTA = 0.0047;
  const SPEEDBRAKE_CD0_DELTA = 0.0115; // flight detent, calibrated to FCTM 4.20 descent rates
  const FLIGHT_IDLE_N1 = 30; // calibrated to FCTM 4.20 clean idle descent rates
  const APPROACH_IDLE_N1 = 45; // high-idle schedule selected with flaps 15 or greater
  const FLAP_POLAR = [
    { cd0: 0.0306, induced: 0.0348 }, // UP
    { cd0: 0.0419, induced: 0.0312 }, // 1
    { cd0: 0.0458, induced: 0.0295 }, // 2 (interpolated 1/5)
    { cd0: 0.0497, induced: 0.0277 }, // 5
    { cd0: 0.0530, induced: 0.0288 }, // 10
    { cd0: 0.0614, induced: 0.0261 }, // 15
    { cd0: 0.0736, induced: 0.0235 }, // 25
    { cd0: 0.0893, induced: 0.0236 }, // 30 (gear-up base)
    { cd0: 0.1076, induced: 0.0284 }  // 40 (gear-up base)
  ];
  // Normal hydraulic flap transit with engine pumps: UP<->1 is 11-14 s
  // (737 maintenance manual operational check) and full UP<->40 is about 25 s.
  const FLAP_STEP_SECONDS = [11, 1, 2, 2, 2, 3, 2, 2];
  const FLAP_TRAVEL_STOPS = FLAP_STEP_SECONDS.reduce((acc, sec) => {
    acc.push(acc[acc.length - 1] + sec);
    return acc;
  }, [0]);
  const FLAP_TRAVEL_TOTAL = FLAP_TRAVEL_STOPS[FLAP_TRAVEL_STOPS.length - 1];
  const AB_POSITIONS = ['OFF', '1', '2', '3', 'MAX', 'RTO'];
  const START_POSITIONS = ['GRD', 'OFF', 'CONT', 'FLT'];
  const SB_POSITIONS = ['OFF', 'ARMED', 'FLT'];
  const XPDR_POSITIONS = ['STBY', 'ALT', 'TA', 'TA/RA'];
  const QNH_MIN = 980;
  const QNH_MAX = 1045;

  // Navigation display map: 10 NM range, heading-up, airplane symbol fixed at the map centre.
  const ND_CX = 123;
  const ND_CY = 226;
  const ND_SCALE = 11.2; // px per NM (10 NM range)

  const flapsLabel = (v) => (v === 0 ? 'UP' : String(v));
  const speedbrakeLabel = (v) => (v === 'ARMED' ? 'ARMED' : v === 'OFF' ? 'OFF' : 'FLIGHT DETENT');
  const vrefFor = (flaps) => (flaps >= 40 ? 141 : 146);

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

  // Digital flap indication steps through detents as the surfaces pass them.
  function flapDisplayIndex(s = state) {
    const actual = flapIndexForTravel(s.flapPos);
    const rising = flapTravelFor(s.flaps) >= s.flapPos;
    return rising ? Math.floor(actual + 1e-6) : Math.ceil(actual - 1e-6);
  }

  function flapDisplayValue(s = state) {
    return FLAP_VALUES[clamp(flapDisplayIndex(s), 0, FLAP_VALUES.length - 1)];
  }

  // Full IPTAS 2F arrival / ILS X RWY 21 routing, in NM east/north relative to EH594.
  // Courses are magnetic as published; VAR_DEG converts them to true geometry.
  function routeStep(from, magneticCourse, distNm) {
    const rad = ((magneticCourse + VAR_DEG) * Math.PI) / 180;
    return { x: from.x + Math.sin(rad) * distNm, y: from.y + Math.cos(rad) * distNm };
  }

  const ROUTE_POINTS = (() => {
    const eh594 = { x: 0, y: 0 };
    const eh582 = routeStep(eh594, 269, 5.3); // reciprocal of EH582 -> EH594 089°
    const iptas = routeStep(eh582, 283, 3.6); // reciprocal of IPTAS -> EH582 103°
    const besti = routeStep(eh594, 64, 3.4);
    const giliv = routeStep(besti, 122, 5.0);
    const eh567 = routeStep(giliv, 212, 4.1);
    const eh584 = routeStep(eh567, 212, 2.1);
    const rwy21 = routeStep(eh584, 212, 3.8);
    return [
      { id: 'IPTAS', name: 'IPTAS', alt: 'FL070', altFt: 7000, pos: iptas, label: { dx: -7, dy: 2.5, anchor: 'end' } },
      { id: 'EH582', name: 'EH582', alt: 'FL060', altFt: 6000, pos: eh582, label: { dx: -7, dy: 2.5, anchor: 'end' } },
      { id: 'EH594', name: 'EH594', altFt: 5100, pos: eh594, label: { dx: 8, dy: -2, anchor: 'start' } },
      { id: 'BESTI', name: 'BESTI', alt: '4000', altFt: 4000, pos: besti, label: { dx: 8, dy: 2.5, anchor: 'start' } },
      { id: 'GILIV', name: 'GILIV', alt: '2000', altFt: 2000, pos: giliv, label: { dx: 8, dy: -2, anchor: 'start' } },
      { id: 'EH567', name: 'EH567', altFt: 2000, pos: eh567, label: { dx: 8, dy: 2.5, anchor: 'start' } },
      { id: 'EH584', name: 'EH584', altFt: 1346, pos: eh584, label: { dx: -7, dy: -2.5, anchor: 'end' } },
      { id: 'RWY21', name: 'RWY21', altFt: 74, pos: rwy21, label: { dx: -7, dy: 2.5, anchor: 'end' } }
    ];
  })();

  // EHO DME reference calibrated to the start value (distance from EH594 = 9.9 NM).
  const EHO_REF = (() => {
    const rwy = ROUTE_POINTS[ROUTE_POINTS.length - 1].pos;
    const d = Math.hypot(rwy.x, rwy.y) || 1;
    return { x: rwy.x * (START_DME / d), y: rwy.y * (START_DME / d) };
  })();
  const RUNWAY_ELEV = 74;
  const START_WP_INDEX = 3; // BESTI is the first active waypoint from EH594

  /* ------------------------------------------------------------------------
     Checklist checks (single source of truth)
     ------------------------------------------------------------------------ */
  const CHECKS = {
    baro: (s) => s.baro.capt === TARGET_QNH && s.baro.fo === TARGET_QNH,
    nav: (s) => s.nav.active === ILS_FREQ && s.nav.crs === ILS_CRS,
    autobrake: (s) => s.autobrake === '3',
    gear: (s) => s.gear.position === 'down' && s.gear.handle === 'down',
    flaps: (s) => (s.flaps === 30 || s.flaps === 40) && flapSettled(s),
    speedbrake: (s) => s.speedbrake === 'ARMED',
    start: (s) => s.start.eng1 === 'CONT' && s.start.eng2 === 'CONT',
    lights: (s) => s.lights.left === true && s.lights.right === true,
    transponder: (s) => s.transponder === 'TA/RA'
  };

  const LANDING_IDS = ['start', 'speedbrake', 'gear', 'flaps'];
  const LANDING_SIG = {
    start: (s) => s.start.eng1 + '|' + s.start.eng2,
    speedbrake: (s) => s.speedbrake,
    gear: (s) => s.gear.handle + '|' + s.gear.position,
    flaps: (s) => s.flaps + '|' + (flapSettled(s) ? 'settled' : 'moving')
  };

  /* ------------------------------------------------------------------------
     Checklist item content
     ------------------------------------------------------------------------ */
  const APPROACH_ITEMS = [
    {
      id: 'baro', control: 'baro', label: 'ALTIMETERS', expect: 'QNH 1008',
      title: 'Altimeters', focusExpect: 'QNH 1008 hPa · CAPT and linked F/O',
      instruction: 'Both altimeters start at STD. At EH594 switch to QNH: set 1008 hPa on the BARO knob next to CRS. The F/O altimeter follows the Captain. Drag the knob down, scroll, or focus it and use the arrow keys. Clicking pushes STD.',
      hint: 'Drag the BARO knob down five steps, scroll down while hovering over it, or press the down arrow five times. If the readout says STD, rotate the knob to leave standard pressure and set QNH 1008; F/O is linked.',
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
      hint: 'From OFF, click the knob three times, or click the 3 label beside the dial. The green AUTO BRAKE lamp confirms it is armed.',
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
      instruction: 'Raise the speed brake lever one detent from OFF to ARMED. Do not pull it past ARMED into FLIGHT DETENT for the approach.',
      hint: 'Drag the silver lever up one detent, or simply click it: it snaps between OFF and ARMED.',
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
      hint: 'Both switch levers should sit against CONT. A correct highlighted control is verified without changing it.',
      done: 'Engine start switches verified in CONT.'
    },
    {
      id: 'speedbrake', control: 'speedbrake', label: 'SPEED BRAKE', expect: 'Verify ARMED',
      title: 'Speed brake', focusExpect: 'Lever in ARMED detent',
      instruction: 'Verify the speed brake lever is in ARMED. Click the lever — or this checklist row — to confirm.',
      hint: 'The lever should rest on ARMED, not OFF or pulled up to FLIGHT DETENT. Click it once to verify without moving it.',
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
  const APPROACH_MAP = Object.fromEntries(APPROACH_ITEMS.map((it) => [it.id, it]));
  const LANDING_MAP = Object.fromEntries(LANDING_ITEMS.map((it) => [it.id, it]));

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
    return {
      baro: { capt: 1013, fo: 1013, captStd: true, foStd: true, prevCapt: TARGET_QNH, prevFo: TARGET_QNH },
      nav: { active: '113.60', standby: '109.75', crs: 80 },
      autobrake: 'OFF',
      gear: { handle: 'up', position: 'up', transit: null, timer: 0 },
      flaps: 5,
      flapPos: flapTravelFor(5),
      speedbrake: 'OFF',
      start: { eng1: 'FLT', eng2: 'FLT' },
      lights: { left: false, right: false },
      transponder: 'TA/RA',
      mcp: {
        spd: START_IAS, hdg: START_HDG, alt: START_MCP_ALT, vs: START_VS, at: true,
        modes: {
          atMode: 'MCP SPD',
          rollMode: 'HDG SEL',
          rollArmed: null,
          pitchMode: 'V/S',
          pitchArmed: null,
          cmdA: true, cmdB: false, cws: false,
          app: false, vorloc: false,
          locCaptured: false, gsCaptured: false,
          altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null, vsArmed: false, cwsSide: null
        }
      }
    };
  }

  let state = freshState();
  let guided = null; // replaced by resetRun()
  let paused = false;

  const sim = {
    t: 0,
    x: 0, y: 0, // NM east / north of EH594
    alt: START_ALT, ias: START_IAS, iasRate: 0,
    hdg: START_HDG, roll: 0, pitch: 0.9,
    vs: START_VS, gs: 238, tas: 226, track: START_HDG,
    n1: 42.6, manualN1: 42.6,
    fmcSpeed: 210, activeWp: START_WP_INDEX,
    nextDist: BESTI_DIST, dme: START_DME,
    locDots: 0, locRate: 0, prevLocDots: 0, locLat: 0, locAng: 0, gsDots: 0, ilsAlong: 0,
    vnavPathAlt: START_ALT, vnavSlope: 0, vnavDots: 0,
    prevWpDist: null, wpApproaching: false,
    cmdVs: START_VS, cmdBank: 0, fdPitchPx: 0, fdRollPx: 0,
    altAlert: 'none', modeSig: { at: 'MCP SPD', roll: 'HDG SEL', pitch: 'V/S', ap: 'CMD' },
    modeTimes: { at: -99, roll: -99, pitch: -99, ap: -99 },
    lastFrame: 0, lastDisplay: 0
  };

  function resetSim() {
    Object.assign(sim, {
      t: 0, x: 0, y: 0, alt: START_ALT, ias: START_IAS, iasRate: 0,
      hdg: START_HDG, roll: 0, pitch: 0.9, vs: START_VS, gs: 238, tas: 226, track: START_HDG,
      n1: 42.6, manualN1: 42.6, fmcSpeed: 210, activeWp: START_WP_INDEX,
      nextDist: BESTI_DIST, dme: START_DME, locDots: 0, locRate: 0, prevLocDots: 0, locLat: 0, locAng: 0, gsDots: 0, ilsAlong: 0,
      vnavPathAlt: START_ALT, vnavSlope: 0, vnavDots: 0, prevWpDist: null, wpApproaching: false,
      cmdVs: START_VS, cmdBank: 0, fdPitchPx: 0, fdRollPx: 0, altAlert: 'none',
      modeSig: { at: 'MCP SPD', roll: 'HDG SEL', pitch: 'V/S', ap: 'CMD' },
      modeTimes: { at: -99, roll: -99, pitch: -99, ap: -99 },
      lastFrame: 0, lastDisplay: 0
    });
  }

  function newGuided() {
    return {
      mode: 'guided', phase: 'approach',
      done: {}, verified: {}, verifiedSig: {},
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
    'pfdHorizon', 'pfdSpeedTrend', 'pfdBankPointer', 'pfdBankScale', 'pfdSlipSkid', 'pfdSpeedLimits', 'pfdTas', 'pfdMach', 'pfdIlsId', 'pfdDme', 'fdPitchBar', 'fdRollBar',
    'pfdLocPtr', 'pfdGsPtr', 'pfdVnavPtr', 'pfdVnavScale', 'pfdVnavDev', 'pfdSelAltBox', 'pfdAltBox', 'pfdVsBug',
    'spdBugMcp', 'spdBugVref', 'altBug', 'pfdIas', 'pfdAlt', 'pfdQnh', 'pfdVs', 'pfdSelSpd', 'pfdSelAlt',
    'pfdGs', 'pfdVsPtr', 'pfdIlsScale', 'pfdHdgBug', 'pfdProc',
    'pfpHdg', 'pfdCrs', 'pfdRa', 'pfdFlaps', 'pfdVref', 'pfdIlsDev', 'fmaAt', 'fmaRoll', 'fmaPitch', 'fmaAp',
    'fmaRollArmed', 'fmaPitchArmed', 'fmaAp2', 'fmaHlAt', 'fmaHlRoll', 'fmaHlPitch', 'fmaHlAp',
    'ndRoseTicks', 'ndRings', 'ndCourse', 'ndRoute', 'ndRouteLine', 'ndRoutePoints',
    'ndFreq', 'ndCrs', 'ndDme',
    'ndWpt', 'ndWptName', 'ndWptAlt', 'ndWptDme', 'ndWptMapName', 'ndGs', 'ndTas', 'ndNext', 'ndProc', 'ndMode', 'ndWind', 'ndWindArrow', 'ndRxLabel',
    'ndHdgTop', 'ndHdgBug',
    'eng1Gauge', 'eng2Gauge', 'egt1Gauge', 'egt2Gauge', 'n2_1Gauge', 'n2_2Gauge',
    'egt1', 'egt2', 'n2_1', 'n2_2', 'ff1', 'ff2', 'duFlaps', 'duFlapGate',
    'gearHandle', 'gearLightNose', 'gearLightLeft', 'gearLightRight', 'gearStatus',
    'abKnob', 'abLabels', 'abDisplay', 'abLamp', 'abNote',
    'xpdrKnob', 'xpdrModes', 'baroCapt', 'baroCaptKnob',
    'navActive', 'navStandby', 'navXfer', 'navCrsReadout', 'navCrsKnob',
    'sbArmedLabel', 'sbDownLabel', 'sbFltLabel', 'sbHandle', 'sbStatus',
    'flapReadout', 'flapHandle', 'flapDetents', 'flapNeedle', 'flapGaugeValue',
    'toastStack', 'captionText', 'drawerToggle', 'drawerClose', 'drawerScrim', 'sidePanel',
    'phaseSteps', 'sideEyebrow', 'sideTitle', 'progressCount', 'progressLabel', 'sideSub',
    'briefChips', 'progressFill', 'sideBody', 'focusCard', 'freeCard', 'checklistList',
    'sideNote', 'sideFoot', 'hudDme', 'hudDmeValue', 'completeModal', 'modalClose', 'completeTitle',
    'completeFlapText', 'statTime', 'statItems', 'statHints', 'statConfig',
    'modalAgain', 'modalFree', 'modeGuided', 'modeFree', 'soundBtn', 'resetBtn', 'pauseBtn', 'pauseText'
  ];
  const dom = Object.fromEntries(domIds.map((id) => [id, document.getElementById(id)]));

  /* ------------------------------------------------------------------------
     WebAudio sound engine
     ------------------------------------------------------------------------ */
  const sound = {
    ctx: null, master: null, muted: false,
    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return true;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ctx.destination);
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return true;
      } catch (err) { this.ctx = null; return false; }
    },
    tone(freq, dur, type = 'sine', gain = 0.08, delay = 0, slideTo = null) {
      if (this.muted || !this.ensure()) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(this.master);
      osc.start(t0); osc.stop(t0 + dur + 0.03);
    },
    noise(dur, gain = 0.05, delay = 0, freq = 1800) {
      if (this.muted || !this.ensure()) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + delay;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buf;
      const filt = ctx.createBiquadFilter(); filt.type = 'bandpass'; filt.frequency.value = freq; filt.Q.value = 0.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filt); filt.connect(g); g.connect(this.master);
      src.start(t0);
    },
    click() { this.noise(0.025, 0.045, 0, 2600); this.tone(1250, 0.025, 'square', 0.022); },
    toggle() { this.tone(520, 0.04, 'triangle', 0.06, 0, 320); this.noise(0.035, 0.05, 0, 1600); },
    lever() { this.tone(170, 0.07, 'triangle', 0.09, 0, 95); this.noise(0.05, 0.06, 0, 900); },
    starter() { this.noise(0.5, 0.07, 0, 320); this.tone(58, 0.48, 'sawtooth', 0.055, 0, 98); },
    clunk() { this.tone(86, 0.17, 'sine', 0.2, 0, 48); this.noise(0.09, 0.11, 0, 380); },
    gearStart() {
      if (this.muted || !this.ensure()) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator(); osc.type = 'sawtooth';
      const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 380;
      const g = ctx.createGain();
      osc.frequency.setValueAtTime(52, t0);
      osc.frequency.linearRampToValueAtTime(74, t0 + 1.8);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.09);
      g.gain.setValueAtTime(0.07, t0 + 1.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.05);
      osc.connect(filt); filt.connect(g); g.connect(this.master);
      osc.start(t0); osc.stop(t0 + 2.1);
      this.noise(0.07, 0.08, 0, 700);
    },
    itemDone() { this.tone(880, 0.11, 'sine', 0.075); this.tone(1318.5, 0.16, 'sine', 0.075, 0.09); },
    chime() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.34, 'sine', 0.095, i * 0.13));
    },
    warn() { this.tone(190, 0.16, 'sawtooth', 0.07); this.tone(150, 0.18, 'sawtooth', 0.07, 0.18); },
    identStation() {
      const morse = { E: '.', H: '....', O: '---' };
      const dot = 0.075, dash = 0.225, intra = 0.075, gap = 0.21, lead = 0.04;
      let t = lead;
      const canPlay = !this.muted && this.ensure();
      const ctx = this.ctx;
      for (const ch of ILS_IDENT) {
        const code = morse[ch];
        for (const sym of code) {
          const d = sym === '.' ? dot : dash;
          if (canPlay) {
            const t0 = ctx.currentTime + t;
            const osc = ctx.createOscillator(); const g = ctx.createGain();
            osc.type = 'sine'; osc.frequency.setValueAtTime(720, t0);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.008);
            g.gain.setValueAtTime(0.12, t0 + d - 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
            osc.connect(g); g.connect(this.master);
            osc.start(t0); osc.stop(t0 + d + 0.02);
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
        const lr = r - 10.5;
        const lx = cx + lr * c, ly = cy + lr * s + 2.4;
        labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" fill="#f2f2f2" font-size="7" font-weight="700" text-anchor="middle">${i}</text>`;
      }
    }
    // Green N1 command bug at 90 % (reference EIS green chevron).
    let bug = '';
    if (g.n1) {
      const a = (162 * Math.PI) / 180;
      const ux = Math.cos(a), uy = Math.sin(a), tx = -uy, ty = ux;
      const tipx = cx + ux * (r + 1), tipy = cy + uy * (r + 1);
      const bx = cx + ux * (r + 7), by = cy + uy * (r + 7);
      const w1x = bx + tx * 4, w1y = by + ty * 4, w2x = bx - tx * 4, w2y = by - ty * 4;
      bug = `<path d="M ${w1x.toFixed(1)} ${w1y.toFixed(1)} L ${tipx.toFixed(1)} ${tipy.toFixed(1)} L ${w2x.toFixed(1)} ${w2y.toFixed(1)}" fill="none" stroke="#50ff46" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    // Red maximum ticks at the left end of every scale.
    const red1a = (172 * Math.PI) / 180, red2a = (178 * Math.PI) / 180;
    const red = `<line x1="${(cx + (r + 1) * Math.cos(red1a)).toFixed(1)}" y1="${(cy + (r + 1) * Math.sin(red1a)).toFixed(1)}" x2="${(cx + (r + 5) * Math.cos(red1a)).toFixed(1)}" y2="${(cy + (r + 5) * Math.sin(red1a)).toFixed(1)}" stroke="#ff4b3e" stroke-width="1.6" stroke-linecap="round"/>
      <line x1="${(cx + (r + 1) * Math.cos(red2a)).toFixed(1)}" y1="${(cy + (r + 1) * Math.sin(red2a)).toFixed(1)}" x2="${(cx + (r + 5) * Math.cos(red2a)).toFixed(1)}" y2="${(cy + (r + 5) * Math.sin(red2a)).toFixed(1)}" stroke="#ff4b3e" stroke-width="1.6" stroke-linecap="round"/>`;
    return `<path id="${g.prefix}Sector" d="" fill="#8c7f93" opacity=".55"/>
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 0 ${cx + r} ${cy}" fill="none" stroke="#f2f2f2" stroke-width="1.7" stroke-linecap="round"/>
      ${ticks}${labels}${bug}${red}
      <line id="${g.prefix}Ptr" x1="${cx}" y1="${cy}" x2="${cx + r}" y2="${cy}" stroke="#f7fafc" stroke-width="1.6" stroke-linecap="round"/>`;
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
      const len = absP === 10 || absP === 20 ? 32 : absP === 30 ? 22 : 20;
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
    });
    dom.eng1N1 = document.getElementById('eng1N1');
    dom.eng2N1 = document.getElementById('eng2N1');

    // EIS flap position dial (9 detents over 315 degrees, UP at left).
    const fcx = 184, fcy = 320, fr = 26;
    let gate = '';
    for (let i = 0; i < FLAP_VALUES.length; i++) {
      const a = ((180 + (i * 315) / (FLAP_VALUES.length - 1)) * Math.PI) / 180;
      const c = Math.cos(a), s = Math.sin(a);
      gate += `<line x1="${(fcx + (fr - 3) * c).toFixed(1)}" y1="${(fcy + (fr - 3) * s).toFixed(1)}" x2="${(fcx + fr * c).toFixed(1)}" y2="${(fcy + fr * s).toFixed(1)}" stroke="#f2f2f2" stroke-width="${i === 0 || i === 8 ? 1.6 : 1.1}"/>`;
      const lr = fr - 7.6;
      gate += `<text x="${(fcx + lr * c).toFixed(1)}" y="${(fcy + lr * s + 1.8).toFixed(1)}" fill="#38d9f5" font-size="4.9" font-weight="700" text-anchor="middle">${FLAP_LABELS[i]}</text>`;
    }
    gate += '<g id="duFlapPtr" transform="rotate(-90 184 320)"><polygon points="184,306 180.3,314.5 187.7,314.5" fill="#f2f2f2" stroke="#020406" stroke-width=".6"/></g>';
    dom.duFlapGate.innerHTML = gate;
    dom.duFlapPtr = document.getElementById('duFlapPtr');

    // Autobrake selector labels
    dom.abLabels.innerHTML = AB_POSITIONS.map((pos, i) => {
      const a = (i * 60 * Math.PI) / 180;
      const x = 54 + Math.sin(a) * 43, y = 60 - Math.cos(a) * 43;
      return `<button type="button" class="ab-pos${pos === 'RTO' ? ' rto' : ''}" data-ab="${pos}" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px" title="Select autobrake ${pos}">${pos}</button>`;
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

  const FLAP_MAX_SPEED = { 0: 340, 1: 250, 2: 250, 5: 250, 10: 210, 15: 200, 25: 190, 30: 175, 40: 166 };
  const MIN_MANEUVER_SPEED = [211, 191, 181, 171, 171, 161, 151, 146, 141];

  function renderPFD() {
    const ias = sim.ias, alt = sim.alt, hdg = sim.hdg;
    const m = state.mcp, md = m.modes;
    const vnavActive = md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
    const selectedSpeed = vnavActive ? sim.fmcSpeed : m.spd;

    // Moving artificial horizon (upper 278 px only; lower region is black).
    dom.pfdHorizon.setAttribute('transform', `translate(140 138) rotate(${(-sim.roll).toFixed(2)}) translate(0 ${(sim.pitch * 3.6).toFixed(1)})`);
    dom.pfdBankPointer.setAttribute('transform', `rotate(${sim.roll.toFixed(2)} 140 138)`);
    if (dom.pfdSlipSkid) dom.pfdSlipSkid.setAttribute('transform', 'translate(0 0)');

    // Flight director command bars follow the FD commands.
    const aoa = aoaFor(ias);
    const cmdPitch = gammaFor(sim.cmdVs, sim.gs) + aoa;
    const pitchErr = cmdPitch - sim.pitch;
    const rollErr = sim.cmdBank - sim.roll;
    const showPitchFd = !md.cws && md.pitchMode && md.pitchMode !== 'CWS P';
    const showRollFd = !md.cws && md.rollMode && md.rollMode !== 'CWS R';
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
    const flapIdx = clamp(Math.round(flapDisplayIndex(state)), 0, FLAP_VALUES.length - 1);
    const maxSpeed = Math.min(340, FLAP_MAX_SPEED[flapVal] != null ? FLAP_MAX_SPEED[flapVal] : 340, state.gear.position === 'down' ? 270 : 340);
    const yMax = clamp(138 - (maxSpeed - ias) * SPD_PX, 34, 264);
    const minSpeed = MIN_MANEUVER_SPEED[flapIdx] != null ? MIN_MANEUVER_SPEED[flapIdx] : 146;
    const yMin = clamp(138 - (minSpeed - ias) * SPD_PX, 34, 264);
    let limits = '';
    for (let y = 34, k = 0; y < yMax - 0.5; y += 4, k++) {
      const h = Math.min(4, yMax - y);
      limits += `<rect x="55.2" y="${y.toFixed(1)}" width="4.6" height="${h.toFixed(1)}" fill="${k % 2 ? '#000000' : '#ff3030'}"/>`;
    }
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
    if (dom.pfdSpeedLimits) dom.pfdSpeedLimits.innerHTML = limits;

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
    const vrefY = clamp(138 - (vrefFor(flapVal) - ias) * SPD_PX, 34, 264);
    dom.spdBugVref.setAttribute('transform', `translate(0 ${(vrefY - 138).toFixed(1)})`);
    dom.pfdIas.textContent = String(Math.round(ias));
    dom.pfdSelSpd.textContent = pad(Math.round(selectedSpeed), 3);

    // Altitude tape. Displayed altitude follows the selected pressure setting;
    // labels every 200 ft with 20 ft minor graduations, numeric readout in 20 ft steps.
    const ALT_PX = 0.38;
    const baroSelected = state.baro.captStd ? 1013 : state.baro.capt;
    const indAlt = alt + (baroSelected - TARGET_QNH) * 30;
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
      dom.pfdVsBug.setAttribute('transform', `translate(0 ${(clamp(vsToY(m.vs), 38, 260) - 138).toFixed(1)})`);
    }

    // Secondary readouts: GS/TAS in lower compass area, QNH, REF speed, conditional RA.
    dom.pfdGs.textContent = `GS ${Math.round(sim.gs)}`;
    if (dom.pfdTas) dom.pfdTas.textContent = `TAS ${Math.round(sim.tas)}`;
    const ra = alt - RUNWAY_ELEV;
    if (ra > 2500) {
      dom.pfdRa.style.display = 'none';
      dom.pfdRa.textContent = '';
    } else {
      dom.pfdRa.style.display = '';
      dom.pfdRa.textContent = `RA ${Math.max(0, roundTo(ra, 10))}`;
    }
    dom.pfdCrs.textContent = `CRS ${pad(state.nav.crs, 3)}`;
    dom.pfdVref.textContent = `REF ${vrefFor(flapVal)}`;
    const soundSpeed = 38.967 * Math.sqrt(273.15 - 2);
    const mach = sim.tas / soundSpeed;
    if (dom.pfdMach) dom.pfdMach.textContent = mach >= 0.4 ? mach.toFixed(2).replace(/^0/, '') : '';
    const pfdIlsTuned = state.nav.active === ILS_FREQ && state.nav.crs === ILS_CRS;
    dom.pfdProc.textContent = pfdIlsTuned ? 'ILS X' : 'IPTAS 2F';
    dom.pfdProc.style.display = pfdIlsTuned ? '' : 'none';
    dom.pfdCrs.style.display = pfdIlsTuned ? '' : 'none';
    if (dom.pfdIlsId) {
      dom.pfdIlsId.style.display = pfdIlsTuned ? '' : 'none';
      if (pfdIlsTuned) dom.pfdIlsId.textContent = `${ILS_IDENT} ${state.nav.active}`;
    }
    if (dom.pfdDme) {
      dom.pfdDme.style.display = pfdIlsTuned ? '' : 'none';
      if (pfdIlsTuned) dom.pfdDme.textContent = `DME ${sim.dme.toFixed(1)}`;
    }

    // ILS and VNAV deviation scales and diamond pointers.
    const ilsTuned = state.nav.active === ILS_FREQ && state.nav.crs === ILS_CRS;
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
    dom.pfdGsPtr.style.display = (ilsTuned && !vnavDriving) ? '' : 'none';
    if (ilsTuned) {
      const loc = clamp(sim.locDots, -3, 3);
      dom.pfdLocPtr.setAttribute('transform', `translate(${(loc * 14).toFixed(1)} 0)`);
      setPtrStyle(dom.pfdLocPtr.querySelector('path'), Math.abs(sim.locDots) <= 2.5);
      if (!vnavDriving) {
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
    const wp = ROUTE_POINTS[sim.activeWp];
    if (!wp) return null;
    const dist = Math.hypot(wp.pos.x - sim.x, wp.pos.y - sim.y);
    return { wp, dist };
  }

  function renderND() {
    const n = state.nav, md = state.mcp.modes;
    const trk = sim.track;
    const tas = Math.round(sim.tas);
    const gs = Math.round(sim.gs);
    const trueTrkRad = ((trk + VAR_DEG) * Math.PI) / 180;
    const sinT = Math.sin(trueTrkRad), cosT = Math.cos(trueTrkRad);
    dom.ndRoseTicks.setAttribute('transform', `rotate(${(-trk).toFixed(2)} ${ND_CX} ${ND_CY})`);
    const courseVisible = n.active === ILS_FREQ && n.crs === ILS_CRS;
    dom.ndCourse.style.display = courseVisible ? '' : 'none';
    dom.ndCourse.setAttribute('transform', `rotate(${(n.crs - trk).toFixed(2)} ${ND_CX} ${ND_CY})`);
    if (dom.ndHdgBug) {
      dom.ndHdgBug.setAttribute('transform', `rotate(${(state.mcp.hdg - trk).toFixed(2)} ${ND_CX} ${ND_CY})`);
      dom.ndHdgBug.style.display = '';
    }
    dom.ndFreq.textContent = n.active;
    dom.ndCrs.textContent = `${pad(n.crs, 3)}°`;
    dom.ndDme.textContent = sim.dme.toFixed(1);
    dom.ndGs.textContent = `GS ${gs}`;
    dom.ndTas.textContent = `TAS ${tas}`;
    dom.ndProc.textContent = courseVisible ? 'ILS X' : 'IPTAS 2F';
    dom.ndMode.textContent = 'MAP';
    if (dom.ndRxLabel) dom.ndRxLabel.textContent = n.active === ILS_FREQ ? 'ILS 1' : 'VOR 1';
    dom.ndHdgTop.innerHTML = `TRK ${pad(mod(Math.round(trk), 360), 3)} <tspan fill="#50ff46">MAG</tspan>`;
    dom.ndWind.textContent = `${WIND_DIR}°/${WIND_SPD}`;
    const windRel = mod(WIND_DIR - trk, 360);
    if (dom.ndWindArrow) dom.ndWindArrow.setAttribute('transform', `rotate(${(windRel - 45).toFixed(1)} 56 23)`);

    // Track-up moving map centered on the simulated airplane position.
    const acX = sim.x, acY = sim.y;
    const project = (p) => {
      const rx = p.x - acX, ry = p.y - acY;
      const right = rx * cosT - ry * sinT;
      const forward = rx * sinT + ry * cosT;
      return { x: ND_CX + right * ND_SCALE, y: ND_CY - forward * ND_SCALE };
    };
    const next = activeNextWaypoint();
    const activeId = next ? next.wp.id : '';
    const routePts = [];
    ROUTE_POINTS.forEach((wp) => {
      const s = project(wp.pos);
      routePts.push(`${s.x.toFixed(1)},${s.y.toFixed(1)}`);
      const g = dom.wpGroups && dom.wpGroups[wp.id];
      if (g) {
        g.setAttribute('transform', `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`);
        g.style.display = wp.id === activeId ? 'none' : '';
      }
    });
    dom.ndRouteLine.setAttribute('points', routePts.join(' '));
    if (next) {
      const ap = project(next.wp.pos);
      dom.ndWpt.setAttribute('transform', `translate(${ap.x.toFixed(1)} ${ap.y.toFixed(1)})`);
      if (dom.ndWptMapName) dom.ndWptMapName.textContent = next.wp.name;
      dom.ndWptName.textContent = next.wp.name;
      if (dom.ndWptAlt) dom.ndWptAlt.textContent = next.wp.alt || '';
      dom.ndWptDme.textContent = `${next.dist.toFixed(1)} NM`;
      dom.ndNext.textContent = `${next.wp.name} ${next.dist.toFixed(1)} NM`;
    } else {
      dom.ndWpt.setAttribute('transform', 'translate(-999 -999)');
      dom.ndNext.textContent = '---';
    }
    if (dom.hudDmeValue) dom.hudDmeValue.textContent = sim.dme.toFixed(1);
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
    dom.egt1.textContent = String(Math.round(egt1));
    dom.egt2.textContent = String(Math.round(egt2));
    dom.n2_1.textContent = n2a.toFixed(1);
    dom.n2_2.textContent = n2b.toFixed(1);
    dom.ff1.textContent = ff1.toFixed(2);
    dom.ff2.textContent = ff2.toFixed(2);

    const flapIdx = flapIndexForTravel(state.flapPos);
    dom.duFlaps.textContent = flapsLabel(flapDisplayValue());
    const rot = (flapIdx * 315) / (FLAP_VALUES.length - 1) - 90;
    if (dom.duFlapPtr) dom.duFlapPtr.setAttribute('transform', `rotate(${rot.toFixed(1)} 184 320)`);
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
    const at = md.atMode || '';
    const atColor = at === 'ARM' ? '#f2f2f2' : at ? '#50ff46' : '#f2f2f2';
    const cwsRoll = !md.cws && md.rollMode === 'CWS R';
    const cwsPitch = !md.cws && md.pitchMode === 'CWS P';
    const roll = md.cws ? '' : (md.rollMode || '');
    const pitch = md.cws ? '' : (md.pitchMode || '');
    const rollArmed = md.cws ? '' : (md.rollArmed || '');
    let pitchArmed = md.cws ? '' : (md.pitchArmed || '');
    if (!md.cws && md.vsArmed && md.pitchMode === 'ALT HOLD' && !pitchArmed.includes('V/S')) {
      pitchArmed = pitchArmed ? pitchArmed + ' V/S' : 'V/S';
    }
    let ap = '', ap2 = '', apColor = '#50ff46';
    if (md.cws) {
      ap = 'CWS R';
      ap2 = 'CWS P';
      apColor = '#ffb629';
    } else if (apOn) {
      if (md.locCaptured && (md.cmdA !== md.cmdB)) {
        ap = 'SINGLE CH';
        apColor = '#ffb629';
      } else {
        ap = 'CMD';
      }
    } else {
      ap = 'FD';
    }
    dom.fmaAt.textContent = at;
    dom.fmaRoll.textContent = roll;
    dom.fmaPitch.textContent = pitch;
    dom.fmaAp.textContent = ap;
    dom.fmaRollArmed.textContent = rollArmed;
    dom.fmaPitchArmed.textContent = pitchArmed;
    dom.fmaAp2.textContent = ap2;
    dom.fmaAt.setAttribute('fill', atColor);
    dom.fmaRoll.setAttribute('fill', cwsRoll ? '#ffb629' : (roll ? '#50ff46' : '#f2f2f2'));
    dom.fmaPitch.setAttribute('fill', cwsPitch ? '#ffb629' : (pitch ? '#50ff46' : '#f2f2f2'));
    dom.fmaAp.setAttribute('fill', apColor);
    dom.fmaAp2.setAttribute('fill', apColor);
    dom.fmaRollArmed.setAttribute('fill', '#f2f2f2');
    dom.fmaPitchArmed.setAttribute('fill', '#f2f2f2');
    // FCOM mode-change highlight: box the engaged mode for 10 s after engagement.
    const sig = { at, roll, pitch, ap };
    const hl = { at: dom.fmaHlAt, roll: dom.fmaHlRoll, pitch: dom.fmaHlPitch, ap: dom.fmaHlAp };
    ['at', 'roll', 'pitch', 'ap'].forEach((k) => {
      if (sim.modeSig[k] !== sig[k]) {
        if (sig[k]) sim.modeTimes[k] = sim.t;
        sim.modeSig[k] = sig[k];
      }
      const show = !!sig[k] && sim.t - sim.modeTimes[k] >= 0 && sim.t - sim.modeTimes[k] < 10;
      hl[k].style.display = show ? '' : 'none';
      if (show) hl[k].setAttribute('stroke', k === 'at' ? atColor : (k === 'ap' ? apColor : (sig[k] === 'CWS R' || sig[k] === 'CWS P' ? '#ffb629' : '#50ff46')));
    });
  }

  function mcpButtonLit(key) {
    const md = state.mcp.modes, m = state.mcp;
    switch (key) {
      case 'n1': return md.atMode === 'N1';
      case 'speed': return md.atMode === 'MCP SPD';
      case 'vnav': return md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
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
      default: return false;
    }
  }

  function renderMCP() {
    const m = state.mcp, md = m.modes;
    const vnavActive = md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
    dom.mcpSpd.textContent = vnavActive ? '' : pad(m.spd, 3);
    dom.mcpHdg.textContent = pad(m.hdg, 3);
    dom.mcpAlt.textContent = String(m.alt);
    const vsVisible = md.pitchMode === 'V/S' || md.pitchArmed === 'V/S' || md.vsArmed;
    dom.mcpVs.textContent = vsVisible ? ((m.vs > 0 ? '+' : '') + m.vs) : '';
    dom.mcpAt.classList.toggle('lit', m.at);
    dom.mcpAt.setAttribute('aria-pressed', String(m.at));
    dom.mcpAt.textContent = m.at ? 'A/T ARM' : 'A/T OFF';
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
    knobState(dom.mcpVsKnob, -135 + ((m.vs + 6000) / 12000) * 270, m.vs, `${m.vs} feet per minute`);
    renderFMA();
  }

  /* ------------------------------------------------------------------------
     Flight dynamics + automatic flight (AFDS / A/T)
     ------------------------------------------------------------------------ */
  function angleDiff(target, current) {
    return mod(target - current + 180, 360) - 180;
  }

  function windVec() {
    const toTrue = ((WIND_DIR + VAR_DEG + 180) * Math.PI) / 180;
    return { e: Math.sin(toTrue) * WIND_SPD, n: Math.cos(toTrue) * WIND_SPD };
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
    if (state.speedbrake === 'FLT') cd0 += SPEEDBRAKE_CD0_DELTA;
    const weightN = AIRCRAFT_WEIGHT_KG * G0;
    const cl = weightN / Math.max(1, q * WING_AREA_M2);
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
    const weightN = AIRCRAFT_WEIGHT_KG * G0;
    const dragN = dragForceN(ias, altFt);
    const thrustN = dragN + weightN * flightPathSin(vsFpm, sim.gs);
    return n1FromThrust(thrustN, altFt);
  }

  function selectedAltTrue() {
    const baro = state.baro.captStd ? 1013 : state.baro.capt;
    return state.mcp.alt - (baro - TARGET_QNH) * 30;
  }

  function updateIlsGeometry() {
    const rwy = ROUTE_POINTS[ROUTE_POINTS.length - 1].pos;
    const inboundTrue = ((ILS_CRS + VAR_DEG) * Math.PI) / 180;
    const outboundTrue = inboundTrue + Math.PI;
    const outX = Math.sin(outboundTrue), outY = Math.cos(outboundTrue);
    const dx = sim.x - rwy.x, dy = sim.y - rwy.y;
    const along = dx * outX + dy * outY;
    const rightX = Math.cos(inboundTrue), rightY = -Math.sin(inboundTrue);
    const lat = dx * rightX + dy * rightY;
    const ang = along > 1 ? (Math.atan2(lat, along) * 180) / Math.PI : (lat >= 0 ? 90 : -90);
    sim.ilsAlong = along;
    sim.locLat = lat;
    sim.locAng = ang;
    sim.locDots = clamp(-ang / 0.6, -3, 3);
    const dist = Math.max(0.1, along);
    const pathAlt = RUNWAY_ELEV + dist * Math.tan((3 * Math.PI) / 180) * 6076;
    sim.ilsPathAlt = pathAlt;
    const gsAngle = (Math.atan2(sim.alt - pathAlt, dist * 6076) * 180) / Math.PI;
    sim.gsDots = clamp(gsAngle / 0.15, -3, 3);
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
    sim.dme = Math.hypot(sim.x - EHO_REF.x, sim.y - EHO_REF.y);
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
    const prevAlt = prev.altFt != null ? prev.altFt : START_ALT;
    const nextAlt = next.altFt != null ? next.altFt : prevAlt;
    let pathAlt = prevAlt + (nextAlt - prevAlt) * frac;
    let slope = (nextAlt - prevAlt) / Math.max(0.1, len);
    const mcpTrue = selectedAltTrue();
    // A climbing/descending VNAV path is constrained by the selected MCP
    // altitude: once the path would cross the MCP altitude, VNAV levels there
    // (VNAV ALT) instead of following the path through the selected altitude.
    if (state.mcp.modes.pitchMode === 'VNAV ALT') {
      pathAlt = mcpTrue;
      slope = 0;
    } else if (slope < 0 && pathAlt < mcpTrue) {
      pathAlt = mcpTrue;
      slope = 0;
    } else if (slope > 0 && pathAlt > mcpTrue) {
      pathAlt = mcpTrue;
      slope = 0;
    }
    sim.vnavPathAlt = pathAlt;
    sim.vnavSlope = slope;
    sim.vnavDots = (sim.alt - pathAlt) / 120;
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
    const radiusNm = (tasMps * tasMps / (9.80665 * Math.tan((25 * Math.PI) / 180))) / 1852;
    const look = clamp(radiusNm * 0.9, 0.55, 2.2);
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
    const target = lnavLookaheadPoint();
    const dx = target.x - sim.x, dy = target.y - sim.y;
    if (Math.hypot(dx, dy) < 0.03) return sim.hdg;
    const trackTrue = (Math.atan2(dx, dy) * 180) / Math.PI;
    return headingForTrackTrue(trackTrue);
  }

  function vnavTargetVs() {
    const vsPath = (sim.vnavSlope || 0) * Math.max(60, sim.gs) / 60;
    const corr = (sim.vnavPathAlt - sim.alt) * 8;
    return clamp(vsPath + corr, -3000, 3000);
  }

  function updateAltitudeAlert() {
    const m = state.mcp, md = m.modes;
    if (md.gsCaptured || flapDisplayValue() >= 25) { sim.altAlert = 'none'; return; }
    const diff = selectedAltTrue() - sim.alt;
    const abs = Math.abs(diff);
    if (abs >= 300 && abs <= 900) {
      const toward = (diff > 0 && sim.vs > 50) || (diff < 0 && sim.vs < -50);
      sim.altAlert = toward ? 'acquire' : 'deviation';
    } else {
      sim.altAlert = 'none';
    }
  }

  function updateModeLogic() {
    const m = state.mcp, md = m.modes;
    const apOn = md.cmdA || md.cmdB;
    const ilsTuned = state.nav.active === ILS_FREQ && state.nav.crs === ILS_CRS;
    if (md.rollMode === 'LNAV' && sim.activeWp === ROUTE_POINTS.length - 1 && sim.nextDist < 0.2) {
      md.rollMode = apOn ? 'CWS R' : null; // LNAV disconnects at the end of the active route
    }

    if (!m.at) {
      md.atMode = '';
    }
    if (md.cws) {
      md.atMode = m.at ? md.atMode : '';
      return;
    }

    // Localizer and glideslope arming/capture (APP or VOR LOC).
    if (!ilsTuned) {
      if (md.locCaptured || md.gsCaptured || md.app || md.vorloc) {
        md.locCaptured = false; md.gsCaptured = false; md.app = false; md.vorloc = false;
        if (md.rollMode === 'VOR/LOC') md.rollMode = apOn ? 'CWS R' : null;
        if (md.pitchMode === 'G/S') {
          md.pitchMode = 'ALT HOLD'; md.altHoldAlt = sim.alt;
          if (m.at) md.atMode = 'MCP SPD';
        }
      }
      md.rollArmed = null; md.pitchArmed = null;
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

    if (ilsTuned && md.rollArmed === 'VOR/LOC' && !md.locCaptured && sim.ilsAlong > 0.3 && Math.abs(sim.locDots) <= 0.9 && Math.abs(angleDiff(sim.hdg, ILS_CRS)) < 45) {
      md.locCaptured = true;
      md.rollMode = 'VOR/LOC';
      md.rollArmed = null;
      if (md.app && !md.gsCaptured) md.pitchArmed = 'G/S';
    }
    if (ilsTuned && md.pitchArmed === 'G/S' && md.locCaptured && !md.gsCaptured && sim.ilsAlong > 0.3 && Math.abs(sim.gsDots) <= 0.7) {
      md.gsCaptured = true;
      md.pitchArmed = null;
      md.pitchMode = 'G/S';
      md.altHoldAlt = null;
      md.vsArmed = false;
      if (m.at) md.atMode = 'MCP SPD';
      if (md.locCaptured) md.app = false;
    }

    // Automatic altitude capture and level-off (referenced to Captain's baro).
    const selTrue = selectedAltTrue();
    const diff = selTrue - sim.alt;
    const absDiff = Math.abs(diff);
    if (md.pitchMode === 'V/S' || md.pitchMode === 'MCP SPD') {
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
    if (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD') {
      if (absDiff <= 25 && Math.abs(sim.vs) <= 120) {
        md.pitchMode = 'VNAV ALT';
        md.altHoldAlt = selTrue;
        md.vnavAltMCP = m.alt;
      }
    }
    if (md.pitchMode === 'VNAV ALT') {
      if (md.altHoldAlt == null) md.altHoldAlt = selTrue;
      if (md.vnavAltMCP == null) md.vnavAltMCP = m.alt;
      if (Math.abs(m.alt - md.vnavAltMCP) > 50) {
        md.pitchMode = 'VNAV PTH';
        md.altHoldAlt = null;
        md.vnavAltMCP = null;
        if (m.at) md.atMode = 'FMC SPD';
      }
    }
    if (md.pitchMode !== 'ALT HOLD') md.altHoldMCP = null;
    if (md.pitchMode !== 'VNAV ALT') md.vnavAltMCP = null;
    if (md.atMode === 'RETARD' && sim.n1 <= idleN1ForConfig() + 1) md.atMode = 'ARM';
    if (!m.at) md.atMode = '';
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
    updateModeLogic();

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
      } else if (md.rollMode === 'VOR/LOC') {
        hasRoll = true;
        const desiredOffset = clamp(-42 * sim.locLat, -28, 28);
        const desiredTrack = mod(ILS_CRS + desiredOffset, 360);
        const trackErr = angleDiff(desiredTrack, sim.track);
        cmdBank = Math.abs(trackErr) < 0.15 ? 0 : clamp(trackErr * 3.2, -25, 25);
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
        const weightN = AIRCRAFT_WEIGHT_KG * G0;
        const tNow = thrustFromN1(sim.n1, sim.alt);
        const dNow = dragForceN(sim.ias, sim.alt);
        const sinGammaEq = clamp((tNow - dNow) / weightN, -0.35, 0.35);
        const vsEq = sinGammaEq * Math.max(60, sim.gs) * 101.27;
        cmdVs = clamp(vsEq + (sim.ias - m.spd) * 80, -4000, 3000);
      } else if (pm === 'VNAV PTH' || pm === 'VNAV SPD') {
        hasPitch = true;
        cmdVs = vnavTargetVs();
      } else if (pm === 'VNAV ALT') {
        hasPitch = true;
        const hold = md.altHoldAlt != null ? md.altHoldAlt : selectedAltTrue();
        cmdVs = clamp((hold - sim.alt) * 4, -1500, 1500);
        if (Math.abs(hold - sim.alt) < 3 && Math.abs(sim.vs) < 40) cmdVs = 0;
      } else if (pm === 'G/S') {
        hasPitch = true;
        const dist = Math.max(0.3, sim.ilsAlong);
        const pathAlt = RUNWAY_ELEV + dist * 318.5;
        cmdVs = clamp(-sim.gs * 5.307 + (pathAlt - sim.alt) * 10, -2200, 1000);
      }
    } else {
      cmdBank = Math.abs(sim.roll) <= 6 ? 0 : sim.roll;
    }
    sim.cmdBank = cmdBank;
    sim.cmdVs = cmdVs;

    // Autothrottle thrust target: solve the energy balance for the N1 that
    // holds the current path/speed, then add a speed-error correction.
    const idleN1 = idleN1ForConfig();
    const n1Need = requiredN1(sim.ias, sim.vs, sim.alt);
    let n1Cmd;
    if (!m.at) {
      n1Cmd = sim.manualN1;
      md.atMode = '';
    } else {
      if (md.atMode === 'MCP SPD') n1Cmd = n1Need + (m.spd - sim.ias) * 2.0;
      else if (md.atMode === 'FMC SPD') n1Cmd = n1Need + (sim.fmcSpeed - sim.ias) * 2.0;
      else if (md.atMode === 'N1') n1Cmd = maxClimbN1(sim.alt);
      else if (md.atMode === 'RETARD' || md.atMode === 'ARM') n1Cmd = idleN1;
      else n1Cmd = sim.n1;
    }
    n1Cmd = clamp(n1Cmd, idleN1, 95);
    sim.n1 += clamp(n1Cmd - sim.n1, -8 * s, 8 * s);

    // Aircraft response to AP/FD commands.
    if (apCmd && !cws) {
      if (hasRoll) sim.roll += clamp(cmdBank - sim.roll, -8 * s, 8 * s);
      else { sim.roll += clamp(0 - sim.roll, -8 * s, 8 * s); }
      if (hasPitch) sim.vs += (cmdVs - sim.vs) * Math.min(1, 2.0 * s);
      else sim.vs += (0 - sim.vs) * Math.min(1, 0.05 * s);
    } else if (cws) {
      sim.roll += clamp((Math.abs(sim.roll) <= 6 ? 0 : sim.roll) - sim.roll, -7 * s, 7 * s);
      // CWS holds the existing pitch attitude (vertical speed here).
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

    // Altitude and airspeed integration.
    sim.alt = clamp(sim.alt + (sim.vs * s) / 60, RUNWAY_ELEV, 41000);
    if (sim.alt <= RUNWAY_ELEV + 0.5 && sim.vs < 0) { sim.alt = RUNWAY_ELEV; sim.vs = 0; }
    const weightN = AIRCRAFT_WEIGHT_KG * G0;
    const accelMps2 = (thrustFromN1(sim.n1, sim.alt) - dragForceN(sim.ias, sim.alt) - weightN * flightPathSin(sim.vs, sim.gs)) / AIRCRAFT_WEIGHT_KG;
    const iasRate = clamp(accelMps2 / 0.514444, -4, 4);
    sim.iasRate += (iasRate - sim.iasRate) * Math.min(1, 2.5 * s);
    sim.ias = clamp(sim.ias + iasRate * s, 90, 340);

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
    sim.pitch = clamp(gammaFor(sim.vs, sim.gs) + aoaFor(sim.ias), -15, 30);
    updateIlsGeometry();
    updateRouteProgress();
    updateVnavPath();
    updateAltitudeAlert();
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
    dom.baroCapt.textContent = state.baro.captStd ? 'STD' : String(state.baro.capt);
    dom.baroCapt.classList.toggle('std', state.baro.captStd);
    dom.baroCaptKnob.setAttribute('aria-valuenow', String(state.baro.capt));
    dom.baroCaptKnob.setAttribute('aria-valuetext', state.baro.captStd ? 'Standard pressure 1013 hectopascals, linked to first officer' : `${state.baro.capt} hectopascals, linked to first officer`);
    dom.baroCaptKnob.style.setProperty('--rot', (-135 + ((state.baro.capt - QNH_MIN) / (QNH_MAX - QNH_MIN)) * 270).toFixed(1) + 'deg');

    const n = state.nav;
    dom.navActive.textContent = n.active;
    dom.navStandby.textContent = n.standby;
    dom.navCrsReadout.textContent = `CRS ${pad(n.crs, 3)}°`;
    dom.navCrsKnob.setAttribute('aria-valuenow', String(n.crs));
    dom.navCrsKnob.setAttribute('aria-valuetext', `Course ${pad(n.crs, 3)} degrees`);
    dom.navCrsKnob.style.setProperty('--rot', n.crs.toFixed(1) + 'deg');
  }

  function renderAutoBrake() {
    const pos = state.autobrake, idx = AB_POSITIONS.indexOf(pos);
    dom.abDisplay.textContent = pos;
    dom.abDisplay.classList.toggle('armed', pos !== 'OFF');
    dom.abLamp.classList.toggle('on', pos !== 'OFF');
    dom.abNote.textContent = pos === 'OFF' ? 'Selector OFF' : pos === 'RTO' ? 'Takeoff only · in-flight unavailable' : pos === 'MAX' ? 'Max deceleration · pull-out' : `Decel rate ${pos} · armed`;
    dom.abKnob.style.setProperty('--rot', (idx * 60).toFixed(1) + 'deg');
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
    // Speed brake
    const sb = state.speedbrake;
    dom.sbHandle.dataset.pos = sb === 'FLT' ? 'flt' : sb.toLowerCase();
    dom.sbHandle.setAttribute('aria-valuenow', String(Math.max(0, SB_POSITIONS.indexOf(sb))));
    dom.sbHandle.setAttribute('aria-valuetext', speedbrakeLabel(sb));
    dom.sbStatus.textContent = speedbrakeLabel(sb);
    dom.sbArmedLabel.classList.toggle('active', sb === 'ARMED');
    dom.sbDownLabel.classList.toggle('active', sb === 'OFF');
    dom.sbFltLabel.classList.toggle('active', sb === 'FLT');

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
      dom.duFlapPtr.setAttribute('transform', `rotate(${rot.toFixed(1)} 184 320)`);
    }
    if (dom.pfdFlaps) dom.pfdFlaps.textContent = `FLAPS ${flapsLabel(displayed)}`;
    if (dom.pfdVref) dom.pfdVref.textContent = `VREF ${vrefFor(displayed)}`;
    const gaugePanel = dom.flapNeedle && dom.flapNeedle.closest('.flap-gauge-panel');
    if (gaugePanel) gaugePanel.classList.toggle('moving', moving);
    const flapSection = dom.flapHandle && dom.flapHandle.closest('.flap-section');
    if (flapSection) flapSection.classList.toggle('moving', moving);
  }

  function renderControls() {
    renderGear();
    renderBaroNav();
    renderAutoBrake();
    renderTransponder();
    renderSwitches();
    renderLevers();
  }

  /* ------------------------------------------------------------------------
     Shared UI helpers + guided timer
     ------------------------------------------------------------------------ */
  let gearDrag = null, sbDrag = null, flapDrag = null;
  let suppressClick = { gear: 0, sb: 0, flap: 0, start: 0 };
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
      case 'baro': return `QNH ${s.baro.captStd ? 'STD' : s.baro.capt}`;
      case 'nav': return `${s.nav.active} · ${pad(s.nav.crs, 3)}°`;
      case 'autobrake': return s.autobrake === 'OFF' ? 'OFF' : `${s.autobrake} armed`;
      case 'gear': return s.gear.transit ? 'IN TRANSIT' : (s.gear.position === 'down' && s.gear.handle === 'down') ? '3 GREEN' : 'UP';
      case 'flaps': return flapSettled(s) ? `FLAPS ${flapsLabel(s.flaps)}` : `FLAPS ${flapsLabel(flapDisplayValue(s))} · TRANSIT`;
      case 'speedbrake': return speedbrakeLabel(s.speedbrake);
      case 'start': return `E1 ${s.start.eng1} · E2 ${s.start.eng2}`;
      case 'lights': return `L ${s.lights.left ? 'ON' : 'OFF'} · R ${s.lights.right ? 'ON' : 'OFF'}`;
      case 'transponder': return s.transponder;
      default: return '';
    }
  }

  function approachAllDone() { return APPROACH_IDS.every((id) => guided.done[id]); }
  function landingAllVerified() { return LANDING_IDS.every((id) => guided.verified[id]); }
  function approachNextId() { return APPROACH_IDS.find((id) => !guided.done[id]) || null; }
  function landingNextId() { return LANDING_IDS.find((id) => !guided.verified[id]) || null; }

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
    if (paused || guided.finished || !landingAllVerified()) { cancelFinish(); return; }
    if (guided.finishTimer) return;
    const token = ++guided.finishToken;
    guided.finishTimer = setTimeout(() => {
      guided.finishTimer = null;
      if (token !== guided.finishToken || paused) return;
      if (guided.mode !== 'guided' || guided.phase !== 'landing' || !landingAllVerified() || guided.finished) return;
      completeGuided();
    }, 900);
  }

  function hintKey(phase, id) { return phase + ':' + id; }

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

  function renderFocusCard() {
    const fc = dom.focusCard;
    if (guided.mode !== 'guided') { fc.hidden = true; fc.innerHTML = ''; return; }
    fc.hidden = false;
    fc.className = 'focus-card';

    if (guided.phase === 'approach') {
      if (approachAllDone()) {
        fc.classList.add('done');
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">9 / 9</span> APPROACH COMPLETE</div>
          <h3 class="focus-title">Configured for the approach</h3>
          <p class="focus-text">All nine approach items are complete. Run the landing checklist to verify the four critical items before landing.</p>
          <div class="focus-actions"><button class="btn green focus-cta" type="button" data-action="run-landing">Run landing checklist</button></div>`;
        return;
      }
      const id = guided.focusId;
      const item = APPROACH_MAP[id];
      if (!item) return;
      const done = !!guided.done[id];
      const idx = APPROACH_IDS.indexOf(id);
      const key = hintKey('approach', id);
      const open = guided.hintOpen.has(key);
      if (done) fc.classList.add('done');
      fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${idx + 1} / 9</span> ${done ? 'APPROACH · ITEM COMPLETE' : 'NEXT ITEM · APPROACH'}</div>
        <h3 class="focus-title">${item.title}</h3>
        <div class="focus-expect"><i></i>${item.focusExpect}</div>
        <p class="focus-text">${item.instruction}</p>
        <div class="focus-actions">
          <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        </div>
        <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint}</div>`;
      return;
    }

    // Landing verification phase
    if (landingAllVerified()) {
      fc.classList.add('done');
      if (guided.finished) {
        fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">4 / 4</span> FLOW COMPLETE</div>
          <h3 class="focus-title">Approach and landing complete</h3>
          <p class="focus-text">Configuration verified: flaps set, autobrake 3, speed brake armed and three green. Practice again, or keep exploring in free play.</p>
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
    fc.classList.add(done ? 'done' : 'landing');
    fc.innerHTML = `<div class="focus-eyebrow"><span class="focus-step-num">${idx + 1} / 4</span> ${done ? 'VERIFIED' : 'VERIFY'} · LANDING</div>
      <h3 class="focus-title">${item.title}</h3>
      <div class="focus-expect"><i></i>${item.focusExpect}</div>
      <p class="focus-text">${item.instruction}</p>
      <div class="focus-actions">
        <button class="btn-hint" type="button" data-action="hint" aria-expanded="${open}">${HINT_ICON}${open ? 'Hide hint' : 'Show hint'}</button>
        <span class="verify-chip">${CHECK_ICON} Click correct control</span>
      </div>
      <div class="focus-hint${open ? ' show' : ''}"><b>Hint:</b> ${item.hint}</div>`;
  }

  function renderChecklist() {
    const list = dom.checklistList;
    if (guided.mode === 'free') {
      list.hidden = true;
      list.innerHTML = '';
      return;
    }
    list.hidden = false;
    const landing = guided.phase === 'landing';
    const ids = landing ? LANDING_IDS : APPROACH_IDS;
    const map = landing ? LANDING_MAP : APPROACH_MAP;
    list.innerHTML = ids.map((id) => {
      const item = map[id];
      const done = landing ? !!guided.verified[id] : !!guided.done[id];
      const active = guided.focusId === id;
      const cls = ['check-row'];
      if (landing) cls.push('verify');
      if (done) cls.push('done');
      if (active) cls.push('active');
      const stateStr = landing && done ? 'VERIFIED' : stateText(id);
      return `<li><button class="${cls.join(' ')}" type="button" data-item="${id}" aria-current="${active ? 'step' : 'false'}">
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
    if (guided.mode !== 'free') { card.innerHTML = ''; return; }
    const s = state;
    const gearVal = s.gear.transit ? 'TRANSIT' : (s.gear.position === 'down' && s.gear.handle === 'down') ? '3 GREEN' : 'UP';
    const tiles = [
      { name: 'BARO', val: `${s.baro.captStd ? 'STD' : s.baro.capt}`, ok: CHECKS.baro(s) },
      { name: 'NAV', val: `${s.nav.active}·${pad(s.nav.crs, 3)}°`, ok: CHECKS.nav(s) },
      { name: 'AUTOBRAKE', val: s.autobrake, ok: s.autobrake !== 'OFF' },
      { name: 'GEAR', val: gearVal, ok: gearVal === '3 GREEN' },
      { name: 'FLAPS', val: flapSettled(s) ? flapsLabel(s.flaps) : `${flapsLabel(flapDisplayValue(s))}·TRANSIT`, ok: (s.flaps === 30 || s.flaps === 40) && flapSettled(s) },
      { name: 'SPD BRAKE', val: speedbrakeLabel(s.speedbrake), ok: s.speedbrake === 'ARMED' },
      { name: 'START', val: `${s.start.eng1}/${s.start.eng2}`, ok: CHECKS.start(s) },
      { name: 'LIGHTS', val: `L ${s.lights.left ? 'ON' : 'OFF'} R ${s.lights.right ? 'ON' : 'OFF'}`, ok: CHECKS.lights(s) },
      { name: 'XPDR', val: s.transponder, ok: s.transponder === 'TA/RA' }
    ];
    card.innerHTML = `<h3>Cockpit sandbox</h3>
      <p>Every lever, switch, knob and button is live. No scoring, no prompts — experiment and watch the instruments respond.</p>
      <h4>LIVE AIRCRAFT CONFIG</h4>
      <div class="config-grid">${tiles.map((t) => `<div class="config-tile"><span>${t.name}</span><b class="${t.ok ? 'ok' : 'warn'}">${t.val}</b></div>`).join('')}</div>
      <h4>TRY THIS</h4>
      <ul class="free-try">
        <li><b>Disarm the autobrake</b> and watch the AUTO BRAKE lamp go out.</li>
        <li><b>Raise the gear</b> and watch the lights turn red in transit, then go dark.</li>
        <li><b>Sweep the flaps</b> through all nine detents and follow the pointer on the engine display (EIS).</li>
        <li><b>Fly the MCP</b> — turn heading, speed, altitude and V/S; engage HDG SEL, V/S, ALT HOLD, LVL CHG, VNAV or APP and watch the aircraft, PFD attitude, cues and FMA respond.</li>
        <li><b>Deploy the speed brake</b> to FLIGHT DETENT at altitude and watch drag increase, required N1 rise and speed decay if the A/T reaches its limit.</li>
      </ul>`;
  }

  function renderSidebar() {
    const free = guided.mode === 'free';
    const landing = guided.mode === 'guided' && guided.phase === 'landing';

    if (free) {
      dom.phaseSteps.innerHTML = '<span class="free-pill"><i></i> Free play · all controls live</span>';
      dom.sideEyebrow.textContent = 'SANDBOX · NO SCORING';
      dom.sideTitle.textContent = 'Free play';
      dom.sideSub.textContent = 'All controls are live. Explore the cockpit, change the configuration and watch the instruments respond.';
      const okCount = APPROACH_IDS.filter((id) => CHECKS[id](state)).length;
      dom.progressCount.textContent = `${okCount} / 9`;
      dom.progressLabel.textContent = 'configured';
      dom.progressFill.style.width = `${(okCount / 9) * 100}%`;
      dom.briefChips.innerHTML = '<span>ALL CONTROLS LIVE</span><span>NO SCORING</span><span>UNOFFICIAL TRAINER</span>';
    } else if (!landing) {
      const doneCount = APPROACH_IDS.filter((id) => guided.done[id]).length;
      dom.phaseSteps.innerHTML = `<div class="step active"><b>1</b>Approach</div><div class="step"><b>2</b>Landing</div>`;
      dom.sideEyebrow.textContent = 'PHASE 1 OF 2';
      dom.sideTitle.textContent = 'Approach checklist';
      dom.sideSub.textContent = 'At EH594, the QNH-switch fix, PF calls for the approach checklist. PM reads each item and sets or verifies the control.';
      dom.progressCount.textContent = `${doneCount} / 9`;
      dom.progressLabel.textContent = 'complete';
      dom.progressFill.style.width = `${(doneCount / 9) * 100}%`;
      dom.briefChips.innerHTML = '<span>EHEH · IPTAS 2F</span><span>109.75 · EHO</span><span>QNH 1008</span><span>VREF 146 kt</span>';
    } else {
      const verCount = LANDING_IDS.filter((id) => guided.verified[id]).length;
      dom.phaseSteps.innerHTML = `<div class="step done"><b>✓</b>Approach</div><div class="step ${guided.finished ? 'done' : 'active'}"><b>${guided.finished ? '✓' : '2'}</b>Landing</div>`;
      dom.sideEyebrow.textContent = 'PHASE 2 OF 2 · VERIFY';
      dom.sideTitle.textContent = 'Landing checklist';
      dom.sideSub.textContent = 'Four critical items to verify before landing. Click a correct highlighted control — or its checklist row — to confirm it.';
      dom.progressCount.textContent = `${verCount} / 4`;
      dom.progressLabel.textContent = 'verified';
      dom.progressFill.style.width = `${(verCount / 4) * 100}%`;
      dom.briefChips.innerHTML = `<span>EHEH · IPTAS 2F</span><span>109.75 · EHO</span><span>QNH 1008</span><span>VREF ${vrefFor(state.flaps)} kt</span>`;
    }

    dom.freeCard.hidden = !free;
    dom.sideNote.hidden = free;
    renderFreeCard();
    renderFocusCard();
    renderChecklist();
    renderCoach();
    renderSideFoot();
  }

  function renderCoach() {
    $$('[data-control]').forEach((el) => el.classList.remove('coach-target'));
    if (guided.mode !== 'guided' || guided.finished) return;
    let id = null;
    if (guided.phase === 'approach') {
      if (!approachAllDone()) id = guided.focusId;
    } else if (!landingAllVerified()) {
      id = guided.focusId;
    }
    if (!id) return;
    const item = guided.phase === 'landing' ? LANDING_MAP[id] : APPROACH_MAP[id];
    if (!item) return;
    $$(`[data-control="${item.control}"]`).forEach((target) => target.classList.add('coach-target'));
  }

  function renderSideFoot() {
    if (guided.mode === 'free') {
      dom.sideFoot.innerHTML = `<span class="foot-note">All controls live · no scoring</span><button class="foot-btn" type="button" data-action="guided">Back to guided</button>`;
    } else {
      dom.sideFoot.innerHTML = `<span class="foot-note">Unofficial familiarization trainer. Never for real flight.</span><button class="foot-btn" type="button" data-action="reset" title="Restart the guided scenario">↺ Restart</button>`;
    }
  }

  function renderCaption() {
    let text;
    if (guided.mode === 'free') {
      text = 'Free play — every control is live';
    } else if (guided.phase === 'approach') {
      if (approachAllDone()) text = 'Approach checklist complete — run the landing checklist';
      else {
        const it = APPROACH_MAP[guided.focusId];
        text = it ? `Approach checklist — ${it.title}` : 'Approach checklist';
      }
    } else if (guided.finished) {
      text = 'Landing checklist complete — three green, stable and ready';
    } else if (landingAllVerified()) {
      text = 'Landing checklist verified — completing flow';
    } else {
      const it = LANDING_MAP[guided.focusId];
      text = it ? `Landing verification — ${it.title}` : 'Landing verification';
    }
    dom.captionText.textContent = paused ? `Paused — ${text}` : text;
  }

  function renderAll() {
    renderMCP();
    renderDisplays();
    renderControls();
    renderSidebar();
    renderCaption();
  }

  /* ------------------------------------------------------------------------
     Guided flow changes, verification, completion
     ------------------------------------------------------------------------ */
  function handleChange() {
    if (guided.mode === 'free') {
      renderAll();
      return;
    }

    if (guided.phase === 'approach') {
      const newly = [];
      APPROACH_IDS.forEach((id) => {
        const ok = CHECKS[id](state);
        if (ok && !guided.done[id]) { guided.done[id] = true; newly.push(id); }
        else if (!ok && guided.done[id]) { guided.done[id] = false; }
      });
      if (newly.length) {
        if (approachAllDone()) sound.chime(); else sound.itemDone();
        newly.forEach((id) => toast(`<b>${APPROACH_MAP[id].title}</b> — ${APPROACH_MAP[id].done}`, 'ok'));
      }
      if (guided.done[guided.focusId]) {
        const next = approachNextId();
        if (next) guided.focusId = next;
      }
    } else if (guided.phase === 'landing') {
      const invalidated = [];
      LANDING_IDS.forEach((id) => {
        if (guided.verified[id] && LANDING_SIG[id](state) !== guided.verifiedSig[id]) {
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
    return guided.mode === 'guided' && guided.phase === 'landing' &&
      LANDING_IDS.indexOf(id) !== -1 && !guided.verified[id] && CHECKS[id](state);
  }

  function tryVerify(id) {
    if (guided.mode !== 'guided' || guided.phase !== 'landing') return false;
    const item = LANDING_MAP[id];
    if (!item) return false;
    if (guided.verified[id]) {
      guided.focusId = id;
      sound.click();
      renderAll();
      return true;
    }
    if (!CHECKS[id](state)) {
      guided.focusId = id;
      sound.warn();
      toast(`<b>${item.title}</b> is not ready — ${FIX_TEXT[id]}.`, 'warn');
      renderAll();
      return false;
    }
    guided.verified[id] = true;
    guided.verifiedSig[id] = LANDING_SIG[id](state);
    sound.itemDone();
    toast(`<b>${item.title}</b> — ${item.done}`, 'ok');
    const next = landingNextId();
    if (next) guided.focusId = next;
    if (landingAllVerified()) scheduleFinish();
    renderAll();
    return true;
  }

  function runLandingChecklist() {
    if (guided.mode !== 'guided' || guided.phase !== 'approach') return;
    if (!approachAllDone()) return;
    cancelFinish();
    guided.phase = 'landing';
    guided.verified = {};
    guided.verifiedSig = {};
    guided.focusId = 'start';
    guided.finished = false;
    clearToasts();
    setDrawer(false);
    sound.toggle();
    toast('<b>Landing checklist</b> — verify the four critical items. Click each highlighted control once.', 'info', 3800);
    renderAll();
  }

  function completeGuided() {
    if (guided.finished) return;
    guided.finished = true;
    guided.finishTimer = null;
    pauseTimer();
    sound.chime();
    dom.statTime.textContent = fmtTime(guided.elapsedMs);
    dom.statItems.textContent = '13 / 13';
    dom.statHints.textContent = String(guided.hintCount);
    dom.statConfig.textContent = `F${flapsLabel(state.flaps)} · AB${state.autobrake}`;
    dom.completeFlapText.textContent = `Flaps ${flapsLabel(state.flaps)}`;
    dom.completeTitle.textContent = 'Landing checklist complete';
    setDrawer(false);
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
    sound.click();
  }

  function enterFreePlay() {
    if (guided.mode === 'free') return;
    closeModal();
    cancelFinish();
    guided.freeSnapshot = deepCopy(state);
    pauseTimer();
    guided.mode = 'free';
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
      state = snap;
      guided.freeSnapshot = null;
    }
    guided.mode = 'guided';
    clearToasts();
    syncModeButtons();
    renderAll();
    if (guided.finished) {
      // Completed run: stay paused until a control changes.
    } else if (guided.phase === 'landing' && landingAllVerified()) {
      startTimer();
      scheduleFinish();
    } else {
      startTimer();
    }
    sound.toggle();
  }

  function resetRun(silent = false) {
    if (guided) cancelFinish();
    Object.keys(startTimers).forEach((k) => {
      if (startTimers[k]) clearTimeout(startTimers[k]);
      startTimers[k] = null;
    });
    paused = false;
    closeModal();
    setDrawer(false);
    clearToasts();
    state = freshState();
    guided = newGuided();
    resetSim();
    // TA/RA is selected before takeoff and remains selected for the flight, so
    // the approach checklist starts with the transponder item already verified.
    if (CHECKS.transponder(state)) guided.done.transponder = true;
    syncModeButtons();
    renderSoundBtn();
    renderPauseBtn();
    startTimer();
    renderAll();
    if (!silent) sound.toggle();
  }

  /* ------------------------------------------------------------------------
     Knob / slider binding
     ------------------------------------------------------------------------ */
  function bindKnob(el, opts) {
    const step = opts.step || 1;
    const norm = (v) => {
      let x = Math.round(v / step) * step;
      if (opts.wrap) x = mod(x, opts.wrap);
      else x = clamp(x, opts.min != null ? opts.min : -Infinity, opts.max != null ? opts.max : Infinity);
      return x;
    };
    let drag = null;
    const applyDelta = (dir, mult = 1) => {
      const cur = opts.get();
      const next = norm(cur + dir * step * mult);
      if (next !== cur) opts.apply(next);
    };

    el.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      e.preventDefault();
      try { el.focus({ preventScroll: true }); } catch (err) { el.focus(); }
      drag = { id: e.pointerId, y: e.clientY, start: opts.get(), moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = drag.y - e.clientY;
      if (!drag.moved && Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      const next = norm(drag.start + dy * opts.sensitivity);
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
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
      if (dir) applyDelta(dir, e.shiftKey ? 5 : 1);
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      let handled = true;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') applyDelta(1, e.shiftKey ? 5 : 1);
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
  function setBaro(which, value) {
    if (which !== 'capt' && which !== 'fo') return;
    const v = clamp(Math.round(value), QNH_MIN, QNH_MAX);
    const b = state.baro;
    if (b.capt === v && !b.captStd) return;
    // F/O altimeter is linked to the Captain's BARO setting.
    b.captStd = false; b.foStd = false;
    b.capt = v; b.fo = v;
    b.prevCapt = v; b.prevFo = v;
    sound.click();
    handleChange();
  }

  // EFIS BARO knob push: selects standard pressure (STD, 1013 hPa); push again returns to QNH.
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

  function setCrs(value) {
    const v = mod(Math.round(value), 360);
    if (state.nav.crs === v) return;
    state.nav.crs = v;
    sound.click();
    handleChange();
  }

  function roundVs(v) {
    const raw = clamp(Math.round(v), -7900, 6000);
    return Math.abs(raw) < 1000 ? clamp(Math.round(raw / 50) * 50, -950, 950) : clamp(Math.round(raw / 100) * 100, -7900, 6000);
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

  function setMcpValue(key, value) {
    const m = state.mcp, md = m.modes;
    const vnavActive = md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
    if (key === 'spd' && vnavActive) return; // MCP IAS/MACH selector is inoperative while the window is blank
    let v;
    if (key === 'spd') v = clamp(Math.round(value), 100, 340);
    else if (key === 'hdg') v = mod(Math.round(value), 360);
    else if (key === 'alt') v = clamp(roundTo(value, 100), 0, 41000);
    else v = roundVs(value);
    if (m[key] === v) return;

    if (key === 'vs') {
      if (md.pitchMode === 'G/S') {
        sound.warn();
        toast('<b>V/S</b> — inhibited after glideslope capture.', 'warn', 2400);
        return;
      }
      const holdingSelected = md.pitchMode === 'ALT HOLD' && md.altHoldMCP != null && md.altHoldMCP === m.alt;
      if (holdingSelected && !md.vsArmed) {
        sound.warn();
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
      sound.warn();
      toast('<b>Autobrake RTO</b> — RTO is for takeoff only. In flight the selector will not arm RTO; select 1, 2, 3 or MAX.', 'warn', 3200);
      dom.abKnob.classList.remove('spring');
      void dom.abKnob.offsetWidth;
      dom.abKnob.classList.add('spring');
      setTimeout(() => dom.abKnob.classList.remove('spring'), 460);
      return;
    }
    if (state.autobrake === pos) return;
    state.autobrake = pos;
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
  function pressMcpMode(key) {
    const m = state.mcp, md = m.modes;
    const ilsTuned = state.nav.active === ILS_FREQ && state.nav.crs === ILS_CRS;

    // Pushing a command-mode switch while CWS is engaged returns to CMD A with that mode.
    if (md.cws && ['n1', 'speed', 'vnav', 'lvlchg', 'hdgSel', 'lnav', 'vorloc', 'app', 'altHld', 'vsMode'].includes(key)) {
      md.cws = false;
      md.cwsSide = null;
      md.cmdA = true;
    }
    const apOn = md.cmdA || md.cmdB;
    const keepGsArmed = (val) => (md.pitchArmed === 'G/S' ? 'G/S' : val);
    const fallbackPitch = () => {
      md.pitchMode = apOn ? 'CWS P' : null;
      md.altHoldAlt = null;
      md.vsArmed = false;
      if (md.pitchArmed === 'V/S') md.pitchArmed = md.app && !md.gsCaptured ? 'G/S' : null;
      if (m.at) md.atMode = 'ARM';
    };
    const fallbackRoll = () => {
      md.rollMode = apOn ? 'CWS R' : null;
    };

    switch (key) {
      case 'n1': {
        if (!m.at) { sound.warn(); toast('<b>N1</b> — A/T ARM switch is OFF.', 'warn', 2200); return; }
        if (md.atMode === 'N1') {
          md.atMode = 'ARM';
        } else {
          const compatible = md.pitchMode === 'MCP SPD' || md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
          if (!compatible) {
            sound.warn();
            toast(`<b>N1</b> — not compatible with ${md.pitchMode || 'the current pitch mode'}. A/T remains in ${md.atMode || 'ARM'}.`, 'warn', 2800);
            return;
          }
          md.atMode = 'N1';
        }
        break;
      }
      case 'speed': {
        if (!m.at) { sound.warn(); toast('<b>SPEED</b> — A/T ARM switch is OFF.', 'warn', 2200); return; }
        if (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT') {
          sound.warn();
          toast('<b>SPEED</b> — MCP speed mode is not compatible with VNAV. Deselect VNAV first.', 'warn', 2800);
          return;
        }
        md.atMode = md.atMode === 'MCP SPD' ? 'ARM' : 'MCP SPD';
        break;
      }
      case 'vnav': {
        const active = md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT';
        if (active) {
          fallbackPitch();
        } else {
          if (md.gsCaptured) { sound.warn(); toast('<b>VNAV</b> — terminated by glideslope capture.', 'warn', 2400); return; }
          md.pitchMode = 'VNAV PTH';
          md.altHoldAlt = null;
          md.vsArmed = false;
          md.pitchArmed = keepGsArmed(null);
          if (m.at) md.atMode = 'FMC SPD';
        }
        break;
      }
      case 'lvlchg': {
        if (md.gsCaptured) { sound.warn(); toast('<b>LVL CHG</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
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
        if (md.pitchMode === 'G/S') { sound.warn(); toast('<b>V/S</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
        if (md.pitchMode === 'V/S') {
          fallbackPitch();
        } else {
          const holdingSelected = md.pitchMode === 'ALT HOLD' && md.altHoldMCP != null && md.altHoldMCP === m.alt && !md.vsArmed;
          if (holdingSelected) {
            sound.warn();
            toast('<b>V/S</b> — inhibited while ALT HOLD is active at the selected altitude. Select a new MCP altitude first.', 'warn', 3200);
            return;
          }
          md.pitchMode = 'V/S';
          md.altHoldAlt = null;
          md.vsArmed = false;
          md.pitchArmed = keepGsArmed(null);
          m.vs = roundVs(sim.vs);
          if (m.at && md.atMode !== 'N1' && md.atMode !== 'FMC SPD') md.atMode = 'MCP SPD';
        }
        break;
      }
      case 'altHld': {
        if (md.pitchMode === 'ALT HOLD') {
          const holdingSelected = md.altHoldMCP != null && md.altHoldMCP === m.alt;
          if (!holdingSelected) fallbackPitch();
          else { sound.click(); renderMCP(); renderDisplays(); return; }
        } else {
          if (md.gsCaptured) { sound.warn(); toast('<b>ALT HLD</b> — inhibited after glideslope capture.', 'warn', 2400); return; }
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
          if (distanceToActiveLeg() > 3) {
            sound.warn();
            toast('<b>LNAV</b> — engagement criteria not met: more than 3 NM from the active route.', 'warn', 2800);
            return;
          }
          md.rollMode = 'LNAV';
          if (md.rollArmed === 'LNAV') md.rollArmed = null;
        }
        break;
      }
      case 'vorloc': {
        if (!ilsTuned) {
          sound.warn();
          toast('<b>VOR LOC</b> — tune NAV1 to ILS 109.75 and set CRS 212 first.', 'warn', 2800);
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
        if (!ilsTuned) {
          sound.warn();
          toast('<b>APP</b> — tune NAV1 to ILS 109.75 and set CRS 212 first.', 'warn', 2800);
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
        if (md.cmdA) {
          md.cmdA = false; md.cmdB = false; md.cws = false; md.cwsSide = null;
          sound.warn();
          toast('<b>Autopilot</b> — disengaged. Flight director guidance remains.', 'info', 2200);
        } else if (md.cmdB) {
          if (md.app || md.locCaptured) { md.cmdA = true; }
          else { md.cmdA = true; md.cmdB = false; }
          md.cws = false; md.cwsSide = null;
        } else {
          md.cmdA = true; md.cmdB = false; md.cws = false; md.cwsSide = null;
        }
        break;
      }
      case 'cmdB': {
        if (md.cmdB) {
          md.cmdA = false; md.cmdB = false; md.cws = false; md.cwsSide = null;
          sound.warn();
          toast('<b>Autopilot</b> — disengaged. Flight director guidance remains.', 'info', 2200);
        } else if (md.cmdA) {
          if (md.app || md.locCaptured) { md.cmdB = true; }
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
          md.cmdA = false; md.cmdB = false;
          md.cws = true; md.cwsSide = side;
        }
        break;
      }
      default:
        return;
    }
    sound.click();
    renderMCP();
    renderDisplays();
  }

  function pressXfer() {
    const n = state.nav;
    const tmp = n.active;
    n.active = n.standby;
    n.standby = tmp;
    sound.toggle();
    if (n.active === ILS_FREQ) sound.identStation();
    toast(`<b>NAV transfer</b> — active ${n.active}, standby ${n.standby}. Monitor the Morse ident audio.`, 'info', 2400);
    handleChange();
  }

  /* ------------------------------------------------------------------------
     Mutations: gear, speed brake, flaps, switches + gear travel tick
     ------------------------------------------------------------------------ */
  function setGear(target) {
    if (target !== 'up' && target !== 'down') return;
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
      sound.clunk();
      handleChange();
    } else {
      renderFlapIndication();
    }
  }

  function setSpeedbrake(pos, opts) {
    if (!SB_POSITIONS.includes(pos)) return;
    if (state.speedbrake === pos) {
      if (opts && opts.click) {
        if (canVerifyIntercept('speedbrake')) tryVerify('speedbrake');
        else sound.click();
      }
      return;
    }
    state.speedbrake = pos;
    sound.lever();
    if (pos === 'FLT') {
      let msg = '<b>Speed brake</b> — FLIGHT DETENT: flight spoilers add drag, so N1 must rise to hold speed.';
      if (flapDisplayValue() >= 15) msg += ' FCTM: retract with flaps 15 or greater.';
      if (sim.alt - RUNWAY_ELEV < 1000) msg += ' Do not use below 1,000 ft AGL.';
      toast(msg, 'warn', 3400);
    }
    handleChange();
  }

  function toggleSpeedbrakeClick() {
    if (canVerifyIntercept('speedbrake')) { tryVerify('speedbrake'); return; }
    setSpeedbrake(state.speedbrake === 'ARMED' ? 'OFF' : 'ARMED', { click: false });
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
      get: () => state.baro.capt, apply: (v) => setBaro('capt', v),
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
      step: 100, sensitivity: 20, min: -6000, max: 6000
    });
    bindKnob(dom.abKnob, {
      get: () => Math.max(0, AB_POSITIONS.indexOf(state.autobrake)),
      apply: (idx) => setAutobrake(AB_POSITIONS[clamp(idx, 0, AB_POSITIONS.length - 1)]),
      step: 1, sensitivity: 1 / 34, min: 0, max: AB_POSITIONS.length - 1,
      onClick: (idx) => setAutobrake(AB_POSITIONS[(idx + 1) % AB_POSITIONS.length])
    });
    bindKnob(dom.xpdrKnob, {
      get: () => Math.max(0, XPDR_POSITIONS.indexOf(state.transponder)),
      apply: (idx) => setXpdr(XPDR_POSITIONS[clamp(idx, 0, XPDR_POSITIONS.length - 1)]),
      step: 1, sensitivity: 1 / 30, min: 0, max: XPDR_POSITIONS.length - 1,
      onClick: (idx) => setXpdr(XPDR_POSITIONS[(idx + 1) % XPDR_POSITIONS.length])
    });
  }

  function bindBasicControls() {
    dom.mcpPanel.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'mcpAt') {
        const m = state.mcp, md = m.modes;
        m.at = !m.at;
        if (!m.at) {
          md.atMode = '';
          sim.manualN1 = sim.n1;
        } else if (md.pitchMode === 'MCP SPD') {
          if (m.alt > sim.alt + 50) md.atMode = 'N1';
          else if (m.alt < sim.alt - 50) md.atMode = 'RETARD';
          else md.atMode = 'MCP SPD';
        } else if (md.pitchMode === 'VNAV PTH' || md.pitchMode === 'VNAV SPD' || md.pitchMode === 'VNAV ALT') {
          md.atMode = 'FMC SPD';
        } else if (md.pitchMode === 'V/S' || md.pitchMode === 'ALT HOLD' || md.pitchMode === 'ALT ACQ' || md.pitchMode === 'G/S') {
          md.atMode = 'MCP SPD';
        } else {
          md.atMode = 'ARM';
        }
        sound.click();
        renderMCP();
        renderDisplays();
        return;
      }
      if (btn.dataset.mcp) pressMcpMode(btn.dataset.mcp);
    });

    dom.navXfer.addEventListener('click', pressXfer);

    $$('.start-switch').forEach((btn) => {
      const eng = btn.dataset.start;
      let drag = null;
      btn.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        if (e.isPrimary === false) return;
        const rail = btn.querySelector('.start-rail');
        const stepPx = (rail ? rail.getBoundingClientRect().height : 36) / (START_POSITIONS.length - 1);
        drag = {
          id: e.pointerId, y: e.clientY, stepPx: Math.max(4, stepPx),
          startIdx: Math.max(0, START_POSITIONS.indexOf(state.start[eng])), moved: false
        };
        try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      btn.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dy = drag.y - e.clientY;
        if (!drag.moved && Math.abs(dy) > 5) drag.moved = true;
        if (!drag.moved) return;
        const idx = clamp(drag.startIdx - Math.round(dy / drag.stepPx), 0, START_POSITIONS.length - 1);
        const pos = START_POSITIONS[idx];
        if (pos !== state.start[eng]) setStartValue(eng, pos);
      });
      const end = (e) => {
        if (!drag) return;
        const moved = drag.moved;
        drag = null;
        try { btn.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (moved) suppressClick.start = performance.now() + 160;
      };
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', () => { drag = null; });
      btn.addEventListener('click', () => {
        if (performance.now() < suppressClick.start) return;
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
        e.preventDefault();
        const idx = Math.max(0, START_POSITIONS.indexOf(state.start[eng]));
        const dir = e.deltaY < 0 ? -1 : e.deltaY > 0 ? 1 : 0;
        if (dir) setStartValue(eng, START_POSITIONS[clamp(idx + dir, 0, START_POSITIONS.length - 1)]);
      }, { passive: false });
    });
    $$('.light-switch').forEach((btn) => btn.addEventListener('click', () => toggleLight(btn.dataset.light)));

    dom.abLabels.addEventListener('click', (e) => {
      const btn = e.target.closest('.ab-pos');
      if (btn) setAutobrake(btn.dataset.ab);
    });
    dom.xpdrModes.addEventListener('click', (e) => {
      const btn = e.target.closest('.xpdr-mode');
      if (btn) setXpdr(btn.dataset.xpdr);
    });
  }

  /* ------------------------------------------------------------------------
     Event bindings: gear lever, speed brake, flap lever
     ------------------------------------------------------------------------ */
  function bindLevers() {
    // Landing gear handle: click toggles; drag up/down sets target; correct control verifies in landing phase
    dom.gearHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      gearDrag = { id: e.pointerId, y: e.clientY, moved: false };
      try { dom.gearHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    dom.gearHandle.addEventListener('pointermove', (e) => {
      if (!gearDrag || e.pointerId !== gearDrag.id) return;
      const dy = e.clientY - gearDrag.y;
      if (!gearDrag.moved && Math.abs(dy) > 8) { gearDrag.moved = true; renderGear(); }
      if (!gearDrag.moved) return;
      const target = dy > 0 ? 'down' : 'up';
      if (state.gear.handle !== target) setGear(target);
    });
    const endGearDrag = (e) => {
      if (!gearDrag) return;
      const moved = gearDrag.moved;
      gearDrag = null;
      try { dom.gearHandle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (moved) suppressClick.gear = performance.now() + 160;
      renderGear();
    };
    dom.gearHandle.addEventListener('pointerup', endGearDrag);
    dom.gearHandle.addEventListener('pointercancel', () => { gearDrag = null; renderGear(); });
    dom.gearHandle.addEventListener('click', (e) => {
      if (performance.now() < suppressClick.gear) { e.preventDefault(); return; }
      if (canVerifyIntercept('gear')) { tryVerify('gear'); return; }
      setGear(state.gear.handle === 'down' ? 'up' : 'down');
    });
    dom.gearHandle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setGear('down'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setGear('up'); }
    });

    // Speed brake: DOWN, ARMED and FLIGHT DETENT. Drag uses the panel's own coordinates so
    // it works at any desktop scale and in the reflowed mobile layout.
    const sbDetents = [
      [dom.sbFltLabel, 'FLT'],
      [dom.sbArmedLabel, 'ARMED'],
      [dom.sbDownLabel, 'OFF']
    ];
    dom.sbHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      const rect = dom.sbHandle.getBoundingClientRect();
      sbDrag = {
        id: e.pointerId, startY: e.clientY, grab: e.clientY - (rect.top + rect.height / 2),
        moved: false
      };
      dom.sbHandle.classList.add('dragging');
      try { dom.sbHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    dom.sbHandle.addEventListener('pointermove', (e) => {
      if (!sbDrag || e.pointerId !== sbDrag.id) return;
      const dy = e.clientY - sbDrag.startY;
      if (!sbDrag.moved && Math.abs(dy) > 5) sbDrag.moved = true;
      if (!sbDrag.moved) return;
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
      if (moved) suppressClick.sb = performance.now() + 160;
    };
    dom.sbHandle.addEventListener('pointerup', endSbDrag);
    dom.sbHandle.addEventListener('pointercancel', () => { sbDrag = null; dom.sbHandle.classList.remove('dragging'); });
    dom.sbHandle.addEventListener('click', () => {
      if (performance.now() < suppressClick.sb) return;
      toggleSpeedbrakeClick();
    });
    dom.sbHandle.addEventListener('keydown', (e) => {
      const idx = Math.max(0, SB_POSITIONS.indexOf(state.speedbrake));
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); setSpeedbrake(SB_POSITIONS[clamp(idx + 1, 0, SB_POSITIONS.length - 1)]); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); setSpeedbrake(SB_POSITIONS[clamp(idx - 1, 0, SB_POSITIONS.length - 1)]); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSpeedbrakeClick(); }
    });
    dom.sbArmedLabel.addEventListener('click', () => setSpeedbrake('ARMED', { click: true }));
    dom.sbDownLabel.addEventListener('click', () => setSpeedbrake('OFF', { click: true }));
    dom.sbFltLabel.addEventListener('click', () => setSpeedbrake('FLT', { click: true }));
    [dom.sbArmedLabel, dom.sbDownLabel].forEach((el) => {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
      });
    });

    // Flap lever: drag along the gate. The nearest detent label decides the
    // setting, using live rects so it works at any scale or mobile layout.
    dom.flapHandle.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (e.isPrimary === false) return;
      e.preventDefault();
      flapDrag = { id: e.pointerId, startX: e.clientX, moved: false };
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
      if (best) setFlaps(Number(best.dataset.flap));
    });
    const endFlapDrag = (e) => {
      if (!flapDrag) return;
      const d = flapDrag;
      flapDrag = null;
      dom.flapHandle.classList.remove('dragging');
      try { dom.flapHandle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (d.moved) suppressClick.flap = performance.now() + 160;
      else setFlaps(state.flaps, { click: true });
    };
    dom.flapHandle.addEventListener('pointerup', endFlapDrag);
    dom.flapHandle.addEventListener('pointercancel', () => { flapDrag = null; dom.flapHandle.classList.remove('dragging'); });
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
  function bindChrome() {
    dom.focusCard.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'hint') toggleHint();
      else if (action === 'run-landing') runLandingChecklist();
      else if (action === 'reset') resetRun();
      else if (action === 'free') enterFreePlay();
    });

    dom.checklistList.addEventListener('click', (e) => {
      const row = e.target.closest('.check-row');
      if (!row) return;
      const id = row.dataset.item;
      if (guided.mode !== 'guided') return;
      if (guided.phase === 'landing') {
        tryVerify(id);
        return;
      }
      if (!APPROACH_MAP[id]) return;
      guided.focusId = id;
      sound.click();
      renderAll();
    });

    dom.sideFoot.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'reset') resetRun();
      else if (btn.dataset.action === 'guided') enterGuidedMode();
    });

    dom.modeGuided.addEventListener('click', enterGuidedMode);
    dom.modeFree.addEventListener('click', enterFreePlay);
    dom.resetBtn.addEventListener('click', () => resetRun());
    if (dom.pauseBtn) dom.pauseBtn.addEventListener('click', () => setPaused(!paused));

    dom.soundBtn.addEventListener('click', () => {
      sound.muted = !sound.muted;
      renderSoundBtn();
      if (!sound.muted) {
        sound.ensure();
        sound.click();
      }
    });

    dom.modalClose.addEventListener('click', closeModal);
    dom.modalAgain.addEventListener('click', () => resetRun());
    dom.modalFree.addEventListener('click', () => { closeModal(); enterFreePlay(); });
    dom.completeModal.addEventListener('click', (e) => {
      if (e.target === dom.completeModal) closeModal();
    });

    dom.drawerToggle.addEventListener('click', () => setDrawer(!dom.sidePanel.classList.contains('open')));
    dom.drawerClose.addEventListener('click', () => setDrawer(false));
    if (dom.drawerScrim) dom.drawerScrim.addEventListener('click', () => setDrawer(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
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

  const mobileLayout = window.matchMedia('(max-width: 820px)');

  function resizeCockpit() {
    const outsideSvg = dom.cockpit.querySelector('.outside > svg');
    // Below 820px the cockpit is a compact single-screen portrait board (see
    // styles.css). Measure its natural size and scale/centre it above the dock.
    if (mobileLayout.matches) {
      const sw = dom.stage.clientWidth, sh = dom.stage.clientHeight;
      if (!sw || !sh) return;
      const dock = dom.stage.querySelector('.stage-caption');
      const dockH = dock ? dock.getBoundingClientRect().height : 46;
      dom.cockpit.style.transform = 'none';
      if (outsideSvg) outsideSvg.setAttribute('viewBox', '300 20 720 112');
      const cw = dom.cockpit.offsetWidth, ch = dom.cockpit.offsetHeight;
      if (!cw || !ch) return;
      const availW = sw - 6;
      const availH = sh - dockH - 6;
      const scale = Math.min(availW / cw, availH / ch, 1.25);
      dom.cockpit.style.left = (sw / 2).toFixed(1) + 'px';
      dom.cockpit.style.top = ((sh - dockH) / 2).toFixed(1) + 'px';
      dom.cockpit.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(4)})`;
      return;
    }
    if (outsideSvg) outsideSvg.setAttribute('viewBox', '0 0 1320 840');
    dom.cockpit.style.left = '';
    dom.cockpit.style.top = '';
    const w = dom.stage.clientWidth, h = dom.stage.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(w / 1320, h / 840);
    const ox = (w - 1320 * scale) / 2;
    const oy = (h - 840 * scale) / 2;
    dom.cockpit.style.transform = `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${scale.toFixed(4)})`;
  }

  /* ------------------------------------------------------------------------
     Animation loop + startup
     ------------------------------------------------------------------------ */
  function tick(now) {
    if (!sim.lastFrame) sim.lastFrame = now;
    const dt = Math.min(100, Math.max(0, now - sim.lastFrame));
    sim.lastFrame = now;
    if (!paused && dt > 0) {
      sim.t += dt / 1000;
      tickGear(dt);
      tickFlaps(dt);
      tickFlight(dt);
    }
    if (now - sim.lastDisplay >= 45) {
      sim.lastDisplay = now;
      renderPFD();
      renderND();
      renderDU();
      renderMCP();
    }
    requestAnimationFrame(tick);
  }

  function init() {
    initStaticUi();
    bindKnobs();
    bindBasicControls();
    bindLevers();
    bindChrome();
    window.addEventListener('resize', resizeCockpit);
    window.addEventListener('orientationchange', resizeCockpit);
    if (mobileLayout.addEventListener) mobileLayout.addEventListener('change', resizeCockpit);
    else if (mobileLayout.addListener) mobileLayout.addListener(resizeCockpit);
    resetRun(true);
    resizeCockpit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resizeCockpit).catch(() => {});
    requestAnimationFrame(tick);
  }

  init();
})();
