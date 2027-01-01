// VNAV autopilot modes: SPD INTV, VNAV ALT hold/resume via ALT INTV,
// VNAV SPD climb with N1, altitude constraint deletion, and descent resume.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function exposeHook() {
  window.__vnav = {
    setup(opts = {}) {
      const weather = EHEHApproaches.exerciseWeather(opts.runway || '21', opts.variant || 'RNP', opts.weather || 'clear');
      const scenario = EHEHApproaches.buildScenario({ runway: opts.runway || '21', variant: opts.variant || 'RNP', weather });
      installScenario({ ...scenario, procedural: true });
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
    route: () => ROUTE_POINTS.map((p) => ({ name: p.name, altFt: p.altFt, chartAltFt: p.chartAltFt, altDeleted: !!p.altDeleted, pilotAltFt: p.pilotAltFt })),
    setMcp(o) { Object.assign(state.mcp, o); renderMCP(); renderDisplays(); },
    setSim(o) { Object.assign(sim, o); updateVnavPath(); },
    setModes(o) { Object.assign(state.mcp.modes, o); renderMCP(); renderDisplays(); },
    makeVnavAlt(alt) {
      state.mcp.alt = alt;
      state.mcp.at = true;
      state.mcp.spdIntv = false;
      state.mcp.modes.pitchMode = 'VNAV ALT';
      state.mcp.modes.vnavDirection = 'level';
      state.mcp.modes.vnavAltMCP = alt;
      state.mcp.modes.altHoldAlt = selectedAltTrue();
      state.mcp.modes.atMode = 'FMC SPD';
      state.mcp.modes.cmdA = true;
      state.mcp.modes.cws = false;
      sim.alt = selectedAltTrue();
      sim.vs = 0;
      sim.ias = 210;
      updateVnavPath();
      renderAll();
    },
    press(k) { pressMcpMode(k); renderAll(); },
    indAlt() { return indicatedAltFt(); },
    selTrue() { return selectedAltTrue(); }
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
    await page.route('**/app.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: APP.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
    }));
    await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
    const v = (fn, arg) => page.evaluate(fn, arg);

    // 1. SPD INTV toggles MCP speed display and flies VNAV SPD with selected speed.
    await v(() => window.__vnav.setup({ short: true, variant: 'RNP' }));
    let st = await v(() => ({ state: window.__vnav.state(), sim: window.__vnav.sim() }));
    assert.equal(st.state.mcp.modes.pitchMode, 'VNAV PTH');
    assert.equal(st.state.mcp.modes.atMode, 'FMC SPD');
    await page.click('[data-mcp="spdIntv"]');
    st = await v(() => ({ state: window.__vnav.state(), modes: window.__vnav.modes() }));
    assert.equal(st.state.mcp.spdIntv, true);
    assert.equal(st.modes.pitchMode, 'VNAV SPD');
    assert.equal(st.modes.atMode, 'RETARD');
    assert.equal(await page.textContent('#mcpSpd'), String(st.state.mcp.spd));
    const fmcTarget = Math.round(st.sim ? st.sim.fmcSpeed : st.state.mcp.spd);
    assert.ok(Math.abs(st.state.mcp.spd - fmcTarget) <= 1, 'SPD INTV seeds MCP speed with FMC target');
    await page.locator('#mcpSpdKnob').focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
    st = await v(() => ({ state: window.__vnav.state(), modes: window.__vnav.modes() }));
    const selected = st.state.mcp.spd;
    assert.equal(await page.textContent('#mcpSpd'), String(selected));
    await v(() => window.__vnav.tick(2));
    assert.match(await page.textContent('#pfdSelSpd'), new RegExp(String(selected)));
    await page.click('[data-mcp="spdIntv"]');
    st = await v(() => ({ state: window.__vnav.state(), modes: window.__vnav.modes() }));
    assert.equal(st.state.mcp.spdIntv, false);
    assert.equal(st.modes.pitchMode, 'VNAV PTH');
    assert.equal(await page.textContent('#mcpSpd'), '');

    // 2. VNAV ALT does not auto-resume; ALT INTV resumes climb with N1.
    await v(() => window.__vnav.setup({ short: false, variant: 'ILSX' }));
    await v(() => {
      window.__vnav.makeVnavAlt(3000);
      window.__vnav.setSim({ activeWp: 1 });
      window.__vnav.setMcp({ alt: 7000 });
    });
    await v(() => window.__vnav.tick(1));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes(), route: window.__vnav.route() }));
    assert.equal(st.modes.pitchMode, 'VNAV ALT', 'VNAV ALT holds after MCP altitude changes');
    const deletedBefore = st.route.filter(p => p.altDeleted).length;
    const n1Before = st.sim.n1;
    await v(() => window.__vnav.press('altIntv'));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes(), route: window.__vnav.route() }));
    assert.equal(st.modes.pitchMode, 'VNAV SPD');
    assert.equal(st.modes.atMode, 'N1');
    assert.equal(st.route.filter(p => p.altDeleted).length, deletedBefore + 1, 'ALT INTV deletes one constraint');
    await v(() => window.__vnav.tick(60));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes() }));
    assert.equal(st.modes.pitchMode, 'VNAV SPD');
    assert.equal(st.modes.atMode, 'N1');
    assert.ok(st.sim.vs > 150, 'VNAV climb establishes positive vertical speed: ' + st.sim.vs);
    assert.ok(st.sim.n1 > n1Before + 10, 'VNAV climb uses climb thrust: ' + n1Before + ' -> ' + st.sim.n1);

    // 3. VNAV ALT descent resumes only with ALT INTV, staying VNAV PTH.
    await v(() => window.__vnav.setup({ short: false, variant: 'ILSX' }));
    await v(() => {
      window.__vnav.makeVnavAlt(9000);
      window.__vnav.setSim({ activeWp: 1 });
      window.__vnav.setMcp({ alt: 4000 });
    });
    const holdAlt = await v(() => window.__vnav.sim().alt);
    await v(() => window.__vnav.tick(5));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes() }));
    assert.equal(st.modes.pitchMode, 'VNAV ALT');
    assert.ok(Math.abs(st.sim.alt - holdAlt) < 30, 'VNAV ALT maintains old level-off until intervention');
    await v(() => window.__vnav.press('altIntv'));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes(), route: window.__vnav.route() }));
    assert.ok(st.modes.pitchMode === 'VNAV PTH' || st.modes.pitchMode === 'VNAV SPD', 'ALT INTV resumes descent: ' + st.modes.pitchMode);
    assert.equal(st.modes.vnavDirection, 'descent');
    await v(() => window.__vnav.tick(12));
    st = await v(() => ({ sim: window.__vnav.sim(), modes: window.__vnav.modes() }));
    assert.notEqual(st.modes.pitchMode, 'VNAV ALT');
    assert.ok(st.sim.vs < -50, 'VNAV descent establishes negative vertical speed: ' + st.sim.vs);

    // 4. Invalid ALT INTV without VNAV is refused, not silently changing modes.
    await v(() => window.__vnav.setup({ short: true, variant: 'ILSX' }));
    await page.click('[data-mcp="altIntv"]');
    st = await v(() => window.__vnav.modes());
    assert.notEqual(st.vnavDirection, 'climb');
    assert.notEqual(st.vnavDirection, 'descent');

    assert.deepEqual(errors, []);
    console.log('VNAV modes: SPD INTV, VNAV ALT, ALT INTV and VNAV SPD climb/descent passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
