// Car park finder. Data: OpenStreetMap (locations, size, fees, hours). Live free spaces are not published for MK.
import { t } from '../i18n.js';
import { esc, miles, fmtMiles, dateLong, freshness, makeMap, sourceLine, directions } from '../util.js';

const label = p => p.name || t(p.type === 'multi-storey' ? 'pk_multi' : 'pk_car');
const fee = p => (p.fee === 'no' ? t('pk_free') : p.fee === 'yes' ? (p.charge ? t('pk_payX', { x: p.charge }) : t('pk_pay')) : null);
// OpenStreetMap writes durations in English ("3 hours"); show simple ones in a form every language reads
const dur = x => String(x).replace(/^\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\s*$/i, '$1 h').replace(/^\s*(\d+)\s*(minutes?|mins?)\s*$/i, '$1 min');
const TARIFFS = 'https://www.milton-keynes.gov.uk/highways-and-transport-hub/parking/parking-charges-and-parking-guide-for-central-milton-keynes';

function nearby(d, pos) {
  return (d.parks || []).map(p => ({ ...p, dist: miles(pos, p) })).sort((a, b) => a.dist - b.dist);
}

export default {
  id: 'parking', get title() { return t('s_parking'); }, icon: '🅿️', file: 'carparks.json',
  static: true,

  status(d) { return freshness(d, d?.fetchedAt); },

  glance(d, ctx) {
    const list = nearby(d, ctx.pos);
    const named = list.find(p => p.name) || list[0];
    const within = list.filter(p => p.dist <= 1).length;
    if (!named) return { icon: '🅿️', main: t('p_none'), sub: '', speech: 'No car parks are listed near you.' };
    return {
      icon: '🅿️',
      main: `${label(named)}`,
      sub: t('p_sub', { dist: fmtMiles(named.dist), n: within }),
      speech: `The nearest car park is ${label(named)}, ${fmtMiles(named.dist)} away. There are ${within} car parks within a mile.`,
    };
  },

  render(d, ctx, el) {
    const list = nearby(d, ctx.pos).slice(0, 40);
    el.innerHTML = `
      <p class="tip">💡 ${esc(t('pk_tip'))}</p>
      <div class="panel"><h2>${esc(t('map'))}</h2><div id="parkMap" class="map" role="img" aria-label="${esc(t('pk_mapAria'))}"></div></div>
      <div class="panel"><h2>${esc(ctx.gps ? t('pk_nearYou') : t('pk_near', { area: ctx.areaName }))}</h2>
        <ul class="list">${list.map(p => `
          <li><span class="badge" aria-hidden="true">P</span><span class="grow"><b>${esc(label(p))}</b>
            <span class="meta"><br>${esc(t('away', { dist: fmtMiles(p.dist) }))}${p.capacity ? ` · ${esc(t('pk_spaces', { n: Number(p.capacity) }))}` : ''}${p.disabled && p.disabled !== 'no' ? ` · ♿ ${esc(p.disabled === 'yes' ? t('pk_disabled') : t('pk_disabledN', { n: p.disabled }))}` : ''}${fee(p) ? ` · ${esc(fee(p))}` : ''}${p.hours ? ` · ${esc(t('pk_open', { x: p.hours }))}` : ''}${p.maxstay ? ` · ${esc(t('pk_max', { x: dur(p.maxstay) }))}` : ''}</span>
            <br><a href="${directions(p.lat, p.lon)}" target="_blank" rel="noopener">${esc(t('directions'))}</a></span></li>`).join('')}</ul></div>
      <div class="panel"><h2>${esc(t('pk_pricesTitle'))}</h2><p>${t('pk_prices', { link: `<a href="${TARIFFS}" target="_blank" rel="noopener">${esc(t('pk_link'))}</a>` }).replace(/^([^<]*)/, m => esc(m))}</p></div>
      ${sourceLine(d.source, null, esc(t('pk_checked', { date: dateLong(d.fetchedAt) })))}`;
    const map = makeMap(el.querySelector('#parkMap'), ctx.pos, 14);
    if (map) list.forEach(p => L.circleMarker([p.lat, p.lon], { radius: p.capacity > 300 ? 11 : 8, color: '#1a5fb4', fillOpacity: .7 })
      .bindPopup(`<b>${esc(label(p))}</b><br>${p.capacity ? esc(t('pk_spaces', { n: Number(p.capacity) })) + ' · ' : ''}${esc(t('away', { dist: fmtMiles(p.dist) }))}`).addTo(map));
    return this.glance(d, ctx).speech;
  },
};
