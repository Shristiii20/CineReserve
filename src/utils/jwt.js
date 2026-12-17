// Creating and verifying access tokens (JWTs).
//
// A JWT is three base64url parts: header.payload.signature.
// The payload is only ENCODED, not encrypted, so anyone can read it.
// The signature (HMAC with our secret) is what stops people from changing it.
// Never put secrets in the payload.

const jwt = require('jsonwebtoken');
const config = require('../config/environment');

const ALGORITHM = 'HS256';

function signAccessToken(user) {
  return jwt.sign(
    { role: user.role },                       // custom claim
    config.jwt.accessSecret,
    {
      algorithm: ALGORITHM,
      subject: String(user.id),                // "sub": who the token is about
      issuer: config.jwt.issuer,               // "iss": who created it
      expiresIn: config.jwt.accessExpiresInSeconds, // "exp": when it stops working
    }
  );
}

// Throws TokenExpiredError / JsonWebTokenError if the token is bad.
// Pinning `algorithms` blocks "alg: none" and algorithm-confusion attacks.
function verifyAccessToken(token) {
  return jwt.verify(token, config.jwt.accessSecret, {
    algorithms: [ALGORITHM],
    issuer: config.jwt.issuer,
  });
}

module.exports = { signAccessToken, verifyAccessToken };