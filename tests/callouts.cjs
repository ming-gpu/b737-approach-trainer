/* Mode 6 radio altitude, DH/MDA callout and playback regression.
 * Run with: node tests/callouts.cjs
 * Set URL to test an already served build; CHROMIUM_PATH to choose the browser.
 * Uses the real app in Chromium with a test-side rAF clock and audio metering;
 * no test hooks are added to production code.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('node:os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

const ALT_NAMES = ['2500', '1000', '500', '400', '300', '200', '100', '50', '40', '30', '20', '10'];
const ALT_FILE = (n) => `altitude-${n}.mp3`;
const SHORT_FILES = ALT_NAMES.filter((n) => n !== '2500' && n !== '1000').map(ALT_FILE);
const RADIO_FILES = new Set([...ALT_NAMES.map(ALT_FILE), 'approaching-minimums.mp3', 'minimums.mp3']);

function fnv(u8) {
  let h = 0x811c9dc5;
  for (let i = 0; i < u8.length; i++) {
    h ^= u8[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

const soundsDir = path.join(__dirname, '..', 'assets', 'sounds');
const hashMap = {};
for (const file of fs.readdirSync(soundsDir)) {
  if (!/\.(?:mp3|wav)$/i.test(file)) continue;
  hashMap[fnv(fs.readFileSync(path.join(soundsDir, file)))] = file;
}

async function setupPage(browser, url, local) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(({ hashMap, radioNames }) => {
    function fnv(u8) {
      let h = 0x811c9dc5;
      for (let i = 0; i < u8.length; i++) {
        h ^= u8[i];
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(16);
    }
    const RADIO = new Set(radioNames);
    let raf = [];
    let vt = 1000;
    window.requestAnimationFrame = (cb) => { raf.push(cb); return raf.length; };
    window.cancelAnimationFrame = () => {};
    window.__step = (ms = 100) => {
      const q = raf;
      raf = [];
      vt += ms;
      for (const cb of q) cb(vt);
    };
    const meter = window.meter = {
      decodedNames: [], fetched: new Set(), fetchedCount: 0, decodedCount: 0,
      radioStarts: [], radioStops: [], activeRadio: 0, maxConcurrent: 0
    };
    const active = new Set();
    function updateActive(delta) {
      meter.activeRadio = active.size;
      meter.maxConcurrent = Math.max(meter.maxConcurrent, active.size);
    }
    function snapT() {
      try {
        const s = window.__trainerSnapshot && window.__trainerSnapshot();
        return s && s.sim ? s.sim.t : null;
      } catch (err) { return null; }
    }
    function recordStart(name, mode, extra) {
      if (!RADIO.has(name)) return false;
      const ev = Object.assign({ name, mode, simT: snapT() }, extra || {});
      meter.radioStarts.push(ev);
      return true;
    }
    function recordStop(name, mode, reason) {
      const ev = { name, mode, reason, simT: snapT() };
      meter.radioStops.push(ev);
    }
    const origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : input && input.url;
        if (url && /\.(?:mp3|wav)(?:$|[?#])/i.test(url)) {
          try { meter.fetched.add(new URL(url, location.href).pathname); } catch (err) {}
          meter.fetchedCount = meter.fetched.size;
        }
        return origFetch.call(window, input, init);
      };
    }
    const bufferNames = new WeakMap();
    const origDecode = (window.AudioContext || window.webkitAudioContext) &&
      (window.AudioContext || window.webkitAudioContext).prototype.decodeAudioData;
    if (origDecode) {
      const AC = window.AudioContext || window.webkitAudioContext;
      AC.prototype.decodeAudioData = function (data, ...args) {
        meter.ctx = this;
        let hash = '';
        try { hash = fnv(new Uint8Array(data)); } catch (err) {}
        const name = hashMap[hash] || '';
        const result = origDecode.call(this, data, ...args);
        if (result && typeof result.then === 'function') {
          return result.then((buf) => {
            if (name) bufferNames.set(buf, name);
            meter.decodedNames.push(name || 'unknown');
            meter.decodedCount = meter.decodedNames.length;
            return buf;
          });
        }
        return result;
      };
    }
    const origStart = window.AudioBufferSourceNode && AudioBufferSourceNode.prototype.start;
    const origStop = window.AudioBufferSourceNode && AudioBufferSourceNode.prototype.stop;
    if (origStart) {
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (!this.loop) {
          const name = bufferNames.get(this.buffer) || 'unknown';
          this.__meterName = name;
          if (recordStart(name, 'webaudio', { duration: this.buffer ? this.buffer.duration : 0, rate: this.playbackRate.value })) {
            active.add(this);
            updateActive();
            this.addEventListener('ended', () => {
              if (active.delete(this)) {
                updateActive();
                recordStop(name, 'webaudio', 'ended');
              }
            });
          }
        }
        return origStart.apply(this, args);
      };
      AudioBufferSourceNode.prototype.stop = function (...args) {
        if (active.delete(this)) {
          updateActive();
          recordStop(this.__meterName, 'webaudio', 'stop');
        }
        return origStop.apply(this, args);
      };
    }
    function mediaName(el) {
      try { return decodeURIComponent(new URL(el.src, location.href).pathname.split('/').pop()); }
      catch (err) { return ''; }
    }
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const name = mediaName(this);
      if (RADIO.has(name) && !active.has(this)) {
        if (!this.__meterHook) {
          this.__meterHook = true;
          this.addEventListener('ended', () => {
            if (active.delete(this)) {
              updateActive();
              recordStop(name, 'html', 'ended');
            }
          });
        }
        active.add(this);
        updateActive();
        recordStart(name, 'html');
      }
      return origPlay.apply(this, arguments);
    };
    const origPause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function () {
      if (active.delete(this)) {
        updateActive();
        recordStop(mediaName(this), 'html', 'stop');
      }
      return origPause.apply(this, arguments);
    };
  }, { hashMap, radioNames: [...RADIO_FILES] });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (!local && !process.env.URL) {
    await p.route('http://trainer.test/**', (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      return route.fulfill({ path: path.join(__dirname, '..', file) });
    });
  }
  await p.goto(url, { waitUntil: 'load' });
  return { ctx, p, errors };
}

const startCount = (p) => p.evaluate(() => meter.radioStarts.length);
const startsSince = (p, from) => p.evaluate((from) => meter.radioStarts.slice(from), from);
const namesSince = (p, from) => p.evaluate((from) => meter.radioStarts.slice(from).map((e) => e.name), from);
const snapshot = (p) => p.evaluate(() => window.__trainerSnapshot());

async function waitAudioIdle(p, timeout = 5000) {
  try {
    await p.waitForFunction(() => meter.activeRadio === 0, null, { timeout, polling: 20 });
  } catch (err) {
    const state = await p.evaluate(() => ({
      active: meter.activeRadio, max: meter.maxConcurrent,
      ctx: meter.ctx ? { state: meter.ctx.state, time: meter.ctx.currentTime } : null,
      starts: meter.radioStarts.slice(-3), stops: meter.radioStops.slice(-3)
    }));
    throw new Error('audio did not go idle: ' + JSON.stringify(state));
  }
}

// Step the real simulation in 100 ms samples until the next radio sample starts.
async function stepUntilStart(p, maxSteps = 1500) {
  return p.evaluate(({ maxSteps }) => {
    const from = meter.radioStarts.length;
    let steps = 0;
    while (steps < maxSteps) {
      window.__step(100);
      steps++;
      if (meter.radioStarts.length > from) break;
    }
    return {
      started: meter.radioStarts.length > from,
      from,
      steps,
      starts: meter.radioStarts.slice(from),
      snap: window.__trainerSnapshot()
    };
  }, { maxSteps });
}

async function stepUntilGround(p, maxSteps = 1500) {
  return p.evaluate(({ maxSteps }) => {
    const from = meter.radioStarts.length;
    let steps = 0;
    let snap = window.__trainerSnapshot();
    while (steps < maxSteps && snap.sim.phase === 'air') {
      window.__step(100);
      steps++;
      snap = window.__trainerSnapshot();
    }
    window.__step(100);
    return {
      from,
      steps,
      starts: meter.radioStarts.slice(from),
      snap: window.__trainerSnapshot()
    };
  }, { maxSteps });
}

async function keyOn(p, selector, key, times = 1) {
  await p.locator(selector).focus();
  await p.evaluate(({ selector, key, times }) => {
    const el = document.querySelector(selector);
    for (let i = 0; i < times; i++) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
  }, { selector, key, times });
}

async function selectRadioMins(p, value) {
  await p.locator('#minsRadioBtn').click();
  await keyOn(p, '#minsKnob', 'Home');
  await keyOn(p, '#minsKnob', 'ArrowUp', Math.round(value / 10));
}

function uniq(names) { return [...new Set(names)]; }
function assertOnce(names, expected, label) {
  assert.deepEqual(names, expected, `${label}: unexpected trigger sequence ${JSON.stringify(names)}`);
  assert.equal(uniq(names).length, names.length, `${label}: duplicate trigger ${JSON.stringify(names)}`);
}

async function checkHosted(browser, url) {
  const { ctx, p, errors } = await setupPage(browser, url, false);
  // A real click wakes the Web Audio context; all fetched assets must decode.
  await p.locator('#shortFinalBtn').click();
  await p.waitForFunction(() => meter.fetchedCount > 0 && meter.decodedCount >= meter.fetchedCount, null, { timeout: 15000, polling: 20 });
  const loaded = await p.evaluate(() => ({ fetched: meter.fetchedCount, decoded: meter.decodedCount, names: meter.decodedNames }));
  assert.equal(loaded.decoded, loaded.fetched, 'not all fetched audio decoded');
  for (const file of RADIO_FILES) assert.ok(loaded.names.includes(file), 'callout asset not decoded: ' + file);
  for (const n of ALT_NAMES) {
    assert.equal(fs.existsSync(path.join(soundsDir, `altitude-${n}.wav`)), false, 'source WAV must not be shipped');
  }

  /* 1. Short final: starts descending, no stale high-altitude callouts, every
   *    retained altitude callout plays once, and nothing triggers after landing. */
  await p.locator('#shortFinalBtn').click();
  let from = await startCount(p);
  let s = await snapshot(p);
  assert.equal(s.sim.phase, 'air');
  assert.ok(s.sim.vs < 0, 'short final is not descending');
  await p.evaluate(() => window.__step(100));
  assert.equal(await startsSince(p, from).then((x) => x.length), 0, 'stale callout at short-final entry');
  let hit = await stepUntilStart(p, 300);
  assert.ok(hit.started, '500 ft callout did not trigger');
  assert.equal(hit.starts[0].name, ALT_FILE(500));
  assert.equal(hit.starts[0].mode, 'webaudio');
  assert.ok(hit.starts[0].duration > 0.35 && hit.starts[0].duration < 1.4, 'bad callout duration');
  assert.equal(await p.evaluate(() => meter.activeRadio), 1, '500 ft callout is not playing');
  await p.waitForTimeout(40);
  assert.equal(await p.evaluate(() => meter.activeRadio), 1, '500 ft callout ended immediately');
  // Fast-forward the rest of the approach synchronously; the audio engine still
  // receives every real trigger and stops an overlapping prior voice.
  let end = await stepUntilGround(p, 1000);
  let allStarts = hit.starts.concat(end.starts);
  assertOnce(allStarts.map((e) => e.name), SHORT_FILES, 'short final');
  assert.ok(allStarts.every((e) => e.simT < end.snap.sim.touchdown.time), 'callout started at/after touchdown');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'overlapping altitude callout voices');
  assert.equal(await p.evaluate(() => meter.activeRadio), 0, 'callout continued after touchdown');
  from = await startCount(p);
  await p.evaluate(() => { for (let i = 0; i < 30; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'post-landing callout');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'concurrent radio voices');

  /* 2. RADIO minimums at 200: APPROACHING MINIMUMS then MINIMUMS replaces the
   *    same-height TWO HUNDRED callout, and acknowledgement stays visual. */
  await p.locator('#shortFinalBtn').click();
  await p.locator('#minsRadioBtn').click();
  assert.equal((await p.locator('#minsReadout').textContent()).trim(), '200');
  from = await startCount(p);
  const radioSeq = [];
  for (const expected of [ALT_FILE(500), ALT_FILE(400), ALT_FILE(300), 'approaching-minimums.mp3', 'minimums.mp3']) {
    const ev = await stepUntilStart(p, 400);
    assert.ok(ev.started, `RADIO minimums: missing ${expected}`);
    assert.equal(ev.starts[0].name, expected, `RADIO minimums sequence at ${expected}`);
    radioSeq.push(...ev.starts.map((e) => e.name));
    assert.equal(await p.evaluate(() => meter.activeRadio), 1, 'expected one active radio voice');
    await waitAudioIdle(p);
  }
  s = await snapshot(p);
  assert.equal(s.state.efis.minsAlert, true, 'RADIO minimums visual alert missing');
  assert.equal(s.state.efis.minsAck, false);
  await p.locator('#minsKnob').click();
  s = await snapshot(p);
  assert.equal(s.state.efis.minsAck, true, 'minimums acknowledgement failed');
  assert.equal(s.state.efis.minsAlert, false, 'minimums visual alert did not acknowledge');
  // Remaining heights continue once; 200 must never appear as an altitude callout.
  end = await stepUntilGround(p, 900);
  const radioTail = end.starts.map((e) => e.name);
  assert.deepEqual(radioSeq.concat(radioTail), [
    ALT_FILE(500), ALT_FILE(400), ALT_FILE(300), 'approaching-minimums.mp3', 'minimums.mp3',
    ALT_FILE(100), ALT_FILE(50), ALT_FILE(40), ALT_FILE(30), ALT_FILE(20), ALT_FILE(10)
  ], 'RADIO minimums: wrong full sequence');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'RADIO minimums double voice');

  /* 3. RADIO overlap: DH 190 follows TWO HUNDRED by less than the clip length.
   *    MINIMUMS takes priority and cuts the lower-priority altitude callout. */
  await p.locator('#shortFinalBtn').click();
  await selectRadioMins(p, 190);
  let appr = await stepUntilStart(p, 600);
  while (appr.started && appr.starts[appr.starts.length - 1].name !== 'approaching-minimums.mp3') {
    await waitAudioIdle(p);
    appr = await stepUntilStart(p, 600);
  }
  if (!(appr.started && appr.starts[appr.starts.length - 1].name === 'approaching-minimums.mp3')) {
    const dbg = await p.evaluate(() => ({ efis: window.__trainerSnapshot().state.efis, last: meter.radioStarts.slice(-12).map((e) => e.name + '@' + Number(e.simT).toFixed(1)), active: meter.activeRadio }));
    assert.fail('overlap: approaching minimums missing ' + JSON.stringify(dbg));
  }
  await waitAudioIdle(p);
  let two = await stepUntilStart(p, 400);
  assert.ok(two.started && two.starts[two.starts.length - 1].name === ALT_FILE(200), 'overlap: TWO HUNDRED missing');
  const twoSimT = two.starts[two.starts.length - 1].simT;
  let min = await stepUntilStart(p, 100);
  assert.ok(min.started && min.starts[min.starts.length - 1].name === 'minimums.mp3', 'overlap: MINIMUMS missing');
  const overlapStops = await p.evaluate((t) => meter.radioStops.filter((e) => e.name === 'altitude-200.mp3' && e.reason === 'stop' && e.simT >= t - 1).length, twoSimT);
  assert.ok(overlapStops >= 1, 'MINIMUMS did not pre-empt the overlapping altitude callout');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'overlap produced double voices');

  /* 4. BARO minimums: enabling/dialing below the selected MDA is silent; later
   *    descending crossings call APPROACHING MINIMUMS/MINIMUMS, outrank radio
   *    alt callouts, and preserve the visual alert. */
  await p.locator('#shortFinalBtn').click();
  from = await startCount(p);
  await p.locator('#minsBaroBtn').click(); // active BARO 1000, aircraft already below
  s = await snapshot(p);
  assert.equal(s.state.efis.minsMode, 'BARO');
  assert.equal(s.state.efis.minsActive, true);
  assert.equal(s.state.efis.minsAlert, true, 'BARO visual alert did not appear');
  assert.equal((await startsSince(p, from)).length, 0, 'nuisance callout when enabling BARO below minimums');
  await keyOn(p, '#minsKnob', 'Home');
  await keyOn(p, '#minsKnob', 'ArrowUp', 80); // dial 800 while still below (indicated ~760)
  assert.equal((await startsSince(p, from)).length, 0, 'nuisance callout when dialing BARO below');
  await keyOn(p, '#minsKnob', 'Home');
  await keyOn(p, '#minsKnob', 'ArrowUp', 40); // 400 MDA, now above the aircraft
  assert.equal((await p.locator('#minsReadout').textContent()).trim(), '400');
  assert.equal((await startsSince(p, from)).length, 0, 'nuisance callout when dialing BARO');
  let baroHit = await stepUntilStart(p, 600);
  assert.ok(baroHit.started && baroHit.starts[baroHit.starts.length - 1].name === ALT_FILE(500), 'BARO: FIVE HUNDRED missing');
  await waitAudioIdle(p);
  baroHit = await stepUntilStart(p, 600);
  assert.ok(baroHit.started && baroHit.starts[baroHit.starts.length - 1].name === 'approaching-minimums.mp3', 'BARO APPROACHING MINIMUMS missing');
  // Keep stepping synchronously: FOUR HUNDRED crosses while APPROACHING MINIMUMS
  // is active and must be suppressed; MINIMUMS then pre-empts approaching.
  baroHit = await stepUntilStart(p, 200);
  assert.ok(baroHit.started && baroHit.starts[baroHit.starts.length - 1].name === 'minimums.mp3', 'BARO MINIMUMS missing or 400 leaked');
  const baroSeq = await namesSince(p, from);
  assert.deepEqual(baroSeq, [ALT_FILE(500), 'approaching-minimums.mp3', 'minimums.mp3'], 'BARO priority sequence');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'BARO minimums double voice');
  await waitAudioIdle(p);
  end = await stepUntilGround(p, 900);
  assertOnce(baroSeq.concat(end.starts.map((e) => e.name)), [
    ALT_FILE(500), 'approaching-minimums.mp3', 'minimums.mp3',
    ALT_FILE(300), ALT_FILE(200), ALT_FILE(100), ALT_FILE(50), ALT_FILE(40), ALT_FILE(30), ALT_FILE(20), ALT_FILE(10)
  ], 'BARO full sequence');
  s = await snapshot(p);
  assert.equal(s.sim.phase === 'air', false);
  assert.equal(s.state.efis.minsAlert, false, 'BARO visual alert did not clear after landing');

  /* 5. Pause: freezes triggers, silences an active callout, and resume has no replay. */
  await p.locator('#shortFinalBtn').click();
  await p.locator('#pauseBtn').click();
  from = await startCount(p);
  let tPaused = (await snapshot(p)).sim.t;
  await p.evaluate(() => { for (let i = 0; i < 25; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'callout fired while paused');
  assert.equal((await snapshot(p)).sim.t, tPaused, 'simulation advanced while paused');
  await p.locator('#pauseBtn').click();
  hit = await stepUntilStart(p, 300);
  assert.ok(hit.started && hit.starts[0].name === ALT_FILE(500));
  await p.locator('#pauseBtn').click();
  assert.equal(await p.evaluate(() => meter.activeRadio), 0, 'pause did not silence active callout');
  from = await startCount(p);
  await p.evaluate(() => { for (let i = 0; i < 20; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'callout fired while paused after trigger');
  await p.locator('#pauseBtn').click();
  await p.evaluate(() => { for (let i = 0; i < 10; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'pause resume replayed the callout');
  hit = await stepUntilStart(p, 400);
  assert.ok(hit.started && hit.starts[0].name === ALT_FILE(400), 'post-pause callout was not the next unseen height');

  /* 6. Mute: no sound and no backlog when unmuted mid-approach. */
  await p.locator('#shortFinalBtn').click();
  await p.locator('#soundBtn').click();
  from = await startCount(p);
  s = await snapshot(p);
  await p.evaluate(({ startAlt }) => {
    let guard = 0;
    while (window.__trainerSnapshot().sim.alt > startAlt - 300 && guard++ < 1000) window.__step(100);
  }, { startAlt: s.sim.alt });
  const mutedStarts = (await startsSince(p, from)).length;
  assert.equal(mutedStarts, 0, 'callout played while muted');
  await p.locator('#soundBtn').click();
  await p.evaluate(() => { for (let i = 0; i < 3; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'unmute replayed a backlog callout');
  hit = await stepUntilStart(p, 300);
  assert.ok(hit.started && hit.starts[0].name === ALT_FILE(300), 'unmute next callout wrong: ' + JSON.stringify(hit.starts));
  assert.equal(await p.evaluate(() => meter.activeRadio), 1, 'unmute did not restore samples');

  /* 7. Reset/jump: stops active voices, re-arms cleanly, no stale callout. */
  await p.locator('#shortFinalBtn').click();
  hit = await stepUntilStart(p, 400);
  while (hit.starts[hit.starts.length - 1].name !== ALT_FILE(400)) {
    await waitAudioIdle(p);
    hit = await stepUntilStart(p, 400);
  }
  assert.equal(await p.evaluate(() => meter.activeRadio), 1);
  await p.locator('#resetBtn').click();
  assert.equal(await p.evaluate(() => meter.activeRadio), 0, 'reset did not stop active callout');
  from = await startCount(p);
  s = await snapshot(p);
  assert.ok(s.sim.alt > 4500 && s.sim.phase === 'air');
  await p.evaluate(() => { for (let i = 0; i < 20; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'reset produced a stale callout');
  await p.locator('#shortFinalBtn').click();
  await p.evaluate(() => { for (let i = 0; i < 20; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'short-final jump produced a stale callout');
  hit = await stepUntilStart(p, 400);
  assert.ok(hit.started && hit.starts[0].name === ALT_FILE(500), 'new approach did not re-arm 500 ft callout');

  /* 8. Go-around: climb has no calls and the same approach never replays. */
  await p.locator('#shortFinalBtn').click();
  hit = await stepUntilStart(p, 600);
  // advance with natural audio gaps until 300 ft, then go around while it is active
  while (hit.starts[hit.starts.length - 1].name !== ALT_FILE(300)) {
    await waitAudioIdle(p);
    hit = await stepUntilStart(p, 600);
  }
  const gaReady = await p.evaluate(() => !document.getElementById('goAroundBtn').disabled);
  assert.ok(gaReady, 'go-around button not available on final');
  const gaStarts = await startCount(p);
  await p.locator('#goAroundBtn').click();
  assert.equal(await p.evaluate(() => meter.activeRadio), 0, 'go-around did not stop active callout');
  s = await snapshot(p);
  assert.equal(s.sim.missed, true);
  await p.evaluate(() => { for (let i = 0; i < 600; i++) window.__step(100); });
  assert.equal((await startsSince(p, gaStarts)).length, 0, 'callout fired during missed approach/climb');
  s = await snapshot(p);
  assert.ok(s.sim.alt > 1000, 'missed approach did not climb');
  // Reset after go-around starts a new approach and may use the set again.
  await p.locator('#resetBtn').click();
  await p.locator('#shortFinalBtn').click();
  hit = await stepUntilStart(p, 400);
  assert.ok(hit.started && hit.starts[0].name === ALT_FILE(500), 'go-around reset did not re-arm callouts');

  /* 9. Guided descent from 5,100 ft: 2,500 then 1,000 calls once, never at entry. */
  await p.locator('#resetBtn').click();
  from = await startCount(p);
  s = await snapshot(p);
  assert.ok(s.sim.alt > 4500, 'guided start altitude wrong');
  await p.evaluate(() => { for (let i = 0; i < 10; i++) window.__step(100); });
  assert.equal((await startsSince(p, from)).length, 0, 'stale callout at guided start');
  await keyOn(p, '#mcpAltKnob', 'Home');
  const firstHigh = await p.evaluate(() => {
    const from = meter.radioStarts.length;
    let steps = 0;
    while (steps++ < 2500 && meter.radioStarts.length === from) window.__step(100);
    return { starts: meter.radioStarts.slice(from), snap: window.__trainerSnapshot(), steps };
  });
  assert.equal(firstHigh.starts[0] && firstHigh.starts[0].name, ALT_FILE(2500), '2500 ft callout missing: ' + JSON.stringify(firstHigh.starts));
  await waitAudioIdle(p);
  const secondHigh = await stepUntilStart(p, 1600);
  assert.ok(secondHigh.started, '1000 ft callout missing');
  assert.equal(secondHigh.starts[secondHigh.starts.length - 1].name, ALT_FILE(1000), '1000 ft callout wrong');
  assert.ok(secondHigh.snap.sim.alt < firstHigh.snap.sim.alt, 'guided descent did not descend');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'high-altitude callouts overlapped');

  assert.deepEqual(errors, [], 'page errors');
  await ctx.close();
  console.log('Hosted Mode 6 callouts passed');
}

async function checkLocal(browser, url) {
  const { ctx, p, errors } = await setupPage(browser, url, true);
  await p.waitForTimeout(100);
  await p.locator('#shortFinalBtn').click();
  const from = await startCount(p);
  await p.evaluate(() => window.__step(100));
  assert.equal((await startsSince(p, from)).length, 0, 'local: stale short-final callout');
  let hit = await stepUntilStart(p, 300);
  assert.ok(hit.started, 'local: 500 ft callout did not trigger');
  assert.equal(hit.starts[0].name, ALT_FILE(500));
  assert.equal(hit.starts[0].mode, 'html', 'local mode did not use HTML audio');
  assert.equal(await p.evaluate(() => meter.activeRadio), 1, 'local: callout is not playing');
  let end = await stepUntilGround(p, 1000);
  assertOnce(hit.starts.concat(end.starts).map((e) => e.name), SHORT_FILES, 'local short final');
  assert.ok(hit.starts.concat(end.starts).every((e) => e.simT < end.snap.sim.touchdown.time), 'local: post-touchdown callout');
  assert.equal(await p.evaluate(() => meter.activeRadio), 0, 'local: callout continued after touchdown');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'local: overlapping callout voices');
  // Local DH/MDA audio uses the same priority path and HTML pool stop logic.
  await p.locator('#shortFinalBtn').click();
  await p.locator('#minsRadioBtn').click();
  const localFrom = await startCount(p);
  for (const expected of [ALT_FILE(500), ALT_FILE(400), ALT_FILE(300), 'approaching-minimums.mp3', 'minimums.mp3']) {
    const ev = await stepUntilStart(p, 500);
    assert.ok(ev.started, `local: missing ${expected}`);
    assert.equal(ev.starts[ev.starts.length - 1].name, expected, 'local minimums sequence');
    assert.equal(ev.starts[ev.starts.length - 1].mode, 'html');
    await waitAudioIdle(p);
  }
  const localMinSeq = await namesSince(p, localFrom);
  assert.deepEqual(localMinSeq, [ALT_FILE(500), ALT_FILE(400), ALT_FILE(300), 'approaching-minimums.mp3', 'minimums.mp3'], 'local: minimums priority sequence');
  assert.equal(await p.evaluate(() => meter.maxConcurrent), 1, 'local: minimums overlap produced double voices');
  assert.deepEqual(errors, [], 'local page errors');
  await ctx.close();
  console.log('Local file Mode 6 callouts passed');
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });
  try {
    await checkHosted(browser, process.env.URL || 'http://trainer.test/index.html');
    if (!process.env.URL) await checkLocal(browser, pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
