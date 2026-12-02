// Seeds venues, seat layouts, titles (movies / events / shows), showtimes and some pre-sold seats.
// Run: npm run seed   (wipes and recreates demo data)
import { db, tx } from './db.js';
import { cinemaLayout, theatreLayout, arenaLayout } from './layouts.js';
import { nowLocal } from './time.js';
import { seedRestaurants } from './seed-dining.js';

function rng(seed) { // mulberry32 - deterministic demo data
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const TITLES = [
  // movies
  ['movie', 'the-last-light', 'The Last Light', 'When the sun dims, humanity looks up.', 'As the sun begins to fade, a disgraced astronomer and a deep-sea pilot race to reach the one place on Earth where the light still holds.', 'Sci-Fi · Drama', 128, 'PG-13', 'Dir. Mara Ellison · Starring Idris Vale, Noor Haddad', '#ff7a1a', '#7b1e3a', 1],
  ['movie', 'midnight-protocol', 'Midnight Protocol', 'Trust no signal.', 'A cyber-forensics analyst discovers a message that was sent from her own terminal — three days before she wrote it.', 'Thriller', 112, '15', 'Dir. Jonas Reyes · Starring Kit Calloway, Amara Osei', '#2de2e6', '#0b1d4a', 0],
  ['movie', 'echoes-of-tomorrow', 'Echoes of Tomorrow', "Some memories haven't happened yet.", 'A grieving composer starts hearing music from her future, and every note leads her closer to a choice she cannot unmake.', 'Sci-Fi', 135, '12A', 'Dir. Lena Voss · Starring Theo Marchetti, Yuki Aoyama', '#9d6bff', '#1a0b3a', 1],
  ['movie', 'the-gilded-hour', 'The Gilded Hour', 'Every second has a price.', 'Paris, 1923. A clockmaker’s apprentice stumbles into a society that trades in stolen time.', 'Period Drama', 141, 'PG', 'Dir. Étienne Laurent · Starring Clara Voight, Marcus Bell', '#f5c542', '#4a2a0a', 0],
  ['movie', 'neon-harbor', 'Neon Harbor', 'The city never sleeps. Neither do its debts.', 'A night-shift ferry captain is pulled into a heist that will reshape the waterfront forever.', 'Crime', 118, '18', 'Dir. Ravi Menon · Starring Dax Holloway, Sofia Brandt', '#ff2e93', '#0a2a3a', 0],
  ['movie', 'wild-meridian', 'Wild Meridian', 'Follow the line at the edge of the map.', 'Two siblings follow their late grandfather’s survey notes across five continents.', 'Adventure', 124, 'PG', 'Dir. Tessa Kwan · Starring Leo Abara, Mina Petrova', '#3ddc97', '#0a3a2a', 0],
  ['movie', 'paper-moons', 'Paper Moons', 'A little light goes a long way.', 'A hand-folded paper crane and a lonely lighthouse keeper take on the longest night of the year.', 'Animation', 97, 'U', 'Dir. Hana Ito · Voices of Olu Bankole, Ines Duarte', '#ffd23f', '#2a3a8a', 0],
  ['movie', 'orbit-zero', 'Orbit Zero', 'No gravity. No backup.', 'A repair crew has 90 minutes to save a failing station before it falls out of orbit.', 'Action', 109, '12A', 'Dir. Cole Harrington · Starring Ana Torres, Wes Okafor', '#ff5a36', '#101830', 0],
  // events (arena)
  ['event', 'aurora-nights', 'Aurora Nights Festival', 'Three headliners. One sky of light.', 'A one-night electronic music festival with three headline acts, immersive visuals and a laser-lit finale.', 'Live Music', 180, 'All ages', 'Headliners: Halcyon Drive, Mirae, Vantablack Choir', '#5af2c8', '#2a1a6a', 1],
  ['event', 'neon-pulse-tour', 'Neon Pulse World Tour', 'The synth-pop spectacle of the year.', 'Platinum-selling synth-pop star Nova Reyes brings her record-breaking world tour to Rocket Arena.', 'Concert', 150, 'All ages', 'Nova Reyes with special guest Kairo', '#ff2e93', '#2a0a4a', 0],
  ['event', 'stand-up-spectacular', 'Stand-Up Spectacular', 'Five comedians. Zero filter.', 'An arena-sized night of stand-up from five of the funniest voices on the circuit.', 'Comedy', 135, '16+', 'Hosted by Danny Okoro', '#ffb703', '#3a1a0a', 0],
  ['event', 'symphony-under-stars', 'Symphony Under the Stars', 'Live orchestra. Full light show.', 'The Rocket Philharmonic performs cinematic favourites beneath a canopy of synchronised light.', 'Classical', 120, 'All ages', 'Conductor Elena Marchetti', '#7fb0ff', '#101a3a', 0],
  // shows (theatre)
  ['show', 'the-clockmakers-daughter', "The Clockmaker's Daughter", 'A new musical about time, love and brass gears.', 'Award-winning new musical about a girl who can stop time — for everyone but herself.', 'Musical', 150, 'PG', 'Book & lyrics by Iris Calder · Music by Tomas Wren', '#d4a017', '#3a0a14', 1],
  ['show', 'midsummer-reimagined', 'Midsummer, Reimagined', "Shakespeare's dream, electrified.", 'A neon-soaked, high-energy revival of the classic comedy of fairies, lovers and mistaken magic.', 'Play', 135, '12+', 'Directed by Priya Anand', '#b46bff', '#0a2a2a', 0],
  ['show', 'cabaret-nova', 'Cabaret Nova', 'Late-night glamour, reinvented.', 'Burlesque, jazz and razor-sharp wit in an intimate, high-voltage revue.', 'Cabaret', 120, '16+', 'Starring Vesper Lane & the Nova Players', '#ff3b5c', '#1a0a2a', 0],
  ['show', 'swan-lake-redux', 'Swan Lake Redux', 'Tchaikovsky meets contemporary dance.', 'A bold reinvention of the great ballet with a live score and a company of 40 dancers.', 'Ballet', 140, 'U', 'Rocket National Ballet', '#e8eefc', '#1a2a5a', 0],
];

const DAYS = 10;
const MOVIE_TIMES = ['13:00', '16:15', '19:00', '22:00'];

export function seed({ force = true } = {}) {
  if (force) {
    db.exec(`DELETE FROM showtime_seats; DELETE FROM bookings; DELETE FROM showtimes; DELETE FROM titles; DELETE FROM seats; DELETE FROM venues; DELETE FROM reservation_tables; DELETE FROM reservations; DELETE FROM restaurants;`);
  }
  tx(() => {
    const insVenue = db.prepare('INSERT INTO venues (id,name,kind,city,layout_json) VALUES (?,?,?,?,?)');
    const insSeat = db.prepare('INSERT INTO seats (venue_id,section,row_label,number,x,y,z,yaw,class) VALUES (?,?,?,?,?,?,?,?,?)');
    const venues = [
      [1, 'Lumiere Grand Cinema — Hall 1', 'cinema', 'London', cinemaLayout('Hall 1')],
      [2, 'Lumiere Grand Cinema — Hall 2', 'cinema', 'London', cinemaLayout('Hall 2')],
      [3, 'Rocket Theatre', 'theatre', 'London', theatreLayout()],
      [4, 'Rocket Arena', 'arena', 'London', arenaLayout()],
    ];
    for (const [id, name, kind, city, g] of venues) {
      insVenue.run(id, name, kind, city, JSON.stringify(g.layout));
      for (const s of g.seats) insSeat.run(id, s.section, s.row, s.number, s.x, s.y, s.z, s.yaw, s.cls);
    }

    const insTitle = db.prepare('INSERT INTO titles (type,slug,title,tagline,description,genre,duration_min,rating,credits,c1,c2,featured) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const t of TITLES) insTitle.run(...t);
    const ids = Object.fromEntries(db.prepare('SELECT id, slug, type FROM titles').all().map((r) => [r.slug, r]));
    const byType = (ty) => TITLES.filter((t) => t[0] === ty).map((t) => ids[t[1]].id);
    const movies = byType('movie'), events = byType('event'), shows = byType('show');

    const today = nowLocal().slice(0, 10);
    const now = nowLocal();
    const dayStr = (d) => { const dt = new Date(today + 'T12:00:00Z'); dt.setUTCDate(dt.getUTCDate() + d); return dt.toISOString().slice(0, 10); };
    const insShow = db.prepare('INSERT OR IGNORE INTO showtimes (title_id,venue_id,starts_at,base_price) VALUES (?,?,?,?)');
    const add = (title, venue, d, time, price) => { const at = `${dayStr(d)} ${time}`; if (at > now) insShow.run(title, venue, at, price); };

    for (let d = 0; d < DAYS; d++) {
      // 8 movies share 8 slots (2 halls x 4 times); rotate every day so every film plays each day at varying times.
      movies.forEach((m, i) => { const slot = (i + d) % 8, hall = 1 + Math.floor(slot / 4); add(m, hall, d, MOVIE_TIMES[slot % 4], hall === 1 ? 1250 : 1050); });
      // theatre: matinee + evening, 4 shows rotating
      add(shows[d % 4], 3, d, '14:30', 3000);
      add(shows[(d + 2) % 4], 3, d, '19:30', 3200);
      // arena: one event per evening, rotating
      add(events[d % 4], 4, d, '19:30', 3500);
    }

    // Pre-sold seats so the maps look alive (deterministic).
    const seatsByVenue = {};
    for (const s of db.prepare('SELECT id, venue_id, section, row_label, number FROM seats ORDER BY venue_id, section, row_label, number').all()) (seatsByVenue[s.venue_id] ||= []).push(s);
    const insSS = db.prepare("INSERT OR IGNORE INTO showtime_seats (showtime_id,seat_id,status) VALUES (?,?,'booked')");
    const rand = rng(2026);
    for (const st of db.prepare('SELECT id, venue_id FROM showtimes').all()) {
      const seats = seatsByVenue[st.venue_id];
      const target = Math.floor(seats.length * (0.08 + rand() * 0.5));
      let sold = 0, guard = 0;
      while (sold < target && guard++ < target * 4) {
        const start = Math.floor(rand() * seats.length), group = 1 + Math.floor(rand() * 4);
        for (let k = 0; k < group; k++) {
          const s = seats[start + k];
          if (!s || s.row_label !== seats[start].row_label || s.section !== seats[start].section) break;
          insSS.run(st.id, s.id); sold++;
        }
      }
    }
  });
  const c = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  return { venues: c('venues'), seats: c('seats'), titles: c('titles'), showtimes: c('showtimes'), preSold: c('showtime_seats'), ...seedRestaurants({ force }) };
}

export function ensureSeeded() {
  const n = db.prepare('SELECT COUNT(*) n FROM titles').get().n;
  if (!n) return seed({ force: false });
  if (!db.prepare('SELECT COUNT(*) n FROM restaurants').get().n) return seedRestaurants({ force: false }); // existing DB from before dining was added
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) console.log('Seeded:', seed());
