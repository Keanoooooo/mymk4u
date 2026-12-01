// Weather, with UV and air quality dropdowns. Data: BT Data Exchange (Open Weather - MK, UV Index - MK).
import { t, lang } from '../i18n.js';
import { esc, hourOnly, dayName, dayKey, time, freshness, sourceLine } from '../util.js';

const ICONS = { '01d': '☀️', '01n': '🌙', '02d': '⛅', '02n': '☁️', '03d': '☁️', '03n': '☁️', '04d': '☁️', '04n': '☁️',
  '09d': '🌦️', '09n': '🌧️', '10d': '🌦️', '10n': '🌧️', '11d': '⛈️', '11n': '⛈️', '13d': '❄️', '13n': '❄️', '50d': '🌫️', '50n': '🌫️' };
const icon = w => ICONS[w?.icon] || '🌤️';
// WMO weather codes (Open-Meteo hourly forecast)
const wmo = (c, day) => c === 0 ? [day ? '☀️' : '🌙', 'Clear'] : c <= 2 ? [day ? '⛅' : '☁️', 'Partly cloudy'] : c === 3 ? ['☁️', 'Cloudy']
  : c <= 48 ? ['🌫️', 'Fog'] : c <= 57 ? ['🌦️', 'Drizzle'] : c <= 67 ? ['🌧️', 'Rain'] : c <= 77 ? ['❄️', 'Snow']
  : c <= 82 ? ['🌦️', 'Showers'] : c <= 86 ? ['🌨️', 'Snow showers'] : ['⛈️', 'Thunderstorm'];
const tidy = s => (s || '').replace(/intensity /i, '').replace(/shower rain/i, 'showers').replace(/overcast clouds/i, 'cloudy').replace(/broken clouds|scattered clouds/i, 'some cloud').replace(/few clouds/i, 'mostly sunny');
const cap = s => { s = tidy(s); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
const mph = ms => Math.round((ms || 0) * 2.237);
const deg = t => `${Math.round(t)}°C`;
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d ?? 0) % 360) / 45) % 8];

const AQI = {
  1: { word: 'Good', cls: 'good', face: '🙂', tip: 'Air is clean: fine for everyone to be active outside.' },
  2: { word: 'Fair', cls: 'good', face: '🙂', tip: 'Air is fine. Very sensitive people may notice it on busy roads.' },
  3: { word: 'Moderate', cls: 'warn', face: '😐', tip: 'If you have asthma or a heart or lung condition, take it easier outdoors.' },
  4: { word: 'Poor', cls: 'bad', face: '😷', tip: 'Cut down on hard exercise outside, especially near traffic. Keep inhalers handy.' },
  5: { word: 'Very poor', cls: 'bad', face: '😷', tip: 'Everyone should avoid hard exercise outside. Older people and children should stay in if they can.' },
};
const UVW = { low: ['Low', 'good', 'No sun cream needed.'], moderate: ['Moderate', 'warn', 'Wear sun cream if you are out around midday.'],
  high: ['High', 'bad', 'Sun cream, a hat and shade between 11am and 3pm.'], 'very high': ['Very high', 'bad', 'Avoid the midday sun; cover up and use strong sun cream.'],
  extreme: ['Extreme', 'bad', 'Stay out of the sun around midday.'] };

function tipFor(cur, list, hourly) {
  const next = list.slice(0, 3); // next 9 hours (3-hour steps)
  const nextH = (hourly || []).filter(h => Date.parse(h.time) > Date.now() - 3600e3).slice(0, 9);
  const wetH = nextH.find(h => (h.pop ?? 0) >= 50 || (h.rain ?? 0) >= 0.3);
  const wet = wetH ? { dt: Date.parse(wetH.time) / 1000 } : nextH.length ? null : next.find(h => (h.pop ?? 0) >= 0.5 || (h.rain_3h ?? 0) >= 0.5);
  const gust = Math.max(...next.map(h => h.wind?.gust || h.wind?.speed || 0), cur?.wind?.gust || 0, cur?.wind?.speed || 0);
  if (cur && cur.temp <= 1) return 'Near freezing: watch out for ice on paths and redways.';
  if (wet && /rain|drizzle|thunder/i.test(cur?.weather?.main || '')) return 'Raining now and likely to carry on: take a coat or umbrella.';
  if (wet) return `Rain likely from about ${hourOnly(wet.dt * 1000)}: take a coat if you're going out.`;
  if (gust >= 17) return `Very windy, with gusts up to ${mph(gust)} mph: take care cycling or on scooters.`;
  if (gust >= 11) return `Breezy, with gusts up to ${mph(gust)} mph.`;
  return 'Dry for the next few hours: a good time to get out.';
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
        <div class="hour${i === 0 ? ' now' : ''}" role="listitem" aria-label="${i === 0 ? 'Now' : esc(hourOnly(h.time))}: ${Math.round(h.temp)} degrees, ${word}, ${h.pop ?? 0}% chance of rain">
        <small>${i === 0 ? 'Now' : esc(hourOnly(h.time))}</small><div class="i" aria-hidden="true">${ic}</div>
        <b>${deg(h.temp)}</b><small class="rainp">${h.pop ?? 0}% 💧</small><small>${mph(h.wind)} mph</small></div>`; }).join('')
      : list.slice(0, 8).map(h => `
        <div class="hour" role="listitem"><small>${esc(hourOnly(h.dt * 1000))}</small><div class="i" aria-hidden="true">${icon(h.weather)}</div>
        <b>${deg(h.temp)}</b><small>${Math.round((h.pop || 0) * 100)}% rain</small></div>`).join('');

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
        <span class="desc"><span>${esc(cap(mid.weather?.description))}</span><span><b>${deg(hi)}</b> / ${deg(lo)} <span class="rain">· ${Math.round(pop * 100)}% rain</span></span></span></li>`;
    }).join('');

    // UV
    const uvNow = d.uv?.value;
    const todayK = dayKey(Date.now());
    const uvToday = (d.uvForecast?.value?.forecast || []).filter(f => dayKey(f.timestamp) === todayK);
    const peak = [uvNow, ...uvToday].filter(Boolean).reduce((m, f) => (f.uvi > (m?.uvi ?? -1) ? f : m), null);
    const uvw = UVW[(peak?.risk_level || uvNow?.risk_level || 'low').toLowerCase()] || UVW.low;

    // Air
    const a = d.air?.value;
    const air = a ? AQI[a.aqi] : null;
    const comp = a?.components || {};

    el.innerHTML = `
      <div class="panel hero">
        <div class="big-icon" aria-hidden="true">${icon(c.weather)}</div>
        <div><div class="big-num">${deg(c.temp)}</div><div><b>${esc(cap(c.weather?.description))}</b> · feels like ${deg(c.feels_like)}</div></div>
      </div>
      <p class="tip">💡 ${esc(tip)}</p>

      <div class="panel"><h2>Next 24 hours${hourly ? '' : ' <small>(every 3 hours)</small>'}</h2>
        <div class="hours-wrap">
          <button class="scroll-btn left" aria-label="Earlier hours" hidden>‹</button>
          <div class="hours" role="list" tabindex="0" aria-label="Hour-by-hour forecast. Swipe or use arrow keys to see more.">${hours}</div>
          <button class="scroll-btn right" aria-label="Later hours">›</button>
        </div>
        <p class="hint">Swipe for more hours.${hourly ? ' Hourly forecast from Open-Meteo.' : ''}</p></div>

      <div class="panel"><h2>Next 5 days</h2><ul class="days">${days}</ul></div>

      <div class="panel"><h2>Right now</h2><dl class="facts">
        <div><dt>Wind</dt><dd>${mph(c.wind?.speed)} mph ${compass(c.wind?.deg)}</dd></div>
        <div><dt>Gusts</dt><dd>${c.wind?.gust ? mph(c.wind.gust) + ' mph' : (list[0]?.wind?.gust ? 'up to ' + mph(list[0].wind.gust) + ' mph' : 'Calm')}</dd></div>
        <div><dt>Feels like</dt><dd>${deg(c.feels_like)}</dd></div>
        <div><dt>Humidity</dt><dd>${c.humidity}%</dd></div>
        <div><dt>Visibility</dt><dd>${c.visibility >= 10000 ? '10 km +' : (c.visibility / 1000).toFixed(1) + ' km'}</dd></div>
        <div><dt>Sunrise</dt><dd>${c.sunrise ? time(c.sunrise * 1000) : '–'}</dd></div>
        <div><dt>Sunset</dt><dd>${c.sunset ? time(c.sunset * 1000) : '–'}</dd></div>
      </dl></div>

      ${uvNow ? `<details class="drop"><summary><span>☀️ UV level: <span class="pill ${uvw[1]}">${esc(uvw[0])}</span></span></summary><div class="drop-body">
        <p class="tip">💡 ${esc(uvw[2])}</p>
        <p>Right now: UV ${uvNow.uvi} (${esc(cap(uvNow.risk_level))}).${peak && peak !== uvNow ? ` Highest today: UV ${peak.uvi} at about ${esc(hourOnly(peak.timestamp))}.` : ''}</p>
        ${sourceLine('BT Data Exchange: UV Index - MK', d.uv.eventTime)}
      </div></details>` : ''}

      ${air ? `<details class="drop"><summary><span>🌬️ Air quality: <span class="pill ${air.cls}">${esc(air.word)} ${air.face}</span></span></summary><div class="drop-body">
        <p class="tip">💡 ${esc(air.tip)}</p>
        <details><summary>Show the numbers</summary>
          <table class="numbers"><thead><tr><th>Pollutant</th><th>µg/m³</th></tr></thead><tbody>
            <tr><td>Nitrogen dioxide (NO₂), mostly from traffic</td><td>${comp.no2 ?? '–'}</td></tr>
            <tr><td>Ozone (O₃)</td><td>${comp.o3 ?? '–'}</td></tr>
            <tr><td>Fine particles (PM2.5)</td><td>${comp.pm2_5 ?? '–'}</td></tr>
            <tr><td>Particles (PM10)</td><td>${comp.pm10 ?? '–'}</td></tr>
          </tbody></table>
          <p class="hint">Index from 1 (good) to 5 (very poor). These are modelled estimates for MK, not a roadside sensor.</p>
        </details>
        ${sourceLine('BT Data Exchange: Open Weather - MK (air pollution)', d.air.eventTime)}
      </div></details>` : ''}

      ${sourceLine('BT Data Exchange: Open Weather - MK', d.current.eventTime, hourly ? '5-day forecast from the Data Exchange; hourly forecast from Open-Meteo' : 'forecast every 3 hours')}
    `;
    const strip = el.querySelector('.hours'), lb = el.querySelector('.scroll-btn.left'), rb = el.querySelector('.scroll-btn.right');
    const sync = () => { lb.hidden = strip.scrollLeft < 8; rb.hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 8; };
    lb.onclick = () => strip.scrollBy({ left: -strip.clientWidth * 0.8, behavior: 'smooth' });
    rb.onclick = () => strip.scrollBy({ left: strip.clientWidth * 0.8, behavior: 'smooth' });
    strip.addEventListener('scroll', sync, { passive: true });
    strip.addEventListener('keydown', e => { if (e.key === 'ArrowRight') rb.click(); if (e.key === 'ArrowLeft') lb.click(); });
    requestAnimationFrame(sync);
    return `${this.glance(d).speech} ${tip}`;
  },
};
