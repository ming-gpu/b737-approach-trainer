/* Offline arrival exercise setup helper.
 * Pure selection logic shared by startup setup and ArrivalRadio. Uses the
 * EHEH approach catalog and the same magnetic wind sign convention as
 * EHEHWeather. No browser storage, network or DOM dependencies.
 */
(function (global) {
  'use strict';

  const STARS = [
    { id: 'DENU2E', name: 'DENUT 2E', entry: 'IPTAS', startFix: 'DENUT' },
    { id: 'LNO4E', name: 'LNO 4E', entry: 'SOPVI', startFix: 'LNO' },
    { id: 'HELE6E', name: 'HELEN 6E', entry: 'IPTAS', startFix: 'HELEN' },
    { id: 'LAMS4E', name: 'LAMSO 4E', entry: 'IPTAS', startFix: 'LAMSO' },
    { id: 'MOLI4E', name: 'MOLIX 4E', entry: 'IPTAS', startFix: 'MOLIX' },
    { id: 'REDF4E', name: 'REDFA 4E', entry: 'IPTAS', startFix: 'REDFA' },
    { id: 'TOPP4E', name: 'TOPPA 4E', entry: 'IPTAS', startFix: 'TOPPA' },
    { id: 'OSGO2E', name: 'OSGOS 2E', entry: 'SOPVI', startFix: 'OSGOS' }
  ];

  const RUNWAY_ORDER = ['21', '03'];
  const VARIANT_ORDER = ['ILSX', 'LOCX', 'RNP', 'LNAV'];
  const RUNWAY_CRS = { '03': 32, '21': 212 };
  const BARO_VNAV_MIN_TEMP_C = -20;
  const WIND_GUST_MAX_KT = 30;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mod = (v, m) => ((v % m) + m) % m;
  const rad = (d) => (d * Math.PI) / 180;

  function approaches() {
    if (global.EHEHApproaches) return global.EHEHApproaches;
    if (typeof require === 'function') {
      try {
        const loaded = require('./approaches.js');
        if (loaded) return loaded;
      } catch (err) {
        // approaches.js is a browser IIFE; tests may load it into a window global.
      }
    }
    throw new Error('ArrivalSetup requires EHEHApproaches');
  }

  function randomSource(rng) {
    const fn = typeof rng === 'function' ? rng : Math.random;
    return function draw() {
      const value = Number(fn());
      if (!Number.isFinite(value)) return 0;
      return clamp(value, 0, 0.999999999999);
    };
  }

  function starFor(starId) {
    const star = STARS.find((s) => s.id === starId);
    if (!star) throw new Error(`ArrivalSetup: unknown STAR "${starId}"`);
    return star;
  }

  function stadiumIndex(draw, length) {
    return clamp(Math.floor(draw() * length), 0, length - 1);
  }

  function starOptions(star) {
    const app = approaches();
    const variants = app.VARIANTS || [];
    const out = [];
    for (const runwayId of RUNWAY_ORDER) {
      for (const variantId of VARIANT_ORDER) {
        const v = variants.find((x) => x.id === variantId);
        if (!v) continue;
        const transitions = app.transitionsFor(runwayId, variantId) || [];
        for (const t of transitions) {
          if (!t || typeof t.id !== 'string' || !t.id.startsWith(star.entry)) continue;
          out.push({
            starId: star.id,
            starName: star.name,
            entry: star.entry,
            startFix: star.startFix,
            runwayId,
            variantId: v.id,
            variantLabel: v.label,
            transitionId: t.id,
            transitionName: t.name,
            label: `${v.label} RWY ${runwayId}`
          });
        }
      }
    }
    return out;
  }

  function optionsForStar(starId) {
    return starOptions(starFor(starId));
  }

  function runwayCourse(runwayId) {
    const app = global.EHEHApproaches;
    if (app && app.RUNWAYS && app.RUNWAYS[runwayId] && Number.isFinite(app.RUNWAYS[runwayId].crs)) {
      return app.RUNWAYS[runwayId].crs;
    }
    if (Object.prototype.hasOwnProperty.call(RUNWAY_CRS, runwayId)) return RUNWAY_CRS[runwayId];
    throw new Error(`ArrivalSetup: unsupported runway "${runwayId}"`);
  }

  function windComponents(windDir, windSpd, runwayId) {
    const relative = rad(Number(windDir) - runwayCourse(runwayId));
    const spd = Number(windSpd) || 0;
    return {
      headwindKt: Math.round(spd * Math.cos(relative)) || 0,
      crosswindKt: Math.round(spd * Math.sin(relative)) || 0
    };
  }

  function withRunway(weather, runwayId) {
    if (!weather || typeof weather !== 'object') {
      throw new TypeError('ArrivalSetup.withRunway requires a weather object');
    }
    const wind = windComponents(Number(weather.windDir) || 0, Number(weather.windSpd) || 0, runwayId);
    return Object.assign({}, weather, wind);
  }

  // Generate an independent surface observation before a runway is chosen.
  // Regimes share one factor between ceiling and visibility so low ceilings
  // track lower visibility. All values stay inside the documented ranges.
  function generateWeather(rng) {
    const draw = randomSource(rng);
    const regimeRoll = draw();
    const frac = draw();
    let ceilingFt;
    let visibilityM;
    if (regimeRoll < 0.25) {
      ceilingFt = 300 + Math.floor(frac * 4) * 100;
      visibilityM = 1200 + Math.floor(frac * 18) * 100;
    } else if (regimeRoll < 0.6) {
      ceilingFt = 700 + Math.floor(frac * 8) * 100;
      visibilityM = 3100 + Math.floor(frac * 19) * 100;
    } else {
      ceilingFt = 1600 + Math.floor(frac * 20) * 100;
      visibilityM = 5100 + Math.floor(frac * 50) * 100;
    }
    ceilingFt = clamp(ceilingFt, 300, 3500);
    visibilityM = clamp(visibilityM, 1200, 10000);

    const qnh = 985 + Math.floor(draw() * 51);
    const windDir = Math.floor(draw() * 360) % 360;
    const windSpd = 4 + Math.floor(draw() * 19);
    const gustRoll = draw();
    let gustKt = windSpd;
    if (gustRoll < 0.35) {
      gustKt = Math.min(WIND_GUST_MAX_KT, windSpd + 1 + Math.floor(draw() * 6));
    }
    gustKt = clamp(gustKt, windSpd, WIND_GUST_MAX_KT);
    const tempC = -8 + Math.floor(draw() * 37);
    const visKm = (visibilityM / 1000).toFixed(1);
    const gustText = gustKt > windSpd ? 'G' + gustKt : '';
    const label = `QNH ${qnh} hPa · wind ${String(windDir).padStart(3, '0')}°/${windSpd}${gustText} kt MAG · ceiling ${ceilingFt} ft AGL · vis ${visKm} km · ${tempC}°C`;

    return {
      source: 'random',
      qnh,
      windDir,
      windSpd,
      gustKt,
      tempC,
      ceilingFt,
      ceilingAglFt: ceilingFt,
      visibilityM,
      visKm,
      label
    };
  }

  function selectRunway(weather, rng) {
    const draw = randomSource(rng);
    const windDir = Number(weather && weather.windDir) || 0;
    const windSpd = Number(weather && weather.windSpd) || 0;
    const headwind03 = windComponents(windDir, windSpd, '03').headwindKt;
    const headwind21 = windComponents(windDir, windSpd, '21').headwindKt;
    if (headwind21 > headwind03) return '21';
    if (headwind03 > headwind21) return '03';
    return draw() < 0.5 ? '03' : '21';
  }

  function selectApproach(weather, runwayId, starId, rng) {
    const draw = randomSource(rng);
    const options = optionsForStar(starId).filter((o) => o.runwayId === runwayId);
    if (options.length === 0) {
      throw new Error(`ArrivalSetup: no approaches for STAR "${starId}" RWY ${runwayId}`);
    }
    const ceilingRaw = weather && weather.ceilingFt != null ? weather.ceilingFt : weather && weather.ceilingAglFt;
    const ceiling = Number(ceilingRaw);
    const visibility = Number(weather && weather.visibilityM);
    const tempC = Number(weather && weather.tempC);
    const variantOptions = (ids) => ids.map((id) => options.find((o) => o.variantId === id)).filter(Boolean);

    if ((Number.isFinite(ceiling) && ceiling < 700) || (Number.isFinite(visibility) && visibility < 3000)) {
      const ilsx = options.find((o) => o.variantId === 'ILSX');
      if (!ilsx) throw new Error(`ArrivalSetup: ILS X unavailable for STAR "${starId}" RWY ${runwayId}`);
      return ilsx;
    }
    if ((Number.isFinite(ceiling) && ceiling < 1500) || (Number.isFinite(visibility) && visibility < 5000)) {
      const candidates = variantOptions(['ILSX', 'LOCX']);
      if (candidates.length === 0) throw new Error(`ArrivalSetup: no marginal-weather approach available`);
      return candidates[Math.floor(draw() * candidates.length) % candidates.length];
    }
    let ids = ['RNP', 'LNAV', 'LOCX', 'ILSX'];
    if (Number.isFinite(tempC) && tempC < BARO_VNAV_MIN_TEMP_C) {
      ids = ids.filter((id) => id !== 'RNP' && id !== 'LNAV');
    }
    const candidates = variantOptions(ids);
    if (candidates.length === 0) throw new Error(`ArrivalSetup: no good-weather approach available`);
    return candidates[Math.floor(draw() * candidates.length) % candidates.length];
  }

  function buildResult(mode, hidden, option, weather, startNm, buildOpts) {
    const scenario = approaches().buildScenario({
      runway: option.runwayId,
      variant: option.variantId,
      transition: option.transitionId,
      weather
    });
    return {
      mode,
      hidden,
      starId: option.starId,
      starName: option.starName,
      entryFix: option.entry,
      startFix: option.startFix,
      runwayId: option.runwayId,
      variantId: option.variantId,
      variantLabel: option.variantLabel,
      transitionId: option.transitionId,
      transitionName: option.transitionName,
      approachLabel: option.label,
      startNm,
      weather: scenario.weather,
      scenario
    };
  }

  function pickRandom(opts) {
    const options = opts || {};
    const draw = randomSource(options.rng);
    const supplied = options.weather && typeof options.weather === 'object';
    const baseWeather = supplied ? options.weather : generateWeather(draw);
    const runwayId = selectRunway(baseWeather, draw);
    const weather = withRunway(baseWeather, runwayId);
    const star = STARS[stadiumIndex(draw, STARS.length)];
    const startNm = 16 + stadiumIndex(draw, 9);
    const option = selectApproach(weather, runwayId, star.id, draw);
    return buildResult('random', true, option, weather, startNm);
  }

  function buildManual(opts) {
    const options = opts || {};
    const star = starFor(options.starId);
    const matches = starOptions(star).filter((o) =>
      o.runwayId === options.runwayId && o.variantId === options.variantId);
    if (matches.length === 0) {
      throw new Error(`ArrivalSetup: unsupported approach ${options.variantId || '(none)'} RWY ${options.runwayId || '(none)'} for STAR ${options.starId}`);
    }
    const option = matches[0];
    const wx = options.weather && typeof options.weather === 'object'
      ? options.weather
      : approaches().generateWeather(option.runwayId, option.variantId);
    const weather = withRunway(wx, option.runwayId);
    return buildResult('manual', false, option, weather, 18);
  }

  const api = {
    STARS,
    optionsForStar,
    withRunway,
    generateWeather,
    selectRunway,
    selectApproach,
    pickRandom,
    buildManual
  };
  global.ArrivalSetup = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
