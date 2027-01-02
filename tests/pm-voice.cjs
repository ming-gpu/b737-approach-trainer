// Offline PM voice bank: manifest assets decode over HTTP, callout changes play
// the mapped pre-rendered clip, priority pre-emption/queueing stops and restarts
// voices, Mode 6 keeps its own audio, and no cloud TTS endpoint is requested.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const base = process.env.URL || pathToFileURL(path.join(root, 'index.html')).href;
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const pmDir = path.join(root, 'assets', 'sounds', 'pm');
const pmFiles = fs.readdirSync(pmDir).filter((f) => f.endsWith('.mp3')).sort();
assert.ok(pmFiles.length >= 33, 'PM voice bank incomplete');
for (const f of pmFiles) assert.ok(fs.statSync(path.join(pmDir, f)).size > 500, 'PM clip too small: ' + f);

function fnv(u8) {
  let h = 0x811c9dc5;
  for (let i = 0; i < u8.length; i++) {
    h ^= u8[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}
const pmHash = {};
for (const f of pmFiles) pmHash[fnv(fs.readFileSync(path.join(pmDir, f)))] = 'pm/' + f;

const harness = `
  window.__pv = {
    flow() { return pmChecklistCallout('flow:landing:gear', 'LANDING GEAR · DOWN — set.', 'flow'); },
    warn() { return pmWarningCallout('ap-disconnect', 'Autopilot disconnected — CAT I manual landing, assist active.', 'ap-disconnect', { audio: 'ap-disconnect-cat1' }); },
    mode6() { return pmCallouts.emitMode6('altitude500'); },
    advance(sec) { sim.t += Number(sec) || 0; pmCallouts.tick(); },
    resetCalls() { pmCallouts.reset('test'); },
    snap() { return window.__trainerSnapshot(); }
  };
`;
const injected = source.replace('  init();', () => `${harness}\n  init();`);
assert.notEqual(injected, source, 'test harness injection failed');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(({ pmHash }) => {
    window.requestAnimationFrame = () => 0;
    function fnv(u8) {
      let h = 0x811c9dc5;
      for (let i = 0; i < u8.length; i++) {
        h ^= u8[i];
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16);
    }
    const meter = window.__meter = { decodedPm: [], started: [], stopped: [], fetched: [] };
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input && input.url;
      if (url) {
        try {
          const p = new URL(url, location.href);
          meter.fetched.push(p.href);
        } catch (err) {}
      }
      return origFetch.call(window, input, init);
    };
    const bufferNames = new WeakMap();
    const AC = window.AudioContext || window.webkitAudioContext;
    const origDecode = AC.prototype.decodeAudioData;
    AC.prototype.decodeAudioData = function (data, ...args) {
      let name = '';
      try { name = pmHash[fnv(new Uint8Array(data))] || ''; } catch (err) {}
      const result = origDecode.call(this, data, ...args);
      return result.then((buf) => {
        if (name) {
          bufferNames.set(buf, name);
          meter.decodedPm.push(name);
        }
        return buf;
      });
    };
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!this.loop) {
        const name = bufferNames.get(this.buffer) || '';
        if (name.startsWith('pm/')) {
          this.__pmName = name;
          const textEl = document.getElementById('pmCalloutText');
          meter.started.push({ name, duration: this.buffer.duration, text: textEl ? textEl.textContent : '' });
        }
      }
      return origStart.apply(this, args);
    };
    const origStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args) {
      if (this.__pmName) meter.stopped.push(this.__pmName);
      return origStop.apply(this, args);
    };
  }, { pmHash });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  await page.route('http://trainer.test/**', (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.route('**/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: injected }));
  try {
    await page.goto(base.startsWith('file:') ? 'http://trainer.test/index.html' : base, { waitUntil: 'load' });
    // Real user gesture starts the audio context and decodes the whole bank.
    await page.locator('#shortFinalBtn').click();
    await page.waitForFunction((n) => window.__meter.decodedPm.length >= n, pmFiles.length);
    const decoded = await page.evaluate(() => [...new Set(window.__meter.decodedPm)].sort());
    assert.deepEqual(decoded, pmFiles.map((f) => 'pm/' + f), 'not every PM clip decoded');

    // Flow callout maps to its offline clip and appears as text.
    assert.equal(await page.evaluate(() => window.__pv.flow()), true);
    await page.waitForFunction(() => window.__meter.started.some((e) => e.name === 'pm/gear-down.mp3'));
    let meter = await page.evaluate(() => window.__meter);
    assert.equal(meter.started.at(-1).name, 'pm/gear-down.mp3');
    assert.ok(meter.started.at(-1).duration > 0.5);
    assert.match(meter.started.at(-1).text, /LANDING GEAR/, 'PM voice started before callout text appeared');
    let s = await page.evaluate(() => window.__pv.snap());
    assert.equal(s.callouts.active.name, 'flow:landing:gear');
    assert.equal(s.callouts.active.audio, 'gear-down');

    // Higher priority warning pre-empts and replaces the PM voice.
    assert.equal(await page.evaluate(() => window.__pv.warn()), true);
    await page.waitForFunction(() => window.__meter.started.some((e) => e.name === 'pm/ap-disconnect-cat1.mp3'));
    meter = await page.evaluate(() => window.__meter);
    assert.equal(meter.started.at(-1).name, 'pm/ap-disconnect-cat1.mp3');
    assert.ok(meter.stopped.includes('pm/gear-down.mp3'), 'pre-empted PM clip did not stop');
    s = await page.evaluate(() => window.__pv.snap());
    assert.equal(s.callouts.active.name, 'ap-disconnect');
    assert.equal(s.callouts.active.audio, 'ap-disconnect-cat1');

    // Mode 6 text mirrors without starting a second PM voice or changing its audio.
    const beforeMode6 = meter.started.length;
    assert.equal(await page.evaluate(() => window.__pv.mode6()), true);
    meter = await page.evaluate(() => window.__meter);
    assert.equal(meter.started.length, beforeMode6, 'Mode 6 started a PM voice clip');

    // After the warning expires, the queued flow callout resumes with its voice.
    await page.evaluate(() => window.__pv.advance(6));
    await page.waitForFunction(() => window.__meter.started.filter((e) => e.name === 'pm/gear-down.mp3').length >= 2);
    s = await page.evaluate(() => window.__pv.snap());
    assert.equal(s.callouts.active.name, 'flow:landing:gear');
    assert.equal(s.callouts.active.audio, 'gear-down');
    assert.equal((await page.evaluate(() => window.__meter.started.length)), 3, 'flow audio did not restart after wait');

    // Routine Mode 6 text follows the flow text but plays no extra PM clip.
    await page.evaluate(() => window.__pv.advance(5));
    s = await page.evaluate(() => window.__pv.snap());
    assert.equal(s.callouts.active.name, 'mode6:altitude500');
    assert.equal(s.callouts.active.audio, null);
    meter = await page.evaluate(() => window.__meter);
    assert.equal(meter.started.length, 3, 'Mode 6 queued audio played unexpectedly');

    // Reset stops the active PM clip and clears the event history.
    await page.evaluate(() => window.__pv.resetCalls());
    s = await page.evaluate(() => window.__pv.snap());
    assert.equal(s.callouts.active, null);
    assert.equal(s.callouts.events.length, 0);
    const stoppedAfterReset = await page.evaluate(() => window.__meter.stopped.slice());
    assert.ok(stoppedAfterReset.length > 0, 'reset did not stop any active PM audio');

    // All audio requests stay local to the offline asset tree.
    const external = requests.filter((u) => !u.startsWith('http://trainer.test/'));
    assert.deepEqual(external, [], 'non-local request made: ' + external.join(', '));
    const ttsRequests = requests.filter((u) => /generativelanguage|texttospeech|googleapis/i.test(u));
    assert.deepEqual(ttsRequests, [], 'runtime cloud TTS request made');

    // Offline file:// playback uses the HTML audio fallback and still speaks.
    const lctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await lctx.addInitScript(() => {
      window.requestAnimationFrame = () => 0;
      window.__mediaPlayed = [];
      const origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        try {
          const file = decodeURIComponent(new URL(this.src, location.href).pathname.split('/').pop());
          if (file) window.__mediaPlayed.push(file);
        } catch (err) {}
        return origPlay.apply(this, arguments);
      };
    });
    const lp = await lctx.newPage();
    const localErrors = [];
    lp.on('pageerror', (e) => localErrors.push(e.message));
    lp.on('console', (m) => { if (m.type() === 'error') localErrors.push(m.text()); });
    await lp.goto(pathToFileURL(path.join(root, 'index.html')).href + '?legacy=1', { waitUntil: 'load' });
    await lp.locator('#shortFinalBtn').click();
    await lp.evaluate(() => document.querySelector('[data-mcp="cmdA"]').click());
    await lp.waitForFunction(() => window.__mediaPlayed.includes('ap-disconnect-cat1.mp3'));
    const localSnap = await lp.evaluate(() => window.__trainerSnapshot());
    assert.match(localSnap.callouts.active.text, /CAT I manual landing/);
    assert.equal(localSnap.callouts.active.audio, 'ap-disconnect-cat1');
    assert.deepEqual(localErrors, []);
    await lctx.close();

    assert.deepEqual(errors, []);
    console.log('Offline PM voice manifest, mapping, pre-emption, queue resume, Mode 6 separation, file:// fallback and local-only requests passed');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
