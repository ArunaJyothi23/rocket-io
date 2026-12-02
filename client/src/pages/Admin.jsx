import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { money, typeLabel } from '../util.js';

export default function Admin() {
  const [key, setKey] = useState(() => { try { return sessionStorage.getItem('rkt.admin') || ''; } catch { return ''; } });
  const [stats, setStats] = useState(null), [err, setErr] = useState('');
  const load = async (k) => {
    try {
      const s = await api.get('/api/admin/stats', { 'x-admin-key': k });
      try { sessionStorage.setItem('rkt.admin', k); } catch {}
      setStats(s); setErr('');
    } catch (e) { setStats(null); setErr(e.message); }
  };
  useEffect(() => { if (key) load(key); /* eslint-disable-next-line */ }, []);
  return (
    <div className="wrap">
      <h1>Admin</h1>
      <form className="row" onSubmit={(e) => { e.preventDefault(); load(key); }}>
        <input className="search" style={{ margin: 0 }} type="password" placeholder="Admin key" value={key} onChange={(e) => setKey(e.target.value)} />
        <button className="btn sm">Load</button>
      </form>
      {err && <p className="err">{err}</p>}
      {stats && (
        <>
          <div className="admin-grid">
            <div className="panel stat"><span className="muted">Bookings</span><b>{stats.totals.bookings}</b></div>
            <div className="panel stat"><span className="muted">Revenue</span><b>{money(stats.totals.revenue)}</b></div>
            <div className="panel stat"><span className="muted">Live holds</span><b>{stats.liveHolds}</b></div>
            {stats.byType.map((x) => <div key={x.type} className="panel stat"><span className="muted">{typeLabel(x.type)}s</span><b>{money(x.revenue)}</b><span className="muted small">{x.bookings} bookings</span></div>)}
          </div>
          <div className="panel">
            <table>
              <thead><tr><th>Ref</th><th>Customer</th><th>Title</th><th>Show</th><th>Total</th><th>Status</th></tr></thead>
              <tbody>
                {stats.recent.length ? stats.recent.map((r) => (
                  <tr key={r.ref}><td>{r.ref}</td><td>{r.name}<br /><span className="muted small">{r.email}</span></td><td>{r.title}</td><td>{r.starts_at}</td><td>{money(r.total)}</td><td>{r.status}</td></tr>
                )) : <tr><td colSpan="6" className="muted">No bookings yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
