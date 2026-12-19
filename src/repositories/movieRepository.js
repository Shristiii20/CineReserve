// All SQL for reading movies.
//
// The movie list is built dynamically from optional filters. Two rules keep that safe:
//  1. User VALUES always travel as parameters ($1, $2...), never inside the SQL text.
//  2. The ORDER BY comes from a fixed whitelist (SORTS), never from user input.

const db = require('../config/database');

// One query returns each movie WITH its genres and languages (no extra query per movie,
// which would be the classic "N+1" problem).
// to_char() returns the date as plain text so JavaScript can't shift it across timezones.
const MOVIE_SELECT = `
  m.id, m.title, m.description, m.duration_minutes,
  to_char(m.release_date, 'YYYY-MM-DD') AS release_date,
  m.certification, m.status, m.poster_url, m.trailer_url, m.rating_avg, m.rating_count,
  COALESCE((SELECT array_agg(g.name ORDER BY g.name)
            FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
            WHERE mg.movie_id = m.id), '{}') AS genres,
  COALESCE((SELECT array_agg(l.name ORDER BY l.name)
            FROM movie_languages ml JOIN languages l ON l.id = ml.language_id
            WHERE ml.movie_id = m.id), '{}') AS languages`;

const SORTS = {
  release: 'm.release_date DESC, m.id DESC',
  soonest: 'm.release_date ASC, m.id ASC',
  rating: 'm.rating_avg DESC, m.rating_count DESC, m.id DESC',
  title: 'm.title ASC, m.id ASC',
};

function toMovie(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    durationMinutes: row.duration_minutes,
    releaseDate: row.release_date,
    certification: row.certification,
    status: row.status,
    posterUrl: row.poster_url,
    trailerUrl: row.trailer_url,
    ratingAvg: Number(row.rating_avg), // NUMERIC comes back from pg as a string
    ratingCount: row.rating_count,
    genres: row.genres,
    languages: row.languages,
  };
}

// In LIKE patterns, % and _ are wildcards. Escape them so a search for "50%" is literal.
function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function buildFilters(filters) {
  const params = [filters.status];
  const conditions = ['m.status = $1'];

  // Adds a value to the parameter list and returns its placeholder ($2, $3...).
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (filters.genre) {
    conditions.push(
      `EXISTS (SELECT 1 FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id
               WHERE mg.movie_id = m.id AND lower(g.name) = lower(${add(filters.genre)}))`
    );
  }

  if (filters.language) {
    conditions.push(
      `EXISTS (SELECT 1 FROM movie_languages ml JOIN languages l ON l.id = ml.language_id
               WHERE ml.movie_id = m.id AND lower(l.name) = lower(${add(filters.language)}))`
    );
  }

  if (filters.q) {
    conditions.push(`m.title ILIKE ${add(`%${escapeLike(filters.q)}%`)}`);
  }

  // City, date and format are properties of SHOWS, so "which movies have a matching
  // upcoming show?" is a single EXISTS. EXISTS (instead of JOIN) means a movie with five
  // matching shows still appears only once.
  if (filters.city || filters.date || filters.format) {
    const showConditions = [
      's.movie_id = m.id',
      "s.status = 'SCHEDULED'",
      's.start_time > NOW()',
      "t.approval_status = 'APPROVED'",
      't.is_active',
      'sc.is_active',
    ];

    if (filters.city) {
      showConditions.push(`lower(c.name) = lower(${add(filters.city)})`);
    }
    if (filters.date) {
      showConditions.push(`(s.start_time AT TIME ZONE 'Asia/Kolkata')::date = ${add(filters.date)}::date`);
    }
    if (filters.format) {
      showConditions.push(`sc.format = ${add(filters.format)}::screen_format`);
    }

    conditions.push(
      `EXISTS (SELECT 1
               FROM shows s
               JOIN screens sc  ON sc.id = s.screen_id
               JOIN theatres t  ON t.id = sc.theatre_id
               JOIN cities c    ON c.id = t.city_id
               WHERE ${showConditions.join(' AND ')})`
    );
  }

  return { where: conditions.join(' AND '), params };
}

async function list(filters, { sort, page, limit }) {
  const { where, params } = buildFilters(filters);
  const orderBy = SORTS[sort] || SORTS.release;
  const offset = (page - 1) * limit;

  const [countResult, listResult] = await Promise.all([
    db.query(`SELECT COUNT(*) AS total FROM movies m WHERE ${where}`, params),
    db.query(
      `SELECT ${MOVIE_SELECT}
       FROM movies m
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  return {
    total: Number(countResult.rows[0].total), // COUNT(*) is a bigint, so pg returns a string
    movies: listResult.rows.map(toMovie),
  };
}

async function findById(id) {
  const result = await db.query(
    `SELECT ${MOVIE_SELECT}, m.cast_crew FROM movies m WHERE m.id = $1`,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...toMovie(row), castCrew: row.cast_crew };
}

async function exists(id) {
  const result = await db.query('SELECT 1 FROM movies WHERE id = $1', [id]);
  return result.rowCount > 0;
}

async function listByWatchlist(userId) {
  const result = await db.query(
    `SELECT ${MOVIE_SELECT}
     FROM movies m
     JOIN watchlists w ON w.movie_id = m.id
     WHERE w.user_id = $1
     ORDER BY w.created_at DESC`,
    [userId]
  );
  return result.rows.map(toMovie);
}

// Values for the filter drop-downs.
async function getFilterOptions() {
  const [genres, languages, cities, formats] = await Promise.all([
    db.query('SELECT name FROM genres ORDER BY name'),
    db.query('SELECT name FROM languages ORDER BY name'),
    // Only cities that actually have an approved, active theatre.
    db.query(
      `SELECT c.name, c.state
       FROM cities c
       WHERE EXISTS (SELECT 1 FROM theatres t
                     WHERE t.city_id = c.id AND t.approval_status = 'APPROVED' AND t.is_active)
       ORDER BY c.name`
    ),
    // Reads the allowed values straight from the database enum, so the two never drift apart.
    db.query('SELECT unnest(enum_range(NULL::screen_format))::text AS format'),
  ]);

  return {
    genres: genres.rows.map((row) => row.name),
    languages: languages.rows.map((row) => row.name),
    cities: cities.rows,
    formats: formats.rows.map((row) => row.format),
  };
}

module.exports = { list, findById, exists, listByWatchlist, getFilterOptions };