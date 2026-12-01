// Buses: next departures at your nearest stops (timetable + live delays), and a live map of buses.
// Data: Bus Open Data Service (DfT): daily timetables (GTFS) and live bus positions every 5 minutes.
import { loadData, esc, miles, fmtMiles, ago, time, freshness, makeMap, sourceLine, minutesOld } from '../util.js';

const OPERATORS = { ARBB: 'Arriva', SCMY: 'Stagecoach', SCNH: 'Stagecoach', SCCM: 'Stagecoach', UNOE: 'Uno', UNIB: 'Uno', NATX: 'National Express', RRTR: 'Red Rose', ZSIN: 'Z&S', GPLM: 'Grant Palmer' };
const nice = s => (s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
const STOPS_SHOWN = 3, WINDOW_MIN = 120;
const londonKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/-/g, '');
const walk = m => `${Math.max(1, Math.round(m * 20))} min walk`;

// Upcoming departures at one stop, with live adjustment where we can match the bus.
function upcoming(depFile, live, liveOk) {
  if (!depFile) return [];
  const now = Date.now();
  const trips = liveOk && live && live.date === depFile.date ? live.trips : {};
  return depFile.deps.map(([t, line, to, idx, seq]) => {
    const sched = (depFile.base + t) * 1000;
    const L = trips[idx];
    if (L && L[1] >= seq) return null; // this bus has already passed the stop
    const delay = L ? Math.max(-60, L[0]) : null;
    const due = sched + (delay ?? 0) * 1000;
    return { line, to, sched, due, delay, live: !!L };
  }).filter(d => d && d.due >= now - 60000 && d.due <= now + WINDOW_MIN * 60000)
    .sort((a, b) => a.due - b.due);
}
const inMin = ms => { const m = Math.round((ms - Date.now()) / 60000); return m <= 0 ? 'due now' : m === 1 ? 'in 1 min' : m < 60 ? `in ${m} min` : `at ${time(ms)}`; };
const liveTag = d => !d.live ? '<span class="pill">Scheduled</span>'
  : Math.abs(d.delay) < 90 ? '<span class="pill good">Live · on time</span>'
  : d.delay > 0 ? `<span class="pill warn">Live · ${Math.round(d.delay / 60)} min late</span>`
  : `<span class="pill good">Live · ${Math.round(-d.delay / 60)} min early</span>`;
const liveWords = d => !d.live ? 'scheduled' : Math.abs(d.delay) < 90 ? 'on time' : d.delay > 0 ? `${Math.round(d.delay / 60)} minutes late` : 'a little early';

export default {
  id: 'buses', title: 'Buses', icon: '🚌', file: 'buses.json',
  dependsOnArea: true,

  // Loads live positions, stops, today's coverage + live delays, and departures for the nearest stops.
  async load(ctx) {
    const [positions, stops, live, coverage] = await Promise.all([
      loadData('buses.json'), loadData('bus/stops.json').catch(() => null),
      loadData('bus/live.json').catch(() => null), loadData('bus/coverage.json').catch(() => null),
    ]);
    const key = londonKey(new Date());
    const near = (stops?.stops || []).map(s => ({ ...s, dist: miles(ctx.pos, s) })).sort((a, b) => a.dist - b.dist).slice(0, 8);
    const deps = await Promise.all(near.map(s => loadData(`bus/dep/${key}/${s.id}.json`).catch(() => null)));
    const nearStops = near.map((s, i) => ({ ...s, depFile: deps[i] })).filter(s => s.depFile).slice(0, STOPS_SHOWN);
    const gaps = (coverage?.gaps || []).filter(g => (g.trips?.[key] ?? 1) === 0).map(g => g.operator);
    return { ...positions, stops, live, nearStops, gaps, dateKey: key };
  },

  status(d) {
    const pos = freshness(d, d?.sourceTime);
    if (pos.ok || d?.nearStops?.length) return { ok: true, time: pos.ok ? pos.time : d.stops?.fetchedAt };
    return pos;
  },

  freshLabel(d) {
    return this.liveOk(d) ? null : 'Timetable times · live positions paused';
  },

  liveOk(d) { return !!(d.live && d.live.ok && d.live.sourceTime && minutesOld(d.live.sourceTime) <= 15); },

  glance(d, ctx) {
    const liveOk = this.liveOk(d);
    const all = d.nearStops.flatMap(s => upcoming(s.depFile, d.live, liveOk).map(x => ({ ...x, stop: s })))
      .sort((a, b) => a.due - b.due);
    const n = all[0];
    if (n) return {
      icon: '🚌',
      main: `${n.line} to ${nice(n.to)}, ${inMin(n.due)}`,
      sub: `From ${n.stop.name} (${fmtMiles(n.stop.dist)})${n.live ? ` · ${liveWords(n).replace('minutes', 'min')}` : ' · scheduled'}`,
      speech: `Next bus near ${ctx.areaName}: the ${n.line} to ${nice(n.to)}, ${inMin(n.due)}, from ${n.stop.name}. It's ${liveWords(n)}.`,
    };
    const moving = (d.vehicles || []).filter(v => miles(ctx.pos, v) <= 1).length;
    return {
      icon: '🚌',
      main: d.gaps.length ? `${moving} buses moving within a mile` : 'No buses due soon',
      sub: d.gaps.length ? 'Some timetables are missing today: tap for details' : `None in the next ${WINDOW_MIN / 60} hours at your nearest stops`,
      speech: d.gaps.length ? `${moving} buses are moving within a mile. Some operators' timetables are missing today, so departure times are limited.` : 'No buses are due soon at your nearest stops.',
    };
  },

  render(d, ctx, el) {
    const liveOk = this.liveOk(d);
    const stopHtml = d.nearStops.map(s => {
      const list = upcoming(s.depFile, d.live, liveOk).slice(0, 6);
      return `<div class="panel"><h2>🚏 ${esc(s.name)}${s.towards?.length ? `<br><small>towards ${esc(nice(s.towards[0]))}</small>` : ''}</h2>
        <p class="meta">${fmtMiles(s.dist)} · ${walk(s.dist)}</p>
        <ul class="list">${list.map(x => `<li><span class="badge">${esc(x.line)}</span><span class="grow"><b>to ${esc(nice(x.to))}</b>
          <span class="meta"><br><b>${esc(inMin(x.due))}</b>${x.live && x.delay >= 90 ? ` (timetable said ${esc(time(x.sched))})` : inMin(x.due).startsWith('at') ? '' : ` · ${esc(time(x.due))}`}</span>
          <br>${liveTag(x)}</span></li>`).join('') || `<li>No departures in the next ${WINDOW_MIN / 60} hours.</li>`}</ul></div>`;
    }).join('');

    const gapNote = d.gaps.length ? `<div class="panel"><h2>Some timetables are missing today</h2><p>The official timetable data marks <b>${esc(d.gaps.join(', '))}</b> as not running today, but their buses are on the road. We can't show their departure times until the data is fixed; you can still see them moving on the live map below.</p></div>` : '';

    const all = (d.vehicles || []).map(v => ({ ...v, dist: miles(ctx.pos, v) })).sort((a, b) => a.dist - b.dist);
    const lines = [...new Set(all.map(v => v.line))].sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true }));
    const matched = d.live?.matched ?? 0;

    el.innerHTML = `
      <p class="tip">💡 Times marked <b>Live</b> are adjusted using where the bus is right now (checked every 5 minutes). <b>Scheduled</b> means we can only see the timetable.</p>
      ${gapNote}
      ${stopHtml || '<div class="panel"><p>No bus stops with departures found near you.</p></div>'}
      <div class="panel"><h2>Live map</h2><div id="busMap" class="map" role="img" aria-label="Map of buses near you"></div>
        <p class="hint">Blue dot: you. Green labels: buses, with their route number.</p>
        <div class="chips" role="group" aria-label="Filter by route"><button aria-pressed="true" data-line="">All routes</button>${lines.map(l => `<button aria-pressed="false" data-line="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        <ul class="list" id="busList"></ul></div>
      ${sourceLine('Bus Open Data Service (Department for Transport): timetables + live bus positions', d.sourceTime,
        `${(d.vehicles || []).length} buses reporting${liveOk ? `, ${matched} matched to their timetable` : ''}`)}`;

    const map = makeMap(el.querySelector('#busMap'), ctx.pos, 14);
    if (map) d.nearStops.forEach(s => L.circleMarker([s.lat, s.lon], { radius: 7, color: '#1d2b27', fillColor: '#fff', fillOpacity: 1, weight: 3 })
      .bindPopup(`🚏 <b>${esc(s.name)}</b><br>${fmtMiles(s.dist)}`).addTo(map));
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = filter => {
      const shown = all.filter(v => !filter || v.line === filter);
      el.querySelector('#busList').innerHTML = shown.slice(0, 12).map(v => `
        <li><span class="badge">${esc(v.line)}</span><span class="grow"><b>to ${esc(nice(v.destination) || 'unknown')}</b>
          <span class="meta"><br>${fmtMiles(v.dist)} away · ${esc(OPERATORS[v.operator] || v.operator || '')}${v.recordedAt ? ` · seen ${esc(ago(v.recordedAt))}` : ''}</span></span></li>`).join('')
        || '<li>No buses on this route are reporting right now.</li>';
      if (layer) {
        layer.clearLayers();
        shown.forEach(v => L.marker([v.lat, v.lon], {
          icon: L.divIcon({ className: 'bus-marker', html: esc(v.line), iconSize: [34, 24] }), title: `${v.line} to ${nice(v.destination)}`,
        }).bindPopup(`<b>${esc(v.line)}</b> to ${esc(nice(v.destination))}<br>${fmtMiles(v.dist)} away`).addTo(layer));
      }
    };
    draw('');
    el.querySelector('.chips').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      el.querySelectorAll('.chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      draw(b.dataset.line);
    });
    return this.glance(d, ctx).speech;
  },
};
