/* Focused IFR instrument/control regression for the compact 737 MAX trainer.
 * Run: node tests/ifr.cjs (defaults to ../index.html via pathToFileURL)
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const txt = async (p, s) => (await p.locator(s).first().textContent() || '').replace(/\s+/g, ' ').trim();
const attr = async (p, s, a) => await p.locator(s).first().getAttribute(a);
async function waitFor(p, fn, timeout = 15000, interval = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await p.waitForTimeout(interval);
  }
  return false;
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    let vt = 1000;
    window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    window.__clickPlays = 0;
    const bstart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!this.loop && /Object\.click/.test((new Error()).stack || '')) window.__clickPlays++;
      return bstart.apply(this, args);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (/click\.wav/i.test(this.src || '')) window.__clickPlays++;
      return play.apply(this, args);
    };
  });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(100);
  const LAPSE_C_PER_FT = 0.0019812;
  const satForSnap = (snap) => {
    const surface = snap.scenario.weather.tempC ?? 15;
    if (snap.sim.onGround || snap.sim.phase !== 'air') return surface;
    return surface - LAPSE_C_PER_FT * Math.max(0, (snap.sim.alt ?? 74) - 74);
  };
  const expectedTat = (snap) => {
    const sat = satForSnap(snap);
    if (snap.sim.onGround || snap.sim.phase !== 'air') return sat;
    const satK = sat + 273.15;
    const a = 38.967 * Math.sqrt(satK);
    const mach = Math.max(0, snap.sim.tas) / a;
    return satK * (1 + 0.2 * 0.98 * mach * mach) - 273.15;
  };

  // EIS TAT is live from SAT/TAS: initial high-speed cruise shows realistic ram rise.
  const initialTat = await p.evaluate(() => ({
    snap: window.__trainerSnapshot(),
    text: document.getElementById('eisTat').textContent.trim()
  }));
  const initialTatC = Math.round(expectedTat(initialTat.snap));
  if (initialTat.text !== `${initialTatC === 0 ? 0 : initialTatC}°C`) {
    fail('Initial EIS TAT does not match SAT/TAS: ' + initialTat.text + ' expected ' + initialTatC);
  }
  const initialRise = initialTatC - satForSnap(initialTat.snap);
  if (!(initialRise >= 5 && initialRise <= 8)) fail('Initial TAT ram rise implausible at cruise speed: ' + initialRise);

  /* MINS knob audible feedback while the sim is running: keyboard, wheel and
   * drag changes click once/audibly; unchanged key presses stay silent. */
  await p.waitForTimeout(60);
  let clickBase = await p.evaluate(() => window.__clickPlays);
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('ArrowUp');
  await p.waitForTimeout(60);
  let clickNow = await p.evaluate(() => window.__clickPlays);
  if (clickNow !== clickBase + 1) fail('MINS keyboard value change did not click once: ' + clickBase + '->' + clickNow);
  if ((await txt(p, '#minsReadout')) !== '210') fail('MINS keyboard change failed during sound test');
  await p.waitForTimeout(60);
  clickBase = await p.evaluate(() => window.__clickPlays);
  await p.keyboard.press('Home');
  await p.waitForTimeout(60);
  clickNow = await p.evaluate(() => window.__clickPlays);
  if (clickNow !== clickBase + 1) fail('MINS Home value change did not click once: ' + clickBase + '->' + clickNow);
  await p.waitForTimeout(60);
  clickBase = await p.evaluate(() => window.__clickPlays);
  await p.keyboard.press('Home');
  await p.waitForTimeout(60);
  clickNow = await p.evaluate(() => window.__clickPlays);
  if (clickNow !== clickBase) fail('MINS unchanged Home produced a click: ' + clickBase + '->' + clickNow);
  await p.waitForTimeout(60);
  clickBase = await p.evaluate(() => window.__clickPlays);
  const minsBox = await p.locator('#minsKnob').boundingBox();
  await p.mouse.move(minsBox.x + minsBox.width / 2, minsBox.y + minsBox.height / 2);
  await p.mouse.wheel(0, -100);
  await p.waitForTimeout(60);
  clickNow = await p.evaluate(() => window.__clickPlays);
  if (clickNow !== clickBase + 1) fail('MINS wheel value change did not click once: ' + clickBase + '->' + clickNow);
  await p.waitForTimeout(60);
  clickBase = await p.evaluate(() => window.__clickPlays);
  await p.mouse.move(minsBox.x + minsBox.width / 2, minsBox.y + minsBox.height / 2);
  await p.mouse.down();
  await p.mouse.move(minsBox.x + minsBox.width / 2 + 20, minsBox.y + minsBox.height / 2, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(60);
  clickNow = await p.evaluate(() => window.__clickPlays);
  if (!(clickNow > clickBase)) fail('MINS drag value change did not produce audible clicks: ' + clickBase + '->' + clickNow);

  // Checklist item completion must not raise a success toast; warnings still do.
  await p.evaluate(() => { document.getElementById('toastStack').innerHTML = ''; });
  await p.locator('#abKnob').click();
  await p.locator('#abKnob').click();
  await p.locator('#abKnob').click();
  await p.waitForTimeout(40);
  const toastDone = await p.evaluate(() => ({
    done: !!window.__trainerSnapshot().guided.done.autobrake,
    toasts: Array.from(document.querySelectorAll('#toastStack .toast')).map((e) => e.textContent.trim())
  }));
  if (!toastDone.done) fail('Autobrake checklist item did not complete during toast regression');
  if (toastDone.toasts.length) fail('Checklist completion raised a toast: ' + JSON.stringify(toastDone.toasts));
  await p.locator('.ab-pos[data-ab="RTO"]').click();
  await p.waitForTimeout(40);
  const warnToast = await p.evaluate(() => Array.from(document.querySelectorAll('#toastStack .toast.warn')).map((e) => e.textContent.trim()));
  if (!warnToast.length) fail('Warning toast did not appear after RTO selection');
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(80);

  // Changing display format must neither change the AFDS mode nor leave map data in APP.
  await p.locator('#pauseBtn').click();
  if (!await p.locator('#ndAltArc').isVisible()) fail('Missing altitude prediction in closing V/S');
  await p.locator('#ndAppBtn').click();
  if (await p.locator('#ndAltArc').isVisible() || await p.locator('#ndRangeBox').isVisible()) fail('MAP data leaked into APP');
  if (await txt(p, '#fmaPitch') !== 'V/S' || await txt(p, '#fmaRoll') !== 'HDG SEL') fail('EFIS APP changed autoflight modes');
  await p.locator('#ndMapBtn').click();

  /* 1. V/S wheel: 50 fpm below 1000, 100 fpm at/above; ARIA follows. */
  await p.locator('#mcpVsKnob').focus();
  for (let i = 0; i < 90; i++) {
    if (Number(await attr(p, '#mcpVsKnob', 'aria-valuenow')) >= 950) break;
    await p.keyboard.press('ArrowUp');
  }
  if ((await attr(p, '#mcpVsKnob', 'aria-valuenow')) !== '950') fail('V/S did not reach 950: ' + await attr(p, '#mcpVsKnob', 'aria-valuenow'));
  await p.keyboard.press('ArrowUp');
  if ((await attr(p, '#mcpVsKnob', 'aria-valuenow')) !== '1000' || Number(await txt(p, '#mcpVs')) !== 1000) fail('V/S boundary 950->1000 wrong');
  await p.keyboard.press('ArrowUp');
  if ((await attr(p, '#mcpVsKnob', 'aria-valuenow')) !== '1100' || Number(await txt(p, '#mcpVs')) !== 1100) fail('V/S above 1000 step not 100');
  await p.keyboard.press('ArrowDown');
  if ((await attr(p, '#mcpVsKnob', 'aria-valuenow')) !== '1000') fail('V/S 1100->1000 wrong');
  await p.keyboard.press('ArrowDown');
  if ((await attr(p, '#mcpVsKnob', 'aria-valuenow')) !== '950') fail('V/S 1000->950 wrong');
  console.log('vs boundary ok');

  /* 1b. EIS thrust reference: CRZ before climb/GS, CLB under climb N1. */
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(80);
  const refCrz = await p.evaluate(() => ({ label: document.getElementById('eisThrustRef').textContent.trim(), ref: parseFloat(document.getElementById('n1Cmd1').textContent) }));
  if (refCrz.label !== 'CRZ' || !(refCrz.ref > 75)) fail('Initial EIS reference not CRZ/max climb: ' + JSON.stringify(refCrz));
  await p.locator('#mcpAltKnob').focus();
  for (let i = 0; i < 20; i++) await p.keyboard.press('ArrowUp');
  await p.locator('[data-mcp="lvlchg"]').click();
  await p.waitForTimeout(120);
  const refClb = await p.evaluate(() => ({ label: document.getElementById('eisThrustRef').textContent.trim(), ref: parseFloat(document.getElementById('n1Cmd1').textContent) }));
  if (refClb.label !== 'CLB' || !(refClb.ref > 75)) fail('Climb EIS reference not CLB: ' + JSON.stringify(refClb));

  /* 2. Short final paused baseline: panel, inboard, MINS, RANGE, MAP/APP. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(100);
  const base = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    const nd = document.querySelector('.nd-bezel'), du = document.querySelector('.du-bezel');
    const r1 = nd.getBoundingClientRect(), r2 = du.getBoundingClientRect();
    return {
      inSidebar: !!fp.closest('.side-panel'),
      inboard: !!document.querySelector('.inboard-bezel') && nd.parentElement === du.parentElement,
      gap: r2.left - r1.right,
      minsReadout: t('minsReadout'), pfdMins: getComputedStyle(document.getElementById('pfdMins')).display,
      marker: getComputedStyle(document.getElementById('pfdMinsMarker')).display,
      range: t('rangeReadout'), ndMode: t('ndHdgTop'), routeDisplay: getComputedStyle(document.getElementById('ndRoute')).display
    };
  });
  if (!base.inSidebar) fail('Desktop flight panel is not in the sidebar');
  if (!base.inboard || Math.abs(base.gap) > 3) fail('ND/EIS are not one aligned inboard bezel: gap=' + base.gap);
  if (base.minsReadout !== '---' || base.pfdMins !== 'none' || base.marker !== 'none') fail('MINS not blank at start');
  if (base.range !== '10' || !/^TRK /.test(base.ndMode) || base.routeDisplay === 'none') fail('MAP default wrong');
  const finalTat = await p.evaluate(() => ({
    snap: window.__trainerSnapshot(),
    text: document.getElementById('eisTat').textContent.trim()
  }));
  const finalTatC = Math.round(expectedTat(finalTat.snap));
  if (finalTat.text !== `${finalTatC === 0 ? 0 : finalTatC}°C`) fail('Short-final EIS TAT mismatch: ' + finalTat.text + ' expected ' + finalTatC);
  const finalRise = finalTatC - satForSnap(finalTat.snap);
  if (!(finalRise >= 2 && finalRise <= 4)) fail('Short-final TAT ram rise at ~150 kt not ~3C: ' + finalRise);

  /* MINS RADIO/BARO separate storage, reset and BARO tape marker. */
  await p.locator('#minsBaroBtn').click();
  await p.waitForTimeout(40);
  if ((await txt(p, '#minsReadout')) !== '1000' || !/^BARO 1000$/.test(await txt(p, '#pfdMins'))) fail('BARO mins not 1000 initially');
  if ((await attr(p, '#pfdMinsMarker', 'style') || '').includes('none')) fail('BARO minimums tape marker hidden');
  if (await attr(p, '#pfdMins', 'fill') !== '#ffb648') fail('BARO 1000 not amber below minimums');
  const radioHeight = await txt(p, '#pfdRa');
  await p.locator('#baroCaptKnob').press('End');
  if (await attr(p, '#pfdMins', 'fill') !== '#50ff46' || await txt(p, '#pfdRa') !== radioHeight) fail('BARO and radio altitude not independent');
  for (let i = 0; i < 300 && (await txt(p, '#baroCapt')) !== '1008'; i++) await p.keyboard.press('ArrowDown');
  if (await txt(p, '#baroCapt') !== '1008' || await attr(p, '#pfdMins', 'fill') !== '#ffb648') fail('Minimums did not follow QNH');
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('ArrowUp');
  if ((await txt(p, '#minsReadout')) !== '1010') fail('BARO mins adjustment failed');
  await p.locator('#minsRadioBtn').click();
  await p.waitForTimeout(30);
  if ((await txt(p, '#minsReadout')) !== '200' || !/^RADIO 200$/.test(await txt(p, '#pfdMins'))) fail('RADIO preset not 200');
  if ((await attr(p, '#pfdMinsMarker', 'style') || '').includes('none') === false) fail('BARO marker visible in RADIO mode');
  await p.locator('#minsKnob').focus();
  await p.keyboard.press('ArrowUp');
  if ((await txt(p, '#minsReadout')) !== '210') fail('RADIO mins adjustment failed');
  await p.locator('#minsBaroBtn').click();
  if ((await txt(p, '#minsReadout')) !== '1010') fail('BARO stored value lost');
  await p.locator('#minsRadioBtn').click();
  if ((await txt(p, '#minsReadout')) !== '210') fail('RADIO stored value lost');
  await p.locator('#minsKnob').click();
  await p.waitForTimeout(30);
  if ((await txt(p, '#minsReadout')) !== '200') fail('MINS push reset did not restore RADIO 200');

  /* RANGE scales and updates route projection/labels. */
  const wpt0 = await attr(p, '#ndWpt', 'transform');
  await p.locator('#rangeKnob').focus();
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(30);
  if ((await txt(p, '#rangeReadout')) !== '20' || (await txt(p, '#ndRangeStatic')) !== '20' || (await txt(p, '#ndRingOuterLabel')) !== '20' || (await txt(p, '#ndRingInnerLabel')) !== '10') fail('RANGE 20 labels wrong');
  const wpt1 = await attr(p, '#ndWpt', 'transform');
  if (wpt0 === wpt1) fail('RANGE did not reproject route');
  await p.keyboard.press('ArrowLeft');
  if ((await txt(p, '#rangeReadout')) !== '10') fail('RANGE did not return to 10');

  /* MAP/APP HSI and raw signal visibility independent of course. */
  await p.locator('#ndAppBtn').click();
  await p.waitForTimeout(40);
  const app = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const st = (id) => getComputedStyle(document.getElementById(id)).display;
    return {
      app: st('ndApp'), route: st('ndRoute'), loc: st('ndAppLocBar'), gs: st('ndAppGsPtr'), course: st('ndAppCourse'),
      ident: t('ndAppIdent'), dme: t('ndAppDme'), top: t('ndHdgTop'), courseRot: document.getElementById('ndAppCourse').getAttribute('transform')
    };
  });
  if (app.app === 'none' || app.route !== 'none' || app.loc === 'none' || app.gs === 'none' || app.course === 'none') fail('APP HSI visibility wrong');
  if (!/EHO 109.75/.test(app.ident) || !/^DME \d/.test(app.dme) || !/^HDG /.test(app.top) || !/rotate\(/.test(app.courseRot)) fail('APP HSI data missing');
  await p.locator('#navXfer').click();
  await p.waitForTimeout(60);
  if ((await attr(p, '#ndAppLocBar', 'style') || '').includes('none') === false) fail('APP raw LOC shown untuned');
  if ((await attr(p, '#ndAppGsPtr', 'style') || '').includes('none') === false) fail('APP raw G/S shown untuned');
  if ((await txt(p, '#ndAppIdent')) !== 'ILS ---' || (await txt(p, '#ndAppDme')) !== 'DME ---') fail('APP untuned not blank');
  if ((await attr(p, '#pfdIlsScale', 'style') || '').includes('none') === false) fail('PFD ILS scales shown untuned');
  if ((await txt(p, '#fmaPitch')) === 'G/S') fail('Stale G/S mode remained after NAV retune');
  await p.locator('#navXfer').click();
  await p.waitForTimeout(60);
  if ((await txt(p, '#ndAppIdent')) !== 'EHO 109.75') fail('APP signal did not return after retune');

  /* Reset short final for fresh dual approach state. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(60);

  /* Raw PFD deviations with frequency only, independent of selected CRS. */
  await p.locator('#navCrsKnob').focus();
  for (let i = 0; i < 32; i++) await p.keyboard.press('ArrowLeft'); // 212 -> 180
  await p.waitForTimeout(60);
  if ((await attr(p, '#pfdIlsScale', 'style') || '').includes('none')) fail('Raw PFD ILS hidden when CRS mismatched');
  if (!/EHO 109.75/.test(await txt(p, '#pfdIlsId'))) fail('Raw PFD ident missing with mismatched CRS');
  if ((await txt(p, '#fmaRoll')) !== 'VOR/LOC' || (await txt(p, '#fmaPitch')) !== 'G/S') fail('Course mismatch dropped captured LOC/G/S');
  // Retune away then back to verify APP can arm with a tuned receiver even
  // when the course selector differs from the approach course.
  await p.locator('#navXfer').click();
  await p.waitForTimeout(30);
  await p.locator('#navXfer').click();
  await p.waitForTimeout(30);
  await p.locator('[data-mcp="app"]').click();
  await p.waitForTimeout(40);
  if (!(await attr(p, '[data-mcp="app"]', 'class') || '').includes('lit')) fail('APP did not arm with mismatched course and tuned NAV');
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(60);

  /* Autobrake amber DISARM lamp and FD switch. */
  if ((await attr(p, '#abLamp', 'class') || '').includes('on')) fail('AUTO BRAKE DISARM lit while autobrake 3');
  await p.locator('.ab-pos[data-ab="OFF"]').click();
  await p.waitForTimeout(30);
  if ((await attr(p, '#abLamp', 'class') || '').includes('on')) fail('Normal OFF selection triggered a false disarm warning');
  await p.locator('.ab-pos[data-ab="3"]').click();
  if ((await attr(p, '#abLamp', 'class') || '').includes('on')) fail('AUTO BRAKE DISARM stayed lit when armed');
  const bars0 = await p.evaluate(() => getComputedStyle(document.getElementById('fdPitchBar')).display);
  await p.locator('[data-mcp="fd"]').click();
  await p.waitForTimeout(30);
  const barsOff = await p.evaluate(() => ({ pitch: getComputedStyle(document.getElementById('fdPitchBar')).display, roll: getComputedStyle(document.getElementById('fdRollBar')).display, ap: document.getElementById('fmaAp').textContent.trim() }));
  if (bars0 === 'none' || barsOff.pitch !== 'none' || barsOff.roll !== 'none' || barsOff.ap !== 'LAND 3') fail('FD switch did not hide bars independently of A/P status');
  await p.locator('[data-mcp="fd"]').click();

  /* EIS N1 reference: G/A limit 95 is stable with and without A/T after G/S capture. */
  const eis0 = await p.evaluate(() => ({ ref: document.getElementById('n1Cmd1').textContent.trim(), label: document.getElementById('eisThrustRef').textContent.trim(), bug: document.getElementById('eng1Bug').getAttribute('d') }));
  if (eis0.ref !== '95.0' || eis0.label !== 'G/A') fail('EIS G/A reference not 95 after G/S capture: ' + JSON.stringify(eis0));
  await p.locator('#mcpAt').click();
  await p.waitForTimeout(60);
  const eis1 = await p.evaluate(() => ({ ref: document.getElementById('n1Cmd1').textContent.trim(), label: document.getElementById('eisThrustRef').textContent.trim(), bug: document.getElementById('eng1Bug').getAttribute('d') }));
  if (eis1.ref !== '95.0' || eis1.label !== 'G/A' || eis1.bug !== eis0.bug) fail('EIS G/A changed with A/T or thrust: ' + JSON.stringify([eis0, eis1]));
  await p.locator('#mcpAt').click();

  /* Zoom live PFD, ND and EIS; Escape/tap closes. */
  await p.locator('.pfd-bezel').click();
  await p.waitForTimeout(50);
  if ((await attr(p, '#displayZoom', 'hidden')) !== null && (await p.locator('#displayZoom').isHidden())) fail('PFD zoom did not open');
  if (!(await p.evaluate(() => !!document.querySelector('#displayZoom #pfdSvg')))) fail('PFD zoom is not the live PFD');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(40);
  if (!(await p.locator('#displayZoom').isHidden()) || !(await p.evaluate(() => !!document.querySelector('.main-panel .pfd-bezel #pfdSvg')))) fail('PFD zoom did not close/restore');
  await p.locator('.nd-bezel').click();
  await p.waitForTimeout(40);
  if (!(await p.evaluate(() => !!document.querySelector('#displayZoom #ndSvg')))) fail('ND zoom missing live ND');
  await p.locator('#displayZoom #ndSvg').click();
  await p.waitForTimeout(40);
  if (!(await p.locator('#displayZoom').isHidden())) fail('ND tap-again did not close zoom');
  await p.locator('.du-bezel').focus();
  await p.keyboard.press('Enter');
  await p.waitForTimeout(40);
  if (!(await p.evaluate(() => !!document.querySelector('#displayZoom #duSvg')))) fail('EIS keyboard zoom failed');
  await p.keyboard.press('Escape');

  /* 3. MINS crossing, amber alert, acknowledge reset; then capture flight. */
  await p.locator('#minsRadioBtn').click(); // RADIO 200 active; still paused near RA 670
  await p.locator('#pauseBtn').click(); // resume
  const crossed = await waitFor(p, async () => (await attr(p, '#pfdMins', 'fill')) === '#ffb648', 12000, 20);
  if (!crossed) fail('Minimums did not turn amber when RA crossed 200');
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(60);
  await p.locator('#minsKnob').click(); // acknowledge
  await p.waitForTimeout(40);
  if ((await attr(p, '#pfdMins', 'fill')) === '#ffb648' || (await txt(p, '#pfdMins')) !== 'RADIO 200') fail('Minimums acknowledge behavior wrong');
  await p.locator('#pauseBtn').click();
  const rolling = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'rollout');
  if (!rolling) fail('Did not reach autobrake rollout');
  await p.locator('#sbDownLabel').click();
  if (!(await p.locator('#abLamp').evaluate(el => el.classList.contains('on')))) fail('Speed brake retraction did not disarm autobraking');
  await p.locator('.ab-pos[data-ab="OFF"]').click();
  if (await p.locator('#abLamp').evaluate(el => el.classList.contains('on'))) fail('OFF did not clear the disarm warning');
  await p.locator('.ab-pos[data-ab="3"]').click();
  const landed = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'stopped', 120000, 20);
  if (!landed) fail('Short final did not reach stopped for ground EIS check');
  const groundRef = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    return {
      ref: document.getElementById('n1Cmd1').textContent.trim(),
      label: document.getElementById('eisThrustRef').textContent.trim(),
      hidden: document.getElementById('eng1Bug').style.display,
      tat: document.getElementById('eisTat').textContent.trim(),
      sat: s.scenario.weather.tempC ?? 15,
      onGround: s.sim.onGround,
      vsdHidden: getComputedStyle(document.getElementById('ndVsd')).display === 'none'
    };
  });
  if (groundRef.ref !== '' || groundRef.label !== '' || groundRef.hidden !== 'none') fail('EIS reference not blank on ground: ' + JSON.stringify(groundRef));
  if (!groundRef.onGround || groundRef.tat !== `${groundRef.sat}°C`) fail('Ground EIS TAT not equal OAT/SAT: ' + JSON.stringify(groundRef));
  if (!groundRef.vsdHidden) fail('VSD visible on ground');

  /* LNAV/APP capture from the original EH594 start. */
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(100);
  await p.locator('#navXfer').click();
  await p.locator('#navCrsKnob').focus();
  for (let i = 0; i < 132; i++) await p.keyboard.press('ArrowRight');
  await p.locator('#mcpAltKnob').focus();
  for (let i = 0; i < 20; i++) await p.keyboard.press('ArrowDown');
  await p.locator('[data-mcp="lnav"]').click();
  await p.locator('[data-mcp="app"]').click();
  const captured = await waitFor(p, async () => (await txt(p, '#fmaPitch')) === 'G/S' && (await txt(p, '#fmaRoll')) === 'VOR/LOC', 20000, 20);
  if (!captured) fail('Normal LNAV/APP capture failed');
  const fmaCap = await p.evaluate(() => ({ roll: document.getElementById('fmaRoll').textContent.trim(), pitch: document.getElementById('fmaPitch').textContent.trim(), loc: getComputedStyle(document.getElementById('pfdLocPtr')).display, gs: getComputedStyle(document.getElementById('pfdGsPtr')).display }));
  if (fmaCap.roll !== 'VOR/LOC' || fmaCap.pitch !== 'G/S' || fmaCap.loc === 'none' || fmaCap.gs === 'none') fail('Captured APP indications missing: ' + JSON.stringify(fmaCap));
  await p.locator('[data-mcp="hdgSel"]').click();
  await p.waitForTimeout(50);
  if ((await txt(p, '#fmaRoll')) !== 'VOR/LOC') fail('APP lockout failed after LOC+GS capture');

  /* Dual-channel capture: NAV2 swap stays monitor-only; NAV1 retune clears capture. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(60);
  const beforeNav2 = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    return {
      nav: s.state.nav,
      modes: s.state.mcp.modes,
      fma: [document.getElementById('fmaRoll').textContent.trim(), document.getElementById('fmaPitch').textContent.trim(), document.getElementById('fmaAp').textContent.trim()]
    };
  });
  if (!beforeNav2.nav.nav2 || beforeNav2.nav.nav2.active !== '113.60' || beforeNav2.nav.nav2.standby !== '109.75') fail('NAV2 defaults wrong: ' + JSON.stringify(beforeNav2.nav));
  if ((await txt(p, '#nav2Active')) !== '113.60' || (await txt(p, '#nav2Standby')) !== '109.75') fail('NAV2 panel not rendered');
  if (!beforeNav2.modes.locCaptured || !beforeNav2.modes.gsCaptured || !beforeNav2.modes.cmdA || !beforeNav2.modes.cmdB) fail('Short-final dual capture baseline wrong');
  await p.locator('#nav2Xfer').click();
  await p.waitForTimeout(50);
  const afterNav2 = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    return {
      nav: s.state.nav,
      modes: s.state.mcp.modes,
      fma: [document.getElementById('fmaRoll').textContent.trim(), document.getElementById('fmaPitch').textContent.trim(), document.getElementById('fmaAp').textContent.trim()],
      nav2Text: [document.getElementById('nav2Active').textContent.trim(), document.getElementById('nav2Standby').textContent.trim()]
    };
  });
  if (!afterNav2.nav.nav2 || afterNav2.nav.nav2.active !== '109.75' || afterNav2.nav.nav2.standby !== '113.60') fail('NAV2 did not swap independently: ' + JSON.stringify(afterNav2.nav.nav2));
  if (afterNav2.nav2Text[0] !== '109.75' || afterNav2.nav2Text[1] !== '113.60') fail('NAV2 panel did not update after swap');
  if (afterNav2.nav.active !== beforeNav2.nav.active || afterNav2.nav.standby !== beforeNav2.nav.standby || afterNav2.nav.crs !== beforeNav2.nav.crs) fail('NAV2 swap changed NAV1 tuning');
  if (JSON.stringify(afterNav2.modes) !== JSON.stringify(beforeNav2.modes)) fail('NAV2 swap changed AFDS/APP/CMD state');
  if (JSON.stringify(afterNav2.fma) !== JSON.stringify(beforeNav2.fma)) fail('NAV2 swap changed FMA');
  await p.locator('#navXfer').click();
  await p.waitForTimeout(50);
  const afterNav1Retune = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    return { nav: s.state.nav, modes: s.state.mcp.modes, pitch: document.getElementById('fmaPitch').textContent.trim() };
  });
  if (afterNav1Retune.nav.active !== '113.60' || afterNav1Retune.nav.standby !== '109.75') fail('NAV1 retune did not swap');
  if (afterNav1Retune.modes.locCaptured || afterNav1Retune.modes.gsCaptured || afterNav1Retune.modes.cmdB || afterNav1Retune.modes.app) fail('NAV1 retune did not clear APP capture/CMD B: ' + JSON.stringify(afterNav1Retune.modes));
  if (afterNav1Retune.pitch === 'G/S') fail('NAV1 retune left stale G/S FMA');
  if (!afterNav1Retune.nav.nav2 || afterNav1Retune.nav.nav2.active !== '109.75' || afterNav1Retune.nav.nav2.standby !== '113.60') fail('NAV1 retune changed NAV2 tuning');

  // VSD hides during missed approach.
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  const goEnabled = await waitFor(p, async () => !(await p.locator('#goAroundBtn').isDisabled()), 3000, 20);
  if (!goEnabled) fail('TO/GA not enabled on short final');
  await p.locator('#goAroundBtn').click();
  await p.waitForTimeout(80);
  const missedVsd = await p.evaluate(() => ({
    missed: window.__trainerSnapshot().sim.missed,
    hidden: getComputedStyle(document.getElementById('ndVsd')).display === 'none'
  }));
  if (!missedVsd.missed) fail('TO/GA did not enter missed approach');
  if (!missedVsd.hidden) fail('VSD visible during missed approach');

  // RNP transfers remain monitor-only for guidance state.
  const rnpPage = await ctx.newPage();
  rnpPage.on('pageerror', e => errors.push('RNP pageerror: ' + e.message));
  await rnpPage.goto(URL, { waitUntil: 'networkidle' });
  await rnpPage.waitForTimeout(100);
  await rnpPage.locator('#approachBtn').click();
  await rnpPage.selectOption('#selVariant', 'RNP');
  await rnpPage.selectOption('#selWeather', 'clear');
  await rnpPage.locator('#startApproach').click();
  await rnpPage.waitForTimeout(100);
  if ((await rnpPage.locator('#pauseBtn').getAttribute('aria-pressed')) !== 'true') await rnpPage.locator('#pauseBtn').click();
  await rnpPage.waitForTimeout(40);
  const rnpBefore = await rnpPage.evaluate(() => {
    const s = window.__trainerSnapshot();
    return { nav: s.state.nav, modes: s.state.mcp.modes, efis: s.state.efis, variant: s.scenario.variant, isRnp: s.scenario.isRnp };
  });
  if (!rnpBefore.isRnp || rnpBefore.variant !== 'RNP') fail('RNP scenario not started');
  await rnpPage.locator('#nav2Xfer').click();
  await rnpPage.waitForTimeout(40);
  let rnpAfter = await rnpPage.evaluate(() => window.__trainerSnapshot().state);
  if (rnpAfter.nav.active !== rnpBefore.nav.active || rnpAfter.nav.standby !== rnpBefore.nav.standby || rnpAfter.nav.crs !== rnpBefore.nav.crs) fail('RNP NAV2 swap changed NAV1 tuning');
  if (!rnpAfter.nav.nav2 || rnpAfter.nav.nav2.active !== rnpBefore.nav.nav2.standby) fail('RNP NAV2 swap did not swap NAV2');
  if (rnpAfter.nav.anpNm !== rnpBefore.nav.anpNm || rnpAfter.nav.verified !== rnpBefore.nav.verified || JSON.stringify(rnpAfter.mcp.modes) !== JSON.stringify(rnpBefore.modes) || rnpAfter.efis.ndMode !== rnpBefore.efis.ndMode) fail('RNP NAV2 swap changed guidance state');
  await rnpPage.locator('#navXfer').click();
  await rnpPage.waitForTimeout(40);
  rnpAfter = await rnpPage.evaluate(() => window.__trainerSnapshot().state);
  if (rnpAfter.nav.active !== rnpBefore.nav.standby || rnpAfter.nav.standby !== rnpBefore.nav.active) fail('RNP NAV1 XFER did not swap monitor frequencies');
  if (rnpAfter.nav.anpNm !== rnpBefore.nav.anpNm || rnpAfter.nav.verified !== rnpBefore.nav.verified || JSON.stringify(rnpAfter.mcp.modes) !== JSON.stringify(rnpBefore.modes) || rnpAfter.efis.ndMode !== rnpBefore.efis.ndMode) fail('RNP transfer altered guidance logic');
  if ((await rnpPage.locator('#navPanelMode').textContent()) !== 'GNSS' || !(await rnpPage.locator('#navRnpStatus').isVisible())) fail('RNP panel lost after monitor transfers');
  await rnpPage.close();

  /* 4. Mobile zoom/control smoke. */
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mctx.addInitScript(() => { let vt = 1000; window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1); });
  const mp = await mctx.newPage();
  mp.on('pageerror', e => errors.push('mobile pageerror: ' + e.message));
  await mp.goto(URL, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(100);
  await mp.locator('#shortFinalBtn').click();
  await mp.waitForTimeout(80);
  await mp.locator('.pfd-bezel').tap();
  await mp.waitForTimeout(60);
  if (!(await mp.evaluate(() => !!document.querySelector('#displayZoom #pfdSvg')))) fail('Mobile PFD zoom failed');
  await mp.locator('#displayZoom #pfdSvg').tap();
  await mp.waitForTimeout(50);
  if (!(await mp.locator('#displayZoom').isHidden())) fail('Mobile tap-again did not close zoom');
  await mctx.close();

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
