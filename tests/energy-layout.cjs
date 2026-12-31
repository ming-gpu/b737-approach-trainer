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
  for (const [w, h] of [[430, 932], [430, 745], [390, 844], [360, 800], [375, 667], [320, 640], [844, 390], [667, 375], [932, 430], [768, 1024], [834, 1194], [1024, 1366], [1080, 480], [1152, 1536]]) {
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
      const overheadContained = overhead.l >= outside.l - 1 && overhead.r <= outside.r + 1 && overhead.t >= outside.t - 1 && overhead.b <= outside.b + 1;
      const overlaps = [];
      panels.forEach((a, i) => panels.slice(i + 1).forEach((b, j) => {
        const pair = a.name + ' ' + b.name;
        const outsideOverhead = /outside/.test(pair) && /overhead/.test(pair);
        if (outsideOverhead && overheadContained) return;
        if (Math.min(a.b, b.b) > Math.max(a.t, b.t) + 1 && Math.min(a.r, b.r) > Math.max(a.l, b.l) + 1) overlaps.push(i + ':' + (i + 1 + j));
      }));
      return {
        scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
        cockpit: r(c), top: top.bottom, dock: dock.top, overlaps, overheadContained, offscreen, blocked,
        efisFo: !!document.querySelector('.efis-fo'), baroKnobs: document.querySelectorAll('#baroCaptKnob, #baroFoKnob').length,
        crsInEfis: !!document.querySelector('.efis-capt #navCrsKnob'),
        dme: document.getElementById('hudDme')?.textContent.trim() || '',
        hud: !!document.querySelector('.outside-hud'), ident: !!document.getElementById('navIdent'),
        brandMark: !!document.querySelector('.brand-mark'), brand: document.querySelector('.brand')?.textContent.trim() || '',
        sb: document.getElementById('sbStatus').textContent.trim(),
        xpdr: document.querySelector('.xpdr-mode.active')?.textContent.trim(),
        pause: !!document.getElementById('pauseBtn'),
        mcpWellBg: getComputedStyle(document.querySelector('.mcp-col')).backgroundImage,
        mcpCapOrder: getComputedStyle(document.querySelector('.mcp-cap')).order,
        mcpCapFont: parseFloat(getComputedStyle(document.querySelector('.mcp-cap')).fontSize),
        outsideFit: getComputedStyle(document.querySelector('.outside > canvas')).objectFit,
        cameraVisible: (() => { const el = document.getElementById('cameraBtn'); const b = el.getBoundingClientRect(); return getComputedStyle(el).display !== 'none' && b.width > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5; })(),
        topButtons: Array.from(document.querySelectorAll('.topbar button')).filter((el) => {
          const st = getComputedStyle(el); const b = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && b.width > 0 && b.height > 0;
        }).map((el) => { const b = el.getBoundingClientRect(); return { id: el.id || el.className, l: b.left, r: b.right }; }),
        gearInside: (() => {
          const h = document.getElementById('gearHandle').getBoundingClientRect();
          const p = document.querySelector('.gear-panel').getBoundingClientRect();
          return h.left >= p.left - 0.5 && h.right <= p.right + 0.5 && h.top >= p.top - 0.5 && h.bottom <= p.bottom + 0.5;
        })(),
        abInside: Array.from(document.querySelectorAll('.ab-pos')).every(el => {
          const b = el.getBoundingClientRect(), p = document.querySelector('.ab-panel').getBoundingClientRect();
          return b.left >= p.left - 0.5 && b.right <= p.right + 0.5 && b.top >= p.top - 0.5 && b.bottom <= p.bottom + 0.5;
        }),
        tabletEfisLabels: innerWidth >= 501 && innerHeight >= 701 ? {
          crs: getComputedStyle(document.querySelector('.efis-crs .crs-cap')).display !== 'none',
          baro: parseFloat(getComputedStyle(document.querySelector('.efis-panel .baro-name')).fontSize) >= 6,
          mins: getComputedStyle(document.querySelector('.efis-mins'), '::before').content !== 'none',
          range: getComputedStyle(document.querySelector('.efis-range'), '::before').content !== 'none'
        } : null
      };
    });
    if (info.scrollW !== w || info.scrollH !== h) fail(`${w}x${h}: page scroll ${info.scrollW}x${info.scrollH}`);
    if (info.cockpit.t < info.top - 1 || info.cockpit.b > info.dock + 1 || info.cockpit.l < 0 || info.cockpit.r > w) fail(`${w}: cockpit outside stage`);
    if (info.overlaps.length) fail(`${w}: panels overlap ${JSON.stringify(info.overlaps)}`);
    if (!info.overheadContained) fail(`${w}: corner overhead pods are not contained in the outside view`);
    if (info.offscreen.length) fail(`${w}: offscreen controls ${JSON.stringify(info.offscreen.slice(0, 4))}`);
    if (info.blocked.length) fail(`${w}: blocked controls ${JSON.stringify(info.blocked.slice(0, 4))}`);
    if (info.efisFo || info.baroKnobs !== 1 || !info.crsInEfis) fail(`${w}: EFIS BARO/CRS layout wrong`);
    if (info.hud || info.ident || info.brandMark || /737\s*MAX/i.test(info.brand)) fail(`${w}: removed clutter still present`);
    if (!/DME.*\d+\.\d/.test(info.dme)) fail(`${w}: top-bar DME missing`);
    if (info.sb !== 'OFF' || info.xpdr !== 'TA/RA' || !info.pause) fail(`${w}: defaults wrong ${info.sb}/${info.xpdr}/${info.pause}`);
    if (info.mcpWellBg !== 'none') fail(`${w}: MCP columns still draw dark wells`);
    if (info.mcpCapOrder !== '-1' || info.mcpCapFont < 5) fail(`${w}: MCP window titles not above/legible`);
    if (info.outsideFit !== 'cover') fail(`${w}: windshield canvas not proportionally cropped (${info.outsideFit})`);
    if (!info.cameraVisible) fail(`${w}: camera toggle missing/offscreen in topbar`);
    const badTop = info.topButtons.filter((b) => b.l < -0.5 || b.r > w + 0.5);
    if (badTop.length) fail(`${w}: topbar buttons overflow ${JSON.stringify(badTop.slice(0, 4))}`);
    if (!info.gearInside) fail(`${w}: gear lever extends outside gear panel`);
    if (!info.abInside) fail(`${w}: autobrake button clipped by panel`);
    if (info.tabletEfisLabels && !(info.tabletEfisLabels.crs && info.tabletEfisLabels.baro && info.tabletEfisLabels.mins && info.tabletEfisLabels.range)) fail(`${w}: tablet EFIS labels missing`);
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

  // Short landscape desktop/tablet-board hit tests and geometry.
  for (const [w, h] of [[1024, 768], [1366, 768], [1200, 1600]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${w} console: ${m.text()}`); });
    p.on('pageerror', e => errors.push(`${w} pageerror: ${e.message}`));
    await p.goto(URL, { waitUntil: 'networkidle' });
    await p.waitForTimeout(250);
    const info = await p.evaluate(() => {
      const b = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const top = document.querySelector('.topbar').getBoundingClientRect();
      const dock = document.querySelector('.stage-caption').getBoundingClientRect();
      const offscreen = [], blocked = [];
      document.querySelectorAll('#cockpit button, #cockpit [role="slider"], #cockpit [role="switch"]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < top.bottom - 0.5 || r.bottom > dock.top + 0.5) offscreen.push(el.id || el.className);
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !(hit === el || el.contains(hit))) blocked.push(el.id || el.className);
      });
      const boxes = ['.glareshield', '.main-panel', '.p2-panel', '.pedestal'].map(s => ({ n: s, ...b(document.querySelector(s)) }));
      const overlaps = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], c = boxes[j];
        if (Math.min(a.b, c.b) > Math.max(a.t, c.t) + 1 && Math.min(a.r, c.r) > Math.max(a.l, c.l) + 1) overlaps.push(a.n + ' ' + c.n);
      }
      return {
        scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
        offscreen, blocked, overlaps,
        cockpit: b(document.getElementById('cockpit')),
        pfd: b(document.querySelector('.pfd-bezel .display-screen')),
        mcpFont: parseFloat(getComputedStyle(document.querySelector('.mcp-btn')).fontSize),
        cameraDisplay: getComputedStyle(document.getElementById('cameraBtn')).display,
        cameraRect: b(document.getElementById('cameraBtn')),
        topButtons: Array.from(document.querySelectorAll('.topbar button')).filter((el) => {
          const st = getComputedStyle(el); const r = el.getBoundingClientRect();
          return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        }).map((el) => { const r = el.getBoundingClientRect(); return { id: el.id || el.className, l: r.left, r: r.right }; })
      };
    });
    if (info.scrollW !== w || info.scrollH !== h) fail(`${w}x${h}: desktop page scroll ${info.scrollW}x${info.scrollH}`);
    if (info.cockpit.t < -1 || info.cockpit.b > h + 1 || info.cockpit.l < -1 || info.cockpit.r > w + 1) fail(`${w}x${h}: cockpit outside viewport`);
    if (info.overlaps.length) fail(`${w}x${h}: desktop panels overlap ${JSON.stringify(info.overlaps)}`);
    if (info.offscreen.length) fail(`${w}x${h}: desktop offscreen controls ${JSON.stringify(info.offscreen.slice(0, 4))}`);
    if (info.blocked.length) fail(`${w}x${h}: desktop blocked controls ${JSON.stringify(info.blocked.slice(0, 4))}`);
    const minPfd = h > w ? 200 : 230;
    if (info.pfd.w < minPfd || info.mcpFont < 10) fail(`${w}x${h}: desktop displays/MCP too small ${info.pfd.w.toFixed(1)}/${info.mcpFont}`);
    if (w <= 1180) {
      if (info.cameraDisplay === 'none' || info.cameraRect.w <= 0 || info.cameraRect.r > w + 0.5) fail(`${w}x${h}: camera button missing at scaled desktop layout`);
    } else if (info.cameraDisplay !== 'none') fail(`${w}x${h}: camera button should be hidden on sidebar-tower desktop`);
    const badTopD = info.topButtons.filter((b) => b.l < -0.5 || b.r > w + 0.5);
    if (badTopD.length) fail(`${w}x${h}: topbar buttons overflow ${JSON.stringify(badTopD.slice(0, 4))}`);
    if (w <= 1180) {
      await p.locator('#cameraBtn').click();
      await p.waitForTimeout(180);
      const ext = await p.evaluate(() => {
        const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
        const panel = document.getElementById('mobileTowerPanel');
        const cv = document.getElementById('mobileTowerCanvas');
        const p2 = document.querySelector('.p2-panel'), ped = document.querySelector('.pedestal'), main = document.querySelector('.main-panel');
        const s = window.TowerView.snapshot('mobile');
        return {
          pressed: document.getElementById('cameraBtn').getAttribute('aria-pressed'),
          panel: rect(panel), panelDisplay: getComputedStyle(panel).display,
          p2: getComputedStyle(p2).display, ped: getComputedStyle(ped).display, main: rect(main),
          canvas: [cv.width, cv.height], ready: s.initialized && s.surface === 'mobile' && s.active && s.drawCount > 0,
          scale: s.aircraft ? s.aircraft.scale : null
        };
      });
      if (ext.pressed !== 'true' || ext.panelDisplay === 'none' || ext.p2 !== 'none' || ext.ped !== 'none') fail(`${w}x${h}: camera toggle did not replace P2/pedestal: ${JSON.stringify(ext)}`);
      if (!ext.ready || ext.canvas[0] < 100 || ext.canvas[1] < 80 || ext.scale !== 1) fail(`${w}x${h}: mobile tower canvas not ready: ${JSON.stringify(ext)}`);
      const overlapMain = Math.min(ext.panel.r, ext.main.r) > Math.max(ext.panel.l, ext.main.l) + 1 && Math.min(ext.panel.b, ext.main.b) > Math.max(ext.panel.t, ext.main.t) + 1;
      if (overlapMain) fail(`${w}x${h}: external tower panel covers main instruments: ${JSON.stringify(ext)}`);
      await p.locator('#cameraBtn').click();
      await p.waitForTimeout(160);
      const restored = await p.evaluate(() => ({
        pressed: document.getElementById('cameraBtn').getAttribute('aria-pressed'),
        panel: getComputedStyle(document.getElementById('mobileTowerPanel')).display,
        p2: getComputedStyle(document.querySelector('.p2-panel')).display,
        ped: getComputedStyle(document.querySelector('.pedestal')).display
      }));
      if (restored.pressed !== 'false' || restored.panel !== 'none' || restored.p2 === 'none' || restored.ped === 'none') fail(`${w}x${h}: camera toggle off did not restore controls: ${JSON.stringify(restored)}`);
    }
    await p.locator('#shortFinalBtn').click();
    for (const id of ['landBtn', 'goAroundBtn']) {
      const reachable = await p.evaluate(id => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return el.contains(hit) && r.height >= 32 && r.bottom <= innerHeight;
      }, id);
      if (!reachable) fail(`${w}x${h} cannot reach ${id}`);
    }
    if (w <= 1180) {
      await p.locator('#drawerToggle').click();
      await p.waitForTimeout(360);
      const drawerReachable = await p.evaluate(() => {
        const el = document.getElementById('drawerClose');
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return el.contains(hit) && r.height >= 32 && r.bottom <= innerHeight;
      });
      if (!drawerReachable) fail(`${w}x${h} cannot reach checklist drawer close`);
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
  if ((await txt(p, '#baroCapt')) !== 'STD' || (await txt(p, '#pfdQnhPreselect')) !== '1003') fail('BARO keys did not preselect 1003 while STD');
  for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowUp');
  if ((await txt(p, '#baroCapt')) !== 'STD' || (await txt(p, '#pfdQnhPreselect')) !== '1008') fail('BARO keys did not preselect 1008 while STD');
  await p.locator('#baroCaptKnob').click();
  if ((await txt(p, '#baroCapt')) !== '1008') fail('BARO push did not switch to 1008 QNH');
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
  const autoLanding = await p.evaluate(() => ({
    done: Object.values(window.__trainerSnapshot().guided.done).filter(Boolean).length,
    phase: window.__trainerSnapshot().guided.phase,
    title: (document.getElementById('sideTitle')?.textContent || '').trim(),
    focus: (document.getElementById('focusCard')?.innerText || ''),
    progress: (document.getElementById('progressCount')?.textContent || '').trim()
  }));
  if (autoLanding.done !== 9) fail('guided approach did not complete 9/9: ' + JSON.stringify(autoLanding));
  if (autoLanding.phase !== 'landing' || autoLanding.title !== 'Landing checklist' || autoLanding.progress !== '0 / 4' || !/LANDING/i.test(autoLanding.focus)) {
    fail('Approach completion did not go directly to landing checklist: ' + JSON.stringify(autoLanding));
  }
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
