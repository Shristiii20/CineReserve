// Identifies who is making the request, from the access-token cookie.
//
//   attachUser       : runs on EVERY request. Sets req.user if the cookie holds a valid token
//                      for an active user. It never rejects the request by itself.
//   authenticate     : for API routes. Rejects with 401 if nobody is logged in.
//   requirePageLogin : for EJS pages. Redirects instead of returning JSON.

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
    // Remember WHY it failed so authenticate() and the front end can react properly.
    req.authError = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    return next();
  }

  try {
    // We re-load the user on every request so a disabled account, a changed role or a
    // "log out everywhere" takes effect immediately. The cost is one indexed query.
    const record = await userRepository.findByIdForAuth(payload.sub);

    if (!record || !record.user.isActive) {
      req.authError = 'TOKEN_INVALID';
      return next();
    }

    // "Log out of all devices": tokens issued before this moment are dead.
    // (JWT `iat` is in whole seconds, so we compare in seconds.)
    const { user, tokensValidAfter } = record;
    if (tokensValidAfter && payload.iat < Math.floor(tokensValidAfter.getTime() / 1000)) {
      req.authError = 'TOKEN_REVOKED';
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

  if (req.authError === 'TOKEN_EXPIRED') {
    // The front end sees this code and silently calls /api/auth/refresh.
    return next(new AppError('Your session has expired.', 401, null, 'TOKEN_EXPIRED'));
  }

  if (req.authError === 'TOKEN_REVOKED') {
    return next(new AppError('Your session was ended. Please log in again.', 401, null, 'TOKEN_REVOKED'));
  }

  return next(new AppError('Authentication required.', 401, null, 'AUTH_REQUIRED'));
}

function requirePageLogin(req, res, next) {
  if (req.user) {
    return next();
  }

  const nextUrl = encodeURIComponent(req.originalUrl);

  // Expired access token: a tiny page renews the session and sends the user back.
  if (req.authError === 'TOKEN_EXPIRED') {
    return res.redirect(`/session/refresh?next=${nextUrl}`);
  }

  return res.redirect(`/login?next=${nextUrl}`);
}

module.exports = { attachUser, authenticate, requirePageLogin };