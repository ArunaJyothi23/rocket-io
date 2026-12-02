import { esc, money } from './util.js';

const COL = { booked: '#2b2e38', held: '#9a6a1c', selected: '#37ffa0' };

/** 2D "Choose from the map" modal (top-down, stage at top). Returns { refresh, close }. */
export function seatMapModal(o) {
  const { seats, layout: L, classes } = o, R = 0.27;
  const xs = seats.map((s) => s.x), zs = seats.map((s) => s.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const cinema = L.kind === 'cinema', pad = cinema ? 2 : 3, topPad = cinema ? 6 : 7;
  const vb = [minX - pad - 1.5, minZ - topPad, maxX - minX + 2 * pad + 3, maxZ - minZ + topPad + pad];
  const fw = Math.min(L.focal.w, (maxX - minX) * 0.9), fy = minZ - 4.2, rowEnds = new Map(), secs = new Map();
  for (const s of seats) {
    const k = s.section + '|' + s.row, r = rowEnds.get(k) || { a: s, b: s, sec: s.section };
    if (s.x < r.a.x) r.a = s; if (s.x > r.b.x) r.b = s; rowEnds.set(k, r);
    const g = secs.get(s.section) || { x: 0, n: 0, top: s, bottom: s }; g.x += s.x; g.n++; if (s.z < g.top.z) g.top = s; if (s.z > g.bottom.z) g.bottom = s; secs.set(s.section, g);
  }
  const fs = cinema ? 0.42 : 0.8;
  const svg = `<svg viewBox="${vb.join(' ')}" role="group" aria-label="Seat map">
    <path d="M ${-fw / 2} ${fy} Q 0 ${fy - 1.6} ${fw / 2} ${fy}" fill="none" stroke="#f2c46d" stroke-width=".25" stroke-linecap="round"/>
    <text x="0" y="${fy + 1.4}" text-anchor="middle" font-size="${cinema ? 0.8 : 1.1}" letter-spacing=".2">${L.focal.type === 'screen' ? 'CINEMA SCREEN' : 'STAGE'}</text>
    ${seats.map((s) => `<circle data-id="${s.id}" cx="${s.x}" cy="${s.z}" r="${R}"><title>${esc(s.section === 'Auditorium' ? '' : s.section + ' ')}${esc(s.row)}${s.number}</title></circle>`).join('')}
    ${cinema ? seats.map((s) => `<text x="${s.x}" y="${s.z + 0.1}" text-anchor="middle" font-size=".28" style="fill:#fff;opacity:.85">${s.number}</text>`).join('') : ''}
    ${cinema ? [...rowEnds.values()].map((r) => `<text x="${r.a.x - 0.9}" y="${r.a.z + 0.14}" text-anchor="end" font-size=".45">${esc(r.a.row)}</text><text x="${r.b.x + 0.9}" y="${r.b.z + 0.14}" font-size=".45">${esc(r.a.row)}</text>`).join('')
      : [...secs.entries()].map(([n, g]) => { const central = Math.abs(g.x / g.n) < 3; const x = central ? g.x / g.n : g.top.x, y = central ? g.bottom.z + 1.4 : g.top.z - 1.6; return `<text x="${x}" y="${y}" text-anchor="middle" font-size="0.95" letter-spacing=".1" style="opacity:.85">${esc(n.toUpperCase())}</text>`; }).join('')}
  </svg>`;

  const el = document.createElement('div'); el.className = 'modal'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Choose from the map');
  el.innerHTML = `<div class="sheet ${cinema ? '' : 'wide'}" style="${cinema ? 'width:min(680px,100%)' : ''}"><header><div><div class="muted small">Choose from the map</div><h2>Your seat, your view</h2>
    <div class="muted small" id="sub"></div></div><button class="x" aria-label="Close">✕</button></header>
    <div class="map">${svg}</div>
    <div class="row small" style="margin-top:12px;gap:16px">${Object.entries(classes).map(([n, c]) => `<span><i class="sw" style="background:${c.color};display:inline-block"></i> ${esc(n)}</span>`).join('')}
      <span><i class="sw" style="background:#37ffa0;display:inline-block"></i> Selected</span><span><i class="sw" style="background:#2b2e38;display:inline-block"></i> Unavailable</span>
      <button class="btn sm" style="margin-left:auto" data-done>Done</button></div></div>`;
  document.body.append(el);

  const byId = new Map(seats.map((s) => [s.id, s])), circles = new Map([...el.querySelectorAll('circle')].map((c) => [Number(c.dataset.id), c]));
  const refresh = () => {
    for (const [id, c] of circles) {
      const s = byId.get(id); let fill = classes[s.cls].color, op = 1;
      if (o.isSelected(id)) { fill = COL.selected; } else if (o.isBlocked(s)) { fill = s.status === 'held' ? COL.held : COL.booked; op = 0.9; }
      c.setAttribute('fill', fill); c.setAttribute('opacity', op); c.style.cursor = o.isBlocked(s) ? 'not-allowed' : 'pointer';
      if (o.isSelected(id)) { c.setAttribute('stroke', '#fff'); c.setAttribute('stroke-width', '.12'); } else c.removeAttribute('stroke');
    }
    const n = o.count(); el.querySelector('#sub').textContent = `${o.title} · ${o.when} · ${n} selected seat${n === 1 ? '' : 's'}`;
  };
  const close = () => { document.removeEventListener('keydown', onKey); el.remove(); o.onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => {
    if (e.target === el || e.target.closest('.x') || e.target.closest('[data-done]')) return close();
    const c = e.target.closest('circle'); if (c) { o.onToggle(byId.get(Number(c.dataset.id))); }
  });
  refresh(); el.querySelector('.x').focus();
  return { refresh, close };
}
