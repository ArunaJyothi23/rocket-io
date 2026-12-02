// Restaurant table booking. A restaurant is DATA (floor plan + hours + rules), so onboarding a new
// restaurant with a different seating area needs no code change: draw its floor plan in the editor, save, done.
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { nowLocal } from './time.js';

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const toHHMM = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const validDate = (d) => typeof d === 'string' && DATE_RE.test(d) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
const CANCEL_CUTOFF_MIN = 120;

export function loadRestaurant(row) {
  return { ...row, hours: JSON.parse(row.hours_json), floor: JSON.parse(row.floor_json) };
}
export const duration = (r, party) => (party >= r.large_from ? r.large_turn_min : r.turn_min);
export const slotsNeeded = (r, party) => Math.ceil(duration(r, party) / r.slot_min);

export function daySlots(r, date) {
  const dow = DAYS[new Date(date + 'T12:00:00Z').getUTCDay()], out = [];
  for (const [a, b] of r.hours[dow] || []) for (let t = toMin(a); t <= toMin(b) - r.last_seating_min; t += r.slot_min) out.push(t);
  return out;
}
export function busyMap(restaurantId, date) {
  const m = new Map();
  for (const x of db.prepare('SELECT table_id, slot FROM reservation_tables WHERE restaurant_id=? AND date=?').all(restaurantId, date)) {
    if (!m.has(x.table_id)) m.set(x.table_id, new Set()); m.get(x.table_id).add(x.slot);
  }
  return m;
}
const isFree = (busy, id, s0, n) => { const s = busy.get(id); if (!s) return true; for (let i = 0; i < n; i++) if (s.has(s0 + i)) return false; return true; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const connected = (tabs, joinDist) => {
  const seen = new Set([tabs[0].id]), q = [tabs[0]];
  while (q.length) { const c = q.pop(); for (const t of tabs) if (!seen.has(t.id) && dist(c, t) <= joinDist) { seen.add(t.id); q.push(t); } }
  return seen.size === tabs.length;
};
/** A set of tables is a valid seating for `party`? Returns an error string or null. */
export function checkTables(floor, tabs, party) {
  if (tabs.length === 1) { const t = tabs[0]; return party < t.min || party > t.max ? `Table ${t.label} seats ${t.min === t.max ? t.max : t.min + '–' + t.max}` : null; }
  if (tabs.length > 3) return 'You can combine at most 3 tables';
  if (tabs.some((t) => !t.combinable)) return 'Those tables cannot be combined';
  if (!connected(tabs, floor.joinDist || 3.5)) return 'Combined tables must be next to each other';
  const sum = tabs.reduce((a, t) => a + t.max, 0);
  if (party > sum) return `Those tables seat up to ${sum}`;
  if (tabs.some((t) => sum - t.max >= party)) return 'You have selected more tables than your party needs';
  return null;
}
/** Best free table(s) for a party: smallest single table that fits, else the tightest combinable group. */
export function assign(r, busy, s0, n, party, zone) {
  const free = r.floor.tables.filter((t) => isFree(busy, t.id, s0, n) && (!zone || t.zone === zone));
  const singles = free.filter((t) => party >= t.min && party <= t.max).sort((a, b) => a.max - b.max || a.id.localeCompare(b.id));
  if (singles.length) return [singles[0].id];
  const comb = free.filter((t) => t.combinable); let best = null, bs = Infinity;
  const consider = (g) => { if (checkTables(r.floor, g, party)) return; const s = g.reduce((a, t) => a + t.max, 0) * 10 + g.length; if (s < bs) { bs = s; best = g.map((t) => t.id); } };
  for (let i = 0; i < comb.length; i++) for (let j = i + 1; j < comb.length; j++) {
    consider([comb[i], comb[j]]);
    for (let k = j + 1; k < comb.length; k++) consider([comb[i], comb[j], comb[k]]);
  }
  return best;
}

// ---------- validation of admin-supplied configuration ----------
export function validateFloor(f) {
  const err = (m) => { const e = new Error(m); e.status = 400; throw e; };
  if (!f || typeof f !== 'object') err('floor plan missing');
  const num = (v, lo, hi, what) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) err(`${what} must be a number between ${lo} and ${hi}`); return v; };
  num(f.w, 4, 200, 'Room width'); num(f.h, 4, 200, 'Room depth');
  if (!Array.isArray(f.zones) || !f.zones.length || f.zones.length > 12) err('Add between 1 and 12 zones');
  const zoneIds = new Set();
  for (const z of f.zones) { if (!z.id || !z.name || zoneIds.has(z.id)) err('Each zone needs a unique id and a name'); zoneIds.add(z.id); }
  if (!Array.isArray(f.tables) || !f.tables.length || f.tables.length > 120) err('Add between 1 and 120 tables');
  const ids = new Set();
  for (const t of f.tables) {
    if (!/^[\w-]{1,12}$/.test(t.id || '') || ids.has(t.id)) err(`Table id "${t.id}" is missing, invalid or duplicated`); ids.add(t.id);
    if (!t.label || String(t.label).length > 12) err(`Table ${t.id} needs a short label`);
    if (!zoneIds.has(t.zone)) err(`Table ${t.label} is in an unknown zone`);
    if (!['round', 'rect'].includes(t.shape)) err(`Table ${t.label} has an invalid shape`);
    num(t.x, 0, f.w, `Table ${t.label} x`); num(t.y, 0, f.h, `Table ${t.label} y`); num(t.w, 0.3, 12, `Table ${t.label} width`); num(t.h, 0.3, 12, `Table ${t.label} depth`);
    if (!Number.isInteger(t.min) || !Number.isInteger(t.max) || t.min < 1 || t.max < t.min || t.max > 30) err(`Table ${t.label}: capacity must be whole numbers with 1 ≤ min ≤ max ≤ 30`);
    t.combinable = !!t.combinable;
  }
  if (f.joinDist !== undefined) num(f.joinDist, 0.5, 20, 'Join distance');
  f.decor = Array.isArray(f.decor) ? f.decor.slice(0, 60).map((d) => ({ x: +d.x || 0, y: +d.y || 0, w: +d.w || 1, h: +d.h || 1, text: String(d.text || '').slice(0, 24), kind: ['wall', 'counter', 'area', 'door'].includes(d.kind) ? d.kind : 'area' })) : [];
  return f;
}
export function validateHours(h) {
  const err = (m) => { const e = new Error(m); e.status = 400; throw e; };
  if (!h || typeof h !== 'object') err('Opening hours missing');
  const out = {};
  for (const d of DAYS) {
    const v = h[d] || [];
    if (!Array.isArray(v) || v.length > 3) err(`${d}: up to 3 opening periods`);
    out[d] = v.map((p) => { if (!Array.isArray(p) || !TIME_RE.test(p[0]) || !TIME_RE.test(p[1]) || toMin(p[0]) >= toMin(p[1])) err(`${d}: use HH:MM times with opening before closing`); return [p[0], p[1]]; });
  }
  return out;
}

const publicInfo = (r) => ({ slug: r.slug, name: r.name, cuisine: r.cuisine, city: r.city, address: r.address, description: r.description, price_band: r.price_band, c1: r.c1, c2: r.c2, mode: r.mode, max_party: r.max_party, slot_min: r.slot_min });

export function registerDining({ route, HttpError, bad, CONFIG }) {
  const getR = (slug) => { const row = db.prepare('SELECT * FROM restaurants WHERE slug=?').get(slug); if (!row) throw new HttpError(404, 'Restaurant not found'); return loadRestaurant(row); };
  const admin = (req) => { if (req.headers['x-admin-key'] !== CONFIG.adminKey) throw new HttpError(401, 'Unauthorized'); };
  const cutoff = () => nowLocal(new Date(Date.now() + 30 * 60000)); // book at least 30 min ahead

  route('GET', '/api/restaurants', () => ({
    restaurants: db.prepare('SELECT * FROM restaurants ORDER BY id').all().map(loadRestaurant).map((r) => ({
      ...publicInfo(r), tables: r.floor.tables.length, capacity: r.floor.tables.reduce((a, t) => a + t.max, 0), zones: r.floor.zones.map((z) => z.name),
    })),
  }));

  route('GET', '/api/restaurants/:slug', ({ params }) => { const r = getR(params.slug); return { restaurant: { ...publicInfo(r), hours: r.hours, floor: r.floor, rules: { turn_min: r.turn_min, large_from: r.large_from, large_turn_min: r.large_turn_min } } }; });

  route('GET', '/api/restaurants/:slug/availability', ({ params, query }) => {
    const r = getR(params.slug), date = query.date, party = Number(query.party || 2);
    if (!validDate(date)) throw bad('date must be YYYY-MM-DD');
    if (!Number.isInteger(party) || party < 1 || party > r.max_party) throw bad(`Party size must be 1–${r.max_party}`);
    const busy = busyMap(r.id, date), n = slotsNeeded(r, party), zone = query.zone || null, min = cutoff();
    const slots = daySlots(r, date).filter((t) => `${date} ${toHHMM(t)}` > min).map((t) => ({ time: toHHMM(t), available: !!assign(r, busy, t / r.slot_min, n, party, zone) }));
    const out = { restaurant: publicInfo(r), date, party, duration_min: duration(r, party), slots };
    if (query.time) {
      if (!TIME_RE.test(query.time)) throw bad('time must be HH:MM');
      const s0 = toMin(query.time) / r.slot_min;
      out.time = query.time;
      out.tables = r.floor.tables.map((t) => ({ id: t.id, status: isFree(busy, t.id, s0, n) ? 'free' : 'taken', fits: party >= t.min && party <= t.max }));
      out.suggested = assign(r, busy, s0, n, party, zone);
    }
    return out;
  });

  const makeRef = () => 'TBL-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  route('POST', '/api/restaurants/:slug/reservations', ({ params, body }) => {
    const r = getR(params.slug);
    const { date, time, name, email, phone, notes, zone } = body, party = Number(body.party);
    if (!validDate(date)) throw bad('Choose a date');
    if (!TIME_RE.test(time || '')) throw bad('Choose a time');
    if (!Number.isInteger(party) || party < 1 || party > r.max_party) throw bad(`Party size must be 1–${r.max_party}`);
    if (!name || String(name).trim().length < 2) throw bad('Please enter your name');
    if (!EMAIL.test(String(email || ''))) throw bad('Please enter a valid email');
    if (`${date} ${time}` <= cutoff()) throw bad('That time is too soon or already past');
    if (!daySlots(r, date).includes(toMin(time))) throw bad('The restaurant is not taking bookings at that time');
    const ref = tx(() => {
      const busy = busyMap(r.id, date), n = slotsNeeded(r, party), s0 = toMin(time) / r.slot_min;
      let ids;
      if (r.mode === 'pick' && Array.isArray(body.tableIds) && body.tableIds.length) {
        ids = [...new Set(body.tableIds.map(String))];
        const tabs = ids.map((id) => r.floor.tables.find((t) => t.id === id));
        if (tabs.some((t) => !t)) throw bad('Unknown table');
        const problem = checkTables(r.floor, tabs, party); if (problem) throw bad(problem);
        if (ids.some((id) => !isFree(busy, id, s0, n))) throw new HttpError(409, 'Sorry — that table was just taken. Please choose another.');
      } else {
        ids = assign(r, busy, s0, n, party, zone || null);
        if (!ids) throw new HttpError(409, 'No table is free for that time and party size.');
      }
      let ref; do { ref = makeRef(); } while (db.prepare('SELECT 1 FROM reservations WHERE ref=?').get(ref));
      const info = db.prepare('INSERT INTO reservations (ref,restaurant_id,date,time,party,duration_min,name,email,phone,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(ref, r.id, date, time, party, duration(r, party), String(name).trim(), String(email).trim().toLowerCase(), phone ? String(phone).trim() : null, notes ? String(notes).slice(0, 300) : null, new Date().toISOString());
      const ins = db.prepare('INSERT INTO reservation_tables (restaurant_id,table_id,date,slot,reservation_id) VALUES (?,?,?,?,?)');
      for (const id of ids) for (let i = 0; i < n; i++) ins.run(r.id, id, date, s0 + i, Number(info.lastInsertRowid));
      return ref;
    });
    return getReservation(ref);
  });

  function getReservation(ref, email) {
    const x = db.prepare('SELECT * FROM reservations WHERE ref=?').get(String(ref).toUpperCase());
    if (!x || (email !== undefined && x.email !== String(email).trim().toLowerCase())) throw new HttpError(404, 'Reservation not found. Check your reference and email.');
    const r = loadRestaurant(db.prepare('SELECT * FROM restaurants WHERE id=?').get(x.restaurant_id));
    const ids = [...new Set(db.prepare('SELECT table_id FROM reservation_tables WHERE reservation_id=?').all(x.id).map((t) => t.table_id))];
    const tabs = ids.map((id) => r.floor.tables.find((t) => t.id === id)).filter(Boolean);
    const mins = (Date.parse(`${x.date}T${x.time}:00Z`) - Date.parse(nowLocal().replace(' ', 'T') + ':00Z')) / 60000;
    return {
      reservation: { ref: x.ref, status: x.status, date: x.date, time: x.time, party: x.party, duration_min: x.duration_min, name: x.name, email: x.email, phone: x.phone, notes: x.notes,
        tables: tabs.map((t) => ({ id: t.id, label: t.label, zone: r.floor.zones.find((z) => z.id === t.zone)?.name || '' })), cancellable: x.status === 'confirmed' && mins > CANCEL_CUTOFF_MIN },
      restaurant: publicInfo(r),
    };
  }
  route('GET', '/api/reservations/:ref', ({ params, query }) => getReservation(params.ref, query.email || ''));
  route('POST', '/api/reservations/:ref/cancel', ({ params, body }) => {
    const d = getReservation(params.ref, body.email || '');
    if (d.reservation.status !== 'confirmed') throw new HttpError(409, 'Reservation is already cancelled');
    if (!d.reservation.cancellable) throw new HttpError(409, `Reservations can only be cancelled up to ${CANCEL_CUTOFF_MIN / 60} hours before`);
    tx(() => {
      const x = db.prepare('SELECT id FROM reservations WHERE ref=?').get(d.reservation.ref);
      db.prepare('DELETE FROM reservation_tables WHERE reservation_id=?').run(x.id);
      db.prepare("UPDATE reservations SET status='cancelled' WHERE id=?").run(x.id);
    });
    return getReservation(d.reservation.ref);
  });

  // ---------- admin: onboard restaurants and edit floor plans ----------
  route('GET', '/api/admin/restaurants/:slug/reservations', ({ req, params, query }) => {
    admin(req); const r = getR(params.slug), date = query.date || nowLocal().slice(0, 10);
    const rows = db.prepare("SELECT * FROM reservations WHERE restaurant_id=? AND date=? ORDER BY time, id").all(r.id, date);
    const tabsOf = db.prepare('SELECT DISTINCT table_id FROM reservation_tables WHERE reservation_id=?');
    return { date, reservations: rows.map((x) => ({ ref: x.ref, time: x.time, party: x.party, name: x.name, email: x.email, phone: x.phone, notes: x.notes, status: x.status, tables: tabsOf.all(x.id).map((t) => r.floor.tables.find((q) => q.id === t.table_id)?.label || t.table_id) })) };
  });

  const futureUsage = (rid) => db.prepare(`SELECT DISTINCT rt.table_id FROM reservation_tables rt JOIN reservations x ON x.id=rt.reservation_id
    WHERE rt.restaurant_id=? AND x.status='confirmed' AND x.date >= ?`).all(rid, nowLocal().slice(0, 10)).map((t) => t.table_id);

  route('PUT', '/api/admin/restaurants/:slug', ({ req, params, body }) => {
    admin(req); const r = getR(params.slug), upd = {};
    if (body.floor) {
      const floor = validateFloor(body.floor), keep = new Set(floor.tables.map((t) => t.id));
      const blocked = futureUsage(r.id).filter((id) => !keep.has(id));
      if (blocked.length) throw new HttpError(409, `Tables ${blocked.join(', ')} have upcoming reservations and can't be removed. Cancel or move those reservations first.`, { blocked });
      upd.floor_json = JSON.stringify(floor);
    }
    if (body.hours) upd.hours_json = JSON.stringify(validateHours(body.hours));
    if (body.mode) { if (!['pick', 'auto'].includes(body.mode)) throw bad('mode must be pick or auto'); upd.mode = body.mode; }
    for (const k of ['turn_min', 'large_from', 'large_turn_min', 'last_seating_min', 'max_party']) if (body[k] !== undefined) { const v = Number(body[k]); if (!Number.isInteger(v) || v < 1 || v > 600) throw bad(`${k} is invalid`); upd[k] = v; }
    for (const k of ['name', 'cuisine', 'city', 'address', 'description', 'price_band']) if (typeof body[k] === 'string') upd[k] = body[k].slice(0, 500);
    const keys = Object.keys(upd); if (!keys.length) throw bad('Nothing to update');
    db.prepare(`UPDATE restaurants SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => upd[k]), r.id);
    return { restaurant: { ...publicInfo(getR(params.slug)), floor: getR(params.slug).floor, hours: getR(params.slug).hours } };
  });

  route('POST', '/api/admin/restaurants', ({ req, body }) => {
    admin(req);
    const name = String(body.name || '').trim(); if (name.length < 2) throw bad('Restaurant name required');
    let slug = String(body.slug || name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'restaurant';
    if (db.prepare('SELECT 1 FROM restaurants WHERE slug=?').get(slug)) throw new HttpError(409, 'A restaurant with that slug already exists');
    const floor = validateFloor(body.floor || {
      w: 12, h: 8, joinDist: 3.5, zones: [{ id: 'main', name: 'Main room', color: '#ff7a1a' }],
      tables: [1, 2, 3, 4].map((i) => ({ id: 'T' + i, label: 'T' + i, zone: 'main', shape: 'round', x: 2 + (i - 1) * 2.6, y: 4, w: 1.1, h: 1.1, min: 2, max: 4, combinable: true })), decor: [],
    });
    const hours = validateHours(body.hours || Object.fromEntries(DAYS.map((d) => [d, d === 'mon' ? [] : [['12:00', '22:00']]])));
    const info = db.prepare(`INSERT INTO restaurants (slug,name,cuisine,city,address,description,price_band,c1,c2,mode,hours_json,floor_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(slug, name, body.cuisine || '', body.city || '', body.address || '', body.description || '', body.price_band || '££', /^#[0-9a-f]{6}$/i.test(body.c1) ? body.c1 : '#ff7a1a', /^#[0-9a-f]{6}$/i.test(body.c2) ? body.c2 : '#3a1a0a', body.mode === 'auto' ? 'auto' : 'pick', JSON.stringify(hours), JSON.stringify(floor));
    return { slug, id: Number(info.lastInsertRowid) };
  });
}
