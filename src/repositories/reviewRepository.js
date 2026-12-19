// SQL for movie reviews and the denormalised rating on the movies table.
// Functions that can run inside a transaction take an optional trailing `executor`.

const db = require('../config/database');

const run = (executor) => executor || db;

function toReview(row) {
  return {
    id: row.id,
    rating: row.rating,
    review: row.review,
    userName: row.user_name,
    createdAt: row.created_at,
  };
}

async function listByMovie(movieId, { limit, offset }) {
  const [countResult, listResult] = await Promise.all([
    db.query('SELECT COUNT(*) AS total FROM reviews WHERE movie_id = $1', [movieId]),
    db.query(
      `SELECT r.id, r.rating, r.review, r.created_at, u.name AS user_name
       FROM reviews r
       JOIN users u ON u.id = r.user_id
       WHERE r.movie_id = $1
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT $2 OFFSET $3`,
      [movieId, limit, offset]
    ),
  ]);

  return { total: Number(countResult.rows[0].total), reviews: listResult.rows.map(toReview) };
}

async function findByUserAndMovie(userId, movieId) {
  const result = await db.query(
    'SELECT id, rating, review FROM reviews WHERE user_id = $1 AND movie_id = $2',
    [userId, movieId]
  );
  return result.rows[0] || null;
}

// Locks the movie row until the transaction ends, so two people reviewing the same
// movie at the same moment are processed one after the other. Returns false if the
// movie doesn't exist.
async function lockMovie(movieId, executor) {
  const result = await run(executor).query('SELECT id FROM movies WHERE id = $1 FOR UPDATE', [movieId]);
  return result.rowCount > 0;
}

// "Insert, or update if this user already reviewed this movie" in one atomic statement.
async function upsert({ userId, movieId, rating, review }, executor) {
  await run(executor).query(
    `INSERT INTO reviews (user_id, movie_id, rating, review)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, movie_id)
     DO UPDATE SET rating = EXCLUDED.rating, review = EXCLUDED.review, created_at = NOW()`,
    [userId, movieId, rating, review]
  );
}

async function deleteByUser(userId, movieId, executor) {
  const result = await run(executor).query(
    'DELETE FROM reviews WHERE user_id = $1 AND movie_id = $2',
    [userId, movieId]
  );
  return result.rowCount > 0;
}

// Recalculates the stored average from the reviews table.
async function recomputeMovieRating(movieId, executor) {
  const result = await run(executor).query(
    `UPDATE movies
     SET rating_avg   = COALESCE((SELECT ROUND(AVG(rating)::numeric, 2) FROM reviews WHERE movie_id = $1), 0),
         rating_count = (SELECT COUNT(*) FROM reviews WHERE movie_id = $1)
     WHERE id = $1
     RETURNING rating_avg, rating_count`,
    [movieId]
  );
  const row = result.rows[0];
  return { ratingAvg: Number(row.rating_avg), ratingCount: row.rating_count };
}

module.exports = {
  listByMovie,
  findByUserAndMovie,
  lockMovie,
  upsert,
  deleteByUser,
  recomputeMovieRating,
};