# rocket.io client — React + three.js

Production-stack front end for the rocket.io 3D seat-booking API (same contract as the reference build in `../web`).

> **Status: not yet run.** This was written in an environment where the npm registry was blocked, so
> `npm install`, `vite build` and the browser were never exercised against this code. What *was* checked:
> every file parses (TypeScript `transpileModule`), all local imports resolve, `util.js` logic runs against real
> seed data, and the scene reads the exact layout fields the server emits. Expect to fix a few small runtime issues on first run.
> The tested, running version of the same UI is the vanilla build in `../web` (`npm start` in the repo root).

## Run
```bash
# terminal 1 – API (repo root)
npm start                      # http://localhost:3000, auto-seeds demo data
# terminal 2 – client
cd client && npm install && npm run dev    # http://localhost:5173 (proxies /api → :3000)
npm run build                  # static bundle in client/dist
```
Vite proxies `/api` (including the SSE stream) to port 3000. For production serve `dist/` behind the same origin as the API.

## Structure
```
src/main.jsx · App.jsx            router + header
src/pages/  Home Title Book Ticket Lookup Admin  (+ useLoad.js data hook)
src/components/  SeatMap.jsx (2D map modal) · Poster · Toasts
src/three/AuditoriumScene.js      framework-free three.js class: new AuditoriumScene(canvas, data, cb) … destroy()
src/api.js · util.js              fetch wrapper, formatting, best-available, .ics
```
React owns state (selection, hold, countdown, live SSE statuses); the scene is imperative and only receives
`setSelected / setStatus / flyTo` calls. Seats are one `InstancedMesh` (per-instance colour, selected seats scale up);
picking projects seat centres to screen space, so it stays fast with 1,000+ seats.

## Deviations from PROMPT.md
- Plain three.js + `OrbitControls` rather than react-three-fiber (simpler to reason about instancing/picking; R3F can wrap `AuditoriumScene` later).
- Plain JS (no TypeScript), no React Query/Zustand; the API still defaults to the Node/SQLite reference server — swap in Postgres, Redis pub/sub and Stripe per PROMPT.md §§3–6.

## First-run checklist
1. Cinema, theatre and arena all render (not black) and the screen artwork shows the title.
2. Click a seat → turns green; "Best available" selects adjacent seats and flies to the first.
3. Hold → countdown → pay → ticket page; open a second tab and confirm seats turn amber/grey live.
4. Navigate away mid-hold → seats release (Network tab: `DELETE /api/holds/…`).
5. React StrictMode (dev) mounts the scene twice — confirm no black canvas or duplicated listeners.
