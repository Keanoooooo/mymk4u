// EV chargers. Data: Open Charge Map (community-maintained register; listed status, not live availability).
import { esc, miles, fmtMiles, dateMonth, dateLong, freshness, makeMap, sourceLine, directions } from '../util.js';

const maxKw = s => Math.max(0, ...s.connectors.map(c => c.kw || 0));
const speed = kw => (kw >= 50 ? ['Rapid', 'good'] : kw >= 7 ? ['Fast', ''] : kw > 0 ? ['Slow', ''] : ['Speed unknown', '']);
const working = s => s.operational !== false && !/not operational|removed|planned/i.test(s.status || '');

function nearby(d, pos, filter) {
  return (d.sites || []).filter(working)
    .filter(s => !filter || (filter === 'rapid' ? maxKw(s) >= 50 : !/membership|private|restricted/i.test(s.usage || '')))
    .map(s => ({ ...s, dist: miles(pos, s), kw: maxKw(s) }))
    .sort((a, b) => a.dist - b.dist);
}

export default {
  id: 'ev', title: 'EV chargers', icon: '🔌', file: 'chargers.json',
  static: true,

  status(d) { return freshness(d, d?.fetchedAt); },

  glance(d, ctx) {
    const list = nearby(d, ctx.pos);
    const near = list.filter(s => s.dist <= 2);
    const rapid = near.filter(s => s.kw >= 50).length;
    const first = list[0];
    return {
      icon: '🔌',
      main: `${near.length} charging site${near.length === 1 ? '' : 's'} within 2 miles`,
      sub: first ? `${rapid} rapid · nearest ${fmtMiles(first.dist)}` : 'None listed nearby',
      speech: `${near.length} charging sites within 2 miles, ${rapid} of them rapid. ${first ? `The nearest is ${first.name}, ${fmtMiles(first.dist)} away.` : ''}`,
    };
  },

  render(d, ctx, el) {
    el.innerHTML = `
      <p class="tip">💡 Rapid chargers (50 kW or more) can add roughly 80–100 miles in 30 minutes. Fast chargers suit longer stops, like shopping or work.</p>
      <div class="chips" role="group" aria-label="Filter chargers">
        <button aria-pressed="true" data-f="">All</button><button aria-pressed="false" data-f="rapid">Rapid only</button><button aria-pressed="false" data-f="open">No membership needed</button>
      </div>
      <div class="panel"><h2>Map</h2><div id="evMap" class="map" role="img" aria-label="Map of EV chargers near you"></div></div>
      <div class="panel"><h2>Chargers near ${esc(ctx.areaName)}</h2><ul class="list" id="evList"></ul></div>
      <div class="panel"><h2>Is it free right now?</h2><p>Charger operators must publish live availability, but each one does it separately, so there's no single trusted feed yet. Check the operator's app before you go.</p></div>
      ${sourceLine(d.source, null, `list checked ${esc(dateLong(d.fetchedAt))}`)}`;
    const map = makeMap(el.querySelector('#evMap'), ctx.pos, 13);
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = f => {
      const all = nearby(d, ctx.pos, f);
      const list = all.slice(0, shown);
      el.querySelector('#evList').innerHTML = list.map(s => {
        const [sp, cls] = speed(s.kw);
        const types = [...new Set(s.connectors.map(c => c.type).filter(Boolean))].join(', ');
        return `<li><span class="badge" aria-hidden="true">⚡</span><span class="grow"><b>${esc(s.name)}</b> <span class="pill ${cls}">${sp}${s.kw ? ` ${s.kw} kW` : ''}</span>
          <span class="meta"><br>${fmtMiles(s.dist)} away${s.operator ? ` · ${esc(s.operator)}` : ''}${s.points ? ` · ${s.points} charger${s.points === 1 ? '' : 's'}` : ''}${types ? ` · ${esc(types)}` : ''}
          ${s.cost ? `<br>Price: ${esc(s.cost.length > 60 ? s.cost.slice(0, 57) + '…' : s.cost)}` : ''}${/membership/i.test(s.usage || '') ? '<br>Needs the operator’s app or card' : ''}
          ${s.verified ? `<br>Listed as working, last checked ${esc(dateMonth(s.verified))}` : ''}</span>
          <br><a href="${directions(s.lat, s.lon)}" target="_blank" rel="noopener">Directions</a></span></li>`;
      }).join('') || '<li>No chargers match this filter nearby.</li>';
      if (all.length > shown) el.querySelector('#evList').insertAdjacentHTML('beforeend', `<li><button class="primary wide" id="evMore">Show more (${all.length - shown} more)</button></li>`);
      if (layer) {
        layer.clearLayers();
        list.forEach(s => L.circleMarker([s.lat, s.lon], { radius: s.kw >= 50 ? 10 : 7, color: s.kw >= 50 ? '#2e7d4f' : '#2f6f5e', fillOpacity: .75 })
          .bindPopup(`<b>${esc(s.name)}</b><br>${speed(s.kw)[0]}${s.kw ? ' ' + s.kw + ' kW' : ''}<br>${fmtMiles(s.dist)} away`).addTo(layer));
      }
    };
    let shown = 12, filter = '';
    draw('');
    el.querySelector('#evList').addEventListener('click', e => { if (e.target.id === 'evMore') { shown += 12; draw(filter); } });
    el.querySelector('.chips').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      el.querySelectorAll('.chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      shown = 12; filter = b.dataset.f; draw(filter);
    });
    return this.glance(d, ctx).speech;
  },
};
