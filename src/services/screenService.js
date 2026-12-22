// Business rules for screens and their seats. Same rule as the theatre service:
// every function takes `ownerId` and every query checks it.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const theatreRepository = require('../repositories/theatreRepository');
const screenRepository = require('../repositories/screenRepository');
const seatRepository = require('../repositories/seatRepository');
const auditRepository = require('../repositories/auditRepository');
const { buildSeatLayout } = require('../algorithms/seatLayout');

// Maps category NAMES the owner typed to database ids (case-insensitive).
async function resolveCategories(categoryBlocks, client) {
  const categories = await seatRepository.findCategories(client);
  const idsByName = new Map(categories.map((category) => [category.name.toLowerCase(), category.id]));

  const unknown = [...new Set(categoryBlocks.map((block) => block.category))].filter(
    (name) => !idsByName.has(name.toLowerCase())
  );

  if (unknown.length > 0) {
    const message = `Unknown seat category: ${unknown.join(', ')}.`;
    throw new AppError(message, 422, [{ field: 'categoryBlocks', message }]);
  }

  return idsByName;
}

// Runs the pure layout algorithm and turns "accessible seat that doesn't exist" into a 422.
function generateSeats(layout) {
  const { seats, unknownAccessible } = buildSeatLayout(layout);

  if (unknownAccessible.length > 0) {
    const message = `These accessible seats don't exist in the layout: ${unknownAccessible.join(', ')}.`;
    throw new AppError(message, 422, [{ field: 'accessible', message }]);
  }

  return seats;
}

function duplicateScreenName() {
  return new AppError('This theatre already has a screen with that name.', 409, [
    { field: 'name', message: 'This theatre already has a screen with that name.' },
  ]);
}

async function getScreen(screenId, ownerId) {
  const screen = await screenRepository.findOwned(screenId, ownerId);
  if (!screen) {
    throw new AppError('Screen not found.', 404);
  }
  const seats = await seatRepository.listByScreen(screenId);
  return { ...screen, seats };
}

async function createScreen(theatreId, ownerId, data, context) {
  let screenId;

  try {
    screenId = await db.withTransaction(async (client) => {
      // Lock the theatre (and prove it's the caller's) before adding to it.
      const theatre = await theatreRepository.findOwned(theatreId, ownerId, { lock: true, executor: client });
      if (!theatre) {
        throw new AppError('Theatre not found.', 404);
      }

      const categoryIds = await resolveCategories(data.layout.categoryBlocks, client);
      const seats = generateSeats(data.layout);

      const id = await screenRepository.create(
        { theatreId, name: data.name, format: data.format, cleaningMinutes: data.cleaningMinutes },
        client
      );
      await seatRepository.insertMany(id, seats, categoryIds, client);
      await screenRepository.refreshCapacity(id, client);

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'SCREEN_CREATED',
          entityType: 'screen',
          entityId: id,
          details: { theatreId, name: data.name, seats: seats.length },
          ipAddress: context.ip,
        },
        client
      );

      return id;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'screens_theatre_name_key') {
      throw duplicateScreenName();
    }
    throw err;
  }

  return getScreen(screenId, ownerId);
}

async function updateScreen(screenId, ownerId, data, context) {
  try {
    await db.withTransaction(async (client) => {
      const screen = await screenRepository.findOwned(screenId, ownerId, { lock: true, executor: client });
      if (!screen) {
        throw new AppError('Screen not found.', 404);
      }

      // Deactivating or changing the format would change what customers see for shows that
      // are already on sale, so it's only allowed when nothing is scheduled.
      const deactivating = data.isActive === false && screen.isActive;
      const changingFormat = data.format !== undefined && data.format !== screen.format;

      if (deactivating || changingFormat) {
        const upcoming = await screenRepository.countUpcomingShows(screenId, client);
        if (upcoming > 0) {
          throw new AppError(
            `This screen has ${upcoming} upcoming show${upcoming === 1 ? '' : 's'}. Cancel them before ${
              deactivating ? 'deactivating the screen' : 'changing its format'
            }.`,
            409,
            null,
            'HAS_UPCOMING_SHOWS'
          );
        }
      }

      await screenRepository.updateColumns(screenId, data, client);

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'SCREEN_UPDATED',
          entityType: 'screen',
          entityId: screenId,
          details: { fields: Object.keys(data) },
          ipAddress: context.ip,
        },
        client
      );
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'screens_theatre_name_key') {
      throw duplicateScreenName();
    }
    throw err;
  }

  return getScreen(screenId, ownerId);
}

// Throws away the old seats and builds a new grid. Only possible while the screen has
// NEVER had a show: show_seats rows point at seats, and the database (rightly) refuses to
// delete seats that shows still reference.
async function regenerateLayout(screenId, ownerId, layout, context) {
  await db.withTransaction(async (client) => {
    const screen = await screenRepository.findOwned(screenId, ownerId, { lock: true, executor: client });
    if (!screen) {
      throw new AppError('Screen not found.', 404);
    }

    const showCount = await screenRepository.countShows(screenId, client);
    if (showCount > 0) {
      throw new AppError(
        "This screen already has shows, so its layout can't be rebuilt. Disable individual seats instead.",
        409,
        null,
        'SCREEN_HAS_SHOWS'
      );
    }

    const categoryIds = await resolveCategories(layout.categoryBlocks, client);
    const seats = generateSeats(layout);

    await seatRepository.deleteAllForScreen(screenId, client);
    await seatRepository.insertMany(screenId, seats, categoryIds, client);
    await screenRepository.refreshCapacity(screenId, client);

    await auditRepository.record(
      {
        actorId: ownerId,
        action: 'SCREEN_LAYOUT_REGENERATED',
        entityType: 'screen',
        entityId: screenId,
        details: { seats: seats.length },
        ipAddress: context.ip,
      },
      client
    );
  });

  return getScreen(screenId, ownerId);
}

// Disable/enable seats and mark accessible ones. Disabling also blocks the seat in every
// upcoming show, in the SAME transaction, so the sellable inventory never disagrees with
// the physical layout.
async function updateSeats(screenId, ownerId, changes, context) {
  return db.withTransaction(async (client) => {
    const screen = await screenRepository.findOwned(screenId, ownerId, { lock: true, executor: client });
    if (!screen) {
      throw new AppError('Screen not found.', 404);
    }

    // De-duplicate by id (the last change for a seat wins).
    const changeById = new Map();
    changes.forEach((change) => changeById.set(String(change.id), change));
    const ids = [...changeById.keys()];

    // Seat ids that belong to another screen (or don't exist) don't come back here.
    const rows = await seatRepository.findByIdsInScreen(screenId, ids, client);
    if (rows.length !== ids.length) {
      throw new AppError('Some seats do not belong to this screen.', 422);
    }

    const toDisable = [];
    const toEnable = [];
    const updates = rows.map((row) => {
      const change = changeById.get(String(row.id));
      if (change.isActive === false && row.isActive) toDisable.push(row.id);
      if (change.isActive === true && !row.isActive) toEnable.push(row.id);
      return {
        id: row.id,
        isActive: change.isActive === undefined ? null : change.isActive,
        isAccessible: change.isAccessible === undefined ? null : change.isAccessible,
      };
    });

    if (toDisable.length > 0) {
      const reserved = await seatRepository.findLabelsWithActiveReservations(toDisable, client);
      if (reserved.length > 0) {
        throw new AppError(
          `Seat${reserved.length === 1 ? '' : 's'} ${reserved.join(', ')} ${
            reserved.length === 1 ? 'has' : 'have'
          } active holds or bookings in upcoming shows and can't be disabled right now.`,
          409,
          null,
          'SEATS_RESERVED'
        );
      }
    }

    await seatRepository.setFlags(updates, client);

    const blockedShowSeats = toDisable.length > 0 ? await seatRepository.blockUpcomingShowSeats(toDisable, client) : 0;
    const unblockedShowSeats =
      toEnable.length > 0 ? await seatRepository.unblockUpcomingShowSeats(toEnable, client) : 0;

    await auditRepository.record(
      {
        actorId: ownerId,
        action: 'SEATS_UPDATED',
        entityType: 'screen',
        entityId: screenId,
        details: {
          changed: rows.length,
          disabled: toDisable.length,
          enabled: toEnable.length,
          blockedShowSeats,
          unblockedShowSeats,
        },
        ipAddress: context.ip,
      },
      client
    );

    return {
      updated: rows.length,
      disabled: toDisable.length,
      enabled: toEnable.length,
      blockedShowSeats,
      unblockedShowSeats,
    };
  });
}

module.exports = { getScreen, createScreen, updateScreen, regenerateLayout, updateSeats };