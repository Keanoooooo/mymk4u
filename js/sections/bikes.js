// Bikes & scooters. Data: BT Data Exchange (Lime Scooters - MK, live every minute);
// nextbike's live feed for Santander Cycles MK (currently lists no docks).
import { t } from '../i18n.js';
import { esc, miles, fmtMiles, freshness, makeMap, sourceLine } from '../util.js';

const WALK5 = 0.25; // miles: about a 5-minute walk
const walkMin = m => Math.max(1, Math.round(m * 20));
const KIND = { scooter: ['🛴', 'kd_scooter'], bike: ['🚲', 'kd_ebike'] };
const kindLabel = k => [KIND[k][0], t(KIND[k][1])];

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
      <p class="tip">💡 ${esc(t('kd_tip'))}</p>
      <div class="chips" role="group" aria-label="${esc(t('kd_show'))}">
        <button aria-pressed="true" data-k="">${esc(t('all'))}</button><button aria-pressed="false" data-k="scooter">🛴 ${esc(t('kd_scooters'))}</button><button aria-pressed="false" data-k="bike">🚲 ${esc(t('kd_ebikes'))}</button>
      </div>
      <div class="panel"><h2>${esc(t('map'))}</h2><div id="bikeMap" class="map" role="img" aria-label="${esc(t('kd_mapAria'))}"></div>
        <p class="hint">${esc(t('kd_mapKey'))}</p></div>
      <div class="panel"><h2>${esc(ctx.gps ? t('kd_nearestYou') : t('kd_nearest', { area: ctx.areaName }))}</h2><ul class="list" id="bikeList"></ul></div>
      <details class="drop"><summary><span>🚦 ${esc(t('kd_rulesTitle'))}</span></summary><div class="drop-body">
        <ul class="plain">${['kd_rule1', 'kd_rule2', 'kd_rule3', 'kd_rule4'].map(k => `<li>${esc(t(k))}</li>`).join('')}</ul></div></details>
      <details class="drop"><summary><span>🚲 ${esc(t('kd_santTitle'))}</span></summary><div class="drop-body">
        <p>${esc(d.docks?.length ? t('kd_santOk', { n: d.docks.length }) : t('kd_santNone'))}</p>
      </div></details>
      ${sourceLine('BT Data Exchange: Lime Scooters - MK', d.sourceTime, esc(t('kd_srcNote', { n: total })))}`;

    const map = makeMap(el.querySelector('#bikeMap'), ctx.pos, 15);
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = kind => {
      const all = nearby(d, ctx.pos, kind);
      el.querySelector('#bikeList').innerHTML = all.slice(0, 8).map(v => {
        const [ic, word] = kindLabel(v.kind);
        return `<li><span class="badge" aria-hidden="true">${ic}</span><span class="grow"><b>${esc(word)}</b>, ${esc(t('away', { dist: fmtMiles(v.dist) }))}
          <span class="meta"><br>${esc(t('kd_walk', { n: walkMin(v.dist) }))}${v.miles ? ` · ${esc(t('kd_battery', { n: Number(v.miles) }))}` : ''}</span></span></li>`;
      }).join('') || `<li>${esc(t('kd_none'))}</li>`;
      if (layer) {
        layer.clearLayers();
        all.filter(v => v.dist <= 1).forEach(v => L.circleMarker([v.lat, v.lon], {
          radius: 6, weight: 2, color: '#fff', fillColor: v.kind === 'bike' ? '#c25e00' : '#2e7d4f', fillOpacity: 0.95,
        }).bindPopup(`${kindLabel(v.kind).map(esc).join(' ')}<br>${esc(t('away', { dist: fmtMiles(v.dist) }))}${v.miles ? `<br>${esc(t('kd_popBattery', { n: Number(v.miles) }))}` : ''}`).addTo(layer));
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
