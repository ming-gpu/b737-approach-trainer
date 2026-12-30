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

    const snapStart = await page.evaluate(() => window.TowerView.snapshot());
    if (!snapStart.initialized || !snapStart.desktop) fail('Tower snapshot not initialized');
    if (snapStart.tower.chartA !== 1648 || snapStart.tower.chartC !== 401) fail('Tower not fixed at EHEH TWR chart position: ' + JSON.stringify(snapStart.tower));
    if (snapStart.tower.camera.x !== 0 || snapStart.tower.camera.y !== 38 || snapStart.tower.camera.z !== 0) {
      fail('Tower camera position not fixed: ' + JSON.stringify(snapStart.tower.camera));
    }
    if (snapStart.canvas.width < 250 || snapStart.canvas.height < 90) fail('Tower canvas backing store too small: ' + JSON.stringify(snapStart.canvas));
    if (snapStart.aircraft.scale !== 1) fail('Aircraft geometry scale is not 1.0: ' + snapStart.aircraft.scale);
    if (snapStart.aircraft.naturalExtentPx >= 6) fail('Start aircraft expected distant sub-6px model');
    if (snapStart.aircraft.renderMode !== 'marker') fail('Distant aircraft should use compact marker/tag, not enlarged mesh: ' + snapStart.aircraft.renderMode);
    if (!(snapStart.aircraft.markerLengthPx > 0 && snapStart.aircraft.markerLengthPx <= 5)) {
      fail('Distant marker exceeds 5 px cap: ' + snapStart.aircraft.markerLengthPx);
    }
    if (!snapStart.aircraft.bbox || snapStart.aircraft.bbox.maxX - snapStart.aircraft.bbox.minX > 7 ||
        snapStart.aircraft.bbox.maxY - snapStart.aircraft.bbox.minY > 7) {
      fail('Distant marker is oversized: ' + JSON.stringify(snapStart.aircraft.bbox));
    }
    if (snapStart.aircraft.tag !== 'B38M') fail('Aircraft tag is not B38M: ' + snapStart.aircraft.tag);
    if (!snapStart.aircraft.shadowVisible) fail('Aircraft ground shadow not drawn at start');
    const startCanvas = await canvasScan(page);
    if (!startCanvas || startCanvas.colors < 80 || startCanvas.green < 100 || startCanvas.gray < 100 || startCanvas.sky < 100 || startCanvas.bright < 10) {
      fail('Tower scene lacks sky/ground/pavement/markings detail: ' + JSON.stringify(startCanvas));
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
    if (!sShort.aircraft.shadowVisible || !sShort.aircraft.shadowBounds) fail('Short-final aircraft shadow missing');
    if (sShort.aircraft.shadowBounds.minY >= sShort.aircraft.shadowBounds.maxY) fail('Short-final shadow has zero footprint');
    if (sShort.aircraft.shadowBounds.maxY - sShort.aircraft.shadowBounds.minY < 1.4) fail('Short-final ground shadow too compressed to read');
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
    if (sShort.aircraft.renderMode === 'marker') {
      if (!(sShort.aircraft.markerLengthPx > 0 && sShort.aircraft.markerLengthPx <= 5)) {
        fail('Short-final distant marker exceeds 5 px cap: ' + sShort.aircraft.markerLengthPx);
      }
    } else if (sShort.aircraft.faces < 200) {
      fail('Short-final 3D model missing faces');
    }
    const shortCanvas = await canvasScan(page);
    if (shortCanvas.hash === startCanvas.hash) fail('Tower view did not update from initial approach to short final');
    if (shortCanvas.gray < 100 || shortCanvas.green < 100 || shortCanvas.bright < 4) fail('Short-final airport pavement/markings not visible');
    const shadowPixels = await page.evaluate(() => {
      const s = window.TowerView.snapshot();
      const c = document.getElementById('towerCanvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const b = s.aircraft.shadowBounds;
      const sx = c.width / s.canvas.cssW, sy = c.height / s.canvas.cssH;
      let dark = 0, total = 0;
      for (let y = Math.ceil(b.minY); y <= Math.floor(b.maxY); y++) {
        for (let x = Math.ceil(b.minX); x <= Math.floor(b.maxX); x++) {
          const ix = Math.round(x * sx), iy = Math.round(y * sy);
          if (ix < 0 || iy < 0 || ix >= c.width || iy >= c.height) continue;
          const i = (iy * c.width + ix) * 4;
          const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          total++;
          if (l < 130) dark++;
        }
      }
      return { dark, total };
    });
    if (!(shadowPixels.dark > 0)) fail('Ground shadow not visibly dark on canvas: ' + JSON.stringify(shadowPixels));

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
        let bright = 0, dark = 0, blue = 0, total = 0;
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
            pal.add((r >> 4) + ',' + (g >> 4) + ',' + (bl >> 4));
          }
        }
        return { total, bright, dark, blue, unique: pal.size };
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
      if (s.aircraft.renderMode === 'marker') {
        if (!(s.aircraft.markerLengthPx > 0 && s.aircraft.markerLengthPx <= 5)) fail(c.name + ': marker exceeds 5 px cap');
      } else {
        const ext = Math.max(s.aircraft.bbox.maxX - s.aircraft.bbox.minX, s.aircraft.bbox.maxY - s.aircraft.bbox.minY);
        if (ext < 5) fail(c.name + ': 3D model unexpectedly tiny without marker: ' + ext);
      }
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
        if (x.max > track.approach.aircraft.runwayWidthAtPointPx * 1.25 && x.mode === 'model') {
          fail('Heading sweep ballooned beyond runway scale: ' + JSON.stringify(x));
        }
        if (x.mode === 'marker' ? x.max > 7 : x.max < 5) fail('Heading sweep bad mode/size: ' + JSON.stringify(x));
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

    /* 6. Mobile has zero tower-view cost: hidden, no context, no initialization, no layout change. */
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await mctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
      window.__towerContextCalls = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        if (this.id === 'towerCanvas' && args[0] === '2d') window.__towerContextCalls++;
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
      // Calling update on mobile must stay a no-op even with a well-formed input shape.
      window.TowerView.update({ geometry: null, x: 0, y: 0, altFt: 0, hdgMag: 0 });
      return {
        display: getComputedStyle(panel).display,
        rect: { w: r.width, h: r.height },
        desktop: window.TowerView.isDesktop(),
        snapshot: snap,
        afterCall: window.TowerView.snapshot(),
        contextCalls: window.__towerContextCalls,
        canvasW: document.getElementById('towerCanvas').width,
        canvasH: document.getElementById('towerCanvas').height,
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        cockpit: !!document.getElementById('cockpit')
      };
    });
    if (mobile.display !== 'none') fail('Tower panel not display:none on mobile');
    if (mobile.rect.w !== 0 || mobile.rect.h !== 0) fail('Tower panel takes mobile layout space: ' + JSON.stringify(mobile.rect));
    if (mobile.desktop) fail('TowerView.isDesktop true on mobile');
    if (mobile.snapshot.initialized || mobile.snapshot.drawCount !== 0) fail('Tower view initialized on mobile: ' + JSON.stringify(mobile.snapshot));
    if (mobile.afterCall.initialized || mobile.afterCall.drawCount !== 0) fail('TowerView.update did work on mobile');
    if (mobile.contextCalls !== 0) fail('Tower canvas context created on mobile: ' + mobile.contextCalls);
    if (mobile.canvasW !== 0 || mobile.canvasH !== 0) fail('Tower canvas allocated backing store on mobile');
    if (mobile.scrollW !== 390 || mobile.scrollH !== 844) fail('Mobile page overflow changed: ' + mobile.scrollW + 'x' + mobile.scrollH);
    if (!mobile.cockpit) fail('Mobile cockpit missing');
    await mctx.close();
  } catch (err) {
    fail('Unexpected error: ' + (err && err.stack ? err.stack : String(err)));
  }

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
