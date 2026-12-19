// Business logic for registration, login and session handling.
// No Express objects (req/res) in here, so this file is easy to unit-test and reuse.
//
// SESSION MODEL
//   access token  : JWT, 15 minutes, proves who you are on each request.
//   refresh token : random opaque string, 7 days. Only its SHA-256 hash is stored.
//                   Each use ROTATES it (old one revoked, new one issued).
//   family_id     : all refresh tokens descended from one login share it.
//                   If an already-used token is presented again, someone copied it,
//                   so we revoke the WHOLE family.

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const config = require('../config/environment');
const db = require('../config/database');
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const refreshTokenRepository = require('../repositories/refreshTokenRepository');
const { signAccessToken } = require('../utils/jwt');
const { generateOpaqueToken, hashToken } = require('../utils/tokens');

const REFRESH_TTL_MS = config.refreshToken.expiresInDays * 24 * 60 * 60 * 1000;

// Two browser tabs can refresh at the same moment with the same token. The loser
// would look like a thief. Reuse of a token revoked less than this long ago is treated
// as such a race, not as theft.
const REUSE_GRACE_MS = 10 * 1000;

// A pre-computed hash used when the email doesn't exist. We still run bcrypt.compare
// so "unknown email" and "wrong password" take about the same time. Otherwise response
// time would tell an attacker which emails are registered.
let dummyHashPromise;
function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash('not-a-real-password', config.bcryptRounds);
  }
  return dummyHashPromise;
}

/**
 * Creates the tokens for a session.
 * - New login      : a fresh family and a full 7-day lifetime.
 * - Rotation       : same family and SAME expiry as the old token, so a session has an
 *                    absolute maximum age. After 7 days the user logs in again.
 */
async function issueSession(user, { familyId, expiresAt, executor } = {}) {
  const refreshToken = generateOpaqueToken();
  const refreshExpiresAt = expiresAt || new Date(Date.now() + REFRESH_TTL_MS);

  await refreshTokenRepository.create(
    {
      userId: user.id,
      familyId: familyId || crypto.randomUUID(),
      tokenHash: hashToken(refreshToken), // only the hash is stored
      expiresAt: refreshExpiresAt,
    },
    executor
  );

  return { user, accessToken: signAccessToken(user), refreshToken, refreshExpiresAt };
}

async function register({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  try {
    // User + first session are created in ONE transaction: both exist or neither does.
    // The role is ALWAYS 'CUSTOMER'. We never take it from the request body,
    // otherwise anyone could register themselves as an admin.
    return await db.withTransaction(async (client) => {
      const user = await userRepository.create({ name, email, passwordHash }, client);
      return issueSession(user, { executor: client });
    });
  } catch (err) {
    // We rely on the UNIQUE constraint instead of "SELECT, then INSERT".
    // Two simultaneous sign-ups could both pass a SELECT check; the constraint can't be raced.
    if (err.code === '23505' && err.constraint === 'users_email_key') {
      throw new AppError('An account with this email already exists.', 409);
    }
    throw err;
  }
}

async function login({ email, password }) {
  const found = await userRepository.findByEmailWithPassword(email);

  const hashToCompare = found ? found.passwordHash : await getDummyHash();
  const passwordMatches = await bcrypt.compare(password, hashToCompare);

  // Same message for "no such user" and "wrong password" (no user enumeration).
  if (!found || !passwordMatches) {
    throw new AppError('Invalid email or password.', 401);
  }

  if (!found.isActive) {
    throw new AppError('This account has been disabled.', 403);
  }

  const { passwordHash, ...user } = found; // strip the hash before returning
  return issueSession(user);
}

/**
 * Exchanges a refresh token for a new access token + a NEW refresh token.
 *
 * The whole check-and-rotate runs in one transaction, and the token row is locked with
 * SELECT ... FOR UPDATE. If two requests present the same token simultaneously, the
 * second waits for the first to finish and then sees it as already used.
 *
 * IMPORTANT: when we detect theft we must COMMIT the revocation. Throwing inside the
 * transaction would roll it back. So the transaction returns an "outcome" and we throw
 * AFTER it has committed.
 */
async function refreshSession(rawRefreshToken) {
  if (!rawRefreshToken) {
    throw new AppError('Refresh token missing.', 401, null, 'REFRESH_REQUIRED');
  }

  const tokenHash = hashToken(rawRefreshToken);

  const outcome = await db.withTransaction(async (client) => {
    const stored = await refreshTokenRepository.findByHashForUpdate(tokenHash, client);

    if (!stored) {
      return { type: 'invalid' };
    }

    // Already used or revoked.
    if (stored.revokedAt) {
      const revokedAgoMs = Date.now() - stored.revokedAt.getTime();

      if (revokedAgoMs <= REUSE_GRACE_MS) {
        return { type: 'race' }; // probably two tabs; do NOT punish the user
      }

      // Used long ago and presented again: assume the token was stolen.
      await refreshTokenRepository.revokeFamily(stored.familyId, client);
      return { type: 'reuse', userId: stored.userId };
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await refreshTokenRepository.revokeById(stored.id, client);
      return { type: 'expired' };
    }

    const user = await userRepository.findById(stored.userId);
    if (!user || !user.isActive) {
      await refreshTokenRepository.revokeFamily(stored.familyId, client);
      return { type: 'inactive' };
    }

    // Rotate: retire the old token, issue the next one in the same family.
    await refreshTokenRepository.revokeById(stored.id, client);
    const session = await issueSession(user, {
      familyId: stored.familyId,
      expiresAt: stored.expiresAt,
      executor: client,
    });

    return { type: 'ok', session };
  });

  if (outcome.type === 'ok') {
    return outcome.session;
  }

  if (outcome.type === 'race') {
    throw new AppError(
      'Your session was just refreshed elsewhere. Please retry.',
      409,
      null,
      'REFRESH_RACE'
    );
  }

  if (outcome.type === 'reuse') {
    console.warn(
      `⚠️  Refresh token reuse detected for user ${outcome.userId}; all sessions in that login chain were revoked.`
    );
  }

  throw new AppError(
    'Your session is no longer valid. Please log in again.',
    401,
    null,
    'REFRESH_INVALID'
  );
}

// Logs out THIS device: revokes the login chain the refresh token belongs to.
async function logout(rawRefreshToken) {
  if (!rawRefreshToken) return;
  await refreshTokenRepository.revokeFamilyByTokenHash(hashToken(rawRefreshToken));
}

// Logs out EVERY device: revokes all refresh tokens and invalidates all access tokens
// issued before now.
async function logoutAll(userId) {
  await db.withTransaction(async (client) => {
    await userRepository.markSessionsRevoked(userId, client);
    await refreshTokenRepository.revokeAllForUser(userId, client);
  });
}

module.exports = { register, login, issueSession, refreshSession, logout, logoutAll };