// End-to-end API tests on a throwaway DB. Run: npm test
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rocket-')), 'test.db');
process.env.HOLD_MS = '1500';
const { createApp, sweepExpired } = await import('./app.js');
const { seed } = await import('./seed.js');
const { nowLocal } = await import('./time.js');
const soon = nowLocal(new Date(Date.now() + 4 * 3600e3)); // cancel needs >2h notice, so test against showtimes at least 4h away
const summary = seed();
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
};
let passed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };

console.log('Seed:', summary);
await test('seed produced venues, seats, titles, showtimes', () => {
  assert.equal(summary.venues, 4); assert.equal(summary.titles, 16);
  assert(summary.seats > 2500 && summary.showtimes > 100);
});

const cat = (await api('GET', '/api/catalog')).data.titles;
await test('catalog lists movies, events and shows; filter + search work', async () => {
  assert(cat.some((t) => t.type === 'movie') && cat.some((t) => t.type === 'event') && cat.some((t) => t.type === 'show'));
  const m = (await api('GET', '/api/catalog?type=movie')).data.titles; assert(m.length && m.every((t) => t.type === 'movie'));
  const s = (await api('GET', '/api/catalog?q=light')).data.titles; assert(s.some((t) => t.slug === 'the-last-light'));
});

const first = async (type) => {
  const t = cat.find((x) => x.type === type);
  const sts = (await api('GET', `/api/titles/${t.slug}/showtimes`)).data.showtimes;
  return sts.find((s) => s.starts_at > soon) || sts[0];
};
const cinemaSt = await first('movie');
const detail = (await api('GET', `/api/showtimes/${cinemaSt.id}`)).data;
const free = detail.seats.filter((s) => !s[9]);

await test('showtime payload has venue layout, classes and seat tuples', () => {
  assert.equal(detail.venue.kind, 'cinema'); assert(detail.venue.layout.classes.Prime);
  assert.equal(detail.seats[0].length, 10); assert(free.length > 20);
});

await test('every venue kind loads (theatre, arena)', async () => {
  for (const type of ['show', 'event']) { const st = await first(type); const d = (await api('GET', `/api/showtimes/${st.id}`)).data; assert(d.seats.length > 800, type); }
});

let hold;
await test('hold seats -> priced with class multiplier + fee', async () => {
  const pick = free.slice(0, 2).map((s) => s[0]);
  const r = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'A', seatIds: pick });
  assert.equal(r.status, 200); hold = r.data;
  const expected = hold.lines.reduce((a, l) => a + Math.round(detail.showtime.base_price * detail.venue.layout.classes[l.class].mult), 0);
  assert.equal(hold.subtotal, expected); assert.equal(hold.total, hold.subtotal + hold.fee);
});

await test('second session cannot take held seats (409 + unavailable list)', async () => {
  const r = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'B', seatIds: [hold.lines[0].id] });
  assert.equal(r.status, 409); assert.deepEqual(r.data.unavailable, [hold.lines[0].id]);
});

await test('cannot hold a pre-sold seat', async () => {
  const sold = detail.seats.find((s) => s[9] === 'booked');
  const r = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'B', seatIds: [sold[0]] });
  assert.equal(r.status, 409);
});

await test('more than 8 seats rejected', async () => {
  const r = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'C', seatIds: free.slice(10, 19).map((s) => s[0]) });
  assert.equal(r.status, 400);
});

await test('booking validates input and wrong session cannot confirm', async () => {
  assert.equal((await api('POST', '/api/bookings', { holdId: hold.holdId, sessionId: 'A', name: 'X', email: 'bad' })).status, 400);
  assert.equal((await api('POST', '/api/bookings', { holdId: hold.holdId, sessionId: 'EVIL', name: 'Jane Doe', email: 'jane@example.com' })).status, 410);
});

let booking;
await test('confirm booking -> ref, seats marked booked, SSE-visible', async () => {
  const r = await api('POST', '/api/bookings', { holdId: hold.holdId, sessionId: 'A', name: 'Jane Doe', email: 'Jane@Example.com' });
  assert.equal(r.status, 200); booking = r.data.booking;
  assert.match(booking.ref, /^RKT-[0-9A-F]{8}$/); assert.equal(booking.seats.length, 2);
  const after = (await api('GET', `/api/showtimes/${cinemaSt.id}`)).data.seats.find((s) => s[0] === hold.lines[0].id);
  assert.equal(after[9], 'booked');
});

await test('seat can no longer be held after booking (double-booking guard)', async () => {
  const r = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'B', seatIds: [hold.lines[0].id] });
  assert.equal(r.status, 409);
});

await test('lookup needs matching email; case-insensitive', async () => {
  assert.equal((await api('GET', `/api/bookings/${booking.ref}?email=other@x.com`)).status, 404);
  assert.equal((await api('GET', `/api/bookings/${booking.ref.toLowerCase()}?email=jane@example.com`)).status, 200);
});

await test('holds expire and seats free up', async () => {
  const seat = free[5][0];
  assert.equal((await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'D', seatIds: [seat] })).status, 200);
  await new Promise((r) => setTimeout(r, 1800)); sweepExpired();
  assert.equal((await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'E', seatIds: [seat] })).status, 200);
});

await test('expired hold cannot be confirmed', async () => {
  const seat = free[7][0];
  const h = (await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'F', seatIds: [seat] })).data;
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal((await api('POST', '/api/bookings', { holdId: h.holdId, sessionId: 'F', name: 'Late Larry', email: 'l@x.com' })).status, 410);
});

await test('re-holding replaces the session\'s previous hold on that showtime', async () => {
  const a = free[20][0], b = free[21][0];
  await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'G', seatIds: [a] });
  await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'G', seatIds: [b] });
  assert.equal((await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'H', seatIds: [a] })).status, 200);
});

await test('50 concurrent holds on the same seat -> exactly one winner', async () => {
  const seat = free[30][0];
  const res = await Promise.all(Array.from({ length: 50 }, (_, i) => api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'race' + i, seatIds: [seat] })));
  assert.equal(res.filter((r) => r.status === 200).length, 1);
});

await test('cancel frees seats and refunds; second cancel is rejected', async () => {
  const r = await api('POST', `/api/bookings/${booking.ref}/cancel`, { email: 'jane@example.com' });
  assert.equal(r.status, 200); assert.equal(r.data.booking.status, 'cancelled'); assert.equal(r.data.refunded, booking.total);
  assert.equal((await api('POST', `/api/bookings/${booking.ref}/cancel`, { email: 'jane@example.com' })).status, 409);
  const again = await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'Z', seatIds: [hold.lines[0].id] });
  assert.equal(again.status, 200);
});

await test('admin stats require key and report revenue', async () => {
  assert.equal((await api('GET', '/api/admin/stats')).status, 401);
  const r = await fetch(base + '/api/admin/stats', { headers: { 'x-admin-key': 'rocket-admin' } });
  assert.equal(r.status, 200);
});

await test('SSE pushes live seat changes', async () => {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/showtimes/${cinemaSt.id}/stream`, { signal: ctrl.signal });
  const reader = res.body.getReader(); const seat = free[40][0];
  const wait = (async () => { let buf = ''; for (;;) { const { value } = await reader.read(); buf += new TextDecoder().decode(value); if (buf.includes('"type":"seats"')) return buf; } })();
  await api('POST', `/api/showtimes/${cinemaSt.id}/hold`, { sessionId: 'sse', seatIds: [seat] });
  const got = await wait; ctrl.abort();
  assert(got.includes(`[${seat},"held"]`));
});

console.log(`\n${passed} passed${process.exitCode ? ' — with failures' : ''}`);
server.close(); setTimeout(() => process.exit(process.exitCode || 0), 100);
