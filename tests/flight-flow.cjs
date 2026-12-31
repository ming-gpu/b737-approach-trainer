// Exercise the arrival UI with the actual simulation loop, advancing only its frame clock.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const url = new URL(process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')));
    url.searchParams.set('setup', '1');
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(5000);
    await p.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      let tick, time = 100;
      window.requestAnimationFrame = cb => {
        if (cb.name !== 'tick') return raf(cb);
        tick = cb;
        return 0;
      };
      window.advance = n => { while (n-- > 0) tick(time += 100); };
    });
    const click = selector => p.locator(selector).click();
    const advance = seconds => p.evaluate(n => window.advance(n * 10), seconds);
    const snap = () => p.evaluate(() => window.__trainerSnapshot());
    await p.route('https://metar.vatsim.net/EHEH', r => r.fulfill({
      contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' },
      body: 'METAR EHEH 311225Z AUTO 23014KT 9999 BKN045 M23/M25 Q0971 BLU NOSIG'
    }));
    await p.goto(url.href);
    await click('#setupModeManual');
    await p.selectOption('#setupApproach', 'RNP');
    await click('[name="setupWx"][value="live"]');
    await p.locator('#setupError').waitFor();
    assert.match(await p.innerText('#setupError'), /Baro-VNAV/);
    assert.ok(await p.isDisabled('#setupStart'));
    await p.selectOption('#setupApproach', 'LNAV');
    await click('#setupStart');
    await click('#atcBtn');
    await click('[data-key="INIT REF"]');
    await click('[data-lsk="5L"]');
    assert.match(await p.innerText('.cdu-screen'), /TARGET[\s\S]*153 KT/);
    await click('#arrivalClose');
    await p.press('#baroCaptKnob', 'ArrowUp');
    await p.press('#baroCaptKnob', 'ArrowDown');
    assert.equal((await snap()).state.baro.prevCapt, 971);
    await click('#modeFree');
    await advance(70);
    const call = await snap();
    assert.equal(call.sim.radio.stage, 'star');
    assert.doesNotMatch(await p.innerText('#sidePanel'), /RNP|LNAV|sandbox/i);
    await click('#atcNoticeReplies button');
    await click('#pauseBtn');
    await click('#modeGuided');
    const guided = await snap();
    assert.equal(guided.sim.t, call.sim.t);
    assert.equal(guided.sim.radio.pending, null);
    assert.equal(guided.sim.radio.log.length, 2);
    assert.equal(await p.getAttribute('#pauseBtn', 'aria-pressed'), 'true');
    assert.match(await p.innerText('#focusCard'), /DEP ARR.*EXEC/);
    assert.equal(await p.isVisible('#checklistList'), false);
    await click('#pauseBtn');
    await advance(240);
    assert.ok((await snap()).sim.radio.routeEnd);
    assert.match(await p.innerText('#focusCard'), /End of route/);
    await click('#resetBtn');
    assert.equal((await snap()).sim.radio.stage, 'inbound');
    assert.match(await p.innerText('#focusCard'), /FL120/);
    assert.deepEqual(errors, []);
    console.log('Cold weather, low QNH, continuous ATC across mode changes, missed STAR and restart passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
