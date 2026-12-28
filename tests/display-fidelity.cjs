/* Automated display regressions for the compact 737 MAX PFD/ND trainer.
 * Run: node tests/display-fidelity.cjs
 * Optional: URL=http://127.0.0.1:4173/index.html node tests/display-fidelity.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require('/home/ming/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const URL = process.env.URL || 'http://127.0.0.1:4173/index.html';
const txt = async (p, s) => (await p.locator(s).first().textContent() || '').replace(/\s+/g, ' ').trim();
const attr = async (p, s, a) => await p.locator(s).first().getAttribute(a);
const tx = (t) => parseFloat((t.match(/translate\(\s*([-0-9.]+)/) || [0, 0])[1]) || 0;
const ty = (t) => parseFloat((t.match(/translate\(\s*[-0-9.]+[ ,]+([-0-9.]+)/) || [0, 0])[1]) || 0;
async function keyTimes(p, sel, key, n) { await p.locator(sel).focus(); for (let i = 0; i < n; i++) await p.keyboard.press(key); }
async function waitFor(p, fn, timeout = 15000, interval = 20) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await p.waitForTimeout(interval);
  }
  return false;
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (process.env.ACCELERATE !== '0') {
    await ctx.addInitScript(() => {
      let vt = 1000;
      window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
    });
  }
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(90);

  // P0 geometry / palette / clean display surface
  const geom = await p.evaluate(() => {
    const b = document.getElementById('pitchLadder').getBBox();
    const screenAfter = getComputedStyle(document.getElementById('pfdSvg').closest('.display-screen'), '::after').content;
    const ringRadii = Array.from(document.querySelectorAll('#ndRings circle')).map(c => +c.getAttribute('r'));
    return { pitchMid: b.x + b.width / 2, pitchW: b.width, pitchH: b.height, screenAfter, ringRadii };
  });
  console.log('geometry:', JSON.stringify(geom));
  if (Math.abs(geom.pitchMid) > 1 || geom.pitchW < 50 || geom.pitchH < 100) fail('pitch ladder not centered/visible');
  if (geom.screenAfter && geom.screenAfter !== 'none' && geom.screenAfter !== 'normal') fail('decorative display scanline overlay still present');
  if (geom.ringRadii.length !== 2 || Math.abs(geom.ringRadii[0] - 56) > 0.5 || Math.abs(geom.ringRadii[1] - 112) > 0.5) fail('ND range ring geometry wrong');

  // FMA structure: three mode columns + separate AFDS status field
  const fma = await p.evaluate(() => ({
    mode: [document.getElementById('fmaAt').textContent.trim(), document.getElementById('fmaRoll').textContent.trim(), document.getElementById('fmaPitch').textContent.trim()],
    status: document.getElementById('fmaAp').textContent.trim(),
    statusBox: document.getElementById('fmaAp').getBoundingClientRect().x + document.getElementById('fmaAp').getBoundingClientRect().width / 2,
    pfdMid: document.getElementById('pfdSvg').getBoundingClientRect().x + document.getElementById('pfdSvg').getBoundingClientRect().width / 2
  }));
  console.log('fma:', JSON.stringify(fma));
  if (fma.mode.join('|') !== 'MCP SPD|HDG SEL|V/S' || fma.status !== 'CMD') fail('initial FMA wrong');
  if (Math.abs(fma.statusBox - fma.pfdMid) > 8) fail('AFDS status field not centered separately');

  // Heading wraparound through 359 -> 000
  await p.locator('#resetBtn').click(); await p.waitForTimeout(60);
  await keyTimes(p, '#mcpHdgKnob', 'ArrowRight', 295); // 064 + 295 = 359
  await p.waitForTimeout(80);
  if ((await txt(p, '#pfpHdg')) !== '359') fail('heading selector not at 359: ' + await txt(p, '#pfpHdg'));
  await keyTimes(p, '#mcpHdgKnob', 'ArrowRight', 1);
  await p.waitForTimeout(80);
  if ((await txt(p, '#pfpHdg')) !== '000') fail('heading did not wrap 359 -> 000: ' + await txt(p, '#pfpHdg'));
  const hb = await attr(p, '#pfdHdgBug', 'transform');
  if (!/rotate\(/.test(hb || '') || /NaN/.test(hb)) fail('selected heading bug invalid after wrap');

  // APP invalid -> armed -> scales shown; VNAV speed blank; VNAV/ILS deviation pointers
  await p.locator('[data-mcp="app"]').click(); await p.waitForTimeout(100);
  if (/lit/.test(await p.locator('[data-mcp="app"]').getAttribute('class'))) fail('APP armed without ILS tuned');
  if ((await p.locator('#pfdIlsScale').evaluate(el => getComputedStyle(el).display)) !== 'none') fail('ILS scales shown without valid ILS');
  await p.locator('#baroCaptKnob').focus(); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowDown');
  await p.locator('#baroFoKnob').focus(); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowDown');
  await p.locator('#navXfer').click();
  await p.locator('#navCrsKnob').focus(); for (let i = 0; i < 132; i++) await p.keyboard.press('ArrowRight');
  await p.locator('#navIdent').click();
  await p.locator('[data-mcp="lnav"]').click();
  await p.locator('[data-mcp="vnav"]').click();
  await p.waitForTimeout(120);
  if ((await txt(p, '#fmaRoll')) !== 'LNAV' || (await txt(p, '#fmaPitch')) !== 'VNAV PTH' || (await txt(p, '#mcpSpd')) !== '') fail('LNAV/VNAV state wrong');
  if ((await p.locator('#pfdVnavDev').evaluate(el => getComputedStyle(el).display)) === 'none') fail('VNAV path pointer hidden in VNAV PTH');

  const wpOrder = ['BESTI', 'GILIV', 'EH567', 'EH584', 'RWY21'];
  const seen = ['BESTI'];
  let vnavCentered = 0;
  const start = Date.now();
  while (Date.now() - start < 15000) {
    await p.waitForTimeout(15);
    const wp = await txt(p, '#ndWptName');
    if (wp && seen[seen.length - 1] !== wp) seen.push(wp);
    if ((await txt(p, '#fmaPitch')) === 'VNAV PTH') {
      const vptr = await attr(p, '#pfdVnavPtr', 'transform');
      if (Math.abs(ty(vptr)) <= 8) vnavCentered++;
    }
    if ((await txt(p, '#fmaPitch')) === 'VNAV ALT') {
      const vptr = await attr(p, '#pfdVnavPtr', 'transform');
      if (Math.abs(ty(vptr)) > 8) fail('VNAV pointer off-center in VNAV ALT: ' + vptr);
    }
    if (wp === 'RWY21') break;
  }
  console.log('LNAV waypoints:', seen.join(' -> '), '| centered VNAV samples:', vnavCentered);
  for (const wp of wpOrder) if (!seen.includes(wp)) fail('LNAV missed ' + wp);
  for (let i = 1; i < seen.length; i++) if (wpOrder.indexOf(seen[i]) < wpOrder.indexOf(seen[i - 1])) fail('waypoint sequence out of order');

  // Reset and ILS capture: LOC and GS diamonds must center.
  await p.locator('#resetBtn').click(); await p.waitForTimeout(120);
  await p.locator('#navXfer').click();
  await p.locator('#navCrsKnob').focus(); for (let i = 0; i < 132; i++) await p.keyboard.press('ArrowRight');
  await p.locator('#navIdent').click();
  await p.locator('#mcpAltKnob').focus(); for (let i = 0; i < 20; i++) await p.keyboard.press('ArrowDown');
  await p.locator('[data-mcp="lnav"]').click();
  await p.locator('[data-mcp="app"]').click();
  const gsCap = await waitFor(p, async () => (await txt(p, '#fmaPitch')) === 'G/S', 15000, 20);
  if (!gsCap) fail('G/S not captured');
  const centered = await waitFor(p, async () => {
    const loc = await attr(p, '#pfdLocPtr', 'transform');
    const gs = await attr(p, '#pfdGsPtr', 'transform');
    return Math.abs(tx(loc)) <= 2.5 && Math.abs(ty(gs)) <= 2.5;
  }, 10000, 20);
  if (!centered) fail('ILS diamonds did not center while tracking');

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
