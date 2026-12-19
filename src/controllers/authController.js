// HTTP layer for auth: reads the request, calls the service, writes the response.

const authService = require('../services/authService');
const accountService = require('../services/accountService');
const {
  REFRESH_COOKIE_NAME,
  setSessionCookies,
  clearSessionCookies,
} = require('../utils/cookies');

// POST /api/auth/register
async function register(req, res) {
  const session = await authService.register(req.body);
  setSessionCookies(res, session); // registering also logs the user in

  // Fire and forget: a slow or broken mail server must never block or break sign-up.
  // (In V2 this moves to a background queue with retries.)
  accountService.requestEmailVerification(session.user).catch((err) => {
    console.error('Verification email failed:', err.message);
  });

  res.status(201).json({ status: 'success', data: { user: session.user } });
}

// POST /api/auth/login
async function login(req, res) {
  const session = await authService.login(req.body);
  setSessionCookies(res, session);
  res.status(200).json({ status: 'success', data: { user: session.user } });
}

// POST /api/auth/refresh
async function refresh(req, res) {
  let session;
  try {
    session = await authService.refreshSession(req.cookies[REFRESH_COOKIE_NAME]);
  } catch (err) {
    // A failed refresh means the cookies are useless, so remove them.
    // Exception: REFRESH_RACE. Another tab just rotated the token and already set fresh
    // cookies. Clearing them here would log the user out.
    if (err.errorCode !== 'REFRESH_RACE') {
      clearSessionCookies(res);
    }
    throw err;
  }

  setSessionCookies(res, session);
  res.status(200).json({ status: 'success', data: { user: session.user } });
}

// POST /api/auth/logout   (works even with an expired access token)
async function logout(req, res) {
  await authService.logout(req.cookies[REFRESH_COOKIE_NAME]);
  clearSessionCookies(res);
  res.status(200).json({ status: 'success', message: 'Logged out.' });
}

// POST /api/auth/logout-all
async function logoutAll(req, res) {
  await authService.logoutAll(req.user.id);
  clearSessionCookies(res);
  res.status(200).json({ status: 'success', message: 'Logged out from all devices.' });
}

// GET /api/auth/me
function me(req, res) {
  res.status(200).json({ status: 'success', data: { user: req.user } });
}

module.exports = { register, login, refresh, logout, logoutAll, me };