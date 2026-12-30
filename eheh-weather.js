/* Optional live weather for EHEH from Open-Meteo (no key, CORS enabled).
 * Pure conversion helpers plus a bounded fetch wrapper. Only called on an
 * explicit user action; the offline trainer never depends on this file's
 * network path.
 */
(function (global) {
  'use strict';

  const API_URL = 'https://api.open-meteo.com/v1/forecast';
  const STATION = { id: 'EHEH', lat: 51.4501, lon: 5.3745, varDeg: 3 };
  const CURRENT_FIELDS = [
    'temperature_2m', 'relative_humidity_2m', 'dew_point_2m',
    'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
    'pressure_msl', 'visibility', 'weather_code', 'cloud_cover',
    'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high'
  ];
  const RUNWAY_CRS = { '03': 32, '21': 212 };
  const DEFAULT_TIMEOUT_MS = 10000;
  const LCL_FT_PER_C = 410;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mod = (v, m) => ((v % m) + m) % m;
  const rad = (d) => (d * Math.PI) / 180;

  function weatherError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function runwayCourse(runwayId) {
    const id = String(runwayId);
    const approaches = global.EHEHApproaches;
    if (approaches && approaches.RUNWAYS && approaches.RUNWAYS[id] && Number.isFinite(approaches.RUNWAYS[id].crs)) {
      return approaches.RUNWAYS[id].crs;
    }
    return RUNWAY_CRS[id] != null ? RUNWAY_CRS[id] : RUNWAY_CRS['21'];
  }

  // Wind direction is magnetic, matching the trainer's exercise weather.
  // Positive crosswind is from the right; negative is from the left.
  function windComponents(windDir, windSpd, runwayId) {
    const relative = rad(windDir - runwayCourse(runwayId));
    const headwindKt = Math.round(windSpd * Math.cos(relative)) || 0;
    const crosswindKt = Math.round(windSpd * Math.sin(relative)) || 0;
    return { headwindKt, crosswindKt };
  }

  function requireNumber(obj, key, label) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw weatherError('invalid', `Live weather response is missing valid ${label}.`);
    }
    return v;
  }

  function optionalNumber(obj, key) {
    const v = obj[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  // Open-Meteo does not publish an aviation ceiling. Estimate it from low
  // cloud cover and the temperature/dew-point spread (LCL), falling back to
  // the mid/high layers or an effectively unlimited ceiling when clear.
  function estimateCeiling(opts) {
    const tempC = clamp(Number(opts.tempC) || 0, -80, 60);
    const dewC = clamp(Number(opts.dewPointC) || 0, -100, 60);
    const low = clamp(Number(opts.cloudLow) || 0, 0, 100);
    const mid = clamp(Number(opts.cloudMid) || 0, 0, 100);
    const high = clamp(Number(opts.cloudHigh) || 0, 0, 100);
    let ceilingFt;
    let source;
    let note;
    if (low >= 50) {
      const spread = Math.max(0, tempC - dewC);
      ceilingFt = Math.round(clamp(spread * LCL_FT_PER_C, 100, 10000));
      source = 'lcl';
      note = `estimated from low cloud ${Math.round(low)}% and ${spread.toFixed(1)}°C temp–dewpoint spread (LCL)`;
    } else if (mid >= 50) {
      ceilingFt = 12000;
      source = 'mid';
      note = `estimated from mid-level cloud ${Math.round(mid)}% (no low ceiling; mid-deck fallback)`;
    } else if (high >= 50) {
      ceilingFt = 25000;
      source = 'high';
      note = `estimated from high cloud ${Math.round(high)}% only (high-deck fallback)`;
    } else {
      ceilingFt = 30000;
      source = 'none';
      note = 'no low/mid/high cloud reported; no ceiling (30,000 ft fallback)';
    }
    return {
      ceilingFt,
      ceilingAglFt: ceilingFt,
      ceilingEstimated: true,
      ceilingSource: source,
      ceilingNote: `ceiling ${note}`
    };
  }

  function formatVisKm(meters) {
    return (meters / 1000).toFixed(1);
  }

  function validateObservedAt(value) {
    if (typeof value !== 'string') return null;
    // Only accept a plain ISO timestamp from the API; never pass arbitrary text through.
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z)?$/.test(value) ? value : null;
  }

  function fromOpenMeteo(payload, runwayId) {
    if (!payload || typeof payload !== 'object' || typeof payload.current !== 'object' || payload.current === null) {
      throw weatherError('invalid', 'Live weather response has an unexpected format.');
    }
    const cur = payload.current;
    const tempRaw = clamp(requireNumber(cur, 'temperature_2m', 'temperature'), -80, 60);
    const dewRaw = clamp(requireNumber(cur, 'dew_point_2m', 'dew point'), -100, 60);
    const windSpd = Math.round(clamp(requireNumber(cur, 'wind_speed_10m', 'wind speed'), 0, 150));
    const windDirTrue = mod(requireNumber(cur, 'wind_direction_10m', 'wind direction'), 360);
    const windDir = mod(Math.round(windDirTrue) - STATION.varDeg, 360);
    const gustRaw = optionalNumber(cur, 'wind_gusts_10m');
    const gustKt = Math.max(windSpd, gustRaw == null ? windSpd : Math.round(clamp(gustRaw, 0, 200)));
    const qnh = Math.round(clamp(requireNumber(cur, 'pressure_msl', 'pressure'), 850, 1085));
    const visibilityM = Math.round(clamp(requireNumber(cur, 'visibility', 'visibility'), 0, 100000));
    const tempC = Math.round(tempRaw);
    const cloudLow = clamp(optionalNumber(cur, 'cloud_cover_low') ?? 0, 0, 100);
    const cloudMid = clamp(optionalNumber(cur, 'cloud_cover_mid') ?? 0, 0, 100);
    const cloudHigh = clamp(optionalNumber(cur, 'cloud_cover_high') ?? 0, 0, 100);
    const ceiling = estimateCeiling({ tempC: tempRaw, dewPointC: dewRaw, cloudLow, cloudMid, cloudHigh });
    const wind = windComponents(windDir, windSpd, runwayId);
    const visKm = formatVisKm(visibilityM);
    const observedAt = validateObservedAt(cur.time);
    const gustText = gustKt > windSpd ? 'G' + gustKt : '';
    const label = `LIVE · QNH ${qnh} hPa · wind ${String(windDir).padStart(3, '0')}°/${windSpd}${gustText} kt MAG · ceil ~${ceiling.ceilingFt} ft AGL est · vis ${visKm} km · ${tempC}°C`;
    return {
      source: 'live',
      sourceName: 'Open-Meteo',
      station: STATION.id,
      observedAt,
      qnh,
      windDir,
      windSpd,
      gustKt,
      tempC,
      ceilingFt: ceiling.ceilingFt,
      ceilingAglFt: ceiling.ceilingAglFt,
      ceilingEstimated: ceiling.ceilingEstimated,
      ceilingSource: ceiling.ceilingSource,
      ceilingNote: ceiling.ceilingNote,
      visibilityM,
      visKm,
      headwindKt: wind.headwindKt,
      crosswindKt: wind.crosswindKt,
      label
    };
  }

  function withRunway(weather, runwayId) {
    if (!weather || typeof weather !== 'object') return weather;
    const wind = windComponents(Number(weather.windDir) || 0, Number(weather.windSpd) || 0, runwayId);
    return Object.assign({}, weather, wind);
  }

  function buildUrl() {
    const params = new URLSearchParams({
      latitude: String(STATION.lat),
      longitude: String(STATION.lon),
      current: CURRENT_FIELDS.join(','),
      wind_speed_unit: 'kn',
      timezone: 'UTC',
      forecast_days: '1'
    });
    return `${API_URL}?${params.toString()}`;
  }

  async function fetchLiveWeather(runwayId, opts) {
    const options = opts || {};
    const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) throw weatherError('network', 'Live weather is unavailable in this browser.');
    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    let controller = null;
    let timer = null;
    let timedOut = false;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timer = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (err) { /* already settled */ }
      }, timeoutMs);
    }
    try {
      const request = { headers: { Accept: 'application/json' }, cache: 'no-store' };
      if (controller) request.signal = controller.signal;
      const res = await fetchImpl(buildUrl(), request);
      if (!res || !res.ok) {
        const status = res && Number.isFinite(res.status) ? ` (HTTP ${res.status})` : '';
        throw weatherError('http', `Live weather service returned an error${status}.`);
      }
      let payload;
      try {
        payload = await res.json();
      } catch (err) {
        throw weatherError('parse', 'Live weather response could not be read.');
      }
      return fromOpenMeteo(payload, runwayId);
    } catch (err) {
      if (err && typeof err.code === 'string' && err.message) throw err;
      if (timedOut || (err && err.name === 'AbortError')) {
        throw weatherError('timeout', 'Live weather request timed out. Check connection and try again.');
      }
      throw weatherError('network', 'Unable to reach live weather. Check connection and try again.');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const api = {
    API_URL,
    STATION,
    CURRENT_FIELDS,
    buildUrl,
    windComponents,
    estimateCeiling,
    fromOpenMeteo,
    withRunway,
    fetchLiveWeather
  };
  global.EHEHWeather = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
