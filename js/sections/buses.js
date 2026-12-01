// Live buses near you. Data: Bus Open Data Service (DfT), live vehicle locations.
import { esc, miles, fmtMiles, ago, freshness, makeMap, sourceLine } from '../util.js';

const OPERATORS = { ARBB: 'Arriva', SCMY: 'Stagecoach', SCNH: 'Stagecoach', UNOE: 'Uno', CBBH: 'Centrebus', RBTS: 'Red Rose' };
const NEAR = 1; // miles
const nice = s => (s || '').replace(/\s+/g, ' ').trim();

function nearby(d, pos) {
  return (d.vehicles || [])
    .map(v => ({ ...v, dist: miles(pos, v) }))
    .sort((a, b) => a.dist - b.dist);
}

export default {
  id: 'buses', title: 'Buses', icon: '🚌', file: 'buses.json',

  status(d) { return freshness(d, d?.sourceTime); },

  glance(d, ctx) {
    const all = nearby(d, ctx.pos);
    const near = all.filter(v => v.dist <= NEAR);
    const first = all[0];
    if (!first) return { icon: '🚌', main: 'No buses reporting', sub: 'Buses may not be running right now', speech: 'No buses are reporting their location right now.' };
    return {
      icon: '🚌',
      main: near.length ? `${near.length} bus${near.length === 1 ? '' : 'es'} within a mile` : 'No buses within a mile',
      sub: `Nearest: ${first.line} to ${nice(first.destination) || 'unknown'}, ${fmtMiles(first.dist)}`,
      speech: `${near.length} buses within a mile of ${ctx.areaName}. The nearest is the ${first.line} to ${nice(first.destination)}, ${fmtMiles(first.dist)} away.`,
    };
  },

  render(d, ctx, el) {
    const all = nearby(d, ctx.pos);
    const lines = [...new Set(all.map(v => v.line))].sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true }));
    el.innerHTML = `
      <p class="tip">💡 These are buses moving right now, shown by where they are. Tap a line to see only that route.</p>
      <div class="panel"><h2>Live map</h2><div id="busMap" class="map" role="img" aria-label="Map of buses near you"></div>
        <p class="hint">Blue dot: you. Green labels: buses, with their route number.</p></div>
      <div class="panel"><h2>Buses near ${esc(ctx.areaName)}</h2>
        <div class="chips" role="group" aria-label="Filter by route"><button aria-pressed="true" data-line="">All routes</button>${lines.map(l => `<button aria-pressed="false" data-line="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        <ul class="list" id="busList"></ul></div>
      <div class="panel"><h2>Bus times</h2><p>Live departure times for each stop are coming next. For now, check the timetable with your operator, e.g. <a href="https://www.arrivabus.co.uk/" rel="noopener">Arriva</a>.</p></div>
      ${sourceLine(d.source, d.sourceTime, `${d.vehicles.length} buses reporting across MK`)}`;

    const map = makeMap(el.querySelector('#busMap'), ctx.pos, 13);
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = filter => {
      const shown = all.filter(v => !filter || v.line === filter);
      el.querySelector('#busList').innerHTML = shown.slice(0, 25).map(v => `
        <li><span class="badge">${esc(v.line)}</span><span class="grow"><b>to ${esc(nice(v.destination) || 'unknown')}</b>
          <span class="meta"><br>${fmtMiles(v.dist)} away · ${esc(OPERATORS[v.operator] || v.operator || '')}${v.recordedAt ? ` · seen ${esc(ago(v.recordedAt))}` : ''}</span></span></li>`).join('')
        || '<li>No buses on this route are reporting right now.</li>';
      if (layer) {
        layer.clearLayers();
        shown.forEach(v => L.marker([v.lat, v.lon], {
          icon: L.divIcon({ className: 'bus-marker', html: esc(v.line), iconSize: [34, 24] }),
          title: `${v.line} to ${nice(v.destination)}`,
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
