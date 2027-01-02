// Deterministic procedural checklist/flow coverage for the EHEH arrival.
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
          mode: guided.mode, phase: guided.phase, focusId: guided.focusId, focusKind: guided.focusKind,
          done: { ...guided.done }, verified: { ...guided.verified },
          flow: JSON.parse(JSON.stringify(guided.flow)),
          finished: guided.finished, hintCount: guided.hintCount
        },
        flight: { phase: flight.phase, event: flight.event, transitions: flight.transitions.slice() },
        callouts: JSON.parse(JSON.stringify({ epoch: pmCallouts.epoch, events: pmCallouts.events, active: pmCallouts.active })),
        sim: { phase: sim.phase, onGround: sim.onGround, missed: sim.missed },
        focusText: document.getElementById('focusCard')?.innerText || '',
        rows: Array.from(document.querySelectorAll('#checklistList .check-row')).map((b) => ({
          id: b.dataset.item, disabled: b.disabled, done: b.classList.contains('done'),
          note: b.classList.contains('note'),
          label: b.querySelector('.check-label')?.textContent || '',
          state: b.querySelector('.check-state')?.textContent || '',
          expect: b.querySelector('.check-expect')?.textContent || '',
          text: b.innerText
        })),
        flowRows: Array.from(document.querySelectorAll('#flowList .flow-row')).map((r) => ({
          id: r.dataset.flow, done: r.classList.contains('done'), active: r.classList.contains('active'),
          text: r.innerText
        })),
        flowCount: document.getElementById('flowCount')?.textContent.trim() || '',
        checklistCount: document.getElementById('checklistCount')?.textContent.trim() || '',
        sideOpen: document.getElementById('sidePanel').classList.contains('open'),
        drawerExpanded: document.getElementById('drawerToggle').getAttribute('aria-expanded'),
        sideSub: document.getElementById('sideSub').textContent,
        progress: document.getElementById('progressCount').textContent.trim(),
        modalOpen: !document.getElementById('completeModal').hidden,
        toasts: Array.from(document.querySelectorAll('#toastStack .toast')).map((x) => x.innerText),
        pmText: document.getElementById('pmCalloutText')?.textContent || ''
      };
    },
    activateApproach() {
      if (!sim.radio) return false;
      sim.radio.expected = true;
      sim.radio.starActive = true;
      sim.radio.approachCleared = sim.radio.executed = true;
      replaceArrivalRoute(ArrivalRadio.points(sim.radio));
      handleChange();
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
    },
    classicLandingRows() {
      guided.phase = 'landing';
      renderAll();
      return Array.from(document.querySelectorAll('#checklistList .check-row')).map((r) => r.dataset.item);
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
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return { context, page, errors };
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium',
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
    assert.equal(s.flight.phase, 'ARRIVAL');

    // Clearing/executing the approach exposes the procedural FCOM checklist.
    assert.equal(await page.evaluate(() => window.__flow.activateApproach()), true);
    s = await snap();
    assert.equal(s.guided.phase, 'approach');
    assert.equal(s.flight.phase, 'APPROACH');
    assert.equal(s.progress, '0 / 2');
    assert.equal(s.rows.length, 3);
    assert.deepEqual(s.rows.map((r) => r.id), ['altimeters', 'rwy_autobrake', 'runway_inhibit']);
    assert.deepEqual(s.rows.map((r) => r.label), ['ALTIMETERS SET and X-CKD', 'RWY / AUTOBRAKE', 'RUNWAY INHIBIT']);
    assert.equal(s.rows[2].note, true);
    assert.equal(s.rows.some((r) => r.note && r.done), false);
    assert.deepEqual(s.flowRows.map((r) => r.id), ['baro', 'nav', 'autobrake', 'lights', 'transponder']);
    assert.equal(s.flowRows.find((r) => r.id === 'transponder').done, true);
    assert.equal(s.guided.focusKind, 'flow');
    assert.match(s.focusText, /FLOW 1 \/ 5/);
    assert.doesNotMatch(s.focusText, /Confirm QNH/);

    // Checklist verification requires actual state; a note row never blocks.
    await click('#checklistList [data-item="altimeters"]');
    s = await snap();
    assert.equal(s.guided.done.altimeters, undefined);
    assert.match(s.toasts.join(' '), /Altimeters.*not ready/i);
    await click('#checklistList [data-item="runway_inhibit"]');
    s = await snap();
    assert.equal(s.guided.done.runway_inhibit, undefined);
    assert.equal(s.guided.focusKind, 'flow');

    // Missed approach and pre-landing ground state remain blocked.
    await page.evaluate(() => window.__flow.setMissed(true));
    s = await snap();
    assert.equal(s.rows.length, 0);
    assert.equal(s.flight.phase, 'MISSED');
    assert.match(s.focusText, /climb|missed/i);
    assert.equal(await page.locator('#focusCard [data-action="confirm"]:not([disabled])').count(), 0);
    assert.equal(s.guided.done.altimeters, undefined);
    await page.evaluate(() => window.__flow.setMissed(false));
    await page.evaluate(() => window.__flow.setGround(true));
    s = await snap();
    assert.equal(s.rows.every((r) => r.disabled), true);
    assert.match(s.focusText, /Checklist unavailable on the ground/i);
    assert.equal(await page.locator('#focusCard [data-action="confirm"]:not([disabled])').count(), 0);
    await page.locator('#checklistList [data-item="altimeters"]').evaluate((el) => el.click());
    s = await snap();
    assert.equal(s.guided.done.altimeters, undefined);
    await page.evaluate(() => window.__flow.setGround(false));
    s = await snap();
    assert.equal(s.rows.some((r) => r.disabled), false);
    assert.equal(s.flight.phase, 'APPROACH');

    // Flow actions are tracked separately from checklist verification.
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
    assert.equal(s.guided.flow.approach.baro, true);
    assert.equal(s.guided.done.altimeters, undefined, 'flow completion must not mark checklist verified');

    await click('#navXfer');
    await page.locator('#navCrsKnob').focus();
    for (let i = 0; i < 132; i++) await page.keyboard.press('ArrowRight');
    s = await snap();
    assert.equal(s.state.nav.active, '109.75');
    assert.equal(s.state.nav.crs, 212);
    assert.equal(s.guided.flow.approach.nav, true);

    await click('[data-ab="2"]');
    await click('.light-switch[data-light="left"]');
    await click('.light-switch[data-light="right"]');
    s = await snap();
    assert.equal(s.state.autobrake, '2');
    assert.equal(s.guided.flow.approach.autobrake, true);
    assert.equal(s.guided.flow.approach.lights, true);
    assert.equal(s.guided.flow.approach.transponder, true);
    assert.equal(s.flowCount, '5 / 5');
    assert.equal(s.checklistCount, '0 / 2');
    assert.equal(s.guided.focusKind, 'check');
    assert.equal(s.guided.focusId, 'altimeters');
    assert.match(s.focusText, /CHECK 1 \/ 2/);
    assert.match(s.focusText, /Confirm QNH/);

    // Confirm altimeters against real QNH state.
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.altimeters, true);
    assert.equal(s.guided.focusId, 'rwy_autobrake');
    assert.equal(s.progress, '1 / 2');
    assert.equal(s.rows.find((r) => r.id === 'altimeters').state, 'VERIFIED');

    // Dynamic plan change invalidates readiness for RWY / AUTOBRAKE until state matches.
    await click('#atcBtn');
    await openCharts();
    await click('#arrivalBrake [data-brake="3"]');
    await click('#arrivalClose');
    s = await snap();
    assert.equal(s.plan.autobrake, '3');
    assert.equal(s.state.autobrake, '2');
    assert.equal(s.guided.flow.approach.autobrake, false);
    assert.equal(s.guided.focusKind, 'flow');
    assert.equal(s.guided.focusId, 'autobrake');
    await click('[data-ab="3"]');
    s = await snap();
    assert.equal(s.guided.flow.approach.autobrake, true);
    assert.equal(s.guided.focusKind, 'check');
    assert.equal(s.guided.focusId, 'rwy_autobrake');
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.done.rwy_autobrake, true);
    assert.equal(s.guided.phase, 'landing');
    assert.equal(s.flight.phase, 'LANDING');
    assert.equal(s.sideOpen, false);

    // Drawer stays open across approach -> landing.
    await page.setViewportSize({ width: 1024, height: 768 });
    await click('#drawerToggle');
    s = await snap();
    assert.equal(s.sideOpen, true);
    assert.equal(s.drawerExpanded, 'true');

    // Landing checklist has the five FCOM rows; flow is separate.
    assert.equal(s.progress, '0 / 5');
    assert.equal(s.rows.length, 5);
    assert.deepEqual(s.rows.map((r) => r.id), ['start', 'altimeters', 'speedbrake', 'gear', 'flaps']);
    assert.deepEqual(s.rows.map((r) => r.label), [
      'ENG START SWS CONT', 'ALTIMETERS SET AND X-CHECKED', 'SPEEDBRAKE ARMED',
      'LANDING GEAR DOWN', 'FLAP GREEN LT'
    ]);
    assert.deepEqual(s.flowRows.map((r) => r.id), ['start', 'speedbrake', 'gear', 'flaps']);
    assert.equal(s.flowCount, '0 / 4');
    assert.equal(s.guided.focusKind, 'flow');
    assert.match(s.focusText, /FLOW 1 \/ 4/);
    await page.setViewportSize({ width: 1280, height: 900 });

    // Landing flow actions: start switches, speedbrake, gear, flaps.
    await click('.start-switch[data-start="eng1"]');
    await click('.start-switch[data-start="eng2"]');
    await click('#sbHandle');
    await click('#gearHandle');
    await click('.flap-detent[data-flap="40"]');
    await page.evaluate(() => window.__flow.advanceSystems(30000));
    s = await snap();
    assert.equal(s.state.start.eng1, 'CONT');
    assert.equal(s.state.start.eng2, 'CONT');
    assert.equal(s.state.speedbrake, 'ARMED');
    assert.equal(s.state.gear.position, 'down');
    assert.equal(s.state.flaps, 40);
    assert.equal(s.guided.flow.landing.start, true);
    assert.equal(s.guided.flow.landing.speedbrake, true);
    assert.equal(s.guided.flow.landing.gear, true);
    assert.equal(s.guided.flow.landing.flaps, true);
    assert.equal(s.guided.verified.start, undefined, 'flow completion must not verify checklist');
    assert.equal(s.flowCount, '4 / 4');
    assert.equal(s.guided.focusKind, 'check');
    assert.equal(s.guided.focusId, 'start');

    // Verify start row; changing state invalidates both flow and verification.
    await click('#focusCard [data-action="confirm"]');
    s = await snap();
    assert.equal(s.guided.verified.start, true);
    assert.equal(s.progress, '1 / 5');
    await click('.start-switch[data-start="eng1"]');
    s = await snap();
    assert.equal(s.state.start.eng1, 'FLT');
    assert.equal(s.guided.verified.start, false);
    assert.equal(s.guided.flow.landing.start, false);
    assert.match(s.toasts.join(' '), /Engine start switches.*verification reset/i);
    assert.equal(s.guided.focusKind, 'flow');
    assert.equal(s.guided.focusId, 'start');
    await click('.start-switch[data-start="eng1"]');
    s = await snap();
    assert.equal(s.state.start.eng1, 'CONT');
    assert.equal(s.guided.flow.landing.start, true);

    // Complete the five landing checklist rows in order.
    for (const id of ['start', 'altimeters', 'speedbrake', 'gear', 'flaps']) {
      await click('#focusCard [data-action="confirm"]');
      s = await snap();
      assert.equal(s.guided.verified[id], true, `landing ${id}`);
      assert.equal(s.rows.find((r) => r.id === id).state, 'VERIFIED');
    }
    assert.equal(s.progress, '5 / 5');
    await page.evaluate(() => { document.getElementById('toastStack').innerHTML = ''; });
    await page.waitForFunction(() => window.__flow.snapshot().guided.finished, null, { polling: 50, timeout: 3000 });
    s = await snap();
    assert.equal(s.guided.finished, true);
    assert.equal(s.modalOpen, false);
    assert.match(s.focusText, /Checklist complete/i);
    assert.doesNotMatch(s.focusText, /Practice again|Free play|landed/i);
    assert.equal(await page.locator('#focusCard [data-action="reset"], #focusCard [data-action="free"]').count(), 0);
    assert.equal(s.toasts.length, 0, 'checklist completion raised a toast');
    assert.equal(s.sideOpen, true, 'drawer closed on procedural checklist completion');
    assert.ok(s.callouts.events.some((e) => e.name === 'landing-complete'), 'PM landing complete callout missing');

    // Changing planned flaps after completion invalidates flow and verification.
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
    assert.equal(s.guided.flow.landing.flaps, false);
    assert.equal(s.guided.focusKind, 'flow');
    assert.match(s.toasts.join(' '), /Flap green light.*verification reset/i);
    assert.equal(s.sideOpen, true);

    await click('.flap-detent[data-flap="30"]');
    await page.evaluate(() => window.__flow.advanceSystems(30000));
    await click('#focusCard [data-action="confirm"]');
    await page.waitForFunction(() => window.__flow.snapshot().guided.finished, null, { polling: 50, timeout: 3000 });
    s = await snap();
    assert.equal(s.guided.finished, true);
    assert.equal(s.state.flaps, 30);
    assert.equal(s.progress, '5 / 5');
    assert.match(s.focusText, /Checklist complete/i);
    assert.equal(s.modalOpen, false);

    // Classic guided flow still uses all nine approach rows and four landing rows.
    const classic = await newPage(browser);
    await classic.page.goto(base + '?legacy=1');
    const classicSnap = await classic.page.evaluate(() => window.__flow.snapshot());
    assert.equal(classicSnap.procedural, false);
    assert.equal(classicSnap.rows.length, 9);
    assert.deepEqual(classicSnap.rows.map((r) => r.id), ['baro', 'nav', 'autobrake', 'gear', 'flaps', 'speedbrake', 'start', 'lights', 'transponder']);
    assert.equal(await classic.page.locator('#focusCard [data-action="confirm"]').count(), 0);
    assert.equal(await classic.page.locator('#flowBlock').isHidden(), true);
    // Classic landing keeps the original four rows.
    const classicLanding = await classic.page.evaluate(() => window.__flow.classicLandingRows());
    assert.deepEqual(classicLanding, ['start', 'speedbrake', 'gear', 'flaps']);

    errors.push(...pageErrors, ...classic.errors);
    assert.deepEqual(errors, []);
    await classic.context.close();
    await context.close();
    console.log('Procedural FCOM 3+5 flow/checklists, real-state verification, invalidation, drawer continuity, guards and classic 9+4 preservation passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
