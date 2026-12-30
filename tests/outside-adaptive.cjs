/* Regression for adaptive desktop windshield height using spare stage height.
 * Run: node tests/outside-adaptive.cjs
 */
let chromium;
try { ({ chromium } = require('playwright')); }
catch (err) { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.env.URL || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  const errors = [];
  const fail = (m) => errors.push('ASSERT: ' + m);
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push('console: ' + m.text()); });
    p.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await p.goto(URL, { waitUntil: 'networkidle' });
    await p.waitForTimeout(150);

    const metrics = () => p.evaluate(() => {
      const c = document.getElementById('cockpit');
      const canvas = document.getElementById('outsideCanvas');
      const outside = document.querySelector('.outside').getBoundingClientRect();
      const glareshield = document.querySelector('.glareshield').getBoundingClientRect();
      const pedestal = document.querySelector('.pedestal').getBoundingClientRect();
      const caption = document.querySelector('.stage-caption').getBoundingClientRect();
      const cockpit = c.getBoundingClientRect();
      const style = getComputedStyle(c);
      const extra = parseFloat(style.getPropertyValue('--outside-extra')) || 0;
      const scale = new DOMMatrixReadOnly(style.transform).a || 1;
      return {
        extra, scale,
        canvas: [canvas.width, canvas.height],
        outsideRatio: outside.width / outside.height,
        canvasRatio: canvas.width / canvas.height,
        band: (glareshield.top - cockpit.top) / scale,
        cockpitBottom: cockpit.bottom,
        pedestalBottom: pedestal.bottom,
        captionTop: caption.top
      };
    });

    const wide = await metrics();
    console.log('1440x900:', JSON.stringify(wide));
    if (!(wide.extra > 0)) fail('No adaptive outside growth on width-limited desktop');
    if (wide.canvas[0] !== 1320 || wide.canvas[1] !== 840 + wide.extra) fail('Canvas did not grow with outside height: ' + wide.canvas + ' extra ' + wide.extra);
    if (wide.band < 110) fail('Visible windshield band did not grow: ' + wide.band);
    if (Math.abs(wide.outsideRatio - wide.canvasRatio) > 0.002) fail('Outside canvas stretched instead of matching adaptive height');
    if (wide.pedestalBottom > wide.captionTop + 0.5) fail('Pedestal intrudes into caption after adaptive growth');
    if (wide.cockpitBottom > wide.captionTop + 0.5) fail('Cockpit intrudes into caption after adaptive growth');

    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.waitForTimeout(180);
    const tall = await metrics();
    console.log('1920x1080:', JSON.stringify(tall));
    if (tall.extra !== 0 || tall.canvas[1] !== 840) fail('Height-limited desktop should keep base 840 canvas: ' + JSON.stringify(tall));
    if (Math.abs(tall.outsideRatio - tall.canvasRatio) > 0.002) fail('Base desktop outside canvas aspect mismatch');

    await p.setViewportSize({ width: 1440, height: 900 });
    await p.waitForTimeout(180);
    const restored = await metrics();
    if (restored.extra !== wide.extra || restored.canvas[1] !== wide.canvas[1]) fail('Desktop adaptive height did not restore after resize: ' + JSON.stringify(restored));

    await p.setViewportSize({ width: 430, height: 932 });
    await p.waitForTimeout(220);
    const mobile = await metrics();
    console.log('mobile:', JSON.stringify(mobile));
    if (mobile.canvas[0] !== 480 || mobile.canvas[1] !== 132 || mobile.extra !== 0) fail('Mobile outside view changed: ' + JSON.stringify(mobile));
    await ctx.close();
  } catch (err) {
    fail('exception: ' + (err && err.stack || err));
  }
  console.log('errors:', errors);
  await browser.close();
  if (errors.length) process.exit(1);
})();
