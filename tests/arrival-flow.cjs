// CDU gate regressions around ATC issue times, hidden assignment pages and
// terminal ATC states. The shared clock drives the captured rAF tick; the only
// injected app hook forces the otherwise expensive missed/ground states.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const {
  installArrivalClock, snapshot, advanceToPending, advanceUntil, reply, pickCduStar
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
    await advanceToPending(page, 'star');
    await page.click('#atcBtn');
    await key(page, 'DEP ARR');
    await lsk(page, '2R');
    await pickCduStar(page, star);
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
    // Hidden assignment pages: before the STAR is issued, runway, transitions
    // and RNP/nav data stay hidden; this is a manual RNP assignment but the
    // same gates protect the hidden random mode.
    const hidden = await openPage();
    await startManual(hidden, 'LNO4E', '03', 'RNP');
    await hidden.click('#atcBtn');
    await key(hidden, 'DEP ARR');
    assert.match((await rows(hidden))['4'][1], /^RWY ---$/);
    await key(hidden, 'PROG');
    const prog = await rows(hidden);
    assert.equal(prog['3'][0], 'ANP ---');
    assert.equal(prog['3'][1], 'RNP ---');
    assert.equal(prog['4'][1], 'APCH ---');
    await key(hidden, 'INIT REF');
    await lsk(hidden, '1R');
    const nav = await rows(hidden);
    assert.equal(nav['1'][0], 'ANP ---');
    assert.equal(nav['1'][1], 'RNP ---');
    assert.equal(nav['2'][0], 'GPS ---');
    assert.equal(nav['3'][0], 'NAV ---');
    assert.equal(nav['3'][1], 'SENSOR ---');
    assert.equal(nav['4'][0], 'STATUS STANDBY');
    assert.doesNotMatch(await screen(hidden), /GNSS|RNP 0\.30|UPDATE ON|ILS\/LOC|EHO|109\.75/);
    // Selecting STAR + RNP before the STAR issue keeps MOD and does not expose
    // runway-specific transitions.
    await key(hidden, 'DEP ARR');
    await lsk(hidden, '2R');
    await lsk(hidden, '3L');
    await lsk(hidden, '6R');
    assert.match(await screen(hidden), /LNO4E<SEL>/);
    assert.match(await screen(hidden), /ARR EHEH/);
    assert.doesNotMatch(await screen(hidden), /TRANS|SOPVI2D|IPTAS2D/);
    assert.equal(await hidden.getAttribute('#arrivalCDU [data-cdu-root="737max"]', 'data-pending'), 'true');
    await key(hidden, 'EXEC');
    assert.match(await screen(hidden), /AWAIT STAR CLEARANCE/);
    assert.equal((await snap(hidden)).sim.radio.starActive, false);
    await hidden.close();

    // Additional STAR catalog: page 2 STAR selection, shared approach entry and full route EXEC.
    const toppa = await openPage();
    await startManual(toppa, 'TOPP4E', '21', 'ILSX');
    assert.match(await toppa.innerText('#approachCurrent'), /DCT TOPPA/);
    await advanceToPending(toppa, 'star');
    await toppa.click('#atcBtn');
    await key(toppa, 'DEP ARR');
    await lsk(toppa, '2R');
    let starScreen = await screen(toppa);
    assert.match(starScreen, /ARR EHEH\s+[\d/]+/);
    assert.match(starScreen, /DENU2E/);
    assert.doesNotMatch(starScreen, /TOPP4E/);
    await key(toppa, 'NEXT');
    starScreen = await screen(toppa);
    assert.match(starScreen, /TOPP4E/);
    await pickCduStar(toppa, 'TOPP4E');
    await key(toppa, 'LEGS');
    assert.match(await screen(toppa), /MOD RTE 1 LEGS[\s\S]*TOPPA[\s\S]*HAMZA[\s\S]*LIKDO/);
    await key(toppa, 'EXEC');
    const toppaSnap = await snap(toppa);
    assert.equal(toppaSnap.sim.radio.starActive, true);
    assert.equal(toppaSnap.sim.radio.executed, false);
    assert.deepEqual(toppaSnap.scenario.routePoints.map(p => p.name),
      ['PPOS', 'TOPPA', 'HAMZA', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI']);
    await toppa.close();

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

    assert.deepEqual(errors, []);
    console.log('Arrival CDU gates passed: hidden pages, route end, bypass, missed approach and ground');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
