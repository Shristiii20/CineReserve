// SQL for shows.
//   - Customer reads: showtimes for a movie (top of the file).
//   - Owner side: scheduling, rescheduling, cancelling (bottom of the file).
//
// Rules for what customers may see: the show is SCHEDULED, hasn't started, its theatre is
// APPROVED and active, and its screen is active.
//
// OWNERSHIP RULE for owner-side queries: the show's theatre must belong to the owner, checked
// inside the SQL (WHERE ... AND t.owner_id = $2).

const db = require('../config/database');

const run = (executor) => executor || db;

// ----------------------------------------------------------------------
// Customer side
// ----------------------------------------------------------------------

const SHOW_JOINS = `
  FROM shows s
  JOIN screens sc   ON sc.id = s.screen_id
  JOIN theatres t   ON t.id = sc.theatre_id
  JOIN cities c     ON c.id = t.city_id
  JOIN languages l  ON l.id = s.language_id`;

function buildConditions(movieId, { city, format, language }) {
  const params = [movieId];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  const conditions = [
    's.movie_id = $1',
    "s.status = 'SCHEDULED'",
    's.start_time > NOW()',
    "t.approval_status = 'APPROVED'",
    't.is_active',
    'sc.is_active',
  ];

  if (city) conditions.push(`lower(c.name) = lower(${add(city)})`);
  if (format) conditions.push(`sc.format = ${add(format)}::screen_format`);
  if (language) conditions.push(`lower(l.name) = lower(${add(language)})`);

  return { conditions, params, add };
}

// Days (in Indian time) that have at least one bookable show, for the date chips.
async function findAvailableDates(movieId, filters) {
  const { conditions, params } = buildConditions(movieId, filters);

  const result = await db.query(
    `SELECT DISTINCT to_char((s.start_time AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day
     ${SHOW_JOINS}
     WHERE ${conditions.join(' AND ')}
     ORDER BY day
     LIMIT 14`,
    params
  );
  return result.rows.map((row) => row.day);
}

async function findShowtimes(movieId, { city, date, format, language }) {
  const { conditions, params, add } = buildConditions(movieId, { city, format, language });
  conditions.push(`(s.start_time AT TIME ZONE 'Asia/Kolkata')::date = ${add(date)}::date`);

  // One query returns every show with its seat counts and cheapest price.
  const result = await db.query(
    `SELECT s.id, s.start_time, s.end_time,
            sc.name AS screen_name, sc.format,
            l.name AS language,
            t.id AS theatre_id, t.name AS theatre_name, t.address, t.amenities,
            c.name AS city,
            COUNT(ss.id) FILTER (WHERE ss.status = 'AVAILABLE')  AS available_seats,
            COUNT(ss.id) FILTER (WHERE ss.status <> 'BLOCKED')   AS total_seats,
            MIN(ss.price_paise) FILTER (WHERE ss.status = 'AVAILABLE') AS min_price_paise
     ${SHOW_JOINS}
     LEFT JOIN show_seats ss ON ss.show_id = s.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY s.id, sc.id, l.id, t.id, c.id
     ORDER BY t.name, s.start_time`,
    params
  );

  return result.rows;
}

// ----------------------------------------------------------------------
// Owner side: scheduling
// ----------------------------------------------------------------------

// Movies an owner may put on a screen (not archived), with the languages each one has.
async function listSchedulableMovies() {
  const result = await db.query(
    `SELECT m.id, m.title, m.duration_minutes, m.status,
            to_char(m.release_date, 'YYYY-MM-DD') AS release_date,
            COALESCE((SELECT array_agg(l.name ORDER BY l.name)
                      FROM movie_languages ml JOIN languages l ON l.id = ml.language_id
                      WHERE ml.movie_id = m.id), '{}') AS languages
     FROM movies m
     WHERE m.status IN ('UPCOMING', 'NOW_SHOWING')
     ORDER BY m.title`
  );

  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    durationMinutes: row.duration_minutes,
    releaseDate: row.release_date,
    status: row.status,
    languages: row.languages,
  }));
}

async function findMovieForScheduling(movieId, executor) {
  const result = await run(executor).query(
    `SELECT id, title, duration_minutes, status, to_char(release_date, 'YYYY-MM-DD') AS release_date
     FROM movies WHERE id = $1`,
    [movieId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    durationMinutes: row.duration_minutes,
    status: row.status,
    releaseDate: row.release_date,
  };
}

// The language must be one the movie really has (the composite foreign key on shows would
// also refuse it, but this gives a friendly error first).
async function findLanguageId(movieId, languageName, executor) {
  const result = await run(executor).query(
    `SELECT l.id
     FROM movie_languages ml
     JOIN languages l ON l.id = ml.language_id
     WHERE ml.movie_id = $1 AND lower(l.name) = lower($2)`,
    [movieId, languageName]
  );
  return result.rows[0] ? result.rows[0].id : null;
}

// Non-cancelled shows on a screen around a time window. We fetch a day either side and let
// the interval algorithm (in code) decide which really overlap.
async function findNearbyShows(screenId, from, to, excludeShowId, executor) {
  const result = await run(executor).query(
    `SELECT sh.id, sh.start_time, sh.blocked_until, m.title AS movie_title
     FROM shows sh
     JOIN movies m ON m.id = sh.movie_id
     WHERE sh.screen_id = $1
       AND sh.status <> 'CANCELLED'
       AND sh.blocked_until > $2::timestamptz - INTERVAL '1 day'
       AND sh.start_time    < $3::timestamptz + INTERVAL '1 day'
       AND ($4::bigint IS NULL OR sh.id <> $4::bigint)
     ORDER BY sh.start_time`,
    [screenId, from, to, excludeShowId || null]
  );

  return result.rows.map((row) => ({
    id: row.id,
    startTime: row.start_time,
    blockedUntil: row.blocked_until,
    movieTitle: row.movie_title,
  }));
}

async function insert({ movieId, screenId, languageId, startTime, endTime, blockedUntil, intervalMinutes }, executor) {
  const result = await run(executor).query(
    `INSERT INTO shows (movie_id, screen_id, language_id, start_time, end_time, blocked_until, interval_minutes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [movieId, screenId, languageId, startTime, endTime, blockedUntil, intervalMinutes]
  );
  return result.rows[0].id;
}

// Creates one show_seats row for every physical seat of the screen, in ONE statement.
//   price  = the owner's override for that seat's category, or else the category's base price
//   status = AVAILABLE, or BLOCKED for seats the owner has disabled
// overrides = { names: ['Classic'], paise: [12000] }  (parallel arrays)
async function generateSeatInventory(showId, screenId, overrides, executor) {
  const result = await run(executor).query(
    `INSERT INTO show_seats (show_id, seat_id, price_paise, status)
     SELECT $1::bigint,
            st.id,
            COALESCE(o.price_paise, c.base_price_paise),
            CASE WHEN st.is_active THEN 'AVAILABLE'::show_seat_status ELSE 'BLOCKED'::show_seat_status END
     FROM seats st
     JOIN seat_categories c ON c.id = st.category_id
     LEFT JOIN unnest($3::text[], $4::int[]) AS o(name, price_paise) ON lower(o.name) = lower(c.name)
     WHERE st.screen_id = $2`,
    [showId, screenId, overrides.names, overrides.paise]
  );
  return result.rowCount;
}

// Returns the show ONLY if its theatre belongs to this owner (otherwise null).
async function findOwned(showId, ownerId, { lock = false, executor } = {}) {
  const result = await run(executor).query(
    `SELECT sh.id, sh.status, sh.start_time, sh.end_time, sh.blocked_until, sh.interval_minutes, sh.screen_id,
            m.id AS movie_id, m.title AS movie_title, m.duration_minutes,
            to_char(m.release_date, 'YYYY-MM-DD') AS release_date,
            sc.cleaning_minutes, sc.theatre_id,
            to_char(t.opens_at, 'HH24:MI')  AS opens_at,
            to_char(t.closes_at, 'HH24:MI') AS closes_at
     FROM shows sh
     JOIN movies m   ON m.id = sh.movie_id
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sh.id = $1 AND t.owner_id = $2
     ${lock ? 'FOR UPDATE OF sh' : ''}`,
    [showId, ownerId]
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    id: row.id,
    status: row.status,
    startTime: row.start_time,
    endTime: row.end_time,
    blockedUntil: row.blocked_until,
    intervalMinutes: row.interval_minutes,
    screenId: row.screen_id,
    theatreId: row.theatre_id,
    movieId: row.movie_id,
    movieTitle: row.movie_title,
    durationMinutes: row.duration_minutes,
    releaseDate: row.release_date,
    cleaningMinutes: row.cleaning_minutes,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
  };
}

async function countSeatsByStatus(showId, executor) {
  const result = await run(executor).query(
    `SELECT COUNT(*) FILTER (WHERE status = 'AVAILABLE') AS available,
            COUNT(*) FILTER (WHERE status = 'HELD')      AS held,
            COUNT(*) FILTER (WHERE status = 'BOOKED')    AS booked
     FROM show_seats WHERE show_id = $1`,
    [showId]
  );
  const row = result.rows[0];
  return { available: Number(row.available), held: Number(row.held), booked: Number(row.booked) };
}

async function updateTimes(showId, { startTime, endTime, blockedUntil }, executor) {
  await run(executor).query(
    'UPDATE shows SET start_time = $2, end_time = $3, blocked_until = $4 WHERE id = $1',
    [showId, startTime, endTime, blockedUntil]
  );
}

// Cancels a show: releases any temporary holds, takes every unsold seat off sale, and
// marks the show CANCELLED. (A CANCELLED show no longer occupies the screen, because the
// exclusion constraint only covers non-cancelled shows.)
async function cancel(showId, executor) {
  await run(executor).query(
    `UPDATE seat_holds SET status = 'RELEASED' WHERE show_id = $1 AND status = 'ACTIVE'`,
    [showId]
  );
  await run(executor).query(
    `UPDATE show_seats
     SET status = 'BLOCKED', hold_id = NULL, locked_until = NULL
     WHERE show_id = $1 AND status IN ('AVAILABLE', 'HELD')`,
    [showId]
  );
  await run(executor).query(`UPDATE shows SET status = 'CANCELLED' WHERE id = $1`, [showId]);
}

// Every show of a theatre that STARTS on the given day (Indian time), with seat counts.
async function findScheduleForTheatre(theatreId, date) {
  const result = await db.query(
    `SELECT sh.id, sh.screen_id, sh.status, sh.start_time, sh.end_time, sh.blocked_until,
            m.id AS movie_id, m.title AS movie_title, l.name AS language,
            COUNT(ss.id) FILTER (WHERE ss.status = 'AVAILABLE') AS available,
            COUNT(ss.id) FILTER (WHERE ss.status = 'HELD')      AS held,
            COUNT(ss.id) FILTER (WHERE ss.status = 'BOOKED')    AS booked
     FROM shows sh
     JOIN screens sc  ON sc.id = sh.screen_id
     JOIN movies m    ON m.id = sh.movie_id
     JOIN languages l ON l.id = sh.language_id
     LEFT JOIN show_seats ss ON ss.show_id = sh.id
     WHERE sc.theatre_id = $1
       AND (sh.start_time AT TIME ZONE 'Asia/Kolkata')::date = $2::date
     GROUP BY sh.id, m.id, l.id
     ORDER BY sh.start_time`,
    [theatreId, date]
  );
  return result.rows;
}

module.exports = {
  findAvailableDates,
  findShowtimes,
  listSchedulableMovies,
  findMovieForScheduling,
  findLanguageId,
  findNearbyShows,
  insert,
  generateSeatInventory,
  findOwned,
  countSeatsByStatus,
  updateTimes,
  cancel,
  findScheduleForTheatre,
};