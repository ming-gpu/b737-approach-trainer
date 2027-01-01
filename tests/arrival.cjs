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
    assert.equal(await p.textContent('#approachCurrent'), 'EHEH · ILS X RWY 21');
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

    // Reference page, available charts/instruments before ATC clearance, single
    // RNP Y FMC procedure, weight limit, dynamic procedure switching, baros and autobrake.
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
    assert.match(atis, /Runway 21 dry/);
    assert.match(atis, new RegExp(`QNH ${qnh} hPa`));
    assert.match(atis, /Wind \d{3}°\/\d+(?:G\d+)? kt MAG/);
    assert.match(atis, /(Ceiling|No ceiling)/);
    assert.match(atis, /Visibility \d+\.\d km/);
    assert.equal(await q.locator('#arrivalPlate').getAttribute('hidden'), null);

    await k('INIT REF');
    await l('5L');
    for (const digit of '60000') await k(digit);
    await l('1L');
    for (const digit of '40') await k(digit);
    await l('1R');
    assert.match(await q.innerText('.cdu-screen'), /60000 KG[\s\S]*FLAPS[\s\S]*40[\s\S]*135 KT/);
    let st = await qsnap();
    assert.deepEqual([st.scenario.plan.weightKg, st.scenario.plan.flaps, st.scenario.plan.vref], [60000,40,135]);

    // MAX 8 MLW limit: 69,308 kg accepted; above it rejected with the new limit message.
    for (const digit of '69309') await k(digit);
    await l('1L');
    assert.match(await q.innerText('.cdu-screen'), /WEIGHT 55-69\.3 T/);
    assert.equal((await qsnap()).scenario.plan.weightKg, 60000);
    for (const digit of '69308') await k(digit);
    await l('1L');
    assert.match(await q.innerText('.cdu-screen'), /69308 KG/);
    assert.equal((await qsnap()).scenario.plan.weightKg, 69308);
    for (const digit of '60000') await k(digit);
    await l('1L');
    assert.equal((await qsnap()).scenario.plan.weightKg, 60000);

    // Before any ATC STAR call or approach expectation: runway, one RNP Y
    // procedure and transitions are visible, and STAR/approach EXEC is allowed.
    await k('DEP ARR');
    assert.match((await rows())['4'][1], /^RWY 21$/);
    await l('2R');
    assert.match(await q.innerText('.cdu-screen'), /ARR EHEH/);
    const arrRows = await rows();
    const approachRows = Object.values(arrRows).map(r => r[1]).filter(t => /^APCH /.test(t));
    assert.deepEqual(approachRows, ['APCH ILS X', 'APCH LOC X', 'APCH ILS Y', 'APCH LOC Y', 'APCH RNP Y']);
    assert.equal(approachRows.filter(t => /RNP Y/.test(t)).length, 1);
    assert.doesNotMatch(await q.innerText('.cdu-screen'), /RNP Y LNAV|LNAV\/VNAV minima|LNAV minima/);
    await l('2L'); // DENU2E
    assert.match(await q.innerText('.cdu-screen'), /DENU2E<SEL>/);
    // Show transitions before ATC issues anything.
    await l('2R'); // ILSX
    assert.match(await q.innerText('.cdu-screen'), /TRANS/);
    assert.match(await q.innerText('.cdu-screen'), /IPTAS2F/);
    await l('6L');
    await k('LEGS');
    await l('6L'); // ERASE the pending variant so only the STAR will execute
    await k('DEP ARR');
    await l('2R');
    await l('2L'); // DENU2E only
    // Execute the STAR alone before the ATC STAR call.
    await k('LEGS');
    await k('EXEC');
    st = await qsnap();
    assert.equal(st.sim.radio.stage, 'inbound');
    assert.equal(st.sim.radio.starIssued, false);
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.sim.radio.executed, false);
    assert.deepEqual(st.scenario.routePoints.map(x => x.name), ['PPOS','DENUT','RIMBU','LIKDO','TUPAK','IPTAS','EHOJI']);
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'false');

    const starCall = await advanceToPending(q, 'star');
    assert.equal(starCall.sim.radio.stage, 'star');
    assert.equal((await qsnap()).sim.radio.starIssued, true);
    await q.locator('[data-radio="readback"]').click();
    assert.equal((await qsnap()).sim.radio.pending, null);

    // Select a different approach variant/transition than the scenario's ATC
    // assignment before expect/clearance. It must execute and update the active
    // simulation without moving the aircraft or resetting the radio.
    const beforeSwitch = await qsnap();
    await k('DEP ARR');
    await l('2R');
    await l('3R'); // LOC X from the ARRIVALS page
    await l('2R'); // IPTAS2F
    await k('EXEC');
    st = await qsnap();
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.sim.radio.executed, true);
    assert.equal(st.scenario.variant, 'LOCX');
    assert.equal(st.scenario.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.title, 'LOC X RWY 21');
    assert.equal(st.scenario.arrivalConfig.variantId, 'LOCX');
    assert.equal(st.scenario.arrivalConfig.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.isLoc, true);
    assert.equal(st.scenario.rnp, null);
    assert.ok(st.scenario.routePoints.map(x => x.name).includes('EH584'));
    assert.equal(st.scenario.routePoints.at(-1).name, 'RWY21');
    assert.deepEqual(
      [st.sim.x, st.sim.y, st.sim.alt, st.sim.ias, st.sim.t, st.sim.radio.stage, st.sim.radio.station,
        st.sim.radio.starIssued, st.sim.radio.expected, st.sim.radio.approachCleared, st.sim.radio.log.length],
      [beforeSwitch.sim.x, beforeSwitch.sim.y, beforeSwitch.sim.alt, beforeSwitch.sim.ias, beforeSwitch.sim.t,
        beforeSwitch.sim.radio.stage, beforeSwitch.sim.radio.station, beforeSwitch.sim.radio.starIssued,
        beforeSwitch.sim.radio.expected, beforeSwitch.sim.radio.approachCleared, beforeSwitch.sim.radio.log.length]
    );
    assert.equal(await q.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'false');
    assert.match(await q.innerText('.cdu-screen'), /LOC X<ACT>/);
    assert.match(await q.textContent('#approachCurrent'), /LOC X RWY 21/);
    assert.equal((await qsnap()).state.nav.anpNm, null);

    const expectCall = await advanceToPending(q, 'expect', { autoAck: true });
    assert.equal(expectCall.sim.radio.stage, 'expect');
    assert.equal((await qsnap()).sim.radio.expected, true);
    assert.match(expectCall.sim.radio.pending, /expect IPTAS 2F for LOC X RWY 21/);
    await q.locator('[data-radio="readback"]').click();
    assert.equal((await qsnap()).sim.radio.pending, null);

    // Switch to the single RNP Y procedure before clearance. ATC clearance then
    // uses the selected procedure and the RNP instruments update immediately.
    const beforeRnp = await qsnap();
    await k('DEP ARR');
    await l('2R');
    await l('6R'); // RNP Y (one procedure)
    await l('2R'); // IPTAS2F
    await k('EXEC');
    st = await qsnap();
    assert.equal(st.sim.radio.executed, true);
    assert.equal(st.scenario.variant, 'RNP');
    assert.equal(st.scenario.title, 'RNP Y RWY 21');
    assert.equal(st.scenario.rnp, 'LNAV/VNAV');
    assert.equal(st.scenario.decisionAltFt, 354);
    assert.equal(st.scenario.decisionLabel, 'DA');
    assert.equal(st.scenario.arrivalConfig.variantId, 'RNP');
    assert.equal(st.scenario.arrivalConfig.transitionId, 'IPTAS2F');
    assert.ok(st.scenario.routePoints.map(x => x.name).includes('GILIV'));
    assert.equal(st.scenario.routePoints.at(-1).name, 'RWY21');
    assert.equal(st.scenario.routePoints.some(x => x.name === 'EH584'), false);
    assert.deepEqual(
      [st.sim.x, st.sim.y, st.sim.alt, st.sim.ias, st.sim.t, st.sim.radio.stage, st.sim.radio.station,
        st.sim.radio.expected, st.sim.radio.approachCleared],
      [beforeRnp.sim.x, beforeRnp.sim.y, beforeRnp.sim.alt, beforeRnp.sim.ias, beforeRnp.sim.t,
        beforeRnp.sim.radio.stage, beforeRnp.sim.radio.station, beforeRnp.sim.radio.expected,
        beforeRnp.sim.radio.approachCleared]
    );
    st = await qsnap();
    assert.equal(st.state.nav.anpNm, 0.05);
    assert.equal(st.state.nav.crs, st.scenario.crs);
    assert.match(await q.innerText('.cdu-screen'), /RNP Y<ACT>/);

    const clearanceCall = await advanceToPending(q, 'clearance', { autoAck: true });
    assert.equal(clearanceCall.sim.radio.stage, 'clearance');
    assert.equal(clearanceCall.sim.radio.pending != null, true);
    assert.equal((await qsnap()).sim.radio.approachCleared, false);
    assert.match(clearanceCall.sim.radio.pending, /Cleared IPTAS 2F approach, RNP Y RWY 21, QNH/);
    await q.locator('[data-radio="readback"]').click();
    st = await qsnap();
    assert.equal(st.sim.radio.approachCleared, true);
    assert.equal(st.sim.radio.pending, null);
    assert.equal(st.sim.radio.executed, true);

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
    console.log('Continuous ATC start, pre-clearance CDU EXEC, single RNP Y, dynamic switching, weight limit, charts and Information Alpha passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
