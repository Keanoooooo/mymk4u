async function j(u){const r=await fetch(u,{signal:AbortSignal.timeout(60000)});console.log('GET',u,r.status);return r.ok?r.json():null;}
const c = await j('https://maps.nextbike.net/maps/nextbike-live.json?list_cities=1');
for (const co of c.countries) for (const ci of co.cities||[]) if (/milton|keynes/i.test(ci.name+co.name)) console.log('MATCH', co.domain, co.name, ci.uid, ci.name, ci.lat, ci.lng);
for (const co of c.countries.filter(x=>x.country==='GB'||/uk|gb/i.test(x.domain))) console.log('GB', co.domain, co.name, (co.cities||[]).map(x=>x.uid+':'+x.name).join(', '));
const m = c.countries.flatMap(co=>(co.cities||[]).filter(ci=>/milton|keynes/i.test(ci.name)).map(ci=>({d:co.domain,uid:ci.uid})));
for (const x of m) {
  const live = await j(`https://maps.nextbike.net/maps/nextbike-live.json?city=${x.uid}`);
  const pl = live?.countries?.[0]?.cities?.[0]?.places||[];
  console.log('places', pl.length, JSON.stringify(pl[0]).slice(0,800));
  for (const v of ['v2','v2.3']) { const g = await j(`https://gbfs.nextbike.net/maps/gbfs/${v}/nextbike_${x.d}/gbfs.json`); if (g) console.log(JSON.stringify(g).slice(0,1200)); }
}
