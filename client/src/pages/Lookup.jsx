import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

export default function Lookup() {
  const nav = useNavigate();
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    const ref = e.target.ref.value.trim(), email = e.target.email.value.trim();
    try {
      await api.get(`/api/bookings/${encodeURIComponent(ref)}?email=${encodeURIComponent(email)}`);
      nav(`/ticket/${ref.toUpperCase()}?email=${encodeURIComponent(email)}`);
    } catch (x) { setErr(x.message); }
  };
  return (
    <div className="wrap" style={{ maxWidth: 520 }}>
      <h1>My bookings</h1>
      <p className="muted">Enter your booking reference and the email you booked with.</p>
      <form className="panel" onSubmit={submit}>
        <label className="field">Booking reference<input name="ref" placeholder="RKT-1A2B3C4D" required /></label>
        <label className="field">Email<input name="email" type="email" required /></label>
        <div className="err">{err}</div>
        <button className="btn block">Find booking</button>
      </form>
    </div>
  );
}
