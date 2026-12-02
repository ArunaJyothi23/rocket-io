// Demo restaurants. Three deliberately different seating areas to show the floor plan is just data.
import { db, tx } from './db.js';
import { nowLocal } from './time.js';
import { loadRestaurant, busyMap, assign, slotsNeeded, duration, daySlots, toHHMM } from './dining.js';

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const T = (id, zone, shape, x, y, w, h, min, max, combinable = false) => ({ id, label: id, zone, shape, x: +x.toFixed(2), y: +y.toFixed(2), w, h, min, max, combinable });
const row = (prefix, n, f) => Array.from({ length: n }, (_, i) => f(i, prefix + (i + 1)));

// 1) Steakhouse: main room + bar stools + booths + a private dining room. Guest picks the table.
const emberFloor = {
  w: 30, h: 16, joinDist: 3.6,
  zones: [{ id: 'main', name: 'Main dining', color: '#ff7a1a' }, { id: 'booth', name: 'Booths', color: '#2de2e6' }, { id: 'bar', name: 'Bar', color: '#f5c542' }, { id: 'private', name: 'Private room', color: '#9d6bff' }],
  tables: [
    ...[0, 1].flatMap((r) => row(r ? 'B' : 'A', 4, (i, id) => T(id, 'main', 'rect', 3 + i * 3.2, 3 + r * 3.2, 1.4, 0.9, 1, 2, true))),
    ...[0, 1].flatMap((r) => row(r ? 'F' : 'E', 3, (i, id) => T(id, 'main', 'rect', 15.5 + i * 2.9, 3 + r * 3.4, 1.9, 1.1, 2, 4, true))),
    ...row('K', 4, (i, id) => T(id, 'booth', 'rect', 3 + i * 3.5, 12, 2.4, 1.2, 3, 6)),
    ...row('S', 8, (i, id) => T(id, 'bar', 'round', 15 + i * 1.2, 12.3, 0.6, 0.6, 1, 1, true)),
    T('P1', 'private', 'rect', 26.6, 7.5, 4.2, 1.3, 6, 12),
  ],
  decor: [{ kind: 'counter', x: 14.2, y: 13.4, w: 10.4, h: 0.9, text: 'Bar' }, { kind: 'wall', x: 24.4, y: 1, w: 0.15, h: 12, text: '' }, { kind: 'area', x: 24.6, y: 1, w: 5, h: 12, text: 'Private room' }, { kind: 'door', x: 10, y: 15.7, w: 2, h: 0.3, text: 'Entrance' }],
};
// 2) Italian: indoor + window tables + family table + a terrace. Guest picks the table.
const casaFloor = {
  w: 24, h: 15, joinDist: 3.4,
  zones: [{ id: 'window', name: 'Window', color: '#2de2e6' }, { id: 'indoor', name: 'Indoor', color: '#ff7a1a' }, { id: 'terrace', name: 'Terrace', color: '#3ddc97' }],
  tables: [
    ...row('W', 4, (i, id) => T(id, 'window', 'rect', 3 + i * 3, 1.8, 1.6, 1, 2, 2, true)),
    ...[0, 1].flatMap((r) => row(r ? 'R' : 'Q', 3, (i, id) => T(id, 'indoor', 'round', 3.2 + i * 3.4, 5.2 + r * 3.2, 1.3, 1.3, 2, 4, true))),
    T('L1', 'indoor', 'rect', 6.2, 12.2, 4, 1.2, 5, 10),
    ...[0, 1].flatMap((r) => row(r ? 'U' : 'T', 4, (i, id) => T(id, 'terrace', 'round', 15 + i * 2.3, 3.5 + r * 2.8, 1.1, 1.1, 2, 2, true))),
    T('V1', 'terrace', 'rect', 16, 11, 2.6, 1.3, 4, 6), T('V2', 'terrace', 'rect', 20.2, 11, 2.6, 1.3, 4, 6),
  ],
  decor: [{ kind: 'wall', x: 13, y: 0, w: 0.15, h: 15, text: '' }, { kind: 'area', x: 13.2, y: 0.3, w: 10.5, h: 14.4, text: 'Terrace' }, { kind: 'area', x: 0.3, y: 0, w: 12.4, h: 0.5, text: 'Windows' }, { kind: 'door', x: 12.9, y: 7, w: 0.3, h: 1.6, text: 'Door' }],
};
// 3) Sushi bar: a counter with single seats + tatami tables. System assigns seats (mode: auto).
const sakuraFloor = {
  w: 16, h: 11.5, joinDist: 3,
  zones: [{ id: 'counter', name: 'Sushi counter', color: '#ff2e93' }, { id: 'tatami', name: 'Tatami', color: '#ffb347' }],
  tables: [
    ...row('C', 10, (i, id) => T(id, 'counter', 'round', 2.6 + i * 1.2, 3, 0.6, 0.6, 1, 1, true)),
    ...row('K', 4, (i, id) => T(id, 'tatami', 'rect', 3 + i * 3.6, 7, 2, 1.4, 2, 4, true)),
    T('K5', 'tatami', 'rect', 4.8, 10, 2.8, 1.4, 4, 6), T('K6', 'tatami', 'rect', 9.6, 10, 2.8, 1.4, 4, 6),
  ],
  decor: [{ kind: 'counter', x: 1.6, y: 1, w: 13, h: 1.2, text: 'Sushi counter' }, { kind: 'door', x: 7, y: 11.2, w: 2, h: 0.3, text: 'Entrance' }],
};
const hours = (o) => Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [d, o[d] || []]));
const DINNER = [['17:30', '22:30']], LUNCH = [['12:00', '15:30']];
const RESTAURANTS = [
  ['ember-and-oak', 'Ember & Oak', 'Steakhouse · Grill', 'London', '14 Cinder Row', 'Dry-aged cuts, open-fire cooking and a long oak bar. Choose a booth, a main-room table or the private room.', '£££', '#ff7a1a', '#3a1208', 'pick',
    hours({ tue: DINNER, wed: DINNER, thu: DINNER, fri: DINNER, sat: [...LUNCH, ...DINNER], sun: [['12:00', '20:30']] }), emberFloor],
  ['casa-lumen', 'Casa Lumen', 'Italian · Trattoria', 'London', '3 Lantern Yard', 'Hand-rolled pasta, wood-fired pizza and a vine-covered terrace. Pick your table inside or outside.', '££', '#3ddc97', '#0a2a1e', 'pick',
    hours({ tue: [...LUNCH, ...DINNER], wed: [...LUNCH, ...DINNER], thu: [...LUNCH, ...DINNER], fri: [...LUNCH, ...DINNER], sat: [...LUNCH, ...DINNER], sun: [['12:00', '21:00']] }), casaFloor],
  ['sakura-counter', 'Sakura Counter', 'Japanese · Omakase & Sushi', 'London', '8 Paper Lane', 'Eight-seat-style sushi counter plus tatami tables. Tell us where you would like to sit and we will place you.', '£££', '#ff2e93', '#2a0a2a', 'auto',
    hours({ wed: [['18:00', '22:00']], thu: [['12:00', '14:30'], ['18:00', '22:00']], fri: [['12:00', '14:30'], ['18:00', '22:30']], sat: [['12:00', '14:30'], ['18:00', '22:30']], sun: [['12:00', '14:30'], ['18:00', '21:30']] }), sakuraFloor],
];
const NAMES = ['Alex Morgan', 'Sam Patel', 'Jo Bennett', 'Riley Chen', 'Taylor Osei', 'Jamie Walsh', 'Casey Novak', 'Robin Ahmed'];

export function seedRestaurants({ force = true } = {}) {
  tx(() => {
    if (force) db.exec('DELETE FROM reservation_tables; DELETE FROM reservations; DELETE FROM restaurants;');
    const ins = db.prepare(`INSERT INTO restaurants (slug,name,cuisine,city,address,description,price_band,c1,c2,mode,hours_json,floor_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const [slug, name, cuisine, city, address, desc, band, c1, c2, mode, hrs, floor] of RESTAURANTS) ins.run(slug, name, cuisine, city, address, desc, band, c1, c2, mode, JSON.stringify(hrs), JSON.stringify(floor));
    // pre-fill some tables so availability looks realistic (deterministic)
    const rand = rng(77), today = nowLocal().slice(0, 10), now = nowLocal();
    const insRes = db.prepare('INSERT INTO reservations (ref,restaurant_id,date,time,party,duration_min,name,email,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const insT = db.prepare('INSERT INTO reservation_tables (restaurant_id,table_id,date,slot,reservation_id) VALUES (?,?,?,?,?)');
    let k = 0;
    for (const row of db.prepare('SELECT * FROM restaurants').all()) {
      const r = loadRestaurant(row);
      for (let d = 0; d < 12; d++) {
        const dt = new Date(today + 'T12:00:00Z'); dt.setUTCDate(dt.getUTCDate() + d); const date = dt.toISOString().slice(0, 10);
        const busy = busyMap(r.id, date), fill = 0.15 + rand() * 0.6;
        for (const t of daySlots(r, date)) {
          if (`${date} ${toHHMM(t)}` <= now) continue;
          const tries = Math.round(r.floor.tables.length * fill * 0.2);
          for (let i = 0; i < tries; i++) {
            const party = [1, 2, 2, 2, 3, 4, 4, 5, 6][Math.floor(rand() * 9)], n = slotsNeeded(r, party), s0 = t / r.slot_min, ids = assign(r, busy, s0, n, party);
            if (!ids) continue;
            const ref = 'TBL-' + (0xA0000000 + k++).toString(16).toUpperCase();
            const info = insRes.run(ref, r.id, date, toHHMM(t), party, duration(r, party), NAMES[k % NAMES.length], `guest${k}@example.com`, null, new Date().toISOString());
            for (const id of ids) for (let j = 0; j < n; j++) { insT.run(r.id, id, date, s0 + j, Number(info.lastInsertRowid)); if (!busy.has(id)) busy.set(id, new Set()); busy.get(id).add(s0 + j); }
          }
        }
      }
    }
  });
  const c = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  return { restaurants: c('restaurants'), reservations: c('reservations') };
}
