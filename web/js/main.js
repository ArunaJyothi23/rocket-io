import { Auditorium } from './scene.js';
import { seatMapModal } from './seatmap.js';
import * as dining from './dining.js';
import { esc, money, fmtDay, fmtTime, fmtLong, typeLabel, poster, toast, api, sessionId, bestAvailable, icsFor } from './util.js';

const app = document.getElementById('app');
let cleanup = null, serverNow = null;
const ctx = { app, go: (p, r) => go(p, r), now: () => serverNow };

// ---------------- router ----------------
const routes = [
  [/^\/$/, homePage], [/^\/t\/([\w-]+)$/, titlePage], [/^\/book\/(\d+)$/, bookPage],
  [/^\/ticket\/(RKT-[\w]+)$/i, ticketPage], [/^\/bookings$/, lookupPage], [/^\/admin$/, adminPage],
  [/^\/dining$/, () => dining.listPage(ctx)], [/^\/r\/([\w-]+)$/, (slug) => dining.restaurantPage(ctx, slug)],
  [/^\/reservation\/(TBL-[\w]+)$/i, (ref) => dining.reservationPage(ctx, ref)], [/^\/admin\/restaurant\/([\w-]+)$/, (slug) => dining.editorPage(ctx, slug)],
];
export function go(path, replace) { history[replace ? 'replaceState' : 'pushState']({}, '', path); render(); }
async function render() {
  cleanup?.(); cleanup = null; window.scrollTo(0, 0);
  const path = location.pathname;
  renderTop(path);
  app.innerHTML = '<div class="loading">Loading…</div>';
  for (const [re, fn] of routes) {
    const m = re.exec(path); if (!m) continue;
    try { cleanup = (await fn(...m.slice(1))) || null; } catch (e) { app.innerHTML = `<div class="wrap"><div class="panel"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="/" data-link>Back home</a></div></div>`; }
    return;
  }
  app.innerHTML = '<div class="wrap"><h1>Page not found</h1><a class="btn" href="/" data-link>Back home</a></div>';
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]'); if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault(); go(a.getAttribute('href'));
});
addEventListener('popstate', render);

function renderTop(path) {
  const link = (href, label, on) => `<a href="${href}" data-link class="${on ? 'on' : ''}">${label}</a>`;
  document.getElementById('top').innerHTML = `
    <a class="logo" href="/" data-link aria-label="rocket.io home"><i><svg width="18" height="18" viewBox="0 0 32 32"><path d="M16 3c5 4 7 10 6 17l-4 4h-4l-4-4c-1-7 1-13 6-17z" fill="#140700"/><circle cx="16" cy="13" r="2.6" fill="#ff5a36"/></svg></i><span>rocket<b>.io</b></span></a>
    <nav class="nav">${link('/?type=movie', 'Movies')}${link('/?type=event', 'Events')}${link('/?type=show', 'Shows')}${link('/dining', 'Dining', path === '/dining' || path.startsWith('/r/'))}${link('/bookings', 'My bookings', path === '/bookings')}</nav>`;
}

// ---------------- home ----------------
async function homePage() {
  const { titles } = await api.get('/api/catalog');
  let type = new URLSearchParams(location.search).get('type') || 'all', q = '';
  const feat = titles.find((t) => t.featured && t.type === 'movie') || titles[0];
  app.innerHTML = `
    <section class="hero" style="--c1:${feat.c1};--c2:${feat.c2}"><div class="in">
      <span class="tag">${typeLabel(feat.type)} · Now booking</span>
      <h1>${esc(feat.title)}</h1><p>${esc(feat.tagline)}</p>
      <a class="btn" href="/t/${feat.slug}" data-link>Pick your seat in 3D →</a></div></section>
    <div class="wrap">
      <div class="bar"><div class="tabs" role="group" aria-label="Filter by type"></div>
        <input class="search" type="search" placeholder="Search titles, genres…" aria-label="Search" /></div>
      <div class="grid" id="grid"></div></div>`;
  const tabs = app.querySelector('.tabs'), grid = app.querySelector('#grid');
  const paint = () => {
    tabs.innerHTML = [['all', 'All'], ['movie', 'Movies'], ['event', 'Events'], ['show', 'Shows']].map(([k, l]) => `<button data-k="${k}" aria-pressed="${type === k}">${l}</button>`).join('');
    const list = titles.filter((t) => (type === 'all' || t.type === type) && (!q || `${t.title} ${t.genre} ${t.tagline}`.toLowerCase().includes(q)));
    grid.innerHTML = list.length ? list.map((t) => `<a class="card" href="/t/${t.slug}" data-link>${poster(t)}<div class="meta"><h3>${esc(t.title)}</h3>
      <div class="muted small">${esc(t.genre)} · ${t.duration_min} min</div>
      <div class="small" style="margin-top:8px">From <b>${money(t.from_price)}</b> · Next ${fmtDay(t.next_at, serverNow)} ${fmtTime(t.next_at)}</div></div></a>`).join('') : '<p class="muted">Nothing matches your search.</p>';
  };
  tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { type = b.dataset.k; paint(); } });
  app.querySelector('.search').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); paint(); });
  paint();
}

// ---------------- title ----------------
async function titlePage(slug) {
  const [{ title: t }, { showtimes }] = await Promise.all([api.get(`/api/titles/${slug}`), api.get(`/api/titles/${slug}/showtimes`)]);
  const dates = [...new Set(showtimes.map((s) => s.starts_at.slice(0, 10)))];
  let day = dates[0];
  app.innerHTML = `<div class="wrap"><div class="detail">
    <div>${poster(t)}</div>
    <div><span class="chip">${typeLabel(t.type)}</span><h1>${esc(t.title)}</h1>
      <p class="muted" style="font-size:18px;margin:0">${esc(t.tagline)}</p>
      <div class="pills"><span class="chip">${esc(t.genre)}</span><span class="chip">${t.duration_min} min</span><span class="chip">${esc(t.rating)}</span></div>
      <p style="max-width:62ch;line-height:1.6">${esc(t.description)}</p><p class="muted small">${esc(t.credits)}</p>
      <h3 style="margin:28px 0 0">Choose a date</h3><div class="dates" id="dates"></div><div class="shows" id="shows"></div></div></div></div>`;
  const paint = () => {
    app.querySelector('#dates').innerHTML = dates.map((d) => `<button class="dchip" data-d="${d}" aria-pressed="${d === day}"><small>${fmtDay(d, serverNow)}</small><b>${fmtLong(d, true)}</b></button>`).join('');
    app.querySelector('#shows').innerHTML = showtimes.filter((s) => s.starts_at.startsWith(day)).map((s) => {
      const pct = s.available / s.total, off = s.available === 0;
      return `<div class="show ${off ? 'off' : ''}"><div class="t">${fmtTime(s.starts_at)}</div>
        <div><div>${esc(s.venue_name)}</div><div class="muted small">${money(s.price_from)}${s.price_to !== s.price_from ? ' – ' + money(s.price_to) : ''} · ${off ? 'Sold out' : s.available + ' seats left'}</div>
        <div class="avail"><i class="${pct < 0.1 ? 'vlow' : pct < 0.25 ? 'low' : ''}" style="width:${Math.max(3, pct * 100)}%"></i></div></div>
        ${off ? '<span class="chip">Sold out</span>' : `<a class="btn" href="/book/${s.id}" data-link>Select seats</a>`}</div>`;
    }).join('');
  };
  app.querySelector('#dates').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) { day = b.dataset.d; paint(); } });
  paint();
}

// ---------------- booking (3D) ----------------
async function bookPage(idStr) {
  const id = Number(idStr), SID = sessionId();
  const data = await api.get(`/api/showtimes/${id}`);
  const { showtimes } = await api.get(`/api/titles/${data.title.slug}/showtimes`);
  const { title: t, venue, limits } = data, L = venue.layout, classes = L.classes;
  const st = { selected: [], count: 2, hold: null, step: 'select', timer: null, error: '', busy: false };
  const price = (cls) => Math.round(data.showtime.base_price * classes[cls].mult);
  const seatName = (s) => `${s.section === 'Auditorium' ? '' : s.section + ' · '}Row ${s.row} · Seat ${s.number}`;
  const short = (s) => `${s.section === 'Auditorium' ? '' : s.section.replace('Lower ', 'L ').replace(' Ring', '') + ' '}${s.row}${s.number}`;
  const dates = [...new Set(showtimes.map((s) => s.starts_at.slice(0, 10)))];
  const day = data.showtime.starts_at.slice(0, 10), here = data.showtime.starts_at;

  app.innerHTML = `<div class="book">
    <div class="stage" id="stage"><canvas id="cv" aria-label="3D seat map. Drag to look around, scroll to zoom, click a seat to select it."></canvas>
      <div class="tools"><button class="tbtn" data-a="overview">⌂ Overview</button><button class="tbtn" data-a="seatview" disabled>👁 View from my seat</button><button class="tbtn" data-a="tour">✦ Tour the ${venue.kind === 'cinema' ? 'auditorium' : venue.kind}</button><span class="sp"></span>
        <button class="tbtn sq" data-a="zin" aria-label="Zoom in">+</button><button class="tbtn sq" data-a="zout" aria-label="Zoom out">−</button><button class="tbtn sq" data-a="full" aria-label="Fullscreen">⛶</button></div>
      <div class="hint">Drag to look around · scroll to zoom · click a seat</div>
      <div class="legend" id="legend"></div><div class="tip" id="tip" hidden></div></div>
    <aside class="side" id="side"></aside></div>`;
  const canvas = app.querySelector('#cv'), stage = app.querySelector('#stage'), side = app.querySelector('#side'), tip = app.querySelector('#tip');
  app.querySelector('#legend').innerHTML = Object.entries(classes).map(([n, c]) => `<div><i class="sw" style="background:${c.color}"></i>${esc(n)} <span class="muted" style="margin-left:auto">${money(price(n))}</span></div>`).join('')
    + `<div><i class="sw" style="background:#37ffa0"></i>Selected</div><div><i class="sw" style="background:#2b2e38"></i>Unavailable</div>`;

  let aud;
  try { aud = new Auditorium(canvas, data, { onSeatClick: (s) => toggle(s), onHover: (s, p) => hover(s, p) }); }
  catch (e) { stage.innerHTML = `<div class="loading" style="height:100%">3D view needs WebGL2 (${esc(e.message)}). Use “Choose from the map” instead.</div>`; }
  const seatById = new Map(data.seats.map((r) => [r[0], { id: r[0], section: r[1], row: r[2], number: r[3], x: r[4], y: r[5], z: r[6], cls: r[8], status: r[9] || null }]));
  const bookedByOthers = (s) => s.status === 'booked' || (s.status === 'held' && !mine().has(s.id));
  const mine = () => new Set([...(st.hold?.lines.map((l) => l.id) || []), ...(st.pending || [])]);

  function hover(s, p) {
    if (!s || !p) { tip.hidden = true; return; }
    const un = bookedByOthers(s) && !st.selected.includes(s.id);
    tip.hidden = false; tip.style.left = p.x + 'px'; tip.style.top = p.y + 'px';
    tip.innerHTML = `<b>${esc(seatName(s))}</b>${esc(s.cls)} · ${un ? '<span style="color:var(--bad)">Unavailable</span>' : money(price(s.cls))}`;
  }

  // --- selection ---
  function setSelected(ids) { st.selected = ids; aud?.setSelected(ids); renderSide(); mapRefresh?.(); }
  function toggle(a) {
    const s = seatById.get(a.id);
    if (st.step !== 'select') return toast('Release your hold first to change seats', 'bad');
    if (!data.showtime.bookable) return toast('This showtime has already started', 'bad');
    if (st.selected.includes(s.id)) return setSelected(st.selected.filter((x) => x !== s.id));
    if (bookedByOthers(s)) return toast('That seat is not available', 'bad');
    if (st.selected.length >= limits.maxSeats) return toast(`Maximum ${limits.maxSeats} seats per booking`, 'bad');
    if (st.selected.length >= st.count) st.count = st.selected.length + 1;
    setSelected([...st.selected, s.id]);
  }
  function setStatus(seatId, status) {
    const s = seatById.get(seatId); if (!s) return; s.status = status; aud?.setStatus(seatId, status);
    if (st.selected.includes(seatId) && status && !mine().has(seatId)) { st.selected = st.selected.filter((x) => x !== seatId); aud?.setSelected(st.selected); toast(`Seat ${short(s)} was just taken`, 'bad'); renderSide(); }
    mapRefresh?.(); updateAvail();
  }
  const freeCount = () => [...seatById.values()].filter((s) => !s.status).length;
  const updateAvail = () => { const el = side.querySelector('#left'); if (el) el.textContent = `${freeCount()} seats left`; };

  // --- live updates (SSE) ---
  const es = new EventSource(`/api/showtimes/${id}/stream`);
  es.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'seats') for (const [sid, status] of m.seats) setStatus(sid, status); };

  // --- side panel ---
  function renderSide() {
    const lines = st.selected.map((sid) => seatById.get(sid)), sub = lines.reduce((a, s) => a + price(s.cls), 0), fee = Math.round(sub * limits.feeRate);
    const times = showtimes.filter((s) => s.starts_at.startsWith(day));
    const head = `<div class="mini">${poster(t, 'mini')}<div><h2>${esc(t.title)}</h2><div class="muted small">${esc(t.genre)} · ${t.duration_min} min · ${esc(t.rating)}</div><div class="muted small">${esc(venue.name)}</div></div></div>`;
    if (st.step === 'checkout') {
      const h = st.hold, left = Math.max(0, Math.round((h.expiresAt - Date.now()) / 1000)), saved = JSON.parse(localStorage.getItem('rkt.contact') || '{}');
      side.innerHTML = head + `<div class="step"><h4><span>03</span>Your details</h4>
        <div class="timer"><span>Seats held for</span><b id="clock">${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b></div>
        <div class="seatlist">${h.lines.map((l) => `<span class="seatpill">${esc(l.label)} · ${money(l.price)}</span>`).join('')}</div></div>
      <form id="pay" novalidate><label class="field">Full name<input name="name" autocomplete="name" required value="${esc(saved.name || '')}" /></label>
        <label class="field">Email (your tickets are sent here)<input name="email" type="email" autocomplete="email" required value="${esc(saved.email || '')}" /></label>
        <label class="field">Phone (optional)<input name="phone" type="tel" autocomplete="tel" value="${esc(saved.phone || '')}" /></label>
        <div class="totals"><div><span>Tickets (${h.lines.length})</span><span>${money(h.subtotal)}</span></div><div><span>Booking fee</span><span>${money(h.fee)}</span></div><div class="grand"><span>Total</span><span>${money(h.total)}</span></div></div>
        <div class="err" id="err">${esc(st.error)}</div>
        <button class="btn block" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Processing…' : `Pay ${money(h.total)} (demo)`}</button>
        <button type="button" class="btn ghost block" style="margin-top:10px" data-a="release">← Change seats</button>
        <p class="muted small">Demo build: no real payment is taken. A payment provider plugs in at <code>POST /api/bookings</code>.</p></form>`;
      return;
    }
    side.innerHTML = head + `
      <div class="step"><h4><span>01</span>Show date</h4><div class="row">${dates.map((d) => `<button class="dchip" data-day="${d}" aria-pressed="${d === day}"><small>${fmtDay(d, serverNow)}</small><b>${fmtLong(d, true)}</b></button>`).join('')}</div></div>
      <div class="step"><h4><span>02</span>Showtime</h4><div class="row">${times.map((s) => `<button class="tchip" data-go="${s.id}" aria-pressed="${s.starts_at === here}">${fmtTime(s.starts_at)}<small>${s.available} left</small></button>`).join('')}</div></div>
      <div class="step"><h4><span>03</span>Choose your seats <span class="muted" id="left" style="float:right;text-transform:none;letter-spacing:0;margin:0">${freeCount()} seats left</span></h4>
        <div class="row" style="align-items:center;justify-content:space-between"><div class="stepper"><button data-a="dec" aria-label="Fewer tickets">−</button><span>${st.count}</span><button data-a="inc" aria-label="More tickets">+</button></div>
          <button class="btn ghost sm" data-a="best">★ Best available</button><button class="btn ghost sm" data-a="map">Choose from the map</button></div>
        <div class="seatlist">${lines.length ? lines.map((s) => `<span class="seatpill">${esc(short(s))} · ${money(price(s.cls))}<button data-rm="${s.id}" aria-label="Remove seat ${esc(short(s))}">×</button></span>`).join('') : '<span class="muted small">Click seats in the 3D view or use “Best available”.</span>'}</div></div>
      ${data.showtime.bookable ? '' : '<div class="banner-warn">This showtime has already started.</div>'}
      <div class="totals"><div><span>Tickets (${lines.length})</span><span>${money(sub)}</span></div><div><span>Booking fee (${Math.round(limits.feeRate * 100)}%)</span><span>${money(fee)}</span></div><div class="grand"><span>Total</span><span>${money(sub + fee)}</span></div></div>
      <div class="err" id="err">${esc(st.error)}</div>
      <button class="btn block" data-a="hold" ${lines.length && !st.busy && data.showtime.bookable ? '' : 'disabled'}>${st.busy ? 'Holding seats…' : 'Hold seats & continue'}</button>`;
    app.querySelector('[data-a="seatview"]').disabled = !lines.length;
  }

  async function holdSeats() {
    st.busy = true; st.error = ''; st.pending = new Set(st.selected); renderSide();
    try {
      const h = await api.post(`/api/showtimes/${id}/hold`, { sessionId: SID, seatIds: st.selected });
      st.hold = h; st.step = 'checkout'; st.pending = null;
      clearInterval(st.timer);
      st.timer = setInterval(() => {
        const left = Math.round((h.expiresAt - Date.now()) / 1000), c = side.querySelector('#clock');
        if (c) c.textContent = `${Math.floor(Math.max(0, left) / 60)}:${String(Math.max(0, left) % 60).padStart(2, '0')}`;
        if (left <= 0) { clearInterval(st.timer); expired(); }
      }, 1000);
      aud?.viewFromSeat(st.selected[0]);
    } catch (e) {
      st.pending = null; st.error = e.message;
      if (e.data?.unavailable) { for (const sid of e.data.unavailable) { const s = seatById.get(sid); if (s && !s.status) { s.status = 'held'; aud?.setStatus(sid, 'held'); } } setSelected(st.selected.filter((x) => !e.data.unavailable.includes(x))); }
    }
    st.busy = false; renderSide();
  }
  function expired() { st.hold = null; st.step = 'select'; toast('Your hold expired — please choose your seats again', 'bad'); aud?.overview(); renderSide(); }
  async function releaseHold(silent) {
    clearInterval(st.timer);
    const h = st.hold; st.hold = null; st.step = 'select';
    if (h) { try { await api.del(`/api/holds/${h.holdId}?sessionId=${encodeURIComponent(SID)}`); } catch {} }
    if (!silent) { aud?.overview(); renderSide(); }
  }

  side.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.day) { const pick = showtimes.filter((s) => s.starts_at.startsWith(b.dataset.day)); const same = pick.find((s) => s.starts_at.slice(11) === here.slice(11)) || pick[0]; if (same && same.id !== id) go(`/book/${same.id}`); }
    else if (b.dataset.go) { if (Number(b.dataset.go) !== id) go(`/book/${b.dataset.go}`); }
    else if (b.dataset.rm) setSelected(st.selected.filter((x) => x !== Number(b.dataset.rm)));
    else if (b.dataset.a === 'inc') { st.count = Math.min(limits.maxSeats, st.count + 1); renderSide(); }
    else if (b.dataset.a === 'dec') { st.count = Math.max(1, st.count - 1); if (st.selected.length > st.count) setSelected(st.selected.slice(0, st.count)); else renderSide(); }
    else if (b.dataset.a === 'best') {
      const pick = bestAvailable([...seatById.values()], st.count, mine(), classes);
      if (!pick) return toast('No block of seats that size is free — try fewer tickets or the map', 'bad');
      setSelected(pick); aud?.viewFromSeat(pick[0]);
    } else if (b.dataset.a === 'map') openMap();
    else if (b.dataset.a === 'hold') holdSeats();
    else if (b.dataset.a === 'release') releaseHold();
  });
  side.addEventListener('submit', async (e) => {
    e.preventDefault(); if (e.target.id !== 'pay' || st.busy) return;
    const f = Object.fromEntries(new FormData(e.target)); st.busy = true; st.error = ''; renderSide();
    try {
      localStorage.setItem('rkt.contact', JSON.stringify(f));
      const r = await api.post('/api/bookings', { holdId: st.hold.holdId, sessionId: SID, ...f });
      st.hold = null; clearInterval(st.timer); go(`/ticket/${r.booking.ref}?email=${encodeURIComponent(r.booking.email)}&new=1`);
    } catch (err) { st.busy = false; st.error = err.message; if (err.status === 410) return expired(); renderSide(); }
  });
  app.querySelector('.tools').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a || !aud) return;
    if (a === 'overview') aud.overview(); else if (a === 'zin') aud.engine.zoom(0.8); else if (a === 'zout') aud.engine.zoom(1.25);
    else if (a === 'seatview' && st.selected.length) aud.viewFromSeat(st.selected[0]);
    else if (a === 'tour') aud.tour();
    else if (a === 'full') (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen?.());
  });
  canvas.addEventListener('pointerdown', () => aud?.stopTour());

  // --- 2D map modal ---
  let mapRefresh = null;
  function openMap() {
    const m = seatMapModal({
      title: t.title, when: `${fmtLong(day)} · ${fmtTime(here)}`, layout: L, seats: [...seatById.values()], classes,
      isSelected: (sid) => st.selected.includes(sid), isBlocked: (s) => bookedByOthers(s) && !st.selected.includes(s.id),
      onToggle: (s) => toggle(s), count: () => st.selected.length, locked: () => st.step !== 'select',
      onClose: () => { mapRefresh = null; },
    });
    mapRefresh = m.refresh;
  }

  renderSide();
  return () => { es.close(); clearInterval(st.timer); aud?.destroy(); document.querySelector('.modal')?.remove(); if (st.hold) { fetch(`/api/holds/${st.hold.holdId}?sessionId=${encodeURIComponent(SID)}`, { method: 'DELETE', keepalive: true }); } };
}

// ---------------- ticket ----------------
async function ticketPage(ref) {
  const qs = new URLSearchParams(location.search), email = qs.get('email') || '';
  let d = await api.get(`/api/bookings/${ref}?email=${encodeURIComponent(email)}`);
  const paint = () => {
    const { booking: b, title: t, venue: v, showtime: s } = d, cancelled = b.status === 'cancelled';
    app.innerHTML = `<div class="wrap">
      ${qs.get('new') && !cancelled ? '<div class="panel" style="max-width:760px;margin:0 auto 20px;border-color:var(--ok)"><b>You’re going! 🎉</b> <span class="muted">Booking confirmed — a confirmation would be emailed to ' + esc(b.email) + ' in production.</span></div>' : ''}
      <div class="ticket">${poster(t)}<div class="body"><span class="status ${cancelled ? 'cancelled' : ''}">${cancelled ? 'Cancelled' : 'Confirmed'}</span>
        <h1>${esc(t.title)}</h1>
        <dl><dt>When</dt><dd>${fmtLong(s.starts_at.slice(0, 10))} · ${fmtTime(s.starts_at)}</dd><dt>Where</dt><dd>${esc(v.name)}, ${esc(v.city)}</dd>
        <dt>Seats</dt><dd>${b.seats.map((x) => esc(x.label)).join(', ')}</dd><dt>Name</dt><dd>${esc(b.name)}</dd>
        <dt>Total paid</dt><dd>${money(b.total)} <span class="muted small">(incl. ${money(b.fee)} fee)</span></dd></dl>
        <div class="ref" aria-label="Booking reference">${esc(b.ref)}</div><p class="muted small">Show this reference and your email at the door.</p>
        <div class="row noprint" style="margin-top:14px"><button class="btn sm" data-a="print">Print</button>${cancelled ? '' : '<button class="btn ghost sm" data-a="ics">Add to calendar</button>'}
        ${b.cancellable ? '<button class="btn ghost sm" data-a="cancel">Cancel booking</button>' : ''}<a class="btn ghost sm" href="/" data-link>Book more</a></div></div></div></div>`;
  };
  paint();
  const onClick = async (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'print') print();
    else if (a === 'ics') { const blob = new Blob([icsFor(d)], { type: 'text/calendar' }), l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = `${d.booking.ref}.ics`; l.click(); }
    else if (a === 'cancel' && confirm('Cancel this booking? Your seats will be released and refunded.')) {
      try { d = await api.post(`/api/bookings/${ref}/cancel`, { email }); toast(`Cancelled — ${money(d.refunded)} refunded`, 'ok'); paint(); } catch (err) { toast(err.message, 'bad'); }
    }
  };
  app.addEventListener('click', onClick);
  return () => app.removeEventListener('click', onClick);
}

async function lookupPage() {
  app.innerHTML = `<div class="wrap" style="max-width:520px"><h1>My bookings</h1><p class="muted">Enter your booking reference and the email you booked with.</p>
    <form class="panel" id="f"><label class="field">Booking reference<input name="ref" placeholder="RKT-… or TBL-…" required /></label>
    <label class="field">Email<input name="email" type="email" required /></label><div class="err" id="err"></div><button class="btn block">Find booking</button></form></div>`;
  app.querySelector('#f').addEventListener('submit', async (e) => {
    e.preventDefault(); const { ref, email } = Object.fromEntries(new FormData(e.target));
    try {
      const R = ref.trim().toUpperCase(), table = R.startsWith('TBL-');
      await api.get(`/api/${table ? 'reservations' : 'bookings'}/${encodeURIComponent(R)}?email=${encodeURIComponent(email.trim())}`);
      go(`/${table ? 'reservation' : 'ticket'}/${R}?email=${encodeURIComponent(email.trim())}`);
    }
    catch (err) { app.querySelector('#err').textContent = err.message; }
  });
}

async function adminPage() {
  app.innerHTML = `<div class="wrap"><h1>Admin</h1><form class="row" id="k"><input class="search" style="margin:0" type="password" name="key" placeholder="Admin key" value="${esc(sessionStorage.getItem('rkt.admin') || '')}" /><button class="btn sm">Load</button></form><div id="out"></div></div>`;
  const load = async (key) => {
    try {
      const s = await api.get('/api/admin/stats', { 'x-admin-key': key }); sessionStorage.setItem('rkt.admin', key);
      app.querySelector('#out').innerHTML = `<div class="admin-grid"><div class="panel stat"><span class="muted">Bookings</span><b>${s.totals.bookings}</b></div><div class="panel stat"><span class="muted">Revenue</span><b>${money(s.totals.revenue)}</b></div><div class="panel stat"><span class="muted">Live holds</span><b>${s.liveHolds}</b></div>
        ${s.byType.map((x) => `<div class="panel stat"><span class="muted">${typeLabel(x.type)}s</span><b>${money(x.revenue)}</b><span class="muted small">${x.bookings} bookings</span></div>`).join('')}</div>
        <div class="panel"><table><tr><th>Ref</th><th>Customer</th><th>Title</th><th>Show</th><th>Total</th><th>Status</th></tr>${s.recent.map((r) => `<tr><td>${esc(r.ref)}</td><td>${esc(r.name)}<br><span class="muted small">${esc(r.email)}</span></td><td>${esc(r.title)}</td><td>${esc(r.starts_at)}</td><td>${money(r.total)}</td><td>${esc(r.status)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No bookings yet.</td></tr>'}</table></div><div id="rest"></div>`;
      dining.restaurantsAdmin(ctx, app.querySelector('#rest'), key);
    } catch (e) { app.querySelector('#out').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  app.querySelector('#k').addEventListener('submit', (e) => { e.preventDefault(); load(new FormData(e.target).get('key')); });
  const saved = sessionStorage.getItem('rkt.admin'); if (saved) load(saved);
}

api.get('/api/health').then((h) => { serverNow = h.now; }).catch(() => {}).finally(render);
