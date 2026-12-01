const K = process.env.DATA_EXCHANGE_KEY;
const DX = 'https://dxt.smccldx.co.uk:61002/apiservice_dataexchange';
async function t(name, url, opts={}, show=1500) {
  try {
    const r = await fetch(url, {...opts, signal: AbortSignal.timeout(60000)});
    const s = await r.text();
    console.log(`\n=== ${name} ${r.status} len=${s.length}\n${s.slice(0, show)}`);
    return s;
  } catch (e) { console.log(`\n=== ${name} ERR ${e.message}`); }
}
const h = {headers: {'x-api-key': K}};
await t('nextbike cities', 'https://maps.nextbike.net/maps/nextbike-live.json?list_cities=1', {}, 300);
const nb = await t('nextbike MK live', 'https://maps.nextbike.net/maps/nextbike-live.json?city=320', {}, 2500);
await t('nextbike gbfs uk', 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_uk/gbfs.json', {}, 1500);
await t('nextbike gbfs list', 'https://gbfs.nextbike.net/maps/gbfs/v2/gbfs.json', {}, 300);
for (const c of ['milton_keynes','miltonkeynes','milton-keynes','mk']) await t('lime '+c, `https://data.lime.bike/api/partners/v2/gbfs/${c}/gbfs.json`, {}, 800);
for (const p of ['/sensors/feeds','/sensors/feeds?limit=500','/feeds','/sensors','/catalogue/feeds','/sensors/feeds/list'])
  await t('dx '+p, DX+p, h, 3000);
