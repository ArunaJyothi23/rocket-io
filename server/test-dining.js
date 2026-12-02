// Restaurant booking tests. Run: node server/test-dining.js  (also part of npm test)
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rocket-d-')), 'test.db');
const { createApp } = await import('./app.js');
const { seed } = await import('./seed.js');
const summary = seed();
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (method, url, body, headers = {}) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
};
const ADMIN = { 'x-admin-key': 'rocket-admin' };
let passed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };
const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10); };

console.log('Dining seed:', { restaurants: summary.restaurants, reservations: summary.reservations });
await test('three restaurants with genuinely different floor plans', async () => {
  const { restaurants } = (await api('GET', '/api/restaurants')).data;
  assert.equal(restaurants.length, 3);
  assert.equal(new Set(restaurants.map((r) => r.tables)).size, 3, 'table counts differ');
  assert.equal(new Set(restaurants.map((r) => r.zones.join())).size, 3, 'zones differ');
  assert(restaurants.some((r) => r.mode === 'auto') && restaurants.some((r) => r.mode === 'pick'));
});

// ---- deterministic fixture: onboard a restaurant through the admin API with a known layout ----
const mk = (id, x, y, min, max, combinable, shape = 'round', w = 1.2, h = 1.2) => ({ id, label: id, zone: 'z', shape, x, y, w, h, min, max, combinable });
const FLOOR = { w: 20, h: 10, joinDist: 3, zones: [{ id: 'z', name: 'Room', color: '#ff7a1a' }],
  tables: [mk('A1', 3, 3, 2, 4, true), mk('A2', 5.5, 3, 2, 4, true), mk('A3', 8, 3, 2, 4, true), mk('FAR', 17, 8, 2, 4, true), mk('BIG', 10, 7, 6, 10, false, 'rect', 4, 1.2)], decor: [] };
const ALLDAYS = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [['12:00', '22:00']]]));
assert.equal((await api('POST', '/api/admin/restaurants', { name: 'Test Bistro', floor: FLOOR, hours: ALLDAYS }, ADMIN)).status, 200);
const date = day(3), time = '19:00', S = '/api/restaurants/test-bistro';
const avail = async (party = 2, t = time) => (await api('GET', `${S}/availability?date=${date}&party=${party}&time=${t}`)).data;
const book = (over = {}) => api('POST', `${S}/reservations`, { date, time, party: 2, name: 'Jane Test', email: 'jane@example.com', ...over });
const status = async (id, t = time, party = 2) => (await avail(party, t)).tables.find((x) => x.id === id).status;

await test('availability lists slots and, for a time, per-table status', async () => {
  const a = await avail();
  assert(a.slots.length > 10 && a.slots.every((s) => s.available)); assert.equal(a.tables.length, 5);
  assert(a.tables.every((t) => t.status === 'free')); assert.equal(a.tables.find((t) => t.id === 'BIG').fits, false); assert.deepEqual(a.suggested.length, 1);
});
let booked;
await test('booking a chosen table confirms and marks it taken', async () => {
  const r = await book({ tableIds: ['A1'] });
  assert.equal(r.status, 200, JSON.stringify(r.data)); booked = r.data;
  assert.match(booked.reservation.ref, /^TBL-[0-9A-F]{8}$/); assert.equal(booked.reservation.tables[0].id, 'A1');
  assert.equal(await status('A1'), 'taken'); assert.equal(await status('A2'), 'free');
});
await test('the same table cannot be booked twice for an overlapping time (409)', async () => {
  assert.equal((await book({ tableIds: ['A1'], email: 'other@example.com' })).status, 409);
  assert.equal((await book({ tableIds: ['A1'], time: '19:30', email: 'other@example.com' })).status, 409, 'starts inside the 90-min window');
});
await test('50 concurrent requests for one table → exactly one winner', async () => {
  const res = await Promise.all(Array.from({ length: 50 }, (_, i) => book({ tableIds: ['A2'], email: `r${i}@example.com`, name: 'Racer ' + i })));
  assert.equal(res.filter((r) => r.status === 200).length, 1);
  assert.equal(res.filter((r) => r.status === 409).length, 49);
});
await test('a table frees up exactly when the dining window ends', async () => {
  assert.equal(await status('A1', '20:00'), 'taken');   // 19:00 + 90min = 20:30
  assert.equal(await status('A1', '20:30'), 'free');
  assert.equal((await book({ tableIds: ['A1'], time: '20:30', email: 'later@example.com' })).status, 200);
});
await test('party size must fit the table; party limit enforced', async () => {
  assert.equal((await book({ party: 9, tableIds: ['A3'], email: 'p1@example.com' })).status, 400);
  assert.equal((await book({ party: 2, tableIds: ['BIG'], email: 'p2@example.com' })).status, 400, 'BIG needs 6+');
  assert.equal((await api('GET', `${S}/availability?date=${date}&party=99`)).status, 400);
});
await test('combining adjacent tables works; far, wasteful or non-combinable sets are rejected', async () => {
  assert.equal((await book({ party: 6, tableIds: ['A3', 'FAR'], email: 'c1@example.com', time: '13:00' })).status, 400, 'not adjacent');
  assert.equal((await book({ party: 2, tableIds: ['A3', 'A2'], email: 'c2@example.com', time: '13:00' })).status, 400, 'more tables than needed');
  assert.equal((await book({ party: 6, tableIds: ['A3', 'BIG'], email: 'c3@example.com', time: '13:00' })).status, 400, 'BIG is not combinable');
  const ok = await book({ party: 7, tableIds: ['A1', 'A2'], email: 'c4@example.com', time: '13:00' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.reservation.tables.length, 2); assert.equal(ok.data.reservation.duration_min, 120, 'large parties get the longer sitting');
  assert.equal(await status('A1', '13:00', 2), 'taken'); assert.equal(await status('A2', '13:00', 2), 'taken');
});
await test('auto mode assigns a table and honours the zone preference', async () => {
  let d, t;
  for (let i = 2; i < 12 && !t; i++) { const a = (await api('GET', `/api/restaurants/sakura-counter/availability?date=${day(i)}&party=2&zone=counter`)).data; const s = a.slots.find((x) => x.available); if (s) { d = day(i); t = s.time; } }
  const r = await api('POST', '/api/restaurants/sakura-counter/reservations', { date: d, time: t, party: 2, zone: 'counter', name: 'Auto Guest', email: 'auto@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert(r.data.reservation.tables.every((x) => x.zone === 'Sushi counter'));
});
await test('closed days have no slots; past/too-soon times are rejected', async () => {
  let monday; for (let i = 1; i < 9; i++) if (new Date(day(i) + 'T12:00:00Z').getUTCDay() === 1) monday = day(i);
  assert.equal((await api('GET', `/api/restaurants/casa-lumen/availability?date=${monday}&party=2`)).data.slots.length, 0);
  assert.equal((await book({ date: day(-1), time: '19:00' })).status, 400);
});
await test('lookup needs the right email; cancelling frees the table', async () => {
  assert.equal((await api('GET', `/api/reservations/${booked.reservation.ref}?email=wrong@example.com`)).status, 404);
  assert.equal((await api('GET', `/api/reservations/${booked.reservation.ref}?email=jane@example.com`)).status, 200);
  const c = await api('POST', `/api/reservations/${booked.reservation.ref}/cancel`, { email: 'jane@example.com' });
  assert.equal(c.status, 200); assert.equal(c.data.reservation.status, 'cancelled');
  assert.equal((await api('POST', `/api/reservations/${booked.reservation.ref}/cancel`, { email: 'jane@example.com' })).status, 409);
  assert.equal(await status('A1'), 'free');
});
await test('admin: editing the floor plan needs the key and is validated', async () => {
  const cur = (await api('GET', '/api/restaurants/casa-lumen')).data.restaurant;
  assert.equal((await api('PUT', '/api/admin/restaurants/casa-lumen', { floor: cur.floor })).status, 401);
  const bad = structuredClone(cur.floor); bad.tables[0].max = 0;
  assert.equal((await api('PUT', '/api/admin/restaurants/casa-lumen', { floor: bad }, ADMIN)).status, 400);
  const dup = structuredClone(cur.floor); dup.tables[1].id = dup.tables[0].id;
  assert.equal((await api('PUT', '/api/admin/restaurants/casa-lumen', { floor: dup }, ADMIN)).status, 400);
});
await test('admin: cannot delete a table that has upcoming reservations', async () => {
  const r = await book({ tableIds: ['A1'], email: 'keep@example.com' }); assert.equal(r.status, 200);
  const cur = (await api('GET', '/api/restaurants/test-bistro')).data.restaurant;
  const f = structuredClone(cur.floor); f.tables = f.tables.filter((t) => t.id !== 'A1');
  const res = await api('PUT', '/api/admin/restaurants/test-bistro', { floor: f }, ADMIN);
  assert.equal(res.status, 409); assert(res.data.blocked.includes('A1'));
  const ok = structuredClone(cur.floor); ok.tables = ok.tables.filter((t) => t.id !== 'FAR');   // FAR has no bookings → removable
  assert.equal((await api('PUT', '/api/admin/restaurants/test-bistro', { floor: ok }, ADMIN)).status, 200);
  assert.equal((await avail()).tables.length, 4);
});
await test('admin: onboard a brand-new restaurant with its own layout, then book it', async () => {
  const floor = { w: 10, h: 6, zones: [{ id: 'z', name: 'Garden', color: '#3ddc97' }], tables: [{ id: 'G1', label: 'G1', zone: 'z', shape: 'rect', x: 3, y: 3, w: 2, h: 1, min: 2, max: 4, combinable: false }], decor: [] };
  const hours = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, [['12:00', '20:00']]]));
  const c = await api('POST', '/api/admin/restaurants', { name: 'Tiny Garden Café', floor, hours }, ADMIN);
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.slug, 'tiny-garden-cafe');
  const a = (await api('GET', `/api/restaurants/tiny-garden-cafe/availability?date=${day(3)}&party=2`)).data;
  assert(a.slots.some((s) => s.available));
  const b = await api('POST', '/api/restaurants/tiny-garden-cafe/reservations', { date: day(3), time: '13:00', party: 2, name: 'Pat Q', email: 'pat@example.com' });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.equal((await api('POST', '/api/admin/restaurants', { name: 'Tiny Garden Café', floor, hours }, ADMIN)).status, 409);
  const list = (await api('GET', `/api/admin/restaurants/tiny-garden-cafe/reservations?date=${day(3)}`, null, ADMIN)).data;
  assert.equal(list.reservations.length, 1);
});

console.log(`\n${passed} passed${process.exitCode ? ' — with failures' : ''}`);
server.close(); setTimeout(() => process.exit(process.exitCode || 0), 100);
