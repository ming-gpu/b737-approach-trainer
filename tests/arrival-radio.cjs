// Isolate the radio state machine from the CDU and flight dynamics.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await page.evaluate(() => {
      const radio = { p: {}, sim: {}, baro: { captStd: true, foStd: true, fo: 1013 } };
      window.radioTest = radio;
      window.ArrivalCDU = {
        mount(el, options) {
          radio.assignment = options.assignment;
          el.innerHTML = '<button id="executeTest">Execute</button>';
          el.firstChild.onclick = () => options.onExecute({procedure: radio.assignment, weightKg: 65752, flaps: 30, vref: 146, autobrake: '3'});
        },
        monitor() {}
      };
      ArrivalRadio.bind({
        pause: () => false, current: () => radio, captured: () => radio.captured,
        start(p) { radio.p = p; radio.sim = {phase:'air',radio:{stage:'arrival',cleared:false}}; }
      });
    });
    const click = id => page.locator(`[data-radio="${id}"]`).click();
    const stage = () => page.evaluate(() => radioTest.sim.radio.stage);
    await page.click('#atcBtn');
    for (const id of ['21-ILSX-IPTAS2F','03-ILSX-OKLOV2D','21-RNP-RUMER2F','03-LOCX-SOPVI2D','21-LNAV-OKLOV2F','03-RNP-IPTAS2D']) {
      assert.equal(await page.evaluate(() => radioTest.assignment.id), id);
      await click('next');
    }
    await click('contact');
    assert.equal(await page.locator('[data-radio="ready"]').count(), 0);
    await page.click('#executeTest');
    await click('ready');
    await page.fill('#readQnh', '1010');
    await click('start');
    assert.match(await page.innerText('#radioCorrection'), /Negative/);
    await page.fill('#readQnh', '1020');
    await click('start');
    await page.evaluate(() => {
      Object.assign(radioTest.sim, {ilsAlong: 7.9, runwayCrossNm: 0.02});
      ArrivalRadio.update(radioTest.p, radioTest.sim);
    });
    assert.equal(await stage(), 'arrival');
    await page.evaluate(() => { radioTest.captured = true; ArrivalRadio.update(radioTest.p, radioTest.sim); });
    assert.equal(await stage(), 'handoff');
    await page.click('#atcBtn');
    await click('tower');
    assert.equal(await stage(), 'tower');
    await click('land');
    assert.equal(await stage(), 'cleared');
    await page.click('#arrivalClose');
    await page.evaluate(() => { radioTest.sim.missed = true; ArrivalRadio.update(radioTest.p, radioTest.sim); });
    assert.equal(await stage(), 'missed');
    await page.click('#atcBtn');
    await click('missed');
    assert.equal(await page.evaluate(() => radioTest.sim.radio.reported), true);
    assert.deepEqual(errors, []);
    console.log('Six assignments, QNH correction, capture, Tower readback and missed report passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
