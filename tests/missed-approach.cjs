// Package D regression: catalog FMC missed approach legs/constraints/hold,
// LNAV sequencing through missed climb/turn/hold, altitude 2000 -> 3000 step,
// TO/GA integration, ND/Cdu missed display and unchanged ATC missed flow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const {
  installArrivalClock, snapshot
} = require('./helpers/arrival-clock.cjs');

const ROOT = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function exposeMissedHook() {
  window.__missed = {
    flyMissedRun(runway) {
      const weather = EHEHApproaches.exerciseWeather(runway, 'ILSX', 'clear');
      const procedure = EHEHApproaches.buildScenario({ runway, variant: 'ILSX', weather });
      const plan = { weightKg: 65752, flaps: 30, vref: 146, autobrake: '2' };
      installScenario({ ...procedure, procedural: false, plan });
      resetRun(true);
      startShortFinal();
      flyMissed();
      renderAll();
      const initialDisplay = {
        wpt: document.getElementById('ndWptName').textContent.trim(),
        alt: document.getElementById('ndWptAlt').textContent.trim(),
        fix: document.getElementById('ndMissedFix').querySelector('text').textContent.trim(),
        hold: document.getElementById('ndHoldFix').querySelector('text').textContent.trim(),
        dash: document.getElementById('ndMissedLine').getAttribute('stroke-dasharray'),
        color: document.getElementById('ndMissed').style.color
      };
      const initial = {
        modes: { ...state.mcp.modes },
        mcpAlt: state.mcp.alt,
        missed: sim.missed,
        legs: ACTIVE.missedApproach.legs.map((leg) => leg.fix),
        hold: ACTIVE.missedApproach.hold.fix,
        atN1: sim.n1
      };
      setFlaps(15);
      const turnSign = ACTIVE.missedApproach.turnDirection === 'left' ? -1 : 1;
      const holdAlt = ACTIVE.missedApproach.legs[1].altFt;
      let stepped = false;
      let atTurn = null;
      let turned = false;
      let reachedHold = null;
      for (let i = 0; i < 16000; i++) {
        if (i === 50) setGear('up');
        if (i === 100) setMcpValue('spd', 165);
        sim.t += 0.1;
        tickGear(100);
        tickFlaps(100);
        tickFlight(100);
        checkDecisionPoint();
        if (!stepped && state.mcp.alt === holdAlt) stepped = true;
        if (!atTurn && sim.missedNav.leg > 1) {
          atTurn = {
            selected: state.mcp.alt,
            indicated: indicatedAltFt(),
            mode: state.mcp.modes.pitchMode,
            roll: state.mcp.modes.rollMode,
            cross: sim.runwayCrossNm
          };
        }
        if (sim.runwayCrossNm * turnSign > 0.05) turned = true;
        if (sim.missedNav.laps >= 1) {
          reachedHold = {
            selected: state.mcp.alt,
            indicated: indicatedAltFt(),
            alt: sim.alt,
            pitch: state.mcp.modes.pitchMode,
            roll: state.mcp.modes.rollMode,
            nav: { ...sim.missedNav }
          };
          break;
        }
      }
      renderAll();
      const finalDisplay = {
        wpt: document.getElementById('ndWptName').textContent.trim(),
        alt: document.getElementById('ndWptAlt').textContent.trim(),
        fix: document.getElementById('ndMissedFix').querySelector('text').textContent.trim(),
        hold: document.getElementById('ndHoldFix').querySelector('text').textContent.trim(),
        dash: document.getElementById('ndMissedLine').getAttribute('stroke-dasharray'),
        color: document.getElementById('ndMissed').style.color
      };
      return {
        initial, initialDisplay, stepped, atTurn, turned, reachedHold,
        finalDisplay, gear: state.gear.position, flaps: state.flaps
      };
    },
    secondPush() {
      const weather = EHEHApproaches.exerciseWeather('21', 'ILSX', 'clear');
      const procedure = EHEHApproaches.buildScenario({ runway: '21', variant: 'ILSX', weather });
      const plan = { weightKg: 65752, flaps: 30, vref: 146, autobrake: '2' };
      installScenario({ ...procedure, procedural: true, plan });
      resetRun(true);
      startShortFinal();
      const trk = RUNWAY.toRunway(sim.x, sim.y);
      sim.alt = RUNWAY.surfaceElevFt(trk.alongNm) + 300;
      updateIlsGeometry();
      flyMissed();
      const first = { ...state.mcp.modes };
      for (let i = 0; i < 80; i++) { sim.t += 0.1; tickGear(100); tickFlaps(100); tickFlight(100); checkDecisionPoint(); }
      const reduced = { n1: sim.n1, reached: state.mcp.modes.gaReducedReached, full: state.mcp.modes.gaFull };
      flyMissed();
      const second = { ...state.mcp.modes };
      for (let i = 0; i < 80; i++) { sim.t += 0.1; tickGear(100); tickFlaps(100); tickFlight(100); checkDecisionPoint(); }
      return { first, reduced, second, fullN1: sim.n1 };
    }
  };
}

async function checkCatalog(page) {
  const result = await page.evaluate(() => {
    const A = window.EHEHApproaches;
    const variants = A.VARIANTS.map((v) => v.id);
    const out = {};
    for (const runway of ['03', '21']) {
      out[runway] = variants.map((variant) => {
        const plan = A.missedApproach(runway, variant);
        const scenario = A.buildScenario({ runway, variant, transition: A.transitionsFor(runway, variant)[0].id });
        return {
          variantId: plan.variantId, procedureId: plan.procedureId, kind: plan.kind,
          initialCourseMag: plan.initialCourseMag, initialAltFt: plan.initialAltFt,
          turnFix: plan.turnFix, turnDirection: plan.turnDirection, legs: plan.legs, hold: plan.hold,
          scenarioLegs: scenario.missedApproach.legs, scenarioHold: scenario.missedApproach.hold,
          scenarioMissed: scenario.missed
        };
      });
    }
    return out;
  });
  const expected = {
    '03': { fix: 'EH550', course: 32, dist: 4.6, chartDist: 4.0, turn: 'left' },
    '21': { fix: 'EH558', course: 212, dist: 3.8, chartDist: 3.0, turn: 'right' }
  };
  for (const runway of ['03', '21']) {
    const spec = expected[runway];
    for (const plan of result[runway]) {
      assert.equal(plan.initialAltFt, 2000, `${runway}/${plan.variantId} initial climb alt`);
      assert.equal(plan.initialCourseMag, spec.course, `${runway}/${plan.variantId} initial course`);
      assert.equal(plan.turnFix, spec.fix, `${runway}/${plan.variantId} turn fix`);
      assert.equal(plan.turnDirection, spec.turn, `${runway}/${plan.variantId} turn direction`);
      assert.equal(plan.legs.length, 2, `${runway}/${plan.variantId} missed leg count`);
      const [first, second] = plan.legs;
      assert.equal(first.fix, spec.fix);
      assert.equal(first.courseMag, spec.course);
      assert.equal(first.distNm, spec.dist);
      assert.equal(first.chartDistNm, spec.chartDist);
      assert.equal(first.altFt, 2000);
      assert.equal(first.chartAltFt, 2000);
      assert.equal(first.turnDirection, spec.turn);
      assert.equal(first.turnAtFix, true);
      assert.equal(second.fix, 'EHOJI');
      assert.equal(second.altFt, 3000);
      assert.equal(second.chartAltFt, 3000);
      for (const copy of [plan.scenarioLegs, plan.scenarioHold]) assert.ok(copy, `${runway}/${plan.variantId} scenario missed data`);
      assert.equal(plan.scenarioLegs[0].fix, spec.fix);
      assert.equal(plan.scenarioLegs[1].fix, 'EHOJI');
      assert.equal(plan.hold.fix, 'EHOJI', 'hold fix');
      assert.equal(plan.hold.turnDirection, 'left', 'hold turns left');
      assert.equal(plan.hold.inboundCourseMag, 32, 'hold inbound 032');
      assert.equal(plan.hold.outboundCourseMag, 212, 'hold outbound 212');
      assert.equal(plan.hold.legTimeMin, 1, 'hold published 1 minute');
      assert.equal(plan.hold.outboundDistNm, 2.8, 'hold outbound approximation');
      assert.equal(plan.hold.altFt, 3000, 'hold altitude');
      assert.equal(plan.hold.altRule, 'at');
      assert.equal(plan.scenarioHold.fix, 'EHOJI');
      assert.match(plan.scenarioMissed, new RegExp(`Climb to 2,000 ft on track 0?${spec.course}° MAG`));
      assert.match(plan.scenarioMissed, new RegExp(`At ${spec.fix}`));
      assert.match(plan.scenarioMissed, new RegExp(`turn ${spec.turn} and climb to 3,000 ft to join the EHOJI hold`));
      assert.match(plan.scenarioMissed, /left-hand hold/);
      if (plan.kind === 'RNP') assert.doesNotMatch(plan.scenarioMissed, /EHV/);
      else assert.match(plan.scenarioMissed, new RegExp(`${spec.chartDist.toFixed(1)} EHV`));
    }
    const variants = result[runway];
    const base = { ...variants[0] };
    delete base.variantId; delete base.procedureId; delete base.kind; delete base.scenarioMissed;
    for (const plan of variants.slice(1)) {
      const cmp = { ...plan };
      delete cmp.variantId; delete cmp.procedureId; delete cmp.kind; delete cmp.scenarioMissed;
      assert.deepEqual(cmp, base, `${runway}/${plan.variantId} missed facts differ from other variants`);
    }
    const nonRnp = variants.filter((p) => p.kind !== 'RNP').map((p) => p.scenarioMissed);
    const rnp = variants.filter((p) => p.kind === 'RNP').map((p) => p.scenarioMissed);
    assert.equal(new Set(nonRnp).size, 1, `${runway} ILS/LOC variants have identical display text`);
    assert.equal(new Set(rnp).size, 1, `${runway} RNP variants have identical display text`);
    assert.equal(rnp[0], nonRnp[0].replace(` (${spec.chartDist.toFixed(1)} EHV)`, ''),
      `${runway} RNP uses same missed facts without DME reference`);
  }
}

async function checkCdu(browser, base) {
  const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installArrivalClock(page);
  await page.goto(url);
  const key = (name) => page.locator(`#arrivalCDU [data-key="${name}"]`).click();
  const lsk = (id) => page.locator(`#arrivalCDU [data-lsk="${id}"]`).click();
  const screen = () => page.innerText('.cdu-screen');
  await page.click('#setupModeManual');
  await page.selectOption('#setupStar', 'DENU2E');
  await page.selectOption('#setupRunway', '21');
  await page.selectOption('#setupApproach', 'ILSX');
  await page.click('#setupStart');
  await page.click('#atcBtn');
  await key('DEP ARR');
  await lsk('2R');
  await lsk('2L');
  await lsk('2R');
  assert.match(await screen(), /TRANS/);
  await lsk('2R');
  await key('LEGS');
  assert.match(await screen(), /MOD RTE 1 LEGS/);
  await key('EXEC');
  const after = await snapshot(page);
  assert.equal(after.sim.radio.executed, true);
  assert.equal(after.scenario.routePoints.at(-1).name, 'RWY21');
  assert.equal(after.scenario.missedApproach.legs[0].fix, 'EH558');
  await key('HOLD');
  const holdScreen = await screen();
  assert.match(holdScreen, /HOLD\s+EHOJI/);
  assert.match(holdScreen, /INBD\s+032°/);
  assert.match(holdScreen, /TURNS\s+LEFT/);
  assert.match(holdScreen, /LEG\s+1\.0 MIN/);
  assert.match(holdScreen, /ALT\s+3000 FT/);
  assert.match(holdScreen, /OUTBD\s+212°/);
  assert.match(holdScreen, /STATUS\s+PUBLISHED/);
  await key('LEGS');
  let legsText = '';
  for (let i = 0; i < 5; i++) {
    legsText += '\n' + await screen();
    await key('NEXT');
  }
  assert.match(legsText, /EH558/);
  assert.match(legsText, /SPD\/ALT\s+2000/);
  assert.match(legsText, /EHOJI/);
  assert.match(legsText, /SPD\/ALT\s+3000/);
  await page.click('#arrivalClose');
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    await checkCdu(browser, process.env.URL || pathToFileURL(path.join(ROOT, 'index.html')).href);

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.route('**/app.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: APP.replace('  init();', () => `  init(); (${exposeMissedHook.toString()})();`)
    }));
    await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
    await checkCatalog(page);
    for (const runway of ['03', '21']) {
      const spec = runway === '03'
        ? { fix: 'EH550', course: 32, turnSign: -1 }
        : { fix: 'EH558', course: 212, turnSign: 1 };
      const flight = await page.evaluate((r) => window.__missed.flyMissedRun(r), runway);
      assert.equal(flight.initial.missed, true);
      assert.equal(flight.initial.modes.atMode, 'TO/GA', `${runway} GA thrust mode`);
      assert.equal(flight.initial.modes.pitchMode, 'TO/GA', `${runway} TO/GA pitch`);
      assert.equal(flight.initial.modes.rollMode, 'LNAV', `${runway} LNAV active above GA engagement`);
      assert.equal(flight.initial.mcpAlt, 2000, `${runway} initial MCP altitude`);
      assert.deepEqual(flight.initial.legs, [spec.fix, 'EHOJI']);
      assert.equal(flight.initial.hold, 'EHOJI');
      assert.equal(flight.initialDisplay.wpt, spec.fix);
      assert.equal(flight.initialDisplay.alt, '2000');
      assert.equal(flight.initialDisplay.fix, `${spec.fix} 2000`);
      assert.equal(flight.initialDisplay.hold, 'EHOJI 3000');
      assert.equal(flight.initialDisplay.dash, 'none', 'active LNAV missed path solid');
      assert.equal(flight.initialDisplay.color, 'rgb(255, 77, 255)');
      assert.equal(flight.stepped, true, `${runway} missed altitude stepped 2000 -> 3000`);
      assert.ok(flight.atTurn, `${runway} sequenced to missed turn leg`);
      assert.equal(flight.atTurn.selected, 3000, `${runway} MCP stepped at turn fix`);
      assert.equal(flight.atTurn.roll, 'LNAV', `${runway} LNAV through initial climb`);
      assert.ok(flight.turned, `${runway} LNAV turned correct direction`);
      assert.ok(flight.reachedHold, `${runway} reached EHOJI hold`);
      assert.ok(flight.reachedHold.nav.arrivalError < 0.5, `${runway} hold arrival geometry`);
      assert.ok(flight.reachedHold.nav.laps >= 1, `${runway} hold lap sequenced`);
      assert.equal(flight.reachedHold.selected, 3000, `${runway} hold selected altitude`);
      assert.equal(flight.reachedHold.roll, 'LNAV', `${runway} LNAV in hold`);
      assert.ok(Math.abs(flight.reachedHold.indicated - 3000) < 150, `${runway} hold indicated altitude`);
      assert.equal(flight.finalDisplay.wpt, 'EHOJI');
      assert.equal(flight.finalDisplay.alt, '3000');
      assert.equal(flight.finalDisplay.fix, `${spec.fix} 2000`);
      assert.equal(flight.finalDisplay.hold, 'EHOJI 3000');
      assert.equal(flight.finalDisplay.dash, 'none');
    }
    const push = await page.evaluate(() => window.__missed.secondPush());
    assert.equal(push.first.atMode, 'TO/GA');
    assert.equal(push.first.rollMode, 'TRACK HOLD');
    assert.equal(push.first.rollArmed, 'LNAV');
    assert.equal(push.first.gaFull, false);
    assert.equal(push.reduced.reached, true);
    assert.ok(push.reduced.n1 > 88 && push.reduced.n1 <= 91, `reduced GA N1 ${push.reduced.n1}`);
    assert.equal(push.second.gaFull, true);
    assert.ok(push.fullN1 > 93, `full GA N1 ${push.fullN1}`);
    console.log('Missed approach catalog, LNAV climb/turn/hold sequencing, altitude step, TO/GA and CDU/ND display passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
