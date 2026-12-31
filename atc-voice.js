/* Pre-rendered ATC radio phraseology paths and selection helpers.
 * Sound files live under assets/atc/<voice>/ and are generated offline;
 * this module only builds deterministic paths for the current flight state.
 */
(function (global) {
  'use strict';

  const VOICES = Object.freeze({
    control: 'voice_t3pmp5gqydw8',
    arrival: 'voice_sdvcsdf5zt5o',
    tower: 'voice_3uflvbvdciap',
    ground: 'voice_ywhx4zazisz8',
    pilot: 'voice_tjhal8h8yp4a'
  });

  const BASE = 'assets/atc/';
  const clampInt = (value, min, max) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)));

  function path(role, name) {
    return BASE + role + '/' + name + '.mp3';
  }

  function pad3(value) {
    return String(clampInt(value, 0, 359)).padStart(3, '0');
  }

  function comboKey(starId, runwayId, variantId) {
    return `${starId}-${runwayId}-${variantId}`;
  }

  function qnhValue(value) {
    return clampInt(value, 850, 1085);
  }

  function windSpeed(value) {
    return clampInt(value, 0, 150);
  }

  function windDirection(value) {
    return ((clampInt(value, 0, 999) % 360) + 360) % 360;
  }

  function flightLevel(value) {
    return clampInt(value, 0, 150);
  }

  const files = Object.freeze({
    starClear: (starId, runwayId) => path('control', `star-clear-${starId}-${runwayId}`),
    starReadback: (starId, runwayId) => path('pilot', `star-readback-${starId}-${runwayId}`),
    handoffArrival: () => path('control', 'handoff-arrival'),
    handoffArrivalPilot: () => path('pilot', 'handoff-arrival'),
    checkinArrival: (level) => path('pilot', `checkin-arrival-fl${flightLevel(level)}`),
    expect: (combo) => path('arrival', `expect-${combo}`),
    expectReadback: (combo) => path('pilot', `expect-readback-${combo}`),
    clearanceBase: (combo) => path('arrival', `clearance-base-${combo}`),
    clearanceBasePilot: (combo) => path('pilot', `clearance-base-${combo}`),
    qnh: (qnh) => path('arrival', `qnh-${qnhValue(qnh)}`),
    qnhPilot: (qnh) => path('pilot', `qnh-pilot-${qnhValue(qnh)}`),
    handoffTower: () => path('arrival', 'handoff-tower'),
    handoffTowerPilot: () => path('pilot', 'handoff-tower'),
    finalCheckin: (runwayId) => path('pilot', `final-${runwayId}`),
    landingWind: (windDir) => path('tower', `landing-wind-${pad3(windDirection(windDir))}`),
    landingFinal: (runwayId, windSpd) => path('tower', `landing-final-${runwayId}-${windSpeed(windSpd)}`),
    landingReadback: (runwayId) => path('pilot', `landing-readback-${runwayId}`),
    vacate: (exitId) => path('tower', `vacate-${exitId}`),
    vacatePilot: (exitId) => path('pilot', `vacate-${exitId}`),
    taxi: (runwayId, exitId, standId) => path('ground', `taxi-${runwayId}-${exitId}-${standId}`),
    taxiPilot: (runwayId, exitId, standId) => path('pilot', `taxi-${runwayId}-${exitId}-${standId}`),
    parked: (standId) => path('ground', `parked-${standId}`),
    parkedPilot: (standId) => path('pilot', `parked-${standId}`),
    bypass: (role) => path(role, 'bypass'),
    bypassPilot: () => path('pilot', 'bypass'),
    missedAck: (role) => path(role, 'missed-ack'),
    missedReadback: () => path('pilot', 'missed-readback'),
    missedReport: () => path('pilot', 'missed-report')
  });

  function context(input) {
    const i = input || {};
    const p = i.p || {};
    const route = i.route || {};
    const taxi = i.taxi || i.sim && i.sim.taxi || null;
    return {
      p,
      route,
      taxi,
      runwayId: p.runwayId || taxi && taxi.runwayId || '21',
      starId: route.star || 'DENU2E',
      variantId: p.variant || 'ILSX',
      combo: comboKey(route.star || 'DENU2E', p.runwayId || taxi && taxi.runwayId || '21', p.variant || 'ILSX')
    };
  }

  function callClips(input) {
    const i = input || {};
    const c = context(i);
    const stage = String(i.stage || '');
    const role = i.role || 'arrival';
    switch (stage) {
      case 'star':
        return [files.starClear(c.starId, c.runwayId)];
      case 'handoff':
        return [files.handoffArrival()];
      case 'expect':
        return [files.expect(c.combo)];
      case 'clearance':
        return [files.clearanceBase(c.combo), files.qnh(c.p.qnh)];
      case 'tower':
        return [files.handoffTower()];
      case 'landing':
        return [files.landingWind(c.p.windDir), files.landingFinal(c.runwayId, c.p.windSpd)];
      case 'vacate':
        return c.taxi ? [files.vacate(c.taxi.exit)] : [];
      case 'taxi':
        return c.taxi ? [files.taxi(c.taxi.runwayId || c.runwayId, c.taxi.exit, c.taxi.stand)] : [];
      case 'parked':
        return c.taxi ? [files.parked(c.taxi.stand)] : [];
      case 'bypass':
        return [files.bypass(role)];
      case 'missed_ack':
        return [files.missedAck(role)];
      default:
        return [];
    }
  }

  function replyClips(input) {
    const i = input || {};
    const c = context(i);
    const stage = String(i.stage || '');
    switch (stage) {
      case 'star':
        return [files.starReadback(c.starId, c.runwayId)];
      case 'handoff':
        return [files.handoffArrivalPilot()];
      case 'expect':
        return [files.expectReadback(c.combo)];
      case 'clearance':
        return [files.clearanceBasePilot(c.combo), files.qnhPilot(c.p.qnh)];
      case 'tower':
        return [files.handoffTowerPilot()];
      case 'landing':
        return [files.landingReadback(c.runwayId)];
      case 'vacate':
        return c.taxi ? [files.vacatePilot(c.taxi.exit)] : [];
      case 'taxi':
        return c.taxi ? [files.taxiPilot(c.taxi.runwayId || c.runwayId, c.taxi.exit, c.taxi.stand)] : [];
      case 'parked':
        return c.taxi ? [files.parkedPilot(c.taxi.stand)] : [];
      case 'bypass':
        return [files.bypassPilot()];
      case 'missed_ack':
        return [files.missedReadback()];
      default:
        return [];
    }
  }

  function checkinClip(level) {
    return files.checkinArrival(level);
  }

  function finalClip(runwayId) {
    return files.finalCheckin(runwayId);
  }

  function missedReportClip() {
    return files.missedReport();
  }

  global.AtcVoice = {
    VOICES,
    BASE,
    files,
    comboKey,
    callClips,
    replyClips,
    checkinClip,
    finalClip,
    missedReportClip,
    qnhValue,
    windSpeed,
    windDirection,
    flightLevel
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = global.AtcVoice;
})(typeof window !== 'undefined' ? window : globalThis);
