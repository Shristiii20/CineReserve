// The seat map of a show: the ONE read model that everyone shares.
//
// Consumers: the customer seat-selection page, the box-office screen (later) and the
// seat-recommendation engine (later). They all read the same authoritative inventory;
// none of them keeps its own copy of seat state.

const AppError = require('../utils/AppError');
const { CHANNEL_POLICIES } = require('../config/reservationPolicy');
const seatInventoryRepository = require('../repositories/seatInventoryRepository');
const holdRepository = require('../repositories/holdRepository');
const bookingRepository = require('../repositories/bookingRepository');

// Header information for the seat-selection page (404 if the public can't see this show).
async function getShowSummary(showId) {
  const show = await seatInventoryRepository.findShowSummary(showId);
  if (!show || !show.visible) {
    throw new AppError('Show not found.', 404);
  }
  const { visible, ...publicShow } = show;
  return publicShow;
}

// If the viewer already has live seats on hold for this show, tell the page about it,
// so it can offer "continue to checkout" instead of starting over.
async function findViewerHold(viewerUserId, showId, channel, policy) {
  // Box-office operators can have many holds at once, so "the" hold isn't meaningful there.
  if (!viewerUserId || !policy.replaceExistingHold) return null;

  const active = await holdRepository.findActiveHold({ userId: viewerUserId, showId, channel });
  if (!active) return null;

  const details = await holdRepository.getHoldDetails(active.id);
  if (!details || details.status !== 'ACTIVE') return null;

  const pending = await bookingRepository.findPendingByHold(active.id);

  return {
    id: details.id,
    expiresAt: details.expiresAt,
    remainingSeconds: details.remainingSeconds,
    seatCount: details.seats.length,
    totalPaise: details.totalPaise,
    bookingReference: pending ? pending.reference : null,
  };
}

async function getSeatMap(showId, viewerUserId = null, channel = 'ONLINE') {
  const show = await getShowSummary(showId);
  const policy = CHANNEL_POLICIES[channel];

  const [seats, myHold] = await Promise.all([
    seatInventoryRepository.listSeatMap(showId, viewerUserId),
    findViewerHold(viewerUserId, showId, channel, policy),
  ]);

  const summary = { total: seats.length, available: 0, held: 0, booked: 0, blocked: 0 };
  seats.forEach((seat) => {
    summary[seat.status.toLowerCase()] += 1;
  });

  return {
    show,
    seats,
    summary,
    myHold,
    limits: { maxSeats: policy.maxSeatsPerHold, holdTtlSeconds: policy.holdTtlSeconds },
    // Lets the browser correct for a wrong local clock when it draws countdowns.
    serverTime: new Date(),
  };
}

module.exports = { getShowSummary, getSeatMap };