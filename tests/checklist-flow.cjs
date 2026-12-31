// Deterministic procedural checklist flow coverage for the EHEH arrival.
// Freezes requestAnimationFrame and exposes a small test-only harness so
// radio readiness, system travel and ground/missed states are deterministic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

const harness = `
  window.__flow = {
    snapshot() {
      return {
        procedural: !!ACTIVE.procedural,
        plan: ACTIVE.plan ? { ...ACTIVE.plan } : null,
        qnh: targetQnh(),
        state: JSON.parse(JSON.stringify(state)),
        guided: {
          mode: guided.mode, phase: guided.phase, focusId: guided.focusId,
          done: { ...guided.done }, verified: { ...guided.verified },
          finished: guided.finished, hintCount: guided.hintCount
        },
        sim: { phase: sim.phase, onGround: sim.onGround, missed: sim.missed },
        focusText: document.getElementById('focusCard')?.innerText || '',
        rows: Array.from(document.querySelectorAll('#checklistList .check-row')).map((b) => ({
          id: b.dataset.item, disabled: b.disabled, done: b.classList.contains('done'),
          state: b.querySelector('.check-state')?.textContent || '',
          expect: b.querySelector('.check-expect')?.textContent || '',
          text: b.innerText
        })),
        sideOpen: document.getElementById('sidePanel').classList.contains('open'),
        drawerExpanded: document.getElementById('drawerToggle').getAttribute('aria-expanded'),
        sideSub: document.getElementById('sideSub').textContent,
        progress: document.getElementById('progressCount').textContent.trim(),
        modalOpen: !document.getElementById('completeModal').hidden,
        toasts: Array.from(document.querySelectorAll('#toastStack .toast')).map((x) => x.innerText)
      };
    },
    activateApproach() {
      if (!sim.radio) return false;
      sim.radio.expected = true;
      sim.radio.starActive = true;
      sim.radio.approachCleared = sim.radio.executed = true;
      replaceArrivalRoute(ArrivalRadio.points(sim.radio));
      return true;
    },
    advanceSystems(ms) {
      let remaining = Math.max(0, Number(ms) || 0);
      while (remaining > 0) {
        const dt = Math.min(100, remaining);
        tickGear(dt);
        tickFlaps(dt);
        remaining -= dt;
      }
      renderAll();
    },
    setGround(flag) {
      sim.onGround = !!flag;
      sim.phase = flag ? 'rollout' : 'air';
      renderAll();
    },
    setMissed(flag) {
      sim.missed = !!flag;
      if (sim.missed) {
        if (!sim.missedNav) sim.missedNav = { leg: 1, laps: 0 };
        if (!sim.decision) sim.decision = { summary: 'GA OK · on time', issues: [], review: 'Missed approach' };
      } else {
        sim.missedNav = null;
        sim.decision = null;
      }
      renderAll();
    }
  };
`;
const injected = source.replace('  init();', () => `${harness}\n  init();`);
assert.notEqual(injected, source, 'test harness injection failed');

async function newPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  await page.route('**/app.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: injected
  }));
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return { context, page, errors };
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox']
  });
  const errors = [];
  try {
    const { context, page, errors: pageErrors } = await newPage(browser);
    const snap = () => page.evaluate(() => window.__flow.snapshot());
    const click = (selector) => page.locator(selector).click();
    const openCharts = async () => {
      const details = page.locator('details:has(#arrivalBrake)');
      if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click();
    };
    const typeCdu = async (text) => {
      for (const ch of String(text)) await click(`#arrivalCDU [data-key="${ch}"]`);
    };

    await page.goto(base + '?setup=1');
    await click('#setupModeManual');
    await page.selectOption('#setupStar', 'DENU2E');
    await page.selectOption('#setupRunway', '21');
    await page.selectOption('#setupApproach', 'ILSX');
    await click('#setupStart');

    // Non-default plan: weight 60 t, flaps 40, autobrake 2 through the real CDU/radio UI.
    await click('#atcBtn');
    await openCharts();
    await click('#arrivalBrake [data-brake="2"]');
    await click('#arrivalCDU [data-key="INIT REF"]');
    await click('#arrivalCDU [data-lsk="5L"]');
    await typeCdu('60000');
    await click('#arrivalCDU [data-lsk="1L"]');
    await typeCdu('40');
    await click('#arrivalCDU [data-lsk="1R"]');
    await click('#arrivalClose');
    let s = await snap();
    assert.equal(s.plan.weightKg, 60000);
    assert.equal(s.plan.flaps, 40);
    assert.equal(s.plan.autobrake, '2');

    // Simulate the ATC clearance state that reveals the sidebar checklist.
    assert.equal(await page.evaluate(() => window.__flow.activateApproach()), true);
    s = await snap();
    assert.equal(s.guided.phase, 'approach');
    assert.equal(s.progress, '0 / 5');
    assert.deepEqual(s.rows.map((r) => r.id), ['baro', 'nav', 'autobrake', 'lights', 'transponder']);
    assert.equal(s.rows.some((r) => ['start', 'speedbrake', 'gear', 'flaps'].includes(r.id)), false);
    assert.match(s.focusText, /Confirm QNH/);
    assert.doesNotMatch(s.focusText, /click/i);
    assert.doesNotMatch(s.sideSub, /click/i);

    // Explicit confirmation is required, and sequence is enforced with feedback.
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.baro, undefined);
    assert.match(s.toasts.join(' '), /not ready.*QNH/i);
    await click('#checklistList [data-item="lights"]');
    s = await snap();
    assert.equal(s.guided.done.lights, undefined);
    assert.equal(s.guided.focusId, 'baro');
    assert.match(s.toasts.join(' '), /Next check: Altimeters/i);

    // No checklist actions on missed approach or on the ground.
    await page.evaluate(() => window.__flow.setMissed(true));
    s = await snap();
    assert.equal(s.rows.length, 0);
    assert.match(s.focusText, /climb/i);
    assert.equal(await page.locator('#focusCard [data-action="confirm"]:not([disabled])').count(), 0);
    assert.equal(s.guided.done.baro, undefined);
    await page.evaluate(() => window.__flow.setMissed(false));
    await page.evaluate(() => window.__flow.setGround(true));
    s = await snap();
    assert.equal(s.rows.every((r) => r.disabled), true);
    assert.match(s.focusText, /Checklist unavailable on the ground/i);
    assert.equal(await page.locator('#focusCard [data-action="confirm"]:not([disabled])').count(), 0);
    await page.locator('#checklistList [data-item="baro"]').evaluate((el) => el.click());
    s = await snap();
    assert.equal(s.guided.done.baro, undefined);
    await page.evaluate(() => window.__flow.setGround(false));
    s = await snap();
    assert.equal(s.rows.some((r) => r.disabled), false);

    // BARO: set QNH, then confirm explicitly with the focus button.
    const qnh = s.qnh;
    const qnhStart = s.state.baro.prevCapt;
    await page.locator('#baroCaptKnob').focus();
    const qnhSteps = qnh - qnhStart;
    for (let i = 0; i < Math.abs(qnhSteps); i++) {
      await page.keyboard.press(qnhSteps > 0 ? 'ArrowUp' : 'ArrowDown');
    }
    await click('#baroCaptKnob');
    s = await snap();
    assert.equal(s.state.baro.capt, qnh);
    assert.equal(s.state.baro.captStd, false);
    assert.equal(s.guided.done.baro, undefined);
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.baro, true);
    assert.equal(s.guided.focusId, 'nav');
    assert.equal(s.progress, '1 / 5');
    assert.equal(s.rows.find((r) => r.id === 'baro').state, 'CONFIRMED');

    // NAV ILS tuning, then confirm by clicking the checklist row.
    await click('#navXfer');
    await page.locator('#navCrsKnob').focus();
    for (let i = 0; i < 132; i++) await page.keyboard.press('ArrowRight');
    s = await snap();
    assert.equal(s.state.nav.active, '109.75');
    assert.equal(s.state.nav.crs, 212);
    await click('#checklistList [data-item="nav"]');
    s = await snap();
    assert.equal(s.guided.done.nav, true);
    assert.equal(s.guided.focusId, 'autobrake');
    assert.equal(s.progress, '2 / 5');

    // Autobrake 2 from the dynamic plan, confirmed with the button.
    await click('[data-ab="2"]');
    s = await snap();
    assert.equal(s.state.autobrake, '2');
    assert.match(s.focusText, /autobrake 2/i);
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.autobrake, true);
    assert.equal(s.guided.focusId, 'lights');
    assert.equal(s.progress, '3 / 5');

    // Dynamic plan change invalidates the confirmed autobrake and gives feedback.
    await click('#atcBtn');
    await openCharts();
    await click('#arrivalBrake [data-brake="3"]');
    await click('#arrivalClose');
    s = await snap();
    assert.equal(s.plan.autobrake, '3');
    assert.equal(s.state.autobrake, '2');
    assert.equal(s.guided.done.autobrake, false);
    assert.equal(s.guided.focusId, 'autobrake');
    assert.equal(s.progress, '2 / 5');
    assert.match(s.toasts.join(' '), /Autobrake.*check reset/i);
    await click('[data-ab="3"]');
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.autobrake, true);
    assert.equal(s.guided.focusId, 'lights');
    assert.equal(s.progress, '3 / 5');

    // Lights are confirmed by row; changing a light invalidates and refocuses.
    await click('.light-switch[data-light="left"]');
    await click('.light-switch[data-light="right"]');
    s = await snap();
    assert.equal(s.guided.done.lights, undefined);
    await click('#checklistList [data-item="lights"]');
    s = await snap();
    assert.equal(s.guided.done.lights, true);
    assert.equal(s.guided.focusId, 'transponder');
    assert.equal(s.progress, '4 / 5');
    await click('.light-switch[data-light="left"]');
    s = await snap();
    assert.equal(s.guided.done.lights, false);
    assert.equal(s.guided.focusId, 'lights');
    assert.equal(s.progress, '3 / 5');
    assert.match(s.toasts.join(' '), /Landing lights.*check reset/i);
    await click('.light-switch[data-light="left"]');
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.lights, true);
    assert.equal(s.guided.focusId, 'transponder');
    assert.equal(s.progress, '4 / 5');

    // Open the real drawer layout before the final approach confirmation.
    await page.setViewportSize({ width: 1024, height: 768 });
    await click('#drawerToggle');
    s = await snap();
    assert.equal(s.sideOpen, true);
    assert.equal(s.drawerExpanded, 'true');
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.phase, 'landing');
    assert.equal(s.sideOpen, true, 'drawer closed on approach -> landing transition');
    assert.equal(s.drawerExpanded, 'true');
    assert.equal(s.progress, '0 / 4');
    assert.deepEqual(s.rows.map((r) => r.id), ['start', 'speedbrake', 'gear', 'flaps']);
    assert.match(s.focusText, /Engine start switches/);
    assert.doesNotMatch(s.focusText, /click/i);
    assert.match(s.sideSub, /row or confirmation button/i);
    await page.setViewportSize({ width: 1280, height: 900 });

    // An approach check invalidated during landing returns to the approach phase.
    await click('.light-switch[data-light="left"]');
    s = await snap();
    assert.equal(s.guided.phase, 'approach');
    assert.equal(s.guided.focusId, 'lights');
    assert.equal(s.guided.done.lights, false);
    assert.equal(s.progress, '4 / 5');
    assert.match(s.toasts.join(' '), /Landing lights.*approach check reset/i);
    assert.equal(s.sideOpen, true);
    await click('.light-switch[data-light="left"]');
    await click('#checklistList [data-item="lights"]');
    s = await snap();
    assert.equal(s.guided.phase, 'landing');
    assert.equal(s.progress, '0 / 4');
    assert.equal(s.sideOpen, true);

    // Landing: explicit confirmation, sequence and not-ready feedback.
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.verified.start, undefined);
    assert.match(s.toasts.join(' '), /Engine start switches.*not ready/i);
    await click('#checklistList [data-item="gear"]');
    s = await snap();
    assert.equal(s.guided.verified.gear, undefined);
    assert.equal(s.guided.focusId, 'start');
    assert.match(s.toasts.join(' '), /Next check: Engine start switches/i);

    // No landing checklist actions on the ground.
    await page.evaluate(() => window.__flow.setGround(true));
    s = await snap();
    assert.equal(s.rows.length, 4);
    assert.equal(s.rows.every((r) => r.disabled), true);
    assert.match(s.focusText, /Checklist unavailable on the ground/i);
    assert.equal(await page.locator('#focusCard [data-action="confirm"]:not([disabled])').count(), 0);
    await page.locator('#checklistList [data-item="start"]').evaluate((el) => el.click());
    s = await snap();
    assert.equal(s.guided.verified.start, undefined);
    await page.evaluate(() => window.__flow.setGround(false));
    s = await snap();
    assert.equal(s.rows.some((r) => r.disabled), false);

    // Start switches -> speed brake -> gear -> flaps 40 from the plan.
    await click('.start-switch[data-start="eng1"]');
    await click('.start-switch[data-start="eng2"]');
    s = await snap();
    assert.equal(s.state.start.eng1, 'CONT');
    assert.equal(s.state.start.eng2, 'CONT');
    assert.equal(s.guided.verified.start, undefined);
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.verified.start, true);
    assert.equal(s.guided.focusId, 'speedbrake');
    assert.equal(s.progress, '1 / 4');

    await click('#sbHandle');
    s = await snap();
    assert.equal(s.state.speedbrake, 'ARMED');
    await click('#checklistList [data-item="speedbrake"]');
    s = await snap();
    assert.equal(s.guided.verified.speedbrake, true);
    assert.equal(s.guided.focusId, 'gear');
    assert.equal(s.progress, '2 / 4');

    await click('#gearHandle');
    await page.evaluate(() => window.__flow.advanceSystems(2300));
    s = await snap();
    assert.equal(s.state.gear.handle, 'down');
    assert.equal(s.state.gear.position, 'down');
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.verified.gear, true);
    assert.equal(s.guided.focusId, 'flaps');
    assert.equal(s.progress, '3 / 4');

    await click('.flap-detent[data-flap="40"]');
    await page.evaluate(() => window.__flow.advanceSystems(30000));
    s = await snap();
    assert.equal(s.state.flaps, 40);
    assert.match(s.focusText, /Flaps 40/i);
    assert.match(s.focusText, /Confirm 40/);
    await click('#focusCard [data-action="hint"]');
    s = await snap();
    assert.match(s.focusText, /APPROACH REF: 40/);
    assert.doesNotMatch(s.focusText, /click/i);
    await click('#focusCard [data-action="confirm"]');
    await page.waitForFunction(() => window.__flow.snapshot().guided.finished, null, { polling: 50, timeout: 3000 });
    s = await snap();
    assert.equal(s.guided.finished, true);
    assert.equal(s.modalOpen, false);
    assert.match(s.focusText, /Checklist complete/i);
    assert.doesNotMatch(s.focusText, /Practice again|Free play|landed/i);
    assert.equal(await page.locator('#focusCard [data-action="reset"], #focusCard [data-action="free"]').count(), 0);
    assert.equal(s.sideOpen, true, 'drawer closed on procedural checklist completion');

    // Changing the planned flaps after completion invalidates the verified check.
    await click('#atcBtn');
    await click('#arrivalCDU [data-key="INIT REF"]');
    await click('#arrivalCDU [data-lsk="5L"]');
    await typeCdu('30');
    await click('#arrivalCDU [data-lsk="1R"]');
    await click('#arrivalClose');
    s = await snap();
    assert.equal(s.plan.flaps, 30);
    assert.equal(s.state.flaps, 40);
    assert.equal(s.guided.phase, 'landing');
    assert.equal(s.guided.finished, false);
    assert.equal(s.guided.verified.flaps, false);
    assert.equal(s.guided.focusId, 'flaps');
    assert.equal(s.progress, '3 / 4');
    assert.match(s.focusText, /Flaps 30/i);
    assert.match(s.toasts.join(' '), /Flaps.*verification reset/i);
    assert.equal(s.sideOpen, true);

    await click('.flap-detent[data-flap="30"]');
    await page.evaluate(() => window.__flow.advanceSystems(30000));
    await click('#focusCard [data-action="confirm"]');
    await page.waitForFunction(() => window.__flow.snapshot().guided.finished, null, { polling: 50, timeout: 3000 });
    s = await snap();
    assert.equal(s.guided.finished, true);
    assert.equal(s.state.flaps, 30);
    assert.equal(s.progress, '4 / 4');
    assert.match(s.focusText, /Checklist complete/i);
    assert.doesNotMatch(s.focusText, /Practice again|Free play|landed/i);
    assert.equal(s.modalOpen, false);

    // Classic guided flow still uses all nine approach rows and no explicit confirm button.
    const classic = await newPage(browser);
    await classic.page.goto(base + '?legacy=1');
    const classicSnap = await classic.page.evaluate(() => window.__flow.snapshot());
    assert.equal(classicSnap.procedural, false);
    assert.equal(classicSnap.rows.length, 9);
    assert.deepEqual(classicSnap.rows.map((r) => r.id), ['baro', 'nav', 'autobrake', 'gear', 'flaps', 'speedbrake', 'start', 'lights', 'transponder']);
    assert.equal(await classic.page.locator('#focusCard [data-action="confirm"]').count(), 0);

    errors.push(...pageErrors, ...classic.errors);
    assert.deepEqual(errors, []);
    await classic.context.close();
    await context.close();
    console.log('Procedural checklist 5+4 flow, dynamic plan invalidation, drawer continuity, ground/missed guards and classic 9+4 preservation passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
