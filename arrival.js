// EHEH AD 2.22, STAR 1 and the IACs define the geometry. Controller timing is
// a scenario choice, measured along the route and radio state.
window.ArrivalRadio = (() => {
  const el = id => document.getElementById(id);
  const dialog = el('arrivalDialog'), setupDialog = el('setupDialog');
  const button = el('atcBtn'), rate = el('arrivalRate');
  const frequency = {
    control: '125.750',
    arrival: '124.530',
    tower: '131.005',
    ground: '121.930'
  };
  const station = {
    control: `Amsterdam Control · ${frequency.control}`,
    arrival: `Eindhoven Arrival · ${frequency.arrival}`,
    tower: `Eindhoven Tower · ${frequency.tower}`,
    ground: `Eindhoven Ground · ${frequency.ground}`
  };
  const stationRole = from => from === station.control ? 'control'
    : from === station.arrival ? 'arrival'
      : from === station.tower ? 'tower'
        : from === station.ground ? 'ground' : 'arrival';
  const stageStation = stage => {
    if (stage === 'inbound' || stage === 'star') return station.control;
    if (stage === 'handoff' || stage === 'checkin' || stage === 'expect' || stage === 'clearance') return station.arrival;
    if (stage === 'tower' || stage === 'final' || stage === 'vacate' || stage === 'landing') return station.tower;
    if (stage === 'ground_handoff' || stage === 'taxi' || stage === 'parked') return station.ground;
    return null;
  };
  const freqForStation = label => {
    if (label === station.control) return frequency.control;
    if (label === station.arrival) return frequency.arrival;
    if (label === station.tower) return frequency.tower;
    if (label === station.ground) return frequency.ground;
    return null;
  };
  const initialCom = () => ({ active: frequency.control, standby: frequency.arrival });
  const comActive = () => {
    if (!api || typeof api.comActive !== 'function') return null;
    const v = api.comActive();
    return v == null ? null : String(v).trim();
  };
  let api, cdu, route, assignment, lastRadio, lastPaused, lastCduSig, displayedSecond, speed = 1;
  let setupWasRunning = false, setupCanCancel = false;
  const setup = {
    mode: 'random', wxMode: 'random', baseWeather: null, randomConfig: null, manualWeather: null,
    liveLoading: false, error: '', req: 0,
    manual: { starId: 'DENU2E', runwayId: '21', variantId: 'ILSX' }
  };

  const esc = value => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function buildAssignment(p) {
    const c = p.arrivalConfig;
    return EHEHApproaches.buildScenario({
      runway: c.runwayId, variant: c.variantId, transition: c.transitionId, weather: p.weather
    });
  }
  function startConfig(config) {
    if (!config) return;
    const p = config.scenario;
    const launch = ArrivalRoute.build(p, { startNm: config.startNm, starId: config.starId });
    const plan = { weightKg: 65752, flaps: 30, vref: 146, autobrake: '3' };
    if (dialog.open) dialog.close();
    if (setupDialog.open) setupDialog.close();
    const c = {
      mode: config.mode, hidden: !!config.hidden,
      starId: config.starId, starName: config.starName, entryFix: config.entryFix,
      runwayId: config.runwayId, variantId: config.variantId, variantLabel: config.variantLabel,
      transitionId: config.transitionId, transitionName: config.transitionName,
      approachLabel: config.approachLabel, startNm: config.startNm
    };
    api.start({
      ...p, arrivalConfig: c, start: launch.start,
      routePoints: launch.inbound, plan, procedural: true
    });
  }
  function reset(p) {
    cdu?.destroy();
    cdu = null;
    lastRadio = null;
    lastPaused = null;
    speed = 1;
    rate.textContent = '1×';
    rate.hidden = !p.arrivalConfig;
    button.textContent = p.arrivalConfig ? 'ATC / CDU' : 'Flight setup';
    button.title = p.arrivalConfig ? 'Radio log and flight management computer' : 'Open arrival setup';
    button.classList.remove('pending');
    const notice = el('atcNotice');
    if (notice) notice.hidden = true;
    if (!p.arrivalConfig) return null;
    const cfg = p.arrivalConfig;
    assignment = buildAssignment(p);
    route = ArrivalRoute.build(assignment, { startNm: cfg.startNm, starId: cfg.starId });
    return {
      stage: 'inbound', station: station.control,
      star: route.star, starName: route.starName, startNm: cfg.startNm,
      starIssued: false, executed: false, starActive: false, cleared: false, expected: false,
      approachCleared: false, taxiCleared: false, landingViolation: false,
      routeEnd: false, bypass: false,
      log: [], pending: null, suggestions: [], correctReply: null,
      callText: '', changed: 0, waitingCom: null, waitingStation: null,
      entryIndex: route.entryIndex, toEntry: null, chimes: 0
    };
  }
  function points(r) {
    if (!r.starActive) return route.inbound;
    return r.executed ? route.connected : route.starRoute;
  }
  function setSpeed(n) {
    speed = n;
    rate.textContent = `${n}×`;
  }
  function speak(paths) {
    if (api && api.voice && paths && paths.length) api.voice(paths);
  }
  function logPilot(sim, text) {
    sim.radio.log.push({ time: sim.t, station: 'Ryanair 4821', text });
  }
  function transmit(sim, stage, from, text, correct) {
    const r = sim.radio;
    r.stage = stage;
    if (stage === 'star') r.starIssued = true;
    r.changed = sim.t;
    r.station = from;
    r.callText = text;
    r.pending = correct || null;
    r.correctReply = correct || null;
    r.waitingCom = null;
    r.waitingStation = null;
    r.suggestions = correct ? [{ text: correct, correct: true }] : [];
    r.log.push({ time: sim.t, station: from, text });
    r.chimes = (r.chimes || 0) + 1;
    if (correct) setSpeed(1);
    paint();
    const { p } = api.current();
    speak(AtcVoice.callClips({ stage, role: stationRole(from), p, route, taxi: sim.taxi }));
    api.refresh();
  }
  function respond(index) {
    const { sim } = api.current();
    const r = sim.radio;
    if (!r || !r.pending || api.paused()) return;
    const suggestion = r.suggestions && r.suggestions[index];
    if (!suggestion) return;
    acceptReadback(suggestion.text);
  }
  function acknowledge() {
    const { sim } = api.current();
    const r = sim.radio;
    if (!r || !r.pending || api.paused()) return;
    acceptReadback(r.pending);
  }
  function acceptReadback(text) {
    const { sim } = api.current();
    const r = sim.radio;
    if (!r || !r.pending || api.paused()) return;
    const stage = r.stage;
    r.log.push({ time: sim.t, station: 'Ryanair 4821', text });
    clearPending(r);
    r.changed = sim.t;
    speak(AtcVoice.replyClips({ stage, p: api.current().p, route, taxi: sim.taxi }));
    if (stage === 'handoff') { r.waitingCom = frequency.arrival; r.waitingStation = station.arrival; }
    else if (stage === 'tower') { r.waitingCom = frequency.tower; r.waitingStation = station.tower; }
    else if (stage === 'clearance') r.approachCleared = true;
    else if (stage === 'landing') r.cleared = true;
    else if (stage === 'vacate') { r.stage = 'ground_handoff'; r.waitingCom = frequency.ground; r.waitingStation = station.ground; }
    else if (stage === 'taxi') { r.taxiCleared = true; r.stage = 'taxi'; }
    else if (stage === 'parked') { r.stage = 'complete'; }
    else if (stage === 'missed_ack') { r.stage = 'missed_done'; }
    paint();
    api.refresh();
  }
  function viaText(taxi) {
    return taxi.crossing ? `${taxi.exit} and ${taxi.crossing}` : taxi.exit;
  }
  function clearPending(r) {
    r.pending = null; r.correctReply = null; r.suggestions = []; r.callText = '';
  }
  function vacatedRunway(sim) {
    const taxi = sim.taxi;
    if (!taxi) return false;
    return (Number(taxi.distanceM) || 0) >= (Number(taxi.vacateDistanceM) || 0) - 1e-6;
  }
  // The next controller call waits until the pilot has retuned the COM radio
  // to that controller's frequency. Reading back a handoff does not retune it.
  function checkComFrequency(sim, r) {
    const target = stageStation(r.stage);
    if (!target) return true;
    const need = freqForStation(target);
    const active = comActive();
    if (active == null || active === need) {
      if (r.waitingCom) {
        r.waitingCom = null;
        r.waitingStation = null;
        r.changed = sim.t;
        if (['handoff', 'tower', 'ground_handoff'].includes(r.stage)) r.station = target;
        paint();
        api.refresh();
      }
      return true;
    }
    if (r.waitingCom !== need || r.waitingStation !== target) {
      r.waitingCom = need;
      r.waitingStation = target;
      paint();
      api.refresh();
    }
    return false;
  }

  function step(p, sim) {
    const r = sim.radio;
    if (!r) return;
    const elapsed = sim.t - r.changed;
    if (sim.missed) {
      if (!['missed', 'missed_ack', 'missed_done'].includes(r.stage)) {
        clearPending(r);
        r.stage = 'missed'; r.changed = sim.t; r.reported = true;
        logPilot(sim, 'Going around, Ryanair 4821.');
        speak([AtcVoice.missedReportClip()]);
        paint(); api.refresh();
      } else if (r.stage === 'missed' && elapsed >= 6 && !r.pending) {
        transmit(sim, 'missed_ack', r.station,
          'Ryanair 4821, roger, fly the published missed approach.',
          'Flying the published missed approach, Ryanair 4821.');
      }
      return;
    }
    if (sim.phase === 'air') {
      stepAir(p, sim, r, elapsed);
      return;
    }
    if (sim.touchdown && !r.cleared && !r.landingViolation) {
      r.landingViolation = true;
      clearPending(r);
      paint();
      api.refresh();
    }
    const taxi = sim.taxi;
    if (!taxi || r.pending) return;
    if (!checkComFrequency(sim, r)) return;
    if (sim.t - r.changed < 3) return;
    if (sim.phase === 'taxi' && !['vacate', 'ground_handoff', 'taxi'].includes(r.stage)) {
      transmit(sim, 'vacate', station.tower,
        `Ryanair 4821, vacate via ${taxi.exit}, contact Ground 121.930.`,
        `Vacate via ${taxi.exit}, contact Ground 121.930, Ryanair 4821.`);
      return;
    }
    if (r.stage === 'ground_handoff') {
      if (!vacatedRunway(sim)) return;
      const via = viaText(taxi);
      transmit(sim, 'taxi', station.ground,
        `Ryanair 4821, taxi to stand ${taxi.stand} via ${via}.`,
        `Taxi to stand ${taxi.stand} via ${via}, Ryanair 4821.`);
      return;
    }
    if (r.stage === 'taxi' && taxi.parked) {
      transmit(sim, 'parked', station.ground,
        `Ryanair 4821, stand ${taxi.stand}, welcome to Eindhoven.`,
        `Stand ${taxi.stand}, thank you, Ryanair 4821.`);
    }
  }
  function stepAir(p, sim, r, elapsed) {
    const distance = ArrivalRoute.remaining(route.connected, sim, route.entryIndex);
    r.toEntry = distance;
    if (r.routeEnd) return;
    const lastLeg = !r.starActive || (r.bypass && sim.activeWp === route.starRoute.length - 1);
    if (lastLeg && sim.nextDist < 0.25) {
      r.routeEnd = true;
      clearPending(r);
      api.endLeg();
      paint();
      api.refresh();
      return;
    }
    if ((!r.approachCleared || !r.executed) && r.starActive && distance < 1.5 && !r.bypass) {
      r.bypass = true;
      r.approachCleared = false;
      r.executed = false;
      api.route(route.starRoute);
      transmit(sim, 'bypass', r.station,
        'Ryanair 4821, continue to EHOJI, maintain flight level 70.',
        'Continue EHOJI, maintain flight level 70, Ryanair 4821.');
      return;
    }
    if (r.pending) return;
    if (!checkComFrequency(sim, r)) return;
    if (sim.t - r.changed < 4) return;
    const rw = p.runwayId;
    switch (r.stage) {
      case 'inbound': {
        const callDistance = Math.max(14, (r.startNm || 18) - 4);
        if (sim.t >= 25 && sim.nextDist <= callDistance && sim.activeWp === 1) {
          transmit(sim, 'star', station.control,
            `Ryanair 4821, cleared ${route.starName} arrival, runway ${rw}, descend flight level 100.`,
            `${route.starName} arrival, runway ${rw}, descend flight level 100, Ryanair 4821.`);
        }
        break;
      }
      case 'star':
        if (r.starActive && distance <= 36 && elapsed >= 25) {
          transmit(sim, 'handoff', station.control,
            'Ryanair 4821, contact Eindhoven Arrival 124.530.',
            '124.530, Ryanair 4821.');
        }
        break;
      case 'handoff':
        if (elapsed >= 7) {
          const level = Math.round(api.progress().alt / 100);
          logPilot(sim, `Eindhoven Arrival, Ryanair 4821, flight level ${level}, information Alpha.`);
          speak([AtcVoice.checkinClip(level)]);
          r.stage = 'checkin';
          r.changed = sim.t;
          paint();
        }
        break;
      case 'checkin':
        // Reply promptly after the crew checks in on the new frequency instead
        // of waiting for an arbitrary distance gate.
        r.expected = true;
        api.revealApproach();
        transmit(sim, 'expect', station.arrival,
          `Ryanair 4821, descend flight level 70, expect ${p.transitionName} approach for ${p.title}.`,
          `Descend flight level 70, expect ${p.transitionName} for ${p.title}, Ryanair 4821.`);
        break;
      case 'expect':
        if (distance <= 12 && distance > 1.5 && elapsed >= 20) {
          transmit(sim, 'clearance', station.arrival,
            `Ryanair 4821, cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}.`,
            `Cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}, Ryanair 4821.`);
        }
        break;
      case 'clearance':
        if (r.executed && r.approachCleared && sim.activeWp > route.entryIndex && sim.ilsAlong > 0 &&
            sim.ilsAlong <= 6.1 && Math.abs(sim.runwayCrossNm) < 0.55 && api.established()) {
          transmit(sim, 'tower', station.arrival,
            'Ryanair 4821, contact Eindhoven Tower 131.005.',
            '131.005, Ryanair 4821.');
        }
        break;
      case 'tower':
        if (elapsed >= 6 && sim.ilsAlong > 0) {
          logPilot(sim, `Eindhoven Tower, Ryanair 4821, final runway ${rw}.`);
          speak([AtcVoice.finalClip(rw)]);
          r.stage = 'final';
          r.changed = sim.t;
          paint();
        }
        break;
      case 'final':
        if (sim.ilsAlong > 0 && api.established()) {
          const wind = `${String(p.windDir).padStart(3, '0')} degrees ${p.windSpd} knots`;
          transmit(sim, 'landing', station.tower,
            `Ryanair 4821, wind ${wind}, runway ${rw}, cleared to land.`,
            `Cleared to land runway ${rw}, Ryanair 4821.`);
        }
        break;
    }
  }
  function renderNotice() {
    const note = el('atcNotice');
    if (!note) return;
    const { sim } = api.current();
    const r = sim.radio;
    if (!r || !r.pending || dialog.open || (setupDialog && setupDialog.open)) {
      note.hidden = true;
      return;
    }
    note.hidden = false;
    el('atcNoticeStation').textContent = r.station;
    el('atcNoticeText').textContent = r.callText || '';
    el('atcNoticeHint').textContent = api.paused() ? 'Paused · resume to reply' : 'Suggested reply · click to transmit';
    el('atcNoticeReplies').innerHTML = r.suggestions.map((s, i) =>
      `<button type="button" data-atc-reply="${i}"${api.paused() ? ' disabled' : ''}>${esc(s.text)}</button>`).join('');
  }
  function atisText(p, runwayKnown) {
    const w = p.weather || {};
    const qnh = w.qnh != null ? w.qnh : p.qnh;
    const parts = ['Information Alpha.'];
    if (runwayKnown) parts.push(`Runway ${p.runwayId} dry.`);
    if (qnh != null) parts.push(`QNH ${qnh} hPa.`);
    if (w.windDir != null && w.windSpd != null) {
      const gust = w.gustKt > w.windSpd ? `G${w.gustKt}` : '';
      parts.push(`Wind ${String(w.windDir).padStart(3, '0')}°/${w.windSpd}${gust} kt MAG.`);
    }
    if (w.ceilingFt != null) {
      if (w.ceilingFt >= 30000) parts.push('No ceiling reported.');
      else parts.push(`Ceiling ${w.ceilingEstimated ? '~' : ''}${w.ceilingFt} ft AGL${w.ceilingEstimated ? ' estimated' : ''}.`);
    }
    const visKm = w.visKm != null ? w.visKm : (w.visibilityM != null ? (w.visibilityM / 1000).toFixed(1) : null);
    if (visKm != null) parts.push(`Visibility ${visKm} km.`);
    if (w.tempC != null) parts.push(`Temperature ${w.tempC}°C.`);
    if (parts.length === 1 && w.label) parts.push(String(w.label));
    return parts.join(' ');
  }

  function paint() {
    const { p, sim } = api.current();
    const r = sim.radio;
    if (!r) return;
    lastRadio = r;
    lastPaused = api.paused();
    button.textContent = r.pending ? 'ATC ●' : 'ATC / CDU';
    button.classList.toggle('pending', !!r.pending);
    button.title = r.pending ? (r.callText || 'Incoming ATC call') : 'Radio log and flight management computer';
    renderNotice();
    if (!dialog.open) return;
    el('arrivalStation').textContent = r.waitingCom ? `${r.station} · set COM ${r.waitingCom}` : r.station;
    el('arrivalWeather').textContent = atisText(p, true);
    el('arrivalPlate').hidden = false;
    el('arrivalPlate').href = p.officialPdf;
    const target = ` · Target ${ArrivalPerformance.target(p.plan.weightKg,p.plan.flaps,p)} kt`;
    el('arrivalRef').textContent = `Flaps ${p.plan.flaps} · VREF ${p.plan.vref} kt${target}`;
    el('arrivalBrake').innerHTML = ['1','2','3','MAX'].map(v => `<button data-brake="${v}" aria-pressed="${v===p.plan.autobrake}">${v}</button>`).join('');
    const log = el('transmissions');
    log.innerHTML = r.log.filter(m => m.text).map(m => `<article><small>${esc(m.station)} · ${Math.floor(m.time/60)}:${String(Math.floor(m.time%60)).padStart(2,'0')}</small><p>${esc(m.text)}</p></article>`).join('') || '<p>Monitoring Amsterdam Control</p>';
    log.scrollTop = log.scrollHeight;
    const actions = r.pending
      ? `<button type="button" data-radio="readback">${esc(r.pending)}</button>`
      : '';
    el('radioActions').innerHTML = actions;
    updatePosition();
  }
  function cduStateSig(sim) {
    const r = sim.radio || {};
    return [r.stage, !!r.starIssued, !!r.expected, !!r.approachCleared, !!r.starActive,
      !!r.executed, !!r.bypass, !!r.routeEnd, !!r.pending, r.waitingCom || '', !!sim.missed, sim.phase, !!sim.onGround].join('|');
  }
  function updatePosition() {
    const { sim } = api.current();
    const f = api.progress();
    displayedSecond = Math.floor(sim.t);
    lastCduSig = cduStateSig(sim);
    el('arrivalPosition').textContent = sim.radio.waitingCom
      ? `Set COM ${sim.radio.waitingCom} · ${String(sim.radio.waitingStation || 'next controller').split(' · ')[0]}`
      : sim.onGround
      ? `${api.groundStatus().title} · GS ${Math.round(sim.gs)} kt`
      : sim.radio.routeEnd ? 'End of route · restart or choose a new arrival'
      : `${f.wp || '—'} · ${f.dist?.toFixed(1) ?? '—'} NM · ${Math.round(f.alt)} ft · ${Math.round(f.ias)} kt`;
    el('arrivalPause').textContent = api.paused() ? 'Resume' : 'Pause';
    const paused = api.paused();
    dialog.querySelectorAll('[data-radio="readback"]').forEach(b => { b.disabled = paused; });
    const note = el('atcNotice');
    if (note && !note.hidden) {
      note.querySelectorAll('[data-atc-reply]').forEach(b => { b.disabled = paused; });
      const hint = el('atcNoticeHint');
      if (hint) hint.textContent = paused ? 'Paused · resume to reply' : 'Suggested reply · click to transmit';
    }
    cdu?.refresh();
  }
  function update(p, sim) {
    if (!sim.radio) return;
    if (lastRadio !== sim.radio || lastPaused !== api.paused()) paint();
    if (dialog.open && (displayedSecond !== Math.floor(sim.t) || lastCduSig !== cduStateSig(sim))) updatePosition();
  }
  function open() {
    const { sim } = api.current();
    if (!sim.radio) { openSetup(); return; }
    setSpeed(1);
    dialog.showModal();
    if (!cdu) cdu = ArrivalCDU.mount(el('arrivalCDU'), {
      assignment, star: route.star,
      getFlight: () => {
        const { sim, p } = api.current();
        const r = sim.radio;
        return {
          ...api.progress(), routePoints: p.routePoints,
          starId: route.star,
          starActive: !!r.starActive, executed: !!r.executed,
          starIssued: !!r.starIssued, expected: !!r.expected,
          approachCleared: !!r.approachCleared, pending: !!r.pending,
          stage: r.stage, routeEnd: !!r.routeEnd, bypass: !!r.bypass,
          missed: !!sim.missed, phase: sim.phase, onGround: !!sim.onGround
        };
      },
      onExecute({ star, variant, transition, procedure }) {
        const { sim } = api.current();
        const r = sim.radio;
        if (!r || r.bypass || r.routeEnd || r.stage === 'complete' ||
            r.stage === 'missed' || r.stage === 'missed_ack' || r.stage === 'missed_done' ||
            sim.missed || sim.onGround || sim.phase !== 'air') return false;
        const starChanged = !!star && String(star).toUpperCase() !== String(route.star || '').toUpperCase();
        if (procedure) {
          if (!variant || !transition) return false;
          if (typeof api.procedure !== 'function' || api.procedure({ star, variant, transition }) === false) return false;
        } else if (starChanged) {
          if (typeof api.procedure !== 'function' || api.procedure({ star, variant: null, transition: null }) === false) return false;
        }
        if (procedure || starChanged) {
          const updated = api.current().p;
          const fresh = buildAssignment(updated);
          Object.assign(assignment, fresh);
          route = ArrivalRoute.build(assignment, {
            startNm: updated.arrivalConfig.startNm || 18,
            starId: updated.arrivalConfig.starId
          });
        }
        r.starActive = true;
        r.executed = !!procedure;
        api.route(points(r));
        paint();
        return true;
      },
      onReference(ref) { api.reference(ref); paint(); },
      onForecast(isaDevC) {
        if (typeof api.setForecast === 'function') api.setForecast(isaDevC);
        else if (typeof api.reference === 'function') api.reference({ isaDevC });
        paint();
      }
    });
    paint();
    dialog.scrollTop = 0;
  }

  /* ---------------- Arrival setup dialog ---------------- */
  function setupOption() {
    const options = ArrivalSetup.optionsForStar(setup.manual.starId)
      .filter(o => o.runwayId === setup.manual.runwayId);
    if (!options.some(o => o.variantId === setup.manual.variantId)) setup.manual.variantId = options[0].variantId;
    return options.find(o => o.variantId === setup.manual.variantId) || options[0];
  }
  function renderManualOptions() {
    const starSel = el('setupStar');
    const runwaySel = el('setupRunway');
    const apchSel = el('setupApproach');
    if (!starSel || !apchSel) return;
    if (!starSel.options.length) {
      starSel.innerHTML = ArrivalSetup.STARS.map(s => `<option value="${esc(s.id)}">${esc(s.name)} — via ${esc(s.entry)}</option>`).join('');
    }
    starSel.value = setup.manual.starId;
    if (runwaySel) runwaySel.value = setup.manual.runwayId;
    const options = ArrivalSetup.optionsForStar(setup.manual.starId).filter(o => o.runwayId === setup.manual.runwayId);
    if (!options.some(o => o.variantId === setup.manual.variantId)) setup.manual.variantId = options[0].variantId;
    apchSel.innerHTML = options.map(o => `<option value="${esc(o.variantId)}">${esc(o.variantLabel)}</option>`).join('');
    apchSel.value = setup.manual.variantId;
    const opt = options.find(o => o.variantId === setup.manual.variantId) || options[0];
    const meta = el('setupArrivalMeta');
    if (meta && opt) meta.textContent = `Entry ${opt.entry} · Transition ${opt.transitionName} · Runway ${opt.runwayId}`;
  }
  function buildRandomFromBase() {
    if (!setup.baseWeather) return;
    setup.randomConfig = ArrivalSetup.pickRandom({ weather: setup.baseWeather });
  }
  function buildManualWeather() {
    if (!setup.baseWeather) { setup.manualWeather = null; return; }
    setup.manualWeather = ArrivalSetup.withRunway(setup.baseWeather, setup.manual.runwayId);
  }
  function currentSetupWeather() {
    if (setup.error && setup.wxMode === 'live') return null;
    return setup.mode === 'random' ? setup.randomConfig?.weather : setup.manualWeather;
  }
  function renderSetup() {
    if (!setupDialog) return;
    const randomMode = setup.mode === 'random';
    el('setupModeRandom').classList.toggle('active', randomMode);
    el('setupModeManual').classList.toggle('active', !randomMode);
    el('setupModeRandom').setAttribute('aria-selected', String(randomMode));
    el('setupModeManual').setAttribute('aria-selected', String(!randomMode));
    el('setupManual').hidden = randomMode;
    el('setupRandom').hidden = !randomMode;
    document.querySelectorAll('input[name="setupWx"]').forEach(input => { input.checked = input.value === setup.wxMode; });
    const live = setup.wxMode === 'live';
    el('setupRefresh').textContent = live
      ? (setup.liveLoading ? 'Fetching live METAR…' : '↻ Refresh live METAR')
      : (randomMode ? '↻ New random arrival' : '↻ New weather');
    el('setupRefresh').disabled = setup.liveLoading;
    const wx = currentSetupWeather();
    const cold = !randomMode && setup.manual.variantId === 'RNP' && wx?.tempC < -20;
    const err = el('setupError');
    err.hidden = !setup.error && !cold;
    err.textContent = setup.error || (cold ? 'Below −20°C, Baro-VNAV is unavailable. Select LNAV or another approach.' : '');
    const target = el('setupWeather');
    if (setup.liveLoading) {
      target.innerHTML = '<span class="weather-loading">Fetching live EHEH METAR…</span>';
    } else if (wx) {
      const liveWx = wx.source === 'live';
      const estimated = liveWx && wx.ceilingEstimated !== false;
      target.innerHTML =
        `QNH <b>${wx.qnh} hPa</b> · wind <b>${String(wx.windDir).padStart(3,'0')}°/${wx.windSpd} kt MAG</b>` +
        (randomMode ? '' : ` · ${wx.headwindKt < 0 ? 'tailwind' : 'headwind'} <b>${Math.abs(wx.headwindKt)} kt</b> · crosswind <b>${Math.abs(wx.crosswindKt)} kt ${wx.crosswindKt >= 0 ? 'R' : 'L'}</b>`) +
        `<br>Ceiling <b>${estimated ? '~' : ''}${wx.ceilingFt >= 30000 ? 'no ceiling reported' : `${wx.ceilingFt} ft AGL${estimated ? ' (estimated)' : ''}`}</b> · visibility <b>${wx.visKm} km</b> · OAT <b>${wx.tempC}°C</b>` +
        (wx.gustKt > wx.windSpd ? ` · gusts <b>${wx.gustKt} kt</b>` : '') +
        `<p class="setup-meta">${randomMode
          ? `Random arrival start between 16 and 24 NM before the first fix. STAR and approach are assigned by ATC.`
          : `Start at FL120, 18 NM before ${setup.manual.starId === 'DENU2E' ? 'DENUT' : 'LNO'}.`}</p>` +
        (liveWx ? `<span class="weather-live-meta">Live EHEH METAR · ${esc(wx.sourceName || 'VATSIM')} · wind converted to magnetic${estimated ? ' · ceiling estimated' : ''}</span>` : '');
    } else {
      target.innerHTML = '<span class="weather-error">No weather selected.</span>';
    }
    el('setupStart').disabled = setup.liveLoading || !wx || cold;
  }
  async function refreshSetupWeather() {
    const req = ++setup.req;
    setup.error = '';
    if (setup.wxMode === 'live') {
      setup.liveLoading = true;
      setup.baseWeather = null;
      setup.randomConfig = null;
      setup.manualWeather = null;
      renderSetup();
      try {
        const w = await EHEHWeather.fetchMetar(setup.manual.runwayId, { timeoutMs: 10000 });
        if (req !== setup.req) return;
        setup.liveLoading = false;
        setup.baseWeather = w;
        if (setup.mode === 'random') buildRandomFromBase(); else buildManualWeather();
        renderSetup();
      } catch (err) {
        if (req !== setup.req) return;
        setup.liveLoading = false;
        setup.error = err && typeof err.message === 'string' ? err.message : 'Live weather unavailable. Check connection and try again.';
        setup.baseWeather = null;
        setup.randomConfig = null;
        setup.manualWeather = null;
        renderSetup();
      }
      return;
    }
    setup.liveLoading = false;
    setup.baseWeather = ArrivalSetup.generateWeather();
    setup.randomConfig = null;
    setup.manualWeather = null;
    if (setup.mode === 'random') buildRandomFromBase(); else buildManualWeather();
    renderSetup();
  }
  function setSetupMode(mode) {
    setup.mode = mode === 'manual' ? 'manual' : 'random';
    setup.error = '';
    if (setup.wxMode === 'live' && !setup.baseWeather) {
      refreshSetupWeather();
      return;
    }
    if (!setup.baseWeather) refreshSetupWeather();
    else if (setup.mode === 'random') {
      if (!setup.randomConfig) buildRandomFromBase();
    } else {
      renderManualOptions();
      buildManualWeather();
    }
    renderSetup();
  }
  function openSetup(opts) {
    if (!setupDialog) return;
    const current = api.current();
    const hasFlight = !!current.sim.radio;
    setupCanCancel = hasFlight;
    setupWasRunning = hasFlight && !api.paused();
    if (hasFlight && !api.paused()) api.setPaused(true);
    el('setupClose').hidden = !hasFlight;
    el('setupCancel').hidden = !hasFlight;
    el('atcNotice').hidden = true;
    if (hasFlight) {
      // A new arrival always starts from freshly generated or fetched weather,
      // never from the setup preview used for the previous flight.
      setup.req++;
      setup.liveLoading = false;
      setup.baseWeather = null;
      setup.randomConfig = null;
      setup.manualWeather = null;
      setup.error = '';
    }
    renderManualOptions();
    if (hasFlight || !setup.baseWeather) refreshSetupWeather();
    else if (setup.mode === 'random') { if (!setup.randomConfig) buildRandomFromBase(); }
    else buildManualWeather();
    renderSetup();
    if (!setupDialog.open) setupDialog.showModal();
    setupDialog.scrollTop = 0;
  }
  function closeSetup() {
    if (!setupDialog || !setupDialog.open) return;
    setup.req++;
    setup.liveLoading = false;
    setupDialog.close();
    const resume = setupWasRunning;
    setupWasRunning = false;
    if (resume) api.setPaused(false);
    const current = api.current();
    if (current.sim.radio) paint();
  }
  function startFromSetup() {
    if (setup.liveLoading || setup.error) return;
    let config;
    if (setup.mode === 'random') {
      if (!setup.baseWeather) return;
      if (!setup.randomConfig) buildRandomFromBase();
      config = setup.randomConfig;
    } else {
      const opt = setupOption();
      if (!opt || !setup.baseWeather) return;
      buildManualWeather();
      config = ArrivalSetup.buildManual({
        starId: opt.starId, runwayId: opt.runwayId, variantId: opt.variantId, weather: setup.manualWeather
      });
    }
    setupWasRunning = false;
    startConfig(config);
  }
  function bindSetup() {
    if (!setupDialog) return;
    el('setupModeRandom').onclick = () => setSetupMode('random');
    el('setupModeManual').onclick = () => setSetupMode('manual');
    el('setupStar').onchange = e => {
      setup.manual.starId = e.target.value;
      renderManualOptions();
      renderSetup();
    };
    el('setupRunway').onchange = e => {
      setup.manual.runwayId = e.target.value;
      renderManualOptions();
      if (setup.baseWeather) buildManualWeather();
      renderSetup();
    };
    el('setupApproach').onchange = e => {
      setup.manual.variantId = e.target.value;
      renderManualOptions();
      renderSetup();
    };
    document.querySelectorAll('input[name="setupWx"]').forEach(input => {
      input.onchange = () => {
        if (!input.checked || setup.wxMode === input.value) return;
        setup.wxMode = input.value;
        refreshSetupWeather();
      };
    });
    el('setupRefresh').onclick = () => refreshSetupWeather();
    el('setupCancel').onclick = closeSetup;
    el('setupClose').onclick = closeSetup;
    el('setupStart').onclick = startFromSetup;
    setupDialog.addEventListener('cancel', e => {
      e.preventDefault();
      if (setupCanCancel) closeSetup();
    });
  }

  function bind(callbacks) {
    api = callbacks;
    button.onclick = open;
    rate.onclick = () => setSpeed(speed === 1 ? 2 : speed === 2 ? 4 : speed === 4 ? 8 : 1);
    el('arrivalClose').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      const { sim } = api.current();
      if (sim.radio) paint();
    });
    el('arrivalPause').onclick = () => { api.pause(); updatePosition(); };
    const note = el('atcNotice');
    if (note) {
      note.addEventListener('click', e => {
        const b = e.target.closest('[data-atc-reply]');
        if (b) { respond(Number(b.dataset.atcReply)); return; }
        if (e.target.closest('#atcNoticeOpen')) open();
      });
    }
    el('radioPanel').onclick = e => {
      const target = e.target.closest('button');
      if (!target) return;
      if (target.dataset.brake) { api.reference({ autobrake: target.dataset.brake }); paint(); return; }
      const kind = target.dataset.radio;
      if (kind === 'readback') acknowledge();
      else if (kind === 'next') { if (dialog.open) dialog.close(); openSetup(); }
      else if (kind === 'restart') {
        dialog.close();
        api.restart();
      }
    };
    bindSetup();
  }
  function comChanged(sim) {
    const r = sim && sim.radio;
    if (r) checkComFrequency(sim, r);
  }
  return { bind, reset, points, step, update, open, openSetup, viaText, vacatedRunway, rate: () => speed, frequency, initialCom, comChanged };
})();
