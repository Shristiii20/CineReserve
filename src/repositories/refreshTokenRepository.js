// All SQL for the `refresh_tokens` table.
// Every function takes an optional trailing `executor` (a transaction client).

const db = require('../config/database');

const run = (executor) => executor || db;

function toToken(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    familyId: row.family_id,
    tokenHash: row.token_hash,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

async function create({ userId, familyId, tokenHash, expiresAt }, executor) {
  await run(executor).query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [userId, familyId, tokenHash, expiresAt]
  );
}

// FOR UPDATE locks the row until the surrounding transaction ends, so two requests
// presenting the same token are processed strictly one after the other.
async function findByHashForUpdate(tokenHash, executor) {
  const result = await run(executor).query(
    `SELECT id, user_id, family_id, token_hash, expires_at, revoked_at, created_at
     FROM refresh_tokens
     WHERE token_hash = $1
     FOR UPDATE`,
    [tokenHash]
  );
  return toToken(result.rows[0]);
}

async function revokeById(id, executor) {
  await run(executor).query(
    'UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL',
    [id]
  );
}

// Revokes every still-active token in one login chain.
async function revokeFamily(familyId, executor) {
  await run(executor).query(
    'UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL',
    [familyId]
  );
}

// Used by logout: we only have the token the browser sent.
async function revokeFamilyByTokenHash(tokenHash, executor) {
  await run(executor).query(
    `UPDATE refresh_tokens
     SET revoked_at = NOW()
     WHERE revoked_at IS NULL
       AND family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
    [tokenHash]
  );
}

async function revokeAllForUser(userId, executor) {
  await run(executor).query(
    'UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
    [userId]
  );
}

module.exports = {
  create,
  findByHashForUpdate,
  revokeById,
  revokeFamily,
  revokeFamilyByTokenHash,
  revokeAllForUser,
};