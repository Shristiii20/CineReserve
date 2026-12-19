// Business rules for reviews. Every write also refreshes the movie's stored average.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const movieRepository = require('../repositories/movieRepository');
const reviewRepository = require('../repositories/reviewRepository');

// Show "Priya S." instead of a full name: reviews are public.
function displayName(fullName) {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

async function listReviews(movieId, { page = 1, limit = 10 } = {}) {
  if (!(await movieRepository.exists(movieId))) {
    throw new AppError('Movie not found.', 404);
  }

  const { total, reviews } = await reviewRepository.listByMovie(movieId, {
    limit,
    offset: (page - 1) * limit,
  });

  return {
    reviews: reviews.map((review) => ({ ...review, userName: displayName(review.userName) })),
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
  };
}

function getMyReview(userId, movieId) {
  return reviewRepository.findByUserAndMovie(userId, movieId);
}

// Save the review AND recalculate the movie's average in ONE transaction.
// Locking the movie row first matters: without it, two simultaneous reviews could each
// calculate an average that misses the other one, and the last writer would win with a
// wrong number.
async function saveReview({ userId, movieId, rating, review }) {
  return db.withTransaction(async (client) => {
    if (!(await reviewRepository.lockMovie(movieId, client))) {
      throw new AppError('Movie not found.', 404);
    }
    await reviewRepository.upsert({ userId, movieId, rating, review }, client);
    return reviewRepository.recomputeMovieRating(movieId, client);
  });
}

async function deleteReview(userId, movieId) {
  return db.withTransaction(async (client) => {
    if (!(await reviewRepository.lockMovie(movieId, client))) {
      throw new AppError('Movie not found.', 404);
    }
    const deleted = await reviewRepository.deleteByUser(userId, movieId, client);
    if (!deleted) {
      throw new AppError('You have not reviewed this movie.', 404);
    }
    return reviewRepository.recomputeMovieRating(movieId, client);
  });
}

module.exports = { listReviews, getMyReview, saveReview, deleteReview };