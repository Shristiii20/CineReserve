// Fires many IDENTICAL "create show" requests at the same instant and checks that the
// database lets exactly ONE of them through.
//
//   node tests/concurrency/schedule-race.js          (10 parallel requests)
//   node tests/concurrency/schedule-race.js 25       (25 parallel requests)
//
// Needs the server running and the demo data seeded (owner@cinereserve.test).
// It cleans up after itself by cancelling the show it created.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const EMAIL = process.env.OWNER_EMAIL || 'owner@cinereserve.test';
const PASSWORD = process.env.OWNER_PASSWORD || 'Password@123';

let cookieHeader = '';

async function api(path, options = {}) {
  const response = await fetch(BASE_URL + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

async function login() {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });

  if (!response.ok) {
    throw new Error(`Login failed with status ${response.status}. Is the server running and the data seeded?`);
  }

  // Keep just the "name=value" part of every Set-Cookie header.
  const setCookies = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  cookieHeader = setCookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function main() {
  const attempts = Number(process.argv[2]) || 10;

  await login();
  console.log(`Logged in as ${EMAIL}`);

  // Pick an approved theatre, one of its active screens, and a movie that can be scheduled.
const theatres = (await api('/api/owner/theatres')).body.data.theatres;

let theatre = null;
let screen = null;

// Check every approved and active theatre
for (const item of theatres) {

  if (item.approvalStatus !== 'APPROVED' || !item.isActive) {
    continue;
  }

  const theatreDetail = (
    await api(`/api/owner/theatres/${item.id}`)
  ).body.data.theatre;

  const activeScreen = theatreDetail.screens.find(
    (s) => s.isActive && s.capacity > 0
  );

  if (activeScreen) {
    theatre = item;
    screen = activeScreen;
    break;
  }
}

if (!theatre || !screen) {
  throw new Error(
    'No active screen with seats found in any approved theatre.'
  );
}

console.log(`Selected theatre: ${theatre.name}`);
console.log(`Selected screen: ${screen.name}`);

  // A day 30 days from now (in India), well away from the demo shows.
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const time = '11:00';

  const movies = (await api('/api/owner/movies')).body.data.movies;
  const movie = movies.find((item) => item.releaseDate <= date && item.languages.length > 0);
  if (!movie) throw new Error('No schedulable movie found.');

  const payload = {
    screenId: screen.id,
    movieId: movie.id,
    language: movie.languages[0],
    date,
    time,
    intervalMinutes: 15,
  };

  console.log(`\nScreen "${screen.name}" at "${theatre.name}", movie "${movie.title}", ${date} ${time} IST`);
  console.log(`Sending ${attempts} identical requests at the same instant...\n`);

  const results = await Promise.all(
    Array.from({ length: attempts }, () =>
      api('/api/owner/shows', { method: 'POST', body: JSON.stringify(payload) })
    )
  );

  const created = results.filter((result) => result.status === 201);
  const rejected = results.filter((result) => result.status === 409);
  const other = results.filter((result) => result.status !== 201 && result.status !== 409);

  console.log(`  ${created.length} created   (HTTP 201)`);
  console.log(`  ${rejected.length} rejected  (HTTP 409)`);
  console.log(`  ${other.length} other`);

  const messages = new Map();
  rejected.forEach((result) => messages.set(result.body.message, (messages.get(result.body.message) || 0) + 1));
  messages.forEach((count, message) => console.log(`\n  ${count} x "${message}"`));

  other.forEach((result) => console.log('\n  Unexpected:', result.status, JSON.stringify(result.body)));

  // Clean up so the test can be repeated.
  for (const result of created) {
    await api(`/api/owner/shows/${result.body.data.show.id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'concurrency test cleanup' }),
    });
  }

  const passed = created.length === 1 && other.length === 0;
  console.log(passed ? '\n✅ PASS: exactly one show was created.' : '\n❌ FAIL: expected exactly one created show.');
  process.exitCode=passed ? 0 : 1;
}

main().catch((err) => {
  console.error('❌', err.message);
  process.exitCode=1;
});