// Venue-local clock helpers. All showtimes are stored as naive local 'YYYY-MM-DD HH:MM' strings.
export const TZ = process.env.APP_TZ || 'Europe/London';

export function nowLocal(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Minutes from now until a local showtime string (negative if in the past). */
export function minutesUntil(startsAt) {
  const a = Date.parse(startsAt.replace(' ', 'T') + ':00Z');
  const b = Date.parse(nowLocal().replace(' ', 'T') + ':00Z');
  return (a - b) / 60000;
}
