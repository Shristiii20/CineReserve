// Business rules for managing movies. Every change and its audit-log entry are written in
// ONE transaction, so there can never be a change without a record of who made it.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const movieAdminRepository = require('../repositories/movieAdminRepository');
const movieRepository = require('../repositories/movieRepository');
const auditRepository = require('../repositories/auditRepository');
const posterService = require('./posterService');

const DEFAULT_LIMIT = 20;

// context = { actorId, ip } of the admin performing the action.

async function listMovies(query = {}) {
  const page = query.page || 1;
  const limit = query.limit || DEFAULT_LIMIT;

  const { movies, total } = await movieAdminRepository.list(
    { status: query.status, q: query.q },
    { limit, offset: (page - 1) * limit }
  );

  return {
    movies,
    pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    applied: { status: query.status, q: query.q },
  };
}

// Turns the genre/language NAMES the admin chose into database ids, rejecting unknown ones.
async function resolveIds(kind, names, client) {
  const rows =
    kind === 'genre'
      ? await movieAdminRepository.findGenres(names, client)
      : await movieAdminRepository.findLanguages(names, client);

  const found = new Set(rows.map((row) => row.name.toLowerCase()));
  const unknown = names.filter((name) => !found.has(name));

  if (unknown.length > 0) {
    const field = kind === 'genre' ? 'genres' : 'languages';
    const message = `Unknown ${kind}: ${unknown.join(', ')}.`;
    throw new AppError(message, 422, [{ field, message }]);
  }

  return rows.map((row) => row.id);
}

function translateDuplicateTitle(err) {
  if (err.code === '23505' && err.constraint === 'movies_title_release_key') {
    return new AppError('A movie with this title and release date already exists.', 409);
  }
  return err;
}

async function createMovie(data, context) {
  let movieId;

  try {
    movieId = await db.withTransaction(async (client) => {
      const genreIds = await resolveIds('genre', data.genres, client);
      const languageIds = await resolveIds('language', data.languages, client);

      const id = await movieAdminRepository.insert(data, client);
      await movieAdminRepository.syncGenres(id, genreIds, client);
      await movieAdminRepository.syncLanguages(id, languageIds, client);

      await auditRepository.record(
        {
          actorId: context.actorId,
          action: 'MOVIE_CREATED',
          entityType: 'movie',
          entityId: id,
          details: { title: data.title, status: data.status },
          ipAddress: context.ip,
        },
        client
      );

      return id;
    });
  } catch (err) {
    throw translateDuplicateTitle(err);
  }

  return movieRepository.findById(movieId);
}

async function updateMovie(movieId, data, context) {
  let oldPosterUrl = null;

  try {
    await db.withTransaction(async (client) => {
      // Lock first: no one else can change this movie until we finish.
      const current = await movieAdminRepository.lockById(movieId, client);
      if (!current) {
        throw new AppError('Movie not found.', 404);
      }
      oldPosterUrl = current.posterUrl;

      // Archiving hides a movie from customers, so refuse while people could still book it.
      if (data.status === 'ARCHIVED' && current.status !== 'ARCHIVED') {
        const upcoming = await movieAdminRepository.countUpcomingShows(movieId, client);
        if (upcoming > 0) {
          throw new AppError(
            `Cancel its ${upcoming} upcoming show${upcoming === 1 ? '' : 's'} before archiving this movie.`,
            409,
            null,
            'HAS_UPCOMING_SHOWS'
          );
        }
      }

      await movieAdminRepository.updateColumns(movieId, data, client);

      if (data.genres) {
        const genreIds = await resolveIds('genre', data.genres, client);
        await movieAdminRepository.syncGenres(movieId, genreIds, client);
      }

      if (data.languages) {
        const languageIds = await resolveIds('language', data.languages, client);
        await movieAdminRepository.syncLanguages(movieId, languageIds, client);
      }

      await auditRepository.record(
        {
          actorId: context.actorId,
          action: data.status && data.status !== current.status ? 'MOVIE_STATUS_CHANGED' : 'MOVIE_UPDATED',
          entityType: 'movie',
          entityId: movieId,
          details: {
            fields: Object.keys(data),
            ...(data.status && data.status !== current.status ? { from: current.status, to: data.status } : {}),
          },
          ipAddress: context.ip,
        },
        client
      );
    });
  } catch (err) {
    // 23503 = foreign key violation. Here: a language still used by existing shows.
    if (err.code === '23503' && err.constraint === 'shows_movie_language_fkey') {
      throw new AppError(
        'A language you removed is used by existing shows. Cancel those shows first.',
        409,
        [{ field: 'languages', message: 'A removed language is used by existing shows.' }]
      );
    }
    throw translateDuplicateTitle(err);
  }

  // If the poster was replaced, delete the old file. AFTER the commit, so a failed
  // transaction can never leave a movie pointing at a deleted file.
  if (data.posterUrl !== undefined && oldPosterUrl && oldPosterUrl !== data.posterUrl) {
    await posterService.deleteByUrl(oldPosterUrl);
  }

  return movieRepository.findById(movieId);
}

async function uploadPoster(movieId, file, context) {
  if (!file) {
    throw new AppError('Choose an image file to upload.', 422, [
      { field: 'poster', message: 'Choose an image file to upload.' },
    ]);
  }

  // Validates the bytes and writes the file. Throws if it isn't a real image.
  const saved = await posterService.saveFile(movieId, file.buffer);

  let oldPosterUrl;
  try {
    oldPosterUrl = await db.withTransaction(async (client) => {
      const current = await movieAdminRepository.lockById(movieId, client);
      if (!current) {
        throw new AppError('Movie not found.', 404);
      }

      await movieAdminRepository.updateColumns(movieId, { posterUrl: saved.url }, client);
      await auditRepository.record(
        {
          actorId: context.actorId,
          action: 'MOVIE_POSTER_UPLOADED',
          entityType: 'movie',
          entityId: movieId,
          details: { posterUrl: saved.url },
          ipAddress: context.ip,
        },
        client
      );

      return current.posterUrl;
    });
  } catch (err) {
    await posterService.deleteByUrl(saved.url); // don't leave an orphan file behind
    throw err;
  }

  if (oldPosterUrl && oldPosterUrl !== saved.url) {
    await posterService.deleteByUrl(oldPosterUrl);
  }

  return { posterUrl: saved.url };
}

module.exports = { listMovies, createMovie, updateMovie, uploadPoster };