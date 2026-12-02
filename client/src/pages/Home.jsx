import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, } from '../api.js';
import { money, typeLabel, fmtDay, fmtTime } from '../util.js';
import Poster from '../components/Poster.jsx';
import { useLoad, Status } from './useLoad.jsx';

const TABS = [['all', 'All'], ['movie', 'Movies'], ['event', 'Events'], ['show', 'Shows']];

export default function Home({ now }) {
  const state = useLoad(() => api.get('/api/catalog'), []);
  const [params, setParams] = useSearchParams();
  const type = params.get('type') || 'all';
  const [q, setQ] = useState('');
  const titles = state.data?.titles || [];
  const list = useMemo(() => titles.filter((t) => (type === 'all' || t.type === type) && (!q || `${t.title} ${t.genre} ${t.tagline}`.toLowerCase().includes(q))), [titles, type, q]);
  if (state.loading || state.error) return <Status state={state} />;
  const feat = titles.find((t) => t.featured && t.type === 'movie') || titles[0];
  return (
    <>
      <section className="hero" style={{ '--c1': feat.c1, '--c2': feat.c2 }}>
        <div className="in">
          <span className="tag">{typeLabel(feat.type)} · Now booking</span>
          <h1>{feat.title}</h1>
          <p>{feat.tagline}</p>
          <Link className="btn" to={`/t/${feat.slug}`}>Pick your seat in 3D →</Link>
        </div>
      </section>
      <div className="wrap">
        <div className="bar">
          <div className="tabs" role="group" aria-label="Filter by type">
            {TABS.map(([k, l]) => <button key={k} aria-pressed={type === k} onClick={() => setParams(k === 'all' ? {} : { type: k })}>{l}</button>)}
          </div>
          <input className="search" type="search" placeholder="Search titles, genres…" aria-label="Search" onChange={(e) => setQ(e.target.value.trim().toLowerCase())} />
        </div>
        <div className="grid">
          {list.length ? list.map((t) => (
            <Link key={t.slug} className="card" to={`/t/${t.slug}`}>
              <Poster t={t} />
              <div className="meta">
                <h3>{t.title}</h3>
                <div className="muted small">{t.genre} · {t.duration_min} min</div>
                <div className="small" style={{ marginTop: 8 }}>From <b>{money(t.from_price)}</b> · Next {fmtDay(t.next_at, now)} {fmtTime(t.next_at)}</div>
              </div>
            </Link>
          )) : <p className="muted">Nothing matches your search.</p>}
        </div>
      </div>
    </>
  );
}
