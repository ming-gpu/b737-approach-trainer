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
    await p.addInitScript(() => {
      let state = 0x51f15e;
      Math.random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
    });
    await p.goto(url);
    await p.waitForTimeout(180);
    assert.equal(await p.locator('#setupDialog').evaluate(d => d.open), true);
    const idle = await p.evaluate(() => window.__trainerSnapshot());
    await p.waitForTimeout(250);
    assert.equal((await p.evaluate(() => window.__trainerSnapshot())).sim.t, idle.sim.t, 'flight ran behind setup');
    assert.equal(await p.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    assert.equal((await p.innerText('#approachModeLabel')).trim(), 'FLIGHT');
    assert.match(await p.getAttribute('#approachBtn', 'aria-label'), /Flight setup/i);
    assert.match(await p.innerText('#approachBtn'), /Flight setup/);
    assert.doesNotMatch(await p.locator('.topbar, .approach-bar').allInnerTexts().then(t => t.join(' ')), /ILS X|IPTAS|EH594|EHO|10\.1/);
    const randomText = await p.innerText('#setupDialog');
    assert.match(randomText, /Random arrival/);
    assert.doesNotMatch(randomText, /DENUT|LNO|HELEN|LAMSO|MOLIX|REDFA|TOPPA|OSGOS|ILS X|LOC X|RNP Y/);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#setupDialog').evaluate(d => d.open), true, 'initial setup closed without a flight');
    const wx1 = await p.innerText('#setupWeather');
    await p.click('#setupRefresh');
    const wx2 = await p.innerText('#setupWeather');
    assert.notEqual(wx1, wx2, 'new random arrival did not reroll weather');
    await p.click('#setupStart');
    await p.waitForFunction(() => window.__trainerSnapshot().sim.t > 0.2);
    assert.equal(await p.locator('#setupDialog').evaluate(d => d.open), false);
    const launched = await p.evaluate(() => window.__trainerSnapshot());
    const cfg = launched.scenario.arrivalConfig;
    assert.equal(cfg.mode, 'random');
    assert.equal(cfg.hidden, true);
    assert.ok(cfg.startNm >= 16 && cfg.startNm <= 24);
    assert.equal(launched.scenario.weather.source, 'random');
    assert.ok(['DENU2E', 'LNO4E', 'HELE6E', 'LAMS4E', 'MOLI4E', 'REDF4E', 'TOPP4E', 'OSGO2E'].includes(cfg.starId));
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

    // Reopening from an active flight is the obvious flight menu and generates
    // a fresh random assignment and weather instead of reusing the last preview.
    assert.match(await p.getAttribute('#approachBtn', 'aria-label'), /Flight setup — new arrival/);
    const oldAssignment = JSON.stringify({
      config: reset.scenario.arrivalConfig,
      weather: reset.scenario.weather,
      start: reset.scenario.start
    });
    await p.click('#approachBtn');
    await p.waitForFunction(() => document.getElementById('setupDialog').open);
    assert.equal(await p.locator('#setupCancel').isVisible(), true);
    assert.notEqual(await p.innerText('#setupWeather'), wx2, 'new arrival reused the previous weather preview');
    await p.click('#setupStart');
    await p.waitForTimeout(150);
    const fresh = await p.evaluate(() => window.__trainerSnapshot());
    assert.notEqual(JSON.stringify({
      config: fresh.scenario.arrivalConfig,
      weather: fresh.scenario.weather,
      start: fresh.scenario.start
    }), oldAssignment, 'new arrival reused the previous random assignment/weather');

    // Manual arrival and approach selection.
    const q = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    q.on('pageerror', e => errors.push(e.message));
    await q.goto(url);
    await q.click('#setupModeManual');
    assert.deepEqual(await q.locator('#setupStar option').allTextContents(), [
      'DENUT 2E — via IPTAS', 'LNO 4E — via SOPVI', 'HELEN 6E — via IPTAS',
      'LAMSO 4E — via IPTAS', 'MOLIX 4E — via IPTAS', 'REDFA 4E — via IPTAS',
      'TOPPA 4E — via IPTAS', 'OSGOS 2E — via SOPVI'
    ]);
    await q.selectOption('#setupStar', 'TOPP4E');
    assert.match(await q.textContent('#setupArrivalMeta'), /Entry IPTAS.*IPTAS 2F.*Runway 21/);
    assert.match(await q.innerText('#setupWeather'), /Start at FL120, 18 NM before TOPPA/);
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
    let metarFetches = 0;
    const metars = [
      'METAR EHEH 311225Z AUTO 23014KT 190V260 9999 FEW020 SCT030 BKN045 07/03 Q0994 BLU NOSIG',
      'METAR EHEH 311255Z AUTO 32012KT 9999 SCT030 BKN045 10/05 Q0995 BLU NOSIG'
    ];
    await m.route('https://metar.vatsim.net/EHEH', r => r.fulfill({
      status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' },
      body: metars[Math.min(metarFetches++, metars.length - 1)]
    }));
    await m.goto(url);
    await m.locator('input[name="setupWx"][value="live"]').click();
    await m.waitForFunction(() => /994/.test(document.getElementById('setupWeather').innerText));
    assert.match(await m.innerText('#setupWeather'), /227°\/14 kt MAG[\s\S]*Ceiling 4500 ft AGL[\s\S]*10\.0 km[\s\S]*7°C/);
    assert.doesNotMatch(await m.innerText('#setupWeather'), /headwind|crosswind|tailwind/);
    assert.doesNotMatch(await m.innerText('#setupDialog'), /DENUT|LNO|HELEN|LAMSO|MOLIX|REDFA|TOPPA|OSGOS|ILS X|LOC X|RNP Y/);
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

    // New arrival with live weather selected performs a fresh METAR fetch.
    await m.click('#approachBtn');
    await m.waitForFunction(() => /995/.test(document.getElementById('setupWeather').innerText));
    assert.equal(metarFetches, 2, 'new arrival did not fetch fresh live weather');
    await m.click('#setupStart');
    await m.waitForTimeout(150);
    const liveFresh = await m.evaluate(() => window.__trainerSnapshot());
    assert.equal(liveFresh.scenario.weather.qnh, 995);
    assert.notEqual(liveFresh.scenario.weather.qnh, live.scenario.weather.qnh);

    // Reset/restart share one path, keep assignment/weather and preserve pause/audio.
    // Cancel/Escape and paused incoming readbacks also keep the flight state exact.
    const r = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    r.setDefaultTimeout(15000);
    r.on('pageerror', err => errors.push(err.message));
    await r.addInitScript(() => {
      const analysers = [];
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (dest, ...args) {
        if (dest === this.context.destination) {
          const analyser = this.context.createAnalyser();
          analysers.push(analyser);
          connect.call(this, analyser);
        }
        return connect.call(this, dest, ...args);
      };
      window.__audioLevel = () => {
        const data = new Float32Array(2048);
        let peak = 0, sum = 0;
        for (const analyser of analysers) {
          analyser.getFloatTimeDomainData(data);
          for (const value of data) {
            sum += value * value;
            peak = Math.max(peak, Math.abs(value));
          }
        }
        return { rms: Math.sqrt(sum / (data.length * Math.max(1, analysers.length))), peak };
      };
    });
    const rSnap = () => r.evaluate(() => window.__trainerSnapshot());
    const audioLevel = () => r.evaluate(() => window.__audioLevel());
    const audioLoud = () => r.waitForFunction(() => window.__audioLevel().rms > 0.001, null, { timeout: 12000 });
    const audioQuiet = () => r.waitForFunction(() => window.__audioLevel().peak < 0.0001, null, { timeout: 12000 });
    // Measure Web Audio on an HTTP origin. file:// uses HTML audio instead.
    if (!process.env.URL) {
      await r.route('http://trainer.test/**', route => route.fulfill({
        path: path.join(__dirname, '..', new URL(route.request().url()).pathname)
      }));
    }
    await r.goto(process.env.URL ? url : 'http://trainer.test/index.html?setup=1');
    await r.click('#setupModeManual');
    await r.selectOption('#setupStar', 'DENU2E');
    await r.selectOption('#setupRunway', '21');
    await r.selectOption('#setupApproach', 'ILSX');
    await r.click('#setupStart');
    await r.waitForFunction(() => window.__trainerSnapshot().sim.t > 0.12);
    await r.keyboard.press('Shift');
    await audioLoud();
    const assigned0 = await rSnap();
    const assignedJson = JSON.stringify({
      config: assigned0.scenario.arrivalConfig,
      weather: assigned0.scenario.weather,
      start: assigned0.scenario.start
    });
    await r.click('#pauseBtn');
    await audioQuiet();
    await r.click('#resetBtn');
    await r.waitForTimeout(100);
    const resetPaused = await rSnap();
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'true', 'reset dropped pause');
    assert.equal(resetPaused.sim.t, 0);
    assert.equal(JSON.stringify({
      config: resetPaused.scenario.arrivalConfig,
      weather: resetPaused.scenario.weather,
      start: resetPaused.scenario.start
    }), assignedJson, 'reset changed arrival assignment/weather');
    assert.ok((await audioLevel()).peak < 0.0001, 'reset while paused resumed audio');
    await r.click('#pauseBtn');
    await audioLoud();
    await r.waitForFunction(() => window.__trainerSnapshot().sim.t > 0.1);

    // Paused incoming readback updates immediately in the ATC notice.
    for (let i = 0; i < 3; i++) await r.click('#arrivalRate');
    await r.waitForFunction(() => window.__trainerSnapshot().sim.radio.pending);
    assert.equal(await r.locator('#atcNotice').isVisible(), true);
    assert.equal(await r.locator('#atcNoticeReplies button').isDisabled(), false);
    await r.click('#pauseBtn');
    const pausedCall = await r.evaluate(() => ({
      disabled: document.querySelector('#atcNoticeReplies button').disabled,
      hint: document.getElementById('atcNoticeHint').textContent
    }));
    assert.equal(pausedCall.disabled, true, 'paused incoming readback still clickable');
    assert.match(pausedCall.hint, /Paused · resume to reply/);
    await audioQuiet();

    // Escape in setup restores the paused flight and pending call exactly.
    const beforeEscape = await rSnap();
    await r.click('#approachBtn');
    await r.waitForFunction(() => document.getElementById('setupDialog').open);
    assert.equal(await r.locator('#setupCancel').isVisible(), true);
    await r.keyboard.press('r');
    assert.equal(await r.locator('#toastStack .toast').count(), 0, 'cockpit hotkey fired in setup dialog');
    await r.keyboard.press('Escape');
    await r.waitForFunction(() => !document.getElementById('setupDialog').open);
    const afterEscape = await rSnap();
    assert.deepEqual(afterEscape.sim.radio, beforeEscape.sim.radio, 'Escape changed pending call');
    assert.equal(afterEscape.sim.t, beforeEscape.sim.t);
    assert.equal(afterEscape.sim.x, beforeEscape.sim.x);
    assert.deepEqual(afterEscape.state, beforeEscape.state);
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    assert.ok((await audioLevel()).peak < 0.0001, 'setup Escape resumed audio while paused');
    assert.equal(await r.locator('#atcNotice').isVisible(), true);
    assert.equal(await r.locator('#atcNoticeReplies button').isDisabled(), true);
    assert.match(await r.innerText('#atcNoticeHint'), /Paused · resume to reply/);

    // Cancel while running resumes the same flight and keeps the pending call.
    await r.click('#pauseBtn');
    await audioLoud();
    const beforeCancel = await rSnap();
    await r.click('#approachBtn');
    await r.waitForFunction(() => document.getElementById('setupDialog').open);
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    await r.click('#setupCancel');
    await r.waitForFunction(() => !document.getElementById('setupDialog').open);
    const afterCancel = await rSnap();
    assert.equal(afterCancel.sim.radio.pending, beforeCancel.sim.radio.pending);
    assert.equal(afterCancel.sim.radio.stage, beforeCancel.sim.radio.stage);
    assert.deepEqual(afterCancel.sim.radio.log, beforeCancel.sim.radio.log);
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'false');
    await audioLoud();
    await r.waitForTimeout(100);
    assert.ok((await rSnap()).sim.t > beforeCancel.sim.t, 'Cancel did not resume flight');
    assert.equal(await r.locator('#atcNotice').isVisible(), true);
    assert.equal(await r.locator('#atcNoticeReplies button').isDisabled(), false);
    assert.match(await r.innerText('#atcNoticeHint'), /Suggested reply/);

    // Arrival dialog keeps cockpit hotkeys out, updates paused readback immediately,
    // and Restart flight follows the same preserve-pause/audio reset path.
    await r.click('#atcBtn');
    await r.waitForFunction(() => document.getElementById('arrivalDialog').open);
    await r.keyboard.press('r');
    assert.equal(await r.locator('#toastStack .toast').count(), 0, 'cockpit hotkey fired in ATC dialog');
    await r.click('#arrivalPause');
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    assert.equal(await r.locator('#radioActions [data-radio="readback"]').isDisabled(), true);
    await audioQuiet();
    await r.locator('#radioPanel details:has([data-radio="restart"]) summary').click();
    await r.click('[data-radio="restart"]');
    await r.waitForFunction(() => !document.getElementById('arrivalDialog').open);
    const restarted = await rSnap();
    assert.equal(await r.getAttribute('#pauseBtn', 'aria-pressed'), 'true', 'restart dropped pause');
    assert.equal(restarted.sim.t, 0);
    assert.equal(restarted.sim.radio.log.length, 0);
    assert.equal(JSON.stringify({
      config: restarted.scenario.arrivalConfig,
      weather: restarted.scenario.weather,
      start: restarted.scenario.start
    }), assignedJson, 'restart changed arrival assignment/weather');
    await r.waitForTimeout(100);
    assert.equal((await rSnap()).sim.t, 0);
    assert.ok((await audioLevel()).peak < 0.0001, 'restart while paused resumed audio');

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
