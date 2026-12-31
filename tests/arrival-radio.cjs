// Fly a complete manual arrival using the trainer's own clock, LNAV/VNAV,
// autoflight, landing rollout, taxi gating and ground radio.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

function replay(skipApproach, landFull) {
  const click = selector => document.querySelector(selector).click();
  const log = [];
  function readback() {
    if (!document.getElementById('arrivalDialog').open) click('#atcBtn');
    click('[data-radio="readback"]');
    click('#arrivalClose');
  }
  function execute(approach) {
    const r = sim.radio;
    r.starActive = true;
    r.executed = approach;
    replaceArrivalRoute(ArrivalRadio.points(r));
  }
  function advance() {
    sim.t += 0.1;
    tickGear(100);
    tickFlaps(100);
    tickFlight(100);
    checkDecisionPoint();
    ArrivalRadio.step(ACTIVE, sim);
  }
  const r = sim.radio;
  const fixes = new Set();
  let parked = false, configured = false;
  for (let i = 0; i < 40000; i++) {
    advance();
    fixes.add(ROUTE_POINTS[sim.activeWp].name);
    if (r.pending) {
      log.push({
        stage: r.stage, t: Math.round(sim.t), next: ROUTE_POINTS[sim.activeWp].name,
        dist: +sim.nextDist.toFixed(2), toEntry: r.toEntry == null ? null : +r.toEntry.toFixed(2),
        alt: Math.round(indicatedAltFt()), final: +sim.ilsAlong.toFixed(2),
        exit: sim.taxi ? sim.taxi.exit : null, stand: sim.taxi ? sim.taxi.stand : null,
        via: sim.taxi ? sim.taxi.via : null, phase: sim.phase,
        replies: r.suggestions.map(s => ({ text: s.text, correct: s.correct }))
      });
      if (r.stage === 'bypass') break;
      const stage = r.stage;
      readback();
      if (stage === 'star') {
        execute(false);
        setMcpValue('alt', 10000);
        pressMcpMode('vnav');
      } else if (stage === 'expect') {
        setMcpValue('alt', 7000);
        if (!skipApproach) execute(true);
      } else if (stage === 'clearance' && !skipApproach) {
        setMcpValue('alt', 2000);
        if (ACTIVE.hasLoc) { pressXfer(); setCrs(activeCrs()); }
      } else if (stage === 'landing') {
        if (landFull) callLand();
        else break;
      } else if (stage === 'parked') {
        parked = true;
        break;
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
        setBaro('capt', ACTIVE.qnh, { activate: true }); setBaro('fo', ACTIVE.qnh, { activate: true });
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
  return {
    log, fixes: [...fixes], cleared: r.cleared, stage: r.stage,
    parked, phase: sim.phase, stand: sim.taxi ? sim.taxi.stand : null,
    parkedFlag: sim.touchdown ? !!sim.touchdown.parked : false,
    route: ROUTE_POINTS.map(q => q.name)
  };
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
      await page.click('#setupModeManual');
      await page.selectOption('#setupStar', star);
      await page.selectOption('#setupRunway', runway);
      await page.selectOption('#setupApproach', variant);
      await page.click('#setupStart');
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
      assert.ok(clearance.toEntry <= 12 && clearance.toEntry > 10 && clearance.t - expect.t > 180);
      assert.ok(tower.final <= 8 && landing.final <= 5 && result.cleared);
      if (i === 0) {
        const [, , , , , , vacate, taxi, parked] = result.log;
        assert.match(vacate.replies.find(s => s.correct).text, new RegExp(`Vacate via ${vacate.exit}, contact Ground 121\\.930`));
        assert.match(taxi.replies.find(s => s.correct).text, new RegExp(`Taxi to stand ${taxi.stand} via`));
        assert.equal(parked.phase, 'stopped');
        assert.equal(result.stage, 'complete');
        assert.equal(result.parked, true);
        assert.equal(result.parkedFlag, true);
        assert.equal(result.stand, taxi.stand);
        assert.equal(result.phase, 'stopped');
      }
      assert.deepEqual(result.fixes.slice(0, 4), star === 'DENU2E'
        ? ['DENUT', 'RIMBU', 'LIKDO', 'TUPAK'] : ['LNO', 'EDUMA', 'OSGOS', 'SOPVI']);
      assert.ok(result.log.every(m => m.replies.length === 1 && m.replies[0].correct === true));
    }
    // Default random setup: ATC reveals the hidden STAR, expected approach and clearance later.
    await page.goto(url);
    await page.click('#setupStart');
    const randomCfg = await page.evaluate(() => window.__trainerSnapshot().scenario.arrivalConfig);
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
    assert.match(expectText, new RegExp(`Descend flight level 70, expect ${randomCfg.transitionName} for ${randomCfg.variantLabel} RWY ${randomCfg.runwayId}`));
    assert.match(clearText, new RegExp(`Cleared ${randomCfg.transitionName} approach, ${randomCfg.variantLabel} RWY ${randomCfg.runwayId}, QNH`));
    console.log('Six arrivals, STAR bypass and hidden random assignment passed through ATC, touchdown, gate hold, Ground taxi and parking radio');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
