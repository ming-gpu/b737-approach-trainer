/* Random arrival approach availability: hidden metadata never blocks or blanks
 * approach instruments, charts, NAV/RNP data or MCP/EFIS controls before ATC
 * expectation. ATC still issues its STAR/expect/clearance radio sequence.
 * Run: node tests/hidden-nav.cjs
 */
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  installArrivalClock, snapshot, advanceUntil, advanceToPending, reply
} = require('./helpers/arrival-clock.cjs');
const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;

const fail = (m) => { throw new Error(m); };
const text = async (p, sel) => ((await p.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
const visible = (p, sel) => p.locator(sel).first().isVisible();
const clearToasts = (p) => p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });

async function openHidden(browser, seed) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((s) => {
    let seed = s;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }, seed);
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await installArrivalClock(p);
  await p.goto(base + (base.includes('?') ? '&' : '?') + 'setup=1');
  await p.locator('#setupStart').click();
  await advanceUntil(p, s => s.sim.t > 0.05, { limit: 5, chunk: 1 });
  return { p, ctx, errors };
}

async function flyToExpectation(p, s) {
  const key = name => p.locator(`#arrivalCDU [data-key="${name}"]`).click();
  const lsk = id => p.locator(`#arrivalCDU [data-lsk="${id}"]`).click();
  const starCall = await advanceToPending(p, 'star');
  if (!starCall.sim.radio.starIssued) fail('STAR call did not issue a STAR');
  await p.locator('#atcBtn').click();
  await key('DEP ARR');
  await lsk('2R');
  await lsk(s.scenario.arrivalConfig.starId === 'DENU2E' ? '2L' : '3L');
  await key('LEGS');
  await key('EXEC');
  const afterStar = await snapshot(p);
  if (!afterStar.sim.radio.starActive || afterStar.sim.radio.executed) fail('STAR EXEC gate wrong');
  if (afterStar.scenario.routePoints.at(-1)?.name !== 'EHOJI') fail('STAR EXEC route wrong');
  await reply(p);
  const handoff = await advanceToPending(p, 'handoff');
  if (handoff.sim.radio.stage !== 'handoff') fail('Handoff call not reached');
  await reply(p);
  const expectCall = await advanceToPending(p, 'expect');
  if (!expectCall.sim.radio.expected) fail('Expected flag not set on expect call');
  if (await p.locator('#arrivalDialog').evaluate(d => d.open)) await p.locator('#arrivalClose').click();
  return expectCall;
}

async function checkRnpAvailable(p, s) {
  if (!s.scenario.arrivalConfig || !s.scenario.arrivalConfig.hidden) fail('Random arrival metadata missing');
  if (s.sim.radio.expected) fail('Expected approach should still be pending');
  const sc = s.scenario;
  if (sc.variant !== 'RNP') fail('Expected RNP scenario, got ' + sc.variant);
  const nav = s.state.nav;
  if (nav.active !== '113.60' || nav.standby !== '109.75' || nav.crs !== sc.crs || nav.anpNm !== 0.05) {
    fail('RNP NAV state not available from start: ' + JSON.stringify(nav));
  }
  if ((await text(p, '#navPanelMode')) !== 'GNSS') fail('RNP NAV panel mode blocked before expectation');
  if (!(await visible(p, '#navRnpStatus'))) fail('RNP status panel hidden before expectation');
  if ((await text(p, '#navRnpValue')) !== 'RNP 0.3' || (await text(p, '#navGpsUpdate')) !== 'GPS UPDATE ON') {
    fail('RNP NAV status wrong: ' + await text(p, '#navRnpValue') + ' / ' + await text(p, '#navGpsUpdate'));
  }
  await p.locator('#navRnpStatus').click();
  if (!(await p.locator('#rnpDialog').evaluate(d => d.open))) fail('RNP review blocked before expectation');
  await p.keyboard.press('Escape');
  if (!(await visible(p, '#pfdProc')) || !/RNP Y/.test(await text(p, '#pfdProc'))) fail('RNP PFD procedure label missing from start');
  if (!(await visible(p, '#pfdCrs'))) fail('RNP PFD CRS missing from start');
  if (!(await visible(p, '#pfdDme')) || !/THR/.test(await text(p, '#pfdDme'))) fail('RNP PFD THR DME missing from start');
  if (await visible(p, '#pfdIlsId')) fail('RNP PFD shows ILS ident');
  if (!(await visible(p, '#ndRnpLabel')) || (await text(p, '#ndRnpLabel')) !== 'RNP 0.3') fail('RNP ND label hidden before expectation');
  if ((await text(p, '#ndRxLabel')) !== 'GNSS') fail('RNP ND receiver not GNSS: ' + await text(p, '#ndRxLabel'));
  if ((await text(p, '#ndDmeLabel')).trim() !== 'THR') fail('RNP ND DME label not THR: ' + await text(p, '#ndDmeLabel'));
  if ((await text(p, '#ndProc')) !== 'RNP Y') fail('RNP ND procedure label wrong: ' + await text(p, '#ndProc'));
  if ((await text(p, '#hudDme')).replace(/\d+\.\d+/, '').trim() !== 'GNSS THR') fail('RNP HUD label wrong: ' + await text(p, '#hudDme'));

  await p.locator('[data-mcp="app"]').click();
  if (!/RNP uses LNAV\/VNAV/.test(await text(p, '#toastStack')) || (await snapshot(p)).state.mcp.modes.app) {
    fail('RNP APP guidance blocked or accepted before expectation: ' + await text(p, '#toastStack'));
  }
  await clearToasts(p);
  await p.locator('[data-mcp="vorloc"]').click();
  if (!/RNP uses GNSS LNAV/.test(await text(p, '#toastStack')) || (await snapshot(p)).state.mcp.modes.vorloc) {
    fail('RNP VOR LOC guidance blocked or accepted before expectation: ' + await text(p, '#toastStack'));
  }
  await clearToasts(p);
  await p.locator('#ndAppBtn').click();
  if ((await snapshot(p)).state.efis.ndMode !== 'MAP') fail('RNP ND APP format should stay MAP');
  if (!/RNP uses the MAP display/.test(await text(p, '#toastStack'))) fail('RNP APP-format guidance missing');
  await clearToasts(p);
  await p.locator('#navXfer').click();
  if (!/RNP guidance remains FMC GNSS/.test(await text(p, '#toastStack'))) fail('RNP transfer toast missing');
  const swapped = (await snapshot(p)).state.nav;
  if (swapped.active !== '109.75' || swapped.standby !== '113.60') fail('RNP NAV transfer unavailable before expectation');
  if ((await text(p, '#navPanelMode')) !== 'GNSS' || !(await visible(p, '#navRnpStatus'))) fail('RNP status lost after XFER');
  await clearToasts(p);
}

async function checkIlsAvailable(p, s) {
  if (!s.scenario.arrivalConfig || !s.scenario.arrivalConfig.hidden) fail('Random arrival metadata missing');
  if (s.sim.radio.expected) fail('Expected approach should still be pending');
  const sc = s.scenario;
  if (sc.variant !== 'ILSX') fail('Expected ILSX scenario, got ' + sc.variant);
  const nav = s.state.nav;
  if (nav.active !== '113.60' || nav.standby !== '109.75' || nav.crs !== 80 || nav.anpNm != null) {
    fail('ILS NAV state wrong initially: ' + JSON.stringify(nav));
  }
  if ((await text(p, '#navPanelMode')) !== 'ILS') fail('ILS NAV panel mode wrong');
  if (await visible(p, '#navRnpStatus')) fail('ILS shows RNP panel');
  if (!(await visible(p, '#pfdProc')) || !/ILS X/.test(await text(p, '#pfdProc'))) fail('ILS PFD procedure label hidden before tuning');
  if (!(await visible(p, '#pfdCrs'))) fail('ILS PFD CRS hidden before tuning');
  if (!/ILS X/.test(await text(p, '#ndProc'))) fail('ILS ND procedure label hidden before tuning');
  if ((await text(p, '#hudDme')).replace(/\d+\.\d+/, '').trim() !== 'DME ' + sc.ident) fail('ILS HUD DME missing from start: ' + await text(p, '#hudDme'));
  if (await visible(p, '#ndRnpLabel')) fail('ILS shows ND RNP label');
  if ((await text(p, '#ndRxLabel')) === 'GNSS') fail('ILS ND receiver wrongly GNSS');
  await p.locator('#navRnpStatus').evaluate(el => el.click());
  if (await p.locator('#rnpDialog').evaluate(d => d.open)) fail('RNP review opened for ILS');
  // APP/VOR LOC usable (tuning guidance, not an ATC expectation gate).
  await p.locator('[data-mcp="app"]').click();
  const appToast = await text(p, '#toastStack');
  if (/Wait for the expected approach/.test(appToast) || !/tune NAV1|LOC approach/.test(appToast)) {
    fail('ILS APP blocked pending ATC: ' + appToast);
  }
  await clearToasts(p);
  await p.locator('[data-mcp="vorloc"]').click();
  const locToast = await text(p, '#toastStack');
  if (/Wait for the expected approach/.test(locToast) || !/tune NAV1|LOC approach/.test(locToast)) {
    fail('ILS VOR LOC blocked pending ATC: ' + locToast);
  }
  await clearToasts(p);
  await p.locator('#ndAppBtn').click();
  if ((await snapshot(p)).state.efis.ndMode !== 'APP') fail('ILS ND APP format blocked pending ATC');
  await p.locator('#ndMapBtn').click();
  // Tune NAV and confirm the localizer/approach instruments come alive.
  await p.locator('#navXfer').click();
  const tuned = await snapshot(p);
  if (tuned.state.nav.active !== '109.75') fail('ILS NAV transfer did not tune localizer');
  if (!(await visible(p, '#pfdIlsId')) || !new RegExp(sc.ident + ' 109\\.75').test(await text(p, '#pfdIlsId'))) {
    fail('ILS PFD ident missing after tuning: ' + await text(p, '#pfdIlsId'));
  }
  if (!/ILS X/.test(await text(p, '#pfdProc'))) fail('ILS PFD procedure label missing: ' + await text(p, '#pfdProc'));
  if (!/ILS X/.test(await text(p, '#ndProc'))) fail('ILS ND procedure label missing: ' + await text(p, '#ndProc'));
  if (await visible(p, '#ndRnpLabel')) fail('ILS shows ND RNP label after tuning');
}

async function checkExpectationHarmless(p, before, expectedVariant) {
  const after = await snapshot(p);
  if (!after.sim.radio.expected) fail('Expected flag not set');
  if (after.scenario.variant !== expectedVariant) fail('Scenario changed at expectation');
  if (after.state.nav.crs !== (before.state.nav.crs) || after.state.nav.active !== before.state.nav.active ||
      after.state.nav.standby !== before.state.nav.standby) {
    fail('Expectation callback reset navigation state: ' + JSON.stringify({ before: before.state.nav, after: after.state.nav }));
  }
  if (expectedVariant === 'RNP') {
    if (after.state.nav.anpNm !== 0.05) fail('RNP ANP changed at expectation');
    if (after.state.efis.ndMode !== 'MAP') fail('RNP MAP display changed at expectation');
  }
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox']
  });
  try {
    const rnp = await openHidden(browser, 948);
    let s = await snapshot(rnp.p);
    if (s.scenario.variant !== 'RNP') fail('Seed 948 did not produce RNP: ' + s.scenario.variant);
    await checkRnpAvailable(rnp.p, s);
    const beforeRnpExpect = await snapshot(rnp.p);
    await flyToExpectation(rnp.p, s);
    await checkExpectationHarmless(rnp.p, beforeRnpExpect, 'RNP');
    if ((await text(rnp.p, '#ndRxLabel')) !== 'GNSS' || !/RNP Y/.test(await text(rnp.p, '#pfdProc'))) {
      fail('RNP instruments not retained after expectation');
    }
    if (rnp.errors.length) fail(rnp.errors.join('\n'));
    await rnp.ctx.close();

    const ils = await openHidden(browser, 1);
    s = await snapshot(ils.p);
    if (s.scenario.variant !== 'ILSX') fail('Seed 1 did not produce ILS X: ' + s.scenario.variant);
    await checkIlsAvailable(ils.p, s);
    const beforeIlsExpect = await snapshot(ils.p);
    await flyToExpectation(ils.p, s);
    await checkExpectationHarmless(ils.p, beforeIlsExpect, 'ILSX');
    if (!/ILS X/.test(await text(ils.p, '#pfdProc')) || (await text(ils.p, '#ndRxLabel')) !== s.scenario.ident) {
      fail('ILS instruments not retained after expectation');
    }
    if (ils.errors.length) fail(ils.errors.join('\n'));
    await ils.ctx.close();
    console.log('approach instruments and RNP data available before ATC expectation; radio expectation harmless ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
