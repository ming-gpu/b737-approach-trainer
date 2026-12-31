// Exercise the actual flight model with a synthetic crew and accelerated clock.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

function missedFlight(runway) {
  const weather = EHEHApproaches.exerciseWeather(runway, 'ILSX', 'clear');
  const procedure = EHEHApproaches.buildScenario({ runway, variant: 'ILSX', weather });
  const plan = { weightKg: 65752, flaps: 30, vref: 146, autobrake: '2' };
  installScenario({ ...procedure, procedural: true, plan });
  resetRun(true);
  startShortFinal();
  flyMissed();
  const initial = { modes: { ...state.mcp.modes }, flaps: state.flaps, speed: state.mcp.spd, gear: state.gear.handle };
  setFlaps(15);
  pressMcpMode('lnav');
  let atTurn;
  for (let i = 0; i < 2500; i++) {
    if (i === 50) setGear('up');
    if (i === 100) setMcpValue('spd', 165);
    sim.t += 0.1;
    tickGear(100);
    tickFlaps(100);
    tickFlight(100);
    checkDecisionPoint();
    if (sim.missedNav.leg > 1) {
      atTurn = { selected: state.mcp.alt, indicated: indicatedAltFt(), mode: state.mcp.modes.pitchMode };
      break;
    }
  }
  return { initial, atTurn, execution: sim.decision.execution };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const root = path.resolve(__dirname, '..');
    const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.route('**/app.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: app.replace('  init();', () => `  init(); window.missedFlight = ${missedFlight.toString()};`)
    }));
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    for (const runway of ['03', '21']) {
      const { initial, atTurn, execution } = await page.evaluate(r => missedFlight(r), runway);
      assert.equal(initial.modes.atMode, 'TO/GA');
      assert.equal(initial.modes.pitchMode, 'TO/GA');
      assert.equal(initial.modes.rollMode, 'HDG SEL');
      assert.equal(initial.speed, 151);
      assert.equal(initial.flaps, 30);
      assert.equal(initial.gear, 'down');
      assert.equal(atTurn.selected, 2000);
      assert.equal(atTurn.mode, 'ALT HOLD');
      assert.ok(Math.abs(atTurn.indicated - 2000) < 30);
      assert.deepEqual(execution.issues, []);
    }
    console.log('Both missed approaches held 2,000 ft through the turn without an automatic MCP step');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
