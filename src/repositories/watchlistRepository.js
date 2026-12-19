// SQL for the watchlists table (which movies a user saved).

const db = require('../config/database');

// Idempotent: adding the same movie twice is not an error and creates no duplicate.
async function add(userId, movieId) {
  await db.query(
    'INSERT INTO watchlists (user_id, movie_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [userId, movieId]
  );
}

async function remove(userId, movieId) {
  await db.query('DELETE FROM watchlists WHERE user_id = $1 AND movie_id = $2', [userId, movieId]);
}

async function contains(userId, movieId) {
  const result = await db.query(
    'SELECT 1 FROM watchlists WHERE user_id = $1 AND movie_id = $2',
    [userId, movieId]
  );
  return result.rowCount > 0;
}

module.exports = { add, remove, contains };