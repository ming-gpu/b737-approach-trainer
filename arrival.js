// EHEH AD 2.22, STAR 1 and the IACs define the routes. The distances at
// which controllers call are scenario choices, measured along the flight path.
window.ArrivalRadio = (() => {
  const flights = [
    ['21','ILSX','IPTAS2F'], ['03','ILSX','SOPVI2D'],
    ['21','RNP','SOPVI2F'], ['03','LOCX','IPTAS2D'],
    ['21','LNAV','IPTAS2F'], ['03','RNP','SOPVI2D']
  ];
  const el = id => document.getElementById(id);
  const dialog = el('arrivalDialog'), button = el('atcBtn'), rate = el('arrivalRate');
  const arrival = 'Eindhoven Arrival · 124.530', tower = 'Eindhoven Tower · 131.005';
  const control = 'Amsterdam Control';
  let api, cdu, route, assignment, lastRadio, displayedSecond, speed = 1;

  function scenario(i) {
    const [runway, variant, transition] = flights[i];
    return EHEHApproaches.buildScenario({runway, variant, transition,
      weather: EHEHApproaches.exerciseWeather(runway, variant, 'clear')});
  }
  function start(i) {
    const p = scenario(i);
    const {start, inbound} = ArrivalRoute.build(p);
    const plan = {weightKg:65752, flaps:30, vref:146, autobrake:'3'};
    dialog.close();
    api.start({...p, arrivalIndex:i, start, routePoints:inbound, plan, procedural:true});
  }
  function reset(p) {
    cdu?.destroy();
    cdu = null;
    lastRadio = null;
    speed = 1;
    rate.textContent = '1×';
    rate.hidden = !p.procedural;
    button.textContent = p.procedural ? 'ATC / CDU' : 'Start ATC';
    button.title = p.procedural ? 'Radio log and flight management computer' : 'Start a continuous ATC arrival';
    button.classList.remove('pending');
    if (!Number.isInteger(p.arrivalIndex)) return null;
    assignment = scenario(p.arrivalIndex);
    route = ArrivalRoute.build(assignment);
    return {stage:'inbound', station:control, star:route.star, starName:route.starName,
      executed:false, starActive:false, cleared:false, expected:false, approachCleared:false,
      log:[], pending:null, changed:0, entryIndex:route.entryIndex};
  }
  function points(r) {
    if (!r.starActive) return route.inbound;
    return r.executed ? route.connected : route.starRoute;
  }
  function setSpeed(n) {
    speed = n;
    rate.textContent = `${n}×`;
  }
  function transmit(sim, stage, station, text, reply) {
    const r = sim.radio;
    r.stage = stage;
    r.changed = sim.t;
    r.station = station;
    r.pending = reply;
    r.log.push({time:sim.t,station,text});
    if (reply) setSpeed(1);
    paint();
    api.refresh();
  }
  function acknowledge() {
    const {sim, p} = api.current();
    const r = sim.radio;
    if (!r?.pending || api.paused()) return;
    if (r.stage === 'clearance' && el('readQnh').valueAsNumber !== p.qnh) {
      el('radioCorrection').textContent = `Negative, QNH ${p.qnh}. Read back QNH.`;
      return;
    }
    r.log.push({time:sim.t,station:'Ryanair 4821',text:r.pending});
    r.pending = null;
    r.changed = sim.t;
    if (r.stage === 'handoff') r.station = arrival;
    if (r.stage === 'tower') r.station = tower;
    if (r.stage === 'clearance') r.approachCleared = true;
    if (r.stage === 'landing') r.cleared = true;
    if (r.stage === 'missed') r.reported = true;
    paint();
    api.refresh();
  }
  function step(p, sim) {
    const r = sim.radio;
    if (!r) return;
    if (sim.missed) {
      if (r.stage !== 'missed') transmit(sim,'missed',r.station,'','Going around, Ryanair 4821.');
      else if (r.reported && sim.t - r.changed >= 6 && !r.answered) {
        r.answered = true;
        transmit(sim,'missed',arrival,'Ryanair 4821, roger, fly published missed approach.',null);
      }
      return;
    }
    if (sim.phase !== 'air') {
      if (r.stage !== 'ground') {
        r.pending = null;
        r.stage = 'ground';
        paint();
      }
      return;
    }
    const elapsed = sim.t - r.changed;
    const distance = ArrivalRoute.remaining(route.connected, sim, route.entryIndex);
    r.toEntry = distance;
    // At an unprogrammed route end LNAV must not turn back to chase the fix.
    if (!r.starActive && sim.nextDist < 0.25 && !r.routeEnd) {
      r.routeEnd = true;
      api.endLeg();
    }
    if ((!r.approachCleared || !r.executed) && r.starActive && distance < 1.5 && !r.bypass) {
      // The STAR continues to EHOJI if no CDO clearance has been received.
      r.bypass = true;
      r.approachCleared = false;
      r.executed = false;
      api.route(route.starRoute);
      transmit(sim,'bypass',r.station,'Ryanair 4821, continue to EHOJI, maintain flight level 70.','Continue EHOJI, maintain flight level 70, Ryanair 4821.');
      return;
    }
    if (r.pending || elapsed < 5) return;
    const rw = p.runwayId;
    switch (r.stage) {
      case 'inbound':
        if (sim.t >= 25 && sim.nextDist <= 14 && sim.activeWp === 1) {
          transmit(sim,'star',control,`Ryanair 4821, cleared ${route.starName} arrival, runway ${rw}, descend flight level 100.`,
            `${route.starName} arrival, runway ${rw}, descend flight level 100, Ryanair 4821.`);
        }
        break;
      case 'star':
        if (r.starActive && distance <= 36 && elapsed >= 25) {
          transmit(sim,'handoff',control,'Ryanair 4821, contact Eindhoven Arrival 124.530.',
            '124.530, Ryanair 4821.');
        }
        break;
      case 'handoff':
        if (elapsed >= 7) {
          const level = Math.round(api.progress().alt / 100);
          r.log.push({time:sim.t,station:'Ryanair 4821',text:`Eindhoven Arrival, Ryanair 4821, flight level ${level}, information Alpha.`});
          r.stage = 'checkin';
          r.changed = sim.t;
          paint();
        }
        break;
      case 'checkin':
        if (distance <= 34) {
          r.expected = true;
          transmit(sim,'expect',arrival,`Ryanair 4821, descend flight level 70, expect ${p.transitionName} approach for ${p.title}.`,
            `Descend flight level 70, expect ${p.transitionName} for ${p.title}, Ryanair 4821.`);
        }
        break;
      case 'expect':
        if (distance <= 12 && distance > 1.5 && elapsed >= 20) {
          transmit(sim,'clearance',arrival,`Ryanair 4821, cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}.`,
            `Cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}, Ryanair 4821.`);
        }
        break;
      case 'clearance':
        if (r.executed && r.approachCleared && sim.activeWp > route.entryIndex && sim.ilsAlong > 0 &&
            sim.ilsAlong <= 8 && Math.abs(sim.runwayCrossNm) < 0.55 && api.established()) {
          transmit(sim,'tower',arrival,'Ryanair 4821, contact Eindhoven Tower 131.005.', '131.005, Ryanair 4821.');
        }
        break;
      case 'tower':
        if (elapsed >= 6 && sim.ilsAlong > 0) {
          r.log.push({time:sim.t,station:'Ryanair 4821',text:`Eindhoven Tower, Ryanair 4821, final runway ${rw}.`});
          r.stage = 'final';
          r.changed = sim.t;
          paint();
        }
        break;
      case 'final':
        if (sim.ilsAlong <= 5 && sim.ilsAlong > 0 && api.established()) {
          transmit(sim,'landing',tower,`Ryanair 4821, wind ${String(p.windDir).padStart(3,'0')} degrees ${p.windSpd} knots, runway ${rw}, cleared to land.`,
            `Cleared to land ${rw}, Ryanair 4821.`);
        }
        break;
    }
  }
  function paint() {
    const {p,sim,baro} = api.current();
    const r = sim.radio;
    if (!r) return;
    lastRadio = r;
    button.textContent = r.pending ? 'ATC ●' : 'ATC / CDU';
    button.classList.toggle('pending',!!r.pending);
    button.title = r.pending ? r.log.at(-1).text : 'Radio log and flight management computer';
    if (!dialog.open) return;
    el('arrivalStation').textContent = r.station;
    el('arrivalWeather').textContent = `Information Alpha. Runway ${p.runwayId} dry. ${p.weather.label}.`;
    el('arrivalPlate').hidden = !r.expected;
    el('arrivalPlate').href = p.officialPdf;
    el('arrivalBaro').textContent = `F/O BARO · ${baro.foStd ? 'STD' : baro.fo} / CAPT ${baro.captStd ? 'STD' : baro.capt}`;
    el('arrivalRef').textContent = `Flaps ${p.plan.flaps} · VREF ${p.plan.vref} kt · Target ${ArrivalPerformance.target(p.plan.weightKg,p.plan.flaps,p)} kt`;
    el('arrivalBrake').innerHTML = ['1','2','3','MAX'].map(v => `<button data-brake="${v}" aria-pressed="${v===p.plan.autobrake}">${v}</button>`).join('');
    const log = el('transmissions');
    log.innerHTML = r.log.filter(m => m.text).map(m => `<article><small>${m.station} · ${Math.floor(m.time/60)}:${String(Math.floor(m.time%60)).padStart(2,'0')}</small><p>${m.text}</p></article>`).join('') || '<p>Monitoring Amsterdam Control</p>';
    log.scrollTop = log.scrollHeight;
    el('radioActions').innerHTML = r.pending ? (r.stage === 'clearance' ? '<label>QNH <input id="readQnh" type="number" placeholder="hPa" required></label><p id="radioCorrection" role="status"></p>' : '') +
      `<button data-radio="readback">${r.pending}</button>` : '';
    updatePosition();
  }
  function updatePosition() {
    const {sim} = api.current();
    const f = api.progress();
    displayedSecond = Math.floor(sim.t);
    el('arrivalPosition').textContent = `${f.wp || '—'} · ${f.dist?.toFixed(1) ?? '—'} NM · ${Math.round(f.alt)} ft · ${Math.round(f.ias)} kt`;
    el('arrivalPause').textContent = api.paused() ? 'Resume' : 'Pause';
    const readback = dialog.querySelector('[data-radio="readback"]');
    if (readback) readback.disabled = api.paused();
    cdu?.refresh();
  }
  function update(p,sim) {
    if (!sim.radio) return;
    if (lastRadio !== sim.radio) paint();
    if (dialog.open && displayedSecond !== Math.floor(sim.t)) updatePosition();
  }
  function open() {
    const {p,sim,baro} = api.current();
    if (!sim.radio) return start(0);
    setSpeed(1);
    dialog.showModal();
    el('foSetting').value = baro.fo;
    if (!cdu) cdu = ArrivalCDU.mount(el('arrivalCDU'), {
      assignment, star:route.star,
      getFlight: () => ({...api.progress(), routePoints:api.current().p.routePoints,
        starActive:api.current().sim.radio.starActive, executed:api.current().sim.radio.executed}),
      onExecute({procedure}) {
        const r = api.current().sim.radio;
        if (r.bypass || r.routeEnd || r.stage === 'ground' || r.stage === 'missed') return;
        r.starActive = true;
        r.executed = !!procedure;
        api.route(points(r));
        paint();
      },
      onReference(ref) { api.reference(ref); paint(); }
    });
    paint();
    dialog.scrollTop = 0;
  }
  function bind(callbacks) {
    api = callbacks;
    button.onclick = open;
    rate.onclick = () => setSpeed(speed === 1 ? 2 : speed === 2 ? 4 : speed === 4 ? 8 : 1);
    el('arrivalClose').onclick = () => dialog.close();
    el('arrivalPause').onclick = () => { api.pause(); updatePosition(); };
    el('radioPanel').onclick = e => {
      const {radio,brake} = e.target.dataset;
      if (brake) { api.reference({autobrake:brake}); paint(); }
      if (radio === 'readback') acknowledge();
      if (radio === 'next' || radio === 'restart') {
        const i = api.current().p.arrivalIndex;
        start(radio === 'next' ? (i + 1) % flights.length : i);
      }
      if (radio === 'set' || radio === 'std') {
        const field = el('foSetting');
        if (radio === 'set' && !field.reportValidity()) return;
        api.fo(radio === 'set' ? field.valueAsNumber : null);
        paint();
      }
    };
  }
  return {bind,reset,points,step,update,open,rate:() => speed};
})();
