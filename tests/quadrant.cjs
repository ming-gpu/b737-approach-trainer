/* Control-quadrant regression for the compact 737 MAX trainer.
 * Covers horizontal flap-gate stops/re-grip, direct detent labels, hydraulic
 * flap lag, speed-brake flight/ground limits, armed touchdown deployment,
 * manual disarm/stow and reverse-assisted spoiler deployment.
 * Run: node tests/quadrant.cjs (defaults to ../index.html via pathToFileURL)
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const FLAP_VALUES = [0, 1, 2, 5, 10, 15, 25, 30, 40];
const FLAP_TRAVEL = [0, 11, 12, 14, 16, 18, 21, 23, 25];
const FLAP_UP_TRAVEL = 25;
const txt = async (p, s) => (await p.locator(s).first().textContent() || '').replace(/\s+/g, ' ').trim();
const attr = async (p, s, a) => await p.locator(s).first().getAttribute(a);
async function waitFor(p, fn, timeout = 20000, interval = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await p.waitForTimeout(interval);
  }
  return false;
}

async function makeInput(page, ctx, touch) {
  if (!touch) {
    return {
      click: (sel) => page.locator(sel).first().click(),
      drag: async (sel, target = {}, steps = 16) => {
        const b = await page.locator(sel).first().boundingBox();
        if (!b) throw new Error('No bounding box for ' + sel);
        const sx = b.x + b.width / 2, sy = b.y + b.height / 2;
        const tx = target.x == null ? sx : target.x;
        const ty = target.y == null ? sy : target.y;
        await page.mouse.move(sx, sy);
        await page.mouse.down();
        await page.mouse.move(tx, ty, { steps });
        await page.mouse.up();
        await page.waitForTimeout(60);
      }
    };
  }
  const cdp = await ctx.newCDPSession(page);
  return {
    click: (sel) => page.locator(sel).first().tap(),
    drag: async (sel, target = {}, steps = 16) => {
      const b = await page.locator(sel).first().boundingBox();
      if (!b) throw new Error('No touch box for ' + sel);
      const sx = b.x + b.width / 2, sy = b.y + b.height / 2;
      const tx = target.x == null ? sx : target.x;
      const ty = target.y == null ? sy : target.y;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy, id: 1 }] });
      for (let i = 1; i <= steps; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: sx + (tx - sx) * i / steps, y: sy + (ty - sy) * i / steps, id: 1 }]
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // Chromium swallows the first synthesized click after a raw CDP touch gesture;
      // a harmless tap on the app margin flushes that state before control taps.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: 4, id: 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(60);
    }
  };
}

async function runQuadrantFlow(page, io, label, reportFail) {
  const fail = (m) => reportFail(`${label}: ${m}`);
  const snap = () => page.evaluate(() => window.__trainerSnapshot());
  const isPaused = async () => (await attr(page, '#pauseBtn', 'aria-pressed')) === 'true';
  async function pauseInteractive() {
    if (!(await isPaused())) {
      await io.click('#pauseBtn');
      await waitFor(page, isPaused, 1000, 5);
    }
    await page.waitForTimeout(45);
  }
  async function pauseImmediate() {
    await page.evaluate(() => {
      const b = document.getElementById('pauseBtn');
      if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
    });
    await page.waitForTimeout(45);
  }
  async function resumeImmediate() {
    await page.evaluate(() => {
      const b = document.getElementById('pauseBtn');
      if (b && b.getAttribute('aria-pressed') === 'true') b.click();
    });
  }
  async function centerOf(sel) {
    const b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error('No bounding box for ' + sel);
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  async function waitFlapLever(value) {
    const idx = String(FLAP_VALUES.indexOf(value));
    const ok = await waitFor(page, async () => (await attr(page, '#flapHandle', 'aria-valuenow')) === idx, 1000, 10);
    if (!ok) fail(`Flap lever did not render detent ${value}: ${await attr(page, '#flapHandle', 'aria-valuenow')}`);
    await page.waitForTimeout(40);
  }
  async function flapTargetX(value) {
    const c = await centerOf(`.flap-detent[data-flap="${value}"]`);
    const vp = page.viewportSize();
    return Math.max(3, Math.min(vp.width - 3, c.x));
  }
  async function sbUpTargetY() {
    const r = await page.evaluate(() => {
      const labels = [...document.querySelectorAll('.sb-section .sb-detent')];
      const up = labels.find((e) => /^UP$/i.test((e.textContent || '').trim()));
      const flt = document.getElementById('sbFltLabel') || labels[labels.length - 1];
      const armed = document.getElementById('sbArmedLabel');
      if (!flt) return null;
      const fr = flt.getBoundingClientRect();
      if (up) {
        const ur = up.getBoundingClientRect();
        return { y: ur.top + ur.height / 2 };
      }
      const ar = armed ? armed.getBoundingClientRect() : null;
      const gap = ar ? Math.max(30, fr.top - ar.top) : 35;
      return { y: fr.top + fr.height / 2 + gap };
    });
    const vp = page.viewportSize();
    return Math.max(4, Math.min(vp.height - 4, r ? r.y : vp.height - 4));
  }
  async function dragSbDown() {
    const down = await centerOf('#sbDownLabel');
    await io.drag('#sbHandle', { y: down.y });
  }
  async function flapHydraulicCheck(fromValue, toValue) {
    const fromTravel = FLAP_TRAVEL[FLAP_VALUES.indexOf(fromValue)];
    const toTravel = FLAP_TRAVEL[FLAP_VALUES.indexOf(toValue)];
    await pauseInteractive();
    await io.click(`.flap-detent[data-flap="${toValue}"]`);
    let s = await snap();
    if (s.state.flaps !== toValue) fail(`Label tap ${toValue} did not select immediately: ${s.state.flaps}`);
    if (Math.abs(s.state.flapPos - fromTravel) > 0.05) {
      fail(`Hydraulic flap surfaces jumped on selection ${fromValue}->${toValue}: flapPos=${s.state.flapPos}`);
    }
    const t0 = s.sim.t;
    await resumeImmediate();
    let sawMid = false, settled = false, tSettle = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      s = await snap();
      if (s.state.flapPos > Math.min(fromTravel, toTravel) + 0.05 &&
          s.state.flapPos < Math.max(fromTravel, toTravel) - 0.05) sawMid = true;
      if (Math.abs(s.state.flapPos - toTravel) < 0.01) { settled = true; tSettle = s.sim.t; break; }
      await page.waitForTimeout(3);
    }
    if (!settled) fail(`Hydraulic flaps did not settle at ${toValue}: flapPos=${(await snap()).state.flapPos}`);
    if (!sawMid) fail(`Hydraulic flaps did not show intermediate travel ${fromValue}->${toValue}`);
    if (settled) {
      const elapsed = tSettle - t0;
      if (!(elapsed >= FLAP_UP_TRAVEL - 3 && elapsed <= FLAP_UP_TRAVEL + 6)) {
        fail(`Hydraulic full travel timing changed ${fromValue}->${toValue}: ${elapsed.toFixed(1)}s (expected ~${FLAP_UP_TRAVEL}s)`);
      }
    }
    const gauge = await waitFor(page, async () => (await txt(page, '#flapGaugeValue')) === (toValue === 0 ? 'UP' : String(toValue)), 1000, 15);
    if (!gauge) fail(`Flap gauge did not settle at ${toValue}: ${await txt(page, '#flapGaugeValue')}`);
  }

  /* 1. Flap horizontal gate stops, re-grip, extension traverse, direct labels, hydraulic lag. */
  await pauseInteractive();
  await io.click('.flap-detent[data-flap="40"]');
  let s = await snap();
  if (s.state.flaps !== 40) fail('Direct label click did not select flaps 40 while paused: ' + s.state.flaps);
  if (Math.abs(s.state.flapPos - 14) > 0.05) fail('Paused flap surfaces moved from initial travel on label click: ' + s.state.flapPos);
  await waitFor(page, async () => (await attr(page, '#flapHandle', 'aria-valuenow')) === '8', 1000, 10);
  await io.click('#pauseBtn');
  const settled40 = await waitFor(page, async () => {
    const q = await snap();
    return Math.abs(q.state.flapPos - 25) < 0.01 && (await txt(page, '#flapGaugeValue')) === '40';
  }, 8000, 15);
  if (!settled40) fail('Flaps did not finish travelling to 40 after direct label click');
  await pauseInteractive();

  await io.drag('#flapHandle', { x: await flapTargetX(0) });
  s = await snap();
  if (s.state.flaps !== 15) fail('Continuous retraction drag from 40 did not stop at 15: ' + s.state.flaps);
  await waitFlapLever(s.state.flaps === 15 ? 15 : s.state.flaps);

  await io.drag('#flapHandle', { x: await flapTargetX(0) });
  s = await snap();
  if (s.state.flaps !== 1) fail('Fresh retraction drag from 15 did not stop at 1: ' + s.state.flaps);
  await waitFlapLever(s.state.flaps === 1 ? 1 : s.state.flaps);

  await io.drag('#flapHandle', { x: await flapTargetX(0) });
  s = await snap();
  if (s.state.flaps !== 0) fail('Fresh retraction drag from 1 did not reach UP: ' + s.state.flaps);
  await waitFlapLever(0);

  await io.drag('#flapHandle', { x: await flapTargetX(40) });
  s = await snap();
  if (s.state.flaps !== 40) fail('Continuous extension drag from UP did not traverse to 40: ' + s.state.flaps);
  await waitFlapLever(s.state.flaps === 40 ? 40 : s.state.flaps);

  for (const v of FLAP_VALUES) {
    await io.click(`.flap-detent[data-flap="${v}"]`);
    s = await snap();
    if (s.state.flaps !== v) fail(`Detent label ${v} did not directly select ${v}: ${s.state.flaps}`);
  }
  if ((await snap()).state.flapPos < 24.9) fail('Paused flap surfaces moved during direct-label checks');

  await flapHydraulicCheck(40, 0);
  await flapHydraulicCheck(0, 40);

  /* 2. Speed-brake flight limit: continuous full-down drag stops at FLT. */
  await io.click('#resetBtn');
  await page.waitForTimeout(80);
  await pauseInteractive();
  await io.drag('#sbHandle', { y: await sbUpTargetY() });
  s = await snap();
  if (s.state.speedbrake !== 'FLT') fail('In-flight full-down speed-brake drag did not stop at FLT: ' + s.state.speedbrake);
  if (s.sim.spoilersDeployed) fail('In-flight speed-brake FLIGHT DETENT counted as ground deployment');
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'flt') fail('In-flight speed-brake handle not at FLT detent: ' + await attr(page, '#sbHandle', 'data-pos'));
  await page.locator('#sbHandle').focus();
  await page.keyboard.press('ArrowDown');
  s = await snap();
  if (s.state.speedbrake !== 'FLT' || s.sim.spoilersDeployed) fail('Keyboard ArrowDown in flight exceeded FLIGHT DETENT: ' + s.state.speedbrake);
  await dragSbDown();
  s = await snap();
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Full-up speed-brake drag in flight did not return DOWN: ' + s.state.speedbrake);
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'off') fail('Speed-brake handle not at DOWN after retract: ' + await attr(page, '#sbHandle', 'data-pos'));

  /* 3. Short-final ARMED -> touchdown UP/DEPLOYED, manual DOWN disarms, manual ground UP. */
  await io.click('#shortFinalBtn');
  let rolled = await waitFor(page, async () => (await attr(page, '#flightPanel', 'data-phase')) === 'rollout', 20000, 5);
  if (!rolled) fail('First short-final landing did not reach rollout');
  await pauseImmediate();
  s = await snap();
  if (s.sim.phase !== 'rollout') fail('First landing was not held in rollout: ' + s.sim.phase);
  if (!s.sim.spoilersDeployed) fail('Armed short-final touchdown did not deploy spoilers');
  if (s.state.speedbrake !== 'UP') fail('Armed touchdown did not move speed-brake lever to ground-only UP: ' + s.state.speedbrake);
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'deployed') fail('Armed touchdown handle not deployed: ' + await attr(page, '#sbHandle', 'data-pos'));
  const tdLabel = ((await txt(page, '#sbStatus')) + '|' + (await attr(page, '#sbHandle', 'aria-valuetext')));
  if (!/(UP|DEPLOYED)/i.test(tdLabel)) fail('Armed touchdown did not show UP/DEPLOYED: ' + tdLabel);

  await page.waitForTimeout(50);
  await dragSbDown();
  s = await snap();
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Manual DOWN drag did not stow speed brakes during rollout');
  if (!s.state.brakeDisarmed) fail('Manual DOWN during rollout did not disarm autobrake');
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'off') fail('Rollout DOWN drag handle not off: ' + await attr(page, '#sbHandle', 'data-pos'));
  const lampLit = await waitFor(page, async () => await page.locator('#abLamp').evaluate(e => e.classList.contains('on')), 1000, 15);
  if (!lampLit) fail('AUTO BRAKE DISARM lamp not illuminated after manual DOWN');
  if (!/Disarmed/i.test(await txt(page, '#abNote'))) fail('Autobrake note not disarmed: ' + await txt(page, '#abNote'));

  await io.drag('#sbHandle', { y: await sbUpTargetY() });
  s = await snap();
  if (s.state.speedbrake !== 'UP' || !s.sim.spoilersDeployed) fail('Manual ground full-UP drag did not select/deploy UP: ' + s.state.speedbrake);
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'deployed') fail('Manual ground UP handle not deployed: ' + await attr(page, '#sbHandle', 'data-pos'));

  /* 4. Second unarmed landing from DOWN: auto reverse deploys; reverse cycle while UP;
   * manual stow persists; reverse reselect from DOWN redeploys. */
  await io.click('#resetBtn');
  await page.waitForTimeout(80);
  await io.click('#shortFinalBtn');
  await io.click('#sbDownLabel');
  s = await snap();
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Short final speed brake did not set DOWN before second landing');
  rolled = await waitFor(page, async () => (await attr(page, '#flightPanel', 'data-phase')) === 'rollout', 20000, 4);
  if (!rolled) fail('Second short-final landing did not reach rollout');
  const autoDeployed = await waitFor(page, async () => {
    const q = await snap();
    return q.sim.phase === 'rollout' && q.sim.spoilersDeployed && q.state.speedbrake === 'UP';
  }, 50, 3);
  await pauseImmediate();
  s = await snap();
  if (s.sim.phase !== 'rollout') fail('Second landing was not held in rollout: ' + s.sim.phase);
  if (!s.sim.reverserCmd) fail('Trainer did not auto-command reverse at unarmed touchdown');
  if (!autoDeployed) fail('Auto reverse at unarmed touchdown from DOWN did not deploy speed-brake UP');
  if (s.state.speedbrake !== 'UP' || !s.sim.spoilersDeployed) fail('Unarmed landing from DOWN did not deploy speed-brake UP on reverse selection: ' + s.state.speedbrake);
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'deployed') fail('Auto reverse deployment handle not deployed: ' + await attr(page, '#sbHandle', 'data-pos'));
  if (!(s.sim.groundSpeed > 60)) fail('Second rollout not above 60 kt for reverse checks: ' + s.sim.groundSpeed);

  await page.keyboard.press('r');
  s = await snap();
  if (s.sim.reverserCmd) fail('First R did not stow reverse during UP cycle');
  if (s.state.speedbrake !== 'UP' || !s.sim.spoilersDeployed) fail('Reverse stow during UP cycle changed speed-brake state');
  await page.keyboard.press('r');
  s = await snap();
  if (!s.sim.reverserCmd) fail('Second R did not reselect reverse above 60 kt during UP cycle');
  if (s.state.speedbrake !== 'UP' || !s.sim.spoilersDeployed) fail('Reverse reselect during UP cycle did not leave speed-brake UP');

  await page.waitForTimeout(50);
  await dragSbDown();
  s = await snap();
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Manual DOWN after reverse cycle did not stow speed brakes');
  if (!s.sim.reverserCmd) fail('Manual speed-brake stow unexpectedly stowed reverse');
  await resumeImmediate();
  await page.waitForTimeout(15);
  await pauseImmediate();
  s = await snap();
  if (!(s.sim.groundSpeed > 60)) fail('Rollout fell below 60 kt during stow persistence check: ' + s.sim.groundSpeed);
  if (!s.sim.reverserCmd) fail('Reverse no longer selected during stow persistence check');
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Manual spoiler stow was undone while reverse stayed selected: ' + s.state.speedbrake + '/' + s.sim.spoilersDeployed);

  s = await snap();
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) {
    await dragSbDown();
    s = await snap();
  }
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Speed brake not DOWN before reverse reselect check');
  if (!(s.sim.groundSpeed > 60)) fail('Rollout fell below 60 kt before reverse reselect: ' + s.sim.groundSpeed);
  if (s.sim.reverserCmd) {
    await page.keyboard.press('r');
    s = await snap();
    if (s.sim.reverserCmd) fail('R did not stow reverse before DOWN reselect');
  }
  if (s.state.speedbrake !== 'OFF' || s.sim.spoilersDeployed) fail('Stowing reverse before reselect changed DOWN speed brake');
  await page.keyboard.press('r');
  s = await snap();
  if (!s.sim.reverserCmd) fail('R did not reselect reverse from DOWN above 60 kt');
  if (!s.sim.spoilersDeployed || s.state.speedbrake !== 'UP') {
    await resumeImmediate();
    const redeployed = await waitFor(page, async () => {
      const q = await snap();
      return q.sim.reverserCmd && q.sim.spoilersDeployed && q.state.speedbrake === 'UP';
    }, 50, 3);
    await pauseImmediate();
    s = await snap();
    if (!redeployed) fail('Reverse reselect from DOWN above 60 kt did not redeploy speed-brake UP');
  }
  if (!s.sim.spoilersDeployed || s.state.speedbrake !== 'UP') fail('Reverse reselect from DOWN did not deploy speed brake UP: ' + s.state.speedbrake);
  await page.waitForTimeout(60);
  if ((await attr(page, '#sbHandle', 'data-pos')) !== 'deployed') fail('Reverse reselect from DOWN handle not deployed: ' + await attr(page, '#sbHandle', 'data-pos'));
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    // Accelerated frames can trigger audio before the first pointer event on HTTPS.
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const devices = [
    { label: 'desktop', touch: false, options: { viewport: { width: 1440, height: 900 } } },
    {
      label: 'phone portrait', touch: true,
      options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    }
  ];
  for (const device of devices) {
    console.log(`${device.label} quadrant`);
    const ctx = await browser.newContext(device.options);
    await ctx.route('https://eaip.lvnl.nl/**', (r) => r.abort());
    await ctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
    const page = await ctx.newPage();
    page.on('console', m => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(`${device.label} ${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', e => errors.push(`${device.label} pageerror: ${e.message}`));
    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    const io = await makeInput(page, ctx, device.touch);
    await runQuadrantFlow(page, io, device.label, fail);
    await ctx.close();
  }
  await browser.close();
  console.log('errors:', errors);
  if (errors.length) process.exit(1);
  console.log('quadrant behavior ok');
})().catch((err) => { console.error(err); process.exit(1); });
