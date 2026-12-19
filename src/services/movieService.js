// Business rules for browsing movies.

const AppError = require('../utils/AppError');
const movieRepository = require('../repositories/movieRepository');

const DEFAULT_LIMIT = 12;

async function listMovies(query = {}) {
  const status = query.status || 'NOW_SHOWING';
  // Sensible default order: newest first for "now showing", soonest first for "upcoming".
  const sort = query.sort || (status === 'UPCOMING' ? 'soonest' : 'release');
  const page = query.page || 1;
  const limit = query.limit || DEFAULT_LIMIT;

  const filters = {
    status,
    genre: query.genre,
    language: query.language,
    city: query.city,
    date: query.date,
    format: query.format,
    q: query.q,
  };

  const { movies, total } = await movieRepository.list(filters, { sort, page, limit });

  return {
    movies,
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    applied: { ...filters, sort }, // what was actually used, so pages can pre-select the filters
  };
}

async function getMovie(id) {
  const movie = await movieRepository.findById(id);
  if (!movie) {
    throw new AppError('Movie not found.', 404);
  }
  return movie;
}

function getFilterOptions() {
  return movieRepository.getFilterOptions();
}

function listWatchlist(userId) {
  return movieRepository.listByWatchlist(userId);
}

module.exports = { listMovies, getMovie, getFilterOptions, listWatchlist };