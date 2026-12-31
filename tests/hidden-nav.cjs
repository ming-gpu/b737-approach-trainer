/* Hidden random arrival: approach instruments/controls stay neutral until ATC
 * announces the expected approach, then return to full functionality.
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

function assertHiddenNeutral(s) {
  if (!s.scenario.arrivalConfig || !s.scenario.arrivalConfig.hidden) fail('Flight is not a hidden random arrival');
  if (s.sim.radio.expected) fail('Expected approach should still be hidden');
}

async function checkCommonHidden(p, s) {
  assertHiddenNeutral(s);
  const nav = s.state.nav;
  if (nav.active !== '113.60' || nav.standby !== '109.75' || nav.crs !== 80 || nav.anpNm != null) {
    fail('Hidden NAV state leaks assigned approach: ' + JSON.stringify(nav));
  }
  if ((await text(p, '#navPanelMode')) !== 'ILS') fail('Hidden NAV panel not neutral ILS');
  if (await visible(p, '#navRnpStatus')) fail('RNP panel visible before expectation');
  if ((await text(p, '#navCrsReadout')) !== 'CRS 080°') fail('Hidden CRS readout not neutral');
  await p.locator('#navRnpStatus').evaluate(el => el.click());
  if (await p.locator('#rnpDialog').evaluate(d => d.open)) fail('RNP review opened before expectation');
  if (await visible(p, '#pfdProc')) fail('PFD procedure label visible before expectation');
  if (await visible(p, '#pfdCrs')) fail('PFD CRS visible before expectation');
  if (await visible(p, '#pfdDme')) fail('PFD DME visible before expectation');
  if (await visible(p, '#pfdIlsId')) fail('PFD ILS ident visible before expectation');
  if (await visible(p, '#ndRnpLabel')) fail('ND RNP label visible before expectation');
  if ((await text(p, '#ndRxLabel')) !== 'VOR 1') fail('Hidden ND receiver not neutral: ' + await text(p, '#ndRxLabel'));
  if ((await text(p, '#ndDmeLabel')).trim() !== 'DME') fail('Hidden ND DME label not neutral');
  if ((await text(p, '#ndDme')) !== '---') fail('Hidden ND DME not blank');
  if ((await text(p, '#hudDme')) !== 'DME --- ---') fail('Hidden HUD DME leaks approach: ' + await text(p, '#hudDme'));
  const domText = await p.evaluate(() => {
    const ids = ['pfdProc', 'pfdCrs', 'pfdDme', 'pfdIlsId', 'ndProc', 'ndRxLabel', 'ndFreq', 'ndDmeLabel', 'ndRnpLabel', 'ndAnp'];
    return ids.map(id => document.getElementById(id).textContent || '').join(' | ');
  });
  if (/RNP|GNSS|ILS X|LOC X|RNP Y|IPTAS|SOPVI|109\.75|212|032|THR|EHO|EHZ/.test(domText)) {
    fail('Hidden instrument text leaks approach: ' + domText);
  }
  await p.locator('#navXfer').click();
  const swapped = (await snapshot(p)).state.nav;
  if (swapped.active !== '109.75' || swapped.standby !== '113.60') fail('Normal NAV transfer not usable while hidden');
  const transferToast = await text(p, '#toastStack');
  if (/RNP|GNSS|LOC|ILS|IPTAS|SOPVI/.test(transferToast)) fail('Hidden NAV transfer toast leaks approach: ' + transferToast);
  await p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
  for (const key of ['vorloc', 'app']) {
    await p.locator(`[data-mcp="${key}"]`).click();
    const t = await text(p, '#toastStack');
    if (!t.includes('Wait for the expected approach from ATC.')) fail(`Hidden ${key} toast wrong: ` + t);
    if (/RNP|GNSS|ILS|LOC|IPTAS|SOPVI|109\.75|212|032/.test(t)) fail(`Hidden ${key} toast leaks approach: ` + t);
    await p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
  }
  await p.locator('#ndAppBtn').click();
  if ((await snapshot(p)).state.efis.ndMode !== 'APP') fail('Hidden ND APP format unusable');
  await p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
}

async function checkRevealed(p, expected) {
  const s = await snapshot(p);
  if (!s.sim.radio.expected) fail('Expected flag not set');
  if (expected.variant === 'RNP') {
    if (s.state.nav.crs !== s.scenario.crs || s.state.nav.anpNm !== 0.05) fail('RNP nav state did not reveal: ' + JSON.stringify(s.state.nav));
    if (s.state.efis.ndMode !== 'MAP') fail('RNP did not restore MAP display');
    if ((await text(p, '#navPanelMode')) !== 'GNSS') fail('RNP panel not revealed');
    if (!(await visible(p, '#navRnpStatus'))) fail('RNP status panel hidden after expectation');
    if (!(await visible(p, '#ndRnpLabel')) || (await text(p, '#ndRnpLabel')) !== 'RNP 0.3') fail('RNP ND label missing after expectation');
    if (!/RNP Y/.test(await text(p, '#pfdProc'))) fail('RNP PFD procedure label missing after expectation');
    if ((await text(p, '#ndRxLabel')) !== 'GNSS') fail('RNP ND receiver not GNSS after expectation');
    if (!/GNSS THR/.test(await text(p, '#hudDme'))) fail('RNP HUD label missing after expectation: ' + await text(p, '#hudDme'));
    await p.locator('#navRnpStatus').click();
    if (await p.locator('#rnpDialog').evaluate(d => d.open)) fail('RNP review opened before activating the approach');
    if (!/Verify RNP after activating the cleared approach/.test(await text(p, '#toastStack'))) fail('RNP review gate missing after expectation');
    await p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
    await p.locator('[data-mcp="app"]').click();
    if (!/RNP uses LNAV\/VNAV/.test(await text(p, '#toastStack'))) fail('RNP mode guidance not restored after expectation');
    await p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
    await p.locator('#navXfer').click();
    if (!/RNP guidance remains FMC GNSS/.test(await text(p, '#toastStack'))) fail('RNP transfer toast missing after expectation');
  } else {
    if ((await text(p, '#navPanelMode')) !== 'ILS') fail('ILS panel wrong after expectation');
    if (await visible(p, '#navRnpStatus')) fail('Non-RNP approach shows RNP panel after expectation');
    if (!/DME EHO/.test(await text(p, '#hudDme'))) fail('ILS HUD DME ident missing after expectation: ' + await text(p, '#hudDme'));
    if (await visible(p, '#ndRnpLabel')) fail('Non-RNP approach shows ND RNP label after expectation');
    if (!(await visible(p, '#pfdIlsId')) || !/EHO 109\.75/.test(await text(p, '#pfdIlsId'))) fail('ILS PFD ident missing after expectation');
    if ((await text(p, '#ndRxLabel')) !== 'EHO') fail('ILS ND receiver not restored after expectation');
    if (!/ILS X/.test(await text(p, '#pfdProc'))) fail('ILS PFD procedure label missing after expectation');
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
    await checkCommonHidden(rnp.p, s);
    await flyToExpectation(rnp.p, s);
    await checkRevealed(rnp.p, s.scenario);
    if (rnp.errors.length) fail(rnp.errors.join('\n'));
    await rnp.ctx.close();

    const ils = await openHidden(browser, 1);
    s = await snapshot(ils.p);
    if (s.scenario.variant !== 'ILSX') fail('Seed 1 did not produce ILS X: ' + s.scenario.variant);
    await checkCommonHidden(ils.p, s);
    await flyToExpectation(ils.p, s);
    await checkRevealed(ils.p, s.scenario);
    await ils.p.locator('#toastStack').evaluate(e => { e.innerHTML = ''; });
    await ils.p.locator('[data-mcp="app"]').click();
    const appToast = await text(ils.p, '#toastStack');
    if (!/109\.75|212/.test(appToast)) fail('ILS APP guidance not restored after expectation: ' + appToast);
    if (ils.errors.length) fail(ils.errors.join('\n'));
    await ils.ctx.close();
    console.log('hidden arrival nav smoke ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
