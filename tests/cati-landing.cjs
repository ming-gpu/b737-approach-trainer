// CAT I ILS manual landing assist after A/P disconnect vs dual autoland vs
// invalid configurations. Uses the real cockpit controls and a test-side
// requestAnimationFrame clock (no production hooks).
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;

async function newPage(browser, query = '') {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    let tick = null, time = 100;
    window.requestAnimationFrame = (cb) => {
      if (cb.name !== 'tick') return raf(cb);
      tick = cb;
      return 0;
    };
    window.advance = (n) => { while (n-- > 0 && tick) tick(time += 100); };
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + query, { waitUntil: 'load' });
  await page.waitForTimeout(80);
  return { ctx, page, errors };
}

async function setupArrival(page, variant) {
  await page.click('#setupModeManual');
  await page.selectOption('#setupStar', 'DENU2E');
  await page.selectOption('#setupRunway', '21');
  await page.selectOption('#setupApproach', variant);
  await page.click('#setupStart');
  await page.waitForTimeout(40);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  try {
    const { ctx, page, errors: pageErrors } = await newPage(browser);
    const snap = () => page.evaluate(() => window.__trainerSnapshot());
    const advance = (n = 1) => page.evaluate((n) => window.advance(n), n);
    const freshShort = async () => {
      await page.locator('#resetBtn').click();
      await page.waitForTimeout(30);
      await page.locator('#shortFinalBtn').click();
      await page.waitForTimeout(40);
      await advance(2);
    };
    async function advanceUntil(pred, maxSteps = 2500, chunk = 5) {
      let steps = 0;
      while (steps < maxSteps) {
        await advance(chunk);
        steps += chunk;
        const s = await snap();
        if (pred(s)) return s;
      }
      throw new Error('advanceUntil timeout: ' + JSON.stringify(await snap()));
    }
    const fma = () => page.evaluate(() => ({
      at: document.getElementById('fmaAt').textContent.trim(),
      roll: document.getElementById('fmaRoll').textContent.trim(),
      pitch: document.getElementById('fmaPitch').textContent.trim(),
      armed: document.getElementById('fmaPitchArmed').textContent.trim(),
      ap: document.getElementById('fmaAp').textContent.trim()
    }));

    /* 1. Explicit dual CMD autoland stays intact with LAND 3 / FLARE. */
    await freshShort();
    let s = await snap();
    assert.equal(s.state.mcp.modes.cmdA && s.state.mcp.modes.cmdB, true);
    let f = await fma();
    assert.equal(f.ap, 'LAND 3');
    assert.equal(f.armed, 'FLARE');
    assert.equal(s.landingAssist.mode, 'DUAL_AUTOLAND');
    assert.equal(s.landingAssist.active, false);
    let sawDualFlare = false;
    s = await advanceUntil((q) => {
      if (q.state.mcp.modes.flareEngaged && q.state.mcp.modes.cmdA && q.state.mcp.modes.cmdB) sawDualFlare = true;
      return !!q.sim.touchdown;
    });
    assert.ok(sawDualFlare, 'dual autoland FLARE did not engage');
    assert.equal(s.sim.touchdown.success, true);
    assert.equal(s.sim.touchdown.flareUsed, true);
    assert.equal(s.sim.touchdown.cat1Assist, false);
    assert.equal(s.sim.touchdown.reason, null);
    assert.equal(s.landingAssist.mode, 'DUAL_AUTOLAND');
    assert.equal(s.landingAssist.active, false);

    /* 2. Valid CAT I ILS: disconnect A/P -> automatic manual landing assist,
     *    honest FMA (no LAND/FLARE), touchdown success, cleared after rollout. */
    await freshShort();
    s = await snap();
    await page.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    s = await snap();
    assert.equal(s.state.mcp.modes.cmdA, false);
    assert.equal(s.state.mcp.modes.cmdB, false);
    assert.equal(s.landingAssist.mode, 'CAT1_MANUAL');
    assert.equal(s.landingAssist.active, true);
    assert.equal(s.landingAssist.source, 'ap-disconnected');
    f = await fma();
    assert.equal(f.ap, 'FD');
    assert.doesNotMatch(f.ap, /LAND [23]|AUTOLAND/);
    assert.equal(f.pitch, 'G/S');
    assert.equal(f.roll, 'VOR/LOC');
    assert.equal(f.armed, '');
    assert.doesNotMatch(f.pitch, /FLARE/);
    assert.ok(s.callouts.events.some((e) => e.name === 'ap-disconnect' && e.priority === s.callouts.priorities.AP_DISCONNECT && /CAT I/.test(e.text)), 'AP disconnect CAT I callout missing');
    assert.ok(s.callouts.events.some((e) => e.name === 'cat1-assist-engage' && e.priority === s.callouts.priorities.MODE));
    await page.waitForTimeout(45);
    await advance(1);
    const panelMode = (await page.locator('#fpMode').textContent()).trim();
    assert.match(panelMode, /MANUAL · CAT I ASSIST/);
    assert.doesNotMatch(panelMode, /DUAL CMD|FLARE/);
    let sawAssistFlare = false, sawAssistRetard = false, sawForbiddenFma = false;
    s = await advanceUntil((q) => {
      if (q.landingAssist.flare) sawAssistFlare = true;
      if (q.landingAssist.retard) sawAssistRetard = true;
      if (q.state.mcp.modes.flareEngaged || q.state.mcp.modes.flareArmed || q.state.mcp.modes.rolloutActive) sawForbiddenFma = true;
      if (q.state.mcp.modes.cmdA || q.state.mcp.modes.cmdB) sawForbiddenFma = true;
      return !!q.sim.touchdown;
    });
    assert.equal(sawAssistFlare, true, 'CAT I assist flare did not engage below 50 ft');
    assert.equal(sawAssistRetard, true, 'CAT I assist RETARD did not occur near 27 ft');
    assert.equal(sawForbiddenFma, false, 'CAT I manual synthesized dual/FLARE/ROLLOUT state');
    assert.equal(s.sim.touchdown.success, true);
    assert.equal(s.sim.touchdown.flareUsed, true);
    assert.equal(s.sim.touchdown.cat1Assist, true);
    assert.equal(s.sim.touchdown.reason, null);
    assert.notEqual(s.sim.touchdown.hard, true);
    assert.equal(s.landingAssist.mode, 'CAT1_MANUAL');
    assert.equal(s.landingAssist.rollout, true);
    assert.equal(s.sim.touchdown.success && s.sim.touchdown.flareUsed, true);
    // The touchdown stats/panel are successful and do not report NO FLARE.
    const fpModeAfter = (await page.locator('#fpMode').textContent()).trim();
    assert.doesNotMatch(fpModeAfter, /CAT I ASSIST/);
    s = await advanceUntil((q) => q.sim.phase === 'taxi');
    assert.equal(s.landingAssist.mode, null, 'CAT I assist not cleared after rollout');
    assert.equal(s.landingAssist.active, false);
    assert.equal(s.landingAssist.rollout, false);

    /* 3. Invalid: gear up -> no CAT I assist, unsafe GEAR UP touchdown. */
    await freshShort();
    await page.evaluate(() => document.querySelector('#gearHandle').click());
    await advance(30);
    s = await snap();
    assert.equal(s.state.gear.handle, 'up');
    await page.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    s = await snap();
    assert.equal(s.landingAssist.active, false);
    assert.notEqual(s.landingAssist.mode, 'CAT1_MANUAL');
    s = await advanceUntil((q) => !!q.sim.touchdown);
    assert.equal(s.sim.touchdown.success, false);
    assert.equal(s.sim.touchdown.reason, 'GEAR UP');
    assert.equal(s.landingAssist.active, false);
    assert.notEqual(s.landingAssist.mode, 'CAT1_MANUAL');

    /* 4. Invalid: flaps not set to landing -> no assist, FLAPS NOT SET. */
    await freshShort();
    await page.evaluate(() => document.querySelector('.flap-detent[data-flap="15"]').click());
    await advance(60); // settle travel at flaps 15
    s = await snap();
    assert.equal(s.state.flaps, 15);
    await page.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    s = await snap();
    assert.equal(s.landingAssist.active, false);
    assert.notEqual(s.landingAssist.mode, 'CAT1_MANUAL');
    s = await advanceUntil((q) => !!q.sim.touchdown);
    assert.equal(s.sim.touchdown.success, false);
    assert.equal(s.sim.touchdown.reason, 'FLAPS NOT SET');
    assert.equal(s.landingAssist.active, false);

    /* 5. Invalid: loss of valid LOC/G/S capture -> assist clears. */
    await freshShort();
    await page.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    s = await snap();
    assert.equal(s.landingAssist.active, true);
    await page.evaluate(() => document.querySelector('#navXfer').click());
    await advance(1);
    s = await snap();
    assert.equal(s.state.mcp.modes.locCaptured, false);
    assert.equal(s.state.mcp.modes.gsCaptured, false);
    assert.equal(s.landingAssist.active, false);
    assert.notEqual(s.landingAssist.mode, 'CAT1_MANUAL');

    /* 6. Invalid: missed approach clears assist and resets callout epoch/latches. */
    await freshShort();
    await page.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    await advance(15);
    s = await snap();
    assert.equal(s.landingAssist.active, true);
    const epochBefore = s.callouts.epoch;
    await page.evaluate(() => document.querySelector('#goAroundBtn').click());
    s = await snap();
    assert.equal(s.sim.missed, true);
    assert.equal(s.flight.phase, 'MISSED');
    assert.equal(s.landingAssist.mode, null);
    assert.equal(s.landingAssist.active, false);
    assert.equal(s.callouts.epoch, epochBefore + 1);
    assert.equal(s.callouts.latches.length, 0);
    assert.equal(s.callouts.events.length, 0);

    errors.push(...pageErrors);
    await ctx.close();

    /* 7. Non-ILS approaches (LOC and RNP/IAN) never arm CAT I assist. */
    for (const variant of ['LOCX', 'RNP']) {
      const p2 = await newPage(browser);
      await p2.page.locator('#approachBtn').click();
      await p2.page.selectOption('#selRunway', '21');
      await p2.page.selectOption('#selVariant', variant);
      await p2.page.selectOption('#selStart', 'short');
      await p2.page.locator('#startApproach').click();
      await p2.page.waitForTimeout(60);
      await p2.page.evaluate(() => window.advance(3));
      // Disconnect the single-channel autopilot / fly manually.
      await p2.page.evaluate(() => {
        const a = document.querySelector('[data-mcp="cmdA"]');
        if (a) a.click();
      });
      await p2.page.evaluate(() => window.advance(3));
      const q = await p2.page.evaluate(() => window.__trainerSnapshot());
      assert.notEqual(q.scenario.isIls, true, variant + ' scenario unexpectedly ILS');
      assert.equal(q.landingAssist.active, false, variant + ' engaged CAT I assist');
      assert.notEqual(q.landingAssist.mode, 'CAT1_MANUAL', variant + ' armed CAT I assist mode');
      errors.push(...p2.errors);
      await p2.ctx.close();
    }

    assert.deepEqual(errors, []);
    console.log('CAT I AP-disconnect assist, dual autoland, invalid config/capture/missed and non-ILS guards passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
