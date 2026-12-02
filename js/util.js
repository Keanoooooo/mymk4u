// Shared helpers for every section.
import { t, lang, locale } from './i18n.js';
const tr = t; // `t` is shadowed by a local name in freshness()

// Where the refresher publishes data (the "data" branch of this repo).
export const DATA_BASE = 'https://raw.githubusercontent.com/Keanoooooo/mymk4u/data/';

const cache = new Map();
// Files that change every minute or so. GitHub's file server caches by branch name for
// 5 minutes, so these are loaded from the exact latest version (by commit id) instead,
// which is never stale. Everything else changes at most daily and uses the branch URL.
const LIVE = new Set(['buses.json', 'bus/live.json', 'weather.json', 'traffic.json', 'bikes.json', 'status.json']);
const RAW = 'https://raw.githubusercontent.com/Keanoooooo/mymk4u/';
let latest = { sha: null, at: 0, pending: null };
async function latestSha() {
  if (latest.sha && Date.now() - latest.at < 45000) return latest.sha;
  if (!latest.pending) {
    // ETag revalidation (no-cache) means repeat checks usually come back "not modified",
    // which doesn't count towards GitHub's 60-requests-an-hour limit per network.
    latest.pending = fetch('https://api.github.com/repos/Keanoooooo/mymk4u/commits/data',
      { headers: { Accept: 'application/vnd.github.sha' }, cache: 'no-cache' })
      .then(r => (r.ok ? r.text() : null))
      .then(sha => { if (sha && /^[0-9a-f]{40}$/.test(sha.trim())) latest = { sha: sha.trim(), at: Date.now(), pending: null }; else latest.pending = null; return latest.sha; })
      .catch(() => { latest.pending = null; return latest.sha; });
  }
  return latest.pending;
}

export async function loadData(file) {
  let url;
  const sha = LIVE.has(file) ? await latestSha() : null;
  // with a commit id the file never changes, so it can be cached; otherwise bust the cache once a minute
  url = sha ? `${RAW}${sha}/${file}` : `${DATA_BASE}${file}?t=${Math.floor(Date.now() / 60000)}`;
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url, { cache: sha ? 'default' : 'no-store' }).then(r => {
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
// English shows "3:45pm"; other languages use their usual 24-hour clock ("15:45").
export const time = d => lang() === 'en'
  ? new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ }).replace(':00', '').replace(' ', '')
  : new Date(d).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
export const relDay = d => { const k = dayKey(d), td = dayKey(Date.now()), tm = dayKey(Date.now() + 864e5); return k === td ? t('word_today') : k === tm ? t('word_tomorrow') : dateLong(d); };
export const hourOnly = d => lang() === 'en'
  ? new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', hour12: true, timeZone: TZ }).replace(' ', '')
  : new Date(d).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
export const dayName = d => new Date(d).toLocaleDateString(locale(), { weekday: 'short', timeZone: TZ });
export const dateLong = d => new Date(d).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
export const dateMonth = d => new Date(d).toLocaleDateString(locale(), { month: 'short', year: 'numeric', timeZone: TZ });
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

const mapViews = new Map();
// Leaflet map with OpenStreetMap tiles. Returns the map, or null if Leaflet failed to load.
export function makeMap(el, centre, zoom = 13) {
  if (!window.L) { el.innerHTML = `<p class="hint">${esc(t('map_fail'))}</p>`; return null; }
  // Keep the view someone chose (pan/zoom) when the page is redrawn with fresh data.
  const key = `${el.id}|${centre.lat}|${centre.lon}`;
  const saved = mapViews.get(key);
  const map = L.map(el, { scrollWheelZoom: false }).setView(saved ? saved.c : [centre.lat, centre.lon], saved ? saved.z : zoom);
  map.on('moveend', () => mapViews.set(key, { c: map.getCenter(), z: map.getZoom() }));
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  L.marker([centre.lat, centre.lon], {
    icon: L.divIcon({ className: 'you-marker', iconSize: [22, 22] }), title: t('map_you'), keyboard: false,
  }).addTo(map).bindTooltip(esc(t('map_you')));
  setTimeout(() => map.invalidateSize(), 50);
  return map;
}

export function sourceLine(name, t, note = '') {
  return `<p class="source">${esc(tr('src_from'))} <b>${esc(name)}</b>${t ? ` · ${esc(tr('src_updated', { ago: ago(t), time: time(t) }))}` : ''}${note ? ` · ${note}` : ''}</p>`;
}

export const directions = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
