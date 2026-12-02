import React from 'react';
import { typeLabel } from '../util.js';

export default function Poster({ t, mini }) {
  return (
    <div className="poster" style={{ '--c1': t.c1, '--c2': t.c2 }}>
      {!mini && (<><span className="chip">{typeLabel(t.type)}</span><b>{t.title}</b></>)}
    </div>
  );
}
