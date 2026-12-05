# NER-Sync Logistics

AI-based, offline-first smart logistics platform for India's North Eastern Region (NER) — built from the
7th-semester progress report (Group G02, HNBGU). Stack from the report: **React + Vite · Node.js + Express ·
MongoDB · Groq AI**, deployable on **Vercel + Render**.

## Quick start (5 minutes)

### College presentation mode

From the directory containing this README, run `npm run present` and open
http://localhost:4000. This builds the UI and starts one server. Keep that terminal open.
Presentation mode uses a separate `server/data/presentation.json`, controlled clear weather
(until a storm is applied), and the built-in assistant. Existing `db.json` data is preserved.
Internet is only needed for uncached background map tiles and optional web fonts.

Suggested walkthrough (demo passwords: `demo123`):

1. Sign in as `admin@ner.test`. Open **Demo controls → Start clean demo** if rehearsing again.
2. Sign out, sign in as `msme@ner.test`, and open **My Shipments**. Use the demo tea template and book.
3. Sign in as `fleet@ner.test`, open **Shipments**, and assign Rahul Das.
4. Sign in as `driver@ner.test`, **Start Trip**, then open **Demo controls** and simulate signal loss.
5. Start **Simulate Drive**, wait for several GPS points, then **Stop Telemetry** before reaching Shillong.
6. Restore signal and point out the sync-complete banner and empty queue.
7. Report a severity-5 landslide on Guwahati–Shillong. Show the route notice and the route via Haflong.
8. Confirm delivery with a recipient name. Return to the shipper's shipment timeline to show the proof.

Stop the simulator before explaining rerouting; the demonstration runs faster than a real journey.
Fleet/admin can also expand **Demo: Storm Simulator** on the dashboard. Weather is explicitly
labelled as simulated. Route confidence is a formula-based score; SOS alerts stay within the app.

Validation: `npm test` runs the isolated API workflow, including permissions, GPS retry handling,
hazard rerouting, blocked starts, storm effects, SOS deduplication and a clean demo reset.

Assistant demo: ask **Status of NER-1001**, then **What is its duration?**, **What about its route?**,
or **And its confidence?** The selected reference appears above the chat. **Clear Chat** resets
the selection. Suggested questions support route-specific hazards, disrupted shipments,
weather readings, rain precautions and SOS alerts. Shipment access is rechecked each turn.
Follow-up memory lasts while the assistant page is open. The built-in helper reads current
server data and needs no external AI connection; it does not change shipments or predict floods.
`npm test` also runs the deterministic assistant tests covering the interface's suggested prompts.

Requires Node.js 18+.

```bash
npm install        # root dev tool (concurrently)
npm run setup      # installs server + client
npm run dev        # API on :4000, web app on http://localhost:5173
```

Production-style (one server serves API + built app on http://localhost:4000):

```bash
npm start
```

No database needed to try it: with `MONGODB_URI` empty the server stores data in `server/data/db.json`.
Put a MongoDB / Atlas URI in `server/.env` to use MongoDB instead. Add `GROQ_API_KEY` for AI answers
(without it the assistant uses a built-in rule-based helper). Run the API self-test with `npm test`.

**Demo accounts** (password `demo123`): `msme@ner.test`, `fleet@ner.test`, `driver@ner.test`,
`driver2@ner.test`, `admin@ner.test`.

## What maps to the presentation

| Slide / objective | Where it lives |
|---|---|
| Eliminate freight-tracking blind spots (offline-first PWA, cache routes, burst-sync) | `client/public/sw.js` (app shell + map-tile cache), `client/src/offline.js` (IndexedDB outbox), `client/src/api.js` (`syncNow` burst sync), `POST /api/tracking/batch` (idempotent) |
| Weather- & hazard-aware rerouting | `server/src/graph.js` (Dijkstra over NER road network), `server/src/weather.js` (Open-Meteo live rain/wind), hazards API, automatic `replanActive()` |
| Predictive, confidence-scored ETAs | `summarize()` in `graph.js` — ETA from terrain/weather/hazard-adjusted speed, confidence 20–95% |
| Automate management & analytics | Shipment lifecycle (pending → assigned → in transit → delivered), `/api/analytics`, dashboards |
| Role dashboards: MSMEs, fleet operators & drivers, government (MDoNER) | Roles `msme`, `fleet`, `driver`, `admin` with role-based access control |
| Live streams (WebSockets) | Socket.io: `tracking`, `hazard`, `shipment`, `reroute` events |
| AI assistance (Groq) | `server/src/ai.js` + Assistant page |
| Authentication, REST APIs, MongoDB integration | `server/src/app.js`, `store.js` |

## Try the full story in 3 minutes

1. Sign in as **msme@ner.test** → *My Shipments* → book **Guwahati → Silchar** (route via Shillong, ~370 km).
2. Sign in as **fleet@ner.test** → *Shipments* → assign the shipment to **Rahul Das (Driver)**.
3. Sign in as **driver@ner.test** → **Start trip** → **Simulate drive**. The truck moves on the map.
4. Tick **Simulate no signal** (top bar). Keep driving: points pile up as "waiting to sync". Untick it —
   everything uploads in one burst.
5. Report a **landslide, severity 5** on *Guwahati – Shillong* (as driver, fleet or admin). The shipment is
   rerouted automatically (via Haflong) and all dashboards update live.
6. As **admin@ner.test**, use the **Storm simulator** on the dashboard to see ETAs and confidence change.

## Project layout

```
server/  Express API, Socket.io, JWT auth, routing engine, weather, AI, data store, self-test
client/  React + Vite PWA (Leaflet maps, IndexedDB outbox, service worker)
```

## Deploying

Simplest: deploy the whole repo as one **Render** web service — build `npm run setup && npm run build`,
start `npm start --prefix server`, and set `JWT_SECRET`, `MONGODB_URI` (Atlas) and optionally `GROQ_API_KEY`.
The server serves the built React app, so no CORS/URL wiring is needed. (Splitting the UI onto Vercel needs the
client's `/api` calls pointed at the Render URL.) Service workers and phone GPS require HTTPS — Render provides it.

## Notes & honest limits

* The architecture diagram on slide 7 mentions Django/Supabase/OR-Tools, while the tech-stack slide and report text
  say Node/Express/MongoDB/Groq. I followed the tech-stack slide; the routing engine is a custom Dijkstra
  (swap `findRoute` for OR-Tools/OSRM later if you need turn-by-turn road geometry).
* The road network is a 15-city, 18-highway-segment model of the NER (approximate distances), not full street data.
* Live weather needs internet (Open-Meteo, no API key). If unavailable, clear weather is assumed; the storm
  simulator lets you test anyway.
* Registration lets anyone choose msme/driver/fleet for demo purposes; add admin approval for real use.
  Change `JWT_SECRET` before deploying. Offline actions rejected by the server on replay are dropped.
