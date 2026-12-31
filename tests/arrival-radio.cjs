// Fly the complete approach using the trainer's own clock, LNAV and VNAV.
// Only the crew actions are scripted. No direct writes to position or time jumps.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

function replay(index, skipApproach) {
  const click = selector => document.querySelector(selector).click();
  const log = [];
  function readback() {
    click('#atcBtn');
    const qnh = document.getElementById('readQnh');
    if (qnh) {
      qnh.value = '999';
      click('[data-radio="readback"]');
      if (sim.radio.approachCleared) throw Error('Wrong pressure accepted');
      qnh.value = String(ACTIVE.qnh);
    }
    click('[data-radio="readback"]');
    click('#arrivalClose');
  }
  function execute(approach) {
    const r = sim.radio;
    r.starActive = true;
    r.executed = approach;
    replaceArrivalRoute(ArrivalRadio.points(r));
  }
  function advance() {
    sim.t += 0.1;
    tickGear(100);
    tickFlaps(100);
    tickFlight(100);
    checkDecisionPoint();
    ArrivalRadio.step(ACTIVE, sim);
  }
  click('#atcBtn');
  for (let n = 0; n < index; n++) {
    click('#atcBtn');
    click('[data-radio="next"]');
  }
  const r = sim.radio;
  const fixes = new Set();
  for (let i = 0; i < 18000; i++) {
    advance();
    fixes.add(ROUTE_POINTS[sim.activeWp].name);
    if (r.pending) {
      log.push({stage:r.stage, t:Math.round(sim.t), next:ROUTE_POINTS[sim.activeWp].name,
        dist:+sim.nextDist.toFixed(2), toEntry:+r.toEntry.toFixed(2),
        alt:Math.round(indicatedAltFt()), final:+sim.ilsAlong.toFixed(2)});
      if (r.stage === 'bypass') break;
      readback();
      if (r.stage === 'star') {
        execute(false);
        setMcpValue('alt',10000);
        pressMcpMode('vnav');
      } else if (r.stage === 'expect') {
        setMcpValue('alt',7000);
        if (!skipApproach) execute(true);
      } else if (r.stage === 'clearance' && !skipApproach) {
        setMcpValue('alt',2000);
        if (ACTIVE.hasLoc) { pressXfer(); setCrs(activeCrs()); }
      } else if (r.stage === 'landing') break;
    }
    if (r.executed && sim.activeWp > r.entryIndex) {
      if (state.baro.captStd && sim.activeWp > ROUTE_POINTS.findIndex(w => w.name === ACTIVE.legacyQnhSwitch)) {
        setBaro('capt',ACTIVE.qnh); setBaro('fo',ACTIVE.qnh);
        if (ACTIVE.isRnp) {
          state.efis.minsActive = true;
          state.efis.minsMode = 'BARO';
          state.efis.minsBaro = ACTIVE.decisionAltFt;
          state.nav.verified = true;
        }
      }
      const md = state.mcp.modes;
      if (ACTIVE.hasLoc && !md.app && !md.vorloc && !md.locCaptured && sim.ilsAlong < 15 && Math.abs(sim.runwayCrossNm)<4) {
        pressMcpMode(ACTIVE.isIls ? 'app' : 'vorloc');
      }
    }
    if (sim.phase !== 'air') break;
  }
  return {log, fixes:[...fixes], cleared:r.cleared, stage:r.stage, route:ROUTE_POINTS.map(q=>q.name)};
}

(async () => {
  const root = path.resolve(__dirname, '..');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
    const app = fs.readFileSync(path.join(root,'app.js'),'utf8');
    await page.route('**/app.js', r => r.fulfill({ contentType:'text/javascript',
      body:app.replace('  init();', () => `  init(); window.replay = ${replay.toString()};`) }));
    for (let i = 0; i < 7; i++) {
      await page.goto(pathToFileURL(path.join(root,'index.html')).href);
      const result = await page.evaluate(n => replay(n%6,n===6),i);
      const stages = result.log.map(m=>m.stage);
      console.log(i, result.log.map(m=>`${m.stage}@${m.t}s ${m.next} ${m.alt}ft`).join(' / '));
      if (i===6) {
        assert.equal(result.stage,'bypass');
        assert.equal(result.route.at(-1),'EHOJI');
        continue;
      }
      assert.deepEqual(stages,['star','handoff','expect','clearance','tower','landing'],JSON.stringify(result));
      const [star,handoff,expect,clearance,tower,landing] = result.log;
      assert.ok(star.t >= 25 && star.dist <= 14 && Math.abs(star.alt-12000)<30);
      assert.ok(handoff.toEntry<=36 && expect.toEntry>25 && expect.t-handoff.t>=10);
      assert.ok(clearance.toEntry<=12 && clearance.toEntry>10 && clearance.t-expect.t>180);
      assert.ok(tower.final<=8 && landing.final<=5 && result.cleared);
      assert.deepEqual(result.fixes.slice(0,4),star.next==='DENUT'
        ? ['DENUT','RIMBU','LIKDO','TUPAK'] : ['LNO','EDUMA','OSGOS','SOPVI']);
    }
  } finally { await browser.close(); }
})().catch(err=>{ console.error(err); process.exitCode=1; });
