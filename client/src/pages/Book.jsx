import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, apiUrl } from '../api.js';
import { money, fmtDay, fmtTime, fmtLong, sessionId, bestAvailable } from '../util.js';
import Poster from '../components/Poster.jsx';
import SeatMap from '../components/SeatMap.jsx';
import { useToast } from '../components/Toasts.jsx';
import { AuditoriumScene } from '../three/AuditoriumScene.js';
import { useLoad, Status } from './useLoad.jsx';

export default function Book({ now }) {
  const { id } = useParams();
  const state = useLoad(async () => {
    const data = await api.get(`/api/showtimes/${id}`);
    const { showtimes } = await api.get(`/api/titles/${data.title.slug}/showtimes`);
    return { data, showtimes };
  }, [id]);
  if (state.loading || state.error) return <Status state={state} />;
  // key => all booking state (selection, hold, scene) resets when the showtime changes
  return <BookInner key={id} id={Number(id)} {...state.data} now={now} />;
}

const seatName = (s) => `${s.section === 'Auditorium' ? '' : s.section + ' · '}Row ${s.row} · Seat ${s.number}`;
const short = (s) => `${s.section === 'Auditorium' ? '' : s.section.replace('Lower ', 'L ').replace(' Ring', '') + ' '}${s.row}${s.number}`;
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

function BookInner({ id, data, showtimes, now }) {
  const nav = useNavigate(), toast = useToast(), SID = useMemo(sessionId, []);
  const { title: t, venue, limits, showtime } = data, L = venue.layout, classes = L.classes;
  const price = (cls) => Math.round(showtime.base_price * classes[cls].mult);

  // Seat objects are mutated in place by live updates; `tick` re-renders when they change.
  const seatsRef = useRef(null);
  if (!seatsRef.current) seatsRef.current = new Map(data.seats.map((r) => [r[0], { id: r[0], section: r[1], row: r[2], number: r[3], x: r[4], y: r[5], z: r[6], yaw: r[7], cls: r[8], status: r[9] || null }]));
  const seatList = useMemo(() => [...seatsRef.current.values()], []);
  const [, tick] = useReducer((n) => n + 1, 0);

  const [selected, setSel] = useState([]);
  const [count, setCount] = useState(2);
  const [hold, setHold] = useState(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mapOpen, setMapOpen] = useState(false);
  const [tip, setTip] = useState(null);
  const [noGL, setNoGL] = useState('');

  const selRef = useRef(selected), holdRef = useRef(hold), pendingRef = useRef(null), sceneRef = useRef(null), toggleRef = useRef(() => {});
  holdRef.current = hold;
  const canvasRef = useRef(null), stageRef = useRef(null);

  const mine = () => new Set([...(holdRef.current?.lines.map((l) => l.id) || []), ...(pendingRef.current || [])]);
  const blockedByOthers = (s) => s.status === 'booked' || (s.status === 'held' && !mine().has(s.id));
  const commit = useCallback((ids) => { selRef.current = ids; setSel(ids); sceneRef.current?.setSelected(ids); }, []);
  const step = hold ? 'checkout' : 'select';

  // ---- 3D scene lifecycle ----
  useEffect(() => {
    let scene;
    try {
      scene = new AuditoriumScene(canvasRef.current, { layout: L, seats: seatList, title: data.title, time: fmtTime(showtime.starts_at) },
        { onSeat: (s) => toggleRef.current(s), onHover: (s, pos) => setTip(s && pos ? { s, pos } : null) });
      sceneRef.current = scene;
    } catch (e) { setNoGL(e.message || 'WebGL unavailable'); }
    return () => { scene?.destroy(); sceneRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- live seat updates ----
  useEffect(() => {
    const es = new EventSource(apiUrl(`/api/showtimes/${id}/stream`));
    es.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type !== 'seats') return;
      let dropped = null;
      for (const [sid, status] of m.seats) {
        const s = seatsRef.current.get(sid); if (!s) continue;
        s.status = status; sceneRef.current?.setStatus(sid, status);
        if (selRef.current.includes(sid) && status && !mine().has(sid)) { dropped = dropped || []; dropped.push(s); }
      }
      if (dropped) { commit(selRef.current.filter((x) => !dropped.some((d) => d.id === x))); toast(`Seat ${dropped.map(short).join(', ')} was just taken`, 'bad'); }
      tick();
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ---- hold countdown ----
  const expire = useCallback(() => { setHold(null); holdRef.current = null; toast('Your hold expired — please choose your seats again', 'bad'); sceneRef.current?.overview(); }, [toast]);
  useEffect(() => {
    if (!hold) return undefined;
    const upd = () => {
      const s = Math.round((hold.expiresAt - Date.now()) / 1000);
      if (s <= 0) { clearInterval(iv); expire(); } else setLeft(s);
    };
    const iv = setInterval(upd, 1000); upd();
    return () => clearInterval(iv);
  }, [hold, expire]);

  // ---- release the hold if the user leaves the page ----
  useEffect(() => () => {
    const h = holdRef.current;
    if (h) fetch(apiUrl(`/api/holds/${h.holdId}?sessionId=${encodeURIComponent(SID)}`), { method: 'DELETE', keepalive: true }).catch(() => {});
  }, [SID]);

  // ---- selection ----
  const toggle = (s) => {
    if (step !== 'select') return toast('Release your hold first to change seats', 'bad');
    if (!showtime.bookable) return toast('This showtime has already started', 'bad');
    if (selected.includes(s.id)) return commit(selected.filter((x) => x !== s.id));
    if (blockedByOthers(s)) return toast('That seat is not available', 'bad');
    if (selected.length >= limits.maxSeats) return toast(`Maximum ${limits.maxSeats} seats per booking`, 'bad');
    if (selected.length >= count) setCount(selected.length + 1);
    commit([...selected, s.id]);
  };
  toggleRef.current = toggle;

  const best = () => {
    const pick = bestAvailable(seatList, count, mine(), classes);
    if (!pick) return toast('No block of seats that size is free — try fewer tickets or the map', 'bad');
    commit(pick); sceneRef.current?.viewFromSeat(pick[0]);
  };

  async function holdSeats() {
    setBusy(true); setError(''); pendingRef.current = new Set(selected);
    try {
      const h = await api.post(`/api/showtimes/${id}/hold`, { sessionId: SID, seatIds: selected });
      holdRef.current = h; setHold(h); setLeft(Math.max(0, Math.round((h.expiresAt - Date.now()) / 1000)));
      sceneRef.current?.viewFromSeat(selected[0]);
    } catch (e) {
      setError(e.message);
      const un = e.data?.unavailable;
      if (un) {
        for (const sid of un) { const s = seatsRef.current.get(sid); if (s && !s.status) { s.status = 'held'; sceneRef.current?.setStatus(sid, 'held'); } }
        commit(selected.filter((x) => !un.includes(x)));
      }
    } finally { pendingRef.current = null; setBusy(false); tick(); }
  }
  async function release() {
    const h = hold; setHold(null); holdRef.current = null; sceneRef.current?.overview();
    if (h) { try { await api.del(`/api/holds/${h.holdId}?sessionId=${encodeURIComponent(SID)}`); } catch { /* hold may already be gone */ } }
  }
  async function pay(e) {
    e.preventDefault(); if (busy) return;
    const f = Object.fromEntries(new FormData(e.target));
    setBusy(true); setError('');
    try {
      try { localStorage.setItem('rkt.contact', JSON.stringify(f)); } catch { /* private mode */ }
      const r = await api.post('/api/bookings', { holdId: hold.holdId, sessionId: SID, ...f });
      holdRef.current = null; // booked: nothing to release on unmount
      nav(`/ticket/${r.booking.ref}?email=${encodeURIComponent(r.booking.email)}&new=1`);
    } catch (err) {
      setBusy(false); setError(err.message);
      if (err.status === 410) expire();
    }
  }

  const tool = (a) => {
    const sc = sceneRef.current; if (!sc) return;
    if (a === 'overview') sc.overview();
    else if (a === 'zin') sc.zoom(0.8);
    else if (a === 'zout') sc.zoom(1.25);
    else if (a === 'seatview' && selected.length) sc.viewFromSeat(selected[0]);
    else if (a === 'tour') sc.tour();
    else if (a === 'full') (document.fullscreenElement ? document.exitFullscreen() : stageRef.current?.requestFullscreen?.());
  };

  // ---- derived ----
  const lines = selected.map((sid) => seatsRef.current.get(sid)).filter(Boolean);
  const sub = lines.reduce((a, s) => a + price(s.cls), 0), fee = Math.round(sub * limits.feeRate);
  const free = seatList.filter((s) => !s.status).length;
  const dates = [...new Set(showtimes.map((s) => s.starts_at.slice(0, 10)))];
  const day = showtime.starts_at.slice(0, 10), here = showtime.starts_at;
  const times = showtimes.filter((s) => s.starts_at.startsWith(day));
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem('rkt.contact') || '{}'); } catch { return {}; } }, []);
  const goDay = (d) => { const pick = showtimes.filter((s) => s.starts_at.startsWith(d)); const same = pick.find((s) => s.starts_at.slice(11) === here.slice(11)) || pick[0]; if (same && same.id !== id) nav(`/book/${same.id}`); };
  const unavailableTip = tip && blockedByOthers(tip.s) && !selected.includes(tip.s.id);

  return (
    <div className="book">
      <div className="stage" ref={stageRef}>
        {noGL
          ? <div className="loading" style={{ height: '100%' }}>3D view needs WebGL ({noGL}). Use “Choose from the map” instead.</div>
          : <canvas ref={canvasRef} aria-label="3D seat map. Drag to look around, scroll to zoom, click a seat to select it." />}
        <div className="tools">
          <button className="tbtn" onClick={() => tool('overview')}>⌂ Overview</button>
          <button className="tbtn" disabled={!selected.length} onClick={() => tool('seatview')}>👁 View from my seat</button>
          <button className="tbtn" onClick={() => tool('tour')}>✦ Tour the {venue.kind === 'cinema' ? 'auditorium' : venue.kind}</button>
          <span className="sp" />
          <button className="tbtn sq" aria-label="Zoom in" onClick={() => tool('zin')}>+</button>
          <button className="tbtn sq" aria-label="Zoom out" onClick={() => tool('zout')}>−</button>
          <button className="tbtn sq" aria-label="Fullscreen" onClick={() => tool('full')}>⛶</button>
        </div>
        <div className="hint">Drag to look around · scroll to zoom · click a seat</div>
        <div className="legend">
          {Object.entries(classes).map(([n, c]) => <div key={n}><i className="sw" style={{ background: c.color }} />{n} <span className="muted" style={{ marginLeft: 'auto' }}>{money(price(n))}</span></div>)}
          <div><i className="sw" style={{ background: '#37ffa0' }} />Selected</div>
          <div><i className="sw" style={{ background: '#2b2e38' }} />Unavailable</div>
        </div>
        {tip && (
          <div className="tip" style={{ left: tip.pos.x, top: tip.pos.y }}>
            <b>{seatName(tip.s)}</b>{tip.s.cls} · {unavailableTip ? <span style={{ color: 'var(--bad)' }}>Unavailable</span> : money(price(tip.s.cls))}
          </div>
        )}
      </div>

      <aside className="side">
        <div className="mini">
          <Poster t={t} mini />
          <div><h2>{t.title}</h2><div className="muted small">{t.genre} · {t.duration_min} min · {t.rating}</div><div className="muted small">{venue.name}</div></div>
        </div>

        {step === 'checkout' ? (
          <>
            <div className="step">
              <h4><span>03</span>Your details</h4>
              <div className="timer"><span>Seats held for</span><b>{mmss(left)}</b></div>
              <div className="seatlist">{hold.lines.map((l) => <span key={l.id} className="seatpill">{l.label} · {money(l.price)}</span>)}</div>
            </div>
            <form onSubmit={pay} noValidate>
              <label className="field">Full name<input name="name" autoComplete="name" required defaultValue={saved.name || ''} /></label>
              <label className="field">Email (your tickets are sent here)<input name="email" type="email" autoComplete="email" required defaultValue={saved.email || ''} /></label>
              <label className="field">Phone (optional)<input name="phone" type="tel" autoComplete="tel" defaultValue={saved.phone || ''} /></label>
              <div className="totals">
                <div><span>Tickets ({hold.lines.length})</span><span>{money(hold.subtotal)}</span></div>
                <div><span>Booking fee</span><span>{money(hold.fee)}</span></div>
                <div className="grand"><span>Total</span><span>{money(hold.total)}</span></div>
              </div>
              <div className="err">{error}</div>
              <button className="btn block" disabled={busy}>{busy ? 'Processing…' : `Pay ${money(hold.total)} (demo)`}</button>
              <button type="button" className="btn ghost block" style={{ marginTop: 10 }} onClick={release}>← Change seats</button>
              <p className="muted small">Demo build: no real payment is taken. A payment provider plugs in at <code>POST /api/bookings</code>.</p>
            </form>
          </>
        ) : (
          <>
            <div className="step"><h4><span>01</span>Show date</h4>
              <div className="row">{dates.map((d) => <button key={d} className="dchip" aria-pressed={d === day} onClick={() => goDay(d)}><small>{fmtDay(d, now)}</small><b>{fmtLong(d)}</b></button>)}</div></div>
            <div className="step"><h4><span>02</span>Showtime</h4>
              <div className="row">{times.map((s) => <button key={s.id} className="tchip" aria-pressed={s.starts_at === here} onClick={() => s.id !== id && nav(`/book/${s.id}`)}>{fmtTime(s.starts_at)}<small>{s.available} left</small></button>)}</div></div>
            <div className="step">
              <h4><span>03</span>Choose your seats <span className="muted" style={{ float: 'right', textTransform: 'none', letterSpacing: 0, margin: 0 }}>{free} seats left</span></h4>
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <div className="stepper">
                  <button aria-label="Fewer tickets" onClick={() => { const n = Math.max(1, count - 1); setCount(n); if (selected.length > n) commit(selected.slice(0, n)); }}>−</button>
                  <span>{count}</span>
                  <button aria-label="More tickets" onClick={() => setCount(Math.min(limits.maxSeats, count + 1))}>+</button>
                </div>
                <button className="btn ghost sm" onClick={best}>★ Best available</button>
                <button className="btn ghost sm" onClick={() => setMapOpen(true)}>Choose from the map</button>
              </div>
              <div className="seatlist">
                {lines.length
                  ? lines.map((s) => <span key={s.id} className="seatpill">{short(s)} · {money(price(s.cls))}<button aria-label={`Remove seat ${short(s)}`} onClick={() => commit(selected.filter((x) => x !== s.id))}>×</button></span>)
                  : <span className="muted small">Click seats in the 3D view or use “Best available”.</span>}
              </div>
            </div>
            {!showtime.bookable && <div className="banner-warn">This showtime has already started.</div>}
            <div className="totals">
              <div><span>Tickets ({lines.length})</span><span>{money(sub)}</span></div>
              <div><span>Booking fee ({Math.round(limits.feeRate * 100)}%)</span><span>{money(fee)}</span></div>
              <div className="grand"><span>Total</span><span>{money(sub + fee)}</span></div>
            </div>
            <div className="err">{error}</div>
            <button className="btn block" disabled={!lines.length || busy || !showtime.bookable} onClick={holdSeats}>{busy ? 'Holding seats…' : 'Hold seats & continue'}</button>
          </>
        )}
      </aside>

      {mapOpen && (
        <SeatMap seats={seatList} layout={L} classes={classes} title={t.title} when={`${fmtLong(day)} · ${fmtTime(here)}`}
          selected={selected} isBlocked={blockedByOthers} onToggle={toggle} onClose={() => setMapOpen(false)} />
      )}
    </div>
  );
}
