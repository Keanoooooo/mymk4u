// MyMK4U app shell: home tiles, detail screens, area picker, accessibility, read aloud.
import { loadData, esc, ago, miles } from './util.js';
import weather from './sections/weather.js';
import buses from './sections/buses.js';
import traffic from './sections/traffic.js';
import parking from './sections/parking.js';
import ev from './sections/ev.js';
import bikes from './sections/bikes.js';
import { t, lang, setLang, langInfo, LANGS } from './i18n.js';

const SECTIONS = [weather, buses, traffic, parking, ev, bikes];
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
  return { pos: { lat: a.lat, lon: a.lon }, areaName: a.gps ? 'you' : a.name, gps: !!a.gps };
};

// ---------- accessibility toggles ----------
function applyDisplay() {
  document.documentElement.classList.toggle('big', state.big);
  document.documentElement.classList.toggle('contrast', state.contrast);
  $('#textBtn').setAttribute('aria-pressed', String(state.big));
  $('#contrastBtn').setAttribute('aria-pressed', String(state.contrast));
}
// ---------- language ----------
function applyLanguage() {
  const L = langInfo();
  document.documentElement.lang = L.code === 'en' ? 'en-GB' : L.code;
  document.documentElement.dir = L.rtl ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-label]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nLabel)); });
  $('#langSelect').value = L.code;
  $('#editBtn').textContent = state.editing ? t('done') : t('edit');
}
$('#langSelect').innerHTML = LANGS.map(l => `<option value="${l.code}" lang="${l.code}">${l.name}</option>`).join('');
$('#langSelect').onchange = e => {
  setLang(e.target.value); applyLanguage(); areaLabel(); renderTiles(); renderToday();
  if (location.hash) route();
};

$('#textBtn').onclick = () => { state.big = !state.big; store.set('big', state.big); applyDisplay(); };
$('#contrastBtn').onclick = () => { state.contrast = !state.contrast; store.set('contrast', state.contrast); applyDisplay(); };

// ---------- read aloud (device's own voice) ----------
let speakingBtn = null;
function speak(text, btn, voiceLang) {
  if (!('speechSynthesis' in window)) { alertOnce(t('noSpeech')); return; }
  const synth = window.speechSynthesis;
  if (speakingBtn === btn && synth.speaking) { synth.cancel(); btn.classList.remove('on'); speakingBtn = null; return; }
  synth.cancel();
  if (speakingBtn) speakingBtn.classList.remove('on');
  const u = new SpeechSynthesisUtterance(text.replace(/°C/g, ' degrees').replace(/\bmph\b/g, 'miles per hour').replace(/\bmi\b/g, 'miles').replace(/µg\/m³/g, ''));
  u.lang = voiceLang || 'en-GB';
  const v = synth.getVoices().find(x => x.lang.replace('_', '-') === u.lang) || synth.getVoices().find(x => x.lang.startsWith(u.lang.slice(0, 2)));
  if (v) u.voice = v;
  u.rate = 0.95;
  u.onend = u.onerror = () => { btn && btn.classList.remove('on'); speakingBtn = null; if (redrawWaiting) setTimeout(redrawOpenPage, 300); };
  speakingBtn = btn; btn && btn.classList.add('on');
  synth.speak(u);
}
let alerted = false;
function alertOnce(msg) { if (!alerted) { alerted = true; const b = $('#banner'); b.textContent = msg; b.hidden = false; } }

// ---------- home tiles ----------
function tileHtml(s) {
  return `<li class="tile loading" data-id="${s.id}" ${state.editing ? `tabindex="0" aria-roledescription="movable section" aria-label="${esc(t('ann_tile', { title: s.title }))}"` : ''}>
    <button class="tile-open" aria-label="${esc(t('openDetails', { title: s.title }))}" ${state.editing ? 'tabindex="-1"' : ''}>
      <span class="tile-icon" aria-hidden="true">${s.icon}</span>
      <span class="tile-text"><span class="tile-title">${esc(s.title)}</span><span class="tile-main">${esc(t('loading'))}</span><span class="tile-sub"></span></span>
    </button>
    <div class="tile-foot"><span class="fresh"></span><button class="speak" aria-label="${esc(t('readAloud'))}: ${esc(s.title)}"><span aria-hidden="true">🔊</span></button></div>
    <span class="grip" aria-hidden="true">⠿</span>
    <button class="hide-btn" data-hide aria-label="${esc(t('hide'))}: ${esc(s.title)}">${esc(t('hide'))}</button>
  </li>`;
}

function renderTiles() {
  const ul = $('#tiles');
  ul.classList.toggle('editing', state.editing);
  const visible = state.order.filter(id => !state.hidden.includes(id));
  ul.innerHTML = visible.map(id => tileHtml(byId[id])).join('') || `<li class="empty">${esc(t('allHidden'))}</li>`;
  visible.forEach(id => fillTile(id));
  // tray of hidden sections (edit mode only)
  const tray = $('#hiddenTray');
  tray.hidden = !state.editing;
  const hid = state.order.filter(id => state.hidden.includes(id));
  $('#hiddenList').innerHTML = hid.map(id => `<li><span aria-hidden="true">${byId[id].icon}</span> ${esc(byId[id].title)}
    <button class="primary" data-show="${id}" aria-label="${esc(t('show'))}: ${esc(byId[id].title)}">${esc(t('show'))}</button></li>`).join('')
    || `<li class="hint">${esc(t('nothingHidden'))}</li>`;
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
    main.textContent = t('notAvailable');
    sub.textContent = t('cantReach');
    fresh.textContent = '';
    li.dataset.speech = `${s.title} is not available right now.`;
    return;
  }
  const st = s.status(d);
  if (!st.ok) {
    li.classList.add('paused');
    main.textContent = s.static ? t('notAvailable') : t('paused');
    sub.textContent = st.reason;
    fresh.textContent = '';
    li.dataset.speech = `${s.title}: ${st.reason}`;
    li.querySelector('.tile-open').disabled = true;
    return;
  }
  li.classList.remove('paused');
  li.querySelector('.tile-open').disabled = false; // it may have been paused before this refresh
  const g = s.glance(d, ctx());
  li.querySelector('.tile-icon').textContent = g.icon;
  main.textContent = g.main;
  sub.textContent = g.sub;
  const label = s.freshLabel && s.freshLabel(d);
  fresh.innerHTML = label ? `<span class="dot static" aria-hidden="true"></span>${esc(label)}` : s.static
    ? `<span class="dot static" aria-hidden="true"></span>${esc(t('listChecked', { ago: ago(st.time) }))}`
    : `<span class="dot" aria-hidden="true"></span>${esc(t('liveUpdated', { ago: ago(st.time) }))}`;
  li.dataset.speech = lang() === 'en' ? g.speech : `${s.title}. ${g.main}. ${g.sub}`;
}


function announce(msg) { $('#editLive').textContent = msg; }
function saveOrderFromDom() {
  const shown = [...document.querySelectorAll('#tiles .tile')].map(li => li.dataset.id);
  state.order = [...shown, ...state.order.filter(id => !shown.includes(id))];
  store.set('order', state.order);
}

$('#tiles').addEventListener('click', e => {
  const li = e.target.closest('.tile'); if (!li) return;
  const id = li.dataset.id;
  if (e.target.closest('[data-hide]')) {
    state.hidden = [...state.hidden, id]; store.set('hidden', state.hidden);
    renderTiles(); renderToday(); announce(t('ann_hidden', { title: byId[id].title }));
    (document.querySelector('#tiles .tile') || $('#editBtn')).focus();
    return;
  }
  if (state.editing) return;
  if (e.target.closest('.speak')) return speak(li.dataset.speech || byId[id].title, e.target.closest('.speak'), langInfo().voice);
  if (e.target.closest('.tile-open')) location.hash = '#/' + id;
});
$('#hiddenList').addEventListener('click', e => {
  const b = e.target.closest('[data-show]'); if (!b) return;
  state.hidden = state.hidden.filter(x => x !== b.dataset.show); store.set('hidden', state.hidden);
  renderTiles(); renderToday(); announce(t('ann_back', { title: byId[b.dataset.show].title }));
  document.querySelector(`.tile[data-id="${b.dataset.show}"]`)?.focus();
});

// ---- drag to reorder (mouse, touch and pen) ----
let drag = null;
$('#tiles').addEventListener('pointerdown', e => {
  if (!state.editing || e.button > 0 || e.target.closest('[data-hide]')) return;
  const li = e.target.closest('.tile'); if (!li) return;
  drag = { li, id: li.dataset.id, x0: e.clientX, y0: e.clientY, started: false, pointerId: e.pointerId };
  li.setPointerCapture(e.pointerId);
});
$('#tiles').addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const { li } = drag;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    const r = li.getBoundingClientRect();
    drag.started = true; drag.dx = drag.x0 - r.left; drag.dy = drag.y0 - r.top;
    drag.ph = document.createElement('li');
    drag.ph.className = 'tile placeholder'; drag.ph.style.height = r.height + 'px';
    li.after(drag.ph);
    Object.assign(li.style, { width: r.width + 'px', height: r.height + 'px' });
    li.classList.add('dragging');
  }
  e.preventDefault();
  li.style.left = (e.clientX - drag.dx) + 'px';
  li.style.top = (e.clientY - drag.dy) + 'px';
  // where would it drop? nearest other tile by centre
  const others = [...document.querySelectorAll('#tiles .tile:not(.dragging):not(.placeholder)')];
  let best = null, bestD = Infinity;
  for (const o of others) {
    const r = o.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const d = Math.hypot(e.clientX - cx, e.clientY - cy);
    if (d < bestD) { bestD = d; best = { o, cx, cy, r }; }
  }
  if (best) {
    const sameRow = e.clientY > best.r.top && e.clientY < best.r.bottom;
    const after = sameRow ? e.clientX > best.cx && best.r.width < window.innerWidth * 0.8 ? true : e.clientY > best.cy : e.clientY > best.cy;
    if (after && best.o.nextElementSibling !== drag.ph) best.o.after(drag.ph);
    else if (!after && best.o.previousElementSibling !== drag.ph) best.o.before(drag.ph);
  }
  // scroll when dragging near the top or bottom of the screen
  const edge = 70;
  if (e.clientY < edge) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 12);
});
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.pointerId)) return;
  const { li, ph, started, id } = drag;
  drag = null;
  if (!started) return;
  ph.replaceWith(li);
  li.classList.remove('dragging'); li.removeAttribute('style');
  saveOrderFromDom();
  announce(t('ann_moved', { title: byId[id].title, n: state.order.indexOf(id) + 1 }));
}
$('#tiles').addEventListener('pointerup', endDrag);
$('#tiles').addEventListener('pointercancel', endDrag);

// ---- keyboard reordering: Space to pick up, arrows to move, Space/Enter/Escape to drop ----
$('#tiles').addEventListener('keydown', e => {
  if (!state.editing) return;
  const li = e.target.closest('.tile'); if (!li || e.target !== li) return;
  const id = li.dataset.id;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    const on = !li.classList.contains('lifted');
    document.querySelectorAll('#tiles .lifted').forEach(x => x.classList.remove('lifted'));
    li.classList.toggle('lifted', on);
    announce(t(on ? 'ann_pickup' : 'ann_dropped', { title: byId[id].title }));
    return;
  }
  if (e.key === 'Escape') { li.classList.remove('lifted'); announce(t('ann_dropped', { title: byId[id].title })); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); li.querySelector('[data-hide]').click(); return; }
  if (!li.classList.contains('lifted')) return;
  const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft', fwd = e.key === 'ArrowDown' || e.key === 'ArrowRight';
  if (!back && !fwd) return;
  e.preventDefault();
  const sib = back ? li.previousElementSibling : li.nextElementSibling;
  if (!sib || !sib.classList.contains('tile')) return;
  back ? sib.before(li) : sib.after(li);
  li.focus();
  saveOrderFromDom();
  announce(t('ann_pos', { title: byId[id].title, n: state.order.indexOf(id) + 1, total: document.querySelectorAll('#tiles .tile').length }));
});

$('#editBtn').onclick = () => {
  state.editing = !state.editing;
  $('#editBtn').textContent = state.editing ? t('done') : t('edit');
  $('#today').hidden = state.editing || !$('#today').innerHTML;
  $('#editBtn').setAttribute('aria-pressed', String(state.editing));
  $('#editHelp').hidden = !state.editing;
  renderTiles();
  announce(t(state.editing ? 'ann_editing' : 'ann_saved'));
};

// ---------- Today in MK: one traffic light, with a drop-down of what's behind it ----------
const LEVEL = { unknown: 0, good: 0, warn: 1, bad: 2 };
function renderToday() {
  const box = $('#today');
  const lines = [], paused = [];
  let pending = false;
  for (const s of SECTIONS) {
    if (!s.today || state.hidden.includes(s.id)) continue;
    const d = state.data[s.id];
    if (d === undefined) { pending = true; continue; }
    // a section we can't trust right now must not count as "all clear"
    if (d instanceof Error || !s.status(d).ok) { paused.push({ level: 'unknown', text: t('todayPausedLine', { title: s.title }), section: s.id, icon: s.icon }); continue; }
    try { s.today(d, ctx()).forEach(l => lines.push({ ...l, section: s.id, icon: s.icon })); } catch (e) { console.warn('today', s.id, e); }
  }
  if (!lines.length && !paused.length) { box.hidden = true; box.innerHTML = ''; return; }
  const worst = lines.reduce((m, l) => Math.max(m, LEVEL[l.level]), 0);
  // green only when everything that feeds the light is up to date
  const level = worst === 2 ? 'bad' : worst === 1 ? 'warn' : paused.length ? 'unknown' : 'good';
  const issues = lines.filter(l => l.level === 'warn' || l.level === 'bad').length;
  const head = worst === 2 ? t('todayBad') : worst === 1 ? t('todayWarn', { n: issues }) : paused.length ? t('todayPartial') : t('todayGood');
  lines.sort((a, b) => LEVEL[b.level] - LEVEL[a.level]);
  lines.push(...paused);
  const wasOpen = box.open;
  box.className = `today ${level}`;
  box.innerHTML = `<summary>
      <span class="light" aria-hidden="true"><i class="r"></i><i class="a"></i><i class="g"></i></span>
      <span class="today-text"><span class="today-title">${esc(t('todayTitle'))}</span><b>${esc(head)}</b>${pending ? `<small>${esc(t('todayLoading'))}</small>` : ''}</span>
      <span class="sr-only">(${esc({ good: t('light_good'), warn: t('light_warn'), bad: t('light_bad'), unknown: t('light_unknown') }[level] || level)})</span>
      <button type="button" class="speak today-speak" aria-label="${esc(t('readAloud'))}: ${esc(t('todayTitle'))}"><span aria-hidden="true">🔊</span></button>
    </summary>
    <ul class="today-list">${lines.map(l => `<li class="${l.level}"><button type="button" data-go="${l.section}">
      <span class="dot ${l.level}" aria-hidden="true"></span><span aria-hidden="true">${l.icon}</span><span class="grow">${esc(l.text)}</span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
  box.open = wasOpen;
  box.hidden = state.editing;
  box.dataset.speech = `${t('todayTitle')}: ${head}. ${lines.map(l => l.text).join('. ')}.`;
}
$('#today').addEventListener('click', e => {
  const sp = e.target.closest('.today-speak');
  if (sp) { e.preventDefault(); speak($('#today').dataset.speech, sp, langInfo().voice); return; }
  const b = e.target.closest('[data-go]'); if (b) location.hash = '#/' + b.dataset.go;
});

// ---------- detail screens (#/weather etc.) ----------
let detailSpeech = '';
function route(quiet = false) {
  const id = location.hash.replace(/^#\/?/, '');
  const s = byId[id];
  if (!quiet) window.speechSynthesis?.cancel();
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
  if (d === undefined) { body.innerHTML = `<p class="hint">${esc(t('loading'))}</p>`; load(s).then(route); return; }
  if (d instanceof Error || !s.status(d).ok) {
    const reason = d instanceof Error ? t('cantReach') : s.status(d).reason;
    body.innerHTML = `<div class="panel"><p>${esc(reason)}</p></div>`;
    detailSpeech = reason;
  } else {
    const english = s.render(d, ctx(), body) || s.title;
    // other languages: read the translated summary and the page's tip box
    if (lang() === 'en') detailSpeech = english;
    else {
      const g = s.glance(d, ctx());
      detailSpeech = [s.title, g.main, g.sub, body.querySelector('.tip')?.textContent.replace('💡', '').trim()].filter(Boolean).join('. ');
    }
  }
  if (!quiet) { window.scrollTo(0, 0); $('#main').focus(); }
}
window.addEventListener('hashchange', () => route());

// Redraw an open page with fresh data without disturbing the person using it:
// keep scroll, open drop-downs, chosen filters, the swipe position of the hourly forecast,
// keyboard focus and the map view, and wait until read-aloud has finished.
let redrawWaiting = false;
function redrawOpenPage() {
  if (window.speechSynthesis?.speaking) { redrawWaiting = true; return; }
  redrawWaiting = false;
  const body = $('#detailBody');
  const focusables = () => [...body.querySelectorAll('button, a[href], input, select, summary, [tabindex]')];
  const snap = {
    y: window.scrollY,
    open: [...body.querySelectorAll('details')].map(d => d.open),
    chips: [...body.querySelectorAll('.chips')].map(c => { const b = c.querySelector('[aria-pressed="true"]'); return b ? JSON.stringify(b.dataset) : null; }),
    swipe: [...body.querySelectorAll('.hours')].map(h => h.scrollLeft),
    focus: body.contains(document.activeElement) ? focusables().indexOf(document.activeElement) : -1,
  };
  route(true);
  body.querySelectorAll('details').forEach((d, i) => { if (snap.open[i] !== undefined) d.open = snap.open[i]; });
  body.querySelectorAll('.chips').forEach((c, i) => {
    if (!snap.chips[i]) return;
    const b = [...c.querySelectorAll('button')].find(x => JSON.stringify(x.dataset) === snap.chips[i]);
    if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
  });
  body.querySelectorAll('.hours').forEach((h, i) => { if (snap.swipe[i]) h.scrollLeft = snap.swipe[i]; });
  if (snap.focus >= 0) focusables()[snap.focus]?.focus({ preventScroll: true });
  window.scrollTo(0, snap.y);
}
$('#backBtn').onclick = () => { if (history.length > 1 && location.hash) history.back(); else location.hash = ''; };
$('#speakDetail').onclick = e => speak(detailSpeech, e.currentTarget, langInfo().voice);
$('#homeLink').onclick = e => {
  e.preventDefault();
  if (location.hash) location.hash = ''; else route();
  window.scrollTo(0, 0);
};
// a section asked to be reloaded (e.g. you starred a bus stop)
window.addEventListener('mymk4u:reload', async e => {
  const s = byId[e.detail.id]; if (!s) return;
  delete state.data[s.id];
  await load(s);
  if (location.hash === '#/' + s.id) redrawOpenPage();
  if (e.detail.message) announce(e.detail.message);
});

// ---------- area picker ----------
function areaLabel() { $('#areaName').textContent = state.area ? (state.area.gps ? t('nearArea', { name: state.area.name }) : state.area.name) : t('chooseArea'); }
function setArea(a) {
  state.area = a; store.set('area', a); areaLabel();
  renderTiles(); renderToday();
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
  if (!navigator.geolocation) { $('#gpsMsg').textContent = t('noGeo'); return; }
  $('#gpsMsg').textContent = t('finding');
  navigator.geolocation.getCurrentPosition(p => {
    const { latitude: lat, longitude: lon } = p.coords;
    const inside = state.areas.find(a => a.poly && insidePoly(lat, lon, a.poly));
    const nearest = inside || state.areas.slice().sort((a, b) => miles({ lat, lon }, a) - miles({ lat, lon }, b))[0] || DEFAULT_AREA;
    const far = miles({ lat, lon }, nearest) > 10;
    if (far) { $('#gpsMsg').textContent = t('outside'); return; }
    setArea({ id: nearest.id, name: nearest.name, lat, lon, gps: true });
    $('#areaDialog').close();
  }, () => { $('#gpsMsg').textContent = t('geoFail'); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
};

// ---------- loading ----------
async function load(s) {
  try { state.data[s.id] = s.load ? await s.load(ctx()) : await loadData(s.file); } catch (e) { state.data[s.id] = e; }
  fillTile(s.id); renderToday();
}
async function loadAll() {
  await Promise.all(SECTIONS.map(load));
}

applyDisplay();
applyLanguage();
areaLabel();
renderTiles();
loadData('neighbourhoods.json').then(d => { state.areas = d.neighbourhoods || []; if (!state.area) openAreas(); }).catch(() => { if (!state.area) openAreas(); });
loadAll().then(route);
// live sections refresh every minute while the app is open; car parks and EV chargers hourly
const LIVE_SECTIONS = ['weather', 'buses', 'traffic', 'bikes'];
const stamp = id => { const d = state.data[id]; try { return d && !(d instanceof Error) ? String(byId[id].status(d).time) : ''; } catch { return ''; } };
let ticks = 0;
setInterval(async () => {
  if (document.hidden) return;
  ticks++;
  const ids = ticks % 60 === 0 ? SECTIONS.map(s => s.id) : LIVE_SECTIONS;
  const open = location.hash.slice(2), before = stamp(open);
  ids.forEach(id => delete state.data[id]);
  await Promise.all(ids.map(id => load(byId[id])));
  // redraw an open page only when its data actually changed, and never while someone is typing
  if (ids.includes(open) && stamp(open) !== before && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) redrawOpenPage();
}, 60000);
// coming back to the app after a while: refresh straight away
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.data.buses && !(state.data.buses instanceof Error)) {
    const t0 = Date.parse(state.data.buses.fetchedAt || 0);
    if (Date.now() - t0 > 90000) { LIVE_SECTIONS.forEach(id => delete state.data[id]); loadAll().then(() => { if (byId[location.hash.slice(2)]) redrawOpenPage(); }); }
  }
});
