for (const c of ['london','paris','berlin','rome','seattle','washington_dc','hamburg']) {
  try { const r = await fetch(`https://data.lime.bike/api/partners/v2/gbfs/${c}/vehicle_types`); console.log(c, r.status, (await r.text()).slice(0, 900)); } catch (e) { console.log(c, e.message); }
}
