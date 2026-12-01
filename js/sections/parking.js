// Car park finder. Data: OpenStreetMap (locations, size, fees, hours). Live free spaces are not published for MK.
import { t } from '../i18n.js';
import { esc, miles, fmtMiles, dateLong, freshness, makeMap, sourceLine, directions } from '../util.js';

const label = p => p.name || (p.type === 'multi-storey' ? 'Multi-storey car park' : 'Car park');
const fee = p => (p.fee === 'no' ? 'Free' : p.fee === 'yes' ? (p.charge ? `Pay: ${p.charge}` : 'Pay to park') : null);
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
      <p class="tip">💡 Live free spaces aren't published for MK car parks, so we show where they are, how big they are and what they cost. Central MK has over 20,000 spaces.</p>
      <div class="panel"><h2>Map</h2><div id="parkMap" class="map" role="img" aria-label="Map of car parks near you"></div></div>
      <div class="panel"><h2>Car parks near ${esc(ctx.areaName)}</h2>
        <ul class="list">${list.map(p => `
          <li><span class="badge" aria-hidden="true">P</span><span class="grow"><b>${esc(label(p))}</b>
            <span class="meta"><br>${fmtMiles(p.dist)} away${p.capacity ? ` · ${p.capacity} spaces` : ''}${p.disabled && p.disabled !== 'no' ? ` · ♿ ${esc(p.disabled === 'yes' ? 'disabled bays' : p.disabled + ' disabled bays')}` : ''}${fee(p) ? ` · ${esc(fee(p))}` : ''}${p.hours ? ` · open ${esc(p.hours)}` : ''}${p.maxstay ? ` · max stay ${esc(p.maxstay)}` : ''}</span>
            <br><a href="${directions(p.lat, p.lon)}" target="_blank" rel="noopener">Directions</a></span></li>`).join('')}</ul></div>
      <div class="panel"><h2>Prices in Central MK</h2><p>CMK bays are colour-coded by price. See the <a href="${TARIFFS}" target="_blank" rel="noopener">council's parking charges and map</a>.</p></div>
      ${sourceLine(d.source, null, `list checked ${esc(dateLong(d.fetchedAt))}; details are added by volunteers and may be incomplete`)}`;
    const map = makeMap(el.querySelector('#parkMap'), ctx.pos, 14);
    if (map) list.forEach(p => L.circleMarker([p.lat, p.lon], { radius: p.capacity > 300 ? 11 : 8, color: '#1a5fb4', fillOpacity: .7 })
      .bindPopup(`<b>${esc(label(p))}</b><br>${p.capacity ? p.capacity + ' spaces · ' : ''}${fmtMiles(p.dist)} away`).addTo(map));
    return this.glance(d, ctx).speech;
  },
};
