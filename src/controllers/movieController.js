// HTTP layer for the catalogue: JSON API handlers and server-rendered pages.

const movieService = require('../services/movieService');
const showService = require('../services/showService');
const reviewService = require('../services/reviewService');
const watchlistService = require('../services/watchlistService');
const { parseIdParam } = require('../utils/params');

// ------------------------------------------------------------------
// JSON API
// ------------------------------------------------------------------

// GET /api/movies
async function listMovies(req, res) {
  const { movies, pagination, applied } = await movieService.listMovies(req.validatedQuery);
  res.status(200).json({ status: 'success', data: { movies, pagination, applied } });
}

// GET /api/movies/filters
async function getFilters(req, res) {
  const options = await movieService.getFilterOptions();
  res.status(200).json({ status: 'success', data: options });
}

// GET /api/movies/:id
async function getMovie(req, res) {
  const movie = await movieService.getMovie(parseIdParam(req.params.id, 'Movie'));
  res.status(200).json({ status: 'success', data: { movie } });
}

// GET /api/movies/:id/shows
async function getShowtimes(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const showtimes = await showService.getShowtimes(movieId, req.validatedQuery);
  res.status(200).json({ status: 'success', data: showtimes });
}

// GET /api/movies/:id/reviews
async function listReviews(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const result = await reviewService.listReviews(movieId, req.validatedQuery);
  res.status(200).json({ status: 'success', data: result });
}

// POST /api/movies/:id/reviews   (create or update MY review)
async function saveReview(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const rating = await reviewService.saveReview({
    userId: req.user.id,
    movieId,
    rating: req.body.rating,
    review: req.body.review,
  });
  res.status(200).json({ status: 'success', data: rating });
}

// DELETE /api/movies/:id/reviews/me
async function deleteMyReview(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const rating = await reviewService.deleteReview(req.user.id, movieId);
  res.status(200).json({ status: 'success', data: rating });
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------

// Builds /movies?... links for pagination, keeping the current filters.
function buildPageUrl(applied, page) {
  const params = new URLSearchParams();
  Object.entries(applied).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  });
  params.set('page', String(page));
  return `/movies?${params.toString()}`;
}

// GET /
async function homePage(req, res) {
  const { movies } = await movieService.listMovies({ limit: 6 });
  res.render('home', { title: 'CineReserve | Book Your Seat', movies });
}

// GET /movies
async function moviesPage(req, res) {
  const [result, options] = await Promise.all([
    movieService.listMovies(req.validatedQuery),
    movieService.getFilterOptions(),
  ]);

  res.render('movies/index', {
    title: 'Movies | CineReserve',
    movies: result.movies,
    pagination: result.pagination,
    applied: result.applied,
    options,
    pageUrl: (page) => buildPageUrl(result.applied, page),
  });
}

// GET /movies/:id
async function movieDetailPage(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');

  const [movie, reviewData, options] = await Promise.all([
    movieService.getMovie(movieId),
    reviewService.listReviews(movieId, { page: 1, limit: 5 }),
    movieService.getFilterOptions(),
  ]);

  let myReview = null;
  let inWatchlist = false;
  if (req.user) {
    [myReview, inWatchlist] = await Promise.all([
      reviewService.getMyReview(req.user.id, movieId),
      watchlistService.isInWatchlist(req.user.id, movieId),
    ]);
  }

  res.render('movies/detail', {
    title: `${movie.title} | CineReserve`,
    movie,
    reviews: reviewData.reviews,
    reviewTotal: reviewData.pagination.total,
    options,
    myReview,
    inWatchlist,
  });
}

// GET /watchlist
async function watchlistPage(req, res) {
  const movies = await movieService.listWatchlist(req.user.id);
  res.render('movies/watchlist', { title: 'My watchlist | CineReserve', movies });
}

module.exports = {
  listMovies,
  getFilters,
  getMovie,
  getShowtimes,
  listReviews,
  saveReview,
  deleteMyReview,
  homePage,
  moviesPage,
  movieDetailPage,
  watchlistPage,
};