/* Focused regression for optional live EHEH weather (Open-Meteo).
 * Run with: CHROMIUM_PATH=/snap/bin/chromium node tests/live-weather.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }
const path = require('path');
const { pathToFileURL } = require('url');
const PAGE_URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

const RESPONSE_1 = {
  current: {
    time: '2026-12-30T12:00',
    interval: 900,
    temperature_2m: 14.6,
    relative_humidity_2m: 77,
    dew_point_2m: 10.2,
    wind_speed_10m: 12.4,
    wind_direction_10m: 240,
    wind_gusts_10m: 24.2,
    pressure_msl: 1012.6,
    visibility: 8000,
    weather_code: 3,
    cloud_cover: 85,
    cloud_cover_low: 80,
    cloud_cover_mid: 40,
    cloud_cover_high: 20
  }
};

const RESPONSE_2 = {
  current: {
    time: '2026-12-30T12:15',
    interval: 900,
    temperature_2m: 8.4,
    relative_humidity_2m: 89,
    dew_point_2m: 6.4,
    wind_speed_10m: 15.2,
    wind_direction_10m: 180,
    wind_gusts_10m: 25.1,
    pressure_msl: 1004.4,
    visibility: 6000,
    weather_code: 61,
    cloud_cover: 90,
    cloud_cover_low: 70,
    cloud_cover_mid: 60,
    cloud_cover_high: 30
  }
};

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('console', m => {
    if (m.type() !== 'error') return;
    // The offline/HTTP tests deliberately make the browser log failed fetches.
    if (/Failed to load resource: net::ERR_FAILED|Failed to load resource: the server responded with a status of 503/.test(m.text())) return;
    errors.push('console: ' + m.text());
  });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));

  let mode = 'success';
  let payload = RESPONSE_1;
  const liveRequests = [];
  await p.route('https://api.open-meteo.com/**', async (route) => {
    liveRequests.push(route.request().url());
    if (mode === 'offline') { await route.abort('failed'); return; }
    if (mode === 'http') {
      await route.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: true, reason: 'unavailable' }) });
      return;
    }
    if (mode === 'badjson') {
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '<html>not json</html>' });
      return;
    }
    if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 80));
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(payload) });
  });
  await p.goto(PAGE_URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(120);

  const txt = async (s) => ((await p.locator(s).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const snap = () => p.evaluate(() => window.__trainerSnapshot());
  const preview = () => txt('#weatherPreview');
  const waitFor = async (fn, ms = 1500) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await p.waitForTimeout(20);
    }
    return false;
  };

  // 1. Pure conversion, clamping, ceiling estimation and runaway wind math.
  const pure = await p.evaluate((resp) => {
    const W = window.EHEHWeather;
    if (!W || typeof W.fromOpenMeteo !== 'function') return { missing: true };
    const w = W.fromOpenMeteo(resp, '21');
    const w03 = W.fromOpenMeteo(resp, '03');
    const mid = W.estimateCeiling({ tempC: 10, dewPointC: 8, cloudLow: 10, cloudMid: 70, cloudHigh: 0 });
    const high = W.estimateCeiling({ tempC: 10, dewPointC: 8, cloudLow: 0, cloudMid: 10, cloudHigh: 80 });
    const clear = W.estimateCeiling({ tempC: 10, dewPointC: 2, cloudLow: 0, cloudMid: 0, cloudHigh: 0 });
    const clamped = W.fromOpenMeteo({
      current: {
        time: '<img src=x onerror=alert(1)>',
        temperature_2m: 999,
        dew_point_2m: -999,
        wind_speed_10m: 9999,
        wind_direction_10m: 760,
        wind_gusts_10m: 9999,
        pressure_msl: 5000,
        visibility: 9999999,
        cloud_cover_low: 500,
        cloud_cover_mid: -20,
        cloud_cover_high: 999
      }
    }, '03');
    let bad = false;
    try { W.fromOpenMeteo({ current: { temperature_2m: '<script>', dew_point_2m: 1, wind_speed_10m: 1, wind_direction_10m: 1, pressure_msl: 1013, visibility: 1000 } }, '21'); }
    catch (err) { bad = err && err.code === 'invalid'; }
    return { w, w03, mid, high, clear, clamped, bad, buildUrl: W.buildUrl() };
  }, RESPONSE_1);
  if (pure.missing) fail('EHEHWeather missing');
  else {
    const w = pure.w;
    if (w.source !== 'live' || w.qnh !== 1013 || w.windDir !== 237 || w.windSpd !== 12 || w.gustKt !== 24) fail('Live mapping wrong: ' + JSON.stringify(w));
    if (w.tempC !== 15 || w.visibilityM !== 8000 || w.visKm !== '8.0') fail('Live temp/visibility wrong: ' + JSON.stringify(w));
    if (w.headwindKt !== 11 || w.crosswindKt !== 5) fail('RWY 21 wind components wrong: ' + JSON.stringify(w));
    if (pure.w03.headwindKt !== -11 || pure.w03.crosswindKt !== -5) fail('RWY 03 wind components wrong: ' + JSON.stringify(pure.w03));
    if (w.ceilingFt !== 1804 || w.ceilingAglFt !== 1804 || w.ceilingEstimated !== true || w.ceilingSource !== 'lcl') fail('LCL ceiling estimate wrong: ' + JSON.stringify(w));
    if (!/estimated/i.test(w.ceilingNote) || !/LIVE/.test(w.label) || /QNH 1013/.test(w.label) !== true) fail('Live label/note missing: ' + JSON.stringify({ label: w.label, note: w.ceilingNote }));
    if (w.observedAt !== '2026-12-30T12:00') fail('Observed timestamp not retained: ' + w.observedAt);
    if (pure.mid.ceilingFt !== 12000 || pure.mid.ceilingSource !== 'mid') fail('Mid cloud fallback wrong: ' + JSON.stringify(pure.mid));
    if (pure.high.ceilingFt !== 25000 || pure.high.ceilingSource !== 'high') fail('High cloud fallback wrong: ' + JSON.stringify(pure.high));
    if (pure.clear.ceilingFt !== 30000 || pure.clear.ceilingSource !== 'none') fail('Clear fallback wrong: ' + JSON.stringify(pure.clear));
    if (pure.clamped.qnh !== 1085 || pure.clamped.windSpd !== 150 || pure.clamped.gustKt !== 200 || pure.clamped.visibilityM !== 100000) fail('Numeric clamps wrong: ' + JSON.stringify(pure.clamped));
    if (pure.clamped.observedAt !== null || /<|>/.test(pure.clamped.label + pure.clamped.ceilingNote)) fail('Untrusted response text not sanitized: ' + JSON.stringify(pure.clamped));
    if (!pure.bad) fail('Malformed numeric field was not rejected');
    const u = new URL(pure.buildUrl);
    if (u.origin + u.pathname !== 'https://api.open-meteo.com/v1/forecast') fail('Wrong API endpoint: ' + pure.buildUrl);
    const q = u.searchParams;
    if (q.get('latitude') !== '51.4501' || q.get('longitude') !== '5.3745' || q.get('wind_speed_unit') !== 'kn' || q.get('timezone') !== 'UTC' || q.get('forecast_days') !== '1') fail('Query parameters wrong: ' + pure.buildUrl);
    for (const field of ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'pressure_msl', 'visibility', 'weather_code', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high']) {
      if (!(q.get('current') || '').split(',').includes(field)) fail('Current field missing: ' + field);
    }
  }
  const timeout = await p.evaluate(async () => {
    try {
      await window.EHEHWeather.fetchLiveWeather('21', {
        timeoutMs: 40,
        fetchImpl: (url, opts) => new Promise((resolve, reject) => {
          opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
        })
      });
      return { ok: true };
    } catch (err) { return { code: err.code, message: err.message }; }
  });
  if (timeout.code !== 'timeout' || !/timed out/i.test(timeout.message || '')) fail('Timeout handling wrong: ' + JSON.stringify(timeout));

  // 2. No external request on load, default random weather or random scenario.
  if (liveRequests.length !== 0) fail('Live weather fetched on page load: ' + liveRequests.length);
  await p.locator('#randomApproachBtn').click();
  await p.waitForTimeout(80);
  if (liveRequests.length !== 0) fail('Live weather fetched for random approach: ' + liveRequests.length);
  await p.locator('#approachBtn').click();
  await p.waitForTimeout(40);
  if (liveRequests.length !== 0) fail('Live weather fetched when opening chooser: ' + liveRequests.length);
  const initialPreview = await preview();
  const initialQnh = Number((initialPreview.match(/QNH (\d+)/) || [])[1]);
  await p.locator('#rerollWeather').click();
  if (liveRequests.length !== 0) fail('Live weather fetched on simulated reroll: ' + liveRequests.length);

  // 3. Offline failure keeps prior simulated weather and shows a visible error.
  const simulatedPreview = await preview();
  const simulatedQnh = Number((simulatedPreview.match(/QNH (\d+)/) || [])[1]);
  mode = 'offline';
  await p.selectOption('#selWeather', 'live');
  if (!(await waitFor(async () => /Unable to reach live weather|unavailable/i.test(await preview())))) fail('Offline live failure message missing: ' + await preview());
  if (liveRequests.length !== 1) fail('Offline selection did not issue exactly one request: ' + liveRequests.length);
  const failPreview = await preview();
  if (!/QNH (\d+)/.test(failPreview) || Number((failPreview.match(/QNH (\d+)/) || [])[1]) !== simulatedQnh) fail('Offline failure did not preserve prior simulated preview: ' + failPreview);
  if (!/Previous weather retained|Live weather error|unavailable/i.test(failPreview)) fail('Offline error not visible in preview: ' + failPreview);
  if ((await p.locator('#selWeather').inputValue()) === 'live') fail('Selector stayed on live after failed initial load');
  if (!/unavailable|retained|failed/i.test(await txt('#weatherNote'))) fail('Offline status note missing error: ' + await txt('#weatherNote'));
  if (!(await p.locator('#startApproach').isEnabled())) fail('Start disabled after failed live fetch');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(100);
  const failedStart = await snap();
  if (failedStart.scenario.weather.source === 'live' || failedStart.scenario.weather.qnh !== simulatedQnh) fail('Failed live fetch applied wrong weather on Start: ' + JSON.stringify(failedStart.scenario.weather));

  // 4. HTTP and bad JSON failures are also safe.
  await p.locator('#approachBtn').click();
  await p.waitForTimeout(40);
  mode = 'http';
  await p.selectOption('#selWeather', 'live');
  await waitFor(async () => /HTTP 503|returned an error/i.test(await preview()));
  if (!/HTTP 503|returned an error/i.test(await preview())) fail('HTTP failure message missing: ' + await preview());
  mode = 'badjson';
  await p.selectOption('#selWeather', 'live');
  await waitFor(async () => /could not be read/i.test(await preview()));
  if (!/could not be read/i.test(await preview())) fail('Parse failure message missing: ' + await preview());
  if (!/QNH \d+/.test(await preview())) fail('Parse failure lost prior weather preview');

  // 5. Explicit live selection loads, loading state visible, params and mapping applied.
  mode = 'slow';
  payload = RESPONSE_1;
  const beforeLiveCount = liveRequests.length;
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSX');
  await p.selectOption('#selWeather', 'live');
  if (!/Loading live EHEH weather/i.test(await preview())) fail('Loading state not shown in preview: ' + await preview());
  if (!(await p.locator('#startApproach').isDisabled())) fail('Start not disabled while live fetch in flight');
  if ((await txt('#rerollWeather')) !== '↻ Refresh live weather') fail('Live refresh button label missing during load: ' + await txt('#rerollWeather'));
  if (!(await waitFor(async () => /QNH 1013 hPa/.test(await preview())))) fail('Live weather not applied after fetch: ' + await preview());
  if (liveRequests.length !== beforeLiveCount + 1) fail('Live selection did not issue one request');
  const reqUrl = new URL(liveRequests[liveRequests.length - 1]);
  if (!reqUrl.searchParams.get('current').includes('cloud_cover_high')) fail('Request current fields incomplete');
  let prevText = await preview();
  for (const expected of [/QNH 1013 hPa/, /237°\/12 kt MAG/, /headwind 11 kt/, /crosswind 5 kt R/, /Ceiling ~1804 ft AGL \(estimated\)/, /visibility 8\.0 km/, /OAT 15°C/, /gusts 24 kt/, /obs 12:00 UTC/, /ceiling estimated/i, /low cloud 80%/, /4\.4°C temp–dewpoint spread/]) {
    if (!expected.test(prevText)) fail(`Live preview missing ${expected}: ${prevText}`);
  }
  if (!/Live EHEH weather · Open-Meteo · obs 12:00 UTC · ceiling estimated/.test(await txt('#weatherNote'))) fail('Live source/obs/ceiling note missing: ' + await txt('#weatherNote'));
  if ((await txt('#rerollWeather')) !== '↻ Refresh live weather') fail('Refresh live weather label missing');
  if (!(await p.locator('#startApproach').isEnabled())) fail('Start disabled after successful live fetch');

  // 6. Runway/variant changes retain live weather and recompute wind components without refetch.
  const reqAfterLoad = liveRequests.length;
  await p.selectOption('#selRunway', '03');
  prevText = await preview();
  if (!/QNH 1013 hPa/.test(prevText) || !/237°\/12 kt MAG/.test(prevText)) fail('Runway change lost live weather: ' + prevText);
  if (!/headwind -11 kt/.test(prevText) || !/crosswind 5 kt L/.test(prevText)) fail('Runway change did not recompute wind components: ' + prevText);
  await p.selectOption('#selVariant', 'LOCX');
  prevText = await preview();
  if (!/QNH 1013 hPa/.test(prevText) || !/headwind -11 kt/.test(prevText)) fail('Variant change lost live weather: ' + prevText);
  if (liveRequests.length !== reqAfterLoad) fail('Runway/variant change refetched live weather: ' + (liveRequests.length - reqAfterLoad));

  // 7. New weather button refreshes live data when live is selected.
  payload = RESPONSE_2;
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSX');
  await p.locator('#rerollWeather').click();
  if (!(await waitFor(async () => /QNH 1004 hPa/.test(await preview())))) fail('Live refresh did not apply new data: ' + await preview());
  if (liveRequests.length !== reqAfterLoad + 1) fail('Live refresh did not refetch: ' + (liveRequests.length - reqAfterLoad));
  prevText = await preview();
  if (!/177°\/15 kt MAG/.test(prevText) || !/Ceiling ~820 ft AGL \(estimated\)/.test(prevText) || !/OAT 8°C/.test(prevText) || !/gusts 25 kt/.test(prevText) || !/obs 12:15 UTC/.test(prevText)) fail('Refreshed live mapping wrong: ' + prevText);

  // 8. Refresh failure keeps the previous live weather safely.
  mode = 'offline';
  await p.locator('#rerollWeather').click();
  await waitFor(async () => /Unable to reach live weather|refresh failed/i.test(await preview()));
  prevText = await preview();
  if (!/QNH 1004 hPa/.test(prevText) || !/Live weather error/.test(prevText)) fail('Refresh failure did not retain prior live weather: ' + prevText);
  if ((await p.locator('#selWeather').inputValue()) !== 'live') fail('Selector changed on live refresh failure');

  // 9. Start uses live weather with metadata; reset and short final retain it.
  await p.locator('#startApproach').click();
  await p.waitForTimeout(120);
  let s = await snap();
  const wx = s.scenario.weather;
  if (wx.source !== 'live' || wx.qnh !== 1004 || wx.windDir !== 177 || wx.windSpd !== 15 || wx.gustKt !== 25 || wx.tempC !== 8 || wx.visibilityM !== 6000 || wx.ceilingFt !== 820) fail('Active scenario did not use live weather: ' + JSON.stringify(wx));
  if (wx.ceilingEstimated !== true || wx.ceilingAglFt !== 820 || wx.observedAt !== '2026-12-30T12:15' || wx.headwindKt !== 12 || wx.crosswindKt !== -9) fail('Active live metadata/wind wrong: ' + JSON.stringify(wx));
  const badge = await txt('#weatherBadge');
  if (!/LIVE/.test(badge) || !/QNH 1004/.test(badge) || !/177°\/15G25/.test(badge) || !/ceil ~820/.test(badge)) fail('Weather badge live label wrong: ' + badge);
  const liveTat = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    const surface = s.scenario.weather.tempC;
    const sat = s.sim.onGround || s.sim.phase !== 'air'
      ? surface
      : surface - 0.0019812 * Math.max(0, (s.sim.alt ?? 74) - 74);
    const satK = sat + 273.15;
    const a = 38.967 * Math.sqrt(satK);
    const mach = Math.max(0, s.sim.tas) / a;
    const expected = Math.round(satK * (1 + 0.2 * 0.98 * mach * mach) - 273.15);
    return { text: document.getElementById('eisTat').textContent.trim(), expected, sat, surface };
  });
  const liveTatVal = parseFloat(liveTat.text);
  if (liveTat.surface !== 8 || liveTat.text !== `${liveTat.expected}°C` && Math.abs(liveTatVal - liveTat.expected) > 1) {
    fail('Live weather TAT did not follow live OAT/TAS: ' + JSON.stringify(liveTat));
  }
  if (!(liveTatVal >= liveTat.sat && liveTatVal <= liveTat.sat + 8)) fail('Live weather TAT did not reflect cool live SAT ram rise: ' + JSON.stringify(liveTat));

  await p.locator('#plateBtn').click();
  const plate = await txt('#plateContent');
  if (/simulator generated/i.test(plate)) fail('Live plate still says simulator generated');
  if (!/live EHEH observation/i.test(plate) || !/Open-Meteo/.test(plate) || !/observed 12:15 UTC/.test(plate) || !/ceiling .*estimated/i.test(plate)) fail('Plate live weather source heading/meta missing: ' + plate.slice(0, 1200));
  if (!/LIVE · QNH 1004 hPa/.test(plate) || !/Headwind 12 kt · crosswind 9 kt L/.test(plate)) fail('Plate live weather values wrong');
  await p.keyboard.press('Escape');

  await p.locator('#resetBtn').click();
  await p.waitForTimeout(80);
  s = await snap();
  if (s.scenario.weather.source !== 'live' || s.scenario.weather.qnh !== 1004 || s.scenario.weather.observedAt !== '2026-12-30T12:15') fail('Reset lost live weather: ' + JSON.stringify(s.scenario.weather));
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  s = await snap();
  if (s.scenario.weather.source !== 'live' || s.scenario.weather.qnh !== 1004 || s.state.baro.capt !== 1004 || !s.sim.shortFinalMode) fail('Short final lost live weather: ' + JSON.stringify(s.scenario.weather));

  if (errors.length) {
    console.error(errors.join('\n'));
    await browser.close();
    process.exit(1);
  }
  console.log('Live EHEH weather mapping, failure/offline safety, refresh and active/reset/short-final persistence passed');
  await browser.close();
})().catch((err) => { console.error(err); process.exit(1); });
