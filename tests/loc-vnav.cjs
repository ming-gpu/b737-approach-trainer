// LOC approach with VNAV PTH must follow the FMC final path, not hold at 2000 ft.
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
    const url = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await installArrivalClock(page);
    await page.goto(url);

    await page.click('#approachBtn');
    await page.selectOption('#selRunway', '03');
    await page.selectOption('#selVariant', 'LOCX');
    await page.selectOption('#selStart', 'short');
    await page.click('#startApproach');
    await page.waitForTimeout(80);

    // Select the LOC MDA on the MCP and engage VNAV after LOC capture.
    await page.locator('#mcpAltKnob').focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
    await page.click('[data-mcp="vnav"]');
    await page.waitForTimeout(50);
    await tickChunk(page, 2);

    let st = await snapshot(page);
    assert.equal(st.state.mcp.alt, 400);
    assert.equal(st.state.mcp.modes.rollMode, 'VOR/LOC');
    assert.equal(st.state.mcp.modes.locCaptured, true);
    assert.equal(st.state.mcp.modes.pitchMode, 'VNAV PTH');
    assert.equal(st.state.mcp.modes.atMode, 'FMC SPD');
    assert.ok(st.sim.vnavPathAlt < 1500, `LOC VNAV path still held high: ${st.sim.vnavPathAlt}`);
    assert.ok(st.sim.vnavSlope < -100, `LOC VNAV path slope not descending: ${st.sim.vnavSlope}`);

    const alt0 = st.sim.alt;
    await tickChunk(page, 120);
    await page.waitForTimeout(50);
    await tickChunk(page, 1);
    st = await snapshot(page);
    assert.ok(st.sim.alt < alt0 - 50, `LOC aircraft did not descend in VNAV PTH: ${alt0} -> ${st.sim.alt}`);
    assert.equal(st.state.mcp.modes.pitchMode, 'VNAV PTH');
    assert.equal(st.state.mcp.modes.atMode, 'FMC SPD');
    const fma = await page.evaluate(() => ['fmaRoll', 'fmaPitch'].map(id => document.getElementById(id).textContent.trim()));
    assert.deepEqual(fma, ['VOR/LOC', 'VNAV PTH']);

    assert.deepEqual(errors, []);
    console.log('LOC VNAV PTH final path descent passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
