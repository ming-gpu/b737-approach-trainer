// Top-bar hit-target resilience and background simulation continuity.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('node:os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

(async () => {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    await page.click('#shortFinalBtn');
    if ((await page.getAttribute('#pauseBtn', 'aria-pressed')) === 'true') await page.click('#pauseBtn');

    const muted = () => page.evaluate(() => document.getElementById('soundBtn').classList.contains('muted'));
    assert.equal(await muted(), false);
    const soundRect = await page.locator('#soundBtn').boundingBox();
    const soundX = soundRect.x + soundRect.width / 2;

    // Simulate an invisible overlay covering the upper part of the top bar.
    await page.evaluate(() => {
      const overlay = document.createElement('div');
      overlay.id = 'testTopOverlay';
      Object.assign(overlay.style, {
        position: 'fixed', left: '0', top: '0', width: '100vw', height: '34px',
        zIndex: '9999', background: 'transparent'
      });
      document.body.appendChild(overlay);
    });
    await page.mouse.click(soundX, soundRect.y + 10);
    await page.waitForTimeout(60);
    assert.equal(await muted(), true, 'top-bar click under overlay did not toggle sound');
    await page.mouse.click(soundX, soundRect.y + soundRect.height - 3);
    await page.waitForTimeout(60);
    assert.equal(await muted(), false, 'top-bar click on bottom edge did not toggle sound');
    await page.evaluate(() => document.getElementById('testTopOverlay')?.remove());

    const fullscreen = await page.evaluate(async () => {
      try { await document.documentElement.requestFullscreen(); } catch (err) {}
      return !!document.fullscreenElement && matchMedia('(display-mode: fullscreen)').matches;
    });
    if (fullscreen) {
      const fsRect = await page.locator('#soundBtn').boundingBox();
      assert.ok(fsRect.y >= 34, `full-screen top-bar safe offset missing: ${fsRect.y}`);
      await page.mouse.click(fsRect.x + fsRect.width / 2, fsRect.y + fsRect.height / 2);
      await page.waitForTimeout(60);
      assert.equal(await muted(), true, 'full-screen top-bar button not clickable');
      await page.evaluate(() => document.exitFullscreen?.());
      await page.waitForTimeout(80);
    }

    // Stop requestAnimationFrame and blur the window: the sim must keep advancing.
    await page.evaluate(() => {
      window.__savedRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = () => 0;
    });
    await page.waitForTimeout(120);
    const beforeBlur = await page.evaluate(() => window.__trainerSnapshot().sim.t);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForTimeout(800);
    const afterBlur = await page.evaluate(() => window.__trainerSnapshot().sim.t);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const advanced = afterBlur - beforeBlur;
    assert.ok(advanced > 0.45, `sim paused without focus: advanced ${advanced.toFixed(2)}s`);
    assert.ok(advanced < 1.8, `sim advanced too fast in background: ${advanced.toFixed(2)}s`);

    assert.deepEqual(errors, []);
    console.log('top-bar click fallback and unfocused simulation continuity passed');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
