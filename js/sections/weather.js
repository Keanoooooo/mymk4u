// Weather, with UV and air quality dropdowns. Data: BT Data Exchange (Open Weather - MK, UV Index - MK).
import { t, lang } from '../i18n.js';
import { esc, hourOnly, dayName, dayKey, time, freshness, sourceLine } from '../util.js';

const ICONS = { '01d': '☀️', '01n': '🌙', '02d': '⛅', '02n': '☁️', '03d': '☁️', '03n': '☁️', '04d': '☁️', '04n': '☁️',
  '09d': '🌦️', '09n': '🌧️', '10d': '🌦️', '10n': '🌧️', '11d': '⛈️', '11n': '⛈️', '13d': '❄️', '13n': '❄️', '50d': '🌫️', '50n': '🌫️' };
const icon = w => ICONS[w?.icon] || '🌤️';
// WMO weather codes (Open-Meteo hourly forecast)
const wmo = (c, day) => { const [ic, k] = c === 0 ? [day ? '☀️' : '🌙', 'c_clear'] : c <= 2 ? [day ? '⛅' : '☁️', 'c_partly'] : c === 3 ? ['☁️', 'c_cloudy']
  : c <= 48 ? ['🌫️', 'c_fog'] : c <= 57 ? ['🌦️', 'c_drizzle'] : c <= 67 ? ['🌧️', 'c_rain'] : c <= 77 ? ['❄️', 'c_snow']
  : c <= 82 ? ['🌦️', 'c_showers'] : c <= 86 ? ['🌨️', 'c_snowshowers'] : ['⛈️', 'c_thunder']; return [ic, t(k)]; };
const tidy = s => (s || '').replace(/intensity /i, '').replace(/shower rain/i, 'showers').replace(/overcast clouds/i, 'cloudy').replace(/broken clouds|scattered clouds/i, 'some cloud').replace(/few clouds/i, 'mostly sunny');
const cap = s => { s = tidy(s); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
const mph = ms => Math.round((ms || 0) * 2.237);
const deg = t => `${Math.round(t)}°C`;
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d ?? 0) % 360) / 45) % 8];

const AQI = {
  1: { cls: 'good', face: '🙂' }, 2: { cls: 'good', face: '🙂' }, 3: { cls: 'warn', face: '😐' }, 4: { cls: 'bad', face: '😷' }, 5: { cls: 'bad', face: '😷' },
};
for (const [n, a] of Object.entries(AQI)) Object.defineProperties(a, { word: { get: () => t('aq' + n) }, tip: { get: () => t('aqt' + n) } });
const UVK = { low: ['low', 'good'], moderate: ['moderate', 'warn'], high: ['high', 'bad'], 'very high': ['veryhigh', 'bad'], extreme: ['extreme', 'bad'] };
const uvInfo = level => { const [k, cls] = UVK[(level || 'low').toLowerCase()] || UVK.low; return [t('uv_' + k), cls, t('uvt_' + k)]; };

function tipFor(cur, list, hourly) {
  const next = list.slice(0, 3); // next 9 hours (3-hour steps)
  const nextH = (hourly || []).filter(h => Date.parse(h.time) > Date.now() - 3600e3).slice(0, 9);
  const wetH = nextH.find(h => (h.pop ?? 0) >= 50 || (h.rain ?? 0) >= 0.3);
  const wet = wetH ? { dt: Date.parse(wetH.time) / 1000 } : nextH.length ? null : next.find(h => (h.pop ?? 0) >= 0.5 || (h.rain_3h ?? 0) >= 0.5);
  const gust = Math.max(...next.map(h => h.wind?.gust || h.wind?.speed || 0), cur?.wind?.gust || 0, cur?.wind?.speed || 0);
  if (cur && cur.temp <= 1) return t('w_tip_freeze');
  if (wet && /rain|drizzle|thunder/i.test(cur?.weather?.main || '')) return t('w_tip_rainNow');
  if (wet) return t('w_tip_rainFrom', { time: hourOnly(wet.dt * 1000) });
  if (gust >= 17) return t('w_tip_veryWindy', { n: mph(gust) });
  if (gust >= 11) return t('w_tip_breezy', { n: mph(gust) });
  return t('w_tip_dry');
}

// Translated condition word from the OpenWeather icon code (used outside English)
const COND = { '01': 'c_clear', '02': 'c_partly', '03': 'c_cloudy', '04': 'c_cloudy', '09': 'c_showers', '10': 'c_rain', '11': 'c_thunder', '13': 'c_snow', '50': 'c_mist' };
const condWord = w => lang() === 'en' ? cap(w?.description) : t(COND[(w?.icon || '').slice(0, 2)] || 'c_cloudy');

export default {
  id: 'weather', get title() { return t('s_weather'); }, icon: '🌤️', file: 'weather.json',

  status(d) { return freshness(d, d?.current?.eventTime); },

  glance(d) {
    const c = d.current.value, a = d.air?.value;
    const air = a ? AQI[a.aqi] : null;
    return {
      icon: icon(c.weather),
      main: `${deg(c.temp)} · ${condWord(c.weather)}`,
      sub: air ? `${t('airIs', { word: t('aq' + a.aqi) })} ${air.face}` : t('feelsLike', { t: deg(c.feels_like) }),
      speech: `Weather in Milton Keynes: ${Math.round(c.temp)} degrees and ${tidy(c.weather?.description)}. ${air ? `Air quality is ${air.word}.` : ''}`,
    };
  },

  // Lines for "Today in MK": [{level: good|warn|bad, text}]
  today(d) {
    const c = d.current?.value, a = d.air?.value, out = [];
    if (!c) return out;
    if (a && a.aqi >= 4) out.push({ level: 'bad', text: t('w_airPoor') });
    else if (a && a.aqi === 3) out.push({ level: 'warn', text: t('w_airMod') });
    if (c.temp <= 1) out.push({ level: 'warn', text: t('w_freezing') });
    const hrs = (d.hourly?.hours || []).filter(h => Date.parse(h.time) > Date.now() - 3600e3).slice(0, 9);
    const gust = Math.max(0, c.wind?.gust || 0, ...hrs.map(h => h.gust || 0), ...((d.forecast?.value?.list || []).slice(0, 3).map(h => h.wind?.gust || 0)));
    if (gust >= 22) out.push({ level: 'bad', text: t('w_windy', { n: mph(gust) }) });
    else if (gust >= 15) out.push({ level: 'warn', text: t('w_windy', { n: mph(gust) }) });
    const wetNow = /rain|drizzle|thunder/i.test(c.weather?.main || '');
    const wet = hrs.find(h => (h.pop ?? 0) >= 50 || (h.rain ?? 0) >= 0.3);
    const uvPeak = Math.max(0, d.uv?.value?.uvi || 0, ...((d.uvForecast?.value?.forecast || []).filter(f => dayKey(f.timestamp) === dayKey(Date.now())).map(f => f.uvi || 0)));
    if (uvPeak >= 6) out.push({ level: 'warn', text: t('w_uvHigh') });
    const now = `${condWord(c.weather)}, ${deg(c.temp)}`;
    if (wetNow) out.unshift({ level: 'warn', text: `${now} · ${t('w_rainNow')}` });
    else if (wet) out.unshift({ level: 'warn', text: `${now} · ${t('w_rainFrom', { time: hourOnly(wet.time) })}` });
    else out.unshift({ level: 'good', text: `${now} · ${t('w_dry')}` });
    return out;
  },

  banner(d) {
    const a = d.air?.value;
    if (a && a.aqi >= 4) return { level: 'bad', text: `Air quality is ${AQI[a.aqi].word.toLowerCase()} today.`, section: 'weather' };
    const g = Math.max(0, ...((d.forecast?.value?.list || []).slice(0, 4).map(h => h.wind?.gust || 0)));
    if (g >= 20) return { level: 'warn', text: `Strong winds expected: gusts up to ${mph(g)} mph.`, section: 'weather' };
    const t = d.current?.value?.temp;
    if (t !== undefined && t <= 0) return { level: 'warn', text: 'Freezing now: watch for ice.', section: 'weather' };
    return null;
  },

  render(d, ctx, el) {
    const c = d.current.value;
    const list = d.forecast?.value?.list || [];
    const tip = tipFor(c, list, d.hourly?.hours);

    // next 24 hours: hourly from Open-Meteo when fresh, otherwise the Data Exchange's 3-hour steps
    const hourStart = Date.now() - 3600e3;
    const hourly = d.hourly && (Date.now() - Date.parse(d.hourly.fetchedAt)) < 3 * 3600e3
      ? d.hourly.hours.filter(h => Date.parse(h.time) > hourStart).slice(0, 25) : null;
    const hours = hourly
      ? hourly.map((h, i) => { const [ic, word] = wmo(h.code, h.day); return `
        <div class="hour${i === 0 ? ' now' : ''}" role="listitem" aria-label="${esc(t('w_hourAria', { when: i === 0 ? t('w_now') : hourOnly(h.time), t: Math.round(h.temp), cond: word, pop: h.pop ?? 0 }))}">
        <small>${i === 0 ? esc(t('w_now')) : esc(hourOnly(h.time))}</small><div class="i" aria-hidden="true">${ic}</div>
        <b>${deg(h.temp)}</b><small class="rainp">${h.pop ?? 0}% 💧</small><small>${mph(h.wind)} mph</small></div>`; }).join('')
      : list.slice(0, 8).map(h => `
        <div class="hour" role="listitem"><small>${esc(hourOnly(h.dt * 1000))}</small><div class="i" aria-hidden="true">${icon(h.weather)}</div>
        <b>${deg(h.temp)}</b><small>${esc(t('w_rainPct', { n: Math.round((h.pop || 0) * 100) }))}</small></div>`).join('');

    // next 5 days
    const byDay = new Map();
    for (const h of list) {
      const k = dayKey(h.dt * 1000);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(h);
    }
    const days = [...byDay.values()].slice(0, 5).map(hs => {
      const mid = hs.find(h => /1[2-5]:00/.test(h.dt_txt)) || hs[Math.floor(hs.length / 2)];
      const hi = Math.max(...hs.map(h => h.temp_max ?? h.temp)), lo = Math.min(...hs.map(h => h.temp_min ?? h.temp));
      const pop = Math.max(...hs.map(h => h.pop || 0));
      return `<li><b>${esc(dayName(hs[0].dt * 1000))}</b><span class="i" aria-hidden="true">${icon(mid.weather)}</span>
        <span class="desc"><span>${esc(condWord(mid.weather))}</span><span><b>${deg(hi)}</b> / ${deg(lo)} <span class="rain">· ${esc(t('w_rainPct', { n: Math.round(pop * 100) }))}</span></span></span></li>`;
    }).join('');

    // UV
    const uvNow = d.uv?.value;
    const todayK = dayKey(Date.now());
    const uvToday = (d.uvForecast?.value?.forecast || []).filter(f => dayKey(f.timestamp) === todayK);
    const peak = [uvNow, ...uvToday].filter(Boolean).reduce((m, f) => (f.uvi > (m?.uvi ?? -1) ? f : m), null);
    const uvw = uvInfo(peak?.risk_level || uvNow?.risk_level);

    // Air
    const a = d.air?.value;
    const air = a ? AQI[a.aqi] : null;
    const comp = a?.components || {};

    el.innerHTML = `
      <div class="panel hero">
        <div class="big-icon" aria-hidden="true">${icon(c.weather)}</div>
        <div><div class="big-num">${deg(c.temp)}</div><div><b>${esc(condWord(c.weather))}</b> · ${esc(t('w_feels', { t: deg(c.feels_like) }))}</div></div>
      </div>
      <p class="tip">💡 ${esc(tip)}</p>

      <div class="panel"><h2>${esc(t('w_next24'))}${hourly ? '' : ` <small>${esc(t('w_every3'))}</small>`}</h2>
        <div class="hours-wrap">
          <button class="scroll-btn left" aria-label="${esc(t('w_earlier'))}" hidden>‹</button>
          <div class="hours" role="list" tabindex="0" aria-label="${esc(t('w_stripLabel'))}">${hours}</div>
          <button class="scroll-btn right" aria-label="${esc(t('w_later'))}">›</button>
        </div>
        <p class="hint">${esc(t('w_swipe'))}${hourly ? ' ' + esc(t('w_fromOM')) : ''}</p></div>

      <div class="panel"><h2>${esc(t('w_next5'))}</h2><ul class="days">${days}</ul></div>

      <div class="panel"><h2>${esc(t('w_rightNow'))}</h2><dl class="facts">
        <div><dt>${esc(t('w_wind'))}</dt><dd>${mph(c.wind?.speed)} mph ${compass(c.wind?.deg)}</dd></div>
        <div><dt>${esc(t('w_gusts'))}</dt><dd>${c.wind?.gust ? mph(c.wind.gust) + ' mph' : (list[0]?.wind?.gust ? esc(t('w_upTo', { n: mph(list[0].wind.gust) })) : esc(t('w_calm')))}</dd></div>
        <div><dt>${esc(t('w_feelsLike'))}</dt><dd>${deg(c.feels_like)}</dd></div>
        <div><dt>${esc(t('w_humidity'))}</dt><dd>${Number(c.humidity) || 0}%</dd></div>
        <div><dt>${esc(t('w_visibility'))}</dt><dd>${c.visibility >= 10000 ? '10 km +' : (Number(c.visibility) / 1000).toFixed(1) + ' km'}</dd></div>
        <div><dt>${esc(t('w_sunrise'))}</dt><dd>${c.sunrise ? esc(time(c.sunrise * 1000)) : '–'}</dd></div>
        <div><dt>${esc(t('w_sunset'))}</dt><dd>${c.sunset ? esc(time(c.sunset * 1000)) : '–'}</dd></div>
      </dl></div>

      ${uvNow ? `<details class="drop"><summary><span>☀️ ${esc(t('w_uvLevel'))} <span class="pill ${uvw[1]}">${esc(uvw[0])}</span></span></summary><div class="drop-body">
        <p class="tip">💡 ${esc(uvw[2])}</p>
        <p>${esc(t('w_uvNow', { uvi: Number(uvNow.uvi), level: uvInfo(uvNow.risk_level)[0] }))}${peak && peak !== uvNow ? ' ' + esc(t('w_uvPeak', { uvi: Number(peak.uvi), time: hourOnly(peak.timestamp) })) : ''}</p>
        ${sourceLine('BT Data Exchange: UV Index - MK', d.uv.eventTime)}
      </div></details>` : ''}

      ${air ? `<details class="drop"><summary><span>🌬️ ${esc(t('w_air'))} <span class="pill ${air.cls}">${esc(air.word)} ${air.face}</span></span></summary><div class="drop-body">
        <p class="tip">💡 ${esc(air.tip)}</p>
        <details><summary>${esc(t('w_showNumbers'))}</summary>
          <table class="numbers"><thead><tr><th>${esc(t('w_pollutant'))}</th><th>µg/m³</th></tr></thead><tbody>
            <tr><td>${esc(t('w_no2'))}</td><td>${esc(comp.no2 ?? '–')}</td></tr>
            <tr><td>${esc(t('w_o3'))}</td><td>${esc(comp.o3 ?? '–')}</td></tr>
            <tr><td>${esc(t('w_pm25'))}</td><td>${esc(comp.pm2_5 ?? '–')}</td></tr>
            <tr><td>${esc(t('w_pm10'))}</td><td>${esc(comp.pm10 ?? '–')}</td></tr>
          </tbody></table>
          <p class="hint">${esc(t('w_aqiNote'))}</p>
        </details>
        ${sourceLine('BT Data Exchange: Open Weather - MK (air pollution)', d.air.eventTime)}
      </div></details>` : ''}

      ${sourceLine('BT Data Exchange: Open Weather - MK', d.current.eventTime, esc(hourly ? t('w_srcBoth') : t('w_src3h')))}
    `;
    const strip = el.querySelector('.hours'), lb = el.querySelector('.scroll-btn.left'), rb = el.querySelector('.scroll-btn.right');
    const sync = () => { lb.hidden = strip.scrollLeft < 8; rb.hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 8; };
    lb.onclick = () => strip.scrollBy({ left: -strip.clientWidth * 0.8, behavior: 'smooth' });
    rb.onclick = () => strip.scrollBy({ left: strip.clientWidth * 0.8, behavior: 'smooth' });
    strip.addEventListener('scroll', sync, { passive: true });
    strip.addEventListener('keydown', e => { if (e.key === 'ArrowRight') rb.click(); if (e.key === 'ArrowLeft') lb.click(); });
    requestAnimationFrame(sync);
    return `${this.glance(d).speech} ${tip}`; // English; other languages get a translated summary from the app
  },
};
