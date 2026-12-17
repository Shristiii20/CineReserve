// HTTP layer for auth: reads the request, calls the service, writes the response.

const authService = require('../services/authService');
const { setAccessCookie, clearAccessCookie } = require('../utils/cookies');

// POST /api/auth/register
async function register(req, res) {
  const { user, accessToken } = await authService.register(req.body);
  setAccessCookie(res, accessToken); // registering also logs the user in
  res.status(201).json({ status: 'success', data: { user } });
}

// POST /api/auth/login
async function login(req, res) {
  const { user, accessToken } = await authService.login(req.body);
  setAccessCookie(res, accessToken);
  res.status(200).json({ status: 'success', data: { user } });
}

// POST /api/auth/logout
function logout(req, res) {
  clearAccessCookie(res);
  res.status(200).json({ status: 'success', message: 'Logged out.' });
}

// GET /api/auth/me
function me(req, res) {
  res.status(200).json({ status: 'success', data: { user: req.user } });
}

module.exports = { register, login, logout, me };