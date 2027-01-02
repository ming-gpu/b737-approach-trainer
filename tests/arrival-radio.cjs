// Fly a complete manual arrival using the trainer's own clock, LNAV/VNAV,
// autoflight, landing rollout, taxi gating and ground radio.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

function replay(skipApproach, landFull, options) {
  const opts = options || {};
  const readbackLanding = opts.readbackLanding !== false;
  const holdAtTaxi = !!opts.holdAtTaxi;
  const goAroundOnTower = !!opts.goAroundOnTower;
  const click = selector => document.querySelector(selector).click();
  const log = [];
  function captureUi() {
    const text = id => (document.getElementById(id)?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      sideEyebrow: text('sideEyebrow'), sideTitle: text('sideTitle'), sideSub: text('sideSub'),
      sideText: (document.getElementById('sidePanel')?.textContent || '').replace(/\s+/g, ' ').trim(),
      focusTitle: (document.querySelector('#focusCard .focus-title')?.textContent || '').trim(),
      checklistHidden: document.getElementById('checklistList').hidden,
      checklistText: text('checklistList'),
      checklistRows: Array.from(document.querySelectorAll('#checklistList .check-row')).map(r => ({
        id: r.dataset.item, disabled: r.disabled, done: r.classList.contains('done')
      })),
      caption: text('captionText'),
      fpTitle: text('fpPhase'), fpMode: text('fpMode'), fpRemaining: text('fpRemaining'), fpStats: text('fpStats'),
      fpHidden: document.getElementById('flightPanel').hidden,
      restartLabel: text('landingRestart'),
      restartVisible: !document.getElementById('landingRestart').hidden
    };
  }
  function readback() {
    if (!document.getElementById('arrivalDialog').open) click('#atcBtn');
    const stage = sim.radio ? sim.radio.stage : null;
    click('[data-radio="readback"]');
    click('#arrivalClose');
    const next = stage === 'handoff' ? ArrivalRadio.frequency.arrival
      : stage === 'tower' ? ArrivalRadio.frequency.tower
        : stage === 'vacate' ? ArrivalRadio.frequency.ground : null;
    if (next) {
      state.com.active = next;
      ArrivalRadio.comChanged(sim);
    }
  }
  function execute(approach) {
    const r = sim.radio;
    r.starActive = true;
    r.executed = approach;
    replaceArrivalRoute(ArrivalRadio.points(r));
  }
  const flightPhases = new Set();
  function advance() {
    sim.t += 0.1;
    tickGear(100);
    tickFlaps(100);
    tickFlight(100);
    checkDecisionPoint();
    ArrivalRadio.step(ACTIVE, sim);
    flightPhases.add(flight.phase);
  }
  const r = sim.radio;
  const fixes = new Set();
  let parked = false, configured = false;
  let touchdownUi = null, landingCalled = false;
  let hold = null, missedResult = null;
  for (let i = 0; i < 40000; i++) {
    advance();
    if (sim.touchdown && !touchdownUi) touchdownUi = captureUi();
    fixes.add(ROUTE_POINTS[sim.activeWp].name);
    if (r.pending) {
      const stage = r.stage;
      const landingIgnored = stage === 'landing' && !readbackLanding;
      if (!(landingIgnored && landingCalled)) {
        log.push({
          stage, t: Math.round(sim.t), next: ROUTE_POINTS[sim.activeWp].name,
          dist: +sim.nextDist.toFixed(2), toEntry: r.toEntry == null ? null : +r.toEntry.toFixed(2),
          alt: Math.round(indicatedAltFt()), final: +sim.ilsAlong.toFixed(2),
          exit: sim.taxi ? sim.taxi.exit : null, stand: sim.taxi ? sim.taxi.stand : null,
          via: sim.taxi ? sim.taxi.via : null, phase: sim.phase,
          taxiDistanceM: sim.taxi ? +sim.taxi.distanceM.toFixed(3) : null,
          taxiVacateM: sim.taxi ? +(sim.taxi.vacateDistanceM || 0).toFixed(3) : null,
          taxiAtHold: sim.taxi ? sim.taxi.distanceM >= (sim.taxi.vacateDistanceM || 0) - 1e-6 : false,
          cleared: r.cleared,
          replies: r.suggestions.map(s => ({ text: s.text, correct: s.correct })),
          ui: captureUi()
        });
      }
      if (stage === 'bypass') break;
      if (goAroundOnTower && stage === 'landing') {
        for (let j = 0; j < 1000 && !onFinal(); j++) advance();
        flyMissed();
        ArrivalRadio.step(ACTIVE, sim);
        const report = r.log.at(-1);
        const immediate = {
          station: r.station, stage: r.stage, pending: r.pending, missed: sim.missed,
          report, ui: captureUi(),
          restartLabel: (document.getElementById('landingRestart')?.textContent || '').trim(),
          restartVisible: !document.getElementById('landingRestart').hidden
        };
        for (let j = 0; j < 70; j++) advance();
        missedResult = {
          ...immediate,
          ackStation: r.station, ackStage: r.stage,
          ackText: r.log.at(-1)?.text || '', ackPending: r.pending
        };
        break;
      }
      if (stage === 'landing' && !readbackLanding) {
        if (!landingCalled) {
          landingCalled = true;
          if (landFull) callLand();
        }
      } else if (stage === 'taxi' && holdAtTaxi) {
        const before = {
          distanceM: sim.taxi ? sim.taxi.distanceM : null,
          vacateDistanceM: sim.taxi ? sim.taxi.vacateDistanceM : null,
          taxiCleared: r.taxiCleared, pendingStage: r.stage, phase: sim.phase
        };
        for (let j = 0; j < 150; j++) advance();
        hold = {
          before,
          after: {
            distanceM: sim.taxi ? sim.taxi.distanceM : null,
            vacateDistanceM: sim.taxi ? sim.taxi.vacateDistanceM : null,
            taxiCleared: r.taxiCleared, pendingStage: r.pending ? r.stage : null,
            pending: !!r.pending, phase: sim.phase,
            parked: !!(sim.taxi && sim.taxi.parked),
            groundSpeed: sim.groundSpeed, ui: captureUi()
          }
        };
        break;
      } else {
        readback();
        if (stage === 'star') {
          execute(false);
          setMcpValue('alt', 10000);
          pressMcpMode('vnav');
        } else if (stage === 'expect') {
          setMcpValue('alt', 7000);
          if (state.mcp.modes.pitchMode === 'VNAV ALT') pressMcpMode('altIntv');
        } else if (stage === 'clearance' && !skipApproach) {
          execute(true);
          setMcpValue('alt', 2000);
          if (state.mcp.modes.pitchMode === 'VNAV ALT') pressMcpMode('altIntv');
          if (ACTIVE.hasLoc) { pressXfer(); setCrs(activeCrs()); }
        } else if (stage === 'landing') {
          if (landFull) callLand();
          else break;
        } else if (stage === 'parked') {
          parked = true;
          break;
        }
      }
    }
    if (landFull && r.executed && ACTIVE.hasLoc && !configured && sim.activeWp >= r.entryIndex && sim.phase === 'air') {
      configured = true;
      setGear('down');
      setFlaps(30);
      setSpeedbrake('ARMED');
      setAutobrake('3');
      setMcpValue('spd', 151);
      if (ACTIVE.isIls) pressMcpMode('cmdB');
    }
    if (r.executed && sim.activeWp > r.entryIndex && sim.phase === 'air') {
      if (state.baro.captStd && sim.activeWp > ROUTE_POINTS.findIndex(w => w.name === ACTIVE.legacyQnhSwitch)) {
        setBaro('capt', ACTIVE.qnh, { activate: true });
        if (ACTIVE.isRnp) {
          state.efis.minsActive = true;
          state.efis.minsMode = 'BARO';
          state.efis.minsBaro = ACTIVE.decisionAltFt;
          state.nav.verified = true;
        }
      }
      const md = state.mcp.modes;
      if (ACTIVE.hasLoc && !md.app && !md.vorloc && !md.locCaptured && sim.ilsAlong < 15 && Math.abs(sim.runwayCrossNm) < 4) {
        pressMcpMode(ACTIVE.isIls ? 'app' : 'vorloc');
      }
      if (configured && ACTIVE.hasLoc && md.gsCaptured) {
        if (md.atMode !== 'MCP SPD') pressMcpMode('speed');
        if (state.mcp.spd !== 151) setMcpValue('spd', 151);
      }
    }
  }
  const finalUi = captureUi();
  return {
    log, fixes: [...fixes], flightPhases: [...flightPhases], cleared: r.cleared, stage: r.stage,
    parked, phase: sim.phase, stand: sim.taxi ? sim.taxi.stand : null,
    parkedFlag: sim.touchdown ? !!sim.touchdown.parked : false,
    route: ROUTE_POINTS.map(q => q.name),
    touchdownUi, finalUi, hold, missedResult,
    landingViolation: !!r.landingViolation,
    radioPending: r.pending ? { stage: r.stage, text: r.pending } : null,
    radioStation: r.station,
    decision: sim.decision ? { issues: sim.decision.issues, review: sim.decision.review, acceptable: sim.decision.acceptable } : null
  };
}

async function startManual(page, star, runway, variant) {
  await page.click('#setupModeManual');
  await page.selectOption('#setupStar', star);
  await page.selectOption('#setupRunway', runway);
  await page.selectOption('#setupApproach', variant);
  await page.click('#setupStart');
}

(async () => {
  const root = path.resolve(__dirname, '..');
  const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
  const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const flights = [
    ['21', 'ILSX', 'DENU2E'], ['03', 'ILSX', 'LNO4E'], ['21', 'RNP', 'LNO4E'],
    ['03', 'LOCX', 'DENU2E'], ['21', 'LNAV', 'DENU2E'], ['03', 'RNP', 'LNO4E']
  ];
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    await page.route('**/app.js', r => r.fulfill({
      contentType: 'text/javascript',
      body: app.replace('  init();', () => `  init(); window.replay = ${replay.toString()};`)
    }));
    for (let i = 0; i < 7; i++) {
      await page.goto(url);
      const skipApproach = i === 6;
      const [runway, variant, star] = flights[i % flights.length];
      await startManual(page, star, runway, variant);
      const result = await page.evaluate(({ skip, full }) => window.replay(skip, full), { skip: skipApproach, full: i === 0 });
      const stages = result.log.map(m => m.stage);
      console.log(i, result.log.map(m => `${m.stage}@${m.t}s`).join(' / '));
      if (skipApproach) {
        assert.equal(result.stage, 'bypass');
        assert.equal(result.route.at(-1), 'EHOJI');
        continue;
      }
      const expectedStages = i === 0
        ? ['star', 'handoff', 'expect', 'clearance', 'tower', 'landing', 'vacate', 'taxi', 'parked']
        : ['star', 'handoff', 'expect', 'clearance', 'tower', 'landing'];
      assert.deepEqual(stages, expectedStages, JSON.stringify(result.log));
      const [starCall, handoff, expect, clearance, tower, landing] = result.log;
      assert.ok(starCall.t >= 25 && starCall.dist <= 14 && Math.abs(starCall.alt - 12000) < 140);
      assert.ok(handoff.toEntry <= 36 && expect.toEntry > 25 && expect.t - handoff.t >= 10);
      assert.ok(expect.t - handoff.t <= 15, `expect reply delayed after handoff: ${expect.t - handoff.t}s`);
      assert.ok(clearance.toEntry <= 12 && clearance.toEntry > 10 && clearance.t - expect.t > 180);
      assert.ok(tower.final <= 8 && landing.final <= 8 && result.cleared);
      assert.ok(landing.t - tower.t >= 10 && landing.t - tower.t <= 15, `landing clearance delayed after tower handoff: ${landing.t - tower.t}s`);
      if (i === 0) {
        const [, , , , , , vacate, taxi, parked] = result.log;
        assert.match(vacate.replies.find(s => s.correct).text, new RegExp(`Vacate via ${vacate.exit}, contact Ground 121\\.930`));
        assert.match(taxi.replies.find(s => s.correct).text, new RegExp(`Taxi to stand ${taxi.stand} via`));
        assert.equal(taxi.taxiAtHold, true);
        assert.ok(taxi.taxiDistanceM >= taxi.taxiVacateM - 1e-6);
        assert.equal(parked.phase, 'stopped');
        assert.equal(result.stage, 'complete');
        assert.equal(result.parked, true);
        assert.equal(result.parkedFlag, true);
        assert.equal(result.stand, taxi.stand);
        assert.equal(result.phase, 'stopped');
        for (const ph of ['APPROACH', 'ROLLOUT', 'TAXI', 'PARKED']) {
          assert.ok(result.flightPhases.includes(ph), 'shared flight phase missing ' + ph + ': ' + JSON.stringify(result.flightPhases));
        }
        assert.equal(result.touchdownUi.checklistHidden, false, 'after-landing checklist should stay visible during rollout');
        assert.match(result.touchdownUi.checklistText, /AUTOBRAKE OFF/);
        assert.match(result.touchdownUi.checklistText, /SPEEDBRAKE DOWN/);
        assert.deepEqual(result.touchdownUi.checklistRows.map(x => x.id), ['autobrake_off', 'speedbrake_down', 'flaps_up', 'lights_off']);
        assert.equal(result.touchdownUi.checklistRows.some(x => x.disabled), false);
        assert.doesNotMatch(result.touchdownUi.sideText, /Landing checklist|Approach checklist|Verify each item/);
        assert.equal(result.touchdownUi.restartLabel, 'Restart arrival');
        assert.equal(result.touchdownUi.restartVisible, true);
        assert.match(vacate.ui.sideTitle, new RegExp(`Vacate via ${vacate.exit}`));
        assert.equal(vacate.ui.checklistHidden, false);
        assert.match(vacate.ui.checklistText, /FLAPS UP/);
        assert.match(taxi.ui.sideTitle, new RegExp(`Hold at ${taxi.exit}`));
        assert.match(taxi.ui.sideSub, /Ground|taxi|Hold/);
        assert.equal(taxi.ui.checklistHidden, false);
        assert.equal(parked.ui.checklistHidden, false);
        assert.match(parked.ui.checklistText, /LANDING LIGHTS OFF/);
        assert.match(parked.ui.sideSub, /Ground|Stand|read back/i);
        assert.equal(result.finalUi.checklistHidden, false);
        assert.equal(result.finalUi.sideEyebrow, 'FLIGHT COMPLETE');
        assert.equal(result.finalUi.sideTitle, `Parked · ${taxi.stand}`);
        assert.match(result.finalUi.sideSub, /Welcome to Eindhoven/);
        assert.equal(result.finalUi.caption, `Parked ${taxi.stand}`);
        assert.equal(result.finalUi.restartLabel, 'Restart arrival');
        for (const m of [vacate, taxi, parked]) {
          assert.equal(m.ui.checklistHidden, false);
          assert.doesNotMatch(m.ui.sideText, /Landing checklist|Approach checklist|Verify each item/);
        }
        await page.locator('#landingRestart').click();
        const restarted = await page.evaluate(() => {
          const s = window.__trainerSnapshot();
          return {
            phase: s.sim.phase, shortFinal: s.sim.shortFinalMode, t: s.sim.t,
            stage: s.sim.radio && s.sim.radio.stage, logLen: s.sim.radio ? s.sim.radio.log.length : -1
          };
        });
        assert.deepEqual(restarted, { phase: 'air', shortFinal: false, t: 0, stage: 'inbound', logLen: 0 });
      }
      assert.deepEqual(result.fixes.slice(0, 4), star === 'DENU2E'
        ? ['DENUT', 'RIMBU', 'LIKDO', 'TUPAK'] : ['LNO', 'EDUMA', 'OSGOS', 'SOPVI']);
      assert.ok(result.log.every(m => m.replies.length === 1 && m.replies[0].correct === true));
    }
    // Default random setup: ATC reveals the hidden STAR, expected approach and clearance later.
    await page.goto(url);
    await page.click('#setupStart');
    const randomSnap = await page.evaluate(() => window.__trainerSnapshot());
    const randomCfg = randomSnap.scenario.arrivalConfig;
    const randomTitle = randomSnap.scenario.title;
    assert.equal(randomCfg.mode, 'random');
    assert.equal(randomCfg.hidden, true);
    const randomResult = await page.evaluate(() => window.replay(false, false));
    const randomStages = randomResult.log.map(m => m.stage);
    assert.deepEqual(randomStages, ['star', 'handoff', 'expect', 'clearance', 'tower', 'landing'], JSON.stringify(randomResult.log));
    const randomLog = Object.fromEntries(randomResult.log.map(m => [m.stage, m]));
    const starText = randomLog.star.replies.find(r => r.correct).text;
    const expectText = randomLog.expect.replies.find(r => r.correct).text;
    const clearText = randomLog.clearance.replies.find(r => r.correct).text;
    assert.match(starText, new RegExp(`^${randomCfg.starName} arrival, runway ${randomCfg.runwayId}, descend flight level 100`));
    assert.match(expectText, new RegExp(`Descend flight level 70, expect ${randomCfg.transitionName} for ${randomTitle}, Ryanair 4821\\.`));
    assert.match(clearText, new RegExp(`Cleared ${randomCfg.transitionName} approach, ${randomTitle}, QNH`));
    assert.doesNotMatch(expectText + clearText, /minima/i, 'ATC uses the FMC procedure name without chart minima');

    // Taxi clearance is only issued after vacating; taxi remains held until its readback.
    await page.goto(url);
    await startManual(page, 'DENU2E', '21', 'ILSX');
    const holdResult = await page.evaluate(() => window.replay(false, true, { holdAtTaxi: true }));
    assert.ok(holdResult.hold, 'taxi hold scenario did not reach Ground taxi call');
    assert.equal(holdResult.hold.before.pendingStage, 'taxi');
    assert.equal(holdResult.hold.after.pendingStage, 'taxi');
    assert.equal(holdResult.hold.after.pending, true);
    assert.equal(holdResult.hold.after.taxiCleared, false);
    assert.equal(holdResult.hold.after.phase, 'taxi');
    assert.equal(holdResult.hold.after.parked, false);
    assert.ok(holdResult.hold.after.distanceM >= holdResult.hold.after.vacateDistanceM - 1e-6);
    assert.ok(Math.abs(holdResult.hold.after.distanceM - holdResult.hold.before.distanceM) < 0.05);
    assert.match(holdResult.hold.after.ui.fpTitle, /^HOLD · /);
    assert.match(holdResult.hold.after.ui.sideTitle, /^Hold at /);
    assert.equal(holdResult.hold.after.ui.checklistHidden, false);
    assert.deepEqual(holdResult.hold.after.ui.checklistRows.map(x => x.id), ['autobrake_off', 'speedbrake_down', 'flaps_up', 'lights_off']);
    assert.equal(holdResult.hold.after.ui.checklistRows.some(x => x.disabled), false);

    // Landing without acknowledging clearance records a violation but never fakes clearance or dead-ends ground flow.
    await page.goto(url);
    await startManual(page, 'DENU2E', '21', 'ILSX');
    const noClear = await page.evaluate(() => window.replay(false, true, { readbackLanding: false }));
    assert.equal(noClear.cleared, false);
    assert.equal(noClear.landingViolation, true);
    assert.equal(noClear.stage, 'complete');
    assert.equal(noClear.parked, true);
    assert.equal(noClear.radioPending, null);
    assert.match(noClear.decision.review, /landing clearance not acknowledged/);
    assert.equal(noClear.decision.acceptable, false);
    assert.deepEqual(noClear.log.map(m => m.stage), ['star', 'handoff', 'expect', 'clearance', 'tower', 'landing', 'vacate', 'taxi', 'parked']);
    assert.ok(noClear.log.filter(m => ['vacate', 'taxi', 'parked'].includes(m.stage)).every(m => m.cleared === false));
    assert.match(noClear.touchdownUi.sideSub, /landing clearance not acknowledged/i);
    assert.equal(noClear.touchdownUi.checklistHidden, false);
    assert.match(noClear.touchdownUi.checklistText, /AUTOBRAKE OFF/);
    assert.doesNotMatch(noClear.touchdownUi.sideText, /Landing checklist|Approach checklist|Verify each item/);

    // Go-around reports and receives acknowledgment on the current station, with missed guidance replacing checklist prompts.
    await page.goto(url);
    await startManual(page, 'DENU2E', '21', 'ILSX');
    const ga = await page.evaluate(() => window.replay(false, false, { goAroundOnTower: true }));
    assert.ok(ga.missedResult, 'go-around scenario did not run');
    assert.equal(ga.missedResult.missed, true);
    assert.equal(ga.missedResult.station, 'Eindhoven Tower · 131.005');
    assert.equal(ga.missedResult.stage, 'missed');
    assert.equal(ga.missedResult.pending, null);
    assert.match(ga.missedResult.report.text, /Going around, Ryanair 4821/);
    assert.equal(ga.missedResult.ackStation, 'Eindhoven Tower · 131.005');
    assert.equal(ga.missedResult.ackStage, 'missed_ack');
    assert.match(ga.missedResult.ackText, /roger, fly the published missed approach/);
    assert.ok(ga.missedResult.ackPending && /published missed approach/.test(ga.missedResult.ackPending));
    assert.equal(ga.missedResult.ui.checklistHidden, true);
    assert.doesNotMatch(ga.missedResult.ui.sideText, /Landing checklist|Approach checklist|Verify each item/);
    assert.match(ga.missedResult.ui.fpTitle, /INITIAL MISSED|TO EHOJI|HOLD/);
    assert.equal(ga.missedResult.restartLabel, 'Restart arrival');
    assert.equal(ga.missedResult.restartVisible, true);

    console.log('Arrivals, ground radio gating, no-clearance review, current-station go-around and arrival restart passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
