// Arrival-first startup: random hidden assignment, manual selection and live METAR.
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
    await p.goto(url);
    await p.waitForTimeout(180);
    assert.equal(await p.locator('#setupDialog').evaluate(d => d.open), true);
    const idle = await p.evaluate(() => window.__trainerSnapshot());
    await p.waitForTimeout(250);
    assert.equal((await p.evaluate(() => window.__trainerSnapshot())).sim.t, idle.sim.t, 'flight ran behind setup');
    assert.equal(await p.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    const randomText = await p.innerText('#setupDialog');
    assert.match(randomText, /Random arrival/);
    assert.doesNotMatch(randomText, /DENUT|LNO|ILS X|LOC X|RNP Y/);
    const wx1 = await p.innerText('#setupWeather');
    await p.click('#setupRefresh');
    const wx2 = await p.innerText('#setupWeather');
    assert.notEqual(wx1, wx2, 'new random arrival did not reroll weather');
    await p.click('#setupStart');
    await p.waitForTimeout(350);
    assert.equal(await p.locator('#setupDialog').evaluate(d => d.open), false);
    const launched = await p.evaluate(() => window.__trainerSnapshot());
    const cfg = launched.scenario.arrivalConfig;
    assert.equal(cfg.mode, 'random');
    assert.equal(cfg.hidden, true);
    assert.ok(cfg.startNm >= 16 && cfg.startNm <= 24);
    assert.equal(launched.scenario.weather.source, 'random');
    assert.ok(['DENU2E', 'LNO4E'].includes(cfg.starId));
    assert.ok(['ILSX', 'LOCX', 'RNP', 'LNAV'].includes(cfg.variantId));
    assert.ok(launched.sim.t > 0.2 && launched.sim.radio.stage === 'inbound' && launched.sim.radio.log.length === 0);
    assert.doesNotMatch(await p.textContent('#approachCurrent'), /ILS|LOC|RNP/);
    for (let i = 0; i < 3; i++) await p.click('#arrivalRate');
    await p.waitForFunction(() => window.__trainerSnapshot().sim.radio.pending);
    const call = await p.evaluate(() => window.__trainerSnapshot().sim.radio);
    assert.equal(call.stage, 'star');
    assert.equal(call.chimes, 1);
    assert.ok(!call.suggestions.find(s => s.correct).text.includes(cfg.approachLabel), 'approach leaked in first ATC call');
    assert.equal(await p.locator('#atcNotice').isVisible(), true);
    assert.equal(await p.locator('#atcNoticeReplies button').count(), 1);
    assert.equal(await p.locator('#atcNoticeReplies button').innerText(), call.pending);
    assert.match(await p.innerText('#atcNotice'), /Suggested reply/);
    await p.click('#atcNoticeOpen');
    assert.equal(await p.locator('#arrivalDialog').evaluate(d => d.open), true);
    assert.equal(await p.locator('#atcNotice').isVisible(), false);
    await p.click('#arrivalClose');
    await p.locator('#atcNotice').waitFor({ state: 'visible' });
    assert.equal(await p.locator('#atcNotice').isVisible(), true);
    assert.equal(call.suggestions.length, 1);
    assert.equal(call.suggestions[0].correct, true);
    await p.locator('[data-atc-reply="0"]').click();
    const ack = await p.evaluate(() => window.__trainerSnapshot().sim.radio);
    assert.equal(ack.pending, null);
    assert.equal(await p.locator('#atcNotice').isVisible(), false);
    assert.equal(ack.log.at(-1).station, 'Ryanair 4821');
    assert.equal(ack.log.at(-1).text, call.pending);
    await p.click('#resetBtn');
    await p.waitForTimeout(80);
    const reset = await p.evaluate(() => window.__trainerSnapshot());
    assert.deepEqual(reset.scenario.arrivalConfig, cfg);
    assert.equal(reset.sim.radio.stage, 'inbound');
    assert.equal(reset.sim.radio.log.length, 0);

    // Manual arrival and approach selection.
    const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    q.on('pageerror', e => errors.push(e.message));
    await q.goto(url);
    await q.click('#setupModeManual');
    assert.deepEqual(await q.locator('#setupStar option').allTextContents(), ['DENUT 2E — via IPTAS', 'LNO 4E — via SOPVI']);
    await q.selectOption('#setupStar', 'LNO4E');
    await q.selectOption('#setupRunway', '03');
    await q.selectOption('#setupApproach', 'RNP');
    assert.match(await q.textContent('#setupArrivalMeta'), /SOPVI.*SOPVI 2D.*Runway 03/);
    await q.click('#setupStart');
    await q.waitForTimeout(250);
    const manual = await q.evaluate(() => window.__trainerSnapshot());
    assert.equal(manual.scenario.arrivalConfig.mode, 'manual');
    assert.equal(manual.scenario.arrivalConfig.hidden, false);
    assert.equal(manual.scenario.arrivalConfig.startNm, 18);
    assert.equal(manual.scenario.arrivalConfig.starId, 'LNO4E');
    assert.equal(manual.scenario.runwayId, '03');
    assert.equal(manual.scenario.variant, 'RNP');
    assert.equal(manual.scenario.transitionId, 'SOPVI2D');
    assert.equal(manual.scenario.start.ias, 250);
    assert.match(await q.textContent('#approachCurrent'), /DCT LNO/);

    // A real EHEH METAR drives runway and approach selection; no approach is revealed.
    const m = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    m.on('pageerror', e => errors.push(e.message));
    await m.route('https://metar.vatsim.net/EHEH', r => r.fulfill({
      status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' },
      body: 'METAR EHEH 311225Z AUTO 23014KT 190V260 9999 FEW020 SCT030 BKN045 07/03 Q0994 BLU NOSIG'
    }));
    await m.goto(url);
    await m.locator('input[name="setupWx"][value="live"]').click();
    await m.waitForFunction(() => /994/.test(document.getElementById('setupWeather').innerText));
    assert.match(await m.innerText('#setupWeather'), /227°\/14 kt MAG[\s\S]*headwind 14 kt[\s\S]*Ceiling 4500 ft AGL[\s\S]*10\.0 km[\s\S]*7°C/);
    assert.doesNotMatch(await m.innerText('#setupDialog'), /DENUT|LNO|ILS X|LOC X|RNP Y/);
    assert.equal(await m.locator('#setupStart').isDisabled(), false);
    await m.click('#setupStart');
    await m.waitForTimeout(200);
    const live = await m.evaluate(() => window.__trainerSnapshot());
    assert.equal(live.scenario.weather.source, 'live');
    assert.equal(live.scenario.weather.sourceType, 'metar');
    assert.equal(live.scenario.weather.qnh, 994);
    assert.equal(live.scenario.weather.ceilingFt, 4500);
    assert.equal(live.scenario.weather.windDir, 227);
    assert.equal(live.scenario.arrivalConfig.runwayId, '21', 'wind should select runway 21');
    assert.ok(['RNP', 'LNAV', 'LOCX', 'ILSX'].includes(live.scenario.arrivalConfig.variantId));

    // Offline/failed METAR must not start an unverified live flight.
    const e = await browser.newPage({ viewport: { width: 390, height: 844 } });
    e.on('pageerror', err => errors.push(err.message));
    await e.route('https://metar.vatsim.net/EHEH', r => r.fulfill({ status: 503, body: '' }));
    await e.goto(url);
    await e.locator('input[name="setupWx"][value="live"]').click();
    await e.waitForFunction(() => !document.getElementById('setupError').hidden);
    assert.equal(await e.locator('#setupStart').isDisabled(), true);
    for (const width of [390, 320]) {
      await e.setViewportSize({ width, height: 760 });
      assert.ok(await e.locator('#setupDialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    await e.locator('input[name="setupWx"][value="random"]').click();
    await e.waitForFunction(() => !document.getElementById('setupStart').disabled);
    assert.equal(await e.locator('#setupError').isVisible(), false);
    assert.match(await e.innerText('#setupWeather'), /QNH/);

    assert.deepEqual(errors, []);
    console.log('Startup setup, hidden random arrival, live METAR, clickable replies and mobile passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
