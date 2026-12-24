// HTTP layer for the CUSTOMER (online) side of seat selection.
//
// The channel is fixed HERE, by the route. A client can never choose its own channel.
// The box-office module will have its own controller that calls the same reservationService
// with 'BOX_OFFICE', behind a staff-only role check.

const seatInventoryService = require('../services/seatInventoryService');
const reservationService = require('../services/reservationService');
const { parseIdParam, parseUuidParam } = require('../utils/params');

const CHANNEL = 'ONLINE';

// GET /api/shows/:id/seats
async function getSeatMap(req, res) {
  const showId = parseIdParam(req.params.id, 'Show');
  const seatMap = await seatInventoryService.getSeatMap(showId, req.user ? req.user.id : null);

  res.set('Cache-Control', 'no-store'); // seat state changes constantly: never cache it
  res.status(200).json({ status: 'success', data: seatMap });
}

// POST /api/shows/:id/holds
async function createHold(req, res) {
  const hold = await reservationService.holdSeats({
    showId: parseIdParam(req.params.id, 'Show'),
    showSeatIds: req.body.showSeatIds,
    userId: req.user.id,
    channel: CHANNEL,
  });
  res.status(201).json({ status: 'success', data: { hold } });
}

// GET /api/holds/:id
async function getHold(req, res) {
  const hold = await reservationService.getHold({
    holdId: parseUuidParam(req.params.id, 'Hold'),
    userId: req.user.id,
  });
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ status: 'success', data: { hold } });
}

// DELETE /api/holds/:id
async function releaseHold(req, res) {
  const hold = await reservationService.releaseHold({
    holdId: parseUuidParam(req.params.id, 'Hold'),
    userId: req.user.id,
  });
  res.status(200).json({ status: 'success', data: { hold } });
}

module.exports = { getSeatMap, createHold, getHold, releaseHold };