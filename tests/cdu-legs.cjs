// CDU LEGS waypoint speed/altitude restrictions: altitude-only and paired
// entries, A/B suffixes, MOD/EXEC pending semantics, DEL deletion.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { installArrivalClock, snapshot } = require('./helpers/arrival-clock.cjs');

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
    const type = async (text) => { for (const ch of text) await key(ch); };
    const findRow = async (fix) => {
      const r = await rows();
      for (const [row, cells] of Object.entries(r)) {
        if (cells[0] === `FIX ${fix}`) return row;
      }
      throw new Error('fix not visible: ' + fix);
    };

    // VNAV function key opens modeled CLB/CRZ/DES pages.
    await key('VNAV');
    assert.match(await screen(), /ACT ECON CLB/);
    await key('NEXT');
    assert.match(await screen(), /ACT ECON CRZ/);
    await key('VNAV');
    assert.match(await screen(), /ACT ECON DES/);

    await key('DEP ARR');
    await lsk('2R');
    await lsk('2L');
    await key('LEGS');
    assert.match(await screen(), /MOD RTE 1 LEGS/);

    // Published chart restriction displays with a B (at-or-below) suffix.
    let r = await rows();
    assert.equal(r['1'][0], 'FIX DENUT');
    assert.equal(r['1'][1], 'SPD/ALT FL180B');

    // Altitude-only entry uses the offboard data-pair value without a slash.
    await type('FL150B');
    await lsk('1R');
    r = await rows();
    assert.equal(r['1'][1], 'SPD/ALT FL150B');
    assert.equal(await page.getAttribute('#arrivalCDU [data-key="EXEC"]', 'data-lit'), 'true');
    let st = await snapshot(page);
    assert.equal(st.scenario.routePoints.find(p => p.name === 'DENUT').pilotAltFt, undefined);

    // Replacing both values uses speed/altitude with A/B suffixes.
    await type('190A/FL140A');
    await lsk('1R');
    r = await rows();
    assert.equal(r['1'][1], 'SPD/ALT 190A/FL140A');

    // Invalid altitude rejects without touching the pending value.
    await type('FL999');
    await lsk('1R');
    assert.match(await screen(), /ALT 0-41000 FT/);
    await key('CLR');
    r = await rows();
    assert.equal(r['1'][1], 'SPD/ALT 190A/FL140A');

    await key('EXEC');
    assert.match(await screen(), /ACT RTE 1 LEGS/);
    st = await snapshot(page);
    let denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.speedKt, 190);
    assert.equal(denut.speedRule, 'min');
    assert.equal(denut.pilotAltFt, 14000);
    assert.equal(denut.pilotAltRule, 'min');

    // Active-route edit remains pending until EXEC.
    const denutRow = await findRow('DENUT');
    assert.equal((await rows())[denutRow][1], 'SPD/ALT 190A/FL140A');
    await key('DEL');
    assert.match(await page.innerText('#arrivalCDU .cdu-scratch'), /DELETE/);
    await lsk(denutRow + 'R');
    assert.match(await screen(), /MOD RTE 1 LEGS/);
    st = await snapshot(page);
    denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.pilotAltFt, 14000);
    assert.equal(denut.speedKt, 190);
    await key('EXEC');
    assert.match(await screen(), /ACT RTE 1 LEGS/);
    st = await snapshot(page);
    denut = st.scenario.routePoints.find(p => p.name === 'DENUT');
    assert.equal(denut.speedKt, undefined);
    assert.equal(denut.pilotAltFt, undefined);
    assert.equal(denut.altDeleted, true);
    const afterDelete = await rows();
    const delRow = await findRow('DENUT');
    assert.doesNotMatch(afterDelete[delRow][1], /190|140|FL180/);

    // Speed-only entry (trailing slash) leaves the predicted altitude in place.
    const rimbuRow = await findRow('RIMBU');
    await type('200B/');
    await lsk(rimbuRow + 'R');
    r = await rows();
    assert.match(r[rimbuRow][1], /^SPD\/ALT 200B\//);
    await key('EXEC');
    st = await snapshot(page);
    const rimbu = st.scenario.routePoints.find(p => p.name === 'RIMBU');
    assert.equal(rimbu.speedKt, 200);
    assert.equal(rimbu.speedRule, 'max');
    assert.equal(rimbu.pilotAltFt, undefined);

    assert.deepEqual(errors, []);
    console.log('CDU LEGS speed/altitude restrictions, MOD/EXEC and DELETE passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
