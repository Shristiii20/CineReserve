// Routes that render EJS pages.

const express = require('express');
const { requirePageLogin } = require('../middleware/authenticate');
const { authorize } = require('../middleware/authorize');
const { validateQuery } = require('../middleware/validate');
const { listMoviesSchema } = require('../validators/movieValidator');
const { adminListMoviesSchema, adminListTheatresSchema } = require('../validators/adminValidator');
const { scheduleQuerySchema } = require('../validators/showValidator');
const accountController = require('../controllers/accountController');
const movieController = require('../controllers/movieController');
const reservationController = require('../controllers/reservationController');
const bookingController = require('../controllers/bookingController');
const adminController = require('../controllers/adminController');
const ownerController = require('../controllers/ownerController');
const { safeRedirectPath } = require('../utils/safeRedirect');

const router = express.Router();

// ----- Catalogue -----
router.get('/', movieController.homePage);
router.get('/movies', validateQuery(listMoviesSchema), movieController.moviesPage);
router.get('/movies/:id', movieController.movieDetailPage);
router.get('/watchlist', requirePageLogin, movieController.watchlistPage);

// ----- Booking -----
router.get('/shows/:id', reservationController.seatPage);
router.get('/checkout/:holdId', requirePageLogin, bookingController.checkoutPage);
router.get('/bookings', requirePageLogin, bookingController.historyPage);
router.get('/bookings/:reference', requirePageLogin, bookingController.detailPage);

// ----- Admin pages -----
// Not logged in -> redirected to /login. Logged in but not an admin -> 403 error page.
const adminOnly = [requirePageLogin, authorize('ADMIN')];

router.get('/admin', ...adminOnly, adminController.dashboardPage);
router.get('/admin/movies', ...adminOnly, validateQuery(adminListMoviesSchema), adminController.moviesPage);
router.get('/admin/movies/new', ...adminOnly, adminController.newMoviePage);
router.get('/admin/movies/:id/edit', ...adminOnly, adminController.editMoviePage);
router.get('/admin/theatres', ...adminOnly, validateQuery(adminListTheatresSchema), adminController.theatresPage);

// ----- Theatre owner pages -----
const ownerOnly = [requirePageLogin, authorize('THEATRE_OWNER')];

router.get('/owner', ...ownerOnly, ownerController.dashboardPage);
router.get('/owner/theatres/new', ...ownerOnly, ownerController.newTheatrePage);
router.get('/owner/theatres/:id', ...ownerOnly, ownerController.theatrePage);
router.get('/owner/theatres/:id/edit', ...ownerOnly, ownerController.editTheatrePage);
router.get('/owner/theatres/:id/screens/new', ...ownerOnly, ownerController.newScreenPage);
router.get('/owner/theatres/:id/schedule', ...ownerOnly, validateQuery(scheduleQuerySchema), ownerController.schedulePage);
router.get('/owner/screens/:id', ...ownerOnly, ownerController.screenPage);

// ----- Auth pages -----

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