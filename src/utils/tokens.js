// Helpers for opaque tokens (refresh tokens now; email-verification and password-reset
// tokens in 3C).
//
// An opaque token is just a long random string with no meaning. We email/send the raw
// token to the user and store ONLY its SHA-256 hash. If the database leaks, the hashes
// can't be turned back into working tokens.
//
// Why SHA-256 here but bcrypt for passwords? Passwords are short and guessable, so the
// hash must be slow. These tokens are 384 random bits, so guessing is impossible even
// with a fast hash.

const crypto = require('crypto');

function generateOpaqueToken(bytes = 48) {
  return crypto.randomBytes(bytes).toString('base64url'); // 64 URL-safe characters
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex'); // always 64 hex chars
}

module.exports = { generateOpaqueToken, hashToken };