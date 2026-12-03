import React, { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from './components/Toasts.jsx';
import { api } from './api.js';
import logoImg from './assets/logo.jpg';
import Home from './pages/Home.jsx';
import Title from './pages/Title.jsx';
import Book from './pages/Book.jsx';
import Ticket from './pages/Ticket.jsx';
import Lookup from './pages/Lookup.jsx';
import Admin from './pages/Admin.jsx';

function Top() {
  const { pathname } = useLocation();
  return (
    <header id="top" className="top">
      <Link className="logo" to="/" aria-label="Home">
        <img src={logoImg} alt="Logo" className="logo-img" />
      </Link>
      <nav className="nav">
        <Link to="/?type=movie">Movies</Link>
        <Link to="/?type=event">Events</Link>
        <Link to="/?type=show">Shows</Link>
        <a href="/dining">Dining</a>
        <NavLink to="/bookings" className={pathname === '/bookings' ? 'on' : ''}>My bookings</NavLink>
      </nav>
    </header>
  );
}

export default function App() {
  const [serverNow, setServerNow] = useState(null);
  useEffect(() => { api.get('/api/health').then((h) => setServerNow(h.now)).catch(() => {}); }, []);
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <ToastProvider>
      <Top />
      <main id="app">
        <Routes>
          <Route path="/" element={<Home now={serverNow} />} />
          <Route path="/t/:slug" element={<Title now={serverNow} />} />
          <Route path="/book/:id" element={<Book now={serverNow} />} />
          <Route path="/ticket/:ref" element={<Ticket />} />
          <Route path="/bookings" element={<Lookup />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<div className="wrap"><h1>Page not found</h1><Link className="btn" to="/">Back home</Link></div>} />
        </Routes>
      </main>
    </ToastProvider>
  );
}
