"""Build MK bus timetables for today and tomorrow from the Bus Open Data Service GTFS file.

Runs once a day in GitHub Actions. Writes into <out>/bus/:
  stops.json                     MK bus stops (id, name, lat, lon, routes, towards)
  dates.json                     which service dates are available + local-midnight epoch for each
  trips-YYYYMMDD.json            every journey touching MK that day, with its full stop list (used to match live buses)
  dep/YYYYMMDD/<stop_id>.json    departures from each MK stop that day (what the app reads)

Usage: python3 scripts/timetable.py <outDir> [path/to/south_east.zip]
"""
import csv, io, json, os, shutil, sys, time, urllib.request, zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'
ZIP = sys.argv[2] if len(sys.argv) > 2 else 'south_east.zip'
URL = 'https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/south_east/'
BBOX = (51.95, -0.92, 52.17, -0.60)  # minLat, minLon, maxLat, maxLon
TZ = ZoneInfo('Europe/London')
t0 = time.time()
log = lambda *a: print(f'[{time.time() - t0:6.1f}s]', *a, flush=True)


def rows(zf, name):
    with zf.open(name) as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig', newline=''))


def secs(hms):
    h, m, s = hms.split(':')
    return int(h) * 3600 + int(m) * 60 + int(s)


def local_midnight_epoch(d):
    # GTFS times count from "noon minus 12h" local time, which is midnight except on clock-change days.
    noon = datetime(d.year, d.month, d.day, 12, 0, tzinfo=TZ)
    return int((noon - timedelta(hours=12)).timestamp())


if not os.path.exists(ZIP):
    log('downloading', URL)
    urllib.request.urlretrieve(URL, ZIP)
log('zip size', os.path.getsize(ZIP) // 1_000_000, 'MB')
zf = zipfile.ZipFile(ZIP)

today = datetime.now(TZ).date()
dates = [today, today + timedelta(days=1)]
dkeys = [d.strftime('%Y%m%d') for d in dates]

# ---- which services run on each date ----
active = {k: set() for k in dkeys}
for r in rows(zf, 'calendar.txt'):
    s, e = r['start_date'], r['end_date']
    for d, k in zip(dates, dkeys):
        if s <= k <= e and r[d.strftime('%A').lower()] == '1':
            active[k].add(r['service_id'])
for r in rows(zf, 'calendar_dates.txt'):
    if r['date'] in active:
        (active[r['date']].add if r['exception_type'] == '1' else active[r['date']].discard)(r['service_id'])
log('services active:', {k: len(v) for k, v in active.items()})

# ---- stops ----
stops = {}
mk = set()
for r in rows(zf, 'stops.txt'):
    try:
        la, lo = float(r['stop_lat']), float(r['stop_lon'])
    except ValueError:
        continue
    stops[r['stop_id']] = (r['stop_name'], round(la, 6), round(lo, 6))
    if BBOX[0] <= la <= BBOX[2] and BBOX[1] <= lo <= BBOX[3]:
        mk.add(r['stop_id'])
log('stops:', len(stops), 'in MK:', len(mk))

# ---- routes / agencies / trips running on our dates ----
agency = {r['agency_id']: r['agency_name'] for r in rows(zf, 'agency.txt')}
routes = {r['route_id']: (r['route_short_name'] or r['route_long_name'], agency.get(r['agency_id'], ''), r['agency_id']) for r in rows(zf, 'routes.txt')}
trips = {}
for r in rows(zf, 'trips.txt'):
    runs = [k for k in dkeys if r['service_id'] in active[k]]
    if runs:
        trips[r['trip_id']] = (r['route_id'], r['trip_headsign'], runs)
log('trips running today/tomorrow (whole region):', len(trips))

# ---- pass 1: trips that call at an MK stop ----
mk_trips = set()
for r in rows(zf, 'stop_times.txt'):
    if r['stop_id'] in mk and r['trip_id'] in trips:
        mk_trips.add(r['trip_id'])
log('trips calling in MK:', len(mk_trips))

# ---- pass 2: full stop lists for those trips ----
calls = defaultdict(list)
for r in rows(zf, 'stop_times.txt'):
    if r['trip_id'] in mk_trips:
        t = r['departure_time'] or r['arrival_time']
        if not t:
            continue
        calls[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], secs(t), r.get('pickup_type') == '1'))
log('stop calls collected:', sum(len(v) for v in calls.values()))

# ---- write ----
bus = os.path.join(OUT, 'bus')
if os.path.exists(bus):
    shutil.rmtree(bus)
os.makedirs(bus)

stop_lines = defaultdict(set)
stop_towards = defaultdict(Counter)
dates_out = []
for d, k in zip(dates, dkeys):
    trip_list = []
    dep = defaultdict(list)
    for tid in sorted(mk_trips):
        rid, headsign, runs = trips[tid]
        if k not in runs:
            continue
        seq = sorted(calls[tid])
        if len(seq) < 2:
            continue
        line, op_name, op_id = routes.get(rid, ('?', '', ''))
        headsign = headsign or stops.get(seq[-1][1], ('',))[0]
        idx = len(trip_list)
        trip_list.append({
            'line': line, 'to': headsign, 'op': op_name,
            'origin': seq[0][1], 'start': seq[0][2],
            # [stop_id, seconds after local midnight, lat, lon]
            'calls': [[s, t, *stops.get(s, ('', None, None))[1:]] for _, s, t, _ in seq],
        })
        for n, (_, s, t, no_pickup) in enumerate(seq):
            if s in mk and not no_pickup and n < len(seq) - 1:  # can board here (not the last stop)
                dep[s].append([t, line, headsign, idx, n])
                stop_lines[s].add(line)
                stop_towards[s][headsign] += 1
    base = local_midnight_epoch(d)
    with open(os.path.join(bus, f'trips-{k}.json'), 'w') as f:
        json.dump({'date': k, 'base': base, 'trips': trip_list}, f, separators=(',', ':'))
    os.makedirs(os.path.join(bus, 'dep', k))
    for s, lst in dep.items():
        lst.sort()
        with open(os.path.join(bus, 'dep', k, f'{s}.json'), 'w') as f:
            json.dump({'date': k, 'base': base, 'stop': s, 'deps': lst}, f, separators=(',', ':'))
    dates_out.append({'date': k, 'base': base, 'trips': len(trip_list), 'stopsWithDepartures': len(dep)})
    log(k, 'trips:', len(trip_list), 'stops with departures:', len(dep))

stop_out = []
for s in sorted(mk):
    if s not in stop_lines:
        continue
    name, la, lo = stops[s]
    stop_out.append({'id': s, 'name': name, 'lat': la, 'lon': lo,
                     'lines': sorted(stop_lines[s], key=lambda x: (len(x), x)),
                     'towards': [h for h, _ in stop_towards[s].most_common(2)]})
# ---- coverage check: operators running in MK on one date but missing on another ----
by_date_ops = {}
for k in dkeys:
    with open(os.path.join(bus, f'trips-{k}.json')) as f:
        by_date_ops[k] = Counter(t['op'] for t in json.load(f)['trips'])
all_ops = set().union(*[set(c) for c in by_date_ops.values()])
gaps = []
cal = {r['service_id']: r for r in rows(zf, 'calendar.txt')}
exc = defaultdict(list)
for r in rows(zf, 'calendar_dates.txt'):
    if r['date'] in dkeys:
        exc[r['service_id']].append((r['date'], r['exception_type']))
op_routes = defaultdict(set)
for rid, (_, op_name, _) in routes.items():
    op_routes[op_name].add(rid)
for op in sorted(all_ops):
    counts = {k: by_date_ops[k].get(op, 0) for k in dkeys}
    if min(counts.values()) == 0 and max(counts.values()) > 0:
        missing = [k for k, v in counts.items() if v == 0]
        svc = set()
        for r in rows(zf, 'trips.txt'):
            if r['route_id'] in op_routes[op]:
                svc.add(r['service_id'])
        ranges = Counter((cal[x]['start_date'], cal[x]['end_date']) for x in svc if x in cal)
        removed = sum(1 for x in svc for d, t in exc.get(x, []) if d in missing and t == '2')
        reason = ('timetable in the feed only starts after ' + ', '.join(missing)) if all(st > max(missing) for st, _ in ranges) else \
                 (f'{removed} services removed on {", ".join(missing)} by calendar exceptions' if removed else 'no services marked to run on ' + ', '.join(missing))
        gaps.append({'operator': op, 'trips': counts, 'reason': reason,
                     'calendarRanges': [f'{a}-{b}' for (a, b), _ in ranges.most_common(5)]})
        log('GAP', op, counts, reason, ranges.most_common(3))
with open(os.path.join(bus, 'coverage.json'), 'w') as f:
    json.dump({'dates': dkeys, 'operators': {k: dict(v) for k, v in by_date_ops.items()}, 'gaps': gaps}, f, indent=1)

now = datetime.now(TZ).isoformat()
with open(os.path.join(bus, 'stops.json'), 'w') as f:
    json.dump({'ok': True, 'fetchedAt': now, 'source': 'Bus Open Data Service timetables (GTFS, South East)', 'stops': stop_out}, f, separators=(',', ':'))
with open(os.path.join(bus, 'dates.json'), 'w') as f:
    json.dump({'ok': True, 'fetchedAt': now, 'dates': dates_out}, f, separators=(',', ':'))
log('done:', len(stop_out), 'MK stops with buses')
