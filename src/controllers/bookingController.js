// HTTP layer for bookings: JSON API and the checkout / history / detail pages.

const config = require('../config/environment');
const bookingService = require('../services/bookingService');
const reservationService = require('../services/reservationService');
const seatInventoryService = require('../services/seatInventoryService');
const { parseUuidParam, parseReferenceParam } = require('../utils/params');

const BOOKING_CSS = '/css/booking.css';

// ------------------------------------------------------------------
// JSON API
// ------------------------------------------------------------------

// POST /api/bookings   { holdId }
async function createBooking(req, res) {
  const { booking, created } = await bookingService.createBooking({
    holdId: req.body.holdId,
    userId: req.user.id,
  });
  res.status(created ? 201 : 200).json({ status: 'success', data: { booking } });
}

// GET /api/bookings
async function listBookings(req, res) {
  const bookings = await bookingService.listBookings(req.user.id);
  res.status(200).json({ status: 'success', data: bookings });
}

// GET /api/bookings/:reference
async function getBooking(req, res) {
  const booking = await bookingService.getBooking({
    reference: parseReferenceParam(req.params.reference),
    userId: req.user.id,
  });
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ status: 'success', data: { booking } });
}

// POST /api/bookings/:reference/simulate-payment   (development only)
async function simulatePayment(req, res) {
  const booking = await bookingService.simulatePayment({
    reference: parseReferenceParam(req.params.reference),
    userId: req.user.id,
  });
  res.status(200).json({ status: 'success', data: { booking } });
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------

// GET /checkout/:holdId
async function checkoutPage(req, res) {
  const holdId = parseUuidParam(req.params.holdId, 'Hold');
  const userId = req.user.id;

  // Both throw/return nothing for holds that aren't yours: a 404 page, never a peek.
  const hold = await reservationService.getHold({ holdId, userId });
  const booking = await bookingService.findBookingForHold({ holdId, userId });

  if (booking && booking.status === 'CONFIRMED') {
    return res.redirect(`/bookings/${booking.reference}`);
  }

  const show = await seatInventoryService.getShowSummary(hold.showId);

  res.set('Cache-Control', 'no-store');
  return res.render('bookings/checkout', {
    title: 'Checkout | CineReserve',
    extraCss: BOOKING_CSS,
    hold,
    booking,
    show,
    devPayment: !config.isProduction,
  });
}

// GET /bookings
async function historyPage(req, res) {
  const { upcoming, past } = await bookingService.listBookings(req.user.id);
  res.render('bookings/index', {
    title: 'My bookings | CineReserve',
    extraCss: BOOKING_CSS,
    upcoming,
    past,
  });
}

// GET /bookings/:reference
async function detailPage(req, res) {
  const booking = await bookingService.getBooking({
    reference: parseReferenceParam(req.params.reference),
    userId: req.user.id,
  });

  res.set('Cache-Control', 'no-store');
  res.render('bookings/detail', {
    title: `Booking ${booking.reference} | CineReserve`,
    extraCss: BOOKING_CSS,
    booking,
    justConfirmed: req.query.confirmed === '1',
  });
}

module.exports = {
  createBooking,
  listBookings,
  getBooking,
  simulatePayment,
  checkoutPage,
  historyPage,
  detailPage,
};