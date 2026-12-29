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
    const pose = {
      x: sim.x, y: sim.y, altFt: sim.alt, hdgMag: sim.hdg,
      pitchDeg: sim.pitch, rollDeg: sim.roll, raFt,
      gsAngleDeg: sim.gsAngleDeg || 0, lightsOn: true, weather: r.weather
    };
    const W = mobile ? 480 : 1320;
    const H = mobile ? 132 : 840;
    const maskH = mobile ? H : 122;
    function render(withGround) {
      const saved = window.EHEH_GROUND;
      if (!withGround) window.EHEH_GROUND = null;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const view = window.Runway.createView(c);
      view.draw(geo, pose, { mobile });
      const data = c.getContext('2d').getImageData(0, 0, W, maskH).data;
      window.EHEH_GROUND = saved;
      return data;
    }
    const withChart = render(true);
    const withoutChart = render(false);
    let chartPixels = 0;
    for (let i = 0; i < withChart.length; i += 4) {
      const d = Math.abs(withChart[i] - withoutChart[i]) +
        Math.abs(withChart[i + 1] - withoutChart[i + 1]) +
        Math.abs(withChart[i + 2] - withoutChart[i + 2]);
      if (d > 12) chartPixels++;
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
      chartPixels, appNonSky, hash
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
        g03Id: g03.runwayId, g21Id: g21.runwayId
      };
    });
    if (inv.missing) fail('window.EHEH_GROUND missing required arrays/meta');
    else {
      console.log('data:', JSON.stringify({
        counts: inv.counts, metaRunway: inv.metaRunway,
        boundsWestEast: inv.boundsWestEast, lengthNm: inv.lengthNm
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
      if (r.appSize[0] !== 1320 || r.appSize[1] !== 840) fail(key + ' desktop canvas size wrong: ' + r.appSize);
      if (r.chartPixels < 500) fail(key + ' chart layout not visibly drawn: ' + r.chartPixels);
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
