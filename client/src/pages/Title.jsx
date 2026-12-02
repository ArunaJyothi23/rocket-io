import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { money, typeLabel, fmtDay, fmtTime, fmtLong } from '../util.js';
import Poster from '../components/Poster.jsx';
import { useLoad, Status } from './useLoad.jsx';

export default function Title({ now }) {
  const { slug } = useParams();
  const state = useLoad(() => Promise.all([api.get(`/api/titles/${slug}`), api.get(`/api/titles/${slug}/showtimes`)]), [slug]);
  const [pick, setPick] = useState(null);
  if (state.loading || state.error) return <Status state={state} />;
  const [{ title: t }, { showtimes }] = state.data;
  const dates = [...new Set(showtimes.map((s) => s.starts_at.slice(0, 10)))];
  const day = pick && dates.includes(pick) ? pick : dates[0];
  return (
    <div className="wrap">
      <div className="detail">
        <div><Poster t={t} /></div>
        <div>
          <span className="chip">{typeLabel(t.type)}</span>
          <h1>{t.title}</h1>
          <p className="muted" style={{ fontSize: 18, margin: 0 }}>{t.tagline}</p>
          <div className="pills"><span className="chip">{t.genre}</span><span className="chip">{t.duration_min} min</span><span className="chip">{t.rating}</span></div>
          <p style={{ maxWidth: '62ch', lineHeight: 1.6 }}>{t.description}</p>
          <p className="muted small">{t.credits}</p>
          <h3 style={{ margin: '28px 0 0' }}>Choose a date</h3>
          <div className="dates">
            {dates.map((d) => (
              <button key={d} className="dchip" aria-pressed={d === day} onClick={() => setPick(d)}><small>{fmtDay(d, now)}</small><b>{fmtLong(d)}</b></button>
            ))}
          </div>
          <div className="shows">
            {showtimes.filter((s) => s.starts_at.startsWith(day)).map((s) => {
              const pct = s.available / s.total, off = s.available === 0;
              return (
                <div key={s.id} className={'show ' + (off ? 'off' : '')}>
                  <div className="t">{fmtTime(s.starts_at)}</div>
                  <div>
                    <div>{s.venue_name}</div>
                    <div className="muted small">{money(s.price_from)}{s.price_to !== s.price_from ? ' – ' + money(s.price_to) : ''} · {off ? 'Sold out' : s.available + ' seats left'}</div>
                    <div className="avail"><i className={pct < 0.1 ? 'vlow' : pct < 0.25 ? 'low' : ''} style={{ width: Math.max(3, pct * 100) + '%' }} /></div>
                  </div>
                  {off ? <span className="chip">Sold out</span> : <Link className="btn" to={`/book/${s.id}`}>Select seats</Link>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
