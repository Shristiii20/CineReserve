const express = require('express');
const movieController = require('../controllers/movieController');
const { authenticate } = require('../middleware/authenticate');
const { requireVerifiedEmail } = require('../middleware/authorize');
const { validateBody, validateQuery } = require('../middleware/validate');
const {
  listMoviesSchema,
  showtimesQuerySchema,
  paginationSchema,
  reviewSchema,
} = require('../validators/movieValidator');

const router = express.Router();

// Public: anyone can browse.
router.get('/', validateQuery(listMoviesSchema), movieController.listMovies);
router.get('/filters', movieController.getFilters); // must come BEFORE '/:id'
router.get('/:id', movieController.getMovie);
router.get('/:id/shows', validateQuery(showtimesQuerySchema), movieController.getShowtimes);
router.get('/:id/reviews', validateQuery(paginationSchema), movieController.listReviews);

// Logged in. Posting a review also needs a verified email (keeps spam out).
router.post(
  '/:id/reviews',
  authenticate,
  requireVerifiedEmail,
  validateBody(reviewSchema),
  movieController.saveReview
);
router.delete('/:id/reviews/me', authenticate, movieController.deleteMyReview);

module.exports = router;