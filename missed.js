/* Eindhoven missed approach. Local NM, x east/y north. Published fixes,
 * courses, turn directions, altitude constraints and hold data come from the
 * FMC missed approach legs in approaches.js. Arcs and hold entry are trainer
 * geometry built from the catalog data. */
(function (global) {
  'use strict';

  function catalogPlan(approach) {
    if (approach && approach.missedApproach && Array.isArray(approach.missedApproach.legs)) {
      return approach.missedApproach;
    }
    const api = global.EHEHApproaches;
    if (api && typeof api.missedApproach === 'function') {
      const runwayId = approach && (approach.runwayId || (approach.runway && approach.runway.id));
      if (runwayId) return api.missedApproach(runwayId, approach.variant || 'ILSX');
    }
    throw new Error('MissedApproach.build requires catalog missed approach legs');
  }

  function formatAltFt(altFt) {
    return altFt >= 10000 ? `FL${String(Math.round(altFt / 100)).padStart(3, '0')}` : String(Math.round(altFt));
  }

  function targetLabel(plan, index) {
    const leg = index === 0 ? plan.initialLeg : plan.holdLeg;
    return `${leg.name} ${formatAltFt(leg.altFt)}`;
  }

  function activeLeg(plan, nav) {
    const initial = !nav || nav.leg === 1;
    const leg = initial ? plan.initialLeg : plan.holdLeg;
    return {
      index: initial ? 0 : plan.legs.length - 1,
      leg,
      name: leg.name,
      fix: leg.fix,
      altFt: leg.altFt,
      altRule: leg.altRule,
      altLabel: formatAltFt(leg.altFt),
      targetLabel: targetLabel(plan, initial ? 0 : 1),
      pos: initial ? plan.fix : plan.ehoji
    };
  }

  function build(approach, runway) {
    const plan = catalogPlan(approach);
    const legs = plan.legs;
    const initialLeg = legs[0];
    const holdLeg = legs[legs.length - 1];
    const holdData = plan.hold;
    const geometry = plan.trainer;
    const turn = initialLeg.distNm;
    const holdAlong = geometry.holdAlongThrNm;
    const side = geometry.holdSide;
    const radius = geometry.radiusNm;
    const outbound = holdData.outboundDistNm;
    const points = [runway.fromRunway(0, 0), runway.fromRunway(turn, 0)];
    const fix = points[1];
    const ehoji = runway.fromRunway(holdAlong, 0);
    const add = (along, cross) => points.push(runway.fromRunway(holdAlong + side * along, side * cross));

    // Fly over the turn fix before rolling into the published turn, then
    // follow the tangent to the hold fix. The same samples drive guidance and MAP.
    function reversal(distance, direction, append) {
      const sweep = Math.PI + 2 * Math.atan(radius / distance);
      for (let i = 1; i <= 36; i++) {
        const a = sweep * i / 36;
        append(radius * Math.sin(a), direction * radius * (1 - Math.cos(a)));
      }
      points.push(ehoji);
    }
    const turnDirection = initialLeg.turnDirection === 'left' ? -1 : 1;
    reversal(turn - holdAlong, turnDirection, (a, c) => points.push(runway.fromRunway(turn + a, c)));
    const arrival = points.length - 1;
    // Approaching from the north, use a simplified parallel entry.
    if (geometry.parallelEntry) {
      add(-outbound, 0);
      reversal(outbound, 1, (a, c) => add(-outbound - a, -c));
    }
    const loop = points.length - 1;
    // EHEH STAR 1. Left turns, 212° outbound, 032° inbound.
    for (let i = 1; i <= 24; i++) {
      const a = Math.PI * i / 24;
      add(radius * Math.sin(a), -radius * (1 - Math.cos(a)));
    }
    const outboundStart = points.length - 1;
    add(-outbound, -2 * radius);
    for (let i = 1; i <= 24; i++) {
      const a = Math.PI * i / 24;
      add(-outbound - radius * Math.sin(a), -radius * (1 + Math.cos(a)));
    }
    points.push(ehoji);
    return {
      points, fix, ehoji, arrival, loop, outboundStart, turn,
      name: initialLeg.name, fixName: initialLeg.name, holdName: holdLeg.name,
      initialLeg, holdLeg, legs, hold: holdData,
      initialAltFt: initialLeg.altFt, holdAltFt: holdLeg.altFt
    };
  }

  function projectLeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / length;
    return { length, along, ux: dx / length, uy: dy / length };
  }

  function advance(plan, sim) {
    const p = plan.points;
    const nav = sim.missedNav;
    if (nav.leg === 1 && sim.runwayAlongNm < plan.turn) return;
    // Sequence by crossing the end plane. Limit catch-up to avoid jumping
    // between adjacent parts of a reversal after heading intervention.
    const leg = projectLeg(sim, p[nav.leg - 1], p[nav.leg]);
    const d = Math.hypot(sim.x - p[nav.leg].x, sim.y - p[nav.leg].y);
    if (leg.along < leg.length || d > 0.8) return;
    if (nav.leg === plan.arrival) nav.arrivalError = d;
    if (nav.leg === p.length - 1) {
      nav.leg = plan.loop + 1;
      nav.laps++;
    } else nav.leg++;
  }

  function target(plan, sim) {
    const p = plan.points;
    let i = sim.missedNav.leg;
    const leg = projectLeg(sim, p[i - 1], p[i]);
    let look = Math.max(0.35, sim.gs / 3600 * 10);
    if (i === 1) return {
      x: plan.fix.x + leg.ux * (sim.runwayAlongNm + look - plan.turn),
      y: plan.fix.y + leg.uy * (sim.runwayAlongNm + look - plan.turn)
    };
    let along = Math.max(0, Math.min(leg.length, leg.along));
    for (;;) {
      const l = projectLeg(sim, p[i - 1], p[i]);
      if (along + look <= l.length) return {
        x: p[i - 1].x + l.ux * (along + look),
        y: p[i - 1].y + l.uy * (along + look)
      };
      look -= l.length - along;
      along = 0;
      if (++i === p.length) i = plan.loop + 1;
    }
  }

  function phase(plan, nav) {
    if (nav.leg === 1) return 'INITIAL MISSED';
    if (nav.leg <= plan.arrival) return `TO ${plan.holdName}`;
    if (nav.leg <= plan.loop) return 'HOLD ENTRY';
    return nav.leg <= plan.outboundStart + 1 ? 'HOLD OUTBOUND' : 'HOLD INBOUND';
  }

  global.MissedApproach = {
    build, advance, target, phase, activeLeg, targetLabel, formatAltFt
  };
})(window);
