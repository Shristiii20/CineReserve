// All SQL that touches the `users` table lives here.
// Services call these functions and never write SQL themselves.
//
// Functions that may run inside a transaction accept an optional trailing `executor`
// (a transaction client). Without it they use the shared connection pool.

const db = require('../config/database');

const USER_COLUMNS = 'id, name, email, role, phone, is_email_verified, is_active, created_at';

const run = (executor) => executor || db;

// Convert a database row (snake_case) into a JS object (camelCase).
// The password hash is deliberately NOT part of this shape.
// Note: pg returns BIGINT columns as strings (JS numbers can't hold every 64-bit value).
function toUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    isEmailVerified: row.is_email_verified,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

async function findById(id, executor) {
  if (!/^\d+$/.test(String(id))) return null; // not a valid id, avoid a pointless query
  const result = await run(executor).query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return toUser(result.rows[0]);
}

async function findByEmail(email, executor) {
  const result = await run(executor).query(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
  return toUser(result.rows[0]);
}

// Used on every authenticated request. Also returns tokens_valid_after, which is kept
// out of the public user shape.
async function findByIdForAuth(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const result = await db.query(
    `SELECT ${USER_COLUMNS}, tokens_valid_after FROM users WHERE id = $1`,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { user: toUser(row), tokensValidAfter: row.tokens_valid_after };
}

// Used by login: includes the hash so the service can compare passwords.
async function findByEmailWithPassword(email) {
  const result = await db.query(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1`,
    [email]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...toUser(row), passwordHash: row.password_hash };
}

// Used by change-password: same idea, looked up by id.
async function findByIdWithPassword(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const result = await db.query(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE id = $1`,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...toUser(row), passwordHash: row.password_hash };
}

async function create({ name, email, passwordHash, role = 'CUSTOMER' }, executor) {
  const result = await run(executor).query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING ${USER_COLUMNS}`,
    [name, email, passwordHash, role]
  );
  return toUser(result.rows[0]);
}

async function updatePassword(userId, passwordHash, executor) {
  await run(executor).query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
}

async function markEmailVerified(userId, executor) {
  await run(executor).query('UPDATE users SET is_email_verified = TRUE WHERE id = $1', [userId]);
}

// Only name and phone can be changed here. Email and role are deliberately not editable
// through this function.
async function updateProfile(userId, { name, phone }, executor) {
  const result = await run(executor).query(
    `UPDATE users SET name = $2, phone = $3 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [userId, name, phone]
  );
  return toUser(result.rows[0]);
}

// Every access token issued before NOW() stops working immediately.
async function markSessionsRevoked(userId, executor) {
  await run(executor).query('UPDATE users SET tokens_valid_after = NOW() WHERE id = $1', [userId]);
}

module.exports = {
  findById,
  findByEmail,
  findByIdForAuth,
  findByEmailWithPassword,
  findByIdWithPassword,
  create,
  updatePassword,
  markEmailVerified,
  updateProfile,
  markSessionsRevoked,
};