// Bikes & scooters. Data: BT Data Exchange (Lime Scooters - MK, live every minute);
// nextbike's live feed for Santander Cycles MK (currently lists no docks).
import { t } from '../i18n.js';
import { esc, miles, fmtMiles, freshness, makeMap, sourceLine } from '../util.js';

const WALK5 = 0.25; // miles: about a 5-minute walk
const walkMin = m => Math.max(1, Math.round(m * 20));
const KIND = { scooter: ['🛴', 'E-scooter'], bike: ['🚲', 'E-bike'] };

function nearby(d, pos, kind) {
  return (d.vehicles || []).filter(v => !kind || v.kind === kind)
    .map(v => ({ ...v, dist: miles(pos, v) })).sort((a, b) => a.dist - b.dist);
}

export default {
  id: 'bikes', get title() { return t('s_bikes'); }, icon: '🛴', file: 'bikes.json',
  dependsOnArea: false,

  status(d) { return freshness(d, d?.sourceTime); },

  glance(d, ctx) {
    const list = nearby(d, ctx.pos);
    const close = list.filter(v => v.dist <= WALK5);
    const s = close.filter(v => v.kind === 'scooter').length, b = close.length - s;
    if (!close.length) return {
      icon: '🛴', main: t('k_none'), sub: list[0] ? t('k_noneSub', { dist: fmtMiles(list[0].dist) }) : '',
      speech: `No Lime scooters or bikes within a 5 minute walk.${list[0] ? ` The nearest is ${fmtMiles(list[0].dist)} away.` : ''}`,
    };
    return {
      icon: s >= b ? '🛴' : '🚲',
      main: t('k_near', { n: close.length }),
      sub: t('k_sub', { s, b, dist: fmtMiles(list[0].dist) }),
      speech: `${close.length} Lime vehicles within a 5 minute walk: ${s} e-scooters and ${b} e-bikes. The nearest is ${fmtMiles(list[0].dist)} away.`,
    };
  },

  today(d, ctx) {
    const close = nearby(d, ctx.pos).filter(v => v.dist <= WALK5).length;
    return close ? [{ level: 'good', text: t('k_near', { n: close }) }] : [];
  },

  render(d, ctx, el) {
    const total = (d.vehicles || []).length;
    el.innerHTML = `
      <p class="tip">💡 Hire Lime e-scooters and e-bikes in the Lime app. Leave them out of the way: not across pavements, crossings or doorways.</p>
      <div class="chips" role="group" aria-label="Show">
        <button aria-pressed="true" data-k="">All</button><button aria-pressed="false" data-k="scooter">🛴 E-scooters</button><button aria-pressed="false" data-k="bike">🚲 E-bikes</button>
      </div>
      <div class="panel"><h2>Map</h2><div id="bikeMap" class="map" role="img" aria-label="Map of Lime scooters and bikes near you"></div>
        <p class="hint">Yellow target: you. Green: e-scooters. Orange: e-bikes. Showing those within a mile.</p></div>
      <div class="panel"><h2>Nearest to ${esc(ctx.areaName)}</h2><ul class="list" id="bikeList"></ul></div>
      <details class="drop"><summary><span>🚦 Riding an e-scooter: the rules</span></summary><div class="drop-body">
        <ul class="plain">
          <li>Lime asks riders to be 18 or over, and the law needs a full or provisional driving licence.</li>
          <li>Ride on roads and cycle lanes (including MK's redways), never on pavements.</li>
          <li>One person per scooter. A helmet is recommended.</li>
          <li>Only rental scooters like Lime are legal on public roads; privately owned e-scooters are not.</li>
        </ul></div></details>
      <details class="drop"><summary><span>🚲 Santander Cycles MK</span></summary><div class="drop-body">
        <p>${d.docks?.length
          ? `${d.docks.length} docking stations are reporting right now.`
          : 'The operator (nextbike) still lists the Santander Cycles MK scheme in its live data, but with no docking stations or bikes, so we can’t show any. If they start reporting again, they will appear here automatically.'}</p>
      </div></details>
      ${sourceLine('BT Data Exchange: Lime Scooters - MK', d.sourceTime, `${total} vehicles available across MK`)}`;

    const map = makeMap(el.querySelector('#bikeMap'), ctx.pos, 15);
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = kind => {
      const all = nearby(d, ctx.pos, kind);
      el.querySelector('#bikeList').innerHTML = all.slice(0, 8).map(v => {
        const [ic, word] = KIND[v.kind];
        return `<li><span class="badge" aria-hidden="true">${ic}</span><span class="grow"><b>${word}</b>, ${fmtMiles(v.dist)} away
          <span class="meta"><br>About ${walkMin(v.dist)} min walk${v.miles ? ` · battery for about ${v.miles} miles` : ''}</span></span></li>`;
      }).join('') || '<li>None available nearby right now.</li>';
      if (layer) {
        layer.clearLayers();
        all.filter(v => v.dist <= 1).forEach(v => L.circleMarker([v.lat, v.lon], {
          radius: 6, weight: 2, color: '#fff', fillColor: v.kind === 'bike' ? '#c25e00' : '#2e7d4f', fillOpacity: 0.95,
        }).bindPopup(`${KIND[v.kind].join(' ')}<br>${fmtMiles(v.dist)} away${v.miles ? `<br>Battery: about ${v.miles} miles` : ''}`).addTo(layer));
      }
    };
    draw('');
    el.querySelector('.chips').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      el.querySelectorAll('.chips button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      draw(b.dataset.k);
    });
    return this.glance(d, ctx).speech;
  },
};
