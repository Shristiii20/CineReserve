// PostgreSQL connection pool + helpers.
//
// A Pool keeps several open connections and hands them out on demand.
// Opening a new connection per request is slow; the pool reuses them.

const { Pool } = require('pg');
const config = require('./environment');

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  max: config.db.poolMax,         // max simultaneous connections in the pool (DB_POOL_MAX)
  idleTimeoutMillis: 30000,       // close a connection idle for 30s
  connectionTimeoutMillis: 5000,  // fail if no connection is available within 5s
});

// An idle client can error (e.g. the DB restarts). Without this listener
// that error would crash the whole Node process.
pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err.message);
});

/**
 * Run a single parameterized query using any free connection from the pool.
 * Always pass user input through `params` ($1, $2, ...) and never by string
 * concatenation. That is what prevents SQL injection.
 *
 * Example: query('SELECT * FROM users WHERE email = $1', [email])
 */
function query(text, params) {
  return pool.query(text, params);
}

/**
 * Run several queries as ONE atomic transaction.
 *
 * `callback` receives a dedicated client. Every query inside must use THAT client
 * (not the pool), because BEGIN/COMMIT only apply to a single connection.
 * - callback resolves  -> COMMIT
 * - callback throws    -> ROLLBACK and the error is re-thrown
 *
 * The seat-booking engine is built on this helper.
 */
async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('ROLLBACK failed:', rollbackErr.message);
    }
    throw err;
  } finally {
    client.release(); // ALWAYS give the connection back, or the pool leaks
  }
}

/** Quick connectivity check, used at startup and by /api/health. */
async function checkConnection() {
  const result = await pool.query('SELECT NOW() AS now, current_database() AS db');
  return result.rows[0];
}

/** Close all connections (graceful shutdown). */
function closePool() {
  return pool.end();
}

module.exports = { pool, query, withTransaction, checkConnection, closePool };