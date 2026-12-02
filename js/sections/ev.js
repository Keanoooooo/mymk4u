// EV chargers. Data: Open Charge Map (community-maintained register; listed status, not live availability).
import { t } from '../i18n.js';
import { esc, miles, fmtMiles, dateMonth, dateLong, freshness, makeMap, sourceLine, directions } from '../util.js';

const maxKw = s => Math.max(0, ...s.connectors.map(c => c.kw || 0));
const speed = kw => (kw >= 50 ? [t('ev_rapid'), 'good'] : kw >= 7 ? [t('ev_fast'), ''] : kw > 0 ? [t('ev_slow'), ''] : [t('ev_unknown'), '']);
const working = s => s.operational !== false && !/not operational|removed|planned/i.test(s.status || '');

function nearby(d, pos, filter) {
  return (d.sites || []).filter(working)
    .filter(s => !filter || (filter === 'rapid' ? maxKw(s) >= 50 : !/membership|private|restricted/i.test(s.usage || '')))
    .map(s => ({ ...s, dist: miles(pos, s), kw: maxKw(s) }))
    .sort((a, b) => a.dist - b.dist);
}

export default {
  id: 'ev', get title() { return t('s_ev'); }, icon: '🔌', file: 'chargers.json',
  static: true,

  status(d) { return freshness(d, d?.fetchedAt); },

  glance(d, ctx) {
    const list = nearby(d, ctx.pos);
    const near = list.filter(s => s.dist <= 2);
    const rapid = near.filter(s => s.kw >= 50).length;
    const first = list[0];
    return {
      icon: '🔌',
      main: t('e_sites', { n: near.length }),
      sub: first ? t('e_sub', { n: rapid, dist: fmtMiles(first.dist) }) : t('e_none'),
      speech: `${near.length} charging sites within 2 miles, ${rapid} of them rapid. ${first ? `The nearest is ${first.name}, ${fmtMiles(first.dist)} away.` : ''}`,
    };
  },

  render(d, ctx, el) {
    el.innerHTML = `
      <p class="tip">💡 ${esc(t('ev_tip'))}</p>
      <div class="chips" role="group" aria-label="${esc(t('ev_filter'))}">
        <button aria-pressed="true" data-f="">${esc(t('all'))}</button><button aria-pressed="false" data-f="rapid">${esc(t('ev_rapidOnly'))}</button><button aria-pressed="false" data-f="open">${esc(t('ev_noMember'))}</button>
      </div>
      <div class="panel"><h2>${esc(t('map'))}</h2><div id="evMap" class="map" role="img" aria-label="${esc(t('ev_mapAria'))}"></div></div>
      <div class="panel"><h2>${esc(ctx.gps ? t('ev_nearYou') : t('ev_near', { area: ctx.areaName }))}</h2><ul class="list" id="evList"></ul></div>
      <div class="panel"><h2>${esc(t('ev_freeTitle'))}</h2><p>${esc(t('ev_freeText'))}</p></div>
      ${sourceLine(d.source, null, esc(t('ev_checked', { date: dateLong(d.fetchedAt) })))}`;
    const map = makeMap(el.querySelector('#evMap'), ctx.pos, 13);
    const layer = map ? L.layerGroup().addTo(map) : null;
    const draw = f => {
      const all = nearby(d, ctx.pos, f);
      const list = all.slice(0, shown);
      el.querySelector('#evList').innerHTML = list.map(s => {
        const [sp, cls] = speed(s.kw);
        const types = [...new Set(s.connectors.map(c => c.type).filter(Boolean))].join(', ');
        return `<li><span class="badge" aria-hidden="true">⚡</span><span class="grow"><b>${esc(s.name)}</b> <span class="pill ${cls}">${esc(sp)}${s.kw ? ` ${Number(s.kw)} kW` : ''}</span>
          <span class="meta"><br>${esc(t('away', { dist: fmtMiles(s.dist) }))}${s.operator ? ` · ${esc(s.operator)}` : ''}${s.points ? ` · ${esc(t('ev_chargers', { n: Number(s.points) }))}` : ''}${types ? ` · ${esc(types)}` : ''}
          ${s.cost ? `<br>${esc(t('ev_price', { x: s.cost.length > 60 ? s.cost.slice(0, 57) + '…' : s.cost }))}` : ''}${/membership/i.test(s.usage || '') ? `<br>${esc(t('ev_member'))}` : ''}
          ${s.verified ? `<br>${esc(t('ev_verified', { date: dateMonth(s.verified) }))}` : ''}</span>
          <br><a href="${directions(s.lat, s.lon)}" target="_blank" rel="noopener">${esc(t('directions'))}</a></span></li>`;
      }).join('') || `<li>${esc(t('ev_noneFilter'))}</li>`;
      if (all.length > shown) el.querySelector('#evList').insertAdjacentHTML('beforeend', `<li><button class="primary wide" id="evMore">${esc(t('ev_more', { n: all.length - shown }))}</button></li>`);
      if (layer) {
        layer.clearLayers();
        list.forEach(s => L.circleMarker([s.lat, s.lon], { radius: s.kw >= 50 ? 10 : 7, color: s.kw >= 50 ? '#2e7d4f' : '#0d6b4c', fillOpacity: .75 })
          .bindPopup(`<b>${esc(s.name)}</b><br>${esc(speed(s.kw)[0])}${s.kw ? ' ' + Number(s.kw) + ' kW' : ''}<br>${esc(t('away', { dist: fmtMiles(s.dist) }))}`).addTo(layer));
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
