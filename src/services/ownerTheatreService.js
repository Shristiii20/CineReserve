// Business rules for a theatre owner's theatres.
// `ownerId` is passed into EVERY function and into every query, so an owner can only ever
// see or change their own theatres.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const theatreRepository = require('../repositories/theatreRepository');
const screenRepository = require('../repositories/screenRepository');
const cityRepository = require('../repositories/cityRepository');
const seatRepository = require('../repositories/seatRepository');
const auditRepository = require('../repositories/auditRepository');

// context = { ip } of the request (the owner is identified by ownerId).

// Values for the drop-downs on the owner forms.
async function getFormOptions() {
  const [cities, categories, formats] = await Promise.all([
    cityRepository.listAll(),
    seatRepository.findCategories(),
    screenRepository.listFormats(),
  ]);
  return { cities, categories, formats };
}

function listMyTheatres(ownerId) {
  return theatreRepository.listByOwner(ownerId);
}

// A theatre that isn't yours gets the same 404 as one that doesn't exist: no hints.
async function getMyTheatre(theatreId, ownerId) {
  const theatre = await theatreRepository.findOwned(theatreId, ownerId);
  if (!theatre) {
    throw new AppError('Theatre not found.', 404);
  }
  const screens = await screenRepository.listByTheatre(theatreId);
  return { ...theatre, screens };
}

async function registerTheatre(ownerId, data, context) {
  let theatreId;

  try {
    theatreId = await db.withTransaction(async (client) => {
      const id = await theatreRepository.create({ ownerId, ...data }, client);

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'THEATRE_REGISTERED',
          entityType: 'theatre',
          entityId: id,
          details: { name: data.name, cityId: data.cityId },
          ipAddress: context.ip,
        },
        client
      );

      return id;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'theatres_city_name_key') {
      throw new AppError('A theatre with this name already exists in that city.', 409, [
        { field: 'name', message: 'A theatre with this name already exists in that city.' },
      ]);
    }
    if (err.code === '23503' && err.constraint === 'theatres_city_id_fkey') {
      throw new AppError('Choose a valid city.', 422, [{ field: 'cityId', message: 'Choose a valid city.' }]);
    }
    throw err;
  }

  return getMyTheatre(theatreId, ownerId);
}

async function updateMyTheatre(theatreId, ownerId, data, context) {
  try {
    await db.withTransaction(async (client) => {
      // Lock + ownership check in one query.
      const theatre = await theatreRepository.findOwned(theatreId, ownerId, { lock: true, executor: client });
      if (!theatre) {
        throw new AppError('Theatre not found.', 404);
      }

      await theatreRepository.updateColumns(theatreId, data, client);

      await auditRepository.record(
        {
          actorId: ownerId,
          action: 'THEATRE_UPDATED',
          entityType: 'theatre',
          entityId: theatreId,
          details: { fields: Object.keys(data) },
          ipAddress: context.ip,
        },
        client
      );
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'theatres_city_name_key') {
      throw new AppError('A theatre with this name already exists in that city.', 409, [
        { field: 'name', message: 'A theatre with this name already exists in that city.' },
      ]);
    }
    throw err;
  }

  return getMyTheatre(theatreId, ownerId);
}

module.exports = { getFormOptions, listMyTheatres, getMyTheatre, registerTheatre, updateMyTheatre };