// CDU descent forecast affects only pre-final VNAV path; final RNP/ILS path fixed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function exposeHook() {
  window.__forecast = {
    setup(opts = {}) {
      const weather = EHEHApproaches.exerciseWeather(opts.runway || '21', opts.variant || 'ILSX', opts.weather || 'clear');
      const scenario = EHEHApproaches.buildScenario({ runway: opts.runway || '21', variant: opts.variant || 'ILSX', weather });
      installScenario({ ...scenario, procedural: true });
      resetRun(true);
      if (opts.short !== false) startShortFinal();
      updateVnavPath();
      renderAll();
    },
    forecast(v) { setFmcForecast(v); },
    reset() { resetRun(true); },
    replaceRoute() { replaceArrivalRoute(ROUTE_POINTS.slice()); },
    update() { updateVnavPath(); renderAll(); },
    setSim(o) { Object.assign(sim, o); updateVnavPath(); renderAll(); },
    setMcp(o) { Object.assign(state.mcp, o); renderMCP(); renderDisplays(); updateVnavPath(); },
    state: () => JSON.parse(JSON.stringify(state)),
    sim: () => JSON.parse(JSON.stringify(sim)),
    modes: () => JSON.parse(JSON.stringify(state.mcp.modes)),
    route: () => ROUTE_POINTS.map((p) => ({ name: p.name, altFt: p.altFt, faf: !!p.faf, runway: !!p.runway })),
    targetVs: () => vnavTargetVs(),
    tempRatio: () => temperatureRatio(),
    indAlt: () => indicatedAltFt(),
    pathAltAt: (x, y) => RUNWAY.pathAltAt(x, y)
  };
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await page.route('**/app.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: APP.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
    }));
    await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
    const v = (fn, arg) => page.evaluate(fn, arg);
    const read = () => v(() => ({
      state: window.__forecast.state(), sim: window.__forecast.sim(), modes: window.__forecast.modes(),
      targetVs: window.__forecast.targetVs(), ratio: window.__forecast.tempRatio(),
      indAlt: window.__forecast.indAlt()
    }));

    // 1. Pre-final route leg uses the forecast ISA temperature ratio.
    await page.evaluate(() => window.__forecast.setup({ runway: '21', variant: 'ILSX', short: false }));
    await page.evaluate(() => window.__forecast.setMcp({ alt: 3000 }));
    await page.evaluate(() => window.__forecast.setSim({ activeWp: 1 }));
    const route = await v(() => window.__forecast.route());
    assert.ok(route[1].altFt !== route[0].altFt && !route[1].runway, 'need a sloping pre-final leg');
    const base = await read();
    assert.ok(base.sim.vnavSlope < 0, 'baseline pre-final slope should descend');
    assert.equal(base.state.fmcForecast.isaDevC, null);
    await page.evaluate(() => window.__forecast.forecast(-20));
    const cold = await read();
    const fRatio = (288.15 - 20) / 288.15;
    const target = 74 + (base.sim.vnavPathAlt - 74) / base.ratio;
    const expectedAlt = 74 + (target - 74) * fRatio;
    assert.ok(Math.abs(cold.state.fmcForecast.isaDevC - (-20)) < 1e-9);
    assert.ok(Math.abs(cold.sim.vnavPathAlt - expectedAlt) < 0.02, 'forecast path altitude ' + cold.sim.vnavPathAlt + ' vs ' + expectedAlt);
    assert.ok(Math.abs(cold.sim.vnavSlope - base.sim.vnavSlope * fRatio / base.ratio) < 0.5, 'forecast path slope changed');
    assert.ok(Math.abs(cold.sim.vnavPathAlt - base.sim.vnavPathAlt) > 20, 'forecast should move pre-final path');
    assert.ok(Math.abs(cold.targetVs - base.targetVs) > 1, 'forecast should change VNAV target V/S');
    assert.equal(cold.sim.alt, base.sim.alt, 'aircraft altitude is not converted by forecast');
    assert.equal(cold.indAlt, base.indAlt, 'altimetry remains on actual atmosphere');

    // Clearing the forecast restores the exact baseline path.
    await page.evaluate(() => window.__forecast.forecast(null));
    const cleared = await read();
    assert.equal(cleared.state.fmcForecast.isaDevC, null);
    assert.equal(cleared.sim.vnavPathAlt, base.sim.vnavPathAlt);
    assert.equal(cleared.sim.vnavSlope, base.sim.vnavSlope);
    assert.equal(cleared.targetVs, base.targetVs);

    // Clamping at app level as well as CDU.
    await page.evaluate(() => window.__forecast.forecast(99));
    assert.equal((await read()).state.fmcForecast.isaDevC, 30);
    await page.evaluate(() => window.__forecast.forecast(-99));
    assert.equal((await read()).state.fmcForecast.isaDevC, -30);

    // Route replacement preserves the per-flight forecast; reset clears it.
    await page.evaluate(() => { window.__forecast.forecast(-10); window.__forecast.replaceRoute(); });
    assert.equal((await read()).state.fmcForecast.isaDevC, -10);
    await page.evaluate(() => window.__forecast.reset());
    assert.equal((await read()).state.fmcForecast.isaDevC, null);

    // 2. Final RNP Baro-VNAV geometric path is untouched by the forecast.
    await page.evaluate(() => window.__forecast.setup({ runway: '21', variant: 'RNP', short: true }));
    const rnpBase = await read();
    assert.ok(rnpBase.sim.vnavSlope < -100 && rnpBase.sim.baroFinal, 'final RNP path active');
    await page.evaluate(() => window.__forecast.forecast(-25));
    const rnpCold = await read();
    assert.equal(rnpCold.sim.vnavPathAlt, rnpBase.sim.vnavPathAlt, 'final RNP path altitude changed');
    assert.equal(rnpCold.sim.vnavSlope, rnpBase.sim.vnavSlope, 'final RNP path slope changed');
    assert.equal(rnpCold.targetVs, rnpBase.targetVs, 'final RNP target V/S changed');
    assert.equal(rnpCold.indAlt, rnpBase.indAlt);

    // 3. Final ILS path (ILS glideslope and VNAV route leg on runway leg) is untouched.
    await page.evaluate(() => window.__forecast.setup({ runway: '21', variant: 'ILSX', short: true }));
    const ilsBase = await read();
    await page.evaluate(() => window.__forecast.forecast(25));
    const ilsHot = await read();
    assert.equal(ilsHot.sim.ilsPathAlt, ilsBase.sim.ilsPathAlt, 'ILS path altitude changed');
    assert.equal(ilsHot.sim.vnavPathAlt, ilsBase.sim.vnavPathAlt, 'final ILS runway leg changed');
    assert.equal(ilsHot.sim.vnavSlope, ilsBase.sim.vnavSlope, 'final ILS runway slope changed');
    assert.equal(ilsHot.targetVs, ilsBase.targetVs);
    assert.equal(ilsHot.indAlt, ilsBase.indAlt);

    assert.deepEqual(errors, []);
    console.log('FMC descent forecast pre-final path, final RNP/ILS invariance, reset and route behavior passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
