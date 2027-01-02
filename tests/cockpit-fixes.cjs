/* Regression for speedbrake drag, COM frequency handoff gating and CAT I manual takeover. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { installArrivalClock, snapshot, advanceToPending, tuneCom } = require('./helpers/arrival-clock.cjs');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const base = pathToFileURL(path.join(root, 'index.html')).href;

function exposeHook() {
  window.__cf = {
    setupProceduralFinal(variant = 'ILSX') {
      const weather = EHEHApproaches.exerciseWeather('21', variant, 'clear');
      const s = EHEHApproaches.buildScenario({ runway: '21', variant, weather });
      installScenario({ ...s, procedural: true });
      resetRun(true);
      startShortFinal();
    },
    tick(n = 1) {
      for (let i = 0; i < n; i++) {
        sim.t += 0.1;
        tickGear(100);
        tickFlaps(100);
        tickFlight(100);
        updateMinsState();
      }
      renderAll();
    },
    snap() {
      return { sim: JSON.parse(JSON.stringify(sim)), state: JSON.parse(JSON.stringify(state)), assist: JSON.parse(JSON.stringify(sim.landingAssist)) };
    }
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  try {
    // 1. Speedbrake flight detent: drag increases, A/T compensation vs manual deceleration.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const p = await ctx.newPage();
      p.on('pageerror', e => { throw e; });
      await p.goto(base + '?legacy=1', { waitUntil: 'load' });
      await p.waitForTimeout(120);
      await p.locator('#sbFltLabel').click();
      assert.equal((await snapshot(p)).state.speedbrake, 'FLT');
      const toast = ((await p.locator('#toastStack').textContent()) || '').replace(/\s+/g, ' ');
      assert.match(toast, /A\/T is holding MCP 210 kt/);
      await p.locator('#mcpAt').click();
      assert.equal((await snapshot(p)).state.mcp.at, false);
      const before = await snapshot(p);
      await p.waitForTimeout(1400);
      const after = await snapshot(p);
      assert.ok(after.sim.ias < before.sim.ias - 0.15, `speedbrake with A/T off did not decelerate: ${before.sim.ias} -> ${after.sim.ias}`);
      // Reset and verify A/T compensation raises N1 while holding speed.
      await p.locator('#resetBtn').click();
      await p.waitForTimeout(100);
      const n0 = (await snapshot(p)).sim.n1;
      await p.locator('#sbFltLabel').click();
      await p.waitForTimeout(900);
      const comp = await snapshot(p);
      assert.ok(comp.sim.n1 > n0 + 2, `speedbrake did not raise N1 under A/T: ${n0} -> ${comp.sim.n1}`);
      assert.ok(Math.abs(comp.sim.ias - 210) < 1.5, `A/T did not hold MCP speed: ${comp.sim.ias}`);
      await ctx.close();
    }

    // 2. Starting COM frequency matches Amsterdam Control; controller waits for retune.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const p = await ctx.newPage();
      p.setDefaultTimeout(12000);
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await installArrivalClock(p);
      await p.goto(base + '?setup=1');
      await p.waitForSelector('#setupDialog[open]');
      await p.click('#setupModeManual');
      await p.selectOption('#setupStar', 'DENU2E');
      await p.selectOption('#setupRunway', '21');
      await p.selectOption('#setupApproach', 'ILSX');
      await p.click('#setupStart');
      await p.waitForTimeout(80);
      let st = await snapshot(p);
      assert.equal(st.state.com.active, '125.750', 'initial COM active frequency');
      assert.equal(st.state.com.standby, '124.530', 'initial COM standby should be next arrival frequency');
      assert.match(st.sim.radio.station, /Amsterdam Control.*125\.750/);
      assert.match(await p.locator('#scenarioStart').textContent(), /Amsterdam Control.*125\.750/);

      const star = await advanceToPending(p, 'star');
      assert.equal(star.sim.radio.stage, 'star');
      await p.click('#atcBtn');
      await p.locator('[data-radio="readback"]').click();
      await p.locator('#arrivalClose').click();
      await p.click('#atcBtn');
      for (const k of ['DEP ARR']) await p.locator(`#arrivalCDU [data-key="${k}"]`).click();
      await p.locator('#arrivalCDU [data-lsk="2R"]').click();
      await p.locator('#arrivalCDU [data-lsk="2L"]').click();
      await p.locator('#arrivalCDU [data-key="LEGS"]').click();
      await p.locator('#arrivalCDU [data-key="EXEC"]').click();
      await p.locator('#arrivalClose').click();
      await advanceToPending(p, 'handoff');
      st = await snapshot(p);
      assert.equal(st.sim.radio.stage, 'handoff');
      assert.match(st.sim.radio.callText, /contact Eindhoven Arrival 124\.530/);
      assert.match(st.sim.radio.pending, /124\.530, Ryanair/);
      await p.locator('#atcNotice [data-atc-reply="0"]').click();
      await p.waitForTimeout(50);
      st = await snapshot(p);
      assert.equal(st.sim.radio.waitingCom, '124.530', 'handoff readback must require COM retune');
      assert.equal(st.state.com.active, '125.750', 'readback must not silently retune COM');
      assert.match(st.sim.radio.station, /Amsterdam Control/);
      assert.match(await p.locator('#captionText').textContent(), /Set COM 124\.530/);
      // Wait well beyond the old automatic handoff delay without tuning: no expect call.
      await p.evaluate(() => window.__arrivalClock.run(400, 100));
      st = await snapshot(p);
      assert.equal(st.sim.radio.pending, null, 'next controller called before COM retune');
      assert.equal(st.sim.radio.stage, 'handoff');
      assert.equal(st.sim.radio.waitingCom, '124.530');
      // Standby already holds the next frequency; XFER makes it active.
      await p.locator('#comXfer').click();
      await p.waitForTimeout(60);
      st = await snapshot(p);
      assert.equal(st.state.com.active, '124.530');
      assert.equal(st.sim.radio.waitingCom, null);
      assert.match(st.sim.radio.station, /Eindhoven Arrival/);
      const expectCall = await advanceToPending(p, 'expect');
      assert.equal(expectCall.sim.radio.stage, 'expect');
      assert.equal(expectCall.sim.radio.pending != null, true);
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // 3. Procedural CAT I: disconnect at minimums -> simulator takes over, no manual pad.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.route('**/app.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: app.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
      }));
      await p.goto(base);
      await p.waitForTimeout(80);
      await p.evaluate(() => window.__cf.setupProceduralFinal());
      let st = await p.evaluate(() => window.__cf.snap());
      while (st.sim.alt > 280) {
        await p.evaluate(() => window.__cf.tick(1));
        st = await p.evaluate(() => window.__cf.snap());
      }
      assert.equal(st.state.mcp.modes.cmdA && st.state.mcp.modes.cmdB, true);
      await p.locator('[data-mcp="cmdA"]').click();
      await p.waitForTimeout(50);
      st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.assist.mode, 'CAT1_MANUAL');
      assert.equal(st.assist.active, true);
      assert.equal(st.assist.source, 'ap-disconnected');
      assert.equal(await p.locator('#flightControls').evaluate(el => el.hidden), true, 'manual pad should not appear during automatic takeover');
      const alt0 = st.sim.alt;
      await p.evaluate(() => window.__cf.tick(20));
      st = await p.evaluate(() => window.__cf.snap());
      assert.ok(st.sim.alt < alt0 - 10, 'manual assist did not continue the descent after A/P disconnect');
      assert.match(await p.locator('#fpMode').textContent(), /CAT I ASSIST/);
      let steps = 0;
      while (!st.sim.touchdown && steps++ < 900) {
        await p.evaluate(() => window.__cf.tick(2));
        st = await p.evaluate(() => window.__cf.snap());
      }
      assert.ok(st.sim.touchdown, 'manual takeover did not reach touchdown');
      assert.equal(st.sim.touchdown.success, true);
      assert.equal(st.sim.touchdown.cat1Assist, true);
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // 3b. Generic A/P + A/T-off manual takeover on RNP, RNP LNAV and LOC.
    for (const variant of ['RNP', 'LNAV', 'LOCX']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.route('**/app.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: app.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
      }));
      await p.goto(base);
      await p.waitForTimeout(60);
      await p.evaluate(v => window.__cf.setupProceduralFinal(v), variant);
      let st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.state.mcp.at, true);
      // A/T first, then A/P: takeover engages on disconnect.
      await p.locator('#mcpAt').click();
      await p.waitForTimeout(40);
      st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.state.mcp.at, false);
      assert.equal(st.assist.active, false, variant + ' engaged before A/P disconnect');
      await p.locator('[data-mcp="cmdA"]').click();
      await p.waitForTimeout(40);
      st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.state.mcp.modes.cmdA, false);
      assert.equal(st.assist.mode, 'MANUAL_TAKEOVER', variant + ' takeover mode: ' + st.assist.mode);
      assert.equal(st.assist.active, true, variant + ' takeover inactive');
      assert.equal(await p.locator('#flightControls').evaluate(el => el.hidden), true, variant + ' manual pad should stay hidden during takeover');
      await p.evaluate(() => window.__cf.tick(2));
      assert.match(await p.locator('#fpMode').textContent(), /MANUAL · TAKEOVER/, variant + ' panel mode missing takeover');
      const alt0 = st.sim.alt;
      await p.evaluate(() => window.__cf.tick(20));
      st = await p.evaluate(() => window.__cf.snap());
      assert.ok(st.sim.alt < alt0 - 5, variant + ' takeover did not continue descent');
      let steps = 0;
      while (!st.sim.touchdown && steps++ < 1200) {
        await p.evaluate(() => window.__cf.tick(2));
        st = await p.evaluate(() => window.__cf.snap());
      }
      assert.ok(st.sim.touchdown, variant + ' takeover did not reach touchdown');
      assert.equal(st.sim.touchdown.success, true, variant + ' touchdown unsuccessful: ' + JSON.stringify(st.sim.touchdown));
      assert.equal(st.sim.touchdown.manualTakeover, true, variant + ' touchdown not marked manual takeover');
      assert.equal(st.sim.touchdown.cat1Assist, false, variant + ' wrongly labelled CAT I');
      assert.equal(st.sim.touchdown.flareUsed, true, variant + ' takeover flare not used');
      assert.deepEqual(errors, [], variant + ' errors');
      await ctx.close();
    }

    // 3c. Order check: disconnect A/P first (A/T still on), then A/T off.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.route('**/app.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: app.replace('  init();', () => `  init(); (${exposeHook.toString()})();`)
      }));
      await p.goto(base);
      await p.waitForTimeout(60);
      await p.evaluate(() => window.__cf.setupProceduralFinal('RNP'));
      await p.locator('[data-mcp="cmdA"]').click();
      await p.waitForTimeout(40);
      let st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.state.mcp.modes.cmdA, false);
      assert.equal(st.state.mcp.at, true);
      assert.equal(st.assist.active, false, 'RNP takeover must wait for A/T disconnect');
      await p.locator('#mcpAt').click();
      await p.waitForTimeout(40);
      st = await p.evaluate(() => window.__cf.snap());
      assert.equal(st.state.mcp.at, false);
      assert.equal(st.assist.mode, 'MANUAL_TAKEOVER');
      assert.equal(st.assist.active, true);
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // 4. CDU speed constraints are per waypoint, not linearly interpolated.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const p = await ctx.newPage();
      p.setDefaultTimeout(12000);
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await installArrivalClock(p);
      await p.goto(base + '?setup=1');
      await p.waitForSelector('#setupDialog[open]');
      await p.click('#setupModeManual');
      await p.selectOption('#setupStar', 'DENU2E');
      await p.selectOption('#setupRunway', '21');
      await p.selectOption('#setupApproach', 'ILSX');
      await p.click('#setupStart');
      await p.click('#atcBtn');
      const key = name => p.locator(`#arrivalCDU [data-key="${name}"]`).click();
      const lsk = id => p.locator(`#arrivalCDU [data-lsk="${id}"]`).click();
      await key('DEP ARR'); await lsk('2R'); await lsk('2L'); await key('LEGS'); await key('EXEC');
      const rows = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#arrivalCDU .cdu-row')].map(row => [
        row.dataset.row, [...row.querySelectorAll('.cdu-cell')].map(cell => cell.innerText.replace(/\s+/g, ' ').trim())
      ])));
      // Put 180B on the first leg and then look at the unchanged intermediate rows.
      for (const k of ['1', '8', '0', 'B', '/']) await key(k);
      await lsk('1R');
      let r = await rows();
      assert.match(r['1'][1], /^SPD\/ALT 180B\/FL\d+$/);
      for (const id of ['2', '3', '4', '5']) {
        assert.match(r[id][1], /^SPD\/ALT /);
        assert.doesNotMatch(r[id][1], /^SPD\/ALT \d{3}[AB]?\//, 'intermediate row ' + id + ' unexpectedly gained an interpolated speed: ' + r[id][1]);
      }
      assert.deepEqual(errors, []);
      await ctx.close();
    }
    console.log('speedbrake drag, COM frequency gating, manual takeover and per-leg speed constraints passed');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
