/* Offline Node tests for ArrivalSetup selection logic.
 * Run: node tests/arrival-setup.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

// Load the browser IIFEs in this realm with a window global, then require the
// setup helper to exercise the Node module.exports path as well.
global.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(root, 'approaches.js'), 'utf8'), { filename: 'approaches.js' });
vm.runInThisContext(fs.readFileSync(path.join(root, 'eheh-weather.js'), 'utf8'), { filename: 'eheh-weather.js' });
const required = require('../arrival-setup.js');
const Setup = globalThis.ArrivalSetup;
assert.ok(Setup, 'window.ArrivalSetup missing');
assert.equal(Setup, required, 'window global and module.exports should share API');
assert.ok(globalThis.EHEHApproaches, 'EHEHApproaches missing');
assert.ok(globalThis.EHEHWeather, 'EHEHWeather missing');
const env = globalThis;
const wxEnv = globalThis;
assert.equal(typeof required.pickRandom, 'function');
assert.equal(required.STARS.length, 8);

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function stub(values) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

// STARS and deterministic option matrix.
assert.deepEqual(JSON.parse(JSON.stringify(Setup.STARS)), [
  { id: 'DENU2E', name: 'DENUT 2E', entry: 'IPTAS', startFix: 'DENUT' },
  { id: 'LNO4E', name: 'LNO 4E', entry: 'SOPVI', startFix: 'LNO' },
  { id: 'HELE6E', name: 'HELEN 6E', entry: 'IPTAS', startFix: 'HELEN' },
  { id: 'LAMS4E', name: 'LAMSO 4E', entry: 'IPTAS', startFix: 'LAMSO' },
  { id: 'MOLI4E', name: 'MOLIX 4E', entry: 'IPTAS', startFix: 'MOLIX' },
  { id: 'REDF4E', name: 'REDFA 4E', entry: 'IPTAS', startFix: 'REDFA' },
  { id: 'TOPP4E', name: 'TOPPA 4E', entry: 'IPTAS', startFix: 'TOPPA' },
  { id: 'OSGO2E', name: 'OSGOS 2E', entry: 'SOPVI', startFix: 'OSGOS' }
]);
const expectedPairs = [];
for (const runwayId of ['21', '03']) {
  for (const variantId of ['ILSX', 'LOCX', 'RNP', 'LNAV']) expectedPairs.push(`${runwayId}-${variantId}`);
}
for (const star of Setup.STARS) {
  const options = Setup.optionsForStar(star.id);
  assert.equal(options.length, 8, `${star.id} should have 8 options`);
  assert.deepEqual(options.map((o) => `${o.runwayId}-${o.variantId}`), expectedPairs);
  for (const option of options) {
    assert.equal(option.starId, star.id);
    assert.equal(option.starName, star.name);
    assert.equal(option.entry, star.entry);
    assert.equal(option.startFix, star.startFix);
    assert.ok(option.transitionId.startsWith(star.entry), `bad transition ${option.transitionId}`);
    assert.ok(option.transitionName);
    assert.ok(option.variantLabel);
    assert.equal(option.label, `${option.variantLabel} RWY ${option.runwayId}`);
    assert.equal(typeof option.label, 'string');
  }
  assert.equal(options.find((o) => o.runwayId === '21' && o.variantId === 'ILSX').label, 'ILS X RWY 21');
}

// withRunway matches EHEHWeather signs and does not mutate input.
const baseWx = {
  source: 'live', label: 'LIVE test', qnh: 1013, windDir: 302, windSpd: 10,
  ceilingFt: 1000, visibilityM: 4000, tempC: 12
};
const snapshot = JSON.stringify(baseWx);
const out21 = Setup.withRunway(baseWx, '21');
assert.notEqual(out21, baseWx);
assert.equal(JSON.stringify(baseWx), snapshot);
assert.equal(out21.label, baseWx.label);
assert.equal(out21.source, baseWx.source);
assert.deepEqual(
  { headwindKt: out21.headwindKt, crosswindKt: out21.crosswindKt },
  wxEnv.EHEHWeather.windComponents(baseWx.windDir, baseWx.windSpd, '21')
);
assert.ok(out21.crosswindKt > 0, 'wind from right should give positive crosswind');
const out03 = Setup.withRunway(baseWx, '03');
assert.deepEqual(
  { headwindKt: out03.headwindKt, crosswindKt: out03.crosswindKt },
  wxEnv.EHEHWeather.windComponents(baseWx.windDir, baseWx.windSpd, '03')
);

// Generated weather ranges, independence from Math.random and correlation.
const originalRandom = Math.random;
Math.random = () => { throw new Error('Math.random called'); };
let generated;
try {
  const rng = seeded(1000);
  generated = Array.from({ length: 400 }, () => Setup.generateWeather(rng));
} finally {
  Math.random = originalRandom;
}
let lowVisSum = 0, lowCount = 0, highVisSum = 0, highCount = 0;
for (const w of generated) {
  assert.equal(w.source, 'random');
  assert.ok(Number.isFinite(w.qnh) && w.qnh >= 900 && w.qnh <= 1085);
  assert.ok(Number.isInteger(w.windDir) && w.windDir >= 0 && w.windDir <= 359);
  assert.ok(Number.isInteger(w.windSpd) && w.windSpd >= 4 && w.windSpd <= 22);
  assert.ok(Number.isInteger(w.gustKt) && w.gustKt >= w.windSpd && w.gustKt <= 30);
  assert.ok(Number.isInteger(w.tempC) && w.tempC >= -8 && w.tempC <= 28);
  assert.ok(Number.isInteger(w.ceilingFt) && w.ceilingFt >= 300 && w.ceilingFt <= 3500);
  assert.equal(w.ceilingAglFt, w.ceilingFt);
  assert.ok(Number.isInteger(w.visibilityM) && w.visibilityM >= 1200 && w.visibilityM <= 10000);
  assert.equal(typeof w.visKm, 'string');
  assert.ok(Math.abs(Number(w.visKm) - w.visibilityM / 1000) <= 0.051);
  assert.ok(/QNH/.test(w.label) && /MAG/.test(w.label) && /ceiling/.test(w.label) && /vis/.test(w.label));
  if (w.ceilingFt < 700) { lowVisSum += w.visibilityM; lowCount++; }
  if (w.ceilingFt >= 1600) { highVisSum += w.visibilityM; highCount++; }
}
assert.ok(lowCount > 20 && highCount > 20, 'sample needs low and good ceilings');
assert.ok(lowVisSum / lowCount < highVisSum / highCount, 'low ceilings should correlate with lower visibility');

// Runway choice takes the greatest headwind; random only on tie.
const windWeather = (dir, spd) => ({ windDir: dir, windSpd: spd });
assert.equal(Setup.selectRunway(windWeather(212, 15), stub([0])), '21');
assert.equal(Setup.selectRunway(windWeather(32, 15), stub([0])), '03');
assert.equal(Setup.selectRunway(windWeather(12, 15), stub([0])), '03');
assert.equal(Setup.selectRunway(windWeather(200, 15), stub([0])), '21');
assert.equal(Setup.selectRunway(windWeather(122, 10), stub([0])), '03');
assert.equal(Setup.selectRunway(windWeather(122, 10), stub([0.99])), '21');

// Approach selection thresholds and cold-temperature Baro-VNAV exclusion.
const wx = (ceilingFt, visibilityM, tempC) => ({ ceilingFt, visibilityM, tempC });
for (const star of Setup.STARS) {
  for (const runwayId of ['21', '03']) {
    // Low IFR: ceiling < 700 or visibility < 3000 forces ILS X.
    assert.equal(Setup.selectApproach(wx(600, 8000, 15), runwayId, star.id, stub([0.9])).variantId, 'ILSX');
    assert.equal(Setup.selectApproach(wx(2500, 2500, 15), runwayId, star.id, stub([0.9])).variantId, 'ILSX');
    // Marginal: ceiling < 1500 or visibility < 5000 gives ILSX/LOCX.
    assert.equal(Setup.selectApproach(wx(1000, 8000, 15), runwayId, star.id, stub([0])).variantId, 'ILSX');
    assert.equal(Setup.selectApproach(wx(1000, 8000, 15), runwayId, star.id, stub([0.9])).variantId, 'LOCX');
    assert.equal(Setup.selectApproach(wx(2500, 4000, 15), runwayId, star.id, stub([0])).variantId, 'ILSX');
    assert.equal(Setup.selectApproach(wx(2500, 4000, 15), runwayId, star.id, stub([0.9])).variantId, 'LOCX');
    // Good weather: RNP/LNAV/LOCX/ILSX uniformly.
    assert.equal(Setup.selectApproach(wx(2000, 6000, 15), runwayId, star.id, stub([0])).variantId, 'RNP');
    assert.equal(Setup.selectApproach(wx(2000, 6000, 15), runwayId, star.id, stub([0.3])).variantId, 'LNAV');
    assert.equal(Setup.selectApproach(wx(2000, 6000, 15), runwayId, star.id, stub([0.6])).variantId, 'LOCX');
    assert.equal(Setup.selectApproach(wx(2000, 6000, 15), runwayId, star.id, stub([0.9])).variantId, 'ILSX');
    // Below -20 C excludes Baro-VNAV variants; at -20 C they remain available.
    assert.equal(Setup.selectApproach(wx(2000, 6000, -25), runwayId, star.id, stub([0])).variantId, 'LOCX');
    assert.equal(Setup.selectApproach(wx(2000, 6000, -25), runwayId, star.id, stub([0.9])).variantId, 'ILSX');
    assert.ok(['RNP', 'LNAV', 'LOCX', 'ILSX'].includes(
      Setup.selectApproach(wx(2000, 6000, -20), runwayId, star.id, stub([0])).variantId));
    const option = Setup.selectApproach(wx(1000, 4000, 15), runwayId, star.id, stub([0]));
    assert.equal(option.runwayId, runwayId);
    assert.equal(option.starId, star.id);
  }
}

// Every manual combination builds a valid scenario and does not mutate weather.
for (const star of Setup.STARS) {
  for (const option of Setup.optionsForStar(star.id)) {
    const sourceWx = {
      source: 'live', label: 'Manual live', qnh: 1008, windDir: 240, windSpd: 12,
      gustKt: 18, tempC: 5, ceilingFt: 1800, ceilingAglFt: 1800,
      visibilityM: 7000, visKm: '7.0'
    };
    const before = JSON.stringify(sourceWx);
    const built = Setup.buildManual({
      starId: star.id, runwayId: option.runwayId, variantId: option.variantId, weather: sourceWx
    });
    assert.equal(JSON.stringify(sourceWx), before, 'weather input mutated');
    assert.equal(built.mode, 'manual');
    assert.equal(built.hidden, false);
    assert.equal(built.startNm, 18);
    assert.equal(built.starId, star.id);
    assert.equal(built.starName, star.name);
    assert.equal(built.entryFix, star.entry);
    assert.equal(built.startFix, star.startFix);
    assert.equal(built.runwayId, option.runwayId);
    assert.equal(built.variantId, option.variantId);
    assert.equal(built.variantLabel, option.variantLabel);
    assert.equal(built.transitionId, option.transitionId);
    assert.equal(built.transitionName, option.transitionName);
    assert.equal(built.approachLabel, option.label);
    assert.equal(built.scenario.runwayId, option.runwayId);
    assert.equal(built.scenario.variant, option.variantId);
    assert.equal(built.scenario.transitionId, option.transitionId);
    assert.equal(built.scenario.weather, built.weather);
    assert.equal(built.weather.source, 'live');
    assert.equal(built.weather.label, 'Manual live');
    assert.equal(typeof built.weather.headwindKt, 'number');
    assert.equal(typeof built.weather.crosswindKt, 'number');
    assert.deepEqual(JSON.parse(JSON.stringify(built)), built, 'result must be serialization-safe');
  }
}

// Unsupported manual combinations throw a clear error.
assert.throws(() => Setup.buildManual({ starId: 'DENU2E', runwayId: '21', variantId: 'ILSY', weather: baseWx }), /unsupported/i);
assert.throws(() => Setup.buildManual({ starId: 'NOPE', runwayId: '21', variantId: 'ILSX', weather: baseWx }), /unknown STAR/i);
assert.throws(() => Setup.buildManual({ starId: 'DENU2E', runwayId: '99', variantId: 'ILSX', weather: baseWx }), /unsupported/i);

// LNO does not allow DENUT transitions: every LNO option is SOPVI entry and vice versa.
for (const option of Setup.optionsForStar('LNO4E')) assert.ok(option.transitionId.startsWith('SOPVI'));
for (const option of Setup.optionsForStar('OSGO2E')) assert.ok(option.transitionId.startsWith('SOPVI'));
for (const id of ['HELE6E', 'LAMS4E', 'MOLI4E', 'REDF4E', 'TOPP4E']) {
  for (const option of Setup.optionsForStar(id)) assert.ok(option.transitionId.startsWith('IPTAS'));
}

// Random picks use generated weather, pick a valid option, and are serialization-safe.
const pickedStars = new Set();
for (let i = 0; i < 120; i++) {
  const picked = Setup.pickRandom({ rng: seeded(5000 + i) });
  pickedStars.add(picked.starId);
  assert.equal(picked.mode, 'random');
  assert.equal(picked.hidden, true);
  assert.ok(Number.isInteger(picked.startNm) && picked.startNm >= 16 && picked.startNm <= 24);
  assert.ok(Number.isInteger(picked.weather.windDir));
  assert.equal(picked.weather.source, 'random');
  assert.equal(picked.scenario.weather, picked.weather);
  assert.equal(typeof picked.weather.headwindKt, 'number');
  assert.equal(typeof picked.weather.crosswindKt, 'number');
  const options = Setup.optionsForStar(picked.starId);
  const match = options.find((o) =>
    o.runwayId === picked.runwayId &&
    o.variantId === picked.variantId &&
    o.transitionId === picked.transitionId);
  assert.ok(match, `picked option not in catalog: ${picked.runwayId}-${picked.variantId}-${picked.transitionId}`);
  assert.equal(picked.starName, match.starName);
  assert.equal(picked.entryFix, match.entry);
  assert.equal(picked.startFix, match.startFix);
  assert.equal(picked.approachLabel, match.label);
  assert.equal(picked.scenario.runwayId, picked.runwayId);
  assert.equal(picked.scenario.variant, picked.variantId);
  assert.equal(picked.scenario.transitionId, picked.transitionId);
  assert.deepEqual(JSON.parse(JSON.stringify(picked)), picked, 'random result must be serialization-safe');
}
assert.equal(pickedStars.size, Setup.STARS.length, 'random picks should cover the STAR catalog');

// Supplied live weather is cloned and recalculated for the selected runway.
const liveWx = {
  source: 'live', sourceName: 'Open-Meteo', station: 'EHEH', observedAt: '2026-12-31T12:00Z',
  qnh: 1018, windDir: 30, windSpd: 16, gustKt: 22, tempC: 3,
  ceilingFt: 1100, ceilingAglFt: 1100, visibilityM: 4500, visKm: '4.5',
  headwindKt: 0, crosswindKt: 999, label: 'LIVE · QNH 1018 hPa', ceilingNote: 'estimated'
};
const liveSnapshot = JSON.stringify(liveWx);
const livePick = Setup.pickRandom({ weather: liveWx, rng: seeded(99) });
assert.equal(JSON.stringify(liveWx), liveSnapshot, 'supplied live weather mutated');
assert.equal(livePick.runwayId, '03', 'wind from 030 should choose runway 03');
assert.notEqual(livePick.weather, liveWx);
assert.equal(livePick.weather.source, 'live');
assert.equal(livePick.weather.label, liveWx.label);
assert.equal(livePick.weather.ceilingNote, 'estimated');
assert.deepEqual(
  { headwindKt: livePick.weather.headwindKt, crosswindKt: livePick.weather.crosswindKt },
  wxEnv.EHEHWeather.windComponents(liveWx.windDir, liveWx.windSpd, livePick.runwayId)
);
assert.ok(['ILSX', 'LOCX'].includes(livePick.variantId), 'marginal live weather should pick ILSX or LOCX');
assert.deepEqual(JSON.parse(JSON.stringify(livePick)), livePick);

// Deterministic RNG produces repeatable picks; no Math.random usage.
const a = Setup.pickRandom({ rng: seeded(12345) });
const b = Setup.pickRandom({ rng: seeded(12345) });
assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
Math.random = () => { throw new Error('Math.random called'); };
try {
  Setup.generateWeather(seeded(1));
  Setup.selectRunway(windWeather(122, 10), seeded(2));
  Setup.selectApproach(wx(2000, 6000, 15), '21', 'DENU2E', seeded(3));
  Setup.pickRandom({ rng: seeded(4) });
} finally {
  Math.random = originalRandom;
}

// Required Node export uses the same values as the browser global.
assert.equal(required.optionsForStar('DENU2E').length, 8);
assert.deepEqual(
  JSON.parse(JSON.stringify(required.optionsForStar('LNO4E'))),
  JSON.parse(JSON.stringify(Setup.optionsForStar('LNO4E')))
);

console.log('arrival setup ok');
