/* MCP layout polish, narrower overhead pods and keypad-tuned COM radio.
 * Run: node tests/cockpit-polish.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('node:os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const text = async (p, sel) => ((await p.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  try {
    // COM keypad tuning, standby/active transfer, validation, keyboard entry and reset.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await p.goto(URL + (URL.includes('?') ? '&' : '?') + 'legacy=1', { waitUntil: 'networkidle' });
      await p.waitForTimeout(120);
      assert.equal(await text(p, '#comActive'), '125.750');
      assert.equal(await text(p, '#comStandby'), '124.530');
      assert.equal(await p.locator('#comKnob').count(), 0, 'COM must not use a tuning knob');

      await p.locator('#comTune').click();
      assert.equal(await p.locator('#comDialog').evaluate(d => d.open), true);
      for (const d of '12603') await p.locator(`[data-com-key="${d}"]`).click();
      assert.equal(await text(p, '#comEntryDisplay'), '126.030', '5-digit entry must format as 126.030');
      assert.equal(await p.locator('#comEntryStore').isDisabled(), false);
      await p.locator('#comEntryStore').click();
      assert.equal(await p.locator('#comDialog').evaluate(d => d.open), false);
      assert.equal(await text(p, '#comStandby'), '126.030');
      assert.equal(await text(p, '#comActive'), '125.750');
      await p.locator('#comXfer').click();
      assert.equal(await text(p, '#comActive'), '126.030');
      assert.equal(await text(p, '#comStandby'), '125.750');
      assert.equal((await p.evaluate(() => window.__trainerSnapshot().state.com.active)), '126.030');

      // Clicking the active display targets ACTIVE entry; keyboard digits and Enter work.
      await p.locator('#comActive').click();
      assert.equal(await text(p, '#comEntryTarget'), 'ACTIVE');
      await p.keyboard.type('12193');
      assert.equal(await text(p, '#comEntryDisplay'), '121.930');
      await p.keyboard.press('Enter');
      assert.equal(await text(p, '#comActive'), '121.930');

      // Out-of-range and incomplete entries are rejected; no accidental state change.
      await p.locator('#comStandby').click();
      for (const d of '99999') await p.locator(`[data-com-key="${d}"]`).click();
      assert.equal(await p.locator('#comEntryStore').isDisabled(), true);
      assert.equal(await text(p, '#comEntryDisplay'), '999.990');
      assert.match(await text(p, '#comEntryHint'), /Out of range/);
      await p.locator('[data-com-key="clear"]').click();
      assert.equal(await p.locator('#comEntryStore').isDisabled(), true);
      await p.locator('#comDialog .dialog-close').click();

      await p.locator('#resetBtn').click();
      await p.waitForTimeout(120);
      assert.equal(await text(p, '#comActive'), '125.750');
      assert.equal(await text(p, '#comStandby'), '124.530');
      assert.deepEqual(errors, []);
      await ctx.close();
    }

    // Layout checks across desktop, tablet, phone and short landscape.
    const viewports = [
      { name: 'desktop', width: 1440, height: 900, mobile: false, lightsMax: 242, startMax: 302, intvMinH: 30 },
      { name: 'laptop', width: 1280, height: 800, mobile: false, lightsMax: 205, startMax: 258, intvMinH: 25 },
      { name: 'tablet', width: 768, height: 1024, mobile: true, lightsMax: 190, startMax: 190, intvMinH: 16 },
      { name: 'phone', width: 390, height: 844, mobile: true, lightsMax: 112, startMax: 112, intvMinH: 15 },
      { name: 'small', width: 375, height: 667, mobile: true, lightsMax: 112, startMax: 112, intvMinH: 12 },
      { name: 'landscape', width: 844, height: 390, mobile: true, lightsMax: 145, startMax: 145, intvMinH: 10 }
    ];
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(`${vp.name}: ${e.message}`));
      p.on('console', m => { if (m.type() === 'error') errors.push(`${vp.name} console: ${m.text()}`); });
      await p.goto(URL + (URL.includes('?') ? '&' : '?') + 'legacy=1', { waitUntil: 'networkidle' });
      await p.waitForTimeout(180);
      const layout = await p.evaluate(() => {
        const mcp = document.getElementById('mcpPanel');
        const cols = [...mcp.querySelectorAll(':scope > .mcp-col')];
        const mcpIssues = [];
        for (const col of cols) {
          const cr = col.getBoundingClientRect();
          if (col.scrollWidth > col.clientWidth + 1) mcpIssues.push('column scrollWidth');
          for (const child of col.children) {
            const r = child.getBoundingClientRect();
            if (r.left < cr.left - 1 || r.right > cr.right + 1 || r.top < cr.top - 1 || r.bottom > cr.bottom + 1) {
              mcpIssues.push(child.className + ' outside column');
            }
          }
        }
        const intvs = [...mcp.querySelectorAll('.mcp-intv-btn')].map(el => {
          const r = el.getBoundingClientRect();
          return { w: r.width, h: r.height, font: parseFloat(getComputedStyle(el).fontSize) };
        });
        const pods = [...document.querySelectorAll('.overhead .ov-panel')].map(el => {
          const r = el.getBoundingClientRect();
          return { cls: el.className, w: r.width };
        });
        const com = document.getElementById('comPanel');
        const comHit = [...com.querySelectorAll('button')].every(el => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return false;
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return hit && (hit === el || el.contains(hit));
        });
        const outside = document.querySelector('.outside').getBoundingClientRect();
        const podsInside = [...document.querySelectorAll('.overhead .ov-panel')].every(el => {
          const r = el.getBoundingClientRect();
          return r.left >= outside.left - 1 && r.right <= outside.right + 1 && r.top >= outside.top - 1 && r.bottom <= outside.bottom + 1;
        });
        return {
          mcpIssues, intvs, pods, comHit, podsInside, mcpOverflow: mcp.scrollWidth - mcp.clientWidth,
          docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight
        };
      });
      assert.deepEqual(layout.mcpIssues, [], `${vp.name}: MCP layout issues ${JSON.stringify(layout.mcpIssues)}`);
      assert.ok(layout.mcpOverflow <= 1, `${vp.name}: MCP overflows horizontally`);
      assert.ok(layout.intvs.length === 2, `${vp.name}: expected SPD INTV and ALT INTV buttons`);
      for (const intv of layout.intvs) {
        assert.ok(intv.h >= vp.intvMinH, `${vp.name}: INTV button too short (${intv.h.toFixed(1)}px)`);
      }
      assert.ok(layout.pods.length === 2 && layout.podsInside, `${vp.name}: overhead pods not inside outside view`);
      assert.ok(layout.pods[0].w <= vp.lightsMax, `${vp.name}: landing-light pod still too wide (${layout.pods[0].w.toFixed(1)}px)`);
      assert.ok(layout.pods[1].w <= vp.startMax, `${vp.name}: engine-start pod still too wide (${layout.pods[1].w.toFixed(1)}px)`);
      assert.equal(layout.comHit, true, `${vp.name}: COM panel control is covered`);
      assert.equal(layout.docW, vp.width, `${vp.name}: page scrolls horizontally`);
      assert.equal(layout.docH, vp.height, `${vp.name}: page scrolls vertically`);
      assert.deepEqual(errors, []);

      if (vp.name === 'phone') {
        await p.locator('#comTune').click();
        const box = await p.locator('#comDialog').boundingBox();
        assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1, 'phone COM keypad dialog clipped');
        const keys = await p.locator('#comNumpad button').evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }));
        assert.ok(keys.every(k => k.w >= 40 && k.h >= 40), 'phone COM keypad keys too small');
        await p.locator('#comDialog .dialog-close').click();
      }
      await ctx.close();
    }
    console.log('MCP layout, overhead pods and COM keypad passed');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
