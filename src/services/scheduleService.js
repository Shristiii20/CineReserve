// Business rules for scheduling shows.
//
// TWO LAYERS PROTECT AGAINST DOUBLE-BOOKING A SCREEN:
//   1. This service checks for overlaps with the interval algorithm, to give a friendly,
//      specific message ("busy: Neon Horizon runs 10:00 am to 1:03 pm").
//   2. The database exclusion constraint `shows_no_overlap` (migration 005) is the real
//      guarantee. If two requests pass layer 1 at the same instant, the database lets
//      exactly one of them in and rejects the other with error code 23P01.
//
// Every function takes `ownerId` and every query checks it (an owner can only schedule on
// their own screens).

const db = require('../config/database');
const AppError = require('../utils/AppError');
const screenRepository = require('../repositories/screenRepository');
const theatreRepository = require('../repositories/theatreRepository');
const seatRepository = require('../repositories/seatRepository');
const showRepository = require('../repositories/showRepository');
const auditRepository = require('../repositories/auditRepository');
const { calculateShowTimes, findConflicts, isWithinOperatingHours } = require('../algorithms/intervalScheduling');
const { istDateTimeToUtc, todayInIst, formatIstTime, toIstLocal, toMinutes } = require('../utils/dates');

const MIN_LEAD_MINUTES = 30; // a show must be scheduled at least this far ahead
const MAX_DAYS_AHEAD = 90;
const MINUTES_PER_DAY = 1440;

const unprocessable = (field, message) => new AppError(message, 422, [{ field, message }]);

function conflictError(conflicts) {
  const first = conflicts[0];
  const message =
    `This screen is busy at that time: "${first.movieTitle}" runs ${formatIstTime(first.startTime)} ` +
    `to ${formatIstTime(first.blockedUntil)} (including interval and cleaning).`;
  return new AppError(message, 409, [{ field: 'time', message }], 'SCREEN_BUSY');
}

// The database's version of the same refusal (the race-condition case).
function raceConflictError() {
  const message = 'Another show was just scheduled on this screen at that time. Pick a different time.';
  return new AppError(message, 409, [{ field: 'time', message }], 'SCREEN_BUSY');
}

// Checks that don't depend on the screen's other shows.
function assertSchedulingRules({ movie, theatre, date, time, startTime }) {
  const now = Date.now();

  if (startTime.getTime() < now + MIN_LEAD_MINUTES * 60 * 1000) {
    throw unprocessable('time', `Shows must start at least ${MIN_LEAD_MINUTES} minutes from now.`);
  }
  if (startTime.getTime() > now + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000) {
    throw unprocessable('date', `Shows can be scheduled at most ${MAX_DAYS_AHEAD} days ahead.`);
  }
  if (date < movie.releaseDate) {
    throw unprocessable('date', `This movie releases on ${movie.releaseDate}; shows can't start earlier.`);
  }
  if (!isWithinOperatingHours(toMinutes(time), toMinutes(theatre.opensAt), toMinutes(theatre.closesAt))) {
    throw unprocessable(
      'time',
      `Shows must start within the theatre's opening hours (${theatre.opensAt} to ${theatre.closesAt}).`
    );
  }
}

// Turns { Classic: 180 } (rupees) into parallel arrays of names and integer paise,
// rejecting category names that don't exist.
async function resolvePriceOverrides(prices, client) {
  const entries = Object.entries(prices || {});
  if (entries.length === 0) {
    return { names: [], paise: [] };
  }

  const categories = await seatRepository.findCategories(client);
  const known = new Set(categories.map((category) => category.name.toLowerCase()));
  const unknown = entries.map(([name]) => name).filter((name) => !known.has(name.toLowerCase()));

  if (unknown.length > 0) {
    throw unprocessable('prices', `Unknown seat category in prices: ${unknown.join(', ')}.`);
  }

  return {
    names: entries.map(([name]) => name),
    paise: entries.map(([, rupees]) => Math.round(rupees * 100)), // store money as integer paise
  };
}

function getSchedulableMovies() {
  return showRepository.listSchedulableMovies();
}

// ----------------------------------------------------------------------
// Day view
// ----------------------------------------------------------------------

// Where does a stretch of time sit on a 24-hour bar? Returns left/width in percent, clipped
// to the day.
function segment(fromMinute, toMinute) {
  const from = Math.max(0, fromMinute);
  const to = Math.min(MINUTES_PER_DAY, toMinute);
  const width = Math.max(0, to - from);
  return {
    left: Number(((from / MINUTES_PER_DAY) * 100).toFixed(2)),
    width: Number(((width / MINUTES_PER_DAY) * 100).toFixed(2)),
  };
}

async function getSchedule(theatreId, ownerId, date) {
  const theatre = await theatreRepository.findOwned(theatreId, ownerId);
  if (!theatre) {
    throw new AppError('Theatre not found.', 404);
  }

  const day = date || todayInIst();
  const dayStart = istDateTimeToUtc(day, '00:00').getTime();

  const [screens, rows] = await Promise.all([
    screenRepository.listByTheatre(theatreId),
    showRepository.findScheduleForTheatre(theatreId, day),
  ]);

  const showsByScreen = new Map();
  rows.forEach((row) => {
    const startMin = (row.start_time.getTime() - dayStart) / 60000;
    const endMin = (row.end_time.getTime() - dayStart) / 60000;
    const blockedMin = (row.blocked_until.getTime() - dayStart) / 60000;

    const show = {
      id: row.id,
      status: row.status,
      movieId: row.movie_id,
      movieTitle: row.movie_title,
      language: row.language,
      startTime: row.start_time,
      endTime: row.end_time,
      blockedUntil: row.blocked_until,
      startLocal: toIstLocal(row.start_time), // "2026-12-25 14:30", used by the reschedule prompt
      seats: { available: Number(row.available), held: Number(row.held), booked: Number(row.booked) },
      timeline: { show: segment(startMin, endMin), buffer: segment(endMin, blockedMin) },
    };

    if (!showsByScreen.has(row.screen_id)) showsByScreen.set(row.screen_id, []);
    showsByScreen.get(row.screen_id).push(show);
  });

  return {
    theatre,
    date: day,
    screens: screens.map((screen) => ({ ...screen, shows: showsByScreen.get(screen.id) || [] })),
  };
}

// ----------------------------------------------------------------------
// Create
// ----------------------------------------------------------------------

async function createShow(ownerId, data, context) {
  // The client sends date + time in Indian time. This is the exact instant they mean.
  const startTime = istDateTimeToUtc(data.date, data.time);

  let showId;
  try {
    showId = await db.withTransaction(async (client) => {
      // 1. Is this the owner's screen, in an approved theatre?
      const screen = await screenRepository.findOwned(data.screenId, ownerId, { executor: client });
      if (!screen) {
        throw new AppError('Screen not found.', 404);
      }
      if (screen.approvalStatus !== 'APPROVED') {
        throw new AppError(
          "Your theatre isn't approved yet. Shows can be scheduled once an administrator approves it.",
          409,
          null,
          'THEATRE_NOT_APPROVED'
        );
      }
      if (!screen.isActive) {
        throw new AppError('This screen is inactive. Activate it before scheduling shows.', 409);
      }

      const theatre = await theatreRepository.findOwned(screen.theatreId, ownerId, { executor: client });

      // 2. Is the movie schedulable, and does it exist in the chosen language?
      const movie = await showRepository.findMovieForScheduling(data.movieId, client);
      if (!movie || movie.status === 'ARCHIVED') {
        throw unprocessable('movieId', 'That movie is not available for scheduling.');
      }

      const languageId = await showRepository.findLanguageId(movie.id, data.language, client);
      if (!languageId) {
        throw unprocessable('language', `This movie isn't available in ${data.language}.`);
      }

      // 3. Business rules: lead time, horizon, release date, opening hours.
      assertSchedulingRules({ movie, theatre, date: data.date, time: data.time, startTime });

      // 4. The server (never the client) calculates when the show ends and the screen is free.
      const times = calculateShowTimes({
        startTime,
        durationMinutes: movie.durationMinutes,
        intervalMinutes: data.intervalMinutes,
        cleaningMinutes: screen.cleaningMinutes,
      });

      // 5. Layer 1: friendly overlap check with the interval algorithm.
      const nearby = await showRepository.findNearbyShows(screen.id, times.startTime, times.blockedUntil, null, client);
      const conflicts = findConflicts(times, nearby);
      if (conflicts.length > 0) {
        throw conflictError(conflicts);
      }

      // 6. Layer 2 is the database: this INSERT is where the exclusion constraint can still
      //    reject us if another request got in between steps 5 and 6.
      const id = await showRepository.insert(
        {
          movieId: movie.id,
          screenId: screen.id,
          languageId,
          startTime: times.startTime,
          endTime: times.endTime,
          blockedUntil: times.blockedUntil,
          intervalMinutes: data.intervalMinutes,
        },
        client
      );

      // 7. The sellable inventory, created in the SAME transaction as the show.
      const overrides = await resolvePriceOverrides(data.prices, client);
      const seatCount = await showRepository.generateSeatInventory(id, screen.id, overrides, client);
      if (seatCount === 0) {
        throw new AppError('This screen has no seats yet. Build a seat layout first.', 409);
      }

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'SHOW_CREATED',
          entityType: 'show',
          entityId: id,
          details: {
            screenId: screen.id,
            movieId: movie.id,
            startTime: times.startTime,
            seats: seatCount,
            priceOverrides: overrides.names.length > 0,
          },
          ipAddress: context.ip,
        },
        client
      );

      return id;
    });
  } catch (err) {
    // 23P01 = exclusion_violation: the database refused an overlapping show.
    if (err.code === '23P01' && err.constraint === 'shows_no_overlap') {
      throw raceConflictError();
    }
    throw err;
  }

  return getOwnedShowSummary(showId, ownerId);
}

// ----------------------------------------------------------------------
// Reschedule
// ----------------------------------------------------------------------

async function rescheduleShow(ownerId, showId, data, context) {
  const newStart = istDateTimeToUtc(data.date, data.time);

  try {
    await db.withTransaction(async (client) => {
      const show = await showRepository.findOwned(showId, ownerId, { lock: true, executor: client });
      if (!show) {
        throw new AppError('Show not found.', 404);
      }
      if (show.status !== 'SCHEDULED') {
        throw new AppError('Only scheduled shows can be rescheduled.', 409);
      }
      if (show.startTime.getTime() <= Date.now()) {
        throw new AppError('This show has already started.', 409);
      }

      // Customers who hold or have bought seats expect THIS time, so moving the show is
      // refused (notifying and refunding customers arrives with the payments step).
      const seats = await showRepository.countSeatsByStatus(showId, client);
      if (seats.held > 0 || seats.booked > 0) {
        throw new AppError(
          'This show has held or booked seats, so it cannot be moved. Cancel it instead.',
          409,
          null,
          'SHOW_HAS_RESERVATIONS'
        );
      }

      assertSchedulingRules({
        movie: { releaseDate: show.releaseDate },
        theatre: { opensAt: show.opensAt, closesAt: show.closesAt },
        date: data.date,
        time: data.time,
        startTime: newStart,
      });

      const times = calculateShowTimes({
        startTime: newStart,
        durationMinutes: show.durationMinutes,
        intervalMinutes: show.intervalMinutes,
        cleaningMinutes: show.cleaningMinutes,
      });

      // Exclude THIS show from the check, or it would conflict with its own old slot.
      const nearby = await showRepository.findNearbyShows(show.screenId, times.startTime, times.blockedUntil, showId, client);
      const conflicts = findConflicts(times, nearby);
      if (conflicts.length > 0) {
        throw conflictError(conflicts);
      }

      await showRepository.updateTimes(showId, times, client);

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'SHOW_RESCHEDULED',
          entityType: 'show',
          entityId: showId,
          details: { from: show.startTime, to: times.startTime },
          ipAddress: context.ip,
        },
        client
      );
    });
  } catch (err) {
    if (err.code === '23P01' && err.constraint === 'shows_no_overlap') {
      throw raceConflictError();
    }
    throw err;
  }

  return getOwnedShowSummary(showId, ownerId);
}

// ----------------------------------------------------------------------
// Cancel
// ----------------------------------------------------------------------

async function cancelShow(ownerId, showId, reason, context) {
  await db.withTransaction(async (client) => {
    const show = await showRepository.findOwned(showId, ownerId, { lock: true, executor: client });
    if (!show) {
      throw new AppError('Show not found.', 404);
    }
    if (show.status === 'CANCELLED') {
      throw new AppError('This show is already cancelled.', 409);
    }
    if (show.status !== 'SCHEDULED' || show.startTime.getTime() <= Date.now()) {
      throw new AppError('This show has already started, so it cannot be cancelled.', 409);
    }

    // Sold seats need refunds. That machinery doesn't exist yet, so refuse rather than
    // cancel a show and strand customers' money.
    const seats = await showRepository.countSeatsByStatus(showId, client);
    if (seats.booked > 0) {
      throw new AppError(
        'This show already has bookings. Cancelling shows with bookings (with automatic refunds) arrives with the payments step.',
        409,
        null,
        'SHOW_HAS_BOOKINGS'
      );
    }

    await showRepository.cancel(showId, client);

    await auditRepository.record(
      {
        actorId: ownerId,
        action: 'SHOW_CANCELLED',
        entityType: 'show',
        entityId: showId,
        details: { movie: show.movieTitle, startTime: show.startTime, releasedHolds: seats.held, reason },
        ipAddress: context.ip,
      },
      client
    );
  });

  return getOwnedShowSummary(showId, ownerId);
}

async function getOwnedShowSummary(showId, ownerId) {
  const show = await showRepository.findOwned(showId, ownerId);
  if (!show) {
    throw new AppError('Show not found.', 404);
  }
  const seats = await showRepository.countSeatsByStatus(showId);

  return {
    id: show.id,
    status: show.status,
    movie: show.movieTitle,
    screenId: show.screenId,
    startTime: show.startTime,
    endTime: show.endTime,
    blockedUntil: show.blockedUntil,
    seats,
  };
}

module.exports = { getSchedulableMovies, getSchedule, createShow, rescheduleShow, cancelShow };