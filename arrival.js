// EHEH AD 2.18 and 2.22, AIRAC 13/2026. Handoff points and traffic are scripted.
window.ArrivalRadio = (() => {
  const flights = [
    ['21', 'ILSX', 'IPTAS2F'], ['03', 'ILSX', 'OKLOV2D'],
    ['21', 'RNP', 'RUMER2F'], ['03', 'LOCX', 'SOPVI2D'],
    ['21', 'LNAV', 'OKLOV2F'], ['03', 'RNP', 'IPTAS2D']
  ];
  const dialog = document.getElementById('arrivalDialog');
  const button = document.getElementById('atcBtn');
  const panel = document.getElementById('radioPanel');
  const cdu = document.getElementById('arrivalCDU');
  let api, index = 0, draft, resume, live, last;

  function assignment(i) {
    const [runway, variant, transition] = flights[i];
    const weather = EHEHApproaches.exerciseWeather(runway, variant, 'clear');
    return EHEHApproaches.buildScenario({ runway, variant, transition, weather });
  }
  function message(unit, text) {
    return `<article><small>${unit}</small><p>${text}</p></article>`;
  }
  function action(id, label) {
    return `<button type="button" data-radio="${id}">${label}</button>`;
  }
  function atis(p) {
    return message('Eindhoven Information · 126.030', `Information Alpha. Runway ${p.runwayId} dry. ${p.weather.label}.`);
  }
  function prepare(i) {
    const p = assignment(i);
    draft = { i, p, stage: 0 };
    live = false;
    cdu.replaceChildren();
    showDraft();
    ArrivalCDU.mount(cdu, {
      assignment: p, vref: ArrivalPerformance.vref,
      onExecute(plan) {
        if (draft?.p !== p || plan.procedure.id !== p.id) return;
        const { weightKg, flaps, vref, autobrake, fix, hold } = plan;
        draft.plan = { weightKg: Number(weightKg), flaps: Number(flaps), vref: Number(vref),
          autobrake: String(autobrake), fix, hold };
        cdu.innerHTML = message('Active route', `${p.title} · ${p.transitionName}<br>${p.routePoints.map(point => point.name).join(' · ')}`) +
          message('Approach briefing', `${p.navLabel} · Course ${String(p.crs).padStart(3,'0')}° · ${p.decisionLabel} ${p.decisionAltFt} ft. Switch to QNH ${p.qnh} at ${p.legacyQnhSwitch}.`) +
          message('Missed approach', p.missed) + action('revise','Reprogram CDU');
        cdu.querySelector('[data-radio="revise"]').onclick = () => prepare(i);
        showDraft();
        dialog.scrollTop = 0;
      }
    });
  }
  function showDraft() {
    const { p, stage, plan, i } = draft;
    const fix = p.routePoints[0].name;
    panel.innerHTML = `<div class="radio-row"><small>Flight ${i + 1} / ${flights.length} · Paused</small>${action('next','Next flight')}</div>` +
      atis(p) + message('Amsterdam Control', `Ryanair 4821, proceed direct ${fix}, descend FL070. Expect ${p.title}. Contact Eindhoven Arrival 124.530.`) +
      (stage === 0 ? action('contact', `Read back · contact Arrival 124.530`) :
        message('Ryanair 4821', `Direct ${fix}, descending FL070, 124.530. Eindhoven Arrival, Ryanair 4821, information Alpha.`) +
        message('Eindhoven Arrival · 124.530', `Ryanair 4821, expect ${p.transitionName} approach for ${p.title}. QNH ${p.qnh}. Report ready.`) +
        (stage === 1 ? (plan ? action('ready','Report ready for approach') : '<p>Choose the route on DEP ARR. Check weight on INIT REF. Confirm APPROACH REF, LEGS, BRIEF and HOLD, then press EXEC.</p>') :
          message('Eindhoven Arrival · 124.530', `Ryanair 4821, cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}.`) +
          `<label>Read back QNH <input id="readQnh" type="number" min="980" max="1045" required placeholder="hPa"></label>` +
          `<p id="radioCorrection" role="status"></p>` +
          action('start',`Read back ${p.transitionName}, ${p.title} · start at ${fix}`))) +
      (plan ? message('Executed', `Flaps ${plan.flaps} · VREF ${plan.vref} kt · Target ${ArrivalPerformance.target(plan.weightKg,plan.flaps,p)} kt · Autobrake ${plan.autobrake}`) : '') +
      '<p class="radio-note">Preparation stops the clock. Flight begins at the entry fix. The CDO clearance includes the final approach.</p>';
  }
  function update(p, sim) {
    const r = sim.radio;
    if (!p.procedural || !r) {
      if (last !== '') {
        button.innerHTML = 'ATC<span> / CDU</span>';
        button.classList.remove('pending');
        last = '';
      }
      return;
    }
    if (sim.missed) r.stage = 'missed';
    else if (sim.phase !== 'air') r.stage = r.cleared ? 'landed' : 'uncleared';
    else if (r.stage === 'arrival' && sim.ilsAlong > 0 && sim.ilsAlong <= 8 &&
             Math.abs(sim.runwayCrossNm) < 0.6 && (p.isRnp || api.captured())) r.stage = 'handoff';
    if (last === r.stage) return;
    last = r.stage;
    button.classList.toggle('pending', ['handoff','tower','uncleared'].includes(last));
    button.textContent = ({ handoff:'TWR 131.005', tower:'Read back', cleared:'TWR ✓', missed:'GA · ATC' })[last] || 'ATC / CDU';
  }
  function monitor() {
    live = true;
    const { p, sim, baro } = api.current();
    const r = sim.radio;
    panel.innerHTML = message('Eindhoven Arrival · 124.530', `Cleared ${p.transitionName} approach, ${p.title}, QNH ${p.qnh}.`) +
      (r.stage === 'arrival' ? '<p>Monitor Arrival. Expect Tower handoff on final.</p>' : '') +
      (r.stage === 'handoff' ? message('Eindhoven Arrival', 'Ryanair 4821, contact Eindhoven Tower 131.005.') + action('tower','Read back · contact Tower') : '') +
      (['tower','cleared','landed'].includes(r.stage) ? message('Eindhoven Tower · 131.005', `Ryanair 4821, wind ${String(p.windDir).padStart(3,'0')} degrees ${p.windSpd} knots, runway ${p.runwayId}, cleared to land.`) +
        (r.cleared ? '<p>Landing clearance acknowledged.</p>' : action('land', `Cleared to land ${p.runwayId}, Ryanair 4821`)) : '') +
      (r.stage === 'uncleared' ? '<p>Touchdown without acknowledged landing clearance.</p>' : '') +
      (r.stage === 'missed' ? message('Going around', p.missed) + (r.reported ? message('Eindhoven Arrival · 124.530','Ryanair 4821, roger, fly published missed approach.') : action('missed','Report go-around · contact Arrival')) : '') +
      atis(p) + `<label>F/O BARO · hPa <input id="foSetting" type="number" min="980" max="1045" required value="${baro.fo}"></label>
      <div class="radio-row">${action('set','Set F/O QNH')}${action('std','STD')}</div>
      <p>CAPT ${baro.captStd ? 'STD' : baro.capt} · F/O ${baro.foStd ? 'STD' : baro.fo}</p>` +
      action('new','Prepare another arrival');
    cdu.replaceChildren();
    ArrivalCDU.monitor(cdu, p, api.progress);
  }
  function bind(callbacks) {
    api = callbacks;
    button.onclick = () => {
      resume = api.pause();
      if (api.current().sim.radio) monitor();
      else prepare(index);
      dialog.showModal();
      dialog.scrollTop = 0;
    };
    document.getElementById('arrivalClose').onclick = () => dialog.close();
    dialog.onclose = () => {
      if (resume) api.resume();
      draft = null;
      cdu.replaceChildren();
    };
    panel.onclick = e => {
      const id = e.target.closest('[data-radio]')?.dataset.radio;
      if (!id) return;
      if (id === 'new') return prepare(index);
      if (!live) {
        if (id === 'next') return prepare((draft.i + 1) % flights.length);
        if (id === 'contact') draft.stage = 1;
        if (id === 'ready' && draft.plan) draft.stage = 2;
        if (id === 'start' && draft.stage === 2 && draft.plan) {
          if (document.getElementById('readQnh').valueAsNumber !== draft.p.qnh) {
            document.getElementById('radioCorrection').textContent = `Negative, QNH ${draft.p.qnh}. Read back QNH.`;
            return;
          }
          index = (draft.i + 1) % flights.length;
          resume = false;
          dialog.close();
          api.start({ ...draft.p, procedural: true, plan: draft.plan });
          return;
        }
        return showDraft();
      }
      const { sim, p } = api.current();
      if (id === 'tower') sim.radio.stage = 'tower';
      if (id === 'land') { sim.radio.stage = 'cleared'; sim.radio.cleared = true; }
      if (id === 'missed') sim.radio.reported = true;
      if (id === 'set') {
        const field = document.getElementById('foSetting');
        if (!field.reportValidity()) return;
        api.fo(Number(field.value));
      }
      if (id === 'std') api.fo(null);
      update(p, sim);
      monitor();
    };
  }
  return { bind, update };
})();
