// SQL for single-use, expiring tokens. Two tables have the same shape, so one
// repository serves both:
//   EMAIL_VERIFICATION -> email_verifications
//   PASSWORD_RESET     -> password_resets
//
// Table names can't be sent as query parameters, so we map a FIXED set of types to
// table names. The names come from this constant, never from user input.

const db = require('../config/database');

const TABLES = Object.freeze({
  EMAIL_VERIFICATION: 'email_verifications',
  PASSWORD_RESET: 'password_resets',
});

const run = (executor) => executor || db;

function tableFor(type) {
  const table = TABLES[type];
  if (!table) {
    throw new Error(`Unknown one-time token type: ${type}`);
  }
  return table;
}

async function create(type, { userId, tokenHash, expiresAt }, executor) {
  await run(executor).query(
    `INSERT INTO ${tableFor(type)} (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt]
  );
}

// Marks every unused token of a user as used, so only the NEWEST link ever works.
async function invalidateUnused(type, userId, executor) {
  await run(executor).query(
    `UPDATE ${tableFor(type)} SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`,
    [userId]
  );
}

// FOR UPDATE locks the row, so two requests using the same link at the same time
// are processed one after the other (the second sees it as already used).
async function findByHashForUpdate(type, tokenHash, executor) {
  const result = await run(executor).query(
    `SELECT id, user_id, expires_at, used_at
     FROM ${tableFor(type)}
     WHERE token_hash = $1
     FOR UPDATE`,
    [tokenHash]
  );

  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, userId: row.user_id, expiresAt: row.expires_at, usedAt: row.used_at };
}

async function markUsed(type, id, executor) {
  await run(executor).query(
    `UPDATE ${tableFor(type)} SET used_at = NOW() WHERE id = $1 AND used_at IS NULL`,
    [id]
  );
}

module.exports = { create, invalidateUnused, findByHashForUpdate, markUsed };