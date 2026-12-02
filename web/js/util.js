export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (p) => '£' + (p / 100).toFixed(2);
export const typeLabel = (t) => ({ movie: 'Movie', event: 'Live event', show: 'Show' }[t] || t);
export const fmtTime = (at) => at.slice(11, 16);
const utc = (d) => new Date(d.slice(0, 10) + 'T12:00:00Z');
export function fmtDay(at, nowStr) {
  const d = at.slice(0, 10);
  if (nowStr) { const diff = Math.round((utc(d) - utc(nowStr)) / 864e5); if (diff === 0) return 'Today'; if (diff === 1) return 'Tomorrow'; }
  return utc(d).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' });
}
export function fmtLong(d, short) {
  return utc(d).toLocaleDateString('en-GB', short ? { timeZone: 'UTC', day: 'numeric', month: 'short' } : { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
}
export function poster(t, variant) {
  return `<div class="poster" style="--c1:${esc(t.c1)};--c2:${esc(t.c2)}">${variant === 'mini' ? '' : `<span class="chip">${typeLabel(t.type)}</span><b>${esc(t.title)}</b>`}</div>`;
}
export function toast(msg, kind = '') {
  const el = document.createElement('div'); el.className = 'toast ' + kind; el.textContent = msg;
  document.getElementById('toasts').append(el); setTimeout(() => el.remove(), 3800);
}
export function sessionId() {
  let s = localStorage.getItem('rkt.sid'); if (!s) { s = crypto.randomUUID(); localStorage.setItem('rkt.sid', s); } return s;
}
async function call(method, url, body, headers = {}) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status; e.data = data; throw e; }
  return data;
}
export const api = { get: (u, h) => call('GET', u, null, h), post: (u, b, h) => call('POST', u, b, h), put: (u, b, h) => call('PUT', u, b, h), del: (u) => call('DELETE', u) };

/** Best block of `n` adjacent free seats: close to the centre line and a good distance back. */
export function bestAvailable(seats, n, mine, classes) {
  const free = seats.filter((s) => !s.status || mine.has(s.id));
  const rows = new Map();
  for (const s of free) { const k = s.section + '|' + s.row; (rows.get(k) || rows.set(k, []).get(k)).push(s); }
  const dist = (s) => Math.hypot(s.x, s.z + 8), ds = seats.map(dist), lo = Math.min(...ds), hi = Math.max(...ds), ideal = lo + 0.42 * (hi - lo);
  let best = null, bs = Infinity;
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 0; i + n <= row.length; i++) {
      const w = row.slice(i, i + n); let ok = true;
      for (let k = 1; k < n; k++) if (Math.hypot(w[k].x - w[k - 1].x, w[k].z - w[k - 1].z) > 0.95) { ok = false; break; }
      if (!ok) continue;
      const cx = w.reduce((a, s) => a + s.x, 0) / n, cz = w.reduce((a, s) => a + s.z, 0) / n, d = Math.hypot(cx, cz + 8);
      const score = Math.abs(d - ideal) + 7 * Math.abs(cx) / d + (classes[w[0].cls].mult < 0.7 ? 3 : 0);
      if (score < bs) { bs = score; best = w; }
    }
  }
  return best ? best.map((s) => s.id) : null;
}

export function icsFor(d) {
  const [date, time] = d.showtime.starts_at.split(' '), ymd = date.replaceAll('-', ''), hm = time.replace(':', '') + '00';
  const end = new Date(`${date}T${time}:00Z`); end.setUTCMinutes(end.getUTCMinutes() + d.title.duration_min);
  const e = end.toISOString().replace(/[-:]/g, '').slice(0, 15);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//rocket.io//EN', 'BEGIN:VEVENT', `UID:${d.booking.ref}@rocket.io`, `DTSTAMP:${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`,
    `DTSTART:${ymd}T${hm}`, `DTEND:${e}`, `SUMMARY:${d.title.title}`, `LOCATION:${d.venue.name}`, `DESCRIPTION:Seats ${d.booking.seats.map((s) => s.label).join(', ')} · Ref ${d.booking.ref}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
