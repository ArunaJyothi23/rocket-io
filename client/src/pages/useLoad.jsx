import { useEffect, useState } from 'react';

/** Tiny data hook: runs fn() when deps change, exposes {data, error, loading}. Ignores stale responses. */
export function useLoad(fn, deps) {
  const [s, set] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    set({ data: null, error: null, loading: true });
    fn().then((data) => live && set({ data, error: null, loading: false }), (error) => live && set({ data: null, error, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return s;
}

export function Status({ state }) {
  if (state.loading) return <div className="loading">Loading…</div>;
  if (state.error) return <div className="wrap"><div className="panel"><h2>Something went wrong</h2><p className="muted">{state.error.message}</p></div></div>;
  return null;
}
