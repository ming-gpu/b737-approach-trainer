/* Focused random-approach smoke test using a seeded RNG and read-only snapshots.
 * Run: node tests/random-approach.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

const CDO_03 = ['IPTAS2D', 'OKLOV2D', 'SOPVI2D'];
const CDO_21 = ['IPTAS2F', 'OKLOV2F', 'RUMER2F', 'SOPVI2F'];
const Y_03 = ['ITILV-Y', 'MITSA-Y'];
const Y_21 = ['GEMTI-Y'];
const ALL_VARIANTS = ['ILSX', 'LOCX', 'ILSY', 'LOCY', 'RNP', 'LNAV'];
const wrap = (d) => ((d % 360) + 360) % 360;
const angleDiff = (a, b) => wrap(a - b + 180) - 180;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function expectedWind(s) {
  const q = s.scenario.weather;
  const a = (q.windDir + 3 + 180) * Math.PI / 180;
  const windE = Math.sin(a) * q.windSpd, windN = Math.cos(a) * q.windSpd;
  const h = (s.sim.hdg + 3) * Math.PI / 180;
  const ge = s.sim.tas * Math.sin(h) + windE;
  const gn = s.sim.tas * Math.cos(h) + windN;
  return { gs: Math.hypot(ge, gn), track: wrap(Math.atan2(ge, gn) * 180 / Math.PI - 3) };
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    let vt = 1000;
    window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    let seed = 0x51f15e;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(120);
  const txt = async (s) => ((await p.locator(s).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const snap = () => p.evaluate(() => window.__trainerSnapshot());
  const paused = () => p.locator('#pauseBtn').getAttribute('aria-pressed');

  function validateReady(s, prevKey) {
    const sc = s.scenario, sim = s.sim, st = s.state, md = st.mcp.modes;
    const key = `${sc.runwayId}-${sc.variant}`;
    if (!sc.random || sc.legacy || sc.startMode !== 'full') fail('Not a random full scenario: ' + key);
    if (prevKey && key === prevKey) fail('Immediate repeat of RWY+variant: ' + key);
    if (!ALL_VARIANTS.includes(sc.variant)) fail('Unknown variant: ' + sc.variant);
    const valid = (sc.variant === 'ILSY' || sc.variant === 'LOCY')
      ? (sc.runwayId === '03' ? Y_03 : Y_21)
      : (sc.runwayId === '03' ? CDO_03 : CDO_21);
    if (!valid.includes(sc.transitionId)) fail(`Invalid random entry ${sc.transitionId} for ${key}`);
    if (/VECTORS|ATC vectors/i.test(sc.transitionId + ' ' + sc.transitionName)) fail('Synthetic vector entry selected');
    const rp = sc.routePoints;
    const first = rp[0], next = rp[1];
    if (!first || !next) fail('Route lacks first/second fix');
    if (!near(sim.x, first.pos.x, 1e-5) || !near(sim.y, first.pos.y, 1e-5)) fail('Start is not at first fix');
    if (sim.activeWp !== 1) fail('Active waypoint is not second fix');
    if (sim.t !== 0 || sim.phase !== 'air' || sim.shortFinalMode) fail('Start state is not a fresh airborne exercise');
    if (st.mcp.modes.atMode !== 'FMC SPD' || md.rollMode !== 'LNAV' || md.pitchMode !== 'VNAV PTH') fail('Random modes wrong: ' + JSON.stringify(md));
    if (!md.cmdA || md.cmdB || md.cws || md.app || md.vorloc || md.locCaptured || md.gsCaptured || md.flareArmed || md.flareEngaged) fail('Premature capture/dual/final mode');
    if (!st.mcp.at || !st.fd.capt) fail('A/T or FD off at random start');
    if (st.gear.handle !== 'up' || st.gear.position !== 'up' || st.speedbrake !== 'OFF' || st.autobrake !== 'OFF' || st.lights.left || st.lights.right || st.start.eng1 !== 'FLT' || st.start.eng2 !== 'FLT') fail('Random config not clean/pre-approach');
    const low = sc.start.indicatedAltFt <= 3500;
    if (st.flaps !== (low ? 5 : 0) || !near(st.flapPos, st.flaps === 5 ? 14 : 0, 0.01)) fail('Random flaps/position not coherent');
    if (sc.isRnp) {
      if (st.nav.active !== '113.60' || st.nav.standby !== '109.75' || st.nav.crs !== sc.crs) fail('RNP numeric nav setup wrong: ' + JSON.stringify(st.nav));
      const chartMinimum = sc.variant === 'RNP'
        ? (sc.runwayId === '03' ? 333 : 354)
        : (sc.runwayId === '03' ? 420 : 450);
      if (sc.decisionAltFt !== chartMinimum) fail(`RNP chart Cat C minima wrong for ${key}: ${sc.decisionAltFt} != ${chartMinimum}`);
      if (sc.title !== `RNP Y RWY ${sc.runwayId}`) fail('RNP Y should be one FMC procedure title: ' + sc.title);
      if (sc.variant === 'RNP' && !/LNAV\/VNAV minima/.test(sc.variantDef.label)) fail('RNP LNAV/VNAV minima label wrong');
      if (sc.variant === 'LNAV' && !/LNAV minima/.test(sc.variantDef.label)) fail('RNP LNAV minima label wrong');
    } else if (st.nav.active !== '109.75' || st.nav.standby !== '113.60' || st.nav.crs !== sc.crs) fail('ILS/LOC nav setup wrong');
    if (!near(sc.start.hdg, sim.hdg, 0.01) || !near(sc.start.vs, sim.vs, 0.01) || !near(sc.start.gs, sim.gs, 0.6) || !near(sc.start.track, sim.track, 0.01)) fail('Scenario start snapshot conflicts with simulated launch state');
    const q = sc.weather.qnh;
    if (sc.randomHigh) {
      if (!sc.baroStd || !st.baro.captStd || st.baro.capt !== 1013) fail('High start not on STD');
      const ind = sim.alt + (1013 - q) * 30;
      if (!near(ind, sc.start.indicatedAltFt, 1.6)) fail(`High start indicated ${ind} != ${sc.start.indicatedAltFt}`);
      if (!near(sim.alt, first.altFt, 1) || near(sim.alt, sc.start.indicatedAltFt, 1)) fail('High profile altitude not adjusted to true offset');
    } else {
      if (sc.baroStd || st.baro.captStd || st.baro.capt !== q) fail('Low no-switch start not on QNH');
      if (!near(sim.alt, sc.start.indicatedAltFt, 1.6) || !near(sim.alt, first.altFt, 1)) fail('Low start altitude/indicated mismatch');
    }
    if (!near(sim.track, next.courseMag, 2.0)) fail(`Track ${sim.track.toFixed(1)} not outbound ${next.courseMag}`);
    const exp = expectedWind(s);
    if (!near(sim.gs, exp.gs, 0.6)) fail(`GS ${sim.gs.toFixed(1)} not wind-triangle ${exp.gs.toFixed(1)}`);
    if (!near(angleDiff(sim.track, exp.track), 0, 0.5)) fail('Track/heading/wind mismatch');
    const xwind = Math.abs(sc.weather.windSpd * Math.sin((sc.weather.windDir - next.courseMag) * Math.PI / 180));
    if (xwind >= 2 && Math.abs(angleDiff(sim.hdg, next.courseMag)) < 0.2) fail('Heading not wind-corrected for crosswind');
    const gradient = (next.altFt - first.altFt) / Math.max(0.1, next.distNm || 1);
    if (gradient < -15 && sim.vs >= 0) fail('Descending leg has non-negative V/S');
    if (gradient > 15 && sim.vs <= 0) fail('Climbing leg has non-positive V/S');
    if (Math.abs(gradient) <= 15 && Math.abs(sim.vs) > 15) fail('Level leg has large V/S');
    if (!Number.isFinite(sim.pitch) || sim.pitch < -15 || sim.pitch > 30) fail('Pitch out of range');
    if (!Number.isFinite(sim.n1) || sim.n1 < 25 || sim.n1 > 100) fail('N1 out of range');
    if (!Number.isFinite(sim.vnavPathAlt) || Math.abs(sim.vnavPathAlt - sim.alt) > 5 || Math.abs(sim.vnavDots) > 0.2) fail('VNAV path not initialized on aircraft');
    for (let i = 1; i < rp.length; i++) if (rp[i].altFt > rp[i - 1].altFt + 1) fail('Random training route climbs at ' + rp[i].name);
    if (!s.guided || s.guided.mode !== 'guided' || s.guided.phase !== 'approach') fail('Random start not in guided approach flow');
    if (!s.guided.done.transponder) fail('TA/RA should be verified at entry');
    if (sc.isRnp ? s.guided.done.nav : !s.guided.done.nav) fail('RNP needs explicit verification, tuned ILS/LOC should be complete');
    if (sc.randomHigh && s.guided.done.baro) fail('High STD start should still require QNH checklist item');
    if (!sc.randomHigh && !s.guided.done.baro) fail('Low QNH start did not sync altimeter checklist item');
    if (s.guided.focusId && s.guided.done[s.guided.focusId]) fail('Guided focus points at an already-complete item');
  }

  // Default legacy lesson untouched.
  const legacy = await snap();
  if (legacy.scenario.legacy !== true || legacy.scenario.random || legacy.scenario.title !== 'ILS X RWY 21') fail('Default legacy scenario changed');
  if ((await paused()) !== 'false') fail('Legacy lesson no longer starts running');
  if ((await p.locator('#randomApproachBtn').innerText()).trim() !== 'Random approach') fail('Desktop Random approach label wrong');
  if (!(await p.locator('#randomApproachBtn').isVisible())) fail('Random approach button missing on desktop');

  // First random exercise: validate paused briefing state and visible labels.
  await p.locator('#randomApproachBtn').click();
  await p.waitForTimeout(60);
  let s = await snap();
  validateReady(s, '21-ILSX');
  if ((await paused()) !== 'true' || (await p.locator('#pauseText').textContent()).trim() !== 'Resume') fail('Random approach did not start paused');
  if ((await txt('#approachCurrent')).length < 8 || (await txt('#approachEntry')) === '') fail('Header title/entry binding wrong');
  if (!new RegExp(s.scenario.title.replace(/[()]/g, '\\$&')).test(await txt('#approachCurrent'))) fail('Current procedure not shown after random');
  if (!(await txt('#weatherBadge')).includes('QNH ' + s.scenario.weather.qnh) || !(await txt('#weatherBadge')).includes('MAG')) fail('Random weather not shown');
  const mcpNow = await p.evaluate(() => ({ lnav: document.querySelector('[data-mcp="lnav"]').classList.contains('lit'), vnav: document.querySelector('[data-mcp="vnav"]').classList.contains('lit'), roll: document.getElementById('fmaRoll').textContent.trim(), pitch: document.getElementById('fmaPitch').textContent.trim() }));
  if (!mcpNow.lnav || !mcpNow.vnav || mcpNow.roll !== 'LNAV' || mcpNow.pitch !== 'VNAV PTH') fail('MCP LNAV/VNAV buttons not rendered lit: ' + JSON.stringify(mcpNow));

  // Resume and ensure 30 s untouched flight progresses without error.
  await p.locator('#pauseBtn').click();
  if ((await paused()) !== 'false') fail('Resume via existing Pause button failed');
  let progressed = null;
  for (let i = 0; i < 160; i++) {
    await p.waitForTimeout(25);
    const cur = await snap();
    if (cur.sim.t >= 30) { progressed = cur; break; }
  }
  if (!progressed) fail('Random flight did not progress to 30 s');
  else {
    if (progressed.sim.phase !== 'air' || progressed.sim.t < 30) fail('Random flight left air phase within 30 s');
    const dx = progressed.sim.x - s.sim.x, dy = progressed.sim.y - s.sim.y;
    if (Math.hypot(dx, dy) < 0.2) fail('Random aircraft did not move');
    if (!Number.isFinite(progressed.sim.alt) || !Number.isFinite(progressed.sim.ias) || !Number.isFinite(progressed.sim.track)) fail('Non-finite flight state after 30 s');
  }
  await p.locator('#pauseBtn').click();
  if ((await paused()) !== 'true') fail('Pause after flight failed');
  const frozenT = (await snap()).sim.t;
  await p.waitForTimeout(120);
  if ((await snap()).sim.t !== frozenT) fail('Simulation advanced while paused');
  const beforeReset = await snap();
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(50);
  const afterReset = await snap();
  validateReady(afterReset, null);
  if ((await paused()) !== 'true') fail('Random reset did not recreate paused ready state');
  if (afterReset.scenario.title !== beforeReset.scenario.title || afterReset.scenario.transitionId !== beforeReset.scenario.transitionId || afterReset.scenario.weather.qnh !== beforeReset.scenario.weather.qnh) fail('Random reset changed scenario or weather');
  if (afterReset.sim.t !== 0 || !near(afterReset.sim.x, afterReset.scenario.routePoints[0].pos.x, 1e-5)) fail('Random reset did not restore first fix/time');

  // Seeded sample coverage: no immediate RWY+variant repeats, all variants/runways, high and low starts.
  const count = 55;
  const draws = await p.evaluate((n) => {
    const out = [];
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < n; i++) {
      btn.click();
      out.push(window.__trainerSnapshot());
    }
    return out;
  }, count);
  let prevKey = `${afterReset.scenario.runwayId}-${afterReset.scenario.variant}`;
  const seen = new Set(), starts = { high: 0, low: 0 }, transitions = new Set();
  for (const d of draws) {
    validateReady(d, prevKey);
    const key = `${d.scenario.runwayId}-${d.scenario.variant}`;
    prevKey = key;
    seen.add(key);
    starts[d.scenario.randomHigh ? 'high' : 'low']++;
    transitions.add(d.scenario.transitionId);
    if ((await p.locator('#pauseBtn').getAttribute('aria-pressed')) !== 'true') {
      // evaluation runs synchronously; check final state paused below
    }
  }
  if ((await paused()) !== 'true') fail('Sampled random starts not paused');
  if (seen.size !== 12) fail(`Seeded sample missed RWY+variant combinations: ${[...seen].sort().join(',')}`);
  if (!starts.high || !starts.low) fail('Seeded sample did not include both high and low starts');
  if (transitions.size < 8) fail('Seeded sample lacks valid entry variety: ' + transitions.size);

  // Constant RNG must still never repeat the previous RWY+variant.
  const beforeConst = await snap();
  const constDraws = await p.evaluate(() => {
    const orig = Math.random;
    Math.random = () => 0.5;
    const out = [];
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 5; i++) { btn.click(); out.push(window.__trainerSnapshot()); }
    Math.random = orig;
    return out;
  });
  let constPrev = `${beforeConst.scenario.runwayId}-${beforeConst.scenario.variant}`;
  for (const d of constDraws) { validateReady(d, constPrev); constPrev = `${d.scenario.runwayId}-${d.scenario.variant}`; }

  // RNP keeps numeric NAV frequencies and GNSS guidance before and after XFER.
  const rnp = await p.evaluate(() => {
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 80; i++) {
      btn.click();
      const s = window.__trainerSnapshot();
      if (s.scenario.variant === 'RNP') return s;
    }
    return null;
  });
  if (!rnp) fail('Could not sample RNP variant');
  else {
    validateReady(rnp, null);
    if (rnp.state.nav.active !== '113.60' || rnp.state.nav.standby !== '109.75') fail('RNP NAV fields not numeric: ' + JSON.stringify(rnp.state.nav));
    if ((await txt('#navActive')) !== '113.60' || (await txt('#navStandby')) !== '109.75') fail('RNP NAV panel not numeric');
    if ((await txt('#navPanelMode')) !== 'GNSS') fail('RNP NAV panel mode not GNSS');
    if (!(await p.locator('#navRnpStatus').isVisible()) || (await txt('#navRnpValue')) !== 'RNP 0.3' || (await txt('#navGpsUpdate')) !== 'GPS UPDATE ON') fail('RNP NAV status block wrong');
    if (!(await p.locator('#ndRnpLabel').isVisible()) || (await txt('#ndRnpLabel')) !== 'RNP 0.3') fail('RNP ND RNP label missing');
    if (!/RNP Y/.test(await txt('#pfdProc'))) fail('RNP PFD procedure label missing');
    if (await p.locator('#pfdIlsId').isVisible()) fail('RNP PFD shows ILS ident');
    if ((await txt('#ndRxLabel')) !== 'GNSS') fail('RNP ND receiver not GNSS');
    await p.locator('#navXfer').click();
    await p.waitForTimeout(40);
    const xfer = await snap();
    if (xfer.state.nav.active !== '109.75' || xfer.state.nav.standby !== '113.60') fail('RNP XFER did not swap numeric frequencies');
    if ((await txt('#navPanelMode')) !== 'GNSS' || !(await p.locator('#navRnpStatus').isVisible()) || (await txt('#navRnpValue')) !== 'RNP 0.3' || (await txt('#navGpsUpdate')) !== 'GPS UPDATE ON') fail('RNP NAV status changed after XFER');
    if (!(await p.locator('#ndRnpLabel').isVisible()) || (await txt('#ndRnpLabel')) !== 'RNP 0.3') fail('RNP ND RNP label changed after XFER');
    if (!/RNP Y/.test(await txt('#pfdProc')) || await p.locator('#pfdIlsId').isVisible()) fail('RNP PFD became ILS after XFER');
    if ((await txt('#ndRxLabel')) !== 'GNSS' || (await txt('#ndDmeLabel')).trim() !== 'THR') fail('RNP ND receiver/DME changed after XFER');
  }

  // Low no-switch random start: checklist help must not claim STD.
  const lowSnap = await p.evaluate(() => {
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 80; i++) {
      btn.click();
      const s = window.__trainerSnapshot();
      if (!s.scenario.randomHigh) return s;
    }
    return null;
  });
  if (!lowSnap) fail('Could not sample low random start');
  else {
    await p.locator('.check-row[data-item="baro"]').click();
    const fc = await txt('#focusCard');
    if (!/already set/i.test(fc) || /Both altimeters start at STD|no QNH-switch fix/i.test(fc)) fail('Low QNH checklist help wrong: ' + fc.slice(0, 180));
  }

  // VNAV ALT guidance appears when a level start levels at MCP altitude.
  const levelSnap = await p.evaluate(() => {
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 120; i++) {
      btn.click();
      const s = window.__trainerSnapshot();
      if (Math.abs(s.scenario.routePoints[0].altFt - s.scenario.routePoints[1].altFt) < 2) return s;
    }
    return null;
  });
  if (!levelSnap) fail('Could not sample level-heavy random start');
  else {
    await p.locator('#pauseBtn').click();
    let altSeen = false;
    for (let i = 0; i < 80; i++) {
      await p.waitForTimeout(20);
      const cur = await snap();
      if (cur.state.mcp.modes.pitchMode === 'VNAV ALT') { altSeen = true; break; }
    }
    if (!altSeen) fail('Level random start did not reach VNAV ALT');
    const cap = await txt('#captionText');
    if (!/lower MCP altitude/i.test(cap)) fail('VNAV ALT lower-MCP hint missing: ' + cap);
    await p.locator('#pauseBtn').click();
  }

  // Tablet width: scenario bar is hidden, but route/fix remains visible in the approach bar.
  await p.setViewportSize({ width: 900, height: 700 });
  await p.waitForTimeout(100);
  if (await p.locator('.scenario-bar').isVisible()) fail('Scenario bar unexpectedly visible at tablet width');
  const tabletSnap = await snap();
  const tabletEntry = await txt('#approachEntry');
  const tabletFirst = tabletSnap.scenario.routePoints[0].name;
  if (!(await p.locator('#approachEntry').isVisible()) || !tabletEntry.includes(tabletFirst)) fail('Tablet route/fix not visible: ' + tabletEntry);

  // 360x800 mobile: compact Random label, fixed header height, readable controls, no toast overlay.
  await p.setViewportSize({ width: 360, height: 800 });
  await p.waitForTimeout(120);
  if (!(await p.locator('#randomApproachBtn').isVisible())) fail('Random button hidden on mobile');
  if ((await p.locator('#randomApproachBtn').innerText()).trim() !== 'Random') fail('Mobile compact label not Random');
  if (!(await p.locator('.random-short').isVisible()) || await p.locator('.random-full').isVisible()) fail('Random label responsive spans wrong');
  const barBefore = await p.locator('.approach-bar').evaluate((e) => e.getBoundingClientRect().height);
  const preMobile = await snap();
  await p.locator('#randomApproachBtn').click();
  await p.waitForTimeout(120);
  const mob = await snap();
  validateReady(mob, `${preMobile.scenario.runwayId}-${preMobile.scenario.variant}`);
  if ((await paused()) !== 'true') fail('Mobile random start not paused');
  const barAfter = await p.locator('.approach-bar').evaluate((e) => e.getBoundingClientRect().height);
  if (!near(barBefore, barAfter, 1) || barAfter > 56) fail(`Mobile header height changed with name: ${barBefore} -> ${barAfter}`);
  const mobEntry = await txt('#approachEntry');
  const mobFirst = mob.scenario.routePoints[0].name;
  if (!(await p.locator('#approachEntry').isVisible()) || !mobEntry.includes(mobFirst)) fail('Mobile route/fix not visible: ' + mobEntry);
  if (mobEntry.split(mobFirst).length - 1 !== 1) fail('Mobile first fix repeated instead of abbreviated: ' + mobEntry);
  if (!(await p.locator('#weatherBadge').isVisible()) || !/QNH/.test(await txt('#weatherBadge'))) fail('Weather not visible on mobile');
  if ((await p.locator('#toastStack .toast').count()) !== 0) fail('Mobile random launch left overlay toast over controls');
  const mobileLayout = await p.evaluate(() => {
    const ids = ['cockpit', 'sbHandle', 'flapHandle', 'pauseBtn', 'randomApproachBtn', 'plateBtn'];
    const vw = innerWidth, vh = innerHeight;
    const out = {};
    for (const id of ids) { const r = document.getElementById(id).getBoundingClientRect(); out[id] = { l: r.left, r: r.right, t: r.top, b: r.bottom, ok: r.left >= -0.5 && r.right <= vw + 0.5 && r.top >= -0.5 && r.bottom <= vh + 0.5 }; }
    out.stage = (() => { const r = document.getElementById('stage').getBoundingClientRect(); return { w: r.width, h: r.height }; })();
    out.transform = document.getElementById('cockpit').style.transform;
    return out;
  });
  for (const id of ['cockpit', 'sbHandle', 'flapHandle', 'pauseBtn', 'randomApproachBtn', 'plateBtn']) if (!mobileLayout[id].ok) fail('Mobile control offscreen: ' + id + ' ' + JSON.stringify(mobileLayout[id]));
  if (!/scale\(/.test(mobileLayout.transform)) fail('Cockpit not resized after mobile random pickup');

  // 320x640 narrow phone: all top-bar and approach controls stay on screen.
  await p.setViewportSize({ width: 320, height: 640 });
  await p.waitForTimeout(120);
  await p.locator('#randomApproachBtn').click();
  await p.waitForTimeout(80);
  const narrow = await p.evaluate(() => {
    const ids = ['modeGuided', 'modeFree', 'shortFinalBtn', 'pauseBtn', 'soundBtn', 'resetBtn', 'approachBtn', 'randomApproachBtn', 'plateBtn'];
    const vw = innerWidth;
    return ids.map((id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return { id, visible: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length), l: r.left, r: r.right, ok: r.left >= -0.5 && r.right <= vw + 0.5 && r.width > 0 }; });
  });
  for (const c of narrow) if (!c.visible || !c.ok) fail('Control missing/overflow at 320: ' + JSON.stringify(c));
  if ((await p.locator('#toastStack .toast').count()) !== 0) fail('320 random launch left toast overlay');
  if ((await paused()) !== 'true') fail('320 random start not paused');

  // Short final and manual chooser remain functional; legacy reset remains unpaused.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(80);
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(60);
  const shortS = await snap();
  if (!shortS.sim.shortFinalMode || shortS.state.mcp.modes.atMode !== 'MCP SPD') fail('Short final broken after random');
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(50);
  const backRandom = await snap();
  validateReady(backRandom, null);
  if ((await paused()) !== 'true') fail('Reset after random short final did not restore paused random');
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSX');
  await p.selectOption('#selTransition', 'IPTAS2F');
  await p.selectOption('#selStart', 'full');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(50);
  const manual = await snap();
  if (manual.scenario.random || manual.scenario.legacy || manual.scenario.title !== 'ILS X RWY 21') fail('Manual chooser changed');
  if ((await paused()) !== 'false') fail('Manual full start should run unpaused');
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(40);
  if ((await paused()) !== 'false') fail('Manual reset should remain unpaused');

  if (errors.length) {
    console.error(errors.slice(0, 20).join('\n'));
    await browser.close();
    process.exit(1);
  }
  console.log('random approach smoke ok');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
