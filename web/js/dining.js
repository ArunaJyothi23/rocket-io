// Restaurant table booking pages. Each restaurant's seating area is data (a floor plan); these pages just render it.
import { esc, api, toast, fmtLong, fmtDay } from './util.js';
import { floorSVG, toFloorXY } from './floorplan.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], DAYNAME = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
const addDays = (base, n) => { const d = new Date(base + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const todayOf = (ctx) => (ctx.now() || new Date().toISOString()).slice(0, 10);
const cap = (t) => (t.min === t.max ? `${t.max}` : `${t.min}–${t.max}`);
const hoursText = (h, day) => ((h[day] || []).map((p) => p.join('–')).join(' · ') || 'Closed');
const rposter = (r) => `<div class="rcover" style="--c1:${esc(r.c1)};--c2:${esc(r.c2)}"><span class="chip">${esc(r.price_band || '')}</span><b>${esc(r.name)}</b><small>${esc(r.cuisine)}</small></div>`;

/** Same rules the server enforces, so the guest gets instant feedback. Returns an error string or null. */
function checkTables(floor, tabs, party) {
  if (!tabs.length) return 'Choose a table';
  if (tabs.length === 1) { const t = tabs[0]; if (party >= t.min && party <= t.max) return null; if (party < t.min || !t.combinable) return `Table ${t.label} seats ${cap(t)}`; }
  if (tabs.length > 3) return 'You can combine at most 3 tables';
  if (tabs.some((t) => !t.combinable)) return 'Those tables cannot be combined';
  const jd = floor.joinDist || 3.5, seen = new Set([tabs[0].id]), q = [tabs[0]];
  while (q.length) { const c = q.pop(); for (const t of tabs) if (!seen.has(t.id) && Math.hypot(c.x - t.x, c.y - t.y) <= jd) { seen.add(t.id); q.push(t); } }
  if (seen.size !== tabs.length) return 'Combined tables must be next to each other';
  const sum = tabs.reduce((a, t) => a + t.max, 0);
  if (party > sum) return `Tables selected seat ${sum} — add another next to them`;
  if (tabs.some((t) => sum - t.max >= party)) return 'More tables than your party needs';
  return null;
}

// ---------------- list ----------------
export async function listPage(ctx) {
  const { restaurants } = await api.get('/api/restaurants');
  ctx.app.innerHTML = `<section class="hero" style="--c1:#ff7a1a;--c2:#3a1208;min-height:340px"><div class="in"><span class="tag">Restaurants</span><h1>Book a table</h1>
    <p>Pick your date, party size and the exact table — inside, on the terrace or at the counter.</p></div></section>
    <div class="wrap"><div class="grid rgrid">${restaurants.map((r) => `<a class="card" href="/r/${r.slug}" data-link>${rposter(r)}<div class="meta"><h3>${esc(r.name)}</h3>
      <div class="muted small">${esc(r.cuisine)} · ${esc(r.city)}</div><p class="small muted" style="margin:8px 0">${esc(r.description)}</p>
      <div class="pills" style="margin:0">${r.zones.map((z) => `<span class="chip">${esc(z)}</span>`).join('')}</div>
      <div class="small" style="margin-top:10px">${r.tables} tables · seats ${r.capacity} · <b>${r.mode === 'pick' ? 'Choose your table' : 'We seat you'}</b></div></div></a>`).join('')}</div></div>`;
}

// ---------------- booking ----------------
export async function restaurantPage(ctx, slug) {
  const { restaurant: R } = await api.get(`/api/restaurants/${slug}`);
  const floor = R.floor, byId = new Map(floor.tables.map((t) => [t.id, t])), today = todayOf(ctx);
  const dates = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const st = { date: dates.find((d) => (R.hours[DAYS[new Date(d + 'T12:00:00Z').getUTCDay()]] || []).length && d > today) || dates[1], party: 2, time: null, zone: '', sel: [], av: null, busy: false, err: '', token: 0 };
  ctx.app.innerHTML = `<div class="wrap dine"><div class="dmain"><div class="mini" style="margin-bottom:14px">${rposter(R).replace('rcover', 'rcover mini')}<div><h1 style="margin:0;font-size:32px">${esc(R.name)}</h1>
    <div class="muted">${esc(R.cuisine)} · ${esc(R.address)}, ${esc(R.city)} · ${esc(R.price_band)}</div><p class="muted" style="max-width:60ch">${esc(R.description)}</p></div></div>
    <div class="panel floorpanel"><div id="floorhead" class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px"></div><div id="floor"></div><div class="row small floorkey" id="key"></div></div></div>
    <aside class="side dside" id="side"></aside></div>`;
  const $ = (s) => ctx.app.querySelector(s), side = $('#side');
  const sel = () => st.sel.map((id) => byId.get(id));
  const problem = () => (R.mode === 'pick' ? checkTables(floor, sel(), st.party) : st.time ? null : 'Choose a time');
  const statusOf = (id) => (st.sel.includes(id) ? 'selected' : st.av?.tables?.find((t) => t.id === id)?.status === 'taken' ? 'taken' : 'free');

  async function load() {
    const tok = ++st.token; st.err = '';
    try {
      const q = new URLSearchParams({ date: st.date, party: st.party }); if (st.time) q.set('time', st.time); if (st.zone) q.set('zone', st.zone);
      const av = await api.get(`/api/restaurants/${slug}/availability?${q}`);
      if (tok !== st.token) return; st.av = av;
      if (st.time && !av.slots.find((s) => s.time === st.time && s.available)) { st.time = null; st.sel = []; }
      st.sel = st.sel.filter((id) => av.tables?.find((t) => t.id === id)?.status === 'free');
    } catch (e) { if (tok === st.token) st.err = e.message; }
    paint();
  }
  function paintFloor() {
    const head = $('#floorhead'), host = $('#floor'), key = $('#key');
    if (R.mode === 'auto') {
      head.innerHTML = `<b>Where would you like to sit?</b>`; host.innerHTML = floorSVG(floor, { state: () => 'free' }); host.classList.add('readonly');
      key.innerHTML = floor.zones.map((z) => `<span><i class="sw" style="background:${esc(z.color)}"></i>${esc(z.name)}</span>`).join('') + '<span class="muted">We place you at the best free table in your preferred area.</span>'; return;
    }
    head.innerHTML = `<b>${st.time ? 'Choose your table' : 'Floor plan'}</b>${st.time ? `<button class="btn ghost sm" data-a="best">★ Best table for ${st.party}</button>` : '<span class="muted small">Pick a time to see which tables are free</span>'}`;
    const tmap = new Map((st.av?.tables || []).map((t) => [t.id, t]));
    host.innerHTML = floorSVG(floor, { state: statusOf, dim: (id) => !!st.time && tmap.has(id) && !tmap.get(id).fits && !byId.get(id).combinable });
    host.classList.toggle('readonly', !st.time);
    key.innerHTML = `<span><i class="sw" style="background:#1b1b28;border:1px solid #ff7a1a"></i>Free</span><span><i class="sw" style="background:#37ffa0"></i>Your table</span><span><i class="sw" style="background:#23252f"></i>Taken</span><span class="muted">Faded tables don't suit a party of ${st.party}; join combinable tables for larger groups.</span>`;
  }
  function paint() {
    paintFloor();
    const av = st.av, saved = JSON.parse(localStorage.getItem('rkt.contact') || '{}'), p = problem();
    const slots = av?.slots || [];
    side.innerHTML = `<div class="step"><h4><span>01</span>Date</h4><div class="row">${dates.map((d) => { const open = (R.hours[DAYS[new Date(d + 'T12:00:00Z').getUTCDay()]] || []).length; return `<button class="dchip" data-day="${d}" aria-pressed="${d === st.date}" ${open ? '' : 'disabled'}><small>${fmtDay(d, today)}</small><b>${fmtLong(d, true)}</b></button>`; }).join('')}</div>
        <div class="muted small" style="margin-top:8px">${DAYNAME[DAYS[new Date(st.date + 'T12:00:00Z').getUTCDay()]]}: ${esc(hoursText(R.hours, DAYS[new Date(st.date + 'T12:00:00Z').getUTCDay()]))}</div></div>
      <div class="step"><h4><span>02</span>Party size</h4><div class="stepper"><button data-a="dec" aria-label="Fewer guests">−</button><span>${st.party}</span><button data-a="inc" aria-label="More guests">+</button></div>
        <span class="muted small" style="margin-left:10px">${av ? Math.round(av.duration_min / 60 * 10) / 10 + ' h sitting' : ''}</span></div>
      ${R.mode === 'auto' ? `<div class="step"><h4><span>03</span>Seating area</h4><div class="row"><button class="tchip" data-zone="" aria-pressed="${st.zone === ''}">Anywhere</button>${floor.zones.map((z) => `<button class="tchip" data-zone="${esc(z.id)}" aria-pressed="${st.zone === z.id}">${esc(z.name)}</button>`).join('')}</div></div>` : ''}
      <div class="step"><h4><span>${R.mode === 'auto' ? '04' : '03'}</span>Time</h4>${slots.length ? `<div class="row">${slots.map((s) => `<button class="tchip" data-time="${s.time}" aria-pressed="${st.time === s.time}" ${s.available ? '' : 'disabled'}>${s.time}${s.available ? '' : '<small>full</small>'}</button>`).join('')}</div>` : `<div class="muted small">${av ? 'No tables bookable on this day for this party size.' : 'Loading…'}</div>`}</div>
      ${st.time && R.mode === 'pick' ? `<div class="step"><h4><span>04</span>Your table</h4><div class="seatlist">${st.sel.length ? sel().map((t) => `<span class="seatpill">${esc(t.label)} · ${esc(floor.zones.find((z) => z.id === t.zone)?.name || '')} · seats ${cap(t)}<button data-rm="${esc(t.id)}" aria-label="Remove table ${esc(t.label)}">×</button></span>`).join('') : '<span class="muted small">Tap a free table on the floor plan, or use “Best table”.</span>'}</div>${st.sel.length && p ? `<div class="muted small" style="margin-top:8px">${esc(p)}</div>` : ''}</div>` : ''}
      ${st.time && !p ? `<form id="rsv" novalidate><div class="step"><h4><span>05</span>Your details</h4></div>
        <label class="field">Full name<input name="name" autocomplete="name" required value="${esc(saved.name || '')}" /></label>
        <label class="field">Email (confirmation sent here)<input name="email" type="email" autocomplete="email" required value="${esc(saved.email || '')}" /></label>
        <label class="field">Phone (optional)<input name="phone" type="tel" autocomplete="tel" value="${esc(saved.phone || '')}" /></label>
        <label class="field">Requests (optional)<input name="notes" maxlength="300" placeholder="Allergies, celebrations, high chair…" /></label>
        <div class="totals"><div><span>${esc(fmtLong(st.date, true))} · ${st.time}</span><span>${st.party} guest${st.party > 1 ? 's' : ''}</span></div></div>
        <div class="err" id="err">${esc(st.err)}</div><button class="btn block" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Booking…' : 'Confirm reservation'}</button>
        <p class="muted small">No payment needed. A card-deposit step plugs in at <code>POST /api/restaurants/:slug/reservations</code>.</p></form>` : `<div class="err" id="err">${esc(st.err)}</div>`}`;
  }

  const setTime = (t) => { st.time = t; st.sel = []; load(); };
  function pickTable(id) {
    if (!st.time) return toast('Choose a time first', 'bad');
    if (statusOf(id) === 'taken') return toast('That table is taken at this time', 'bad');
    if (st.sel.includes(id)) st.sel = st.sel.filter((x) => x !== id);
    else {
      if (!problem() || st.sel.length >= 3) st.sel = [id]; // a complete choice is replaced; an incomplete one grows (combining tables)
      else st.sel = [...st.sel, id];
      if (st.sel.length > 1 && checkTables(floor, sel(), st.party) === 'Combined tables must be next to each other') { toast('Tables must be next to each other — started a new selection', ''); st.sel = [id]; }
    }
    paint();
  }
  $('#floor').addEventListener('click', (e) => { const g = e.target.closest('.tbl'); if (g && R.mode === 'pick') pickTable(g.dataset.id); });
  ctx.app.addEventListener('click', onClick);
  async function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.day) { st.date = b.dataset.day; st.sel = []; load(); }
    else if (b.dataset.time) setTime(b.dataset.time);
    else if (b.dataset.zone !== undefined) { st.zone = b.dataset.zone; load(); }
    else if (b.dataset.rm) { st.sel = st.sel.filter((x) => x !== b.dataset.rm); paint(); }
    else if (b.dataset.a === 'inc') { st.party = Math.min(R.max_party, st.party + 1); st.sel = []; load(); }
    else if (b.dataset.a === 'dec') { st.party = Math.max(1, st.party - 1); st.sel = []; load(); }
    else if (b.dataset.a === 'best') { if (st.av?.suggested) { st.sel = [...st.av.suggested]; paint(); } else toast('No table is free for that time', 'bad'); }
  }
  side.addEventListener('submit', async (e) => {
    e.preventDefault(); if (st.busy) return;
    const f = Object.fromEntries(new FormData(e.target)); st.busy = true; st.err = ''; paint();
    try {
      localStorage.setItem('rkt.contact', JSON.stringify({ name: f.name, email: f.email, phone: f.phone }));
      const r = await api.post(`/api/restaurants/${slug}/reservations`, { date: st.date, time: st.time, party: st.party, zone: st.zone || undefined, tableIds: R.mode === 'pick' ? st.sel : undefined, ...f });
      ctx.go(`/reservation/${r.reservation.ref}?email=${encodeURIComponent(r.reservation.email)}&new=1`);
    } catch (err) { st.busy = false; st.err = err.message; if (err.status === 409) { st.sel = []; await load(); } else paint(); }
  });
  await load();
  return () => ctx.app.removeEventListener('click', onClick);
}

// ---------------- confirmation ----------------
export async function reservationPage(ctx, ref) {
  const qs = new URLSearchParams(location.search), email = qs.get('email') || '';
  let d = await api.get(`/api/reservations/${ref}?email=${encodeURIComponent(email)}`);
  const paint = () => {
    const { reservation: x, restaurant: r } = d, off = x.status === 'cancelled';
    ctx.app.innerHTML = `<div class="wrap">${qs.get('new') && !off ? `<div class="panel" style="max-width:760px;margin:0 auto 20px;border-color:var(--ok)"><b>Table booked 🎉</b> <span class="muted">A confirmation would be emailed to ${esc(x.email)} in production.</span></div>` : ''}
      <div class="ticket">${rposter(r).replace('rcover', 'rcover tall')}<div class="body"><span class="status ${off ? 'cancelled' : ''}">${off ? 'Cancelled' : 'Confirmed'}</span><h1>${esc(r.name)}</h1>
      <dl><dt>When</dt><dd>${esc(fmtLong(x.date))} · ${x.time} <span class="muted small">(${x.duration_min / 60} h sitting)</span></dd><dt>Where</dt><dd>${esc(r.address)}, ${esc(r.city)}</dd>
      <dt>Party</dt><dd>${x.party} guest${x.party > 1 ? 's' : ''}</dd><dt>Table</dt><dd>${x.tables.map((t) => `${esc(t.label)} <span class="muted small">(${esc(t.zone)})</span>`).join(' + ')}</dd><dt>Name</dt><dd>${esc(x.name)}</dd>${x.notes ? `<dt>Requests</dt><dd>${esc(x.notes)}</dd>` : ''}</dl>
      <div class="ref">${esc(x.ref)}</div><p class="muted small">Show this reference at the door. Free cancellation up to 2 hours before.</p>
      <div class="row noprint" style="margin-top:14px"><button class="btn sm" data-a="print">Print</button>${off ? '' : '<button class="btn ghost sm" data-a="ics">Add to calendar</button>'}${x.cancellable ? '<button class="btn ghost sm" data-a="cancel">Cancel reservation</button>' : ''}<a class="btn ghost sm" href="/dining" data-link>Book another</a></div></div></div></div>`;
  };
  paint();
  const onClick = async (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'print') print();
    else if (a === 'ics') {
      const x = d.reservation, s = `${x.date.replaceAll('-', '')}T${x.time.replace(':', '')}00`, end = new Date(`${x.date}T${x.time}:00Z`); end.setUTCMinutes(end.getUTCMinutes() + x.duration_min);
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//rocket.io//EN', 'BEGIN:VEVENT', `UID:${x.ref}@rocket.io`, `DTSTAMP:${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}Z`, `DTSTART:${s}`, `DTEND:${end.toISOString().replace(/[-:]/g, '').slice(0, 15)}`, `SUMMARY:Dinner at ${d.restaurant.name}`, `LOCATION:${d.restaurant.address}\\, ${d.restaurant.city}`, `DESCRIPTION:Table ${x.tables.map((t) => t.label).join('+')} · Ref ${x.ref}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); l.download = `${x.ref}.ics`; l.click();
    } else if (a === 'cancel' && confirm('Cancel this reservation?')) {
      try { d = await api.post(`/api/reservations/${ref}/cancel`, { email }); toast('Reservation cancelled', 'ok'); paint(); } catch (err) { toast(err.message, 'bad'); }
    }
  };
  ctx.app.addEventListener('click', onClick);
  return () => ctx.app.removeEventListener('click', onClick);
}

// ---------------- admin: list + create (embedded in /admin) ----------------
export async function restaurantsAdmin(ctx, el, key) {
  const { restaurants } = await api.get('/api/restaurants');
  el.innerHTML = `<h2 style="margin-top:36px">Restaurants</h2><div class="panel"><table><tr><th>Name</th><th>Mode</th><th>Tables</th><th>Zones</th><th></th></tr>${restaurants.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.mode === 'pick' ? 'Guest picks table' : 'Auto-assign'}</td><td>${r.tables}</td><td>${esc(r.zones.join(', '))}</td>
    <td style="text-align:right"><a class="btn ghost sm" href="/admin/restaurant/${r.slug}" data-link>Edit floor plan</a></td></tr>`).join('')}</table>
    <form class="row" id="newr" style="margin-top:16px"><input class="search" style="margin:0;max-width:240px" name="name" placeholder="New restaurant name" required /><input class="search" style="margin:0;max-width:200px" name="cuisine" placeholder="Cuisine" />
    <select name="mode" class="search" style="margin:0;max-width:200px"><option value="pick">Guest picks table</option><option value="auto">Auto-assign tables</option></select><button class="btn sm">Add restaurant</button></form><div class="err" id="nerr"></div></div>`;
  el.querySelector('#newr').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    try { const r = await api.post('/api/admin/restaurants', f, { 'x-admin-key': key }); ctx.go(`/admin/restaurant/${r.slug}`); } catch (err) { el.querySelector('#nerr').textContent = err.message; }
  });
}

// ---------------- admin: visual floor-plan editor ----------------
export async function editorPage(ctx, slug) {
  const { restaurant } = await api.get(`/api/restaurants/${slug}`);
  const r = structuredClone(restaurant), F = r.floor; let selId = null, drag = null, dirty = false, key = sessionStorage.getItem('rkt.admin') || '', msg = '';
  const snap = (v) => Math.round(v * 4) / 4, clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), sel = () => F.tables.find((t) => t.id === selId);
  const hoursStr = (d) => (r.hours[d] || []).map((p) => p.join('-')).join(', ');
  ctx.app.innerHTML = `<div class="wrap editor"><div class="row" style="justify-content:space-between;align-items:center"><div><a class="muted small" href="/admin" data-link>← Admin</a><h1 style="margin:4px 0">${esc(r.name)} · floor plan</h1>
    <div class="muted small">Drag tables to place them. Tweak shape, capacity and zone on the right. Guests see exactly this layout.</div></div>
    <div class="row noprint" style="align-items:center"><input class="search" style="margin:0;width:170px" type="password" id="key" placeholder="Admin key" value="${esc(key)}" /><a class="btn ghost sm" href="/r/${slug}" data-link>Preview</a><button class="btn" id="save">Save</button></div></div>
    <div class="err" id="msg"></div>
    <div class="edgrid"><div class="panel"><div class="row" style="margin-bottom:10px;align-items:center"><button class="btn ghost sm" data-add="round">+ Round table</button><button class="btn ghost sm" data-add="rect">+ Rectangular table</button>
      <span class="muted small" style="margin-left:auto">Room <input id="rw" type="number" min="4" max="200" step="0.5" style="width:60px" /> × <input id="rh" type="number" min="4" max="200" step="0.5" style="width:60px" /> m</span></div><div id="canvas" class="edcanvas"></div></div>
    <div class="edside"><div class="panel" id="insp"></div><div class="panel"><h3 style="margin-top:0">Zones</h3><div id="zones"></div><button class="btn ghost sm" data-a="addzone">+ Add zone</button></div>
      <div class="panel"><h3 style="margin-top:0">Booking rules</h3><label class="field">How guests book<select id="mode"><option value="pick">Guest chooses a table</option><option value="auto">We assign a table (guest picks an area)</option></select></label>
        <div class="row"><label class="field" style="flex:1">Sitting (min)<input id="turn" type="number" min="30" step="15" /></label><label class="field" style="flex:1">Large party from<input id="lf" type="number" min="2" /></label><label class="field" style="flex:1">Large sitting (min)<input id="lt" type="number" min="30" step="15" /></label></div></div>
      <div class="panel"><h3 style="margin-top:0">Opening hours</h3><div id="hours"></div><div class="muted small">Format: 12:00-15:00, 17:30-22:30 · leave empty if closed</div></div>
      <details class="panel"><summary>Advanced: floor plan JSON</summary><textarea id="json" spellcheck="false"></textarea><button class="btn ghost sm" data-a="applyjson">Apply JSON</button></details></div></div></div>`;
  const $ = (s) => ctx.app.querySelector(s), canvas = $('#canvas');
  const mark = () => { dirty = true; };
  const zoneName = (id) => F.zones.find((z) => z.id === id)?.name || id;

  function drawCanvas() { canvas.innerHTML = floorSVG(F, { state: () => 'free', editId: selId, pad: 1 }); }
  function drawInspector() {
    const t = sel(), el = $('#insp');
    if (!t) { el.innerHTML = '<h3 style="margin-top:0">Table</h3><p class="muted">Select a table on the plan, or add one.</p>'; return; }
    const n = (k, v, min, max, step = 1) => `<input data-f="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${v}" />`;
    el.innerHTML = `<h3 style="margin-top:0">Table ${esc(t.label)}</h3>
      <div class="row"><label class="field" style="flex:1">Label<input data-f="label" maxlength="12" value="${esc(t.label)}" /></label><label class="field" style="flex:1">Zone<select data-f="zone">${F.zones.map((z) => `<option value="${esc(z.id)}" ${z.id === t.zone ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label></div>
      <div class="row"><label class="field" style="flex:1">Shape<select data-f="shape"><option value="round" ${t.shape === 'round' ? 'selected' : ''}>Round</option><option value="rect" ${t.shape === 'rect' ? 'selected' : ''}>Rectangular</option></select></label>
        <label class="field" style="flex:1">Width (m)${n('w', t.w, 0.3, 12, 0.1)}</label>${t.shape === 'rect' ? `<label class="field" style="flex:1">Depth (m)${n('h', t.h, 0.3, 12, 0.1)}</label>` : ''}</div>
      <div class="row"><label class="field" style="flex:1">Min guests${n('min', t.min, 1, 30)}</label><label class="field" style="flex:1">Max guests${n('max', t.max, 1, 30)}</label></div>
      <label class="row" style="align-items:center;gap:8px;margin-bottom:12px"><input type="checkbox" data-f="combinable" ${t.combinable ? 'checked' : ''} /> Can be pushed together with neighbouring tables</label>
      <div class="row"><button class="btn ghost sm" data-a="dup">Duplicate</button><button class="btn ghost sm" data-a="del" style="color:var(--bad)">Delete</button></div>`;
  }
  function drawZones() {
    $('#zones').innerHTML = F.zones.map((z) => `<div class="row zrow" data-z="${esc(z.id)}"><input type="color" data-zf="color" value="${esc(z.color)}" /><input data-zf="name" value="${esc(z.name)}" maxlength="30" /><button class="x" data-a="delzone" aria-label="Remove zone" ${F.tables.some((t) => t.zone === z.id) || F.zones.length === 1 ? 'disabled' : ''}>✕</button></div>`).join('');
  }
  function drawRest() {
    $('#rw').value = F.w; $('#rh').value = F.h; $('#mode').value = r.mode; $('#turn').value = r.rules.turn_min; $('#lf').value = r.rules.large_from; $('#lt').value = r.rules.large_turn_min;
    $('#hours').innerHTML = DAYS.map((d) => `<label class="hrow"><span>${DAYNAME[d].slice(0, 3)}</span><input data-h="${d}" value="${esc(hoursStr(d))}" placeholder="Closed" /></label>`).join('');
    $('#json').value = JSON.stringify(F, null, 1);
  }
  const all = () => { drawCanvas(); drawInspector(); drawZones(); drawRest(); };
  const setMsg = (m, ok) => { const el = $('#msg'); el.textContent = m; el.style.color = ok ? 'var(--ok)' : 'var(--bad)'; };

  // drag tables
  canvas.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.tbl'); if (!g) { selId = null; drawCanvas(); drawInspector(); return; }
    selId = g.dataset.id; const t = sel(), svg = canvas.querySelector('svg'), p = toFloorXY(svg, e); drag = { dx: t.x - p.x, dy: t.y - p.y }; e.preventDefault(); drawCanvas(); drawInspector();
  });
  const move = (e) => { if (!drag) return; const t = sel(), p = toFloorXY(canvas.querySelector('svg'), e); t.x = clamp(snap(p.x + drag.dx), 0, F.w); t.y = clamp(snap(p.y + drag.dy), 0, F.h); mark(); drawCanvas(); };
  const up = () => { if (drag) { drag = null; $('#json').value = JSON.stringify(F, null, 1); } };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  const onKey = (e) => {
    const t = sel(); if (!t || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    const d = { ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, -0.25], ArrowDown: [0, 0.25] }[e.key];
    if (d) { e.preventDefault(); t.x = clamp(t.x + d[0], 0, F.w); t.y = clamp(t.y + d[1], 0, F.h); mark(); drawCanvas(); }
  };
  document.addEventListener('keydown', onKey);

  const nextId = () => { let i = F.tables.length + 1; while (F.tables.some((t) => t.id === 'N' + i)) i++; return 'N' + i; };
  const onEdClick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.add) { const id = nextId(), round = b.dataset.add === 'round'; F.tables.push({ id, label: id, zone: F.zones[0].id, shape: b.dataset.add, x: snap(F.w / 2), y: snap(F.h / 2), w: round ? 1.2 : 1.8, h: round ? 1.2 : 1.1, min: 2, max: 4, combinable: false }); selId = id; mark(); all(); }
    else if (b.dataset.a === 'del') { F.tables = F.tables.filter((t) => t.id !== selId); selId = null; mark(); all(); }
    else if (b.dataset.a === 'dup') { const t = sel(), id = nextId(); F.tables.push({ ...t, id, label: id, x: clamp(t.x + 1, 0, F.w), y: clamp(t.y + 1, 0, F.h) }); selId = id; mark(); all(); }
    else if (b.dataset.a === 'addzone') { let i = F.zones.length + 1; while (F.zones.some((z) => z.id === 'z' + i)) i++; F.zones.push({ id: 'z' + i, name: 'New zone', color: '#ff7a1a' }); mark(); drawZones(); drawInspector(); }
    else if (b.dataset.a === 'delzone') { const id = b.closest('[data-z]').dataset.z; F.zones = F.zones.filter((z) => z.id !== id); mark(); drawZones(); drawInspector(); drawCanvas(); }
    else if (b.dataset.a === 'applyjson') { try { const j = JSON.parse($('#json').value); Object.assign(F, j); if (!F.decor) F.decor = []; selId = null; mark(); all(); setMsg('JSON applied — remember to Save', true); } catch (err) { setMsg('Invalid JSON: ' + err.message); } }
  };
  const onEdInput = (e) => {
    const el = e.target, t = sel();
    if (el.dataset.f && t) { const k = el.dataset.f; t[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value; if (k === 'shape' && t.shape === 'round') t.h = t.w; if (k === 'w' && t.shape === 'round') t.h = t.w; mark(); drawCanvas(); if (['shape', 'zone'].includes(k)) drawInspector(); }
    else if (el.dataset.zf) { const z = F.zones.find((q) => q.id === el.closest('[data-z]').dataset.z); z[el.dataset.zf] = el.value; mark(); drawCanvas(); }
    else if (el.id === 'rw' || el.id === 'rh') { F[el.id === 'rw' ? 'w' : 'h'] = Number(el.value); mark(); drawCanvas(); }
    else if (el.id === 'mode') { r.mode = el.value; mark(); }
    else if (el.id === 'turn') { r.rules.turn_min = Number(el.value); mark(); } else if (el.id === 'lf') { r.rules.large_from = Number(el.value); mark(); } else if (el.id === 'lt') { r.rules.large_turn_min = Number(el.value); mark(); }
    else if (el.dataset.h) {
      const v = el.value.trim(); r.hours[el.dataset.h] = v ? v.split(',').map((s) => s.trim().split('-').map((x) => x.trim())).filter((p) => p.length === 2) : []; mark();
    } else if (el.id === 'key') key = el.value;
  };
  ctx.app.addEventListener('click', onEdClick); ctx.app.addEventListener('input', onEdInput);
  $('#save').addEventListener('click', async () => {
    try {
      sessionStorage.setItem('rkt.admin', key);
      const out = await api.put(`/api/admin/restaurants/${slug}`, { floor: F, hours: r.hours, mode: r.mode, turn_min: r.rules.turn_min, large_from: r.rules.large_from, large_turn_min: r.rules.large_turn_min }, { 'x-admin-key': key });
      Object.assign(F, out.restaurant.floor); dirty = false; selId = sel() ? selId : null; all(); setMsg('Saved — guests see the new layout immediately.', true);
    } catch (err) { setMsg(err.message); }
  });
  const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', warn);
  all();
  return () => { ctx.app.removeEventListener('click', onEdClick); ctx.app.removeEventListener('input', onEdInput); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', warn); };
}
