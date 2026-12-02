import React, { useEffect, useMemo } from 'react';

const COL = { booked: '#2b2e38', held: '#9a6a1c', selected: '#37ffa0' };

/** 2D "Choose from the map" modal (top-down, stage at top). Pure view over props. */
export default function SeatMap({ seats, layout: L, classes, title, when, selected, isBlocked, onToggle, onClose }) {
  const R = 0.27, cinema = L.kind === 'cinema';
  const g = useMemo(() => {
    const xs = seats.map((s) => s.x), zs = seats.map((s) => s.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const pad = cinema ? 2 : 3, topPad = cinema ? 6 : 7;
    const vb = [minX - pad - 1.5, minZ - topPad, maxX - minX + 2 * pad + 3, maxZ - minZ + topPad + pad];
    const fw = Math.min(L.focal.w, (maxX - minX) * 0.9), fy = minZ - 4.2, rowEnds = new Map(), secs = new Map();
    for (const s of seats) {
      const k = s.section + '|' + s.row, r = rowEnds.get(k) || { a: s, b: s };
      if (s.x < r.a.x) r.a = s; if (s.x > r.b.x) r.b = s; rowEnds.set(k, r);
      const q = secs.get(s.section) || { x: 0, n: 0, top: s, bottom: s };
      q.x += s.x; q.n++; if (s.z < q.top.z) q.top = s; if (s.z > q.bottom.z) q.bottom = s; secs.set(s.section, q);
    }
    return { vb, fw, fy, rowEnds: [...rowEnds.values()], secs: [...secs.entries()] };
  }, [seats, L, cinema]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sel = new Set(selected);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Choose from the map" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'sheet ' + (cinema ? '' : 'wide')} style={cinema ? { width: 'min(680px,100%)' } : undefined}>
        <header>
          <div>
            <div className="muted small">Choose from the map</div>
            <h2>Your seat, your view</h2>
            <div className="muted small">{title} · {when} · {selected.length} selected seat{selected.length === 1 ? '' : 's'}</div>
          </div>
          <button className="x" aria-label="Close" onClick={onClose} autoFocus>✕</button>
        </header>
        <div className="map">
          <svg viewBox={g.vb.join(' ')} role="group" aria-label="Seat map">
            <path d={`M ${-g.fw / 2} ${g.fy} Q 0 ${g.fy - 1.6} ${g.fw / 2} ${g.fy}`} fill="none" stroke="#f2c46d" strokeWidth=".25" strokeLinecap="round" />
            <text x="0" y={g.fy + 1.4} textAnchor="middle" fontSize={cinema ? 0.8 : 1.1} letterSpacing=".2">{L.focal.type === 'screen' ? 'CINEMA SCREEN' : 'STAGE'}</text>
            {seats.map((s) => {
              const isSel = sel.has(s.id), blocked = isBlocked(s) && !isSel;
              const fill = isSel ? COL.selected : blocked ? (s.status === 'held' ? COL.held : COL.booked) : classes[s.cls].color;
              return (
                <circle key={s.id} cx={s.x} cy={s.z} r={R} fill={fill} opacity={blocked ? 0.9 : 1}
                  stroke={isSel ? '#fff' : undefined} strokeWidth={isSel ? 0.12 : undefined}
                  style={{ cursor: blocked ? 'not-allowed' : 'pointer' }} onClick={() => onToggle(s)}>
                  <title>{(s.section === 'Auditorium' ? '' : s.section + ' ') + s.row + s.number}</title>
                </circle>
              );
            })}
            {cinema && seats.map((s) => <text key={'n' + s.id} x={s.x} y={s.z + 0.1} textAnchor="middle" fontSize=".28" style={{ fill: '#fff', opacity: 0.85, pointerEvents: 'none' }}>{s.number}</text>)}
            {cinema
              ? g.rowEnds.map((r) => (
                  <g key={r.a.row}>
                    <text x={r.a.x - 0.9} y={r.a.z + 0.14} textAnchor="end" fontSize=".45">{r.a.row}</text>
                    <text x={r.b.x + 0.9} y={r.b.z + 0.14} fontSize=".45">{r.a.row}</text>
                  </g>))
              : g.secs.map(([n, q]) => {
                  const central = Math.abs(q.x / q.n) < 3;
                  return <text key={n} x={central ? q.x / q.n : q.top.x} y={central ? q.bottom.z + 1.4 : q.top.z - 1.6} textAnchor="middle" fontSize="0.95" letterSpacing=".1" style={{ opacity: 0.85 }}>{n.toUpperCase()}</text>;
                })}
          </svg>
        </div>
        <div className="row small" style={{ marginTop: 12, gap: 16 }}>
          {Object.entries(classes).map(([n, c]) => <span key={n}><i className="sw" style={{ background: c.color, display: 'inline-block' }} /> {n}</span>)}
          <span><i className="sw" style={{ background: COL.selected, display: 'inline-block' }} /> Selected</span>
          <span><i className="sw" style={{ background: COL.booked, display: 'inline-block' }} /> Unavailable</span>
          <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
