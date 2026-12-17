// All SQL that touches the `users` table lives here.
// Services call these functions and never write SQL themselves.

const db = require('../config/database');

const USER_COLUMNS = 'id, name, email, role, phone, is_email_verified, is_active, created_at';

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

async function findById(id) {
  if (!/^\d+$/.test(String(id))) return null; // not a valid id, avoid a pointless query
  const result = await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return toUser(result.rows[0]);
}

// Used by login only: includes the hash so the service can compare passwords.
async function findByEmailWithPassword(email) {
  const result = await db.query(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1`,
    [email]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...toUser(row), passwordHash: row.password_hash };
}

async function create({ name, email, passwordHash, role = 'CUSTOMER' }) {
  const result = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING ${USER_COLUMNS}`,
    [name, email, passwordHash, role]
  );
  return toUser(result.rows[0]);
}

module.exports = { findById, findByEmailWithPassword, create };