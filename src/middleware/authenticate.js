// Identifies who is making the request, from the access-token cookie.
//
//   attachUser       : runs on EVERY request. Sets req.user if the cookie holds a valid token
//                      for an active user. It never rejects the request by itself.
//   authenticate     : for API routes. Rejects with 401 if nobody is logged in.
//   requirePageLogin : for EJS pages. Redirects to /login instead of returning JSON.

const AppError = require('../utils/AppError');
const userRepository = require('../repositories/userRepository');
const { verifyAccessToken } = require('../utils/jwt');
const { ACCESS_COOKIE_NAME } = require('../utils/cookies');

async function attachUser(req, res, next) {
  res.locals.currentUser = null; // EJS templates read this (navbar)

  const token = req.cookies && req.cookies[ACCESS_COOKIE_NAME];
  if (!token) {
    return next();
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    // Remember WHY it failed so authenticate() can give a helpful message.
    req.authError = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    return next();
  }

  try {
    // We re-load the user on every request so a disabled account or a changed role
    // takes effect immediately. The trade-off is one small indexed query per request.
    const user = await userRepository.findById(payload.sub);

    if (!user || !user.isActive) {
      req.authError = 'TOKEN_INVALID';
      return next();
    }

    req.user = user;
    res.locals.currentUser = user;
    return next();
  } catch (err) {
    return next(err); // a real database error, not an auth problem
  }
}

function authenticate(req, res, next) {
  if (req.user) {
    return next();
  }

  const message =
    req.authError === 'TOKEN_EXPIRED'
      ? 'Your session has expired. Please log in again.'
      : 'Authentication required.';

  return next(new AppError(message, 401));
}

function requirePageLogin(req, res, next) {
  if (req.user) {
    return next();
  }
  const nextUrl = encodeURIComponent(req.originalUrl);
  return res.redirect(`/login?next=${nextUrl}`);
}

module.exports = { attachUser, authenticate, requirePageLogin };