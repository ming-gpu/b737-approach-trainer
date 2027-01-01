/* Focused smoke test for EHEH approach selection, plate, weather and nonprecision modes.
 * Run: node tests/approaches.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const LOCAL_PLATES = [
  'EHEH-IAC-03-ILS-LOC-X.pdf', 'EHEH-IAC-03-ILS-LOC-Y.pdf', 'EHEH-IAC-03-RNP-Y.pdf',
  'EHEH-IAC-21-ILS-LOC-X.pdf', 'EHEH-IAC-21-ILS-LOC-Y.pdf', 'EHEH-IAC-21-RNP-Y.pdf',
  'EHEH-STAR.pdf'
];
for (const name of LOCAL_PLATES) {
  const file = path.join(__dirname, '..', 'assets', 'plates', name);
  if (!fs.existsSync(file) || fs.statSync(file).size < 400000 || fs.readFileSync(file).subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('Missing/invalid local approach PDF: ' + file);
  }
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
  p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(120);
  const txt = async (s) => ((await p.locator(s).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const snap = () => p.evaluate(() => window.__trainerSnapshot());
  const info = async () => {
    const s = await snap();
    return {
      title: s.scenario.title, weather: await p.locator('#weatherBadge').textContent(),
      scenario: s.scenario.title, qnh: s.scenario.weather.qnh, sim: s.sim, state: s.state, wx: s.scenario.weather,
      routePoints: s.scenario.routePoints, runway: s.scenario.runway, paused: await p.locator('#pauseBtn').getAttribute('aria-pressed')
    };
  };

  // Training/disclaimer UI copy removed.
  if (await p.locator('.disclaimer-small, .foot-note, #plateContent .plate-warn').count()) fail('Removed training/disclaimer UI copy still present');

  // Explicit chart-selected Cat C operational minima (EHEH IAC plates).
  const chartMinima = await p.evaluate(() => {
    const A = window.EHEHApproaches;
    const out = {};
    for (const runway of ['03', '21']) {
      for (const variant of ['ILSX', 'LOCX', 'RNP', 'LNAV']) {
        const sc = A.buildScenario({ runway, variant });
        out[`${runway}-${variant}`] = {
          decisionAltFt: sc.decisionAltFt, decisionLabel: sc.decisionLabel,
          ocaFt: sc.ocaFt, ochFt: sc.ochFt, rnp: sc.rnp,
          decisionAlt: A.decisionAlt(runway, variant)
        };
      }
    }
    return { out, variants: A.VARIANTS.map(v => ({ id: v.id, label: v.label, procedure: v.procedure, minima: v.minima })) };
  });
  const expectMinima = {
    '21-RNP': [354, 'DA', 354, 287], '21-LNAV': [450, 'MDA', 450, 390],
    '03-RNP': [333, 'DA', 333, 259], '03-LNAV': [420, 'MDA', 420, 350],
    '03-ILSX': [259, 'DA', 259, 185], '21-ILSX': [246, 'DA', 246, 179],
    '03-LOCX': [420, 'MDA', 420, 346], '21-LOCX': [500, 'MDA', 500, 433]
  };
  for (const [key, vals] of Object.entries(expectMinima)) {
    const got = chartMinima.out[key];
    if (!got) { fail('Missing chart minima scenario ' + key); continue; }
    if (got.decisionAltFt !== vals[0] || got.decisionAlt !== vals[0] || got.decisionLabel !== vals[1] ||
        got.ocaFt !== vals[2] || got.ochFt !== vals[3]) {
      fail(`Chart Cat C minima wrong for ${key}: ` + JSON.stringify(got) + ' expected ' + JSON.stringify(vals));
    }
  }
  const rnpVariant = chartMinima.variants.find(v => v.id === 'RNP');
  const lnavVariant = chartMinima.variants.find(v => v.id === 'LNAV');
  if (!/RNP Y/.test(rnpVariant.label) || !/LNAV\/VNAV minima/.test(rnpVariant.label) || rnpVariant.procedure !== 'RNPY') {
    fail('RNP Y LNAV/VNAV minima presentation wrong: ' + JSON.stringify(rnpVariant));
  }
  if (!/RNP Y/.test(lnavVariant.label) || !/LNAV minima/.test(lnavVariant.label) || lnavVariant.procedure !== 'RNPY') {
    fail('RNP Y LNAV minima presentation wrong: ' + JSON.stringify(lnavVariant));
  }

  // Legacy first-open scenario remains fixed.
  const first = await info();
  if (!/ILS X RWY 21/.test(first.title) || !/QNH 1008/.test(first.weather) || !/250°\/12/.test(first.weather)) fail('Legacy default changed: ' + JSON.stringify(first.title + ' ' + first.weather));
  if (first.wx.headwindKt !== 9 || Math.abs(first.wx.crosswindKt) !== 7) fail('Legacy head/crosswind wrong: ' + JSON.stringify(first.wx));
  if ((await txt('#navPanelMode')) !== 'ILS' || await p.locator('#navRnpStatus').isVisible()) fail('Default ILS NAV panel should be ILS with RNP status hidden');
  if (await p.locator('#ndRnpLabel').isVisible()) fail('Default ILS ND should hide RNP status');
  if (await p.evaluate(() => typeof window.__trainerDebug !== 'undefined')) fail('Writable trainer debug state still exposed');
  if ((await txt('#hudDme')).replace(/\d+\.\d+/, '').trim() !== 'DME EHO') fail('Default HUD DME label wrong: ' + await txt('#hudDme'));
  if (!/DME distance to EHO/.test(await p.locator('#hudDme').getAttribute('aria-label'))) fail('Default HUD DME aria wrong');
  if (!(await p.locator('#approachBtn').isVisible()) || !(await p.locator('#plateBtn').isVisible())) fail('Header approach/plate controls missing');

  // Pause/focus restoration and draft isolation.
  await p.locator('#approachBtn').click();
  if (!(await p.locator('#approachDialog').evaluate(e => e.open))) fail('Approach dialog did not open');
  const beforeDraft = await info();
  await p.selectOption('#selRunway', '03');
  await p.selectOption('#selVariant', 'LOCX');
  const preview1 = await txt('#weatherPreview');
  await p.locator('#rerollWeather').click();
  const preview2 = await txt('#weatherPreview');
  if (!/QNH \d+ hPa/.test(preview1) || !/headwind/.test(preview1) || !/crosswind \d+ kt [LR]/.test(preview1) || !/Ceiling/.test(preview1)) fail('Weather preview incomplete/format: ' + preview1);
  if (!/MAG/.test(preview1) || /crosswind -/.test(preview1)) fail('Weather preview missing MAG or signed crosswind');
  const afterDraft = await info();
  if (afterDraft.title !== beforeDraft.title || afterDraft.scenario !== beforeDraft.scenario) fail('Draft changed active approach before Start');
  if (!/LOC X|LOC only/.test(await txt('#approachCapabilities'))) fail('LOC capability guidance missing');
  await p.locator('[data-close="approachDialog"]').first().click();
  await p.waitForTimeout(40);
  if ((await info()).paused !== 'false') fail('Closing dialog did not restore prior pause');
  if (!(await p.locator('#approachBtn').evaluate(e => e === document.activeElement))) fail('Focus not restored to Approach button');

  // Start RWY 03 LOC X short final with fresh weather.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '03');
  await p.selectOption('#selVariant', 'LOCX');
  await p.selectOption('#selTransition', 'IPTAS2D');
  await p.selectOption('#selStart', 'short');
  const previewWx = await txt('#weatherPreview');
  const previewQnh = Number((previewWx.match(/QNH (\d+)/) || [])[1]);
  await p.locator('#rerollWeather').click();
  const previewWx2 = await txt('#weatherPreview');
  const previewQnh2 = Number((previewWx2.match(/QNH (\d+)/) || [])[1]);
  await p.locator('#startApproach').click();
  await p.waitForTimeout(100);
  let loc = await info();
  if (!/LOC X RWY 03/.test(loc.title)) fail('Selected procedure not applied: ' + loc.title);
  if (loc.qnh !== previewQnh2) fail(`Weather not applied ${loc.qnh} != ${previewQnh2}`);
  if (loc.sim.x === beforeDraft.sim.x && loc.sim.y === beforeDraft.sim.y) fail('Runway geometry/short final position did not change');
  if (loc.state.nav.active !== '109.75' || loc.state.nav.crs !== 32) fail('LOC short final nav not tuned to RWY 03');
  if (loc.state.baro.capt !== loc.qnh) fail('QNH not set on altimeters');
  if ((await txt('#hudDme')).replace(/\d+\.\d+/, '').trim() !== 'DME EHZ') fail('HUD DME did not follow RWY 03: ' + await txt('#hudDme'));
  if (!/DME distance to EHZ/.test(await p.locator('#hudDme').getAttribute('aria-label'))) fail('HUD DME aria stale');
  if ((await txt('#ndCrs')) !== '032°') fail('ND CRS not runway 03: ' + await txt('#ndCrs'));
  if ((await txt('#scenarioQnh')) !== `QNH ${loc.qnh} hPa`) fail('Header QNH stale: ' + await txt('#scenarioQnh'));
  if (!/LOC X RWY 03/.test(await txt('#scenarioTitle'))) fail('Header scenario title stale');
  if (!(loc.wx.headwindKt > 0) || Math.abs(loc.wx.crosswindKt) > 12) fail('Generated wind not headwind/bounded: ' + JSON.stringify(loc.wx));
  if (Math.abs(loc.sim.gs - 151) < 0.01 && Math.abs(loc.wx.crosswindKt) > 0.5) fail('Generated wind did not affect ground speed');
  const rw03 = await snap();
  if (rw03.scenario.runway.thrElevFt !== 73.3 || rw03.scenario.runway.endElevFt !== 67) fail('RWY 03 elevations wrong');
  if (loc.state.mcp.modes.gsCaptured || loc.state.mcp.modes.cmdB || loc.state.mcp.modes.flareArmed) fail('LOC has false GS/dual/flare setup');
  const fmaLoc = await p.evaluate(() => ['fmaAt','fmaRoll','fmaPitch','fmaPitchArmed','fmaAp'].map(id => document.getElementById(id).textContent.trim()));
  if (fmaLoc.join('|') !== 'MCP SPD|VOR/LOC|V/S||CMD') fail('LOC FMA wrong: ' + fmaLoc.join('|'));
  await p.locator('[data-mcp="app"]').click();
  await p.waitForTimeout(40);
  const locIan = await info();
  if (!locIan.state.mcp.modes.ian || !locIan.state.mcp.modes.facCaptured || !locIan.state.mcp.modes.gpCaptured) fail('LOC IAN APP did not capture FAC/G/P');
  if (locIan.state.mcp.modes.gsCaptured || locIan.state.mcp.modes.cmdB || locIan.state.mcp.modes.flareArmed) fail('LOC IAN APP uses dual/autoland state');
  const fmaLocIan = await p.evaluate(() => ['fmaRoll','fmaPitch','fmaAp'].map(id => document.getElementById(id).textContent.trim()));
  if (fmaLocIan.join('|') !== 'FAC|G/P|SINGLE CH') fail('LOC IAN FMA wrong: ' + fmaLocIan.join('|'));
  await p.locator('#ndAppBtn').click();
  if (await p.locator('#ndAppGsPtr').isVisible()) fail('LOC APP shows fake G/S pointer');
  await p.locator('#ndMapBtn').click();
  if ((await p.locator('#pfdProc').textContent()).trim() !== 'LOC X') fail('PFD procedure label not dynamic: ' + await p.locator('#pfdProc').textContent());
  if (await p.locator('#pfdGsPtr').evaluate(e => getComputedStyle(e).display !== 'none')) fail('LOC PFD shows GS pointer');

  // Reset and short final retain chosen procedure/weather.
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(60);
  loc = await info();
  if (!/LOC X RWY 03/.test(loc.title) || loc.qnh !== previewQnh2) fail('Reset lost selected procedure/weather');
  if (loc.state.nav.active !== '113.60') fail('Reset did not return to unconfigured start');
  if ((await txt('#scenarioStart')) !== 'IPTAS 2D · IPTAS') fail('Scenario start did not show first fix: ' + await txt('#scenarioStart'));
  const focusSwitch = await txt('#focusCard');
  if (!/EH582/.test(focusSwitch) || /drag the (BARO )?knob down|down five steps/i.test(focusSwitch)) fail('QNH switch instruction wrong: ' + focusSwitch.slice(0, 160));
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(70);
  loc = await info();
  if (!/LOC X RWY 03/.test(loc.title) || loc.state.nav.crs !== 32 || loc.state.baro.capt !== previewQnh2) fail('Short final lost procedure/weather');
  if ((await txt('#scenarioStart')) !== 'Short final') fail('Short-final scenario label stale: ' + await txt('#scenarioStart'));

  // Plate dialog: local generated content, self-hosted PDF and Esc focus/pause restore.
  if (!(await p.locator('#plateBtn').isVisible())) fail('Plate button hidden');
  await p.locator('#plateBtn').click();
  if (!(await p.locator('#plateDialog').evaluate(e => e.open))) fail('Plate dialog did not open');
  if ((await p.locator('#plateContent .plate-warn').count()) !== 0) fail('Plate training disclaimer still present');
  if ((await p.locator('#plateContent h2').count()) !== 0) fail('Plate content repeats title');
  if (!/LOC 109\.75/.test(await txt('#plateContent .plate-meta')) || /NAVAID ILS/.test(await txt('#plateContent .plate-meta'))) fail('LOC plate says ILS instead of LOC');
  if ((await txt('.plate-pdf')) !== 'Open PDF ↗') fail('Direct PDF link label wrong');
  if ((await p.locator('#plateContent a[target="_blank"]').count()) !== 1) fail('Plate has extra external links');
  if ((await p.locator('#plateContent svg').count()) < 2) fail('Plate diagrams missing');
  if ((await p.locator('#plateContent .plate-table tbody tr').count()) < 4) fail('Plate transition table missing');
  if (await p.locator('#plateDialog iframe').count()) fail('Local PDF iframe loaded before user click');
  const plateText = await txt('#plateContent');
  if (/TRAINING ONLY|NOT FOR NAVIGATION|practice only/i.test(plateText)) fail('Plate disclaimer text still present: ' + plateText.slice(0, 160));
  if (/eaip\.lvnl|LVNL PDF/i.test(plateText)) fail('Plate still references external LVNL/eaip URL');
  if (!/IF |FAF |STEP |THR RWY|NM/.test(plateText)) fail('Plate profile labels missing');
  if ((await p.locator('.plate-rwy').count()) !== 1) fail('Plate runway line missing');
  if ((await p.locator('.plate-rwy-label').count()) !== 1) fail('Plate threshold label duplicated or missing');
  if ((await txt('.plate-live-btn')) !== 'View PDF') fail('Local PDF button label wrong');
  const localPdf = 'assets/plates/EHEH-IAC-03-ILS-LOC-X.pdf';
  await p.locator('.plate-live-btn').click();
  const liveSrc = await p.locator('#plateLiveSlot iframe').getAttribute('src');
  if (liveSrc !== localPdf) fail('Local PDF iframe source wrong: ' + liveSrc);
  if ((await txt('.plate-live-btn')) !== 'Hide PDF') fail('PDF toggle label not Hide');
  if (/^https?:/i.test(URL)) {
    const served = await p.request.get(new (require('url').URL)(liveSrc, URL).href);
    if (!served.ok() || (await served.body()).length < 400000) fail('Served local PDF URL failed: ' + served.status());
  }
  await p.locator('.plate-live-btn').click();
  if (((await p.locator('#plateLiveSlot').getAttribute('hidden')) === null) || (await p.locator('#plateLiveSlot iframe').count()) !== 0) fail('Hide PDF did not unload iframe');
  await p.locator('.plate-live-btn').click();
  const href = await p.locator('.plate-pdf').getAttribute('href');
  if (href !== localPdf) fail('Wrong local PDF URL: ' + href);
  if (!(await p.locator('.plate-pdf').getAttribute('target') === '_blank')) fail('PDF link not new-tab');
  if (!/Open local approach chart PDF/.test(await p.locator('.plate-pdf').getAttribute('title') || '')) fail('PDF link title missing/incorrect');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(40);
  if (await p.locator('#plateDialog').evaluate(e => e.open)) fail('Esc did not close plate');
  if ((await p.locator('#plateDialog iframe').count()) !== 0) fail('Closing plate did not unload PDF iframe');
  if (!(await p.locator('#plateBtn').evaluate(e => e === document.activeElement))) fail('Plate focus not restored');

  // Altitude restriction formatter supports min/max/at with symbols and metadata.
  const altRules = await p.evaluate(() => {
    const A = window.EHEHApproaches;
    const preview = A.routePreview('21', 'ILSX', 'IPTAS2F');
    const besti = preview.find((p) => p.name === 'BESTI');
    const eh594 = preview.find((p) => p.name === 'EH594');
    return {
      min: A.formatAltRestriction(7000, 'min'),
      max: A.formatAltRestriction(3000, 'max'),
      at: A.formatAltRestriction(2000, 'at'),
      maxFl: A.formatAltRestriction(7000, 'max'),
      atFl: A.formatAltRestriction(6000, 'at'),
      bestiRule: besti.chartAltRule,
      bestiAlt: besti.alt,
      eh594Rule: eh594.chartAltRule,
      eh594Alt: eh594.alt
    };
  });
  if (altRules.min !== '≥ FL070' || altRules.max !== '≤ 3000 ft' || altRules.at !== '= 2000 ft' ||
      altRules.maxFl !== '≤ FL070' || altRules.atFl !== '= FL060') {
    fail('Altitude restriction formatter symbols wrong: ' + JSON.stringify(altRules));
  }
  if (altRules.bestiRule !== 'min' || altRules.bestiAlt !== '≥ 4000 ft' || altRules.eh594Rule !== null || altRules.eh594Alt !== '') {
    fail('Altitude restriction route metadata wrong: ' + JSON.stringify(altRules));
  }

  // RNP LNAV/VNAV short final: GNSS only, no ILS/APP, VNAV path.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'RNP');
  await p.selectOption('#selTransition', 'IPTAS2F');
  await p.selectOption('#selStart', 'short');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(100);
  let rnp = await info();
  const rnpSnap = await snap();
  if (!/^RNP Y RWY 21$/.test(rnp.title)) fail('RNP title wrong: ' + rnp.title);
  if ((await txt('#navPanelMode')) !== 'GNSS' || !/rnp/.test(await p.locator('#navPanel').getAttribute('class'))) fail('RNP NAV panel mode/class wrong');
  if (!(await p.locator('#navRnpStatus').isVisible()) || (await txt('#navRnpValue')) !== 'RNP 0.3' || (await txt('#navGpsUpdate')) !== 'GPS UPDATE ON') fail('RNP NAV status block wrong');
  if (!(await p.locator('#ndRnpLabel').isVisible()) || (await txt('#ndRnpLabel')) !== 'RNP 0.3') fail('RNP ND RNP label missing/hidden');
  if (rnpSnap.scenario.rnpNm !== 0.3 || rnpSnap.scenario.gpsUpdate !== true) fail('RNP scenario fields wrong: ' + JSON.stringify({ rnpNm: rnpSnap.scenario.rnpNm, gpsUpdate: rnpSnap.scenario.gpsUpdate }));
  if (rnp.sim.vnavPathAlt > 1000 || rnp.sim.vnavPathAlt < 500) fail('RNP VNAV path jumped to wrong altitude: ' + rnp.sim.vnavPathAlt);
  if (Math.abs(rnp.sim.vnavPathAlt - rnp.sim.alt) > 120) fail('RNP VNAV path not near short-final 3° path');
  if (rnp.state.mcp.alt !== 2000 || !rnp.sim.baroFinal) fail('RNP short final should retain path with initial missed altitude selected');
  if (rnp.routePoints.some(p => p.altFt == null || Number.isNaN(p.altFt))) fail('Route has non-continuous training altitudes');
  const fmaRnp = await p.evaluate(() => ['fmaAt','fmaRoll','fmaPitch','fmaPitchArmed','fmaAp'].map(id => document.getElementById(id).textContent.trim()));
  if (fmaRnp.join('|') !== 'FMC SPD|LNAV|VNAV PTH||CMD') fail('RNP FMA wrong: ' + fmaRnp.join('|'));
  if (rnp.state.nav.active === '109.75' || rnp.state.mcp.modes.gsCaptured || rnp.state.mcp.modes.locCaptured) fail('RNP uses false ILS state');
  await p.locator('[data-mcp="app"]').click();
  await p.waitForTimeout(40);
  const rnpIan = await info();
  if (!rnpIan.state.mcp.modes.ian || !rnpIan.state.mcp.modes.facCaptured || !rnpIan.state.mcp.modes.gpCaptured) fail('RNP IAN APP did not capture FAC/G/P');
  if (rnpIan.state.mcp.modes.locCaptured || rnpIan.state.mcp.modes.gsCaptured || rnpIan.state.mcp.modes.cmdB || rnpIan.state.mcp.modes.flareArmed || rnpIan.state.mcp.modes.flareEngaged) fail('RNP IAN uses ILS/dual/flare state');
  const fmaRnpIan = await p.evaluate(() => ['fmaRoll','fmaPitch','fmaAp'].map(id => document.getElementById(id).textContent.trim()));
  if (fmaRnpIan.join('|') !== 'FAC|G/P|SINGLE CH') fail('RNP IAN FMA wrong: ' + fmaRnpIan.join('|'));
  if ((await txt('#navPanelMode')) !== 'GNSS') fail('RNP APP changed NAV panel mode');
  if (await p.locator('#pfdIlsId').isVisible()) fail('RNP IAN shows fake ILS receiver ident');
  await p.locator('#ndAppBtn').click();
  if (!(await p.locator('#ndRnpLabel').isVisible()) || (await p.locator('#ndRnpLabel').textContent()).trim() !== 'RNP 0.3') fail('RNP ND APP should be rejected and keep MAP RNP label');
  if (await p.locator('#pfdGsPtr').evaluate(e => getComputedStyle(e).display !== 'none')) fail('RNP shows GS pointer');
  if (!/RNP Y/.test(await txt('#pfdProc'))) fail('RNP PFD proc missing');
  if (!/THR/.test(await txt('#pfdDme'))) fail('RNP DME not labelled distance to THR');
  if ((await txt('#hudDme')).replace(/\d+\.\d+/, '').trim() !== 'GNSS THR') fail('RNP HUD distance label wrong: ' + await txt('#hudDme'));
  if (!/GNSS distance to runway threshold/.test(await p.locator('#hudDme').getAttribute('aria-label'))) fail('RNP HUD aria wrong');
  if ((await txt('#ndCrs')) !== '212°') fail('RNP ND CRS did not use runway course: ' + await txt('#ndCrs'));
  if (!/THR/.test(await txt('#ndCornerDme')) || /DME/.test(await txt('#ndCornerDme'))) fail('RNP ND DME label not THR: ' + await txt('#ndCornerDme'));

  // RNP LNAV/VNAV plate shows Baro-VNAV limit; LNAV does not.
  await p.locator('#plateBtn').click();
  if (!/-20°C/.test(await txt('#plateContent'))) fail('Baro-VNAV -20C missing on LNAV/VNAV plate');
  const rnpMeta = await txt('#plateContent .plate-meta');
  if (!/GNSS\/THR/.test(rnpMeta) || /DME/.test(rnpMeta)) fail('RNP plate distance label wrong: ' + rnpMeta);
  if (!/NAV GNSS · RNP 0\.3/.test(rnpMeta) || !/GPS update ON/.test(rnpMeta)) fail('RNP plate status meta missing: ' + rnpMeta);
  if (!/OCA\/H Cat C 354 ft \(287 ft\)/.test(rnpMeta) || !/Practice DA 354 ft/.test(rnpMeta)) fail('RNP RWY21 chart Cat C minima missing from plate: ' + rnpMeta);
  const plateFixes = await p.evaluate(() => {
    const groups = [...document.querySelectorAll('#plateContent .plate-map [data-fix]')];
    return {
      alt: Object.fromEntries(groups.map((g) => [g.dataset.fix, g.dataset.alt])),
      rules: Object.fromEntries(groups.map((g) => [g.dataset.fix, g.dataset.rule])),
      wpCount: document.querySelectorAll('#plateContent .plate-map .plate-wp').length,
      rwyLabels: document.querySelectorAll('#plateContent .plate-rwy-label').length,
      altTexts: [...document.querySelectorAll('#plateContent .plate-map .plate-alt')].map((t) => (t.textContent || '').trim()),
      mapAria: document.querySelector('#plateContent .plate-map')?.getAttribute('aria-label') || '',
      profileAria: document.querySelector('#plateContent .plate-profile')?.getAttribute('aria-label') || ''
    };
  });
  const expectAlt = {
    IPTAS: '≥ FL070', EH582: '≥ FL060', EH594: '', BESTI: '≥ 4000 ft',
    GILIV: '≥ 2000 ft', EH567: '≥ 2000 ft'
  };
  for (const [fix, alt] of Object.entries(expectAlt)) {
    if (plateFixes.alt[fix] !== alt) fail(`Plate diagram altitude wrong for ${fix}: ${JSON.stringify(plateFixes.alt[fix])} != ${JSON.stringify(alt)}`);
  }
  for (const fix of ['IPTAS', 'EH582', 'BESTI', 'GILIV', 'EH567']) {
    if (plateFixes.rules[fix] !== 'min') fail(`Plate restriction rule missing/wrong for ${fix}: ${plateFixes.rules[fix]}`);
  }
  if (plateFixes.alt.RWY21 !== '') fail('Plate threshold should have empty data-alt');
  if (plateFixes.wpCount !== 7 || plateFixes.rwyLabels !== 1) fail('Plate label classes/counts wrong: ' + JSON.stringify(plateFixes));
  if (plateFixes.altTexts.length !== 5 || plateFixes.altTexts.some((t) => !/^[≥≤=] /.test(t))) fail('Plate altitude text symbols wrong: ' + JSON.stringify(plateFixes.altTexts));
  if (!/≥ FL070/.test(plateFixes.mapAria) || !/≥ 2000 ft/.test(plateFixes.mapAria)) fail('Plate map ARIA missing restriction symbols: ' + plateFixes.mapAria);
  if (!/≥ 2000 ft/.test(plateFixes.profileAria)) fail('Plate profile ARIA missing restriction symbols: ' + plateFixes.profileAria);
  if (/Chart minimum/.test(await txt('#plateContent .plate-table thead')) || !/Chart restriction/.test(await txt('#plateContent .plate-table thead'))) fail('Plate table header still minimums');
  const tableAltCells = await p.evaluate(() => [...document.querySelectorAll('#plateContent .plate-table tbody tr')].map((tr) => (tr.children[3]?.textContent || '').trim()));
  if (tableAltCells.some((c) => c !== '—' && !/^[≥≤=] /.test(c))) fail('Plate leg table altitude cells lack restriction symbols: ' + JSON.stringify(tableAltCells));
  if (!tableAltCells.includes('≥ FL070') || !tableAltCells.includes('≥ 4000 ft')) fail('Plate leg table formatted restrictions missing: ' + JSON.stringify(tableAltCells));
  const profTxt = await txt('#plateContent .plate-profile');
  if (!/IF /.test(profTxt) || !/FAF /.test(profTxt) || !/THR /.test(profTxt) || !/ft ·/.test(profTxt) || !/NM/.test(profTxt)) fail('Final-segment profile labels incomplete');
  if (!/≥ 2000 ft/.test(profTxt)) fail('Final-segment profile labels missing restriction symbols: ' + profTxt);
  await p.keyboard.press('Escape');

  await p.locator('#resetBtn').click();
  await p.waitForTimeout(60);
  const navRow = await p.locator('.check-row[data-item="nav"]').textContent();
  if (!/GNSS/.test(navRow) || !/RNP 0\.3/.test(navRow) || /113\.60/.test(navRow)) fail('RNP nav checklist actual missing GNSS RNP 0.3 or shows VOR frequency: ' + navRow);
  if ((await txt('#navCrsReadout')) !== 'CRS 212°') fail('RNP reset CRS not set to final course: ' + await txt('#navCrsReadout'));
  await p.locator('#shortFinalBtn').click();

  // RNP LNAV only short final uses V/S.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selVariant', 'LNAV');
  await p.selectOption('#selStart', 'short');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(80);
  const fmaLnav = await p.evaluate(() => ['fmaRoll','fmaPitch'].map(id => document.getElementById(id).textContent.trim()));
  if (fmaLnav.join('|') !== 'LNAV|V/S') fail('RNP LNAV mode wrong: ' + fmaLnav.join('|'));
  await p.locator('#plateBtn').click();
  if (/-20°C/.test(await txt('#plateContent'))) fail('Baro-VNAV -20C shown on LNAV-only plate');
  await p.keyboard.press('Escape');

  // Nonprecision decision point is nonblocking: record crossing, keep sim time advancing, no dialog.
  let decision = null;
  const decisionDeadline = Date.now() + 30000;
  while (Date.now() < decisionDeadline) {
    const s = await snap();
    if (s.sim.decision) { decision = s.sim.decision; break; }
    await p.waitForTimeout(50);
  }
  if (!decision) fail('Nonprecision decision was not recorded near DA/MDA');
  else {
    if (decision.label !== 'MDA 450 ft') fail('RNP LNAV decision label wrong: ' + decision.label);
    if (!(Math.abs(decision.alt - 450) <= 5)) fail('RNP LNAV decision altitude wrong: ' + decision.alt);
  }
  const decSnap = await snap();
  const decT0 = decSnap.sim.t;
  const dialogOpen = await p.evaluate(() => !!document.querySelector('#decisionDialog')?.open);
  if (dialogOpen) fail('Nonprecision decision opened a blocking decision dialog');
  if ((await p.locator('#pauseBtn').getAttribute('aria-pressed')) !== 'false') fail('Nonprecision decision paused the simulator');
  await p.waitForTimeout(120);
  const decLater = await snap();
  if (!(decLater.sim.t > decT0)) fail('Simulator time did not advance after nonprecision decision');
  await p.locator('#shortFinalBtn').click();
  await p.waitForTimeout(80);
  if (!/SHORT FINAL/.test(await txt('#fpPhase'))) fail('Short final restart after decision failed');

  // Training profile is continuous and FAF/IF constraints preserved; LNAV VNAV holds platform.
  const prof = await snap();
  const rp = prof.scenario.routePoints;
  for (let i = 1; i < rp.length; i++) if (rp[i].altFt > rp[i - 1].altFt) fail('Training profile climbs at ' + rp[i].name);

  // ILS Y remains APP/GS dual-capable.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSY');
  await p.selectOption('#selStart', 'short');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(100);
  const ils = await info();
  if (ils.state.mcp.modes.pitchMode !== 'G/S' || !ils.state.mcp.modes.cmdB || !ils.state.mcp.modes.flareArmed) fail('ILS Y short final lost dual/GS/flare');
  if (ils.state.nav.crs !== 212 || ils.state.nav.active !== '109.75') fail('ILS Y nav setup wrong');
  const ySnap = await snap();
  if (ySnap.scenario.routePoints.find(q => q.name === 'EH568').chartAltFt !== 2000) fail('Y IF EH568 not 2000');
  if (/1F \(Y\)|1D \(Y\)/.test(ySnap.scenario.transitionName)) fail('Y overhead transition mislabelled as CDO');
  if (ySnap.scenario.routePoints.some(q => q.altFt == null || q.altFt > 3000)) fail('Full Y profile not continuous/start low');
  // Low Y no-switch entry gives the correct "set QNH before starting" help.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSY');
  await p.selectOption('#selTransition', 'GEMTI-Y');
  await p.selectOption('#selStart', 'full');
  await p.locator('#startApproach').click();
  await p.waitForTimeout(80);
  const focusYNoSwitch = await txt('#focusCard');
  if (!/no QNH-switch fix/i.test(focusYNoSwitch) || !/Both altimeters start at STD/i.test(focusYNoSwitch)) fail('Low Y no-switch QNH instruction wrong: ' + focusYNoSwitch.slice(0, 180));

  // Opening the chooser from the default approach supplies fresh preview weather and starts with it.
  await p.locator('#approachBtn').click();
  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSX');
  await p.selectOption('#selTransition', 'IPTAS2F');
  await p.selectOption('#selStart', 'full');
  const defPrev = await txt('#weatherPreview');
  const defQ = Number((defPrev.match(/QNH (\d+)/) || [])[1]);
  const defWind = (defPrev.match(/wind (\d{3})°\/(\d+) kt/) || []).slice(1).map(Number);
  await p.locator('#startApproach').click();
  await p.waitForTimeout(80);
  const defSnap = await snap();
  if (defSnap.scenario.weather.qnh !== defQ || defSnap.scenario.weather.windDir !== defWind[0] || defSnap.scenario.weather.windSpd !== defWind[1]) fail('Default approach did not start with fresh preview weather');
  if (defSnap.scenario.legacy) fail('Starting after chooser unexpectedly kept legacy lock');

  // 820x680 plate remains bounded and scrollable.
  await p.setViewportSize({ width: 820, height: 680 });
  await p.locator('#plateBtn').click();
  const box820 = await p.locator('#plateDialog').evaluate((e) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return { top: r.top, bottom: r.bottom, overflow: cs.overflowY, scrollable: e.scrollHeight >= e.clientHeight };
  });
  if (box820.top < 0 || box820.bottom > 680.5 || !['auto', 'scroll'].includes(box820.overflow) || !box820.scrollable) fail('820x680 plate not bounded/scrollable: ' + JSON.stringify(box820));
  await p.keyboard.press('Escape');

  // Mobile header controls remain visible.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(100);
  if (!(await p.locator('#approachBtn').isVisible()) || !(await p.locator('#plateBtn').isVisible())) fail('Approach/Plate buttons hidden on mobile');
  if (!(await p.locator('#weatherBadge').isVisible()) || !/QNH/.test(await txt('#weatherBadge'))) fail('Mobile current weather not accessible');
  await p.locator('#plateBtn').click();
  if (!(await p.locator('#plateDialog').evaluate(e => e.open))) fail('Plate failed on mobile');
  await p.keyboard.press('Escape');

  if (errors.length) {
    console.error(errors.join('\n'));
    await browser.close();
    process.exit(1);
  }
  console.log('approaches smoke ok');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
