// MyMK4U data refresher. Runs in GitHub Actions every ~5 minutes.
// Fetches each source, normalises it into small JSON files, and records
// when the data was fetched and how fresh the source says it is.
// Usage: node scripts/refresh.mjs <outDir>
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = process.argv[2] || 'out';
const RAW = path.join(OUT, 'raw');
const now = new Date();
const env = process.env;

// MK area: bounding box [minLon, minLat, maxLon, maxLat] and centre
const BBOX = [-0.92, 51.95, -0.60, 52.17];
const CENTRE = { lat: 52.0406, lon: -0.7594 };

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(path.join(OUT, file), 'utf8')); } catch { return null; }
}
async function writeJson(file, obj) {
  await fs.writeFile(path.join(OUT, file), JSON.stringify(obj));
}
async function saveRaw(name, text) {
  // keep a small sample of the raw response so the team can see its shape
  await fs.writeFile(path.join(RAW, name), String(text).slice(0, 30000));
}
// Only refresh slow-changing files when older than maxAgeMin
async function isStale(file, maxAgeMin) {
  const j = await readJson(file);
  if (!j || !j.fetchedAt || !j.ok) return true;
  return (now - Date.parse(j.fetchedAt)) / 60000 > maxAgeMin;
}

async function get(url, opts = {}, timeoutMs = 60000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await r.text();
    return { status: r.status, text };
  } finally { clearTimeout(t); }
}

// Wrap each source so one failure never stops the others.
async function source(file, meta, fn) {
  const started = Date.now();
  try {
    const data = await fn();
    await writeJson(file, { ok: true, fetchedAt: now.toISOString(), ...meta, ...data });
    log('OK  ', file, `${Date.now() - started}ms`);
    return { file, ok: true };
  } catch (e) {
    // keep the previous good data, but record the error
    const prev = await readJson(file);
    const out = prev ? { ...prev, lastError: String(e.message || e), lastErrorAt: now.toISOString() }
                     : { ok: false, ...meta, lastError: String(e.message || e), lastErrorAt: now.toISOString() };
    await writeJson(file, out);
    log('FAIL', file, e.message);
    return { file, ok: false, error: String(e.message || e) };
  }
}

// ---------- Data Exchange (weather, air quality, UV) ----------
const DX = 'https://dxt.smccldx.co.uk:61002/apiservice_dataexchange/sensors/feeds';
async function dxLatest(feed, ds, rawName) {
  const r = await get(`${DX}/${feed}/datastream/${ds}/datapoints?version=1&limit=1`,
    { headers: { 'x-api-key': env.DATA_EXCHANGE_KEY || '' } });
  if (r.status !== 200) throw new Error(`Data Exchange ${feed.slice(0, 4)}/${ds} HTTP ${r.status}`);
  const j = JSON.parse(r.text);
  const row = j.data && j.data[0];
  if (!row) throw new Error(`Data Exchange ${feed.slice(0, 4)}/${ds} returned no rows`);
  let value = row.value;
  try { value = JSON.parse(value); } catch { /* plain value */ }
  if (rawName) await saveRaw(rawName, JSON.stringify(value, null, 1));
  return { eventTime: new Date(Date.parse(row.eventTime)).toISOString(), value };
}
const OW = 'fd431be3-5a9a-46ec-a1fd-fea8b40f134e'; // Open Weather - MK: 1 current, 2 air, 3 forecast
const UV = '51abb4d3-52fa-46c5-984a-3ce7b94d0f7f'; // UV Index - MK: 1 current, 2 forecast

async function weather() {
  const [cur, fc, air, uv, uvf] = await Promise.allSettled([
    dxLatest(OW, 1, 'dx_weather_current.json'),
    dxLatest(OW, 3, 'dx_weather_forecast.json'),
    dxLatest(OW, 2, 'dx_air.json'),
    dxLatest(UV, 1, 'dx_uv_current.json'),
    dxLatest(UV, 2, 'dx_uv_forecast.json'),
  ]);
  const v = p => (p.status === 'fulfilled' ? p.value : null);
  // Hourly forecast: the Data Exchange feed is 3-hourly, so hourly steps come from Open-Meteo (free, no key).
  // Open-Meteo only changes its forecast about once an hour, so ask it at most every 15 minutes.
  const prevHourly = (await readJson('weather.json'))?.hourly;
  let hourly = prevHourly && now - Date.parse(prevHourly.fetchedAt) < 15 * 60000 ? prevHourly : null;
  if (!hourly) try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${CENTRE.lat}&longitude=${CENTRE.lon}` +
      '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day' +
      '&timezone=GMT&forecast_days=2&wind_speed_unit=ms';
    const r = await get(u, {}, 30000);
    if (r.status !== 200) throw new Error(`Open-Meteo HTTP ${r.status}`);
    const h = JSON.parse(r.text).hourly;
    hourly = {
      source: 'Open-Meteo hourly forecast', fetchedAt: now.toISOString(),
      hours: h.time.map((t, i) => ({
        time: t + ':00Z', temp: h.temperature_2m[i], feels: h.apparent_temperature[i],
        pop: h.precipitation_probability[i], rain: h.precipitation[i], code: h.weather_code[i],
        wind: h.wind_speed_10m[i], gust: h.wind_gusts_10m[i], day: h.is_day[i] === 1,
      })),
    };
  } catch (e) { log('hourly forecast failed:', e.message); }
  if (!v(cur) && !v(fc)) throw new Error('No weather data: ' + [cur, fc].map(p => p.reason && p.reason.message).join('; '));
  return {
    source: 'BT Data Exchange: Open Weather - MK, UV Index - MK',
    current: v(cur), forecast: v(fc), air: v(air), uv: v(uv), uvForecast: v(uvf), hourly,
    errors: [cur, fc, air, uv, uvf].filter(p => p.status === 'rejected').map(p => p.reason.message),
  };
}

// ---------- Bus Open Data Service (live bus locations, SIRI-VM XML) ----------
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return m ? m[1].trim() : null;
}
async function buses() {
  const r = await get(`https://data.bus-data.dft.gov.uk/api/v1/datafeed/?boundingBox=${BBOX.join(',')}&api_key=${env.BUS_KEY || ''}`);
  if (r.status !== 200) throw new Error(`Bus Open Data HTTP ${r.status}`);
  await saveRaw('bods_sample.xml', r.text);
  const blocks = r.text.split('<VehicleActivity>').slice(1);
  const vehicles = blocks.map(b => ({
    line: tag(b, 'PublishedLineName') || tag(b, 'LineRef'),
    operator: tag(b, 'OperatorRef'),
    direction: tag(b, 'DirectionRef'),
    origin: (tag(b, 'OriginName') || '').replace(/_/g, ' '),
    destination: (tag(b, 'DestinationName') || '').replace(/_/g, ' '),
    lat: Number(tag(b, 'Latitude')), lon: Number(tag(b, 'Longitude')),
    bearing: tag(b, 'Bearing') ? Number(tag(b, 'Bearing')) : null,
    recordedAt: tag(b, 'RecordedAtTime'),
    vehicle: tag(b, 'VehicleRef'),
    originRef: tag(b, 'OriginRef'),
    originAimed: tag(b, 'OriginAimedDepartureTime'),
    frameDate: tag(b, 'DataFrameRef'),
  })).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
  // drop positions older than 15 minutes (a bus that stopped reporting)
  const fresh = vehicles.filter(x => !x.recordedAt || (now - Date.parse(x.recordedAt)) < 15 * 60000);
  const newest = fresh.reduce((m, x) => (x.recordedAt && x.recordedAt > m ? x.recordedAt : m), '');
  return { source: 'Bus Open Data Service (Department for Transport)', sourceTime: newest || null,
           totalReported: vehicles.length, vehicles: fresh };
}

// ---------- Bus delays: match live buses to today's timetable (built daily by timetable.py) ----------
const londonDateKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/-/g, '');
async function busLive() {
  const buses = await readJson('buses.json');
  if (!buses || !buses.ok) throw new Error('No live bus positions this run');
  const key = londonDateKey(now);
  const tt = await readJson(`bus/trips-${key}.json`);
  if (!tt) throw new Error(`No timetable built for ${key} yet`);
  // index every (stop, time) on every journey, plus journeys by route
  const index = new Map(), byLine = new Map();
  tt.trips.forEach((t, i) => {
    t.calls.forEach(c => { const k = `${c[0]}|${c[1]}`; if (!index.has(k)) index.set(k, []); index.get(k).push(i); });
    const L = String(t.line).toUpperCase(); if (!byLine.has(L)) byLine.set(L, []); byLine.get(L).push(i);
  });
  const proj = (lat, lon) => [lon * Math.cos(lat * Math.PI / 180) * 111320, lat * 110540];
  const out = {};
  let matched = 0, tried = 0, offRoute = 0;
  for (const v of buses.vehicles) {
    if (!v.originRef || !v.originAimed || !v.recordedAt) continue;
    tried++;
    const startSec = Math.round((Date.parse(v.originAimed) / 1000) - tt.base);
    const line = String(v.line || '').toUpperCase();
    const sameLine = i => String(tt.trips[i].line).toUpperCase() === line;
    // 1) the operator's start stop + time appears on a journey of the same route
    let cands = [...(index.get(`${v.originRef}|${startSec}`) || []), ...(index.get(`${v.originRef}|${startSec + 86400}`) || [])].filter(sameLine);
    // 2) fallback: same route, journey starting within 2 minutes of the stated start
    if (!cands.length) cands = (byLine.get(line) || []).filter(i => Math.abs(tt.trips[i].start - startSec) <= 120);
    if (!cands.length) continue;
    const [px, py] = proj(v.lat, v.lon);
    const fit = idx => {
      const pts = tt.trips[idx].calls.filter(c => c[2] != null);
      let best = { d: Infinity, i: 0, f: 0, pts };
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = proj(pts[i][2], pts[i][3]), [bx, by] = proj(pts[i + 1][2], pts[i + 1][3]);
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const f = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
        const d = Math.hypot(px - (ax + f * dx), py - (ay + f * dy));
        if (d < best.d) best = { d, i, f, pts };
      }
      return best;
    };
    let idx = cands[0], best = fit(idx);
    for (const c of cands.slice(1)) { const b = fit(c); if (b.d < best.d) { best = b; idx = c; } }
    const trip = tt.trips[idx], pts = best.pts;
    if (best.d > 600) { offRoute++; continue; } // too far from the route: don't trust the match
    const sched = pts[best.i][1] + best.f * (pts[best.i + 1][1] - pts[best.i][1]);
    const seen = Date.parse(v.recordedAt) / 1000 - tt.base;
    let delay = Math.round(seen - sched);
    if (best.i === 0 && best.f < 0.05 && delay < 0) delay = 0; // waiting at the first stop
    if (delay < -300 || delay > 5400) { offRoute++; continue; } // over 5 min early or 90 min late: probably a wrong match
    // index in the full call list of the last stop passed
    const passedStop = pts[best.i][0];
    const passed = trip.calls.findIndex(c => c[0] === passedStop);
    out[idx] = [delay, passed, Math.round(Date.parse(v.recordedAt) / 1000)];
    matched++;
  }
  return { source: 'Bus Open Data Service: live positions matched to timetables', sourceTime: buses.sourceTime,
           date: key, tried, matched, offRoute, trips: out };
}

// ---------- National Highways road and lane closures (DATEX II v3 JSON) ----------
async function nhPage(url) {
  const r = await get(url, { headers: { 'Ocp-Apim-Subscription-Key': env.NATIONAL_HIGHWAYS_KEY || '', 'X-Response-MediaType': 'application/json' } }, 90000);
  if (r.status !== 200) throw new Error(`National Highways HTTP ${r.status}`);
  return r.text;
}
async function traffic() {
  const base = 'https://api.data.nationalhighways.co.uk/roads/v2.0/closures';
  const first = await nhPage(base);
  await saveRaw('nh_closures_sample.json', first);
  await saveRaw('nh_closures_tail.txt', first.slice(-3000));
  const pages = [JSON.parse(first)];
  // Follow pagination if the API offers it (we look for any "next" style link)
  for (let i = 0; i < 20; i++) {
    const last = pages.at(-1);
    const nextLink = JSON.stringify(last).match(/"(?:next|nextLink|@odata\.nextLink|nextPage)"\s*:\s*"([^"]+)"/);
    if (!nextLink) break;
    const u = nextLink[1].startsWith('http') ? nextLink[1] : new URL(nextLink[1], base).toString();
    pages.push(JSON.parse(await nhPage(u)));
  }
  const inBox = (lat, lon) => lon >= BBOX[0] && lon <= BBOX[2] && lat >= BBOX[1] && lat <= BBOX[3];
  const items = [];
  let situations = 0;
  for (const pg of pages) {
    for (const sit of (pg.D2Payload?.situation || [])) {
      situations++;
      for (const wrap of (sit.situationRecord || [])) {
        const recType = Object.keys(wrap)[0];
        const rec = wrap[recType] || {};
        const txt = JSON.stringify(rec.locationReference || {});
        const coords = [];
        for (const m of txt.matchAll(/"posList":"([^"]+)"/g)) {
          const n = m[1].trim().split(/\s+/).map(Number);
          for (let k = 0; k + 1 < n.length; k += 2) coords.push([n[k], n[k + 1]]);
        }
        for (const m of txt.matchAll(/"latitude":(-?[\d.]+),"longitude":(-?[\d.]+)/g)) coords.push([+m[1], +m[2]]);
        const hit = coords.find(([la, lo]) => inBox(la, lo));
        if (!hit) continue;
        const v = rec.validity || {};
        const spec = v.validityTimeSpecification || {};
        const start = spec.overallStartTime || null, endT = spec.overallEndTime || null;
        const status = v.validityStatus || null; // active | suspended | definedByValidityTimeSpec
        const activeNow = status === 'active' ||
          (status === 'definedByValidityTimeSpec' && (!start || Date.parse(start) <= now) && (!endT || Date.parse(endT) >= now));
        const desc = (txt.match(/"locationDescription":"([^"]+)"/) || [])[1] || null;
        const road = (txt.match(/"roadName":"([^"]+)"/) || [])[1] || null;
        items.push({
          id: rec.idG || sit.idG,
          road, where: desc,
          comment: (rec.generalPublicComment || []).map(c => c.comment).filter(Boolean).join(' ') || null,
          cause: rec.cause?.causeType || null,
          unplanned: rec.source?.sourceIdentification ? !/roadworks|planned/i.test(rec.source.sourceIdentification) : null,
          sourceType: rec.source?.sourceIdentification || null,
          kind: recType.replace(/^sit/, ''),
          status, activeNow, start, end: endT,
          lat: hit[0], lon: hit[1],
          line: coords.filter(([la, lo]) => inBox(la, lo)).slice(0, 40),
          updated: rec.situationRecordVersionTime || sit.situationVersionTime || null,
        });
      }
    }
  }
  const pub = pages[0].D2Payload?.publicationTime || null;
  return { source: 'National Highways: Road and Lane Closures (M1, A5, A421 and other strategic roads)',
           sourceTime: pub, situationsNationally: situations, pages: pages.length, items };
}

// ---------- EV chargers (Open Charge Map) ----------
async function chargers() {
  const url = `https://api.openchargemap.io/v3/poi/?output=json&latitude=${CENTRE.lat}&longitude=${CENTRE.lon}` +
    `&distance=14&distanceunit=KM&maxresults=600&compact=false&verbose=false&key=${env.CHARGE_KEY || ''}`;
  const r = await get(url, { headers: { 'User-Agent': 'MyMK4U student hackathon app' } }, 90000);
  if (r.status !== 200) throw new Error(`Open Charge Map HTTP ${r.status}`);
  await saveRaw('ocm_sample.json', r.text);
  const j = JSON.parse(r.text);
  const sites = j.map(p => ({
    id: p.ID,
    name: p.AddressInfo?.Title || 'Charging point',
    address: [p.AddressInfo?.AddressLine1, p.AddressInfo?.Town, p.AddressInfo?.Postcode].filter(Boolean).join(', '),
    lat: p.AddressInfo?.Latitude, lon: p.AddressInfo?.Longitude,
    operator: p.OperatorInfo?.Title || null,
    usage: p.UsageType?.Title || null,
    cost: p.UsageCost || null,
    points: p.NumberOfPoints || null,
    operational: p.StatusType ? !!p.StatusType.IsOperational : null,
    status: p.StatusType?.Title || null,
    statusUpdated: p.DateLastStatusUpdate || null,
    verified: p.DateLastVerified || null,
    connectors: (p.Connections || []).map(c => ({
      type: c.ConnectionType?.Title || null, kw: c.PowerKW || null, qty: c.Quantity || null,
      level: c.Level?.Title || null, status: c.StatusType?.Title || null,
    })),
  })).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  return { source: 'Open Charge Map (community-maintained register)', sites };
}

// ---------- Car parks (OpenStreetMap via Overpass) ----------
async function carParks() {
  const q = `[out:json][timeout:60];(nwr["amenity"="parking"]["access"!~"private|customers|no"](${BBOX[1]},${BBOX[0]},${BBOX[3]},${BBOX[2]}););out center tags;`;
  // The main Overpass server is often busy; try mirrors in turn.
  const mirrors = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
                   'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  let r = null; const errs = [];
  for (const m of mirrors) {
    try {
      r = await get(`${m}?data=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'MyMK4U student hackathon app' } }, 90000);
      if (r.status === 200 && r.text.trim().startsWith('{')) break;
      errs.push(`${new URL(m).host} HTTP ${r.status}`); r = null;
    } catch (e) { errs.push(`${new URL(m).host} ${e.message}`); r = null; }
  }
  if (!r) throw new Error('Overpass: ' + errs.join('; '));
  const j = JSON.parse(r.text);
  const parks = j.elements.map(e => {
    const t = e.tags || {};
    return {
      id: `${e.type}/${e.id}`,
      name: t.name || null,
      lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
      capacity: t.capacity ? Number(t.capacity) || null : null,
      disabled: t['capacity:disabled'] || null,
      parentChild: t['capacity:parent'] || null,
      evSpaces: t['capacity:charging'] || null,
      fee: t.fee || null,
      charge: t.charge || null,
      hours: t.opening_hours || null,
      maxstay: t.maxstay || null,
      type: t.parking || null,
      operator: t.operator || null,
      access: t.access || null,
    };
  }).filter(p => Number.isFinite(p.lat) && (p.name || (p.capacity && p.capacity >= 30)));
  return { source: 'OpenStreetMap contributors (car park locations and details)', parks };
}

// ---------- Bikes & scooters: Lime (BT Data Exchange) + Santander Cycles MK (nextbike) ----------
const LIME = '9bb8f67e-7060-476e-8341-89f3b7109223'; // Lime Scooters - MK: stream 1 = vehicles (GBFS free_bike_status)
const LIME_BIKE_TYPE = '3';
const inBox = v => v.lon >= BBOX[0] && v.lon <= BBOX[2] && v.lat >= BBOX[1] && v.lat <= BBOX[3];
async function bikes() {
  const s = await dxLatest(LIME, 1, 'dx_lime.json');
  dxLatest(LIME, 5, 'dx_lime_status.json').catch(() => null); // sample kept for the team (vehicle type breakdown)
  let v = s.value;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { /* leave */ } }
  const arr = Array.isArray(v) ? v : (v?.data?.bikes || v?.bikes || v?.data?.vehicles || v?.vehicles || []);
  if (!arr.length) throw new Error('Lime feed returned no vehicles');
  const kinds = {};
  const vehicles = arr.map(b => {
    const kind = String(b.vehicle_type_id ?? b.vehicle_type ?? b.type ?? '');
    // Lime vehicle types (same in every Lime GBFS feed): 1-2 = e-scooter, 3 = e-bike, 4 = pedal bike
    kinds[kind] = (kinds[kind] || 0) + 1;
    const range = Number(b.current_range_meters ?? b.range_m);
    return {
      lat: +Number(b.lat).toFixed(5), lon: +Number(b.lon).toFixed(5),
      kind: /bike/i.test(kind) || kind === LIME_BIKE_TYPE ? 'bike' : 'scooter',
      miles: Number.isFinite(range) ? Math.round(range / 1609) : null,
      usable: ![b.is_disabled, b.is_reserved, b.disabled, b.reserved].some(x => x === true || x === 1),
    };
  }).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon) && inBox(x) && x.usable)
    .map(({ usable, ...x }) => x);

  // Santander Cycles MK runs on nextbike. Their live feed still lists the MK scheme; record whatever it has.
  let docks = [], santander = 'no-data';
  try {
    const r = await get('https://maps.nextbike.net/maps/nextbike-live.json?domains=ku', {}, 30000);
    const j = JSON.parse(r.text);
    const places = (j.countries || []).flatMap(c => (c.cities || []).flatMap(ci => ci.places || []));
    docks = places.filter(p => !p.bike && Number.isFinite(p.lat)).map(p => ({
      name: p.name, lat: p.lat, lon: p.lng, bikes: p.bikes_available_to_rent ?? p.bikes ?? 0, racks: p.bike_racks ?? null,
    })).filter(inBox);
    santander = docks.length ? 'ok' : 'listed-but-empty';
  } catch (e) { santander = 'error: ' + e.message; }
  return { source: 'BT Data Exchange: Lime Scooters - MK; nextbike (Santander Cycles MK)', sourceTime: s.eventTime,
           vehicles, kinds, docks, santander };
}

// ---------- Stale-feed record (for the presentation; not shown in the app) ----------
// Every run adds one row per source to health/checks.csv and rewrites health/summary.csv.
const CHECKS = [
  ['Data Exchange: weather now', 'weather.json', d => d.current?.eventTime, 120],
  ['Data Exchange: 5-day forecast', 'weather.json', d => d.forecast?.eventTime, 360],
  ['Data Exchange: air quality', 'weather.json', d => d.air?.eventTime, 120],
  ['Data Exchange: UV now', 'weather.json', d => d.uv?.eventTime, 120],
  ['Data Exchange: UV forecast', 'weather.json', d => d.uvForecast?.eventTime, 1440],
  ['Data Exchange: Lime scooters', 'bikes.json', d => d.sourceTime, 15],
  ['Open-Meteo: hourly forecast', 'weather.json', d => d.hourly?.fetchedAt, 180],
  ['Bus Open Data: live positions', 'buses.json', d => d.sourceTime, 15],
  ['Bus Open Data: timetable for today', 'bus/dates.json', d => (d.dates || []).some(x => x.date === londonDate(0) && x.trips > 0) ? d.fetchedAt : null, 36 * 60],
  ['National Highways: closures', 'traffic.json', d => d.sourceTime || d.fetchedAt, 60],
  ['Open Charge Map: chargers', 'chargers.json', d => d.fetchedAt, 7 * 24 * 60],
  ['nextbike: Santander Cycles MK docks', 'bikes.json', d => (d.docks || []).length ? d.fetchedAt : null, 15],
];
function londonDate(addDays) {
  const d = new Date(now.getTime() + addDays * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/-/g, '');
}
const csvCell = x => /[",\n]/.test(String(x ?? '')) ? `"${String(x).replace(/"/g, '""')}"` : String(x ?? '');
async function recordHealth() {
  await fs.mkdir(path.join(OUT, 'health'), { recursive: true });
  const rows = [];
  for (const [name, file, pick, limit] of CHECKS) {
    const d = await readJson(file);
    let status, age = '', detail = '';
    const t = d ? pick(d) : null;
    if (!d) status = 'missing';
    else if (!t) { status = 'missing'; detail = d.lastError || 'no data in this part of the feed'; }
    else {
      age = Math.round((now - Date.parse(t)) / 60000);
      status = age <= limit ? 'fresh' : 'stale';
      if (d.lastErrorAt === now.toISOString()) { status = 'error'; detail = d.lastError; }
    }
    rows.push([now.toISOString(), name, status, age, limit, detail]);
  }
  const fileCsv = path.join(OUT, 'health', 'checks.csv');
  let old = '';
  try { old = await fs.readFile(fileCsv, 'utf8'); } catch { /* first run */ }
  const header = 'checked_at,source,status,age_minutes,limit_minutes,detail';
  const cutoff = now.getTime() - 14 * 864e5; // keep two weeks
  const kept = old.split('\n').slice(1).filter(l => l && Date.parse(l.slice(0, 24)) >= cutoff);
  const all = [...kept, ...rows.map(r => r.map(csvCell).join(','))];
  await fs.writeFile(fileCsv, [header, ...all].join('\n') + '\n');

  // Times when the refresh itself wasn't running count too: a check is due every 5 minutes,
  // so any longer gap between checks is time when nobody could see whether the data was fresh.
  const SLOT = 5 * 60000;
  const times = [...new Set(all.map(l => l.slice(0, 24)))].map(Date.parse).filter(Number.isFinite).sort((x, y) => x - y);
  const gaps = [];
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap > 1.5 * SLOT) gaps.push({ from: times[i - 1], to: times[i], missed: Math.round(gap / SLOT) - 1 });
  }
  const notChecked = gaps.reduce((n, g) => n + g.missed, 0);
  await fs.writeFile(path.join(OUT, 'health', 'gaps.csv'), ['refresh_stopped_after,refresh_restarted_at,minutes_without_checks',
    ...gaps.map(g => [new Date(g.from).toISOString(), new Date(g.to).toISOString(), Math.round((g.to - g.from) / 60000)].join(','))].join('\n') + '\n');

  // summary per source
  const by = new Map();
  for (const line of all) {
    const m = line.match(/^([^,]+),("(?:[^"]|"")*"|[^,]*),([^,]*),([^,]*)/);
    if (!m) continue;
    const [, at, src, status, age] = m;
    const name = src.replace(/^"|"$/g, '').replace(/""/g, '"');
    const s = by.get(name) || { checks: 0, fresh: 0, stale: 0, missing: 0, error: 0, first: at, last: at, lastFresh: '', worstAge: 0 };
    s.checks++; s[status] = (s[status] || 0) + 1; s.last = at;
    if (status === 'fresh') s.lastFresh = at;
    if (age !== '') s.worstAge = Math.max(s.worstAge, Number(age));
    by.set(name, s);
  }
  // fresh_percent is out of every 5-minute slot since the first check, including slots with no check
  const sum = ['source,fresh_percent,checks_due,checks_run,not_checked_refresh_down,fresh,stale,missing,errors,oldest_data_seen_minutes,last_fresh_at,first_check,last_check',
    ...[...by].map(([n, s]) => {
      const due = s.checks + notChecked;
      return [n, Math.round(100 * s.fresh / due), due, s.checks, notChecked, s.fresh, s.stale, s.missing, s.error, s.worstAge, s.lastFresh, s.first, s.last].map(csvCell).join(',');
    })];
  await fs.writeFile(path.join(OUT, 'health', 'summary.csv'), sum.join('\n') + '\n');
}

// ---------- Neighbourhoods (police.uk boundaries -> picker + centroids) ----------
const NBHDS = [
  ['N337', 'City Centre & Campbell Park'], ['N434', 'Bradwell & Stantonbury'], ['N435', 'Campbell Park South & Woughton'],
  ['N436', 'Central Bletchley & Fenny Stratford'], ['N438', 'Danesborough & Walton'], ['N439', 'Great Linford'],
  ['N440', 'Loughton Park'], ['N441', 'Middleton'], ['N442', 'Newport Pagnell'], ['N443', 'Rural Milton Keynes'],
  ['N444', 'Shenley Brook End & Tattenhoe'], ['N445', 'Stony Stratford & Wolverton'], ['N446', 'West Bletchley'],
];
async function neighbourhoods() {
  const list = [];
  for (const [id, name] of NBHDS) {
    const r = await get(`https://data.police.uk/api/thames-valley/${id}/boundary`);
    if (r.status !== 200) throw new Error(`police.uk ${id} HTTP ${r.status}`);
    const pts = JSON.parse(r.text).map(p => [Number(p.latitude), Number(p.longitude)]);
    const step = Math.max(1, Math.ceil(pts.length / 120));
    const poly = pts.filter((_, i) => i % step === 0).map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
    // area-weighted centroid (shoelace) so odd shapes still get a sensible centre
    let A = 0, cx = 0, cy = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [y0, x0] = pts[j], [y1, x1] = pts[i];
      const f = x0 * y1 - x1 * y0; A += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    const centre = A ? [cy / (3 * A), cx / (3 * A)] : pts[0];
    list.push({ id, name, lat: +centre[0].toFixed(5), lon: +centre[1].toFixed(5), poly });
    await new Promise(res => setTimeout(res, 300));
  }
  return { source: 'police.uk neighbourhood boundaries (Thames Valley Police)', neighbourhoods: list };
}

// ---------- run ----------
await fs.mkdir(RAW, { recursive: true });
// "live" mode (every minute): weather, buses, traffic, bikes & scooters, fetched side by side.
// "full" mode (every 5 minutes): the same, plus the slow-changing lists and the stale-feed record.
const MODE = process.argv[3] || 'full';
await fs.mkdir(path.join(OUT, 'bus'), { recursive: true });
const results = (await Promise.all([
  source('weather.json', { maxAgeMin: 120 }, weather),
  (async () => [await source('buses.json', { maxAgeMin: 15 }, buses), await source('bus/live.json', { maxAgeMin: 15 }, busLive)])(),
  source('traffic.json', { maxAgeMin: 60 }, traffic),
  source('bikes.json', { maxAgeMin: 15 }, bikes),
])).flat();
if (MODE === 'live') {
  log('live done', results.filter(r => r.ok).length + '/' + results.length, 'ok', `${((Date.now() - now) / 1000).toFixed(1)}s`);
  process.exit(0);
}
// Car parks and EV chargers rarely change: chargers are re-checked once a day, car parks once a week.
if (await isStale('chargers.json', 24 * 60)) results.push(await source('chargers.json', { maxAgeMin: 7 * 24 * 60 }, chargers));
if (await isStale('carparks.json', 7 * 24 * 60)) results.push(await source('carparks.json', { maxAgeMin: 60 * 24 * 60 }, carParks));
if (await isStale('neighbourhoods.json', 30 * 24 * 60)) results.push(await source('neighbourhoods.json', { maxAgeMin: 365 * 24 * 60 }, neighbourhoods));
await writeJson('status.json', { runAt: now.toISOString(), results });
try { await recordHealth(); } catch (e) { log('health record failed:', e.message); }
log('done', results.filter(r => r.ok).length + '/' + results.length, 'ok');
