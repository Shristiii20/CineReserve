// Cookie settings for the access token, in one place.
//
// httpOnly : JavaScript in the page cannot read the cookie, so an XSS bug cannot steal it.
// secure   : in production the cookie is only sent over HTTPS.
// sameSite : 'lax' means the browser does not attach the cookie to cross-site POST
//            requests, which blocks the most common CSRF attacks.

const config = require('../config/environment');

const ACCESS_COOKIE_NAME = 'access_token';

function baseOptions() {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
  };
}

function setAccessCookie(res, token) {
  res.cookie(ACCESS_COOKIE_NAME, token, {
    ...baseOptions(),
    maxAge: config.jwt.accessExpiresInSeconds * 1000, // milliseconds
  });
}

// To delete a cookie the path/domain options must match the ones used to set it.
function clearAccessCookie(res) {
  res.clearCookie(ACCESS_COOKIE_NAME, baseOptions());
}

module.exports = { ACCESS_COOKIE_NAME, setAccessCookie, clearAccessCookie };