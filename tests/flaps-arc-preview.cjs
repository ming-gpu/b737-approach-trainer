/* Focused review test: PFD flap maneuver bugs, altitude range arc,
 * inverted speed-brake motion and live chooser altitude restrictions.
 * Run: node tests/flaps-arc-preview.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

async function waitFor(p, fn, timeout = 8000, interval = 25) {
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
  await ctx.addInitScript(() => {
    let vt = 1000;
    window.requestAnimationFrame = (cb) => setTimeout(() => { vt += 100; cb(vt); }, 1);
  });
  await ctx.route('https://eaip.lvnl.nl/**', (r) => r.abort());
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForTimeout(120);
  const txt = async (s) => ((await p.locator(s).first().textContent()) || '').replace(/\s+/g, ' ').trim();
  const snap = () => p.evaluate(() => window.__trainerSnapshot());
  const paused = () => p.locator('#pauseBtn').getAttribute('aria-pressed');

  // ---------------------------------------------------------------------
  // 1. PFD green flap maneuver-speed ticks: current + next, right of tape.
  // ---------------------------------------------------------------------
  await p.locator('#flapDetents .flap-detent[data-flap="0"]').click();
  if (!await waitFor(p, async () => (await txt('#flapGaugeValue')) === 'UP')) fail('Flaps did not reach UP');
  let bugs = await p.evaluate(() => [...document.querySelectorAll('#pfdFlapSpeeds .pfd-flap-bug')].map(e => ({
    label: e.dataset.flap, kind: e.dataset.kind, speed: Number(e.dataset.speed), y: Number(e.dataset.y),
    text: e.querySelector('text')?.textContent, x1: Number(e.querySelector('line')?.getAttribute('x1')), x2: Number(e.querySelector('line')?.getAttribute('x2'))
  })));
  if (bugs.length !== 2 || !bugs.find(b => b.kind === 'current' && b.label === 'UP' && b.speed === 211) || !bugs.find(b => b.kind === 'next' && b.label === '1' && b.speed === 191)) fail('UP flap speed bugs wrong: ' + JSON.stringify(bugs));
  if (bugs.some(b => b.x1 < 62 || b.x2 > 92)) fail('Flap bugs not right of tape/clip');
  if (!(await p.locator('#pfdFlapSpeeds').evaluate(e => !!e.closest('g[clip-path]')))) fail('Flap speed group not clipped');

  // Low random start at 180 KIAS / F5 puts current 5 and next 15 in the speed window.
  await p.evaluate(() => {
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 60; i++) {
      btn.click();
      if (!window.__trainerSnapshot().scenario.randomHigh) break;
    }
  });
  await p.waitForTimeout(60);
  bugs = await p.evaluate(() => {
    const s = window.__trainerSnapshot();
    return {
      ias: s.sim.ias,
      bugs: [...document.querySelectorAll('#pfdFlapSpeeds .pfd-flap-bug')].map(e => ({
        label: e.dataset.flap, kind: e.dataset.kind, speed: Number(e.dataset.speed), y: Number(e.dataset.y),
        text: e.querySelector('text')?.textContent
      }))
    };
  });
  const b5 = bugs.bugs.find(b => b.kind === 'current'), b15 = bugs.bugs.find(b => b.kind === 'next');
  if (!b5 || b5.label !== '5' || b5.speed !== 171 || !b15 || b15.label !== '15' || b15.speed !== 161) fail('F5 current+next bugs wrong: ' + JSON.stringify(bugs));
  if (b5 && b15) for (const b of [b5, b15]) {
    if (b.y < 36 || b.y > 262) fail('Flap bug outside speed window: ' + JSON.stringify(b));
    if (Math.abs(b.y - (138 - (b.speed - bugs.ias) * 3)) > 4) fail(`Flap bug not moving with IAS: ${JSON.stringify(b)} ias ${bugs.ias}`);
    if (b.text !== b.label) fail('Flap bug label text mismatch');
  }

  await p.locator('#pauseBtn').click();
  await p.locator('#flapDetents .flap-detent[data-flap="30"]').click();
  if (!await waitFor(p, async () => (await txt('#flapGaugeValue')) === '30')) fail('Flaps did not reach 30');
  await p.locator('#pauseBtn').click();
  if ((await p.locator('#pfdFlapSpeeds .pfd-flap-bug').count()) !== 0) fail('Landing flaps should use existing VREF, not maneuver bugs');
  if ((await p.locator('#spdBugVref').getAttribute('transform') || '').startsWith('translate(0 0)')) fail('Existing VREF bug missing at landing flaps');

  // ---------------------------------------------------------------------
  // 2. Selected-altitude arc: all closing modes, map only, zoom, ranges.
  // ---------------------------------------------------------------------
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(100);
  await p.locator('#pauseBtn').click();
  if (!(await p.locator('#ndAltArc').isVisible())) fail('Altitude arc missing in closing V/S');
  let arc = await p.evaluate(() => {
    const e = document.getElementById('ndAltArc');
    const d = e.getAttribute('d') || '';
    const m = d.match(/A ([0-9.]+) ([0-9.]+)/);
    return { d, r: m ? Number(m[1]) : NaN, stroke: e.getAttribute('stroke'), width: e.getAttribute('stroke-width'), clip: e.getAttribute('clip-path') };
  });
  if (!arc.d.startsWith('M ') || !/ A /.test(arc.d) || !(arc.r > 0) || arc.stroke !== '#50ff46' || Number(arc.width) < 2) fail('Altitude arc not smooth bright green: ' + JSON.stringify(arc));
  if (!/ndRangeClip/.test(arc.clip || '')) fail('Altitude arc not clipped to ND range');
  await p.locator('#ndAppBtn').click();
  if (await p.locator('#ndAltArc').isVisible()) fail('Altitude arc visible in APP display');
  await p.locator('#ndMapBtn').click();
  if (!(await p.locator('#ndAltArc').isVisible())) fail('Altitude arc not restored in MAP');

  // VNAV PTH in closing descent.
  await p.locator('[data-mcp="lnav"]').click();
  await p.locator('[data-mcp="vnav"]').click();
  if (!/VNAV PTH/.test(await txt('#fmaPitch'))) fail('VNAV PTH not engaged for arc test');
  if (!(await p.locator('#ndAltArc').isVisible())) fail('Altitude arc missing in VNAV PTH');

  // Zoom keeps the arc visible and inside the enlarged ND.
  await p.locator('.nd-bezel').click();
  await p.waitForTimeout(60);
  if (!(await p.locator('#displayZoom').isVisible()) || !(await p.locator('#ndAltArc').isVisible())) fail('Altitude arc not visible in zoom');
  await p.keyboard.press('Escape');

  // Close target: PageUp twice moves MCP alt above current -> diverging hiding; lower out-of-range hides.
  await p.locator('#mcpAltKnob').focus();
  await p.keyboard.press('PageUp');
  await p.keyboard.press('PageUp');
  await p.waitForTimeout(40);
  if (await p.locator('#ndAltArc').isVisible()) fail('Altitude arc visible when target passed/diverging');
  await p.keyboard.press('PageDown');
  await p.keyboard.press('PageDown');
  await p.keyboard.press('PageDown');
  await p.keyboard.press('PageDown');
  await p.waitForTimeout(40);
  if (await p.locator('#ndAltArc').isVisible()) fail('Altitude arc visible outside ND range');

  // Climb in V/S: closing above current target also shows the arc.
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(60);
  await p.locator('#pauseBtn').click();
  await p.locator('#mcpAltKnob').focus();
  await p.keyboard.press('PageUp');
  await p.keyboard.press('PageUp');
  await p.locator('#mcpVsKnob').focus();
  for (let i = 0; i < 40; i++) {
    const v = Number(await p.locator('#mcpVsKnob').getAttribute('aria-valuenow'));
    if (v >= 400) break;
    await p.keyboard.press('ArrowUp');
  }
  await p.locator('#pauseBtn').click();
  const climbed = await waitFor(p, async () => {
    const s = await snap();
    return s.sim.vs > 80 && await p.locator('#ndAltArc').isVisible();
  }, 5000, 25);
  if (!climbed) fail('Altitude arc missing during closing V/S climb');
  await p.locator('#pauseBtn').click();

  // Level random start has V/S near zero and hides the arc.
  const lvl = await p.evaluate(() => {
    const btn = document.getElementById('randomApproachBtn');
    for (let i = 0; i < 120; i++) {
      btn.click();
      const s = window.__trainerSnapshot();
      if (!s.scenario.randomHigh && Math.abs(s.sim.vs) < 50) return s;
    }
    return null;
  });
  if (!lvl) fail('Could not sample level random start for arc hide');
  else if (await p.locator('#ndAltArc').isVisible()) fail('Altitude arc visible on level segment');

  // ---------------------------------------------------------------------
  // 3. Speed brake: OFF top, ARMED middle, FLT bottom, drag/keyboard/click.
  // ---------------------------------------------------------------------
  await p.locator('#resetBtn').click();
  await p.waitForTimeout(60);
  // Reset retains current random scenario; choose default via reload for legacy OFF check.
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForTimeout(100);
  await p.locator('#pauseBtn').click();
  const rects = await p.evaluate(() => {
    const r = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 }; };
    return { off: r('sbDownLabel'), armed: r('sbArmedLabel'), flt: r('sbFltLabel'), handle: r('sbHandle') };
  });
  if (!(rects.off.top < rects.armed.top && rects.armed.top < rects.flt.top)) fail('Speed brake labels not ordered OFF/ARMED/FLT top-to-bottom: ' + JSON.stringify(rects));
  if (!(rects.handle.top < rects.armed.top)) fail('OFF handle not at top of slot: ' + JSON.stringify(rects));
  for (const id of ['sbDownLabel', 'sbArmedLabel', 'sbFltLabel']) {
    const hit = await p.evaluate((id) => { const e = document.getElementById(id), r = e.getBoundingClientRect(); const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return top === e || e.contains(top); }, id);
    if (!hit) fail('Speed brake label not hit-testable: ' + id);
  }
  // Drag OFF -> ARMED (downward).
  await p.mouse.move(rects.handle.cx, rects.handle.cy);
  await p.mouse.down();
  await p.mouse.move(rects.handle.cx, rects.armed.cy, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(50);
  let sb = await snap();
  if (sb.state.speedbrake !== 'ARMED') fail('Drag down did not reach ARMED: ' + sb.state.speedbrake);
  const rArmed = await p.locator('#sbHandle').boundingBox();
  if (!(rArmed.y > rects.handle.top + 2)) fail('Handle did not move down to ARMED');
  // Drag ARMED -> FLT.
  await p.mouse.move(rArmed.x + rArmed.width / 2, rArmed.y + rArmed.height / 2);
  await p.mouse.down();
  await p.mouse.move(rArmed.x + rArmed.width / 2, rects.flt.cy, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(50);
  sb = await snap();
  if (sb.state.speedbrake !== 'FLT') fail('Drag down did not reach FLIGHT DETENT: ' + sb.state.speedbrake);
  const rFlt = await p.locator('#sbHandle').boundingBox();
  if (!(rFlt.y > rArmed.y + 2)) fail('Handle did not move down to FLT');

  // Keyboard: ArrowUp toward OFF, ArrowDown toward FLT.
  await p.locator('#sbHandle').focus();
  await p.keyboard.press('ArrowUp');
  if ((await snap()).state.speedbrake !== 'ARMED') fail('ArrowUp did not move FLT -> ARMED');
  await p.keyboard.press('ArrowUp');
  if ((await snap()).state.speedbrake !== 'OFF') fail('ArrowUp did not move ARMED -> OFF');
  await p.keyboard.press('ArrowDown');
  if ((await snap()).state.speedbrake !== 'ARMED') fail('ArrowDown did not move OFF -> ARMED');
  await p.keyboard.press('ArrowDown');
  if ((await snap()).state.speedbrake !== 'FLT') fail('ArrowDown did not move ARMED -> FLT');

  // Click label and handle toggle.
  await p.locator('#sbDownLabel').click();
  if ((await snap()).state.speedbrake !== 'OFF') fail('OFF label click failed');
  await p.locator('#sbHandle').click();
  if ((await snap()).state.speedbrake !== 'ARMED') fail('Handle click did not toggle OFF -> ARMED');
  await p.locator('#sbHandle').click();
  if ((await snap()).state.speedbrake !== 'OFF') fail('Handle click did not toggle ARMED -> OFF');
  await p.locator('#sbFltLabel').click();
  if ((await snap()).state.speedbrake !== 'FLT') fail('FLIGHT DETENT label click failed');

  const dep = await p.evaluate(() => {
    const host = document.querySelector('.sb-section');
    const mk = (pos) => { const e = document.createElement('div'); e.className = 'sb-handle'; e.dataset.pos = pos; host.appendChild(e); const t = parseFloat(getComputedStyle(e).top); e.remove(); return t; };
    return { flt: mk('flt'), deployed: mk('deployed') };
  });
  if (!(dep.deployed > dep.flt)) fail('DEPLOYED position not below FLIGHT DETENT: ' + JSON.stringify(dep));

  // ---------------------------------------------------------------------
  // 4. EHOJI entries removed; counts 42 manual / 38 random; missed text kept.
  // ---------------------------------------------------------------------
  const catalog = await p.evaluate(() => {
    const api = window.EHEHApproaches;
    const variants = ['ILSX', 'LOCX', 'ILSY', 'LOCY', 'RNP', 'LNAV'];
    let all = 0, random = 0, ehoji = [];
    for (const r of ['03', '21']) {
      for (const v of variants) {
        const ts = api.transitionsFor(r, v);
        all += ts.length;
        random += api.validRandomEntries(r, v).length;
        for (const t of ts) if (/EHOJI/i.test(t.id + ' ' + t.name)) ehoji.push(`${r}/${v}/${t.id}`);
        for (const t of api.validRandomEntries(r, v)) if (/^VECTORS/i.test(t.id)) ehoji.push('vector-random');
      }
    }
    return { all, random, ehoji };
  });
  if (catalog.all !== 42) fail('Manual combo count not 42: ' + catalog.all);
  if (catalog.random !== 38) fail('Random combo count not 38: ' + catalog.random);
  if (catalog.ehoji.length) fail('EHOJI entries remain: ' + catalog.ehoji.join(','));
  const missedSample = await p.evaluate(() => window.EHEHApproaches.buildScenario({ runway: '21', variant: 'ILSX', transition: 'IPTAS2F' }).missed);
  if (!/EHOJI hold/.test(missedSample)) fail('Missed approach EHOJI text lost');

  // ---------------------------------------------------------------------
  // 5. Live chooser route/altitude restrictions, vectors and short final.
  // ---------------------------------------------------------------------
  await p.locator('#approachBtn').click();
  await p.waitForTimeout(60);
  let legs = await p.evaluate(() => {
    const dlg = document.getElementById('approachDialog');
    const rows = [...document.querySelectorAll('#approachLegs tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
    return { rows, scrollH: dlg.scrollHeight, clientH: dlg.clientHeight };
  });
  const rowOf = (rows, name) => rows.find(r => r[0] === name) || [];
  if (rowOf(legs.rows, 'IPTAS')[3] !== '≥ FL070' || rowOf(legs.rows, 'EH582')[3] !== '≥ FL060') fail('FL altitude floors missing in preview: ' + JSON.stringify(legs.rows));
  if (rowOf(legs.rows, 'EH594')[3] !== '—' || rowOf(legs.rows, 'BESTI')[3] !== '≥ 4000 ft') fail('No-restriction/published floor wrong: ' + JSON.stringify(legs.rows));
  if (rowOf(legs.rows, 'EH567')[4] !== 'FAF' || rowOf(legs.rows, 'EH584')[4] !== 'Step (DME 4.0)' || rowOf(legs.rows, 'RWY21')[4] !== 'THR / MAPt') fail('FAF/step/threshold labels wrong: ' + JSON.stringify(legs.rows));
  if (legs.scrollH > legs.clientH + 2) fail(`Desktop chooser needs scrolling ${legs.scrollH}>${legs.clientH}`);

  await p.selectOption('#selRunway', '03');
  await p.selectOption('#selVariant', 'LOCX');
  await p.selectOption('#selTransition', 'IPTAS2D');
  await p.waitForTimeout(30);
  legs = await p.evaluate(() => [...document.querySelectorAll('#approachLegs tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim())));
  if (rowOf(legs, 'EH582')[3] !== '≥ FL060' || rowOf(legs, 'EH595')[3] !== '≥ 4000 ft' || rowOf(legs, 'RUSAL')[3] !== '—' || rowOf(legs, 'ERSUL')[3] !== '≥ 2000 ft') fail('Preview did not update on runway/variant/transition: ' + JSON.stringify(legs));
  if (rowOf(legs, 'EH573')[4] !== 'FAF' || rowOf(legs, 'EH583')[4] !== 'Step (DME 4.0)') fail('RWY03 FAF/step labels wrong');
  await p.selectOption('#selStart', 'short');
  await p.waitForTimeout(20);
  if (!/Short final start 2 NM/.test(await txt('#approachLegs .legs-start'))) fail('Preview did not update for short final');
  if (!/no published restriction/.test(await txt('#approachLegs .legs-legend'))) fail('Preview legend missing');

  await p.selectOption('#selRunway', '21');
  await p.selectOption('#selVariant', 'ILSY');
  await p.selectOption('#selTransition', 'VECTORS-21Y');
  await p.waitForTimeout(30);
  legs = await p.evaluate(() => [...document.querySelectorAll('#approachLegs tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim())));
  const vec = rowOf(legs, 'VECTORS');
  if (vec[3] !== '—' || !/Vectors \(sim\)/.test(vec[4])) fail('Vector leg shown as published restriction: ' + JSON.stringify(vec));
  const opts = await p.locator('#selTransition option').allTextContents();
  if (opts.some(s => /EHOJI/i.test(s))) fail('EHOJI still offered in chooser');
  if (await p.locator('#weatherPreview').isVisible() === false || await p.locator('#selStart').isVisible() === false) fail('Weather/start inaccessible in chooser');

  if (errors.length) {
    console.error(errors.slice(0, 25).join('\n'));
    await browser.close();
    process.exit(1);
  }
  console.log('flap/arc/speedbrake/preview smoke ok');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
