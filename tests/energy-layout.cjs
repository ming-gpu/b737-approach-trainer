/* Regression checks for the compact console, pause control and FCOM/FCTM-calibrated energy model.
 * Run: node tests/energy-layout.cjs
 * Optional: URL=http://127.0.0.1:4173/index.html node tests/energy-layout.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require('/home/ming/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const txt = async (p, s) => (await p.locator(s).first().textContent() || '').replace(/\s+/g, ' ').trim();
const attr = async (p, s, a) => await p.locator(s).first().getAttribute(a);
async function waitFor(p, fn, timeout = 15000, interval = 30) {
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

  // Phone-size one-screen layout, real time.
  for (const [w, h] of [[430, 932], [430, 745], [390, 844], [360, 800], [375, 667], [320, 640], [844, 390], [667, 375]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${w} console: ${m.text()}`); });
    p.on('pageerror', e => errors.push(`${w} pageerror: ${e.message}`));
    await p.goto(URL, { waitUntil: 'networkidle' });
    await p.waitForTimeout(250);
    const info = await p.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
      const c = document.getElementById('cockpit');
      const top = document.querySelector('.topbar').getBoundingClientRect();
      const dock = document.querySelector('.stage-caption').getBoundingClientRect();
      const offscreen = [], blocked = [];
      document.querySelectorAll('#cockpit button, #cockpit [role="slider"], #cockpit [role="switch"]').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height) return;
        if (b.left < -0.5 || b.right > innerWidth + 0.5 || b.top < top.bottom - 0.5 || b.bottom > dock.top + 0.5) {
          offscreen.push(el.id || el.className);
        }
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (!hit || !(hit === el || el.contains(hit))) blocked.push(el.id || el.className);
      });
      const panels = Array.from(document.querySelectorAll('.cockpit-canvas > .outside, .cockpit-canvas > .overhead, .cockpit-canvas > .glareshield, .cockpit-canvas > .main-panel, .cockpit-canvas > .p2-panel, .cockpit-canvas > .pedestal')).map(el => ({ name: el.className, ...r(el) }));
      const outside = panels[0], overhead = panels[1];
      const portraitPhone = window.matchMedia('(orientation: portrait) and (max-width: 500px)').matches;
      const overheadContained = overhead.l >= outside.l - 1 && overhead.r <= outside.r + 1 && overhead.t >= outside.t - 1 && overhead.b <= outside.b + 1;
      const overlaps = [];
      panels.forEach((a, i) => panels.slice(i + 1).forEach((b, j) => {
        const pair = a.name + ' ' + b.name;
        const outsideOverhead = /outside/.test(pair) && /overhead/.test(pair);
        if (outsideOverhead && portraitPhone && overheadContained) return;
        if (Math.min(a.b, b.b) > Math.max(a.t, b.t) + 1 && Math.min(a.r, b.r) > Math.max(a.l, b.l) + 1) overlaps.push(i + ':' + (i + 1 + j));
      }));
      return {
        scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
        cockpit: r(c), top: top.bottom, dock: dock.top, overlaps, portraitPhone, overheadContained, offscreen, blocked,
        efisFo: !!document.querySelector('.efis-fo'), baroKnobs: document.querySelectorAll('#baroCaptKnob, #baroFoKnob').length,
        crsInEfis: !!document.querySelector('.efis-capt #navCrsKnob'),
        dme: document.getElementById('hudDme')?.textContent.trim() || '',
        hud: !!document.querySelector('.outside-hud'), ident: !!document.getElementById('navIdent'),
        brandMark: !!document.querySelector('.brand-mark'), brand: document.querySelector('.brand')?.textContent.trim() || '',
        sb: document.getElementById('sbStatus').textContent.trim(),
        xpdr: document.querySelector('.xpdr-mode.active')?.textContent.trim(),
        pause: !!document.getElementById('pauseBtn')
      };
    });
    if (info.scrollW !== w || info.scrollH !== h) fail(`${w}x${h}: page scroll ${info.scrollW}x${info.scrollH}`);
    if (info.cockpit.t < info.top - 1 || info.cockpit.b > info.dock + 1 || info.cockpit.l < 0 || info.cockpit.r > w) fail(`${w}: cockpit outside stage`);
    if (info.overlaps.length) fail(`${w}: panels overlap ${JSON.stringify(info.overlaps)}`);
    if (info.portraitPhone && !info.overheadContained) fail(`${w}: docked overhead is not contained in the outside view`);
    if (info.offscreen.length) fail(`${w}: offscreen controls ${JSON.stringify(info.offscreen.slice(0, 4))}`);
    if (info.blocked.length) fail(`${w}: blocked controls ${JSON.stringify(info.blocked.slice(0, 4))}`);
    if (info.efisFo || info.baroKnobs !== 1 || !info.crsInEfis) fail(`${w}: EFIS BARO/CRS layout wrong`);
    if (info.hud || info.ident || info.brandMark || /737\s*MAX/i.test(info.brand)) fail(`${w}: removed clutter still present`);
    if (!/DME.*\d+\.\d/.test(info.dme)) fail(`${w}: top-bar DME missing`);
    if (info.sb !== 'OFF' || info.xpdr !== 'TA/RA' || !info.pause) fail(`${w}: defaults wrong ${info.sb}/${info.xpdr}/${info.pause}`);
    await p.tap('#shortFinalBtn');
    for (const id of ['landBtn', 'goAroundBtn', 'fpToggle', 'drawerToggle']) {
      const reachable = await p.evaluate(id => {
        const el = document.getElementById(id);
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return el.contains(hit) && b.height >= 32 && b.bottom <= innerHeight;
      }, id);
      if (!reachable) fail(`${w}x${h} cannot tap ${id}`);
    }
    await p.screenshot({ path: `/tmp/opencode/energy-layout-${w}.png` });
    await ctx.close();
  }

  // Functional checks with accelerated simulator time.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    let vt = 1000;
    window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
  });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push('console: ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(80);

  // Pause freezes flight and flap transit; resume finishes travel.
  await p.locator('.flap-detent[data-flap="30"]').click();
  await p.locator('#pauseBtn').click();
  await p.waitForTimeout(180);
  const frozen = { alt: await txt(p, '#pfdAlt'), flap: await txt(p, '#flapGaugeValue'), label: await attr(p, '#pauseBtn', 'aria-label') };
  await p.waitForTimeout(500);
  const frozen2 = { alt: await txt(p, '#pfdAlt'), flap: await txt(p, '#flapGaugeValue') };
  if (frozen.alt !== frozen2.alt) fail('pause did not freeze altitude');
  if (frozen.flap !== frozen2.flap || frozen.flap === '30') fail('pause did not freeze flap transit: ' + frozen.flap + ' -> ' + frozen2.flap);
  if (frozen.label !== 'Resume simulation') fail('pause button did not switch label');
  await p.locator('#pauseBtn').click();
  const flapsDone = await waitFor(p, async () => (await txt(p, '#flapGaugeValue')) === '30', 5000, 30);
  if (!flapsDone) fail('flaps did not finish after resume');
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(120);

  // Speed brake flight detent adds drag and raises N1; retracting restores it.
  const n1Off = parseFloat(await txt(p, '#eng1N1'));
  await p.locator('#sbFltLabel').click();
  await p.waitForTimeout(450);
  const n1Flt = parseFloat(await txt(p, '#eng1N1'));
  if (!(n1Flt > n1Off + 3)) fail('speed brake did not raise N1: ' + n1Off + ' -> ' + n1Flt);
  await p.locator('#sbDownLabel').click();
  await p.waitForTimeout(450);
  const n1Back = parseFloat(await txt(p, '#eng1N1'));
  if (!(Math.abs(n1Back - n1Off) < 1.5)) fail('speed brake OFF did not restore N1: ' + n1Off + ' -> ' + n1Back);

  // Full guided approach and landing flow with linked BARO and no IDENT.
  await p.locator('#baroCaptKnob').focus();
  for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowDown');
  if ((await txt(p, '#baroCapt')) !== '1008') fail('BARO did not set 1008');
  await p.locator('#navXfer').click();
  await p.locator('#navCrsKnob').focus();
  for (let i = 0; i < 132; i++) await p.keyboard.press('ArrowRight');
  await p.locator('[data-ab="3"]').click();
  await p.locator('#gearHandle').click();
  await waitFor(p, async () => (await txt(p, '#gearStatus')) === '3 GREEN · DOWN', 5000);
  await p.locator('.flap-detent[data-flap="30"]').click();
  await waitFor(p, async () => (await txt(p, '#flapGaugeValue')) === '30', 5000);
  await p.locator('#sbHandle').click(); // OFF -> ARMED
  if ((await txt(p, '#sbStatus')) !== 'ARMED') fail('speed brake did not arm');
  await p.locator('.start-switch[data-start="eng1"]').click();
  await p.locator('.start-switch[data-start="eng2"]').click();
  await p.locator('.light-switch[data-light="left"]').click();
  await p.locator('.light-switch[data-light="right"]').click();
  await p.waitForTimeout(150);
  if ((await txt(p, '#progressCount')) !== '9 / 9') fail('guided approach did not complete 9/9: ' + await txt(p, '#progressCount'));
  await p.locator('#focusCard [data-action="run-landing"]').click();
  await p.waitForTimeout(120);
  for (const id of ['start', 'speedbrake', 'gear', 'flaps']) {
    await p.locator(`.check-row[data-item="${id}"]`).click();
    await p.waitForTimeout(60);
  }
  const modal = await waitFor(p, async () => await p.locator('#completeModal').isVisible(), 4000);
  if (!modal) fail('completion modal did not open');
  if ((await txt(p, '#statConfig')) !== 'F30 · AB3') fail('completion config wrong');

  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
