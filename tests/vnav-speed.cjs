// VNAV managed speed and pilot speed restrictions entered on CDU LEGS.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { installArrivalClock, snapshot } = require('./helpers/arrival-clock.cjs');
const tickChunk = (page, steps) => page.evaluate(n => window.__arrivalClock.run(n, 100), steps);

(async () => {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    const root = path.resolve(__dirname, '..');
    const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
    const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await installArrivalClock(page);
    await page.goto(url);

    await page.click('#setupModeManual');
    await page.selectOption('#setupStar', 'DENU2E');
    await page.selectOption('#setupRunway', '21');
    await page.selectOption('#setupApproach', 'ILSX');
    await page.click('#setupStart');
    await page.click('#atcBtn');

    const key = name => page.locator(`#arrivalCDU [data-key="${name}"]`).click();
    const lsk = id => page.locator(`#arrivalCDU [data-lsk="${id}"]`).click();
    const screen = () => page.innerText('.cdu-screen');
    const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#arrivalCDU .cdu-row')].map(row => [
      row.dataset.row,
      [...row.querySelectorAll('.cdu-cell')].map(cell => cell.innerText.replace(/\s+/g, ' ').trim())
    ])));

    await key('DEP ARR');
    await lsk('2R');
    await lsk('2L');
    await key('LEGS');
    assert.match(await screen(), /MOD RTE 1 LEGS/);

    let r = await rows();
    assert.equal(r['1'][0], 'FIX DENUT');
    assert.equal(r['1'][1], 'SPD/ALT FL180B');

    // Enter an at-or-below speed restriction on the pending DENUT waypoint,
    // then execute the modification and verify it becomes active.
    for (const k of ['1', '8', '0', 'B', '/']) await key(k);
    await lsk('1R');
    r = await rows();
    assert.equal(r['1'][1], 'SPD/ALT 180B/FL180B');
    let st = await snapshot(page);
    assert.equal(st.scenario.routePoints.find(p => p.name === 'DENUT').speedKt, undefined);

    await key('EXEC');
    assert.match(await screen(), /ACT RTE 1 LEGS/);
    r = await rows();
    assert.equal(r['2'][1], 'SPD/ALT 180B/FL180B');
    st = await snapshot(page);
    let denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.speedKt, 180);
    assert.equal(denut.speedRule, 'max');

    // VNAV uses FMC SPD; the managed target stays at 250 kt until the leg
    // constraint braking window, then reduces to the 180 kt restriction.
    await page.click('#arrivalClose');
    assert.equal(await page.getAttribute('#pauseBtn', 'aria-pressed'), 'false');
    await page.click('[data-mcp="vnav"]');
    await tickChunk(page, 1);
    st = await snapshot(page);
    assert.equal(st.state.mcp.modes.pitchMode, 'VNAV PTH');
    assert.equal(st.state.mcp.modes.atMode, 'FMC SPD');
    assert.ok(st.sim.fmcSpeed >= 249 && st.sim.fmcSpeed <= 251, `initial VNAV target ${st.sim.fmcSpeed}`);

    let near = null;
    for (let i = 0; i < 40; i++) {
      await tickChunk(page, 100);
      st = await snapshot(page);
      if (st.sim.nextDist <= 8.5) { near = st; break; }
    }
    assert.ok(near, 'did not reach the speed-constraint braking window');
    assert.equal(near.sim.activeWp, 1);
    assert.ok(Math.abs(near.sim.fmcSpeed - 180) < 0.5, `VNAV target did not honor LEGS speed: ${near.sim.fmcSpeed}`);
    await page.waitForTimeout(50);
    await tickChunk(page, 1);
    assert.match(await page.textContent('#pfdSelSpd'), /180/);

    // Clearing the restriction restores the managed target.
    await page.click('#atcBtn');
    await key('+/-');
    await lsk('2R');
    r = await rows();
    assert.equal(r['2'][1], 'SPD/ALT FL180B');
    st = await snapshot(page);
    denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.speedKt, 180);
    await key('EXEC');
    st = await snapshot(page);
    denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.speedKt, undefined);
    await tickChunk(page, 1);
    st = await snapshot(page);
    assert.ok(st.sim.fmcSpeed >= 249 && st.sim.fmcSpeed <= 251, `cleared target ${st.sim.fmcSpeed}`);

    assert.deepEqual(errors, []);
    console.log('VNAV FMC speed and CDU LEGS speed restriction passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
