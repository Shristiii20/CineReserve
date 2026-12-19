// Business rules for the watchlist.

const AppError = require('../utils/AppError');
const watchlistRepository = require('../repositories/watchlistRepository');

async function add(userId, movieId) {
  try {
    await watchlistRepository.add(userId, movieId);
  } catch (err) {
    // 23503 = foreign key violation: that movie id doesn't exist.
    if (err.code === '23503') {
      throw new AppError('Movie not found.', 404);
    }
    throw err;
  }
}

function remove(userId, movieId) {
  return watchlistRepository.remove(userId, movieId);
}

function isInWatchlist(userId, movieId) {
  return watchlistRepository.contains(userId, movieId);
}

module.exports = { add, remove, isInWatchlist };