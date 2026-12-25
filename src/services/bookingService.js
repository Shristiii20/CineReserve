// Turning a seat hold into a booking, and a booking into a sale.
//
//   createBooking()   hold -> booking in PAYMENT_PENDING. Seats stay HELD.
//   confirmBooking()  PAYMENT_PENDING -> CONFIRMED, seats HELD -> BOOKED, payment recorded.
//
// confirmBooking() is THE ONE place a reservation becomes a sale. Today the test-payment
// button calls it; later the Razorpay webhook and the box-office cash screen call the same
// function. Everything dangerous is therefore written, tested and locked down once.
//
// Both functions use the same lock order as the reservation engine:
//   seat rows (ascending id)  ->  hold  ->  booking
// so they can't deadlock with holdSeats(), releaseHold() or the expiry sweeper.

const crypto = require('crypto');
const db = require('../config/database');
const AppError = require('../utils/AppError');
const { sortIds } = require('../utils/ids');
const inventory = require('../repositories/seatInventoryRepository');
const holdRepository = require('../repositories/holdRepository');
const bookingRepository = require('../repositories/bookingRepository');
const notificationRepository = require('../repositories/notificationRepository');
const outbox = require('../repositories/outboxRepository');
const { releaseHoldInTransaction } = require('./reservationService');

// Customer-facing reference: CR- plus 8 characters, without look-alikes (no 0/O, 1/I).
const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateReference() {
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += REFERENCE_ALPHABET[crypto.randomInt(REFERENCE_ALPHABET.length)];
  }
  return `CR-${code}`;
}

const holdGoneError = () =>
  new AppError(
    'Your seats were released because the reservation expired. Please choose your seats again.',
    409,
    null,
    'HOLD_EXPIRED'
  );

// ----------------------------------------------------------------------
// Create
// ----------------------------------------------------------------------

async function createBooking({ holdId, userId }) {
  const outcome = await db.withTransaction(async (client) => {
    // Ownership first. Someone else's hold looks exactly like a hold that doesn't exist.
    const preview = await holdRepository.findById(holdId, { executor: client });
    if (!preview || String(preview.userId) !== String(userId)) {
      throw new AppError('Hold not found.', 404);
    }

    // LOCK ORDER: seats -> hold.
    const seatIds = sortIds(await holdRepository.listHoldSeatIds(holdId, client));
    const seats = seatIds.length > 0 ? await inventory.lockShowSeats(preview.showId, seatIds, client) : [];
    const hold = await holdRepository.findById(holdId, { lock: true, executor: client });

    // Clicking "proceed" twice returns the same booking instead of creating a second one.
    const existing = await bookingRepository.findByHold(holdId, client);
    if (existing) {
      return { type: 'existing', bookingId: existing.id };
    }

    const now = await inventory.databaseNow(client);
    const holdAlive = hold.status === 'ACTIVE' && hold.expiresAt.getTime() > now.getTime();
    const seatsIntact =
      seats.length > 0 &&
      seats.length === seatIds.length &&
      seats.every(
        (seat) =>
          seat.status === 'HELD' &&
          String(seat.holdId) === String(holdId) &&
          seat.lockedUntil.getTime() > now.getTime()
      );

    if (!holdAlive || !seatsIntact) {
      await releaseHoldInTransaction(client, holdId, 'EXPIRED', 'expired');
      return { type: 'expired' };
    }

    // The total comes from the prices frozen on the held seats, never from the browser.
    const totalAmountPaise = seats.reduce((sum, seat) => sum + seat.pricePaise, 0);

    let bookingId = null;
    for (let attempt = 0; attempt < 5 && !bookingId; attempt += 1) {
      bookingId = await bookingRepository.insert(
        {
          reference: generateReference(),
          userId: hold.userId,
          showId: hold.showId,
          holdId,
          totalAmountPaise,
          channel: hold.channel, // the booking inherits the channel of its hold
        },
        client
      );
    }
    if (!bookingId) {
      throw new Error('Could not generate a unique booking reference.');
    }

    await bookingRepository.insertItems(
      bookingId,
      seats.map((seat) => ({ id: seat.id, pricePaise: seat.pricePaise })),
      client
    );

    return { type: 'created', bookingId };
  });

  // The "expired" outcome is thrown AFTER the transaction committed, so releasing the seats
  // is kept (throwing inside would have rolled it back).
  if (outcome.type === 'expired') {
    throw holdGoneError();
  }

  const booking = await bookingRepository.findDetailsById(outcome.bookingId);
  return { booking, created: outcome.type === 'created' };
}

// ----------------------------------------------------------------------
// Confirm (the sale)
// ----------------------------------------------------------------------

/**
 * @param bookingId  the booking being paid
 * @param payment    { gateway, orderId, paymentId, amountPaise } as verified by the caller
 *                   (a payment gateway, the test button, or the box-office till)
 */
async function confirmBooking({ bookingId, payment }) {
  const outcome = await db.withTransaction(async (client) => {
    const preview = await bookingRepository.findById(bookingId, { executor: client });
    if (!preview) {
      return { type: 'not_found' };
    }

    // LOCK ORDER: seats -> hold -> booking.
    const seatIds = sortIds(await bookingRepository.listItemSeatIds(bookingId, client));
    const seats = await inventory.lockShowSeats(preview.showId, seatIds, client);
    const hold = await holdRepository.findById(preview.holdId, { lock: true, executor: client });
    const booking = await bookingRepository.findById(bookingId, { lock: true, executor: client });

    // A duplicate callback (webhook retry, double click) changes nothing.
    if (booking.status === 'CONFIRMED') {
      return { type: 'already' };
    }
    if (booking.status === 'EXPIRED') {
        return { type: 'expired' };
    }
    if (booking.status !== 'PAYMENT_PENDING') {
      return { type: 'not_payable', status: booking.status };
    }
    if (payment.amountPaise !== booking.totalAmountPaise) {
      return { type: 'amount_mismatch' };
    }

    // The deciding moment, judged with the database clock while we hold every lock: is
    // the reservation STILL valid, and are the seats STILL this customer's?
    const now = await inventory.databaseNow(client);
    const holdAlive = hold.status === 'ACTIVE' && hold.expiresAt.getTime() > now.getTime();
    const seatsIntact =
      seats.length === seatIds.length &&
      seats.every(
        (seat) =>
          seat.status === 'HELD' &&
          String(seat.holdId) === String(hold.id) &&
          seat.lockedUntil.getTime() > now.getTime()
      );

    if (!holdAlive || !seatsIntact) {
      // Too late: the reservation ran out (or the seats moved on). End it cleanly.
      await releaseHoldInTransaction(client, hold.id, 'EXPIRED', 'expired');
      await bookingRepository.markEndedByHold(hold.id, 'EXPIRED', client);
      return { type: 'expired' };
    }

    // Everything holds: make the sale. All of this commits together or not at all.
    await bookingRepository.markSeatsBooked(seatIds, hold.id, client);
    await holdRepository.setStatusIfActive(hold.id, 'CONFIRMED', client);
    await bookingRepository.setConfirmed(bookingId, client);
    await bookingRepository.insertPayment({ bookingId, ...payment }, client);

    await notificationRepository.create(
      {
        userId: booking.userId,
        type: 'BOOKING_CONFIRMED',
        title: 'Booking confirmed',
        body: `Your booking ${booking.reference} is confirmed.`,
        data: { reference: booking.reference },
      },
      client
    );

    await outbox.add(
      {
        aggregateType: 'show',
        aggregateId: booking.showId,
        eventType: 'seats.booked',
        payload: { bookingReference: booking.reference, showSeatIds: seatIds },
      },
      client
    );
    await outbox.add(
      {
        aggregateType: 'booking',
        aggregateId: booking.reference,
        eventType: 'booking.confirmed',
        payload: { bookingId, userId: booking.userId, totalPaise: booking.totalAmountPaise },
      },
      client
    );

    return { type: 'ok' };
  });

  switch (outcome.type) {
    case 'ok':
    case 'already':
      return bookingRepository.findDetailsById(bookingId);
    case 'not_found':
      throw new AppError('Booking not found.', 404);
    case 'not_payable':
      throw new AppError(
        `This booking can no longer be paid (it is ${outcome.status.toLowerCase().replace('_', ' ')}).`,
        409,
        null,
        'BOOKING_NOT_PAYABLE'
      );
    case 'amount_mismatch':
      throw new AppError('The payment amount does not match the booking total.', 409, null, 'AMOUNT_MISMATCH');
    case 'expired':
      throw holdGoneError();
    default:
      throw new Error(`Unexpected outcome: ${outcome.type}`);
  }
}

// ----------------------------------------------------------------------
// Reading
// ----------------------------------------------------------------------

// Someone else's booking looks exactly like one that doesn't exist.
async function getBooking({ reference, userId }) {
  const booking = await bookingRepository.findDetailsByReference(reference);
  if (!booking || String(booking.userId) !== String(userId)) {
    throw new AppError('Booking not found.', 404);
  }
  return booking;
}

// The booking made from a hold, if any (used by the checkout page).
async function findBookingForHold({ holdId, userId }) {
  const booking = await bookingRepository.findByHold(holdId);
  if (!booking || String(booking.userId) !== String(userId)) {
    return null;
  }
  return bookingRepository.findDetailsById(booking.id);
}

async function listBookings(userId) {
  const bookings = await bookingRepository.listForUser(userId);
  const now = Date.now();

  const upcoming = [];
  const past = [];

  bookings.forEach((booking) => {
    const live = booking.status === 'CONFIRMED' || booking.status === 'PAYMENT_PENDING';
    (live && booking.startTime.getTime() > now ? upcoming : past).push(booking);
  });

  upcoming.sort((a, b) => a.startTime - b.startTime); // soonest first
  return { upcoming, past };
}

// DEVELOPMENT ONLY (the route isn't mounted in production): pretend the customer paid.
// It builds the same `payment` object a real gateway integration will, and calls the same
// confirmBooking().
async function simulatePayment({ reference, userId }) {
  const booking = await getBooking({ reference, userId });
  const token = crypto.randomUUID();

  return confirmBooking({
    bookingId: booking.id,
    payment: {
      gateway: 'SIMULATED',
      orderId: `sim_order_${token}`,
      paymentId: `sim_pay_${token}`,
      amountPaise: booking.totalPaise,
    },
  });
}

module.exports = {
  createBooking,
  confirmBooking,
  getBooking,
  findBookingForHold,
  listBookings,
  simulatePayment,
};