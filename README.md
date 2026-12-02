# MyMK4U

A simple web app for everyone in Milton Keynes: weather (with UV and air quality), live buses, major-road closures, car parks and EV chargers, for your part of MK. Built for the MK Smart City hackathon, December 2026.

**Live app:** https://keanoooooo.github.io/mymk4u/

## The one rule: trusted data only
A section only shows data that is live or the latest official figure. If a source stops updating, its tile says "Paused" and explains why, rather than showing old information.

| Section | Source | How fresh |
| --- | --- | --- |
| Weather, UV, air quality | BT Data Exchange (Open Weather - MK, UV Index - MK) | Live; hidden if older than 2 hours |
| Buses | Bus Open Data Service (DfT) | Live positions; hidden if older than 15 min |
| Traffic | National Highways Road and Lane Closures | Live list; hidden if older than 1 hour |
| Parking | OpenStreetMap | Location list, checked weekly |
| EV chargers | Open Charge Map | Register, checked daily (not live availability) |
| Bikes & scooters | BT Data Exchange: Lime Scooters - MK (+ nextbike for Santander Cycles MK) | Live, every minute |
| Area picker | police.uk neighbourhood boundaries | Checked monthly |

## How it works
1. `.github/workflows/refresh.yml` refreshes buses, weather, traffic and bikes every minute and everything else every 5 minutes on GitHub (each run loops for ~55 minutes, then starts the next run, because GitHub's own 5-minute schedule is unreliable). It also rebuilds bus timetables when tomorrow's are missing, and logs every source's freshness to `health/checks.csv`, `health/summary.csv` and `health/gaps.csv` (times when the refresh itself wasn't running) on the data branch. It uses the API keys stored in **Settings → Secrets** (never in the code).
2. `scripts/refresh.mjs` fetches each source and saves small JSON files to the **`data` branch** (replaced each run). `data/raw/` keeps samples of each raw response.
3. The app (`index.html`, `css/`, `js/`) is plain HTML/CSS/JavaScript hosted on GitHub Pages. It only reads those JSON files.

## Where to edit
| You want to change… | Edit |
| --- | --- |
| Colours, sizes, spacing | `css/style.css` |
| A section's tile or detail page | `js/sections/<section>.js` (weather, buses, traffic, parking, ev) |
| Home screen, area picker, read aloud, bigger text | `js/app.js` |
| Shared helpers (distances, times, maps, the trust rule) | `js/util.js` |
| What data is fetched | `scripts/refresh.mjs` |

Each section file exports `status()` (the trust check), `glance()` (the home tile) and `render()` (the detail page).

## Secrets needed
`DATA_EXCHANGE_KEY`, `BUS_KEY`, `NATIONAL_HIGHWAYS_KEY`, `CHARGE_KEY`.

## Try it locally
Any static server works, e.g. `python3 -m http.server` in this folder, then open http://localhost:8000.
