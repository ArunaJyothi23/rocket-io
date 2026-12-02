// Renders any restaurant floor plan (data) as top-down SVG: tables, chairs, zones, bar/walls/doors.
// Used by the booking page (clickable) and the editor (draggable). Units are metres.
import { esc } from './util.js';

const zoneColor = (floor, id) => floor.zones.find((z) => z.id === id)?.color || '#ff7a1a';

function chairs(t) {
  const out = [], n = Math.min(t.max, 14), r = 0.2;
  if (t.shape === 'round') {
    const rad = t.w / 2 + 0.3;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 - Math.PI / 2; out.push([t.x + Math.cos(a) * rad, t.y + Math.sin(a) * rad, r]); }
  } else {
    const horiz = t.w >= t.h, long = horiz ? t.w : t.h, sideA = Math.ceil(n / 2), sideB = n - sideA;
    const put = (count, sign) => { for (let i = 0; i < count; i++) { const u = (i + 0.5) / count * long - long / 2, off = (horiz ? t.h : t.w) / 2 + 0.3; out.push(horiz ? [t.x + u, t.y + sign * off, r] : [t.x + sign * off, t.y + u, r]); } };
    put(sideA, -1); put(sideB, 1);
  }
  return out;
}

/**
 * opts.state(id) -> 'free' | 'taken' | 'selected' | undefined   (style)
 * opts.dim(id)   -> true when the table can't take this party    (faded)
 * opts.editId    -> id highlighted by the editor
 */
export function floorSVG(floor, opts = {}) {
  const { state = () => 'free', dim = () => false, editId = null, pad = 1 } = opts;
  const vb = [-pad, -pad, floor.w + pad * 2, floor.h + pad * 2];
  const decor = (floor.decor || []).map((d) => {
    const fill = { wall: '#3a3d4a', counter: '#2a2230', area: '#ffffff08', door: '#ffb347' }[d.kind] || '#ffffff08';
    const stroke = d.kind === 'counter' ? '#ffb34788' : d.kind === 'area' ? '#ffffff22' : 'none';
    const tx = d.kind === 'area' ? d.x + 0.4 : d.x + d.w / 2, ty = d.kind === 'area' ? d.y + 0.9 : d.kind === 'door' ? d.y + d.h + 0.7 : d.y + d.h / 2 + 0.15;
    return `<g class="decor"><rect x="${d.x}" y="${d.y}" width="${d.w}" height="${d.h}" rx="${d.kind === 'wall' ? 0 : 0.2}" fill="${fill}" stroke="${stroke}" stroke-width=".06" ${d.kind === 'area' ? 'stroke-dasharray=".3 .25"' : ''}/>${d.text ? `<text x="${tx}" y="${ty}" text-anchor="${d.kind === 'area' ? 'start' : 'middle'}" font-size="${d.kind === 'area' ? 0.55 : 0.5}" fill="#9496a8" letter-spacing=".05em">${esc(d.text.toUpperCase())}</text>` : ''}</g>`;
  }).join('');
  const tables = floor.tables.map((t) => {
    const st = state(t.id) || 'free', zc = zoneColor(floor, t.zone), faded = dim(t.id) && st === 'free';
    const fill = st === 'selected' ? '#37ffa0' : st === 'taken' ? '#23252f' : '#1b1b28', stroke = st === 'selected' ? '#ffffff' : st === 'taken' ? '#3a3d4a' : zc;
    const shape = t.shape === 'round'
      ? `<circle cx="${t.x}" cy="${t.y}" r="${t.w / 2}" fill="${fill}" stroke="${stroke}" stroke-width=".1"/>`
      : `<rect x="${t.x - t.w / 2}" y="${t.y - t.h / 2}" width="${t.w}" height="${t.h}" rx=".18" fill="${fill}" stroke="${stroke}" stroke-width=".1"/>`;
    const cap = t.min === t.max ? t.max : `${t.min}–${t.max}`;
    const small = Math.min(t.w, t.h) < 0.9;
    const label = `<text x="${t.x}" y="${t.y + (small ? 0.16 : 0)}" text-anchor="middle" font-size="${small ? 0.4 : 0.5}" font-weight="700" fill="${st === 'selected' ? '#05140c' : st === 'taken' ? '#5a5e6e' : '#fff'}">${esc(t.label)}</text>${small ? '' : `<text x="${t.x}" y="${t.y + 0.55}" text-anchor="middle" font-size=".34" fill="${st === 'selected' ? '#05140c' : '#9496a8'}">${st === 'taken' ? 'taken' : cap}</text>`}`;
    const ch = chairs(t).map(([cx, cy, r]) => `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r}" fill="${st === 'taken' ? '#2a2c36' : '#33364a'}"/>`).join('');
    const ring = editId === t.id ? `<rect x="${t.x - Math.max(t.w, 1) / 2 - 0.5}" y="${t.y - Math.max(t.h, 1) / 2 - 0.5}" width="${Math.max(t.w, 1) + 1}" height="${Math.max(t.h, 1) + 1}" rx=".3" fill="none" stroke="#ffb347" stroke-width=".08" stroke-dasharray=".25 .2"/>` : '';
    return `<g class="tbl ${st}" data-id="${esc(t.id)}" opacity="${faded ? 0.38 : 1}" style="cursor:${st === 'taken' || faded ? 'not-allowed' : 'pointer'}"><title>${esc(t.label)} · seats ${cap}${st === 'taken' ? ' · taken' : ''}</title>${ch}${shape}${label}${ring}</g>`;
  }).join('');
  return `<svg class="floor" viewBox="${vb.join(' ')}" role="group" aria-label="Restaurant floor plan"><rect x="0" y="0" width="${floor.w}" height="${floor.h}" rx=".5" fill="#0d0d15" stroke="#262636" stroke-width=".12"/>${decor}${tables}</svg>`;
}

/** Convert a pointer event to floor-plan coordinates (metres) for the editor. */
export function toFloorXY(svg, e) {
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse()); return { x: p.x, y: p.y };
}
