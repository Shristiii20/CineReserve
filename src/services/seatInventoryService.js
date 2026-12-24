// The seat map of a show: the ONE read model that everyone shares.
//
// Consumers: the customer seat-selection page, the box-office screen (later) and the
// seat-recommendation engine (later). They all read the same authoritative inventory;
// none of them keeps its own copy of seat state.

const AppError = require('../utils/AppError');
const seatInventoryRepository = require('../repositories/seatInventoryRepository');

async function getSeatMap(showId, viewerUserId = null) {
  const show = await seatInventoryRepository.findShowSummary(showId);

  // A show in an unapproved theatre or on an inactive screen simply doesn't exist for the public.
  if (!show || !show.visible) {
    throw new AppError('Show not found.', 404);
  }

  const seats = await seatInventoryRepository.listSeatMap(showId, viewerUserId);

  const summary = { total: seats.length, available: 0, held: 0, booked: 0, blocked: 0 };
  seats.forEach((seat) => {
    summary[seat.status.toLowerCase()] += 1;
  });

  const { visible, ...publicShow } = show;

  return {
    show: publicShow,
    seats,
    summary,
    // Lets the browser correct for a wrong local clock when it draws countdowns.
    serverTime: new Date(),
  };
}

module.exports = { getSeatMap };