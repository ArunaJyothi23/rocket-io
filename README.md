# rocket.io — 3D seat booking + restaurant table booking (reference build)

Book **movies, live events and theatre shows** by picking your exact seat in an interactive 3D auditorium — and **restaurant tables** from each restaurant's own floor plan.
This is a working, tested, **zero-dependency** reference implementation (Node ≥ 22.13, no `npm install`).
See [`PROMPT.md`](./PROMPT.md) for the full prompt to build the production version (React + three.js/R3F + Postgres + Stripe).

## Run it

```bash
npm start            # http://localhost:3000  (auto-seeds demo data on first run)
npm run seed         # wipe + reseed demo data
npm test             # 19 ticketing + 14 restaurant API/integration tests on throwaway DBs
```
Env: `PORT`, `DB_FILE`, `HOLD_MS` (default 5 min), `APP_TZ` (default Europe/London), `ADMIN_KEY` (default `rocket-admin`).
Pages: `/dining` restaurants · `/r/:slug` book a table · `/reservation/:ref?email=` · `/admin/restaurant/:slug` floor-plan editor · `/` home · `/t/:slug` title · `/book/:showtimeId` 3D booking · `/ticket/:ref?email=` · `/bookings` lookup · `/admin`.

## What's in the box
| Area | Details |
|---|---|
| Venues | Cinema hall (from the reference video: 10 tiered rows, centre aisle, Front/Prime/Recliner), Theatre (Stalls/Circle/Balcony), Arena (Floor/Lower/Upper) — ~3,150 seats |
| Seed | 16 fictional titles (8 movies, 4 events, 4 shows), 110 showtimes over 10 days, ~12k pre-sold seats |
| 3D | Own WebGL2 engine (`web/js/engine.js`): instanced seats, lit boxes, textured screen, orbit / fly-to / view-from-seat / tour |
| Booking | Best-available, 2D "Your seat, your view" map, 5-min holds with countdown, live seat updates (SSE), mock checkout, ticket page, `.ics`, cancel + refund |
| Safety | Transactional holds, `PRIMARY KEY(showtime_id, seat_id)` double-booking guard, server-side pricing, 50-way race test |

## Layout
```
server/  db.js (schema) · layouts.js (seat generators) · seed.js · app.js (API + SSE + static) · test.js
web/     index.html · styles.css · js/{main,scene,engine,seatmap,util}.js
```
Add a venue layout in `server/layouts.js` (`lineBlock` / `arcBlock`), register it in `seed.js`, and the 3D scene, 2D map and pricing pick it up automatically.

## Known limits of this build
No real payments or email (stub at `POST /api/bookings`), SQLite instead of Postgres, SSE instead of Redis pub/sub, demo admin key.
The WebGL renderer is hand-rolled because this environment couldn't install three.js — the production prompt specifies three.js/R3F.

## Restaurant table booking — one product, many different dining rooms
Every restaurant is **data, not code**. A restaurant record holds a *floor plan* (JSON), opening hours and a few rules, so a new
restaurant with a completely different seating area is onboarded by drawing its layout — no deploy.

| Piece | How it works |
|---|---|
| Floor plan | Room size in metres, **zones** (Main, Terrace, Bar, Private room…), **tables** (round/rect, x/y, width/depth, min–max guests, `combinable`), and decor (bar counter, walls, doors, labelled areas). Rendered by `web/js/floorplan.js`, chairs drawn from capacity. |
| Editor | `/admin/restaurant/:slug` — drag tables, add/duplicate/delete, set shape, capacity, zone, combinable; edit zones, opening hours, sitting length; JSON import for bulk onboarding. Server validates and refuses to delete tables with upcoming reservations. |
| Two booking modes | `pick` — guest taps a table on the plan (or joins neighbouring combinable tables for a big party). `auto` — guest picks party/time/area and the system assigns (sushi counter, small cafés). Per-restaurant setting. |
| Availability | Time is cut into slots (default 30 min). A party occupies `ceil(sitting/slot)` slots (90 min; 120 min from 6 guests, configurable). Slot chips show only times where the party can really be seated. |
| Double-booking guard | `reservation_tables` has `PRIMARY KEY(restaurant_id, table_id, date, slot)` — same idea as `showtime_seats`; 50 concurrent requests for one table → 1 winner. |
| Combining tables | Up to 3 tables, all `combinable`, chained within `joinDist` metres, enough capacity, and none surplus (no taking 3 tables for 2 people). Same rules client- and server-side. |
| Demo data | Ember & Oak (steakhouse: main room, booths, bar stools, private room — pick), Casa Lumen (Italian: window, indoor, family table, terrace — pick), Sakura Counter (sushi counter + tatami — auto). 12 days of partly-filled tables. |

API: `GET /api/restaurants` · `GET /api/restaurants/:slug` · `GET /api/restaurants/:slug/availability?date&party[&time][&zone]` ·
`POST /api/restaurants/:slug/reservations` · `GET /api/reservations/:ref?email=` · `POST /api/reservations/:ref/cancel` ·
admin (`x-admin-key`): `POST /api/admin/restaurants`, `PUT /api/admin/restaurants/:slug`, `GET /api/admin/restaurants/:slug/reservations?date=`.
Not yet in the React client (`client/`) — the restaurant UI lives in the tested vanilla app (`web/js/dining.js`, `floorplan.js`) and ports directly.
Not built: card deposits / no-show fees, waitlist, per-date opening overrides (bank holidays), per-restaurant auth (one demo admin key), emails/SMS.
