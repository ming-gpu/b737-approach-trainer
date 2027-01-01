// Deterministic integration replay. Synthetic inputs exercise the simulator,
// including mode changes and altitude limits. This is not a flight procedure.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require(require('node:os').homedir() + '/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright')); }

// Insert only into the local browser's test response. Run the normal physics
// at the animation loop's maximum step without rendering every frame.
function replay(runway, variant, transition, short) {
  installScenario(EHEHApproaches.buildScenario({ runway, variant, transition }));
  resetRun(true);
  const { isIls, isLoc, rnp, weather } = ACTIVE;
  const manualVs = isLoc || rnp === 'LNAV';
  if (short) {
    startShortFinal();
  } else {
    setBaro('capt', targetQnh(), { activate: true });
    if (ACTIVE.hasLoc) {
      pressXfer();
      setCrs(activeCrs());
    }
    pressMcpMode('lnav');
    pressMcpMode('vnav');
    setMcpValue('alt', 2000);
    if (isIls) {
      pressMcpMode('app');
      pressMcpMode('cmdB');
    }
    if (isLoc) pressMcpMode('vorloc');
  }

  let configured = false, descending = false, fafAltitude, invalidGuidance = false;
  const visited = new Set();
  for (let i = 0; i < 10000 && !paused && sim.phase === 'air' && (isIls || !sim.decision); i++) {
    const md = state.mcp.modes;
    visited.add(ROUTE_POINTS[sim.activeWp].id);
    if (!isIls && (md.gsCaptured || md.flareArmed || md.cmdB || md.pitchArmed === 'G/S')) invalidGuidance = true;
    if (ACTIVE.isRnp && md.locCaptured) invalidGuidance = true;
    if (!short) {
      if (!configured && sim.ilsAlong > 5 && sim.ilsAlong <= 10.5 && Math.abs(sim.locLat) < 3) {
        configured = true;
        setGear('down');
        setFlaps(30);
        setSpeedbrake('ARMED');
        setAutobrake('3');
      }
      if (configured && md.pitchMode === 'G/S' && state.mcp.spd !== 151) setMcpValue('spd', 151);
      if (configured && sim.ilsAlong <= 5.9 && fafAltitude == null) fafAltitude = sim.alt;
      if (!isIls && configured && !descending && sim.ilsAlong <= 5.96) {
        descending = true;
        setMcpValue('alt', manualVs ? 0 : 300);
        if (manualVs) {
          pressMcpMode('vsMode');
          setMcpValue('spd', 151);
          setMcpValue('vs', -Math.round(sim.gs * 5.31 / 50) * 50);
        } else if (state.mcp.modes.pitchMode === 'VNAV ALT') {
          pressMcpMode('altIntv');
        }
      }
      if (sim.baroFinal && state.mcp.alt === 300) setMcpValue('alt', 2000);
      if (manualVs && descending && i % 60 === 0) setMcpValue('vs', -Math.round(sim.gs * 5.31 / 50) * 50);
    }
    sim.t += 0.1;
    tickGear(100);
    tickFlaps(100);
    tickFlight(100);
    updateMinsState();
    checkDecisionPoint();
  }
  return {
    baroFinal: sim.baroFinal, mcpAlt: state.mcp.alt, visited: [...visited], route: ROUTE_POINTS.slice(1).map(w => w.id), fafAltitude,
    invalidGuidance, phase: sim.phase, ias: sim.ias, crossM: sim.locLat * 1852,
    wind: [weather.windDir, weather.windSpd], flare: sim.flareUsed, touchdown: sim.touchdown?.success,
    decision: !paused && !!sim.decision, paused, decisionAlt: sim.decision ? sim.decision.alt : null,
    decisionLabel: sim.decision ? sim.decision.label : null, minimumAlt: ACTIVE.decisionAltFt,
    minimumLabel: `${ACTIVE.decisionLabel} ${ACTIVE.decisionAltFt} ft`, delta: sim.alt - ACTIVE.decisionAltFt
  };
}

(async () => {
  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/snap/bin/chromium', args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    await p.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    await p.route('**/app.js*', r => r.fulfill({
      contentType: 'text/javascript',
      body: app.replace(/\binit\(\);\s*}\)\(\);/, () => 'init(); window.replay = ' + replay.toString() + ';})();')
    }));
    await p.goto(pathToFileURL(path.join(root, 'index.html')).href);
    const cases = await p.evaluate(seed => {
      Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
      const { transitionsFor } = EHEHApproaches;
      const variants = ['ILSX', 'LOCX', 'ILSY', 'LOCY', 'RNP', 'LNAV'];
      return ['03', '21'].flatMap(r => variants.flatMap(v => transitionsFor(r, v).map(t => [r, v, t.id])));
    }, 224);
    assert.equal(new Set(cases.map(c => c.join('/'))).size, 38);
    const weatherIssues = await p.evaluate(() => {
      const issues = new Set();
      for (const runway of ['03', '21']) {
        for (const { id } of EHEHApproaches.VARIANTS) {
          const scenario = EHEHApproaches.buildScenario({ runway, variant: id });
          for (let i = 0; i < 500; i++) {
            const w = EHEHApproaches.generateWeather(runway, id);
            const angle = (w.windDir - (runway === '03' ? 32 : 212)) * Math.PI / 180;
            const head = w.windSpd * Math.cos(angle), cross = w.windSpd * Math.sin(angle);
            if (!(head > 0 && Math.abs(head - w.headwindKt) <= 0.51)) issues.add('headwind');
            if (!(Math.abs(cross) <= 12 && Math.abs(cross - w.crosswindKt) <= 0.51)) issues.add('crosswind');
            if (!(w.qnh >= 990 && w.qnh <= 1030 && w.ceilingFt > scenario.ochFt && w.visibilityM >= 2200)) issues.add('weather');
          }
        }
      }
      return [...issues];
    });
    assert.deepEqual(weatherIssues, []);
    for (const route of cases) {
      for (const short of [false, true]) {
        const f = await p.evaluate(args => window.replay(...args), [...route, short]);
        const msg = JSON.stringify({ route, short, f });
        const chartMinimum = {
          '03': { ILSX: 259, ILSY: 259, LOCX: 420, LOCY: 420, RNP: 333, LNAV: 420 },
          '21': { ILSX: 246, ILSY: 246, LOCX: 500, LOCY: 500, RNP: 354, LNAV: 450 }
        }[route[0]][route[1]];
        assert.equal(f.minimumAlt, chartMinimum, msg);
        assert.ok(!f.invalidGuidance && Math.abs(f.crossM) < 60 && f.ias > 135 && f.ias < 165, msg);
        if (route[1] === 'RNP') assert.ok(f.baroFinal && f.mcpAlt === 2000, msg);
        if (!short) {
          assert.deepEqual(f.visited, f.route, msg);
          assert.ok(Math.abs(f.fafAltitude - 2000) < 120, msg);
        }
        if (route[1].startsWith('ILS')) {
          assert.ok(f.phase === 'rollout' && f.flare && f.touchdown, msg);
        } else {
          assert.ok(f.phase === 'air' && f.decision && !f.paused && Math.abs(f.decisionAlt - f.minimumAlt) <= 5 &&
            f.decisionLabel === f.minimumLabel && Math.abs(f.delta) <= 5 && !f.flare, msg);
        }
      }
    }
    console.log('6000 weather samples, ' + cases.length + ' full routes and ' + cases.length + ' short finals passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
