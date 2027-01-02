// Browser acceptance: one manual procedural DENU2E ILSX RWY 21 arrival, strict 5+4 checklist.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const BASE = process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const PAGE_URL = BASE + (BASE.includes('?') ? '&' : '?') + 'setup=1';
const METAR = 'METAR EHEH 311125Z 21012KT 9999 FEW040 12/06 Q1015 NOSIG';
const ROUTE = ['PPOS', 'DENUT', 'RIMBU', 'LIKDO', 'TUPAK', 'IPTAS', 'EH582', 'EH594', 'BESTI', 'GILIV', 'EH567', 'EH584', 'RWY21'];
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }); page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.route('https://metar.vatsim.net/EHEH', r => r.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: METAR }));
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window); let tick, time = 100;
      window.requestAnimationFrame = cb => cb.name === 'tick' ? ((tick = cb), 0) : raf(cb);
      window.advance = n => { while (n-- > 0) tick(time += 100); }; });
    const snap = () => page.evaluate(() => window.__trainerSnapshot());
    const txt = async s => ((await page.locator(s).first().textContent()) || '').replace(/\s+/g, ' ').trim();
    const cdu = () => txt('#arrivalCDU .cdu-screen');
    const key = k => page.locator(`#arrivalCDU [data-key="${k}"]`).click();
    const lsk = k => page.locator(`#arrivalCDU [data-lsk="${k}"]`).click();
    const execLit = () => page.getAttribute('#arrivalCDU [data-key="EXEC"]', 'data-lit');
    const keyN = async (sel, k, n) => { await page.locator(sel).focus(); for (; n > 0; n--) await page.keyboard.press(k); };
    const rows = () => page.locator('#checklistList .check-row').evaluateAll(rs => rs.map(r => [r.dataset.item, r.classList.contains('done')]));
    let ticks = 0;
    const step = async n => { await page.evaluate(n => window.advance(n), n); ticks += n; };
    const draw = async () => { await page.waitForTimeout(45); await page.evaluate(() => window.advance(1)); ticks++; };
    const wait = async (pred, label, max = 30000, chunk = 20) => {
      for (const end = ticks + max; ticks < end;) {
        await step(chunk); const s = await snap();
        if (pred(s)) { await draw(); return snap(); }
      }
      const s = await snap(); assert.fail(`timeout ${label}: t=${s.sim.t} wp=${s.sim.activeWp} phase=${s.sim.phase} radio=${s.sim.radio?.stage}`);
    };
    const seen = [];
    async function tuneCom(freq) {
      await page.locator('#comActive').click();
      for (const d of String(freq).replace(/[^0-9]/g, '')) await page.locator(`[data-com-key="${d}"]`).click();
      await page.locator('#comEntryStore').click();
    }
    async function reply(stage, re) {
      const r = (await snap()).sim.radio;
      assert.equal(r.stage, stage); assert.match(r.callText, re);
      assert.equal(r.log.at(-1).text, r.callText); assert.match(r.pending, /Ryanair 4821\.$/);
      assert.deepEqual(r.suggestions, [{ text: r.pending, correct: true }]);
      seen.push(stage); assert.equal(r.chimes, seen.length);
      assert.equal(await page.locator('#atcNotice').isVisible(), true); assert.equal((await page.locator('#atcBtn').innerText()).trim(), 'ATC ●');
      const btn = page.locator('#atcNotice [data-atc-reply="0"]');
      assert.equal((await btn.innerText()).trim(), r.pending);
      await btn.click();
      const next = stage === 'handoff' ? '124.530' : stage === 'tower' ? '131.005' : stage === 'vacate' ? '121.930' : null;
      if (next) await tuneCom(next);
      const a = (await snap()).sim.radio; assert.equal(a.pending, null);
      assert.deepEqual([a.log.at(-1).station, a.log.at(-1).text, a.chimes], ['Ryanair 4821', r.pending, r.chimes]);
      return a;
    }
    await page.goto(PAGE_URL, { waitUntil: 'load' });
    assert.equal(await page.locator('#setupDialog').evaluate(d => d.open), true);
    await page.click('#setupModeManual');
    await page.selectOption('#setupStar', 'DENU2E'); await page.selectOption('#setupRunway', '21'); await page.selectOption('#setupApproach', 'ILSX');
    await page.locator('input[name="setupWx"][value="live"]').click();
    await page.waitForFunction(() => !document.getElementById('setupStart').disabled && /QNH 1015/.test(document.getElementById('setupWeather').textContent));
    assert.match(await txt('#setupWeather'), /QNH 1015 hPa.*wind 207°\/12 kt MAG.*no ceiling reported.*10\.0 km.*12°C/);
    await page.click('#setupStart');
    await page.waitForFunction(() => !document.getElementById('setupDialog').open && window.__trainerSnapshot().sim.radio?.stage === 'inbound');
    await draw();
    let s = await snap();
    assert.deepEqual([s.scenario.arrivalConfig.mode, s.scenario.arrivalConfig.starId, s.scenario.arrivalConfig.runwayId, s.scenario.arrivalConfig.variantId, s.scenario.arrivalConfig.transitionId], ['manual', 'DENU2E', '21', 'ILSX', 'IPTAS2F']);
    assert.deepEqual([s.scenario.weather.sourceType, s.scenario.weather.qnh, s.scenario.weather.windDir, s.scenario.weather.ceilingFt, s.scenario.weather.visibilityM], ['metar', 1015, 207, 30000, 10000]);
    assert.deepEqual([s.sim.radio.stage, s.sim.radio.log.length, s.sim.radio.chimes, s.scenario.routePoints.map(p => p.name)], ['inbound', 0, 0, ['PPOS', 'DENUT']]);
    assert.equal(s.state.com.active, '125.750');
    assert.match(s.sim.radio.station, /Amsterdam Control.*125\.750/);
    await wait(x => !!x.sim.radio.pending, 'STAR call', 8000);
    await reply('star', /DENUT 2E arrival, runway 21, descend flight level 100\.$/);
    await page.click('#atcBtn'); await key('DEP ARR'); assert.match(await cdu(), /ARRIVALS EHEH ARR>/);
    await lsk('2R'); assert.match(await cdu(), /ARR EHEH/);
    await lsk('2L'); assert.match(await cdu(), /DENU2E<SEL>/);
    await key('LEGS'); assert.match(await cdu(), /MOD RTE 1 LEGS/);
    assert.match(await cdu(), /DENUT.*IPTAS/); assert.equal(await execLit(), 'true');
    const preStar = await snap();
    await key('EXEC');
    const postStar = await snap();
    assert.deepEqual([postStar.sim.radio.starActive, postStar.sim.radio.executed], [true, false]);
    assert.deepEqual(postStar.scenario.routePoints.map(p => p.name), ['PPOS', 'DENUT', 'RIMBU', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI']);
    assert.deepEqual(['t', 'x', 'y', 'alt'].map(k => postStar.sim[k]), ['t', 'x', 'y', 'alt'].map(k => preStar.sim[k]));
    assert.match(await cdu(), /ACT RTE 1 LEGS/);
    await page.click('#arrivalClose');
    await keyN('#mcpAltKnob', 'PageDown', 2); await page.click('[data-mcp="vnav"]');
    s = await snap();
    assert.deepEqual([s.state.mcp.alt, s.state.mcp.modes.rollMode, s.state.mcp.modes.pitchMode, await txt('#fmaPitch')], [10000, 'LNAV', 'VNAV PTH', 'VNAV PTH']);
    await wait(x => !!x.sim.radio.pending, 'handoff call', 12000);
    let r = await reply('handoff', /contact Eindhoven Arrival 124\.530\.$/);
    assert.match(r.station, /Eindhoven Arrival/);
    await wait(x => !!x.sim.radio.pending, 'expect call', 5000);
    r = await reply('expect', /descend flight level 70, expect IPTAS 2F approach for ILS X RWY 21\.$/);
    assert.deepEqual([r.expected, r.approachCleared], [true, false]);
    await keyN('#mcpAltKnob', 'PageDown', 3); await step(5); s = await snap();
    assert.deepEqual([s.state.mcp.alt, s.state.mcp.modes.pitchMode], [7000, 'VNAV ALT']);
    await page.click('[data-mcp="altIntv"]');
    await step(2); s = await snap();
    assert.equal(s.state.mcp.modes.pitchMode, 'VNAV PTH');
    await page.click('#atcBtn'); await key('DEP ARR'); await lsk('2R'); await lsk('2R');
    assert.match(await cdu(), /TRANS.*IPTAS2F/);
    await lsk('2R'); assert.match(await cdu(), /IPTAS2F<SEL>.*MOD/); assert.equal(await execLit(), 'true');
    await key('LEGS'); assert.match(await cdu(), /MOD RTE 1 LEGS/);
    await key('NEXT'); assert.match(await cdu(), /EH594.*GILIV/);
    s = await snap();
    assert.deepEqual([s.sim.radio.approachCleared, s.sim.radio.executed], [false, false]);
    assert.deepEqual(s.scenario.routePoints.map(p => p.name), ['PPOS', 'DENUT', 'RIMBU', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI']);
    await page.click('#arrivalClose');
    await wait(x => !!x.sim.radio.pending, 'clearance call', 10000);
    r = await reply('clearance', /cleared IPTAS 2F approach, ILS X RWY 21, QNH 1015\.$/);
    assert.deepEqual([r.approachCleared, r.executed], [true, false]);
    await page.click('#atcBtn'); await key('LEGS'); assert.match(await cdu(), /MOD RTE 1 LEGS/); assert.equal(await execLit(), 'true');
    const preExec = await snap();
    await key('EXEC');
    const postExec = await snap();
    assert.deepEqual([postExec.sim.radio.executed, postExec.sim.radio.approachCleared], [true, true]);
    assert.deepEqual(postExec.scenario.routePoints.map(p => p.name), ROUTE);
    assert.deepEqual(['t', 'x', 'y', 'alt'].map(k => postExec.sim[k]), ['t', 'x', 'y', 'alt'].map(k => preExec.sim[k]));
    assert.equal(postExec.state.mcp.alt, 7000);
    assert.match(await cdu(), /ACT RTE 1 LEGS/);
    await page.click('#arrivalClose'); await draw();
    s = await wait(x => x.sim.activeWp > ROUTE.indexOf('EH594'), 'EH594', 6000, 10);
    assert.deepEqual([s.state.baro.captStd, s.state.baro.foStd], [true, true]);
    await page.click('#baroCaptKnob');
    s = await snap();
    assert.deepEqual([s.state.baro.captStd, s.state.baro.foStd, s.state.baro.capt, s.state.baro.fo, await txt('#baroCapt')], [false, false, 1015, 1015, '1015']);
    await page.click('#navXfer');
    const preCrs = (await snap()).state.nav.crs;
    if (preCrs === 212) { await keyN('#navCrsKnob', 'PageUp', 13); await keyN('#navCrsKnob', 'PageDown', 13); }
    else { await keyN('#navCrsKnob', 'PageUp', 13); await keyN('#navCrsKnob', 'ArrowRight', 2); }
    for (let i = 0; i < 3; i++) await page.click('#abKnob');
    await page.click('.light-switch[data-light="left"]'); await page.click('.light-switch[data-light="right"]');
    await page.click('.start-switch[data-start="eng1"]'); await page.click('.start-switch[data-start="eng2"]');
    await page.click('#sbHandle'); await page.click('#gearHandle'); await page.click('.flap-detent[data-flap="30"]');
    await keyN('#mcpAltKnob', 'PageDown', 5); await page.click('[data-mcp="altIntv"]'); await page.click('[data-mcp="app"]'); await page.click('[data-mcp="cmdB"]');
    s = await snap();
    assert.deepEqual([s.state.nav.active, s.state.nav.crs, s.state.autobrake, s.state.transponder], ['109.75', 212, '3', 'TA/RA']);
    assert.deepEqual([s.state.lights.left, s.state.lights.right, s.state.start.eng1, s.state.start.eng2, s.state.speedbrake], [true, true, 'CONT', 'CONT', 'ARMED']);
    assert.deepEqual([s.state.gear.handle, s.state.flaps, s.state.mcp.alt, s.state.mcp.modes.app, s.state.mcp.modes.cmdA, s.state.mcp.modes.cmdB], ['down', 30, 2000, true, true, true]);
    s = await wait(x => x.state.gear.position === 'down' && !x.state.gear.transit && Math.abs(x.state.flapPos - 23) < 1e-4, 'gear/flaps', 700, 10);
    assert.equal(s.state.mcp.modes.gsCaptured, false);
    let list = await rows();
    assert.deepEqual(list.map(r => r[0]), ['altimeters', 'rwy_autobrake', 'runway_inhibit']);
    assert.deepEqual(list.map(r => r[1]), [false, false, false]);
    for (const id of ['altimeters', 'rwy_autobrake']) {
      await page.locator(`#checklistList .check-row[data-item="${id}"]`).click();
      assert.equal((await snap()).guided.done[id], true, `approach ${id}`);
    }
    list = await rows();
    assert.deepEqual(list.map(r => r[0]), ['start', 'altimeters', 'speedbrake', 'gear', 'flaps']);
    assert.equal((await snap()).guided.phase, 'landing');
    for (const id of list.map(r => r[0])) {
      await page.locator(`#checklistList .check-row[data-item="${id}"]`).click();
      assert.equal((await rows()).find(r => r[0] === id)[1], true, `landing ${id}`);
    }
    await page.waitForFunction(() => /Landing checklist complete|Approach and landing complete/i.test((document.getElementById('captionText')?.textContent || '') + ' ' + (document.getElementById('focusCard')?.textContent || '')), null, { timeout: 5000 });
    assert.ok((await rows()).every(r => r[1]), 'landing rows verified');
    await wait(x => !!x.sim.radio.pending, 'tower call', 12000, 10);
    r = await reply('tower', /contact Eindhoven Tower 131\.005\.$/); assert.match(r.station, /Eindhoven Tower/);
    s = await wait(x => x.state.mcp.modes.gsCaptured, 'LOC/GS', 8000, 5);
    const md = s.state.mcp.modes;
    assert.ok(md.locCaptured && md.gsCaptured && md.cmdA && md.cmdB && md.rollMode === 'VOR/LOC' && md.pitchMode === 'G/S' && md.atMode === 'MCP SPD');
    await keyN('#mcpSpdKnob', 'PageDown', 9); await keyN('#mcpSpdKnob', 'ArrowDown', 9);
    assert.equal((await snap()).state.mcp.spd, 151);
    await wait(x => !!x.sim.radio.pending, 'landing call', 6000, 5);
    r = await reply('landing', /wind 207 degrees 12 knots, runway 21, cleared to land\.$/); assert.equal(r.cleared, true);
    await page.click('#landBtn');
    s = await snap(); assert.ok(s.sim.landCall); assert.deepEqual(s.sim.landCall.issues, []);
    s = await wait(x => !!x.sim.decision, 'decision', 5000, 5);
    assert.deepEqual([s.sim.decision.summary, s.sim.decision.issues, s.sim.decision.acceptable, s.state.mcp.modes.flareArmed], ['LAND OK · on time', [], true, true]);
    await draw(); assert.deepEqual([await txt('#fmaAp'), await txt('#fmaPitchArmed')], ['LAND 3', 'FLARE']);
    let flare = false, tdSnap = null;
    for (let i = 0; i < 600 && !tdSnap; i++) {
      await step(5);
      const c = await snap(), m = c.state.mcp.modes;
      if (m.cmdA && m.cmdB && m.flareEngaged) flare = true;
      if (c.sim.touchdown) { await draw(); tdSnap = await snap(); }
    }
    assert.ok(tdSnap && flare, 'dual flare and touchdown');
    const td = tdSnap.sim.touchdown;
    assert.ok(td.success && td.flareUsed && td.reason === null, 'successful autoland touchdown');
    s = await wait(x => !!x.sim.radio.pending, 'vacate call', 6000, 5);
    assert.equal(s.sim.phase, 'taxi');
    const taxi = s.sim.taxi; assert.ok(taxi && taxi.exit && taxi.stand);
    assert.ok(!(await txt('#fpRemaining')).includes(taxi.stand), 'stand revealed before Ground call');
    r = await reply('vacate', new RegExp(`vacate via ${esc(taxi.exit)}, contact Ground 121\\.930\\.$`));
    assert.deepEqual([r.stage, r.taxiCleared], ['ground_handoff', false]); assert.match(r.station, /Eindhoven Ground/);
    s = await wait(x => !!x.sim.radio.pending, 'taxi call', 4000, 5);
    assert.deepEqual([s.sim.radio.stage, s.sim.radio.taxiCleared], ['taxi', false]);
    assert.ok(s.sim.taxi.distanceM <= s.sim.taxi.vacateDistanceM + 0.5, 'taxi hold at runway exit');
    assert.ok(s.sim.taxi.vacateDistanceM <= s.sim.taxi.exitDistanceM + 40, 'taxi hold point too far past exit: ' + JSON.stringify({ vacate: s.sim.taxi.vacateDistanceM, exit: s.sim.taxi.exitDistanceM }));
    const stand = s.sim.taxi.stand;
    const via = s.sim.taxi.crossing ? `${s.sim.taxi.exit} and ${s.sim.taxi.crossing}` : s.sim.taxi.exit;
    r = await reply('taxi', new RegExp(`taxi to stand ${esc(stand)} via ${esc(via)}\\.$`)); assert.equal(r.taxiCleared, true);
    s = await wait(x => !!x.sim.radio.pending, 'parked call', 20000);
    assert.deepEqual([s.sim.phase, s.sim.taxi.parked, s.sim.touchdown.parked], ['stopped', true, true]);
    r = await reply('parked', new RegExp(`stand ${esc(stand)}, welcome to Eindhoven\\.$`));
    assert.deepEqual([r.stage, r.chimes, r.log.at(-1).text], ['complete', 9, `Stand ${stand}, thank you, Ryanair 4821.`]);
    assert.deepEqual(seen, ['star', 'handoff', 'expect', 'clearance', 'tower', 'landing', 'vacate', 'taxi', 'parked']);
    s = await snap();
    assert.deepEqual([s.sim.phase, s.sim.taxi.parked, s.sim.touchdown.parkedStand, s.sim.groundSpeed], ['stopped', true, stand, 0]);
    await draw(); assert.match(await txt('#captionText'), new RegExp(`Parked ${esc(stand)}`));
    await page.click('#atcBtn');
    assert.equal(await txt('#arrivalPosition'), `Parked · ${stand} · GS 0 kt`);
    assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);
    console.log(`PASS: manual procedural DENU2E ILSX 21; FCOM flow + 3/5 checklists; 9 calls/chimes; dual ILS; taxi hold; parked ${stand}`);
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
