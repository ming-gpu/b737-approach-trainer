const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const {
  installArrivalClock, snapshot, advanceToPending
} = require('./helpers/arrival-clock.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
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

    // Reference page, hidden pages, STAR/approach gates, realistic mismatch,
    // clearance acknowledgement, baros and autobrake.
    const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    q.setDefaultTimeout(12000);
    q.on('pageerror', e => errors.push(e.message));
    await installArrivalClock(q);
    const c = selector => q.locator(selector).click();
    const k = name => c(`#arrivalCDU [data-key="${name}"]`);
    const l = id => c(`#arrivalCDU [data-lsk="${id}"]`);
    const qsnap = () => snapshot(q);
    const rows = () => q.evaluate(() => Object.fromEntries([...document.querySelectorAll('#arrivalCDU .cdu-row')].map(row => [
      row.dataset.row,
      [...row.querySelectorAll('.cdu-cell')].map(cell => cell.innerText.replace(/\s+/g, ' ').trim())
    ])));
    await q.goto(url);
    await c('#setupModeManual');
    await q.selectOption('#setupStar', 'DENU2E');
    await q.selectOption('#setupRunway', '21');
    await q.selectOption('#setupApproach', 'ILSX');
    await c('#setupStart');
    const qnh = (await qsnap()).scenario.weather.qnh;
    const presetQnh = qnh > 980 ? qnh - 1 : qnh + 1;
    let capBaro = (await qsnap()).state.baro;
    assert.equal(capBaro.captStd, true);
    assert.equal(capBaro.capt, 1013);
    await q.locator('#baroCaptKnob').focus();
    await q.keyboard.press(presetQnh < qnh ? 'ArrowDown' : 'ArrowUp');
    capBaro = (await qsnap()).state.baro;
    assert.deepEqual([capBaro.captStd, capBaro.capt, capBaro.prevCapt], [true, 1013, presetQnh]);
    assert.equal((await q.innerText('#baroCapt')).trim(), 'STD');
    assert.equal(((await q.locator('#pfdQnh').textContent()) || '').trim(), 'STD');
    assert.equal(((await q.locator('#pfdQnhPreselect').textContent()) || '').trim(), String(presetQnh));
    assert.match(await q.getAttribute('#baroCaptKnob', 'aria-valuetext'), new RegExp(`QNH ${presetQnh} preselected`));
    await q.locator('#baroCaptKnob').click();
    capBaro = (await qsnap()).state.baro;
    assert.deepEqual([capBaro.captStd, capBaro.capt], [false, presetQnh]);
    assert.equal(((await q.locator('#pfdQnh').textContent()) || '').trim(), `${presetQnh} hPa`);
    assert.equal(await q.locator('#pfdQnhPreselect').isVisible(), false);
    // Restore STD and the target QNH memory for the later linked-knob check.
    await q.locator('#baroCaptKnob').click();
    await q.keyboard.press(presetQnh < qnh ? 'ArrowUp' : 'ArrowDown');
    capBaro = (await qsnap()).state.baro;
    assert.deepEqual([capBaro.captStd, capBaro.capt, capBaro.prevCapt], [true, 1013, qnh]);

    await c('#atcBtn');
    const atis = await q.textContent('#arrivalWeather');
    assert.match(atis, /Information Alpha/);
    assert.match(atis, new RegExp(`QNH ${qnh} hPa`));
    assert.match(atis, /Wind \d{3}°\/\d+(?:G\d+)? kt MAG/);
    assert.match(atis, /(Ceiling|No ceiling)/);
    assert.match(atis, /Visibility \d+\.\d km/);

    await k('INIT REF');
    await l('5L');
    for (const digit of '60000') await k(digit);
    await l('1L');
    for (const digit of '40') await k(digit);
    await l('1R');
    assert.match(await q.innerText('.cdu-screen'), /60000 KG[\s\S]*FLAPS[\s\S]*40[\s\S]*135 KT/);
    let st = await qsnap();
    assert.deepEqual([st.scenario.plan.weightKg, st.scenario.plan.flaps, st.scenario.plan.vref], [60000,40,135]);

    // Before the STAR is issued: RWY and transitions stay hidden, MOD preload
    // works, and EXEC explains why it cannot apply yet.
    await k('DEP ARR');
    assert.match((await rows())['4'][1], /^RWY ---$/);
    await l('2R');
    assert.match(await q.innerText('.cdu-screen'), /ARR EHEH/);
    await l('2L');
    assert.match(await q.innerText('.cdu-screen'), /DENU2E<SEL>/);
    await l('2R');
    assert.match(await q.innerText('.cdu-screen'), /ARR EHEH/);
    assert.doesNotMatch(await q.innerText('.cdu-screen'), /TRANS|IPTAS/);
    assert.equal(await q.getAttribute('#arrivalCDU [data-key="EXEC"]', 'data-lit'), 'true');
    await k('LEGS');
    assert.match(await q.innerText('.cdu-screen'), /MOD RTE 1 LEGS/);
    await k('EXEC');
    assert.match(await q.innerText('.cdu-screen'), /AWAIT STAR CLEARANCE/);
    assert.equal((await qsnap()).sim.radio.starActive, false);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');

    const starCall = await advanceToPending(q, 'star');
    assert.equal(starCall.sim.radio.stage, 'star');
    assert.equal((await qsnap()).sim.radio.starIssued, true);
    await k('DEP ARR');
    assert.match((await rows())['4'][1], /^RWY 21$/);
    // Clear the pending variant-only choice and apply the issued STAR while the
    // first ATC call is still pending readback.
    await k('LEGS');
    await l('6L');
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'false');
    await k('DEP ARR');
    await l('2R');
    await l('2L');
    await k('LEGS');
    assert.match(await q.innerText('.cdu-screen'), /MOD RTE 1 LEGS/);
    await k('EXEC');
    st = await qsnap();
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.sim.radio.executed, false);
    assert.deepEqual(st.scenario.routePoints.map(x => x.name), ['PPOS','DENUT','RIMBU','LIKDO','TUPAK','IPTAS','EHOJI']);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'false');
    // Acknowledge the STAR call while the CDU remains open.
    await q.locator('[data-radio="readback"]').click();
    assert.equal((await qsnap()).sim.radio.pending, null);

    const expectCall = await advanceToPending(q, 'expect', { autoAck: true });
    assert.equal(expectCall.sim.radio.stage, 'expect');
    assert.equal((await qsnap()).sim.radio.expected, true);

    // Expected approach now validated: a different variant reports mismatch;
    // the assigned transition stays MOD until approach clearance is acknowledged.
    await k('DEP ARR');
    await l('2R');
    await l('3R'); // LOC X: valid CDU choice, wrong ATC assignment.
    assert.match(await q.innerText('.cdu-screen'), /TRANS/);
    assert.doesNotMatch(await q.innerText('.cdu-screen'), /OKLOV|RUMER|SOPVI/);
    await l('2R'); // IPTAS2F: STAR-compatible transition.
    await k('EXEC');
    assert.match(await q.innerText('.cdu-screen'), /ROUTE MISMATCH APCH/);
    st = await qsnap();
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.sim.radio.executed, false);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    await l('6L'); // Back to ARR EHEH.
    await l('2R'); // ILS X: assigned approach.
    await l('2R'); // IPTAS2F: assigned transition.
    await k('EXEC');
    assert.match(await q.innerText('.cdu-screen'), /AWAIT APCH CLEARANCE/);
    assert.equal((await qsnap()).sim.radio.executed, false);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    await q.locator('[data-radio="readback"]').click();
    assert.equal((await qsnap()).sim.radio.cleared, false);

    const clearanceCall = await advanceToPending(q, 'clearance', { autoAck: true });
    assert.equal(clearanceCall.sim.radio.stage, 'clearance');
    st = await qsnap();
    assert.equal(st.sim.radio.pending != null, true);
    assert.equal(st.sim.radio.approachCleared, false);
    await k('EXEC');
    assert.match(await q.innerText('.cdu-screen'), /ACK APCH CLEARANCE/);
    assert.equal((await qsnap()).sim.radio.executed, false);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');

    await q.locator('[data-radio="readback"]').click();
    st = await qsnap();
    assert.equal(st.sim.radio.approachCleared, true);
    assert.equal(st.sim.radio.pending, null);
    await k('EXEC');
    st = await qsnap();
    assert.equal(st.sim.radio.executed, true);
    const route = st.scenario.routePoints.map(x => x.name);
    assert.ok(route.includes('GILIV') && route.at(-1) === 'RWY21');
    assert.match(await q.innerText('.cdu-screen'), /ILS X<ACT>/);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'false');

    assert.equal(await q.locator('#foSetting').count(), 0);
    assert.equal(await q.locator('#arrivalBaro').count(), 0);
    assert.doesNotMatch(await q.innerText('#radioPanel'), /F\/O BARO/);
    st = await qsnap();
    assert.deepEqual([st.state.baro.capt, st.state.baro.fo, st.state.baro.captStd, st.state.baro.foStd], [1013, 1013, true, true]);
    await q.locator('details:has(#arrivalBrake) summary').click();
    await c('[data-brake="2"]');
    assert.equal((await qsnap()).scenario.plan.autobrake, '2');
    await c('#arrivalClose');
    await c('#baroCaptKnob');
    st = await qsnap();
    assert.deepEqual([st.state.baro.capt, st.state.baro.fo, st.state.baro.captStd, st.state.baro.foStd], [qnh, qnh, false, false]);
    assert.deepEqual(st.guided.done, {});
    await c('#atcBtn');
    for (const width of [390, 320]) {
      await q.setViewportSize({ width, height: 760 });
      assert.ok(await q.locator('#arrivalDialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    assert.deepEqual(errors, []);
    console.log('Continuous ATC start, timed clearance, gated CDU EXEC, mismatch, hidden pages, baros and Information Alpha passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
