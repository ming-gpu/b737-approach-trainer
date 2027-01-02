// State-driven PM text callout coordinator: priorities, pre-emption, per-epoch
// latches, pause/mute visibility, reset/short-final/missed epochs and Mode 6
// text mirroring. Also verifies fixed crew roles and shared flight phase.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const harness = `
  window.__pc = {
    snap() { return window.__trainerSnapshot(); },
    emit(name, text, priority, opts) { return pmCallouts.emit(name, text, priority, opts); },
    advanceTime(sec) { sim.t += Number(sec) || 0; pmCallouts.tick(); },
    step(ms) { stepSimulation(ms || 100); renderAll(); }
  };
`;
const injected = source.replace('  init();', () => `${harness}\n  init();`);
assert.notEqual(injected, source, 'test harness injection failed');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: injected }));
  try {
    await page.goto(base + '?legacy=1');
    const snap = () => page.evaluate(() => window.__pc.snap());
    const emit = (name, text, priority) => page.evaluate(({ name, text, priority }) => window.__pc.emit(name, text, priority), { name, text, priority });
    const advanceTime = (sec) => page.evaluate((sec) => window.__pc.advanceTime(sec), sec);
    const pmDom = () => page.evaluate(() => {
      const el = document.getElementById('pmCallout');
      return { hidden: el.hidden, text: document.getElementById('pmCalloutText').textContent, priority: el.dataset.priority || '', role: el.getAttribute('role'), live: el.getAttribute('aria-live') };
    });

    let s = await snap();
    assert.deepEqual(s.crew, { pf: 'user', pm: 'simulator' });
    assert.equal(s.flightPhase, s.flight.phase);
    assert.equal(s.flight.phase, 'APPROACH');
    assert.equal(s.callouts.priorities.WARNING > s.callouts.priorities.MINIMUMS, true);
    assert.equal(s.callouts.priorities.MINIMUMS > s.callouts.priorities.APPROACHING_MINIMUMS, true);
    assert.equal(s.callouts.priorities.APPROACHING_MINIMUMS > s.callouts.priorities.CHECKLIST, true);
    assert.equal(s.callouts.priorities.CHECKLIST > s.callouts.priorities.MODE, true);
    assert.equal(s.callouts.priorities.MODE > s.callouts.priorities.ROUTINE, true);
    let dom = await pmDom();
    assert.equal(dom.role, 'status');
    assert.equal(dom.live, 'polite');

    // Reset starts a new epoch with empty latches/events.
    await page.locator('#resetBtn').click();
    s = await snap();
    assert.equal(s.callouts.latches.length, 0);
    assert.equal(s.callouts.events.length, 0);
    const e0 = s.callouts.epoch;

    // Per-epoch latch and priority queue.
    assert.equal(await emit('test:low', 'LOW PRIORITY', s.callouts.priorities.ROUTINE), true);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:low');
    assert.ok(s.callouts.latches.includes(`${e0}:test:low`));
    assert.equal((await pmDom()).text, 'LOW PRIORITY');
    assert.equal(await emit('test:low', 'LOW PRIORITY', s.callouts.priorities.ROUTINE), false);
    s = await snap();
    assert.equal(s.callouts.events.filter((e) => e.name === 'test:low').length, 1, 'latch failed, duplicate emitted');
    assert.equal(await emit('test:min', 'MINIMUMS', s.callouts.priorities.MINIMUMS), true);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:min', 'MINIMUMS did not pre-empt routine');
    assert.equal((await pmDom()).priority, String(s.callouts.priorities.MINIMUMS));
    assert.equal(await emit('test:appr', 'APPROACHING MINIMUMS', s.callouts.priorities.APPROACHING_MINIMUMS), true);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:min', 'lower priority callout pre-empted active MINIMUMS');
    assert.ok(s.callouts.queue.some((e) => e.name === 'test:appr'));
    assert.equal(await emit('test:warn', 'AP DISCONNECT', s.callouts.priorities.AP_DISCONNECT), true);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:warn', 'warning did not pre-empt MINIMUMS');
    assert.equal((await pmDom()).text, 'AP DISCONNECT');
    assert.ok(s.callouts.queue.some((e) => e.name === 'test:min'), 'pre-empted MINIMUMS was not retained in queue');
    // Drain queue by simulation time: warning -> minimums -> approaching -> routine.
    await advanceTime(6);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:min', 'queue did not restore MINIMUMS after warning');
    await advanceTime(5);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:appr');
    await advanceTime(4);
    s = await snap();
    assert.equal(s.callouts.active.name, 'test:low');
    await advanceTime(2);
    s = await snap();
    assert.equal(s.callouts.active, null);
    assert.equal((await pmDom()).hidden, true);

    // Pause suppresses new PM events and keeps simulation not advancing.
    await page.locator('#pauseBtn').click();
    s = await snap();
    const pausedEvents = s.callouts.events.length;
    assert.equal(await emit('test:paused', 'SHOULD NOT EMIT', s.callouts.priorities.WARNING), false);
    s = await snap();
    assert.equal(s.callouts.events.length, pausedEvents);
    assert.equal(s.callouts.active, null);
    await page.locator('#pauseBtn').click();

    // Reset clears latches/epoch; short-final reset and missed approach do too.
    await page.locator('#resetBtn').click();
    s = await snap();
    assert.ok(s.callouts.epoch > e0);
    assert.equal(s.callouts.latches.length, 0);
    assert.equal(s.callouts.events.length, 0);
    const e1 = s.callouts.epoch;
    assert.equal(await emit('test:low', 'NEW EPOCH', s.callouts.priorities.ROUTINE), true);
    s = await snap();
    assert.ok(s.callouts.latches.includes(`${e1}:test:low`));

    // Muted sound: PM text still appears in the dedicated live region.
    await page.locator('#soundBtn').click();
    assert.equal(await page.locator('#soundBtn').evaluate((el) => el.classList.contains('muted')), true, 'sound not muted');
    s = await snap();
    assert.equal(await emit('test:muted', 'VISIBLE WHILE MUTED', s.callouts.priorities.MODE), true);
    dom = await pmDom();
    assert.equal(dom.hidden, false);
    assert.equal(dom.text, 'VISIBLE WHILE MUTED');
    await page.locator('#soundBtn').click();

    // Short final reset increments epoch and clears latches/events.
    await page.locator('#shortFinalBtn').click();
    s = await snap();
    assert.ok(s.callouts.epoch > e1);
    assert.equal(s.callouts.latches.length, 0);
    assert.equal(s.callouts.events.length, 0);
    assert.equal(s.flight.phase, 'APPROACH');
    const eShort = s.callouts.epoch;

    // Existing Mode 6 callouts are mirrored as text without new audio; muted
    // audio still shows the PM text. Step the real simulation.
    await page.locator('#soundBtn').click();
    let saw500 = false;
    for (let i = 0; i < 600 && !saw500; i++) {
      await page.evaluate(() => window.__pc.step(100));
      s = await snap();
      if (s.callouts.events.some((e) => e.name === 'mode6:altitude500')) saw500 = true;
    }
    assert.equal(saw500, true, 'Mode 6 500 ft callout was not mirrored to PM text');
    const ev500 = s.callouts.events.find((e) => e.name === 'mode6:altitude500');
    assert.equal(ev500.text, 'FIVE HUNDRED');
    assert.equal(ev500.priority, s.callouts.priorities.ROUTINE);
    assert.equal(ev500.source, 'mode6');
    assert.ok(s.callouts.latches.includes(`${eShort}:mode6:altitude500`));
    dom = await pmDom();
    assert.equal(dom.hidden, false);
    assert.equal(dom.text, 'FIVE HUNDRED');
    await page.locator('#soundBtn').click();

    // Missed approach resets the callout epoch/latches and shared phase.
    await page.locator('#goAroundBtn').click();
    s = await snap();
    assert.equal(s.sim.missed, true);
    assert.equal(s.flight.phase, 'MISSED');
    assert.ok(s.callouts.epoch > eShort);
    assert.equal(s.callouts.latches.length, 0);
    assert.equal(s.callouts.events.length, 0);
    assert.equal(s.callouts.active, null);

    assert.deepEqual(errors, []);
    console.log('PM callout priority/latch/pause/mute/reset/Mode6 mirror and crew/phase state passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
