// Post-landing shared phase, after-landing flow/checklist, real-state
// verification/invalidation and ground checklist availability.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const harness = `
  window.__al = {
    snap() { return window.__trainerSnapshot(); },
    reason() { return checklistUnavailableReason(); },
    activate() {
      if (!sim.radio) return;
      sim.radio.expected = true; sim.radio.starActive = true;
      sim.radio.approachCleared = sim.radio.executed = true;
      sim.radio.cleared = true; sim.radio.stage = 'landing';
      replaceArrivalRoute(ArrivalRadio.points(sim.radio));
      handleChange();
    },
    touchdown() {
      state.gear = { handle: 'down', position: 'down', transit: null, timer: 0 };
      state.flaps = 30; state.flapPos = flapTravelFor(30);
      state.speedbrake = 'ARMED'; state.autobrake = '3';
      state.start = { eng1: 'CONT', eng2: 'CONT' };
      state.lights = { left: true, right: true };
      state.baro.captStd = false; state.baro.foStd = false;
      state.baro.capt = targetQnh(); state.baro.fo = targetQnh();
      state.nav.active = activeFreq(); state.nav.crs = activeCrs();
      sim.phase = 'air'; sim.onGround = false;
      const p = RUNWAY.fromRunway(0.05, 0);
      sim.x = p.x; sim.y = p.y;
      sim.alt = RUNWAY.surfaceElevFt(0.05) + 2;
      sim.vs = -150; sim.gs = 140; sim.ias = 140;
      sim.manualFlare = true;
      handleTouchdown(RUNWAY.toRunway(sim.x, sim.y));
    },
    advanceSystems(ms) {
      let remaining = Math.max(0, Number(ms) || 0);
      while (remaining > 0) {
        const dt = Math.min(100, remaining);
        tickGear(dt); tickFlaps(dt);
        remaining -= dt;
      }
      handleChange();
    },
    toTaxi() {
      sim.groundSpeed = EHEHTaxi.TAXI_SPEED_KT - 2;
      for (let i = 0; i < 10 && sim.phase === 'rollout'; i++) tickFlight(100);
      renderAll();
    },
    toParked() {
      if (!sim.taxi) return;
      if (sim.radio) sim.radio.taxiCleared = true;
      sim.taxi.distanceM = sim.taxi.lengthM - 0.01;
      sim.taxi.parked = false;
      sim.groundSpeed = 1;
      tickTaxi(0.1);
      renderAll();
    },
    forceUnsafe() {
      sim.touchdown.success = false;
      sim.touchdown.reason = 'RUNWAY OVERRUN';
      sim.phase = 'overrun';
      sim.overrun = true;
      renderAll();
    },
    forceMissed() {
      sim.missed = true;
      sim.missedNav = { leg: 1, laps: 0 };
      renderAll();
    }
  };
`;
const injected = source.replace('  init();', () => `${harness}\n  init();`);
assert.notEqual(injected, source, 'test harness injection failed');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: injected }));
  try {
    await page.goto(base + '?setup=1');
    await page.click('#setupModeManual');
    await page.selectOption('#setupStar', 'DENU2E');
    await page.selectOption('#setupRunway', '21');
    await page.selectOption('#setupApproach', 'ILSX');
    await page.click('#setupStart');
    const snap = () => page.evaluate(() => window.__al.snap());
    const rows = () => page.locator('#checklistList .check-row').evaluateAll((rs) => rs.map((r) => ({
      id: r.dataset.item, label: r.querySelector('.check-label').textContent,
      state: r.querySelector('.check-state').textContent, done: r.classList.contains('done'), disabled: r.disabled
    })));

    // Before approval/execution the checklist is blocked and the shared phase is ARRIVAL.
    let s = await snap();
    assert.equal(s.flight.phase, 'ARRIVAL');
    assert.equal(s.crew.pf, 'user');
    assert.equal(s.crew.pm, 'simulator');
    assert.match(await page.evaluate(() => window.__al.reason()), /Activate the cleared approach first/);
    assert.equal(await page.locator('#checklistList').isHidden(), true);

    await page.evaluate(() => window.__al.activate());
    s = await snap();
    assert.equal(s.flight.phase, 'APPROACH');
    assert.ok(s.flight.transitions.some((t) => t.to === 'APPROACH' && t.reason === 'approach-executed'));

    // Trigger a successful touchdown -> ROLLOUT + after-landing sidebar checklist.
    await page.evaluate(() => window.__al.touchdown());
    s = await snap();
    assert.equal(s.sim.touchdown.success, true, 'test touchdown not successful: ' + JSON.stringify(s.sim.touchdown));
    assert.equal(s.flight.phase, 'ROLLOUT');
    assert.equal(s.guided.phase, 'afterLanding');
    assert.equal(await page.locator('#checklistList').isHidden(), false, 'after-landing checklist hidden on touchdown');
    assert.equal((await page.locator('#sideTitle').textContent()).trim(), 'Rollout');
    let r = await rows();
    assert.deepEqual(r.map((x) => x.id), ['autobrake_off', 'speedbrake_down', 'flaps_up', 'lights_off']);
    assert.deepEqual(r.map((x) => x.label), ['AUTOBRAKE OFF', 'SPEEDBRAKE DOWN', 'FLAPS UP', 'LANDING LIGHTS OFF']);
    assert.equal(r.some((x) => x.disabled), false);
    assert.equal(await page.locator('#flowBlock').isHidden(), false);
    assert.equal((await page.locator('#flowCount').textContent()).trim(), '0 / 4');
    assert.equal((await page.locator('#progressCount').textContent()).trim(), '0 / 4');

    // Verification requires actual state.
    await page.locator('#checklistList [data-item="autobrake_off"]').click();
    s = await snap();
    assert.equal(s.guided.verifiedAfter.autobrake_off, undefined);
    assert.match((await page.locator('#toastStack').innerText()), /not ready/i);

    // Flow actions use the real cockpit controls and stay separate from checks.
    await page.locator('.ab-pos[data-ab="OFF"]').click();
    s = await snap();
    assert.equal(s.state.autobrake, 'OFF');
    assert.equal(s.guided.flow.afterLanding.autobrake_off, true);
    assert.equal(s.guided.verifiedAfter.autobrake_off, undefined);
    await page.locator('#sbDownLabel').click();
    await page.locator('.flap-detent[data-flap="0"]').click();
    await page.evaluate(() => window.__al.advanceSystems(30000));
    await page.locator('.light-switch[data-light="left"]').click();
    await page.locator('.light-switch[data-light="right"]').click();
    s = await snap();
    assert.equal(s.state.speedbrake, 'OFF');
    assert.equal(s.sim.spoilersDeployed, false);
    assert.equal(s.state.flaps, 0);
    assert.equal(s.state.lights.left || s.state.lights.right, false);
    assert.deepEqual(s.guided.flow.afterLanding, {
      autobrake_off: true, speedbrake_down: true, flaps_up: true, lights_off: true
    });
    assert.equal((await page.locator('#flowCount').textContent()).trim(), '4 / 4');
    assert.equal(s.guided.focusKind, 'check');
    assert.equal(s.guided.focusId, 'autobrake_off');

    // Verify then invalidate by changing the cockpit state.
    await page.locator('#focusCard [data-action="confirm"]').click();
    s = await snap();
    assert.equal(s.guided.verifiedAfter.autobrake_off, true);
    await page.locator('.ab-pos[data-ab="3"]').click();
    s = await snap();
    assert.equal(s.guided.verifiedAfter.autobrake_off, false);
    assert.equal(s.guided.flow.afterLanding.autobrake_off, false);
    assert.match((await page.locator('#toastStack').innerText()), /verification reset/i);
    await page.locator('.ab-pos[data-ab="OFF"]').click();
    s = await snap();
    assert.equal(s.guided.flow.afterLanding.autobrake_off, true);
    for (const id of ['autobrake_off', 'speedbrake_down', 'flaps_up', 'lights_off']) {
      await page.evaluate(() => { document.getElementById('toastStack').innerHTML = ''; });
      await page.locator('#focusCard [data-action="confirm"]').click();
      s = await snap();
      assert.equal(s.guided.verifiedAfter[id], true, 'after-landing ' + id);
    }
    s = await snap();
    assert.equal(s.guided.afterLandingFinished, true);
    assert.match(await page.locator('#focusCard').innerText(), /After-landing checklist complete/i);
    assert.equal(await page.locator('#completeModal').isHidden(), true);
    assert.equal((await page.locator('#toastStack .toast').count()), 0, 'after-landing completion raised a toast');
    assert.ok(s.callouts.events.some((e) => e.name === 'after-landing-complete'), 'PM after-landing complete callout missing');

    // Rollout-to-taxi and parked transitions keep the checklist usable while
    // phase changes to TAXI/PARKED; landing assist clears after rollout.
    await page.evaluate(() => window.__al.toTaxi());
    s = await snap();
    assert.equal(s.sim.phase, 'taxi');
    assert.equal(s.flight.phase, 'TAXI');
    assert.ok(s.flight.transitions.some((t) => t.to === 'TAXI' && t.reason === 'rollout-to-taxi'));
    assert.equal(s.landingAssist.mode, null);
    assert.equal(await page.locator('#checklistList').isHidden(), false);
    assert.equal((await page.locator('#checklistList .check-row').count()), 4);
    assert.match((await page.locator('#sideTitle').textContent()).trim(), /^(Vacate via|Hold at|Taxi to stand)/);
    await page.evaluate(() => window.__al.toParked());
    s = await snap();
    assert.equal(s.sim.phase, 'stopped');
    assert.equal(s.flight.phase, 'PARKED');
    assert.ok(s.flight.transitions.some((t) => t.to === 'PARKED' && t.reason === 'parked'));
    assert.equal(await page.locator('#checklistList').isHidden(), false);
    assert.match((await page.locator('#sideTitle').textContent()).trim(), /^Parked · S\d+$/);
    assert.equal(await page.evaluate(() => window.__al.reason()), '');

    // Missed and unsafe/overrun block the checklist.
    await page.evaluate(() => window.__al.forceUnsafe());
    assert.match(await page.evaluate(() => window.__al.reason()), /unsafe landing/i);
    assert.equal(await page.locator('#checklistList').isHidden(), true);
    await page.evaluate(() => window.__al.forceMissed());
    assert.match(await page.evaluate(() => window.__al.reason()), /missed approach/i);
    assert.equal(await page.locator('#checklistList').isHidden(), true);
    s = await snap();
    assert.equal(s.flight.phase, 'MISSED');

    assert.deepEqual(errors, []);
    console.log('After-landing flow/checklist real-state verification, invalidation, ROLLOUT/TAXI/PARKED phases and blocks passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
