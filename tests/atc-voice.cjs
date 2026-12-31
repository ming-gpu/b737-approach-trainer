/* ATC radio phraseology asset and playback checks.
 * Run: node tests/atc-voice.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const AtcVoice = require('../atc-voice.js');
const { installArrivalClock, advanceToPending, reply } = require('./helpers/arrival-clock.cjs');

const root = path.resolve(__dirname, '..');
const bank = path.join(root, 'assets', 'atc');

function walk(dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walk(full));
    else if (entry.name.endsWith('.mp3')) out.push(full);
  }
  return out;
}

function checkAssets() {
  const files = walk(bank);
  assert.equal(files.length, 1614, 'ATC phrase bank file count changed');
  for (const file of files) {
    assert.ok(fs.statSync(file).size > 1000, `ATC clip is empty or too small: ${path.relative(root, file)}`);
  }
  const samples = [
    AtcVoice.files.starClear('DENU2E', '21'),
    AtcVoice.files.starReadback('LNO4E', '03'),
    AtcVoice.files.handoffArrival(),
    AtcVoice.files.handoffArrivalPilot(),
    AtcVoice.files.checkinArrival(100),
    AtcVoice.files.expect('DENU2E-21-ILSX'),
    AtcVoice.files.expectReadback('LNO4E-03-RNP'),
    AtcVoice.files.clearanceBase('DENU2E-21-LNAV'),
    AtcVoice.files.clearanceBasePilot('LNO4E-21-LOCX'),
    AtcVoice.files.qnh(1013),
    AtcVoice.files.qnhPilot(985),
    AtcVoice.files.handoffTower(),
    AtcVoice.files.handoffTowerPilot(),
    AtcVoice.files.finalCheckin('21'),
    AtcVoice.files.landingWind(212),
    AtcVoice.files.landingFinal('21', 8),
    AtcVoice.files.landingReadback('03'),
    AtcVoice.files.vacate('R3'),
    AtcVoice.files.vacatePilot('L2'),
    AtcVoice.files.taxi('21', 'R3', 'S10'),
    AtcVoice.files.taxiPilot('03', 'L2', 'S14'),
    AtcVoice.files.parked('S1'),
    AtcVoice.files.parkedPilot('S14'),
    AtcVoice.files.bypass('arrival'),
    AtcVoice.files.bypassPilot(),
    AtcVoice.files.missedAck('tower'),
    AtcVoice.files.missedReadback(),
    AtcVoice.files.missedReport()
  ];
  for (const rel of samples) assert.ok(fs.existsSync(path.join(root, rel)), `Missing ATC clip: ${rel}`);
  assert.equal(AtcVoice.files.starClear('DENU2E', '21'), 'assets/atc/control/star-clear-DENU2E-21.mp3');
  assert.equal(AtcVoice.files.taxi('21', 'R3', 'S10'), 'assets/atc/ground/taxi-21-R3-S10.mp3');
  assert.equal(AtcVoice.files.qnhPilot(1013), 'assets/atc/pilot/qnh-pilot-1013.mp3');
  const arrival = fs.readFileSync(path.join(root, 'arrival.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(arrival, /api\.chime/);
  assert.doesNotMatch(app, /radioChime/);
}

async function checkPlayback(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.addInitScript(() => {
    const meter = window.__atcMeter = { fetched: [], started: [] };
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input && input.url;
      if (url && /assets\/atc\//.test(url)) {
        try { meter.fetched.push(new URL(url, location.href).pathname); } catch (err) {}
      }
      return origFetch.call(window, input, init);
    };
    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!this.loop && this.buffer) meter.started.push(Math.round(this.buffer.duration * 100) / 100);
      return origStart.apply(this, args);
    };
  });
  await page.route('http://trainer.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    return route.fulfill({ path: path.join(root, file) });
  });
  await installArrivalClock(page);
  await page.goto('http://trainer.test/index.html?setup=1');
  await page.click('#setupModeManual');
  await page.selectOption('#setupStar', 'DENU2E');
  await page.selectOption('#setupRunway', '21');
  await page.selectOption('#setupApproach', 'ILSX');
  await page.click('#setupStart');
  await advanceToPending(page, 'star');
  await page.waitForFunction(() => {
    const m = window.__atcMeter;
    return m.started.length >= 1 && m.fetched.includes('/assets/atc/control/star-clear-DENU2E-21.mp3');
  });
  await reply(page);
  await page.waitForFunction(() => {
    const m = window.__atcMeter;
    return m.started.length >= 2 && m.fetched.includes('/assets/atc/pilot/star-readback-DENU2E-21.mp3');
  });
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkFilePlayback(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    window.__atcFilePlays = [];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (/\/assets\/atc\//.test(this.src || '')) window.__atcFilePlays.push(this.src);
      return orig.apply(this, args);
    };
  });
  await installArrivalClock(page);
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href + '?setup=1');
  await page.click('#setupModeManual');
  await page.selectOption('#setupStar', 'DENU2E');
  await page.selectOption('#setupRunway', '21');
  await page.selectOption('#setupApproach', 'ILSX');
  await page.click('#setupStart');
  await advanceToPending(page, 'star');
  await page.waitForFunction(() => window.__atcFilePlays.some(s => s.includes('/assets/atc/control/star-clear-DENU2E-21.mp3')));
  await reply(page);
  await page.waitForFunction(() => window.__atcFilePlays.some(s => s.includes('/assets/atc/pilot/star-readback-DENU2E-21.mp3')));
  await page.close();
}

(async () => {
  checkAssets();
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    await checkPlayback(browser);
    await checkFilePlayback(browser);
    console.log('ATC phrase bank and radio playback passed');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
