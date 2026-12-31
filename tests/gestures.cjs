/* Real-browser gesture regression: EFIS minimums speed/precision, horizontal
 * pointer and wheel input on every cockpit knob/switch/lever, axis locking,
 * click suppression, touch safeguards and guided-mode verification.
 * Run: node tests/gestures.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const mod = (n, m) => ((n % m) + m) % m;

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const snap = () => p.evaluate(() => window.__trainerSnapshot());
  const val = async (sel) => Number(await p.locator(sel).getAttribute('aria-valuenow'));
  const wait = (ms) => p.waitForTimeout(ms);
  const box = async (sel) => {
    const b = await p.locator(sel).boundingBox();
    if (!b) throw new Error('No box for ' + sel);
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  async function drag(sel, dx, dy, steps = 8) {
    const c = await box(sel);
    await p.mouse.move(c.x, c.y);
    await p.mouse.down();
    await p.mouse.move(c.x + dx, c.y + dy, { steps });
    await p.mouse.up();
    await wait(25);
  }
  async function wheel(sel, dx, dy) {
    const c = await box(sel);
    await p.mouse.move(c.x, c.y);
    await p.mouse.wheel(dx, dy);
    await wait(25);
  }

  await p.goto(URL, { waitUntil: 'networkidle' });
  await wait(180);

  // 1. Guided mode: a horizontal drag preselects QNH under STD; pushing the
  // knob switches to QNH and verifies the focused checklist item.
  let s = await snap();
  if (s.guided.mode !== 'guided') fail('Initial mode is not guided: ' + s.guided.mode);
  await drag('#baroCaptKnob', -40, 0, 10);
  s = await snap();
  if (!s.state.baro.captStd || s.state.baro.capt !== 1013 || s.state.baro.prevCapt !== 1003) {
    fail('Horizontal BARO drag did not preselect 1003 while STD: ' + JSON.stringify(s.state.baro));
  }
  if (s.guided.done.baro) fail('Guided BARO item verified before pushing the knob to QNH');
  if ((await p.locator('#baroCapt').textContent()).trim() !== 'STD' ||
      (await p.locator('#pfdQnh').textContent()).trim() !== 'STD' ||
      (await p.locator('#pfdQnhPreselect').textContent()).trim() !== '1003') {
    fail('Preselected QNH not shown in the PFD window below STD');
  }
  await drag('#baroCaptKnob', 40, 0, 10);
  await p.locator('#baroCaptKnob').click();
  await wait(25);
  s = await snap();
  if (s.state.baro.capt !== 1008 || s.state.baro.captStd) fail('Pushing BARO after preselect did not set 1008 QNH: ' + JSON.stringify(s.state.baro));
  if (!s.guided.done.baro) fail('Guided BARO item not verified after switching to QNH: ' + JSON.stringify(s.guided));
  if (await p.locator('#pfdQnhPreselect').isVisible()) fail('Preselected QNH window stayed visible after switching to QNH');

  // 2. EFIS minimums: progressive drag, 10 ft step precision, coarse wheel and Alt+wheel fine.
  await p.locator('#minsBaroBtn').click();
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('Home');
  if ((await val('#minsKnob')) !== 0) fail('MINS Home did not reach 0');
  await wheel('#minsKnob', 0, -100);
  let mv = await val('#minsKnob');
  if (mv !== 100) fail('MINS coarse mouse wheel notch wrong (expected 100, got ' + mv + ')');
  await wheel('#minsKnob', 100, 0);
  if ((await val('#minsKnob')) !== 200) fail('MINS coarse horizontal wheel notch wrong');
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('Home');
  for (let i = 0; i < 10; i++) await p.keyboard.press('PageUp');
  if ((await val('#minsKnob')) !== 1000) fail('MINS PageUp did not reach 1000');
  await p.keyboard.press('ArrowUp');
  if ((await val('#minsKnob')) !== 1010) fail('MINS keyboard 10 ft step changed');
  await p.keyboard.press('ArrowDown');
  if ((await val('#minsKnob')) !== 1000) fail('MINS keyboard did not return to 1000');
  await drag('#minsKnob', -20, 0, 6);
  if ((await val('#minsKnob')) !== 980) fail('MINS initial fine drag did not reach 980: ' + (await val('#minsKnob')));
  await drag('#minsKnob', 20, 0, 6);
  if ((await val('#minsKnob')) !== 1000) fail('MINS fine drag did not return to 1000');
  await drag('#minsKnob', -150, 0, 16);
  mv = await val('#minsKnob');
  if (mv !== 250) fail('MINS progressive 150 px drag should move about 750 ft to 250: ' + mv);
  await drag('#minsKnob', -4, 0, 4);
  mv = await val('#minsKnob');
  if (mv !== 250) fail('MINS short fine drag should stay on 10 ft step: ' + mv);
  await drag('#minsKnob', -6, 0, 4);
  mv = await val('#minsKnob');
  if (mv !== 240) fail('MINS 10 ft fine drag step failed: ' + mv);
  if ((await p.locator('#minsReadout').textContent()) !== '240') fail('MINS readout not 240');
  await p.keyboard.down('Alt');
  await wheel('#minsKnob', 0, -100);
  await p.keyboard.up('Alt');
  if ((await val('#minsKnob')) !== 250) fail('MINS Alt+wheel fine +10 failed: ' + (await val('#minsKnob')));
  await p.keyboard.down('Alt');
  await wheel('#minsKnob', -100, 0);
  await p.keyboard.up('Alt');
  if ((await val('#minsKnob')) !== 240) fail('MINS Alt+horizontal wheel fine -10 failed: ' + (await val('#minsKnob')));
  await wheel('#minsKnob', 0, -100);
  if ((await val('#minsKnob')) !== 340) fail('MINS normal coarse wheel +100 failed: ' + (await val('#minsKnob')));
  await wheel('#minsKnob', 0, -1);
  if ((await val('#minsKnob')) !== 350) fail('MINS small normal wheel event not coarse: ' + (await val('#minsKnob')));

  await p.locator('#minsRadioBtn').click();
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('Home');
  if ((await val('#minsKnob')) !== 0) fail('RADIO MINS Home did not reach 0');
  await p.keyboard.down('Alt');
  await wheel('#minsKnob', 200, 0);
  await p.keyboard.up('Alt');
  if ((await val('#minsKnob')) !== 10) fail('RA Alt+wheel precision should be 10 ft: ' + (await val('#minsKnob')));
  await p.keyboard.down('Alt');
  await wheel('#minsKnob', 0, 100);
  await p.keyboard.up('Alt');
  if ((await val('#minsKnob')) !== 0) fail('RA Alt+wheel -10 ft failed');
  await wheel('#minsKnob', 100, 0);
  await wheel('#minsKnob', 100, 0);
  if ((await val('#minsKnob')) !== 200) fail('RA coarse horizontal wheel exact 200 failed');

  // 3. All knobs: horizontal drag/wheel right increases, left decreases; vertical preserved.
  await p.reload({ waitUntil: 'networkidle' });
  await wait(160);
  await p.locator('#pauseBtn').click();
  const knobs = [
    { sel: '#baroCaptKnob', dx: 16, v: 16 },
    { sel: '#navCrsKnob', dx: 20, v: 20 },
    { sel: '#mcpSpdKnob', dx: 20, v: 20 },
    { sel: '#mcpHdgKnob', dx: 20, v: 20 },
    { sel: '#mcpAltKnob', dx: 25, v: 25 },
    { sel: '#mcpVsKnob', dx: 20, v: 20 },
    { sel: '#abKnob', dx: 34, v: 34, home: true },
    { sel: '#xpdrKnob', dx: 30, v: 30, home: true },
    { sel: '#minsKnob', dx: 10, v: 10 },
    { sel: '#rangeKnob', dx: 24, v: 24, home: true }
  ];
  for (const k of knobs) {
    if (k.home) {
      await p.locator(k.sel).focus();
      await p.keyboard.press('Home');
      await wait(20);
    }
    const before = await val(k.sel);
    await drag(k.sel, k.dx, 0, 6);
    const right = await val(k.sel);
    if (!(right > before)) fail(`${k.sel} horizontal drag right did not increase: ${before} -> ${right}`);
    await drag(k.sel, -k.dx, 0, 6);
    const back = await val(k.sel);
    if (back !== before) fail(`${k.sel} horizontal drag left did not restore: ${before} -> ${right} -> ${back}`);
    await drag(k.sel, 0, -k.v, 6);
    const up = await val(k.sel);
    if (!(up > before)) fail(`${k.sel} vertical drag up did not increase: ${before} -> ${up}`);
    await drag(k.sel, 0, k.v, 6);
    if ((await val(k.sel)) !== before) fail(`${k.sel} vertical drag down did not restore: ${before}`);
    await wheel(k.sel, 120, 0);
    const wr = await val(k.sel);
    if (!(wr > before)) fail(`${k.sel} horizontal wheel right did not increase: ${before} -> ${wr}`);
    await wheel(k.sel, -120, 0);
    if ((await val(k.sel)) !== before) fail(`${k.sel} horizontal wheel left did not restore: ${before} -> ${wr}`);
  }

  // Diagonal drag/wheel must step once, not once per axis.
  const diagBefore = await val('#mcpHdgKnob');
  await drag('#mcpHdgKnob', 20, -20, 6);
  const diagAfter = await val('#mcpHdgKnob');
  if (mod(diagAfter - diagBefore, 360) !== 10) fail('Diagonal knob drag double-stepped: ' + diagBefore + ' -> ' + diagAfter);
  await p.locator('#mcpHdgKnob').focus();
  await p.keyboard.press('ArrowLeft');
  const wheelBefore = await val('#mcpHdgKnob');
  await wheel('#mcpHdgKnob', 100, -100);
  const wheelAfter = await val('#mcpHdgKnob');
  if (mod(wheelAfter - wheelBefore, 360) !== 1) fail('Diagonal knob wheel double-stepped: ' + wheelBefore + ' -> ' + wheelAfter);
  await p.keyboard.press('ArrowLeft');

  // 4. Switches: start selectors, lights, and A/T switch.
  for (const eng of ['eng1', 'eng2']) {
    const sel = `.start-switch[data-start="${eng}"]`;
    await p.locator(sel).focus();
    await p.keyboard.press('Home'); // CONT (index 2)
    const before = await val(sel);
    await drag(sel, 24, 0, 8);
    const right = await val(sel);
    if (!(right > before)) fail(`${sel} horizontal drag right did not increase: ${before} -> ${right}`);
    await wait(30);
    if ((await val(sel)) !== right) fail(`${sel} synthetic click changed selection after drag`);
    await drag(sel, -24, 0, 8);
    const left = await val(sel);
    if (!(left < right)) fail(`${sel} horizontal drag left did not decrease: ${right} -> ${left}`);
    await p.keyboard.press('Home');
    await drag(sel, 0, 20, 8); // native down = higher
    const down = await val(sel);
    if (!(down > 2)) fail(`${sel} native vertical down direction lost: 2 -> ${down}`);
    await drag(sel, 0, -20, 8);
    if (!((await val(sel)) < down)) fail(`${sel} native vertical up direction lost: ${down}`);
    await p.keyboard.press('Home');
    await wheel(sel, 120, 0);
    if (!((await val(sel)) > 2)) fail(`${sel} horizontal wheel right failed`);
    await wheel(sel, -120, 0);
    if ((await val(sel)) !== 2) fail(`${sel} horizontal wheel left failed`);
    await wheel(sel, 0, 120);
    if (!((await val(sel)) > 2)) fail(`${sel} native vertical wheel direction lost`);
  }
  for (const which of ['left', 'right']) {
    const sel = `.light-switch[data-light="${which}"]`;
    if ((await p.locator(sel).getAttribute('aria-checked')) === 'true') await p.locator(sel).click();
    await drag(sel, 20, 0, 6);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'true') fail(`${sel} horizontal drag right did not turn on`);
    await wait(40);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'true') fail(`${sel} synthetic click toggled after drag`);
    await drag(sel, -20, 0, 6);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'false') fail(`${sel} horizontal drag left did not turn off`);
    await drag(sel, 0, -20, 6);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'true') fail(`${sel} vertical drag up did not turn on`);
    await drag(sel, 0, 20, 6);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'false') fail(`${sel} vertical drag down did not turn off`);
    await wheel(sel, 100, 0);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'true') fail(`${sel} horizontal wheel right did not turn on`);
    await wheel(sel, -100, 0);
    if ((await p.locator(sel).getAttribute('aria-checked')) !== 'false') fail(`${sel} horizontal wheel left did not turn off`);
  }
  s = await snap();
  if (!s.state.mcp.at) fail('A/T should start armed for switch check');
  await drag('#mcpAt', -20, 0, 6);
  if ((await snap()).state.mcp.at) fail('A/T horizontal drag left did not turn off');
  await wait(40);
  if ((await snap()).state.mcp.at) fail('A/T synthetic click toggled after drag');
  await drag('#mcpAt', 20, 0, 6);
  if (!(await snap()).state.mcp.at) fail('A/T horizontal drag right did not turn on');
  await wheel('#mcpAt', -100, 0);
  if ((await snap()).state.mcp.at) fail('A/T horizontal wheel left did not turn off');
  await wheel('#mcpAt', 100, 0);
  if (!(await snap()).state.mcp.at) fail('A/T horizontal wheel right did not turn on');
  await wheel('#mcpAt', 0, 100);
  if ((await snap()).state.mcp.at) fail('A/T vertical wheel down did not turn off');
  await wheel('#mcpAt', 0, -100);
  if (!(await snap()).state.mcp.at) fail('A/T vertical wheel up did not turn on');

  // 5. Levers: speed brake horizontal + native vertical, flap horizontal, gear in air.
  await drag('#sbHandle', 40, 0, 8);
  s = await snap();
  if (s.state.speedbrake !== 'ARMED') fail('Speed brake horizontal drag right did not reach ARMED: ' + s.state.speedbrake);
  await wait(220);
  if ((await snap()).state.speedbrake !== 'ARMED') fail('Speed brake synthetic click changed ARMED after drag');
  await drag('#sbHandle', -40, 0, 8);
  if ((await snap()).state.speedbrake !== 'OFF') fail('Speed brake horizontal drag left did not return OFF');
  await wait(220);
  await wheel('#sbHandle', 100, 0);
  if ((await snap()).state.speedbrake !== 'ARMED') fail('Speed brake horizontal wheel right failed');
  await wait(220);
  await wheel('#sbHandle', -100, 0);
  if ((await snap()).state.speedbrake !== 'OFF') fail('Speed brake horizontal wheel left failed');
  await wait(220);
  // Native vertical direction: drag down to ARMED, then up to OFF.
  const sbOff = await box('#sbDownLabel'), sbArmed = await box('#sbArmedLabel');
  let sbHandle = await box('#sbHandle');
  await p.mouse.move(sbHandle.x, sbHandle.y);
  await p.mouse.down();
  await p.mouse.move(sbHandle.x, sbArmed.y, { steps: 8 });
  await p.mouse.up();
  await wait(40);
  if ((await snap()).state.speedbrake !== 'ARMED') fail('Speed brake native vertical drag down failed');
  await wait(220);
  sbHandle = await box('#sbHandle');
  await p.mouse.move(sbHandle.x, sbHandle.y);
  await p.mouse.down();
  await p.mouse.move(sbHandle.x, sbOff.y, { steps: 8 });
  await p.mouse.up();
  await wait(40);
  if ((await snap()).state.speedbrake !== 'OFF') fail('Speed brake native vertical drag up failed');

  const flapIdx = async () => (await snap()).state.flaps;
  const flap20 = await box('.flap-detent[data-flap="10"]');
  let fh = await box('#flapHandle');
  await p.mouse.move(fh.x, fh.y);
  await p.mouse.down();
  await p.mouse.move(flap20.x, flap20.y, { steps: 8 });
  await p.mouse.up();
  await wait(250);
  if ((await flapIdx()) !== 10) fail('Flap horizontal drag right did not reach 10: ' + (await flapIdx()));
  const flap5 = await box('.flap-detent[data-flap="5"]');
  fh = await box('#flapHandle');
  await p.mouse.move(fh.x, fh.y);
  await p.mouse.down();
  await p.mouse.move(flap5.x, flap5.y, { steps: 8 });
  await p.mouse.up();
  await wait(250);
  if ((await flapIdx()) !== 5) fail('Flap horizontal drag left did not return 5: ' + (await flapIdx()));
  await wheel('#flapHandle', 100, 0);
  if ((await flapIdx()) <= 5) fail('Flap horizontal wheel right did not extend: ' + (await flapIdx()));
  await wait(220);
  await wheel('#flapHandle', -100, 0);
  if ((await flapIdx()) !== 5) fail('Flap horizontal wheel left did not retract: ' + (await flapIdx()));

  // Enter the air so gear can move both directions; pause to keep state deterministic.
  await p.locator('#shortFinalBtn').click();
  await wait(180);
  await p.locator('#pauseBtn').click();
  await wait(80);
  let g = (await snap()).state.gear;
  if (g.handle !== 'down') fail('Short-final gear not down for lever test: ' + g.handle);
  await drag('#gearHandle', -30, 0, 8);
  g = (await snap()).state.gear;
  if (g.handle !== 'up') fail('Gear horizontal drag left did not raise handle: ' + g.handle);
  await wait(320);
  await drag('#gearHandle', 30, 0, 8);
  g = (await snap()).state.gear;
  if (g.handle !== 'down') fail('Gear horizontal drag right did not lower handle: ' + g.handle);
  await wait(50);
  if ((await snap()).state.gear.handle !== 'down') fail('Gear synthetic click toggled after drag');
  await wait(260);
  await wheel('#gearHandle', -100, 0);
  if ((await snap()).state.gear.handle !== 'up') fail('Gear horizontal wheel left did not raise handle');
  await wait(260);
  await wheel('#gearHandle', 100, 0);
  if ((await snap()).state.gear.handle !== 'down') fail('Gear horizontal wheel right did not lower handle');
  await wait(260);
  await wheel('#gearHandle', 0, -100);
  if ((await snap()).state.gear.handle !== 'up') fail('Gear vertical wheel up did not raise handle');
  await wait(260);
  await wheel('#gearHandle', 0, 100);
  if ((await snap()).state.gear.handle !== 'down') fail('Gear vertical wheel down did not lower handle');
  // Native vertical direction: up raises, down lowers.
  await wait(320);
  await drag('#gearHandle', 0, -30, 8);
  if ((await snap()).state.gear.handle !== 'up') fail('Gear native vertical drag up failed');
  await wait(320);
  await drag('#gearHandle', 0, 30, 8);
  if ((await snap()).state.gear.handle !== 'down') fail('Gear native vertical drag down failed');

  await ctx.close();

  // 6. Touch context: real CDP touch swipes, long-press safety, no callouts/selection,
  //    no synthetic clicks, and text outside controls remains selectable/context-menuable.
  const mctx = await browser.newContext({
    viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2
  });
  const mp = await mctx.newPage();
  mp.on('console', (m) => { if (m.type() === 'error') errors.push('mobile console: ' + m.text()); });
  mp.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
  await mp.goto(URL, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(180);
  const msnap = () => mp.evaluate(() => window.__trainerSnapshot());
  const mval = async (sel) => Number(await mp.locator(sel).getAttribute('aria-valuenow'));
  const cdp = await mctx.newCDPSession(mp);
  async function touchDrag(sel, dx, dy, steps = 8) {
    const b = await mp.locator(sel).boundingBox();
    if (!b) throw new Error('No touch box for ' + sel);
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: x + dx * i / steps, y: y + dy * i / steps, id: 1 }]
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await mp.waitForTimeout(40);
  }
  async function touchLongPress(sel, ms = 700) {
    const b = await mp.locator(sel).boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    await mp.waitForTimeout(ms);
    const selected = await mp.evaluate(() => String(getSelection() || ''));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await mp.waitForTimeout(50);
    return selected;
  }

  const styles = await mp.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel), cs = getComputedStyle(el);
      return {
        touchAction: cs.touchAction,
        userSelect: cs.userSelect || cs.webkitUserSelect,
        webkitUserSelect: cs.webkitUserSelect
      };
    };
    const outside = document.querySelector('#sideSub') || document.querySelector('#captionText');
    const outsideCs = getComputedStyle(outside);
    const controlContext = (() => {
      const el = document.querySelector('#baroCaptKnob');
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    })();
    const selectOnControl = (() => {
      const el = document.querySelector('#baroCaptKnob');
      const ev = new Event('selectstart', { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    })();
    const outsideContext = (() => {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      outside.dispatchEvent(ev);
      return ev.defaultPrevented;
    })();
    const outsideSelect = (() => {
      const ev = new Event('selectstart', { bubbles: true, cancelable: true });
      outside.dispatchEvent(ev);
      return ev.defaultPrevented;
    })();
    return {
      controls: {
        knob: pick('#baroCaptKnob'), switch: pick('.light-switch[data-light="left"]'),
        switchLabel: pick('.light-switch[data-light="left"] .tog-label'),
        switchName: pick('.light-switch[data-light="left"] .tog-name'),
        start: pick('.start-switch[data-start="eng1"]'),
        startLabel: pick('.start-switch[data-start="eng1"] .start-tick'),
        startName: pick('.start-switch[data-start="eng1"] .start-name'),
        lever: pick('#sbHandle'), flap: pick('#flapHandle'),
        at: pick('#mcpAt'), atLabel: pick('#mcpAtText')
      },
      outside: {
        userSelect: outsideCs.userSelect || outsideCs.webkitUserSelect,
        webkitUserSelect: outsideCs.webkitUserSelect,
        controlContext, selectOnControl, outsideContext, outsideSelect
      }
    };
  });
  const cssSource = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  if (!/\.cockpit-canvas button \*[\s\S]*?-webkit-touch-callout:\s*none/.test(cssSource)) fail('Scoped CSS missing -webkit-touch-callout: none for nested control labels');
  if (!/\.cockpit-canvas \.toggle-switch \*[\s\S]*?touch-action:\s*none/.test(cssSource)) fail('Scoped CSS missing touch-action: none for nested gesture labels');
  for (const [name, st] of Object.entries(styles.controls)) {
    if (st.touchAction !== 'none') fail(`Touch ${name} touch-action not none: ${st.touchAction}`);
    if (st.userSelect !== 'none' && st.webkitUserSelect !== 'none') fail(`Touch ${name} user-select not none: ${JSON.stringify(st)}`);
  }
  if (styles.outside.userSelect === 'none' || styles.outside.webkitUserSelect === 'none') fail('Text outside controls blocked selection: ' + JSON.stringify(styles.outside));
  if (!styles.outside.controlContext || !styles.outside.selectOnControl) fail('Control contextmenu/selectstart not prevented');
  if (styles.outside.outsideContext || styles.outside.outsideSelect) fail('Text outside controls blocked contextmenu/selectstart');

  // Long press on a knob must not select text; no callout/selection.
  const longSel = await touchLongPress('#baroCaptKnob', 700);
  if (longSel) fail('Long press selected text on knob: ' + longSel);

  // Touch drag knob, horizontal increase + diagonal single-step.
  const mhBefore = await mval('#mcpHdgKnob');
  await touchDrag('#mcpHdgKnob', 30, 0, 8);
  const mhAfter = await mval('#mcpHdgKnob');
  if (mod(mhAfter - mhBefore, 360) !== 15) fail('Touch horizontal knob drag wrong: ' + mhBefore + ' -> ' + mhAfter);
  await touchDrag('#mcpHdgKnob', -30, 0, 8);
  if ((await mval('#mcpHdgKnob')) !== mhBefore) fail('Touch horizontal knob drag left did not restore');
  await touchDrag('#mcpHdgKnob', 30, 30, 8);
  const mhDiag = await mval('#mcpHdgKnob');
  if (mod(mhDiag - mhBefore, 360) !== 15) fail('Touch diagonal knob drag double-stepped: ' + mhBefore + ' -> ' + mhDiag);
  await touchDrag('#mcpHdgKnob', -30, -30, 8);

  // Touch MINS on phone: a short progressive drag plus 10 ft fine steps.
  await mp.locator('#minsBaroBtn').click();
  await touchDrag('#minsKnob', -150, 0, 16);
  let ms = await msnap();
  if (ms.state.efis.minsMode !== 'BARO' || ms.state.efis.minsBaro !== 250 || !ms.state.efis.minsActive) {
    fail('Phone short progressive MINS drag did not move ~750 ft to 250: ' + JSON.stringify(ms.state.efis));
  }
  await touchDrag('#minsKnob', -4, 0, 4);
  ms = await msnap();
  if (ms.state.efis.minsBaro !== 250) fail('Phone fine drag moved below 10 ft step: ' + JSON.stringify(ms.state.efis));
  await touchDrag('#minsKnob', -20, 0, 8);
  ms = await msnap();
  if (ms.state.efis.minsBaro !== 230) fail('Phone fine drag after coarse drag did not reach 230: ' + JSON.stringify(ms.state.efis));
  if ((await mp.locator('#minsReadout').textContent()) !== '230') fail('Phone MINS readout not 230');

  // Touch light switch: on, then remain on after synthetic click delay.
  const lightSel = '.light-switch[data-light="left"]';
  if ((await mp.locator(lightSel).getAttribute('aria-checked')) === 'true') await mp.locator(lightSel).tap();
  await touchDrag(lightSel, 26, 0, 6);
  if ((await mp.locator(lightSel).getAttribute('aria-checked')) !== 'true') fail('Touch light switch swipe right did not turn on');
  await mp.waitForTimeout(450);
  if ((await mp.locator(lightSel).getAttribute('aria-checked')) !== 'true') fail('Touch synthetic click toggled light after drag');
  await touchDrag(lightSel, -26, 0, 6);
  if ((await mp.locator(lightSel).getAttribute('aria-checked')) !== 'false') fail('Touch light switch swipe left did not turn off');

  // Touch start switch horizontal.
  const startSel = '.start-switch[data-start="eng1"]';
  await mp.locator(startSel).focus();
  await mp.keyboard.press('Home'); // CONT
  const stBefore = await mval(startSel);
  await touchDrag(startSel, 24, 0, 8);
  const stAfter = await mval(startSel);
  if (!(stAfter > stBefore)) fail('Touch start switch swipe right did not increase');
  await mp.waitForTimeout(450);
  if ((await mval(startSel)) !== stAfter) fail('Touch synthetic click changed start switch after drag');

  // Touch speed brake lever: ARMED and stays ARMED (synthetic click would toggle OFF).
  await touchDrag('#sbHandle', 30, 0, 8);
  ms = await msnap();
  if (ms.state.speedbrake !== 'ARMED') fail('Touch speed brake swipe right did not reach ARMED: ' + ms.state.speedbrake);
  await mp.waitForTimeout(450);
  if ((await msnap()).state.speedbrake !== 'ARMED') fail('Touch synthetic click toggled speed brake after drag');
  await touchDrag('#sbHandle', -30, 0, 8);
  if ((await msnap()).state.speedbrake !== 'OFF') fail('Touch speed brake swipe left did not return OFF');

  // Touch flap lever: drag to next detent via real touch coordinates.
  const flapTarget = await mp.locator('.flap-detent[data-flap="10"]').boundingBox();
  const fhBox = await mp.locator('#flapHandle').boundingBox();
  if (!flapTarget || !fhBox) fail('Missing mobile flap geometry');
  else {
    const fx = fhBox.x + fhBox.width / 2, fy = fhBox.y + fhBox.height / 2;
    const tx = flapTarget.x + flapTarget.width / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fx, y: fy, id: 1 }] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: fx + (tx - fx) * i / 8, y: fy, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await mp.waitForTimeout(200);
    if ((await msnap()).state.flaps !== 10) fail('Touch flap swipe right did not reach 10: ' + (await msnap()).state.flaps);
  }

  // Outside text can still be selected with a DOM range (not blocked by legend CSS).
  const outsideSelection = await mp.evaluate(() => {
    const el = document.querySelector('#sideSub') || document.querySelector('#captionText');
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return sel.toString().trim().length;
  });
  if (!outsideSelection) fail('Outside text selection is empty');

  await mctx.close();
  await browser.close();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('gesture behavior ok');
})().catch((err) => { console.error(err); process.exit(1); });
