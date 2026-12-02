// Seating layout generators. Coordinates are metres, right-handed, Y up.
// The focal object (screen / stage) sits at z <= 0 facing +z; the audience is at z > 0 looking toward -z.
// Seat yaw is the rotation about Y so that the seat faces the focal point (yaw 0 = looking toward -z).
const r2 = (n) => Math.round(n * 100) / 100;
const rad = (d) => (d * Math.PI) / 180;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function newBuilder() { return { seats: [], rows: [] }; }

/** Straight rows (cinema, arena floor). */
function lineBlock(b, o) {
  const { section, labels, counts, z0, rowGap, y0, rise, gap = 0.64, aisle = 0.9, toe = 0.3, cls } = o;
  labels.forEach((label, i) => {
    const n = counts[i], z = z0 + i * rowGap, y = y0 + i * rise;
    const W = (n - 1) * gap + aisle, half = Math.ceil(n / 2);
    for (let k = 0; k < n; k++) {
      const x = -W / 2 + k * gap + (k >= half ? aisle - 0 : 0) - (k >= half ? 0 : 0);
      b.seats.push({ section, row: label, number: n - k, x: r2(x), y: r2(y), z: r2(z), yaw: r2(Math.atan2(x, z) * toe), cls: cls(i) });
    }
    b.rows.push({ kind: 'line', section, row: label, x0: r2(-W / 2 - 0.5), x1: r2(W / 2 + 0.5), z: r2(z), depth: rowGap, y: r2(y) });
  });
}

/** Curved rows around a centre point (theatre, arena bowls). Angles in degrees from +z toward +x. */
function arcBlock(b, o) {
  const { section, labels, r0, rGap, a0, a1, y0, rise, gap = 0.58, aisle = 0, cx = 0, cz = 0, cls } = o;
  labels.forEach((label, i) => {
    const r = r0 + i * rGap, y = y0 + i * rise;
    const step = gap / r, span = rad(a1 - a0) - (aisle ? aisle / r : 0);
    const n = Math.max(1, Math.floor(span / step) + 1);
    const total = (n - 1) * step + (aisle ? aisle / r : 0);
    const mid = rad((a0 + a1) / 2), half = Math.ceil(n / 2);
    const th = [];
    for (let k = 0; k < n; k++) th.push(mid - total / 2 + k * step + (aisle && k >= half ? aisle / r : 0));
    th.forEach((t, k) => {
      b.seats.push({ section, row: label, number: n - k, x: r2(cx + r * Math.sin(t)), y: r2(y), z: r2(cz + r * Math.cos(t)), yaw: r2(t), cls: cls(i) });
    });
    b.rows.push({ kind: 'arc', section, row: label, cx, cz, r: r2(r), a0: r2(th[0] - step / 2), a1: r2(th[n - 1] + step / 2), depth: rGap, y: r2(y) });
  });
}

const rowsOf = (n, from = 0) => Array.from({ length: n }, (_, i) => LETTERS[from + i]);

export function cinemaLayout(hall) {
  const b = newBuilder();
  const labels = rowsOf(10);
  lineBlock(b, {
    section: 'Auditorium', labels, counts: [10, 11, 12, 12, 13, 13, 14, 14, 15, 15],
    z0: 5.5, rowGap: 1.2, y0: 0.15, rise: 0.36, aisle: 1.0,
    cls: (i) => (i < 3 ? 'Front' : i < 8 ? 'Prime' : 'Recliner'),
  });
  const zBack = 5.5 + 9 * 1.2;
  return {
    seats: b.seats,
    layout: {
      kind: 'cinema', hall,
      classes: {
        Front: { mult: 0.85, color: '#c93a52' },
        Prime: { mult: 1.15, color: '#ff3d63' },
        Recliner: { mult: 1.5, color: '#a46bff' },
      },
      focal: { type: 'screen', x: 0, y: 4.7, z: -0.55, w: 15, h: 6.3 },
      room: { w: 24, zFront: -1.4, zBack: zBack + 3, h: 11 },
      rows: b.rows,
      camera: {
        overview: { eye: [-4.5, 9.4, zBack + 2.6], look: [0, 2.4, 5] },
        tour: [
          { eye: [9, 5.5, 10], look: [0, 3.5, 0] },
          { eye: [0, 3.2, 3.2], look: [0, 4.6, -1] },
          { eye: [-8.5, 2.6, 4.5], look: [3, 3.2, 12] },
          { eye: [-4.5, 9.4, zBack + 2.6], look: [0, 2.4, 5] },
        ],
      },
    },
  };
}

export function theatreLayout() {
  const b = newBuilder();
  arcBlock(b, { section: 'Stalls', labels: rowsOf(12), r0: 6.8, rGap: 1.0, a0: -42, a1: 42, y0: 0, rise: 0.14, aisle: 1.0, gap: 0.56, cls: (i) => (i < 6 ? 'Premium Stalls' : 'Stalls') });
  arcBlock(b, { section: 'Circle', labels: rowsOf(5), r0: 19.5, rGap: 1.05, a0: -38, a1: 38, y0: 3.6, rise: 0.55, aisle: 1.0, gap: 0.56, cls: () => 'Circle' });
  arcBlock(b, { section: 'Balcony', labels: rowsOf(4), r0: 26.5, rGap: 1.05, a0: -34, a1: 34, y0: 7.2, rise: 0.65, aisle: 1.0, gap: 0.56, cls: () => 'Balcony' });
  return {
    seats: b.seats,
    layout: {
      kind: 'theatre',
      classes: {
        'Premium Stalls': { mult: 1.5, color: '#ef3b4a' },
        Stalls: { mult: 1.15, color: '#ff7b54' },
        Circle: { mult: 1.0, color: '#8a63ff' },
        Balcony: { mult: 0.65, color: '#2ec4b6' },
      },
      focal: { type: 'stage', x: 0, y: 5, z: -9, w: 18, h: 9, depth: 9, height: 1.1 },
      room: { w: 0 },
      rows: b.rows,
      camera: {
        overview: { eye: [0, 22, 40], look: [0, 2, 3] },
        tour: [
          { eye: [-14, 6, 14], look: [0, 3, -4] },
          { eye: [0, 3.2, 5], look: [0, 3.2, -9] },
          { eye: [15, 9, 22], look: [0, 3, 0] },
          { eye: [0, 22, 40], look: [0, 2, 3] },
        ],
      },
    },
  };
}

export function arenaLayout() {
  const b = newBuilder();
  lineBlock(b, { section: 'Floor', labels: rowsOf(12), counts: Array(12).fill(26), z0: 7, rowGap: 0.95, y0: 0, rise: 0.0, aisle: 1.4, gap: 0.62, toe: 0.2, cls: () => 'VIP Floor' });
  arcBlock(b, { section: 'Lower Centre', labels: rowsOf(7), r0: 22, rGap: 1.0, a0: -24, a1: 24, y0: 1.0, rise: 0.5, aisle: 1.0, gap: 0.6, cls: () => 'Lower Centre' });
  arcBlock(b, { section: 'Lower Left', labels: rowsOf(7), r0: 22, rGap: 1.0, a0: -78, a1: -26, y0: 1.0, rise: 0.5, gap: 0.6, cls: () => 'Lower Side' });
  arcBlock(b, { section: 'Lower Right', labels: rowsOf(7), r0: 22, rGap: 1.0, a0: 26, a1: 78, y0: 1.0, rise: 0.5, gap: 0.6, cls: () => 'Lower Side' });
  arcBlock(b, { section: 'Upper Ring', labels: rowsOf(6), r0: 33, rGap: 1.05, a0: -80, a1: 80, y0: 6.0, rise: 0.75, aisle: 1.2, gap: 0.62, cls: () => 'Upper' });
  return {
    seats: b.seats,
    layout: {
      kind: 'arena',
      classes: {
        'VIP Floor': { mult: 1.8, color: '#ff2e93' },
        'Lower Centre': { mult: 1.4, color: '#ff7a18' },
        'Lower Side': { mult: 1.1, color: '#ffc300' },
        Upper: { mult: 0.8, color: '#3ec1d3' },
      },
      focal: { type: 'stage', x: 0, y: 8, z: -10.5, w: 30, h: 12, depth: 10, height: 1.6, width: 26 },
      room: { w: 0 },
      rows: b.rows,
      camera: {
        overview: { eye: [0, 17, 48], look: [0, 2.5, 2] },
        tour: [
          { eye: [24, 13, 28], look: [0, 3, -4] },
          { eye: [0, 3, 12], look: [0, 4, -10] },
          { eye: [-26, 12, 12], look: [0, 3, 0] },
          { eye: [0, 17, 48], look: [0, 2.5, 2] },
        ],
      },
    },
  };
}
