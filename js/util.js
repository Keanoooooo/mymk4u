// Shared helpers for every section.
import { t } from './i18n.js';
const tr = t; // `t` is shadowed by a local name in freshness()

// Where the refresher publishes data (the "data" branch of this repo).
export const DATA_BASE = 'https://raw.githubusercontent.com/Keanoooooo/mymk4u/data/';

const cache = new Map();
export async function loadData(file) {
  // Bust the CDN cache roughly once a minute so fresh files come through.
  const url = `${DATA_BASE}${file}?t=${Math.floor(Date.now() / 60000)}`;
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url, { cache: 'no-store' }).then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Distance in miles between two points.
export function miles(a, b) {
  const R = 3958.8, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const fmtMiles = m => (m < 0.1 ? t('under01') : m < 10 ? `${m.toFixed(1)} mi` : `${Math.round(m)} mi`);

const TZ = 'Europe/London';
export const time = d => new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ }).replace(':00', '').replace(' ', '');
export const relDay = d => { const k = dayKey(d), t = dayKey(Date.now()), tm = dayKey(Date.now() + 864e5); return k === t ? 'today' : k === tm ? 'tomorrow' : dateLong(d); };
export const hourOnly = d => new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', hour12: true, timeZone: TZ }).replace(' ', '');
export const dayName = d => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', timeZone: TZ });
export const dateLong = d => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
export const dateMonth = d => new Date(d).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: TZ });
export const dayKey = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });

export function ago(d) {
  const mins = Math.round((Date.now() - new Date(d)) / 60000);
  if (mins < 1) return t('justNow');
  if (mins < 60) return t('minAgo', { n: mins });
  const h = Math.round(mins / 60);
  if (h < 48) return t('hoursAgo', { n: h });
  return t('daysAgo', { n: Math.round(h / 24) });
}
export const minutesOld = d => (Date.now() - new Date(d)) / 60000;

// Trust rule: is this file fresh enough to show?
// Uses the source's own timestamp when it has one, else when we fetched it.
export function freshness(file, sourceTime) {
  const t = sourceTime || file?.fetchedAt;
  if (!file || !file.ok || !t) return { ok: false, reason: tr('notAvailable') };
  const age = minutesOld(t);
  const fetchedAge = minutesOld(file.fetchedAt);
  const max = file.maxAgeMin || 60;
  if (age > max || fetchedAge > max) {
    return { ok: false, time: t, reason: tr('pausedReason', { ago: ago(t) }) };
  }
  return { ok: true, time: t };
}

// Leaflet map with OpenStreetMap tiles. Returns the map, or null if Leaflet failed to load.
export function makeMap(el, centre, zoom = 13) {
  if (!window.L) { el.innerHTML = '<p class="hint">Map could not load. The list below has everything.</p>'; return null; }
  const map = L.map(el, { scrollWheelZoom: false }).setView([centre.lat, centre.lon], zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  L.marker([centre.lat, centre.lon], {
    icon: L.divIcon({ className: 'you-marker', iconSize: [18, 18] }), title: 'You', keyboard: false,
  }).addTo(map).bindTooltip('You are here');
  setTimeout(() => map.invalidateSize(), 50);
  return map;
}

export function sourceLine(name, t, note = '') {
  return `<p class="source">Where this comes from: <b>${esc(name)}</b>${t ? ` · updated ${esc(ago(t))} (${esc(time(t))})` : ''}${note ? ` · ${note}` : ''}</p>`;
}

export const directions = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
