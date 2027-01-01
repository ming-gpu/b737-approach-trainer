// CDU availability and lifecycle regressions: procedures execute before ATC
// calls/clearance, selected procedures update the active simulation and reset,
// while route end, bypass, missed approach and ground still guard EXEC.
// The shared clock drives the captured rAF tick; the only injected app hook
// forces the otherwise expensive missed/ground states.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const {
  installArrivalClock, snapshot, advanceToPending, advanceUntil, reply
} = require('./helpers/arrival-clock.cjs');

function forceStateHook() {
  window.__forceArrival = {
    missed() {
      if (!sim.decision) sim.decision = { summary: 'GA · on time', issues: [] };
      sim.missed = true;
      sim.missedNav = { leg: 1, laps: 0 };
      sim.missedStart = sim.t;
      sim.lowestMissedAlt = sim.alt;
      ArrivalRadio.step(ACTIVE, sim);
      renderAll();
    },
    ground() {
      sim.phase = 'rollout';
      sim.onGround = true;
      renderAll();
    }
  };
}

(async () => {
  const root = path.resolve(__dirname, '..');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
  const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
  const errors = [];
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

  async function openPage() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    await installArrivalClock(page);
    await page.route('**/app.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: app.replace('  init();', () => `  init(); (${forceStateHook.toString()})();`)
    }));
    await page.goto(url);
    return page;
  }

  async function startManual(page, star, runway, approach) {
    await page.click('#setupModeManual');
    await page.selectOption('#setupStar', star);
    await page.selectOption('#setupRunway', runway);
    await page.selectOption('#setupApproach', approach);
    await page.click('#setupStart');
  }

  const key = (page, name) => page.locator(`#arrivalCDU [data-key="${name}"]`).click();
  const lsk = (page, id) => page.locator(`#arrivalCDU [data-lsk="${id}"]`).click();
  const screen = page => page.innerText('.cdu-screen');
  const snap = page => snapshot(page);
  const rows = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#arrivalCDU .cdu-row')].map(row => [
    row.dataset.row,
    [...row.querySelectorAll('.cdu-cell')].map(cell => cell.innerText.replace(/\s+/g, ' ').trim())
  ])));

  async function reachClearancePending(page, star) {
    const starLsk = star === 'DENU2E' ? '2L' : '3L';
    await advanceToPending(page, 'star');
    await page.click('#atcBtn');
    await key(page, 'DEP ARR');
    await lsk(page, '2R');
    await lsk(page, starLsk);
    await key(page, 'LEGS');
    await key(page, 'EXEC');
    assert.equal((await snap(page)).sim.radio.starActive, true);
    await reply(page);
    await advanceToPending(page, 'clearance', { autoAck: true });
    assert.equal((await snap(page)).sim.radio.stage, 'clearance');
    assert.equal((await snap(page)).sim.radio.pending != null, true);
    assert.equal((await snap(page)).sim.radio.approachCleared, false);
  }

  async function selectILSX(page) {
    await key(page, 'DEP ARR');
    await lsk(page, '2R');
    assert.match(await screen(page), /ARR EHEH/);
    await lsk(page, '2R');
    assert.match(await screen(page), /TRANS/);
    await lsk(page, '2R');
  }

  try {
    // No hidden assignment pages: runway, RNP data, transitions and EXEC are
    // available immediately, before any ATC STAR/expectation/clearance.
    const available = await openPage();
    await startManual(available, 'LNO4E', '03', 'RNP');
    await available.click('#atcBtn');
    await key(available, 'DEP ARR');
    assert.match((await rows(available))['4'][1], /^RWY 03$/);
    await key(available, 'PROG');
    let prog = await rows(available);
    assert.match(prog['3'][0], /^ANP 0\.05 NM$/);
    assert.match(prog['3'][1], /^RNP 0\.30 NM$/);
    assert.match(prog['4'][1], /APCH RNP Y$/);
    await key(available, 'INIT REF');
    await lsk(available, '1R');
    let nav = await rows(available);
    assert.match(nav['1'][0], /^ANP 0\.05 NM$/);
    assert.match(nav['1'][1], /^RNP 0\.30 NM$/);
    assert.equal(nav['2'][0], 'GPS UPDATE ON');
    assert.equal(nav['3'][0], 'NAV GNSS');
    assert.equal(nav['3'][1], 'SENSOR GNSS');
    assert.equal(nav['4'][0], 'STATUS NORMAL');
    assert.match(await screen(available), /GNSS|RNP 0\.30|UPDATE ON/);
    await key(available, 'DEP ARR');
    await lsk(available, '2R');
    assert.match(await screen(available), /ARR EHEH/);
    const approachRows = Object.values(await rows(available)).map(r => r[1]).filter(t => /^APCH /.test(t));
    assert.equal(approachRows.filter(t => /RNP Y/.test(t)).length, 1);
    assert.deepEqual(approachRows, ['APCH ILS X', 'APCH LOC X', 'APCH ILS Y', 'APCH LOC Y', 'APCH RNP Y']);
    // LNO4E star + RNP Y + SOPVI2D executes before any ATC clearance.
    await lsk(available, '3L');
    await lsk(available, '6R');
    assert.match(await screen(available), /TRANS/);
    assert.match(await screen(available), /SOPVI2D/);
    await lsk(available, '2R');
    await key(available, 'LEGS');
    assert.match(await screen(available), /MOD RTE 1 LEGS/);
    await key(available, 'EXEC');
    let st = await snap(available);
    assert.equal(st.sim.radio.stage, 'inbound');
    assert.equal(st.sim.radio.starIssued, false);
    assert.equal(st.sim.radio.expected, false);
    assert.equal(st.sim.radio.approachCleared, false);
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.sim.radio.executed, true);
    assert.equal(st.scenario.variant, 'RNP');
    assert.equal(st.scenario.transitionId, 'SOPVI2D');
    assert.equal(st.scenario.routePoints.at(-1).name, 'RWY03');
    assert.equal(st.scenario.arrivalConfig.starId, 'LNO4E');
    assert.equal(st.scenario.arrivalConfig.variantId, 'RNP');
    assert.equal(st.scenario.arrivalConfig.transitionId, 'SOPVI2D');
    await key(available, 'DEP ARR');
    assert.match(await screen(available), /RNP Y<ACT>/);
    await available.close();

    // Route end: EXEC must not create a phantom ACT.
    const ended = await openPage();
    await startManual(ended, 'DENU2E', '21', 'ILSX');
    await advanceUntil(ended, state => state.sim.radio.routeEnd);
    assert.equal((await snap(ended)).sim.radio.routeEnd, true);
    await ended.click('#atcBtn');
    await key(ended, 'DEP ARR');
    await lsk(ended, '2R');
    await lsk(ended, '2L');
    await key(ended, 'LEGS');
    await key(ended, 'EXEC');
    assert.match(await screen(ended), /ARRIVAL ENDED/);
    assert.equal((await snap(ended)).sim.radio.starActive, false);
    assert.equal(await ended.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    assert.doesNotMatch(await screen(ended), /<ACT>/);
    await ended.close();

    // STAR bypass past the entry fix: EXEC of a preloaded approach must not
    // create a phantom ACT.
    const bypass = await openPage();
    await startManual(bypass, 'DENU2E', '21', 'ILSX');
    await reachClearancePending(bypass, 'DENU2E');
    await advanceUntil(bypass, state => state.sim.radio.bypass);
    assert.equal((await snap(bypass)).sim.radio.bypass, true);
    assert.ok((await snap(bypass)).sim.radio.stage === 'bypass');
    await selectILSX(bypass);
    await key(bypass, 'EXEC');
    assert.match(await screen(bypass), /CONTINUE TO EHOJI/);
    const bypassSnap = await snap(bypass);
    assert.equal(bypassSnap.sim.radio.executed, false);
    assert.equal(bypassSnap.scenario.routePoints.at(-1).name, 'EHOJI');
    assert.equal(await bypass.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    assert.doesNotMatch(await screen(bypass), /ILS X<ACT>/);
    await reply(bypass);
    await advanceUntil(bypass, state => state.sim.radio.routeEnd);
    assert.match(await bypass.innerText('#arrivalPosition'), /End of route/);
    await bypass.click('#arrivalClose');
    assert.match(await bypass.innerText('#focusCard'), /reached EHOJI/);
    await bypass.click('#focusCard [data-action="reset"]');
    assert.equal((await snap(bypass)).sim.radio.stage, 'inbound');
    await bypass.close();

    // Missed approach: EXEC must be refused and the preloaded approach stays
    // MOD, not ACT.
    const missed = await openPage();
    await startManual(missed, 'DENU2E', '21', 'ILSX');
    await reachClearancePending(missed, 'DENU2E');
    await reply(missed);
    assert.equal((await snap(missed)).sim.radio.approachCleared, true);
    await selectILSX(missed);
    await missed.evaluate(() => window.__forceArrival.missed());
    await key(missed, 'EXEC');
    assert.match(await screen(missed), /MISSED APPROACH/);
    const missedSnap = await snap(missed);
    assert.equal(missedSnap.sim.radio.executed, false);
    assert.equal(missedSnap.sim.missed, true);
    assert.equal(await missed.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    assert.doesNotMatch(await screen(missed), /ILS X<ACT>/);
    await missed.close();

    // Ground: EXEC must be refused on the ground; no phantom ACT.
    const ground = await openPage();
    await startManual(ground, 'DENU2E', '21', 'ILSX');
    await reachClearancePending(ground, 'DENU2E');
    await reply(ground);
    assert.equal((await snap(ground)).sim.radio.approachCleared, true);
    await selectILSX(ground);
    await ground.evaluate(() => window.__forceArrival.ground());
    await key(ground, 'EXEC');
    assert.match(await screen(ground), /ON GROUND/);
    const groundSnap = await snap(ground);
    assert.equal(groundSnap.sim.radio.executed, false);
    assert.equal(await ground.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    assert.doesNotMatch(await screen(ground), /ILS X<ACT>/);
    await ground.close();

    // Selecting a different approach before ATC expects/clears it is accepted:
    // no mismatch gate, radio state preserved, active scenario updated, and
    // reset/restart keeps the selected procedure consistent.
    const selection = await openPage();
    await startManual(selection, 'DENU2E', '21', 'ILSX');
    const starPending = await advanceToPending(selection, 'star');
    await selection.click('#atcBtn');
    const beforeSelect = await snap(selection);
    await key(selection, 'DEP ARR');
    await lsk(selection, '2R');
    await lsk(selection, '2L'); // DENU2E
    await lsk(selection, '3R'); // LOC X instead of the scenario ILS X
    assert.match(await screen(selection), /TRANS/);
    await lsk(selection, '2R'); // IPTAS2F
    await key(selection, 'LEGS');
    await key(selection, 'EXEC');
    st = await snap(selection);
    assert.equal(st.sim.radio.executed, true);
    assert.equal(st.sim.radio.starActive, true);
    assert.equal(st.scenario.variant, 'LOCX');
    assert.equal(st.scenario.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.title, 'LOC X RWY 21');
    assert.equal(st.scenario.arrivalConfig.variantId, 'LOCX');
    assert.equal(st.scenario.arrivalConfig.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.routePoints.at(-1).name, 'RWY21');
    assert.equal(st.sim.radio.stage, beforeSelect.sim.radio.stage);
    assert.equal(st.sim.radio.pending, starPending.sim.radio.pending);
    assert.equal(st.sim.radio.expected, false);
    assert.equal(st.sim.radio.approachCleared, false);
    assert.deepEqual([st.sim.x, st.sim.y, st.sim.alt, st.sim.t], [beforeSelect.sim.x, beforeSelect.sim.y, beforeSelect.sim.alt, beforeSelect.sim.t]);
    assert.doesNotMatch(await screen(selection), /ROUTE MISMATCH/);
    await key(selection, 'DEP ARR');
    assert.match(await screen(selection), /LOC X<ACT>/);
    // The ATC expect call after the switch uses the selected procedure.
    await reply(selection);
    const expectCall = await advanceToPending(selection, 'expect', { autoAck: true });
    assert.equal(expectCall.sim.radio.expected, true);
    assert.match(expectCall.sim.radio.pending, /LOC X RWY 21/);
    // Reset keeps the selected approach metadata and active simulation variant.
    await selection.click('#arrivalClose');
    await selection.click('#resetBtn');
    await selection.waitForTimeout(60);
    st = await snap(selection);
    assert.equal(st.sim.radio.stage, 'inbound');
    assert.equal(st.scenario.variant, 'LOCX');
    assert.equal(st.scenario.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.arrivalConfig.variantId, 'LOCX');
    assert.equal(st.scenario.arrivalConfig.transitionId, 'IPTAS2F');
    assert.equal(st.scenario.title, 'LOC X RWY 21');
    await selection.close();

    assert.deepEqual(errors, []);
    console.log('Arrival CDU availability passed: pre-clearance EXEC, single RNP Y, route end, bypass, missed, ground and dynamic selection/reset');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
