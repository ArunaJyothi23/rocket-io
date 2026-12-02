# rocket.io — End-to-End Development Prompt

> Paste everything below the line into Claude Code / Cursor / your AI pair-programmer to build the production version.
> A **working, tested reference implementation** of this spec lives in this repo (`server/`, `web/`). Treat it as the
> executable spec: same data model, same API contract, same seat layouts, same seed data. Port it, don't reinvent it.

---

## 0. Role & goal

You are a senior full-stack engineer. Build **rocket.io**, a ticket-booking platform for **movies, live events and theatre shows** whose signature feature is an
**interactive 3D auditorium**: the customer orbits a realistic 3D venue, clicks the exact seat they want, previews the view **from that seat**, and checks out.
(Reference experience: a cinema hall with tiered red seats, a lit screen showing the film's artwork, a hanging clock showing the showtime, a side panel for
date → showtime → seats, a "Choose from the map" 2D seat grid titled *"Your seat, your view"*, plus Overview / Tour / Zoom / Fullscreen controls.)

Deliver a production-grade, deployable app — not a demo. Work in phases (§12), run tests after each phase, and don't move on while tests are red.

## 1. Tech stack (production)

| Layer | Choice | Notes |
|---|---|---|
| Frontend | **React 18 + TypeScript + Vite** | React Router, TanStack Query for server state, Zustand for booking/selection state |
| 3D | **three.js via `@react-three/fiber` + `@react-three/drei`** | `InstancedMesh` for seats (one draw call per seat batch), `OrbitControls`, `CameraControls`/custom tween for fly-to |
| Styling | Tailwind CSS (or CSS modules) with design tokens | Dark cinematic theme, accent `#ff5a36` |
| Backend | **Node 22 + TypeScript**, Fastify or NestJS | REST + realtime |
| Database | **PostgreSQL 16** + Prisma (or Drizzle) | See §3 schema. SQLite is fine for local dev only |
| Seat holds / realtime | **Redis** (hold TTLs, pub/sub) + **Socket.IO** (or SSE) | Reference build uses SSE + SQLite; keep the same event shape |
| Payments | **Stripe Payment Intents** (+ webhook) | Reference build uses an instant-approve stub at `POST /api/bookings` |
| Email | Resend/SendGrid/SES | Confirmation + cancellation; `.ics` attachment |
| Auth | Guest checkout by default; optional email magic-link accounts | Booking lookup by `ref + email` always works |
| Infra | Docker Compose (api, web, postgres, redis); GitHub Actions CI | Deploy: Fly.io/Render/AWS — client's choice |

> **Naming note:** "rocket.io" is treated as the *brand/product name*. If the client actually meant the Socket.IO library for realtime, use Socket.IO for §6 — the event contract is identical.

## 2. Product scope

**Catalogue (3 content types, one model):** `movie`, `event` (concerts, comedy, festivals), `show` (theatre, musical, ballet).
**Venues & layouts (3 kinds):** `cinema` (straight tiered rows, centre aisle), `theatre` (curved Stalls + Circle + Balcony), `arena` (floor + lower bowl in 3 blocks + upper ring).

**Customer journeys**
1. Browse home → filter All/Movies/Events/Shows → search → open title.
2. Title page → pick date → pick showtime (shows venue, price range, seats left bar) → **Select seats**.
3. **Booking page (3D)**: date chips · showtime chips · ticket stepper (1–8) · *Best available* · *Choose from the map* · live price summary.
4. **Hold seats** (5-min countdown) → details (name, email, phone) → pay → **ticket page** (ref, seats, print, add-to-calendar, cancel).
5. **My bookings**: lookup by reference + email; cancel up to 2 h before start (refund, seats released).
6. **Admin** (key- or role-protected): revenue, bookings by type, recent bookings, live holds. Stretch: CRUD for titles/showtimes/venues.

**Out of scope for v1:** loyalty, coupons, multi-currency, native apps. Design so they can be added (money in minor units, fee rules in config).

## 3. Data model (PostgreSQL)

```
venues(id, name, kind ENUM[cinema|theatre|arena], city, layout_json JSONB)
seats(id, venue_id FK, section, row_label, number, x, y, z, yaw, class,
      UNIQUE(venue_id, section, row_label, number))
titles(id, type ENUM[movie|event|show], slug UNIQUE, title, tagline, description, genre,
       duration_min, rating, credits, c1, c2 /* poster palette */, featured BOOL)
showtimes(id, title_id FK, venue_id FK, starts_at /* venue-local */, base_price /* minor units */,
          UNIQUE(venue_id, starts_at))
bookings(id, ref UNIQUE 'RKT-XXXXXXXX', showtime_id FK, name, email, phone, subtotal, fee, total,
         status ENUM[confirmed|cancelled], created_at)
showtime_seats(showtime_id FK, seat_id FK, status ENUM[held|booked], hold_id, session_id,
               held_until, booking_id FK NULL,
               PRIMARY KEY(showtime_id, seat_id))      -- ← the double-booking guard
```

* **Only non-free seats have a row** in `showtime_seats`; a seat with no row is available. The composite PK makes double-booking impossible at the DB level.
* Store `starts_at` as the venue's local wall-clock time + venue timezone (or `timestamptz` + tz). Never compare naive strings across time zones in production.
* **Pricing:** `price = round(showtime.base_price × layout.classes[seat.class].mult)`; `fee = round(subtotal × 5%)` (config). All money is integer minor units.
* `layout_json` = `{ kind, classes:{name:{mult,color}}, focal:{type:'screen'|'stage',x,y,z,w,h,…}, room:{…}, rows:[riser metadata], camera:{overview,tour[]} }`.

## 4. Seat layouts (generate procedurally — see `server/layouts.js`)

Coordinates are metres, Y-up, focal object at z ≤ 0 facing +z, audience at z > 0. Seat `yaw` = rotation about Y so the seat faces the focal point.

**A. Cinema ("Lumiere Grand Cinema", Hall 1 & 2) — the layout from the reference video**
* 10 rows A–J, seats per row `[10,11,12,12,13,13,14,14,15,15]`, seat pitch 0.64 m, centre aisle 1.0 m, row pitch 1.2 m, riser 0.36 m/row.
* Numbering runs **right→left** as on the video's map (left-most seat has the highest number).
* Classes: rows A–C **Front** ×0.85 · D–H **Prime** ×1.15 · I–J **Recliner** ×1.5.
* Screen 15 × 6.3 m with red curtains, side acoustic panels with vertical light strips, ceiling light bars, step lights, hanging clock showing the showtime.

**B. Theatre ("Rocket Theatre")** — arcs centred on the stage lip: Stalls A–L (r 6.8→17.8, ±42°, first 6 rows *Premium Stalls* ×1.5, rest ×1.15), Circle A–E (r 19.5, y 3.6, ×1.0), Balcony A–D (r 26.5, y 7.2, ×0.65). Proscenium, curtains, stage backdrop banner.

**C. Arena ("Rocket Arena")** — Floor (12 rows × 26, ×1.8), Lower Centre / Left / Right (7 rows, r 22, ×1.4 / ×1.1), Upper Ring (6 rows, r 33, ×0.8). LED wall, truss, light beams.

## 5. 3D requirements (frontend)

1. **Scene**: room geometry per venue kind, tiered risers (stepped slabs), emissive light strips, focal artwork rendered from a `<canvas>` (poster gradient + title + tagline + showtime) used as a texture. Dark fog, soft glow light tinted by the title's palette.
2. **Seats**: one `InstancedMesh` (merged cushion + back + arms geometry), per-instance colour. States: class colour · selected (green, emissive, slight scale-up) · booked (dark grey) · held-by-someone-else (amber) · hover (lightened). Never create one mesh per seat.
3. **Picking**: raycast the instanced mesh *or* project seat centres to screen-space and pick the nearest within a radius (cheaper, forgiving on touch). Click vs drag threshold ≈ 6 px. Hover tooltip: `Row E · Seat 8 · Prime · £14.38 / Unavailable`.
4. **Camera**: orbit (damped, polar clamp, min/max distance), wheel/pinch zoom, **Overview** preset, **View from my seat** (eye height seat.y+1.12 m, look at focal centre, drag-to-look, FOV zoom), **Tour** (scripted fly-through of 4 waypoints, cancelled by any pointer-down), zoom ± buttons, fullscreen.
5. **Performance**: 60 fps on mid laptops and 30+ fps on mid phones with ~2,000 seats. Render on demand where possible, cap DPR at 2, dispose geometries/textures/contexts on unmount, no per-frame allocations.
6. **Fallbacks**: WebGL unavailable → the 2D map ("Your seat, your view") is fully functional on its own. Respect `prefers-reduced-motion` (skip tween/tour animation).
7. **2D map modal** (`Choose from the map`): top-down SVG, stage/screen at top, row letters both sides, seat numbers (cinema), section labels (theatre/arena), same colours & selection state as 3D, keyboard accessible, Esc closes.

## 6. API contract (keep identical to the reference build)

```
GET    /api/catalog?type=&q=                         → { titles:[…, next_at, from_price] }  (only titles with upcoming showtimes)
GET    /api/titles/:slug                              → { title }
GET    /api/titles/:slug/showtimes                    → { showtimes:[{id,starts_at,venue_*,price_from,price_to,total,available}] }
GET    /api/showtimes/:id                             → { showtime, title, venue{layout}, seats:[[id,section,row,number,x,y,z,yaw,class,status]], limits }
POST   /api/showtimes/:id/hold   {sessionId, seatIds} → { holdId, expiresAt, lines[], subtotal, fee, total }   | 409 { unavailable:[ids] }
DELETE /api/holds/:id?sessionId=                      → { released }
POST   /api/bookings {holdId, sessionId, name, email, phone?} → { booking, showtime, title, venue }           | 410 hold expired
GET    /api/bookings/:ref?email=                      → booking (404 unless email matches)
POST   /api/bookings/:ref/cancel {email}              → booking + refunded                                   | 409 too late / already cancelled
GET    /api/showtimes/:id/stream   (SSE or Socket.IO) → {type:'seats', seats:[[seatId, 'held'|'booked'|null]]}
GET    /api/admin/stats  (x-admin-key / admin role)   → totals, byType, recent, liveHolds
```

**Business rules (all enforced server-side, all covered by tests):**
* 1–8 seats per hold; seats must belong to the showtime's venue; showtime must not have started.
* Hold = insert `held` rows with `held_until = now + 5 min` inside **one transaction**; any conflict → 409 and nothing is held. Re-holding replaces the same session's previous hold for that showtime.
* Expired holds are swept every few seconds (and lazily on read) and broadcast as `null` (freed).
* Booking converts the hold's rows to `booked` atomically; wrong `sessionId` or expired hold → 410. **Charge the card only after the hold is verified; if payment fails, keep the hold until expiry.**
* Cancellation allowed until 2 h before start → delete rows, mark cancelled, refund, broadcast freed seats.
* Prices are **always recomputed server-side**; never trust client totals.

## 7. Realtime behaviour
Every client viewing a showtime subscribes to its channel. On `seats` events, update the 3D + 2D maps instantly. If a seat the user selected is taken by someone else, drop it from their selection and toast *"Seat E8 was just taken"*. After checkout starts, the countdown must be authoritative from `expiresAt` (server time), and expiry returns the user to seat selection.

## 8. UX / design requirements
* Dark cinematic UI, serif display type for titles, accent orange; poster art generated from each title's two-colour palette (no external images required; allow real posters via `poster_url` later).
* Booking page = 3D stage (flex) + 400 px side panel; below 900 px the stage stacks on top (≈62 vh).
* Step flow in the panel: **01 Show date → 02 Showtime → 03 Choose seats** → *Hold seats & continue* → **Your details** (timer) → *Pay*.
* WCAG AA contrast, visible focus rings, all controls reachable by keyboard, canvas has an accessible label, never rely on colour alone (map shows seat numbers; unavailable seats use a different shade *and* `not-allowed` cursor/tooltip).
* Empty/error/loading states for every screen. Toasts for transient errors.

## 9. Seed data (must run with one command: `npm run seed`)
* **4 venues**: Lumiere Grand Cinema — Hall 1, Hall 2 (cinema), Rocket Theatre, Rocket Arena (≈3,150 seats total).
* **16 titles** (all fictional): 8 movies (*The Last Light* — featured, *Midnight Protocol*, *Echoes of Tomorrow*, *The Gilded Hour*, *Neon Harbor*, *Wild Meridian*, *Paper Moons*, *Orbit Zero*), 4 events (*Aurora Nights Festival*, *Neon Pulse World Tour*, *Stand-Up Spectacular*, *Symphony Under the Stars*), 4 shows (*The Clockmaker's Daughter*, *Midsummer, Reimagined*, *Cabaret Nova*, *Swan Lake Redux*).
* **Showtimes for the next 10 days**: movies rotate through 8 slots/day (2 halls × 13:00/16:15/19:00/22:00) at £12.50/£10.50 base; theatre 14:30 & 19:30 (£30/£32 base); arena 19:30 (£35 base). Never create past showtimes; never overlap in a venue.
* **Pre-sold seats**: deterministic PRNG (mulberry32, seed 2026) marks 8–58 % of seats per showtime as booked in clusters of 1–4 adjacent seats, so maps look alive.
* Seeding is idempotent and relative to "today". Replace the demo content with the client's real catalogue via CSV/JSON import (stretch: admin UI).

## 10. Testing (required)
* **API/integration (Vitest/Jest + real Postgres in CI)** — port `server/test.js`: seed integrity · catalogue filter/search · every venue kind loads · hold pricing · cross-session conflict (409) · pre-sold seat rejected · >8 seats rejected · booking validation · wrong session rejected · confirm → ref format `RKT-[0-9A-F]{8}` · double-booking guard · lookup needs matching email · hold expiry frees seats · expired hold can't be confirmed · re-hold replaces · **50 concurrent holds on one seat → exactly one winner** · cancel/refund · admin auth · realtime event delivery.
* **E2E (Playwright)** — port the flow: home → filter/search → title → 3D click-to-select → best available → seat-map modal → hold → pay → ticket → cancel; plus theatre and arena pages and a mobile viewport. Zero console errors.
* **Visual smoke**: screenshot each venue kind's overview and fail on an empty/black canvas.
* **Load**: k6/Artillery script hammering `hold` on one showtime; p95 < 150 ms, no deadlocks.
* **Accessibility**: axe-core on all pages.

## 11. Non-functional & security
* Validate every input (zod). Rate-limit hold/booking/lookup endpoints. Escape all output. No card data ever touches our servers (Stripe Elements). Parameterised SQL only.
* `ref + email` lookup must not leak whether a ref exists (generic 404).
* Admin behind real auth in production (not the demo header key). CORS locked to the web origin. Helmet headers. Structured logs with request IDs.
* Config via env: `DATABASE_URL`, `REDIS_URL`, `STRIPE_*`, `HOLD_MS`, `FEE_RATE`, `APP_TZ`, `ADMIN_*`.
* GDPR: privacy policy, data-retention job for old bookings, delete-on-request endpoint.

## 12. Delivery phases (stop and run tests after each)
1. **Foundation** — repo, Docker Compose, schema + migrations, layout generators, seed. *Exit: `npm run seed` works; seat counts match §9.*
2. **Catalogue API + pages** — catalog, title, showtimes endpoints; Home & Title pages. *Exit: API tests green.*
3. **Booking engine** — hold/booking/cancel with transactional guarantees + sweeper + realtime. *Exit: all §6 rules covered, the 50-way race test green.*
4. **3D scene** — venue builders, instanced seats, picking, camera presets, tour, seat view. *Exit: visual smoke for all 3 kinds.*
5. **Booking UI** — side panel, best-available, 2D map, countdown, checkout, ticket page. *Exit: Playwright E2E green.*
6. **Payments & email** — Stripe Payment Intents + webhook idempotency, confirmation/cancellation emails with `.ics`.
7. **Admin & hardening** — admin stats (+CRUD), rate limits, a11y pass, perf pass on a real phone, Lighthouse ≥ 90.
8. **Ship** — CI/CD, staging + production, runbook, handover docs.

## 13. Definition of done
* A stranger can book a seat for each of a movie, an event and a show on desktop **and** phone, in under a minute each.
* Two browsers racing for the same seat: exactly one wins, the other sees it turn unavailable live.
* All tests in §10 green in CI; zero console errors; no black/empty canvas on any venue.
* README covers setup, env vars, seeding, how to add a venue layout, how to add a title/showtime, and how to deploy.

**Start with phase 1. Ask me only if something is genuinely ambiguous; otherwise make the sensible choice, note it in the README, and keep going.**


## 14. Add-on: restaurant table booking (multi-restaurant, different seating areas)
**Goal:** the same platform also sells restaurant tables. Each restaurant has a different seating area, so the layout must be *data*.
- **Model:** `restaurants(slug, name, hours_json, floor_json, mode pick|auto, slot_min, turn_min, large_from, large_turn_min, last_seating_min, max_party)`,
  `reservations(ref, restaurant_id, date, time, party, duration_min, name, email, status)`, `reservation_tables(restaurant_id, table_id, date, slot, reservation_id)` with PK on the first four columns as the double-booking guard.
- **Floor plan JSON:** `{w,h,joinDist,zones:[{id,name,color}],tables:[{id,label,zone,shape,x,y,w,h,min,max,combinable}],decor:[{kind,x,y,w,h,text}]}` in metres. Validate strictly (unique ids, bounds, 1≤min≤max≤30, ≤120 tables).
- **Rules:** sitting length by party size; last seating before close; ≥30 min lead time; cancel ≥2 h ahead; combine ≤3 adjacent combinable tables with no surplus table; reject floor-plan edits that delete tables with upcoming reservations.
- **Modes:** `pick` (guest chooses a table on the plan) and `auto` (best-fit assignment by smallest sufficient table, optional zone preference).
- **Editor:** drag-and-drop floor-plan editor with snap, keyboard nudge, inspector, zones, hours, rules and JSON import; optional background image to trace over an uploaded floor plan photo.
- **Production extras:** per-restaurant staff accounts and roles; card deposit / no-show fee (Stripe pre-auth); email/SMS confirmations and reminders; waitlist; per-date overrides (holidays, private events, blocked tables); restaurant timezone; widget/embed for the restaurant's own site; reporting (covers, utilisation, no-shows); GDPR retention for guest data.
- **Acceptance tests:** concurrency (50 parallel → 1 winner), window boundaries (frees exactly at end of sitting), combine rules, closed days, floor-plan edit safety, new-restaurant onboarding, both booking modes.
