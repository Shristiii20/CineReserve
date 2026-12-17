// Routes that render EJS pages.

const express = require('express');
const { requirePageLogin } = require('../middleware/authenticate');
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
  });
});

// GET /register
router.get('/register', (req, res) => {
  if (req.user) {
    return res.redirect('/');
  }
  return res.render('auth/register', {
    title: 'Sign up | CineReserve',
    redirectTo: safeRedirectPath(req.query.next),
  });
});

// GET /account   (login required; anonymous visitors are sent to /login)
router.get('/account', requirePageLogin, (req, res) => {
  res.render('account', { title: 'My account | CineReserve' });
});

module.exports = router;