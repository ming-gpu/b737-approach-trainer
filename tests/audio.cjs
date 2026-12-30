/* Run with node tests/audio.cjs. Set URL to check an already served build. */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

// Observe actual samples reaching the speakers, even in headless Chromium.
function monitor() {
  const meter = window.meter = { analysers: [], media: new Set(), fetched: new Set(), decoded: 0, loops: 0, effects: 0 };
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url;
    if (url && /\.(?:mp3|wav)(?:$|[?#])/i.test(url)) {
      try { meter.fetched.add(new URL(url, location.href).pathname); } catch (err) {}
    }
    return origFetch.call(window, input, init);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    if (this.loop) meter.loops++;
    else meter.effects++;
    return start.apply(this, args);
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...args) {
    if (dest === this.context.destination) {
      const analyser = this.context.createAnalyser();
      connect.call(this, analyser);
      meter.analysers.push(analyser);
    }
    return connect.call(this, dest, ...args);
  };
  const decode = AudioContext.prototype.decodeAudioData;
  AudioContext.prototype.decodeAudioData = function (...args) {
    const result = decode.apply(this, args);
    result.then(() => meter.decoded++, () => {});
    return result;
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    meter.media.add(this);
    return play.call(this);
  };
  meter.level = () => {
    const data = new Float32Array(2048);
    let sum = 0, peak = 0;
    for (const analyser of meter.analysers) {
      analyser.getFloatTimeDomainData(data);
      for (const v of data) {
        sum += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
    }
    return { rms: Math.sqrt(sum / data.length), peak };
  };
  meter.playing = () => [...meter.media].filter(a => a.loop && !a.paused && a.volume > 0.005 && a.currentTime > 0);
}

async function check(browser, url, local) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.addInitScript(monitor);
  if (!local && !process.env.URL) {
    // Serve the same local build with a normal HTTP origin, without a network dependency.
    await page.route('http://trainer.test/**', route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      return route.fulfill({ path: path.join(__dirname, '..', file) });
    });
  }
  await page.goto(url);
  assert.equal(await page.evaluate(() => meter.playing().length + meter.loops), 0);
  await page.locator('#shortFinalBtn').click();
  const audible = local ? () => meter.playing().length >= 3 : () => meter.level().rms > 0.001;
  const quiet = local ? () => !meter.playing().length : () => meter.level().peak < 0.0001;
  const wait = fn => page.waitForFunction(fn, null, { timeout: 12000 });
  await wait(audible);
  if (!local) {
    // Every audio asset the app actually fetched must decode, without hard-coding
    // the manifest size as callout samples are added or removed.
    await wait(() => meter.fetched.size > 0 && meter.decoded >= meter.fetched.size);
    const loaded = await page.evaluate(() => ({ fetched: meter.fetched.size, decoded: meter.decoded }));
    assert.ok(loaded.fetched >= 19, 'audio manifest did not load');
    assert.equal(loaded.decoded, loaded.fetched, 'not all audio assets decoded');
    const levels = await page.evaluate(async () => {
      const samples = [];
      for (let i = 0; i < 50; i++) {
        samples.push(meter.level());
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      return { minRms: Math.min(...samples.map(s => s.rms)), peak: Math.max(...samples.map(s => s.peak)) };
    });
    console.log('Cockpit mix', levels);
    assert.ok(levels.minRms > 0.001 && levels.peak < 0.99);
    const burst = await page.evaluate(() => {
      const before = meter.effects;
      const knob = document.getElementById('baroCaptKnob');
      for (let i = 0; i < 20; i++) {
        knob.dispatchEvent(new WheelEvent('wheel', { deltaY: i % 2 ? 1 : -1 }));
      }
      return meter.effects - before;
    });
    assert.ok(burst > 0 && burst < 20, 'Rapid knob events should coalesce');
    await page.evaluate(() => meter.analysers[0].context.suspend());
    await page.keyboard.press('Shift');
    await wait(() => meter.analysers[0].context.state === 'running');
  }
  if (local) {
    await page.evaluate(() => {
      meter.interrupted = meter.playing()[0];
      meter.interrupted.pause();
    });
    await page.keyboard.press('Shift');
    await wait(() => !meter.interrupted.paused);
  }
  for (const button of ['#soundBtn', '#pauseBtn', '#soundBtn']) {
    await page.locator(button).click();
    await wait(quiet);
    await page.locator(button).click();
    await wait(audible);
  }
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(local ? quiet : () => meter.analysers[0].context.state === 'suspended' || meter.level().peak < 0.0001);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(audible);
  if (!local) {
    await wait(() => meter.analysers[0].context.state === 'running');
    assert.equal(await page.evaluate(() => meter.loops), 7, 'Each continuous layer starts once');
  }
  assert.deepEqual(errors, []);
  console.log(local ? 'Local files' : 'Web Audio', 'passed');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  try {
    await check(browser, process.env.URL || 'http://trainer.test/index.html', false);
    if (!process.env.URL) await check(browser, pathToFileURL(path.join(__dirname, '..', 'index.html')).href, true);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
