/* Automatic runway exit and taxi-to-parking regression for the EHEH trainer.
 * Run: node tests/taxi.cjs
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

async function startShort03(page) {
  await page.locator('#approachBtn').click();
  await page.waitForTimeout(80);
  await page.locator('#selRunway').selectOption('03');
  await page.waitForTimeout(50);
  await page.locator('#selStart').selectOption('short');
  await page.waitForTimeout(50);
  await page.locator('#startApproach').click();
  await page.waitForTimeout(180);
}

async function pollToParked(page, timeout, errors) {
  const t0 = Date.now();
  const samples = [];
  let sawTaxi = false;
  let firstTaxi = null;
  let final = null;
  while (Date.now() - t0 < timeout) {
    const snap = await page.evaluate(() => {
      const s = window.__trainerSnapshot();
      const fp = document.getElementById('flightPanel');
      const t = (id) => (document.getElementById(id)?.textContent || '').trim();
      let chart = null;
      if (s.sim.taxi || s.sim.phase === 'taxi') {
        chart = window.EHEHTaxi.runwayToChart(
          s.scenario.runwayId,
          s.sim.runwayAlongNm * 1852,
          s.sim.runwayCrossNm * 1852
        );
      }
      return {
        phase: s.sim.phase,
        dataPhase: fp.dataset.phase,
        stand: s.sim.taxi ? s.sim.taxi.stand : null,
        exit: s.sim.taxi ? s.sim.taxi.exit : null,
        crossing: s.sim.taxi ? s.sim.taxi.crossing : null,
        parked: s.sim.taxi ? !!s.sim.taxi.parked : false,
        distanceM: s.sim.taxi ? s.sim.taxi.distanceM : null,
        lengthM: s.sim.taxi ? s.sim.taxi.lengthM : null,
        exitDistanceM: s.sim.taxi ? s.sim.taxi.exitDistanceM : null,
        runwaySpeedKt: s.sim.taxi && s.sim.taxi.runwaySpeedKt ? s.sim.taxi.runwaySpeedKt : null,
        targetKt: s.sim.taxi ? window.EHEHTaxi.targetSpeedKt(s.sim.taxi, s.sim.taxi.distanceM) : null,
        gs: s.sim.groundSpeed,
        t: s.sim.t,
        hdg: s.sim.hdg,
        yawRate: Number(s.sim.taxiYawRate) || 0,
        chart,
        x: s.sim.x, y: s.sim.y,
        touchdown: s.sim.touchdown ? {
          taxiing: !!s.sim.touchdown.taxiing,
          parked: !!s.sim.touchdown.parked,
          parkedStand: s.sim.touchdown.parkedStand || null,
          stopped: !!s.sim.touchdown.stopped
        } : null,
        title: fp.dataset.phase ? t('fpPhase') : '',
        mode: fp.dataset.phase ? t('fpMode') : '',
        remaining: fp.dataset.phase ? t('fpRemaining') : '',
        stats: fp.dataset.phase ? t('fpStats') : '',
        gsText: fp.dataset.phase ? t('fpGs') : '',
        caption: t('captionText'),
        restartVisible: !document.getElementById('landingRestart').hidden,
        atOn: document.getElementById('mcpAt').classList.contains('lit'),
        atText: t('mcpAt'),
        n1: parseFloat(t('eng1N1'))
      };
    });
    if (snap.phase === 'taxi') {
      sawTaxi = true;
      samples.push(snap);
      if (!firstTaxi && snap.dataPhase === 'taxi') firstTaxi = snap;
    } else if (snap.phase === 'stopped' && snap.dataPhase === 'stopped') {
      samples.push(snap);
      final = snap;
      return { sawTaxi, firstTaxi, samples, final };
    } else if (snap.phase === 'unsafe' || snap.phase === 'overrun') {
      if (errors) errors.push('ASSERT: landing ended in ' + snap.phase);
      return { sawTaxi, firstTaxi, samples, final: null };
    }
    await page.waitForTimeout(10);
  }
  return { sawTaxi, firstTaxi, samples, final: null };
}

async function expectedStandWorld(page, stand) {
  return await page.evaluate((stand) => {
    const s = window.__trainerSnapshot();
    const r = s.scenario;
    const geo = window.Runway.createGeometry({
      thr: r.runwayTHR, inboundTrueDeg: r.crs + 3, varDeg: 3,
      thrElevFt: r.thrElevFt, endElevFt: r.endElevFt,
      ldaM: r.ldaM, widthM: r.widthM, displacedM: r.displacedM,
      rdhFt: r.rdhFt, gsDeg: r.gsDeg,
      locHalfAngleDeg: r.locHalfAngleDeg, locHalfWidthFt: r.locHalfWidthFt
    });
    const st = window.EHEHTaxi.STANDS.find((x) => x.id === stand);
    const q = geo.chartToRunway(st.a, window.EHEHTaxi.STAND_STOP_C);
    const w = geo.fromRunway(q.alongM / 1852, q.crossM / 1852);
    return { x: w.x, y: w.y, standA: st.a };
  }, stand);
}

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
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

  /* 1. Static geometry and route invariants in the browser. */
  const geom = await p.evaluate(() => {
    const T = window.EHEHTaxi;
    const G = window.EHEH_GROUND;
    if (!T || !G) return { missing: true };
    const expectedStands = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12', 'S13', 'S14'];
    const standIds = T.STANDS.map((x) => x.id);
    const picks = [];
    for (let i = 0; i < 14; i++) picks.push(T.pickStand(() => (i + 0.5) / 14));
    const randomPicks = [];
    for (let i = 0; i < 300; i++) randomPicks.push(T.pickStand());
    const validStand = (s) => /^S([1-9]|1[0-4])$/.test(s || '');
    const exitCases = [
      ['21', 1183, 'R5'], ['21', 2300, 'R3'], ['21', 100, 'R7'], ['21', 10, null],
      ['03', 1817, 'L2'], ['03', 2850, 'L1'], ['03', 3000, null]
    ].map(([rw, a, expected]) => ({
      rw, a, expected,
      got: T.chooseExit(rw, a)
    }));
    const badExitIds = [];
    for (const rw of ['21', '03']) {
      for (const ex of T.EXITS[rw]) if (/^L[345]$/.test(ex.id)) badExitIds.push(rw + ':' + ex.id);
    }
    function pointInPoly(a, c, poly) {
      let inside = false;
      const n = poly.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = poly[2 * i], yi = poly[2 * i + 1];
        const xj = poly[2 * j], yj = poly[2 * j + 1];
        if (((yi > c) !== (yj > c)) && (a < (xj - xi) * (c - yi) / (yj - yi) + xi)) inside = !inside;
      }
      return inside;
    }
    function distSeg(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1, dy = y2 - y1;
      const l2 = dx * dx + dy * dy;
      let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
    }
    function nearPoly(a, c, poly, tol) {
      const n = poly.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        if (distSeg(a, c, poly[2 * j], poly[2 * j + 1], poly[2 * i], poly[2 * i + 1]) <= tol) return true;
      }
      return false;
    }
    function pavementOk(a, c) {
      for (const poly of G.pavement) {
        if (pointInPoly(a, c, poly) || nearPoly(a, c, poly, 0.35)) return true;
      }
      return false;
    }
    function stripOk(a, c) {
      return a >= -0.35 && a <= 3000 + 0.35 && Math.abs(c) <= 22.9 + 0.35;
    }
    const routeFailures = [];
    let routeCount = 0;
    for (const rwy of ['21', '03']) {
      for (const ex of T.EXITS[rwy]) {
        for (const st of T.STANDS) {
          routeCount++;
          const startA = rwy === '21' ? ex.a + 80 : ex.a - 80;
          const r = T.buildRoute({ runwayId: rwy, startA, startC: 0, exitId: ex.id, standId: st.id });
          const tag = `${rwy}:${ex.id}:${st.id}`;
          if (!r) { routeFailures.push(tag + ':null'); continue; }
          if (r.exit !== ex.id || r.stand !== st.id || r.runwayId !== rwy) routeFailures.push(tag + ':ids');
          if (r.crossing !== (rwy === '21' ? 'R2/L2' : null)) routeFailures.push(tag + ':crossing=' + r.crossing);
          const wantVia = rwy === '21' ? ex.id + ' · R2/L2' : ex.id;
          if (r.via !== wantVia) routeFailures.push(tag + ':via=' + r.via);
          if (r.speedKt !== 25) routeFailures.push(tag + ':speed=' + r.speedKt);
          if (Math.abs(r.points[0].a - startA) > 1e-6 || Math.abs(r.points[0].c) > 1e-6) routeFailures.push(tag + ':start');
          const last = r.points[r.points.length - 1];
          if (Math.abs(last.a - st.a) > 1e-6 || Math.abs(last.c - T.STAND_STOP_C) > 1e-6) routeFailures.push(tag + ':end');
          const endSample = T.sampleRoute(r, r.lengthM);
          if (!endSample || !endSample.done || Math.abs(endSample.a - st.a) > 1e-6 || Math.abs(endSample.c - T.STAND_STOP_C) > 1e-6) {
            routeFailures.push(tag + ':sampleEnd');
          }
          if (!(r.lengthM > 0) || r.cum[r.cum.length - 1] !== r.lengthM) routeFailures.push(tag + ':cum');
          let firstPositiveC = -1;
          let prevC = -Infinity;
          let bad = false;
          for (let d = 0; d <= r.lengthM + 0.0001; d += 1) {
            const dd = Math.min(d, r.lengthM);
            const q = T.sampleRoute(r, dd);
            if (!pavementOk(q.a, q.c) && !stripOk(q.a, q.c)) {
              routeFailures.push(`${tag}:offpave@${dd.toFixed(1)}=${q.a.toFixed(2)},${q.c.toFixed(2)}`);
              bad = true;
              break;
            }
            if (rwy === '21') {
              if (q.c > 1 && firstPositiveC < 0) firstPositiveC = dd;
              if (firstPositiveC < 0 && q.c > 1.0) { routeFailures.push(`${tag}:earlyL`); bad = true; break; }
            } else if (q.c < -1.0) {
              routeFailures.push(`${tag}:negativeC@${dd.toFixed(1)}`); bad = true; break;
            }
            prevC = q.c;
          }
          if (rwy === '21') {
            if (firstPositiveC < 0) routeFailures.push(tag + ':neverL');
            else {
              const q = T.sampleRoute(r, firstPositiveC);
              if (Math.abs(q.a - T.CROSSING_A) > 1.5) routeFailures.push(`${tag}:crossingA=${q.a.toFixed(2)}`);
              for (let d = firstPositiveC; d <= r.lengthM; d += 1) {
                if (T.sampleRoute(r, d).c < 0.9) { routeFailures.push(tag + ':reenteredR'); break; }
              }
            }
            if (Math.abs(r.points[0].c - (-158.6)) < 1e-6) routeFailures.push(tag + ':unexpected');
          }
        }
      }
    }
    // Explicit known normal cases.
    const normal21 = T.buildRoute({ runwayId: '21', startA: 1183, startC: 0, standId: 'S7' });
    const normal03 = T.buildRoute({ runwayId: '03', startA: 1817, startC: 0, standId: 'S7' });
    return {
      standIds, expectedStands, picks, randomPicks,
      exitCases, badExitIds, routeCount, routeFailures,
      normal21: normal21 ? { exit: normal21.exit, crossing: normal21.crossing, via: normal21.via } : null,
      normal03: normal03 ? { exit: normal03.exit, crossing: normal03.crossing, via: normal03.via } : null,
      constants: {
        speed: T.TAXI_SPEED_KT, halfWidth: T.RUNWAY_HALF_WIDTH_M,
        parallel: T.R_PARALLEL_C, crossing: T.CROSSING_A,
        taxilane: T.TAXILANE_C, stopC: T.STAND_STOP_C
      }
    };
  });
  if (geom.missing) fail('window.EHEHTaxi or EHEH_GROUND missing');
  else {
    console.log('geometry:', JSON.stringify({
      stands: geom.standIds.length, routes: geom.routeCount, failures: geom.routeFailures.slice(0, 12),
      normal21: geom.normal21, normal03: geom.normal03, constants: geom.constants
    }));
    if (JSON.stringify(geom.standIds) !== JSON.stringify(geom.expectedStands)) fail('Stand list/order wrong: ' + geom.standIds.join(','));
    if (geom.picks.some((s, i) => s !== geom.expectedStands[i])) fail('pickStand mapping not uniform: ' + geom.picks.join(','));
    if (geom.randomPicks.some((s) => !/^S([1-9]|1[0-4])$/.test(s || ''))) fail('pickStand returned invalid ID');
    if (new Set(geom.randomPicks).size < 8) fail('pickStand random distribution stuck: ' + new Set(geom.randomPicks).size);
    for (const c of geom.exitCases) {
      const got = c.got ? c.got.id : null;
      if (got !== c.expected) fail(`chooseExit(${c.rw}, ${c.a}) expected ${c.expected}, got ${got}`);
      if (c.expected && c.got && Math.abs(c.got.a - { R3: 2239, R5: 1107.5, R7: 15, L2: 2738.75, L1: 2984.25 }[c.expected]) > 1e-6) {
        fail(`chooseExit(${c.rw}, ${c.a}) wrong A`);
      }
    }
    if (geom.badExitIds.length) fail('Illegal L3/L4/L5 exit present: ' + geom.badExitIds.join(','));
    if (geom.routeFailures.length) fail('Route geometry failures: ' + geom.routeFailures.slice(0, 12).join('; '));
    if (!geom.normal21 || geom.normal21.exit !== 'R5' || geom.normal21.crossing !== 'R2/L2') fail('Normal RWY21 route wrong: ' + JSON.stringify(geom.normal21));
    if (!geom.normal03 || geom.normal03.exit !== 'L2' || geom.normal03.crossing !== null) fail('Normal RWY03 route wrong: ' + JSON.stringify(geom.normal03));
    if (geom.constants.speed !== 25 || geom.constants.halfWidth !== 22.5 || geom.constants.parallel !== -158.6 ||
        geom.constants.crossing !== 2738.75 || geom.constants.taxilane !== 331 || geom.constants.stopC !== 388.7) {
      fail('Taxi constants wrong: ' + JSON.stringify(geom.constants));
    }
  }

  /* 1a. Exact runway-exit hold distance and higher-speed runway taxi profile. */
  const runwayExit = await p.evaluate(() => {
    const T = window.EHEHTaxi;
    const r21 = T.buildRoute({ runwayId: '21', startA: 1900, startC: 0, exitId: 'R5', standId: 'S7' });
    const d21 = T.runwayVacateDistance(r21, 4);
    const q21 = T.sampleRoute(r21, d21);
    const r03 = T.buildRoute({ runwayId: '03', startA: 1817, startC: 0, exitId: 'L2', standId: 'S7' });
    const d03 = T.runwayVacateDistance(r03, 4);
    const q03 = T.sampleRoute(r03, d03);
    const fast = Object.assign({}, r03, { runwaySpeedKt: T.RUNWAY_SPEED_KT });
    return {
      d21, c21: q21 && q21.c, exit21: r21.exitDistanceM,
      d03, c03: q03 && q03.c, exit03: r03.exitDistanceM,
      slowMax: T.targetSpeedKt(r03, 0), fastStart: T.targetSpeedKt(fast, 0),
      fastNearExit: T.targetSpeedKt(fast, r03.exitDistanceM - 30),
      runwaySpeed: T.RUNWAY_SPEED_KT, minDistance: T.RUNWAY_SPEED_MIN_DISTANCE_M
    };
  });
  console.log('runway exit:', JSON.stringify(runwayExit));
  if (!(runwayExit.d21 > runwayExit.exit21 && runwayExit.d21 < runwayExit.exit21 + 40)) fail('RWY21 vacate hold not at exact exit: ' + JSON.stringify(runwayExit));
  if (Math.abs(Math.abs(runwayExit.c21) - (22.5 + 4)) > 0.2) fail('RWY21 vacate hold not on runway boundary: ' + runwayExit.c21);
  if (!(runwayExit.d03 > runwayExit.exit03 && runwayExit.d03 < runwayExit.exit03 + 40)) fail('RWY03 vacate hold not at exact exit: ' + JSON.stringify(runwayExit));
  if (Math.abs(Math.abs(runwayExit.c03) - (22.5 + 4)) > 0.2) fail('RWY03 vacate hold not on runway boundary: ' + runwayExit.c03);
  if (runwayExit.slowMax > 25.1) fail('Default taxi speed profile exceeded 25 kt: ' + runwayExit.slowMax);
  if (runwayExit.fastStart < 44 || runwayExit.fastStart > 45.2) fail('Fast runway profile did not keep 45 kt: ' + runwayExit.fastStart);
  if (!(runwayExit.fastNearExit <= 22)) fail('Fast runway profile did not slow near exit: ' + runwayExit.fastNearExit);

  /* 1b. Deterministic route planner/controller: anticipatory turn braking,
   * straight 25 kt, smooth accel/brake and continuous yaw limits. */
  const motion = await p.evaluate(() => {
    const T = window.EHEHTaxi;
    const routeCases = [
      { runwayId: '21', startA: 1183, startC: 0, exitId: 'R5', standId: 'S7' },
      { runwayId: '03', startA: 1817, startC: 0, exitId: 'L2', standId: 'S7' },
      { runwayId: '03', startA: 3064, startC: 0, exitId: 'L1', standId: 'S1' },
      { runwayId: '21', startA: 100, startC: 0, exitId: 'R7', standId: 'S14' }
    ];
    const routes = routeCases.map((cfg) => {
      const r = T.buildRoute(cfg);
      const kAt = (d) => T.targetSpeedKt(r, d);
      const L = r.lengthM;
      let firstLow = -1;
      for (let d = 0; d < L - 120; d++) if (kAt(d) < 14.5) { firstLow = d; break; }
      let minD = -1, minV = Infinity;
      if (firstLow >= 0) {
        for (let d = firstLow; d < Math.min(L - 100, firstLow + 200); d++) {
          const k = kAt(d);
          if (k < minV) { minV = k; minD = d; }
          else if (minV < 14.5 && k > 24.5 && d > minD + 10) break;
        }
      }
      let dropD = minD;
      while (dropD > 0 && kAt(dropD) < 24.95) dropD--;
      const anticipationM = minD >= 0 ? minD - dropD : 0;
      const speed30mBefore = minD >= 30 ? kAt(minD - 30) : null;
      let maxTarget = 0;
      for (let d = 0; d <= L; d += 1) maxTarget = Math.max(maxTarget, kAt(d));
      let d = 0, speed = 25, dt = 0.1, time = 0;
      let prevSpeed = speed, maxSpeedRate = 0, minActualTurn = Infinity, maxActualStraight = 0;
      for (let i = 0; i < 300000 && d < L - 0.01; i++) {
        const target = kAt(d);
        speed = T.stepTaxiSpeed(speed, target, dt);
        maxSpeedRate = Math.max(maxSpeedRate, Math.abs(speed - prevSpeed) / dt);
        prevSpeed = speed;
        d += speed * 0.514444 * dt;
        time += dt;
        if (d < L - 100 && target < 14.5) minActualTurn = Math.min(minActualTurn, speed);
        if (d > 200 && target > 24.9) maxActualStraight = Math.max(maxActualStraight, speed);
      }
      return {
        route: cfg, L, firstLow, minD, minV, anticipationM, speed30mBefore, maxTarget,
        minActualTurn, maxActualStraight, maxSpeedRate, finalD: d, time
      };
    });
    let heading = { hdg: 348, rate: 0, target: 12, maxJump: 0, maxRate: 0, maxAccel: 0 };
    for (let i = 0; i < 240; i++) {
      if (i === 20) heading.target = 100;
      if (i === 120) heading.target = 350;
      const next = T.stepTaxiHeading(heading.hdg, heading.target, heading.rate, 0.1);
      const diff = ((next.hdg - heading.hdg + 540) % 360) - 180;
      heading.maxJump = Math.max(heading.maxJump, Math.abs(diff));
      heading.maxRate = Math.max(heading.maxRate, Math.abs(next.yawRate));
      heading.maxAccel = Math.max(heading.maxAccel, Math.abs(next.yawRate - heading.rate) / 0.1);
      heading.hdg = next.hdg;
      heading.rate = next.yawRate;
    }
    return { routes, heading, limits: {
      accelKtS: T.TAXI_ACCEL_MPS2 / 0.514444,
      brakeKtS: T.TAXI_BRAKE_MPS2 / 0.514444,
      maxYawRate: T.TAXI_MAX_YAW_RATE_DPS,
      maxYawAccel: T.TAXI_MAX_YAW_ACCEL_DPS2
    } };
  });
  console.log('motion:', JSON.stringify(motion));
  for (const m of motion.routes) {
    const tag = `${m.route.runwayId}:${m.route.exitId}:${m.route.standId}`;
    if (!(m.minD > 0) || !(m.minV >= 9 && m.minV <= 14.5)) fail(`${tag} turn target speed not 10-14 kt: ${m.minV}`);
    if (!(m.anticipationM >= 40)) fail(`${tag} did not anticipate turn braking: ${m.anticipationM} m`);
    if (!(m.speed30mBefore <= 22)) fail(`${tag} still fast 30 m before turn: ${m.speed30mBefore}`);
    if (!(m.maxTarget >= 24.9)) fail(`${tag} straight target not ~25 kt: ${m.maxTarget}`);
    if (!(m.minActualTurn >= 8.5 && m.minActualTurn <= 14.5)) fail(`${tag} actual turn speed unsafe: ${m.minActualTurn}`);
    if (!(m.maxActualStraight >= 24.5)) fail(`${tag} did not resume ~25 kt on straight: ${m.maxActualStraight}`);
    if (m.maxSpeedRate > motion.limits.brakeKtS + 0.05) fail(`${tag} speed change jerk: ${m.maxSpeedRate}`);
    if (Math.abs(m.finalD - m.L) > 1) fail(`${tag} controller did not finish route: ${m.finalD}/${m.L}`);
  }
  if (motion.heading.maxRate > motion.limits.maxYawRate + 0.1) fail('Heading rate limit exceeded: ' + motion.heading.maxRate);
  if (motion.heading.maxAccel > motion.limits.maxYawAccel + 0.1) fail('Heading acceleration limit exceeded: ' + motion.heading.maxAccel);
  if (!(motion.heading.maxJump <= motion.limits.maxYawRate * 0.1 + 0.05)) fail('Frame heading jump too large: ' + motion.heading.maxJump);

  /* 2. RWY 21 short final: rollout -> taxi 25 kt -> park at a stand. */
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(100);
  const r21 = await pollToParked(p, 120000, errors);
  if (!r21.sawTaxi || !r21.firstTaxi) fail('RWY21 short final did not enter taxi phase');
  if (!r21.final) fail('RWY21 taxi did not finish parked at a stand');
  if (r21.firstTaxi) {
    const ft = r21.firstTaxi;
    console.log('RWY21 taxi:', JSON.stringify({
      phase: ft.phase, dataPhase: ft.dataPhase, stand: ft.stand, exit: ft.exit,
      crossing: ft.crossing, distance: ft.distanceM, length: ft.lengthM,
      samples: r21.samples.length
    }));
    if (ft.phase !== 'taxi' || ft.dataPhase !== 'taxi') fail('RWY21 did not taxi instead of stopping on runway');
    if (!/^S([1-9]|1[0-4])$/.test(ft.stand || '')) fail('RWY21 invalid stand: ' + ft.stand);
    if (!/^R[3-7]$/.test(ft.exit || '')) fail('RWY21 illegal exit: ' + ft.exit);
    if (ft.crossing !== 'R2/L2') fail('RWY21 crossing not R2/L2: ' + ft.crossing);
    const taxiSamples = r21.samples.filter((s) => s.phase === 'taxi');
    if (!taxiSamples.length) fail('RWY21 no taxi samples');
    const movingSamples = taxiSamples.filter((s) => s.distanceM < s.lengthM - 60 && s.distanceM > 30);
    const straightSamples = movingSamples.filter((s) => s.targetKt >= 24.9);
    if (!straightSamples.length) fail('RWY21 saw no planned straight segment');
    else if (straightSamples.every((s) => s.gs < 24 || s.gs > 25.6)) {
      fail('RWY21 straight taxi speed did not settle near 25 kt: ' + straightSamples.map((s) => s.gs.toFixed(1)).slice(0, 8).join(','));
    }
    const turnSamples = movingSamples.filter((s) => s.targetKt <= 14.5);
    if (!turnSamples.length) fail('RWY21 saw no planned turn segment');
    else if (turnSamples.some((s) => s.gs > 15.5)) {
      fail('RWY21 too fast in a turn: ' + turnSamples.map((s) => s.gs.toFixed(1)).slice(0, 8).join(','));
    }
    if (movingSamples.some((s) => s.gs <= 0 || s.gs > 25.6)) {
      fail('RWY21 taxi speed out of bounds: ' + movingSamples.map((s) => s.gs.toFixed(1)).slice(0, 8).join(','));
    }
    const minMoving = Math.min(...movingSamples.map((s) => s.gs));
    if (!(minMoving >= 8 && minMoving <= 14.5)) fail('RWY21 safe turn minimum speed wrong: ' + minMoving);
    let maxYawObserved = 0, maxYawAccelObserved = 0, maxYawRateStep = 0, maxHdgDelta = 0;
    for (let i = 1; i < taxiSamples.length; i++) {
      const a = taxiSamples[i - 1], b = taxiSamples[i];
      const dt = b.t - a.t;
      if (!(dt > 1e-6)) continue;
      const dh = ((b.hdg - a.hdg + 540) % 360) - 180;
      maxHdgDelta = Math.max(maxHdgDelta, Math.abs(dh));
      maxYawObserved = Math.max(maxYawObserved, Math.abs(dh) / dt);
      maxYawRateStep = Math.max(maxYawRateStep, Math.abs(b.yawRate));
      maxYawAccelObserved = Math.max(maxYawAccelObserved, Math.abs(b.yawRate - a.yawRate) / dt);
    }
    if (maxYawRateStep > 26.2) fail('RWY21 taxi yaw rate exceeded limit: ' + maxYawRateStep);
    if (maxYawObserved > 27.5) fail('RWY21 heading rate jumped between samples: ' + maxYawObserved);
    if (maxYawAccelObserved > 42) fail('RWY21 taxi yaw acceleration jerk: ' + maxYawAccelObserved);
    if (maxHdgDelta > 30) fail('RWY21 abrupt heading jump between samples: ' + maxHdgDelta);
    console.log('RWY21 taxi dynamics:', JSON.stringify({
      straightActive: straightSamples.filter((s) => s.gs >= 24).length,
      turnSamples: turnSamples.length, minMoving,
      maxYawRate: maxYawRateStep, maxYawAccel: maxYawAccelObserved, maxHdgDelta
    }));
    let maxD = -1, moved = false, sawR = false, sawApron = false, rThenL = false;
    for (const s of taxiSamples) {
      if (s.distanceM > maxD) { if (maxD >= 0 && s.distanceM > maxD + 0.1) moved = true; maxD = s.distanceM; }
      if (s.chart && s.chart.c < -100) sawR = true;
      if (sawR && s.chart && s.chart.c > 100) { sawApron = true; rThenL = true; }
      if (!sawR && s.chart && s.chart.c > 100) fail('RWY21 went to apron before R side');
    }
    if (!moved || !(maxD > 300)) fail('RWY21 aircraft did not taxi a useful distance');
    if (!sawR) fail('RWY21 taxi did not use R parallel taxiway (C<0 side)');
    if (!rThenL || !sawApron) fail('RWY21 taxi did not transition to apron (C>0 side)');
  }
  if (r21.final) {
    const ff = r21.final;
    const stand = ff.stand;
    const exp = await expectedStandWorld(p, stand);
    const distErr = Math.hypot(ff.x - exp.x, ff.y - exp.y);
    console.log('RWY21 parked:', JSON.stringify({
      phase: ff.phase, dataPhase: ff.dataPhase, stand, parked: ff.parked,
      gs: ff.gs, title: ff.title, mode: ff.mode, rem: ff.remaining,
      stats: ff.stats.slice(-120), caption: ff.caption, distErrNm: distErr,
      chart: ff.chart
    }));
    if (!/^S([1-9]|1[0-4])$/.test(stand || '')) fail('RWY21 parked invalid stand: ' + stand);
    if (ff.stand !== r21.firstTaxi.stand) fail('RWY21 parked stand changed during taxi');
    if (ff.phase !== 'stopped' || ff.dataPhase !== 'stopped') fail('RWY21 final phase not stopped');
    if (!ff.parked || !ff.touchdown || !ff.touchdown.parked) fail('RWY21 parked flag missing');
    if (ff.touchdown && (ff.touchdown.parkedStand !== stand || ff.touchdown.taxiing || !ff.touchdown.stopped)) {
      fail('RWY21 touchdown park flags wrong: ' + JSON.stringify(ff.touchdown));
    }
    if (ff.gs !== 0 || ff.gsText !== '0 kt') fail('RWY21 parked speed not zero: ' + ff.gs + '/' + ff.gsText);
    if (!(distErr < 0.0003)) fail('RWY21 parked position not at stand stop: ' + distErr);
    if (ff.chart && (Math.abs(ff.chart.a - exp.standA) > 0.5 || Math.abs(ff.chart.c - 388.7) > 0.5)) {
      fail('RWY21 parked chart position wrong: ' + JSON.stringify(ff.chart));
    }
    if (ff.title !== `PARKED · ${stand}`) fail('RWY21 parked title wrong: ' + ff.title);
    if (ff.mode !== `PARKED · ${stand}`) fail('RWY21 parked mode wrong: ' + ff.mode);
    if (ff.remaining !== `${stand} · PARKED`) fail('RWY21 parked remaining wrong: ' + ff.remaining);
    if (!new RegExp('STATUS PARKED ' + stand + '(\\s|$)').test(ff.stats)) fail('RWY21 parked status missing: ' + ff.stats);
    if (ff.caption !== `Parked ${stand}`) fail('RWY21 parked caption wrong: ' + ff.caption);
    if (!ff.restartVisible) fail('RWY21 restart final hidden at parked');
    if (!ff.atOn && ff.atText !== 'A/T OFF') fail('RWY21 parked A/T state wrong');
    if (!(ff.n1 >= 22 && ff.n1 <= 30)) fail('RWY21 parked engines not at ground idle: ' + ff.n1);
  }

  /* 3. Reset during taxi returns to home with taxi cleared and panel hidden. */
  if (r21.final) {
    await p.locator('#landingRestart').click();
    await p.waitForTimeout(100);
    const taxiAgain = await waitFor(p, async () => (await attr(p, '#flightPanel', 'data-phase')) === 'taxi', 40000, 15);
    if (!taxiAgain) fail('Restart final did not reach taxi for reset check');
    else {
      const before = await p.evaluate(() => ({ phase: window.__trainerSnapshot().sim.phase, taxi: !!window.__trainerSnapshot().sim.taxi }));
      if (before.phase !== 'taxi' || !before.taxi) fail('Taxi state not active before reset');
      await p.locator('#resetBtn').click();
      await p.waitForTimeout(160);
      const afterReset = await p.evaluate(() => {
        const s = window.__trainerSnapshot();
        const fp = document.getElementById('flightPanel');
        return {
          phase: s.sim.phase,
          taxi: s.sim.taxi,
          guided: document.getElementById('modeGuided').classList.contains('active'),
          fpHidden: fp.hidden,
          title: (document.getElementById('fpPhase')?.textContent || '').trim()
        };
      });
      console.log('reset during taxi:', JSON.stringify(afterReset));
      if (afterReset.phase !== 'air' || afterReset.taxi !== null) fail('Reset during taxi did not clear taxi: ' + JSON.stringify(afterReset));
      if (!afterReset.guided || !afterReset.fpHidden) fail('Reset during taxi did not return to guided/home');
    }
  }

  /* 4. RWY 03 short final: rollout -> taxi via L2/L1 -> parked. */
  await startShort03(p);
  const r03 = await pollToParked(p, 120000, errors);
  if (!r03.sawTaxi || !r03.firstTaxi) fail('RWY03 short final did not enter taxi phase');
  if (!r03.final) fail('RWY03 taxi did not finish parked at a stand');
  if (r03.firstTaxi) {
    const ft = r03.firstTaxi;
    console.log('RWY03 taxi:', JSON.stringify({
      phase: ft.phase, dataPhase: ft.dataPhase, stand: ft.stand, exit: ft.exit,
      crossing: ft.crossing, samples: r03.samples.length
    }));
    if (ft.phase !== 'taxi' || ft.dataPhase !== 'taxi') fail('RWY03 did not taxi instead of stopping on runway');
    if (!['L2', 'L1'].includes(ft.exit)) fail('RWY03 illegal exit: ' + ft.exit);
    if (ft.crossing !== null) fail('RWY03 crossing must be null: ' + ft.crossing);
    if (!/^S([1-9]|1[0-4])$/.test(ft.stand || '')) fail('RWY03 invalid stand: ' + ft.stand);
    const badC = r03.samples.filter((s) => s.phase === 'taxi' && s.distanceM > 30 && s.chart && s.chart.c < -1.0);
    if (badC.length) fail('RWY03 taxi entered negative R side: ' + JSON.stringify(badC[0].chart));
    const fastSamples = r03.samples.filter((s) => s.phase === 'taxi' && s.runwaySpeedKt && s.runwaySpeedKt > 25);
    if (!fastSamples.length) fail('RWY03 long runway taxi did not use higher runway speed');
    else {
      const maxGs = Math.max(...fastSamples.map((s) => s.gs));
      if (maxGs < 38) fail('RWY03 runway taxi speed did not stay up: ' + maxGs);
      const nearExit = fastSamples.filter((s) => s.distanceM >= (s.exitDistanceM || 0) - 80);
      if (!nearExit.length || Math.min(...nearExit.map((s) => s.gs)) > 20) {
        fail('RWY03 did not reduce speed near the exit: ' + JSON.stringify(nearExit.map((s) => +s.gs.toFixed(1)).slice(0, 8)));
      }
    }
  }
  if (r03.final) {
    const ff = r03.final;
    const stand = ff.stand;
    const exp = await expectedStandWorld(p, stand);
    const distErr = Math.hypot(ff.x - exp.x, ff.y - exp.y);
    console.log('RWY03 parked:', JSON.stringify({
      phase: ff.phase, dataPhase: ff.dataPhase, stand, parked: ff.parked,
      title: ff.title, mode: ff.mode, rem: ff.remaining, distErrNm: distErr
    }));
    if (!/^S([1-9]|1[0-4])$/.test(stand || '')) fail('RWY03 parked invalid stand: ' + stand);
    if (ff.phase !== 'stopped' || ff.dataPhase !== 'stopped') fail('RWY03 final phase not stopped');
    if (!ff.parked || !ff.touchdown || !ff.touchdown.parked) fail('RWY03 parked flag missing');
    if (ff.gs !== 0) fail('RWY03 parked speed not zero: ' + ff.gs);
    if (!(distErr < 0.0003)) fail('RWY03 parked position not at stand stop: ' + distErr);
    if (ff.title !== `PARKED · ${stand}`) fail('RWY03 parked title wrong: ' + ff.title);
    if (ff.caption !== `Parked ${stand}`) fail('RWY03 parked caption wrong: ' + ff.caption);
  }

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
