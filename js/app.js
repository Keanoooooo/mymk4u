// MyMK4U app shell: home tiles, detail screens, area picker, accessibility, read aloud.
import { loadData, esc, ago, miles } from './util.js';
import weather from './sections/weather.js';
import buses from './sections/buses.js';
import traffic from './sections/traffic.js';
import parking from './sections/parking.js';
import ev from './sections/ev.js';

const SECTIONS = [weather, buses, traffic, parking, ev];
const byId = Object.fromEntries(SECTIONS.map(s => [s.id, s]));
const $ = s => document.querySelector(s);

// ---------- saved settings (this device only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('mymk4u.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mymk4u.' + k, JSON.stringify(v)); } catch { /* private mode: settings just won't persist */ } },
};
const state = {
  order: store.get('order', SECTIONS.map(s => s.id)),
  hidden: store.get('hidden', []),
  area: store.get('area', null), // {id, name, lat, lon, gps}
  big: store.get('big', false),
  contrast: store.get('contrast', false),
  editing: false,
  data: {},
  areas: [],
};
// add any new sections the saved order doesn't know about
SECTIONS.forEach(s => { if (!state.order.includes(s.id)) state.order.push(s.id); });
state.order = state.order.filter(id => byId[id]);

const DEFAULT_AREA = { id: 'N337', name: 'City Centre & Campbell Park', lat: 52.04301, lon: -0.75302 };
const ctx = () => {
  const a = state.area || DEFAULT_AREA;
  return { pos: { lat: a.lat, lon: a.lon }, areaName: a.gps ? 'you' : a.name };
};

// ---------- accessibility toggles ----------
function applyDisplay() {
  document.documentElement.classList.toggle('big', state.big);
  document.documentElement.classList.toggle('contrast', state.contrast);
  $('#textBtn').setAttribute('aria-pressed', String(state.big));
  $('#contrastBtn').setAttribute('aria-pressed', String(state.contrast));
}
$('#textBtn').onclick = () => { state.big = !state.big; store.set('big', state.big); applyDisplay(); };
$('#contrastBtn').onclick = () => { state.contrast = !state.contrast; store.set('contrast', state.contrast); applyDisplay(); };

// ---------- read aloud (device's own voice) ----------
let speakingBtn = null;
function speak(text, btn) {
  if (!('speechSynthesis' in window)) { alertOnce('Read aloud is not supported in this browser.'); return; }
  const synth = window.speechSynthesis;
  if (speakingBtn === btn && synth.speaking) { synth.cancel(); btn.classList.remove('on'); speakingBtn = null; return; }
  synth.cancel();
  if (speakingBtn) speakingBtn.classList.remove('on');
  const u = new SpeechSynthesisUtterance(text.replace(/°C/g, ' degrees').replace(/\bmph\b/g, 'miles per hour').replace(/\bmi\b/g, 'miles').replace(/µg\/m³/g, ''));
  u.lang = 'en-GB';
  const v = synth.getVoices().find(x => x.lang === 'en-GB');
  if (v) u.voice = v;
  u.rate = 0.95;
  u.onend = u.onerror = () => { btn && btn.classList.remove('on'); speakingBtn = null; };
  speakingBtn = btn; btn && btn.classList.add('on');
  synth.speak(u);
}
let alerted = false;
function alertOnce(msg) { if (!alerted) { alerted = true; const b = $('#banner'); b.textContent = msg; b.hidden = false; } }

// ---------- home tiles ----------
function tileHtml(s, i) {
  const hiddenTile = state.hidden.includes(s.id);
  return `<li class="tile loading${hiddenTile ? ' hidden-tile' : ''}" data-id="${s.id}" ${hiddenTile && !state.editing ? 'hidden' : ''}>
    <button class="tile-open" aria-label="${esc(s.title)}: open details">
      <span class="tile-icon" aria-hidden="true">${s.icon}</span>
      <span class="tile-text"><span class="tile-title">${esc(s.title)}</span><span class="tile-main">Loading…</span><span class="tile-sub"></span></span>
    </button>
    <div class="tile-foot"><span class="fresh"></span><button class="speak" aria-label="Read ${esc(s.title)} aloud"><span aria-hidden="true">🔊</span></button></div>
    <div class="edit-row">
      <button data-move="-1" aria-label="Move ${esc(s.title)} up" ${i === 0 ? 'disabled' : ''}>↑ Up</button>
      <button data-move="1" aria-label="Move ${esc(s.title)} down" ${i === state.order.length - 1 ? 'disabled' : ''}>↓ Down</button>
      <button data-toggle aria-pressed="${!hiddenTile}">${hiddenTile ? 'Show' : 'Hide'}</button>
    </div>
  </li>`;
}

function renderTiles() {
  const ul = $('#tiles');
  ul.classList.toggle('editing', state.editing);
  ul.innerHTML = state.order.map((id, i) => tileHtml(byId[id], i)).join('');
  state.order.forEach(id => fillTile(id));
}

function fillTile(id) {
  const s = byId[id];
  const li = document.querySelector(`.tile[data-id="${id}"]`);
  if (!li) return;
  const d = state.data[id];
  if (d === undefined) return; // still loading
  li.classList.remove('loading');
  const main = li.querySelector('.tile-main'), sub = li.querySelector('.tile-sub'), fresh = li.querySelector('.fresh');
  if (d instanceof Error) {
    li.classList.add('paused');
    main.textContent = 'Not available right now';
    sub.textContent = 'We couldn’t reach this information. Try again later.';
    fresh.textContent = '';
    li.dataset.speech = `${s.title} is not available right now.`;
    return;
  }
  const st = s.status(d);
  if (!st.ok) {
    li.classList.add('paused');
    main.textContent = s.static ? 'Not available right now' : 'Paused';
    sub.textContent = st.reason;
    fresh.textContent = '';
    li.dataset.speech = `${s.title}: ${st.reason}`;
    li.querySelector('.tile-open').disabled = true;
    return;
  }
  li.classList.remove('paused');
  const g = s.glance(d, ctx());
  li.querySelector('.tile-icon').textContent = g.icon;
  main.textContent = g.main;
  sub.textContent = g.sub;
  const label = s.freshLabel && s.freshLabel(d);
  fresh.innerHTML = label ? `<span class="dot static" aria-hidden="true"></span>${esc(label)}` : s.static
    ? `<span class="dot static" aria-hidden="true"></span>List checked ${esc(ago(st.time))}`
    : `<span class="dot" aria-hidden="true"></span>Live · updated ${esc(ago(st.time))}`;
  li.dataset.speech = g.speech;
}

$('#tiles').addEventListener('click', e => {
  const li = e.target.closest('.tile'); if (!li) return;
  const id = li.dataset.id;
  if (e.target.closest('.speak')) return speak(li.dataset.speech || byId[id].title, e.target.closest('.speak'));
  const mv = e.target.closest('[data-move]');
  if (mv) {
    const i = state.order.indexOf(id), j = i + Number(mv.dataset.move);
    if (j < 0 || j >= state.order.length) return;
    [state.order[i], state.order[j]] = [state.order[j], state.order[i]];
    store.set('order', state.order); renderTiles();
    document.querySelector(`.tile[data-id="${id}"] [data-move="${mv.dataset.move}"]`)?.focus();
    return;
  }
  if (e.target.closest('[data-toggle]')) {
    state.hidden = state.hidden.includes(id) ? state.hidden.filter(x => x !== id) : [...state.hidden, id];
    store.set('hidden', state.hidden); renderTiles();
    document.querySelector(`.tile[data-id="${id}"] [data-toggle]`)?.focus();
    return;
  }
  if (e.target.closest('.tile-open') && !state.editing) location.hash = '#/' + id;
});

$('#editBtn').onclick = () => {
  state.editing = !state.editing;
  $('#editBtn').textContent = state.editing ? 'Done' : 'Edit my screen';
  $('#editBtn').setAttribute('aria-pressed', String(state.editing));
  $('#editHelp').hidden = !state.editing;
  renderTiles();
};

// ---------- warning banner ----------
function updateBanner() {
  const msgs = SECTIONS.filter(s => s.banner && state.data[s.id] && !(state.data[s.id] instanceof Error) && s.status(state.data[s.id]).ok)
    .map(s => s.banner(state.data[s.id])).filter(Boolean);
  const b = $('#banner');
  if (!msgs.length) { b.hidden = true; return; }
  const m = msgs.find(x => x.level === 'bad') || msgs[0];
  b.className = 'banner' + (m.level === 'bad' ? ' bad' : '');
  b.innerHTML = `⚠️ ${esc(m.text)} <button data-go="${m.section}">See details</button>`;
  b.hidden = false;
}
$('#banner').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) location.hash = '#/' + b.dataset.go; });

// ---------- detail screens (#/weather etc.) ----------
let detailSpeech = '';
function route() {
  const id = location.hash.replace(/^#\/?/, '');
  const s = byId[id];
  window.speechSynthesis?.cancel();
  if (!s) {
    $('#detail').hidden = true; $('#home').hidden = false;
    document.title = 'MyMK4U – Milton Keynes at a glance';
    return;
  }
  $('#home').hidden = true; $('#detail').hidden = false;
  $('#detailTitle').textContent = `${s.icon} ${s.title}`;
  document.title = `${s.title} – MyMK4U`;
  const body = $('#detailBody');
  const d = state.data[s.id];
  if (d === undefined) { body.innerHTML = '<p class="hint">Loading…</p>'; load(s).then(route); return; }
  if (d instanceof Error || !s.status(d).ok) {
    const reason = d instanceof Error ? 'We couldn’t reach this information right now.' : s.status(d).reason;
    body.innerHTML = `<div class="panel"><p>${esc(reason)}</p></div>`;
    detailSpeech = reason;
  } else {
    detailSpeech = s.render(d, ctx(), body) || s.title;
  }
  window.scrollTo(0, 0);
  $('#main').focus();
}
window.addEventListener('hashchange', route);
$('#backBtn').onclick = () => { if (history.length > 1 && location.hash) history.back(); else location.hash = ''; };
$('#speakDetail').onclick = e => speak(detailSpeech, e.currentTarget);

// ---------- area picker ----------
function areaLabel() { $('#areaName').textContent = state.area ? (state.area.gps ? `Near ${state.area.name}` : state.area.name) : 'Choose your area'; }
function setArea(a) {
  state.area = a; store.set('area', a); areaLabel();
  renderTiles(); updateBanner();
  // sections that depend on where you are (e.g. nearest bus stops) need fresh data
  SECTIONS.filter(x => x.dependsOnArea).forEach(x => { delete state.data[x.id]; load(x).then(() => { if (location.hash === '#/' + x.id) route(); }); });
  if (location.hash) route();
}
function insidePoly(lat, lon, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) c = !c;
  }
  return c;
}
function openAreas() {
  const cur = state.area?.id;
  $('#areaList').innerHTML = (state.areas.length ? state.areas : [DEFAULT_AREA])
    .slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(a => `<li><button type="button" data-id="${a.id}" aria-current="${a.id === cur && !state.area?.gps}">${esc(a.name)}</button></li>`).join('');
  $('#gpsMsg').textContent = '';
  $('#areaDialog').showModal();
}
$('#areaBtn').onclick = openAreas;
$('#areaList').addEventListener('click', e => {
  const b = e.target.closest('button[data-id]'); if (!b) return;
  const a = state.areas.find(x => x.id === b.dataset.id) || DEFAULT_AREA;
  setArea({ id: a.id, name: a.name, lat: a.lat, lon: a.lon });
  $('#areaDialog').close();
});
$('#gpsBtn').onclick = () => {
  if (!navigator.geolocation) { $('#gpsMsg').textContent = 'Your browser can’t share location. Please choose your area instead.'; return; }
  $('#gpsMsg').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition(p => {
    const { latitude: lat, longitude: lon } = p.coords;
    const inside = state.areas.find(a => a.poly && insidePoly(lat, lon, a.poly));
    const nearest = inside || state.areas.slice().sort((a, b) => miles({ lat, lon }, a) - miles({ lat, lon }, b))[0] || DEFAULT_AREA;
    const far = miles({ lat, lon }, nearest) > 10;
    if (far) { $('#gpsMsg').textContent = 'You seem to be outside Milton Keynes. Please choose an area instead.'; return; }
    setArea({ id: nearest.id, name: nearest.name, lat, lon, gps: true });
    $('#areaDialog').close();
  }, () => { $('#gpsMsg').textContent = 'We couldn’t get your location. Please choose your area instead.'; }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
};

// ---------- loading ----------
async function load(s) {
  try { state.data[s.id] = s.load ? await s.load(ctx()) : await loadData(s.file); } catch (e) { state.data[s.id] = e; }
  fillTile(s.id); updateBanner();
}
async function loadAll() {
  await Promise.all(SECTIONS.map(load));
  if (location.hash) route();
}

applyDisplay();
areaLabel();
renderTiles();
loadData('neighbourhoods.json').then(d => { state.areas = d.neighbourhoods || []; if (!state.area) openAreas(); }).catch(() => { if (!state.area) openAreas(); });
loadAll().then(route);
// refresh every 5 minutes while open
setInterval(() => { if (!document.hidden) { SECTIONS.forEach(s => delete state.data[s.id]); loadAll(); } }, 5 * 60000);
