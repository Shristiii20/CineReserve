// Business logic for registration and login. No Express objects (req/res) in here,
// so this file is easy to unit-test and reuse.

const bcrypt = require('bcrypt');
const config = require('../config/environment');
const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const { signAccessToken } = require('../utils/jwt');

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

async function register({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  try {
    // The role is ALWAYS 'CUSTOMER' here. We never take it from the request body,
    // otherwise anyone could register themselves as an admin.
    const user = await userRepository.create({ name, email, passwordHash });
    return { user, accessToken: signAccessToken(user) };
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
  return { user, accessToken: signAccessToken(user) };
}

module.exports = { register, login };