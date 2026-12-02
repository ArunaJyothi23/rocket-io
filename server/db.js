import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DB_FILE = process.env.DB_FILE || path.join(here, '..', 'data', 'rocket.db');
if (DB_FILE !== ':memory:') fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS venues (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('cinema','theatre','arena')),
  city TEXT NOT NULL, layout_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seats (
  id INTEGER PRIMARY KEY, venue_id INTEGER NOT NULL REFERENCES venues(id),
  section TEXT NOT NULL, row_label TEXT NOT NULL, number INTEGER NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, yaw REAL NOT NULL, class TEXT NOT NULL,
  UNIQUE (venue_id, section, row_label, number)
);
CREATE INDEX IF NOT EXISTS seats_venue ON seats(venue_id);
CREATE TABLE IF NOT EXISTS titles (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('movie','event','show')),
  slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, tagline TEXT, description TEXT,
  genre TEXT, duration_min INTEGER, rating TEXT, credits TEXT,
  c1 TEXT NOT NULL, c2 TEXT NOT NULL, featured INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS showtimes (
  id INTEGER PRIMARY KEY, title_id INTEGER NOT NULL REFERENCES titles(id),
  venue_id INTEGER NOT NULL REFERENCES venues(id),
  starts_at TEXT NOT NULL,           -- venue-local 'YYYY-MM-DD HH:MM'
  base_price INTEGER NOT NULL,       -- pence/cents, multiplied by seat class
  UNIQUE (venue_id, starts_at)
);
CREATE INDEX IF NOT EXISTS showtimes_title ON showtimes(title_id, starts_at);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, showtime_id INTEGER NOT NULL REFERENCES showtimes(id),
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT,
  subtotal INTEGER NOT NULL, fee INTEGER NOT NULL, total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_email ON bookings(email);
-- one row per seat that is NOT free for a showtime (held or booked). The PK is the double-booking guard.
CREATE TABLE IF NOT EXISTS showtime_seats (
  showtime_id INTEGER NOT NULL REFERENCES showtimes(id), seat_id INTEGER NOT NULL REFERENCES seats(id),
  status TEXT NOT NULL CHECK (status IN ('held','booked')),
  hold_id TEXT, session_id TEXT, held_until INTEGER, booking_id INTEGER REFERENCES bookings(id),
  PRIMARY KEY (showtime_id, seat_id)
);
CREATE INDEX IF NOT EXISTS ss_hold ON showtime_seats(hold_id);
CREATE INDEX IF NOT EXISTS ss_booking ON showtime_seats(booking_id);

-- ---------- restaurant table booking ----------
-- Each restaurant is DATA: its own floor plan (rooms, zones, table shapes/positions/capacities), opening hours and rules.
CREATE TABLE IF NOT EXISTS restaurants (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, cuisine TEXT, city TEXT, address TEXT,
  description TEXT, price_band TEXT, c1 TEXT NOT NULL, c2 TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'pick' CHECK (mode IN ('pick','auto')),   -- pick = guest chooses a table, auto = system assigns
  hours_json TEXT NOT NULL,        -- {"mon":[["12:00","15:00"],["17:30","22:30"]], ...}  empty/missing = closed
  floor_json TEXT NOT NULL,        -- {w,h,zones:[],tables:[],decor:[],joinDist}
  slot_min INTEGER NOT NULL DEFAULT 30, turn_min INTEGER NOT NULL DEFAULT 90,
  large_from INTEGER NOT NULL DEFAULT 6, large_turn_min INTEGER NOT NULL DEFAULT 120,
  last_seating_min INTEGER NOT NULL DEFAULT 60, max_party INTEGER NOT NULL DEFAULT 12
);
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  date TEXT NOT NULL, time TEXT NOT NULL, party INTEGER NOT NULL, duration_min INTEGER NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS res_email ON reservations(email);
CREATE INDEX IF NOT EXISTS res_day ON reservations(restaurant_id, date);
-- one row per (table, time-slot) that is occupied. The PK is the double-booking guard, same idea as showtime_seats.
CREATE TABLE IF NOT EXISTS reservation_tables (
  restaurant_id INTEGER NOT NULL, table_id TEXT NOT NULL, date TEXT NOT NULL, slot INTEGER NOT NULL,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  PRIMARY KEY (restaurant_id, table_id, date, slot)
);
CREATE INDEX IF NOT EXISTS rt_res ON reservation_tables(reservation_id);
`;
db.exec(SCHEMA);

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
