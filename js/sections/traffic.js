// Closures and roadworks on major roads around MK. Data: National Highways Road and Lane Closures.
import { t, lang } from '../i18n.js';
import { esc, miles, fmtMiles, dateLong, time, relDay, freshness, makeMap, sourceLine } from '../util.js';

const when = i => {
  const s = i.start ? new Date(i.start) : null, e = i.end ? new Date(i.end) : null;
  if (!s && !e) return '';
  const sameDay = s && e && (e - s) < 20 * 3600e3;
  if (sameDay) return `${relDay(s)}, ${time(s)} to ${time(e)}`;
  return `${s ? dateLong(s) : '?'} to ${e ? dateLong(e) : 'further notice'}`;
};
const state = i => {
  const now = Date.now();
  if (i.status === 'suspended') return ['Paused', ''];
  if (i.activeNow || (i.start && Date.parse(i.start) <= now && (!i.end || Date.parse(i.end) >= now))) return ['Happening now', 'bad'];
  if (i.start && Date.parse(i.start) > now) return [Date.parse(i.start) - now < 24 * 3600e3 ? 'Starts soon' : 'Planned', 'warn'];
  return ['Listed', ''];
};
const summary = i => i.comment || [i.road, i.where].filter(Boolean).join(': ');

function sorted(d) {
  const rank = i => ({ 'Happening now': 0, 'Starts soon': 1, Planned: 2, Paused: 3, Listed: 4 }[state(i)[0]]);
  return (d.items || []).filter(i => !(i.end && Date.parse(i.end) < Date.now())).sort((a, b) => rank(a) - rank(b));
}

export default {
  id: 'traffic', get title() { return t('s_traffic'); }, icon: '🚧', file: 'traffic.json',

  status(d) { return freshness(d, d?.sourceTime); },

  glance(d) {
    const items = sorted(d);
    const now = items.filter(i => state(i)[0] === 'Happening now');
    const soon = items.filter(i => state(i)[0] === 'Starts soon');
    if (!items.length) return { icon: '✅', main: t('t_clear'), sub: t('t_clearSub'), speech: 'No closures are listed on the major roads around Milton Keynes.' };
    const top = now[0] || soon[0] || items[0];
    return {
      icon: now.length ? '🚧' : '🗓️',
      main: now.length ? t('t_now', { n: now.length }) : t('t_planned', { n: items.length }),
      sub: lang() !== 'en' ? (top.road || '') : `${top.road || 'Road'} ${top.where && /southbound|northbound|eastbound|westbound/i.test(top.where) ? top.where.match(/(south|north|east|west)bound/i)[0] : ''}, ${when(top)}`.replace(/\s+,/, ','),
      speech: `${now.length} closures happening now and ${items.length - now.length} planned on major roads around Milton Keynes. ${summary(top)}.`,
    };
  },

  today(d) {
    const now = sorted(d).filter(i => state(i)[0] === 'Happening now');
    if (!now.length) return [{ level: 'good', text: t('t_clear') }];
    const roads = [...new Set(now.map(i => i.road).filter(Boolean))].slice(0, 3).join(', ');
    return [{ level: now.length >= 3 ? 'bad' : 'warn', text: `${t('t_todayNow', { n: now.length })}${roads ? ` (${roads})` : ''}` }];
  },

  banner(d) {
    const now = sorted(d).filter(i => state(i)[0] === 'Happening now' && /closed|closure/i.test(i.comment || ''));
    return now.length ? { level: 'warn', text: `${now[0].road || 'Major road'} closure near MK right now.`, section: 'traffic' } : null;
  },

  render(d, ctx, el) {
    const items = sorted(d);
    el.innerHTML = `
      <p class="tip">💡 ${items.length ? 'Plan around these closures on the motorway and major A-roads.' : 'No closures are listed on the major roads around MK right now.'}</p>
      <div class="panel"><h2>Map</h2><div id="trafficMap" class="map" role="img" aria-label="Map of road closures"></div></div>
      <div class="panel"><h2>Closures and roadworks</h2>
        <ul class="list">${items.map(i => {
          const [w, cls] = state(i);
          return `<li><span class="grow"><span class="pill ${cls}">${esc(w)}</span> <b>${esc(i.road || '')}</b>
            <br>${esc(summary(i))}<span class="meta"><br>${esc(when(i))} · ${fmtMiles(miles(ctx.pos, i))} from you</span></span></li>`;
        }).join('') || '<li>Nothing listed.</li>'}</ul></div>
      <div class="panel"><h2>What this doesn't cover</h2><p>This covers motorways and major A-roads run by National Highways (M1, A5, A421). Live traffic on MK's grid roads isn't published as open data, so we can't show it reliably.</p></div>
      ${sourceLine(d.source, d.sourceTime)}`;
    const map = makeMap(el.querySelector('#trafficMap'), ctx.pos, 11);
    if (map) items.forEach(i => {
      const [w] = state(i);
      if (i.line && i.line.length > 1) L.polyline(i.line, { color: w === 'Happening now' ? '#b3261e' : '#b26a00', weight: 7 }).addTo(map);
      L.marker([i.lat, i.lon], { title: i.road || 'Closure' }).bindPopup(`<b>${esc(w)}</b><br>${esc(summary(i))}<br>${esc(when(i))}`).addTo(map);
    });
    return this.glance(d).speech;
  },
};
