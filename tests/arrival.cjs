const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const base = process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
  const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
  const errors = [];
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    p.setDefaultTimeout(12000);
    p.on('pageerror', e => errors.push(e.message));
    const snap = () => p.evaluate(() => window.__trainerSnapshot());
    const click = selector => p.locator(selector).click();
    const key = name => click(`#arrivalCDU [data-key="${name}"]`);
    const lsk = id => click(`#arrivalCDU [data-lsk="${id}"]`);
    const rate = () => click('#arrivalRate');
    await p.goto(url);
    await click('#setupModeManual');
    await p.selectOption('#setupStar', 'DENU2E');
    await p.selectOption('#setupRunway', '21');
    await p.selectOption('#setupApproach', 'ILSX');
    await click('#setupStart');
    await p.waitForFunction(() => window.__trainerSnapshot().sim.t > 0.25);
    const initial = await snap();
    assert.ok(initial.sim.t > 0.25 && initial.sim.radio.log.length === 0);
    assert.equal(initial.sim.radio.stage, 'inbound');
    assert.equal(await p.textContent('#sideTitle'), 'Arrival');
    assert.equal(await p.textContent('#approachCurrent'), 'EHEH · DCT DENUT');
    for (const label of ['2×','4×','8×','1×','2×','4×','8×']) {
      await rate();
      assert.equal(await p.textContent('#arrivalRate'), label);
    }
    await p.waitForFunction(() => window.__trainerSnapshot().sim.radio.pending);
    const called = await snap();
    assert.equal(called.sim.radio.stage, 'star');
    assert.ok(called.sim.t >= 40 && called.sim.t < 90);
    assert.match(called.sim.radio.log[0].text, /DENUT 2E arrival, runway 21, descend flight level 100/);
    assert.equal(called.sim.radio.log.length, 1);
    assert.ok(called.sim.radio.chimes >= 1);

    await click('#atcBtn');
    assert.equal(await p.locator('#arrivalCDU').count(), 1);
    const openT = (await snap()).sim.t;
    await p.waitForTimeout(250);
    assert.ok((await snap()).sim.t > openT + 0.1, 'flight stopped when ATC/CDU opened');
    await click('#arrivalPause');
    const frozen = await snap();
    await p.waitForTimeout(180);
    assert.equal((await snap()).sim.t, frozen.sim.t);
    assert.equal(await p.textContent('#arrivalPause'), 'Resume');
    assert.equal(await p.locator('[data-radio="readback"]').isDisabled(), true);

    await key('DEP ARR');
    await lsk('2R');
    assert.match(await p.innerText('.cdu-screen'), /ARR EHEH/);
    await lsk('2L');
    assert.match(await p.innerText('.cdu-screen'), /DENU2E<SEL>/);
    await key('LEGS');
    assert.match(await p.innerText('.cdu-screen'), /MOD RTE 1 LEGS/);
    assert.equal(await p.getAttribute('#arrivalCDU [data-key="EXEC"]', 'data-lit'), 'true');
    await key('EXEC');
    const after = await snap();
    assert.equal(after.sim.radio.starActive, true);
    assert.equal(after.sim.radio.executed, false);
    assert.deepEqual(after.scenario.routePoints.map(q => q.name), ['PPOS','DENUT','RIMBU','LIKDO','TUPAK','IPTAS','EHOJI']);
    assert.deepEqual([after.sim.x,after.sim.y,after.sim.alt,after.sim.t], [frozen.sim.x,frozen.sim.y,frozen.sim.alt,frozen.sim.t]);
    assert.match(await p.innerText('.cdu-screen'), /MOD RTE 1 LEGS|ACT RTE 1 LEGS/);
    await click('#arrivalPause');
    await click('[data-radio="readback"]');
    assert.equal((await snap()).sim.radio.pending, null);
    await click('#arrivalClose');

    // Reference page, approach selection, wrong-route rejection, baros and autobrake.
    const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    q.on('pageerror', e => errors.push(e.message));
    q.setDefaultTimeout(5000);
    await q.goto(url);
    const c = selector => q.locator(selector).click();
    const k = name => c(`#arrivalCDU [data-key="${name}"]`);
    const l = id => c(`#arrivalCDU [data-lsk="${id}"]`);
    await c('#setupModeManual');
    await q.selectOption('#setupStar', 'DENU2E');
    await q.selectOption('#setupRunway', '21');
    await q.selectOption('#setupApproach', 'ILSX');
    await c('#setupStart');
    await q.waitForTimeout(120);
    const qnh = await q.evaluate(() => __trainerSnapshot().scenario.weather.qnh);
    const presetQnh = qnh > 980 ? qnh - 1 : qnh + 1;
    let capBaro = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.equal(capBaro.captStd, true);
    assert.equal(capBaro.capt, 1013);
    await q.locator('#baroCaptKnob').focus();
    await q.keyboard.press(presetQnh < qnh ? 'ArrowDown' : 'ArrowUp');
    capBaro = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.deepEqual([capBaro.captStd, capBaro.capt, capBaro.prevCapt], [true, 1013, presetQnh]);
    assert.equal((await q.innerText('#baroCapt')).trim(), 'STD');
    assert.equal(((await q.locator('#pfdQnh').textContent()) || '').trim(), 'STD');
    assert.equal(((await q.locator('#pfdQnhPreselect').textContent()) || '').trim(), String(presetQnh));
    assert.match(await q.getAttribute('#baroCaptKnob', 'aria-valuetext'), new RegExp(`QNH ${presetQnh} preselected`));
    await q.locator('#baroCaptKnob').click();
    capBaro = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.deepEqual([capBaro.captStd, capBaro.capt], [false, presetQnh]);
    assert.equal(((await q.locator('#pfdQnh').textContent()) || '').trim(), `${presetQnh} hPa`);
    assert.equal(await q.locator('#pfdQnhPreselect').isVisible(), false);
    // Restore STD and the target QNH memory for the later linked-knob check.
    await q.locator('#baroCaptKnob').click();
    await q.keyboard.press(presetQnh < qnh ? 'ArrowUp' : 'ArrowDown');
    capBaro = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.deepEqual([capBaro.captStd, capBaro.capt, capBaro.prevCapt], [true, 1013, qnh]);
    await c('#atcBtn');
    await k('INIT REF');
    await l('5L');
    for (const digit of '60000') await k(digit);
    await l('1L');
    for (const digit of '40') await k(digit);
    await l('1R');
    assert.match(await q.innerText('.cdu-screen'), /60000 KG[\s\S]*FLAPS[\s\S]*40[\s\S]*135 KT/);
    assert.deepEqual(await q.evaluate(() => { const x=__trainerSnapshot().scenario.plan; return [x.weightKg,x.flaps,x.vref]; }), [60000,40,135]);
    await k('DEP ARR');
    await l('2R');
    await l('2L');
    await l('2R');
    await l('3R'); // OKLOV2F: valid CDU option, wrong ATC assignment.
    await k('EXEC');
    assert.match(await q.innerText('.cdu-screen'), /ROUTE MISMATCH/);
    assert.equal((await q.evaluate(() => __trainerSnapshot().sim.radio.starActive)), false);
    await l('2R');
    await k('EXEC');
    const route = await q.evaluate(() => __trainerSnapshot().scenario.routePoints.map(x => x.name));
    assert.ok(route.includes('GILIV') && route.at(-1) === 'RWY21');
    assert.match(await q.innerText('.cdu-screen'), /ILS X<ACT>/);
    assert.equal(await q.locator('#foSetting').count(), 0);
    assert.equal(await q.locator('#arrivalBaro').count(), 0);
    assert.doesNotMatch(await q.innerText('#radioPanel'), /F\/O BARO/);
    let st = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.deepEqual([st.capt, st.fo, st.captStd, st.foStd], [1013, 1013, true, true]);
    await q.locator('details:has(#arrivalBrake) summary').click();
    await c('[data-brake="2"]');
    assert.equal((await q.evaluate(() => __trainerSnapshot().scenario.plan.autobrake)), '2');
    await c('#arrivalClose');
    await c('#baroCaptKnob');
    st = await q.evaluate(() => __trainerSnapshot().state.baro);
    assert.deepEqual([st.capt, st.fo, st.captStd, st.foStd], [qnh, qnh, false, false]);
    assert.deepEqual(await q.evaluate(() => __trainerSnapshot().guided.done), {});
    await c('#atcBtn');
    for (const width of [390, 320]) {
      await q.setViewportSize({ width, height: 760 });
      assert.ok(await q.locator('#arrivalDialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    assert.deepEqual(errors, []);
    console.log('Continuous ATC start, timed clearance, physical CDU, non-teleport EXEC, baros and non-auto checklist passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
