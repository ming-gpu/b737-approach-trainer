/* Pure Node geometry tests for the continuous EHEH arrival helper.
 * Run: node tests/arrival-route.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
for (const file of ['approaches.js', 'arrival-route.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { filename: file });
}
const A = global.EHEHApproaches;
const R = global.ArrivalRoute;
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${a} ~= ${b} (diff ${a - b})`);
const closePos = (a, b, msg) => { close(a.x, b.x, 1e-9, `${msg} x`); close(a.y, b.y, 1e-9, `${msg} y`); };
const legMag = (a, b) => ((Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI - A.VAR_DEG) % 360 + 360) % 360;
const legDist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const vec = (courseMag, distNm) => {
  const a = (courseMag + A.VAR_DEG) * Math.PI / 180;
  return { x: Math.sin(a) * distNm, y: Math.cos(a) * distNm };
};

const STARS = [
  {
    star: 'DENU2E', starName: 'DENUT 2E', inbound: 34,
    starLegs: [['DENUT', 'RIMBU', 34, 13], ['RIMBU', 'LIKDO', 74, 26], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'DENUT', 'RIMBU', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'DENUT', 'RIMBU', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'LNO4E', starName: 'LNO 4E', inbound: 13,
    starLegs: [['LNO', 'EDUMA', 13, 32], ['EDUMA', 'OSGOS', 350, 5], ['OSGOS', 'SOPVI', 350, 4]],
    starNames: ['PPOS', 'LNO', 'EDUMA', 'OSGOS', 'SOPVI', 'EHOJI'],
    connPrefix: ['PPOS', 'LNO', 'EDUMA', 'OSGOS'],
    entry: 'SOPVI', ehoji: [302, 23], entryIndex: 4
  },
  {
    star: 'HELE6E', starName: 'HELEN 6E', inbound: 357,
    starLegs: [['HELEN', 'RIMBU', 357, 11], ['RIMBU', 'LIKDO', 74, 26], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'HELEN', 'RIMBU', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'HELEN', 'RIMBU', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'LAMS4E', starName: 'LAMSO 4E', inbound: 150,
    starLegs: [['LAMSO', 'HAMZA', 150, 69], ['HAMZA', 'LIKDO', 113, 28], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'LAMSO', 'HAMZA', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'LAMSO', 'HAMZA', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'MOLI4E', starName: 'MOLIX 4E', inbound: 154,
    starLegs: [['MOLIX', 'HAMZA', 154, 72], ['HAMZA', 'LIKDO', 113, 28], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'MOLIX', 'HAMZA', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'MOLIX', 'HAMZA', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'REDF4E', starName: 'REDFA 4E', inbound: 113,
    starLegs: [['REDFA', 'HAMZA', 113, 56], ['HAMZA', 'LIKDO', 113, 28], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'REDFA', 'HAMZA', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'REDFA', 'HAMZA', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'TOPP4E', starName: 'TOPPA 4E', inbound: 172,
    starLegs: [['TOPPA', 'HAMZA', 172, 102], ['HAMZA', 'LIKDO', 113, 28], ['LIKDO', 'TUPAK', 52, 18], ['TUPAK', 'IPTAS', 112, 7]],
    starNames: ['PPOS', 'TOPPA', 'HAMZA', 'LIKDO', 'TUPAK', 'IPTAS', 'EHOJI'],
    connPrefix: ['PPOS', 'TOPPA', 'HAMZA', 'LIKDO', 'TUPAK'],
    entry: 'IPTAS', ehoji: [131, 15], entryIndex: 5
  },
  {
    star: 'OSGO2E', starName: 'OSGOS 2E', inbound: 350,
    starLegs: [['OSGOS', 'SOPVI', 350, 4]],
    starNames: ['PPOS', 'OSGOS', 'SOPVI', 'EHOJI'],
    connPrefix: ['PPOS', 'OSGOS'],
    entry: 'SOPVI', ehoji: [302, 23], entryIndex: 2
  }
];
const BRANCHES = [];
for (const star of STARS) {
  for (const runway of ['03', '21']) {
    BRANCHES.push(Object.assign({}, star, {
      runway,
      transition: star.entry + (runway === '03' ? '2D' : '2F')
    }));
  }
}

const REQUIRED_KEYS = ['id', 'name', 'courseMag', 'distNm', 'altFt', 'chartAltFt', 'chartAltRule',
  'alt', 'pos', 'faf', 'step', 'runway', 'vector', 'label'];
function assertRouteShape(point, label) {
  for (const key of REQUIRED_KEYS) assert.ok(Object.hasOwn(point, key), `${label} missing ${key}`);
  assert.equal(typeof point.name, 'string', `${label} name`);
  assert.equal(typeof point.id, 'string', `${label} id`);
  assert.equal(typeof point.pos.x, 'number', `${label} pos.x`);
  assert.equal(typeof point.pos.y, 'number', `${label} pos.y`);
  assert.equal(typeof point.altFt, 'number', `${label} altFt`);
  assert.ok(Number.isFinite(point.altFt), `${label} altFt finite`);
  assert.equal(typeof point.label.dx, 'number', `${label} label.dx`);
  assert.equal(typeof point.label.dy, 'number', `${label} label.dy`);
  assert.ok(point.label.anchor === 'start' || point.label.anchor === 'end', `${label} label.anchor`);
}

const variants = A.VARIANTS.map((v) => v.id);
const weathers = ['clear', 'marginal', 'fog', 'gust', 'cold'];
let cases = 0;

for (const spec of BRANCHES) {
  const transition = spec.transition;
  for (const variant of variants) {
    const valid = A.transitionsFor(spec.runway, variant).some((t) => t.id === transition);
    if (!valid) continue;
    for (const preset of weathers) {
      const weather = A.exerciseWeather(spec.runway, variant, preset);
      const p = A.buildScenario({ runway: spec.runway, variant, transition, weather });
      const before = JSON.stringify(p);
      const out = R.build(p, { starId: spec.star });
      assert.equal(JSON.stringify(p), before, 'build must not mutate input scenario');
      cases++;
      const tag = `${spec.star}/${spec.runway}/${variant}/${transition}/${preset}`;

      assert.equal(out.star, spec.star, `${tag} star`);
      assert.equal(out.starName, spec.starName, `${tag} starName`);
      assert.equal(out.entryIndex, spec.entryIndex, `${tag} entryIndex`);
      assert.equal(out.entryIndex, out.starRoute.findIndex((q) => q.name === spec.entry), `${tag} starRoute entry index`);
      assert.equal(out.entryIndex, out.connected.findIndex((q) => q.name === spec.entry), `${tag} connected entry index`);
      assert.deepEqual(out.inbound.map((q) => q.name), ['PPOS', spec.starNames[1]], `${tag} inbound names`);
      assert.deepEqual(out.starRoute.map((q) => q.name), spec.starNames, `${tag} starRoute names`);
      assert.deepEqual(
        out.connected.map((q) => q.name),
        spec.connPrefix.concat(p.routePoints.map((q) => q.name)),
        `${tag} connected names`
      );
      const all = [...out.inbound, ...out.starRoute, ...out.connected];
      all.forEach((q, i) => assertRouteShape(q, `${tag} point ${i}`));

      // Exact approach entry and original approach suffix.
      closePos(out.starRoute[out.entryIndex].pos, p.routePoints[0].pos, `${tag} star entry pos`);
      assert.deepEqual(out.connected.slice(out.entryIndex), p.routePoints, `${tag} connected approach suffix`);
      assert.equal(out.connected.filter((q) => q.name === spec.entry).length, 1, `${tag} duplicate entry`);
      assert.equal(out.connected.some((q) => q.name === 'EHOJI'), false, `${tag} EHOJI leaked into connected`);

      // Build back from exact entry position on true chart tracks (mag + 3E).
      const entryPos = p.routePoints[0].pos;
      for (const [from, to, courseMag, distNm] of spec.starLegs) {
        const a = out.starRoute.find((q) => q.name === from);
        const b = out.starRoute.find((q) => q.name === to);
        close(legDist(a.pos, b.pos), distNm, 1e-8, `${tag} ${from}->${to} dist`);
        close(((legMag(a.pos, b.pos) - courseMag + 540) % 360) - 180, 0, 1e-8, `${tag} ${from}->${to} course`);
        const targetPoint = to === spec.entry ? out.starRoute[out.entryIndex] : b;
        assert.equal(targetPoint.courseMag, courseMag, `${tag} ${to} courseMag`);
        assert.equal(targetPoint.distNm, distNm, `${tag} ${to} distNm`);
      }
      closePos(out.starRoute[out.entryIndex].pos, entryPos, `${tag} entry exact`);

      // Synthetic inbound extends 18 NM before the STAR start on the initial track.
      const ppos = out.inbound[0];
      const starStart = out.inbound[1];
      assert.equal(ppos.name, 'PPOS');
      assert.equal(ppos.courseMag, null);
      assert.equal(ppos.distNm, null);
      close(legDist(ppos.pos, starStart.pos), 18, 1e-8, `${tag} inbound dist`);
      close(((legMag(ppos.pos, starStart.pos) - spec.inbound + 540) % 360) - 180, 0, 1e-8, `${tag} inbound course`);
      assert.equal(starStart.courseMag, spec.inbound, `${tag} STAR start inbound course`);
      assert.equal(starStart.distNm, 18, `${tag} STAR start inbound dist`);

      // Published EHOJI leg continues after entry in starRoute.
      const entryStar = out.starRoute[out.entryIndex];
      const ehoji = out.starRoute[out.starRoute.length - 1];
      assert.equal(ehoji.name, 'EHOJI');
      assert.equal(ehoji.courseMag, spec.ehoji[0], `${tag} EHOJI course`);
      assert.equal(ehoji.distNm, spec.ehoji[1], `${tag} EHOJI dist`);
      close(legDist(entryStar.pos, ehoji.pos), spec.ehoji[1], 1e-8, `${tag} EHOJI range`);
      close(((legMag(entryStar.pos, ehoji.pos) - spec.ehoji[0] + 540) % 360) - 180, 0, 1e-8, `${tag} EHOJI track`);

      // Chart constraints: only DENUT max FL180 on the STAR; approach keeps its own.
      const denut = out.starRoute.find((q) => q.name === 'DENUT');
      if (denut) {
        assert.equal(denut.chartAltFt, 18000, `${tag} DENUT chart alt`);
        assert.equal(denut.chartAltRule, 'max', `${tag} DENUT rule`);
        assert.equal(denut.alt, '≤ FL180', `${tag} DENUT label`);
      }
      for (const q of out.starRoute) {
        if (q.name === 'DENUT') continue;
        assert.equal(q.chartAltFt, null, `${tag} synthetic STAR restriction ${q.name}`);
        assert.equal(q.chartAltRule, null, `${tag} synthetic STAR rule ${q.name}`);
        assert.equal(q.alt, '', `${tag} synthetic STAR alt label ${q.name}`);
      }
      assert.deepEqual(out.connected.slice(out.entryIndex).map((q) => [q.chartAltFt, q.chartAltRule, q.alt]),
        p.routePoints.map((q) => [q.chartAltFt, q.chartAltRule, q.alt]), `${tag} approach restrictions preserved`);

      // Altitude profile: QNH-adjusted FL120 at PPOS, FL100 at STAR start, FL070 entry, original approach after.
      const qnhOffset = (p.qnh - 1013) * 30;
      const adjust = (ft) => ft + qnhOffset;
      close(ppos.altFt, adjust(12000), 1e-6, `${tag} PPOS alt`);
      close(starStart.altFt, adjust(10000), 1e-6, `${tag} STAR start alt`);
      close(entryStar.altFt, adjust(7000), 1e-6, `${tag} STAR entry alt`);
      close(out.connected[out.entryIndex].altFt, p.routePoints[0].altFt, 1e-9, `${tag} connected entry alt`);
      const intermediates = out.starRoute.slice(2, out.entryIndex);
      for (let i = 1; i < intermediates.length; i++) {
        assert.ok(intermediates[i].altFt < intermediates[i - 1].altFt, `${tag} STAR descent monotonic`);
      }
      if (intermediates.length) {
        assert.ok(intermediates[0].altFt < adjust(10000), `${tag} FIRST intermediate below FL100`);
        assert.ok(intermediates[intermediates.length - 1].altFt > adjust(7000), `${tag} last intermediate above FL070`);
      }
      assert.ok(out.starRoute.slice(1).every((q) => q.altFt <= adjust(10000) + 1, `${tag} STAR at/below FL100`));
      assert.ok(out.starRoute.every((q) => q.name !== 'DENUT' || q.altFt <= 18000, `${tag} DENUT max FL180`));

      // Full scenario.start shape at PPOS: 250 KIAS, level FL120 (STD), adjusted for QNH.
      assert.deepEqual(Object.keys(out.start).sort(),
        ['altFt', 'dist', 'hdg', 'ias', 'mcpAlt', 'vs', 'wp', 'x', 'y'], `${tag} start keys`);
      closePos({ x: out.start.x, y: out.start.y }, ppos.pos, `${tag} start pos`);
      close(out.start.altFt, adjust(12000), 1e-6, `${tag} start alt`);
      assert.equal(out.start.ias, 250, `${tag} start ias`);
      assert.equal(out.start.hdg, spec.inbound, `${tag} start hdg`);
      assert.equal(out.start.vs, 0, `${tag} start vs`);
      assert.equal(out.start.mcpAlt, 12000, `${tag} start mcpAlt`);
      assert.equal(out.start.wp, 1, `${tag} start wp`);
      close(out.start.dist, 18, 1e-8, `${tag} start dist`);

      // remaining(): along-track from current leg/activeWp, signed negative after passing.
      const route = out.connected;
      const cum = [0];
      for (let i = 1; i < spec.starNames.length; i++) {
        const a = out.starRoute[i - 1].pos, b = out.starRoute[i].pos;
        cum.push(cum[i - 1] + legDist(a, b));
      }
      const target = out.entryIndex;
      const startSim = { x: ppos.pos.x, y: ppos.pos.y, activeWp: 1 };
      close(R.remaining(route, startSim, target), cum[target], 1e-8, `${tag} remaining at PPOS to entry`);
      close(R.remaining(route, startSim, 1), 18, 1e-8, `${tag} remaining at PPOS to STAR start`);
      // 6 NM along PPOS -> DENUT/LNO.
      const leg0 = vec(spec.inbound, 6);
      const onLeg = { x: ppos.pos.x + leg0.x, y: ppos.pos.y + leg0.y, activeWp: 1 };
      close(R.remaining(route, onLeg, target), cum[target] - 6, 1e-8, `${tag} remaining mid-inbound`);
      // At entry with activeWp still entry: zero; one leg past: negative distance back to entry.
      const atEntry = { x: entryStar.pos.x, y: entryStar.pos.y, activeWp: target };
      close(R.remaining(route, atEntry, target), 0, 1e-8, `${tag} remaining at entry`);
      const nextLeg = route[target + 1];
      const dx = nextLeg.pos.x - entryStar.pos.x, dy = nextLeg.pos.y - entryStar.pos.y;
      const nlen = Math.hypot(dx, dy);
      const passed = { x: entryStar.pos.x + dx / nlen, y: entryStar.pos.y + dy / nlen, activeWp: target + 1 };
      close(R.remaining(route, passed, target), -1, 1e-8, `${tag} remaining passed entry negative`);
      close(R.remaining(route, passed, target + 1), nlen - 1, 1e-8, `${tag} remaining next fix`);
      // Target behind active waypoint stays negative along-track.
      const beforeEntry = { x: route[target - 1].pos.x, y: route[target - 1].pos.y, activeWp: target };
      const behind = R.remaining(route, beforeEntry, target - 1);
      assert.ok(Math.abs(behind) < 1e-8, `${tag} remaining at previous fix`);
      assert.ok(R.remaining(route, passed, target - 1) < 0, `${tag} remaining behind target negative`);
    }
  }
}
const customP = A.buildScenario({ runway: '21', variant: 'ILSX', transition: 'IPTAS2F', weather: A.exerciseWeather('21', 'ILSX', 'clear') });
const customR = R.build(customP, { startNm: 22, starId: 'TOPP4E' });
assert.equal(customR.startNm, 22);
assert.equal(customR.star, 'TOPP4E');
assert.equal(customR.starName, 'TOPPA 4E');
assert.equal(customR.connected.custom, undefined);
assert.equal(customR.inbound[0].name, 'PPOS');
assert.equal(customR.inbound[1].name, 'TOPPA');
close(legDist(customR.inbound[0].pos, customR.inbound[1].pos), 22, 1e-9, 'custom inbound distance');
assert.equal(customR.inbound[0].altFt, 12210);
closePos(customR.starRoute[customR.entryIndex].pos, customP.routePoints[0].pos, 'custom start keeps exact entry position');

// Shared entry fixes: explicit STAR selection must not collapse to the default.
const sharedP = A.buildScenario({ runway: '21', variant: 'ILSX', transition: 'IPTAS2F', weather: A.exerciseWeather('21', 'ILSX', 'clear') });
assert.equal(R.build(sharedP).star, 'DENU2E', 'legacy inference still defaults IPTAS to DENU2E');
assert.equal(R.build(sharedP, { starId: 'HELE6E' }).star, 'HELE6E');
assert.equal(R.build(sharedP, { starId: 'HELE6E' }).inbound[1].name, 'HELEN');
assert.throws(() => R.build(sharedP, { starId: 'LNO4E' }), /does not match SOPVI/);
assert.throws(() => R.build(sharedP, { starId: 'NOPE' }), /unknown STAR/);
assert.ok(cases >= 64, `expected all valid variants exercised, got ${cases}`);
console.log(`ArrivalRoute geometry: ${cases} scenarios across all valid variants/weathers passed`);
