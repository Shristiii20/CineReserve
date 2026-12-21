// SQL for CREATING and CHANGING movies (the admin side). Reading movies for customers
// lives in movieRepository.js.
// Functions that run inside a transaction take an optional trailing `executor`.

const db = require('../config/database');
const { escapeLike } = require('../utils/sql');

const run = (executor) => executor || db;

// Only these keys may become columns in UPDATE ... SET. The column names come from THIS
// fixed map, never from user input, so the dynamic SQL stays safe.
const COLUMN_MAP = {
  title: 'title',
  description: 'description',
  durationMinutes: 'duration_minutes',
  releaseDate: 'release_date',
  certification: 'certification',
  status: 'status',
  posterUrl: 'poster_url',
  trailerUrl: 'trailer_url',
};

async function list({ status, q }, { limit, offset }) {
  const params = [];
  const conditions = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (status) conditions.push(`m.status = ${add(status)}::movie_status`);
  if (q) conditions.push(`m.title ILIKE ${add(`%${escapeLike(q)}%`)}`);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [countResult, listResult] = await Promise.all([
    db.query(`SELECT COUNT(*) AS total FROM movies m ${where}`, params),
    db.query(
      `SELECT m.id, m.title, m.status, m.certification, m.rating_count,
              to_char(m.release_date, 'YYYY-MM-DD') AS release_date,
              (SELECT COUNT(*) FROM shows s
               WHERE s.movie_id = m.id AND s.status = 'SCHEDULED' AND s.start_time > NOW()) AS upcoming_shows
       FROM movies m
       ${where}
       ORDER BY m.release_date DESC, m.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  return {
    total: Number(countResult.rows[0].total),
    movies: listResult.rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      certification: row.certification,
      releaseDate: row.release_date,
      ratingCount: row.rating_count,
      upcomingShows: Number(row.upcoming_shows),
    })),
  };
}

async function insert(data, executor) {
  const result = await run(executor).query(
    `INSERT INTO movies
       (title, description, duration_minutes, release_date, certification, status,
        poster_url, trailer_url, cast_crew)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
     RETURNING id`,
    [
      data.title,
      data.description,
      data.durationMinutes,
      data.releaseDate,
      data.certification,
      data.status,
      data.posterUrl,
      data.trailerUrl,
      JSON.stringify(data.castCrew),
    ]
  );
  return result.rows[0].id;
}

// Locks the movie row for the rest of the transaction and returns what we need to decide.
async function lockById(id, executor) {
  const result = await run(executor).query(
    'SELECT id, status, poster_url FROM movies WHERE id = $1 FOR UPDATE',
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, status: row.status, posterUrl: row.poster_url };
}

async function countUpcomingShows(movieId, executor) {
  const result = await run(executor).query(
    `SELECT COUNT(*) AS total FROM shows
     WHERE movie_id = $1 AND status = 'SCHEDULED' AND start_time > NOW()`,
    [movieId]
  );
  return Number(result.rows[0].total);
}

// Changes only the fields that are present (undefined = leave alone, null = clear it).
async function updateColumns(id, changes, executor) {
  const sets = [];
  const params = [id];

  Object.entries(COLUMN_MAP).forEach(([key, column]) => {
    if (changes[key] !== undefined) {
      params.push(changes[key]);
      sets.push(`${column} = $${params.length}`);
    }
  });

  if (changes.castCrew !== undefined) {
    params.push(JSON.stringify(changes.castCrew));
    sets.push(`cast_crew = $${params.length}::jsonb`);
  }

  if (sets.length === 0) return;

  await run(executor).query(`UPDATE movies SET ${sets.join(', ')} WHERE id = $1`, params);
}

async function findGenres(names, executor) {
  const result = await run(executor).query(
    'SELECT id, name FROM genres WHERE lower(name) = ANY($1::text[])',
    [names]
  );
  return result.rows;
}

async function findLanguages(names, executor) {
  const result = await run(executor).query(
    'SELECT id, name FROM languages WHERE lower(name) = ANY($1::text[])',
    [names]
  );
  return result.rows;
}

// "Make the movie's genres exactly this set" WITHOUT deleting and re-adding everything:
// remove the ones that are no longer wanted, add the missing ones.
async function syncGenres(movieId, genreIds, executor) {
  await run(executor).query(
    'DELETE FROM movie_genres WHERE movie_id = $1 AND genre_id <> ALL($2::smallint[])',
    [movieId, genreIds]
  );
  await run(executor).query(
    `INSERT INTO movie_genres (movie_id, genre_id)
     SELECT $1::bigint, g FROM unnest($2::smallint[]) AS g
     ON CONFLICT DO NOTHING`,
    [movieId, genreIds]
  );
}

// Same idea. Removing a language that existing shows use is refused by the composite
// foreign key from shows (migration 005), which the service reports as a 409.
async function syncLanguages(movieId, languageIds, executor) {
  await run(executor).query(
    'DELETE FROM movie_languages WHERE movie_id = $1 AND language_id <> ALL($2::smallint[])',
    [movieId, languageIds]
  );
  await run(executor).query(
    `INSERT INTO movie_languages (movie_id, language_id)
     SELECT $1::bigint, l FROM unnest($2::smallint[]) AS l
     ON CONFLICT DO NOTHING`,
    [movieId, languageIds]
  );
}

module.exports = {
  list,
  insert,
  lockById,
  countUpcomingShows,
  updateColumns,
  findGenres,
  findLanguages,
  syncGenres,
  syncLanguages,
};