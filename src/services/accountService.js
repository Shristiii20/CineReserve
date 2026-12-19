// Business logic for email verification, password reset/change and profile edits.
//
// One-time tokens (verification and reset links) follow the same rules as refresh tokens:
//  - random, long, unguessable
//  - only the SHA-256 HASH is stored
//  - expire after a short time
//  - single use (used_at is set the moment they're consumed)
//  - creating a new one invalidates the older ones

const bcrypt = require('bcrypt');
const config = require('../config/environment');
const db = require('../config/database');
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const refreshTokenRepository = require('../repositories/refreshTokenRepository');
const oneTimeTokens = require('../repositories/oneTimeTokenRepository');
const authService = require('./authService');
const emailService = require('./emailService');
const { generateOpaqueToken, hashToken } = require('../utils/tokens');

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;          // 1 hour

// Creates a token (invalidating older ones) and returns the RAW value to put in the email.
async function createOneTimeToken(type, userId, ttlMs) {
  const rawToken = generateOpaqueToken();

  await db.withTransaction(async (client) => {
    await oneTimeTokens.invalidateUnused(type, userId, client);
    await oneTimeTokens.create(
      type,
      { userId, tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + ttlMs) },
      client
    );
  });

  return rawToken;
}

// ---------------------------------------------------------------------
// Email verification
// ---------------------------------------------------------------------

async function requestEmailVerification(user) {
  const rawToken = await createOneTimeToken('EMAIL_VERIFICATION', user.id, EMAIL_VERIFICATION_TTL_MS);
  await emailService.sendVerificationEmail(user, rawToken);
}

async function resendVerification(user) {
  if (user.isEmailVerified) {
    throw new AppError('Your email is already verified.', 409);
  }

  try {
    await requestEmailVerification(user);
  } catch (err) {
    console.error('Resend verification failed:', err.message);
    throw new AppError('We could not send the email right now. Please try again later.', 503);
  }
}

async function verifyEmail(rawToken) {
  const invalid = () =>
    new AppError('This verification link is invalid or has expired.', 400, null, 'TOKEN_INVALID');

  if (!rawToken) throw invalid();

  const userId = await db.withTransaction(async (client) => {
    const stored = await oneTimeTokens.findByHashForUpdate(
      'EMAIL_VERIFICATION',
      hashToken(rawToken),
      client
    );

    if (!stored || stored.usedAt || stored.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    await oneTimeTokens.markUsed('EMAIL_VERIFICATION', stored.id, client);
    await oneTimeTokens.invalidateUnused('EMAIL_VERIFICATION', stored.userId, client);
    await userRepository.markEmailVerified(stored.userId, client);
    return stored.userId;
  });

  if (!userId) throw invalid();
}

// ---------------------------------------------------------------------
// Forgot / reset password
// ---------------------------------------------------------------------

// The controller answers "if that account exists, we sent an email" IMMEDIATELY and runs
// this in the background. That way the response is identical (in content AND timing)
// whether or not the email belongs to a user, so nobody can probe which emails exist.
async function requestPasswordReset(email) {
  const user = await userRepository.findByEmail(email);
  if (!user || !user.isActive) return;

  const rawToken = await createOneTimeToken('PASSWORD_RESET', user.id, PASSWORD_RESET_TTL_MS);
  await emailService.sendPasswordResetEmail(user, rawToken);
}

async function resetPassword({ token, password }) {
  // Hash BEFORE opening the transaction: bcrypt is slow and we don't want to hold
  // row locks while it runs.
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  const userId = await db.withTransaction(async (client) => {
    const stored = await oneTimeTokens.findByHashForUpdate('PASSWORD_RESET', hashToken(token), client);

    if (!stored || stored.usedAt || stored.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    // Everything below succeeds together or not at all.
    await oneTimeTokens.markUsed('PASSWORD_RESET', stored.id, client);
    await oneTimeTokens.invalidateUnused('PASSWORD_RESET', stored.userId, client);
    await userRepository.updatePassword(stored.userId, passwordHash, client);

    // Whoever knew the old password (maybe an attacker) must lose access everywhere.
    await userRepository.markSessionsRevoked(stored.userId, client);
    await refreshTokenRepository.revokeAllForUser(stored.userId, client);
    return stored.userId;
  });

  if (!userId) {
    throw new AppError(
      'This reset link is invalid or has expired. Please request a new one.',
      400,
      null,
      'TOKEN_INVALID'
    );
  }

  // Security notification (background; failure must not undo the reset).
  const user = await userRepository.findById(userId);
  if (user) {
    emailService.sendPasswordChangedEmail(user).catch((err) => {
      console.error('Password-changed email failed:', err.message);
    });
  }
}

// ---------------------------------------------------------------------
// Change password (logged-in user)
// ---------------------------------------------------------------------

async function changePassword(userId, { currentPassword, newPassword }) {
  const record = await userRepository.findByIdWithPassword(userId);
  if (!record) {
    throw new AppError('Authentication required.', 401);
  }

  const currentMatches = await bcrypt.compare(currentPassword, record.passwordHash);
  if (!currentMatches) {
    throw new AppError('Current password is incorrect.', 400, [
      { field: 'currentPassword', message: 'Current password is incorrect.' },
    ]);
  }

  const sameAsOld = await bcrypt.compare(newPassword, record.passwordHash);
  if (sameAsOld) {
    throw new AppError('New password must be different from the current one.', 400, [
      { field: 'newPassword', message: 'New password must be different from the current one.' },
    ]);
  }

  const newHash = await bcrypt.hash(newPassword, config.bcryptRounds);
  const { passwordHash, ...user } = record;

  // Change the password, sign out every device, and start a fresh session for THIS
  // device, all in one transaction.
  const session = await db.withTransaction(async (client) => {
    await userRepository.updatePassword(userId, newHash, client);
    await userRepository.markSessionsRevoked(userId, client);
    await refreshTokenRepository.revokeAllForUser(userId, client);
    return authService.issueSession(user, { executor: client });
  });

  emailService.sendPasswordChangedEmail(user).catch((err) => {
    console.error('Password-changed email failed:', err.message);
  });

  return session;
}

// ---------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------

async function updateProfile(userId, { name, phone }) {
  return userRepository.updateProfile(userId, { name, phone });
}

module.exports = {
  requestEmailVerification,
  resendVerification,
  verifyEmail,
  requestPasswordReset,
  resetPassword,
  changePassword,
  updateProfile,
};