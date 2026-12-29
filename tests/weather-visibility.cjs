/* Focused regression for weather visibility, cloud base and weather randomization.
 * Run: node tests/weather-visibility.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route('https://eaip.lvnl.nl/**', (r) => r.abort());
  const p = await ctx.newPage();
  p.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !/willReadFrequently/.test(m.text())) {
      errors.push(m.type() + ': ' + m.text());
    }
  });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(100);

  /* 1. Optical model: distance attenuation, visibility, cloud base and lights. */
  const optics = await p.evaluate(() => {
    const O = window.Runway.weatherOptics;
    if (typeof O !== 'function') return { missing: true };
    const base = { visibilityM: 3000, ceilingFt: 500 };
    const surface = [0.2, 0.5, 1, 2, 3].map((d) => O(base, 100, d * 1852, null).trans);
    const surfaceAt1 = O(base, 100, 1852, null).trans;
    const lightAt1 = O(base, 100, 1852, { light: true }).trans;
    const aboveCloud = O(base, 900, 0.5 * 1852, null).trans;
    const belowCloud = O(base, 450, 0.5 * 1852, null).trans;
    const lowVis = O({ visibilityM: 1500, ceilingFt: 500 }, 100, 1852, null).trans;
    const highVis = O({ visibilityM: 8000, ceilingFt: 500 }, 100, 1852, null).trans;
    const noWeather = O(null, 1000, 1852, null).trans;
    const noLimits = O({}, 0, 0, null);
    return { surface, surfaceAt1, lightAt1, aboveCloud, belowCloud, lowVis, highVis, noWeather, noLimits };
  });
  if (optics.missing) fail('Runway.weatherOptics is not exposed');
  else {
    for (let i = 1; i < optics.surface.length; i++) {
      if (!(optics.surface[i] < optics.surface[i - 1])) {
        fail('Distance visibility did not attenuate targets: ' + optics.surface.map((v) => v.toFixed(3)).join(', '));
      }
    }
    if (!(optics.lightAt1 > optics.surfaceAt1 * 1.4)) fail('Approach lights do not penetrate visibility farther than surfaces');
    if (!(optics.aboveCloud < 0.1 && optics.belowCloud > 0.4 && optics.belowCloud > optics.aboveCloud * 5)) {
      fail('Cloud base did not obscure runway above the deck: above=' + optics.aboveCloud.toFixed(3) + ' below=' + optics.belowCloud.toFixed(3));
    }
    if (!(optics.highVis > optics.lowVis * 2)) fail('Reported visibility did not change optical transmission');
    if (!(optics.noWeather > 0.8)) fail('Missing weather should default to clear air');
    if (!optics.noLimits || optics.noLimits.obsc !== 0) fail('Empty weather/zero distance should have no obscuration');
  }

  /* 2. Rendered canvas: runway emerges along the approach and below cloud base. */
  const rendered = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    const r = s.scenario;
    const geo = window.Runway.createGeometry({
      thr: r.runwayTHR, inboundTrueDeg: r.crs + 3, varDeg: 3,
      thrElevFt: r.thrElevFt, endElevFt: r.endElevFt,
      ldaM: r.ldaM, widthM: r.widthM, displacedM: r.displacedM,
      rdhFt: r.rdhFt, gsDeg: r.gsDeg,
      locHalfAngleDeg: r.locHalfAngleDeg, locHalfWidthFt: r.locHalfWidthFt
    });
    const W = 1320, H = 840, maskH = 122, cx = W / 2;
    function render(weather, distNm) {
      const pos = geo.fromRunway(-distNm, 0);
      const alt = geo.pathAltFt(-distNm);
      const ra = alt - geo.surfaceElevFt(-distNm);
      const pose = {
        x: pos.x, y: pos.y, altFt: alt, hdgMag: r.crs,
        pitchDeg: 2.5, rollDeg: 0, raFt: ra, gsAngleDeg: 0,
        lightsOn: true, weather
      };
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      window.Runway.createView(c).draw(geo, pose, { mobile: false });
      const data = c.getContext('2d').getImageData(0, 0, W, maskH).data;
      let dark = 0, green = 0, corridorContrast = 0;
      for (let i = 0; i < data.length; i += 4) {
        const R = data[i], G = data[i + 1], B = data[i + 2];
        const lum = R + G + B;
        if (lum < 450) dark++;
        if (G > 170 && G > R * 1.55 && G > B * 1.15) green++;
        const px = (i / 4) % W;
        if (px > cx - 120 && px < cx + 120) {
          const diff = Math.abs(R - 170) + Math.abs(G - 178) + Math.abs(B - 184);
          if (diff > 60) corridorContrast++;
        }
      }
      return { distNm, ra: Math.round(ra), dark, green, corridorContrast };
    }
    return {
      descent: [2.5, 2, 1.5, 1, 0.5].map((d) => render({ visibilityM: 3500, ceilingFt: 450 }, d)),
      cloud: {
        above: render({ visibilityM: 10000, ceilingFt: 150 }, 1),
        below: render({ visibilityM: 10000, ceilingFt: 600 }, 1)
      },
      visibility: {
        low: render({ visibilityM: 2200, ceilingFt: 800 }, 0.75),
        mid: render({ visibilityM: 4200, ceilingFt: 800 }, 0.75),
        high: render({ visibilityM: 8000, ceilingFt: 800 }, 0.75)
      }
    };
  });

  const dc = rendered.descent.map((x) => x.corridorContrast);
  for (let i = 1; i < dc.length; i++) {
    if (!(dc[i] > dc[i - 1])) fail('Runway did not become clearer along the descent: ' + dc.join(' -> '));
  }
  if (!(rendered.descent[0].ra > 450 && rendered.descent[4].ra < 450)) fail('Descent test did not cross cloud base');
  if (!(dc[0] < dc[3] * 0.25)) fail('Above-cloud distant runway remained too visible: ' + dc.join(' -> '));
  if (!(dc[3] < dc[4] * 0.5)) fail('Close runway did not clear further below cloud base: ' + dc.join(' -> '));

  const cloudAbove = rendered.cloud.above, cloudBelow = rendered.cloud.below;
  if (!(cloudAbove.dark < cloudBelow.dark * 0.05)) fail('Rendered runway was not obscured above cloud base: ' + cloudAbove.dark + ' vs ' + cloudBelow.dark);
  if (!(cloudAbove.corridorContrast < cloudBelow.corridorContrast * 0.2)) fail('Above-cloud contrast too high: ' + cloudAbove.corridorContrast + ' vs ' + cloudBelow.corridorContrast);
  if (!(cloudBelow.green >= 20 && cloudAbove.green <= 2)) fail('Threshold lights did not show only below cloud base: ' + cloudAbove.green + ' / ' + cloudBelow.green);

  const vLow = rendered.visibility.low, vMid = rendered.visibility.mid, vHigh = rendered.visibility.high;
  if (!(vLow.corridorContrast < vMid.corridorContrast && vMid.corridorContrast < vHigh.corridorContrast)) {
    fail('Rendered visibility did not improve with reported visibility: ' + [vLow, vMid, vHigh].map((v) => v.corridorContrast).join(' -> '));
  }
  if (!(vHigh.corridorContrast > vLow.corridorContrast * 5)) fail('High visibility did not clear the runway much more than low visibility');

  /* 3. Weather generation: randomized within simulation bounds. */
  const random = await p.evaluate(() => {
    const H = window.EHEHApproaches;
    const orig = Math.random;
    let seed = 0x5eed1234;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const issues = [];
    const summary = {};
    try {
      for (const runway of ['03', '21']) {
        for (const v of H.VARIANTS) {
          const key = runway + '-' + v.id;
          const sc = H.buildScenario({ runway, variant: v.id });
          const isIls = v.kind === 'ILS';
          const maxCeil = isIls ? 1800 : 3500;
          const minVis = isIls ? 2200 : 3000;
          const maxVis = isIls ? 6500 : 10000;
          const stat = {
            kind: v.kind, qnh: new Set(), windDir: new Set(), windSpd: new Set(),
            ceiling: new Set(), visibility: new Set(),
            minCeil: Infinity, maxCeil: -Infinity, minVis: Infinity, maxVis: -Infinity
          };
          for (let i = 0; i < 120; i++) {
            const w = H.generateWeather(runway, v.id);
            const angle = (w.windDir - sc.crs) * Math.PI / 180;
            const head = w.windSpd * Math.cos(angle);
            const cross = w.windSpd * Math.sin(angle);
            if (!(head > 0 && Math.abs(head - w.headwindKt) <= 0.51)) issues.push(key + ' bad headwind');
            if (!(Math.abs(cross) <= 12 && Math.abs(cross - w.crosswindKt) <= 0.51)) issues.push(key + ' bad crosswind');
            if (!(w.qnh >= 990 && w.qnh <= 1030 && w.qnh !== 1013)) issues.push(key + ' bad QNH ' + w.qnh);
            if (!(w.ceilingFt > sc.ochFt && w.ceilingFt <= maxCeil && w.ceilingFt === w.ceilingAglFt)) issues.push(key + ' bad ceiling ' + w.ceilingFt);
            if (!(w.visibilityM >= minVis && w.visibilityM <= maxVis)) issues.push(key + ' bad visibility ' + w.visibilityM);
            if (w.visKm !== (w.visibilityM / 1000).toFixed(1)) issues.push(key + ' bad visKm');
            if (!w.label.includes('QNH ' + w.qnh + ' hPa') || !w.label.includes('ceiling ' + w.ceilingFt + ' ft AGL') || !w.label.includes('vis ' + w.visKm + ' km')) {
              issues.push(key + ' incomplete weather label');
            }
            stat.qnh.add(w.qnh);
            stat.windDir.add(w.windDir);
            stat.windSpd.add(w.windSpd);
            stat.ceiling.add(w.ceilingFt);
            stat.visibility.add(w.visibilityM);
            stat.minCeil = Math.min(stat.minCeil, w.ceilingFt);
            stat.maxCeil = Math.max(stat.maxCeil, w.ceilingFt);
            stat.minVis = Math.min(stat.minVis, w.visibilityM);
            stat.maxVis = Math.max(stat.maxVis, w.visibilityM);
          }
          summary[key] = {
            kind: stat.kind,
            qnh: stat.qnh.size, windDir: stat.windDir.size, windSpd: stat.windSpd.size,
            ceiling: stat.ceiling.size, visibility: stat.visibility.size,
            minCeil: stat.minCeil, maxCeil: stat.maxCeil, minVis: stat.minVis, maxVis: stat.maxVis
          };
        }
      }
    } finally {
      Math.random = orig;
    }
    return { issues, summary };
  });
  if (random.issues.length) fail('Weather generation invariant failed: ' + random.issues.slice(0, 4).join('; '));
  for (const [key, s] of Object.entries(random.summary)) {
    for (const field of ['qnh', 'windDir', 'windSpd', 'ceiling', 'visibility']) {
      if (!(s[field] >= 8)) fail('Weather randomization lacks variety for ' + key + ' ' + field + ': ' + s[field]);
    }
    const isIls = s.kind === 'ILS';
    if (!(s.minCeil <= (isIls ? 600 : 800))) fail('Weather randomization lacks low ceilings for ' + key + ': ' + s.minCeil);
    if (!(s.maxCeil >= (isIls ? 1500 : 2500))) fail('Weather randomization lacks high ceilings for ' + key + ': ' + s.maxCeil);
    if (!(s.minVis <= (isIls ? 3500 : 5500))) fail('Weather randomization lacks low visibility for ' + key + ': ' + s.minVis);
    if (!(s.maxVis >= (isIls ? 5500 : 8000))) fail('Weather randomization lacks high visibility for ' + key + ': ' + s.maxVis);
  }

  /* 4. Approach chooser "New weather" actually redraws randomized conditions. */
  await p.evaluate(() => {
    let seed = 0x1234abcd;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  await p.locator('#approachBtn').click();
  await p.waitForTimeout(60);
  const previewText = async () => ((await p.locator('#weatherPreview').innerText()) || '').replace(/\s+/g, ' ').trim();
  const previews = [await previewText()];
  for (let i = 0; i < 2; i++) {
    await p.locator('#rerollWeather').click();
    previews.push(await previewText());
  }
  if (new Set(previews).size < 2) fail('New weather did not change the approach preview: ' + JSON.stringify(previews));
  if (previews.some((t) => !/QNH \d+ hPa/.test(t) || !/Ceiling \d+ ft AGL/.test(t) || !/visibility [\d.]+ km/.test(t))) {
    fail('Weather preview missing randomized fields: ' + JSON.stringify(previews));
  }
  await p.locator('[data-close="approachDialog"]').first().click();

  await browser.close();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('weather visibility, cloud base and randomization ok');
})().catch((e) => { console.error(e); process.exit(1); });
