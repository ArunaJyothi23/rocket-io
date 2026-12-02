import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { money, fmtLong, fmtTime, icsFor } from '../util.js';
import Poster from '../components/Poster.jsx';
import { useToast } from '../components/Toasts.jsx';
import { useLoad, Status } from './useLoad.jsx';

export default function Ticket() {
  const { ref } = useParams();
  const [qs] = useSearchParams();
  const email = qs.get('email') || '', fresh = qs.get('new');
  const toast = useToast();
  const state = useLoad(() => api.get(`/api/bookings/${ref}?email=${encodeURIComponent(email)}`), [ref, email]);
  const [d, setD] = useState(null);
  useEffect(() => { if (state.data) setD(state.data); }, [state.data]);
  if (state.loading || state.error) return <Status state={state} />;
  if (!d) return null;
  const { booking: b, title: t, venue: v, showtime: s } = d, cancelled = b.status === 'cancelled';

  const cancel = async () => {
    if (!window.confirm('Cancel this booking? Your seats will be released and refunded.')) return;
    try { const r = await api.post(`/api/bookings/${ref}/cancel`, { email }); setD(r); toast(`Cancelled — ${money(r.refunded)} refunded`, 'ok'); }
    catch (e) { toast(e.message, 'bad'); }
  };
  const ics = () => {
    const url = URL.createObjectURL(new Blob([icsFor(d)], { type: 'text/calendar' }));
    const a = document.createElement('a'); a.href = url; a.download = `${b.ref}.ics`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="wrap">
      {fresh && !cancelled && (
        <div className="panel" style={{ maxWidth: 760, margin: '0 auto 20px', borderColor: 'var(--ok)' }}>
          <b>You’re going! 🎉</b> <span className="muted">Booking confirmed — a confirmation would be emailed to {b.email} in production.</span>
        </div>
      )}
      <div className="ticket">
        <Poster t={t} />
        <div className="body">
          <span className={'status ' + (cancelled ? 'cancelled' : '')}>{cancelled ? 'Cancelled' : 'Confirmed'}</span>
          <h1>{t.title}</h1>
          <dl>
            <dt>When</dt><dd>{fmtLong(s.starts_at.slice(0, 10))} · {fmtTime(s.starts_at)}</dd>
            <dt>Where</dt><dd>{v.name}, {v.city}</dd>
            <dt>Seats</dt><dd>{b.seats.map((x) => x.label).join(', ')}</dd>
            <dt>Name</dt><dd>{b.name}</dd>
            <dt>Total paid</dt><dd>{money(b.total)} <span className="muted small">(incl. {money(b.fee)} fee)</span></dd>
          </dl>
          <div className="ref" aria-label="Booking reference">{b.ref}</div>
          <p className="muted small">Show this reference and your email at the door.</p>
          <div className="row noprint" style={{ marginTop: 14 }}>
            <button className="btn sm" onClick={() => window.print()}>Print</button>
            {!cancelled && <button className="btn ghost sm" onClick={ics}>Add to calendar</button>}
            {b.cancellable && <button className="btn ghost sm" onClick={cancel}>Cancel booking</button>}
            <Link className="btn ghost sm" to="/">Book more</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
