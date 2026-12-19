// HTTP layer for the watchlist API.

const movieService = require('../services/movieService');
const watchlistService = require('../services/watchlistService');
const { parseIdParam } = require('../utils/params');

// GET /api/watchlist
async function list(req, res) {
  const movies = await movieService.listWatchlist(req.user.id);
  res.status(200).json({ status: 'success', data: { movies } });
}

// POST /api/watchlist/:movieId
async function add(req, res) {
  const movieId = parseIdParam(req.params.movieId, 'Movie');
  await watchlistService.add(req.user.id, movieId);
  res.status(200).json({ status: 'success', data: { inWatchlist: true } });
}

// DELETE /api/watchlist/:movieId
async function remove(req, res) {
  const movieId = parseIdParam(req.params.movieId, 'Movie');
  await watchlistService.remove(req.user.id, movieId);
  res.status(200).json({ status: 'success', data: { inWatchlist: false } });
}

module.exports = { list, add, remove };