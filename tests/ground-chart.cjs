/* Regression test for the official EHEH ground-chart layout in the outside view.
 * Run: node tests/ground-chart.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

async function waitFor(p, fn, timeout = 20000, interval = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await p.waitForTimeout(interval);
  }
  return false;
}

async function startShort(page, runway) {
  if (runway === '03') {
    await page.locator('#approachBtn').click();
    await page.waitForTimeout(80);
    await page.locator('#selRunway').selectOption('03');
    await page.waitForTimeout(50);
    await page.locator('#selStart').selectOption('short');
    await page.waitForTimeout(50);
    await page.locator('#startApproach').click();
    await page.waitForTimeout(180);
  } else {
    await page.locator('#shortFinalBtn').click();
    await page.waitForTimeout(120);
  }
  const phase = await page.locator('#flightPanel').getAttribute('data-phase');
  if (phase !== 'air') throw new Error(`Expected air phase, got ${phase}`);
  await page.locator('#pauseBtn').click();
  await page.waitForTimeout(90);
  const info = await page.evaluate(() => {
    const s = window.__trainerSnapshot();
    const c = document.getElementById('outsideCanvas');
    const ctx = c.getContext('2d');
    const mobile = window.matchMedia('(max-width: 820px)').matches;
    const maskH = mobile ? c.height : 122;
    return { runway: s.scenario.runwayId, size: [c.width, c.height], maskH };
  });
  if (info.runway !== runway) throw new Error(`Expected RWY ${runway}, got ${info.runway}`);
  return info;
}

async function measureLayout(page, expectedRunway) {
  return await page.evaluate((expectedRunway) => {
    const s = window.__trainerSnapshot();
    const r = s.scenario;
    const sim = s.sim;
    const mobile = window.matchMedia('(max-width: 820px)').matches;
    const geo = window.Runway.createGeometry({
      thr: r.runwayTHR, inboundTrueDeg: r.crs + 3, varDeg: 3,
      thrElevFt: r.thrElevFt, endElevFt: r.endElevFt,
      ldaM: r.ldaM, widthM: r.widthM, displacedM: r.displacedM,
      rdhFt: r.rdhFt, gsDeg: r.gsDeg,
      locHalfAngleDeg: r.locHalfAngleDeg, locHalfWidthFt: r.locHalfWidthFt
    });
    const tr = geo.toRunway(sim.x, sim.y);
    const raFt = Math.max(0, sim.alt - geo.surfaceElevFt(tr.alongNm));
    // Measure chart geometry and landmarks in clear air; live weather varies.
    const pose = {
      x: sim.x, y: sim.y, altFt: sim.alt, hdgMag: sim.hdg,
      pitchDeg: sim.pitch, rollDeg: sim.roll, raFt,
      gsAngleDeg: sim.gsAngleDeg || 0, lightsOn: true, weather: null
    };
    const W = mobile ? 480 : 1320;
    const H = mobile ? 132 : 840;
    const maskH = mobile ? H : 122;
    function renderWithGround(ground) {
      const saved = window.EHEH_GROUND;
      window.EHEH_GROUND = ground;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const view = window.Runway.createView(c);
      view.draw(geo, pose, { mobile });
      const data = c.getContext('2d').getImageData(0, 0, W, maskH).data;
      window.EHEH_GROUND = saved;
      return data;
    }
    const G = window.EHEH_GROUND;
    const withChart = renderWithGround(G);
    const withoutChart = renderWithGround(null);
    const noBuildings = renderWithGround(Object.assign({}, G, { buildings: [] }));
    let chartPixels = 0, massingPixels = 0, towerBeaconPixels = 0;
    for (let i = 0; i < withChart.length; i += 4) {
      const dr = withChart[i] - withoutChart[i];
      const dg = withChart[i + 1] - withoutChart[i + 1];
      const db = withChart[i + 2] - withoutChart[i + 2];
      const chartDiff = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
      if (chartDiff > 12) chartPixels++;
      const massDiff = Math.abs(withChart[i] - noBuildings[i]) +
        Math.abs(withChart[i + 1] - noBuildings[i + 1]) +
        Math.abs(withChart[i + 2] - noBuildings[i + 2]);
      if (massDiff > 12) massingPixels++;
      if (chartDiff > 12 && withChart[i] > 170 &&
          withChart[i] > withChart[i + 1] * 1.5 &&
          withChart[i] > withChart[i + 2] * 1.4) {
        towerBeaconPixels++;
      }
    }
    let hash = 0;
    for (let i = 0; i < withChart.length; i += 13) hash = (hash * 31 + withChart[i]) >>> 0;
    const appCanvas = document.getElementById('outsideCanvas');
    const appData = appCanvas.getContext('2d').getImageData(0, 0, appCanvas.width, maskH).data;
    let appNonSky = 0;
    for (let i = 0; i < appData.length; i += 4) {
      if (appData[i] + appData[i + 1] + appData[i + 2] < 690 && appData[i + 3] > 0) appNonSky++;
    }
    return {
      geoRunway: geo.runwayId, runway: r.runwayId, mobile, maskH,
      appSize: [appCanvas.width, appCanvas.height],
      chartPixels, massingPixels, towerBeaconPixels, appNonSky, hash
    };
  }, expectedRunway);
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium',
    args: ['--no-sandbox']
  });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);

  try {
    /* 1. Data and calibration invariants (independent of app state). */
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently/.test(m.text())) {
        errors.push(m.type() + ': ' + m.text());
      }
    });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(100);

    const inv = await page.evaluate(() => {
      const G = window.EHEH_GROUND;
      const R = window.Runway;
      if (!G || !G.meta || !Array.isArray(G.pavement) || !Array.isArray(G.buildings) || !Array.isArray(G.lines)) {
        return { missing: true };
      }
      const geo = (inboundTrueDeg) => R.createGeometry({
        thr: { x: 0, y: 0 }, inboundTrueDeg, varDeg: 3,
        thrElevFt: 67, endElevFt: 74, ldaM: 2757, widthM: 45,
        displacedM: 244, rdhFt: 50, gsDeg: 3
      });
      const g03 = geo(35), g21 = geo(215);
      const thr03 = R.chartToRunway(g03, 243, 0);
      const thr21 = R.chartToRunway(g21, 2757, 0);
      const a = R.chartToRunway(g03, 1000, 100);
      const b = R.chartToRunway(g21, 1000, 100);
      const start = R.chartToRunway(g03, 0, 0).alongM;
      const end = R.chartToRunway(g03, 3000, 0).alongM;
      let pavMinC = Infinity, pavMaxC = -Infinity, pavMinA = Infinity, pavMaxA = -Infinity;
      for (const poly of G.pavement) {
        for (let i = 0; i + 1 < poly.length; i += 2) {
          const am = poly[i], cm = poly[i + 1];
          if (am < pavMinA) pavMinA = am;
          if (am > pavMaxA) pavMaxA = am;
          if (cm < pavMinC) pavMinC = cm;
          if (cm > pavMaxC) pavMaxC = cm;
        }
      }
      const bounds = G.meta.bounds && G.meta.bounds.pavement;
      const L = R.buildGroundLayout(g21);
      const rawBBoxes = new Set();
      let rawTotalPts = 0, rawMaxPts = 0;
      for (const b of G.buildings) {
        let a0 = Infinity, c0 = Infinity, a1 = -Infinity, c1 = -Infinity;
        for (let i = 0; i + 1 < b.p.length; i += 2) {
          a0 = Math.min(a0, b.p[i]); a1 = Math.max(a1, b.p[i]);
          c0 = Math.min(c0, b.p[i + 1]); c1 = Math.max(c1, b.p[i + 1]);
        }
        rawBBoxes.add(Math.round(a0) + '|' + Math.round(c0) + '|' + Math.round(a1) + '|' + Math.round(c1));
        const n = b.p.length / 2;
        rawTotalPts += n;
        if (n > rawMaxPts) rawMaxPts = n;
      }
      const layoutPts = L ? L.buildings.reduce((s, b) => s + b.pts.length / 2, 0) : 0;
      const layoutMaxPts = L ? Math.max(...L.buildings.map((b) => b.pts.length / 2)) : 0;
      const heights = (pred) => L.buildings.filter(pred).map((b) => b.hM);
      const largeH = heights((b) => b.areaM2 >= 2000);
      const mediumH = heights((b) => b.areaM2 >= 500 && b.areaM2 < 2000);
      const smallH = heights((b) => b.areaM2 < 500);
      const T = L.tower;
      const layout3d = L ? {
        rawBuildingCount: G.buildings.length,
        rawUniqueBBoxes: rawBBoxes.size,
        layoutBuildingCount: L.buildings.length,
        deduped: L.buildings.length === rawBBoxes.size && rawBBoxes.size < G.buildings.length,
        verticesPreserved: layoutMaxPts === rawMaxPts && layoutPts > rawTotalPts - 20 && layoutPts <= rawTotalPts,
        heights: {
          largeMin: Math.min(...largeH), largeMax: Math.max(...largeH),
          mediumMin: Math.min(...mediumH), mediumMax: Math.max(...mediumH),
          smallMin: Math.min(...smallH), smallMax: Math.max(...smallH),
          distinct: new Set(L.buildings.map((b) => Math.round(b.hM * 10))).size
        },
        roofTypes: Array.from(new Set(L.buildings.map((b) => b.roofType))).sort(),
        gableRidgeOk: L.buildings.filter((b) => b.roofType === 'gable')
          .every((b) => b.ridgeM >= 2 && b.ridge && b.ridge.r0 && b.ridge.r1),
        flatDetailCount: L.buildings.filter((b) => b.roofType === 'flat' && b.details.length > 0).length,
        shadowsOk: L.buildings.every((b) => b.shadowPts && b.shadowPts.length >= 8 && b.contactPts && b.contactPts.length >= 8),
        tower: T ? {
          chartA: T.chartA, chartC: T.chartC, totalM: T.totalM, hFt: T.hFt,
          hasShadow: !!(T.shadowPts && T.shadowPts.length >= 8),
          hasContact: !!(T.contactPts && T.contactPts.length >= 8)
        } : null
      } : null;
      return {
        source: G.meta.source, units: G.meta.units,
        counts: { pavement: G.pavement.length, buildings: G.buildings.length, lines: G.lines.length },
        metaRunway: G.meta.runway,
        bounds,
        boundsWestEast: !!(bounds && bounds[1] < 0 && bounds[3] > 0 && pavMinC < -400 && pavMaxC > 400),
        thr03, thr21,
        methodMatches: typeof g03.chartToRunway === 'function' &&
          g03.chartToRunway(1000, 100).alongM === a.alongM &&
          g03.chartToRunway(1000, 100).crossM === a.crossM,
        orientationFlip: a.crossM > 0 && b.crossM < 0 && Math.abs(a.crossM + b.crossM) < 1e-9,
        lengthNm: Math.abs(end - start) * R.M_TO_NM,
        expectedLengthNm: 3000 / 1852,
        g03Id: g03.runwayId, g21Id: g21.runwayId,
        layout3d
      };
    });
    if (inv.missing) fail('window.EHEH_GROUND missing required arrays/meta');
    else {
      console.log('data:', JSON.stringify({
        counts: inv.counts, metaRunway: inv.metaRunway,
        boundsWestEast: inv.boundsWestEast, lengthNm: inv.lengthNm,
        layout3d: inv.layout3d
      }));
      if (!inv.source || !/EHEH/.test(inv.source)) fail('Ground chart source missing');
      if (inv.units !== 'metres') fail('Ground chart units are not metres');
      if (inv.counts.pavement < 29 || inv.counts.buildings < 46 || inv.counts.lines < 293) fail('Ground chart counts lower than expected: ' + JSON.stringify(inv.counts));
      if (!inv.metaRunway || inv.metaRunway.lengthM !== 3000 || inv.metaRunway.trueCourseDeg !== 35 ||
          inv.metaRunway.widthM !== 45 || inv.metaRunway.threshold21AlongM !== 2757) fail('Calibration metadata wrong: ' + JSON.stringify(inv.metaRunway));
      if (Math.abs(inv.thr03.alongM) > 1e-9 || Math.abs(inv.thr03.crossM) > 1e-9) fail('THR03 calibration wrong: ' + JSON.stringify(inv.thr03));
      if (Math.abs(inv.thr21.alongM) > 1e-9 || Math.abs(inv.thr21.crossM) > 1e-9) fail('THR21 calibration wrong: ' + JSON.stringify(inv.thr21));
      if (inv.g03Id !== '03' || inv.g21Id !== '21') fail('Geometry runway id detection wrong');
      if (!inv.methodMatches) fail('geo.chartToRunway method does not match helper');
      if (!inv.orientationFlip) fail('Chart cross axis did not flip sign between RWY 03 and RWY 21');
      if (Math.abs(inv.lengthNm - inv.expectedLengthNm) > 1e-9) fail('Chart 3000 m runway length mismatch: ' + inv.lengthNm);
      if (!inv.boundsWestEast) fail('Pavement bounds do not include both west and east aprons: ' + JSON.stringify(inv.bounds));
      const d3 = inv.layout3d;
      if (!d3) fail('Runway.buildGroundLayout returned no layout');
      else {
        if (!d3.deduped) fail('Duplicate building footprints were not deduplicated: ' + JSON.stringify(d3));
        if (!d3.verticesPreserved) fail('Exact building footprint vertices were not preserved');
        if (d3.heights.distinct < 4) fail('Building heights lack variation: ' + d3.heights.distinct);
        if (!(d3.heights.largeMin >= 14 && d3.heights.largeMax <= 24)) fail('Large building height range wrong: ' + JSON.stringify(d3.heights));
        if (!(d3.heights.mediumMin >= 8 && d3.heights.mediumMax <= 14)) fail('Medium building height range wrong: ' + JSON.stringify(d3.heights));
        if (!(d3.heights.smallMin >= 4 && d3.heights.smallMax <= 8)) fail('Small building height range wrong: ' + JSON.stringify(d3.heights));
        if (!d3.roofTypes.includes('gable') || !d3.roofTypes.includes('flat') || !d3.roofTypes.includes('pitched')) {
          fail('Roof forms missing: ' + JSON.stringify(d3.roofTypes));
        }
        if (!d3.gableRidgeOk) fail('Gabled hangars missing raised ridged roofs');
        if (d3.flatDetailCount < 1) fail('Flat roofs missing detail/HVAC geometry');
        if (!d3.shadowsOk) fail('Building shadows/contact darkening geometry missing');
        if (!d3.tower) fail('EHEH control tower landmark missing');
        else {
          if (d3.tower.chartA < 1598 || d3.tower.chartA > 1654 || d3.tower.chartC < 361 || d3.tower.chartC > 411) {
            fail('Tower not placed at TWR cluster: ' + JSON.stringify(d3.tower));
          }
          if (!(d3.tower.totalM >= 38 && d3.tower.totalM <= 52) || d3.tower.hFt < 120) fail('Tower height wrong: ' + JSON.stringify(d3.tower));
          if (!d3.tower.hasShadow || !d3.tower.hasContact) fail('Tower shadow geometry missing');
        }
      }
    }

    /* 2. Desktop short-final rendering, both runways. */
    const results = {};
    const info21 = await startShort(page, '21');
    results.desktop21 = await measureLayout(page, '21');
    await page.locator('#pauseBtn').click();
    await page.waitForTimeout(80);

    await page.locator('#approachBtn').click();
    await page.waitForTimeout(80);
    await page.locator('#selRunway').selectOption('03');
    await page.waitForTimeout(50);
    await page.locator('#selStart').selectOption('short');
    await page.waitForTimeout(50);
    await page.locator('#startApproach').click();
    await page.waitForTimeout(180);
    await page.locator('#pauseBtn').click();
    await page.waitForTimeout(90);
    results.desktop03 = await measureLayout(page, '03');
    console.log('desktop:', JSON.stringify({ info21, r21: results.desktop21, r03: results.desktop03 }));
    for (const key of ['desktop21', 'desktop03']) {
      const r = results[key];
      if (r.appSize[0] !== 1320 || r.appSize[1] < 840 || r.appSize[1] > 840 + 279) fail(key + ' desktop canvas size wrong: ' + r.appSize);
      if (r.chartPixels < 500) fail(key + ' chart layout not visibly drawn: ' + r.chartPixels);
      if (r.massingPixels < 200) fail(key + ' 3D building massing/shadows not visible: ' + r.massingPixels);
      if (r.towerBeaconPixels < 2) fail(key + ' tower beacon landmark not visible: ' + r.towerBeaconPixels);
      if (r.appNonSky < 1000) fail(key + ' app canvas has no visible airport pixels: ' + r.appNonSky);
    }
    if (results.desktop21.hash === results.desktop03.hash) fail('RWY 03 and RWY 21 desktop views are identical');
    await ctx.close();

    /* 3. Mobile 480x132 short-final rendering, both runways. */
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 });
    await mctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
    const mpage = await mctx.newPage();
    mpage.on('console', (m) => {
      if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently/.test(m.text())) {
        errors.push('mobile ' + m.type() + ': ' + m.text());
      }
    });
    mpage.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
    await mpage.goto(URL, { waitUntil: 'networkidle' });
    await mpage.waitForTimeout(100);
    const minfo = await startShort(mpage, '21');
    results.mobile21 = await measureLayout(mpage, '21');
    await mpage.locator('#pauseBtn').click();
    await mpage.waitForTimeout(80);

    await mpage.locator('#approachBtn').click();
    await mpage.waitForTimeout(80);
    await mpage.locator('#selRunway').selectOption('03');
    await mpage.waitForTimeout(50);
    await mpage.locator('#selStart').selectOption('short');
    await mpage.waitForTimeout(50);
    await mpage.locator('#startApproach').click();
    await mpage.waitForTimeout(180);
    await mpage.locator('#pauseBtn').click();
    await mpage.waitForTimeout(90);
    results.mobile03 = await measureLayout(mpage, '03');
    console.log('mobile:', JSON.stringify({ minfo, r21: results.mobile21, r03: results.mobile03 }));
    for (const key of ['mobile21', 'mobile03']) {
      const r = results[key];
      if (r.appSize[0] !== 480 || r.appSize[1] !== 132) fail(key + ' mobile canvas size wrong: ' + r.appSize);
      if (!r.mobile) fail(key + ' mobile media query did not activate');
      if (r.chartPixels < 300) fail(key + ' chart layout not visibly drawn on mobile: ' + r.chartPixels);
      if (r.massingPixels < 120) fail(key + ' mobile 3D building massing/shadows not visible: ' + r.massingPixels);
      if (r.towerBeaconPixels < 2) fail(key + ' mobile tower beacon landmark not visible: ' + r.towerBeaconPixels);
      if (r.appNonSky < 1000) fail(key + ' mobile app canvas has no visible airport pixels: ' + r.appNonSky);
    }
    if (results.mobile21.hash === results.mobile03.hash) fail('RWY 03 and RWY 21 mobile views are identical');
    await mctx.close();
  } catch (err) {
    fail('exception: ' + (err && err.stack || err));
  }

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
