// Routes that render EJS pages.

const express = require('express');
const { requirePageLogin } = require('../middleware/authenticate');
const accountController = require('../controllers/accountController');
const { safeRedirectPath } = require('../utils/safeRedirect');

const router = express.Router();

// GET /
router.get('/', (req, res) => {
  res.render('home', { title: 'CineReserve | Book Your Seat' });
});

// GET /login   (already logged in? go home)
router.get('/login', (req, res) => {
  if (req.user) {
    return res.redirect('/');
  }
  return res.render('auth/login', {
    title: 'Log in | CineReserve',
    redirectTo: safeRedirectPath(req.query.next),
    notice: req.query.reset === '1' ? 'Your password was updated. Please log in.' : null,
  });
});

// GET /register   (new users land on /account so they see the "verify your email" prompt)
router.get('/register', (req, res) => {
  if (req.user) {
    return res.redirect('/');
  }
  return res.render('auth/register', {
    title: 'Sign up | CineReserve',
    redirectTo: safeRedirectPath(req.query.next, '/account'),
  });
});

// GET /forgot-password
router.get('/forgot-password', (req, res) => {
  res.render('auth/forgot-password', { title: 'Forgot password | CineReserve' });
});

// GET /reset-password?token=...   (the link from the email)
router.get('/reset-password', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.render('auth/reset-password', {
    title: 'Reset password | CineReserve',
    token: typeof req.query.token === 'string' ? req.query.token : '',
  });
});

// GET /verify-email?token=...   (the link from the email)
router.get('/verify-email', accountController.verifyEmailPage);

// GET /session/refresh   (landing page used when an access token has expired)
router.get('/session/refresh', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.render('auth/refresh', {
    title: 'Refreshing session | CineReserve',
    redirectTo: safeRedirectPath(req.query.next),
  });
});

// GET /account   (login required)
router.get('/account', requirePageLogin, (req, res) => {
  res.render('account', { title: 'My account | CineReserve' });
});

module.exports = router;