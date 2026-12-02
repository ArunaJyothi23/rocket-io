// Builds the 3D auditorium (cinema / theatre / arena) from the venue layout + seat list.
import { Engine, hex } from './engine.js';

const STATE = { booked: hex('#2b2e38'), held: hex('#9a6a1c'), selected: hex('#37ffa0') };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Poster-style artwork on a canvas (screen content / stage backdrop). */
export function drawBanner(canvas, { title, tagline, c1, c2, time, kind }) {
  const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
  const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, c2); g.addColorStop(1, '#05050a'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const r = ctx.createRadialGradient(w * 0.74, h * 0.45, 0, w * 0.74, h * 0.45, h * 0.75); r.addColorStop(0, c1); r.addColorStop(0.35, c1 + '88'); r.addColorStop(1, 'transparent');
  ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#05050acc'; ctx.beginPath(); ctx.arc(w * 0.74, h * 0.45, h * 0.2, 0, 7); ctx.fill(); // eclipse disc
  ctx.strokeStyle = c1; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(w * 0.74, h * 0.45, h * 0.2, 0, 7); ctx.stroke();
  ctx.fillStyle = '#ffffffcc'; ctx.font = `600 ${h * 0.045}px system-ui, sans-serif`; ctx.textBaseline = 'alphabetic';
  ctx.fillText(kind === 'screen' ? 'LUMIERE  /  CINEMA' : 'ROCKET.IO  /  LIVE', w * 0.06, h * 0.2);
  ctx.fillStyle = '#fff'; let size = h * 0.17; ctx.font = `800 ${size}px Georgia, 'Times New Roman', serif`;
  const words = title.toUpperCase().split(' '), lines = []; let cur = '';
  for (const wd of words) { if (ctx.measureText((cur + ' ' + wd).trim()).width > w * 0.55 && cur) { lines.push(cur); cur = wd; } else cur = (cur + ' ' + wd).trim(); }
  lines.push(cur);
  if (lines.length > 3) { size *= 0.75; ctx.font = `800 ${size}px Georgia, serif`; }
  lines.forEach((l, i) => ctx.fillText(l, w * 0.06, h * 0.45 + i * size * 1.05));
  ctx.fillStyle = '#ffffffb0'; ctx.font = `italic ${h * 0.05}px Georgia, serif`; ctx.fillText(tagline || '', w * 0.06, h * 0.45 + lines.length * size * 1.05 + h * 0.04);
  ctx.fillStyle = c1; ctx.font = `700 ${h * 0.055}px system-ui, sans-serif`; ctx.fillText(time ? `NOW BOOKING · ${time}` : 'NOW BOOKING', w * 0.06, h * 0.92);
}

function clockCanvas(time) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#0b0b10'; x.beginPath(); x.arc(128, 128, 120, 0, 7); x.fill();
  x.strokeStyle = '#f2c46d'; x.lineWidth = 8; x.beginPath(); x.arc(128, 128, 116, 0, 7); x.stroke();
  x.fillStyle = '#fff'; x.font = '700 58px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(time, 128, 132);
  return c;
}

export class Auditorium {
  constructor(canvas, data, { onHover, onSeatClick } = {}) {
    this.data = data; this.onHover = onHover; this.onSeatClick = onSeatClick;
    this.engine = new Engine(canvas);
    const { venue, title, showtime, seats } = data, L = venue.layout, e = this.engine;
    this.layout = L; this.seats = seats.map((s) => ({ id: s[0], section: s[1], row: s[2], number: s[3], x: s[4], y: s[5], z: s[6], yaw: s[7], cls: s[8], status: s[9] || null }));
    this.index = new Map(this.seats.map((s, i) => [s.id, i]));
    this.c1 = hex(title.c1); this.c2 = hex(title.c2);
    const time = showtime.starts_at.slice(11);
    this.#buildRoom(title, time);
    this.#buildSeats();
    e.glowCol = mix(this.c1, [1, 1, 1], 0.25).map((v) => v * 0.9);
    e.glowPos = [0, L.focal.y * 0.8, L.focal.z + 1.5];
    if (L.kind === 'cinema') { e.fog = [0.025, 0.02, 0.03]; e.fogD = 0.016; e.amb = [0.62, 0.58, 0.66]; }
    else if (L.kind === 'theatre') { e.fog = [0.035, 0.02, 0.03]; e.fogD = 0.011; e.amb = [0.6, 0.56, 0.62]; }
    else { e.fog = [0.02, 0.02, 0.04]; e.fogD = 0.008; e.amb = [0.55, 0.55, 0.66]; }
    e.limits = { minR: 2.5, maxR: L.kind === 'cinema' ? 36 : 95 };
    e.setCamera(L.camera.overview);
    this.selected = new Set(); this.hover = null; this.touring = false;
    this.refresh();
    e.onPointer = (p) => this.#pointer(p);
    e.onClick = (p) => { const s = this.#pick(p); if (s) this.onSeatClick?.(s); };
  }

  #pick(p) {
    if (!p) return null;
    // Project each seat centre; among seats under the cursor prefer the one closest to the camera, then closest on screen.
    const pxPerM = this.engine.canvas.clientHeight / (2 * Math.tan(this.engine.fov / 2));
    let best = null, bz = Infinity, bd = Infinity;
    for (const s of this.seats) {
      const q = this.engine.project(s.x, s.y + 0.6, s.z); if (!q) continue;
      const rpx = Math.max(7, (0.32 * pxPerM) / q.d), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
      if (d > rpx * rpx) continue;
      if (q.d < bz - 0.4 || (Math.abs(q.d - bz) <= 0.4 && d < bd)) { best = s; bz = q.d; bd = d; }
    }
    return best;
  }
  #pointer(p) {
    const s = this.#pick(p), id = s ? s.id : null;
    if (id !== this.hover) { this.hover = id; this.refresh(); this.engine.canvas.style.cursor = s && s.status !== 'booked' ? 'pointer' : s ? 'not-allowed' : 'grab'; }
    this.onHover?.(s, p);
  }

  #buildRoom(title, time) {
    const e = this.engine, L = this.layout, F = L.focal, B = [];
    const box = (c, s, col, em = 0, yaw = 0) => B.push({ p: c, s, c: Array.isArray(col) ? col : hex(col), e: em, yaw });
    const arcSegs = (row, fn) => { // approximate an arc row with straight boxes
      const n = Math.max(1, Math.ceil((row.a1 - row.a0) / 0.09)), da = (row.a1 - row.a0) / n;
      for (let i = 0; i < n; i++) { const t = row.a0 + da * (i + 0.5); fn(t, row.r * da * 1.06); }
    };
    // risers (tiered floors)
    for (const row of L.rows) {
      if (row.y < 0.06) continue;
      const col = L.kind === 'cinema' ? '#1b1620' : '#16131a';
      if (row.kind === 'line') {
        box([(row.x0 + row.x1) / 2, row.y / 2, row.z], [row.x1 - row.x0, row.y, row.depth], col);
        box([(row.x0 + row.x1) / 2, row.y + 0.012, row.z - row.depth / 2 + 0.03], [row.x1 - row.x0, 0.025, 0.05], '#ffb347', 1);
      } else arcSegs(row, (t, len) => box([row.cx + row.r * Math.sin(t), row.y / 2, row.cz + row.r * Math.cos(t)], [len, row.y, row.depth], col, 0, t));
    }
    if (L.kind === 'cinema') {
      const R = L.room, zMid = (R.zFront + R.zBack) / 2, len = R.zBack - R.zFront, w = R.w, h = R.h;
      box([0, -0.25, zMid], [w, 0.5, len], '#1d0f16');
      for (const sx of [-1, 1]) {
        box([sx * (w / 2 + 0.5), h / 2, zMid], [1, h, len], '#1a1b21');
        for (let z = R.zFront + 1.2, i = 0; z < R.zBack - 1; z += 1.7, i++) {
          box([sx * (w / 2 - 0.12), h / 2 - 0.3, z], [0.25, h - 3.2, 1.0], i % 2 ? '#2a2b33' : '#23242b');
          box([sx * (w / 2 - 0.2), h / 2 - 0.3, z + 0.85], [0.05, h - 3.4, 0.07], '#ffd9a0', 1);
        }
        box([sx * (w / 2 - 0.1), 0.9, zMid], [0.2, 0.12, len], '#ffb347', 1); // floor-level wall wash
        box([sx * (R.w / 2 - 0.9), 5.2, R.zFront + 2.5], [0.7, 1.0, 0.7], '#0c0c0f'); // speakers
        box([sx * (R.w / 2 - 0.9), 5.2, R.zFront + 7], [0.7, 1.0, 0.7], '#0c0c0f');
        box([sx * (F.w / 2 + 1.5), h / 2, -0.9], [2.4, h, 0.6], '#6a0f1d'); // curtains
      }
      box([0, h + 0.25, zMid], [w + 2, 0.5, len], '#0d0d12');
      for (let z = R.zFront + 2; z < R.zBack; z += 3) {
        box([0, h - 0.25, z], [w, 0.5, 0.5], '#17181e');
        box([0, h - 0.55, z], [w * 0.62, 0.05, 0.14], '#fff0d6', 1);
      }
      box([0, h / 2, R.zFront - 0.5], [w + 2, h, 1], '#0f0f14');
      box([0, h / 2, R.zBack + 0.5], [w + 2, h, 1], '#101015');
      box([0, h - 2.6, R.zBack - 0.05], [1.4, 0.7, 0.05], '#ffc66b', 1); // projection window
      box([0, F.y, -0.72], [F.w + 0.7, F.h + 0.7, 0.3], '#08080a');
      box([0, 0.35, -0.5], [F.w + 3, 0.7, 1.3], '#120b10');
    } else {
      const wall = L.kind === 'theatre' ? 54 : 60, wallH = L.kind === 'theatre' ? 22 : 30, span = L.kind === 'theatre' ? 0.95 : 1.5;
      box([0, -0.25, 10], [110, 0.5, 110], L.kind === 'theatre' ? '#150a0f' : '#0d0d13');
      for (let a = -span; a < span; a += 0.08) box([wall * Math.sin(a), wallH / 2, wall * Math.cos(a)], [wall * 0.085, wallH, 1], '#0c0b10', 0, a);
      if (L.kind === 'theatre') {
        const sh = F.height, d = F.depth;
        box([0, sh / 2, -d / 2], [F.w, sh, d], '#2b1a11'); box([0, sh + 0.01, 0.02], [F.w, 0.04, 0.06], '#ffd27a', 1);
        for (const sx of [-1, 1]) { box([sx * (F.w / 2 + 0.9), 5.5, -0.4], [1.6, 11, 1.6], '#8c6a2a'); box([sx * (F.w / 2 + 1.0), 5.5, -d + 1], [1.4, 9, 0.5], '#7a1220'); }
        box([0, 11.2, -0.4], [F.w + 4.2, 2, 1.6], '#8c6a2a'); box([0, 10.1, 0.45], [F.w + 1.5, 0.08, 0.1], '#ffe6a8', 1);
        box([0, 5.2, -d - 0.25], [F.w + 1, 10, 0.5], '#0a0608');
        for (let i = -3; i <= 3; i++) box([i * 2.2, 10.6, 0.4], [0.5, 0.35, 0.5], '#fff2c9', 1);
      } else {
        const sh = F.height, d = F.depth, sw = F.width;
        box([0, sh / 2, -d / 2], [sw, sh, d], '#15151c'); box([0, sh + 0.02, 0.02], [sw, 0.06, 0.1], mix(this.c1, [1, 1, 1], 0.2), 1);
        box([0, F.y + 0.5, F.z - 0.4], [F.w + 0.8, F.h + 0.8, 0.4], '#07070a');
        for (const sx of [-1, 1]) box([sx * (F.w / 2 + 3), 7, F.z + 1], [3, 12, 0.4], mix(this.c2, this.c1, 0.5), 1);
        box([0, 16, -4], [36, 0.5, 0.5], '#202028'); box([0, 16, -8], [36, 0.5, 0.5], '#202028');
        for (let i = -8; i <= 8; i++) { const c = i % 2 ? this.c1 : this.c2; box([i * 2, 15.6, -4], [0.55, 0.5, 0.55], mix(c, [1, 1, 1], 0.3), 1); if (i % 2 === 0) box([i * 1.5, 8, -3], [0.1, 15, 0.1], mix(c, [0.1, 0.1, 0.1], 0.1), 1); }
      }
    }
    e.addBatch(B);
    // screen / backdrop artwork
    const cv = document.createElement('canvas'); cv.width = 1280; cv.height = Math.round(1280 * (F.h / F.w));
    drawBanner(cv, { title: title.title, tagline: title.tagline, c1: title.c1, c2: title.c2, time, kind: F.type });
    e.addQuad(cv, [F.x, F.y, F.z + 0.04], [F.w / 2, 0, 0], [0, F.h / 2, 0]);
    if (L.kind === 'cinema') e.addQuad(clockCanvas(time), [0, 8.6, 1.5], [0.8, 0, 0], [0, 0.8, 0]);
  }

  #buildSeats() {
    const e = this.engine, parts = [ // local offsets (seat looks toward -z, back at +z)
      { o: [0, 0.15, 0.05], s: [0.36, 0.3, 0.34], dark: true },
      { o: [0, 0.4, 0], s: [0.5, 0.13, 0.48] },
      { o: [0, 0.8, 0.25], s: [0.5, 0.62, 0.1] },
      { o: [-0.29, 0.56, 0.02], s: [0.06, 0.24, 0.44] },
      { o: [0.29, 0.56, 0.02], s: [0.06, 0.24, 0.44] },
    ];
    this.parts = parts; const inst = [];
    for (const s of this.seats) {
      const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
      for (const p of parts) inst.push({ p: [s.x + c * p.o[0] + sn * p.o[2], s.y + p.o[1], s.z - sn * p.o[0] + c * p.o[2]], s: p.s, yaw: s.yaw, c: p.dark ? hex('#1c1c24') : [1, 1, 1], e: 0 });
    }
    this.batch = e.addBatch(inst, { dynamic: true });
  }

  setSelected(ids) { this.selected = new Set(ids); this.refresh(); }
  setStatus(id, status) { const i = this.index.get(id); if (i !== undefined) { this.seats[i].status = status; this.refresh(i); } }

  /** Recolour seats from state. Only touches one seat if index given. */
  refresh(only) {
    const e = this.engine, P = this.parts.length, sel = this.selected || new Set();
    const apply = (i) => {
      const s = this.seats[i]; let col, em = 0;
      if (sel.has(s.id)) { col = STATE.selected; em = 1; }
      else if (s.status === 'booked') col = STATE.booked;
      else if (s.status === 'held') col = STATE.held;
      else col = hex(this.layout.classes[s.cls].color);
      if (s.id === this.hover && s.status !== 'booked') { col = mix(col, [1, 1, 1], 0.55); em = 1; }
      for (let k = 0; k < P; k++) if (!this.parts[k].dark) e.setInstanceColor(this.batch, i * P + k, col, em);
    };
    if (only !== undefined) apply(only); else { this._hexCache ||= {}; for (let i = 0; i < this.seats.length; i++) apply(i); }
  }

  // ---------- camera presets ----------
  overview() { this.touring = false; return this.engine.flyTo(this.layout.camera.overview, 1300); }
  viewFromSeat(id) {
    const s = this.seats[this.index.get(id)]; if (!s) return Promise.resolve();
    this.touring = false;
    const F = this.layout.focal, eye = [s.x, s.y + 1.12, s.z + 0.05];
    const d = [F.x - eye[0], (F.y * (this.layout.kind === 'cinema' ? 0.85 : 0.5)) - eye[1], F.z - eye[2]], l = Math.hypot(...d);
    return this.engine.flyTo({ eye, look: [eye[0] + d[0] / l, eye[1] + d[1] / l, eye[2] + d[2] / l] }, 1500, { fp: true, fov: 1.12 });
  }
  async tour() {
    this.touring = true;
    for (const wp of this.layout.camera.tour) { if (!this.touring) return; await this.engine.flyTo(wp, 2600); }
    this.touring = false;
  }
  stopTour() { this.touring = false; }
  destroy() { this.touring = false; this.engine.destroy(); }
}
