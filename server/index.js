import { createApp } from './app.js';
import { ensureSeeded } from './seed.js';

const seeded = ensureSeeded();
if (seeded) console.log('First run - seeded demo data:', seeded);
const port = Number(process.env.PORT || 3000);
createApp().listen(port, () => console.log(`rocket.io running on http://localhost:${port}`));
