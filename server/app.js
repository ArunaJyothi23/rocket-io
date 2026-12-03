import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, tx } from './db.js';
import { nowLocal, minutesUntil } from './time.js';
import { registerDining } from './dining.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(here, '..', 'web');
const CLIENT_DIST = path.join(here, '..', 'client', 'dist');
const DINING_ROUTE_RE = /^\/(?:dining|r\/[\w-]+|reservation\/[\w-]+|admin\/restaurant\/[\w-]+)\/?$/;
const isDiningAsset = (p) => p === '/styles.css' || p === '/logo.jpg' || p.startsWith('/js/');
export const CONFIG = {
  holdMs: Number(process.env.HOLD_MS || 5 * 60 * 1000),
  maxSeats: 8,
  feeRate: 0.05,
  cancelCutoffMin: 120,
  adminKey: process.env.ADMIN_KEY || 'rocket-admin',
};

// ---------- helpers ----------
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const bad = (m, extra) => new HttpError(400, m, extra);
const money = (n) => Math.round(n);

const clients = new Map(); // showtimeId -> Set<res>
function broadcast(showtimeId, changes) {
  if (!changes.length) return;
  const set = clients.get(showtimeId);
  if (!set) return;
  const msg = `data: ${JSON.stringify({ type: 'seats', seats: changes })}\n\n`;
  for (const res of set) res.write(msg);
}

/** Free every seat whose hold has expired and tell watchers. */
export function sweepExpired() {
  const now = Date.now();
  const rows = db.prepare("SELECT showtime_id, seat_id FROM showtime_seats WHERE status='held' AND held_until < ?").all(now);
  if (!rows.length) return 0;
  db.prepare("DELETE FROM showtime_seats WHERE status='held' AND held_until < ?").run(now);
  const by = {};
  for (const r of rows) (by[r.showtime_id] ||= []).push([r.seat_id, null]);
  for (const [sid, ch] of Object.entries(by)) broadcast(Number(sid), ch);
  return rows.length;
}

const classes = (layout) => layout.classes;
const seatPrice = (base, layout, cls) => money(base * (layout.classes[cls]?.mult ?? 1));

function getShowtime(id) {
  const st = db.prepare(`SELECT s.id, s.starts_at, s.base_price, s.title_id, s.venue_id,
      t.slug, t.type, t.title, t.tagline, t.genre, t.duration_min, t.rating, t.c1, t.c2,
      v.name AS venue_name, v.kind AS venue_kind, v.city, v.layout_json
    FROM showtimes s JOIN titles t ON t.id=s.title_id JOIN venues v ON v.id=s.venue_id WHERE s.id=?`).get(id);
  if (!st) throw new HttpError(404, 'Showtime not found');
  st.layout = JSON.parse(st.layout_json); delete st.layout_json;
  return st;
}
const seatLabel = (s) => `${s.section === 'Auditorium' ? '' : s.section + ' · '}${s.row_label}${s.number}`;

// ---------- handlers ----------
const routes = [];
const route = (method, pattern, handler) => routes.push([method, new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), handler]);

route('GET', '/api/health', () => ({ ok: true, now: nowLocal() }));

route('GET', '/api/catalog', ({ query }) => {
  const now = nowLocal();
  const where = [], args = [now];
  if (query.type && query.type !== 'all') { where.push('t.type = ?'); args.push(query.type); }
  if (query.q) { where.push('(t.title LIKE ? OR t.genre LIKE ? OR t.tagline LIKE ?)'); const q = `%${query.q}%`; args.push(q, q, q); }
  const rows = db.prepare(`SELECT t.id, t.type, t.slug, t.title, t.tagline, t.genre, t.duration_min, t.rating, t.c1, t.c2, t.featured,
      (SELECT MIN(starts_at) FROM showtimes s WHERE s.title_id=t.id AND s.starts_at > ?) AS next_at,
      (SELECT MIN(base_price) FROM showtimes s WHERE s.title_id=t.id) AS from_price
    FROM titles t ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.featured DESC, t.id`).all(...args);
  return { titles: rows.filter((r) => r.next_at) };
});

route('GET', '/api/titles/:slug', ({ params }) => {
  const t = db.prepare('SELECT * FROM titles WHERE slug=?').get(params.slug);
  if (!t) throw new HttpError(404, 'Title not found');
  return { title: t };
});

route('GET', '/api/titles/:slug/showtimes', ({ params }) => {
  sweepExpired();
  const t = db.prepare('SELECT id FROM titles WHERE slug=?').get(params.slug);
  if (!t) throw new HttpError(404, 'Title not found');
  const rows = db.prepare(`SELECT s.id, s.starts_at, s.base_price, v.id venue_id, v.name venue_name, v.kind venue_kind, v.layout_json,
      (SELECT COUNT(*) FROM seats WHERE venue_id=v.id) AS total,
      (SELECT COUNT(*) FROM showtime_seats x WHERE x.showtime_id=s.id) AS taken
    FROM showtimes s JOIN venues v ON v.id=s.venue_id WHERE s.title_id=? AND s.starts_at > ? ORDER BY s.starts_at`).all(t.id, nowLocal());
  return {
    showtimes: rows.map((r) => {
      const layout = JSON.parse(r.layout_json);
      const mults = Object.values(layout.classes).map((c) => c.mult);
      return { id: r.id, starts_at: r.starts_at, venue_id: r.venue_id, venue_name: r.venue_name, venue_kind: r.venue_kind,
        price_from: money(r.base_price * Math.min(...mults)), price_to: money(r.base_price * Math.max(...mults)),
        total: r.total, available: r.total - r.taken };
    }),
  };
});

route('GET', '/api/showtimes/:id', ({ params }) => {
  sweepExpired();
  const st = getShowtime(Number(params.id));
  const seats = db.prepare(`SELECT s.id, s.section, s.row_label, s.number, s.x, s.y, s.z, s.yaw, s.class, x.status
    FROM seats s LEFT JOIN showtime_seats x ON x.seat_id=s.id AND x.showtime_id=? WHERE s.venue_id=? ORDER BY s.id`).all(st.id, st.venue_id);
  return {
    showtime: { id: st.id, starts_at: st.starts_at, base_price: st.base_price, bookable: minutesUntil(st.starts_at) > 0 },
    title: { slug: st.slug, type: st.type, title: st.title, tagline: st.tagline, genre: st.genre, duration_min: st.duration_min, rating: st.rating, c1: st.c1, c2: st.c2 },
    venue: { id: st.venue_id, name: st.venue_name, kind: st.venue_kind, city: st.city, layout: st.layout },
    // compact tuples: [id, section, row, number, x, y, z, yaw, class, status]
    seats: seats.map((s) => [s.id, s.section, s.row_label, s.number, s.x, s.y, s.z, s.yaw, s.class, s.status]),
    limits: { maxSeats: CONFIG.maxSeats, holdMs: CONFIG.holdMs, feeRate: CONFIG.feeRate },
  };
});

function priceSeats(st, seatRows) {
  const lines = seatRows.map((s) => ({ id: s.id, label: seatLabel(s), section: s.section, row: s.row_label, number: s.number, class: s.class, price: seatPrice(st.base_price, st.layout, s.class) }));
  const subtotal = lines.reduce((a, l) => a + l.price, 0);
  const fee = money(subtotal * CONFIG.feeRate);
  return { lines, subtotal, fee, total: subtotal + fee };
}

route('POST', '/api/showtimes/:id/hold', ({ params, body }) => {
  const showtimeId = Number(params.id);
  const { sessionId } = body;
  const seatIds = [...new Set((body.seatIds || []).map(Number))];
  if (!sessionId || typeof sessionId !== 'string') throw bad('sessionId required');
  if (!seatIds.length) throw bad('Select at least one seat');
  if (seatIds.length > CONFIG.maxSeats) throw bad(`You can book at most ${CONFIG.maxSeats} seats at a time`);
  if (seatIds.some((n) => !Number.isInteger(n))) throw bad('Invalid seat ids');

  const result = tx(() => {
    sweepExpired();
    const st = getShowtime(showtimeId);
    if (minutesUntil(st.starts_at) <= 0) throw new HttpError(409, 'This showtime has already started');
    const freed = db.prepare("SELECT seat_id FROM showtime_seats WHERE showtime_id=? AND session_id=? AND status='held'").all(showtimeId, sessionId);
    db.prepare("DELETE FROM showtime_seats WHERE showtime_id=? AND session_id=? AND status='held'").run(showtimeId, sessionId);
    const q = seatIds.map(() => '?').join(',');
    const seatRows = db.prepare(`SELECT id, section, row_label, number, class FROM seats WHERE venue_id=? AND id IN (${q})`).all(st.venue_id, ...seatIds);
    if (seatRows.length !== seatIds.length) throw bad('Unknown seat for this venue');
    const taken = db.prepare(`SELECT seat_id FROM showtime_seats WHERE showtime_id=? AND seat_id IN (${q})`).all(showtimeId, ...seatIds).map((r) => r.seat_id);
    if (taken.length) throw new HttpError(409, 'Some seats were just taken', { unavailable: taken });
    const holdId = crypto.randomUUID(), heldUntil = Date.now() + CONFIG.holdMs;
    const ins = db.prepare("INSERT INTO showtime_seats (showtime_id,seat_id,status,hold_id,session_id,held_until) VALUES (?,?,'held',?,?,?)");
    for (const id of seatIds) ins.run(showtimeId, id, holdId, sessionId, heldUntil);
    return { st, holdId, heldUntil, seatRows, freed: freed.map((r) => r.seat_id).filter((id) => !seatIds.includes(id)) };
  });
  broadcast(showtimeId, [...result.freed.map((id) => [id, null]), ...seatIds.map((id) => [id, 'held'])]);
  return { holdId: result.holdId, expiresAt: result.heldUntil, ...priceSeats(result.st, result.seatRows) };
});

route('DELETE', '/api/holds/:id', ({ params, query }) => {
  const rows = db.prepare("SELECT showtime_id, seat_id FROM showtime_seats WHERE hold_id=? AND session_id=? AND status='held'").all(params.id, query.sessionId || '');
  db.prepare("DELETE FROM showtime_seats WHERE hold_id=? AND session_id=? AND status='held'").run(params.id, query.sessionId || '');
  if (rows.length) broadcast(rows[0].showtime_id, rows.map((r) => [r.seat_id, null]));
  return { released: rows.length };
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function makeRef() { return 'RKT-' + crypto.randomBytes(4).toString('hex').toUpperCase(); }

route('POST', '/api/bookings', ({ body }) => {
  const { holdId, sessionId, name, email, phone } = body;
  if (!holdId || !sessionId) throw bad('holdId and sessionId required');
  if (!name || String(name).trim().length < 2) throw bad('Please enter your name');
  if (!EMAIL.test(String(email || ''))) throw bad('Please enter a valid email');
  const out = tx(() => {
    const held = db.prepare("SELECT showtime_id, seat_id, held_until FROM showtime_seats WHERE hold_id=? AND session_id=? AND status='held'").all(holdId, sessionId);
    if (!held.length) throw new HttpError(410, 'Your seat hold has expired. Please select your seats again.');
    if (held.some((h) => h.held_until < Date.now())) { sweepExpired(); throw new HttpError(410, 'Your seat hold has expired. Please select your seats again.'); }
    const st = getShowtime(held[0].showtime_id);
    const q = held.map(() => '?').join(',');
    const seatRows = db.prepare(`SELECT id, section, row_label, number, class FROM seats WHERE id IN (${q})`).all(...held.map((h) => h.seat_id));
    const priced = priceSeats(st, seatRows);
    // --- payment hook: charge priced.total here (Stripe/Adyen). Demo build approves instantly. ---
    let ref; do { ref = makeRef(); } while (db.prepare('SELECT 1 FROM bookings WHERE ref=?').get(ref));
    const info = db.prepare('INSERT INTO bookings (ref,showtime_id,name,email,phone,subtotal,fee,total,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(ref, st.id, String(name).trim(), String(email).trim().toLowerCase(), phone ? String(phone).trim() : null, priced.subtotal, priced.fee, priced.total, new Date().toISOString());
    db.prepare("UPDATE showtime_seats SET status='booked', held_until=NULL, booking_id=?, session_id=NULL WHERE hold_id=?").run(Number(info.lastInsertRowid), holdId);
    return { ref, showtimeId: st.id, seatIds: held.map((h) => h.seat_id) };
  });
  broadcast(out.showtimeId, out.seatIds.map((id) => [id, 'booked']));
  return getBooking(out.ref);
});

function getBooking(ref, email) {
  const b = db.prepare('SELECT * FROM bookings WHERE ref=?').get(String(ref).toUpperCase());
  if (!b || (email !== undefined && b.email !== String(email).trim().toLowerCase())) throw new HttpError(404, 'Booking not found. Check your reference and email.');
  const st = getShowtime(b.showtime_id);
  const seatRows = db.prepare(`SELECT s.id, s.section, s.row_label, s.number, s.class FROM showtime_seats x JOIN seats s ON s.id=x.seat_id WHERE x.booking_id=? ORDER BY s.section, s.row_label, s.number`).all(b.id);
  const priced = priceSeats(st, seatRows);
  return {
    booking: { ref: b.ref, status: b.status, name: b.name, email: b.email, subtotal: b.subtotal, fee: b.fee, total: b.total, created_at: b.created_at,
      seats: priced.lines, cancellable: b.status === 'confirmed' && minutesUntil(st.starts_at) > CONFIG.cancelCutoffMin },
    showtime: { id: st.id, starts_at: st.starts_at },
    title: { slug: st.slug, type: st.type, title: st.title, c1: st.c1, c2: st.c2, genre: st.genre, duration_min: st.duration_min, rating: st.rating },
    venue: { name: st.venue_name, city: st.city, kind: st.venue_kind },
  };
}

route('GET', '/api/bookings/:ref', ({ params, query }) => getBooking(params.ref, query.email || ''));

route('POST', '/api/bookings/:ref/cancel', ({ params, body }) => {
  const data = getBooking(params.ref, body.email || '');
  if (data.booking.status !== 'confirmed') throw new HttpError(409, 'Booking is already cancelled');
  if (!data.booking.cancellable) throw new HttpError(409, `Bookings can only be cancelled up to ${CONFIG.cancelCutoffMin / 60} hours before the start`);
  const ids = data.booking.seats.map((s) => s.id);
  tx(() => {
    const b = db.prepare('SELECT id FROM bookings WHERE ref=?').get(data.booking.ref);
    db.prepare('DELETE FROM showtime_seats WHERE booking_id=?').run(b.id);
    db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(b.id);
  });
  broadcast(data.showtime.id, ids.map((id) => [id, null]));
  return { ...getBooking(data.booking.ref), refunded: data.booking.total };
});

route('GET', '/api/showtimes/:id/stream', ({ params, req, res }) => {
  const id = Number(params.id);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  (clients.get(id) || clients.set(id, new Set()).get(id)).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); clients.get(id)?.delete(res); });
  return Symbol.for('streaming');
});

route('GET', '/api/admin/stats', ({ req }) => {
  if (req.headers['x-admin-key'] !== CONFIG.adminKey) throw new HttpError(401, 'Unauthorized');
  const one = (sql) => db.prepare(sql).get();
  return {
    totals: one("SELECT COUNT(*) bookings, COALESCE(SUM(total),0) revenue FROM bookings WHERE status='confirmed'"),
    byType: db.prepare(`SELECT t.type, COUNT(DISTINCT b.id) bookings, COALESCE(SUM(b.total),0) revenue FROM bookings b
      JOIN showtimes s ON s.id=b.showtime_id JOIN titles t ON t.id=s.title_id WHERE b.status='confirmed' GROUP BY t.type`).all(),
    recent: db.prepare(`SELECT b.ref, b.name, b.email, b.total, b.status, b.created_at, t.title, s.starts_at FROM bookings b
      JOIN showtimes s ON s.id=b.showtime_id JOIN titles t ON t.id=s.title_id ORDER BY b.id DESC LIMIT 25`).all(),
    liveHolds: one("SELECT COUNT(*) n FROM showtime_seats WHERE status='held'").n,
  };
});

registerDining({ route, HttpError, bad, CONFIG });

// ---------- server ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function resolveSafe(root, relPath) {
  const file = path.normalize(path.join(root, relPath));
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new HttpError(403, 'Forbidden');
  return file;
}

async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 1e6) throw new HttpError(413, 'Body too large'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('Invalid JSON'); }
}

export function createApp() {
  const sweeper = setInterval(() => { try { sweepExpired(); } catch (e) { console.error(e); } }, 5000);
  sweeper.unref();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          return res.end();
        }
        for (const [method, re, handler] of routes) {
          if (method !== req.method) continue;
          const m = re.exec(url.pathname);
          if (!m) continue;
          const body = method === 'POST' || method === 'PUT' ? await readBody(req) : {};
          const out = await handler({ req, res, params: m.groups || {}, query: Object.fromEntries(url.searchParams), body });
          if (out === Symbol.for('streaming')) return;
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(out));
        }
        throw new HttpError(404, 'Not found');
      }
      // static + SPA fallback (serves built React client, plus vanilla /dining routes)
      const hasClient = fs.existsSync(path.join(CLIENT_DIST, 'index.html'));
      const useWeb = !hasClient || DINING_ROUTE_RE.test(url.pathname) || isDiningAsset(url.pathname);
      const root = useWeb ? WEB : CLIENT_DIST;
      let file = resolveSafe(root, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/js/')) throw new HttpError(404, 'Not found');
        file = path.join(root, 'index.html');
      }
      const cache = url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: status === 500 ? 'Internal error' : e.message, ...(e.extra || {}) }));
    }
  });
  server.on('close', () => clearInterval(sweeper));
  return server;
}
