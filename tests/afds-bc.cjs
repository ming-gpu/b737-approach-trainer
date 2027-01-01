// Focused AFDS package B/C regression: variable LOC capture, G/S capture,
// APP exit rules, LNAV engagement geometry, FLARE/autoland status and coupling,
// touchdown/ROLLOUT, CWS laws, TO/GA basics and IAN FAC/G-P.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const ROOT = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function exposeHook() {
  window.__bc = {
    setup(opts = {}) {
      const weather = EHEHApproaches.exerciseWeather(opts.runway || '21', opts.variant || 'ILSX', opts.weather || 'clear');
      const scenario = EHEHApproaches.buildScenario({ runway: opts.runway || '21', variant: opts.variant || 'ILSX', weather });
      installScenario({ ...scenario, procedural: opts.procedural !== false });
      resetRun(true);
      if (opts.short !== false) startShortFinal();
    },
    tick(n = 1, ms = 100) {
      for (let i = 0; i < n; i++) {
        sim.t += ms / 1000;
        tickGear(ms);
        tickFlaps(ms);
        tickFlight(ms);
        updateMinsState();
      }
      renderAll();
    },
    sim: () => JSON.parse(JSON.stringify(sim)),
    state: () => JSON.parse(JSON.stringify(state)),
    modes: () => JSON.parse(JSON.stringify(state.mcp.modes)),
    route: () => ROUTE_POINTS.map((p) => ({ id: p.id, x: p.pos.x, y: p.pos.y })),
    fma() {
      renderMCP(); renderDisplays();
      const g = (id) => { const e = document.getElementById(id); return { text: e.textContent.trim(), fill: e.getAttribute('fill') }; };
      return { at: g('fmaAt'), roll: g('fmaRoll'), pitch: g('fmaPitch'), rollArmed: g('fmaRollArmed'), pitchArmed: g('fmaPitchArmed'), ap: g('fmaAp'), ap2: g('fmaAp2') };
    },
    posAt(along, cross) {
      const p = RUNWAY.fromRunway(along, cross);
      sim.x = p.x; sim.y = p.y; updateIlsGeometry();
    },
    setSim(o) { Object.assign(sim, o); updateIlsGeometry(); },
    setRa(ra) {
      const trk = RUNWAY.toRunway(sim.x, sim.y);
      sim.alt = RUNWAY.surfaceElevFt(trk.alongNm) + ra;
      updateIlsGeometry();
    },
    setPathOffset(ft) {
      sim.alt = RUNWAY.pathAltAt(sim.x, sim.y) + ft;
      updateIlsGeometry();
    },
    setModes(o) { Object.assign(state.mcp.modes, o); renderMCP(); renderDisplays(); },
    setNav(o) { Object.assign(state.nav, o); refreshNavInterceptModes(); renderControls(); },
    setMcp(o) { Object.assign(state.mcp, o); renderMCP(); },
    setFlaps(v) { setFlaps(v); state.flapPos = flapTravelFor(v); renderControls(); },
    setGear(v) { state.gear = { handle: v, position: v, transit: null, timer: 0 }; renderControls(); },
    setPhase(p) { sim.phase = p; },
    setRadio(o) { if (sim.radio) Object.assign(sim.radio, o); },
    setManual(action, on) {
      if (on) manualInput.keys.add(action); else manualInput.keys.delete(action);
      syncManualControls();
    },
    clearManual() { clearManualInput(); },
    press(k) { pressMcpMode(k); },
    setCrs(v) { setCrs(v); },
    xfer() { pressXfer(); },
    updateMode() { updateModeLogic(); renderAll(); },
    flyMissed() { flyMissed(); },
    touchdown() { handleTouchdown(RUNWAY.toRunway(sim.x, sim.y)); },
    ra() { return runwayRa(); },
    lnavAllowed() { return lnavEngagementAllowed(); }
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    await p.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await p.route('**/app.js', (r) => r.fulfill({
      contentType: 'text/javascript',
      body: APP.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
    }));
    await p.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
    const bc = (fn, arg) => p.evaluate(fn, arg);

    /* 1-3. Localizer variable capture, G/S 2/5 dot after LOC, APP exit rules. */
    await bc(() => window.__bc.setup({ short: false, variant: 'ILSX' }));
    const capture = await bc(() => {
      const b = window.__bc;
      b.setModes({ rollMode: 'HDG SEL', pitchMode: 'V/S', cmdA: true, cmdB: true, app: true, vorloc: false,
        locCaptured: false, gsCaptured: false, flareArmed: false, flareEngaged: false, rolloutArmed: false,
        secondCoupled: false, ian: false, rollArmed: null, pitchArmed: null });
      b.setNav({ active: '109.75', crs: 212 });
      // Heading 90 deg off the course: heading is not a capture gate.
      b.setSim({ hdg: 122, track: 122, locRate: 0, prevLocDots: 0 });
      b.posAt(-6, 0.12); // outside 1/2 dot at 6 NM
      const highDots = b.sim().locDots;
      b.updateMode();
      const capturedHigh = b.modes().locCaptured;
      b.posAt(-6, 0.03); // inside 1/2 dot
      const lowDots = b.sim().locDots;
      b.updateMode();
      const capturedLow = b.modes().locCaptured;
      return { highDots, lowDots, capturedHigh, capturedLow };
    });
    assert.ok(Math.abs(capture.highDots) > 0.5 && capture.capturedHigh === false, 'LOC captured outside 1/2 dot: ' + JSON.stringify(capture));
    assert.ok(Math.abs(capture.lowDots) <= 0.5 && capture.capturedLow === true, 'LOC capture missed inside 1/2 dot: ' + JSON.stringify(capture));

    const gsCap = await bc(() => {
      const b = window.__bc;
      b.setup({ short: false, variant: 'ILSX' });
      b.setModes({ rollMode: 'HDG SEL', pitchMode: 'V/S', cmdA: true, cmdB: true, app: true, vorloc: false,
        locCaptured: false, gsCaptured: false, flareArmed: false, flareEngaged: false, rolloutArmed: false,
        secondCoupled: false, ian: false, rollArmed: null, pitchArmed: null });
      b.setNav({ active: '109.75', crs: 212 });
      b.posAt(-6, 0.12); // localizer outside capture gate
      b.setPathOffset(25); // ~0.3 dot above path
      b.updateMode();
      const locOnly = { loc: b.modes().locCaptured, gs: b.modes().gsCaptured };
      // Capture LOC, then G/S from above at ~0.3 dot.
      b.setSim({ locRate: 0 });
      b.posAt(-6, 0);
      b.setModes({ locCaptured: true, rollMode: 'VOR/LOC', app: true, pitchArmed: 'G/S', gsCaptured: false, pitchMode: 'V/S' });
      b.setPathOffset(25);
      b.updateMode();
      const gsAboveDots = b.sim().gsDots;
      const gsAbove = b.modes().gsCaptured;
      // Reset and capture from below at 0.35 dot.
      b.setModes({ gsCaptured: false, pitchArmed: 'G/S', pitchMode: 'V/S', app: true, locCaptured: true });
      b.setPathOffset(-25);
      b.updateMode();
      const gsBelowDots = b.sim().gsDots;
      const gsBelow = b.modes().gsCaptured;
      // Outside 0.4 dot must not capture.
      b.setModes({ gsCaptured: false, pitchArmed: 'G/S', pitchMode: 'V/S', app: true, locCaptured: true });
      b.setPathOffset(60);
      b.updateMode();
      const gsNo = { dots: b.sim().gsDots, gs: b.modes().gsCaptured };
      return { locOnly, gsAboveDots, gsAbove, gsBelowDots, gsBelow, gsNo };
    });
    assert.equal(gsCap.locOnly.gs, false, 'G/S captured before LOC');
    assert.ok(gsCap.gsAboveDots > 0.2 && gsCap.gsAboveDots <= 0.4 && gsCap.gsAbove, 'G/S above-path capture failed: ' + JSON.stringify(gsCap));
    assert.ok(gsCap.gsBelowDots < -0.2 && gsCap.gsBelowDots >= -0.4 && gsCap.gsBelow, 'G/S below-path capture failed: ' + JSON.stringify(gsCap));
    assert.ok(Math.abs(gsCap.gsNo.dots) > 0.4 && gsCap.gsNo.gs === false, 'G/S captured beyond 2/5 dot: ' + JSON.stringify(gsCap.gsNo));

    const exits = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setModes({ app: true, locCaptured: true, gsCaptured: true, rollMode: 'VOR/LOC', pitchMode: 'G/S', cmdA: true, cmdB: true,
        flareArmed: true, rolloutArmed: true, secondCoupled: true });
      b.setNav({ active: '109.75', crs: 212 });
      b.setCrs(180);
      const afterCrs = b.modes();
      b.setNav({ active: '113.60' });
      const afterRetune = b.modes();
      b.setNav({ active: '109.75' });
      b.setModes({ app: true, locCaptured: true, gsCaptured: true, rollMode: 'VOR/LOC', pitchMode: 'G/S', cmdA: false, cmdB: false, flareArmed: true });
      b.press('fd');
      const afterFdOff = b.modes();
      return { afterCrs, afterRetune, afterFdOff };
    });
    assert.equal(exits.afterCrs.locCaptured, true);
    assert.equal(exits.afterCrs.gsCaptured, true);
    assert.equal(exits.afterCrs.rollMode, 'VOR/LOC');
    assert.equal(exits.afterCrs.pitchMode, 'G/S');
    assert.equal(exits.afterRetune.locCaptured, false);
    assert.equal(exits.afterRetune.gsCaptured, false);
    assert.equal(exits.afterRetune.flareArmed, false);
    assert.equal(exits.afterFdOff.locCaptured, false);
    assert.equal(exits.afterFdOff.gsCaptured, false);

    /* 4. LNAV engagement geometry: within 3 NM any heading, or intercept <= 90 deg before active waypoint. */
    const lnavPress = await bc(() => {
      const b = window.__bc;
      b.setup({ short: false, variant: 'ILSX' });
      const r = b.route();
      const s = b.sim();
      const idx = s.activeWp;
      const A = r[idx - 1], B = r[idx];
      const len = Math.hypot(B.x - A.x, B.y - A.y);
      const ux = (B.x - A.x) / len, uy = (B.y - A.y) / len;
      const px = -uy, py = ux;
      const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const P = { x: mid.x + px * 4, y: mid.y + py * 4 };
      const trTrue = Math.atan2(-px, -py);
      const track = ((trTrue * 180 / Math.PI) - 3 + 360) % 360;
      b.setModes({ rollMode: 'HDG SEL', rollArmed: null, altHoldAlt: null, altHoldMCP: null, vnavAltMCP: null });
      b.setSim({ x: P.x, y: P.y, track, hdg: track });
      b.press('lnav');
      const interceptOk = b.modes().rollMode === 'LNAV';
      b.setModes({ rollMode: 'HDG SEL' });
      b.setSim({ track: (track + 180) % 360, hdg: (track + 180) % 360 });
      b.press('lnav');
      const awayRejected = b.modes().rollMode === 'HDG SEL';
      b.setModes({ rollMode: 'HDG SEL' });
      const P2 = { x: B.x + ux * 5 + px * 4, y: B.y + uy * 5 + py * 4 };
      b.setSim({ x: P2.x, y: P2.y, track, hdg: track });
      b.press('lnav');
      const beyondRejected = b.modes().rollMode === 'HDG SEL';
      b.setSim({ x: mid.x + px * 2, y: mid.y + py * 2, track: (track + 180) % 360, hdg: (track + 180) % 360 });
      b.press('lnav');
      const withinAnyHeading = b.modes().rollMode === 'LNAV';
      return { interceptOk, awayRejected, beyondRejected, withinAnyHeading };
    });
    assert.equal(lnavPress.interceptOk, true, 'LNAV outside 3 NM valid intercept rejected');
    assert.equal(lnavPress.awayRejected, true, 'LNAV accepted >90 deg / non-intercept course');
    assert.equal(lnavPress.beyondRejected, true, 'LNAV accepted intercept beyond active waypoint');
    assert.equal(lnavPress.withinAnyHeading, true, 'LNAV within 3 NM rejected for heading away');

    /* 5-7. FLARE arming without flaps, coupling, NO AUTOLAND, rollout and AP retention. */
    const flare = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setFlaps(15);
      b.setModes({ secondCoupled: false, flareArmed: false, flareEngaged: false, rolloutArmed: false, rolloutActive: false });
      b.posAt(-6, 0);
      b.setRa(1400);
      b.updateMode();
      const armed = { ...b.modes() };
      const fmaArmed = b.fma();
      b.setRa(45);
      b.tick(1);
      const engaged = { ...b.modes() };
      const fmaEngaged = b.fma();
      return { armed, fmaArmed, engaged, fmaEngaged };
    });
    assert.equal(flare.armed.secondCoupled, true, 'Second A/P did not couple below 1500 RA');
    assert.equal(flare.armed.flareArmed, true, 'FLARE did not arm without flaps 30/40');
    assert.equal(flare.armed.rolloutArmed, true, 'ROLLOUT did not arm below 1500 RA');
    assert.equal(flare.fmaArmed.ap.text, 'LAND 3');
    assert.ok(/ROLLOUT/.test(flare.fmaArmed.rollArmed.text), 'ROLLOUT armed not annunciated in roll armed field: ' + flare.fmaArmed.rollArmed.text);
    assert.equal(flare.engaged.flareEngaged, true, 'FLARE did not engage at ~50 RA');
    assert.equal(flare.engaged.pitchMode, 'FLARE');

    const noAutoland = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setModes({ cmdA: true, cmdB: false, secondCoupled: false, flareArmed: false, flareEngaged: false, rolloutArmed: false });
      b.posAt(-2, 0);
      b.setRa(450);
      b.updateMode();
      b.tick(1);
      const m = b.modes();
      const fma = b.fma();
      return { m, fma };
    });
    assert.equal(noAutoland.fma.ap.text, 'NO AUTOLAND');
    assert.equal(noAutoland.fma.ap.fill, '#ffb629');
    assert.equal(noAutoland.m.flareArmed, false);
    assert.equal(noAutoland.m.rolloutArmed, false);
    assert.equal(noAutoland.m.flareEngaged, false);

    const autoDis = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setModes({ cmdA: true, cmdB: true, secondCoupled: false, flareArmed: false, flareEngaged: false, rolloutArmed: false, rollMode: 'HDG SEL', locCaptured: true, gsCaptured: true, pitchMode: 'G/S' });
      b.posAt(-1, 0);
      b.setRa(340);
      b.updateMode();
      return b.modes();
    });
    assert.equal(autoDis.cmdA, false, 'Both A/Ps did not disengage when FLARE unarmed by ~350 RA');
    assert.equal(autoDis.cmdB, false);

    const land2 = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setSim({ faultAt: 1 });
      b.updateMode();
      return b.fma().ap;
    });
    assert.equal(land2.text, 'LAND 2');
    assert.equal(land2.fill, '#50ff46');

    const rollout = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.posAt(0.05, 0.002);
      b.setRa(20);
      b.updateMode();
      for (let i = 0; i < 300 && !b.sim().touchdown; i++) b.tick(1);
      const td = b.sim().touchdown;
      const m0 = b.modes();
      const fma0 = b.fma();
      const atBefore = b.state().mcp.at;
      b.tick(25, 100); // 2.5 s A/T disconnect
      const atAfter = b.state().mcp.at;
      const mAfter = b.modes();
      return { td, m0, fma0, atBefore, atAfter, mAfter, ra: b.ra() };
    });
    assert.ok(rollout.td && rollout.td.success, 'Dual autoland touchdown failed: ' + JSON.stringify(rollout.td));
    assert.equal(rollout.m0.rolloutActive, true, 'ROLLOUT not active at touchdown');
    assert.equal(rollout.m0.rollMode, 'ROLLOUT');
    assert.equal(rollout.m0.pitchMode, null, 'FLARE pitch not blanked after touchdown');
    assert.equal(rollout.m0.cmdA && rollout.m0.cmdB, true, 'A/P did not stay engaged after touchdown');
    assert.equal(rollout.fma0.ap.text, 'LAND 3');
    assert.equal(rollout.fma0.roll.text, 'ROLLOUT');
    assert.equal(rollout.fma0.pitch.text, '');
    assert.equal(rollout.atBefore, true);
    assert.equal(rollout.atAfter, false, 'A/T did not disengage ~2 s after touchdown');

    /* 8. CWS laws and FMA. */
    await bc(() => window.__bc.setup({ short: true, variant: 'RNP' }));
    const cws = await bc(() => {
      const b = window.__bc;
      b.setGear('up');
      b.setSim({ roll: 0, vs: 0, tas: 180, hdg: 212, track: 212 });
      b.press('cws');
      const fmaCws = b.fma();
      // Control pressure banks / pitches.
      b.setManual('rollRight', true);
      b.tick(10);
      const rollPressed = b.sim().roll;
      b.setManual('rollRight', false);
      b.setManual('pitchUp', true);
      b.tick(10);
      const vsPressed = b.sim().vs;
      b.setManual('pitchUp', false);
      b.tick(10);
      const vsHeld = b.sim().vs;
      // Bank > 6 deg: release holds attitude.
      b.setSim({ roll: 12 });
      b.tick(10);
      const bankHeld = b.sim().roll;
      // Bank <= 6 deg with gear up and no approach capture: rolls wings level.
      b.setSim({ roll: 4 });
      b.tick(30);
      const bankLeveled = b.sim().roll;
      // Inhibited below 1500 ft RA with gear down.
      b.setGear('down');
      b.setSim({ roll: 4 });
      b.tick(30);
      const bankInhibited = b.sim().roll;
      return { fmaCws, rollPressed, vsPressed, vsHeld, bankHeld, bankLeveled, bankInhibited };
    });
    assert.equal(cws.fmaCws.roll.text, '');
    assert.equal(cws.fmaCws.pitch.text, '');
    assert.equal(cws.fmaCws.ap.text, 'CWS R');
    assert.equal(cws.fmaCws.ap.fill, '#ffb629');
    assert.equal(cws.fmaCws.ap2.text, 'CWS P');
    assert.ok(cws.rollPressed > 1, 'CWS did not respond to roll pressure');
    assert.ok(cws.vsPressed > 50, 'CWS did not respond to pitch pressure');
    assert.ok(Math.abs(cws.vsHeld - cws.vsPressed) < 20, 'CWS pitch attitude not held after release');
    assert.ok(cws.bankHeld > 11, 'CWS did not hold bank > 6 deg after release');
    assert.ok(Math.abs(cws.bankLeveled) < 0.5, 'CWS did not roll wings level at <= 6 deg when allowed');
    assert.ok(cws.bankInhibited > 3, 'CWS wings-level roll not inhibited below 1500 RA gear down');

    const cwsInhibit = await bc(() => {
      const b = window.__bc;
      const run = (setup) => {
        b.setup({ short: true, variant: 'ILSX' });
        b.setGear('up');
        b.posAt(-6, 0);
        b.setRa(2000);
        b.setSim({ tas: 200, ias: 200, roll: 4, vs: 0, hdg: 212, track: 212 });
        setup();
        b.press('cws');
        b.setSim({ roll: 4 });
        b.tick(30);
        const inhibitedRoll = b.sim().roll;
        // With VOR captured at 300 kt TAS, heading-hold is not inhibited.
        b.setSim({ tas: 300, ias: 300, roll: 4 });
        b.tick(30);
        const fastRoll = b.sim().roll;
        return { inhibitedRoll, fastRoll };
      };
      const vor = run(() => b.setModes({ rollMode: 'VOR/LOC', pitchMode: 'V/S', locCaptured: true, gsCaptured: false,
        app: false, vorloc: true, ian: false, facCaptured: false, gpCaptured: false, cmdA: true, cmdB: false, cws: false }));
      const appLoc = run(() => b.setModes({ rollMode: 'VOR/LOC', pitchMode: 'V/S', locCaptured: true, gsCaptured: false,
        app: true, vorloc: false, ian: false, facCaptured: false, gpCaptured: false, cmdA: true, cmdB: false, cws: false }));
      const appGs = run(() => b.setModes({ rollMode: 'VOR/LOC', pitchMode: 'G/S', locCaptured: true, gsCaptured: true,
        app: false, vorloc: false, ian: false, facCaptured: false, gpCaptured: false, cmdA: false, cmdB: false, cws: true }));
      return { vor, appLoc, appGs };
    });
    for (const [name, result] of Object.entries(cwsInhibit)) {
      assert.ok(result.inhibitedRoll > 3, 'CWS heading-hold inhibit failed for ' + name + ': roll=' + result.inhibitedRoll);
      if (name === 'vor') {
        assert.ok(Math.abs(result.fastRoll) < 0.5, 'CWS normal wings-level roll failed above 250 kt VOR: roll=' + result.fastRoll);
      } else {
        assert.ok(result.fastRoll > 3, 'CWS APP LOC heading-hold inhibit should be independent of TAS: roll=' + result.fastRoll);
      }
    }

    /* 9. TO/GA reduced then full N1, track hold/LNAV arm and engagement heights. */
    const goAround = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'ILSX' });
      b.setSim({ alt: b.sim().ilsPathAlt - 200 });
      b.setRa(300);
      b.setModes({ cmdA: true, cmdB: true });
      b.flyMissed();
      const first = { ...b.modes() };
      const belowInitial = { ...b.modes() };
      b.tick(80); // reach reduced thrust
      const reduced = { modes: b.modes(), n1: b.sim().n1, ref: document.getElementById('n1Cmd1').textContent.trim(), label: document.getElementById('eisThrustRef').textContent.trim() };
      b.flyMissed();
      const second = { ...b.modes() };
      b.tick(80);
      const full = { n1: b.sim().n1, ref: document.getElementById('n1Cmd1').textContent.trim() };
      // Below 400 ft (dual) track hold with LNAV armed; climb above 400 engages LNAV.
      b.setRa(450);
      b.updateMode();
      const above = { ...b.modes() };
      return { first, reduced, second, full, below: belowInitial, above };
    });
    assert.equal(goAround.first.atMode, 'TO/GA');
    assert.equal(goAround.first.pitchMode, 'TO/GA');
    assert.equal(goAround.first.rollMode, 'TRACK HOLD');
    assert.equal(goAround.first.rollArmed, 'LNAV');
    assert.ok(goAround.reduced.n1 > 88 && goAround.reduced.n1 <= 91, 'Reduced GA N1 wrong: ' + goAround.reduced.n1);
    assert.equal(goAround.reduced.ref, '90.0');
    assert.equal(goAround.second.gaFull, true);
    assert.ok(goAround.full.n1 > 93, 'Second TO/GA did not advance to full GA N1: ' + goAround.full.n1);
    assert.equal(goAround.full.ref, '95.0');
    assert.equal(goAround.below.rollMode, 'TRACK HOLD');
    assert.equal(goAround.above.rollMode, 'LNAV');

    const goAroundFd = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'RNP' });
      b.setRa(20);
      b.flyMissed();
      const first = { ...b.modes() };
      b.setRa(55);
      b.updateMode();
      const above50 = { ...b.modes() };
      return { first, above50 };
    });
    assert.equal(goAroundFd.first.rollMode, 'TRACK HOLD');
    assert.equal(goAroundFd.first.rollArmed, 'LNAV');
    assert.equal(goAroundFd.above50.rollMode, 'LNAV');

    /* 10. IAN RNP/LOC APP without ILS tuning; single channel, no flare/autoland. */
    const ian = await bc(() => {
      const b = window.__bc;
      b.setup({ short: true, variant: 'RNP' });
      const defaultModes = b.modes();
      const defaultFma = b.fma();
      b.press('app');
      b.tick(1);
      const rnp = { m: b.modes(), fma: b.fma(), nav: b.state().nav, ident: document.getElementById('pfdIlsId').textContent.trim(), identShown: getComputedStyle(document.getElementById('pfdIlsId')).display !== 'none' };
      // Below 100 ft RA IAN stays FAC/G-P single channel; no flare/rollout/autoland.
      document.getElementById('toastStack').innerHTML = '';
      b.setRa(80);
      b.tick(1);
      const low80 = { m: b.modes(), fma: b.fma(), sim: b.sim(), toast: document.getElementById('toastStack').textContent };
      b.setRa(40);
      b.tick(1);
      const low40 = { m: b.modes(), fma: b.fma(), sim: b.sim() };
      b.press('cmdB');
      const afterCmdB = b.modes();
      // LOC IAN with no VHF NAV tuned.
      b.setup({ short: true, variant: 'LOCX' });
      b.xfer(); // active 113.60 (untuned)
      b.press('app');
      b.tick(1);
      const loc = { m: b.modes(), fma: b.fma(), nav: b.state().nav };
      return { defaultModes, defaultFma, rnp, low80, low40, afterCmdB, loc };
    });
    assert.equal(ian.defaultModes.rollMode, 'LNAV');
    assert.equal(ian.defaultModes.pitchMode, 'VNAV PTH');
    assert.equal(ian.defaultModes.ian, false);
    assert.equal(ian.defaultFma.roll.text, 'LNAV');
    assert.equal(ian.rnp.m.ian, true);
    assert.equal(ian.rnp.m.facCaptured, true);
    assert.equal(ian.rnp.m.gpCaptured, true);
    assert.equal(ian.rnp.m.rollMode, 'FAC');
    assert.equal(ian.rnp.m.pitchMode, 'G/P');
    assert.equal(ian.rnp.m.cmdB, false);
    assert.equal(ian.rnp.m.flareArmed, false);
    assert.equal(ian.rnp.m.flareEngaged, false);
    assert.equal(ian.rnp.m.gsCaptured, false);
    assert.equal(ian.rnp.m.locCaptured, false);
    assert.equal(ian.rnp.fma.roll.text, 'FAC');
    assert.equal(ian.rnp.fma.pitch.text, 'G/P');
    assert.equal(ian.rnp.fma.ap.text, 'SINGLE CH');
    assert.equal(ian.rnp.fma.ap.fill, '#50ff46');
    assert.equal(ian.rnp.identShown, false);
    for (const [label, low] of [['80 ft', ian.low80], ['40 ft', ian.low40]]) {
      assert.equal(low.m.ian, true, 'IAN dropped at ' + label);
      assert.equal(low.m.facCaptured, true, 'FAC dropped at ' + label);
      assert.equal(low.m.gpCaptured, true, 'G/P dropped at ' + label);
      assert.equal(low.m.rollMode, 'FAC', 'IAN roll left FAC at ' + label);
      assert.equal(low.m.pitchMode, 'G/P', 'IAN pitch left G/P at ' + label);
      assert.equal(low.m.cmdA, true, 'IAN single channel dropped at ' + label);
      assert.equal(low.m.cmdB, false, 'IAN opened second channel at ' + label);
      assert.equal(low.m.secondCoupled, false, 'IAN coupled dual at ' + label);
      assert.equal(low.m.flareArmed, false, 'IAN armed FLARE at ' + label);
      assert.equal(low.m.flareEngaged, false, 'IAN engaged FLARE at ' + label);
      assert.equal(low.m.rolloutArmed, false, 'IAN armed ROLLOUT at ' + label);
      assert.equal(low.m.rolloutActive, false, 'IAN activated ROLLOUT at ' + label);
      assert.equal(low.fma.roll.text, 'FAC');
      assert.equal(low.fma.pitch.text, 'G/P');
      assert.equal(low.fma.ap.text, 'SINGLE CH');
      assert.equal(low.fma.ap.fill, '#50ff46');
      assert.ok(!/LAND [23]|AUTOLAND/.test(low.fma.ap.text));
      assert.equal(low.sim.flareUsed, false);
      assert.equal(low.sim.ianAutopilotWarn, true, 'IAN AUTOPILOT warning did not latch at ' + label);
    }
    assert.match(ian.low80.toast, /AUTOPILOT/);
    assert.equal(ian.afterCmdB.cmdB, false);
    assert.equal(ian.loc.nav.active, '113.60');
    assert.equal(ian.loc.m.facCaptured, true);
    assert.equal(ian.loc.m.gpCaptured, true);
    assert.equal(ian.loc.m.rollMode, 'FAC');
    assert.equal(ian.loc.m.pitchMode, 'G/P');
    assert.equal(ian.loc.fma.ap.text, 'SINGLE CH');

    console.log('AFDS B/C focused checks passed');
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
