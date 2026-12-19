// Rate limiting: caps how many requests one client (identified by IP) can make
// in a time window. Requests over the limit get HTTP 429 (Too Many Requests).
//
// NOTE: the counters live in this process's memory. That's fine for one server, but
// with several instances each would keep its own count. In V2 we move the counters
// to Redis so all instances share them.
//
// NOTE: behind a reverse proxy (Nginx, later) every request looks like it comes from
// the proxy's IP unless we set `app.set('trust proxy', ...)`. We'll do that then.

const rateLimit = require('express-rate-limit');
const AppError = require('../utils/AppError');

function createLimiter({ windowMs, limit, message, skipSuccessfulRequests = false }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,  // sends RateLimit-* headers so clients can see their quota
    legacyHeaders: false,
    skipSuccessfulRequests, // true = only failed requests (status >= 400) count
    // Route the rejection through our central error handler for a consistent format.
    handler: (req, res, next) => next(new AppError(message, 429, null, 'RATE_LIMITED')),
  });
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Slows password guessing: 10 FAILED logins per 15 minutes per IP.
// Successful logins don't count, so normal users are never affected.
const loginLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  skipSuccessfulRequests: true,
  message: 'Too many failed login attempts. Please try again in 15 minutes.',
});

// Limits fake-account creation: 10 sign-ups per hour per IP.
const registerLimiter = createLimiter({
  windowMs: HOUR,
  limit: 10,
  message: 'Too many sign-up attempts from this network. Please try again later.',
});

// Generous, but stops a stolen or looping client from hammering the refresh endpoint.
const refreshLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 60,
  message: 'Too many session refresh requests. Please try again shortly.',
});

// Stops someone using our server to spam a victim's inbox with reset emails.
const forgotPasswordLimiter = createLimiter({
  windowMs: HOUR,
  limit: 5,
  message: 'Too many password reset requests. Please try again in an hour.',
});

const resetPasswordLimiter = createLimiter({
  windowMs: HOUR,
  limit: 10,
  message: 'Too many attempts. Please try again later.',
});

const resendVerificationLimiter = createLimiter({
  windowMs: HOUR,
  limit: 5,
  message: 'Too many verification emails requested. Please try again in an hour.',
});

// Someone with a hijacked session could try to guess the current password here.
const changePasswordLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 5,
  skipSuccessfulRequests: true,
  message: 'Too many failed attempts. Please try again in 15 minutes.',
});

module.exports = {
  loginLimiter,
  registerLimiter,
  refreshLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter,
  resendVerificationLimiter,
  changePasswordLimiter,
};