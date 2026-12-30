/* Focused desktop tower-view regression.
 * Run: node tests/tower-view.cjs
 * Optional URL=http://127.0.0.1:4173/index.html node tests/tower-view.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

async function waitFor(page, fn, timeout = 10000, interval = 25) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await page.waitForTimeout(interval);
  }
  return false;
}

async function canvasScan(page) {
  return await page.evaluate(() => {
    const c = document.getElementById('towerCanvas');
    if (!c) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let sky = 0, green = 0, gray = 0, bright = 0, dark = 0, colors = 0;
    let hash = 0;
    const palette = new Set();
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (l < 70) dark++;
      if (l > 190) bright++;
      if (g > r + 5 && g > b + 5) green++;
      if (Math.abs(r - g) < 14 && Math.abs(g - b) < 16 && l > 35 && l < 190) gray++;
      if (b > r + 8 && b > g) sky++;
      palette.add((r >> 4) + ',' + (g >> 4) + ',' + (b >> 4));
      if ((i / 4) % 17 === 0) hash = (hash * 31 + r + g * 3 + b * 7) >>> 0;
    }
    colors = palette.size;
    return { width: c.width, height: c.height, sky, green, gray, bright, dark, colors, hash };
  });
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);

  try {
    /* 1. Desktop sidebar integration, fixed tower camera and rendering. */
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
    const page = await ctx.newPage();
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    page.on('console', (m) => {
      if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently|AudioContext/.test(m.text())) {
        errors.push('desktop console ' + m.type() + ': ' + m.text());
      }
    });
    page.on('pageerror', (e) => errors.push('desktop pageerror: ' + e.message));
    await page.goto(URL, { waitUntil: 'networkidle' });
    if (!await waitFor(page, async () => await page.evaluate(() => !!(window.TowerView && window.TowerView.snapshot().initialized)))) {
      fail('Tower view did not initialize on desktop');
    }
    if (/^file:/i.test(URL) && requests.some((u) => /^https?:/i.test(u))) {
      fail('Offline tower view made network requests: ' + requests.filter((u) => /^https?:/i.test(u)).join(', '));
    }

    const layout = await page.evaluate(() => {
      const rect = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
      const panel = document.getElementById('towerPanel');
      const side = document.getElementById('sidePanel');
      const body = document.getElementById('sideBody');
      const canvas = document.getElementById('towerCanvas');
      const outside = document.getElementById('outsideCanvas');
      return {
        panel: rect(panel), side: rect(side), body: rect(body), canvas: rect(canvas),
        outside: { w: outside.width, h: outside.height },
        panelInBody: !!panel.closest('.side-body'),
        panelDisplay: getComputedStyle(panel).display,
        bodyOverflow: getComputedStyle(body).overflowY,
        focusCard: !!document.getElementById('focusCard'),
        checklist: !!document.getElementById('checklistList'),
        meta: document.getElementById('towerMeta').textContent.trim(),
        cameraDisplay: getComputedStyle(document.getElementById('cameraBtn')).display,
        mobilePanelDisplay: getComputedStyle(document.getElementById('mobileTowerPanel')).display,
        hdg: document.getElementById('towerHdg').textContent.trim(),
        alt: document.getElementById('towerAlt').textContent.trim(),
        gs: document.getElementById('towerGs').textContent.trim(),
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight
      };
    });
    if (layout.panelDisplay === 'none') fail('Tower panel hidden on desktop');
    if (layout.panelInBody) fail('Tower panel is inside the scrolling side body');
    if (layout.panel.t < 0 || layout.panel.b > 900 || layout.panel.l < 0 || layout.panel.r > 1440) {
      fail('Tower panel not visible without scrolling: ' + JSON.stringify(layout.panel));
    }
    if (layout.panel.h > 190 || layout.panel.w < 280) fail('Tower panel not compact: ' + JSON.stringify(layout.panel));
    if (layout.body.h < 120 || layout.bodyOverflow !== 'auto') fail('Sidebar checklist body lost usable scroll access: ' + JSON.stringify(layout.body));
    if (!layout.focusCard || !layout.checklist) fail('Sidebar checklist content missing');
    if (layout.outside.w !== 1320 || layout.outside.h < 840) fail('Main outside view changed size: ' + JSON.stringify(layout.outside));
    if (layout.scrollW !== 1440 || layout.scrollH !== 900) fail('Desktop page overflow after tower panel: ' + layout.scrollW + 'x' + layout.scrollH);
    if (!/^\d{3}°$/.test(layout.hdg) || !/FT$/.test(layout.alt) || !/KT$/.test(layout.gs) || !/RWY 21/.test(layout.meta)) {
      fail('Tower telemetry not populated: ' + JSON.stringify(layout));
    }
    if (layout.cameraDisplay !== 'none') fail('Camera button visible on desktop sidebar-tower layout');
    if (layout.mobilePanelDisplay !== 'none') fail('Mobile tower panel visible on desktop');
    const desktopMobileNone = await page.evaluate(() => {
      window.TowerView.updateMobile({ geometry: null, x: 0, y: 0, altFt: 0, hdgMag: 0 });
      const s = window.TowerView.snapshot('mobile');
      const c = document.getElementById('mobileTowerCanvas');
      return { initialized: s.initialized, draws: s.drawCount, canvasW: c.width, canvasH: c.height };
    });
    if (desktopMobileNone.initialized || desktopMobileNone.draws !== 0 || desktopMobileNone.canvasW !== 0) {
      fail('Mobile tower surface did work on desktop: ' + JSON.stringify(desktopMobileNone));
    }

    const snapStart = await page.evaluate(() => window.TowerView.snapshot());
    if (!snapStart.initialized || !snapStart.desktop) fail('Tower snapshot not initialized');
    if (snapStart.tower.chartA !== 1648 || snapStart.tower.chartC !== 401) fail('Tower not fixed at EHEH TWR chart position: ' + JSON.stringify(snapStart.tower));
    if (snapStart.tower.camera.x !== 0 || snapStart.tower.camera.y !== 38 || snapStart.tower.camera.z !== 0) {
      fail('Tower camera position not fixed: ' + JSON.stringify(snapStart.tower.camera));
    }
    if (snapStart.canvas.width < 250 || snapStart.canvas.height < 90) fail('Tower canvas backing store too small: ' + JSON.stringify(snapStart.canvas));
    if (snapStart.aircraft.scale !== 1) fail('Aircraft geometry scale is not 1.0: ' + snapStart.aircraft.scale);
    if (snapStart.aircraft.renderMode !== 'model') fail('Distant aircraft must keep true-scale model, got: ' + snapStart.aircraft.renderMode);
    if ('markerLengthPx' in snapStart.aircraft) fail('Distant marker field should be removed');
    if ('tag' in snapStart.aircraft) fail('Aircraft label field should be removed');
    if (snapStart.visibilityM !== 3200 || snapStart.ceilingFt !== 600) fail('Default EHEH weather not passed to tower: ' + JSON.stringify(snapStart.weather));
    if (!(snapStart.sceneFog > 0.5)) fail('Default 3200m visibility did not fog scene: ' + snapStart.sceneFog);
    if (!(snapStart.aircraftTransmission < 0.05)) fail('Default weather did not attenuate above-ceiling aircraft: ' + snapStart.aircraftTransmission);
    if (!(snapStart.weather && snapStart.weather.visibilityM === 3200 && snapStart.weather.ceilingFt === 600)) fail('Snapshot weather debug missing/wrong');
    const startCanvas = await canvasScan(page);
    if (!startCanvas || startCanvas.colors < 20 || startCanvas.green < 1000 || startCanvas.gray < 1000 || startCanvas.sky < 1000) {
      fail('Default hazy tower scene missing sky/ground detail: ' + JSON.stringify(startCanvas));
    }

    /* 2. Paused updates stay cached; sidebar flight panel remains inside sidebar. */
    await page.locator('#pauseBtn').click();
    await page.waitForTimeout(120);
    const pausedA = await page.evaluate(() => window.TowerView.snapshot().drawCount);
    await page.waitForTimeout(240);
    const pausedB = await page.evaluate(() => window.TowerView.snapshot().drawCount);
    if (pausedB !== pausedA) fail('Paused tower view kept redrawing unchanged frame: ' + pausedA + ' -> ' + pausedB);

    await page.locator('#shortFinalBtn').click();
    await page.waitForTimeout(180);
    await page.locator('#pauseBtn').click();
    await page.waitForTimeout(140);
    const shortState = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      const fp = document.getElementById('flightPanel');
      const r = fp.getBoundingClientRect();
      return {
        s,
        fpInSidebar: !!fp.closest('.side-panel'),
        fpVisible: !fp.hidden && r.width > 0 && r.height > 0,
        panelMeta: document.getElementById('towerMeta').textContent.trim()
      };
    });
    if (!shortState.fpInSidebar || !shortState.fpVisible) fail('Flight panel lost desktop sidebar access');
    if (!/PAUSED/.test(shortState.panelMeta)) fail('Tower header did not show paused state: ' + shortState.panelMeta);
    const sShort = shortState.s;
    if (sShort.tower.chartA !== 1648 || sShort.tower.chartC !== 401) fail('Tower moved during short final');
    if (sShort.aircraft.screenX <= 0 || sShort.aircraft.screenX >= sShort.canvas.cssW ||
        sShort.aircraft.screenY <= 0 || sShort.aircraft.screenY >= sShort.canvas.cssH) {
      fail('Short-final aircraft off canvas: ' + JSON.stringify(sShort.aircraft));
    }
    if (sShort.aircraft.groundX <= 0 || sShort.aircraft.groundX >= sShort.canvas.cssW ||
        sShort.aircraft.groundY <= 0 || sShort.aircraft.groundY >= sShort.canvas.cssH) {
      fail('Short-final ground point clipped out of frame: ' + JSON.stringify(sShort.aircraft));
    }
    if (sShort.aircraft.groundY <= sShort.aircraft.screenY) fail('Short-final ground point not below airborne aircraft');
    if (sShort.aircraft.scale !== 1) fail('Short-final geometry scaled: ' + sShort.aircraft.scale);
    if (sShort.aircraft.renderMode !== 'model') fail('Short-final render mode wrong');
    if (sShort.visibilityM !== 3200 || sShort.ceilingFt !== 600) fail('Short-final weather debug wrong');
    if (!(sShort.sceneFog > 0.5 && sShort.aircraftTransmission < 0.1)) {
      fail('Default weather should obscure above-ceiling short-final aircraft: ' + JSON.stringify({
        fog: sShort.sceneFog, trans: sShort.aircraftTransmission, cloud: sShort.cloudTransmission
      }));
    }
    const shortCanvas = await canvasScan(page);
    if (shortCanvas.hash === startCanvas.hash) fail('Tower view did not update from initial approach to short final');
    if (shortCanvas.gray < 100 || shortCanvas.green < 100) fail('Short-final hazy airport pavement/ground missing');

    /* 3. Synthetic tracking/projection checks: ground always in frame, camera fixed, heading/attitude. */
    const track = await page.evaluate(() => {
      const sc = window.__trainerSnapshot().scenario;
      const R = window.Runway;
      const geo = R.createGeometry({
        thr: sc.runwayTHR, inboundTrueDeg: sc.crs + 3, varDeg: 3,
        thrElevFt: sc.thrElevFt, endElevFt: sc.endElevFt, ldaM: sc.ldaM,
        widthM: sc.widthM, displacedM: sc.displacedM, rdhFt: sc.rdhFt,
        gsDeg: sc.gsDeg, locHalfAngleDeg: sc.locHalfAngleDeg, locHalfWidthFt: sc.locHalfWidthFt
      });
      const base = (alongNm, crossNm, altFt, extra) => {
        const pos = geo.fromRunway(alongNm, crossNm);
        return Object.assign({
          geometry: geo, x: pos.x, y: pos.y, altFt,
          hdgMag: sc.crs, pitchDeg: 1.5, rollDeg: 0, gsKt: 150,
          phase: altFt < 100 ? 'rollout' : 'air', onGround: altFt < 100,
          gearDown: true, flaps: 30, spoilersDeployed: false, paused: true,
          weather: { visibilityM: 80000, ceilingFt: null },
          runwayId: geo.runwayId
        }, extra || {});
      };
      const tv0 = window.TowerView.snapshot();
      const towerAlongNm = tv0.tower.alongM / 1852, towerCrossNm = tv0.tower.crossM / 1852;
      const cases = [
        { name: 'far final', input: base(-6, 0, 3000, { hdgMag: sc.crs, rollDeg: 0 }) },
        { name: 'short final', input: base(-2, 0, 700, { hdgMag: sc.crs, rollDeg: 0 }) },
        { name: 'rollout', input: base(0.4, 0, 67, { hdgMag: sc.crs, pitchDeg: 1.2 }) },
        { name: 'broadside abeam tower', input: base(towerAlongNm, 0, 700, { hdgMag: sc.crs, rollDeg: 0, phase: 'air', onGround: false }) },
        { name: 'high missed bank', input: base(-1.0, 0, 3000, { hdgMag: sc.crs + 80, pitchDeg: 12, rollDeg: 25, phase: 'air', onGround: false }) },
        { name: 'far missed', input: base(1.8, 0.5, 4000, { hdgMag: sc.crs + 150, pitchDeg: 8, rollDeg: -18, phase: 'air', onGround: false }) },
        { name: 'high overhead pass', input: base(towerAlongNm + 0.06, towerCrossNm + 0.08, 3000, { hdgMag: sc.crs + 90, pitchDeg: 4, rollDeg: 12, phase: 'air', onGround: false }) },
        { name: 'close overhead pass', input: base(towerAlongNm + 0.012, towerCrossNm + 0.010, 2200, { hdgMag: sc.crs + 120, pitchDeg: 6, rollDeg: -15, phase: 'air', onGround: false }) }
      ];
      const out = [];
      for (const c of cases) {
        window.TowerView.update(c.input);
        const s = window.TowerView.snapshot();
        // Compute a quick canvas hash for attitude/heading updates.
        const cv = document.getElementById('towerCanvas');
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let h = 0;
        for (let i = 0; i < d.length; i += 64) h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
        out.push({ name: c.name, s, hash: h });
      }
      // Roll comparison at identical position.
      const rollA = base(-2, 0, 1200, { rollDeg: 0, pitchDeg: 2 });
      window.TowerView.update(rollA);
      const sRollA = window.TowerView.snapshot();
      const cA = document.getElementById('towerCanvas');
      const dA = cA.getContext('2d').getImageData(0, 0, cA.width, cA.height).data;
      let hA = 0; for (let i = 0; i < dA.length; i += 64) hA = (hA * 31 + dA[i] * 3 + dA[i + 2] * 5) >>> 0;
      const rollB = base(-2, 0, 1200, { rollDeg: -22, pitchDeg: 8 });
      window.TowerView.update(rollB);
      const sRollB = window.TowerView.snapshot();
      const dB = cA.getContext('2d').getImageData(0, 0, cA.width, cA.height).data;
      let hB = 0; for (let i = 0; i < dB.length; i += 64) hB = (hB * 31 + dB[i] * 3 + dB[i + 2] * 5) >>> 0;

      function scanCurrent(ss) {
        const cv = document.getElementById('towerCanvas');
        const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        const sx = cv.width / ss.canvas.cssW, sy = cv.height / ss.canvas.cssH;
        const b = ss.aircraft.bbox;
        let bright = 0, dark = 0, blue = 0, total = 0, yellow = 0, deepBlue = 0;
        const pal = new Set();
        for (let y = Math.floor(b.minY); y <= Math.ceil(b.maxY); y++) {
          for (let x = Math.floor(b.minX); x <= Math.ceil(b.maxX); x++) {
            const ix = Math.round(x * sx), iy = Math.round(y * sy);
            if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) continue;
            const i = (iy * cv.width + ix) * 4;
            const r = data[i], g = data[i + 1], bl = data[i + 2];
            const l = 0.299 * r + 0.587 * g + 0.114 * bl;
            total++;
            if (l > 115) bright++;
            if (l < 90) dark++;
            if (bl > r + 16 && bl > g + 4) blue++;
            if (r > 150 && g > 105 && bl < 100 && r - bl > 80) yellow++;
            if (bl - r > 45 && bl - g > 25 && bl < 235) deepBlue++;
            pal.add((r >> 4) + ',' + (g >> 4) + ',' + (bl >> 4));
          }
        }
        return { total, bright, dark, blue, yellow, deepBlue, unique: pal.size };
      }

      // Broadside abeam tower regression: wingspan foreshortens along the
      // sightline, so scaling must never enlarge the 737 relative to ground.
      const broad = base(towerAlongNm, 0, 700, { hdgMag: sc.crs, rollDeg: 0, pitchDeg: 0, phase: 'air', onGround: false });
      window.TowerView.update(broad);
      const sBroad = window.TowerView.snapshot();
      const broadPixels = scanCurrent(sBroad);

      // Parked S8 stand: true-scale side view beside apron/taxiways.
      const stand = window.EHEHTaxi.STANDS.find((x) => x.id === 'S8');
      const parkQ = geo.chartToRunway(stand.a, window.EHEHTaxi.STAND_STOP_C);
      const parkAlongNm = parkQ.alongM / 1852, parkCrossNm = parkQ.crossM / 1852;
      const parkInput = base(parkAlongNm, parkCrossNm, geo.surfaceElevFt(parkAlongNm), {
        hdgMag: sc.crs - 90, pitchDeg: 0, rollDeg: 0, phase: 'stopped', onGround: true, gearDown: true, flaps: 0
      });
      window.TowerView.update(parkInput);
      const sParked = window.TowerView.snapshot();
      const parkedPixels = scanCurrent(sParked);

      // Approach model: 0.5 NM before threshold, true 737 visible under telephoto.
      const approachInput = base(-0.5, 0, 220, { hdgMag: sc.crs, pitchDeg: 2, rollDeg: 0, onGround: false, gearDown: true });
      window.TowerView.update(approachInput);
      const sApproach = window.TowerView.snapshot();
      const approachPixels = scanCurrent(sApproach);

      // Heading sweep at a fixed position keeps one physical scale.
      const sweep = [];
      for (let hdg = 0; hdg < 360; hdg += 45) {
        window.TowerView.update(base(-0.5, 0, 220, { hdgMag: hdg, pitchDeg: 1, rollDeg: 0, phase: 'air', onGround: false }));
        const ss = window.TowerView.snapshot();
        const bb = ss.aircraft.bbox;
        sweep.push({ hdg, w: bb.maxX - bb.minX, h: bb.maxY - bb.minY, max: Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY), scale: ss.aircraft.scale, mode: ss.aircraft.renderMode });
      }

      // Wheels anchored to the runway surface across the runway slope.
      const groundSamples = [0.08, 0.7, 1.3].map((alongNm) => {
        const inp = base(alongNm, 0, 67, { hdgMag: sc.crs, pitchDeg: 0, rollDeg: 0, phase: 'rollout', onGround: true });
        // Match the local runway elevation in the altitude input too.
        const pos = geo.fromRunway(alongNm, 0);
        inp.altFt = geo.surfaceElevFt(alongNm);
        window.TowerView.update(inp);
        const ss = window.TowerView.snapshot();
        return { alongNm, surfaceElevationFt: ss.aircraft.surfaceElevationFt, surfaceY: ss.aircraft.surfaceY, wheelContactY: ss.aircraft.wheelContactY, onGround: ss.aircraft.onGround, groundY: ss.aircraft.groundY, canvasH: ss.canvas.cssH };
      });

      return { out, rollA: sRollA, rollB: sRollB, hA, hB, broad: sBroad, broadPixels, parked: sParked, parkedPixels, approach: sApproach, approachPixels, sweep, groundSamples, geoRunway: geo.runwayId };
    });
    const seenYaw = new Set();
    for (const c of track.out) {
      const s = c.s;
      if (!s.initialized) fail(c.name + ': tower view not initialized');
      if (s.tower.chartA !== 1648 || s.tower.chartC !== 401) fail(c.name + ': tower position drifted');
      if (s.tower.camera.x !== 0 || s.tower.camera.y !== 38 || s.tower.camera.z !== 0) fail(c.name + ': camera moved');
      if (!(s.aircraft.groundX >= 0 && s.aircraft.groundX <= s.canvas.cssW &&
            s.aircraft.groundY >= 0 && s.aircraft.groundY <= s.canvas.cssH)) {
        fail(c.name + ': ground point not in frame: ' + JSON.stringify(s.aircraft));
      }
      if (!(s.aircraft.screenX >= 0 && s.aircraft.screenX <= s.canvas.cssW &&
            s.aircraft.screenY >= 0 && s.aircraft.screenY <= s.canvas.cssH)) {
        fail(c.name + ': aircraft not in frame: ' + JSON.stringify(s.aircraft));
      }
      if (!s.aircraft.shadowVisible) fail(c.name + ': shadow missing');
      if (!(s.aircraft.bbox && s.aircraft.bbox.maxX >= 0 && s.aircraft.bbox.minX <= s.canvas.cssW &&
            s.aircraft.bbox.maxY >= 0 && s.aircraft.bbox.minY <= s.canvas.cssH)) {
        fail(c.name + ': aircraft silhouette out of frame');
      }
      if (s.aircraft.scale !== 1) fail(c.name + ': scale changed from true 1.0');
      if (s.aircraft.renderMode !== 'model') fail(c.name + ': aircraft should always render true-scale model');
      if (s.aircraft.faces < 200) fail(c.name + ': true-scale 3D faces missing');
      seenYaw.add(Math.round(s.camera.yawDeg));
    }
    if (seenYaw.size < 3) fail('Tower camera did not yaw-track aircraft across bearings: ' + Array.from(seenYaw).join(','));
    {
      const bb = track.broad.aircraft.bbox;
      const maxDim = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY);
      if (track.broad.aircraft.scale !== 1) fail('Broadside abeam aircraft was geometry-scaled');
      if (!(track.broad.aircraft.naturalLengthPx > 0 && track.broad.aircraft.naturalLengthPx < track.broad.aircraft.runwayWidthAtPointPx)) {
        fail('Broadside 737 longer than 45 m runway width at same depth: ' + JSON.stringify({
          len: track.broad.aircraft.naturalLengthPx, runway: track.broad.aircraft.runwayWidthAtPointPx
        }));
      }
      const ratio = track.broad.aircraft.naturalLengthPx / track.broad.aircraft.runwayWidthAtPointPx;
      if (Math.abs(ratio - 39.5 / 45) > 0.06) fail('Broadside projection is not uniform with runway scale: ratio=' + ratio);
      if (maxDim > track.broad.aircraft.runwayWidthAtPointPx * 1.01) fail('Broadside aircraft rendered wider than runway at same depth: ' + maxDim);
      if (bb.minX < -1 || bb.maxX > track.broad.canvas.cssW + 1 || bb.minY < -1 || bb.maxY > track.broad.canvas.cssH + 1) {
        fail('Broadside aircraft clipped frame: ' + JSON.stringify(bb));
      }
      if (track.broad.aircraft.naturalLengthPx <= track.broad.aircraft.naturalWingspanPx) {
        fail('Broadside regression did not foreshorten wingspan relative to fuselage');
      }
      if (track.broad.aircraft.renderMode !== 'model') fail('Broadside close aircraft should render true 3D model');
      if (!(track.broadPixels.unique >= 8 && track.broadPixels.bright >= 8 && track.broadPixels.dark >= 4 && track.broadPixels.blue >= 3)) {
        fail('Broadside 737 shading/livery not visible: ' + JSON.stringify(track.broadPixels));
      }
      if (!(track.broadPixels.yellow >= 1 && track.broadPixels.deepBlue >= 8)) {
        fail('Broadside Ryanair emblem/deep-blue tail pixels missing: ' + JSON.stringify(track.broadPixels));
      }
    }
    {
      // Parked S8 stand scale: 39.5 m fuselage vs 45 m runway at same depth.
      if (track.parked.aircraft.scale !== 1) fail('Parked aircraft geometry scaled');
      if (track.parked.aircraft.renderMode !== 'model') fail('Parked S8 3D aircraft not rendered at true scale');
      const bb = track.parked.aircraft.bbox;
      const ext = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY);
      if (!(ext >= 20 && ext <= 40)) fail('Parked S8 model extent outside 20-40px telephoto range: ' + ext);
      if (track.parked.aircraft.naturalLengthPx >= track.parked.aircraft.runwayWidthAtPointPx) {
        fail('Parked S8 737 longer than runway width at same depth: ' + JSON.stringify({
          len: track.parked.aircraft.naturalLengthPx, runway: track.parked.aircraft.runwayWidthAtPointPx
        }));
      }
      const ratio = track.parked.aircraft.naturalLengthPx / track.parked.aircraft.runwayWidthAtPointPx;
      if (Math.abs(ratio - 39.5 / 45) > 0.06) fail('Parked S8 projection not uniform with runway scale: ratio=' + ratio);
      if (!(track.parkedPixels.unique >= 8 && track.parkedPixels.bright >= 8 && track.parkedPixels.dark >= 4 && track.parkedPixels.blue >= 3)) {
        fail('Parked 737 shading/livery not visible: ' + JSON.stringify(track.parkedPixels));
      }
      if (track.parked.livery.blueHex !== '#003399' || track.parked.livery.harpHex !== '#ffcc00') fail('Ryanair livery metadata wrong');
      if (!(track.parkedPixels.yellow >= 1 && track.parkedPixels.deepBlue >= 8)) {
        fail('Parked Ryanair emblem/deep-blue tail pixels missing: ' + JSON.stringify(track.parkedPixels));
      }
    }
    {
      // Close approach model: true-scale 737 plus port-red/starboard-green lights.
      if (track.approach.aircraft.scale !== 1) fail('Approach aircraft geometry scaled');
      if (track.approach.aircraft.renderMode !== 'model') fail('0.5 NM approach should show true-scale 3D 737, got ' + track.approach.aircraft.renderMode);
      if (!(track.approachPixels.unique >= 8 && track.approachPixels.bright >= 6 && track.approachPixels.blue >= 3)) {
        fail('Approach 737 shading/livery not visible: ' + JSON.stringify(track.approachPixels));
      }
      const nav = Object.fromEntries((track.approach.aircraft.navLights || []).map((l) => [l.side, l.color]));
      if (nav.port !== '#ff5d54' || nav.starboard !== '#62ff9a') {
        fail('Approach navigation lights not port-red/starboard-green: ' + JSON.stringify(track.approach.aircraft.navLights));
      }
    }
    {
      for (const x of track.sweep) {
        if (x.scale !== 1) fail('Heading sweep changed model scale');
        if (x.mode !== 'model') fail('Heading sweep used marker instead of model: ' + JSON.stringify(x));
        if (x.max > track.approach.aircraft.runwayWidthAtPointPx * 1.25) {
          fail('Heading sweep ballooned beyond runway scale: ' + JSON.stringify(x));
        }
        if (!(x.max > 0)) fail('Heading sweep model collapsed: ' + JSON.stringify(x));
      }
    }
    {
      if (track.groundSamples.length !== 3) fail('Surface anchoring samples missing');
      for (const g of track.groundSamples) {
        if (!g.onGround) fail('Ground sample not flagged onGround');
        if (Math.abs(g.wheelContactY - g.surfaceY) > 0.02) {
          fail('Wheels not anchored to runway surface: ' + JSON.stringify(g));
        }
        if (!(g.groundY > 0 && g.groundY < g.canvasH)) fail('Ground sample out of frame: ' + JSON.stringify(g));
      }
      if (!(track.groundSamples[2].surfaceElevationFt > track.groundSamples[0].surfaceElevationFt + 1)) {
        fail('Runway surface elevation not used for wheel anchoring: ' + JSON.stringify(track.groundSamples));
      }
    }
    if (track.hA === track.hB) fail('Aircraft attitude change did not alter tower rendering');
    if (track.rollA.aircraft.rollDeg === track.rollB.aircraft.rollDeg) fail('Roll pose not reflected in snapshot');
    if (Math.abs(track.rollA.camera.yawDeg - track.rollB.camera.yawDeg) > 0.01) fail('Camera yaw changed with attitude while position fixed');
    if (Math.abs(track.rollA.camera.pitchDeg - track.rollB.camera.pitchDeg) > 3) fail('Camera pitch drifted excessively with attitude');

    /* 3b. Landing/strobe/nav lights: intensity, prominence, pixels, deterministic cycle. */
    const lightTests = await page.evaluate(() => {
      const sc = window.__trainerSnapshot().scenario;
      const R = window.Runway;
      const geo = R.createGeometry({
        thr: sc.runwayTHR, inboundTrueDeg: sc.crs + 3, varDeg: 3,
        thrElevFt: sc.thrElevFt, endElevFt: sc.endElevFt, ldaM: sc.ldaM,
        widthM: sc.widthM, displacedM: sc.displacedM, rdhFt: sc.rdhFt,
        gsDeg: sc.gsDeg, locHalfAngleDeg: sc.locHalfAngleDeg, locHalfWidthFt: sc.locHalfWidthFt
      });
      const pos = geo.fromRunway(-0.5, 0);
      const base = {
        geometry: geo, x: pos.x, y: pos.y, altFt: 220,
        hdgMag: sc.crs, pitchDeg: 2, rollDeg: 0, gsKt: 150,
        phase: 'air', onGround: false, gearDown: true, flaps: 30,
        spoilersDeployed: false, paused: true, weather: { visibilityM: 80000, ceilingFt: null }, runwayId: geo.runwayId
      };
      function run(left, right, time) {
        window.TowerView.update(Object.assign({}, base, {
          lightsLeft: left, lightsRight: right, time
        }));
        const s = window.TowerView.snapshot();
        const cv = document.getElementById('towerCanvas');
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        const sx = cv.width / s.canvas.cssW, sy = cv.height / s.canvas.cssH;
        function box(x, y, r) {
          if (!Number.isFinite(x) || !Number.isFinite(y)) return { sum: 0, bright: 0, n: 0 };
          let sum = 0, bright = 0, n = 0;
          const x0 = Math.max(0, Math.floor((x - r) * sx)), x1 = Math.min(cv.width - 1, Math.ceil((x + r) * sx));
          const y0 = Math.max(0, Math.floor((y - r) * sy)), y1 = Math.min(cv.height - 1, Math.ceil((y + r) * sy));
          for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
            const i = (yy * cv.width + xx) * 4;
            const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            sum += l; n++;
            if (l > 225) bright++;
          }
          return { sum, bright, n };
        }
        let hash = 0;
        for (let i = 0; i < d.length; i += 61) hash = (hash * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
        const L = s.lights;
        const landL = L.landing.find((x) => x.side === 'left');
        const landR = L.landing.find((x) => x.side === 'right');
        const navP = L.nav.find((x) => x.side === 'port');
        const navS = L.nav.find((x) => x.side === 'starboard');
        const strobeP = L.strobes.find((x) => x.side === 'port');
        return {
          s, hash,
          boxes: {
            landLeft: box(landL.x, landL.y, 2),
            landRight: box(landR.x, landR.y, 2),
            navPort: box(navP.x, navP.y, 2),
            navStar: box(navS.x, navS.y, 2),
            strobePort: box(strobeP.x, strobeP.y, 3)
          }
        };
      }
      const states = {
        offIdle: run(false, false, 0.6),
        leftOnly: run(true, false, 0.6),
        rightOnly: run(false, true, 0.6),
        bothIdle: run(true, true, 0.6),
        flash1: run(false, false, 0.04),
        flash2: run(false, false, 0.21),
        gap: run(false, false, 0.125),
        repeat: run(false, false, 0.04 + 1.25)
      };
      // Determinism when paused/same input: cached update must not add draws.
      const d0 = window.TowerView.snapshot().drawCount;
      run(false, false, 0.04 + 1.25);
      const d1 = window.TowerView.snapshot().drawCount;
      return { states, sameDraws: d0 === d1, d0, d1 };
    });
    {
      const st = lightTests.states;
      const checkKinds = (s) => {
        if (!s.lights || s.lights.landing.length !== 2 || s.lights.nav.length !== 2 || s.lights.strobes.length !== 2) {
          fail('Light debug entries missing: ' + JSON.stringify(s.lights));
          return;
        }
        const kinds = s.lights.landing.map((x) => x.kind).concat(s.lights.nav.map((x) => x.kind), s.lights.strobes.map((x) => x.kind));
        for (const k of ['landing-left','landing-right','nav-port','nav-starboard','strobe-port','strobe-starboard']) {
          if (!kinds.includes(k)) fail('Missing light kind ' + k + ': ' + JSON.stringify(kinds));
        }
      };
      checkKinds(st.offIdle.s);
      const off = st.offIdle.s.lights;
      if (off.landing.some((l) => l.on || l.visible || l.intensity !== 0 || l.coreRadius || l.glowRadius || l.rayLength)) {
        fail('Landing lights not off when switches off: ' + JSON.stringify(off.landing));
      }
      if (off.strobes.some((l) => l.visible || l.intensity !== 0)) fail('Strobes did not turn off between flashes: ' + JSON.stringify(off.strobes));
      const nav = Object.fromEntries(off.nav.map((l) => [l.side, l]));
      if (nav.port.color !== '#ff5d54' || nav.starboard.color !== '#62ff9a' || !nav.port.visible || !nav.starboard.visible) {
        fail('Navigation lights wrong colors/visibility: ' + JSON.stringify(off.nav));
      }
      const left = st.leftOnly.s.lights;
      const lOn = left.landing.find((l) => l.side === 'left');
      const lOff = left.landing.find((l) => l.side === 'right');
      if (!lOn.on || !lOn.visible || !(lOn.intensity > nav.port.intensity) || !(lOn.coreRadius > nav.port.radius) ||
          !(lOn.glowRadius > nav.port.glowRadius) || lOff.on || lOff.visible) {
        fail('Left landing light state/prominence wrong: ' + JSON.stringify(left.landing));
      }
      if (!(lOn.intensity > nav.port.intensity)) fail('Landing light intensity not greater than nav');
      const right = st.rightOnly.s.lights;
      const rOn = right.landing.find((l) => l.side === 'right');
      const rOff = right.landing.find((l) => l.side === 'left');
      if (!rOn.on || !rOn.visible || !(rOn.intensity > right.nav[0].intensity) || rOff.on || rOff.visible) {
        fail('Right landing light state wrong: ' + JSON.stringify(right.landing));
      }
      const both = st.bothIdle.s.lights;
      if (!both.landing.every((l) => l.on && l.visible && l.intensity > both.nav[0].intensity)) fail('Both landing lights not visible');
      // Pixel brightness changes: landing on adds clear bright white glow.
      if (!(st.leftOnly.boxes.landLeft.sum > st.offIdle.boxes.landLeft.sum + 140)) {
        fail('Left landing light did not brighten canvas: ' + JSON.stringify({ off: st.offIdle.boxes.landLeft, on: st.leftOnly.boxes.landLeft }));
      }
      if (!(st.leftOnly.boxes.landLeft.sum > st.leftOnly.boxes.landRight.sum + 80)) {
        fail('Left-only landing light not concentrated on left lamp: ' + JSON.stringify(st.leftOnly.boxes));
      }
      if (!(st.rightOnly.boxes.landRight.sum > st.offIdle.boxes.landRight.sum + 140)) {
        fail('Right landing light did not brighten canvas: ' + JSON.stringify({ off: st.offIdle.boxes.landRight, on: st.rightOnly.boxes.landRight }));
      }
      if (!(st.bothIdle.boxes.landLeft.sum + st.bothIdle.boxes.landRight.sum > st.offIdle.boxes.landLeft.sum + st.offIdle.boxes.landRight.sum + 220)) {
        fail('Both landing lights did not brighten canvas');
      }
      if (st.offIdle.hash === st.leftOnly.hash || st.leftOnly.hash === st.rightOnly.hash || st.offIdle.hash === st.bothIdle.hash) {
        fail('Landing light states did not alter rendered frame');
      }
      // Strobe double flash cycle.
      const f1 = st.flash1.s.lights.strobes;
      const f2 = st.flash2.s.lights.strobes;
      const gap = st.gap.s.lights.strobes;
      const rep = st.repeat.s.lights.strobes;
      if (!f1.every((l) => l.visible && l.intensity > 0.82 && l.intensity <= 0.90 && l.kind.startsWith('strobe-'))) fail('Strobe first flash missing/wrong intensity: ' + JSON.stringify(f1));
      if (!f2.every((l) => l.visible && l.intensity > 0.6 && l.intensity < f1[0].intensity)) fail('Strobe second flash wrong: ' + JSON.stringify(f2));
      if (gap.some((l) => l.visible || l.intensity !== 0)) fail('Strobes visible in inter-flash gap: ' + JSON.stringify(gap));
      if (Math.abs(rep[0].intensity - f1[0].intensity) > 1e-6) fail('Strobe cycle not deterministic periodic');
      if (st.flash1.s.input.strobePeriod !== 1.25) fail('Strobe period wrong');
      if (!(st.flash1.boxes.strobePort.sum > st.offIdle.boxes.strobePort.sum + 100)) {
        fail('Strobe flash did not brighten wingtip: ' + JSON.stringify({ off: st.offIdle.boxes.strobePort, flash: st.flash1.boxes.strobePort }));
      }
      const strobeInfo = f1[0], landingInfo = lOn;
      if (!(strobeInfo.coreRadius >= nav.port.radius && strobeInfo.glowRadius > nav.port.glowRadius && strobeInfo.intensity > nav.port.intensity)) {
        fail('Strobe not clearly brighter than nav: ' + JSON.stringify({ strobe: strobeInfo, nav: nav.port }));
      }
      if (!(landingInfo.glowRadius > nav.port.glowRadius && landingInfo.intensity > nav.port.intensity)) {
        fail('Landing light should exceed nav light prominence: ' + JSON.stringify({ landing: landingInfo, nav: nav.port }));
      }
      if ('rayLength' in landingInfo || 'rayLength' in strobeInfo) {
        fail('Tower lights must be small glows without star rays: ' + JSON.stringify({ landing: landingInfo, strobe: strobeInfo }));
      }
      if (!(landingInfo.coreRadius >= 0.95 && landingInfo.coreRadius <= 1.25 &&
            landingInfo.glowRadius >= 1.65 && landingInfo.glowRadius <= 2.15 &&
            strobeInfo.coreRadius <= 1.35 && strobeInfo.glowRadius <= 2.3)) {
        fail('Tower lights outside compact bounds: ' + JSON.stringify({ landing: landingInfo, strobe: strobeInfo }));
      }
      const coreRatio = strobeInfo.coreRadius / landingInfo.coreRadius;
      const glowRatio = strobeInfo.glowRadius / landingInfo.glowRadius;
      const haloRatio = strobeInfo.haloAlpha / landingInfo.haloAlpha;
      if (!(coreRatio >= 1.05 && coreRatio <= 1.3 && glowRatio >= 1.05 && glowRatio <= 1.3)) {
        fail('Strobe not only slightly larger than landing: ' + JSON.stringify({ coreRatio, glowRatio, landing: landingInfo, strobe: strobeInfo }));
      }
      if (!(haloRatio >= 1.03 && haloRatio <= 1.25 && strobeInfo.haloAlpha <= 0.68)) {
        fail('Strobe halo alpha too strong vs landing: ' + JSON.stringify({ haloRatio, landingAlpha: landingInfo.haloAlpha, strobeAlpha: strobeInfo.haloAlpha }));
      }
      if (!(landingInfo.intensity > nav.port.intensity && strobeInfo.intensity > landingInfo.intensity &&
            strobeInfo.intensity <= landingInfo.intensity * 1.3)) {
        fail('Strobe/landing/nav intensities wrong: ' + JSON.stringify({ nav: nav.port.intensity, landing: landingInfo.intensity, strobe: strobeInfo.intensity }));
      }
      if (strobeInfo.effectiveIntensity <= landingInfo.effectiveIntensity) {
        fail('Effective strobe peak not slightly above landing: ' + JSON.stringify({ landing: landingInfo.effectiveIntensity, strobe: strobeInfo.effectiveIntensity }));
      }
      if (!lightTests.sameDraws) fail('Paused identical light frame redrew: ' + lightTests.d0 + ' -> ' + lightTests.d1);
    }
    // Actual cockpit switch wiring while paused: short final starts both lights ON.
    await page.waitForTimeout(130);
    let liveLight = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      return { left: s.input.lightsLeft, right: s.input.lightsRight, landing: s.lights.landing, time: s.input.time, strobe: s.input.strobeIntensity };
    });
    const onMap = (landing) => Object.fromEntries(landing.map((l) => [l.side, l.on]));
    if (!liveLight.left || !liveLight.right || !Object.values(onMap(liveLight.landing)).every(Boolean)) fail('Short-final landing lights not wired ON: ' + JSON.stringify(liveLight));
    if (!liveLight.landing.every((l) => l.transmission < 0.05 && !l.visible)) fail('Default weather should attenuate short-final landing lights: ' + JSON.stringify(liveLight.landing));
    await page.locator('.light-switch[data-light="left"]').click();
    await page.waitForTimeout(130);
    liveLight = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      return { left: s.input.lightsLeft, right: s.input.lightsRight, landing: s.lights.landing, time: s.input.time, strobe: s.input.strobeIntensity };
    });
    if (liveLight.left || !liveLight.right || onMap(liveLight.landing).left || !onMap(liveLight.landing).right) {
      fail('Left cockpit switch did not turn off only left tower lamp: ' + JSON.stringify(liveLight));
    }
    const frozenStrobe = liveLight.strobe;
    await page.waitForTimeout(160);
    const frozenStrobe2 = await page.evaluate(() => window.TowerView.snapshot().input.strobeIntensity);
    if (Math.abs(frozenStrobe - frozenStrobe2) > 1e-9) fail('Strobe phase moved while paused');
    await page.locator('.light-switch[data-light="left"]').click();
    await page.waitForTimeout(120);
    await page.locator('.light-switch[data-light="right"]').click();
    await page.waitForTimeout(130);
    liveLight = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      return { left: s.input.lightsLeft, right: s.input.lightsRight, landing: s.lights.landing };
    });
    if (!liveLight.left || liveLight.right || onMap(liveLight.landing).left === false || onMap(liveLight.landing).right === true) {
      fail('Right cockpit switch did not turn off only right tower lamp: ' + JSON.stringify(liveLight));
    }
    await page.locator('.light-switch[data-light="right"]').click();
    await page.waitForTimeout(120);

    /* 3c. Weather visibility/ceiling attenuation, clear comparison and redraw cache. */
    const weatherTests = await page.evaluate(() => {
      const sc = window.__trainerSnapshot().scenario;
      const R = window.Runway;
      const geo = R.createGeometry({
        thr: sc.runwayTHR, inboundTrueDeg: sc.crs + 3, varDeg: 3,
        thrElevFt: sc.thrElevFt, endElevFt: sc.endElevFt, ldaM: sc.ldaM,
        widthM: sc.widthM, displacedM: sc.displacedM, rdhFt: sc.rdhFt,
        gsDeg: sc.gsDeg, locHalfAngleDeg: sc.locHalfAngleDeg, locHalfWidthFt: sc.locHalfWidthFt
      });
      const clear = { visibilityM: 80000, ceilingFt: null };
      const haze = { visibilityM: 3200, ceilingFt: 600 };
      const low = { visibilityM: 1200, ceilingFt: null };
      const ceiling = { visibilityM: 10000, ceilingFt: 600 };
      const stand = window.EHEHTaxi.STANDS.find((x) => x.id === 'S8');
      const q = geo.chartToRunway(stand.a, window.EHEHTaxi.STAND_STOP_C);
      const parkAlong = q.alongM / 1852, parkCross = q.crossM / 1852;
      const make = (along, cross, altFt, extra) => {
        const pos = geo.fromRunway(along, cross);
        return Object.assign({
          geometry: geo, x: pos.x, y: pos.y, altFt, hdgMag: sc.crs,
          pitchDeg: 0, rollDeg: 0, gsKt: 0, phase: 'air', onGround: false,
          gearDown: true, flaps: 30, spoilersDeployed: false, paused: true,
          lightsLeft: false, lightsRight: false, time: 0.6, runwayId: geo.runwayId
        }, extra || {});
      };
      function info(input) {
        window.TowerView.update(input);
        const s = window.TowerView.snapshot();
        const cv = document.getElementById('towerCanvas');
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        const si = ((Math.floor(cv.height * 0.05)) * cv.width + Math.floor(cv.width / 2)) * 4;
        const pal = new Set();
        let hash = 0;
        for (let i = 0; i < d.length; i += 4) {
          if ((i / 4) % 23 === 0) {
            pal.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
            hash = (hash * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
          }
        }
        return { info: {
          visibilityM: s.visibilityM, ceilingFt: s.ceilingFt, sceneFog: s.sceneFog,
          aircraftTransmission: s.aircraftTransmission, cloudTransmission: s.cloudTransmission,
          lightTransmission: s.lightTransmission, weather: s.weather,
          faces: s.aircraft.faces, shadowVisible: s.aircraft.shadowVisible,
          sky: [d[si], d[si + 1], d[si + 2]], colors: pal.size, hash
        }, snap: s };
      }
      const parkedClear = info(make(parkAlong, parkCross, geo.surfaceElevFt(parkAlong), {
        weather: clear, onGround: true, phase: 'stopped', hdgMag: sc.crs - 90, gearDown: true, flaps: 0
      })).info;
      const parkedHaze = info(make(parkAlong, parkCross, geo.surfaceElevFt(parkAlong), {
        weather: haze, onGround: true, phase: 'stopped', hdgMag: sc.crs - 90, gearDown: true, flaps: 0
      })).info;
      const nearClear = info(make(-0.5, 0, 220, { weather: clear })).info;
      const nearHaze = info(make(-0.5, 0, 220, { weather: haze })).info;
      const nearLow = info(make(-0.5, 0, 220, { weather: low })).info;
      const farHaze = info(make(-6, 0, 300, { weather: haze })).info;
      const cloudAbove = info(make(-0.5, 0, 700, { weather: ceiling })).info;
      const cloudBelow = info(make(-0.5, 0, 500, { weather: ceiling })).info;
      // Weather change must redraw and identical weather must stay cached.
      const cBase = make(-0.5, 0, 220, { weather: clear, paused: true });
      const hBase = make(-0.5, 0, 220, { weather: { visibilityM: 3200, ceilingFt: 600 }, paused: true });
      window.TowerView.update(cBase);
      const d1 = window.TowerView.snapshot().drawCount;
      const cv = document.getElementById('towerCanvas');
      const hashNow = () => {
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let h = 0; for (let i = 0; i < d.length; i += 59) h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0; return h;
      };
      const h1 = hashNow();
      window.TowerView.update(hBase);
      const d2 = window.TowerView.snapshot().drawCount;
      const h2 = hashNow();
      window.TowerView.update(hBase);
      const d3 = window.TowerView.snapshot().drawCount;
      return { parkedClear, parkedHaze, nearClear, nearHaze, nearLow, farHaze, cloudAbove, cloudBelow, redraw: { d1, d2, d3, h1, h2 } };
    });
    {
      const w = weatherTests;
      const distFog = (c) => Math.hypot(c[0] - 190, c[1] - 199, c[2] - 203);
      if (w.parkedClear.visibilityM !== 80000 || w.parkedClear.ceilingFt !== null) fail('Clear weather parsed wrong');
      if (!(w.parkedClear.aircraftTransmission > 0.85 && w.parkedClear.sceneFog < 0.16 && w.parkedClear.faces > 200 && w.parkedClear.shadowVisible)) {
        fail('Clear parking scene should be crisp/readable: ' + JSON.stringify(w.parkedClear));
      }
      if (!(w.parkedHaze.aircraftTransmission < w.parkedClear.aircraftTransmission * 0.75 &&
            w.parkedHaze.aircraftTransmission > 0.15 && w.parkedHaze.sceneFog > 0.5 && w.parkedHaze.faces > 0)) {
        fail('3200m haze parking attenuation wrong: ' + JSON.stringify(w.parkedHaze));
      }
      if (!(w.nearClear.aircraftTransmission > 0.85 && w.nearHaze.aircraftTransmission > 0.05 &&
            w.nearHaze.aircraftTransmission < w.nearClear.aircraftTransmission * 0.5 &&
            w.farHaze.aircraftTransmission < w.nearHaze.aircraftTransmission * 0.2 &&
            w.farHaze.aircraftTransmission < 0.02 && w.farHaze.faces === 0)) {
        fail('Near/far visibility attenuation monotonicity wrong: ' + JSON.stringify({
          nearClear: w.nearClear.aircraftTransmission, nearHaze: w.nearHaze.aircraftTransmission,
          farHaze: w.farHaze.aircraftTransmission, farFaces: w.farHaze.faces
        }));
      }
      if (!(w.nearLow.aircraftTransmission < w.nearHaze.aircraftTransmission &&
            w.nearLow.sceneFog > w.nearHaze.sceneFog && w.nearHaze.sceneFog > w.nearClear.sceneFog)) {
        fail('Lower visibility should add more fog: ' + JSON.stringify({
          clear: w.nearClear.sceneFog, haze: w.nearHaze.sceneFog, low: w.nearLow.sceneFog
        }));
      }
      if (!(distFog(w.nearHaze.sky) < distFog(w.nearClear.sky) && distFog(w.nearLow.sky) <= distFog(w.nearHaze.sky) + 1)) {
        fail('Sky/horizon did not shift toward fog tone: ' + JSON.stringify({
          clear: w.nearClear.sky, haze: w.nearHaze.sky, low: w.nearLow.sky
        }));
      }
      if (!(w.cloudAbove.ceilingFt === 600 && w.cloudAbove.cloudTransmission < 0.05 &&
            w.cloudAbove.aircraftTransmission < 0.02 && w.cloudBelow.cloudTransmission === 1 &&
            w.cloudBelow.aircraftTransmission > 0.4)) {
        fail('Ceiling cloud attenuation wrong: ' + JSON.stringify({ above: w.cloudAbove, below: w.cloudBelow }));
      }
      if (!(w.redraw.d2 === w.redraw.d1 + 1 && w.redraw.h2 !== w.redraw.h1 && w.redraw.d3 === w.redraw.d2)) {
        fail('Weather change redraw/cache signature wrong: ' + JSON.stringify(w.redraw));
      }
      if (!(w.parkedClear.weather && w.parkedClear.weather.visibilityM === 80000)) fail('Weather debug snapshot missing');
    }

    /* 4. Other desktop sizes keep panel visible without scrolling. */
    for (const [w, h] of [[1920, 1080], [1280, 720], [1181, 760]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(140);
      const fit = await page.evaluate(() => {
        const r = document.getElementById('towerPanel').getBoundingClientRect();
        const side = document.getElementById('sidePanel').getBoundingClientRect();
        const body = document.getElementById('sideBody').getBoundingClientRect();
        return { r: { t: r.top, b: r.bottom, l: r.left, r: r.right, h: r.height }, side: { t: side.top, b: side.bottom, l: side.left, r: side.right }, bodyH: body.height, display: getComputedStyle(document.getElementById('towerPanel')).display };
      });
      if (fit.display === 'none') fail(w + 'x' + h + ': tower panel hidden');
      if (fit.r.t < 0 || fit.r.b > h || fit.r.b > fit.side.b + 0.5 || fit.r.l < 0 || fit.r.r > w) {
        fail(w + 'x' + h + ': tower panel clipped: ' + JSON.stringify(fit));
      }
      if (fit.bodyH < 90) fail(w + 'x' + h + ': sidebar checklist squeezed to ' + fit.bodyH);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(120);

    /* 5. RWY 03 keeps the same physical tower position and redraws the scene. */
    await page.locator('#approachBtn').click();
    await page.waitForTimeout(80);
    await page.locator('#selRunway').selectOption('03');
    await page.waitForTimeout(50);
    await page.locator('#selStart').selectOption('short');
    await page.waitForTimeout(50);
    await page.locator('#startApproach').click();
    await page.waitForTimeout(220);
    const rwy03 = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      const sc = window.__trainerSnapshot().scenario;
      const geo = window.Runway.createGeometry({
        thr: sc.runwayTHR, inboundTrueDeg: sc.crs + 3, varDeg: 3,
        thrElevFt: sc.thrElevFt, endElevFt: sc.endElevFt, ldaM: sc.ldaM,
        widthM: sc.widthM, displacedM: sc.displacedM, rdhFt: sc.rdhFt,
        gsDeg: sc.gsDeg, locHalfAngleDeg: sc.locHalfAngleDeg, locHalfWidthFt: sc.locHalfWidthFt
      });
      const expect = window.Runway.chartToRunway(geo, 1648, 401);
      return { s, expect, runway: geo.runwayId };
    });
    if (rwy03.runway !== '03') fail('Approach did not switch to RWY 03');
    if (rwy03.s.tower.chartA !== 1648 || rwy03.s.tower.chartC !== 401) fail('RWY 03 tower chart position changed');
    if (Math.abs(rwy03.s.tower.alongM - rwy03.expect.alongM) > 0.01 ||
        Math.abs(rwy03.s.tower.crossM - rwy03.expect.crossM) > 0.01) {
      fail('RWY 03 tower active coordinates wrong: ' + JSON.stringify(rwy03));
    }
    const rwy03Canvas = await canvasScan(page);
    if (!rwy03Canvas || rwy03Canvas.hash === shortCanvas.hash) fail('RWY 03 tower view did not redraw distinct scene');
    if (!/RWY 03/.test(await page.locator('#towerMeta').textContent())) fail('RWY 03 not shown in tower header');
    await ctx.close();

    /* 5b. Short desktop viewport keeps the checklist accessible by scrolling the sidebar. */
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 620 } });
    await sctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
    const sp = await sctx.newPage();
    sp.on('pageerror', (e) => errors.push('short desktop pageerror: ' + e.message));
    await sp.goto(URL, { waitUntil: 'networkidle' });
    await sp.waitForTimeout(250);
    const shortFit = await sp.evaluate(() => {
      const panel = document.getElementById('towerPanel');
      const side = document.getElementById('sidePanel');
      const body = document.getElementById('sideBody');
      const rows = document.querySelectorAll('#checklistList .check-row');
      const pr = panel.getBoundingClientRect();
      const sr = side.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const before = { sideOverflow: getComputedStyle(side).overflowY, bodyOverflow: getComputedStyle(body).overflowY, sideScrollH: side.scrollHeight, sideClientH: side.clientHeight, bodyH: br.height, rows: rows.length, panelVisible: pr.top >= 0 && pr.bottom <= innerHeight, sideBottom: sr.bottom, panelBottom: pr.bottom };
      side.scrollTop = side.scrollHeight;
      const lastRow = rows[rows.length - 1];
      const lr = lastRow ? lastRow.getBoundingClientRect() : null;
      const foot = document.getElementById('sideFoot').getBoundingClientRect();
      return Object.assign(before, {
        scrolledTop: side.scrollTop,
        lastRowVisible: !!lr && lr.top >= sr.top - 1 && lr.bottom <= sr.bottom + 1,
        sideFootVisible: foot.top < sr.bottom && foot.bottom > sr.top,
        sideBottom: sr.bottom
      });
    });
    if (shortFit.sideOverflow !== 'auto') fail('Short desktop sidebar is not scrollable: ' + JSON.stringify(shortFit));
    if (shortFit.bodyH < 229 || shortFit.bodyOverflow === 'auto') fail('Short desktop side body lacks minimum height/whole-sidebar scroll: ' + JSON.stringify(shortFit));
    if (!shortFit.panelVisible) fail('Tower panel clipped at short desktop height');
    if (shortFit.rows < 5) fail('Checklist rows missing at short desktop height');
    if (!(shortFit.sideScrollH > shortFit.sideClientH) || shortFit.scrolledTop <= 0) fail('Short desktop sidebar did not scroll to checklist');
    if (!shortFit.lastRowVisible) fail('Last checklist row not reachable at short desktop height: ' + JSON.stringify(shortFit));
    if (!shortFit.sideFootVisible) fail('Sidebar footer not reachable at short desktop height');
    await sctx.close();

    /* 6. Mobile has zero tower-view cost while external view is off: hidden, no context, no layout change. */
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await mctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
      window.__towerContextCalls = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        if ((this.id === 'towerCanvas' || this.id === 'mobileTowerCanvas') && args[0] === '2d') window.__towerContextCalls++;
        return orig.apply(this, args);
      };
    });
    const mp = await mctx.newPage();
    mp.on('console', (m) => {
      if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently|AudioContext/.test(m.text())) {
        errors.push('mobile console ' + m.type() + ': ' + m.text());
      }
    });
    mp.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
    await mp.goto(URL, { waitUntil: 'networkidle' });
    await mp.waitForTimeout(320);
    const mobile = await mp.evaluate(() => {
      const panel = document.getElementById('towerPanel');
      const r = panel.getBoundingClientRect();
      const snap = window.TowerView.snapshot();
      const mobileSnap = window.TowerView.snapshot('mobile');
      const cam = document.getElementById('cameraBtn');
      const cr = cam.getBoundingClientRect();
      const mpanel = document.getElementById('mobileTowerPanel');
      // Calling update on mobile must stay a no-op for the desktop surface.
      window.TowerView.update({ geometry: null, x: 0, y: 0, altFt: 0, hdgMag: 0 });
      return {
        display: getComputedStyle(panel).display,
        rect: { w: r.width, h: r.height },
        desktop: window.TowerView.isDesktop(),
        snapshot: snap,
        mobileSnap,
        afterCall: window.TowerView.snapshot(),
        contextCalls: window.__towerContextCalls,
        canvasW: document.getElementById('towerCanvas').width,
        canvasH: document.getElementById('towerCanvas').height,
        mobilePanelDisplay: getComputedStyle(mpanel).display,
        mobilePanelRect: { w: mpanel.getBoundingClientRect().width, h: mpanel.getBoundingClientRect().height },
        cameraDisplay: getComputedStyle(cam).display,
        cameraPressed: cam.getAttribute('aria-pressed'),
        cameraRect: { l: cr.left, r: cr.right, w: cr.width, h: cr.height },
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        cockpit: !!document.getElementById('cockpit')
      };
    });
    if (mobile.display !== 'none') fail('Tower panel not display:none on mobile');
    if (mobile.rect.w !== 0 || mobile.rect.h !== 0) fail('Tower panel takes mobile layout space: ' + JSON.stringify(mobile.rect));
    if (mobile.desktop) fail('TowerView.isDesktop true on mobile');
    if (mobile.snapshot.initialized || mobile.snapshot.drawCount !== 0) fail('Desktop tower view initialized on mobile: ' + JSON.stringify(mobile.snapshot));
    if (mobile.mobileSnap.initialized || mobile.mobileSnap.drawCount !== 0) fail('Mobile tower view initialized while off: ' + JSON.stringify(mobile.mobileSnap));
    if (mobile.afterCall.initialized || mobile.afterCall.drawCount !== 0) fail('TowerView.update did work on mobile');
    if (mobile.contextCalls !== 0) fail('Tower canvas context created on mobile while off: ' + mobile.contextCalls);
    if (mobile.canvasW !== 0 || mobile.canvasH !== 0) fail('Tower canvas allocated backing store on mobile');
    if (mobile.mobilePanelDisplay !== 'none' || mobile.mobilePanelRect.w !== 0 || mobile.mobilePanelRect.h !== 0) fail('Mobile tower panel visible while off');
    if (mobile.cameraDisplay === 'none' || mobile.cameraRect.w <= 0 || mobile.cameraRect.l < 0 || mobile.cameraRect.r > 390) fail('Camera button missing/offscreen on mobile: ' + JSON.stringify(mobile));
    if (mobile.cameraPressed !== 'false') fail('Camera button starts pressed');
    if (mobile.scrollW !== 390 || mobile.scrollH !== 844) fail('Mobile page overflow changed: ' + mobile.scrollW + 'x' + mobile.scrollH);
    if (!mobile.cockpit) fail('Mobile cockpit missing');
    await mctx.close();

    /* 7. Mobile/tablet camera toggle, replacement layout, lights, pause and lifecycle. */
    const mobileSizes = [
      [430, 932, true], [320, 640, true], [360, 800, true], [844, 390, true],
      [768, 1024, true], [1024, 1366, true], [1152, 1536, true],
      [1080, 480, true], [1024, 768, false]
    ];
    for (const [w, h, isMob] of mobileSizes) {
      const c = await browser.newContext({ viewport: { width: w, height: h }, isMobile: isMob, hasTouch: isMob, deviceScaleFactor: 1 });
      await c.addInitScript(() => {
        let vt = 1000;
        window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
        window.__mobileTowerCtx = 0;
        const orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (...args) {
          if (this.id === 'mobileTowerCanvas' && args[0] === '2d') window.__mobileTowerCtx++;
          return orig.apply(this, args);
        };
      });
      const pg = await c.newPage();
      const gl = [];
      pg.on('console', (m) => {
        if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently|AudioContext/.test(m.text())) errors.push(`${w}x${h} console ${m.type()}: ${m.text()}`);
      });
      pg.on('pageerror', (e) => errors.push(`${w}x${h} pageerror: ${e.message}`));
      await pg.goto(URL, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(180);
      const pre = await pg.evaluate(() => {
        const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
        const cam = document.getElementById('cameraBtn');
        const panel = document.getElementById('mobileTowerPanel');
        const buttons = Array.from(document.querySelectorAll('.topbar button')).filter((el) => {
          const st = getComputedStyle(el);
          return st.display !== 'none' && st.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
        }).map((el) => ({ id: el.id || el.className, ...r(el) }));
        const ms = window.TowerView.snapshot('mobile');
        const p2 = document.querySelector('.p2-panel'), ped = document.querySelector('.pedestal');
        return {
          cam: r(cam), camDisplay: getComputedStyle(cam).display, camPressed: cam.getAttribute('aria-pressed'),
          panelDisplay: getComputedStyle(panel).display, panel: r(panel),
          p2Display: getComputedStyle(p2).display, pedDisplay: getComputedStyle(ped).display,
          buttons, iw: innerWidth, ih: innerHeight,
          scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
          msInit: ms.initialized, msDraws: ms.drawCount, ctxCalls: window.__mobileTowerCtx
        };
      });
      if (pre.camDisplay === 'none' || pre.cam.w <= 0) fail(`${w}x${h}: camera button hidden on responsive layout`);
      if (pre.cam.l < -0.5 || pre.cam.r > w + 0.5) fail(`${w}x${h}: camera button outside topbar viewport: ${JSON.stringify(pre.cam)}`);
      for (const b of pre.buttons) {
        if (b.l < -0.5 || b.r > w + 0.5) fail(`${w}x${h}: topbar button ${b.id} overflows viewport: ${JSON.stringify(b)}`);
      }
      if (pre.camPressed !== 'false') fail(`${w}x${h}: camera button initial pressed state wrong`);
      if (pre.panelDisplay !== 'none' || pre.panel.w !== 0 || pre.panel.h !== 0) fail(`${w}x${h}: mobile tower panel visible while off`);
      if (pre.p2Display === 'none' || pre.pedDisplay === 'none') fail(`${w}x${h}: controls hidden while external view off`);
      if (pre.msInit || pre.msDraws !== 0 || pre.ctxCalls !== 0) fail(`${w}x${h}: mobile tower worked while off: ${JSON.stringify({ init: pre.msInit, draws: pre.msDraws, ctx: pre.ctxCalls })}`);
      if (pre.scrollW > w + 0.5 || pre.scrollH > h + 0.5) fail(`${w}x${h}: page overflow before toggle ${pre.scrollW}x${pre.scrollH}`);

      await pg.locator('#cameraBtn').click();
      await pg.waitForTimeout(200);
      let post = await pg.evaluate(() => {
        const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
        const cam = document.getElementById('cameraBtn');
        const panel = document.getElementById('mobileTowerPanel');
        const cv = document.getElementById('mobileTowerCanvas');
        const p2 = document.querySelector('.p2-panel'), ped = document.querySelector('.pedestal'), main = document.querySelector('.main-panel');
        const s = window.TowerView.snapshot('mobile');
        const ds = window.TowerView.snapshot();
        return {
          pressed: cam.getAttribute('aria-pressed'), label: cam.getAttribute('aria-label'), title: cam.title,
          panelDisplay: getComputedStyle(panel).display, panel: r(panel), canvas: r(cv),
          canvasW: cv.width, canvasH: cv.height,
          p2Display: getComputedStyle(p2).display, pedDisplay: getComputedStyle(ped).display,
          main: r(main), s, dsInit: ds.initialized,
          msInit: s.initialized, surface: s.surface, active: s.active, draws: s.drawCount,
          cssW: s.canvas.cssW, cssH: s.canvas.cssH, scale: s.aircraft.scale, mode: s.aircraft.renderMode,
          hasTag: 'tag' in s.aircraft, hasMarker: 'markerLengthPx' in s.aircraft,
          ctxCalls: window.__mobileTowerCtx,
          iw: innerWidth, ih: innerHeight, scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight
        };
      });
      if (post.pressed !== 'true') fail(`${w}x${h}: camera button not pressed after click`);
      if (!/Return|cockpit/i.test(post.label || '') || !/Return|cockpit/i.test(post.title || '')) fail(`${w}x${h}: active camera accessible label/title wrong: ${post.label}/${post.title}`);
      if (post.panelDisplay === 'none' || post.panel.w < 120 || post.panel.h < 80) fail(`${w}x${h}: mobile tower panel not visible/large enough: ${JSON.stringify(post.panel)}`);
      if (post.panel.l < -1 || post.panel.r > w + 1 || post.panel.t < -1 || post.panel.b > h + 1) fail(`${w}x${h}: mobile tower panel outside viewport: ${JSON.stringify(post.panel)}`);
      if (post.canvasW < 100 || post.canvasH < 80) fail(`${w}x${h}: mobile tower canvas backing too small ${post.canvasW}x${post.canvasH}`);
      if (post.p2Display !== 'none' || post.pedDisplay !== 'none') fail(`${w}x${h}: P2/pedestal not hidden in external view`);
      if (post.main.w <= 0 || post.main.h <= 0) fail(`${w}x${h}: main instruments hidden in external view`);
      const overlapMain = Math.min(post.panel.r, post.main.r) > Math.max(post.panel.l, post.main.l) + 1 &&
        Math.min(post.panel.b, post.main.b) > Math.max(post.panel.t, post.main.t) + 1;
      if (overlapMain) fail(`${w}x${h}: mobile tower panel covers main instruments: ${JSON.stringify({ panel: post.panel, main: post.main })}`);
      if (!post.msInit || post.surface !== 'mobile' || !post.active || post.draws <= 0) fail(`${w}x${h}: mobile tower surface not initialized/active: ${JSON.stringify(post)}`);
      if (post.dsInit) fail(`${w}x${h}: desktop tower surface initialized on mobile layout`);
      if (post.scale !== 1 || post.mode !== 'model' || post.hasTag || post.hasMarker) fail(`${w}x${h}: mobile tower scale/tag/marker wrong: ${JSON.stringify(post)}`);
      if (post.ctxCalls < 1) fail(`${w}x${h}: mobile tower canvas context never created after toggle`);
      if (post.scrollW > w + 0.5 || post.scrollH > h + 0.5) fail(`${w}x${h}: page overflow after toggle ${post.scrollW}x${post.scrollH}`);
      if (w === 1024 && h === 768) {
        if (post.panel.w < 180 || post.panel.h < 300) fail('1024x768 scaled board tower panel too small: ' + JSON.stringify(post.panel));
        if (post.main.r > post.panel.l + 1) fail('1024x768 tower panel overlaps main instruments');
      }

      if (w === 430 && h === 932) {
        // Pause + default weather attenuation + deterministic strobe freeze on mobile.
        await pg.locator('#pauseBtn').click();
        await pg.waitForTimeout(120);
        const before = await pg.evaluate(() => {
          const s = window.TowerView.snapshot('mobile');
          return {
            strobe: s.input.strobeIntensity, time: s.input.time, draws: s.drawCount,
            visibilityM: s.visibilityM, ceilingFt: s.ceilingFt, sceneFog: s.sceneFog,
            aircraftTransmission: s.aircraftTransmission, weather: s.weather
          };
        });
        if (before.visibilityM !== 3200 || before.ceilingFt !== 600 || before.sceneFog < 0.5) {
          fail('Mobile tower did not receive default weather: ' + JSON.stringify(before));
        }
        if (!(before.aircraftTransmission < 0.1)) fail('Mobile default weather did not attenuate distant aircraft: ' + before.aircraftTransmission);
        await pg.waitForTimeout(180);
        const stillFrozen = await pg.evaluate(() => {
          const s = window.TowerView.snapshot('mobile');
          return { strobe: s.input.strobeIntensity, time: s.input.time };
        });
        if (Math.abs(stillFrozen.strobe - before.strobe) > 1e-9 || stillFrozen.time !== before.time) fail('Mobile strobe did not freeze when paused');
        // UI switch wiring still updates the mobile tower light state under haze.
        await pg.locator('.light-switch[data-light="left"]').click();
        await pg.waitForTimeout(150);
        const uiLight = await pg.evaluate(() => {
          const s = window.TowerView.snapshot('mobile');
          const l = s.lights.landing.find((x) => x.side === 'left');
          return { inputLeft: s.input.lightsLeft, inputRight: s.input.lightsRight, on: l.on, visible: l.visible, transmission: l.transmission };
        });
        if (!uiLight.inputLeft || uiLight.inputRight || !uiLight.on || uiLight.visible || !(uiLight.transmission < 0.05)) {
          fail('Mobile left switch wiring/weather attenuation wrong: ' + JSON.stringify(uiLight));
        }
        // Clear-weather synthetic mobile render verifies visible landing/strobe lights on mobile canvas.
        const mobileLights = await pg.evaluate(() => {
          const sc = window.__trainerSnapshot().scenario;
          const R = window.Runway;
          const geo = R.createGeometry({
            thr: sc.runwayTHR, inboundTrueDeg: sc.crs + 3, varDeg: 3,
            thrElevFt: sc.thrElevFt, endElevFt: sc.endElevFt, ldaM: sc.ldaM,
            widthM: sc.widthM, displacedM: sc.displacedM, rdhFt: sc.rdhFt,
            gsDeg: sc.gsDeg, locHalfAngleDeg: sc.locHalfAngleDeg, locHalfWidthFt: sc.locHalfWidthFt
          });
          const pos = geo.fromRunway(-0.5, 0);
          const base = {
            geometry: geo, x: pos.x, y: pos.y, altFt: 220, hdgMag: sc.crs,
            pitchDeg: 2, rollDeg: 0, gsKt: 150, phase: 'air', onGround: false,
            gearDown: true, flaps: 30, spoilersDeployed: false, paused: true,
            time: 0.6, weather: { visibilityM: 80000, ceilingFt: null }, runwayId: geo.runwayId
          };
          function render(left, right, time) {
            window.TowerView.updateMobile(Object.assign({}, base, { lightsLeft: left, lightsRight: right, time }));
            const s = window.TowerView.snapshot('mobile');
            const cv = document.getElementById('mobileTowerCanvas');
            const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
            const sx = cv.width / s.canvas.cssW, sy = cv.height / s.canvas.cssH;
            const l = s.lights.landing.find((x) => x.side === 'left');
            let sum = 0;
            if (Number.isFinite(l.x) && Number.isFinite(l.y)) {
              for (let yy = Math.max(0, Math.floor((l.y - 4) * sy)); yy <= Math.min(cv.height - 1, Math.ceil((l.y + 4) * sy)); yy++) {
                for (let xx = Math.max(0, Math.floor((l.x - 4) * sx)); xx <= Math.min(cv.width - 1, Math.ceil((l.x + 4) * sx)); xx++) {
                  const i = (yy * cv.width + xx) * 4;
                  sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                }
              }
            }
            return { s, sum };
          }
          const off = render(false, false, 0.6);
          const left = render(true, false, 0.6);
          const both = render(true, true, 0.6);
          const flash = render(false, false, 0.04);
          return {
            off: { sum: off.sum, trans: off.s.aircraftTransmission, weather: off.s.weather },
            left: { sum: left.sum, landing: left.s.lights.landing, nav: left.s.lights.nav },
            both: { landing: both.s.lights.landing },
            flash: { strobes: flash.s.lights.strobes, input: flash.s.input },
            parked: window.TowerView.snapshot('mobile')
          };
        });
        if (!(mobileLights.left.landing.find((x) => x.side === 'left').on && mobileLights.left.landing.find((x) => x.side === 'left').visible &&
              mobileLights.left.landing.find((x) => x.side === 'left').intensity > 0.6 &&
              mobileLights.left.landing.find((x) => x.side === 'left').glowRadius > mobileLights.left.nav[0].glowRadius)) {
          fail('Mobile landing light not prominent in clear weather: ' + JSON.stringify(mobileLights.left));
        }
        if (!(mobileLights.left.sum > mobileLights.off.sum + 80)) fail('Mobile landing light did not brighten canvas: ' + mobileLights.off.sum + ' -> ' + mobileLights.left.sum);
        if (!mobileLights.both.landing.every((l) => l.on && l.visible)) fail('Mobile both landing lights not visible in clear weather');
        const ms = mobileLights.flash.strobes[0], ml = mobileLights.left.landing.find((x) => x.side === 'left');
        if (!(ms.visible && ms.coreRadius / ml.coreRadius >= 1.05 && ms.coreRadius / ml.coreRadius <= 1.3 &&
              ms.glowRadius / ml.glowRadius >= 1.05 && ms.glowRadius / ml.glowRadius <= 1.3 &&
              ms.haloAlpha / ml.haloAlpha >= 1.03 && ms.haloAlpha / ml.haloAlpha <= 1.25)) {
          fail('Mobile strobe/landing ratios wrong: ' + JSON.stringify({ strobe: ms, landing: ml }));
        }
        await pg.locator('.light-switch[data-light="left"]').click();
        await pg.waitForTimeout(100);
        await pg.locator('#pauseBtn').click();
        await pg.waitForTimeout(120);
      }

      // Toggle off restores controls and stops mobile canvas rendering.
      await pg.locator('#cameraBtn').click();
      await pg.waitForTimeout(160);
      const off1 = await pg.evaluate(() => {
        const panel = document.getElementById('mobileTowerPanel');
        const p2 = document.querySelector('.p2-panel'), ped = document.querySelector('.pedestal');
        const s = window.TowerView.snapshot('mobile');
        return {
          pressed: document.getElementById('cameraBtn').getAttribute('aria-pressed'),
          panelDisplay: getComputedStyle(panel).display,
          p2Display: getComputedStyle(p2).display, pedDisplay: getComputedStyle(ped).display,
          active: s.active, draws: s.drawCount, p2Rect: p2.getBoundingClientRect().width, pedRect: ped.getBoundingClientRect().width
        };
      });
      if (off1.pressed !== 'false') fail(`${w}x${h}: camera button not unpressed after off`);
      if (off1.panelDisplay !== 'none') fail(`${w}x${h}: tower panel still visible after off`);
      if (off1.p2Display === 'none' || off1.pedDisplay === 'none' || off1.p2Rect <= 0 || off1.pedRect <= 0) fail(`${w}x${h}: controls not restored after off: ${JSON.stringify(off1)}`);
      if (off1.active) fail(`${w}x${h}: mobile tower surface still active after off`);
      await pg.waitForTimeout(240);
      const off2 = await pg.evaluate(() => window.TowerView.snapshot('mobile').drawCount);
      if (off2 !== off1.draws) fail(`${w}x${h}: mobile tower continued rendering while off: ${off1.draws} -> ${off2}`);
      await c.close();
    }

    /* 8. Mobile lifecycle: reset/running flight/pause/orientation resize while external view active. */
    {
      const c = await browser.newContext({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
      await c.addInitScript(() => {
        let vt = 1000;
        window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
      });
      const pg = await c.newPage();
      pg.on('console', (m) => {
        if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently|AudioContext/.test(m.text())) errors.push('lifecycle console ' + m.type() + ': ' + m.text());
      });
      pg.on('pageerror', (e) => errors.push('lifecycle pageerror: ' + e.message));
      await pg.goto(URL, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(180);
      await pg.locator('#cameraBtn').click();
      await pg.waitForTimeout(180);
      const life0 = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        const cv = document.getElementById('mobileTowerCanvas');
        return { active: s.active, draws: s.drawCount, cw: cv.width, ch: cv.height, panel: getComputedStyle(document.getElementById('mobileTowerPanel')).display };
      });
      if (!life0.active || life0.draws <= 0) fail('Lifecycle: external view did not start');
      // Reset while active and running.
      await pg.locator('#resetBtn').click();
      await pg.waitForTimeout(180);
      const life1 = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        return { active: s.active, draws: s.drawCount, panel: getComputedStyle(document.getElementById('mobileTowerPanel')).display, pressed: document.getElementById('cameraBtn').getAttribute('aria-pressed'), alt: s.hud.metaText };
      });
      if (!life1.active || life1.panel === 'none' || life1.pressed !== 'true') fail('Lifecycle: reset exited external view: ' + JSON.stringify(life1));
      if (!(life1.draws > life0.draws)) fail('Lifecycle: tower did not redraw after reset');
      // Short final while active.
      await pg.locator('#shortFinalBtn').click();
      await pg.waitForTimeout(220);
      const life2 = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        return { active: s.active, phase: window.__trainerSnapshot().sim.phase, mode: s.aircraft.renderMode, alt: s.aircraft.heightAboveGroundM };
      });
      if (!life2.active || life2.phase !== 'air') fail('Lifecycle: short final failed with external view active: ' + JSON.stringify(life2));
      // Pause/resume.
      await pg.locator('#pauseBtn').click();
      await pg.waitForTimeout(100);
      const pausedS = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        return { t: s.input.time, strobe: s.input.strobeIntensity, draws: s.drawCount };
      });
      await pg.waitForTimeout(160);
      const pausedS2 = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        return { t: s.input.time, strobe: s.input.strobeIntensity, draws: s.drawCount };
      });
      if (pausedS.t !== pausedS2.t || Math.abs(pausedS.strobe - pausedS2.strobe) > 1e-9) fail('Lifecycle: paused sim time/strobe moved');
      if (pausedS2.draws !== pausedS.draws) fail('Lifecycle: paused external view redrew unchanged frame');
      await pg.locator('#pauseBtn').click();
      await pg.waitForTimeout(180);
      const resumedDraws = await pg.evaluate(() => window.TowerView.snapshot('mobile').drawCount);
      if (!(resumedDraws > pausedS2.draws)) fail('Lifecycle: resumed external view did not redraw');
      // Resize/orientation while active.
      await pg.setViewportSize({ width: 932, height: 430 });
      await pg.waitForTimeout(240);
      const life3 = await pg.evaluate(() => {
        const s = window.TowerView.snapshot('mobile');
        const r = document.getElementById('mobileTowerPanel').getBoundingClientRect();
        const cv = document.getElementById('mobileTowerCanvas');
        return { active: s.active, panel: { l: r.left, t: r.top, r: r.right, b: r.bottom }, cw: cv.width, ch: cv.height, cssW: s.canvas.cssW, cssH: s.canvas.cssH, iw: innerWidth, ih: innerHeight };
      });
      if (!life3.active) fail('Lifecycle: resize/orientation exited external view');
      if (life3.panel.l < -1 || life3.panel.r > 932 + 1 || life3.panel.t < -1 || life3.panel.b > 430 + 1) fail('Lifecycle: resized panel outside viewport: ' + JSON.stringify(life3));
      if (life3.cssW < 100 || life3.cssH < 80 || life3.cw < 100) fail('Lifecycle: resized canvas too small: ' + JSON.stringify(life3));
      // Toggle off after resize restores controls.
      await pg.locator('#cameraBtn').click();
      await pg.waitForTimeout(160);
      const life4 = await pg.evaluate(() => {
        const p2 = document.querySelector('.p2-panel'), ped = document.querySelector('.pedestal');
        const s = window.TowerView.snapshot('mobile');
        return { p2: getComputedStyle(p2).display, ped: getComputedStyle(ped).display, active: s.active, pressed: document.getElementById('cameraBtn').getAttribute('aria-pressed') };
      });
      if (life4.p2 === 'none' || life4.ped === 'none' || life4.active || life4.pressed !== 'false') fail('Lifecycle: toggle off after resize failed: ' + JSON.stringify(life4));
      await c.close();
    }
  } catch (err) {
    fail('Unexpected error: ' + (err && err.stack ? err.stack : String(err)));
  }

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
