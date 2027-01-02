/* Deterministic short-final regression for the compact 737 MAX trainer.
 * Run: node tests/short-final.cjs (defaults to ../index.html via pathToFileURL)
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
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

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    let vt = 1000;
    window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
  });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(100);

  /* 1. Short-final preset is visible, enters free play and is already configured. */
  if (!(await p.locator('#shortFinalBtn').isVisible())) fail('Short final button not visible');
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(90);
  const preset = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    return {
      free: document.getElementById('modeFree').classList.contains('active'),
      modal: !document.getElementById('completeModal').hidden,
      fpHidden: fp.hidden,
      phase: fp.dataset.phase,
      flare: fp.dataset.flare,
      title: t('fpPhase'),
      mode: t('fpMode'),
      ra: t('fpRa'),
      rem: t('fpRemaining'),
      ias: t('pfdIas'),
      mcpSpd: t('mcpSpd'),
      baro: t('baroCapt'),
      flap: t('flapGaugeValue'),
      gear: t('gearStatus'),
      sb: t('sbStatus'),
      ab: t('abDisplay'),
      fma: [t('fmaAt'), t('fmaRoll'), t('fmaPitch'), t('fmaPitchArmed'), t('fmaAp')],
      dme: t('hudDmeValue'),
      inSidebar: !!fp.closest('.side-panel'),
      freeHidden: document.getElementById('freeCard').hidden
    };
  });
  console.log('preset:', JSON.stringify(preset));
  if (!preset.inSidebar || !preset.freeHidden) fail('Desktop flight panel did not replace sidebar sandbox tips');
  if (!preset.free) fail('Short final did not enter free play');
  if (preset.modal) fail('Short final opened a modal');
  if (preset.fpHidden || preset.phase !== 'air' || preset.flare !== 'true') fail('Short final status panel wrong');
  if (preset.title !== 'SHORT FINAL' || !/DUAL CMD/.test(preset.mode) || !/FLARE/.test(preset.mode)) fail('Short final mode/title wrong');
  if (preset.ias !== '151' || preset.mcpSpd !== '151') fail('Short final speed is not Vref+5: ' + preset.ias + '/' + preset.mcpSpd);
  if (preset.baro !== '1008') fail('Short final QNH not 1008');
  if (preset.flap !== '30') fail('Short final flaps not 30');
  if (!/3 GREEN/.test(preset.gear)) fail('Short final gear not down');
  if (preset.sb !== 'ARMED') fail('Short final spoilers not armed');
  if (preset.ab !== '3') fail('Short final autobrake not 3');
  if (preset.fma.join('|') !== 'MCP SPD|VOR/LOC|G/S|FLARE|LAND 3') fail('Short final FMA wrong: ' + preset.fma.join('|'));
  if (!/^[12]\.\d$/.test(preset.dme)) fail('Short final DME not around 2 NM: ' + preset.dme);
  if (!/^\d+ ft$/.test(preset.ra) || !/^RWY \d\.\d NM$/.test(preset.rem)) fail('Short final live data missing');

  /* 2. Pause freezes flight data and the outside view. */
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(80);
  const frozen1 = await p.evaluate(() => ({
    ra: document.getElementById('fpRa').textContent,
    gs: document.getElementById('fpGs').textContent,
    ias: document.getElementById('pfdIas').textContent,
    alt: document.getElementById('pfdAlt').textContent,
    canvas: document.getElementById('outsideCanvas').toDataURL()
  }));
  await p.waitForTimeout(350);
  const frozen2 = await p.evaluate(() => ({
    ra: document.getElementById('fpRa').textContent,
    gs: document.getElementById('fpGs').textContent,
    ias: document.getElementById('pfdIas').textContent,
    alt: document.getElementById('pfdAlt').textContent,
    canvas: document.getElementById('outsideCanvas').toDataURL()
  }));
  if (frozen1.ra !== frozen2.ra || frozen1.gs !== frozen2.gs || frozen1.ias !== frozen2.ias || frozen1.alt !== frozen2.alt) fail('Pause did not freeze short final flight state');
  if (frozen1.canvas !== frozen2.canvas) fail('Pause did not freeze outside view');
  await p.locator('#pauseBtn').click();

  /* 2b. Fixed-perspective pixel test: green threshold visible at 0.5 NM on the visible canvas. */
  const atHalf = await waitFor(p, async () => (await txt(p, '#fpRemaining')) === 'RWY 0.5 NM', 10000, 10);
  if (!atHalf) fail('Short final did not reach 0.5 NM');
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(90);
  const greenPixels = await p.evaluate(() => {
    const c = document.getElementById('outsideCanvas');
    const ctx = c.getContext('2d');
    const visibleH = window.matchMedia('(max-width: 820px)').matches ? c.height : 122;
    const data = ctx.getImageData(0, 0, c.width, Math.min(visibleH, c.height)).data;
    let n = 0, sumX = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a > 0 && g > 170 && g > r * 1.55 && g > b * 1.15) {
        n++;
        sumX += (i / 4) % c.width;
      }
    }
    const rect = (s) => {
      const b = document.querySelector(s).getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
    };
    return {
      count: n,
      centerX: n ? sumX / n : 0,
      canvasW: c.width,
      outside: rect('.outside'),
      overhead: rect('.overhead')
    };
  });
  console.log('green threshold pixels at 0.5 NM:', greenPixels.count, 'centerX:', greenPixels.centerX.toFixed(1), 'rem:', await txt(p, '#fpRemaining'));
  if (greenPixels.count < 12) fail('Green threshold not visible on canvas at 0.5 NM: ' + greenPixels.count);
  if (Math.abs(greenPixels.centerX - greenPixels.canvasW / 2) > 80) fail('Runway threshold not centered in outside view: ' + greenPixels.centerX.toFixed(1));
  if (greenPixels.overhead.bottom > greenPixels.outside.top + 1) fail('Overhead switch panels overlap the outside view');
  await p.locator('#pauseBtn').click();

  /* 3. Dual-channel short final tracks, flares, rolls out and stops. */
  const rollout = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'rollout', 20000, 20);
  if (!rollout) fail('Dual-channel short final did not reach rollout');
  const rollingStats = await txt(p, '#fpStats');
  if (/STATUS STOPPED/.test(rollingStats)) fail('Rollout reported STOPPED while still moving');
  const taxi = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'taxi', 30000, 20);
  if (!taxi) fail('Dual-channel short final did not enter taxi phase');
  const taxiInfo = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const s = window.__trainerSnapshot();
    return {
      phase: s.sim.phase,
      title: t('fpPhase'),
      mode: t('fpMode'),
      rem: t('fpRemaining'),
      stats: t('fpStats'),
      taxi: s.sim.taxi ? { stand: s.sim.taxi.stand, exit: s.sim.taxi.exit, crossing: s.sim.taxi.crossing, parked: !!s.sim.taxi.parked } : null
    };
  }).catch(() => null);
  if (taxiInfo) {
    console.log('taxi:', JSON.stringify(taxiInfo));
    if (!taxiInfo.taxi || !/^S([1-9]|1[0-4])$/.test(taxiInfo.taxi.stand || '')) fail('Taxi stand invalid: ' + JSON.stringify(taxiInfo));
    if (!/^R[3-7]$/.test(taxiInfo.taxi ? taxiInfo.taxi.exit : '')) fail('Taxi exit not R3..R7: ' + JSON.stringify(taxiInfo));
    if (taxiInfo.taxi && taxiInfo.taxi.crossing !== 'R2/L2') fail('Taxi crossing not R2/L2');
    if (taxiInfo.taxi && taxiInfo.taxi.parked) fail('Taxi reported parked before reaching stand');
    if (!/^TAXI TO S([1-9]|1[0-4])$/.test(taxiInfo.title)) fail('Taxi title wrong: ' + taxiInfo.title);
    if (!/^TAXI 25 KT · VIA R[3-7] \+ R2\/L2$/.test(taxiInfo.mode)) fail('Taxi mode wrong: ' + taxiInfo.mode);
    if (!/^S([1-9]|1[0-4]) · \d\.\d NM$/.test(taxiInfo.rem)) fail('Taxi remaining wrong: ' + taxiInfo.rem);
    if (!/STATUS TAXI TO S([1-9]|1[0-4])/.test(taxiInfo.stats)) fail('Taxi status wrong: ' + taxiInfo.stats);
  }
  const stopped = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'stopped', 120000);
  if (!stopped) fail('Dual-channel short final did not reach stopped phase');
  await p.waitForTimeout(80);
  const stoppedInfo = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    const s = window.__trainerSnapshot();
    return {
      phase: fp.dataset.phase,
      success: fp.dataset.success,
      flare: fp.dataset.flare,
      stats: t('fpStats'),
      title: t('fpPhase'),
      mode: t('fpMode'),
      gs: t('fpGs'),
      ias: t('pfdIas'),
      rem: t('fpRemaining'),
      fma: [t('fmaPitch'), t('fmaAp')],
      restart: !document.getElementById('landingRestart').hidden,
      atOn: document.getElementById('mcpAt').classList.contains('lit'),
      atText: t('mcpAt'),
      n1: parseFloat(t('eng1N1')),
      taxi: s.sim.taxi ? { stand: s.sim.taxi.stand, exit: s.sim.taxi.exit, crossing: s.sim.taxi.crossing, parked: !!s.sim.taxi.parked } : null
    };
  });
  console.log('stopped:', JSON.stringify(stoppedInfo));
  if (stoppedInfo.phase !== 'stopped' || stoppedInfo.success !== 'true' || stoppedInfo.flare !== 'true') fail('Dual-channel landing not successful');
  if (!stoppedInfo.taxi || !/^S([1-9]|1[0-4])$/.test(stoppedInfo.taxi.stand || '')) fail('Parked stand missing/invalid: ' + JSON.stringify(stoppedInfo));
  if (!/^R[3-7]$/.test(stoppedInfo.taxi ? stoppedInfo.taxi.exit : '')) fail('Parked exit not R3..R7: ' + JSON.stringify(stoppedInfo));
  if (stoppedInfo.taxi && (stoppedInfo.taxi.crossing !== 'R2/L2' || !stoppedInfo.taxi.parked)) fail('Parked taxi state wrong: ' + JSON.stringify(stoppedInfo.taxi));
  const stand = stoppedInfo.taxi ? stoppedInfo.taxi.stand : '';
  if (stoppedInfo.title !== `PARKED · ${stand}`) fail('Parked title wrong: ' + stoppedInfo.title);
  if (stoppedInfo.mode !== `PARKED · ${stand}`) fail('Parked mode wrong: ' + stoppedInfo.mode);
  if (stoppedInfo.rem !== `${stand} · PARKED`) fail('Parked remaining wrong: ' + stoppedInfo.rem);
  if (!new RegExp('STATUS PARKED ' + stand + '(\\s|$)').test(stoppedInfo.stats)) fail('Parked status missing: ' + stoppedInfo.stats);
  if (!/FLARE YES/.test(stoppedInfo.stats) || !/SPD BRK DEPLOYED/.test(stoppedInfo.stats) || !/AB 3/.test(stoppedInfo.stats)) fail('Touchdown stats incomplete: ' + stoppedInfo.stats);
  const sink = parseFloat((stoppedInfo.stats.match(/SINK (-?\d+) fpm/) || [])[1]);
  if (!(sink > -500 && sink < -60)) fail('Flare sink rate not smooth: ' + stoppedInfo.stats);
  if (!/REMAIN [\d,]+ ft/.test(stoppedInfo.stats)) fail('Runway remaining missing');
  if (stoppedInfo.gs !== '0 kt' || stoppedInfo.ias !== '0') fail('Aircraft did not stop: ' + stoppedInfo.gs + '/' + stoppedInfo.ias);
  if (!stoppedInfo.restart) fail('Restart final button hidden after stop');
  if (stoppedInfo.fma.join('|') !== '|') fail('Autopilot modes stayed displayed after touchdown: ' + stoppedInfo.fma.join('|'));
  if (stoppedInfo.atOn || stoppedInfo.atText !== 'A/T OFF') fail('A/T did not disengage after touchdown');
  if (!(stoppedInfo.n1 >= 22 && stoppedInfo.n1 <= 30)) fail('Engines did not spool to ground idle: ' + stoppedInfo.n1);
  // Ground inhibits: gear retraction and CMD engagement must be refused after landing.
  await p.locator('#gearHandle').click();
  await p.locator('[data-mcp="cmdA"]').click();
  await p.waitForTimeout(120);
  if (!/3 GREEN/.test(await txt(p, '#gearStatus')) || (await txt(p, '#fmaAp')) !== '') fail('Ground inhibitions failed');
  if (parseFloat(await txt(p, '#eng1N1')) > 30) fail('Ground idle not maintained on stopped aircraft');

  /* 4. Reset returns to the original EH594 guided start. */
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(140);
  const reset = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    return {
      guided: document.getElementById('modeGuided').classList.contains('active'),
      fpHidden: document.getElementById('flightPanel').hidden,
      ias: t('pfdIas'),
      mcpSpd: t('mcpSpd'),
      gear: t('gearStatus'),
      flap: t('flapGaugeValue'),
      dme: t('hudDmeValue'),
      baro: t('baroCapt')
    };
  });
  if (!reset.guided || !reset.fpHidden) fail('Reset did not return to guided/home state');
  if (reset.ias !== '210' || reset.mcpSpd !== '210' || reset.gear !== 'GEAR UP' || reset.flap !== '5' || reset.baro !== 'STD') fail('Reset state wrong: ' + JSON.stringify(reset));
  if (!/^(9|10)\.\d$/.test(reset.dme)) fail('Reset DME not original start: ' + reset.dme);

  /* 4b. Returning Guided after short final restores the original sim state and location. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(220);
  await p.locator('#modeGuided').click();
  await p.waitForTimeout(140);
  const restored = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    return {
      guided: document.getElementById('modeGuided').classList.contains('active'),
      fpHidden: document.getElementById('flightPanel').hidden,
      freeHidden: document.getElementById('freeCard').hidden,
      ias: t('pfdIas'),
      gear: t('gearStatus'),
      flap: t('flapGaugeValue'),
      dme: t('hudDmeValue'),
      alt: t('pfdAlt'),
      pauseLabel: document.getElementById('pauseBtn').getAttribute('aria-label')
    };
  });
  console.log('guided restored:', JSON.stringify(restored));
  if (!restored.guided || !restored.fpHidden || !restored.freeHidden) fail('Returning Guided did not restore guided sidebar/panel state');
  if (restored.ias !== '210' || restored.gear !== 'GEAR UP' || restored.flap !== '5' || !/^(9|10)\.\d$/.test(restored.dme)) fail('Returning Guided did not restore original location/state');
  if (Number(restored.alt) < 5000 || restored.pauseLabel !== 'Pause simulation') fail('Returning Guided mixed short-final sim state/timers');

  /* 4c. APP locked after LOC+GS: HDG SEL inhibited, FLARE stays armed; NAV retune clears modes/FLARE and second CMD. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  const preRetune = await p.evaluate(() => ({
    pitchArmed: document.getElementById('fmaPitchArmed').textContent.trim(),
    ap: document.getElementById('fmaAp').textContent.trim(),
    cmdA: document.querySelector('[data-mcp="cmdA"]').classList.contains('lit'),
    cmdB: document.querySelector('[data-mcp="cmdB"]').classList.contains('lit')
  }));
  if (preRetune.pitchArmed !== 'FLARE' || preRetune.ap !== 'LAND 3' || !preRetune.cmdA || !preRetune.cmdB) fail('Short final APP initial state wrong: ' + JSON.stringify(preRetune));
  await p.locator('[data-mcp="hdgSel"]').click();
  await p.waitForTimeout(100);
  const locked = await p.evaluate(() => ({
    pitchArmed: document.getElementById('fmaPitchArmed').textContent.trim(),
    roll: document.getElementById('fmaRoll').textContent.trim(),
    pitch: document.getElementById('fmaPitch').textContent.trim(),
    flare: document.getElementById('flightPanel').dataset.flare
  }));
  if (locked.roll !== 'VOR/LOC' || locked.pitch !== 'G/S' || locked.pitchArmed !== 'FLARE' || locked.flare !== 'true') fail('HDG SEL was not inhibited / FLARE not kept armed: ' + JSON.stringify(locked));
  await p.locator('#navXfer').click();
  await p.waitForTimeout(120);
  const retuned = await p.evaluate(() => ({
    pitchArmed: document.getElementById('fmaPitchArmed').textContent.trim(),
    roll: document.getElementById('fmaRoll').textContent.trim(),
    pitch: document.getElementById('fmaPitch').textContent.trim(),
    flare: document.getElementById('flightPanel').dataset.flare,
    cmdA: document.querySelector('[data-mcp="cmdA"]').classList.contains('lit'),
    cmdB: document.querySelector('[data-mcp="cmdB"]').classList.contains('lit')
  }));
  if (retuned.roll === 'VOR/LOC' || retuned.pitch === 'G/S' || retuned.pitchArmed !== '' || retuned.flare !== 'false') fail('NAV retune left captured modes/FLARE: ' + JSON.stringify(retuned));
  if (retuned.cmdB) fail('Second CMD did not drop out on NAV retune');
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(120);

  /* 5. Single-channel / CAT I manual: honest FMA (no dual/FLARE) with automatic
   *    manual landing assist; touchdown succeeds. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(90);
  await p.locator('[data-mcp="cmdB"]').click();
  await p.waitForTimeout(40);
  await p.locator('[data-mcp="cmdA"]').click();
  await p.waitForTimeout(120);
  const single = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    const s = window.__trainerSnapshot();
    return {
      fma: [t('fmaAt'), t('fmaRoll'), t('fmaPitch'), t('fmaPitchArmed'), t('fmaAp')],
      mode: t('fpMode'), flare: fp.dataset.flare, assist: s.landingAssist
    };
  });
  console.log('single:', JSON.stringify(single));
  if (!/SINGLE CH|NO AUTOLAND/.test(single.fma[4])) fail('Single channel not annunciated honestly: ' + single.fma.join('|'));
  if (/LAND [23]|FLARE/.test(single.fma[4])) fail('CAT I single channel synthesized dual/autoland status: ' + single.fma[4]);
  if (single.fma[2] !== 'G/S') fail('Single channel left G/S mode');
  if (single.fma[3] !== '' || single.flare !== 'false' || /FLARE/.test(single.mode)) fail('CAT I manual synthesized FLARE annunciation');
  if (!single.assist || single.assist.mode !== 'CAT1_MANUAL' || !single.assist.active) fail('CAT I manual landing assist not active: ' + JSON.stringify(single.assist));
  const tdSingle = await waitFor(p, async () => ['rollout', 'taxi', 'stopped', 'unsafe'].includes(await attr(p, '#flightPanel', 'data-phase')), 15000);
  if (!tdSingle) fail('CAT I manual approach did not reach touchdown');
  await p.waitForTimeout(80);
  const singleTd = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    const s = window.__trainerSnapshot();
    return {
      phase: fp.dataset.phase, success: fp.dataset.success, flare: fp.dataset.flare,
      title: t('fpPhase'), stats: t('fpStats'),
      td: s.sim.touchdown ? { success: s.sim.touchdown.success, flareUsed: s.sim.touchdown.flareUsed, cat1Assist: s.sim.touchdown.cat1Assist, reason: s.sim.touchdown.reason } : null
    };
  });
  console.log('single touchdown:', JSON.stringify(singleTd));
  if (singleTd.success !== 'true' || singleTd.flare !== 'true') fail('CAT I manual assisted touchdown not successful/flared: ' + JSON.stringify(singleTd));
  if (!singleTd.td || !singleTd.td.success || !singleTd.td.flareUsed || !singleTd.td.cat1Assist || singleTd.td.reason) fail('CAT I touchdown/assist state wrong: ' + JSON.stringify(singleTd.td));
  if (/NO FLARE|NOT SUCCESSFUL/.test(singleTd.stats + ' ' + singleTd.title)) fail('CAT I assisted touchdown reported NO FLARE/unsuccessful: ' + singleTd.stats + ' / ' + singleTd.title);
  if (!/FLARE YES/.test(singleTd.stats)) fail('CAT I touchdown stats missing FLARE YES: ' + singleTd.stats);

  /* 6. Gear-up touchdown is detected as unsafe and restart returns to short final. */
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  await p.locator('#gearHandle').click();
  const unsafe = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'unsafe', 15000);
  if (!unsafe) fail('Gear-up touchdown not detected as unsafe');
  await p.waitForTimeout(80);
  const gearUp = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    return { phase: fp.dataset.phase, success: fp.dataset.success, title: t('fpPhase'), stats: t('fpStats') };
  });
  console.log('gear up:', JSON.stringify(gearUp));
  if (gearUp.success !== 'false' || gearUp.title !== 'UNSAFE TOUCHDOWN' || !/GEAR UP/.test(gearUp.stats)) fail('Gear-up touchdown not reported unsafe');
  await p.locator('#landingRestart').click();
  await p.waitForTimeout(100);
  if ((await attr(p, '#flightPanel', 'data-phase')) !== 'air' || (await attr(p, '#flightPanel', 'data-success')) !== '') fail('Restart final did not reset to short final');

  /* 7. APP is locked after LOC+GS capture; retune unlocks, then HDG SEL + V/S diverts off runway. */
  await p.locator('[data-mcp="hdgSel"]').click();
  await p.waitForTimeout(80);
  if ((await txt(p, '#fmaRoll')) !== 'VOR/LOC') fail('APP lockout allowed HDG SEL override');
  await p.locator('#pauseBtn').click();
  await p.locator('#navXfer').click();
  await p.waitForTimeout(120);
  await p.locator('[data-mcp="hdgSel"]').click();
  await p.locator('[data-mcp="vsMode"]').click();
  // Use a shallower descent so the 45-degree diversion crosses the threshold
  // plane before ground contact. Otherwise the result is SHORT OF RUNWAY.
  await p.locator('#mcpVsKnob').focus();
  for (let i = 0; i < 20; i++) {
    const vs = Number(await txt(p, '#mcpVs'));
    if (vs === -500) break;
    await p.keyboard.press(vs < -500 ? 'ArrowUp' : 'ArrowDown');
  }
  if ((await txt(p, '#mcpVs')) !== '-500') fail('Could not set diversion descent');
  await p.locator('#mcpHdgKnob').focus();
  for (let i = 0; i < 45; i++) await p.keyboard.press('ArrowLeft');
  await p.locator('#pauseBtn').click();
  const excursion = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'unsafe', 15000);
  if (!excursion) fail('Out-of-runway touchdown not detected');
  await p.waitForTimeout(80);
  const offRunway = await p.evaluate(() => {
    const t = (id) => (document.getElementById(id)?.textContent || '').trim();
    const fp = document.getElementById('flightPanel');
    return { success: fp.dataset.success, title: t('fpPhase'), stats: t('fpStats') };
  });
  console.log('off runway:', JSON.stringify(offRunway));
  if (offRunway.success !== 'false' || offRunway.title !== 'UNSAFE TOUCHDOWN' || !/RUNWAY EXCURSION/.test(offRunway.stats)) fail('Out-of-runway touchdown not reported unsafe');

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
