// Cookie handling for the session, in one place.
//
// TWO cookies:
//  access_token  : short-lived JWT, sent to every route (path "/").
//  refresh_token : long-lived opaque token, sent ONLY to /api/auth/* (path "/api/auth"),
//                  so it travels over the network as rarely as possible.
//
// Both are httpOnly (JavaScript can't read them), SameSite=Lax (blocks most CSRF),
// and Secure in production (HTTPS only).
//
// The access COOKIE deliberately lives as long as the session, even though the JWT
// inside expires after 15 minutes. That way the server can see "expired token" (and
// refresh it) instead of the browser silently dropping the cookie, which would look
// like "never logged in".

const config = require('../config/environment');

const ACCESS_COOKIE_NAME = 'access_token';
const REFRESH_COOKIE_NAME = 'refresh_token';
const REFRESH_COOKIE_PATH = '/api/auth';

function baseOptions(path) {
  return {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path,
  };
}

// session = { accessToken, refreshToken, refreshExpiresAt (Date) }
function setSessionCookies(res, session) {
  const maxAge = Math.max(session.refreshExpiresAt.getTime() - Date.now(), 0); // milliseconds

  res.cookie(ACCESS_COOKIE_NAME, session.accessToken, { ...baseOptions('/'), maxAge });
  res.cookie(REFRESH_COOKIE_NAME, session.refreshToken, { ...baseOptions(REFRESH_COOKIE_PATH), maxAge });
}

// To delete a cookie the path must match the one used to set it.
function clearSessionCookies(res) {
  res.clearCookie(ACCESS_COOKIE_NAME, baseOptions('/'));
  res.clearCookie(REFRESH_COOKIE_NAME, baseOptions(REFRESH_COOKIE_PATH));
}

module.exports = {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  setSessionCookies,
  clearSessionCookies,
};